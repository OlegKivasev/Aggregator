import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { PurchaseLine } from "../../purchasing/purchase-offer.ts";
import type { ArmtekOrderReceipt, OrderGroupResult } from "../../purchasing/order-contract.ts";
import type { ArmtekCredentials } from "../../types.ts";
import { createBoundedAbortSignal } from "../../abort.ts";
import { SupplierAuthError, SupplierIntegrationError } from "../errors.ts";
import { confirmArmtekAuthRejection, getArmtekRetryAfterMs, isRetryableArmtekAuthError, requestArmtek, requestArmtekEnvelope, resolveArmtekConfig } from "./armtek-api-adapter.ts";
import type { OrderHistory, OrderHistoryItem, OrderHistoryOrder } from "../../purchasing/order-history-contract.ts";
import { finishOrderHistory, historyDate, historyNumber, historyText } from "../../purchasing/order-history-values.ts";

interface ArmtekHistoryMovement {
  STATUS?: unknown;
  ORDER_STATUS?: unknown;
  KWMENG_REJ?: unknown;
  KWMENG_R?: unknown;
  KWMENG_P?: unknown;
  KWMENG_WAYIN?: unknown;
  Issued?: unknown;
  REJECTED?: unknown;
  REJ_MENGE?: unknown;
}

function armtekHistoryStatus(row: ArmtekHistoryMovement, quantity: number): Pick<OrderHistoryItem, "status" | "fulfillment" | "fulfillmentQuantities" | "cancelledQuantity" | "deliveredQuantity"> {
  const count = (value: unknown) => {
    const parsed = historyNumber(value);
    return parsed !== null && parsed <= quantity ? parsed : null;
  };
  const rejected = count(row.REJECTED ?? row.KWMENG_REJ);
  const refused = count(row.REJ_MENGE);
  const cancelled = rejected === null && refused === null ? null : (rejected ?? 0) + (refused ?? 0);
  const issued = count(row.Issued);
  const shipped = count(row.KWMENG_R);
  const status = historyText(row.STATUS, 300) ?? historyText(row.ORDER_STATUS, 300);
  const invalidCount = [[row.Issued, issued], [row.REJECTED ?? row.KWMENG_REJ, rejected], [row.REJ_MENGE, refused]]
    .some(([value, parsed]) => value !== undefined && value !== null && parsed === null);
  if (invalidCount || cancelled !== null && (cancelled > quantity || issued !== null && issued + cancelled > quantity)
    || issued === null && rejected !== null && shipped !== null && rejected + shipped > quantity) {
    return { status, fulfillment: "unknown" };
  }
  if (issued === quantity) return { status: `Получено ${issued} из ${quantity} шт.`, fulfillment: "delivered" };
  if (cancelled === quantity) return { status: `Отменено ${cancelled} из ${quantity} шт.`, fulfillment: "cancelled" };
  if (issued !== null && issued > 0 || cancelled !== null && cancelled > 0) {
    const details = [issued ? `Получено ${issued} из ${quantity} шт.` : null,
      cancelled ? `Отменено ${cancelled} из ${quantity} шт.` : null].filter(Boolean);
    const settled = issued !== null && cancelled !== null && issued + cancelled === quantity;
    return { status: details.join("; "), fulfillment: settled ? "partially_cancelled" : "partial",
      ...(cancelled ? { cancelledQuantity: cancelled } : {}),
      ...(issued ? { deliveredQuantity: issued } : {}),
      ...(settled ? { fulfillmentQuantities: { delivered: issued, cancelled } } : {}) };
  }
  const text = historyText(row.STATUS)?.toLocaleLowerCase().replaceAll("ё", "е").replace(/[.!]+$/, "");
  if (text === "позиция полностью отклонена") return { status, fulfillment: "cancelled" };
  if (text === "позиция полностью поставлена" || issued === null && text === "позиция поставлена") {
    return { status, fulfillment: "delivered" };
  }
  if (text === "позиция частично поставлена" || text === "позиция частично отклонена"
    || shipped !== null && shipped > 0 && shipped < quantity) return { status, fulfillment: "partial" };
  // Shipped to the client is not proof that the client has received the goods.
  if (shipped !== null && shipped > 0 || (count(row.KWMENG_WAYIN) ?? 0) > 0) return { status, fulfillment: "in_transit" };
  const ready = count(row.KWMENG_P);
  if (ready !== null && ready > 0) return { status, fulfillment: ready === quantity ? "ready" : "partial" };
  const orderStatus = historyText(row.ORDER_STATUS)?.toLocaleLowerCase().replaceAll("ё", "е");
  if (orderStatus === "отклонен") return { status, fulfillment: "cancelled" };
  if (text === "в работе" || orderStatus === "в работе") return { status, fulfillment: "in_transit" };
  if (orderStatus === "создан") return { status, fulfillment: "processing" };
  return { status, fulfillment: "unknown" };
}

function armtekPosition(value: unknown): string | undefined {
  const text = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : historyText(value, 10);
  return text && /^\d{1,10}$/.test(text) && Number(text) > 0
    ? text.replace(/^0+/, "") : undefined;
}

const armtekNoDataMessagePattern = /(?:данн\S*\s+не\s+найден|заказ\S*\s+не\s+найден|позиц\S*\s+не\s+найден|нет\s+данных|ничего\s+не\s+найдено|не\s+найдено\s+ни\s+одного|no\s+data\s+found)/iu;

function hasArmtekNoDataMessage(messages?: ReadonlyArray<{ TYPE?: string; TEXT?: string }>): boolean {
  return Boolean(messages?.some((msg) => typeof msg?.TEXT === "string" && armtekNoDataMessagePattern.test(msg.TEXT)));
}

function isArmtekZeroSummary(payload: Record<string, unknown>): boolean {
  const inf = payload.INF;
  const entries = Array.isArray(inf) ? inf : inf && typeof inf === "object" ? [inf] : [];
  if (!entries.length) return false;
  return entries.every((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
    const num = historyNumber((entry as Record<string, unknown>).NUM);
    return num === 0;
  });
}

function armtekReportRows(payload: unknown, messages?: ReadonlyArray<{ TYPE?: string; TEXT?: string }>): Record<string, unknown>[] {
  // Armtek's PHP REST API returns RESP: [] when a date period has zero orders.
  if (Array.isArray(payload) && payload.length === 0) {
    return [];
  }
  if ((payload === "" || payload === null) && hasArmtekNoDataMessage(messages)) {
    return [];
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new SupplierIntegrationError("Armtek order history is invalid", { diagnosticCode: "armtek_history_invalid" });
  }
  const record = payload as Record<string, unknown>;
  const data = record.DATA;
  if (data === undefined || data === null || data === "") {
    if (isArmtekZeroSummary(record) || hasArmtekNoDataMessage(messages)) {
      return [];
    }
    throw new SupplierIntegrationError("Armtek order history data is invalid", { diagnosticCode: "armtek_history_data_invalid" });
  }
  const rows = Array.isArray(data)
    ? data
    : typeof data === "object" && !Array.isArray(data) && historyText((data as Record<string, unknown>).ORDER, 100)
      ? [data]
      : null;
  if (!rows) {
    throw new SupplierIntegrationError("Armtek order history data is invalid", { diagnosticCode: "armtek_history_data_invalid" });
  }
  if (rows.some((row) => !row || typeof row !== "object" || Array.isArray(row)
    || !historyText((row as Record<string, unknown>).ORDER, 100))) {
    throw new SupplierIntegrationError("Armtek order history item is invalid", { diagnosticCode: "armtek_history_item_invalid" });
  }
  return rows as Record<string, unknown>[];
}

function armtekReturnDocument(row: Record<string, unknown>): boolean {
  const type = historyText(row.ORDER_TYPE)?.toLowerCase();
  return type === "возврат" || type === "сторно" || type === "количественная разница";
}

function parseArmtekHistoryRows(rows: Record<string, unknown>[]): OrderHistory {
  const orders = new Map<string, OrderHistoryOrder>();
  for (const row of rows) {
    if (armtekReturnDocument(row)) continue;
    const number = historyText(row.ORDER, 100);
    const article = historyText(row.PIN, 128);
    const quantity = historyNumber(row.ZZKWMENG ?? row.KWMENG);
    if (!number || !article || quantity === null || quantity <= 0) {
      throw new SupplierIntegrationError("Armtek order history item is incomplete", { diagnosticCode: "armtek_history_item_incomplete" });
    }
    const currency = historyText(row.CURRENCY, 4);
    if (currency && currency !== "RUB" && currency !== "RUR") {
      throw new SupplierIntegrationError("Armtek history currency is unsupported", { diagnosticCode: "armtek_history_currency_unsupported" });
    }
    const positionId = armtekPosition(row.POSNR);
    const item = { article, brand: historyText(row.BRAND, 200), title: historyText(row.NAME), quantity,
      ...(positionId ? { positionId } : {}),
      price: currency ? historyNumber(row.PRICE) : null, ...armtekHistoryStatus(row, quantity),
      expectedDate: historyDate(row.DLVRD, "compact"), guaranteedDate: historyDate(row.WRNTD, "compact"), warehouse: null };
    const order = orders.get(number);
    if (order) order.items.push(item);
    else {
      const status = historyText(row.ORDER_STATUS, 300);
      orders.set(number, { number, date: historyDate(row.ORDER_DATE, "compact"), ...(status ? { receipt: { status } } : {}), items: [item] });
    }
  }
  return finishOrderHistory([...orders.values()]);
}

export function parseArmtekOrderHistory(payload: unknown): OrderHistory {
  return parseArmtekHistoryRows(armtekReportRows(payload));
}

const armtekPartKey = (article: unknown, brand: unknown) =>
  JSON.stringify([historyText(article)?.toUpperCase(), historyText(brand)?.toUpperCase()]);

function applyArmtekReturn(item: OrderHistoryItem, returned: number) {
  const { quantity, fulfillment, fulfillmentQuantities } = item;
  const cancelled = Math.min(quantity - returned,
    fulfillment === "cancelled" ? quantity : item.cancelledQuantity ?? fulfillmentQuantities?.cancelled ?? 0);
  const issued = fulfillment === "delivered" ? quantity : item.deliveredQuantity ?? fulfillmentQuantities?.delivered ?? 0;
  const delivered = Math.min(quantity - returned - cancelled, Math.max(0, issued - returned));
  item.status = `Оформлен возврат ${returned} из ${quantity} шт.`;
  item.fulfillment = returned === quantity ? "returned"
    : returned + cancelled + delivered === quantity ? "partially_cancelled" : "partial";
  item.returnedQuantity = returned;
  item.cancelledQuantity = cancelled || undefined;
  item.deliveredQuantity = delivered || undefined;
  delete item.fulfillmentQuantities;
}

const defaultArmtekHistoryRetryDelaysMs = [120, 180, 250, 350, 450, 600, 750, 900, 1050, 1200, 1400];
const defaultArmtekHistoryAuthRetryDelaysMs = [200, 350, 500, 750, 1000];
const maxArmtekHistoryAuthRetries = defaultArmtekHistoryAuthRetryDelaysMs.length;
const armtekHistoryCacheTtlMs = 15 * 60_000;
const maxArmtekInvoiceCacheEntries = 500;
const maxArmtekOrderInvoicesCacheEntries = 2_000;
const armtekSettledFulfillments = new Set(["delivered", "cancelled", "partially_cancelled", "returned"]);
const armtekNonReturnableFulfillments = new Set(["cancelled", "processing", "in_transit", "ready"]);

interface ArmtekCachedInvoice {
  items: Array<Record<string, unknown>>;
  returnSignature: string;
  expiresAt: number;
}

interface ArmtekCachedOrderInvoices {
  invoices: string[];
  expiresAt: number;
}

const armtekInvoiceCache = new Map<string, ArmtekCachedInvoice>();
const armtekSettledOrderInvoicesCache = new Map<string, ArmtekCachedOrderInvoices>();

export function clearArmtekHistoryCache(): void {
  armtekInvoiceCache.clear();
  armtekSettledOrderInvoicesCache.clear();
}

function setBoundedCacheEntry<T>(cache: Map<string, T>, key: string, value: T, maxEntries: number): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function armtekHistoryAccountKey(credentials: ArmtekCredentials, vkorg: string, kunnrRg: string): string {
  return createHash("sha256")
    .update(credentials.login).update("\0")
    .update(credentials.password).update("\0")
    .update(vkorg).update("\0")
    .update(kunnrRg)
    .digest("hex");
}

function isRetryableArmtekHistoryError(error: unknown): boolean {
  return error instanceof SupplierIntegrationError
    && error.diagnosticCode !== "armtek_response_too_large"
    && error.diagnosticCode !== "armtek_history_currency_unsupported";
}

async function withArmtekHistoryRetry<T>(
  operation: () => Promise<T>,
  signal: AbortSignal,
  retryDelaysMs: readonly number[],
  authRetryDelaysMs: readonly number[],
): Promise<T> {
  let authRetries = 0;
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      const isFlakyAuth = isRetryableArmtekAuthError(error) && authRetries < authRetryDelaysMs.length;
      const isTransientIntegration = attempt < retryDelaysMs.length && isRetryableArmtekHistoryError(error);
      if (!isFlakyAuth && !isTransientIntegration) {
        throw error;
      }
      const retryAfterMs = getArmtekRetryAfterMs(error);
      const baseDelay = isFlakyAuth ? authRetryDelaysMs[authRetries] : retryDelaysMs[attempt];
      if (isFlakyAuth) authRetries += 1;
      const waitMs = retryAfterMs !== undefined ? Math.max(baseDelay, retryAfterMs) : baseDelay;
      if (waitMs > 0) {
        try {
          await delay(waitMs, undefined, { signal });
        } catch (delayError) {
          if (signal.aborted) throw signal.reason;
          throw delayError;
        }
      }
    }
  }
}

export async function listArmtekOrderHistory(
  credentials: ArmtekCredentials,
  from: string,
  to: string,
  signal: AbortSignal,
  options?: { retryDelaysMs?: readonly number[] },
): Promise<OrderHistory> {
  signal.throwIfAborted();
  const retryDelaysMs = options?.retryDelaysMs ?? defaultArmtekHistoryRetryDelaysMs;
  const authRetryDelaysMs = options?.retryDelaysMs
    ? options.retryDelaysMs.slice(0, maxArmtekHistoryAuthRetries)
    : defaultArmtekHistoryAuthRetryDelaysMs;
  const confirmProbeDelaysMs = options?.retryDelaysMs ? [0, 0] : undefined;
  try {
    return await loadArmtekOrderHistoryAttempt(credentials, from, to, signal, retryDelaysMs, authRetryDelaysMs);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof SupplierAuthError && isRetryableArmtekAuthError(error)) {
      const confirmed = await confirmArmtekAuthRejection(credentials, signal, confirmProbeDelaysMs);
      if (!confirmed) {
        throw new SupplierIntegrationError("Armtek temporarily rejected history authorization", {
          cause: error,
          diagnosticCode: "armtek_transient_auth_error",
          publicMessage: "временный сбой авторизации на стороне Armtek — повторите проверку",
        });
      }
    }
    throw error;
  }
}

async function loadArmtekOrderHistoryAttempt(
  credentials: ArmtekCredentials,
  from: string,
  to: string,
  signal: AbortSignal,
  retryDelaysMs: readonly number[],
  authRetryDelaysMs: readonly number[],
): Promise<OrderHistory> {
  const { vkorg, kunnrRg } = await withArmtekHistoryRetry(() => resolveArmtekConfig(credentials, signal), signal, retryDelaysMs, authRetryDelaysMs);
  const reportParams = { VKORG: vkorg, KUNNR_RG: kunnrRg, SCRDATE: from.replaceAll("-", ""), ECRDATE: to.replaceAll("-", ""),
    TYPEZK_SALE: "1", KURR_LOGIN: "1" };
  const report = (path: string, includeReturns: "0" | "1") => requestArmtekEnvelope<unknown>(`ws_reports/${path}`, credentials, {
    method: "POST", signal, params: new URLSearchParams({ ...reportParams, TYPEZK_RETN: includeReturns }),
  });
  const { rows, history } = await withArmtekHistoryRetry(async () => {
    const envelope = await report("getOrderPositionsReportByDate2", "1");
    const parsedRows = armtekReportRows(envelope.resp, envelope.messages);
    return { rows: parsedRows, history: parseArmtekHistoryRows(parsedRows) };
  }, signal, retryDelaysMs, authRetryDelaysMs);
  const returnDocsByPart = new Map<string, { latestDay: string | null; hasUnknownDate: boolean; signatures: string[] }>();
  for (const row of rows) {
    if (!armtekReturnDocument(row)) continue;
    const partKey = armtekPartKey(row.PIN, row.BRAND);
    const day = historyDate(row.ORDER_DATE, "compact")?.slice(0, 10) ?? null;
    const signature = JSON.stringify([
      historyText(row.ORDER, 100),
      armtekPosition(row.POSNR) ?? null,
      historyNumber(row.ZZKWMENG ?? row.KWMENG),
      historyText(row.ORDER_STATUS, 300),
      historyText(row.STATUS, 300),
      day,
    ]);
    let entry = returnDocsByPart.get(partKey);
    if (!entry) {
      entry = { latestDay: day, hasUnknownDate: day === null, signatures: [] };
      returnDocsByPart.set(partKey, entry);
    } else if (day === null) {
      entry.hasUnknownDate = true;
    } else if (!entry.latestDay || day > entry.latestDay) {
      entry.latestDay = day;
    }
    entry.signatures.push(signature);
  }
  if (!returnDocsByPart.size) return history;
  for (const entry of returnDocsByPart.values()) entry.signatures.sort();

  // The positions report has no link to the original sale. It narrows the invoice lookup by part,
  // excluding items that were never delivered or were ordered after the latest return for that part.
  const candidates = new Map<string, Map<string, OrderHistoryItem | null>>();
  const candidateSettled = new Map<string, boolean>();
  for (const order of history.orders) {
    const number = armtekPosition(order.number);
    if (!number) continue;
    const orderDay = order.date?.slice(0, 10) ?? null;
    const positions = new Map<string, OrderHistoryItem | null>();
    for (const item of order.items) {
      if (!item.positionId) continue;
      positions.set(item.positionId, positions.has(item.positionId) ? null : item);
    }
    for (const [position, item] of positions) {
      if (!item || armtekNonReturnableFulfillments.has(item.fulfillment)) {
        positions.delete(position);
        continue;
      }
      const partReturn = returnDocsByPart.get(armtekPartKey(item.article, item.brand));
      if (!partReturn || (!partReturn.hasUnknownDate && partReturn.latestDay && orderDay && orderDay > partReturn.latestDay)) {
        positions.delete(position);
      }
    }
    if (positions.size) {
      candidates.set(number, positions);
      candidateSettled.set(number, order.items.every((item) => armtekSettledFulfillments.has(item.fulfillment)));
    }
  }
  if (!candidates.size) return history;

  const accountKey = armtekHistoryAccountKey(credentials, vkorg, kunnrRg);
  const now = Date.now();
  const invoiceToCandidateOrders = new Map<string, Set<string>>();
  let allCandidateInvoicesCached = true;
  for (const [number, settled] of candidateSettled) {
    const cached = settled ? armtekSettledOrderInvoicesCache.get(`${accountKey}\0${number}`) : undefined;
    if (!cached || cached.expiresAt <= now) {
      allCandidateInvoicesCached = false;
      break;
    }
    for (const invoice of cached.invoices) {
      let orders = invoiceToCandidateOrders.get(invoice);
      if (!orders) { orders = new Set(); invoiceToCandidateOrders.set(invoice, orders); }
      orders.add(number);
    }
  }

  if (!allCandidateInvoicesCached) {
    invoiceToCandidateOrders.clear();
    const orderInvoices = new Map<string, Set<string>>();
    const orderReportRows = await withArmtekHistoryRetry(async () => {
      const envelope = await report("getOrderReportByDate", "0");
      return armtekReportRows(envelope.resp, envelope.messages);
    }, signal, retryDelaysMs, authRetryDelaysMs);
    for (const row of orderReportRows) {
      const number = armtekPosition(row.ORDER);
      const invoice = historyText(row.INVOICE, 10);
      if (number && candidates.has(number) && invoice && /^\d{1,10}$/.test(invoice) && Number(invoice) > 0) {
        const padded = invoice.padStart(10, "0");
        let orders = invoiceToCandidateOrders.get(padded);
        if (!orders) { orders = new Set(); invoiceToCandidateOrders.set(padded, orders); }
        orders.add(number);
        let invoices = orderInvoices.get(number);
        if (!invoices) { invoices = new Set(); orderInvoices.set(number, invoices); }
        invoices.add(padded);
      }
    }
    const expiresAt = Date.now() + armtekHistoryCacheTtlMs;
    for (const [number, invoices] of orderInvoices) {
      if (candidateSettled.get(number) && invoices.size) {
        setBoundedCacheEntry(
          armtekSettledOrderInvoicesCache,
          `${accountKey}\0${number}`,
          { invoices: [...invoices].sort(), expiresAt },
          maxArmtekOrderInvoicesCacheEntries,
        );
      }
    }
  }

  const returnedByItem = new Map<OrderHistoryItem, number>();
  // Read uncached relevant invoices sequentially to avoid triggering Armtek per-login concurrent request limits.
  for (const [invoice, orderNumbers] of invoiceToCandidateOrders) {
    signal.throwIfAborted();
    const relevantPartKeys = new Set<string>();
    for (const number of orderNumbers) {
      const positions = candidates.get(number);
      if (!positions) continue;
      for (const item of positions.values()) {
        if (item) relevantPartKeys.add(armtekPartKey(item.article, item.brand));
      }
    }
    const returnSignature = JSON.stringify(
      [...relevantPartKeys].sort().map((partKey) => [partKey, returnDocsByPart.get(partKey)?.signatures ?? []]),
    );
    const cacheKey = `${accountKey}\0${invoice}`;
    const cached = armtekInvoiceCache.get(cacheKey);
    let items: Array<Record<string, unknown>>;
    if (cached && cached.expiresAt > Date.now() && cached.returnSignature === returnSignature) {
      items = cached.items;
    } else {
      items = await withArmtekHistoryRetry(async () => {
        const response = await requestArmtek<{ ITEMS?: unknown }>("ws_invoice/getInvoice", credentials, { method: "GET", signal,
          params: new URLSearchParams({ VKORG: vkorg, KUNRG: kunnrRg, INVOICE: invoice, REFLAG: "1" }) });
        if (!response || typeof response !== "object" || Array.isArray(response) || response.ITEMS === undefined || response.ITEMS === null) {
          throw new SupplierIntegrationError("Armtek invoice items are invalid", { diagnosticCode: "armtek_invoice_invalid" });
        }
        return array(response.ITEMS) as Array<Record<string, unknown>>;
      }, signal, retryDelaysMs, authRetryDelaysMs);
      setBoundedCacheEntry(
        armtekInvoiceCache,
        cacheKey,
        { items, returnSignature, expiresAt: Date.now() + armtekHistoryCacheTtlMs },
        maxArmtekInvoiceCacheEntries,
      );
    }
    const seen = new Map<string, { item: OrderHistoryItem; returned: number }>();
    for (const row of items) {
      const number = armtekPosition(row?.ORDER);
      const position = armtekPosition(row?.ORDER_POS);
      const item = number && position ? candidates.get(number)?.get(position) : null;
      if (!item || armtekPartKey(item.article, item.brand) !== armtekPartKey(row.PIN, row.BRAND)) continue;
      const returned = historyNumber(row.RETMG);
      if (returned === null) {
        throw new SupplierIntegrationError("Armtek invoice returned quantity is invalid", { diagnosticCode: "armtek_invoice_return_invalid" });
      }
      const invoicePosition = armtekPosition(row.POSNR);
      if (!invoicePosition) {
        throw new SupplierIntegrationError("Armtek invoice return position is invalid", { diagnosticCode: "armtek_invoice_return_position_invalid" });
      }
      const previous = seen.get(invoicePosition);
      if (previous) {
        if (previous.item !== item || previous.returned !== returned) {
          throw new SupplierIntegrationError("Armtek invoice return rows conflict", { diagnosticCode: "armtek_invoice_return_conflict" });
        }
        continue;
      }
      seen.set(invoicePosition, { item, returned });
      if (returned > 0) returnedByItem.set(item, (returnedByItem.get(item) ?? 0) + returned);
    }
  }
  for (const [item, returned] of returnedByItem) {
    if (returned > item.quantity) {
      throw new SupplierIntegrationError("Armtek returned quantity exceeds ordered quantity", { diagnosticCode: "armtek_return_exceeds_order" });
    }
    applyArmtekReturn(item, returned);
  }
  return history;
}

interface ArmtekOrderAllocation {
  POSNR?: unknown;
  KWMENG?: unknown;
  VBELN?: unknown;
  KEYZAK?: unknown;
  PRICE?: unknown;
  DLVDT?: unknown;
}

interface ArmtekOrderItem {
  PIN?: unknown;
  BRAND?: unknown;
  KEYZAK?: unknown;
  REMAIN?: unknown;
  ERROR?: unknown;
  RESULT?: unknown;
}

function array(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return [value];
  return [];
}

function nonNegativeInteger(value: unknown): number | null {
  const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof number === "number" && Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function positivePrice(value: unknown): number | undefined {
  const number = typeof value === "string" && /^\d+(?:[.,]\d{1,2})?$/.test(value.trim())
    ? Number(value.trim().replace(",", ".")) : value;
  return typeof number === "number" && Number.isFinite(number) && number > 0 ? number : undefined;
}

function shortText(value: unknown, max = 100): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : undefined;
}

function armtekDate(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{14}$/.test(value)) return undefined;
  const [year, month, day, hour, minute, second] = [value.slice(0, 4), value.slice(4, 6), value.slice(6, 8),
    value.slice(8, 10), value.slice(10, 12), value.slice(12, 14)].map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
    || date.getUTCHours() !== hour || date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) return undefined;
  return `${value.slice(6, 8)}.${value.slice(4, 6)}.${value.slice(0, 4)} ${value.slice(8, 10)}:${value.slice(10, 12)}`;
}

export function parseArmtekOrderDetails(payload: unknown, receipt: ArmtekOrderReceipt, line: PurchaseLine): ArmtekOrderReceipt {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return receipt;
  const response = payload as { HEADER?: unknown; ITEMS?: unknown };
  const header = array(response.HEADER).find((value) => value && typeof value === "object" && !Array.isArray(value)
    && (value as { ORDER?: unknown }).ORDER === receipt.orderId) as Record<string, unknown> | undefined;
  if (!header) return receipt;
  const item = array(response.ITEMS).find((value) => value && typeof value === "object" && !Array.isArray(value)
    && (value as { PIN?: unknown; BRAND?: unknown }).PIN === line.result.article
    && (value as { PIN?: unknown; BRAND?: unknown }).BRAND === line.result.brand
    && (!receipt.positionId || armtekPosition((value as { POSNR?: unknown }).POSNR) === receipt.positionId)) as Record<string, unknown> | undefined;
  return { ...receipt,
    ...(shortText(header.ORDER_STATUS) ? { status: shortText(header.ORDER_STATUS) } : {}),
    ...(armtekDate(header.ORDER_DATE) ? { createdAt: armtekDate(header.ORDER_DATE) } : {}),
    ...(shortText(header.INCOTERMS_TXT) ? { deliveryType: shortText(header.INCOTERMS_TXT) } : {}),
    ...(shortText(header.ADDRZA) ? { deliveryAddress: shortText(header.ADDRZA) } : {}),
    ...(positivePrice(header.ORDER_SUM) ? { total: positivePrice(header.ORDER_SUM) } : {}),
    ...(item && shortText(item.STATUS) ? { itemStatus: shortText(item.STATUS) } : {}),
  };
}

export function parseArmtekOrderResult(payload: unknown, lines: PurchaseLine[]): OrderGroupResult {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new SupplierIntegrationError("Armtek order response is invalid");
  const items = (payload as { ITEMS?: unknown }).ITEMS;
  const records = array(items);
  if (records.length !== lines.length) throw new SupplierIntegrationError("Armtek order response has unexpected line count");
  const confirmed: OrderGroupResult["confirmed"] = [];
  const rejected: OrderGroupResult["rejected"] = [];
  for (const [index, line] of lines.entries()) {
    if (line.reference.supplier !== "armtek") throw new SupplierIntegrationError("Armtek order line has invalid supplier");
    const item = records[index] as ArmtekOrderItem | null;
    if (!item || typeof item !== "object" || item.PIN !== line.result.article || item.BRAND !== line.result.brand
      || item.KEYZAK !== line.reference.keyzak) throw new SupplierIntegrationError("Armtek order response line does not match request");
    const remain = nonNegativeInteger(item.REMAIN);
    if (remain === null || remain > line.quantity) throw new SupplierIntegrationError("Armtek order response has invalid remainder");
    const acceptedQuantity = line.quantity - remain;
    const allocations = array(item.RESULT);
    if (acceptedQuantity > 0) {
      let allocated = 0;
      const orderIds: string[] = [];
      const armtekOrders: ArmtekOrderReceipt[] = [];
      for (const raw of allocations) {
        const allocation = raw as ArmtekOrderAllocation | null;
        const quantity = nonNegativeInteger(allocation?.KWMENG);
        const orderId = typeof allocation?.VBELN === "string" ? allocation.VBELN.trim() : "";
        if (quantity === null || quantity < 1 || !orderId || allocation?.KEYZAK !== line.reference.keyzak) {
          throw new SupplierIntegrationError("Armtek order allocation is incomplete");
        }
        allocated += quantity;
        if (!orderIds.includes(orderId)) orderIds.push(orderId);
        const price = positivePrice(allocation?.PRICE);
        const positionId = armtekPosition(allocation?.POSNR);
        armtekOrders.push({ orderId, quantity,
          ...(positionId ? { positionId } : {}),
          ...(line.reference.returnDays !== undefined ? { returnDays: line.reference.returnDays } : {}),
          ...(price ? { price } : {}),
          ...(armtekDate(allocation?.DLVDT) ? { deliveryAt: armtekDate(allocation?.DLVDT) } : {}) });
      }
      if (allocated !== acceptedQuantity) throw new SupplierIntegrationError("Armtek order allocation quantity does not match");
      confirmed.push({ id: line.id, acceptedQuantity, orderIds, armtekOrders,
        ...(remain > 0 ? { message: "Armtek подтвердил только часть запрошенного количества." } : {}) });
    }
    if (remain > 0 && acceptedQuantity === 0) rejected.push({ id: line.id, message: "Armtek не подтвердил запрошенное количество." });
  }
  return { confirmed, rejected };
}

export async function placeArmtekOrder(lines: PurchaseLine[], credentials: ArmtekCredentials, signal: AbortSignal): Promise<OrderGroupResult> {
  const resolved = await resolveArmtekConfig(credentials, signal);
  const params = new URLSearchParams({ VKORG: resolved.vkorg, KUNRG: resolved.kunnrRg, DBTYP: "3" });
  if (resolved.kunnrZa) params.set("KUNZA", resolved.kunnrZa);
  if (resolved.incoterms) params.set("INCOTERMS", resolved.incoterms);
  if (resolved.vbeln) params.set("VBELN", resolved.vbeln);
  for (const [index, line] of lines.entries()) {
    if (line.reference.supplier !== "armtek") throw new SupplierIntegrationError("Armtek order received another supplier's line");
    const prefix = `ITEMS[${index}]`;
    params.set(`${prefix}[PIN]`, line.result.article);
    params.set(`${prefix}[BRAND]`, line.result.brand);
    params.set(`${prefix}[KWMENG]`, String(line.quantity));
    params.set(`${prefix}[KEYZAK]`, line.reference.keyzak);
    params.set(`${prefix}[PRICEMAX]`, String(line.result.price));
  }
  const result = await requestArmtek<unknown>("ws_order/createOrder", credentials, { method: "POST", params, signal });
  const parsed = parseArmtekOrderResult(result, lines);
  const byId = new Map(lines.map((line) => [line.id, line]));
  const detailsByOrder = new Map<string, unknown>();
  const detailSignal = createBoundedAbortSignal(signal, 5_000, "Armtek order details timed out");
  try {
    for (const confirmed of parsed.confirmed) {
      const line = byId.get(confirmed.id);
      if (!line) continue;
      for (const receipt of confirmed.armtekOrders ?? []) {
        try {
          let order = detailsByOrder.get(receipt.orderId);
          if (!order) {
            order = await requestArmtek<unknown>("ws_order/getOrder", credentials, { method: "GET",
              params: new URLSearchParams({ VKORG: resolved.vkorg, KUNRG: resolved.kunnrRg, ORDER: receipt.orderId }),
              signal: detailSignal.signal });
            detailsByOrder.set(receipt.orderId, order);
          }
          Object.assign(receipt, parseArmtekOrderDetails(order, receipt, line));
        } catch {
          // Creation has already been confirmed; optional read-only details must not turn it into a failed order.
        }
      }
    }
  } finally { detailSignal.dispose(); }
  return parsed;
}
