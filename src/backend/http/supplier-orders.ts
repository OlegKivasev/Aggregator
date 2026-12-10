import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { parseProductCardRequest } from "../nomenclature/product-card-contract.ts";
import { NomenclatureError, parseUuid } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import {
  parseAddProductToSupplierOrderInput,
  parseRemoveSupplierOrderLineInput,
  parseSupplierOrdersRequest,
  parseUpdateSupplierOrderLineInput,
  supplierListCursor,
  type SupplierOrderDetails,
} from "../purchasing/supplier-orders-contract.ts";
import { parseSupplierOrderNote, type SupplierOrderNotes } from "../purchasing/supplier-order-notes.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";
import { serveProductCard } from "./nomenclature.ts";

const productRoute = /^\/api\/purchasing\/supplier-orders\/([^/]+)\/products\/([^/]+)$/;
const orderProductsCollectionRoute = /^\/api\/purchasing\/supplier-orders\/([^/]+)\/products$/;
const orderProductSearchRoute = "/api/purchasing/supplier-orders/products/search";
const productGrantKey = randomBytes(32);
const productGrant = (ownerId: string, orderId: string, productId: string) =>
  createHmac("sha256", productGrantKey).update(JSON.stringify([ownerId, orderId, productId])).digest("base64url");

const supplierOrderNoteRoute = /^\/api\/purchasing\/supplier-orders\/([^/]+)\/items\/([^/]+)\/note$/;

export interface SupplierOrdersActor {
  id: string;
  fio: string;
  isAdmin: boolean;
  oneCUser?: { id: string; name: string } | null;
}

function attachOrderGrantsAndNotes(data: SupplierOrderDetails, notes: SupplierOrderNotes, ownerId: string) {
  return {
    ...data,
    products: notes.withNotes(data.id, data.products).map((product) => {
      const replacementGrants: Record<string, string> = {};
      if (product.stockDetails?.replacements?.length) {
        for (const rep of product.stockDetails.replacements) {
          if (rep.id) replacementGrants[rep.id] = productGrant(ownerId, data.id, rep.id);
        }
      }
      return {
        ...product,
        ...(product.productId ? { cardProof: productGrant(ownerId, data.id, product.productId) } : {}),
        ...(Object.keys(replacementGrants).length ? { replacementCardProofs: replacementGrants } : {}),
      };
    }),
  };
}

function resolveActor(readActor?: () => SupplierOrdersActor | null): { userId: string | null; userName: string } {
  if (!readActor) {
    return { userId: null, userName: "" };
  }
  const current = readActor();
  if (!current) {
    throw new NomenclatureError(403, "forbidden", "Изменение заказа поставщику доступно только авторизованному пользователю.");
  }
  if (current.isAdmin) {
    if (!current.oneCUser) {
      throw new NomenclatureError(409, "onec_user_required", "Для администратора укажите пользователя 1С в настройках.");
    }
    return { userId: current.oneCUser.id, userName: current.oneCUser.name };
  }
  if (current.oneCUser) {
    return { userId: current.oneCUser.id, userName: current.oneCUser.name };
  }
  return { userId: null, userName: current.fio };
}

export async function serveSupplierOrders(request: IncomingMessage, response: ServerResponse, url: URL,
  service: NomenclatureService, notes: SupplierOrderNotes, ownerId: string,
  recheckAccess: () => boolean, reportError: () => void,
  readActor?: () => SupplierOrdersActor | null): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  const noteRoute = supplierOrderNoteRoute.exec(url.pathname);
  if (noteRoute) {
    if (request.method !== "PUT") {
      response.setHeader("Allow", "PUT");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    try {
      if (url.search) throw new NomenclatureError(400, "invalid_note", "Некорректный запрос заметки.");
      const orderId = parseUuid(noteRoute[1]);
      const itemKey = noteRoute[2];
      const input = parseSupplierOrderNote(itemKey, await readJsonBody(request, 16 * 1024));
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      const result = notes.save(orderId, itemKey, input.text, input.revision);
      serveJson(response, result.saved ? 200 : 409, { note: result.note });
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { message: error instanceof NomenclatureError ? error.message : "Некорректные данные заметки." });
      } else {
        reportError();
        serveJson(response, 500, { message: "Не удалось сохранить заметку." });
      }
    }
    return;
  }

  if (url.pathname === orderProductSearchRoute) {
    if (request.method !== "GET") {
      response.setHeader("Allow", "GET");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      const raw = (url.searchParams.get("q") ?? "").trim();
      if (raw.length < 2 || raw.length > 100 || /[\u0000-\u001f\u007f-\u009f]/.test(raw)) {
        serveJson(response, 200, { items: [] });
        return;
      }
      const result = await service.loadSupplierOrders({ view: "searchProducts", search: raw }, controller.signal);
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      if (result.view !== "searchProducts") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует поиску товаров.");
      serveJson(response, 200, { items: result.items });
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError) serveJson(response, error.statusCode, { code: error.code, message: error.message });
      else { reportError(); serveJson(response, 500, { message: "Не удалось выполнить поиск товаров." }); }
    } finally { response.removeListener("close", abort); }
    return;
  }

  const addRoute = orderProductsCollectionRoute.exec(url.pathname);
  if (addRoute) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      if (url.search) throw new NomenclatureError(400, "invalid_supplier_orders", "Некорректные параметры запроса.");
      const orderId = parseUuid(addRoute[1]);
      const rawBody = await readJsonBody(request, 16 * 1024);
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      const actor = resolveActor(readActor);
      const bodyWithOrder = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? { ...(rawBody as Record<string, unknown>), orderId }
        : rawBody;
      const input = parseAddProductToSupplierOrderInput(bodyWithOrder);
      const result = await service.loadSupplierOrders({
        view: "addProduct",
        ...input,
        returnOrder: true,
        userId: actor.userId,
        userName: actor.userName,
        actionId: randomUUID(),
      }, controller.signal);
      if (response.destroyed) return;
      if (result.view !== "addProduct") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует добавлению товара.");
      if (!result.added) {
        serveJson(response, 400, { code: "supplier_order_edit_failed", message: result.error || "Не удалось добавить товар в заказ." });
        return;
      }
      serveJson(response, 200, {
        ok: true,
        posted: result.posted,
        warning: result.warning,
        ...(result.order ? { order: attachOrderGrantsAndNotes(result.order, notes, ownerId) } : {}),
      });
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, {
          code: error instanceof NomenclatureError ? error.code : "invalid_body",
          message: error.message,
        });
      } else {
        reportError();
        serveJson(response, 500, { message: "Не удалось добавить товар в заказ поставщику." });
      }
    } finally { response.removeListener("close", abort); }
    return;
  }

  const requestedProduct = productRoute.exec(url.pathname);
  if (requestedProduct) {
    if (request.method === "PATCH" || request.method === "DELETE") {
      const controller = new AbortController();
      const abort = () => controller.abort();
      response.once("close", abort);
      try {
        const body = request.method === "PATCH"
          ? await readJsonBody(request, 16 * 1024)
          : (url.searchParams.has("productId") ? { productId: url.searchParams.get("productId") } : await readJsonBody(request, 16 * 1024));
        if (response.destroyed) return;
        if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
        const actor = resolveActor(readActor);
        if (request.method === "PATCH") {
          const input = parseUpdateSupplierOrderLineInput(requestedProduct[1], requestedProduct[2], body);
          const result = await service.loadSupplierOrders({
            view: "updateProduct",
            ...input,
            userId: actor.userId,
            userName: actor.userName,
            actionId: randomUUID(),
          }, controller.signal);
          if (response.destroyed) return;
          if (result.view !== "updateProduct") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует изменению строки.");
          if (!result.ok) {
            serveJson(response, 400, { code: "supplier_order_edit_failed", message: result.error || "Не удалось изменить строку заказа." });
            return;
          }
          serveJson(response, 200, {
            ok: true,
            posted: result.posted,
            warning: result.warning,
            ...(result.order ? { order: attachOrderGrantsAndNotes(result.order, notes, ownerId) } : {}),
          });
        } else {
          const productId = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).productId : undefined;
          const input = parseRemoveSupplierOrderLineInput(requestedProduct[1], requestedProduct[2], productId);
          const result = await service.loadSupplierOrders({
            view: "removeProduct",
            ...input,
            userId: actor.userId,
            userName: actor.userName,
            actionId: randomUUID(),
          }, controller.signal);
          if (response.destroyed) return;
          if (result.view !== "removeProduct") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует удалению строки.");
          if (!result.ok) {
            serveJson(response, 400, { code: "supplier_order_edit_failed", message: result.error || "Не удалось удалить строку заказа." });
            return;
          }
          serveJson(response, 200, {
            ok: true,
            posted: result.posted,
            warning: result.warning,
            ...(result.order ? { order: attachOrderGrantsAndNotes(result.order, notes, ownerId) } : {}),
          });
        }
      } catch (error) {
        if (response.destroyed) return;
        if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
          serveJson(response, error.statusCode, {
            code: error instanceof NomenclatureError ? error.code : "invalid_body",
            message: error.message,
          });
        } else {
          reportError();
          serveJson(response, 500, { message: "Не удалось изменить заказ поставщику." });
        }
      } finally { response.removeListener("close", abort); }
      return;
    }
    if (request.method !== "GET") {
      response.setHeader("Allow", "GET, PATCH, DELETE");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    try {
      const orderId = parseUuid(requestedProduct[1]);
      const params = new URLSearchParams(url.searchParams);
      const proof = params.get("grant");
      if (params.getAll("grant").length > 1) throw new NomenclatureError(400, "invalid_product", "Некорректная ссылка на товар.");
      params.delete("grant");
      const card = parseProductCardRequest(requestedProduct[2], params);
      if (!proof || !/^[A-Za-z0-9_-]{43}$/.test(proof)
        || !timingSafeEqual(Buffer.from(proof), Buffer.from(productGrant(ownerId, orderId, card.id)))) {
        throw new NomenclatureError(404, "product_not_found", "Товар недоступен в этом заказе. Откройте заказ заново.");
      }
      await serveProductCard(response, service, card, (result) => {
        if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
        return result;
      });
    } catch (error) {
      if (response.destroyed || response.headersSent) return;
      if (error instanceof NomenclatureError) {
        serveJson(response, error.statusCode, { code: error.code, message: error.message });
      } else {
        reportError();
        serveJson(response, 500, { message: "Не удалось загрузить карточку товара." });
      }
    }
    return;
  }

  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    serveJson(response, 405, { message: "Метод не поддерживается." });
    return;
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  response.once("close", abort);
  try {
    const read = parseSupplierOrdersRequest(url.pathname, url.searchParams);
    const started = performance.now();
    const result = await service.loadSupplierOrders(read, controller.signal);
    if (response.destroyed) return;
    if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
    if (result.view !== "list" && result.view !== "listPage" && result.view !== "order") {
      throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует запросу заказов.");
    }
    response.setHeader("Server-Timing", `supplier-orders;dur=${(performance.now() - started).toFixed(1)}`);
    if (read.view !== "order" && result.view !== "order") {
      serveJson(response, 200, { orders: result.orders, nextCursor: supplierListCursor(read, result) });
    } else {
      const data = result.view === "order" ? result.order : null;
      if (!data) serveJson(response, 404, { message: "Заказ больше недоступен в списке. Обновите заказы поставщикам." });
      else serveJson(response, 200, attachOrderGrantsAndNotes(data, notes, ownerId));
    }
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof NomenclatureError) {
      const message = error.code === "stock_timeout" ? "1С не ответила вовремя. Повторите загрузку заказов."
        : error.code === "stock_failed" ? "Не удалось получить заказы поставщикам из 1С." : error.message;
      serveJson(response, error.statusCode, { code: error.code, message });
    } else {
      reportError();
      serveJson(response, 500, { message: "Не удалось загрузить заказы поставщикам." });
    }
  } finally { response.removeListener("close", abort); }
}
