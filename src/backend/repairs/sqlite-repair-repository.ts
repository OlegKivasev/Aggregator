import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { canReadRepair, isOpenRepair, parseRepairPaymentOptions, type RepairAccess, type GoodsReadiness, type RepairCard } from "./repair-card.ts";
import { RepairRefreshService } from "./repair-refresh-service.ts";

export interface RepairStatusLock {
  documentId: string;
  lockedByFio: string;
  lockedAt: string;
}

export class SqliteRepairRepository {
  readonly refreshes: RepairRefreshService;
  private readonly database: DatabaseSync;
  private readonly saveStatement: StatementSync;
  private readonly inProgressStatement: StatementSync;
  private readonly allStatusesStatement: StatementSync;
  private readonly selectedStatusesStatement: StatementSync;
  private readonly readableStatement: StatementSync;
  private readonly statusOfStatement: StatementSync;
  private readonly upsertStatusLockStatement: StatementSync;
  private readonly deleteStatusLockStatement: StatementSync;
  private readonly statusLocks = new Map<string, RepairStatusLock>();

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.database = new DatabaseSync(path);
    try {
      this.database.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS repair_cards (
          document_id TEXT PRIMARY KEY NOT NULL,
          number TEXT NOT NULL, date TEXT NOT NULL,
          vehicle_name TEXT NOT NULL, status TEXT NOT NULL, responsible_fio TEXT, counterparty_name TEXT, goods_total_positions INTEGER, goods_available_positions INTEGER
        ) STRICT;
      `);
      // Existing installations drop obsolete test repair storage while retaining every production card.
      this.database.exec("BEGIN IMMEDIATE");
      try {
        this.database.exec("DROP TABLE IF EXISTS test_repair_cards");
        const statusCatalogColumns = this.database.prepare("PRAGMA table_info(repair_status_catalog)").all();
        if (statusCatalogColumns.some((column) => column.name === "test_platform")) {
          const existing = this.database.prepare("SELECT statuses FROM repair_status_catalog WHERE test_platform = 0").get();
          this.database.exec(`
            DROP TABLE repair_status_catalog;
            CREATE TABLE repair_status_catalog (
              id INTEGER PRIMARY KEY CHECK (id = 1),
              statuses TEXT NOT NULL
            ) STRICT;
          `);
          if (typeof existing?.statuses === "string") {
            this.database.prepare("INSERT INTO repair_status_catalog (id, statuses) VALUES (1, ?)").run(existing.statuses);
          }
        } else {
          this.database.exec(`
            CREATE TABLE IF NOT EXISTS repair_status_catalog (
              id INTEGER PRIMARY KEY CHECK (id = 1),
              statuses TEXT NOT NULL
            ) STRICT;
          `);
        }
        const table = "repair_cards";
        const columns = this.database.prepare(`PRAGMA table_info(${table})`).all();
        if (!columns.some((column) => column.name === "counterparty_name")) {
          this.database.exec(`ALTER TABLE ${table} ADD COLUMN counterparty_name TEXT`);
        }
        for (const name of ["contact_name", "contact_phone", "counterparty_id", "contract_id"]) {
          if (!columns.some((column) => column.name === name)) {
            this.database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} TEXT`);
          }
        }
        if (!columns.some((column) => column.name === "unposted")) {
          this.database.exec(`ALTER TABLE ${table} ADD COLUMN unposted INTEGER NOT NULL DEFAULT 0 CHECK (unposted IN (0, 1))`);
        }
        if (!columns.some((column) => column.name === "responsible_fio")) {
          this.database.exec(`ALTER TABLE ${table} ADD COLUMN responsible_fio TEXT`);
        }
        if (!columns.some((column) => column.name === "goods_performers")) {
          this.database.exec(`ALTER TABLE ${table} ADD COLUMN goods_performers TEXT`);
        }
        if (!columns.some((column) => column.name === "payment_status")) {
          this.database.exec(`ALTER TABLE ${table} ADD COLUMN payment_status TEXT CHECK (payment_status IN ('paid', 'payment_required', 'partially_paid'))`);
        } else {
          const schema = this.database.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?").get(table);
          if (typeof schema?.sql !== "string") throw new Error("Invalid SQLite repair schema");
          if (!schema.sql.includes("'partially_paid'")) {
            // SQLite cannot extend the old two-status CHECK in place. Replace only
            // this column, inside the migration transaction, preserving every row.
            this.database.exec(`
              ALTER TABLE ${table} ADD COLUMN payment_status_upgrade TEXT CHECK (payment_status_upgrade IN ('paid', 'payment_required', 'partially_paid'));
              UPDATE ${table} SET payment_status_upgrade = payment_status;
              ALTER TABLE ${table} DROP COLUMN payment_status;
              ALTER TABLE ${table} RENAME COLUMN payment_status_upgrade TO payment_status;
            `);
          }
        }
        if (!columns.some((column) => column.name === "amount_due_minor")) {
          this.database.exec(`ALTER TABLE ${table} ADD COLUMN amount_due_minor INTEGER CHECK (amount_due_minor >= 0)`);
        }
        for (const name of ["card_amount_due_minor", "cash_amount_due_minor", "cash_discount_hundredths", "total_minor", "paid_amount_minor", "discount_hundredths"]) {
          if (!columns.some((column) => column.name === name)) {
            this.database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} INTEGER CHECK (${name} >= 0)`);
          }
        }
        for (const name of ["goods_total_positions", "goods_available_positions"]) {
          if (!columns.some((column) => column.name === name)) {
            this.database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} INTEGER`);
          }
        }
        if (!columns.some((column) => column.name === "urgent_return_days")) {
          this.database.exec(`ALTER TABLE ${table} ADD COLUMN urgent_return_days INTEGER CHECK (urgent_return_days BETWEEN 0 AND 5)`);
        }
        for (const name of ["drafts_count", "missing_drafts_count"]) {
          if (!columns.some((column) => column.name === name)) {
            this.database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0 CHECK (${name} >= 0)`);
          }
        }
        const previousTotal = columns.some((column) => column.name === "total_positions");
        const previousAvailable = columns.some((column) => column.name === "available_positions");
        if (previousTotal !== previousAvailable) throw new Error("Incomplete previous repair readiness schema");
        if (previousTotal) {
          // Recover counters written by the regressed schema, preserving untouched original values.
          // Remove duplicate columns so a later restart cannot overwrite newly updated readiness.
          this.database.exec(`
            UPDATE ${table} SET goods_total_positions = total_positions, goods_available_positions = available_positions
            WHERE total_positions IS NOT NULL OR available_positions IS NOT NULL;
            ALTER TABLE ${table} DROP COLUMN total_positions;
            ALTER TABLE ${table} DROP COLUMN available_positions;
          `);
        }
        this.database.exec(`CREATE INDEX IF NOT EXISTS ${table}_in_progress
          ON ${table} (date DESC, document_id) WHERE status = 'В работе' AND unposted = 0`);
        this.database.exec(`CREATE INDEX IF NOT EXISTS ${table}_status_idx ON ${table} (status)`);
        this.database.exec(`
          CREATE TABLE IF NOT EXISTS repair_status_locks (
            document_id TEXT PRIMARY KEY NOT NULL,
            locked_by_fio TEXT NOT NULL,
            locked_at TEXT NOT NULL
          ) STRICT;
        `);
        this.database.exec("COMMIT");
      } catch (error) {
        this.database.exec("ROLLBACK");
        throw error;
      }
      this.saveStatement = this.database.prepare(`
        INSERT INTO repair_cards (document_id, number, date, vehicle_name, status, responsible_fio, goods_performers, counterparty_id, counterparty_name, contract_id, contact_name, contact_phone, goods_total_positions, goods_available_positions, payment_status, amount_due_minor, total_minor, paid_amount_minor, discount_hundredths, card_amount_due_minor, cash_amount_due_minor, cash_discount_hundredths, urgent_return_days, unposted, drafts_count, missing_drafts_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(document_id) DO UPDATE SET
          number = excluded.number, date = excluded.date,
          vehicle_name = excluded.vehicle_name, status = excluded.status, responsible_fio = excluded.responsible_fio,
          goods_performers = excluded.goods_performers,
          counterparty_id = excluded.counterparty_id, counterparty_name = excluded.counterparty_name, contract_id = excluded.contract_id,
          contact_name = excluded.contact_name, contact_phone = excluded.contact_phone,
          goods_total_positions = excluded.goods_total_positions, goods_available_positions = excluded.goods_available_positions, payment_status = excluded.payment_status, amount_due_minor = excluded.amount_due_minor,
          total_minor = excluded.total_minor, paid_amount_minor = excluded.paid_amount_minor, discount_hundredths = excluded.discount_hundredths,
          card_amount_due_minor = excluded.card_amount_due_minor, cash_amount_due_minor = excluded.cash_amount_due_minor, cash_discount_hundredths = excluded.cash_discount_hundredths,
          urgent_return_days = excluded.urgent_return_days, unposted = excluded.unposted,
          drafts_count = excluded.drafts_count, missing_drafts_count = excluded.missing_drafts_count
      `);
      this.readableStatement = this.database.prepare(
        "SELECT document_id, status, responsible_fio, goods_performers, unposted FROM repair_cards WHERE document_id IN (SELECT value FROM json_each(?))");
      this.refreshes = new RepairRefreshService(this.database, () => this.list(true), (id) => {
        return JSON.stringify(this.database.prepare("SELECT * FROM repair_cards WHERE document_id=?").get(id) ?? null);
      }, (result) => {
        for (const card of result.repairs) this.save(card);
        for (const id of result.removedDocumentIds) this.remove(id);
      }, Date.now, (ids, access, allowInactive) => this.readableIds(ids, access, allowInactive));
      const prepareList = (whereClause: string) => this.database.prepare(`
        SELECT document_id AS documentId, number, date, vehicle_name AS vehicleName, status, responsible_fio AS responsibleFio, goods_performers AS goodsPerformers, counterparty_id AS counterpartyId, counterparty_name AS counterpartyName, contract_id AS contractId, contact_name AS contactName, contact_phone AS contactPhone, goods_total_positions AS goodsTotalPositions, goods_available_positions AS goodsAvailablePositions, payment_status AS paymentStatus, amount_due_minor AS amountDueMinor, total_minor AS totalMinor, paid_amount_minor AS paidAmountMinor, discount_hundredths AS discountHundredths, card_amount_due_minor AS cardAmountDueMinor, cash_amount_due_minor AS cashAmountDueMinor, cash_discount_hundredths AS cashDiscountHundredths, urgent_return_days AS urgentReturnDays, unposted, drafts_count AS draftsCount, missing_drafts_count AS missingDraftsCount
        FROM repair_cards ${whereClause}
        ORDER BY date DESC, documentId ASC
      `);
      this.inProgressStatement = prepareList("WHERE status = 'В работе' AND unposted = 0");
      this.allStatusesStatement = prepareList("");
      this.selectedStatusesStatement = prepareList("WHERE status IN (SELECT value FROM json_each(:statuses))");
      this.statusOfStatement = this.database.prepare("SELECT status FROM repair_cards WHERE document_id = ?");
      this.upsertStatusLockStatement = this.database.prepare(`
        INSERT INTO repair_status_locks (document_id, locked_by_fio, locked_at) VALUES (?, ?, ?)
        ON CONFLICT(document_id) DO UPDATE SET locked_by_fio = excluded.locked_by_fio, locked_at = excluded.locked_at
      `);
      this.deleteStatusLockStatement = this.database.prepare("DELETE FROM repair_status_locks WHERE document_id = ?");
      for (const row of this.database.prepare("SELECT document_id, locked_by_fio, locked_at FROM repair_status_locks").all()) {
        if (typeof row.document_id === "string" && typeof row.locked_by_fio === "string" && typeof row.locked_at === "string") {
          const key = row.document_id.toLowerCase();
          this.statusLocks.set(key, {
            documentId: key,
            lockedByFio: row.locked_by_fio,
            lockedAt: row.locked_at,
          });
        }
      }
    } catch (error) {
      this.database.close();
      throw error;
    }
  }

  save(card: RepairCard): void {
    const serializedPerformers = card.goodsPerformers?.length ? JSON.stringify(card.goodsPerformers) : null;
    this.saveStatement.run(card.documentId, card.number, card.date, card.vehicleName, card.status, card.responsibleFio ?? null, serializedPerformers, card.counterpartyId ?? null, card.counterpartyName ?? null, card.contractId ?? null, card.contactName ?? null, card.contactPhone ?? null, card.goodsReadiness?.totalPositions ?? null, card.goodsReadiness?.availablePositions ?? null, card.paymentStatus ?? null,
      card.amountDue !== undefined ? Math.round(card.amountDue * 100) : null,
      card.total !== undefined ? Math.round(card.total * 100) : null,
      card.paidAmount !== undefined ? Math.round(card.paidAmount * 100) : null,
      card.discountPercent !== undefined ? Math.round(card.discountPercent * 100) : null,
      card.paymentOptions !== undefined ? Math.round(card.paymentOptions.cardAmountDue * 100) : null,
      card.paymentOptions?.cashAmountDue != null ? Math.round(card.paymentOptions.cashAmountDue * 100) : null,
      card.paymentOptions?.cashDiscountPercent != null ? Math.round(card.paymentOptions.cashDiscountPercent * 100) : null,
      card.urgentReturnDays ?? null, Number(card.unposted === true), card.draftsCount ?? 0, card.missingDraftsCount ?? 0);
  }

  isLegalEntity(documentId: string): boolean {
    const row = this.database.prepare("SELECT counterparty_name FROM repair_cards WHERE document_id = ?").get(documentId);
    return typeof row?.counterparty_name === "string" && row.counterparty_name.trim().length > 0;
  }

  hasDocument(documentId: string): boolean {
    return Boolean(this.database.prepare("SELECT 1 FROM repair_cards WHERE document_id = ?").get(documentId));
  }

  statusOf(documentId: string): string | null {
    const row = this.statusOfStatement.get(documentId);
    return typeof row?.status === "string" ? row.status : null;
  }

  getStatusLock(documentId: string): RepairStatusLock | null {
    if (!documentId) return null;
    return this.statusLocks.get(documentId.toLowerCase()) ?? null;
  }

  isStatusLocked(documentId: string): boolean {
    return this.getStatusLock(documentId) !== null;
  }

  setStatusLock(documentId: string, locked: boolean, lockedByFio: string, nowIso = new Date().toISOString()): RepairStatusLock | null {
    const key = documentId.toLowerCase();
    if (!locked) {
      this.deleteStatusLockStatement.run(key);
      this.statusLocks.delete(key);
      return null;
    }
    const fio = lockedByFio.trim() || "Администратор";
    const lock: RepairStatusLock = { documentId: key, lockedByFio: fio, lockedAt: nowIso };
    this.upsertStatusLockStatement.run(key, fio, nowIso);
    this.statusLocks.set(key, lock);
    return lock;
  }

  private parseStoredPerformers(raw: unknown): string[] | undefined {
    if (raw === null || raw === undefined) return undefined;
    if (typeof raw !== "string") throw new Error("Invalid SQLite repair goods performers");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("Invalid SQLite repair goods performers JSON");
    }
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string" || !item.trim())) {
      throw new Error("Invalid SQLite repair goods performers list");
    }
    return parsed.length > 0 ? parsed : undefined;
  }

  readableIds(ids: string[], access: RepairAccess, allowInactive = false): Set<string> {
    const readable = new Set<string>();
    for (const row of this.readableStatement.iterate(JSON.stringify(ids))) {
      const goodsPerformers = this.parseStoredPerformers(row.goods_performers);
      if (canReadRepair(row.status as string, (row.responsible_fio as string | null) ?? undefined, access, row.unposted === 1, allowInactive, goodsPerformers)) {
        readable.add(row.document_id as string);
      }
    }
    return readable;
  }

  list(includeInactive = false, access: RepairAccess = {}): RepairCard[] {
    const repairs: RepairCard[] = [];
    const rows = !includeInactive && access.statuses?.size
      ? this.selectedStatusesStatement.iterate({ statuses: JSON.stringify([...access.statuses]) })
      : (includeInactive || access.allOpen || access.statuses !== undefined ? this.allStatusesStatement : this.inProgressStatement)
        .iterate();
    for (const row of rows) {
      const { documentId, number, date, vehicleName, status, responsibleFio, counterpartyId, counterpartyName, contractId, contactName, contactPhone, paymentStatus, unposted } = row;
      const goodsPerformers = this.parseStoredPerformers(row.goodsPerformers);
      if (!includeInactive && !canReadRepair(status as string, (responsibleFio as string | null) ?? undefined, access, unposted === 1, false, goodsPerformers)) continue;
      if (typeof documentId !== "string" || typeof number !== "string" || typeof date !== "string"
        || typeof vehicleName !== "string" || typeof status !== "string") {
        throw new Error("Invalid SQLite repair card");
      }
      if (counterpartyName !== null && typeof counterpartyName !== "string") throw new Error("Invalid SQLite repair counterparty");
      if (contactName !== null && typeof contactName !== "string" || contactPhone !== null && typeof contactPhone !== "string") throw new Error("Invalid SQLite repair contact");
      if (responsibleFio !== null && typeof responsibleFio !== "string") throw new Error("Invalid SQLite repair responsible FIO");
      if (paymentStatus !== null && paymentStatus !== "paid" && paymentStatus !== "payment_required" && paymentStatus !== "partially_paid") throw new Error("Invalid SQLite repair payment status");
      const due = row.amountDueMinor;
      if (due !== null && (typeof due !== "number" || !Number.isSafeInteger(due) || due < 0
        || paymentStatus === null || (paymentStatus === "paid" ? due !== 0 : due <= 0))) throw new Error("Invalid SQLite repair amount due");
      if (paymentStatus === "partially_paid" && due === null) throw new Error("Missing SQLite repair amount due");
      const optionValues = [row.cardAmountDueMinor, row.cashAmountDueMinor, row.cashDiscountHundredths];
      if (optionValues.some((value) => value !== null && (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0))
        || row.cardAmountDueMinor === null && optionValues.some((value) => value !== null)
        || row.cardAmountDueMinor !== null && (paymentStatus === null || due === null)) throw new Error("Invalid SQLite repair payment options");
      const paymentOptions = typeof row.cardAmountDueMinor === "number" ? parseRepairPaymentOptions({
        cardAmountDue: row.cardAmountDueMinor / 100,
        cashAmountDue: typeof row.cashAmountDueMinor === "number" ? row.cashAmountDueMinor / 100 : null,
        cashDiscountPercent: typeof row.cashDiscountHundredths === "number" ? row.cashDiscountHundredths / 100 : null,
      }) : undefined;
      const total = row.goodsTotalPositions;
      const available = row.goodsAvailablePositions;
      const urgent = row.urgentReturnDays;
      if (urgent !== null && (typeof urgent !== "number" || !Number.isSafeInteger(urgent) || urgent < 0 || urgent > 5)) {
        throw new Error("Invalid SQLite urgent return days");
      }
      let goodsReadiness: GoodsReadiness | undefined;
      if (total !== null || available !== null) {
        if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 || total > 100_000
          || typeof available !== "number" || !Number.isSafeInteger(available) || available < 0 || available > total) {
          throw new Error("Invalid SQLite goods readiness");
        }
        goodsReadiness = { totalPositions: total, availablePositions: available };
      }
      const draftsCount = typeof row.draftsCount === "number" ? row.draftsCount : 0;
      const missingDraftsCount = typeof row.missingDraftsCount === "number" ? row.missingDraftsCount : 0;
      repairs.push({ documentId, number, date, vehicleName, status,
        ...(responsibleFio !== null ? { responsibleFio } : {}),
        ...(goodsPerformers !== undefined ? { goodsPerformers } : {}),
        ...(unposted === 1 ? { unposted: true } : {}),
        ...(typeof counterpartyId === "string" && counterpartyId ? { counterpartyId } : {}),
        ...(counterpartyName !== null ? { counterpartyName } : {}),
        ...(typeof contractId === "string" && contractId ? { contractId } : {}),
        ...(contactName !== null ? { contactName } : {}),
        ...(contactPhone !== null ? { contactPhone } : {}),
        ...(goodsReadiness !== undefined ? { goodsReadiness } : {}),
        ...(urgent !== null ? { urgentReturnDays: urgent } : {}),
        ...(paymentStatus !== null ? { paymentStatus } : {}),
        ...(typeof due === "number" ? { amountDue: due / 100 } : {}),
        ...(typeof row.totalMinor === "number" ? { total: row.totalMinor / 100 } : {}),
        ...(typeof row.paidAmountMinor === "number" ? { paidAmount: row.paidAmountMinor / 100 } : {}),
        ...(typeof row.discountHundredths === "number" ? { discountPercent: row.discountHundredths / 100 } : {}),
        ...(paymentOptions !== undefined ? { paymentOptions } : {}),
        ...(draftsCount > 0 ? { draftsCount } : {}),
        ...(missingDraftsCount > 0 ? { missingDraftsCount } : {}),
      });
    }
    return repairs;
  }

  saveStatuses(statuses: string[]): void {
    this.database.prepare(`INSERT INTO repair_status_catalog (id, statuses) VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET statuses=excluded.statuses
      WHERE repair_status_catalog.statuses <> excluded.statuses`).run(JSON.stringify(statuses));
  }

  statuses(): string[] {
    const statuses = this.database.prepare("SELECT statuses FROM repair_status_catalog").all()
      .flatMap((row) => JSON.parse(row.statuses as string) as string[]);
    return [...new Set(statuses.filter(isOpenRepair))].sort((a, b) => a.localeCompare(b, "ru-RU"));
  }

  counts(): { production: number } {
    const row = this.database.prepare("SELECT count(*) AS production FROM repair_cards").get();
    if (!row || typeof row.production !== "number" || !Number.isSafeInteger(row.production) || row.production < 0) {
      throw new Error("Invalid SQLite repair counts");
    }
    return { production: row.production };
  }

  remove(documentId: string): number {
    return Number(this.database.prepare("DELETE FROM repair_cards WHERE document_id = ?").run(documentId).changes);
  }

  clearProductionCards(): number {
    return Number(this.database.prepare("DELETE FROM repair_cards").run().changes);
  }

  close(): void {
    this.refreshes.close();
    this.database.close();
  }
}
