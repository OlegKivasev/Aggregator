import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { attachPurchaseReference } from "../../src/backend/purchasing/purchase-offer.ts";

test("sectioned position settings configure pricing modes (search-only, full without order, full with order) and enforce them in UI & API", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-pos-pricing-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = "position-pricing-test-secret-32-bytes";

  const offer = attachPurchaseReference({
    supplier: "rossko",
    brand: "MANN",
    article: "W71295",
    title: "Фильтр масляный",
    price: 520,
    quantity: 8,
    deliveryDate: "2026-12-20",
    warehouse: "Склад Центр",
  }, { supplier: "rossko", partGuid: "fixture-guid", stockId: "fixture-stock" });
  let orderGatewayCalls = 0;

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: {
      streamSearch: async (_query, emit) => {
        emit({ type: "supplier_started", supplier: "rossko" });
        emit({ type: "result", result: offer });
        emit({ type: "supplier_completed", supplier: "rossko", count: 1 });
        emit({ type: "done" });
      },
      listSupplierSessions: () => [
        { supplier: "rossko", authorized: true, lastCheckedAt: null, lastAuthorizedAt: null },
      ],
      partKomOrderHistory: async () => ({ orders: [], limited: false }),
      supplierOrderHistory: async () => ({ orders: [], limited: false }),
      realCartOrder: {
        refresh: async (lines) => lines,
        choices: async () => ({}),
        prepare: async (_supplier, lines) => async () => {
          orderGatewayCalls += 1;
          return {
            confirmed: lines.map((item) => ({
              id: item.id,
              acceptedQuantity: item.quantity,
              orderIds: ["RSK-100500"],
              rosskoOrders: [{ orderId: "RSK-100500", quantity: item.quantity, price: item.result.price }],
            })),
            rejected: [],
          };
        },
      },
    },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  try {
    await new Promise((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const statusPut = await fetch(`${origin}/api/integration/1c/repairs/statuses`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${process.env.ONEC_REPAIRS_INTEGRATION_SECRET}`, "Content-Type": "application/json" },
      body: JSON.stringify({ statuses: ["В работе", "Готов к проверке"] }),
    });
    assert.equal(statusPut.status, 200);

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(() => {
      localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0");
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.href === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/notifications/orders" && route.request().method() === "GET") {
        // Keep real 403 enforcement from server by forwarding first, or let server decide if restricted.
        const response = await route.fetch();
        if (response.status() === 403) return route.fulfill({ response });
        return route.fulfill({
          status: 200,
          json: { unreadCount: 0, unreadCancellationCount: 0, latestId: 0, nextBefore: null, nextBeforePriority: null, entries: [] },
        });
      }
      return route.continue();
    });

    const login = async (fio, password) => {
      const res = await context.request.post(`${origin}/api/auth/login`, { data: { fio, password } });
      assert.equal(res.status(), 200);
    };
    const ready = async () => {
      await page.waitForFunction(() => window.aggregatorAuthState?.ready);
      await page.waitForTimeout(150);
    };

    // 1. Admin configures positions via redesigned sectioned UI
    await login("Администратор", "admin-pass-123");
    await page.goto(origin);
    await ready();

    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-users").click();
    await page.locator("#user-positions-open").click();

    const posDialog = page.locator("#user-positions-dialog");
    await posDialog.waitFor({ state: "visible" });
    await posDialog.getByRole("button", { name: "Новая должность" }).click();
    await posDialog.locator('#user-position-permissions input[value="markup"]').check();
    await posDialog.locator('#user-position-permissions input[value="repairs"]').check();
    await posDialog.getByRole("tab", { name: /Проценка/ }).click();

    // Check desktop sectioned layout: nav + panels side by side, no overflow
    const desktopMetrics = await posDialog.evaluate((el) => {
      const nav = el.querySelector("#user-positions-nav").getBoundingClientRect();
      const panels = el.querySelector(".user-positions-panels").getBoundingClientRect();
      return {
        overflow: el.scrollWidth > el.clientWidth + 1,
        sideBySide: nav.right <= panels.left + 1,
      };
    });
    assert.equal(desktopMetrics.overflow, false);
    assert.equal(desktopMetrics.sideBySide, true);

    // Default preset on new position: "Полная без заказа"
    const presetSearchOnly = posDialog.locator('[data-pricing-preset="search_only"]');
    const presetNoOrder = posDialog.locator('[data-pricing-preset="full_no_order"]');
    const presetWithOrder = posDialog.locator('[data-pricing-preset="full_with_order"]');
    const cartCheck = posDialog.locator('input[name="pricingCanUseCart"]');
    const orderCheck = posDialog.locator('input[name="pricingCanOrder"]');
    const historyCheck = posDialog.locator('input[name="pricingCanViewOrderHistory"]');
    const notifCheck = posDialog.locator('input[name="pricingCanViewOrderNotifications"]');
    const searchHistCheck = posDialog.locator('input[name="pricingCanUseSearchHistory"]');
    const garageCheck = posDialog.locator('input[name="pricingCanUseGarage"]');

    assert.equal(await presetNoOrder.getAttribute("aria-pressed"), "true");
    assert.equal(await cartCheck.isChecked(), true);
    assert.equal(await orderCheck.isChecked(), false);
    assert.equal(await orderCheck.isDisabled(), false);

    // Switch to "Полная с заказом" -> order becomes checked
    await presetWithOrder.click();
    assert.equal(await presetWithOrder.getAttribute("aria-pressed"), "true");
    assert.equal(await orderCheck.isChecked(), true);
    assert.equal(await posDialog.locator("#user-position-badge-pricing").textContent(), "С заказом");

    // Unchecking cart disables and unchecks ordering, switches to custom badge
    await cartCheck.uncheck();
    assert.equal(await orderCheck.isChecked(), false);
    assert.equal(await orderCheck.isDisabled(), true);
    assert.equal(await posDialog.locator("#user-position-pricing-custom").isVisible(), true);

    if (process.env.POSITION_SCREENSHOT_DIR) {
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(process.env.POSITION_SCREENSHOT_DIR, "positions-pricing-desktop.png") });
    }

    // Switch to Заказ-наряды section tab
    await posDialog.getByRole("tab", { name: /Заказ-наряды/ }).click();
    assert.equal(await posDialog.locator("#user-position-panel-repairs").isVisible(), true);
    assert.equal(await posDialog.locator("#user-position-panel-pricing").isVisible(), false);
    if (process.env.POSITION_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.POSITION_SCREENSHOT_DIR, "positions-repairs-desktop.png") });
    }

    // Mobile 390x844 check
    await page.setViewportSize({ width: 390, height: 844 });
    await posDialog.getByRole("tab", { name: /Проценка/ }).click();
    const mobileMetrics = await posDialog.evaluate((el) => {
      const nav = el.querySelector("#user-positions-nav").getBoundingClientRect();
      const panels = el.querySelector(".user-positions-panels").getBoundingClientRect();
      return {
        overflow: el.scrollWidth > el.clientWidth + 1,
        stacked: nav.bottom <= panels.top + 2,
      };
    });
    assert.equal(mobileMetrics.overflow, false);
    assert.equal(mobileMetrics.stacked, true);
    if (process.env.POSITION_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.POSITION_SCREENSHOT_DIR, "positions-pricing-mobile.png") });
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Save Position 1: Подборщик без заказа
    await posDialog.locator('#user-position-permissions input[value="repairs"]').uncheck();
    await presetNoOrder.click();
    await posDialog.getByRole("textbox", { name: "Название" }).fill("Подборщик без заказа");
    await posDialog.getByRole("button", { name: "Сохранить" }).click();
    await posDialog.getByText("Проценка: Полная без заказа").waitFor();

    // Save Position 2: Закупщик с заказом
    await posDialog.getByRole("button", { name: "Новая должность" }).click();
    await posDialog.locator('#user-position-permissions input[value="markup"]').check();
    await posDialog.getByRole("textbox", { name: "Название" }).fill("Закупщик с заказом");
    await presetWithOrder.click();
    await posDialog.getByRole("button", { name: "Сохранить" }).click();
    await posDialog.getByText("Проценка: Полная с заказом").waitFor();

    // Save Position 3: Только поиск
    await posDialog.getByRole("button", { name: "Новая должность" }).click();
    await posDialog.locator('#user-position-permissions input[value="markup"]').check();
    await posDialog.getByRole("textbox", { name: "Название" }).fill("Только поиск");
    await presetSearchOnly.click();
    assert.equal(await cartCheck.isChecked(), false);
    assert.equal(await historyCheck.isChecked(), false);
    assert.equal(await notifCheck.isChecked(), false);
    assert.equal(await searchHistCheck.isChecked(), false);
    assert.equal(await garageCheck.isChecked(), false);
    await posDialog.getByRole("button", { name: "Сохранить" }).click();
    await posDialog.getByText("Проценка: Только поиск").waitFor();

    if (process.env.POSITION_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.POSITION_SCREENSHOT_DIR, "positions-directory-desktop.png") });
    }
    await posDialog.getByRole("button", { name: "Закрыть должности" }).click();

    const { positions } = await (await context.request.get(`${origin}/api/users/positions`)).json();
    const posByName = new Map(positions.map((p) => [p.name, p]));

    for (const [fio, posName] of [
      ["Подборщик Иван", "Подборщик без заказа"],
      ["Закупщик Пётр", "Закупщик с заказом"],
      ["Поиск Сергей", "Только поиск"],
    ]) {
      const res = await context.request.post(`${origin}/api/users`, {
        data: { fio, password: "emp-password-123", permissions: ["markup"], positionId: posByName.get(posName).id },
      });
      assert.equal(res.status(), 201);
    }

    // 2. Employee "Подборщик без заказа": full pricing UI EXCEPT checkout/ordering
    await login("Подборщик Иван", "emp-password-123");
    await page.goto(origin);
    await ready();

    assert.equal(await page.locator("#history-toggle").isVisible(), true);
    assert.equal(await page.locator("#order-notifications-trigger").isVisible(), true);
    assert.equal(await page.locator("#garage-toggle").isVisible(), true);

    await page.locator("#article-input").fill("W71295");
    await page.locator("#submit-button").click();
    await page.locator("#results-body .cart-offer-button").first().waitFor({ state: "visible" });
    assert.equal(await page.locator("#results-body .garage-offer-button").first().isVisible(), true);

    // Search history recorded and opens on focus
    await page.locator("#article-input").focus();
    await page.locator("#article-input-history").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");

    // Add to cart & open cart modal: checkout button is simply hidden without any notice text
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.locator("#cart-toggle").waitFor({ state: "visible" });
    await page.locator("#cart-toggle").click();
    await page.locator("#cart-modal").waitFor({ state: "visible" });
    await page.locator("#cart-items tr[data-cart-item-id]").first().waitFor({ state: "visible" });
    assert.equal(await page.locator("#cart-checkout").isVisible(), false);
    assert.equal(await page.locator("#cart-modal").getByText(/Оформление заказов недоступно/).count(), 0);
    await page.locator("#cart-close").click();

    // Direct API call to /api/cart/order must return 403
    const forbiddenOrder = await context.request.post(`${origin}/api/cart/order`, {
      data: { revision: 1, supplier: "rossko", itemIds: [], details: {} },
    });
    assert.equal(forbiddenOrder.status(), 403);

    // 3. Employee "Закупщик с заказом": can checkout & place real order
    await login("Закупщик Пётр", "emp-password-123");
    await page.goto(origin);
    await ready();

    await page.locator("#cart-toggle").waitFor({ state: "visible" });
    await page.locator("#cart-toggle").click();
    await page.locator("#cart-modal").waitFor({ state: "visible" });
    await page.locator("#cart-items tr[data-cart-item-id]").first().waitFor({ state: "visible" });
    assert.equal(await page.locator("#cart-checkout").isVisible(), true);

    await page.locator("#cart-select-all").check();
    await page.locator("#cart-checkout").click();
    await page.locator("#cart-order-confirm").waitFor({ state: "visible" });
    await page.locator("#cart-order-accept").click();
    await page.locator("#cart-order-receipt").getByText(/RSK-100500/).waitFor();
    assert.equal(orderGatewayCalls, 1);
    await page.locator("#cart-order-cancel").click();
    await page.locator("#cart-close").click();

    // 4. Employee "Только поиск": cart, history, notifications, garage, search history ALL hidden & zero pricing 403s on load
    const forbiddenPricingCalls = [];
    page.on("response", (res) => {
      const pathname = new URL(res.url()).pathname;
      if (res.status() === 403 && /^\/api\/(?:cart|order-history|order-cancellations|notifications\/orders|garage)/.test(pathname)) {
        forbiddenPricingCalls.push(pathname);
      }
    });
    await login("Поиск Сергей", "emp-password-123");
    await page.goto(origin);
    await ready();

    assert.deepEqual(forbiddenPricingCalls, []);
    assert.equal(await page.locator("#cart-toggle").isVisible(), false);
    assert.equal(await page.locator("#history-toggle").isVisible(), false);
    assert.equal(await page.locator("#order-notifications-trigger").isVisible(), false);
    assert.equal(await page.locator("#garage-toggle").isVisible(), false);

    // Search still works cleanly, but cart & garage buttons on rows are hidden
    await page.locator("#article-input").fill("W71295");
    await page.locator("#submit-button").click();
    await page.locator("#results-body tr").first().waitFor({ state: "visible" });
    assert.equal(await page.locator("#results-body .cart-offer-button").first().isVisible(), false);
    assert.equal(await page.locator("#results-body .cart-quantity").first().isVisible(), false);
    assert.equal(await page.locator("#results-body .garage-offer-button").first().isVisible(), false);

    // Search history dropdown stays closed when disabled
    await page.locator("#article-input").focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.locator("#article-input-history").isVisible(), false);

    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
    else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(directory, { recursive: true, force: true });
  }
});
