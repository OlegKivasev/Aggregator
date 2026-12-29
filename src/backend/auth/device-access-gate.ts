import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { readJsonBody, RequestBodyError } from "../http/request-body.ts";
import { appendSetCookie, serveJson, serveStealthNotFound } from "../http/responses.ts";
import { expandIpv6Groups, extractRequestClientIp } from "./ip-access.ts";

export const deviceCookieName = "aggregator_device";

const approvedDeviceLifetimeMs = 400 * 24 * 60 * 60 * 1000;
const deviceRenewIntervalMs = 24 * 60 * 60 * 1000;
const pendingDeviceLifetimeMs = 24 * 60 * 60 * 1000;
const deviceSeenPersistIntervalMs = 5 * 60 * 1000;
const maxDeviceCookiesToInspect = 4;
const maxPendingDevicesGlobal = 200;
const maxActiveInvitesGlobal = 200;
const maxBoundUsersPerDevice = 100;
const rateLimitWindowMs = 15 * 60 * 1000;
const maxTokenMissesPerIp = 12;
const maxPendingRequestsPerIp = 8;
const maxRateLimitBuckets = 4_000;
const maxLabelLength = 140;
const maxUserAgentLength = 512;
const maxModelHintLength = 96;
const encryptedTokenPrefix = "enc:v1:";
const tokenAad = Buffer.from("autoservice-aggregator:device-gate-request-token:v1", "utf8");

export type DeviceStatus = "pending" | "approved";

export interface TrustedDeviceRecord {
  id: string;
  tokenHash: string;
  status: DeviceStatus;
  label: string;
  boundUserIds: string[];
  allowedUserSet: ReadonlySet<string> | null;
  verificationCode: string | null;
  userAgent: string | null;
  deviceInfo: string | null;
  createdIp: string | null;
  lastIp: string | null;
  lastUserId: string | null;
  lastUserFio: string | null;
  createdAtMs: number;
  approvedAtMs: number | null;
  approvedByFio: string | null;
  lastSeenMs: number;
  lastPersistedSeenMs: number;
  cookieRenewedAtMs: number | null;
  expiresAtMs: number;
}

export interface PublicDeviceView {
  id: string;
  status: DeviceStatus;
  label: string;
  boundUserId: string | null;
  boundUserIds: string[];
  verificationCode: string | null;
  userAgent: string | null;
  deviceInfo: string;
  createdIp: string | null;
  lastIp: string | null;
  lastUserId: string | null;
  lastUserFio: string | null;
  createdAt: string;
  approvedAt: string | null;
  approvedByFio: string | null;
  lastSeenAt: string;
  isCurrent: boolean;
}

export interface DeviceInviteView {
  id: string;
  label: string;
  boundUserId: string | null;
  boundUserIds: string[];
  createdByFio: string;
  createdAt: string;
  expiresAt: string;
}

export interface DeviceGateConfigView {
  enabled: boolean;
  requestLinkEnabled: boolean;
  requestToken: string;
  hasMasterToken: boolean;
  hasEnvMasterToken: boolean;
}

export interface DeviceGateEventRecord {
  userId: string | null;
  fio: string;
  eventType:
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
  success: boolean;
  ip: string | null;
  userAgent: string | null;
  details: string | null;
  now: number;
}

export interface DeviceHardwareSignals {
  userAgent: string | null;
  model?: string | null;
  platform?: string | null;
  platformVersion?: string | null;
  screenWidth?: number | null;
  screenHeight?: number | null;
  pixelRatio?: number | null;
  maxTouchPoints?: number | null;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

function hashDeviceSecret(kind: string, token: string): string {
  return createHash("sha256").update(`autoservice-device-gate:${kind}:${token}`, "utf8").digest("hex");
}

function sha256Buffer(kind: string, token: string): Buffer {
  return createHash("sha256").update(`autoservice-device-gate:${kind}:${token}`, "utf8").digest();
}

function constantTimeHashMatch(kind: string, candidateToken: string, expectedHexHash: string | null): boolean {
  if (!expectedHexHash || expectedHexHash.length !== 64) return false;
  const actual = sha256Buffer(kind, candidateToken);
  const expected = Buffer.from(expectedHexHash, "hex");
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

function generateUrlToken(): string {
  return randomBytes(32).toString("base64url");
}

function generateVerificationCode(): string {
  const left = String(randomInt(10, 100));
  const right = String(randomInt(10, 100));
  return `${left}-${right}`;
}

function encryptRequestToken(token: string, encryptionKey: Buffer | null): string {
  if (!encryptionKey) return token;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  cipher.setAAD(tokenAad);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${encryptedTokenPrefix}${iv.toString("base64")}:${authTag.toString("base64")}:${ciphertext.toString("base64")}`;
}

function decryptRequestToken(stored: string | null, encryptionKey: Buffer | null): string | null {
  if (typeof stored !== "string" || !stored) return null;
  if (stored.startsWith(encryptedTokenPrefix)) {
    if (!encryptionKey) return null;
    const parts = stored.slice(encryptedTokenPrefix.length).split(":");
    if (parts.length !== 3) return null;
    try {
      const iv = Buffer.from(parts[0]!, "base64");
      const authTag = Buffer.from(parts[1]!, "base64");
      const ciphertext = Buffer.from(parts[2]!, "base64");
      if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) return null;
      const decipher = createDecipheriv("aes-256-gcm", encryptionKey, iv);
      decipher.setAAD(tokenAad);
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      return /^[A-Za-z0-9_-]{24,128}$/.test(plaintext) ? plaintext : null;
    } catch {
      return null;
    }
  }
  return /^[A-Za-z0-9_-]{24,128}$/.test(stored) ? stored : null;
}

function sanitizeLabel(raw: unknown, fallback = ""): string {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== "string") throw new RequestBodyError(400, "Название устройства должно быть строкой.");
  const cleaned = raw.normalize("NFC").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length > maxLabelLength) {
    throw new RequestBodyError(400, `Название устройства не должно превышать ${maxLabelLength} символов.`);
  }
  return cleaned;
}

function cleanHintString(raw: unknown, maxLen = maxModelHintLength): string | null {
  if (typeof raw !== "string") return null;
  const unquoted = raw.trim().replace(/^"(.*)"$/, "$1").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!unquoted) return null;
  return unquoted.slice(0, maxLen);
}

function requestUserAgent(request: IncomingMessage): string | null {
  const raw = request.headers["user-agent"];
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return cleaned ? cleaned.slice(0, maxUserAgentLength) : null;
}

function extractHeaderClientHints(request: IncomingMessage): DeviceHardwareSignals {
  const rawModel = Array.isArray(request.headers["sec-ch-ua-model"])
    ? request.headers["sec-ch-ua-model"][0]
    : request.headers["sec-ch-ua-model"];
  const rawPlat = Array.isArray(request.headers["sec-ch-ua-platform"])
    ? request.headers["sec-ch-ua-platform"][0]
    : request.headers["sec-ch-ua-platform"];
  const rawPlatVer = Array.isArray(request.headers["sec-ch-ua-platform-version"])
    ? request.headers["sec-ch-ua-platform-version"][0]
    : request.headers["sec-ch-ua-platform-version"];
  return {
    userAgent: requestUserAgent(request),
    model: cleanHintString(rawModel),
    platform: cleanHintString(rawPlat, 48),
    platformVersion: cleanHintString(rawPlatVer, 32),
  };
}

const SAMSUNG_KNOWN_MODELS: readonly [RegExp, string][] = [
  [/^SM-S938/i, "Samsung Galaxy S25 Ultra"],
  [/^SM-S936/i, "Samsung Galaxy S25+"],
  [/^SM-S931/i, "Samsung Galaxy S25"],
  [/^SM-S928/i, "Samsung Galaxy S24 Ultra"],
  [/^SM-S926/i, "Samsung Galaxy S24+"],
  [/^SM-S921/i, "Samsung Galaxy S24"],
  [/^SM-S721/i, "Samsung Galaxy S24 FE"],
  [/^SM-S918/i, "Samsung Galaxy S23 Ultra"],
  [/^SM-S916/i, "Samsung Galaxy S23+"],
  [/^SM-S911/i, "Samsung Galaxy S23"],
  [/^SM-S711/i, "Samsung Galaxy S23 FE"],
  [/^SM-S908/i, "Samsung Galaxy S22 Ultra"],
  [/^SM-S906/i, "Samsung Galaxy S22+"],
  [/^SM-S901/i, "Samsung Galaxy S22"],
  [/^SM-G998/i, "Samsung Galaxy S21 Ultra"],
  [/^SM-G991/i, "Samsung Galaxy S21"],
  [/^SM-G990/i, "Samsung Galaxy S21 FE"],
  [/^SM-A556/i, "Samsung Galaxy A55"],
  [/^SM-A546/i, "Samsung Galaxy A54"],
  [/^SM-A536/i, "Samsung Galaxy A53"],
  [/^SM-A525|^SM-A528/i, "Samsung Galaxy A52"],
  [/^SM-A356/i, "Samsung Galaxy A35"],
  [/^SM-A346/i, "Samsung Galaxy A34"],
  [/^SM-A256/i, "Samsung Galaxy A25"],
  [/^SM-A245/i, "Samsung Galaxy A24"],
  [/^SM-A155|^SM-A156/i, "Samsung Galaxy A15"],
  [/^SM-A145|^SM-A146/i, "Samsung Galaxy A14"],
  [/^SM-F956/i, "Samsung Galaxy Z Fold6"],
  [/^SM-F946/i, "Samsung Galaxy Z Fold5"],
  [/^SM-F741/i, "Samsung Galaxy Z Flip6"],
  [/^SM-F731/i, "Samsung Galaxy Z Flip5"],
];

function classifyAndroidBrandAndModel(rawModel: string): string | null {
  const model = rawModel.replace(/\s+Build\/.*$/i, "").trim();
  if (!model || model === "K" || model.length < 2) return null;
  if (/^(?:wv|Mobile|Linux|Android|U|[a-z]{2}[-_][A-Z]{2})$/i.test(model)) return null;

  for (const [pattern, marketingName] of SAMSUNG_KNOWN_MODELS) {
    if (pattern.test(model)) return `${marketingName} (${model})`;
  }
  if (/^(?:SM-|GT-|SCH-|SGH-)/i.test(model)) return `Samsung (${model})`;
  if (/^samsung\b/i.test(model)) return model;
  if (/^Pixel\b/i.test(model)) return `Google ${model}`;
  if (/^(?:Xiaomi|Redmi|POCO)\b/i.test(model)) return /^Xiaomi\b/i.test(model) ? model : `Xiaomi ${model}`;
  if (/^Mi\s+\d/i.test(model)) return `Xiaomi ${model}`;
  if (/^(?:(?:21|22|23|24|25|26)\d{2}[A-Z0-9]{4,8}|M2[01]\d{2}[A-Z0-9]{3,7})$/.test(model)) {
    return `Xiaomi / Redmi (${model})`;
  }
  if (/^HUAWEI\b/i.test(model)) return model;
  if (/^(?:VOG-|ELE-|ELS-|NOH-|CET-|ALN-|BRA-|LYA-|MAR-|STK-|JNY-|ANA-|OCE-|ADU-|PGT-)/i.test(model)) {
    return `Huawei (${model})`;
  }
  if (/^HONOR\b/i.test(model)) return model;
  if (/^(?:CRT-|ALI-|ANY-|ELP-|CMA-|BVL-|REA-|RMO-|FNE-|VER-|LGE-AN|TFY-|ntn-)/i.test(model)) {
    return `HONOR (${model})`;
  }
  if (/^OnePlus\b/i.test(model)) return model;
  if (/^(?:LE21|NE22|PHB110|PJD110|PJZ110|KB20|IN20|GM19|HD19|CPH24(?:47|49|51)|CPH25(?:73|81|83)|CPH26(?:09|49|53))/i.test(model)) {
    return `OnePlus (${model})`;
  }
  if (/^CPH\d{4}/i.test(model)) return `OPPO / OnePlus (${model})`;
  if (/^RMX\d{4}/i.test(model)) return `realme (${model})`;
  if (/^realme\b/i.test(model)) return model;
  if (/^V2\d{3}[A-Z]?$/i.test(model)) return `vivo (${model})`;
  if (/^vivo\b/i.test(model)) return model;
  if (/^TECNO\b/i.test(model)) return model;
  if (/^Infinix\b/i.test(model)) return model;
  if (/^(?:ASUS_|AI22|AI23|AI24)/i.test(model)) return `ASUS (${model})`;
  if (/^(?:XT\d{4}|moto\b)/i.test(model)) return /^moto/i.test(model) ? `Motorola ${model}` : `Motorola (${model})`;
  if (/^(?:A063|A065|A142|A059)/i.test(model)) return `Nothing Phone (${model})`;
  return model;
}

function extractAndroidModelFromUa(ua: string): string | null {
  const match = /\(([^)]*Android[^)]*)\)/i.exec(ua);
  if (!match) return null;
  const parts = match[1]!.split(";").map((s) => s.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const token = parts[i]!;
    if (/^Android\b/i.test(token) || /^Linux$/i.test(token) || /^U$/i.test(token) || /^wv$/i.test(token)) continue;
    if (/^[a-z]{2}[-_][a-z]{2}$/i.test(token)) continue;
    const cleaned = token.replace(/\s*Build\/.*$/i, "").trim();
    const classified = classifyAndroidBrandAndModel(cleaned);
    if (classified) return classified;
  }
  return null;
}

function inferAppleDeviceByScreen(
  kind: "iPhone" | "iPad",
  screenWidth?: number | null,
  screenHeight?: number | null,
  pixelRatio?: number | null,
): string {
  const w = Number(screenWidth ?? 0);
  const h = Number(screenHeight ?? 0);
  const dpr = Number(pixelRatio ?? 0);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return kind === "iPad" ? "Apple iPad" : "Apple iPhone";
  }
  const shortSide = Math.round(Math.min(w, h));
  const longSide = Math.round(Math.max(w, h));
  const roundedDpr = dpr > 0 ? Math.round(dpr) : 0;

  if (kind === "iPhone") {
    if (shortSide === 440 && longSide === 956) return "Apple iPhone 16 Pro Max";
    if (shortSide === 402 && longSide === 874) return "Apple iPhone 16 Pro";
    if (shortSide === 430 && longSide === 932) return "Apple iPhone 14 Pro Max / 15–16 Plus / 15 Pro Max";
    if (shortSide === 393 && longSide === 852) return "Apple iPhone 14 Pro / 15 / 15 Pro / 16";
    if (shortSide === 428 && longSide === 926) return "Apple iPhone 12–13 Pro Max / 14 Plus";
    if (shortSide === 390 && longSide === 844) return "Apple iPhone 12 / 13 / 14";
    if (shortSide === 360 && longSide === 780) return "Apple iPhone 12 mini / 13 mini";
    if (shortSide === 375 && longSide === 812) return "Apple iPhone X / XS / 11 Pro / mini";
    if (shortSide === 414 && longSide === 896) {
      return roundedDpr >= 3 ? "Apple iPhone XS Max / 11 Pro Max" : "Apple iPhone XR / 11";
    }
    if (shortSide === 414 && longSide === 736) return "Apple iPhone 6s–8 Plus";
    if (shortSide === 375 && longSide === 667) return "Apple iPhone SE / 7 / 8";
    if (shortSide === 320 && longSide === 568) return "Apple iPhone SE (1-го пок.)";
    return `Apple iPhone (${shortSide}×${longSide})`;
  }

  if (shortSide === 1032 && longSide === 1376) return "Apple iPad Pro 13\" (M4)";
  if (shortSide === 1024 && longSide === 1366) return "Apple iPad Pro 12.9\"";
  if (shortSide === 834 && longSide === 1210) return "Apple iPad Pro 11\" (M4)";
  if (shortSide === 834 && longSide === 1194) return "Apple iPad Pro 11\"";
  if (shortSide === 820 && longSide === 1180) return "Apple iPad Air / iPad 10";
  if (shortSide === 810 && longSide === 1080) return "Apple iPad 10.2\"";
  if (shortSide === 744 && longSide === 1133) return "Apple iPad mini";
  if (shortSide === 768 && longSide === 1024) return "Apple iPad";
  return `Apple iPad (${shortSide}×${longSide})`;
}

function detectBrowserName(ua: string): string {
  if (/YaBrowser\//i.test(ua)) return "Яндекс.Браузер";
  if (/EdgA?\//i.test(ua)) return "Edge";
  if (/OPR\/|Opera/i.test(ua)) return "Opera";
  if (/SamsungBrowser\//i.test(ua)) return "Samsung Internet";
  if (/CriOS\//i.test(ua)) return "Chrome";
  if (/FxiOS\//i.test(ua)) return "Firefox";
  if (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua)) return "Chrome";
  if (/Firefox\//i.test(ua)) return "Firefox";
  if (/Safari\//i.test(ua)) return "Safari";
  return "Браузер";
}

export function formatDeviceHardwareSummary(signals: DeviceHardwareSignals): string {
  const ua = signals.userAgent ?? "";
  if (!ua && !signals.model && !signals.platform) return "Неизвестное устройство";

  const browser = ua ? detectBrowserName(ua) : "Браузер";
  const touchPoints = Number(signals.maxTouchPoints ?? 0);
  const isIpadDesktopMode = /Macintosh/i.test(ua) && touchPoints > 1;

  if (/iPhone|iPod/i.test(ua)) {
    const verMatch = /CPU iPhone OS (\d+)[._](\d+)/i.exec(ua);
    const iosVer = verMatch ? `iOS ${verMatch[1]}.${verMatch[2]}` : "iOS";
    const appleModel = inferAppleDeviceByScreen("iPhone", signals.screenWidth, signals.screenHeight, signals.pixelRatio);
    return `${appleModel} · ${iosVer} · ${browser}`;
  }

  if (/iPad/i.test(ua) || isIpadDesktopMode) {
    const verMatch = /OS (\d+)[._](\d+)/i.exec(ua);
    const ipadVer = verMatch && !isIpadDesktopMode ? `iPadOS ${verMatch[1]}.${verMatch[2]}` : "iPadOS";
    const appleModel = inferAppleDeviceByScreen("iPad", signals.screenWidth, signals.screenHeight, signals.pixelRatio);
    return `${appleModel} · ${ipadVer} · ${browser}`;
  }

  if (/Android/i.test(ua) || /^Android$/i.test(signals.platform ?? "")) {
    const hintModel = signals.model ? classifyAndroidBrandAndModel(signals.model) : null;
    const uaModel = ua ? extractAndroidModelFromUa(ua) : null;
    const phoneModel = hintModel ?? uaModel;

    let androidVer = "Android";
    const platVerMajor = signals.platformVersion ? Number.parseInt(signals.platformVersion.split(".")[0]!, 10) : Number.NaN;
    if (Number.isFinite(platVerMajor) && platVerMajor > 0) {
      androidVer = `Android ${platVerMajor}`;
    } else {
      const uaVer = /Android\s+(\d+(?:\.\d+)?)/i.exec(ua);
      if (uaVer && uaVer[1] !== "10") {
        androidVer = `Android ${uaVer[1]}`;
      } else if (uaVer) {
        androidVer = !/\bAndroid 10;\s*K\b/i.test(ua) ? "Android 10" : "Android";
      }
    }
    return phoneModel ? `${phoneModel} · ${androidVer} · ${browser}` : `Android-смартфон · ${androidVer} · ${browser}`;
  }

  if (/Windows/i.test(ua) || /^Windows$/i.test(signals.platform ?? "")) {
    const major = signals.platformVersion ? Number.parseInt(signals.platformVersion.split(".")[0]!, 10) : Number.NaN;
    let winName = "Windows";
    if (Number.isFinite(major) && major > 0) {
      winName = major >= 13 ? "Windows 11" : "Windows 10";
    }
    return `${browser} · ${winName}`;
  }

  if (/Mac OS X|Macintosh/i.test(ua) || /^macOS$/i.test(signals.platform ?? "")) {
    return `${browser} · Apple Mac`;
  }

  if (/Linux/i.test(ua) || /^Linux$/i.test(signals.platform ?? "")) {
    return `${browser} · Linux`;
  }

  return browser;
}

function summarizeUserAgent(ua: string | null): string {
  return formatDeviceHardwareSummary({ userAgent: ua });
}

function maybeUpgradeAutoLabel(currentLabel: string, prevInfo: string | null, nextInfo: string, ua: string | null): string {
  if (!nextInfo) return currentLabel;
  const legacyShort = (() => {
    if (!ua) return "";
    const browser = detectBrowserName(ua);
    let os = "";
    if (/iPhone|iPad|iPod/i.test(ua)) os = /iPad/i.test(ua) ? "iPad" : "iPhone";
    else if (/Android/i.test(ua)) os = "Android";
    else if (/Windows/i.test(ua)) os = "Windows";
    else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
    else if (/Linux/i.test(ua)) os = "Linux";
    return os ? `${browser} · ${os}` : browser;
  })();

  const autoCandidates = [prevInfo, summarizeUserAgent(ua), legacyShort].filter((s): s is string => Boolean(s));
  for (const candidate of autoCandidates) {
    if (currentLabel === candidate) return nextInfo;
    if (currentLabel === `Устройство администратора (${candidate})`) {
      return `Устройство администратора (${nextInfo})`;
    }
    if (currentLabel === `Аварийный доступ администратора (${candidate})`) {
      return `Аварийный доступ администратора (${nextInfo})`;
    }
  }
  return currentLabel;
}

function parseStoredBoundUserIds(rawJson: unknown, legacySingle: unknown): string[] {
  if (typeof rawJson === "string" && rawJson.trim()) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) {
        const clean = [...new Set(parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0))];
        return clean;
      }
    } catch {
      // Fall back to legacySingle below.
    }
  }
  if (typeof legacySingle === "string" && legacySingle.trim()) {
    return [legacySingle.trim()];
  }
  return [];
}

function buildAllowedSet(ids: readonly string[]): ReadonlySet<string> | null {
  return ids.length > 0 ? new Set(ids) : null;
}

function serializeBoundUserIds(ids: readonly string[]): { json: string | null; single: string | null } {
  if (ids.length === 0) return { json: null, single: null };
  return {
    json: JSON.stringify(ids),
    single: ids.length === 1 ? ids[0]! : null,
  };
}

function parsePayloadBoundUserIds(
  body: Record<string, unknown>,
  validateBoundUser: (userId: string) => { id: string; fio: string } | null,
): { provided: boolean; ids: string[]; fios: string[] } {
  if (body.boundUserIds !== undefined) {
    if (body.boundUserIds === null) return { provided: true, ids: [], fios: [] };
    if (!Array.isArray(body.boundUserIds)) {
      throw new RequestBodyError(400, "boundUserIds должен быть списком ID пользователей.");
    }
    if (body.boundUserIds.length > maxBoundUsersPerDevice) {
      throw new RequestBodyError(400, "Слишком много выбранных пользователей для одного устройства.");
    }
    const ids: string[] = [];
    const fios: string[] = [];
    const seen = new Set<string>();
    for (const rawId of body.boundUserIds) {
      if (typeof rawId !== "string") throw new RequestBodyError(400, "Некорректный ID сотрудника.");
      const trimmed = rawId.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      const target = validateBoundUser(trimmed);
      if (!target) throw new RequestBodyError(404, "Один из выбранных сотрудников не найден.");
      seen.add(target.id);
      ids.push(target.id);
      fios.push(target.fio);
    }
    return { provided: true, ids, fios };
  }

  if (body.boundUserId !== undefined) {
    if (body.boundUserId === null || body.boundUserId === "") {
      return { provided: true, ids: [], fios: [] };
    }
    if (typeof body.boundUserId !== "string") {
      throw new RequestBodyError(400, "Некорректный пользователь привязки.");
    }
    const target = validateBoundUser(body.boundUserId.trim());
    if (!target) throw new RequestBodyError(404, "Выбранный сотрудник не найден.");
    return { provided: true, ids: [target.id], fios: [target.fio] };
  }

  return { provided: false, ids: [], fios: [] };
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function rateKeyForIp(ip: string): string {
  if (isIP(ip) === 6) {
    const groups = expandIpv6Groups(ip);
    if (groups) return `v6:${groups.slice(0, 4).join(":")}`;
  }
  return ip;
}

function extractDeviceCookieTokens(request: IncomingMessage): string[] {
  const header = request.headers.cookie;
  if (typeof header !== "string" || !header) return [];
  const tokens: string[] = [];
  for (const part of header.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex === -1) continue;
    if (part.slice(0, eqIndex).trim() !== deviceCookieName) continue;
    const token = part.slice(eqIndex + 1).trim();
    if (token && /^[A-Za-z0-9_-]{24,128}$/.test(token) && !tokens.includes(token)) {
      tokens.push(token);
      if (tokens.length >= maxDeviceCookiesToInspect) break;
    }
  }
  return tokens;
}

function setDeviceCookie(response: ServerResponse, token: string, maxAgeSeconds: number): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  appendSetCookie(
    response,
    `${deviceCookieName}=${token}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${Math.trunc(maxAgeSeconds)}`,
  );
}

function drainUnreadBody(request: IncomingMessage): void {
  if (!request.complete) {
    request.resume();
  }
}

function sendNoStoreRedirect(response: ServerResponse, location: string, statusCode: 302 | 303 = 302): void {
  const headers: Record<string, string> = {
    Location: location,
    "Accept-CH": "Sec-CH-UA-Model, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
  };
  if (process.env.NODE_ENV === "production") {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  response.writeHead(statusCode, headers);
  response.end();
}

const automatedPreviewUaPattern =
  /(?:TelegramBot|WhatsApp|vkShare|Viber|Discordbot|Slackbot|Twitterbot|facebookexternalhit|Facebot|LinkedInBot|SkypeUriPreview|Pinterestbot|Applebot|Googlebot|YandexBot|bingbot|DuckDuckBot|Mail\.RU_Bot|OKBot|MaxBot|Line\/|kakaotalk-scrap|curl\/|wget\/|python-requests|python-urllib|Go-http-client|okhttp\/|axios\/|libwww-perl|HeadlessChrome|PhantomJS|LinkPreview)/i;

function isAutomatedLinkPreviewOrPrefetch(request: IncomingMessage): boolean {
  for (const headerName of ["purpose", "x-purpose", "sec-purpose", "x-moz"] as const) {
    const raw = request.headers[headerName];
    const value = Array.isArray(raw) ? raw.join(" ") : (raw ?? "");
    if (value && /\b(?:prefetch|preview|prerender)\b/i.test(value)) {
      return true;
    }
  }
  const ua = request.headers["user-agent"];
  if (typeof ua === "string" && automatedPreviewUaPattern.test(ua)) {
    return true;
  }
  return false;
}

function isSameOriginAccessPost(request: IncomingMessage): boolean {
  const rawSecFetchSite = request.headers["sec-fetch-site"];
  const secFetchSite = (Array.isArray(rawSecFetchSite) ? rawSecFetchSite[0] : rawSecFetchSite)?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }
  const host = request.headers.host?.trim().toLowerCase();
  const origin = request.headers.origin;
  if (typeof origin === "string" && origin.trim() !== "") {
    const trimmedOrigin = origin.trim().toLowerCase();
    if (trimmedOrigin === "null") {
      if (secFetchSite !== "same-origin") return false;
    } else {
      try {
        const parsedOrigin = new URL(origin);
        if (!host || parsedOrigin.host.toLowerCase() !== host) return false;
      } catch {
        return false;
      }
    }
  }
  return true;
}

function renderAccessConfirmHtml(
  kind: "request" | "invite" | "master",
  actionPath: string,
  deviceSummary: string,
  nonce: string,
): string {
  const safeAction = escapeHtml(actionPath);
  const safeDevice = escapeHtml(deviceSummary);
  const title = kind === "master"
    ? "Аварийный доступ администратора"
    : kind === "invite"
      ? "Подключение по приглашению"
      : "Подключение нового устройства";
  const description = kind === "master"
    ? "Нажмите кнопку ниже, чтобы добавить это устройство в доверенные по аварийной ссылке администратора."
    : kind === "invite"
      ? "Нажмите кнопку ниже, чтобы подключить это устройство к сайту по одноразовому приглашению."
      : "Нажмите кнопку ниже, чтобы отправить заявку на подключение этого устройства и получить код сверки для администратора.";
  const buttonText = kind === "request" ? "Подключить это устройство" : "Подключить это устройство";
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <title>${escapeHtml(title)}</title>
  <style nonce="${nonce}">
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      display: grid;
      place-items: center;
      padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
      background: #f1f4f8;
      color: #16202a;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    .gate-card {
      width: min(420px, 100%);
      background: #ffffff;
      border: 1px solid #d5dee8;
      border-radius: 14px;
      padding: 24px 22px;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08);
      text-align: center;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 20px;
      line-height: 1.3;
      font-weight: 700;
    }
    p {
      margin: 0 0 16px;
      color: #4b5b6c;
      font-size: 14px;
      line-height: 1.5;
    }
    .gate-meta {
      margin: 0 0 18px;
      padding: 10px 12px;
      border-radius: 10px;
      background: #f7f9fc;
      border: 1px solid #cfd9e5;
      font-size: 13px;
      color: #4b5b6c;
      word-break: break-word;
    }
    .gate-btn {
      width: 100%;
      min-height: 48px;
      border: 1px solid #145343;
      border-radius: 10px;
      background: #165b49;
      color: #ffffff;
      font: inherit;
      font-size: 16px;
      font-weight: 600;
      cursor: pointer;
    }
    .gate-btn:hover { background: #124c3d; }
    .gate-btn:active { background: #0e3e32; }
  </style>
</head>
<body>
  <main class="gate-card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(description)}</p>
    <div class="gate-meta" id="gate-device-meta">${safeDevice}</div>
    <form method="POST" action="${safeAction}">
      <button type="submit" class="gate-btn" id="gate-confirm-btn">${escapeHtml(buttonText)}</button>
    </form>
  </main>
</body>
</html>`;
}

function serveAccessConfirmPage(
  response: ServerResponse,
  kind: "request" | "invite" | "master",
  actionPath: string,
  deviceSummary: string,
): void {
  const nonce = randomBytes(16).toString("base64");
  const html = Buffer.from(renderAccessConfirmHtml(kind, actionPath, deviceSummary, nonce), "utf8");
  const headers: Record<string, string> = {
    "Accept-CH": "Sec-CH-UA-Model, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version",
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": String(html.length),
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
  };
  if (process.env.NODE_ENV === "production") {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  response.writeHead(200, headers);
  response.end(html);
}

function renderPendingApprovalHtml(code: string, deviceSummary: string, nonce: string): string {
  const safeCode = escapeHtml(code);
  const safeDevice = escapeHtml(deviceSummary);
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <title>Ожидание подтверждения</title>
  <style nonce="${nonce}">
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100dvh;
      display: grid;
      place-items: center;
      padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
      background: #f1f4f8;
      color: #16202a;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    .gate-card {
      width: min(420px, 100%);
      background: #ffffff;
      border: 1px solid #d5dee8;
      border-radius: 14px;
      padding: 24px 22px;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08);
      text-align: center;
    }
    .gate-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 5px 12px;
      border-radius: 999px;
      background: #fff8e6;
      border: 1px solid #e7c97a;
      color: #7a4f00;
      font-size: 13px;
      font-weight: 600;
    }
    .gate-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #d97706;
      animation: pulse 1.6s infinite ease-in-out;
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.45; transform: scale(0.85); }
    }
    h1 {
      margin: 14px 0 8px;
      font-size: 20px;
      line-height: 1.3;
      font-weight: 700;
    }
    p {
      margin: 0;
      color: #4b5b6c;
      font-size: 14px;
      line-height: 1.5;
    }
    .gate-code-box {
      margin: 18px 0 14px;
      padding: 14px 16px;
      border-radius: 10px;
      background: #f7f9fc;
      border: 1px solid #cfd9e5;
    }
    .gate-code-label {
      display: block;
      font-size: 12px;
      color: #5c6c7d;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: 4px;
    }
    .gate-code-value {
      font-size: 30px;
      font-weight: 800;
      letter-spacing: 0.08em;
      color: #165b49;
      font-variant-numeric: tabular-nums;
    }
    .gate-meta {
      font-size: 13px;
      color: #637384;
      margin-bottom: 16px;
    }
    .gate-btn {
      width: 100%;
      min-height: 44px;
      border: 1px solid #c1ccda;
      border-radius: 8px;
      background: #ffffff;
      color: #16202a;
      font: inherit;
      font-size: 16px;
      font-weight: 600;
      cursor: pointer;
    }
    .gate-btn:hover { background: #f5f8fb; }
    .gate-btn:active { background: #ebf0f5; }
  </style>
</head>
<body>
  <main class="gate-card">
    <div class="gate-badge"><span class="gate-dot" aria-hidden="true"></span>Ожидает решения администратора</div>
    <h1>Доступ с нового устройства</h1>
    <p>Сообщите администратору код сверки ниже. Сразу после подтверждения страница входа откроется автоматически.</p>
    <div class="gate-code-box">
      <span class="gate-code-label">Код сверки устройства</span>
      <div class="gate-code-value" id="gate-code">${safeCode}</div>
    </div>
    <div class="gate-meta" id="gate-device-meta">${safeDevice}</div>
    <button type="button" class="gate-btn" id="gate-check">Проверить статус</button>
  </main>
  <script nonce="${nonce}">
    (() => {
      const sendHint = async () => {
        try {
          const payload = {
            screenWidth: window.screen?.width || 0,
            screenHeight: window.screen?.height || 0,
            pixelRatio: window.devicePixelRatio || 1,
            maxTouchPoints: navigator.maxTouchPoints || 0,
          };
          if (navigator.userAgentData?.getHighEntropyValues) {
            const hi = await navigator.userAgentData.getHighEntropyValues(["model", "platform", "platformVersion"]);
            if (hi.model) payload.model = hi.model;
            if (hi.platform) payload.platform = hi.platform;
            if (hi.platformVersion) payload.platformVersion = hi.platformVersion;
          }
          const res = await fetch("/api/device-access/client-hint", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          if (res.ok) {
            const data = await res.json();
            const el = document.getElementById("gate-device-meta");
            if (el && typeof data?.deviceInfo === "string" && data.deviceInfo) {
              el.textContent = data.deviceInfo;
            }
          }
        } catch { /* Non-critical */ }
      };
      void sendHint();

      let busy = false;
      const check = async () => {
        if (busy) return;
        busy = true;
        try {
          const res = await fetch("/api/device-access/status", {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
          });
          if (res.status === 404) {
            window.location.replace("/");
            return;
          }
          if (res.ok) {
            const data = await res.json();
            if (data && data.status === "approved") {
              window.location.replace("/");
              return;
            }
          }
        } catch {
          // Ignore transient network errors while polling.
        } finally {
          busy = false;
        }
      };
      document.getElementById("gate-check")?.addEventListener("click", () => { void check(); });
      setInterval(() => {
        if (document.visibilityState === "visible") void check();
      }, 3000);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void check();
      });
    })();
  </script>
</body>
</html>`;
}

function toPublicDeviceView(device: TrustedDeviceRecord, currentDeviceId: string | null): PublicDeviceView {
  const deviceInfo = device.deviceInfo || summarizeUserAgent(device.userAgent);
  return {
    id: device.id,
    status: device.status,
    label: device.label,
    boundUserId: device.boundUserIds.length === 1 ? device.boundUserIds[0]! : null,
    boundUserIds: [...device.boundUserIds],
    verificationCode: device.verificationCode,
    userAgent: device.userAgent,
    deviceInfo,
    createdIp: device.createdIp,
    lastIp: device.lastIp,
    lastUserId: device.lastUserId,
    lastUserFio: device.lastUserFio,
    createdAt: new Date(device.createdAtMs).toISOString(),
    approvedAt: device.approvedAtMs !== null ? new Date(device.approvedAtMs).toISOString() : null,
    approvedByFio: device.approvedByFio,
    lastSeenAt: new Date(device.lastSeenMs).toISOString(),
    isCurrent: device.id === currentDeviceId,
  };
}

export class DeviceAccessGate {
  private readonly database: DatabaseSync;
  private readonly encryptionKey: Buffer | null;
  private readonly now: () => number;
  private readonly recordEvent: (event: DeviceGateEventRecord) => void;

  private enabled = false;
  private requestLinkEnabled = true;
  private requestToken = "";
  private requestTokenHash = "";
  private masterTokenHash: string | null = null;
  private readonly envMasterTokenHash: string | null;

  private readonly devicesByHash = new Map<string, TrustedDeviceRecord>();
  private readonly devicesById = new Map<string, TrustedDeviceRecord>();
  private readonly tokenMissBuckets = new Map<string, RateBucket>();
  private readonly pendingCreateBuckets = new Map<string, RateBucket>();

  private readonly upsertConfigStatement: StatementSync;
  private readonly insertDeviceStatement: StatementSync;
  private readonly updateDeviceSeenStatement: StatementSync;
  private readonly updateDeviceExpiryStatement: StatementSync;
  private readonly updateDeviceUserStatement: StatementSync;
  private readonly updateDeviceInfoStatement: StatementSync;
  private readonly approveDeviceStatement: StatementSync;
  private readonly updateDeviceMetaStatement: StatementSync;
  private readonly deleteDeviceStatement: StatementSync;
  private readonly deleteExpiredDevicesStatement: StatementSync;
  private readonly insertInviteStatement: StatementSync;
  private readonly findActiveInviteByHashStatement: StatementSync;
  private readonly consumeInviteStatement: StatementSync;
  private readonly listActiveInvitesStatement: StatementSync;
  private readonly updateInviteBoundUsersStatement: StatementSync;
  private readonly deleteInviteStatement: StatementSync;
  private readonly deleteExpiredInvitesStatement: StatementSync;

  constructor(options: {
    database: DatabaseSync;
    encryptionKey: Buffer | null;
    now: () => number;
    recordEvent: (event: DeviceGateEventRecord) => void;
  }) {
    this.database = options.database;
    this.encryptionKey = options.encryptionKey;
    this.now = options.now;
    this.recordEvent = options.recordEvent;

    const envMaster = process.env.AGGREGATOR_DEVICE_MASTER_TOKEN?.trim() ?? "";
    this.envMasterTokenHash = /^[A-Za-z0-9_-]{24,128}$/.test(envMaster)
      ? hashDeviceSecret("master", envMaster)
      : null;

    this.database.exec(`
      CREATE TABLE IF NOT EXISTS aggregator_device_gate_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 0,
        request_link_enabled INTEGER NOT NULL DEFAULT 1,
        request_token_cipher TEXT NOT NULL,
        request_token_hash TEXT NOT NULL,
        master_token_hash TEXT,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS aggregator_trusted_devices (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        bound_user_id TEXT,
        bound_user_ids TEXT,
        verification_code TEXT,
        user_agent TEXT,
        device_info TEXT,
        created_ip TEXT,
        last_ip TEXT,
        last_user_id TEXT,
        last_user_fio TEXT,
        created_at_ms INTEGER NOT NULL,
        approved_at_ms INTEGER,
        approved_by_fio TEXT,
        last_seen_ms INTEGER NOT NULL,
        cookie_renewed_at_ms INTEGER,
        expires_at_ms INTEGER NOT NULL
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_aggregator_trusted_devices_status
        ON aggregator_trusted_devices (status, created_at_ms DESC);

      CREATE INDEX IF NOT EXISTS idx_aggregator_trusted_devices_bound_user
        ON aggregator_trusted_devices (bound_user_id);

      CREATE TABLE IF NOT EXISTS aggregator_device_invites (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL DEFAULT '',
        bound_user_id TEXT,
        bound_user_ids TEXT,
        created_by_fio TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        used_at_ms INTEGER,
        used_device_id TEXT
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_aggregator_device_invites_active
        ON aggregator_device_invites (used_at_ms, expires_at_ms DESC);
    `);

    const deviceCols = new Set(
      this.database.prepare("PRAGMA table_info(aggregator_trusted_devices)").all().map((c) => String(c.name)),
    );
    if (!deviceCols.has("bound_user_ids")) {
      this.database.exec("ALTER TABLE aggregator_trusted_devices ADD COLUMN bound_user_ids TEXT");
      this.database.exec(
        "UPDATE aggregator_trusted_devices SET bound_user_ids = json_array(bound_user_id) WHERE bound_user_id IS NOT NULL AND bound_user_ids IS NULL",
      );
    }
    if (!deviceCols.has("device_info")) {
      this.database.exec("ALTER TABLE aggregator_trusted_devices ADD COLUMN device_info TEXT");
    }
    if (!deviceCols.has("cookie_renewed_at_ms")) {
      this.database.exec("ALTER TABLE aggregator_trusted_devices ADD COLUMN cookie_renewed_at_ms INTEGER");
    }

    const inviteCols = new Set(
      this.database.prepare("PRAGMA table_info(aggregator_device_invites)").all().map((c) => String(c.name)),
    );
    if (!inviteCols.has("bound_user_ids")) {
      this.database.exec("ALTER TABLE aggregator_device_invites ADD COLUMN bound_user_ids TEXT");
      this.database.exec(
        "UPDATE aggregator_device_invites SET bound_user_ids = json_array(bound_user_id) WHERE bound_user_id IS NOT NULL AND bound_user_ids IS NULL",
      );
    }

    this.upsertConfigStatement = this.database.prepare(`
      INSERT INTO aggregator_device_gate_config (
        id, enabled, request_link_enabled, request_token_cipher, request_token_hash, master_token_hash, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        enabled = excluded.enabled,
        request_link_enabled = excluded.request_link_enabled,
        request_token_cipher = excluded.request_token_cipher,
        request_token_hash = excluded.request_token_hash,
        master_token_hash = excluded.master_token_hash,
        updated_at = excluded.updated_at
    `);
    this.insertDeviceStatement = this.database.prepare(`
      INSERT INTO aggregator_trusted_devices (
        id, token_hash, status, label, bound_user_id, bound_user_ids, verification_code, user_agent, device_info,
        created_ip, last_ip, last_user_id, last_user_fio, created_at_ms, approved_at_ms, approved_by_fio, last_seen_ms, cookie_renewed_at_ms, expires_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.updateDeviceSeenStatement = this.database.prepare(
      "UPDATE aggregator_trusted_devices SET last_seen_ms = ?, last_ip = ? WHERE id = ?",
    );
    this.updateDeviceExpiryStatement = this.database.prepare(
      "UPDATE aggregator_trusted_devices SET expires_at_ms = ?, cookie_renewed_at_ms = ?, last_seen_ms = ?, last_ip = ? WHERE id = ?",
    );
    this.updateDeviceUserStatement = this.database.prepare(
      "UPDATE aggregator_trusted_devices SET last_user_id = ?, last_user_fio = ?, last_seen_ms = ?, last_ip = ? WHERE id = ?",
    );
    this.updateDeviceInfoStatement = this.database.prepare(
      "UPDATE aggregator_trusted_devices SET device_info = ?, label = ?, user_agent = COALESCE(?, user_agent) WHERE id = ?",
    );
    this.approveDeviceStatement = this.database.prepare(`
      UPDATE aggregator_trusted_devices
      SET status = 'approved',
          label = ?,
          bound_user_id = ?,
          bound_user_ids = ?,
          verification_code = NULL,
          approved_at_ms = ?,
          approved_by_fio = ?,
          cookie_renewed_at_ms = ?,
          expires_at_ms = ?
      WHERE id = ?
    `);
    this.updateDeviceMetaStatement = this.database.prepare(
      "UPDATE aggregator_trusted_devices SET label = ?, bound_user_id = ?, bound_user_ids = ? WHERE id = ?",
    );
    this.deleteDeviceStatement = this.database.prepare("DELETE FROM aggregator_trusted_devices WHERE id = ?");
    this.deleteExpiredDevicesStatement = this.database.prepare("DELETE FROM aggregator_trusted_devices WHERE expires_at_ms <= ?");
    this.insertInviteStatement = this.database.prepare(`
      INSERT INTO aggregator_device_invites (
        id, token_hash, label, bound_user_id, bound_user_ids, created_by_fio, created_at_ms, expires_at_ms, used_at_ms, used_device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
    `);
    this.findActiveInviteByHashStatement = this.database.prepare(`
      SELECT id, label, bound_user_id, bound_user_ids, created_by_fio, created_at_ms, expires_at_ms
      FROM aggregator_device_invites
      WHERE token_hash = ? AND used_at_ms IS NULL AND expires_at_ms > ?
    `);
    this.consumeInviteStatement = this.database.prepare(`
      UPDATE aggregator_device_invites
      SET used_at_ms = ?, used_device_id = ?
      WHERE id = ? AND used_at_ms IS NULL AND expires_at_ms > ?
    `);
    this.listActiveInvitesStatement = this.database.prepare(`
      SELECT id, label, bound_user_id, bound_user_ids, created_by_fio, created_at_ms, expires_at_ms
      FROM aggregator_device_invites
      WHERE used_at_ms IS NULL AND expires_at_ms > ?
      ORDER BY created_at_ms DESC
    `);
    this.updateInviteBoundUsersStatement = this.database.prepare(
      "UPDATE aggregator_device_invites SET bound_user_id = ?, bound_user_ids = ? WHERE id = ?",
    );
    this.deleteInviteStatement = this.database.prepare(
      "DELETE FROM aggregator_device_invites WHERE id = ? AND used_at_ms IS NULL",
    );
    this.deleteExpiredInvitesStatement = this.database.prepare(
      "DELETE FROM aggregator_device_invites WHERE used_at_ms IS NULL AND expires_at_ms <= ?",
    );

    this.loadInitialState();
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  isUserAllowedOnDevice(device: TrustedDeviceRecord | null, userId: string): boolean {
    if (!device) return false;
    return device.allowedUserSet === null || device.allowedUserSet.has(userId);
  }

  private loadInitialState(): void {
    const now = this.now();
    this.deleteExpiredDevicesStatement.run(now);
    this.deleteExpiredInvitesStatement.run(now);

    const configRow = this.database
      .prepare(
        "SELECT enabled, request_link_enabled, request_token_cipher, request_token_hash, master_token_hash FROM aggregator_device_gate_config WHERE id = 1",
      )
      .get() as Record<string, unknown> | undefined;

    const envDefaultEnabled = process.env.AGGREGATOR_STEALTH_GATE_DEFAULT === "1";

    if (!configRow) {
      const freshToken = generateUrlToken();
      this.enabled = envDefaultEnabled;
      this.requestLinkEnabled = true;
      this.requestToken = freshToken;
      this.requestTokenHash = hashDeviceSecret("request", freshToken);
      this.masterTokenHash = null;
      this.persistConfig(now);
    } else {
      this.enabled = configRow.enabled === 1;
      this.requestLinkEnabled = configRow.request_link_enabled !== 0;
      this.masterTokenHash = typeof configRow.master_token_hash === "string" && configRow.master_token_hash.length === 64
        ? configRow.master_token_hash
        : null;
      const decrypted = decryptRequestToken(
        typeof configRow.request_token_cipher === "string" ? configRow.request_token_cipher : null,
        this.encryptionKey,
      );
      if (decrypted && typeof configRow.request_token_hash === "string" && configRow.request_token_hash === hashDeviceSecret("request", decrypted)) {
        this.requestToken = decrypted;
        this.requestTokenHash = configRow.request_token_hash;
      } else {
        const freshToken = generateUrlToken();
        this.requestToken = freshToken;
        this.requestTokenHash = hashDeviceSecret("request", freshToken);
        this.persistConfig(now);
      }
    }

    const rows = this.database
      .prepare(`
        SELECT id, token_hash, status, label, bound_user_id, bound_user_ids, verification_code, user_agent, device_info,
               created_ip, last_ip, last_user_id, last_user_fio, created_at_ms, approved_at_ms, approved_by_fio,
               last_seen_ms, cookie_renewed_at_ms, expires_at_ms
        FROM aggregator_trusted_devices
        WHERE expires_at_ms > ?
      `)
      .all(now) as Record<string, unknown>[];

    for (const row of rows) {
      if (typeof row.id !== "string" || typeof row.token_hash !== "string") continue;
      const status: DeviceStatus = row.status === "approved" ? "approved" : "pending";
      const lastSeenMs = Number(row.last_seen_ms);
      const boundUserIds = parseStoredBoundUserIds(row.bound_user_ids, row.bound_user_id);
      const ua = typeof row.user_agent === "string" ? row.user_agent : null;
      const storedInfo = typeof row.device_info === "string" && row.device_info ? row.device_info : null;
      const record: TrustedDeviceRecord = {
        id: row.id,
        tokenHash: row.token_hash,
        status,
        label: typeof row.label === "string" ? row.label : "",
        boundUserIds,
        allowedUserSet: buildAllowedSet(boundUserIds),
        verificationCode: typeof row.verification_code === "string" ? row.verification_code : null,
        userAgent: ua,
        deviceInfo: storedInfo ?? (ua ? summarizeUserAgent(ua) : null),
        createdIp: typeof row.created_ip === "string" ? row.created_ip : null,
        lastIp: typeof row.last_ip === "string" ? row.last_ip : null,
        lastUserId: typeof row.last_user_id === "string" ? row.last_user_id : null,
        lastUserFio: typeof row.last_user_fio === "string" ? row.last_user_fio : null,
        createdAtMs: Number(row.created_at_ms),
        approvedAtMs: typeof row.approved_at_ms === "number" ? row.approved_at_ms : null,
        approvedByFio: typeof row.approved_by_fio === "string" ? row.approved_by_fio : null,
        lastSeenMs,
        lastPersistedSeenMs: lastSeenMs,
        cookieRenewedAtMs: typeof row.cookie_renewed_at_ms === "number" ? row.cookie_renewed_at_ms : null,
        expiresAtMs: Number(row.expires_at_ms),
      };
      this.devicesByHash.set(record.tokenHash, record);
      this.devicesById.set(record.id, record);
    }
  }

  private persistConfig(now: number): void {
    this.upsertConfigStatement.run(
      this.enabled ? 1 : 0,
      this.requestLinkEnabled ? 1 : 0,
      encryptRequestToken(this.requestToken, this.encryptionKey),
      this.requestTokenHash,
      this.masterTokenHash,
      new Date(now).toISOString(),
    );
  }

  private consumeRateBucket(map: Map<string, RateBucket>, ip: string, limit: number, now: number): boolean {
    const key = rateKeyForIp(ip);
    if (map.size >= maxRateLimitBuckets) {
      for (const [k, bucket] of map) {
        if (bucket.resetAt <= now) map.delete(k);
      }
      if (map.size >= maxRateLimitBuckets) {
        const oldest = map.keys().next().value;
        if (oldest) map.delete(oldest);
      }
    }
    const existing = map.get(key);
    if (!existing || existing.resetAt <= now) {
      map.set(key, { count: 1, resetAt: now + rateLimitWindowMs });
      return true;
    }
    if (existing.count >= limit) {
      return false;
    }
    existing.count += 1;
    return true;
  }

  private isRateLimited(map: Map<string, RateBucket>, ip: string, limit: number, now: number): boolean {
    const existing = map.get(rateKeyForIp(ip));
    return Boolean(existing && existing.resetAt > now && existing.count >= limit);
  }

  private resolveCookieDevice(
    request: IncomingMessage,
    now: number,
  ): { device: TrustedDeviceRecord; rawToken: string } | null {
    const tokens = extractDeviceCookieTokens(request);
    if (tokens.length === 0) return null;
    for (const rawToken of tokens) {
      const tokenHash = hashDeviceSecret("cookie", rawToken);
      const device = this.devicesByHash.get(tokenHash);
      if (!device) continue;
      if (device.expiresAtMs <= now) {
        this.devicesByHash.delete(device.tokenHash);
        this.devicesById.delete(device.id);
        this.deleteDeviceStatement.run(device.id);
        continue;
      }
      return { device, rawToken };
    }
    return null;
  }

  private maybeRefreshDeviceHintsFromHeaders(device: TrustedDeviceRecord, request: IncomingMessage): void {
    const hints = extractHeaderClientHints(request);
    if (!hints.model && !hints.platformVersion) return;
    const nextInfo = formatDeviceHardwareSummary({
      ...hints,
      userAgent: hints.userAgent ?? device.userAgent,
    });
    if (!nextInfo || nextInfo === device.deviceInfo) return;
    const nextLabel = maybeUpgradeAutoLabel(device.label, device.deviceInfo, nextInfo, hints.userAgent ?? device.userAgent);
    device.deviceInfo = nextInfo;
    device.label = nextLabel;
    if (hints.userAgent) device.userAgent = hints.userAgent;
    this.updateDeviceInfoStatement.run(nextInfo, nextLabel, hints.userAgent, device.id);
  }

  private ensureApprovedDeviceCookie(
    device: TrustedDeviceRecord,
    rawToken: string,
    response: ServerResponse | undefined,
    now: number,
  ): boolean {
    if (!response || response.headersSent) return false;
    const needsRefresh =
      device.cookieRenewedAtMs === null
      || (device.approvedAtMs !== null && device.cookieRenewedAtMs < device.approvedAtMs)
      || device.expiresAtMs <= now + approvedDeviceLifetimeMs - deviceRenewIntervalMs;
    if (!needsRefresh) return false;
    device.expiresAtMs = now + approvedDeviceLifetimeMs;
    device.cookieRenewedAtMs = now;
    device.lastSeenMs = now;
    device.lastPersistedSeenMs = now;
    this.updateDeviceExpiryStatement.run(device.expiresAtMs, now, now, device.lastIp, device.id);
    setDeviceCookie(response, rawToken, approvedDeviceLifetimeMs / 1000);
    return true;
  }

  getApprovedDevice(request: IncomingMessage, response?: ServerResponse): TrustedDeviceRecord | null {
    const now = this.now();
    const resolved = this.resolveCookieDevice(request, now);
    if (!resolved || resolved.device.status !== "approved") return null;
    const { device, rawToken } = resolved;
    this.maybeRefreshDeviceHintsFromHeaders(device, request);
    const ip = extractRequestClientIp(request);
    const ipChanged = Boolean(ip && ip !== device.lastIp);
    device.lastSeenMs = now;
    if (ip) device.lastIp = ip;
    if (!this.ensureApprovedDeviceCookie(device, rawToken, response, now)
      && (ipChanged || now - device.lastPersistedSeenMs >= deviceSeenPersistIntervalMs)) {
      device.lastPersistedSeenMs = now;
      this.updateDeviceSeenStatement.run(now, device.lastIp, device.id);
    }
    return device;
  }

  recordAuthenticatedUser(
    device: TrustedDeviceRecord | null,
    userId: string,
    fio: string,
    ip: string,
    now: number,
  ): void {
    if (!device) return;
    if (device.lastUserId === userId && device.lastUserFio === fio) return;
    device.lastUserId = userId;
    device.lastUserFio = fio;
    device.lastSeenMs = now;
    device.lastPersistedSeenMs = now;
    if (ip) device.lastIp = ip;
    this.updateDeviceUserStatement.run(userId, fio, now, device.lastIp, device.id);
  }

  private registerOrUpgradeApprovedDevice(params: {
    request: IncomingMessage;
    response: ServerResponse;
    label: string;
    boundUserIds: string[];
    approvedByFio: string;
    now: number;
  }): TrustedDeviceRecord {
    const { request, response, label, boundUserIds, approvedByFio, now } = params;
    const ip = extractRequestClientIp(request);
    const headerHints = extractHeaderClientHints(request);
    const ua = headerHints.userAgent;
    const detectedInfo = formatDeviceHardwareSummary(headerHints);
    const serialized = serializeBoundUserIds(boundUserIds);
    const existing = this.resolveCookieDevice(request, now);
    if (existing) {
      const { device, rawToken } = existing;
      device.status = "approved";
      device.deviceInfo = device.deviceInfo && device.deviceInfo.length > detectedInfo.length ? device.deviceInfo : detectedInfo;
      device.label = label || device.label || device.deviceInfo;
      device.boundUserIds = [...boundUserIds];
      device.allowedUserSet = buildAllowedSet(boundUserIds);
      device.verificationCode = null;
      device.approvedAtMs = now;
      device.approvedByFio = approvedByFio;
      device.lastSeenMs = now;
      device.lastPersistedSeenMs = now;
      device.cookieRenewedAtMs = now;
      device.lastIp = ip;
      if (ua) device.userAgent = ua;
      device.expiresAtMs = now + approvedDeviceLifetimeMs;
      this.approveDeviceStatement.run(
        device.label,
        serialized.single,
        serialized.json,
        now,
        approvedByFio,
        now,
        device.expiresAtMs,
        device.id,
      );
      this.updateDeviceInfoStatement.run(device.deviceInfo, device.label, ua, device.id);
      this.updateDeviceSeenStatement.run(now, ip, device.id);
      setDeviceCookie(response, rawToken, approvedDeviceLifetimeMs / 1000);
      return device;
    }

    const id = randomBytes(16).toString("hex");
    const rawToken = generateUrlToken();
    const tokenHash = hashDeviceSecret("cookie", rawToken);
    const finalLabel = label || detectedInfo;
    const expiresAtMs = now + approvedDeviceLifetimeMs;
    const device: TrustedDeviceRecord = {
      id,
      tokenHash,
      status: "approved",
      label: finalLabel,
      boundUserIds: [...boundUserIds],
      allowedUserSet: buildAllowedSet(boundUserIds),
      verificationCode: null,
      userAgent: ua,
      deviceInfo: detectedInfo,
      createdIp: ip,
      lastIp: ip,
      lastUserId: null,
      lastUserFio: null,
      createdAtMs: now,
      approvedAtMs: now,
      approvedByFio,
      lastSeenMs: now,
      lastPersistedSeenMs: now,
      cookieRenewedAtMs: now,
      expiresAtMs,
    };
    this.insertDeviceStatement.run(
      device.id,
      device.tokenHash,
      device.status,
      device.label,
      serialized.single,
      serialized.json,
      null,
      device.userAgent,
      device.deviceInfo,
      device.createdIp,
      device.lastIp,
      null,
      null,
      device.createdAtMs,
      device.approvedAtMs,
      device.approvedByFio,
      device.lastSeenMs,
      device.cookieRenewedAtMs,
      device.expiresAtMs,
    );
    this.devicesByHash.set(device.tokenHash, device);
    this.devicesById.set(device.id, device);
    setDeviceCookie(response, rawToken, approvedDeviceLifetimeMs / 1000);
    return device;
  }

  private prunePendingDevices(now: number): void {
    let pendingCount = 0;
    let oldestPending: TrustedDeviceRecord | null = null;
    for (const device of this.devicesById.values()) {
      if (device.expiresAtMs <= now) {
        this.devicesById.delete(device.id);
        this.devicesByHash.delete(device.tokenHash);
        this.deleteDeviceStatement.run(device.id);
        continue;
      }
      if (device.status === "pending") {
        pendingCount += 1;
        if (!oldestPending || device.createdAtMs < oldestPending.createdAtMs) {
          oldestPending = device;
        }
      }
    }
    if (pendingCount >= maxPendingDevicesGlobal && oldestPending) {
      this.devicesById.delete(oldestPending.id);
      this.devicesByHash.delete(oldestPending.tokenHash);
      this.deleteDeviceStatement.run(oldestPending.id);
    }
  }

  async serveClientHintEndpoint(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
    if (url.pathname !== "/api/device-access/client-hint") return false;
    if ((request.method ?? "GET").toUpperCase() !== "POST") {
      drainUnreadBody(request);
      serveStealthNotFound(response);
      return true;
    }
    const now = this.now();
    const resolved = this.resolveCookieDevice(request, now);
    if (!resolved) {
      drainUnreadBody(request);
      serveStealthNotFound(response);
      return true;
    }
    try {
      const payload = await readJsonBody(request, 2048);
      const body = payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {};
      const headerHints = extractHeaderClientHints(request);
      const screenWidth = typeof body.screenWidth === "number" && Number.isFinite(body.screenWidth) && body.screenWidth > 0 && body.screenWidth <= 10_000
        ? body.screenWidth
        : null;
      const screenHeight = typeof body.screenHeight === "number" && Number.isFinite(body.screenHeight) && body.screenHeight > 0 && body.screenHeight <= 10_000
        ? body.screenHeight
        : null;
      const pixelRatio = typeof body.pixelRatio === "number" && Number.isFinite(body.pixelRatio) && body.pixelRatio > 0 && body.pixelRatio <= 10
        ? body.pixelRatio
        : null;
      const maxTouchPoints = typeof body.maxTouchPoints === "number" && Number.isFinite(body.maxTouchPoints) && body.maxTouchPoints >= 0 && body.maxTouchPoints <= 32
        ? Math.trunc(body.maxTouchPoints)
        : null;

      const { device } = resolved;
      const ua = headerHints.userAgent ?? device.userAgent;
      const nextInfo = formatDeviceHardwareSummary({
        userAgent: ua,
        model: cleanHintString(body.model) ?? headerHints.model,
        platform: cleanHintString(body.platform, 48) ?? headerHints.platform,
        platformVersion: cleanHintString(body.platformVersion, 32) ?? headerHints.platformVersion,
        screenWidth,
        screenHeight,
        pixelRatio,
        maxTouchPoints,
      });
      if (nextInfo && nextInfo !== device.deviceInfo) {
        const nextLabel = maybeUpgradeAutoLabel(device.label, device.deviceInfo, nextInfo, ua);
        device.deviceInfo = nextInfo;
        device.label = nextLabel;
        if (ua) device.userAgent = ua;
        this.updateDeviceInfoStatement.run(nextInfo, nextLabel, ua, device.id);
      }
      response.setHeader("Cache-Control", "no-store");
      serveJson(response, 200, { ok: true, deviceInfo: device.deviceInfo ?? nextInfo });
    } catch {
      serveJson(response, 400, { message: "Invalid device hint" });
    }
    return true;
  }

  servePublicEndpoint(request: IncomingMessage, response: ServerResponse, url: URL): boolean {
    const method = (request.method ?? "GET").toUpperCase();
    const isGetOrHead = method === "GET" || method === "HEAD";
    const headOnly = method === "HEAD";

    if (url.pathname === "/api/device-access/status") {
      if (method !== "GET") {
        drainUnreadBody(request);
        serveStealthNotFound(response);
        return true;
      }
      const now = this.now();
      const resolved = this.resolveCookieDevice(request, now);
      if (!resolved) {
        serveStealthNotFound(response);
        return true;
      }
      this.maybeRefreshDeviceHintsFromHeaders(resolved.device, request);
      response.setHeader("Cache-Control", "no-store");
      if (resolved.device.status === "approved") {
        this.ensureApprovedDeviceCookie(resolved.device, resolved.rawToken, response, now);
        serveJson(response, 200, { status: "approved", deviceInfo: resolved.device.deviceInfo });
      } else {
        serveJson(response, 200, {
          status: "pending",
          verificationCode: resolved.device.verificationCode,
          deviceInfo: resolved.device.deviceInfo,
        });
      }
      return true;
    }

    if (url.pathname === "/access/pending") {
      if (!isGetOrHead) {
        drainUnreadBody(request);
        serveStealthNotFound(response);
        return true;
      }
      const now = this.now();
      const resolved = this.resolveCookieDevice(request, now);
      if (!resolved) {
        serveStealthNotFound(response, headOnly);
        return true;
      }
      this.maybeRefreshDeviceHintsFromHeaders(resolved.device, request);
      if (resolved.device.status === "approved") {
        this.ensureApprovedDeviceCookie(resolved.device, resolved.rawToken, response, now);
        sendNoStoreRedirect(response, "/");
        return true;
      }
      const nonce = randomBytes(16).toString("base64");
      const html = Buffer.from(
        renderPendingApprovalHtml(
          resolved.device.verificationCode ?? "00-00",
          resolved.device.deviceInfo ?? summarizeUserAgent(resolved.device.userAgent),
          nonce,
        ),
        "utf8",
      );
      const headers: Record<string, string> = {
        "Accept-CH": "Sec-CH-UA-Model, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version",
        "Cache-Control": "no-store",
        "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": String(html.length),
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
      };
      if (process.env.NODE_ENV === "production") {
        headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
      }
      response.writeHead(200, headers);
      response.end(headOnly ? undefined : html);
      return true;
    }

    if (!url.pathname.startsWith("/access/")) {
      return false;
    }

    const isConfirmPost = method === "POST";
    if (method !== "GET" && !isConfirmPost) {
      drainUnreadBody(request);
      serveStealthNotFound(response, headOnly);
      return true;
    }

    if (isConfirmPost) {
      drainUnreadBody(request);
      if (!isSameOriginAccessPost(request)) {
        serveStealthNotFound(response);
        return true;
      }
    } else if (isAutomatedLinkPreviewOrPrefetch(request)) {
      serveStealthNotFound(response);
      return true;
    }

    const candidateToken = url.pathname.slice("/access/".length);
    if (!/^[A-Za-z0-9_-]{24,128}$/.test(candidateToken)) {
      serveStealthNotFound(response);
      return true;
    }

    const now = this.now();
    const ip = extractRequestClientIp(request);
    const headerHints = extractHeaderClientHints(request);
    const ua = headerHints.userAgent;
    const detectedInfo = formatDeviceHardwareSummary(headerHints);

    if (this.isRateLimited(this.tokenMissBuckets, ip, maxTokenMissesPerIp, now)) {
      serveStealthNotFound(response);
      return true;
    }

    // 1. Emergency Admin Master Token (env or DB)
    const matchesEnvMaster = constantTimeHashMatch("master", candidateToken, this.envMasterTokenHash);
    const matchesDbMaster = constantTimeHashMatch("master", candidateToken, this.masterTokenHash);
    if (matchesEnvMaster || matchesDbMaster) {
      if (!isConfirmPost) {
        serveAccessConfirmPage(response, "master", `/access/${candidateToken}`, detectedInfo);
        return true;
      }
      const device = this.registerOrUpgradeApprovedDevice({
        request,
        response,
        label: `Аварийный доступ администратора (${detectedInfo})`,
        boundUserIds: [],
        approvedByFio: "Мастер-ключ администратора",
        now,
      });
      this.recordEvent({
        userId: null,
        fio: "Администратор",
        eventType: "device_master_enrolled",
        success: true,
        ip,
        userAgent: ua,
        details: `Активировано устройство по аварийной мастер-ссылке (${device.label})`,
        now,
      });
      sendNoStoreRedirect(response, "/", 303);
      return true;
    }

    // 2. One-Time Invite Link Token
    const inviteHash = hashDeviceSecret("invite", candidateToken);
    const inviteRow = this.findActiveInviteByHashStatement.get(inviteHash, now) as Record<string, unknown> | undefined;
    if (inviteRow && typeof inviteRow.id === "string") {
      if (!isConfirmPost) {
        serveAccessConfirmPage(response, "invite", `/access/${candidateToken}`, detectedInfo);
        return true;
      }
      const inviteLabel = typeof inviteRow.label === "string" ? inviteRow.label : "";
      const boundUserIds = parseStoredBoundUserIds(inviteRow.bound_user_ids, inviteRow.bound_user_id);
      const createdByFio = typeof inviteRow.created_by_fio === "string" ? inviteRow.created_by_fio : "Администратор";
      const provisionalId = randomBytes(16).toString("hex");
      const consumed = Number(this.consumeInviteStatement.run(now, provisionalId, inviteRow.id, now).changes ?? 0);
      if (consumed === 1) {
        const device = this.registerOrUpgradeApprovedDevice({
          request,
          response,
          label: inviteLabel || detectedInfo,
          boundUserIds,
          approvedByFio: createdByFio,
          now,
        });
        this.recordEvent({
          userId: boundUserIds.length === 1 ? boundUserIds[0]! : null,
          fio: createdByFio,
          eventType: "device_invite_used",
          success: true,
          ip,
          userAgent: ua,
          details: `Устройство подключено по одноразовой ссылке: ${device.label}`,
          now,
        });
        sendNoStoreRedirect(response, "/", 303);
        return true;
      }
    }

    // 3. Shared Employee Request Link Token (creates a pending approval request only on explicit POST confirmation)
    if (this.requestLinkEnabled && constantTimeHashMatch("request", candidateToken, this.requestTokenHash)) {
      const existing = this.resolveCookieDevice(request, now);
      if (existing) {
        this.maybeRefreshDeviceHintsFromHeaders(existing.device, request);
        if (existing.device.status === "approved") {
          this.ensureApprovedDeviceCookie(existing.device, existing.rawToken, response, now);
          sendNoStoreRedirect(response, "/", isConfirmPost ? 303 : 302);
          return true;
        }
        existing.device.lastSeenMs = now;
        existing.device.lastIp = ip;
        sendNoStoreRedirect(response, "/access/pending", isConfirmPost ? 303 : 302);
        return true;
      }

      if (!isConfirmPost) {
        serveAccessConfirmPage(response, "request", `/access/${candidateToken}`, detectedInfo);
        return true;
      }

      if (!this.consumeRateBucket(this.pendingCreateBuckets, ip, maxPendingRequestsPerIp, now)) {
        serveStealthNotFound(response);
        return true;
      }

      this.prunePendingDevices(now);
      const id = randomBytes(16).toString("hex");
      const rawCookieToken = generateUrlToken();
      const tokenHash = hashDeviceSecret("cookie", rawCookieToken);
      const verificationCode = generateVerificationCode();
      const expiresAtMs = now + pendingDeviceLifetimeMs;
      const pending: TrustedDeviceRecord = {
        id,
        tokenHash,
        status: "pending",
        label: detectedInfo,
        boundUserIds: [],
        allowedUserSet: null,
        verificationCode,
        userAgent: ua,
        deviceInfo: detectedInfo,
        createdIp: ip,
        lastIp: ip,
        lastUserId: null,
        lastUserFio: null,
        createdAtMs: now,
        approvedAtMs: null,
        approvedByFio: null,
        lastSeenMs: now,
        lastPersistedSeenMs: now,
        cookieRenewedAtMs: null,
        expiresAtMs,
      };
      this.insertDeviceStatement.run(
        pending.id,
        pending.tokenHash,
        pending.status,
        pending.label,
        null,
        null,
        pending.verificationCode,
        pending.userAgent,
        pending.deviceInfo,
        pending.createdIp,
        pending.lastIp,
        null,
        null,
        pending.createdAtMs,
        null,
        null,
        pending.lastSeenMs,
        null,
        pending.expiresAtMs,
      );
      this.devicesByHash.set(pending.tokenHash, pending);
      this.devicesById.set(pending.id, pending);
      // Keep the browser cookie long-lived; server-side expiresAtMs strictly enforces the 24h pending TTL.
      // Once approved by an admin, the cookie will not prematurely expire in the browser before renewal.
      setDeviceCookie(response, rawCookieToken, approvedDeviceLifetimeMs / 1000);
      this.recordEvent({
        userId: null,
        fio: "Новое устройство",
        eventType: "device_pending_requested",
        success: true,
        ip,
        userAgent: ua,
        details: `Запрос доступа нового устройства (${detectedInfo}, код сверки ${verificationCode})`,
        now,
      });
      sendNoStoreRedirect(response, "/access/pending", 303);
      return true;
    }

    this.consumeRateBucket(this.tokenMissBuckets, ip, maxTokenMissesPerIp, now);
    serveStealthNotFound(response);
    return true;
  }

  enforceRequest(request: IncomingMessage, response: ServerResponse, url: URL): boolean {
    if (!this.enabled) {
      this.getApprovedDevice(request, response);
      return true;
    }
    const approved = this.getApprovedDevice(request, response);
    if (approved) return true;

    const method = (request.method ?? "GET").toUpperCase();
    if ((method === "GET" || method === "HEAD") && (url.pathname === "/" || url.pathname === "/index.html")) {
      const pending = this.resolveCookieDevice(request, this.now());
      if (pending && pending.device.status === "pending") {
        sendNoStoreRedirect(response, "/access/pending");
        return false;
      }
    }

    drainUnreadBody(request);
    serveStealthNotFound(response, method === "HEAD");
    return false;
  }

  getAdminSnapshot(request: IncomingMessage, overrideCurrentDeviceId?: string | null): {
    config: DeviceGateConfigView;
    currentDeviceId: string | null;
    pendingDevices: PublicDeviceView[];
    approvedDevices: PublicDeviceView[];
    activeInvites: DeviceInviteView[];
  } {
    const now = this.now();
    this.prunePendingDevices(now);
    this.deleteExpiredInvitesStatement.run(now);
    const current = this.resolveCookieDevice(request, now);
    const currentDeviceId = overrideCurrentDeviceId !== undefined
      ? overrideCurrentDeviceId
      : (current?.device.status === "approved" ? current.device.id : null);

    const pendingDevices: PublicDeviceView[] = [];
    const approvedDevices: PublicDeviceView[] = [];
    for (const device of this.devicesById.values()) {
      const view = toPublicDeviceView(device, currentDeviceId);
      if (device.status === "pending") pendingDevices.push(view);
      else approvedDevices.push(view);
    }
    pendingDevices.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    approvedDevices.sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      return Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
    });

    const inviteRows = this.listActiveInvitesStatement.all(now) as Record<string, unknown>[];
    const activeInvites: DeviceInviteView[] = inviteRows.map((row) => {
      const boundUserIds = parseStoredBoundUserIds(row.bound_user_ids, row.bound_user_id);
      return {
        id: String(row.id),
        label: typeof row.label === "string" ? row.label : "",
        boundUserId: boundUserIds.length === 1 ? boundUserIds[0]! : null,
        boundUserIds,
        createdByFio: typeof row.created_by_fio === "string" ? row.created_by_fio : "Администратор",
        createdAt: new Date(Number(row.created_at_ms)).toISOString(),
        expiresAt: new Date(Number(row.expires_at_ms)).toISOString(),
      };
    });

    return {
      config: {
        enabled: this.enabled,
        requestLinkEnabled: this.requestLinkEnabled,
        requestToken: this.requestToken,
        hasMasterToken: Boolean(this.masterTokenHash || this.envMasterTokenHash),
        hasEnvMasterToken: Boolean(this.envMasterTokenHash),
      },
      currentDeviceId,
      pendingDevices,
      approvedDevices,
      activeInvites,
    };
  }

  updateConfig(params: {
    payload: unknown;
    adminId: string;
    adminFio: string;
    request: IncomingMessage;
    response: ServerResponse;
  }): ReturnType<DeviceAccessGate["getAdminSnapshot"]> {
    const { payload, adminId, adminFio, request, response } = params;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new RequestBodyError(400, "Некорректные параметры настроек доступа.");
    }
    const body = payload as Record<string, unknown>;
    if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
      throw new RequestBodyError(400, "enabled должен быть boolean.");
    }
    if (body.requestLinkEnabled !== undefined && typeof body.requestLinkEnabled !== "boolean") {
      throw new RequestBodyError(400, "requestLinkEnabled должен быть boolean.");
    }

    const now = this.now();
    const prevEnabled = this.enabled;
    if (body.enabled !== undefined) this.enabled = body.enabled;
    if (body.requestLinkEnabled !== undefined) this.requestLinkEnabled = body.requestLinkEnabled;

    // Anti-lockout: automatically register or keep the admin's own current browser approved!
    let autoEnrolledId: string | undefined;
    if (this.enabled) {
      const current = this.resolveCookieDevice(request, now);
      if (!current || current.device.status !== "approved") {
        const detected = formatDeviceHardwareSummary(extractHeaderClientHints(request));
        const enrolled = this.registerOrUpgradeApprovedDevice({
          request,
          response,
          label: `Устройство администратора (${detected})`,
          boundUserIds: [],
          approvedByFio: adminFio,
          now,
        });
        this.recordAuthenticatedUser(enrolled, adminId, adminFio, extractRequestClientIp(request), now);
        autoEnrolledId = enrolled.id;
      } else if (current.device.allowedUserSet !== null && !current.device.allowedUserSet.has(adminId)) {
        const nextIds = [...current.device.boundUserIds, adminId];
        const serialized = serializeBoundUserIds(nextIds);
        current.device.boundUserIds = nextIds;
        current.device.allowedUserSet = buildAllowedSet(nextIds);
        this.updateDeviceMetaStatement.run(current.device.label, serialized.single, serialized.json, current.device.id);
      }
    }

    this.persistConfig(now);
    if (prevEnabled !== this.enabled) {
      this.recordEvent({
        userId: adminId,
        fio: adminFio,
        eventType: "device_gate_toggled",
        success: true,
        ip: extractRequestClientIp(request),
        userAgent: requestUserAgent(request),
        details: this.enabled
          ? `Включён скрытый доступ только для подтверждённых устройств (${adminFio})`
          : `Скрытый доступ по устройствам отключён (${adminFio})`,
        now,
      });
    }
    return this.getAdminSnapshot(request, autoEnrolledId);
  }

  rotateRequestToken(adminId: string, adminFio: string, request: IncomingMessage): DeviceGateConfigView {
    const now = this.now();
    const fresh = generateUrlToken();
    this.requestToken = fresh;
    this.requestTokenHash = hashDeviceSecret("request", fresh);
    this.persistConfig(now);
    this.recordEvent({
      userId: adminId,
      fio: adminFio,
      eventType: "device_link_rotated",
      success: true,
      ip: extractRequestClientIp(request),
      userAgent: requestUserAgent(request),
      details: `Перевыпущена ссылка для подачи заявок с новых устройств (${adminFio})`,
      now,
    });
    return {
      enabled: this.enabled,
      requestLinkEnabled: this.requestLinkEnabled,
      requestToken: this.requestToken,
      hasMasterToken: Boolean(this.masterTokenHash || this.envMasterTokenHash),
      hasEnvMasterToken: Boolean(this.envMasterTokenHash),
    };
  }

  rotateMasterToken(adminId: string, adminFio: string, request: IncomingMessage): { masterToken: string; config: DeviceGateConfigView } {
    const now = this.now();
    const masterToken = generateUrlToken();
    this.masterTokenHash = hashDeviceSecret("master", masterToken);
    this.persistConfig(now);
    this.recordEvent({
      userId: adminId,
      fio: adminFio,
      eventType: "device_link_rotated",
      success: true,
      ip: extractRequestClientIp(request),
      userAgent: requestUserAgent(request),
      details: `Создана новая аварийная мастер-ссылка администратора (${adminFio})`,
      now,
    });
    return {
      masterToken,
      config: {
        enabled: this.enabled,
        requestLinkEnabled: this.requestLinkEnabled,
        requestToken: this.requestToken,
        hasMasterToken: true,
        hasEnvMasterToken: Boolean(this.envMasterTokenHash),
      },
    };
  }

  createInvite(params: {
    payload: unknown;
    adminId: string;
    adminFio: string;
    request: IncomingMessage;
    validateBoundUser: (userId: string) => { id: string; fio: string } | null;
  }): { invite: DeviceInviteView; token: string } {
    const { payload, adminId, adminFio, request, validateBoundUser } = params;
    if (payload !== undefined && (!payload || typeof payload !== "object" || Array.isArray(payload))) {
      throw new RequestBodyError(400, "Некорректные параметры одноразовой ссылки.");
    }
    const body = (payload as Record<string, unknown> | undefined) ?? {};
    const label = sanitizeLabel(body.label, "");
    const parsedUsers = parsePayloadBoundUserIds(body, validateBoundUser);
    const boundUserIds = parsedUsers.provided ? parsedUsers.ids : [];
    const boundFios = parsedUsers.fios;

    const rawTtl = body.ttlMinutes === undefined ? 60 : Number(body.ttlMinutes);
    if (!Number.isFinite(rawTtl) || rawTtl < 5 || rawTtl > 10_080) {
      throw new RequestBodyError(400, "Срок действия ссылки должен быть от 5 минут до 7 дней.");
    }
    const ttlMinutes = Math.trunc(rawTtl);
    const now = this.now();
    this.deleteExpiredInvitesStatement.run(now);
    const activeCountRow = this.database
      .prepare("SELECT COUNT(*) AS cnt FROM aggregator_device_invites WHERE used_at_ms IS NULL AND expires_at_ms > ?")
      .get(now) as { cnt?: number } | undefined;
    if ((activeCountRow?.cnt ?? 0) >= maxActiveInvitesGlobal) {
      throw new RequestBodyError(429, "Слишком много активных неиспользованных ссылок. Удалите лишние ссылки.");
    }

    const id = randomBytes(16).toString("hex");
    const token = generateUrlToken();
    const tokenHash = hashDeviceSecret("invite", token);
    const expiresAtMs = now + ttlMinutes * 60_000;
    const effectiveLabel = label || (boundFios.length === 1 ? `Устройство: ${boundFios[0]}` : "");
    const serialized = serializeBoundUserIds(boundUserIds);
    this.insertInviteStatement.run(id, tokenHash, effectiveLabel, serialized.single, serialized.json, adminFio, now, expiresAtMs);
    this.recordEvent({
      userId: boundUserIds.length === 1 ? boundUserIds[0]! : adminId,
      fio: adminFio,
      eventType: "device_invite_created",
      success: true,
      ip: extractRequestClientIp(request),
      userAgent: requestUserAgent(request),
      details: `Создана одноразовая ссылка (${effectiveLabel || "без названия"}${boundFios.length > 0 ? `, доступ: ${boundFios.join(", ")}` : ", все сотрудники"}, срок ${ttlMinutes} мин.)`,
      now,
    });
    return {
      token,
      invite: {
        id,
        label: effectiveLabel,
        boundUserId: serialized.single,
        boundUserIds,
        createdByFio: adminFio,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
      },
    };
  }

  deleteInvite(id: string): void {
    if (!id) throw new RequestBodyError(400, "id is required");
    const deleted = Number(this.deleteInviteStatement.run(id).changes ?? 0);
    if (deleted === 0) throw new RequestBodyError(404, "Ссылка не найдена или уже использована.");
  }

  approveDevice(params: {
    payload: unknown;
    adminId: string;
    adminFio: string;
    request: IncomingMessage;
    validateBoundUser: (userId: string) => { id: string; fio: string } | null;
  }): PublicDeviceView {
    const { payload, adminId, adminFio, request, validateBoundUser } = params;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new RequestBodyError(400, "id is required");
    }
    const body = payload as Record<string, unknown>;
    if (typeof body.id !== "string" || !body.id) throw new RequestBodyError(400, "id is required");
    const device = this.devicesById.get(body.id);
    const now = this.now();
    if (!device || device.expiresAtMs <= now) {
      throw new RequestBodyError(404, "Запрос устройства не найден или истёк.");
    }
    const parsedUsers = parsePayloadBoundUserIds(body, validateBoundUser);
    const boundUserIds = parsedUsers.provided ? parsedUsers.ids : device.boundUserIds;
    const boundFios = parsedUsers.fios;
    const serialized = serializeBoundUserIds(boundUserIds);

    const customLabel = body.label !== undefined ? sanitizeLabel(body.label, "") : "";
    device.status = "approved";
    device.label = customLabel || device.deviceInfo || device.label || summarizeUserAgent(device.userAgent);
    device.boundUserIds = [...boundUserIds];
    device.allowedUserSet = buildAllowedSet(boundUserIds);
    device.verificationCode = null;
    device.approvedAtMs = now;
    device.approvedByFio = adminFio;
    device.cookieRenewedAtMs = null;
    device.expiresAtMs = now + approvedDeviceLifetimeMs;
    this.approveDeviceStatement.run(
      device.label,
      serialized.single,
      serialized.json,
      now,
      adminFio,
      null,
      device.expiresAtMs,
      device.id,
    );

    this.recordEvent({
      userId: boundUserIds.length === 1 ? boundUserIds[0]! : adminId,
      fio: adminFio,
      eventType: "device_approved",
      success: true,
      ip: extractRequestClientIp(request),
      userAgent: requestUserAgent(request),
      details: `Подтверждено устройство «${device.label}»${boundFios.length > 0 ? ` (доступ: ${boundFios.join(", ")})` : " (все сотрудники)"}`,
      now,
    });
    const current = this.resolveCookieDevice(request, now);
    return toPublicDeviceView(device, current?.device.id ?? null);
  }

  updateDevice(params: {
    payload: unknown;
    adminId: string;
    request: IncomingMessage;
    validateBoundUser: (userId: string) => { id: string; fio: string } | null;
  }): PublicDeviceView {
    const { payload, adminId, request, validateBoundUser } = params;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new RequestBodyError(400, "id is required");
    }
    const body = payload as Record<string, unknown>;
    if (typeof body.id !== "string" || !body.id) throw new RequestBodyError(400, "id is required");
    const now = this.now();
    const device = this.devicesById.get(body.id);
    if (!device || device.expiresAtMs <= now) {
      throw new RequestBodyError(404, "Устройство не найдено.");
    }
    const current = this.resolveCookieDevice(request, now);
    const isCurrent = current?.device.id === device.id;

    const parsedUsers = parsePayloadBoundUserIds(body, validateBoundUser);
    let nextBoundUserIds = parsedUsers.provided ? parsedUsers.ids : device.boundUserIds;
    if (isCurrent && nextBoundUserIds.length > 0 && !nextBoundUserIds.includes(adminId)) {
      throw new RequestBodyError(
        400,
        "Чтобы не потерять доступ с вашего текущего устройства, включите свою учётную запись администратора в список разрешённых или выберите «Все сотрудники».",
      );
    }

    const nextLabel = body.label !== undefined
      ? (sanitizeLabel(body.label, "") || device.deviceInfo || summarizeUserAgent(device.userAgent))
      : device.label;
    const serialized = serializeBoundUserIds(nextBoundUserIds);
    device.label = nextLabel;
    device.boundUserIds = [...nextBoundUserIds];
    device.allowedUserSet = buildAllowedSet(nextBoundUserIds);
    this.updateDeviceMetaStatement.run(device.label, serialized.single, serialized.json, device.id);
    return toPublicDeviceView(device, current?.device.id ?? null);
  }

  revokeDevice(params: {
    id: string;
    adminId: string;
    adminFio: string;
    request: IncomingMessage;
  }): void {
    const { id, adminId, adminFio, request } = params;
    if (!id) throw new RequestBodyError(400, "id is required");
    const now = this.now();
    const device = this.devicesById.get(id);
    if (!device) throw new RequestBodyError(404, "Устройство не найдено.");
    const current = this.resolveCookieDevice(request, now);
    if (this.enabled && current?.device.id === device.id) {
      throw new RequestBodyError(400, "Нельзя отозвать доступ у вашего текущего устройства при включённой защите.");
    }
    const wasPending = device.status === "pending";
    this.devicesById.delete(device.id);
    this.devicesByHash.delete(device.tokenHash);
    this.deleteDeviceStatement.run(device.id);
    this.recordEvent({
      userId: (device.boundUserIds.length === 1 ? device.boundUserIds[0] : null) ?? device.lastUserId ?? adminId,
      fio: adminFio,
      eventType: wasPending ? "device_rejected" : "device_revoked",
      success: true,
      ip: extractRequestClientIp(request),
      userAgent: requestUserAgent(request),
      details: wasPending
        ? `Отклонён запрос нового устройства «${device.label}» (${adminFio})`
        : `Отозван доступ устройства «${device.label}»${device.lastUserFio ? ` (${device.lastUserFio})` : ""} — ${adminFio}`,
      now,
    });
  }

  revokeDevicesBoundToDeletedUser(params: {
    userId: string;
    deletedFio: string;
    adminFio: string;
    request?: IncomingMessage;
  }): number {
    const { userId, deletedFio, adminFio, request } = params;
    const now = this.now();
    let revokedCount = 0;
    for (const device of [...this.devicesById.values()]) {
      if (!device.allowedUserSet || !device.allowedUserSet.has(userId)) continue;
      const remaining = device.boundUserIds.filter((id) => id !== userId);
      if (remaining.length === 0) {
        this.devicesById.delete(device.id);
        this.devicesByHash.delete(device.tokenHash);
        this.deleteDeviceStatement.run(device.id);
        revokedCount += 1;
      } else {
        const serialized = serializeBoundUserIds(remaining);
        device.boundUserIds = remaining;
        device.allowedUserSet = buildAllowedSet(remaining);
        this.updateDeviceMetaStatement.run(device.label, serialized.single, serialized.json, device.id);
      }
    }

    const inviteRows = this.listActiveInvitesStatement.all(now) as Record<string, unknown>[];
    for (const row of inviteRows) {
      const inviteId = String(row.id);
      const boundIds = parseStoredBoundUserIds(row.bound_user_ids, row.bound_user_id);
      if (!boundIds.includes(userId)) continue;
      const remaining = boundIds.filter((id) => id !== userId);
      if (remaining.length === 0) {
        this.deleteInviteStatement.run(inviteId);
      } else {
        const serialized = serializeBoundUserIds(remaining);
        this.updateInviteBoundUsersStatement.run(serialized.single, serialized.json, inviteId);
      }
    }

    if (revokedCount > 0) {
      this.recordEvent({
        userId: null,
        fio: deletedFio,
        eventType: "device_revoked",
        success: true,
        ip: request ? extractRequestClientIp(request) : null,
        userAgent: request ? requestUserAgent(request) : null,
        details: `Автоматически отозвано личных устройств при удалении сотрудника: ${revokedCount} (${adminFio})`,
        now,
      });
    }
    return revokedCount;
  }
}
