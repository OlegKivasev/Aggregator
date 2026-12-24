// ============================================================================
// Shared Product Card Helpers (PC & Mobile/Tablet UI Kits)
// - Global Client Price preference (server-backed via /api/ui-preferences/product-card-price)
// - Clean Stock summary (no redundant self-card inside "Оригинал")
// - Informative Visual Sales History (KPI strip + monthly bar chart)
// ============================================================================

const qtyFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const moneyFmt = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthFullFmt = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });
const monthShortFmt = new Intl.DateTimeFormat("ru-RU", { month: "short", timeZone: "UTC" });

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function formatMoneyValue(row) {
  if (row?.amount == null || !Number.isFinite(Number(row.amount))) return "—";
  const formatted = moneyFmt.format(Number(row.amount));
  const cur = row.currency;
  if (!cur || cur === "RUB") return `${formatted} ₽`;
  if (cur === "XXX") return formatted;
  return `${formatted} ${cur}`;
}

export function formatUnitQty(count, unit = "") {
  const num = Number(count);
  if (!Number.isFinite(num)) return "—";
  return [qtyFmt.format(num), unit].filter(Boolean).join(" ");
}

export function formatCompactQty(count) {
  const num = Number(count);
  if (!Number.isFinite(num)) return "—";
  return qtyFmt.format(num);
}

// ============================================================================
// Global Client Price Preference (cached once per session, 0 extra requests)
// ============================================================================
let cachedPricePref = null;
let inflightPricePref = null;

const EMPTY_PRICE_PREF = {
  clientPriceTypeId: null,
  clientPriceTypeName: null,
  cashPriceTypeId: null,
  cashPriceTypeName: null,
};

export function getCachedProductCardPricePref() {
  return cachedPricePref;
}

export function setCachedProductCardPricePref(pref) {
  cachedPricePref = {
    clientPriceTypeId: typeof pref?.clientPriceTypeId === "string" && pref.clientPriceTypeId.trim()
      ? pref.clientPriceTypeId.trim()
      : null,
    clientPriceTypeName: typeof pref?.clientPriceTypeName === "string" && pref.clientPriceTypeName.trim()
      ? pref.clientPriceTypeName.trim()
      : null,
    cashPriceTypeId: typeof pref?.cashPriceTypeId === "string" && pref.cashPriceTypeId.trim()
      ? pref.cashPriceTypeId.trim()
      : null,
    cashPriceTypeName: typeof pref?.cashPriceTypeName === "string" && pref.cashPriceTypeName.trim()
      ? pref.cashPriceTypeName.trim()
      : null,
  };
  return cachedPricePref;
}

export async function loadProductCardPricePref({ force = false, signal } = {}) {
  if (!force && cachedPricePref) return cachedPricePref;
  if (!force && inflightPricePref) return inflightPricePref;
  const run = (async () => {
    try {
      const response = await fetch("/api/ui-preferences/product-card-price", {
        cache: "no-store",
        signal,
      });
      if (!response.ok) return cachedPricePref ?? { ...EMPTY_PRICE_PREF };
      const data = await response.json().catch(() => null);
      if (data && typeof data === "object") {
        return setCachedProductCardPricePref(data);
      }
      return cachedPricePref ?? { ...EMPTY_PRICE_PREF };
    } catch {
      return cachedPricePref ?? { ...EMPTY_PRICE_PREF };
    } finally {
      inflightPricePref = null;
    }
  })();
  inflightPricePref = run;
  return run;
}

export async function saveProductCardPricePref(
  { clientPriceTypeId, clientPriceTypeName, cashPriceTypeId, cashPriceTypeName },
  { signal } = {},
) {
  const response = await fetch("/api/ui-preferences/product-card-price", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientPriceTypeId: clientPriceTypeId || null,
      clientPriceTypeName: clientPriceTypeName || null,
      cashPriceTypeId: cashPriceTypeId || null,
      cashPriceTypeName: cashPriceTypeName || null,
    }),
    cache: "no-store",
    signal,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось сохранить настройку клиентской цены.");
  }
  const saved = setCachedProductCardPricePref(payload);
  document.dispatchEvent(new CustomEvent("aggregator-product-card-price-pref-changed", { detail: saved }));
  return saved;
}

export function canConfigureGlobalClientPrice() {
  const auth = window.aggregatorAuthState;
  if (!auth?.enabled) return true;
  return auth.user?.isAdmin === true;
}

export function findPurchasePriceRow(card) {
  const rows = Array.isArray(card?.prices) ? card.prices : [];
  const defaultPurchaseId = Array.isArray(card?.defaultPriceTypes) ? card.defaultPriceTypes[0] : null;
  if (defaultPurchaseId) {
    const byId = rows.find((r) => r && r.primary && r.typeId === defaultPurchaseId)
      || rows.find((r) => r && r.typeId === defaultPurchaseId);
    if (byId && /закупоч/i.test(String(byId.name ?? ""))) return byId;
  }
  return rows.find((r) => r && r.primary && /закупоч/i.test(String(r.name ?? "")))
    || rows.find((r) => r && /закупоч/i.test(String(r.name ?? "")))
    || null;
}

/**
 * Resolves the single Client Price + Purchase Price + All Prices list for a card.
 * Uses the global admin-configured client price type when available, falling back
 * to "Розничная 40%" -> default retail price -> first non-purchase price.
 */
export function resolveCardPrices(card, pref = cachedPricePref) {
  const rows = Array.isArray(card?.prices) ? card.prices : [];
  const types = new Map((card?.priceTypes ?? []).map(({ id, name }) => [id, name]));
  const primaryById = new Map();
  const primaryByName = new Map();

  for (const row of rows) {
    if (!row) continue;
    const id = row.typeId ?? row.name;
    if (id && row.name && !types.has(id)) types.set(id, row.name);
    if (row.primary) {
      if (id && !primaryById.has(id)) primaryById.set(id, row);
      const lowName = String(row.name ?? "").trim().toLocaleLowerCase("ru-RU");
      if (lowName && !primaryByName.has(lowName)) primaryByName.set(lowName, row);
    }
  }

  const purchaseRow = findPurchasePriceRow(card);
  const purchaseId = purchaseRow ? (purchaseRow.typeId ?? purchaseRow.name) : null;

  const resolveByPref = (prefId, prefName) => {
    if (prefId) {
      if (primaryById.has(prefId)) {
        return { row: primaryById.get(prefId), typeId: prefId };
      }
      if (types.has(prefId)) {
        return {
          row: { typeId: prefId, name: types.get(prefId), amount: null, currency: "RUB", primary: true },
          typeId: prefId,
        };
      }
    }
    if (prefName) {
      const lowTarget = prefName.trim().toLocaleLowerCase("ru-RU");
      if (primaryByName.has(lowTarget)) {
        const found = primaryByName.get(lowTarget);
        return { row: found, typeId: found.typeId ?? found.name };
      }
      for (const [id, name] of types) {
        if (String(name).trim().toLocaleLowerCase("ru-RU") === lowTarget) {
          return {
            row: primaryById.get(id) ?? { typeId: id, name, amount: null, currency: "RUB", primary: true },
            typeId: id,
          };
        }
      }
    }
    return { row: null, typeId: null };
  };

  let clientRow = null;
  let resolvedClientTypeId = null;

  // 1. Admin-configured global client price type (Card / default payment)
  const prefClient = resolveByPref(pref?.clientPriceTypeId, pref?.clientPriceTypeName);
  clientRow = prefClient.row;
  resolvedClientTypeId = prefClient.typeId;

  // 2. Smart default when not yet configured: "Розничная 40%" -> defaultPriceTypes non-purchase -> first non-purchase
  if (!clientRow) {
    const retail40 = [...primaryById.values()].find((r) => /рознич.*40\s*%/i.test(String(r.name ?? "")));
    if (retail40) {
      clientRow = retail40;
      resolvedClientTypeId = retail40.typeId ?? retail40.name;
    }
  }
  if (!clientRow && Array.isArray(card?.defaultPriceTypes)) {
    for (const defId of card.defaultPriceTypes) {
      if (!defId || defId === purchaseId) continue;
      if (primaryById.has(defId)) {
        clientRow = primaryById.get(defId);
        resolvedClientTypeId = defId;
        break;
      }
    }
  }
  if (!clientRow) {
    const firstNonPurchase = [...primaryById.values()].find((r) => {
      const id = r.typeId ?? r.name;
      return id !== purchaseId && !/закупоч/i.test(String(r.name ?? ""));
    });
    if (firstNonPurchase) {
      clientRow = firstNonPurchase;
      resolvedClientTypeId = firstNonPurchase.typeId ?? firstNonPurchase.name;
    }
  }
  if (!clientRow && rows.length) {
    clientRow = rows.find((r) => r.primary) || rows[0];
    resolvedClientTypeId = clientRow?.typeId ?? clientRow?.name ?? null;
  }

  // 3. Cash client price ("Наличные": admin-configured -> "Розничная цена" / "Розничная 35%", excluding cardless/безнал)
  let cashRow = null;
  let resolvedCashTypeId = null;
  const prefCash = resolveByPref(pref?.cashPriceTypeId, pref?.cashPriceTypeName);
  cashRow = prefCash.row;
  resolvedCashTypeId = prefCash.typeId;

  const clientKey = clientRow ? (clientRow.typeId ?? clientRow.name) : null;
  if (!cashRow) {
    const candidates = [...primaryById.values()].filter((r) => {
      const id = r.typeId ?? r.name;
      const nm = String(r.name ?? "").trim();
      return id !== purchaseId && id !== clientKey && !/закупоч|безналич/i.test(nm);
    });
    const exactRetail = candidates.find((r) => /^розничная\s+цена$/i.test(String(r.name ?? "").trim()))
      || candidates.find((r) => /рознич.*35\s*%/i.test(String(r.name ?? "")))
      || candidates.find((r) => /^розничная\b/i.test(String(r.name ?? "").trim()) && !/%/.test(String(r.name ?? "")));
    if (exactRetail) {
      cashRow = exactRetail;
      resolvedCashTypeId = exactRetail.typeId ?? exactRetail.name;
    }
  }

  const computeMarkup = (targetRow) => {
    if (
      targetRow?.amount != null && Number(targetRow.amount) > 0
      && purchaseRow?.amount != null && Number(purchaseRow.amount) > 0
      && (targetRow.typeId ?? targetRow.name) !== purchaseId
    ) {
      return Math.round(((Number(targetRow.amount) - Number(purchaseRow.amount)) / Number(purchaseRow.amount)) * 100);
    }
    return null;
  };

  const markupPercent = computeMarkup(clientRow);
  const cashMarkupPercent = computeMarkup(cashRow);
  const cashKey = cashRow ? (cashRow.typeId ?? cashRow.name) : null;
  const hasCashToggle = Boolean(cashRow && clientRow && cashKey !== clientKey);

  const priceTypes = [...types.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), "ru"));

  return {
    clientRow,
    cashRow,
    purchaseRow,
    markupPercent,
    cashMarkupPercent,
    hasCashToggle,
    allRows: rows,
    priceTypes,
    resolvedClientTypeId,
    resolvedCashTypeId,
    hasCharacteristics: rows.some((r) => Boolean(r?.characteristic && String(r.characteristic).trim())),
  };
}

// ============================================================================
// Read-only 1C Barcode Lookup (resolves barcode without mutating 1C!)
// ============================================================================
export async function lookupProductByBarcode(barcode, signal) {
  const startRes = await fetch("/api/nomenclature/lookups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ barcode }),
    cache: "no-store",
    signal,
  });
  const startPayload = await startRes.json().catch(() => null);
  if (!startRes.ok) {
    throw new Error(typeof startPayload?.message === "string" ? startPayload.message : "Не удалось начать поиск по штрихкоду.");
  }
  let lookup = startPayload?.lookup;
  if (!lookup?.id) throw new Error("Некорректный ответ поиска по штрихкоду.");

  const deadline = Date.now() + 30_000;
  try {
    while ((lookup.status === "pending" || lookup.status === "leased") && Date.now() < deadline) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 250);
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        }, { once: true });
      });
      const pollRes = await fetch(`/api/nomenclature/lookups/${encodeURIComponent(lookup.id)}`, {
        cache: "no-store",
        signal,
      });
      const pollPayload = await pollRes.json().catch(() => null);
      if (!pollRes.ok) {
        throw new Error(typeof pollPayload?.message === "string" ? pollPayload.message : "Не удалось получить товар из 1С.");
      }
      lookup = pollPayload?.lookup;
      if (!lookup) throw new Error("Некорректный ответ поиска по штрихкоду.");
    }
  } catch (error) {
    if (signal?.aborted && lookup?.id) {
      void fetch(`/api/nomenclature/lookups/${encodeURIComponent(lookup.id)}`, { method: "DELETE", keepalive: true }).catch(() => {});
    }
    throw error;
  }
  if (lookup.status === "pending" || lookup.status === "leased") {
    void fetch(`/api/nomenclature/lookups/${encodeURIComponent(lookup.id)}`, { method: "DELETE", keepalive: true }).catch(() => {});
    throw new Error("1С не ответила вовремя при поиске по штрихкоду.");
  }
  if (lookup.status === "error") {
    throw new Error(lookup.error || "Ошибка поиска товара по штрихкоду в 1С.");
  }
  const uniqueById = new Map();
  for (const item of Array.isArray(lookup.products) ? lookup.products : []) {
    if (item?.id && !uniqueById.has(item.id)) {
      uniqueById.set(item.id, {
        id: item.id,
        name: item.name || "",
        article: "",
        brand: "",
      });
    }
  }
  return { status: lookup.status, items: [...uniqueById.values()] };
}

// ============================================================================
// Clean Stock Summary Renderer (NEVER duplicates current product card!)
// ============================================================================
export function renderCardStockBody({
  container,
  total = 0,
  details = null,
  unit = "",
  incoming = null,
  incomingUrl = null,
  incomingPopover = null,
  productRef = null,
  pageUrl = "",
  relatedUrl = null,
  renderReplacementLink = null,
}) {
  container.replaceChildren();
  const originalQty = typeof details?.original === "number" ? details.original : Number(total) || 0;
  const availReplacements = Array.isArray(details?.replacements)
    ? details.replacements.filter((line) => Number(line?.quantity) > 0)
    : [];
  const replacementsQty = Math.round(availReplacements.reduce((sum, l) => sum + Number(l.quantity || 0), 0) * 1000) / 1000;

  // Top headline row: hero quantity + clear availability status + replacements pill
  const heroRow = el("div", undefined, "pcard-stock-hero");
  const mainStat = el("div", undefined, "pcard-stock-hero__main");
  const valueEl = el("span", originalQty > 0 ? formatUnitQty(originalQty, unit) : "0", "pcard-stock-hero__qty");
  if (originalQty <= 0) valueEl.classList.add("is-zero");
  mainStat.append(valueEl);

  const badges = el("div", undefined, "pcard-stock-hero__badges");
  if (originalQty > 0) {
    badges.append(el("span", "В наличии", "pcard-stock-pill pcard-stock-pill--ok"));
  } else {
    badges.append(el("span", "Нет в наличии", "pcard-stock-pill pcard-stock-pill--empty"));
  }
  if (replacementsQty > 0) {
    const label = originalQty > 0
      ? `+ ${formatUnitQty(replacementsQty, unit)} в заменах`
      : `В заменах: ${formatUnitQty(replacementsQty, unit)}`;
    badges.append(el("span", label, "pcard-stock-pill pcard-stock-pill--repl"));
  }
  heroRow.append(mainStat, badges);
  container.append(heroRow);

  // Incoming pills (if any)
  const incomingEntries = Object.entries(incoming ?? {}).filter(([, val]) => Number(val) > 0);
  if (incomingEntries.length) {
    const incRow = el("div", undefined, "pcard-stock-incoming");
    for (const [side, value] of incomingEntries) {
      const labelText = side === "original"
        ? `К поступлению: ${formatUnitQty(value, unit)}`
        : `Замены к поступлению: ${formatUnitQty(value, unit)}`;
      if (incomingUrl && incomingPopover && productRef) {
        const trig = el("button", labelText, "pcard-incoming-chip nomenclature-incoming-button");
        trig.type = "button";
        trig.dataset.incomingSide = side;
        trig.setAttribute("aria-haspopup", "dialog");
        trig.setAttribute("aria-controls", incomingPopover.id);
        trig.setAttribute("aria-expanded", "false");
        trig.addEventListener("click", (ev) =>
          incomingPopover.open(trig, productRef, ev, incomingUrl, (r) => (r.id === productRef.id ? pageUrl : relatedUrl?.(r))));
        incRow.append(trig);
      } else {
        incRow.append(el("span", labelText, "pcard-incoming-chip is-static"));
      }
    }
    container.append(incRow);
  }

  // Only list ACTUAL replacement items (never repeat the current product itself!)
  if (availReplacements.length) {
    const replBox = el("div", undefined, "pcard-stock-repls");
    replBox.append(el("div", `Доступные замены (${availReplacements.length})`, "pcard-stock-repls__title"));
    const list = el("ul", undefined, "pcard-stock-repls__list");
    for (const line of availReplacements) {
      const li = el("li", undefined, "pcard-stock-repls__item");
      const info = el("div", undefined, "pcard-stock-repls__info");
      const nameNode = typeof renderReplacementLink === "function" ? renderReplacementLink(line) : line.name;
      const nameWrap = el("div", undefined, "pcard-stock-repls__name");
      nameWrap.append(nameNode);
      info.append(nameWrap);
      if (line.article) {
        info.append(el("span", line.article, "pcard-stock-repls__article"));
      }
      const qtyBadge = el("span", formatUnitQty(line.quantity, unit), "pcard-stock-repls__qty");
      li.append(info, qtyBadge);
      list.append(li);
    }
    replBox.append(list);
    container.append(replBox);
  }
}

// ============================================================================
// Informative Compact Sales History Renderer (compact monthly rows + inline bar + summary footer)
// ============================================================================
export function renderSalesHistoryViz({
  container,
  monthlySales = null,
  average = null,
  stock = 0,
  unit = "",
  recommendation = 0,
}) {
  container.replaceChildren();
  const hasMonths = Array.isArray(monthlySales) && monthlySales.length > 0;
  const hasAvg = average !== null && average !== undefined && Number.isFinite(Number(average));
  const recNum = Number(recommendation) || 0;

  if (!hasMonths && !hasAvg && recNum <= 0) {
    container.append(el("p", "Продаж и движений за последние месяцы нет.", "pcard-sales-empty"));
    return;
  }

  // Keep natural newest-first order (as returned by 1C) for immediate scanning
  const months = hasMonths ? [...monthlySales] : [];
  const totalSold = months.reduce((sum, m) => sum + (Number(m.quantity) || 0), 0);
  const roundedTotal = Math.round(totalSold * 1000) / 1000;
  const avgRounded = hasAvg ? Math.sign(Number(average)) * Math.ceil(Math.abs(Number(average))) : null;

  const box = el("div", undefined, "pcard-sales-box");

  // 1. Compact vertical list of months with subtle proportional inline bar
  if (months.length) {
    const maxAbs = Math.max(1, ...months.map((m) => Math.abs(Number(m.quantity) || 0)));
    const list = el("div", undefined, "pcard-sales-rows");
    list.setAttribute("role", "list");
    list.setAttribute("aria-label", "Продажи по месяцам");

    months.forEach((m, index) => {
      const qty = Number(m.quantity) || 0;
      const dateObj = new Date(`${m.month}-01T00:00:00Z`);
      const fullRaw = Number.isNaN(dateObj.getTime()) ? String(m.month) : monthFullFmt.format(dateObj);
      const fullLabel = fullRaw.charAt(0).toLocaleUpperCase("ru-RU") + fullRaw.slice(1);
      const isLatest = index === 0;

      const row = el(
        "div",
        undefined,
        `pcard-sales-row${isLatest ? " is-latest" : ""}${qty === 0 ? " is-zero" : ""}${qty < 0 ? " is-negative" : ""}`,
      );
      row.setAttribute("role", "listitem");

      const monthEl = el("span", fullLabel, "pcard-sales-row__month");
      const track = el("div", undefined, "pcard-sales-row__track");
      track.setAttribute("aria-hidden", "true");
      const fill = el("div", undefined, "pcard-sales-row__fill");
      const pct = qty === 0 ? 0 : Math.max(4, Math.round((Math.abs(qty) / maxAbs) * 100));
      fill.style.width = `${pct}%`;
      track.append(fill);
      const valEl = el("span", formatUnitQty(qty, unit), "pcard-sales-row__val");

      row.append(monthEl, track, valEl);
      list.append(row);
    });
    box.append(list);
  }

  // 2. Single compact summary footer line (strictly verified 1C figures, no guessed coverage estimate)
  const summary = el("div", undefined, "pcard-sales-summary");
  const metrics = el("div", undefined, "pcard-sales-summary__metrics");
  if (avgRounded !== null) {
    const avgItem = el("span", undefined, "pcard-sales-summary__item is-primary");
    avgItem.title = months.length
      ? `Рассчитано в 1С за активные месяцы из ${months.length} (без месяцев, когда товара не было в наличии)`
      : "Среднемесячные продажи по данным 1С";
    avgItem.append(el("span", "В среднем за месяц: "), el("strong", formatUnitQty(avgRounded, unit)));
    metrics.append(avgItem);
  }
  if (months.length) {
    const totItem = el("span", undefined, "pcard-sales-summary__item");
    totItem.append(el("span", `Всего за ${months.length} мес.: `), el("strong", formatUnitQty(roundedTotal, unit)));
    metrics.append(totItem);
  }
  if (metrics.childElementCount) summary.append(metrics);

  if (recNum > 0) {
    const recPill = el("span", undefined, "pcard-sales-rec-pill");
    recPill.append(el("span", "Рекомендованная закупка: "), el("strong", formatUnitQty(recNum, unit)));
    summary.append(recPill);
  }

  if (summary.childElementCount) box.append(summary);
  container.append(box);
}
