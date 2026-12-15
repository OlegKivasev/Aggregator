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
  editing: boolean;
}

export interface DocumentLockPublicInfo {
  documentType: string;
  documentId: string;
  userName: string;
  source: DocumentLockSource;
  acquiredAt: string;
  sameUser: boolean;
  expiresInMs: number;
  editing: boolean;
}

export interface DocumentLockAcquireResult {
  owned: boolean;
  lock: DocumentLockPublicInfo;
  others: DocumentLockPublicInfo[];
  hasOthers: boolean;
}

export interface DocumentLockRenewResult {
  owned: boolean;
  lock: DocumentLockPublicInfo | null;
  others: DocumentLockPublicInfo[];
  hasOthers: boolean;
}

export interface DocumentLockStatusResult {
  locked: boolean;
  owned: boolean;
  lock: DocumentLockPublicInfo | null;
  others: DocumentLockPublicInfo[];
  hasOthers: boolean;
}

const DEFAULT_TTL_MS = 45_000;
const MAX_DOCUMENTS = 10_000;
const MAX_SESSIONS_PER_DOCUMENT = 50;
const MAX_LOCKS_PER_USER = 50;

export class DocumentLockManager {
  // Multi-session presence map: canonicalDocKey -> (tabId -> session record).
  // Opening a document never hard-blocks other users; every open tab/1C form registers its
  // presence and receives the list of other currently active sessions (with editing flag).
  private readonly sessions = new Map<string, Map<string, DocumentLockRecord>>();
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
      editing: record.editing,
    };
  }

  private getActiveMap(key: string, nowMs: number): Map<string, DocumentLockRecord> | null {
    const docSessions = this.sessions.get(key);
    if (!docSessions) return null;
    for (const [tabId, rec] of docSessions) {
      if (rec.expiresAt <= nowMs) docSessions.delete(tabId);
    }
    if (docSessions.size === 0) {
      this.sessions.delete(key);
      return null;
    }
    return docSessions;
  }

  private collectOthers(
    docSessions: Map<string, DocumentLockRecord> | null,
    excludeTabId: string | undefined,
    currentUserId: string,
    nowMs: number,
  ): DocumentLockPublicInfo[] {
    if (!docSessions || docSessions.size === 0) return [];
    const list: DocumentLockPublicInfo[] = [];
    for (const rec of docSessions.values()) {
      if (excludeTabId && rec.tabId === excludeTabId) continue;
      list.push(this.toPublic(rec, currentUserId, nowMs));
    }
    // Show actively editing sessions first, then earliest opened.
    list.sort((a, b) => {
      if (a.editing !== b.editing) return a.editing ? -1 : 1;
      return a.acquiredAt.localeCompare(b.acquiredAt);
    });
    return list;
  }

  pruneExpired(): number {
    const nowMs = this.now();
    let removed = 0;
    for (const [k, docSessions] of this.sessions) {
      for (const [tabId, rec] of docSessions) {
        if (rec.expiresAt <= nowMs) {
          docSessions.delete(tabId);
          removed += 1;
        }
      }
      if (docSessions.size === 0) this.sessions.delete(k);
    }
    return removed;
  }

  private countUserAggregatorSessions(userId: string): number {
    let count = 0;
    for (const docSessions of this.sessions.values()) {
      for (const rec of docSessions.values()) {
        if (rec.source === "aggregator" && rec.userId === userId) count += 1;
      }
    }
    return count;
  }

  private evictOldestUserAggregatorSession(userId: string): void {
    let oldestKey = "";
    let oldestTabId = "";
    let oldestExpires = Infinity;
    for (const [k, docSessions] of this.sessions) {
      for (const [tabId, rec] of docSessions) {
        if (rec.source === "aggregator" && rec.userId === userId && rec.expiresAt < oldestExpires) {
          oldestExpires = rec.expiresAt;
          oldestKey = k;
          oldestTabId = tabId;
        }
      }
    }
    if (oldestKey && oldestTabId) {
      const m = this.sessions.get(oldestKey);
      m?.delete(oldestTabId);
      if (m && m.size === 0) this.sessions.delete(oldestKey);
    }
  }

  acquire(input: {
    documentType: string;
    documentId: string;
    tabId: string;
    userId: string;
    userName: string;
    source?: DocumentLockSource;
    editing?: boolean;
  }): DocumentLockAcquireResult {
    const nowMs = this.now();
    const source: DocumentLockSource = input.source === "1c" ? "1c" : "aggregator";
    const editing = input.editing === true;
    const k = this.key(input.documentType, input.documentId);
    let docSessions = this.getActiveMap(k, nowMs);
    const existing = docSessions?.get(input.tabId);

    if (!existing) {
      if (source === "aggregator") {
        this.pruneExpired();
        if (this.countUserAggregatorSessions(input.userId) >= MAX_LOCKS_PER_USER) {
          this.evictOldestUserAggregatorSession(input.userId);
        }
      }
      if (!docSessions) {
        if (this.sessions.size >= MAX_DOCUMENTS) {
          this.pruneExpired();
          if (this.sessions.size >= MAX_DOCUMENTS) {
            const oldestKey = this.sessions.keys().next().value;
            if (oldestKey) this.sessions.delete(oldestKey);
          }
        }
        docSessions = new Map();
        this.sessions.set(k, docSessions);
      } else if (docSessions.size >= MAX_SESSIONS_PER_DOCUMENT) {
        const oldestTab = docSessions.keys().next().value;
        if (oldestTab) docSessions.delete(oldestTab);
      }
    }

    const record: DocumentLockRecord = existing
      ? {
          ...existing,
          userId: input.userId,
          userName: input.userName,
          source,
          editing: input.editing !== undefined ? editing : existing.editing,
          expiresAt: nowMs + this.ttlMs,
        }
      : {
          documentType: input.documentType,
          documentId: input.documentId,
          tabId: input.tabId,
          userId: input.userId,
          userName: input.userName,
          source,
          editing,
          acquiredAt: new Date(nowMs).toISOString(),
          expiresAt: nowMs + this.ttlMs,
        };

    docSessions!.set(input.tabId, record);
    const others = this.collectOthers(docSessions!, input.tabId, input.userId, nowMs);

    return {
      owned: true,
      lock: this.toPublic(record, input.userId, nowMs),
      others,
      hasOthers: others.length > 0,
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
    editing?: boolean;
  }): DocumentLockRenewResult {
    const nowMs = this.now();
    const k = this.key(input.documentType, input.documentId);
    const docSessions = this.getActiveMap(k, nowMs);
    const existing = docSessions?.get(input.tabId);

    if (!existing) {
      if (input.reacquireIfFree !== false) {
        const reacquired = this.acquire({
          documentType: input.documentType,
          documentId: input.documentId,
          tabId: input.tabId,
          userId: input.userId,
          userName: input.userName || "Сотрудник",
          source: input.source,
          editing: input.editing,
        });
        return {
          owned: reacquired.owned,
          lock: reacquired.lock,
          others: reacquired.others,
          hasOthers: reacquired.hasOthers,
        };
      }
      const others = this.collectOthers(docSessions, input.tabId, input.userId, nowMs);
      return { owned: false, lock: null, others, hasOthers: others.length > 0 };
    }

    existing.expiresAt = nowMs + this.ttlMs;
    if (input.editing !== undefined) existing.editing = input.editing === true;
    const others = this.collectOthers(docSessions, input.tabId, input.userId, nowMs);
    return {
      owned: true,
      lock: this.toPublic(existing, input.userId, nowMs),
      others,
      hasOthers: others.length > 0,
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
    const docSessions = this.getActiveMap(k, nowMs);
    if (!docSessions) return false;
    const existing = docSessions.get(input.tabId);
    if (!existing) return false;
    if (input.userId !== undefined && existing.userId !== input.userId) return false;
    docSessions.delete(input.tabId);
    if (docSessions.size === 0) this.sessions.delete(k);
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
    const docSessions = this.getActiveMap(k, nowMs);
    if (!docSessions) {
      return { locked: false, owned: false, lock: null, others: [], hasOthers: false };
    }
    const own = input.tabId ? docSessions.get(input.tabId) ?? null : null;
    const others = this.collectOthers(docSessions, input.tabId, input.userId, nowMs);
    return {
      locked: others.length > 0,
      owned: Boolean(own),
      lock: others[0] ?? (own ? this.toPublic(own, input.userId, nowMs) : null),
      others,
      hasOthers: others.length > 0,
    };
  }

  size(): number {
    this.pruneExpired();
    let total = 0;
    for (const docSessions of this.sessions.values()) total += docSessions.size;
    return total;
  }
}
