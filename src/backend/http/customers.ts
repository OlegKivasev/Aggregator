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
  vehiclePartsSalesForUser,
  type CustomerClientKind,
  type CustomersRequest,
} from "../customers/customers-contract.ts";
import { validCalendarDate } from "../nomenclature/incoming-contract.ts";
import { readJsonBody } from "./request-body.ts";
import { serveJson } from "./responses.ts";

const customerCardRoute = /^\/api\/customers\/([^/]+)$/;
const customerDeletionMarkRoute = /^\/api\/customers\/([^/]+)\/deletion-mark$/;
const customerContractsRoute = /^\/api\/customers\/([^/]+)\/contracts$/;
const customerContractItemRoute = /^\/api\/customers\/([^/]+)\/contracts\/([^/]+)$/;
const customerContractDeletionMarkRoute = /^\/api\/customers\/([^/]+)\/contracts\/([^/]+)\/deletion-mark$/;
const customerHistoryRoute = /^\/api\/customers\/([^/]+)\/history$/;
const customerDocumentRoute = /^\/api\/customers\/documents\/([^/]+)$/;

function decodeId(raw: string, label: string): string {
  try {
    return parseUuid(decodeURIComponent(raw));
  } catch {
    throw new NomenclatureError(400, "invalid_customers", `Некорректный идентификатор ${label}.`);
  }
}

function parseSavePayload(raw: unknown, customerId?: string): Extract<CustomersRequest, { view: "saveCustomer" }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new NomenclatureError(400, "invalid_customers", "Некорректные данные покупателя.");
  }
  const b = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.normalize("NFC").trim().slice(0, max) : "");
  const name = str(b.name, 300);
  const fullName = str(b.fullName, 500) || name;
  if (!name && !fullName) {
    throw new NomenclatureError(400, "invalid_customers", "Укажите наименование покупателя.");
  }
  const rawKind = b.clientKind;
  const clientKind: CustomerClientKind = rawKind === "legal" || rawKind === "entrepreneur" ? rawKind : "individual";
  const rawYear = b.vehicleYear;
  const yearNum = rawYear === null || rawYear === undefined || rawYear === "" ? 0 : Number(rawYear);
  if (!Number.isFinite(yearNum) || yearNum < 0 || yearNum > 2100) {
    throw new NomenclatureError(400, "invalid_customers", "Некорректный год автомобиля.");
  }
  const rawBrandId = str(b.vehicleBrandId, 36);
  const rawModelId = str(b.vehicleModelId, 36);
  const rawOpfId = str(b.opfId, 36);
  const rawPriorityOrgId = str(b.priorityOrganizationId, 36);
  return {
    view: "saveCustomer",
    ...(customerId ? { customerId } : {}),
    clientKind,
    isBuyer: b.isBuyer === undefined ? true : Boolean(b.isBuyer),
    isSupplier: Boolean(b.isSupplier),
    isOther: Boolean(b.isOther),
    inactive: Boolean(b.inactive),
    name: name || fullName.slice(0, 100),
    fullName,
    opfId: rawOpfId ? parseUuid(rawOpfId) : "",
    orgName: str(b.orgName, 300),
    priorityOrganizationId: rawPriorityOrgId ? parseUuid(rawPriorityOrgId) : "",
    inn: str(b.inn, 32),
    kpp: str(b.kpp, 32),
    plate: str(b.plate, 50),
    vin: str(b.vin, 100),
    vehicleBrandId: rawBrandId ? parseUuid(rawBrandId) : "",
    vehicleBrand: str(b.vehicleBrand, 150),
    vehicleModelId: rawModelId ? parseUuid(rawModelId) : "",
    vehicleModel: str(b.vehicleModel, 200),
    vehicleYear: Math.trunc(yearNum),
    phone: str(b.phone, 100),
    comment: str(b.comment, 1000),
  };
}

function parseSaveContractPayload(
  raw: unknown,
  customerId: string,
  contractId?: string,
): Extract<CustomersRequest, { view: "saveContract" }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new NomenclatureError(400, "invalid_customers", "Некорректные данные договора.");
  }
  const b = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.normalize("NFC").trim().slice(0, max) : "");
  const name = str(b.name, 300);
  if (!name) {
    throw new NomenclatureError(400, "invalid_customers", "Укажите наименование договора.");
  }
  const rawYear = b.vehicleYear;
  const yearNum = rawYear === null || rawYear === undefined || rawYear === "" ? 0 : Number(rawYear);
  if (!Number.isFinite(yearNum) || yearNum < 0 || yearNum > 2100) {
    throw new NomenclatureError(400, "invalid_customers", "Некорректный год автомобиля.");
  }
  const rawOrgId = str(b.organizationId, 36);
  const rawBrandId = str(b.vehicleBrandId, 36);
  const rawModelId = str(b.vehicleModelId, 36);
  return {
    view: "saveContract",
    customerId,
    ...(contractId ? { contractId } : {}),
    name,
    organizationId: rawOrgId ? parseUuid(rawOrgId) : "",
    signed: Boolean(b.signed),
    inactive: Boolean(b.inactive),
    plate: str(b.plate, 50),
    vin: str(b.vin, 100),
    vehicleBrandId: rawBrandId ? parseUuid(rawBrandId) : "",
    vehicleModelId: rawModelId ? parseUuid(rawModelId) : "",
    vehicleYear: Math.trunc(yearNum),
    comment: str(b.comment, 500),
  };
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
  if (request.method === "POST" || request.method === "PUT") {
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      const delMatch = request.method === "POST" ? customerDeletionMarkRoute.exec(url.pathname) : null;
      const contractDelMatch = request.method === "POST" ? customerContractDeletionMarkRoute.exec(url.pathname) : null;
      const createContractMatch = request.method === "POST" ? customerContractsRoute.exec(url.pathname) : null;
      const updateContractMatch = request.method === "PUT" ? customerContractItemRoute.exec(url.pathname) : null;
      const updateMatch = request.method === "PUT" ? customerCardRoute.exec(url.pathname) : null;
      let job: CustomersRequest;
      if (delMatch) {
        const customerId = decodeId(delMatch[1], "покупателя");
        const rawBody = await readJsonBody(request, 2048);
        const bodyObj = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
          ? (rawBody as Record<string, unknown>)
          : {};
        const mark = bodyObj.mark === undefined ? true : Boolean(bodyObj.mark);
        job = { view: "setDeletionMark", customerId, mark };
      } else if (contractDelMatch) {
        const customerId = decodeId(contractDelMatch[1], "покупателя");
        const contractId = decodeId(contractDelMatch[2], "договора");
        const rawBody = await readJsonBody(request, 2048);
        const bodyObj = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
          ? (rawBody as Record<string, unknown>)
          : {};
        const mark = bodyObj.mark === undefined ? true : Boolean(bodyObj.mark);
        job = { view: "setContractDeletionMark", customerId, contractId, mark };
      } else if (createContractMatch) {
        const customerId = decodeId(createContractMatch[1], "покупателя");
        const rawBody = await readJsonBody(request, 16_384);
        job = parseSaveContractPayload(rawBody, customerId);
      } else if (updateContractMatch) {
        const customerId = decodeId(updateContractMatch[1], "покупателя");
        const contractId = decodeId(updateContractMatch[2], "договора");
        const rawBody = await readJsonBody(request, 16_384);
        job = parseSaveContractPayload(rawBody, customerId, contractId);
      } else if (request.method === "POST" && url.pathname === "/api/customers") {
        const rawBody = await readJsonBody(request, 16_384);
        job = parseSavePayload(rawBody);
      } else if (updateMatch) {
        const customerId = decodeId(updateMatch[1], "покупателя");
        const rawBody = await readJsonBody(request, 16_384);
        job = parseSavePayload(rawBody, customerId);
      } else {
        serveJson(response, 404, { message: "Маршрут покупателей не найден." });
        return;
      }
      const result = await service.loadCustomers(job, controller.signal);
      if (response.destroyed || !recheckAccess()) return;
      serveJson(response, 200, result);
    } catch (error) {
      if (response.destroyed || controller.signal.aborted) return;
      if (error instanceof NomenclatureError) {
        serveJson(response, error.statusCode, { message: error.message, code: error.code });
        return;
      }
      reportError();
      serveJson(response, 500, { message: "Внутренняя ошибка при сохранении покупателя." });
    } finally {
      response.off("close", abort);
    }
    return;
  }
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET, POST, PUT");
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
    } else if (pathname === "/api/customers/form-options") {
      if (url.search) throw new NomenclatureError(400, "invalid_customers", "Параметры URL не поддерживаются.");
      job = { view: "formOptions" };
    } else if (pathname === "/api/customers/vehicle-options") {
      const allowed = new Set(["kind", "brandId", "query"]);
      for (const key of searchParams.keys()) {
        if (!allowed.has(key)) throw new NomenclatureError(400, "invalid_customers", "Неизвестный параметр подбора автомобиля.");
      }
      const rawKind = searchParams.get("kind") ?? "brand";
      if (rawKind !== "brand" && rawKind !== "model" && rawKind !== "synonyms") {
        throw new NomenclatureError(400, "invalid_customers", "Некорректный вид подбора автомобиля.");
      }
      const rawBrandId = searchParams.get("brandId")?.trim() ?? "";
      const brandId = rawBrandId ? decodeId(rawBrandId, "марки") : "";
      const query = parseSearchQueryParam(searchParams.get("query"));
      job = {
        view: "vehicleOptions",
        kind: rawKind,
        ...(brandId ? { brandId } : {}),
        ...(query ? { query } : {}),
      };
    } else if (pathname === "/api/customers/vehicle-parts-init") {
      if (url.search) throw new NomenclatureError(400, "invalid_customers", "Параметры URL не поддерживаются.");
      job = { view: "vehiclePartsInit" };
    } else if (pathname === "/api/customers/vehicle-parts-sales") {
      const allowed = new Set(["brandId", "modelId", "query", "priceTypeId", "dateFrom", "dateTo", "tail", "offset", "limit"]);
      for (const key of searchParams.keys()) {
        if (!allowed.has(key)) throw new NomenclatureError(400, "invalid_customers", "Неизвестный параметр поиска по авто.");
      }
      const rawBrandId = searchParams.get("brandId")?.trim() ?? "";
      if (!rawBrandId) throw new NomenclatureError(400, "invalid_customers", "Выберите марку автомобиля.");
      const brandId = decodeId(rawBrandId, "марки");
      const rawModelId = searchParams.get("modelId")?.trim() ?? "";
      const modelId = rawModelId ? decodeId(rawModelId, "модели") : "";
      const rawPriceTypeId = searchParams.get("priceTypeId")?.trim() ?? "";
      const priceTypeId = rawPriceTypeId ? decodeId(rawPriceTypeId, "вида цен") : "";
      const query = parseSearchQueryParam(searchParams.get("query"));
      const dateFrom = searchParams.get("dateFrom")?.trim() ?? "";
      const dateTo = searchParams.get("dateTo")?.trim() ?? "";
      if (dateFrom && !validCalendarDate(dateFrom)) {
        throw new NomenclatureError(400, "invalid_customers", "Некорректная дата начала периода.");
      }
      if (dateTo && !validCalendarDate(dateTo)) {
        throw new NomenclatureError(400, "invalid_customers", "Некорректная дата окончания периода.");
      }
      if (dateFrom && dateTo && dateFrom > dateTo) {
        throw new NomenclatureError(400, "invalid_customers", "Дата начала периода не может быть позже даты окончания.");
      }
      const rawTail = searchParams.get("tail");
      if (rawTail !== null && rawTail !== "1" && rawTail !== "0") {
        throw new NomenclatureError(400, "invalid_customers", "Некорректный параметр tail.");
      }
      const offset = parseOffsetParam(searchParams.get("offset"), 10000);
      const limit = parseLimitParam(searchParams.get("limit"), 100, 200);
      job = {
        view: "vehiclePartsSales",
        brandId,
        ...(modelId ? { modelId } : {}),
        ...(query ? { query } : {}),
        ...(priceTypeId ? { priceTypeId } : {}),
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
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
      : result.view === "vehiclePartsSales"
        ? vehiclePartsSalesForUser(result, visibility)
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
