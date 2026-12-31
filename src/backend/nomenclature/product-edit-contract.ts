import { NomenclatureError, objectFields, parseBarcode, parseUuid } from "./contract.ts";
import { parseOilSpecsInput, parseOilSpecsResult, type OilSpecs } from "./oil-specs.ts";
import { parseStockDetails, type StockDetails } from "./stock-details.ts";
import type { ReplacementItem } from "./replacements-contract.ts";
import {
  parseBatteryDocumentContext,
  parseBatterySerialSlotsInput,
  type BatteryDocumentContext,
  type BatterySerialSlotInput,
} from "../batteries/batteries-contract.ts";

export const brandSearchMaxResults = 50;
export const categoriesMaxResults = 500;
export const categoryRulesMaxCount = 500;
export const searchSynonymsMaxGroups = 1000;
export const searchSynonymsMaxItemsPerGroup = 200;

export interface SearchSynonymGroup {
  id: string;
  name: string;
  synonyms: string[];
}

export interface SearchSynonymUpsertInput {
  id?: string;
  name: string;
  synonyms: string[];
}
export const bulkEditMaxItems = 50;
export const bulkRenameMaxItems = 100;
export const bulkOilSpecsMaxItems = 100;
export const bulkOemMaxProducts = 200;
export const bulkOemMaxBrands = 500;
export const bulkOemMaxEntriesPerProduct = 500;
export const bulkOemMaxTotalEntries = 10_000;
export const splitMaxItems = 20;
export const mergeMaxItems = 20;

export interface MergeContextItem {
  id: string;
  name: string;
  article: string;
  brand: string;
  brandId: string | null;
  category: string;
  unit: string;
  unitId: string | null;
  physicalStock: number;
  reservedStock: number;
  freeStock: number;
  hasZeroCostStock: boolean;
  barcodes: string[];
  oemCount: number;
  applicabilityCount: number;
  canBeMergedAsDuplicate: boolean;
  blockedReason?: string;
}

export interface SplitLocation {
  key: string;
  organizationId: string;
  organizationName: string;
  warehouseId: string;
  warehouseName: string;
  cellId: string | null;
  cellName: string;
  physicalStock: number;
  reservedStock: number;
  freeStock: number;
  costAmount: number;
  zeroCost: boolean;
  isOrderWarehouse: boolean;
}

export interface SplitProductMeta {
  id: string;
  name: string;
  baseName: string;
  article: string;
  brand: string;
  brandId: string | null;
  category: string;
  categoryId: string | null;
  unit: string;
  integerOnly: boolean;
  hasOemOrApplicability: boolean;
  canSplit: boolean;
  blockedReason?: string;
}

export interface SplitBarcodeCandidate {
  id: string;
  name: string;
  article: string;
  brand: string;
}

export type SplitItemInput =
  | {
    mode: "new";
    quantity: number;
    name: string;
    article: string;
    brandId: string | null;
    barcode: string;
    transferBarcodeFromSource: boolean;
    costPrice: number;
  }
  | {
    mode: "existing";
    targetId: string;
    quantity: number;
    costPrice?: number;
  };

export interface SplitResultItem {
  id: string;
  mode: "new" | "existing";
  name: string;
  article: string;
  brand: string;
  quantityMoved: number;
  barcode: string;
  barcodeGenerated: boolean;
  purchasePrice?: number | null;
  retailPrice?: number | null;
}

export interface SplitDuplicateConflict {
  itemIndex: number;
  existingProduct: SplitBarcodeCandidate;
}

export interface ReceiptProductMeta {
  id: string;
  name: string;
  article: string;
  brand: string;
  unit: string;
  integerOnly: boolean;
  isBattery?: boolean;
  canReceipt: boolean;
  blockedReason?: string;
}

export interface ReceiptWarehouseOption {
  id: string;
  name: string;
  isOrderWarehouse: boolean;
  requiresIncomingOrder: boolean;
}

export interface ReceiptPriceRow {
  typeId?: string;
  name: string;
  characteristic: string;
  unit: string;
  amount: number;
  currency: string;
  primary: boolean;
}

export interface ReceiptProductInput {
  productId: string;
  organizationId: string;
  warehouseId: string;
  quantity: number;
  price: number;
  updatePurchasePrice: boolean;
  comment: string;
  batterySerials?: BatterySerialSlotInput[];
}

export interface ReferenceOption {
  id: string;
  name: string;
}

export interface LabelTemplateOption {
  id: string;
  name: string;
  templateType?: string;
}

export interface LabelPrintGoodsItem {
  productId: string;
  unit: string;
  barcode: string;
  price: number | null;
  templateId: string;
  template: string;
}

export interface AssignedLabelBarcodeItem {
  productId: string;
  barcode: string;
}

export interface BrandOption extends ReferenceOption {
  synonyms?: string;
  normalizeName?: boolean;
}

export interface BrandDetails extends ReferenceOption {
  synonyms: string;
  normalizeName: boolean;
}

export interface CategoryRule {
  categoryId: string;
  categoryName: string;
  triggers: string;
  active: boolean;
}

export interface CategoryRuleInput {
  categoryId: string;
  triggers: string;
  active: boolean;
}

export type ProductEditRequest =
  | { action: "brands"; query: string }
  | { action: "getBrand"; brandId: string }
  | { action: "createBrand"; name: string; synonyms: string; normalizeName: boolean; actionId: string }
  | { action: "updateBrand"; brandId: string; name: string; synonyms: string; normalizeName: boolean; actionId: string }
  | { action: "categories" }
  | { action: "labelTemplates" }
  | { action: "labelPrintGoods"; productIds: string[] }
  | { action: "assignLabelBarcodes"; productIds: string[]; actionId: string }
  | { action: "categoryRules" }
  | { action: "saveCategoryRules"; rules: CategoryRuleInput[]; actionId: string }
  | { action: "resetCategoryRules"; actionId: string }
  | { action: "searchSynonyms" }
  | { action: "saveSearchSynonym"; id?: string; name: string; synonyms: string[]; actionId: string }
  | { action: "deleteSearchSynonym"; id: string; actionId: string }
  | { action: "syncSearchSynonyms"; upsert: SearchSynonymUpsertInput[]; deleteIds: string[]; actionId: string }
  | {
    action: "update";
    productId: string;
    name: string;
    article: string;
    brandId: string | null;
    categoryId: string | null;
    applyNameToReplacements: boolean;
    printName?: string;
    description?: string;
    noFractionalQuantity?: boolean;
    invalid?: boolean;
    normalizeServiceName?: boolean;
    oilSpecs?: OilSpecs;
    actionId: string;
  }
  | {
    action: "bulkUpdate";
    productIds: string[];
    brandId?: string;
    categoryId?: string;
    actionId: string;
  }
  | {
    action: "bulkRename";
    items: BulkRenameItemInput[];
    autoCategory: boolean;
    actionId: string;
  }
  | { action: "splitContext"; productId: string }
  | { action: "checkSplitBarcode"; sourceId: string; barcode: string }
  | {
    action: "splitProduct";
    productId: string;
    actionId: string;
    locationKey: string | null;
    expectedFreeStock: number;
    sourceBrandId?: string | null;
    linkInterchangeable: boolean;
    linkChain: boolean;
    copyOemAndApplicability: boolean;
    items: SplitItemInput[];
  }
  | { action: "mergeContext"; productIds: string[] }
  | {
    action: "mergeProducts";
    targetId: string;
    sourceIds: string[];
    actionId: string;
    transferBarcodes: boolean;
    transferOemAndApplicability: boolean;
    transferReplacements: boolean;
    markForDeletion: boolean;
    zeroCostPrices?: Record<string, number>;
  }
  | { action: "receiptContext"; productId: string }
  | {
    action: "receiptProduct";
    productId: string;
    actionId: string;
    organizationId: string;
    warehouseId: string;
    quantity: number;
    price: number;
    updatePurchasePrice: boolean;
    comment: string;
    batterySerials?: BatterySerialSlotInput[];
  }
  | {
    action: "setPurchasePrice";
    productId: string;
    actionId: string;
    price: number;
  }
  | { action: "writeOffContext"; productId: string }
  | {
    action: "writeOffProduct";
    productId: string;
    actionId: string;
    organizationId: string;
    warehouseId: string;
    cellId?: string | null;
    quantity: number;
    reasonId: string;
    supplierId?: string | null;
    comment: string;
    orderRemovals?: WriteOffOrderRemovalInput[];
    batterySerials?: BatterySerialSlotInput[];
  }
  | { action: "serviceExpenseContext"; productId: string }
  | {
    action: "serviceExpenseProduct";
    productId: string;
    actionId: string;
    organizationId: string;
    warehouseId: string;
    cellId?: string | null;
    quantity: number;
    expenseAccountId: string;
    directionId?: string | null;
    comment: string;
  }
  | { action: "lookupByPart"; article: string; brand: string; title: string }
  | {
    action: "createProduct";
    actionId: string;
    name: string;
    article: string;
    brandId: string | null;
    categoryId: string | null;
    barcode: string;
    generateBarcode: boolean;
    integerOnly: boolean;
    purchasePrice?: number;
    oilSpecs?: OilSpecs;
  }
  | {
    action: "bulkOilSpecsPreview";
    articles: string[];
    productIds?: string[];
  }
  | {
    action: "bulkOilSpecsApply";
    actionId: string;
    items: BulkOilSpecsApplyItemInput[];
  }
  | {
    action: "bulkOemPreview";
    productIds: string[];
    brands?: string[];
  }
  | {
    action: "bulkOemApply";
    actionId: string;
    brands: BulkOemBrandDecisionInput[];
    items: BulkOemApplyItemInput[];
  };

export interface BulkOemPreviewProduct {
  id: string;
  name: string;
  article: string;
  isGroup: boolean;
  deletionMark: boolean;
  invalid: boolean;
  existingOemCount: number;
}

export interface BulkOemCarBrand {
  id: string;
  name: string;
  synonyms: string;
}

export interface BulkOemBrandResolution {
  rawName: string;
  key: string;
  status: "found" | "not_found" | "ambiguous";
  brandId: string;
  brandName: string;
  candidates: ReferenceOption[];
}

export interface BulkOemBrandDecisionInput {
  rawName: string;
  mode: "existing" | "create" | "skip";
  brandId?: string;
  createName?: string;
  normalizeName?: boolean;
}

export interface BulkOemApplyEntryInput {
  oem: string;
  brandRawName: string;
}

export interface BulkOemApplyItemInput {
  productId: string;
  expectedArticle: string;
  entries: BulkOemApplyEntryInput[];
}

export interface BulkOemApplyDetail {
  productId: string;
  article: string;
  name: string;
  added: number;
  alreadyExists: number;
  skipped: number;
  error: string;
}

export interface BulkOilSpecsPreviewMatch {
  id: string;
  name: string;
  article: string;
  searchKey: string;
  brand: string;
  category: string;
  isOilCategory: boolean;
  oilSpecs: OilSpecs;
}

export interface BulkOilSpecsApplyItemInput {
  productId: string;
  oilSpecs: OilSpecs;
  onlyEmpty?: boolean;
}

export interface BulkOilSpecsApplyErrorItem {
  productId: string;
  name: string;
  error: string;
}

export interface WriteOffReasonOption {
  id: string;
  name: string;
  requiresSupplier: boolean;
}

export interface BulkRenameItemInput {
  productId: string;
  baseName: string;
  categoryId?: string;
}

export interface BulkRenameErrorItem {
  productId: string;
  name: string;
  error: string;
}

export interface WriteOffOrderItem {
  orderId: string;
  orderLabel: string;
  counterpartyName: string;
  supplierOrderLabel: string;
  hasSupplierOrder: boolean;
  orderQuantity: number;
}

export interface WriteOffOrderRemovalInput {
  orderId: string;
  quantity: number;
}

export interface WriteOffUpdatedOrder {
  orderId: string;
  orderLabel: string;
}

export interface WriteOffProductMeta {
  id: string;
  name: string;
  article: string;
  brand: string;
  unit: string;
  integerOnly: boolean;
  isBattery?: boolean;
  canWriteOff: boolean;
  blockedReason?: string;
}

export interface ServiceExpenseProductMeta {
  id: string;
  name: string;
  article: string;
  brand: string;
  unit: string;
  integerOnly: boolean;
  canTransfer: boolean;
  blockedReason?: string;
}

export interface LookupByPartCandidate {
  id: string;
  name: string;
  article: string;
  brand: string;
  brandMatch: boolean;
}

export interface CreateProductInput {
  name: string;
  article: string;
  brandId: string | null;
  categoryId: string | null;
  barcode: string;
  generateBarcode: boolean;
  integerOnly: boolean;
  purchasePrice?: number;
  oilSpecs?: OilSpecs;
}

export interface CreatedProductSummary {
  id: string;
  name: string;
  article: string;
  brand: string;
  brandId: string | null;
  category: string;
  categoryId: string | null;
  barcode: string;
  barcodeGenerated: boolean;
  integerOnly: boolean;
  purchasePrice?: number | null;
  retailPrice?: number | null;
}

export type ProductEditResult =
  | { action: "brands"; items: BrandOption[] }
  | { action: "getBrand"; brandId: string; ok: boolean; error?: string; brand?: BrandDetails }
  | { action: "createBrand"; ok: boolean; error?: string; brand?: BrandOption }
  | {
    action: "updateBrand";
    brandId: string;
    ok: boolean;
    error?: string;
    brand?: BrandDetails;
    previousName?: string;
    updatedProductsCount?: number;
  }
  | { action: "categories"; items: ReferenceOption[] }
  | { action: "labelTemplates"; items: LabelTemplateOption[] }
  | { action: "labelPrintGoods"; items: LabelPrintGoodsItem[] }
  | { action: "assignLabelBarcodes"; items: AssignedLabelBarcodeItem[] }
  | { action: "categoryRules"; rules: CategoryRule[] }
  | { action: "saveCategoryRules"; ok: boolean; error?: string; rules?: CategoryRule[] }
  | { action: "resetCategoryRules"; ok: boolean; error?: string; rules?: CategoryRule[]; missingCount?: number }
  | { action: "searchSynonyms"; items: SearchSynonymGroup[] }
  | { action: "saveSearchSynonym"; ok: boolean; error?: string; item?: SearchSynonymGroup }
  | { action: "deleteSearchSynonym"; ok: boolean; id?: string; error?: string }
  | {
    action: "syncSearchSynonyms";
    ok: boolean;
    error?: string;
    created?: number;
    updated?: number;
    deleted?: number;
    items?: SearchSynonymGroup[];
  }
  | {
    action: "update";
    productId: string;
    ok: boolean;
    error?: string;
    name?: string;
    article?: string;
    brand?: string;
    brandId?: string | null;
    category?: string;
    categoryId?: string | null;
    printName?: string;
    description?: string;
    noFractionalQuantity?: boolean;
    invalid?: boolean;
    normalizeServiceName?: boolean;
    isOilCategory?: boolean;
    oilSpecs?: OilSpecs;
    renamedReplacementsCount?: number;
    replacements?: ReplacementItem[];
    stock?: number;
    stockDetails?: StockDetails;
  }
  | {
    action: "bulkUpdate";
    ok: boolean;
    error?: string;
    updatedCount?: number;
  }
  | {
    action: "bulkRename";
    ok: boolean;
    error?: string;
    updatedCount?: number;
    categoryUpdatedCount?: number;
    unchangedCount?: number;
    failedCount?: number;
    errors?: BulkRenameErrorItem[];
  }
  | {
    action: "bulkOilSpecsPreview";
    ok: boolean;
    error?: string;
    matches?: BulkOilSpecsPreviewMatch[];
  }
  | {
    action: "bulkOilSpecsApply";
    ok: boolean;
    error?: string;
    updatedCount?: number;
    unchangedCount?: number;
    failedCount?: number;
    errors?: BulkOilSpecsApplyErrorItem[];
  }
  | {
    action: "bulkOemPreview";
    ok: boolean;
    error?: string;
    products?: BulkOemPreviewProduct[];
    carBrands?: BulkOemCarBrand[];
    brandResolutions?: BulkOemBrandResolution[];
  }
  | {
    action: "bulkOemApply";
    ok: boolean;
    error?: string;
    updatedProductsCount?: number;
    unchangedProductsCount?: number;
    failedCount?: number;
    addedOemCount?: number;
    alreadyExistsCount?: number;
    skippedByBrandCount?: number;
    createdBrandsCount?: number;
    createdBrands?: string[];
    details?: BulkOemApplyDetail[];
  }
  | {
    action: "splitContext";
    productId: string;
    ok: boolean;
    error?: string;
    product?: SplitProductMeta;
    barcodes?: string[];
    locations?: SplitLocation[];
  }
  | {
    action: "checkSplitBarcode";
    barcode: string;
    status: "free" | "source" | "existing" | "multiple";
    product?: SplitBarcodeCandidate;
    candidates?: SplitBarcodeCandidate[];
  }
  | {
    action: "splitProduct";
    productId: string;
    ok: boolean;
    error?: string;
    duplicateConflict?: SplitDuplicateConflict;
    resortingDocumentNumber?: string;
    priceDocumentNumber?: string;
    movedQuantity?: number;
    sourceRemainingStock?: number;
    sourceName?: string;
    sourceBrand?: string;
    sourceBrandId?: string | null;
    linkedCount?: number;
    createdOrUpdated?: SplitResultItem[];
    replacements?: ReplacementItem[];
    stock?: number;
    stockDetails?: StockDetails;
  }
  | {
    action: "mergeContext";
    ok: boolean;
    error?: string;
    items?: MergeContextItem[];
  }
  | {
    action: "mergeProducts";
    targetId: string;
    ok: boolean;
    error?: string;
    resortingDocumentNumbers?: string[];
    movedQuantity?: number;
    mergedCount?: number;
    transferredBarcodesCount?: number;
    transferredReplacementsCount?: number;
    targetName?: string;
    replacements?: ReplacementItem[];
    stock?: number;
    stockDetails?: StockDetails;
  }
  | {
    action: "receiptContext";
    productId: string;
    ok: boolean;
    error?: string;
    product?: ReceiptProductMeta;
    purchasePrice?: number | null;
    canUpdatePurchasePrice?: boolean;
    defaultOrganizationId?: string | null;
    defaultWarehouseId?: string | null;
    organizations?: ReferenceOption[];
    warehouses?: ReceiptWarehouseOption[];
  }
  | {
    action: "receiptProduct";
    productId: string;
    ok: boolean;
    error?: string;
    receiptDocumentNumber?: string;
    priceDocumentNumber?: string;
    quantity?: number;
    price?: number;
    amount?: number;
    organizationName?: string;
    warehouseName?: string;
    purchasePrice?: number | null;
    retailPrice?: number | null;
    prices?: ReceiptPriceRow[];
    replacements?: ReplacementItem[];
    stock?: number;
    stockDetails?: StockDetails;
  }
  | {
    action: "setPurchasePrice";
    productId: string;
    ok: boolean;
    error?: string;
    priceDocumentNumber?: string;
    purchasePrice?: number | null;
    retailPrice?: number | null;
    prices?: ReceiptPriceRow[];
  }
  | {
    action: "writeOffContext";
    productId: string;
    ok: boolean;
    error?: string;
    product?: WriteOffProductMeta;
    locations?: SplitLocation[];
    reasons?: WriteOffReasonOption[];
    defaultReasonId?: string | null;
    suppliers?: ReferenceOption[];
    orderItems?: WriteOffOrderItem[];
    batterySerials?: BatteryDocumentContext;
  }
  | {
    action: "writeOffProduct";
    productId: string;
    ok: boolean;
    error?: string;
    documentNumber?: string;
    quantity?: number;
    reasonName?: string;
    organizationName?: string;
    warehouseName?: string;
    updatedOrders?: WriteOffUpdatedOrder[];
    orderErrors?: string[];
    replacements?: ReplacementItem[];
    stock?: number;
    stockDetails?: StockDetails;
  }
  | {
    action: "serviceExpenseContext";
    productId: string;
    ok: boolean;
    error?: string;
    product?: ServiceExpenseProductMeta;
    locations?: SplitLocation[];
    expenseAccounts?: ReferenceOption[];
    defaultExpenseAccountId?: string | null;
    directions?: ReferenceOption[];
    defaultDirectionId?: string | null;
  }
  | {
    action: "serviceExpenseProduct";
    productId: string;
    ok: boolean;
    error?: string;
    documentNumber?: string;
    quantity?: number;
    expenseAccountName?: string;
    directionName?: string;
    organizationName?: string;
    warehouseName?: string;
    replacements?: ReplacementItem[];
    stock?: number;
    stockDetails?: StockDetails;
  }
  | {
    action: "lookupByPart";
    ok: boolean;
    items: LookupByPartCandidate[];
  }
  | {
    action: "createProduct";
    ok: boolean;
    error?: string;
    duplicateConflict?: { existingProduct: SplitBarcodeCandidate };
    product?: CreatedProductSummary;
    priceDocumentNumber?: string;
  };

const invalid = (message = "Некорректные данные редактирования товара."): never => {
  throw new NomenclatureError(400, "invalid_product_edit", message);
};

const text = (value: unknown, max: number, allowEmpty = true): string => {
  if (typeof value !== "string" || value.length > max || /[\u0000-\u001f\u007f-\u009f]/.test(value)) return invalid();
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) return invalid();
  return trimmed;
};

const nullableUuid = (value: unknown): string | null => {
  if (value === null || value === undefined || value === "") return null;
  return parseUuid(value);
};

const nonNegativeNumber = (value: unknown, max = 1e15): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) return invalid();
  return value;
};

export function parseBrandSearchRequest(params: URLSearchParams): Extract<ProductEditRequest, { action: "brands" }> {
  const allowed = ["q"];
  if ([...params.keys()].some((key) => !allowed.includes(key)) || params.getAll("q").length > 1) {
    throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
  }
  const raw = params.get("q") ?? "";
  if (raw.length > 100 || /[\u0000-\u001f\u007f-\u009f]/.test(raw)) {
    throw new NomenclatureError(400, "invalid_product_edit", "Поиск бренда должен содержать не более 100 символов без переносов строк.");
  }
  const query = raw.normalize("NFC").trim().replace(/\s+/g, " ");
  if (query.length > 100) {
    throw new NomenclatureError(400, "invalid_product_edit", "Поиск бренда должен содержать не более 100 символов.");
  }
  return { action: "brands", query };
}

export function parseCreateBrandInput(body: unknown): {
  name: string;
  synonyms: string;
  normalizeName: boolean;
} {
  const fields = objectFields(body, ["name", "synonyms", "normalizeName"]);
  if (typeof fields.name !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(fields.name)) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите наименование бренда длиной до 100 символов.");
  }
  const name = fields.name.trim();
  if (!name || name.length > 100) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите наименование бренда длиной до 100 символов.");
  }
  if (!/[0-9A-Za-zА-Яа-яЁё]/.test(name)) {
    throw new NomenclatureError(400, "invalid_product_edit", "Наименование бренда должно содержать хотя бы одну букву или цифру.");
  }
  let synonyms = "";
  if (fields.synonyms !== undefined && fields.synonyms !== null) {
    if (typeof fields.synonyms !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(fields.synonyms)) {
      throw new NomenclatureError(400, "invalid_product_edit", "Синонимы бренда должны содержать не более 500 символов без переносов строк.");
    }
    synonyms = fields.synonyms.trim();
    if (synonyms.length > 500) {
      throw new NomenclatureError(400, "invalid_product_edit", "Синонимы бренда должны содержать не более 500 символов.");
    }
  }
  const normalizeName = fields.normalizeName === undefined ? true : fields.normalizeName;
  if (typeof normalizeName !== "boolean") {
    throw new NomenclatureError(400, "invalid_product_edit", "Некорректный параметр нормализации наименования бренда.");
  }
  return { name, synonyms, normalizeName };
}

export function parseUpdateBrandInput(brandId: string, body: unknown): {
  brandId: string;
  name: string;
  synonyms: string;
  normalizeName: boolean;
} {
  const normalizedId = parseUuid(brandId);
  const parsed = parseCreateBrandInput(body);
  return { brandId: normalizedId, ...parsed };
}

export function parseUpdateProductInput(productId: string, body: unknown): {
  productId: string;
  name: string;
  article: string;
  brandId: string | null;
  categoryId: string | null;
  applyNameToReplacements: boolean;
  printName?: string;
  description?: string;
  noFractionalQuantity?: boolean;
  invalid?: boolean;
  normalizeServiceName?: boolean;
  oilSpecs?: OilSpecs;
} {
  const normalizedId = parseUuid(productId);
  const fields = objectFields(body, [
    "name", "article", "brandId", "categoryId", "applyNameToReplacements",
    "printName", "description", "noFractionalQuantity", "invalid", "normalizeServiceName", "oilSpecs",
  ]);
  if (typeof fields.name !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(fields.name)) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите наименование товара длиной до 100 символов.");
  }
  const name = fields.name.trim();
  if (!name || name.length > 100) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите наименование товара длиной до 100 символов.");
  }
  let article = "";
  if (fields.article !== undefined && fields.article !== null) {
    if (typeof fields.article !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(fields.article)) {
      throw new NomenclatureError(400, "invalid_product_edit", "Артикул должен содержать не более 50 символов.");
    }
    article = fields.article.trim();
    if (article.length > 50) {
      throw new NomenclatureError(400, "invalid_product_edit", "Артикул должен содержать не более 50 символов.");
    }
  }
  const brandId = nullableUuid(fields.brandId);
  const categoryId = nullableUuid(fields.categoryId);
  const applyNameToReplacements = fields.applyNameToReplacements === undefined ? false : fields.applyNameToReplacements;
  if (typeof applyNameToReplacements !== "boolean") {
    throw new NomenclatureError(400, "invalid_product_edit", "Некорректный параметр переименования взаимозаменяемых товаров.");
  }
  let printName: string | undefined;
  if (fields.printName !== undefined) {
    if (typeof fields.printName !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(fields.printName) || fields.printName.trim().length > 1000) {
      throw new NomenclatureError(400, "invalid_product_edit", "Наименование для печати должно содержать не более 1000 символов.");
    }
    printName = fields.printName.trim();
  }
  let description: string | undefined;
  if (fields.description !== undefined) {
    if (typeof fields.description !== "string" || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(fields.description) || fields.description.trim().length > 4000) {
      throw new NomenclatureError(400, "invalid_product_edit", "Описание должно содержать не более 4000 символов.");
    }
    description = fields.description.trim();
  }
  let noFractionalQuantity: boolean | undefined;
  if (fields.noFractionalQuantity !== undefined) {
    if (typeof fields.noFractionalQuantity !== "boolean") {
      throw new NomenclatureError(400, "invalid_product_edit", "Некорректный флаг запрета дробного количества.");
    }
    noFractionalQuantity = fields.noFractionalQuantity;
  }
  let invalidFlag: boolean | undefined;
  if (fields.invalid !== undefined) {
    if (typeof fields.invalid !== "boolean") {
      throw new NomenclatureError(400, "invalid_product_edit", "Некорректный флаг недействительности номенклатуры.");
    }
    invalidFlag = fields.invalid;
  }
  let normalizeServiceName: boolean | undefined;
  if (fields.normalizeServiceName !== undefined) {
    if (typeof fields.normalizeServiceName !== "boolean") {
      throw new NomenclatureError(400, "invalid_product_edit", "Некорректный флаг нормализации наименования услуги.");
    }
    normalizeServiceName = fields.normalizeServiceName;
  }
  const oilSpecs = fields.oilSpecs === undefined ? undefined : parseOilSpecsInput(fields.oilSpecs);
  return {
    productId: normalizedId,
    name,
    article,
    brandId,
    categoryId,
    applyNameToReplacements,
    ...(printName === undefined ? {} : { printName }),
    ...(description === undefined ? {} : { description }),
    ...(noFractionalQuantity === undefined ? {} : { noFractionalQuantity }),
    ...(invalidFlag === undefined ? {} : { invalid: invalidFlag }),
    ...(normalizeServiceName === undefined ? {} : { normalizeServiceName }),
    ...(oilSpecs === undefined ? {} : { oilSpecs }),
  };
}

export function parseBulkEditProductsInput(body: unknown): {
  productIds: string[];
  brandId?: string;
  categoryId?: string;
} {
  const fields = objectFields(body, ["productIds", "brandId", "categoryId"]);
  if (!Array.isArray(fields.productIds)) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите список товаров для изменения.");
  }
  const seen = new Set<string>();
  const productIds: string[] = [];
  for (const item of fields.productIds) {
    const id = parseUuid(item);
    if (!seen.has(id)) {
      seen.add(id);
      productIds.push(id);
    }
  }
  if (productIds.length < 1) {
    throw new NomenclatureError(400, "invalid_product_edit", "Выберите хотя бы один товар.");
  }
  if (productIds.length > bulkEditMaxItems) {
    throw new NomenclatureError(400, "invalid_product_edit", `За один раз можно изменить не более ${bulkEditMaxItems} товаров.`);
  }
  const brandId = fields.brandId === undefined || fields.brandId === null || fields.brandId === ""
    ? undefined : parseUuid(fields.brandId);
  const categoryId = fields.categoryId === undefined || fields.categoryId === null || fields.categoryId === ""
    ? undefined : parseUuid(fields.categoryId);
  if (brandId === undefined && categoryId === undefined) {
    throw new NomenclatureError(400, "invalid_product_edit", "Выберите новый бренд или новую категорию.");
  }
  return {
    productIds,
    ...(brandId === undefined ? {} : { brandId }),
    ...(categoryId === undefined ? {} : { categoryId }),
  };
}

export function parseBulkRenameProductsInput(body: unknown): {
  items: BulkRenameItemInput[];
  autoCategory: boolean;
} {
  const fields = objectFields(body, ["items", "autoCategory"]);
  if (!Array.isArray(fields.items) || fields.items.length < 1 || fields.items.length > bulkRenameMaxItems) {
    throw new NomenclatureError(400, "invalid_product_edit", `Укажите от 1 до ${bulkRenameMaxItems} товаров для массового переименования.`);
  }
  const autoCategory = fields.autoCategory === undefined ? true : fields.autoCategory;
  if (typeof autoCategory !== "boolean") {
    throw new NomenclatureError(400, "invalid_product_edit", "Некорректный флаг автоматического подбора категории.");
  }
  const seen = new Set<string>();
  const items: BulkRenameItemInput[] = [];
  for (const entry of fields.items) {
    const row = objectFields(entry, ["productId", "baseName", "categoryId"]);
    const productId = parseUuid(row.productId);
    if (seen.has(productId)) continue;
    const baseName = text(row.baseName, 100, false).trim();
    if (!baseName) {
      throw new NomenclatureError(400, "invalid_product_edit", "Укажите новое наименование длиной от 1 до 100 символов для каждого товара.");
    }
    let categoryId: string | undefined;
    if (row.categoryId !== undefined && row.categoryId !== null) {
      if (typeof row.categoryId !== "string") {
        throw new NomenclatureError(400, "invalid_product_edit", "Некорректный идентификатор категории.");
      }
      const trimmedCategoryId = row.categoryId.trim();
      categoryId = trimmedCategoryId === "" ? "" : parseUuid(trimmedCategoryId);
    }
    seen.add(productId);
    items.push({
      productId,
      baseName,
      ...(categoryId === undefined ? {} : { categoryId }),
    });
  }
  if (items.length < 1) {
    throw new NomenclatureError(400, "invalid_product_edit", "Выберите хотя бы один товар для переименования.");
  }
  return { items, autoCategory };
}

export function parseSaveSearchSynonymInput(body: unknown): {
  id?: string;
  name: string;
  synonyms: string[];
} {
  const fields = objectFields(body, ["id", "name", "synonyms"]);
  let id: string | undefined;
  if (fields.id !== undefined && fields.id !== null && fields.id !== "") {
    id = parseUuid(fields.id);
  }
  const name = text(fields.name, 100, false).trim();
  if (!name) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите наименование группы синонимов длиной от 1 до 100 символов.");
  }
  const rawSynonyms = fields.synonyms === undefined ? [] : fields.synonyms;
  if (!Array.isArray(rawSynonyms) || rawSynonyms.length > searchSynonymsMaxItemsPerGroup) {
    throw new NomenclatureError(400, "invalid_product_edit", `Укажите не более ${searchSynonymsMaxItemsPerGroup} синонимов в группе.`);
  }
  const seen = new Set<string>();
  const synonyms: string[] = [];
  for (const entry of rawSynonyms) {
    if (typeof entry !== "string") {
      throw new NomenclatureError(400, "invalid_product_edit", "Каждый синоним должен быть строкой длиной до 150 символов.");
    }
    const clean = text(entry, 150, true).trim();
    if (!clean) continue;
    const key = clean.toLocaleLowerCase("ru-RU");
    if (seen.has(key)) continue;
    seen.add(key);
    synonyms.push(clean);
  }
  return {
    ...(id === undefined ? {} : { id }),
    name,
    synonyms,
  };
}

export function parseDeleteSearchSynonymInput(idParam: string): { id: string } {
  return { id: parseUuid(idParam) };
}

export function parseSyncSearchSynonymsInput(body: unknown): {
  upsert: SearchSynonymUpsertInput[];
  deleteIds: string[];
} {
  const fields = objectFields(body, ["upsert", "deleteIds"]);
  const rawUpsert = fields.upsert === undefined ? [] : fields.upsert;
  if (!Array.isArray(rawUpsert) || rawUpsert.length > searchSynonymsMaxGroups) {
    throw new NomenclatureError(400, "invalid_product_edit", `Укажите не более ${searchSynonymsMaxGroups} групп синонимов за одну синхронизацию.`);
  }
  const seenUpsertIds = new Set<string>();
  const upsert: SearchSynonymUpsertInput[] = [];
  for (const item of rawUpsert) {
    const parsed = parseSaveSearchSynonymInput(item);
    const nameKey = parsed.name.toLocaleLowerCase("ru-RU");
    const filteredSynonyms = parsed.synonyms.filter((s) => s.toLocaleLowerCase("ru-RU") !== nameKey);
    if (filteredSynonyms.length === 0) {
      throw new NomenclatureError(400, "invalid_product_edit", `У группы «${parsed.name}» должен быть хотя бы один синоним, отличный от основного слова.`);
    }
    if (parsed.id !== undefined) {
      if (seenUpsertIds.has(parsed.id)) {
        throw new NomenclatureError(400, "invalid_product_edit", `В списке синхронизации повторяется идентификатор группы: ${parsed.id}`);
      }
      seenUpsertIds.add(parsed.id);
    }
    upsert.push({
      ...(parsed.id === undefined ? {} : { id: parsed.id }),
      name: parsed.name,
      synonyms: filteredSynonyms,
    });
  }

  const rawDeleteIds = fields.deleteIds === undefined ? [] : fields.deleteIds;
  if (!Array.isArray(rawDeleteIds) || rawDeleteIds.length > searchSynonymsMaxGroups) {
    throw new NomenclatureError(400, "invalid_product_edit", `Укажите не более ${searchSynonymsMaxGroups} удаляемых групп синонимов.`);
  }
  const seenDeleteIds = new Set<string>();
  const deleteIds: string[] = [];
  for (const rawId of rawDeleteIds) {
    const id = parseUuid(rawId);
    if (seenUpsertIds.has(id)) {
      throw new NomenclatureError(400, "invalid_product_edit", "Одна и та же группа передана одновременно на изменение и на удаление.");
    }
    if (seenDeleteIds.has(id)) continue;
    seenDeleteIds.add(id);
    deleteIds.push(id);
  }

  return { upsert, deleteIds };
}

function parseSearchSynonymGroup(value: unknown): SearchSynonymGroup {
  const row = objectFields(value, ["id", "name", "synonyms"]);
  const id = parseUuid(row.id);
  const name = text(row.name, 100, false).trim();
  if (!Array.isArray(row.synonyms) || row.synonyms.length > searchSynonymsMaxItemsPerGroup) {
    return invalid();
  }
  const synonyms = row.synonyms.map((s) => text(s, 150, false).trim()).filter(Boolean);
  return { id, name, synonyms };
}

export function parseSaveCategoryRulesInput(body: unknown): { rules: CategoryRuleInput[] } {
  const fields = objectFields(body, ["rules"]);
  if (!Array.isArray(fields.rules) || fields.rules.length > categoryRulesMaxCount) {
    throw new NomenclatureError(400, "invalid_product_edit", `Укажите не более ${categoryRulesMaxCount} правил категорий.`);
  }
  const rules = fields.rules.map((item) => {
    const row = objectFields(item, ["categoryId", "triggers", "active"]);
    const categoryId = parseUuid(row.categoryId);
    if (typeof row.triggers !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(row.triggers)) {
      throw new NomenclatureError(400, "invalid_product_edit", "Триггеры правила должны содержать от 1 до 1000 символов без переносов строк.");
    }
    const triggers = row.triggers.trim();
    if (!triggers || triggers.length > 1000) {
      throw new NomenclatureError(400, "invalid_product_edit", "Триггеры правила должны содержать от 1 до 1000 символов.");
    }
    const active = row.active === undefined ? true : row.active;
    if (typeof active !== "boolean") {
      throw new NomenclatureError(400, "invalid_product_edit", "Некорректный признак активности правила.");
    }
    return { categoryId, triggers, active };
  });
  return { rules };
}

export function parseCheckSplitBarcodeRequest(params: URLSearchParams): Extract<ProductEditRequest, { action: "checkSplitBarcode" }> {
  const allowed = ["sourceId", "barcode"];
  if ([...params.keys()].some((key) => !allowed.includes(key))
    || allowed.some((key) => params.getAll(key).length !== 1)) {
    throw new NomenclatureError(400, "query", "Укажите исходный товар и штрихкод.");
  }
  return {
    action: "checkSplitBarcode",
    sourceId: parseUuid(params.get("sourceId")),
    barcode: parseBarcode(params.get("barcode")),
  };
}

function parseSplitLocationKey(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 120) {
    throw new NomenclatureError(400, "invalid_product_edit", "Некорректный ключ склада или ячейки.");
  }
  const parts = value.split("|");
  if (parts.length !== 3) {
    throw new NomenclatureError(400, "invalid_product_edit", "Некорректный ключ склада или ячейки.");
  }
  const orgId = parseUuid(parts[0]);
  const warehouseId = parseUuid(parts[1]);
  const cellId = parts[2] ? parseUuid(parts[2]) : "";
  return `${orgId}|${warehouseId}|${cellId}`;
}

export function parseSplitProductInput(productId: string, body: unknown): {
  productId: string;
  locationKey: string | null;
  expectedFreeStock: number;
  sourceBrandId?: string | null;
  linkInterchangeable: boolean;
  linkChain: boolean;
  copyOemAndApplicability: boolean;
  items: SplitItemInput[];
} {
  const normalizedId = parseUuid(productId);
  const fields = objectFields(body, [
    "locationKey", "expectedFreeStock", "sourceBrandId",
    "linkInterchangeable", "linkChain", "copyOemAndApplicability", "items",
  ]);
  const locationKey = parseSplitLocationKey(fields.locationKey);
  const expectedFreeStock = fields.expectedFreeStock === undefined ? 0 : fields.expectedFreeStock;
  if (typeof expectedFreeStock !== "number" || !Number.isFinite(expectedFreeStock) || expectedFreeStock < 0 || expectedFreeStock > 1e12) {
    throw new NomenclatureError(400, "invalid_product_edit", "Некорректный свободный остаток исходного товара.");
  }
  const sourceBrandId = fields.sourceBrandId === undefined ? undefined : nullableUuid(fields.sourceBrandId);
  const linkInterchangeable = fields.linkInterchangeable === undefined ? true : fields.linkInterchangeable;
  const linkChain = fields.linkChain === undefined ? true : fields.linkChain;
  const copyOemAndApplicability = fields.copyOemAndApplicability === undefined ? true : fields.copyOemAndApplicability;
  if (typeof linkInterchangeable !== "boolean" || typeof linkChain !== "boolean" || typeof copyOemAndApplicability !== "boolean") {
    throw new NomenclatureError(400, "invalid_product_edit", "Некорректные параметры разделения товара.");
  }
  if (!Array.isArray(fields.items) || fields.items.length < 1 || fields.items.length > splitMaxItems) {
    throw new NomenclatureError(400, "invalid_product_edit", `Укажите от 1 до ${splitMaxItems} отделяемых позиций.`);
  }
  const seenTargets = new Set<string>();
  const seenBarcodes = new Set<string>();
  let totalQuantity = 0;
  const items: SplitItemInput[] = fields.items.map((raw): SplitItemInput => {
    const row = objectFields(raw, [
      "mode", "quantity", "targetId", "name", "article", "brandId", "barcode", "transferBarcodeFromSource", "costPrice",
    ]);
    if (row.mode !== "new" && row.mode !== "existing") {
      throw new NomenclatureError(400, "invalid_product_edit", "Некорректный режим отделяемой позиции.");
    }
    if (typeof row.quantity !== "number" || !Number.isFinite(row.quantity) || row.quantity < 0 || row.quantity > 1e9) {
      throw new NomenclatureError(400, "invalid_product_edit", "Количество должно быть неотрицательным числом.");
    }
    const quantity = Math.round(row.quantity * 1000) / 1000;
    totalQuantity = Math.round((totalQuantity + quantity) * 1000) / 1000;
    let costPrice: number | undefined;
    if (row.costPrice !== undefined && row.costPrice !== null) {
      if (typeof row.costPrice !== "number" || !Number.isFinite(row.costPrice) || row.costPrice <= 0 || row.costPrice > 1e12) {
        throw new NomenclatureError(400, "invalid_product_edit", "Цена оприходования должна быть больше нуля.");
      }
      costPrice = Math.round(row.costPrice * 100) / 100;
    }
    if (row.mode === "existing") {
      if (row.name !== undefined || row.article !== undefined || row.brandId !== undefined
        || row.barcode !== undefined || row.transferBarcodeFromSource !== undefined) {
        throw new NomenclatureError(400, "invalid_product_edit", "Лишние поля для существующей карточки товара.");
      }
      const targetId = parseUuid(row.targetId);
      if (targetId === normalizedId) {
        throw new NomenclatureError(400, "invalid_product_edit", "Нельзя перенести остаток на саму исходную карточку.");
      }
      if (seenTargets.has(targetId)) {
        throw new NomenclatureError(400, "invalid_product_edit", "Одна и та же существующая карточка указана дважды.");
      }
      seenTargets.add(targetId);
      return {
        mode: "existing",
        targetId,
        quantity,
        ...(costPrice === undefined ? {} : { costPrice }),
      };
    }
    if (row.targetId !== undefined) {
      throw new NomenclatureError(400, "invalid_product_edit", "Лишнее поле targetId для новой карточки.");
    }
    if (typeof row.name !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(row.name)) {
      throw new NomenclatureError(400, "invalid_product_edit", "Укажите наименование новой карточки длиной до 100 символов.");
    }
    const name = row.name.trim();
    if (!name || name.length > 100) {
      throw new NomenclatureError(400, "invalid_product_edit", "Укажите наименование новой карточки длиной до 100 символов.");
    }
    let article = "";
    if (row.article !== undefined && row.article !== null) {
      if (typeof row.article !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(row.article)) {
        throw new NomenclatureError(400, "invalid_product_edit", "Артикул должен содержать не более 50 символов.");
      }
      article = row.article.trim();
      if (article.length > 50) {
        throw new NomenclatureError(400, "invalid_product_edit", "Артикул должен содержать не более 50 символов.");
      }
    }
    const brandId = nullableUuid(row.brandId);
    if (article && !brandId) {
      throw new NomenclatureError(400, "invalid_product_edit", "Для новой карточки с артикулом обязательно выберите бренд.");
    }
    let barcode = "";
    if (row.barcode !== undefined && row.barcode !== null && row.barcode !== "") {
      barcode = parseBarcode(row.barcode);
      if (seenBarcodes.has(barcode)) {
        throw new NomenclatureError(400, "invalid_product_edit", `Штрихкод «${barcode}» указан для нескольких новых карточек.`);
      }
      seenBarcodes.add(barcode);
    }
    const transferBarcodeFromSource = row.transferBarcodeFromSource === undefined ? false : row.transferBarcodeFromSource;
    if (typeof transferBarcodeFromSource !== "boolean") {
      throw new NomenclatureError(400, "invalid_product_edit", "Некорректный параметр переноса штрихкода.");
    }
    if (costPrice === undefined) {
      throw new NomenclatureError(400, "invalid_product_edit", "Укажите закупочную цену больше нуля для новой карточки товара.");
    }
    return {
      mode: "new",
      quantity,
      name,
      article,
      brandId,
      barcode,
      transferBarcodeFromSource: barcode ? transferBarcodeFromSource : false,
      costPrice,
    };
  });
  if (totalQuantity > 0 && !locationKey) {
    throw new NomenclatureError(400, "invalid_product_edit", "Выберите склад/ячейку для переноса остатков.");
  }
  if (totalQuantity > 0 && totalQuantity > expectedFreeStock) {
    throw new NomenclatureError(400, "invalid_product_edit", "Суммарное переносимое количество превышает свободный остаток.");
  }
  return {
    productId: normalizedId,
    locationKey,
    expectedFreeStock,
    ...(sourceBrandId === undefined ? {} : { sourceBrandId }),
    linkInterchangeable,
    linkChain,
    copyOemAndApplicability,
    items,
  };
}

export function parseCreateProductInput(body: unknown): CreateProductInput {
  const fields = objectFields(body, [
    "name", "article", "brandId", "categoryId", "barcode", "generateBarcode", "integerOnly", "purchasePrice", "oilSpecs",
  ]);
  if (typeof fields.name !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(fields.name)) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите наименование товара длиной до 200 символов.");
  }
  const name = fields.name.trim();
  if (!name || name.length > 200) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите наименование товара длиной до 200 символов.");
  }
  let article = "";
  if (fields.article !== undefined && fields.article !== null) {
    if (typeof fields.article !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(fields.article)) {
      throw new NomenclatureError(400, "invalid_product_edit", "Артикул должен содержать не более 100 символов.");
    }
    article = fields.article.trim();
    if (article.length > 100) {
      throw new NomenclatureError(400, "invalid_product_edit", "Артикул должен содержать не более 100 символов.");
    }
  }
  const brandId = nullableUuid(fields.brandId);
  const categoryId = nullableUuid(fields.categoryId);
  let barcode = "";
  if (fields.barcode !== undefined && fields.barcode !== null && fields.barcode !== "") {
    barcode = parseBarcode(fields.barcode);
  }
  const generateBarcode = fields.generateBarcode === undefined ? true : fields.generateBarcode;
  if (typeof generateBarcode !== "boolean") {
    throw new NomenclatureError(400, "invalid_product_edit", "Некорректный параметр генерации штрихкода.");
  }
  const integerOnly = fields.integerOnly === undefined ? false : fields.integerOnly;
  if (typeof integerOnly !== "boolean") {
    throw new NomenclatureError(400, "invalid_product_edit", "Некорректный параметр целого количества.");
  }
  let purchasePrice: number | undefined;
  if (fields.purchasePrice !== undefined && fields.purchasePrice !== null && fields.purchasePrice !== "") {
    if (typeof fields.purchasePrice !== "number" || !Number.isFinite(fields.purchasePrice) || fields.purchasePrice <= 0 || fields.purchasePrice > 1e9) {
      throw new NomenclatureError(400, "invalid_product_edit", "Закупочная цена должна быть больше нуля.");
    }
    purchasePrice = Math.round(fields.purchasePrice * 100) / 100;
  }
  const oilSpecs = fields.oilSpecs === undefined ? undefined : parseOilSpecsInput(fields.oilSpecs);
  return {
    name,
    article,
    brandId,
    categoryId,
    barcode,
    generateBarcode,
    integerOnly,
    ...(purchasePrice === undefined ? {} : { purchasePrice }),
    ...(oilSpecs === undefined ? {} : { oilSpecs }),
  };
}

export function parseMergeContextInput(body: unknown): { productIds: string[] } {
  const fields = objectFields(body, ["productIds"]);
  if (!Array.isArray(fields.productIds)) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите список карточек для объединения.");
  }
  const seen = new Set<string>();
  const productIds: string[] = [];
  for (const item of fields.productIds) {
    const id = parseUuid(item);
    if (!seen.has(id)) {
      seen.add(id);
      productIds.push(id);
    }
  }
  if (productIds.length < 1 || productIds.length > mergeMaxItems) {
    throw new NomenclatureError(400, "invalid_product_edit", `Укажите от 1 до ${mergeMaxItems} карточек для объединения.`);
  }
  return { productIds };
}

export function parseMergeProductsInput(body: unknown): {
  targetId: string;
  sourceIds: string[];
  transferBarcodes: boolean;
  transferOemAndApplicability: boolean;
  transferReplacements: boolean;
  markForDeletion: boolean;
  zeroCostPrices?: Record<string, number>;
} {
  const fields = objectFields(body, [
    "targetId", "sourceIds", "transferBarcodes", "transferOemAndApplicability",
    "transferReplacements", "markForDeletion", "zeroCostPrices",
  ]);
  const targetId = parseUuid(fields.targetId);
  if (!Array.isArray(fields.sourceIds)) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите объединяемые карточки.");
  }
  const seen = new Set<string>();
  const sourceIds: string[] = [];
  for (const item of fields.sourceIds) {
    const id = parseUuid(item);
    if (id === targetId) {
      throw new NomenclatureError(400, "invalid_product_edit", "Основная карточка не может быть среди объединяемых.");
    }
    if (!seen.has(id)) {
      seen.add(id);
      sourceIds.push(id);
    }
  }
  if (sourceIds.length < 1 || sourceIds.length > mergeMaxItems - 1) {
    throw new NomenclatureError(400, "invalid_product_edit", `Выберите от 1 до ${mergeMaxItems - 1} объединяемых карточек.`);
  }
  const transferBarcodes = fields.transferBarcodes === undefined ? true : fields.transferBarcodes;
  const transferOemAndApplicability = fields.transferOemAndApplicability === undefined ? true : fields.transferOemAndApplicability;
  const transferReplacements = fields.transferReplacements === undefined ? true : fields.transferReplacements;
  const markForDeletion = fields.markForDeletion === undefined ? false : fields.markForDeletion;
  if (typeof transferBarcodes !== "boolean" || typeof transferOemAndApplicability !== "boolean"
    || typeof transferReplacements !== "boolean" || typeof markForDeletion !== "boolean") {
    throw new NomenclatureError(400, "invalid_product_edit", "Некорректные параметры объединения карточек.");
  }
  let zeroCostPrices: Record<string, number> | undefined;
  if (fields.zeroCostPrices !== undefined && fields.zeroCostPrices !== null) {
    if (typeof fields.zeroCostPrices !== "object" || Array.isArray(fields.zeroCostPrices)) {
      throw new NomenclatureError(400, "invalid_product_edit", "Некорректные цены оприходования.");
    }
    const entries = Object.entries(fields.zeroCostPrices as Record<string, unknown>);
    if (entries.length > mergeMaxItems) {
      throw new NomenclatureError(400, "invalid_product_edit", "Слишком много цен оприходования.");
    }
    const map: Record<string, number> = {};
    for (const [key, rawPrice] of entries) {
      const id = parseUuid(key);
      if (!seen.has(id)) {
        throw new NomenclatureError(400, "invalid_product_edit", "Цена оприходования указана для карточки вне списка объединения.");
      }
      if (typeof rawPrice !== "number" || !Number.isFinite(rawPrice) || rawPrice <= 0 || rawPrice > 1e12) {
        throw new NomenclatureError(400, "invalid_product_edit", "Цена оприходования должна быть больше нуля.");
      }
      map[id] = Math.round(rawPrice * 100) / 100;
    }
    if (Object.keys(map).length > 0) zeroCostPrices = map;
  }
  return {
    targetId,
    sourceIds,
    transferBarcodes,
    transferOemAndApplicability,
    transferReplacements,
    markForDeletion,
    ...(zeroCostPrices === undefined ? {} : { zeroCostPrices }),
  };
}

function parseCategoryRuleList(value: unknown): CategoryRule[] {
  if (!Array.isArray(value) || value.length > categoryRulesMaxCount) return invalid();
  return value.map((item) => {
    const row = objectFields(item, ["categoryId", "categoryName", "triggers", "active"]);
    const categoryId = parseUuid(row.categoryId);
    const categoryName = text(row.categoryName, 150, false);
    const triggers = text(row.triggers, 1000, false);
    if (typeof row.active !== "boolean") return invalid();
    return { categoryId, categoryName, triggers, active: row.active };
  });
}

function parseBrandOption(value: unknown, requireDetails: true): BrandDetails;
function parseBrandOption(value: unknown, requireDetails: false): BrandOption;
function parseBrandOption(value: unknown, requireDetails: boolean): BrandOption | BrandDetails {
  const row = objectFields(value, ["id", "name", "synonyms", "normalizeName"]);
  const id = parseUuid(row.id);
  const name = text(row.name, 150, false);
  let synonyms: string | undefined;
  if (row.synonyms !== undefined) {
    synonyms = text(row.synonyms, 500, true);
  } else if (requireDetails) {
    return invalid();
  }
  let normalizeName: boolean | undefined;
  if (row.normalizeName !== undefined) {
    if (typeof row.normalizeName !== "boolean") return invalid();
    normalizeName = row.normalizeName;
  } else if (requireDetails) {
    return invalid();
  }
  if (requireDetails) {
    return { id, name, synonyms: synonyms!, normalizeName: normalizeName! };
  }
  return {
    id,
    name,
    ...(synonyms === undefined ? {} : { synonyms }),
    ...(normalizeName === undefined ? {} : { normalizeName }),
  };
}

function parseBrandList(value: unknown, limit: number): BrandOption[] {
  if (!Array.isArray(value) || value.length > limit) return invalid();
  const seen = new Set<string>();
  return value.map((item) => {
    const parsed = parseBrandOption(item, false);
    if (seen.has(parsed.id)) return invalid();
    seen.add(parsed.id);
    return parsed;
  });
}

function parseReferenceList(value: unknown, limit: number): ReferenceOption[] {
  if (!Array.isArray(value) || value.length > limit) return invalid();
  const seen = new Set<string>();
  return value.map((item) => {
    const row = objectFields(item, ["id", "name"]);
    const id = parseUuid(row.id);
    const name = text(row.name, 150, false);
    if (seen.has(id)) return invalid();
    seen.add(id);
    return { id, name };
  });
}

export function parseAssignLabelBarcodesInput(value: unknown): { productIds: string[] } {
  const fields = objectFields(value, ["productIds"]);
  if (!Array.isArray(fields.productIds) || fields.productIds.length === 0 || fields.productIds.length > 200) {
    throw new NomenclatureError(400, "invalid_assign_label_barcodes", "Укажите от 1 до 200 идентификаторов товаров.");
  }
  const seen = new Set<string>();
  const productIds: string[] = [];
  for (const rawId of fields.productIds) {
    const id = parseUuid(rawId);
    if (!seen.has(id)) {
      seen.add(id);
      productIds.push(id);
    }
  }
  return { productIds };
}

function parseAssignedLabelBarcodesList(value: unknown, limit: number): AssignedLabelBarcodeItem[] {
  if (!Array.isArray(value) || value.length > limit) return invalid();
  const seen = new Set<string>();
  return value.map((item) => {
    const row = objectFields(item, ["productId", "barcode"]);
    const productId = parseUuid(row.productId);
    if (seen.has(productId)) return invalid();
    seen.add(productId);
    const barcode = text(row.barcode, 200, false);
    return { productId, barcode };
  });
}

export function parseLabelPrintGoodsInput(value: unknown): { productIds: string[] } {
  const fields = objectFields(value, ["productIds"]);
  if (!Array.isArray(fields.productIds) || fields.productIds.length === 0 || fields.productIds.length > categoriesMaxResults) {
    throw new NomenclatureError(400, "invalid_label_print_goods", "Укажите от 1 до 500 идентификаторов товаров.");
  }
  const seen = new Set<string>();
  const productIds: string[] = [];
  for (const rawId of fields.productIds) {
    const id = parseUuid(rawId);
    if (!seen.has(id)) {
      seen.add(id);
      productIds.push(id);
    }
  }
  return { productIds };
}

function parseLabelPrintGoodsList(value: unknown, limit: number): LabelPrintGoodsItem[] {
  if (!Array.isArray(value) || value.length > limit) return invalid();
  const seen = new Set<string>();
  return value.map((item) => {
    const row = objectFields(item, ["productId", "unit", "barcode", "price", "templateId", "template"]);
    const productId = parseUuid(row.productId);
    if (seen.has(productId)) return invalid();
    seen.add(productId);
    const unit = row.unit === undefined || row.unit === null ? "" : text(row.unit, 50, true);
    const barcode = row.barcode === undefined || row.barcode === null ? "" : text(row.barcode, 200, true);
    let price: number | null = null;
    if (row.price !== undefined && row.price !== null) {
      if (typeof row.price !== "number" || !Number.isFinite(row.price) || row.price < 0 || row.price > 1e12) return invalid();
      price = Math.round(row.price * 100) / 100;
    }
    const templateId = row.templateId === undefined || row.templateId === null || row.templateId === ""
      ? ""
      : parseUuid(row.templateId);
    const template = row.template === undefined || row.template === null ? "" : text(row.template, 150, true);
    return { productId, unit, barcode, price, templateId, template };
  });
}

function parseLabelTemplateList(value: unknown, limit: number): LabelTemplateOption[] {
  if (!Array.isArray(value) || value.length > limit) return invalid();
  const seen = new Set<string>();
  return value.map((item) => {
    const row = objectFields(item, ["id", "name", "templateType"]);
    const id = parseUuid(row.id);
    const name = text(row.name, 150, false);
    const templateType = row.templateType === undefined || row.templateType === null
      ? ""
      : text(row.templateType, 60, true);
    if (seen.has(id)) return invalid();
    seen.add(id);
    return templateType ? { id, name, templateType } : { id, name };
  });
}

function parseReplacementRow(value: unknown): ReplacementItem {
  const row = objectFields(value, ["id", "name", "article", "brand", "automatic"]);
  const id = parseUuid(row.id);
  const name = text(row.name, 500, false);
  const article = text(row.article, 100, true);
  const brand = text(row.brand, 150, true);
  let automatic: boolean | undefined;
  if (row.automatic !== undefined) {
    if (typeof row.automatic !== "boolean") return invalid();
    automatic = row.automatic;
  }
  return { id, name, article, brand, ...(automatic === undefined ? {} : { automatic }) };
}

function parseSplitCandidate(value: unknown): SplitBarcodeCandidate {
  const row = objectFields(value, ["id", "name", "article", "brand"]);
  return {
    id: parseUuid(row.id),
    name: text(row.name, 500, false),
    article: text(row.article, 100, true),
    brand: text(row.brand, 150, true),
  };
}

function parseSplitLocation(value: unknown): SplitLocation {
  const row = objectFields(value, [
    "key", "organizationId", "organizationName", "warehouseId", "warehouseName",
    "cellId", "cellName", "physicalStock", "reservedStock", "freeStock",
    "costAmount", "zeroCost", "isOrderWarehouse",
  ]);
  const key = parseSplitLocationKey(row.key);
  if (!key) return invalid();
  if (typeof row.zeroCost !== "boolean" || typeof row.isOrderWarehouse !== "boolean") return invalid();
  return {
    key,
    organizationId: parseUuid(row.organizationId),
    organizationName: text(row.organizationName, 150, true),
    warehouseId: parseUuid(row.warehouseId),
    warehouseName: text(row.warehouseName, 150, true),
    cellId: nullableUuid(row.cellId),
    cellName: text(row.cellName, 150, true),
    physicalStock: nonNegativeNumber(row.physicalStock),
    reservedStock: nonNegativeNumber(row.reservedStock),
    freeStock: nonNegativeNumber(row.freeStock),
    costAmount: nonNegativeNumber(row.costAmount),
    zeroCost: row.zeroCost,
    isOrderWarehouse: row.isOrderWarehouse,
  };
}

function parseSplitProductMeta(value: unknown): SplitProductMeta {
  const row = objectFields(value, [
    "id", "name", "baseName", "article", "brand", "brandId",
    "category", "categoryId", "unit", "integerOnly", "hasOemOrApplicability",
    "canSplit", "blockedReason",
  ]);
  if (typeof row.integerOnly !== "boolean" || typeof row.hasOemOrApplicability !== "boolean"
    || typeof row.canSplit !== "boolean") {
    return invalid();
  }
  const blockedReason = row.blockedReason === undefined || row.blockedReason === null || row.blockedReason === ""
    ? undefined : text(row.blockedReason, 500, true);
  return {
    id: parseUuid(row.id),
    name: text(row.name, 500, false),
    baseName: text(row.baseName, 100, true),
    article: text(row.article, 100, true),
    brand: text(row.brand, 150, true),
    brandId: nullableUuid(row.brandId),
    category: text(row.category, 150, true),
    categoryId: nullableUuid(row.categoryId),
    unit: text(row.unit, 100, true),
    integerOnly: row.integerOnly,
    hasOemOrApplicability: row.hasOemOrApplicability,
    canSplit: row.canSplit,
    ...(blockedReason === undefined ? {} : { blockedReason }),
  };
}

function parseSplitResultItem(value: unknown): SplitResultItem {
  const row = objectFields(value, [
    "id", "mode", "name", "article", "brand", "quantityMoved", "barcode", "barcodeGenerated", "purchasePrice", "retailPrice",
  ]);
  if ((row.mode !== "new" && row.mode !== "existing") || typeof row.barcodeGenerated !== "boolean") {
    return invalid();
  }
  const optionalPrice = (raw: unknown): number | null | undefined => {
    if (raw === undefined) return undefined;
    if (raw === null) return null;
    return nonNegativeNumber(raw);
  };
  const purchasePrice = optionalPrice(row.purchasePrice);
  const retailPrice = optionalPrice(row.retailPrice);
  return {
    id: parseUuid(row.id),
    mode: row.mode,
    name: text(row.name, 500, false),
    article: text(row.article, 100, true),
    brand: text(row.brand, 150, true),
    quantityMoved: nonNegativeNumber(row.quantityMoved),
    barcode: text(row.barcode, 200, true),
    barcodeGenerated: row.barcodeGenerated,
    ...(purchasePrice === undefined ? {} : { purchasePrice }),
    ...(retailPrice === undefined ? {} : { retailPrice }),
  };
}

function parseMergeContextItem(value: unknown): MergeContextItem {
  const row = objectFields(value, [
    "id", "name", "article", "brand", "brandId", "category", "unit", "unitId",
    "physicalStock", "reservedStock", "freeStock", "hasZeroCostStock",
    "barcodes", "oemCount", "applicabilityCount", "canBeMergedAsDuplicate", "blockedReason",
  ]);
  if (typeof row.hasZeroCostStock !== "boolean" || typeof row.canBeMergedAsDuplicate !== "boolean") return invalid();
  if (!Array.isArray(row.barcodes) || row.barcodes.length > 50) return invalid();
  if (!Number.isSafeInteger(row.oemCount) || Number(row.oemCount) < 0 || Number(row.oemCount) > 100000) return invalid();
  if (!Number.isSafeInteger(row.applicabilityCount) || Number(row.applicabilityCount) < 0 || Number(row.applicabilityCount) > 100000) return invalid();
  const blockedReason = row.blockedReason === undefined || row.blockedReason === null || row.blockedReason === ""
    ? undefined : text(row.blockedReason, 500, true);
  return {
    id: parseUuid(row.id),
    name: text(row.name, 500, false),
    article: text(row.article, 100, true),
    brand: text(row.brand, 150, true),
    brandId: nullableUuid(row.brandId),
    category: text(row.category, 150, true),
    unit: text(row.unit, 100, true),
    unitId: nullableUuid(row.unitId),
    physicalStock: nonNegativeNumber(row.physicalStock),
    reservedStock: nonNegativeNumber(row.reservedStock),
    freeStock: nonNegativeNumber(row.freeStock),
    hasZeroCostStock: row.hasZeroCostStock,
    barcodes: row.barcodes.map((code) => text(code, 200, false)),
    oemCount: row.oemCount as number,
    applicabilityCount: row.applicabilityCount as number,
    canBeMergedAsDuplicate: row.canBeMergedAsDuplicate,
    ...(blockedReason === undefined ? {} : { blockedReason }),
  };
}

export function parseSetPurchasePriceInput(productIdParam: string, body: unknown): {
  productId: string;
  price: number;
} {
  const productId = parseUuid(productIdParam);
  const fields = objectFields(body, ["price"]);
  if (typeof fields.price !== "number" || !Number.isFinite(fields.price) || fields.price <= 0 || fields.price > 100_000_000) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите закупочную цену больше нуля.");
  }
  const price = Math.round(fields.price * 100) / 100;
  if (price <= 0) {
    throw new NomenclatureError(400, "invalid_product_edit", "Укажите закупочную цену больше нуля.");
  }
  return { productId, price };
}

export function parseReceiptProductInput(productIdParam: string, body: unknown): ReceiptProductInput {
  const productId = parseUuid(productIdParam);
  const fields = objectFields(body, [
    "organizationId", "warehouseId", "quantity", "price", "updatePurchasePrice", "comment", "batterySerials",
  ]);
  const organizationId = parseUuid(fields.organizationId);
  const warehouseId = parseUuid(fields.warehouseId);
  if (typeof fields.quantity !== "number" || !Number.isFinite(fields.quantity) || fields.quantity <= 0 || fields.quantity > 1e9) {
    return invalid("Укажите количество оприходования больше нуля.");
  }
  const quantity = Math.round(fields.quantity * 1000) / 1000;
  if (quantity <= 0) return invalid("Укажите количество оприходования больше нуля.");
  if (typeof fields.price !== "number" || !Number.isFinite(fields.price) || fields.price <= 0 || fields.price > 1e12) {
    return invalid("Укажите цену оприходования больше нуля.");
  }
  const price = Math.round(fields.price * 100) / 100;
  if (price <= 0) return invalid("Укажите цену оприходования больше нуля.");
  const updatePurchasePrice = fields.updatePurchasePrice === undefined ? false : fields.updatePurchasePrice;
  if (typeof updatePurchasePrice !== "boolean") return invalid();
  const comment = fields.comment === undefined || fields.comment === null ? "" : text(fields.comment, 300, true);
  const batterySerials = fields.batterySerials === undefined ? undefined : parseBatterySerialSlotsInput(fields.batterySerials);
  return {
    productId,
    organizationId,
    warehouseId,
    quantity,
    price,
    updatePurchasePrice,
    comment,
    ...(batterySerials ? { batterySerials } : {}),
  };
}

function parseReceiptProductMeta(value: unknown): ReceiptProductMeta {
  const row = objectFields(value, [
    "id", "name", "article", "brand", "unit", "integerOnly", "isBattery", "canReceipt", "blockedReason",
  ]);
  if (typeof row.integerOnly !== "boolean" || typeof row.canReceipt !== "boolean") return invalid();
  if (row.isBattery !== undefined && typeof row.isBattery !== "boolean") return invalid();
  const blockedReason = row.blockedReason === undefined || row.blockedReason === null || row.blockedReason === ""
    ? undefined : text(row.blockedReason, 500, true);
  return {
    id: parseUuid(row.id),
    name: text(row.name, 500, false),
    article: text(row.article, 100, true),
    brand: text(row.brand, 150, true),
    unit: text(row.unit, 100, true),
    integerOnly: row.integerOnly,
    ...(row.isBattery === undefined ? {} : { isBattery: row.isBattery }),
    canReceipt: row.canReceipt,
    ...(blockedReason === undefined ? {} : { blockedReason }),
  };
}

function parseReceiptWarehouseOption(value: unknown): ReceiptWarehouseOption {
  const row = objectFields(value, ["id", "name", "isOrderWarehouse", "requiresIncomingOrder"]);
  if (typeof row.isOrderWarehouse !== "boolean" || typeof row.requiresIncomingOrder !== "boolean") return invalid();
  return {
    id: parseUuid(row.id),
    name: text(row.name, 150, false),
    isOrderWarehouse: row.isOrderWarehouse,
    requiresIncomingOrder: row.requiresIncomingOrder,
  };
}

function parseReceiptPriceRow(value: unknown): ReceiptPriceRow {
  const row = objectFields(value, ["typeId", "name", "characteristic", "unit", "amount", "currency", "primary"]);
  const currency = text(row.currency, 3, false);
  if (!/^[A-Z]{3}$/.test(currency) || typeof row.primary !== "boolean") return invalid();
  return {
    ...(row.typeId === undefined ? {} : { typeId: parseUuid(row.typeId) }),
    name: text(row.name, 150, false),
    characteristic: text(row.characteristic, 150, true),
    unit: text(row.unit, 100, true),
    amount: nonNegativeNumber(row.amount, 1e12),
    currency,
    primary: row.primary,
  };
}

export function parseWriteOffProductInput(productIdParam: string, body: unknown): {
  productId: string;
  organizationId: string;
  warehouseId: string;
  cellId: string | null;
  quantity: number;
  reasonId: string;
  supplierId: string | null;
  comment: string;
  orderRemovals: WriteOffOrderRemovalInput[];
  batterySerials?: BatterySerialSlotInput[];
} {
  const productId = parseUuid(productIdParam);
  const fields = objectFields(body, ["organizationId", "warehouseId", "cellId", "quantity", "reasonId", "supplierId", "comment", "orderRemovals", "batterySerials"]);
  const organizationId = parseUuid(fields.organizationId);
  const warehouseId = parseUuid(fields.warehouseId);
  const cellId = fields.cellId === undefined || fields.cellId === null || fields.cellId === "" ? null : parseUuid(fields.cellId);
  const reasonId = parseUuid(fields.reasonId);
  const supplierId = fields.supplierId === undefined || fields.supplierId === null || fields.supplierId === "" ? null : parseUuid(fields.supplierId);
  if (typeof fields.quantity !== "number" || !Number.isFinite(fields.quantity) || fields.quantity <= 0 || fields.quantity > 1_000_000_000) {
    throw new NomenclatureError(400, "invalid_write_off", "Укажите количество списания больше нуля.");
  }
  const quantity = Math.round(fields.quantity * 1000) / 1000;
  if (quantity <= 0) throw new NomenclatureError(400, "invalid_write_off", "Укажите количество списания больше нуля.");
  const comment = fields.comment === undefined || fields.comment === null ? "" : text(fields.comment, 300, true);
  const orderRemovals: WriteOffOrderRemovalInput[] = [];
  if (fields.orderRemovals !== undefined && fields.orderRemovals !== null) {
    if (!Array.isArray(fields.orderRemovals) || fields.orderRemovals.length > 200) {
      throw new NomenclatureError(400, "invalid_write_off", "Некорректный список заказов для удаления товара.");
    }
    const seenOrders = new Set<string>();
    let totalRemoved = 0;
    for (const entry of fields.orderRemovals) {
      const row = objectFields(entry, ["orderId", "quantity"]);
      const orderId = parseUuid(row.orderId);
      if (seenOrders.has(orderId)) {
        throw new NomenclatureError(400, "invalid_write_off", "Один и тот же заказ указан дважды.");
      }
      if (typeof row.quantity !== "number" || !Number.isFinite(row.quantity) || row.quantity <= 0 || row.quantity > 1_000_000_000) {
        throw new NomenclatureError(400, "invalid_write_off", "Укажите количество к удалению из заказа больше нуля.");
      }
      const removeQty = Math.round(row.quantity * 1000) / 1000;
      if (removeQty <= 0) {
        throw new NomenclatureError(400, "invalid_write_off", "Укажите количество к удалению из заказа больше нуля.");
      }
      seenOrders.add(orderId);
      totalRemoved = Math.round((totalRemoved + removeQty) * 1000) / 1000;
      orderRemovals.push({ orderId, quantity: removeQty });
    }
    if (totalRemoved > quantity) {
      throw new NomenclatureError(400, "invalid_write_off", "Количество к удалению из заказов превышает количество списания.");
    }
  }
  const batterySerials = fields.batterySerials === undefined ? undefined : parseBatterySerialSlotsInput(fields.batterySerials);
  return { productId, organizationId, warehouseId, cellId, quantity, reasonId, supplierId, comment, orderRemovals, ...(batterySerials ? { batterySerials } : {}) };
}

export function parseServiceExpenseProductInput(productIdParam: string, body: unknown): {
  productId: string;
  organizationId: string;
  warehouseId: string;
  cellId: string | null;
  quantity: number;
  expenseAccountId: string;
  directionId: string | null;
  comment: string;
} {
  const productId = parseUuid(productIdParam);
  const fields = objectFields(body, ["organizationId", "warehouseId", "cellId", "quantity", "expenseAccountId", "directionId", "comment"]);
  const organizationId = parseUuid(fields.organizationId);
  const warehouseId = parseUuid(fields.warehouseId);
  const cellId = fields.cellId === undefined || fields.cellId === null || fields.cellId === "" ? null : parseUuid(fields.cellId);
  const expenseAccountId = parseUuid(fields.expenseAccountId);
  const directionId = fields.directionId === undefined || fields.directionId === null || fields.directionId === "" ? null : parseUuid(fields.directionId);
  if (typeof fields.quantity !== "number" || !Number.isFinite(fields.quantity) || fields.quantity <= 0 || fields.quantity > 1_000_000_000) {
    throw new NomenclatureError(400, "invalid_service_expense", "Укажите количество больше нуля.");
  }
  const quantity = Math.round(fields.quantity * 1000) / 1000;
  if (quantity <= 0) throw new NomenclatureError(400, "invalid_service_expense", "Укажите количество больше нуля.");
  const comment = fields.comment === undefined || fields.comment === null ? "" : text(fields.comment, 300, true);
  return { productId, organizationId, warehouseId, cellId, quantity, expenseAccountId, directionId, comment };
}

export function parseLookupByPartRequest(params: URLSearchParams): { article: string; brand: string; title: string } {
  const allowed = ["article", "brand", "title"];
  if ([...params.keys()].some((key) => !allowed.includes(key)) || allowed.some((key) => params.getAll(key).length > 1)) {
    throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
  }
  const article = text(params.get("article") ?? "", 120, true);
  const brand = text(params.get("brand") ?? "", 120, true);
  const title = text(params.get("title") ?? "", 300, true);
  if (!article && title.length < 3) {
    throw new NomenclatureError(400, "invalid_lookup", "Укажите артикул или наименование для поиска карточки.");
  }
  return { article, brand, title };
}

export function parseBulkOilSpecsPreviewInput(value: unknown): { articles: string[]; productIds: string[] } {
  const fields = objectFields(value, ["articles", "productIds"]);
  const rawArticles = fields.articles === undefined ? [] : fields.articles;
  const rawProductIds = fields.productIds === undefined ? [] : fields.productIds;
  if (!Array.isArray(rawArticles) || rawArticles.length > bulkOilSpecsMaxItems) {
    throw new NomenclatureError(400, "invalid_bulk_oil_specs", `Укажите не более ${bulkOilSpecsMaxItems} артикулов за один раз.`);
  }
  if (!Array.isArray(rawProductIds) || rawProductIds.length > bulkOilSpecsMaxItems) {
    throw new NomenclatureError(400, "invalid_bulk_oil_specs", `Укажите не более ${bulkOilSpecsMaxItems} карточек за один раз.`);
  }
  const articles: string[] = [];
  const seenArticles = new Set<string>();
  for (const raw of rawArticles) {
    const clean = text(raw, 100, true);
    if (!clean) continue;
    const key = clean.toUpperCase();
    if (!seenArticles.has(key)) {
      seenArticles.add(key);
      articles.push(clean);
    }
  }
  const productIds: string[] = [];
  const seenIds = new Set<string>();
  for (const raw of rawProductIds) {
    const id = parseUuid(raw);
    if (!seenIds.has(id)) {
      seenIds.add(id);
      productIds.push(id);
    }
  }
  if (articles.length === 0 && productIds.length === 0) {
    throw new NomenclatureError(400, "invalid_bulk_oil_specs", "Укажите хотя бы один артикул или идентификатор товара.");
  }
  return { articles, productIds };
}

export function parseBulkOilSpecsApplyInput(value: unknown): { items: BulkOilSpecsApplyItemInput[] } {
  const fields = objectFields(value, ["items"]);
  if (!Array.isArray(fields.items) || fields.items.length === 0 || fields.items.length > bulkOilSpecsMaxItems) {
    throw new NomenclatureError(400, "invalid_bulk_oil_specs", `Укажите от 1 до ${bulkOilSpecsMaxItems} товаров для обновления допусков.`);
  }
  const seen = new Set<string>();
  const items: BulkOilSpecsApplyItemInput[] = [];
  for (const entry of fields.items) {
    const row = objectFields(entry, ["productId", "oilSpecs", "onlyEmpty"]);
    const productId = parseUuid(row.productId);
    if (seen.has(productId)) continue;
    seen.add(productId);
    const oilSpecs = parseOilSpecsInput(row.oilSpecs);
    if (!oilSpecs) {
      throw new NomenclatureError(400, "invalid_bulk_oil_specs", "Укажите объект допусков масла (oilSpecs) для каждой позиции.");
    }
    if (row.onlyEmpty !== undefined && typeof row.onlyEmpty !== "boolean") {
      throw new NomenclatureError(400, "invalid_bulk_oil_specs", "Некорректный флаг onlyEmpty.");
    }
    items.push({
      productId,
      oilSpecs,
      ...(row.onlyEmpty ? { onlyEmpty: true } : {}),
    });
  }
  if (items.length === 0) {
    throw new NomenclatureError(400, "invalid_bulk_oil_specs", "Список позиций для обновления пуст.");
  }
  return { items };
}

export function parseBulkOemPreviewInput(value: unknown): { productIds: string[]; brands: string[] } {
  const fields = objectFields(value, ["productIds", "brands"]);
  if (!Array.isArray(fields.productIds) || fields.productIds.length === 0 || fields.productIds.length > bulkOemMaxProducts) {
    throw new NomenclatureError(400, "invalid_bulk_oem", `Укажите от 1 до ${bulkOemMaxProducts} позиций номенклатуры.`);
  }
  const productIds: string[] = [];
  const seenIds = new Set<string>();
  for (const raw of fields.productIds) {
    const id = parseUuid(raw);
    if (!seenIds.has(id)) {
      seenIds.add(id);
      productIds.push(id);
    }
  }
  const brands: string[] = [];
  if (fields.brands !== undefined) {
    if (!Array.isArray(fields.brands) || fields.brands.length > bulkOemMaxBrands) {
      throw new NomenclatureError(400, "invalid_bulk_oem", `Слишком много марок в одном запросе (максимум ${bulkOemMaxBrands}).`);
    }
    const seenBrands = new Set<string>();
    for (const raw of fields.brands) {
      const clean = text(raw, 100, true);
      if (!clean) continue;
      const key = clean.toLocaleLowerCase("ru-RU");
      if (!seenBrands.has(key)) {
        seenBrands.add(key);
        brands.push(clean);
      }
    }
  }
  return { productIds, brands };
}

export function parseBulkOemApplyInput(value: unknown): {
  brands: BulkOemBrandDecisionInput[];
  items: BulkOemApplyItemInput[];
} {
  const fields = objectFields(value, ["brands", "items"]);
  if (!Array.isArray(fields.brands) || fields.brands.length > bulkOemMaxBrands) {
    throw new NomenclatureError(400, "invalid_bulk_oem", `Некорректный список решений по маркам (максимум ${bulkOemMaxBrands}).`);
  }
  if (!Array.isArray(fields.items) || fields.items.length === 0 || fields.items.length > bulkOemMaxProducts) {
    throw new NomenclatureError(400, "invalid_bulk_oem", `Укажите от 1 до ${bulkOemMaxProducts} карточек номенклатуры для записи OEM.`);
  }

  const brands: BulkOemBrandDecisionInput[] = [];
  const seenBrandRaw = new Set<string>();
  for (const entry of fields.brands) {
    const row = objectFields(entry, ["rawName", "mode", "brandId", "createName", "normalizeName"]);
    const rawName = text(row.rawName, 100, false);
    const mode = row.mode;
    if (mode !== "existing" && mode !== "create" && mode !== "skip") {
      throw new NomenclatureError(400, "invalid_bulk_oem", `Некорректный режим обработки для марки «${rawName}».`);
    }
    const key = rawName.toLocaleLowerCase("ru-RU");
    if (seenBrandRaw.has(key)) continue;
    seenBrandRaw.add(key);
    if (mode === "existing") {
      const brandId = parseUuid(row.brandId);
      brands.push({ rawName, mode, brandId });
    } else if (mode === "create") {
      const createName = text(row.createName ?? rawName, 100, false);
      if (row.normalizeName !== undefined && typeof row.normalizeName !== "boolean") {
        throw new NomenclatureError(400, "invalid_bulk_oem", "Некорректный флаг нормализации имени марки.");
      }
      brands.push({
        rawName,
        mode,
        createName,
        normalizeName: row.normalizeName === true,
      });
    } else {
      brands.push({ rawName, mode });
    }
  }

  const items: BulkOemApplyItemInput[] = [];
  const seenProducts = new Set<string>();
  let totalEntries = 0;
  for (const entry of fields.items) {
    const row = objectFields(entry, ["productId", "expectedArticle", "entries"]);
    const productId = parseUuid(row.productId);
    if (seenProducts.has(productId)) continue;
    seenProducts.add(productId);
    const expectedArticle = row.expectedArticle === undefined || row.expectedArticle === null
      ? ""
      : text(row.expectedArticle, 100, true);
    if (!Array.isArray(row.entries) || row.entries.length === 0 || row.entries.length > bulkOemMaxEntriesPerProduct) {
      throw new NomenclatureError(
        400,
        "invalid_bulk_oem",
        `Для каждого товара укажите от 1 до ${bulkOemMaxEntriesPerProduct} строк OEM.`,
      );
    }
    const entries: BulkOemApplyEntryInput[] = [];
    for (const oemRow of row.entries) {
      const oemObj = objectFields(oemRow, ["oem", "brandRawName"]);
      const oem = text(oemObj.oem, 150, false);
      const brandRawName = text(oemObj.brandRawName, 100, false);
      entries.push({ oem, brandRawName });
      totalEntries += 1;
      if (totalEntries > bulkOemMaxTotalEntries) {
        throw new NomenclatureError(
          400,
          "invalid_bulk_oem",
          `Превышен лимит ${bulkOemMaxTotalEntries.toLocaleString("ru-RU")} строк OEM за один запрос.`,
        );
      }
    }
    items.push({ productId, expectedArticle, entries });
  }
  if (items.length === 0) {
    throw new NomenclatureError(400, "invalid_bulk_oem", "Список товаров для записи OEM пуст.");
  }
  return { brands, items };
}

export function parseProductEditResult(value: unknown): ProductEditResult {
  const fields = objectFields(value, [
    "action", "items", "item", "id", "rules", "missingCount", "productId", "ok", "error", "name", "article", "brand", "brandId",
    "category", "categoryId", "printName", "description", "noFractionalQuantity", "invalid", "normalizeServiceName",
    "isOilCategory", "oilSpecs", "renamedReplacementsCount", "replacements", "stock", "stockDetails", "updatedCount",
    "categoryUpdatedCount", "matches", "unchangedCount", "failedCount", "errors",
    "previousName", "updatedProductsCount", "unchangedProductsCount",
    "products", "carBrands", "brandResolutions",
    "addedOemCount", "alreadyExistsCount", "skippedByBrandCount", "createdBrandsCount", "createdBrands", "details",
    "product", "barcodes", "locations", "barcode", "status", "candidates",
    "duplicateConflict", "resortingDocumentNumber", "priceDocumentNumber", "movedQuantity", "sourceRemainingStock",
    "sourceName", "sourceBrand", "sourceBrandId", "linkedCount", "createdOrUpdated",
    "targetId", "resortingDocumentNumbers", "mergedCount", "transferredBarcodesCount",
    "transferredReplacementsCount", "targetName",
    "purchasePrice", "retailPrice", "canUpdatePurchasePrice", "defaultOrganizationId", "defaultWarehouseId",
    "organizations", "warehouses", "receiptDocumentNumber", "quantity", "price", "amount",
    "organizationName", "warehouseName", "prices",
    "reasons", "defaultReasonId", "suppliers", "documentNumber", "reasonName",
    "orderItems", "updatedOrders", "orderErrors", "batterySerials",
    "expenseAccounts", "defaultExpenseAccountId", "directions", "defaultDirectionId",
    "expenseAccountName", "directionName",
    "created", "updated", "deleted",
  ]);
  const action = fields.action;
  if (action === "searchSynonyms") {
    if (!Array.isArray(fields.items) || fields.items.length > searchSynonymsMaxGroups) return invalid();
    return { action: "searchSynonyms", items: fields.items.map(parseSearchSynonymGroup) };
  }
  if (action === "saveSearchSynonym") {
    if (typeof fields.ok !== "boolean") return invalid();
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "saveSearchSynonym", ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    return { action: "saveSearchSynonym", ok: true, item: parseSearchSynonymGroup(fields.item) };
  }
  if (action === "deleteSearchSynonym") {
    if (typeof fields.ok !== "boolean") return invalid();
    const id = fields.id === undefined || fields.id === null ? undefined : parseUuid(fields.id);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "deleteSearchSynonym", ok: false, ...(id ? { id } : {}), ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    if (!id) return invalid();
    return { action: "deleteSearchSynonym", ok: true, id };
  }
  if (action === "syncSearchSynonyms") {
    if (typeof fields.ok !== "boolean") return invalid();
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "syncSearchSynonyms", ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const created = Number(fields.created ?? 0);
    const updated = Number(fields.updated ?? 0);
    const deleted = Number(fields.deleted ?? 0);
    if (!Number.isSafeInteger(created) || created < 0 || created > searchSynonymsMaxGroups
      || !Number.isSafeInteger(updated) || updated < 0 || updated > searchSynonymsMaxGroups
      || !Number.isSafeInteger(deleted) || deleted < 0 || deleted > searchSynonymsMaxGroups
      || !Array.isArray(fields.items) || fields.items.length > searchSynonymsMaxGroups) {
      return invalid();
    }
    return {
      action: "syncSearchSynonyms",
      ok: true,
      created,
      updated,
      deleted,
      items: fields.items.map(parseSearchSynonymGroup),
    };
  }
  if (action === "categoryRules") {
    if (fields.items !== undefined || fields.productId !== undefined || fields.ok !== undefined || fields.error !== undefined) {
      return invalid();
    }
    return { action: "categoryRules", rules: parseCategoryRuleList(fields.rules) };
  }
  if (action === "saveCategoryRules" || action === "resetCategoryRules") {
    if (typeof fields.ok !== "boolean") return invalid();
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const rules = parseCategoryRuleList(fields.rules);
    if (action === "resetCategoryRules") {
      const missingCount = fields.missingCount === undefined ? 0 : Number(fields.missingCount);
      if (!Number.isSafeInteger(missingCount) || missingCount < 0 || missingCount > 1000) return invalid();
      return { action: "resetCategoryRules", ok: true, rules, missingCount };
    }
    return { action: "saveCategoryRules", ok: true, rules };
  }
  if (action === "brands" || action === "categories" || action === "labelTemplates" || action === "labelPrintGoods" || action === "assignLabelBarcodes") {
    if (fields.productId !== undefined || fields.ok !== undefined || fields.error !== undefined
      || fields.name !== undefined || fields.article !== undefined || fields.brand !== undefined
      || fields.brandId !== undefined || fields.category !== undefined || fields.categoryId !== undefined
      || fields.renamedReplacementsCount !== undefined || fields.replacements !== undefined
      || fields.stock !== undefined || fields.stockDetails !== undefined || fields.updatedCount !== undefined
      || fields.previousName !== undefined || fields.updatedProductsCount !== undefined) {
      return invalid();
    }
    if (action === "brands") return { action: "brands", items: parseBrandList(fields.items, brandSearchMaxResults) };
    if (action === "labelTemplates") return { action: "labelTemplates", items: parseLabelTemplateList(fields.items, categoriesMaxResults) };
    if (action === "labelPrintGoods") return { action: "labelPrintGoods", items: parseLabelPrintGoodsList(fields.items, categoriesMaxResults) };
    if (action === "assignLabelBarcodes") return { action: "assignLabelBarcodes", items: parseAssignedLabelBarcodesList(fields.items, 200) };
    return { action: "categories", items: parseReferenceList(fields.items, categoriesMaxResults) };
  }
  if (action === "getBrand") {
    if (fields.items !== undefined || fields.productId !== undefined || fields.name !== undefined
      || fields.article !== undefined || fields.category !== undefined || fields.categoryId !== undefined
      || fields.renamedReplacementsCount !== undefined || fields.replacements !== undefined
      || fields.stock !== undefined || fields.stockDetails !== undefined || fields.updatedCount !== undefined
      || fields.previousName !== undefined || fields.updatedProductsCount !== undefined
      || typeof fields.ok !== "boolean") {
      return invalid();
    }
    const brandId = parseUuid(fields.brandId);
    if (!fields.ok) {
      if (fields.brand !== undefined) return invalid();
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "getBrand", brandId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const brand = parseBrandOption(fields.brand, true);
    if (brand.id !== brandId) return invalid();
    return { action: "getBrand", brandId, ok: true, brand };
  }
  if (action === "createBrand") {
    if (fields.items !== undefined || fields.productId !== undefined || fields.name !== undefined
      || fields.article !== undefined || fields.brandId !== undefined || fields.category !== undefined
      || fields.categoryId !== undefined || fields.renamedReplacementsCount !== undefined
      || fields.replacements !== undefined || fields.stock !== undefined || fields.stockDetails !== undefined
      || fields.updatedCount !== undefined || fields.previousName !== undefined || fields.updatedProductsCount !== undefined
      || typeof fields.ok !== "boolean") {
      return invalid();
    }
    if (!fields.ok) {
      if (fields.brand !== undefined) return invalid();
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "createBrand", ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    return {
      action: "createBrand",
      ok: true,
      brand: parseBrandOption(fields.brand, false),
    };
  }
  if (action === "updateBrand") {
    if (fields.items !== undefined || fields.productId !== undefined || fields.name !== undefined
      || fields.article !== undefined || fields.category !== undefined || fields.categoryId !== undefined
      || fields.renamedReplacementsCount !== undefined || fields.replacements !== undefined
      || fields.stock !== undefined || fields.stockDetails !== undefined || fields.updatedCount !== undefined
      || typeof fields.ok !== "boolean") {
      return invalid();
    }
    const brandId = parseUuid(fields.brandId);
    if (!fields.ok) {
      if (fields.brand !== undefined || fields.previousName !== undefined || fields.updatedProductsCount !== undefined) {
        return invalid();
      }
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "updateBrand", brandId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const brand = parseBrandOption(fields.brand, true);
    if (brand.id !== brandId) return invalid();
    const previousName = fields.previousName === undefined ? "" : text(fields.previousName, 150, true);
    if (!Number.isSafeInteger(fields.updatedProductsCount) || Number(fields.updatedProductsCount) < 0 || Number(fields.updatedProductsCount) > 1_000_000) {
      return invalid();
    }
    return {
      action: "updateBrand",
      brandId,
      ok: true,
      brand,
      previousName,
      updatedProductsCount: fields.updatedProductsCount as number,
    };
  }
  if (action === "update") {
    if (fields.items !== undefined || fields.updatedCount !== undefined || typeof fields.ok !== "boolean") {
      return invalid();
    }
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      if (fields.name !== undefined || fields.article !== undefined || fields.brand !== undefined
        || fields.brandId !== undefined || fields.category !== undefined || fields.categoryId !== undefined
        || fields.renamedReplacementsCount !== undefined || fields.replacements !== undefined
        || fields.stock !== undefined || fields.stockDetails !== undefined) {
        return invalid();
      }
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "update", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const name = text(fields.name, 500, false);
    const article = text(fields.article, 100, true);
    const brand = text(fields.brand, 150, true);
    const brandId = nullableUuid(fields.brandId);
    const category = text(fields.category, 150, true);
    const categoryId = nullableUuid(fields.categoryId);
    if (!Number.isSafeInteger(fields.renamedReplacementsCount) || Number(fields.renamedReplacementsCount) < 0 || Number(fields.renamedReplacementsCount) > 100000) {
      return invalid();
    }
    if (!Array.isArray(fields.replacements) || fields.replacements.length > 10000) return invalid();
    const seen = new Set<string>();
    const replacements = fields.replacements.map((item) => {
      const parsed = parseReplacementRow(item);
      if (seen.has(parsed.id) || parsed.id === productId) return invalid();
      seen.add(parsed.id);
      return parsed;
    });
    const stock = nonNegativeNumber(fields.stock);
    const stockDetails = parseStockDetails(fields.stockDetails, stock, invalid);
    if (fields.isOilCategory !== undefined && typeof fields.isOilCategory !== "boolean") return invalid();
    if (fields.noFractionalQuantity !== undefined && typeof fields.noFractionalQuantity !== "boolean") return invalid();
    if (fields.invalid !== undefined && typeof fields.invalid !== "boolean") return invalid();
    if (fields.normalizeServiceName !== undefined && typeof fields.normalizeServiceName !== "boolean") return invalid();
    const printName = fields.printName === undefined ? undefined : text(fields.printName, 1000, true);
    let description: string | undefined;
    if (fields.description !== undefined) {
      if (typeof fields.description !== "string" || fields.description.length > 4000 || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(fields.description)) {
        return invalid();
      }
      description = fields.description.trim();
    }
    const oilSpecs = fields.oilSpecs === undefined ? undefined : parseOilSpecsResult(fields.oilSpecs, invalid);
    return {
      action: "update",
      productId,
      ok: true,
      name,
      article,
      brand,
      brandId,
      category,
      categoryId,
      ...(printName === undefined ? {} : { printName }),
      ...(description === undefined ? {} : { description }),
      ...(fields.noFractionalQuantity === undefined ? {} : { noFractionalQuantity: fields.noFractionalQuantity }),
      ...(fields.invalid === undefined ? {} : { invalid: fields.invalid }),
      ...(fields.normalizeServiceName === undefined ? {} : { normalizeServiceName: fields.normalizeServiceName }),
      ...(fields.isOilCategory === undefined ? {} : { isOilCategory: fields.isOilCategory }),
      ...(oilSpecs === undefined ? {} : { oilSpecs }),
      renamedReplacementsCount: fields.renamedReplacementsCount as number,
      replacements,
      stock,
      stockDetails,
    };
  }
  if (action === "setPurchasePrice") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "setPurchasePrice", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const priceDocumentNumber = fields.priceDocumentNumber === undefined || fields.priceDocumentNumber === null
      ? "" : text(fields.priceDocumentNumber, 100, true);
    const purchasePrice = fields.purchasePrice === undefined || fields.purchasePrice === null
      ? undefined : nonNegativeNumber(fields.purchasePrice, 1e12);
    const retailPrice = fields.retailPrice === undefined || fields.retailPrice === null
      ? undefined : nonNegativeNumber(fields.retailPrice, 1e12);
    let prices: ReceiptPriceRow[] | undefined;
    if (fields.prices !== undefined && fields.prices !== null) {
      if (!Array.isArray(fields.prices) || fields.prices.length > 5000) return invalid();
      prices = fields.prices.map(parseReceiptPriceRow);
    }
    return {
      action: "setPurchasePrice",
      productId,
      ok: true,
      ...(priceDocumentNumber ? { priceDocumentNumber } : {}),
      ...(purchasePrice === undefined ? {} : { purchasePrice }),
      ...(retailPrice === undefined ? {} : { retailPrice }),
      ...(prices === undefined ? {} : { prices }),
    };
  }
  if (action === "bulkUpdate") {
    if (fields.items !== undefined || fields.productId !== undefined || fields.name !== undefined
      || fields.article !== undefined || fields.brand !== undefined || fields.brandId !== undefined
      || fields.category !== undefined || fields.categoryId !== undefined || fields.renamedReplacementsCount !== undefined
      || fields.replacements !== undefined || fields.stock !== undefined || fields.stockDetails !== undefined
      || typeof fields.ok !== "boolean") {
      return invalid();
    }
    if (!fields.ok) {
      if (fields.updatedCount !== undefined && fields.updatedCount !== 0) return invalid();
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "bulkUpdate", ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    if (!Number.isSafeInteger(fields.updatedCount) || Number(fields.updatedCount) < 0 || Number(fields.updatedCount) > bulkEditMaxItems) {
      return invalid();
    }
    return { action: "bulkUpdate", ok: true, updatedCount: fields.updatedCount as number };
  }
  if (action === "splitContext") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "splitContext", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const product = parseSplitProductMeta(fields.product);
    if (product.id !== productId) return invalid();
    if (!Array.isArray(fields.barcodes) || fields.barcodes.length > 50) return invalid();
    const barcodes = fields.barcodes.map((code) => text(code, 200, false));
    if (!Array.isArray(fields.locations) || fields.locations.length > 200) return invalid();
    const locations = fields.locations.map(parseSplitLocation);
    return { action: "splitContext", productId, ok: true, product, barcodes, locations };
  }
  if (action === "checkSplitBarcode") {
    const barcode = text(fields.barcode, 200, false);
    const status = fields.status;
    if (status !== "free" && status !== "source" && status !== "existing" && status !== "multiple") {
      return invalid();
    }
    if (status === "existing") {
      return { action: "checkSplitBarcode", barcode, status, product: parseSplitCandidate(fields.product) };
    }
    if (status === "multiple") {
      if (!Array.isArray(fields.candidates) || fields.candidates.length === 0 || fields.candidates.length > 20) {
        return invalid();
      }
      return { action: "checkSplitBarcode", barcode, status, candidates: fields.candidates.map(parseSplitCandidate) };
    }
    return { action: "checkSplitBarcode", barcode, status };
  }
  if (action === "splitProduct") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      let duplicateConflict: SplitDuplicateConflict | undefined;
      if (fields.duplicateConflict !== undefined && fields.duplicateConflict !== null) {
        const conflict = objectFields(fields.duplicateConflict, ["itemIndex", "existingProduct"]);
        if (!Number.isSafeInteger(conflict.itemIndex) || Number(conflict.itemIndex) < 0 || Number(conflict.itemIndex) >= splitMaxItems) {
          return invalid();
        }
        duplicateConflict = {
          itemIndex: conflict.itemIndex as number,
          existingProduct: parseSplitCandidate(conflict.existingProduct),
        };
      }
      return {
        action: "splitProduct",
        productId,
        ok: false,
        ...(error ? { error } : {}),
        ...(duplicateConflict ? { duplicateConflict } : {}),
      };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const resortingDocumentNumber = fields.resortingDocumentNumber === undefined ? "" : text(fields.resortingDocumentNumber, 100, true);
    const priceDocumentNumber = fields.priceDocumentNumber === undefined ? "" : text(fields.priceDocumentNumber, 100, true);
    const movedQuantity = nonNegativeNumber(fields.movedQuantity);
    const sourceRemainingStock = nonNegativeNumber(fields.sourceRemainingStock);
    const sourceName = text(fields.sourceName, 500, false);
    const sourceBrand = text(fields.sourceBrand, 150, true);
    const sourceBrandId = nullableUuid(fields.sourceBrandId);
    if (!Number.isSafeInteger(fields.linkedCount) || Number(fields.linkedCount) < 0 || Number(fields.linkedCount) > 100000) {
      return invalid();
    }
    if (!Array.isArray(fields.createdOrUpdated) || fields.createdOrUpdated.length < 1 || fields.createdOrUpdated.length > splitMaxItems) {
      return invalid();
    }
    const createdOrUpdated = fields.createdOrUpdated.map(parseSplitResultItem);
    if (!Array.isArray(fields.replacements) || fields.replacements.length > 10000) return invalid();
    const seen = new Set<string>();
    const replacements = fields.replacements.map((item) => {
      const parsed = parseReplacementRow(item);
      if (seen.has(parsed.id) || parsed.id === productId) return invalid();
      seen.add(parsed.id);
      return parsed;
    });
    const stock = nonNegativeNumber(fields.stock);
    const stockDetails = parseStockDetails(fields.stockDetails, stock, invalid);
    return {
      action: "splitProduct",
      productId,
      ok: true,
      resortingDocumentNumber,
      ...(priceDocumentNumber ? { priceDocumentNumber } : {}),
      movedQuantity,
      sourceRemainingStock,
      sourceName,
      sourceBrand,
      sourceBrandId,
      linkedCount: fields.linkedCount as number,
      createdOrUpdated,
      replacements,
      stock,
      stockDetails,
    };
  }
  if (action === "setPurchasePrice") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "setPurchasePrice", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const priceDocumentNumber = fields.priceDocumentNumber === undefined || fields.priceDocumentNumber === null
      ? "" : text(fields.priceDocumentNumber, 100, true);
    const purchasePrice = fields.purchasePrice === undefined || fields.purchasePrice === null
      ? undefined : nonNegativeNumber(fields.purchasePrice, 1e12);
    const retailPrice = fields.retailPrice === undefined || fields.retailPrice === null
      ? undefined : nonNegativeNumber(fields.retailPrice, 1e12);
    let prices: ReceiptPriceRow[] | undefined;
    if (fields.prices !== undefined && fields.prices !== null) {
      if (!Array.isArray(fields.prices) || fields.prices.length > 5000) return invalid();
      prices = fields.prices.map(parseReceiptPriceRow);
    }
    return {
      action: "setPurchasePrice",
      productId,
      ok: true,
      ...(priceDocumentNumber ? { priceDocumentNumber } : {}),
      ...(purchasePrice === undefined ? {} : { purchasePrice }),
      ...(retailPrice === undefined ? {} : { retailPrice }),
      ...(prices === undefined ? {} : { prices }),
    };
  }
  if (action === "mergeContext") {
    if (typeof fields.ok !== "boolean") return invalid();
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "mergeContext", ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    if (!Array.isArray(fields.items) || fields.items.length > mergeMaxItems) return invalid();
    return { action: "mergeContext", ok: true, items: fields.items.map(parseMergeContextItem) };
  }
  if (action === "mergeProducts") {
    if (typeof fields.ok !== "boolean") return invalid();
    const targetId = parseUuid(fields.targetId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "mergeProducts", targetId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    if (!Array.isArray(fields.resortingDocumentNumbers) || fields.resortingDocumentNumbers.length > 200) return invalid();
    const resortingDocumentNumbers = fields.resortingDocumentNumbers.map((num) => text(num, 100, false));
    const movedQuantity = nonNegativeNumber(fields.movedQuantity);
    if (!Number.isSafeInteger(fields.mergedCount) || Number(fields.mergedCount) < 1 || Number(fields.mergedCount) > mergeMaxItems) {
      return invalid();
    }
    if (!Number.isSafeInteger(fields.transferredBarcodesCount) || Number(fields.transferredBarcodesCount) < 0 || Number(fields.transferredBarcodesCount) > 10000) {
      return invalid();
    }
    if (!Number.isSafeInteger(fields.transferredReplacementsCount) || Number(fields.transferredReplacementsCount) < 0 || Number(fields.transferredReplacementsCount) > 100000) {
      return invalid();
    }
    const targetName = text(fields.targetName, 500, false);
    if (!Array.isArray(fields.replacements) || fields.replacements.length > 10000) return invalid();
    const seen = new Set<string>();
    const replacements = fields.replacements.map((item) => {
      const parsed = parseReplacementRow(item);
      if (seen.has(parsed.id) || parsed.id === targetId) return invalid();
      seen.add(parsed.id);
      return parsed;
    });
    const stock = nonNegativeNumber(fields.stock);
    const stockDetails = parseStockDetails(fields.stockDetails, stock, invalid);
    return {
      action: "mergeProducts",
      targetId,
      ok: true,
      resortingDocumentNumbers,
      movedQuantity,
      mergedCount: fields.mergedCount as number,
      transferredBarcodesCount: fields.transferredBarcodesCount as number,
      transferredReplacementsCount: fields.transferredReplacementsCount as number,
      targetName,
      replacements,
      stock,
      stockDetails,
    };
  }
  if (action === "setPurchasePrice") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "setPurchasePrice", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const priceDocumentNumber = fields.priceDocumentNumber === undefined || fields.priceDocumentNumber === null
      ? "" : text(fields.priceDocumentNumber, 100, true);
    const purchasePrice = fields.purchasePrice === undefined || fields.purchasePrice === null
      ? undefined : nonNegativeNumber(fields.purchasePrice, 1e12);
    const retailPrice = fields.retailPrice === undefined || fields.retailPrice === null
      ? undefined : nonNegativeNumber(fields.retailPrice, 1e12);
    let prices: ReceiptPriceRow[] | undefined;
    if (fields.prices !== undefined && fields.prices !== null) {
      if (!Array.isArray(fields.prices) || fields.prices.length > 5000) return invalid();
      prices = fields.prices.map(parseReceiptPriceRow);
    }
    return {
      action: "setPurchasePrice",
      productId,
      ok: true,
      ...(priceDocumentNumber ? { priceDocumentNumber } : {}),
      ...(purchasePrice === undefined ? {} : { purchasePrice }),
      ...(retailPrice === undefined ? {} : { retailPrice }),
      ...(prices === undefined ? {} : { prices }),
    };
  }
  if (action === "receiptContext") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "receiptContext", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const product = parseReceiptProductMeta(fields.product);
    if (product.id !== productId) return invalid();
    const purchasePrice = fields.purchasePrice === undefined || fields.purchasePrice === null
      ? null : nonNegativeNumber(fields.purchasePrice, 1e12);
    if (typeof fields.canUpdatePurchasePrice !== "boolean") return invalid();
    const defaultOrganizationId = nullableUuid(fields.defaultOrganizationId);
    const defaultWarehouseId = nullableUuid(fields.defaultWarehouseId);
    if (!Array.isArray(fields.organizations) || fields.organizations.length > 200) return invalid();
    const organizations = fields.organizations.map((item) => {
      const row = objectFields(item, ["id", "name"]);
      return { id: parseUuid(row.id), name: text(row.name, 150, false) };
    });
    if (!Array.isArray(fields.warehouses) || fields.warehouses.length > 500) return invalid();
    const warehouses = fields.warehouses.map(parseReceiptWarehouseOption);
    return {
      action: "receiptContext",
      productId,
      ok: true,
      product,
      purchasePrice,
      canUpdatePurchasePrice: fields.canUpdatePurchasePrice,
      defaultOrganizationId,
      defaultWarehouseId,
      organizations,
      warehouses,
    };
  }
  if (action === "receiptProduct") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "receiptProduct", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const receiptDocumentNumber = text(fields.receiptDocumentNumber, 100, false);
    const priceDocumentNumber = fields.priceDocumentNumber === undefined || fields.priceDocumentNumber === null
      ? "" : text(fields.priceDocumentNumber, 100, true);
    const quantity = nonNegativeNumber(fields.quantity, 1e9);
    const price = nonNegativeNumber(fields.price, 1e12);
    const amount = nonNegativeNumber(fields.amount, 1e15);
    if (quantity <= 0 || price <= 0 || amount <= 0) return invalid();
    const organizationName = text(fields.organizationName, 150, false);
    const warehouseName = text(fields.warehouseName, 150, false);
    const purchasePrice = fields.purchasePrice === undefined || fields.purchasePrice === null
      ? undefined : nonNegativeNumber(fields.purchasePrice, 1e12);
    const retailPrice = fields.retailPrice === undefined || fields.retailPrice === null
      ? undefined : nonNegativeNumber(fields.retailPrice, 1e12);
    let prices: ReceiptPriceRow[] | undefined;
    if (fields.prices !== undefined && fields.prices !== null) {
      if (!Array.isArray(fields.prices) || fields.prices.length > 5000) return invalid();
      prices = fields.prices.map(parseReceiptPriceRow);
    }
    if (!Array.isArray(fields.replacements) || fields.replacements.length > 10000) return invalid();
    const seen = new Set<string>();
    const replacements = fields.replacements.map((item) => {
      const parsed = parseReplacementRow(item);
      if (seen.has(parsed.id) || parsed.id === productId) return invalid();
      seen.add(parsed.id);
      return parsed;
    });
    const stock = nonNegativeNumber(fields.stock);
    const stockDetails = parseStockDetails(fields.stockDetails, stock, invalid);
    return {
      action: "receiptProduct",
      productId,
      ok: true,
      receiptDocumentNumber,
      ...(priceDocumentNumber ? { priceDocumentNumber } : {}),
      quantity,
      price,
      amount,
      organizationName,
      warehouseName,
      ...(purchasePrice === undefined ? {} : { purchasePrice }),
      ...(retailPrice === undefined ? {} : { retailPrice }),
      ...(prices === undefined ? {} : { prices }),
      replacements,
      stock,
      stockDetails,
    };
  }
  if (action === "setPurchasePrice") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "setPurchasePrice", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const priceDocumentNumber = fields.priceDocumentNumber === undefined || fields.priceDocumentNumber === null
      ? "" : text(fields.priceDocumentNumber, 100, true);
    const purchasePrice = fields.purchasePrice === undefined || fields.purchasePrice === null
      ? undefined : nonNegativeNumber(fields.purchasePrice, 1e12);
    const retailPrice = fields.retailPrice === undefined || fields.retailPrice === null
      ? undefined : nonNegativeNumber(fields.retailPrice, 1e12);
    let prices: ReceiptPriceRow[] | undefined;
    if (fields.prices !== undefined && fields.prices !== null) {
      if (!Array.isArray(fields.prices) || fields.prices.length > 5000) return invalid();
      prices = fields.prices.map(parseReceiptPriceRow);
    }
    return {
      action: "setPurchasePrice",
      productId,
      ok: true,
      ...(priceDocumentNumber ? { priceDocumentNumber } : {}),
      ...(purchasePrice === undefined ? {} : { purchasePrice }),
      ...(retailPrice === undefined ? {} : { retailPrice }),
      ...(prices === undefined ? {} : { prices }),
    };
  }
  if (action === "writeOffContext") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "writeOffContext", productId, ok: false, ...(error ? { error } : {}) };
    }
    const p = objectFields(fields.product, ["id", "name", "article", "brand", "unit", "integerOnly", "isBattery", "canWriteOff", "blockedReason"]);
    if (typeof p.integerOnly !== "boolean" || typeof p.canWriteOff !== "boolean") return invalid();
    if (p.isBattery !== undefined && typeof p.isBattery !== "boolean") return invalid();
    const product: WriteOffProductMeta = {
      id: parseUuid(p.id),
      name: text(p.name, 500, false),
      article: text(p.article, 100, true),
      brand: text(p.brand, 150, true),
      unit: text(p.unit, 100, true),
      integerOnly: p.integerOnly,
      ...(p.isBattery === undefined ? {} : { isBattery: p.isBattery }),
      canWriteOff: p.canWriteOff,
      ...(p.blockedReason ? { blockedReason: text(p.blockedReason, 500, true) } : {}),
    };
    const locations = Array.isArray(fields.locations) ? fields.locations.map(parseSplitLocation) : invalid();
    if (!Array.isArray(fields.reasons) || fields.reasons.length > 500) return invalid();
    const reasons: WriteOffReasonOption[] = fields.reasons.map((entry) => {
      const r = objectFields(entry, ["id", "name", "requiresSupplier"]);
      if (typeof r.requiresSupplier !== "boolean") return invalid();
      return { id: parseUuid(r.id), name: text(r.name, 150, false), requiresSupplier: r.requiresSupplier };
    });
    const defaultReasonId = fields.defaultReasonId === undefined || fields.defaultReasonId === null ? null : parseUuid(fields.defaultReasonId);
    const suppliers = fields.suppliers === undefined ? [] : parseReferenceList(fields.suppliers, 500);
    let orderItems: WriteOffOrderItem[] | undefined;
    if (fields.orderItems !== undefined) {
      if (!Array.isArray(fields.orderItems) || fields.orderItems.length > 200) return invalid();
      orderItems = fields.orderItems.map((entry) => {
        const o = objectFields(entry, ["orderId", "orderLabel", "counterpartyName", "supplierOrderLabel", "hasSupplierOrder", "orderQuantity"]);
        if (typeof o.hasSupplierOrder !== "boolean") return invalid();
        const orderQuantity = nonNegativeNumber(o.orderQuantity, 1e9);
        if (orderQuantity <= 0) return invalid();
        return {
          orderId: parseUuid(o.orderId),
          orderLabel: text(o.orderLabel, 200, false),
          counterpartyName: text(o.counterpartyName, 150, true),
          supplierOrderLabel: text(o.supplierOrderLabel, 250, true),
          hasSupplierOrder: o.hasSupplierOrder,
          orderQuantity,
        };
      });
    }
    const batterySerials = fields.batterySerials === undefined || fields.batterySerials === null
      ? undefined : parseBatteryDocumentContext(fields.batterySerials);
    return {
      action: "writeOffContext",
      productId,
      ok: true,
      product,
      locations,
      reasons,
      defaultReasonId,
      suppliers,
      ...(orderItems === undefined ? {} : { orderItems }),
      ...(batterySerials === undefined ? {} : { batterySerials }),
    };
  }
  if (action === "writeOffProduct") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "writeOffProduct", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (!Array.isArray(fields.replacements) || fields.replacements.length > 10000) return invalid();
    const replacements = fields.replacements.map((item) => parseReplacementRow(item));
    const stock = nonNegativeNumber(fields.stock);
    const stockDetails = parseStockDetails(fields.stockDetails, stock, invalid);
    const quantity = nonNegativeNumber(fields.quantity, 1e9);
    if (quantity <= 0) return invalid();
    let updatedOrders: WriteOffUpdatedOrder[] | undefined;
    if (fields.updatedOrders !== undefined) {
      if (!Array.isArray(fields.updatedOrders) || fields.updatedOrders.length > 200) return invalid();
      updatedOrders = fields.updatedOrders.map((entry) => {
        const u = objectFields(entry, ["orderId", "orderLabel"]);
        return { orderId: parseUuid(u.orderId), orderLabel: text(u.orderLabel, 200, false) };
      });
    }
    let orderErrors: string[] | undefined;
    if (fields.orderErrors !== undefined) {
      if (!Array.isArray(fields.orderErrors) || fields.orderErrors.length > 200) return invalid();
      orderErrors = fields.orderErrors.map((entry) => text(entry, 500, false));
    }
    return {
      action: "writeOffProduct",
      productId,
      ok: true,
      documentNumber: text(fields.documentNumber ?? "", 100, true),
      quantity,
      reasonName: text(fields.reasonName ?? "", 150, true),
      organizationName: text(fields.organizationName ?? "", 150, true),
      warehouseName: text(fields.warehouseName ?? "", 150, true),
      ...(updatedOrders === undefined ? {} : { updatedOrders }),
      ...(orderErrors === undefined ? {} : { orderErrors }),
      replacements,
      stock,
      stockDetails,
    };
  }
  if (action === "setPurchasePrice") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "setPurchasePrice", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const priceDocumentNumber = fields.priceDocumentNumber === undefined || fields.priceDocumentNumber === null
      ? "" : text(fields.priceDocumentNumber, 100, true);
    const purchasePrice = fields.purchasePrice === undefined || fields.purchasePrice === null
      ? undefined : nonNegativeNumber(fields.purchasePrice, 1e12);
    const retailPrice = fields.retailPrice === undefined || fields.retailPrice === null
      ? undefined : nonNegativeNumber(fields.retailPrice, 1e12);
    let prices: ReceiptPriceRow[] | undefined;
    if (fields.prices !== undefined && fields.prices !== null) {
      if (!Array.isArray(fields.prices) || fields.prices.length > 5000) return invalid();
      prices = fields.prices.map(parseReceiptPriceRow);
    }
    return {
      action: "setPurchasePrice",
      productId,
      ok: true,
      ...(priceDocumentNumber ? { priceDocumentNumber } : {}),
      ...(purchasePrice === undefined ? {} : { purchasePrice }),
      ...(retailPrice === undefined ? {} : { retailPrice }),
      ...(prices === undefined ? {} : { prices }),
    };
  }
  if (action === "serviceExpenseContext") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "serviceExpenseContext", productId, ok: false, ...(error ? { error } : {}) };
    }
    const p = objectFields(fields.product, ["id", "name", "article", "brand", "unit", "integerOnly", "canTransfer", "blockedReason"]);
    if (typeof p.integerOnly !== "boolean" || typeof p.canTransfer !== "boolean") return invalid();
    const product: ServiceExpenseProductMeta = {
      id: parseUuid(p.id),
      name: text(p.name, 500, false),
      article: text(p.article, 100, true),
      brand: text(p.brand, 150, true),
      unit: text(p.unit, 100, true),
      integerOnly: p.integerOnly,
      canTransfer: p.canTransfer,
      ...(p.blockedReason ? { blockedReason: text(p.blockedReason, 500, true) } : {}),
    };
    const locations = Array.isArray(fields.locations) ? fields.locations.map(parseSplitLocation) : invalid();
    const expenseAccounts = parseReferenceList(fields.expenseAccounts, 500);
    const defaultExpenseAccountId = fields.defaultExpenseAccountId === undefined || fields.defaultExpenseAccountId === null ? null : parseUuid(fields.defaultExpenseAccountId);
    const directions = fields.directions === undefined ? [] : parseReferenceList(fields.directions, 500);
    const defaultDirectionId = fields.defaultDirectionId === undefined || fields.defaultDirectionId === null ? null : parseUuid(fields.defaultDirectionId);
    return {
      action: "serviceExpenseContext",
      productId,
      ok: true,
      product,
      locations,
      expenseAccounts,
      defaultExpenseAccountId,
      directions,
      defaultDirectionId,
    };
  }
  if (action === "serviceExpenseProduct") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "serviceExpenseProduct", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (!Array.isArray(fields.replacements) || fields.replacements.length > 10000) return invalid();
    const replacements = fields.replacements.map((item) => parseReplacementRow(item));
    const stock = nonNegativeNumber(fields.stock);
    const stockDetails = parseStockDetails(fields.stockDetails, stock, invalid);
    const quantity = nonNegativeNumber(fields.quantity, 1e9);
    if (quantity <= 0) return invalid();
    return {
      action: "serviceExpenseProduct",
      productId,
      ok: true,
      documentNumber: text(fields.documentNumber ?? "", 100, true),
      quantity,
      expenseAccountName: text(fields.expenseAccountName ?? "", 150, true),
      directionName: text(fields.directionName ?? "", 150, true),
      organizationName: text(fields.organizationName ?? "", 150, true),
      warehouseName: text(fields.warehouseName ?? "", 150, true),
      replacements,
      stock,
      stockDetails,
    };
  }
  if (action === "setPurchasePrice") {
    if (typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "setPurchasePrice", productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    const priceDocumentNumber = fields.priceDocumentNumber === undefined || fields.priceDocumentNumber === null
      ? "" : text(fields.priceDocumentNumber, 100, true);
    const purchasePrice = fields.purchasePrice === undefined || fields.purchasePrice === null
      ? undefined : nonNegativeNumber(fields.purchasePrice, 1e12);
    const retailPrice = fields.retailPrice === undefined || fields.retailPrice === null
      ? undefined : nonNegativeNumber(fields.retailPrice, 1e12);
    let prices: ReceiptPriceRow[] | undefined;
    if (fields.prices !== undefined && fields.prices !== null) {
      if (!Array.isArray(fields.prices) || fields.prices.length > 5000) return invalid();
      prices = fields.prices.map(parseReceiptPriceRow);
    }
    return {
      action: "setPurchasePrice",
      productId,
      ok: true,
      ...(priceDocumentNumber ? { priceDocumentNumber } : {}),
      ...(purchasePrice === undefined ? {} : { purchasePrice }),
      ...(retailPrice === undefined ? {} : { retailPrice }),
      ...(prices === undefined ? {} : { prices }),
    };
  }
  if (action === "lookupByPart") {
    if (typeof fields.ok !== "boolean" || !Array.isArray(fields.items) || fields.items.length > 50) return invalid();
    const items: LookupByPartCandidate[] = fields.items.map((entry) => {
      const row = objectFields(entry, ["id", "name", "article", "brand", "brandMatch"]);
      return {
        id: parseUuid(row.id),
        name: text(row.name, 500, false),
        article: text(row.article ?? "", 100, true),
        brand: text(row.brand ?? "", 150, true),
        brandMatch: row.brandMatch === true,
      };
    });
    return { action: "lookupByPart", ok: fields.ok, items };
  }
  if (action === "createProduct") {
    if (typeof fields.ok !== "boolean") return invalid();
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      let duplicateConflict: { existingProduct: SplitBarcodeCandidate } | undefined;
      if (fields.duplicateConflict !== undefined && fields.duplicateConflict !== null) {
        const dc = objectFields(fields.duplicateConflict, ["existingProduct"]);
        const ep = objectFields(dc.existingProduct, ["id", "name", "article", "brand"]);
        duplicateConflict = {
          existingProduct: {
            id: parseUuid(ep.id),
            name: text(ep.name, 500, false),
            article: text(ep.article ?? "", 100, true),
            brand: text(ep.brand ?? "", 150, true),
          },
        };
      }
      return {
        action: "createProduct",
        ok: false,
        ...(error ? { error } : {}),
        ...(duplicateConflict ? { duplicateConflict } : {}),
      };
    }
    const p = objectFields(fields.product, [
      "id", "name", "article", "brand", "brandId", "category", "categoryId",
      "barcode", "barcodeGenerated", "integerOnly", "purchasePrice", "retailPrice",
    ]);
    const brandId = p.brandId === undefined || p.brandId === null || p.brandId === "" ? null : parseUuid(p.brandId);
    const categoryId = p.categoryId === undefined || p.categoryId === null || p.categoryId === "" ? null : parseUuid(p.categoryId);
    const purchasePrice = p.purchasePrice === undefined || p.purchasePrice === null ? null : nonNegativeNumber(p.purchasePrice, 1e12);
    const retailPrice = p.retailPrice === undefined || p.retailPrice === null ? null : nonNegativeNumber(p.retailPrice, 1e12);
    const priceDocumentNumber = fields.priceDocumentNumber === undefined ? "" : text(fields.priceDocumentNumber, 100, true);
    return {
      action: "createProduct",
      ok: true,
      product: {
        id: parseUuid(p.id),
        name: text(p.name, 500, false),
        article: text(p.article ?? "", 100, true),
        brand: text(p.brand ?? "", 150, true),
        brandId,
        category: text(p.category ?? "", 150, true),
        categoryId,
        barcode: text(p.barcode ?? "", 200, true),
        barcodeGenerated: p.barcodeGenerated === true,
        integerOnly: p.integerOnly === true,
        purchasePrice,
        retailPrice,
      },
      ...(priceDocumentNumber ? { priceDocumentNumber } : {}),
    };
  }
  if (action === "bulkOilSpecsPreview") {
    if (typeof fields.ok !== "boolean") return invalid();
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "bulkOilSpecsPreview", ok: false, ...(error ? { error } : {}) };
    }
    if (!Array.isArray(fields.matches) || fields.matches.length > 500) return invalid();
    const matches: BulkOilSpecsPreviewMatch[] = fields.matches.map((entry) => {
      const row = objectFields(entry, [
        "id", "name", "article", "searchKey", "brand", "category", "isOilCategory", "oilSpecs",
      ]);
      return {
        id: parseUuid(row.id),
        name: text(row.name, 500, false),
        article: text(row.article ?? "", 100, true),
        searchKey: text(row.searchKey ?? "", 100, true),
        brand: text(row.brand ?? "", 150, true),
        category: text(row.category ?? "", 150, true),
        isOilCategory: row.isOilCategory === true,
        oilSpecs: parseOilSpecsResult(row.oilSpecs, invalid),
      };
    });
    return { action: "bulkOilSpecsPreview", ok: true, matches };
  }
  if (action === "bulkOilSpecsApply") {
    if (typeof fields.ok !== "boolean") return invalid();
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "bulkOilSpecsApply", ok: false, ...(error ? { error } : {}) };
    }
    const updatedCount = Number(fields.updatedCount ?? 0);
    const unchangedCount = Number(fields.unchangedCount ?? 0);
    const failedCount = Number(fields.failedCount ?? 0);
    if (!Number.isSafeInteger(updatedCount) || updatedCount < 0 || updatedCount > bulkOilSpecsMaxItems
      || !Number.isSafeInteger(unchangedCount) || unchangedCount < 0 || unchangedCount > bulkOilSpecsMaxItems
      || !Number.isSafeInteger(failedCount) || failedCount < 0 || failedCount > bulkOilSpecsMaxItems
      || !Array.isArray(fields.errors) || fields.errors.length > bulkOilSpecsMaxItems) {
      return invalid();
    }
    const errors: BulkOilSpecsApplyErrorItem[] = fields.errors.map((entry) => {
      const row = objectFields(entry, ["productId", "name", "error"]);
      return {
        productId: parseUuid(row.productId),
        name: text(row.name ?? "", 500, true),
        error: text(row.error ?? "Не удалось сохранить.", 500, false),
      };
    });
    return {
      action: "bulkOilSpecsApply",
      ok: true,
      updatedCount,
      unchangedCount,
      failedCount,
      errors,
    };
  }
  if (action === "bulkRename") {
    if (typeof fields.ok !== "boolean") return invalid();
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "bulkRename", ok: false, ...(error ? { error } : {}) };
    }
    const updatedCount = Number(fields.updatedCount ?? 0);
    const categoryUpdatedCount = Number(fields.categoryUpdatedCount ?? 0);
    const unchangedCount = Number(fields.unchangedCount ?? 0);
    const failedCount = Number(fields.failedCount ?? 0);
    if (!Number.isSafeInteger(updatedCount) || updatedCount < 0 || updatedCount > bulkRenameMaxItems
      || !Number.isSafeInteger(categoryUpdatedCount) || categoryUpdatedCount < 0 || categoryUpdatedCount > bulkRenameMaxItems
      || !Number.isSafeInteger(unchangedCount) || unchangedCount < 0 || unchangedCount > bulkRenameMaxItems
      || !Number.isSafeInteger(failedCount) || failedCount < 0 || failedCount > bulkRenameMaxItems
      || !Array.isArray(fields.errors) || fields.errors.length > bulkRenameMaxItems) {
      return invalid();
    }
    const errors: BulkRenameErrorItem[] = fields.errors.map((entry) => {
      const row = objectFields(entry, ["productId", "name", "error"]);
      return {
        productId: parseUuid(row.productId),
        name: text(row.name ?? "", 500, true),
        error: text(row.error ?? "Не удалось переименовать.", 500, false),
      };
    });
    return {
      action: "bulkRename",
      ok: true,
      updatedCount,
      categoryUpdatedCount,
      unchangedCount,
      failedCount,
      errors,
    };
  }
  if (action === "bulkOemPreview") {
    if (typeof fields.ok !== "boolean") return invalid();
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "bulkOemPreview", ok: false, ...(error ? { error } : {}) };
    }
    if (!Array.isArray(fields.products) || fields.products.length > bulkOemMaxProducts
      || !Array.isArray(fields.carBrands) || fields.carBrands.length > 5000
      || !Array.isArray(fields.brandResolutions) || fields.brandResolutions.length > bulkOemMaxBrands) {
      return invalid();
    }
    const products: BulkOemPreviewProduct[] = fields.products.map((entry) => {
      const row = objectFields(entry, ["id", "name", "article", "isGroup", "deletionMark", "invalid", "existingOemCount"]);
      const existingOemCount = Number(row.existingOemCount ?? 0);
      if (!Number.isSafeInteger(existingOemCount) || existingOemCount < 0) return invalid();
      return {
        id: parseUuid(row.id),
        name: text(row.name ?? "", 500, true),
        article: text(row.article ?? "", 100, true),
        isGroup: row.isGroup === true,
        deletionMark: row.deletionMark === true,
        invalid: row.invalid === true,
        existingOemCount,
      };
    });
    const carBrands: BulkOemCarBrand[] = fields.carBrands.map((entry) => {
      const row = objectFields(entry, ["id", "name", "synonyms"]);
      return {
        id: parseUuid(row.id),
        name: text(row.name, 100, false),
        synonyms: text(row.synonyms ?? "", 500, true),
      };
    });
    const brandResolutions: BulkOemBrandResolution[] = fields.brandResolutions.map((entry) => {
      const row = objectFields(entry, ["rawName", "key", "status", "brandId", "brandName", "candidates"]);
      if (row.status !== "found" && row.status !== "not_found" && row.status !== "ambiguous") return invalid();
      if (!Array.isArray(row.candidates) || row.candidates.length > 50) return invalid();
      const candidates: ReferenceOption[] = row.candidates.map((cand) => {
        const c = objectFields(cand, ["id", "name"]);
        return { id: parseUuid(c.id), name: text(c.name, 100, false) };
      });
      return {
        rawName: text(row.rawName, 100, false),
        key: text(row.key ?? "", 120, true),
        status: row.status,
        brandId: row.brandId ? parseUuid(row.brandId) : "",
        brandName: text(row.brandName ?? "", 100, true),
        candidates,
      };
    });
    return {
      action: "bulkOemPreview",
      ok: true,
      products,
      carBrands,
      brandResolutions,
    };
  }
  if (action === "bulkOemApply") {
    if (typeof fields.ok !== "boolean") return invalid();
    if (!fields.ok) {
      const error = fields.error === undefined ? "" : text(fields.error, 2000, true);
      return { action: "bulkOemApply", ok: false, ...(error ? { error } : {}) };
    }
    const updatedProductsCount = Number(fields.updatedProductsCount ?? 0);
    const unchangedProductsCount = Number(fields.unchangedProductsCount ?? 0);
    const failedCount = Number(fields.failedCount ?? 0);
    const addedOemCount = Number(fields.addedOemCount ?? 0);
    const alreadyExistsCount = Number(fields.alreadyExistsCount ?? 0);
    const skippedByBrandCount = Number(fields.skippedByBrandCount ?? 0);
    const createdBrandsCount = Number(fields.createdBrandsCount ?? 0);
    if (!Number.isSafeInteger(updatedProductsCount) || updatedProductsCount < 0
      || !Number.isSafeInteger(unchangedProductsCount) || unchangedProductsCount < 0
      || !Number.isSafeInteger(failedCount) || failedCount < 0
      || !Number.isSafeInteger(addedOemCount) || addedOemCount < 0
      || !Number.isSafeInteger(alreadyExistsCount) || alreadyExistsCount < 0
      || !Number.isSafeInteger(skippedByBrandCount) || skippedByBrandCount < 0
      || !Number.isSafeInteger(createdBrandsCount) || createdBrandsCount < 0
      || !Array.isArray(fields.createdBrands) || fields.createdBrands.length > bulkOemMaxBrands
      || !Array.isArray(fields.details) || fields.details.length > bulkOemMaxProducts) {
      return invalid();
    }
    const createdBrands = fields.createdBrands.map((b) => text(b, 100, false));
    const details: BulkOemApplyDetail[] = fields.details.map((entry) => {
      const row = objectFields(entry, ["productId", "article", "name", "added", "alreadyExists", "skipped", "error"]);
      const added = Number(row.added ?? 0);
      const alreadyExists = Number(row.alreadyExists ?? 0);
      const skipped = Number(row.skipped ?? 0);
      if (!Number.isSafeInteger(added) || added < 0
        || !Number.isSafeInteger(alreadyExists) || alreadyExists < 0
        || !Number.isSafeInteger(skipped) || skipped < 0) {
        return invalid();
      }
      return {
        productId: parseUuid(row.productId),
        article: text(row.article ?? "", 100, true),
        name: text(row.name ?? "", 500, true),
        added,
        alreadyExists,
        skipped,
        error: text(row.error ?? "", 500, true),
      };
    });
    return {
      action: "bulkOemApply",
      ok: true,
      updatedProductsCount,
      unchangedProductsCount,
      failedCount,
      addedOemCount,
      alreadyExistsCount,
      skippedByBrandCount,
      createdBrandsCount,
      createdBrands,
      details,
    };
  }
  return invalid();
}

export function validateProductEditResponse(request: ProductEditRequest, result: ProductEditResult): void {
  if (request.action !== result.action) {
    throw new NomenclatureError(400, "invalid_product_edit", "Ответ 1С не соответствует запросу редактирования товара.");
  }
  if ((request.action === "update" && result.action === "update"
    || request.action === "splitContext" && result.action === "splitContext"
    || request.action === "splitProduct" && result.action === "splitProduct"
    || request.action === "receiptContext" && result.action === "receiptContext"
    || request.action === "receiptProduct" && result.action === "receiptProduct"
    || request.action === "setPurchasePrice" && result.action === "setPurchasePrice"
    || request.action === "writeOffContext" && result.action === "writeOffContext"
    || request.action === "writeOffProduct" && result.action === "writeOffProduct"
    || request.action === "serviceExpenseContext" && result.action === "serviceExpenseContext"
    || request.action === "serviceExpenseProduct" && result.action === "serviceExpenseProduct")
    && result.productId !== request.productId) {
    throw new NomenclatureError(400, "invalid_product_edit", "Ответ 1С относится к другой карточке товара.");
  }
  if (request.action === "mergeProducts" && result.action === "mergeProducts" && result.targetId !== request.targetId) {
    throw new NomenclatureError(400, "invalid_product_edit", "Ответ 1С относится к другой основной карточке товара.");
  }
  if ((request.action === "getBrand" && result.action === "getBrand"
    || request.action === "updateBrand" && result.action === "updateBrand")
    && result.brandId !== request.brandId) {
    throw new NomenclatureError(400, "invalid_product_edit", "Ответ 1С относится к другому бренду.");
  }
  if (request.action === "deleteSearchSynonym" && result.action === "deleteSearchSynonym"
    && result.id && result.id !== request.id) {
    throw new NomenclatureError(400, "invalid_product_edit", "Ответ 1С относится к другой группе синонимов.");
  }
}
