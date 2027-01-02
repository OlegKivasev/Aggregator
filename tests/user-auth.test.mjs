import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

const integrationSecret = "user-auth-test-integration-secret-32-bytes";

async function withServer(check, application = { streamSearch: async () => {}, listSupplierSessions: () => [] }) {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-user-auth-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-password-123");
  const server = createAggregatorServer({
    application,
    publicDir: resolve("src/frontend"), auth,
  });
  await new Promise((resolvePromise, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolvePromise); });
  try {
    await check(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(directory, { recursive: true, force: true });
  }
}

async function login(baseUrl, fio, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fio, password }),
  });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";", 1)[0];
}

test("default administrator creates a restricted user and repair cards are filtered by responsible FIO", async () => {
  await withServer(async (baseUrl) => {
    const adminCookie = await login(baseUrl, "Администратор", "admin-password-123");
    const restartedAuth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-password-123");
    try {
      const restored = restartedAuth.currentUser({ headers: { cookie: adminCookie } });
      assert.equal(restored?.fio, "Администратор");
    } finally {
      restartedAuth.close();
    }
    const created = await fetch(`${baseUrl}/api/users`, {
      method: "POST", headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Иванов Иван Иванович", password: "user-password-123", permissions: ["repairs"] }),
    });
    assert.equal(created.status, 201);
    const rejectedTestPermission = await fetch(`${baseUrl}/api/users`, {
      method: "POST", headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Тестовый Пользователь", password: "test-password-123", permissions: ["testRepairs"] }),
    });
    assert.equal(rejectedTestPermission.status, 400);
    const loginUsers = await fetch(`${baseUrl}/api/auth/users`);
    assert.equal(loginUsers.status, 200);
    assert.deepEqual((await loginUsers.json()).users, [
      { fio: "Иванов Иван Иванович" },
    ]);

    const put = async (documentId, responsibleFio) => fetch(`${baseUrl}/api/integration/1c/repairs`, {
      method: "POST", headers: { Authorization: `Bearer ${integrationSecret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ documentId, number: documentId, date: "2026-11-09T10:00:00", vehicleName: "Автомобиль", status: "В работе", responsibleFio }),
    });
    assert.equal((await put("12345678-abcd-1234-abcd-123456789abc", "Иванов Иван Иванович")).status, 200);
    assert.equal((await put("12345678-abcd-1234-abcd-123456789abd", "Петров Петр Петрович")).status, 200);

    const userCookie = await login(baseUrl, "Иванов Иван Иванович", "user-password-123");
    const repairs = await fetch(`${baseUrl}/api/repairs`, { headers: { Cookie: userCookie } });
    assert.equal(repairs.status, 200);
    assert.deepEqual((await repairs.json()).repairs.map((repair) => repair.responsibleFio), ["Иванов Иван Иванович"]);
    assert.equal((await fetch(`${baseUrl}/api/repairs?testPlatform=true`, { headers: { Cookie: userCookie } })).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/repairs?testPlatform=false`, { headers: { Cookie: userCookie } })).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/applicability/saved-articles`, { headers: { Cookie: userCookie } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/users`, { headers: { Cookie: userCookie } })).status, 403);

    const allRepairs = await fetch(`${baseUrl}/api/repairs`, { headers: { Cookie: adminCookie } });
    assert.equal(allRepairs.status, 200);
    assert.equal((await allRepairs.json()).repairs.length, 2);
  });
});

test("positions stay optional and administrators can manage and assign them without changing access permissions", async () => {
  await withServer(async (baseUrl) => {
    const admin = await login(baseUrl, "Администратор", "admin-password-123");
    const request = (path, method = "GET", data, cookie = admin) => fetch(`${baseUrl}${path}`, {
      method, headers: { Cookie: cookie, "Content-Type": "application/json" }, ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const path = "/api/users/positions";
    const input = { name: "Механик", hideArticle: true, hideBrand: false };
    const create = await request(path, "POST", input);
    assert.equal(create.status, 201);
    const { position } = await create.json();
    assert.equal((await request(path, "POST", { ...input, name: "  МЕХАНИК " })).status, 409);
    const credentials = { fio: "Механик смены", password: "staff-password-123", permissions: ["repairs"] };
    const created = await request("/api/users", "POST", { ...credentials, positionId: position.id });
    assert.equal(created.status, 201);
    const { user } = await created.json();
    const staff = await login(baseUrl, credentials.fio, credentials.password);
    assert.equal((await request(path, "GET", undefined, staff)).status, 403);
    assert.equal((await request(path, "PATCH", { ...position, hideBrand: true }, staff)).status, 403);
    assert.equal((await request(path, "DELETE", { id: position.id })).status, 409);
    assert.equal((await request(path, "PATCH", { ...position, hideBrand: true })).status, 200);
    const session = async () => (await (await request("/api/auth/session", "GET", undefined, staff)).json()).user;
    assert.deepEqual((await session()).repairVisibility, { hideArticle: true, hideBrand: true });
    assert.deepEqual((await session()).permissions, ["repairs"]);
    const editUser = { id: user.id, fio: user.fio, permissions: user.permissions };
    assert.equal((await request("/api/users", "PATCH", editUser)).status, 200);
    assert.equal((await session()).positionId, position.id);
    assert.equal((await request("/api/users", "PATCH", { ...editUser, positionId: null })).status, 200);
    assert.equal((await session()).positionId, undefined);
    assert.equal((await session()).repairVisibility, undefined);
    assert.equal((await request(path, "DELETE", { id: position.id })).status, 204);
  });
});

test("serves the login page before authentication while protecting API routes", async () => {
  await withServer(async (baseUrl) => {
    const page = await fetch(`${baseUrl}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="auth-screen"/);

    const protectedResponse = await fetch(`${baseUrl}/api/repairs`);
    assert.equal(protectedResponse.status, 401);
  });
});

test("pricing users share saved markup rules and invalid or unauthorized writes leave them intact", async () => {
  await withServer(async (baseUrl) => {
    const url = `${baseUrl}/api/ui-preferences/markup`;
    const rules = { mode: "fixed", percent: 40, tiers: [], fallbackPercent: 35 };
    const request = (Cookie, value) => fetch(url, {
      headers: { ...(Cookie ? { Cookie } : {}), "Content-Type": "application/json" },
      ...(value === undefined ? {} : { method: "PUT", body: JSON.stringify(value) }),
    });
    const adminCookie = await login(baseUrl, "Администратор", "admin-password-123");
    for (const [fio, permissions] of [["Проценщик", ["markup"]], ["Механик", ["repairs"]]]) {
      const created = await fetch(`${baseUrl}/api/users`, {
        method: "POST", headers: { Cookie: adminCookie, "Content-Type": "application/json" },
        body: JSON.stringify({ fio, permissions, password: "employee-test-password" }),
      });
      assert.equal(created.status, 201);
    }
    const employeeCookie = await login(baseUrl, "Проценщик", "employee-test-password");
    const mechanicCookie = await login(baseUrl, "Механик", "employee-test-password");
    assert.deepEqual(await (await request(adminCookie)).json(), { rules: null });
    for (const [Cookie, status] of [[null, 401], [mechanicCookie, 403]]) {
      assert.equal((await request(Cookie)).status, status);
      assert.equal((await request(Cookie, rules)).status, status);
    }
    assert.equal((await request(employeeCookie, { ...rules, display: "retail" })).status, 403);
    assert.deepEqual(await (await request(adminCookie, { ...rules, display: "retail" })).json(), { rules });
    assert.equal((await request(adminCookie, { ...rules, percent: 1001 })).status, 400);
    const read = await request(employeeCookie);
    assert.equal(read.headers.get("cache-control"), "no-store");
    assert.deepEqual(await read.json(), { rules });
  });
});

test("pricing employees can read shared supplier status while only admins manage connections", async () => {
  const sessions = [{ supplier: "autopiter", authorized: true, lastCheckedAt: null, lastAuthorizedAt: null }];
  let reads = 0;
  await withServer(async (baseUrl) => {
    assert.equal((await fetch(`${baseUrl}/api/suppliers/sessions`)).status, 401);
    const adminCookie = await login(baseUrl, "Администратор", "admin-password-123");
    for (const [fio, permissions] of [["Проценщик", ["markup"]], ["Механик", ["repairs"]]]) {
      assert.equal((await fetch(`${baseUrl}/api/users`, {
        method: "POST", headers: { Cookie: adminCookie, "Content-Type": "application/json" },
        body: JSON.stringify({ fio, password: "employee-test-password", permissions }),
      })).status, 201);
    }
    const employeeCookie = await login(baseUrl, "Проценщик", "employee-test-password");
    for (const Cookie of [adminCookie, employeeCookie]) {
      const response = await fetch(`${baseUrl}/api/suppliers/sessions`, { headers: { Cookie } });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { sessions });
    }
    const restrictedCookie = await login(baseUrl, "Механик", "employee-test-password");
    assert.equal((await fetch(`${baseUrl}/api/suppliers/sessions`, { headers: { Cookie: restrictedCookie } })).status, 403);
    for (const supplier of ["rossko", "armtek", "part-kom", "stparts", "forum-auto", "autopiter", "motordetal", "mladov"]) {
      for (const action of ["authorize", "logout"]) {
        const response = await fetch(`${baseUrl}/api/suppliers/${supplier}/${action}`, {
          method: "POST", headers: { Cookie: employeeCookie, "Content-Type": "application/json" }, body: "{}",
        });
        assert.equal(response.status, 403);
      }
    }
    assert.equal(reads, 2);
  }, { streamSearch: async () => {}, listSupplierSessions: () => { reads++; return sessions; } });
});

test("only admins can persist a complete user order; invalid or stale orders leave it intact", async () => {
  await withServer(async (baseUrl) => {
    const cookie = await login(baseUrl, "Администратор", "admin-password-123");
    const headers = { Cookie: cookie, "Content-Type": "application/json" };
    const create = async (fio) => {
      const response = await fetch(`${baseUrl}/api/users`, { method: "POST", headers,
        body: JSON.stringify({ fio, password: "order-test-password", permissions: ["repairs"] }) });
      assert.equal(response.status, 201);
      return (await response.json()).user;
    };
    const alpha = await create("Альфа Сотрудник");
    const beta = await create("Бета Сотрудник");
    const list = async () => (await (await fetch(`${baseUrl}/api/users`, { headers })).json()).users;
    const initial = await list();
    const admin = initial.find((user) => user.isAdmin);
    assert.deepEqual(initial.map((user) => user.id), [admin.id, alpha.id, beta.id]);
    const ids = [beta.id, alpha.id, admin.id];
    const put = (payload, customHeaders = headers) => fetch(`${baseUrl}/api/users/order`, {
      method: "PUT", headers: customHeaders, body: JSON.stringify(payload),
    });
    assert.equal((await put({ userIds: ids }, { "Content-Type": "application/json" })).status, 401);
    const employeeCookie = await login(baseUrl, alpha.fio, "order-test-password");
    assert.equal((await put({ userIds: ids }, { Cookie: employeeCookie, "Content-Type": "application/json" })).status, 403);
    assert.equal((await put({ userIds: ids })).status, 200);
    assert.deepEqual((await list()).map((user) => user.id), ids);
    for (const [payload, status] of [[null, 400], [{}, 400], [{ userIds: "invalid" }, 400],
      [{ userIds: [alpha.id, alpha.id, admin.id] }, 400], [{ userIds: [alpha.id, 1, admin.id] }, 400],
      [{ userIds: [alpha.id] }, 409], [{ userIds: [beta.id, alpha.id, "unknown-user"] }, 409]]) {
      assert.equal((await put(payload)).status, status);
      assert.deepEqual((await list()).map((user) => user.id), ids);
    }
    assert.equal((await fetch(`${baseUrl}/api/users/order`, { headers })).status, 405);
    const restartedAuth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-password-123");
    const restartedServer = createAggregatorServer({ application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
      publicDir: resolve("src/frontend"), auth: restartedAuth });
    try {
      await new Promise((resolvePromise, reject) => { restartedServer.once("error", reject); restartedServer.listen(0, "127.0.0.1", resolvePromise); });
      const response = await fetch(`http://127.0.0.1:${restartedServer.address().port}/api/users`, { headers });
      assert.deepEqual((await response.json()).users.map((user) => user.id), ids);
    } finally {
      restartedServer.closeAllConnections();
      await new Promise((resolvePromise) => restartedServer.close(resolvePromise));
    }
    const added = await create("А Новый сотрудник");
    assert.deepEqual((await list()).map((user) => user.id), [...ids, added.id]);
    assert.equal((await put({ userIds: ids })).status, 409);
    const removed = await fetch(`${baseUrl}/api/users`, { method: "DELETE", headers, body: JSON.stringify({ id: alpha.id }) });
    assert.equal(removed.status, 204);
    assert.deepEqual((await list()).map((user) => user.id), [beta.id, admin.id, added.id]);
    const suggestions = await (await fetch(`${baseUrl}/api/auth/users`)).json();
    assert.deepEqual(suggestions.users.map((user) => user.fio), [beta.fio, added.fio]);
  });
});

test("position pricingSettings control cart, real ordering, order history, notifications, and garage per employee", async () => {
  let orderGatewayCalls = 0;
  await withServer(async (baseUrl) => {
    const admin = await login(baseUrl, "Администратор", "admin-password-123");
    const req = (path, method = "GET", data, cookie = admin) => fetch(`${baseUrl}${path}`, {
      method,
      headers: { Cookie: cookie, ...(data === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });

    // Rejects malformed pricingSettings payload
    assert.equal((await req("/api/users/positions", "POST", {
      name: "Битая", hideArticle: false, hideBrand: false, pricingSettings: { canUseCart: "yes" },
    })).status, 400);

    // Enforces invariant: canUseCart=false forces canOrder=false
    const searchOnlyRes = await req("/api/users/positions", "POST", {
      name: "Только поиск",
      hideArticle: false,
      hideBrand: false,
      pricingSettings: {
        canUseCart: false,
        canOrder: true,
        canViewOrderHistory: false,
        canViewOrderNotifications: false,
        canUseSearchHistory: false,
        canUseGarage: false,
      },
    });
    assert.equal(searchOnlyRes.status, 201);
    const searchOnlyPos = (await searchOnlyRes.json()).position;
    assert.equal(searchOnlyPos.pricingSettings.canUseCart, false);
    assert.equal(searchOnlyPos.pricingSettings.canOrder, false);

    // Full pricing WITHOUT ordering
    const noOrderRes = await req("/api/users/positions", "POST", {
      name: "Подбор без заказа",
      hideArticle: false,
      hideBrand: false,
      pricingSettings: {
        canUseCart: true,
        canOrder: false,
        canViewOrderHistory: true,
        canViewOrderNotifications: true,
        canUseSearchHistory: true,
        canUseGarage: true,
      },
    });
    assert.equal(noOrderRes.status, 201);
    const noOrderPos = (await noOrderRes.json()).position;

    // Full pricing WITH ordering
    const withOrderRes = await req("/api/users/positions", "POST", {
      name: "Закупщик с заказом",
      hideArticle: false,
      hideBrand: false,
      pricingSettings: {
        canUseCart: true,
        canOrder: true,
        canViewOrderHistory: true,
        canViewOrderNotifications: true,
        canUseSearchHistory: true,
        canUseGarage: true,
      },
    });
    assert.equal(withOrderRes.status, 201);
    const withOrderPos = (await withOrderRes.json()).position;

    const createAndLogin = async (fio, permissions, positionId) => {
      const created = await req("/api/users", "POST", { fio, password: "pricing-password-123", permissions, positionId });
      assert.equal(created.status, 201);
      return login(baseUrl, fio, "pricing-password-123");
    };

    const searchOnlyCookie = await createAndLogin("Поиск Сотрудник", ["markup"], searchOnlyPos.id);
    const noOrderCookie = await createAndLogin("Подбор Сотрудник", ["markup"], noOrderPos.id);
    const withOrderCookie = await createAndLogin("Заказ Сотрудник", ["markup"], withOrderPos.id);
    const noMarkupCookie = await createAndLogin("Механик С Позицией", ["repairs"], withOrderPos.id);

    // 1. Search-only employee: basic pricing endpoints allowed, cart/order/history/notifications/garage return 403
    assert.equal((await req("/api/suppliers/sessions", "GET", undefined, searchOnlyCookie)).status, 200);
    assert.equal((await req("/api/cart", "GET", undefined, searchOnlyCookie)).status, 403);
    assert.equal((await req("/api/cart/order", "POST", { revision: 0, supplier: "all", itemIds: [], details: {} }, searchOnlyCookie)).status, 403);
    assert.equal((await req("/api/order-history/part-kom", "GET", undefined, searchOnlyCookie)).status, 403);
    assert.equal((await req("/api/order-cancellations", "GET", undefined, searchOnlyCookie)).status, 403);
    assert.equal((await req("/api/notifications/orders", "GET", undefined, searchOnlyCookie)).status, 403);
    assert.equal((await req("/api/garage/vehicles", "GET", undefined, searchOnlyCookie)).status, 403);

    // 2. Full-without-order employee: cart, order history, garage allowed (200); real order & order-options & uncertain resolve return 403
    assert.equal((await req("/api/cart", "GET", undefined, noOrderCookie)).status, 200);
    assert.equal((await req("/api/order-history/part-kom", "GET", undefined, noOrderCookie)).status, 200);
    assert.equal((await req("/api/order-cancellations", "GET", undefined, noOrderCookie)).status, 200);
    assert.equal((await req("/api/garage/vehicles", "GET", undefined, noOrderCookie)).status, 200);
    assert.equal((await req("/api/cart/order", "POST", { revision: 0, supplier: "all", itemIds: [], details: {} }, noOrderCookie)).status, 403);
    assert.equal((await req("/api/cart/order-options", "POST", { revision: 0, supplier: "all", itemIds: [] }, noOrderCookie)).status, 403);
    assert.equal((await req("/api/cart/uncertain/resolve", "POST", { id: "00000000-0000-4000-8000-000000000001", revision: 0, confirmedAbsent: true }, noOrderCookie)).status, 403);

    // 3. Full-with-order employee: passes auth on /api/cart/order and /api/cart/order-options (gets 400 validation, not 403)
    const orderPassRes = await req("/api/cart/order", "POST", { revision: 0, supplier: "all", itemIds: [], details: {} }, withOrderCookie);
    assert.notEqual(orderPassRes.status, 403);
    const optionsPassRes = await req("/api/cart/order-options", "POST", { revision: 0, supplier: "all", itemIds: [] }, withOrderCookie);
    assert.notEqual(optionsPassRes.status, 403);
    assert.equal(orderGatewayCalls, 0);

    // 4. Non-markup employee cannot escalate even with canOrder position
    assert.equal((await req("/api/cart/order", "POST", { revision: 0, supplier: "all", itemIds: [], details: {} }, noMarkupCookie)).status, 403);
  }, {
    streamSearch: async () => {},
    listSupplierSessions: () => [],
    partKomOrderHistory: async () => ({ orders: [], limited: false }),
    realCartOrder: {
      refresh: async (lines) => lines,
      choices: async () => ({}),
      prepare: async () => async () => { orderGatewayCalls += 1; return { confirmed: [], rejected: [] }; },
    },
  });
});

test("sessions use 400-day sliding expiration, upgrade legacy 30-day sessions, throttle rewrites to 24h, and expire only after inactivity", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-sliding-session-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  const dbPath = join(directory, "garage.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;

  const dayMs = 24 * 60 * 60 * 1000;
  let now = Date.UTC(2026, 10, 9, 10, 0, 0);
  const auth = new UserAuthService(dbPath, "Администратор", "admin-password-123", () => now);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((resolvePromise, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolvePromise); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-password-123" }),
    });
    assert.equal(loginRes.status, 200);
    const loginSetCookie = loginRes.headers.get("set-cookie") ?? "";
    assert.match(loginSetCookie, /Max-Age=34560000\b/);
    const adminCookie = loginSetCookie.split(";", 1)[0];
    const tokenValue = adminCookie.split("=")[1];
    const tokenHash = createHash("sha256").update(tokenValue).digest("hex");

    // Within 24h throttle window: authenticated, no redundant Set-Cookie
    now += 12 * 60 * 60 * 1000;
    const withinWindow = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: adminCookie } });
    assert.equal(withinWindow.status, 200);
    assert.equal((await withinWindow.json()).user?.fio, "Администратор");
    assert.equal(withinWindow.headers.get("set-cookie"), null);

    // After 25 days: /api/auth/session slides expiration forward and refreshes cookie
    now += 25 * dayMs;
    const renewedSession = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: adminCookie } });
    assert.equal(renewedSession.status, 200);
    assert.equal((await renewedSession.json()).user?.fio, "Администратор");
    assert.match(renewedSession.headers.get("set-cookie") ?? "", new RegExp(`^${adminCookie};.*Max-Age=34560000\\b`));

    // After 390 more days (415 days since original login, still within 400d of last renewal):
    // an API request via authorize() also slides expiration forward without requiring /api/auth/session
    now += 390 * dayMs;
    const renewedApi = await fetch(`${baseUrl}/api/suppliers/sessions`, { headers: { Cookie: adminCookie } });
    assert.equal(renewedApi.status, 200);
    assert.match(renewedApi.headers.get("set-cookie") ?? "", new RegExp(`^${adminCookie};.*Max-Age=34560000\\b`));

    // Simulate a legacy 30-day session already stored in SQLite (only 10 days left)
    const db = new DatabaseSync(dbPath);
    try {
      db.prepare("UPDATE aggregator_sessions SET expires_at = ? WHERE token_hash = ?").run(now + 10 * dayMs, tokenHash);
    } finally {
      db.close();
    }

    // Immediate next request upgrades the legacy 30-day session to +400 days
    const upgraded = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: adminCookie } });
    assert.equal(upgraded.status, 200);
    assert.equal((await upgraded.json()).user?.fio, "Администратор");
    assert.match(upgraded.headers.get("set-cookie") ?? "", /Max-Age=34560000\b/);

    // 35 days later (past the old 10-day remaining TTL), upgraded session is still valid
    now += 35 * dayMs;
    const stillValid = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: adminCookie } });
    assert.equal(stillValid.status, 200);
    assert.equal((await stillValid.json()).user?.fio, "Администратор");

    // After >400 days of complete inactivity, session expires
    now += 401 * dayMs;
    const expired = await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: adminCookie } });
    assert.equal(expired.status, 200);
    assert.equal((await expired.json()).user, null);
    assert.equal(expired.headers.get("set-cookie"), null);
  } finally {
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(directory, { recursive: true, force: true });
  }
});

test("tracks user online presence and lastSeenAt across login, ping, inactivity, restart, and logout", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-user-presence-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  const dbPath = join(directory, "garage.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;

  let now = Date.UTC(2026, 11, 18, 12, 0, 0);
  const auth = new UserAuthService(dbPath, "Администратор", "admin-password-123", () => now);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((resolvePromise, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolvePromise); });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Unauthenticated ping returns 401
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST" })).status, 401);

    const adminCookie = await login(baseUrl, "Администратор", "admin-password-123");
    const created = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Белякин Сергей", password: "emp-password-123", permissions: ["repairs"] }),
    });
    assert.equal(created.status, 201);

    const listUsers = async () => (await (await fetch(`${baseUrl}/api/users`, { headers: { Cookie: adminCookie } })).json()).users;

    // Newly created user has never logged in
    let users = await listUsers();
    let admin = users.find((u) => u.isAdmin);
    let employee = users.find((u) => u.fio === "Белякин Сергей");
    assert.equal(admin.online, true);
    assert.equal(admin.lastSeenAt, new Date(now).toISOString());
    assert.equal(employee.online, false);
    assert.equal(employee.lastSeenAt, null);

    // Public /api/auth/users must NOT expose presence metadata
    const publicUsers = (await (await fetch(`${baseUrl}/api/auth/users`)).json()).users;
    assert.deepEqual(publicUsers, [{ fio: "Белякин Сергей" }]);

    // Employee logs in -> immediately online with lastSeenAt
    now += 30_000;
    const empCookie = await login(baseUrl, "Белякин Сергей", "emp-password-123");
    const empLoginIso = new Date(now).toISOString();
    users = await listUsers();
    employee = users.find((u) => u.fio === "Белякин Сергей");
    assert.equal(employee.online, true);
    assert.equal(employee.lastSeenAt, empLoginIso);

    // After 90s: still within 2-min window; ping refreshes lastSeenAt & persists after 60s throttle
    now += 90_000;
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST", headers: { Cookie: empCookie } })).status, 200);
    const empPingIso = new Date(now).toISOString();
    users = await listUsers();
    employee = users.find((u) => u.fio === "Белякин Сергей");
    assert.equal(employee.online, true);
    assert.equal(employee.lastSeenAt, empPingIso);

    // Verify last_seen_at survived in SQLite across a fresh UserAuthService instance
    const restarted = new UserAuthService(dbPath, "Администратор", "admin-password-123", () => now);
    try {
      const restartedServer = createAggregatorServer({
        application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
        publicDir: resolve("src/frontend"),
        auth: restarted,
      });
      await new Promise((resolvePromise, reject) => { restartedServer.once("error", reject); restartedServer.listen(0, "127.0.0.1", resolvePromise); });
      try {
        const restartedUsers = (await (await fetch(`http://127.0.0.1:${restartedServer.address().port}/api/users`, { headers: { Cookie: adminCookie } })).json()).users;
        const restartedEmp = restartedUsers.find((u) => u.fio === "Белякин Сергей");
        assert.equal(restartedEmp.online, true);
        assert.equal(restartedEmp.lastSeenAt, empPingIso);
      } finally {
        restartedServer.closeAllConnections();
        await new Promise((resolvePromise) => restartedServer.close(resolvePromise));
      }
    } catch (error) {
      throw error;
    }

    // After 3 minutes of inactivity -> employee goes offline while preserving lastSeenAt
    now += 3 * 60_000;
    users = await listUsers();
    employee = users.find((u) => u.fio === "Белякин Сергей");
    assert.equal(employee.online, false);
    assert.equal(employee.lastSeenAt, empPingIso);

    // Employee pings again -> online again; then logs out -> immediately offline with lastSeenAt preserved
    assert.equal((await fetch(`${baseUrl}/api/auth/ping`, { method: "POST", headers: { Cookie: empCookie } })).status, 200);
    const empSecondPingIso = new Date(now).toISOString();
    assert.equal((await listUsers()).find((u) => u.fio === "Белякин Сергей").online, true);
    assert.equal((await fetch(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { Cookie: empCookie } })).status, 200);
    employee = (await listUsers()).find((u) => u.fio === "Белякин Сергей");
    assert.equal(employee.online, false);
    assert.equal(employee.lastSeenAt, empSecondPingIso);
  } finally {
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(directory, { recursive: true, force: true });
  }
});

test("repair customer history is disabled by default for employees without customers permission and configurable per position", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-customer-history-perm-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  const dbPath = join(directory, "garage.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = "test-secret-0123456789abcdef0123456789";
  const auth = new UserAuthService(dbPath, "Администратор", "admin-password-123");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const adminCookie = await login(baseUrl, "Администратор", "admin-password-123");

    // Invalid non-boolean value must return 400
    const badPos = await fetch(`${baseUrl}/api/users/positions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        name: "Невалидная",
        hideArticle: false,
        hideBrand: false,
        repairSettings: { statuses: [], showStatus: false, showAssignee: false, canViewCustomerHistory: "yes" },
      }),
    });
    assert.equal(badPos.status, 400);

    // Create default position (canViewCustomerHistory omitted -> disabled by default)
    const createPos = await fetch(`${baseUrl}/api/users/positions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        name: "Механик без истории",
        hideArticle: false,
        hideBrand: false,
        repairSettings: { statuses: [], showStatus: false, showAssignee: false, canViewArchive: true },
      }),
    });
    assert.equal(createPos.status, 201);
    const { position } = await createPos.json();
    assert.equal(position.repairSettings?.canViewCustomerHistory, undefined);

    const createEmp = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fio: "Петров Механик",
        password: "emp-password-123",
        permissions: ["repairs"],
        positionId: position.id,
      }),
    });
    assert.equal(createEmp.status, 201);
    const empCookie = await login(baseUrl, "Петров Механик", "emp-password-123");

    // GET /api/repairs must NOT expose canOpenCustomerHistory or canOpenCustomers by default
    const repairsRes = await fetch(`${baseUrl}/api/repairs`, { headers: { Cookie: empCookie } });
    assert.equal(repairsRes.status, 200);
    const repairsBody = await repairsRes.json();
    assert.equal(Boolean(repairsBody.canOpenCustomers), false);
    assert.equal(Boolean(repairsBody.canOpenCustomerHistory), false);

    // All 4 customer history routes in repairs MUST reject with 403 immediately (without queuing 1C jobs)
    const fakeUuid = "11111111-1111-4111-8111-111111111111";
    const fakeDocUuid = "22222222-2222-4222-8222-222222222222";
    for (const path of [
      `/api/repairs/refresh/${fakeUuid}/history`,
      `/api/repairs/refresh/${fakeUuid}/history/documents/${fakeDocUuid}`,
      `/api/repairs/archive/${fakeUuid}/history`,
      `/api/repairs/archive/${fakeUuid}/history/documents/${fakeDocUuid}`,
    ]) {
      const denied = await fetch(`${baseUrl}${path}`, { headers: { Cookie: empCookie } });
      assert.equal(denied.status, 403, `Expected 403 on ${path} when canViewCustomerHistory is disabled`);
    }

    // Enable canViewCustomerHistory in position settings -> /api/repairs exposes canOpenCustomerHistory: true
    const patchPos = await fetch(`${baseUrl}/api/users/positions`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        id: position.id,
        name: "Механик с историей",
        hideArticle: false,
        hideBrand: false,
        repairSettings: { statuses: [], showStatus: false, showAssignee: false, canViewArchive: true, canViewCustomerHistory: true },
      }),
    });
    assert.equal(patchPos.status, 200);
    const patched = await patchPos.json();
    assert.equal(patched.position.repairSettings?.canViewCustomerHistory, true);

    const repairsAfterRes = await fetch(`${baseUrl}/api/repairs`, { headers: { Cookie: empCookie } });
    assert.equal(repairsAfterRes.status, 200);
    const repairsAfterBody = await repairsAfterRes.json();
    assert.equal(Boolean(repairsAfterBody.canOpenCustomers), false);
    assert.equal(repairsAfterBody.canOpenCustomerHistory, true);
  } finally {
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(directory, { recursive: true, force: true });
  }
});

test("section permissions are managed on positions, apply immediately to assigned users, and migrate legacy DBs cleanly", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-position-perms-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  const dbPath = join(directory, "garage.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = "test-secret-0123456789abcdef0123456789";
  const auth = new UserAuthService(dbPath, "Администратор", "admin-password-123");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const adminCookie = await login(baseUrl, "Администратор", "admin-password-123");

    // 1. Create position with explicit sections ["repairs"]
    const posRes = await fetch(`${baseUrl}/api/users/positions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        name: "Автомеханик",
        permissions: ["repairs"],
        hideArticle: false,
        hideBrand: false,
      }),
    });
    assert.equal(posRes.status, 201);
    const { position } = await posRes.json();
    assert.deepEqual(position.permissions, ["repairs"]);

    // 2. Create employee with ONLY positionId (NO permissions field sent!)
    const empRes = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fio: "Сидоров Механик",
        password: "emp-password-123",
        positionId: position.id,
      }),
    });
    assert.equal(empRes.status, 201);
    const { user: emp } = await empRes.json();
    assert.deepEqual(emp.permissions, ["repairs"]);

    const empCookie = await login(baseUrl, "Сидоров Механик", "emp-password-123");
    assert.equal((await fetch(`${baseUrl}/api/repairs`, { headers: { Cookie: empCookie } })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/customers`, { headers: { Cookie: empCookie } })).status, 403);

    // 3. Updating sections on the position IMMEDIATELY updates the employee's session & API access!
    const patchPos = await fetch(`${baseUrl}/api/users/positions`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        id: position.id,
        name: "Автомеханик",
        permissions: ["markup", "applicability"],
        hideArticle: false,
        hideBrand: false,
      }),
    });
    assert.equal(patchPos.status, 200);
    const sessionAfter = await (await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: empCookie } })).json();
    assert.deepEqual(sessionAfter.user.permissions, ["markup", "applicability"]);
    assert.equal((await fetch(`${baseUrl}/api/repairs`, { headers: { Cookie: empCookie } })).status, 403);

    // 4. Clearing employee's position to null ("Без должности") removes all section access (fail-closed)
    const clearPos = await fetch(`${baseUrl}/api/users`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ id: emp.id, fio: emp.fio, positionId: null }),
    });
    assert.equal(clearPos.status, 200);
    const clearedUser = (await clearPos.json()).user;
    assert.deepEqual(clearedUser.permissions, []);
    const sessionCleared = await (await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: empCookie } })).json();
    assert.deepEqual(sessionCleared.user.permissions, []);

    // 5. Verify automatic zero-loss migration when opening a legacy SQLite DB without aggregator_user_positions.permissions
    const { DatabaseSync } = await import("node:sqlite");
    const legacyDbPath = join(directory, "legacy.sqlite");
    const rawDb = new DatabaseSync(legacyDbPath);
    rawDb.exec(`
      CREATE TABLE aggregator_users (
        id TEXT PRIMARY KEY NOT NULL,
        fio TEXT NOT NULL,
        fio_key TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        is_admin INTEGER NOT NULL CHECK (is_admin IN (0, 1)),
        permissions TEXT NOT NULL,
        created_at TEXT NOT NULL,
        position_id TEXT
      ) STRICT;
      CREATE TABLE aggregator_user_positions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL UNIQUE,
        hide_article INTEGER NOT NULL CHECK (hide_article IN (0, 1)),
        hide_brand INTEGER NOT NULL CHECK (hide_brand IN (0, 1))
      ) STRICT;
    `);
    const legacyPosId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    rawDb.prepare("INSERT INTO aggregator_user_positions (id, name, name_key, hide_article, hide_brand) VALUES (?, ?, ?, 0, 0)")
      .run(legacyPosId, "Мастер", "мастер");
    rawDb.prepare("INSERT INTO aggregator_users (id, fio, fio_key, password_hash, password_salt, is_admin, permissions, created_at, position_id) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)")
      .run("u1", "Иван 1", "иван 1", "h", "s", JSON.stringify(["repairs"]), "2026-01-01T00:00:00Z", legacyPosId);
    rawDb.prepare("INSERT INTO aggregator_users (id, fio, fio_key, password_hash, password_salt, is_admin, permissions, created_at, position_id) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)")
      .run("u2", "Иван 2", "иван 2", "h", "s", JSON.stringify(["markup", "repairs"]), "2026-01-01T00:00:00Z", legacyPosId);
    rawDb.close();

    const migratedAuth = new UserAuthService(legacyDbPath, "Администратор", "admin-password-123");
    try {
      const migratedDb = new DatabaseSync(legacyDbPath);
      const migratedRow = migratedDb.prepare("SELECT permissions FROM aggregator_user_positions WHERE id = ?").get(legacyPosId);
      migratedDb.close();
      assert.deepEqual(JSON.parse(migratedRow.permissions), ["markup", "repairs"]);
    } finally {
      migratedAuth.close();
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(directory, { recursive: true, force: true });
  }
});
