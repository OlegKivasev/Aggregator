import type { IncomingMessage, ServerResponse } from "node:http";
import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import type { ImportedSupplierOrders } from "../purchasing/imported-supplier-orders.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

export const importedSupplierOrdersIntegrationPath = "/api/integration/1c/nomenclature/imported-supplier-orders";
export const importedSupplierOrdersCheckPath = "/api/order-history/imported-orders/check";

function parseOrderIdArray(value: unknown, maxCount: number, fieldName: string): string[] {
  if (!Array.isArray(value) || value.length > maxCount) {
    throw new NomenclatureError(400, "invalid_order_ids", `Поле ${fieldName} должно быть массивом до ${maxCount} идентификаторов.`);
  }
  const result: string[] = [];
  for (const item of value) {
    result.push(parseUuid(item));
  }
  return result;
}

export async function serveImportedSupplierOrdersIntegration(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  nomenclature: NomenclatureService,
  importedOrders: ImportedSupplierOrders,
  reportError: () => void,
): Promise<boolean> {
  if (url.pathname !== importedSupplierOrdersIntegrationPath) return false;
  response.setHeader("Cache-Control", "no-store");
  try {
    const token = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.authorization ?? "")?.[1];
    nomenclature.authenticate(token);
    if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
    if (request.method !== "POST") throw new NomenclatureError(405, "method", "Метод не поддерживается.");
    if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      throw new NomenclatureError(415, "content_type", "Требуется Content-Type: application/json.");
    }
    const { orderIds } = objectFields(await readJsonBody(request, 32 * 1024), ["orderIds"]);
    const parsed = parseOrderIdArray(orderIds, 200, "orderIds");
    if (!parsed.length) {
      throw new NomenclatureError(400, "empty_order_ids", "Передайте хотя бы один идентификатор заказа.");
    }
    const saved = importedOrders.markImported(parsed);
    if (!response.destroyed) serveJson(response, 200, { ok: true, importedIds: saved });
  } catch (error) {
    if (!response.destroyed) {
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { message: error.message });
      } else {
        reportError();
        serveJson(response, 500, { message: "Не удалось сохранить отметку о переносе заказов в 1С." });
      }
    }
  }
  return true;
}

export async function serveImportedSupplierOrdersCheck(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  importedOrders: ImportedSupplierOrders,
  reportError: () => void,
): Promise<boolean> {
  if (url.pathname !== importedSupplierOrdersCheckPath) return false;
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    serveJson(response, 405, { message: "Метод не поддерживается." });
    return true;
  }
  if (url.search) {
    serveJson(response, 400, { message: "Неизвестные параметры запроса." });
    return true;
  }
  try {
    const { ids } = objectFields(await readJsonBody(request, 64 * 1024), ["ids"]);
    const parsed = parseOrderIdArray(ids, 500, "ids");
    const importedIds = importedOrders.filterImported(parsed);
    if (!response.destroyed) serveJson(response, 200, { importedIds });
  } catch (error) {
    if (!response.destroyed) {
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { message: error.message });
      } else {
        reportError();
        serveJson(response, 500, { message: "Не удалось проверить статус переноса заказов в 1С." });
      }
    }
  }
  return true;
}
