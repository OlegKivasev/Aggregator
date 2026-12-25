import { setTimeout as delay } from "node:timers/promises";
import { armtekApiBaseUrl, armtekRequestTimeoutMs, armtekSearchTimeoutMs, getArmtekApiConfig, supplierMaxResponseBytes, type ArmtekApiConfig } from "../../config.ts";
import { createBoundedAbortSignal } from "../../abort.ts";
import type { SupplierSessionManager } from "../../session/session-manager.ts";
import type {
  AnalogSearchQuery,
  BrandDiscoveryQuery,
  ArmtekCredentials,
  NormalizedSearchResult,
  SearchQuery,
  SupplierSearchContext,
  SupplierSessionState,
} from "../../types.ts";
import { SupplierAuthError, SupplierIntegrationError, SupplierTimeoutError } from "../errors.ts";
import { isJsonContentType, readBoundedJsonResponse } from "../fetch-json.ts";
import type { SupplierAdapter } from "../supplier-adapter.ts";
import { attachPurchaseReference } from "../../purchasing/purchase-offer.ts";
import { getArmtekApiAccountState, getArmtekApiAccountStateGeneration, invalidateArmtekApiAccountStateWrites, saveArmtekApiAccountState } from "./armtek-api-account-state.ts";

interface ArmtekResponse<T> {
  STATUS?: number;
  MESSAGES?: Array<{ TYPE?: string; TEXT?: string }>;
  RESP?: T;
}

interface ArmtekVkorgItem {
  VKORG?: string;
}

interface ArmtekUserStructure {
  RG_TAB?: ArmtekCustomerItem[];
}

interface ArmtekCustomerItem {
  KUNNR?: string;
  DEFAULT?: string;
}

interface ArmtekSearchItem {
  PIN?: string;
  BRAND?: string;
  NAME?: string;
  PRICE?: string;
  RVALUE?: unknown;
  RETDAYS?: unknown;
  DLVDT?: string;
  WRNTDT?: string;
  ANALOG?: string;
  STOCK?: string;
  STOCK_NAME?: string;
  WH?: string;
  WHNAME?: string;
  SNAME?: string;
  RNAME?: string;
  STORE?: string;
  STORE_NAME?: string;
  KEYZAK?: string;
  WAREHOUSE?: string;
  WAREHOUSE_NAME?: string;
  VENSL?: unknown;
  PARNR?: unknown;
  RDPRF?: unknown;
  MINBM?: unknown;
}

interface ArmtekStoreItem {
  KEYZAK?: string;
  SKLCODE?: string;
  SKLNAME?: string;
}

export interface ArmtekResolvedConfig {
  vkorg: string;
  kunnrRg: string;
  kunnrZa?: string;
  incoterms?: string;
  vbeln?: string;
  program?: string;
}

const armtekStoreNamesByAccount = new Map<string, Map<string, string>>();
const armtekStoreNamesInFlight = new Map<string, Promise<Map<string, string>>>();
const armtekRetryAfterByError = new WeakMap<Error, number>();
const armtekStoreListMaxResponseBytes = 16 * 1024 * 1024;
const armtekMaxRetryAfterMs = 3_000;

export function getArmtekRetryAfterMs(error: unknown): number | undefined {
  return error instanceof Error ? armtekRetryAfterByError.get(error) : undefined;
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(armtekMaxRetryAfterMs, Number(trimmed) * 1_000);
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isFinite(timestamp)) return undefined;
  return Math.min(armtekMaxRetryAfterMs, Math.max(0, timestamp - Date.now()));
}

function classifyArmtekReadError(error: SupplierIntegrationError): string {
  if (error.message.includes("too large")) return "armtek_response_too_large";
  if (error.message.includes("unexpected content type")) return "armtek_invalid_content_type";
  if (error.message.includes("invalid JSON")) return "armtek_invalid_json";
  if (error.message.includes("empty response")) return "armtek_empty_response";
  return "armtek_response_invalid";
}

export function getArmtekResponseMaxBytes(path: string): number {
  return path === "ws_user/getStoreList" ? armtekStoreListMaxResponseBytes : supplierMaxResponseBytes;
}

function normalizeArticle(value: string): string {
  return value.replace(/[^A-Z0-9]/gi, "").toUpperCase();
}

function parsePrice(value: string | undefined): number | null {
  if (!value) {
    return null;
  }

  const parsed = Number(value.replace(/\s+/g, "").replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function parseArmtekQuantity(value: unknown): number | null {
  if (typeof value !== "string" || !value) {
    return null;
  }

  const normalized = value.replace(/\s+/g, "").replace(",", ".");
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed <= Number.MAX_SAFE_INTEGER ? parsed : null;
}

export function parseArmtekReturnDays(value: unknown): number | null {
  const days = typeof value === "string" && /^\d{1,4}$/.test(value.trim()) ? Number(value.trim()) : value;
  return typeof days === "number" && Number.isInteger(days) && days >= 0 && days <= 9999 ? days : null;
}

export function isArmtekReturnImpossible(value: unknown): boolean {
  if (typeof value === "number") {
    return Number.isFinite(value) && value === 0;
  }
  return typeof value === "string" && /^0+$/.test(value.trim());
}

function parseArmtekPercent(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const normalized = typeof value === "string" ? value.replace(/\s+/g, "").replace(",", ".").replace(/%$/, "") : value;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) return null;
  return Math.round(parsed);
}

function parseArmtekPositiveInt(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const normalized = typeof value === "string" ? value.replace(/\s+/g, "").replace(",", ".") : value;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 1 || parsed > Number.MAX_SAFE_INTEGER) return null;
  return parsed;
}

function parseArmtekPartnerFlag(value: unknown): "partner" | "own" | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? "partner" : "own";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return value > 0 ? "partner" : "own";
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^0+$/.test(trimmed) || trimmed.toLowerCase() === "false") return "own";
    return "partner";
  }
  return null;
}

function parseArmtekDate(value: string | undefined): string | null {
  if (!value) {
    return null;
  }

  const compactMatch = value.match(/^(\d{4})(\d{2})(\d{2})/);

  if (compactMatch) {
    const year = Number(compactMatch[1]);
    const monthIndex = Number(compactMatch[2]) - 1;
    const day = Number(compactMatch[3]);
    const date = new Date(year, monthIndex, day);

    return Number.isNaN(date.getTime()) ||
      date.getFullYear() !== year ||
      date.getMonth() !== monthIndex ||
      date.getDate() !== day
      ? null
      : date.toISOString();
  }

  return parseDeliveryText(value);
}

export function parseArmtekDeliveryDates(deliveryDate: string | undefined, warrantyDate: string | undefined): {
  deliveryDate: string | null;
  deliveryDateTo: string | null;
} {
  const dates = [parseArmtekDate(deliveryDate), parseArmtekDate(warrantyDate)]
    .filter((date): date is string => date !== null)
    .sort();

  return {
    deliveryDate: dates[0] ?? null,
    deliveryDateTo: dates[1] ?? null,
  };
}

function normalizeConcatenatedDottedDates(value: string): string {
  return value.replace(/(\d{1,2}\.\d{1,2}\.\d{2})(?=\d{1,2}\.\d{1,2}\.\d{2})/g, "$1 ");
}

function parseDeliveryText(value: string | null): string | null {
  if (!value) {
    return null;
  }

  const normalized = normalizeConcatenatedDottedDates(value);
  const dayMatch = normalized.match(/(?:^|\D)(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})(?:\D|$)/);

  if (!dayMatch) {
    return null;
  }

  const day = Number(dayMatch[1]);
  const monthIndex = Number(dayMatch[2]) - 1;
  const year = Number(dayMatch[3].length === 2 ? `20${dayMatch[3]}` : dayMatch[3]);
  const date = new Date(year, monthIndex, day);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const armtekAuthRejectionMessagePattern = /(?:ошибка\s+авториз|неверн\S*\s+(?:логин|парол)|необходимо\s+сменить\s+парол|unauthorized|invalid\s+(?:login|password|credentials)|auth(?:entication|orization)\s+failed)/iu;
const armtekPasswordChangeMessagePattern = /сменить\s+парол|change\s+password|expired\s+password/iu;

function isArmtekAuthRejectionMessage(response: ArmtekResponse<unknown>): boolean {
  const message = response.MESSAGES?.map((entry) => entry.TEXT?.trim()).filter(Boolean).join("; ") ?? "";
  return Boolean(message && armtekAuthRejectionMessagePattern.test(message));
}

export function isRetryableArmtekAuthError(error: unknown): boolean {
  return error instanceof SupplierAuthError && error.message !== "Armtek requires password change";
}

function buildArmtekAuthError(payload?: ArmtekResponse<unknown>): SupplierAuthError {
  const message = payload?.MESSAGES?.map((entry) => entry.TEXT?.trim()).filter(Boolean).join("; ") ?? "";
  if (message && armtekPasswordChangeMessagePattern.test(message)) {
    return new SupplierAuthError("Armtek requires password change", {
      publicMessage: "Armtek требует сменить пароль на портале etp.armtek.ru.",
    });
  }
  return new SupplierAuthError("Armtek rejected login or password", {
    publicMessage: "Armtek отклонил логин или пароль (код 401). Проверьте данные доступа или вход на etp.armtek.ru.",
  });
}

function getArmtekMessage(response: ArmtekResponse<unknown>): string {
  return (
    response.MESSAGES?.map((message) => message.TEXT?.trim()).filter(Boolean).join("; ") ||
    `Armtek returned status ${response.STATUS ?? "unknown"}`
  );
}

function getConfiguredCredentials(sessionManager: SupplierSessionManager): ArmtekCredentials | null {
  const runtimeCredentials = sessionManager.getArmtekCredentials();

  if (runtimeCredentials) {
    return runtimeCredentials;
  }

  const envConfig = getArmtekApiConfig();
  return envConfig ? { login: envConfig.login, password: envConfig.password } : null;
}

function defaultedConfig(credentials: ArmtekCredentials): ArmtekApiConfig {
  const envConfig = getArmtekApiConfig();
  const savedConfig = getArmtekApiAccountState(credentials.login);
  const configuredAccount = envConfig?.login === credentials.login ? envConfig : null;

  return {
    login: credentials.login,
    password: credentials.password,
    vkorg: configuredAccount?.vkorg || savedConfig?.vkorg,
    kunnrRg: configuredAccount?.kunnrRg || savedConfig?.kunnrRg,
    kunnrZa: configuredAccount?.kunnrZa,
    incoterms: configuredAccount?.incoterms,
    vbeln: configuredAccount?.vbeln,
    program: configuredAccount?.program,
  };
}

function appendOptional(params: URLSearchParams, name: string, value: string | undefined) {
  if (value) {
    params.set(name, value);
  }
}

function toArray<T>(value: T | T[] | undefined): T[] {
  if (!value) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}

export function armtekVkorgItems(response: { ARRAY?: ArmtekVkorgItem | ArmtekVkorgItem[] } | ArmtekVkorgItem[]): ArmtekVkorgItem[] {
  return Array.isArray(response) ? response : toArray(response.ARRAY);
}

export function armtekSearchItems(response: { ARRAY?: ArmtekSearchItem | ArmtekSearchItem[] } | ArmtekSearchItem[]): ArmtekSearchItem[] {
  return Array.isArray(response) ? response : toArray(response.ARRAY);
}

function armtekStoreItems(response: { ARRAY?: ArmtekStoreItem | ArmtekStoreItem[] } | ArmtekStoreItem[]): ArmtekStoreItem[] {
  return Array.isArray(response) ? response : toArray(response.ARRAY);
}

export interface ArmtekEnvelope<T> {
  resp: T;
  messages: Array<{ TYPE?: string; TEXT?: string }>;
}

export async function requestArmtekEnvelope<T>(
  path: string,
  credentials: ArmtekCredentials,
  options: {
    method: "GET" | "POST";
    params?: URLSearchParams;
    signal?: AbortSignal;
  },
): Promise<ArmtekEnvelope<T>> {
  const url = new URL(`${armtekApiBaseUrl.replace(/\/$/, "")}/${path.replace(/^\//, "")}`);
  url.searchParams.set("format", "json");

  if (options.method === "GET" && options.params) {
    for (const [name, value] of options.params) {
      url.searchParams.set(name, value);
    }
  }

  const parentSignal = options.signal ?? new AbortController().signal;
  const requestSignal = createBoundedAbortSignal(parentSignal, armtekRequestTimeoutMs, "Armtek API request timed out");
  try {
    let response: Response;
    try {
      response = await fetch(url, {
        method: options.method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${credentials.login}:${credentials.password}`).toString("base64")}`,
          ...(options.method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        },
        body: options.method === "POST" ? options.params : undefined,
        signal: requestSignal.signal,
        redirect: "error",
      });
    } catch (error) {
      if (requestSignal.signal.aborted) {
        throw requestSignal.signal.reason;
      }
      throw new SupplierIntegrationError("Armtek API request failed", { cause: error, diagnosticCode: "armtek_network_error" });
    }

    if (response.status === 401) {
      if (isJsonContentType(response.headers.get("content-type"))) {
        let authPayload: ArmtekResponse<T> | undefined;
        try {
          authPayload = await readBoundedJsonResponse(response, getArmtekResponseMaxBytes(path), "Armtek API") as ArmtekResponse<T>;
        } catch {
          // Fall back to the generic safe 401 auth error when the error body cannot be parsed.
        }
        throw buildArmtekAuthError(authPayload);
      }
      await response.body?.cancel().catch(() => undefined);
      throw buildArmtekAuthError();
    }

    const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
    if (!response.ok && !isJsonContentType(response.headers.get("content-type"))) {
      await response.body?.cancel().catch(() => undefined);
      const error = new SupplierIntegrationError(`Armtek API returned HTTP ${response.status}`, {
        diagnosticCode: `armtek_http_${response.status}`,
      });
      if (retryAfterMs !== undefined) armtekRetryAfterByError.set(error, retryAfterMs);
      throw error;
    }

    let payload: ArmtekResponse<T>;
    try {
      payload = await readBoundedJsonResponse(response, getArmtekResponseMaxBytes(path), "Armtek API") as ArmtekResponse<T>;
    } catch (error) {
      if (error instanceof SupplierIntegrationError && !error.diagnosticCode) {
        const wrapped = new SupplierIntegrationError(error.message, {
          cause: error,
          diagnosticCode: classifyArmtekReadError(error),
        });
        if (retryAfterMs !== undefined) armtekRetryAfterByError.set(wrapped, retryAfterMs);
        throw wrapped;
      }
      throw error;
    }

    if (payload.STATUS === 401 || ((response.status === 403 || payload.STATUS === 403) && isArmtekAuthRejectionMessage(payload))) {
      throw buildArmtekAuthError(payload);
    }
    if (!response.ok || (payload.STATUS && payload.STATUS >= 400)) {
      const error = new SupplierIntegrationError(getArmtekMessage(payload), {
        diagnosticCode: !response.ok ? `armtek_http_${response.status}` : `armtek_status_${payload.STATUS}`,
      });
      if (retryAfterMs !== undefined) armtekRetryAfterByError.set(error, retryAfterMs);
      throw error;
    }
    if (payload.RESP === undefined) {
      throw new SupplierIntegrationError("Armtek API returned an empty response", { diagnosticCode: "armtek_empty_response" });
    }

    return {
      resp: payload.RESP,
      messages: Array.isArray(payload.MESSAGES) ? payload.MESSAGES : [],
    };
  } catch (error) {
    if (requestSignal.signal.aborted) throw requestSignal.signal.reason;
    throw error;
  } finally {
    requestSignal.dispose();
  }
}

export async function requestArmtek<T>(
  path: string,
  credentials: ArmtekCredentials,
  options: {
    method: "GET" | "POST";
    params?: URLSearchParams;
    signal?: AbortSignal;
  },
): Promise<T> {
  const { resp } = await requestArmtekEnvelope<T>(path, credentials, options);
  return resp;
}

export async function resolveArmtekConfig(
  credentials: ArmtekCredentials,
  signal?: AbortSignal,
  options?: { runStep?: <T>(operation: () => Promise<T>) => Promise<T> },
): Promise<ArmtekResolvedConfig> {
  const runStep = options?.runStep ?? (<T>(operation: () => Promise<T>) => operation());
  const accountStateGeneration = getArmtekApiAccountStateGeneration();
  const savedConfig = getArmtekApiAccountState(credentials.login);
  const config = defaultedConfig(credentials);
  let vkorg = config.vkorg;

  if (!vkorg) {
    const vkorgResponse = await runStep(() => requestArmtek<{ ARRAY?: ArmtekVkorgItem | ArmtekVkorgItem[] } | ArmtekVkorgItem[]>("ws_user/getUserVkorgList", credentials, {
      method: "GET",
      signal,
    }));
    vkorg = armtekVkorgItems(vkorgResponse).find((item) => item.VKORG)?.VKORG;
  }

  if (!vkorg) {
    throw new SupplierIntegrationError("Armtek did not return available VKORG values", { diagnosticCode: "armtek_vkorg_missing" });
  }

  let kunnrRg = config.kunnrRg;

  if (!kunnrRg) {
    const params = new URLSearchParams({ VKORG: vkorg, STRUCTURE: "1" });
    const userInfo = await runStep(() => requestArmtek<{ STRUCTURE?: ArmtekUserStructure | ArmtekUserStructure[] }>("ws_user/getUserInfo", credentials, {
      method: "POST",
      params,
      signal,
    }));
    const customers = toArray(userInfo.STRUCTURE).flatMap((structure) => toArray(structure.RG_TAB));
    kunnrRg = customers.find((customer) => customer.DEFAULT === "1" && customer.KUNNR)?.KUNNR;
    kunnrRg ||= customers.find((customer) => customer.KUNNR)?.KUNNR;
  }

  if (!kunnrRg) {
    throw new SupplierIntegrationError("Armtek did not return available KUNNR_RG values", { diagnosticCode: "armtek_kunnr_missing" });
  }

  const resolved = {
    vkorg,
    kunnrRg,
    kunnrZa: config.kunnrZa,
    incoterms: config.incoterms,
    vbeln: config.vbeln,
    program: config.program,
  };
  if (savedConfig?.vkorg !== resolved.vkorg || savedConfig?.kunnrRg !== resolved.kunnrRg) {
    saveArmtekApiAccountState(credentials.login, resolved.vkorg, resolved.kunnrRg, accountStateGeneration);
  }
  return resolved;
}

async function getArmtekStoreNames(credentials: ArmtekCredentials, vkorg: string, signal: AbortSignal): Promise<Map<string, string>> {
  const storesResponse = await requestArmtek<{ ARRAY?: ArmtekStoreItem | ArmtekStoreItem[] } | ArmtekStoreItem[]>("ws_user/getStoreList", credentials, {
    method: "POST",
    params: new URLSearchParams({ VKORG: vkorg }),
    signal,
  });
  return new Map(armtekStoreItems(storesResponse)
    .filter((store): store is Required<Pick<ArmtekStoreItem, "KEYZAK" | "SKLNAME">> => Boolean(store.KEYZAK && store.SKLNAME))
    .map((store) => [store.KEYZAK, store.SKLNAME]));
}

function awaitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener("abort", onAbort); resolve(value); },
      (error) => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

function getCachedArmtekStoreNames(credentials: ArmtekCredentials, vkorg: string, signal: AbortSignal): Promise<Map<string, string>> {
  const cacheKey = `${credentials.login}\u0000${vkorg}`;
  const existing = armtekStoreNamesByAccount.get(cacheKey);
  if (existing) {
    signal.throwIfAborted();
    return Promise.resolve(existing);
  }

  let inFlight = armtekStoreNamesInFlight.get(cacheKey);
  if (!inFlight) {
    inFlight = getArmtekStoreNames(credentials, vkorg, AbortSignal.timeout(armtekRequestTimeoutMs))
      .then((stores) => {
        armtekStoreNamesByAccount.set(cacheKey, stores);
        return stores;
      })
      .finally(() => { armtekStoreNamesInFlight.delete(cacheKey); });
    inFlight.catch(() => {});
    armtekStoreNamesInFlight.set(cacheKey, inFlight);
  }
  return awaitWithSignal(inFlight, signal);
}

function hasArmtekWarehouseName(item: ArmtekSearchItem): boolean {
  return Boolean(item.STOCK_NAME || item.WHNAME || item.WAREHOUSE_NAME || item.STORE_NAME || item.SNAME || item.RNAME);
}

function isArmtekAnalog(item: ArmtekSearchItem): boolean {
  const value = item.ANALOG?.trim().toUpperCase();
  return Boolean(value && value !== "0");
}

export function getArmtekWarehouse(item: ArmtekSearchItem, storeNames: Map<string, string>): string | null {
  return item.STOCK_NAME || item.WHNAME || item.WAREHOUSE_NAME || item.STORE_NAME || item.SNAME || item.RNAME ||
    (item.KEYZAK ? storeNames.get(item.KEYZAK) : undefined) || item.STOCK || item.WH ||
    item.WAREHOUSE || item.STORE || null;
}

export async function getOptionalArmtekStoreNames(
  load: () => Promise<Map<string, string>>,
  signal: AbortSignal,
): Promise<Map<string, string>> {
  try {
    return await load();
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof SupplierIntegrationError || error instanceof SupplierTimeoutError || error instanceof SupplierAuthError) {
      return new Map();
    }
    throw error;
  }
}

function buildArmtekResultLink(article: string): string {
  const url = new URL("https://etp.armtek.ru/");
  url.searchParams.set("search", article);
  return url.toString();
}

function buildArmtekSearchParams(
  resolved: ArmtekResolvedConfig,
  article: string,
  queryType: string,
  brand?: string,
): URLSearchParams {
  const params = new URLSearchParams({
    VKORG: resolved.vkorg,
    KUNNR_RG: resolved.kunnrRg,
    PIN: article,
    QUERY_TYPE: queryType,
  });

  appendOptional(params, "BRAND", brand);
  appendOptional(params, "KUNNR_ZA", resolved.kunnrZa);
  appendOptional(params, "INCOTERMS", resolved.incoterms);
  appendOptional(params, "VBELN", resolved.vbeln);
  appendOptional(params, "PROGRAM", resolved.program);
  return params;
}

function normalizeArmtekResult(
  item: ArmtekSearchItem,
  storeNames: Map<string, string>,
  isAnalog = false,
): NormalizedSearchResult | null {
  const price = parsePrice(item.PRICE);
  const brand = item.BRAND?.trim();
  const article = item.PIN?.trim();
  const title = item.NAME?.trim();

  if (price === null || !brand || !article || !title) {
    return null;
  }

  const successPercent = parseArmtekPercent(item.VENSL);
  const partnerFlag = parseArmtekPartnerFlag(item.PARNR);
  const multiplicity = parseArmtekPositiveInt(item.RDPRF);
  const minOrderQty = parseArmtekPositiveInt(item.MINBM);

  const result: NormalizedSearchResult = {
    supplier: "armtek",
    brand,
    article,
    title,
    price,
    quantity: parseArmtekQuantity(item.RVALUE),
    ...parseArmtekDeliveryDates(item.DLVDT, item.WRNTDT),
    warehouse: getArmtekWarehouse(item, storeNames),
    deliveryDateApproximate: false,
    ...(isArmtekReturnImpossible(item.RETDAYS) ? { isReturnable: false } : {}),
    ...(successPercent !== null ? { armtekSuccessPercent: successPercent } : {}),
    ...(partnerFlag === "partner" ? { armtekPartnerWarehouse: true } : {}),
    ...(partnerFlag === "own" ? { armtekOwnWarehouse: true } : {}),
    ...(multiplicity !== null ? { armtekMultiplicity: multiplicity } : {}),
    ...(minOrderQty !== null ? { armtekMinOrderQty: minOrderQty } : {}),
    link: buildArmtekResultLink(article),
    ...(isAnalog ? { isAnalog: true } : {}),
  };
  if (typeof item.KEYZAK === "string" && /^[\w-]{1,10}$/.test(item.KEYZAK)) {
    const returnDays = parseArmtekReturnDays(item.RETDAYS);
    attachPurchaseReference(result, { supplier: "armtek", keyzak: item.KEYZAK,
      ...(returnDays !== null ? { returnDays } : {}) });
  }
  return result;
}

function armtekResultKey(result: NormalizedSearchResult): string {
  return JSON.stringify([
    result.brand,
    result.article,
    result.title,
    result.price,
    result.quantity,
    result.warehouse,
    result.deliveryDate,
    result.deliveryDateTo,
  ]);
}

const armtekSearchAuthRetryDelaysMs = [150, 350, 700];
const armtekConfirmAuthProbeDelaysMs = [150, 350];
const armtekMaxVerifyAuthRetries = 2;

async function waitRetryDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  try {
    await delay(ms, undefined, { signal });
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    throw error;
  }
}

async function runArmtekSearchRequest<T>(
  operation: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (isRetryableArmtekAuthError(error) && attempt < armtekSearchAuthRetryDelaysMs.length) {
        await waitRetryDelay(armtekSearchAuthRetryDelaysMs[attempt], signal);
        continue;
      }
      throw error;
    }
  }
}

export async function confirmArmtekAuthRejection(
  credentials: ArmtekCredentials,
  signal: AbortSignal,
  probeDelaysMs: readonly number[] = armtekConfirmAuthProbeDelaysMs,
): Promise<boolean> {
  for (let probe = 0; probe <= probeDelaysMs.length; probe++) {
    signal.throwIfAborted();
    try {
      await requestArmtek<{ ARRAY?: ArmtekVkorgItem | ArmtekVkorgItem[] } | ArmtekVkorgItem[]>(
        "ws_user/getUserVkorgList",
        credentials,
        { method: "GET", signal },
      );
      return false;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof SupplierAuthError)) {
        return false;
      }
      if (!isRetryableArmtekAuthError(error)) {
        return true;
      }
      if (probe < probeDelaysMs.length) {
        await waitRetryDelay(probeDelaysMs[probe], signal);
      }
    }
  }
  return true;
}

async function resolveArmtekSearchError(
  error: unknown,
  credentials: ArmtekCredentials,
  signal: AbortSignal,
  publicMessage: string,
  diagnosticCode: string,
): Promise<unknown> {
  if (error instanceof SupplierAuthError) {
    if (await confirmArmtekAuthRejection(credentials, signal)) {
      return error;
    }
    return new SupplierIntegrationError(publicMessage, {
      cause: error,
      publicMessage,
      diagnosticCode: "armtek_transient_auth_error",
    });
  }
  if (error instanceof SupplierIntegrationError) {
    return new SupplierIntegrationError(publicMessage, {
      cause: error,
      publicMessage,
      diagnosticCode,
    });
  }
  return error;
}

const defaultArmtekVerifyRetryDelaysMs = [150, 300, 500, 800];
const nonRetryableArmtekVerifyCodes = new Set([
  "armtek_http_403",
  "armtek_status_403",
  "armtek_vkorg_missing",
  "armtek_kunnr_missing",
  "armtek_response_too_large",
]);

function armtekVerifyPublicMessage(code: string | null): string {
  if (code === "armtek_http_403" || code === "armtek_status_403") {
    return "Armtek отклонил запрос (код 403): возможно, превышен лимит запросов или ограничен доступ по IP.";
  }
  if (code === "armtek_http_429" || code === "armtek_status_429") {
    return "Armtek временно ограничил частоту запросов (код 429). Повторите попытку через минуту.";
  }
  if (code === "armtek_vkorg_missing" || code === "armtek_kunnr_missing") {
    return "Armtek не вернул структуру клиента (VKORG/KUNNR_RG). Проверьте права API-учётной записи.";
  }
  if (code && /^armtek_(?:http|status)_5\d\d$/.test(code)) {
    const status = code.slice(-3);
    return `Сервер Armtek временно недоступен (код ${status}). Повторите попытку через минуту.`;
  }
  return "Сервер Armtek временно недоступен. Повторите попытку через минуту.";
}

export async function verifyArmtekCredentials(
  credentials: ArmtekCredentials,
  signal?: AbortSignal,
  options?: { retryDelaysMs?: readonly number[] },
): Promise<string> {
  invalidateArmtekApiAccountStateWrites();
  const retryDelaysMs = options?.retryDelaysMs ?? defaultArmtekVerifyRetryDelaysMs;
  const runStep = async <T>(operation: () => Promise<T>): Promise<T> => {
    let authRetries = 0;
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      try {
        return await operation();
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        if (isRetryableArmtekAuthError(error) && authRetries < Math.min(armtekMaxVerifyAuthRetries, retryDelaysMs.length)) {
          await waitRetryDelay(retryDelaysMs[authRetries], signal);
          authRetries += 1;
          continue;
        }
        if (error instanceof SupplierIntegrationError) {
          const canRetry = attempt < retryDelaysMs.length && !nonRetryableArmtekVerifyCodes.has(error.diagnosticCode ?? "");
          if (canRetry) {
            const retryAfterMs = getArmtekRetryAfterMs(error);
            const waitMs = retryAfterMs !== undefined ? Math.max(retryDelaysMs[attempt], retryAfterMs) : retryDelaysMs[attempt];
            await waitRetryDelay(waitMs, signal);
            continue;
          }
        }
        throw error;
      }
    }
  };
  try {
    await resolveArmtekConfig(credentials, signal, { runStep });
    return "Armtek account verified";
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error instanceof SupplierIntegrationError) {
      throw new SupplierIntegrationError(error.message, {
        cause: error,
        diagnosticCode: error.diagnosticCode ?? undefined,
        publicMessage: armtekVerifyPublicMessage(error.diagnosticCode),
      });
    }
    throw error;
  }
}

export class ArmtekApiAdapter implements SupplierAdapter {
  readonly id = "armtek";
  readonly displayName = "Armtek";
  readonly timeoutMs = armtekSearchTimeoutMs;

  async ensureSession(sessionManager: SupplierSessionManager): Promise<SupplierSessionState> {
    const credentials = getConfiguredCredentials(sessionManager);

    if (!credentials) {
      return sessionManager.markUnauthorized("armtek", "ARMTEK_LOGIN/ARMTEK_PASSWORD or Armtek credentials are not configured");
    }

    if (!sessionManager.getArmtekCredentials()) {
      sessionManager.setArmtekCredentials(credentials);
    }

    return sessionManager.markAuthorized("armtek", "Armtek API credentials are available");
  }

  async validateSession(context: SupplierSearchContext, sessionManager: SupplierSessionManager): Promise<void> {
    const credentials = getConfiguredCredentials(sessionManager);
    if (!credentials) {
      throw new SupplierAuthError("Armtek credentials are missing");
    }
    const response = await requestArmtek<{ ARRAY?: ArmtekVkorgItem | ArmtekVkorgItem[] } | ArmtekVkorgItem[]>(
      "ws_user/getUserVkorgList",
      credentials,
      { method: "GET", signal: context.signal },
    );
    if (!armtekVkorgItems(response).some((item) => item.VKORG?.trim())) {
      throw new SupplierIntegrationError("Armtek did not return available VKORG values");
    }
  }

  async search(
    query: SearchQuery,
    searchContext: SupplierSearchContext,
    onResult: (result: NormalizedSearchResult) => void,
    sessionManager: SupplierSessionManager,
  ): Promise<void> {
    const credentials = getConfiguredCredentials(sessionManager);

    if (!credentials) {
      throw new SupplierAuthError("Armtek credentials are missing");
    }

    const resolved = await resolveArmtekConfig(credentials, searchContext.signal);
    const article = query.article.trim();
    const singleBrand = query.brands?.length === 1 ? query.brands[0].trim() : "";

    let searchResponse: { ARRAY?: ArmtekSearchItem | ArmtekSearchItem[] } | ArmtekSearchItem[];
    try {
      searchResponse = await runArmtekSearchRequest(() => requestArmtek("ws_search/search", credentials, {
        method: "POST",
        params: buildArmtekSearchParams(resolved, article, "1", singleBrand || undefined),
        signal: searchContext.signal,
      }), searchContext.signal);
    } catch (error) {
      throw await resolveArmtekSearchError(error, credentials, searchContext.signal, "Armtek search request failed", "armtek_search_request");
    }
    const normalizedTarget = normalizeArticle(article);
    const items = armtekSearchItems(searchResponse);
    const exactItems = items.filter((item) =>
      !isArmtekAnalog(item) && normalizeArticle(item.PIN ?? "") === normalizedTarget,
    );
    const requiresStoreNames = exactItems.some((item) => Boolean(item.KEYZAK) && !hasArmtekWarehouseName(item));
    let storeNames = new Map<string, string>();
    if (requiresStoreNames) {
      storeNames = await getOptionalArmtekStoreNames(
        () => getCachedArmtekStoreNames(credentials, resolved.vkorg, searchContext.signal),
        searchContext.signal,
      );
    }
    for (const item of exactItems) {
      const result = normalizeArmtekResult(item, storeNames);
      if (result) {
        onResult(result);
      }
    }
  }

  async searchAnalogs(
    query: AnalogSearchQuery,
    searchContext: SupplierSearchContext,
    onResult: (result: NormalizedSearchResult) => void,
    sessionManager: SupplierSessionManager,
  ): Promise<void> {
    const credentials = getConfiguredCredentials(sessionManager);
    if (!credentials) {
      throw new SupplierAuthError("Armtek credentials are missing");
    }

    const resolved = await resolveArmtekConfig(credentials, searchContext.signal);
    let analogResponse: { ARRAY?: ArmtekSearchItem | ArmtekSearchItem[] } | ArmtekSearchItem[];
    try {
      analogResponse = await runArmtekSearchRequest(() => requestArmtek("ws_search/search", credentials, {
        method: "POST",
        params: buildArmtekSearchParams(resolved, query.article.trim(), "2", query.brand.trim()),
        signal: searchContext.signal,
      }), searchContext.signal);
    } catch (error) {
      throw await resolveArmtekSearchError(error, credentials, searchContext.signal, "Armtek analog search request failed", "armtek_analog_search_request");
    }

    const analogItems = armtekSearchItems(analogResponse).filter(isArmtekAnalog);
    let storeNames = new Map<string, string>();
    if (analogItems.some((item) => Boolean(item.KEYZAK) && !hasArmtekWarehouseName(item))) {
      storeNames = await getOptionalArmtekStoreNames(
        () => getCachedArmtekStoreNames(credentials, resolved.vkorg, searchContext.signal),
        searchContext.signal,
      );
    }
    const emittedResults = new Set<string>();
    for (const item of analogItems) {
      const result = normalizeArmtekResult(item, storeNames, true);
      if (!result) {
        continue;
      }
      const resultKey = armtekResultKey(result);
      if (!emittedResults.has(resultKey)) {
        emittedResults.add(resultKey);
        onResult(result);
      }
    }
  }

  async searchBrands(
    query: BrandDiscoveryQuery,
    searchContext: SupplierSearchContext,
    onBrands: (brands: string[]) => void,
    sessionManager: SupplierSessionManager,
  ): Promise<void> {
    const credentials = getConfiguredCredentials(sessionManager);
    if (!credentials) {
      throw new SupplierAuthError("Armtek credentials are missing");
    }
    const resolved = await resolveArmtekConfig(credentials, searchContext.signal);
    const article = query.article.trim();
    let response: { ARRAY?: ArmtekSearchItem | ArmtekSearchItem[] } | ArmtekSearchItem[];
    try {
      response = await runArmtekSearchRequest(() => requestArmtek("ws_search/assortment_search", credentials, {
        method: "POST",
        params: new URLSearchParams({ VKORG: resolved.vkorg, PIN: article }),
        signal: searchContext.signal,
      }), searchContext.signal);
    } catch (error) {
      throw await resolveArmtekSearchError(error, credentials, searchContext.signal, "Armtek brand search request failed", "armtek_brand_search_request");
    }
    const target = normalizeArticle(article);
    onBrands([...new Set(armtekSearchItems(response)
      .filter((item) => normalizeArticle(item.PIN ?? "") === target)
      .map((item) => item.BRAND?.trim() ?? "")
      .filter(Boolean))]);
  }
}
