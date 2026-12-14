import { compactStockText, pricingStockKey } from "../../frontend/pricing-stock-key.js";
import { NomenclatureError, objectFields } from "./contract.ts";

const batchSize = 64;

export type PricingStockKind = "original" | "replacement";
export interface PricingStockItem { article: string; brand: string }
export interface PricingStockMatch { index: number; kind: PricingStockKind; quantity?: number }

function invalid() {
  return new NomenclatureError(400, "invalid_pricing_stock", "Некорректный пакет проверки наличия.");
}

export function parsePricingStockItems(value: unknown): PricingStockItem[] {
  const { items } = objectFields(value, ["items"]);
  if (!Array.isArray(items) || items.length < 1 || items.length > batchSize) throw invalid();
  const unique = new Map<string, PricingStockItem>();
  for (const value of items) {
    const { article, brand } = objectFields(value, ["article", "brand"]);
    if (typeof article !== "string" || typeof brand !== "string" || /[\u0000-\u001f\u007f-\u009f]/u.test(article + brand)) throw invalid();
    const item = { article: article.trim().toUpperCase(), brand: brand.trim().toUpperCase() };
    if (!compactStockText(item.article) || item.article.length > 100 || item.brand.length > 150) throw invalid();
    const key = pricingStockKey(item.article, item.brand);
    // Retain a raw representative for the exact lookup of older 1C records.
    if (!unique.has(key)) unique.set(key, item);
  }
  return [...unique.keys()].sort().map((key) => unique.get(key)!);
}

export function parsePricingStockMatches(value: unknown): PricingStockMatch[] {
  if (!Array.isArray(value) || value.length > batchSize) throw invalid();
  const indices = new Set<number>();
  const matches: PricingStockMatch[] = [];
  for (const item of value) {
    const { index, kind, quantity } = objectFields(item, ["index", "kind", "quantity"]);
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= batchSize
      || indices.has(index) || (kind !== "original" && kind !== "replacement" && kind !== "oem")) throw invalid();
    if (quantity !== undefined && (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 0)) throw invalid();
    indices.add(index);
    // Drop legacy OEM-only matches from older 1C workers; pricing stock highlights only direct stock and replacements.
    if (kind === "oem") continue;
    matches.push(quantity === undefined ? { index, kind } : { index, kind, quantity });
  }
  return matches.sort((left, right) => left.index - right.index);
}
