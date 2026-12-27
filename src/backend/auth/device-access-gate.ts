import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { RequestBodyError } from "../http/request-body.ts";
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
const rateLimitWindowMs = 15 * 60 * 1000;
const maxTokenMissesPerIp = 12;
const maxPendingRequestsPerIp = 8;
const maxRateLimitBuckets = 4_000;
const maxLabelLength = 120;
const maxUserAgentLength = 512;
const encryptedTokenPrefix = "enc:v1:";
const tokenAad = Buffer.from("autoservice-aggregator:device-gate-request-token:v1", "utf8");

export type DeviceStatus = "pending" | "approved";

export interface TrustedDeviceRecord {
  id: string;
  tokenHash: string;
  status: DeviceStatus;
  label: string;
  boundUserId: string | null;
  verificationCode: string | null;
  userAgent: string | null;
  createdIp: string | null;
  lastIp: string | null;
  lastUserId: string | null;
  lastUserFio: string | null;
  createdAtMs: number;
  approvedAtMs: number | null;
  approvedByFio: string | null;
  lastSeenMs: number;
  lastPersistedSeenMs: number;
  expiresAtMs: number;
}

export interface PublicDeviceView {
  id: string;
  status: DeviceStatus;
  label: string;
  boundUserId: string | null;
  verificationCode: string | null;
  userAgent: string | null;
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

function requestUserAgent(request: IncomingMessage): string | null {
  const raw = request.headers["user-agent"];
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return cleaned ? cleaned.slice(0, maxUserAgentLength) : null;
}

function summarizeUserAgent(ua: string | null): string {
  if (!ua) return "Неизвестный браузер";
  let browser = "Браузер";
  if (/YaBrowser\//i.test(ua)) browser = "Яндекс.Браузер";
  else if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua)) browser = "Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua)) browser = "Safari";
  let os = "";
  if (/iPhone|iPad|iPod/i.test(ua)) os = /iPad/i.test(ua) ? "iPad" : "iPhone";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";
  return os ? `${browser} · ${os}` : browser;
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

function sendNoStoreRedirect(response: ServerResponse, location: string): void {
  const headers: Record<string, string> = {
    Location: location,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
  };
  if (process.env.NODE_ENV === "production") {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  response.writeHead(302, headers);
  response.end();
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
    <div class="gate-meta">${safeDevice}</div>
    <button type="button" class="gate-btn" id="gate-check">Проверить статус</button>
  </main>
  <script nonce="${nonce}">
    (() => {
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
  return {
    id: device.id,
    status: device.status,
    label: device.label,
    boundUserId: device.boundUserId,
    verificationCode: device.verificationCode,
    userAgent: device.userAgent,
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
  private readonly approveDeviceStatement: StatementSync;
  private readonly updateDeviceMetaStatement: StatementSync;
  private readonly deleteDeviceStatement: StatementSync;
  private readonly deleteExpiredDevicesStatement: StatementSync;
  private readonly insertInviteStatement: StatementSync;
  private readonly findActiveInviteByHashStatement: StatementSync;
  private readonly consumeInviteStatement: StatementSync;
  private readonly listActiveInvitesStatement: StatementSync;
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
        verification_code TEXT,
        user_agent TEXT,
        created_ip TEXT,
        last_ip TEXT,
        last_user_id TEXT,
        last_user_fio TEXT,
        created_at_ms INTEGER NOT NULL,
        approved_at_ms INTEGER,
        approved_by_fio TEXT,
        last_seen_ms INTEGER NOT NULL,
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
        created_by_fio TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL,
        used_at_ms INTEGER,
        used_device_id TEXT
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_aggregator_device_invites_active
        ON aggregator_device_invites (used_at_ms, expires_at_ms DESC);
    `);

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
        id, token_hash, status, label, bound_user_id, verification_code, user_agent, created_ip, last_ip,
        last_user_id, last_user_fio, created_at_ms, approved_at_ms, approved_by_fio, last_seen_ms, expires_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.updateDeviceSeenStatement = this.database.prepare(
      "UPDATE aggregator_trusted_devices SET last_seen_ms = ?, last_ip = ? WHERE id = ?",
    );
    this.updateDeviceExpiryStatement = this.database.prepare(
      "UPDATE aggregator_trusted_devices SET expires_at_ms = ?, last_seen_ms = ?, last_ip = ? WHERE id = ?",
    );
    this.updateDeviceUserStatement = this.database.prepare(
      "UPDATE aggregator_trusted_devices SET last_user_id = ?, last_user_fio = ?, last_seen_ms = ?, last_ip = ? WHERE id = ?",
    );
    this.approveDeviceStatement = this.database.prepare(`
      UPDATE aggregator_trusted_devices
      SET status = 'approved',
          label = ?,
          bound_user_id = ?,
          verification_code = NULL,
          approved_at_ms = ?,
          approved_by_fio = ?,
          expires_at_ms = ?
      WHERE id = ?
    `);
    this.updateDeviceMetaStatement = this.database.prepare(
      "UPDATE aggregator_trusted_devices SET label = ?, bound_user_id = ? WHERE id = ?",
    );
    this.deleteDeviceStatement = this.database.prepare("DELETE FROM aggregator_trusted_devices WHERE id = ?");
    this.deleteExpiredDevicesStatement = this.database.prepare("DELETE FROM aggregator_trusted_devices WHERE expires_at_ms <= ?");
    this.insertInviteStatement = this.database.prepare(`
      INSERT INTO aggregator_device_invites (
        id, token_hash, label, bound_user_id, created_by_fio, created_at_ms, expires_at_ms, used_at_ms, used_device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)
    `);
    this.findActiveInviteByHashStatement = this.database.prepare(`
      SELECT id, label, bound_user_id, created_by_fio, created_at_ms, expires_at_ms
      FROM aggregator_device_invites
      WHERE token_hash = ? AND used_at_ms IS NULL AND expires_at_ms > ?
    `);
    this.consumeInviteStatement = this.database.prepare(`
      UPDATE aggregator_device_invites
      SET used_at_ms = ?, used_device_id = ?
      WHERE id = ? AND used_at_ms IS NULL AND expires_at_ms > ?
    `);
    this.listActiveInvitesStatement = this.database.prepare(`
      SELECT id, label, bound_user_id, created_by_fio, created_at_ms, expires_at_ms
      FROM aggregator_device_invites
      WHERE used_at_ms IS NULL AND expires_at_ms > ?
      ORDER BY created_at_ms DESC
    `);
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
        SELECT id, token_hash, status, label, bound_user_id, verification_code, user_agent, created_ip, last_ip,
               last_user_id, last_user_fio, created_at_ms, approved_at_ms, approved_by_fio, last_seen_ms, expires_at_ms
        FROM aggregator_trusted_devices
        WHERE expires_at_ms > ?
      `)
      .all(now) as Record<string, unknown>[];

    for (const row of rows) {
      if (typeof row.id !== "string" || typeof row.token_hash !== "string") continue;
      const status: DeviceStatus = row.status === "approved" ? "approved" : "pending";
      const lastSeenMs = Number(row.last_seen_ms);
      const record: TrustedDeviceRecord = {
        id: row.id,
        tokenHash: row.token_hash,
        status,
        label: typeof row.label === "string" ? row.label : "",
        boundUserId: typeof row.bound_user_id === "string" ? row.bound_user_id : null,
        verificationCode: typeof row.verification_code === "string" ? row.verification_code : null,
        userAgent: typeof row.user_agent === "string" ? row.user_agent : null,
        createdIp: typeof row.created_ip === "string" ? row.created_ip : null,
        lastIp: typeof row.last_ip === "string" ? row.last_ip : null,
        lastUserId: typeof row.last_user_id === "string" ? row.last_user_id : null,
        lastUserFio: typeof row.last_user_fio === "string" ? row.last_user_fio : null,
        createdAtMs: Number(row.created_at_ms),
        approvedAtMs: typeof row.approved_at_ms === "number" ? row.approved_at_ms : null,
        approvedByFio: typeof row.approved_by_fio === "string" ? row.approved_by_fio : null,
        lastSeenMs,
        lastPersistedSeenMs: lastSeenMs,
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

  getApprovedDevice(request: IncomingMessage, response?: ServerResponse): TrustedDeviceRecord | null {
    const now = this.now();
    const resolved = this.resolveCookieDevice(request, now);
    if (!resolved || resolved.device.status !== "approved") return null;
    const { device, rawToken } = resolved;
    const ip = extractRequestClientIp(request);
    const ipChanged = Boolean(ip && ip !== device.lastIp);
    device.lastSeenMs = now;
    if (ip) device.lastIp = ip;
    if (response && !response.headersSent && device.expiresAtMs <= now + approvedDeviceLifetimeMs - deviceRenewIntervalMs) {
      device.expiresAtMs = now + approvedDeviceLifetimeMs;
      device.lastPersistedSeenMs = now;
      this.updateDeviceExpiryStatement.run(device.expiresAtMs, now, device.lastIp, device.id);
      setDeviceCookie(response, rawToken, approvedDeviceLifetimeMs / 1000);
    } else if (ipChanged || now - device.lastPersistedSeenMs >= deviceSeenPersistIntervalMs) {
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
    boundUserId: string | null;
    approvedByFio: string;
    now: number;
  }): TrustedDeviceRecord {
    const { request, response, label, boundUserId, approvedByFio, now } = params;
    const ip = extractRequestClientIp(request);
    const ua = requestUserAgent(request);
    const existing = this.resolveCookieDevice(request, now);
    if (existing) {
      const { device, rawToken } = existing;
      device.status = "approved";
      device.label = label || device.label || summarizeUserAgent(ua);
      device.boundUserId = boundUserId;
      device.verificationCode = null;
      device.approvedAtMs = now;
      device.approvedByFio = approvedByFio;
      device.lastSeenMs = now;
      device.lastPersistedSeenMs = now;
      device.lastIp = ip;
      if (ua) device.userAgent = ua;
      device.expiresAtMs = now + approvedDeviceLifetimeMs;
      this.approveDeviceStatement.run(device.label, device.boundUserId, now, approvedByFio, device.expiresAtMs, device.id);
      this.updateDeviceSeenStatement.run(now, ip, device.id);
      setDeviceCookie(response, rawToken, approvedDeviceLifetimeMs / 1000);
      return device;
    }

    const id = randomBytes(16).toString("hex");
    const rawToken = generateUrlToken();
    const tokenHash = hashDeviceSecret("cookie", rawToken);
    const finalLabel = label || summarizeUserAgent(ua);
    const expiresAtMs = now + approvedDeviceLifetimeMs;
    const device: TrustedDeviceRecord = {
      id,
      tokenHash,
      status: "approved",
      label: finalLabel,
      boundUserId,
      verificationCode: null,
      userAgent: ua,
      createdIp: ip,
      lastIp: ip,
      lastUserId: null,
      lastUserFio: null,
      createdAtMs: now,
      approvedAtMs: now,
      approvedByFio,
      lastSeenMs: now,
      lastPersistedSeenMs: now,
      expiresAtMs,
    };
    this.insertDeviceStatement.run(
      device.id,
      device.tokenHash,
      device.status,
      device.label,
      device.boundUserId,
      null,
      device.userAgent,
      device.createdIp,
      device.lastIp,
      null,
      null,
      device.createdAtMs,
      device.approvedAtMs,
      device.approvedByFio,
      device.lastSeenMs,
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
      response.setHeader("Cache-Control", "no-store");
      if (resolved.device.status === "approved") {
        serveJson(response, 200, { status: "approved" });
      } else {
        serveJson(response, 200, {
          status: "pending",
          verificationCode: resolved.device.verificationCode,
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
      if (resolved.device.status === "approved") {
        sendNoStoreRedirect(response, "/");
        return true;
      }
      const nonce = randomBytes(16).toString("base64");
      const html = Buffer.from(
        renderPendingApprovalHtml(
          resolved.device.verificationCode ?? "00-00",
          summarizeUserAgent(resolved.device.userAgent),
          nonce,
        ),
        "utf8",
      );
      const headers: Record<string, string> = {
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

    if (!isGetOrHead) {
      drainUnreadBody(request);
      serveStealthNotFound(response);
      return true;
    }

    const candidateToken = url.pathname.slice("/access/".length);
    if (!/^[A-Za-z0-9_-]{24,128}$/.test(candidateToken)) {
      serveStealthNotFound(response, headOnly);
      return true;
    }

    const now = this.now();
    const ip = extractRequestClientIp(request);
    const ua = requestUserAgent(request);

    if (this.isRateLimited(this.tokenMissBuckets, ip, maxTokenMissesPerIp, now)) {
      serveStealthNotFound(response, headOnly);
      return true;
    }

    // 1. Emergency Admin Master Token (env or DB)
    const matchesEnvMaster = constantTimeHashMatch("master", candidateToken, this.envMasterTokenHash);
    const matchesDbMaster = constantTimeHashMatch("master", candidateToken, this.masterTokenHash);
    if (matchesEnvMaster || matchesDbMaster) {
      const device = this.registerOrUpgradeApprovedDevice({
        request,
        response,
        label: `Аварийный доступ администратора (${summarizeUserAgent(ua)})`,
        boundUserId: null,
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
      sendNoStoreRedirect(response, "/");
      return true;
    }

    // 2. One-Time Invite Link Token
    const inviteHash = hashDeviceSecret("invite", candidateToken);
    const inviteRow = this.findActiveInviteByHashStatement.get(inviteHash, now) as Record<string, unknown> | undefined;
    if (inviteRow && typeof inviteRow.id === "string") {
      const inviteLabel = typeof inviteRow.label === "string" ? inviteRow.label : "";
      const boundUserId = typeof inviteRow.bound_user_id === "string" ? inviteRow.bound_user_id : null;
      const createdByFio = typeof inviteRow.created_by_fio === "string" ? inviteRow.created_by_fio : "Администратор";
      const provisionalId = randomBytes(16).toString("hex");
      const consumed = Number(this.consumeInviteStatement.run(now, provisionalId, inviteRow.id, now).changes ?? 0);
      if (consumed === 1) {
        const device = this.registerOrUpgradeApprovedDevice({
          request,
          response,
          label: inviteLabel || summarizeUserAgent(ua),
          boundUserId,
          approvedByFio: createdByFio,
          now,
        });
        this.recordEvent({
          userId: boundUserId,
          fio: createdByFio,
          eventType: "device_invite_used",
          success: true,
          ip,
          userAgent: ua,
          details: `Устройство подключено по одноразовой ссылке: ${device.label}`,
          now,
        });
        sendNoStoreRedirect(response, "/");
        return true;
      }
    }

    // 3. Shared Employee Request Link Token (creates a pending approval request)
    if (this.requestLinkEnabled && constantTimeHashMatch("request", candidateToken, this.requestTokenHash)) {
      const existing = this.resolveCookieDevice(request, now);
      if (existing) {
        if (existing.device.status === "approved") {
          sendNoStoreRedirect(response, "/");
          return true;
        }
        existing.device.lastSeenMs = now;
        existing.device.lastIp = ip;
        sendNoStoreRedirect(response, "/access/pending");
        return true;
      }

      if (!this.consumeRateBucket(this.pendingCreateBuckets, ip, maxPendingRequestsPerIp, now)) {
        serveStealthNotFound(response, headOnly);
        return true;
      }

      this.prunePendingDevices(now);
      const id = randomBytes(16).toString("hex");
      const rawCookieToken = generateUrlToken();
      const tokenHash = hashDeviceSecret("cookie", rawCookieToken);
      const verificationCode = generateVerificationCode();
      const expiresAtMs = now + pendingDeviceLifetimeMs;
      const label = summarizeUserAgent(ua);
      const pending: TrustedDeviceRecord = {
        id,
        tokenHash,
        status: "pending",
        label,
        boundUserId: null,
        verificationCode,
        userAgent: ua,
        createdIp: ip,
        lastIp: ip,
        lastUserId: null,
        lastUserFio: null,
        createdAtMs: now,
        approvedAtMs: null,
        approvedByFio: null,
        lastSeenMs: now,
        lastPersistedSeenMs: now,
        expiresAtMs,
      };
      this.insertDeviceStatement.run(
        pending.id,
        pending.tokenHash,
        pending.status,
        pending.label,
        null,
        pending.verificationCode,
        pending.userAgent,
        pending.createdIp,
        pending.lastIp,
        null,
        null,
        pending.createdAtMs,
        null,
        null,
        pending.lastSeenMs,
        pending.expiresAtMs,
      );
      this.devicesByHash.set(pending.tokenHash, pending);
      this.devicesById.set(pending.id, pending);
      setDeviceCookie(response, rawCookieToken, pendingDeviceLifetimeMs / 1000);
      this.recordEvent({
        userId: null,
        fio: "Новое устройство",
        eventType: "device_pending_requested",
        success: true,
        ip,
        userAgent: ua,
        details: `Запрос доступа нового устройства (${label}, код сверки ${verificationCode})`,
        now,
      });
      sendNoStoreRedirect(response, "/access/pending");
      return true;
    }

    this.consumeRateBucket(this.tokenMissBuckets, ip, maxTokenMissesPerIp, now);
    serveStealthNotFound(response, headOnly);
    return true;
  }

  enforceRequest(request: IncomingMessage, response: ServerResponse, url: URL): boolean {
    if (!this.enabled) {
      // Touch lastSeen in O(1) memory if browser already carries a device cookie.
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
    const activeInvites: DeviceInviteView[] = inviteRows.map((row) => ({
      id: String(row.id),
      label: typeof row.label === "string" ? row.label : "",
      boundUserId: typeof row.bound_user_id === "string" ? row.bound_user_id : null,
      createdByFio: typeof row.created_by_fio === "string" ? row.created_by_fio : "Администратор",
      createdAt: new Date(Number(row.created_at_ms)).toISOString(),
      expiresAt: new Date(Number(row.expires_at_ms)).toISOString(),
    }));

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
        const ua = requestUserAgent(request);
        const enrolled = this.registerOrUpgradeApprovedDevice({
          request,
          response,
          label: `Устройство администратора (${summarizeUserAgent(ua)})`,
          boundUserId: null,
          approvedByFio: adminFio,
          now,
        });
        this.recordAuthenticatedUser(enrolled, adminId, adminFio, extractRequestClientIp(request), now);
        autoEnrolledId = enrolled.id;
      } else if (current.device.boundUserId !== null && current.device.boundUserId !== adminId) {
        current.device.boundUserId = null;
        this.updateDeviceMetaStatement.run(current.device.label, null, current.device.id);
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
    let boundUserId: string | null = null;
    let boundFio: string | null = null;
    if (body.boundUserId !== undefined && body.boundUserId !== null && body.boundUserId !== "") {
      if (typeof body.boundUserId !== "string") throw new RequestBodyError(400, "Некорректный пользователь привязки.");
      const targetUser = validateBoundUser(body.boundUserId);
      if (!targetUser) throw new RequestBodyError(404, "Выбранный сотрудник не найден.");
      boundUserId = targetUser.id;
      boundFio = targetUser.fio;
    }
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
    const effectiveLabel = label || (boundFio ? `Устройство: ${boundFio}` : "");
    this.insertInviteStatement.run(id, tokenHash, effectiveLabel, boundUserId, adminFio, now, expiresAtMs);
    this.recordEvent({
      userId: boundUserId ?? adminId,
      fio: adminFio,
      eventType: "device_invite_created",
      success: true,
      ip: extractRequestClientIp(request),
      userAgent: requestUserAgent(request),
      details: `Создана одноразовая ссылка (${effectiveLabel || "без названия"}, срок ${ttlMinutes} мин.)`,
      now,
    });
    return {
      token,
      invite: {
        id,
        label: effectiveLabel,
        boundUserId,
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
    let boundUserId: string | null = device.boundUserId;
    let boundFio: string | null = null;
    if (body.boundUserId !== undefined) {
      if (body.boundUserId === null || body.boundUserId === "") {
        boundUserId = null;
      } else if (typeof body.boundUserId === "string") {
        const target = validateBoundUser(body.boundUserId);
        if (!target) throw new RequestBodyError(404, "Выбранный сотрудник не найден.");
        boundUserId = target.id;
        boundFio = target.fio;
      } else {
        throw new RequestBodyError(400, "Некорректный пользователь привязки.");
      }
    }
    const customLabel = body.label !== undefined ? sanitizeLabel(body.label, "") : "";
    device.status = "approved";
    device.label = customLabel || device.label || summarizeUserAgent(device.userAgent);
    device.boundUserId = boundUserId;
    device.verificationCode = null;
    device.approvedAtMs = now;
    device.approvedByFio = adminFio;
    device.expiresAtMs = now + approvedDeviceLifetimeMs;
    this.approveDeviceStatement.run(device.label, device.boundUserId, now, adminFio, device.expiresAtMs, device.id);

    this.recordEvent({
      userId: boundUserId ?? adminId,
      fio: adminFio,
      eventType: "device_approved",
      success: true,
      ip: extractRequestClientIp(request),
      userAgent: requestUserAgent(request),
      details: `Подтверждено устройство «${device.label}»${boundFio ? ` (привязано к: ${boundFio})` : " (общий доступ)"}`,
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

    let nextBoundUserId = device.boundUserId;
    if (body.boundUserId !== undefined) {
      if (body.boundUserId === null || body.boundUserId === "") {
        nextBoundUserId = null;
      } else if (typeof body.boundUserId === "string") {
        const target = validateBoundUser(body.boundUserId);
        if (!target) throw new RequestBodyError(404, "Выбранный сотрудник не найден.");
        if (isCurrent && target.id !== adminId) {
          throw new RequestBodyError(400, "Нельзя привязать ваше текущее устройство администратора к другому сотруднику.");
        }
        nextBoundUserId = target.id;
      } else {
        throw new RequestBodyError(400, "Некорректный пользователь привязки.");
      }
    }
    const nextLabel = body.label !== undefined
      ? (sanitizeLabel(body.label, "") || summarizeUserAgent(device.userAgent))
      : device.label;
    device.label = nextLabel;
    device.boundUserId = nextBoundUserId;
    this.updateDeviceMetaStatement.run(device.label, device.boundUserId, device.id);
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
      userId: device.boundUserId ?? device.lastUserId ?? adminId,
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
    let count = 0;
    for (const device of [...this.devicesById.values()]) {
      if (device.boundUserId !== userId) continue;
      this.devicesById.delete(device.id);
      this.devicesByHash.delete(device.tokenHash);
      this.deleteDeviceStatement.run(device.id);
      count += 1;
    }
    if (count > 0) {
      this.recordEvent({
        userId: null,
        fio: deletedFio,
        eventType: "device_revoked",
        success: true,
        ip: request ? extractRequestClientIp(request) : null,
        userAgent: request ? requestUserAgent(request) : null,
        details: `Автоматически отозвано привязанных устройств при удалении сотрудника: ${count} (${adminFio})`,
        now,
      });
    }
    return count;
  }
}
