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
      if (!response.ok) return cachedPricePref ?? { clientPriceTypeId: null, clientPriceTypeName: null };
      const data = await response.json().catch(() => null);
      if (data && typeof data === "object") {
        return setCachedProductCardPricePref(data);
      }
      return cachedPricePref ?? { clientPriceTypeId: null, clientPriceTypeName: null };
    } catch {
      return cachedPricePref ?? { clientPriceTypeId: null, clientPriceTypeName: null };
    } finally {
      inflightPricePref = null;
    }
  })();
  inflightPricePref = run;
  return run;
}

export async function saveProductCardPricePref({ clientPriceTypeId, clientPriceTypeName }, { signal } = {}) {
  const response = await fetch("/api/ui-preferences/product-card-price", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientPriceTypeId: clientPriceTypeId || null,
      clientPriceTypeName: clientPriceTypeName || null,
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

  let clientRow = null;
  let resolvedClientTypeId = null;

  // 1. Admin-configured global client price type (matches by ID first, then exact name)
  if (pref?.clientPriceTypeId) {
    if (primaryById.has(pref.clientPriceTypeId)) {
      clientRow = primaryById.get(pref.clientPriceTypeId);
      resolvedClientTypeId = pref.clientPriceTypeId;
    } else if (types.has(pref.clientPriceTypeId)) {
      resolvedClientTypeId = pref.clientPriceTypeId;
      clientRow = { typeId: pref.clientPriceTypeId, name: types.get(pref.clientPriceTypeId), amount: null, currency: "RUB", primary: true };
    }
  }
  if (!clientRow && pref?.clientPriceTypeName) {
    const lowTarget = pref.clientPriceTypeName.trim().toLocaleLowerCase("ru-RU");
    if (primaryByName.has(lowTarget)) {
      clientRow = primaryByName.get(lowTarget);
      resolvedClientTypeId = clientRow.typeId ?? clientRow.name;
    } else {
      for (const [id, name] of types) {
        if (String(name).trim().toLocaleLowerCase("ru-RU") === lowTarget) {
          resolvedClientTypeId = id;
          clientRow = primaryById.get(id) ?? { typeId: id, name, amount: null, currency: "RUB", primary: true };
          break;
        }
      }
    }
  }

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

  let markupPercent = null;
  if (
    clientRow?.amount != null && Number(clientRow.amount) > 0
    && purchaseRow?.amount != null && Number(purchaseRow.amount) > 0
    && (clientRow.typeId ?? clientRow.name) !== purchaseId
  ) {
    markupPercent = Math.round(((Number(clientRow.amount) - Number(purchaseRow.amount)) / Number(purchaseRow.amount)) * 100);
  }

  const priceTypes = [...types.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), "ru"));

  return {
    clientRow,
    purchaseRow,
    markupPercent,
    allRows: rows,
    priceTypes,
    resolvedClientTypeId,
    hasCharacteristics: rows.some((r) => Boolean(r?.characteristic && String(r.characteristic).trim())),
  };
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
// Informative Visual Sales History Renderer (KPI strip + monthly sparkbars)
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

  // Chronological left-to-right order (oldest -> newest)
  const chronological = hasMonths
    ? [...monthlySales].sort((a, b) => String(a.month || "").localeCompare(String(b.month || "")))
    : [];

  const totalSold = chronological.reduce((sum, m) => sum + (Number(m.quantity) || 0), 0);
  const roundedTotal = Math.round(totalSold * 1000) / 1000;
  const avgRounded = hasAvg ? Math.sign(Number(average)) * Math.ceil(Math.abs(Number(average))) : null;

  // 1. Compact KPI strip
  const kpiStrip = el("div", undefined, "pcard-sales-kpis");
  if (chronological.length) {
    const kpiTotal = el("div", undefined, "pcard-sales-kpi");
    kpiTotal.append(
      el("span", `За ${chronological.length} мес.`, "pcard-sales-kpi__label"),
      el("strong", formatUnitQty(roundedTotal, unit), "pcard-sales-kpi__value"),
    );
    kpiStrip.append(kpiTotal);
  }
  if (avgRounded !== null) {
    const kpiAvg = el("div", undefined, "pcard-sales-kpi");
    kpiAvg.append(
      el("span", "В среднем за месяц", "pcard-sales-kpi__label"),
      el("strong", formatUnitQty(avgRounded, unit), "pcard-sales-kpi__value"),
    );
    kpiStrip.append(kpiAvg);
  }
  if (stock > 0 && hasAvg && Number(average) > 0) {
    const monthsCover = stock / Number(average);
    const coverText = monthsCover > 12
      ? "> 12 мес."
      : `~${qtyFmt.format(Math.round(monthsCover * 10) / 10)} мес.`;
    const kpiCover = el("div", undefined, "pcard-sales-kpi");
    kpiCover.append(
      el("span", "Хватит запаса", "pcard-sales-kpi__label"),
      el("strong", coverText, "pcard-sales-kpi__value"),
    );
    kpiStrip.append(kpiCover);
  }
  if (recNum > 0) {
    const kpiRec = el("div", undefined, "pcard-sales-kpi pcard-sales-kpi--rec");
    kpiRec.append(
      el("span", "Рекомендованная закупка", "pcard-sales-kpi__label"),
      el("strong", formatUnitQty(recNum, unit), "pcard-sales-kpi__value"),
    );
    kpiStrip.append(kpiRec);
  }
  if (kpiStrip.childElementCount) {
    container.append(kpiStrip);
  }

  // 2. Vertical monthly bar chart
  if (chronological.length) {
    const maxAbs = Math.max(1, ...chronological.map((m) => Math.abs(Number(m.quantity) || 0)));
    const chart = el("div", undefined, "pcard-sales-chart");
    chart.setAttribute("role", "list");
    chart.setAttribute("aria-label", "Продажи по месяцам");
    chronological.forEach((m, index) => {
      const qty = Number(m.quantity) || 0;
      const dateObj = new Date(`${m.month}-01T00:00:00Z`);
      const fullRaw = Number.isNaN(dateObj.getTime()) ? String(m.month) : monthFullFmt.format(dateObj);
      const fullLabel = fullRaw.charAt(0).toLocaleUpperCase("ru-RU") + fullRaw.slice(1);
      const shortRaw = Number.isNaN(dateObj.getTime()) ? String(m.month) : monthShortFmt.format(dateObj).replace(/\.$/, "");
      const shortLabel = shortRaw.charAt(0).toLocaleUpperCase("ru-RU") + shortRaw.slice(1);
      const isLatest = index === chronological.length - 1;

      const col = el("div", undefined, `pcard-sales-bar-col${isLatest ? " is-latest" : ""}${qty === 0 ? " is-zero" : ""}${qty < 0 ? " is-negative" : ""}`);
      col.setAttribute("role", "listitem");
      col.title = `${fullLabel}: ${formatUnitQty(qty, unit)}`;

      const valEl = el("span", formatCompactQty(qty), "pcard-sales-bar-col__val");
      const track = el("div", undefined, "pcard-sales-bar-col__track");
      const fill = el("div", undefined, "pcard-sales-bar-col__fill");
      const pct = qty === 0 ? 0 : Math.max(12, Math.round((Math.abs(qty) / maxAbs) * 100));
      fill.style.height = qty === 0 ? "2px" : `${pct}%`;
      track.append(fill);
      const lblEl = el("span", shortLabel, "pcard-sales-bar-col__month");

      col.append(valEl, track, lblEl);
      chart.append(col);
    });
    container.append(chart);
  }
}
