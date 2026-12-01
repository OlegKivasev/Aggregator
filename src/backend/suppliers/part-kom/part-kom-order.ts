import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { CheckoutDetails, OrderGroupResult, PartKomOrderChoices, PartKomOrderReceipt } from "../../purchasing/order-contract.ts";
import type { OrderHistoryItem, OrderHistory } from "../../purchasing/order-history-contract.ts";
import { historyNumber } from "../../purchasing/order-history-values.ts";
import { samePurchaseArticle, type PurchaseLine } from "../../purchasing/purchase-offer.ts";
import type { PartKomCredentials } from "../../types.ts";
import { SupplierAuthError, SupplierIntegrationError } from "../errors.ts";
import { siteHttpRequest, type SiteHttpResponse } from "../site-http.ts";
import { parsePartKomApiResponse } from "./part-kom-api-adapter.ts";

const origin = "https://ws.part-kom.ru/v4/";
const maxBytes = 5 * 1024 * 1024;
const historyLimit = 500;
const motionPollDelaysMs = [0, 500, 1000, 1500, 2000, 3000];

const partKomRefusalMessages: Record<number, string> = {
  1: "Не указан номер детали",
  2: "Не указан идентификатор производителя детали",
  3: "Не указана цена",
  4: "Не указан номер склада",
  5: "Не указано количество",
  6: "Идентификатор производителя должен быть целым числом",
  7: "Цена должна быть целым числом",
  8: "Номер склада должен быть целым числом",
  9: "Количество должно быть целым числом",
  10: "Предложение не актуально и недоступно для заказа",
  11: "Требуемое количество недоступно",
  12: "Изменение цены",
  14: "Самовывоз для этой детали запрещён",
  15: "Нет детали на выбранном складе",
  16: "Доставка в указанное время невозможна",
  17: "Невозможно изменить время доставки",
  18: "Для данного склада сумма заказа меньше установленной минимальной",
  19: "Неверные параметры экспресс-доставки",
  20: "Неверные параметры самовывоза",
  21: "Деталь отсутствует на складе",
};
const partKomTechnicalErrorCode = 13;

export interface PartKomOrderTransport {
  postOrder(fields: Record<string, string>, credentials: PartKomCredentials, signal: AbortSignal): Promise<SiteHttpResponse>;
  getMotion(reference: string, credentials: PartKomCredentials, signal: AbortSignal): Promise<unknown>;
  wait(ms: number, signal: AbortSignal): Promise<void>;
}

async function rawRequest(path: string, credentials: PartKomCredentials, signal: AbortSignal,
  post?: { contentType: string; body: string }): Promise<SiteHttpResponse> {
  const url = new URL(path, origin);
  if (url.origin !== new URL(origin).origin) throw new SupplierIntegrationError("Invalid PartKOM order URL");
  return siteHttpRequest(url, { signal, timeoutMs: 30_000, maxResponseBytes: maxBytes,
    method: post ? "POST" : "GET", body: post?.body,
    headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${credentials.login}:${credentials.password}`).toString("base64")}`,
      ...(post ? { "Content-Type": post.contentType } : {}) } });
}

async function request(path: string, credentials: PartKomCredentials, signal: AbortSignal): Promise<unknown> {
  return parsePartKomApiResponse(await rawRequest(path, credentials, signal));
}

const defaultOrderTransport: PartKomOrderTransport = {
  postOrder: (fields, credentials, signal) => rawRequest("basket/order", credentials, signal, multipart(fields)),
  getMotion: (reference, credentials, signal) => request(`basket/motion/${encodeURIComponent(reference)}`, credentials, signal),
  wait: (ms, signal) => delay(ms, undefined, { signal }),
};

export function getPartKomOrderChoices(): PartKomOrderChoices {
  return { deliveries: [{ id: "regular", type: "regular", label: "Регулярная доставка (ближайшая волна)" }] };
}

function historyText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && text.length <= maxLength ? text : null;
}

function historyDate(value: unknown): string | null {
  const text = historyText(value, 32);
  const match = text?.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) return null;
  const [, year, month, day, hour = "00", minute = "00", second = "00"] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
  return date.getFullYear() === Number(year) && date.getMonth() === Number(month) - 1 && date.getDate() === Number(day)
    && date.getHours() === Number(hour) && date.getMinutes() === Number(minute) && date.getSeconds() === Number(second) ? text : null;
}

function historyPrice(value: unknown): number | null {
  const raw = typeof value === "number" ? value : typeof value === "string" && /^\d+(?:[.,]\d{1,2})?$/.test(value.trim())
    ? Number(value.trim().replace(",", ".")) : Number.NaN;
  return Number.isFinite(raw) && raw >= 0 ? raw : null;
}

interface PartKomHistoryMovement {
  state?: unknown;
  stateTxt?: unknown;
  releaseCount?: unknown;
  refusalCount?: unknown;
  storeCount?: unknown;
}

function partKomHistoryStatus(row: PartKomHistoryMovement, quantity: number): Pick<OrderHistoryItem, "status" | "fulfillment" | "fulfillmentQuantities" | "cancelledQuantity" | "deliveredQuantity"> {
  const count = (value: unknown) => {
    const parsed = historyNumber(value);
    return parsed !== null && Number.isSafeInteger(parsed) && parsed <= quantity ? parsed : null;
  };
  const released = count(row.releaseCount);
  const refused = count(row.refusalCount);
  const stored = count(row.storeCount);
  const status = historyText(row.stateTxt, 300);
  if (released !== null && refused !== null && released + refused > quantity) {
    return { status, fulfillment: "unknown" };
  }
  if (released === quantity) return { status: `Выдано ${released} из ${quantity} шт.`, fulfillment: "delivered" };
  if (refused === quantity) return { status: `Отменено ${refused} из ${quantity} шт.`, fulfillment: "cancelled" };
  if (released !== null && released > 0 || refused !== null && refused > 0) {
    const details = [released ? `Выдано ${released} из ${quantity} шт.` : null,
      refused ? `Отменено ${refused} из ${quantity} шт.` : null, stored ? `На складе: ${stored} шт.` : null].filter(Boolean);
    const settled = released !== null && refused !== null && released + refused === quantity;
    return { status: details.join("; "), fulfillment: settled ? "partially_cancelled" : "partial",
      ...(refused ? { cancelledQuantity: refused } : {}),
      ...(released ? { deliveredQuantity: released } : {}),
      ...(settled ? { fulfillmentQuantities: { delivered: released, cancelled: refused } } : {}) };
  }
  if (stored === quantity) return { status: `На складе ${stored} из ${quantity} шт.`, fulfillment: "ready" };
  if (stored !== null && stored > 0) return { status: `На складе ${stored} из ${quantity} шт.`, fulfillment: "partial" };
  const text = status?.toLocaleLowerCase().replaceAll("ё", "е") ?? "";
  if (/^выдан(?:о)?(?:\s|$|\()/u.test(text)) return { status, fulfillment: "delivered" };
  if (/^(?:заказ )?(?:отменен|аннулирован|отклонен)(?:\s|$|[.])/u.test(text)) return { status, fulfillment: "cancelled" };
  if (/^(?:на складе|готов к выдаче|готов к отгрузке)(?:\s|$|[.])/u.test(text)) return { status, fulfillment: "ready" };
  if (/^(?:заказ )?(?:передан в службу доставки|передан водителю|передан поставщику|принят в работу|доставляется|в пути|отгружен)(?:\s|$|[.])/u.test(text)
    || /^(?:заказан у поставщика|заказанный артикул в пути на склад партком)(?:\s|$|[.])/u.test(text)) {
    return { status, fulfillment: "in_transit" };
  }
  if (/^(?:в работе|заказан|заказ принят|ожидает подтверждения)(?:\s|$|[.])/u.test(text)) {
    return { status, fulfillment: "processing" };
  }
  if (!status && (row.state === 0 || row.state === "0")) {
    return { status: "Принят в работу", fulfillment: "in_transit" };
  }
  return { status, fulfillment: "unknown" };
}

export function parsePartKomOrderHistory(payload: unknown): OrderHistory {
  if (!Array.isArray(payload) || payload.length > historyLimit) throw new SupplierIntegrationError("PartKOM order history is invalid");
  const orders = new Map<string, OrderHistory["orders"][number]>();
  for (const entry of payload) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new SupplierIntegrationError("PartKOM order history item is invalid");
    const row = entry as Record<string, unknown>;
    const number = typeof row.orderNumber === "number" && Number.isSafeInteger(row.orderNumber) && row.orderNumber > 0
      ? String(row.orderNumber) : historyText(row.orderNumber, 100);
    const article = historyText(row.detailNum, 128);
    const quantity = historyNumber(row.quantity);
    if (!number || !article || quantity === null || !Number.isSafeInteger(quantity) || quantity < 1) {
      throw new SupplierIntegrationError("PartKOM order history item is incomplete");
    }
    const receipt: NonNullable<OrderHistoryItem["receipt"]> = {};
    const status = historyText(row.stateTxt, 300);
    const comment = historyText(row.comment, 500);
    if (status) receipt.status = status;
    if (comment) receipt.comment = comment;
    for (const key of ["refusalCount", "storeCount", "releaseCount"] as const) {
      const count = historyNumber(row[key]);
      if (count !== null && Number.isSafeInteger(count) && count <= quantity) receipt[key] = count;
    }
    const item: OrderHistoryItem = {
      article, brand: historyText(row.maker, 200), title: historyText(row.description, 500), quantity,
      price: historyPrice(row.price), ...partKomHistoryStatus(row, quantity),
      expectedDate: historyDate(row.expectedDate), guaranteedDate: historyDate(row.guaranteedDate),
      warehouse: historyText(row.placement, 200),
      ...(Object.keys(receipt).length ? { receipt } : {}),
    };
    const order = orders.get(number);
    if (order) {
      order.items.push(item);
      if (!order.date) order.date = historyDate(row.orderDate);
    } else orders.set(number, { number, date: historyDate(row.orderDate), items: [item] });
  }
  return { orders: [...orders.values()].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")), limited: payload.length === historyLimit };
}

export async function listPartKomOrderHistory(credentials: PartKomCredentials, archive: boolean, signal: AbortSignal): Promise<OrderHistory> {
  const params = new URLSearchParams({ limit: String(historyLimit) });
  if (archive) params.set("archive", "1");
  return parsePartKomOrderHistory(await request(`basket/motion?${params}`, credentials, signal));
}

function multipart(fields: Record<string, string>): { contentType: string; body: string } {
  const boundary = `aggregator-${randomUUID()}`;
  const body = Object.entries(fields).map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join("")
    + `--${boundary}--\r\n`;
  return { contentType: `multipart/form-data; boundary=${boundary}`, body };
}

export function parsePartKomMotion(payload: unknown, line: PurchaseLine): OrderGroupResult | null {
  if (!Array.isArray(payload) || line.reference.supplier !== "part-kom") throw new SupplierIntegrationError("PartKOM order history is invalid");
  const matches = payload.filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry));
  if (!matches.length) return null;
  const confirmed: OrderGroupResult["confirmed"] = [];
  let total = 0;
  const orderIds: string[] = [];
  const partKomOrders: PartKomOrderReceipt[] = [];
  for (const item of matches) {
    const value = item as Record<string, unknown>;
    const id = typeof value.orderNumber === "string" || typeof value.orderNumber === "number" ? String(value.orderNumber).trim() : "";
    const quantity = historyNumber(value.quantity);
    const detailNum = typeof value.detailNum === "string" ? value.detailNum.trim() : "";
    const providerId = typeof value.providerId === "string" || typeof value.providerId === "number" ? String(value.providerId).trim() : "";
    if (!id || quantity === null || !Number.isSafeInteger(quantity) || quantity < 1
      || !detailNum || !samePurchaseArticle(detailNum, line.result.article)
      || providerId !== line.reference.providerId) {
      throw new SupplierIntegrationError("PartKOM order history does not match the requested item");
    }
    total += quantity;
    if (!orderIds.includes(id)) orderIds.push(id);
    const receipt: PartKomOrderReceipt = { orderNumber: id, quantity };
    for (const [key, limit] of [["orderDate", 100], ["detailNum", 128], ["maker", 200], ["description", 500],
      ["stateTxt", 300], ["expectedDate", 100], ["guaranteedDate", 100], ["placement", 200], ["comment", 500]] as const) {
      const text = value[key];
      if (typeof text === "string" && text.trim() && text.length <= limit) receipt[key] = text.trim();
    }
    for (const key of ["refusalCount", "storeCount", "releaseCount"] as const) {
      const count = historyNumber(value[key]);
      if (count !== null && Number.isSafeInteger(count) && count >= 0 && count <= quantity) receipt[key] = count;
    }
    const rawPrice = value.price;
    const price = typeof rawPrice === "number" ? rawPrice : typeof rawPrice === "string" && /^\d+(?:[.,]\d{1,2})?$/.test(rawPrice.trim())
      ? Number(rawPrice.trim().replace(",", ".")) : Number.NaN;
    if (Number.isFinite(price) && price > 0) receipt.price = price;
    partKomOrders.push(receipt);
  }
  if (total > line.quantity) throw new SupplierIntegrationError("PartKOM confirmed too many items");
  if (total > 0) confirmed.push({ id: line.id, acceptedQuantity: total, orderIds, partKomOrders,
    ...(total < line.quantity ? { message: "PartKOM подтвердил только часть количества." } : {}) });
  return { confirmed, rejected: total === 0 ? [{ id: line.id, message: "PartKOM не принял позицию." }] : [] };
}

function parsePartKomOrderPostBody(body: string): unknown {
  const cleaned = body.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned);
    if (typeof parsed === "string") {
      try { return JSON.parse(parsed) as unknown; }
      catch { return parsed; }
    }
    return parsed;
  } catch {
    return undefined;
  }
}

function parseErrorCode(value: unknown): number | null {
  const parsed = historyNumber(value);
  return parsed !== null && Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 99 ? parsed : null;
}

function extractPartKomErrorCodes(payload: unknown, depth = 0): number[] {
  if (depth > 4 || payload === null || payload === undefined) return [];
  if (Array.isArray(payload)) return payload.flatMap((entry) => extractPartKomErrorCodes(entry, depth + 1));
  if (typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  const codes: number[] = [];
  for (const key of ["errorCode", "error_code", "code", "error"]) {
    const code = parseErrorCode(record[key]);
    if (code !== null) codes.push(code);
  }
  for (const key of ["errors", "data", "orderItems", "items"]) {
    if (record[key] !== undefined) codes.push(...extractPartKomErrorCodes(record[key], depth + 1));
  }
  for (const [key, value] of Object.entries(record)) {
    if (/^\d+$/.test(key)) codes.push(...extractPartKomErrorCodes(value, depth + 1));
  }
  return [...new Set(codes)];
}

function hasPartKomErrorFlag(payload: unknown, depth = 0): boolean {
  if (depth > 4 || payload === null || payload === undefined) return false;
  if (Array.isArray(payload)) return payload.some((entry) => hasPartKomErrorFlag(entry, depth + 1));
  if (typeof payload !== "object") return false;
  const record = payload as Record<string, unknown>;
  if (record.success === false || record.status === "error") return true;
  for (const key of ["error", "errorMessage", "error_message", "err"]) {
    const val = record[key];
    if (typeof val === "string" && val.trim() && val.trim() !== "0" && val.trim().toLowerCase() !== "false") return true;
    if (typeof val === "number" && Number.isFinite(val) && val !== 0) return true;
    if (val === true) return true;
  }
  for (const key of ["errors", "data", "orderItems", "items"]) {
    const val = record[key];
    if (Array.isArray(val) && val.length > 0 && key === "errors") return true;
    if (val && typeof val === "object" && hasPartKomErrorFlag(val, depth + 1)) return true;
  }
  for (const [key, value] of Object.entries(record)) {
    if (/^\d+$/.test(key) && hasPartKomErrorFlag(value, depth + 1)) return true;
  }
  return false;
}

function extractPartKomOrderItems(payload: unknown): Record<string, unknown>[] {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    return payload.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object" && !Array.isArray(entry));
  }
  if (typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  if (record.success === true && Array.isArray(record.data)) return extractPartKomOrderItems(record.data);
  for (const key of ["orderItems", "items", "data"]) {
    if (Array.isArray(record[key])) return extractPartKomOrderItems(record[key]);
  }
  const numericEntries = Object.entries(record)
    .filter(([key, value]) => /^\d+$/.test(key) && value && typeof value === "object" && !Array.isArray(value))
    .map(([, value]) => value as Record<string, unknown>);
  if (numericEntries.length) return numericEntries;
  return [record];
}

function tryConfirmFromOrderResponse(payload: unknown, line: PurchaseLine): OrderGroupResult | null {
  const items = extractPartKomOrderItems(payload);
  if (!items.length) return null;
  const normalized = items.map((item) => ({
    ...item,
    orderNumber: item.orderNumber ?? item.order_number ?? item.orderId ?? item.order_id,
    detailNum: item.detailNum ?? item.detail_num ?? item.number,
    providerId: item.providerId ?? item.provider_id,
  }));
  if (!normalized.every((item) => item.orderNumber !== undefined && item.orderNumber !== null && String(item.orderNumber).trim() !== "")) {
    return null;
  }
  try {
    return parsePartKomMotion(normalized, line);
  } catch {
    return null;
  }
}

function formatPartKomRefusal(line: PurchaseLine, reason: string, code?: number): string {
  const label = `${line.result.article} (${line.result.brand})`;
  return code !== undefined ? `${label}: ${reason} (код ${code}).` : `${label}: ${reason}.`;
}

type PartKomOrderPostOutcome =
  | { kind: "refused"; message: string }
  | { kind: "technical_error"; code: number }
  | { kind: "accepted"; confirmation: OrderGroupResult | null }
  | { kind: "uncertain_http"; status: number };

function inspectPartKomOrderResponse(response: SiteHttpResponse, line: PurchaseLine): PartKomOrderPostOutcome {
  const payload = parsePartKomOrderPostBody(response.body);
  const codes = extractPartKomErrorCodes(payload);
  for (const code of codes) {
    if (Object.hasOwn(partKomRefusalMessages, code)) {
      return { kind: "refused", message: formatPartKomRefusal(line, partKomRefusalMessages[code], code) };
    }
  }
  if (codes.includes(partKomTechnicalErrorCode)) {
    return { kind: "technical_error", code: partKomTechnicalErrorCode };
  }
  if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
    return { kind: "refused", message: formatPartKomRefusal(line, "Поставщик отклонил позицию") };
  }
  if (response.status < 200 || response.status >= 300) {
    return { kind: "uncertain_http", status: response.status };
  }
  const confirmation = hasPartKomErrorFlag(payload) ? null : tryConfirmFromOrderResponse(payload, line);
  if (!confirmation && hasPartKomErrorFlag(payload)) {
    return { kind: "refused", message: formatPartKomRefusal(line, "Поставщик отклонил позицию") };
  }
  return { kind: "accepted", confirmation };
}

export async function placePartKomOrder(line: PurchaseLine, credentials: PartKomCredentials, details: CheckoutDetails,
  attemptId: string, signal: AbortSignal, transport: PartKomOrderTransport = defaultOrderTransport): Promise<OrderGroupResult> {
  if (line.reference.supplier !== "part-kom") throw new SupplierIntegrationError("PartKOM order received another supplier's line");
  if (!Number.isFinite(line.result.price) || line.result.price <= 0) throw new SupplierIntegrationError("PartKOM order price is invalid");
  if (details.partKom?.deliveryId !== "regular") throw new SupplierIntegrationError("PartKOM delivery choice is invalid");
  const reference = attemptId.replaceAll("-", "");
  const fields: Record<string, string> = {
    flagTest: "0", returnOnSuccess: "1", "orderItems[0][detailNum]": line.result.article,
    "orderItems[0][makerId]": line.reference.makerId, "orderItems[0][providerId]": line.reference.providerId,
    "orderItems[0][price]": String(line.result.price), "orderItems[0][quantity]": String(line.quantity),
    "orderItems[0][reference]": reference, "orderItems[0][reorderAgreement]": "0",
    "orderItems[0][possibleIncreasePrice]": "0", "orderItems[0][possibleIncreaseDeliveryDate]": "0",
    "orderItems[0][delivery]": "regular",
  };
  let postConfirmation: OrderGroupResult | null = null;
  let postError: unknown = null;
  try {
    const response = await transport.postOrder(fields, credentials, signal);
    if (response.status === 401 || response.status === 403) {
      return { confirmed: [], rejected: [{ id: line.id, message: "Отклонён доступ к API." }] };
    }
    const outcome = inspectPartKomOrderResponse(response, line);
    if (outcome.kind === "refused") {
      return { confirmed: [], rejected: [{ id: line.id, message: outcome.message }] };
    }
    if (outcome.kind === "technical_error") {
      postError = new SupplierIntegrationError("PartKOM returned technical error 13", {
        diagnosticCode: `part_kom_error_${outcome.code}`,
        publicMessage: `PartKOM вернул техническую ошибку (код ${outcome.code}). Проверьте кабинет поставщика перед повторной попыткой.`,
      });
    } else if (outcome.kind === "uncertain_http") {
      postError = new SupplierIntegrationError(`PartKOM order request failed with HTTP ${outcome.status}`, {
        publicMessage: `PartKOM вернул ошибку сервера (HTTP ${outcome.status}). Проверьте кабинет поставщика перед повторной попыткой.`,
      });
    } else {
      postConfirmation = outcome.confirmation;
    }
  } catch (error) {
    if (error instanceof SupplierAuthError) {
      return { confirmed: [], rejected: [{ id: line.id, message: "Отклонён доступ к API." }] };
    }
    if (signal.aborted) throw error;
    postError = error;
  }

  let motionError: unknown = null;
  for (let index = 0; index < motionPollDelaysMs.length; index++) {
    if (signal.aborted) break;
    const waitMs = motionPollDelaysMs[index];
    if (waitMs > 0) {
      try { await transport.wait(waitMs, signal); }
      catch { break; }
    }
    try {
      const result = parsePartKomMotion(await transport.getMotion(reference, credentials, signal), line);
      if (result) return result;
    } catch (error) {
      if (signal.aborted || error instanceof SupplierAuthError) throw error;
      motionError = error;
    }
  }

  if (postConfirmation) return postConfirmation;
  if (postError) throw postError;
  if (motionError) throw motionError;
  throw new SupplierIntegrationError("PartKOM order status cannot be confirmed", {
    publicMessage: "PartKOM не подтвердил статус заказа в истории. Проверьте кабинет поставщика перед повторной попыткой.",
  });
}
