import { partKomSearchTimeoutMs } from "../../config.ts";
import type { SupplierSessionManager } from "../../session/session-manager.ts";
import type {
  AnalogSearchQuery,
  BrandDiscoveryQuery,
  NormalizedSearchResult,
  PartKomCredentials,
  SearchQuery,
  SupplierSearchContext,
  SupplierSessionState,
} from "../../types.ts";
import { SupplierAuthError, SupplierIntegrationError } from "../errors.ts";
import { siteHttpRequest, type SiteHttpResponse } from "../site-http.ts";
import type { SupplierAdapter } from "../supplier-adapter.ts";
import { attachPurchaseReference } from "../../purchasing/purchase-offer.ts";

interface PartKomOffer {
  number?: unknown;
  maker?: unknown;
  makerId?: unknown;
  providerId?: unknown;
  description?: unknown;
  price?: unknown;
  quantity?: unknown;
  placement?: unknown;
  expectedDate?: unknown;
  guaranteedDate?: unknown;
  expectedHours?: unknown;
  guaranteedHours?: unknown;
  expectedDays?: unknown;
  guaranteedDays?: unknown;
  flagReturnImpossible?: unknown;
  detailGroup?: unknown;
  minQuantity?: unknown;
  statSuccessPercent?: unknown;
  statRefusalPercent?: unknown;
  isBadProvider?: unknown;
  isFastProvider?: unknown;
  reliableBrand?: unknown;
  warrantyId?: unknown;
}

interface PartKomArticleBrand {
  id?: unknown;
  name?: unknown;
}

export type PartKomApiRequester = (
  path: "search/brands" | "search/articule-brands" | "search/offers",
  params: URLSearchParams,
  signal: AbortSignal,
  timeoutMs: number,
  credentials: PartKomCredentials,
) => Promise<unknown>;

const partKomApiBaseUrl = new URL("https://ws.part-kom.ru/v4/");
const partKomSiteBaseUrl = new URL("https://www.part-kom.ru/");
const partKomMaxResponseBytes = 5 * 1024 * 1024;

function normalizeArticle(value: string): string {
  return value.replace(/[^A-Z0-9]/gi, "").toUpperCase();
}

function normalizeBrand(value: string): string {
  return value.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").toLocaleUpperCase();
}

function parsePositiveNumber(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value.replace(/\s+/g, "").replace(",", ".")) : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parsePartKomQuantity(value: unknown): number | null {
  const normalized = typeof value === "number"
    ? String(value)
    : typeof value === "string" ? value.replace(/\s+/g, "").replace(",", ".") : "";
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= Number.MAX_SAFE_INTEGER ? parsed : null;
}

function isPartKomReturnImpossible(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

function isPartKomFlag(value: unknown): boolean {
  return value === true || value === 1 || value === "1" || value === "true";
}

function parsePartKomPercent(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "string" ? Number(value.replace(/\s+/g, "").replace(",", ".")) : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) return null;
  return Math.round(parsed);
}

function hasPartKomWarranty(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === "number") return Number.isFinite(value) && value > 0;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return Boolean(trimmed) && trimmed !== "0" && trimmed.toLowerCase() !== "false";
  }
  return false;
}

function parseApiDate(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?$/);
  if (!match) {
    return null;
  }
  const [, year, month, day, hours = "00", minutes = "00", seconds = "00"] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes), Number(seconds));
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== Number(year) ||
    date.getMonth() !== Number(month) - 1 ||
    date.getDate() !== Number(day) ||
    date.getHours() !== Number(hours) ||
    date.getMinutes() !== Number(minutes) ||
    date.getSeconds() !== Number(seconds)
  ) {
    return null;
  }
  return date.toISOString();
}

function dateFromDuration(hours: unknown, days: unknown, receivedAt: number): string | null {
  const parsedHours = typeof hours === "number" || typeof hours === "string" && hours.trim() ? Number(hours) : Number.NaN;
  const parsedDays = typeof days === "number" || typeof days === "string" && days.trim() ? Number(days) : Number.NaN;
  const durationHours = Number.isFinite(parsedHours) && parsedHours >= 0
    ? parsedHours
    : Number.isFinite(parsedDays) && parsedDays >= 0 ? parsedDays * 24 : null;
  return durationHours === null ? null : new Date(receivedAt + durationHours * 60 * 60 * 1000).toISOString();
}

function apiItems(payload: unknown, responseName: string): unknown[] {
  if (!Array.isArray(payload)) {
    throw new SupplierIntegrationError(`PartKOM API returned an invalid ${responseName} response`);
  }
  return payload;
}

function partKomErrorText(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  const problem = payload as Record<string, unknown>;
  for (const field of ["message", "detail", "error", "title"]) {
    if (typeof problem[field] === "string" && problem[field].trim()) {
      return problem[field].trim();
    }
  }
  return null;
}

function isPartKomIpRestriction(payload: unknown): boolean {
  const message = partKomErrorText(payload);
  return Boolean(message && /wrong\s+ip|ip(?:\s+address|-адрес)/i.test(message));
}

const partKomIpRestrictionPublicMessage = "PartKOM API access is not allowed from this server IP address";

function partKomIpRestrictionError(): SupplierIntegrationError {
  return new SupplierIntegrationError("PartKOM API rejected the server IP address", {
    publicMessage: partKomIpRestrictionPublicMessage,
  });
}

function partKomPayloadShape(payload: unknown): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return `partkom_brands_${payload === null ? "null" : Array.isArray(payload) ? "array" : typeof payload}`;
  }
  const fields = Object.entries(payload).slice(0, 8).map(([name, value]) => {
    const safeName = name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 24) || "field";
    const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
    return `${safeName}-${type}`;
  });
  return `partkom_brands_object_${fields.length ? fields.join("_") : "empty"}`;
}

export function parsePartKomApiResponse(response: SiteHttpResponse): unknown {
  let payload: unknown;
  try {
    payload = JSON.parse(response.body.replace(/^\uFEFF/, "")) as unknown;
  } catch {
    payload = undefined;
  }
  if (isPartKomIpRestriction(payload)) {
    throw partKomIpRestrictionError();
  }
  if (response.status === 401 || response.status === 403) {
    throw new SupplierAuthError("PartKOM API rejected the configured credentials");
  }
  if (response.status === 204) {
    return [];
  }
  if (response.status < 200 || response.status >= 300) {
    throw new SupplierIntegrationError(`PartKOM API returned HTTP ${response.status}`, {
      publicMessage: "PartKOM API is temporarily unavailable",
    });
  }
  if (payload === null) {
    return [];
  }
  if (payload === undefined) {
    throw new SupplierIntegrationError("PartKOM API returned invalid JSON", {
      publicMessage: "PartKOM API returned invalid JSON",
    });
  }
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const envelope = payload as { success?: unknown; data?: unknown };
    if (envelope.success === true) {
      if (envelope.data === null || envelope.data === undefined) {
        return [];
      }
      if (Array.isArray(envelope.data)) {
        return envelope.data;
      }
      throw new SupplierIntegrationError("PartKOM API returned an invalid success envelope", {
        publicMessage: "PartKOM API returned an unsupported response",
        diagnosticCode: partKomPayloadShape(payload),
      });
    }
    if (envelope.success === false) {
      throw new SupplierIntegrationError("PartKOM API rejected the request", {
        publicMessage: "PartKOM API rejected the request",
        diagnosticCode: partKomPayloadShape(payload),
      });
    }
  }
  return payload;
}

function parsePartKomOfferArticle(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return String(value);
  return "";
}

function normalizePartKomOffer(offer: PartKomOffer, isAnalog: boolean, receivedAt: number): NormalizedSearchResult | null {
  const article = parsePartKomOfferArticle(offer.number);
  const brand = typeof offer.maker === "string" ? offer.maker.trim() : "";
  const title = typeof offer.description === "string" ? offer.description.trim() : "";
  const price = parsePositiveNumber(offer.price);
  const quantity = parsePartKomQuantity(offer.quantity);
  if (!article || !brand || !title || price === null || quantity === null) {
    return null;
  }
  const reportedExpectedDate = parseApiDate(offer.expectedDate);
  const expectedDate = reportedExpectedDate ?? dateFromDuration(offer.expectedHours, offer.expectedDays, receivedAt);
  const guaranteedDate = parseApiDate(offer.guaranteedDate) ?? dateFromDuration(offer.guaranteedHours, offer.guaranteedDays, receivedAt);
  const deliveryDateTo = expectedDate && guaranteedDate && Date.parse(guaranteedDate) > Date.parse(expectedDate)
    ? guaranteedDate
    : null;
  const makerId = typeof offer.makerId === "string" || typeof offer.makerId === "number" ? String(offer.makerId) : "";
  const successPercent = parsePartKomPercent(offer.statSuccessPercent);
  const refusalPercent = parsePartKomPercent(offer.statRefusalPercent);
  const minQtyRaw = parsePartKomQuantity(offer.minQuantity);
  const minOrderQty = minQtyRaw !== null && Number.isInteger(minQtyRaw) && minQtyRaw > 1 ? minQtyRaw : null;
  const result: NormalizedSearchResult = {
    supplier: "part-kom",
    brand,
    article,
    title,
    price,
    quantity,
    warehouse: typeof offer.placement === "string" && offer.placement.trim() ? offer.placement.trim() : null,
    deliveryDate: expectedDate,
    deliveryDateTo,
    deliveryDateApproximate: !reportedExpectedDate,
    ...(isPartKomReturnImpossible(offer.flagReturnImpossible) ? { isReturnable: false } : {}),
    ...(successPercent !== null ? { partKomSuccessPercent: successPercent } : {}),
    ...(refusalPercent !== null ? { partKomRefusalPercent: refusalPercent } : {}),
    ...(isPartKomFlag(offer.isBadProvider) ? { partKomBadProvider: true } : {}),
    ...(isPartKomFlag(offer.isFastProvider) ? { partKomFastProvider: true } : {}),
    ...(isPartKomFlag(offer.reliableBrand) ? { partKomReliableBrand: true } : {}),
    ...(minOrderQty !== null ? { partKomMinOrderQty: minOrderQty } : {}),
    ...(hasPartKomWarranty(offer.warrantyId) ? { partKomWarranty: true } : {}),
    link: new URL(`/new/#/search/0/0/0/${encodeURIComponent(article.replace(/\//g, ""))}/${encodeURIComponent(makerId)}`, partKomSiteBaseUrl).toString(),
    ...(isAnalog ? { isAnalog: true } : {}),
  };
  const providerId = typeof offer.providerId === "string" || typeof offer.providerId === "number" ? String(offer.providerId) : "";
  if (/^[1-9]\d{0,19}$/.test(makerId) && /^[1-9]\d{0,19}$/.test(providerId)) {
    attachPurchaseReference(result, { supplier: "part-kom", makerId, providerId });
  }
  return result;
}

export function parsePartKomApiResults(payload: unknown, requestedArticle: string): NormalizedSearchResult[] {
  const target = normalizeArticle(requestedArticle);
  const results: NormalizedSearchResult[] = [];
  const receivedAt = Date.now();

  for (const value of apiItems(payload, "offers")) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      continue;
    }
    const offer = value as PartKomOffer;
    const article = parsePartKomOfferArticle(offer.number);
    if (!article || normalizeArticle(article) !== target) {
      continue;
    }
    const result = normalizePartKomOffer(offer, false, receivedAt);
    if (result) {
      results.push(result);
    }
  }
  return results;
}

export function parsePartKomApiAnalogResults(payload: unknown): NormalizedSearchResult[] {
  const results: NormalizedSearchResult[] = [];
  const receivedAt = Date.now();
  for (const value of apiItems(payload, "analog offers")) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      continue;
    }
    const offer = value as PartKomOffer;
    if (offer.detailGroup !== "ReplacementOriginal" && offer.detailGroup !== "ReplacementNonOriginal") {
      continue;
    }
    const result = normalizePartKomOffer(offer, true, receivedAt);
    if (result) {
      results.push(result);
    }
  }
  return results;
}

export function findPartKomMakerId(payload: unknown, requestedBrand: string): string | null {
  const target = normalizeBrand(requestedBrand);
  for (const value of apiItems(payload, "article brands")) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      continue;
    }
    const brand = value as PartKomArticleBrand;
    const name = typeof brand.name === "string" ? brand.name.trim() : "";
    const id = typeof brand.id === "string" || typeof brand.id === "number" ? String(brand.id).trim() : "";
    if (name && id && normalizeBrand(name) === target) {
      return id;
    }
  }
  return null;
}

export function parsePartKomArticleBrands(payload: unknown): string[] {
  return [...new Set(apiItems(payload, "article brands")
    .filter((value): value is PartKomArticleBrand => Boolean(value) && typeof value === "object" && !Array.isArray(value))
    .map((value) => typeof value.name === "string" ? value.name.trim() : "")
    .filter(Boolean))];
}

async function partKomApiRequest(
  path: "search/brands" | "search/articule-brands" | "search/offers",
  params: URLSearchParams,
  signal: AbortSignal,
  timeoutMs: number,
  credentials: PartKomCredentials,
): Promise<unknown> {
  const url = new URL(path, partKomApiBaseUrl);
  url.search = params.toString();
  const authorization = Buffer.from(`${credentials.login}:${credentials.password}`, "utf8").toString("base64");
  const response = await siteHttpRequest(url, {
    headers: { Accept: "application/json", Authorization: `Basic ${authorization}` },
    signal,
    timeoutMs,
    maxResponseBytes: partKomMaxResponseBytes,
  });
  return parsePartKomApiResponse(response);
}

export async function verifyPartKomApiCredentials(
  credentials: PartKomCredentials,
  request: PartKomApiRequester = partKomApiRequest,
  signal: AbortSignal = AbortSignal.timeout(10_000),
): Promise<void> {
  const payload = await request("search/brands", new URLSearchParams(), signal, 10_000, credentials);
  validatePartKomConnectionPayload(payload);
}

function validatePartKomConnectionPayload(payload: unknown): void {
  if (Array.isArray(payload)) {
    return;
  }
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    if (isPartKomIpRestriction(payload)) {
      throw partKomIpRestrictionError();
    }
    if (partKomErrorText(payload)) {
      throw new SupplierIntegrationError("PartKOM API rejected the connection check", {
        publicMessage: "PartKOM API rejected the connection check",
      });
    }
    if (Array.isArray((payload as { brands?: unknown }).brands)) {
      return;
    }
  }
  throw new SupplierIntegrationError("PartKOM API returned an invalid brands response", {
    publicMessage: "PartKOM API returned an unsupported brands response",
    diagnosticCode: partKomPayloadShape(payload),
  });
}

export class PartKomApiAdapter implements SupplierAdapter {
  readonly id = "part-kom";
  readonly displayName = "PartKOM";
  readonly timeoutMs = partKomSearchTimeoutMs;
  private readonly request: PartKomApiRequester;

  constructor(request: PartKomApiRequester = partKomApiRequest) {
    this.request = request;
  }

  async ensureSession(sessionManager: SupplierSessionManager): Promise<SupplierSessionState> {
    return sessionManager.getPartKomCredentials()
      ? sessionManager.markChecked(this.id, "PartKOM API credentials are configured")
      : sessionManager.markUnauthorized(this.id, "PartKOM API credentials are not configured");
  }

  async validateSession(context: SupplierSearchContext, sessionManager: SupplierSessionManager): Promise<void> {
    const credentials = sessionManager.getPartKomCredentials();
    if (!credentials) {
      throw new SupplierAuthError("PartKOM API credentials are not configured");
    }
    const payload = await this.request("search/brands", new URLSearchParams(), context.signal, context.timeoutMs, credentials);
    validatePartKomConnectionPayload(payload);
  }

  async search(
    query: SearchQuery,
    context: SupplierSearchContext,
    onResult: (result: NormalizedSearchResult) => void,
    sessionManager: SupplierSessionManager,
  ): Promise<void> {
    const credentials = sessionManager.getPartKomCredentials();
    if (!credentials) {
      throw new SupplierAuthError("PartKOM API credentials are not configured");
    }
    const article = query.article.trim();
    const params = new URLSearchParams({ number: article, find_substitutes: "0" });
    const hasMakerId = Boolean(query.partKomMakerId && /^[1-9]\d{0,19}$/.test(query.partKomMakerId));
    if (hasMakerId) {
      params.set("maker_id", query.partKomMakerId!);
    }
    let results: NormalizedSearchResult[];
    try {
      const payload = await this.request(
        "search/offers",
        params,
        context.signal,
        context.timeoutMs,
        credentials,
      );
      results = parsePartKomApiResults(payload, article);
    } catch (error) {
      if (
        !hasMakerId
        || context.signal.aborted
        || !(error instanceof SupplierIntegrationError)
        || error.publicMessage === partKomIpRestrictionPublicMessage
      ) {
        throw error;
      }
      const fallbackPayload = await this.request(
        "search/offers",
        new URLSearchParams({ number: article, find_substitutes: "0" }),
        context.signal,
        context.timeoutMs,
        credentials,
      );
      results = parsePartKomApiResults(fallbackPayload, article);
    }
    results.forEach(onResult);
  }

  async searchAnalogs(
    query: AnalogSearchQuery,
    context: SupplierSearchContext,
    onResult: (result: NormalizedSearchResult) => void,
    sessionManager: SupplierSessionManager,
  ): Promise<void> {
    const credentials = sessionManager.getPartKomCredentials();
    if (!credentials) {
      throw new SupplierAuthError("PartKOM API credentials are not configured");
    }
    const article = query.article.trim();
    const brandsPayload = await this.request(
      "search/articule-brands",
      new URLSearchParams({ number: article }),
      context.signal,
      context.timeoutMs,
      credentials,
    );
    const makerId = findPartKomMakerId(brandsPayload, query.brand);
    if (!makerId) {
      return;
    }
    const offersPayload = await this.request(
      "search/offers",
      new URLSearchParams({
        number: article,
        maker_id: makerId,
        find_substitutes: "1",
      }),
      context.signal,
      context.timeoutMs,
      credentials,
    );
    parsePartKomApiAnalogResults(offersPayload).forEach(onResult);
  }

  async searchBrands(
    query: BrandDiscoveryQuery,
    context: SupplierSearchContext,
    onBrands: (brands: string[]) => void,
    sessionManager: SupplierSessionManager,
  ): Promise<void> {
    const credentials = sessionManager.getPartKomCredentials();
    if (!credentials) {
      throw new SupplierAuthError("PartKOM API credentials are not configured");
    }
    const payload = await this.request(
      "search/articule-brands",
      new URLSearchParams({ number: query.article.trim() }),
      context.signal,
      context.timeoutMs,
      credentials,
    );
    onBrands(parsePartKomArticleBrands(payload));
  }
}
