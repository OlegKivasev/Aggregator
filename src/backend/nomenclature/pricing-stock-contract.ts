import { NomenclatureError, objectFields } from "./contract.ts";

const batchSize = 64;

export interface PricingStockItem { article: string; brand: string }
export interface PricingStockMatch { index: number; kind: "original" | "replacement" }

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
    if (!/[A-ZА-ЯЁ0-9]/u.test(item.article) || item.article.length > 100 || item.brand.length > 150) throw invalid();
    unique.set(JSON.stringify([item.article, item.brand]), item);
  }
  return [...unique.keys()].sort().map((key) => unique.get(key)!);
}

export function parsePricingStockMatches(value: unknown): PricingStockMatch[] {
  if (!Array.isArray(value) || value.length > batchSize) throw invalid();
  const indices = new Set<number>();
  return value.map((item): PricingStockMatch => {
    const { index, kind } = objectFields(item, ["index", "kind"]);
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= batchSize
      || indices.has(index) || kind !== "original" && kind !== "replacement") throw invalid();
    indices.add(index);
    return { index, kind };
  }).sort((left, right) => left.index - right.index);
}
