import { EventEmitter } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { canonicalArticleKey, compactArticleKey } from "../article-search-variants.ts";

const EPSILON = 1e-6;

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export interface ImportedOrderItemInput {
  article: string;
  brand?: string;
  quantity: number;
}

export interface ImportedOrderItemsRecord {
  orderId: string;
  deltaOrderId?: string;
  items: readonly ImportedOrderItemInput[];
}

export interface OrderItemCheckInput {
  id: string;
  items: readonly ImportedOrderItemInput[];
}

export interface RemainingOrderItem {
  index: number;
  quantity: number;
}

export interface OrderImportEvaluation {
  id: string;
  status: "new" | "legacy" | "partial" | "imported";
  remainingItems: RemainingOrderItem[];
  importedItemsCount: number;
}

export interface PartialOrderSummary {
  id: string;
  remainingItems: RemainingOrderItem[];
  importedItemsCount: number;
}

function consumeFromPool(
  pool: Map<string, Map<string, number>>,
  artKey: string,
  brandKey: string,
  requestedQty: number,
): number {
  if (!artKey || !(requestedQty > EPSILON)) return requestedQty;
  const brands = pool.get(artKey);
  if (!brands || !brands.size) return requestedQty;

  let remaining = requestedQty;
  const take = (key: string) => {
    if (!(remaining > EPSILON)) return;
    const avail = brands.get(key) ?? 0;
    if (!(avail > EPSILON)) return;
    const used = Math.min(avail, remaining);
    const left = avail - used;
    if (left <= EPSILON) brands.delete(key);
    else brands.set(key, left);
    remaining -= used;
  };

  // 1. Exact article + brand match
  take(brandKey);
  // 2. Empty brand fallback (either side missing brand)
  if (remaining > EPSILON && brandKey !== "") {
    take("");
  } else if (remaining > EPSILON && brandKey === "") {
    for (const key of [...brands.keys()]) {
      take(key);
      if (!(remaining > EPSILON)) break;
    }
  }
  // 3. Single remaining brand bucket for the same canonical article (handles brand aliases like LADA vs АВТОВАЗ)
  if (remaining > EPSILON && brands.size === 1) {
    const [onlyKey] = brands.keys();
    if (onlyKey !== undefined) take(onlyKey);
  }

  return remaining <= EPSILON ? 0 : roundQty(remaining);
}

export class ImportedSupplierOrders {
  private readonly database: DatabaseSync;
  private readonly changes = new EventEmitter().setMaxListeners(100);

  constructor(path: string) {
    this.database = new DatabaseSync(path);
    try {
      this.database.exec(`PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS imported_supplier_orders (
          order_id TEXT PRIMARY KEY,
          imported_at TEXT NOT NULL
        ) STRICT, WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS imported_supplier_order_snapshots (
          order_id TEXT PRIMARY KEY,
          updated_at TEXT NOT NULL
        ) STRICT, WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS imported_supplier_order_items (
          order_id TEXT NOT NULL,
          article_key TEXT NOT NULL,
          brand_key TEXT NOT NULL,
          quantity REAL NOT NULL,
          PRIMARY KEY (order_id, article_key, brand_key)
        ) STRICT, WITHOUT ROWID;`);
    } catch (error) {
      this.database.close();
      throw error;
    }
  }

  close(): void {
    this.database.close();
  }

  markImported(orderIds: readonly string[]): string[] {
    const unique = [...new Set(orderIds.map((id) => id.toLowerCase()))];
    if (!unique.length) return [];
    const now = new Date().toISOString();
    const added: string[] = [];
    const statement = this.database.prepare(
      "INSERT OR IGNORE INTO imported_supplier_orders (order_id, imported_at) VALUES (?, ?)",
    );
    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const id of unique) {
        const result = statement.run(id, now);
        if (result.changes > 0) added.push(id);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    if (added.length && this.changes.listenerCount("imported")) {
      this.changes.emit("imported", added);
    }
    return unique;
  }

  unmarkImported(orderIds: readonly string[]): string[] {
    const unique = [...new Set(orderIds.map((id) => id.toLowerCase()))];
    if (!unique.length) return [];
    const removed: string[] = [];
    const delOrder = this.database.prepare("DELETE FROM imported_supplier_orders WHERE order_id = ?");
    const delSnap = this.database.prepare("DELETE FROM imported_supplier_order_snapshots WHERE order_id = ?");
    const delItems = this.database.prepare("DELETE FROM imported_supplier_order_items WHERE order_id = ?");
    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const id of unique) {
        const r1 = delOrder.run(id);
        const r2 = delSnap.run(id);
        const r3 = delItems.run(id);
        if (r1.changes > 0 || r2.changes > 0 || r3.changes > 0) removed.push(id);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    if (removed.length && this.changes.listenerCount("imported")) {
      this.changes.emit("imported", removed);
    }
    return removed;
  }

  recordImportedOrderItems(
    entries: readonly ImportedOrderItemsRecord[],
    options: { mode?: "add" | "replace"; onlyIfUntracked?: boolean } = {},
  ): string[] {
    if (!entries.length) return [];
    const mode = options.mode ?? "add";
    const onlyIfUntracked = Boolean(options.onlyIfUntracked);
    const now = new Date().toISOString();
    const touched = new Set<string>();
    const emitted = new Set<string>();

    const insertOrder = this.database.prepare(
      "INSERT OR IGNORE INTO imported_supplier_orders (order_id, imported_at) VALUES (?, ?)",
    );
    const hasSnapshot = this.database.prepare(
      "SELECT 1 AS present FROM imported_supplier_order_snapshots WHERE order_id = ?",
    );
    const upsertSnapshot = this.database.prepare(
      "INSERT INTO imported_supplier_order_snapshots (order_id, updated_at) VALUES (?, ?) ON CONFLICT(order_id) DO UPDATE SET updated_at = excluded.updated_at",
    );
    const deleteItems = this.database.prepare(
      "DELETE FROM imported_supplier_order_items WHERE order_id = ?",
    );
    const addItem = this.database.prepare(
      `INSERT INTO imported_supplier_order_items (order_id, article_key, brand_key, quantity)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(order_id, article_key, brand_key) DO UPDATE SET quantity = quantity + excluded.quantity`,
    );

    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const entry of entries) {
        const orderId = entry.orderId.toLowerCase();
        const deltaOrderId = entry.deltaOrderId ? entry.deltaOrderId.toLowerCase() : "";
        touched.add(orderId);
        if (deltaOrderId) touched.add(deltaOrderId);

        const r1 = insertOrder.run(orderId, now);
        if (r1.changes > 0) emitted.add(orderId);
        if (deltaOrderId && deltaOrderId !== orderId) {
          const r2 = insertOrder.run(deltaOrderId, now);
          if (r2.changes > 0) emitted.add(deltaOrderId);
        }

        if (onlyIfUntracked && hasSnapshot.get(orderId)) {
          continue;
        }

        if (mode === "replace") {
          deleteItems.run(orderId);
        }

        // Aggregate normalized items inside this record before writing
        const aggregated = new Map<string, { articleKey: string; brandKey: string; quantity: number }>();
        for (const item of entry.items) {
          const qty = Number(item.quantity);
          if (!Number.isFinite(qty) || !(qty > EPSILON)) continue;
          const articleKey = canonicalArticleKey(item.article);
          if (!articleKey) continue;
          const brandKey = compactArticleKey(item.brand ?? "");
          const key = `${articleKey}\0${brandKey}`;
          const existing = aggregated.get(key);
          if (existing) existing.quantity = roundQty(existing.quantity + qty);
          else aggregated.set(key, { articleKey, brandKey, quantity: roundQty(qty) });
        }

        for (const row of aggregated.values()) {
          addItem.run(orderId, row.articleKey, row.brandKey, row.quantity);
        }
        upsertSnapshot.run(orderId, now);
        if (mode === "add" && aggregated.size > 0) {
          emitted.add(orderId);
        }
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }

    if (emitted.size && this.changes.listenerCount("imported")) {
      this.changes.emit("imported", [...emitted]);
    }
    return [...touched];
  }

  filterImported(orderIds: readonly string[]): string[] {
    const unique = [...new Set(orderIds.map((id) => id.toLowerCase()))];
    if (!unique.length) return [];
    const placeholders = unique.map(() => "?").join(", ");
    const rows = this.database
      .prepare(`SELECT order_id FROM imported_supplier_orders WHERE order_id IN (${placeholders})`)
      .all(...unique) as { order_id: string }[];
    return rows.map((row) => row.order_id);
  }

  evaluateOrders(orders: readonly OrderItemCheckInput[]): OrderImportEvaluation[] {
    if (!orders.length) return [];
    const uniqueIds = [...new Set(orders.map((o) => o.id.toLowerCase()))];
    const placeholders = uniqueIds.map(() => "?").join(", ");

    const importedRows = this.database
      .prepare(`SELECT order_id FROM imported_supplier_orders WHERE order_id IN (${placeholders})`)
      .all(...uniqueIds) as { order_id: string }[];
    const importedSet = new Set(importedRows.map((r) => r.order_id));

    if (!importedSet.size) {
      return orders.map((o) => ({
        id: o.id.toLowerCase(),
        status: "new",
        remainingItems: [],
        importedItemsCount: 0,
      }));
    }

    const importedList = [...importedSet];
    const impPlaceholders = importedList.map(() => "?").join(", ");
    const snapshotRows = this.database
      .prepare(`SELECT order_id FROM imported_supplier_order_snapshots WHERE order_id IN (${impPlaceholders})`)
      .all(...importedList) as { order_id: string }[];
    const snapshotSet = new Set(snapshotRows.map((r) => r.order_id));

    const itemsByOrder = new Map<string, { article_key: string; brand_key: string; quantity: number }[]>();
    if (snapshotSet.size) {
      const snapList = [...snapshotSet];
      const snapPlaceholders = snapList.map(() => "?").join(", ");
      const itemRows = this.database
        .prepare(
          `SELECT order_id, article_key, brand_key, quantity
           FROM imported_supplier_order_items
           WHERE order_id IN (${snapPlaceholders})`,
        )
        .all(...snapList) as { order_id: string; article_key: string; brand_key: string; quantity: number }[];
      for (const row of itemRows) {
        let list = itemsByOrder.get(row.order_id);
        if (!list) itemsByOrder.set(row.order_id, list = []);
        list.push(row);
      }
    }

    return orders.map((order) => {
      const id = order.id.toLowerCase();
      if (!importedSet.has(id)) {
        return { id, status: "new", remainingItems: [], importedItemsCount: 0 };
      }
      if (!snapshotSet.has(id)) {
        return { id, status: "legacy", remainingItems: [], importedItemsCount: 0 };
      }

      const pool = new Map<string, Map<string, number>>();
      for (const row of itemsByOrder.get(id) ?? []) {
        if (!(row.quantity > EPSILON)) continue;
        let brands = pool.get(row.article_key);
        if (!brands) pool.set(row.article_key, brands = new Map());
        brands.set(row.brand_key, (brands.get(row.brand_key) ?? 0) + row.quantity);
      }

      const remainingItems: RemainingOrderItem[] = [];
      let coveredItems = 0;
      let validItems = 0;
      for (let i = 0; i < order.items.length; i += 1) {
        const item = order.items[i]!;
        const qty = Number(item.quantity);
        if (!Number.isFinite(qty) || !(qty > EPSILON)) continue;
        validItems += 1;
        const artKey = canonicalArticleKey(item.article);
        const brandKey = compactArticleKey(item.brand ?? "");
        const left = consumeFromPool(pool, artKey, brandKey, qty);
        if (left <= EPSILON) {
          coveredItems += 1;
        } else {
          if (left + EPSILON < qty) coveredItems += 1;
          remainingItems.push({ index: i, quantity: left });
        }
      }

      if (!validItems || !remainingItems.length) {
        return { id, status: "imported", remainingItems: [], importedItemsCount: validItems };
      }
      return {
        id,
        status: "partial",
        remainingItems,
        importedItemsCount: coveredItems,
      };
    });
  }

  subscribe(listener: (orderIds: string[]) => void): (() => void) | null {
    if (this.changes.listenerCount("imported") >= 100) return null;
    this.changes.on("imported", listener);
    return () => this.changes.off("imported", listener);
  }
}
