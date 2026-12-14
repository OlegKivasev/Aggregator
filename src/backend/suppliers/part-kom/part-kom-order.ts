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

export interface PartKomMotionListQuery {
  detailNum?: string;
  maker?: string;
  orderNumber?: string;
  limit?: number;
}

export interface PartKomOrderTransport {
  postOrder(fields: Record<string, string>, credentials: PartKomCredentials, signal: AbortSignal): Promise<SiteHttpResponse>;
  getMotion(reference: string, credentials: PartKomCredentials, signal: AbortSignal): Promise<unknown>;
  listMotion?(query: PartKomMotionListQuery, credentials: PartKomCredentials, signal: AbortSignal): Promise<unknown>;
  wait(ms: number, signal: AbortSignal): Promise<void>;
}

async function rawRequest(path: string, credentials: PartKomCredentials, signal: AbortSignal,
  post?: { contentType: string; body: string }, timeoutMs = 30_000): Promise<SiteHttpResponse> {
  const url = new URL(path, origin);
  if (url.origin !== new URL(origin).origin) throw new SupplierIntegrationError("Invalid PartKOM order URL");
  return siteHttpRequest(url, { signal, timeoutMs, maxResponseBytes: maxBytes,
    method: post ? "POST" : "GET", body: post?.body,
    headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${credentials.login}:${credentials.password}`).toString("base64")}`,
      ...(post ? { "Content-Type": post.contentType, "Content-Length": String(Buffer.byteLength(post.body, "utf8")) } : {}) } });
}

async function request(path: string, credentials: PartKomCredentials, signal: AbortSignal): Promise<unknown> {
  return parsePartKomApiResponse(await rawRequest(path, credentials, signal));
}

export function parsePartKomMotionHttpResponse(response: SiteHttpResponse): unknown {
  const payload = parsePartKomOrderPostBody(response.body);
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const problem = payload as Record<string, unknown>;
    for (const field of ["message", "detail", "error", "title"]) {
      if (typeof problem[field] === "string" && /wrong\s+ip|ip(?:\s+address|-адрес)/i.test(problem[field])) {
        throw new SupplierIntegrationError("PartKOM API rejected the server IP address", {
          publicMessage: "PartKOM API access is not allowed from this server IP address",
        });
      }
    }
  }
  if (response.status === 401 || response.status === 403) {
    throw new SupplierAuthError("PartKOM API rejected the configured credentials");
  }
  if (response.status === 404) return [];
  if (response.status < 200 || response.status >= 300) {
    throw new SupplierIntegrationError(`PartKOM API returned HTTP ${response.status}`, {
      publicMessage: "PartKOM API is temporarily unavailable",
    });
  }
  if (payload === null) return [];
  if (payload === undefined) {
    throw new SupplierIntegrationError("PartKOM API returned invalid JSON", {
      publicMessage: "PartKOM API returned invalid JSON",
    });
  }
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const envelope = payload as { success?: unknown; data?: unknown };
    if (envelope.success === true) {
      if (envelope.data === null || envelope.data === undefined) return [];
      if (Array.isArray(envelope.data) || (typeof envelope.data === "object" && !Array.isArray(envelope.data))) {
        return envelope.data;
      }
      throw new SupplierIntegrationError("PartKOM API returned an invalid success envelope", {
        publicMessage: "PartKOM API returned an unsupported response",
      });
    }
    if (envelope.success === false) {
      throw new SupplierIntegrationError("PartKOM API rejected the request", {
        publicMessage: "PartKOM API rejected the request",
      });
    }
  }
  return payload;
}

const defaultOrderTransport: PartKomOrderTransport = {
  postOrder: (fields, credentials, signal) => rawRequest("basket/order", credentials, signal, multipart(fields), 30_000),
  getMotion: async (reference, credentials, signal) => parsePartKomMotionHttpResponse(
    await rawRequest(`basket/motion/${encodeURIComponent(reference)}`, credentials, signal, undefined, 12_000),
  ),
  listMotion: async (query, credentials, signal) => {
    const params = new URLSearchParams({ limit: String(query.limit ?? 50) });
    if (query.detailNum) params.set("detailNum", query.detailNum);
    if (query.maker) params.set("maker", query.maker);
    if (query.orderNumber) params.set("orderNumber", query.orderNumber);
    return parsePartKomMotionHttpResponse(
      await rawRequest(`basket/motion?${params}`, credentials, signal, undefined, 12_000),
    );
  },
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

function historyArticle(value: unknown, maxLength = 128): string | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    const text = String(value);
    return text.length <= maxLength ? text : null;
  }
  return historyText(value, maxLength);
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
    const article = historyArticle(row.detailNum, 128);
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

function extractPartKomMotionRecords(payload: unknown): Record<string, unknown>[] | null {
  if (payload === null || payload === undefined) return [];
  if (Array.isArray(payload)) {
    return payload.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object" && !Array.isArray(entry));
  }
  if (typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  if (!Object.keys(record).length) return [];
  if (record.data !== undefined) {
    if (record.data === null) return [];
    if (Array.isArray(record.data) || typeof record.data === "object") {
      return extractPartKomMotionRecords(record.data);
    }
  }
  const numericEntries = Object.entries(record)
    .filter(([key, value]) => /^\d+$/.test(key) && Boolean(value) && typeof value === "object" && !Array.isArray(value))
    .map(([, value]) => value as Record<string, unknown>);
  if (numericEntries.length) return numericEntries;
  if (record.orderNumber !== undefined || record.order_number !== undefined
    || record.orderId !== undefined || record.order_id !== undefined
    || record.orderNum !== undefined || record.order_num !== undefined
    || record.detailNum !== undefined || record.detail_num !== undefined) {
    return [record];
  }
  return null;
}

function extractOrderNumber(value: Record<string, unknown>, allowGenericId = false): string {
  const raw = value.orderNumber ?? value.order_number ?? value.orderId ?? value.order_id
    ?? value.orderNum ?? value.order_num ?? (allowGenericId ? value.id : undefined);
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? String(raw) : "";
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed && trimmed !== "0" ? trimmed : "";
  }
  return "";
}

function samePartKomArticle(rawDetailNum: unknown, expectedArticle: string): boolean {
  const detailNum = historyArticle(rawDetailNum, 128);
  if (!detailNum) return false;
  if (samePurchaseArticle(detailNum, expectedArticle)) return true;
  if (typeof rawDetailNum === "number") {
    const expectedDigits = expectedArticle.replace(/[^\p{L}\p{N}]/gu, "");
    if (/^\d+$/.test(expectedDigits) && expectedDigits.replace(/^0+/, "") === detailNum) return true;
  }
  return false;
}

export function parsePartKomMotion(payload: unknown, line: PurchaseLine): OrderGroupResult | null {
  if (line.reference.supplier !== "part-kom") throw new SupplierIntegrationError("PartKOM order history is invalid");
  const matches = extractPartKomMotionRecords(payload);
  if (matches === null) throw new SupplierIntegrationError("PartKOM order history is invalid");
  if (!matches.length) return null;
  const confirmed: OrderGroupResult["confirmed"] = [];
  let total = 0;
  const orderIds: string[] = [];
  const partKomOrders: PartKomOrderReceipt[] = [];
  for (const value of matches) {
    const id = extractOrderNumber(value);
    const quantity = historyNumber(value.quantity);
    const rawDetailNum = value.detailNum ?? value.detail_num ?? value.number;
    const detailNum = historyArticle(rawDetailNum, 128);
    if (!id || quantity === null || !Number.isSafeInteger(quantity) || quantity < 1
      || !detailNum || !samePartKomArticle(rawDetailNum, line.result.article)) {
      throw new SupplierIntegrationError("PartKOM order history does not match the requested item");
    }
    total += quantity;
    if (!orderIds.includes(id)) orderIds.push(id);
    const receipt: PartKomOrderReceipt = { orderNumber: id, quantity, detailNum };
    for (const [key, limit] of [["orderDate", 100], ["maker", 200], ["description", 500],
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

const partKomTextRefusalMatchers: Array<{ code: number; pattern: RegExp }> = [
  { code: 13, pattern: /техническ\S*\s+ошибк/iu },
  { code: 1, pattern: /не\s+указан\s+номер\s+детали/iu },
  { code: 2, pattern: /не\s+указан\s+идентификатор\s+производителя/iu },
  { code: 3, pattern: /не\s+указана\s+цена/iu },
  { code: 4, pattern: /не\s+указан\s+номер\s+склада/iu },
  { code: 5, pattern: /не\s+указано\s+количество/iu },
  { code: 6, pattern: /идентификатор\s+производителя\s+должен\s+быть\s+целым/iu },
  { code: 7, pattern: /цена\s+должна\s+быть\s+целым/iu },
  { code: 8, pattern: /номер\s+склада\s+должен\s+быть\s+целым/iu },
  { code: 9, pattern: /количество\s+должно\s+быть\s+целым/iu },
  { code: 10, pattern: /предложение\s+не\s+актуальн|недоступно\s+для\s+заказа/iu },
  { code: 11, pattern: /требуемое\s+количество\s+недоступн/iu },
  { code: 12, pattern: /изменени\S*\s+цены|цена\s+изменилась/iu },
  { code: 14, pattern: /самовывоз\s+для\s+этой\s+детали\s+запрещ/iu },
  { code: 15, pattern: /нет\s+детали\s+на\s+выбранном\s+складе/iu },
  { code: 16, pattern: /доставка\s+в\s+указанное\s+время\s+невозможн/iu },
  { code: 17, pattern: /невозможно\s+изменить\s+время\s+доставки/iu },
  { code: 18, pattern: /сумма\s+заказа\s+меньше\s+установленной\s+минимальн|минимальн\S*\s+сумм/iu },
  { code: 19, pattern: /неверн\S*\s+параметр\S*\s+экспресс/iu },
  { code: 20, pattern: /неверн\S*\s+параметр\S*\s+самовывоз/iu },
  { code: 21, pattern: /деталь\s+отсутствует\s+на\s+складе/iu },
];

function matchPartKomTextCode(text: string): number | null {
  const normalized = text.trim().replaceAll("ё", "е").replaceAll("Ё", "Е");
  for (const matcher of partKomTextRefusalMatchers) {
    if (matcher.pattern.test(normalized)) return matcher.code;
  }
  return null;
}

interface PartKomErrorInfo {
  codes: number[];
  hasError: boolean;
}

function collectPartKomErrorInfo(payload: unknown, info: PartKomErrorInfo, depth = 0, inErrorContext = false): void {
  if (depth > 5 || payload === null || payload === undefined) return;
  if (typeof payload === "string") {
    if (inErrorContext) {
      const trimmed = payload.trim();
      if (trimmed && trimmed !== "0" && trimmed.toLowerCase() !== "false") {
        info.hasError = true;
        const parsedCode = parseErrorCode(trimmed) ?? matchPartKomTextCode(trimmed);
        if (parsedCode !== null) info.codes.push(parsedCode);
      }
    }
    return;
  }
  if (typeof payload === "number") {
    if (inErrorContext && Number.isFinite(payload) && payload !== 0) {
      info.hasError = true;
      const code = parseErrorCode(payload);
      if (code !== null) info.codes.push(code);
    }
    return;
  }
  if (typeof payload === "boolean") {
    if (inErrorContext && payload) info.hasError = true;
    return;
  }
  if (Array.isArray(payload)) {
    for (const entry of payload) collectPartKomErrorInfo(entry, info, depth + 1, inErrorContext);
    return;
  }
  if (typeof payload !== "object") return;

  const record = payload as Record<string, unknown>;
  const hasOrderNumber = Boolean(extractOrderNumber(record));
  const recordIsError = inErrorContext || record.success === false || record.status === "error";
  if (record.success === false || record.status === "error") info.hasError = true;

  for (const key of ["errorCode", "error_code"]) {
    const code = parseErrorCode(record[key]);
    if (code !== null) {
      info.codes.push(code);
      info.hasError = true;
    }
  }
  if (record.code !== undefined && (recordIsError || !hasOrderNumber)) {
    const code = parseErrorCode(record.code);
    if (code !== null) {
      info.codes.push(code);
      info.hasError = true;
    }
  }

  for (const key of ["error", "errorMessage", "error_message", "err", "errorText", "error_text"]) {
    const val = record[key];
    if (val === undefined || val === null) continue;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed && trimmed !== "0" && trimmed.toLowerCase() !== "false") {
        info.hasError = true;
        const code = parseErrorCode(trimmed) ?? matchPartKomTextCode(trimmed);
        if (code !== null) info.codes.push(code);
      }
    } else if (typeof val === "number") {
      if (Number.isFinite(val) && val !== 0) {
        info.hasError = true;
        const code = parseErrorCode(val);
        if (code !== null) info.codes.push(code);
      }
    } else if (val === true) {
      info.hasError = true;
    } else if (typeof val === "object") {
      if (Array.isArray(val) ? val.length > 0 : Object.keys(val as Record<string, unknown>).length > 0) {
        info.hasError = true;
        collectPartKomErrorInfo(val, info, depth + 1, true);
      }
    }
  }

  if (recordIsError) {
    for (const key of ["message", "text", "detail", "reason"]) {
      const val = record[key];
      if (typeof val === "string" && val.trim()) {
        const code = matchPartKomTextCode(val);
        if (code !== null) info.codes.push(code);
      }
    }
  }

  if (record.errors !== undefined && record.errors !== null) {
    const errors = record.errors;
    if (Array.isArray(errors)) {
      if (errors.length > 0) {
        info.hasError = true;
        collectPartKomErrorInfo(errors, info, depth + 1, true);
      }
    } else if (typeof errors === "object") {
      const entries = Object.values(errors as Record<string, unknown>);
      if (entries.length > 0) {
        info.hasError = true;
        for (const value of entries) collectPartKomErrorInfo(value, info, depth + 1, true);
      }
    } else {
      collectPartKomErrorInfo(errors, info, depth + 1, true);
    }
  }

  for (const key of ["data", "orderItems", "items", "result", "response", "item"]) {
    if (record[key] !== undefined) collectPartKomErrorInfo(record[key], info, depth + 1, recordIsError);
  }
  for (const [key, value] of Object.entries(record)) {
    if (/^\d+$/.test(key)) collectPartKomErrorInfo(value, info, depth + 1, recordIsError);
    else if (inErrorContext && !["code", "errorCode", "error_code", "error", "errors", "errorMessage", "error_message",
      "err", "errorText", "error_text", "message", "text", "detail", "reason", "data", "orderItems", "items",
      "result", "response", "item", "success", "status"].includes(key)) {
      collectPartKomErrorInfo(value, info, depth + 1, true);
    }
  }
}

function analyzePartKomErrors(payload: unknown): PartKomErrorInfo {
  const info: PartKomErrorInfo = { codes: [], hasError: false };
  collectPartKomErrorInfo(payload, info);
  info.codes = [...new Set(info.codes)];
  return info;
}

function extractPartKomOrderItems(payload: unknown): Record<string, unknown>[] {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    return payload.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object" && !Array.isArray(entry));
  }
  if (typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  if (record.success === true && record.data !== undefined && record.data !== null) return extractPartKomOrderItems(record.data);
  for (const key of ["orderItems", "items", "data", "result"]) {
    if (Array.isArray(record[key])) return extractPartKomOrderItems(record[key]);
    if (record[key] && typeof record[key] === "object") return extractPartKomOrderItems(record[key]);
  }
  const numericEntries = Object.entries(record)
    .filter(([key, value]) => /^\d+$/.test(key) && value && typeof value === "object" && !Array.isArray(value))
    .map(([, value]) => value as Record<string, unknown>);
  if (numericEntries.length) return numericEntries;
  return [record];
}

function extractReturnedReferences(payload: unknown): string[] {
  const refs: string[] = [];
  for (const item of extractPartKomOrderItems(payload)) {
    for (const key of ["reference", "ref", "clientReference", "externalId"]) {
      const raw = item[key];
      const text = typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : "";
      if (text && text.length <= 128 && !refs.includes(text)) refs.push(text);
    }
  }
  return refs;
}

function extractReturnedOrderNumbers(payload: unknown): string[] {
  const numbers: string[] = [];
  for (const item of extractPartKomOrderItems(payload)) {
    const hasItemShape = item.detailNum !== undefined || item.detail_num !== undefined
      || item.number !== undefined || item.reference !== undefined || item.quantity !== undefined;
    const orderNumber = extractOrderNumber(item, hasItemShape);
    if (orderNumber && !numbers.includes(orderNumber)) numbers.push(orderNumber);
  }
  return numbers;
}

function tryConfirmFromOrderResponse(payload: unknown, line: PurchaseLine): OrderGroupResult | null {
  const items = extractPartKomOrderItems(payload);
  if (!items.length) return null;
  const normalized = items.map((item) => {
    const hasItemShape = item.detailNum !== undefined || item.detail_num !== undefined
      || item.number !== undefined || item.reference !== undefined || item.quantity !== undefined;
    const orderNumber = extractOrderNumber(item, hasItemShape);
    return {
      ...item,
      orderNumber,
      detailNum: item.detailNum ?? item.detail_num ?? item.number ?? (orderNumber ? line.result.article : undefined),
      providerId: item.providerId ?? item.provider_id,
      quantity: item.quantity ?? (orderNumber && items.length === 1 ? line.quantity : undefined),
    };
  });
  if (!normalized.every((item) => Boolean(item.orderNumber))) {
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
  | { kind: "accepted"; confirmation: OrderGroupResult | null; returnedReferences: string[]; returnedOrderNumbers: string[] }
  | { kind: "uncertain_http"; status: number };

function inspectPartKomOrderResponse(response: SiteHttpResponse, line: PurchaseLine): PartKomOrderPostOutcome {
  const payload = parsePartKomOrderPostBody(response.body);
  const { codes, hasError } = analyzePartKomErrors(payload);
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
  const confirmation = hasError ? null : tryConfirmFromOrderResponse(payload, line);
  if (!confirmation && hasError) {
    return { kind: "refused", message: formatPartKomRefusal(line, "Поставщик отклонил позицию") };
  }
  return {
    kind: "accepted",
    confirmation,
    returnedReferences: extractReturnedReferences(payload),
    returnedOrderNumbers: extractReturnedOrderNumbers(payload),
  };
}

interface PartKomHistoryBaseline {
  rowCounts: Map<string, number>;
  orderNumbers: Set<string>;
}

function motionBaselineKey(row: Record<string, unknown>): string | null {
  const orderNumber = extractOrderNumber(row);
  const article = historyArticle(row.detailNum ?? row.detail_num ?? row.number, 128);
  const quantity = historyNumber(row.quantity);
  if (!orderNumber || !article || quantity === null || !Number.isSafeInteger(quantity) || quantity < 1) return null;
  const normalizedArticle = article.replace(/[^\p{L}\p{N}]/gu, "").toLocaleUpperCase();
  return `${orderNumber}|${normalizedArticle}|${quantity}`;
}

function buildPartKomHistoryBaseline(payload: unknown): PartKomHistoryBaseline | null {
  const rows = extractPartKomMotionRecords(payload);
  if (rows === null) return null;
  const rowCounts = new Map<string, number>();
  const orderNumbers = new Set<string>();
  for (const row of rows) {
    const key = motionBaselineKey(row);
    if (!key) continue;
    rowCounts.set(key, (rowCounts.get(key) ?? 0) + 1);
    const orderNumber = extractOrderNumber(row);
    if (orderNumber) orderNumbers.add(orderNumber);
  }
  return { rowCounts, orderNumbers };
}

function findNewPartKomHistoryOrder(
  payload: unknown,
  baseline: PartKomHistoryBaseline,
  line: PurchaseLine,
): OrderGroupResult | null {
  if (line.reference.supplier !== "part-kom") return null;
  const expectedProviderId = line.reference.providerId;
  const rows = extractPartKomMotionRecords(payload);
  if (!rows || !rows.length) return null;
  const remainingBaseline = new Map(baseline.rowCounts);
  const added: Record<string, unknown>[] = [];
  for (const row of rows) {
    const key = motionBaselineKey(row);
    if (!key) continue;
    const existingCount = remainingBaseline.get(key) ?? 0;
    if (existingCount > 0) {
      remainingBaseline.set(key, existingCount - 1);
      continue;
    }
    const rawDetailNum = row.detailNum ?? row.detail_num ?? row.number;
    if (samePartKomArticle(rawDetailNum, line.result.article)) {
      added.push(row);
    }
  }
  if (!added.length) return null;

  const brandNew = added.filter((row) => !baseline.orderNumbers.has(extractOrderNumber(row)));
  let candidates = brandNew.length ? brandNew : added;
  const sumQuantity = (list: Record<string, unknown>[]) => list.reduce((sum, row) => sum + (historyNumber(row.quantity) ?? 0), 0);
  if (sumQuantity(candidates) > line.quantity) {
    const sameProvider = candidates.filter((row) => {
      const pid = typeof row.providerId === "string" || typeof row.providerId === "number" ? String(row.providerId).trim() : "";
      return pid === expectedProviderId;
    });
    if (sameProvider.length && sumQuantity(sameProvider) <= line.quantity) {
      candidates = sameProvider;
    } else {
      const exactQuantity = candidates.filter((row) => historyNumber(row.quantity) === line.quantity);
      if (exactQuantity.length === 1) candidates = exactQuantity;
      else return null;
    }
  }
  try {
    return parsePartKomMotion(candidates, line);
  } catch {
    return null;
  }
}

export async function placePartKomOrder(line: PurchaseLine, credentials: PartKomCredentials, details: CheckoutDetails,
  attemptId: string, signal: AbortSignal, transport: PartKomOrderTransport = defaultOrderTransport): Promise<OrderGroupResult> {
  if (line.reference.supplier !== "part-kom") throw new SupplierIntegrationError("PartKOM order received another supplier's line");
  if (!Number.isFinite(line.result.price) || line.result.price <= 0) throw new SupplierIntegrationError("PartKOM order price is invalid");
  if (details.partKom?.deliveryId !== "regular") throw new SupplierIntegrationError("PartKOM delivery choice is invalid");
  const article = line.result.article.trim();
  const reference = attemptId.replaceAll("-", "");
  const fields: Record<string, string> = {
    flagTest: "0", returnOnSuccess: "1", "orderItems[0][detailNum]": article,
    "orderItems[0][makerId]": line.reference.makerId, "orderItems[0][providerId]": line.reference.providerId,
    "orderItems[0][price]": String(line.result.price), "orderItems[0][quantity]": String(line.quantity),
    "orderItems[0][reference]": reference, "orderItems[0][reorderAgreement]": "0",
    "orderItems[0][possibleIncreasePrice]": "0", "orderItems[0][possibleIncreaseDeliveryDate]": "0",
    "orderItems[0][delivery]": "regular",
  };

  let historyBaseline: PartKomHistoryBaseline | null = null;
  if (transport.listMotion && !signal.aborted) {
    try {
      historyBaseline = buildPartKomHistoryBaseline(
        await transport.listMotion({ limit: 50 }, credentials, signal),
      );
    } catch (error) {
      if (error instanceof SupplierAuthError) {
        return { confirmed: [], rejected: [{ id: line.id, message: "Отклонён доступ к API." }] };
      }
      if (signal.aborted) throw error;
      historyBaseline = null;
    }
  }

  let postConfirmation: OrderGroupResult | null = null;
  let postError: unknown = null;
  const candidateReferences: string[] = [];
  const candidateOrderNumbers: string[] = [];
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
      for (const returnedRef of outcome.returnedReferences) {
        if (!candidateReferences.includes(returnedRef)) candidateReferences.push(returnedRef);
      }
      for (const orderNumber of outcome.returnedOrderNumbers) {
        if (!candidateOrderNumbers.includes(orderNumber)) candidateOrderNumbers.push(orderNumber);
      }
    }
  } catch (error) {
    if (error instanceof SupplierAuthError) {
      return { confirmed: [], rejected: [{ id: line.id, message: "Отклонён доступ к API." }] };
    }
    if (signal.aborted) throw error;
    postError = error;
  }

  if (!candidateReferences.includes(reference)) candidateReferences.push(reference);

  const tryConfirmOnce = async (): Promise<{ result: OrderGroupResult | null; error: unknown }> => {
    let lastError: unknown = null;
    for (const ref of candidateReferences) {
      if (signal.aborted) break;
      try {
        const result = parsePartKomMotion(await transport.getMotion(ref, credentials, signal), line);
        if (result) return { result, error: null };
      } catch (error) {
        if (signal.aborted || error instanceof SupplierAuthError) throw error;
        lastError = error;
      }
    }
    if (transport.listMotion && !signal.aborted) {
      for (const orderNumber of candidateOrderNumbers) {
        if (signal.aborted) break;
        try {
          const result = parsePartKomMotion(
            await transport.listMotion({ orderNumber, limit: 20 }, credentials, signal),
            line,
          );
          if (result) return { result, error: null };
        } catch (error) {
          if (signal.aborted || error instanceof SupplierAuthError) throw error;
          lastError = error;
        }
      }
      if (historyBaseline !== null && !signal.aborted) {
        try {
          const listPayload = await transport.listMotion({ limit: 50 }, credentials, signal);
          const result = findNewPartKomHistoryOrder(listPayload, historyBaseline, line);
          if (result) return { result, error: null };
        } catch (error) {
          if (signal.aborted || error instanceof SupplierAuthError) throw error;
          lastError = error;
        }
      }
    }
    return { result: null, error: lastError };
  };

  // When POST already returned a confirmed orderNumber, do at most one quick enrichment lookup without poll sleeps.
  if (postConfirmation) {
    if (!signal.aborted) {
      try {
        const enriched = await tryConfirmOnce();
        if (enriched.result) return enriched.result;
      } catch (error) {
        if (signal.aborted || error instanceof SupplierAuthError) throw error;
      }
    }
    return postConfirmation;
  }

  let motionError: unknown = null;
  for (let index = 0; index < motionPollDelaysMs.length; index++) {
    if (signal.aborted) break;
    const waitMs = motionPollDelaysMs[index];
    if (waitMs > 0) {
      try { await transport.wait(waitMs, signal); }
      catch { break; }
    }
    const attempt = await tryConfirmOnce();
    if (attempt.result) return attempt.result;
    if (attempt.error) motionError = attempt.error;
  }

  if (postError) throw postError;
  if (motionError) throw motionError;
  throw new SupplierIntegrationError("PartKOM order status cannot be confirmed", {
    publicMessage: "PartKOM не подтвердил статус заказа в истории. Проверьте кабинет поставщика перед повторной попыткой.",
  });
}
