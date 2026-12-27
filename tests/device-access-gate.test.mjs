import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

function parseCookies(response) {
  const getSetCookie = response.headers.getSetCookie?.bind(response.headers);
  const rawList = getSetCookie ? getSetCookie() : [response.headers.get("set-cookie")].filter(Boolean);
  const map = new Map();
  for (const item of rawList) {
    const pair = item.split(";", 1)[0];
    const eq = pair.indexOf("=");
    if (eq > 0) {
      map.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
  return map;
}

function cookieHeader(jar) {
  return [...jar.entries()]
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function mergeCookies(jar, response) {
  for (const [k, v] of parseCookies(response)) {
    if (!v) jar.delete(k);
    else jar.set(k, v);
  }
}

async function withGateServer(options, check) {
  let nowMs = options.initialNowMs ?? Date.parse("2026-12-27T18:00:00Z");
  const directory = await mkdtemp(join(tmpdir(), "aggregator-device-gate-"));
  const dbPath = join(directory, "garage.sqlite");
  const prevDb = process.env.GARAGE_DB_PATH;
  const prevSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  const prevMaster = process.env.AGGREGATOR_DEVICE_MASTER_TOKEN;
  process.env.GARAGE_DB_PATH = dbPath;
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = "onec-secret-token-test-1234567890-abcdef";
  if (options.envMasterToken) {
    process.env.AGGREGATOR_DEVICE_MASTER_TOKEN = options.envMasterToken;
  } else {
    delete process.env.AGGREGATOR_DEVICE_MASTER_TOKEN;
  }
  const encryptionKey = options.encryptionKey ?? randomBytes(32);

  let boundPort = 0;
  const createPair = async () => {
    const auth = new UserAuthService(dbPath, "Администратор", "admin-pass-123", () => nowMs, encryptionKey);
    const server = createAggregatorServer({
      application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
      publicDir: resolve("src/frontend"),
      auth,
    });
    await new Promise((res, rej) => {
      server.once("error", rej);
      server.listen(boundPort, "127.0.0.1", res);
    });
    boundPort = server.address().port;
    return {
      auth,
      server,
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      async stop() {
        auth.close();
        server.closeAllConnections();
        await new Promise((res) => server.close(res));
      },
    };
  };

  let current = await createPair();
  try {
    await check({
      get baseUrl() { return current.baseUrl; },
      get auth() { return current.auth; },
      advanceMs: (ms) => { nowMs += ms; },
      async restart() {
        await current.stop();
        current = await createPair();
      },
    });
  } finally {
    await current.stop();
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    if (prevSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
    else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = prevSecret;
    if (prevMaster === undefined) delete process.env.AGGREGATOR_DEVICE_MASTER_TOKEN;
    else process.env.AGGREGATOR_DEVICE_MASTER_TOKEN = prevMaster;
    await rm(directory, { recursive: true, force: true });
  }
}

test("stealth device gate hides all site/API routes behind identical 404 while preserving 1C integration and anti-lockout", async () => {
  const envMasterToken = randomBytes(32).toString("base64url");
  await withGateServer({ envMasterToken }, async ({ baseUrl, restart }) => {
    const adminJar = new Map();

    // 1. Admin logs in before enabling stealth mode.
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(loginRes.status, 200);
    mergeCookies(adminJar, loginRes);

    // Create two employees for device-binding checks.
    const emp1Res = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ fio: "Иванов Иван", password: "ivan-password", permissions: ["markup"] }),
    });
    assert.equal(emp1Res.status, 201);
    const emp1 = (await emp1Res.json()).user;

    const emp2Res = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ fio: "Петров Пётр", password: "petr-password", permissions: ["markup"] }),
    });
    assert.equal(emp2Res.status, 201);

    // 2. Enable stealth device gate — admin's current device is auto-enrolled!
    const enableRes = await fetch(`${baseUrl}/api/users/devices/config`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(enableRes.status, 200);
    mergeCookies(adminJar, enableRes);
    assert.ok(adminJar.get("aggregator_device"), "admin received HttpOnly aggregator_device cookie automatically");
    const snap = await enableRes.json();
    assert.equal(snap.config.enabled, true);
    assert.equal(snap.approvedDevices.length, 1);
    assert.equal(snap.approvedDevices[0].isCurrent, true);

    // Anti-lockout: admin cannot revoke their own current device while protection is enabled.
    const selfRevokeRes = await fetch(`${baseUrl}/api/users/devices`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ id: snap.currentDeviceId }),
    });
    assert.equal(selfRevokeRes.status, 400);

    // 3. Unapproved stranger gets identical stealth 404 on every route + noindex header.
    for (const probePath of [
      "/",
      "/index.html",
      "/app.js",
      "/styles.css",
      "/api/health",
      "/api/ui-preferences/theme",
      "/api/auth/users",
      "/api/auth/session",
      "/access/pending",
      "/api/device-access/status",
      "/access/wrong-token-that-is-long-enough-1234567890",
    ]) {
      const res = await fetch(`${baseUrl}${probePath}`, { redirect: "manual" });
      assert.equal(res.status, 404, `Expected 404 for ${probePath}`);
      assert.equal(await res.text(), "Not Found");
      assert.match(res.headers.get("x-robots-tag") ?? "", /noindex/);
      assert.equal(res.headers.get("set-cookie"), null, `No cookie oracle on ${probePath}`);
    }

    // Even POST /api/auth/login without device cookie gets 404 Not Found.
    const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(blockedLogin.status, 404);

    // Even replaying admin's valid session cookie WITHOUT device cookie gets 404 Not Found!
    const sessionOnlyRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: `aggregator_session=${adminJar.get("aggregator_session")}` },
    });
    assert.equal(sessionOnlyRes.status, 404);

    // 4. 1C integration route continues working with Bearer secret without any device cookie!
    const onecRes = await fetch(`${baseUrl}/api/integration/1c/repairs/status`, {
      headers: { Authorization: "Bearer onec-secret-token-test-1234567890-abcdef" },
    });
    assert.equal(onecRes.status, 200);
    assert.equal((await onecRes.json()).ready, true);

    // 5. One-time invite link bound to Иванов Иван: works once, burns immediately, blocks Петров Пётр!
    const inviteRes = await fetch(`${baseUrl}/api/users/devices/invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ label: "iPhone Иванова", boundUserId: emp1.id, ttlMinutes: 60 }),
    });
    assert.equal(inviteRes.status, 201);
    const { token: inviteToken } = await inviteRes.json();

    const ivanJar = new Map();
    const ivanOpenInvite = await fetch(`${baseUrl}/access/${inviteToken}`, { redirect: "manual" });
    assert.equal(ivanOpenInvite.status, 302);
    assert.equal(ivanOpenInvite.headers.get("location"), "/");
    mergeCookies(ivanJar, ivanOpenInvite);
    assert.ok(ivanJar.get("aggregator_device"));

    // Second use of the same one-time invite from another browser fails with stealth 404!
    const secondOpen = await fetch(`${baseUrl}/access/${inviteToken}`, { redirect: "manual" });
    assert.equal(secondOpen.status, 404);

    // On Ivan's bound device, /api/auth/users lists ONLY Иванов Иван (hides Петров Пётр!).
    const ivanUsersList = await (await fetch(`${baseUrl}/api/auth/users`, {
      headers: { Cookie: cookieHeader(ivanJar) },
    })).json();
    assert.deepEqual(ivanUsersList.users, [{ fio: "Иванов Иван" }]);

    // Петров Пётр cannot log in on Ivan's bound device even with correct password!
    const petrOnIvanDevice = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(ivanJar) },
      body: JSON.stringify({ fio: "Петров Пётр", password: "petr-password" }),
    });
    assert.equal(petrOnIvanDevice.status, 403);

    // Иванов Иван logs in cleanly on his bound device.
    const ivanLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(ivanJar) },
      body: JSON.stringify({ fio: "Иванов Иван", password: "ivan-password" }),
    });
    assert.equal(ivanLogin.status, 200);
    mergeCookies(ivanJar, ivanLogin);

    // 6. Shared request link -> pending -> admin approves -> works -> admin revokes -> 404!
    const requestToken = snap.config.requestToken;
    const shopJar = new Map();
    const reqOpen = await fetch(`${baseUrl}/access/${requestToken}`, { redirect: "manual" });
    assert.equal(reqOpen.status, 302);
    assert.equal(reqOpen.headers.get("location"), "/access/pending");
    mergeCookies(shopJar, reqOpen);

    // While pending, /app.js and /api/auth/login are still 404, / redirects to /access/pending, and status is "pending".
    const pendingRoot = await fetch(`${baseUrl}/`, {
      headers: { Cookie: cookieHeader(shopJar) },
      redirect: "manual",
    });
    assert.equal(pendingRoot.status, 302);
    assert.equal(pendingRoot.headers.get("location"), "/access/pending");

    const pendingJs = await fetch(`${baseUrl}/app.js`, {
      headers: { Cookie: cookieHeader(shopJar) },
    });
    assert.equal(pendingJs.status, 404);

    const pendingStatus = await (await fetch(`${baseUrl}/api/device-access/status`, {
      headers: { Cookie: cookieHeader(shopJar) },
    })).json();
    assert.equal(pendingStatus.status, "pending");
    assert.match(pendingStatus.verificationCode, /^\d{2}-\d{2}$/);

    // Admin sees pending device and approves it.
    const listBeforeApprove = await (await fetch(`${baseUrl}/api/users/devices`, {
      headers: { Cookie: cookieHeader(adminJar) },
    })).json();
    assert.equal(listBeforeApprove.pendingDevices.length, 1);
    const pendingDevice = listBeforeApprove.pendingDevices[0];
    assert.equal(pendingDevice.verificationCode, pendingStatus.verificationCode);

    const approveRes = await fetch(`${baseUrl}/api/users/devices/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ id: pendingDevice.id, label: "ПК Касса Магазин", boundUserId: null }),
    });
    assert.equal(approveRes.status, 200);

    // Shop PC now gets 200 OK on / and status === "approved"!
    const approvedStatus = await (await fetch(`${baseUrl}/api/device-access/status`, {
      headers: { Cookie: cookieHeader(shopJar) },
    })).json();
    assert.equal(approvedStatus.status, "approved");

    const shopIndex = await fetch(`${baseUrl}/`, {
      headers: { Cookie: cookieHeader(shopJar) },
    });
    assert.equal(shopIndex.status, 200);

    // 7. Persistence across server restart (AES-256-GCM encrypted request token & devices).
    await restart();
    const afterRestartStranger = await fetch(`${baseUrl}/`);
    assert.equal(afterRestartStranger.status, 404);
    const afterRestartIvan = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: cookieHeader(ivanJar) },
    });
    assert.equal(afterRestartIvan.status, 200);
    assert.equal((await afterRestartIvan.json()).user.fio, "Иванов Иван");

    // 8. Emergency env master link immediately enrolls a brand-new admin browser!
    const recoveryJar = new Map();
    const masterOpen = await fetch(`${baseUrl}/access/${envMasterToken}`, { redirect: "manual" });
    assert.equal(masterOpen.status, 302);
    mergeCookies(recoveryJar, masterOpen);
    const recoveryHome = await fetch(`${baseUrl}/`, { headers: { Cookie: cookieHeader(recoveryJar) } });
    assert.equal(recoveryHome.status, 200);

    // 9. Deleting Иванов Иван automatically revokes his personal bound device!
    const delUserRes = await fetch(`${baseUrl}/api/users`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ id: emp1.id }),
    });
    assert.equal(delUserRes.status, 204);

    const ivanAfterDelete = await fetch(`${baseUrl}/`, {
      headers: { Cookie: cookieHeader(ivanJar) },
    });
    assert.equal(ivanAfterDelete.status, 404);
  });
});
