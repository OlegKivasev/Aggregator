import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { SupplierSessionService } from "../src/backend/application/supplier-session-service.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { SupplierSessionManager } from "../src/backend/session/session-manager.ts";
import { FileSupplierMonitoringStore } from "../src/backend/session/supplier-monitoring-store.ts";
import { SupplierAuthError, SupplierIntegrationError } from "../src/backend/suppliers/errors.ts";
import { MotorDetalApiAdapter } from "../src/backend/suppliers/motordetal/motordetal-api-adapter.ts";
import {
  clearMotorDetalTokenState,
  loadMotorDetalTokenState,
  motorDetalApiRequest,
  setMotorDetalFetchForTest,
  verifyMotorDetalCredentials,
} from "../src/backend/suppliers/motordetal/motordetal-auth.ts";
import { MladovWebAdapter } from "../src/backend/suppliers/mladov/mladov-web-adapter.ts";
import {
  clearMladovStorageState,
  getMladovStorageStateGeneration,
  mergeMladovSetCookies,
  mladovUserAgent,
  readMladovCookieHeader,
  setMladovTestOverrides,
} from "../src/backend/suppliers/mladov/mladov-site-auth.ts";

function makeJwt(expOffsetSeconds) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expOffsetSeconds })).toString("base64url");
  return `${header}.${payload}.sig`;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("MotorDetal deduplicates concurrent refreshes, recovers from failed refresh via sign-in, and handles HTTP 200 auth errors", async () => {
  clearMotorDetalTokenState();
  const credentials = { login: "shop@example.com", password: "secret" };
  let refreshCalls = 0;
  let signInCalls = 0;
  let productCalls = 0;
  let initCalls = 0;
  let activeAccess = makeJwt(-300); // expired initially
  let refreshShouldFail = false;

  setMotorDetalFetchForTest(async (input, init) => {
    const url = String(input);
    const authHeader = new Headers(init?.headers).get("Authorization");
    if (url.endsWith("/api/v1/sign-in/")) {
      signInCalls += 1;
      activeAccess = makeJwt(3600);
      return jsonResponse({
        success: true,
        data: { access: { token: activeAccess }, refresh: { token: `ref-signin-${signInCalls}` } },
      });
    }
    if (url.endsWith("/api/v1/refresh/")) {
      refreshCalls += 1;
      await new Promise((r) => setTimeout(r, 25));
      if (refreshShouldFail) {
        return jsonResponse({ success: false, message: "Refresh token expired" }, 400);
      }
      activeAccess = makeJwt(3600);
      return jsonResponse({
        success: true,
        data: { access: { token: activeAccess }, refresh: { token: `ref-${refreshCalls}` } },
      });
    }
    if (url.endsWith("/api/v1/init")) {
      initCalls += 1;
      return jsonResponse({ success: true, data: { user: { customerGroupId: 7 } } });
    }
    if (url.includes("/api/v1/product/filter")) {
      productCalls += 1;
      if (authHeader !== `Bearer ${activeAccess}`) {
        return jsonResponse({ success: false, message: "Токен истек" }, 200);
      }
      return jsonResponse({
        success: true,
        data: {
          content: [{
            syncUid: "u1",
            articul: "W712/75",
            manufacturerHeader: "MANN",
            fullHeader: "Фильтр масляный",
            prices: [{ price: 500, quantity: 4, warehouseGroupId: 1, warehouseGroupShortHeader: "Склад" }],
          }],
        },
      });
    }
    if (url.includes("/api/v1/delivery-date/")) {
      return jsonResponse({ success: true, data: [] });
    }
    return jsonResponse({ success: false }, 404);
  });

  try {
    // 1. Seed initial expired token via verify -> then force expired token on disk
    const initial = await verifyMotorDetalCredentials(credentials);
    assert.equal(initial.authorized, true);
    assert.equal(signInCalls, 1);

    // 2. Concurrent requests with expired access token must share a single refresh call
    const sessionManager = new SupplierSessionManager();
    sessionManager.setMotorDetalCredentials(credentials);
    sessionManager.markAuthorized("motordetal");
    const adapter = new MotorDetalApiAdapter();

    // Force an HTTP 200 auth failure on first product/filter call by rotating server-side activeAccess
    activeAccess = "server-rotated-token";
    const resultsA = [];
    const resultsB = [];
    await Promise.all([
      adapter.search({ article: "W712/75" }, { signal: new AbortController().signal, timeoutMs: 5000 }, (r) => resultsA.push(r), sessionManager),
      adapter.search({ article: "W712/75" }, { signal: new AbortController().signal, timeoutMs: 5000 }, (r) => resultsB.push(r), sessionManager),
    ]);
    assert.equal(resultsA.length, 1);
    assert.equal(resultsB.length, 1);
    assert.equal(refreshCalls, 1, "Concurrent auth failures must trigger only one refresh call");

    // 3. Second search reuses cached init without another /init HTTP round-trip
    const initCallsBefore = initCalls;
    const resultsC = [];
    await adapter.search({ article: "W712/75" }, { signal: new AbortController().signal, timeoutMs: 5000 }, (r) => resultsC.push(r), sessionManager);
    assert.equal(resultsC.length, 1);
    assert.equal(initCalls, initCallsBefore, "Cached init must avoid extra /init HTTP call");

    // 4. Refresh failure (HTTP 400) automatically falls back to sign-in with saved credentials
    refreshShouldFail = true;
    activeAccess = "external-browser-login-invalidated-token";
    const signInBefore = signInCalls;
    const resultsD = [];
    await adapter.search({ article: "W712/75" }, { signal: new AbortController().signal, timeoutMs: 5000 }, (r) => resultsD.push(r), sessionManager);
    assert.equal(resultsD.length, 1);
    assert.equal(signInCalls, signInBefore + 1, "Failed refresh must fall back to sign-in");
    assert.equal(loadMotorDetalTokenState()?.accessToken, activeAccess);

    // 5. Missing token file on disk recovers via sign-in when credentials are stored
    clearMotorDetalTokenState();
    const signInBeforeMissing = signInCalls;
    const data = await motorDetalApiRequest("init", undefined, new AbortController().signal, credentials);
    assert.ok(data);
    assert.equal(signInCalls, signInBeforeMissing + 1);

    // 6. Transient 503 throws SupplierIntegrationError, NOT SupplierAuthError (never wipes credentials)
    setMotorDetalFetchForTest(async () => jsonResponse({ success: false, message: "Service Unavailable" }, 503));
    await assert.rejects(
      () => motorDetalApiRequest("init", undefined, new AbortController().signal, credentials),
      (err) => err instanceof SupplierIntegrationError && !(err instanceof SupplierAuthError),
    );
  } finally {
    setMotorDetalFetchForTest(null);
    clearMotorDetalTokenState();
  }
});

test("Mladov deduplicates concurrent re-logins, uses consistent User-Agent, retries ajax login form, and ignores 503 as auth error", async () => {
  clearMladovStorageState();
  const credentials = { login: "mladov-user", password: "mladov-password" };
  let reloginCalls = 0;
  let accountChecks = 0;
  let ajaxCalls = 0;
  let validCookie = "PHPSESSID=expired-1";
  let returnLoginFormOnceOnAjax = false;
  let forceServer503 = false;
  const seenUserAgents = new Set();

  setMladovTestOverrides({
    relogin: async (_creds, expectedGeneration) => {
      reloginCalls += 1;
      await new Promise((r) => setTimeout(r, 25));
      validCookie = `PHPSESSID=fresh-${reloginCalls}`;
      return mergeMladovSetCookies([`${validCookie}; path=/`], expectedGeneration);
    },
    http: async (url, options) => {
      seenUserAgents.add(options.headers?.["User-Agent"]);
      if (forceServer503) {
        return { status: 503, body: "", rawBody: Buffer.from("Service Unavailable"), setCookie: [], contentType: "text/html" };
      }
      if (url.pathname === "/account.php") {
        accountChecks += 1;
        if (options.cookie === validCookie && validCookie.startsWith("PHPSESSID=fresh-")) {
          return {
            status: 200,
            body: "",
            rawBody: Buffer.from('<a href="logout.php">Выход</a>'),
            setCookie: ["PHPSESSID=fresh-1; path=/"],
            contentType: "text/html; charset=windows-1251",
          };
        }
        return { status: 302, body: "", rawBody: Buffer.alloc(0), setCookie: [], contentType: "text/html" };
      }
      if (url.pathname === "/ajaxshop3.php") {
        ajaxCalls += 1;
        if (returnLoginFormOnceOnAjax) {
          returnLoginFormOnceOnAjax = false;
          return {
            status: 200,
            body: "",
            rawBody: Buffer.from('<form><input name="username"><input name="userpassword"></form>'),
            setCookie: [],
            contentType: "text/html; charset=windows-1251",
          };
        }
        return {
          status: 200,
          body: "",
          rawBody: Buffer.from("<h3>Точных совпадений артикула не найдено</h3>"),
          setCookie: [`${validCookie}; path=/`],
          contentType: "text/html; charset=windows-1251",
        };
      }
      return { status: 404, body: "", rawBody: Buffer.alloc(0), setCookie: [], contentType: "text/plain" };
    },
  });

  try {
    const sessionManager = new SupplierSessionManager();
    sessionManager.setMladovCredentials(credentials);
    sessionManager.markAuthorized("mladov");
    const adapter = new MladovWebAdapter();

    // 1. Seed expired cookie and run 3 concurrent searches -> must share ONE single-flight relogin
    mergeMladovSetCookies(["PHPSESSID=expired-1; path=/"], getMladovStorageStateGeneration());
    await Promise.all([
      adapter.search({ article: "W712/75" }, { signal: new AbortController().signal, timeoutMs: 5000 }, () => {}, sessionManager),
      adapter.search({ article: "OC90" }, { signal: new AbortController().signal, timeoutMs: 5000 }, () => {}, sessionManager),
      adapter.search({ article: "OC47" }, { signal: new AbortController().signal, timeoutMs: 5000 }, () => {}, sessionManager),
    ]);
    assert.equal(reloginCalls, 1, "Concurrent expired sessions must perform only one re-login");
    assert.equal(readMladovCookieHeader(), "PHPSESSID=fresh-1");
    assert.deepEqual([...seenUserAgents], [mladovUserAgent]);

    // 2. Subsequent search with valid cookie performs 0 re-logins
    await adapter.search({ article: "W712/75" }, { signal: new AbortController().signal, timeoutMs: 5000 }, () => {}, sessionManager);
    assert.equal(reloginCalls, 1);
    assert.ok(accountChecks >= 4);
    assert.equal(ajaxCalls, 4);

    // 3. Login form returned mid-search by ajaxshop3.php retries re-login once and succeeds
    returnLoginFormOnceOnAjax = true;
    await adapter.search({ article: "W712/75" }, { signal: new AbortController().signal, timeoutMs: 5000 }, () => {}, sessionManager);
    assert.equal(reloginCalls, 2);
    assert.equal(readMladovCookieHeader(), "PHPSESSID=fresh-2");

    // 4. Transient 503 throws SupplierIntegrationError, NOT SupplierAuthError
    forceServer503 = true;
    await assert.rejects(
      () => adapter.search({ article: "W712/75" }, { signal: new AbortController().signal, timeoutMs: 5000 }, () => {}, sessionManager),
      (err) => err instanceof SupplierIntegrationError && !(err instanceof SupplierAuthError),
    );
  } finally {
    setMladovTestOverrides(null);
    clearMladovStorageState();
  }
});

test("supplier monitoring distinguishes manual logout from auth drop, persists across restarts, and is admin-only via HTTP", async () => {
  const dir = await mkdtemp(join(tmpdir(), "supplier-monitoring-"));
  const previousDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  const monitoringPath = join(dir, "supplier-monitoring.json");

  try {
    const store = new FileSupplierMonitoringStore(monitoringPath);
    const sessions = new SupplierSessionManager();
    const noop = () => {};
    const service = new SupplierSessionService([], sessions, {
      verifyRosskoApiCredentials: async () => {},
      verifyArmtekCredentials: async () => "ok",
      verifyPartKomApiCredentials: async () => {},
      verifyStpartsApiCredentials: async () => {},
      verifyAutopiterCredentials: async () => "cookie",
      verifyForumAutoCredentials: async () => {},
      verifyMotorDetalCredentials: async () => ({ authorized: true }),
      verifyMladovCredentials: async () => ({ authorized: true }),
      clearRosskoApiState: noop,
      clearArmtekApiAccountState: noop,
      clearMotorDetalTokenState: noop,
      clearMladovStorageState: noop,
    }, null, store);

    // Connect STParts and MotorDetal -> both become monitored
    await service.authorizeStparts({ login: "s", password: "p" }, new AbortController().signal);
    await service.authorizeMotorDetal({ login: "m@example.com", password: "p" }, new AbortController().signal);
    assert.equal(sessions.getSession("stparts").monitored, true);
    assert.equal(sessions.getSession("motordetal").monitored, true);

    // Manual logout of STParts -> monitored=false, authLost=false (no warning!)
    service.logoutStparts();
    assert.equal(sessions.getSession("stparts").authorized, false);
    assert.equal(sessions.getSession("stparts").monitored, false);
    assert.equal(sessions.getSession("stparts").authLost, false);

    // Automatic auth drop on MotorDetal -> monitored=true, authLost=true (triggers warning!)
    service.disconnectSupplier("motordetal");
    assert.equal(sessions.getSession("motordetal").authorized, false);
    assert.equal(sessions.getSession("motordetal").monitored, true);
    assert.equal(sessions.getSession("motordetal").authLost, true);

    // Persisted store preserves exact state across restart
    const reloaded = new FileSupplierMonitoringStore(monitoringPath);
    assert.deepEqual(reloaded.get("stparts"), { monitored: false, authLost: false });
    assert.deepEqual(reloaded.get("motordetal"), { monitored: true, authLost: true });

    // HTTP PUT /api/suppliers/:supplier/monitoring requires admin and updates state
    const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass");
    const server = createAggregatorServer({
      application: {
        listSupplierSessions: () => service.listSupplierSessions(),
        setSupplierMonitoring: (supplier, monitored) => service.setSupplierMonitoring(supplier, monitored),
        streamSearch: async () => {},
      },
      publicDir: resolve("src/frontend"),
      auth,
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;

    try {
      const loginAdmin = await fetch(`${origin}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fio: "Администратор", password: "admin-pass" }),
      });
      const adminCookie = loginAdmin.headers.get("set-cookie").split(";")[0];

      // Create employee user
      const createEmp = await fetch(`${origin}/api/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ fio: "Сотрудник", password: "emp-pass", permissions: ["markup"] }),
      });
      assert.equal(createEmp.status, 201);

      const loginEmp = await fetch(`${origin}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fio: "Сотрудник", password: "emp-pass" }),
      });
      const empCookie = loginEmp.headers.get("set-cookie").split(";")[0];

      // Employee is forbidden from changing monitoring
      const empPut = await fetch(`${origin}/api/suppliers/motordetal/monitoring`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: empCookie },
        body: JSON.stringify({ monitored: false }),
      });
      assert.equal(empPut.status, 403);

      // Admin silences MotorDetal warning -> monitored=false, authLost=false
      const adminPut = await fetch(`${origin}/api/suppliers/motordetal/monitoring`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ monitored: false }),
      });
      assert.equal(adminPut.status, 200);
      const body = await adminPut.json();
      assert.equal(body.session.monitored, false);
      assert.equal(body.session.authLost, false);

      // Invalid payload returns 400; unknown supplier returns 404
      const badBody = await fetch(`${origin}/api/suppliers/motordetal/monitoring`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ monitored: "yes" }),
      });
      assert.equal(badBody.status, 400);

      const unknownSupplier = await fetch(`${origin}/api/suppliers/unknown/monitoring`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ monitored: true }),
      });
      assert.equal(unknownSupplier.status, 404);
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  } finally {
    if (previousDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousDb;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  }
});
