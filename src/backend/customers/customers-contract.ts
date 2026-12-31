import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { validCalendarDate } from "../nomenclature/incoming-contract.ts";
import { parseStockDetails, type StockDetails } from "../nomenclature/stock-details.ts";
import type { RepairGoodsColumnSettings, RepairVisibility } from "../auth/user-position-store.ts";
import { repairProductForUser } from "../repairs/repair-details.ts";

export type CustomerClientType = "all" | "individual" | "legal";
export type CustomerClientKind = "individual" | "legal" | "entrepreneur";
export type CustomerListSortKey = "name" | "vin" | "plate" | "type" | "inn" | "year";
export type CustomerSortDirection = "asc" | "desc";
export type ArchiveDocType = "all" | "workOrder" | "order";
export type HistoryDocumentType = "workOrder" | "order" | "receipt";

export type CustomersRequest =
  | {
    view: "list";
    query?: string;
    clientType?: CustomerClientType;
    includeInactive?: boolean;
    sort?: CustomerListSortKey;
    direction?: CustomerSortDirection;
    tail?: boolean;
    offset?: number;
    limit?: number;
  }
  | {
    view: "card";
    customerId: string;
  }
  | {
    view: "history";
    scope: "customer" | "contract";
    customerId?: string;
    contractId?: string;
    archiveDocumentId?: string;
    query?: string;
    goodsOffset?: number;
    worksOffset?: number;
    limit?: number;
  }
  | {
    view: "archiveOrders";
    query?: string;
    docType?: ArchiveDocType;
    clientType?: CustomerClientType;
    dateFrom?: string;
    dateTo?: string;
    offset?: number;
    limit?: number;
    compact?: boolean;
  }
  | {
    view: "document";
    documentId: string;
    documentType: "order" | "receipt";
    requireCompleted?: boolean;
  }
  | {
    view: "setDeletionMark";
    customerId: string;
    mark: boolean;
  }
  | {
    view: "setContractDeletionMark";
    customerId: string;
    contractId: string;
    mark: boolean;
  }
  | {
    view: "saveCustomer";
    customerId?: string;
    clientKind: CustomerClientKind;
    isBuyer: boolean;
    isSupplier: boolean;
    isOther: boolean;
    inactive: boolean;
    name: string;
    fullName: string;
    opfId?: string;
    orgName?: string;
    priorityOrganizationId?: string;
    inn?: string;
    kpp?: string;
    plate?: string;
    vin?: string;
    vehicleBrandId?: string;
    vehicleBrand?: string;
    vehicleModelId?: string;
    vehicleModel?: string;
    vehicleYear?: number;
    phone?: string;
    comment?: string;
  }
  | {
    view: "saveContract";
    customerId: string;
    contractId?: string;
    name: string;
    organizationId?: string;
    signed: boolean;
    inactive: boolean;
    plate?: string;
    vin?: string;
    vehicleBrandId?: string;
    vehicleModelId?: string;
    vehicleYear?: number;
    comment?: string;
  }
  | {
    view: "vehicleOptions";
    kind: "brand" | "model" | "synonyms";
    brandId?: string;
    query?: string;
  }
  | {
    view: "formOptions";
  }
  | {
    view: "vehiclePartsInit";
  }
  | {
    view: "vehiclePartsSales";
    brandId: string;
    modelId?: string;
    query?: string;
    priceTypeId?: string;
    dateFrom?: string;
    dateTo?: string;
    tail?: boolean;
    offset?: number;
    limit?: number;
  };

export interface MatchedContractSummary {
  id: string;
  name: string;
  plate: string;
  vin: string;
}

export interface CustomerListItem {
  id: string;
  name: string;
  isLegalEntity: boolean;
  inactive: boolean;
  contactName: string;
  phone: string;
  plate: string;
  vin: string;
  vehicleYear: number | null;
  inn: string;
  contractsCount: number;
  matchedContracts: MatchedContractSummary[];
}

export interface CustomerContactItem {
  id: string;
  name: string;
  position: string;
  phone: string;
}

export interface VehicleOptionItem {
  id: string;
  name: string;
  synonyms?: string;
}

export interface CustomerCardInfo {
  id: string;
  name: string;
  fullName: string;
  clientKind?: CustomerClientKind;
  isLegalEntity: boolean;
  isBuyer?: boolean;
  isSupplier?: boolean;
  isOther?: boolean;
  inactive: boolean;
  contactName: string;
  phone: string;
  phoneNote?: string;
  inn: string;
  kpp: string;
  opfId?: string;
  opf?: string;
  orgName?: string;
  priorityOrganizationId?: string;
  priorityOrganizationName?: string;
  plate: string;
  vin: string;
  vehicleBrandId?: string;
  vehicleBrand: string;
  vehicleModelId?: string;
  vehicleModel: string;
  vehicleYear: number | null;
  comment: string;
  responsibleName?: string;
  createdDate?: string | null;
  debtAmount?: number;
  salesAmount?: number;
  lastSaleDate?: string | null;
  lastEventDate?: string | null;
  contacts?: CustomerContactItem[];
}

export interface CustomerContractItem {
  id: string;
  name: string;
  isMain: boolean;
  inactive: boolean;
  signed?: boolean;
  createdDate?: string | null;
  organizationId?: string;
  organizationName?: string;
  debtAmount?: number;
  contractKind?: string;
  status?: string;
  plate: string;
  vin: string;
  vehicleBrandId?: string;
  vehicleBrand: string;
  vehicleModelId?: string;
  vehicleModel: string;
  vehicleYear: number | null;
  comment: string;
  documentsCount: number;
  lastDocumentDate: string | null;
}

export interface CustomerShortInfo {
  id: string;
  name: string;
  isLegalEntity: boolean;
  inactive: boolean;
  contactName: string;
  phone: string;
  plate: string;
  vin: string;
}

export interface ContractShortInfo {
  id: string;
  name: string;
  plate: string;
  vin: string;
  vehicleYear: number | null;
}

export interface CustomerHistoryGoodRow {
  date: string;
  name: string;
  article: string;
  productId: string;
  isTemporary: boolean;
  quantity: number;
  unitPrice: number;
  total: number;
  documentId: string;
  documentType: HistoryDocumentType;
  documentNumber: string;
  documentStatus: string;
  mileage: number;
  contractId: string;
  contractName: string;
  lineNumber: number;
}

export interface CustomerHistoryWorkRow {
  date: string;
  name: string;
  performer: string;
  quantity: number;
  unitPrice: number;
  total: number;
  documentId: string;
  documentType: HistoryDocumentType;
  documentNumber: string;
  documentStatus: string;
  mileage: number;
  contractId: string;
  contractName: string;
  lineNumber: number;
}

export interface ArchiveOrderItem {
  documentId: string;
  documentType: "workOrder" | "order";
  number: string;
  date: string;
  status: string;
  cancelled: boolean;
  unposted: boolean;
  isLegalEntity: boolean;
  customerId: string;
  customerName: string;
  contractId: string;
  contractName: string;
  vehicleName: string;
  responsibleFio: string;
  goodsPerformers?: string[];
  contactName: string;
  contactPhone: string;
  mileage: number;
  total: number;
  paidAmount: number;
  amountDue: number;
  paymentStatus: "paid" | "partially_paid" | "payment_required" | "cancelled";
  goodsCount: number;
  worksCount: number;
}

export interface CustomerDocumentGoodRow {
  lineNumber: number;
  name: string;
  article: string;
  productId: string;
  isTemporary: boolean;
  quantity: number;
  price: number;
  unitPrice: number;
  discountPercent: number;
  discountAmount: number;
  total: number;
  seller: string;
  addedAt?: string;
}

export interface CustomerDocumentWorkRow {
  lineNumber: number;
  name: string;
  performer: string;
  quantity: number;
  multiplier: number;
  price: number;
  total: number;
  seller: string;
  addedAt?: string;
}

export interface CustomerDocumentDetails {
  documentId: string;
  documentType: HistoryDocumentType;
  number: string;
  date: string;
  status: string;
  cancelled: boolean;
  unposted: boolean;
  isLegalEntity: boolean;
  customerId: string;
  customerName: string;
  contractId: string;
  contractName: string;
  mileage: number;
  vin: string;
  keySlot: number;
  cashPayment: boolean;
  responsibleFio: string;
  goodsPerformers?: string[];
  contactName: string;
  contactPhone: string;
  comment: string;
  goods: CustomerDocumentGoodRow[];
  works: CustomerDocumentWorkRow[];
  goodsTotal: number;
  worksTotal: number;
  total: number;
  paidAmount: number;
  amountDue: number;
  paymentStatus: "paid" | "partially_paid" | "payment_required" | "cancelled";
}

export interface CustomersListResult {
  view: "list";
  items: CustomerListItem[];
  hasMore: boolean;
  offset: number;
  limit: number;
  totalCount?: number;
}

export interface CustomersCardResult {
  view: "card";
  found: boolean;
  customer: CustomerCardInfo | null;
  contracts: CustomerContractItem[];
}

export interface CustomersHistoryResult {
  view: "history";
  found: boolean;
  scope: "customer" | "contract";
  customer: CustomerShortInfo | null;
  contract: ContractShortInfo | null;
  query: string;
  usedSynonyms: boolean;
  goods: CustomerHistoryGoodRow[];
  works: CustomerHistoryWorkRow[];
  goodsTotalCount: number;
  worksTotalCount: number;
  goodsTotalSum: number;
  worksTotalSum: number;
  goodsHasMore: boolean;
  worksHasMore: boolean;
  hideArticles?: true;
}

export interface ArchiveOrdersResult {
  view: "archiveOrders";
  items: ArchiveOrderItem[];
  hasMore: boolean;
  offset: number;
  limit: number;
  totalCount?: number;
}

export interface CustomerDocumentResult {
  view: "document";
  found: boolean;
  document: CustomerDocumentDetails | null;
  hideArticles?: true;
}

export interface CustomerDeletionMarkResult {
  view: "setDeletionMark";
  customerId: string;
  deletionMark: boolean;
}

export interface ContractDeletionMarkResult {
  view: "setContractDeletionMark";
  contractId: string;
  deletionMark: boolean;
}

export interface CustomerSaveResult {
  view: "saveCustomer";
  found: boolean;
  customer: CustomerCardInfo | null;
  contracts: CustomerContractItem[];
}

export interface CustomerSaveContractResult {
  view: "saveContract";
  found: boolean;
  customer: CustomerCardInfo | null;
  contracts: CustomerContractItem[];
  contractId: string;
}

export interface VehicleOptionsResult {
  view: "vehicleOptions";
  items: VehicleOptionItem[];
}

export interface CustomerFormOptionsResult {
  view: "formOptions";
  opfOptions: VehicleOptionItem[];
  organizationOptions: VehicleOptionItem[];
}

export interface VehiclePartsBrandOption {
  id: string;
  name: string;
  synonyms: string;
}

export interface VehiclePartsInitResult {
  view: "vehiclePartsInit";
  brands: VehiclePartsBrandOption[];
  priceTypes: VehicleOptionItem[];
  defaultPriceTypeId: string;
}

export interface VehiclePartsSaleItem {
  date: string;
  documentId: string;
  documentNumber: string;
  documentType: "workOrder" | "order";
  documentStatus: string;
  mileage: number;
  customerId: string;
  customerName: string;
  isLegalEntity: boolean;
  contractId: string;
  contractName: string;
  vehicleBrand: string;
  vehicleModel: string;
  plate: string;
  vin: string;
  productId: string;
  name: string;
  article: string;
  quantity: number;
  salePrice: number;
  saleTotal: number;
  currentPrice: number | null;
  stock: number;
  stockDetails: StockDetails;
}

export interface VehiclePartsSalesResult {
  view: "vehiclePartsSales";
  brandId: string;
  modelId: string;
  priceTypeId: string;
  priceTypeName: string;
  hasMore: boolean;
  items: VehiclePartsSaleItem[];
  hideArticles?: true;
}

export type CustomersResult =
  | CustomersListResult
  | CustomersCardResult
  | CustomersHistoryResult
  | ArchiveOrdersResult
  | CustomerDocumentResult
  | CustomerDeletionMarkResult
  | ContractDeletionMarkResult
  | CustomerSaveResult
  | CustomerSaveContractResult
  | VehicleOptionsResult
  | CustomerFormOptionsResult
  | VehiclePartsInitResult
  | VehiclePartsSalesResult;

function invalid(message = "Некорректные данные покупателей из 1С."): never {
  throw new NomenclatureError(400, "invalid_customers", message);
}

function text(value: unknown, limit = 500): string {
  if (typeof value !== "string" || value.length > limit || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    invalid();
  }
  return value.trim();
}

function optionalUuid(value: unknown): string {
  const s = text(value, 36).toLowerCase();
  if (!s) return "";
  return parseUuid(s);
}

function bool(value: unknown): boolean {
  if (typeof value !== "boolean") invalid();
  return value;
}

function num(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 9_999_999_999_999.99) {
    invalid();
  }
  return value;
}

function nonNegInt(value: unknown, max = 1_000_000_000): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) {
    invalid();
  }
  return value;
}

function optionalYear(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1800 || value > 2200) invalid();
  return value;
}

function isoDateTime(value: unknown): string {
  const s = text(value, 19);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(s)) invalid();
  return s;
}

function optionalIsoDateTime(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return isoDateTime(value);
}

function docType(value: unknown): HistoryDocumentType {
  if (value !== "workOrder" && value !== "order" && value !== "receipt") invalid();
  return value;
}

function paymentStatus(value: unknown): "paid" | "partially_paid" | "payment_required" | "cancelled" {
  if (value !== "paid" && value !== "partially_paid" && value !== "payment_required" && value !== "cancelled") invalid();
  return value;
}

export function parseSearchQueryParam(raw: string | null): string {
  if (!raw) return "";
  const trimmed = raw.normalize("NFC").trim().replace(/\s+/g, " ");
  if (trimmed.length > 100 || /[\u0000-\u001f\u007f-\u009f]/.test(trimmed)) {
    throw new NomenclatureError(400, "invalid_customers", "Строка поиска не должна превышать 100 символов без переносов.");
  }
  return trimmed;
}

export function parseOffsetParam(raw: string | null, max = 10_000): number {
  if (raw === null || raw === "") return 0;
  if (!/^\d+$/.test(raw)) throw new NomenclatureError(400, "invalid_customers", "Некорректный параметр offset.");
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new NomenclatureError(400, "invalid_customers", "Смещение превышает допустимый предел.");
  }
  return value;
}

export function parseLimitParam(raw: string | null, defaultLimit: number, maxLimit: number): number {
  if (raw === null || raw === "") return defaultLimit;
  if (!/^\d+$/.test(raw)) throw new NomenclatureError(400, "invalid_customers", "Некорректный параметр limit.");
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > maxLimit) {
    throw new NomenclatureError(400, "invalid_customers", `Параметр limit должен быть от 1 до ${maxLimit}.`);
  }
  return value;
}

export function parseClientTypeParam(raw: string | null): CustomerClientType {
  if (!raw || raw === "all") return "all";
  if (raw === "individual" || raw === "legal") return raw;
  throw new NomenclatureError(400, "invalid_customers", "Некорректный фильтр типа клиента.");
}

const VALID_CUSTOMER_SORTS = new Set<CustomerListSortKey>(["name", "vin", "plate", "type", "inn", "year"]);

export function parseCustomerSortParam(raw: string | null): CustomerListSortKey {
  if (!raw || raw === "name") return "name";
  if (VALID_CUSTOMER_SORTS.has(raw as CustomerListSortKey)) return raw as CustomerListSortKey;
  throw new NomenclatureError(400, "invalid_customers", "Некорректное поле сортировки покупателей.");
}

export function parseCustomerDirectionParam(raw: string | null): CustomerSortDirection {
  if (!raw || raw === "asc") return "asc";
  if (raw === "desc") return "desc";
  throw new NomenclatureError(400, "invalid_customers", "Некорректное направление сортировки покупателей.");
}

export function parseArchiveOrdersParams(params: URLSearchParams): Extract<CustomersRequest, { view: "archiveOrders" }> {
  const allowed = new Set(["query", "docType", "clientType", "dateFrom", "dateTo", "offset", "limit", "compact"]);
  for (const key of params.keys()) {
    if (!allowed.has(key)) throw new NomenclatureError(400, "invalid_customers", "Неизвестный параметр запроса архива.");
  }
  const query = parseSearchQueryParam(params.get("query"));
  const rawDocType = params.get("docType") ?? "all";
  if (rawDocType !== "all" && rawDocType !== "workOrder" && rawDocType !== "order") {
    throw new NomenclatureError(400, "invalid_customers", "Некорректный фильтр типа документа.");
  }
  const clientType = parseClientTypeParam(params.get("clientType"));
  const dateFrom = params.get("dateFrom")?.trim() ?? "";
  const dateTo = params.get("dateTo")?.trim() ?? "";
  if (dateFrom && !validCalendarDate(dateFrom)) {
    throw new NomenclatureError(400, "invalid_customers", "Некорректная дата начала периода.");
  }
  if (dateTo && !validCalendarDate(dateTo)) {
    throw new NomenclatureError(400, "invalid_customers", "Некорректная дата окончания периода.");
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new NomenclatureError(400, "invalid_customers", "Дата начала периода больше даты окончания.");
  }
  const offset = parseOffsetParam(params.get("offset"), 5000);
  const limit = parseLimitParam(params.get("limit"), 50, 100);
  const rawCompact = params.get("compact");
  if (rawCompact !== null && rawCompact !== "0" && rawCompact !== "1") {
    throw new NomenclatureError(400, "invalid_customers", "Некорректный параметр compact.");
  }
  return {
    view: "archiveOrders",
    ...(query ? { query } : {}),
    docType: rawDocType,
    clientType,
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
    offset,
    limit,
    ...(rawCompact === "1" ? { compact: true } : {}),
  };
}

function parseMatchedContract(value: unknown): MatchedContractSummary {
  const item = objectFields(value, ["id", "name", "plate", "vin"]);
  return {
    id: parseUuid(item.id),
    name: text(item.name, 300),
    plate: text(item.plate, 50),
    vin: text(item.vin, 100),
  };
}

function parseListItem(value: unknown): CustomerListItem {
  const item = objectFields(value, [
    "id", "name", "isLegalEntity", "inactive", "contactName", "phone",
    "plate", "vin", "vehicleYear", "inn", "contractsCount", "matchedContracts",
  ]);
  if (!Array.isArray(item.matchedContracts) || item.matchedContracts.length > 10) invalid();
  return {
    id: parseUuid(item.id),
    name: text(item.name, 300),
    isLegalEntity: bool(item.isLegalEntity),
    inactive: bool(item.inactive),
    contactName: text(item.contactName, 200),
    phone: text(item.phone, 100),
    plate: text(item.plate, 50),
    vin: text(item.vin, 100),
    vehicleYear: optionalYear(item.vehicleYear),
    inn: text(item.inn, 32),
    contractsCount: nonNegInt(item.contractsCount),
    matchedContracts: item.matchedContracts.map(parseMatchedContract),
  };
}

function parseContactItem(value: unknown): CustomerContactItem {
  const item = objectFields(value, ["id", "name", "position", "phone"]);
  return {
    id: optionalUuid(item.id),
    name: text(item.name, 200),
    position: text(item.position, 100),
    phone: text(item.phone, 100),
  };
}

function parseCardInfo(value: unknown): CustomerCardInfo {
  const item = objectFields(value, [
    "id", "name", "fullName", "clientKind", "isLegalEntity", "isBuyer", "isSupplier", "isOther",
    "inactive", "contactName", "phone", "phoneNote", "inn", "kpp", "opfId", "opf", "orgName",
    "priorityOrganizationId", "priorityOrganizationName",
    "plate", "vin", "vehicleBrandId", "vehicleBrand", "vehicleModelId", "vehicleModel", "vehicleYear",
    "comment", "responsibleName", "createdDate", "debtAmount", "salesAmount", "lastSaleDate", "lastEventDate", "contacts",
  ]);
  const isLegalEntity = bool(item.isLegalEntity);
  const rawKind = item.clientKind;
  const clientKind: CustomerClientKind = rawKind === "legal" || rawKind === "entrepreneur" || rawKind === "individual"
    ? rawKind
    : (isLegalEntity ? "legal" : "individual");
  const contacts = Array.isArray(item.contacts) ? item.contacts.slice(0, 100).map(parseContactItem) : [];
  return {
    id: parseUuid(item.id),
    name: text(item.name, 300),
    fullName: text(item.fullName, 500),
    clientKind,
    isLegalEntity,
    isBuyer: item.isBuyer === undefined ? true : bool(item.isBuyer),
    isSupplier: item.isSupplier === undefined ? false : bool(item.isSupplier),
    isOther: item.isOther === undefined ? false : bool(item.isOther),
    inactive: bool(item.inactive),
    contactName: text(item.contactName, 200),
    phone: text(item.phone, 100),
    phoneNote: item.phoneNote === undefined ? "" : text(item.phoneNote, 200),
    inn: text(item.inn, 32),
    kpp: text(item.kpp, 32),
    opfId: item.opfId === undefined ? "" : optionalUuid(item.opfId),
    opf: item.opf === undefined ? "" : text(item.opf, 50),
    orgName: item.orgName === undefined ? "" : text(item.orgName, 300),
    priorityOrganizationId: item.priorityOrganizationId === undefined ? "" : optionalUuid(item.priorityOrganizationId),
    priorityOrganizationName: item.priorityOrganizationName === undefined ? "" : text(item.priorityOrganizationName, 200),
    plate: text(item.plate, 50),
    vin: text(item.vin, 100),
    vehicleBrandId: item.vehicleBrandId === undefined ? "" : optionalUuid(item.vehicleBrandId),
    vehicleBrand: text(item.vehicleBrand, 150),
    vehicleModelId: item.vehicleModelId === undefined ? "" : optionalUuid(item.vehicleModelId),
    vehicleModel: text(item.vehicleModel, 200),
    vehicleYear: optionalYear(item.vehicleYear),
    comment: text(item.comment, 1000),
    responsibleName: item.responsibleName === undefined ? "" : text(item.responsibleName, 200),
    createdDate: item.createdDate === undefined ? null : optionalIsoDateTime(item.createdDate),
    debtAmount: item.debtAmount === undefined ? 0 : num(item.debtAmount),
    salesAmount: item.salesAmount === undefined ? 0 : num(item.salesAmount),
    lastSaleDate: item.lastSaleDate === undefined ? null : optionalIsoDateTime(item.lastSaleDate),
    lastEventDate: item.lastEventDate === undefined ? null : optionalIsoDateTime(item.lastEventDate),
    contacts,
  };
}

function parseContractItem(value: unknown): CustomerContractItem {
  const item = objectFields(value, [
    "id", "name", "isMain", "inactive", "signed", "createdDate", "organizationId", "organizationName",
    "debtAmount", "contractKind", "status", "plate", "vin",
    "vehicleBrandId", "vehicleBrand", "vehicleModelId", "vehicleModel", "vehicleYear",
    "comment", "documentsCount", "lastDocumentDate",
  ]);
  const inactive = bool(item.inactive);
  return {
    id: parseUuid(item.id),
    name: text(item.name, 300),
    isMain: bool(item.isMain),
    inactive,
    signed: item.signed === undefined ? false : bool(item.signed),
    createdDate: item.createdDate === undefined ? null : optionalIsoDateTime(item.createdDate),
    organizationId: item.organizationId === undefined ? "" : optionalUuid(item.organizationId),
    organizationName: item.organizationName === undefined ? "" : text(item.organizationName, 200),
    debtAmount: item.debtAmount === undefined ? 0 : num(item.debtAmount),
    contractKind: item.contractKind === undefined ? "С покупателем" : text(item.contractKind, 100),
    status: item.status === undefined ? (inactive ? "Недействителен" : "Бессрочный") : text(item.status, 100),
    plate: text(item.plate, 50),
    vin: text(item.vin, 100),
    vehicleBrandId: item.vehicleBrandId === undefined ? "" : optionalUuid(item.vehicleBrandId),
    vehicleBrand: text(item.vehicleBrand, 150),
    vehicleModelId: item.vehicleModelId === undefined ? "" : optionalUuid(item.vehicleModelId),
    vehicleModel: text(item.vehicleModel, 200),
    vehicleYear: optionalYear(item.vehicleYear),
    comment: text(item.comment, 500),
    documentsCount: nonNegInt(item.documentsCount),
    lastDocumentDate: optionalIsoDateTime(item.lastDocumentDate),
  };
}

function parseShortCustomer(value: unknown): CustomerShortInfo {
  const item = objectFields(value, ["id", "name", "isLegalEntity", "inactive", "contactName", "phone", "plate", "vin"]);
  return {
    id: parseUuid(item.id),
    name: text(item.name, 300),
    isLegalEntity: bool(item.isLegalEntity),
    inactive: bool(item.inactive),
    contactName: text(item.contactName, 200),
    phone: text(item.phone, 100),
    plate: text(item.plate, 50),
    vin: text(item.vin, 100),
  };
}

function parseShortContract(value: unknown): ContractShortInfo {
  const item = objectFields(value, ["id", "name", "plate", "vin", "vehicleYear"]);
  return {
    id: parseUuid(item.id),
    name: text(item.name, 300),
    plate: text(item.plate, 50),
    vin: text(item.vin, 100),
    vehicleYear: optionalYear(item.vehicleYear),
  };
}

function parseHistoryGood(value: unknown): CustomerHistoryGoodRow {
  const item = objectFields(value, [
    "date", "name", "article", "productId", "isTemporary", "quantity", "unitPrice", "total",
    "documentId", "documentType", "documentNumber", "documentStatus", "mileage",
    "contractId", "contractName", "lineNumber",
  ]);
  return {
    date: isoDateTime(item.date),
    name: text(item.name, 500),
    article: text(item.article, 100),
    productId: optionalUuid(item.productId),
    isTemporary: bool(item.isTemporary),
    quantity: num(item.quantity),
    unitPrice: num(item.unitPrice),
    total: num(item.total),
    documentId: parseUuid(item.documentId),
    documentType: docType(item.documentType),
    documentNumber: text(item.documentNumber, 64),
    documentStatus: text(item.documentStatus, 150),
    mileage: num(item.mileage),
    contractId: optionalUuid(item.contractId),
    contractName: text(item.contractName, 300),
    lineNumber: nonNegInt(item.lineNumber),
  };
}

function parseHistoryWork(value: unknown): CustomerHistoryWorkRow {
  const item = objectFields(value, [
    "date", "name", "performer", "quantity", "unitPrice", "total",
    "documentId", "documentType", "documentNumber", "documentStatus", "mileage",
    "contractId", "contractName", "lineNumber",
  ]);
  return {
    date: isoDateTime(item.date),
    name: text(item.name, 500),
    performer: text(item.performer, 200),
    quantity: num(item.quantity),
    unitPrice: num(item.unitPrice),
    total: num(item.total),
    documentId: parseUuid(item.documentId),
    documentType: docType(item.documentType),
    documentNumber: text(item.documentNumber, 64),
    documentStatus: text(item.documentStatus, 150),
    mileage: num(item.mileage),
    contractId: optionalUuid(item.contractId),
    contractName: text(item.contractName, 300),
    lineNumber: nonNegInt(item.lineNumber),
  };
}

function parseGoodsPerformersList(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 200) invalid();
  const list: string[] = [];
  for (const entry of value) {
    const fio = text(entry, 256);
    if (fio && !list.includes(fio)) list.push(fio);
  }
  return list.length > 0 ? list : undefined;
}

function parseArchiveOrderItem(value: unknown): ArchiveOrderItem {
  const item = objectFields(value, [
    "documentId", "documentType", "number", "date", "status", "cancelled", "unposted",
    "isLegalEntity", "customerId", "customerName", "contractId", "contractName", "vehicleName",
    "responsibleFio", "goodsPerformers", "contactName", "contactPhone", "mileage", "total", "paidAmount",
    "amountDue", "paymentStatus", "goodsCount", "worksCount",
  ]);
  if (item.documentType !== "workOrder" && item.documentType !== "order") invalid();
  const goodsPerformers = parseGoodsPerformersList(item.goodsPerformers);
  return {
    documentId: parseUuid(item.documentId),
    documentType: item.documentType,
    number: text(item.number, 64),
    date: isoDateTime(item.date),
    status: text(item.status, 150),
    cancelled: bool(item.cancelled),
    unposted: bool(item.unposted),
    isLegalEntity: bool(item.isLegalEntity),
    customerId: optionalUuid(item.customerId),
    customerName: text(item.customerName, 300),
    contractId: optionalUuid(item.contractId),
    contractName: text(item.contractName, 300),
    vehicleName: text(item.vehicleName, 300),
    responsibleFio: text(item.responsibleFio, 200),
    ...(goodsPerformers ? { goodsPerformers } : {}),
    contactName: text(item.contactName, 200),
    contactPhone: text(item.contactPhone, 100),
    mileage: num(item.mileage),
    total: num(item.total),
    paidAmount: num(item.paidAmount),
    amountDue: num(item.amountDue),
    paymentStatus: paymentStatus(item.paymentStatus),
    goodsCount: nonNegInt(item.goodsCount),
    worksCount: nonNegInt(item.worksCount),
  };
}

function parseDocumentGood(value: unknown): CustomerDocumentGoodRow {
  const item = objectFields(value, [
    "lineNumber", "name", "article", "productId", "isTemporary", "quantity", "price",
    "unitPrice", "discountPercent", "discountAmount", "total", "seller", "addedAt",
  ]);
  const addedAt = item.addedAt === undefined ? undefined : isoDateTime(item.addedAt);
  return {
    lineNumber: nonNegInt(item.lineNumber),
    name: text(item.name, 500),
    article: text(item.article, 100),
    productId: optionalUuid(item.productId),
    isTemporary: bool(item.isTemporary),
    quantity: num(item.quantity),
    price: num(item.price),
    unitPrice: num(item.unitPrice),
    discountPercent: num(item.discountPercent),
    discountAmount: num(item.discountAmount),
    total: num(item.total),
    seller: text(item.seller, 200),
    ...(addedAt ? { addedAt } : {}),
  };
}

function parseDocumentWork(value: unknown): CustomerDocumentWorkRow {
  const item = objectFields(value, [
    "lineNumber", "name", "performer", "quantity", "multiplier", "price", "total", "seller", "addedAt",
  ]);
  const addedAt = item.addedAt === undefined ? undefined : isoDateTime(item.addedAt);
  return {
    lineNumber: nonNegInt(item.lineNumber),
    name: text(item.name, 500),
    performer: text(item.performer, 200),
    quantity: num(item.quantity),
    multiplier: num(item.multiplier),
    price: num(item.price),
    total: num(item.total),
    seller: text(item.seller, 200),
    ...(addedAt ? { addedAt } : {}),
  };
}

function parseDocumentDetails(value: unknown): CustomerDocumentDetails {
  const item = objectFields(value, [
    "documentId", "documentType", "number", "date", "status", "cancelled", "unposted",
    "isLegalEntity", "customerId", "customerName", "contractId", "contractName",
    "mileage", "vin", "keySlot", "cashPayment", "responsibleFio", "goodsPerformers", "contactName", "contactPhone",
    "comment", "goods", "works", "goodsTotal", "worksTotal", "total", "paidAmount", "amountDue", "paymentStatus",
  ]);
  if (!Array.isArray(item.goods) || !Array.isArray(item.works)) invalid();
  const goodsPerformers = parseGoodsPerformersList(item.goodsPerformers);
  return {
    documentId: parseUuid(item.documentId),
    documentType: docType(item.documentType),
    number: text(item.number, 64),
    date: isoDateTime(item.date),
    status: text(item.status, 150),
    cancelled: bool(item.cancelled),
    unposted: bool(item.unposted),
    isLegalEntity: bool(item.isLegalEntity),
    customerId: optionalUuid(item.customerId),
    customerName: text(item.customerName, 300),
    contractId: optionalUuid(item.contractId),
    contractName: text(item.contractName, 300),
    mileage: num(item.mileage),
    vin: text(item.vin, 100),
    keySlot: num(item.keySlot),
    cashPayment: bool(item.cashPayment),
    responsibleFio: text(item.responsibleFio, 200),
    ...(goodsPerformers ? { goodsPerformers } : {}),
    contactName: text(item.contactName, 200),
    contactPhone: text(item.contactPhone, 100),
    comment: text(item.comment, 1000),
    goods: item.goods.map(parseDocumentGood),
    works: item.works.map(parseDocumentWork),
    goodsTotal: num(item.goodsTotal),
    worksTotal: num(item.worksTotal),
    total: num(item.total),
    paidAmount: num(item.paidAmount),
    amountDue: num(item.amountDue),
    paymentStatus: paymentStatus(item.paymentStatus),
  };
}

export function parseCustomersResult(value: unknown): CustomersResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const view = (value as Record<string, unknown>).view;
  if (view === "list") {
    const data = objectFields(value, ["view", "items", "hasMore", "offset", "limit", "totalCount"]);
    if (!Array.isArray(data.items) || data.items.length > 100) invalid();
    return {
      view: "list",
      items: data.items.map(parseListItem),
      hasMore: bool(data.hasMore),
      offset: nonNegInt(data.offset),
      limit: nonNegInt(data.limit, 100),
      ...(data.totalCount === undefined ? {} : { totalCount: nonNegInt(data.totalCount) }),
    };
  }
  if (view === "card") {
    const data = objectFields(value, ["view", "found", "customer", "contracts"]);
    const found = bool(data.found);
    if (!Array.isArray(data.contracts) || data.contracts.length > 5000) invalid();
    return {
      view: "card",
      found,
      customer: found ? parseCardInfo(data.customer) : null,
      contracts: found ? data.contracts.map(parseContractItem) : [],
    };
  }
  if (view === "history") {
    const data = objectFields(value, [
      "view", "found", "scope", "customer", "contract", "query", "usedSynonyms",
      "goods", "works", "goodsTotalCount", "worksTotalCount", "goodsTotalSum", "worksTotalSum",
      "goodsHasMore", "worksHasMore",
    ]);
    const found = bool(data.found);
    if (data.scope !== "customer" && data.scope !== "contract") invalid();
    if (!Array.isArray(data.goods) || data.goods.length > 500 || !Array.isArray(data.works) || data.works.length > 500) invalid();
    return {
      view: "history",
      found,
      scope: data.scope,
      customer: found ? parseShortCustomer(data.customer) : null,
      contract: found && data.contract != null ? parseShortContract(data.contract) : null,
      query: text(data.query, 100),
      usedSynonyms: bool(data.usedSynonyms),
      goods: found ? data.goods.map(parseHistoryGood) : [],
      works: found ? data.works.map(parseHistoryWork) : [],
      goodsTotalCount: nonNegInt(data.goodsTotalCount),
      worksTotalCount: nonNegInt(data.worksTotalCount),
      goodsTotalSum: num(data.goodsTotalSum),
      worksTotalSum: num(data.worksTotalSum),
      goodsHasMore: bool(data.goodsHasMore),
      worksHasMore: bool(data.worksHasMore),
    };
  }
  if (view === "archiveOrders") {
    const data = objectFields(value, ["view", "items", "hasMore", "offset", "limit", "totalCount"]);
    if (!Array.isArray(data.items) || data.items.length > 100) invalid();
    return {
      view: "archiveOrders",
      items: data.items.map(parseArchiveOrderItem),
      hasMore: bool(data.hasMore),
      offset: nonNegInt(data.offset),
      limit: nonNegInt(data.limit, 100),
      ...(data.totalCount === undefined ? {} : { totalCount: nonNegInt(data.totalCount) }),
    };
  }
  if (view === "document") {
    const data = objectFields(value, ["view", "found", "document"]);
    const found = bool(data.found);
    return {
      view: "document",
      found,
      document: found ? parseDocumentDetails(data.document) : null,
    };
  }
  if (view === "setDeletionMark") {
    const data = objectFields(value, ["view", "customerId", "deletionMark"]);
    return {
      view: "setDeletionMark",
      customerId: parseUuid(typeof data.customerId === "string" ? data.customerId : ""),
      deletionMark: bool(data.deletionMark),
    };
  }
  if (view === "setContractDeletionMark") {
    const data = objectFields(value, ["view", "contractId", "deletionMark"]);
    return {
      view: "setContractDeletionMark",
      contractId: parseUuid(typeof data.contractId === "string" ? data.contractId : ""),
      deletionMark: bool(data.deletionMark),
    };
  }
  if (view === "saveCustomer") {
    const data = objectFields(value, ["view", "found", "customer", "contracts"]);
    const found = bool(data.found);
    if (!Array.isArray(data.contracts) || data.contracts.length > 5000) invalid();
    return {
      view: "saveCustomer",
      found,
      customer: found ? parseCardInfo(data.customer) : null,
      contracts: found ? data.contracts.map(parseContractItem) : [],
    };
  }
  if (view === "saveContract") {
    const data = objectFields(value, ["view", "found", "customer", "contracts", "contractId"]);
    const found = bool(data.found);
    if (!Array.isArray(data.contracts) || data.contracts.length > 5000) invalid();
    return {
      view: "saveContract",
      found,
      customer: found ? parseCardInfo(data.customer) : null,
      contracts: found ? data.contracts.map(parseContractItem) : [],
      contractId: optionalUuid(data.contractId),
    };
  }
  if (view === "vehicleOptions") {
    const data = objectFields(value, ["view", "items"]);
    if (!Array.isArray(data.items) || data.items.length > 2000) invalid();
    return {
      view: "vehicleOptions",
      items: data.items.map((entry) => {
        const obj = objectFields(entry, ["id", "name", "synonyms"]);
        const synonyms = obj.synonyms === undefined ? undefined : text(obj.synonyms, 300);
        return { id: parseUuid(obj.id), name: text(obj.name, 200), ...(synonyms ? { synonyms } : {}) };
      }),
    };
  }
  if (view === "formOptions") {
    const data = objectFields(value, ["view", "opfOptions", "organizationOptions"]);
    if (!Array.isArray(data.opfOptions) || data.opfOptions.length > 200) invalid();
    if (!Array.isArray(data.organizationOptions) || data.organizationOptions.length > 200) invalid();
    const parseOpt = (entry: unknown) => {
      const obj = objectFields(entry, ["id", "name"]);
      return { id: parseUuid(obj.id), name: text(obj.name, 200) };
    };
    return {
      view: "formOptions",
      opfOptions: data.opfOptions.map(parseOpt),
      organizationOptions: data.organizationOptions.map(parseOpt),
    };
  }
  if (view === "vehiclePartsInit") {
    const data = objectFields(value, ["view", "brands", "priceTypes", "defaultPriceTypeId"]);
    if (!Array.isArray(data.brands) || data.brands.length > 2000) invalid();
    if (!Array.isArray(data.priceTypes) || data.priceTypes.length > 500) invalid();
    return {
      view: "vehiclePartsInit",
      brands: data.brands.map((entry) => {
        const obj = objectFields(entry, ["id", "name", "synonyms"]);
        return { id: parseUuid(obj.id), name: text(obj.name, 200), synonyms: text(obj.synonyms, 300) };
      }),
      priceTypes: data.priceTypes.map((entry) => {
        const obj = objectFields(entry, ["id", "name"]);
        return { id: parseUuid(obj.id), name: text(obj.name, 150) };
      }),
      defaultPriceTypeId: optionalUuid(data.defaultPriceTypeId),
    };
  }
  if (view === "vehiclePartsSales") {
    const data = objectFields(value, ["view", "brandId", "modelId", "priceTypeId", "priceTypeName", "hasMore", "items"]);
    if (!Array.isArray(data.items) || data.items.length > 200) invalid();
    return {
      view: "vehiclePartsSales",
      brandId: parseUuid(data.brandId),
      modelId: optionalUuid(data.modelId),
      priceTypeId: optionalUuid(data.priceTypeId),
      priceTypeName: text(data.priceTypeName, 150),
      hasMore: bool(data.hasMore),
      items: data.items.map((entry) => {
        const obj = objectFields(entry, [
          "date", "documentId", "documentNumber", "documentType", "documentStatus", "mileage",
          "customerId", "customerName", "isLegalEntity", "contractId", "contractName",
          "vehicleBrand", "vehicleModel", "plate", "vin",
          "productId", "name", "article", "quantity", "salePrice", "saleTotal", "currentPrice", "stock", "stockDetails",
        ]);
        const docType = obj.documentType === "workOrder" || obj.documentType === "order" ? obj.documentType : invalid();
        const rawStock = num(obj.stock);
        const rawDetails = obj.stockDetails && typeof obj.stockDetails === "object" && !Array.isArray(obj.stockDetails)
          ? (obj.stockDetails as { original?: unknown; replacements?: unknown })
          : null;
        const normalizedDetails = rawDetails
          ? {
            original: Math.max(0, typeof rawDetails.original === "number" && Number.isFinite(rawDetails.original) ? rawDetails.original : 0),
            replacements: Array.isArray(rawDetails.replacements) ? rawDetails.replacements : [],
          }
          : { original: Math.max(0, rawStock), replacements: [] };
        const replSum = normalizedDetails.replacements.reduce((acc: number, r: unknown) => {
          const q = r && typeof r === "object" && !Array.isArray(r) ? Number((r as Record<string, unknown>).quantity) : 0;
          return acc + (Number.isFinite(q) && q > 0 ? q : 0);
        }, 0);
        const stockTotal = normalizedDetails.original + replSum;
        const currentPrice = obj.currentPrice === null || obj.currentPrice === undefined ? null : num(obj.currentPrice);
        return {
          date: text(obj.date, 40),
          documentId: parseUuid(obj.documentId),
          documentNumber: text(obj.documentNumber, 50),
          documentType: docType,
          documentStatus: text(obj.documentStatus, 100),
          mileage: num(obj.mileage),
          customerId: optionalUuid(obj.customerId),
          customerName: text(obj.customerName, 300),
          isLegalEntity: bool(obj.isLegalEntity),
          contractId: optionalUuid(obj.contractId),
          contractName: text(obj.contractName, 300),
          vehicleBrand: text(obj.vehicleBrand, 200),
          vehicleModel: text(obj.vehicleModel, 200),
          plate: text(obj.plate, 50),
          vin: text(obj.vin, 100),
          productId: optionalUuid(obj.productId),
          name: text(obj.name, 500),
          article: text(obj.article, 100),
          quantity: num(obj.quantity),
          salePrice: num(obj.salePrice),
          saleTotal: num(obj.saleTotal),
          currentPrice,
          stock: stockTotal,
          stockDetails: parseStockDetails(normalizedDetails, stockTotal, invalid),
        };
      }),
    };
  }
  invalid();
}

export function validateCustomersResponse(expected: CustomersRequest, actual: CustomersResult): void {
  if (expected.view !== actual.view) {
    throw new NomenclatureError(400, "invalid_customers", "Ответ 1С не соответствует виду запроса покупателей.");
  }
  if (expected.view === "card" && actual.view === "card" && actual.found && actual.customer?.id !== expected.customerId) {
    throw new NomenclatureError(400, "invalid_customers", "Карточка 1С не соответствует запрошенному покупателю.");
  }
  if (expected.view === "document" && actual.view === "document" && actual.found && actual.document?.documentId !== expected.documentId) {
    throw new NomenclatureError(400, "invalid_customers", "Документ 1С не соответствует запрошенному идентификатору.");
  }
}

export function customersHistoryForUser(result: CustomersHistoryResult, visibility?: RepairVisibility): CustomersHistoryResult {
  if (!visibility || (!visibility.hideArticle && !visibility.hideBrand)) return result;
  return {
    ...result,
    ...(visibility.hideArticle ? { hideArticles: true as const } : {}),
    goods: result.goods.map((row) => repairProductForUser(row, visibility)),
  };
}

export function vehiclePartsSalesForUser(
  result: VehiclePartsSalesResult,
  visibility?: RepairVisibility,
): VehiclePartsSalesResult {
  if (!visibility || (!visibility.hideArticle && !visibility.hideBrand)) return result;
  return {
    ...result,
    ...(visibility.hideArticle ? { hideArticles: true as const } : {}),
    items: result.items.map((row) => repairProductForUser(row, visibility)),
  };
}

export function customerDocumentForUser(
  result: CustomerDocumentResult,
  visibility?: RepairVisibility,
  goodsColumns?: RepairGoodsColumnSettings,
): CustomerDocumentResult {
  const hideArticle = visibility?.hideArticle === true;
  const hideBrand = visibility?.hideBrand === true;
  const hideDiscount = goodsColumns?.discount === false;
  const hideSeller = goodsColumns?.seller === false;
  if (!result.found || !result.document || (!hideArticle && !hideBrand && !hideDiscount && !hideSeller)) {
    return result;
  }
  return {
    ...result,
    ...(hideArticle ? { hideArticles: true as const } : {}),
    document: {
      ...result.document,
      goods: result.document.goods.map((row) => {
        const product = (hideArticle || hideBrand) ? repairProductForUser(row, visibility!) : { ...row };
        if (hideDiscount) {
          product.discountPercent = 0;
          product.discountAmount = 0;
        }
        if (hideSeller) {
          product.seller = "";
          delete product.addedAt;
        }
        return product;
      }),
    },
  };
}
