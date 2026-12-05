import { existsSync, readFileSync } from "node:fs";
import { supplierIds, type SupplierId } from "../types.ts";
import { writeJsonStateFileAtomic } from "./state-file.ts";

export interface SupplierMonitoringEntry {
  monitored: boolean;
  authLost: boolean;
}

export interface SupplierMonitoringRepository {
  get(supplier: SupplierId): SupplierMonitoringEntry | null;
  set(supplier: SupplierId, entry: SupplierMonitoringEntry): void;
}

interface PersistedMonitoringPayload {
  version: 1;
  suppliers: Partial<Record<SupplierId, SupplierMonitoringEntry>>;
}

const validSuppliers = new Set<string>(supplierIds);

export class FileSupplierMonitoringStore implements SupplierMonitoringRepository {
  private readonly filePath: string;
  private entries = new Map<SupplierId, SupplierMonitoringEntry>();

  constructor(filePath: string) {
    this.filePath = filePath;
    this.load();
  }

  get(supplier: SupplierId): SupplierMonitoringEntry | null {
    const entry = this.entries.get(supplier);
    return entry ? { ...entry } : null;
  }

  set(supplier: SupplierId, entry: SupplierMonitoringEntry): void {
    const normalized: SupplierMonitoringEntry = {
      monitored: Boolean(entry.monitored),
      authLost: Boolean(entry.monitored && entry.authLost),
    };
    const previous = this.entries.get(supplier);
    if (previous && previous.monitored === normalized.monitored && previous.authLost === normalized.authLost) {
      return;
    }
    const next = new Map(this.entries).set(supplier, normalized);
    this.entries = next;
    try {
      this.persist();
    } catch (error) {
      if (previous) {
        this.entries.set(supplier, previous);
      } else {
        this.entries.delete(supplier);
      }
      throw error;
    }
  }

  private load(): void {
    if (!existsSync(this.filePath)) {
      return;
    }
    try {
      const raw = JSON.parse(readFileSync(this.filePath, "utf-8")) as Partial<PersistedMonitoringPayload>;
      if (raw.version !== 1 || !raw.suppliers || typeof raw.suppliers !== "object") {
        return;
      }
      for (const [supplier, value] of Object.entries(raw.suppliers)) {
        if (!validSuppliers.has(supplier) || !value || typeof value !== "object") {
          continue;
        }
        const monitored = Boolean((value as Partial<SupplierMonitoringEntry>).monitored);
        const authLost = monitored && Boolean((value as Partial<SupplierMonitoringEntry>).authLost);
        this.entries.set(supplier as SupplierId, { monitored, authLost });
      }
    } catch {
      // Ignore corrupt optional monitoring file and fall back to defaults.
    }
  }

  private persist(): void {
    const payload: PersistedMonitoringPayload = {
      version: 1,
      suppliers: Object.fromEntries(this.entries.entries()) as Partial<Record<SupplierId, SupplierMonitoringEntry>>,
    };
    writeJsonStateFileAtomic(this.filePath, payload);
  }
}
