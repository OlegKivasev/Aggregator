import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthenticatedUser } from "../auth/user-auth-service.ts";
import { NomenclatureError, objectFields, parseBarcode, parseLookupResult, parseUuid } from "../nomenclature/contract.ts";
import { parseStockResult, parseStockQuery } from "../nomenclature/stock-contract.ts";
import { parseIncomingRequest, type IncomingDetails, type IncomingRequest } from "../nomenclature/incoming-contract.ts";
import { decodeStockCursor, parseStockSort } from "../nomenclature/stock-sort.ts";
import { inventoryParameters, parseStockOptions, stockOptionsKey } from "../nomenclature/stock-options.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import { parseProductCardRequest, parseProductCardResult, type ProductCardRequest, type ProductCardResult } from "../nomenclature/product-card-contract.ts";
import { parsePricingStockItems } from "../nomenclature/pricing-stock-contract.ts";
import {
  parseAddReplacementInput,
  parseLinkReplacementsInput,
  parseRemoveReplacementIds,
  parseReplacementSearchRequest,
  parseStockAnalogsInput,
} from "../nomenclature/replacements-contract.ts";
import {
  parseAssignLabelBarcodesInput,
  parseBrandSearchRequest,
  parseBulkEditProductsInput,
  parseBulkOemApplyInput,
  parseBulkOemPreviewInput,
  parseBulkRenameProductsInput,
  parseBulkOilSpecsApplyInput,
  parseBulkOilSpecsPreviewInput,
  parseCheckSplitBarcodeRequest,
  parseCreateBrandInput,
  parseCreateProductInput,
  parseDeleteSearchSynonymInput,
  parseLabelPrintGoodsInput,
  parseLookupByPartRequest,
  parseMergeContextInput,
  parseMergeProductsInput,
  parseReceiptProductInput,
  parseSaveCategoryRulesInput,
  parseSaveSearchSynonymInput,
  parseSyncSearchSynonymsInput,
  parseServiceExpenseProductInput,
  parseSetPurchasePriceInput,
  parseSplitProductInput,
  parseUpdateBrandInput,
  parseUpdateProductInput,
  parseWriteOffProductInput,
} from "../nomenclature/product-edit-contract.ts";
import { parseAddProductToSupplierOrderInput, parseSupplierOrdersRequest, supplierListCursor } from "../purchasing/supplier-orders-contract.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { securityHeaders, serveJson, writeSseEvent } from "./responses.ts";

export async function serveIncoming(response: ServerResponse, service: NomenclatureService, incomingDetails: IncomingRequest,
  project?: (details: IncomingDetails) => IncomingDetails) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  response.once("close", abort);
  try {
    const page = await service.loadStock(null, controller.signal, "", undefined, { availability: "all", priceType: null, incomingDetails });
    if (!response.destroyed) serveJson(response, 200, page.incomingDetails && project ? project(page.incomingDetails) : page.incomingDetails);
  } finally { response.removeListener("close", abort); }
}

export async function serveProductCard(response: ServerResponse, service: NomenclatureService, productCard: ProductCardRequest,
  project?: (result: ProductCardResult) => ProductCardResult) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  response.once("close", abort);
  const started = performance.now();
  const write = (kind: string, data: unknown) => {
    if (!response.headersSent) {
      response.setHeader("Server-Timing", `product-card;dur=${(performance.now() - started).toFixed(1)};desc="${productCard.view}"`);
      response.writeHead(200, { ...securityHeaders, "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
    }
    writeSseEvent(response, { kind, data });
  };
  try {
    const version = service.stockVersion() ?? 0;
    if (productCard.view === "card" && version >= 12) {
      productCard = { ...productCard, view: "preview" };
    }
    const progressive = productCard.view === "progressive";
    const page = await service.loadStock(null, controller.signal, "", undefined, { availability: "all", priceType: null, productCard },
      progressive ? (partial) => {
        const result = project ? project(partial) : partial;
        if (!response.destroyed) write("details", result.data);
      } : undefined);
    if (response.destroyed) return;
    const result = page.productCard && (project ? project(page.productCard) : page.productCard);
    if (!result?.data) throw new NomenclatureError(404, "product_not_found", "Данные товара недоступны в 1С.");
    if (progressive) {
      write("recommendation", result.data);
      response.end();
    } else {
      response.setHeader("Server-Timing", `product-card;dur=${(performance.now() - started).toFixed(1)};desc="${productCard.view}"`);
      serveJson(response, 200, result.view === "preview" && version >= 13 ? { ...result.data, progressiveDetails: true } : result.data);
    }
  } catch (error) {
    if (!response.headersSent) throw error;
    if (!response.destroyed) {
      write("error", "Не удалось завершить расчёт закупки.");
      response.end();
    }
  } finally { response.removeListener("close", abort); }
}

export async function serveNomenclature(request: IncomingMessage, response: ServerResponse, url: URL,
  service: NomenclatureService, user: AuthenticatedUser | null, reportError: () => void,
  readCurrentUser?: () => AuthenticatedUser | null): Promise<boolean> {
  const integration = url.pathname.startsWith("/api/integration/1c/nomenclature/");
  const pricing = url.pathname === "/api/search/local-stock";
  if (!pricing && !integration && !url.pathname.startsWith("/api/nomenclature/")) return false;
  response.setHeader("Cache-Control", "no-store");
  const owner = user?.id ?? "development";
  const admin = user?.isAdmin ?? true; // With enabled auth the composition root already rejected anonymous API requests.
  const jsonBody = async (limit = 16 * 1024) => {
    if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      throw new NomenclatureError(415, "content_type", "Требуется Content-Type: application/json.");
    }
    return readJsonBody(request, limit);
  };
  const onlyMethod = (...methods: string[]) => {
    if (!methods.includes(request.method ?? "")) throw new NomenclatureError(405, "method", "Метод не поддерживается.");
  };
  try {
    if (pricing) {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      const items = parsePricingStockItems(await jsonBody(64 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const page = await service.loadStock(null, controller.signal, "", undefined, {
          availability: "all", priceType: null, pricingStock: items,
        });
        if (response.destroyed) return true;
        if (readCurrentUser) {
          const current = readCurrentUser();
          if (!current || current.id !== owner || !current.isAdmin && !current.permissions.includes("markup")) {
            throw new NomenclatureError(403, "forbidden", "Нет доступа к проценке.");
          }
        }
        response.setHeader("Server-Timing", `pricing-stock;dur=${(performance.now() - started).toFixed(1)}`);
        serveJson(response, 200, { available: page.pricingStock?.map(({ index, kind, quantity }) => ({ ...items[index], kind, ...(quantity !== undefined ? { quantity } : {}) })) ?? [] });
      } finally { response.removeListener("close", abort); }
      return true;
    }
    if (integration) {
      const match = /^\/api\/integration\/1c\/nomenclature\/(requests|results|stock-results|stock-progress|status)$/.exec(url.pathname);
      if (!match) throw new NomenclatureError(404, "not_found", "Маршрут не найден.");
      const token = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.authorization ?? "")?.[1];
      service.authenticate(token);
      if (match[1] === "status") {
        onlyMethod("GET");
        if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
        // Checking a key must not make a stopped worker appear online.
        const state = service.state();
        const stockVersion = service.stockVersion();
        serveJson(response, 200, { ready: true, workerOnline: state.online, lastSeenAt: state.lastSeenAt,
          stockVersion, stockReady: state.online && stockVersion !== null && stockVersion >= 7 });
      } else if (match[1] === "stock-progress") {
        onlyMethod("POST");
        if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
        const payload = objectFields(await jsonBody(3 * 1024 * 1024), ["requestId", "leaseId", "productCard"]);
        const result = parseProductCardResult(payload.productCard);
        if (result.view !== "details") throw new NomenclatureError(400, "invalid_product_card", "Некорректный промежуточный ответ карточки.");
        const requestId = parseUuid(payload.requestId);
        service.publishProductProgress(token, requestId, parseUuid(payload.leaseId), result);
        serveJson(response, 200, { accepted: true, requestId });
      } else if (match[1] === "results" || match[1] === "stock-results") {
        onlyMethod("POST");
        const nextStock = match[1] === "stock-results" ? url.searchParams.get("nextStock") : null;
        if (match[1] === "results" && url.search
          || match[1] === "stock-results" && ([...url.searchParams.keys()].some((key) => key !== "nextStock")
            || url.searchParams.getAll("nextStock").length > 1
            || nextStock !== null && !/^(?:[1-9]|[1-4][0-9]|5[0-5])$/.test(nextStock))) {
          throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
        }
        const result = match[1] === "stock-results" ? parseStockResult(await jsonBody(16 * 1024 * 1024), true) : parseLookupResult(await jsonBody(64 * 1024));
        if ("hasMore" in result) service.completeStock(token, result); else service.complete(token, result);
        const nextRequest = nextStock !== null ? service.claimForWorker(token, Number(nextStock)) : null;
        serveJson(response, 200, { accepted: true, requestId: result.requestId, ...(nextRequest ? { nextRequest } : {}) });
      } else {
        onlyMethod("GET");
        const wait = url.searchParams.get("waitSeconds") ?? "20";
        const stock = url.searchParams.get("stock");
        if ([...url.searchParams.keys()].some((key) => !["waitSeconds", "stock"].includes(key)) || url.searchParams.getAll("waitSeconds").length > 1
          || url.searchParams.getAll("stock").length > 1 || stock !== null && !/^(?:[1-9]|[1-4][0-9]|5[0-5])$/.test(stock)
          || !/^(?:\d|1\d|20)$/.test(wait)) throw new NomenclatureError(400, "wait", "Ожидание должно быть от 0 до 20 секунд.");
        const release = service.beginPoll();
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        try {
          const deadline = Date.now() + Number(wait) * 1000;
          while (!controller.signal.aborted) {
            const job = service.claimForWorker(token, Number(stock ?? "0"));
            if (job || Date.now() >= deadline) { serveJson(response, 200, { request: job }); break; }
            await service.wait(controller.signal, deadline - Date.now());
          }
        } finally { response.removeListener("close", abort); release(); }
      }
      return true;
    }

    const ensureNomenclatureAccess = () => {
      if (!readCurrentUser) return;
      const current = readCurrentUser();
      if (!current || current.id !== owner || !current.isAdmin && !current.permissions.includes("nomenclature")) {
        throw new NomenclatureError(403, "forbidden", "Доступ к номенклатуре изменился.");
      }
    };
    const ensureAdminNomenclatureAccess = () => {
      if (readCurrentUser) {
        const current = readCurrentUser();
        if (!current || current.id !== owner || !current.isAdmin) {
          throw new NomenclatureError(403, "forbidden", "Эта складская операция доступна только администратору.");
        }
        return;
      }
      if (!admin) {
        throw new NomenclatureError(403, "forbidden", "Эта складская операция доступна только администратору.");
      }
    };

    if (url.pathname === "/api/nomenclature/replacements/search") {
      onlyMethod("GET");
      const search = parseReplacementSearchRequest(url.searchParams);
      ensureNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadReplacements(search, controller.signal);
        if (response.destroyed) return true;
        ensureNomenclatureAccess();
        if (result.action !== "search") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует поиску взаимозаменяемых товаров.");
        response.setHeader("Server-Timing", `replacements;dur=${(performance.now() - started).toFixed(1)};desc="search"`);
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/search-synonyms") {
      if (request.method === "POST") {
        if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
        ensureAdminNomenclatureAccess();
        const input = parseSaveSearchSynonymInput(await jsonBody(64 * 1024));
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        const started = performance.now();
        try {
          const result = await service.loadProductEdit({
            action: "saveSearchSynonym",
            ...(input.id === undefined ? {} : { id: input.id }),
            name: input.name,
            synonyms: input.synonyms,
            actionId: randomUUID(),
          }, controller.signal);
          if (response.destroyed) return true;
          ensureAdminNomenclatureAccess();
          if (result.action !== "saveSearchSynonym") {
            throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует сохранению группы синонимов.");
          }
          response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="save-search-synonym"`);
          if (!result.ok || !result.item) {
            serveJson(response, 400, { code: "search_synonym_save_failed", message: result.error || "Не удалось сохранить группу синонимов в 1С." });
          } else {
            serveJson(response, 200, { ok: true, item: result.item });
          }
        } finally { response.removeListener("close", abort); }
        return true;
      }
      onlyMethod("GET", "POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "searchSynonyms" }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "searchSynonyms") {
          throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению синонимов для поиска.");
        }
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="search-synonyms"`);
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/search-synonyms/sync") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseSyncSearchSynonymsInput(await jsonBody(512 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "syncSearchSynonyms",
          upsert: input.upsert,
          deleteIds: input.deleteIds,
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "syncSearchSynonyms") {
          throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует синхронизации синонимов.");
        }
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="sync-search-synonyms"`);
        if (!result.ok || !Array.isArray(result.items)) {
          serveJson(response, 400, { code: "search_synonyms_sync_failed", message: result.error || "Не удалось синхронизировать синонимы в 1С." });
        } else {
          serveJson(response, 200, {
            ok: true,
            created: result.created ?? 0,
            updated: result.updated ?? 0,
            deleted: result.deleted ?? 0,
            items: result.items,
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const searchSynonymRoute = /^\/api\/nomenclature\/search-synonyms\/([^/]+)$/.exec(url.pathname);
    if (searchSynonymRoute) {
      onlyMethod("DELETE");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseDeleteSearchSynonymInput(searchSynonymRoute[1]);
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "deleteSearchSynonym",
          id: input.id,
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "deleteSearchSynonym") {
          throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует удалению группы синонимов.");
        }
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="delete-search-synonym"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "search_synonym_delete_failed", message: result.error || "Не удалось удалить группу синонимов в 1С." });
        } else {
          serveJson(response, 200, { ok: true, id: result.id ?? input.id });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/category-rules") {
      if (request.method === "PUT") {
        if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
        ensureAdminNomenclatureAccess();
        const input = parseSaveCategoryRulesInput(await jsonBody(512 * 1024));
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        const started = performance.now();
        try {
          const result = await service.loadProductEdit({
            action: "saveCategoryRules",
            rules: input.rules,
            actionId: randomUUID(),
          }, controller.signal);
          if (response.destroyed) return true;
          ensureAdminNomenclatureAccess();
          if (result.action !== "saveCategoryRules") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует сохранению правил категорий.");
          if (!result.ok) throw new NomenclatureError(409, "category_rules_save_failed", result.error || "Не удалось сохранить правила категорий в 1С.");
          response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="save-category-rules"`);
          serveJson(response, 200, { ok: true, rules: result.rules ?? [] });
        } finally { response.removeListener("close", abort); }
        return true;
      }
      onlyMethod("GET", "PUT");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "categoryRules" }, controller.signal);
        if (response.destroyed) return true;
        ensureNomenclatureAccess();
        if (result.action !== "categoryRules") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению правил категорий.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="category-rules"`);
        serveJson(response, 200, { rules: result.rules });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/category-rules/reset") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "resetCategoryRules", actionId: randomUUID() }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "resetCategoryRules") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует заполнению заготовок правил категорий.");
        if (!result.ok) throw new NomenclatureError(409, "category_rules_reset_failed", result.error || "Не удалось заполнить заготовки правил категорий в 1С.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="reset-category-rules"`);
        serveJson(response, 200, { ok: true, rules: result.rules ?? [], missingCount: result.missingCount ?? 0 });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/replacements/stock-analogs") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      const input = parseStockAnalogsInput(await jsonBody(64 * 1024));
      ensureNomenclatureAccess();
      if (readCurrentUser) {
        const current = readCurrentUser();
        if (!current || current.id !== owner || (!current.isAdmin && !current.permissions.includes("markup"))) {
          throw new NomenclatureError(403, "forbidden", "Нет доступа к проценке.");
        }
      }
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadReplacements({
          action: "stockMatches",
          ...(input.sourceProductId ? { sourceProductId: input.sourceProductId } : {}),
          items: input.items,
        }, controller.signal);
        if (response.destroyed) return true;
        ensureNomenclatureAccess();
        if (result.action !== "stockMatches") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует проверке аналогов на складе.");
        response.setHeader("Server-Timing", `stock-analogs;dur=${(performance.now() - started).toFixed(1)}`);
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/replacements/link") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      const input = parseLinkReplacementsInput(await jsonBody());
      ensureNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadReplacements({
          action: "link",
          productIds: input.productIds,
          chain: input.chain,
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureNomenclatureAccess();
        if (result.action !== "link") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует объединению взаимозаменяемых товаров.");
        response.setHeader("Server-Timing", `replacements;dur=${(performance.now() - started).toFixed(1)};desc="link"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "replacements_failed", message: result.error || "Не удалось связать взаимозаменяемые товары." });
        } else {
          serveJson(response, 200, { ok: true, linkedCount: result.linkedCount });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productReplacementsRoute = /^\/api\/nomenclature\/products\/([^/]+)\/replacements(?:\/([^/]+))?$/.exec(url.pathname);
    if (productReplacementsRoute) {
      const [, productIdParam, targetIdParam] = productReplacementsRoute;
      if (targetIdParam === undefined) {
        if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
        onlyMethod("POST");
        const input = parseAddReplacementInput(productIdParam, await jsonBody());
        ensureNomenclatureAccess();
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        const started = performance.now();
        try {
          const result = await service.loadReplacements({
            action: "add",
            productId: input.productId,
            ...("barcode" in input ? { barcode: input.barcode } : { targetId: input.targetId }),
            chain: input.chain,
            actionId: randomUUID(),
          }, controller.signal);
          if (response.destroyed) return true;
          ensureNomenclatureAccess();
          if (result.action !== "add") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует добавлению взаимозаменяемого товара.");
          response.setHeader("Server-Timing", `replacements;dur=${(performance.now() - started).toFixed(1)};desc="add"`);
          if (!result.ok) {
            if (result.candidates?.length) {
              serveJson(response, 409, {
                code: "replacements_ambiguous",
                message: result.error || "По штрихкоду найдено несколько товаров. Выберите нужный.",
                candidates: result.candidates,
              });
            } else {
              serveJson(response, 400, { code: "replacements_failed", message: result.error || "Не удалось добавить взаимозаменяемый товар." });
            }
          } else {
            serveJson(response, 200, {
              productId: result.productId,
              ...(result.addedProduct === undefined ? {} : { addedProduct: result.addedProduct }),
              ...(result.linkedCount === undefined ? {} : { linkedCount: result.linkedCount }),
              replacements: result.replacements,
              stock: result.stock,
              stockDetails: result.stockDetails,
            });
          }
        } finally { response.removeListener("close", abort); }
        return true;
      }
      onlyMethod("DELETE");
      const scopeParam = url.searchParams.get("scope");
      if ([...url.searchParams.keys()].some((key) => key !== "scope")
        || url.searchParams.getAll("scope").length > 1
        || (scopeParam !== null && scopeParam !== "one" && scopeParam !== "all")) {
        throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      }
      const removeFromAll = scopeParam === "all";
      const ids = parseRemoveReplacementIds(productIdParam, targetIdParam);
      ensureNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadReplacements({
          action: "remove",
          productId: ids.productId,
          targetId: ids.targetId,
          ...(removeFromAll ? { removeFromAll: true } : {}),
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureNomenclatureAccess();
        if (result.action !== "remove") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует удалению взаимозаменяемого товара.");
        response.setHeader("Server-Timing", `replacements;dur=${(performance.now() - started).toFixed(1)};desc="remove"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "replacements_failed", message: result.error || "Не удалось удалить взаимозаменяемый товар." });
        } else {
          serveJson(response, 200, {
            productId: result.productId,
            ...(result.removedFromAll === undefined ? {} : { removedFromAll: result.removedFromAll }),
            ...(result.removedCount === undefined ? {} : { removedCount: result.removedCount }),
            replacements: result.replacements,
            stock: result.stock,
            stockDetails: result.stockDetails,
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const brandRoute = /^\/api\/nomenclature\/brands\/([^/]+)$/.exec(url.pathname);
    if (brandRoute) {
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      if (request.method === "PATCH") {
        const input = parseUpdateBrandInput(brandRoute[1], await jsonBody());
        ensureNomenclatureAccess();
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        const started = performance.now();
        try {
          const result = await service.loadProductEdit({
            action: "updateBrand",
            brandId: input.brandId,
            name: input.name,
            synonyms: input.synonyms,
            normalizeName: input.normalizeName,
            actionId: randomUUID(),
          }, controller.signal);
          if (response.destroyed) return true;
          ensureNomenclatureAccess();
          if (result.action !== "updateBrand") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует сохранению бренда.");
          response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="updateBrand"`);
          if (!result.ok || !result.brand) {
            serveJson(response, 400, { code: "brand_update_failed", message: result.error || "Не удалось сохранить бренд." });
          } else {
            serveJson(response, 200, {
              ok: true,
              brand: result.brand,
              previousName: result.previousName ?? "",
              updatedProductsCount: result.updatedProductsCount ?? 0,
            });
          }
        } finally { response.removeListener("close", abort); }
        return true;
      }
      onlyMethod("GET", "PATCH");
      const brandId = parseUuid(brandRoute[1]);
      ensureNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "getBrand", brandId }, controller.signal);
        if (response.destroyed) return true;
        ensureNomenclatureAccess();
        if (result.action !== "getBrand") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению бренда.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="getBrand"`);
        if (!result.ok || !result.brand) {
          serveJson(response, 404, { code: "brand_not_found", message: result.error || "Бренд не найден в 1С." });
        } else {
          serveJson(response, 200, { ok: true, brand: result.brand });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/brands") {
      if (request.method === "POST") {
        if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
        const input = parseCreateBrandInput(await jsonBody());
        ensureNomenclatureAccess();
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        const started = performance.now();
        try {
          const result = await service.loadProductEdit({
            action: "createBrand",
            name: input.name,
            synonyms: input.synonyms,
            normalizeName: input.normalizeName,
            actionId: randomUUID(),
          }, controller.signal);
          if (response.destroyed) return true;
          ensureNomenclatureAccess();
          if (result.action !== "createBrand") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует созданию бренда.");
          response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="createBrand"`);
          if (!result.ok || !result.brand) {
            serveJson(response, 400, { code: "brand_create_failed", message: result.error || "Не удалось создать бренд." });
          } else {
            serveJson(response, 201, { ok: true, brand: result.brand });
          }
        } finally { response.removeListener("close", abort); }
        return true;
      }
      onlyMethod("GET", "POST");
      const search = parseBrandSearchRequest(url.searchParams);
      ensureNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit(search, controller.signal);
        if (response.destroyed) return true;
        ensureNomenclatureAccess();
        if (result.action !== "brands") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует поиску брендов.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="brands"`);
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/categories") {
      onlyMethod("GET");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "categories" }, controller.signal);
        if (response.destroyed) return true;
        ensureNomenclatureAccess();
        if (result.action !== "categories") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению категорий.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="categories"`);
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const ensureLabelPrintAccess = () => {
      if (!readCurrentUser) return;
      const current = readCurrentUser();
      if (!current || current.id !== owner || (!current.isAdmin && !current.permissions.includes("nomenclature") && !current.permissions.includes("purchasing"))) {
        throw new NomenclatureError(403, "forbidden", "Нет доступа к печати этикеток.");
      }
    };

    if (url.pathname === "/api/nomenclature/label-templates") {
      onlyMethod("GET");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureLabelPrintAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "labelTemplates" }, controller.signal);
        if (response.destroyed) return true;
        ensureLabelPrintAccess();
        if (result.action !== "labelTemplates") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению шаблонов этикеток и ценников.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="labelTemplates"`);
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/label-print-goods") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureLabelPrintAccess();
      const input = parseLabelPrintGoodsInput(await jsonBody(64 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "labelPrintGoods", productIds: input.productIds }, controller.signal);
        if (response.destroyed) return true;
        ensureLabelPrintAccess();
        if (result.action !== "labelPrintGoods") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению товаров для печати этикеток.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="labelPrintGoods"`);
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/label-barcodes") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureLabelPrintAccess();
      const input = parseAssignLabelBarcodesInput(await jsonBody(64 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "assignLabelBarcodes",
          productIds: input.productIds,
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureLabelPrintAccess();
        if (result.action !== "assignLabelBarcodes") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует установке штрихкодов.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="assignLabelBarcodes"`);
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/lookup-by-part") {
      onlyMethod("GET");
      const query = parseLookupByPartRequest(url.searchParams);
      ensureNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "lookupByPart", ...query }, controller.signal);
        if (response.destroyed) return true;
        ensureNomenclatureAccess();
        if (result.action !== "lookupByPart") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует поиску карточки.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="lookupByPart"`);
        serveJson(response, 200, { items: result.items });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/oem/bulk-preview") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseBulkOemPreviewInput(await jsonBody(128 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "bulkOemPreview",
          productIds: input.productIds,
          ...(input.brands.length ? { brands: input.brands } : {}),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "bulkOemPreview") {
          throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует проверке OEM-артикулов.");
        }
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="bulkOemPreview"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "product_edit_failed", message: result.error || "Не удалось проверить OEM и марки в 1С." });
        } else {
          serveJson(response, 200, {
            ok: true,
            products: result.products ?? [],
            carBrands: result.carBrands ?? [],
            brandResolutions: result.brandResolutions ?? [],
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/oem/bulk-apply") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseBulkOemApplyInput(await jsonBody(1024 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "bulkOemApply",
          actionId: randomUUID(),
          brands: input.brands,
          items: input.items,
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "bulkOemApply") {
          throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует массовой записи OEM-артикулов.");
        }
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="bulkOemApply"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "product_edit_failed", message: result.error || "Не удалось записать OEM-артикулы в 1С." });
        } else {
          serveJson(response, 200, {
            ok: true,
            updatedProductsCount: result.updatedProductsCount ?? 0,
            unchangedProductsCount: result.unchangedProductsCount ?? 0,
            failedCount: result.failedCount ?? 0,
            addedOemCount: result.addedOemCount ?? 0,
            alreadyExistsCount: result.alreadyExistsCount ?? 0,
            skippedByBrandCount: result.skippedByBrandCount ?? 0,
            createdBrandsCount: result.createdBrandsCount ?? 0,
            createdBrands: result.createdBrands ?? [],
            details: result.details ?? [],
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/oil-specs/bulk-preview") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseBulkOilSpecsPreviewInput(await jsonBody(64 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "bulkOilSpecsPreview",
          articles: input.articles,
          ...(input.productIds.length ? { productIds: input.productIds } : {}),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "bulkOilSpecsPreview") {
          throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует предпросмотру импорта допусков масла.");
        }
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="bulkOilSpecsPreview"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "product_edit_failed", message: result.error || "Не удалось проверить артикулы в 1С." });
        } else {
          serveJson(response, 200, { ok: true, matches: result.matches ?? [] });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/oil-specs/bulk-apply") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseBulkOilSpecsApplyInput(await jsonBody(128 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "bulkOilSpecsApply",
          items: input.items,
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "bulkOilSpecsApply") {
          throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует массовому обновлению допусков масла.");
        }
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="bulkOilSpecsApply"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "product_edit_failed", message: result.error || "Не удалось обновить допуски масла." });
        } else {
          serveJson(response, 200, {
            ok: true,
            updatedCount: result.updatedCount ?? 0,
            unchangedCount: result.unchangedCount ?? 0,
            failedCount: result.failedCount ?? 0,
            errors: result.errors ?? [],
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/products/bulk-edit") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseBulkEditProductsInput(await jsonBody());
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "bulkUpdate",
          productIds: input.productIds,
          ...(input.brandId === undefined ? {} : { brandId: input.brandId }),
          ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "bulkUpdate") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует массовому изменению товаров.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="bulkUpdate"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "product_edit_failed", message: result.error || "Не удалось изменить выбранные товары." });
        } else {
          serveJson(response, 200, { ok: true, updatedCount: result.updatedCount });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/products/bulk-rename") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseBulkRenameProductsInput(await jsonBody(256 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "bulkRename",
          items: input.items,
          autoCategory: input.autoCategory,
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "bulkRename") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует массовому переименованию товаров.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="bulkRename"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "product_edit_failed", message: result.error || "Не удалось переименовать выбранные товары." });
        } else {
          serveJson(response, 200, {
            ok: true,
            updatedCount: result.updatedCount ?? 0,
            categoryUpdatedCount: result.categoryUpdatedCount ?? 0,
            unchangedCount: result.unchangedCount ?? 0,
            failedCount: result.failedCount ?? 0,
            errors: result.errors ?? [],
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/merge/context") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseMergeContextInput(await jsonBody());
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "mergeContext", productIds: input.productIds }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "mergeContext") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению карточек для объединения.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="mergeContext"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "merge_context_failed", message: result.error || "Не удалось загрузить данные для объединения." });
        } else {
          serveJson(response, 200, { items: result.items ?? [] });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/merge") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseMergeProductsInput(await jsonBody(32 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "mergeProducts",
          targetId: input.targetId,
          sourceIds: input.sourceIds,
          actionId: randomUUID(),
          transferBarcodes: input.transferBarcodes,
          transferOemAndApplicability: input.transferOemAndApplicability,
          transferReplacements: input.transferReplacements,
          markForDeletion: input.markForDeletion,
          ...(input.zeroCostPrices === undefined ? {} : { zeroCostPrices: input.zeroCostPrices }),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "mergeProducts") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует объединению карточек.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="mergeProducts"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "merge_failed", message: result.error || "Не удалось объединить карточки в 1С." });
        } else {
          serveJson(response, 200, {
            ok: true,
            targetId: result.targetId,
            resortingDocumentNumbers: result.resortingDocumentNumbers ?? [],
            movedQuantity: result.movedQuantity ?? 0,
            mergedCount: result.mergedCount ?? 0,
            transferredBarcodesCount: result.transferredBarcodesCount ?? 0,
            transferredReplacementsCount: result.transferredReplacementsCount ?? 0,
            targetName: result.targetName ?? "",
            replacements: result.replacements ?? [],
            stock: result.stock ?? 0,
            stockDetails: result.stockDetails,
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/split/check-barcode") {
      onlyMethod("GET");
      const query = parseCheckSplitBarcodeRequest(url.searchParams);
      ensureAdminNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit(query, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "checkSplitBarcode") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует проверке штрихкода.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="checkSplitBarcode"`);
        serveJson(response, 200, {
          barcode: result.barcode,
          status: result.status,
          ...(result.product ? { product: result.product } : {}),
          ...(result.candidates ? { candidates: result.candidates } : {}),
        });
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productPurchasePriceRoute = /^\/api\/nomenclature\/products\/([^/]+)\/purchase-price$/.exec(url.pathname);
    if (productPurchasePriceRoute) {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseSetPurchasePriceInput(productPurchasePriceRoute[1], await jsonBody(4 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "setPurchasePrice",
          productId: input.productId,
          actionId: randomUUID(),
          price: input.price,
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "setPurchasePrice") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует изменению закупочной цены.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="setPurchasePrice"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "price_update_failed", message: result.error || "Не удалось изменить закупочную цену в 1С." });
        } else {
          serveJson(response, 200, {
            ok: true,
            productId: result.productId,
            ...(result.priceDocumentNumber ? { priceDocumentNumber: result.priceDocumentNumber } : {}),
            ...(result.purchasePrice === undefined ? {} : { purchasePrice: result.purchasePrice }),
            ...(result.retailPrice === undefined ? {} : { retailPrice: result.retailPrice }),
            ...(result.prices === undefined ? {} : { prices: result.prices }),
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productReceiptContextRoute = /^\/api\/nomenclature\/products\/([^/]+)\/receipt-context$/.exec(url.pathname);
    if (productReceiptContextRoute) {
      onlyMethod("GET");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      const productId = parseUuid(productReceiptContextRoute[1]);
      ensureAdminNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "receiptContext", productId }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "receiptContext") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению данных для оприходования.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="receiptContext"`);
        if (!result.ok) {
          serveJson(response, 404, { code: "product_not_found", message: result.error || "Карточка товара недоступна в 1С." });
        } else {
          serveJson(response, 200, {
            product: result.product,
            purchasePrice: result.purchasePrice ?? null,
            canUpdatePurchasePrice: result.canUpdatePurchasePrice ?? false,
            defaultOrganizationId: result.defaultOrganizationId ?? null,
            defaultWarehouseId: result.defaultWarehouseId ?? null,
            organizations: result.organizations ?? [],
            warehouses: result.warehouses ?? [],
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productReceiptRoute = /^\/api\/nomenclature\/products\/([^/]+)\/receipt$/.exec(url.pathname);
    if (productReceiptRoute) {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseReceiptProductInput(productReceiptRoute[1], await jsonBody(16 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "receiptProduct",
          productId: input.productId,
          actionId: randomUUID(),
          organizationId: input.organizationId,
          warehouseId: input.warehouseId,
          quantity: input.quantity,
          price: input.price,
          updatePurchasePrice: input.updatePurchasePrice,
          comment: input.comment,
          ...(input.batterySerials ? { batterySerials: input.batterySerials } : {}),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "receiptProduct") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует оприходованию товара.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="receiptProduct"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "receipt_failed", message: result.error || "Не удалось провести оприходование в 1С." });
        } else {
          serveJson(response, 200, {
            ok: true,
            productId: result.productId,
            receiptDocumentNumber: result.receiptDocumentNumber ?? "",
            ...(result.priceDocumentNumber ? { priceDocumentNumber: result.priceDocumentNumber } : {}),
            quantity: result.quantity ?? input.quantity,
            price: result.price ?? input.price,
            amount: result.amount ?? Math.round(input.quantity * input.price * 100) / 100,
            organizationName: result.organizationName ?? "",
            warehouseName: result.warehouseName ?? "",
            ...(result.purchasePrice === undefined ? {} : { purchasePrice: result.purchasePrice }),
            ...(result.retailPrice === undefined ? {} : { retailPrice: result.retailPrice }),
            ...(result.prices === undefined ? {} : { prices: result.prices }),
            replacements: result.replacements ?? [],
            stock: result.stock ?? 0,
            stockDetails: result.stockDetails,
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productWriteOffContextRoute = /^\/api\/nomenclature\/products\/([^/]+)\/write-off-context$/.exec(url.pathname);
    if (productWriteOffContextRoute) {
      onlyMethod("GET");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      const productId = parseUuid(productWriteOffContextRoute[1]);
      ensureAdminNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "writeOffContext", productId }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "writeOffContext") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению данных списания.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="writeOffContext"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "write_off_failed", message: result.error || "Не удалось получить данные для списания товара." });
        } else {
          const workerVersion = service.stockVersion();
          serveJson(response, 200, {
            product: result.product,
            locations: result.locations ?? [],
            reasons: result.reasons ?? [],
            defaultReasonId: result.defaultReasonId ?? null,
            suppliers: result.suppliers ?? [],
            orderItems: result.orderItems ?? [],
            ...(result.batterySerials ? { batterySerials: result.batterySerials } : {}),
            ordersCheckSupported: result.orderItems !== undefined || (workerVersion !== null && workerVersion >= 36),
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productWriteOffRoute = /^\/api\/nomenclature\/products\/([^/]+)\/write-off$/.exec(url.pathname);
    if (productWriteOffRoute) {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseWriteOffProductInput(productWriteOffRoute[1], await jsonBody());
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "writeOffProduct",
          productId: input.productId,
          actionId: randomUUID(),
          organizationId: input.organizationId,
          warehouseId: input.warehouseId,
          ...(input.cellId ? { cellId: input.cellId } : {}),
          quantity: input.quantity,
          reasonId: input.reasonId,
          ...(input.supplierId ? { supplierId: input.supplierId } : {}),
          comment: input.comment,
          ...(input.orderRemovals.length > 0 ? { orderRemovals: input.orderRemovals } : {}),
          ...(input.batterySerials ? { batterySerials: input.batterySerials } : {}),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "writeOffProduct") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует списанию товара.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="writeOffProduct"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "write_off_failed", message: result.error || "Не удалось провести списание в 1С." });
        } else {
          serveJson(response, 200, {
            ok: true,
            productId: result.productId,
            documentNumber: result.documentNumber ?? "",
            quantity: result.quantity ?? input.quantity,
            reasonName: result.reasonName ?? "",
            organizationName: result.organizationName ?? "",
            warehouseName: result.warehouseName ?? "",
            updatedOrders: result.updatedOrders ?? [],
            orderErrors: result.orderErrors ?? [],
            replacements: result.replacements ?? [],
            stock: result.stock ?? 0,
            stockDetails: result.stockDetails,
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productServiceExpenseContextRoute = /^\/api\/nomenclature\/products\/([^/]+)\/service-expense-context$/.exec(url.pathname);
    if (productServiceExpenseContextRoute) {
      onlyMethod("GET");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      const productId = parseUuid(productServiceExpenseContextRoute[1]);
      ensureAdminNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "serviceExpenseContext", productId }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "serviceExpenseContext") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению данных перемещения на расходы.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="serviceExpenseContext"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "service_expense_failed", message: result.error || "Не удалось получить данные для перемещения на расходы." });
        } else {
          serveJson(response, 200, {
            product: result.product,
            locations: result.locations ?? [],
            expenseAccounts: result.expenseAccounts ?? [],
            defaultExpenseAccountId: result.defaultExpenseAccountId ?? null,
            directions: result.directions ?? [],
            defaultDirectionId: result.defaultDirectionId ?? null,
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productServiceExpenseRoute = /^\/api\/nomenclature\/products\/([^/]+)\/service-expense$/.exec(url.pathname);
    if (productServiceExpenseRoute) {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseServiceExpenseProductInput(productServiceExpenseRoute[1], await jsonBody());
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "serviceExpenseProduct",
          productId: input.productId,
          actionId: randomUUID(),
          organizationId: input.organizationId,
          warehouseId: input.warehouseId,
          ...(input.cellId ? { cellId: input.cellId } : {}),
          quantity: input.quantity,
          expenseAccountId: input.expenseAccountId,
          ...(input.directionId ? { directionId: input.directionId } : {}),
          comment: input.comment,
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "serviceExpenseProduct") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует перемещению на расходы.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="serviceExpenseProduct"`);
        if (!result.ok) {
          serveJson(response, 400, { code: "service_expense_failed", message: result.error || "Не удалось провести перемещение на расходы в 1С." });
        } else {
          serveJson(response, 200, {
            ok: true,
            productId: result.productId,
            documentNumber: result.documentNumber ?? "",
            quantity: result.quantity ?? input.quantity,
            expenseAccountName: result.expenseAccountName ?? "",
            directionName: result.directionName ?? "",
            organizationName: result.organizationName ?? "",
            warehouseName: result.warehouseName ?? "",
            replacements: result.replacements ?? [],
            stock: result.stock ?? 0,
            stockDetails: result.stockDetails,
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productSplitContextRoute = /^\/api\/nomenclature\/products\/([^/]+)\/split-context$/.exec(url.pathname);
    if (productSplitContextRoute) {
      onlyMethod("GET");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      const productId = parseUuid(productSplitContextRoute[1]);
      ensureAdminNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({ action: "splitContext", productId }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "splitContext") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует чтению данных для разделения.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="splitContext"`);
        if (!result.ok) {
          serveJson(response, 404, { code: "product_not_found", message: result.error || "Карточка товара недоступна в 1С." });
        } else {
          serveJson(response, 200, {
            product: result.product,
            barcodes: result.barcodes ?? [],
            locations: result.locations ?? [],
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productSplitRoute = /^\/api\/nomenclature\/products\/([^/]+)\/split$/.exec(url.pathname);
    if (productSplitRoute) {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureAdminNomenclatureAccess();
      const input = parseSplitProductInput(productSplitRoute[1], await jsonBody(32 * 1024));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "splitProduct",
          productId: input.productId,
          actionId: randomUUID(),
          locationKey: input.locationKey,
          expectedFreeStock: input.expectedFreeStock,
          ...(input.sourceBrandId === undefined ? {} : { sourceBrandId: input.sourceBrandId }),
          linkInterchangeable: input.linkInterchangeable,
          linkChain: input.linkChain,
          copyOemAndApplicability: input.copyOemAndApplicability,
          items: input.items,
        }, controller.signal);
        if (response.destroyed) return true;
        ensureAdminNomenclatureAccess();
        if (result.action !== "splitProduct") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует разделению товара.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="splitProduct"`);
        if (!result.ok) {
          const statusCode = result.duplicateConflict ? 409 : 400;
          serveJson(response, statusCode, {
            code: result.duplicateConflict ? "split_duplicate_conflict" : "split_failed",
            message: result.error || "Не удалось разделить товар в 1С.",
            ...(result.duplicateConflict ? { duplicateConflict: result.duplicateConflict } : {}),
          });
        } else {
          serveJson(response, 200, {
            ok: true,
            productId: result.productId,
            resortingDocumentNumber: result.resortingDocumentNumber ?? "",
            priceDocumentNumber: result.priceDocumentNumber ?? "",
            movedQuantity: result.movedQuantity ?? 0,
            sourceRemainingStock: result.sourceRemainingStock ?? 0,
            sourceName: result.sourceName ?? "",
            sourceBrand: result.sourceBrand ?? "",
            sourceBrandId: result.sourceBrandId ?? null,
            linkedCount: result.linkedCount ?? 0,
            createdOrUpdated: result.createdOrUpdated ?? [],
            replacements: result.replacements ?? [],
            stock: result.stock ?? 0,
            stockDetails: result.stockDetails,
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    if (url.pathname === "/api/nomenclature/products") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      const input = parseCreateProductInput(await jsonBody());
      ensureNomenclatureAccess();
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      const started = performance.now();
      try {
        const result = await service.loadProductEdit({
          action: "createProduct",
          actionId: randomUUID(),
          name: input.name,
          article: input.article,
          brandId: input.brandId,
          categoryId: input.categoryId,
          barcode: input.barcode,
          generateBarcode: input.generateBarcode,
          integerOnly: input.integerOnly,
          ...(input.purchasePrice === undefined ? {} : { purchasePrice: input.purchasePrice }),
          ...(input.oilSpecs === undefined ? {} : { oilSpecs: input.oilSpecs }),
        }, controller.signal);
        if (response.destroyed) return true;
        ensureNomenclatureAccess();
        if (result.action !== "createProduct") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует созданию номенклатуры.");
        response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="createProduct"`);
        if (!result.ok) {
          const statusCode = result.duplicateConflict ? 409 : 400;
          serveJson(response, statusCode, {
            code: result.duplicateConflict ? "create_duplicate_conflict" : "create_product_failed",
            message: result.error || "Не удалось создать номенклатуру в 1С.",
            ...(result.duplicateConflict ? { duplicateConflict: result.duplicateConflict } : {}),
          });
        } else {
          serveJson(response, 201, {
            ok: true,
            product: result.product,
            ...(result.priceDocumentNumber ? { priceDocumentNumber: result.priceDocumentNumber } : {}),
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }

    const productDocumentsRoute = /^\/api\/nomenclature\/products\/([^/]+)\/documents$/.exec(url.pathname);
    if (productDocumentsRoute) {
      onlyMethod("GET");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      ensureNomenclatureAccess();
      await serveProductCard(response, service, { id: parseUuid(productDocumentsRoute[1]), view: "documents" }, (result) => {
        ensureNomenclatureAccess();
        return result;
      });
      return true;
    }

    const productRoute = /^\/api\/nomenclature\/products\/([^/]+)$/.exec(url.pathname);
    if (productRoute) {
      if (request.method === "PATCH") {
        if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
        const input = parseUpdateProductInput(productRoute[1], await jsonBody());
        ensureNomenclatureAccess();
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.once("close", abort);
        const started = performance.now();
        try {
          const result = await service.loadProductEdit({
            action: "update",
            productId: input.productId,
            name: input.name,
            article: input.article,
            brandId: input.brandId,
            categoryId: input.categoryId,
            applyNameToReplacements: input.applyNameToReplacements,
            ...(input.printName === undefined ? {} : { printName: input.printName }),
            ...(input.description === undefined ? {} : { description: input.description }),
            ...(input.noFractionalQuantity === undefined ? {} : { noFractionalQuantity: input.noFractionalQuantity }),
            ...(input.invalid === undefined ? {} : { invalid: input.invalid }),
            ...(input.normalizeServiceName === undefined ? {} : { normalizeServiceName: input.normalizeServiceName }),
            ...(input.oilSpecs === undefined ? {} : { oilSpecs: input.oilSpecs }),
            actionId: randomUUID(),
          }, controller.signal);
          if (response.destroyed) return true;
          ensureNomenclatureAccess();
          if (result.action !== "update") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует сохранению товара.");
          response.setHeader("Server-Timing", `product-edit;dur=${(performance.now() - started).toFixed(1)};desc="update"`);
          if (!result.ok) {
            serveJson(response, 400, { code: "product_edit_failed", message: result.error || "Не удалось сохранить товар." });
          } else {
            serveJson(response, 200, {
              productId: result.productId,
              name: result.name,
              article: result.article,
              brand: result.brand,
              brandId: result.brandId,
              category: result.category,
              categoryId: result.categoryId,
              ...(result.printName === undefined ? {} : { printName: result.printName }),
              ...(result.description === undefined ? {} : { description: result.description }),
              ...(result.noFractionalQuantity === undefined ? {} : { noFractionalQuantity: result.noFractionalQuantity }),
              ...(result.invalid === undefined ? {} : { invalid: result.invalid }),
              ...(result.normalizeServiceName === undefined ? {} : { normalizeServiceName: result.normalizeServiceName }),
              ...(result.isOilCategory === undefined ? {} : { isOilCategory: result.isOilCategory }),
              ...(result.oilSpecs === undefined ? {} : { oilSpecs: result.oilSpecs }),
              renamedReplacementsCount: result.renamedReplacementsCount,
              replacements: result.replacements,
              stock: result.stock,
              stockDetails: result.stockDetails,
            });
          }
        } finally { response.removeListener("close", abort); }
        return true;
      }
      onlyMethod("GET", "PATCH");
      await serveProductCard(response, service, parseProductCardRequest(productRoute[1], url.searchParams), (result) => {
        const current = readCurrentUser ? readCurrentUser() : user;
        if (readCurrentUser && (!current || current.id !== owner || !current.isAdmin && !current.permissions.includes("nomenclature"))) {
          throw new NomenclatureError(403, "forbidden", "Доступ к номенклатуре изменился.");
        }
        if (current && !current.isAdmin && current.readOnly
          && (result.view === "card" || result.view === "preview") && result.data) {
          return {
            ...result,
            data: {
              ...result.data,
              canEditProduct: false,
              canEditReplacements: false,
            },
          };
        }
        return result;
      });
      return true;
    }
    if (url.pathname === "/api/nomenclature/1c-users") {
      onlyMethod("GET");
      if (!admin) throw new NomenclatureError(403, "forbidden", "Недостаточно прав.");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      try {
        const result = await service.loadSupplierOrders({ view: "users" }, controller.signal);
        if (response.destroyed) return true;
        if (readCurrentUser) {
          const current = readCurrentUser();
          if (!current || !current.isAdmin) throw new NomenclatureError(403, "forbidden", "Недостаточно прав.");
        }
        if (result.view !== "users") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует запросу пользователей.");
        serveJson(response, 200, { users: result.users });
      } finally { response.removeListener("close", abort); }
      return true;
    }
    if (url.pathname === "/api/nomenclature/supplier-orders") {
      onlyMethod("GET");
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      try {
        const read = parseSupplierOrdersRequest("/api/purchasing/supplier-orders", url.searchParams);
        if (read.view === "order") throw new NomenclatureError(400, "invalid_supplier_orders", "Некорректный запрос списка заказов.");
        const result = await service.loadSupplierOrders(read, controller.signal);
        if (response.destroyed) return true;
        if (readCurrentUser) {
          const current = readCurrentUser();
          if (!current || current.id !== owner || !current.isAdmin && !current.permissions.includes("nomenclature")) {
            throw new NomenclatureError(403, "forbidden", "Доступ к номенклатуре изменился.");
          }
        }
        if (result.view !== "list" && result.view !== "listPage") {
          throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует запросу заказов.");
        }
        serveJson(response, 200, { orders: result.orders, nextCursor: supplierListCursor(read, result) });
      } finally { response.removeListener("close", abort); }
      return true;
    }
    if (url.pathname === "/api/nomenclature/supplier-orders/add") {
      onlyMethod("POST");
      if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      const input = parseAddProductToSupplierOrderInput(await jsonBody());
      const current = readCurrentUser ? readCurrentUser() : user;
      if (readCurrentUser && (!current || current.id !== owner || !current.isAdmin && !current.permissions.includes("nomenclature"))) {
        throw new NomenclatureError(403, "forbidden", "Доступ к номенклатуре изменился.");
      }
      if (!current) {
        throw new NomenclatureError(400, "user_required", "Для добавления товара в заказ поставщику требуется авторизация пользователя.");
      }
      if (current.isAdmin && !current.oneCUser) {
        throw new NomenclatureError(400, "onec_user_required", "Для администратора не выбран пользователь 1С. Выберите его в настройках пользователей.");
      }
      const userId = current.oneCUser?.id ?? null;
      const userName = current.oneCUser?.name ?? current.fio;
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      try {
        const result = await service.loadSupplierOrders({
          view: "addProduct",
          orderId: input.orderId,
          productId: input.productId,
          quantity: input.quantity,
          ...(input.price !== undefined ? { price: input.price } : {}),
          ...(input.returnDays !== undefined ? { returnDays: input.returnDays } : {}),
          ...(input.expectedDate !== undefined ? { expectedDate: input.expectedDate } : {}),
          userId,
          userName,
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return true;
        if (result.view !== "addProduct") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует запросу добавления товара.");
        if (!result.added) {
          serveJson(response, 400, { code: "add_failed", message: result.error || "Не удалось добавить товар в заказ поставщику." });
        } else {
          serveJson(response, 200, {
            orderId: result.orderId,
            productId: result.productId,
            orderNumber: result.orderNumber,
            quantity: result.quantity,
            posted: result.posted,
            warning: result.warning,
          });
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }
    if (url.pathname === "/api/nomenclature/incoming") {
      onlyMethod("GET");
      await serveIncoming(response, service, parseIncomingRequest(url.searchParams));
      return true;
    }
    if (url.pathname === "/api/nomenclature/stock") {
      onlyMethod("GET");
      const allowed = ["after", "q", "sort", "direction", "details", "availability", "priceType", "searchMode", "category", "group", "oemBrand", "oilApprovedOnly", "navigation", ...inventoryParameters];
      if ([...url.searchParams.keys()].some((key) => !allowed.includes(key)) || allowed.some((key) => url.searchParams.getAll(key).length > 1)) {
        throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
      }
      const sort = parseStockSort(url.searchParams.get("sort"), url.searchParams.get("direction"));
      if (url.searchParams.has("details") && url.searchParams.get("details") !== "1"
        || !url.searchParams.has("details") && allowed.slice(5).some((key) => url.searchParams.has(key))) {
        throw new NomenclatureError(400, "invalid_stock_filter", "Некорректный отбор номенклатуры.");
      }
      const options = url.searchParams.has("details") ? parseStockOptions(url.searchParams.get("availability"), url.searchParams.get("priceType"), url.searchParams) : undefined;
      if (sort.field === "receiptsCount" && !options?.receipts) {
        throw new NomenclatureError(400, "invalid_stock_sort", "Включите «Поступившие за период» и укажите период.");
      }
      if (sort.field === "salesCount" && !options?.salesCount) {
        throw new NomenclatureError(400, "invalid_stock_sort", "Включите количество продаж и укажите период.");
      }
      if (sort.field === "purchaseRecommendation" && !options?.purchaseRecommendation) {
        throw new NomenclatureError(400, "invalid_stock_sort", "Включите рекомендации по закупке.");
      }
      const query = parseStockQuery(
        url.searchParams.get("q") ?? "",
        !!(options?.searchMode || options?.inventory),
        options?.searchMode === "oil" ? 200 : 100,
      );
      const cursor = url.searchParams.get("after");
      decodeStockCursor(cursor, query, sort, stockOptionsKey(options));
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      try {
        const started = performance.now();
        const page = await service.loadStock(cursor, controller.signal, query, sort, options);
        if (!response.destroyed) {
          response.setHeader("Server-Timing", `stock;dur=${(performance.now() - started).toFixed(1)}`);
          serveJson(response, 200, page);
        }
      } finally { response.removeListener("close", abort); }
      return true;
    }
    if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
    if (url.pathname === "/api/nomenclature/connection" && request.method === "GET") {
      onlyMethod("GET");
      serveJson(response, 200, service.state());
    } else if (url.pathname === "/api/nomenclature/settings") {
      if (!admin) throw new NomenclatureError(403, "forbidden", "Настройки доступны администратору.");
      onlyMethod("GET");
      serveJson(response, 200, service.state());
    } else if (url.pathname === "/api/nomenclature/connection") {
      if (!admin) throw new NomenclatureError(403, "forbidden", "Настройки доступны администратору.");
      onlyMethod("POST", "DELETE");
      if (request.method === "POST") {
        objectFields(await jsonBody(), []);
        const token = service.rotateKey();
        serveJson(response, 200, { ...service.state(), token });
      } else {
        service.disconnect();
        serveJson(response, 200, service.state());
      }
    } else if (url.pathname === "/api/nomenclature/lookups") {
      onlyMethod("POST");
      const data = objectFields(await jsonBody(), ["barcode"]);
      serveJson(response, 202, { lookup: service.create(parseBarcode(data.barcode), owner) });
    } else {
      const match = /^\/api\/nomenclature\/lookups\/([^/]+)$/.exec(url.pathname);
      if (!match) throw new NomenclatureError(404, "not_found", "Маршрут не найден.");
      onlyMethod("GET", "DELETE");
      const id = parseUuid(match[1]);
      if (request.method === "DELETE") service.cancel(id, owner, admin);
      serveJson(response, 200, { lookup: service.get(id, owner, admin) });
    }
  } catch (error) {
    if (!response.destroyed) {
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { code: error instanceof NomenclatureError ? error.code : "invalid_body", message: error.message });
      } else {
        reportError();
        serveJson(response, 500, { code: "internal", message: "Не удалось выполнить поиск номенклатуры." });
      }
    }
  }
  return true;
}
