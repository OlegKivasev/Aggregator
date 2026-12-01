import { EventEmitter } from "node:events";
import { DatabaseSync } from "node:sqlite";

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

  filterImported(orderIds: readonly string[]): string[] {
    const unique = [...new Set(orderIds.map((id) => id.toLowerCase()))];
    if (!unique.length) return [];
    const placeholders = unique.map(() => "?").join(", ");
    const rows = this.database
      .prepare(`SELECT order_id FROM imported_supplier_orders WHERE order_id IN (${placeholders})`)
      .all(...unique) as { order_id: string }[];
    return rows.map((row) => row.order_id);
  }

  subscribe(listener: (orderIds: string[]) => void): (() => void) | null {
    if (this.changes.listenerCount("imported") >= 100) return null;
    this.changes.on("imported", listener);
    return () => this.changes.off("imported", listener);
  }
}
