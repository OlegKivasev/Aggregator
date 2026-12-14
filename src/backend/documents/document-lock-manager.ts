export type DocumentLockSource = "aggregator" | "1c";

export interface DocumentLockRecord {
  documentType: string;
  documentId: string;
  tabId: string;
  userId: string;
  userName: string;
  source: DocumentLockSource;
  acquiredAt: string;
  expiresAt: number;
}

export interface DocumentLockPublicInfo {
  documentType: string;
  documentId: string;
  userName: string;
  source: DocumentLockSource;
  acquiredAt: string;
  sameUser: boolean;
  expiresInMs: number;
}

export interface DocumentLockAcquireResult {
  owned: boolean;
  lock: DocumentLockPublicInfo;
}

export interface DocumentLockRenewResult {
  owned: boolean;
  lock: DocumentLockPublicInfo | null;
}

export interface DocumentLockStatusResult {
  locked: boolean;
  owned: boolean;
  lock: DocumentLockPublicInfo | null;
}

const DEFAULT_TTL_MS = 45_000;
const MAX_LOCKS = 10_000;
const MAX_LOCKS_PER_USER = 50;

export class DocumentLockManager {
  private readonly locks = new Map<string, DocumentLockRecord>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: { ttlMs?: number; now?: () => number } = {}) {
    this.ttlMs = Math.max(5_000, options.ttlMs ?? DEFAULT_TTL_MS);
    this.now = options.now ?? (() => Date.now());
  }

  private key(documentType: string, documentId: string): string {
    const rawType = documentType.toLowerCase();
    // В 1С УНФ «Заказ-наряд» и «Заказ покупателя» — один документ ЗаказПокупателя с одним UUID.
    const canonicalType = rawType === "workorder" || rawType === "customerorder" || rawType === "order"
      ? "customerorder"
      : rawType;
    return `${canonicalType}:${documentId.toLowerCase()}`;
  }

  private toPublic(record: DocumentLockRecord, currentUserId: string, nowMs: number): DocumentLockPublicInfo {
    return {
      documentType: record.documentType,
      documentId: record.documentId,
      userName: record.userName,
      source: record.source,
      acquiredAt: record.acquiredAt,
      sameUser: record.userId !== "" && record.userId === currentUserId,
      expiresInMs: Math.max(0, record.expiresAt - nowMs),
    };
  }

  private getActive(key: string, nowMs: number): DocumentLockRecord | null {
    const existing = this.locks.get(key);
    if (!existing) return null;
    if (existing.expiresAt <= nowMs) {
      this.locks.delete(key);
      return null;
    }
    return existing;
  }

  pruneExpired(): number {
    const nowMs = this.now();
    let removed = 0;
    for (const [k, rec] of this.locks) {
      if (rec.expiresAt <= nowMs) {
        this.locks.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  acquire(input: {
    documentType: string;
    documentId: string;
    tabId: string;
    userId: string;
    userName: string;
    source?: DocumentLockSource;
  }): DocumentLockAcquireResult {
    const nowMs = this.now();
    const source: DocumentLockSource = input.source === "1c" ? "1c" : "aggregator";
    const k = this.key(input.documentType, input.documentId);
    const existing = this.getActive(k, nowMs);

    if (existing && existing.tabId !== input.tabId) {
      return {
        owned: false,
        lock: this.toPublic(existing, input.userId, nowMs),
      };
    }

    if (!existing && source === "aggregator") {
      this.pruneExpired();
      let userLocks = 0;
      for (const rec of this.locks.values()) {
        if (rec.source === "aggregator" && rec.userId === input.userId) userLocks += 1;
      }
      if (userLocks >= MAX_LOCKS_PER_USER) {
        return {
          owned: false,
          lock: {
            documentType: input.documentType,
            documentId: input.documentId,
            userName: input.userName,
            source,
            acquiredAt: new Date(nowMs).toISOString(),
            sameUser: true,
            expiresInMs: 0,
          },
        };
      }
    }

    if (!existing && this.locks.size >= MAX_LOCKS) {
      this.pruneExpired();
      if (this.locks.size >= MAX_LOCKS) {
        const oldestKey = this.locks.keys().next().value;
        if (oldestKey) this.locks.delete(oldestKey);
      }
    }

    const record: DocumentLockRecord = existing
      ? {
          ...existing,
          userId: input.userId,
          userName: input.userName,
          source,
          expiresAt: nowMs + this.ttlMs,
        }
      : {
          documentType: input.documentType,
          documentId: input.documentId,
          tabId: input.tabId,
          userId: input.userId,
          userName: input.userName,
          source,
          acquiredAt: new Date(nowMs).toISOString(),
          expiresAt: nowMs + this.ttlMs,
        };

    this.locks.set(k, record);
    return {
      owned: true,
      lock: this.toPublic(record, input.userId, nowMs),
    };
  }

  renew(input: {
    documentType: string;
    documentId: string;
    tabId: string;
    userId: string;
    userName?: string;
    source?: DocumentLockSource;
    reacquireIfFree?: boolean;
  }): DocumentLockRenewResult {
    const nowMs = this.now();
    const k = this.key(input.documentType, input.documentId);
    const existing = this.getActive(k, nowMs);

    if (!existing) {
      if (input.reacquireIfFree) {
        const reacquired = this.acquire({
          documentType: input.documentType,
          documentId: input.documentId,
          tabId: input.tabId,
          userId: input.userId,
          userName: input.userName || "Сотрудник",
          source: input.source,
        });
        return { owned: reacquired.owned, lock: reacquired.lock };
      }
      return { owned: false, lock: null };
    }
    if (existing.tabId !== input.tabId) {
      return { owned: false, lock: this.toPublic(existing, input.userId, nowMs) };
    }

    existing.expiresAt = nowMs + this.ttlMs;
    return {
      owned: true,
      lock: this.toPublic(existing, input.userId, nowMs),
    };
  }

  release(input: {
    documentType: string;
    documentId: string;
    tabId: string;
    userId?: string;
  }): boolean {
    const nowMs = this.now();
    const k = this.key(input.documentType, input.documentId);
    const existing = this.getActive(k, nowMs);
    if (!existing || existing.tabId !== input.tabId) return false;
    if (input.userId !== undefined && existing.userId !== input.userId) return false;
    this.locks.delete(k);
    return true;
  }

  status(input: {
    documentType: string;
    documentId: string;
    tabId?: string;
    userId: string;
  }): DocumentLockStatusResult {
    const nowMs = this.now();
    const k = this.key(input.documentType, input.documentId);
    const existing = this.getActive(k, nowMs);
    if (!existing) {
      return { locked: false, owned: false, lock: null };
    }
    return {
      locked: true,
      owned: Boolean(input.tabId && existing.tabId === input.tabId),
      lock: this.toPublic(existing, input.userId, nowMs),
    };
  }

  size(): number {
    this.pruneExpired();
    return this.locks.size;
  }
}
