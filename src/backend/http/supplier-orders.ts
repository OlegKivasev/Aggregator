import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { parseProductCardRequest } from "../nomenclature/product-card-contract.ts";
import { NomenclatureError, parseUuid } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import {
  parseAddProductToSupplierOrderInput,
  parseRemoveSupplierOrderLineInput,
  parseSaveSupplierOrderInput,
  parseSupplierOrderBatchSetStateInput,
  parseSupplierOrderImportCommitInput,
  parseSupplierOrderImportPrepareInput,
  parseSupplierOrdersRequest,
  parseUpdateSupplierOrderLineInput,
  supplierListCursor,
  type SupplierOrderDetails,
} from "../purchasing/supplier-orders-contract.ts";
import { validCalendarDate } from "../nomenclature/incoming-contract.ts";
import { matchOrdersAgainstOnecReconcile, type ImportCheckOrder } from "../purchasing/import-existing-matcher.ts";
import type { SupplierCounterparties } from "../purchasing/supplier-counterparties.ts";
import type { ImportedSupplierOrders } from "../purchasing/imported-supplier-orders.ts";
import type { AggregatorApplication } from "./create-server.ts";
import { getReconciliationCounterpartyIds, runReconciliationForInput } from "./supplier-order-reconciliation.ts";
import {
  parseBrandSearchRequest,
  parseCreateBrandInput,
  parseCreateProductInput,
} from "../nomenclature/product-edit-contract.ts";
import { parseSupplierOrderNote, type SupplierOrderNotes } from "../purchasing/supplier-order-notes.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";
import { serveProductCard } from "./nomenclature.ts";

const productRoute = /^\/api\/purchasing\/supplier-orders\/([^/]+)\/products\/([^/]+)$/;
const orderProductsCollectionRoute = /^\/api\/purchasing\/supplier-orders\/([^/]+)\/products$/;
const orderProductSearchRoute = "/api/purchasing/supplier-orders/products/search";
const orderProductCreateRoute = "/api/purchasing/supplier-orders/products/create";
const orderBrandsRoute = "/api/purchasing/supplier-orders/brands";
const orderCategoriesRoute = "/api/purchasing/supplier-orders/categories";
const orderCategoryRulesRoute = "/api/purchasing/supplier-orders/category-rules";
const orderNewRoute = "/api/purchasing/supplier-orders/new";
const orderCounterpartiesRoute = "/api/purchasing/supplier-orders/counterparties";
const orderSaveRoute = "/api/purchasing/supplier-orders/save";
const orderReconcileRoute = "/api/purchasing/supplier-orders/reconcile";
const orderImportPrepareRoute = "/api/purchasing/supplier-orders/import/prepare";
const orderImportCommitRoute = "/api/purchasing/supplier-orders/import/commit";
const orderImportCheckExistingRoute = "/api/purchasing/supplier-orders/import/check-existing";
const orderBatchStateRoute = "/api/purchasing/supplier-orders/batch-state";
const orderPrepareReceiptRoute = /^\/api\/purchasing\/supplier-orders\/([^/]+)\/prepare-receipt$/;
const orderPrepareMultiReceiptRoute = "/api/purchasing/supplier-orders/prepare-multi-receipt";

export interface SupplierOrdersExtras {
  application?: AggregatorApplication;
  supplierCounterparties?: SupplierCounterparties;
  importedSupplierOrders?: ImportedSupplierOrders;
  beginForeground?: () => (() => void) | undefined;
}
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
  readActor?: () => SupplierOrdersActor | null,
  extras?: SupplierOrdersExtras): Promise<void> {
  response.setHeader("Cache-Control", "no-store");

  // --- Supplier Counterparty Mappings (for Import from Aggregator) ---
  if (url.pathname === orderCounterpartiesRoute) {
    if (request.method !== "GET") {
      response.setHeader("Allow", "GET");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    if (!recheckAccess()) return;
    serveJson(response, 200, { counterparties: extras?.supplierCounterparties?.list() ?? [] });
    return;
  }

  // --- New Supplier Order Template ---
  if (url.pathname === orderNewRoute) {
    if (request.method !== "GET") {
      response.setHeader("Allow", "GET");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      const result = await service.loadSupplierOrders({ view: "newOrder" }, controller.signal);
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      if (result.view !== "newOrder") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует шаблону заказа.");
      serveJson(response, 200, result);
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError) serveJson(response, error.statusCode, { code: error.code, message: error.message });
      else { reportError(); serveJson(response, 500, { message: "Не удалось подготовить новый заказ поставщику." }); }
    } finally { response.removeListener("close", abort); }
    return;
  }

  // --- Full Save / Post Supplier Order (including cancelled lines) ---
  if (url.pathname === orderSaveRoute) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      const body = await readJsonBody(request, 512 * 1024);
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      const actor = resolveActor(readActor);
      const input = parseSaveSupplierOrderInput(body);
      const result = await service.loadSupplierOrders({
        view: "saveOrder",
        ...input,
        userId: actor.userId,
        userName: actor.userName,
        actionId: randomUUID(),
      }, controller.signal);
      if (response.destroyed) return;
      if (result.view !== "saveOrder") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует сохранению заказа.");
      if (!result.ok) {
        serveJson(response, 400, { code: "supplier_order_save_failed", message: result.error || "Не удалось сохранить заказ поставщику." });
        return;
      }
      serveJson(response, 200, {
        ok: true,
        orderId: result.orderId,
        posted: result.posted,
        warning: result.warning,
        ...(result.order ? { order: attachOrderGrantsAndNotes(result.order, notes, ownerId) } : {}),
      });
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { code: error instanceof NomenclatureError ? error.code : "invalid_body", message: error.message });
      } else { reportError(); serveJson(response, 500, { message: "Не удалось сохранить заказ поставщику." }); }
    } finally { response.removeListener("close", abort); }
    return;
  }

  // --- Prepare Multi-Order Receipt Picker ("Собрать приходную по подбору из заказов") ---
  if (url.pathname === orderPrepareMultiReceiptRoute) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      const body = await readJsonBody(request, 64 * 1024) as { ids?: unknown };
      if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 100) {
        throw new NomenclatureError(400, "invalid_request", "Выберите от 1 до 100 заказов поставщику.");
      }
      const ids = [...new Set(body.ids.map((raw) => parseUuid(raw)))];
      const result = await service.loadSupplierOrders({ view: "prepareMultiReceipt", ids }, controller.signal);
      if (response.destroyed) return;
      if (result.view !== "prepareMultiReceipt") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует подбору приходной.");
      serveJson(response, 200, result);
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError) serveJson(response, error.statusCode, { code: error.code, message: error.message });
      else if (error instanceof RequestBodyError) serveJson(response, error.statusCode, { message: error.message });
      else { reportError(); serveJson(response, 500, { message: "Не удалось загрузить товары заказов поставщику." }); }
    } finally { response.removeListener("close", abort); }
    return;
  }

  // --- Prepare Receipt Draft from Supplier Order ("Создать на основании -> Приходная накладная") ---
  const prepareReceiptMatch = orderPrepareReceiptRoute.exec(url.pathname);
  if (prepareReceiptMatch) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      const id = parseUuid(prepareReceiptMatch[1]);
      const result = await service.loadSupplierOrders({ view: "prepareReceipt", id }, controller.signal);
      if (response.destroyed) return;
      if (result.view !== "prepareReceipt") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует подготовке приходной.");
      serveJson(response, 200, result);
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError) serveJson(response, error.statusCode, { code: error.code, message: error.message });
      else { reportError(); serveJson(response, 500, { message: "Не удалось подготовить приходную накладную." }); }
    } finally { response.removeListener("close", abort); }
    return;
  }

  // --- Reconcile Active 1C Supplier Orders vs Aggregator Supplier Histories ("Выполнить проверку") ---
  if (url.pathname === orderReconcileRoute) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      const body = await readJsonBody(request, 16 * 1024);
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      if (!extras?.application || !extras?.supplierCounterparties) {
        throw new NomenclatureError(503, "reconcile_unavailable", "Сервис сверки заказов недоступен.");
      }
      const raw = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      const from = typeof raw.from === "string" ? raw.from.trim() : "";
      const to = typeof raw.to === "string" ? raw.to.trim() : "";
      if (!validCalendarDate(from) || !validCalendarDate(to) || to < from) {
        throw new NomenclatureError(400, "invalid_period", "Укажите корректный период сверки.");
      }
      const daysDiff = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
      if (daysDiff > 92) {
        throw new NomenclatureError(400, "invalid_period", "Укажите период сверки от одного до 93 дней.");
      }
      const counterpartyIds = getReconciliationCounterpartyIds(extras.application, extras.supplierCounterparties);
      if (!counterpartyIds.length) {
        serveJson(response, 200, { documentCount: 0, from, to, sources: [], sourcesRead: 0, warnings: [], rows: [] });
        return;
      }
      const oneCData = await service.loadSupplierOrders({ view: "reconcileData", from, to, counterpartyIds }, controller.signal);
      if (response.destroyed) return;
      if (oneCData.view !== "reconcileData") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует данным сверки.");
      const output = await runReconciliationForInput(
        { all: true, from, to, scopeIds: counterpartyIds, counterparties: oneCData.counterparties },
        extras.application,
        extras.supplierCounterparties,
        extras.beginForeground ?? (() => undefined),
        () => reportError(),
        controller.signal,
      );
      if (response.destroyed) return;
      serveJson(response, 200, { documentCount: oneCData.documentCount, from, to, ...output });
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { code: error instanceof NomenclatureError ? error.code : "invalid_body", message: error.message });
      } else { reportError(); serveJson(response, 500, { message: "Не удалось выполнить проверку заказов поставщикам." }); }
    } finally { response.removeListener("close", abort); }
    return;
  }

  // --- Check Existing Supplier Orders in SQLite + 1C (including manually created 1C orders) ---
  if (url.pathname === orderImportCheckExistingRoute) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      const body = await readJsonBody(request, 2 * 1024 * 1024);
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      const raw = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      const from = typeof raw.from === "string" ? raw.from.trim() : "";
      const to = typeof raw.to === "string" ? raw.to.trim() : "";
      if (!validCalendarDate(from) || !validCalendarDate(to) || to < from) {
        throw new NomenclatureError(400, "invalid_period", "Укажите корректный период проверки.");
      }
      const daysDiff = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
      if (daysDiff > 92) {
        throw new NomenclatureError(400, "invalid_period", "Период проверки не может превышать 93 дня.");
      }
      if (!Array.isArray(raw.orders) || raw.orders.length > 1000) {
        throw new NomenclatureError(400, "invalid_orders", "Некорректный список заказов для проверки.");
      }
      const parsedOrders: ImportCheckOrder[] = [];
      for (const entry of raw.orders) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const o = entry as Record<string, unknown>;
        const id = parseUuid(o.id);
        const counterpartyId = parseUuid(o.counterpartyId);
        const date = typeof o.date === "string" && validCalendarDate(o.date.slice(0, 10)) ? o.date.slice(0, 10) : "";
        const rawItems = Array.isArray(o.items) ? o.items.slice(0, 500) : [];
        const items = [];
        for (const it of rawItems) {
          if (!it || typeof it !== "object" || Array.isArray(it)) continue;
          const x = it as Record<string, unknown>;
          const qty = typeof x.quantity === "number" && Number.isFinite(x.quantity) ? x.quantity : 0;
          if (!(qty > 0)) continue;
          items.push({
            article: typeof x.article === "string" ? x.article.slice(0, 128) : "",
            brand: typeof x.brand === "string" ? x.brand.slice(0, 128) : "",
            quantity: qty,
          });
        }
        parsedOrders.push({ id, counterpartyId, date, items });
      }
      let evaluations = extras?.importedSupplierOrders
        ? extras.importedSupplierOrders.evaluateOrders(parsedOrders)
        : parsedOrders.map((o) => ({ id: o.id.toLowerCase(), status: "new" as const, remainingItems: [], importedItemsCount: 0 }));
      const evalById = new Map(evaluations.map((e) => [e.id, e]));
      const fullyRegistryIds = evaluations.filter((e) => e.status === "imported" || e.status === "legacy").map((e) => e.id);
      const legacyIds = evaluations.filter((e) => e.status === "legacy").map((e) => e.id);
      const unimportedOrders = parsedOrders.filter((o) => {
        const st = evalById.get(o.id.toLowerCase())?.status ?? "new";
        return st === "new";
      });
      const trackedIds = [...new Set(
        evaluations
          .filter((e) => e.status === "imported" || e.status === "legacy" || e.status === "partial")
          .map((e) => e.id),
      )];
      const orderIdsToQueryOnec = [...new Set(parsedOrders.map((o) => o.id))];
      const counterpartyIds = [...new Set(
        unimportedOrders
          .filter((o) => o.items.length > 0)
          .map((o) => o.counterpartyId),
      )];

      let existingInOnecIds: string[] = [];
      let matchedInOnecIds: string[] = [];
      let onecChecked = false;
      if ((counterpartyIds.length > 0 || orderIdsToQueryOnec.length > 0) && service.state().online) {
        try {
          const oneCData = await service.loadSupplierOrders(
            {
              view: "reconcileData",
              from,
              to,
              counterpartyIds,
              includeCompleted: true,
              orderIds: orderIdsToQueryOnec,
            },
            AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]),
          );
          if (!response.destroyed && oneCData.view === "reconcileData") {
            if (Array.isArray(oneCData.existingOrderItems) && oneCData.existingOrderItems.length > 0 && extras?.importedSupplierOrders) {
              extras.importedSupplierOrders.recordImportedOrderItems(
                oneCData.existingOrderItems.map((entry) => ({
                  orderId: entry.id,
                  items: entry.items,
                })),
                { mode: "replace", onlyIfUntracked: true },
              );
            } else if (oneCData.existingOrderItems === undefined && legacyIds.length > 0 && extras?.importedSupplierOrders) {
              const toFetch = legacyIds.slice(0, 20);
              const fetchedRecords: { orderId: string; items: { article: string; brand: string; quantity: number }[] }[] = [];
              for (let i = 0; i < toFetch.length && !response.destroyed; i += 4) {
                const chunk = toFetch.slice(i, i + 4);
                const results = await Promise.allSettled(
                  chunk.map((id) => service.loadSupplierOrders({ view: "order", id }, AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]))),
                );
                for (let j = 0; j < results.length; j += 1) {
                  const res = results[j]!;
                  if (res.status !== "fulfilled" || res.value.view !== "order" || !res.value.order) continue;
                  const doc = res.value.order;
                  if (doc.deletionMark) continue;
                  const docItems = (doc.products || [])
                    .filter((p) => !p.cancelled && Number(p.quantity) > 0 && p.article)
                    .map((p) => ({ article: p.article, brand: "", quantity: Number(p.quantity) }));
                  fetchedRecords.push({ orderId: chunk[j]!, items: docItems });
                }
              }
              if (fetchedRecords.length) {
                extras.importedSupplierOrders.recordImportedOrderItems(fetchedRecords, { mode: "replace", onlyIfUntracked: true });
              }
            }
            if (Array.isArray(oneCData.existingIds)) {
              existingInOnecIds = oneCData.existingIds.map((id) => id.toLowerCase());
              const existingSet = new Set(existingInOnecIds);
              if (extras?.importedSupplierOrders) {
                const deletedInOnec = trackedIds.filter((id) => !existingSet.has(id));
                if (deletedInOnec.length) {
                  extras.importedSupplierOrders.unmarkImported(deletedInOnec);
                }
                if (existingInOnecIds.length) {
                  extras.importedSupplierOrders.markImported(existingInOnecIds);
                }
              }
            }
            if (extras?.importedSupplierOrders) {
              evaluations = extras.importedSupplierOrders.evaluateOrders(parsedOrders);
            }
            const knownImportedOrPartial = new Set(
              evaluations
                .filter((e) => e.status === "imported" || e.status === "legacy" || e.status === "partial")
                .map((e) => e.id),
            );
            matchedInOnecIds = matchOrdersAgainstOnecReconcile(
              parsedOrders,
              knownImportedOrPartial,
              oneCData.counterparties,
              from,
              to,
            );
            onecChecked = true;
          }
        } catch {
          // Graceful fallback to SQLite registry if 1C is busy or unavailable.
        }
      }
      if (response.destroyed) return;
      const finalFullyImportedRegistryIds = evaluations
        .filter((e) => e.status === "imported" || e.status === "legacy")
        .map((e) => e.id);
      const partialOrders = evaluations
        .filter((e) => e.status === "partial")
        .map((e) => ({
          id: e.id,
          remainingItems: e.remainingItems,
          importedItemsCount: e.importedItemsCount,
        }));
      const partialIdSet = new Set(partialOrders.map((p) => p.id));
      const existingNotPartial = existingInOnecIds.filter((id) => !partialIdSet.has(id));
      const importedIds = [...new Set([...finalFullyImportedRegistryIds, ...existingNotPartial, ...matchedInOnecIds])];
      serveJson(response, 200, {
        importedIds,
        partialOrders,
        registryIds: fullyRegistryIds,
        existingInOnecIds: existingNotPartial,
        matchedInOnecIds,
        onecChecked,
      });
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { code: error instanceof NomenclatureError ? error.code : "invalid_body", message: error.message });
      } else { reportError(); serveJson(response, 500, { message: "Не удалось проверить заказы в 1С." }); }
    } finally { response.removeListener("close", abort); }
    return;
  }

  // --- Import Aggregator Orders into 1C ("Добавить из агрегатора") ---
  if (url.pathname === orderImportPrepareRoute || url.pathname === orderImportCommitRoute) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      const body = await readJsonBody(request, 2 * 1024 * 1024);
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      if (url.pathname === orderImportPrepareRoute) {
        const input = parseSupplierOrderImportPrepareInput(body);
        const result = await service.loadSupplierOrders({ view: "importPrepare", orders: input.orders }, controller.signal);
        if (response.destroyed) return;
        if (result.view !== "importPrepare") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует подготовке импорта.");
        if (result.alreadyCreatedIds.length && extras?.importedSupplierOrders) {
          extras.importedSupplierOrders.markImported(result.alreadyCreatedIds);
        }
        serveJson(response, 200, result);
      } else {
        const actor = resolveActor(readActor);
        const input = parseSupplierOrderImportCommitInput(body);
        const result = await service.loadSupplierOrders({
          view: "importCommit",
          orders: input.orders,
          userId: actor.userId,
          userName: actor.userName,
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return;
        if (result.view !== "importCommit") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует импорту заказов.");
        if (result.importedIds.length && extras?.importedSupplierOrders) {
          extras.importedSupplierOrders.markImported(result.importedIds);
          const createdIdSet = new Set(result.created.map((c) => c.id.toLowerCase()));
          const itemRecords = input.orders
            .filter((ord) => createdIdSet.has(ord.id.toLowerCase()))
            .map((ord) => ({
              orderId: ord.baseOrderId || ord.id,
              ...(ord.baseOrderId && ord.baseOrderId.toLowerCase() !== ord.id.toLowerCase() ? { deltaOrderId: ord.id } : {}),
              items: ord.items.map((it) => ({
                article: it.article,
                brand: it.brand,
                quantity: it.quantity,
              })),
            }));
          if (itemRecords.length) {
            extras.importedSupplierOrders.recordImportedOrderItems(itemRecords, { mode: "add" });
          }
        }
        serveJson(response, 200, result);
      }
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { code: error instanceof NomenclatureError ? error.code : "invalid_body", message: error.message });
      } else { reportError(); serveJson(response, 500, { message: "Не удалось импортировать заказы из агрегатора." }); }
    } finally { response.removeListener("close", abort); }
    return;
  }

  // --- Batch Set State for Supplier Orders ("ПКМ -> Установить состояние") ---
  if (url.pathname === orderBatchStateRoute) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    const started = performance.now();
    try {
      const body = await readJsonBody(request, 64 * 1024);
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      const actor = resolveActor(readActor);
      const input = parseSupplierOrderBatchSetStateInput(body);
      const result = await service.loadSupplierOrders({
        view: "batchSetState",
        ids: input.ids,
        completionVariant: input.completionVariant,
        userId: actor.userId,
        userName: actor.userName,
        actionId: randomUUID(),
      }, controller.signal);
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      if (result.view !== "batchSetState") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует смене состояния заказов.");
      response.setHeader("Server-Timing", `supplier-orders;dur=${(performance.now() - started).toFixed(1)};desc="batchSetState"`);
      serveJson(response, 200, { updated: result.updated, errors: result.errors });
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { code: error instanceof NomenclatureError ? error.code : "invalid_body", message: error.message });
      } else { reportError(); serveJson(response, 500, { message: "Не удалось изменить состояние заказов поставщикам." }); }
    } finally { response.removeListener("close", abort); }
    return;
  }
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

  if (url.pathname === orderProductCreateRoute) {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    const started = performance.now();
    try {
      if (url.search) throw new NomenclatureError(400, "invalid_supplier_orders", "Некорректные параметры запроса.");
      const input = parseCreateProductInput(await readJsonBody(request, 16 * 1024));
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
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
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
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
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, {
          code: error instanceof NomenclatureError ? error.code : "invalid_body",
          message: error.message,
        });
      } else {
        reportError();
        serveJson(response, 500, { message: "Не удалось создать номенклатуру." });
      }
    } finally { response.removeListener("close", abort); }
    return;
  }

  if (url.pathname === orderBrandsRoute) {
    if (request.method !== "GET" && request.method !== "POST") {
      response.setHeader("Allow", "GET, POST");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      if (request.method === "GET") {
        const result = await service.loadProductEdit(parseBrandSearchRequest(url.searchParams), controller.signal);
        if (response.destroyed) return;
        if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
        if (result.action !== "brands") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует списку брендов.");
        serveJson(response, 200, { items: result.items });
      } else {
        const input = parseCreateBrandInput(await readJsonBody(request, 16 * 1024));
        if (response.destroyed) return;
        if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
        const result = await service.loadProductEdit({
          action: "createBrand",
          name: input.name,
          synonyms: input.synonyms,
          normalizeName: input.normalizeName,
          actionId: randomUUID(),
        }, controller.signal);
        if (response.destroyed) return;
        if (result.action !== "createBrand") throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует созданию бренда.");
        if (!result.ok || !result.brand) {
          serveJson(response, 400, { code: "create_brand_failed", message: result.error || "Не удалось создать бренд." });
        } else {
          serveJson(response, 201, { brand: result.brand });
        }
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
        serveJson(response, 500, { message: "Не удалось обработать запрос брендов." });
      }
    } finally { response.removeListener("close", abort); }
    return;
  }

  if (url.pathname === orderCategoriesRoute || url.pathname === orderCategoryRulesRoute) {
    if (request.method !== "GET") {
      response.setHeader("Allow", "GET");
      serveJson(response, 405, { message: "Метод не поддерживается." });
      return;
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once("close", abort);
    try {
      const action = url.pathname === orderCategoriesRoute ? "categories" : "categoryRules";
      const result = await service.loadProductEdit({ action }, controller.signal);
      if (response.destroyed) return;
      if (!recheckAccess()) throw new NomenclatureError(403, "forbidden", "Нет доступа к закупкам.");
      if (result.action === "categories") serveJson(response, 200, { items: result.items });
      else if (result.action === "categoryRules") serveJson(response, 200, { rules: result.rules });
      else throw new NomenclatureError(503, "stock_failed", "Ответ 1С не соответствует запросу категорий.");
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof NomenclatureError) serveJson(response, error.statusCode, { code: error.code, message: error.message });
      else { reportError(); serveJson(response, 500, { message: "Не удалось загрузить категории." }); }
    } finally { response.removeListener("close", abort); }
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
