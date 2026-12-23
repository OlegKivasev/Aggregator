import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("Recommended brands (settings + inline pricing star + pulsing 5-star tab + filter highlight) and PC Cart/History tabs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-rec-brands-pc-tabs-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");

  const mockOffers = [
    {
      supplier: "rossko",
      brand: "Covetta",
      article: "355008",
      title: "Сальник коленвала 35x50x8",
      price: 420,
      quantity: 5,
      warehouse: "Москва",
      deliveryDate: new Date(Date.now() + 86400_000).toISOString(),
      isAnalog: false,
      offerId: "offer-covetta-1",
    },
    {
      supplier: "armtek",
      brand: "Corteco",
      article: "355008",
      title: "Манжета уплотнительная коленвала",
      price: 510,
      quantity: 3,
      warehouse: "Казань",
      deliveryDate: new Date(Date.now() + 2 * 86400_000).toISOString(),
      isAnalog: false,
      offerId: "offer-corteco-1",
    },
    {
      supplier: "part-kom",
      brand: "Febest",
      article: "355008",
      title: "Сальник привода переднего",
      price: 290,
      quantity: 10,
      warehouse: "Нижний Новгород",
      deliveryDate: new Date(Date.now() + 3 * 86400_000).toISOString(),
      isAnalog: false,
      offerId: "offer-febest-1",
    },
  ];

  const server = createAggregatorServer({
    application: {
      streamSearch: async (query, emit) => {
        emit({ type: "search_started", article: query.article, suppliers: ["rossko", "armtek", "part-kom"] });
        for (const result of mockOffers) {
          emit({ type: "result", result });
          emit({ type: "supplier_status", supplier: result.supplier, status: "completed" });
        }
        emit({ type: "search_completed", article: query.article });
      },
      listSupplierSessions: () => [
        { supplier: "rossko", authorized: true, lastCheckedAt: null, lastAuthorizedAt: null },
        { supplier: "armtek", authorized: true, lastCheckedAt: null, lastAuthorizedAt: null },
        { supplier: "part-kom", authorized: true, lastCheckedAt: null, lastAuthorizedAt: null },
      ],
    },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  const pageErrors = [];

  try {
    await new Promise((res) => server.listen(0, "127.0.0.1", res));
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    let cartFetchCount = 0;
    // Mock cart & order history endpoints so PC tabs render cleanly without live supplier creds
    await page.route("**/api/cart", async (route) => {
      if (route.request().method() === "GET") {
        cartFetchCount += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ revision: 1, count: 0, items: [], pendingIds: [], testing: false, tabs: [] }),
        });
        return;
      }
      await route.continue();
    });
    await page.route("**/api/orders/history**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ orders: [], limited: false }),
      });
    });
    await page.route("**/api/order-cancellations**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ notices: [], total: 0 }),
      });
    });

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.fill("#auth-fio", "Администратор");
    await page.fill("#auth-password", "admin-pass-123");
    await page.click("#auth-login-button");
    await page.waitForSelector("#auth-screen[hidden]", { state: "attached", timeout: 10_000 });

    // 1. Open Settings -> Recommended brands and add a rule for Covetta + "сальники, манжеты" with 4 stars
    await page.click("#settings-toggle");
    await page.waitForSelector("#settings-drawer:not([hidden])");
    await page.click("#settings-tab-recommended-brands");
    await page.fill("[data-rb-brand]", "Covetta");
    await page.fill("[data-rb-keywords]", "сальники, манжеты");
    await page.click('[data-rb-stars-host] [data-star-value="4"]');
    await page.fill("[data-rb-note]", "Проверенные сальники — 4★");
    await page.click("[data-rb-add]");
    await page.waitForSelector(".recommended-brand-rule-row");
    const ruleText = await page.textContent(".recommended-brand-rule-row");
    assert.match(ruleText || "", /★★★★☆/);

    // Live tester check
    await page.fill("[data-rb-test-brand]", "Covetta");
    await page.fill("[data-rb-test-title]", "Сальник коленвала 35x50x8");
    const hitText = await page.textContent("[data-rb-test-result]");
    assert.match(hitText || "", /Рекомендуется/);
    await page.fill("[data-rb-test-title]", "Фильтр масляный");
    const missText = await page.textContent("[data-rb-test-result]");
    assert.match(missText || "", /Не подходит/);

    // Close settings
    await page.click("#settings-close");
    await page.waitForSelector("#settings-drawer[hidden]", { state: "attached" });

    // 2. Search in Pricing ("Проценка")
    await page.fill("#article-input", "355008");
    await page.click("#submit-button");
    await page.waitForSelector("#results-body tr.main-result-row", { timeout: 10_000 });

    // Verify pulsing tab is visible at the end of #results-delivery-tabs with label "Рекомендации к покупке (1)" and no stars inside the tab
    const recTab = page.locator('#results-delivery-tabs [data-delivery-window="recommended"]');
    await recTab.waitFor({ state: "visible" });
    const recTabText = await recTab.textContent();
    assert.ok(!(recTabText || "").includes("★"), `Tab label should not contain stars, got: ${recTabText}`);
    assert.match(recTabText || "", /Рекомендации к покупке \(1\)/);

    // Verify Covetta shows 4 stars in table and in Brand filter
    const covettaRating = await page.locator('#results-body tr.main-result-row', { hasText: "Covetta" }).locator(".offer-recommend-star__rating").textContent();
    assert.equal(covettaRating, "★★★★");
    const recBrandFilter = page.locator('[data-filter-values="brand"] .filters-sidebar__value--recommended[data-filter-value="COVETTA"], [data-filter-values="brand"] .filters-sidebar__value--recommended[data-filter-value="Covetta"]').first();
    await recBrandFilter.waitFor({ state: "visible" });
    assert.match((await recBrandFilter.textContent()) || "", /★★★★/);

    // Click the pulsing recommendation tab -> only Covetta row is shown
    await recTab.click();
    const recRowBrands = await page.locator("#results-body tr.main-result-row .offer-brand-cell__name").allTextContents();
    assert.deepEqual(recRowBrands, ["Covetta"]);

    // Switch back to "Все предложения" and mark Corteco directly in Pricing via the star popover
    await page.click('#results-delivery-tabs [data-delivery-window="all"]');
    await page.waitForFunction(() => document.querySelectorAll("#results-body tr.main-result-row").length === 3);

    const cortecoStar = page.locator('#results-body tr.main-result-row', { hasText: "Corteco" }).locator(".offer-recommend-star");
    await cortecoStar.click();
    await page.waitForSelector(".offer-recommend-popover:not([hidden])");
    // Pick 3 stars in quick popover, click suggested keyword chip "+ манжета" and submit
    await page.click('[data-rb-quick-stars] [data-star-value="3"]');
    const chip = page.locator(".offer-recommend-popover__chip", { hasText: "манжета" }).first();
    if (await chip.count()) await chip.click();
    await page.click("[data-rb-quick-submit]");
    await page.waitForFunction(() => {
      const btn = document.querySelector('#results-delivery-tabs [data-delivery-window="recommended"]');
      return btn && !btn.hidden && (btn.textContent || "").includes("Рекомендации к покупке (2)");
    });
    const cortecoRating = await page.locator('#results-body tr.main-result-row', { hasText: "Corteco" }).locator(".offer-recommend-star__rating").textContent();
    assert.equal(cortecoRating, "★★★");

    // Both Covetta and Corteco should now be highlighted in the Brand filter
    assert.equal(await page.locator('[data-filter-values="brand"] .filters-sidebar__value--recommended').count(), 2);

    // 3. PC Desktop Workspace: Cart & Order History open as standalone PC tabs (not <dialog open>)
    const isDesktop = await page.evaluate(() => document.documentElement.classList.contains("desktop-workspace"));
    assert.equal(isDesktop, true, "Expected desktop-workspace mode on 1440x900");

    // Open Order History via #history-toggle -> opens #history-function PC tab
    await page.click("#history-toggle");
    await page.waitForSelector("#history-function:not([hidden])");
    const historyDialogOpen = await page.evaluate(() => Boolean(document.getElementById("history-modal")?.open));
    assert.equal(historyDialogOpen, false, "History must open as a PC tab, not a modal dialog");
    assert.equal(await page.locator("#history-function .history-workspace-root--pc").count(), 1);

    // Close Order History PC tab via its × button
    await page.click("#history-close");
    await page.waitForSelector("#history-function[hidden]", { state: "attached" });

    // Open Cart via PC sidebar "Подбор" -> "Корзина поставщиков"
    await page.click('.dw-section-btn[data-dw-section-id="sourcing"]');
    const cartFlyoutItem = page.locator("#dw-section-flyout button", { hasText: "Корзина поставщиков" }).first();
    await cartFlyoutItem.waitFor({ state: "visible" });
    await cartFlyoutItem.click();
    await page.waitForSelector("#cart-function:not([hidden])");
    const cartDialogOpen = await page.evaluate(() => Boolean(document.getElementById("cart-modal")?.open));
    assert.equal(cartDialogOpen, false, "Cart must open as a PC tab, not a modal dialog");
    assert.equal(await page.locator("#cart-function .cart-workspace-root--pc").count(), 1);

    // Verify #cart-refresh button is placed between #cart-clear and #cart-close and refreshes cart on click
    const actionIds = await page.evaluate(() => [...document.querySelectorAll("#cart-function .cart-header-actions > button")].map((b) => b.id));
    assert.deepEqual(actionIds, ["cart-clear", "cart-refresh", "cart-close"]);
    const fetchesBefore = cartFetchCount;
    await page.click("#cart-refresh");
    await page.waitForFunction(() => !document.getElementById("cart-refresh")?.disabled);
    assert.ok(cartFetchCount > fetchesBefore, "Clicking #cart-refresh must trigger GET /api/cart");

    // Close Cart PC tab via its × button
    await page.click("#cart-close");
    await page.waitForSelector("#cart-function[hidden]", { state: "attached" });

    // 4. Mobile check (390x844): zero horizontal overflow & history opens as classic <dialog>
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const mobilePage = await mobileCtx.newPage();
    mobilePage.on("pageerror", (err) => pageErrors.push(String(err)));
    await mobilePage.route("**/api/orders/history**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ orders: [], limited: false }) });
    });
    await mobilePage.route("**/api/order-cancellations**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ notices: [], total: 0 }) });
    });
    await mobilePage.goto(origin, { waitUntil: "domcontentloaded" });
    await mobilePage.fill("#auth-fio", "Администратор");
    await mobilePage.fill("#auth-password", "admin-pass-123");
    await mobilePage.click("#auth-login-button");
    await mobilePage.waitForSelector("#auth-screen[hidden]", { state: "attached", timeout: 10_000 });
    const mobileOverflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(mobileOverflow <= 1, `Expected no mobile horizontal overflow, got ${mobileOverflow}px`);
    await mobilePage.click("#history-toggle");
    await mobilePage.waitForFunction(() => Boolean(document.getElementById("history-modal")?.open));
    await mobileCtx.close();

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

    // 5. Backend API validation & RBAC check for /api/ui-preferences/recommended-brands
    const badRes = await page.request.put(`${origin}/api/ui-preferences/recommended-brands`, {
      data: { rules: [{ id: "bad-1", enabled: true, brand: "", keywords: "сальники", article: "", supplier: "", note: "" }] },
    });
    assert.equal(badRes.status(), 400, "Empty brand must be rejected with 400");

    const badStarsRes = await page.request.put(`${origin}/api/ui-preferences/recommended-brands`, {
      data: { rules: [{ id: "bad-2", enabled: true, brand: "Covetta", keywords: "", article: "", supplier: "", note: "", stars: 6 }] },
    });
    assert.equal(badStarsRes.status(), 400, "Stars outside 1..5 must be rejected with 400");

    const getRes = await page.request.get(`${origin}/api/ui-preferences/recommended-brands`);
    assert.equal(getRes.status(), 200);
    const getBody = await getRes.json();
    assert.equal(getBody.rules.length, 2);
    assert.equal(getBody.rules[0].stars, 4);
    assert.equal(getBody.rules[1].stars, 3);

    // Non-admin user can GET recommended brands (200) but cannot PUT (403)
    const worker = auth.createUser({ fio: "Механик Тестовый", password: "worker-pass-123", permissions: ["markup"] });
    assert.ok(worker.id);
    const workerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const workerPage = await workerCtx.newPage();
    const workerLogin = await workerPage.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Механик Тестовый", password: "worker-pass-123" },
    });
    assert.equal(workerLogin.status(), 200);
    const workerGet = await workerPage.request.get(`${origin}/api/ui-preferences/recommended-brands`);
    assert.equal(workerGet.status(), 200);
    const workerPut = await workerPage.request.put(`${origin}/api/ui-preferences/recommended-brands`, {
      data: { rules: [] },
    });
    assert.equal(workerPut.status(), 403);
    await workerCtx.close();
  } finally {
    await browser?.close();
    server.close();
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
