import { compactStockText, pricingStockKey } from "./pricing-stock-key.js";

const batchSize = 64;

export function createPricingStockLookup(onMatches, onUnavailable) {
  const pending = new Map();
  const checked = new Map();
  let offerKeys = new WeakMap();
  let timer = null;
  let request = null;
  let unavailable = false;

  const flush = async () => {
    timer = null;
    const items = [];
    for (const [key, item] of pending) {
      pending.delete(key);
      checked.set(key, null);
      items.push(item);
      if (items.length === batchSize) break;
    }
    const controller = new AbortController();
    request = controller;
    let hasMatches = false;
    let failureMessage = "Остатки 1С не проверены";
    try {
      const response = await fetch("/api/search/local-stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        if (error?.code === "stock_unsupported") failureMessage = "Для проверки остатков обновите обработчик 1С";
        throw new Error("Stock lookup unavailable");
      }
      const { available } = await response.json();
      if (request !== controller) return;
      for (const { article, brand, kind, quantity } of available) {
        const key = pricingStockKey(article, brand);
        if (checked.get(key) !== null || (kind !== "original" && kind !== "replacement" && kind !== "oem")) continue;
        const normalizedQuantity = typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0 ? quantity : null;
        checked.set(key, { kind, quantity: normalizedQuantity });
        hasMatches = true;
      }
    } catch {
      if (request === controller) {
        unavailable = true;
        pending.clear();
        onUnavailable(failureMessage);
      }
    } finally {
      if (request === controller) {
        request = null;
        if (pending.size) schedule();
      }
    }
    if (!controller.signal.aborted && hasMatches) onMatches();
  };

  // Coalesce consecutive events from several suppliers without delaying their stream.
  const schedule = () => {
    if (timer === null && request === null) timer = setTimeout(flush, 50);
  };

  return {
    add(offer) {
      if (typeof offer?.article !== "string") return;
      const article = offer.article.trim();
      const brand = typeof offer.brand === "string" ? offer.brand.trim() : "";
      if (!compactStockText(article) || article.length > 100 || brand.length > 150
        || /[\u0000-\u001f\u007f-\u009f]/u.test(article + brand)) return;
      const key = pricingStockKey(article, brand);
      offerKeys.set(offer, key);
      if (unavailable || checked.has(key) || pending.has(key)) return;
      pending.set(key, { article, brand });
      schedule();
    },
    get(offer) {
      return checked.get(offerKeys.get(offer))?.kind ?? null;
    },
    getQuantity(offer) {
      return checked.get(offerKeys.get(offer))?.quantity ?? null;
    },
    reset() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      request?.abort();
      request = null;
      pending.clear();
      checked.clear();
      offerKeys = new WeakMap();
      if (unavailable) onUnavailable("");
      unavailable = false;
    },
  };
}
