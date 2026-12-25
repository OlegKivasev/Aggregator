import type { IncomingMessage, ServerResponse } from "node:http";
import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import type { NomenclatureService } from "../nomenclature/nomenclature-service.ts";
import type {
  ImportedOrderItemInput,
  ImportedOrderItemsRecord,
  ImportedSupplierOrders,
  OrderItemCheckInput,
  PartialOrderSummary,
} from "../purchasing/imported-supplier-orders.ts";
import { readJsonBody, RequestBodyError } from "./request-body.ts";
import { serveJson } from "./responses.ts";

export const importedSupplierOrdersIntegrationPath = "/api/integration/1c/nomenclature/imported-supplier-orders";
export const importedSupplierOrdersCheckPath = "/api/order-history/imported-orders/check";

function parseOrderIdArray(value: unknown, maxCount: number, fieldName: string): string[] {
  if (!Array.isArray(value) || value.length > maxCount) {
    throw new NomenclatureError(400, "invalid_order_ids", `Поле ${fieldName} должно быть массивом до ${maxCount} идентификаторов.`);
  }
  const result: string[] = [];
  for (const item of value) {
    result.push(parseUuid(item));
  }
  return result;
}

function parseItemList(value: unknown, maxItems = 500): ImportedOrderItemInput[] {
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new NomenclatureError(400, "invalid_order_items", "Некорректный список позиций заказа.");
  }
  const items: ImportedOrderItemInput[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const qty = typeof item.quantity === "number" && Number.isFinite(item.quantity) ? item.quantity : 0;
    if (!(qty > 0) || qty > 1e6) continue;
    items.push({
      article: typeof item.article === "string" ? item.article.slice(0, 128) : "",
      brand: typeof item.brand === "string" ? item.brand.slice(0, 128) : "",
      quantity: qty,
    });
  }
  return items;
}

function parseOrderDetails(value: unknown): ImportedOrderItemsRecord[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 200) {
    throw new NomenclatureError(400, "invalid_order_details", "Некорректные детали перенесённых заказов.");
  }
  const records: ImportedOrderItemsRecord[] = [];
  for (const raw of value) {
    const entry = objectFields(raw, ["id", "baseOrderId", "items"]);
    const id = parseUuid(entry.id);
    const baseOrderId = typeof entry.baseOrderId === "string" && entry.baseOrderId.trim()
      ? parseUuid(entry.baseOrderId)
      : "";
    const items = parseItemList(entry.items, 500);
    records.push({
      orderId: baseOrderId || id,
      ...(baseOrderId && baseOrderId !== id ? { deltaOrderId: id } : {}),
      items,
    });
  }
  return records;
}

function parseCheckOrders(value: unknown): OrderItemCheckInput[] {
  if (!Array.isArray(value) || value.length > 500) {
    throw new NomenclatureError(400, "invalid_orders", "Поле orders должно быть массивом до 500 заказов.");
  }
  const orders: OrderItemCheckInput[] = [];
  for (const raw of value) {
    const entry = objectFields(raw, ["id", "items"]);
    const id = parseUuid(entry.id);
    const items = parseItemList(entry.items, 500);
    orders.push({ id, items });
  }
  return orders;
}

function todayIsoDay(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function serveImportedSupplierOrdersIntegration(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  nomenclature: NomenclatureService,
  importedOrders: ImportedSupplierOrders,
  reportError: () => void,
): Promise<boolean> {
  if (url.pathname !== importedSupplierOrdersIntegrationPath) return false;
  response.setHeader("Cache-Control", "no-store");
  try {
    const token = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(request.headers.authorization ?? "")?.[1];
    nomenclature.authenticate(token);
    if (url.search) throw new NomenclatureError(400, "query", "Неизвестные параметры запроса.");
    if (request.method !== "POST") throw new NomenclatureError(405, "method", "Метод не поддерживается.");
    if (request.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
      throw new NomenclatureError(415, "content_type", "Требуется Content-Type: application/json.");
    }
    const { orderIds, orderDetails } = objectFields(await readJsonBody(request, 512 * 1024), ["orderIds", "orderDetails"]);
    const parsed = parseOrderIdArray(orderIds, 200, "orderIds");
    if (!parsed.length) {
      throw new NomenclatureError(400, "empty_order_ids", "Передайте хотя бы один идентификатор заказа.");
    }
    const details = parseOrderDetails(orderDetails);
    const saved = importedOrders.markImported(parsed);
    if (details.length) {
      importedOrders.recordImportedOrderItems(details, { mode: "add" });
    }
    if (!response.destroyed) serveJson(response, 200, { ok: true, importedIds: saved });
  } catch (error) {
    if (!response.destroyed) {
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { message: error.message });
      } else {
        reportError();
        serveJson(response, 500, { message: "Не удалось сохранить отметку о переносе заказов в 1С." });
      }
    }
  }
  return true;
}

export async function serveImportedSupplierOrdersCheck(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  importedOrders: ImportedSupplierOrders,
  reportError: () => void,
  nomenclature?: NomenclatureService,
): Promise<boolean> {
  if (url.pathname !== importedSupplierOrdersCheckPath) return false;
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    serveJson(response, 405, { message: "Метод не поддерживается." });
    return true;
  }
  if (url.search) {
    serveJson(response, 400, { message: "Неизвестные параметры запроса." });
    return true;
  }
  try {
    const body = objectFields(await readJsonBody(request, 1024 * 1024), ["ids", "orders"]);
    if (body.orders !== undefined) {
      const orders = parseCheckOrders(body.orders);
      let evaluations = importedOrders.evaluateOrders(orders);

      // Reconcile tracked orders (imported, legacy, partial) against 1C when online:
      // 1) If a supplier order was marked for deletion or deleted in 1C, unmark it so it can be re-imported.
      // 2) Backfill legacy orders (imported before item-level tracking) from 1C once.
      const trackedIds = [...new Set(
        evaluations
          .filter((e) => e.status === "imported" || e.status === "legacy" || e.status === "partial")
          .map((e) => e.id),
      )];
      const legacyIds = [...new Set(evaluations.filter((e) => e.status === "legacy").map((e) => e.id))];
      if (trackedIds.length && nomenclature?.state().online) {
        try {
          const today = todayIsoDay();
          const oneCData = await nomenclature.loadSupplierOrders(
            {
              view: "reconcileData",
              from: today,
              to: today,
              counterpartyIds: [],
              includeCompleted: true,
              orderIds: trackedIds,
            },
            AbortSignal.timeout(20_000),
          );
          let changedInRegistry = false;
          if (!response.destroyed && oneCData.view === "reconcileData") {
            if (Array.isArray(oneCData.existingIds)) {
              const existingSet = new Set(oneCData.existingIds.map((id) => id.toLowerCase()));
              const deletedInOnec = trackedIds.filter((id) => !existingSet.has(id));
              if (deletedInOnec.length) {
                const removed = importedOrders.unmarkImported(deletedInOnec);
                if (removed.length) changedInRegistry = true;
              }
            }
            if (Array.isArray(oneCData.existingOrderItems)) {
              if (oneCData.existingOrderItems.length) {
                importedOrders.recordImportedOrderItems(
                  oneCData.existingOrderItems.map((entry) => ({
                    orderId: entry.id,
                    items: entry.items,
                  })),
                  { mode: "replace", onlyIfUntracked: true },
                );
                changedInRegistry = true;
              }
            } else if (oneCData.existingOrderItems === undefined && legacyIds.length) {
              // Fallback for older 1C worker (before existingOrderItems support): read each legacy order once via view="order".
              const toFetch = legacyIds.slice(0, 20);
              const fetchedRecords: ImportedOrderItemsRecord[] = [];
              const concurrency = 4;
              for (let i = 0; i < toFetch.length && !response.destroyed; i += concurrency) {
                const chunk = toFetch.slice(i, i + concurrency);
                const results = await Promise.allSettled(
                  chunk.map((id) => nomenclature.loadSupplierOrders({ view: "order", id }, AbortSignal.timeout(10_000))),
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
                importedOrders.recordImportedOrderItems(fetchedRecords, { mode: "replace", onlyIfUntracked: true });
                changedInRegistry = true;
              }
            }
          }
          if (changedInRegistry && !response.destroyed) {
            evaluations = importedOrders.evaluateOrders(orders);
          }
        } catch {
          // Graceful fallback: keep SQLite state when 1C is busy/offline.
        }
      }

      const importedIds: string[] = [];
      const partialOrders: PartialOrderSummary[] = [];
      for (const ev of evaluations) {
        if (ev.status === "imported" || ev.status === "legacy") {
          importedIds.push(ev.id);
        } else if (ev.status === "partial") {
          partialOrders.push({
            id: ev.id,
            remainingItems: ev.remainingItems,
            importedItemsCount: ev.importedItemsCount,
          });
        }
      }
      if (!response.destroyed) serveJson(response, 200, { importedIds, partialOrders });
      return true;
    }

    const parsed = parseOrderIdArray(body.ids, 500, "ids");
    const importedIds = importedOrders.filterImported(parsed);
    if (!response.destroyed) serveJson(response, 200, { importedIds });
  } catch (error) {
    if (!response.destroyed) {
      if (error instanceof NomenclatureError || error instanceof RequestBodyError) {
        serveJson(response, error.statusCode, { message: error.message });
      } else {
        reportError();
        serveJson(response, 500, { message: "Не удалось проверить статус переноса заказов в 1С." });
      }
    }
  }
  return true;
}
