import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { documentResult, type DocumentJob } from "./documents.ts";
import { inventoryResult, type InventoryJob } from "../inventory/inventory-contract.ts";
import { rmkResult, type RmkJob } from "../sales/rmk-contract.ts";
import { parseRepairCard, RepairValidationError, type RepairCard } from "./repair-card.ts";
import { parseRepairDetails, repairDetailsForUser, repairProductForUser, type RepairDetails } from "./repair-details.ts";
import type { RepairGoodsColumnSettings, RepairVisibility } from "../auth/user-position-store.ts";
import type { EmployeeOrderRestrictionsPayload } from "../auth/order-restrictions.ts";
import { parseBatterySerialSlotsInput, type BatterySerialSlotInput } from "../batteries/batteries-contract.ts";

export type OrderItemType = "goods" | "work";
export type OrderDraftAction = "add" | "edit" | "delete";

export interface OrderDraft {
  id: string;
  itemType: OrderItemType;
  existsInBase: boolean;
  productId: string;
  name: string;
  enteredName: string;
  article: string;
  quantity: number;
  price: number;
  performerId: string;
  performerName: string;
  authorName: string;
  addedAt: string;
  comment: string;
  draftAction?: OrderDraftAction;
  targetRowId?: string;
  targetLineNumber?: number;
  noWriteOff?: boolean;
  noAccounting?: boolean;
}

export interface OpenCustomerOrderSummary {
  documentId: string;
  documentType: "order";
  number: string;
  date: string;
  status: string;
  unposted: boolean;
  isLegalEntity: boolean;
  customerId: string;
  customerName: string;
  contractId: string;
  contractName: string;
  responsibleFio: string;
  contactName: string;
  contactPhone: string;
  total: number;
  paidAmount: number;
  amountDue: number;
  discountPercent?: number;
  paymentStatus: "paid" | "payment_required" | "partially_paid";
  draftsCount: number;
  missingDraftsCount: number;
}

export interface OrderPerformerItem {
  id: string;
  name: string;
}

export interface OrderCatalogItem {
  id: string;
  name: string;
  article: string;
  brand: string;
  itemType: OrderItemType;
  stock: number | null;
  price: number;
}

export interface OrderDraftAddInput {
  id?: string;
  itemType: OrderItemType;
  productId?: string;
  name: string;
  article?: string;
  quantity: number;
  price?: number;
  performerId?: string;
  comment?: string;
  draftAction?: OrderDraftAction;
  targetRowId?: string;
  targetLineNumber?: number;
  noWriteOff?: boolean;
  noAccounting?: boolean;
}

export interface OrderDraftUpdateInput {
  id: string;
  itemType?: OrderItemType;
  productId?: string;
  name?: string;
  article?: string;
  quantity?: number;
  price?: number;
  performerId?: string;
  comment?: string;
  draftAction?: OrderDraftAction;
  targetRowId?: string;
  targetLineNumber?: number;
  noWriteOff?: boolean;
  noAccounting?: boolean;
}

export interface AdminDirectItemInput {
  itemType: OrderItemType;
  productId?: string;
  temporaryName?: string;
  noWriteOff?: boolean;
  noAccounting?: boolean;
  quantity: number;
  price?: number;
  performerId?: string;
  vatRateId?: string;
  discountPercent?: number;
  discountAmount?: number;
  priceFromSupplierOrder?: boolean;
  preserveOriginalPrice?: boolean;
}

export interface AdminUpdateItemInput {
  noWriteOff?: boolean;
  noAccounting?: boolean;
  itemType: OrderItemType;
  rowId?: string;
  lineNumber?: number;
  productId?: string;
  quantity?: number;
  price?: number;
  performerId?: string;
  vatRateId?: string;
  discountPercent?: number;
  discountAmount?: number;
  discountMode?: "percent" | "amount";
}

export interface AdminDeleteItemInput {
  itemType: OrderItemType;
  rowId?: string;
  lineNumber?: number;
}

export interface AdminApproveDraftInput {
  draftId: string;
  productId?: string;
  quantity?: number;
  price?: number;
  performerId?: string;
  noWriteOff?: boolean;
  noAccounting?: boolean;
}

export interface AdminLinkDraftInput {
  draftId: string;
  productId: string;
}

export interface AdminCancelItemInput {
  itemType: OrderItemType;
  rowId?: string;
  lineNumber?: number;
  quantity?: number;
  reasonId?: string;
}

export interface AdminRestoreCancelledItemInput {
  lineNumber: number;
}

const headerFields = ["customerId", "contractId", "organizationId", "warehouseId", "responsibleId", "kindId", "certificates", "applied", "priceTypeId", "cancelReasonId"] as const;
type HeaderField = typeof headerFields[number];

export function parseHeaderLookup(documentId: string, params: URLSearchParams) {
  const field = params.get("field") as HeaderField;
  if (!headerFields.includes(field)) invalid("Неизвестный справочник заказ-наряда.");
  return {
    action: "headerOptions" as const, documentId: parseUuid(documentId), field,
    query: cleanText(params.get("query"), 100),
    ...(field === "contractId" ? { customerId: parseUuid(params.get("customerId")) } : {}),
  };
}

function headerDate(value: unknown, required = false) {
  if (!required && value === "") return "";
  const text = cleanText(value, 19, false);
  const ts = Date.parse(text + "Z");
  if (!Number.isFinite(ts) || text < "0001-01-01" || new Date(ts).toISOString().slice(0, 19) !== text) invalid("Некорректная дата.");
  return text;
}

function parseHeaderChanges(input: unknown) {
  const raw = objectFields(input, ["customerId", "contractId", "organizationId", "warehouseId", "responsibleId", "kindId",
    "number", "date", "startedAt", "finishedAt", "paidAt", "mileage", "keySlot", "cashPayment", "vin", "phone",
    "comment", "mechanic", "mechanicPhone", "vat", "vatIncluded",
    "certificates", "status", "expectedCustomerId", "expectedContractId", "previousPhone", "previousVin"]);
  if (!Object.keys(raw).some((key) => !["expectedCustomerId", "expectedContractId", "previousPhone", "previousVin"].includes(key))) invalid();
  if (raw.customerId !== undefined && raw.contractId === undefined) invalid("Выберите договор нового покупателя.");
  if (raw.customerId !== undefined && raw.phone !== undefined || raw.contractId !== undefined && raw.vin !== undefined) {
    invalid("Сначала проведите заказ с выбранным покупателем и договором.");
  }
  if (raw.vin !== undefined && (typeof raw.vin !== "string" || typeof raw.previousVin !== "string")) invalid();
  if (raw.phone !== undefined && typeof raw.previousPhone !== "string") invalid();
  if (raw.cashPayment !== undefined && typeof raw.cashPayment !== "boolean") invalid();
  if (raw.vat !== undefined && typeof raw.vat !== "boolean") invalid();
  if (raw.vatIncluded !== undefined && typeof raw.vatIncluded !== "boolean") invalid();
  const phone = raw.phone === undefined ? undefined : cleanText(raw.phone, 50, false);
  if (phone && (!/^[+0-9 ()-]+$/.test(phone) || phone.replace(/\D/g, "").length < 5)) invalid("Проверьте телефон.");
  let certificates;
  if (raw.certificates !== undefined) {
    if (!Array.isArray(raw.certificates) || raw.certificates.length > 100) invalid();
    certificates = raw.certificates.map((item) => {
      const row = objectFields(item, ["id", "amount"]);
      const amount = num(row.amount, 0.01, 1_000_000_000);
      if (Math.round(amount * 100) / 100 !== amount) invalid();
      return { id: parseUuid(row.id), amount };
    });
    if (new Set(certificates.map((item) => item.id)).size !== certificates.length) invalid("Сертификат выбран дважды.");
  }
  return {
    ...(raw.number !== undefined ? { number: cleanText(raw.number, 11, false) } : {}),
    ...(raw.date !== undefined ? { date: headerDate(raw.date, true) } : {}),
    ...(raw.startedAt !== undefined ? { startedAt: headerDate(raw.startedAt) } : {}),
    ...(raw.finishedAt !== undefined ? { finishedAt: headerDate(raw.finishedAt) } : {}),
    ...(raw.paidAt !== undefined ? { paidAt: headerDate(raw.paidAt) } : {}),
    ...(raw.customerId !== undefined ? { customerId: parseUuid(raw.customerId) } : {}),
    ...(raw.contractId !== undefined ? { contractId: parseUuid(raw.contractId) } : {}),
    ...(raw.organizationId !== undefined ? { organizationId: parseUuid(raw.organizationId) } : {}),
    ...(raw.warehouseId !== undefined ? { warehouseId: parseUuid(raw.warehouseId) } : {}),
    ...(raw.responsibleId !== undefined ? { responsibleId: parseUuid(raw.responsibleId) } : {}),
    ...(raw.kindId !== undefined ? { kindId: parseUuid(raw.kindId) } : {}),
    ...(raw.status !== undefined ? { status: cleanText(raw.status, 200, false) } : {}),
    ...(raw.mileage !== undefined ? { mileage: intCount(raw.mileage, 9_999_999_999) } : {}),
    ...(raw.keySlot !== undefined ? { keySlot: intCount(raw.keySlot, 999_999) } : {}),
    ...(raw.cashPayment !== undefined ? { cashPayment: raw.cashPayment } : {}),
    ...(raw.comment !== undefined ? { comment: cleanText(raw.comment, 2000, true) } : {}),
    ...(raw.mechanic !== undefined ? { mechanic: cleanText(raw.mechanic, 150, true) } : {}),
    ...(raw.mechanicPhone !== undefined ? { mechanicPhone: cleanText(raw.mechanicPhone, 100, true) } : {}),
    ...(raw.vat !== undefined ? { vat: raw.vat } : {}),
    ...(raw.vatIncluded !== undefined ? { vatIncluded: raw.vatIncluded } : {}),
    ...(typeof raw.vin === "string" ? {
      vin: cleanText(raw.vin.toUpperCase(), 17), previousVin: cleanText(raw.previousVin, 17),
      ...(raw.expectedContractId !== undefined ? { expectedContractId: parseUuid(raw.expectedContractId) } : {}),
    } : {}),
    ...(phone ? { phone, previousPhone: cleanText(raw.previousPhone, 200) } : {}),
    ...(phone || raw.vin !== undefined ? { expectedCustomerId: parseUuid(raw.expectedCustomerId) } : {}),
    ...(certificates ? { certificates } : {}),
  };
}

export type OrderEditRequest =
  | DocumentJob
  | InventoryJob
  | RmkJob
  | ReturnType<typeof parseHeaderLookup>
  | {
    action: "openOrders";
    query?: string;
    clientType?: "all" | "legal" | "individual";
    offset?: number;
    limit?: number;
  }
  | {
    action: "getOrder";
    documentId: string;
  }
  | {
    action: "listPerformers";
  }
  | {
    action: "searchCatalog";
    documentId?: string;
    itemType: OrderItemType;
    query: string;
  }
  | {
    action: "createWork";
    actionId: string;
    name: string;
    price?: number;
    userId: string | null;
    userName: string;
    employeeRestrictions?: EmployeeOrderRestrictionsPayload;
  }
  | {
    action: "saveDrafts";
    actionId: string;
    documentId: string;
    authorName: string;
    userId: string | null;
    add?: OrderDraftAddInput[];
    update?: OrderDraftUpdateInput[];
    remove?: string[];
    employeeRestrictions?: EmployeeOrderRestrictionsPayload;
  }
  | {
    action: "applyAdminChanges";
    header?: ReturnType<typeof parseHeaderChanges>;
    post?: boolean;
    actionId: string;
    documentId: string;
    userId: string;
    userName: string;
    addItems?: AdminDirectItemInput[];
    updateItems?: AdminUpdateItemInput[];
    deleteItems?: AdminDeleteItemInput[];
    cancelItems?: AdminCancelItemInput[];
    restoreCancelledItems?: AdminRestoreCancelledItemInput[];
    approveDrafts?: AdminApproveDraftInput[];
    rejectDraftIds?: string[];
    linkDrafts?: AdminLinkDraftInput[];
    batterySerials?: BatterySerialSlotInput[];
    employeeRestrictions?: EmployeeOrderRestrictionsPayload;
  }
  | {
    action: "resolvePrices";
    documentId: string;
    productIds: string[];
    priceTypeId?: string;
  }
  | {
    action: "scanBarcode";
    documentId: string;
    barcode: string;
  };

export type OrderEditResult =
  | ReturnType<typeof documentResult>
  | ReturnType<typeof inventoryResult>
  | ReturnType<typeof rmkResult>
  | { view: "headerOptions"; items: { id: string; name: string; amount?: number }[] }
  | {
    view: "openOrders";
    items: OpenCustomerOrderSummary[];
    hasMore: boolean;
    totalCount?: number;
  }
  | {
    view: "getOrder";
    found: boolean;
    documentType?: "workOrder" | "order";
    card?: RepairCard | Record<string, unknown>;
    details?: RepairDetails;
    drafts?: OrderDraft[];
  }
  | {
    view: "listPerformers";
    items: OrderPerformerItem[];
  }
  | {
    view: "searchCatalog";
    itemType: OrderItemType;
    items: OrderCatalogItem[];
  }
  | {
    view: "createWork";
    ok: false;
    created?: false;
    existing?: { id: string; name: string; price: number };
    error: string;
  }
  | {
    view: "createWork";
    ok: true;
    created: true;
    work: { id: string; name: string; price: number };
  }
  | {
    view: "saveDrafts";
    ok: false;
    error: string;
  }
  | {
    view: "saveDrafts";
    ok: true;
    documentId: string;
    drafts: OrderDraft[];
    draftsCount: number;
    missingDraftsCount: number;
    card?: RepairCard;
  }
  | {
    view: "applyAdminChanges";
    ok: false;
    error: string;
  }
  | {
    view: "applyAdminChanges";
    ok: true;
    documentId: string;
    posted: boolean;
    addedCount: number;
    updatedCount: number;
    deletedCount: number;
    approvedCount: number;
    rejectedCount: number;
    details: RepairDetails;
    drafts: OrderDraft[];
    draftsCount: number;
    missingDraftsCount: number;
    card?: RepairCard | Record<string, unknown>;
  }
  | {
    view: "resolvePrices";
    ok: false;
    error: string;
  }
  | {
    view: "resolvePrices";
    ok: true;
    items: { productId: string; price: number }[];
  }
  | {
    view: "scanBarcode";
    ok: false;
    error: string;
  }
  | {
    view: "scanBarcode";
    ok: true;
    barcode: string;
    items: OrderCatalogItem[];
  };

function invalid(message = "Некорректные данные редактирования заказа."): never {
  throw new NomenclatureError(400, "invalid_order_edit", message);
}

function cleanText(value: unknown, maxLength: number, allowEmpty = true): string {
  if (value === undefined || value === null) {
    if (allowEmpty) return "";
    invalid();
  }
  if (typeof value !== "string" || value.length > maxLength) invalid();
  const cleaned = value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
  if (!allowEmpty && !cleaned) invalid();
  return cleaned;
}

function optionalUuid(value: unknown): string {
  const text = cleanText(value, 36, true).toLowerCase();
  if (!text) return "";
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(text) || text === "00000000-0000-0000-0000-000000000000") {
    invalid("Некорректный идентификатор UUID.");
  }
  return text;
}

function num(value: unknown, min = 0, max = 9_999_999_999_999.99): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) invalid();
  return value;
}

function intCount(value: unknown, max = 1_000_000): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) invalid();
  return value;
}

function parseItemType(value: unknown): OrderItemType {
  if (value !== "goods" && value !== "work") invalid("Укажите корректный вид позиции (товар или работа).");
  return value;
}

function parseDraftAction(value: unknown): OrderDraftAction {
  if (value === undefined || value === null || value === "") return "add";
  if (value !== "add" && value !== "edit" && value !== "delete") invalid("Некорректное действие черновика.");
  return value;
}

export function parseOrderDraft(value: unknown): OrderDraft {
  const row = objectFields(value, [
    "id", "itemType", "existsInBase", "productId", "name", "enteredName", "article",
    "quantity", "price", "performerId", "performerName", "authorName", "addedAt", "comment",
    "draftAction", "targetRowId", "targetLineNumber", "noWriteOff", "noAccounting",
  ]);
  if (typeof row.existsInBase !== "boolean") invalid();
  if (row.noWriteOff !== undefined && typeof row.noWriteOff !== "boolean") invalid();
  if (row.noAccounting !== undefined && typeof row.noAccounting !== "boolean") invalid();
  const draftAction = parseDraftAction(row.draftAction);
  const targetRowId = optionalUuid(row.targetRowId);
  const targetLineNumber = row.targetLineNumber === undefined || row.targetLineNumber === null
    ? undefined
    : intCount(row.targetLineNumber, 100_000);
  return {
    id: parseUuid(row.id),
    itemType: parseItemType(row.itemType),
    existsInBase: row.existsInBase,
    productId: optionalUuid(row.productId),
    name: cleanText(row.name, 250, false),
    enteredName: cleanText(row.enteredName, 250, true),
    article: cleanText(row.article, 100, true),
    quantity: num(row.quantity, 0.001, 1_000_000),
    price: num(row.price, 0, 1_000_000_000),
    performerId: optionalUuid(row.performerId),
    performerName: cleanText(row.performerName, 200, true),
    authorName: cleanText(row.authorName, 200, true),
    addedAt: cleanText(row.addedAt, 25, true),
    comment: cleanText(row.comment, 300, true),
    ...(draftAction !== "add" ? { draftAction } : {}),
    ...(targetRowId ? { targetRowId } : {}),
    ...(targetLineNumber && targetLineNumber > 0 ? { targetLineNumber } : {}),
    ...(row.noWriteOff === true ? { noWriteOff: true } : {}),
    ...(row.noAccounting === true ? { noAccounting: true } : {}),
  };
}

export function orderDraftForUser(draft: OrderDraft, visibility?: RepairVisibility): OrderDraft {
  if (!visibility || (!visibility.hideArticle && !visibility.hideBrand)) return draft;
  const masked = repairProductForUser({ name: draft.name, article: draft.article }, visibility);
  const maskedEntered = draft.enteredName
    ? repairProductForUser({ name: draft.enteredName, article: "" }, visibility).name
    : draft.enteredName;
  return { ...draft, name: masked.name, enteredName: maskedEntered, article: masked.article };
}

export function catalogItemForUser(
  item: OrderCatalogItem,
  visibility?: RepairVisibility,
  goodsColumns?: RepairGoodsColumnSettings,
): OrderCatalogItem {
  const hideStock = goodsColumns?.stock === false;
  const maskText = Boolean(visibility && (visibility.hideArticle || visibility.hideBrand));
  if (!maskText && !hideStock) return item;
  const masked = maskText ? repairProductForUser({ name: item.name, article: item.article }, visibility!) : null;
  return {
    ...item,
    ...(masked ? { name: masked.name, article: masked.article } : {}),
    ...(visibility?.hideBrand ? { brand: "" } : {}),
    ...(hideStock ? { stock: null } : {}),
  };
}

function parseOpenOrderSummary(value: unknown): OpenCustomerOrderSummary {
  const row = objectFields(value, [
    "documentId", "documentType", "number", "date", "status", "unposted", "isLegalEntity",
    "customerId", "customerName", "contractId", "contractName", "responsibleFio",
    "contactName", "contactPhone", "total", "paidAmount", "amountDue", "discountPercent", "paymentStatus",
    "draftsCount", "missingDraftsCount",
  ]);
  if (row.documentType !== "order" || typeof row.unposted !== "boolean" || typeof row.isLegalEntity !== "boolean") invalid();
  if (row.paymentStatus !== "paid" && row.paymentStatus !== "payment_required" && row.paymentStatus !== "partially_paid") invalid();
  return {
    documentId: parseUuid(row.documentId),
    documentType: "order",
    number: cleanText(row.number, 64, false),
    date: cleanText(row.date, 25, false),
    status: cleanText(row.status, 150, false),
    unposted: row.unposted,
    isLegalEntity: row.isLegalEntity,
    customerId: optionalUuid(row.customerId),
    customerName: cleanText(row.customerName, 300, true),
    contractId: optionalUuid(row.contractId),
    contractName: cleanText(row.contractName, 300, true),
    responsibleFio: cleanText(row.responsibleFio, 200, true),
    contactName: cleanText(row.contactName, 200, true),
    contactPhone: cleanText(row.contactPhone, 100, true),
    total: num(row.total, 0),
    paidAmount: num(row.paidAmount, 0),
    amountDue: num(row.amountDue, 0),
    ...(row.discountPercent === undefined || row.discountPercent === null ? {} : { discountPercent: num(row.discountPercent, 0, 100) }),
    paymentStatus: row.paymentStatus,
    draftsCount: intCount(row.draftsCount, 10_000),
    missingDraftsCount: intCount(row.missingDraftsCount, 10_000),
  };
}

function parseOrderCardFlexible(value: unknown): RepairCard | Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const rec = value as Record<string, unknown>;
  if (rec.documentType === "order") {
    return {
      documentId: parseUuid(rec.documentId),
      documentType: "order",
      number: cleanText(rec.number, 64, false),
      date: cleanText(rec.date, 25, false),
      vehicleName: cleanText(rec.vehicleName, 500, true),
      status: cleanText(rec.status, 200, false),
      ...(cleanText(rec.responsibleFio, 256, true) ? { responsibleFio: cleanText(rec.responsibleFio, 256, true) } : {}),
      ...(rec.unposted === true ? { unposted: true } : {}),
      ...(optionalUuid(rec.counterpartyId) ? { counterpartyId: optionalUuid(rec.counterpartyId) } : {}),
      ...(cleanText(rec.counterpartyName, 500, true) ? { counterpartyName: cleanText(rec.counterpartyName, 500, true) } : {}),
      ...(optionalUuid(rec.contractId) ? { contractId: optionalUuid(rec.contractId) } : {}),
      ...(cleanText(rec.contactName, 500, true) ? { contactName: cleanText(rec.contactName, 500, true) } : {}),
      ...(cleanText(rec.contactPhone, 200, true) ? { contactPhone: cleanText(rec.contactPhone, 200, true) } : {}),
      ...(rec.paymentStatus ? { paymentStatus: rec.paymentStatus } : {}),
      ...(typeof rec.amountDue === "number" ? { amountDue: rec.amountDue } : {}),
      ...(typeof rec.total === "number" ? { total: rec.total } : {}),
      ...(typeof rec.paidAmount === "number" ? { paidAmount: rec.paidAmount } : {}),
      ...(typeof rec.draftsCount === "number" && rec.draftsCount > 0 ? { draftsCount: intCount(rec.draftsCount, 10_000) } : {}),
      ...(typeof rec.missingDraftsCount === "number" && rec.missingDraftsCount > 0 ? { missingDraftsCount: intCount(rec.missingDraftsCount, 10_000) } : {}),
    };
  }
  try {
    return parseRepairCard(value);
  } catch (error) {
    if (error instanceof RepairValidationError) invalid(error.message);
    throw error;
  }
}

export function parseOrderEditResult(value: unknown): OrderEditResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const record = value as Record<string, unknown>;
  const view = record.view;

  if (view === "documents") return documentResult(value);
  if (view === "inventory") return inventoryResult(value);
  if (view === "rmk") return rmkResult(value);
  if (view === "headerOptions") {
    const data = objectFields(record, ["view", "items"]);
    if (!Array.isArray(data.items) || data.items.length > 100) invalid();
    return { view, items: data.items.map((row) => {
      const item = objectFields(row, ["id", "name", "amount"]);
      return { id: parseUuid(item.id), name: cleanText(item.name, 500, false),
        ...(item.amount === undefined ? {} : { amount: num(item.amount) }) };
    }) };
  }
  if (view === "openOrders") {
    const data = objectFields(record, ["view", "items", "hasMore", "totalCount"]);
    if (!Array.isArray(data.items) || data.items.length > 100 || typeof data.hasMore !== "boolean") invalid();
    return {
      view: "openOrders",
      items: data.items.map(parseOpenOrderSummary),
      hasMore: data.hasMore,
      ...(data.totalCount !== undefined ? { totalCount: intCount(data.totalCount, 10_000_000) } : {}),
    };
  }

  if (view === "getOrder") {
    const data = objectFields(record, ["view", "found", "documentType", "card", "details", "drafts"]);
    if (typeof data.found !== "boolean") invalid();
    if (!data.found) return { view: "getOrder", found: false };
    if (data.documentType !== "workOrder" && data.documentType !== "order") invalid();
    if (!Array.isArray(data.drafts)) invalid();
    let details: RepairDetails;
    try { details = parseRepairDetails(data.details); }
    catch (error) { invalid(error instanceof Error ? error.message : undefined); }
    return {
      view: "getOrder",
      found: true,
      documentType: data.documentType,
      card: parseOrderCardFlexible(data.card),
      details,
      drafts: data.drafts.map(parseOrderDraft),
    };
  }

  if (view === "listPerformers") {
    const data = objectFields(record, ["view", "items"]);
    if (!Array.isArray(data.items) || data.items.length > 1000) invalid();
    return {
      view: "listPerformers",
      items: data.items.map((item) => {
        const row = objectFields(item, ["id", "name"]);
        return { id: parseUuid(row.id), name: cleanText(row.name, 200, false) };
      }),
    };
  }

  if (view === "searchCatalog") {
    const data = objectFields(record, ["view", "itemType", "items"]);
    const itemType = parseItemType(data.itemType);
    if (!Array.isArray(data.items) || data.items.length > 100) invalid();
    return {
      view: "searchCatalog",
      itemType,
      items: data.items.map((item) => {
        const row = objectFields(item, ["id", "name", "article", "brand", "itemType", "stock", "price"]);
        return {
          id: parseUuid(row.id),
          name: cleanText(row.name, 250, false),
          article: cleanText(row.article, 100, true),
          brand: cleanText(row.brand, 150, true),
          itemType: parseItemType(row.itemType),
          stock: row.stock === null || row.stock === undefined ? null : num(row.stock, -1e9, 1e9),
          price: num(row.price, 0, 1_000_000_000),
        };
      }),
    };
  }

  if (view === "createWork") {
    if (record.ok === false) {
      const data = objectFields(record, ["view", "ok", "created", "existing", "error"]);
      let existing: { id: string; name: string; price: number } | undefined;
      if (data.existing !== undefined && data.existing !== null) {
        const ex = objectFields(data.existing, ["id", "name", "price"]);
        existing = { id: parseUuid(ex.id), name: cleanText(ex.name, 200, false), price: num(ex.price, 0, 1_000_000_000) };
      }
      return {
        view: "createWork",
        ok: false,
        ...(data.created === false ? { created: false } : {}),
        ...(existing ? { existing } : {}),
        error: cleanText(data.error, 500, false),
      };
    }
    const data = objectFields(record, ["view", "ok", "created", "work"]);
    if (data.ok !== true || data.created !== true) invalid();
    const w = objectFields(data.work, ["id", "name", "price"]);
    return {
      view: "createWork",
      ok: true,
      created: true,
      work: { id: parseUuid(w.id), name: cleanText(w.name, 200, false), price: num(w.price, 0, 1_000_000_000) },
    };
  }

  if (view === "saveDrafts") {
    if (record.ok === false) {
      const data = objectFields(record, ["view", "ok", "error"]);
      return { view: "saveDrafts", ok: false, error: cleanText(data.error, 500, false) };
    }
    const data = objectFields(record, ["view", "ok", "documentId", "drafts", "draftsCount", "missingDraftsCount", "card"]);
    if (data.ok !== true || !Array.isArray(data.drafts)) invalid();
    let card: RepairCard | undefined;
    if (data.card !== undefined && data.card !== null) {
      try { card = parseRepairCard(data.card); }
      catch (error) { invalid(error instanceof Error ? error.message : undefined); }
    }
    return {
      view: "saveDrafts",
      ok: true,
      documentId: parseUuid(data.documentId),
      drafts: data.drafts.map(parseOrderDraft),
      draftsCount: intCount(data.draftsCount, 10_000),
      missingDraftsCount: intCount(data.missingDraftsCount, 10_000),
      ...(card ? { card } : {}),
    };
  }

  if (view === "applyAdminChanges") {
    if (record.ok === false) {
      const data = objectFields(record, ["view", "ok", "error"]);
      return { view: "applyAdminChanges", ok: false, error: cleanText(data.error, 500, false) };
    }
    const data = objectFields(record, [
      "view", "ok", "documentId", "posted", "addedCount", "updatedCount", "deletedCount", "approvedCount", "rejectedCount",
      "details", "drafts", "draftsCount", "missingDraftsCount", "card",
    ]);
    if (data.ok !== true || typeof data.posted !== "boolean" || !Array.isArray(data.drafts)) invalid();
    let details: RepairDetails;
    try { details = parseRepairDetails(data.details); }
    catch (error) { invalid(error instanceof Error ? error.message : undefined); }
    return {
      view: "applyAdminChanges",
      ok: true,
      documentId: parseUuid(data.documentId),
      posted: data.posted,
      addedCount: intCount(data.addedCount, 10_000),
      updatedCount: data.updatedCount === undefined ? 0 : intCount(data.updatedCount, 10_000),
      deletedCount: data.deletedCount === undefined ? 0 : intCount(data.deletedCount, 10_000),
      approvedCount: intCount(data.approvedCount, 10_000),
      rejectedCount: intCount(data.rejectedCount, 10_000),
      details,
      drafts: data.drafts.map(parseOrderDraft),
      draftsCount: intCount(data.draftsCount, 10_000),
      missingDraftsCount: intCount(data.missingDraftsCount, 10_000),
      ...(data.card !== undefined && data.card !== null ? { card: parseOrderCardFlexible(data.card) } : {}),
    };
  }

  if (view === "resolvePrices") {
    if (record.ok === false) {
      const data = objectFields(record, ["view", "ok", "error"]);
      return { view: "resolvePrices", ok: false, error: cleanText(data.error, 500, false) };
    }
    const data = objectFields(record, ["view", "ok", "items"]);
    if (data.ok !== true || !Array.isArray(data.items) || data.items.length > 100) invalid();
    return {
      view: "resolvePrices",
      ok: true,
      items: data.items.map((entry) => {
        const row = objectFields(entry, ["productId", "price"]);
        return {
          productId: parseUuid(row.productId),
          price: num(row.price, 0, 1_000_000_000),
        };
      }),
    };
  }

  if (view === "scanBarcode") {
    if (record.ok === false) {
      const data = objectFields(record, ["view", "ok", "error"]);
      return { view: "scanBarcode", ok: false, error: cleanText(data.error, 500, false) };
    }
    const data = objectFields(record, ["view", "ok", "barcode", "items"]);
    if (data.ok !== true || !Array.isArray(data.items) || data.items.length > 50) invalid();
    return {
      view: "scanBarcode",
      ok: true,
      barcode: cleanText(data.barcode, 200, false),
      items: data.items.map((item) => {
        const row = objectFields(item, ["id", "name", "article", "brand", "itemType", "stock", "price"]);
        return {
          id: parseUuid(row.id),
          name: cleanText(row.name, 250, false),
          article: cleanText(row.article, 100, true),
          brand: cleanText(row.brand, 150, true),
          itemType: parseItemType(row.itemType),
          stock: row.stock === null || row.stock === undefined ? null : num(row.stock, -1e9, 1e9),
          price: num(row.price, 0, 1_000_000_000),
        };
      }),
    };
  }

  invalid("Неизвестный тип ответа редактирования заказа.");
}

export function validateOrderEditResponse(expected: OrderEditRequest, actual: OrderEditResult): void {
  if (expected.action === "documents" && actual.view === "documents") {
    if (expected.operation !== actual.operation || (!("error" in actual) && "documentId" in expected && expected.documentId
      && (!("documentId" in actual) || actual.documentId !== expected.documentId))) invalid("Ответ относится к другому документу.");
  }
  if (expected.action === "inventory" && actual.view === "inventory") {
    if (expected.operation !== actual.operation || (!("error" in actual) && "documentId" in expected && expected.documentId
      && (!("documentId" in actual) || actual.documentId !== expected.documentId))) invalid("Ответ относится к другому документу.");
  }
  if (expected.action === "rmk" && actual.view === "rmk") {
    if (expected.operation !== actual.operation) invalid("Ответ РМК относится к другой операции.");
  }
  if (actual.view !== expected.action) {
    invalid("Ответ 1С не соответствует запросу редактирования заказа.");
  }
  if ((actual.view === "saveDrafts" || actual.view === "applyAdminChanges") && actual.ok) {
    if ((expected.action === "saveDrafts" || expected.action === "applyAdminChanges") && actual.documentId !== expected.documentId) {
      invalid("Ответ 1С относится к другому заказу.");
    }
  }
}

export function parseOpenOrdersQuery(params: URLSearchParams): Extract<OrderEditRequest, { action: "openOrders" }> {
  const allowed = new Set(["query", "clientType", "offset", "limit"]);
  for (const key of params.keys()) {
    if (!allowed.has(key)) invalid("Неизвестный параметр списка заказов покупателя.");
  }
  const query = cleanText(params.get("query") ?? "", 100, true);
  const clientType = params.get("clientType") ?? "all";
  if (clientType !== "all" && clientType !== "legal" && clientType !== "individual") {
    invalid("Некорректный фильтр типа клиента.");
  }
  const rawOffset = params.get("offset");
  const offset = rawOffset === null || rawOffset === "" ? 0 : Number(rawOffset);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 5000) invalid("Некорректное смещение списка.");
  const rawLimit = params.get("limit");
  const limit = rawLimit === null || rawLimit === "" ? 50 : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalid("Некорректный размер страницы.");
  return {
    action: "openOrders",
    ...(query ? { query } : {}),
    ...(clientType !== "all" ? { clientType } : {}),
    ...(offset ? { offset } : {}),
    limit,
  };
}

export function parseCatalogSearchQuery(params: URLSearchParams): Extract<OrderEditRequest, { action: "searchCatalog" }> {
  const allowed = new Set(["documentId", "itemType", "query"]);
  for (const key of params.keys()) {
    if (!allowed.has(key)) invalid("Неизвестный параметр поиска каталога.");
  }
  const itemType = parseItemType(params.get("itemType") ?? "goods");
  const query = cleanText(params.get("query") ?? "", 100, true);
  const documentId = optionalUuid(params.get("documentId") ?? "");
  return {
    action: "searchCatalog",
    itemType,
    query,
    ...(documentId ? { documentId } : {}),
  };
}

export function parseSaveDraftsBody(body: unknown): {
  add: OrderDraftAddInput[];
  update: OrderDraftUpdateInput[];
  remove: string[];
} {
  const data = objectFields(body, ["add", "update", "remove"]);
  const addRaw = data.add ?? [];
  const updateRaw = data.update ?? [];
  const removeRaw = data.remove ?? [];
  if (!Array.isArray(addRaw) || !Array.isArray(updateRaw) || !Array.isArray(removeRaw)) invalid();
  if (addRaw.length + updateRaw.length + removeRaw.length === 0) {
    invalid("Нет изменений черновиков для сохранения.");
  }
  if (addRaw.length > 100 || updateRaw.length > 100 || removeRaw.length > 100) {
    invalid("Слишком много позиций за одно сохранение (максимум 100).");
  }
  const add: OrderDraftAddInput[] = addRaw.map((entry) => {
    const row = objectFields(entry, [
      "id", "itemType", "productId", "name", "article", "quantity", "price", "performerId", "comment",
      "draftAction", "targetRowId", "targetLineNumber", "noWriteOff", "noAccounting",
    ]);
    const id = optionalUuid(row.id);
    const productId = optionalUuid(row.productId);
    const performerId = optionalUuid(row.performerId);
    const itemType = parseItemType(row.itemType);
    const name = cleanText(row.name, 250, false);
    const article = cleanText(row.article, 100, true);
    const comment = cleanText(row.comment, 300, true);
    const quantity = num(row.quantity ?? 1, 0.001, 1_000_000);
    const price = row.price === undefined || row.price === null ? 0 : num(row.price, 0, 1_000_000_000);
    const draftAction = parseDraftAction(row.draftAction);
    const targetRowId = optionalUuid(row.targetRowId);
    const targetLineNumber = row.targetLineNumber === undefined || row.targetLineNumber === null
      ? undefined
      : intCount(row.targetLineNumber, 100_000);
    if (row.noWriteOff !== undefined && (typeof row.noWriteOff !== "boolean" || itemType !== "goods")) invalid();
    if (row.noAccounting !== undefined && (typeof row.noAccounting !== "boolean" || itemType !== "goods")) invalid();
    return {
      ...(id ? { id } : {}),
      itemType,
      ...(productId ? { productId } : {}),
      name,
      ...(article ? { article } : {}),
      quantity,
      ...(price ? { price } : {}),
      ...(performerId ? { performerId } : {}),
      ...(comment ? { comment } : {}),
      ...(draftAction !== "add" ? { draftAction } : {}),
      ...(targetRowId ? { targetRowId } : {}),
      ...(targetLineNumber && targetLineNumber > 0 ? { targetLineNumber } : {}),
      ...(row.noWriteOff !== undefined ? { noWriteOff: row.noWriteOff } : {}),
      ...(row.noAccounting !== undefined ? { noAccounting: row.noAccounting } : {}),
    };
  });
  const update: OrderDraftUpdateInput[] = updateRaw.map((entry) => {
    const row = objectFields(entry, [
      "id", "itemType", "productId", "name", "article", "quantity", "price", "performerId", "comment",
      "draftAction", "targetRowId", "targetLineNumber", "noWriteOff", "noAccounting",
    ]);
    const id = parseUuid(row.id);
    const targetRowId = row.targetRowId === undefined ? undefined : optionalUuid(row.targetRowId);
    const targetLineNumber = row.targetLineNumber === undefined || row.targetLineNumber === null
      ? undefined
      : intCount(row.targetLineNumber, 100_000);
    const itemType = row.itemType !== undefined ? parseItemType(row.itemType) : undefined;
    if (row.noWriteOff !== undefined && (typeof row.noWriteOff !== "boolean" || itemType === "work")) invalid();
    if (row.noAccounting !== undefined && (typeof row.noAccounting !== "boolean" || itemType === "work")) invalid();
    return {
      id,
      ...(itemType !== undefined ? { itemType } : {}),
      ...(row.productId !== undefined ? { productId: optionalUuid(row.productId) } : {}),
      ...(row.name !== undefined ? { name: cleanText(row.name, 250, false) } : {}),
      ...(row.article !== undefined ? { article: cleanText(row.article, 100, true) } : {}),
      ...(row.quantity !== undefined ? { quantity: num(row.quantity, 0.001, 1_000_000) } : {}),
      ...(row.price !== undefined ? { price: num(row.price, 0, 1_000_000_000) } : {}),
      ...(row.performerId !== undefined ? { performerId: optionalUuid(row.performerId) } : {}),
      ...(row.comment !== undefined ? { comment: cleanText(row.comment, 300, true) } : {}),
      ...(row.draftAction !== undefined ? { draftAction: parseDraftAction(row.draftAction) } : {}),
      ...(targetRowId !== undefined ? { targetRowId } : {}),
      ...(targetLineNumber !== undefined ? { targetLineNumber } : {}),
      ...(row.noWriteOff !== undefined ? { noWriteOff: row.noWriteOff } : {}),
      ...(row.noAccounting !== undefined ? { noAccounting: row.noAccounting } : {}),
    };
  });
  const remove = removeRaw.map((id) => parseUuid(id));
  return { add, update, remove };
}

function lineFlags(row: Record<string, unknown>) {
  const flags: { noWriteOff?: boolean; noAccounting?: boolean } = {};
  for (const key of ["noWriteOff", "noAccounting"] as const) {
    if (row[key] === undefined) continue;
    if (typeof row[key] !== "boolean" || row.itemType !== "goods") invalid();
    flags[key] = row[key];
  }
  return flags;
}

export function parseAdminApplyBody(body: unknown): {
  header?: ReturnType<typeof parseHeaderChanges>;
  post?: boolean;
  addItems: AdminDirectItemInput[];
  updateItems: AdminUpdateItemInput[];
  deleteItems: AdminDeleteItemInput[];
  cancelItems: AdminCancelItemInput[];
  restoreCancelledItems: AdminRestoreCancelledItemInput[];
  approveDrafts: AdminApproveDraftInput[];
  rejectDraftIds: string[];
  linkDrafts: AdminLinkDraftInput[];
  batterySerials?: BatterySerialSlotInput[];
} {
  const data = objectFields(body, ["header", "post", "addItems", "updateItems", "deleteItems", "cancelItems", "restoreCancelledItems", "approveDrafts", "rejectDraftIds", "linkDrafts", "batterySerials"]);
  if (data.post !== undefined && typeof data.post !== "boolean") invalid();
  const post = data.post as boolean | undefined;
  const batterySerials = data.batterySerials === undefined ? undefined : parseBatterySerialSlotsInput(data.batterySerials);
  const addRaw = data.addItems ?? [];
  const updateRaw = data.updateItems ?? [];
  const deleteRaw = data.deleteItems ?? [];
  const cancelRaw = data.cancelItems ?? [];
  const restoreRaw = data.restoreCancelledItems ?? [];
  const approveRaw = data.approveDrafts ?? [];
  const rejectRaw = data.rejectDraftIds ?? [];
  const linkRaw = data.linkDrafts ?? [];
  if (!Array.isArray(addRaw) || !Array.isArray(updateRaw) || !Array.isArray(deleteRaw)
    || !Array.isArray(cancelRaw) || !Array.isArray(restoreRaw)
    || !Array.isArray(approveRaw) || !Array.isArray(rejectRaw) || !Array.isArray(linkRaw)) invalid();
  const header = data.header === undefined ? undefined : parseHeaderChanges(data.header);
  if (post !== true && !header && batterySerials === undefined && addRaw.length + updateRaw.length + deleteRaw.length + cancelRaw.length + restoreRaw.length + approveRaw.length + rejectRaw.length + linkRaw.length === 0) {
    invalid("Нет изменений для сохранения.");
  }
  if (addRaw.length > 100 || updateRaw.length > 100 || deleteRaw.length > 100
    || cancelRaw.length > 100 || restoreRaw.length > 100
    || approveRaw.length > 100 || rejectRaw.length > 100 || linkRaw.length > 100) {
    invalid("Слишком много изменений за одно сохранение (максимум 100).");
  }
  const addItems: AdminDirectItemInput[] = addRaw.map((entry) => {
    const row = objectFields(entry, [
      "itemType", "productId", "quantity", "price", "performerId", "vatRateId",
      "discountPercent", "discountAmount", "priceFromSupplierOrder", "preserveOriginalPrice", "temporaryName", "noAccounting", "noWriteOff",
    ]);
    const performerId = optionalUuid(row.performerId);
    const vatRateId = optionalUuid(row.vatRateId);
    const price = row.price === undefined || row.price === null ? 0 : num(row.price, 0, 1_000_000_000);
    const discountPercent = row.discountPercent === undefined || row.discountPercent === null ? 0 : num(row.discountPercent, 0, 100);
    const discountAmount = row.discountAmount === undefined || row.discountAmount === null ? 0 : num(row.discountAmount, 0, 1_000_000_000);
    if (row.priceFromSupplierOrder !== undefined && typeof row.priceFromSupplierOrder !== "boolean") invalid();
    const temporaryName = row.temporaryName === undefined ? "" : cleanText(row.temporaryName, 150, false);
    if (temporaryName && (row.productId !== undefined || row.itemType !== "goods" || row.noWriteOff === false || row.priceFromSupplierOrder)) invalid();
    if (row.preserveOriginalPrice !== undefined && typeof row.preserveOriginalPrice !== "boolean") invalid();
    return {
      itemType: parseItemType(row.itemType),
      ...lineFlags(row),
      ...(temporaryName ? { temporaryName, noWriteOff: true } : { productId: parseUuid(row.productId) }),
      quantity: num(row.quantity ?? 1, 0.001, 1_000_000),
      ...(price ? { price } : {}),
      ...(performerId ? { performerId } : {}),
      ...(vatRateId ? { vatRateId } : {}),
      ...(discountPercent ? { discountPercent } : {}),
      ...(discountAmount ? { discountAmount } : {}),
      ...(row.priceFromSupplierOrder === true ? { priceFromSupplierOrder: true } : {}),
      ...(row.preserveOriginalPrice === true ? { preserveOriginalPrice: true } : {}),
    };
  });
  const updateItems: AdminUpdateItemInput[] = updateRaw.map((entry) => {
    const row = objectFields(entry, [
      "itemType", "rowId", "lineNumber", "productId", "quantity", "price", "performerId", "vatRateId",
      "discountPercent", "discountAmount", "discountMode", "noWriteOff", "noAccounting",
    ]);
    const rowId = optionalUuid(row.rowId);
    const lineNumber = row.lineNumber === undefined || row.lineNumber === null ? undefined : intCount(row.lineNumber, 100_000);
    if (!rowId && (!lineNumber || lineNumber < 1)) {
      invalid("Для редактирования строки укажите её идентификатор или номер.");
    }
    const productId = row.productId === undefined ? undefined : optionalUuid(row.productId);
    const performerId = row.performerId === undefined ? undefined : optionalUuid(row.performerId);
    const vatRateId = row.vatRateId === undefined ? undefined : optionalUuid(row.vatRateId);
    let discountMode: "percent" | "amount" | undefined;
    if (row.discountMode !== undefined && row.discountMode !== null && row.discountMode !== "") {
      if (row.discountMode !== "percent" && row.discountMode !== "amount") invalid("Некорректный режим скидки.");
      discountMode = row.discountMode;
    }
    return {
      itemType: parseItemType(row.itemType),
      ...(rowId ? { rowId } : {}),
      ...(lineNumber && lineNumber >= 1 ? { lineNumber } : {}),
      ...(productId ? { productId } : {}),
      ...(row.quantity !== undefined ? { quantity: num(row.quantity, 0.001, 1_000_000) } : {}),
      ...(row.price !== undefined ? { price: num(row.price, 0, 1_000_000_000) } : {}),
      ...(performerId !== undefined ? { performerId } : {}),
      ...(vatRateId !== undefined ? { vatRateId } : {}),
      ...(row.discountPercent !== undefined ? { discountPercent: num(row.discountPercent, 0, 100) } : {}),
      ...(row.discountAmount !== undefined ? { discountAmount: num(row.discountAmount, 0, 1_000_000_000) } : {}),
      ...lineFlags(row),
      ...(discountMode ? { discountMode } : {}),
    };
  });
  const deleteItems: AdminDeleteItemInput[] = deleteRaw.map((entry) => {
    const row = objectFields(entry, ["itemType", "rowId", "lineNumber"]);
    const rowId = optionalUuid(row.rowId);
    const lineNumber = row.lineNumber === undefined || row.lineNumber === null ? undefined : intCount(row.lineNumber, 100_000);
    if (!rowId && (!lineNumber || lineNumber < 1)) {
      invalid("Для удаления строки укажите её идентификатор или номер.");
    }
    return {
      itemType: parseItemType(row.itemType),
      ...(rowId ? { rowId } : {}),
      ...(lineNumber && lineNumber >= 1 ? { lineNumber } : {}),
    };
  });
  const cancelItems: AdminCancelItemInput[] = cancelRaw.map((entry) => {
    const row = objectFields(entry, ["itemType", "rowId", "lineNumber", "quantity", "reasonId"]);
    const rowId = optionalUuid(row.rowId);
    const lineNumber = row.lineNumber === undefined || row.lineNumber === null ? undefined : intCount(row.lineNumber, 100_000);
    if (!rowId && (!lineNumber || lineNumber < 1)) {
      invalid("Для отмены строки укажите её идентификатор или номер.");
    }
    const reasonId = row.reasonId === undefined ? undefined : optionalUuid(row.reasonId);
    return {
      itemType: parseItemType(row.itemType),
      ...(rowId ? { rowId } : {}),
      ...(lineNumber && lineNumber >= 1 ? { lineNumber } : {}),
      ...(row.quantity !== undefined && row.quantity !== null ? { quantity: num(row.quantity, 0.001, 1_000_000) } : {}),
      ...(reasonId ? { reasonId } : {}),
    };
  });
  const restoreCancelledItems: AdminRestoreCancelledItemInput[] = restoreRaw.map((entry) => {
    const row = objectFields(entry, ["lineNumber"]);
    const lineNumber = intCount(row.lineNumber, 100_000);
    if (lineNumber < 1) invalid("Укажите номер отменённой строки.");
    return { lineNumber };
  });
  const approveDrafts: AdminApproveDraftInput[] = approveRaw.map((entry) => {
    const row = objectFields(entry, ["draftId", "productId", "quantity", "price", "performerId", "noWriteOff", "noAccounting"]);
    const productId = optionalUuid(row.productId);
    const performerId = row.performerId === undefined ? undefined : optionalUuid(row.performerId);
    if (row.noWriteOff !== undefined && typeof row.noWriteOff !== "boolean") invalid();
    if (row.noAccounting !== undefined && typeof row.noAccounting !== "boolean") invalid();
    return {
      draftId: parseUuid(row.draftId),
      ...(productId ? { productId } : {}),
      ...(row.quantity !== undefined ? { quantity: num(row.quantity, 0.001, 1_000_000) } : {}),
      ...(row.price !== undefined ? { price: num(row.price, 0, 1_000_000_000) } : {}),
      ...(performerId !== undefined ? { performerId } : {}),
      ...(row.noWriteOff !== undefined ? { noWriteOff: row.noWriteOff } : {}),
      ...(row.noAccounting !== undefined ? { noAccounting: row.noAccounting } : {}),
    };
  });
  const rejectDraftIds = rejectRaw.map((id) => parseUuid(id));
  const linkDrafts: AdminLinkDraftInput[] = linkRaw.map((entry) => {
    const row = objectFields(entry, ["draftId", "productId"]);
    return { draftId: parseUuid(row.draftId), productId: parseUuid(row.productId) };
  });
  return {
    ...(header ? { header } : {}),
    ...(post === undefined ? {} : { post }),
    ...(batterySerials === undefined ? {} : { batterySerials }),
    addItems, updateItems, deleteItems, cancelItems, restoreCancelledItems, approveDrafts, rejectDraftIds, linkDrafts,
  };
}

export function parseResolvePricesBody(body: unknown): { productIds: string[]; priceTypeId?: string } {
  const data = objectFields(body, ["productIds", "priceTypeId"]);
  if (!Array.isArray(data.productIds) || data.productIds.length === 0 || data.productIds.length > 100) {
    invalid("Укажите от 1 до 100 позиций для расчёта цен.");
  }
  const priceTypeId = data.priceTypeId === undefined ? undefined : optionalUuid(data.priceTypeId);
  const unique = new Set<string>();
  const productIds: string[] = [];
  for (const id of data.productIds) {
    const parsed = parseUuid(id);
    if (!unique.has(parsed)) {
      unique.add(parsed);
      productIds.push(parsed);
    }
  }
  return { productIds, ...(priceTypeId ? { priceTypeId } : {}) };
}

export function parseScanBarcodeBody(body: unknown): { barcode: string } {
  const data = objectFields(body, ["barcode"]);
  return { barcode: cleanText(data.barcode, 200, false) };
}

export function parseCreateWorkBody(body: unknown): { name: string; price: number } {
  const data = objectFields(body, ["name", "price"]);
  return {
    name: cleanText(data.name, 200, false),
    price: data.price === undefined || data.price === null ? 0 : num(data.price, 0, 1_000_000_000),
  };
}

export function projectDetailsAndDrafts(
  details: RepairDetails,
  drafts: OrderDraft[],
  visibility?: RepairVisibility,
  goodsColumns?: RepairGoodsColumnSettings,
) {
  return {
    details: repairDetailsForUser(details, visibility, goodsColumns),
    drafts: drafts.map((draft) => orderDraftForUser(draft, visibility)),
  };
}
