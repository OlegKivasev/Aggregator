import { historyItemRows } from "./order-history-presentation.js";
import { allCompactArticleKeys } from "./article-variants.js?v=art-var-2";

const expectedDatePattern = /^(\d{4}-\d{2}-\d{2})(?:[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)?$/;
const calendarDayPattern = /^\d{4}-\d{2}-\d{2}$/;
const nonAlphaNumPattern = /[^\p{L}\p{N}]+/gu;
const separatorOnlyPattern = /^[^\p{L}\p{N}]+$/u;
const compactQueryAllowedPattern = /^[\p{L}\p{N}\s\-–—/\\._№#,:'"()[\]]+$/u;

export function normalizeHistorySearchText(value) {
  return typeof value === "string"
    ? value.toLocaleLowerCase("ru-RU").replaceAll("ё", "е")
    : "";
}

export function compactHistorySearchText(value) {
  return normalizeHistorySearchText(value).replace(nonAlphaNumPattern, "");
}

function validCalendarDay(value) {
  if (typeof value !== "string") return null;
  const day = value.slice(0, 10);
  if (!calendarDayPattern.test(day)) return null;
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day ? day : null;
}

export function compileHistorySearchQuery(rawQuery) {
  const normalized = normalizeHistorySearchText(typeof rawQuery === "string" ? rawQuery.trim() : "");
  if (!normalized) return null;
  const terms = normalized.split(/\s+/).filter(Boolean).map((raw) => {
    const compact = compactHistorySearchText(raw);
    return {
      raw,
      compact,
      compactVariants: compact ? allCompactArticleKeys(raw) : [],
      separatorOnly: separatorOnlyPattern.test(raw),
    };
  });
  const compactNormalized = compactHistorySearchText(normalized);
  const compactQuery = compactQueryAllowedPattern.test(normalized) ? compactNormalized : "";
  return {
    terms,
    hasAlphaNum: compactNormalized.length > 0,
    compactQuery,
    compactQueryVariants: compactQuery ? allCompactArticleKeys(normalized) : [],
  };
}

export function prepareHistoryOrderEntry(order, supplier, name, limited) {
  const rows = order.items.flatMap(historyItemRows);
  const fulfillments = new Set();
  const activeExpectedDates = new Set();
  for (const row of rows) {
    fulfillments.add(row.fulfillment);
    if (row.fulfillment !== "delivered" && row.fulfillment !== "cancelled" && row.fulfillment !== "returned") {
      const expectedDay = expectedDatePattern.exec(row.expectedDate ?? "")?.[1];
      if (expectedDay) activeExpectedDates.add(expectedDay);
    }
  }

  const rawParts = [];
  const compactIdentifiers = [];
  const compactTerms = [];

  const pushIdentifier = (value) => {
    if (typeof value !== "string" || !value) return;
    rawParts.push(value);
    const compact = compactHistorySearchText(value);
    if (compact) {
      compactIdentifiers.push(compact);
      compactTerms.push(compact);
    }
  };

  pushIdentifier(order.number);
  pushIdentifier(order.documentNumber);

  for (const item of order.items) {
    const articleKeys = typeof item.article === "string" ? allCompactArticleKeys(item.article) : [];
    const compactBrand = typeof item.brand === "string" ? compactHistorySearchText(item.brand) : "";
    if (typeof item.article === "string" && item.article) rawParts.push(item.article);
    if (typeof item.brand === "string" && item.brand) rawParts.push(item.brand);
    for (const compactArticle of articleKeys) {
      compactIdentifiers.push(compactArticle);
      compactTerms.push(compactArticle);
      if (compactBrand) compactIdentifiers.push(`${compactBrand}${compactArticle}`);
    }
    if (compactBrand) {
      compactIdentifiers.push(compactBrand);
      compactTerms.push(compactBrand);
    }
    if (typeof item.title === "string" && item.title) {
      rawParts.push(item.title);
      for (const word of item.title.split(/\s+/)) {
        const compactWord = compactHistorySearchText(word);
        if (compactWord) compactTerms.push(compactWord);
      }
    }
  }

  return {
    order,
    supplier,
    name,
    limited,
    key: JSON.stringify([supplier, order.number]),
    rows,
    fulfillments,
    activeExpectedDates,
    orderDay: validCalendarDay(order.date),
    dateKey: typeof order.date === "string" ? order.date : "",
    cancellationTime: Date.parse(order.cancellationDetectedAt ?? "") || 0,
    searchText: normalizeHistorySearchText(rawParts.join(" ")),
    compactIdentifiers: compactIdentifiers.join(" "),
    compactSearchText: compactTerms.join(" "),
    card: null,
    copyWrap: null,
    syncBulk: null,
  };
}

export function matchesHistorySearchQuery(entry, compiledQuery) {
  if (!compiledQuery) return true;
  if (compiledQuery.compactQueryVariants?.length) {
    for (const variant of compiledQuery.compactQueryVariants) {
      if (entry.compactIdentifiers.includes(variant)) return true;
    }
  } else if (compiledQuery.compactQuery && entry.compactIdentifiers.includes(compiledQuery.compactQuery)) {
    return true;
  }
  for (const term of compiledQuery.terms) {
    if (entry.searchText.includes(term.raw)) continue;
    if (term.compactVariants?.length && term.compactVariants.some((v) => entry.compactSearchText.includes(v))) continue;
    if (term.compact && entry.compactSearchText.includes(term.compact)) continue;
    if (compiledQuery.hasAlphaNum && term.separatorOnly) continue;
    return false;
  }
  return true;
}

export function entryMatchesHistoryFilters(entry, values, compiledQuery, statusStates, today) {
  if (compiledQuery && !matchesHistorySearchQuery(entry, compiledQuery)) return false;
  if (statusStates.length) {
    let matchedState = false;
    for (const state of statusStates) {
      if (entry.fulfillments.has(state)) { matchedState = true; break; }
    }
    if (!matchedState) return false;
  }
  if (values.status === "today" && !entry.activeExpectedDates.has(today)) return false;
  if (!values.from && !values.to) return true;
  if (!entry.orderDay) return false;
  return (!values.from || entry.orderDay >= values.from) && (!values.to || entry.orderDay <= values.to);
}

export function compareHistoryEntries(a, b, status) {
  if (status === "cancelled") {
    const cancellationOrder = b.cancellationTime - a.cancellationTime;
    if (cancellationOrder) return cancellationOrder;
  }
  if (b.dateKey === a.dateKey) return 0;
  return b.dateKey > a.dateKey ? 1 : -1;
}
