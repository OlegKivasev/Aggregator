import { DatabaseSync } from "node:sqlite";

export class SalaryOfficialStore {
  private readonly database: DatabaseSync;

  constructor(databasePath: string) {
    this.database = new DatabaseSync(databasePath);
    this.database.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS salary_official_settings (
        employee_id TEXT PRIMARY KEY,
        monthly_amount REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      ) STRICT;
    `);
  }

  getAll(): Record<string, number> {
    const rows = this.database
      .prepare("SELECT employee_id, monthly_amount FROM salary_official_settings WHERE monthly_amount > 0")
      .all() as { employee_id: string; monthly_amount: number }[];
    const out: Record<string, number> = {};
    for (const row of rows) {
      if (typeof row.employee_id === "string" && typeof row.monthly_amount === "number" && row.monthly_amount > 0) {
        out[row.employee_id.toLowerCase()] = Math.round(row.monthly_amount * 100) / 100;
      }
    }
    return out;
  }

  get(employeeId: string): number {
    const row = this.database
      .prepare("SELECT monthly_amount FROM salary_official_settings WHERE employee_id = ?")
      .get(employeeId.toLowerCase()) as { monthly_amount: number } | undefined;
    return typeof row?.monthly_amount === "number" && row.monthly_amount > 0
      ? Math.round(row.monthly_amount * 100) / 100
      : 0;
  }

  set(employeeId: string, monthlyAmount: number): number {
    const id = employeeId.toLowerCase();
    const clean = Math.round(Math.max(0, monthlyAmount) * 100) / 100;
    if (clean <= 0) {
      this.database.prepare("DELETE FROM salary_official_settings WHERE employee_id = ?").run(id);
      return 0;
    }
    this.database
      .prepare(
        `INSERT INTO salary_official_settings (employee_id, monthly_amount, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(employee_id) DO UPDATE SET monthly_amount = excluded.monthly_amount, updated_at = excluded.updated_at`,
      )
      .run(id, clean, new Date().toISOString());
    return clean;
  }

  close(): void {
    this.database.close();
  }
}
