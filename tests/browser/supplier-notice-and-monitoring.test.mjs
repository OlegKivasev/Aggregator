import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { SupplierSessionManager } from "../../src/backend/session/session-manager.ts";
import { SupplierSessionService } from "../../src/backend/application/supplier-session-service.ts";

test("supplier auth-drop banner ignores unused STParts, alerts only for monitored dropped suppliers, and lets admin toggle monitoring", async () => {
  const dir = await mkdtemp(join(tmpdir(), "supplier-notice-ui-"));
  const previousDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass");
  const sessions = new SupplierSessionManager();
  const noop = () => {};
  const sessionService = new SupplierSessionService([], sessions, {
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
  });

  // Rossko connected; STParts unused (disconnected, monitored=false); MotorDetal dropped (monitored=true, authLost=true)
  sessions.markAuthorized("rossko");
  sessions.markUnauthorized("stparts", undefined, { monitored: false, authLost: false });
  sessions.markUnauthorized("motordetal", undefined, { monitored: true, authLost: true });

  const server = createAggregatorServer({
    application: {
      listSupplierSessions: () => sessionService.listSupplierSessions(),
      setSupplierMonitoring: (supplier, monitored) => sessionService.setSupplierMonitoring(supplier, monitored),
      streamSearch: async (query, emit) => {
        emit({ type: "search_started", article: query.article, suppliers: ["rossko"] });
        emit({ type: "supplier_status", supplier: "rossko", status: "auth_error", details: "Supplier authorization is required" });
        emit({ type: "search_completed", article: query.article });
      },
    },
    publicDir: resolve("src/frontend"),
    auth,
  });

  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const login = async (fio, password) => {
      const res = await context.request.post(`${origin}/api/auth/login`, { data: { fio, password } });
      assert.equal(res.status(), 200);
    };
    await login("Администратор", "admin-pass");
    assert.equal((await context.request.post(`${origin}/api/users`, {
      data: { fio: "Сотрудник", password: "emp-pass", permissions: ["markup"] },
    })).status(), 201);

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || /^\/api\/(?:auth\/|users$|suppliers\/|search$)/.test(url.pathname)) {
        return route.continue();
      }
      return route.fulfill({ json: { vehicles: [], articles: [], brandCounts: [], hasMore: false, repairs: [], available: [] } });
    });

    // 1. Admin sees ONLY MotorDetal (never STParts!) and sees "Открыть настройки"
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    const notice = page.locator("#supplier-notice");
    await notice.waitFor({ state: "visible" });
    const summaryText = await page.locator("#supplier-notice-summary").textContent();
    assert.equal(summaryText, "Слетела авторизация: MotorDetal");
    assert.doesNotMatch(summaryText, /STParts/);
    assert.equal(await page.locator("#supplier-notice-settings").isVisible(), true);

    // 2. Clicking "Открыть настройки" opens Settings -> Поставщики with warning pill on MotorDetal and idle pill on STParts
    await page.click("#supplier-notice-settings");
    await page.locator("#settings-drawer").waitFor({ state: "visible" });
    assert.equal(await page.locator("#motordetal-session-pill").textContent(), "Слетела авторизация");
    assert.equal(await page.locator("#motordetal-session-pill").getAttribute("data-status"), "warning");
    assert.equal(await page.locator("#stparts-session-pill").textContent(), "Не подключён");
    assert.equal(await page.locator('input[data-supplier-monitor="stparts"]').isChecked(), false);
    assert.equal(await page.locator('input[data-supplier-monitor="motordetal"]').isChecked(), true);

    // 3. Admin unchecks "Предупреждать при отключении" on MotorDetal -> notice disappears completely
    await page.uncheck('input[data-supplier-monitor="motordetal"]');
    await page.waitForFunction(() => document.querySelector("#supplier-notice").hidden === true);
    assert.equal(await page.locator("#motordetal-session-pill").textContent(), "Не подключён");
    await page.click("#settings-close");

    // 4. Live SSE auth_error during search immediately brings up the notice for Rossko
    await page.fill("#article-input", "W712/75");
    await page.click("#submit-button");
    await notice.waitFor({ state: "visible" });
    assert.equal(await page.locator("#supplier-notice-summary").textContent(), "Слетела авторизация: Rossko");

    // 5. Mobile 390px notice has no horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await notice.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, `Notice overflow=${overflow}`);

    // 6. Employee sees notice with "Сообщите администратору" and NO "Открыть настройки" button
    sessions.markUnauthorized("motordetal", undefined, { monitored: true, authLost: true });
    await login("Сотрудник", "emp-pass");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await notice.waitFor({ state: "visible" });
    assert.equal(await page.locator("#supplier-notice-summary").textContent(), "Слетела авторизация: MotorDetal");
    assert.match(await page.locator("#supplier-notice-list").textContent(), /Сообщите администратору/);
    assert.equal(await page.locator("#supplier-notice-settings").isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previousDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousDb;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  }
});
