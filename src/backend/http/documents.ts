import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import type { SqliteRepairRepository } from "../repairs/sqlite-repair-repository.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { NomenclatureError } from "../nomenclature/contract.ts";
import { documentInput } from "../repairs/documents.ts";
import { normalizeRepairOwner } from "../repairs/repair-card.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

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
