import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("Desktop PC workspace mode opens forms as live tabs, saves space, mirrors minimized cards, and stays off on tablet/mobile", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-desktop-workspace-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-dw-pass");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  const screenshotDir = process.env.DW_SCREENSHOT_DIR || "";
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

  let nomenclatureRequests = 0;
  let customersRequests = 0;

  const mockProduct = {
    id: "prod-1",
    name: "Масло моторное Shell Helix Ultra 5W-30 4л | SHELL",
    article: "550046267",
    brand: "SHELL",
    category: "Масло моторное",
    quantity: 12,
    originalQuantity: 12,
    replacementQuantity: 4,
    incoming: { original: 0, replacement: 0 },
    oilSpecs: { sae: "5W-30", api: ["SP"], acea: ["A3/B4"] },
  };

  const intercept = async (page, origin) => {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || /^\/api\/(?:auth\/|users(?:$|\?)|ui-preferences\/theme$)/.test(url.pathname)) {
        return route.continue();
      }
      if (url.pathname === "/api/nomenclature/stock") {
        nomenclatureRequests += 1;
        return route.fulfill({
          json: {
            products: [mockProduct],
            totalCount: 1,
            hasMore: false,
            nextCursor: null,
            receivedAt: "2026-12-12T09:00:00Z",
            priceTypes: [{ id: "pt-1", name: "Розничная" }],
            oemBrands: ["VAG", "BMW"],
            navigation: {
              categories: [{ id: "cat-1", name: "Масло моторное", parentId: null }],
              groups: [],
              oemBrands: [{ id: "b-1", name: "VAG" }, { id: "b-2", name: "BMW" }],
            },
          },
        });
      }
      if (url.pathname === "/api/nomenclature/products/prod-1") {
        return route.fulfill({
          json: {
            id: "prod-1",
            name: mockProduct.name,
            article: mockProduct.article,
            brand: mockProduct.brand,
            category: mockProduct.category,
            unit: "шт",
            stock: 12,
            stockDetails: { original: 12, replacements: [] },
            incoming: { original: 0, replacement: 0 },
            prices: { purchase: 3200, retail: 4250, retailCashless: 4400 },
            monthlySales: [],
            average: 0,
            recommendation: 0,
            detailsPending: false,
            canEditProduct: true,
            canEditReplacements: true,
            priceTypes: [],
            defaultPriceTypes: [],
          },
        });
      }
      if (url.pathname === "/api/nomenclature/navigation") {
        return route.fulfill({ json: { categories: [{ id: "cat-1", name: "Масло моторное", count: 1 }], groups: [] } });
      }
      if (url.pathname === "/api/customers") {
        customersRequests += 1;
        return route.fulfill({
          json: {
            items: [
              { id: "cust-1", name: "ИП Иванов Сергей Петрович", isLegal: true, inactive: false },
              { id: "cust-2", name: "Смирнов Алексей", isLegal: false, inactive: false },
            ],
            total: 2,
            hasMore: false,
          },
        });
      }
      if (url.pathname === "/api/customers/cust-1") {
        return route.fulfill({
          json: {
            customer: { id: "cust-1", name: "ИП Иванов Сергей Петрович", isLegal: true, phone: "+7 999 000-11-22", inn: "1234567890" },
            contracts: [
              { id: "con-1", name: "Toyota Camry А123ВС77", documentsCount: 4, lastDocumentDate: "2026-12-10T10:00:00Z" },
            ],
          },
        });
      }
      if (url.pathname === "/api/repairs") {
        return route.fulfill({
          json: {
            enabled: true,
            repairs: [
              {
                id: "rep-1",
                number: "ЗН-00142",
                date: "2026-12-12T08:00:00Z",
                vehicle: "Toyota Camry",
                plate: "А123ВС77",
                customer: "ИП Иванов Сергей Петрович",
                isLegal: true,
                status: "В работе",
                total: 18500,
                amountDue: 18500,
              },
            ],
          },
        });
      }
      if (url.pathname === "/api/repairs/open-orders") {
        return route.fulfill({ json: { items: [], total: 0, hasMore: false } });
      }
      if (url.pathname === "/api/repairs/archive") {
        return route.fulfill({ json: { items: [], total: 0, hasMore: false } });
      }
      if (url.pathname === "/api/purchasing/supplier-orders") {
        return route.fulfill({ json: { items: [], total: 0, hasMore: false } });
      }
      const defaults = {
        "/api/suppliers/sessions": { sessions: [] },
        "/api/applicability/api-key": { configured: false, persistent: false, maskedKey: null },
        "/api/applicability/proxies": {
          persistent: false,
          activeRouteId: null,
          proxies: [],
          directLimited: false,
          usage: { requestCount: 0 },
          directUsage: { requestCount: 0, secondsUntilReset: null },
        },
        "/api/garage/vehicles": { vehicles: [] },
        "/api/cart": { tabs: [{ id: "default", name: "Корзина", items: [] }], activeTabId: "default" },
        "/api/order-notifications": { items: [], unreadCount: 0 },
      };
      return route.fulfill({ json: defaults[url.pathname] ?? { items: [], articles: [], brandCounts: [], hasMore: false } });
    });
  };

  try {
    await new Promise((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });

    // 1. Desktop PC 1440x900
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const loginRes = await desktopCtx.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-dw-pass" },
    });
    assert.equal(loginRes.status(), 200);

    const page = await desktopCtx.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await intercept(page, origin);

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.waitForSelector("html.desktop-workspace");

    // Measure workspace geometry in Desktop Mode vs Classic Mode
    const desktopMetrics = await page.evaluate(() => {
      const section = document.querySelector("#markup-function").getBoundingClientRect();
      return {
        width: Math.round(section.width),
        top: Math.round(section.top),
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });
    assert.equal(desktopMetrics.overflowX, false, "Desktop mode must not overflow horizontally");

    // Toggle to Classic Mode to measure space savings directly
    await page.locator("#dw-mode-toggle").click();
    await page.waitForFunction(() => !document.documentElement.classList.contains("desktop-workspace"));
    const classicMetrics = await page.evaluate(() => {
      const section = document.querySelector("#markup-function").getBoundingClientRect();
      return {
        width: Math.round(section.width),
        top: Math.round(section.top),
      };
    });
    assert.ok(desktopMetrics.width > classicMetrics.width + 120, `Expected >120px wider workspace (got ${desktopMetrics.width} vs ${classicMetrics.width})`);

    // Toggle back ON to Desktop Workspace Mode
    await page.locator("#dw-mode-toggle").click();
    await page.waitForSelector("html.desktop-workspace");

    // Open multiple forms as separate tabs in Open Forms bar
    await page.locator("#nomenclature-function-tab").click();
    await page.locator("#nomenclature-stock-rows button.product-card-link").first().waitFor({ state: "visible" });
    await page.locator("#customers-function-tab").click();
    await page.locator("#customers-rows li").first().waitFor({ state: "visible" });
    await page.locator("#repairs-function-tab").click();

    const openTabTitles = await page.locator("#dw-tabs-list .dw-tab[data-dw-tab-kind='function'] .dw-tab__title").allTextContents();
    assert.deepEqual(openTabTitles, ["Проценка", "Номенклатура", "Покупатели", "Заказ-наряды"]);

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "01-desktop-tabs-repairs-1440.png") });
    }

    // Verify 0 extra network requests when switching back to already-open Покупатели tab
    const custReqsBefore = customersRequests;
    await page.locator('#dw-tabs-list .dw-tab[data-dw-tab-key="customers"] .dw-tab__main').click();
    await page.locator("#customers-rows li").first().waitFor({ state: "visible" });
    assert.equal(customersRequests, custReqsBefore, "Switching back to open Customers tab must not re-fetch list");

    // Open customer card -> tab shows dynamic context tag
    await page.locator("#customers-rows button").first().click();
    await page.locator("#customers-card-hero:not([hidden])").waitFor({ state: "visible" });
    const customerTag = await page.locator('#dw-tabs-list .dw-tab[data-dw-tab-key="customers"] .dw-tab__tag').textContent();
    assert.ok(customerTag && customerTag.includes("ИП Иванов"), `Expected customer tag, got ${customerTag}`);

    // Test Back / Forward history arrows (like 1C)
    await page.locator("#dw-nav-back").click();
    assert.equal(await page.locator('#dw-tabs-list .dw-tab[data-dw-tab-key="repairs"]').getAttribute("aria-selected"), "true");
    await page.locator("#dw-nav-forward").click();
    assert.equal(await page.locator('#dw-tabs-list .dw-tab[data-dw-tab-key="customers"]').getAttribute("aria-selected"), "true");

    // Test 1C-style Functions Flyout: open, star a favorite, launch "Подбор масла по допускам"
    await page.locator("#dw-all-functions-btn").click();
    await page.locator("#dw-functions-flyout:not([hidden])").waitFor({ state: "visible" });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "02-desktop-flyout-1440.png") });
    }
    await page.locator('#dw-functions-flyout [data-dw-star-id="fn:nomenclature:oil"]').click();
    await page.locator("#dw-flyout-search").fill("масл");
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:nomenclature:oil"]').click();
    await page.locator("#dw-functions-flyout").waitFor({ state: "hidden" });

    // Verify Nomenclature switched into Oil search mode and tab shows "Масло" tag
    const oilTag = await page.locator('#dw-tabs-list .dw-tab[data-dw-tab-key="nomenclature"] .dw-tab__tag').textContent();
    assert.equal(oilTag, "Масло");
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "03-desktop-nomenclature-oil-1440.png") });
    }

    // Test Product Card minimization -> appears as a live tab in global Open Forms bar!
    await page.locator("#nomenclature-stock-rows button.product-card-link").first().click();
    await page.locator("dialog.product-card[open]").waitFor({ state: "visible" });
    await page.locator("dialog.product-card .product-card-minimize-trigger").click();
    await page.locator("dialog.product-card").waitFor({ state: "hidden" });

    const cardTab = page.locator("#dw-tabs-list .dw-tab--card").first();
    await cardTab.waitFor({ state: "visible" });
    assert.match(await cardTab.textContent(), /Масло моторное Shell/i);

    // Switch to Проценка, then click the minimized product card tab right from Проценка!
    await page.locator('#dw-tabs-list .dw-tab[data-dw-tab-key="markup"] .dw-tab__main').click();
    await cardTab.locator(".dw-tab__main").click();
    await page.locator("dialog.product-card[open]").waitFor({ state: "visible" });
    await page.locator("dialog.product-card .product-card-close-trigger").click();
    await page.locator("dialog.product-card").waitFor({ state: "hidden" });

    // Expand Left Rail and screenshot
    await page.locator("#dw-rail-toggle").click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.dwRail), "expanded");
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "04-desktop-rail-expanded-1440.png") });
    }
    await page.locator("#dw-rail-toggle").click();

    // Test Ctrl+K Command Palette
    await page.keyboard.press("Control+k");
    await page.locator("#dw-command-palette:not([hidden])").waitFor({ state: "visible" });
    await page.locator("#dw-palette-input").fill("архив");
    await page.keyboard.press("Enter");
    await page.locator("#dw-command-palette").waitFor({ state: "hidden" });
    assert.equal(await page.locator('#dw-tabs-list .dw-tab[data-dw-tab-key="repairs"] .dw-tab__title').textContent(), "Архив заказов");

    // Close all tabs -> lands on Home View ("Начальная страница")
    while (await page.locator("#dw-tabs-list .dw-tab[data-dw-tab-kind='function']").count() > 0) {
      await page.locator("#dw-tabs-list .dw-tab[data-dw-tab-kind='function'] .dw-tab__close").first().click();
    }
    await page.locator("#dw-home-view:not([hidden])").waitFor({ state: "visible" });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "05-desktop-home-1440.png") });
    }

    // Reopen a form right from Home View
    await page.locator('#dw-home-view [data-dw-catalog-id="fn:markup"]').first().click();
    await page.locator("#dw-home-view").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#dw-tabs-list .dw-tab[data-dw-tab-key='markup']").count(), 1);

    assert.deepEqual(pageErrors, [], `Unexpected desktop page errors: ${pageErrors.join("; ")}`);

    // 2. Tablet 1024x640 (touch / narrow) — Desktop Workspace MUST stay OFF!
    const tabletCtx = await browser.newContext({ viewport: { width: 1024, height: 640 }, hasTouch: true });
    await tabletCtx.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-dw-pass" },
    });
    const tabletPage = await tabletCtx.newPage();
    await intercept(tabletPage, origin);
    await tabletPage.goto(origin);
    await tabletPage.waitForFunction(() => window.aggregatorAuthState?.ready);
    assert.equal(await tabletPage.evaluate(() => document.documentElement.classList.contains("desktop-workspace")), false);
    assert.equal(await tabletPage.locator("#dw-tabbar").isVisible(), false);
    assert.equal(await tabletPage.locator("#dw-mode-toggle").isVisible(), false);
    assert.equal(await tabletPage.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    if (screenshotDir) {
      await tabletPage.screenshot({ path: join(screenshotDir, "06-tablet-1024.png") });
    }

    // 3. Mobile 390x844 (touch) — Desktop Workspace MUST stay OFF!
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await mobileCtx.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-dw-pass" },
    });
    const mobilePage = await mobileCtx.newPage();
    await intercept(mobilePage, origin);
    await mobilePage.goto(origin);
    await mobilePage.waitForFunction(() => window.aggregatorAuthState?.ready);
    assert.equal(await mobilePage.evaluate(() => document.documentElement.classList.contains("desktop-workspace")), false);
    assert.equal(await mobilePage.locator("#dw-tabbar").isVisible(), false);
    assert.equal(await mobilePage.locator("#dw-mode-toggle").isVisible(), false);
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    if (screenshotDir) {
      await mobilePage.screenshot({ path: join(screenshotDir, "07-mobile-390.png") });
    }

    console.log(`Workspace space gain @1440x900: width ${classicMetrics.width}px -> ${desktopMetrics.width}px (+${desktopMetrics.width - classicMetrics.width}px), top ${classicMetrics.top}px -> ${desktopMetrics.top}px (-${classicMetrics.top - desktopMetrics.top}px), nomenclatureReqs=${nomenclatureRequests}, customersReqs=${customersRequests}`);
  } finally {
    await browser?.close();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
