import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { formatDeviceHardwareSummary } from "../src/backend/auth/device-access-gate.ts";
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

  const createPair = async () => {
    const auth = new UserAuthService(dbPath, "Администратор", "admin-pass-123", () => nowMs, encryptionKey);
    const server = createAggregatorServer({
      application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
      publicDir: resolve("src/frontend"),
      auth,
    });
    await new Promise((res, rej) => {
      server.once("error", rej);
      server.listen(0, "127.0.0.1", res);
    });
    const boundPort = server.address().port;
    return {
      auth,
      server,
      baseUrl: `http://127.0.0.1:${boundPort}`,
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

test("formatDeviceHardwareSummary extracts phone brand and model across Android Client Hints, Android UA, and Apple iPhone/iPad", () => {
  // Samsung via Client Hints (frozen Android 10; K UA)
  assert.equal(
    formatDeviceHardwareSummary({
      userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      model: "SM-S928B",
      platform: "Android",
      platformVersion: "14.0.0",
    }),
    "Samsung Galaxy S24 Ultra (SM-S928B) · Android 14 · Chrome",
  );

  // Xiaomi alphanumeric model code + Yandex Browser
  assert.equal(
    formatDeviceHardwareSummary({
      userAgent: "Mozilla/5.0 (Linux; arm_64; Android 14; 23127PN0CG) AppleWebKit/537.36 Chrome/128.0 YaBrowser/24.10.1 Mobile Safari/537.36",
    }),
    "Xiaomi / Redmi (23127PN0CG) · Android 14 · Яндекс.Браузер",
  );

  // Apple iPhone with screen dimensions + iOS version
  assert.equal(
    formatDeviceHardwareSummary({
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
      screenWidth: 393,
      screenHeight: 852,
      pixelRatio: 3,
    }),
    "Apple iPhone 14 Pro / 15 / 15 Pro / 16 · iOS 18.2 · Safari",
  );

  // Apple iPhone 16 Pro Max
  assert.equal(
    formatDeviceHardwareSummary({
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1",
      screenWidth: 440,
      screenHeight: 956,
      pixelRatio: 3,
    }),
    "Apple iPhone 16 Pro Max · iOS 18.1 · Safari",
  );
});

test("stealth device gate hides routes behind 404, supports multi-user computers, upgrades phone brand/model, and preserves 1C", async () => {
  const envMasterToken = randomBytes(32).toString("base64url");
  await withGateServer({ envMasterToken }, async (ctx) => {
    const adminJar = new Map();

    // 1. Admin logs in before enabling stealth mode.
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(loginRes.status, 200);
    mergeCookies(adminJar, loginRes);

    // Create three employees to test multi-user shared computer (2 allowed, 1 denied).
    const createEmp = async (fio, password) => {
      const r = await fetch(`${ctx.baseUrl}/api/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
        body: JSON.stringify({ fio, password, permissions: ["markup"] }),
      });
      assert.equal(r.status, 201);
      return (await r.json()).user;
    };
    const emp1 = await createEmp("Иванов Иван", "ivan-password");
    const emp2 = await createEmp("Петров Пётр", "petr-password");
    await createEmp("Сидоров Сергей", "sidor-password");

    // 2. Enable stealth device gate — admin's current device is auto-enrolled!
    const enableRes = await fetch(`${ctx.baseUrl}/api/users/devices/config`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(enableRes.status, 200);
    mergeCookies(adminJar, enableRes);
    assert.ok(adminJar.get("aggregator_device"));
    const snap = await enableRes.json();
    assert.equal(snap.config.enabled, true);
    assert.equal(snap.approvedDevices.length, 1);
    assert.equal(snap.approvedDevices[0].isCurrent, true);

    // 3. Unapproved stranger gets identical stealth 404 on every route including client-hint.
    for (const probePath of [
      "/",
      "/index.html",
      "/app.js",
      "/api/health",
      "/api/auth/users",
      "/access/pending",
      "/api/device-access/status",
      "/access/wrong-token-that-is-long-enough-1234567890",
    ]) {
      const res = await fetch(`${ctx.baseUrl}${probePath}`, { redirect: "manual" });
      assert.equal(res.status, 404, `Expected 404 for ${probePath}`);
      assert.equal(await res.text(), "Not Found");
      assert.equal(res.headers.get("set-cookie"), null);
    }
    const hintProbe = await fetch(`${ctx.baseUrl}/api/device-access/client-hint`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "SM-S928B" }),
    });
    assert.equal(hintProbe.status, 404);

    // 4. 1C integration route continues working with Bearer secret without any device cookie!
    const onecRes = await fetch(`${ctx.baseUrl}/api/integration/1c/repairs/status`, {
      headers: { Authorization: "Bearer onec-secret-token-test-1234567890-abcdef" },
    });
    assert.equal(onecRes.status, 200);
    assert.equal((await onecRes.json()).ready, true);

    // 5. Personal phone bound strictly to Иванов Иван (1 user) + Android Client Hints model detection!
    const personalInviteRes = await fetch(`${ctx.baseUrl}/api/users/devices/invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ label: "", boundUserIds: [emp1.id], ttlMinutes: 60 }),
    });
    assert.equal(personalInviteRes.status, 201);
    const { token: personalToken } = await personalInviteRes.json();

    const ivanPhoneJar = new Map();
    const samsungUa = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    const openPersonal = await fetch(`${ctx.baseUrl}/access/${personalToken}`, {
      method: "POST",
      redirect: "manual",
      headers: {
        "User-Agent": samsungUa,
        "Sec-CH-UA-Model": "\"SM-A556E\"",
        "Sec-CH-UA-Platform": "\"Android\"",
        "Sec-CH-UA-Platform-Version": "\"14.0.0\"",
      },
    });
    assert.equal(openPersonal.status, 303);
    mergeCookies(ivanPhoneJar, openPersonal);

    // Verify phone brand & model recorded in admin snapshot!
    const afterSamsungSnap = await (await fetch(`${ctx.baseUrl}/api/users/devices`, {
      headers: { Cookie: cookieHeader(adminJar) },
    })).json();
    const samsungDevice = afterSamsungSnap.approvedDevices.find((d) => !d.isCurrent);
    assert.equal(samsungDevice.deviceInfo, "Samsung Galaxy A55 (SM-A556E) · Android 14 · Chrome");

    // 6. Multi-account shared computer bound to BOTH Иванов Иван AND Петров Пётр (excluding Сидоров Сергей)!
    const requestToken = snap.config.requestToken;
    const sharedPcJar = new Map();
    const reqOpen = await fetch(`${ctx.baseUrl}/access/${requestToken}`, { method: "POST", redirect: "manual" });
    assert.equal(reqOpen.status, 303);
    mergeCookies(sharedPcJar, reqOpen);

    const pendingSnap = await (await fetch(`${ctx.baseUrl}/api/users/devices`, {
      headers: { Cookie: cookieHeader(adminJar) },
    })).json();
    const pendingDevice = pendingSnap.pendingDevices[0];

    const approveSharedRes = await fetch(`${ctx.baseUrl}/api/users/devices/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({
        id: pendingDevice.id,
        label: "Общий ПК Магазин",
        boundUserIds: [emp1.id, emp2.id],
      }),
    });
    assert.equal(approveSharedRes.status, 200);
    const approvedShared = (await approveSharedRes.json()).device;
    assert.deepEqual(approvedShared.boundUserIds, [emp1.id, emp2.id]);

    // On this shared PC, /api/auth/users shows ONLY Иванов Иван and Петров Пётр (NOT Сидоров Сергей!).
    const sharedUsersList = await (await fetch(`${ctx.baseUrl}/api/auth/users`, {
      headers: { Cookie: cookieHeader(sharedPcJar) },
    })).json();
    assert.deepEqual(
      sharedUsersList.users.map((u) => u.fio).sort(),
      ["Иванов Иван", "Петров Пётр"].sort(),
    );

    // Both Иванов Иван AND Петров Пётр can log in on this shared PC!
    for (const [fio, password] of [["Иванов Иван", "ivan-password"], ["Петров Пётр", "petr-password"]]) {
      const r = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader(sharedPcJar) },
        body: JSON.stringify({ fio, password }),
      });
      assert.equal(r.status, 200, `${fio} should be allowed on shared PC`);
    }

    // Сидоров Сергей is blocked with 403 on this shared PC!
    const sidorBlocked = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(sharedPcJar) },
      body: JSON.stringify({ fio: "Сидоров Сергей", password: "sidor-password" }),
    });
    assert.equal(sidorBlocked.status, 403);

    // 7. iPhone Safari emergency master link + automatic client-hint upgrade of brand/model & auto-label!
    const iphoneJar = new Map();
    const iphoneUa = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
    const masterOpen = await fetch(`${ctx.baseUrl}/access/${envMasterToken}`, {
      method: "POST",
      redirect: "manual",
      headers: { "User-Agent": iphoneUa },
    });
    assert.equal(masterOpen.status, 303);
    mergeCookies(iphoneJar, masterOpen);

    // Browser sends client-hint with iPhone physical screen metrics (393x852 @3x)
    const hintRes = await fetch(`${ctx.baseUrl}/api/device-access/client-hint`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": iphoneUa,
        Cookie: cookieHeader(iphoneJar),
      },
      body: JSON.stringify({ screenWidth: 393, screenHeight: 852, pixelRatio: 3, maxTouchPoints: 5 }),
    });
    assert.equal(hintRes.status, 200);
    const hintData = await hintRes.json();
    assert.equal(hintData.deviceInfo, "Apple iPhone 14 Pro / 15 / 15 Pro / 16 · iOS 18.2 · Safari");

    const afterIphoneSnap = await (await fetch(`${ctx.baseUrl}/api/users/devices`, {
      headers: { Cookie: cookieHeader(adminJar) },
    })).json();
    const iphoneDev = afterIphoneSnap.approvedDevices.find((d) => d.deviceInfo.includes("Apple iPhone 14 Pro"));
    assert.ok(iphoneDev);
    assert.equal(
      iphoneDev.label,
      "Аварийный доступ администратора (Apple iPhone 14 Pro / 15 / 15 Pro / 16 · iOS 18.2 · Safari)",
    );

    // 8. Persistence across restart + deleting Иванов Иван revokes his personal phone BUT keeps shared PC active for Петров Пётр!
    await ctx.restart();
    const delIvan = await fetch(`${ctx.baseUrl}/api/users`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ id: emp1.id }),
    });
    assert.equal(delIvan.status, 204);

    // Ivan's personal phone is now revoked (404)!
    const ivanPhoneAfterDel = await fetch(`${ctx.baseUrl}/`, {
      headers: { Cookie: cookieHeader(ivanPhoneJar) },
    });
    assert.equal(ivanPhoneAfterDel.status, 404);

    // Shared shop PC stays active for Петров Пётр!
    const petrStillAllowed = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(sharedPcJar) },
      body: JSON.stringify({ fio: "Петров Пётр", password: "petr-password" }),
    });
    assert.equal(petrStillAllowed.status, 200);
  });
});

function getDeviceSetCookieHeader(response) {
  const getSetCookie = response.headers.getSetCookie?.bind(response.headers);
  const rawList = getSetCookie ? getSetCookie() : [response.headers.get("set-cookie")].filter(Boolean);
  return rawList.find((item) => item.startsWith("aggregator_device=")) ?? null;
}

test("approved request-link devices receive a 400-day cookie refresh immediately after approval and survive past 24 hours", async () => {
  const expectedMaxAge = 400 * 24 * 60 * 60;
  await withGateServer({}, async (ctx) => {
    const adminJar = new Map();
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(loginRes.status, 200);
    mergeCookies(adminJar, loginRes);

    const enableRes = await fetch(`${ctx.baseUrl}/api/users/devices/config`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(enableRes.status, 200);
    mergeCookies(adminJar, enableRes);
    const { config } = await enableRes.json();

    // 1. Pending device that is NEVER approved still expires strictly after 24 hours server-side.
    const unapprovedJar = new Map();
    const unapprovedOpen = await fetch(`${ctx.baseUrl}/access/${config.requestToken}`, { method: "POST", redirect: "manual" });
    assert.equal(unapprovedOpen.status, 303);
    const unapprovedSetCookie = getDeviceSetCookieHeader(unapprovedOpen);
    assert.ok(unapprovedSetCookie?.includes(`Max-Age=${expectedMaxAge}`));
    mergeCookies(unapprovedJar, unapprovedOpen);

    // 2. Second device opens request link, admin approves it 1 hour later.
    const workerJar = new Map();
    const workerOpen = await fetch(`${ctx.baseUrl}/access/${config.requestToken}`, { method: "POST", redirect: "manual" });
    assert.equal(workerOpen.status, 303);
    mergeCookies(workerJar, workerOpen);

    ctx.advanceMs(60 * 60 * 1000); // +1 hour

    const pendingSnap = await (await fetch(`${ctx.baseUrl}/api/users/devices`, {
      headers: { Cookie: cookieHeader(adminJar) },
    })).json();
    // Find specifically the second device via status check.
    const statusBeforeApprove = await (await fetch(`${ctx.baseUrl}/api/device-access/status`, {
      headers: { Cookie: cookieHeader(workerJar) },
    })).json();
    const targetPending = pendingSnap.pendingDevices.find((d) => d.verificationCode === statusBeforeApprove.verificationCode);
    assert.ok(targetPending);

    const approveRes = await fetch(`${ctx.baseUrl}/api/users/devices/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ id: targetPending.id, label: "ПК Менеджера" }),
    });
    assert.equal(approveRes.status, 200);

    // First poll to /api/device-access/status after approval refreshes the cookie to 400 days!
    const statusAfterApprove = await fetch(`${ctx.baseUrl}/api/device-access/status`, {
      headers: { Cookie: cookieHeader(workerJar) },
    });
    assert.equal(statusAfterApprove.status, 200);
    const refreshedHeader = getDeviceSetCookieHeader(statusAfterApprove);
    assert.ok(refreshedHeader?.includes(`Max-Age=${expectedMaxAge}`), `Expected 400d Set-Cookie on approval, got: ${refreshedHeader}`);
    mergeCookies(workerJar, statusAfterApprove);

    // Subsequent immediate request does NOT redundantly re-send Set-Cookie.
    const nextReq = await fetch(`${ctx.baseUrl}/`, {
      headers: { Cookie: cookieHeader(workerJar) },
    });
    assert.equal(nextReq.status, 200);
    assert.equal(getDeviceSetCookieHeader(nextReq), null);

    // Advance +24 hours from start: unapproved device expires (404), approved device still works (200) and slides forward!
    ctx.advanceMs(24 * 60 * 60 * 1000);
    const expiredUnapproved = await fetch(`${ctx.baseUrl}/api/device-access/status`, {
      headers: { Cookie: cookieHeader(unapprovedJar) },
    });
    assert.equal(expiredUnapproved.status, 404);

    const workerAfter24h = await fetch(`${ctx.baseUrl}/`, {
      headers: { Cookie: cookieHeader(workerJar) },
    });
    assert.equal(workerAfter24h.status, 200);
    const slidingHeader = getDeviceSetCookieHeader(workerAfter24h);
    assert.ok(slidingHeader?.includes(`Max-Age=${expectedMaxAge}`), "Expected 400d sliding renewal after 24h");

    // 3. Legacy device approved before this fix (cookie_renewed_at_ms IS NULL in DB after restart)
    // gets an automatic 400-day Set-Cookie on its very first request after server restart!
    ctx.auth.database.prepare("UPDATE aggregator_trusted_devices SET cookie_renewed_at_ms = NULL WHERE id = ?").run(targetPending.id);
    await ctx.restart();

    const firstReqAfterUpgrade = await fetch(`${ctx.baseUrl}/`, {
      headers: { Cookie: cookieHeader(workerJar) },
    });
    assert.equal(firstReqAfterUpgrade.status, 200);
    const upgradedHeader = getDeviceSetCookieHeader(firstReqAfterUpgrade);
    assert.ok(upgradedHeader?.includes(`Max-Age=${expectedMaxAge}`), "Expected immediate 400d cookie upgrade for legacy approved device");
  });
});

test("link preview bots, HEAD, prefetch, and plain GET on /access/<token> never create pending devices or consume one-time invites", async () => {
  const envMasterToken = randomBytes(32).toString("base64url");
  await withGateServer({ envMasterToken }, async (ctx) => {
    const adminJar = new Map();
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(loginRes.status, 200);
    mergeCookies(adminJar, loginRes);

    const enableRes = await fetch(`${ctx.baseUrl}/api/users/devices/config`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(enableRes.status, 200);
    mergeCookies(adminJar, enableRes);
    const { config } = await enableRes.json();

    const inviteRes = await fetch(`${ctx.baseUrl}/api/users/devices/invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(adminJar) },
      body: JSON.stringify({ label: "Телефон менеджера", ttlMinutes: 60 }),
    });
    assert.equal(inviteRes.status, 201);
    const { token: inviteToken } = await inviteRes.json();

    // Known messenger preview bots, HEAD, and prefetch requests all get stealth 404.
    const botProbes = [
      { method: "HEAD", headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64)" } },
      { method: "GET", headers: { "User-Agent": "TelegramBot (like TwitterBot)" } },
      { method: "GET", headers: { "User-Agent": "WhatsApp/2.24.10 A" } },
      { method: "GET", headers: { "User-Agent": "vkShare; +https://vk.com/dev/Share" } },
      { method: "GET", headers: { "User-Agent": "curl/8.5.0" } },
      { method: "GET", headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64)", Purpose: "prefetch" } },
      { method: "GET", headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64)", "Sec-Purpose": "prefetch;prerender" } },
    ];
    for (const token of [config.requestToken, inviteToken, envMasterToken]) {
      for (const probe of botProbes) {
        const res = await fetch(`${ctx.baseUrl}/access/${token}`, {
          method: probe.method,
          headers: probe.headers,
          redirect: "manual",
        });
        assert.equal(res.status, 404, `Expected 404 for ${probe.method} ${JSON.stringify(probe.headers)}`);
        assert.equal(res.headers.get("set-cookie"), null);
      }
    }

    // Even an unknown Linux link-previewer doing a plain GET receives a confirmation HTML page and creates 0 devices!
    for (const token of [config.requestToken, inviteToken, envMasterToken]) {
      const getRes = await fetch(`${ctx.baseUrl}/access/${token}`, {
        headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
        redirect: "manual",
      });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.headers.get("set-cookie"), null);
      const html = await getRes.text();
      assert.match(html, /id="gate-confirm-btn"/);
      assert.match(html, /method="POST"/);
    }

    // Cross-site POST is rejected with 404.
    const crossSitePost = await fetch(`${ctx.baseUrl}/access/${config.requestToken}`, {
      method: "POST",
      headers: { "Sec-Fetch-Site": "cross-site" },
      redirect: "manual",
    });
    assert.equal(crossSitePost.status, 404);

    // Zero phantom pending devices and zero extra approved devices were created!
    const snap = await (await fetch(`${ctx.baseUrl}/api/users/devices`, {
      headers: { Cookie: cookieHeader(adminJar) },
    })).json();
    assert.equal(snap.pendingDevices.length, 0);
    assert.equal(snap.approvedDevices.length, 1); // only admin's own device
    assert.equal(snap.activeInvites.length, 1);   // one-time invite is still intact!

    // Real user clicking the button (POST) successfully redeems the untouched one-time invite!
    const realUserJar = new Map();
    const redeem = await fetch(`${ctx.baseUrl}/access/${inviteToken}`, {
      method: "POST",
      redirect: "manual",
      headers: { "Sec-Fetch-Site": "same-origin" },
    });
    assert.equal(redeem.status, 303);
    assert.equal(redeem.headers.get("location"), "/");
    mergeCookies(realUserJar, redeem);
    assert.ok(realUserJar.get("aggregator_device"));
  });
});
