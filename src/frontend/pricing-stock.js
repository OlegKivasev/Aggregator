const batchSize = 64;
const keyOf = (article, brand) => JSON.stringify([article, brand]);

export function createPricingStockLookup(onMatches) {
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
    try {
      const response = await fetch("/api/search/local-stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Stock lookup unavailable");
      const { available } = await response.json();
      if (request !== controller) return;
      for (const { article, brand, kind } of available) {
        const key = keyOf(article, brand);
        if (checked.get(key) !== null || (kind !== "original" && kind !== "replacement")) continue;
        checked.set(key, kind);
        hasMatches = true;
      }
    } catch {
      if (request === controller) {
        unavailable = true;
        pending.clear();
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
      const article = offer.article.trim().toUpperCase();
      const brand = typeof offer.brand === "string" ? offer.brand.trim().toUpperCase() : "";
      if (!/[A-ZА-ЯЁ0-9]/iu.test(article) || article.length > 100 || brand.length > 150
        || /[\u0000-\u001f\u007f-\u009f]/u.test(article + brand)) return;
      const key = keyOf(article, brand);
      offerKeys.set(offer, key);
      if (unavailable || checked.has(key) || pending.has(key)) return;
      pending.set(key, { article, brand });
      schedule();
    },
    get(offer) {
      return checked.get(offerKeys.get(offer));
    },
    reset() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      request?.abort();
      request = null;
      pending.clear();
      checked.clear();
      offerKeys = new WeakMap();
      unavailable = false;
    },
  };
}
