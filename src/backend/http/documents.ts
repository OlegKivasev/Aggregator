import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import type { SqliteRepairRepository } from "../repairs/sqlite-repair-repository.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { NomenclatureError, parseUuid } from "../nomenclature/contract.ts";
import { documentInput } from "../repairs/documents.ts";
import { isRepairParticipant, normalizeRepairOwner } from "../repairs/repair-card.ts";
import { defaultRepairStatusTargets } from "../repairs/repair-status-contract.ts";
import {
  resolveUserOrderPermissions,
  toEmployeeRestrictionsPayload,
} from "../auth/order-restrictions.ts";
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
      const orderPerms = resolveUserOrderPermissions(user);
      const allowedRepairsOperation = (() => {
        if (!user || user.isAdmin) return true;
        if (!user.permissions.includes("repairs")) return false;
        if (job.operation === "relatedDocs") return true;
        if (status) return user.readOnly !== true && user.canChangeRepairStatus === true;
        if (job.operation === "lookup") return orderPerms.canEditOrders || orderPerms.canCreatePayments;
        if (job.operation === "create") return orderPerms.canCreateOrders;
        if (job.operation === "paymentPrepare" || job.operation === "paymentBalance") {
          if ("documentId" in job && job.documentId) {
            return true;
          }
          return orderPerms.canCreatePayments;
        }
        if (job.operation === "paymentSave") {
          return orderPerms.canCreatePayments;
        }
        if (job.operation === "returnPrepare" || job.operation === "get") {
          return orderPerms.canEditOrders;
        }
        if (job.operation === "save" && "operationKind" in job && job.operationKind === "customerReturn") {
          return orderPerms.canEditOrders;
        }
        if (job.operation === "relatedAction") {
          return orderPerms.canEditOrders;
        }
        return false;
      })();
      if (readUser && (!user || user.id !== initial?.id || user.oneCUser?.id !== initial?.oneCUser?.id
        || !user.isAdmin && !(purchasing ? user.permissions.includes("purchasing") : allowedRepairsOperation))) {
        throw new RequestBodyError(403, "Нет права на эту операцию.");
      }
      if (user && (status || job.operation === "save" || job.operation === "create" || job.operation === "batchAction" || job.operation === "relatedAction" || job.operation === "priceSave" || job.operation === "paymentSave" || job.operation === "receiptFileDelete") && !user.oneCUser)
        throw new RequestBodyError(403, "Назначьте пользователя 1С в настройках.");
      return user;
    };
    const user = check();
    const orderPerms = !purchasing ? resolveUserOrderPermissions(user) : null;
    if (!purchasing && orderPerms && !orderPerms.isAdmin) {
      if (job.operation === "relatedAction" && "command" in job && "targets" in job && Array.isArray(job.targets)) {
        if (job.command === "unpost" && orderPerms.forbidUnpost) {
          throw new RequestBodyError(403, "Отмена проведения документов запрещена настройками должности.");
        }
        if (job.command === "toggleDeletionMark" && orderPerms.forbidDeletionMark) {
          throw new RequestBodyError(403, "Пометка документов на удаление запрещена настройками должности.");
        }
        for (const target of job.targets) {
          const kind = "kind" in target && typeof target.kind === "string" ? target.kind : "";
          if ((kind === "receipt" || kind === "priceSetting" || kind === "supplierOrder")
            && !user?.permissions.includes("purchasing")) {
            throw new RequestBodyError(403, "Нет доступа к изменению складских и закупочных документов.");
          }
          if ((kind === "cashReceipt" || kind === "bankReceipt") && orderPerms.forbidEditCreatedPayments) {
            throw new RequestBodyError(403, "Изменение созданных поступлений в кассу и на счёт запрещено настройками должности.");
          }
        }
      }
      if (job.operation === "paymentSave" && "documentId" in job && job.documentId && orderPerms.forbidEditCreatedPayments) {
        throw new RequestBodyError(403, "Редактирование уже созданных поступлений в кассу и на счёт запрещено настройками должности.");
      }
      if ((job.operation === "setState" || job.operation === "batchSetState") && orderPerms.forbidEditCompletedOrders) {
        if ("archive" in job && job.archive) {
          throw new RequestBodyError(403, "Изменение завершённых и отменённых заказов запрещено настройками должности.");
        }
        if ("targets" in job && Array.isArray(job.targets) && job.targets.some((t) => "archive" in t && t.archive)) {
          throw new RequestBodyError(403, "Изменение завершённых и отменённых заказов запрещено настройками должности.");
        }
      }
      if (job.operation === "setState" && "documentId" in job && typeof job.documentId === "string" && repository.isStatusLocked(job.documentId)) {
        throw new RequestBodyError(403, "Статус этого заказ-наряда заблокирован администратором.");
      }
      if (job.operation === "batchSetState" && "targets" in job && Array.isArray(job.targets)
        && job.targets.some((t) => typeof t.id === "string" && repository.isStatusLocked(t.id))) {
        throw new RequestBodyError(403, "Статус одного или нескольких выбранных заказ-нарядов заблокирован администратором.");
      }
    }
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
          || !isRepairParticipant(doc.document.responsibleFio, doc.document.goodsPerformers, expectedOwner)) {
          throw new RequestBodyError(403, "Нет доступа к выбранному заказу.");
        }
      } else {
        const doc = await service.loadOrderEdit({ action: "getOrder", documentId }, controller.signal);
        const ownerFio = doc.view === "getOrder" && doc.card && typeof doc.card.responsibleFio === "string"
          ? doc.card.responsibleFio
          : undefined;
        const orderPerformers = doc.view === "getOrder"
          ? [
            ...(Array.isArray(doc.card?.goodsPerformers) ? doc.card.goodsPerformers.filter((v): v is string => typeof v === "string") : []),
            ...(doc.details?.goods ?? []).map((row) => row.performer).filter((v): v is string => typeof v === "string" && v.length > 0),
          ]
          : undefined;
        if (doc.view !== "getOrder" || !doc.found || !doc.card
          || !isRepairParticipant(ownerFio, orderPerformers, expectedOwner)) {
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
    if (!purchasing && user && !user.isAdmin && !user.showAllOpenRepairs) {
      if (job.operation === "relatedDocs" && "documentId" in job && typeof job.documentId === "string") {
        const woReadable = repository.hasDocument(job.documentId)
          ? repository.readableIds([job.documentId], {
            allOpen: false,
            responsibleFio: normalizeRepairOwner(user.fio),
            statuses: user.repairSettings || user.positionId ? new Set(user.repairSettings?.statuses ?? []) : undefined,
          }, false).has(job.documentId)
          : null;
        if (woReadable === false) {
          throw new RequestBodyError(403, "Нет доступа к выбранному заказ-наряду.");
        }
      }
      if (job.operation === "paymentPrepare" && "baseDocumentId" in job && job.baseDocumentId) {
        if (repository.hasDocument(job.baseDocumentId)
          && !repository.readableIds([job.baseDocumentId], {
            allOpen: false,
            responsibleFio: normalizeRepairOwner(user.fio),
            statuses: user.repairSettings || user.positionId ? new Set(user.repairSettings?.statuses ?? []) : undefined,
          }, false).has(job.baseDocumentId)) {
          throw new RequestBodyError(403, "Нет доступа к заказу-основанию.");
        }
      }
      if (job.operation === "relatedAction" && "targets" in job && Array.isArray(job.targets)) {
        for (const target of job.targets) {
          if ("kind" in target && (target.kind === "workOrder" || target.kind === "customerOrder") && repository.hasDocument(target.id)) {
            const readable = repository.readableIds([target.id], {
              allOpen: false,
              responsibleFio: normalizeRepairOwner(user.fio),
              statuses: user.repairSettings || user.positionId ? new Set(user.repairSettings?.statuses ?? []) : undefined,
            }, false).has(target.id);
            if (!readable) {
              throw new RequestBodyError(403, "Нет доступа к одному из выбранных заказов.");
            }
          }
        }
      }
    }
    const empRestrictionsPayload = !purchasing && orderPerms ? toEmployeeRestrictionsPayload(orderPerms) : undefined;
    const result = await service.loadOrderEdit({
      ...job,
      action: "documents",
      actionId: randomUUID(),
      userId: user?.oneCUser?.id ?? "",
      userName: user?.oneCUser?.name ?? "",
      ...(empRestrictionsPayload ? { employeeRestrictions: empRestrictionsPayload } : {}),
    }, controller.signal);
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
    if (
      !purchasing
      && orderPerms
      && !orderPerms.isAdmin
      && orderPerms.forbidEditCreatedPayments
      && (result.operation === "paymentPrepare" || result.operation === "paymentSave")
      && !("error" in result)
      && "paymentDoc" in result
      && result.paymentDoc
      && "documentId" in result
      && result.documentId
    ) {
      serveJson(response, 200, {
        ...result,
        paymentDoc: {
          ...result.paymentDoc,
          editable: false,
        },
      });
      return;
    }
    if ("error" in result && result.error) serveJson(response, 409, { message: result.error });
    else serveJson(response, 200, result);
  } catch (error) {
    if (!request.complete) request.resume();
    if (!response.destroyed) {
      if (error instanceof RequestBodyError || error instanceof NomenclatureError)
        serveJson(response, error.statusCode, { message: error.message });
      else serveJson(response, 503, { message: "Не удалось получить подтверждение 1С. Обновите список перед повторной записью." });
    }
  } finally { response.removeListener("close", stop); }
}

const SAFE_INLINE_MIMES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  txt: "text/plain; charset=utf-8",
};

function sanitizeHeaderFilename(rawName: string): { ascii: string; encoded: string } {
  const cleaned = (rawName || "file")
    .replace(/[\r\n\0-\x1f\x7f\\/"<>|:*?]/g, "_")
    .trim() || "file";
  const ascii = cleaned.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'") || "file";
  const encoded = encodeURIComponent(cleaned).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return { ascii, encoded };
}

function escapeErrorHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function sendFileError(request: IncomingMessage, response: ServerResponse, statusCode: number, message: string): void {
  if (response.destroyed) return;
  const accept = String(request.headers.accept ?? "");
  if (accept.includes("text/html")) {
    const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Ошибка открытия файла</title>`
      + `<style>body{font-family:system-ui,-apple-system,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#f8fafc;color:#0f172a}`
      + `.box{max-width:460px;padding:24px 28px;border:1px solid #e2e8f0;border-radius:10px;background:#fff;box-shadow:0 4px 16px rgba(15,23,42,.06)}`
      + `h1{margin:0 0 10px;font-size:18px;color:#b91c1c}p{margin:0;line-height:1.5;color:#334155}</style></head>`
      + `<body><div class="box"><h1>Не удалось открыть файл</h1><p>${escapeErrorHtml(message)}</p></div></body></html>`;
    response.writeHead(statusCode, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    });
    response.end(html);
    return;
  }
  serveJson(response, statusCode, { message });
}

export async function serveReceiptFileDownload(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: NomenclatureService,
  readUser?: () => AuthenticatedUser | null | undefined,
): Promise<boolean> {
  const uploadMatch = /^\/api\/purchasing\/receipts\/([^/]+)\/files$/.exec(url.pathname);
  if (uploadMatch) {
    const controller = new AbortController();
    const stop = () => controller.abort();
    response.once("close", stop);
    try {
      if (request.method !== "POST") {
        serveJson(response, 405, { message: "Метод не поддерживается." });
        return true;
      }
      if (request.headers["content-type"]?.split(";")[0].trim() !== "application/json") {
        throw new RequestBodyError(415, "Требуется JSON.");
      }
      const checkUser = () => {
        const user = readUser?.();
        if (readUser && (!user || (!user.isAdmin && !user.permissions.includes("purchasing")))) {
          throw new RequestBodyError(403, "Нет права на загрузку файлов в приходную накладную.");
        }
        if (user && !user.oneCUser) {
          throw new RequestBodyError(403, "Назначьте пользователя 1С в настройках.");
        }
        return user;
      };
      const user = checkUser();
      const documentId = parseUuid(decodeURIComponent(uploadMatch[1]));
      const body = await readJsonBody(request, 15 * 1024 * 1024) as Record<string, unknown>;
      const fileName = typeof body?.fileName === "string" ? body.fileName.trim() : "";
      const description = typeof body?.description === "string" ? body.description.trim().slice(0, 500) : "";
      const rawBase64 = typeof body?.dataBase64 === "string" ? body.dataBase64.replace(/\s+/g, "") : "";
      if (!fileName || fileName.length > 260 || /[\0-\x1f]/.test(fileName)) {
        throw new RequestBodyError(400, "Некорректное имя файла.");
      }
      if (!rawBase64 || rawBase64.length > 14_500_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(rawBase64)) {
        throw new RequestBodyError(400, "Некорректное содержимое файла.");
      }
      const decodedSize = Buffer.from(rawBase64, "base64").length;
      if (decodedSize === 0) {
        throw new RequestBodyError(400, "Файл пустой.");
      }
      if (decodedSize > 10 * 1024 * 1024) {
        throw new RequestBodyError(413, "Файл превышает 10 МБ.");
      }
      const result = await service.loadOrderEdit({
        action: "documents",
        operation: "receiptFileUpload",
        documentId,
        fileName,
        description,
        dataBase64: rawBase64,
        actionId: randomUUID(),
        userId: user?.oneCUser?.id ?? "",
        userName: user?.oneCUser?.name ?? "",
      }, controller.signal);
      if (response.destroyed) return true;
      checkUser();
      if (result.view !== "documents" || result.operation !== "receiptFileUpload") {
        throw new RequestBodyError(503, "Получен некорректный ответ от 1С.");
      }
      if ("error" in result && result.error) {
        serveJson(response, 409, { message: result.error });
        return true;
      }
      serveJson(response, 200, {
        documentId: "documentId" in result ? result.documentId : documentId,
        fileId: "fileId" in result ? result.fileId : "",
        items: "items" in result ? result.items : [],
      });
      return true;
    } catch (error) {
      if (!response.destroyed) {
        if (error instanceof RequestBodyError || error instanceof NomenclatureError) {
          serveJson(response, error.statusCode, { message: error.message });
        } else {
          serveJson(response, 503, { message: "Не удалось загрузить файл в 1С. Попробуйте ещё раз." });
        }
      }
      return true;
    } finally {
      response.off("close", stop);
    }
  }

  const match = /^\/api\/purchasing\/receipts\/([^/]+)\/files\/([^/]+)$/.exec(url.pathname);
  if (!match) return false;
  const controller = new AbortController();
  const stop = () => controller.abort();
  response.once("close", stop);
  try {
    if (request.method !== "GET") {
      sendFileError(request, response, 405, "Метод не поддерживается.");
      return true;
    }
    const checkUser = () => {
      const user = readUser?.();
      if (readUser && (!user || (!user.isAdmin && !user.permissions.includes("purchasing")))) {
        throw new RequestBodyError(403, "Нет права на просмотр файлов приходной накладной.");
      }
      return user;
    };
    const user = checkUser();
    const documentId = parseUuid(decodeURIComponent(match[1]));
    const fileId = parseUuid(decodeURIComponent(match[2]));
    const forceDownload = url.searchParams.get("download") === "1";

    const result = await service.loadOrderEdit({
      action: "documents",
      operation: "receiptFileDownload",
      documentId,
      fileId,
      actionId: randomUUID(),
      userId: user?.oneCUser?.id ?? "",
      userName: user?.oneCUser?.name ?? "",
    }, controller.signal);
    if (response.destroyed) return true;
    checkUser();
    if (result.view !== "documents" || result.operation !== "receiptFileDownload") {
      throw new RequestBodyError(503, "Получен некорректный ответ от 1С.");
    }
    if ("error" in result && result.error) {
      sendFileError(request, response, 409, result.error);
      return true;
    }
    if (!("file" in result) || !result.file) {
      sendFileError(request, response, 404, "Прикреплённый файл не найден.");
      return true;
    }
    const { file } = result;
    const ext = String(file.extension || "").trim().toLowerCase().replace(/^\.+/, "");
    const safeInlineMime = SAFE_INLINE_MIMES[ext];
    const dispositionType = !forceDownload && safeInlineMime ? "inline" : "attachment";
    const contentType = dispositionType === "inline" && safeInlineMime ? safeInlineMime : "application/octet-stream";
    const buf = Buffer.from(file.dataBase64, "base64");
    const { ascii, encoded } = sanitizeHeaderFilename(file.fileName || file.name || "file");

    response.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": String(buf.length),
      "Content-Disposition": `${dispositionType}; filename="${ascii}"; filename*=UTF-8''${encoded}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'none'",
    });
    response.end(buf);
    return true;
  } catch (error) {
    if (!response.destroyed) {
      if (error instanceof RequestBodyError || error instanceof NomenclatureError) {
        sendFileError(request, response, error.statusCode, error.message);
      } else {
        sendFileError(request, response, 503, "Не удалось получить файл из 1С. Попробуйте ещё раз.");
      }
    }
    return true;
  } finally {
    response.removeListener("close", stop);
  }
}
