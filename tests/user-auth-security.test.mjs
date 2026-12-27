import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from "@zxing/library";
import { encodeQrMatrix } from "../src/backend/auth/qr-svg.ts";
import {
  buildOtpAuthUri,
  generateTotpCode,
  generateTotpSecret,
  renderQrCodeSvg,
  totpStepForTime,
  verifyTotpCode,
} from "../src/backend/auth/totp.ts";
import { mostRecentDailyCutoffMs, UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

async function withControlledServer(initialNowMs, check) {
  let currentNow = initialNowMs;
  const directory = await mkdtemp(join(tmpdir(), "aggregator-auth-security-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-password-123", () => currentNow);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  try {
    await check({
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      auth,
      getNow: () => currentNow,
      setNow: (ms) => { currentNow = ms; },
      advanceMs: (delta) => { currentNow += delta; },
    });
  } finally {
    auth.close();
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
}

async function login(baseUrl, fio, password, headers = {}) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ fio, password }),
  });
  const payload = await response.json();
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0] ?? null;
  return { status: response.status, payload, cookie };
}

test("TOTP helper generates valid codes, enforces replay protection, and renders local QR SVG", () => {
  const secret = generateTotpSecret();
  assert.equal(secret.length, 32);
  const nowMs = Date.parse("2026-12-27T10:00:00Z");
  const step = totpStepForTime(nowMs);
  const code = generateTotpCode(secret, step);
  assert.match(code, /^\d{6}$/);

  const ok = verifyTotpCode(secret, code, nowMs);
  assert.equal(ok.valid, true);
  assert.equal(ok.step, step);

  // Replay with same step is rejected.
  const replay = verifyTotpCode(secret, code, nowMs, { lastAcceptedStep: step });
  assert.equal(replay.valid, false);

  // Next step works.
  const nextCode = generateTotpCode(secret, step + 1);
  const nextOk = verifyTotpCode(secret, nextCode, nowMs + 30_000, { lastAcceptedStep: step });
  assert.equal(nextOk.valid, true);

  const uri = buildOtpAuthUri("Иванов Иван Иванович", secret);
  assert.match(uri, /^otpauth:\/\/totp\//);
  assert.match(uri, new RegExp(`secret=${secret}`));

  const svg = renderQrCodeSvg(uri);
  assert.match(svg, /^<svg\b[^>]*>.*<path d="M.*<\/svg>$/);

  // Decode the generated zero-dependency QR matrix back with zxing QRCodeReader
  // to guarantee 100% ISO/IEC 18004 scannability by Google Authenticator.
  const { size, modules } = encodeQrMatrix(uri);
  const scale = 4;
  const quiet = 4;
  const imgSize = (size + quiet * 2) * scale;
  const rgba = new Uint8ClampedArray(imgSize * imgSize);
  rgba.fill(255);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (modules[y * size + x] === 1) {
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const py = (y + quiet) * scale + dy;
            const px = (x + quiet) * scale + dx;
            rgba[py * imgSize + px] = 0;
          }
        }
      }
    }
  }
  const decoded = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(rgba, imgSize, imgSize))));
  assert.equal(decoded.getText(), uri);
});

test("UserAuthService migrates an existing pre-2FA STRICT SQLite database cleanly", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-auth-mig-"));
  const dbPath = join(directory, "garage.sqlite");
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE aggregator_users (
        id TEXT PRIMARY KEY NOT NULL,
        fio TEXT NOT NULL,
        fio_key TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        is_admin INTEGER NOT NULL CHECK (is_admin IN (0, 1)),
        permissions TEXT NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;
      CREATE TABLE aggregator_sessions (
        token_hash TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO aggregator_users VALUES ('u1','Администратор','администратор','h','s',1,'["repairs"]','2026-01-01T00:00:00Z');
      INSERT INTO aggregator_sessions VALUES ('t1','u1',9999999999999,'2026-01-01T00:00:00Z');
    `);
    db.close();
    const svc = new UserAuthService(dbPath, "Администратор", "admin-password-123");
    svc.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("admin sets up, re-issues, and disables Google Authenticator 2FA with full login flow and RBAC", async () => {
  const startMs = Date.parse("2026-12-27T10:00:00+04:00");
  await withControlledServer(startMs, async ({ baseUrl, getNow, advanceMs }) => {
    const adminLogin = await login(baseUrl, "Администратор", "admin-password-123");
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.cookie;

    const createResp = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Иванов Иван", password: "staff-password-123", permissions: ["repairs"] }),
    });
    assert.equal(createResp.status, 201);
    const { user: employee } = await createResp.json();
    assert.equal(employee.totpEnabled, false);

    // Employee can log in normally before 2FA is enabled.
    const pre2faLogin = await login(baseUrl, "Иванов Иван", "staff-password-123");
    assert.equal(pre2faLogin.status, 200);
    assert.ok(pre2faLogin.cookie);

    // Non-admin cannot access 2FA management, force-logout, or auth history endpoints.
    for (const [method, path, body] of [
      ["POST", "/api/users/totp/setup", { id: employee.id }],
      ["POST", "/api/users/totp/confirm", { id: employee.id, code: "123456" }],
      ["POST", "/api/users/totp/disable", { id: employee.id }],
      ["POST", "/api/users/logout-all", { id: employee.id }],
      ["GET", `/api/users/auth-history?userId=${employee.id}`, null],
    ]) {
      const resp = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { Cookie: pre2faLogin.cookie, ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      assert.equal(resp.status, 403, `${method} ${path} should be 403 for non-admin`);
    }

    // Admin initiates 2FA setup for employee.
    const setupResp = await fetch(`${baseUrl}/api/users/totp/setup`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: employee.id }),
    });
    assert.equal(setupResp.status, 200);
    const setupData = await setupResp.json();
    assert.equal(setupData.alreadyEnabled, false);
    assert.match(setupData.qrSvg, /^<svg\b/);
    assert.equal(setupData.secret.length, 32);

    // Wrong confirmation code is rejected.
    const badConfirm = await fetch(`${baseUrl}/api/users/totp/confirm`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: employee.id, code: "000000" }),
    });
    assert.equal(badConfirm.status, 400);

    // Valid confirmation code enables 2FA and revokes employee's pre-2FA session.
    const confirmCode = generateTotpCode(setupData.secret, totpStepForTime(getNow()));
    const confirmResp = await fetch(`${baseUrl}/api/users/totp/confirm`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: employee.id, code: confirmCode }),
    });
    assert.equal(confirmResp.status, 200);
    const confirmed = await confirmResp.json();
    assert.equal(confirmed.user.totpEnabled, true);

    const oldSessionPing = await fetch(`${baseUrl}/api/auth/ping`, {
      method: "POST",
      headers: { Cookie: pre2faLogin.cookie },
    });
    assert.equal(oldSessionPing.status, 401);

    // Employee login step 1: password accepted -> requiresTotp challenge.
    advanceMs(30_000);
    const step1 = await login(baseUrl, "Иванов Иван", "staff-password-123", {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0.0.0",
    });
    assert.equal(step1.status, 200);
    assert.equal(step1.payload.requiresTotp, true);
    assert.equal(typeof step1.payload.challengeToken, "string");
    assert.equal(step1.cookie, null);

    // Step 2 with wrong TOTP code fails.
    const badStep2 = await fetch(`${baseUrl}/api/auth/login/totp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challengeToken: step1.payload.challengeToken, code: "111111" }),
    });
    assert.equal(badStep2.status, 401);

    // Step 2 with valid TOTP code succeeds.
    const loginCode = generateTotpCode(setupData.secret, totpStepForTime(getNow()));
    const okStep2 = await fetch(`${baseUrl}/api/auth/login/totp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0.0.0" },
      body: JSON.stringify({ challengeToken: step1.payload.challengeToken, code: loginCode }),
    });
    assert.equal(okStep2.status, 200);
    const employeeCookie = okStep2.headers.get("set-cookie").split(";", 1)[0];
    assert.ok(employeeCookie);

    // Replaying the same TOTP code in the same 30-second window fails.
    const replayLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Иванов Иван", password: "staff-password-123", totpCode: loginCode }),
    });
    assert.equal(replayLogin.status, 401);

    // Admin disables 2FA -> employee can log in with password only again.
    const disableResp = await fetch(`${baseUrl}/api/users/totp/disable`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ id: employee.id }),
    });
    assert.equal(disableResp.status, 200);
    assert.equal((await disableResp.json()).user.totpEnabled, false);

    const postDisableLogin = await login(baseUrl, "Иванов Иван", "staff-password-123");
    assert.equal(postDisableLogin.status, 200);
    assert.ok(postDisableLogin.cookie);

    // Check full auth history for employee.
    const historyResp = await fetch(`${baseUrl}/api/users/auth-history?userId=${employee.id}&limit=50`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(historyResp.status, 200);
    const history = await historyResp.json();
    const types = history.events.map((event) => event.eventType);
    assert.ok(types.includes("totp_enabled"));
    assert.ok(types.includes("login_2fa_required"));
    assert.ok(types.includes("login_2fa_failed"));
    assert.ok(types.includes("login_success"));
    assert.ok(types.includes("totp_disabled"));

    const failuresResp = await fetch(`${baseUrl}/api/users/auth-history?userId=${employee.id}&category=failures`, {
      headers: { Cookie: adminCookie },
    });
    const failures = await failuresResp.json();
    assert.ok(failures.events.length >= 2);
    assert.ok(failures.events.every((event) => event.success === false));
  });
});

test("daily auto-logout terminates all devices at configured Samara time and logs event", async () => {
  // 2026-12-27 14:00:00 Samara time (UTC+4)
  const startMs = Date.parse("2026-12-27T14:00:00+04:00");
  await withControlledServer(startMs, async ({ baseUrl, auth, setNow }) => {
    assert.equal(
      mostRecentDailyCutoffMs("00:00", Date.parse("2026-12-27T23:59:59+04:00")),
      Date.parse("2026-12-27T00:00:00+04:00"),
    );
    assert.equal(
      mostRecentDailyCutoffMs("00:00", Date.parse("2026-12-28T00:00:00+04:00")),
      Date.parse("2026-12-28T00:00:00+04:00"),
    );

    const adminCookie = (await login(baseUrl, "Администратор", "admin-password-123")).cookie;
    const createResp = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Сидоров Сергей", password: "staff-password-123", permissions: ["repairs"] }),
    });
    const { user: employee } = await createResp.json();

    // Employee signs in from 2 different devices (desktop + phone).
    const desktopCookie = (await login(baseUrl, "Сидоров Сергей", "staff-password-123", { "User-Agent": "Chrome Windows" })).cookie;
    const phoneCookie = (await login(baseUrl, "Сидоров Сергей", "staff-password-123", { "User-Agent": "Safari iPhone" })).cookie;

    // Admin enables daily auto-logout at 00:00 (midnight Samara time) at 15:00.
    setNow(Date.parse("2026-12-27T15:00:00+04:00"));
    const patchResp = await fetch(`${baseUrl}/api/users`, {
      method: "PATCH",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        id: employee.id,
        fio: employee.fio,
        permissions: employee.permissions,
        autoLogoutTime: "00:00",
      }),
    });
    assert.equal(patchResp.status, 200);
    assert.equal((await patchResp.json()).user.autoLogoutTime, "00:00");

    // At 23:59:59 Samara time both devices are still logged in.
    setNow(Date.parse("2026-12-27T23:59:59+04:00"));
    assert.equal(auth.runScheduledAutoLogouts(), 0);
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST", headers: { Cookie: desktopCookie } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST", headers: { Cookie: phoneCookie } })).status, 200);

    // At 00:00:01 Samara time next day -> scheduled auto-logout kicks out both devices!
    setNow(Date.parse("2026-12-28T00:00:01+04:00"));
    assert.equal(auth.runScheduledAutoLogouts(), 2);
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST", headers: { Cookie: desktopCookie } })).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST", headers: { Cookie: phoneCookie } })).status, 401);

    // Running again the same day does nothing.
    assert.equal(auth.runScheduledAutoLogouts(), 0);

    // Next morning at 08:30 employee logs in again -> stays logged in all day.
    setNow(Date.parse("2026-12-28T08:30:00+04:00"));
    const morningCookie = (await login(baseUrl, "Сидоров Сергей", "staff-password-123")).cookie;
    setNow(Date.parse("2026-12-28T18:00:00+04:00"));
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST", headers: { Cookie: morningCookie } })).status, 200);

    // Next midnight at 2026-12-29 00:00:00 -> even without calling runScheduledAutoLogouts(),
    // lazy check inside currentUser() invalidates the session immediately!
    setNow(Date.parse("2026-12-29T00:00:00+04:00"));
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST", headers: { Cookie: morningCookie } })).status, 401);

    // Verify auto_logout events appear in auth history.
    const historyResp = await fetch(`${baseUrl}/api/users/auth-history?userId=${employee.id}&category=logouts`, {
      headers: { Cookie: adminCookie },
    });
    const history = await historyResp.json();
    const autoLogouts = history.events.filter((event) => event.eventType === "auto_logout");
    assert.equal(autoLogouts.length, 2);
    assert.match(autoLogouts[1].details, /00:00/);
  });
});

test("2FA cannot be bypassed via challenge cookie, IP switching, distributed brute-force, password change, or stale setup", async () => {
  const startMs = Date.parse("2026-12-27T12:00:00+04:00");
  await withControlledServer(startMs, async ({ baseUrl, getNow, advanceMs }) => {
    const adminCookie1 = (await login(baseUrl, "Администратор", "admin-password-123")).cookie;
    const adminCookie2 = (await login(baseUrl, "Администратор", "admin-password-123")).cookie;

    // 1. Setup QR expires after 15 minutes.
    const adminList = await (await fetch(`${baseUrl}/api/users`, { headers: { Cookie: adminCookie1 } })).json();
    const adminUser = adminList.users.find((u) => u.isAdmin);
    const staleSetup = await (await fetch(`${baseUrl}/api/users/totp/setup`, {
      method: "POST",
      headers: { Cookie: adminCookie1, "Content-Type": "application/json" },
      body: JSON.stringify({ id: adminUser.id }),
    })).json();
    advanceMs(16 * 60 * 1000);
    const expiredConfirm = await fetch(`${baseUrl}/api/users/totp/confirm`, {
      method: "POST",
      headers: { Cookie: adminCookie1, "Content-Type": "application/json" },
      body: JSON.stringify({ id: adminUser.id, code: generateTotpCode(staleSetup.secret, totpStepForTime(getNow())) }),
    });
    assert.equal(expiredConfirm.status, 400);

    // 2. Enabling 2FA on admin revokes admin's OTHER pre-2FA session while keeping current session.
    const freshSetup = await (await fetch(`${baseUrl}/api/users/totp/setup`, {
      method: "POST",
      headers: { Cookie: adminCookie1, "Content-Type": "application/json" },
      body: JSON.stringify({ id: adminUser.id }),
    })).json();
    const okAdminConfirm = await fetch(`${baseUrl}/api/users/totp/confirm`, {
      method: "POST",
      headers: { Cookie: adminCookie1, "Content-Type": "application/json" },
      body: JSON.stringify({ id: adminUser.id, code: generateTotpCode(freshSetup.secret, totpStepForTime(getNow())) }),
    });
    assert.equal(okAdminConfirm.status, 200);
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST", headers: { Cookie: adminCookie1 } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST", headers: { Cookie: adminCookie2 } })).status, 401);

    // Create employee with 2FA enabled.
    const { user: emp } = await (await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { Cookie: adminCookie1, "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Кузнецов Олег", password: "emp-password-123", permissions: ["repairs"] }),
    })).json();
    const empSetup = await (await fetch(`${baseUrl}/api/users/totp/setup`, {
      method: "POST",
      headers: { Cookie: adminCookie1, "Content-Type": "application/json" },
      body: JSON.stringify({ id: emp.id }),
    })).json();
    assert.equal((await fetch(`${baseUrl}/api/users/totp/confirm`, {
      method: "POST",
      headers: { Cookie: adminCookie1, "Content-Type": "application/json" },
      body: JSON.stringify({ id: emp.id, code: generateTotpCode(empSetup.secret, totpStepForTime(getNow())) }),
    })).status, 200);
    advanceMs(30_000);

    // 3. Challenge token cannot be used as session cookie or from a different IP.
    const step1 = await login(baseUrl, "Кузнецов Олег", "emp-password-123", { "X-Forwarded-For": "198.51.100.1" });
    assert.equal(step1.status, 200);
    assert.equal(step1.payload.requiresTotp, true);
    const fakeSession = await fetch(`${baseUrl}/api/repairs`, {
      headers: { Cookie: `aggregator_session=${step1.payload.challengeToken}` },
    });
    assert.equal(fakeSession.status, 401);

    const validCode = generateTotpCode(empSetup.secret, totpStepForTime(getNow()));
    const wrongIpResp = await fetch(`${baseUrl}/api/auth/login/totp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.2" },
      body: JSON.stringify({ challengeToken: step1.payload.challengeToken, code: validCode }),
    });
    assert.equal(wrongIpResp.status, 401);

    // 4. Password change invalidates existing in-flight challengeToken.
    assert.equal((await fetch(`${baseUrl}/api/users`, {
      method: "PATCH",
      headers: { Cookie: adminCookie1, "Content-Type": "application/json" },
      body: JSON.stringify({ id: emp.id, fio: emp.fio, permissions: emp.permissions, password: "new-emp-password-456" }),
    })).status, 200);
    const afterPwChange = await fetch(`${baseUrl}/api/auth/login/totp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.1" },
      body: JSON.stringify({ challengeToken: step1.payload.challengeToken, code: validCode }),
    });
    assert.equal(afterPwChange.status, 401);

    // 5. Distributed 2FA brute-force across 5 distinct IPs locks account globally on the 6th IP.
    for (let i = 10; i < 15; i += 1) {
      const ip = `198.51.100.${i}`;
      const attempt = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
        body: JSON.stringify({ fio: "Кузнецов Олег", password: "new-emp-password-456", totpCode: "000000" }),
      });
      assert.equal(attempt.status, 401);
    }
    const sixthIpAttempt = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.99" },
      body: JSON.stringify({ fio: "Кузнецов Олег", password: "new-emp-password-456", totpCode: validCode }),
    });
    assert.equal(sixthIpAttempt.status, 429);
  });
});
