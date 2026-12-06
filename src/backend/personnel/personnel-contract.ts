import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { validCalendarDate } from "../nomenclature/incoming-contract.ts";

export type PersonnelClientType = "all" | "individual" | "legal";
export type PersonnelDocumentKind = "order" | "workOrder" | "retail";

export type PersonnelRequest =
  | { view: "grossProfitRanking"; from: string; to: string; clientType: PersonnelClientType }
  | { view: "grossProfitDetails"; employeeId: string; from: string; to: string; clientType: PersonnelClientType };

export interface PersonnelGrossProfitSummary {
  employeesCount: number;
  liveClients: number;
  soldQuantity: number;
  retailAmount: number;
  purchaseAmount: number;
  grossProfit: number;
  marginPercent: number;
}

export interface PersonnelGrossProfitEmployee {
  id: string;
  name: string;
  rank: number;
  liveClients: number;
  soldQuantity: number;
  retailAmount: number;
  purchaseAmount: number;
  grossProfit: number;
  marginPercent: number;
}

export interface PersonnelEmployeeSummary {
  id: string;
  name: string;
  liveClients: number;
  soldQuantity: number;
  retailAmount: number;
  purchaseAmount: number;
  grossProfit: number;
  marginPercent: number;
}

export type PersonnelPaymentMode = "cash" | "card";

export interface PersonnelGrossProfitItem {
  date: string;
  documentName: string;
  documentKind: PersonnelDocumentKind;
  paymentMode?: PersonnelPaymentMode;
  clientName: string;
  clientType: "individual" | "legal";
  productId: string;
  productName: string;
  article: string;
  quantity: number;
  retailPrice: number;
  retailAmount: number;
  purchasePrice: number;
  purchaseAmount: number;
  grossProfit: number;
  sellerName: string;
  sellerDiffers: boolean;
}

export interface PersonnelGrossProfitClient {
  id: string;
  name: string;
  clientType: "individual" | "legal";
  brand: string;
  model: string;
  plate: string;
  phone: string;
}

export type PersonnelResult =
  | {
      view: "grossProfitRanking";
      from: string;
      to: string;
      clientType: PersonnelClientType;
      summary: PersonnelGrossProfitSummary;
      employees: PersonnelGrossProfitEmployee[];
    }
  | {
      view: "grossProfitDetails";
      from: string;
      to: string;
      clientType: PersonnelClientType;
      employee: PersonnelEmployeeSummary;
      items: PersonnelGrossProfitItem[];
      clients?: PersonnelGrossProfitClient[];
    };

const detailsRoute = /^\/api\/personnel\/gross-profit\/employees\/([^/]+)$/;

function parseEmployeeId(value: unknown): string {
  if (value === "unassigned") return "unassigned";
  return parseUuid(value);
}

function parseClientType(value: unknown): PersonnelClientType {
  if (value === null || value === undefined || value === "") return "all";
  if (value === "all" || value === "individual" || value === "legal") return value;
  throw new NomenclatureError(400, "invalid_personnel_query", "Некорректный фильтр типа клиентов.");
}

function parsePeriod(params: URLSearchParams): { from: string; to: string } {
  const from = params.get("from");
  const to = params.get("to");
  if (!validCalendarDate(from) || !validCalendarDate(to) || from > to) {
    throw new NomenclatureError(400, "invalid_personnel_query", "Укажите корректный период (с и по).");
  }
  return { from, to };
}

export function parsePersonnelRequest(pathname: string, searchParams: URLSearchParams): PersonnelRequest {
  const allowedKeys = new Set(["from", "to", "clientType"]);
  for (const key of searchParams.keys()) {
    if (!allowedKeys.has(key) || searchParams.getAll(key).length > 1) {
      throw new NomenclatureError(400, "invalid_personnel_query", "Неизвестные параметры запроса персонала.");
    }
  }
  const { from, to } = parsePeriod(searchParams);
  const clientType = parseClientType(searchParams.get("clientType"));
  if (pathname === "/api/personnel/gross-profit") {
    return { view: "grossProfitRanking", from, to, clientType };
  }
  const match = detailsRoute.exec(pathname);
  if (match) {
    let rawId: string;
    try {
      rawId = decodeURIComponent(match[1]);
    } catch {
      throw new NomenclatureError(400, "invalid_personnel_query", "Некорректный идентификатор сотрудника.");
    }
    const employeeId = parseEmployeeId(rawId);
    return { view: "grossProfitDetails", employeeId, from, to, clientType };
  }
  throw new NomenclatureError(404, "not_found", "Маршрут персонала не найден.");
}

function finiteNumber(value: unknown, field: string, min = -1e15, max = 1e15): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new NomenclatureError(400, "invalid_personnel", `Некорректное числовое поле ${field}.`);
  }
  return value;
}

function cleanString(value: unknown, field: string, maxLength: number, allowEmpty = true): string {
  if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new NomenclatureError(400, "invalid_personnel", `Некорректное текстовое поле ${field}.`);
  }
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) {
    throw new NomenclatureError(400, "invalid_personnel", `Пустое поле ${field}.`);
  }
  return trimmed;
}

export function parsePersonnelResult(value: unknown): PersonnelResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректный ответ 1С по персоналу.");
  }
  const view = (value as { view?: unknown }).view;
  if (view === "grossProfitRanking") {
    const data = objectFields(value, ["view", "from", "to", "clientType", "summary", "employees"]);
    if (!validCalendarDate(data.from) || !validCalendarDate(data.to) || data.from > data.to) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный период в ответе 1С.");
    }
    const clientType = parseClientType(data.clientType);
    const summaryRaw = objectFields(data.summary, [
      "employeesCount", "liveClients", "soldQuantity", "retailAmount", "purchaseAmount", "grossProfit", "marginPercent",
    ]);
    const summary: PersonnelGrossProfitSummary = {
      employeesCount: finiteNumber(summaryRaw.employeesCount, "employeesCount", 0, 100_000),
      liveClients: finiteNumber(summaryRaw.liveClients, "liveClients", 0, 1e9),
      soldQuantity: finiteNumber(summaryRaw.soldQuantity, "soldQuantity"),
      retailAmount: finiteNumber(summaryRaw.retailAmount, "retailAmount"),
      purchaseAmount: finiteNumber(summaryRaw.purchaseAmount, "purchaseAmount"),
      grossProfit: finiteNumber(summaryRaw.grossProfit, "grossProfit"),
      marginPercent: finiteNumber(summaryRaw.marginPercent, "marginPercent", -1e6, 1e6),
    };
    if (!Array.isArray(data.employees) || data.employees.length > 5_000) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список сотрудников.");
    }
    const seenIds = new Set<string>();
    const employees: PersonnelGrossProfitEmployee[] = data.employees.map((entry) => {
      const row = objectFields(entry, [
        "id", "name", "rank", "liveClients", "soldQuantity", "retailAmount", "purchaseAmount", "grossProfit", "marginPercent",
      ]);
      const id = parseEmployeeId(row.id);
      if (seenIds.has(id)) {
        throw new NomenclatureError(400, "invalid_personnel", "Повторяющийся сотрудник в рейтинге.");
      }
      seenIds.add(id);
      return {
        id,
        name: cleanString(row.name, "name", 250, false),
        rank: finiteNumber(row.rank, "rank", 1, 100_000),
        liveClients: finiteNumber(row.liveClients, "liveClients", 0, 1e9),
        soldQuantity: finiteNumber(row.soldQuantity, "soldQuantity"),
        retailAmount: finiteNumber(row.retailAmount, "retailAmount"),
        purchaseAmount: finiteNumber(row.purchaseAmount, "purchaseAmount"),
        grossProfit: finiteNumber(row.grossProfit, "grossProfit"),
        marginPercent: finiteNumber(row.marginPercent, "marginPercent", -1e6, 1e6),
      };
    });
    return { view: "grossProfitRanking", from: data.from, to: data.to, clientType, summary, employees };
  }

  if (view === "grossProfitDetails") {
    const data = objectFields(value, ["view", "from", "to", "clientType", "employee", "items", "clients"]);
    if (!validCalendarDate(data.from) || !validCalendarDate(data.to) || data.from > data.to) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный период детализации.");
    }
    const clientType = parseClientType(data.clientType);
    const empRaw = objectFields(data.employee, [
      "id", "name", "liveClients", "soldQuantity", "retailAmount", "purchaseAmount", "grossProfit", "marginPercent",
    ]);
    const employee: PersonnelEmployeeSummary = {
      id: parseEmployeeId(empRaw.id),
      name: cleanString(empRaw.name, "employee.name", 250, false),
      liveClients: finiteNumber(empRaw.liveClients, "employee.liveClients", 0, 1e9),
      soldQuantity: finiteNumber(empRaw.soldQuantity, "employee.soldQuantity"),
      retailAmount: finiteNumber(empRaw.retailAmount, "employee.retailAmount"),
      purchaseAmount: finiteNumber(empRaw.purchaseAmount, "employee.purchaseAmount"),
      grossProfit: finiteNumber(empRaw.grossProfit, "employee.grossProfit"),
      marginPercent: finiteNumber(empRaw.marginPercent, "employee.marginPercent", -1e6, 1e6),
    };
    if (!Array.isArray(data.items) || data.items.length > 50_000) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список проданных товаров.");
    }
    const items: PersonnelGrossProfitItem[] = data.items.map((entry) => {
      const row = objectFields(entry, [
        "date", "documentName", "documentKind", "paymentMode", "clientName", "clientType", "productId",
        "productName", "article", "quantity", "retailPrice", "retailAmount",
        "purchasePrice", "purchaseAmount", "grossProfit", "sellerName", "sellerDiffers",
      ]);
      const date = cleanString(row.date, "date", 32, false);
      if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/.test(date)) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата позиции.");
      }
      if (row.documentKind !== "order" && row.documentKind !== "workOrder" && row.documentKind !== "retail") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный вид документа.");
      }
      let paymentMode: PersonnelPaymentMode | undefined;
      if (row.paymentMode !== undefined) {
        if (row.paymentMode !== "cash" && row.paymentMode !== "card") {
          throw new NomenclatureError(400, "invalid_personnel", "Некорректный способ оплаты в позиции.");
        }
        paymentMode = row.paymentMode;
      }
      if (row.clientType !== "individual" && row.clientType !== "legal") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный тип клиента в позиции.");
      }
      if (typeof row.sellerDiffers !== "boolean") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный признак отличия продавца.");
      }
      const productId = row.productId === "" ? "" : parseUuid(row.productId);
      const item: PersonnelGrossProfitItem = {
        date,
        documentName: cleanString(row.documentName, "documentName", 300),
        documentKind: row.documentKind,
        clientName: cleanString(row.clientName, "clientName", 300),
        clientType: row.clientType,
        productId,
        productName: cleanString(row.productName, "productName", 500),
        article: cleanString(row.article, "article", 100),
        quantity: finiteNumber(row.quantity, "quantity"),
        retailPrice: finiteNumber(row.retailPrice, "retailPrice"),
        retailAmount: finiteNumber(row.retailAmount, "retailAmount"),
        purchasePrice: finiteNumber(row.purchasePrice, "purchasePrice"),
        purchaseAmount: finiteNumber(row.purchaseAmount, "purchaseAmount"),
        grossProfit: finiteNumber(row.grossProfit, "grossProfit"),
        sellerName: cleanString(row.sellerName, "sellerName", 300),
        sellerDiffers: row.sellerDiffers,
      };
      if (paymentMode !== undefined) item.paymentMode = paymentMode;
      return item;
    });
    let clients: PersonnelGrossProfitClient[] | undefined;
    if (data.clients !== undefined) {
      if (!Array.isArray(data.clients) || data.clients.length > 20_000) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный список уникальных клиентов.");
      }
      const seenClients = new Set<string>();
      clients = data.clients.map((entry) => {
        const row = objectFields(entry, ["id", "name", "clientType", "brand", "model", "plate", "phone"]);
        const id = parseUuid(row.id);
        if (seenClients.has(id)) {
          throw new NomenclatureError(400, "invalid_personnel", "Повторяющийся клиент в списке.");
        }
        seenClients.add(id);
        if (row.clientType !== "individual" && row.clientType !== "legal") {
          throw new NomenclatureError(400, "invalid_personnel", "Некорректный тип уникального клиента.");
        }
        return {
          id,
          name: cleanString(row.name, "client.name", 300),
          clientType: row.clientType,
          brand: cleanString(row.brand, "client.brand", 120),
          model: cleanString(row.model, "client.model", 120),
          plate: cleanString(row.plate, "client.plate", 50),
          phone: cleanString(row.phone, "client.phone", 60),
        };
      });
    }
    return clients === undefined
      ? { view: "grossProfitDetails", from: data.from, to: data.to, clientType, employee, items }
      : { view: "grossProfitDetails", from: data.from, to: data.to, clientType, employee, items, clients };
  }

  throw new NomenclatureError(400, "invalid_personnel", "Неизвестный вид ответа 1С по персоналу.");
}

export function validatePersonnelResponse(expected: PersonnelRequest, actual: PersonnelResult): void {
  if (actual.view !== expected.view
    || actual.from !== expected.from
    || actual.to !== expected.to
    || actual.clientType !== expected.clientType) {
    throw new NomenclatureError(400, "invalid_personnel", "Ответ 1С не соответствует параметрам запроса персонала.");
  }
  if (expected.view === "grossProfitDetails" && actual.view === "grossProfitDetails"
    && actual.employee.id !== expected.employeeId) {
    throw new NomenclatureError(400, "invalid_personnel", "Ответ 1С относится к другому сотруднику.");
  }
}
