import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, RequestBodyError } from "../http/request-body.ts";
import { serveJson } from "../http/responses.ts";
import {
  buildOtpAuthUri,
  formatTotpSecretForDisplay,
  generateTotpSecret,
  normalizeTotpCode,
  renderQrCodeSvg,
  verifyTotpCode,
} from "./totp.ts";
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

export type AuthEventType =
  | "login_success"
  | "login_failed"
  | "login_2fa_required"
  | "login_2fa_failed"
  | "login_rate_limited"
  | "logout"
  | "auto_logout"
  | "force_logout"
  | "totp_enabled"
  | "totp_reset"
  | "totp_disabled"
  | "auto_logout_schedule_updated";

export interface AuthHistoryEntry {
  id: number;
  userId: string | null;
  fio: string;
  eventType: AuthEventType;
  success: boolean;
  ip: string | null;
  userAgent: string | null;
  details: string | null;
  createdAt: string;
}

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
  totpEnabled?: boolean;
  autoLogoutTime?: string | null;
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
  autoLogoutTime?: string | null;
}

interface StoredUser extends AuthenticatedUser {
  passwordHash: string;
  passwordSalt: string;
  totpSecret: string | null;
  totpPendingSecret: string | null;
  totpPendingExpiresAt: number | null;
  totpLastStep: number | null;
  lastAutoLogoutAt: number | null;
  lastSeenMs: number | null;
}

interface TotpChallenge {
  userId: string;
  fio: string;
  ip: string;
  passwordHash: string;
  expiresAt: number;
  attempts: number;
}

interface AutoLogoutScheduleEntry {
  fio: string;
  time: string;
  lastCutoffMs: number | null;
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
const maxFailedTotpPerAccountGlobal = 5;
const maxRateLimitEntries = 5_000;
const totpChallengeTtlMs = 5 * 60 * 1000;
const totpPendingSetupTtlMs = 15 * 60 * 1000;
const maxTotpChallengeAttempts = 5;
const maxTotpChallenges = 2_000;
const maxActiveTotpChallengesPerUser = 3;
const samaraOffsetMs = 4 * 60 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;
const autoLogoutCheckIntervalMs = 30 * 1000;
const authHistoryMaxRows = 50_000;
const authHistoryPruneEveryWrites = 250;
const maxUserAgentLength = 512;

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

export function parseAutoLogoutTime(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new RequestBodyError(400, "autoLogoutTime must be HH:MM or null");
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) {
    throw new RequestBodyError(400, "Время автоматического выхода должно быть в формате ЧЧ:ММ (например, 00:00).");
  }
  return trimmed;
}

/** Most recent daily cutoff timestamp (UTC ms) for a HH:MM schedule in Samara time (UTC+4). */
export function mostRecentDailyCutoffMs(timeHHMM: string, nowMs: number): number {
  const hours = Number(timeHHMM.slice(0, 2));
  const minutes = Number(timeHHMM.slice(3, 5));
  const localNow = nowMs + samaraOffsetMs;
  const localMidnight = Math.floor(localNow / dayMs) * dayMs;
  const todayCutoffLocal = localMidnight + (hours * 60 + minutes) * 60_000;
  const cutoffLocal = localNow >= todayCutoffLocal ? todayCutoffLocal : todayCutoffLocal - dayMs;
  return cutoffLocal - samaraOffsetMs;
}

function requestUserAgent(request: IncomingMessage | null | undefined): string | null {
  const raw = request?.headers?.["user-agent"];
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return cleaned ? cleaned.slice(0, maxUserAgentLength) : null;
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
  const totpEnabled = row.totp_enabled === 1 && typeof row.totp_secret === "string" && row.totp_secret.length > 0;
  const autoLogoutTime = typeof row.auto_logout_time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.auto_logout_time)
    ? row.auto_logout_time
    : null;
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
    totpEnabled,
    autoLogoutTime,
    lastSeenMs: typeof row.last_seen_at === "number" && Number.isFinite(row.last_seen_at) ? row.last_seen_at : null,
    passwordHash: row.password_hash,
    passwordSalt: row.password_salt,
    totpSecret: typeof row.totp_secret === "string" && row.totp_secret ? row.totp_secret : null,
    totpPendingSecret: typeof row.totp_pending_secret === "string" && row.totp_pending_secret ? row.totp_pending_secret : null,
    totpPendingExpiresAt: typeof row.totp_pending_expires_at === "number" && Number.isFinite(row.totp_pending_expires_at) ? row.totp_pending_expires_at : null,
    totpLastStep: typeof row.totp_last_step === "number" && Number.isFinite(row.totp_last_step) ? row.totp_last_step : null,
    lastAutoLogoutAt: typeof row.last_auto_logout_at === "number" && Number.isFinite(row.last_auto_logout_at) ? row.last_auto_logout_at : null,
  };
}

function publicUser(user: StoredUser): AuthenticatedUser {
  const {
    passwordHash,
    passwordSalt,
    totpSecret,
    totpPendingSecret,
    totpPendingExpiresAt,
    totpLastStep,
    lastAutoLogoutAt,
    lastSeenMs,
    ...visible
  } = user;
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
  private readonly deleteUserSessionsBeforeStatement: StatementSync;
  private readonly deleteOtherUserSessionsStatement: StatementSync;
  private readonly countActiveUserSessionsStatement: StatementSync;
  private readonly listActiveSessionUsersStatement: StatementSync;
  private readonly updateLastSeenStatement: StatementSync;
  private readonly updateLastAutoLogoutStatement: StatementSync;
  private readonly updateTotpPendingStatement: StatementSync;
  private readonly activateTotpStatement: StatementSync;
  private readonly disableTotpStatement: StatementSync;
  private readonly updateTotpLastStepStatement: StatementSync;
  private readonly insertAuthEventStatement: StatementSync;
  private readonly loginFailures = new Map<string, RateLimitBucket>();
  private readonly totpChallenges = new Map<string, TotpChallenge>();
  private readonly autoLogoutSchedules = new Map<string, AutoLogoutScheduleEntry>();
  private readonly lastSeenInMemory = new Map<string, number>();
  private readonly lastSeenPersistedAt = new Map<string, number>();
  private readonly loggedOutUsers = new Set<string>();
  private readonly now: () => number;
  private autoLogoutTimer: ReturnType<typeof setInterval> | null = null;
  private authEventsWritten = 0;
  private closed = false;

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
      CREATE TABLE IF NOT EXISTS aggregator_auth_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT,
        fio TEXT NOT NULL,
        event_type TEXT NOT NULL,
        success INTEGER NOT NULL CHECK (success IN (0, 1)),
        ip TEXT,
        user_agent TEXT,
        details TEXT,
        created_at INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS aggregator_auth_events_user_time_idx ON aggregator_auth_events (user_id, created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS aggregator_auth_events_time_idx ON aggregator_auth_events (created_at DESC, id DESC);
    `);
    this.positions = new UserPositionStore(this.database);
    const userColumns = new Set(this.database.prepare("PRAGMA table_info(aggregator_users)").all().map((column) => column.name));
    if (!userColumns.has("onec_user_id")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN onec_user_id TEXT");
    if (!userColumns.has("onec_user_name")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN onec_user_name TEXT");
    if (!userColumns.has("last_seen_at")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN last_seen_at INTEGER");
    if (!userColumns.has("totp_secret")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_secret TEXT");
    if (!userColumns.has("totp_enabled")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0");
    if (!userColumns.has("totp_pending_secret")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_pending_secret TEXT");
    if (!userColumns.has("totp_pending_expires_at")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_pending_expires_at INTEGER");
    if (!userColumns.has("totp_last_step")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_last_step INTEGER");
    if (!userColumns.has("auto_logout_time")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN auto_logout_time TEXT");
    if (!userColumns.has("last_auto_logout_at")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN last_auto_logout_at INTEGER");
    const sessionColumns = new Set(this.database.prepare("PRAGMA table_info(aggregator_sessions)").all().map((column) => column.name));
    if (!sessionColumns.has("created_at_ms")) {
      this.database.exec("ALTER TABLE aggregator_sessions ADD COLUMN created_at_ms INTEGER");
      const updateSessionCreatedMs = this.database.prepare("UPDATE aggregator_sessions SET created_at_ms = ? WHERE token_hash = ?");
      for (const row of this.database.prepare("SELECT token_hash, created_at FROM aggregator_sessions WHERE created_at_ms IS NULL").all()) {
        const parsed = typeof row.created_at === "string" ? Date.parse(row.created_at) : Number.NaN;
        updateSessionCreatedMs.run(Number.isFinite(parsed) ? parsed : this.now(), row.token_hash as string);
      }
    }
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
      u.position_id, u.onec_user_id, u.onec_user_name, u.last_seen_at,
      u.totp_secret, u.totp_enabled, u.totp_pending_secret, u.totp_pending_expires_at, u.totp_last_step,
      u.auto_logout_time, u.last_auto_logout_at,
      p.hide_article, p.hide_brand, p.all_open_repairs, p.can_change_repair_status, p.can_add_order_drafts, p.repair_settings, p.pricing_settings
      FROM aggregator_users u LEFT JOIN aggregator_user_positions p ON p.id = u.position_id`;
    this.findByIdStatement = this.database.prepare(`${selectUser} WHERE u.id = ?`);
    this.findByFioStatement = this.database.prepare(`${selectUser} WHERE u.fio_key = ?`);
    this.listStatement = this.database.prepare(`${selectUser}
      LEFT JOIN aggregator_user_order o ON o.user_id = u.id
      ORDER BY o.position IS NULL, o.position, u.is_admin DESC, u.fio_key ASC`);
    this.findSessionStatement = this.database.prepare("SELECT user_id, expires_at, created_at_ms FROM aggregator_sessions WHERE token_hash = ?");
    this.createSessionStatement = this.database.prepare("INSERT INTO aggregator_sessions (token_hash, user_id, expires_at, created_at, created_at_ms) VALUES (?, ?, ?, ?, ?)");
    this.extendSessionStatement = this.database.prepare("UPDATE aggregator_sessions SET expires_at = ? WHERE token_hash = ?");
    this.deleteSessionStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE token_hash = ?");
    this.deleteExpiredSessionsStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE expires_at <= ?");
    this.deleteUserSessionsStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE user_id = ?");
    this.deleteUserSessionsBeforeStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE user_id = ? AND COALESCE(created_at_ms, 0) < ?");
    this.deleteOtherUserSessionsStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE user_id = ? AND token_hash != ?");
    this.countActiveUserSessionsStatement = this.database.prepare("SELECT 1 FROM aggregator_sessions WHERE user_id = ? AND expires_at > ? LIMIT 1");
    this.listActiveSessionUsersStatement = this.database.prepare("SELECT DISTINCT user_id FROM aggregator_sessions WHERE expires_at > ?");
    this.updateLastSeenStatement = this.database.prepare("UPDATE aggregator_users SET last_seen_at = ? WHERE id = ?");
    this.updateLastAutoLogoutStatement = this.database.prepare("UPDATE aggregator_users SET last_auto_logout_at = ? WHERE id = ?");
    this.updateTotpPendingStatement = this.database.prepare("UPDATE aggregator_users SET totp_pending_secret = ?, totp_pending_expires_at = ? WHERE id = ?");
    this.activateTotpStatement = this.database.prepare("UPDATE aggregator_users SET totp_secret = ?, totp_enabled = 1, totp_pending_secret = NULL, totp_pending_expires_at = NULL, totp_last_step = ? WHERE id = ?");
    this.disableTotpStatement = this.database.prepare("UPDATE aggregator_users SET totp_secret = NULL, totp_enabled = 0, totp_pending_secret = NULL, totp_pending_expires_at = NULL, totp_last_step = NULL WHERE id = ?");
    this.updateTotpLastStepStatement = this.database.prepare("UPDATE aggregator_users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)");
    this.insertAuthEventStatement = this.database.prepare(
      "INSERT INTO aggregator_auth_events (user_id, fio, event_type, success, ip, user_agent, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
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
    this.reloadAutoLogoutSchedules();
    this.runScheduledAutoLogouts();
    if (this.enabled) {
      this.autoLogoutTimer = setInterval(() => {
        try { this.runScheduledAutoLogouts(); } catch { /* Keep timer alive on transient errors. */ }
      }, autoLogoutCheckIntervalMs);
      this.autoLogoutTimer.unref();
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.autoLogoutTimer !== null) {
      clearInterval(this.autoLogoutTimer);
      this.autoLogoutTimer = null;
    }
    this.database.close();
  }

  private reloadAutoLogoutSchedules(): void {
    this.autoLogoutSchedules.clear();
    const rows = this.database
      .prepare("SELECT id, fio, auto_logout_time, last_auto_logout_at FROM aggregator_users WHERE auto_logout_time IS NOT NULL")
      .all();
    for (const row of rows) {
      if (typeof row.id === "string" && typeof row.fio === "string" && typeof row.auto_logout_time === "string") {
        this.autoLogoutSchedules.set(row.id, {
          fio: row.fio,
          time: row.auto_logout_time,
          lastCutoffMs: typeof row.last_auto_logout_at === "number" && Number.isFinite(row.last_auto_logout_at)
            ? row.last_auto_logout_at
            : null,
        });
      }
    }
  }

  private enforceAutoLogoutEntry(userId: string, entry: AutoLogoutScheduleEntry, now: number): number {
    const cutoffMs = mostRecentDailyCutoffMs(entry.time, now);
    if (entry.lastCutoffMs !== null && entry.lastCutoffMs >= cutoffMs) return 0;
    const deleted = Number(this.deleteUserSessionsBeforeStatement.run(userId, cutoffMs).changes ?? 0);
    this.updateLastAutoLogoutStatement.run(cutoffMs, userId);
    entry.lastCutoffMs = cutoffMs;
    if (deleted > 0) {
      this.revokeUserTotpChallenges(userId);
      if (!this.countActiveUserSessionsStatement.get(userId, now)) {
        this.loggedOutUsers.add(userId);
      }
      this.recordAuthEvent({
        userId,
        fio: entry.fio,
        eventType: "auto_logout",
        success: true,
        details: `Автовыход по расписанию (${entry.time}, завершено сессий: ${deleted})`,
        now,
      });
    }
    return deleted;
  }

  runScheduledAutoLogouts(): number {
    if (this.autoLogoutSchedules.size === 0) return 0;
    const now = this.now();
    let totalRevoked = 0;
    for (const [userId, entry] of this.autoLogoutSchedules) {
      totalRevoked += this.enforceAutoLogoutEntry(userId, entry, now);
    }
    return totalRevoked;
  }

  private recordAuthEvent(params: {
    userId: string | null;
    fio: string;
    eventType: AuthEventType;
    success: boolean;
    ip?: string | null;
    userAgent?: string | null;
    details?: string | null;
    now?: number;
  }): void {
    const timestamp = params.now ?? this.now();
    this.insertAuthEventStatement.run(
      params.userId,
      params.fio,
      params.eventType,
      params.success ? 1 : 0,
      params.ip ?? null,
      params.userAgent ?? null,
      params.details ?? null,
      timestamp,
    );
    this.authEventsWritten += 1;
    if (this.authEventsWritten >= authHistoryPruneEveryWrites) {
      this.authEventsWritten = 0;
      this.database.prepare(
        "DELETE FROM aggregator_auth_events WHERE id <= (SELECT id FROM aggregator_auth_events ORDER BY id DESC LIMIT 1 OFFSET ?)",
      ).run(authHistoryMaxRows);
    }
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
    const user = storedUser(row);
    if (user.autoLogoutTime) {
      const cutoffMs = mostRecentDailyCutoffMs(user.autoLogoutTime, now);
      const createdAtMs = typeof session.created_at_ms === "number" && Number.isFinite(session.created_at_ms)
        ? session.created_at_ms
        : 0;
      if (createdAtMs < cutoffMs) {
        const scheduleEntry = this.autoLogoutSchedules.get(user.id) ?? {
          fio: user.fio,
          time: user.autoLogoutTime,
          lastCutoffMs: user.lastAutoLogoutAt,
        };
        this.autoLogoutSchedules.set(user.id, scheduleEntry);
        this.enforceAutoLogoutEntry(user.id, scheduleEntry, now);
        this.deleteSessionStatement.run(tokenHash);
        return null;
      }
    }
    if (response) {
      this.recordUserActivity(session.user_id, now);
      if (!response.headersSent && session.expires_at <= now + sessionLifetimeMs - sessionRenewIntervalMs) {
        this.extendSessionStatement.run(now + sessionLifetimeMs, tokenHash);
        setSessionCookie(response, token);
      }
    }
    return publicUser(user);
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

  private clearAccountLoginFailures(ip: string, accountKey: string, userId?: string): void {
    this.loginFailures.delete(`acc:${ip}:${accountKey}`);
    if (userId) this.loginFailures.delete(`totp-acc:${userId}`);
  }

  private totpAccountRetryAfterSeconds(userId: string, now: number): number | null {
    const bucket = this.loginFailures.get(`totp-acc:${userId}`);
    if (bucket && bucket.resetAt > now && bucket.count >= maxFailedTotpPerAccountGlobal) {
      return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    }
    return null;
  }

  private recordTotpFailure(ip: string, accountKey: string, userId: string, now: number): void {
    this.recordLoginFailure(ip, accountKey, now);
    const key = `totp-acc:${userId}`;
    const current = this.loginFailures.get(key);
    if (!current || current.resetAt <= now) {
      this.loginFailures.set(key, { count: 1, resetAt: now + loginWindowMs });
    } else {
      current.count += 1;
    }
  }

  private revokeUserTotpChallenges(userId: string): void {
    for (const [token, challenge] of this.totpChallenges) {
      if (challenge.userId === userId) this.totpChallenges.delete(token);
    }
  }

  private pruneTotpChallenges(now: number): void {
    for (const [token, challenge] of this.totpChallenges) {
      if (challenge.expiresAt <= now) this.totpChallenges.delete(token);
    }
    while (this.totpChallenges.size >= maxTotpChallenges) {
      const oldest = this.totpChallenges.keys().next().value;
      if (!oldest) break;
      this.totpChallenges.delete(oldest);
    }
  }

  private createTotpChallenge(user: StoredUser, ip: string, now: number): string {
    this.pruneTotpChallenges(now);
    // Replace existing challenge for the same user+IP and cap concurrent challenges per user.
    const userChallengeTokens: string[] = [];
    for (const [existingToken, existing] of this.totpChallenges) {
      if (existing.userId !== user.id) continue;
      if (existing.ip === ip) {
        this.totpChallenges.delete(existingToken);
      } else {
        userChallengeTokens.push(existingToken);
      }
    }
    while (userChallengeTokens.length >= maxActiveTotpChallengesPerUser) {
      const oldest = userChallengeTokens.shift();
      if (oldest) this.totpChallenges.delete(oldest);
    }
    const token = randomBytes(32).toString("base64url");
    this.totpChallenges.set(token, {
      userId: user.id,
      fio: user.fio,
      ip,
      passwordHash: user.passwordHash,
      expiresAt: now + totpChallengeTtlMs,
      attempts: 0,
    });
    return token;
  }

  private issueSession(user: StoredUser, request: IncomingMessage, response: ServerResponse, details: string): void {
    const token = randomBytes(32).toString("base64url");
    const issuedAt = this.now();
    const expiresAt = issuedAt + sessionLifetimeMs;
    this.deleteExpiredSessionsStatement.run(issuedAt);
    this.createSessionStatement.run(sessionTokenHash(token), user.id, expiresAt, new Date(issuedAt).toISOString(), issuedAt);
    this.recordUserActivity(user.id, issuedAt, true);
    this.recordAuthEvent({
      userId: user.id,
      fio: user.fio,
      eventType: "login_success",
      success: true,
      ip: clientIp(request),
      userAgent: requestUserAgent(request),
      details,
      now: issuedAt,
    });
    setSessionCookie(response, token);
  }

  async serve(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
    const positionsRoute = url.pathname === "/api/users/positions";
    if (url.pathname.startsWith("/api/auth") || url.pathname === "/api/users" || url.pathname.startsWith("/api/users/")) {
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
        const body = payload as Record<string, unknown>;
        const fio = validateFio(body.fio);
        const password = validatePassword(body.password, true)!;
        const ip = clientIp(request);
        const userAgent = requestUserAgent(request);
        const accountKey = fioKey(fio);
        const now = this.now();
        const row = this.findByFioStatement.get(accountKey) as Record<string, unknown> | undefined;
        const user = row ? storedUser(row) : null;
        const retryAfter = this.loginRetryAfterSeconds(ip, accountKey, now);
        if (retryAfter !== null) {
          this.recordAuthEvent({
            userId: user?.id ?? null,
            fio: user?.fio ?? fio,
            eventType: "login_rate_limited",
            success: false,
            ip,
            userAgent,
            details: `Блокировка входа (${retryAfter} сек.)`,
            now,
          });
          response.setHeader("Retry-After", String(retryAfter));
          serveJson(response, 429, { message: "Слишком много неудачных попыток входа. Повторите позже." });
          return true;
        }
        let verified = false;
        if (this.enabled && user) {
          verified = await verifyPasswordAsync(password, user.passwordHash, user.passwordSalt);
        } else {
          const dummy = await scryptAsync(password, dummySalt, 64);
          timingSafeEqual(dummy, dummyHash);
        }
        if (!this.enabled || !user || !verified) {
          const failAt = this.now();
          this.recordLoginFailure(ip, accountKey, failAt);
          this.recordAuthEvent({
            userId: user?.id ?? null,
            fio: user?.fio ?? fio,
            eventType: "login_failed",
            success: false,
            ip,
            userAgent,
            details: user ? "Неверный пароль" : "Пользователь не найден",
            now: failAt,
          });
          serveJson(response, 401, { message: "Неверные ФИО или пароль." });
          return true;
        }
        if (user.totpEnabled && user.totpSecret) {
          const inlineCode = typeof body.totpCode === "string" ? body.totpCode : "";
          const verifyNow = this.now();
          const totpRetryAfter = this.totpAccountRetryAfterSeconds(user.id, verifyNow);
          if (totpRetryAfter !== null) {
            this.recordAuthEvent({
              userId: user.id,
              fio: user.fio,
              eventType: "login_rate_limited",
              success: false,
              ip,
              userAgent,
              details: `Блокировка 2FA по аккаунту (${totpRetryAfter} сек.)`,
              now: verifyNow,
            });
            response.setHeader("Retry-After", String(totpRetryAfter));
            serveJson(response, 429, { message: "Слишком много неудачных попыток ввода кода 2FA. Повторите позже." });
            return true;
          }
          if (!inlineCode) {
            const challengeToken = this.createTotpChallenge(user, ip, verifyNow);
            this.recordAuthEvent({
              userId: user.id,
              fio: user.fio,
              eventType: "login_2fa_required",
              success: true,
              ip,
              userAgent,
              details: "Пароль верный, ожидание кода Google Authenticator",
              now: verifyNow,
            });
            serveJson(response, 200, { requiresTotp: true, challengeToken, fio: user.fio });
            return true;
          }
          const check = verifyTotpCode(user.totpSecret, inlineCode, verifyNow, {
            window: 1,
            lastAcceptedStep: user.totpLastStep,
          });
          if (!check.valid) {
            this.recordTotpFailure(ip, accountKey, user.id, verifyNow);
            this.recordAuthEvent({
              userId: user.id,
              fio: user.fio,
              eventType: "login_2fa_failed",
              success: false,
              ip,
              userAgent,
              details: "Неверный код Google Authenticator",
              now: verifyNow,
            });
            serveJson(response, 401, { message: "Неверный код из Google Authenticator." });
            return true;
          }
          const consumed = Number(this.updateTotpLastStepStatement.run(check.step, user.id, check.step).changes ?? 0);
          if (consumed !== 1) {
            this.recordTotpFailure(ip, accountKey, user.id, verifyNow);
            this.recordAuthEvent({
              userId: user.id,
              fio: user.fio,
              eventType: "login_2fa_failed",
              success: false,
              ip,
              userAgent,
              details: "Повторное использование кода Google Authenticator",
              now: verifyNow,
            });
            serveJson(response, 401, { message: "Этот код уже был использован. Дождитесь нового кода." });
            return true;
          }
          this.clearAccountLoginFailures(ip, accountKey, user.id);
          this.issueSession(user, request, response, "Вход с Google Authenticator (2FA)");
          serveJson(response, 200, { user: publicUser(user) });
          return true;
        }
        this.clearAccountLoginFailures(ip, accountKey, user.id);
        this.issueSession(user, request, response, "Вход по паролю");
        serveJson(response, 200, { user: publicUser(user) });
      } catch (error) {
        serveJson(response, error instanceof RequestBodyError ? error.statusCode : 400, { message: error instanceof RequestBodyError ? error.message : "Неверный запрос авторизации." });
      }
      return true;
    }
    if (url.pathname === "/api/auth/login/totp" && request.method === "POST") {
      try {
        const payload = await readJsonBody(request);
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          throw new RequestBodyError(400, "challengeToken and code are required");
        }
        const body = payload as Record<string, unknown>;
        const challengeToken = typeof body.challengeToken === "string" ? body.challengeToken : "";
        const code = typeof body.code === "string" ? body.code : "";
        if (!challengeToken || !code) {
          throw new RequestBodyError(400, "Введите 6-значный код из Google Authenticator.");
        }
        const now = this.now();
        this.pruneTotpChallenges(now);
        const challenge = this.totpChallenges.get(challengeToken);
        const ip = clientIp(request);
        const userAgent = requestUserAgent(request);
        if (!challenge || challenge.expiresAt <= now || challenge.ip !== ip) {
          if (challenge && challenge.expiresAt <= now) this.totpChallenges.delete(challengeToken);
          serveJson(response, 401, { message: "Сессия подтверждения истекла. Введите пароль заново.", challengeExpired: true });
          return true;
        }
        const accountKey = fioKey(challenge.fio);
        const retryAfter = Math.max(
          this.loginRetryAfterSeconds(ip, accountKey, now) ?? 0,
          this.totpAccountRetryAfterSeconds(challenge.userId, now) ?? 0,
        );
        if (retryAfter > 0) {
          this.recordAuthEvent({
            userId: challenge.userId,
            fio: challenge.fio,
            eventType: "login_rate_limited",
            success: false,
            ip,
            userAgent,
            details: `Блокировка 2FA (${retryAfter} сек.)`,
            now,
          });
          response.setHeader("Retry-After", String(retryAfter));
          serveJson(response, 429, { message: "Слишком много неудачных попыток входа. Повторите позже." });
          return true;
        }
        const row = this.findByIdStatement.get(challenge.userId) as Record<string, unknown> | undefined;
        const user = row ? storedUser(row) : null;
        if (!this.enabled || !user || !user.totpEnabled || !user.totpSecret || user.passwordHash !== challenge.passwordHash) {
          this.totpChallenges.delete(challengeToken);
          serveJson(response, 401, { message: "Сессия подтверждения недействительна. Введите пароль заново.", challengeExpired: true });
          return true;
        }
        const check = verifyTotpCode(user.totpSecret, code, now, {
          window: 1,
          lastAcceptedStep: user.totpLastStep,
        });
        if (!check.valid) {
          challenge.attempts += 1;
          if (challenge.attempts >= maxTotpChallengeAttempts) {
            this.totpChallenges.delete(challengeToken);
          }
          this.recordTotpFailure(ip, accountKey, user.id, now);
          this.recordAuthEvent({
            userId: user.id,
            fio: user.fio,
            eventType: "login_2fa_failed",
            success: false,
            ip,
            userAgent,
            details: "Неверный код Google Authenticator",
            now,
          });
          serveJson(response, 401, {
            message: challenge.attempts >= maxTotpChallengeAttempts
              ? "Превышено число попыток ввода кода. Введите пароль заново."
              : "Неверный код из Google Authenticator.",
            challengeExpired: challenge.attempts >= maxTotpChallengeAttempts,
          });
          return true;
        }
        const consumed = Number(this.updateTotpLastStepStatement.run(check.step, user.id, check.step).changes ?? 0);
        if (consumed !== 1) {
          this.recordTotpFailure(ip, accountKey, user.id, now);
          this.recordAuthEvent({
            userId: user.id,
            fio: user.fio,
            eventType: "login_2fa_failed",
            success: false,
            ip,
            userAgent,
            details: "Повторное использование кода Google Authenticator",
            now,
          });
          serveJson(response, 401, { message: "Этот код уже был использован. Дождитесь нового кода." });
          return true;
        }
        this.totpChallenges.delete(challengeToken);
        this.clearAccountLoginFailures(ip, accountKey, user.id);
        this.issueSession(user, request, response, "Вход с Google Authenticator (2FA)");
        serveJson(response, 200, { user: publicUser(user) });
      } catch (error) {
        serveJson(response, error instanceof RequestBodyError ? error.statusCode : 400, { message: error instanceof RequestBodyError ? error.message : "Неверный запрос подтверждения 2FA." });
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
          const row = this.findByIdStatement.get(session.user_id) as Record<string, unknown> | undefined;
          const fio = row && typeof row.fio === "string" ? row.fio : "Пользователь";
          this.recordAuthEvent({
            userId: session.user_id,
            fio,
            eventType: "logout",
            success: true,
            ip: clientIp(request),
            userAgent: requestUserAgent(request),
            details: "Выход вручную",
            now,
          });
          if (!this.countActiveUserSessionsStatement.get(session.user_id, now)) {
            this.loggedOutUsers.add(session.user_id);
          }
        }
      }
      clearSessionCookie(response);
      serveJson(response, 200, { ok: true });
      return true;
    }
    if (url.pathname === "/api/users/totp/setup" && request.method === "POST") {
      const admin = this.requireAdmin(request, response);
      if (!admin) return true;
      try {
        const payload = await readJsonBody(request, 16 * 1024);
        if (!payload || typeof payload !== "object" || Array.isArray(payload) || typeof (payload as Record<string, unknown>).id !== "string") {
          throw new RequestBodyError(400, "id is required");
        }
        const result = this.setupUserTotp((payload as Record<string, unknown>).id as string);
        serveJson(response, 200, result);
      } catch (error) {
        const status = error instanceof RequestBodyError ? error.statusCode : error instanceof Error && error.message === "User not found" ? 404 : 400;
        serveJson(response, status, { message: error instanceof Error ? error.message : "Не удалось подготовить 2FA." });
      }
      return true;
    }
    if (url.pathname === "/api/users/totp/confirm" && request.method === "POST") {
      const admin = this.requireAdmin(request, response);
      if (!admin) return true;
      try {
        const payload = await readJsonBody(request, 16 * 1024);
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          throw new RequestBodyError(400, "id and code are required");
        }
        const body = payload as Record<string, unknown>;
        if (typeof body.id !== "string" || typeof body.code !== "string") {
          throw new RequestBodyError(400, "id and code are required");
        }
        const updated = this.confirmUserTotp(body.id, body.code, admin, request);
        serveJson(response, 200, { user: updated });
      } catch (error) {
        const status = error instanceof RequestBodyError ? error.statusCode : error instanceof Error && error.message === "User not found" ? 404 : 400;
        serveJson(response, status, { message: error instanceof Error ? error.message : "Не удалось подтвердить 2FA." });
      }
      return true;
    }
    if (url.pathname === "/api/users/totp/disable" && request.method === "POST") {
      const admin = this.requireAdmin(request, response);
      if (!admin) return true;
      try {
        const payload = await readJsonBody(request, 16 * 1024);
        if (!payload || typeof payload !== "object" || Array.isArray(payload) || typeof (payload as Record<string, unknown>).id !== "string") {
          throw new RequestBodyError(400, "id is required");
        }
        const updated = this.disableUserTotp((payload as Record<string, unknown>).id as string, admin, request);
        serveJson(response, 200, { user: updated });
      } catch (error) {
        const status = error instanceof RequestBodyError ? error.statusCode : error instanceof Error && error.message === "User not found" ? 404 : 400;
        serveJson(response, status, { message: error instanceof Error ? error.message : "Не удалось отключить 2FA." });
      }
      return true;
    }
    if (url.pathname === "/api/users/logout-all" && request.method === "POST") {
      const admin = this.requireAdmin(request, response);
      if (!admin) return true;
      try {
        const payload = await readJsonBody(request, 16 * 1024);
        if (!payload || typeof payload !== "object" || Array.isArray(payload) || typeof (payload as Record<string, unknown>).id !== "string") {
          throw new RequestBodyError(400, "id is required");
        }
        const currentToken = cookieValue(request);
        const result = this.forceLogoutUser(
          (payload as Record<string, unknown>).id as string,
          admin,
          request,
          currentToken ? sessionTokenHash(currentToken) : null,
        );
        serveJson(response, 200, result);
      } catch (error) {
        const status = error instanceof RequestBodyError ? error.statusCode : error instanceof Error && error.message === "User not found" ? 404 : 400;
        serveJson(response, status, { message: error instanceof Error ? error.message : "Не удалось завершить сессии." });
      }
      return true;
    }
    if (url.pathname === "/api/users/auth-history" && request.method === "GET") {
      if (!this.requireAdmin(request, response)) return true;
      const userId = url.searchParams.get("userId")?.trim() || null;
      const category = url.searchParams.get("category")?.trim() || "all";
      const limitRaw = Number(url.searchParams.get("limit") ?? 50);
      const offsetRaw = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(1, Math.trunc(limitRaw))) : 50;
      const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0;
      serveJson(response, 200, this.getAuthHistory({ userId, category, limit, offset }));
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
          serveJson(response, 200, { user: this.updateUser(value.id, input, user, request) });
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
      autoLogoutTime: parseAutoLogoutTime(value.autoLogoutTime),
    };
  }

  private setupUserTotp(id: string): {
    secret: string;
    formattedSecret: string;
    otpauthUri: string;
    qrSvg: string;
    alreadyEnabled: boolean;
  } {
    const row = this.findByIdStatement.get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error("User not found");
    const user = storedUser(row);
    const secret = generateTotpSecret();
    this.updateTotpPendingStatement.run(secret, this.now() + totpPendingSetupTtlMs, id);
    const otpauthUri = buildOtpAuthUri(user.fio, secret);
    return {
      secret,
      formattedSecret: formatTotpSecretForDisplay(secret),
      otpauthUri,
      qrSvg: renderQrCodeSvg(otpauthUri),
      alreadyEnabled: Boolean(user.totpEnabled),
    };
  }

  private confirmUserTotp(
    id: string,
    code: string,
    admin: AuthenticatedUser,
    request: IncomingMessage,
  ): AuthenticatedUser {
    const row = this.findByIdStatement.get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error("User not found");
    const user = storedUser(row);
    const now = this.now();
    if (!user.totpPendingSecret || (user.totpPendingExpiresAt !== null && user.totpPendingExpiresAt <= now)) {
      throw new RequestBodyError(400, "Срок действия QR-кода истёк. Нажмите «Настроить Google Authenticator» заново.");
    }
    const normalized = normalizeTotpCode(code);
    if (!normalized) {
      throw new RequestBodyError(400, "Введите 6-значный код из Google Authenticator.");
    }
    const check = verifyTotpCode(user.totpPendingSecret, normalized, now, { window: 1 });
    if (!check.valid) {
      throw new RequestBodyError(400, "Код не подошёл. Проверьте время на телефоне и введите текущий 6-значный код.");
    }
    const wasEnabled = Boolean(user.totpEnabled);
    this.activateTotpStatement.run(user.totpPendingSecret, check.step, id);
    this.revokeUserTotpChallenges(id);
    const currentAdminToken = cookieValue(request);
    if (id !== admin.id) {
      this.deleteUserSessionsStatement.run(id);
      this.loggedOutUsers.add(id);
    } else if (currentAdminToken) {
      this.deleteOtherUserSessionsStatement.run(id, sessionTokenHash(currentAdminToken));
    }
    this.recordAuthEvent({
      userId: id,
      fio: user.fio,
      eventType: wasEnabled ? "totp_reset" : "totp_enabled",
      success: true,
      ip: clientIp(request),
      userAgent: requestUserAgent(request),
      details: `${wasEnabled ? "Перевыпустил" : "Подключил"} Google Authenticator: ${admin.fio}`,
      now,
    });
    return this.userWithPresence(storedUser(this.findByIdStatement.get(id)!), now);
  }

  private disableUserTotp(
    id: string,
    admin: AuthenticatedUser,
    request: IncomingMessage,
  ): AuthenticatedUser {
    const row = this.findByIdStatement.get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error("User not found");
    const user = storedUser(row);
    this.disableTotpStatement.run(id);
    this.revokeUserTotpChallenges(id);
    const now = this.now();
    this.recordAuthEvent({
      userId: id,
      fio: user.fio,
      eventType: "totp_disabled",
      success: true,
      ip: clientIp(request),
      userAgent: requestUserAgent(request),
      details: `Отключил Google Authenticator: ${admin.fio}`,
      now,
    });
    return this.userWithPresence(storedUser(this.findByIdStatement.get(id)!), now);
  }

  private forceLogoutUser(
    id: string,
    admin: AuthenticatedUser,
    request: IncomingMessage,
    currentAdminTokenHash: string | null,
  ): { revokedCount: number; user: AuthenticatedUser } {
    const row = this.findByIdStatement.get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error("User not found");
    const user = storedUser(row);
    const now = this.now();
    this.revokeUserTotpChallenges(id);
    const revokedCount = id === admin.id && currentAdminTokenHash
      ? Number(this.deleteOtherUserSessionsStatement.run(id, currentAdminTokenHash).changes ?? 0)
      : Number(this.deleteUserSessionsStatement.run(id).changes ?? 0);
    if (id !== admin.id) {
      this.loggedOutUsers.add(id);
    }
    this.recordAuthEvent({
      userId: id,
      fio: user.fio,
      eventType: "force_logout",
      success: true,
      ip: clientIp(request),
      userAgent: requestUserAgent(request),
      details: `Принудительный выход со всех устройств (${admin.fio}, сессий: ${revokedCount})`,
      now,
    });
    return {
      revokedCount,
      user: this.userWithPresence(storedUser(this.findByIdStatement.get(id)!), now),
    };
  }

  getAuthHistory(options: {
    userId?: string | null;
    category?: string;
    limit?: number;
    offset?: number;
  }): { events: AuthHistoryEntry[]; total: number; hasMore: boolean } {
    const limit = Math.min(200, Math.max(1, options.limit ?? 50));
    const offset = Math.max(0, options.offset ?? 0);
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (options.userId) {
      clauses.push("user_id = ?");
      params.push(options.userId);
    }
    const category = options.category ?? "all";
    if (category === "logins") {
      clauses.push("event_type IN ('login_success', 'login_2fa_required')");
    } else if (category === "failures") {
      clauses.push("event_type IN ('login_failed', 'login_2fa_failed', 'login_rate_limited')");
    } else if (category === "logouts") {
      clauses.push("event_type IN ('logout', 'auto_logout', 'force_logout')");
    } else if (category === "security") {
      clauses.push("event_type IN ('totp_enabled', 'totp_reset', 'totp_disabled', 'auto_logout_schedule_updated', 'force_logout')");
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const totalRow = this.database.prepare(`SELECT COUNT(*) AS total FROM aggregator_auth_events ${where}`).get(...params) as { total?: number } | undefined;
    const total = typeof totalRow?.total === "number" ? totalRow.total : 0;
    const rows = this.database
      .prepare(`SELECT id, user_id, fio, event_type, success, ip, user_agent, details, created_at FROM aggregator_auth_events ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset);
    const events: AuthHistoryEntry[] = rows.map((row) => ({
      id: Number(row.id),
      userId: typeof row.user_id === "string" ? row.user_id : null,
      fio: String(row.fio ?? ""),
      eventType: String(row.event_type) as AuthEventType,
      success: row.success === 1,
      ip: typeof row.ip === "string" ? row.ip : null,
      userAgent: typeof row.user_agent === "string" ? row.user_agent : null,
      details: typeof row.details === "string" ? row.details : null,
      createdAt: new Date(Number(row.created_at)).toISOString(),
    }));
    return { events, total, hasMore: offset + events.length < total };
  }

  private listUsers(includePresence = false): AuthenticatedUser[] {
    if (includePresence) this.runScheduledAutoLogouts();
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
    const now = this.now();
    const autoLogoutTime = input.autoLogoutTime ?? null;
    const lastAutoLogoutAt = autoLogoutTime ? mostRecentDailyCutoffMs(autoLogoutTime, now) : null;
    this.database.prepare("INSERT INTO aggregator_users (id, fio, fio_key, password_hash, password_salt, is_admin, permissions, created_at, position_id, onec_user_id, onec_user_name, auto_logout_time, last_auto_logout_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, input.fio, fioKey(input.fio), hash, salt, JSON.stringify(input.permissions), new Date(now).toISOString(), input.positionId ?? null, input.oneCUser?.id ?? null, input.oneCUser?.name ?? null, autoLogoutTime, lastAutoLogoutAt);
    if (autoLogoutTime) {
      this.autoLogoutSchedules.set(id, { fio: input.fio, time: autoLogoutTime, lastCutoffMs: lastAutoLogoutAt });
    }
    return publicUser(storedUser(this.findByIdStatement.get(id)!));
  }

  private updateUser(id: string, input: UserInput, admin?: AuthenticatedUser, request?: IncomingMessage): AuthenticatedUser {
    const row = this.findByIdStatement.get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error("User not found");
    const existing = storedUser(row);
    const duplicate = this.findByFioStatement.get(fioKey(input.fio)) as Record<string, unknown> | undefined;
    if (duplicate && duplicate.id !== id) throw new Error("User with this FIO already exists");
    if (input.positionId) this.positions.requireExisting(input.positionId);
    const now = this.now();
    const credentials = input.password ? hashPassword(input.password) : { hash: existing.passwordHash, salt: existing.passwordSalt };
    const autoLogoutProvided = input.autoLogoutTime !== undefined;
    const nextAutoLogoutTime = autoLogoutProvided ? (input.autoLogoutTime ?? null) : (existing.autoLogoutTime ?? null);
    const autoLogoutChanged = autoLogoutProvided && nextAutoLogoutTime !== (existing.autoLogoutTime ?? null);
    const nextLastAutoLogoutAt = autoLogoutChanged
      ? (nextAutoLogoutTime ? mostRecentDailyCutoffMs(nextAutoLogoutTime, now) : null)
      : existing.lastAutoLogoutAt;
    this.database.prepare(`UPDATE aggregator_users SET fio = ?, fio_key = ?, password_hash = ?, password_salt = ?, permissions = ?,
      position_id = CASE WHEN ? THEN ? ELSE position_id END,
      onec_user_id = CASE WHEN ? THEN ? ELSE onec_user_id END,
      onec_user_name = CASE WHEN ? THEN ? ELSE onec_user_name END,
      auto_logout_time = CASE WHEN ? THEN ? ELSE auto_logout_time END,
      last_auto_logout_at = CASE WHEN ? THEN ? ELSE last_auto_logout_at END WHERE id = ?`)
      .run(input.fio, fioKey(input.fio), credentials.hash, credentials.salt, JSON.stringify(input.permissions),
        Number(input.positionId !== undefined), input.positionId ?? null,
        Number(input.oneCUser !== undefined), input.oneCUser?.id ?? null,
        Number(input.oneCUser !== undefined), input.oneCUser?.name ?? null,
        Number(autoLogoutProvided), nextAutoLogoutTime,
        Number(autoLogoutChanged), nextLastAutoLogoutAt, id);
    if (nextAutoLogoutTime) {
      this.autoLogoutSchedules.set(id, { fio: input.fio, time: nextAutoLogoutTime, lastCutoffMs: nextLastAutoLogoutAt });
    } else {
      this.autoLogoutSchedules.delete(id);
    }
    if (autoLogoutChanged) {
      this.recordAuthEvent({
        userId: id,
        fio: input.fio,
        eventType: "auto_logout_schedule_updated",
        success: true,
        ip: request ? clientIp(request) : null,
        userAgent: requestUserAgent(request),
        details: nextAutoLogoutTime
          ? `Ежедневный автовыход в ${nextAutoLogoutTime} (Самара, UTC+4)${admin ? ` · ${admin.fio}` : ""}`
          : `Автовыход по расписанию отключён${admin ? ` · ${admin.fio}` : ""}`,
        now,
      });
    }
    if (input.password) {
      this.deleteUserSessionsStatement.run(id);
      this.revokeUserTotpChallenges(id);
      this.loggedOutUsers.add(id);
      this.recordAuthEvent({
        userId: id,
        fio: input.fio,
        eventType: "force_logout",
        success: true,
        ip: request ? clientIp(request) : null,
        userAgent: requestUserAgent(request),
        details: `Сброс сессий при смене пароля${admin ? ` (${admin.fio})` : ""}`,
        now,
      });
    }
    return this.userWithPresence(storedUser(this.findByIdStatement.get(id)!), now);
  }

  private deleteUser(id: string, currentUserId: string): void {
    const row = this.findByIdStatement.get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error("User not found");
    const user = storedUser(row);
    if (id === currentUserId || user.isAdmin) throw new Error("Администратора удалить нельзя.");
    this.database.prepare("DELETE FROM aggregator_users WHERE id = ?").run(id);
    this.database.prepare("DELETE FROM aggregator_user_order WHERE user_id = ?").run(id);
    this.deleteUserSessionsStatement.run(id);
    this.revokeUserTotpChallenges(id);
    this.autoLogoutSchedules.delete(id);
    this.loggedOutUsers.delete(id);
    this.lastSeenInMemory.delete(id);
    this.lastSeenPersistedAt.delete(id);
  }
}
