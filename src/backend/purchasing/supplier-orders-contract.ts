import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { validCalendarDate } from "../nomenclature/incoming-contract.ts";
import { parseStockDetails, type StockDetails } from "../nomenclature/stock-details.ts";

export const supplierOrdersPageSize = 50;
const sortFields = ["receiptStatus", "posted", "date", "number", "state", "supplier", "buyer", "amount", "expectedDate"] as const;
const completionFilters = ["all", "active", "completed"] as const;
const receiptStatuses = ["none", "partial", "full", "empty"] as const;
type SortField = typeof sortFields[number];
type SortDirection = "asc" | "desc";
type SortValue = string | number | null;
export type CompletionFilter = typeof completionFilters[number];
export type ReceiptStatus = typeof receiptStatuses[number];

export interface SupplierOrderStateOption { id: string; name: string; completed: boolean }
export interface SupplierOrderVatRate { id: string; name: string; rate: number; calc: boolean; exempt: boolean }

export interface SaveSupplierOrderRowInput {
  lineNumber?: number;
  productId: string;
  quantity: number;
  price?: number | null;
  vatRateId?: string;
  returnDays?: number | null;
  expectedDate?: string | null;
  cancelled?: boolean;
}

export interface NewWorkOrderInput {
  partyId: string;
  contractId: string;
}

export interface SaveSupplierOrderInput {
  orderId: string;
  version: string;
  date: string;
  stateId: string;
  partyId: string;
  contractId: string;
  customerOrderId: string;
  newWorkOrder?: NewWorkOrderInput;
  performerId?: string;
  organizationId: string;
  warehouseId: string;
  incomingNumber: string;
  incomingDate: string;
  comment: string;
  vat: boolean;
  vatIncluded: boolean;
  post: boolean;
  rows: SaveSupplierOrderRowInput[];
}

export interface SupplierOrderImportPrepareItem {
  article: string;
  brand: string;
  title: string;
  quantity: number;
  price: number;
  deliveryDate: string;
  returnDays: number;
}
export interface SupplierOrderImportPrepareOrder {
  id: string;
  baseOrderId?: string;
  number: string;
  sourceOrderNumber: string;
  supplier: string;
  counterpartyId: string;
  items: SupplierOrderImportPrepareItem[];
}
export interface SupplierOrderImportCommitItem extends SupplierOrderImportPrepareItem {
  productId: string;
  name: string;
  replacementIds?: string[];
}
export interface SupplierOrderImportCommitOrder {
  id: string;
  baseOrderId?: string;
  number: string;
  sourceOrderNumber: string;
  supplier: string;
  counterpartyId: string;
  customerOrderId: string;
  newWorkOrder?: NewWorkOrderInput;
  performerId?: string;
  organizationId?: string;
  warehouseId?: string;
  items: SupplierOrderImportCommitItem[];
}
export type SupplierOrderBatchCompletionVariant = "success" | "cancelled" | "active";
export interface SupplierOrderBatchSetStateInput {
  ids: string[];
  completionVariant: SupplierOrderBatchCompletionVariant;
}

interface SupplierOrdersCursor { date: string; id: string }
interface ListOptions {
  sort: SortField;
  direction: SortDirection;
  query: string;
  completion?: CompletionFilter;
  from?: string;
  to?: string;
}
export type SupplierOrdersRequest =
  | { view: "list"; after: SupplierOrdersCursor | null }
  | ({ view: "listPage"; after: { id: string; value: SortValue } | null } & ListOptions)
  | { view: "order"; id: string }
  | { view: "newOrder" }
  | ({ view: "saveOrder"; userId: string | null; userName: string; actionId: string } & SaveSupplierOrderInput)
  | { view: "prepareReceipt"; id: string }
  | { view: "prepareMultiReceipt"; ids: string[] }
  | { view: "reconcileData"; from: string; to: string; counterpartyIds: string[]; includeCompleted?: boolean; orderIds?: string[] }
  | { view: "importPrepare"; orders: SupplierOrderImportPrepareOrder[] }
  | { view: "importCommit"; orders: SupplierOrderImportCommitOrder[]; userId: string | null; userName: string; actionId: string }
  | { view: "batchSetState"; ids: string[]; completionVariant: SupplierOrderBatchCompletionVariant; userId: string | null; userName: string; actionId: string }
  | { view: "counterparties"; query: string; id: string | null }
  | { view: "users" }
  | { view: "addProduct"; orderId: string; productId: string; quantity: number; price?: number | null; returnDays?: number | null; expectedDate?: string | null; returnOrder?: boolean; userId: string | null; userName: string; actionId: string }
  | { view: "updateProduct"; orderId: string; lineNumber: number; productId: string; quantity: number; price?: number | null; returnDays?: number | null; expectedDate?: string | null; userId: string | null; userName: string; actionId: string }
  | { view: "removeProduct"; orderId: string; lineNumber: number; productId: string; userId: string | null; userName: string; actionId: string }
  | { view: "searchProducts"; search: string };

export interface SupplierCounterparty { id: string; name: string; taxId: string }
export interface OneCUser { id: string; name: string }

interface Summary extends SupplierOrdersCursor {
  number: string;
  supplier: string;
  buyer: string;
  amount: number | null;
  currency: string;
  market?: boolean;
  posted?: boolean;
  deletionMark?: boolean;
  state?: string;
  expectedDate?: string;
  completed?: boolean;
  cancelled?: boolean;
  receiptStatus?: ReceiptStatus;
}
interface Product {
  name: string;
  article: string;
  quantity: number;
}
export interface OrderProduct extends Product {
  lineNumber?: number;
  productId?: string;
  stockDetails?: StockDetails;
  stock: number;
  receipt: string;
  price: number | null;
  amount: number | null;
  tax?: number;
  total?: number | null;
  vatRateId?: string;
  vatRateName?: string;
  vatCalc?: boolean;
  rate?: number;
  returnDays: number;
  expectedDate: string | null;
  cancelled?: boolean;
}
export type SupplierOrderDetails = Summary & {
  market: boolean;
  contract: string;
  contractName?: string;
  partyId?: string;
  contractId?: string;
  stateId?: string;
  states?: SupplierOrderStateOption[];
  customerOrderId?: string;
  customerOrderKind?: string;
  performerId?: string;
  performerName?: string;
  customerOrderResponsibleId?: string;
  customerOrderResponsibleName?: string;
  organizationId?: string;
  organization?: string;
  warehouseId?: string;
  warehouse?: string;
  incomingNumber?: string;
  incomingDate?: string;
  comment?: string;
  baseDocId?: string;
  baseDocTitle?: string;
  baseDocKind?: string;
  vat?: boolean;
  vatIncluded?: boolean;
  vatRates?: SupplierOrderVatRate[];
  fixedReturnDays?: number;
  taxTotal?: number;
  editable?: boolean;
  version?: string;
  products: OrderProduct[];
};
export interface SupplierOrderSearchProduct {
  id: string;
  name: string;
  article: string;
  brand: string;
}
export type SupplierOrdersResult =
  | { view: "list"; orders: Summary[]; hasMore: boolean }
  | { view: "listPage"; orders: Summary[]; hasMore: boolean; lastValue?: SortValue }
  | { view: "order"; id: string; order: SupplierOrderDetails | null }
  | {
    view: "newOrder";
    date: string;
    organizationId: string;
    organization: string;
    warehouseId: string;
    warehouse: string;
    stateId: string;
    state: string;
    states: SupplierOrderStateOption[];
    vatRates: SupplierOrderVatRate[];
  }
  | { view: "saveOrder"; orderId: string; ok: boolean; posted: boolean; warning: string; error: string; order?: SupplierOrderDetails | null }
  | { view: "prepareReceipt"; receipt: Record<string, unknown> }
  | { view: "prepareMultiReceipt"; header: Record<string, unknown>; items: Record<string, unknown>[] }
  | {
    view: "reconcileData";
    documentCount: number;
    counterparties: {
      id: string;
      name: string;
      items: {
        article: string;
        brand: string;
        title: string;
        quantity: number;
        brandAliases: string;
        productId?: string;
        orders?: { id: string; number: string; date?: string }[];
      }[];
    }[];
    existingIds?: string[];
    existingOrderItems?: { id: string; items: { article: string; brand: string; quantity: number }[] }[];
  }
  | {
    view: "importPrepare";
    orders: Record<string, unknown>[];
    alreadyCreatedIds: string[];
    organizationId?: string;
    organization?: string;
    warehouseId?: string;
    warehouse?: string;
  }
  | { view: "importCommit"; created: { id: string; number: string }[]; alreadyExistedCount: number; importedIds: string[] }
  | {
    view: "batchSetState";
    updated: { id: string; number: string; state: string; completed: boolean; cancelled: boolean; posted: boolean }[];
    errors: { id: string; number: string; message: string }[];
  }
  | { view: "counterparties"; counterparties: SupplierCounterparty[] }
  | { view: "users"; users: OneCUser[] }
  | { view: "addProduct"; orderId: string; productId: string; added: boolean; posted: boolean; orderNumber: string; quantity: number; warning: string; error: string; order?: SupplierOrderDetails | null }
  | { view: "updateProduct"; orderId: string; ok: boolean; posted: boolean; warning: string; error: string; order?: SupplierOrderDetails | null }
  | { view: "removeProduct"; orderId: string; ok: boolean; posted: boolean; warning: string; error: string; order?: SupplierOrderDetails | null }
  | { view: "searchProducts"; items: SupplierOrderSearchProduct[] };

export function parseAddProductToSupplierOrderInput(value: unknown): {
  orderId: string;
  productId: string;
  quantity: number;
  price?: number | null;
  returnDays?: number | null;
  expectedDate?: string | null;
} {
  const data = objectFields(value, ["orderId", "productId", "quantity", "price", "returnDays", "expectedDate"]);
  const orderId = parseUuid(data.orderId);
  const productId = parseUuid(data.productId);
  const quantity = data.quantity;
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректное количество товара.");
  }
  let price: number | null | undefined;
  if (data.price !== undefined) {
    if (data.price === null) price = null;
    else if (typeof data.price !== "number" || !Number.isFinite(data.price) || data.price <= 0 || data.price > 1e12) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректную цену товара.");
    } else price = data.price;
  }
  let returnDays: number | null | undefined;
  if (data.returnDays !== undefined) {
    if (data.returnDays === null) returnDays = null;
    else if (typeof data.returnDays !== "number" || !Number.isSafeInteger(data.returnDays) || data.returnDays < 1 || data.returnDays > 9999) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректное количество дней на возврат.");
    } else returnDays = data.returnDays;
  }
  let expectedDate: string | null | undefined;
  if (data.expectedDate !== undefined) {
    if (data.expectedDate === null) expectedDate = null;
    else if (typeof data.expectedDate !== "string" || !validCalendarDate(data.expectedDate)) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректную дату поступления.");
    } else expectedDate = data.expectedDate;
  }
  return {
    orderId,
    productId,
    quantity,
    ...(price === undefined ? {} : { price }),
    ...(returnDays === undefined ? {} : { returnDays }),
    ...(expectedDate === undefined ? {} : { expectedDate }),
  };
}

export function parseUpdateSupplierOrderLineInput(orderIdRaw: string, lineNumberRaw: string, value: unknown): {
  orderId: string;
  lineNumber: number;
  productId: string;
  quantity: number;
  price?: number | null;
  returnDays?: number | null;
  expectedDate?: string | null;
} {
  const orderId = parseUuid(orderIdRaw);
  if (!/^[1-9]\d{0,5}$/.test(lineNumberRaw)) {
    throw new NomenclatureError(400, "invalid_supplier_orders", "Некорректный номер строки заказа.");
  }
  const lineNumber = Number(lineNumberRaw);
  const data = objectFields(value, ["productId", "quantity", "price", "returnDays", "expectedDate"]);
  const productId = parseUuid(data.productId);
  const quantity = data.quantity;
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректное количество товара.");
  }
  let price: number | null | undefined;
  if (data.price !== undefined) {
    if (data.price === null) price = null;
    else if (typeof data.price !== "number" || !Number.isFinite(data.price) || data.price <= 0 || data.price > 1e12) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректную цену товара.");
    } else price = data.price;
  }
  let returnDays: number | null | undefined;
  if (data.returnDays !== undefined) {
    if (data.returnDays === null) returnDays = null;
    else if (typeof data.returnDays !== "number" || !Number.isSafeInteger(data.returnDays) || data.returnDays < 0 || data.returnDays > 9999) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректное количество дней на возврат.");
    } else returnDays = data.returnDays;
  }
  let expectedDate: string | null | undefined;
  if (data.expectedDate !== undefined) {
    if (data.expectedDate === null || data.expectedDate === "") expectedDate = null;
    else if (typeof data.expectedDate !== "string" || !validCalendarDate(data.expectedDate)) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректную дату поступления.");
    } else expectedDate = data.expectedDate;
  }
  return {
    orderId,
    lineNumber,
    productId,
    quantity,
    ...(price === undefined ? {} : { price }),
    ...(returnDays === undefined ? {} : { returnDays }),
    ...(expectedDate === undefined ? {} : { expectedDate }),
  };
}

export function parseRemoveSupplierOrderLineInput(orderIdRaw: string, lineNumberRaw: string, productIdRaw: unknown): {
  orderId: string;
  lineNumber: number;
  productId: string;
} {
  const orderId = parseUuid(orderIdRaw);
  if (!/^[1-9]\d{0,5}$/.test(lineNumberRaw)) {
    throw new NomenclatureError(400, "invalid_supplier_orders", "Некорректный номер строки заказа.");
  }
  return { orderId, lineNumber: Number(lineNumberRaw), productId: parseUuid(productIdRaw) };
}

const invalid = () => new NomenclatureError(400, "invalid_supplier_orders", "Некорректные данные заказа поставщику.");

function dateTime(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value)
    || !validCalendarDate(value.slice(0, 10))) throw invalid();
  return value;
}

export function parseSupplierOrdersRequest(pathname: string, search: URLSearchParams): Extract<SupplierOrdersRequest, { view: "list" | "listPage" | "order" }> {
  if (pathname === "/api/purchasing/supplier-orders") {
    if ([...search.keys()].some((key) => !["after", "sort", "direction", "q", "completion", "from", "to"].includes(key) || search.getAll(key).length > 1)) throw invalid();
    const sort = search.get("sort") ?? "date";
    const direction = search.get("direction") ?? (sort === "date" ? "desc" : "asc");
    if (!sortFields.includes(sort as SortField) || direction !== "asc" && direction !== "desc") throw invalid();
    const query = text(search.get("q") ?? "", 100).normalize("NFC").replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
    if (query.length > 100) throw invalid();
    const completionRaw = search.get("completion");
    let completion: CompletionFilter | undefined;
    if (completionRaw !== null && completionRaw !== "") {
      if (!completionFilters.includes(completionRaw as CompletionFilter)) throw invalid();
      completion = completionRaw as CompletionFilter;
    }
    const fromRaw = search.get("from");
    let from: string | undefined;
    if (fromRaw !== null && fromRaw !== "") {
      if (!validCalendarDate(fromRaw)) throw invalid();
      from = fromRaw;
    }
    const toRaw = search.get("to");
    let to: string | undefined;
    if (toRaw !== null && toRaw !== "") {
      if (!validCalendarDate(toRaw)) throw invalid();
      to = toRaw;
    }
    const cursor = search.get("after");
    if (query || sort !== "date" || direction !== "desc" || completion !== undefined || from !== undefined || to !== undefined) {
      const options: ListOptions = {
        sort: sort as SortField,
        direction,
        query,
        ...(completion !== undefined ? { completion } : {}),
        ...(from !== undefined ? { from } : {}),
        ...(to !== undefined ? { to } : {}),
      };
      return { view: "listPage", ...options, after: cursor === null ? null : decodeCursor(cursor, options) };
    }
    if (cursor === null) return { view: "list", after: null };
    const parts = cursor.split(".");
    if (parts.length !== 2) throw invalid();
    return { view: "list", after: { date: dateTime(parts[0]), id: parseUuid(parts[1]) } };
  }
  const route = /^\/api\/purchasing\/supplier-orders\/([^/]+)$/.exec(pathname);
  if (!route) throw new NomenclatureError(404, "not_found", "Маршрут не найден.");
  if (search.size) throw invalid();
  return { view: "order", id: parseUuid(route[1]) };
}

function validateSortValue(value: unknown, field: SortField): SortValue {
  if (field === "date") return dateTime(value);
  if (field === "expectedDate") {
    if (value === "") return "";
    if (typeof value !== "string" || !validCalendarDate(value)) throw invalid();
    return value;
  }
  if (field === "posted" || field === "receiptStatus") {
    const n = number(value);
    if (!Number.isSafeInteger(n) || n < 0 || n > 3) throw invalid();
    return n;
  }
  if (field === "amount") return optionalNumber(value);
  if (typeof value !== "string" || value.length > (field === "number" ? 32 : 500) || value.includes("\0")) throw invalid();
  // Text keys keep the original database collation and whitespace.
  return value;
}

function decodeCursor(cursor: string, { sort, direction, query, completion, from, to }: ListOptions) {
  if (!/^[\w-]{1,6200}$/.test(cursor)) throw invalid();
  let values: unknown;
  try { values = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); } catch { throw invalid(); }
  const hasFilters = completion !== undefined || from !== undefined || to !== undefined;
  const expectedLen = hasFilters ? 8 : 5;
  if (!Array.isArray(values) || values.length !== expectedLen || values[0] !== sort || values[1] !== direction || values[2] !== query) throw invalid();
  if (hasFilters && (values[5] !== (completion ?? "") || values[6] !== (from ?? "") || values[7] !== (to ?? ""))) throw invalid();
  return { id: parseUuid(values[3]), value: validateSortValue(values[4], sort) };
}

export function supplierListCursor(read: Extract<SupplierOrdersRequest, { view: "list" | "listPage" }>,
  result: Extract<SupplierOrdersResult, { view: "list" | "listPage" }>): string | null {
  const last = result.orders.at(-1);
  if (!result.hasMore || !last) return null;
  if (read.view === "list" || result.view === "list") return `${last.date}.${last.id}`;
  const hasFilters = read.completion !== undefined || read.from !== undefined || read.to !== undefined;
  const payload = hasFilters
    ? [read.sort, read.direction, read.query, last.id, result.lastValue, read.completion ?? "", read.from ?? "", read.to ?? ""]
    : [read.sort, read.direction, read.query, last.id, result.lastValue];
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

export function validateSupplierOrdersResponse(read: SupplierOrdersRequest, result: SupplierOrdersResult): void {
  if (read.view !== result.view) throw invalid();
  if (read.view === "users" || read.view === "searchProducts" || read.view === "newOrder"
    || read.view === "prepareReceipt" || read.view === "prepareMultiReceipt" || read.view === "reconcileData"
    || read.view === "importPrepare" || read.view === "importCommit" || read.view === "saveOrder"
    || read.view === "batchSetState") return;
  if (read.view === "addProduct" && result.view === "addProduct") {
    if (read.orderId !== result.orderId || read.productId !== result.productId) throw invalid();
    return;
  }
  if ((read.view === "updateProduct" && result.view === "updateProduct")
    || (read.view === "removeProduct" && result.view === "removeProduct")) {
    if (read.orderId !== result.orderId) throw invalid();
    return;
  }
  if (read.view === "counterparties" && result.view === "counterparties") {
    if (read.id !== null && result.counterparties.some(({ id }) => id !== read.id)) throw invalid();
    return;
  }
  if (read.view === "order" && result.view === "order") {
    if (read.id !== result.id) throw invalid();
    return;
  }
  if (read.view !== "list" && read.view !== "listPage") return;
  if (result.view !== "list" && result.view !== "listPage") return;
  const afterId = read.after?.id;
  if (afterId && result.orders.some((order) => order.id === afterId)) throw invalid();
  const previousDate = read.view === "list" ? read.after?.date : undefined;
  if (previousDate && result.orders.some((order) => order.date > previousDate)) throw invalid();
  if (read.view === "listPage" && result.view === "listPage") {
    if (result.hasMore) validateSortValue(result.lastValue, read.sort);
    if (read.sort === "date" || read.sort === "amount") {
      const values = result.orders.map((order) => read.sort === "date" ? order.date : order.amount);
      const outOfOrder = (left: SortValue, right: SortValue) => right !== null && (left === null
        || (read.direction === "asc" ? left > right : left < right));
      if (result.hasMore && result.lastValue !== values.at(-1)
        || read.after && values.length && outOfOrder(read.after.value, values[0])
        || values.some((value, index) => index > 0 && outOfOrder(values[index - 1], value))) throw invalid();
    }
  }
}

function text(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length > maximum || /[\u0000-\u001f\u007f-\u009f]/.test(value)) throw invalid();
  return value.trim();
}
function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e15) throw invalid();
  return value;
}
const optionalNumber = (value: unknown) => value === null ? null : number(value);

const summaryFields = ["id", "number", "date", "supplier", "buyer", "amount", "currency", "market", "posted", "deletionMark", "state", "expectedDate", "completed", "cancelled", "receiptStatus"];
function summary(item: Record<string, unknown>): Summary {
  if (item.market !== undefined && typeof item.market !== "boolean") throw invalid();
  if (item.posted !== undefined && typeof item.posted !== "boolean") throw invalid();
  if (item.deletionMark !== undefined && typeof item.deletionMark !== "boolean") throw invalid();
  if (item.completed !== undefined && typeof item.completed !== "boolean") throw invalid();
  if (item.cancelled !== undefined && typeof item.cancelled !== "boolean") throw invalid();
  let receiptStatus: ReceiptStatus | undefined;
  if (item.receiptStatus !== undefined) {
    if (typeof item.receiptStatus !== "string" || !receiptStatuses.includes(item.receiptStatus as ReceiptStatus)) throw invalid();
    receiptStatus = item.receiptStatus as ReceiptStatus;
  }
  const state = item.state === undefined ? undefined : text(item.state, 100);
  const expectedDate = item.expectedDate === undefined || item.expectedDate === ""
    ? (item.expectedDate === "" ? "" : undefined)
    : (() => {
      if (typeof item.expectedDate !== "string" || !validCalendarDate(item.expectedDate)) throw invalid();
      return item.expectedDate;
    })();
  return {
    id: parseUuid(item.id),
    number: text(item.number, 32),
    date: dateTime(item.date),
    supplier: text(item.supplier, 500),
    buyer: text(item.buyer, 500),
    amount: optionalNumber(item.amount),
    currency: text(item.currency, 3),
    ...(typeof item.market === "boolean" ? { market: item.market } : {}),
    ...(typeof item.posted === "boolean" ? { posted: item.posted } : {}),
    ...(typeof item.deletionMark === "boolean" ? { deletionMark: item.deletionMark } : {}),
    ...(typeof item.completed === "boolean" ? { completed: item.completed } : {}),
    ...(typeof item.cancelled === "boolean" ? { cancelled: item.cancelled } : {}),
    ...(receiptStatus === undefined ? {} : { receiptStatus }),
    ...(state === undefined ? {} : { state }),
    ...(expectedDate === undefined ? {} : { expectedDate }),
  };
}

function parseStatesList(raw: unknown): SupplierOrderStateOption[] {
  if (!Array.isArray(raw) || raw.length > 100) throw invalid();
  return raw.map((entry) => {
    const x = objectFields(entry, ["id", "name", "completed"]);
    if (typeof x.completed !== "boolean") throw invalid();
    return { id: parseUuid(x.id), name: text(x.name, 150), completed: x.completed };
  });
}

function parseVatRatesList(raw: unknown): SupplierOrderVatRate[] {
  if (!Array.isArray(raw) || raw.length > 50) throw invalid();
  return raw.map((entry) => {
    const x = objectFields(entry, ["id", "name", "rate", "calc", "exempt"]);
    if (typeof x.calc !== "boolean" || typeof x.exempt !== "boolean") throw invalid();
    return { id: parseUuid(x.id), name: text(x.name, 60), rate: number(x.rate), calc: x.calc, exempt: x.exempt };
  });
}

const optUuid = (v: unknown) => (v === "" || v === null || v === undefined ? "" : parseUuid(v));
const freeText = (v: unknown, max: number) => {
  if (typeof v !== "string" || v.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)) throw invalid();
  return v;
};

const parseOptionalNewWorkOrder = (value: unknown): NewWorkOrderInput | undefined => {
  if (value === undefined || value === null) return undefined;
  const f = objectFields(value, ["partyId", "contractId"]);
  return {
    partyId: parseUuid(f.partyId),
    contractId: optUuid(f.contractId),
  };
};

export function parseSaveSupplierOrderInput(value: unknown): SaveSupplierOrderInput {
  const d = objectFields(value, [
    "orderId", "version", "date", "stateId", "partyId", "contractId", "customerOrderId", "newWorkOrder", "performerId",
    "organizationId", "warehouseId", "incomingNumber", "incomingDate", "comment",
    "vat", "vatIncluded", "post", "rows",
  ]);
  const rowsRaw = d.rows;
  if (!Array.isArray(rowsRaw) || rowsRaw.length > 1000) throw invalid();
  const rows: SaveSupplierOrderRowInput[] = rowsRaw.map((entry) => {
    const r = objectFields(entry, ["lineNumber", "productId", "quantity", "price", "vatRateId", "returnDays", "expectedDate", "cancelled"]);
    let lineNumber: number | undefined;
    if (r.lineNumber !== undefined && r.lineNumber !== null) {
      const parsedLine = number(r.lineNumber);
      if (!Number.isSafeInteger(parsedLine) || parsedLine < 0 || parsedLine > 100_000) throw invalid();
      lineNumber = parsedLine;
    }
    const qty = number(r.quantity);
    if (qty <= 0 || qty > 1_000_000) throw invalid();
    const price = r.price === undefined || r.price === null ? null : number(r.price);
    if (price !== null && (price < 0 || price > 1e12)) throw invalid();
    const returnDays = r.returnDays === undefined || r.returnDays === null ? 14 : number(r.returnDays);
    if (!Number.isSafeInteger(returnDays) || returnDays < 0 || returnDays > 9999) throw invalid();
    let expectedDate: string | null = null;
    if (typeof r.expectedDate === "string" && r.expectedDate.trim()) {
      if (!validCalendarDate(r.expectedDate.trim())) throw invalid();
      expectedDate = r.expectedDate.trim();
    }
    return {
      ...(lineNumber === undefined ? {} : { lineNumber }),
      productId: parseUuid(r.productId),
      quantity: qty,
      price,
      vatRateId: optUuid(r.vatRateId),
      returnDays,
      expectedDate,
      cancelled: Boolean(r.cancelled),
    };
  });
  const incomingDate = typeof d.incomingDate === "string" && d.incomingDate.trim() ? d.incomingDate.trim() : "";
  if (incomingDate && !validCalendarDate(incomingDate)) throw invalid();
  const customerOrderId = optUuid(d.customerOrderId);
  const newWorkOrder = customerOrderId ? undefined : parseOptionalNewWorkOrder(d.newWorkOrder);
  const performerId = optUuid(d.performerId);
  return {
    orderId: optUuid(d.orderId),
    version: d.version === undefined ? "" : text(d.version, 100),
    date: d.date ? dateTime(d.date) : "",
    stateId: optUuid(d.stateId),
    partyId: parseUuid(d.partyId),
    contractId: optUuid(d.contractId),
    customerOrderId,
    ...(newWorkOrder ? { newWorkOrder } : {}),
    ...(performerId ? { performerId } : {}),
    organizationId: optUuid(d.organizationId),
    warehouseId: optUuid(d.warehouseId),
    incomingNumber: d.incomingNumber === undefined ? "" : text(d.incomingNumber, 60),
    incomingDate,
    comment: d.comment === undefined ? "" : freeText(d.comment, 2000),
    vat: Boolean(d.vat),
    vatIncluded: d.vatIncluded === undefined ? true : Boolean(d.vatIncluded),
    post: Boolean(d.post),
    rows,
  };
}

export function parseSupplierOrderImportPrepareInput(value: unknown): { orders: SupplierOrderImportPrepareOrder[] } {
  const d = objectFields(value, ["orders"]);
  if (!Array.isArray(d.orders) || d.orders.length === 0 || d.orders.length > 100) throw invalid();
  const orders: SupplierOrderImportPrepareOrder[] = d.orders.map((entry) => {
    const o = objectFields(entry, ["id", "baseOrderId", "number", "sourceOrderNumber", "supplier", "counterpartyId", "items"]);
    if (!Array.isArray(o.items) || o.items.length === 0 || o.items.length > 500) throw invalid();
    const items: SupplierOrderImportPrepareItem[] = o.items.map((it) => {
      const x = objectFields(it, ["article", "brand", "title", "quantity", "price", "deliveryDate", "returnDays"]);
      const qty = number(x.quantity);
      const price = x.price === null || x.price === undefined ? 0 : number(x.price);
      const returnDays = x.returnDays === null || x.returnDays === undefined ? 14 : number(x.returnDays);
      const deliveryDate = typeof x.deliveryDate === "string" && validCalendarDate(x.deliveryDate.slice(0, 10))
        ? x.deliveryDate.slice(0, 10) : "";
      return {
        article: text(x.article, 128),
        brand: text(x.brand ?? "", 128),
        title: text(x.title ?? "", 2000),
        quantity: qty,
        price: Math.max(0, price),
        deliveryDate,
        returnDays: Math.max(0, Math.min(9999, Math.trunc(returnDays))),
      };
    });
    const baseOrderId = optUuid(o.baseOrderId);
    return {
      id: parseUuid(o.id),
      ...(baseOrderId ? { baseOrderId } : {}),
      number: text(o.number ?? "", 100),
      sourceOrderNumber: text(o.sourceOrderNumber ?? o.number ?? "", 100),
      supplier: text(o.supplier ?? "", 60),
      counterpartyId: parseUuid(o.counterpartyId),
      items,
    };
  });
  return { orders };
}

export function parseSupplierOrderImportCommitInput(value: unknown): { orders: SupplierOrderImportCommitOrder[] } {
  const d = objectFields(value, ["orders"]);
  if (!Array.isArray(d.orders) || d.orders.length === 0 || d.orders.length > 100) throw invalid();
  const orders: SupplierOrderImportCommitOrder[] = d.orders.map((entry) => {
    const o = objectFields(entry, ["id", "baseOrderId", "number", "sourceOrderNumber", "supplier", "counterpartyId", "customerOrderId", "newWorkOrder", "performerId", "organizationId", "warehouseId", "items"]);
    if (!Array.isArray(o.items) || o.items.length === 0 || o.items.length > 500) throw invalid();
    const items: SupplierOrderImportCommitItem[] = o.items.map((it) => {
      const x = objectFields(it, ["article", "brand", "title", "name", "productId", "quantity", "price", "deliveryDate", "returnDays", "replacementIds"]);
      const qty = number(x.quantity);
      const price = x.price === null || x.price === undefined ? 0 : number(x.price);
      const returnDays = x.returnDays === null || x.returnDays === undefined ? 14 : number(x.returnDays);
      const deliveryDate = typeof x.deliveryDate === "string" && validCalendarDate(x.deliveryDate.slice(0, 10))
        ? x.deliveryDate.slice(0, 10) : "";
      const replacementIds = Array.isArray(x.replacementIds)
        ? [...new Set(x.replacementIds.slice(0, 100).map((id) => parseUuid(id)))]
        : undefined;
      return {
        article: text(x.article, 128),
        brand: text(x.brand ?? "", 128),
        title: text(x.title ?? "", 2000),
        name: text(x.name ?? x.title ?? "", 500),
        productId: optUuid(x.productId),
        quantity: qty,
        price: Math.max(0, price),
        deliveryDate,
        returnDays: Math.max(0, Math.min(9999, Math.trunc(returnDays))),
        ...(replacementIds && replacementIds.length > 0 ? { replacementIds } : {}),
      };
    });
    const baseOrderId = optUuid(o.baseOrderId);
    const organizationId = optUuid(o.organizationId);
    const warehouseId = optUuid(o.warehouseId);
    const customerOrderId = optUuid(o.customerOrderId);
    const newWorkOrder = customerOrderId ? undefined : parseOptionalNewWorkOrder(o.newWorkOrder);
    const performerId = optUuid(o.performerId);
    return {
      id: parseUuid(o.id),
      ...(baseOrderId ? { baseOrderId } : {}),
      number: text(o.number ?? "", 100),
      sourceOrderNumber: text(o.sourceOrderNumber ?? o.number ?? "", 100),
      supplier: text(o.supplier ?? "", 60),
      counterpartyId: parseUuid(o.counterpartyId),
      customerOrderId,
      ...(newWorkOrder ? { newWorkOrder } : {}),
      ...(performerId ? { performerId } : {}),
      ...(organizationId ? { organizationId } : {}),
      ...(warehouseId ? { warehouseId } : {}),
      items,
    };
  });
  return { orders };
}

export function parseSupplierOrderBatchSetStateInput(value: unknown): SupplierOrderBatchSetStateInput {
  const d = objectFields(value, ["ids", "completionVariant"]);
  if (!Array.isArray(d.ids) || d.ids.length === 0 || d.ids.length > 50) {
    throw new NomenclatureError(400, "invalid_supplier_orders", "Выберите от 1 до 50 заказов поставщикам.");
  }
  const ids = [...new Set(d.ids.map((id) => parseUuid(id)))];
  const variant = typeof d.completionVariant === "string" ? d.completionVariant.trim().toLowerCase() : "";
  if (variant !== "success" && variant !== "cancelled" && variant !== "active") {
    throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректное состояние заказа поставщику.");
  }
  return { ids, completionVariant: variant };
}
const productFields = ["name", "article", "quantity"];
function product(item: Record<string, unknown>): Product {
  const name = text(item.name, 500);
  if (!name) throw invalid();
  return { name, article: text(item.article, 100), quantity: number(item.quantity) };
}
function products<T>(value: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > 10_000) throw invalid();
  return value.map(parse);
}

function parseOrderDetails(rawOrder: unknown, expectedId: string): SupplierOrderDetails | null {
  if (rawOrder === null || rawOrder === undefined) return null;
  const item = objectFields(rawOrder, [
    ...summaryFields, "market", "contract", "contractName", "partyId", "contractId", "stateId", "states",
    "customerOrderId", "customerOrderKind", "performerId", "performerName",
    "customerOrderResponsibleId", "customerOrderResponsibleName", "organizationId", "organization", "warehouseId", "warehouse",
    "incomingNumber", "incomingDate", "comment", "baseDocId", "baseDocTitle", "baseDocKind",
    "vat", "vatIncluded", "vatRates", "fixedReturnDays", "taxTotal", "editable", "version", "products",
  ]);
  const header = summary(item);
  if (header.id !== expectedId || typeof item.market !== "boolean") throw invalid();
  const market = item.market;
  const lines = products(item.products, (value): OrderProduct => {
    const line = objectFields(value, [
      ...productFields, "lineNumber", "productId", "stock", "receipt", "price", "amount",
      "tax", "total", "vatRateId", "vatRateName", "vatCalc", "rate",
      "returnDays", "expectedDate", "stockDetails", "cancelled",
    ]);
    const price = optionalNumber(line.price);
    const amount = optionalNumber(line.amount);
    const total = line.total === undefined ? undefined : optionalNumber(line.total);
    const cancelled = line.cancelled === undefined ? undefined : Boolean(line.cancelled);
    if (market && (price !== null || amount !== null) || !Number.isSafeInteger(line.returnDays) || Number(line.returnDays) < 0
      || line.expectedDate !== null && !validCalendarDate(line.expectedDate)) throw invalid();
    if (line.lineNumber !== undefined && (!Number.isSafeInteger(line.lineNumber) || Number(line.lineNumber) < 1)) throw invalid();
    const stock = number(line.stock);
    return {
      ...product(line),
      stock,
      receipt: text(line.receipt, 100),
      price,
      amount,
      ...(line.tax === undefined ? {} : { tax: number(line.tax) }),
      ...(total === undefined ? {} : { total }),
      ...(line.vatRateId === undefined ? {} : { vatRateId: optUuid(line.vatRateId) }),
      ...(line.vatRateName === undefined ? {} : { vatRateName: text(line.vatRateName, 60) }),
      ...(line.vatCalc === undefined ? {} : { vatCalc: Boolean(line.vatCalc) }),
      ...(line.rate === undefined ? {} : { rate: number(line.rate) }),
      ...(line.lineNumber === undefined ? {} : { lineNumber: Number(line.lineNumber) }),
      ...(line.productId === undefined ? {} : { productId: parseUuid(line.productId) }),
      ...(line.stockDetails === undefined ? {} : { stockDetails: parseStockDetails(line.stockDetails, stock, () => { throw invalid(); }) }),
      returnDays: Number(line.returnDays),
      expectedDate: line.expectedDate,
      ...(cancelled === undefined ? {} : { cancelled }),
    };
  });
  const contract = text(item.contract, 500);
  if (!market && (contract || (header.amount !== null) !== lines.some((line) => !line.cancelled && line.price !== null))) throw invalid();
  return {
    ...header,
    market,
    contract,
    ...(item.contractName === undefined ? {} : { contractName: text(item.contractName, 500) }),
    ...(item.partyId === undefined ? {} : { partyId: optUuid(item.partyId) }),
    ...(item.contractId === undefined ? {} : { contractId: optUuid(item.contractId) }),
    ...(item.stateId === undefined ? {} : { stateId: optUuid(item.stateId) }),
    ...(item.states === undefined ? {} : { states: parseStatesList(item.states) }),
    ...(item.customerOrderId === undefined ? {} : { customerOrderId: optUuid(item.customerOrderId) }),
    ...(item.customerOrderKind === undefined ? {} : { customerOrderKind: text(item.customerOrderKind, 30) }),
    ...(item.performerId === undefined ? {} : { performerId: optUuid(item.performerId) }),
    ...(item.performerName === undefined ? {} : { performerName: text(item.performerName, 200) }),
    ...(item.customerOrderResponsibleId === undefined ? {} : { customerOrderResponsibleId: optUuid(item.customerOrderResponsibleId) }),
    ...(item.customerOrderResponsibleName === undefined ? {} : { customerOrderResponsibleName: text(item.customerOrderResponsibleName, 200) }),
    ...(item.organizationId === undefined ? {} : { organizationId: optUuid(item.organizationId) }),
    ...(item.organization === undefined ? {} : { organization: text(item.organization, 300) }),
    ...(item.warehouseId === undefined ? {} : { warehouseId: optUuid(item.warehouseId) }),
    ...(item.warehouse === undefined ? {} : { warehouse: text(item.warehouse, 300) }),
    ...(item.incomingNumber === undefined ? {} : { incomingNumber: text(item.incomingNumber, 60) }),
    ...(item.incomingDate === undefined ? {} : { incomingDate: text(item.incomingDate, 20) }),
    ...(item.comment === undefined ? {} : { comment: freeText(item.comment, 2000) }),
    ...(item.baseDocId === undefined ? {} : { baseDocId: optUuid(item.baseDocId) }),
    ...(item.baseDocTitle === undefined ? {} : { baseDocTitle: text(item.baseDocTitle, 500) }),
    ...(item.baseDocKind === undefined ? {} : { baseDocKind: text(item.baseDocKind, 30) }),
    ...(item.vat === undefined ? {} : { vat: Boolean(item.vat) }),
    ...(item.vatIncluded === undefined ? {} : { vatIncluded: Boolean(item.vatIncluded) }),
    ...(item.vatRates === undefined ? {} : { vatRates: parseVatRatesList(item.vatRates) }),
    ...(item.fixedReturnDays === undefined ? {} : { fixedReturnDays: number(item.fixedReturnDays) }),
    ...(item.taxTotal === undefined ? {} : { taxTotal: number(item.taxTotal) }),
    ...(item.editable === undefined ? {} : { editable: Boolean(item.editable) }),
    ...(item.version === undefined ? {} : { version: text(item.version, 100) }),
    products: lines,
  };
}

export function parseSupplierOrdersResult(value: unknown): SupplierOrdersResult {
  const data = objectFields(value, [
    "view", "orders", "hasMore", "id", "lastValue", "order", "counterparties",
    "users", "orderId", "productId", "added", "ok", "posted", "orderNumber", "quantity", "warning", "error", "items",
    "date", "organizationId", "organization", "warehouseId", "warehouse", "stateId", "state", "states", "vatRates",
    "receipt", "header", "documentCount", "alreadyCreatedIds", "created", "alreadyExistedCount", "importedIds", "existingIds", "existingOrderItems", "updated", "errors",
  ]);
  if (data.view === "newOrder") {
    return {
      view: "newOrder",
      date: dateTime(data.date),
      organizationId: optUuid(data.organizationId),
      organization: text(data.organization ?? "", 300),
      warehouseId: optUuid(data.warehouseId),
      warehouse: text(data.warehouse ?? "", 300),
      stateId: optUuid(data.stateId),
      state: text(data.state ?? "", 150),
      states: parseStatesList(data.states ?? []),
      vatRates: parseVatRatesList(data.vatRates ?? []),
    };
  }
  if (data.view === "saveOrder") {
    if (typeof data.ok !== "boolean" || typeof data.posted !== "boolean") throw invalid();
    const orderId = optUuid(data.orderId);
    const parsedOrder = data.order === undefined || data.order === null ? undefined : parseOrderDetails(data.order, orderId);
    return {
      view: "saveOrder",
      orderId,
      ok: data.ok,
      posted: data.posted,
      warning: text(data.warning ?? "", 500),
      error: text(data.error ?? "", 500),
      ...(parsedOrder === undefined ? {} : { order: parsedOrder }),
    };
  }
  if (data.view === "prepareReceipt") {
    if (!data.receipt || typeof data.receipt !== "object" || Array.isArray(data.receipt)) throw invalid();
    return { view: "prepareReceipt", receipt: data.receipt as Record<string, unknown> };
  }
  if (data.view === "prepareMultiReceipt") {
    if (!data.header || typeof data.header !== "object" || Array.isArray(data.header) || !Array.isArray(data.items)) throw invalid();
    return {
      view: "prepareMultiReceipt",
      header: data.header as Record<string, unknown>,
      items: data.items.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x)),
    };
  }
  if (data.view === "reconcileData") {
    if (!Array.isArray(data.counterparties)) throw invalid();
    const counterparties = data.counterparties.map((entry) => {
      const c = objectFields(entry, ["id", "name", "items"]);
      if (!Array.isArray(c.items)) throw invalid();
      const items = c.items.map((it) => {
        const x = objectFields(it, ["article", "brand", "title", "quantity", "brandAliases", "productId", "orders"]);
        const productId = optUuid(x.productId);
        const rawOrders = Array.isArray(x.orders) ? x.orders.slice(0, 20) : [];
        const orders: { id: string; number: string; date?: string }[] = [];
        for (const ord of rawOrders) {
          if (!ord || typeof ord !== "object" || Array.isArray(ord)) continue;
          const o = objectFields(ord, ["id", "number", "date"]);
          const oid = optUuid(o.id);
          if (!oid) continue;
          const num = text(o.number ?? "", 60);
          const dt = typeof o.date === "string" ? o.date.trim().slice(0, 10) : "";
          orders.push({ id: oid, number: num, ...(dt ? { date: dt } : {}) });
        }
        return {
          article: text(x.article ?? "", 128),
          brand: text(x.brand ?? "", 128),
          title: text(x.title ?? "", 1000),
          quantity: number(x.quantity),
          brandAliases: text(x.brandAliases ?? "", 2000),
          ...(productId ? { productId } : {}),
          ...(orders.length ? { orders } : {}),
        };
      });
      return { id: parseUuid(c.id), name: text(c.name ?? "", 500), items };
    });
    const existingIds = data.existingIds === undefined
      ? undefined
      : (Array.isArray(data.existingIds) ? data.existingIds.map((id) => parseUuid(id)) : (() => { throw invalid(); })());
    const existingOrderItems = data.existingOrderItems === undefined
      ? undefined
      : (Array.isArray(data.existingOrderItems)
        ? data.existingOrderItems.map((entry) => {
          const e = objectFields(entry, ["id", "items"]);
          if (!Array.isArray(e.items)) throw invalid();
          return {
            id: parseUuid(e.id),
            items: e.items.map((it) => {
              const x = objectFields(it, ["article", "brand", "quantity"]);
              return {
                article: text(x.article ?? "", 128),
                brand: text(x.brand ?? "", 128),
                quantity: number(x.quantity),
              };
            }),
          };
        })
        : (() => { throw invalid(); })());
    return {
      view: "reconcileData",
      documentCount: number(data.documentCount ?? 0),
      counterparties,
      ...(existingIds === undefined ? {} : { existingIds }),
      ...(existingOrderItems === undefined ? {} : { existingOrderItems }),
    };
  }
  if (data.view === "importPrepare") {
    if (!Array.isArray(data.orders) || !Array.isArray(data.alreadyCreatedIds)) throw invalid();
    return {
      view: "importPrepare",
      orders: data.orders as Record<string, unknown>[],
      alreadyCreatedIds: data.alreadyCreatedIds.map((id) => parseUuid(id)),
      ...(data.organizationId === undefined ? {} : { organizationId: optUuid(data.organizationId) }),
      ...(data.organization === undefined ? {} : { organization: text(data.organization ?? "", 300) }),
      ...(data.warehouseId === undefined ? {} : { warehouseId: optUuid(data.warehouseId) }),
      ...(data.warehouse === undefined ? {} : { warehouse: text(data.warehouse ?? "", 300) }),
    };
  }
  if (data.view === "importCommit") {
    if (!Array.isArray(data.created) || !Array.isArray(data.importedIds)) throw invalid();
    const created = data.created.map((entry) => {
      const c = objectFields(entry, ["id", "number"]);
      return { id: parseUuid(c.id), number: text(c.number ?? "", 60) };
    });
    return {
      view: "importCommit",
      created,
      alreadyExistedCount: number(data.alreadyExistedCount ?? 0),
      importedIds: data.importedIds.map((id) => parseUuid(id)),
    };
  }
  if (data.view === "batchSetState") {
    if (!Array.isArray(data.updated) || !Array.isArray(data.errors)) throw invalid();
    const updated = data.updated.map((entry) => {
      const u = objectFields(entry, ["id", "number", "state", "completed", "cancelled", "posted"]);
      if (typeof u.completed !== "boolean" || typeof u.cancelled !== "boolean" || typeof u.posted !== "boolean") throw invalid();
      return {
        id: parseUuid(u.id),
        number: text(u.number ?? "", 60),
        state: text(u.state ?? "", 120),
        completed: u.completed,
        cancelled: u.cancelled,
        posted: u.posted,
      };
    });
    const errors = data.errors.map((entry) => {
      const e = objectFields(entry, ["id", "number", "message"]);
      return {
        id: parseUuid(e.id),
        number: text(e.number ?? "", 60),
        message: text(e.message ?? "", 600),
      };
    });
    return { view: "batchSetState", updated, errors };
  }
  if (data.view === "searchProducts") {
    objectFields(value, ["view", "items"]);
    if (!Array.isArray(data.items) || data.items.length > 50) throw invalid();
    const items = data.items.map((entry) => {
      const item = objectFields(entry, ["id", "name", "article", "brand"]);
      const name = text(item.name, 500);
      if (!name) throw invalid();
      return { id: parseUuid(item.id), name, article: text(item.article, 100), brand: text(item.brand, 150) };
    });
    return { view: "searchProducts", items };
  }
  if (data.view === "users") {
    objectFields(value, ["view", "users"]);
    if (!Array.isArray(data.users) || data.users.length > 200) throw invalid();
    const users = data.users.map((entry) => {
      const item = objectFields(entry, ["id", "name"]);
      const name = text(item.name, 250);
      if (!name) throw invalid();
      return { id: parseUuid(item.id), name };
    });
    if (new Set(users.map(({ id }) => id)).size !== users.length) throw invalid();
    return { view: "users", users };
  }
  if (data.view === "addProduct") {
    const item = objectFields(value, ["view", "orderId", "productId", "added", "posted", "orderNumber", "quantity", "warning", "error", "order"]);
    if (typeof item.added !== "boolean" || typeof item.posted !== "boolean") throw invalid();
    const qty = number(item.quantity);
    if (qty < 0 || (item.added && qty <= 0)) throw invalid();
    const orderId = parseUuid(item.orderId);
    const parsedOrder = item.order === undefined ? undefined : parseOrderDetails(item.order, orderId);
    return {
      view: "addProduct",
      orderId,
      productId: parseUuid(item.productId),
      added: item.added,
      posted: item.posted,
      orderNumber: text(item.orderNumber, 32),
      quantity: qty,
      warning: text(item.warning, 500),
      error: text(item.error, 500),
      ...(parsedOrder === undefined ? {} : { order: parsedOrder }),
    };
  }
  if (data.view === "updateProduct" || data.view === "removeProduct") {
    const item = objectFields(value, ["view", "orderId", "ok", "posted", "warning", "error", "order"]);
    if (typeof item.ok !== "boolean" || typeof item.posted !== "boolean") throw invalid();
    const orderId = parseUuid(item.orderId);
    const parsedOrder = item.order === undefined ? undefined : parseOrderDetails(item.order, orderId);
    return {
      view: data.view,
      orderId,
      ok: item.ok,
      posted: item.posted,
      warning: text(item.warning, 500),
      error: text(item.error, 500),
      ...(parsedOrder === undefined ? {} : { order: parsedOrder }),
    };
  }
  if (data.view === "counterparties") {
    objectFields(value, ["view", "counterparties"]);
    if (!Array.isArray(data.counterparties) || data.counterparties.length > 50) throw invalid();
    const counterparties = data.counterparties.map((value) => {
      const item = objectFields(value, ["id", "name", "taxId"]);
      const name = text(item.name, 250);
      if (!name) throw invalid();
      return { id: parseUuid(item.id), name, taxId: text(item.taxId, 20) };
    });
    if (new Set(counterparties.map(({ id }) => id)).size !== counterparties.length) throw invalid();
    return { view: "counterparties", counterparties };
  }
  if (data.view === "list" || data.view === "listPage") {
    const { orders, hasMore, lastValue } = objectFields(value,
      data.view === "list" ? ["view", "orders", "hasMore"] : ["view", "orders", "hasMore", "lastValue"]);
    if (!Array.isArray(orders) || orders.length > supplierOrdersPageSize || typeof hasMore !== "boolean"
      || hasMore && orders.length !== supplierOrdersPageSize) throw invalid();
    const page = orders.map((item) => summary(objectFields(item, summaryFields)));
    if (new Set(page.map((item) => item.id)).size !== page.length) throw invalid();
    if (data.view === "list") {
      if (page.some((item, index) => index > 0 && page[index - 1].date < item.date)) throw invalid();
      return { view: "list", orders: page, hasMore };
    }
    if (!hasMore && lastValue !== undefined
      || hasMore && lastValue !== null && typeof lastValue !== "string" && typeof lastValue !== "number") throw invalid();
    return { view: "listPage", orders: page, hasMore, lastValue: lastValue as SortValue | undefined };
  }
  const id = parseUuid(data.id);
  if (data.view !== "order") throw invalid();
  objectFields(value, ["view", "id", "order"]);
  return { view: "order", id, order: parseOrderDetails(data.order, id) };
}
