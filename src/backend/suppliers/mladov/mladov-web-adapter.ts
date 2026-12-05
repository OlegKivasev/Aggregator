import { mladovConfig, supplierMaxResponseBytes } from "../../config.ts";
import type { SupplierSessionManager } from "../../session/session-manager.ts";
import type { NormalizedSearchResult, SearchQuery, SupplierSearchContext, SupplierSessionState } from "../../types.ts";
import { SupplierAuthError, SupplierIntegrationError, SupplierTimeoutError } from "../errors.ts";
import type { SupplierAdapter } from "../supplier-adapter.ts";
import {
  checkMladovSessionHttp,
  createMladovContext,
  getMladovStorageStateGeneration,
  getMladovSharedBrowser,
  hasMladovStorageState,
  isMladovHtmlLoginForm,
  mergeMladovSetCookies,
  mladovBaseUrl,
  mladovHttpRequest,
  readMladovCookieHeader,
  reauthorizeMladovSession,
} from "./mladov-site-auth.ts";

interface MladovResultItem {
  article: string;
  brand: string;
  title: string;
  price: number;
  warehouse: string | null;
  quantityText: string | null;
  deliveryText: string | null;
}

export function isMladovSearchResultItem(
  item: Pick<MladovResultItem, "article" | "brand" | "title" | "price">,
): boolean {
  return Boolean(item.article && item.brand && item.title && Number.isFinite(item.price) && item.price > 0);
}

function normalizeArticle(value: string): string {
  return value.replace(/[^\p{L}\p{N}]/gu, "").toLocaleUpperCase("ru-RU");
}

export function encodeWindows1251(value: string): string {
  return Array.from(value, (character) => {
    const code = character.codePointAt(0) ?? 0;
    let byte: number | null = null;

    if (code < 0x80) {
      byte = code;
    } else if (code >= 0x0410 && code <= 0x044f) {
      byte = code - 0x0410 + 0xc0;
    } else if (code === 0x0401) {
      byte = 0xa8;
    } else if (code === 0x0451) {
      byte = 0xb8;
    }

    if (byte === null) {
      return encodeURIComponent(character);
    }

    const isUnescaped =
      (byte >= 0x30 && byte <= 0x39) ||
      (byte >= 0x41 && byte <= 0x5a) ||
      (byte >= 0x61 && byte <= 0x7a) ||
      [0x2d, 0x2e, 0x5f, 0x7e, 0x2a].includes(byte);
    return isUnescaped ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }).join("");
}

export function parseMladovQuantity(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.replace(/\s+/g, "").replace(",", ".");
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed <= Number.MAX_SAFE_INTEGER ? parsed : null;
}

export type MladovSearchStage =
  | "browser"
  | "browser-context"
  | "search-page"
  | "session-check"
  | "authorization"
  | "catalog-search"
  | "session-save";

const mladovSearchStageLabels: Record<MladovSearchStage, string> = {
  browser: "запуск браузера",
  "browser-context": "подготовка сессии",
  "search-page": "открытие страницы поиска",
  "session-check": "проверка авторизации",
  authorization: "авторизация",
  "catalog-search": "получение результатов",
  "session-save": "сохранение сессии",
};

export function createMladovSearchFailure(stage: MladovSearchStage, cause: unknown): SupplierIntegrationError {
  return new SupplierIntegrationError(`Mladov search failed during ${stage}`, {
    cause,
    publicMessage: `сбой на этапе «${mladovSearchStageLabels[stage]}»`,
    diagnosticCode: `mladov-${stage}`,
  });
}

export function isMladovRejectedSearchStatus(status: number): boolean {
  return status === 400 || status === 422;
}

function parseDeliveryDate(value: string | null): { date: string | null; approximate: boolean } {
  if (!value) {
    return { date: null, approximate: false };
  }

  const normalized = value.replace(/\s+/g, " ").trim();
  const days = normalized.match(/(\d+)\s*(?:дн|день|дня|дней)/i);
  const offset = days ? Number(days[1]) : null;

  if (offset === null) {
    return { date: null, approximate: false };
  }

  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return { date: date.toISOString(), approximate: true };
}

async function fetchMladovHtml(
  cookie: string,
  article: string,
  expectedStateGeneration: number,
  signal: AbortSignal,
): Promise<{ html: string; rejected: boolean }> {
  const response = await mladovHttpRequest(new URL("/ajaxshop3.php", mladovBaseUrl), {
    method: "POST",
    headers: {
      Accept: "text/html",
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: mladovBaseUrl,
    },
    cookie,
    body: `artikul=${encodeWindows1251(article)}`,
    signal,
    timeoutMs: mladovConfig.requestTimeoutMs,
    maxResponseBytes: supplierMaxResponseBytes,
    returnRawBody: true,
  });
  if (response.setCookie.length) {
    mergeMladovSetCookies(response.setCookie, expectedStateGeneration);
  }
  if (isMladovRejectedSearchStatus(response.status)) {
    return { html: "", rejected: true };
  }
  if (response.status < 200 || response.status >= 300) {
    throw new SupplierIntegrationError(`Поиск Механик Ладов вернул HTTP ${response.status}`, {
      publicMessage: `Механик Ладов вернул HTTP ${response.status}`,
    });
  }
  if (!response.contentType?.toLowerCase().includes("text/html")) {
    throw new SupplierIntegrationError("Поиск Механик Ладов вернул неожиданный тип ответа", {
      publicMessage: "Механик Ладов вернул неподдерживаемый ответ",
    });
  }
  if (!response.rawBody) {
    throw new SupplierIntegrationError("Поиск Механик Ладов вернул пустой ответ", {
      publicMessage: "Механик Ладов вернул пустой ответ",
    });
  }
  return {
    html: new TextDecoder("windows-1251").decode(response.rawBody),
    rejected: false,
  };
}

async function parseMladovResultsHtml(
  html: string,
  article: string,
  signal: AbortSignal,
): Promise<MladovResultItem[]> {
  if (!html || !/trtable2/i.test(html)) {
    return [];
  }

  let context: any | null = null;
  const closeOnAbort = () => context?.close().catch(() => undefined);
  signal.addEventListener("abort", closeOnAbort, { once: true });

  try {
    signal.throwIfAborted();
    const browser = await getMladovSharedBrowser(signal);
    context = await createMladovContext(browser, false, signal);
    const page = await context.newPage();
    await page.setContent(html);
    if ((await page.locator('input[name="username"], input[name="userpassword"]').count()) > 0) {
      throw new SupplierAuthError("Сессия Механик Ладов истекла");
    }
    const items = (await page.locator("div.trtable2").evaluateAll((rows: Element[]) =>
      rows.map((row) => {
        const text = (selector: string) => row.querySelector(selector)?.textContent?.replace(/\s+/g, " ").trim() || "";
        const detailCells = Array.from(row.querySelectorAll(".col-md-1.hidden-sm.hidden-xs"));
        const detail = (index: number) => detailCells[index]?.textContent?.replace(/\s+/g, " ").trim() || null;
        const articleCell = row.querySelector(".col-md-2.col-xs-4");
        const parsedArticle = Array.from(articleCell?.childNodes || [])
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent || "")
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        const priceMatch = text(".tableprice").match(/\d[\d\s]*(?:[,.]\d+)?/);
        const price = Number(priceMatch?.[0].replace(/\s+/g, "").replace(",", "."));

        return {
          article: parsedArticle,
          brand: text(".col-md-1.hidden-xs"),
          title: text('[itemprop="name"], .col-md-3.col-xs-8'),
          price,
          warehouse: detail(0),
          quantityText: detail(1),
          deliveryText: detail(2),
        };
      }),
    )) as MladovResultItem[];

    if (!items.length) {
      return [];
    }

    const target = normalizeArticle(article);
    const validItems = items.filter(isMladovSearchResultItem);
    if (!validItems.length) {
      return [];
    }
    return validItems.filter((item) => normalizeArticle(item.article) === target);
  } finally {
    signal.removeEventListener("abort", closeOnAbort);
    await context?.close().catch(() => undefined);
  }
}

export class MladovWebAdapter implements SupplierAdapter {
  readonly id = "mladov";
  readonly displayName = "Механик Ладов";
  readonly timeoutMs = mladovConfig.searchTimeoutMs;

  async ensureSession(sessionManager: SupplierSessionManager): Promise<SupplierSessionState> {
    if (hasMladovStorageState()) {
      return sessionManager.markChecked(this.id, "Сохраненная сессия Механик Ладов доступна");
    }
    if (!sessionManager.getMladovCredentials()) {
      return sessionManager.markUnauthorized(this.id, "Логин и пароль Механик Ладов не настроены");
    }
    return sessionManager.markChecked(this.id, "Учетные данные Механик Ладов доступны");
  }

  async validateSession(context: SupplierSearchContext, _sessionManager: SupplierSessionManager): Promise<void> {
    context.signal.throwIfAborted();
    const expectedGeneration = getMladovStorageStateGeneration();
    const cookie = readMladovCookieHeader();
    if (!cookie) {
      throw new SupplierAuthError("Сессия Механик Ладов истекла");
    }
    const check = await checkMladovSessionHttp(cookie, context.signal);
    if (check.authorized && check.setCookie.length) {
      mergeMladovSetCookies(check.setCookie, expectedGeneration);
    }
    if (!check.authorized) {
      throw new SupplierAuthError("Сессия Механик Ладов истекла");
    }
  }

  async search(
    query: SearchQuery,
    searchContext: SupplierSearchContext,
    onResult: (result: NormalizedSearchResult) => void,
    sessionManager: SupplierSessionManager,
  ): Promise<void> {
    const expectedStateGeneration = getMladovStorageStateGeneration();
    let stage: MladovSearchStage = "session-check";

    try {
      searchContext.signal.throwIfAborted();
      const credentials = sessionManager.getMladovCredentials();
      let cookie = readMladovCookieHeader();
      let reauthorizedInSearch = false;

      if (cookie) {
        const check = await checkMladovSessionHttp(cookie, searchContext.signal);
        if (check.authorized) {
          if (check.setCookie.length) {
            cookie = mergeMladovSetCookies(check.setCookie, expectedStateGeneration);
          }
        } else {
          cookie = "";
        }
      }

      if (!cookie) {
        stage = "authorization";
        if (!credentials) {
          throw new SupplierAuthError("Сессия Механик Ладов истекла, учетные данные отсутствуют");
        }
        cookie = await reauthorizeMladovSession(credentials, searchContext.signal);
        reauthorizedInSearch = true;
      }

      if (!cookie) {
        throw new SupplierAuthError("Сессия Механик Ладов не авторизована");
      }

      const article = query.article.trim();
      searchContext.signal.throwIfAborted();
      stage = "catalog-search";
      let response = await fetchMladovHtml(cookie, article, expectedStateGeneration, searchContext.signal);

      if (!response.rejected && isMladovHtmlLoginForm(response.html)) {
        if (reauthorizedInSearch || !credentials) {
          throw new SupplierAuthError("Сессия Механик Ладов истекла");
        }
        stage = "authorization";
        cookie = await reauthorizeMladovSession(credentials, searchContext.signal);
        stage = "catalog-search";
        response = await fetchMladovHtml(cookie, article, expectedStateGeneration, searchContext.signal);
        if (!response.rejected && isMladovHtmlLoginForm(response.html)) {
          throw new SupplierAuthError("Сессия Механик Ладов истекла");
        }
      }

      const items = response.rejected ? [] : await parseMladovResultsHtml(response.html, article, searchContext.signal);
      const link = new URL(`/shop.php?artikul=${encodeWindows1251(article)}`, mladovBaseUrl).toString();

      for (const item of items) {
        const delivery = parseDeliveryDate(item.deliveryText);
        onResult({
          supplier: this.id,
          brand: item.brand,
          article: item.article,
          title: item.title,
          price: item.price,
          quantity: parseMladovQuantity(item.quantityText),
          warehouse: item.warehouse,
          deliveryDate: delivery.date,
          deliveryDateApproximate: delivery.approximate,
          link,
        });
      }
    } catch (error) {
      if (
        searchContext.signal.aborted ||
        error instanceof SupplierAuthError ||
        error instanceof SupplierIntegrationError ||
        error instanceof SupplierTimeoutError
      ) {
        throw error;
      }
      throw createMladovSearchFailure(stage, error);
    }
  }
}
