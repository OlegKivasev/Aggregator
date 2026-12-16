import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import type { SqliteRepairRepository } from "../repairs/sqlite-repair-repository.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { NomenclatureError } from "../nomenclature/contract.ts";
import { documentInput } from "../repairs/documents.ts";
import { normalizeRepairOwner } from "../repairs/repair-card.ts";
import { defaultRepairStatusTargets } from "../repairs/repair-status-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

function allowedStatusSetForUser(user: AuthenticatedUser | null | undefined): Set<string> | null {
  if (!user || user.isAdmin) return null;
  const targets = Array.isArray(user.repairSettings?.allowedStatusTargets)
    ? user.repairSettings.allowedStatusTargets
    : [...defaultRepairStatusTargets];
  return new Set(targets.map((s) => s.trim().toLocaleLowerCase("ru-RU")).filter(Boolean));
}

function isStatusAllowedBySet(allowed: Set<string>, name: string, completionVariant = ""): boolean {
  const norm = name.trim().toLocaleLowerCase("ru-RU");
  if (norm && allowed.has(norm)) return true;
  if (completionVariant === "success" || /^заверш[её]н/iu.test(norm)) {
    return allowed.has("завершен") || allowed.has("завершён") || allowed.has("завершен успешно") || allowed.has("завершён успешно");
  }
  if (completionVariant === "cancelled" || /^отмен[её]н/iu.test(norm)) {
    return allowed.has("отменен") || allowed.has("отменён") || allowed.has("завершен") || allowed.has("завершён");
  }
  return false;
}

export async function serveDocuments(request: IncomingMessage, response: ServerResponse, purchasing: boolean,
  service: NomenclatureService, repository: SqliteRepairRepository, readUser?: () => AuthenticatedUser | null | undefined) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  response.once("close", stop);
  try {
    if (request.method !== "POST") throw new RequestBodyError(405, "Требуется POST.");
    if (request.headers["content-type"]?.split(";")[0].trim() !== "application/json") throw new RequestBodyError(415, "Требуется JSON.");
    const initial = readUser?.();
    const job = documentInput(await readJsonBody(request, 512 * 1024), purchasing);
    const check = () => {
      const user = readUser?.();
      const status = job.operation === "states" || job.operation === "setState" || job.operation === "batchSetState";
      if (readUser && (!user || user.id !== initial?.id || user.oneCUser?.id !== initial?.oneCUser?.id
        || !user.isAdmin && !(purchasing ? user.permissions.includes("purchasing")
          : status && user.permissions.includes("repairs") && user.canChangeRepairStatus))) {
        throw new RequestBodyError(403, "Нет права на эту операцию.");
      }
      if (user && (status || job.operation === "save" || job.operation === "create" || job.operation === "batchAction" || job.operation === "relatedAction" || job.operation === "priceSave" || job.operation === "paymentSave") && !user.oneCUser)
        throw new RequestBodyError(403, "Назначьте пользователя 1С в настройках.");
      return user;
    };
    const user = check();
    const allowedStatusSet = !purchasing ? allowedStatusSetForUser(user) : null;
    if (!purchasing && allowedStatusSet && job.operation === "batchSetState" && "completionVariant" in job) {
      const targetName = ("stateName" in job && typeof job.stateName === "string") ? job.stateName : "";
      const variant = typeof job.completionVariant === "string" ? job.completionVariant : "";
      if (!isStatusAllowedBySet(allowedStatusSet, targetName, variant)) {
        throw new RequestBodyError(403, targetName
          ? `Ваша должность не позволяет устанавливать статус «${targetName}».`
          : "Ваша должность не позволяет устанавливать этот статус.");
      }
    }
    if (!purchasing && allowedStatusSet && job.operation === "setState" && "stateId" in job && "documentId" in job && typeof job.documentId === "string") {
      const targetName = ("stateName" in job && typeof job.stateName === "string") ? job.stateName : "";
      const variant = ("completionVariant" in job && typeof job.completionVariant === "string") ? job.completionVariant : "";
      if (variant && !isStatusAllowedBySet(allowedStatusSet, targetName, variant)) {
        throw new RequestBodyError(403, "Ваша должность не позволяет завершать или отменять заказ-наряд.");
      }
      if (targetName && !isStatusAllowedBySet(allowedStatusSet, targetName, variant)) {
        throw new RequestBodyError(403, `Ваша должность не позволяет устанавливать статус «${targetName}».`);
      }
      if (!targetName && !variant) {
        // Verify stateId against 1C states directory so a restricted user cannot forge an arbitrary stateId.
        const statesCheck = await service.loadOrderEdit({
          operation: "states",
          documentId: job.documentId,
          archive: "archive" in job ? Boolean(job.archive) : false,
          workOrder: "workOrder" in job ? Boolean(job.workOrder) : false,
          action: "documents",
          actionId: randomUUID(),
          userId: user?.oneCUser?.id ?? "",
          userName: user?.oneCUser?.name ?? "",
        }, controller.signal);
        if (response.destroyed) return;
        const matched = statesCheck.view === "documents" && "items" in statesCheck && Array.isArray(statesCheck.items)
          ? statesCheck.items.find((item) => item && typeof item === "object" && "id" in item && item.id === job.stateId)
          : undefined;
        const matchedName = matched && "name" in matched && typeof matched.name === "string" ? matched.name : "";
        const matchedVariant = matched && "completionVariant" in matched && typeof matched.completionVariant === "string" ? matched.completionVariant : "";
        if (!matched || !isStatusAllowedBySet(allowedStatusSet, matchedName, matchedVariant)) {
          throw new RequestBodyError(403, "Ваша должность не позволяет устанавливать этот статус.");
        }
      }
    }
    const verifyExternalOrderOwner = async (documentId: string, archive: boolean): Promise<void> => {
      if (!user || user.isAdmin || user.showAllOpenRepairs) return;
      const expectedOwner = normalizeRepairOwner(user.fio);
      if (archive) {
        const doc = await service.loadCustomers({
          view: "document",
          documentId,
          documentType: "order",
          requireCompleted: true,
        }, controller.signal);
        if (doc.view !== "document" || !doc.found || !doc.document
          || normalizeRepairOwner(doc.document.responsibleFio) !== expectedOwner) {
          throw new RequestBodyError(403, "Нет доступа к выбранному заказу.");
        }
      } else {
        const doc = await service.loadOrderEdit({ action: "getOrder", documentId }, controller.signal);
        const ownerFio = doc.view === "getOrder" && doc.card && typeof doc.card.responsibleFio === "string"
          ? doc.card.responsibleFio
          : "";
        if (doc.view !== "getOrder" || !doc.found || !doc.card
          || normalizeRepairOwner(ownerFio) !== expectedOwner) {
          throw new RequestBodyError(403, "Нет доступа к выбранному заказу.");
        }
      }
    };
    if ("archive" in job && user && !user.isAdmin) {
      if (!job.archive && job.workOrder) {
        if (!repository.readableIds([job.documentId], { allOpen: !!user.showAllOpenRepairs,
          responsibleFio: user.showAllOpenRepairs ? undefined : normalizeRepairOwner(user.fio),
          statuses: user.repairSettings || user.positionId ? new Set(user.repairSettings?.statuses ?? []) : undefined }).has(job.documentId)) {
          throw new RequestBodyError(404, "Заказ-наряд недоступен.");
        }
      } else {
        await verifyExternalOrderOwner(job.documentId, job.archive);
        if (response.destroyed) return;
      }
    }
    if (job.operation === "batchSetState" && "targets" in job && Array.isArray(job.targets) && user && !user.isAdmin) {
      const access = {
        allOpen: !!user.showAllOpenRepairs,
        responsibleFio: user.showAllOpenRepairs ? undefined : normalizeRepairOwner(user.fio),
        statuses: user.repairSettings || user.positionId ? new Set(user.repairSettings?.statuses ?? []) : undefined,
      };
      const activeWoIds = job.targets
        .filter((t): t is { id: string; workOrder: boolean; archive: boolean } => "workOrder" in t && t.workOrder && !t.archive)
        .map((t) => t.id);
      if (activeWoIds.length) {
        const readable = repository.readableIds(activeWoIds, access);
        if (activeWoIds.some((id) => !readable.has(id))) {
          throw new RequestBodyError(404, "Один или несколько заказ-нарядов недоступны.");
        }
      }
      const otherTargets = job.targets
        .filter((t): t is { id: string; workOrder: boolean; archive: boolean } => "workOrder" in t && (!t.workOrder || t.archive));
      if (otherTargets.length && !user.showAllOpenRepairs) {
        for (const target of otherTargets) {
          await verifyExternalOrderOwner(target.id, target.archive);
          if (response.destroyed) return;
        }
      }
    }
    const result = await service.loadOrderEdit({ ...job, action: "documents", actionId: randomUUID(),
      userId: user?.oneCUser?.id ?? "", userName: user?.oneCUser?.name ?? "" }, controller.signal);
    if (response.destroyed) return;
    check();
    if (result.view !== "documents") throw new RequestBodyError(503, "Получен другой документ.");
    if (!purchasing && result.operation === "relatedAction" && !("error" in result) && "updated" in result && Array.isArray(result.updated)) {
      for (const item of result.updated) {
        if ("kind" in item && item.kind === "workOrder" && "deletionMark" in item && item.deletionMark) {
          repository.remove(item.id);
        }
      }
    }
    if (!purchasing && result.operation === "setState" && !("error" in result) && "completed" in result && "workOrder" in job && job.workOrder) {
      if (result.completed) repository.remove(result.documentId);
      else if ("card" in result && result.card) repository.save(result.card);
    }
    if (!purchasing && result.operation === "batchSetState" && !("error" in result) && "updated" in result && Array.isArray(result.updated)) {
      for (const item of result.updated) {
        if (!("workOrder" in item) || !item.workOrder) continue;
        if (item.completed) repository.remove(item.id);
        else if (item.card) repository.save(item.card);
      }
    }
    if (!purchasing && allowedStatusSet && result.operation === "states" && !("error" in result) && "items" in result && Array.isArray(result.items)) {
      const filteredItems = result.items.filter((item) => {
        if (!item || typeof item !== "object") return false;
        const name = "name" in item && typeof item.name === "string" ? item.name : "";
        const variant = "completionVariant" in item && typeof item.completionVariant === "string" ? item.completionVariant : "";
        return isStatusAllowedBySet(allowedStatusSet, name, variant);
      });
      serveJson(response, 200, { ...result, items: filteredItems });
      return;
    }
    if ("error" in result && result.error) serveJson(response, 409, { message: result.error });
    else serveJson(response, 200, result);
  } catch (error) {
    if (!response.destroyed) {
      if (error instanceof RequestBodyError || error instanceof NomenclatureError)
        serveJson(response, error.statusCode, { message: error.message });
      else serveJson(response, 503, { message: "Не удалось получить подтверждение 1С. Обновите список перед повторной записью." });
    }
  } finally { response.removeListener("close", stop); }
}
