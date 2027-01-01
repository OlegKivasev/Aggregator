import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { DatabaseSync } from "node:sqlite";
import { NomenclatureError } from "./contract.ts";
import { stockPageSize, type StockPage, type StockResult } from "./stock-contract.ts";
import { defaultStockSort, decodeStockCursor, encodeStockCursor, validateStockSortValue, type StockSort, type StockSortField } from "./stock-sort.ts";
import { stockOptionsKey, type StockOptions } from "./stock-options.ts";
import { validateSupplierOrdersResponse } from "../purchasing/supplier-orders-contract.ts";
import { validateReplacementsResponse } from "./replacements-contract.ts";
import { validateProductEditResponse } from "./product-edit-contract.ts";
import { validatePersonnelResponse } from "../personnel/personnel-contract.ts";
import { validateCertificatesResponse } from "../sales/certificates-contract.ts";
import { validateBatteriesResponse } from "../batteries/batteries-contract.ts";
import { validateRepairStatusChangeResponse } from "../repairs/repair-status-contract.ts";
import { validateCustomersResponse } from "../customers/customers-contract.ts";
import { validateOrderEditResponse } from "../repairs/order-edit-contract.ts";
import type { ProductCardProgress } from "./product-card-contract.ts";

interface Row {
  id: string; cursor: string; query: string; status: string; expires_at: number; lease_id: string | null; result_json: string | null;
  sort_field: StockSortField; sort_direction: "asc" | "desc";
  options: string; min_version: number; priority: number;
}
const ttl = 30_000;
const splitProductTtl = 60_000;
const brandUpdateTtl = 90_000;
const stockRequestTtl = (options?: StockOptions | null): number =>
  options?.productEdit?.action === "updateBrand"
    || options?.productEdit?.action === "bulkOemApply"
    || options?.orderEdit?.action === "inventory" ? brandUpdateTtl
    : options?.productEdit?.action === "splitProduct"
      || options?.productEdit?.action === "mergeProducts"
      || options?.productEdit?.action === "receiptProduct"
      || options?.productEdit?.action === "writeOffProduct"
      || options?.productEdit?.action === "serviceExpenseProduct"
      || options?.productEdit?.action === "createProduct"
      || options?.productEdit?.action === "bulkOilSpecsApply"
      || options?.productEdit?.action === "syncSearchSynonyms"
      || options?.supplierOrders?.view === "updateProduct"
      || options?.supplierOrders?.view === "removeProduct"
      || options?.supplierOrders?.view === "importPrepare"
      || options?.supplierOrders?.view === "importCommit"
      || options?.supplierOrders?.view === "batchSetState"
      || options?.orderEdit?.action === "documents"
      || options?.orderEdit?.action === "rmk"
      || options?.orderEdit?.action === "applyAdminChanges"
      || options?.orderEdit?.action === "saveDrafts"
      || options?.orderEdit?.action === "createWork"
      || options?.personnel?.view === "createSalaryPayout"
      || options?.personnel?.view === "moneyDocumentAction"
      || options?.personnel?.view === "dailyReportSave"
      || options?.personnel?.view === "dailyReportAction" ? splitProductTtl
    : ttl;

export function stockRequiredVersion(query: string, sort: StockSort, options?: StockOptions | null): number {
  const purchase = options?.supplierOrders;
  const view = options?.productCard?.view;
  const barcodeReplacement = options?.replacements?.action === "add" && "barcode" in options.replacements;
  const removeFromAllReplacement = options?.replacements?.action === "remove" && options.replacements.removeFromAll === true;
  const oilEdit = (options?.productEdit?.action === "update" || options?.productEdit?.action === "createProduct")
    && options.productEdit.oilSpecs !== undefined;
  const oilRange = options?.searchMode === "oil" && /[<>]/.test(query);
  const writeOffWithOrders = options?.productEdit?.action === "writeOffProduct"
    && Array.isArray(options.productEdit.orderRemovals)
    && options.productEdit.orderRemovals.length > 0;
  const headerEdit = options?.orderEdit?.action === "headerOptions"
    || (options?.orderEdit?.action === "applyAdminChanges" && options.orderEdit.header !== undefined);
  const edit = options?.orderEdit;
  const extendedProductEdit = options?.productEdit?.action === "update"
    && (options.productEdit.printName !== undefined
      || options.productEdit.description !== undefined
      || options.productEdit.noFractionalQuantity !== undefined
      || options.productEdit.invalid !== undefined);
  if (options?.personnel && options.personnel.view === "createSalaryPayout"
    && Array.isArray(options.personnel.allocations) && options.personnel.allocations.length > 1) return 56;
  if (options?.personnel && (options.personnel.view === "dailyReportsLookups"
    || options.personnel.view === "dailyReportsList"
    || options.personnel.view === "dailyReportGet"
    || options.personnel.view === "dailyReportSave"
    || options.personnel.view === "dailyReportAction")) return 55;
  if (options?.personnel && options.personnel.view === "moneyDocumentAction") return 54;
  if (options?.personnel && (options.personnel.view === "moneyLookups"
    || options.personnel.view === "moneyJournal"
    || options.personnel.view === "moneyStatement")) return 53;
  if (options?.personnel && options.personnel.view === "salaryPayoutHistory") return 52;
  if (options?.personnel && (options.personnel.view === "salaryPayoutContext"
    || options.personnel.view === "createSalaryPayout")) return 51;
  if (options?.personnel && (options.personnel.view === "employees"
    || options.personnel.view === "salaryRanking"
    || options.personnel.view === "salaryDetails")) return 50;
  if (options?.ordered) return 49;
  if (options?.productEdit?.action === "syncSearchSynonyms") return 48;
  if (options?.productEdit?.action === "bulkOemPreview"
    || options?.productEdit?.action === "bulkOemApply") return 47;
  if (edit?.action === "documents" && (edit.operation === "receiptFiles" || edit.operation === "receiptFileDownload" || edit.operation === "receiptFileUpload" || edit.operation === "receiptFileDelete")) return 46;
  if (view === "documents" || extendedProductEdit) return 45;
  if (options?.batteries) return 44;
  if (options?.replacements?.action === "stockMatches") return 43;
  if (purchase?.view === "batchSetState") return 42;
  if (edit?.action === "rmk") return 41;
  if (edit?.action === "inventory") return 40;
  if (edit?.action === "documents" && edit.operation === "batchAction") return 39;
  if (edit?.action === "documents" || edit?.action === "applyAdminChanges" &&
    [...(edit.addItems ?? []), ...(edit.updateItems ?? [])].some(row => "temporaryName" in row || "noWriteOff" in row || "noAccounting" in row)) return 38;
  return headerEdit ? 37 : writeOffWithOrders ? 36
    : oilRange ? 35
    : options?.orderEdit ? 34
    : options?.productEdit?.action === "bulkOilSpecsPreview"
    || options?.productEdit?.action === "bulkOilSpecsApply" ? 33
    : options?.searchMode === "oil" || options?.oilApprovedOnly || oilEdit ? 32
    : options?.customers ? 31
    : options?.productEdit?.action === "createProduct"
    || options?.repairStatus ? 30
    : options?.productEdit?.action === "writeOffContext"
    || options?.productEdit?.action === "writeOffProduct"
    || options?.productEdit?.action === "serviceExpenseContext"
    || options?.productEdit?.action === "serviceExpenseProduct"
    || options?.productEdit?.action === "lookupByPart"
    || purchase?.view === "updateProduct"
    || purchase?.view === "removeProduct"
    || purchase?.view === "searchProducts"
    || removeFromAllReplacement ? 29
    : options?.productEdit?.action === "receiptContext"
    || options?.productEdit?.action === "receiptProduct" ? 28
    : options?.certificates ? 27
    : options?.personnel ? 26
    : options?.productEdit?.action === "splitProduct" ? 25
    : options?.productEdit?.action === "mergeContext"
    || options?.productEdit?.action === "mergeProducts" ? 24
    : options?.productEdit?.action === "splitContext"
    || options?.productEdit?.action === "checkSplitBarcode" ? 23
    : options?.productEdit?.action === "getBrand"
    || options?.productEdit?.action === "updateBrand" ? 22
    : options?.productEdit?.action === "categoryRules"
    || options?.productEdit?.action === "saveCategoryRules"
    || options?.productEdit?.action === "resetCategoryRules" ? 21
    : options?.productEdit?.action === "createBrand" ? 20
    : options?.productEdit || barcodeReplacement ? 19
    : options?.replacements ? 18
    : options?.purchaseRecommendation ? 17
    : purchase?.view === "users" || purchase?.view === "addProduct" ? 16
    : options?.pricingStock ? 15
    : purchase?.view === "counterparties" ? 14
    : view === "progressive" ? 13
    : view === "preview" || view === "details" ? 12
    : options?.productCard || options?.salesCount ? 11
    : purchase?.view === "listPage" ? 10
    : purchase ? 9
    : options?.incomingDetails ? 8
    : options?.inventory ? 7
    : options?.searchMode ? 6
    : options ? 5
    : sort.field !== "id" ? 4
    : query.includes(" ") ? 3
    : query ? 2
    : 1;
}

export const stockRequestPriority = (options?: StockOptions | null, cursor?: string | null): number =>
  options?.pricingStock ? 2 : cursor ? 1 : 0;

// The FIFO peek and atomic lease use identical precomputed capability columns (no per-row json_extract).
export const stockWorkerConditions = "AND min_version <= ?";
export const stockPriority = "priority";

const highlightsRequested = (query: string, options?: StockOptions | null): boolean =>
  !!query && options?.inventory === true && options.searchMode === "text";

// Only in-progress reads are shared. Every later opening/refresh reads 1C again.
export class StockRequests {
  private readonly changes = new EventEmitter();
  private readonly readers = new Map<string, number>();
  private readonly progress = new Map<string, ProductCardProgress>();
  private count = 0;
  private closed = false;
  private lastDeleteAt = 0;
  private readonly database: DatabaseSync;
  private readonly now: () => number;
  constructor(database: DatabaseSync, now: () => number) {
    this.database = database;
    this.now = now;
    this.changes.setMaxListeners(100);
    database.exec(`CREATE TABLE IF NOT EXISTS nomenclature_stock_requests (
      id TEXT PRIMARY KEY, cursor TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, lease_id TEXT, lease_until INTEGER, result_json TEXT, query TEXT NOT NULL DEFAULT '',
      sort_field TEXT NOT NULL DEFAULT 'id', sort_direction TEXT NOT NULL DEFAULT 'asc',
      options TEXT NOT NULL DEFAULT '', min_version INTEGER NOT NULL DEFAULT 1, priority INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS nomenclature_stock_pending_idx ON nomenclature_stock_requests(created_at,id)
      WHERE status IN ('pending','leased');
    CREATE INDEX IF NOT EXISTS nomenclature_stock_expiry_idx ON nomenclature_stock_requests(expires_at);`);
    database.exec("BEGIN IMMEDIATE");
    try {
      const columns = new Set(database.prepare("PRAGMA table_info(nomenclature_stock_requests)").all().map((column) => column.name));
      if (!columns.has("query")) {
        database.exec("ALTER TABLE nomenclature_stock_requests ADD COLUMN query TEXT NOT NULL DEFAULT ''");
      }
      if (!columns.has("sort_field")) database.exec("ALTER TABLE nomenclature_stock_requests ADD COLUMN sort_field TEXT NOT NULL DEFAULT 'id'");
      if (!columns.has("sort_direction")) database.exec("ALTER TABLE nomenclature_stock_requests ADD COLUMN sort_direction TEXT NOT NULL DEFAULT 'asc'");
      if (!columns.has("options")) database.exec("ALTER TABLE nomenclature_stock_requests ADD COLUMN options TEXT NOT NULL DEFAULT ''");
      const addedVersion = !columns.has("min_version");
      if (addedVersion) database.exec("ALTER TABLE nomenclature_stock_requests ADD COLUMN min_version INTEGER NOT NULL DEFAULT 1");
      const addedPriority = !columns.has("priority");
      if (addedPriority) database.exec("ALTER TABLE nomenclature_stock_requests ADD COLUMN priority INTEGER NOT NULL DEFAULT 0");
      if (addedVersion || addedPriority) {
        const pending = database.prepare("SELECT id, cursor, query, sort_field, sort_direction, options FROM nomenclature_stock_requests WHERE status IN ('pending','leased')").all() as unknown as Pick<Row, "id" | "cursor" | "query" | "sort_field" | "sort_direction" | "options">[];
        const update = database.prepare("UPDATE nomenclature_stock_requests SET min_version=?, priority=? WHERE id=?");
        for (const item of pending) {
          const parsed = item.options ? JSON.parse(item.options) as StockOptions : undefined;
          update.run(stockRequiredVersion(item.query, { field: item.sort_field, direction: item.sort_direction }, parsed), stockRequestPriority(parsed, item.cursor), item.id);
        }
      }
      database.exec(`DROP INDEX IF EXISTS nomenclature_stock_active_idx;
        DROP INDEX IF EXISTS nomenclature_stock_search_active_idx;
        DROP INDEX IF EXISTS nomenclature_stock_sort_active_idx;
        CREATE UNIQUE INDEX IF NOT EXISTS nomenclature_stock_options_active_idx ON nomenclature_stock_requests(cursor,query,sort_field,sort_direction,options)
          WHERE status IN ('pending','leased');
        CREATE INDEX IF NOT EXISTS nomenclature_stock_claim_idx ON nomenclature_stock_requests(priority,created_at,id)
          WHERE status IN ('pending','leased'); COMMIT`);
    } catch (error) { database.exec("ROLLBACK"); throw error; }
  }
  cleanup(): void {
    const now = this.now();
    this.database.prepare("UPDATE nomenclature_stock_requests SET status='expired' WHERE status IN ('pending','leased') AND expires_at<=?").run(now);
    if (now - this.lastDeleteAt >= 5_000) {
      this.lastDeleteAt = now;
      this.database.prepare("DELETE FROM nomenclature_stock_requests WHERE expires_at<?").run(now - 60_000);
    }
  }
  nextLeaseExpiry(): number | null {
    const row = this.database.prepare("SELECT MIN(lease_until) AS next_expiry FROM nomenclature_stock_requests WHERE status='leased' AND expires_at>?").get(this.now()) as { next_expiry: number | null } | undefined;
    return typeof row?.next_expiry === "number" ? row.next_expiry : null;
  }
  invalidate(): void {
    this.progress.clear();
    this.database.exec("UPDATE nomenclature_stock_requests SET status='error', result_json=NULL WHERE status IN ('pending','leased')");
  }
  notify(): void { this.changes.emit("change"); }
  close(): void { this.closed = true; this.notify(); }

  async load(cursor: string | null, signal: AbortSignal, notifyWorker: () => void, query = "", sort: StockSort = defaultStockSort,
    options?: StockOptions, checkWorker?: () => void, onProgress?: (result: ProductCardProgress) => void): Promise<StockPage> {
    if (signal.aborted) throw signal.reason;
    if (this.closed) throw new NomenclatureError(503, "stopping", "Соединение закрывается.");
    if (this.count >= (options?.pricingStock ? 80 : 100)) throw new NomenclatureError(429, "stock_busy", "Слишком много запросов остатков. Повторите позже.");
    const key = stockOptionsKey(options);
    decodeStockCursor(cursor, query, sort, key);
    let id: string;
    let expiresAt: number;
    let inserted = false;
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.cleanup();
      const existing = this.database.prepare("SELECT id, expires_at FROM nomenclature_stock_requests WHERE cursor=? AND query=? AND sort_field=? AND sort_direction=? AND options=? AND status IN ('pending','leased')").get(cursor ?? "", query, sort.field, sort.direction, key) as { id: string; expires_at: number } | undefined;
      if (existing) {
        id = existing.id;
        expiresAt = existing.expires_at;
      } else {
        const active = this.database.prepare("SELECT COUNT(*) AS count FROM nomenclature_stock_requests WHERE status IN ('pending','leased')").get()!.count;
        if (Number(active) >= (options?.pricingStock ? 4 : 20)) throw new NomenclatureError(429, "stock_busy", "Очередь остатков занята. Повторите позже.");
        id = randomUUID();
        const createdAt = this.now();
        expiresAt = createdAt + stockRequestTtl(options);
        this.database.prepare("INSERT INTO nomenclature_stock_requests (id,cursor,status,created_at,expires_at,query,sort_field,sort_direction,options,min_version,priority) VALUES (?,?,'pending',?,?,?,?,?,?,?,?)")
          .run(id, cursor ?? "", createdAt, expiresAt, query, sort.field, sort.direction, key, stockRequiredVersion(query, sort, options), stockRequestPriority(options, cursor));
        inserted = true;
      }
      this.database.exec("COMMIT");
    } catch (error) { this.database.exec("ROLLBACK"); throw error; }
    if (inserted) notifyWorker();
    this.count += 1;
    this.readers.set(id, (this.readers.get(id) ?? 0) + 1);
    try {
      return await new Promise<StockPage>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout>;
        let finished = false;
        const finish = (error?: unknown, page?: StockPage) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          this.changes.removeListener("change", check);
          if (onProgress) this.changes.removeListener("progress", publish);
          if (error) reject(error); else resolve(page!);
        };
        const abort = () => finish(signal.reason);
        const publish = (requestId: string, result: ProductCardProgress) => {
          if (requestId !== id) return;
          try { onProgress?.(result); } catch (error) { finish(error); }
        };
        const check = (completedId?: string, completedPage?: StockPage) => {
          if (this.closed) return finish(new NomenclatureError(503, "stopping", "Соединение закрывается."));
          if (completedId && completedId !== id) return;
          if (completedPage) return finish(undefined, completedPage);
          try { checkWorker?.(); } catch (error) { return finish(error); }
          const current = this.database.prepare("SELECT * FROM nomenclature_stock_requests WHERE id=?").get(id) as unknown as Row | undefined;
          if (!current || this.now() >= current.expires_at) return finish(new NomenclatureError(504, "stock_timeout", "1С не ответила вовремя. Повторите загрузку остатков."));
          if (current.status === "completed") return finish(undefined, JSON.parse(current.result_json!) as StockPage);
          if (current.status === "error" && current.result_json && (options?.inventory || options?.productCard || options?.supplierOrders || options?.replacements || options?.productEdit || options?.personnel || options?.repairStatus || options?.customers || options?.orderEdit || options?.batteries)) {
            return finish(new NomenclatureError(503, "stock_failed",
              (options.batteries ? "1С вернула ошибку при обработке серийных номеров аккумуляторов."
                : options.orderEdit ? "1С вернула ошибку при редактировании заказа или черновиков."
                : options.customers ? "1С вернула ошибку при чтении данных покупателей."
                : options.repairStatus ? "1С вернула ошибку при смене статуса заказ-наряда."
                : options.personnel ? "1С вернула ошибку при расчёте данных персонала."
                : options.productEdit ? "1С вернула ошибку при редактировании товара."
                : options.replacements ? "1С вернула ошибку при работе со взаимозаменяемыми товарами."
                : options.productCard ? "1С вернула ошибку при чтении карточки."
                : options.supplierOrders ? "1С вернула ошибку при обращении к заказам/пользователям."
                : "1С вернула ошибку при расчёте остатков.")
              + " Код запроса " + id + ". Подробности в журнале регистрации 1С."));
          }
          if (!["pending", "leased"].includes(current.status)) return finish(new NomenclatureError(503, "stock_failed", "Не удалось получить остатки из 1С. Проверьте подключение и обновление расширения."));
        };
        timer = setTimeout(() => finish(new NomenclatureError(504, "stock_timeout", "1С не ответила вовремя. Проверьте подключение и обновление расширения.")), Math.max(1, expiresAt - this.now()));
        signal.addEventListener("abort", abort, { once: true });
        this.changes.on("change", check);
        if (!inserted) check();
        else {
          try { checkWorker?.(); } catch (error) { finish(error); return; }
        }
        if (onProgress && !finished) {
          this.changes.on("progress", publish);
          const previous = this.progress.get(id);
          if (previous) publish(id, previous);
        }
      });
    } finally {
      this.count -= 1;
      const remaining = (this.readers.get(id) ?? 1) - 1;
      if (remaining) this.readers.set(id, remaining);
      else {
        this.readers.delete(id);
        this.progress.delete(id);
        if (!this.closed) this.database.prepare("UPDATE nomenclature_stock_requests SET status='cancelled' WHERE id=? AND status IN ('pending','leased')").run(id);
      }
    }
  }
  publishProgress(id: string, leaseId: string, result: ProductCardProgress): void {
    const row = this.database.prepare("SELECT status, lease_id, expires_at, options FROM nomenclature_stock_requests WHERE id=?")
      .get(id) as Pick<Row, "status" | "lease_id" | "expires_at" | "options"> | undefined;
    if (!row || row.lease_id !== leaseId || row.status !== "leased" || row.expires_at <= this.now() || !this.readers.has(id)) {
      throw new NomenclatureError(409, "lease_mismatch", "Запрос карточки завершён или отменён.");
    }
    const request = (JSON.parse(row.options || "{}") as StockOptions).productCard;
    if (request?.view !== "progressive" || request.id !== result.id || !result.data || result.data.recommendation !== null) {
      throw new NomenclatureError(400, "invalid_product_card", "Промежуточный ответ не соответствует запросу карточки.");
    }
    if (this.progress.has(id)) return;
    // The worker has responded and is doing the final calculation under this lease.
    this.database.prepare("UPDATE nomenclature_stock_requests SET lease_until=expires_at WHERE id=?").run(id);
    this.progress.set(id, result);
    this.changes.emit("progress", id, result);
  }
  claim(version: number) {
    this.cleanup();
    const now = this.now();
    const row = this.database.prepare(`UPDATE nomenclature_stock_requests
      SET status='leased',lease_id=?,lease_until=CASE WHEN expires_at - created_at > ? THEN expires_at ELSE ? END
      WHERE id=(
      SELECT id FROM nomenclature_stock_requests WHERE expires_at>? AND (status='pending' OR status='leased' AND lease_until<=?)
      ${stockWorkerConditions}
      ORDER BY ${stockPriority},created_at,id LIMIT 1) RETURNING *`).get(randomUUID(), ttl, now + 10_000, now, now, version) as unknown as Row | undefined;
    const options = row?.options ? JSON.parse(row.options) as StockOptions : null;
    return row ? { kind: "stock" as const, id: row.id, leaseId: row.lease_id!,
      after: version >= 4 ? decodeStockCursor(row.cursor || null, row.query, { field: row.sort_field, direction: row.sort_direction }, row.options) : row.cursor || null,
      ...(version >= 2 ? { query: row.query } : {}),
      ...(version >= 4 ? { sortField: row.sort_field, sortDirection: row.sort_direction } : {}),
      ...(version >= 5 ? { options: highlightsRequested(row.query, options) ? { ...options, highlightSynonyms: true } : options } : {}),
      limit: stockPageSize, expiresAt: new Date(row.expires_at).toISOString() } : null;
  }
  complete(data: StockResult): void {
    const row = this.database.prepare("SELECT * FROM nomenclature_stock_requests WHERE id=?").get(data.requestId) as unknown as Row | undefined;
    if (!row || row.lease_id !== data.leaseId) throw new NomenclatureError(409, "lease_mismatch", "Аренда запроса остатков изменилась.");
    const sort: StockSort = { field: row.sort_field, direction: row.sort_direction };
    const after = decodeStockCursor(row.cursor || null, row.query, sort, row.options);
    const options = row.options ? JSON.parse(row.options) as StockOptions : undefined;
    if (data.status === "completed" && row.sort_field === "price" && !options?.priceType) {
      throw new NomenclatureError(400, "invalid_stock", "Для сортировки по цене выберите вид цены.");
    }
    const purchasing = options?.supplierOrders;
    const supplierOrders = data.supplierOrders;
    if (options?.orderEdit || data.orderEdit) {
      const expected = options?.orderEdit;
      const actual = data.orderEdit;
      if (!expected || data.products.length || data.hasMore || data.lastSortValue != null
        || data.totalCount !== undefined || data.priceTypes !== undefined || data.navigation !== undefined
        || data.incomingDetails !== undefined || supplierOrders !== undefined || data.productCard !== undefined
        || data.pricingStock !== undefined || data.replacements !== undefined || data.productEdit !== undefined
        || data.personnel !== undefined || data.certificates !== undefined || data.repairStatus !== undefined
        || data.customers !== undefined || data.batteries !== undefined
        || (data.status === "completed") !== (actual !== undefined)) {
        throw new NomenclatureError(400, "invalid_order_edit", "Ответ не соответствует запросу редактирования заказа.");
      }
      if (actual) validateOrderEditResponse(expected, actual);
    } else if (options?.customers || data.customers) {
      const expected = options?.customers;
      const actual = data.customers;
      if (!expected || data.products.length || data.hasMore || data.lastSortValue != null
        || data.totalCount !== undefined || data.priceTypes !== undefined || data.navigation !== undefined
        || data.incomingDetails !== undefined || supplierOrders !== undefined || data.productCard !== undefined
        || data.pricingStock !== undefined || data.replacements !== undefined || data.productEdit !== undefined
        || data.personnel !== undefined || data.certificates !== undefined || data.repairStatus !== undefined
        || data.batteries !== undefined
        || (data.status === "completed") !== (actual !== undefined)) {
        throw new NomenclatureError(400, "invalid_customers", "Ответ не соответствует запросу покупателей.");
      }
      if (actual) validateCustomersResponse(expected, actual);
    } else if (options?.repairStatus || data.repairStatus) {
      const expected = options?.repairStatus;
      const actual = data.repairStatus;
      if (!expected || data.products.length || data.hasMore || data.lastSortValue != null
        || data.totalCount !== undefined || data.priceTypes !== undefined || data.navigation !== undefined
        || data.incomingDetails !== undefined || supplierOrders !== undefined || data.productCard !== undefined
        || data.pricingStock !== undefined || data.replacements !== undefined || data.productEdit !== undefined
        || data.personnel !== undefined || data.certificates !== undefined || data.batteries !== undefined
        || (data.status === "completed") !== (actual !== undefined)) {
        throw new NomenclatureError(400, "invalid_repair_status", "Ответ не соответствует запросу смены статуса заказ-наряда.");
      }
      if (actual) validateRepairStatusChangeResponse(expected, actual);
    } else if (options?.batteries || data.batteries) {
      const expected = options?.batteries;
      const actual = data.batteries;
      if (!expected || data.products.length || data.hasMore || data.lastSortValue != null
        || data.totalCount !== undefined || data.priceTypes !== undefined || data.navigation !== undefined
        || data.incomingDetails !== undefined || supplierOrders !== undefined || data.productCard !== undefined
        || data.pricingStock !== undefined || data.replacements !== undefined || data.productEdit !== undefined
        || data.personnel !== undefined || data.certificates !== undefined || data.repairStatus !== undefined
        || data.customers !== undefined || data.orderEdit !== undefined
        || (data.status === "completed") !== (actual !== undefined)) {
        throw new NomenclatureError(400, "invalid_battery_serial", "Ответ не соответствует запросу серийных номеров аккумуляторов.");
      }
      if (actual) validateBatteriesResponse(expected, actual);
    } else if (options?.certificates || data.certificates) {
      const expected = options?.certificates;
      const actual = data.certificates;
      if (!expected || data.products.length || data.hasMore || data.lastSortValue != null
        || data.totalCount !== undefined || data.priceTypes !== undefined || data.navigation !== undefined
        || data.incomingDetails !== undefined || supplierOrders !== undefined || data.productCard !== undefined
        || data.pricingStock !== undefined || data.replacements !== undefined || data.productEdit !== undefined
        || data.personnel !== undefined
        || (data.status === "completed") !== (actual !== undefined)) {
        throw new NomenclatureError(400, "invalid_certificate", "Ответ не соответствует запросу сертификатов.");
      }
      if (actual) validateCertificatesResponse(expected, actual);
    } else if (options?.personnel || data.personnel) {
      const expected = options?.personnel;
      const actual = data.personnel;
      if (!expected || data.products.length || data.hasMore || data.lastSortValue != null
        || data.totalCount !== undefined || data.priceTypes !== undefined || data.navigation !== undefined
        || data.incomingDetails !== undefined || supplierOrders !== undefined || data.productCard !== undefined
        || data.pricingStock !== undefined || data.replacements !== undefined || data.productEdit !== undefined
        || (data.status === "completed") !== (actual !== undefined)) {
        throw new NomenclatureError(400, "invalid_personnel", "Ответ не соответствует запросу персонала.");
      }
      if (actual) validatePersonnelResponse(expected, actual);
    } else if (options?.productEdit || data.productEdit) {
      const expected = options?.productEdit;
      const actual = data.productEdit;
      if (!expected || data.products.length || data.hasMore || data.lastSortValue != null
        || data.totalCount !== undefined || data.priceTypes !== undefined || data.navigation !== undefined
        || data.incomingDetails !== undefined || supplierOrders !== undefined || data.productCard !== undefined
        || data.pricingStock !== undefined || data.replacements !== undefined
        || (data.status === "completed") !== (actual !== undefined)) {
        throw new NomenclatureError(400, "invalid_product_edit", "Ответ не соответствует запросу редактирования товара.");
      }
      if (actual) validateProductEditResponse(expected, actual);
    } else if (options?.replacements || data.replacements) {
      const expected = options?.replacements;
      const actual = data.replacements;
      if (!expected || data.products.length || data.hasMore || data.lastSortValue != null
        || data.totalCount !== undefined || data.priceTypes !== undefined || data.navigation !== undefined
        || data.incomingDetails !== undefined || supplierOrders !== undefined || data.productCard !== undefined
        || data.pricingStock !== undefined
        || (data.status === "completed") !== (actual !== undefined)) {
        throw new NomenclatureError(400, "invalid_replacements", "Ответ не соответствует запросу взаимозаменяемых товаров.");
      }
      if (actual) validateReplacementsResponse(expected, actual);
    } else if (options?.pricingStock || data.pricingStock) {
      const expected = options?.pricingStock;
      if (!expected || data.products.length || data.hasMore || data.lastSortValue != null
        || data.totalCount !== undefined || data.priceTypes !== undefined || data.navigation !== undefined
        || data.incomingDetails !== undefined || supplierOrders !== undefined || data.productCard !== undefined
        || (data.status === "completed") !== (data.pricingStock !== undefined)
        || data.pricingStock?.some(({ index }) => index >= expected.length)) {
        throw new NomenclatureError(400, "invalid_pricing_stock", "Ответ не соответствует запросу наличия.");
      }
    } else if (options?.productCard || data.productCard) {
      const expected = options?.productCard;
      const actual = data.productCard;
      if (!expected || data.products.length || data.hasMore || data.lastSortValue != null
        || data.totalCount !== undefined || data.priceTypes !== undefined || data.navigation !== undefined
        || data.incomingDetails !== undefined || supplierOrders !== undefined
        || (data.status === "completed") !== (actual !== undefined)
        || actual?.view === "progressive" && actual.data && !this.progress.has(row.id) && row.status === "leased"
        || actual && (actual.id !== expected.id || actual.view !== expected.view)) {
        throw new NomenclatureError(400, "invalid_product_card", "Ответ не соответствует запросу карточки товара.");
      }
    } else if (purchasing || supplierOrders) {
      if (!purchasing || data.products.length || data.hasMore || data.lastSortValue != null || data.totalCount !== undefined
        || data.priceTypes !== undefined || data.navigation !== undefined || data.incomingDetails !== undefined
        || (data.status === "completed") !== (supplierOrders !== undefined)) {
        throw new NomenclatureError(400, "invalid_supplier_orders", "Ответ не соответствует запросу заказов поставщикам.");
      }
      if (supplierOrders) validateSupplierOrdersResponse(purchasing, supplierOrders);
    } else if (options?.incomingDetails) {
      const incoming = options.incomingDetails;
      if (data.products.length || data.hasMore || data.lastSortValue != null || data.totalCount !== undefined
        || data.priceTypes !== undefined || data.navigation !== undefined
        || (data.status === "completed") !== (data.incomingDetails !== undefined)
        || data.incomingDetails?.orders.some((order) =>
          (order.productId === incoming.productId) !== (incoming.side === "original")
          || order.orderId === incoming.after?.orderId && order.productId === incoming.after?.productId)) {
        throw new NomenclatureError(400, "invalid_incoming", "Ответ не соответствует запросу поставок.");
      }
    } else if (data.incomingDetails !== undefined || data.status === "completed" && ((!!options?.navigation && !after) !== (data.navigation !== undefined)
      || data.products.some((item) =>
      ((options?.availability ?? "available") === "available" && item.quantity <= 0)
      || (options?.availability === "absent" && item.quantity > 0)
      || (options?.inventory ? item.incoming === undefined || item.quantity < 0 : item.incoming !== undefined || item.stockDetails !== undefined)
      || (options?.priceType ? item.price === undefined : item.price !== undefined)
      || (!!options?.salesCount !== (item.salesCount !== undefined))
      || (!!options?.purchaseRecommendation !== (item.purchaseRecommendation !== undefined))
      || (item.nameMatches !== undefined && !highlightsRequested(row.query, options)))
      || options && !after && (data.totalCount === undefined || data.priceTypes === undefined
        || (data.hasMore ? data.totalCount <= data.products.length : data.totalCount !== data.products.length))
      || options && after && (data.totalCount !== undefined || data.priceTypes !== undefined))) {
      throw new NomenclatureError(400, "invalid_stock", "Ответ не соответствует отбору номенклатуры.");
    }
    const lastValue = row.sort_field === "id" ? null : data.hasMore ? validateStockSortValue(data.lastSortValue, row.sort_field, !!options) : null;
    const page: StockPage = { products: data.products, hasMore: data.hasMore,
      nextCursor: data.hasMore ? encodeStockCursor({ id: data.products.at(-1)!.id, value: lastValue }, row.query, sort, row.options) : null, receivedAt: new Date(this.now()).toISOString(),
      ...(data.navigation === undefined ? {} : { navigation: data.navigation }),
      ...(data.incomingDetails === undefined ? {} : { incomingDetails: data.incomingDetails }),
      ...(supplierOrders === undefined ? {} : { supplierOrders }),
      ...(data.productCard === undefined ? {} : { productCard: data.productCard }),
      ...(data.pricingStock === undefined ? {} : { pricingStock: data.pricingStock }),
      ...(data.replacements === undefined ? {} : { replacements: data.replacements }),
      ...(data.productEdit === undefined ? {} : { productEdit: data.productEdit }),
      ...(data.personnel === undefined ? {} : { personnel: data.personnel }),
      ...(data.certificates === undefined ? {} : { certificates: data.certificates }),
      ...(data.repairStatus === undefined ? {} : { repairStatus: data.repairStatus }),
      ...(data.customers === undefined ? {} : { customers: data.customers }),
      ...(data.orderEdit === undefined ? {} : { orderEdit: data.orderEdit }),
      ...(data.batteries === undefined ? {} : { batteries: data.batteries }),
      ...(data.totalCount === undefined ? {} : { totalCount: data.totalCount }), ...(data.priceTypes === undefined ? {} : { priceTypes: data.priceTypes }) };
    // Keep the timestamp of an accepted result when an identical delivery is retried.
    if (row?.result_json) page.receivedAt = (JSON.parse(row.result_json) as StockPage).receivedAt;
    const result = JSON.stringify(page);
    if (row.status === data.status && row.result_json === result) return;
    if (row.status !== "leased" || row.expires_at <= this.now() || data.products.some((product) => product.id === after?.id)) {
      throw new NomenclatureError(409, "stock_finished", "Запрос остатков завершён или истёк.");
    }
    this.database.prepare("UPDATE nomenclature_stock_requests SET status=?,result_json=? WHERE id=?").run(data.status, result, row.id);
    // Deliver the prepared page directly to its readers: no repeated SELECT/JSON.parse per reader.
    this.changes.emit("change", row.id, data.status === "completed" ? page : undefined);
  }
}
