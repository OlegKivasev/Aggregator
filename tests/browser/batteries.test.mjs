import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("Аккумуляторы: реестр, кнопка из карточки товара, баннер серийников с датой производства (ПК и мобильный)", async () => {
  const directory = await mkdtemp(join(tmpdir(), "batteries-ui-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
  });
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.TEST_BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH } : {}),
  });

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = "http://127.0.0.1:" + server.address().port;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(7000);

    const pageErrors = [];
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
      console.error("PAGEERROR:", err.message);
    });

    const batProductId = "11111111-1111-4111-8111-111111111111";
    const serial1Id = "22222222-2222-4222-8222-222222222221";
    const serial2Id = "22222222-2222-4222-8222-222222222222";
    const receiptId = "33333333-3333-4333-8333-333333333333";

    const mockItems = [
      {
        id: serial1Id,
        serial: "SN-VARTA-1001",
        productId: batProductId,
        productName: "Аккумулятор Varta Blue Dynamic 60Ah",
        article: "560408054",
        status: "in_stock",
        statusLabel: "На складе",
        manufactureDate: "2026-08-15",
        manufactureDateText: "15 августа 2026",
        receiptDocId: receiptId,
        receiptDocType: "receipt",
        receiptDocLabel: "Приходная накладная № 45 от 02.09.2026",
        receiptDate: "2026-09-02T11:20:00",
        supplierId: "",
        supplierName: "ООО АвтоБат-Опт",
        reserveDocId: "",
        reserveDocLabel: "",
        saleDocId: "",
        saleDocType: "",
        saleDocLabel: "",
        activeDocId: "",
        activeDocType: "",
        activeDocLabel: "",
        saleDate: "",
        counterpartyId: "",
        counterpartyName: "",
        comment: "Свежая партия",
        author: "Администратор",
        createdAt: "2026-09-02T11:21:00",
      },
      {
        id: serial2Id,
        serial: "SN-VARTA-1002",
        productId: batProductId,
        productName: "Аккумулятор Varta Blue Dynamic 60Ah",
        article: "560408054",
        status: "sold",
        statusLabel: "Продан",
        manufactureDate: "2026-06-10",
        manufactureDateText: "10 июня 2026",
        receiptDocId: receiptId,
        receiptDocType: "receipt",
        receiptDocLabel: "Приходная накладная № 45 от 02.09.2026",
        receiptDate: "2026-09-02T11:20:00",
        supplierId: "",
        supplierName: "ООО АвтоБат-Опт",
        reserveDocId: "",
        reserveDocLabel: "",
        saleDocId: "44444444-4444-4444-8444-444444444444",
        saleDocType: "workOrder",
        saleDocLabel: "Заказ-наряд № 901 от 10.10.2026",
        activeDocId: "44444444-4444-4444-8444-444444444444",
        activeDocType: "workOrder",
        activeDocLabel: "Заказ-наряд № 901 от 10.10.2026",
        saleDate: "2026-10-10T14:00:00",
        counterpartyId: "",
        counterpartyName: "Петров Сергей",
        comment: "",
        author: "Администратор",
        createdAt: "2026-09-02T11:21:00",
      },
    ];

    const mockModels = [
      {
        productId: batProductId,
        productName: "Аккумулятор Varta Blue Dynamic 60Ah",
        article: "560408054",
        physicalStock: 3,
        inStockSerials: 1,
        reservedSerials: 0,
        withoutSerialStock: 2,
        soldSerials: 1,
        writtenOffSerials: 0,
      },
    ];

    const listRequests = [];
    await page.route("**/*", async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.origin !== origin) return route.abort();
      if (!reqUrl.pathname.startsWith("/api/")) return route.continue();
      const path = reqUrl.pathname;
      const fulfill = (obj, status = 200) => route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(obj),
      });

      if (path === "/api/auth/session") return fulfill({ enabled: false, user: null });
      if (path === "/api/repairs") return fulfill({ repairs: [] });
      if (path === "/api/suppliers/sessions") return fulfill({ sessions: [] });
      if (path === "/api/applicability/api-key") return fulfill({ configured: false });
      if (path === "/api/applicability/proxies") return fulfill({ persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} });
      if (path === "/api/nomenclature/connection") return fulfill({ online: true, stockVersion: 44, stockReady: true, lastSeenAt: new Date().toISOString() });
      if (path === "/api/batteries") {
        listRequests.push(reqUrl.search);
        const statusParam = reqUrl.searchParams.get("status") || "all";
        const items = statusParam === "all" ? mockItems : mockItems.filter((it) => it.status === statusParam);
        return fulfill({
          items,
          models: mockModels,
          summary: { inStock: 1, reserved: 0, sold: 1, writtenOff: 0, withoutSerial: 2, total: 2 },
        });
      }
      if (path === "/api/batteries/document-context") {
        return fulfill({
          batteryProductIds: [batProductId],
          models: [{
            productId: batProductId,
            productName: "Аккумулятор Varta Blue Dynamic 60Ah",
            article: "560408054",
            physicalStock: 3,
            inStockSerials: 1,
            reservedSerials: 0,
            withoutSerialStock: 2,
            withoutSerialAvailable: 0, // zero serial-less available to verify checkbox disabled!
            availableSerials: [{
              id: serial1Id,
              serial: "SN-VARTA-1001",
              manufactureDate: "2026-08-15",
              manufactureDateText: "15 августа 2026",
              manufactureDateShort: "15 августа",
              status: "in_stock",
              isCurrentDoc: false,
            }],
          }],
          slots: [],
        });
      }
      if (path === `/api/nomenclature/products/${batProductId}`) {
        return fulfill({
          id: batProductId,
          name: "Аккумулятор Varta Blue Dynamic 60Ah",
          article: "560408054",
          brand: "Varta",
          brandId: null,
          category: "Аккумуляторы",
          categoryId: null,
          unit: "шт",
          stock: 3,
          stockDetails: { original: 3, replacements: [] },
          incoming: { original: 0, replacements: 0 },
          prices: [{ name: "Розничная", characteristic: "", unit: "шт", amount: 8900, currency: "RUB", primary: true }],
          oem: [],
          applicability: [],
          replacements: [],
          monthlySales: [],
          average: null,
          recommendation: null,
          canEditProduct: true,
          canEditReplacements: true,
          battery: {
            isBattery: true,
            inStockSerials: 1,
            reservedSerials: 0,
            withoutSerialStock: 2,
            soldSerials: 1,
          },
        });
      }
      return fulfill({});
    });

    await page.goto(origin, { waitUntil: "load" });
    await page.waitForFunction(() => Boolean(window.aggregatorAuthState?.ready && document.getElementById("nomenclature-batteries-open")));

    // 1. Verify "Аккумуляторы" is NOT shown as a standalone function tab, and open it from Nomenclature
    const standaloneTabHidden = await page.evaluate(() => Boolean(document.getElementById("batteries-function-tab")?.hidden));
    assert.equal(standaloneTabHidden, true, "Batteries must NOT be exposed as a standalone function tab");

    await page.evaluate(() => document.getElementById("nomenclature-function-tab")?.click());
    await page.waitForSelector("#nomenclature-batteries-open");
    await page.click("#nomenclature-batteries-open");
    await page.waitForSelector(".dg-batteries-table tbody tr");

    // Verify traceability columns are rendered: serial, manufacture date, supplier, receipt doc, buyer
    const tableText = await page.locator(".dg-batteries-table").first().innerText();
    assert.ok(tableText.includes("SN-VARTA-1001"), "Should display serial SN-VARTA-1001");
    assert.ok(tableText.includes("15 августа 2026"), "Should display Russian manufacture date");
    assert.ok(tableText.includes("ООО АвтоБат-Опт"), "Should display supplier from receipt");
    assert.ok(tableText.includes("Приходная накладная № 45"), "Should display receipt document");
    assert.ok(tableText.includes("Петров Сергей"), "Should display buyer on sold battery");

    // Verify no clipped column headers (1C UI Kit rule: label scrollWidth <= clientWidth + 1)
    const clippedHeaders = await page.evaluate(() => {
      const els = [...document.querySelectorAll("#batteries-function .dg-batteries-table thead th .dg-th-sort")];
      return els
        .filter((el) => el.offsetWidth > 0 && el.scrollWidth > el.clientWidth + 1)
        .map((el) => ({ text: el.textContent.trim(), scrollW: el.scrollWidth, clientW: el.clientWidth }));
    });
    assert.deepEqual(clippedHeaders, [], `Clipped headers found: ${JSON.stringify(clippedHeaders)}`);

    // 2. Switch to "Остатки и без серийника" tab
    await page.getByRole("button", { name: "Остатки и без серийника" }).click();
    await page.waitForSelector(".dg-battery-noserial-cell");
    const noSerialText = await page.locator(".dg-battery-noserial-cell").first().innerText();
    assert.equal(noSerialText.trim(), "2", "Should display 2 units without serial number");

    // 3. Click product name -> opens product card -> verify "Серийные номера" button at top!
    await page.locator(".dg-batteries-table-wrap:not([hidden]) .dg-link-btn").first().click();
    const serialsBtn = page.locator(".product-card-battery-serials-trigger");
    await serialsBtn.waitFor({ state: "visible" });
    const serialsBtnText = await serialsBtn.innerText();
    assert.ok(serialsBtnText.includes("Серийные номера"), `Expected button text, got: ${serialsBtnText}`);
    assert.ok(serialsBtnText.includes("на складе: 1"), "Should show in-stock badge");

    // Click "Серийные номера" -> filters Batteries registry by this product
    await serialsBtn.click();
    await page.waitForSelector(".dg-battery-filter-chip");
    const chipText = await page.locator(".dg-battery-filter-chip").innerText();
    assert.ok(chipText.includes("Varta Blue Dynamic 60Ah"), "Should show product filter chip");

    // 4. Test standalone battery-serials-banner live search, manufacture date display & validation
    const bannerCheck = await page.evaluate(async (pid) => {
      const mod = await import("/battery-serials-banner.js?v=bat-2");
      const banner = mod.createBatterySerialsBanner({ mode: "sale", documentType: "workOrder" });
      document.body.append(banner.element);
      await banner.syncItems([{ productId: pid, name: "Аккумулятор Varta Blue Dynamic 60Ah", quantity: 1 }]);
      const initialErr = banner.validateForPost();
      const input = banner.element.querySelector(".dg-battery-slot__picker-input");
      const noSerialCheck = banner.element.querySelector(".dg-battery-slot__noserial input");
      const noSerialDisabled = Boolean(noSerialCheck?.disabled);

      // Focus input to open dropdown and measure local filter speed
      input.focus();
      const t0 = performance.now();
      input.value = "1001";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      const filterMs = performance.now() - t0;

      const opt = document.querySelector(".dg-battery-picker-option");
      const optText = opt?.textContent || "";
      opt?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

      const mfgChipText = banner.element.querySelector(".dg-battery-slot__mfg-chip")?.textContent || "";
      const readyClass = banner.element.querySelector(".dg-battery-banner")?.classList.contains("is-ready");
      const afterErr = banner.validateForPost();
      const payload = banner.getSlotsPayload();
      banner.destroy();
      banner.element.remove();
      return { initialErr, noSerialDisabled, filterMs, optText, mfgChipText, readyClass, afterErr, payload };
    }, batProductId);

    assert.ok(bannerCheck.initialErr.length > 0, "Should block posting before serial is selected");
    assert.equal(bannerCheck.noSerialDisabled, true, "Checkbox 'Без серийника' must be disabled when withoutSerialAvailable = 0");
    assert.ok(bannerCheck.filterMs < 50, `Local filter should be instant (<50ms), got ${bannerCheck.filterMs.toFixed(2)}ms`);
    assert.ok(bannerCheck.optText.includes("15 августа 2026"), "Dropdown option must display manufacture date");
    assert.ok(bannerCheck.mfgChipText.includes("15 августа 2026"), "Selected chip must display manufacture date");
    assert.equal(bannerCheck.readyClass, true, "Banner must switch to ready green state when filled");
    assert.equal(bannerCheck.afterErr, "", "Validation must pass after selecting serial");
    assert.equal(bannerCheck.payload.length, 1);
    assert.equal(bannerCheck.payload[0].serialId, serial1Id);

    // 4b. Test showOnlySelected mode + live quantity 1 -> 2 update + single-line receipt layout
    const selectedModeCheck = await page.evaluate(async (pid1) => {
      const pid2 = "55555555-5555-4555-8555-555555555555";
      const otherPid = "66666666-6666-4666-8666-666666666666";
      const mod = await import("/battery-serials-banner.js?v=bat-2");
      const banner = mod.createBatterySerialsBanner({
        mode: "receipt",
        documentType: "receipt",
        showOnlySelected: true,
      });
      document.body.append(banner.element);
      await banner.syncItems([
        { productId: pid1, name: "Аккумулятор 75 прямая полярность | АКОМ", quantity: 1, isBattery: true },
        { productId: pid2, name: "Аккумулятор 60 обратная | Varta", quantity: 1, isBattery: true },
      ], { fetchMissing: false });

      const tabsCount = banner.element.querySelectorAll(".dg-battery-tab").length;
      const slotsWhenNoneSelected = banner.element.querySelectorAll(".dg-battery-slot").length;

      banner.setSelectedProduct(pid1);
      const slotsForPid1Qty1 = banner.element.querySelectorAll(".dg-battery-slot").length;
      const titleQty1 = banner.element.querySelector(".dg-doc-lock-banner__title")?.textContent || "";

      // Change quantity of pid1 from 1 to 2 -> must show 2 slots for pid1 immediately!
      await banner.syncItems([
        { productId: pid1, name: "Аккумулятор 75 прямая полярность | АКОМ", quantity: 2, isBattery: true },
        { productId: pid2, name: "Аккумулятор 60 обратная | Varta", quantity: 1, isBattery: true },
      ], { fetchMissing: false });
      const slotsForPid1Qty2 = banner.element.querySelectorAll(".dg-battery-slot").length;
      const titleQty2 = banner.element.querySelector(".dg-doc-lock-banner__title")?.textContent || "";

      // Verify serial input & date input stay on a single horizontal line at 1440px
      const firstSlot = banner.element.querySelector(".dg-battery-slot");
      const serialRect = firstSlot?.querySelector(".dg-battery-slot__input")?.getBoundingClientRect();
      const dateRect = firstSlot?.querySelector(".dg-battery-slot__date")?.getBoundingClientRect();
      const sameRowDeltaY = serialRect && dateRect ? Math.abs(serialRect.top - dateRect.top) : 999;

      // Select non-battery row -> input slots hide, tabs stay visible
      banner.setSelectedProduct(otherPid);
      const slotsWhenOtherSelected = banner.element.querySelectorAll(".dg-battery-slot").length;

      // Select second battery -> only 1 slot for pid2
      banner.setSelectedProduct(pid2);
      const slotsForPid2 = banner.element.querySelectorAll(".dg-battery-slot").length;
      const activeSlotPid = banner.element.querySelector(".dg-battery-slot")?.dataset.productId || "";

      banner.destroy();
      banner.element.remove();
      return {
        tabsCount,
        slotsWhenNoneSelected,
        slotsForPid1Qty1,
        titleQty1,
        slotsForPid1Qty2,
        titleQty2,
        sameRowDeltaY,
        slotsWhenOtherSelected,
        slotsForPid2,
        activeSlotPid,
        pid2,
      };
    }, batProductId);

    assert.equal(selectedModeCheck.tabsCount, 2, "Should display 2 battery model tabs");
    assert.equal(selectedModeCheck.slotsWhenNoneSelected, 0, "Should not dump slots when no battery is selected");
    assert.equal(selectedModeCheck.slotsForPid1Qty1, 1, "Should display 1 slot for selected battery with qty=1");
    assert.ok(selectedModeCheck.titleQty1.includes("0 из 2"), `Expected (0 из 2), got: ${selectedModeCheck.titleQty1}`);
    assert.equal(selectedModeCheck.slotsForPid1Qty2, 2, "Should immediately display 2 slots when qty changes to 2");
    assert.ok(selectedModeCheck.titleQty2.includes("0 из 3"), `Expected (0 из 3), got: ${selectedModeCheck.titleQty2}`);
    assert.ok(selectedModeCheck.sameRowDeltaY < 10, `Serial & date inputs should be on the same horizontal row, deltaY=${selectedModeCheck.sameRowDeltaY}`);
    assert.equal(selectedModeCheck.slotsWhenOtherSelected, 0, "Selecting a non-battery row should hide battery input slots");
    assert.equal(selectedModeCheck.slotsForPid2, 1, "Selecting second battery should show only its 1 slot");
    assert.equal(selectedModeCheck.activeSlotPid, selectedModeCheck.pid2, "Active slot must belong to selected battery");

    // 5. Verify mobile viewport (390x844) renders cleanly with no page errors
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    assert.equal(pageErrors.length, 0, `Unexpected JS page errors: ${pageErrors.join("; ")}`);

    // 6. Verify Senior Mechanic (no nomenclature permission) on mobile/tablet NEVER sees Batteries tab or form
    const mechanicPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
    mechanicPage.setDefaultTimeout(7000);
    await mechanicPage.route("**/*", async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.origin !== origin) return route.abort();
      if (!reqUrl.pathname.startsWith("/api/")) return route.continue();
      const fulfill = (obj, status = 200) => route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(obj),
      });
      if (reqUrl.pathname === "/api/auth/session") {
        return fulfill({
          enabled: true,
          user: { fio: "Старший Механик", isAdmin: false, permissions: ["repairs", "markup"] },
        });
      }
      if (reqUrl.pathname === "/api/repairs") return fulfill({ repairs: [] });
      if (reqUrl.pathname === "/api/suppliers/sessions") return fulfill({ sessions: [] });
      if (reqUrl.pathname === "/api/nomenclature/connection") return fulfill({ online: true, stockVersion: 44, stockReady: true });
      return fulfill({});
    });
    await mechanicPage.goto(origin, { waitUntil: "load" });
    await mechanicPage.waitForFunction(() => Boolean(window.aggregatorAuthState?.ready));
    const mechCheck = await mechanicPage.evaluate(async () => {
      const tabHidden = Boolean(document.getElementById("batteries-function-tab")?.hidden);
      const secHidden = Boolean(document.getElementById("batteries-function")?.hidden);
      const visibleTabTexts = [...document.querySelectorAll(".function-tab:not([hidden])")].map((b) => b.textContent.trim());
      const mod = await import("/batteries-ui.js?v=bat-2");
      mod.openBatteriesForProduct({});
      const secStillHidden = Boolean(document.getElementById("batteries-function")?.hidden);
      return { tabHidden, secHidden, visibleTabTexts, secStillHidden };
    });
    assert.equal(mechCheck.tabHidden, true, "Senior Mechanic must NOT see Batteries tab");
    assert.equal(mechCheck.secHidden, true, "Senior Mechanic must NOT see Batteries section");
    assert.equal(mechCheck.secStillHidden, true, "openBatteriesForProduct must NOT open Batteries for Senior Mechanic");
    assert.ok(!mechCheck.visibleTabTexts.includes("Аккумуляторы"), `Unexpected Batteries tab in: ${JSON.stringify(mechCheck.visibleTabTexts)}`);
    await mechanicPage.close();
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
