import { compactArticleKey } from "../article-search-variants.ts";
import { reconciliationArticleKey } from "./supplier-order-reconciliation.ts";

export interface ImportCheckItem {
  article: string;
  brand: string;
  quantity: number;
}

export interface ImportCheckOrder {
  id: string;
  counterpartyId: string;
  date: string;
  items: ImportCheckItem[];
}

export interface OnecReconcileCounterparty {
  id: string | null;
  name: string;
  items: {
    article: string;
    brand: string;
    title: string;
    quantity: number;
    brandAliases: string;
  }[];
}

const compact = (value: string) => compactArticleKey(value);
const EPSILON = 1e-8;

interface CounterpartyPool {
  aliases: Map<string, Set<string>>;
  articles: Map<string, Map<string, number>>;
}

function buildPools(counterparties: readonly OnecReconcileCounterparty[]): Map<string, CounterpartyPool> {
  const pools = new Map<string, CounterpartyPool>();
  for (const cp of counterparties) {
    if (!cp.id) continue;
    const aliases = new Map<string, Set<string>>();
    const articles = new Map<string, Map<string, number>>();
    for (const item of cp.items) {
      if (!(item.quantity > EPSILON)) continue;
      const artKey = reconciliationArticleKey(item.article);
      if (!artKey) continue;
      const brandKey = compact(item.brand);
      if (brandKey) {
        for (const raw of [item.brand, ...item.brandAliases.split(/[,;\r\n]+/u)]) {
          const alias = compact(raw);
          if (!alias) continue;
          let targets = aliases.get(alias);
          if (!targets) aliases.set(alias, targets = new Set());
          targets.add(brandKey);
        }
      }
      let brands = articles.get(artKey);
      if (!brands) articles.set(artKey, brands = new Map());
      brands.set(brandKey, (brands.get(brandKey) ?? 0) + item.quantity);
    }
    pools.set(cp.id.toLowerCase(), { aliases, articles });
  }
  return pools;
}

function findMatchingBrandBucket(
  pool: CounterpartyPool,
  artKey: string,
  rawBrand: string,
  requiredQty: number,
  allowSingleBucketFallback: boolean,
): string | null {
  const brands = pool.articles.get(artKey);
  if (!brands || brands.size === 0) return null;

  const brand = compact(rawBrand);
  const candidates: string[] = [];

  if (brand) {
    if (brands.has(brand)) candidates.push(brand);
    const aliasTargets = pool.aliases.get(brand);
    if (aliasTargets) {
      for (const target of aliasTargets) {
        if (target !== brand && brands.has(target)) candidates.push(target);
      }
    }
  }
  if (brands.has("") && !candidates.includes("")) {
    candidates.push("");
  }

  for (const key of candidates) {
    const available = brands.get(key) ?? 0;
    if (available + EPSILON >= requiredQty) return key;
  }

  if (allowSingleBucketFallback) {
    const activeKeys = [...brands.entries()]
      .filter(([, avail]) => avail + EPSILON >= requiredQty)
      .map(([key]) => key);
    if (activeKeys.length === 1) return activeKeys[0];
  }

  return null;
}

function subtractRegistryOrder(pool: CounterpartyPool, order: ImportCheckOrder): void {
  for (const item of order.items) {
    if (!(item.quantity > EPSILON)) continue;
    const artKey = reconciliationArticleKey(item.article);
    if (!artKey) continue;
    const bucket = findMatchingBrandBucket(pool, artKey, item.brand, 0, true);
    if (bucket === null) continue;
    const brands = pool.articles.get(artKey);
    if (!brands) continue;
    const next = Math.max(0, (brands.get(bucket) ?? 0) - item.quantity);
    brands.set(bucket, next);
  }
}

export function matchOrdersAgainstOnecReconcile(
  orders: readonly ImportCheckOrder[],
  registryImportedIds: ReadonlySet<string>,
  onecCounterparties: readonly OnecReconcileCounterparty[],
  periodFrom: string,
  periodTo: string,
): string[] {
  if (!orders.length || !onecCounterparties.length) return [];
  const pools = buildPools(onecCounterparties);
  if (!pools.size) return [];

  // 1. Deduct quantities of orders already known to be imported in this period so they cannot falsely cover duplicates.
  for (const order of orders) {
    if (!registryImportedIds.has(order.id.toLowerCase())) continue;
    if (order.date && (order.date < periodFrom || order.date > periodTo)) continue;
    const pool = pools.get(order.counterpartyId.toLowerCase());
    if (pool) subtractRegistryOrder(pool, order);
  }

  // 2. Evaluate remaining candidate orders chronologically (oldest first) against remaining 1C quantity pools.
  const candidates = orders
    .filter((order) => !registryImportedIds.has(order.id.toLowerCase()) && order.items.length > 0)
    .sort((a, b) => (a.date || "").localeCompare(b.date || "") || a.id.localeCompare(b.id));

  const matchedIds: string[] = [];
  for (const order of candidates) {
    if (order.date && (order.date < periodFrom || order.date > periodTo)) continue;
    const pool = pools.get(order.counterpartyId.toLowerCase());
    if (!pool) continue;

    // Aggregate items by normalized article+brand within the same order first
    const deductions: { artKey: string; bucket: string; qty: number }[] = [];
    let allCovered = true;
    for (const item of order.items) {
      if (!(item.quantity > EPSILON)) continue;
      const artKey = reconciliationArticleKey(item.article);
      if (!artKey) {
        allCovered = false;
        break;
      }
      const bucket = findMatchingBrandBucket(pool, artKey, item.brand, item.quantity, true);
      if (bucket === null) {
        allCovered = false;
        break;
      }
      // Tentatively deduct immediately so duplicate articles inside one order don't double-spend
      const brands = pool.articles.get(artKey)!;
      brands.set(bucket, Math.max(0, (brands.get(bucket) ?? 0) - item.quantity));
      deductions.push({ artKey, bucket, qty: item.quantity });
    }

    if (allCovered && deductions.length > 0) {
      matchedIds.push(order.id.toLowerCase());
    } else {
      // Roll back tentative deductions
      for (const d of deductions) {
        const brands = pool.articles.get(d.artKey);
        if (brands) brands.set(d.bucket, (brands.get(d.bucket) ?? 0) + d.qty);
      }
    }
  }

  return matchedIds;
}
