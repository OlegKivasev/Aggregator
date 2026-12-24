import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NomenclatureError, type LookupResult } from "./contract.ts";
import { StockRequests, stockPriority, stockRequiredVersion, stockWorkerConditions } from "./stock-requests.ts";
import type { ProductCardProgress } from "./product-card-contract.ts";
import type { StockResult } from "./stock-contract.ts";
import { defaultStockSort, type StockSort } from "./stock-sort.ts";
import type { StockOptions } from "./stock-options.ts";
import type { SupplierOrdersRequest } from "../purchasing/supplier-orders-contract.ts";
import type { ReplacementsRequest } from "./replacements-contract.ts";
import type { ProductEditRequest } from "./product-edit-contract.ts";
import type { PersonnelRequest } from "../personnel/personnel-contract.ts";
import type { CertificatesRequest } from "../sales/certificates-contract.ts";
import type { BatteriesRequest } from "../batteries/batteries-contract.ts";
import type { RepairStatusChangeRequest } from "../repairs/repair-status-contract.ts";
import type { CustomersRequest } from "../customers/customers-contract.ts";
import type { OrderEditRequest } from "../repairs/order-edit-contract.ts";

interface SourceRow { id: string; token_hash: string | null; last_seen: number | null }
interface LookupRow {
  id: string; source_id: string; owner_id: string; barcode: string;
  status: string; created_at: number; expires_at: number; lease_id: string | null; lease_until: number | null; result_json: string | null;
}
const hash = (value: string) => createHash("sha256").update(value).digest();
const ttlMs = 30_000;
// A stock run can legitimately occupy the 45-second 1C execution window.
// Keep one extra window before declaring the worker offline so a long valid run
// is not rejected by the next browser read.
const onlineMs = 90_000;
const source = "nomenclature";

export class NomenclatureService {
  private readonly database: DatabaseSync;
  private readonly changes = new EventEmitter();
  private pollCount = 0;
  private closed = false;
  private readonly now: () => number;
  private readonly stock: StockRequests;
  private readonly stockWorkers = new Map<number, number>();
  private observedStockVersion: number | null = null;

  constructor(path: string, now: () => number = Date.now) {
    this.now = now;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.database = new DatabaseSync(path);
    try {
      this.database.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS nomenclature_sources (
          id TEXT PRIMARY KEY, token_hash TEXT, last_seen INTEGER
        ) STRICT;
        CREATE TABLE IF NOT EXISTS nomenclature_lookups (
          id TEXT PRIMARY KEY, source_id TEXT NOT NULL, owner_id TEXT NOT NULL, barcode TEXT NOT NULL,
          status TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
          lease_id TEXT, lease_until INTEGER, result_json TEXT
        ) STRICT;
        CREATE INDEX IF NOT EXISTS nomenclature_pending_idx ON nomenclature_lookups(source_id, status, created_at);
        CREATE INDEX IF NOT EXISTS nomenclature_owner_idx ON nomenclature_lookups(owner_id, status);
      `);
      this.migrateConnection();
      this.stock = new StockRequests(this.database, this.now);
    } catch (error) { this.database.close(); throw error; }
  }

  private migrateConnection(): void {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      if (!this.database.prepare("SELECT id FROM nomenclature_sources WHERE id=?").get(source)) {
        // Preserve the previously selected key, or the only configured key.
        const hadSettings = this.database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='nomenclature_settings'").get();
        const selected = hadSettings ? this.database.prepare("SELECT default_source FROM nomenclature_settings WHERE id=1").get()?.default_source : null;
        const previous = this.database.prepare(`SELECT * FROM nomenclature_sources
          WHERE token_hash IS NOT NULL ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END, id LIMIT 1`).get(selected ?? "production") as unknown as SourceRow | undefined;
        this.database.prepare("INSERT INTO nomenclature_sources VALUES (?,?,?)")
          .run(source, previous?.token_hash ?? null, null);
        this.database.prepare("UPDATE nomenclature_lookups SET status='error', result_json=? WHERE status IN ('pending','leased')")
          .run(JSON.stringify({ status: "error", products: [] }));
        this.database.prepare("UPDATE nomenclature_lookups SET source_id=?").run(source);
      }
      this.database.prepare("DELETE FROM nomenclature_sources WHERE id<>?").run(source);
      this.database.exec("DROP TABLE IF EXISTS nomenclature_settings; COMMIT");
    } catch (error) { this.database.exec("ROLLBACK"); throw error; }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stock.close();
    this.changes.emit(source);
    this.database.close();
  }

  state() {
    const row = this.database.prepare("SELECT * FROM nomenclature_sources WHERE id=?").get(source) as unknown as SourceRow;
    return { configured: row.token_hash !== null,
      online: row.token_hash !== null && row.last_seen !== null && this.now() - row.last_seen < onlineMs,
      lastSeenAt: row.last_seen === null ? null : new Date(row.last_seen).toISOString() };
  }

  rotateKey(): string {
    const token = randomBytes(32).toString("base64url");
    this.changeKey(hash(token).toString("hex"));
    return token;
  }

  disconnect(): void { this.changeKey(null); }

  private changeKey(tokenHash: string | null): void {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.database.prepare("UPDATE nomenclature_sources SET token_hash=?, last_seen=NULL WHERE id=?").run(tokenHash, source);
      this.database.prepare("UPDATE nomenclature_lookups SET status='error', result_json=? WHERE source_id=? AND status IN ('pending','leased')")
        .run(JSON.stringify({ status: "error", products: [] }), source);
      this.stock.invalidate();
      this.database.exec("COMMIT");
    } catch (error) { this.database.exec("ROLLBACK"); throw error; }
    this.stockWorkers.clear();
    this.observedStockVersion = null;
    this.changes.emit(source);
    this.stock.notify();
  }

  stockVersion(): number | null {
    let version: number | null = null;
    const now = this.now();
    for (const [workerVersion, seen] of this.stockWorkers) {
      if (now - seen >= onlineMs) this.stockWorkers.delete(workerVersion);
      else version = Math.max(version ?? 0, workerVersion);
    }
    return version;
  }

  loadStock(cursor: string | null, signal: AbortSignal, query = "", sort: StockSort = defaultStockSort, options?: StockOptions,
    onProgress?: (result: ProductCardProgress) => void) {
    if (this.closed) throw new NomenclatureError(503, "stopping", "Соединение закрывается.");
    const connection = this.state();
    if (!connection.configured) throw new NomenclatureError(503, "source_unconfigured", "Подключение номенклатуры ещё не настроено.");
    if (!connection.online) throw new NomenclatureError(503, "source_offline", "Нет связи с сервером 1С. Проверьте подключение и серверное задание поиска.");
    const purchase = options?.supplierOrders;
    const required = stockRequiredVersion(query, sort, options);
    const checkWorker = () => {
      const version = this.stockVersion();
      if (options?.pricingStock && (version ?? 0) < required) {
        throw new NomenclatureError(503, "stock_unsupported", "Проверка наличия в проценке пока недоступна.");
      }
      // After a restart, let the first authenticated poll identify the worker.
      if (version !== null && version < required) {
        const list = options?.replacements?.action === "stockMatches" ? "проверку аналогов на складе"
          : options?.productEdit?.action === "writeOffProduct" && Array.isArray(options.productEdit.orderRemovals) && options.productEdit.orderRemovals.length > 0 ? "удаление списанного товара из заказов"
          : options?.searchMode === "oil" && /[<>]/.test(query) ? "поиск по допускам масла «и выше» (<)"
          : options?.orderEdit ? "редактирование заказов и черновиков"
          : options?.productEdit?.action === "syncSearchSynonyms" ? "массовую синхронизацию синонимов из Markdown"
          : options?.productEdit?.action === "bulkOilSpecsPreview"
          || options?.productEdit?.action === "bulkOilSpecsApply" ? "массовый импорт допусков масла"
          : options?.productEdit?.action === "bulkOemPreview"
          || options?.productEdit?.action === "bulkOemApply" ? "массовую загрузку OEM-артикулов из TXT"
          : options?.searchMode === "oil" || options?.oilApprovedOnly ? "поиск по допускам масла"
          : (options?.productEdit?.action === "update" || options?.productEdit?.action === "createProduct") && options.productEdit.oilSpecs !== undefined ? "редактирование допусков масла"
          : options?.customers?.view === "archiveOrders" ? "архив завершённых заказов"
          : options?.customers ? "раздел «Покупатели» и историю товаров и работ"
          : options?.productEdit?.action === "createProduct" ? "создание номенклатуры"
          : options?.repairStatus ? "смену статуса заказ-наряда"
          : options?.productEdit?.action === "writeOffContext"
          || options?.productEdit?.action === "writeOffProduct" ? "списание товаров"
          : options?.productEdit?.action === "serviceExpenseContext"
          || options?.productEdit?.action === "serviceExpenseProduct" ? "перемещение на расходы сервиса"
          : options?.productEdit?.action === "lookupByPart" ? "переход к карточке номенклатуры по артикулу"
          : options?.replacements?.action === "remove" && options.replacements.removeFromAll === true ? "удаление взаимозаменяемого товара у всех"
          : purchase?.view === "updateProduct" || purchase?.view === "removeProduct" || purchase?.view === "searchProducts" ? "редактирование заказа поставщику"
          : options?.productEdit?.action === "receiptContext"
          || options?.productEdit?.action === "receiptProduct" ? "оприходование товаров"
          : options?.batteries ? "серийные номера аккумуляторов"
          : options?.certificates ? "подарочные сертификаты"
          : options?.personnel ? "аналитику персонала"
          : options?.productEdit?.action === "mergeContext"
          || options?.productEdit?.action === "mergeProducts" ? "объединение карточек номенклатуры"
          : options?.productEdit?.action === "splitContext"
          || options?.productEdit?.action === "checkSplitBarcode"
          || options?.productEdit?.action === "splitProduct" ? "разделение номенклатуры"
          : options?.productEdit?.action === "getBrand"
          || options?.productEdit?.action === "updateBrand" ? "редактирование брендов"
          : options?.productEdit?.action === "categoryRules"
          || options?.productEdit?.action === "saveCategoryRules"
          || options?.productEdit?.action === "resetCategoryRules" ? "правила автоподбора категорий"
          : options?.productEdit?.action === "createBrand" ? "создание брендов"
          : options?.productEdit ? "редактирование номенклатуры"
          : options?.replacements?.action === "add" && "barcode" in options.replacements ? "добавление взаимозаменяемого товара по штрихкоду"
          : options?.replacements ? "управление взаимозаменяемыми товарами"
          : purchase?.view === "users" ? "список пользователей 1С"
          : purchase?.view === "addProduct" ? "добавление товара в заказ поставщику"
          : purchase?.view === "counterparties" ? "поиск контрагентов для заказов поставщикам"
          : purchase?.view === "listPage" ? "поиск и сортировку заказов поставщикам"
          : purchase ? "заказы поставщикам" : options?.productCard ? "карточку товара"
            : options?.purchaseRecommendation ? "рекомендации по закупке"
            : options?.salesCount ? "количество продаж" : options?.incomingDetails ? "расшифровку поставок" : "этот список номенклатуры";
        throw new NomenclatureError(503, "stock_unsupported", `Обработчик 1С подключён, но не поддерживает ${list}. Обновите расширение в базе 1С и перезапустите задание поиска, затем обновите список.`);
      }
    };
    checkWorker();
    return this.stock.load(cursor, signal, () => this.changes.emit(source), query, sort, options, checkWorker, onProgress);
  }

  async loadSupplierOrders(read: SupplierOrdersRequest, signal: AbortSignal) {
    const page = await this.loadStock(null, signal, "", defaultStockSort, { availability: "all", priceType: null, supplierOrders: read });
    if (!page.supplierOrders) throw new NomenclatureError(503, "stock_failed", "Не удалось получить заказы поставщикам из 1С.");
    return page.supplierOrders;
  }

  async loadReplacements(request: ReplacementsRequest, signal: AbortSignal) {
    const page = await this.loadStock(null, signal, "", defaultStockSort, { availability: "all", priceType: null, replacements: request });
    if (!page.replacements) throw new NomenclatureError(503, "stock_failed", "Не удалось получить ответ 1С по взаимозаменяемым товарам.");
    return page.replacements;
  }

  async loadProductEdit(request: ProductEditRequest, signal: AbortSignal) {
    const page = await this.loadStock(null, signal, "", defaultStockSort, { availability: "all", priceType: null, productEdit: request });
    if (!page.productEdit) throw new NomenclatureError(503, "stock_failed", "Не удалось получить ответ 1С по редактированию товара.");
    return page.productEdit;
  }

  async loadPersonnel(request: PersonnelRequest, signal: AbortSignal) {
    const page = await this.loadStock(null, signal, "", defaultStockSort, { availability: "all", priceType: null, personnel: request });
    if (!page.personnel) throw new NomenclatureError(503, "stock_failed", "Не удалось получить данные персонала из 1С.");
    return page.personnel;
  }

  async loadCertificates(request: CertificatesRequest, signal: AbortSignal) {
    const page = await this.loadStock(null, signal, "", defaultStockSort, { availability: "all", priceType: null, certificates: request });
    if (!page.certificates) throw new NomenclatureError(503, "stock_failed", "Не удалось получить данные сертификатов из 1С.");
    return page.certificates;
  }

  async loadBatteries(request: BatteriesRequest, signal: AbortSignal) {
    const page = await this.loadStock(null, signal, "", defaultStockSort, { availability: "all", priceType: null, batteries: request });
    if (!page.batteries) throw new NomenclatureError(503, "stock_failed", "Не удалось получить данные серийных номеров аккумуляторов из 1С.");
    return page.batteries;
  }

  async changeRepairStatus(request: RepairStatusChangeRequest, signal: AbortSignal) {
    const page = await this.loadStock(null, signal, "", defaultStockSort, { availability: "all", priceType: null, repairStatus: request });
    if (!page.repairStatus) throw new NomenclatureError(503, "stock_failed", "Не удалось изменить статус заказ-наряда в 1С.");
    return page.repairStatus;
  }

  async loadCustomers(request: CustomersRequest, signal: AbortSignal) {
    const page = await this.loadStock(null, signal, "", defaultStockSort, { availability: "all", priceType: null, customers: request });
    if (!page.customers) throw new NomenclatureError(503, "stock_failed", "Не удалось получить данные покупателей из 1С.");
    return page.customers;
  }

  async loadOrderEdit(request: OrderEditRequest, signal: AbortSignal) {
    const page = await this.loadStock(null, signal, "", defaultStockSort, { availability: "all", priceType: null, orderEdit: request });
    if (!page.orderEdit) throw new NomenclatureError(503, "stock_failed", "Не удалось выполнить операцию редактирования заказа в 1С.");
    return page.orderEdit;
  }

  completeStock(token: string | undefined, result: StockResult): void {
    this.heartbeat(token);
    this.stock.complete(result);
  }

  publishProductProgress(token: string | undefined, id: string, leaseId: string, result: ProductCardProgress): void {
    this.heartbeat(token);
    this.stock.publishProgress(id, leaseId, result);
  }

  authenticate(token: string | undefined): void {
    if (this.closed) throw new NomenclatureError(503, "stopping", "Соединение закрывается.");
    const stored = this.database.prepare("SELECT token_hash FROM nomenclature_sources WHERE id=?").get(source)?.token_hash;
    const actual = hash(token ?? "");
    const expected = typeof stored === "string" ? Buffer.from(stored, "hex") : Buffer.alloc(32);
    if (!timingSafeEqual(actual, expected) || !token || token.length > 256 || !stored) {
      throw new NomenclatureError(401, "invalid_key", "Неверный ключ номенклатуры.");
    }
  }

  heartbeat(token: string | undefined): void {
    this.authenticate(token);
    this.database.prepare("UPDATE nomenclature_sources SET last_seen=? WHERE id=?").run(this.now(), source);
  }

  private cleanup(): void {
    this.database.prepare("UPDATE nomenclature_lookups SET status='expired' WHERE status IN ('pending','leased') AND expires_at<=?").run(this.now());
    this.database.prepare("DELETE FROM nomenclature_lookups WHERE expires_at<?").run(this.now() - 86_400_000);
  }

  create(barcode: string, owner: string) {
    this.cleanup();
    const connection = this.state();
    if (!connection.configured) throw new NomenclatureError(503, "source_unconfigured", "Подключение номенклатуры ещё не настроено.");
    if (!connection.online) throw new NomenclatureError(503, "source_offline", "Нет связи с сервером 1С. Проверьте подключение и серверное задание поиска.");
    const id = randomUUID();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const count = Number(this.database.prepare("SELECT COUNT(*) AS count FROM nomenclature_lookups WHERE status IN ('pending','leased') AND (owner_id=? OR source_id=?)").get(owner, source)!.count);
      if (count >= 100 || Number(this.database.prepare("SELECT COUNT(*) AS count FROM nomenclature_lookups WHERE owner_id=? AND status IN ('pending','leased')").get(owner)!.count) >= 3) {
        throw new NomenclatureError(429, "busy", "Дождитесь завершения предыдущего поиска.");
      }
      const now = this.now();
      this.database.prepare("INSERT INTO nomenclature_lookups VALUES (?,?,?,?, 'pending',?,?,NULL,NULL,NULL)").run(id, source, owner, barcode, now, now + ttlMs);
      this.database.exec("COMMIT");
    } catch (error) { this.database.exec("ROLLBACK"); throw error; }
    this.changes.emit(source);
    return this.get(id, owner, false);
  }

  get(id: string, owner: string, isAdmin: boolean) {
    this.cleanup();
    const row = this.database.prepare("SELECT * FROM nomenclature_lookups WHERE id=?").get(id) as unknown as LookupRow | undefined;
    if (!row || row.owner_id !== owner && !isAdmin) throw new NomenclatureError(404, "not_found", "Запрос не найден.");
    const result = row.result_json ? JSON.parse(row.result_json) as LookupResult : null;
    return { id: row.id, barcode: row.barcode,
      status: row.status === "leased" ? "pending" : row.status, createdAt: new Date(row.created_at).toISOString(),
      expiresAt: new Date(row.expires_at).toISOString(), products: result?.products ?? [] };
  }

  cancel(id: string, owner: string, isAdmin: boolean): void {
    this.get(id, owner, isAdmin);
    this.database.prepare("UPDATE nomenclature_lookups SET status='cancelled' WHERE id=? AND status IN ('pending','leased')").run(id);
  }

  claim(token: string | undefined, includeStock = false, supportsStockSearch = false, supportsStockTerms = false, supportsStockSorting = false, supportsStockOptions = false, supportsStockNavigation = false, supportsInventory = false, supportsIncoming = false, supportsSupplierOrders = false, supportsSupplierOrdersSearch = false) {
    const version = !includeStock ? 0 : supportsSupplierOrdersSearch ? 10 : supportsSupplierOrders ? 9 : supportsIncoming ? 8 : supportsInventory ? 7 : supportsStockNavigation ? 6 : supportsStockOptions ? 5 : supportsStockSorting ? 4 : supportsStockTerms ? 3 : supportsStockSearch ? 2 : 1;
    return this.claimForWorker(token, version);
  }

  claimForWorker(token: string | undefined, version: number) {
    this.heartbeat(token);
    const previousVersion = this.stockVersion();
    this.stockWorkers.set(version, this.now());
    const currentVersion = this.stockVersion();
    const changed = currentVersion !== previousVersion || currentVersion !== this.observedStockVersion;
    this.observedStockVersion = currentVersion;
    if (changed) this.stock.notify();
    this.cleanup();
    const now = this.now();
    if (version > 0) {
      // Keep FIFO for interactive reads and use spare worker capacity for pricing.
      const oldest = this.database.prepare(`SELECT kind FROM (
        SELECT 'lookup' AS kind, id, created_at, 0 AS priority FROM nomenclature_lookups
          WHERE source_id=? AND expires_at>? AND (status='pending' OR status='leased' AND lease_until<=?)
        UNION ALL
        SELECT 'stock' AS kind, id, created_at, ${stockPriority} AS priority FROM nomenclature_stock_requests
          WHERE expires_at>? AND (status='pending' OR status='leased' AND lease_until<=?)
          ${stockWorkerConditions}
        ) ORDER BY priority,created_at,id LIMIT 1`).get(source, now, now, now, now, version);
      if (oldest?.kind === "stock") return this.stock.claim(version);
    }
    const row = this.database.prepare(`UPDATE nomenclature_lookups SET status='leased', lease_id=?, lease_until=? WHERE id=(
      SELECT id FROM nomenclature_lookups WHERE source_id=? AND expires_at>? AND (status='pending' OR status='leased' AND lease_until<=?)
      ORDER BY created_at,id LIMIT 1) RETURNING *`).get(randomUUID(), now + 10_000, source, now, now) as unknown as LookupRow | undefined;
    return row ? { id: row.id, leaseId: row.lease_id!, barcode: row.barcode, expiresAt: new Date(row.expires_at).toISOString() }
      : version > 0 ? this.stock.claim(version) : null;
  }

  complete(token: string | undefined, data: LookupResult & { requestId: string; leaseId: string }): void {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      this.heartbeat(token);
      this.cleanup();
      const result = JSON.stringify({ status: data.status, products: data.products });
      const row = this.database.prepare("SELECT * FROM nomenclature_lookups WHERE id=? AND source_id=?").get(data.requestId, source) as unknown as LookupRow | undefined;
      if (!row || row.lease_id !== data.leaseId) throw new NomenclatureError(409, "lease_mismatch", "Запрос уже передан другому обработчику или не найден.");
      const duplicate = ["found", "not_found", "error"].includes(row.status) && row.result_json === result;
      if (!duplicate) {
        if (row.status !== "leased" || row.expires_at <= this.now()) throw new NomenclatureError(409, "request_finished", "Запрос уже завершён или истёк.");
        this.database.prepare("UPDATE nomenclature_lookups SET status=?, result_json=? WHERE id=?").run(data.status, result, data.requestId);
      }
      this.database.exec("COMMIT");
    } catch (error) { this.database.exec("ROLLBACK"); throw error; }
  }

  beginPoll(): () => void {
    if (this.pollCount >= 2) throw new NomenclatureError(429, "poll_limit", "Обработчик номенклатуры уже подключён.");
    this.pollCount += 1;
    return () => { this.pollCount -= 1; };
  }

  async wait(signal: AbortSignal, milliseconds: number): Promise<void> {
    if (signal.aborted || this.closed) return;
    const now = this.now();
    const lookupLease = this.database.prepare("SELECT MIN(lease_until) AS next_expiry FROM nomenclature_lookups WHERE source_id=? AND status='leased' AND expires_at>?").get(source, now) as { next_expiry: number | null } | undefined;
    const stockLease = this.stock.nextLeaseExpiry();
    let delay = milliseconds;
    for (const expiry of [lookupLease?.next_expiry, stockLease]) {
      if (typeof expiry === "number") delay = Math.min(delay, Math.max(10, expiry - now));
    }
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); this.changes.removeListener(source, done); signal.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, Math.max(1, delay));
      this.changes.once(source, done);
      signal.addEventListener("abort", done, { once: true });
    });
  }
}
