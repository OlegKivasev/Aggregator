import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RealOrderApplicationService } from "../src/backend/application/real-order-application-service.ts";
import { SearchApplicationService } from "../src/backend/application/search-application-service.ts";
import { CartApplicationService } from "../src/backend/purchasing/cart-application-service.ts";
import { attachPurchaseReference } from "../src/backend/purchasing/purchase-offer.ts";
import { SqliteCartRepository } from "../src/backend/purchasing/sqlite-cart-repository.ts";
import { SupplierSessionManager } from "../src/backend/session/session-manager.ts";
import { clearArmtekApiAccountState } from "../src/backend/suppliers/armtek/armtek-api-account-state.ts";
import { ArmtekApiAdapter, requestArmtekEnvelope, verifyArmtekCredentials } from "../src/backend/suppliers/armtek/armtek-api-adapter.ts";
import { SupplierAuthError, SupplierIntegrationError } from "../src/backend/suppliers/errors.ts";

function makeArmtekSession(login = "armtek-stability-test", password = "secret") {
  const sessions = new SupplierSessionManager();
  sessions.setArmtekCredentials({ login, password });
  sessions.markAuthorized("armtek", "Configured");
  return { sessions, credentials: { login, password } };
}

test("Armtek HTTP 403 HTML/WAF and non-auth JSON STATUS 403 do not throw SupplierAuthError or disconnect Armtek", async (t) => {
  clearArmtekApiAccountState();
  const { sessions, credentials } = makeArmtekSession("armtek-403-fixture");
  let disconnected = false;
  const adapter = new ArmtekApiAdapter();
  const searchService = new SearchApplicationService([adapter], sessions, () => {
    disconnected = true;
    sessions.clearArmtekCredentials();
    sessions.markUnauthorized("armtek");
  });

  // 1. HTML 403 (WAF / rate limit / proxy) -> SupplierIntegrationError, never disconnects
  t.mock.method(globalThis, "fetch", async (url) => {
    const method = new URL(url).pathname.split("/").at(-1);
    if (method === "getUserVkorgList") return Response.json({ STATUS: 200, RESP: { ARRAY: [{ VKORG: "4000" }] } });
    if (method === "getUserInfo") return Response.json({ STATUS: 200, RESP: { STRUCTURE: { RG_TAB: [{ KUNNR: "1001" }] } } });
    return new Response("<html><body>403 Forbidden</body></html>", { status: 403, headers: { "Content-Type": "text/html" } });
  });

  const htmlEvents = [];
  await searchService.streamSearch({ article: "2109160120000", suppliers: ["armtek"] }, (e) => htmlEvents.push(e), new AbortController().signal);
  assert.equal(disconnected, false, "HTML 403 must not disconnect Armtek");
  assert.equal(sessions.getSession("armtek").authorized, true);
  assert.ok(sessions.getArmtekCredentials(), "Armtek credentials must remain in memory");
  assert.equal(htmlEvents.findLast((e) => e.type === "supplier_status")?.status, "error");

  // 2. JSON STATUS 403 with quota/rate-limit text -> SupplierIntegrationError, never disconnects
  t.mock.method(globalThis, "fetch", async (url) => {
    const method = new URL(url).pathname.split("/").at(-1);
    if (method === "getUserVkorgList") return Response.json({ STATUS: 200, RESP: { ARRAY: [{ VKORG: "4000" }] } });
    if (method === "getUserInfo") return Response.json({ STATUS: 200, RESP: { STRUCTURE: { RG_TAB: [{ KUNNR: "1001" }] } } });
    return Response.json({ STATUS: 403, MESSAGES: [{ TYPE: "E", TEXT: "Превышен лимит запросов" }] }, { status: 200 });
  });

  await assert.rejects(
    requestArmtekEnvelope("ws_search/search", credentials, { method: "POST", params: new URLSearchParams({ PIN: "123" }) }),
    (error) => error instanceof SupplierIntegrationError && !(error instanceof SupplierAuthError) && error.diagnosticCode === "armtek_status_403",
  );

  const jsonEvents = [];
  await searchService.streamSearch({ article: "2109160120000", suppliers: ["armtek"] }, (e) => jsonEvents.push(e), new AbortController().signal);
  assert.equal(disconnected, false, "JSON rate-limit STATUS 403 must not disconnect Armtek");
  assert.equal(sessions.getSession("armtek").authorized, true);
  assert.equal(jsonEvents.findLast((e) => e.type === "supplier_status")?.status, "error");

  clearArmtekApiAccountState();
});

test("Armtek search retries flaky 401 and succeeds without disconnecting", async (t) => {
  clearArmtekApiAccountState();
  const { sessions } = makeArmtekSession("armtek-flaky-search-401");
  let disconnected = false;
  let searchAttempts = 0;
  const adapter = new ArmtekApiAdapter();
  const searchService = new SearchApplicationService([adapter], sessions, () => {
    disconnected = true;
    sessions.clearArmtekCredentials();
    sessions.markUnauthorized("armtek");
  });

  t.mock.method(globalThis, "fetch", async (url) => {
    const method = new URL(url).pathname.split("/").at(-1);
    if (method === "getUserVkorgList") return Response.json({ STATUS: 200, RESP: { ARRAY: [{ VKORG: "4000" }] } });
    if (method === "getUserInfo") return Response.json({ STATUS: 200, RESP: { STRUCTURE: { RG_TAB: [{ KUNNR: "1001" }] } } });
    searchAttempts++;
    if (searchAttempts <= 2) {
      return Response.json({ STATUS: 401, MESSAGES: [{ TYPE: "E", TEXT: "Не верный пользователь, либо пароль" }] }, { status: 401 });
    }
    return Response.json({
      STATUS: 200,
      RESP: [{ PIN: "FO-014", BRAND: "FORTECH", NAME: "Фильтр масляный", PRICE: "400.06", RVALUE: "5", KEYZAK: "UFA1", STOCK_NAME: "ЦЗ Уфа" }],
    });
  });

  const events = [];
  await searchService.streamSearch({ article: "FO-014", suppliers: ["armtek"] }, (e) => events.push(e), new AbortController().signal);

  assert.equal(searchAttempts, 3, "must retry flaky 401 on ws_search/search");
  assert.equal(disconnected, false, "flaky 401 must not disconnect Armtek");
  assert.equal(events.filter((e) => e.type === "result").length, 1);
  assert.equal(events.findLast((e) => e.type === "supplier_status")?.status, "completed");

  clearArmtekApiAccountState();
});

test("Armtek transient 401 on ws_search/search does not disconnect when getUserVkorgList recovers on a subsequent probe", async (t) => {
  clearArmtekApiAccountState();
  const { sessions } = makeArmtekSession("armtek-transient-401");
  let disconnected = false;
  let vkorgCalls = 0;
  let searchCalled = false;
  const adapter = new ArmtekApiAdapter();
  const searchService = new SearchApplicationService([adapter], sessions, () => {
    disconnected = true;
    sessions.clearArmtekCredentials();
    sessions.markUnauthorized("armtek");
  });

  t.mock.method(globalThis, "fetch", async (url) => {
    const method = new URL(url).pathname.split("/").at(-1);
    if (method === "getUserVkorgList") {
      vkorgCalls++;
      // Initial config succeeds; probe #1 hits flaky 401; probe #2 confirms credentials are valid.
      if (searchCalled && vkorgCalls === 2) {
        return Response.json({ STATUS: 401, MESSAGES: [{ TEXT: "Не верный пользователь, либо пароль" }] }, { status: 401 });
      }
      return Response.json({ STATUS: 200, RESP: { ARRAY: [{ VKORG: "4000" }] } });
    }
    if (method === "getUserInfo") return Response.json({ STATUS: 200, RESP: { STRUCTURE: { RG_TAB: [{ KUNNR: "1001" }] } } });
    searchCalled = true;
    return Response.json({ STATUS: 401, MESSAGES: [{ TEXT: "Temporary auth glitch" }] }, { status: 401 });
  });

  const events = [];
  await searchService.streamSearch({ article: "2109160120000", suppliers: ["armtek"], preserveArticleSuffix: true }, (e) => events.push(e), new AbortController().signal);

  assert.ok(vkorgCalls >= 3, "must probe getUserVkorgList multiple times before disconnecting");
  assert.equal(disconnected, false, "valid credentials must not be wiped when probe #2 succeeds");
  assert.equal(sessions.getSession("armtek").authorized, true);
  assert.equal(events.findLast((e) => e.type === "supplier_status")?.status, "error");

  clearArmtekApiAccountState();
});

test("Armtek confirmed 401 on both ws_search/search and getUserVkorgList disconnects Armtek", async (t) => {
  clearArmtekApiAccountState();
  const { sessions } = makeArmtekSession("armtek-real-401");
  let disconnected = false;
  let searchCalled = false;
  const adapter = new ArmtekApiAdapter();
  const searchService = new SearchApplicationService([adapter], sessions, () => {
    disconnected = true;
    sessions.clearArmtekCredentials();
    sessions.markUnauthorized("armtek");
  });

  t.mock.method(globalThis, "fetch", async (url) => {
    const method = new URL(url).pathname.split("/").at(-1);
    if (method === "getUserVkorgList") {
      if (!searchCalled) return Response.json({ STATUS: 200, RESP: { ARRAY: [{ VKORG: "4000" }] } });
      return Response.json({ STATUS: 401, MESSAGES: [{ TEXT: "Invalid credentials" }] }, { status: 401 });
    }
    if (method === "getUserInfo") return Response.json({ STATUS: 200, RESP: { STRUCTURE: { RG_TAB: [{ KUNNR: "1001" }] } } });
    searchCalled = true;
    return Response.json({ STATUS: 401, MESSAGES: [{ TEXT: "Invalid credentials" }] }, { status: 401 });
  });

  const events = [];
  await searchService.streamSearch({ article: "2109160120000", suppliers: ["armtek"], preserveArticleSuffix: true }, (e) => events.push(e), new AbortController().signal);

  assert.equal(disconnected, true, "confirmed 401 on getUserVkorgList must disconnect Armtek");
  assert.equal(sessions.getSession("armtek").authorized, false);
  assert.equal(events.findLast((e) => e.type === "supplier_status")?.status, "auth_error");

  clearArmtekApiAccountState();
});

test("Armtek optional getStoreList returning 401/403 after successful search does not disconnect Armtek", async (t) => {
  clearArmtekApiAccountState();
  const { sessions } = makeArmtekSession("armtek-storelist-403");
  let disconnected = false;
  const adapter = new ArmtekApiAdapter();
  const searchService = new SearchApplicationService([adapter], sessions, () => {
    disconnected = true;
    sessions.clearArmtekCredentials();
    sessions.markUnauthorized("armtek");
  });

  t.mock.method(globalThis, "fetch", async (url) => {
    const method = new URL(url).pathname.split("/").at(-1);
    if (method === "getUserVkorgList") return Response.json({ STATUS: 200, RESP: { ARRAY: [{ VKORG: "4000" }] } });
    if (method === "getUserInfo") return Response.json({ STATUS: 200, RESP: { STRUCTURE: { RG_TAB: [{ KUNNR: "1001" }] } } });
    if (method === "getStoreList") return new Response("Unauthorized", { status: 401 });
    return Response.json({
      STATUS: 200,
      RESP: [{ PIN: "2109160120000", BRAND: "LADA", NAME: "Вилка", PRICE: "400.06", RVALUE: "5", KEYZAK: "UFA1" }],
    });
  });

  const events = [];
  await searchService.streamSearch({ article: "2109160120000", suppliers: ["armtek"], preserveArticleSuffix: true }, (e) => events.push(e), new AbortController().signal);

  assert.equal(disconnected, false, "optional getStoreList failure must not disconnect Armtek");
  assert.equal(events.filter((e) => e.type === "result").length, 1);
  assert.equal(events.findLast((e) => e.type === "supplier_status")?.status, "completed");

  clearArmtekApiAccountState();
});

test("Armtek cart refresh caps concurrent Armtek lookups at 1", async () => {
  const makeLine = (article, index) => {
    const reference = { supplier: "armtek", keyzak: `KZ${index}` };
    const result = attachPurchaseReference({
      supplier: "armtek",
      brand: "LADA",
      article,
      title: `Деталь ${article}`,
      price: 100,
      quantity: 5,
      warehouse: "ЦЗ Уфа",
      deliveryDate: null,
      deliveryDateApproximate: false,
      link: "https://etp.armtek.ru/",
    }, reference);
    return { id: randomUUID(), result, quantity: 1, reference };
  };

  const lines = [makeLine("A1", 1), makeLine("A2", 2), makeLine("A3", 3)];
  let activeArmtek = 0;
  let peakArmtek = 0;
  const service = new RealOrderApplicationService(new SupplierSessionManager(), async (query, emit) => {
    activeArmtek++;
    peakArmtek = Math.max(peakArmtek, activeArmtek);
    await new Promise((r) => setTimeout(r, 20));
    try {
      const line = lines.find((item) => item.result.article === query.article);
      emit({ type: "result", result: line.result });
      emit({ type: "supplier_status", supplier: "armtek", status: "completed" });
    } finally {
      activeArmtek--;
    }
  });

  const refreshed = await service.refresh(lines, new AbortController().signal);
  assert.equal(peakArmtek, 1, "Armtek cart refresh must serialize requests to avoid per-login concurrency errors");
  assert.ok(refreshed.every((line) => !line.refreshIssue));
});

test("Armtek ensureSession syncs env credentials into sessionManager so order history works", async () => {
  const prevLogin = process.env.ARMTEK_LOGIN;
  const prevPassword = process.env.ARMTEK_PASSWORD;
  process.env.ARMTEK_LOGIN = "env-armtek-login";
  process.env.ARMTEK_PASSWORD = "env-armtek-password";
  try {
    const sessions = new SupplierSessionManager();
    const adapter = new ArmtekApiAdapter();
    const state = await adapter.ensureSession(sessions);
    assert.equal(state.authorized, true);
    assert.deepEqual(sessions.getArmtekCredentials(), { login: "env-armtek-login", password: "env-armtek-password" });
  } finally {
    if (prevLogin === undefined) delete process.env.ARMTEK_LOGIN; else process.env.ARMTEK_LOGIN = prevLogin;
    if (prevPassword === undefined) delete process.env.ARMTEK_PASSWORD; else process.env.ARMTEK_PASSWORD = prevPassword;
  }
});

test("CartApplicationService.clearSupplierRefreshIssues clears stale auth errors after supplier reconnect", async () => {
  const directory = await mkdtemp(join(tmpdir(), "autoservice-cart-clear-issues-"));
  const repo = new SqliteCartRepository(join(directory, "garage.sqlite"));
  try {
    const reference = { supplier: "armtek", keyzak: "KZ1" };
    const offer = attachPurchaseReference({
      supplier: "armtek",
      brand: "LADA",
      article: "2109160120000",
      title: "Вилка выключения сцепления",
      price: 400.06,
      quantity: 5,
      warehouse: "ЦЗ Уфа",
      deliveryDate: null,
      deliveryDateApproximate: false,
      link: "https://etp.armtek.ru/",
    }, reference);

    const gateway = {
      async refresh(lines) {
        return lines.map((line) => ({
          ...line,
          refreshIssue: { reason: "check_failed", message: "Не удалось проверить товар: требуется авторизация Armtek." },
        }));
      },
      async choices() { return {}; },
      async prepare() { throw new Error("unused"); },
    };

    const cart = new CartApplicationService(repo, gateway);
    try {
      const offerId = randomUUID();
      assert.equal(cart.registerOffer(offerId, offer), true);
      const added = cart.mutate("add", { revision: 0, offerId, quantity: 1 });
      const afterFail = await cart.refreshForOrder(added.revision, "all", new AbortController().signal);
      assert.equal(afterFail.items[0].unavailable?.message, "Не удалось проверить товар: требуется авторизация Armtek.");

      cart.clearSupplierRefreshIssues("armtek");
      assert.equal(cart.view().items[0].unavailable, null);
    } finally {
      cart.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("verifyArmtekCredentials retries transient 502s and produces safe actionable public messages", async (t) => {
  clearArmtekApiAccountState();
  const credentials = { login: "verify-armtek-retry", password: "secret" };

  // 1. Retries transient 502 on getUserVkorgList and getUserInfo and succeeds
  let vkorgAttempts = 0;
  let userInfoAttempts = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const method = new URL(url).pathname.split("/").at(-1);
    if (method === "getUserVkorgList") {
      vkorgAttempts++;
      if (vkorgAttempts <= 2) return new Response("<html>Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } });
      return Response.json({ STATUS: 200, RESP: { ARRAY: [{ VKORG: "4000" }] } });
    }
    userInfoAttempts++;
    if (userInfoAttempts === 1) return new Response("<html>Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } });
    return Response.json({ STATUS: 200, RESP: { STRUCTURE: { RG_TAB: [{ KUNNR: "1001" }] } } });
  });

  const verified = await verifyArmtekCredentials(credentials, new AbortController().signal, { retryDelaysMs: [0, 0, 0] });
  assert.equal(verified, "Armtek account verified");
  assert.equal(vkorgAttempts, 3);
  assert.equal(userInfoAttempts, 2);

  // 2. Retries flaky 401 on getUserVkorgList / getUserInfo and succeeds on first click
  clearArmtekApiAccountState();
  let flaky401Vkorg = 0;
  let flaky401Info = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const method = new URL(url).pathname.split("/").at(-1);
    if (method === "getUserVkorgList") {
      flaky401Vkorg++;
      if (flaky401Vkorg === 1) return Response.json({ STATUS: 401, MESSAGES: [{ TEXT: "Не верный пользователь, либо пароль" }] }, { status: 401 });
      return Response.json({ STATUS: 200, RESP: { ARRAY: [{ VKORG: "4000" }] } });
    }
    flaky401Info++;
    if (flaky401Info === 1) return Response.json({ STATUS: 401, MESSAGES: [{ TEXT: "Не верный пользователь, либо пароль" }] }, { status: 401 });
    return Response.json({ STATUS: 200, RESP: { STRUCTURE: { RG_TAB: [{ KUNNR: "1001" }] } } });
  });
  const verifiedAfterFlaky401 = await verifyArmtekCredentials(credentials, new AbortController().signal, { retryDelaysMs: [0, 0, 0] });
  assert.equal(verifiedAfterFlaky401, "Armtek account verified");
  assert.equal(flaky401Vkorg, 2);
  assert.equal(flaky401Info, 2);

  // 3. HTTP 401 with password-change notice -> SupplierAuthError with safe Russian publicMessage (no retry)
  clearArmtekApiAccountState();
  let pwChangeAttempts = 0;
  t.mock.method(globalThis, "fetch", async () => {
    pwChangeAttempts++;
    return Response.json({ STATUS: 401, MESSAGES: [{ TEXT: "Ошибка авторизации. Необходимо сменить пароль в ЭТП" }] }, { status: 401 });
  });
  await assert.rejects(
    verifyArmtekCredentials(credentials, new AbortController().signal, { retryDelaysMs: [0, 0] }),
    (error) => error instanceof SupplierAuthError && /сменить пароль/i.test(error.publicMessage ?? ""),
  );
  assert.equal(pwChangeAttempts, 1);

  // 3. Plain HTTP 401 -> SupplierAuthError with safe Russian publicMessage
  t.mock.method(globalThis, "fetch", async () => new Response("Unauthorized secret-internal", { status: 401 }));
  await assert.rejects(
    verifyArmtekCredentials(credentials, new AbortController().signal, { retryDelaysMs: [0, 0] }),
    (error) => error instanceof SupplierAuthError
      && /отклонил логин или пароль/i.test(error.publicMessage ?? "")
      && !/secret-internal/.test(error.publicMessage ?? ""),
  );

  // 4. HTTP 403 -> SupplierIntegrationError with safe 403 publicMessage (no retry)
  let forbiddenAttempts = 0;
  t.mock.method(globalThis, "fetch", async () => {
    forbiddenAttempts++;
    return new Response("<html>WAF private token</html>", { status: 403, headers: { "Content-Type": "text/html" } });
  });
  await assert.rejects(
    verifyArmtekCredentials(credentials, new AbortController().signal, { retryDelaysMs: [0, 0] }),
    (error) => error instanceof SupplierIntegrationError
      && error.diagnosticCode === "armtek_http_403"
      && /403/.test(error.publicMessage ?? "")
      && !/private token/.test(error.publicMessage ?? ""),
  );
  assert.equal(forbiddenAttempts, 1);

  // 5. Exhausted 502 -> SupplierIntegrationError with safe temporary-unavailability publicMessage
  t.mock.method(globalThis, "fetch", async () => new Response("<html>Bad Gateway secret</html>", { status: 502, headers: { "Content-Type": "text/html" } }));
  await assert.rejects(
    verifyArmtekCredentials(credentials, new AbortController().signal, { retryDelaysMs: [0, 0] }),
    (error) => error instanceof SupplierIntegrationError
      && error.diagnosticCode === "armtek_http_502"
      && /временно недоступен/i.test(error.publicMessage ?? "")
      && !/secret/.test(error.publicMessage ?? ""),
  );

  clearArmtekApiAccountState();
});
