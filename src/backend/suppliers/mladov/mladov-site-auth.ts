import { existsSync, rmSync } from "node:fs";
import { createBoundedAbortSignal } from "../../abort.ts";
import { getStateFilePath, mladovConfig, supplierAuthorizationTimeoutMs, supplierCredentialsEncryptionKey, supplierMaxResponseBytes } from "../../config.ts";
import { readProtectedJsonStateFile, writeProtectedJsonStateFileAtomic } from "../../session/encrypted-state-file.ts";
import type { MladovCredentials } from "../../types.ts";
import { SupplierAuthError, SupplierIntegrationError } from "../errors.ts";
import { siteHttpRequest, type SiteHttpResponse } from "../site-http.ts";

export interface MladovAuthCheckResult {
  authorized: boolean;
  details: string;
}

interface StoredPlaywrightCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "Strict" | "Lax" | "None";
}

interface StoredPlaywrightState {
  cookies: StoredPlaywrightCookie[];
  origins: unknown[];
}

export const mladovBaseUrl = mladovConfig.baseUrl;
export const mladovUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const storageStatePath = getStateFilePath("mladov-storage-state.json");
const navigationTimeoutMs = mladovConfig.navigationTimeoutMs;
const mladovHost = new URL(mladovBaseUrl).hostname.toLowerCase();
let sharedBrowserPromise: Promise<any> | null = null;
let storageStateGeneration = 0;
let activeRelogin: { generation: number; promise: Promise<string> } | null = null;
let mladovHttpImpl: typeof siteHttpRequest = siteHttpRequest;
let mladovReloginImpl: ((credentials: MladovCredentials, expectedGeneration: number, signal: AbortSignal) => Promise<string>) | null = null;

export function getMladovStorageStateGeneration(): number {
  return storageStateGeneration;
}

export function setMladovTestOverrides(overrides: {
  http?: typeof siteHttpRequest | null;
  relogin?: ((credentials: MladovCredentials, expectedGeneration: number, signal: AbortSignal) => Promise<string>) | null;
} | null): void {
  mladovHttpImpl = overrides?.http ?? siteHttpRequest;
  mladovReloginImpl = overrides?.relogin ?? null;
}

export function mladovHttpRequest(
  url: URL,
  options: Parameters<typeof siteHttpRequest>[1],
): Promise<SiteHttpResponse> {
  return mladovHttpImpl(url, {
    ...options,
    headers: {
      "User-Agent": mladovUserAgent,
      ...options.headers,
    },
  });
}

async function waitForResource<T>(
  resourcePromise: Promise<T>,
  signal?: AbortSignal,
  disposeLateResource?: (resource: T) => Promise<void>,
): Promise<T> {
  if (!signal) {
    return resourcePromise;
  }
  if (signal.aborted) {
    if (disposeLateResource) {
      resourcePromise.then(disposeLateResource).catch(() => undefined);
    }
    throw signal.reason;
  }

  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    resourcePromise.then(
      (resource) => {
        signal.removeEventListener("abort", abort);
        if (signal.aborted) {
          disposeLateResource?.(resource).catch(() => undefined);
          reject(signal.reason);
          return;
        }
        resolve(resource);
      },
      (error) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}

function findBrowserExecutable(): string | undefined {
  const candidates = [
    mladovConfig.browserPath,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ].filter((value): value is string => Boolean(value));
  return candidates.find((candidate) => existsSync(candidate));
}

async function createBrowser() {
  const { chromium } = await import("playwright");
  return chromium.launch({ headless: true, executablePath: findBrowserExecutable() });
}

export function hasMladovStorageState(): boolean {
  return existsSync(storageStatePath);
}

export function clearMladovStorageState(): void {
  storageStateGeneration += 1;
  activeRelogin = null;
  if (existsSync(storageStatePath)) {
    rmSync(storageStatePath, { force: true });
  }
}

const mladovStateAad = "autoservice-aggregator:mladov-storage-state:v1";

function loadMladovStorageState(): StoredPlaywrightState | null {
  if (!hasMladovStorageState()) {
    return null;
  }
  const parsed = readProtectedJsonStateFile<Partial<StoredPlaywrightState>>(
    storageStatePath,
    supplierCredentialsEncryptionKey,
    mladovStateAad,
  );
  if (!parsed) return null;
  return {
    cookies: Array.isArray(parsed.cookies) ? parsed.cookies : [],
    origins: Array.isArray(parsed.origins) ? parsed.origins : [],
  };
}

function cookieMatchesHost(cookieDomain: string | undefined): boolean {
  if (!cookieDomain) {
    return true;
  }
  const normalized = cookieDomain.replace(/^\./, "").toLowerCase();
  return mladovHost === normalized || mladovHost.endsWith(`.${normalized}`);
}

function isCookieActive(cookie: Partial<StoredPlaywrightCookie>): boolean {
  if (!cookie.name || !cookie.value) {
    return false;
  }
  if (typeof cookie.expires === "number" && cookie.expires > 0 && cookie.expires * 1000 <= Date.now()) {
    return false;
  }
  return cookieMatchesHost(cookie.domain);
}

export function readMladovCookieHeader(): string {
  const state = loadMladovStorageState();
  if (!state) {
    return "";
  }
  return state.cookies
    .filter(isCookieActive)
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

function parseSetCookieHeader(header: string): StoredPlaywrightCookie | null {
  const parts = header.split(";").map((part) => part.trim()).filter(Boolean);
  if (!parts.length) {
    return null;
  }
  const eqIndex = parts[0].indexOf("=");
  if (eqIndex <= 0) {
    return null;
  }
  const name = parts[0].slice(0, eqIndex).trim();
  const value = parts[0].slice(eqIndex + 1).trim();
  if (!name) {
    return null;
  }

  let domain = mladovHost;
  let path = "/";
  let expires = -1;
  let httpOnly = false;
  let secure = false;
  let sameSite: "Strict" | "Lax" | "None" = "Lax";

  for (const attr of parts.slice(1)) {
    const attrEq = attr.indexOf("=");
    const attrName = (attrEq === -1 ? attr : attr.slice(0, attrEq)).trim().toLowerCase();
    const attrValue = attrEq === -1 ? "" : attr.slice(attrEq + 1).trim();
    if (attrName === "domain" && attrValue) {
      domain = attrValue;
    } else if (attrName === "path" && attrValue) {
      path = attrValue;
    } else if (attrName === "max-age") {
      const seconds = Number(attrValue);
      if (Number.isFinite(seconds)) {
        expires = seconds <= 0 ? 1 : Math.floor(Date.now() / 1000 + seconds);
      }
    } else if (attrName === "expires") {
      const timestamp = Date.parse(attrValue);
      if (Number.isFinite(timestamp)) {
        expires = Math.floor(timestamp / 1000);
      }
    } else if (attrName === "httponly") {
      httpOnly = true;
    } else if (attrName === "secure") {
      secure = true;
    } else if (attrName === "samesite") {
      const normalized = attrValue.toLowerCase();
      if (normalized === "strict") sameSite = "Strict";
      else if (normalized === "none") sameSite = "None";
      else sameSite = "Lax";
    }
  }

  return { name, value, domain, path, expires, httpOnly, secure, sameSite };
}

export function mergeMladovSetCookies(setCookieHeaders: string[], expectedGeneration: number): string {
  if (!setCookieHeaders.length) {
    return readMladovCookieHeader();
  }
  const parsedUpdates = setCookieHeaders
    .map(parseSetCookieHeader)
    .filter((cookie): cookie is StoredPlaywrightCookie => cookie !== null);
  if (!parsedUpdates.length) {
    return readMladovCookieHeader();
  }

  const current = loadMladovStorageState() ?? { cookies: [], origins: [] };
  const byKey = new Map<string, StoredPlaywrightCookie>();
  for (const cookie of current.cookies) {
    if (cookie.name) {
      byKey.set(`${cookie.name}\0${cookie.path || "/"}`, cookie);
    }
  }

  let changed = false;
  for (const update of parsedUpdates) {
    const key = `${update.name}\0${update.path}`;
    const existing = byKey.get(key);
    const expired = !update.value || (update.expires > 0 && update.expires * 1000 <= Date.now());
    if (expired) {
      if (existing) {
        byKey.delete(key);
        changed = true;
      }
    } else if (!existing || existing.value !== update.value || existing.expires !== update.expires) {
      byKey.set(key, update);
      changed = true;
    }
  }

  const nextCookies = [...byKey.values()];
  if (changed && storageStateGeneration === expectedGeneration) {
    writeProtectedJsonStateFileAtomic(
      storageStatePath,
      { cookies: nextCookies, origins: current.origins },
      supplierCredentialsEncryptionKey,
      mladovStateAad,
      () => storageStateGeneration === expectedGeneration,
    );
  }
  return nextCookies
    .filter(isCookieActive)
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

export function isMladovHtmlLoginForm(html: string): boolean {
  return /<input\b[^>]*name=["'](?:username|userpassword)["']/i.test(html);
}

export function isMladovHtmlAuthorized(html: string): boolean {
  return /(?:<a\b[^>]*href=["'][^"']*(?:logout|exit)[^"']*["']|<form\b[^>]*action=["'][^"']*logout[^"']*["'])/i.test(html);
}

export async function checkMladovSessionHttp(
  cookie: string,
  signal: AbortSignal,
): Promise<{ authorized: boolean; setCookie: string[] }> {
  if (!cookie) {
    return { authorized: false, setCookie: [] };
  }
  const response = await mladovHttpRequest(new URL("/account.php", mladovBaseUrl), {
    method: "GET",
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      Referer: mladovBaseUrl,
    },
    cookie,
    signal,
    timeoutMs: mladovConfig.navigationTimeoutMs,
    maxResponseBytes: supplierMaxResponseBytes,
    returnRawBody: true,
  });

  if (response.status >= 500 || response.status === 429) {
    throw new SupplierIntegrationError(`Механик Ладов вернул HTTP ${response.status} при проверке сессии`, {
      publicMessage: `Механик Ладов временно недоступен (HTTP ${response.status})`,
      diagnosticCode: "mladov-session-check",
    });
  }
  if (response.status >= 300 && response.status < 400) {
    return { authorized: false, setCookie: response.setCookie };
  }
  if (response.status < 200 || response.status >= 300 || !response.rawBody) {
    throw new SupplierIntegrationError(`Механик Ладов вернул HTTP ${response.status} при проверке сессии`, {
      publicMessage: `Механик Ладов вернул HTTP ${response.status}`,
      diagnosticCode: "mladov-session-check",
    });
  }

  const html = new TextDecoder("windows-1251").decode(response.rawBody);
  const hasLoginForm = isMladovHtmlLoginForm(html);
  const hasAuthorizedMarker = isMladovHtmlAuthorized(html);
  if (!hasLoginForm && hasAuthorizedMarker) {
    return { authorized: true, setCookie: response.setCookie };
  }
  if (hasLoginForm) {
    return { authorized: false, setCookie: response.setCookie };
  }
  throw new SupplierIntegrationError("Механик Ладов вернул неожиданный ответ при проверке сессии", {
    publicMessage: "Механик Ладов временно недоступен",
    diagnosticCode: "mladov-session-check",
  });
}

export async function getMladovSharedBrowser(signal?: AbortSignal): Promise<any> {
  if (!sharedBrowserPromise) {
    sharedBrowserPromise = createBrowser().then(
      (browser) => {
        browser.once("disconnected", () => {
          sharedBrowserPromise = null;
        });
        return browser;
      },
      (error) => {
        sharedBrowserPromise = null;
        throw error;
      },
    );
  }

  return waitForResource(sharedBrowserPromise, signal);
}

export async function closeMladovBrowser(): Promise<void> {
  const browserPromise = sharedBrowserPromise;
  sharedBrowserPromise = null;

  if (browserPromise) {
    const browser = await browserPromise;
    await browser.close();
  }
}

export async function createMladovContext(browser: any, useStoredState = true, signal?: AbortSignal): Promise<any> {
  const contextOptions: Record<string, unknown> = {
    userAgent: mladovUserAgent,
    locale: "ru-RU",
  };
  if (useStoredState && hasMladovStorageState()) {
    const stored = loadMladovStorageState();
    if (stored) {
      contextOptions.storageState = stored;
    }
  }
  const contextPromise: Promise<any> = browser.newContext(contextOptions);
  return waitForResource(contextPromise, signal, (context) => context.close());
}

export async function saveMladovStorageState(
  context: any,
  expectedGeneration: number,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const state = await context.storageState();
  signal?.throwIfAborted();
  writeProtectedJsonStateFileAtomic(
    storageStatePath,
    state,
    supplierCredentialsEncryptionKey,
    mladovStateAad,
    () => storageStateGeneration === expectedGeneration && !signal?.aborted,
  );
}

export async function isMladovAuthenticated(page: any, signal?: AbortSignal): Promise<boolean> {
  signal?.throwIfAborted();
  const response = await page.goto(new URL("/account.php", mladovBaseUrl).toString(), {
    waitUntil: "domcontentloaded",
    timeout: navigationTimeoutMs,
  });
  signal?.throwIfAborted();
  const status = response?.status() ?? 0;
  if (status >= 500 || status === 429) {
    throw new SupplierIntegrationError(`Механик Ладов вернул HTTP ${status}`, {
      publicMessage: `Механик Ладов временно недоступен (HTTP ${status})`,
      diagnosticCode: "mladov-session-check",
    });
  }
  const hasLoginForm = (await page.locator('input[name="username"], input[name="userpassword"]').count()) > 0;
  const hasAuthorizedMarker = (await page.locator('a[href*="logout"], a[href*="exit"], form[action*="logout"]').count()) > 0;
  const pathname = new URL(page.url()).pathname;
  if (pathname === "/account.php" && !hasLoginForm && hasAuthorizedMarker) {
    return true;
  }
  if (hasLoginForm || pathname !== "/account.php") {
    return false;
  }
  throw new SupplierIntegrationError("Механик Ладов вернул неожиданный ответ при проверке авторизации", {
    publicMessage: "Механик Ладов временно недоступен",
    diagnosticCode: "mladov-session-check",
  });
}

export async function performMladovLogin(
  page: any,
  credentials: MladovCredentials,
  signal?: AbortSignal,
): Promise<MladovAuthCheckResult> {
  signal?.throwIfAborted();
  const homeResponse = await page.goto(mladovBaseUrl, { waitUntil: "domcontentloaded", timeout: navigationTimeoutMs });
  const homeStatus = homeResponse?.status() ?? 0;
  if (homeStatus >= 500 || homeStatus === 429) {
    throw new SupplierIntegrationError(`Механик Ладов вернул HTTP ${homeStatus}`, {
      publicMessage: `Механик Ладов временно недоступен (HTTP ${homeStatus})`,
      diagnosticCode: "mladov-authorization",
    });
  }
  const loginForm = page.locator('form:has(input[name="username"]):has(input[name="userpassword"])');
  if ((await loginForm.count()) === 0) {
    if ((await page.locator('a[href*="logout"], a[href*="exit"], form[action*="logout"]').count()) > 0) {
      const authorized = await isMladovAuthenticated(page, signal);
      if (authorized) {
        return { authorized: true, details: "Авторизация Механик Ладов успешно проверена" };
      }
    }
    throw new SupplierIntegrationError("Форма входа Механик Ладов не найдена на странице", {
      publicMessage: "Механик Ладов временно недоступен",
      diagnosticCode: "mladov-authorization",
    });
  }

  await loginForm.locator('input[name="username"]').fill(credentials.login);
  await loginForm.locator('input[name="userpassword"]').fill(credentials.password);

  const [navResponse] = await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: navigationTimeoutMs }),
    loginForm.locator('input[type="submit"][name="submit"]').click(),
  ]);
  const navStatus = navResponse?.status() ?? 0;
  if (navStatus >= 500 || navStatus === 429) {
    throw new SupplierIntegrationError(`Механик Ладов вернул HTTP ${navStatus} при входе`, {
      publicMessage: `Механик Ладов временно недоступен (HTTP ${navStatus})`,
      diagnosticCode: "mladov-authorization",
    });
  }

  signal?.throwIfAborted();
  const authorized = await isMladovAuthenticated(page, signal);
  return {
    authorized,
    details: authorized ? "Авторизация Механик Ладов успешно проверена" : "Механик Ладов отклонил логин или пароль",
  };
}

async function loginAndPersistMladovSession(
  credentials: MladovCredentials,
  expectedGeneration: number,
  signal: AbortSignal,
): Promise<string> {
  if (mladovReloginImpl) {
    return mladovReloginImpl(credentials, expectedGeneration, signal);
  }
  const browser = await getMladovSharedBrowser(signal);
  const context = await createMladovContext(browser, false, signal);
  const closeOnAbort = () => context.close().catch(() => undefined);
  signal.addEventListener("abort", closeOnAbort, { once: true });
  try {
    signal.throwIfAborted();
    const page = await context.newPage();
    const result = await performMladovLogin(page, credentials, signal);
    if (!result.authorized) {
      throw new SupplierAuthError(result.details);
    }
    signal.throwIfAborted();
    await saveMladovStorageState(context, expectedGeneration, signal);
    return readMladovCookieHeader();
  } catch (error) {
    if (signal.aborted) {
      throw signal.reason;
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", closeOnAbort);
    await context.close().catch(() => undefined);
  }
}

export async function reauthorizeMladovSession(
  credentials: MladovCredentials,
  signal?: AbortSignal,
): Promise<string> {
  const expectedGeneration = storageStateGeneration;
  if (activeRelogin && activeRelogin.generation === expectedGeneration) {
    return waitForResource(activeRelogin.promise, signal);
  }

  const recovery = createBoundedAbortSignal(
    new AbortController().signal,
    supplierAuthorizationTimeoutMs,
    "Mladov reauthorization timed out",
  );
  const promise = loginAndPersistMladovSession(credentials, expectedGeneration, recovery.signal)
    .finally(() => {
      recovery.dispose();
    });

  const entry = { generation: expectedGeneration, promise };
  activeRelogin = entry;
  promise.catch(() => undefined).finally(() => {
    if (activeRelogin === entry) {
      activeRelogin = null;
    }
  });

  return waitForResource(promise, signal);
}

export async function verifyMladovCredentials(
  credentials: MladovCredentials,
  signal?: AbortSignal,
): Promise<MladovAuthCheckResult> {
  storageStateGeneration += 1;
  activeRelogin = null;
  const expectedGeneration = storageStateGeneration;
  const browser = await getMladovSharedBrowser(signal);
  const context = await createMladovContext(browser, false, signal);
  const closeOnAbort = () => context.close().catch(() => undefined);
  signal?.addEventListener("abort", closeOnAbort, { once: true });

  try {
    signal?.throwIfAborted();
    const page = await context.newPage();
    const result = await performMladovLogin(page, credentials, signal);
    if (result.authorized) {
      signal?.throwIfAborted();
      await saveMladovStorageState(context, expectedGeneration, signal);
    }
    return result;
  } catch (error) {
    if (signal?.aborted) {
      throw signal.reason;
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", closeOnAbort);
    await context.close().catch(() => undefined);
  }
}
