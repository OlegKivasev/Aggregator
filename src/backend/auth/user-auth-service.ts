import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, RequestBodyError } from "../http/request-body.ts";
import { appendSetCookie, serveJson } from "../http/responses.ts";
import { DeviceAccessGate } from "./device-access-gate.ts";
import {
  buildOtpAuthUri,
  decodeBase32,
  encodeBase32,
  formatTotpSecretForDisplay,
  generateTotpSecret,
  isValidTotpSecretBase32,
  normalizeTotpCode,
  renderQrCodeSvg,
  verifyTotpCode,
} from "./totp.ts";
import {
  DEFAULT_EMPLOYEE_DAILY_REPORTS_SETTINGS,
  DEFAULT_EMPLOYEE_EMPLOYEES_SETTINGS,
  DEFAULT_EMPLOYEE_MONEY_SETTINGS,
  DEFAULT_EMPLOYEE_PRICING_SETTINGS,
  FULL_DAILY_REPORTS_SETTINGS,
  FULL_EMPLOYEES_SETTINGS,
  FULL_MONEY_SETTINGS,
  FULL_PRICING_SETTINGS,
  parsePositionId,
  parsePositionPermissions,
  storedDailyReportsSettings,
  storedEmployeesSettings,
  storedMoneySettings,
  storedPricingSettings,
  storedRepairSettings,
  userPermissions,
  UserPositionStore,
  type DailyReportsPositionSettings,
  type EmployeesPositionSettings,
  type MoneyPositionSettings,
  type PricingPositionSettings,
  type RepairPositionSettings,
  type RepairVisibility,
  type UserPermission,
} from "./user-position-store.ts";
import {
  expandIpv6Groups,
  extractRequestClientIp,
  matchesAllowedIps,
  parseStoredIpRestrictions,
  parseUserIpRestrictions,
  type UserIpRestrictions,
} from "./ip-access.ts";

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

export { userPermissions, type UserPermission };
export const defaultRemoteIpPermissions: readonly UserPermission[] = ["markup", "nomenclature"];

export type AuthEventType =
  | "login_success"
  | "login_failed"
  | "login_2fa_required"
  | "login_2fa_failed"
  | "login_rate_limited"
  | "logout"
  | "auto_logout"
  | "auto_shift_closed"
  | "force_logout"
  | "totp_enabled"
  | "totp_reset"
  | "totp_disabled"
  | "auto_logout_schedule_updated"
  | "ip_restrictions_updated"
  | "device_gate_toggled"
  | "device_pending_requested"
  | "device_approved"
  | "device_rejected"
  | "device_revoked"
  | "device_invite_created"
  | "device_invite_used"
  | "device_master_enrolled"
  | "device_link_rotated"
  | "device_user_mismatch";

export interface AutoLogoutEvent {
  userId: string;
  fio: string;
  time: string;
  cutoffMs: number;
  revokedSessions: number;
  isAdmin: boolean;
  permissions: UserPermission[];
  oneCUser: { id: string; name: string } | null;
  canCloseRmkShift: boolean;
}

export interface ManualLogoutEvent {
  userId: string;
  fio: string;
  ip: string;
  isAdmin: boolean;
  permissions: UserPermission[];
  oneCUser: { id: string; name: string } | null;
  canCloseRmkShift: boolean;
}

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
  moneySettings?: MoneyPositionSettings;
  dailyReportsSettings?: DailyReportsPositionSettings;
  employeesSettings?: EmployeesPositionSettings;
  oneCUser?: { id: string; name: string };
  totpEnabled?: boolean;
  autoLogoutTime?: string | null;
  autoRmkShift?: boolean;
  ipRestrictions?: UserIpRestrictions<UserPermission> | null;
  readOnly?: boolean;
  recentIps?: string[];
  lastSeenAt?: string | null;
  online?: boolean;
}

export function resolveMoneyAccess(user: AuthenticatedUser | null | undefined): MoneyPositionSettings {
  if (!user) return DEFAULT_EMPLOYEE_MONEY_SETTINGS;
  if (user.isAdmin) return FULL_MONEY_SETTINGS;
  if (user.readOnly) return DEFAULT_EMPLOYEE_MONEY_SETTINGS;
  const settings = user.moneySettings ?? DEFAULT_EMPLOYEE_MONEY_SETTINGS;
  return {
    canUnpost: settings.canUnpost === true,
    canDeletionMark: settings.canDeletionMark === true,
  };
}

export function resolveDailyReportsAccess(user: AuthenticatedUser | null | undefined): DailyReportsPositionSettings {
  if (!user) return DEFAULT_EMPLOYEE_DAILY_REPORTS_SETTINGS;
  if (user.isAdmin) return FULL_DAILY_REPORTS_SETTINGS;
  const settings = user.dailyReportsSettings ?? DEFAULT_EMPLOYEE_DAILY_REPORTS_SETTINGS;
  const canView = settings.canView === true;
  if (!canView) return DEFAULT_EMPLOYEE_DAILY_REPORTS_SETTINGS;
  if (user.readOnly) {
    return {
      canView: true,
      canCreateEdit: false,
      canUnpost: false,
      canDeletionMark: false,
    };
  }
  return {
    canView: true,
    canCreateEdit: settings.canCreateEdit === true,
    canUnpost: settings.canUnpost === true,
    canDeletionMark: settings.canDeletionMark === true,
  };
}

export interface ResolvedEmployeesAccess extends EmployeesPositionSettings {
  fullAccess: boolean;
}

export function resolveEmployeesAccess(user: AuthenticatedUser | null | undefined): ResolvedEmployeesAccess {
  if (!user) return { ...DEFAULT_EMPLOYEE_EMPLOYEES_SETTINGS, fullAccess: false };
  if (user.isAdmin || user.permissions.includes("personnel")) {
    return { ...FULL_EMPLOYEES_SETTINGS, fullAccess: true };
  }
  const settings = user.employeesSettings ?? DEFAULT_EMPLOYEE_EMPLOYEES_SETTINGS;
  if (settings.canView !== true) {
    return { ...DEFAULT_EMPLOYEE_EMPLOYEES_SETTINGS, fullAccess: false };
  }
  return {
    canView: true,
    fullAccess: false,
    canIssuePayoutReceipt: settings.canIssuePayoutReceipt === true,
    canPrintWorkSheet: settings.canPrintWorkSheet === true,
  };
}

export function resolvePricingAccess(user: AuthenticatedUser | null | undefined): PricingPositionSettings {
  if (!user || user.isAdmin) return FULL_PRICING_SETTINGS;
  const settings = user.pricingSettings ?? DEFAULT_EMPLOYEE_PRICING_SETTINGS;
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
  permissions?: UserPermission[];
  positionId?: string | null;
  oneCUser?: { id: string; name: string } | null;
  autoLogoutTime?: string | null;
  autoRmkShift?: boolean;
  ipRestrictions?: UserIpRestrictions<UserPermission> | null;
}

interface StoredUser extends AuthenticatedUser {
  passwordHash: string;
  passwordSalt: string;
  rawTotpSecret: string | null;
  totpSecretHash: string | null;
  rawTotpPendingSecret: string | null;
  totpPendingExpiresAt: number | null;
  totpPendingAttempts: number;
  totpLastStep: number | null;
  totpFailedAttempts: number;
  totpLockedUntilMs: number | null;
  totpLastFailedAtMs: number | null;
  lastAutoLogoutAt: number | null;
  lastSeenMs: number | null;
}

interface TotpChallenge {
  userId: string;
  fio: string;
  ip: string;
  passwordHash: string;
  totpSecretHash: string;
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
const maxPendingTotpConfirmAttempts = 5;
const maxConcurrentLoginsGlobal = 32;
const maxConcurrentLoginsPerAccount = 8;
const maxRateLimitEntries = 5_000;
const totpChallengeTtlMs = 5 * 60 * 1000;
const totpPendingSetupTtlMs = 15 * 60 * 1000;
const totpFailureDecayWindowMs = 24 * 60 * 60 * 1000;
const maxTotpChallengeAttempts = 5;
const maxTotpChallenges = 2_000;
const maxActiveTotpChallengesPerUser = 3;
const maxSessionCookiesToInspect = 8;
const encryptedTotpPrefix = "enc:v1:";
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

function rateLimitIpKey(canonicalIp: string): string {
  if (isIP(canonicalIp) === 6) {
    const groups = expandIpv6Groups(canonicalIp);
    if (groups) return `v6:${groups.slice(0, 4).join(":")}`;
  }
  return canonicalIp;
}

function clientIp(request: IncomingMessage): string {
  return extractRequestClientIp(request);
}

function totpSecretHashHex(secretBase32: string): string {
  const canonical = encodeBase32(decodeBase32(secretBase32));
  return createHash("sha256").update(`autoservice-totp-v1:${canonical}`, "utf8").digest("hex");
}

function totpAad(userId: string): Buffer {
  return Buffer.from(`autoservice-aggregator:user-totp:v1:${userId}`, "utf8");
}

function encryptTotpSecret(secretBase32: string, userId: string, encryptionKey: Buffer | null): string {
  const canonical = encodeBase32(decodeBase32(secretBase32));
  if (!encryptionKey) return canonical;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  cipher.setAAD(totpAad(userId));
  const ciphertext = Buffer.concat([cipher.update(canonical, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${encryptedTotpPrefix}${iv.toString("base64")}:${authTag.toString("base64")}:${ciphertext.toString("base64")}`;
}

function decryptTotpSecret(stored: string | null, userId: string, encryptionKey: Buffer | null): string | null {
  if (typeof stored !== "string" || !stored) return null;
  if (stored.startsWith(encryptedTotpPrefix)) {
    if (!encryptionKey) return null;
    const parts = stored.slice(encryptedTotpPrefix.length).split(":");
    if (parts.length !== 3) return null;
    try {
      const iv = Buffer.from(parts[0]!, "base64");
      const authTag = Buffer.from(parts[1]!, "base64");
      const ciphertext = Buffer.from(parts[2]!, "base64");
      if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) return null;
      const decipher = createDecipheriv("aes-256-gcm", encryptionKey, iv);
      decipher.setAAD(totpAad(userId));
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      return isValidTotpSecretBase32(plaintext) ? encodeBase32(decodeBase32(plaintext)) : null;
    } catch {
      return null;
    }
  }
  return isValidTotpSecretBase32(stored) ? encodeBase32(decodeBase32(stored)) : null;
}

function totpLockoutDurationMs(failedAttempts: number): number {
  if (failedAttempts < maxFailedTotpPerAccountGlobal) return 0;
  const step = failedAttempts - maxFailedTotpPerAccountGlobal;
  const scheduleMinutes = [15, 30, 60, 240, 720, 1440];
  const minutes = scheduleMinutes[Math.min(step, scheduleMinutes.length - 1)]!;
  return minutes * 60 * 1000;
}

const disallowedFioCharPattern = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff]/;

function normalizeFio(value: string): string {
  return value.normalize("NFC").replace(/\s+/g, " ").trim();
}

function fioKey(value: string): string {
  return normalizeFio(value).toLocaleLowerCase("ru-RU");
}

function parsePermissions(value: unknown): UserPermission[] {
  return parsePositionPermissions(value);
}

function validateFio(value: unknown): string {
  if (typeof value !== "string") throw new RequestBodyError(400, "fio is required");
  if (disallowedFioCharPattern.test(value)) {
    throw new RequestBodyError(400, "fio contains unsupported control or invisible characters");
  }
  const fio = normalizeFio(value);
  if (!fio || fio.length > maxFioLength || disallowedFioCharPattern.test(fio)) {
    throw new RequestBodyError(400, "fio must be a non-empty string within the allowed length");
  }
  return fio;
}

function requireJsonContentType(request: IncomingMessage): void {
  const mediaType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") {
    throw new RequestBodyError(415, "Требуется Content-Type: application/json.");
  }
}

async function readRequiredJsonBody(request: IncomingMessage, limitBytes?: number): Promise<unknown> {
  requireJsonContentType(request);
  return readJsonBody(request, limitBytes);
}

function userAccessFingerprint(user: AuthenticatedUser): string {
  return createHash("sha256")
    .update(JSON.stringify([
      user.id,
      user.fio,
      user.isAdmin,
      user.permissions,
      user.positionId ?? null,
      user.oneCUser?.id ?? null,
      user.repairVisibility ?? null,
      user.showAllOpenRepairs ?? false,
      user.canChangeRepairStatus ?? false,
      user.canAddOrderDrafts ?? false,
      user.repairSettings ?? null,
      user.pricingSettings ?? null,
      user.moneySettings ?? null,
      user.dailyReportsSettings ?? null,
      user.employeesSettings ?? null,
      user.readOnly ?? false,
    ]))
    .digest("hex")
    .slice(0, 16);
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

function cookieValues(request: IncomingMessage): string[] {
  const header = request.headers.cookie;
  if (typeof header !== "string" || !header) return [];
  const tokens: string[] = [];
  for (const part of header.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex === -1) continue;
    const name = part.slice(0, eqIndex).trim();
    if (name !== sessionCookie) continue;
    const token = part.slice(eqIndex + 1).trim();
    if (token && !tokens.includes(token)) {
      tokens.push(token);
      if (tokens.length >= maxSessionCookiesToInspect) break;
    }
  }
  return tokens;
}

function setSessionCookie(response: ServerResponse, token: string): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  appendSetCookie(response, `${sessionCookie}=${token}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${sessionLifetimeMs / 1000}`);
}

function clearSessionCookie(response: ServerResponse): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  appendSetCookie(response, `${sessionCookie}=; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=0`);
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
  if (typeof entry.name === "string" && disallowedFioCharPattern.test(entry.name)) {
    throw new RequestBodyError(400, "oneCUser.name contains unsupported characters");
  }
  const name = typeof entry.name === "string" ? normalizeFio(entry.name) : "";
  if (!name || name.length > 250 || disallowedFioCharPattern.test(name)) {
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
  // Fail closed: any non-zero totp_enabled flag enforces 2FA even if totp_secret was corrupted.
  const totpEnabled = row.totp_enabled !== 0 && row.totp_enabled !== null && row.totp_enabled !== undefined;
  const autoLogoutTime = typeof row.auto_logout_time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(row.auto_logout_time)
    ? row.auto_logout_time
    : null;
  const autoRmkShift = row.auto_rmk_shift === 1;
  const ipRestrictions = parseStoredIpRestrictions(row.ip_restrictions, userPermissions, defaultRemoteIpPermissions);
  const isAdmin = row.is_admin === 1;
  const userStoredPermissions = parsePermissions(permissions);
  let effectivePermissions: UserPermission[];
  if (isAdmin) {
    effectivePermissions = [...userPermissions];
  } else if (typeof row.position_id === "string" && typeof row.position_permissions === "string") {
    let posPerms: unknown;
    try { posPerms = JSON.parse(row.position_permissions); } catch { throw new Error("Invalid stored position permissions"); }
    effectivePermissions = parsePermissions(posPerms);
  } else {
    effectivePermissions = userStoredPermissions;
  }
  return {
    id: row.id,
    fio: row.fio,
    isAdmin,
    permissions: effectivePermissions,
    ...(typeof row.position_id === "string" ? {
      positionId: row.position_id,
      repairVisibility: { hideArticle: row.hide_article === 1, hideBrand: row.hide_brand === 1 },
      ...(row.all_open_repairs === 1 ? { showAllOpenRepairs: true } : {}),
      ...(row.can_change_repair_status === 1 ? { canChangeRepairStatus: true } : {}),
      ...(row.can_add_order_drafts === 1 ? { canAddOrderDrafts: true } : {}),
      ...storedRepairSettings(row.repair_settings),
      ...storedPricingSettings(row.pricing_settings),
      ...storedMoneySettings(row.money_settings),
      ...storedDailyReportsSettings(row.daily_reports_settings),
      ...storedEmployeesSettings(row.employees_settings),
    } : {}),
    ...(oneCUser ? { oneCUser } : {}),
    totpEnabled,
    autoLogoutTime,
    autoRmkShift,
    ...(ipRestrictions ? { ipRestrictions } : {}),
    lastSeenMs: typeof row.last_seen_at === "number" && Number.isFinite(row.last_seen_at) ? row.last_seen_at : null,
    passwordHash: row.password_hash,
    passwordSalt: row.password_salt,
    rawTotpSecret: typeof row.totp_secret === "string" && row.totp_secret ? row.totp_secret : null,
    totpSecretHash: typeof row.totp_secret_hash === "string" && /^[0-9a-f]{64}$/.test(row.totp_secret_hash) ? row.totp_secret_hash : null,
    rawTotpPendingSecret: typeof row.totp_pending_secret === "string" && row.totp_pending_secret ? row.totp_pending_secret : null,
    totpPendingExpiresAt: typeof row.totp_pending_expires_at === "number" && Number.isFinite(row.totp_pending_expires_at) ? row.totp_pending_expires_at : null,
    totpPendingAttempts: typeof row.totp_pending_attempts === "number" && Number.isFinite(row.totp_pending_attempts) ? Math.max(0, Math.trunc(row.totp_pending_attempts)) : 0,
    totpLastStep: typeof row.totp_last_step === "number" && Number.isFinite(row.totp_last_step) ? row.totp_last_step : null,
    totpFailedAttempts: typeof row.totp_failed_attempts === "number" && Number.isFinite(row.totp_failed_attempts) ? Math.max(0, Math.trunc(row.totp_failed_attempts)) : 0,
    totpLockedUntilMs: typeof row.totp_locked_until === "number" && Number.isFinite(row.totp_locked_until) ? row.totp_locked_until : null,
    totpLastFailedAtMs: typeof row.totp_last_failed_at === "number" && Number.isFinite(row.totp_last_failed_at) ? row.totp_last_failed_at : null,
    lastAutoLogoutAt: typeof row.last_auto_logout_at === "number" && Number.isFinite(row.last_auto_logout_at) ? row.last_auto_logout_at : null,
  };
}

function publicUser(user: StoredUser): AuthenticatedUser {
  const {
    passwordHash,
    passwordSalt,
    rawTotpSecret,
    totpSecretHash,
    rawTotpPendingSecret,
    totpPendingExpiresAt,
    totpPendingAttempts,
    totpLastStep,
    totpFailedAttempts,
    totpLockedUntilMs,
    totpLastFailedAtMs,
    lastAutoLogoutAt,
    lastSeenMs,
    ...visible
  } = user;
  return visible;
}

function publicSessionUser(user: StoredUser, requestIp: string): AuthenticatedUser {
  const visible = publicUser(user);
  if (visible.isAdmin) return visible;
  const policy = visible.ipRestrictions;
  const { ipRestrictions, recentIps, ...sanitized } = visible;
  if (!policy?.enabled) return sanitized;
  if (matchesAllowedIps(requestIp, policy.allowedIps)) {
    return sanitized;
  }
  const remoteAllowed = new Set(policy.remotePermissions);
  const readOnly = policy.remoteReadOnly !== false;
  return {
    ...sanitized,
    permissions: sanitized.permissions.filter((perm) => remoteAllowed.has(perm)),
    ...(readOnly ? { readOnly: true } : {}),
  };
}

function canUseRmkInSession(sessionUser: AuthenticatedUser): boolean {
  return Boolean(
    (sessionUser.isAdmin || sessionUser.permissions.includes("sales"))
    && (sessionUser.isAdmin || !sessionUser.readOnly)
    && sessionUser.oneCUser?.id,
  );
}

export class UserAuthService {
  readonly enabled: boolean;
  readonly deviceGate: DeviceAccessGate;
  private readonly database: DatabaseSync;
  private readonly encryptionKey: Buffer | null;
  private readonly positions: UserPositionStore;
  private readonly findByIdStatement: StatementSync;
  private readonly findByFioStatement: StatementSync;
  private readonly hasAdminStatement: StatementSync;
  private readonly listStatement: StatementSync;
  private readonly findSessionStatement: StatementSync;
  private readonly createSessionStatement: StatementSync;
  private readonly extendSessionStatement: StatementSync;
  private readonly updateSessionTotpHashStatement: StatementSync;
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
  private readonly incrementTotpPendingAttemptsStatement: StatementSync;
  private readonly clearTotpPendingStatement: StatementSync;
  private readonly activateTotpStatement: StatementSync;
  private readonly disableTotpStatement: StatementSync;
  private readonly consumeTotpStepStatement: StatementSync;
  private readonly recordTotpFailureStatement: StatementSync;
  private readonly insertAuthEventStatement: StatementSync;
  private readonly ipLoginFailures = new Map<string, RateLimitBucket>();
  private readonly accountLoginFailures = new Map<string, RateLimitBucket>();
  private readonly totpChallenges = new Map<string, TotpChallenge>();
  private readonly inFlightLoginsByAccount = new Map<string, number>();
  private readonly autoLogoutSchedules = new Map<string, AutoLogoutScheduleEntry>();
  private readonly rmkActiveUsers = new Set<string>();
  private autoLogoutListener: ((event: AutoLogoutEvent) => void | Promise<void>) | null = null;
  private beforeManualLogoutListener: ((event: ManualLogoutEvent) => void | Promise<void>) | null = null;
  private readonly pendingAutoLogoutEvents: AutoLogoutEvent[] = [];
  private readonly lastSeenInMemory = new Map<string, number>();
  private readonly lastSeenPersistedAt = new Map<string, number>();
  private readonly loggedOutUsers = new Set<string>();
  private readonly now: () => number;
  private inFlightLoginsTotal = 0;
  private autoLogoutTimer: ReturnType<typeof setInterval> | null = null;
  private authEventsWritten = 0;
  private closed = false;

  constructor(
    path: string,
    adminFio: string,
    adminPassword: string | null,
    now: () => number = () => Date.now(),
    encryptionKey: Buffer | null = null,
  ) {
    if (encryptionKey !== null && encryptionKey.length !== 32) {
      throw new Error("UserAuthService encryptionKey must be a 32-byte Buffer");
    }
    this.encryptionKey = encryptionKey ? Buffer.from(encryptionKey) : null;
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
    if (!userColumns.has("totp_secret_hash")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_secret_hash TEXT");
    if (!userColumns.has("totp_enabled")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0");
    if (!userColumns.has("totp_pending_secret")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_pending_secret TEXT");
    if (!userColumns.has("totp_pending_expires_at")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_pending_expires_at INTEGER");
    if (!userColumns.has("totp_pending_attempts")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_pending_attempts INTEGER NOT NULL DEFAULT 0");
    if (!userColumns.has("totp_last_step")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_last_step INTEGER");
    if (!userColumns.has("totp_failed_attempts")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_failed_attempts INTEGER NOT NULL DEFAULT 0");
    if (!userColumns.has("totp_locked_until")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_locked_until INTEGER");
    if (!userColumns.has("totp_last_failed_at")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN totp_last_failed_at INTEGER");
    if (!userColumns.has("auto_logout_time")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN auto_logout_time TEXT");
    if (!userColumns.has("last_auto_logout_at")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN last_auto_logout_at INTEGER");
    if (!userColumns.has("auto_rmk_shift")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN auto_rmk_shift INTEGER NOT NULL DEFAULT 0");
    if (!userColumns.has("ip_restrictions")) this.database.exec("ALTER TABLE aggregator_users ADD COLUMN ip_restrictions TEXT");
    const sessionColumns = new Set(this.database.prepare("PRAGMA table_info(aggregator_sessions)").all().map((column) => column.name));
    if (!sessionColumns.has("created_at_ms")) {
      this.database.exec("ALTER TABLE aggregator_sessions ADD COLUMN created_at_ms INTEGER");
      const updateSessionCreatedMs = this.database.prepare("UPDATE aggregator_sessions SET created_at_ms = ? WHERE token_hash = ?");
      for (const row of this.database.prepare("SELECT token_hash, created_at FROM aggregator_sessions WHERE created_at_ms IS NULL").all()) {
        const parsed = typeof row.created_at === "string" ? Date.parse(row.created_at) : Number.NaN;
        updateSessionCreatedMs.run(Number.isFinite(parsed) ? parsed : this.now(), row.token_hash as string);
      }
    }
    const addedSessionPasswordHash = !sessionColumns.has("password_hash");
    const addedSessionTotpHash = !sessionColumns.has("totp_secret_hash");
    if (addedSessionPasswordHash) this.database.exec("ALTER TABLE aggregator_sessions ADD COLUMN password_hash TEXT");
    if (addedSessionTotpHash) this.database.exec("ALTER TABLE aggregator_sessions ADD COLUMN totp_secret_hash TEXT");
    // Strip removed testRepairs permission, backfill TOTP secret hashes, and encrypt plaintext TOTP secrets at rest.
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const updatePermissions = this.database.prepare("UPDATE aggregator_users SET permissions = ? WHERE id = ?");
      for (const row of this.database.prepare("SELECT id, permissions FROM aggregator_users WHERE permissions LIKE '%\"testRepairs\"%'").all()) {
        const list = JSON.parse(row.permissions as string);
        if (Array.isArray(list) && list.includes("testRepairs")) {
          updatePermissions.run(JSON.stringify(list.filter((item) => item !== "testRepairs")), row.id as string);
        }
      }
      const migrateTotpRow = this.database.prepare("UPDATE aggregator_users SET totp_secret = ?, totp_secret_hash = ? WHERE id = ?");
      const migratePendingRow = this.database.prepare("UPDATE aggregator_users SET totp_pending_secret = ? WHERE id = ?");
      for (const row of this.database.prepare("SELECT id, totp_secret, totp_secret_hash, totp_pending_secret FROM aggregator_users WHERE totp_secret IS NOT NULL OR totp_pending_secret IS NOT NULL").all()) {
        if (typeof row.id !== "string") continue;
        if (typeof row.totp_secret === "string" && row.totp_secret) {
          const plain = decryptTotpSecret(row.totp_secret, row.id, this.encryptionKey);
          if (plain !== null) {
            const expectedHash = totpSecretHashHex(plain);
            const nextStored = this.encryptionKey && !row.totp_secret.startsWith(encryptedTotpPrefix)
              ? encryptTotpSecret(plain, row.id, this.encryptionKey)
              : row.totp_secret;
            if (nextStored !== row.totp_secret || row.totp_secret_hash !== expectedHash) {
              migrateTotpRow.run(nextStored, expectedHash, row.id);
            }
          }
        }
        if (this.encryptionKey && typeof row.totp_pending_secret === "string" && row.totp_pending_secret && !row.totp_pending_secret.startsWith(encryptedTotpPrefix)) {
          const plainPending = decryptTotpSecret(row.totp_pending_secret, row.id, null);
          if (plainPending !== null) {
            migratePendingRow.run(encryptTotpSecret(plainPending, row.id, this.encryptionKey), row.id);
          }
        }
      }
      if (addedSessionPasswordHash || addedSessionTotpHash) {
        this.database.exec(`
          UPDATE aggregator_sessions
          SET password_hash = COALESCE(password_hash, (SELECT u.password_hash FROM aggregator_users u WHERE u.id = aggregator_sessions.user_id)),
              totp_secret_hash = COALESCE(totp_secret_hash, (SELECT CASE WHEN u.totp_enabled != 0 THEN u.totp_secret_hash ELSE NULL END FROM aggregator_users u WHERE u.id = aggregator_sessions.user_id))
        `);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    const selectUser = `SELECT u.id, u.fio, u.password_hash, u.password_salt, u.is_admin, u.permissions,
      u.position_id, u.onec_user_id, u.onec_user_name, u.last_seen_at,
      u.totp_secret, u.totp_secret_hash, u.totp_enabled, u.totp_pending_secret, u.totp_pending_expires_at, u.totp_pending_attempts,
      u.totp_last_step, u.totp_failed_attempts, u.totp_locked_until, u.totp_last_failed_at,
      u.auto_logout_time, u.last_auto_logout_at, u.auto_rmk_shift, u.ip_restrictions,
      p.permissions AS position_permissions, p.hide_article, p.hide_brand, p.all_open_repairs, p.can_change_repair_status, p.can_add_order_drafts, p.repair_settings, p.pricing_settings, p.money_settings, p.daily_reports_settings, p.employees_settings
      FROM aggregator_users u LEFT JOIN aggregator_user_positions p ON p.id = u.position_id`;
    this.findByIdStatement = this.database.prepare(`${selectUser} WHERE u.id = ?`);
    this.findByFioStatement = this.database.prepare(`${selectUser} WHERE u.fio_key = ?`);
    this.hasAdminStatement = this.database.prepare("SELECT 1 FROM aggregator_users WHERE is_admin = 1 LIMIT 1");
    this.listStatement = this.database.prepare(`${selectUser}
      LEFT JOIN aggregator_user_order o ON o.user_id = u.id
      ORDER BY o.position IS NULL, o.position, u.is_admin DESC, u.fio_key ASC`);
    this.findSessionStatement = this.database.prepare("SELECT user_id, expires_at, created_at_ms, password_hash, totp_secret_hash FROM aggregator_sessions WHERE token_hash = ?");
    this.createSessionStatement = this.database.prepare("INSERT INTO aggregator_sessions (token_hash, user_id, expires_at, created_at, created_at_ms, password_hash, totp_secret_hash) VALUES (?, ?, ?, ?, ?, ?, ?)");
    this.extendSessionStatement = this.database.prepare("UPDATE aggregator_sessions SET expires_at = ? WHERE token_hash = ?");
    this.updateSessionTotpHashStatement = this.database.prepare("UPDATE aggregator_sessions SET totp_secret_hash = ? WHERE token_hash = ? AND user_id = ?");
    this.deleteSessionStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE token_hash = ?");
    this.deleteExpiredSessionsStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE expires_at <= ?");
    this.deleteUserSessionsStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE user_id = ?");
    this.deleteUserSessionsBeforeStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE user_id = ? AND COALESCE(created_at_ms, 0) < ?");
    this.deleteOtherUserSessionsStatement = this.database.prepare("DELETE FROM aggregator_sessions WHERE user_id = ? AND token_hash != ?");
    this.countActiveUserSessionsStatement = this.database.prepare("SELECT 1 FROM aggregator_sessions WHERE user_id = ? AND expires_at > ? LIMIT 1");
    this.listActiveSessionUsersStatement = this.database.prepare("SELECT DISTINCT user_id FROM aggregator_sessions WHERE expires_at > ?");
    this.updateLastSeenStatement = this.database.prepare("UPDATE aggregator_users SET last_seen_at = ? WHERE id = ?");
    this.updateLastAutoLogoutStatement = this.database.prepare("UPDATE aggregator_users SET last_auto_logout_at = ? WHERE id = ?");
    this.updateTotpPendingStatement = this.database.prepare("UPDATE aggregator_users SET totp_pending_secret = ?, totp_pending_expires_at = ?, totp_pending_attempts = 0 WHERE id = ?");
    this.incrementTotpPendingAttemptsStatement = this.database.prepare("UPDATE aggregator_users SET totp_pending_attempts = totp_pending_attempts + 1 WHERE id = ?");
    this.clearTotpPendingStatement = this.database.prepare("UPDATE aggregator_users SET totp_pending_secret = NULL, totp_pending_expires_at = NULL, totp_pending_attempts = 0 WHERE id = ?");
    this.activateTotpStatement = this.database.prepare(
      "UPDATE aggregator_users SET totp_secret = ?, totp_secret_hash = ?, totp_enabled = 1, totp_pending_secret = NULL, totp_pending_expires_at = NULL, totp_pending_attempts = 0, totp_last_step = ?, totp_failed_attempts = 0, totp_locked_until = NULL, totp_last_failed_at = NULL WHERE id = ?",
    );
    this.disableTotpStatement = this.database.prepare(
      "UPDATE aggregator_users SET totp_secret = NULL, totp_secret_hash = NULL, totp_enabled = 0, totp_pending_secret = NULL, totp_pending_expires_at = NULL, totp_pending_attempts = 0, totp_last_step = NULL, totp_failed_attempts = 0, totp_locked_until = NULL, totp_last_failed_at = NULL WHERE id = ?",
    );
    this.consumeTotpStepStatement = this.database.prepare(
      "UPDATE aggregator_users SET totp_last_step = ?, totp_failed_attempts = 0, totp_locked_until = NULL, totp_last_failed_at = NULL WHERE id = ? AND totp_enabled != 0 AND totp_secret_hash = ? AND (totp_last_step IS NULL OR totp_last_step < ?) AND (totp_locked_until IS NULL OR totp_locked_until <= ?)",
    );
    this.recordTotpFailureStatement = this.database.prepare(
      "UPDATE aggregator_users SET totp_failed_attempts = ?, totp_locked_until = ?, totp_last_failed_at = ? WHERE id = ?",
    );
    this.insertAuthEventStatement = this.database.prepare(
      "INSERT INTO aggregator_auth_events (user_id, fio, event_type, success, ip, user_agent, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    this.deviceGate = new DeviceAccessGate({
      database: this.database,
      encryptionKey: this.encryptionKey,
      now: this.now,
      recordEvent: (event) => this.recordAuthEvent(event),
    });
    this.deleteExpiredSessionsStatement.run(this.now());
    const hasExistingUsers = Boolean(this.database.prepare("SELECT 1 FROM aggregator_users LIMIT 1").get());
    // Fail closed: once any user exists in SQLite, authentication and 2FA remain active even if AGGREGATOR_ADMIN_PASSWORD is removed.
    this.enabled = adminPassword !== null || hasExistingUsers;
    if (adminPassword !== null) {
      const existingAdmin = this.hasAdminStatement.get();
      if (!existingAdmin) {
        const { hash, salt } = hashPassword(adminPassword);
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

  hasAdmin(): boolean {
    return Boolean(this.hasAdminStatement.get());
  }

  setAutoLogoutListener(listener: ((event: AutoLogoutEvent) => void | Promise<void>) | null): void {
    this.autoLogoutListener = listener;
    if (listener && this.pendingAutoLogoutEvents.length > 0) {
      const queued = this.pendingAutoLogoutEvents.splice(0);
      for (const event of queued) {
        void Promise.resolve().then(() => listener(event)).catch(() => {});
      }
    }
  }

  setBeforeManualLogoutListener(listener: ((event: ManualLogoutEvent) => void | Promise<void>) | null): void {
    this.beforeManualLogoutListener = listener;
  }

  recordAutoShiftCloseEvent(params: {
    userId: string;
    fio: string;
    success: boolean;
    details: string;
  }): void {
    if (this.closed) return;
    this.recordAuthEvent({
      userId: params.userId,
      fio: params.fio,
      eventType: "auto_shift_closed",
      success: params.success,
      details: params.details,
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.autoLogoutListener = null;
    this.beforeManualLogoutListener = null;
    this.pendingAutoLogoutEvents.length = 0;
    this.rmkActiveUsers.clear();
    if (this.autoLogoutTimer !== null) {
      clearInterval(this.autoLogoutTimer);
      this.autoLogoutTimer = null;
    }
    this.database.close();
  }

  private resolveActiveTotpSecret(user: StoredUser): string | null {
    if (!user.totpEnabled || !user.rawTotpSecret || !user.totpSecretHash) return null;
    const secret = decryptTotpSecret(user.rawTotpSecret, user.id, this.encryptionKey);
    if (!secret) return null;
    return totpSecretHashHex(secret) === user.totpSecretHash ? secret : null;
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

  private canAutoCloseShiftForUser(user: StoredUser, now: number): boolean {
    if (!user.autoRmkShift) return false;
    if ((!user.isAdmin && !user.permissions.includes("sales")) || !user.oneCUser?.id) return false;
    if (user.isAdmin || !user.ipRestrictions?.enabled) return true;
    if (user.ipRestrictions.remotePermissions.includes("sales") && user.ipRestrictions.remoteReadOnly === false) {
      return true;
    }
    if (this.rmkActiveUsers.has(user.id)) return true;
    const recentLogin = this.database
      .prepare(
        "SELECT ip FROM aggregator_auth_events WHERE user_id = ? AND event_type = 'login_success' AND success = 1 AND created_at >= ? ORDER BY created_at DESC, id DESC LIMIT 1",
      )
      .get(user.id, now - dayMs) as { ip?: unknown } | undefined;
    return typeof recentLogin?.ip === "string" && matchesAllowedIps(recentLogin.ip, user.ipRestrictions.allowedIps);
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
      const row = this.findByIdStatement.get(userId) as Record<string, unknown> | undefined;
      if (row) {
        const user = storedUser(row);
        const canCloseRmkShift = this.canAutoCloseShiftForUser(user, now);
        this.rmkActiveUsers.delete(user.id);
        const event: AutoLogoutEvent = {
          userId: user.id,
          fio: user.fio,
          time: entry.time,
          cutoffMs,
          revokedSessions: deleted,
          isAdmin: user.isAdmin,
          permissions: user.permissions,
          oneCUser: user.oneCUser ?? null,
          canCloseRmkShift,
        };
        if (this.autoLogoutListener) {
          const listener = this.autoLogoutListener;
          void Promise.resolve().then(() => listener(event)).catch(() => {});
        } else if (this.pendingAutoLogoutEvents.length < 100) {
          this.pendingAutoLogoutEvents.push(event);
        }
      }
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

  private resolveAuthenticatedSession(
    request: IncomingMessage,
    response?: ServerResponse,
  ): { user: AuthenticatedUser; token: string; tokenHash: string } | null {
    if (!this.enabled) return null;
    const trustedDevice = this.deviceGate.getApprovedDevice(request, response);
    if (this.deviceGate.isEnabled && !trustedDevice) return null;
    const tokens = cookieValues(request);
    if (tokens.length === 0) return null;
    const now = this.now();
    for (const token of tokens) {
      const tokenHash = sessionTokenHash(token);
      const session = this.findSessionStatement.get(tokenHash) as Record<string, unknown> | undefined;
      if (!session) continue;
      if (typeof session.user_id !== "string" || typeof session.expires_at !== "number" || session.expires_at <= now) {
        this.deleteSessionStatement.run(tokenHash);
        continue;
      }
      const row = this.findByIdStatement.get(session.user_id) as Record<string, unknown> | undefined;
      if (!row) {
        this.deleteSessionStatement.run(tokenHash);
        continue;
      }
      const user = storedUser(row);
      if (this.deviceGate.isEnabled && !this.deviceGate.isUserAllowedOnDevice(trustedDevice, user.id)) {
        return null;
      }
      // Verify session matches the user's current password hash and, when 2FA is active, the current 2FA secret hash.
      if (typeof session.password_hash === "string" && session.password_hash !== user.passwordHash) {
        this.deleteSessionStatement.run(tokenHash);
        continue;
      }
      if (user.totpEnabled) {
        if (!user.totpSecretHash || session.totp_secret_hash !== user.totpSecretHash) {
          this.deleteSessionStatement.run(tokenHash);
          continue;
        }
      }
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
          continue;
        }
      }
      const reqIp = clientIp(request);
      this.deviceGate.recordAuthenticatedUser(trustedDevice, user.id, user.fio, reqIp, now);
      if (response) {
        this.recordUserActivity(session.user_id, now);
        if (!response.headersSent && session.expires_at <= now + sessionLifetimeMs - sessionRenewIntervalMs) {
          this.extendSessionStatement.run(now + sessionLifetimeMs, tokenHash);
          setSessionCookie(response, token);
        }
      }
      const sessionUser = publicSessionUser(user, reqIp);
      if (canUseRmkInSession(sessionUser)) {
        this.rmkActiveUsers.add(user.id);
      }
      return { user: sessionUser, token, tokenHash };
    }
    return null;
  }

  async enforceDeviceAccess(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
    if (await this.deviceGate.serveClientHintEndpoint(request, response, url)) {
      return true;
    }
    if (this.deviceGate.servePublicEndpoint(request, response, url)) {
      return true;
    }
    return !this.deviceGate.enforceRequest(request, response, url);
  }

  currentUser(request: IncomingMessage, response?: ServerResponse): AuthenticatedUser | null {
    return this.resolveAuthenticatedSession(request, response)?.user ?? null;
  }

  private requireAdminSession(
    request: IncomingMessage,
    response: ServerResponse,
  ): { user: AuthenticatedUser; token: string; tokenHash: string } | null {
    const resolved = this.resolveAuthenticatedSession(request, response);
    if (!resolved || !resolved.user.isAdmin) {
      serveJson(response, resolved ? 403 : 401, { message: resolved ? "Недостаточно прав." : "Требуется авторизация." });
      return null;
    }
    return resolved;
  }

  private requireAdmin(request: IncomingMessage, response: ServerResponse): AuthenticatedUser | null {
    return this.requireAdminSession(request, response)?.user ?? null;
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

  private pruneBucketMap(map: Map<string, RateLimitBucket>, now: number): void {
    if (map.size < maxRateLimitEntries) return;
    for (const [key, bucket] of map) {
      if (bucket.resetAt <= now) map.delete(key);
    }
    while (map.size >= maxRateLimitEntries) {
      const oldest = map.keys().next().value;
      if (!oldest) break;
      map.delete(oldest);
    }
  }

  private loginRetryAfterSeconds(ip: string, accountKey: string, now: number): number | null {
    const ipKey = rateLimitIpKey(ip);
    const accountBucket = this.accountLoginFailures.get(`${ipKey}:${accountKey}`);
    const ipBucket = this.ipLoginFailures.get(ipKey);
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
    const ipKey = rateLimitIpKey(ip);
    this.pruneBucketMap(this.accountLoginFailures, now);
    this.pruneBucketMap(this.ipLoginFailures, now);
    const accKey = `${ipKey}:${accountKey}`;
    const currentAcc = this.accountLoginFailures.get(accKey);
    if (!currentAcc || currentAcc.resetAt <= now) {
      this.accountLoginFailures.set(accKey, { count: 1, resetAt: now + loginWindowMs });
    } else {
      currentAcc.count += 1;
    }
    const currentIp = this.ipLoginFailures.get(ipKey);
    if (!currentIp || currentIp.resetAt <= now) {
      this.ipLoginFailures.set(ipKey, { count: 1, resetAt: now + loginWindowMs });
    } else {
      currentIp.count += 1;
    }
  }

  private clearAccountLoginFailures(ip: string, accountKey: string): void {
    this.accountLoginFailures.delete(`${rateLimitIpKey(ip)}:${accountKey}`);
  }

  private totpRetryAfterForUser(user: StoredUser | null, now: number): number | null {
    if (!user || user.totpLockedUntilMs === null || user.totpLockedUntilMs <= now) return null;
    return Math.max(1, Math.ceil((user.totpLockedUntilMs - now) / 1000));
  }

  private recordPersistentTotpFailure(ip: string, accountKey: string, user: StoredUser, now: number): void {
    this.recordLoginFailure(ip, accountKey, now);
    const freshRow = this.findByIdStatement.get(user.id) as Record<string, unknown> | undefined;
    const latest = freshRow ? storedUser(freshRow) : user;
    const withinDecayWindow = latest.totpLastFailedAtMs !== null
      && now - latest.totpLastFailedAtMs < totpFailureDecayWindowMs;
    const nextAttempts = withinDecayWindow ? latest.totpFailedAttempts + 1 : 1;
    const lockoutMs = totpLockoutDurationMs(nextAttempts);
    const nextLockedUntil = lockoutMs > 0
      ? Math.max(latest.totpLockedUntilMs ?? 0, now + lockoutMs)
      : null;
    this.recordTotpFailureStatement.run(nextAttempts, nextLockedUntil, now, user.id);
    if (nextLockedUntil !== null) {
      this.revokeUserTotpChallenges(user.id);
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

  private createTotpChallenge(user: StoredUser, totpSecretHash: string, ip: string, now: number): string {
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
      totpSecretHash,
      expiresAt: now + totpChallengeTtlMs,
      attempts: 0,
    });
    return token;
  }

  private revokeIncomingSessionCookies(request: IncomingMessage, now: number): boolean {
    const incomingTokens = cookieValues(request);
    if (incomingTokens.length === 0) return false;
    const affectedUsers = new Set<string>();
    for (const oldToken of incomingTokens) {
      const oldHash = sessionTokenHash(oldToken);
      const existing = this.findSessionStatement.get(oldHash) as Record<string, unknown> | undefined;
      this.deleteSessionStatement.run(oldHash);
      if (existing && typeof existing.user_id === "string") {
        affectedUsers.add(existing.user_id);
      }
    }
    for (const oldUserId of affectedUsers) {
      if (!this.countActiveUserSessionsStatement.get(oldUserId, now)) {
        this.loggedOutUsers.add(oldUserId);
      }
    }
    return true;
  }

  private issueSession(
    user: StoredUser,
    request: IncomingMessage,
    response: ServerResponse,
    details: string,
    totpSecretHash: string | null = null,
  ): void {
    if (user.totpEnabled && (!totpSecretHash || totpSecretHash !== user.totpSecretHash)) {
      throw new Error("Cannot issue session for 2FA-enabled user without verified TOTP secret hash");
    }
    const issuedAt = this.now();
    // Complete session rotation: revoke any prior session cookie carried by the browser before issuing a new session.
    this.revokeIncomingSessionCookies(request, issuedAt);
    const token = randomBytes(32).toString("base64url");
    const expiresAt = issuedAt + sessionLifetimeMs;
    this.deleteExpiredSessionsStatement.run(issuedAt);
    this.createSessionStatement.run(
      sessionTokenHash(token),
      user.id,
      expiresAt,
      new Date(issuedAt).toISOString(),
      issuedAt,
      user.passwordHash,
      user.totpEnabled ? totpSecretHash : null,
    );
    const reqIp = clientIp(request);
    this.deviceGate.recordAuthenticatedUser(this.deviceGate.getApprovedDevice(request), user.id, user.fio, reqIp, issuedAt);
    this.recordUserActivity(user.id, issuedAt, true);
    this.recordAuthEvent({
      userId: user.id,
      fio: user.fio,
      eventType: "login_success",
      success: true,
      ip: reqIp,
      userAgent: requestUserAgent(request),
      details,
      now: issuedAt,
    });
    setSessionCookie(response, token);
  }

  private findBasicUserById(userId: string): { id: string; fio: string } | null {
    const row = this.findByIdStatement.get(userId) as Record<string, unknown> | undefined;
    if (!row || typeof row.id !== "string" || typeof row.fio !== "string") return null;
    return { id: row.id, fio: row.fio };
  }

  async serve(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
    const positionsRoute = url.pathname === "/api/users/positions";
    if (url.pathname.startsWith("/api/auth") || url.pathname === "/api/users" || url.pathname.startsWith("/api/users/")) {
      response.setHeader("Cache-Control", "no-store");
    }
    if (url.pathname === "/api/auth/users" && request.method === "GET") {
      const allowedSet = this.deviceGate.isEnabled
        ? (this.deviceGate.getApprovedDevice(request)?.allowedUserSet ?? null)
        : null;
      const users = this.listUsers()
        .filter((user) => !user.isAdmin && (!allowedSet || allowedSet.has(user.id)))
        .map(({ fio }) => ({ fio }));
      serveJson(response, 200, { users });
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
      serveJson(response, 200, { ok: true, accessFingerprint: userAccessFingerprint(user) });
      return true;
    }
    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      try {
        const payload = await readRequiredJsonBody(request);
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new RequestBodyError(400, "fio and password are required");
        const body = payload as Record<string, unknown>;
        const fio = validateFio(body.fio);
        const password = validatePassword(body.password, true)!;
        if (body.totpCode !== undefined && body.totpCode !== null && typeof body.totpCode !== "string") {
          throw new RequestBodyError(400, "Введите 6-значный код из Google Authenticator.");
        }
        const inlineCode = typeof body.totpCode === "string" ? body.totpCode : "";
        const ip = clientIp(request);
        const userAgent = requestUserAgent(request);
        const accountKey = fioKey(fio);
        const now = this.now();
        const row = this.findByFioStatement.get(accountKey) as Record<string, unknown> | undefined;
        const initialUser = row ? storedUser(row) : null;
        const retryAfter = this.loginRetryAfterSeconds(ip, accountKey, now);
        if (retryAfter !== null) {
          this.recordAuthEvent({
            userId: initialUser?.id ?? null,
            fio: initialUser?.fio ?? fio,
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
        const activeAccountLogins = this.inFlightLoginsByAccount.get(accountKey) ?? 0;
        if (this.inFlightLoginsTotal >= maxConcurrentLoginsGlobal || activeAccountLogins >= maxConcurrentLoginsPerAccount) {
          response.setHeader("Retry-After", "2");
          serveJson(response, 429, { message: "Сервер проверяет предыдущую попытку входа. Повторите через пару секунд." });
          return true;
        }
        this.inFlightLoginsTotal += 1;
        this.inFlightLoginsByAccount.set(accountKey, activeAccountLogins + 1);
        let verified = false;
        try {
          if (this.enabled && initialUser) {
            verified = await verifyPasswordAsync(password, initialUser.passwordHash, initialUser.passwordSalt);
          } else {
            const dummy = await scryptAsync(password, dummySalt, 64);
            timingSafeEqual(dummy, dummyHash);
          }
        } finally {
          this.inFlightLoginsTotal = Math.max(0, this.inFlightLoginsTotal - 1);
          const remaining = (this.inFlightLoginsByAccount.get(accountKey) ?? 1) - 1;
          if (remaining <= 0) this.inFlightLoginsByAccount.delete(accountKey);
          else this.inFlightLoginsByAccount.set(accountKey, remaining);
        }
        // Re-read user state synchronously after async scrypt to prevent TOCTOU bypasses on 2FA activation/rotation or password changes.
        const freshRow = this.enabled && initialUser && verified
          ? (this.findByIdStatement.get(initialUser.id) as Record<string, unknown> | undefined)
          : undefined;
        const user = freshRow ? storedUser(freshRow) : null;
        const credentialsUnchanged = Boolean(
          user
          && initialUser
          && user.passwordHash === initialUser.passwordHash
          && user.passwordSalt === initialUser.passwordSalt,
        );
        if (!this.enabled || !user || !verified || !credentialsUnchanged) {
          const failAt = this.now();
          this.recordLoginFailure(ip, accountKey, failAt);
          this.recordAuthEvent({
            userId: (user ?? initialUser)?.id ?? null,
            fio: (user ?? initialUser)?.fio ?? fio,
            eventType: "login_failed",
            success: false,
            ip,
            userAgent,
            details: initialUser ? "Неверный пароль" : "Пользователь не найден",
            now: failAt,
          });
          serveJson(response, 401, { message: "Неверные ФИО или пароль." });
          return true;
        }
        const loginDevice = this.deviceGate.isEnabled ? this.deviceGate.getApprovedDevice(request) : null;
        if (this.deviceGate.isEnabled && !this.deviceGate.isUserAllowedOnDevice(loginDevice, user.id)) {
          const deniedNow = this.now();
          this.recordAuthEvent({
            userId: user.id,
            fio: user.fio,
            eventType: "device_user_mismatch",
            success: false,
            ip,
            userAgent,
            details: "Отказ во входе: учётная запись не входит в список разрешённых для этого устройства",
            now: deniedNow,
          });
          serveJson(response, 403, { message: "С этого устройства разрешён вход только выбранным сотрудникам." });
          return true;
        }
        if (user.totpEnabled) {
          const verifyNow = this.now();
          const totpRetryAfter = this.totpRetryAfterForUser(user, verifyNow);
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
          const activeTotpSecret = this.resolveActiveTotpSecret(user);
          if (!activeTotpSecret || !user.totpSecretHash) {
            this.recordAuthEvent({
              userId: user.id,
              fio: user.fio,
              eventType: "login_2fa_failed",
              success: false,
              ip,
              userAgent,
              details: "Ключ Google Authenticator повреждён или недоступен (отказ в доступе)",
              now: verifyNow,
            });
            serveJson(response, 401, { message: "Двухфакторная аутентификация требует перенастройки администратором." });
            return true;
          }
          if (!inlineCode) {
            if (this.revokeIncomingSessionCookies(request, verifyNow)) {
              clearSessionCookie(response);
            }
            const challengeToken = this.createTotpChallenge(user, user.totpSecretHash, ip, verifyNow);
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
          const check = verifyTotpCode(activeTotpSecret, inlineCode, verifyNow, {
            window: 1,
            lastAcceptedStep: user.totpLastStep,
          });
          if (!check.valid) {
            this.recordPersistentTotpFailure(ip, accountKey, user, verifyNow);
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
          const consumed = Number(
            this.consumeTotpStepStatement.run(check.step, user.id, user.totpSecretHash, check.step, verifyNow).changes ?? 0,
          );
          if (consumed !== 1) {
            this.recordPersistentTotpFailure(ip, accountKey, user, verifyNow);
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
          this.clearAccountLoginFailures(ip, accountKey);
          this.issueSession(user, request, response, "Вход с Google Authenticator (2FA)", user.totpSecretHash);
          serveJson(response, 200, { user: publicSessionUser(user, ip) });
          return true;
        }
        this.clearAccountLoginFailures(ip, accountKey);
        this.issueSession(user, request, response, "Вход по паролю");
        serveJson(response, 200, { user: publicSessionUser(user, ip) });
      } catch (error) {
        serveJson(response, error instanceof RequestBodyError ? error.statusCode : 400, { message: error instanceof RequestBodyError ? error.message : "Неверный запрос авторизации." });
      }
      return true;
    }
    if (url.pathname === "/api/auth/login/totp" && request.method === "POST") {
      try {
        const payload = await readRequiredJsonBody(request);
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
        const row = this.findByIdStatement.get(challenge.userId) as Record<string, unknown> | undefined;
        const user = row ? storedUser(row) : null;
        const accountKey = fioKey(user?.fio ?? challenge.fio);
        const retryAfter = Math.max(
          this.loginRetryAfterSeconds(ip, accountKey, now) ?? 0,
          this.totpRetryAfterForUser(user, now) ?? 0,
        );
        if (retryAfter > 0) {
          this.totpChallenges.delete(challengeToken);
          this.recordAuthEvent({
            userId: challenge.userId,
            fio: user?.fio ?? challenge.fio,
            eventType: "login_rate_limited",
            success: false,
            ip,
            userAgent,
            details: `Блокировка 2FA (${retryAfter} сек.)`,
            now,
          });
          response.setHeader("Retry-After", String(retryAfter));
          serveJson(response, 429, { message: "Слишком много неудачных попыток входа. Повторите позже.", challengeExpired: true });
          return true;
        }
        const activeTotpSecret = user ? this.resolveActiveTotpSecret(user) : null;
        if (
          !this.enabled
          || !user
          || !user.totpEnabled
          || !activeTotpSecret
          || !user.totpSecretHash
          || user.passwordHash !== challenge.passwordHash
          || user.totpSecretHash !== challenge.totpSecretHash
        ) {
          this.totpChallenges.delete(challengeToken);
          serveJson(response, 401, { message: "Сессия подтверждения недействительна. Введите пароль заново.", challengeExpired: true });
          return true;
        }
        const totpDevice = this.deviceGate.isEnabled ? this.deviceGate.getApprovedDevice(request) : null;
        if (this.deviceGate.isEnabled && !this.deviceGate.isUserAllowedOnDevice(totpDevice, user.id)) {
          this.totpChallenges.delete(challengeToken);
          this.recordAuthEvent({
            userId: user.id,
            fio: user.fio,
            eventType: "device_user_mismatch",
            success: false,
            ip,
            userAgent,
            details: "Отказ в подтверждении 2FA: учётная запись не входит в список разрешённых для этого устройства",
            now,
          });
          serveJson(response, 403, { message: "С этого устройства разрешён вход только выбранным сотрудникам.", challengeExpired: true });
          return true;
        }
        const check = verifyTotpCode(activeTotpSecret, code, now, {
          window: 1,
          lastAcceptedStep: user.totpLastStep,
        });
        if (!check.valid) {
          challenge.attempts += 1;
          if (challenge.attempts >= maxTotpChallengeAttempts) {
            this.totpChallenges.delete(challengeToken);
          }
          this.recordPersistentTotpFailure(ip, accountKey, user, now);
          const expiredNow = !this.totpChallenges.has(challengeToken);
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
            message: expiredNow
              ? "Превышено число попыток ввода кода. Введите пароль заново."
              : "Неверный код из Google Authenticator.",
            challengeExpired: expiredNow,
          });
          return true;
        }
        const consumed = Number(
          this.consumeTotpStepStatement.run(check.step, user.id, user.totpSecretHash, check.step, now).changes ?? 0,
        );
        if (consumed !== 1) {
          this.recordPersistentTotpFailure(ip, accountKey, user, now);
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
        this.clearAccountLoginFailures(ip, accountKey);
        this.issueSession(user, request, response, "Вход с Google Authenticator (2FA)", user.totpSecretHash);
        serveJson(response, 200, { user: publicSessionUser(user, ip) });
      } catch (error) {
        serveJson(response, error instanceof RequestBodyError ? error.statusCode : 400, { message: error instanceof RequestBodyError ? error.message : "Неверный запрос подтверждения 2FA." });
      }
      return true;
    }
    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      const tokens = cookieValues(request);
      const reqIp = clientIp(request);
      const now = this.now();
      const tokenHashes: string[] = [];
      const activeUsersForLogout = new Map<string, StoredUser>();
      const loggedOutUserIds = new Set<string>();
      for (const token of tokens) {
        const tokenHash = sessionTokenHash(token);
        tokenHashes.push(tokenHash);
        const session = this.findSessionStatement.get(tokenHash) as Record<string, unknown> | undefined;
        if (session && typeof session.user_id === "string") {
          loggedOutUserIds.add(session.user_id);
          if (typeof session.expires_at === "number" && session.expires_at > now && !activeUsersForLogout.has(session.user_id)) {
            const row = this.findByIdStatement.get(session.user_id) as Record<string, unknown> | undefined;
            if (row) activeUsersForLogout.set(session.user_id, storedUser(row));
          }
        }
      }
      if (this.beforeManualLogoutListener && activeUsersForLogout.size > 0) {
        for (const user of activeUsersForLogout.values()) {
          const effective = publicSessionUser(user, reqIp);
          const canCloseRmkShift = Boolean(user.autoRmkShift) && canUseRmkInSession(effective);
          if (!canCloseRmkShift) continue;
          try {
            await this.beforeManualLogoutListener({
              userId: user.id,
              fio: user.fio,
              ip: reqIp,
              isAdmin: effective.isAdmin,
              permissions: effective.permissions,
              oneCUser: effective.oneCUser ?? null,
              canCloseRmkShift,
            });
          } catch {
            // Never block manual logout on transient 1C/shift close failures.
          }
        }
      }
      for (const tokenHash of tokenHashes) {
        this.deleteSessionStatement.run(tokenHash);
      }
      if (loggedOutUserIds.size > 0) {
        const afterNow = this.now();
        for (const userId of loggedOutUserIds) {
          this.rmkActiveUsers.delete(userId);
          const row = this.findByIdStatement.get(userId) as Record<string, unknown> | undefined;
          const fio = row && typeof row.fio === "string" ? row.fio : "Пользователь";
          this.recordAuthEvent({
            userId,
            fio,
            eventType: "logout",
            success: true,
            ip: reqIp,
            userAgent: requestUserAgent(request),
            details: "Выход вручную",
            now: afterNow,
          });
          if (!this.countActiveUserSessionsStatement.get(userId, afterNow)) {
            this.loggedOutUsers.add(userId);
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
        const payload = await readRequiredJsonBody(request, 16 * 1024);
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
      const adminSession = this.requireAdminSession(request, response);
      if (!adminSession) return true;
      try {
        const payload = await readRequiredJsonBody(request, 16 * 1024);
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          throw new RequestBodyError(400, "id and code are required");
        }
        const body = payload as Record<string, unknown>;
        if (typeof body.id !== "string" || typeof body.code !== "string") {
          throw new RequestBodyError(400, "id and code are required");
        }
        const updated = this.confirmUserTotp(body.id, body.code, adminSession.user, adminSession.tokenHash, request);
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
        const payload = await readRequiredJsonBody(request, 16 * 1024);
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
      const adminSession = this.requireAdminSession(request, response);
      if (!adminSession) return true;
      try {
        const payload = await readRequiredJsonBody(request, 16 * 1024);
        if (!payload || typeof payload !== "object" || Array.isArray(payload) || typeof (payload as Record<string, unknown>).id !== "string") {
          throw new RequestBodyError(400, "id is required");
        }
        const result = this.forceLogoutUser(
          (payload as Record<string, unknown>).id as string,
          adminSession.user,
          request,
          adminSession.tokenHash,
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
    if (url.pathname === "/api/users/devices" || url.pathname.startsWith("/api/users/devices/")) {
      const admin = this.requireAdmin(request, response);
      if (!admin) return true;
      const validateBoundUser = (id: string) => this.findBasicUserById(id);
      try {
        if (url.pathname === "/api/users/devices" && request.method === "GET") {
          serveJson(response, 200, {
            ...this.deviceGate.getAdminSnapshot(request),
            users: this.listUsers(false).map((u) => ({ id: u.id, fio: u.fio, isAdmin: u.isAdmin })),
          });
        } else if (url.pathname === "/api/users/devices/config" && request.method === "PATCH") {
          const snapshot = this.deviceGate.updateConfig({
            payload: await readRequiredJsonBody(request, 16 * 1024),
            adminId: admin.id,
            adminFio: admin.fio,
            request,
            response,
          });
          serveJson(response, 200, snapshot);
        } else if (url.pathname === "/api/users/devices/request-link/rotate" && request.method === "POST") {
          await readRequiredJsonBody(request, 4 * 1024);
          serveJson(response, 200, { config: this.deviceGate.rotateRequestToken(admin.id, admin.fio, request) });
        } else if (url.pathname === "/api/users/devices/master-link" && request.method === "POST") {
          await readRequiredJsonBody(request, 4 * 1024);
          serveJson(response, 200, this.deviceGate.rotateMasterToken(admin.id, admin.fio, request));
        } else if (url.pathname === "/api/users/devices/invites" && request.method === "POST") {
          const created = this.deviceGate.createInvite({
            payload: await readRequiredJsonBody(request, 16 * 1024),
            adminId: admin.id,
            adminFio: admin.fio,
            request,
            validateBoundUser,
          });
          serveJson(response, 201, created);
        } else if (url.pathname === "/api/users/devices/invites" && request.method === "DELETE") {
          const body = await readRequiredJsonBody(request, 16 * 1024);
          const id = body && typeof body === "object" && !Array.isArray(body) && typeof (body as Record<string, unknown>).id === "string"
            ? ((body as Record<string, unknown>).id as string)
            : "";
          this.deviceGate.deleteInvite(id);
          serveJson(response, 200, { ok: true });
        } else if (url.pathname === "/api/users/devices/approve" && request.method === "POST") {
          const approved = this.deviceGate.approveDevice({
            payload: await readRequiredJsonBody(request, 16 * 1024),
            adminId: admin.id,
            adminFio: admin.fio,
            request,
            validateBoundUser,
          });
          serveJson(response, 200, { device: approved });
        } else if (url.pathname === "/api/users/devices" && request.method === "PATCH") {
          const updated = this.deviceGate.updateDevice({
            payload: await readRequiredJsonBody(request, 16 * 1024),
            adminId: admin.id,
            request,
            validateBoundUser,
          });
          serveJson(response, 200, { device: updated });
        } else if (url.pathname === "/api/users/devices" && request.method === "DELETE") {
          const body = await readRequiredJsonBody(request, 16 * 1024);
          const id = body && typeof body === "object" && !Array.isArray(body) && typeof (body as Record<string, unknown>).id === "string"
            ? ((body as Record<string, unknown>).id as string)
            : "";
          this.deviceGate.revokeDevice({ id, adminId: admin.id, adminFio: admin.fio, request });
          serveJson(response, 200, { ok: true });
        } else {
          serveJson(response, 405, { message: "Method not allowed" });
        }
      } catch (error) {
        const status = error instanceof RequestBodyError ? error.statusCode : 400;
        serveJson(response, status, {
          message: error instanceof Error ? error.message : "Не удалось выполнить операцию с устройством.",
        });
      }
      return true;
    }
    if (positionsRoute) {
      if (!this.requireAdmin(request, response)) return true;
      try {
        if (request.method === "POST" || request.method === "PATCH") {
          const create = request.method === "POST";
          serveJson(response, create ? 201 : 200, { position: this.positions.save(await readRequiredJsonBody(request, 16 * 1024), create) });
        } else if (request.method === "DELETE") {
          this.positions.delete(await readRequiredJsonBody(request, 16 * 1024));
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
            this.reorderUsers(await readRequiredJsonBody(request));
            serveJson(response, 200, { ok: true });
          }
        } else if (request.method === "GET") {
          const deviceSnapshot = this.deviceGate.getAdminSnapshot(request);
          serveJson(response, 200, {
            users: this.listUsers(true),
            positions: this.positions.list(),
            currentRequestIp: clientIp(request),
            deviceGateSummary: {
              enabled: deviceSnapshot.config.enabled,
              pendingCount: deviceSnapshot.pendingDevices.length,
              approvedCount: deviceSnapshot.approvedDevices.length,
            },
          });
        } else if (request.method === "POST") {
          const payload = await readRequiredJsonBody(request);
          const input = this.parseUserInput(payload, true);
          serveJson(response, 201, { user: this.createUser(input) });
        } else if (request.method === "PATCH") {
          const payload = await readRequiredJsonBody(request);
          if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new RequestBodyError(400, "id is required");
          const value = payload as Record<string, unknown>;
          if (typeof value.id !== "string") throw new RequestBodyError(400, "id is required");
          const input = this.parseUserInput(payload, false);
          serveJson(response, 200, { user: this.updateUser(value.id, input, user, request) });
        } else if (request.method === "DELETE") {
          const payload = await readRequiredJsonBody(request);
          if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new RequestBodyError(400, "id is required");
          const value = payload as Record<string, unknown>;
          if (typeof value.id !== "string") throw new RequestBodyError(400, "id is required");
          this.deleteUser(value.id, user.id, user.fio, request);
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
    if (url.pathname === "/api/auth" || url.pathname.startsWith("/api/auth/")) {
      const knownAuthPaths = new Set(["/api/auth/users", "/api/auth/session", "/api/auth/ping", "/api/auth/login", "/api/auth/login/totp", "/api/auth/logout"]);
      serveJson(response, knownAuthPaths.has(url.pathname) ? 405 : 404, {
        message: knownAuthPaths.has(url.pathname) ? "Method not allowed" : "Not found",
      });
      return true;
    }
    if (url.pathname.startsWith("/api/users/")) {
      if (!this.requireAdmin(request, response)) return true;
      const knownUserPaths = new Set(["/api/users/totp/setup", "/api/users/totp/confirm", "/api/users/totp/disable", "/api/users/logout-all", "/api/users/auth-history"]);
      serveJson(response, knownUserPaths.has(url.pathname) ? 405 : 404, {
        message: knownUserPaths.has(url.pathname) ? "Method not allowed" : "Not found",
      });
      return true;
    }
    return false;
  }

  private parseUserInput(payload: unknown, passwordRequired: boolean): UserInput {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new RequestBodyError(400, "User object is required");
    const value = payload as Record<string, unknown>;
    const ipRestrictions = parseUserIpRestrictions(value.ipRestrictions, userPermissions, defaultRemoteIpPermissions);
    if (value.autoRmkShift !== undefined && typeof value.autoRmkShift !== "boolean") {
      throw new RequestBodyError(400, "autoRmkShift must be a boolean");
    }
    return {
      fio: validateFio(value.fio), password: validatePassword(value.password, passwordRequired),
      ...(value.permissions !== undefined ? { permissions: parsePermissions(value.permissions) } : {}),
      positionId: value.positionId == null ? value.positionId : parsePositionId(value.positionId),
      oneCUser: parseOneCUser(value.oneCUser),
      autoLogoutTime: parseAutoLogoutTime(value.autoLogoutTime),
      ...(value.autoRmkShift !== undefined ? { autoRmkShift: value.autoRmkShift } : {}),
      ...(ipRestrictions !== undefined ? { ipRestrictions } : {}),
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
    const storedPending = encryptTotpSecret(secret, id, this.encryptionKey);
    this.updateTotpPendingStatement.run(storedPending, this.now() + totpPendingSetupTtlMs, id);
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
    currentAdminTokenHash: string,
    request: IncomingMessage,
  ): AuthenticatedUser {
    const row = this.findByIdStatement.get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error("User not found");
    const user = storedUser(row);
    const now = this.now();
    const pendingSecret = decryptTotpSecret(user.rawTotpPendingSecret, id, this.encryptionKey);
    if (!pendingSecret || (user.totpPendingExpiresAt !== null && user.totpPendingExpiresAt <= now)) {
      this.clearTotpPendingStatement.run(id);
      throw new RequestBodyError(400, "Срок действия QR-кода истёк. Нажмите «Настроить Google Authenticator» заново.");
    }
    const normalized = normalizeTotpCode(code);
    if (!normalized) {
      throw new RequestBodyError(400, "Введите 6-значный код из Google Authenticator.");
    }
    const check = verifyTotpCode(pendingSecret, normalized, now, { window: 1 });
    if (!check.valid) {
      const nextAttempts = user.totpPendingAttempts + 1;
      if (nextAttempts >= maxPendingTotpConfirmAttempts) {
        this.clearTotpPendingStatement.run(id);
        throw new RequestBodyError(400, "Превышено число попыток подтверждения QR-кода. Сгенерируйте новый QR-код.");
      }
      this.incrementTotpPendingAttemptsStatement.run(id);
      throw new RequestBodyError(400, "Код не подошёл. Проверьте время на телефоне и введите текущий 6-значный код.");
    }
    const wasEnabled = Boolean(user.totpEnabled);
    const secretHash = totpSecretHashHex(pendingSecret);
    const storedSecret = encryptTotpSecret(pendingSecret, id, this.encryptionKey);
    this.activateTotpStatement.run(storedSecret, secretHash, check.step, id);
    this.revokeUserTotpChallenges(id);
    if (id !== admin.id) {
      this.deleteUserSessionsStatement.run(id);
      this.loggedOutUsers.add(id);
    } else {
      this.updateSessionTotpHashStatement.run(secretHash, currentAdminTokenHash, id);
      this.deleteOtherUserSessionsStatement.run(id, currentAdminTokenHash);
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
      clauses.push("event_type IN ('login_failed', 'login_2fa_failed', 'login_rate_limited', 'device_user_mismatch', 'device_rejected')");
    } else if (category === "logouts") {
      clauses.push("event_type IN ('logout', 'auto_logout', 'auto_shift_closed', 'force_logout')");
    } else if (category === "security") {
      clauses.push("event_type IN ('totp_enabled', 'totp_reset', 'totp_disabled', 'auto_logout_schedule_updated', 'ip_restrictions_updated', 'force_logout', 'device_gate_toggled', 'device_pending_requested', 'device_approved', 'device_rejected', 'device_revoked', 'device_invite_created', 'device_invite_used', 'device_master_enrolled', 'device_link_rotated', 'device_user_mismatch')");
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

  private listRecentLoginIpsByUser(): Map<string, string[]> {
    const map = new Map<string, string[]>();
    const rows = this.database
      .prepare(`SELECT user_id, ip, MAX(created_at) AS last_at
        FROM aggregator_auth_events
        WHERE user_id IS NOT NULL AND ip IS NOT NULL AND ip != '' AND ip != 'unknown'
          AND success = 1 AND event_type IN ('login_success', 'login_2fa_required')
        GROUP BY user_id, ip
        ORDER BY last_at DESC`)
      .all();
    for (const row of rows) {
      if (typeof row.user_id !== "string" || typeof row.ip !== "string") continue;
      let list = map.get(row.user_id);
      if (!list) {
        list = [];
        map.set(row.user_id, list);
      }
      if (list.length < 5 && !list.includes(row.ip)) {
        list.push(row.ip);
      }
    }
    return map;
  }

  public listReminderAssignees(): {
    users: { id: string; fio: string; isAdmin: boolean; positionId: string | null; online: boolean }[];
    positions: { id: string; name: string }[];
  } {
    const users = this.listUsers(true)
      .filter((u) => u.isAdmin || u.permissions.includes("tasks"))
      .map((u) => ({
        id: u.id,
        fio: u.fio,
        isAdmin: u.isAdmin,
        positionId: u.positionId ?? null,
        online: Boolean(u.online),
      }));
    const positions = this.positions.list()
      .filter((p) => Array.isArray(p.permissions) && p.permissions.includes("tasks"))
      .map((p) => ({ id: p.id, name: p.name }));
    return { users, positions };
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
    const recentIpsByUser = includePresence ? this.listRecentLoginIpsByUser() : undefined;
    return this.listStatement.all().map((row) => {
      const user = storedUser(row as Record<string, unknown>);
      if (!includePresence) return publicUser(user);
      const withPresence = this.userWithPresence(user, now, activeSessionUsers);
      const recentIps = recentIpsByUser?.get(user.id);
      return recentIps && recentIps.length > 0 ? { ...withPresence, recentIps } : withPresence;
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
    const autoRmkShift = input.autoRmkShift === true ? 1 : 0;
    const ipRestrictionsJson = input.ipRestrictions ? JSON.stringify(input.ipRestrictions) : null;
    this.database.prepare("INSERT INTO aggregator_users (id, fio, fio_key, password_hash, password_salt, is_admin, permissions, created_at, position_id, onec_user_id, onec_user_name, auto_logout_time, last_auto_logout_at, auto_rmk_shift, ip_restrictions) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, input.fio, fioKey(input.fio), hash, salt, JSON.stringify(input.permissions ?? []), new Date(now).toISOString(), input.positionId ?? null, input.oneCUser?.id ?? null, input.oneCUser?.name ?? null, autoLogoutTime, lastAutoLogoutAt, autoRmkShift, ipRestrictionsJson);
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
    const ipRestrictionsProvided = input.ipRestrictions !== undefined && !existing.isAdmin;
    const nextIpRestrictions = ipRestrictionsProvided ? (input.ipRestrictions ?? null) : (existing.ipRestrictions ?? null);
    const prevIpJson = existing.ipRestrictions ? JSON.stringify(existing.ipRestrictions) : null;
    const nextIpJson = nextIpRestrictions ? JSON.stringify(nextIpRestrictions) : null;
    const ipRestrictionsChanged = ipRestrictionsProvided && prevIpJson !== nextIpJson;
    const autoRmkShiftProvided = input.autoRmkShift !== undefined;
    const nextAutoRmkShift = autoRmkShiftProvided ? Number(Boolean(input.autoRmkShift)) : Number(Boolean(existing.autoRmkShift));
    const nextStoredPermissions = input.permissions !== undefined
      ? JSON.stringify(input.permissions)
      : input.positionId !== undefined
        ? "[]"
        : JSON.stringify(existing.permissions);
    this.database.prepare(`UPDATE aggregator_users SET fio = ?, fio_key = ?, password_hash = ?, password_salt = ?, permissions = ?,
      position_id = CASE WHEN ? THEN ? ELSE position_id END,
      onec_user_id = CASE WHEN ? THEN ? ELSE onec_user_id END,
      onec_user_name = CASE WHEN ? THEN ? ELSE onec_user_name END,
      auto_logout_time = CASE WHEN ? THEN ? ELSE auto_logout_time END,
      last_auto_logout_at = CASE WHEN ? THEN ? ELSE last_auto_logout_at END,
      auto_rmk_shift = CASE WHEN ? THEN ? ELSE auto_rmk_shift END,
      ip_restrictions = CASE WHEN ? THEN ? ELSE ip_restrictions END WHERE id = ?`)
      .run(input.fio, fioKey(input.fio), credentials.hash, credentials.salt, nextStoredPermissions,
        Number(input.positionId !== undefined), input.positionId ?? null,
        Number(input.oneCUser !== undefined), input.oneCUser?.id ?? null,
        Number(input.oneCUser !== undefined), input.oneCUser?.name ?? null,
        Number(autoLogoutProvided), nextAutoLogoutTime,
        Number(autoLogoutChanged), nextLastAutoLogoutAt,
        Number(autoRmkShiftProvided), nextAutoRmkShift,
        Number(ipRestrictionsProvided), nextIpJson, id);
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
    if (ipRestrictionsChanged) {
      this.recordAuthEvent({
        userId: id,
        fio: input.fio,
        eventType: "ip_restrictions_updated",
        success: true,
        ip: request ? clientIp(request) : null,
        userAgent: requestUserAgent(request),
        details: nextIpRestrictions?.enabled
          ? `Ограничение по IP включено (${nextIpRestrictions.allowedIps.join(", ")}${nextIpRestrictions.remoteReadOnly ? "; удалённо: только просмотр" : ""})${admin ? ` · ${admin.fio}` : ""}`
          : `Ограничение по IP отключено${admin ? ` · ${admin.fio}` : ""}`,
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

  private deleteUser(id: string, currentUserId: string, adminFio = "Администратор", request?: IncomingMessage): void {
    const row = this.findByIdStatement.get(id) as Record<string, unknown> | undefined;
    if (!row) throw new Error("User not found");
    const user = storedUser(row);
    if (id === currentUserId || user.isAdmin) throw new Error("Администратора удалить нельзя.");
    this.deviceGate.revokeDevicesBoundToDeletedUser({
      userId: id,
      deletedFio: user.fio,
      adminFio,
      request,
    });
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
