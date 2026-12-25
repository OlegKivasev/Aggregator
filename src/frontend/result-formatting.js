export const formatWarehouse = (value) => {
  const normalized = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";

  if (!normalized || normalized.length > 80 || /возврат|требован|упаков|установ|поставщик|не подлежат/i.test(normalized)) {
    return "-";
  }

  return normalized;
};

export const formatBrand = (value) => {
  const characters = Array.from(typeof value === "string" ? value : "");
  if (!characters.length) {
    return "-";
  }

  const [firstCharacter, ...remainingCharacters] = characters;
  return `${firstCharacter.toUpperCase()}${remainingCharacters.join("").toLowerCase()}`;
};

export const formatArticle = (value) => {
  const article = typeof value === "string" ? value : "";
  return article ? article.toUpperCase() : "-";
};

const formatWarehouseFull = (value) => {
  const normalized = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return normalized && normalized.length <= 300 ? normalized : "-";
};

export const escapeHtml = (value) => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

export const getSafeResultLink = (value) => {
  try {
    const url = new URL(String(value));
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : "";
  } catch {
    return "";
  }
};

export const renderWarehouse = (result) => {
  const warehouse = formatWarehouse(result.warehouse);
  const warehouseFull = formatWarehouseFull(result.warehouseFull);

  if (warehouse === "-") {
    return warehouse;
  }

  const tooltipText = warehouseFull === "-" ? warehouse : warehouseFull;
  const tooltip = ` data-tooltip="${escapeHtml(tooltipText)}" tabindex="0"`;

  if (result.supplier !== "stparts") {
    return `<span class="warehouse-code"${tooltip}>${escapeHtml(warehouse)}</span>`;
  }

  const color = ["green", "blue", "red"].includes(result.warehouseColor) ? result.warehouseColor : "";
  const rating = typeof result.warehouseRating === "string" && /^<?\d(?:\.\d)?$/.test(result.warehouseRating)
    ? result.warehouseRating.replace("<", "&lt;")
    : "";
  const ratingMarkup = rating ? `<span class="warehouse-rating">${rating}<span class="warehouse-rating__star" aria-hidden="true">★</span></span>` : "";

  return `<span class="warehouse-code${color ? ` warehouse-code--${color}` : ""}"${tooltip}>${escapeHtml(warehouse)}</span>${ratingMarkup}`;
};

const AUTOPITER_SHIELD_ICON = '<svg class="autopiter-badge__icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M8 1.2 2.5 3.4v4.1c0 3.4 2.3 6.3 5.5 7.3 3.2-1 5.5-3.9 5.5-7.3V3.4L8 1.2Zm0 1.4 4.2 1.7v3.2c0 2.7-1.7 5-4.2 5.9-2.5-.9-4.2-3.2-4.2-5.9V4.3L8 2.6Zm2.5 3.2-3.1 3.1-1.4-1.4-.9.9 2.3 2.3 4-4-.9-.9Z"/></svg>';
const AUTOPITER_DEALER_ICON = '<svg class="autopiter-badge__icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M4 1.5h8a1 1 0 0 1 1 1v12l-5-2.6-5 2.6v-12a1 1 0 0 1 1-1Zm4 2.2-.8 1.7-1.9.2 1.4 1.3-.3 1.9L8 7.9l1.6.9-.3-1.9 1.4-1.3-1.9-.2L8 3.7Z"/></svg>';
const AUTOPITER_CERT_ICON = '<svg class="autopiter-badge__icon" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M3 1.5h7.2L13 4.3V14a.5.5 0 0 1-.5.5h-9A.5.5 0 0 1 3 14V1.5Zm1.3 1.3v10.4h7.4V5H9.5V2.8H4.3Zm1.4 4.2h4.6v1.1H5.7V7Zm0 2.4h3.2v1.1H5.7V9.4Z"/></svg>';

const formatAutopiterRefusalMeta = (type) => {
  if (!Number.isInteger(type) || type < 0) return null;
  if (type === 0) return { label: "Возврат (0)", tone: "good", tooltip: "Тип возврата 0: возврат возможен" };
  if (type === 1) return { label: "Возврат (1)", tone: "neutral", tooltip: "Тип возврата 1: возврат возможен (по условиям Автопитера)" };
  if (type === 2) return { label: "Уценка (2)", tone: "warn", tooltip: "Тип возврата 2: возврат ограничен / с уценкой" };
  if (type === 3) return { label: "Без возврата (3)", tone: "danger", tooltip: "Тип возврата 3: возврат невозможен" };
  if (type === 4) return { label: "Невозврат (4)", tone: "danger", tooltip: "Тип возврата 4: невозвратная позиция" };
  return { label: `Возврат (${type})`, tone: "neutral", tooltip: `Тип возврата: ${type}` };
};

export const renderAutopiterOfferBadges = (result) => {
  if (!result || result.supplier !== "autopiter") return "";
  const badges = [];

  if (result.autopiterReliableSupplier === true) {
    badges.push(
      `<span class="autopiter-badge autopiter-badge--reliable" data-tooltip="Надёжный поставщик Автопитера" title="Надёжный поставщик Автопитера" tabindex="0">${AUTOPITER_SHIELD_ICON}</span>`,
    );
  }

  const statusName = typeof result.autopiterStatusName === "string"
    ? result.autopiterStatusName.replace(/\s+/g, " ").trim()
    : "";
  const storeType = Number.isInteger(result.autopiterStoreType) && result.autopiterStoreType >= 0
    ? result.autopiterStoreType
    : null;
  if (statusName || storeType !== null) {
    const labelText = statusName || `Склад #${storeType}`;
    const tooltipParts = [];
    if (statusName) tooltipParts.push(`Статус поставщика: ${statusName}`);
    if (storeType !== null) tooltipParts.push(`Тип склада (StoreType): ${storeType}`);
    const tip = tooltipParts.join(" · ");
    const isDealer = /дилер|дистриб|официальн|производ/i.test(statusName);
    badges.push(
      `<span class="autopiter-badge ${isDealer ? "autopiter-badge--dealer" : "autopiter-badge--status"}" data-tooltip="${escapeHtml(tip)}" title="${escapeHtml(tip)}" tabindex="0">${AUTOPITER_DEALER_ICON}<span class="autopiter-badge__text">${escapeHtml(labelText)}</span></span>`,
    );
  }

  const certUrl = result.autopiterCertificateUrl ? getSafeResultLink(result.autopiterCertificateUrl) : "";
  if (certUrl) {
    badges.push(
      `<a class="autopiter-badge autopiter-badge--cert" href="${escapeHtml(certUrl)}" target="_blank" rel="noopener noreferrer" data-tooltip="Открыть сертификат дилера/поставщика" title="Открыть сертификат дилера/поставщика">${AUTOPITER_CERT_ICON}<span class="autopiter-badge__text">Серт.</span></a>`,
    );
  }

  if (Number.isInteger(result.autopiterSuccessPercent) && result.autopiterSuccessPercent >= 0 && result.autopiterSuccessPercent <= 100) {
    const pct = result.autopiterSuccessPercent;
    const tone = pct >= 90 ? "good" : pct >= 70 ? "warn" : "danger";
    const tip = `Успешных заказов: ${pct}%`;
    badges.push(
      `<span class="autopiter-badge autopiter-badge--${tone}" data-tooltip="${escapeHtml(tip)}" title="${escapeHtml(tip)}" tabindex="0">${pct}%</span>`,
    );
  }

  const refusalMeta = formatAutopiterRefusalMeta(result.autopiterRefusalType);
  if (refusalMeta) {
    badges.push(
      `<span class="autopiter-badge autopiter-badge--${refusalMeta.tone}" data-tooltip="${escapeHtml(refusalMeta.tooltip)}" title="${escapeHtml(refusalMeta.tooltip)}" tabindex="0">${escapeHtml(refusalMeta.label)}</span>`,
    );
  }

  if (Number.isInteger(result.autopiterSalesRating) && result.autopiterSalesRating > 0) {
    const rating = result.autopiterSalesRating;
    const tip = `Рейтинг продаж детали: ${rating}`;
    badges.push(
      `<span class="autopiter-badge autopiter-badge--rating" data-tooltip="${escapeHtml(tip)}" title="${escapeHtml(tip)}" tabindex="0">★${rating}</span>`,
    );
  }

  return badges.length ? `<span class="autopiter-meta">${badges.join("")}</span>` : "";
};

export const renderAutopiterMinOrderBadge = (result) => {
  if (!result || result.supplier !== "autopiter") return "";
  const minQty = result.autopiterMinOrderQty;
  if (!Number.isInteger(minQty) || minQty <= 1) return "";
  const tip = `Минимальное количество / кратность заказа: ${minQty} шт.`;
  return `<span class="autopiter-badge autopiter-badge--min-qty" data-tooltip="${escapeHtml(tip)}" title="${escapeHtml(tip)}" tabindex="0">×${minQty}</span>`;
};

export const renderDeliveryWarehouse = (result) => {
  const warehouse = renderWarehouse(result);
  const autopiterMeta = renderAutopiterOfferBadges(result);
  if (warehouse === "-" && !autopiterMeta) return "";
  return `${warehouse === "-" ? "" : `<span class="delivery-warehouse">${warehouse}</span>`}${autopiterMeta}`;
};

export const formatPrice = (value) => {
  if (!Number.isFinite(value)) {
    return "Не указана";
  }

  const truncated = value < 0 ? Math.ceil(value * 100) / 100 : Math.trunc(value * 100) / 100;
  return `${truncated.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽`;
};

export const formatQuantity = (value) => Number.isFinite(value) && value >= 0
  ? value.toLocaleString("ru-RU", { maximumFractionDigits: 3 })
  : "-";

const getDeliveryTimestamp = (value) => {
  const timestamp = value ? new Date(value).getTime() : Number.NaN;
  return Number.isNaN(timestamp) ? null : timestamp;
};

const getCalendarDayOffset = (value) => {
  const date = new Date(value);
  const today = new Date();
  const dateDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const todayDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return (dateDay - todayDay) / 86_400_000;
};

const isSameCalendarDay = (leftValue, rightValue) => {
  const left = new Date(leftValue);
  const right = new Date(rightValue);
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
};

const getEffectiveDeliveryTo = (from, to) => (to !== null && !isSameCalendarDay(from, to) ? to : null);

const getCalendarDayTimestamp = (value) => {
  const date = new Date(value);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
};

const getDeliverySortGroup = (result, from, to) => {
  const dayOffset = getCalendarDayOffset(from);
  if (to === null && dayOffset >= 0 && dayOffset <= 2) {
    return dayOffset * 2 + Number(result.deliveryDateApproximate === true);
  }
  return 6;
};

export const compareDeliveryDates = (left, right) => {
  const leftFrom = getDeliveryTimestamp(left.deliveryDate);
  const rightFrom = getDeliveryTimestamp(right.deliveryDate);

  if (leftFrom === null || rightFrom === null) {
    return leftFrom === rightFrom ? 0 : leftFrom === null ? 1 : -1;
  }

  const leftTo = getDeliveryTimestamp(left.deliveryDateTo);
  const rightTo = getDeliveryTimestamp(right.deliveryDateTo);
  const effectiveLeftTo = getEffectiveDeliveryTo(leftFrom, leftTo);
  const effectiveRightTo = getEffectiveDeliveryTo(rightFrom, rightTo);
  const groupComparison = getDeliverySortGroup(left, leftFrom, effectiveLeftTo)
    - getDeliverySortGroup(right, rightFrom, effectiveRightTo);
  if (groupComparison !== 0) {
    return groupComparison;
  }

  // An interval can be fulfilled on its first day, so rank it by that earliest date.
  const leftEarliest = leftFrom;
  const rightEarliest = rightFrom;
  const resultTypeComparison = Number(effectiveLeftTo !== null) - Number(effectiveRightTo !== null);

  return leftEarliest - rightEarliest
    || resultTypeComparison
    || Number(left.deliveryDateApproximate === true) - Number(right.deliveryDateApproximate === true)
    || (effectiveLeftTo ?? leftFrom) - (effectiveRightTo ?? rightFrom);
};

export const findBestPriceResult = (results, getPrice = (result) => result.price, compareTieBreaker = null) => {
  let best = null;
  let bestPrice = Infinity;
  for (const result of results) {
    const price = getPrice(result);
    if (!Number.isFinite(price) || price <= 0) continue;
    if (price < bestPrice) {
      best = result;
      bestPrice = price;
    } else if (price === bestPrice) {
      const deliveryDiff = compareDeliveryDates(result, best);
      if (deliveryDiff < 0 || (deliveryDiff === 0 && compareTieBreaker && compareTieBreaker(result, best) < 0)) {
        best = result;
        bestPrice = price;
      }
    }
  }
  return best;
};

export const compareDeliveryDatesThenPrice = (left, right, compareTieBreaker = null) => {
  const deliveryComparison = compareDeliveryDates(left, right);
  const leftFrom = getDeliveryTimestamp(left.deliveryDate);
  const rightFrom = getDeliveryTimestamp(right.deliveryDate);
  const leftTo = leftFrom === null ? null : getEffectiveDeliveryTo(leftFrom, getDeliveryTimestamp(left.deliveryDateTo));
  const rightTo = rightFrom === null ? null : getEffectiveDeliveryTo(rightFrom, getDeliveryTimestamp(right.deliveryDateTo));
  const canBreakDeliveryTieByPrice = leftFrom !== null
    && rightFrom !== null
    && getDeliverySortGroup(left, leftFrom, leftTo) === getDeliverySortGroup(right, rightFrom, rightTo)
    && getCalendarDayTimestamp(leftFrom) === getCalendarDayTimestamp(rightFrom);

  if (deliveryComparison !== 0 && !canBreakDeliveryTieByPrice) {
    return deliveryComparison;
  }

  const leftPrice = Number(left.price);
  const rightPrice = Number(right.price);
  const leftPriceMissing = !Number.isFinite(leftPrice) || leftPrice <= 0;
  const rightPriceMissing = !Number.isFinite(rightPrice) || rightPrice <= 0;

  if (leftPriceMissing || rightPriceMissing) {
    return leftPriceMissing === rightPriceMissing ? 0 : leftPriceMissing ? 1 : -1;
  }

  const priceDiff = leftPrice - rightPrice;
  if (priceDiff !== 0) return priceDiff;
  return deliveryComparison || (compareTieBreaker ? compareTieBreaker(left, right) : 0);
};
