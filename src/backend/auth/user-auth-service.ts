import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, RequestBodyError } from "../http/request-body.ts";
import { serveJson } from "../http/responses.ts";
import {
  DEFAULT_EMPLOYEE_PRICING_SETTINGS,
  FULL_PRICING_SETTINGS,
  parsePositionId,
  storedPricingSettings,
  storedRepairSettings,
  UserPositionStore,
  type PricingPositionSettings,
  type RepairPositionSettings,
  type RepairVisibility,
} from "./user-position-store.ts";

const scryptParams = { N: 16_384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 };
const dummySalt = randomBytes(16);
const dummyHash = scryptSync("dummy-timing-equalizer-password", dummySalt, 64, scryptParams);

function scryptAsync(password: string, salt: Buffer, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, scryptParams, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export const userPermissions = ["markup", "applicability", "repairs", "nomenclature", "purchasing", "personnel", "sales", "customers"] as const;
export type UserPermission = typeof userPermissions[number];

export interface AuthenticatedUser {
  id: string;
  fio: string;
  isAdmin: boolean;
  permissions: UserPermission[];
  positionId?: string;
  repairVisibility?: RepairVisibility;
  showAllOpenRepairs?: true;
  canChangeRepairStatus?: true;
  canAddOrderDrafts?: true;
  repairSettings?: RepairPositionSettings;
  pricingSettings?: PricingPositionSettings;
  oneCUser?: { id: string; name: string };
  lastSeenAt?: string | null;
  online?: boolean;
}

export function resolvePricingAccess(user: AuthenticatedUser | null | undefined): PricingPositionSettings {
  if (!user || user.isAdmin) return FULL_PRICING_SETTINGS;
  const settings = user.pricingSettings;
  if (!settings) return DEFAULT_EMPLOYEE_PRICING_SETTINGS;
  const canUseCart = settings.canUseCart === true;
  return {
    canUseCart,
    canOrder: canUseCart && settings.canOrder === true,
    canViewOrderHistory: settings.canViewOrderHistory === true,
    canViewOrderNotifications: settings.canViewOrderNotifications === true,
    canUseSearchHistory: settings.canUseSearchHistory === true,
    canUseGarage: settings.canUseGarage === true,
  };
}
export interface UserInput {
  fio: string;
  password?: string;
  permissions: UserPermission[];
  positionId?: string | null;
  oneCUser?: { id: string; name: string } | null;
}

interface StoredUser extends AuthenticatedUser {
  passwordHash: string;
  passwordSalt: string;
  lastSeenMs: number | null;
}

const sessionCookie = "aggregator_session";
// 400 days is the maximum persistent cookie Max-Age honored by modern browsers (RFC 6265bis).
// Active sessions slide forward whenever remaining lifetime drops below (400d - 24h),
// so regular users stay signed in indefinitely while idle devices still expire cleanly.
const sessionLifetimeMs = 400 * 24 * 60 * 60 * 1000;
const sessionRenewIntervalMs = 24 * 60 * 60 * 1000;
const userOnlineWindowMs = 2 * 60 * 1000;
const lastSeenPersistIntervalMs = 60 * 1000;
const maxFioLength = 256;
const maxPasswordLength = 4096;
const loginWindowMs = 15 * 60 * 1000;
const maxFailedLoginsPerAccount = 5;
const maxFailedLoginsPerIp = 20;
const maxRateLimitEntries = 5_000;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

function isLoopbackAddress(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function clientIp(request: IncomingMessage): string {
  const remote = request.socket?.remoteAddress ?? "unknown";
  if (isLoopbackAddress(remote)) {
    const forwarded = request.headers["x-forwarded-for"];
    const raw = Array.isArray(forwarded) ? forwarded[forwarded.length - 1] : forwarded;
    if (typeof raw === "string" && raw.trim()) {
      const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
      const last = parts.at(-1);
      if (last && last.length <= 64 && /^[0-9a-fA-F:.]+$/.test(last)) return last;
    }
  }
  return remote;
}

function normalizeFio(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function fioKey(value: string): string {
  return normalizeFio(value).toLocaleLowerCase("ru-RU");
}

function parsePermissions(value: unknown): UserPermission[] {
  if (!Array.isArray(value) || value.some((permission) => typeof permission !== "string" || !userPermissions.includes(permission as UserPermission))) {
    throw new RequestBodyError(400, "permissions must contain supported access values");
  }
  return [...new Set(value as UserPermission[])];
}

function validateFio(value: unknown): string {
  if (typeof value !== "string") throw new RequestBodyError(400, "fio is required");
  const fio = normalizeFio(value);
  if (!fio || fio.length > maxFioLength || /[\u0000-\u001f\u007f-\u009f]/.test(fio)) {
    throw new RequestBodyError(400, "fio must be a non-empty string within the allowed length");
  }
  return fio;
}

function validatePassword(value: unknown, required: boolean): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || (required && value.length < 3) || (!required && value.length > 0 && value.length < 3)
    || value.length > maxPasswordLength || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new RequestBodyError(400, "password must contain 3 to 4096 characters without control characters");
  }
  return value;
}

function hashPassword(password: string, salt = randomBytes(16)): { hash: string; salt: string } {
  const hash = scryptSync(password, salt, 64, scryptParams);
  return { hash: hash.toString("base64"), salt: salt.toString("base64") };
}

async function verifyPasswordAsync(password: string, storedHash: string, storedSalt: string): Promise<boolean> {
  try {
    const expected = Buffer.from(storedHash, "base64");
    const salt = Buffer.from(storedSalt, "base64");
    if (expected.length !== 64 || salt.length < 16) {
      await scryptAsync(password, dummySalt, 64);
      return false;
    }
    const actual = await scryptAsync(password, salt, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function cookieValue(request: IncomingMessage): string | null {
  const header = request.headers.cookie;
  if (typeof header !== "string") return null;
  for (const part of header.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === sessionCookie) return value.join("=") || null;
  }
  return null;
}

function setSessionCookie(response: ServerResponse, token: string): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("Set-Cookie", `${sessionCookie}=${token}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${sessionLifetimeMs / 1000}`);
}

function clearSessionCookie(response: ServerResponse): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("Set-Cookie", `${sessionCookie}=; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=0`);
}

function sessionTokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function parseOneCUser(value: unknown): { id: string; name: string } | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new RequestBodyError(400, "oneCUser must be an object or null");
  const entry = value as Record<string, unknown>;
  if (typeof entry.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entry.id)
    || entry.id === "00000000-0000-0000-0000-000000000000") {
    throw new RequestBodyError(400, "oneCUser.id must be a valid UUID");
  }
  const name = typeof entry.name === "string" ? normalizeFio(entry.name) : "";
  if (!name || name.length > 250 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) {
    throw new RequestBodyError(400, "oneCUser.name must be a non-empty string");
  }
  return { id: entry.id.toLowerCase(), name };
}

function storedUser(row: Record<string, unknown>): StoredUser {
  if (typeof row.id !== "string" || typeof row.fio !== "string" || typeof row.password_hash !== "string"
    || typeof row.password_salt !== "string" || (row.is_admin !== 0 && row.is_admin !== 1) || typeof row.permissions !== "string") {
    throw new Error("Invalid stored user");
  }
  let permissions: unknown;
  try { permissions = JSON.parse(row.permissions); } catch { throw new Error("Invalid stored user permissions"); }
  if (row.position_id !== null && (typeof row.position_id !== "string"
    || (row.hide_article !== 0 && row.hide_article !== 1) || (row.hide_brand !== 0 && row.hide_brand !== 1))) {
    throw new Error("Invalid stored user position");
  }
  const oneCUser = typeof row.onec_user_id === "string" && row.onec_user_id && typeof row.onec_user_name === "string" && row.onec_user_name
    ? { id: row.onec_user_id, name: row.onec_user_name } : undefined;
  return {
    id: row.id,
    fio: row.fio,
    isAdmin: row.is_admin === 1,
    permissions: parsePermissions(permissions),
    ...(typeof row.position_id === "string" ? {
      positionId: row.position_id,
      repairVisibility: { hideArticle: row.hide_article === 1, hideBrand: row.hide_brand === 1 },
      ...(row.all_open_repairs === 1 ? { showAllOpenRepairs: true } : {}),
      ...(row.can_change_repair_status === 1 ? { canChangeRepairStatus: true } : {}),
      ...(row.can_add_order_drafts === 1 ? { canAddOrderDrafts: true } : {}),
      ...storedRepairSettings(row.repair_settings),
      ...storedPricingSettings(row.pricing_settings),
    } : {}),
    ...(oneCUser ? { oneCUser } : {}),
    lastSeenMs: typeof row.last_seen_at === "number" && Number.isFinite(row.last_seen_at) ? row.last_seen_at : null,
    passwordHash: row.password_hash,
    passwordSalt: row.password_salt,
  };
}

function publicUser(user: StoredUser): AuthenticatedUser {
  const { passwordHash, passwordSalt, lastSeenMs, ...visible } = user;
  return visible;
}

export class UserAuthService {
  readonly enabled: boolean;
  private readonly database: DatabaseSync;
  private readonly positions: UserPositionStore;
  private readonly findByIdStatement: StatementSync;
  private readonly findByFioStatement: StatementSync;
  private readonly listStatement: StatementSync;
  private readonly findSessionStatement: StatementSync;
  private readonly createSessionStatement: StatementSync;
  private readonly extendSessionStatement: StatementSync;
  private readonly deleteSessionStatement: StatementSync;
  private readonly deleteExpiredSessionsStatement: StatementSync;
  private readonly deleteUserSessionsStatement: StatementSync;
  private readonly countActiveUserSessionsStatement: StatementSync;
  private readonly listActiveSessionUsersStatement: StatementSync;
  private readonly updateLastSeenStatement: StatementSync;
  private readonly loginFailures = new Map<string, RateLimitBucket>();
  private readonly lastSeenInMemory = new Map<string, number>();
  private readonly lastSeenPersistedAt = new Map<string, number>();
  private readonly loggedOutUsers = new Set<string>();
  private readonly now: () => number;

  constructor(path: string, adminFio: string, adminPassword: string | null, now: () => number = () => Date.now()) {
    this.enabled = adminPassword !== null;
    this.now = now;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.database = new DatabaseSync(path);
    this.database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS aggregator_users (
        id TEXT PRIMARY KEY NOT NULL,
        fio TEXT NOT NULL,
        fio_key TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        is_admin INTEGER NOT NULL CHECK (is_admin IN (0, 1)),
        permissions TEXT NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS aggregator_sessions (
        token_hash TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS aggregator_sessions_user_idx ON aggregator_sessions (user_id);
      CREATE TABLE IF NOT EXISTS aggregator_user_order (
        user_id TEXT PRIMARY KEY NOT NULL,
        position INTEGER NOT NULL CHECK (position >= 0)
      ) STRICT;
    `);
    this.positions = new UserPositionStore(this.database);
    const userColumns = new Set(this.database.prepare("PRAGMA table_info(aggregator_users)").all().map((column) => column.name));
    if (!userColumns.has("onec_user_id")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN onec_user_id TEXT");
    if (!userColumns.has("onec_user_name")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN onec_user_name TEXT");
    if (!userColumns.has("last_seen_at")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN last_seen_at INTEGER");
    // Strip removed testRepairs permission from existing users so stored records stay readable.
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const updatePermissions = this.database.prepare("UPDATE aggregator_users SET permissions = ? WHERE id = ?");
      for (const row of this.database.prepare("SELECT id, permissions FROM aggregator_users WHERE permissions LIKE '%\"testRepairs\"%'").all()) {
        const list = JSON.parse(row.permissions as string);
        if (Array.isArray(list) && list.includes("testRepairs")) {
          updatePermissions.run(JSON.stringify(list.filter((item) => item !== "testRepairs")), row.id as string);
        }
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    const selectUser = `SELECT u.id, u.fio, u.password_hash, u.password_salt, u.is_admin, u.permissions,
      u.position_id, u.onec_user_id, u.onec_user_name, u.last_seen_at, p.hide_article, p.hide_brand, p.all_open_repairs, p.can_change_repair_status, p.can_add_order_drafts, p.repair_settings, p.pricing_settings
      FROM aggregator_users u LEFT JOIN aggregator_user_positions p ON p.id = u.position_id`;
    this.findByIdStatement = this.database.prepare(`${selectUser} WHERE u.id = ?`);
    this.findByFioStatement = this.database.prepare(`${selectUser} WHERE u.fio_key = ?`);
    this.listStatement = this.database.prepare(`${selectUser}
      LEFT JOIN aggregator_user_order o ON o.user_id = u.id
      ORDER BY o.position IS NULL, o.position, u.is_admin DESC, u.fio_key ASC`);
    this.findSessionStatement = this.database.prepare("SELECT user_id, expires_at FROM aggregator_sessions WHERE token_hash = ?");
    this.createSessionStatement = this.database.prepare("INSERT INTO aggregator_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)");
    this.extendSessionStatement = this.database.prepare("UPDATE aggregator_sessions SET expires_at = ? WHERE token_hash = ?");
    this.deleteSessionStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE token_hash = ?");
    this.deleteExpiredSessionsStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE expires_at <= ?");
    this.deleteUserSessionsStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE user_id = ?");
    this.countActiveUserSessionsStatement = this.database.prepare("SELECT 1 FROM aggregator_sessions WHERE user_id = ? AND expires_at > ? LIMIT 1");
    this.listActiveSessionUsersStatement = this.database.prepare("SELECT DISTINCT user_id FROM aggregator_sessions WHERE expires_at > ?");
    this.updateLastSeenStatement = this.database.prepare("UPDATE aggregator_users SET last_seen_at = ? WHERE id = ?");
    this.deleteExpiredSessionsStatement.run(this.now());
    if (this.enabled) {
      const existingAdmin = this.database.prepare("SELECT id FROM aggregator_users WHERE is_admin = 1 LIMIT 1").get();
      if (!existingAdmin) {
        const password = adminPassword!;
        const { hash, salt } = hashPassword(password);
        this.database.prepare("INSERT INTO aggregator_users (id, fio, fio_key, password_hash, password_salt, is_admin, permissions, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)")
          .run(randomBytes(16).toString("hex"), validateFio(adminFio), fioKey(adminFio), hash, salt, JSON.stringify(userPermissions), new Date().toISOString());
      }
    }
  }

  close(): void {
    this.database.close();
  }

  private recordUserActivity(userId: string, now: number, forcePersist = false): void {
    this.loggedOutUsers.delete(userId);
    const previousMemory = this.lastSeenInMemory.get(userId);
    if (previousMemory === undefined || now > previousMemory) {
      this.lastSeenInMemory.set(userId, now);
    }
    const previousPersisted = this.lastSeenPersistedAt.get(userId);
    if (forcePersist || previousPersisted === undefined || now - previousPersisted >= lastSeenPersistIntervalMs) {
      this.updateLastSeenStatement.run(now, userId);
      this.lastSeenPersistedAt.set(userId, now);
    }
  }

  private userWithPresence(user: StoredUser, now: number, activeSessionUsers?: Set<string>): AuthenticatedUser {
    const memorySeen = this.lastSeenInMemory.get(user.id);
    const effectiveLastSeenMs = memorySeen !== undefined && (user.lastSeenMs === null || memorySeen > user.lastSeenMs)
      ? memorySeen
      : user.lastSeenMs;
    const hasActiveSession = activeSessionUsers
      ? activeSessionUsers.has(user.id)
      : Boolean(this.countActiveUserSessionsStatement.get(user.id, now));
    const online = !this.loggedOutUsers.has(user.id)
      && effectiveLastSeenMs !== null
      && now - effectiveLastSeenMs <= userOnlineWindowMs
      && hasActiveSession;
    return {
      ...publicUser(user),
      lastSeenAt: effectiveLastSeenMs !== null ? new Date(effectiveLastSeenMs).toISOString() : null,
      online,
    };
  }

  currentUser(request: IncomingMessage, response?: ServerResponse): AuthenticatedUser | null {
    if (!this.enabled) return null;
    const token = cookieValue(request);
    if (!token) return null;
    const tokenHash = sessionTokenHash(token);
    const now = this.now();
    const session = this.findSessionStatement.get(tokenHash) as Record<string, unknown> | undefined;
    if (!session || typeof session.user_id !== "string" || typeof session.expires_at !== "number" || session.expires_at <= now) {
      this.deleteSessionStatement.run(tokenHash);
      return null;
    }
    const row = this.findByIdStatement.get(session.user_id) as Record<string, unknown> | undefined;
    if (!row) {
      this.deleteSessionStatement.run(tokenHash);
      return null;
    }
    if (response) {
      this.recordUserActivity(session.user_id, now);
      if (!response.headersSent && session.expires_at <= now + sessionLifetimeMs - sessionRenewIntervalMs) {
        this.extendSessionStatement.run(now + sessionLifetimeMs, tokenHash);
        setSessionCookie(response, token);
      }
    }
    return publicUser(storedUser(row));
  }

  private requireAdmin(request: IncomingMessage, response: ServerResponse): AuthenticatedUser | null {
    const user = this.currentUser(request, response);
    if (!user || !user.isAdmin) {
      serveJson(response, user ? 403 : 401, { message: user ? "Недостаточно прав." : "Требуется авторизация." });
      return null;
    }
    return user;
  }

  authorize(request: IncomingMessage, response: ServerResponse, permission: UserPermission | "admin" | null): AuthenticatedUser | null {
    if (!this.enabled) return null;
    const user = this.currentUser(request, response);
    if (!user) {
      serveJson(response, 401, { message: "Требуется авторизация." });
      return null;
    }
    if (!user.isAdmin && (permission === "admin" || permission !== null && !user.permissions.includes(permission))) {
      serveJson(response, 403, { message: "Недостаточно прав для этого раздела." });
      return null;
    }
    return user;
  }

  private pruneLoginFailures(now: number): void {
    if (this.loginFailures.size < maxRateLimitEntries) return;
    for (const [key, bucket] of this.loginFailures) {
      if (bucket.resetAt <= now) this.loginFailures.delete(key);
    }
    while (this.loginFailures.size >= maxRateLimitEntries) {
      const oldest = this.loginFailures.keys().next().value;
      if (!oldest) break;
      this.loginFailures.delete(oldest);
    }
  }

  private loginRetryAfterSeconds(ip: string, accountKey: string, now: number): number | null {
    const accountBucket = this.loginFailures.get(`acc:${ip}:${accountKey}`);
    const ipBucket = this.loginFailures.get(`ip:${ip}`);
    let blockedUntil = 0;
    if (accountBucket && accountBucket.resetAt > now && accountBucket.count >= maxFailedLoginsPerAccount) {
      blockedUntil = Math.max(blockedUntil, accountBucket.resetAt);
    }
    if (ipBucket && ipBucket.resetAt > now && ipBucket.count >= maxFailedLoginsPerIp) {
      blockedUntil = Math.max(blockedUntil, ipBucket.resetAt);
    }
    return blockedUntil > now ? Math.max(1, Math.ceil((blockedUntil - now) / 1000)) : null;
  }

  private recordLoginFailure(ip: string, accountKey: string, now: number): void {
    this.pruneLoginFailures(now);
    for (const key of [`acc:${ip}:${accountKey}`, `ip:${ip}`]) {
      const current = this.loginFailures.get(key);
      if (!current || current.resetAt <= now) {
        this.loginFailures.set(key, { count: 1, resetAt: now + loginWindowMs });
      } else {
        current.count += 1;
      }
    }
  }

  private clearAccountLoginFailures(ip: string, accountKey: string): void {
    this.loginFailures.delete(`acc:${ip}:${accountKey}`);
  }

  async serve(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
    const positionsRoute = url.pathname === "/api/users/positions";
    if (url.pathname.startsWith("/api/auth") || url.pathname === "/api/users" || url.pathname === "/api/users/order" || positionsRoute) {
      response.setHeader("Cache-Control", "no-store");
    }
    if (url.pathname === "/api/auth/users" && request.method === "GET") {
      serveJson(response, 200, { users: this.listUsers().filter((user) => !user.isAdmin).map(({ fio }) => ({ fio })) });
      return true;
    }
    if (url.pathname === "/api/auth/session" && request.method === "GET") {
      serveJson(response, 200, { enabled: this.enabled, user: this.currentUser(request, response) });
      return true;
    }
    if (url.pathname === "/api/auth/ping" && request.method === "POST") {
      const user = this.currentUser(request, response);
      if (!user) {
        serveJson(response, 401, { message: "Требуется авторизация." });
        return true;
      }
      serveJson(response, 200, { ok: true });
      return true;
    }
    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      try {
        const payload = await readJsonBody(request);
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new RequestBodyError(400, "fio and password are required");
        const fio = validateFio((payload as Record<string, unknown>).fio);
        const password = validatePassword((payload as Record<string, unknown>).password, true)!;
        const ip = clientIp(request);
        const accountKey = fioKey(fio);
        const now = this.now();
        const retryAfter = this.loginRetryAfterSeconds(ip, accountKey, now);
        if (retryAfter !== null) {
          response.setHeader("Retry-After", String(retryAfter));
          serveJson(response, 429, { message: "Слишком много неудачных попыток входа. Повторите позже." });
          return true;
        }
        const row = this.findByFioStatement.get(accountKey) as Record<string, unknown> | undefined;
        const user = row ? storedUser(row) : null;
        let verified = false;
        if (this.enabled && user) {
          verified = await verifyPasswordAsync(password, user.passwordHash, user.passwordSalt);
        } else {
          const dummy = await scryptAsync(password, dummySalt, 64);
          timingSafeEqual(dummy, dummyHash);
        }
        if (!this.enabled || !user || !verified) {
          this.recordLoginFailure(ip, accountKey, this.now());
          serveJson(response, 401, { message: "Неверные ФИО или пароль." });
          return true;
        }
        this.clearAccountLoginFailures(ip, accountKey);
        const token = randomBytes(32).toString("base64url");
        const issuedAt = this.now();
        const expiresAt = issuedAt + sessionLifetimeMs;
        this.deleteExpiredSessionsStatement.run(issuedAt);
        this.createSessionStatement.run(sessionTokenHash(token), user.id, expiresAt, new Date(issuedAt).toISOString());
        this.recordUserActivity(user.id, issuedAt, true);
        setSessionCookie(response, token);
        serveJson(response, 200, { user: publicUser(user) });
      } catch (error) {
        serveJson(response, error instanceof RequestBodyError ? error.statusCode : 400, { message: error instanceof RequestBodyError ? error.message : "Неверный запрос авторизации." });
      }
      return true;
    }
    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      const token = cookieValue(request);
      if (token) {
        const tokenHash = sessionTokenHash(token);
        const session = this.findSessionStatement.get(tokenHash) as Record<string, unknown> | undefined;
        this.deleteSessionStatement.run(tokenHash);
        if (session && typeof session.user_id === "string") {
          const now = this.now();
          if (!this.countActiveUserSessionsStatement.get(session.user_id, now)) {
            this.loggedOutUsers.add(session.user_id);
          }
        }
      }
      clearSessionCookie(response);
      serveJson(response, 200, { ok: true });
      return true;
    }
    if (positionsRoute) {
      if (!this.requireAdmin(request, response)) return true;
      try {
        if (request.method === "POST" || request.method === "PATCH") {
          const create = request.method === "POST";
          serveJson(response, create ? 201 : 200, { position: this.positions.save(await readJsonBody(request, 16 * 1024), create) });
        } else if (request.method === "DELETE") {
          this.positions.delete(await readJsonBody(request, 16 * 1024));
          serveJson(response, 204, null);
        } else if (request.method === "GET") {
          serveJson(response, 200, { positions: this.positions.list() });
        } else {
          response.setHeader("Allow", "GET, POST, PATCH, DELETE");
          serveJson(response, 405, { message: "Method not allowed" });
        }
      } catch (error) {
        serveJson(response, error instanceof RequestBodyError ? error.statusCode : 500,
          { message: error instanceof RequestBodyError ? error.message : "Не удалось сохранить должность." });
      }
      return true;
    }
    if (url.pathname === "/api/users" || url.pathname === "/api/users/order") {
      const user = this.requireAdmin(request, response);
      if (!user) return true;
      try {
        if (url.pathname === "/api/users/order") {
          if (request.method !== "PUT") {
            response.setHeader("Allow", "PUT");
            serveJson(response, 405, { message: "Method not allowed" });
          } else {
            this.reorderUsers(await readJsonBody(request));
            serveJson(response, 200, { ok: true });
          }
        } else if (request.method === "GET") {
          serveJson(response, 200, { users: this.listUsers(true), positions: this.positions.list() });
        } else if (request.method === "POST") {
          const payload = await readJsonBody(request);
          const input = this.parseUserInput(payload, true);
          serveJson(response, 201, { user: this.createUser(input) });
        } else if (request.method === "PATCH") {
          const payload = await readJsonBody(request);
          if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new RequestBodyError(400, "id is required");
          const value = payload as Record<string, unknown>;
          if (typeof value.id !== "string") throw new RequestBodyError(400, "id is required");
          const input = this.parseUserInput(payload, false);
          serveJson(response, 200, { user: this.updateUser(value.id, input) });
        } else if (request.method === "DELETE") {
          const payload = await readJsonBody(request);
          if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new RequestBodyError(400, "id is required");
          const value = payload as Record<string, unknown>;
          if (typeof value.id !== "string") throw new RequestBodyError(400, "id is required");
          this.deleteUser(value.id, user.id);
          serveJson(response, 204, null);
        } else {
          response.setHeader("Allow", "GET, POST, PATCH, DELETE");
          serveJson(response, 405, { message: "Method not allowed" });
        }
      } catch (error) {
        const status = error instanceof RequestBodyError ? error.statusCode : error instanceof Error && error.message.includes("already") ? 409 : 400;
        const message = error instanceof RequestBodyError
          ? error.message
          : error instanceof Error && ["User not found", "User with this FIO already exists", "Администратора удалить нельзя."].includes(error.message)
            ? error.message
            : "Не удалось сохранить пользователя.";
        serveJson(response, status, { message });
      }
      return true;
    }
    return false;
  }

  private parseUserInput(payload: unknown, passwordRequired: boolean): UserInput {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new RequestBodyError(400, "User object is required");
    const value = payload as Record<string, unknown>;
    return {
      fio: validateFio(value.fio), password: validatePassword(value.password, passwordRequired), permissions: parsePermissions(value.permissions),
      positionId: value.positionId == null ? value.positionId : parsePositionId(value.positionId),
      oneCUser: parseOneCUser(value.oneCUser),
    };
  }

  private listUsers(includePresence = false): AuthenticatedUser[] {
    const now = includePresence ? this.now() : 0;
    const activeSessionUsers = includePresence
      ? new Set(
        this.listActiveSessionUsersStatement.all(now)
          .map((row) => row.user_id)
          .filter((id): id is string => typeof id === "string"),
      )
      : undefined;
    return this.listStatement.all().map((row) => {
      const user = storedUser(row as Record<string, unknown>);
      return includePresence ? this.userWithPresence(user, now, activeSessionUsers) : publicUser(user);
    });
  }

  private reorderUsers(payload: unknown): void {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new RequestBodyError(400, "userIds is required");
    const ids = (payload as Record<string, unknown>).userIds;
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length) {
      throw new RequestBodyError(400, "userIds must contain unique user IDs");
    }
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const users = this.database.prepare("SELECT id FROM aggregator_users").all();
      const knownIds = new Set(users.map((user) => user.id));
      if (ids.length !== knownIds.size || ids.some((id) => !knownIds.has(id))) {
        throw new RequestBodyError(409, "Список пользователей изменился. Обновите страницу и повторите перестановку.");
      }
      this.database.exec("DELETE FROM aggregator_user_order");
      const insert = this.database.prepare("INSERT INTO aggregator_user_order (user_id, position) VALUES (?, ?)");
      ids.forEach((id, position) => insert.run(id, position));
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  private createUser(input: UserInput): AuthenticatedUser {
    if (!input.password) throw new RequestBodyError(400, "password is required");
    if (this.findByFioStatement.get(fioKey(input.fio))) throw new Error("User with this FIO already exists");
    if (input.positionId) this.positions.requireExisting(input.positionId);
    const { hash, salt } = hashPassword(input.password);
    const id = randomBytes(16).toString("hex");
    this.database.prepare("INSERT INTO aggregator_users (id, fio, fio_key, password_hash, password_salt, is_admin, permissions, created_at, position_id, onec_user_id, onec_user_name) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)")
      .run(id, input.fio, fioKey(input.fio), hash, salt, JSON.stringify(input.permissions), new Date().toISOString(), input.positionId ?? null, input.oneCUser?.id ?? null, input.oneCUser?.name ?? null);
    return publicUser(storedUser(this.findByIdStatement.get(id)!));
  }

  private updateUser(id: string, input: UserInput): AuthenticatedUser {
    const row = this.findByIdStatement.get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error("User not found");
    const existing = storedUser(row);
    const duplicate = this.findByFioStatement.get(fioKey(input.fio)) as Record<string, unknown> | undefined;
    if (duplicate && duplicate.id !== id) throw new Error("User with this FIO already exists");
    if (input.positionId) this.positions.requireExisting(input.positionId);
    const credentials = input.password ? hashPassword(input.password) : { hash: existing.passwordHash, salt: existing.passwordSalt };
    this.database.prepare(`UPDATE aggregator_users SET fio = ?, fio_key = ?, password_hash = ?, password_salt = ?, permissions = ?,
      position_id = CASE WHEN ? THEN ? ELSE position_id END,
      onec_user_id = CASE WHEN ? THEN ? ELSE onec_user_id END,
      onec_user_name = CASE WHEN ? THEN ? ELSE onec_user_name END WHERE id = ?`)
      .run(input.fio, fioKey(input.fio), credentials.hash, credentials.salt, JSON.stringify(input.permissions),
        Number(input.positionId !== undefined), input.positionId ?? null,
        Number(input.oneCUser !== undefined), input.oneCUser?.id ?? null,
        Number(input.oneCUser !== undefined), input.oneCUser?.name ?? null, id);
    if (input.password) {
      this.deleteUserSessionsStatement.run(id);
      this.loggedOutUsers.add(id);
    }
    return this.userWithPresence(storedUser(this.findByIdStatement.get(id)!), this.now());
  }

  private deleteUser(id: string, currentUserId: string): void {
    const row = this.findByIdStatement.get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error("User not found");
    const user = storedUser(row);
    if (id === currentUserId || user.isAdmin) throw new Error("Администратора удалить нельзя.");
    this.database.prepare("DELETE FROM aggregator_users WHERE id = ?").run(id);
    this.database.prepare("DELETE FROM aggregator_user_order WHERE user_id = ?").run(id);
    this.deleteUserSessionsStatement.run(id);
    this.loggedOutUsers.delete(id);
    this.lastSeenInMemory.delete(id);
    this.lastSeenPersistedAt.delete(id);
  }
}
