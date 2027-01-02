import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { autopiterConfig, supplierMaxResponseBytes } from "../../config.ts";
import type { SupplierSessionManager } from "../../session/session-manager.ts";
import type { AnalogSearchQuery, AutopiterCredentials, BrandDiscoveryQuery, NormalizedSearchResult, SearchQuery, SupplierSearchContext } from "../../types.ts";
import { SupplierAuthError, SupplierIntegrationError } from "../errors.ts";
import { siteHttpRequest, type SiteHttpResponse } from "../site-http.ts";
import { parseSupplierXml, type XmlElement } from "../soap-xml.ts";
import type { SupplierAdapter } from "../supplier-adapter.ts";
import { attachPurchaseReference, type PurchaseLine } from "../../purchasing/purchase-offer.ts";
import { autopiterOrderFields, parseAutopiterOrderResult } from "./autopiter-order.ts";
import { parseAutopiterInvoiceItems, parseAutopiterInvoices, type AutopiterInvoice } from "./autopiter-history.ts";
import { autopiterOfferError, autopiterResponseReason, autopiterSearchError } from "./autopiter-search-error.ts";
import { finishOrderHistory, historyDate } from "../../purchasing/order-history-values.ts";
import { ambiguousOrderPosition, type OrderHistory, type OrderHistoryOrder } from "../../purchasing/order-history-contract.ts";

type AutopiterMethod = "Authorization" | "IsAuthorization" | "FindCatalog" | "GetPriceId" | "MakeOrderByItems"
  | "GetInvoiceOrderByDateTime" | "GetFullInvoiceOrder";
export interface AutopiterSoapFields { [key: string]: string | AutopiterSoapFields | AutopiterSoapFields[] }
type SoapFields = AutopiterSoapFields;
export type AutopiterRequester = (method: AutopiterMethod, fields: SoapFields, signal: AbortSignal, cookie?: string) => Promise<SiteHttpResponse>;

interface AutopiterSessionRecovery {
  authorization?: Promise<string>;
  historyRefresh?: Promise<void>;
}

export interface AutopiterApiAdapterOptions {
  historyRetryDelaysMs?: readonly number[];
  historyThrottleDelayMs?: number;
}

interface AutopiterHistoryRetryInfo {
  soapServerFault: boolean;
}

interface AutopiterCachedInvoice {
  order: OrderHistoryOrder;
  expiresAt: number;
}

const defaultAutopiterHistoryRetryDelaysMs: readonly number[] = [250, 500, 1_000, 1_500, 2_000];
const defaultAutopiterHistoryThrottleDelayMs = 60;
const autopiterSettledInvoiceCacheTtlMs = 15 * 60_000;
const maxAutopiterSettledInvoiceCacheEntries = 500;
const autopiterSettledCacheMinAgeMs = 30 * 86_400_000;
const autopiterSettledFulfillments = new Set(["delivered", "cancelled", "returned", "partially_cancelled"]);
const autopiterTransientNetworkErrorCodes = new Set(["ECONNRESET", "ETIMEDOUT", "EPIPE", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_SOCKET"]);
const retryableHistoryErrors = new WeakMap<Error, AutopiterHistoryRetryInfo>();

function markRetryableHistoryError<T extends Error>(error: T, soapServerFault: boolean): T {
  retryableHistoryErrors.set(error, { soapServerFault });
  return error;
}

function getAutopiterHistoryRetryInfo(error: unknown): AutopiterHistoryRetryInfo | null {
  if (!(error instanceof Error)) return null;
  const marked = retryableHistoryErrors.get(error);
  if (marked) return marked;
  if (error instanceof SupplierIntegrationError && error.message === "Supplier response was interrupted") {
    return { soapServerFault: false };
  }
  if ("code" in error && typeof error.code === "string" && autopiterTransientNetworkErrorCodes.has(error.code)) {
    return { soapServerFault: false };
  }
  return null;
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function cloneOrderHistoryOrder(order: OrderHistoryOrder): OrderHistoryOrder {
  return {
    ...order,
    ...(order.receipt ? { receipt: { ...order.receipt } } : {}),
    items: order.items.map((item) => ({
      ...item,
      ...(item[ambiguousOrderPosition] ? { [ambiguousOrderPosition]: true } : {}),
      ...(item.fulfillmentQuantities ? { fulfillmentQuantities: { ...item.fulfillmentQuantities } } : {}),
      ...(item.receipt ? { receipt: { ...item.receipt } } : {}),
    })),
  };
}

function isAutopiterInvoiceCacheable(invoice: AutopiterInvoice, order: OrderHistoryOrder, settledCutoffMs: number): boolean {
  if (!order.items.length) return false;
  const invoiceDayMs = Date.parse(`${invoice.date.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(invoiceDayMs) || invoiceDayMs >= settledCutoffMs) return false;
  return order.items.every((item) => !item[ambiguousOrderPosition] && autopiterSettledFulfillments.has(item.fulfillment));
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

async function sleepWithSignal(waitMs: number, signal: AbortSignal): Promise<void> {
  if (waitMs <= 0) return;
  try {
    await delay(waitMs, undefined, { signal });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw error;
  }
}

type PriceOutcome = { ok: true; offers: XmlElement[] } | { ok: false; error: unknown };
interface CatalogMatch { id: string; brand: string; }

const namespace = "http://www.autopiter.ru/";
const endpoint = new URL("https://service.autopiter.ru/v2/price");
const priceRequestConcurrency = 4;
const localName = (element: XmlElement): string => element.name.split(":").at(-1) || "";
const children = (element: XmlElement, name: string): XmlElement[] => element.children.filter((item) => localName(item) === name);
const text = (element: XmlElement, name: string): string => children(element, name)[0]?.text.trim() || "";
const articleKey = (value: string): string => value.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
const brandKey = (value: string): string => articleKey(value.normalize("NFKC"));
const escapeXml = (value: string): string => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
const serializeFields = (fields: SoapFields): string => Object.entries(fields).map(([key, value]) =>
  (Array.isArray(value) ? value : [value]).map((item) => `<${key}>${typeof item === "string" ? escapeXml(item) : serializeFields(item)}</${key}>`).join("")).join("");

export const autopiterSoapRequest: AutopiterRequester = (method, fields, signal, cookie) => siteHttpRequest(endpoint, {
  method: "POST", signal, cookie,
  timeoutMs: autopiterConfig.requestTimeoutMs,
  maxResponseBytes: supplierMaxResponseBytes,
  headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `"${namespace}${method}"` },
  body: `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method} xmlns="${namespace}">${serializeFields(fields)}</${method}></soap:Body></soap:Envelope>`,
});

function soapResponseError(method: AutopiterMethod, status: number, message: string, description: string): SupplierIntegrationError {
  const history = method === "GetInvoiceOrderByDateTime" || method === "GetFullInvoiceOrder";
  return new SupplierIntegrationError(message, history ? { publicMessage: `${description} (HTTP ${status})` } : undefined);
}

function methodResponse(response: SiteHttpResponse, method: AutopiterMethod): XmlElement {
  if (response.status === 401 || response.status === 403) throw new SupplierAuthError("Autopiter authorization is required");
  const mediaType = response.contentType?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "text/xml" && mediaType !== "application/soap+xml" && mediaType !== "application/xml") {
    const error = soapResponseError(method, response.status, "Autopiter returned an unexpected content type", "получен ответ неподдерживаемого типа");
    if (isRetryableHttpStatus(response.status)) markRetryableHistoryError(error, false);
    throw error;
  }
  const root = parseSupplierXml(response.body);
  const body = children(root, "Body")[0];
  if (localName(root) !== "Envelope" || !body) throw new SupplierIntegrationError("Autopiter returned an invalid SOAP envelope");
  const fault = children(body, "Fault")[0];
  if (fault) {
    const faultString = text(fault, "faultstring");
    if (/авториз(?:ац|ован)|authoriz|not authenticated|сесси[яию].*(?:истек|не\s*найден|недейств|заверш)|session\s*(?:expired|invalid|not\s*found)/iu.test(faultString)) {
      throw new SupplierAuthError("Autopiter authorization is required");
    }
    const faultCode = text(fault, "faultcode").split(":").at(-1) ?? "";
    const knownCode = ["Client", "Server", "VersionMismatch", "MustUnderstand"].includes(faultCode);
    const error = soapResponseError(method, response.status, "Autopiter returned a SOAP fault", `Автопитер вернул SOAP Fault${knownCode ? ` ${faultCode}` : ""}`);
    if (faultCode === "Server" || (!knownCode && response.status >= 500)) {
      markRetryableHistoryError(error, true);
    }
    throw error;
  }
  if (response.status !== 200) {
    const error = soapResponseError(method, response.status, "Autopiter request failed", "сервер поставщика отклонил запрос");
    if (isRetryableHttpStatus(response.status)) markRetryableHistoryError(error, false);
    throw error;
  }
  const wrapper = children(body, `${method}Response`)[0];
  if (!wrapper || body.children.length !== 1 || body.text.trim()) throw new SupplierIntegrationError("Autopiter did not return a method result");
  return wrapper;
}

function resultElement(response: SiteHttpResponse, method: AutopiterMethod): XmlElement {
  const wrapper = methodResponse(response, method);
  const result = children(wrapper, `${method}Result`)[0];
  const nilResult = new RegExp(`<(?:(?:[\\w.-]+):)?${method}(?:Response|Result)\\b[^>]*\\s(?:[\\w.-]+:)?nil\\s*=\\s*["'](?:true|1)["']`).test(response.body);
  if (!result || nilResult || wrapper.children.length !== 1 || wrapper.text.trim()) throw new SupplierIntegrationError("Autopiter did not return a method result");
  return result;
}

function booleanResult(response: SiteHttpResponse, method: "Authorization" | "IsAuthorization"): boolean {
  const result = resultElement(response, method);
  if (result.children.length || !/^(true|false|0|1)$/.test(result.text.trim())) throw new SupplierIntegrationError("Autopiter returned an invalid authorization flag");
  return result.text.trim() === "true" || result.text.trim() === "1";
}

function mergeCookies(previous: string | null, setCookie: string[]): string {
  const cookies = new Map<string, string>();
  for (const pair of previous?.split("; ") ?? []) {
    const separator = pair.indexOf("=");
    cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
  for (const header of setCookie) {
    const [pair, ...attributes] = header.split(";");
    const match = /^([A-Za-z0-9_.-]+)=([^\s;,\x00-\x1f\x7f]*)$/.exec(pair?.trim() || "");
    if (!match) throw new SupplierIntegrationError("Autopiter returned an invalid cookie");
    const options = new Map(attributes.map((attribute) => {
      const separator = attribute.indexOf("=");
      return [attribute.slice(0, separator < 0 ? undefined : separator).trim().toLowerCase(), separator < 0 ? "" : attribute.slice(separator + 1).trim()];
    }));
    const domain = options.get("domain")?.toLowerCase().replace(/^\./, "");
    if (domain && domain !== endpoint.hostname && domain !== "autopiter.ru") continue;
    const path = options.get("path");
    if (path && endpoint.pathname !== path && !endpoint.pathname.startsWith(path.endsWith("/") ? path : `${path}/`)) continue;
    const maxAge = options.get("max-age");
    const expires = options.get("expires");
    const expired = maxAge !== undefined ? /^-?\d+$/.test(maxAge) && Number(maxAge) <= 0
      : expires !== undefined && Number.isFinite(Date.parse(expires)) && Date.parse(expires) <= Date.now();
    if (!match[2] || expired) cookies.delete(match[1]);
    else cookies.set(match[1], match[2]);
  }
  const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  if (cookies.size > 32 || cookie.length > 16_384) throw new SupplierIntegrationError("Autopiter returned too many cookies");
  return cookie;
}

function hasAuthCookie(cookie: string): boolean {
  // The service documents this exact cookie name (including its spelling).
  return /(?:^|; )AuthCoocies=[^;]+(?:;|$)/.test(cookie);
}

export async function verifyAutopiterCredentials(credentials: AutopiterCredentials, signal: AbortSignal, request: AutopiterRequester = autopiterSoapRequest): Promise<string> {
  const response = await request("Authorization", { UserID: credentials.login.trim(), Password: credentials.password, Save: "false" }, signal);
  signal.throwIfAborted();
  if (!booleanResult(response, "Authorization")) throw new SupplierAuthError("Autopiter rejected the client number or password");
  const cookie = mergeCookies(null, response.setCookie);
  if (!hasAuthCookie(cookie)) throw new SupplierIntegrationError("Autopiter did not establish an authorization cookie");
  const validation = await request("IsAuthorization", {}, signal, cookie);
  signal.throwIfAborted();
  if (!booleanResult(validation, "IsAuthorization")) throw new SupplierAuthError("Autopiter did not confirm the new session");
  const verifiedCookie = mergeCookies(cookie, validation.setCookie);
  if (!hasAuthCookie(verifiedCookie)) throw new SupplierAuthError("Autopiter invalidated the new session");
  return verifiedCookie;
}

function listResult(response: SiteHttpResponse, method: "FindCatalog" | "GetPriceId" | "GetInvoiceOrderByDateTime" | "GetFullInvoiceOrder", itemName: string): XmlElement[] {
  const wrapper = methodResponse(response, method);
  const nilResult = new RegExp(`<(?:(?:[\\w.-]+):)?${method}(?:Response|Result)\\b[^>]*\\s(?:[\\w.-]+:)?nil\\s*=\\s*["'](?:true|1)["']`).test(response.body);
  if (nilResult || wrapper.text.trim()) {
    throw new SupplierIntegrationError("Autopiter returned an invalid result list", {
      publicMessage: nilResult ? "результат помечен как пустой (xsi:nil)" : "в ответе обнаружен текст вне списка",
    });
  }
  // List results have minOccurs=0 in the supplier's WSDL: an empty method response is valid.
  if (wrapper.children.length === 0) return [];
  const result = wrapper.children[0];
  if (wrapper.children.length !== 1 || localName(result) !== `${method}Result`) {
    throw new SupplierIntegrationError("Autopiter returned an invalid result list", { publicMessage: `ожидался один элемент ${method}Result` });
  }
  if (result.text.trim() || result.children.some((item) => localName(item) !== itemName)) {
    throw new SupplierIntegrationError("Autopiter returned an invalid result list", { publicMessage: `ожидался список элементов ${itemName}` });
  }
  return result.children;
}

function deliveryDate(value: string): string | null {
  if (!value || value.startsWith("0001-")) return null;
  const match = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return null;
  const calendarDate = new Date(`${match[1]}T00:00:00.000Z`);
  return calendarDate.toISOString().slice(0, 10) === match[1] ? calendarDate.toISOString() : null;
}

function parseCatalogs(response: SiteHttpResponse, requestedArticle: string): CatalogMatch[] {
  const matches = new Map<string, CatalogMatch>();
  for (const catalog of listResult(response, "FindCatalog", "SearchCatalogModel")) {
    const article = text(catalog, "Number");
    const id = text(catalog, "ArticleId");
    const brand = text(catalog, "CatalogName");
    if (!article || !brand || !/^[1-9]\d{0,18}$/.test(id)) throw new SupplierIntegrationError("Autopiter returned an invalid catalog");
    if (articleKey(article) === articleKey(requestedArticle) && !matches.has(id)) matches.set(id, { id, brand });
  }
  // FindCatalog allows an unbounded list; common short articles can exceed 64 catalogs.
  // Response bytes, the search deadline and the price-request window bound the work instead.
  return [...matches.values()];
}

function normalizeOffer(offer: XmlElement, requestedArticle: string, analogBrand?: string): NormalizedSearchResult | null {
  const article = text(offer, "Number");
  if (!article) throw autopiterOfferError("Number");
  const brand = text(offer, "CatalogName");
  if (text(offer, "NumberChange")) return null;
  if (analogBrand === undefined ? articleKey(article) !== articleKey(requestedArticle)
    : articleKey(article) === articleKey(requestedArticle) && brandKey(brand) === brandKey(analogBrand)) return null;
  // Name is optional in the API. Use the offer's own identity when no description is supplied.
  const title = text(offer, "Name") || `${brand} ${article}`;
  const rawPrice = text(offer, "SalePrice");
  const price = /^\d+(?:\.\d+)?$/.test(rawPrice) ? Number(rawPrice) : NaN;
  const refusal = text(offer, "TypeRefusal");
  const rawQuantity = text(offer, "NumberOfAvailable");
  const quantity = /^\d+$/.test(rawQuantity) ? Number(rawQuantity) : null;
  const currency = text(offer, "CurrencyName");
  if (!brand) throw autopiterOfferError("CatalogName");
  if (!Number.isFinite(price) || price <= 0) throw autopiterOfferError("SalePrice");
  if (!/^\d+$/.test(refusal) || !Number.isSafeInteger(Number(refusal))) throw autopiterOfferError("TypeRefusal");
  if (rawQuantity && (quantity === null || !Number.isSafeInteger(quantity))) throw autopiterOfferError("NumberOfAvailable");
  if (currency && currency !== "RUB") throw autopiterOfferError("CurrencyName");
  const refusalType = Number(refusal);
  const reliableRaw = text(offer, "IsReliableSupplier").toLowerCase();
  const autopiterReliableSupplier = reliableRaw === "true" || reliableRaw === "1";
  const rawStatusName = text(offer, "NameStatus").replace(/\s+/g, " ").trim();
  const autopiterStatusName = rawStatusName && rawStatusName.length <= 120 ? rawStatusName : null;
  const rawStoreType = text(offer, "StoreType");
  const autopiterStoreType = /^\d+$/.test(rawStoreType) && Number.isSafeInteger(Number(rawStoreType))
    ? Number(rawStoreType)
    : null;
  const rawCertUrl = text(offer, "CertificateUrl");
  let autopiterCertificateUrl: string | null = null;
  if (rawCertUrl && rawCertUrl.length <= 2048) {
    try {
      const parsed = new URL(rawCertUrl);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        autopiterCertificateUrl = parsed.toString();
      }
    } catch { /* ignore invalid certificate URL */ }
  }
  const rawSuccess = text(offer, "SuccessfulOrdersProcent");
  const successVal = /^\d+$/.test(rawSuccess) ? Number(rawSuccess) : NaN;
  const autopiterSuccessPercent = Number.isSafeInteger(successVal) && successVal >= 0 && successVal <= 100
    ? successVal
    : null;
  const rawMinSales = text(offer, "MinNumberOfSales");
  const minSalesVal = /^\d+$/.test(rawMinSales) ? Number(rawMinSales) : NaN;
  const autopiterMinOrderQty = Number.isSafeInteger(minSalesVal) && minSalesVal > 1
    ? minSalesVal
    : null;
  const rawSalesRating = text(offer, "SalesRating");
  const salesRatingVal = /^\d+$/.test(rawSalesRating) ? Number(rawSalesRating) : NaN;
  const autopiterSalesRating = Number.isSafeInteger(salesRatingVal) && salesRatingVal > 0
    ? salesRatingVal
    : null;

  const date = deliveryDate(text(offer, "DeliveryDate"));
  const result: NormalizedSearchResult = {
    supplier: "autopiter", brand, article, title, price,
    quantity: quantity && quantity > 0 ? quantity : null,
    warehouse: text(offer, "Region") || null,
    deliveryDate: date, deliveryDateApproximate: false,
    isReturnable: refusalType !== 3 && refusalType !== 4,
    autopiterRefusalType: refusalType,
    ...(autopiterReliableSupplier ? { autopiterReliableSupplier: true } : {}),
    ...(autopiterStatusName ? { autopiterStatusName } : {}),
    ...(autopiterStoreType !== null ? { autopiterStoreType } : {}),
    ...(autopiterCertificateUrl ? { autopiterCertificateUrl } : {}),
    ...(autopiterSuccessPercent !== null ? { autopiterSuccessPercent } : {}),
    ...(autopiterMinOrderQty !== null ? { autopiterMinOrderQty } : {}),
    ...(autopiterSalesRating !== null ? { autopiterSalesRating } : {}),
    link: "https://autopiter.ru/",
    ...(analogBrand !== undefined ? { isAnalog: true } : {}),
  };
  const detailUid = text(offer, "DetailUid");
  const sellerId = text(offer, "SellerId");
  if (detailUid && detailUid.length <= 2000 && !/[\x00-\x1f\x7f]/.test(detailUid)
    && /^\d{1,10}$/.test(sellerId) && Number(sellerId) <= 2147483647) {
    attachPurchaseReference(result, { supplier: "autopiter", detailUid, sellerId });
  }
  return result;
}

export class AutopiterApiAdapter implements SupplierAdapter {
  readonly id = "autopiter";
  readonly displayName = "Автопитер";
  readonly timeoutMs = autopiterConfig.searchTimeoutMs;
  private readonly request: AutopiterRequester;
  private readonly historyRetryDelaysMs: readonly number[];
  private readonly historyThrottleDelayMs: number;
  private readonly settledInvoiceCache = new Map<string, AutopiterCachedInvoice>();

  constructor(request: AutopiterRequester = autopiterSoapRequest, options: AutopiterApiAdapterOptions = {}) {
    this.request = request;
    this.historyRetryDelaysMs = options.historyRetryDelaysMs ?? defaultAutopiterHistoryRetryDelaysMs;
    this.historyThrottleDelayMs = options.historyThrottleDelayMs
      ?? (options.historyRetryDelaysMs ? 0 : defaultAutopiterHistoryThrottleDelayMs);
  }

  private async tryRefreshSessionForHistory(
    signal: AbortSignal,
    manager: SupplierSessionManager,
    recovery: AutopiterSessionRecovery,
  ): Promise<void> {
    if (recovery.historyRefresh) {
      await recovery.historyRefresh;
      signal.throwIfAborted();
      return;
    }
    if (recovery.authorization) {
      await recovery.authorization.catch(() => undefined);
      signal.throwIfAborted();
      return;
    }
    const credentials = manager.getAutopiterCredentials();
    if (!credentials) return;
    const previous = manager.getAutopiterCookie();
    const refresh = verifyAutopiterCredentials(credentials, signal, this.request).then((verifiedCookie) => {
      signal.throwIfAborted();
      manager.updateAutopiterCookie(previous, verifiedCookie);
      return verifiedCookie;
    });
    recovery.authorization = refresh;
    recovery.historyRefresh = refresh.then(
      () => undefined,
      (refreshError: unknown) => {
        if (recovery.authorization === refresh) recovery.authorization = undefined;
        if (signal.aborted) throw signal.reason;
        if (refreshError instanceof SupplierAuthError) throw refreshError;
        // Ignore transient integration/network errors during opportunistic session refresh;
        // the caller will continue bounded retries or report the original history fault.
      },
    );
    await recovery.historyRefresh;
    signal.throwIfAborted();
  }

  private async requestHistoryWithRetry<T>(
    method: "GetInvoiceOrderByDateTime" | "GetFullInvoiceOrder",
    fields: SoapFields,
    context: SupplierSearchContext,
    manager: SupplierSessionManager,
    parse: (response: SiteHttpResponse) => T,
    recovery: AutopiterSessionRecovery,
    onTransientFault?: () => void,
  ): Promise<T> {
    const maxRetries = this.historyRetryDelaysMs.length;
    for (let attempt = 0; ; attempt++) {
      context.signal.throwIfAborted();
      try {
        return await this.requestWithSession(method, fields, context, manager, parse, recovery);
      } catch (error) {
        if (context.signal.aborted) throw context.signal.reason;
        const retryInfo = getAutopiterHistoryRetryInfo(error);
        if (!retryInfo || attempt >= maxRetries) throw error;
        onTransientFault?.();
        // If SOAP Fault Server persists after the first retry, refresh the ASP.NET session once
        // across the whole history scan in case the server dropped session state without a 401.
        if (retryInfo.soapServerFault && attempt === 1) {
          await this.tryRefreshSessionForHistory(context.signal, manager, recovery);
        }
        await sleepWithSignal(this.historyRetryDelaysMs[attempt], context.signal);
      }
    }
  }

  private async requestWithSession<T>(
    method: Exclude<AutopiterMethod, "Authorization">,
    fields: SoapFields,
    context: SupplierSearchContext,
    manager: SupplierSessionManager,
    parse: (response: SiteHttpResponse) => T,
    recovery?: AutopiterSessionRecovery,
  ): Promise<T> {
    const operation = manager.beginOperation(this.id, context.signal);
    try {
      operation.signal.throwIfAborted();
      const credentials = manager.getAutopiterCredentials();
      if (!credentials) throw new SupplierAuthError("Autopiter credentials are not configured");
      let usedRecovery = Boolean(recovery?.authorization);
      if (recovery?.authorization) {
        await recovery.authorization;
        operation.signal.throwIfAborted();
      }
      let cookie = manager.getAutopiterCookie();
      while (true) {
        if (!cookie) {
          if (!recovery) throw new SupplierAuthError("Autopiter authorization is required");
          if (!recovery.authorization) {
            const previous = manager.getAutopiterCookie();
            // One login belongs to the whole search, including concurrent stale requests.
            recovery.authorization = verifyAutopiterCredentials(credentials, context.signal, this.request).then((verifiedCookie) => {
              context.signal.throwIfAborted();
              manager.updateAutopiterCookie(previous, verifiedCookie);
              return verifiedCookie;
            });
          }
          const verifiedCookie = await recovery.authorization;
          operation.signal.throwIfAborted();
          cookie = manager.getAutopiterCookie() ?? verifiedCookie;
          usedRecovery = true;
        }
        try {
          const response = await this.request(method, fields, operation.signal, cookie);
          operation.signal.throwIfAborted();
          const result = parse(response);
          const updatedCookie = mergeCookies(cookie, response.setCookie);
          if (!hasAuthCookie(updatedCookie)) throw new SupplierAuthError("Autopiter invalidated the session");
          manager.updateAutopiterCookie(cookie, updatedCookie);
          return result;
        } catch (error) {
          operation.signal.throwIfAborted();
          if (!(error instanceof SupplierAuthError) || !recovery || usedRecovery) throw error;
          cookie = null;
        }
      }
    } finally { operation.dispose(); }
  }

  async ensureSession(manager: SupplierSessionManager) {
    return manager.getAutopiterCredentials()
      ? manager.markChecked(this.id, "Autopiter credentials are configured")
      : manager.markUnauthorized(this.id, "Autopiter client number and password are not configured");
  }

  async validateSession(context: SupplierSearchContext, manager: SupplierSessionManager): Promise<void> {
    // The session service owns validation's single full authorization attempt.
    await this.requestWithSession("IsAuthorization", {}, context, manager, (response) => {
      if (!booleanResult(response, "IsAuthorization")) throw new SupplierAuthError("Autopiter authorization is required");
    });
  }

  async orderHistory(from: string, to: string, signal: AbortSignal, manager: SupplierSessionManager): Promise<OrderHistory> {
    signal.throwIfAborted();
    if (historyDate(from) !== from || historyDate(to) !== to || from > to || Date.parse(to) - Date.parse(from) > 92 * 86_400_000) {
      throw new SupplierIntegrationError("Autopiter history period is invalid");
    }
    const operation = manager.beginOperation(this.id, signal);
    const controller = new AbortController();
    const context = { signal: AbortSignal.any([operation.signal, controller.signal]), timeoutMs: this.timeoutMs };
    const recovery: AutopiterSessionRecovery = {};
    let stage: "invoices" | "details" = "invoices";
    try {
      const credentials = manager.getAutopiterCredentials();
      const accountKey = credentials
        ? createHash("sha256").update(credentials.login).update("\0").update(credentials.password).digest("hex")
        : null;
      const settledCutoffMs = Date.parse(`${to}T00:00:00Z`) - autopiterSettledCacheMinAgeMs;
      let concurrency = 4;
      let throttled = false;
      const throttle = () => {
        throttled = true;
        concurrency = 1;
      };
      const invoices = await this.requestHistoryWithRetry("GetInvoiceOrderByDateTime", {
        DateStart: `${from}T00:00:00`, DateFinish: `${to}T23:59:59.9999999`,
      }, context, manager, (response) => parseAutopiterInvoices(listResult(response, "GetInvoiceOrderByDateTime", "InvoiceModel")), recovery, throttle);
      const orders: OrderHistoryOrder[] = [];
      let count = 0;
      let limited = invoices.length > 500;
      const selected = invoices.slice(0, 500);
      stage = "details";
      for (let offset = 0; offset < selected.length;) {
        context.signal.throwIfAborted();
        const batch = selected.slice(offset, offset + concurrency);
        offset += batch.length;
        // The API only accepts one invoice number. Bound independent reads and cancel the entire window on failure.
        const pending = batch.map(async (invoice) => {
          const cacheKey = accountKey ? `${accountKey}\0${invoice.number}\0${invoice.date}\0${invoice.quantity}` : null;
          if (cacheKey) {
            const cached = this.settledInvoiceCache.get(cacheKey);
            if (cached && cached.expiresAt > Date.now()) {
              return cloneOrderHistoryOrder(cached.order);
            }
            if (cached) this.settledInvoiceCache.delete(cacheKey);
          }
          if (throttled && this.historyThrottleDelayMs > 0) {
            await sleepWithSignal(this.historyThrottleDelayMs, context.signal);
          }
          const order = await this.requestHistoryWithRetry(
            "GetFullInvoiceOrder",
            { OrderNumber: invoice.number },
            context,
            manager,
            (response) => parseAutopiterInvoiceItems(invoice, listResult(response, "GetFullInvoiceOrder", "OrderInformationItemModel")),
            recovery,
            throttle,
          );
          if (cacheKey && isAutopiterInvoiceCacheable(invoice, order, settledCutoffMs)) {
            setBoundedCacheEntry(
              this.settledInvoiceCache,
              cacheKey,
              { order: cloneOrderHistoryOrder(order), expiresAt: Date.now() + autopiterSettledInvoiceCacheTtlMs },
              maxAutopiterSettledInvoiceCacheEntries,
            );
          }
          return order;
        }).map((promise) => promise.catch((error: unknown) => { controller.abort(error); throw error; }));
        const results = await Promise.allSettled(pending);
        const failure = results.find((result) => result.status === "rejected");
        if (failure?.status === "rejected") throw failure.reason;
        for (const result of results) if (result.status === "fulfilled" && result.value.items.length) {
          orders.push(result.value); count += result.value.items.length;
        }
        if (count >= 500) { limited ||= offset < selected.length; break; }
      }
      context.signal.throwIfAborted();
      return finishOrderHistory(orders, limited);
    } catch (error) {
      if (!(error instanceof SupplierIntegrationError)) throw error;
      const reason = autopiterResponseReason(error);
      const method = stage === "invoices" ? "GetInvoiceOrderByDateTime" : "GetFullInvoiceOrder";
      const detail = error.publicMessage ?? reason?.label ?? "не удалось обработать ответ API";
      throw new SupplierIntegrationError("Autopiter order history failed", {
        cause: error,
        diagnosticCode: `autopiter_history_${stage}_${error.diagnosticCode ?? reason?.code ?? "unknown"}`,
        publicMessage: `Ошибка ${method} — ${detail}.`,
      });
    } finally { controller.abort(); operation.dispose(); }
  }

  async prepareOrder(lines: PurchaseLine[], signal: AbortSignal, manager: SupplierSessionManager) {
    const fields = autopiterOrderFields(lines);
    const operation = manager.beginOperation(this.id, signal);
    let generation: number;
    try {
      try { await this.validateSession({ signal: operation.signal, timeoutMs: this.timeoutMs }, manager); }
      catch (error) {
        operation.signal.throwIfAborted();
        if (!(error instanceof SupplierAuthError)) throw error;
        const credentials = manager.getAutopiterCredentials();
        if (!credentials) throw error;
        const previous = manager.getAutopiterCookie();
        const verified = await verifyAutopiterCredentials(credentials, operation.signal, this.request);
        operation.signal.throwIfAborted();
        // Verification already called IsAuthorization; another identical check adds no information.
        manager.updateAutopiterCookie(previous, verified);
      }
      operation.signal.throwIfAborted();
      generation = operation.generation;
    } finally { operation.dispose(); }
    const credentials = manager.getAutopiterCredentials();
    let submitted = false;
    return async (_attemptId: string, orderSignal: AbortSignal) => {
      const submission = manager.beginOperation(this.id, orderSignal);
      try {
        submission.signal.throwIfAborted();
        const current = manager.getAutopiterCredentials();
        if (submission.generation !== generation || current?.login !== credentials?.login || current?.password !== credentials?.password) {
          throw new SupplierAuthError("Autopiter session changed before order submission");
        }
        if (submitted) throw new SupplierIntegrationError("Autopiter order has already been submitted");
        submitted = true;
        // Never recover/retry a mutation: a lost reply may already represent a placed order.
        return await this.requestWithSession("MakeOrderByItems", fields, { signal: submission.signal, timeoutMs: this.timeoutMs }, manager,
          (response) => parseAutopiterOrderResult(resultElement(response, "MakeOrderByItems"), response.body, lines));
      } finally { submission.dispose(); }
    };
  }

  async search(query: SearchQuery, context: SupplierSearchContext, onResult: (result: NormalizedSearchResult) => void, manager: SupplierSessionManager): Promise<void> {
    await this.searchPrices(query, context, onResult, manager);
  }

  async searchAnalogs(query: AnalogSearchQuery, context: SupplierSearchContext, onResult: (result: NormalizedSearchResult) => void, manager: SupplierSessionManager): Promise<void> {
    await this.searchPrices(query, context, onResult, manager, query.brand);
  }

  async searchBrands(query: BrandDiscoveryQuery, context: SupplierSearchContext, onBrands: (brands: string[]) => void, manager: SupplierSessionManager): Promise<void> {
    const operation = manager.beginOperation(this.id, context.signal);
    const searchContext = { ...context, signal: operation.signal };
    try {
      const catalogs = await this.requestWithSession("FindCatalog", { Number: query.article }, searchContext, manager,
        (response) => parseCatalogs(response, query.article), {});
      operation.signal.throwIfAborted();
      const brands = new Map<string, string>();
      for (const { brand } of catalogs) {
        if (!brands.has(brandKey(brand))) brands.set(brandKey(brand), brand);
      }
      onBrands([...brands.values()]);
    } catch (error) {
      operation.signal.throwIfAborted();
      throw autopiterSearchError(error);
    } finally { operation.dispose(); }
  }

  private async searchPrices(query: SearchQuery, context: SupplierSearchContext, onResult: (result: NormalizedSearchResult) => void, manager: SupplierSessionManager, analogBrand?: string): Promise<void> {
    const operation = manager.beginOperation(this.id, context.signal);
    const controller = new AbortController();
    const searchContext = { ...context, signal: AbortSignal.any([operation.signal, controller.signal]) };
    const pending = new Map<number, Promise<PriceOutcome>>();
    let catalogIndex = 0;
    let catalogCount = 0;
    try {
      searchContext.signal.throwIfAborted();
      const recovery: AutopiterSessionRecovery = {};
      const catalogs = await this.requestWithSession("FindCatalog", { Number: query.article }, searchContext, manager, (response) => parseCatalogs(response, query.article), recovery);
      searchContext.signal.throwIfAborted();
      const allowedBrands = analogBrand === undefined && query.brands?.length
        ? new Set(query.brands.map(brandKey).filter(Boolean))
        : null;
      const catalogIds = catalogs
        .filter(({ brand }) => analogBrand !== undefined
          ? brandKey(brand) === brandKey(analogBrand)
          : !allowedBrands?.size || allowedBrands.has(brandKey(brand)))
        .map(({ id }) => id);
      catalogCount = catalogIds.length;
      const emittedAnalogs = new Set<string>();
      const loadPrices = (id: string): Promise<PriceOutcome> => this.requestWithSession(
        "GetPriceId", { ArticleId: id, Currency: "РУБ", SearchCross: analogBrand === undefined ? "0" : "1", MinSalesRating: "0", MinRealTimeInProc: "0" },
        searchContext, manager, (response) => listResult(response, "GetPriceId", "PriceSearchModel"), recovery,
      ).then((offers) => ({ ok: true, offers }), (error: unknown) => ({ ok: false, error }));
      catalogIds.slice(0, priceRequestConcurrency).forEach((id, index) => pending.set(index, loadPrices(id)));
      for (let index = 0; index < catalogIds.length; index++) {
        catalogIndex = index + 1;
        const outcome = await pending.get(index)!;
        pending.delete(index);
        searchContext.signal.throwIfAborted();
        if (!outcome.ok) throw outcome.error;
        // Consume in catalog order, keeping only a bounded window of responses ahead.
        const next = index + priceRequestConcurrency;
        if (next < catalogIds.length) pending.set(next, loadPrices(catalogIds[next]));
        for (const offer of outcome.offers) {
          searchContext.signal.throwIfAborted();
          const result = normalizeOffer(offer, query.article, analogBrand);
          if (!result) continue;
          if (analogBrand !== undefined) {
            const key = JSON.stringify([text(offer, "DetailUid"), text(offer, "SellerId"), brandKey(result.brand), articleKey(result.article),
              result.title, result.price, result.quantity, result.warehouse, result.deliveryDate, result.isReturnable]);
            if (emittedAnalogs.has(key)) continue;
            emittedAnalogs.add(key);
          }
          onResult(result);
        }
      }
    } catch (error) {
      searchContext.signal.throwIfAborted();
      throw autopiterSearchError(error, catalogIndex ? { index: catalogIndex, total: catalogCount } : undefined);
    } finally {
      controller.abort();
      await Promise.allSettled(pending.values());
      operation.dispose();
    }
  }
}
