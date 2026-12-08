import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { SearchApplicationService } from "../../src/backend/application/search-application-service.ts";
import { RealOrderApplicationService } from "../../src/backend/application/real-order-application-service.ts";
import { SupplierSessionManager } from "../../src/backend/session/session-manager.ts";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { attachPurchaseReference } from "../../src/backend/purchasing/purchase-offer.ts";
import { formatDeliveryDate } from "../../src/frontend/supplier-search-summary.js";
import { CartError } from "../../src/backend/purchasing/cart-application-service.ts";
import { SupplierAuthError, SupplierIntegrationError } from "../../src/backend/errors.ts";
import { parsePartKomOrderHistory } from "../../src/backend/suppliers/part-kom/part-kom-order.ts";
import { parseArmtekOrderHistory } from "../../src/backend/suppliers/armtek/armtek-order.ts";
import { parseRosskoOrderHistory } from "../../src/backend/suppliers/rossko/rossko-api-adapter.ts";
import { listForumAutoOrderHistory, parseForumAutoApiResponse, parseForumAutoOrderHistory } from "../../src/backend/suppliers/forum-auto/forum-auto-api-adapter.ts";
import { parseAutopiterInvoiceItems } from "../../src/backend/suppliers/autopiter/autopiter-history.ts";
import { parseSupplierXml } from "../../src/backend/suppliers/soap-xml.ts";

// The browser uses a real local cart server; supplier searches and checks are fictional fixtures.
const supplierOrigins = { armtek: "https://etp.armtek.ru/", "part-kom": "https://www.part-kom.ru/",
  "forum-auto": "https://itrade.forum-auto.ru/", rossko: "https://samara.rossko.ru/", autopiter: "https://autopiter.ru/" };
const offer = (supplier, quantity, reference, delivery = {}, title = "Тестовый фильтр <img src=x onerror=window.cartXss=1>") => attachPurchaseReference({ supplier, brand: "TEST", article: "A1", title,
  quantity, price: supplier === "armtek" ? 100 : 120, warehouse: "Тестовый склад", deliveryDate: null, deliveryDateApproximate: false,
  link: supplierOrigins[supplier], ...delivery }, reference);

async function withCartPage(check, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-cart-browser-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousMode = process.env.NODE_ENV;
  process.env.GARAGE_DB_PATH = join(directory, "cart.sqlite");
  process.env.NODE_ENV = "test";
  let server;
  let browser;
  const orderCalls = [];
  const refreshCalls = [];
  const searchCalls = [];
  try {
    const suppliers = options.allSuppliers ? ["armtek", "part-kom", "forum-auto", "rossko"] : ["armtek", "part-kom"];
    if (options.autopiter) suppliers.push("autopiter");
    const sessions = suppliers.map((supplier) => ({ supplier, authorized: supplier === "rossko" ? options.rosskoAuthorized ?? true : true, lastCheckedAt: null, lastAuthorizedAt: null }));
    const application = {
      getRosskoOrderSettings: options.rosskoSettings?.get,
      saveRosskoOrderSettings: options.rosskoSettings?.save,
      authorizeRossko: async () => { const session = sessions.find((item) => item.supplier === "rossko"); session.authorized = true; return session; },
      logoutRossko: () => { const session = sessions.find((item) => item.supplier === "rossko"); session.authorized = false; options.rosskoSettings?.logout?.(); return session; },
      partKomOrderHistory: options.partKomOrderHistory ?? (async () => ({ orders: [], limited: false })),
      supplierOrderHistory: options.supplierOrderHistory ?? (async () => ({ orders: [], limited: false })),
      listSupplierSessions: () => sessions,
      getApplicabilityApiKeyState: () => ({ configured: false, persistent: false, maskedKey: null }),
      getApplicabilityProxyState: () => ({ persistent: false, activeRouteId: null, proxies: [], directLimited: false,
        usage: { requestCount: 0 }, directUsage: { requestCount: 0, secondsUntilReset: null } }),
      getApplicabilityCachedBrands: () => [],
      listApplicabilitySavedArticles: () => ({ articles: [], brandCounts: [], hasMore: false }),
      streamSearch: async (query, emit, signal) => {
        searchCalls.push(structuredClone(query));
        if (options.streamSearch) return options.streamSearch(query, emit, signal);
        emit({ type: "search_started", article: query.article, suppliers });
        if (options.failedSearchSupplier && query.suppliers?.length === 1 && query.suppliers[0] === options.failedSearchSupplier) {
          emit({ type: "supplier_status", supplier: options.failedSearchSupplier, status: "error" });
          emit({ type: "search_completed", article: query.article }); return;
        }
        if (query.suppliers?.length === 1 && options.missingSearchSuppliers?.includes(query.suppliers[0])) {
          emit({ type: "supplier_status", supplier: query.suppliers[0], status: "completed" });
          emit({ type: "search_completed", article: query.article }); return;
        }
        if (query.mode === "analogs" && options.analogOffers) {
          for (const result of options.analogOffers) emit({ type: "result", result });
          for (const supplier of suppliers) emit({ type: "supplier_status", supplier, status: "completed" });
          emit({ type: "search_completed", article: query.article }); return;
        }
        emit({ type: "result", result: offer("armtek", options.stock ?? 4, { supplier: "armtek", keyzak: "TEST01",
          ...(options.armtekReturnDays !== undefined ? { returnDays: options.armtekReturnDays } : {}) }, options.deliveries?.armtek, options.title) });
        emit({ type: "result", result: offer("part-kom", 3, { supplier: "part-kom", makerId: "101", providerId: "202" }, options.deliveries?.partkom, options.title) });
        if (options.allSuppliers) {
          emit({ type: "result", result: offer("forum-auto", 3, { supplier: "forum-auto", warehouse: "Тестовый склад", gid: "fixture-gid" }, options.deliveries?.forum, options.title) });
          emit({ type: "result", result: offer("rossko", 3, { supplier: "rossko", partGuid: "fixture-guid", stockId: "fixture-stock" }, options.deliveries?.rossko, options.title) });
          emit({ type: "supplier_status", supplier: "forum-auto", status: "completed" });
          emit({ type: "supplier_status", supplier: "rossko", status: "completed" });
        }
        for (const result of options.extraOffers ?? []) emit({ type: "result", result });
        if (options.autopiter) {
          emit({ type: "result", result: offer("autopiter", 7, { supplier: "autopiter", detailUid: "fixture-detail", sellerId: "10" }, { isReturnable: true }) });
          emit({ type: "supplier_status", supplier: "autopiter", status: "completed" });
        }
        emit({ type: "supplier_status", supplier: "armtek", status: "completed" });
        emit({ type: "supplier_status", supplier: "part-kom", status: "completed" });
        emit({ type: "search_completed", article: query.article });
      },
      realCartOrder: {
        refresh: async (lines, signal) => { refreshCalls.push(structuredClone(lines)); await options.refreshGate?.(); if (options.refresh) return options.refresh(lines, signal); return lines.map((line) => ({ ...structuredClone(line),
          result: { ...line.result, price: options.refreshedPrice ?? line.result.price } })); },
        choices: async () => ({ partKom: { deliveries: [{ id: "regular", label: "Обычная доставка", type: "regular" }] },
          rossko: { deliveries: [{ id: "delivery", label: "Доставка", addressId: null }],
            payments: [{ id: "bank", label: "Оплата банковским платежом" }], companies: [] } }),
        prepare: async (_supplier, lines) => async (_attemptId, signal) => {
          orderCalls.push(structuredClone(lines));
          await options.testGate?.(signal);
          if (lines[0].reference.supplier === "forum-auto" && options.forumAutoRefusal) {
            return { confirmed: [], rejected: [{ id: lines[0].id, message: options.forumAutoRefusal }] };
          }
          if (options.confirmOrders) return options.confirmOrders(lines);
          return { confirmed: lines.map((line) => {
            const orderId = options.orderIdForLine?.(line) ?? `fixture-${line.reference.supplier}`;
            return { id: line.id, acceptedQuantity: line.quantity, orderIds: [orderId],
            ...(line.reference.supplier === "part-kom" && options.partKomReceipt ? { partKomOrders: [{ orderNumber: "fixture-part-kom",
              quantity: line.quantity, ...options.partKomReceipt }] } : {}),
            ...(line.reference.supplier === "forum-auto" && options.forumAutoReceipt ? { forumAutoOrder: {
              orderId: "fixture-forum-auto", orderedQuantity: line.quantity, ...options.forumAutoReceipt } } : {}),
            ...(line.reference.supplier === "rossko" && options.rosskoReceipt ? { rosskoOrders: [{
              orderId, quantity: line.quantity, ...options.rosskoReceipt }] } : {}),
            ...(line.reference.supplier === "armtek" && options.armtekReceipt ? { armtekOrders: [{
              orderId, quantity: line.quantity, ...options.armtekReceipt }] } : {}) };
          }), rejected: [] };
        },
      },
    };
    const auth = options.authenticated ? new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "fixture-admin-password") : undefined;
    server = createAggregatorServer({ application, publicDir: resolve("src/frontend"), auth });
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: options.viewport ?? { width: 1366, height: 850 }, reducedMotion: options.reducedMotion ?? "no-preference",
      timezoneId: options.timezoneId ?? (options.fixedTime ? "UTC" : undefined) });
    if (auth) {
      const login = await page.request.post(`${origin}/api/auth/login`, { data: { fio: "Администратор", password: "fixture-admin-password" } });
      assert.equal(login.status(), 200);
    }
    if (options.fixedTime) await page.clock.setFixedTime(new Date(options.fixedTime));
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      if (process.env.TEST_BOOTSTRAP_CSS && route.request().url() === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css") {
        return route.fulfill({ path: process.env.TEST_BOOTSTRAP_CSS, contentType: "text/css" });
      }
      return new URL(route.request().url()).origin === origin ? route.continue() : route.abort();
    });
    await page.addInitScript(({ suppliers, preserve, legacyMarkup }) => {
      if (preserve && sessionStorage.getItem("markup-test-initialized")) return;
      localStorage.setItem("autoservice.supplierVisibility", JSON.stringify(suppliers));
      localStorage.setItem("autoservice.searchState", JSON.stringify({ activeTabId: "cart-test", tabs: [{ id: "cart-test", article: "A1", enabledSuppliers: suppliers, results: [], markupPercent: legacyMarkup }] }));
      if (preserve) sessionStorage.setItem("markup-test-initialized", "true");
    }, { suppliers, preserve: options.preserveSearchState, legacyMarkup: options.legacyMarkup });
    await page.goto(origin);
    await page.locator('#armtek-auth-form[data-authorized="true"]').waitFor({ state: "attached" });
    await page.locator("#article-input").fill("A1");
    await page.locator("#submit-button").click();
    await page.waitForFunction((count) => document.querySelectorAll("#results-body .cart-offer-button").length === count, suppliers.length + (options.extraOffers?.length ?? 0));
    await check(page, { orderCalls, refreshCalls, searchCalls, origin });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    if (server?.listening) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousMode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousMode;
    await rm(directory, { recursive: true, force: true });
  }
}

async function openCheckout(page) {
  if (!await page.locator("#cart-items .cart-item-select:checked").count()) await page.locator("#cart-select-all").check();
  await page.locator("#cart-checkout").click();
  await page.waitForFunction(() => document.querySelector("#cart-order-confirm").open);
}

async function assertMobileDialogFits(page, selector) {
  const clipped = await page.locator(selector).evaluate((dialog) => {
    const outer = dialog.getBoundingClientRect();
    const problems = [];
    if (outer.left < 0 || outer.right > innerWidth || outer.top < 0 || outer.bottom > innerHeight + 1) problems.push({ dialog: outer.toJSON(), width: innerWidth, height: innerHeight });
    for (const node of [dialog, ...dialog.querySelectorAll(".cart-content, .cart-table-scroll, table, td, input, select, button, .history-card")]) {
      if (!node.getClientRects().length) continue;
      const box = node.getBoundingClientRect();
      if (box.left < outer.left || box.right > outer.right + 1 || node.scrollWidth > node.clientWidth + 1) {
        problems.push({ tag: node.tagName, className: node.className, text: node.textContent.slice(0, 80) });
      }
    }
    return problems;
  });
  assert.deepEqual(clipped, [], `${selector} must fit without horizontal scrolling`);
  assert.equal(await page.locator(`${selector} .cart-content`).evaluate((node) => node.scrollHeight <= node.clientHeight + 1), true,
    "The whole mobile dialog scrolls; its content must not become a separate vertical pane");
}

async function openGarageWithFirstOffer(page, { all = false, quantity = 1, beforeOpen } = {}) {
  const origin = new URL(page.url()).origin;
  const created = await page.request.post(`${origin}/api/garage/vehicles`, { data: { name: "Гранта" } });
  assert.equal(created.status(), 201);
  const { vehicle } = await created.json();
  const buttons = page.locator("#results-body .garage-offer-button");
  for (let index = 0; index < (all ? await buttons.count() : 1); index++) {
    const offerId = await buttons.nth(index).getAttribute("data-garage-offer-id");
    const current = await (await page.request.get(`${origin}/api/garage/vehicles/${vehicle.id}`)).json();
    const added = await page.request.post(`${origin}/api/garage/vehicles/${vehicle.id}/items`, {
      data: { vehicleRevision: current.vehicle.revision, offerId, markupPercent: 35, requiredQuantity: quantity },
    });
    assert.equal(added.status(), 201);
  }
  await beforeOpen?.();
  await page.reload();
  const button = page.locator(`.garage-vehicles__button[data-vehicle-id="${vehicle.id}"]`);
  await button.waitFor({ state: "attached" });
  if (!await button.isVisible()) await page.locator("#garage-toggle").click();
  await button.click();
  await page.locator('#garage-items td[data-garage-column="article"]').first().waitFor();
  await page.waitForFunction(() => document.querySelector("#garage-view").getAttribute("aria-busy") === "false");
  return vehicle.id;
}

test("each new pricing search clears the table filter and restores supplier rows", async () => {
  await withCartPage(async (page, { searchCalls }) => {
    for (const article of ["A2", "A3"]) {
      await page.locator("#table-search").fill("NO-MATCHING-PART");
      await page.waitForFunction(() => document.querySelectorAll("#results-body .main-result-row").length === 0);
      await page.locator("#article-input").fill(article);
      if (article === "A2") await page.locator("#submit-button").click();
      else await page.locator("#article-input").press("Enter");
      await page.waitForFunction(() => document.querySelectorAll("#results-body .main-result-row").length === 2);
      assert.equal(await page.locator("#table-search").inputValue(), "");
      assert.equal(searchCalls.at(-1).article, article);
    }
  });
});

test("main pricing searches VAZ spellings, keeps original offers and scopes the notice to its persisted tab", async () => {
  const sessions = new SupplierSessionManager();
  const adapterCalls = [];
  const spellings = { armtek: "1119-2902712-00", "part-kom": "11190-2902712-00" };
  const fixedModelArticle = "11196-2902712-00";
  const adapters = Object.keys(spellings).map((supplier) => {
    sessions.markAuthorized(supplier);
    const availableArticles = ["A1", spellings[supplier]];
    if (supplier === "armtek") availableArticles.push(fixedModelArticle);
    return { id: supplier, displayName: supplier, timeoutMs: 1000,
      ensureSession: async () => sessions.getSession(supplier),
      search: async (query, _context, onResult) => {
        adapterCalls.push({ supplier, article: query.article });
        if (!availableArticles.includes(query.article)) return;
        onResult(offer(supplier, 3, supplier === "armtek" ? { supplier, keyzak: "TEST01" }
          : { supplier, makerId: "101", providerId: "202" }, { article: query.article }));
      } };
  });
  const service = new SearchApplicationService(adapters, sessions, (supplier) => sessions.markUnauthorized(supplier));
  await withCartPage(async (page, { origin, orderCalls, searchCalls }) => {
    const notice = page.locator("#article-variant-notice");
    const noticeText = notice.locator("#article-variant-notice-text");
    assert.equal(await notice.isVisible(), false);
    const search = async (article, expectedRows = 2) => {
      await page.locator("#article-input").fill(article);
      await page.locator("#submit-button").click();
      await page.waitForFunction(() => document.querySelector("#results-panel").getAttribute("aria-busy") === "false");
      assert.equal(await page.locator("#results-body .main-result-row").count(), expectedRows);
    };
    await search("1119-2902712");
    const firstTab = await page.locator("#search-tabs-list .active").getAttribute("data-tab-id");
    assert.equal(await notice.isVisible(), true);
    const firstNotice = "Также ищем по артикулам 11190-2902712, 1119-2902712-00, 11190-2902712-00.";
    assert.equal(await noticeText.innerText(), firstNotice);
    assert.equal(await notice.evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(255, 248, 231)");
    assert.deepEqual((await page.locator('#results-body [data-column="article"]').allTextContents()).map((value) => value.trim()).sort(), Object.values(spellings).sort());
    assert.deepEqual(searchCalls.map(({ article }) => article), ["A1", "1119-2902712"]);
    for (const supplier of Object.keys(spellings)) {
      assert.deepEqual(adapterCalls.filter((call) => call.supplier === supplier).map(({ article }) => article),
        ["A1", "1119-2902712", "11190-2902712", "1119-2902712-00", "11190-2902712-00"]);
    }
    const fullOffer = page.locator("#results-body .main-result-row").filter({ has: page.locator('[data-column="article"]', { hasText: spellings["part-kom"] }) });
    await fullOffer.locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    const cart = await (await page.request.get(`${origin}/api/cart`)).json();
    assert.equal(cart.items[0].result.article, spellings["part-kom"]);
    assert.equal(cart.items[0].result.supplier, "part-kom");
    assert.deepEqual(orderCalls, []);
    await page.locator("#new-tab-button").click();
    assert.equal(await notice.isVisible(), false);
    await search("11190-2902712-00");
    assert.equal(await noticeText.innerText(), "Также ищем по артикулам 1119-2902712-00, 11190-2902712, 1119-2902712.");
    await page.locator(`#search-tabs-list [data-tab-id="${firstTab}"]`).click();
    assert.equal(await noticeText.innerText(), firstNotice);
    await page.reload();
    await page.locator("#results-body .main-result-row").first().waitFor();
    assert.equal(await noticeText.innerText(), firstNotice);
    const searchCount = searchCalls.length;
    const adapterCallCount = adapterCalls.length;
    await search("11196-2902712", 1);
    assert.equal(await noticeText.innerText(), `Также ищем по артикулу ${fixedModelArticle}.`);
    assert.equal((await page.locator('#results-body [data-column="article"]').innerText()).trim(), fixedModelArticle);
    assert.deepEqual(searchCalls.slice(searchCount).map(({ article }) => article), ["11196-2902712"]);
    for (const supplier of Object.keys(spellings)) {
      assert.deepEqual(adapterCalls.slice(adapterCallCount).filter((call) => call.supplier === supplier).map(({ article }) => article),
        ["11196-2902712", fixedModelArticle]);
    }
    await search("A1");
    assert.equal(await notice.isVisible(), false);
  }, { preserveSearchState: true, streamSearch: service.streamSearch.bind(service) });
});

test("garage title fills the panel and column settings preview, cancel, persist and align exact pixel widths", async () => {
  await withCartPage(async (page) => {
    await page.setViewportSize({ width: 2100, height: 900 });
    await openGarageWithFirstOffer(page);
    const table = page.locator(".garage-data-table");
    const title = table.locator('th[data-garage-column="title"]');
    const supplier = table.locator('th[data-garage-column="supplier"]');
    const fills = () => page.waitForFunction(() => {
      const container = document.querySelector(".garage-view__table");
      return Math.abs(container.clientWidth - container.querySelector("table").getBoundingClientRect().width) <= 1;
    });
    await fills();
    assert.ok((await title.boundingBox()).width > 323);
    assert.equal(await table.locator(".table-column-resize").count(), 0);
    const openSettings = async () => {
      await supplier.scrollIntoViewIfNeeded();
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await supplier.click({ button: "right" });
      await page.locator("#table-column-menu-garage").getByRole("menuitem", { name: "Настройки" }).click();
    };
    await openSettings();
    const dialog = page.getByRole("dialog", { name: "Столбцы гаража", exact: true });
    await dialog.getByRole("spinbutton", { name: "Ширина: Поставщик", exact: true }).fill("60");
    await dialog.getByRole("spinbutton", { name: "Ширина: Доставка", exact: true }).fill("24");
    await dialog.getByRole("combobox", { name: "Выравнивание: Поставщик", exact: true }).selectOption("center");
    assert.equal(Math.round((await supplier.boundingBox()).width), 60);
    assert.equal(Math.round((await table.locator('th[data-garage-column="deliveryDate"]').boundingBox()).width), 24);
    assert.equal(await table.locator('td[data-garage-column="supplier"]').evaluate((cell) => getComputedStyle(cell).textAlign), "center");
    await dialog.getByRole("button", { name: "Отмена", exact: true }).click();
    assert.equal(Math.round((await supplier.boundingBox()).width), 100);
    await openSettings();
    await dialog.getByRole("spinbutton", { name: "Ширина: Поставщик", exact: true }).fill("60");
    await dialog.getByRole("spinbutton", { name: "Ширина: Наименование", exact: true }).fill("480");
    await dialog.getByRole("combobox", { name: "Выравнивание: Поставщик", exact: true }).selectOption("right");
    const saved = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/ui-preferences/table-column-widths" && response.request().method() === "PUT");
    await dialog.getByRole("button", { name: "Применить", exact: true }).click();
    assert.equal((await saved).status(), 200);
    await page.reload();
    await page.locator('#garage-items td[data-garage-column="article"]').waitFor();
    assert.equal(Math.round((await supplier.boundingBox()).width), 60);
    assert.equal(await table.locator('td[data-garage-column="supplier"]').evaluate((cell) => getComputedStyle(cell).textAlign), "right");
    await fills();
    const width = (await title.boundingBox()).width;
    await page.setViewportSize({ width: 2400, height: 900 });
    await fills();
    assert.ok((await title.boundingBox()).width > width);
    assert.equal(Math.round((await supplier.boundingBox()).width), 60);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "garage-columns.png") });
  }, { fixedTime: "2026-10-18T10:00:00Z", title: "Механизм замка двери задней правой" });
});

test("garage refresh updates real delivery dates and clearly flags failed or expired supplier snapshots", async () => {
  const options = { fixedTime: "2026-10-18T10:00:00Z", deliveries: { armtek: { deliveryDate: "2026-10-05", deliveryDateTo: null } } };
  await withCartPage(async (page, { searchCalls }) => {
    await openGarageWithFirstOffer(page);
    const delivery = page.locator('#garage-items tr:has(td[data-garage-column="article"]) td[data-garage-column="deliveryDate"]');
    assert.match(await delivery.innerText(), /Срок доставки устарел/);
    assert.match(await delivery.innerText(), /Было:.*05\.10\.2026/);
    assert.equal(await page.locator("#garage-status").innerText(), "Проверено предложений: 1.");
    assert.equal(await page.locator("#garage-toast").evaluate((node) => node.hidden), true);
    const refresh = async () => {
      const refreshed = page.waitForResponse((response) => /\/api\/garage\/vehicles\/[^/]+\/refresh$/.test(new URL(response.url()).pathname));
      await page.locator("#garage-refresh").click();
      const response = await refreshed; assert.equal(response.status(), 200);
      const value = await response.json();
      await page.waitForFunction(() => !document.querySelector("#garage-refresh").disabled);
      assert.equal(await page.locator("#garage-status").innerText(), "Проверено предложений: 1.");
      assert.equal(await page.locator("#garage-toast").evaluate((node) => node.hidden), true);
      return value.vehicle.items[0];
    };
    options.deliveries.armtek.deliveryDate = "2026-10-20";
    assert.equal((await refresh()).deliveryDate, "2026-10-20");
    assert.equal(await delivery.locator(".garage-delivery-warning").count(), 0);
    assert.deepEqual(searchCalls.at(-1), { article: "A1", suppliers: ["armtek"], preserveArticleSuffix: true });
    options.failedSearchSupplier = "armtek";
    assert.equal((await refresh()).availabilityStatus, "supplier_error");
    assert.match(await delivery.innerText(), /Не удалось проверить/);
    assert.equal(await page.locator("#garage-items .garage-item--unconfirmed").count(), 1);
    assert.match(await page.locator(".garage-group-summary__delivery").innerText(), /Не подтверждена/);
    delete options.failedSearchSupplier;
    options.deliveries.armtek.deliveryDate = "2026-10-05";
    assert.equal((await refresh()).deliveryDate, "2026-10-05", "expired supplier dates must never be replaced with invented dates");
    assert.match(await delivery.innerText(), /Срок доставки устарел/);
  }, options);
});

test("garage opening and refresh keep the selected PartKOM provider among duplicate warehouses just like cart opening", async () => {
  let price = 100;
  let deliveryDate = "2028-03-10";
  let equivalentPrice = null;
  const streamSearch = async (query, emit) => {
    emit({ type: "search_started", article: query.article, suppliers: ["armtek", "part-kom"] });
    const offers = [["202", price], ["303", 150]];
    if (equivalentPrice !== null) offers.push(["202", equivalentPrice]);
    for (const [providerId, currentPrice] of offers) {
      const current = offer("part-kom", 3, { supplier: "part-kom", makerId: "101", providerId },
        { price: currentPrice, deliveryDate, deliveryDateApproximate: false }, "Цилиндр сцепления рабочий");
      emit({ type: "result", result: current });
    }
    for (const supplier of ["armtek", "part-kom"]) emit({ type: "supplier_status", supplier, status: "completed" });
    emit({ type: "search_completed", article: query.article });
  };
  const cartRefresh = new RealOrderApplicationService(new SupplierSessionManager(), streamSearch);
  await withCartPage(async (page, { origin, orderCalls, refreshCalls }) => {
    const vehicleId = await openGarageWithFirstOffer(page, { quantity: 2, beforeOpen: () => { price = 180; } });
    const row = page.locator('#garage-items tr[data-garage-item-id]');
    assert.equal(await row.evaluate((node) => node.classList.contains("garage-item--unconfirmed")), false);
    assert.equal(await row.locator(".garage-cart-button").isEnabled(), true);
    const readItem = async () => {
      const response = await page.request.get(`${origin}/api/garage/vehicles/${vehicleId}`);
      const payload = await response.json();
      assert.doesNotMatch(JSON.stringify(payload), /makerId|providerId|purchaseReference|purchase_reference/);
      return payload.vehicle.items[0];
    };
    assert.equal((await readItem()).purchasePrice, 180, "opening must retain provider 202 despite the now cheaper alternative");
    const refreshGarage = async () => {
      const response = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/garage/vehicles/${vehicleId}/refresh`);
      await page.locator("#garage-refresh").click();
      assert.equal((await response).status(), 200);
      await page.waitForFunction(() => document.querySelector("#garage-view").getAttribute("aria-busy") === "false");
    };
    price = 190;
    deliveryDate = "2028-03-13";
    await refreshGarage();
    const item = await readItem();
    assert.equal(item.purchasePrice, 190);
    assert.equal(item.deliveryDate, deliveryDate);
    assert.equal(item.supplierQuantity, 3);
    assert.equal(item.requiredQuantity, 2);
    assert.equal(item.availabilityStatus, "available");
    assert.match(await page.locator("#garage-status").innerText(), /Проверено предложений: 1/);
    assert.match(await row.locator('td[data-garage-column="deliveryDate"]').innerText(), /13\.03\.2028/);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "garage-partkom-refreshed.png") });
    await row.locator(".garage-cart-button").click();
    await page.waitForFunction(() => document.querySelector("#garage-status").textContent.includes("Добавлено позиций"));
    price = 230;
    equivalentPrice = 229.99;
    const refreshCount = refreshCalls.length;
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay").hidden);
    const cart = await (await page.request.get(`${origin}/api/cart`)).json();
    assert.equal(cart.items.length, 1);
    assert.equal(cart.items[0].unavailable, null);
    assert.equal(cart.items[0].result.price, 229.99);
    assert.equal(await page.locator('#cart-items input[type="checkbox"]').isEnabled(), true);
    assert.equal(refreshCalls.length, refreshCount + 1);
    await page.locator("#cart-close").click();
    price = equivalentPrice;
    equivalentPrice = null;
    await refreshGarage();
    assert.equal((await readItem()).purchasePrice, cart.items[0].result.price);
    assert.deepEqual(orderCalls, [], "refresh never submits a supplier order");
  }, { streamSearch, refresh: cartRefresh.refresh.bind(cartRefresh), reducedMotion: "reduce" });
});

test("garage automatically checks saved offers, greys missing positions and adds only confirmed quantities", async () => {
  const options = { fixedTime: "2026-10-18T10:00:00Z", title: "Механизм замка двери" };
  await withCartPage(async (page, { origin, orderCalls }) => {
    await openGarageWithFirstOffer(page, { all: true, quantity: 2, beforeOpen: () => { options.missingSearchSuppliers = ["part-kom"]; } });
    const rows = page.locator("#garage-items tr[data-garage-item-id]");
    assert.equal(await rows.count(), 2);
    const missing = rows.filter({ has: page.locator('td[data-garage-column="supplier"]', { hasText: "part-kom" }) });
    assert.equal(await missing.evaluate((row) => row.classList.contains("garage-item--unconfirmed")), true);
    assert.equal(await missing.locator(".garage-cart-button").isDisabled(), true);
    assert.match(await missing.innerText(), /Предложение не подтверждено/);
    assert.equal(await page.locator("#garage-tools #cart-toggle").isVisible(), true, "empty cart is accessible in the garage");
    assert.equal(await page.locator("#garage-tools #history-toggle").isVisible(), true);
    assert.equal(await page.locator("#garage-tools #order-notifications-trigger").isVisible(), true);
    const initial = await (await page.request.get(`${origin}/api/cart`)).json();
    assert.equal(initial.count, 0);
    await page.locator("#garage-cart-all").click();
    await page.waitForFunction(() => document.querySelector("#garage-view").getAttribute("aria-busy") === "false"
      && document.querySelector("#garage-status").textContent.includes("Добавлено позиций"));
    const cart = await (await page.request.get(`${origin}/api/cart`)).json();
    assert.equal(cart.count, 2);
    assert.equal(cart.items.length, 1);
    assert.equal(cart.items[0].result.supplier, "armtek");
    assert.match(await page.locator("#garage-status").innerText(), /Пропущено неподтверждённых: 1/);
    assert.equal(await rows.count(), 2, "missing offers remain visible");
    assert.deepEqual(orderCalls, [], "adding must not order anything at the supplier");
    if (process.env.TEST_CAPTURE_DIR) {
      // External Bootstrap is blocked in fixtures; restore its hidden rule for visual review.
      await page.addStyleTag({ content: "[hidden] { display: none !important; }" });
      await page.locator("#garage-titlebar").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "garage-cart.png") });
    }
    await page.locator("#cart-toggle").click();
    assert.equal(await page.locator("#cart-modal").isVisible(), true);
    await page.waitForFunction(() => !document.querySelector("#cart-modal").classList.contains("is-refreshing"));
    await page.locator("#cart-close").click();
    await page.locator("#history-toggle").click();
    assert.equal(await page.locator("#history-modal").isVisible(), true);
    await page.locator("#history-close").click();
    await page.locator("#order-notifications-trigger").click();
    assert.equal(await page.locator("#order-notifications-panel").isVisible(), true);
    await page.keyboard.press("Escape");
    await page.locator("#garage-back").click();
    assert.equal(await page.locator(".search-toolbar #cart-toggle").isVisible(), true);
    assert.equal(await page.locator(".search-toolbar #history-toggle").isVisible(), true);
    assert.equal(await page.locator("#search-tabs #order-notifications-trigger").isVisible(), true);
  }, options);
});

test("garage supports individual and all-supplier cart additions and rechecks stock before adding", async () => {
  const options = { fixedTime: "2026-10-18T10:00:00Z", title: "Фильтр", allSuppliers: true };
  await withCartPage(async (page, { origin, orderCalls }) => {
    await openGarageWithFirstOffer(page, { all: true, quantity: 2 });
    const armtek = page.locator('#garage-items tr[data-garage-item-id]').filter({ has: page.locator('td[data-garage-column="supplier"]', { hasText: "armtek" }) });
    const done = async () => page.waitForFunction(() => document.querySelector("#garage-view").getAttribute("aria-busy") === "false"
      && document.querySelector("#garage-status").textContent.includes("Добавлено позиций"));
    await armtek.locator(".garage-cart-button").click();
    await done();
    assert.equal((await (await page.request.get(`${origin}/api/cart`)).json()).count, 2);
    await page.locator("#garage-filter-supplier").getByRole("button", { name: "armtek", exact: true }).click();
    assert.equal(await page.locator("#garage-items tr[data-garage-item-id]").count(), 1);
    await page.locator("#garage-cart-all").click();
    await done();
    const cart = await (await page.request.get(`${origin}/api/cart`)).json();
    assert.equal(cart.count, 10);
    assert.equal(cart.items.length, 4);
    assert.deepEqual(cart.items.map((item) => item.result.supplier).sort(), ["armtek", "forum-auto", "part-kom", "rossko"]);
    options.stock = 1;
    await armtek.locator(".garage-cart-button").click();
    await page.waitForFunction(() => document.querySelector("#garage-view").getAttribute("aria-busy") === "false"
      && document.querySelector("#garage-status").textContent.includes("Нет подтверждённых"));
    assert.equal(await armtek.locator(".garage-cart-button").isDisabled(), true);
    assert.equal((await (await page.request.get(`${origin}/api/cart`)).json()).count, 10);
    assert.deepEqual(orderCalls, []);
  }, options);
});

test("camera and context menus open Google Images directly for offers and analogs", async () => {
  const analogOffers = ["armtek", "part-kom"].map((supplier) => ({ ...offer(supplier, 2, supplier === "armtek"
    ? { supplier, keyzak: "TEST01" } : { supplier, makerId: "101", providerId: "202" }), brand: "Бренд & Co", article: "AN/2 +#", isAnalog: true }));
  await withCartPage(async (page, { searchCalls }) => {
    const imageRequests = [];
    page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/api/part-images")) imageRequests.push(request.url()); });
    await page.context().route(/^https:\/\/www\.google\.com\/search\?/, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Тест перехода к изображениям</title>" }));
    const checkTab = async (trigger, expectedQuery) => {
      const before = searchCalls.length;
      assert.equal(page.context().pages().length, 1);
      const opened = page.context().waitForEvent("page");
      await trigger.click();
      const tab = await opened;
      await tab.waitForURL((url) => url.origin === "https://www.google.com", { waitUntil: "domcontentloaded" });
      const url = new URL(tab.url());
      assert.equal(url.pathname, "/search");
      assert.equal(url.searchParams.get("tbm"), "isch");
      assert.equal(url.searchParams.get("q"), expectedQuery);
      assert.equal(await tab.evaluate(() => window.opener === null), true);
      assert.equal(await tab.evaluate(() => document.referrer), "");
      assert.equal(searchCalls.length, before, "opening images must not query suppliers");
      await tab.close(); await page.bringToFront();
      assert.equal(await page.locator("#part-images-dialog, #image-search-dialog").count(), 0);
    };
    const cameraFits = async (button) => {
      assert.equal(await button.evaluate((node) => {
        const icon = node.getBoundingClientRect(); const cell = node.closest("td").getBoundingClientRect();
        const title = node.previousElementSibling.getBoundingClientRect();
        const style = getComputedStyle(node); const radius = parseFloat(style.borderTopLeftRadius);
        return icon.left >= title.right && icon.right <= cell.right && icon.top >= cell.top && icon.bottom <= cell.bottom
          && icon.width === icon.height && radius > 0 && radius < icon.width / 2
          && parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle === "solid" && style.borderTopColor !== "rgba(0, 0, 0, 0)";
      }), true);
    };
    const source = page.locator("#results-body .results-table__row").first();
    const camera = source.getByRole("button", { name: "Найти изображения", exact: true });
    await cameraFits(camera);
    await camera.hover();
    if (process.env.TEST_CAPTURE_DIR) await source.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "photo-camera-square.png") });
    await checkTab(camera, "TEST A1");
    await source.click({ button: "right" });
    await checkTab(page.getByRole("menuitem", { name: "Найти изображения", exact: true }), "TEST A1");
    assert.equal(await page.locator("#results-body .results-table__row").count(), 2);
    await openOfferAnalogs(page, source);
    const analog = page.locator("#analogs-results-body .analogs-result-row").first();
    const analogCamera = analog.getByRole("button", { name: "Найти изображения", exact: true });
    await cameraFits(analogCamera);
    await checkTab(analogCamera, "Бренд & Co AN/2 +#");
    await analog.focus(); await analog.press("Shift+F10");
    await checkTab(page.getByRole("menuitem", { name: "Найти изображения", exact: true }), "Бренд & Co AN/2 +#");
    assert.equal(await page.locator("#analogs-modal").isVisible(), true);
    assert.deepEqual(imageRequests, []);
  }, { analogOffers, title: "Фильтр салона угольный Lada Vesta / X-Ray" });
});

test("best price highlights fastest delivery only among minimum prices in offers and analogs", async () => {
  const early = offer("armtek", 4, { supplier: "armtek", keyzak: "BESTEARLY" },
    { deliveryDate: "2028-03-11" }, "Быстрая минимальная");
  const unknown = offer("armtek", 4, { supplier: "armtek", keyzak: "BESTUNKNOWN" }, {}, "Без срока");
  const deliveries = { armtek: { deliveryDate: "2028-03-15" }, partkom: { deliveryDate: "2028-03-10" } };
  await withCartPage(async (page) => {
    const mainBest = page.locator("#results-body .is-best-price");
    assert.equal(await mainBest.count(), 1);
    assert.match(await mainBest.locator('[data-column="title"]').textContent(), /Быстрая минимальная/);
    await page.locator('[data-sort-key="markupPrice"]').click();
    assert.match(await mainBest.locator('[data-column="title"]').textContent(), /Быстрая минимальная/);
    await page.locator("#table-search").fill("Обычное");
    assert.equal(await mainBest.locator('[data-column="supplier"]').textContent(), "Armtek", "a faster but more expensive offer must not win");
    await page.locator("#table-search").fill("");
    await openOfferAnalogs(page, mainBest);
    await page.waitForFunction(() => document.querySelectorAll("#analogs-results-body .analogs-result-row").length === 4);
    const analogBest = page.locator("#analogs-results-body .is-best-price");
    assert.equal(await analogBest.count(), 1);
    assert.match(await analogBest.locator('[data-analog-column="title"]').textContent(), /Быстрая минимальная/);
    await page.locator("#analogs-table-search").fill("Обычное");
    assert.equal(await analogBest.locator('[data-analog-column="supplier"]').textContent(), "Armtek");
  }, { deliveries, title: "Обычное предложение", extraOffers: [unknown, early], analogOffers: [
    offer("armtek", 4, { supplier: "armtek", keyzak: "BESTLATE" }, deliveries.armtek, "Обычное предложение"),
    offer("part-kom", 3, { supplier: "part-kom", makerId: "101", providerId: "202" }, deliveries.partkom, "Обычное предложение"),
    unknown, early,
  ], reducedMotion: "reduce" });
});

test("markup popup applies fixed, tiered and no markup consistently in offers, analogs and cart", async () => {
  await withCartPage(async (page, { origin, searchCalls }) => {
    const mainTrigger = page.locator('#results-table [data-markup-settings]');
    const popup = page.locator("#markup-settings-dialog");
    const armtek = page.locator('#results-body tr[data-result-index="0"]');
    assert.equal(await page.locator("#markup-percent, #analogs-markup-percent").count(), 0);
    assert.equal((await mainTrigger.boundingBox()).width, 27);
    await mainTrigger.click();
    assert.equal(await popup.locator('[data-markup-mode="fixed"]').getAttribute("aria-selected"), "true");
    assert.equal(await popup.locator("#markup-apply").evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(255, 75, 19)");
    await popup.locator("#markup-fixed-percent").fill("50");
    await page.keyboard.press("Escape");
    assert.equal(await armtek.locator(".main-result-price").textContent(), "135,00 ₽", "closing without Apply keeps the old markup");
    await mainTrigger.click();
    await popup.locator("#markup-fixed-percent").fill("1001");
    await popup.locator("#markup-apply").click();
    assert.equal(await popup.isVisible(), true);
    assert.equal(await popup.locator("#markup-settings-error").isVisible(), true);
    assert.equal(await armtek.locator(".main-result-price").textContent(), "135,00 ₽");
    await popup.locator("#markup-fixed-percent").fill("12,5");
    await popup.locator('input[value="retail"]').check();
    await popup.locator("#markup-apply").click();
    await popup.waitFor({ state: "hidden" });
    assert.equal(await armtek.locator(".main-result-price").textContent(), "112,50 ₽");
    assert.equal(await page.locator("#results-body .main-result-purchase-price").count(), 0);
    await openOfferAnalogs(page, armtek);
    assert.equal(await page.locator("#analogs-source-price").isVisible(), false);
    assert.equal(await page.locator("#analogs-source-markup-price").textContent(), "112,50 ₽");
    const analogTrigger = page.locator('#analogs-results [data-markup-settings]');
    assert.equal((await analogTrigger.boundingBox()).width, 27);
    await analogTrigger.click();
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#analogs-modal").isVisible(), true, "Escape only closes the markup popup above analogs");
    assert.equal(await analogTrigger.evaluate((node) => node === document.activeElement), true);
    await analogTrigger.click();
    assert.equal(await popup.locator("#markup-fixed-percent").inputValue(), "12.5");
    await popup.locator('[data-markup-mode="tiered"]').click();
    await popup.locator("#markup-add-tier").click();
    await popup.locator("[data-tier-price]").fill("100");
    await popup.locator("[data-tier-percent]").fill("100");
    await popup.locator("#markup-fallback-percent").fill("10");
    await popup.locator('input[value="both"]').check();
    await popup.locator("#markup-show-in-cart").uncheck();
    if (process.env.TEST_CAPTURE_DIR) await popup.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "markup-tiered.png") });
    await popup.locator("#markup-apply").click();
    await popup.waitFor({ state: "hidden" });
    assert.equal(await armtek.locator(".main-result-price").textContent(), "200,00 ₽");
    assert.equal(await page.locator("#results-body tr").first().locator('[data-column="supplier"]').textContent(), "PartKOM", "tiered prices can reverse the supplier ordering");
    assert.equal(await page.locator("#results-body tr").first().locator(".main-best-price").count(), 1);
    const analogArmtek = page.locator('#analogs-results-body tr').filter({ has: page.locator('[data-analog-column="supplier"]', { hasText: /^Armtek$/ }) });
    assert.equal(await analogArmtek.locator(".analogs-result-price").textContent(), "200,00 ₽");
    await page.locator('[data-analog-sort-key="markupPrice"]').click();
    assert.equal(await page.locator("#analogs-results-body tr").first().locator('[data-analog-column="supplier"]').textContent(), "PartKOM");
    assert.equal(await page.locator("#analogs-results-body tr").first().locator(".analogs-best-price").count(), 1);
    assert.equal(await page.locator("#analogs-source-price").isVisible(), true);
    assert.equal(await page.locator("#analogs-source-markup-price").textContent(), "200,00 ₽");
    await analogArmtek.locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator('button[data-close-analogs-modal]').click();
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay").hidden);
    assert.equal(await page.locator("#cart-items .cart-price").first().textContent(), "200,00");
    assert.equal(await page.locator("#cart-modal .cart-purchase-price").count(), 0);
    const savedCart = await page.evaluate(async (url) => (await fetch(`${url}/api/cart`)).json(), origin);
    assert.equal(savedCart.items[0].result.price, 100, "the supplier purchase price stays unchanged");
    await openCheckout(page);
    assert.equal(await page.locator("#cart-order-confirm .cart-price").first().textContent(), "200,00");
    assert.equal(await page.locator("#cart-order-confirm .cart-purchase-price").count(), 0);
    await page.locator("#cart-order-cancel").click();
    await page.locator("#cart-close").click();
    await mainTrigger.click();
    await popup.locator('[data-markup-mode="none"]').click();
    assert.equal(await popup.locator("#markup-display").isVisible(), false);
    if (process.env.TEST_CAPTURE_DIR) await popup.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "markup-none.png") });
    await popup.locator("#markup-apply").click();
    await popup.waitFor({ state: "hidden" });
    assert.equal(await armtek.locator(".main-result-price").textContent(), "100,00 ₽");
    assert.equal(await armtek.locator(".main-result-purchase-price").count(), 0);
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay").hidden);
    assert.equal(await page.locator("#cart-items .cart-price").first().textContent(), "100,00");
    assert.equal(await page.locator("#cart-modal .cart-purchase-price").count(), 0);
    assert.equal(searchCalls.length, 2, "only the main and analog searches call suppliers");
  });
});

test("markup restores legacy values, persists applied tiers and validates the draft before applying", async () => {
  await withCartPage(async (page) => {
    const trigger = page.locator('#results-table [data-markup-settings]');
    const popup = page.locator("#markup-settings-dialog");
    await trigger.click();
    assert.equal(await popup.locator("#markup-fixed-percent").inputValue(), "17");
    if (process.env.TEST_CAPTURE_DIR) await popup.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "markup-fixed.png") });
    await popup.locator('[data-markup-mode="tiered"]').click();
    for (let index = 0; index < 2; index++) {
      await popup.locator("#markup-add-tier").click();
      await popup.locator("[data-tier-price]").nth(index).fill("500");
      await popup.locator("[data-tier-percent]").nth(index).fill(String(20 - index));
    }
    await popup.locator("#markup-apply").click();
    assert.match(await popup.locator("#markup-settings-error").textContent(), /должны различаться/);
    await popup.locator("[data-tier-price]").nth(1).fill("100");
    await popup.locator("[data-tier-percent]").nth(1).fill("25");
    await popup.locator("#markup-fallback-percent").fill("10");
    await popup.locator("#markup-apply").click();
    await popup.waitFor({ state: "hidden" });
    assert.equal(await page.locator("#results-body .main-result-price").first().textContent(), "125,00 ₽");
    await page.reload();
    await page.locator("#results-body .main-result-row").first().waitFor();
    await trigger.click();
    assert.equal(await popup.locator('[data-markup-mode="tiered"]').getAttribute("aria-selected"), "true");
    assert.deepEqual(await popup.locator("[data-tier-price]").evaluateAll((nodes) => nodes.map((node) => node.value)), ["100", "500"]);
    assert.equal(await popup.locator("#markup-fallback-percent").inputValue(), "10");
    await popup.locator('[data-tier-remove]').first().click();
    await popup.locator('[data-markup-mode="fixed"]').click();
    await popup.locator('[data-markup-panel="fixed"] [data-markup-clear]').click();
    await popup.locator("#markup-apply").click();
    assert.match(await popup.locator("#markup-settings-error").textContent(), /Заполните/);
    await page.keyboard.press("Escape");
    assert.equal(await trigger.evaluate((node) => node === document.activeElement), true);
    assert.equal(await page.locator("#results-body .main-result-price").first().textContent(), "125,00 ₽");
  }, { preserveSearchState: true, legacyMarkup: 17 });
});

test("another signed-in pricing user receives the shared percentage with their own display settings", async () => {
  await withCartPage(async (page, { origin, searchCalls }) => {
    const employee = { fio: "Проценщик", password: "fixture-employee-password" };
    assert.equal((await page.request.post(`${origin}/api/users`, { data: { ...employee, permissions: ["markup"] } })).status(), 201);
    const markupPath = "/api/ui-preferences/markup";
    const popup = page.locator("#markup-settings-dialog");
    await page.locator('#results-table [data-markup-settings]').click();
    await popup.locator("#markup-fixed-percent").fill("40");
    await popup.locator('input[value="retail"]').check();
    const saved = page.waitForResponse((response) => new URL(response.url()).pathname === markupPath && response.request().method() === "PUT");
    await popup.locator("#markup-apply").click();
    assert.equal((await saved).status(), 200);
    await popup.waitFor({ state: "hidden" });
    assert.equal(await page.locator("#results-body .main-result-price").first().textContent(), "140,00 ₽");
    assert.equal(await page.locator("#results-body .main-result-purchase-price").count(), 0);

    const reader = await page.context().browser().newPage({ viewport: { width: 1366, height: 850 } });
    try {
      assert.equal((await reader.request.post(`${origin}/api/auth/login`, { data: employee })).status(), 200);
      await reader.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const requests = [];
      reader.on("request", (request) => {
        if (new URL(request.url()).pathname === markupPath) requests.push(request.method());
      });
      await reader.goto(origin);
      await reader.locator("#article-input").fill("A1");
      await reader.locator("#submit-button").click();
      await reader.locator("#results-body .main-result-price").filter({ hasText: /^140,00 ₽$/u }).waitFor();
      assert.equal(await reader.locator("#results-body .main-result-purchase-price").count(), 2);
      await reader.locator('#results-table [data-markup-settings]').click();
      assert.equal(await reader.locator("#markup-fixed-percent").inputValue(), "40");
      await reader.locator('#markup-settings-dialog input[value="retail"]').check();
      await reader.locator("#markup-apply").click();
      await reader.locator("#markup-settings-dialog").waitFor({ state: "hidden" });
      assert.equal(await reader.locator("#results-body .main-result-purchase-price").count(), 0);
      assert.deepEqual(requests, ["GET"]);
      await reader.route(`**${markupPath}`, (route) => route.fulfill({ status: 503 }));
      await reader.locator('#results-table [data-markup-settings]').click();
      await reader.locator("#markup-fixed-percent").fill("55");
      await reader.locator("#markup-apply").click();
      await reader.locator("#markup-settings-error").filter({ hasText: "Не удалось сохранить общую наценку" }).waitFor();
      assert.equal(await reader.locator("#results-body .main-result-price").first().textContent(), "140,00 ₽");
      assert.equal(searchCalls.length, 2, "only the two explicit searches call suppliers");
    } finally { await reader.close(); }
  }, { authenticated: true, legacyMarkup: 40 });
});

async function resizeAndRender(page, viewport) {
  await page.setViewportSize(viewport);
  // Resize handlers schedule row replacement on the next animation frame.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

test("main and analog action columns stay compact on wide screens, after resizing and on mobile", async () => {
  await withCartPage(async (page) => {
    const measure = async (selector) => {
      if (page.viewportSize().width <= 800) {
        const controls = page.locator(selector).first().locator(".cart-offer-controls");
        assert.equal(await controls.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
        assert.equal((await controls.locator(".cart-offer-button").boundingBox()).width, 44);
        return;
      }
      await page.waitForFunction((selector) => Math.abs(document.querySelector(selector).querySelector(".cart-add-cell").getBoundingClientRect().width - 104) <= 1, selector);
      const dimensions = await page.locator(selector).first().evaluate((row) => {
        const cell = row.querySelector(".cart-add-cell").getBoundingClientRect();
        const button = row.querySelector(".cart-offer-button").getBoundingClientRect();
        return { width: cell.width, gap: cell.right - button.right };
      });
      assert.ok(Math.abs(dimensions.width - 104) <= 1, JSON.stringify(dimensions));
      assert.ok(dimensions.gap <= 9 && dimensions.gap >= 7, JSON.stringify(dimensions));
    };
    for (const width of [2504, 1990, 1366, 390]) {
      await resizeAndRender(page, { width, height: 900 });
      await measure("#results-body .main-result-row");
    }
    await resizeAndRender(page, { width: 1990, height: 1000 });
    assert.equal(await page.locator("#results-table .table-column-resize").count(), 0);
    await measure("#results-body .main-result-row");
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-columns").click();
    await page.locator('.table-column-input[value="title"]').uncheck();
    await page.locator("#settings-close").click();
    await measure("#results-body .main-result-row");
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "compact-main-table.png") });
    await openOfferAnalogs(page, page.locator("#results-body .main-result-row").first());
    for (const width of [2504, 1990, 1366, 390]) {
      await resizeAndRender(page, { width, height: 900 });
      if (width <= 800) await page.waitForFunction(() => document.querySelector("#analogs-mobile-sort").value === "markupPrice:ascending");
      await measure("#analogs-results-body .analogs-result-row");
    }
    await resizeAndRender(page, { width: 1990, height: 1000 });
    assert.equal(await page.locator("#analogs-results .table-column-resize").count(), 0);
    await measure("#analogs-results-body .analogs-result-row");
    await page.locator('#analogs-results [data-markup-settings]').click();
    await page.setViewportSize({ width: 390, height: 850 });
    await page.waitForFunction(() => {
      const rect = document.querySelector("#markup-settings-dialog").getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
    });
    const bounds = await page.locator("#markup-settings-dialog").boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y >= 0 && bounds.y + bounds.height <= 850, JSON.stringify(bounds));
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "markup-mobile.png") });
  });
});

test("offer tables fill the viewport through the title while other pixels and compact actions stay fixed", async () => {
  const extraOffers = Array.from({ length: 24 }, (_, index) => offer("armtek", 4,
    { supplier: "armtek", keyzak: `WIDTH${index}` }, { warehouse: `Тестовый склад ${index}` }, `Тестовая позиция ${index + 1}`));
  await withCartPage(async (page, { searchCalls }) => {
    await page.setViewportSize({ width: 3440, height: 1440 });
    await page.locator('#results-table th[data-column="supplier"]').click({ button: "right" });
    await page.locator("#table-column-menu-main").getByRole("menuitem", { name: "Настройки", exact: true }).click();
    const settings = page.locator("#table-column-settings-main");
    const configured = { supplier: 100, brand: 160, article: 140, title: 800, deliveryDate: 160, quantity: 100, markupPrice: 100 };
    for (const [column, width] of Object.entries(configured)) await settings.locator(`[data-width-column="${column}"]`).fill(String(width));
    const saved = page.waitForResponse((response) => response.url().endsWith("/api/ui-preferences/table-column-widths") && response.request().method() === "PUT");
    await settings.getByRole("button", { name: "Применить", exact: true }).click();
    assert.equal((await saved).status(), 200);
    const storedWidths = await page.evaluate(() => localStorage.getItem("autoservice.tableColumnWidths.v1"));
    const check = async (table, attribute) => {
      if (page.viewportSize().width <= 800) {
        assert.equal(await page.locator(table).evaluate((viewport) => viewport.scrollWidth <= viewport.clientWidth + 1), true);
        assert.equal(await page.locator(`${table} tbody tr`).first().evaluate((row) => getComputedStyle(row).display), "grid");
        return;
      }
      await page.waitForFunction((table) => {
        const viewport = document.querySelector(table);
        return Math.abs(viewport.querySelector("table").getBoundingClientRect().width - Math.max(1064, viewport.clientWidth)) <= 1;
      }, table);
      assert.equal(await page.locator(`${table} .table-column-resize`).count(), 0);
      const availableWidth = await page.locator(table).evaluate((viewport) => viewport.clientWidth);
      for (const [column, width] of Object.entries({ ...configured, title: Math.max(200, availableWidth - 864) })) {
        const header = await page.locator(`${table} th[${attribute}="${column}"]`).boundingBox();
        const cell = await page.locator(`${table} tbody tr`).first().locator(`[${attribute}="${column}"]`).boundingBox();
        assert.ok(Math.abs(header.width - width) <= 1, `${table} ${column}: ${header.width} instead of ${width}`);
        assert.ok(Math.abs(cell.width - width) <= 1);
      }
      const geometry = await page.locator(table).evaluate((viewport) => {
        const bounds = viewport.querySelector("table").getBoundingClientRect();
        const action = viewport.querySelector("tbody .cart-add-cell").getBoundingClientRect();
        return { actionWidth: action.width, endGap: bounds.right - action.right, overflow: viewport.scrollWidth - viewport.clientWidth,
          verticalScroll: viewport.scrollHeight > viewport.clientHeight };
      });
      assert.ok(Math.abs(geometry.actionWidth - 104) <= 1, JSON.stringify(geometry));
      assert.ok(Math.abs(geometry.endGap) <= 1, JSON.stringify(geometry));
      if (availableWidth >= 1064) {
        assert.ok(geometry.overflow <= 1, "filling the viewport must exclude the vertical scrollbar");
        assert.equal(geometry.verticalScroll, true);
      }
      assert.equal(await page.evaluate(() => localStorage.getItem("autoservice.tableColumnWidths.v1")), storedWidths, "adapting to another screen must not overwrite the configured pixels");
    };
    const screens = [{ width: 3440, height: 1440 }, { width: 1920, height: 1080 }, { width: 1654, height: 1080 },
      { width: 1366, height: 1000 }, { width: 390, height: 850 }, { width: 3440, height: 1440 }];
    for (const screen of screens) {
      await page.setViewportSize(screen);
      await check("#results-table", "data-column");
      if (process.env.TEST_CAPTURE_DIR && [1920, 3440].includes(screen.width)) await page.locator("#results-panel").screenshot({ path: join(process.env.TEST_CAPTURE_DIR, `responsive-main-${screen.width}.png`) });
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.reload();
    await page.locator("#results-body .main-result-row").first().waitFor();
    await check("#results-table", "data-column");
    await page.setViewportSize({ width: 1990, height: 1000 });
    await page.locator("#filters-resize").focus();
    await page.keyboard.press("ArrowRight");
    await check("#results-table", "data-column");
    await page.keyboard.press("ArrowLeft");
    await check("#results-table", "data-column");
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "table-fills-main.png") });
    await openOfferAnalogs(page, page.locator("#results-body .main-result-row").first());
    await page.waitForFunction(() => document.querySelectorAll("#analogs-results-body .cart-add-cell").length === 26);
    for (const screen of screens) {
      await page.setViewportSize(screen);
      await check("#analogs-results", "data-analog-column");
      if (process.env.TEST_CAPTURE_DIR && [1920, 3440].includes(screen.width)) await page.locator("#analogs-results").screenshot({ path: join(process.env.TEST_CAPTURE_DIR, `responsive-analogs-${screen.width}.png`) });
    }
    await page.setViewportSize({ width: 1990, height: 1000 });
    await check("#analogs-results", "data-analog-column");
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "table-fills-analogs.png") });
    assert.equal(searchCalls.length, 2, "layout changes must not repeat supplier searches");
  }, { extraOffers, title: "Тестовый фильтр", preserveSearchState: true });
});

test("mobile offers show prices, full titles and actions without horizontal scrolling", async () => {
  const title = "Тестовый фильтр с длинным названием ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const extraOffers = Array.from({ length: 6 }, (_, index) => offer("armtek", 4,
    { supplier: "armtek", keyzak: `MOBILE${index}` }, {}, `${title} ${index + 1}`));
  await withCartPage(async (page, { searchCalls }) => {
    const checkCards = async (scope, attribute) => {
      const row = page.locator(`${scope} tbody tr`).first();
      await row.scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.locator(scope).evaluate((node) => node.scrollWidth <= node.clientWidth + 1), true);
      assert.equal(await page.locator(scope).evaluate((node) => node.scrollHeight <= node.clientHeight + 1), true,
        "Mobile offers must grow inside the page or dialog instead of scrolling in a nested pane");
      const clipped = await row.evaluate((node) => [...node.querySelectorAll("td")].filter((cell) => {
        const box = cell.getBoundingClientRect();
        return box.left < 0 || box.right > innerWidth || cell.scrollWidth > cell.clientWidth + 1;
      }).map((cell) => cell.outerHTML));
      assert.deepEqual(clipped, []);
      assert.equal(await row.locator(`[${attribute}="title"] a`).innerText(), title);
      const actions = await row.evaluate((node) => {
        const menu = node.querySelector(".mobile-offer-menu").getBoundingClientRect();
        const quantity = node.querySelector(".cart-quantity").getBoundingClientRect();
        const controls = node.querySelector(".cart-offer-controls").getBoundingClientRect();
        const link = node.querySelector(".result-title-cell a");
        const end = document.createRange();
        end.selectNodeContents(link);
        end.setStart(link.firstChild, link.firstChild.textContent.length - 1);
        const text = end.getBoundingClientRect();
        const camera = node.querySelector(".photo-search-button").getBoundingClientRect();
        const title = node.querySelector(".result-title-cell").getBoundingClientRect();
        return { menuLeft: menu.left, controlsLeft: controls.left, menuRight: menu.right, quantityLeft: quantity.left,
          bottomGap: Math.abs(menu.bottom - quantity.bottom), photoGap: camera.left - text.right,
          photoFitsLastLine: text.right + 6 + camera.width <= title.right, photoTop: camera.top, textBottom: text.bottom };
      });
      assert.ok(Math.abs(actions.menuLeft - actions.controlsLeft) <= 1 && actions.menuRight < actions.quantityLeft);
      assert.ok(actions.bottomGap <= 1, "the menu belongs on the bottom left beside the quantity controls");
      if (actions.photoFitsLastLine) assert.ok(Math.abs(actions.photoGap - 6) <= 1 && actions.photoTop < actions.textBottom,
        "the photo button follows the final title text with a small gap");
      if (process.env.TEST_CAPTURE_DIR && page.viewportSize().width === 390) await row.screenshot({
        path: join(process.env.TEST_CAPTURE_DIR, scope === "#results-table" ? "mobile-offer-card-actions.png" : "mobile-analog-card-actions.png"),
      });
      const price = await row.locator(`[${attribute}="markupPrice"]`).boundingBox();
      const brand = await row.locator(`[${attribute}="brand"]`).boundingBox();
      assert.ok(Math.abs(price.y - brand.y) < 1, "price belongs at the top of the card");
      await row.locator(".cart-offer-button").click();
      await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
      const lastAction = page.locator(`${scope} tbody tr`).last().locator(".cart-offer-button");
      await lastAction.scrollIntoViewIfNeeded();
      assert.equal(await lastAction.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight && node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      }), true, "the last offer can be reached and its action is not clipped");
    };
    assert.equal(await page.locator("#filters-sidebar").isVisible(), false);
    await page.locator("#filters-toggle").click();
    assert.equal(await page.locator("#filters-sidebar").isVisible(), true);
    assert.equal(await page.locator("#filters-resize").isVisible(), false);
    await page.locator("#filters-toggle").click();
    for (const width of [320, 390, 430, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => scrollTo(0, 0));
      const price = await page.locator('#results-body tr:first-child [data-column="markupPrice"]').boundingBox();
      assert.ok(price.y + price.height < 844, `the first price is visible at ${width}px`);
      await checkCards("#results-table", "data-column");
      await page.locator("#cart-toggle").click();
      await page.locator("#cart-clear").click();
      await page.locator("#cart-clear-confirm").getByRole("button", { name: "Очистить", exact: true }).click();
      await page.locator("#cart-close").click();
      if (process.env.TEST_CAPTURE_DIR) {
        await page.evaluate(() => scrollTo(0, 0));
        await page.locator(".cart-toast").waitFor({ state: "hidden" });
        await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, `mobile-offers-${width}.png`) });
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#results-mobile-sort').selectOption("markupPrice:descending");
    assert.equal(await page.locator('th[data-column="markupPrice"]').getAttribute("aria-sort"), "descending");
    await page.locator("#results-body tr .mobile-offer-menu").first().click();
    await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
    assert.equal(await page.locator("#result-context-menu").isVisible(), true, "a queued scroll notification does not close a newly opened menu");
    await page.locator("#show-analogs-button").click();
    await page.locator("#analogs-results-body tr").nth(1).waitFor();
    assert.equal(await page.locator("#analogs-filters-sidebar").isVisible(), false);
    await checkCards("#analogs-results", "data-analog-column");
    await page.locator("#analogs-filters-toggle").click();
    assert.equal(await page.locator("#analogs-filters-sidebar").isVisible(), true);
    await page.locator("#analogs-filters-toggle").click();
    if (process.env.TEST_CAPTURE_DIR) {
      await page.locator("#analogs-modal .analogs-modal__card").evaluate((node) => { node.scrollTop = 0; });
      await page.locator(".cart-toast").waitFor({ state: "hidden" });
      await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "mobile-offer-analogs.png") });
    }
    await page.locator("button[data-close-analogs-modal]").click();
    await page.setViewportSize({ width: 1366, height: 850 });
    assert.equal(await page.locator("#results-body tr").first().evaluate((row) => getComputedStyle(row).display), "table-row");
    assert.equal(searchCalls.length, 2, "layout changes do not repeat searches");
  }, { viewport: { width: 390, height: 844 }, title, extraOffers });
});

test("mobile card sorting replaces headers, orders results and stays synchronized with desktop and delivery tabs", async () => {
  const extraOffers = [
    offer("armtek", 8, { supplier: "armtek", keyzak: "MOBILE-SORT-1" }, { price: 80, brand: "Zulu", deliveryDate: "2026-10-22T12:00:00.000Z" }, "Я фильтр"),
    offer("armtek", 2, { supplier: "armtek", keyzak: "MOBILE-SORT-2" }, { price: 200, brand: "Alpha", deliveryDate: "2026-10-21T12:00:00.000Z" }, "А фильтр"),
  ];
  await withCartPage(async (page, { searchCalls }) => {
    const exercise = async (scope, selectId, attribute, deliveryTabs) => {
      const select = page.locator(selectId);
      assert.equal(await page.locator(`${scope} thead`).isVisible(), false);
      assert.equal(await select.isVisible(), true);
      for (const [choice, column, expected] of [
        ["markupPrice:ascending", "brand", "Zulu"], ["markupPrice:descending", "brand", "Alpha"],
        ["deliveryDate:ascending", "brand", "Alpha"], ["quantity:descending", "quantity", "8"],
        ["quantity:ascending", "quantity", "2"], ["brand:ascending", "brand", "Alpha"],
        ["brand:descending", "brand", "Zulu"], ["supplier:descending", "supplier", "PartKOM"],
        ["title:ascending", "brand", "Alpha"], ["title:descending", "brand", "Zulu"],
      ]) {
        await select.selectOption(choice);
        await page.waitForFunction(({ scope, attribute, column, expected }) =>
          document.querySelector(`${scope} tbody tr [${attribute}="${column}"]`)?.textContent === expected,
        { scope, attribute, column, expected });
      }
      await select.selectOption("quantity:descending");
      await page.locator(`${deliveryTabs} [data-delivery-window="soon"]`).click();
      assert.equal(await select.inputValue(), "deliveryDate:ascending");
      await page.locator(`${deliveryTabs} [data-delivery-window="all"]`).click();
      assert.equal(await select.inputValue(), "quantity:descending");
      await page.setViewportSize({ width: 1366, height: 850 });
      assert.equal(await select.isVisible(), false);
      assert.equal(await page.locator(`${scope} thead`).isVisible(), true);
      await page.locator(`${scope} th[${attribute}="markupPrice"] button`).last().click();
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await select.inputValue(), "markupPrice:ascending");
      const tools = select.locator("xpath=ancestor::div[contains(@class, 'mobile-offer-tools')]");
      await tools.locator("[data-markup-settings]").click();
      assert.equal(await page.locator("#markup-settings-dialog").isVisible(), true);
      await page.keyboard.press("Escape");
      assert.equal(await select.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    };
    await exercise("#results-table", "#results-mobile-sort", "data-column", "#results-delivery-tabs");
    await page.locator("#results-body .mobile-offer-menu").first().click();
    await page.locator("#show-analogs-button").click();
    await page.locator("#analogs-results-body tr").nth(3).waitFor();
    await exercise("#analogs-results", "#analogs-mobile-sort", "data-analog-column", "#analogs-delivery-tabs");
    assert.equal(searchCalls.length, 2, "sorting uses loaded offers without repeating supplier searches");
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "mobile-card-sorting-analogs.png") });
    await page.locator("#analogs-mobile-sort").locator("xpath=ancestor::div[contains(@class, 'mobile-offer-tools')]").locator("[data-markup-settings]").click();
    const markup = page.locator("#markup-settings-dialog");
    await markup.locator('[data-markup-mode="tiered"]').click();
    await markup.locator("#markup-add-tier").click();
    await markup.locator("[data-tier-price]").fill("100");
    await markup.locator("[data-tier-percent]").fill("200");
    await markup.locator("#markup-fallback-percent").fill("0");
    await markup.locator("#markup-apply").click();
    await page.locator("button[data-close-analogs-modal]").click();
    await page.locator("#results-body .mobile-offer-menu").first().click();
    await page.locator("#show-analogs-button").click();
    await page.locator("#analogs-results-body tr").nth(3).waitFor();
    assert.equal(await page.locator("#analogs-mobile-sort").inputValue(), "markupPrice:ascending");
    assert.equal(await page.locator('#analogs-results-body tr:first-child [data-analog-column="supplier"]').textContent(), "PartKOM",
      "default mobile sorting uses the displayed price even when tiers reverse purchase-price order");
  }, { viewport: { width: 390, height: 844 }, extraOffers, fixedTime: "2026-10-20T12:00:00.000Z" });
});

test("mobile garage expands in the page and can be hidden by its toggle, close button and Escape", async () => {
  await withCartPage(async (page, { origin }) => {
    for (let index = 1; index <= 8; index++) {
      const response = await page.request.post(`${origin}/api/garage/vehicles`, { data: { name: `Тестовый автомобиль ${index}` } });
      assert.equal(response.status(), 201);
    }
    await page.reload();
    await page.locator("#garage-vehicles .garage-vehicles__button").nth(7).waitFor({ state: "attached" });
    const toggle = page.locator("#garage-toggle");
    const sidebar = page.locator("#garage-sidebar");
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await page.locator("#filters-toggle").click();
      await toggle.click();
      assert.equal(await toggle.isVisible(), true);
      assert.equal(await sidebar.evaluate((node) => getComputedStyle(node).position), "static");
      const bounds = await sidebar.boundingBox();
      const filterBounds = await page.locator("#filters-sidebar").boundingBox();
      const searchBounds = await page.locator(".search-toolbar").boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width);
      assert.equal(await sidebar.evaluate((node) => node.scrollHeight <= node.clientHeight + 1), true,
        "The garage list expands in the page without an internal height limit");
      assert.equal(await page.locator("#garage-vehicles").evaluate((node) => node.scrollHeight <= node.clientHeight + 1), true);
      assert.ok(bounds.y >= filterBounds.y + filterBounds.height && searchBounds.y >= bounds.y + bounds.height);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.locator("#garage-resize").isVisible(), false);
      const filterToggle = await page.locator("#filters-toggle").boundingBox();
      const garageToggle = await toggle.boundingBox();
      assert.ok(filterToggle.x + filterToggle.width <= garageToggle.x, "both toggles remain separate when expanded");
      await toggle.click();
      assert.equal(await sidebar.isVisible(), false);
      await toggle.click();
      await page.locator("#garage-close").click();
      assert.equal(await sidebar.isVisible(), false);
      assert.equal(await toggle.evaluate((node) => node === document.activeElement), true);
      await toggle.click();
      await page.locator("#garage-search").fill("автомобиль 8");
      await page.waitForFunction(() => document.querySelectorAll("#garage-vehicles .garage-vehicles__button").length === 1);
      if (process.env.TEST_CAPTURE_DIR && width === 390) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "mobile-garage-expanded.png") });
      await page.locator("#garage-search").press("Escape");
      assert.equal(await sidebar.isVisible(), false);
      await page.locator("#filters-toggle").click();
    }
    await page.setViewportSize({ width: 1366, height: 850 });
    await toggle.click();
    assert.equal(await sidebar.evaluate((node) => getComputedStyle(node).position), "relative");
    assert.equal(await page.locator("#garage-resize").isVisible(), true);
    assert.equal(await page.locator("#garage-close").isVisible(), false);
  }, { viewport: { width: 390, height: 844 }, preserveSearchState: true });
});

test("mobile garage item cards keep filters, groups, sorting and quantity editing usable", async () => {
  const title = "Тестовый замок с длинным названием ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const extraOffers = [offer("armtek", 8, { supplier: "armtek", keyzak: "GARAGE-MOBILE" }, { price: 70, brand: "Alpha" }, title)];
  await withCartPage(async (page) => {
    await openGarageWithFirstOffer(page, { all: true });
    const rows = page.locator("#garage-items tr[data-garage-item-id]");
    assert.equal(await rows.count(), 3);
    assert.equal(await page.locator("#garage-filters-sidebar").isVisible(), false);
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.locator("#garage-view thead").isVisible(), false);
      const clipped = await rows.evaluateAll((nodes) => nodes.flatMap((row) => [...row.querySelectorAll("td")].filter((cell) => {
        const bounds = cell.getBoundingClientRect();
        return bounds.left < 0 || bounds.right > innerWidth || cell.scrollWidth > cell.clientWidth + 1;
      }).map((cell) => cell.outerHTML)));
      assert.deepEqual(clipped, []);
      await page.locator("#garage-filters-toggle").click();
      await page.locator("#garage-groups-toggle").click();
      assert.equal(await page.locator("#garage-filters-toggle").isVisible(), true);
      assert.equal(await page.locator("#garage-groups-toggle").isVisible(), true);
      assert.equal(await page.locator("#garage-filters-toggle, #garage-groups-toggle").evaluateAll((nodes) => nodes.every((node) => {
        const box = node.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && node.scrollWidth <= node.clientWidth + 1;
      })), true, "expanded filter and group buttons fit the phone width");
      const panels = await page.evaluate(() => ["garage-filters-sidebar", "garage-groups-sidebar"].map((id) => {
        const node = document.getElementById(id); const box = node.getBoundingClientRect();
        return { id, fits: box.left >= 0 && box.right <= innerWidth && node.scrollHeight <= node.clientHeight + 1, position: getComputedStyle(node).position };
      }));
      assert.ok(panels.every((panel) => panel.fits && panel.position === "static"), JSON.stringify(panels));
      if (process.env.TEST_CAPTURE_DIR && width === 390) {
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "mobile-garage-items-filters.png") });
      }
      await page.locator("#garage-groups-toggle").click();
      await page.locator("#garage-filters-toggle").click();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#garage-mobile-sort").selectOption("price:descending");
    assert.equal(await rows.first().locator('[data-garage-column="supplier"]').textContent(), "part-kom");
    await page.locator("#garage-mobile-sort").selectOption("price:ascending");
    assert.equal(await rows.first().locator('[data-garage-column="brand"]').textContent(), "Alpha");
    assert.equal(await rows.first().locator('[data-garage-column="title"]').innerText(), title);
    await page.locator("#garage-filters-toggle").click();
    await page.locator("#garage-filter-brand").getByRole("button", { name: "Alpha", exact: true }).click();
    assert.equal(await rows.count(), 1);
    await page.locator("#garage-filters-reset").click();
    assert.equal(await rows.count(), 3);
    await page.locator("#garage-filters-toggle").click();
    await rows.first().locator(".garage-quantity-display").click();
    await page.locator(".garage-quantity-input").fill("2");
    await page.locator(".garage-quantity-input").press("Tab");
    await page.waitForFunction(() => document.querySelector("#garage-items tr[data-garage-item-id] .garage-quantity-display")?.textContent === "2");
    assert.match(await rows.first().locator('[data-garage-column="sum"]').innerText(), /189,00/);
    if (process.env.TEST_CAPTURE_DIR) {
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "mobile-garage-items.png") });
    }
    await page.setViewportSize({ width: 1366, height: 850 });
    assert.equal(await page.locator("#garage-mobile-sort").isVisible(), false);
    assert.equal(await page.locator("#garage-view thead").isVisible(), true);
    await page.locator("#garage-filters-sidebar").waitFor({ state: "visible" });
  }, { viewport: { width: 390, height: 844 }, title, extraOffers });
});

test("table header settings preview live, cancel safely and persist shared main and analog columns", async () => {
  await withCartPage(async (page) => {
    await page.setViewportSize({ width: 1990, height: 1000 });
    const openSettings = async (table, name) => {
      await page.locator(`${table} thead th`).first().click({ button: "right" });
      await page.locator(`#table-column-menu-${name}`).getByRole("menuitem", { name: "Настройки", exact: true }).click();
      return page.locator(`#table-column-settings-${name}`);
    };
    const main = await openSettings("#results-table", "main");
    assert.equal(await main.locator("input[data-width-column]").count(), 7);
    assert.equal(await main.locator('[data-width-column="title"]').inputValue(), "323");
    const storedBefore = await page.evaluate(() => localStorage.getItem("autoservice.tableColumnWidths.v1"));
    await main.locator('[data-width-column="title"]').fill("480");
    await main.locator('[data-width-column="supplier"]').fill("70");
    await main.locator('[data-width-column="markupPrice"]').fill("80");
    await main.locator('[data-alignment-column="supplier"]').selectOption("right");
    await main.locator('[data-alignment-column="brand"]').selectOption("center");
    assert.equal(await main.isVisible(), true);
    assert.ok(Math.abs((await page.locator('#results-table th[data-column="supplier"]').boundingBox()).width - 70) <= 1);
    assert.equal(await page.locator('#results-body [data-column="supplier"]').first().evaluate((node) => getComputedStyle(node).textAlign), "right");
    assert.equal(await page.evaluate(() => localStorage.getItem("autoservice.tableColumnWidths.v1")), storedBefore, "preview must not save before Apply");
    const checkPriceHeading = async (selector) => {
      const bounds = await page.locator(selector).evaluate((header) => {
        const cell = header.getBoundingClientRect();
        const icon = header.querySelector(".markup-settings-trigger").getBoundingClientRect();
        const caption = header.querySelector(".table-sort, .analogs-sort").getBoundingClientRect();
        return { left: icon.left - cell.left, right: cell.right - caption.right, gap: caption.left - icon.right,
          vertical: Math.abs(icon.top + icon.height / 2 - caption.top - caption.height / 2) };
      });
      assert.ok(bounds.left >= -1 && bounds.right >= -1 && bounds.gap >= 0 && bounds.vertical <= 1, JSON.stringify(bounds));
    };
    await checkPriceHeading('#results-table th[data-column="markupPrice"]');
    for (const invalid of ["23", "801", "24.5", ""]) {
      await main.locator('[data-width-column="quantity"]').fill(invalid);
      await main.getByRole("button", { name: "Применить", exact: true }).click();
      assert.equal(await main.isVisible(), true);
      assert.match(await main.locator('[role="alert"]').textContent(), /от 24 до 800/);
      assert.equal(await page.evaluate(() => localStorage.getItem("autoservice.tableColumnWidths.v1")), storedBefore, "an invalid draft must not partly save other widths");
    }
    await main.locator('[data-width-column="quantity"]').fill("150");
    if (process.env.TEST_CAPTURE_DIR) await main.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "column-settings-main.png") });
    const savedMain = page.waitForResponse((response) => response.url().endsWith("/api/ui-preferences/table-column-widths") && response.request().method() === "PUT");
    await main.getByRole("button", { name: "Применить", exact: true }).click();
    assert.equal((await savedMain).status(), 200);
    assert.equal(await main.isVisible(), false);
    assert.ok(Math.abs((await page.locator('#results-table th[data-column="supplier"]').boundingBox()).width - 70) <= 1);
    assert.ok((await page.locator('#results-table th[data-column="title"]').boundingBox()).width >= 479);
    assert.equal(await page.locator('#results-body [data-column="supplier"]').first().evaluate((node) => getComputedStyle(node).textAlign), "right");
    assert.equal(await page.locator('#results-body [data-column="brand"]').first().evaluate((node) => getComputedStyle(node).textAlign), "center");
    assert.equal(await page.locator('#results-body [data-column="title"]').first().evaluate((node) => getComputedStyle(node).textAlign), "left");
    await openSettings("#results-table", "main");
    assert.equal(await main.locator('[data-width-column="title"]').inputValue(), "480");
    await main.locator('[data-width-column="title"]').fill("300");
    await main.locator('[data-width-column="supplier"]').fill("48");
    await main.locator('[data-alignment-column="supplier"]').selectOption("left");
    assert.ok(Math.abs((await page.locator('#results-table th[data-column="supplier"]').boundingBox()).width - 48) <= 1);
    await page.keyboard.press("Escape");
    await main.waitFor({ state: "hidden" });
    assert.ok(Math.abs((await page.locator('#results-table th[data-column="supplier"]').boundingBox()).width - 70) <= 1);
    assert.equal(await page.locator('#results-body [data-column="supplier"]').first().evaluate((node) => getComputedStyle(node).textAlign), "right");
    await openSettings("#results-table", "main");
    assert.equal(await main.locator('[data-width-column="title"]').inputValue(), "480", "Escape discards the draft");
    await main.getByRole("button", { name: "Отмена", exact: true }).click();
    await openOfferAnalogs(page, page.locator("#results-body .main-result-row").first());
    await page.locator('#analogs-results [data-analog-sort-key="brand"]').focus();
    await page.keyboard.press("Shift+F10");
    assert.equal(await page.locator("#table-column-menu-analogs").isVisible(), true);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#table-column-menu-analogs").isVisible(), false);
    assert.equal(await page.locator("#analogs-modal").isVisible(), true);
    const analogs = await openSettings("#analogs-results", "analogs");
    await checkPriceHeading('#analogs-results th[data-analog-column="markupPrice"]');
    assert.equal(await analogs.locator('[data-width-column="title"]').inputValue(), "480");
    await analogs.locator('[data-width-column="title"]').fill("550");
    await analogs.locator('[data-alignment-column="brand"]').selectOption("right");
    await page.setViewportSize({ width: 390, height: 850 });
    const bounds = await analogs.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y >= 0 && bounds.y + bounds.height <= 850);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "column-settings-analogs-mobile.png") });
    const savedAnalogs = page.waitForResponse((response) => response.url().endsWith("/api/ui-preferences/table-column-widths") && response.request().method() === "PUT");
    await analogs.getByRole("button", { name: "Применить", exact: true }).click();
    assert.equal((await savedAnalogs).status(), 200);
    assert.equal(await page.locator("#analogs-modal").isVisible(), true);
    const preferences = await page.evaluate(() => JSON.parse(localStorage.getItem("autoservice.tableColumnWidths.v1")));
    assert.deepEqual({ title: preferences.main.title, supplier: preferences.main.supplier, quantity: preferences.main.quantity }, { title: 550, supplier: 70, quantity: 150 });
    assert.deepEqual(preferences.main, preferences.analogs);
    assert.equal(preferences.analogs.title, 550);
    const alignments = await page.evaluate(() => JSON.parse(localStorage.getItem("autoservice.tableColumnAlignments.v1")));
    assert.equal(alignments.main.supplier, "right");
    assert.equal(alignments.main.brand, "right");
    assert.deepEqual(alignments.main, alignments.analogs);
    assert.equal(alignments.analogs.brand, "right");
    await page.setViewportSize({ width: 1990, height: 1000 });
    await page.reload();
    await page.locator("#results-body .main-result-row").first().waitFor();
    await openSettings("#results-table", "main");
    assert.equal(await main.locator('[data-width-column="title"]').inputValue(), "550");
    assert.equal(await main.locator('[data-alignment-column="supplier"]').inputValue(), "right");
    await page.keyboard.press("Escape");
    await openOfferAnalogs(page, page.locator("#results-body .main-result-row").first());
    await openSettings("#analogs-results", "analogs");
    assert.equal(await analogs.locator('[data-width-column="title"]').inputValue(), "550");
    assert.equal(await analogs.locator('[data-alignment-column="brand"]').inputValue(), "right");
  }, { preserveSearchState: true });
});

test("Autopiter disables cart actions when the server has no ordering reference while keeping garage actions", async () => {
  await withCartPage(async (page) => {
    const row = page.locator("#results-body tr").filter({ hasText: "Нет данных для заказа" });
    assert.equal(await row.locator(".cart-offer-button").isDisabled(), true);
    assert.equal(await row.locator(".cart-offer-button").getAttribute("title"), "Предложение недоступно для заказа");
    assert.equal(await row.locator(".garage-offer-button").getAttribute("aria-disabled"), "false");
  }, { autopiter: true, extraOffers: [{ supplier: "autopiter", article: "B2", brand: "TEST", title: "Нет данных для заказа",
    price: 120, quantity: 7, warehouse: "Тестовый склад", deliveryDate: null, deliveryDateApproximate: false,
    isReturnable: true, link: "https://autopiter.ru/" }] });
});

test("Autopiter adds goods, restores its supplier tab and orders selected goods with an invoice receipt", async () => {
  await withCartPage(async (page, { orderCalls, refreshCalls }) => {
    const autopiterRow = page.locator("#results-body tr").filter({ has: page.locator('[data-column="supplier"]', { hasText: "Автопитер" }) });
    await autopiterRow.locator(".cart-quantity").fill("2");
    await autopiterRow.locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    await page.locator("#results-body tr").filter({ has: page.locator('[data-column="supplier"]', { hasText: "Armtek" }) }).locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "3");
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "3");
    await page.locator("#cart-toggle").click();
    await page.locator('#cart-tabs [data-cart-supplier="autopiter"]').click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 1);
    await openCheckout(page);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(orderCalls.length, 1);
    assert.equal(orderCalls[0][0].reference.supplier, "autopiter");
    assert.equal(orderCalls[0][0].quantity, 2);
    assert.equal(refreshCalls.length, 1, "checkout reuses the fresh opening check");
    const receipt = page.locator(".cart-autopiter-receipt");
    assert.match(await receipt.textContent(), /Автопитер · заказ № 10001/);
    assert.match(await receipt.textContent(), /Заказано2 шт\./);
    assert.match(await receipt.textContent(), /Цена120/);
    assert.equal(await page.locator("#cart-badge").textContent(), "1");
  }, { autopiter: true, confirmOrders: (lines) => ({ rejected: [], confirmed: lines.map((line) => ({
    id: line.id, acceptedQuantity: line.quantity, orderIds: ["10001"], autopiterOrders: [{
      orderId: "10001", quantity: line.quantity, price: line.result.price, deliveryAt: "2026-11-14T00:00:00+03:00",
    }],
  })) }) });
});

test("live counterparties and 1C copy from supplier history and checkout", async () => {
  const suppliers = [["armtek", "Armtek"], ["part-kom", "PartKOM"], ["forum-auto", "Forum Auto"], ["rossko", "Rossko"], ["autopiter", "Автопитер"]];
  const history = Object.fromEntries(suppliers.map(([id], index) => [id, { limited: id === "rossko" || id === "part-kom", orders: [{
    number: `OR-${index + 1}`, date: "2026-11-25T10:30:00", items: [{
      article: "A1", brand: id === "armtek" ? null : "TEST", title: "Деталь из истории", quantity: index + 1,
      price: id === "armtek" ? null : 132, status: "Ожидает поставки", fulfillment: "processing",
      expectedDate: "2026-11-30", guaranteedDate: null, warehouse: "Склад поставщика",
    }],
  }] }]));
  Object.assign(history["part-kom"].orders[0].items[0], { price: 5032.5, guaranteedDate: "2026-12-01 14:00:00",
    receipt: { releaseCount: 2, status: "Выдан", comment: "Комментарий поставщика" } });
  history["forum-auto"].orders[0].items[0].receipt = { reservedQuantity: 2, confirmedQuantity: 3 };
  history.rossko.orders[0].receipt = { orderTotal: 528, deliveryType: "Курьерская доставка",
    deliveryAddress: "Тестовый адрес", paymentType: "Оплата банковским платежом" };
  history.rossko.orders.push({ ...history.rossko.orders[0], number: "PARTIAL", itemsLimited: true });
  await withCartPage(async (page, { origin, orderCalls }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    const api = origin + "/api/suppliers/onec-counterparties";
    const worker = origin + "/api/integration/1c/nomenclature";
    const { token } = await (await page.request.post(origin + "/api/nomenclature/connection", { data: {} })).json();
    const headers = { Authorization: `Bearer ${token}` };
    const claim = async (version = 14, waitSeconds = 5) => {
      const response = await fetch(`${worker}/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const reply = async (job, item) => {
      const res = await page.request.post(worker + "/stock-results", { headers, data: {
        requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false,
        supplierOrders: { view: "counterparties", counterparties: [item] },
      } });
      assert.equal(res.status(), 200);
    };
    assert.equal(await claim(13, 0), null);
    assert.equal((await page.request.get(api + "/search?q=Armtek")).status(), 503);
    assert.equal(await claim(14, 0), null);
    const mappings = {};
    const reads = [];
    page.on("request", (req) => { if (req.method() === "GET") reads.push(req.url()); });
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-suppliers").click();
    assert.equal(await page.getByText("Контрагенты 1С для поставщиков", { exact: true }).count(), 0);
    const cards = page.locator("#suppliers-settings > .auth-card");
    assert.equal(await cards.count(), 8);
    for (const card of await cards.all()) {
      assert.equal(await card.locator(":scope > details > summary").first().textContent(), "Контрагент 1С");
      assert.equal(await card.locator(":scope > details[open]").count(), 0);
    }
    for (const [supplier, label] of [...suppliers, ["stparts", "STParts"]]) {
      const entry = { id: randomUUID(), name: `ООО ${label}`, taxId: "1234567890" };
      mappings[supplier] = entry.id;
      const section = page.locator(`#suppliers-settings > [data-supplier="${supplier}"] > .supplier-counterparty-settings`);
      await section.locator("summary").click();
      const input = section.getByRole("combobox");
      await input.fill(label.slice(0, 1));
      await input.fill(label);
      const search = await claim();
      assert.deepEqual(search.options.supplierOrders, { view: "counterparties", query: label, id: null });
      await reply(search, entry);
      const option = section.getByRole("option", { name: `${entry.name} · ИНН 1234567890` });
      await option.waitFor();
      if (supplier === "armtek") { await input.press("ArrowDown"); await input.press("Enter"); }
      else await option.click();
      const verify = await claim();
      assert.deepEqual(verify.options.supplierOrders, { view: "counterparties", query: "", id: entry.id });
      await reply(verify, entry);
      await section.getByRole("button", { name: "Убрать", exact: true }).waitFor();
      await section.locator("summary").click();
    }
    assert.equal(reads.filter((url) => url === api).length, 1);
    assert.equal(reads.filter((url) => url.startsWith(api + "/search?")).length, 6);
    await page.locator("#settings-close").click();
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await page.locator("#cart-select-all").check();
    assert.equal(await page.getByRole("button", { name: "Оформить тестовый заказ" }).count(), 0);
    await page.keyboard.press("Escape");
    await page.locator("#history-toggle").click();
    const historyRequests = (id) => reads.filter((url) => url.split("?")[0] === origin + "/api/order-history/" + id).length;
    const historyDialog = page.getByRole("dialog", { name: "История заказов" });
    const copy = async (dialog, number) => {
      const button = dialog.getByRole("button", { name: "Скопировать заказ " + number + " в 1С", exact: true });
      await button.click();
      assert.equal(await button.locator("img").evaluate((img) => img.complete && img.naturalWidth === 80), true);
      await dialog.locator(".cart-toast").getByText(/(?:Заказ скопирован|Показанные позиции скопированы)/).waitFor();
      await page.waitForFunction(async (orderNumber) => JSON.parse(await navigator.clipboard.readText()).sourceOrderNumber === orderNumber, number);
      return JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    };
    const payloads = [];
    for (const [index, [supplier]] of suppliers.entries()) {
      await page.locator(`#history-tab-${supplier}`).click();
      const number = `OR-${index + 1}`;
      await historyDialog.locator(".history-card > footer").getByRole("button", { name: "Скопировать заказ " + number + " в 1С", exact: true }).waitFor();
      const before = historyRequests(supplier);
      const payload = await copy(historyDialog, number);
      payloads.push(payload);
      assert.equal(payload.sourceOrderNumber, number);
      assert.equal(payload.counterpartyId, mappings[supplier]);
      assert.equal(payload.items[0].quantity, index + 1);
      assert.equal(historyRequests(supplier), before, "copy reuses the loaded history");
      assert.equal(await page.locator("dialog[open]").count(), 1);
      assert.equal(await historyDialog.getByRole("button", { name: /Предпросмотр/ }).count(), 0);
    }
    assert.equal(new Set(payloads.map(({ id }) => id)).size, 5);
    assert.ok(payloads.every(({ format, version, testOnly }) => format === "aggregator.supplier-order" && version === 1 && testOnly === true));
    assert.equal(payloads[0].items[0].price, null);
    assert.equal(payloads[1].items[0].price, 5032.5);
    assert.equal(payloads[1].items[0].deliveryDate, "2026-12-01");
    await page.locator("#history-tab-part-kom").click();
    assert.deepEqual(await copy(historyDialog, "OR-2"), payloads[1]);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "history-1c-copy.png") });
    await page.locator("#history-tab-rossko").click();
    const partial = historyDialog.getByRole("button", { name: "Скопировать заказ PARTIAL в 1С" });
    await partial.waitFor();
    assert.equal(await partial.isDisabled(), true);
    assert.match(await partial.getAttribute("title"), /Для переноса нужен полный состав/);
    await page.locator("#history-tab-armtek").click();
    assert.equal((await copy(historyDialog, "OR-1")).id, payloads[0].id);
    assert.equal((await page.request.put(api, { data: { supplier: "armtek", id: null } })).status(), 200);
    const armtekCopy = historyDialog.getByRole("button", { name: "Скопировать заказ OR-1 в 1С" });
    await page.waitForFunction(() => document.querySelector('#history-modal .cart-copy-order')?.title.includes("Контрагент не выбран"));
    assert.equal(await armtekCopy.isDisabled(), true);
    assert.equal(await page.locator("#cart-badge").textContent(), "1");
    assert.deepEqual(orderCalls, []);
    const counterpartyStream = origin + "/api/order-history/counterparties/events";
    assert.equal(reads.filter((url) => url === counterpartyStream).length, 1);
    await page.locator("#history-close").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#results-body tr').filter({ hasText: "PartKOM" }).locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    await page.locator("#cart-toggle").click();
    await page.locator("#cart-tab-part-kom").click();
    await openCheckout(page);
    await page.locator("#cart-order-accept").click();
    const checkout = page.locator("#cart-order-confirm");
    await checkout.locator(".cart-partkom-receipt").waitFor();
    const observationsBeforeCopy = reads.filter((url) => url.includes("/api/order-history/")).length;
    const checkoutPayload = await copy(checkout, "OR-2");
    assert.equal(checkoutPayload.id, payloads[1].id, "the receipt and history describe the same 1C order");
    assert.equal(checkoutPayload.counterpartyId, mappings["part-kom"]);
    assert.equal(checkoutPayload.items[0].price, 135);
    assert.equal(checkoutPayload.items[0].quantity, 1);
    assert.equal(checkoutPayload.items[0].deliveryDate, "2026-12-02");
    assert.equal(reads.filter((url) => url === counterpartyStream).length, 2);
    assert.equal(reads.filter((url) => url.includes("/api/order-history/")).length, observationsBeforeCopy);
    assert.equal(orderCalls.length, 1);
    const toast = await checkout.locator(".cart-toast").boundingBox();
    const footer = await checkout.locator(".cart-footer").boundingBox();
    assert.ok(toast.x >= 0 && toast.x + toast.width <= 390 && toast.y + toast.height < footer.y);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "checkout-1c-copy.png") });
    await checkout.getByRole("button", { name: "Закрыть" }).click();
  }, { allSuppliers: true, autopiter: true, fixedTime: "2026-11-26T12:00:00Z",
    deliveries: { partkom: { deliveryDate: "2026-11-30", deliveryDateTo: "2026-12-02" } },
    confirmOrders: (lines) => ({ rejected: [], confirmed: lines.map(({ id, quantity }) => ({
      id, acceptedQuantity: quantity, orderIds: ["OR-2"], partKomOrders: [{ orderNumber: "OR-2", quantity,
        price: 135, expectedDate: "2026-11-30 09:36", guaranteedDate: "2026-12-01 08:00" }],
    })) }),
    partKomOrderHistory: async () => history["part-kom"], supplierOrderHistory: async ({ supplier }) => history[supplier],
  });
});

test("cart adds bounded quantities, persists, orders and removes confirmed items", async () => {
  await withCartPage(async (page, { orderCalls }) => {
    const row = page.locator("#results-body tr").first();
    const quantity = row.locator(".cart-quantity");
    await quantity.fill("99");
    assert.equal(await quantity.inputValue(), "4");
    const garageBounds = await row.locator(".garage-offer-button").boundingBox();
    const addBounds = await row.locator(".cart-offer-button").boundingBox();
    assert.equal(await row.locator(".garage-add-cell").count(), 0);
    assert.equal(await row.locator(".cart-add-cell .garage-offer-button").count(), 1);
    assert.ok(Math.abs(addBounds.x - garageBounds.x) <= 1);
    assert.ok(garageBounds.y >= addBounds.y + addBounds.height + 2);
    assert.equal(await page.locator("#cart-toggle").isVisible(), false);
    await quantity.fill("2");
    await row.locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    const cartBounds = await page.locator("#cart-toggle").boundingBox();
    const searchBounds = await page.locator("#submit-button").boundingBox();
    assert.ok(cartBounds.x >= searchBounds.x + searchBounds.width + 10);
    assert.equal(await page.locator(".cart-flying-icon").count(), 1);
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 1);
    await page.locator("#cart-select-all").check();
    assert.ok(await page.locator("#cart-modal").isVisible());
    assert.match(await page.locator("#cart-total .cart-purchase-price").textContent(), /200/);
    assert.equal(await page.evaluate(() => window.cartXss), undefined);
    assert.equal(await page.locator("#cart-items img").count(), 0);
    await page.locator("#cart-items .cart-quantity").fill("3");
    await page.locator("#cart-title").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "3");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#cart-modal").isVisible(), false);
    assert.equal(await page.locator("#cart-toggle").evaluate((node) => node === document.activeElement), true);
    await page.locator("#results-body tr").nth(1).locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "4");
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "4");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 2);
    await openCheckout(page);
    assert.equal(await page.locator("#cart-partkom-delivery").count(), 0);
    assert.equal(await page.locator("#cart-order-fields").count(), 0);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(orderCalls.length, 2);
    assert.equal(orderCalls[0][0].reference.keyzak, "TEST01");
    assert.equal(orderCalls[0][0].quantity, 3);
    assert.equal(orderCalls[1][0].reference.providerId, "202");
    assert.equal(await page.locator("#cart-status").textContent(), "");
    assert.equal(await page.locator("#cart-order-receipt p").count(), 2);
    await page.locator("#cart-order-cancel").click();
    assert.equal(await page.locator("#cart-badge").isVisible(), false);
    if (process.env.CART_SCREENSHOT_PATH) await page.screenshot({ path: process.env.CART_SCREENSHOT_PATH });
    assert.match(await page.locator(".cart-empty").textContent(), /Корзина пуста/);
  });
});

test("checkout orders only marked goods and keeps unmarked goods in the cart", async () => {
  await withCartPage(async (page, { orderCalls }) => {
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#results-body .cart-offer-button").nth(1).click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 2);
    assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
    assert.equal(await page.locator("#cart-total .cart-purchase-price").textContent(), "0,00 ₽");
    await page.locator("#cart-items .cart-item-select").nth(1).check();
    assert.equal(await page.locator("#cart-summary").textContent(), "Количество: 2 шт. Выбрано к заказу: 1 шт.");
    assert.equal(await page.locator("#cart-total .cart-purchase-price").textContent(), "120,00 ₽");
    await page.locator("#cart-tab-armtek").click();
    assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
    await page.locator("#cart-tab-all").click();
    assert.equal(await page.locator("#cart-items .cart-item-select:checked").count(), 1);
    await openCheckout(page);
    assert.deepEqual(await page.locator(".cart-order-group h3").allTextContents(), ["PartKOM"]);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.deepEqual(orderCalls.map(([line]) => line.reference.supplier), ["part-kom"]);
    await page.locator("#cart-order-cancel").click();
    assert.equal(await page.locator("#cart-badge").textContent(), "1");
    assert.equal(await page.locator("#cart-items .cart-item-supplier").textContent(), "ArmtekТестовый склад");
    assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
    await openCheckout(page);
    assert.equal(await page.locator("#cart-order-confirm").evaluate((node) => node.classList.contains("is-success")), false);
    assert.equal(await page.locator("#cart-order-confirm").evaluate((node) => getComputedStyle(node).borderTopColor), "rgba(0, 0, 0, 0)");
    assert.equal(await page.locator("#cart-order-title").textContent(), "Подтверждение заказа");
  }, { reducedMotion: "reduce" });
});

// Fictional confirmations exercise display grouping without sending orders to suppliers.
function groupedConfirmation(lines, detailed, numberForLine = (line) => line.result.article === "A3" ? "other-number" : "shared-number") {
  return { rejected: [], confirmed: lines.map((line) => {
    const supplier = line.reference.supplier;
    const number = numberForLine(line);
    const price = line.result.price;
    const quantity = line.quantity;
    const orderTotal = lines.filter((item) => numberForLine(item) === number)
      .reduce((total, item) => total + item.result.price * item.quantity, 0);
    const confirmed = { id: line.id, acceptedQuantity: quantity, orderIds: [number] };
    if (!detailed) return confirmed;
    if (supplier === "part-kom") confirmed.partKomOrders = [{ orderNumber: number, quantity, price,
      detailNum: line.result.article, maker: line.result.brand, description: line.result.title,
      orderDate: "2026-10-27 15:58:00", expectedDate: "2026-10-29 10:23:00", stateTxt: "В работе" }];
    else if (supplier === "forum-auto") confirmed.forumAutoOrder = { orderId: number, orderedQuantity: quantity,
      article: line.result.article, brand: line.result.brand, title: line.result.title,
      price, total: price * quantity, reservedQuantity: quantity, confirmedQuantity: 0,
      status: "Забронирован менеджером", createdAt: "2026-10-27 15:58:00", deliveryAt: "2026-10-29 10:23:00" };
    else confirmed[supplier === "armtek" ? "armtekOrders" : "rosskoOrders"] = [{ orderId: number, quantity, price,
      total: supplier === "armtek" ? orderTotal : price * quantity, orderTotal,
      status: "В работе", itemStatus: "Забронирован", createdAt: "2026-10-27 15:58:00" }];
    return confirmed;
  }) };
}

for (const supplier of ["armtek", "part-kom", "forum-auto", "rossko"]) {
  for (const detailed of [true, false]) {
    test(`order confirmation groups ${supplier} positions by number with ${detailed ? "detailed" : "basic"} receipts`, async () => {
      const reference = supplier === "armtek" ? { supplier, keyzak: "TEST02" }
        : supplier === "part-kom" ? { supplier, makerId: "101", providerId: "202" }
          : supplier === "forum-auto" ? { supplier, warehouse: "Тестовый склад", gid: "fixture-gid" }
            : { supplier, partGuid: "fixture-guid", stockId: "fixture-stock" };
      await withCartPage(async (page) => {
        const supplierName = { armtek: "Armtek", "part-kom": "PartKOM", "forum-auto": "Forum-Auto", rossko: "Rossko" }[supplier];
        for (const [count, article] of ["A1", "A2", "A3"].entries()) {
          const row = page.locator("#results-body .main-result-row")
            .filter({ has: page.locator('[data-column="supplier"]', { hasText: supplierName }) })
            .filter({ has: page.getByRole("link", { name: article, exact: true }) });
          await row.locator(".cart-offer-button").click();
          await page.waitForFunction((expected) => document.querySelector("#cart-badge").textContent === String(expected), count + 1);
        }
        await page.locator("#cart-toggle").click();
        await openCheckout(page);
        await page.locator("#cart-order-accept").click();
        await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
        const cards = page.locator(`.cart-${{ armtek: "armtek", "part-kom": "partkom", "forum-auto": "forum", rossko: "rossko" }[supplier]}-receipt`);
        assert.equal(await cards.count(), 2);
        const shared = cards.filter({ hasText: "заказ № shared-number" });
        const other = cards.filter({ hasText: "заказ № other-number" });
        assert.equal(await shared.locator("h4").count(), 1);
        assert.equal(await shared.locator(".cart-supplier-receipt__item").count(), 2);
        assert.match(await shared.textContent(), /A1/);
        assert.match(await shared.textContent(), /A2/);
        assert.doesNotMatch(await shared.textContent(), /A3/);
        assert.equal(await other.locator("h4").count(), 1);
        assert.equal(await other.locator(".cart-supplier-receipt__item").count(), 1);
        assert.match(await other.textContent(), /A3/);
        assert.equal(await shared.getByRole("button", { name: "Скопировать заказ shared-number в 1С", exact: true }).count(), 1);
        assert.equal(await other.getByRole("button", { name: "Скопировать заказ other-number в 1С", exact: true }).count(), 1);
        if (detailed) {
          assert.deepEqual(await shared.locator("dt").filter({ hasText: /^Заказано$/ }).evaluateAll((nodes) =>
            nodes.map((node) => node.nextElementSibling.textContent)), ["1 шт.", "1 шт."]);
          if (supplier === "armtek" || supplier === "rossko") assert.equal(await shared.locator("dt").filter({ hasText: /^Сумма заказа$/ }).count(), 1);
          if (supplier === "forum-auto") assert.equal(await shared.locator("dt").filter({ hasText: /^Забронировано$/ }).count(), 2);
        }
        assert.equal(await page.locator("#cart-order-receipt img:not(.cart-copy-order img)").count(), 0);
        assert.equal(await page.evaluate(() => window.cartXss), undefined);
        if (process.env.CART_ORDER_RESULT_SCREENSHOT_DIR && supplier === "forum-auto" && detailed) {
          await shared.screenshot({ path: join(process.env.CART_ORDER_RESULT_SCREENSHOT_DIR, "grouped-forum-desktop.png") });
        }
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(await shared.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
        if (process.env.CART_ORDER_RESULT_SCREENSHOT_DIR && supplier === "forum-auto" && detailed) {
          await shared.screenshot({ path: join(process.env.CART_ORDER_RESULT_SCREENSHOT_DIR, "grouped-forum-mobile.png") });
        }
      }, { allSuppliers: true, reducedMotion: "reduce", confirmOrders: (lines) => groupedConfirmation(lines, detailed),
        extraOffers: ["A2", "A3"].map((article) => offer(supplier, 5, reference, { article })) });
    });
  }
}

test("order confirmation keeps identical numbers at different suppliers separate", async () => {
  await withCartPage(async (page) => {
    for (let index = 0; index < 4; index++) {
      await page.locator("#results-body .cart-offer-button").nth(index).click();
      await page.waitForFunction((expected) => document.querySelector("#cart-badge").textContent === String(expected), index + 1);
    }
    await page.locator("#cart-toggle").click();
    await openCheckout(page);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(await page.locator("#cart-order-receipt > section").count(), 4);
    assert.equal(await page.locator("#cart-order-receipt h4").count(), 4);
    for (const name of ["Armtek", "PartKOM", "Forum Auto", "Rossko"]) {
      assert.equal(await page.getByRole("heading", { level: 4, name: `${name} · заказ № shared-number`, exact: true }).count(), 1);
    }
  }, { allSuppliers: true, reducedMotion: "reduce", confirmOrders: (lines) => groupedConfirmation(lines, true) });
});

test("order confirmation preserves split numbers without inventing per-order quantities", async () => {
  await withCartPage(async (page) => {
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await openCheckout(page);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(await page.locator("#cart-order-receipt h4").count(), 2);
    assert.equal(await page.locator("#cart-order-receipt .cart-supplier-receipt__item").count(), 2);
    assert.doesNotMatch(await page.locator("#cart-order-receipt").textContent(), /Заказано:/);
    assert.match(await page.locator("#cart-order-receipt").textContent(), /Подтверждено по позиции во всех заказах: 1 шт./);
    const buttons = page.locator("#cart-order-receipt .cart-copy-order");
    assert.equal(await buttons.count(), 2);
    for (const button of await buttons.all()) {
      assert.equal(await button.isDisabled(), true);
      assert.match(await button.getAttribute("title"), /не подтвердил количество по этому номеру заказа/);
    }
  }, { reducedMotion: "reduce", confirmOrders: (lines) => ({ rejected: [], confirmed: lines.map((line) => ({
    id: line.id, acceptedQuantity: line.quantity, orderIds: ["split-first", "split-second", "split-first"],
  })) }) });
});

test("successful PartKOM checkout displays the confirmed order motion without a history page", async () => {
  await withCartPage(async (page) => {
    await page.locator("#results-body .cart-offer-button").nth(1).click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 1);
    await openCheckout(page);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    const receipt = page.locator(".cart-partkom-receipt");
    assert.equal(await receipt.count(), 1);
    assert.match(await receipt.textContent(), /fixture-part-kom/);
    assert.match(await receipt.textContent(), /Принят в работу/);
    assert.equal(await receipt.locator("dt", { hasText: "Дата заказа" }).evaluate((node) => node.nextElementSibling.textContent), "15.10.2026 12:33");
    assert.equal(await receipt.locator("dt", { hasText: "Ожидаемый срок" }).evaluate((node) => node.nextElementSibling.textContent), "18.10.2026 02:41");
    assert.equal(await receipt.locator("dt", { hasText: "Гарантированный срок" }).evaluate((node) => node.nextElementSibling.textContent), "21.10.2026 07:01");
    assert.match(await receipt.textContent(), /120,00/);
    assert.equal(await receipt.locator("img:not(.cart-copy-order img)").count(), 0);
    assert.equal(await page.evaluate(() => window.cartXss), undefined);
    assert.equal(await page.locator("#cart-badge").isVisible(), false);
    if (process.env.CART_ORDER_RESULT_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.CART_ORDER_RESULT_SCREENSHOT_DIR, "order-result-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await receipt.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    if (process.env.CART_ORDER_RESULT_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.CART_ORDER_RESULT_SCREENSHOT_DIR, "order-result-mobile.png") });
  }, { reducedMotion: "reduce", partKomReceipt: { orderDate: "2026-10-15 12:33:00", detailNum: "A1", maker: "TEST",
    description: "Деталь <img src=x onerror=window.cartXss=1>", price: 120, expectedDate: "2026-10-18 02:41:00",
    guaranteedDate: "2026-10-21 07:01:00", stateTxt: "Принят в работу", refusalCount: 0, storeCount: 0,
    releaseCount: 0, comment: "Проверено" } });
});

test("successful Forum Auto checkout displays the supplier order details", async () => {
  await withCartPage(async (page) => {
    await page.locator("#results-body .cart-offer-button").nth(2).click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await openCheckout(page);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    const receipt = page.locator(".cart-forum-receipt");
    assert.equal(await receipt.count(), 1);
    assert.match(await receipt.textContent(), /fixture-forum-auto/);
    assert.match(await receipt.textContent(), /Отправлен на бронирование/);
    assert.equal(await receipt.locator("dt", { hasText: "Создан" }).evaluate((node) => node.nextElementSibling.textContent), "15.10.2026 12:30");
    assert.equal(await receipt.locator("dt", { hasText: "Доставка" }).evaluate((node) => node.nextElementSibling.textContent), "17.10.2026 09:00");
    assert.match(await receipt.textContent(), /Забронировано1/);
    assert.equal(await receipt.locator("img:not(.cart-copy-order img)").count(), 0);
    assert.equal(await page.evaluate(() => window.cartXss), undefined);
    assert.equal(await page.locator("#cart-badge").isVisible(), false);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await receipt.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  }, { allSuppliers: true, reducedMotion: "reduce", forumAutoReceipt: {
    status: "Отправлен на бронирование", createdAt: "15.10.2026 12:30:00", deliveryAt: "17.10.2026 09:00:00",
    article: "A1", brand: "TEST", title: "Деталь <img src=x onerror=window.cartXss=1>", reservedQuantity: 1,
    confirmedQuantity: 0, price: 120, total: 120 } });
});

for (const supplier of ["rossko", "armtek"]) {
  test(`successful ${supplier} checkout displays the confirmed supplier order`, async () => {
    await withCartPage(async (page) => {
      await page.locator("#results-body .cart-offer-button").nth(supplier === "rossko" ? 3 : 0).click();
      await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
      await page.locator("#cart-toggle").click();
      await openCheckout(page);
      await page.locator("#cart-order-accept").click();
      await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
      const receipt = page.locator(`.cart-${supplier}-receipt`);
      assert.equal(await receipt.count(), 1);
      assert.match(await receipt.textContent(), new RegExp(`fixture-${supplier}`));
      assert.match(await receipt.textContent(), /Создан|Комплектуется/);
      assert.equal(await receipt.locator("dt", { hasText: "Создан" }).evaluate((node) => node.nextElementSibling.textContent), supplier === "rossko" ? "15.10.2026 13:33" : "15.10.2026 13:46");
      assert.equal(await receipt.locator("dt", { hasText: "Срок доставки" }).evaluate((node) => node.nextElementSibling.textContent), "16.10.2026");
      assert.match(await receipt.textContent(), /120,00|100,00/);
      assert.equal(await receipt.locator("img:not(.cart-copy-order img)").count(), 0);
      if (supplier === "armtek") assert.match(await receipt.textContent(), /Срок возврата не указан/);
      else assert.doesNotMatch(await receipt.textContent(), /Возврат/);
      assert.equal(await page.evaluate(() => window.cartXss), undefined);
      assert.equal(await page.locator("#cart-badge").isVisible(), false);
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await receipt.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    }, { allSuppliers: true, reducedMotion: "reduce",
      ...(supplier === "rossko" ? { rosskoReceipt: { status: "Комплектуется", createdAt: "15.10.2026 13:33:00",
        deliveryAt: "16.10.2026", price: 120, total: 120, deliveryType: "Курьерская доставка",
        deliveryAddress: "Тестовый адрес <img src=x onerror=window.cartXss=1>", paymentType: "Банковский платёж" } }
        : { armtekReceipt: { status: "Создан", createdAt: "15.10.2026 13:46", deliveryAt: "16.10.2026", price: 100, total: 100,
          deliveryType: "Доставка до клиента", deliveryAddress: "Тестовый адрес <img src=x onerror=window.cartXss=1>" } }) });
  });
}

for (const supplier of ["armtek", "rossko"]) {
  test(`${supplier} confirmation groups two positions under one order number and one order total`, async () => {
    const extra = offer(supplier, 4, supplier === "armtek" ? { supplier, keyzak: "SECOND", returnDays: 14 }
      : { supplier, partGuid: "second-guid", stockId: "second-stock" }, {}, "Второй тестовый товар <img src=x onerror=window.cartXss=1>");
    await withCartPage(async (page) => {
      for (const index of [0, 1]) {
        const row = page.locator(`#results-body tr[data-result-index="${index ? 4 : supplier === "armtek" ? 0 : 3}"]`);
        await row.locator(".cart-quantity").fill(String(index + 1));
        await row.locator(".cart-offer-button").click();
        await page.waitForFunction((quantity) => document.querySelector("#cart-badge").textContent === String(quantity), index ? 3 : 1);
      }
      await page.locator("#cart-toggle").click();
      await openCheckout(page);
      await page.locator("#cart-order-accept").click();
      await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
      const card = page.locator(`.cart-${supplier}-receipt`);
      assert.equal(await card.count(), 1);
      assert.equal(await card.locator("h4").count(), 1);
      assert.equal(await card.locator("dt", { hasText: "Сумма заказа" }).count(), 1);
      assert.equal(await card.locator("dt", { hasText: "Сумма заказа" }).evaluate((node) => node.nextElementSibling.textContent), "300,00 ₽");
      assert.equal(await card.locator(".cart-supplier-receipt__item").count(), 2);
      assert.deepEqual(await card.locator("dt", { hasText: "Заказано" }).evaluateAll((nodes) => nodes.map((node) => node.nextElementSibling.textContent)), ["1 шт.", "2 шт."]);
      assert.match(await card.textContent(), /Второй тестовый товар/);
      assert.equal(await card.locator("img").count(), 0);
      assert.equal(await page.evaluate(() => window.cartXss), undefined);
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await card.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
      if (process.env.TEST_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.TEST_SCREENSHOT_DIR, `${supplier}-grouped-order.png`) });
    }, { allSuppliers: true, extraOffers: [extra], reducedMotion: "reduce", armtekReturnDays: 0,
      ...(supplier === "armtek" ? { armtekReceipt: { total: 300, price: 100, createdAt: "23.10.2026 17:03", status: "Создан" } }
        : { rosskoReceipt: { orderTotal: 300, price: 100, total: 100, createdAt: "23.10.2026 17:03", status: "Комплектуется" } }) });
  });
}

test("Armtek confirmation preserves distinct order numbers as separate cards", async () => {
  const extra = offer("armtek", 4, { supplier: "armtek", keyzak: "SECOND" }, {}, "Второй тестовый товар");
  await withCartPage(async (page) => {
    for (const index of [0, 1]) {
      await page.locator(`#results-body tr[data-result-index="${index ? 2 : 0}"] .cart-offer-button`).click();
      await page.waitForFunction((quantity) => document.querySelector("#cart-badge").textContent === String(quantity), index + 1);
    }
    await page.locator("#cart-toggle").click();
    await openCheckout(page);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(await page.locator(".cart-armtek-receipt").count(), 2);
    assert.deepEqual(await page.locator(".cart-armtek-receipt h4").allTextContents(), ["Armtek · заказ № TEST01", "Armtek · заказ № SECOND"]);
  }, { extraOffers: [extra], armtekReceipt: { total: 100 }, orderIdForLine: (line) => line.reference.keyzak });
});

for (const returnDays of [14, 0]) {
  test(`Armtek return terms (${returnDays} days) appear in confirmation and the matching history position`, async () => {
    const expected = returnDays === 0 ? "Возврат недоступен" : "Возврат: 14 дн.";
    await withCartPage(async (page) => {
      await page.locator("#results-body .cart-offer-button").first().click();
      await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
      await page.locator("#cart-toggle").click();
      await openCheckout(page);
      await page.locator("#cart-order-accept").click();
      await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
      assert.ok((await page.locator(".cart-armtek-receipt").innerText()).includes(expected));
      assert.match(await page.locator(".cart-armtek-receipt").innerText(), /Условия предложения при оформлении заказа/);
      await page.locator("#cart-order-cancel").click();
      await page.locator("#cart-close").click();
      await page.locator("#history-toggle").click();
      await page.locator("#history-tab-armtek").click();
      await page.locator(".order-return-terms").first().waitFor();
      const terms = page.locator(".order-return-terms");
      assert.ok((await terms.nth(0).innerText()).includes(expected));
      assert.equal(await terms.nth(0).getAttribute("title"), "Условия предложения при оформлении заказа");
      assert.equal(await terms.nth(1).innerText(), "Срок возврата не указан");
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.locator(".history-card").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    }, { fixedTime: "2026-10-16T12:00:00Z", armtekReturnDays: returnDays,
      armtekReceipt: { positionId: "10", returnDays, status: "Создан" },
      supplierOrderHistory: async () => ({ orders: [{ number: "fixture-armtek", date: "2026-10-16", items: ["10", "20"].map((positionId) => ({
        positionId, article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: 100, status: "В работе",
        fulfillment: "processing", expectedDate: null, guaranteedDate: null, warehouse: null,
      })) }], limited: false }) });
  });
}

test("Forum Auto weekend delivery is highlighted in offers, analogs, garage, cart and order confirmation", async () => {
  const forumReference = { supplier: "forum-auto", warehouse: "Тестовый склад", gid: "fixture-gid" };
  const analogOffers = [
    offer("forum-auto", 3, forumReference, { article: "AN-WEEKEND", deliveryDate: "2026-10-18", isAnalog: true }),
    offer("forum-auto", 3, forumReference, { article: "AN-WEEKDAY", deliveryDate: "2026-10-19", isAnalog: true }),
  ];
  await withCartPage(async (page, { orderCalls }) => {
    const forum = page.locator("#results-body .main-result-row").filter({ has: page.locator('[data-column="supplier"]', { hasText: "Forum" }) });
    const warning = forum.locator(".delivery-date--warning");
    assert.equal(await warning.textContent(), "Послезавтра");
    assert.equal(await warning.evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(255, 244, 204)");
    assert.equal(await page.locator("#results-body .delivery-date--warning").count(), 1);
    await openOfferAnalogs(page, forum);
    assert.equal(await page.locator("#analogs-source-delivery").evaluate((node) => node.classList.contains("delivery-date--warning")), true);
    assert.equal(await page.locator("#analogs-results-body tr").filter({ hasText: "AN-WEEKEND" }).locator(".delivery-date--warning").count(), 1);
    assert.equal(await page.locator("#analogs-results-body tr").filter({ hasText: "AN-WEEKDAY" }).locator(".delivery-date--warning").count(), 0);
    await page.locator("button[data-close-analogs-modal]").click();
    await forum.locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    assert.equal(await page.locator("#cart-items .delivery-date--warning").textContent(), "Послезавтра");
    await openCheckout(page);
    assert.equal(await page.locator("#cart-order-groups .delivery-date--warning").count(), 1);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(await page.locator(".cart-forum-receipt .delivery-date--warning").textContent(), "18.10.2026 09:00");
    assert.equal(await page.locator(".cart-forum-receipt__state").textContent(), "В пути");
    assert.equal(orderCalls.length, 1);
    await openGarageWithFirstOffer(page, { all: true });
    const garageForum = page.locator("#garage-items tr[data-garage-item-id]").filter({ has: page.locator('[data-garage-column="supplier"]', { hasText: "forum-auto" }) });
    assert.equal(await garageForum.locator(".delivery-date--warning").textContent(), "Послезавтра");
  }, { fixedTime: "2026-10-16T12:00:00Z", allSuppliers: true, analogOffers,
    deliveries: { armtek: { deliveryDate: "2026-10-18" }, partkom: { deliveryDate: "2026-10-19" },
      forum: { deliveryDate: "2026-10-18" }, rossko: { deliveryDate: "2026-10-18" } },
    forumAutoReceipt: { status: "На складе", deliveryAt: "2026-10-18 09:00:00" } });
});

test("warehouse states merge into one transit badge for every supplier and Forum Auto history warns only on active expected weekends", async () => {
  let showDateCases = false;
  const item = (fulfillment, expectedDate = "2026-10-18", status = "На складе филиала") => ({
    article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: 100, status, fulfillment,
    expectedDate, guaranteedDate: "2026-10-21", warehouse: null,
  });
  const history = (supplier) => ({ limited: false, orders: [{ number: `${supplier}-TRANSIT`, date: "2026-10-15",
    items: [item("ready"), item("in_transit", "2026-10-18", "В пути")] }] });
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 5);
    for (const card of await page.locator(".history-card").all()) {
      assert.equal(await card.getAttribute("data-fulfillment"), "in_transit");
      assert.equal(await card.locator(".history-card__states .history-status").count(), 1);
      assert.match(await card.locator(".history-card__states").innerText(), /В пути/);
      assert.doesNotMatch(await card.innerText(), /На складе|на складе/);
    }
    await page.locator("#history-tab-forum-auto").click();
    await page.waitForFunction(() => document.querySelector(".history-card h3")?.textContent === "Заказ № forum-auto-TRANSIT");
    assert.equal(await page.locator("#history-results .delivery-date--warning").count(), 2);
    showDateCases = true;
    await page.locator("#history-reload").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card tbody tr").length === 8);
    const rows = page.locator(".history-card tbody tr");
    for (let index = 0; index < 8; index++) {
      assert.equal(await rows.nth(index).locator(".delivery-date--warning").count(), index < 3 ? 1 : 0);
      assert.equal(await rows.nth(index).locator("time.delivery-date--warning").count(), 0);
    }
  }, { allSuppliers: true, partKomOrderHistory: async () => history("part-kom"),
    supplierOrderHistory: async (query) => {
      if (query.supplier !== "forum-auto" || !showDateCases) return history(query.supplier);
      return { limited: false, orders: [{ number: "FORUM-DATES", date: "2026-10-15", items: [
        ...["ready", "processing", "in_transit", "delivered", "cancelled", "returned"].map((state) => item(state)),
        { ...item("ready", "2026-10-19"), guaranteedDate: "2026-10-18" },
        { ...item("ready", null), guaranteedDate: "2026-10-18" },
      ] }] };
    } });
});

test("PartKOM weekend delivery stays unchanged and shows an amber warning throughout checkout and active history", async () => {
  await withCartPage(async (page) => {
    const partKomRow = page.locator("#results-body tr").nth(1);
    assert.match(await partKomRow.locator('[data-column="deliveryDate"]').innerText(), /Завтра/);
    const searchWarning = partKomRow.locator(".delivery-date--warning");
    assert.equal(await searchWarning.textContent(), "Завтра");
    assert.equal(await partKomRow.locator('[data-column="deliveryDate"] b').count(), 0);
    assert.doesNotMatch(await partKomRow.innerText(), /Выходной|уточните доставку/);
    assert.equal(await page.locator("#results-body tr").first().locator(".delivery-date--warning").count(), 0);
    assert.equal(await searchWarning.evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(255, 244, 204)");
    assert.equal(await searchWarning.evaluate((node) => getComputedStyle(node).borderRadius), "7px");
    await partKomRow.locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    assert.equal(await page.locator("#cart-items .delivery-date--warning").textContent(), "Завтра");
    await openCheckout(page);
    assert.equal(await page.locator("#cart-order-groups .delivery-date--warning").textContent(), "Завтра");
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.match(await page.locator(".cart-partkom-receipt").innerText(), /17.10.2026/);
    assert.equal(await page.locator(".cart-partkom-receipt .delivery-date--warning").textContent(), "17.10.2026");
    const guaranteedReceipt = page.locator(".cart-partkom-receipt dt", { hasText: "Гарантированный срок" });
    assert.equal(await guaranteedReceipt.evaluate((node) => node.nextElementSibling.textContent), "17.10.2026 05:00");
    assert.equal(await guaranteedReceipt.evaluate((node) => node.nextElementSibling.querySelector(".delivery-date--warning")), null);
    await page.locator("#cart-order-cancel").click();
    await page.locator("#cart-close").click();
    await page.locator("#history-toggle").click();
    await page.locator(".history-card").waitFor();
    assert.equal(await page.locator(".history-card .delivery-date--warning").textContent(), "17.10.2026");
    const guaranteedHistory = page.locator(".history-card tbody tr").first().locator("time");
    assert.equal(await guaranteedHistory.textContent(), "17.10.2026 05:00");
    assert.equal(await guaranteedHistory.evaluate((node) => node.classList.contains("delivery-date--warning")), false);
    assert.match(await page.locator(".history-card tbody tr").first().innerText(), /17.10.2026/);
    assert.equal(await page.locator(".history-card tbody tr").nth(1).locator(".delivery-date--warning").count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator(".history-card").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    assert.equal(await page.locator(".delivery-date--warning").last().evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  }, { fixedTime: "2026-10-16T12:00:00Z", timezoneId: "Asia/Dubai",
    deliveries: { armtek: { deliveryDate: "2026-10-17T09:00:00Z" }, partkom: { deliveryDate: "2026-10-16T22:00:00Z" } },
    partKomReceipt: { expectedDate: "2026-10-17", guaranteedDate: "2026-10-17 05:00:00", stateTxt: "В работе" },
    partKomOrderHistory: async () => ({ orders: [{ number: "WEEKEND-1", date: "2026-10-16", items: ["processing", "delivered"].map((fulfillment) => ({
      article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: 120, status: "Статус позиции", fulfillment,
      expectedDate: "2026-10-17", guaranteedDate: "2026-10-17 05:00:00", warehouse: null,
    })) }], limited: false }) });
});

async function assertDeliveryHighlightFits(date) {
  const bounds = await date.evaluate((node) => {
    const badge = node.getBoundingClientRect(); const cell = node.closest("td").getBoundingClientRect();
    const range = document.createRange(); range.selectNodeContents(node);
    return { textFits: [...range.getClientRects()].every((rect) => rect.left >= badge.left && rect.right <= badge.right
      && rect.top >= badge.top && rect.bottom <= badge.bottom),
    badgeFits: badge.left >= cell.left && badge.right <= cell.right, contentFits: node.scrollWidth <= node.clientWidth + 1 };
  });
  assert.deepEqual(bounds, { textFits: true, badgeFits: true, contentFits: true });
}

async function openOfferAnalogs(page, row) {
  await row.focus(); await row.press("Shift+F10"); await page.locator("#show-analogs-button").click();
  await page.locator("#analogs-results-body tr").nth(1).waitFor();
}

async function narrowDeliveryColumn(page, selector) {
  const name = selector === "#results-table" ? "main" : "analogs";
  await page.locator(`${selector} thead th`).first().click({ button: "right" });
  await page.locator(`#table-column-menu-${name}`).getByRole("menuitem", { name: "Настройки", exact: true }).click();
  const dialog = page.locator(`#table-column-settings-${name}`);
  await dialog.locator('[data-width-column="deliveryDate"]').fill("80");
  await dialog.getByRole("button", { name: "Применить", exact: true }).click();
}

test("PartKOM Friday to Sunday range stays inside its highlight in search and analogs at narrow widths", async () => {
  await withCartPage(async (page) => {
    const row = page.locator("#results-body tr").nth(1);
    const date = row.locator(".delivery-date--warning");
    assert.equal(await date.textContent(), "16.10.2026 - 18.10.2026");
    await narrowDeliveryColumn(page, "#results-table");
    await assertDeliveryHighlightFits(date);
    assert.doesNotMatch(await row.innerText(), /Выходной|уточните доставку/);
    assert.equal(await row.locator('[data-column="deliveryDate"] b').count(), 0);
    await openOfferAnalogs(page, row);
    const analogDate = page.locator("#analogs-results-body .delivery-date--warning");
    assert.equal(await analogDate.textContent(), "16.10.2026 - 18.10.2026");
    await narrowDeliveryColumn(page, "#analogs-results");
    for (const width of [1366, 768, 390]) {
      await page.setViewportSize({ width, height: 850 }); await assertDeliveryHighlightFits(analogDate);
      if (process.env.TEST_CAPTURE_DIR) await page.locator("#analogs-modal").screenshot({ path: join(process.env.TEST_CAPTURE_DIR, `partkom-range-analogs-${width}.png`) });
    }
    await page.locator("button[data-close-analogs-modal]").click(); await assertDeliveryHighlightFits(date);
  }, { fixedTime: "2026-10-16T12:00:00Z", deliveries: { partkom: {
    deliveryDate: "2026-10-16T09:00:00Z", deliveryDateTo: "2026-10-18T09:00:00Z",
  } } });
});

test("PartKOM weekday day-after-tomorrow highlights in search, analogs, cart and checkout", async () => {
  await withCartPage(async (page) => {
    const row = page.locator("#results-body tr").nth(1);
    const date = row.locator(".delivery-date--warning"); assert.equal(await date.textContent(), "Послезавтра");
    await assertDeliveryHighlightFits(date);
    assert.equal(await page.locator("#results-body tr").first().locator(".delivery-date--warning").count(), 0);
    await openOfferAnalogs(page, row);
    assert.equal(await page.locator("#analogs-source-delivery.delivery-date--warning").textContent(), "Послезавтра");
    const analogDate = page.locator("#analogs-results-body .delivery-date--warning");
    assert.equal(await analogDate.textContent(), "Послезавтра"); await assertDeliveryHighlightFits(analogDate);
    await page.locator("button[data-close-analogs-modal]").click();
    await row.locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1"); await page.locator("#cart-toggle").click();
    assert.equal(await page.locator("#cart-items .delivery-date--warning").textContent(), "Послезавтра");
    await openCheckout(page); assert.equal(await page.locator("#cart-order-groups .delivery-date--warning").textContent(), "Послезавтра");
  }, { fixedTime: "2026-10-12T12:00:00Z", deliveries: {
    armtek: { deliveryDate: "2026-10-14T09:00:00Z" }, partkom: { deliveryDate: "2026-10-14T09:00:00Z" },
  } });
});

test("near-term tabs sort tomorrow before the following day and restore each table's previous sorting", async () => {
  const date = (day) => `2026-10-${day}T09:00:00Z`;
  const extra = (brand, price, from, to = null) => ({ supplier: "armtek", brand, article: "A1", title: brand, quantity: 2,
    price, warehouse: "Склад", deliveryDate: from, deliveryDateTo: to, deliveryDateApproximate: false, link: supplierOrigins.armtek });
  await withCartPage(async (page) => {
    const exercise = async (scope, rowSelector, sortAttribute, columnAttribute) => {
      const rows = page.locator(rowSelector);
      const soon = page.locator(`#${scope}-delivery-tabs [data-delivery-window="soon"]`);
      const all = page.locator(`#${scope}-delivery-tabs [data-delivery-window="all"]`);
      const brand = page.locator(`[${sortAttribute}="brand"]`);
      const price = page.locator(`[${sortAttribute}="markupPrice"]`);
      const delivery = page.locator(`[${sortAttribute}="deliveryDate"]`);
      const assertChronological = async () => {
        assert.equal(await delivery.locator("..").getAttribute("aria-sort"), "ascending");
        const dates = await rows.locator(`[${columnAttribute}="deliveryDate"] .delivery-date`).allTextContents();
        assert.deepEqual(dates.map((value) => /^(Завтра|13\.10\.2026)/.test(value) ? 1 : 2), [1, 1, 1, 2, 2]);
      };
      await brand.click(); await brand.click(); const previous = await rows.allTextContents();
      assert.equal(await brand.locator("..").getAttribute("aria-sort"), "descending");
      await soon.click(); await assertChronological();
      await soon.click(); await assertChronological();
      await price.click(); await all.click();
      assert.equal(await brand.locator("..").getAttribute("aria-sort"), "descending");
      assert.deepEqual(await rows.allTextContents(), previous);
      await delivery.click(); await delivery.click(); const previousDates = await rows.allTextContents();
      await soon.click(); await assertChronological(); await all.click();
      assert.equal(await delivery.locator("..").getAttribute("aria-sort"), "descending");
      assert.deepEqual(await rows.allTextContents(), previousDates);
    };
    await exercise("results", "#results-body .main-result-row", "data-sort-key", "data-column");
    await openOfferAnalogs(page, page.locator("#results-body .main-result-row").first());
    await page.waitForFunction(() => document.querySelectorAll("#analogs-results-body tr").length === 6);
    await exercise("analogs", "#analogs-results-body tr", "data-analog-sort-key", "data-analog-column");
    await page.locator("button[data-close-analogs-modal]").click();
    assert.equal(await page.locator('[data-sort-key="deliveryDate"]').locator("..").getAttribute("aria-sort"), "descending");
  }, { fixedTime: "2026-10-12T12:00:00Z", deliveries: {
    armtek: { deliveryDate: date(14) }, partkom: { deliveryDate: date(13) },
  }, extraOffers: [extra("RANGE", 5, date(13), date(14)), extra("TOMORROW", 300, date(13)),
    extra("CHEAP_LATER", 1, date(14)), extra("FUTURE", 2000, date(16))] });
});

test("analog cart controls use shared quantities, merge additions and order the actual analogs for all suppliers", async () => {
  const analogs = [
    offer("armtek", 4, { supplier: "armtek", keyzak: "ANALOG01" }, { article: "AN-ARM" }),
    offer("part-kom", 3, { supplier: "part-kom", makerId: "303", providerId: "404" }, { article: "AN-PK" }),
    offer("forum-auto", 3, { supplier: "forum-auto", warehouse: "Тестовый склад", gid: "analog-gid" }, { article: "AN-FA" }),
    offer("rossko", 3, { supplier: "rossko", partGuid: "analog-guid", stockId: "analog-stock" }, { article: "AN-RO" }),
  ];
  await withCartPage(async (page, { orderCalls }) => {
    await openOfferAnalogs(page, page.locator("#results-body tr").first());
    await page.waitForFunction(() => document.querySelectorAll("#analogs-results-body .cart-offer-button").length === 4);
    const armtek = page.locator("#analogs-results-body tr").filter({ hasText: "AN-ARM" });
    const { cartBounds, garageBounds } = await armtek.evaluate((row) => ({
      cartBounds: row.querySelector(".cart-offer-button").getBoundingClientRect().toJSON(),
      garageBounds: row.querySelector(".garage-offer-button").getBoundingClientRect().toJSON(),
    }));
    assert.ok(Math.abs(cartBounds.x - garageBounds.x) <= 1); assert.ok(garageBounds.y >= cartBounds.y + cartBounds.height + 2);
    assert.equal(await armtek.locator(".garage-offer-button").getAttribute("aria-disabled"), "false");
    assert.equal(await armtek.locator(".garage-offer-button").getAttribute("data-garage-offer-id"), await armtek.locator(".cart-offer-button").getAttribute("data-cart-offer-id"));
    if (process.env.TEST_CAPTURE_DIR) await armtek.locator(".cart-offer-controls").screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "analog-cart-controls-desktop.png") });
    await resizeAndRender(page, { width: 390, height: 850 });
    await page.waitForFunction(() => document.querySelector("#analogs-mobile-sort").value === "markupPrice:ascending");
    await armtek.locator(".cart-offer-controls").scrollIntoViewIfNeeded();
    assert.equal(await armtek.locator(".cart-offer-controls").evaluate((node) => node.scrollWidth <= node.clientWidth + 1), true);
    if (process.env.TEST_CAPTURE_DIR) await armtek.locator(".cart-offer-controls").screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "analog-cart-controls-mobile.png") });
    await resizeAndRender(page, { width: 1366, height: 850 });
    await armtek.locator(".cart-quantity").fill("99"); assert.equal(await armtek.locator(".cart-quantity").inputValue(), "4");
    await armtek.locator(".cart-quantity").fill("2"); await armtek.locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    await armtek.locator(".cart-quantity").fill("1"); await armtek.locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "3");
    let total = 3;
    for (const [article, quantity] of [["AN-PK", 2], ["AN-FA", 1], ["AN-RO", 1]]) {
      const row = page.locator("#analogs-results-body tr").filter({ hasText: article });
      await row.locator(".cart-quantity").fill(String(quantity)); await row.locator(".cart-offer-button").click(); total += quantity;
      await page.waitForFunction((value) => document.querySelector("#cart-badge").textContent === String(value), total);
    }
    await page.locator("button[data-close-analogs-modal]").click();
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "8");
    await page.locator("#cart-toggle").click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 5);
    assert.equal(await page.locator("#cart-items tr").filter({ hasText: "AN-ARM" }).locator(".cart-quantity").inputValue(), "3");
    await openCheckout(page); await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    const lines = orderCalls.flat(); assert.equal(lines.length, 5);
    assert.equal(lines.find((line) => line.result.article === "AN-ARM").reference.keyzak, "ANALOG01");
    assert.equal(lines.find((line) => line.result.article === "AN-PK").reference.providerId, "404");
    assert.equal(lines.find((line) => line.result.article === "AN-FA").reference.gid, "analog-gid");
    assert.equal(lines.find((line) => line.result.article === "AN-RO").reference.stockId, "analog-stock");
  }, { allSuppliers: true, analogOffers: analogs });
});

test("analog cart controls reject zero or unknown stock just like the main table", async () => {
  await withCartPage(async (page) => {
    await openOfferAnalogs(page, page.locator("#results-body tr").first());
    const rows = page.locator("#analogs-results-body tr");
    for (let index = 0; index < 2; index++) {
      assert.equal(await rows.nth(index).locator(".cart-quantity").isDisabled(), true);
      assert.equal(await rows.nth(index).locator(".cart-offer-button").isDisabled(), true);
    }
    assert.equal(await page.locator("#cart-toggle").isVisible(), false);
  }, { analogOffers: [offer("armtek", 0, { supplier: "armtek", keyzak: "EMPTY" }),
    offer("part-kom", null, { supplier: "part-kom", makerId: "303", providerId: "404" })] });
});

test("near-term tabs filter both tables and dynamically recalculate sidebar facets, averages and counts", async () => {
  const date = (day) => `2026-10-${day}T09:00:00Z`;
  const extra = (brand, price, from, to = null) => ({ supplier: "armtek", brand, article: "A1", title: `Деталь ${brand}`,
    price, quantity: 3, warehouse: brand === "RANGE" ? "Ближний склад" : "Поздний склад",
    deliveryDate: from, deliveryDateTo: to, deliveryDateApproximate: false, link: supplierOrigins.armtek });
  await withCartPage(async (page, { searchCalls }) => {
    const mainTab = page.locator('#results-delivery-tabs [data-delivery-window="soon"]');
    const brand = page.locator('[data-filter-values="brand"]'); const supplier = page.locator('[data-filter-values="supplier"]');
    const warehouse = page.locator('[data-filter-values="warehouse"]');
    assert.match(await brand.innerText(), /Later/); assert.match(await supplier.innerText(), /PartKOM/);
    await page.locator('#results-delivery-tabs [data-delivery-window="all"]').press("ArrowRight");
    assert.equal(await mainTab.getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#results-body .main-result-row").count(), 4);
    assert.equal(await page.locator("#result-count").textContent(), "4");
    assert.deepEqual(await brand.locator("button").allTextContents(), ["Range", "Test"]);
    assert.doesNotMatch(await supplier.innerText(), /Rossko/);
    assert.doesNotMatch(await warehouse.textContent(), /Поздний/);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "near-term-search-desktop.png") });
    assert.match(await page.locator('[data-filter-values="markupPrice"] .filters-sidebar__averages').textContent(), /122,50/);
    await brand.getByRole("button", { name: "Range", exact: true }).click();
    assert.equal(await page.locator("#results-body .main-result-row").count(), 1);
    assert.match(await supplier.innerText(), /^Armtek$/); assert.deepEqual(await warehouse.locator("button").allTextContents(), ["Ближний склад"]);
    await page.locator("#filters-reset").click(); assert.equal(await page.locator("#results-body .main-result-row").count(), 4);
    await page.locator('[data-filter-section="markupPrice"] summary').click();
    await page.locator('[data-filter-column="markupPrice"][data-filter-range="from"]').fill("200");
    await page.locator('[data-filter-column="markupPrice"][data-filter-range="from"]').press("Tab");
    assert.equal(await page.locator("#results-body .main-result-row").count(), 1);
    assert.deepEqual(await brand.locator("button").allTextContents(), ["Range"]);
    await page.locator("#filters-reset").click();
    await page.locator('[data-filter-section="deliveryDate"] summary').click();
    await page.locator('[data-filter-column="deliveryDate"][data-filter-range="from"]').fill("2026-10-14");
    await page.locator('[data-filter-column="deliveryDate"][data-filter-range="from"]').press("Tab");
    assert.equal(await page.locator("#results-body .main-result-row").count(), 1);
    assert.match(await supplier.textContent(), /Forum/);
    await page.locator("#filters-reset").click();
    await page.locator("#table-search").fill("Later");
    assert.equal(await page.locator("#results-body .main-result-row").count(), 0);
    assert.equal(await brand.locator("button").count(), 0);
    await page.locator('#results-delivery-tabs [data-delivery-window="all"]').click();
    assert.equal(await page.locator("#results-body .main-result-row").count(), 1);
    await page.locator("#table-search").fill(""); assert.equal(await page.locator("#results-body .main-result-row").count(), 9);
    await openOfferAnalogs(page, page.locator("#results-body .main-result-row").first());
    await page.waitForFunction(() => document.querySelectorAll("#analogs-results-body tr").length === 9);
    const analogTab = page.locator('#analogs-delivery-tabs [data-delivery-window="soon"]');
    const analogBrand = page.locator('[data-analog-filter-values="brand"]');
    await analogTab.click(); assert.equal(await page.locator("#analogs-results-body tr").count(), 4);
    assert.equal(await page.locator("#analogs-count").textContent(), "4");
    assert.deepEqual(await analogBrand.locator("button").allTextContents(), ["Range", "Test"]);
    assert.doesNotMatch(await page.locator('[data-analog-filter-values="supplier"]').innerText(), /Rossko/);
    assert.doesNotMatch(await page.locator('[data-analog-filter-values="warehouse"]').textContent(), /Поздний/);
    assert.match(await page.locator('[data-analog-filter-values="markupPrice"] .filters-sidebar__averages').textContent(), /122,50/);
    if (process.env.TEST_CAPTURE_DIR) await page.locator("#analogs-modal").screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "near-term-analogs-desktop.png") });
    await page.setViewportSize({ width: 390, height: 850 });
    assert.equal(await page.locator("#analogs-delivery-tabs").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    if (process.env.TEST_CAPTURE_DIR) await page.locator("#analogs-modal").screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "near-term-analogs-mobile.png") });
    await page.setViewportSize({ width: 1366, height: 850 });
    await analogBrand.getByRole("button", { name: "Test", exact: true }).click();
    assert.equal(await page.locator("#analogs-results-body tr").count(), 3);
    await page.locator("#analogs-filters-reset").click(); assert.equal(await page.locator("#analogs-results-body tr").count(), 4);
    await page.locator('[data-analog-filter-section="markupPrice"] summary').click();
    await page.locator('[data-analog-filter-column="markupPrice"][data-analog-filter-range="from"]').fill("200");
    await page.locator('[data-analog-filter-column="markupPrice"][data-analog-filter-range="from"]').press("Tab");
    assert.equal(await page.locator("#analogs-results-body tr").count(), 1);
    assert.deepEqual(await analogBrand.locator("button").allTextContents(), ["Range"]);
    await page.locator("#analogs-filters-reset").click();
    await page.locator('[data-analog-filter-section="deliveryDate"] summary').click();
    await page.locator('[data-analog-filter-column="deliveryDate"][data-analog-filter-range="from"]').fill("2026-10-14");
    await page.locator('[data-analog-filter-column="deliveryDate"][data-analog-filter-range="from"]').press("Tab");
    assert.equal(await page.locator("#analogs-results-body tr").count(), 1);
    assert.match(await page.locator('[data-analog-filter-values="supplier"]').textContent(), /Forum/);
    await page.locator("#analogs-filters-reset").click();
    await page.locator("#analogs-table-search").fill("Later"); assert.equal(await page.locator("#analogs-results-body tr").count(), 0);
    await page.locator('#analogs-delivery-tabs [data-delivery-window="all"]').click();
    assert.equal(await page.locator("#analogs-results-body tr").count(), 1);
    await page.locator("#analogs-table-search").fill("");
    assert.equal(await page.locator("#analogs-results-body tr").count(), 9);
    assert.equal(searchCalls.length, 2);
  }, { fixedTime: "2026-10-12T12:00:00Z", allSuppliers: true, deliveries: {
    armtek: { deliveryDate: date(13) }, partkom: { deliveryDate: date(13) },
    forum: { deliveryDate: date(14), deliveryDateApproximate: false }, rossko: { deliveryDate: date(12) },
  }, extraOffers: [extra("LATER", 900, date(15)), extra("BROAD", 800, date(13), date(15)), extra("UNKNOWN", 700, null),
    extra("RANGE", 150, date(13), date(14)), extra("TODAY", 750, date(12))] });
});

test("near-term tabs exclude approximate dates and their facets in both tables while all offers retain them", async () => {
  const date = (day) => `2026-10-${day}T09:00:00Z`;
  const approximate = (from, to, index) => offer("armtek", 3, { supplier: "armtek", keyzak: `APPROX-${index}` }, {
    brand: "APPROX", warehouse: "Неточный склад", price: 1, deliveryDate: from, deliveryDateTo: to, deliveryDateApproximate: true,
  }, "Тестовая деталь с приблизительным сроком");
  await withCartPage(async (page, { searchCalls }) => {
    assert.match(await page.locator("#results-body").innerText(), /~Завтра/);
    assert.match(await page.locator("#results-body").innerText(), /~Послезавтра/);
    await page.locator('#results-delivery-tabs [data-delivery-window="soon"]').click();
    assert.equal(await page.locator("#results-body .main-result-row").count(), 2);
    assert.equal(await page.locator("#result-count").textContent(), "2");
    assert.doesNotMatch(await page.locator("#results-body").innerText(), /~/);
    assert.deepEqual(await page.locator('[data-filter-values="brand"] button').allTextContents(), ["Test"]);
    assert.doesNotMatch(await page.locator('[data-filter-values="supplier"]').innerText(), /Forum|Rossko/);
    assert.doesNotMatch(await page.locator('[data-filter-values="warehouse"]').textContent(), /Неточный/);
    assert.match(await page.locator('[data-filter-values="markupPrice"] .filters-sidebar__averages').textContent(), /110,00/);
    await page.locator('#results-delivery-tabs [data-delivery-window="all"]').click();
    assert.equal(await page.locator("#results-body .main-result-row").count(), 7);
    assert.match(await page.locator("#results-body").innerText(), /~/);
    await openOfferAnalogs(page, page.locator("#results-body .main-result-row").first());
    await page.waitForFunction(() => document.querySelectorAll("#analogs-results-body tr").length === 7);
    await page.locator('#analogs-delivery-tabs [data-delivery-window="soon"]').click();
    assert.equal(await page.locator("#analogs-results-body tr").count(), 2);
    assert.equal(await page.locator("#analogs-count").textContent(), "2");
    assert.doesNotMatch(await page.locator("#analogs-results-body").innerText(), /~/);
    assert.deepEqual(await page.locator('[data-analog-filter-values="brand"] button').allTextContents(), ["Test"]);
    assert.doesNotMatch(await page.locator('[data-analog-filter-values="supplier"]').innerText(), /Forum|Rossko/);
    assert.doesNotMatch(await page.locator('[data-analog-filter-values="warehouse"]').textContent(), /Неточный/);
    assert.match(await page.locator('[data-analog-filter-values="markupPrice"] .filters-sidebar__averages').textContent(), /110,00/);
    await page.locator('#analogs-delivery-tabs [data-delivery-window="all"]').click();
    assert.equal(await page.locator("#analogs-results-body tr").count(), 7);
    assert.match(await page.locator("#analogs-results-body").innerText(), /~/);
    assert.equal(searchCalls.length, 2, "filtering must not query suppliers again");
  }, { fixedTime: "2026-10-12T12:00:00Z", allSuppliers: true, deliveries: {
    armtek: { deliveryDate: date(13) }, partkom: { deliveryDate: date(13) },
    forum: { deliveryDate: date(13), deliveryDateApproximate: true }, rossko: { deliveryDate: date(14), deliveryDateApproximate: true },
  }, extraOffers: [approximate(date(13), null, 1), approximate(date(14), null, 2), approximate(date(13), date(14), 3)] });
});

test("analogs show their confirmed warehouse matches and keep supplier delivery data", async () => {
  await withCartPage(async (page, { searchCalls }) => {
    const checked = [];
    await page.route("**/api/search/local-stock", (route) => {
      const { items } = route.request().postDataJSON();
      checked.push(...items.filter((item) => item.article !== "A1"));
      return route.fulfill({ json: { available: items.some((item) => item.brand.toUpperCase() === "STOCKED")
        ? [{ article: "a2", brand: "S.TOCKED", kind: "replacement" }] : [] } });
    });
    await openOfferAnalogs(page, page.locator("#results-body .main-result-row").first());
    const stockTab = page.locator('#analogs-delivery-tabs [data-delivery-window="stock"]');
    await stockTab.waitFor({ state: "visible" });
    assert.equal(await stockTab.innerText(), "На складе");
    const replacement = page.locator('#analogs-results-body [data-local-stock="replacement"]');
    assert.equal(await replacement.count(), 2);
    assert.equal(await replacement.first().locator(".local-stock-badge").innerText(), "Есть замена на складе");
    assert.deepEqual(await replacement.locator('[data-analog-column="quantity"]').allInnerTexts(), ["3", "5"]);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#analogs-results-body [data-local-stock="replacement"] [data-analog-column="article"]')).backgroundColor === "rgb(255, 244, 213)");
    await stockTab.click();
    assert.equal(await page.locator("#analogs-results-body .analogs-result-row").count(), 2);
    assert.equal(await page.locator("#analogs-count").textContent(), "2");
    assert.equal(searchCalls.length, 2, "stock filtering does not restart either supplier search");
    assert.equal(checked.length, 2);
  }, { analogOffers: [
    offer("armtek", 3, { supplier: "armtek", keyzak: "STOCKED" }, { article: "'A-2", brand: "STOCKED" }),
    offer("armtek", 5, { supplier: "armtek", keyzak: "STOCKED-VARIANT" }, { article: "a2", brand: "stocked" }),
    offer("armtek", 8, { supplier: "armtek", keyzak: "OTHER" }, { article: "A2", brand: "OTHER" }),
  ] });
});

test("no near-term deliveries hides the filter and leaves all offers visible after refresh", async () => {
  await withCartPage(async (page, { searchCalls }) => {
    await page.locator('#results-delivery-tabs [data-delivery-window="soon"]').waitFor({ state: "hidden" });
    assert.equal(await page.locator("#results-body .main-result-row").count(), 2);
    await page.locator("#submit-button").click();
    await page.waitForFunction(() => document.querySelector("#results-panel").getAttribute("aria-busy") === "false");
    assert.equal(searchCalls.length, 2);
    assert.equal(await page.locator("#article-analogs-modal").isVisible(), false);
    assert.equal(await page.locator('#results-delivery-tabs [data-delivery-window="soon"]').isVisible(), false);
    assert.equal(await page.locator("#results-body .main-result-row").count(), 2);
  }, { fixedTime: "2026-10-12T12:00:00Z", deliveries: {
    armtek: { deliveryDate: "2026-10-16T09:00:00Z" }, partkom: { deliveryDate: "2026-10-14T09:00:00Z" },
  } });
});

test("near-term tabs include PartKOM only for tomorrow on a weekday in both tables", async () => {
  for (const [today, delivery, included] of [[12, 13, true], [12, 14, false], [16, 17, false], [17, 18, false], [18, 19, true]]) {
    await withCartPage(async (page) => {
      const mainSoon = page.locator('#results-delivery-tabs [data-delivery-window="soon"]');
      assert.equal(await mainSoon.isVisible(), included);
      if (included) {
        await mainSoon.click();
        assert.equal(await page.locator("#results-body .main-result-row").count(), 1);
        assert.match(await page.locator('[data-filter-values="supplier"]').textContent(), /PartKOM/);
      }
      await page.locator('#results-delivery-tabs [data-delivery-window="all"]').click();
      await openOfferAnalogs(page, page.locator("#results-body .main-result-row").nth(1));
      await page.waitForFunction(() => document.querySelectorAll("#analogs-results-body tr").length === 2);
      const analogSoon = page.locator('#analogs-delivery-tabs [data-delivery-window="soon"]');
      assert.equal(await analogSoon.isVisible(), included);
      if (included) {
        await analogSoon.click();
        assert.equal(await page.locator("#analogs-results-body tr").count(), 1);
        assert.match(await page.locator('[data-analog-filter-values="supplier"]').textContent(), /PartKOM/);
      }
    }, { fixedTime: `2026-10-${today}T12:00:00Z`, deliveries: { partkom: { deliveryDate: `2026-10-${delivery}T09:00:00Z` } } });
  }
});

test("PartKOM offer ranges keep weekday rules but an ordered expected weekend is independent of its guarantee", async () => {
  await withCartPage(async (page) => {
    const row = page.locator("#results-body tr").nth(1);
    assert.equal(await row.locator(".delivery-date").textContent(), "17.10.2026 - 20.10.2026");
    assert.equal(await row.locator(".delivery-date--warning").count(), 0);
    await row.locator(".cart-offer-button").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    assert.equal(await page.locator("#cart-items .delivery-date--warning").count(), 0);
    await openCheckout(page);
    assert.equal(await page.locator("#cart-order-groups .delivery-date--warning").count(), 0);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(await page.locator(".cart-partkom-receipt .delivery-date--warning").textContent(), "17.10.2026");
    await page.locator("#cart-order-cancel").click();
    await page.locator("#cart-close").click();
    await page.locator("#history-toggle").click();
    await page.locator(".history-card").waitFor();
    assert.equal(await page.locator(".history-card .delivery-date--warning").textContent(), "17.10.2026");
  }, { fixedTime: "2026-10-16T12:00:00Z", deliveries: { partkom: {
    deliveryDate: "2026-10-17T09:00:00Z", deliveryDateTo: "2026-10-20T09:00:00Z",
  } }, partKomReceipt: { expectedDate: "2026-10-17", guaranteedDate: "2026-10-20" },
    partKomOrderHistory: async () => ({ orders: [{ number: "WORKDAYS-1", date: "2026-10-16", items: [{
      article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: 120, status: "В работе", fulfillment: "processing",
      expectedDate: "2026-10-17", guaranteedDate: "2026-10-20", warehouse: null,
    }] }], limited: false }) });
});

test("PartKOM ready Sunday is highlighted despite a weekday guarantee, but missing dates and terminal rows are not", async () => {
  const states = ["ready", "processing", "in_transit", "delivered", "cancelled", "returned"];
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator(".history-card").waitFor();
    const rows = page.locator(".history-card tbody tr");
    assert.equal(await rows.count(), 8);
    for (let index = 0; index < states.length; index++) {
      const row = rows.nth(index);
      const expected = row.locator(".delivery-date--warning");
      assert.equal(await expected.count(), index < 3 ? 1 : 0, states[index]);
      if (index < 3) {
        assert.equal(await expected.textContent(), "18.10.2026 02:41");
        assert.equal(await expected.evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(255, 244, 204)");
      }
      assert.equal(await row.locator("time").textContent(), "21.10.2026 07:01");
      assert.equal(await row.locator("time.delivery-date--warning").count(), 0);
    }
    assert.match(await rows.first().innerText(), /В пути/);
    assert.doesNotMatch(await rows.first().innerText(), /На складе/);
    assert.equal(await rows.nth(6).locator(".delivery-date--warning").count(), 0, "a weekend guarantee must not highlight a weekday expectation");
    assert.equal(await rows.nth(7).locator(".delivery-date--warning").count(), 0, "an absent expectation must not borrow its guarantee");
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "partkom-sunday-ready.png") });
  }, { partKomOrderHistory: async () => ({ limited: false, orders: [{ number: "SUNDAY-READY", date: "2026-10-15", items: [
    ...states.map((fulfillment) => ({ article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: 120,
      status: fulfillment === "ready" ? "На складе 1 из 1 шт." : null, fulfillment,
      expectedDate: "2026-10-18 02:41:00", guaranteedDate: "2026-10-21 07:01:00", warehouse: null })),
    ...["2026-10-19 02:41:00", null].map((expectedDate) => ({ article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: 120,
      status: null, fulfillment: "ready", expectedDate, guaranteedDate: "2026-10-18 07:01:00", warehouse: null })),
  ] }] }) });
});

test("a verified absent Forum Auto order can be unlocked without sending another order", async () => {
  await withCartPage(async (page, { orderCalls }) => {
    await page.locator("#results-body .cart-offer-button").nth(2).click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await openCheckout(page);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-status").classList.contains("is-error"));
    assert.equal(orderCalls.length, 1);
    await page.locator("#cart-order-cancel").click();
    await page.locator("#cart-tab-forum-auto").click();
    assert.equal(await page.locator("#cart-status").textContent(), "");
    assert.equal(await page.locator("#cart-items .cart-item-select").isDisabled(), true);
    await page.locator(".cart-resolve-button").click();
    assert.equal(await page.locator("#cart-resolve-accept").isDisabled(), true);
    await page.locator('[name="cart-resolution"][value="missing"]').check();
    await page.locator("#cart-resolve-checked").check();
    await page.locator("#cart-resolve-accept").click();
    await page.waitForFunction(() => !document.querySelector("#cart-resolve-confirm").open);
    assert.equal(await page.locator("#cart-items .cart-item-select").isEnabled(), true);
    assert.equal(await page.locator(".cart-resolve-button").count(), 0);
    assert.equal(orderCalls.length, 1);
  }, { allSuppliers: true, reducedMotion: "reduce", testGate: async () => { throw new Error("Connection lost"); } });
});

for (const placed of [true, false]) {
  test(`uncertain PartKOM order can be reconciled as ${placed ? "placed" : "missing"} without another submission`, async () => {
    await withCartPage(async (page, { orderCalls, origin }) => {
      await page.locator("#results-body .cart-offer-button").nth(1).click();
      await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
      await page.locator("#cart-toggle").click();
      await openCheckout(page);
      await page.locator("#cart-order-accept").click();
      await page.waitForFunction(() => document.querySelector("#cart-order-status").classList.contains("is-error"));
      await page.locator("#cart-order-cancel").click();
      await page.locator("#cart-close").click();
      await page.reload();
      await page.locator("#cart-toggle").click();
      await page.locator(".cart-resolve-button").click();
      assert.match(await page.locator("#cart-resolve-title").textContent(), /PartKOM/);
      assert.equal(await page.locator("#cart-resolve-accept").isDisabled(), true);
      await page.locator("#cart-resolve-checked").check();
      assert.equal(await page.locator("#cart-resolve-accept").isDisabled(), true, "the reconciliation outcome must be chosen explicitly");
      await page.locator(`[name="cart-resolution"][value="${placed ? "placed" : "missing"}"]`).check();
      assert.equal(await page.locator("#cart-resolve-checked").isChecked(), false, "changing the outcome requires a fresh acknowledgement");
      await page.locator("#cart-resolve-checked").check();
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.locator("#cart-resolve-confirm").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
      await page.locator("#cart-resolve-accept").click();
      await page.waitForFunction(() => !document.querySelector("#cart-resolve-confirm").open);
      assert.equal(await page.locator(".cart-resolve-button").count(), 0);
      const cart = await (await page.request.get(`${origin}/api/cart`)).json();
      assert.equal(cart.count, placed ? 0 : 1);
      assert.deepEqual(cart.pendingIds, []);
      assert.equal(orderCalls.length, 1);
      if (!placed) {
        assert.equal(await page.locator("#cart-items .cart-quantity").isEnabled(), true);
        await page.locator("#cart-items .cart-remove").click();
        await page.waitForFunction(() => document.querySelectorAll("#cart-items [data-cart-item-id]").length === 0);
      }
    }, { reducedMotion: "reduce", testGate: async () => { throw new Error("Connection lost after sending"); } });
  });
}

test("a definite Forum Auto refusal keeps the item selectable and names the failure", async () => {
  await withCartPage(async (page, { orderCalls }) => {
    await page.locator("#results-body .cart-offer-button").nth(2).click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await openCheckout(page);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-status").classList.contains("is-error"));
    assert.equal(await page.locator("#cart-order-title").textContent(), "Заказ не оформлен");
    assert.equal(await page.locator("#cart-order-confirm").evaluate((node) => node.classList.contains("is-success")), false);
    assert.match(await page.locator("#cart-order-receipt").textContent(), /превышен доступный лимит/);
    assert.equal(await page.locator("#cart-order-receipt").evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(255, 240, 238)");
    await page.locator("#cart-order-cancel").click();
    assert.equal(await page.locator("#cart-items .cart-item-select").isEnabled(), true);
    assert.equal(orderCalls.length, 1);
  }, { allSuppliers: true, reducedMotion: "reduce", forumAutoRefusal: "Forum Auto отклонил заказ: превышен доступный лимит." });
});

test("mobile cart and checkout show complete item cards with working selection, quantity and removal", async () => {
  const title = "Комплект сцепления с выжимным подшипником ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  await withCartPage(async (page, { orderCalls }) => {
    for (let index = 0; index < 4; index++) {
      await page.locator("#results-body .cart-offer-button").nth(index).click();
      await page.waitForFunction((count) => document.querySelector("#cart-badge").textContent === String(count), index + 1);
    }
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay").hidden && document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 4);
    for (const viewport of [{ width: 320, height: 740 }, { width: 390, height: 844 }, { width: 768, height: 600 }]) {
      await page.setViewportSize(viewport);
      await assertMobileDialogFits(page, "#cart-modal");
      assert.equal(await page.locator("#cart-items .cart-item-name").first().innerText(), title);
      assert.equal(await page.locator("#cart-modal th").filter({ hasText: "Наименование" }).isVisible(), false);
      await page.locator("#cart-checkout").scrollIntoViewIfNeeded();
      const button = await page.locator("#cart-checkout").boundingBox();
      assert.ok(button.y >= 0 && button.y + button.height <= viewport.height);
      assert.equal(await page.locator("#cart-modal .cart-content").evaluate((node) => node.scrollTop), 0);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#cart-select-all").check();
    assert.equal(await page.locator("#cart-items .cart-item-select:checked").count(), 4);
    await page.locator("#cart-select-all").uncheck();
    assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
    await page.locator("#cart-select-all").check();
    const first = page.locator("#cart-items tr[data-cart-item-id]").first();
    await first.locator(".cart-quantity").fill("3");
    await first.locator(".cart-quantity").press("Tab");
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "6");
    assert.equal(await first.locator(".cart-item-sum .cart-price").textContent(), "405,00");
    if (process.env.TEST_CAPTURE_DIR) {
      await page.locator("#cart-modal").evaluate((node) => { node.scrollTop = 0; });
      await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "mobile-cart-cards.png") });
    }
    await page.locator("#cart-tab-part-kom").click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 1);
    await assertMobileDialogFits(page, "#cart-modal");
    await page.locator("#cart-tab-all").click();
    await openCheckout(page);
    assert.equal(await page.locator(".cart-order-group").count(), 4);
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 740 });
      await assertMobileDialogFits(page, "#cart-order-confirm");
      assert.equal(await page.locator("#cart-order-confirm thead").first().isVisible(), false);
      await page.locator("#cart-order-accept").scrollIntoViewIfNeeded();
      const button = await page.locator("#cart-order-accept").boundingBox();
      assert.ok(button.y >= 0 && button.y + button.height <= 740);
      assert.equal(await page.locator("#cart-order-confirm .cart-content").evaluate((node) => node.scrollTop), 0);
    }
    if (process.env.TEST_CAPTURE_DIR) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator("#cart-order-confirm").evaluate((node) => { node.scrollTop = 0; });
      await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "mobile-checkout-cards.png") });
    }
    await page.locator("#cart-order-cancel").click();
    assert.equal(orderCalls.length, 0, "reviewing the mobile layout never submits an order");
    await page.locator("#cart-items .cart-remove").last().click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 3);
    await page.setViewportSize({ width: 1366, height: 850 });
    assert.equal(await page.locator("#cart-modal table").evaluate((node) => getComputedStyle(node).display), "table");
    assert.equal(await page.locator("#cart-modal th").filter({ hasText: "Наименование" }).isVisible(), true);
  }, { allSuppliers: true, viewport: { width: 390, height: 844 }, title });
});

test("mobile order history shows full item details and retains supplier, status and search filters", async () => {
  const title = "Комплект сцепления с выжимным подшипником ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const history = { limited: false, orders: [{ number: "MOBILE-ORDER-0123456789", date: "2026-10-15 12:30:00", items: [
    { article: "A1", brand: "TEST", title, quantity: 2, price: 1234.5, status: "Ожидается поставка на основной склад поставщика",
      fulfillment: "processing", expectedDate: "2026-10-22", guaranteedDate: "2026-10-23", warehouse: "Тестовый склад с длинным названием", returnDays: 14 },
    { article: "A2", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: null, status: "Получено", fulfillment: "delivered",
      expectedDate: null, guaranteedDate: null, warehouse: null, returnDays: null },
  ] }] };
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator(".history-card").waitFor();
    for (const supplier of ["part-kom", "armtek", "forum-auto", "rossko", "autopiter", "all"]) {
      await page.locator(`#history-tab-${supplier}`).click();
      await page.waitForFunction((count) => document.querySelectorAll(".history-card").length === count && !document.querySelector(".history-loading"), supplier === "all" ? 5 : 1);
      for (const width of [320, 390, 768]) {
        await page.setViewportSize({ width, height: 740 });
        await assertMobileDialogFits(page, "#history-modal");
        const card = page.locator(".history-card").first();
        assert.equal(await card.locator("thead").isVisible(), false);
        assert.match(await card.locator(".history-item-part").first().innerText(), new RegExp(title));
        assert.match(await card.locator(".history-item-delivery").first().innerText(), /22.10.2026/);
        assert.match(await card.locator(".history-item-status").first().innerText(), /Ожидается поставка/);
        assert.equal(await card.locator(".history-item-price").last().innerText(), "—\n1 шт.");
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#history-search").fill("A1");
    assert.equal(await page.locator(".history-card").count(), 5);
    if (process.env.TEST_CAPTURE_DIR) {
      await page.locator("#history-modal").evaluate((node) => { node.scrollTop = 0; });
      await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "mobile-history-cards.png") });
    }
    await page.setViewportSize({ width: 1366, height: 850 });
    assert.equal(await page.locator(".history-card thead").first().isVisible(), true);
    assert.equal(await page.locator(".history-card table").first().evaluate((node) => getComputedStyle(node).display), "table");
    await page.locator("#history-close").click();
    assert.equal(await page.locator("#history-toggle").evaluate((node) => node === document.activeElement), true);
  }, { allSuppliers: true, autopiter: true, fixedTime: "2026-10-17T12:00:00Z", viewport: { width: 390, height: 844 },
    partKomOrderHistory: async () => history, supplierOrderHistory: async () => history });
});

test("cart honors reduced motion, constrains focus and fits mobile viewport", async () => {
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-armtek").click();
    await page.waitForFunction(() => document.querySelector("#history-results").textContent.includes("В выбранной истории Armtek заказов нет"));
    await page.locator("#history-close").click();
    await page.waitForFunction(() => !document.querySelector("#history-modal"));
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    assert.equal(await page.locator(".cart-flying-icon").count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 1);
    const bounds = await page.locator("#cart-modal").boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    for (let index = 0; index < 10; index++) {
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest("#cart-modal"))), true);
    }
    await page.locator("#cart-items .cart-quantity").fill("2");
    await page.keyboard.press("Tab");
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest("#cart-modal"))), true);
    await page.locator("#cart-items .cart-remove").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").hidden);
    assert.equal(await page.locator("#cart-toggle").isVisible(), false);
    assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
    assert.match(await page.locator(".cart-empty").textContent(), /Корзина пуста/);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.id === "submit-button");
    assert.equal(await page.locator("#submit-button").evaluate((node) => node === document.activeElement), true);
  }, { reducedMotion: "reduce" });
});

test("cart toolbar hides an empty cart, uses a separate circle and keeps the larger badge visible", async () => {
  await withCartPage(async (page) => {
    const toggle = page.locator("#cart-toggle");
    assert.equal(await toggle.isVisible(), false);
    assert.equal(await page.locator("#search-form #cart-toggle").count(), 0);
    await page.locator("#results-body tr").first().locator(".cart-quantity").fill("10000");
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "10000");
    for (const width of [1366, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      const badge = page.locator("#cart-badge");
      const toolbar = page.locator(".search-toolbar");
      const { badgeBounds, toolbarBounds } = await toolbar.evaluate((node) => ({
        badgeBounds: node.querySelector("#cart-badge").getBoundingClientRect().toJSON(),
        toolbarBounds: node.getBoundingClientRect().toJSON(),
      }));
      assert.ok(badgeBounds.x >= toolbarBounds.x && badgeBounds.y >= toolbarBounds.y);
      assert.ok(badgeBounds.x + badgeBounds.width <= width && badgeBounds.y + badgeBounds.height <= toolbarBounds.y + toolbarBounds.height,
        JSON.stringify({ width, badgeBounds, toolbarBounds }));
      assert.equal(await badge.evaluate((node) => getComputedStyle(node).fontSize), "11px");
      assert.equal(await toggle.evaluate((node) => getComputedStyle(node, "::before").borderRadius), "50%");
      assert.equal(await toggle.locator("img").evaluate((node) => node.complete && node.naturalWidth > 0), true);
      const unobscured = await badge.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return [[box.left + box.width / 2, box.top + 1], [box.right - 1, box.top + box.height / 2],
          [box.left + box.width / 2, box.bottom - 1], [box.left + 1, box.top + box.height / 2]]
          .map(([x, y]) => ({ x, y, hit: document.elementFromPoint(x, y)?.className,
            visible: node.closest("button").contains(document.elementFromPoint(x, y)) }));
      });
      if (process.env.CART_TOOLBAR_SCREENSHOT_DIR) await toolbar.screenshot({ path: join(process.env.CART_TOOLBAR_SCREENSHOT_DIR, `cart-toolbar-${width}.png`) });
      assert.ok(unobscured.every((point) => point.visible), JSON.stringify({ width, unobscured }));
    }
    await toggle.click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 1);
    await page.locator("#cart-items .cart-remove").click();
    await page.waitForFunction(() => document.querySelector("#cart-toggle").hidden);
    await page.keyboard.press("Escape");
    assert.equal(await toggle.isVisible(), false);
  }, { stock: 10000, reducedMotion: "reduce" });
});

async function openCartForCustomTabs(page) {
  for (let index = 0; index < 2; index++) {
    await page.locator(`#results-body [data-result-index="${index}"] .cart-offer-button`).click();
    await page.waitForFunction((count) => document.querySelector("#cart-badge").textContent === String(count), index + 1);
  }
  await page.locator("#cart-toggle").click();
  await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay").hidden
    && document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 2);
}

const storedCartTabs = async (page) => {
  await page.waitForFunction(() => {
    const button = document.querySelector("#cart-new-tab");
    return button && !button.disabled;
  });
  return page.evaluate(async () => (await (await fetch("/api/cart/tabs")).json()).tabs);
};
const customCartTabs = (page) => page.locator("#cart-tabs .cart-tab-entry--custom .cart-tab");

test("shared cart tabs are available in another browser profile without local storage and retain cross-profile edits", async () => {
  await withCartPage(async (page, { origin, orderCalls }) => {
    await openCartForCustomTabs(page);
    await page.locator("#cart-new-tab").click();
    const firstId = (await storedCartTabs(page))[0].id;
    await page.locator("#cart-new-tab").click();
    await storedCartTabs(page);
    await page.locator("#cart-tab-all").click();
    const itemId = await page.locator("#cart-items tr[data-cart-item-id]").first().getAttribute("data-cart-item-id");
    await page.locator("#cart-items .cart-item-name").first().dragTo(page.locator(`#cart-tab-${firstId}`));
    await storedCartTabs(page);
    await page.locator(`#cart-tab-${firstId}`).click();
    await page.locator("#cart-tab-exclude").check();
    const expected = await storedCartTabs(page);
    const context = await page.context().browser().newContext();
    try {
      await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const other = await context.newPage();
      await other.addInitScript(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key.startsWith("autoservice.cartTabs")) throw new Error("Storage unavailable in this test profile");
          return set.call(this, key, value);
        };
      });
      await other.goto(origin);
      assert.equal(await other.evaluate(() => localStorage.getItem("autoservice.cartTabs")), null);
      await other.locator("#cart-toggle").click();
      assert.deepEqual(await storedCartTabs(other), expected);
      await other.locator(`#cart-tab-${firstId}`).click();
      assert.equal(await other.locator("#cart-items tr[data-cart-item-id]").getAttribute("data-cart-item-id"), itemId);
      assert.equal(await other.locator("#cart-tab-exclude").isChecked(), true);
      await other.locator(`#cart-tab-${firstId}`).dblclick();
      await other.locator("#cart-tab-name").fill("Общая корзина");
      await other.locator('#cart-tab-rename-dialog button[type="submit"]').click();
      await storedCartTabs(other);
      await other.reload();
      await other.locator("#cart-toggle").click();
      await storedCartTabs(other);
      assert.equal(await other.locator(`#cart-tab-${firstId} .cart-tab__name`).textContent(), "Общая корзина");
      await page.locator("#cart-close").click();
      await page.locator("#cart-toggle").click();
      await storedCartTabs(page);
      assert.equal(await page.locator(`#cart-tab-${firstId} .cart-tab__name`).textContent(), "Общая корзина");
      assert.deepEqual(orderCalls, []);
    } finally { await context.close(); }
  }, { reducedMotion: "reduce" });
});

test("shared cart tabs migrate legacy browser tabs once and do not resurrect a closed tab on a later import", async () => {
  await withCartPage(async (page) => {
    await openCartForCustomTabs(page);
    const itemId = await page.locator("#cart-items tr[data-cart-item-id]").first().getAttribute("data-cart-item-id");
    const legacy = { version: 1, tabs: [{ id: "custom-00000000-0000-4000-8000-000000000001",
      name: "Старая вкладка", excludeFromAll: true, itemIds: [itemId] }] };
    const restoreLegacy = () => page.evaluate((value) => {
      localStorage.removeItem("autoservice.cartTabs.shared");
      localStorage.setItem("autoservice.cartTabs", JSON.stringify(value));
    }, legacy);
    await restoreLegacy();
    await page.reload();
    await page.locator("#cart-toggle").click();
    assert.deepEqual(await storedCartTabs(page), legacy.tabs);
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 1);
    await page.locator(`[data-cart-close-tab="${legacy.tabs[0].id}"]`).click();
    assert.deepEqual(await storedCartTabs(page), []);
    await restoreLegacy();
    await page.reload();
    await page.locator("#cart-toggle").click();
    assert.deepEqual(await storedCartTabs(page), []);
    assert.equal(await customCartTabs(page).count(), 0);
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 2);
  }, { reducedMotion: "reduce" });
});

test("shared cart tabs retain legacy browser data after a failed import and merge it on retry", async () => {
  await withCartPage(async (page) => {
    await openCartForCustomTabs(page);
    const itemId = await page.locator("#cart-items tr[data-cart-item-id]").first().getAttribute("data-cart-item-id");
    const legacy = { version: 1, tabs: [{ id: "custom-00000000-0000-4000-8000-000000000001",
      name: "Старая вкладка", excludeFromAll: true, itemIds: [itemId] }] };
    let allowImport = false;
    await page.route("**/api/cart/tabs/import", (route) => allowImport ? route.continue()
      : route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Перенос временно недоступен." }) }));
    await page.evaluate((value) => {
      localStorage.removeItem("autoservice.cartTabs.shared");
      localStorage.setItem("autoservice.cartTabs", JSON.stringify(value));
    }, legacy);
    await page.reload();
    await page.locator("#cart-toggle").click();
    assert.deepEqual(await storedCartTabs(page), []);
    await page.locator("#cart-new-tab").click();
    assert.equal((await storedCartTabs(page)).length, 1);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("autoservice.cartTabs"))), legacy);
    allowImport = true;
    await page.locator("#cart-close").click();
    await page.locator("#cart-toggle").click();
    const shared = await storedCartTabs(page);
    assert.equal(shared.length, 2);
    assert.deepEqual(shared[1], legacy.tabs[0]);
    assert.equal(await page.evaluate(() => localStorage.getItem("autoservice.cartTabs.shared")), "true");
  }, { reducedMotion: "reduce" });
});

test("shared cart tabs recover from a profile conflict or failed save without overwriting the server or losing goods", async () => {
  await withCartPage(async (page, { origin }) => {
    await openCartForCustomTabs(page);
    await page.locator("#cart-new-tab").click();
    const original = await storedCartTabs(page);
    let failure = "conflict";
    await page.route("**/api/cart/tabs", async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      if (failure === "conflict") {
        failure = null;
        const state = await (await fetch(`${origin}/api/cart/tabs`)).json();
        const response = await fetch(`${origin}/api/cart/tabs`, { method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: state.revision, tabs: [{ ...original[0], name: "Из другого профиля" }] }) });
        assert.equal(response.status, 200);
        return route.continue();
      }
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "Не удалось сохранить вкладки." }) });
    });
    await page.locator("#cart-new-tab").click();
    const shared = await storedCartTabs(page);
    assert.equal(shared.length, 1);
    assert.equal(shared[0].name, "Из другого профиля");
    assert.equal(await customCartTabs(page).count(), 1);
    assert.match(await page.locator(".cart-toast").textContent(), /изменены в другом профиле/);
    await page.locator("#cart-new-tab").click();
    assert.deepEqual(await storedCartTabs(page), shared);
    assert.equal(await customCartTabs(page).count(), 1);
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 2);
    assert.match(await page.locator(".cart-toast").textContent(), /Не удалось сохранить/);
  }, { reducedMotion: "reduce" });
});

test("custom cart tabs move goods, preserve supplier identity, reorder, persist and close without deleting goods", async () => {
  await withCartPage(async (page) => {
    await openCartForCustomTabs(page);
    assert.equal(await page.locator("#cart-tab-all .cart-tab__count").count(), 0);
    assert.equal(await page.locator("#cart-tab-armtek .cart-tab__count").textContent(), "1");
    assert.equal(await page.locator("#cart-tab-part-kom .cart-tab__count").textContent(), "1");
    for (let i = 0; i < 3; i++) await page.locator("#cart-new-tab").click();
    const ids = await customCartTabs(page).evaluateAll((nodes) => nodes.map((node) => node.dataset.cartSupplier));
    const custom = (index) => page.locator(`#cart-tab-${ids[index]}`);
    await custom(0).dblclick();
    const name = '<img src=x onerror="window.tabXss=1">';
    await page.locator("#cart-tab-name").fill(name);
    await page.locator('#cart-tab-rename-dialog button[type="submit"]').click();
    assert.equal(await custom(0).locator(".cart-tab__name").textContent(), name);
    assert.equal(await custom(0).locator("img").count(), 0);
    assert.equal(await page.evaluate(() => window.tabXss), undefined);
    await page.locator("#cart-tab-all").click();
    const firstId = await page.locator("#cart-items tr[data-cart-item-id]").first().getAttribute("data-cart-item-id");
    await page.locator(`#cart-items tr[data-cart-item-id="${firstId}"] .cart-item-name`).dragTo(custom(0));
    assert.deepEqual((await storedCartTabs(page))[0].itemIds, [firstId]);
    await custom(0).click();
    await page.locator("#cart-tab-exclude").check();
    await page.locator("#cart-tab-all").click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 1);
    await page.locator("#cart-tab-armtek").click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").getAttribute("data-cart-item-id"), firstId);
    await page.locator("#cart-items .cart-item-name").dragTo(page.locator("#cart-tab-part-kom"));
    assert.deepEqual((await storedCartTabs(page))[0].itemIds, [firstId], "a drop cannot change the real supplier");
    await page.locator("#cart-items .cart-item-name").dragTo(custom(1));
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.itemIds), [[], [firstId], []]);
    assert.equal(await custom(1).locator(".cart-tab__count").textContent(), "1");
    await custom(2).dragTo(custom(0), { targetPosition: { x: 4, y: 20 } });
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.id), [ids[2], ids[0], ids[1]]);
    await custom(2).dragTo(custom(1), { targetPosition: { x: (await custom(1).boundingBox()).width - 4, y: 20 } });
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.id), ids);
    await page.reload();
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay").hidden);
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.id), ids);
    await custom(1).click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").getAttribute("data-cart-item-id"), firstId);
    await page.locator("#cart-items .cart-item-name").dragTo(page.locator("#cart-tab-all"));
    assert.deepEqual((await storedCartTabs(page))[1].itemIds, []);
    await page.locator("#cart-tab-all").click();
    await page.locator(`#cart-items tr[data-cart-item-id="${firstId}"] .cart-item-name`).dragTo(custom(1));
    await custom(1).click({ button: "right" });
    await page.locator("#cart-tab-context-menu [data-tab-close-toggle]").click();
    await page.locator('#cart-tab-context-menu [data-tab-close-action="current"]').click();
    assert.equal(await custom(1).count(), 0);
    await page.locator(`[data-cart-close-tab="${ids[0]}"]`).click();
    assert.equal(await custom(0).count(), 0);
    assert.equal(await page.locator("#cart-badge").textContent(), "2");
    await page.locator("#cart-tab-all").click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 2);
    await page.reload();
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.id), [ids[2]]);
  }, { reducedMotion: "reduce" });
});

test("cart dragging moves selected visible goods together, leaves unselected goods and rejects mixed supplier drops", async () => {
  const extra = offer("armtek", 4, { supplier: "armtek", keyzak: "MULTIDRAG" }, {}, "Третий товар");
  await withCartPage(async (page, { origin }) => {
    await openCartForCustomTabs(page);
    await page.locator("#cart-close").click();
    await page.locator('#results-body [data-result-index="2"] .cart-offer-button').click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "3");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay").hidden);
    for (let index = 0; index < 2; index++) {
      await page.locator("#cart-new-tab").click();
      await storedCartTabs(page);
    }
    const tabs = await storedCartTabs(page);
    const target = (index) => page.locator(`#cart-tab-${tabs[index].id}`);
    await page.locator("#cart-tab-all").click();
    const itemIds = await page.locator("#cart-items tr[data-cart-item-id]").evaluateAll((rows) => rows.map((row) => row.dataset.cartItemId));
    const row = (index) => page.locator(`#cart-items tr[data-cart-item-id="${itemIds[index]}"]`);
    await row(0).locator(".cart-item-select").check();
    await row(1).locator(".cart-item-select").check();
    await row(0).locator(".cart-item-name").dragTo(target(0));
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.itemIds), [itemIds.slice(0, 2), []]);
    await row(2).locator(".cart-item-name").dragTo(target(1));
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.itemIds), [itemIds.slice(0, 2), [itemIds[2]]], "dragging an unselected row moves only that row");
    await target(0).click();
    await page.locator("#cart-tab-exclude").check();
    await storedCartTabs(page);
    await page.locator("#cart-tab-all").click();
    await page.locator("#cart-select-all").check();
    await row(2).locator(".cart-item-name").dragTo(target(1));
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.itemIds), [itemIds.slice(0, 2), [itemIds[2]]], "hidden selected goods must stay in their tab");
    await target(0).click();
    await row(0).locator(".cart-item-name").dragTo(page.locator("#cart-tab-armtek"));
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.itemIds), [itemIds.slice(0, 2), [itemIds[2]]], "a mixed supplier group must not be moved partially");
    assert.equal(await page.locator(".is-cart-dragging, .cart-tab.is-drop-target").count(), 0);
    await row(1).locator(".cart-item-name").dragTo(target(1));
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.itemIds), [[], [itemIds[2], ...itemIds.slice(0, 2)]]);
    await page.reload();
    await page.locator("#cart-toggle").click();
    await storedCartTabs(page);
    await target(1).click();
    await page.locator("#cart-select-all").check();
    await row(0).locator(".cart-item-name").dragTo(page.locator("#cart-tab-all"));
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.itemIds), [[], []]);
    const cart = await (await page.request.get(`${origin}/api/cart`)).json();
    assert.deepEqual(cart.items.map((item) => [item.id, item.quantity, item.result.supplier]),
      itemIds.map((id, index) => [id, 1, index === 1 ? "part-kom" : "armtek"]));
  }, { extraOffers: [extra], reducedMotion: "reduce" });
});

test("hidden custom cart goods are excluded from All checkout and All clear, but remain orderable in their own tab", async () => {
  await withCartPage(async (page, { orderCalls, refreshCalls }) => {
    await openCartForCustomTabs(page);
    await page.locator("#cart-new-tab").click();
    const customId = await customCartTabs(page).getAttribute("data-cart-supplier");
    const custom = page.locator(`#cart-tab-${customId}`);
    await page.locator("#cart-tab-all").click();
    await page.locator("#cart-items .cart-item-select").first().check();
    await page.locator("#cart-items .cart-item-name").first().dragTo(custom);
    await custom.click();
    await page.locator("#cart-tab-exclude").check();
    await page.locator("#cart-tab-all").click();
    await page.locator("#cart-select-all").check();
    assert.equal(await page.locator("#cart-items .cart-item-select:checked").count(), 1);
    assert.equal(await page.locator("#cart-total .cart-purchase-price").textContent(), "120,00 ₽");
    await page.clock.setFixedTime(new Date(Date.now() + 180_000));
    await openCheckout(page);
    assert.deepEqual(refreshCalls.at(-1).map((line) => line.reference.supplier), ["part-kom"]);
    assert.deepEqual(await page.locator(".cart-order-group h3").allTextContents(), ["PartKOM"]);
    await page.locator("#cart-order-cancel").click();
    await page.locator("#cart-clear").click();
    await page.locator("#cart-clear-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 0);
    assert.equal(await page.locator("#cart-clear").isDisabled(), true);
    assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
    assert.equal(await page.locator("#cart-toggle").isVisible(), true);
    await custom.click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 1);
    assert.equal(await page.locator("#cart-tab-exclude").isChecked(), true);
    for (const width of [320, 390, 768, 1366]) {
      await page.setViewportSize({ width, height: 850 });
      if (width < 800) await assertMobileDialogFits(page, "#cart-modal");
      if (process.env.TEST_CAPTURE_DIR && [390, 1366].includes(width)) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, `custom-cart-tabs-${width}.png`) });
    }
    await openCheckout(page);
    assert.deepEqual(await page.locator(".cart-order-group h3").allTextContents(), ["Armtek"]);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.deepEqual(orderCalls.map(([line]) => line.reference.supplier), ["armtek"]);
    await page.locator("#cart-order-cancel").click();
    assert.equal(await custom.count(), 1, "empty custom tabs remain available");
    assert.deepEqual((await storedCartTabs(page))[0].itemIds, []);
  }, { reducedMotion: "reduce" });
});

test("mixed-supplier custom cart checkout and custom clear affect only the active tab", async () => {
  const extra = offer("armtek", 3, { supplier: "armtek", keyzak: "EXTRA01" });
  extra.article = "A2";
  await withCartPage(async (page, { orderCalls }) => {
    await openCartForCustomTabs(page);
    await page.locator("#cart-new-tab").click();
    const custom = customCartTabs(page);
    await page.locator("#cart-tab-all").click();
    for (let index = 0; index < 2; index++) await page.locator("#cart-items .cart-item-name").nth(index).dragTo(custom);
    await page.locator("#cart-close").click();
    await page.locator('#results-body [data-result-index="2"] .cart-offer-button').click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "3");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay").hidden);
    await custom.click();
    await openCheckout(page);
    assert.deepEqual(await page.locator(".cart-order-group h3").allTextContents(), ["Armtek", "PartKOM"]);
    assert.equal(await page.locator(".cart-order-table tbody tr").count(), 2);
    await page.locator("#cart-order-cancel").click();
    await page.locator("#cart-clear").click();
    assert.equal(await page.locator("#cart-clear-title").textContent(), "Очистить вкладку «Вкладка 1»?");
    await page.locator("#cart-clear-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    assert.deepEqual((await storedCartTabs(page))[0].itemIds, []);
    await page.locator("#cart-tab-all").click();
    assert.equal(await page.locator("#cart-items .cart-item-article").textContent(), "A2");
    assert.equal(orderCalls.length, 0, "review and clear do not send supplier orders");
  }, { extraOffers: [extra], reducedMotion: "reduce" });
});

test("closing hidden custom cart tabs through keyboard and bulk context actions restores their goods", async () => {
  await withCartPage(async (page) => {
    await openCartForCustomTabs(page);
    for (let i = 0; i < 3; i++) await page.locator("#cart-new-tab").click();
    const ids = await customCartTabs(page).evaluateAll((nodes) => nodes.map((node) => node.dataset.cartSupplier));
    const custom = (index) => page.locator(`#cart-tab-${ids[index]}`);
    await page.locator("#cart-tab-all").click();
    await page.locator("#cart-items .cart-item-name").first().dragTo(custom(1));
    await custom(1).click();
    await page.locator("#cart-tab-exclude").check();
    await page.locator("#cart-tab-all").click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 1);
    await custom(0).focus();
    await page.keyboard.press("Shift+F10");
    await page.locator("#cart-tab-context-menu [data-tab-close-toggle]").click();
    await page.locator('#cart-tab-context-menu [data-tab-close-action="right"]').click();
    assert.deepEqual((await storedCartTabs(page)).map((tab) => tab.id), [ids[0]]);
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 2);
    await custom(0).focus();
    await page.keyboard.press("Delete");
    assert.equal(await customCartTabs(page).count(), 0);
    assert.equal(await page.locator("#cart-tab-all").getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#cart-badge").textContent(), "2");
  }, { reducedMotion: "reduce" });
});

test("custom cart tab strip keeps goods and actions accessible with many tabs on narrow screens", async () => {
  await withCartPage(async (page) => {
    await openCartForCustomTabs(page);
    for (let i = 0; i < 20; i++) await page.locator("#cart-new-tab").click();
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 740 });
      await customCartTabs(page).last().scrollIntoViewIfNeeded();
      await assertMobileDialogFits(page, "#cart-modal");
      assert.ok((await page.locator("#cart-tabs").boundingBox()).height <= 156);
      const footer = await page.locator("#cart-checkout").boundingBox();
      assert.ok(footer.y >= 0 && footer.y + footer.height <= 740);
      assert.equal(await page.locator("#cart-tab-exclude").isVisible(), true);
    }
    await page.locator("#cart-new-tab").click();
    assert.equal(await customCartTabs(page).count(), 21);
    await page.locator("#cart-tab-all").click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 2);
  }, { reducedMotion: "reduce" });
});

test("cart supplier tabs filter rows, hide suppliers and recalculate purchase totals and final delivery dates", async () => {
  const deliveries = {
    armtek: { deliveryDate: "2028-03-10T12:00:00Z", deliveryDateTo: "2028-03-12T12:00:00Z" },
    partkom: { deliveryDate: "2028-03-11T12:00:00Z", deliveryDateTo: "2028-03-14T12:00:00Z" },
  };
  await withCartPage(async (page) => {
    await page.locator("#results-body tr").first().locator(".cart-quantity").fill("2");
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    await page.locator("#results-body .cart-offer-button").nth(1).click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "3");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-tabs .cart-tab").length === 3);
    await page.locator("#cart-select-all").check();
    assert.equal(await page.locator("#cart-tab-all").getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#cart-items .cart-item-supplier").count(), 2);
    assert.equal(await page.locator("#cart-items .cart-item-delivery").count(), 2);
    assert.match(await page.locator("#cart-total .cart-purchase-price").textContent(), /320/);
    assert.equal(await page.locator("#cart-delivery-date").textContent(), formatDeliveryDate(deliveries.partkom.deliveryDateTo));
    await page.locator("#cart-tab-armtek").click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 1);
    assert.equal(await page.locator("#cart-supplier-column").isVisible(), false);
    assert.equal(await page.locator("#cart-items .cart-item-supplier").count(), 0);
    assert.match(await page.locator("#cart-total .cart-purchase-price").textContent(), /200/);
    assert.equal(await page.locator("#cart-delivery-date").textContent(), formatDeliveryDate(deliveries.armtek.deliveryDateTo));
    assert.match(await page.locator("#cart-items .cart-item-delivery").textContent(), /10\.03\.2028 - 12\.03\.2028/);
    assert.equal(await page.locator("#cart-badge").textContent(), "3");
    assert.equal(await page.locator("#cart-checkout").textContent(), "Оформить заказ");
    await page.keyboard.press("End");
    assert.equal(await page.locator("#cart-tab-part-kom").getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#cart-tab-part-kom").evaluate((node) => node === document.activeElement), true);
    assert.match(await page.locator("#cart-total .cart-purchase-price").textContent(), /120/);
    assert.equal(await page.locator("#cart-delivery-date").textContent(), formatDeliveryDate(deliveries.partkom.deliveryDateTo));
    await page.locator("#cart-items .cart-quantity").fill("2");
    await page.locator("#cart-title").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "4");
    assert.match(await page.locator("#cart-total .cart-purchase-price").textContent(), /240/);
    assert.equal(await page.locator("#cart-tab-part-kom").getAttribute("aria-selected"), "true");
    await page.locator("#cart-tab-all").click();
    assert.match(await page.locator("#cart-total .cart-purchase-price").textContent(), /440/);
    assert.equal(await page.locator("#cart-supplier-column").isVisible(), true);
    if (process.env.CART_TABS_SCREENSHOT_PATH) await page.screenshot({ path: process.env.CART_TABS_SCREENSHOT_PATH });
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#cart-tab-armtek").getAttribute("aria-selected"), "true");
    await page.keyboard.press("Home");
    assert.equal(await page.locator("#cart-tab-all").getAttribute("aria-selected"), "true");
    await page.locator("#cart-tab-part-kom").click();
    await page.locator("#cart-items .cart-remove").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    assert.equal(await page.locator("#cart-tab-part-kom").count(), 0);
    assert.equal(await page.locator("#cart-tab-all").getAttribute("aria-selected"), "true");
    assert.match(await page.locator("#cart-total .cart-purchase-price").textContent(), /200/);
    assert.equal(await page.locator("#cart-delivery-date").textContent(), formatDeliveryDate(deliveries.armtek.deliveryDateTo));
    await page.locator("#cart-tab-armtek").click();
    await page.keyboard.press("Escape");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-tab-all").getAttribute("aria-selected") === "true");
  }, { deliveries, reducedMotion: "reduce" });
});

test("cart reference fields, aligned totals and tab-specific clear confirmations work without notes or links", async () => {
  await withCartPage(async (page, { orderCalls }) => {
    await page.locator("#results-body tr").first().locator(".cart-quantity").fill("2");
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    await page.locator("#results-body .cart-offer-button").nth(1).click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "3");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 2);
    await page.locator("#cart-select-all").check();
    assert.equal(await page.locator("#cart-modal header #cart-summary").count(), 0);
    assert.equal(await page.locator(".cart-test-note").count(), 0);
    assert.equal(await page.locator("#cart-items a:not(.photo-search-button)").count(), 0);
    assert.equal(await page.locator("#cart-items a.photo-search-button").count(), 2);
    assert.deepEqual(await page.locator("#cart-modal .cart-table th").allInnerTexts(), ["", "Запчасть", "Наименование", "Поставщик", "Доставка", "Цена, ₽", "Кол-во", "Стоимость, ₽", "Удалить"]);
    assert.equal(await page.locator("#cart-items .cart-item-name").first().textContent(), "Сайлентблок балки моста");
    const firstRow = page.locator("#cart-items tr[data-cart-item-id]").first();
    assert.equal(await firstRow.locator(".cart-item-price .cart-price").textContent(), "135,00");
    assert.equal(await firstRow.locator(".cart-item-price .cart-purchase-price").textContent(), "100,00");
    assert.equal(await firstRow.locator(".cart-item-sum .cart-price").textContent(), "270,00");
    assert.equal(await firstRow.locator(".cart-item-sum .cart-purchase-price").textContent(), "200,00");
    assert.deepEqual(await firstRow.locator(".cart-price").evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).fontWeight)), ["700", "700"]);
    const priceStyle = await firstRow.locator(".cart-item-price").evaluate((cell) => {
      const retail = cell.querySelector(".cart-price");
      const purchase = cell.querySelector(".cart-purchase-price");
      return { retailSize: parseFloat(getComputedStyle(retail).fontSize), purchaseSize: parseFloat(getComputedStyle(purchase).fontSize),
        purchaseColor: getComputedStyle(purchase).color, purchaseWeight: getComputedStyle(purchase).fontWeight,
        retailBottom: retail.getBoundingClientRect().bottom, purchaseTop: purchase.getBoundingClientRect().top };
    });
    assert.ok(priceStyle.purchaseSize < priceStyle.retailSize);
    const mainPurchaseStyle = await page.locator("#results-body .main-result-purchase-price").first().evaluate((node) => ({
      color: getComputedStyle(node).color, size: parseFloat(getComputedStyle(node).fontSize), weight: getComputedStyle(node).fontWeight,
    }));
    assert.equal(priceStyle.purchaseColor, mainPurchaseStyle.color);
    assert.equal(priceStyle.purchaseSize, mainPurchaseStyle.size - 1);
    assert.equal(priceStyle.purchaseWeight, mainPurchaseStyle.weight);
    assert.ok(priceStyle.purchaseTop >= priceStyle.retailBottom);
    assert.equal(await page.locator("#cart-items .cart-item-brand").count(), 2);
    assert.equal(await page.locator("#cart-items button.cart-item-article").count(), 2);
    assert.equal(await page.locator("#cart-summary").textContent(), "Количество: 3 шт. Выбрано к заказу: 3 шт.");
    assert.equal(await page.locator("#cart-total .cart-total-price").textContent(), "432,00 ₽");
    assert.equal(await page.locator("#cart-total .cart-purchase-price").textContent(), "320,00 ₽");
    assert.deepEqual(await page.locator("#cart-total .cart-purchase-price").evaluate((node) => ({
      color: getComputedStyle(node).color, size: parseFloat(getComputedStyle(node).fontSize), weight: getComputedStyle(node).fontWeight,
    })), { ...mainPurchaseStyle, size: mainPurchaseStyle.size - 1 });
    const tableBox = await page.locator(".cart-table-scroll").boundingBox();
    const summaryBox = await page.locator("#cart-summary").boundingBox();
    assert.ok(summaryBox.y >= tableBox.y + tableBox.height);
    const totals = await page.locator(".cart-footer__summary").evaluate((node) => {
      const amount = node.querySelector("#cart-total .cart-total-price");
      const date = node.querySelector("#cart-delivery-date");
      const style = (value) => {
        const css = getComputedStyle(value);
        return [css.fontSize, css.fontWeight, css.fontFamily, css.lineHeight];
      };
      return { amount: style(amount), date: style(date), amountTop: amount.getBoundingClientRect().top, dateTop: date.getBoundingClientRect().top };
    });
    assert.deepEqual(totals.amount, totals.date);
    assert.equal(totals.amountTop, totals.dateTop);
    assert.equal(await page.locator(".cart-footer__summary > span").nth(1).textContent(), "Дата поставки выбранных товаров");
    assert.equal(await page.locator("#cart-checkout").textContent(), "Оформить заказы");
    assert.equal(await page.locator("#cart-checkout").getAttribute("title"), null);
    const clearBox = await page.locator("#cart-clear").boundingBox();
    const closeBox = await page.locator("#cart-close").boundingBox();
    assert.ok(clearBox.x + clearBox.width < closeBox.x);
    assert.equal(await page.locator("#cart-clear img").evaluate((node) => node.complete && node.naturalWidth > 0), true);
    if (process.env.CART_REFERENCE_SCREENSHOT_PATH) await page.screenshot({ path: process.env.CART_REFERENCE_SCREENSHOT_PATH });
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileAmount = await page.locator("#cart-total .cart-total-price").boundingBox();
    const mobileDate = await page.locator("#cart-delivery-date").boundingBox();
    assert.equal(mobileAmount.y, mobileDate.y);
    assert.equal(await page.locator("#cart-total .cart-total-price").evaluate((node) => getComputedStyle(node).fontSize),
      await page.locator("#cart-delivery-date").evaluate((node) => getComputedStyle(node).fontSize));
    await page.locator("#cart-clear").click();
    assert.equal(await page.locator("#cart-clear-title").textContent(), "Очистить вкладку «Все»?");
    const confirmationBox = await page.locator("#cart-clear-confirm").boundingBox();
    assert.ok(confirmationBox.x >= 0 && confirmationBox.x + confirmationBox.width <= 390);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#cart-clear-confirm").open);
    assert.equal(await page.locator("#cart-badge").textContent(), "3");
    await page.locator("#cart-tab-armtek").click();
    assert.equal(await page.locator("#cart-checkout").textContent(), "Оформить заказ");
    await openCheckout(page);
    assert.equal(await page.locator(".cart-order-table .cart-item-price .cart-price").textContent(), "135,00");
    assert.equal(await page.locator(".cart-order-table .cart-item-price .cart-purchase-price").textContent(), "100,00");
    assert.equal(await page.locator(".cart-order-table .cart-item-sum .cart-price").textContent(), "270,00");
    assert.equal(await page.locator(".cart-order-table .cart-item-sum .cart-purchase-price").textContent(), "200,00");
    assert.deepEqual(await page.locator(".cart-order-table .cart-price").evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).fontWeight)), ["700", "700"]);
    assert.deepEqual(await page.locator(".cart-order-table .cart-purchase-price").first().evaluate((node) => ({
      color: getComputedStyle(node).color, size: parseFloat(getComputedStyle(node).fontSize), weight: getComputedStyle(node).fontWeight,
    })), { ...mainPurchaseStyle, size: mainPurchaseStyle.size - 1 });
    assert.match(await page.locator("#cart-order-total .cart-purchase-price").textContent(), /200/);
    assert.equal(await page.locator("#cart-order-total .cart-total-price").textContent(), "270,00 ₽");
    assert.deepEqual(await page.locator("#cart-order-total .cart-purchase-price").evaluate((node) => ({
      color: getComputedStyle(node).color, size: parseFloat(getComputedStyle(node).fontSize), weight: getComputedStyle(node).fontWeight,
    })), { ...mainPurchaseStyle, size: mainPurchaseStyle.size - 1 });
    await page.locator("#cart-order-cancel").click();
    assert.equal(orderCalls.length, 0);
    await page.locator("#cart-tab-part-kom").click();
    assert.equal(await page.locator("#cart-badge").textContent(), "3");
    await page.locator("#cart-clear").click();
    assert.equal(await page.locator("#cart-clear-title").textContent(), "Очистить вкладку «PartKOM»?");
    await page.locator("#cart-clear-cancel").click();
    assert.equal(await page.locator("#cart-badge").textContent(), "3");
    await page.locator("#cart-clear").click();
    await page.locator("#cart-clear-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    assert.equal(await page.locator("#cart-tab-part-kom").count(), 0);
    assert.equal(await page.locator("#cart-items .cart-item-supplier").textContent(), "ArmtekТестовый склад");
    assert.equal(await page.locator("#cart-summary").textContent(), "Количество: 2 шт. Выбрано к заказу: 2 шт.");
    await page.locator("#cart-clear").click();
    assert.equal(await page.locator("#cart-clear-title").textContent(), "Очистить вкладку «Все»?");
    await page.locator("#cart-clear-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-toggle").hidden);
    assert.equal(await page.locator("#cart-summary").textContent(), "Количество: 0 шт. Выбрано к заказу: 0 шт.");
    assert.equal(await page.locator("#cart-clear").isDisabled(), true);
    const restoredCart = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/cart" && response.request().method() === "GET");
    await page.reload();
    assert.equal((await restoredCart).status(), 200);
    assert.equal(await page.locator("#cart-toggle").isVisible(), false);
  }, { title: "Сайлентблок балки моста", reducedMotion: "reduce", deliveries: {
    armtek: { deliveryDate: "2028-03-10T12:00:00Z", deliveryDateTo: "2028-03-12T12:00:00Z" },
    partkom: { deliveryDate: "2028-03-11T12:00:00Z", deliveryDateTo: "2028-03-14T12:00:00Z" },
  } });
});

test("cart clear confirmation rejects a cart changed after the user reviewed it", async () => {
  await withCartPage(async (page) => {
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-items tr[data-cart-item-id]").length === 1);
    await page.locator("#cart-clear").click();
    await page.evaluate(async () => {
      const cart = await (await fetch("/api/cart")).json();
      const response = await fetch(`/api/cart/items/${cart.items[0].id}`, { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: cart.revision, quantity: 2 }) });
      if (!response.ok) throw new Error("Fixture update failed");
    });
    const calls = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/api/cart")) calls.push(`${request.method()} ${path}`);
    });
    const rejection = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/cart/items"
      && response.request().method() === "DELETE");
    await page.locator("#cart-clear-accept").click();
    assert.equal((await rejection).status(), 409);
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");
    assert.match(await page.locator("#cart-status").textContent(), /Корзина изменилась/);
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 1);
    assert.deepEqual(calls, ["DELETE /api/cart/items", "GET /api/cart", "GET /api/cart/tabs"]);
    await page.locator("#cart-items .cart-quantity").fill("3");
    await page.locator("#cart-title").click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "3");
    assert.equal(await page.locator("#cart-status").textContent(), "");
  }, { reducedMotion: "reduce" });
});

test("four supplier checkout requires confirmation, details and removes confirmed goods", async () => {
  await withCartPage(async (page, { orderCalls }) => {
    const posts = [];
    page.on("request", (request) => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/cart/order") posts.push(request); });
    for (let index = 0; index < 4; index++) {
      assert.equal(await page.locator("#results-body .cart-offer-button").nth(index).isEnabled(), true);
      if (index === 0) await page.locator("#results-body .cart-quantity").first().fill("2");
      await page.locator("#results-body .cart-offer-button").nth(index).click();
      await page.waitForFunction((count) => document.querySelector("#cart-badge").textContent === String(count), index + 2);
    }
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-tabs .cart-tab").length === 5);
    await openCheckout(page);
    assert.equal(orderCalls.length, 0);
    assert.equal(posts.length, 0);
    assert.deepEqual(await page.locator(".cart-order-group h3").allTextContents(), ["Armtek", "PartKOM", "Forum Auto", "Rossko"]);
    assert.deepEqual((await page.locator(".cart-order-group-total .cart-purchase-price").allTextContents()).map((text) => text.replace(/\s/g, "")), ["200,00₽", "120,00₽", "120,00₽", "120,00₽"]);
    assert.deepEqual((await page.locator(".cart-order-group-total .cart-total-price").allTextContents()).map((text) => text.replace(/\s/g, "")), ["270,00₽", "162,00₽", "162,00₽", "162,00₽"]);
    assert.match(await page.locator("#cart-order-total .cart-purchase-price").textContent(), /560/);
    assert.equal(await page.locator("#cart-order-total .cart-total-price").textContent(), "756,00 ₽");
    assert.deepEqual(await page.locator(".cart-order-group-total .cart-purchase-price").evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).fontSize)), ["11px", "11px", "11px", "11px"]);
    assert.equal(await page.locator("#cart-order-groups tbody tr").count(), 4);
    assert.equal(await page.locator("#cart-order-groups img").count(), 0);
    assert.equal(await page.evaluate(() => window.cartXss), undefined);
    assert.equal(await page.locator("#cart-order-note").count(), 0);
    assert.match(await page.locator("#cart-order-intro").textContent(), /Внимательно проверьте товары/);
    assert.deepEqual(await page.locator("#cart-order-intro").evaluate((node) => ({
      color: getComputedStyle(node).color, weight: getComputedStyle(node).fontWeight,
    })), { color: "rgb(180, 35, 24)", weight: "800" });
    assert.equal(await page.locator("#cart-order-accept").evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(22, 137, 86)");
    assert.equal(await page.locator("#cart-order-fields").count(), 0);
    await page.locator("#cart-order-cancel").click();
    assert.equal(posts.length, 0);
    await page.waitForFunction(() => document.activeElement?.id === "cart-checkout");
    assert.equal(await page.locator("#cart-checkout").evaluate((node) => node === document.activeElement), true);
    await openCheckout(page);
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").open);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("#cart-order-confirm").open);
    assert.equal(await page.locator("#cart-order-confirm").isVisible(), false);
    assert.equal(await page.locator("#cart-modal").isVisible(), true);
    assert.equal(orderCalls.length, 0);
    await openCheckout(page);
    if (process.env.CART_ORDER_SCREENSHOT_PATH) await page.screenshot({ path: process.env.CART_ORDER_SCREENSHOT_PATH });
    await page.setViewportSize({ width: 390, height: 844 });
    const bounds = await page.locator("#cart-order-confirm").boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 844);
    const firstGroup = page.locator(".cart-order-group").first();
    const tableBounds = await firstGroup.locator(".cart-table-scroll").boundingBox();
    for (const selector of [".cart-item-quantity", ".cart-item-price", ".cart-item-sum"]) {
      const cell = await firstGroup.locator(selector).boundingBox();
      assert.ok(cell.x >= tableBounds.x && cell.x + cell.width <= tableBounds.x + tableBounds.width);
    }
    for (let index = 0; index < 5; index++) {
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest("#cart-order-confirm"))), true);
    }
    if (process.env.CART_ORDER_MOBILE_SCREENSHOT_PATH) await page.screenshot({ path: process.env.CART_ORDER_MOBILE_SCREENSHOT_PATH });
    assert.equal(await page.locator("#cart-partkom-delivery").count(), 0);
    assert.equal(await page.locator("#cart-rossko-delivery, #cart-rossko-payment, #cart-rossko-name, #cart-rossko-phone").count(), 0);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(orderCalls.length, 4);
    assert.equal(posts.length, 1);
    assert.deepEqual(orderCalls.map(([line]) => line.reference.supplier), ["armtek", "part-kom", "forum-auto", "rossko"]);
    assert.equal(await page.locator("#cart-order-accept").isVisible(), false);
    assert.equal(await page.locator("#cart-order-status").textContent(), "");
    assert.equal(await page.locator("#cart-order-status").isVisible(), false);
    assert.equal(await page.locator("#cart-status").textContent(), "");
    assert.equal(await page.locator("#cart-order-title").textContent(), "Заказ");
    assert.deepEqual(await page.locator("#cart-order-confirm").evaluate((node) => ({
      color: getComputedStyle(node).borderTopColor, width: getComputedStyle(node).borderTopWidth,
    })), { color: "rgb(22, 137, 86)", width: "3px" });
    assert.equal(await page.locator("#cart-order-receipt p").count(), 4);
    assert.equal(await page.locator("#cart-badge").isVisible(), false);
    await page.locator("#cart-order-cancel").click();
    assert.match(await page.locator(".cart-empty").textContent(), /Корзина пуста/);
  }, { allSuppliers: true, reducedMotion: "reduce" });
});

test("checkout rejects a changed reviewed cart and requires reviewing the new quantity", async () => {
  await withCartPage(async (page, { orderCalls }) => {
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await openCheckout(page);
    assert.match(await page.locator("#cart-order-total .cart-purchase-price").textContent(), /100/);
    await page.evaluate(async () => {
      const cart = await (await fetch("/api/cart")).json();
      const response = await fetch(`/api/cart/items/${cart.items[0].id}`, { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: cart.revision, quantity: 2 }) });
      if (!response.ok) throw new Error("Fixture update failed");
    });
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-status").classList.contains("is-error"));
    assert.match(await page.locator("#cart-order-status").textContent(), /Корзина изменилась/);
    assert.equal(await page.locator("#cart-order-accept").isDisabled(), true);
    assert.equal(orderCalls.length, 0);
    await page.locator("#cart-order-cancel").click();
    await openCheckout(page);
    assert.match(await page.locator("#cart-order-total .cart-purchase-price").textContent(), /200/);
    assert.equal(await page.locator(".cart-order-table .cart-item-quantity").textContent(), "2");
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(orderCalls.length, 1);
    assert.equal(orderCalls[0][0].quantity, 2);
  }, { reducedMotion: "reduce" });
});

test("checkout displays a refreshed supplier price before the order is sent", async () => {
  await withCartPage(async (page, { orderCalls }) => {
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await openCheckout(page);
    assert.equal(await page.locator("#cart-order-note").count(), 0);
    assert.equal(await page.locator(".cart-order-table .cart-purchase-price").first().textContent(), "125,00");
    assert.equal(orderCalls.length, 0);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(orderCalls[0][0].result.price, 125);
  }, { refreshedPrice: 125, reducedMotion: "reduce" });
});

test("opening the cart refreshes its offers and a supplier tab can order without refreshing again", async () => {
  await withCartPage(async (page, { refreshCalls, orderCalls }) => {
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-items .cart-purchase-price")?.textContent === "125,00");
    assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
    assert.equal(refreshCalls.length, 1);
    await page.locator("#cart-tab-armtek").click();
    await openCheckout(page);
    assert.equal(refreshCalls.length, 1);
    assert.equal(orderCalls.length, 0);
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.equal(orderCalls[0][0].result.price, 125);
  }, { refreshedPrice: 125 });
});

test("opening the cart shows a centered blocking refresh state until supplier offers finish refreshing", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  try {
    await withCartPage(async (page, { refreshCalls }) => {
      await page.locator("#results-body .cart-offer-button").first().click();
      await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
      await page.locator("#cart-toggle").click();
      const overlay = page.locator("#cart-refresh-overlay");
      await overlay.waitFor({ state: "visible" });
      assert.match(await overlay.textContent(), /Обновляем корзину/);
      const modalBounds = await page.locator("#cart-modal").boundingBox();
      const messageBounds = await page.locator(".cart-refresh-overlay__message").boundingBox();
      assert.ok(Math.abs(messageBounds.x + messageBounds.width / 2 - (modalBounds.x + modalBounds.width / 2)) < 2);
      assert.ok(Math.abs(messageBounds.y + messageBounds.height / 2 - (modalBounds.y + modalBounds.height / 2)) < 2);
      assert.equal(await page.locator("#cart-tabs").evaluate((element) => element.inert), true);
      assert.equal(await page.locator("#cart-close").evaluate((element) => element.closest("header").inert), true);
      assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
      await page.keyboard.press("Tab");
      assert.equal(await page.locator("#cart-refresh-overlay").evaluate((element) => document.activeElement === element), true);
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#cart-modal").isVisible(), true);
      release();
      await overlay.waitFor({ state: "hidden" });
      assert.equal(await page.locator("#cart-tabs").evaluate((element) => element.inert), false);
      await page.locator("#cart-select-all").check();
      assert.equal(await page.locator("#cart-checkout").isEnabled(), true);
      assert.equal(refreshCalls.length, 1);
      assert.equal(await page.locator("#cart-status").textContent(), "");
    }, { refreshGate: () => gate });
  } finally { release(); }
});

test("Rossko order settings appear after authorization, safely select account data and retain the contact after reload", async () => {
  const buyerLabel = 'Тестовый покупатель <img src=x onerror=window.rosskoSettingsXss=1>';
  const choices = { companies: [{ id: "buyer-1", label: "Другой покупатель" }, { id: "buyer-2", label: buyerLabel }],
    deliveries: [{ id: "courier", addressId: "address-1", label: "Тестовый адрес 1" }, { id: "courier", addressId: "address-2", label: "Тестовый адрес 2" }],
    payments: [{ id: "bank", label: "Через банк" }] };
  let settings = null;
  let saves = 0;
  await withCartPage(async (page) => {
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-suppliers").click();
    const section = page.locator("#rossko-order-settings");
    assert.equal(await section.isVisible(), false);
    await page.locator("#rossko-key1").fill("fixture-key-one");
    await page.locator("#rossko-key2").fill("fixture-key-two");
    await page.locator("#rossko-connect-button").click();
    await section.waitFor();
    assert.equal(await section.evaluate((node) => node.open), false);
    await section.locator("summary").click();
    await section.locator("fieldset:not(:disabled)").waitFor();
    assert.equal(await page.locator('[data-supplier="rossko"] .auth-card__loading').isVisible(), false);
    assert.equal(await section.isVisible(), true);
    assert.equal(await section.locator('select[name="companyId"] option').last().textContent(), buyerLabel);
    assert.equal(await section.locator("img").count(), 0);
    assert.equal(await page.evaluate(() => window.rosskoSettingsXss), undefined);
    await section.locator('[name="companyId"]').selectOption("buyer-2");
    await section.locator('[name="delivery"]').selectOption("1");
    assert.equal(await section.locator('[name="paymentId"]').inputValue(), "bank");
    await section.locator('[name="contactName"]').fill("Тестовый контакт");
    await section.locator('[name="contactPhone"]').fill("+7 (000) 123-45-67");
    await section.locator('button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector("#rossko-order-settings [role=status]").textContent === "Настройки заказа сохранены.");
    assert.equal(saves, 1);
    assert.deepEqual(settings, { companyId: "buyer-2", deliveryId: "courier", addressId: "address-2", paymentId: "bank",
      contactName: "Тестовый контакт", contactPhone: "+7 (000) 123-45-67" });
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("123-45-67")), false);
    await page.reload();
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-suppliers").click();
    await section.locator("summary").click();
    await section.locator("fieldset:not(:disabled)").waitFor();
    assert.equal(await section.locator('[name="companyId"]').inputValue(), "buyer-2");
    assert.equal(await section.locator('[name="delivery"]').inputValue(), "1");
    assert.equal(await section.locator('[name="contactName"]').inputValue(), "Тестовый контакт");
    await page.setViewportSize({ width: 390, height: 844 });
    await section.scrollIntoViewIfNeeded();
    assert.equal(await section.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), true);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "rossko-order-settings-mobile.png") });
    await page.locator("#rossko-logout-button").click();
    await section.waitFor({ state: "hidden" });
    assert.equal(await section.locator('[name="contactPhone"]').inputValue(), "");
    assert.equal(settings, null);
  }, { allSuppliers: true, rosskoAuthorized: false, reducedMotion: "reduce", rosskoSettings: {
    get: async () => ({ choices, settings, persistent: true }),
    save: async (value) => { saves++; settings = value; return { choices, settings, persistent: true }; },
    logout: () => { settings = null; },
  } });
});

test("Rossko settings preserve a failed draft, retry loading and explain memory-only saves", async () => {
  const choices = { companies: [{ id: "buyer", label: "Тестовый покупатель" }],
    deliveries: [{ id: "delivery", addressId: "address", label: "Тестовый адрес" }], payments: [{ id: "bank", label: "Через банк" }] };
  let loadFails = true;
  let saveFails = true;
  let settings = null;
  await withCartPage(async (page) => {
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-suppliers").click();
    const section = page.locator("#rossko-order-settings");
    await section.locator("summary").click();
    await page.waitForFunction(() => document.querySelector("#rossko-order-settings [role=status]").textContent.includes("Тестовая ошибка загрузки"));
    assert.equal(await section.locator("fieldset").evaluate((node) => node.disabled), true);
    loadFails = false;
    await section.locator("#rossko-order-reload").click();
    await section.locator("fieldset:not(:disabled)").waitFor();
    await section.locator('[name="contactName"]').fill("Тестовый контакт");
    await section.locator('[name="contactPhone"]').fill("+70000000000");
    await section.locator('button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector("#rossko-order-settings [role=status]").textContent.includes("Тестовая ошибка сохранения"));
    assert.equal(await section.locator('[name="contactName"]').inputValue(), "Тестовый контакт");
    assert.equal(settings, null);
    saveFails = false;
    await section.locator('button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector("#rossko-order-settings [role=status]").textContent.includes("до перезапуска сервера"));
    assert.equal(settings.contactPhone, "+70000000000");
  }, { allSuppliers: true, reducedMotion: "reduce", rosskoSettings: {
    get: async () => { if (loadFails) throw new CartError("Тестовая ошибка загрузки", 502); return { choices, settings, persistent: false }; },
    save: async (value) => { if (saveFails) throw new CartError("Тестовая ошибка сохранения", 502); settings = value; return { choices, settings, persistent: false }; },
  } });
});

test("opening refresh greys only missing goods and allows only their removal without rechecking available goods", async () => {
  await withCartPage(async (page, { refreshCalls, orderCalls }) => {
    for (const [button, count] of [[page.locator("#results-body .cart-offer-button").first(), "1"],
      [page.locator("#results-body tr").filter({ hasText: "MISSING" }).locator(".cart-offer-button"), "2"]]) {
      await button.click();
      await page.waitForFunction((count) => document.querySelector("#cart-badge").textContent === count, count);
    }
    await page.locator("#cart-toggle").click();
    await page.locator("#cart-items tr.is-unavailable").waitFor();
    await page.locator("#cart-refresh-overlay").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
    assert.equal(await page.locator("#cart-items .cart-item-check").count(), 1);
    const available = page.locator('#cart-items tr[data-cart-item-id]').filter({ hasText: "A1" });
    const missing = page.locator('#cart-items tr[data-cart-item-id]').filter({ hasText: "MISSING" });
    // Exercise Bootstrap's cell backgrounds and inset overlay even with the CDN blocked.
    await page.addStyleTag({ content: ".table > :not(caption) > * > * { background-color: #fff; box-shadow: inset 0 0 0 9999px #fff; }" });
    const assertGreyRow = async () => {
      assert.equal(await missing.evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(240, 242, 244)");
      const cells = await missing.locator("td").evaluateAll((nodes) => nodes.map((node) => {
        const style = getComputedStyle(node);
        return { background: style.backgroundColor, shadow: style.boxShadow };
      }));
      for (const cell of cells) assert.deepEqual(cell, { background: "rgba(0, 0, 0, 0)", shadow: "none" });
    };
    assert.equal(await missing.locator(".cart-item-select").isDisabled(), true);
    assert.equal(await missing.locator(".cart-quantity").isDisabled(), true);
    assert.equal(await missing.locator(".cart-remove").isEnabled(), true);
    assert.equal(await missing.locator(".cart-item-name").evaluate((node) => getComputedStyle(node).opacity), "0.5");
    await assertGreyRow();
    await missing.hover();
    await assertGreyRow();
    assert.equal(await available.locator(".cart-quantity").isEnabled(), true);
    assert.equal(await page.locator("#cart-status").textContent(), "");
    assert.doesNotMatch(await page.locator("#cart-items").textContent(), /Прежние данные|Перед заказом проверим/);
    await page.locator("#cart-select-all").check();
    assert.equal(await page.locator("#cart-items .cart-item-select:checked").count(), 1);
    await openCheckout(page);
    assert.deepEqual(refreshCalls.map((lines) => lines.map((line) => line.result.article)), [["A1", "MISSING"]]);
    assert.equal(await page.locator(".cart-order-table tbody tr").count(), 1);
    await page.locator("#cart-order-cancel").click();
    assert.equal(await available.locator(".cart-item-check").count(), 0);
    assert.equal(await missing.locator(".cart-item-check").count(), 1);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "cart-missing-grey.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await assertGreyRow();
    assert.equal(await missing.locator(".cart-remove").isEnabled(), true);
    assert.equal(await missing.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), true);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "cart-missing-grey-mobile.png") });
    await missing.locator(".cart-remove").click();
    await page.waitForFunction(() => document.querySelectorAll("#cart-items tr.is-unavailable").length === 0);
    const checks = refreshCalls.length;
    await page.locator("#cart-tab-armtek").click();
    await openCheckout(page);
    assert.equal(refreshCalls.length, checks, "verified ids remain valid when changing the supplier tab");
    await page.locator("#cart-order-accept").click();
    await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
    assert.deepEqual(orderCalls.flat().map((line) => line.result.article), ["A1"]);
    await page.locator("#cart-order-cancel").click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 0);
  }, { reducedMotion: "reduce", extraOffers: [offer("armtek", 4, { supplier: "armtek", keyzak: "MISSING" }, { article: "MISSING" })],
    refresh: async (lines) => {
      return lines.map((line) => ({ ...structuredClone(line), ...(line.result.article === "MISSING"
        ? { refreshIssue: { reason: "not_found", message: "Товара больше нет у поставщика." } } : {}) }));
    } });
});

test("an entirely missing cart stays delete-only and can be cleared", async () => {
  await withCartPage(async (page, { orderCalls }) => {
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await page.locator("#cart-items tr.is-unavailable").waitFor();
    await page.locator("#cart-refresh-overlay").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#cart-select-all").isDisabled(), true);
    assert.equal(await page.locator("#cart-checkout").isDisabled(), true);
    await page.locator("#cart-items .cart-remove").click();
    await page.waitForFunction(() => !document.querySelector("#cart-items tr[data-cart-item-id]"));
    assert.deepEqual(orderCalls, []);
  }, { reducedMotion: "reduce", refresh: async (lines) => lines.map((line) => ({ ...line,
    refreshIssue: { reason: "not_found", message: "Товара больше нет у поставщика." } })) });
});

test("a failed cart refresh restores controls and shows a safe error", async () => {
  await withCartPage(async (page) => {
    await page.locator("#results-body .cart-offer-button").first().click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-status").textContent.includes("Обновление временно недоступно"));
    assert.equal(await page.locator("#cart-refresh-overlay").isVisible(), false);
    assert.equal(await page.locator("#cart-tabs").evaluate((element) => element.inert), false);
    await page.locator("#cart-close").click();
    assert.equal(await page.locator("#cart-modal").isVisible(), false);
  }, { refreshGate: () => { throw new CartError("Обновление временно недоступно", 503); } });
});

test("checkout also shows the blocking refresh state when cart data became stale", async () => {
  let release;
  let refreshCount = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  try {
    await withCartPage(async (page, { refreshCalls }) => {
      await page.locator("#results-body .cart-offer-button").first().click();
      await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
      await page.locator("#cart-toggle").click();
      await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay").hidden);
      assert.equal(refreshCalls.length, 1);
      await page.locator("#cart-select-all").check();
      await page.locator("#cart-items .cart-quantity").fill("2");
      await page.locator("#cart-items .cart-quantity").press("Tab");
      await page.waitForFunction(() => document.querySelector("#cart-summary").textContent.includes("2 шт."));
      assert.equal(refreshCalls.length, 1, "changing quantity within the verified stock does not request the supplier again");
      await page.clock.install();
      await page.clock.fastForward(111_000);
      await page.locator("#cart-checkout").click();
      await page.locator("#cart-refresh-overlay").waitFor({ state: "visible" });
      assert.equal(await page.locator("#cart-tabs").evaluate((element) => element.inert), true);
      assert.equal(refreshCalls.length, 2);
      release();
      await page.locator("#cart-order-confirm").waitFor({ state: "visible" });
      assert.equal(await page.locator("#cart-refresh-overlay").isVisible(), false);
    }, { refreshGate: () => ++refreshCount === 2 ? gate : undefined });
  } finally { release(); }
});

test("checkout blocks duplicate submission and Escape while the real request is pending", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  try {
    await withCartPage(async (page, { orderCalls }) => {
      await page.locator("#results-body .cart-offer-button").first().click();
      await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
      await page.locator("#cart-toggle").click();
      await openCheckout(page);
      await page.locator("#cart-order-accept").click();
      await page.waitForFunction(() => document.querySelector("#cart-order-status").textContent === "Отправляем заказ поставщикам…");
      assert.equal(await page.locator("#cart-order-accept").isDisabled(), true);
      assert.equal(await page.locator("#cart-order-cancel").isDisabled(), true);
      await page.locator("#cart-order-accept").evaluate((node) => node.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("#cart-order-confirm").isVisible(), true);
      release();
      await page.waitForFunction(() => document.querySelector("#cart-order-confirm").classList.contains("is-success"));
      assert.equal(orderCalls.length, 1);
    }, { reducedMotion: "reduce", testGate: () => gate });
  } finally { release(); }
});

test("order history shows one PartKOM list and supplier tabs without rendering supplier HTML", async () => {
  const calls = [];
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator(".history-card").waitFor();
    assert.match(await page.locator(".history-card__header").innerText(), /Заказ № ORDER-1/);
    assert.match(await page.locator(".history-card").innerText(), /В работе/);
    assert.equal(await page.locator(".history-card__ordered strong").innerText(), "15.10.2026 12:30");
    assert.equal(await page.locator(".history-card tbody td").nth(1).locator("strong").innerText(), "20.10.2026");
    assert.equal(await page.locator(".history-card img").count(), 0);
    assert.equal(await page.evaluate(() => window.historyXss), undefined);
    assert.equal(await page.locator("#history-archive, #history-current").count(), 0);
    await page.locator("#history-reload").click();
    await page.locator(".history-card").waitFor();
    await page.locator("#history-tab-rossko").click();
    await page.waitForFunction(() => document.querySelector("#history-results").textContent.includes("В выбранной истории Rossko заказов нет"));
    assert.equal(await page.locator("#history-toolbar").isVisible(), true);
    assert.equal(await page.locator("#history-archive").count(), 0);
    await page.locator("#history-tab-part-kom").click();
    await page.locator(".history-card").waitFor();
    await page.locator("#history-close").click();
    assert.equal(await page.locator("#history-toggle").evaluate((node) => node === document.activeElement), true);
    // Initial background check, opening, reload, and returning to PartKOM all use the current history.
    assert.deepEqual(calls, [false, false, false, false]);
  }, { partKomOrderHistory: async (archive) => {
    calls.push(archive);
    return { orders: archive ? [] : [{ number: "ORDER-1", date: "2026-10-15 12:30:00", items: [{ article: "A1",
      brand: "TEST", title: "<img src=x onerror=window.historyXss=1>", quantity: 2, price: 100,
      status: "В работе", fulfillment: "processing", expectedDate: "2026-10-20", guaranteedDate: null, warehouse: "Склад" }] }], limited: false };
  } });
});

test("history supplier tabs show common filters without explanatory notes and query Armtek by date", async () => {
  const calls = [];
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    for (const [supplier, name] of [["armtek", "Armtek"], ["forum-auto", "Forum Auto"], ["rossko", "Rossko"]]) {
      await page.locator(`#history-tab-${supplier}`).click();
      await page.waitForFunction((name) => document.querySelector(".history-card__identity > small:first-child")?.textContent === name, name);
      assert.equal(await page.locator("#history-current, #history-archive").count(), 0);
      assert.equal(await page.locator("#history-period").isVisible(), true);
      assert.equal(await page.locator("#history-status-tabs").isVisible(), true);
      assert.equal(await page.locator("#history-reset").isVisible(), false);
      assert.equal(await page.locator("#history-status, #history-toolbar [type=submit]").count(), 0);
      assert.equal(await page.locator("#history-scope, .history-limit").count(), 0);
      assert.match(await page.locator(".history-card").innerText(), new RegExp(`Заказ № ${supplier}-1`));
      assert.equal(await page.locator(".history-card__ordered strong").innerText(), "15.10.2026 12:30");
      assert.equal(await page.locator(".history-card tbody td").nth(1).locator("strong").innerText(), "20.10.2026");
      assert.doesNotMatch(await page.locator(".history-card").innerText(), /Желаемая дата/);
      assert.equal(await page.locator(".history-card img").count(), 0);
      assert.equal(await page.evaluate(() => window.historyXss), undefined);
      if (supplier === "armtek") {
        await page.locator("#history-from").fill("2026-10-01");
        await page.locator("#history-to").fill("2026-10-15");
        await page.waitForFunction(() => document.querySelector(".history-card") !== null);
        assert.deepEqual(calls.at(-1), { supplier: "armtek", from: "2026-10-01", to: "2026-10-15" });
        const previousCalls = calls.length;
        await page.locator("#history-from").fill("2026-01-01");
        await page.locator(".history-message.is-error").waitFor();
        assert.match(await page.locator("#history-results").innerText(), /не более 93 дней/);
        assert.equal(calls.length, previousCalls);
      }
      if (supplier === "rossko") {
        assert.equal(await page.locator(".history-card__total").count(), 1);
        assert.match(await page.locator(".history-card__total-note").innerText(), /По показанным позициям/);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#history-tab-armtek").click();
    assert.equal(await page.locator("#history-toolbar").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  }, { fixedTime: "2026-10-15T12:00:00Z", supplierOrderHistory: async (query) => {
    calls.push(query);
    return { orders: [{ number: `${query.supplier}-1`, date: "2026-10-15 12:30:00", items: [{ article: "A1", brand: "TEST",
      title: "<img src=x onerror=window.historyXss=1>", quantity: 1.5, price: 100, status: "В работе", fulfillment: "processing",
      expectedDate: "2026-10-20", guaranteedDate: null, warehouse: null }] }], limited: query.supplier === "rossko" };
  } });
});

test("history filters all suppliers by inclusive order dates and any item status, restores tabs and resets", async () => {
  const calls = [];
  const order = (number, date, states = ["cancelled"]) => ({ number, date, items: states.map((fulfillment) => ({
    article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: 100, status: null, fulfillment,
    expectedDate: "2026-12-01", guaranteedDate: null, warehouse: null,
  })) });
  const history = { limited: true, orders: [
    order("START-MIXED", "2026-10-15 00:00:00", ["processing", "cancelled", "delivered"]),
    order("END", "2026-10-16 23:59:59"), order("BEFORE", "2026-10-14 23:59:59"),
    order("AFTER", "2026-10-17 00:00:00"), order("UNDATED", null), order("INVALID-DATE", "2026-02-30"),
    order("TRANSIT", "2026-10-15", ["in_transit"]), order("READY", "2026-10-16", ["ready"]),
  ] };
  await withCartPage(async (page) => {
    const headings = (numbers) => numbers.map((number) => `Заказ № ${number}`);
    const shown = async (numbers) => {
      await page.waitForFunction((expected) => JSON.stringify([...document.querySelectorAll(".history-card h3")]
        .map((node) => node.textContent)) === JSON.stringify(expected), headings(numbers));
    };
    await page.locator("#history-toggle").click();
    for (const [supplier, name] of [["part-kom", "PartKOM"], ["armtek", "Armtek"], ["forum-auto", "Forum Auto"], ["rossko", "Rossko"]]) {
      if (supplier !== "part-kom") await page.locator(`#history-tab-${supplier}`).click();
      await page.waitForFunction((name) => document.querySelector(".history-card__identity > small:first-child")?.textContent === name, name);
      assert.equal(await page.locator("#history-status-tabs [role=tab]").count(), 6);
      assert.equal(await page.locator("#history-status-attention").count(), 0);
      assert.equal(await page.locator("#history-scope, .history-limit").count(), 0);
      assert.doesNotMatch(await page.locator("#history-results").innerText(), /Показана ограниченная|не более 93|Активные заказы|Последние 500|Для полной истории/);
      const toolbar = await page.locator("#history-toolbar").boundingBox();
      const firstCard = await page.locator(".history-card").first().boundingBox();
      assert.ok(toolbar.y + toolbar.height <= firstCard.y);
      await page.locator("#history-from").fill("2026-10-15");
      await page.locator("#history-to").fill("2026-10-16");
      await page.locator("#history-status-cancelled").click();
      await shown(["END", "START-MIXED"]);
      assert.equal(await page.locator(".history-card").filter({ has: page.locator("h3", { hasText: "START-MIXED" }) }).locator("tbody tr").count(), 3);
      assert.equal(await page.locator(".history-card__total").count(), 2);
      const supplierCall = calls.findLast((call) => call.supplier === supplier);
      if (supplier === "armtek") assert.deepEqual(supplierCall, { supplier, from: "2026-10-15", to: "2026-10-16" });
      else assert.deepEqual(supplierCall, { supplier });
      const beforeStatus = calls.length;
      await page.locator("#history-status-active").click();
      await shown(["READY", "START-MIXED", "TRANSIT"]);
      await page.locator("#history-status-returned").click();
      await page.waitForFunction(() => document.querySelector("#history-results").textContent.includes("По выбранным фильтрам заказов нет"));
      assert.equal(calls.length, beforeStatus);
      await page.locator("#history-reset").click();
      await page.locator(".history-card").first().waitFor();
      assert.equal(await page.locator("#history-status-all").getAttribute("aria-selected"), "true");
      assert.equal(await page.locator("#history-reset").isVisible(), false);
      assert.equal(await page.locator("#history-from").inputValue(), supplier === "armtek" ? "2026-09-16" : "");
      assert.equal(await page.locator("#history-to").inputValue(), supplier === "armtek" ? "2026-10-15" : "");
      assert.equal(await page.locator(".history-card h3", { hasText: "UNDATED" }).count(), supplier === "armtek" ? 0 : 1);
      await page.locator("#history-from").fill("2026-10-17");
      await page.locator("#history-to").fill("2026-10-15");
      const beforeInvalid = calls.length;
      await page.locator(".history-message.is-error").waitFor();
      assert.match(await page.locator("#history-results").innerText(), /начала не должна быть позже/);
      assert.equal(calls.length, beforeInvalid);
      await page.locator("#history-from").fill("10000-10-15");
      await page.waitForFunction(() => document.querySelector("#history-results").textContent.includes("Укажите корректные даты"));
      assert.equal(calls.length, beforeInvalid);
      await page.locator("#history-reset").click();
      await page.locator(".history-card").first().waitFor();
      if (supplier !== "armtek") {
        await page.locator("#history-status-cancelled").click();
        await page.locator("#history-from").fill("2026-10-16");
        await shown(["AFTER", "END"]);
        await page.locator("#history-from").fill("");
        await page.locator("#history-to").fill("2026-10-15");
        await shown(["START-MIXED", "BEFORE"]);
      }
    }
    await page.locator("#history-tab-part-kom").click();
    await page.locator(".history-card").first().waitFor();
    assert.equal(await page.locator("#history-to").inputValue(), "2026-10-15");
    assert.equal(await page.locator("#history-status-cancelled").getAttribute("aria-selected"), "true");
    assert.deepEqual(await page.locator(".history-card h3").allTextContents(), headings(["START-MIXED", "BEFORE"]));
    for (const width of [800, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.locator("#history-toolbar").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
      assert.equal(await page.locator("#history-modal").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    }
  }, { fixedTime: "2026-10-15T12:00:00Z", partKomOrderHistory: async () => { calls.push({ supplier: "part-kom" }); return history; },
    supplierOrderHistory: async (query) => { calls.push(query); return history; } });
});

test("Forum Auto empty active history opens and reloads without history or cancellation errors", async () => {
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-forum-auto").click();
    const loaded = () => page.waitForFunction(() => document.querySelector("#history-cancellation-error").hidden
      && document.querySelector("#history-results .history-message:not(.is-error)")?.textContent.includes("заказов нет"));
    await loaded();
    const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/order-history/forum-auto");
    await page.locator("#history-reload").click();
    assert.equal((await refreshed).status(), 200);
    await loaded();
    assert.equal(await page.locator(".history-card, .history-message.is-error").count(), 0);
    assert.equal(await page.locator("#history-cancellation-retry").count(), 0);
  }, { allSuppliers: true, supplierOrderHistory: async (query, signal) => query.supplier === "forum-auto"
    ? listForumAutoOrderHistory({ login: "fixture", password: "fixture" }, signal, async (method) => parseForumAutoApiResponse({
      status: 200, contentType: "application/json", body: '{"errors":{"FaultCode":26,"FaultString":"private upstream text"}}',
    }, method)) : { orders: [], limited: false } });
});

test("Forum Auto history retains the order ID through document and status changes and searches both references", async () => {
  const row = { did: 123, nr: null, dtc: "17.10.2026 12:30:00", statusId: 30, status: "Подтвержден",
    arTovs: [{ nr: "A1", brand: "TEST", tovname: "Фильтр", k1: 2, k3: 0, price: 100 }] };
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-forum-auto").click();
    const loaded = () => page.waitForFunction(() => !document.querySelector(".history-loading")
      && document.querySelector(".history-card__identity > small:first-child")?.textContent === "Forum Auto");
    await loaded();
    assert.equal(await page.locator(".history-card h3").textContent(), "Заказ № 123");
    assert.equal(await page.locator(".history-document-number").count(), 0);
    for (const document of ["DOC-1", "DOC-2 <img src=x onerror=window.docXss=1>"]) {
      Object.assign(row, { nr: document, statusId: 50, status: "На комплектации" });
      await page.locator("#history-reload").click(); await loaded();
      assert.equal(await page.locator(".history-card").count(), 1);
      assert.equal(await page.locator(".history-card h3").textContent(), "Заказ № 123");
      assert.equal(await page.locator(".history-document-number").textContent(), `Документ № ${document}`);
      assert.equal(await page.locator(".history-card__states").textContent(), "◷В обработке");
      assert.equal(await page.locator(".history-document-number img").count(), 0);
      assert.equal(await page.evaluate(() => window.docXss), undefined);
      for (const query of [document, "123"]) {
        await page.locator("#history-search").fill(query);
        assert.equal(await page.locator(".history-card").count(), 1);
      }
      await page.locator("#history-search").fill("");
    }
  }, { allSuppliers: true, fixedTime: "2026-10-17T12:00:00Z",
    supplierOrderHistory: async (query) => query.supplier === "forum-auto" ? parseForumAutoOrderHistory([row]) : { orders: [], limited: false } });
});

test("history search filters loaded orders by number and parts across supplier views without new requests", async () => {
  const calls = [];
  const part = (article, brand, title, fulfillment = "in_transit") => ({ article, brand, title, fulfillment, quantity: 1, price: 100,
    status: null, expectedDate: null, guaranteedDate: null, warehouse: null });
  const history = (supplier) => ({ limited: false, orders: [
    { number: `${supplier}-ORDER-42`, date: "2026-10-17", items: [part("7031410", "REINZ", "Герметик серый"), part("BM0246", "BELMAG", "Стойка стабилизатора", "ready")] },
    { number: `${supplier}-OTHER`, date: "2026-10-16", items: [part("OTHER", "ELRING", "Прокладка", "delivered")] },
    { number: `${supplier}-OLD`, date: "2026-10-10", items: [part("OLD", "ELRING", "Герметик старый")] },
  ] });
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    const search = page.getByRole("searchbox", { name: "Поиск в истории заказов", exact: true });
    const shown = async (count) => page.waitForFunction((count) => document.querySelectorAll(".history-card").length === count
      && !document.querySelector(".history-loading"), count);
    for (const supplier of ["all", "part-kom", "armtek", "forum-auto", "rossko", "autopiter"]) {
      await page.locator(`#history-tab-${supplier}`).click();
      assert.equal(await search.inputValue(), "");
      await shown(supplier === "all" ? 15 : 3);
      const before = calls.length;
      for (const query of ["order-42", "7031410", "bm0246", "rEiNz", "  СеРыЙ   ГЕРМЕТИК  "]) {
        await search.fill(query); await shown(supplier === "all" ? 5 : 1);
        assert.equal(await page.locator(".history-card").first().locator("tbody tr").count(), 2, "a matching part keeps the full order and total visible");
      }
      await search.fill(".*"); await shown(0);
      assert.match(await page.locator("#history-results").textContent(), /По выбранным фильтрам заказов нет/);
      await search.fill("bm0246"); await search.press("Enter"); await shown(supplier === "all" ? 5 : 1);
      assert.equal(calls.length, before, "typing and Enter must not request supplier history");
    }
    await page.locator("#history-tab-all").click();
    assert.equal(await search.inputValue(), "bm0246", "each supplier view restores its own search");
    await shown(5);
    await page.locator("#history-reload").click(); await shown(5);
    assert.equal(await search.inputValue(), "bm0246");
    await search.fill("ПРОКЛАДКА"); await shown(5);
    await page.locator("#history-status-active").click(); await shown(0);
    await page.locator("#history-status-delivered").click(); await shown(5);
    await page.locator("#history-from").fill("2026-10-17"); await shown(0);
    await page.locator("#history-reset").click(); await shown(15);
    assert.equal(await search.inputValue(), "");
    assert.equal(await page.locator("#history-reset").isVisible(), false);
    await search.fill("7031410"); await shown(5);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "history-search-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    const input = await search.boundingBox(); assert.ok(input.x >= 0 && input.x + input.width <= 390);
    assert.equal(await page.locator("#history-toolbar").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "history-search-mobile.png") });
  }, { fixedTime: "2026-10-18T12:00:00Z", allSuppliers: true,
    partKomOrderHistory: async () => { calls.push("part-kom"); return history("part-kom"); },
    supplierOrderHistory: async (query) => { calls.push(query.supplier); return history(query.supplier); } });
});

test("history search ignores article punctuation symbols, batches large lists and avoids redundant imported checks", async () => {
  const part = (article, brand, title, fulfillment = "processing") => ({
    article, brand, title, fulfillment, quantity: 1, price: 2406,
    status: "Обработка заказа", expectedDate: null, guaranteedDate: null, warehouse: "Нижний Новгород",
  });
  const makeSupplierHistory = (supplier, count) => ({
    limited: false,
    orders: Array.from({ length: count }, (_, index) => {
      const day = String(1 + (index % 17)).padStart(2, "0");
      if (supplier === "autopiter" && index === count - 1) {
        return { number: "96159213", date: "2026-10-01 08:40", items: [part("316300376962010", "Уаз", "Блок управления уаз 3163 патриот")] };
      }
      if (supplier === "part-kom" && index === count - 1) {
        return { number: "PK-DASHED", date: "2026-10-01 08:30", items: [part("W 712/95-00", "MANN-FILTER", "Фильтр масляный")] };
      }
      return {
        number: `${supplier.toUpperCase()}-${1000 + index}`,
        date: `2026-10-${day} 10:${String(index % 60).padStart(2, "0")}`,
        items: [part(`ART-${index}`, "BOSCH", `Тестовая запчасть ${index}`)],
      };
    }),
  });
  const datasets = new Map(["part-kom", "armtek", "forum-auto", "rossko", "autopiter"].map((supplier) => [supplier, makeSupplierHistory(supplier, 25)]));
  let importedCheckCalls = 0;
  await withCartPage(async (page) => {
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/order-history/imported-orders/check") importedCheckCalls++;
    });
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 60);
    assert.match(await page.locator(".history-more__count").textContent(), /Показано 60 из 125 заказов/);
    await page.locator(".history-more__button").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 120);
    assert.match(await page.locator(".history-more__count").textContent(), /Показано 120 из 125 заказов/);

    const search = page.getByRole("searchbox", { name: "Поиск в истории заказов", exact: true });
    for (const query of ["3163003769620-10", "3163-00-3769620-10", "316300 3769620 - 10", "УАЗ 3163003769620-10", "316300376962010"]) {
      await search.fill(query);
      assert.equal(await page.locator(".history-card").count(), 1, `expected "${query}" to match the UAZ order`);
      assert.equal(await page.locator(".history-card h3").textContent(), "Заказ № 96159213");
    }
    for (const query of ["W7129500", "w712-95", "w 712 / 95"]) {
      await search.fill(query);
      assert.equal(await page.locator(".history-card").count(), 1, `expected "${query}" to match dashed article`);
      assert.equal(await page.locator(".history-card h3").textContent(), "Заказ № PK-DASHED");
    }

    await page.waitForTimeout(80);
    const checksAfterReveal = importedCheckCalls;
    for (const query of ["3163003769620-10", "316300376962010", "W7129500", "", "ART", ""]) {
      await search.fill(query);
    }
    await page.locator("#history-bulk-import").click();
    assert.equal(await page.locator(".history-card__select input[type='checkbox']").count(), 60);
    await page.locator(".history-card__select input[type='checkbox']").first().check();
    assert.equal(await page.locator("#history-bulk-count").textContent(), "Выбрано заказов: 1");
    await page.locator("#history-bulk-clear").click();
    assert.equal(await page.locator("#history-bulk-count").textContent(), "Выбрано заказов: 0");
    await page.locator("#history-bulk-cancel").click();
    await page.waitForTimeout(80);
    assert.equal(importedCheckCalls, checksAfterReveal, "re-searching cached orders and toggling bulk mode must not re-check imported status");

    await page.setViewportSize({ width: 390, height: 844 });
    await assertMobileDialogFits(page, "#history-modal");
  }, {
    fixedTime: "2026-10-18T12:00:00Z", allSuppliers: true, autopiter: true,
    partKomOrderHistory: async () => datasets.get("part-kom"),
    supplierOrderHistory: async (query) => datasets.get(query.supplier),
  });
});

test("history clears stale Armtek warning after recovery and reuses loaded tab payloads until reload", async () => {
  let armtekCalls = 0;
  let failArmtek = true;
  const armtekHistory = {
    limited: false,
    orders: [{
      number: "0498977919",
      date: "2026-10-18 09:00",
      items: [{
        article: "BM FA 2201", brand: "BIG FILTER", title: "Фильтр воздушный",
        fulfillment: "in_transit", quantity: 1, price: 491, status: "В работе",
        expectedDate: "2026-10-19", guaranteedDate: null, warehouse: null,
      }],
    }],
  };
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => document.querySelector("#history-cancellation-error").textContent.includes("Не удалось проверить: Armtek"));
    failArmtek = false;
    const callsBeforeArmtek = armtekCalls;
    await page.locator("#history-tab-armtek").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 1);
    assert.equal(armtekCalls, callsBeforeArmtek + 1);
    assert.equal(await page.locator("#history-cancellation-error").isHidden(), true, "successful Armtek load clears stale unchecked warning");

    // Switching to All and back to Armtek reuses the already loaded session payload without hitting Armtek again.
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 1);
    await page.locator("#history-tab-armtek").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 1);
    assert.equal(armtekCalls, callsBeforeArmtek + 1, "tab switching in an open modal must reuse loaded Armtek history");

    // Explicit reload fetches fresh data from Armtek.
    await page.locator("#history-reload").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 1);
    assert.equal(armtekCalls, callsBeforeArmtek + 2, "explicit reload must request fresh Armtek history");
  }, {
    fixedTime: "2026-10-18T12:00:00Z", allSuppliers: true, autopiter: true,
    partKomOrderHistory: async () => ({ limited: false, orders: [] }),
    supplierOrderHistory: async (query) => {
      if (query.supplier !== "armtek") return { limited: false, orders: [] };
      armtekCalls++;
      if (failArmtek) throw new SupplierIntegrationError("fixture 502", { diagnosticCode: "armtek_http_502" });
      return armtekHistory;
    },
  });
});

test("arriving today tab uses local delivery dates, excludes finished items and works across suppliers", async () => {
  const calls = [];
  const item = (expectedDate, fulfillment = "in_transit", guaranteedDate = null) => ({
    article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: 100, status: null, fulfillment,
    expectedDate, guaranteedDate, warehouse: null,
  });
  const order = (number, items, date = "2026-10-14 12:30:00") => ({ number, date, items });
  const history = { limited: false, orders: [
    order("EARLY", [item("2026-10-15 00:10:00", "processing")], "2026-10-13 12:30:00"),
    order("TRANSIT", [item("2026-10-15")]), order("READY", [item("2026-10-15T23:59:59", "ready")]),
    order("PARTIAL", [item("2026-10-15 12:00", "partial")]), order("UNKNOWN", [item("2026-10-15", "unknown")]),
    order("MIXED", [item("2026-10-15"), item("2026-10-15", "delivered")]),
    order("YESTERDAY", [item("2026-10-14")]), order("TOMORROW", [item("2026-10-16")]),
    order("NO-DATE", [item(null, "in_transit", "2026-10-15")]),
    order("INVALID", [item("2026-10-15T25:61:00"), item("2026-10-15 invalid")]),
    order("FINISHED", ["delivered", "cancelled", "returned"].map((state) => item("2026-10-15", state))),
    order("MISMATCH", [item("2026-10-15", "delivered"), item("2026-10-16", "processing")]),
  ] };
  await withCartPage(async (page) => {
    const expected = ["TRANSIT", "READY", "PARTIAL", "UNKNOWN", "MIXED", "EARLY"];
    const shown = async (numbers) => page.waitForFunction((expected) => JSON.stringify([...document.querySelectorAll(".history-card h3")]
      .map((node) => node.textContent)) === JSON.stringify(expected), numbers.map((number) => `Заказ № ${number}`));
    await page.locator("#history-toggle").click();
    assert.equal(await page.locator("#history-status-today").textContent(), "Придут сегодня");
    for (const [supplier, name] of [["part-kom", "PartKOM"], ["armtek", "Armtek"], ["forum-auto", "Forum Auto"], ["rossko", "Rossko"]]) {
      if (supplier !== "part-kom") await page.locator(`#history-tab-${supplier}`).click();
      await page.waitForFunction((name) => !document.querySelector(".history-loading")
        && document.querySelector(".history-card__identity > small:first-child")?.textContent === name, name);
      const before = calls.length;
      await page.locator("#history-status-today").click();
      await shown(expected);
      assert.equal(await page.locator("#history-status-today").getAttribute("aria-selected"), "true");
      assert.equal(await page.locator("#history-reset").isVisible(), true);
      assert.equal(await page.locator(".history-card").filter({ has: page.locator("h3", { hasText: "MIXED" }) }).locator("tbody tr").count(), 2);
      assert.equal(calls.length, before);
    }
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 60);
    const before = calls.length;
    await page.locator("#history-status-today").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 30);
    for (const name of ["PartKOM", "Armtek", "Forum Auto", "Rossko", "Автопитер"]) {
      assert.equal(await page.locator(".history-card__identity > small:first-child", { hasText: new RegExp(`^${name}$`) }).count(), 6);
    }
    assert.equal(calls.length, before);
    if (process.env.HISTORY_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.HISTORY_SCREENSHOT_DIR, "history-today-desktop.png") });
    await page.locator("#history-from").fill("2026-10-14");
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 25);
    assert.equal(await page.locator(".history-card h3", { hasText: "EARLY" }).count(), 0);
    await page.locator("#history-reset").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 60);
    assert.equal(await page.locator("#history-reset").isVisible(), false);
    assert.equal(await page.locator("#history-status-all").getAttribute("aria-selected"), "true");
    await page.locator("#history-tab-part-kom").click();
    await shown(expected);
    await page.clock.setFixedTime(new Date("2026-10-15T22:00:00Z"));
    await page.locator("#history-status-today").click();
    await shown(["TOMORROW", "MISMATCH"]);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator("#history-status-tabs").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    if (process.env.HISTORY_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.HISTORY_SCREENSHOT_DIR, "history-today-mobile.png") });
  }, { fixedTime: "2026-10-14T22:00:00Z", timezoneId: "Asia/Dubai",
    partKomOrderHistory: async () => { calls.push({ supplier: "part-kom" }); return history; },
    supplierOrderHistory: async (query) => { calls.push(query); return history; } });
});

test("Autopiter history uses shared filters, cancellation notices, all suppliers and one opening request", async () => {
  const calls = [];
  const detailError = "Ошибка GetFullInvoiceOrder — выданное количество (GetCount) превышает заказанное (OrderCount).";
  const order = (number, status, received) => parseAutopiterInvoiceItems({ number, date: "2026-11-12 12:30:00", quantity: 5 },
    parseSupplierXml(`<rows><OrderInformationItemModel><Id>1</Id><Number>A1</Number><CatalogName>TEST</CatalogName>
      <Name>Фильтр &lt;img src=x onerror=window.autopiterXss=1&gt;</Name><OrderCount>5</OrderCount><GetCount>${received}</GetCount>
      <Price>100</Price><Status><Id>${status}</Id><Name>Статус поставщика</Name></Status><DeliveryDate>2026-11-14T00:00:00</DeliveryDate>
      </OrderInformationItemModel></rows>`).children);
  const glass = (id, article, price, status, caption) => `<OrderInformationItemModel><Id>${id}</Id>
    <CatalogName>Xyg</CatalogName>${article ? `<Number>${article}</Number>` : ""}<Name>Стекло лобовое</Name>
    <OrderCount>1</OrderCount><GetCount>0</GetCount><Price>${price}</Price>
    <Status><Id>${status}</Id><Name>${caption}</Name></Status></OrderInformationItemModel>`;
  const returnedGlass = parseAutopiterInvoiceItems({ number: "10003", date: "2026-11-12 12:30:00", quantity: 1 },
    parseSupplierXml(`<rows>${glass(30, "GLASS-1", 11521.85, 128, "Зачтено клиенту")}
      ${glass(31, "", 7610, 1309, "Отправлено в г.Москва")}</rows>`).children);
  const history = { orders: [order("10001", 9, 2), order("10002", 1546, 0), returnedGlass], limited: false };
  const withoutArticle = { ...history.orders[1], number: "10004", items: [{ ...history.orders[1].items[0], article: "", title: "Позиция без номера детали" }] };
  const position = history.orders[1].items[0];
  const repeatedId = { ...history.orders[1], number: "10005", items: [position, { ...position, article: "B2", title: "Другая позиция счёта" }] };
  const repeatedDisk = `<OrderInformationItemModel><Id>20</Id><Number>GD0366</Number><CatalogName>Ctr</CatalogName>
    <Name>Диск тормозной</Name><OrderCount>2</OrderCount><GetCount>0</GetCount><Price>1842</Price>
    <Status><Id>677</Id><Name>Транзит г. Москва</Name></Status></OrderInformationItemModel>`;
  const diskOrder = parseAutopiterInvoiceItems({ number: "10006", date: "2026-11-12 08:11:00", quantity: 2 },
    parseSupplierXml(`<rows>${repeatedDisk}${repeatedDisk}</rows>`).children);
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-autopiter").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 3);
    assert.equal(await page.locator("#history-from").inputValue(), "2026-10-14");
    assert.equal(await page.locator("#history-to").inputValue(), "2026-11-12");
    assert.ok(calls.some((query) => query.from === "2026-10-14" && query.to === "2026-11-12"));
    assert.equal(await page.locator(".history-item-status .history-status--in_transit").count(), 1);
    assert.equal(await page.locator(".history-item-status .history-status--returned").count(), 1);
    const returned = page.locator(".history-card").filter({ has: page.locator("h3", { hasText: "10003" }) });
    assert.equal(await returned.locator("tbody tr").count(), 1);
    assert.equal(await returned.locator(".history-card__quantity strong").innerText(), "1 / 1");
    assert.equal(await returned.locator(".history-card__total").innerText(),
      new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(11521.85));
    const mixed = page.locator(".history-card").filter({ has: page.locator("h3", { hasText: "10001" }) });
    assert.equal(await mixed.locator("tbody tr").count(), 2);
    assert.match(await mixed.innerText(), /Получен[\s\S]*2|2[\s\S]*Получен/);
    assert.equal(await page.locator(".history-item-part img").count(), 0);
    assert.equal(await page.evaluate(() => window.autopiterXss), undefined);
    const beforeFilters = calls.length;
    await page.locator("#history-status-cancelled").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 1);
    assert.match(await page.locator(".history-card h3").innerText(), /10001/);
    await page.waitForFunction(() => !document.querySelector("#history-toggle").classList.contains("has-cancellations"));
    assert.equal(calls.length, beforeFilters);
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 3);
    assert.deepEqual(await page.locator(".history-card__identity > small:first-child").allTextContents(), ["Автопитер", "Автопитер", "Автопитер"]);
    await page.locator("#history-tab-autopiter").click();
    await page.locator("#history-status-all").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 3);
    await page.locator("#history-close").click();
    const beforeReopen = calls.length;
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 3);
    assert.equal(calls.length, beforeReopen + 1, "history and cancellation scan share the same Autopiter request");
    const changed = page.waitForResponse((response) => response.url().includes("/api/order-history/autopiter?from=2026-11-01&to=2026-11-12"));
    await page.locator("#history-from").fill("2026-11-01");
    assert.equal((await changed).status(), 200);
    await page.locator(".history-card").first().waitFor();
    const beforeInvalid = calls.length;
    await page.locator("#history-from").fill("2026-01-01");
    await page.locator(".history-message.is-error").waitFor();
    assert.match(await page.locator(".history-message.is-error").innerText(), /Автопитер.*93 дней/);
    assert.equal(calls.length, beforeInvalid);
    await page.locator("#history-from").fill("2026-11-02");
    const error = page.locator(".history-message.is-error").filter({ hasText: detailError });
    await error.waitFor();
    assert.equal(calls.length, beforeInvalid + 1, "the detailed error uses the history response");
    await page.locator("#history-from").fill("2026-11-03");
    const missing = page.locator(".history-card").filter({ has: page.getByRole("heading", { name: /10004/ }) });
    await missing.waitFor();
    assert.match(await missing.locator(".history-item-part").innerText(), /Артикул не указан[\s\S]*Позиция без номера детали/);
    const copy = missing.getByRole("button", { name: /Скопировать заказ.*в 1С/ });
    assert.equal(await copy.getAttribute("aria-disabled"), "true");
    assert.match(await copy.getAttribute("title"), /нужны артикулы/);
    const repeated = page.locator(".history-card").filter({ has: page.getByRole("heading", { name: /10005/ }) });
    assert.deepEqual(await repeated.locator(".history-item-part strong").allTextContents(), ["TEST A1", "TEST B2"]);
    const copyRepeated = repeated.getByRole("button", { name: /Скопировать заказ.*в 1С/ });
    assert.equal(await copyRepeated.getAttribute("aria-disabled"), "true");
    assert.match(await copyRepeated.getAttribute("title"), /одинаковый идентификатор/);
    const disk = page.locator(".history-card").filter({ has: page.getByRole("heading", { name: /10006/ }) });
    assert.equal(await disk.locator("tbody tr").count(), 1);
    assert.equal(await disk.locator(".history-card__quantity strong").textContent(), "1 / 2");
    assert.match(await disk.locator(".history-card__total").textContent(), /3\s684,00/);
    const beforeSearch = calls.length;
    await page.locator("#history-search").fill("Позиция без номера детали");
    assert.equal(await page.locator(".history-card").count(), 1);
    assert.equal(await missing.count(), 1);
    assert.equal(calls.length, beforeSearch);
  }, { autopiter: true, fixedTime: "2026-11-12T12:00:00Z", supplierOrderHistory: async (query) => {
    if (query.supplier !== "autopiter") return { orders: [], limited: false };
    calls.push(query);
    if (query.from === "2026-11-02") throw new SupplierIntegrationError("fixture", { publicMessage: detailError });
    if (query.from === "2026-11-03") return { ...history, orders: [...history.orders, withoutArticle, repeatedId, diskOrder] };
    return history;
  } });
});

test("combined history progressively loads all suppliers, groups statuses and filters dates without redundant requests", async () => {
  const calls = [];
  const order = (number, states, date = "2026-10-15 12:30:00") => ({ number, date,
    items: states.map((fulfillment) => ({ article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: 100,
      status: null, fulfillment, expectedDate: null, guaranteedDate: null, warehouse: null })) });
  const histories = {
    "part-kom": { limited: false, orders: [order("SHARED", ["processing"], "2026-10-14"),
      order("CANCEL-MIXED", ["cancelled", "delivered"]), order("UNKNOWN", ["unknown"])] },
    armtek: { limited: false, orders: [order("MOVING", ["in_transit"]), order("PARTIAL", ["partial"])] },
    "forum-auto": { limited: false, orders: [order("WAREHOUSE", ["ready"]), order("RETURN", ["returned"])] },
    rossko: { limited: true, orders: [order("SHARED", ["delivered"]), order("UNAVAILABLE", ["cancelled"])] },
  };
  let releaseForum;
  const forumGate = new Promise((resolve) => { releaseForum = resolve; });
  await withCartPage(async (page) => {
    const shown = async (numbers) => page.waitForFunction((expected) => {
      const actual = [...document.querySelectorAll(".history-card h3")].map((node) => node.textContent);
      // Concurrent cancellation scans can discover these same-day fixture orders in either order.
      if (document.querySelector("#history-status-cancelled").getAttribute("aria-selected") === "true") {
        actual.sort(); expected.sort();
      }
      return JSON.stringify(actual) === JSON.stringify(expected);
    }, numbers.map((number) => `Заказ № ${number}`));
    await page.locator("#history-toggle").click();
    await page.locator(".history-card").first().waitFor();
    assert.deepEqual(await page.locator("#history-tabs [role=tab]").allTextContents(), ["PartKOM", "Armtek", "Forum Auto", "Rossko", "Автопитер", "Все поставщики"]);
    assert.equal(await page.locator("#history-tab-all").evaluate((node) => node.classList.contains("history-tab--all")), true);
    await page.locator("#history-tab-all").click();
    try {
      await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 7);
      assert.match(await page.locator(".history-loading").innerText(), /Forum Auto/);
      assert.equal(await page.locator(".history-card__identity > small:first-child", { hasText: "Forum Auto" }).count(), 0);
    } finally { releaseForum(); }
    await shown(["CANCEL-MIXED", "UNKNOWN", "MOVING", "PARTIAL", "WAREHOUSE", "RETURN", "SHARED", "UNAVAILABLE", "SHARED"]);
    assert.equal(await page.locator(".history-item-status .history-status--unknown").count(), 1);
    assert.equal(await page.locator("#history-status-attention").count(), 0);
    assert.deepEqual(await page.locator(".history-card__identity > small:first-child").allTextContents(),
      ["PartKOM", "PartKOM", "Armtek", "Armtek", "Forum Auto", "Forum Auto", "Rossko", "Rossko", "PartKOM"]);
    const rossko = page.locator(".history-card").filter({ has: page.locator("small", { hasText: /^Rossko$/ }) });
    assert.equal(await rossko.locator(".history-card__total").count(), 2);
    const partkom = page.locator(".history-card").filter({ has: page.locator("small", { hasText: /^PartKOM$/ }) });
    assert.equal(await partkom.locator(".history-card__total").count(), 3);
    assert.equal(await page.locator("#history-reset").isVisible(), false);
    assert.equal(await page.locator("#history-from").inputValue(), "");
    assert.deepEqual(calls.find((query) => query.supplier === "armtek"), { supplier: "armtek", from: "2026-09-16", to: "2026-10-15" });
    const beforeStatus = calls.length;
    for (const [group, expected] of [
      ["active", ["MOVING", "PARTIAL", "WAREHOUSE", "SHARED"]], ["cancelled", ["CANCEL-MIXED", "UNAVAILABLE"]],
      ["delivered", ["CANCEL-MIXED", "SHARED"]], ["returned", ["RETURN"]],
    ]) {
      await page.locator(`#history-status-${group}`).click();
      await shown(expected);
      assert.equal(await page.locator(`#history-status-${group}`).getAttribute("aria-selected"), "true");
      assert.equal(await page.locator("#history-reset").isVisible(), true);
      if (group === "cancelled") assert.equal(await page.locator(".history-card tbody tr").count(), 3);
    }
    assert.equal(calls.length, beforeStatus);
    await page.locator("#history-status-all").click();
    assert.equal(await page.locator("#history-reset").isVisible(), false);
    await page.locator("#history-from").fill("2026-10-15");
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 8);
    assert.equal(calls.length, beforeStatus + 2);
    assert.deepEqual(calls.slice(-2).map((query) => query.supplier), ["armtek", "autopiter"]);
    await page.locator("#history-to").fill("2026-10-16");
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 8);
    assert.deepEqual(calls.at(-1), { supplier: "autopiter", from: "2026-10-15", to: "2026-10-16" });
    const beforeInvalidPeriod = calls.length;
    await page.locator("#history-from").fill("2026-01-01");
    await page.locator(".history-message.is-error").first().waitFor();
    assert.match((await page.locator(".history-message.is-error").allTextContents()).join(" "), /Armtek:.*не более 93 дней.*Автопитер:.*не более 93 дней/);
    assert.equal(calls.length, beforeInvalidPeriod);
    assert.equal(await page.locator(".history-card").count(), 7);
    await page.locator("#history-reset").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 9);
    assert.equal(await page.locator("#history-reset").isVisible(), false);
    if (process.env.HISTORY_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.HISTORY_SCREENSHOT_DIR, "history-all-desktop.png") });
    await page.locator("#history-status-cancelled").click();
    await page.locator("#history-tab-part-kom").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 3);
    assert.equal(await page.locator("#history-status-all").getAttribute("aria-selected"), "true");
    await page.locator("#history-tab-all").click();
    await shown(["CANCEL-MIXED", "UNAVAILABLE"]);
    await page.waitForFunction(() => !document.querySelector(".history-loading"));
    assert.equal(await page.locator("#history-status-cancelled").getAttribute("aria-selected"), "true");
    for (const width of [800, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const selector of ["#history-tabs", "#history-status-tabs", "#history-toolbar", "#history-modal"]) {
        assert.equal(await page.locator(selector).evaluate((node) => node.scrollWidth <= node.clientWidth), true);
      }
      if (process.env.HISTORY_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.HISTORY_SCREENSHOT_DIR, `history-all-${width}.png`) });
    }
  }, { fixedTime: "2026-10-15T12:00:00Z", partKomOrderHistory: async () => { calls.push({ supplier: "part-kom" }); return histories["part-kom"]; },
    supplierOrderHistory: async (query) => { calls.push(query); if (query.supplier === "forum-auto") await forumGate; return histories[query.supplier] ?? { orders: [], limited: false }; } });
});

test("combined history retains successful suppliers when one is unauthorized and another returns malformed data", async () => {
  const history = { limited: false, orders: [{ number: "REAL-FIXTURE", date: "2026-10-15", items: [{ article: "A1", brand: "TEST",
    title: "<img src=x onerror=window.historyXss=1>", quantity: 1, price: 100, status: null, fulfillment: "cancelled",
    expectedDate: null, guaranteedDate: null, warehouse: null }] }] };
  await withCartPage(async (page) => {
    await page.route("**/api/order-history/armtek?*", (route) => route.fulfill({ status: 401, json: { message: "Авторизация недоступна." } }));
    await page.route("**/api/order-history/forum-auto", (route) => route.fulfill({ json: { unexpected: true } }));
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading"));
    assert.equal(await page.locator(".history-message.is-error").count(), 2);
    assert.match(await page.locator("#history-results").innerText(), /Armtek: Авторизация недоступна/);
    assert.match(await page.locator("#history-results").innerText(), /Forum Auto вернул некорректную историю/);
    assert.deepEqual(await page.locator(".history-card__identity > small:first-child").allTextContents(), ["PartKOM", "Rossko"]);
    await page.locator("#history-status-cancelled").click();
    assert.equal(await page.locator(".history-card").count(), 2);
    assert.equal(await page.locator(".history-message.is-error").count(), 2);
    assert.equal(await page.locator(".history-card img").count(), 0);
    assert.equal(await page.evaluate(() => window.historyXss), undefined);
    await page.keyboard.press("Escape");
    await page.locator("#history-modal").waitFor({ state: "detached" });
    assert.equal(await page.locator("#history-modal").count(), 0);
  }, { fixedTime: "2026-10-15T12:00:00Z", partKomOrderHistory: async () => history,
    supplierOrderHistory: async (query) => query.supplier === "autopiter" ? { orders: [], limited: false } : history });
});

test("combined history discards an older Armtek date response while retaining the other suppliers", async () => {
  const history = (number) => ({ limited: false, orders: [{ number, date: "2026-10-15", items: [{ article: "A1", brand: "TEST",
    title: "Тестовая деталь", quantity: 1, price: 100, status: null, fulfillment: "processing", expectedDate: null,
    guaranteedDate: null, warehouse: null }] }] });
  await withCartPage(async (page) => {
    let releaseOlder;
    const gate = new Promise((resolve) => { releaseOlder = resolve; });
    let olderStarted;
    const started = new Promise((resolve) => { olderStarted = resolve; });
    let olderFinished;
    const finished = new Promise((resolve) => { olderFinished = resolve; });
    await page.route("**/api/order-history/armtek?*", async (route) => {
      const start = new URL(route.request().url()).searchParams.get("from");
      if (start === "2026-10-01") {
        olderStarted();
        await gate;
        try { await route.fulfill({ json: history("OLDER") }); } finally { olderFinished(); }
      } else await route.fulfill({ json: history(start === "2026-10-02" ? "NEWER" : "INITIAL") });
    });
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 4);
    try {
      await page.locator("#history-from").fill("2026-10-01");
      await started;
      assert.equal(await page.locator(".history-card").count(), 3);
      await page.locator("#history-from").fill("2026-10-02");
      await page.locator(".history-card h3", { hasText: "NEWER" }).waitFor();
    } finally { releaseOlder(); }
    await finished;
    assert.equal(await page.locator(".history-card").count(), 4);
    assert.equal(await page.locator(".history-card h3", { hasText: "OLDER" }).count(), 0);
    assert.equal(await page.locator(".history-card h3", { hasText: "NEWER" }).count(), 1);
    assert.deepEqual(await page.locator(".history-card__identity > small:first-child").allTextContents(), ["PartKOM", "Armtek", "Forum Auto", "Rossko"]);
    await page.locator("#history-tab-part-kom").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 1);
    assert.equal(await page.locator(".history-card__identity > small:first-child").innerText(), "PartKOM");
    await page.locator("#history-close").click();
    await page.locator("#history-modal").waitFor({ state: "detached" });
    assert.equal(await page.locator("#history-modal").count(), 0);
  }, { fixedTime: "2026-10-15T12:00:00Z", partKomOrderHistory: async () => history("PARTKOM"),
    supplierOrderHistory: async (query) => query.supplier === "autopiter" ? { orders: [], limited: false } : history(query.supplier) });
});

test("history totals remain visible for every supplier with limited results and work statuses map to transit", async () => {
  const histories = {
    "part-kom": parsePartKomOrderHistory([{ orderNumber: "TOTAL-part-kom", detailNum: "A1", maker: "TEST", description: "Тестовая деталь",
      quantity: 2, price: 100.5, stateTxt: "Принят в работу", orderDate: "2026-10-17 12:30:00" }]),
    armtek: parseArmtekOrderHistory({ DATA: [{ ORDER: "TOTAL-armtek", PIN: "A1", BRAND: "TEST", NAME: "Тестовая деталь",
      ZZKWMENG: "2", PRICE: "100.50", CURRENCY: "RUB", STATUS: "В работе", ORDER_DATE: "20261017123000" }] }),
    "forum-auto": parseForumAutoOrderHistory([{ did: 123, nr: "TOTAL-forum-auto", dtc: "17.10.2026 12:30:00", status: "Подтвержден", statusId: 30,
      arTovs: [{ nr: "A1", brand: "TEST", tovname: "Тестовая деталь", k1: 2, k3: 2, price: 100.5 }] }]),
    rossko: parseRosskoOrderHistory('<Envelope><OrdersResult><success>true</success><OrdersList><Order><id>123</id><created_date>17.10.2026 12:30:00</created_date><parts><part><partnumber>A1</partnumber><brand>TEST</brand><name>Тестовая деталь</name><count>2</count><price>100.50</price><status>2</status></part></parts></Order></OrdersList></OrdersResult></Envelope>'),
  };
  histories.rossko.orders[0].number = "TOTAL-rossko";
  for (const [supplier, history] of Object.entries(histories)) {
    history.limited = supplier !== "armtek";
    const base = history.orders[0];
    history.orders.push({ ...base, number: `MISSING-${supplier}`, items: [{ ...base.items[0], price: null }] },
      { ...base, number: `ZERO-${supplier}`, items: [{ ...base.items[0], price: 0 }] });
  }
  const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 12);
    const card = (number) => page.locator(".history-card").filter({ has: page.locator("h3", { hasText: new RegExp(`^Заказ № ${number}$`) }) });
    for (const supplier of Object.keys(histories)) {
      const total = card(supplier === "forum-auto" ? "123" : `TOTAL-${supplier}`);
      assert.equal(await total.locator(".history-card__total").innerText(), money.format(201));
      assert.equal(await total.locator("tbody tr td").last().innerText(), money.format(201));
      assert.equal(await total.locator(".history-card__total-note").count(), supplier === "armtek" ? 0 : 1);
      assert.equal(await card(`MISSING-${supplier}`).locator(".history-card__total").innerText(), "—");
      assert.equal(await card(`ZERO-${supplier}`).locator(".history-card__total").innerText(), money.format(0));
      if (["armtek", "forum-auto"].includes(supplier)) {
        assert.equal(await total.getAttribute("data-fulfillment"), "in_transit");
        assert.match(await total.locator(".history-card__states").innerText(), /В пути/);
        assert.doesNotMatch(await total.locator(".history-card__states").innerText(), /В обработке/);
      }
    }
    if (process.env.TEST_CAPTURE_DIR) await card("TOTAL-rossko").screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "history-rossko-total.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator("#history-modal").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  }, { fixedTime: "2026-10-18T12:00:00Z", partKomOrderHistory: async () => histories["part-kom"],
    supplierOrderHistory: async (query) => histories[query.supplier] ?? { orders: [], limited: false } });
});

test("history highlights fulfillment in every supplier and preserves mixed and partial orders", async () => {
  const row = { detailNum: "A1", maker: "TEST", description: "Тестовая деталь", quantity: 1, price: 100,
    orderDate: "2026-10-15 12:30:00", stateTxt: "Заказ передан в службу доставки. Сопроводительные документы подготовлены." };
  const history = parsePartKomOrderHistory([
    { ...row, orderNumber: "RECEIVED", releaseCount: 1, refusalCount: 0 },
    { ...row, orderNumber: "CANCELLED", refusalCount: 1 },
    { ...row, orderNumber: "MOVING", releaseCount: 0 },
    { ...row, orderNumber: "SUPPLIER", quantity: 2, releaseCount: 0, refusalCount: 0, storeCount: 0,
      stateTxt: "Заказ передан поставщику. Поставщик подтвердил наличие товара." },
    { ...row, orderNumber: "INITIAL", state: 0, stateTxt: "", releaseCount: 0, refusalCount: 0, storeCount: 0 },
    { ...row, orderNumber: "INBOUND", stateTxt: "Заказанный артикул в пути на склад ПартКом." },
    { ...row, orderNumber: "READY", storeCount: 1 },
    { ...row, orderNumber: "PARTIAL", quantity: 2, releaseCount: 1, refusalCount: 0 },
    { ...row, orderNumber: "MIXED", releaseCount: 1 },
    { ...row, orderNumber: "MIXED", detailNum: "B1", releaseCount: 0 },
    { ...row, orderNumber: "UNKNOWN", stateTxt: "Новый неизвестный статус", expectedDate: "2020-01-01" },
  ]);
  await withCartPage(async (page) => {
    const historyRequests = [];
    page.on("request", (request) => { if (request.url().includes("/api/order-history/part-kom")) historyRequests.push(request.url()); });
    await page.locator("#history-toggle").click();
    await page.locator('.history-card[data-fulfillment="delivered"]').waitFor();
    const received = page.locator(".history-card").filter({ has: page.locator("h3", { hasText: /^Заказ № RECEIVED$/ }) });
    assert.match(await received.locator(".history-card__states").innerText(), /✓\s*Получен/);
    assert.match(await received.locator(".history-item-status").innerText(), /Получен.*Выдано 1 из 1/s);
    assert.doesNotMatch(await received.innerText(), /передан в службу доставки/);
    assert.equal(await received.evaluate((node) => getComputedStyle(node).borderLeftColor), "rgb(35, 131, 77)");
    const cancelled = page.locator('.history-card[data-fulfillment="cancelled"]');
    assert.match(await cancelled.locator(".history-card__states").innerText(), /Отменён/);
    assert.notEqual(await cancelled.locator(".history-status").first().evaluate((node) => getComputedStyle(node).color),
      await received.locator(".history-status").first().evaluate((node) => getComputedStyle(node).color));
    assert.match(await page.locator('.history-card[data-fulfillment="in_transit"]').first().locator(".history-card__states").innerText(), /В пути/);
    const supplierOrder = page.locator('.history-card[data-fulfillment="in_transit"]').filter({
      has: page.locator("h3", { hasText: /^Заказ № SUPPLIER$/ }),
    });
    assert.match(await supplierOrder.locator(".history-card__states").innerText(), /В пути/);
    assert.equal(await supplierOrder.locator(".history-item-status .history-status--in_transit").count(), 1);
    assert.equal(await supplierOrder.locator(".history-status-detail").innerText(),
      "Заказ передан поставщику. Поставщик подтвердил наличие товара.");
    assert.doesNotMatch(await supplierOrder.innerText(), /Статус не уточнён|В обработке|Получен/);
    const initial = page.locator(".history-card").filter({ has: page.locator("h3", { hasText: /^Заказ № INITIAL$/ }) });
    assert.equal(await initial.getAttribute("data-fulfillment"), "in_transit");
    assert.match(await initial.locator(".history-card__states").innerText(), /В пути/);
    assert.equal(await initial.locator(".history-item-status .history-status--in_transit").count(), 1);
    assert.equal(await initial.locator(".history-status-detail").innerText(), "Принят в работу");
    assert.doesNotMatch(await initial.innerText(), /Статус не уточнён|В обработке|Получен/);
    const inbound = page.locator(".history-card").filter({ has: page.locator("h3", { hasText: /^Заказ № INBOUND$/ }) });
    assert.equal(await inbound.getAttribute("data-fulfillment"), "in_transit");
    assert.match(await inbound.locator(".history-card__states").innerText(), /В пути/);
    assert.equal(await page.locator('.history-card[data-fulfillment="ready"]').count(), 0);
    const partial = page.locator(".history-card").filter({ has: page.locator("h3", { hasText: /^Заказ № PARTIAL$/ }) });
    assert.equal(await partial.locator("tbody tr").count(), 2);
    assert.match(await partial.locator(".history-card__states").innerText(), /В обработке/);
    assert.match(await partial.locator(".history-card__states").innerText(), /Получен/);
    assert.equal(await page.locator("#history-status-partial").count(), 0);
    assert.doesNotMatch(await page.locator("#history-results").innerText(), /Частичная поставка/);
    const ready = page.locator('.history-card[data-fulfillment="in_transit"]').filter({ has: page.locator("h3", { hasText: /^Заказ № READY$/ }) });
    assert.match(await ready.locator(".history-card__states").innerText(), /В пути/);
    const moving = page.locator('.history-card[data-fulfillment="in_transit"]').first();
    assert.equal(await ready.evaluate((node) => getComputedStyle(node).borderLeftColor), "rgb(40, 116, 187)");
    assert.equal(await ready.locator(".history-status").first().evaluate((node) => getComputedStyle(node).color), "rgb(27, 95, 159)");
    assert.equal(await ready.evaluate((node) => getComputedStyle(node).borderLeftColor),
      await moving.evaluate((node) => getComputedStyle(node).borderLeftColor));
    assert.equal(await ready.locator(".history-status").first().evaluate((node) => getComputedStyle(node).color),
      await moving.locator(".history-status").first().evaluate((node) => getComputedStyle(node).color));
    assert.match(await page.locator('.history-card[data-fulfillment="unknown"] .history-card__states').innerText(), /Статус не уточнён/);
    const mixed = page.locator('.history-card[data-fulfillment="mixed"]').filter({ has: page.locator("h3", { hasText: /^Заказ № MIXED$/ }) }).locator(".history-card__states");
    assert.equal(await mixed.locator(".history-status").count(), 2);
    assert.match(await mixed.innerText(), /Получен · 1/);
    assert.match(await mixed.innerText(), /В пути · 1/);
    assert.equal(historyRequests.length, 1);
    assert.equal(new URL(historyRequests[0]).search, "");
    for (const supplier of ["armtek", "forum-auto", "rossko"]) {
      await page.locator(`#history-tab-${supplier}`).click();
      await page.waitForFunction((supplier) => document.querySelector(".history-card h3")?.textContent === `Заказ № ${supplier}`, supplier);
      assert.match(await page.locator(".history-card__states").innerText(), /В пути/);
      assert.match(await page.locator(".history-item-status").innerText(), /В пути/);
    }
    await page.locator("#history-tab-part-kom").click();
    await page.locator('.history-card[data-fulfillment="mixed"]').first().waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator("#history-modal").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  }, { fixedTime: "2026-10-15T12:00:00Z", partKomOrderHistory: async () => history, supplierOrderHistory: async (query) => ({ orders: [{ number: query.supplier,
    date: "2026-10-15", items: [{ article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 1, price: 100,
      status: "Отгружено", fulfillment: "in_transit", expectedDate: null, guaranteedDate: null, warehouse: null }] }], limited: false }) });
});

test("PartKOM settled partial cancellations split into cancelled and received rows with terminal filters and no delivery warning", async () => {
  const cases = [[10, 4, 6], [4, 2, 2], [20, 17, 3]];
  const history = parsePartKomOrderHistory([...cases, [10, 3, 6]].map(([quantity, releaseCount, refusalCount], index) => ({
    orderNumber: `CANCELLATION-FIXTURE-${index + 1}`, detailNum: `A${index + 1}`, maker: "TEST", description: "Тестовая деталь",
    quantity, releaseCount, refusalCount, price: 100, orderDate: "2026-10-16 12:30:00",
    expectedDate: "2026-10-17 09:00:00", guaranteedDate: "2026-10-17 12:00:00",
    stateTxt: "Заказ передан в службу доставки. Сопроводительные документы подготовлены.",
  })));
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 4);
    const settled = page.locator(".history-card").filter({ has: page.locator("h3", { hasText: /^Заказ № CANCELLATION-FIXTURE-[1-3]$/ }) });
    for (const [index, [quantity, released, refused]] of cases.entries()) {
      const card = settled.nth(index);
      assert.equal(await card.locator(".history-status--partially_cancelled").count(), 0);
      assert.match(await card.locator(".history-card__states").innerText(), /Отменён.*Получен/s);
      assert.equal(await card.locator("tbody tr").count(), 2);
      for (const [rowIndex, [state, label, count]] of [["cancelled", "Отменено", refused], ["delivered", "Получено", released]].entries()) {
        const row = card.locator("tbody tr").nth(rowIndex);
        assert.equal(await row.locator(`.history-status--${state}`).count(), 1);
        assert.equal(await row.locator(".history-status-detail").innerText(), `${label} ${count} шт.`);
        assert.equal(await row.locator("td").nth(3).locator("span").innerText(), `${count} шт.`);
        assert.equal(await row.locator("td").nth(4).innerText(), new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(100 * count));
        assert.equal(await row.locator("td").first().locator("strong").innerText(), `TEST A${index + 1}`);
      }
      assert.equal(await card.locator(".history-card__quantity strong").innerText(), `1 / ${quantity}`);
      assert.equal(await card.locator(".history-card__total").innerText(), new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(100 * quantity));
      assert.equal(await card.locator(".delivery-date--warning").count(), 0);
      assert.equal(await card.evaluate((node) => getComputedStyle(node).borderLeftColor), "rgb(184, 60, 60)");
      assert.doesNotMatch(await card.innerText(), /Частичная поставка|передан в службу доставки/);
    }
    assert.equal(await page.locator('.history-card[data-fulfillment="partial"]').count(), 0);
    assert.equal(await page.locator("#history-status-partial").count(), 0);
    for (const status of ["cancelled", "delivered"]) {
      await page.locator(`#history-status-${status}`).click();
      assert.equal(await page.locator(".history-card").count(), 4);
      assert.equal(await settled.count(), 3);
    }
    await page.locator("#history-status-today").click();
    assert.equal(await page.locator(".history-card").count(), 1);
    assert.equal(await settled.count(), 0);
    await page.locator("#history-status-active").click();
    assert.equal(await page.locator(".history-card").count(), 1);
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 4);
    await page.locator("#history-status-cancelled").click();
    assert.equal(await settled.count(), 3);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator("#history-modal").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  }, { fixedTime: "2026-10-17T12:00:00Z", partKomOrderHistory: async () => history });
});

test("Armtek history shows issued quantities, cancellations and returns without duplicating totals", async () => {
  const base = { PIN: "A1", BRAND: "TEST", NAME: "Тестовая деталь", POSNR: "10", ORDER_DATE: "20261016120000",
    KWMENG: "1", ZZKWMENG: "1", Issued: "1", REJECTED: "0", REJ_MENGE: "0", PRICE: "100.50", CURRENCY: "RUB",
    STATUS: "позиция частично поставлена", DLVRD: "20261017090000", WRNTD: "20261017120000" };
  const history = parseArmtekOrderHistory({ DATA: [
    { ...base, ORDER: "ISSUED" },
    { ...base, ORDER: "TEXT-DELIVERED", Issued: "0", KWMENG_R: "1", STATUS: "Позиция полностью поставлена" },
    { ...base, ORDER: "SPLIT", ZZKWMENG: "10", KWMENG: "4", Issued: "4", REJECTED: "6" },
    { ...base, ORDER: "PENDING", ZZKWMENG: "10", KWMENG: "4", Issued: "3", REJECTED: "6" },
    { ...base, ORDER: "SHIPPED", Issued: "0", KWMENG_R: "1", STATUS: "", ORDER_STATUS: "Закрыт" },
  ] });
  history.orders.find(({ number }) => number === "SPLIT").items[0].returnDays = 14;
  const issuedItem = history.orders.find(({ number }) => number === "ISSUED").items[0];
  history.orders.push(
    { number: "FULL-RETURN", date: "2026-10-16", items: [
      { ...issuedItem, fulfillment: "returned", returnedQuantity: 1, status: "Оформлен возврат 1 из 1 шт." },
    ] },
    { number: "PART-RETURN", date: "2026-10-16", items: [
      { ...issuedItem, fulfillment: "partially_cancelled", quantity: 4, returnedQuantity: 2, deliveredQuantity: 2 },
    ] },
  );
  const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-armtek").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 7);
    const card = (number) => page.locator(".history-card").filter({ has: page.locator("h3", { hasText: `Заказ № ${number}` }) });
    const issued = card("ISSUED");
    assert.equal(await issued.getAttribute("data-fulfillment"), "delivered");
    assert.equal(await issued.locator("tbody tr").count(), 1);
    assert.match(await issued.locator(".history-item-status").innerText(), /Получен.*Получено 1 из 1 шт\./s);
    assert.doesNotMatch(await issued.innerText(), /Частичная поставка|частично поставлена/);
    const deliveredByStatus = card("TEXT-DELIVERED");
    assert.equal(await deliveredByStatus.getAttribute("data-fulfillment"), "delivered");
    assert.match(await deliveredByStatus.locator(".history-item-status").innerText(), /Получен.*Позиция полностью поставлена/s);
    assert.equal(await deliveredByStatus.locator("tbody tr").evaluate((row) => getComputedStyle(row).backgroundColor), "rgb(229, 245, 235)");
    const split = card("SPLIT");
    assert.equal(await split.getAttribute("data-fulfillment"), "mixed");
    assert.equal(await split.locator("tbody tr").count(), 2);
    assert.equal(await split.locator(".history-card__quantity strong").innerText(), "1 / 10");
    assert.equal(await split.locator(".history-card__total").innerText(), money.format(1005));
    for (const [index, [state, label, quantity]] of [["cancelled", "Отменено", 6], ["delivered", "Получено", 4]].entries()) {
      const row = split.locator("tbody tr").nth(index);
      assert.equal(await row.locator(`.history-status--${state}`).count(), 1);
      assert.equal(await row.locator(".history-status-detail").innerText(), `${label} ${quantity} шт.`);
      assert.equal(await row.locator("td").nth(3).locator("span").innerText(), `${quantity} шт.`);
      assert.equal(await row.locator("td").nth(4).innerText(), money.format(100.5 * quantity));
      assert.match(await row.locator(".order-return-terms").innerText(), /Возврат: 14 дн\./);
    }
    assert.equal(await split.locator(".history-item-status .history-status--cancelled").evaluate((node) => getComputedStyle(node).color), "rgb(161, 46, 53)");
    assert.equal(await split.locator('tbody tr[data-fulfillment="cancelled"]').evaluate((row) => getComputedStyle(row).backgroundColor), "rgb(253, 235, 236)");
    assert.equal(await split.locator(".history-item-status .history-status--delivered").evaluate((node) => getComputedStyle(node).color),
      await issued.locator(".history-item-status .history-status--delivered").evaluate((node) => getComputedStyle(node).color));
    assert.equal(await card("PENDING").getAttribute("data-fulfillment"), "mixed");
    assert.equal(await card("PENDING").locator("tbody tr").count(), 3);
    assert.equal(await card("SHIPPED").getAttribute("data-fulfillment"), "in_transit");
    assert.equal(await card("FULL-RETURN").getAttribute("data-fulfillment"), "returned");
    assert.match(await card("FULL-RETURN").locator(".history-item-status").innerText(), /Возврат.*Оформлен возврат 1 из 1 шт\./s);
    assert.deepEqual(await card("PART-RETURN").locator(".history-status-detail").allTextContents(),
      ["Оформлен возврат 2 шт.", "Получено 2 шт."]);
    assert.equal(await card("PART-RETURN").locator(".history-card__quantity strong").innerText(), "1 / 4");
    for (const [status, expected] of [["delivered", 5], ["cancelled", 2], ["today", 2], ["active", 2], ["returned", 2]]) {
      await page.locator(`#history-status-${status}`).click();
      assert.equal(await page.locator(".history-card").count(), expected);
    }
    await page.locator("#history-status-all").click();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator("#history-modal").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
  }, { fixedTime: "2026-10-17T12:00:00Z", supplierOrderHistory: async () => history });
});

test("history rejects malformed receipt and cancellation quantities instead of inventing split rows", async () => {
  let quantities = null;
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => document.querySelector("#history-results").textContent.includes("PartKOM вернул некорректную историю"));
    for (const invalid of [[], {}, { delivered: "1", cancelled: 1 }, { delivered: 1, cancelled: 0 },
      { delivered: -1, cancelled: 3 }, { delivered: 1, cancelled: 2 }, { delivered: Infinity, cancelled: 1 }]) {
      quantities = invalid;
      const response = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/order-history/part-kom");
      await page.locator("#history-reload").click();
      await response;
      await page.waitForFunction(() => document.querySelector("#history-results").textContent.includes("PartKOM вернул некорректную историю"));
      assert.equal(await page.locator(".history-card").count(), 0);
    }
  }, { partKomOrderHistory: async () => ({ orders: [{ number: "INVALID-SPLIT", date: "2026-10-16", items: [{ article: "A1",
    brand: "TEST", title: "Тестовая деталь", quantity: 2, price: 100, status: null, fulfillment: "partially_cancelled",
    fulfillmentQuantities: quantities, expectedDate: null, guaranteedDate: null, warehouse: null }] }], limited: false }) });
});

test("cancelled status replaces cancellation review and acknowledges alerts across suppliers and browsers", async () => {
  let refused = 2;
  const partKomHistory = () => parsePartKomOrderHistory([{ orderNumber: "NEW-PARTKOM", orderDate: "2026-10-16",
    detailNum: "A1", maker: "TEST", quantity: 10, price: 100, releaseCount: 3, refusalCount: refused }]);
  const supplierHistory = () => ({ limited: false, orders: [{ number: "NEW-OTHER", date: "2026-10-16", items: [{
    article: "B1", brand: "TEST", title: "Тестовая отмена <img src=x onerror=window.noticeXss=1>", quantity: 1, price: 100,
    status: "Отмена", fulfillment: "cancelled", expectedDate: null, guaranteedDate: null, warehouse: null }] }] });
  await withCartPage(async (page, { origin }) => {
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => document.querySelector("#history-status-cancelled")?.title === "Новые отмены: 5");
    assert.equal(await page.locator("#history-cancellation-notice, #history-cancellation-view, #history-cancellation-done").count(), 0);
    assert.equal(await page.locator("#history-title").innerText(), "История заказов");
    const cancelled = page.locator("#history-status-cancelled");
    assert.equal(await cancelled.evaluate((node) => getComputedStyle(node).color), "rgb(161, 46, 53)");
    await page.locator("#history-status-active").click();
    await page.locator("#history-close").click();
    assert.equal((await (await page.request.get(`${origin}/api/order-cancellations`)).json()).total, 5);
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => document.querySelectorAll(".history-card").length === 5);
    assert.equal(await page.locator(".history-card img").count(), 0);
    assert.equal(await page.evaluate(() => window.noticeXss), undefined);
    if (process.env.TEST_CAPTURE_DIR) await page.locator("#history-modal").screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "cancelled-status-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator("#history-modal").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    if (process.env.TEST_CAPTURE_DIR) await page.locator("#history-modal").screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "cancelled-status-mobile.png") });
    await cancelled.click();
    await page.waitForFunction(() => !document.querySelector("#history-toggle").classList.contains("has-cancellations"));
    assert.equal(await cancelled.getAttribute("aria-selected"), "true");
    assert.equal(await cancelled.evaluate((node) => node.classList.contains("has-cancellations")), false);
    assert.equal(await page.locator("#history-tabs").isVisible(), true);
    assert.equal((await (await page.request.get(`${origin}/api/order-cancellations`)).json()).total, 0);
    const other = await page.context().browser().newContext();
    try {
      const second = await other.newPage();
      await second.clock.setFixedTime(new Date("2026-10-17T12:00:00Z"));
      await second.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await second.goto(origin);
      await second.locator("#history-toggle").click();
      await second.locator(".history-card").waitFor();
      assert.equal(await second.locator("#history-toggle.has-cancellations").count(), 0);
    } finally { await other.close(); }
    refused = 3;
    await page.locator("#history-reload").click();
    await page.waitForFunction(() => document.querySelector("#history-status-cancelled").title === "Новые отмены: 1");
    assert.equal(await page.locator("#history-toggle.has-cancellations").count(), 1);
  }, { allSuppliers: true, autopiter: true, fixedTime: "2026-10-17T12:00:00Z", partKomOrderHistory: async () => partKomHistory(),
    supplierOrderHistory: async () => supplierHistory() });
});

test("cancelled status acknowledges more than one hundred known cancellations in bounded batches", async () => {
  const orders = Array.from({ length: 125 }, (_, index) => ({ number: `CANCEL-${index}`, date: "2026-10-16", items: [{
    article: "A1", brand: "TEST", title: "Тестовая отмена", quantity: 1, price: 100, status: null,
    fulfillment: "cancelled", expectedDate: null, guaranteedDate: null, warehouse: null }] }));
  await withCartPage(async (page, { origin }) => {
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => document.querySelector("#history-status-cancelled")?.title === "Новые отмены: 125");
    const batches = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/order-cancellations/seen")) batches.push(request.postDataJSON().notices.length);
    });
    await page.locator("#history-status-cancelled").click();
    await page.waitForFunction(() => !document.querySelector("#history-toggle").classList.contains("has-cancellations"));
    assert.deepEqual(batches, [100, 25]);
    assert.equal((await (await page.request.get(`${origin}/api/order-cancellations`)).json()).total, 0);
  }, { fixedTime: "2026-10-17T12:00:00Z", partKomOrderHistory: async () => ({ orders, limited: false }) });
});

test("clicking cancelled preserves a newer server revision discovered in another session", async () => {
  let refused = 2;
  await withCartPage(async (page, { origin }) => {
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => document.querySelector("#history-status-cancelled")?.title === "Новые отмены: 1");
    await page.route("**/api/order-cancellations/seen", async (route) => {
      if (refused === 2) {
        refused = 4;
        await page.request.get(`${origin}/api/order-history/part-kom`);
      }
      await route.continue();
    });
    const acknowledged = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/order-cancellations/seen"));
    await page.locator("#history-status-cancelled").click();
    assert.equal((await (await acknowledged).json()).total, 1);
    await page.waitForFunction(() => document.querySelector("#history-status-cancelled").getAttribute("aria-busy") === "false");
    assert.equal(await page.locator("#history-toggle.has-cancellations").count(), 1);
    await page.locator("#history-reload").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading")
      && document.querySelector("#history-status-cancelled").title === "Новые отмены: 1");
    await page.locator("#history-status-cancelled").click();
    await page.waitForFunction(() => !document.querySelector("#history-toggle").classList.contains("has-cancellations"));
  }, { fixedTime: "2026-10-17T12:00:00Z", partKomOrderHistory: async () => parsePartKomOrderHistory([{ orderNumber: "RACE",
    orderDate: "2026-10-16", detailNum: "A1", quantity: 10, price: 100, refusalCount: refused, releaseCount: 0 }]) });
});

test("failed checks and acknowledgements preserve cancellation alerts and allow retry through cancelled status", async () => {
  let failSupplier = false;
  let failAcknowledgement = true;
  const history = { limited: false, orders: [{ number: "SAVED", date: "2026-10-16", items: [{ article: "A1", brand: "TEST",
    title: "Тестовая отмена", quantity: 1, price: 100, status: "Отменено", fulfillment: "cancelled",
    expectedDate: null, guaranteedDate: null, warehouse: null }] }] };
  await withCartPage(async (page) => {
    await page.locator("#history-toggle.has-cancellations").waitFor();
    failSupplier = true;
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => document.querySelector("#history-cancellation-error").textContent.includes("Не удалось проверить: Armtek"));
    await page.route("**/api/order-cancellations/seen", (route) => failAcknowledgement
      ? route.fulfill({ status: 500, json: { message: "Не удалось сохранить просмотр отмен." } }) : route.continue());
    await page.locator("#history-status-cancelled").click();
    await page.waitForFunction(() => document.querySelector("#history-cancellation-error").textContent.includes("Не удалось сохранить просмотр отмен"));
    assert.equal(await page.locator("#history-toggle.has-cancellations").count(), 1);
    assert.equal(await page.locator("#history-title").innerText(), "История заказов");
    failSupplier = false;
    await page.locator("#history-reload").click();
    await page.waitForFunction(() => document.querySelector("#history-cancellation-error").hidden);
    failAcknowledgement = false;
    await page.locator("#history-status-cancelled").click();
    await page.waitForFunction(() => !document.querySelector("#history-toggle").classList.contains("has-cancellations"));
  }, { fixedTime: "2026-10-17T12:00:00Z", supplierOrderHistory: async ({ supplier }) => {
    if (supplier !== "armtek") return { limited: false, orders: [] };
    if (failSupplier) throw new SupplierAuthError();
    return history;
  } });
});

test("malformed cancellation notices preserve known alerts and cannot acknowledge unrelated items", async () => {
  const order = { number: "VALID-CANCELLATION", date: "2026-10-16", items: [{ article: "A1", brand: "TEST", title: "Тестовая отмена",
    quantity: 1, price: 100, status: null, fulfillment: "cancelled", expectedDate: null, guaranteedDate: null, warehouse: null }] };
  await withCartPage(async (page) => {
    await page.locator("#history-toggle.has-cancellations").waitFor();
    await page.route("**/api/order-cancellations", (route) => route.fulfill({ json: { total: 1, notices: [{
      id: "00000000-0000-0000-0000-000000000001", supplier: "part-kom", revision: 1, detectedAt: "2026-10-16T12:00:00Z",
      order: { ...order, items: [{ ...order.items[0], fulfillment: "delivered" }] },
    }] } }));
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => document.querySelector("#history-cancellation-error").textContent.includes("Не удалось загрузить уведомления"));
    assert.equal(await page.locator("#history-toggle.has-cancellations").count(), 1);
    const acknowledged = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/order-cancellations/seen"));
    await page.locator("#history-status-cancelled").click();
    assert.notEqual((await acknowledged).postDataJSON().notices[0].id, "00000000-0000-0000-0000-000000000001");
    assert.equal(await page.locator(".history-status--delivered").count(), 0);
  }, { fixedTime: "2026-10-17T12:00:00Z", partKomOrderHistory: async () => ({ orders: [order], limited: false }) });
});
test("history button shows a red circular indicator before opening and clears it only after cancellations are acknowledged", async () => {
  const history = { limited: false, orders: [{ number: "INDICATOR", date: "2026-10-16", items: [{ article: "A1", brand: "TEST",
    title: "Тестовая отмена", quantity: 1, price: 100, status: null, fulfillment: "cancelled",
    expectedDate: null, guaranteedDate: null, warehouse: null }] }] };
  await withCartPage(async (page) => {
    const toggle = page.locator("#history-toggle");
    await page.locator("#history-toggle.has-cancellations").waitFor();
    assert.equal(await page.locator("#history-modal").count(), 0);
    assert.match(await toggle.getAttribute("title"), /новые отмены.*1/);
    assert.match(await toggle.getAttribute("aria-label"), /Новые отмены: 1/);
    await toggle.hover();
    assert.deepEqual(await toggle.evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.borderColor, style.borderWidth, style.borderRadius];
    }), ["rgb(220, 38, 38)", "2px", "50%"]);
    const pulse = await toggle.evaluate((node) => {
      const animation = node.getAnimations().find((animation) => animation.animationName === "history-cancellation-pulse");
      if (!animation) return null;
      animation.pause();
      animation.currentTime = 0;
      const first = getComputedStyle(node).boxShadow;
      animation.currentTime = 1200;
      const second = getComputedStyle(node).boxShadow;
      animation.play();
      return { first, second, iterations: getComputedStyle(node).animationIterationCount };
    });
    assert.ok(pulse);
    assert.notEqual(pulse.first, pulse.second);
    assert.equal(pulse.iterations, "infinite");
    for (const viewport of [{ width: 1366, height: 850 }, { width: 390, height: 844 }, { width: 320, height: 740 }]) {
      await page.setViewportSize(viewport);
      const clipping = await toggle.evaluate((node) => {
        const animation = node.getAnimations().find((item) => item.animationName === "history-cancellation-pulse");
        animation.pause(); animation.currentTime = 1350;
        const spread = Number(/0px 0px 0px ([\d.]+)px/.exec(getComputedStyle(node).boxShadow)?.[1]);
        const box = node.getBoundingClientRect();
        const clippedBy = [];
        for (let parent = node.parentElement; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent); const bounds = parent.getBoundingClientRect();
          if (["hidden", "clip", "auto", "scroll"].includes(style.overflowX)
            && (box.left - spread < bounds.left - .5 || box.right + spread > bounds.right + .5)) clippedBy.push(`${parent.className}: horizontal`);
          if (["hidden", "clip", "auto", "scroll"].includes(style.overflowY)
            && (box.top - spread < bounds.top - .5 || box.bottom + spread > bounds.bottom + .5)) clippedBy.push(`${parent.className}: vertical`);
        }
        animation.currentTime = 500;
        return { spread, clippedBy };
      });
      assert.equal(clipping.spread, 10);
      assert.deepEqual(clipping.clippedBy, [], `The entire pulse must fit at ${viewport.width}px`);
    }
    await page.setViewportSize({ width: 1366, height: 850 });
    const box = await toggle.boundingBox();
    assert.equal(box.width, 40);
    assert.equal(box.height, 40);
    if (process.env.TEST_CAPTURE_DIR) await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "history-cancellation-indicator.png"),
      clip: { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: 64, height: 64 } });
    await toggle.click();
    await page.locator("#history-close").click();
    assert.equal(await toggle.evaluate((node) => node.classList.contains("has-cancellations")), true);
    await toggle.click();
    await page.locator("#history-status-cancelled").click();
    await page.waitForFunction(() => !document.querySelector("#history-toggle").classList.contains("has-cancellations"));
    assert.equal(await toggle.getAttribute("title"), "История заказов");
    assert.equal(await toggle.getAttribute("aria-label"), "Открыть историю заказов");
    assert.equal(await toggle.evaluate((node) => getComputedStyle(node).borderWidth), "1px");
    assert.equal(await toggle.evaluate((node) => getComputedStyle(node).animationName), "none");
    await page.locator("#history-close").click();
    await page.reload();
    await page.locator('#armtek-auth-form[data-authorized="true"]').waitFor({ state: "attached" });
    assert.equal(await toggle.evaluate((node) => node.classList.contains("has-cancellations")), false);
  }, { fixedTime: "2026-10-17T12:00:00Z", partKomOrderHistory: async () => history });
});

test("history cancellation indicator stays red without pulsing when reduced motion is requested", async () => {
  await withCartPage(async (page) => {
    const toggle = page.locator("#history-toggle.has-cancellations");
    await toggle.waitFor();
    assert.deepEqual(await toggle.evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.animationName, style.borderColor, style.borderWidth];
    }), ["none", "rgb(220, 38, 38)", "2px"]);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    assert.equal(await toggle.evaluate((node) => getComputedStyle(node).animationName), "history-cancellation-pulse");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await toggle.evaluate((node) => getComputedStyle(node).animationName), "none");
  }, { reducedMotion: "reduce", partKomOrderHistory: async () => ({ limited: false, orders: [{ number: "REDUCED-MOTION",
    date: "2026-10-16", items: [{ article: "A1", brand: "TEST", title: "Тестовая отмена", quantity: 1, price: 100,
      status: null, fulfillment: "cancelled", expectedDate: null, guaranteedDate: null, warehouse: null }] }] }) });
});

test("history indicator checks suppliers on returning to the page, throttles repeated focus and preserves alerts on errors", async () => {
  let refused = 0;
  let calls = 0;
  let failedInbox = false;
  await withCartPage(async (page, { origin }) => {
    const toggle = page.locator("#history-toggle");
    assert.equal(calls, 1);
    assert.equal(await toggle.evaluate((node) => node.classList.contains("has-cancellations")), false);
    refused = 2;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    assert.equal(calls, 1);
    await page.clock.setFixedTime(new Date("2026-10-17T12:01:01Z"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.locator("#history-toggle.has-cancellations").waitFor();
    assert.equal(calls, 2);
    assert.equal(await page.locator("#history-modal").count(), 0);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    assert.equal(calls, 2);
    await page.route("**/api/order-cancellations", (route) => failedInbox ? route.fulfill({ status: 500, json: {} }) : route.continue());
    failedInbox = true;
    await page.clock.setFixedTime(new Date("2026-10-17T12:02:02Z"));
    const failed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/order-cancellations" && response.status() === 500);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await failed;
    assert.equal(await toggle.evaluate((node) => node.classList.contains("has-cancellations")), true);
    failedInbox = false;
    const pageOfNotices = await (await page.request.get(`${origin}/api/order-cancellations`)).json();
    await page.request.post(`${origin}/api/order-cancellations/seen`, { data: { notices: pageOfNotices.notices.map(({ id, revision }) => ({ id, revision })) } });
    await page.clock.setFixedTime(new Date("2026-10-17T12:03:03Z"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction(() => !document.querySelector("#history-toggle").classList.contains("has-cancellations"));
  }, { fixedTime: "2026-10-17T12:00:00Z", partKomOrderHistory: async () => {
    calls++;
    return parsePartKomOrderHistory([{ orderNumber: "FOCUS", orderDate: "2026-10-16", detailNum: "A1", quantity: 10,
      price: 100, refusalCount: refused, releaseCount: 0, stateTxt: "В работе" }]);
  } });
});

test("cancelled history orders latest detected cancellations first and retains the order after viewing and reopening", async () => {
  let oldOrderCancelled = false;
  const line = (fulfillment, fields = {}) => ({ article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 2, price: 100,
    status: null, fulfillment, expectedDate: null, guaranteedDate: null, warehouse: null, ...fields });
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading")
      && document.querySelector("#history-status-cancelled").title === "Новые отмены: 2");
    const headings = () => page.locator(".history-card h3").allTextContents();
    assert.deepEqual(await headings(), ["Заказ № NEWER", "Заказ № OLDER"]);
    await page.locator("#history-status-cancelled").click();
    await page.waitForFunction(() => !document.querySelector("#history-toggle").classList.contains("has-cancellations"));
    assert.deepEqual(await headings(), ["Заказ № NEWER"]);
    oldOrderCancelled = true;
    await page.locator("#history-reload").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading")
      && document.querySelector("#history-status-cancelled").title === "Новые отмены: 1");
    const expected = ["Заказ № OLDER", "Заказ № NEWER"];
    assert.deepEqual(await headings(), expected, "a newly cancelled older order goes above a previously cancelled newer order");
    await page.locator("#history-status-cancelled").click();
    await page.waitForFunction(() => !document.querySelector("#history-toggle").classList.contains("has-cancellations"));
    assert.deepEqual(await headings(), expected, "acknowledgement must not change the cancellation order");
    await page.locator("#history-search").fill("NEWER");
    assert.deepEqual(await headings(), ["Заказ № NEWER"]);
    await page.locator("#history-search").fill("");
    assert.deepEqual(await headings(), expected);
    await page.locator("#history-status-all").click();
    assert.deepEqual(await headings(), ["Заказ № NEWER", "Заказ № OLDER"], "other statuses keep order-date sorting");
    await page.locator("#history-status-cancelled").click();
    await page.locator("#history-close").click();
    await page.locator("#history-toggle").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 2);
    assert.deepEqual(await headings(), expected);
    await page.locator("#history-tab-all").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 3);
    await page.locator("#history-status-cancelled").click();
    assert.equal((await headings())[0], "Заказ № OLDER");
    assert.equal(await page.locator(".history-card").first().locator(".history-card__identity > small").first().textContent(), "PartKOM",
      "the combined tab uses each supplier's cancellation timestamp even with matching order numbers");
    await page.locator("#history-reload").click();
    await page.waitForFunction(() => !document.querySelector(".history-loading") && document.querySelectorAll(".history-card").length === 3);
    assert.equal(await page.locator(".history-card").first().locator(".history-card__identity > small").first().textContent(), "PartKOM");
  }, { fixedTime: "2026-11-10T12:00:00Z", reducedMotion: "reduce",
    partKomOrderHistory: async () => ({ limited: false, orders: [
      { number: "NEWER", date: "2026-11-08", items: [line("cancelled")] },
      { number: "OLDER", date: "2026-11-01", items: [oldOrderCancelled ? line("partial", { cancelledQuantity: 1 }) : line("processing")] },
    ] }), supplierOrderHistory: async ({ supplier }) => ({ limited: false, orders: supplier === "rossko"
      ? [{ number: "OLDER", date: "2026-11-09", items: [line("cancelled")] }] : [] }),
  });
});

test("history sorts every supplier newest first regardless of item status and aligns columns across different card contents", async () => {
  const order = (number, states, date = "2026-10-15 12:30:00", fields = {}) => ({ number, date,
    items: states.map((fulfillment) => ({ article: "A1", brand: "TEST", title: "Тестовая деталь", quantity: 2, price: 343,
      status: null, fulfillment, expectedDate: "2026-10-20", guaranteedDate: null, warehouse: null, ...fields })) });
  const history = { orders: [
    order("RECEIVED", ["delivered"]),
    order("CANCELLED-MIXED", ["delivered", "cancelled"]),
    order("PARTIAL-MIXED", ["cancelled", "partial"]),
    order("MOVING-MIXED", ["partial", "in_transit"], "2026-10-13 12:30:00"),
    order("READY", ["ready"], "2026-10-14 12:30:00"),
    order("PROCESSING-OLD", ["processing"], "2026-10-11 12:30:00"),
    order("PROCESSING-MIXED", ["cancelled", "processing"], "2026-10-12 12:30:00", {
      title: "Тестовая деталь с длинным описанием для проверки переноса строк в колонке запчасти".repeat(3),
      status: "Подробный статус поставщика с дополнительным пояснением", warehouse: "Тестовый склад выдачи",
      guaranteedDate: "2026-10-22", price: 123456.78,
    }),
    order("PROCESSING-NEW", ["processing"]),
    order("UNPRICED", ["in_transit"], null, { price: null }),
    order("RETURNED", ["returned"]), order("UNAVAILABLE", ["cancelled"], "2026-10-15 18:45:00"),
    order("UNKNOWN", ["processing", "unknown"], "2026-10-12 19:00:00"),
  ], limited: false };
  const expected = ["UNAVAILABLE", "RECEIVED", "CANCELLED-MIXED", "PARTIAL-MIXED", "PROCESSING-NEW", "RETURNED",
    "READY", "MOVING-MIXED", "UNKNOWN", "PROCESSING-MIXED", "PROCESSING-OLD", "UNPRICED"].map((number) => `Заказ № ${number}`);
  const alignedColumns = async (page) => {
    if (page.viewportSize().width <= 800) {
      await assertMobileDialogFits(page, "#history-modal");
      assert.equal(await page.locator(".history-card tbody tr").evaluateAll((rows) => rows.every((row) => getComputedStyle(row).display === "grid")), true);
      return;
    }
    const cards = await page.locator(".history-card").evaluateAll((nodes) => nodes.map((node) => {
      const rect = (element) => { const { x, width } = element.getBoundingClientRect(); return { x, width }; };
      return { columns: [...node.querySelectorAll("thead th")].map(rect),
        cells: [...node.querySelectorAll("tbody tr")].map((row) => [...row.children].map(rect)),
        ordered: rect(node.querySelector(".history-card__ordered")), quantity: rect(node.querySelector(".history-card__quantity")),
        overflows: node.scrollWidth > node.clientWidth,
        tableOverflows: node.querySelector("table").scrollWidth > node.querySelector("table").clientWidth };
    }));
    for (const card of cards) {
      for (const [index, column] of card.columns.entries()) {
        assert.ok(Math.abs(column.x - cards[0].columns[index].x) < 1);
        assert.ok(Math.abs(column.width - cards[0].columns[index].width) < 1);
        for (const cells of card.cells) assert.ok(Math.abs(cells[index].x - column.x) < 1);
      }
      assert.ok(Math.abs(card.ordered.x - cards[0].ordered.x) < 1);
      assert.ok(Math.abs(card.quantity.x - cards[0].quantity.x) < 1);
      assert.equal(card.overflows, false);
      assert.equal(card.tableOverflows, false);
    }
  };
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    for (const supplier of ["part-kom", "armtek", "forum-auto", "rossko"]) {
      if (supplier !== "part-kom") await page.locator(`#history-tab-${supplier}`).click();
      await page.locator(".history-card").first().waitFor();
      assert.deepEqual(await page.locator(".history-card h3").allTextContents(), supplier === "armtek"
        ? expected.filter((heading) => heading !== "Заказ № UNPRICED") : expected);
      const mixed = page.locator(".history-card").filter({ has: page.locator("h3", { hasText: "CANCELLED-MIXED" }) });
      assert.match(await mixed.locator(".history-card__states").innerText(), /Отменён.*Получен/s);
      await alignedColumns(page);
      await page.locator("#history-status-cancelled").click();
      assert.deepEqual(await page.locator(".history-card h3").allTextContents(), ["Заказ № UNAVAILABLE", "Заказ № CANCELLED-MIXED", "Заказ № PARTIAL-MIXED", "Заказ № PROCESSING-MIXED"]);
      await page.locator("#history-status-all").click();
    }
    if (process.env.HISTORY_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.HISTORY_SCREENSHOT_DIR, "history-desktop.png") });
    await page.locator("#history-reload").click();
    await page.locator(".history-card").first().waitFor();
    assert.deepEqual(await page.locator(".history-card h3").allTextContents(), expected);
    for (const width of [800, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await alignedColumns(page);
      assert.equal(await page.locator("#history-modal").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
      if (process.env.HISTORY_SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.HISTORY_SCREENSHOT_DIR, `history-${width}.png`) });
    }
  }, { fixedTime: "2026-10-15T12:00:00Z", partKomOrderHistory: async () => history, supplierOrderHistory: async () => history });
});

test("Rossko completed order uses green received badges and handed-to-customer details, while mixed orders remain mixed", async () => {
  let reloaded = false;
  const part = (article, status) => `<part><partnumber>${article}</partnumber><brand>TEST</brand><name>Тестовая деталь</name>
    <count>1</count><price>100</price><status>${status}</status></part>`;
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-rossko").click();
    const card = page.locator('.history-card[data-fulfillment="delivered"]');
    await card.waitFor();
    assert.match(await card.locator(".history-card__states").innerText(), /Получен/);
    assert.equal(await card.locator(".history-item-status .history-status--delivered").count(), 2);
    assert.deepEqual(await card.locator(".history-status-detail").allTextContents(), ["Передан покупателю", "Передан покупателю"]);
    assert.doesNotMatch(await card.innerText(), /В пути|Отгружено/);
    assert.equal(await card.evaluate((node) => getComputedStyle(node).borderLeftColor), "rgb(35, 131, 77)");
    reloaded = true;
    await page.locator("#history-reload").click();
    const mixed = page.locator('.history-card[data-fulfillment="mixed"]');
    await mixed.waitFor();
    assert.equal(await mixed.locator(".history-item-status .history-status--delivered").count(), 1);
    assert.equal(await mixed.locator(".history-item-status .history-status--processing").count(), 1);
    assert.match(await mixed.locator(".history-card__states").innerText(), /Получен · 1/);
    assert.match(await mixed.locator(".history-card__states").innerText(), /В обработке · 1/);
  }, { supplierOrderHistory: async () => parseRosskoOrderHistory(`<Envelope><Body><OrdersResult><success>true</success><OrdersList>
    <Order><id>771</id><created_date>15.10.2026 12:30:00</created_date><parts>
    ${part("A1", reloaded ? 1 : 2)}${part("B1", 2)}</parts></Order></OrdersList></OrdersResult></Body></Envelope>`) });
});

test("Rossko returned and unavailable positions use returned and cancelled tabs without an attention status", async () => {
  const part = (article, code) => `<part><partnumber>${article}</partnumber><brand>TEST</brand><name>Тестовая деталь</name>
    <price>100</price><count>1</count><status>${code}</status></part>`;
  const history = parseRosskoOrderHistory(`<Envelope><Body><OrdersResult><success>true</success><OrdersList>
    <Order><id>772</id><created_date>15.10.2026 12:30:00</created_date><delivery_date>18.10.2026</delivery_date><parts>
    ${part("A1", 31)}${part("B1", 31)}${part("C1", 36)}${part("D1", 7)}</parts></Order></OrdersList></OrdersResult></Body></Envelope>`);
  await withCartPage(async (page) => {
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-rossko").click();
    const card = page.locator(".history-card");
    await card.waitFor();
    assert.equal(await card.locator(".history-item-status .history-status--returned").count(), 3);
    assert.equal(await card.locator(".history-item-status .history-status--cancelled").count(), 1);
    assert.deepEqual(await card.locator(".history-status-detail").allTextContents(),
      ["Успешно возвращено", "Успешно возвращено", "Товар возвращён", "Нет в наличии"]);
    assert.doesNotMatch(await card.innerText(), /Требует внимания|Ожидаем товар на складе|Желаемая дата/);
    assert.match(await card.locator(".history-card__states").innerText(), /Отменён · 1/);
    assert.match(await card.locator(".history-card__states").innerText(), /Возвращён · 3/);
    for (const group of ["cancelled", "returned"]) {
      await page.locator(`#history-status-${group}`).click();
      assert.equal(await card.count(), 1);
      assert.equal(await card.locator("tbody tr").count(), 4);
    }
    await page.locator("#history-status-active").click();
    assert.equal(await card.count(), 0);
  }, { supplierOrderHistory: async () => history });
});

test("history cancels stale supplier results and shows safe errors and malformed payloads", async () => {
  await withCartPage(async (page) => {
    let releaseArmtek;
    const armtekGate = new Promise((resolve) => { releaseArmtek = resolve; });
    let armtekStarted;
    const started = new Promise((resolve) => { armtekStarted = resolve; });
    await page.route("**/api/order-history/armtek?*", async (route) => {
      armtekStarted();
      await armtekGate;
      await route.fulfill({ json: { orders: [], limited: false } });
    });
    await page.route("**/api/order-history/forum-auto", (route) => route.fulfill({ status: 401, json: { message: "Авторизация Forum Auto недоступна." } }));
    await page.route("**/api/order-history/rossko", (route) => route.fulfill({ json: { unexpected: true } }));
    await page.locator("#history-toggle").click();
    await page.locator("#history-tab-armtek").click();
    await started;
    await page.locator("#history-tab-forum-auto").click();
    await page.locator(".history-message.is-error").waitFor();
    releaseArmtek();
    assert.match(await page.locator("#history-results").innerText(), /Авторизация Forum Auto недоступна/);
    await page.locator("#history-tab-rossko").click();
    await page.waitForFunction(() => document.querySelector("#history-results").textContent.includes("Rossko вернул некорректную историю"));
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#history-modal[open]").count(), 0);
  });
});

test("opening cart refreshes only visible All items and lazily refreshes hidden excludeFromAll tabs on navigation", async () => {
  const extraOffers = [
    offer("armtek", 4, { supplier: "armtek", keyzak: "H1" }, { article: "HIDDEN-1", brand: "Filtron", price: 300 }),
    offer("part-kom", 4, { supplier: "part-kom", makerId: "301", providerId: "401" }, { article: "HIDDEN-2", brand: "Mann", price: 400 }),
  ];
  let blockHidden = true;
  let releaseHidden;
  const hiddenGate = new Promise((resolve) => { releaseHidden = resolve; });
  const refreshedArticles = [];
  await withCartPage(async (page, { origin, refreshCalls }) => {
    // Add all 4 offers (2 visible: armtek A1, part-kom A1; 2 for hidden tab: HIDDEN-1, HIDDEN-2)
    const buttons = page.locator("#results-body .cart-offer-button");
    const total = await buttons.count();
    assert.equal(total, 4);
    for (let i = 0; i < total; i++) {
      const added = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/cart/items" && res.request().method() === "POST");
      await buttons.nth(i).click();
      assert.equal((await added).status(), 201);
    }
    // Put HIDDEN-1 and HIDDEN-2 into a custom tab "Фильтра" with excludeFromAll: true via server API
    const cartState = await (await page.request.get(`${origin}/api/cart`)).json();
    const hiddenIds = cartState.items.filter((item) => item.result.article.startsWith("HIDDEN-")).map((item) => item.id);
    const visibleIds = cartState.items.filter((item) => !item.result.article.startsWith("HIDDEN-")).map((item) => item.id);
    assert.equal(hiddenIds.length, 2);
    assert.equal(visibleIds.length, 2);
    const tabsState = await (await page.request.get(`${origin}/api/cart/tabs`)).json();
    const customTabId = `custom-${randomUUID()}`;
    const savedTabs = await page.request.put(`${origin}/api/cart/tabs`, {
      data: { revision: tabsState.revision, tabs: [{ id: customTabId, name: "Фильтра", excludeFromAll: true, itemIds: hiddenIds }] },
    });
    assert.equal(savedTabs.status(), 200);

    // Open cart while hidden items would stall indefinitely if requested!
    const refreshBodies = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/api/cart/refresh" && req.method() === "POST") {
        refreshBodies.push(JSON.parse(req.postData() ?? "{}"));
      }
    });
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-modal")?.open
      && document.querySelector("#cart-refresh-overlay")?.hidden === true);

    // Only the 2 visible items were refreshed!
    assert.equal(refreshCalls.length, 1);
    assert.deepEqual([...refreshBodies[0].itemIds].sort(), [...visibleIds].sort());
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 2);

    // Trigger window focus -> must NOT trigger any extra supplier refresh
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(150);
    assert.equal(refreshCalls.length, 1);

    // Now allow hidden items to respond and switch to "Фильтра" -> lazily refreshes ONLY the 2 hidden items
    blockHidden = false;
    releaseHidden();
    const hiddenRefresh = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/cart/refresh");
    await page.locator(`#cart-tab-${customTabId}`).click();
    assert.equal((await hiddenRefresh).status(), 200);
    await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay")?.hidden === true);
    assert.equal(refreshCalls.length, 2);
    assert.deepEqual([...refreshBodies[1].itemIds].sort(), [...hiddenIds].sort());
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 2);

    // Switching back to "Все" and back to "Фильтра" triggers 0 extra refreshes!
    await page.locator("#cart-tab-all").click();
    await page.waitForTimeout(100);
    await page.locator(`#cart-tab-${customTabId}`).click();
    await page.waitForTimeout(100);
    assert.equal(refreshCalls.length, 2);

    // Now move ALL items into "Фильтра" (so "Все" is empty), close and reopen cart -> 0 refreshes on open!
    const latestTabs = await (await page.request.get(`${origin}/api/cart/tabs`)).json();
    await page.request.put(`${origin}/api/cart/tabs`, {
      data: { revision: latestTabs.revision, tabs: [{ id: customTabId, name: "Фильтра", excludeFromAll: true, itemIds: [...visibleIds, ...hiddenIds] }] },
    });
    await page.locator("#cart-close").click();
    await page.locator("#cart-toggle").click();
    await page.waitForFunction(() => document.querySelector("#cart-modal")?.open
      && document.querySelector("#cart-refresh-overlay")?.hidden === true);
    assert.equal(refreshCalls.length, 2, "empty All tab performs zero supplier refreshes");
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 0);

    // Closing the unvisited hidden tab reveals its items in "Все" and triggers one refresh for them!
    const closeRevealRefresh = page.waitForResponse((res) => new URL(res.url()).pathname === "/api/cart/refresh");
    await page.locator(`[data-cart-close-tab="${customTabId}"]`).click();
    assert.equal((await closeRevealRefresh).status(), 200);
    await page.waitForFunction(() => document.querySelector("#cart-refresh-overlay")?.hidden === true);
    assert.equal(refreshCalls.length, 3);
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 4);
  }, {
    extraOffers,
    refresh: async (lines) => {
      if (blockHidden && lines.some((line) => line.result.article.startsWith("HIDDEN-"))) {
        await hiddenGate;
      }
      refreshedArticles.push(lines.map((line) => line.result.article));
      return lines;
    },
  });
  assert.deepEqual(refreshedArticles[0], ["A1", "A1"]);
  assert.deepEqual(refreshedArticles[1].sort(), ["HIDDEN-1", "HIDDEN-2"]);
});

test("cart items allow copying articles without dragging, opening Google Images and running pricing search even when unavailable", async () => {
  await withCartPage(async (page, { searchCalls }) => {
    const copied = [];
    await page.exposeFunction("__recordClipboardWrite", (value) => { copied.push(value); });
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (text) => { await window.__recordClipboardWrite(text); } },
      });
    });

    const addFirst = page.locator("#results-body .cart-offer-button").first();
    await addFirst.click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "1");
    const addMissing = page.locator("#results-body tr").filter({ hasText: "OP6292" }).locator(".cart-offer-button");
    await addMissing.click();
    await page.waitForFunction(() => document.querySelector("#cart-badge").textContent === "2");

    await page.locator("#cart-toggle").click();
    await page.locator("#cart-items tr.is-unavailable").waitFor();
    await page.locator("#cart-refresh-overlay").waitFor({ state: "hidden" });

    const missingRow = page.locator("#cart-items tr[data-cart-item-id]").filter({ hasText: "OP6292" });
    const availableRow = page.locator("#cart-items tr[data-cart-item-id]").filter({ hasText: "A1" });

    // Unavailable row keeps part recovery controls crisp and interactive while dimming item details.
    assert.equal(await missingRow.locator(".cart-item-name").evaluate((node) => getComputedStyle(node).opacity), "0.5");
    assert.equal(await missingRow.locator(".cart-item-part").evaluate((node) => getComputedStyle(node).opacity), "1");
    assert.equal(await missingRow.locator(".cart-item-article").textContent(), "OP6292");
    assert.equal(await missingRow.locator(".cart-item-article").getAttribute("draggable"), "false");

    // Verify Google Images link on the unavailable item.
    const googleLink = missingRow.locator("a.photo-search-button");
    assert.equal(await googleLink.getAttribute("href"), "https://www.google.com/search?tbm=isch&q=Filtron+OP6292");
    assert.equal(await googleLink.getAttribute("target"), "_blank");
    assert.equal(await googleLink.getAttribute("rel"), "noopener noreferrer");
    assert.equal(await googleLink.getAttribute("draggable"), "false");

    // Verify clicking article on the unavailable row copies it and shows confirmation without dragging.
    const articleButton = missingRow.locator("button.cart-item-article");
    await articleButton.click();
    await page.waitForFunction(() => document.querySelector("#cart-items tr.is-unavailable button.cart-item-article")?.classList.contains("is-copied"));
    assert.deepEqual(copied, ["OP6292"]);
    assert.equal(await page.locator("#cart-modal > .cart-footer > .cart-toast").textContent(), "Артикул OP6292 скопирован.");
    assert.equal(await page.locator("#cart-modal > .cart-footer > .cart-toast").isVisible(), true);

    // Slight drag motion starting on the article button must not initiate row dragging.
    await page.locator("#cart-new-tab").click();
    const customTab = page.locator(".cart-tab-entry--custom .cart-tab").first();
    await page.locator("#cart-tab-all").click();
    const buttonBox = await articleButton.boundingBox();
    const tabBox = await customTab.boundingBox();
    await page.mouse.move(buttonBox.x + buttonBox.width / 2, buttonBox.y + buttonBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(tabBox.x + tabBox.width / 2, tabBox.y + tabBox.height / 2, { steps: 6 });
    assert.equal(await missingRow.evaluate((node) => node.classList.contains("is-cart-dragging")), false);
    await page.mouse.up();

    // Dragging the row by its name to the custom tab still works.
    await availableRow.locator(".cart-item-name").dragTo(customTab);
    await customTab.click();
    assert.equal(await page.locator("#cart-items tr[data-cart-item-id]").count(), 1);
    await page.locator("#cart-tab-all").click();

    // Capture desktop screenshots in default and New Year themes when requested.
    if (process.env.TEST_CAPTURE_DIR) {
      await articleButton.click();
      await page.waitForFunction(() => document.querySelector("#cart-items tr.is-unavailable button.cart-item-article")?.classList.contains("is-copied"));
      await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "cart-actions-desktop-default.png") });
      await page.evaluate(() => document.documentElement.setAttribute("data-theme", "new-year"));
      await page.locator("#cart-items tr.is-unavailable .product-pricing-button").hover();
      await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "cart-actions-desktop-ny.png") });
      await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
    }

    // Mobile layout fits cleanly with zero horizontal overflow and green copied styling.
    await page.setViewportSize({ width: 390, height: 844 });
    await articleButton.click();
    await page.waitForFunction(() => document.querySelector("#cart-items tr.is-unavailable button.cart-item-article")?.classList.contains("is-copied"));
    assert.equal(await articleButton.evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(231, 246, 238)");
    await assertMobileDialogFits(page, "#cart-modal");
    if (process.env.TEST_CAPTURE_DIR) {
      await page.screenshot({ path: join(process.env.TEST_CAPTURE_DIR, "cart-actions-mobile.png") });
    }
    await page.setViewportSize({ width: 1366, height: 850 });

    // Pricing search button works on the unavailable item, closes the cart and runs a search in a new tab.
    const searchesBefore = searchCalls.length;
    const tabsBefore = await page.locator("#search-tabs-list .search-tab").count();
    const pricingButton = missingRow.locator("button.product-pricing-button");
    assert.equal(await pricingButton.isEnabled(), true);
    await pricingButton.click();
    await page.waitForFunction(() => !document.querySelector("#cart-modal").open);
    await page.waitForFunction(() => document.querySelector("#article-input").value === "OP6292");
    await page.waitForFunction(() => document.querySelector("#results-panel").getAttribute("aria-busy") === "false");
    assert.equal(searchCalls.length, searchesBefore + 1);
    assert.equal(searchCalls.at(-1).article, "OP6292");
    assert.equal(await page.locator("#search-tabs-list .search-tab").count(), tabsBefore + 1);
    assert.match(await page.locator("#search-tabs-list .search-tab.active").textContent(), /OP6292/);
  }, {
    reducedMotion: "reduce",
    extraOffers: [offer("armtek", 50, { supplier: "armtek", keyzak: "OP6292" }, { brand: "Filtron", article: "OP6292", price: 419 }, "Масляный фильтр")],
    refresh: async (lines) => lines.map((line) => ({
      ...structuredClone(line),
      ...(line.result.article === "OP6292" ? { refreshIssue: { reason: "not_found", message: "Товара больше нет у поставщика." } } : {}),
    })),
  });
});
