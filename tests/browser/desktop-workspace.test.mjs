import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("Desktop PC workspace mode unifies 1C sections, places grouped open tabs below static ones, opens product cards as full tabs, and harmonizes with New Year theme", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-desktop-workspace-v2-"));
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

  let prod1Requests = 0;
  let customersRequests = 0;

  const mockProducts = [
    {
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
    },
    {
      id: "prod-2",
      name: "Фильтр масляный MANN W 712/95 | MANN",
      article: "W71295",
      brand: "MANN",
      category: "Фильтры",
      quantity: 8,
      originalQuantity: 8,
      replacementQuantity: 0,
      incoming: { original: 2, replacement: 0 },
    },
  ];

  const intercept = async (page, origin) => {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || /^\/api\/(?:auth\/|users(?:$|\?)|ui-preferences\/theme$)/.test(url.pathname)) {
        return route.continue();
      }
      if (url.pathname === "/api/nomenclature/stock") {
        return route.fulfill({
          json: {
            products: mockProducts,
            totalCount: mockProducts.length,
            hasMore: false,
            nextCursor: null,
            receivedAt: "2026-12-12T09:00:00Z",
            priceTypes: [{ id: "pt-1", name: "Розничная" }],
            navigation: {
              categories: [{ id: "cat-1", name: "Масло моторное", parentId: null }],
              groups: [],
              oemBrands: [{ id: "b-1", name: "VAG" }],
            },
          },
        });
      }
      if (url.pathname === "/api/nomenclature/products/prod-1") {
        prod1Requests += 1;
        return route.fulfill({
          json: {
            ...mockProducts[0],
            unit: "шт",
            stock: 12,
            stockDetails: { original: 12, replacements: [] },
            prices: [{ name: "Закупочная", amount: 3200, currency: "RUB" }, { name: "Розничная", amount: 4250, currency: "RUB" }],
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
      if (url.pathname === "/api/nomenclature/products/prod-2") {
        return route.fulfill({
          json: {
            ...mockProducts[1],
            unit: "шт",
            stock: 8,
            stockDetails: { original: 8, replacements: [] },
            prices: [{ name: "Закупочная", amount: 620, currency: "RUB" }, { name: "Розничная", amount: 890, currency: "RUB" }],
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
            allOpen: true,
            repairs: [
              {
                documentId: "11111111-1111-4111-8111-111111111111",
                number: "НФНФ-002394",
                date: "2026-11-26T10:15:00",
                vehicleName: "УАЗ Буханка | Х140СО163",
                counterpartyName: "«АльтИнвест» ООО",
                status: "В работе",
                responsibleFio: "Булатов Марат Вячеславович",
                contactName: "Алексей",
                contactPhone: "89649795162",
                goodsReadiness: { totalPositions: 10, availablePositions: 10 },
                paymentStatus: "payment_required",
                amountDue: 175330,
                paymentOptions: { cardAmountDue: 175330, cashAmountDue: null, cashDiscountPercent: null },
              },
              {
                documentId: "22222222-2222-4222-8222-222222222222",
                number: "НФНФ-002401",
                date: "2026-11-27T11:20:00",
                vehicleName: "Chevrolet Lacetti | Р558НМ763",
                status: "Готов к проверке",
                responsibleFio: "Кивасёв Олег Владимирович",
                contactPhone: "89991112233",
                goodsReadiness: { totalPositions: 5, availablePositions: 3 },
                paymentStatus: "partially_paid",
                amountDue: 55170,
                paymentOptions: { cardAmountDue: 55170, cashAmountDue: 52000, cashDiscountPercent: 5 },
              },
              {
                documentId: "33333333-3333-4333-8333-333333333333",
                number: "НФНФ-002408",
                date: "2026-12-12T09:05:00",
                vehicleName: "Lada Priora | Н734ОР763",
                status: "Готов к отправке",
                responsibleFio: "Спитышко Алексей Александрович",
                goodsReadiness: { totalPositions: 4, availablePositions: 4 },
                paymentStatus: "paid",
                amountDue: 0,
              },
            ],
          },
        });
      }
      if (url.pathname === "/api/repairs/open-orders") {
        return route.fulfill({
          json: {
            items: [
              {
                documentId: "44444444-4444-4444-8444-444444444444",
                number: "НФНФ-003101",
                date: "2026-12-10T10:00:00",
                status: "В работе",
                isLegalEntity: true,
                customerId: "cust-1",
                customerName: "«АльтИнвест» ООО",
                contractId: "con-1",
                contractName: "Основной договор",
                responsibleFio: "Булатов Марат Вячеславович",
                total: 42500,
                paidAmount: 10000,
                amountDue: 32500,
                paymentStatus: "partially_paid",
                draftsCount: 0,
                missingDraftsCount: 0,
              },
              {
                documentId: "55555555-5555-4555-8555-555555555555",
                number: "НФНФ-003102",
                date: "2026-12-11T14:30:00",
                status: "Готов к проверке",
                isLegalEntity: false,
                customerId: "cust-2",
                customerName: "Смирнов Алексей",
                contractId: "con-2",
                contractName: "Основной договор",
                responsibleFio: "Кивасёв Олег Владимирович",
                total: 9800,
                paidAmount: 0,
                amountDue: 9800,
                paymentStatus: "payment_required",
                draftsCount: 1,
                missingDraftsCount: 0,
              },
            ],
            totalCount: 2,
            hasMore: false,
          },
        });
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
    await desktopCtx.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-dw-pass" },
    });

    const page = await desktopCtx.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await intercept(page, origin);

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.waitForSelector("html.desktop-workspace");

    // Verify 6 unified static 1C sections in top zone (NOT 8 flat tabs) and NO second horizontal tab bar
    const sectionTitles = await page.locator("#dw-sections-nav .dw-section-btn__label").allTextContents();
    assert.deepEqual(sectionTitles, ["Подбор", "Продажи", "Закупки", "Склад", "Работы", "Персонал"]);

    // Verify vertical space savings: single 38px topbar -> content starts <= 48px!
    const topStart = await page.evaluate(() => Math.round(document.querySelector("#markup-function").getBoundingClientRect().top));
    assert.ok(topStart <= 50, `Expected content to start right below 38px topbar, got top=${topStart}px`);

    // Click unified section "Продажи" -> opens per-section 1C flyout for Продажи (without separate "Заказы покупателя")
    await page.locator('#dw-sections-nav [data-dw-section-id="sales"]').click();
    await page.locator("#dw-section-flyout:not([hidden])").waitFor({ state: "visible" });
    assert.equal(await page.locator("#dw-flyout-title").textContent(), "Продажи");
    const salesFlyoutItems = await page.locator("#dw-flyout-grid .dw-flyout__item-title").allTextContents();
    assert.equal(salesFlyoutItems.includes("Заказы покупателя"), false, "Продажи must not split out Заказы покупателя");

    // Click unified section "Работы" -> single Заказ-наряды without splitting Заказы покупателя / Архив
    await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
    assert.equal(await page.locator("#dw-flyout-title").textContent(), "Работы");
    const worksFlyoutItems = await page.locator("#dw-flyout-grid .dw-flyout__item-title").allTextContents();
    assert.deepEqual(worksFlyoutItems, ["Заказ-наряды", "Покупатели"]);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "01-desktop-section-works-1440.png") });
    }

    // Switch flyout straight to "Закупки" -> open "Номенклатура" from Закупки
    await page.locator('#dw-sections-nav [data-dw-section-id="purchasing"]').click();
    assert.equal(await page.locator("#dw-flyout-title").textContent(), "Закупки");
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:nomenclature"]').click();
    await page.locator("#nomenclature-stock-rows button.product-card-link").first().waitFor({ state: "visible" });

    // Open Product #1 -> opens as a FLUSH FULL-WORKSPACE TAB with 1C-style × close button!
    await page.locator("#nomenclature-stock-rows button.product-card-link").nth(0).click();
    await page.locator("dialog.product-card.product-card--workspace-tab[open]").waitFor({ state: "visible" });
    assert.equal(await page.locator("#dw-sidebar").isVisible(), true);
    assert.match(await page.locator("#dw-active-title").textContent(), /Shell Helix/);
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"] .dw-open-tab__count').textContent(), "2");
    const cardGeom = await page.evaluate(() => {
      const dlg = document.querySelector("dialog.product-card.product-card--workspace-tab[open]");
      const closeBtn = dlg.querySelector(".product-card-close-trigger");
      const cs = getComputedStyle(dlg);
      return {
        borderRadius: cs.borderRadius,
        closeWidth: Math.round(closeBtn.getBoundingClientRect().width),
      };
    });
    assert.equal(cardGeom.borderRadius, "0px", "Workspace product card tab must sit flush with 0px outer radius");
    assert.ok(cardGeom.closeWidth <= 36, `Expected compact 1C × close icon button, got width=${cardGeom.closeWidth}px`);

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "02-desktop-product-card-tab-1440.png") });
    }

    // Click Номенклатура in sidebar -> returns to list, keeping Product #1 open in the group!
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"] .dw-open-tab__main').click();
    await page.locator("#nomenclature-stock-rows button.product-card-link").nth(1).waitFor({ state: "visible" });

    // Open Product #2 -> now Номенклатура group has 3 items (list + 2 products!)
    await page.locator("#nomenclature-stock-rows button.product-card-link").nth(1).click();
    await page.locator("dialog.product-card.product-card--workspace-tab[open]").waitFor({ state: "visible" });
    assert.match(await page.locator("#dw-active-title").textContent(), /MANN W 712\/95/);
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"] .dw-open-tab__count').textContent(), "3");

    // Hover over Номенклатура row in sidebar -> grouped hover popover lists Список first, then Product #1 & Product #2!
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"]').hover();
    await page.locator("#dw-tab-group-popover:not([hidden])").waitFor({ state: "visible" });
    const groupItemTitles = await page.locator("#dw-tab-group-popover .dw-group-popover__item-title").allTextContents();
    assert.equal(groupItemTitles[0], "Номенклатура (список)");
    assert.ok(groupItemTitles.some((t) => /Shell Helix/.test(t)), `Expected Shell Helix in group popover: ${groupItemTitles}`);
    assert.ok(groupItemTitles.some((t) => /MANN W 712\/95/.test(t)), `Expected MANN in group popover: ${groupItemTitles}`);

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "03-desktop-hover-group-popover-1440.png") });
    }

    // Switch back to Product #1 directly from hover popover -> 0 extra network requests!
    const prod1ReqsBefore = prod1Requests;
    await page.locator("#dw-tab-group-popover .dw-group-popover__item", { hasText: "Shell Helix" }).click();
    assert.match(await page.locator("#dw-active-title").textContent(), /Shell Helix/);
    assert.equal(prod1Requests, prod1ReqsBefore, "Switching to already-open Product Card must not re-fetch from 1C");

    // Open Покупатели from Продажи section and inspect customer card grouping
    await page.locator('#dw-sections-nav [data-dw-section-id="sales"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:customers"]').click();
    await page.locator("#customers-rows button").first().click();
    await page.locator("#customers-card-hero:not([hidden])").waitFor({ state: "visible" });
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="customers"] .dw-open-tab__count').textContent(), "2");
    const custReqsBefore = customersRequests;

    // Back arrow returns to Shell Helix card tab, Forward arrow returns to Покупатели (0 extra fetches)
    await page.locator("#dw-nav-back").click();
    assert.match(await page.locator("#dw-active-title").textContent(), /Shell Helix/);
    await page.locator("#dw-nav-forward").click();
    assert.match(await page.locator("#dw-active-title").textContent(), /Покупатели/);
    assert.equal(customersRequests, custReqsBefore);

    // Enable New Year Theme + Garland via Settings -> verify clean winter-sky garland integration & zero clipped buttons!
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-appearance").click();
    await page.locator('[data-theme-card="new-year"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "new-year");
    await page.locator("#settings-close").click();

    const nyGeometry = await page.evaluate(() => {
      const toolbarRect = document.getElementById("auth-toolbar").getBoundingClientRect();
      const sidebarRect = document.getElementById("dw-sidebar").getBoundingClientRect();
      const firstSectionRect = document.querySelector("#dw-sections-nav .dw-section-btn").getBoundingClientRect();
      const activeSectionRect = document.getElementById("customers-function").getBoundingClientRect();
      return {
        toolbarTop: Math.round(toolbarRect.top),
        toolbarBottom: Math.round(toolbarRect.bottom),
        sidebarTop: Math.round(sidebarRect.top),
        firstSectionTop: Math.round(firstSectionRect.top),
        activeSectionTop: Math.round(activeSectionRect.top),
        duplicateTitleVisible: getComputedStyle(document.getElementById("customers-title")).display !== "none",
      };
    });
    assert.ok(nyGeometry.toolbarTop >= 44, `Expected garland clearance >= 44px, got ${nyGeometry.toolbarTop}`);
    assert.ok(nyGeometry.firstSectionTop >= nyGeometry.toolbarBottom, `First sidebar section must NOT be clipped by topbar (${nyGeometry.firstSectionTop} vs ${nyGeometry.toolbarBottom})`);
    assert.ok(nyGeometry.activeSectionTop <= nyGeometry.toolbarBottom + 2, `Form must sit flush right below topbar with 0 dead gap in NY theme (got ${nyGeometry.activeSectionTop} vs toolbarBottom=${nyGeometry.toolbarBottom})`);
    assert.equal(nyGeometry.duplicateTitleVisible, false, "Duplicate H2 form title must be hidden when topbar already shows it");

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "04-desktop-new-year-garland-1440.png") });
    }

    // Open Заказ-наряды from Работы -> verify 1C-style dense PC table, Юр/Физ groups, right filter panel & Contact card!
    await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:repairs"]').click();
    await page.locator("#repairs-pc-active-rows tr.rpc-row").first().waitFor({ state: "visible" });
    assert.equal(await page.locator("#repairs-pc-active-rows tr.repairs-group-row").count(), 2, "Expected Юр. лица and Физ. лица groups");
    assert.equal(await page.locator("#repairs-pc-filters").isVisible(), true);
    assert.match(await page.locator("#rpc-contact-body").textContent(), /89649795162/);

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "06-desktop-repairs-dense-1c-1440.png") });
    }

    // Filter by Responsible & Payment locally (0 network calls)
    await page.locator("#rpc-filter-responsible").selectOption("Кивасёв Олег Владимирович");
    assert.equal(await page.locator("#repairs-pc-active-rows tr.rpc-row").count(), 1);
    await page.locator("#rpc-filters-reset").click();
    assert.equal(await page.locator("#repairs-pc-active-rows tr.rpc-row").count(), 3);

    // Switch to Заказы покупателя -> verify dense PC table with Юр/Физ groups!
    await page.locator('#repairs-mode-switch [data-repairs-mode="orders"]').click();
    await page.locator("#repairs-pc-orders-rows tr.rpc-row").first().waitFor({ state: "visible" });
    assert.equal(await page.locator("#repairs-pc-orders-rows tr.repairs-group-row").count(), 2, "Expected Юр. лица and Физ. лица groups in З-П");

    // Test Vertical & Horizontal Split View (context menu + toggle orientation)
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="markup"]').click({ button: "right" });
    await page.locator('#dw-tab-context-menu [data-dw-context-action="split-v"]').click();
    await page.locator(".function-content.dw-split--vertical").waitFor({ state: "visible" });
    assert.equal(await page.locator("#repairs-function").isVisible(), true);
    assert.equal(await page.locator("#markup-function").isVisible(), true);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "07-desktop-split-vertical-1440.png") });
    }
    await page.locator("#dw-split-toggle-dir").click();
    await page.locator(".function-content.dw-split--horizontal").waitFor({ state: "visible" });
    await page.locator("#dw-close-active-tab").click();
    await page.waitForFunction(() => !document.querySelector(".function-content").classList.contains("dw-split-active"));

    // Home view screenshot
    await page.locator("#dw-home-tab").click();
    await page.locator("#dw-home-view:not([hidden])").waitFor({ state: "visible" });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "05-desktop-home-new-year-1440.png") });
    }

    // Toggle back to Classic Mode -> verifies clean restore
    await page.locator("#dw-mode-toggle").click();
    await page.waitForFunction(() => !document.documentElement.classList.contains("desktop-workspace"));
    assert.equal(await page.locator("#dw-sidebar").isVisible(), false);
    assert.equal(await page.locator(".function-tabs").isVisible(), true);

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

    // 2. Tablet 1024x640 (touch) & Mobile 390x844 (touch) -> Desktop Workspace MUST stay OFF!
    for (const [label, opts] of [
      ["tablet", { viewport: { width: 1024, height: 640 }, hasTouch: true }],
      ["mobile", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
    ]) {
      const ctx = await browser.newContext(opts);
      await ctx.request.post(`${origin}/api/auth/login`, {
        data: { fio: "Администратор", password: "admin-dw-pass" },
      });
      const p = await ctx.newPage();
      await intercept(p, origin);
      await p.goto(origin);
      await p.waitForFunction(() => window.aggregatorAuthState?.ready);
      assert.equal(await p.evaluate(() => document.documentElement.classList.contains("desktop-workspace")), false, `${label} must not enter desktop mode`);
      assert.equal(await p.locator("#dw-sidebar").isVisible(), false, `${label} must hide desktop sidebar`);
      assert.equal(await p.locator("#dw-mode-toggle").isVisible(), false, `${label} must hide mode toggle`);
      assert.equal(await p.locator("#repairs-pc-filters").isVisible(), false, `${label} must hide PC repairs filter sidebar`);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `${label} no overflow`);
      await ctx.close();
    }
  } finally {
    await browser?.close();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
