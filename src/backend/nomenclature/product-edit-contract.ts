import { NomenclatureError, objectFields, parseUuid } from "./contract.ts";
import { parseStockDetails, type StockDetails } from "./stock-details.ts";
import type { ReplacementItem } from "./replacements-contract.ts";

export const brandSearchMaxResults = 50;
export const categoriesMaxResults = 500;
export const categoryRulesMaxCount = 500;
export const bulkEditMaxItems = 50;

export interface ReferenceOption {
  id: string;
  name: string;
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
  | { action: "categoryRules" }
  | { action: "saveCategoryRules"; rules: CategoryRuleInput[]; actionId: string }
  | { action: "resetCategoryRules"; actionId: string }
  | {
    action: "update";
    productId: string;
    name: string;
    article: string;
    brandId: string | null;
    categoryId: string | null;
    applyNameToReplacements: boolean;
    actionId: string;
  }
  | {
    action: "bulkUpdate";
    productIds: string[];
    brandId?: string;
    categoryId?: string;
    actionId: string;
  };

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
  | { action: "categoryRules"; rules: CategoryRule[] }
  | { action: "saveCategoryRules"; ok: boolean; error?: string; rules?: CategoryRule[] }
  | { action: "resetCategoryRules"; ok: boolean; error?: string; rules?: CategoryRule[]; missingCount?: number }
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
} {
  const normalizedId = parseUuid(productId);
  const fields = objectFields(body, ["name", "article", "brandId", "categoryId", "applyNameToReplacements"]);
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
  return { productId: normalizedId, name, article, brandId, categoryId, applyNameToReplacements };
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

export function parseProductEditResult(value: unknown): ProductEditResult {
  const fields = objectFields(value, [
    "action", "items", "rules", "missingCount", "productId", "ok", "error", "name", "article", "brand", "brandId",
    "category", "categoryId", "renamedReplacementsCount", "replacements", "stock", "stockDetails", "updatedCount",
    "previousName", "updatedProductsCount",
  ]);
  const action = fields.action;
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
  if (action === "brands" || action === "categories") {
    if (fields.productId !== undefined || fields.ok !== undefined || fields.error !== undefined
      || fields.name !== undefined || fields.article !== undefined || fields.brand !== undefined
      || fields.brandId !== undefined || fields.category !== undefined || fields.categoryId !== undefined
      || fields.renamedReplacementsCount !== undefined || fields.replacements !== undefined
      || fields.stock !== undefined || fields.stockDetails !== undefined || fields.updatedCount !== undefined
      || fields.previousName !== undefined || fields.updatedProductsCount !== undefined) {
      return invalid();
    }
    return action === "brands"
      ? { action: "brands", items: parseBrandList(fields.items, brandSearchMaxResults) }
      : { action: "categories", items: parseReferenceList(fields.items, categoriesMaxResults) };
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
      renamedReplacementsCount: fields.renamedReplacementsCount as number,
      replacements,
      stock,
      stockDetails,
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
  return invalid();
}

export function validateProductEditResponse(request: ProductEditRequest, result: ProductEditResult): void {
  if (request.action !== result.action) {
    throw new NomenclatureError(400, "invalid_product_edit", "Ответ 1С не соответствует запросу редактирования товара.");
  }
  if (request.action === "update" && result.action === "update" && result.productId !== request.productId) {
    throw new NomenclatureError(400, "invalid_product_edit", "Ответ 1С относится к другой карточке товара.");
  }
  if ((request.action === "getBrand" && result.action === "getBrand"
    || request.action === "updateBrand" && result.action === "updateBrand")
    && result.brandId !== request.brandId) {
    throw new NomenclatureError(400, "invalid_product_edit", "Ответ 1С относится к другому бренду.");
  }
}
