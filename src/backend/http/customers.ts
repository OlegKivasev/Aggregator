import type { IncomingMessage, ServerResponse } from "node:http";
import type { RepairVisibility } from "../auth/user-position-store.ts";
import { NomenclatureError, parseUuid } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import {
  customerDocumentForUser,
  customersHistoryForUser,
  parseClientTypeParam,
  parseCustomerDirectionParam,
  parseCustomerSortParam,
  parseLimitParam,
  parseOffsetParam,
  parseSearchQueryParam,
  type CustomersRequest,
} from "../customers/customers-contract.ts";
import { readJsonBody } from "./request-body.ts";
import { serveJson } from "./responses.ts";

const customerCardRoute = /^\/api\/customers\/([^/]+)$/;
const customerDeletionMarkRoute = /^\/api\/customers\/([^/]+)\/deletion-mark$/;
const customerHistoryRoute = /^\/api\/customers\/([^/]+)\/history$/;
const customerDocumentRoute = /^\/api\/customers\/documents\/([^/]+)$/;

function decodeId(raw: string, label: string): string {
  try {
    return parseUuid(decodeURIComponent(raw));
  } catch {
    throw new NomenclatureError(400, "invalid_customers", `Некорректный идентификатор ${label}.`);
  }
}

export async function serveCustomers(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  service: NomenclatureService,
  recheckAccess: () => boolean,
  canOpenProductCards: () => boolean,
  reportError: () => void,
  getVisibility: () => RepairVisibility | undefined = () => undefined,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  if (request.method === "POST") {
    const match = customerDeletionMarkRoute.exec(url.pathname);
    if (!match) {
      serveJson(response, 404, { message: "Маршрут покупателей не найден." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      const customerId = decodeId(match[1], "покупателя");
      const rawBody = await readJsonBody(request, 2048);
      const bodyObj = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : {};
      const mark = bodyObj.mark === undefined ? true : Boolean(bodyObj.mark);
      const result = await service.loadCustomers({ view: "setDeletionMark", customerId, mark }, controller.signal);
      if (response.destroyed || !recheckAccess()) return;
      serveJson(response, 200, result);
    } catch (error) {
      if (response.destroyed || controller.signal.aborted) return;
      if (error instanceof NomenclatureError) {
        serveJson(response, error.statusCode, { message: error.message, code: error.code });
        return;
      }
      reportError();
      serveJson(response, 500, { message: "Внутренняя ошибка при изменении пометки удаления покупателя." });
    } finally {
      response.off("close", abort);
    }
    return;
  }
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET, POST");
    serveJson(response, 405, { message: "Метод не поддерживается." });
    return;
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  response.once("close", abort);

  try {
    let job: CustomersRequest;
    const { pathname, searchParams } = url;

    if (pathname === "/api/customers") {
      const allowed = new Set(["query", "clientType", "includeInactive", "sort", "direction", "tail", "offset", "limit"]);
      for (const key of searchParams.keys()) {
        if (!allowed.has(key)) throw new NomenclatureError(400, "invalid_customers", "Неизвестный параметр поиска покупателей.");
      }
      const query = parseSearchQueryParam(searchParams.get("query"));
      const clientType = parseClientTypeParam(searchParams.get("clientType"));
      const rawInactive = searchParams.get("includeInactive");
      if (rawInactive !== null && rawInactive !== "0" && rawInactive !== "1") {
        throw new NomenclatureError(400, "invalid_customers", "Некорректный параметр includeInactive.");
      }
      const sort = parseCustomerSortParam(searchParams.get("sort"));
      const direction = parseCustomerDirectionParam(searchParams.get("direction"));
      const rawTail = searchParams.get("tail");
      if (rawTail !== null && rawTail !== "0" && rawTail !== "1") {
        throw new NomenclatureError(400, "invalid_customers", "Некорректный параметр tail.");
      }
      const offset = parseOffsetParam(searchParams.get("offset"), 5000);
      const limit = parseLimitParam(searchParams.get("limit"), 50, 100);
      job = {
        view: "list",
        ...(query ? { query } : {}),
        clientType,
        ...(rawInactive === "1" ? { includeInactive: true } : {}),
        ...(sort !== "name" ? { sort } : {}),
        ...(direction !== "asc" ? { direction } : {}),
        ...(rawTail === "1" ? { tail: true } : {}),
        offset,
        limit,
      };
    } else if (customerDocumentRoute.test(pathname)) {
      const allowed = new Set(["type"]);
      for (const key of searchParams.keys()) {
        if (!allowed.has(key)) throw new NomenclatureError(400, "invalid_customers", "Неизвестный параметр документа.");
      }
      const documentId = decodeId(customerDocumentRoute.exec(pathname)![1], "документа");
      const rawType = searchParams.get("type") ?? "order";
      if (rawType !== "order" && rawType !== "receipt") {
        throw new NomenclatureError(400, "invalid_customers", "Некорректный тип документа.");
      }
      job = { view: "document", documentId, documentType: rawType };
    } else if (customerHistoryRoute.test(pathname)) {
      const allowed = new Set(["contractId", "query", "goodsOffset", "worksOffset", "limit"]);
      for (const key of searchParams.keys()) {
        if (!allowed.has(key)) throw new NomenclatureError(400, "invalid_customers", "Неизвестный параметр истории.");
      }
      const customerId = decodeId(customerHistoryRoute.exec(pathname)![1], "покупателя");
      const rawContractId = searchParams.get("contractId")?.trim() ?? "";
      const contractId = rawContractId ? decodeId(rawContractId, "договора") : "";
      const query = parseSearchQueryParam(searchParams.get("query"));
      const goodsOffset = parseOffsetParam(searchParams.get("goodsOffset"), 10_000);
      const worksOffset = parseOffsetParam(searchParams.get("worksOffset"), 10_000);
      const limit = parseLimitParam(searchParams.get("limit"), 500, 500);
      job = {
        view: "history",
        scope: contractId ? "contract" : "customer",
        customerId,
        ...(contractId ? { contractId } : {}),
        ...(query ? { query } : {}),
        ...(goodsOffset ? { goodsOffset } : {}),
        ...(worksOffset ? { worksOffset } : {}),
        limit,
      };
    } else if (customerCardRoute.test(pathname)) {
      if (url.search) throw new NomenclatureError(400, "invalid_customers", "Параметры URL не поддерживаются.");
      const customerId = decodeId(customerCardRoute.exec(pathname)![1], "покупателя");
      job = { view: "card", customerId };
    } else {
      serveJson(response, 404, { message: "Маршрут покупателей не найден." });
      return;
    }

    const started = performance.now();
    const result = await service.loadCustomers(job, controller.signal);
    if (response.destroyed) return;
    if (!recheckAccess()) {
      throw new NomenclatureError(403, "forbidden", "Нет доступа к разделу «Покупатели».");
    }
    response.setHeader(
      "Server-Timing",
      `customers;dur=${(performance.now() - started).toFixed(1)};desc="${job.view}"`,
    );
    if ((result.view === "card" || result.view === "history" || result.view === "document") && !result.found) {
      serveJson(response, 404, { code: "not_found", message: "Запись не найдена в 1С." });
      return;
    }
    const visibility = getVisibility();
    const projected = result.view === "history"
      ? customersHistoryForUser(result, visibility)
      : result.view === "document"
        ? customerDocumentForUser(result, visibility)
        : result;
    serveJson(response, 200, { ...projected, canOpenProductCards: canOpenProductCards() });
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof NomenclatureError) {
      const message = error.code === "stock_timeout"
        ? "1С не ответила вовремя. Повторите загрузку данных покупателей."
        : error.code === "stock_failed"
          ? "Не удалось получить данные покупателей из 1С."
          : error.message;
      serveJson(response, error.statusCode, { code: error.code, message });
    } else {
      reportError();
      serveJson(response, 500, { message: "Не удалось обработать запрос по покупателям." });
    }
  } finally {
    response.removeListener("close", abort);
  }
}
