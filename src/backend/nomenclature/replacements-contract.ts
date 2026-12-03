import { NomenclatureError, objectFields, parseUuid } from "./contract.ts";
import { parseStockDetails, type StockDetails } from "./stock-details.ts";

export const replacementSearchMaxResults = 30;
export const replacementLinkMaxItems = 50;

export type ReplacementsRequest =
  | { action: "search"; query: string; excludeId?: string }
  | { action: "add"; productId: string; targetId: string; chain: boolean; actionId: string }
  | { action: "remove"; productId: string; targetId: string; actionId: string }
  | { action: "link"; productIds: string[]; chain: boolean; actionId: string };

export interface ReplacementItem {
  id: string;
  name: string;
  article: string;
  brand: string;
  automatic?: boolean;
}

export interface ReplacementSearchCandidate {
  id: string;
  name: string;
  article: string;
  brand: string;
}

export type ReplacementsResult =
  | { action: "search"; items: ReplacementSearchCandidate[] }
  | {
    action: "add";
    productId: string;
    ok: boolean;
    error?: string;
    linkedCount?: number;
    replacements?: ReplacementItem[];
    stock?: number;
    stockDetails?: StockDetails;
  }
  | {
    action: "remove";
    productId: string;
    ok: boolean;
    error?: string;
    replacements?: ReplacementItem[];
    stock?: number;
    stockDetails?: StockDetails;
  }
  | {
    action: "link";
    ok: boolean;
    error?: string;
    linkedCount?: number;
  };

const invalid = (message = "Некорректные данные взаимозаменяемых товаров."): never => {
  throw new NomenclatureError(400, "invalid_replacements", message);
};

const text = (value: unknown, max: number, allowEmpty = true): string => {
  if (typeof value !== "string" || value.length > max || /[\u0000-\u001f\u007f-\u009f]/.test(value)) return invalid();
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) return invalid();
  return trimmed;
};

const nonNegativeNumber = (value: unknown, max = 1e15): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) return invalid();
  return value;
};

export function parseReplacementSearchRequest(params: URLSearchParams): Extract<ReplacementsRequest, { action: "search" }> {
  const allowed = ["q", "exclude"];
  if ([...params.keys()].some((key) => !allowed.includes(key)) || allowed.some((key) => params.getAll(key).length > 1)) {
    throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
  }
  const raw = params.get("q") ?? "";
  if (raw.length > 100 || /[\u0000-\u001f\u007f-\u009f]/.test(raw)) {
    throw new NomenclatureError(400, "invalid_replacements", "Поиск должен содержать не более 100 символов без переносов строк.");
  }
  const query = raw.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
  if (!query || query.length > 100) {
    throw new NomenclatureError(400, "invalid_replacements", "Введите текст или артикул для поиска товара.");
  }
  const exclude = params.get("exclude");
  return exclude === null ? { action: "search", query } : { action: "search", query, excludeId: parseUuid(exclude) };
}

export function parseAddReplacementInput(productId: string, body: unknown): { productId: string; targetId: string; chain: boolean } {
  const normalizedProduct = parseUuid(productId);
  const fields = objectFields(body, ["targetId", "chain"]);
  const targetId = parseUuid(fields.targetId);
  if (targetId === normalizedProduct) {
    throw new NomenclatureError(400, "invalid_replacements", "Нельзя добавить товар взаимозаменяемым к самому себе.");
  }
  const chain = fields.chain === undefined ? true : fields.chain;
  if (typeof chain !== "boolean") {
    throw new NomenclatureError(400, "invalid_replacements", "Некорректный параметр объединения по цепочке.");
  }
  return { productId: normalizedProduct, targetId, chain };
}

export function parseRemoveReplacementIds(productId: string, targetId: string): { productId: string; targetId: string } {
  const normalizedProduct = parseUuid(productId);
  const normalizedTarget = parseUuid(targetId);
  if (normalizedProduct === normalizedTarget) {
    throw new NomenclatureError(400, "invalid_replacements", "Некорректная пара взаимозаменяемых товаров.");
  }
  return { productId: normalizedProduct, targetId: normalizedTarget };
}

export function parseLinkReplacementsInput(body: unknown): { productIds: string[]; chain: boolean } {
  const fields = objectFields(body, ["productIds", "chain"]);
  if (!Array.isArray(fields.productIds)) {
    throw new NomenclatureError(400, "invalid_replacements", "Укажите список товаров для объединения.");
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
  if (productIds.length < 2) {
    throw new NomenclatureError(400, "invalid_replacements", "Выделите как минимум два разных товара.");
  }
  if (productIds.length > replacementLinkMaxItems) {
    throw new NomenclatureError(400, "invalid_replacements", `За один раз можно связать не более ${replacementLinkMaxItems} товаров.`);
  }
  const chain = fields.chain === undefined ? true : fields.chain;
  if (typeof chain !== "boolean") {
    throw new NomenclatureError(400, "invalid_replacements", "Некорректный параметр объединения по цепочке.");
  }
  return { productIds, chain };
}

function parseReplacementRow(value: unknown, allowAutomatic: boolean): ReplacementItem {
  const row = objectFields(value, allowAutomatic ? ["id", "name", "article", "brand", "automatic"] : ["id", "name", "article", "brand"]);
  const id = parseUuid(row.id);
  const name = text(row.name, 500, false);
  const article = text(row.article, 100, true);
  const brand = text(row.brand, 150, true);
  let automatic: boolean | undefined;
  if (allowAutomatic && row.automatic !== undefined) {
    if (typeof row.automatic !== "boolean") return invalid();
    automatic = row.automatic;
  }
  return {
    id,
    name,
    article,
    brand,
    ...(automatic === undefined ? {} : { automatic }),
  };
}

export function parseReplacementsResult(value: unknown): ReplacementsResult {
  const fields = objectFields(value, ["action", "items", "productId", "ok", "error", "linkedCount", "replacements", "stock", "stockDetails"]);
  const action = fields.action;
  if (action === "search") {
    if (fields.productId !== undefined || fields.ok !== undefined || fields.error !== undefined
      || fields.linkedCount !== undefined || fields.replacements !== undefined
      || fields.stock !== undefined || fields.stockDetails !== undefined
      || !Array.isArray(fields.items) || fields.items.length > replacementSearchMaxResults) {
      return invalid();
    }
    const seen = new Set<string>();
    const items = fields.items.map((item) => {
      const parsed = parseReplacementRow(item, false);
      if (seen.has(parsed.id)) return invalid();
      seen.add(parsed.id);
      return parsed;
    });
    return { action: "search", items };
  }
  if (action === "add" || action === "remove") {
    if (fields.items !== undefined || typeof fields.ok !== "boolean") return invalid();
    const productId = parseUuid(fields.productId);
    if (!fields.ok) {
      if (fields.replacements !== undefined || fields.stock !== undefined || fields.stockDetails !== undefined || fields.linkedCount !== undefined) {
        return invalid();
      }
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action, productId, ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    if (!Array.isArray(fields.replacements) || fields.replacements.length > 10000) return invalid();
    const seen = new Set<string>();
    const replacements = fields.replacements.map((item) => {
      const parsed = parseReplacementRow(item, true);
      if (seen.has(parsed.id) || parsed.id === productId) return invalid();
      seen.add(parsed.id);
      return parsed;
    });
    const stock = nonNegativeNumber(fields.stock);
    const stockDetails = parseStockDetails(fields.stockDetails, stock, invalid);
    if (action === "add") {
      if (fields.linkedCount !== undefined && (!Number.isSafeInteger(fields.linkedCount) || Number(fields.linkedCount) < 0 || Number(fields.linkedCount) > 100000)) {
        return invalid();
      }
      return {
        action: "add",
        productId,
        ok: true,
        ...(fields.linkedCount === undefined ? {} : { linkedCount: fields.linkedCount as number }),
        replacements,
        stock,
        stockDetails,
      };
    }
    if (fields.linkedCount !== undefined) return invalid();
    return { action: "remove", productId, ok: true, replacements, stock, stockDetails };
  }
  if (action === "link") {
    if (fields.items !== undefined || fields.productId !== undefined || fields.replacements !== undefined
      || fields.stock !== undefined || fields.stockDetails !== undefined || typeof fields.ok !== "boolean") {
      return invalid();
    }
    if (!fields.ok) {
      if (fields.linkedCount !== undefined && fields.linkedCount !== 0) return invalid();
      const error = fields.error === undefined ? "" : text(fields.error, 500, true);
      return { action: "link", ok: false, ...(error ? { error } : {}) };
    }
    if (fields.error !== undefined && fields.error !== "" && fields.error !== null) return invalid();
    if (!Number.isSafeInteger(fields.linkedCount) || Number(fields.linkedCount) < 2 || Number(fields.linkedCount) > 100000) {
      return invalid();
    }
    return { action: "link", ok: true, linkedCount: fields.linkedCount as number };
  }
  return invalid();
}

export function validateReplacementsResponse(request: ReplacementsRequest, result: ReplacementsResult): void {
  if (request.action !== result.action) {
    throw new NomenclatureError(400, "invalid_replacements", "Ответ 1С не соответствует запросу взаимозаменяемых товаров.");
  }
  if ((request.action === "add" || request.action === "remove")
    && (result.action === "add" || result.action === "remove")
    && result.productId !== request.productId) {
    throw new NomenclatureError(400, "invalid_replacements", "Ответ 1С относится к другой карточке товара.");
  }
  if (request.action === "search" && result.action === "search" && request.excludeId
    && result.items.some((item) => item.id === request.excludeId)) {
    throw new NomenclatureError(400, "invalid_replacements", "В результатах поиска присутствует исходный товар.");
  }
}
