import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("label printing form opens in desktop workspace, picks goods, scans barcode, configures columns, and warns on empty barcode before print", async () => {
  const dir = await mkdtemp(join(tmpdir(), "label-printing-browser-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const retailPriceId = randomUUID();
  const tplLabelId = randomUUID();
  const tplPriceTagId = randomUUID();
  const prodWithBc = randomUUID();
  const prodNoBc = randomUUID();
  const prodThird = randomUUID();

  let stockRequestsCount = 0;
  let lookupRequestsCount = 0;
  let templateRequestsCount = 0;
  let stopWorker = false;

  const browser = await chromium.launch({ headless: true });
  try {
    const loginRes = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      ...json({ fio: "Администратор", password: "test-admin-password" }),
    });
    assert.equal(loginRes.status, 200);
    const adminCookie = loginRes.headers.get("set-cookie").split(";", 1)[0];

    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST",
      ...json({}, { Cookie: adminCookie }),
    });
    const { token } = await keyRes.json();
    const nomWorkerHeader = { Authorization: `Bearer ${token}` };

    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=45`, { headers: nomWorkerHeader });

    const allStock = [
      {
        id: prodWithBc,
        name: "Эмаль для дисков чёрная (аэрозоль) | Kerry",
        article: "KR-960.3",
        barcodes: ["2000077811033"],
        quantity: 2,
        incoming: { original: 0, replacement: 0 },
        price: { amount: 420, currency: "RUB", unit: "шт" },
      },
      {
        id: prodNoBc,
        name: "Эмаль термостойкая серебристая 520мл",
        article: "KU-5001",
        barcodes: [],
        quantity: 5,
        incoming: { original: 3, replacement: 0 },
        price: { amount: 550, currency: "RUB", unit: "шт" },
      },
      {
        id: prodThird,
        name: "Электровентилятор отопителя 2108-2115 | LUZAR",
        article: "LFH 12031",
        barcodes: ["2000077815345"],
        quantity: 1,
        incoming: { original: 0, replacement: 2 },
        price: { amount: 1890, currency: "RUB", unit: "шт" },
      },
    ];

    const workerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=45`, { headers: nomWorkerHeader }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        if (job.kind === "barcode" || job.barcode) {
          lookupRequestsCount += 1;
          const match = allStock.find((p) => p.barcodes.includes(job.barcode));
          const resultBody = {
            requestId: job.id,
            leaseId: job.leaseId,
            status: match ? "found" : "not_found",
            products: match
              ? [{
                  id: match.id,
                  name: match.name,
                  characteristicId: null,
                  characteristicName: null,
                  prices: {
                    purchase: null,
                    retail: match.price ? { amount: match.price.amount, currency: match.price.currency } : null,
                    retailCashless: null,
                  },
                  statistics: {
                    stockWithOrders: match.quantity,
                    unit: match.price?.unit || "шт",
                    monthlySales: null,
                  },
                }]
              : [],
          };
          const bcRes = await fetch(`${origin}/api/integration/1c/nomenclature/results`, {
            method: "POST",
            ...json(resultBody, nomWorkerHeader),
          });
          if (!bcRes.ok) {
            console.error("MOCK WORKER barcode results failed:", bcRes.status, await bcRes.text());
          }
          continue;
        }

        if (job.options?.productEdit?.action === "assignLabelBarcodes") {
          const reqIds = Array.isArray(job.options.productEdit.productIds) ? job.options.productEdit.productIds : [];
          const items = reqIds.map((pid, i) => ({
            productId: pid,
            barcode: `20000990000${i + 1}8`,
          }));
          const assignBody = {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            productEdit: { action: "assignLabelBarcodes", items },
          };
          const assignRes = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
            method: "POST",
            ...json(assignBody, nomWorkerHeader),
          });
          if (!assignRes.ok) {
            console.error("MOCK WORKER assignLabelBarcodes failed:", assignRes.status, await assignRes.text());
          }
          continue;
        }

        if (job.options?.productEdit?.action === "labelPrintGoods") {
          const reqIds = Array.isArray(job.options.productEdit.productIds) ? job.options.productEdit.productIds : [];
          const items = reqIds
            .map((pid) => allStock.find((p) => p.id === pid))
            .filter(Boolean)
            .map((p) => ({
              productId: p.id,
              unit: p.price?.unit || "шт",
              barcode: p.barcodes[0] || "",
              price: p.price?.amount ?? null,
              templateId: tplLabelId,
              template: "Этикетка 58×40",
            }));
          const lpgBody = {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            productEdit: { action: "labelPrintGoods", items },
          };
          const lpgRes = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
            method: "POST",
            ...json(lpgBody, nomWorkerHeader),
          });
          if (!lpgRes.ok) {
            console.error("MOCK WORKER labelPrintGoods failed:", lpgRes.status, await lpgRes.text());
          }
          continue;
        }

        if (job.options?.productEdit?.action === "labelTemplates") {
          templateRequestsCount += 1;
          const tplBody = {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            productEdit: {
              action: "labelTemplates",
              items: [
                { id: tplLabelId, name: "Этикетка 58×40", templateType: "Этикетка" },
                { id: tplPriceTagId, name: "Ценник 58×40", templateType: "Ценник" },
              ],
            },
          };
          const tplRes = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
            method: "POST",
            ...json(tplBody, nomWorkerHeader),
          });
          if (!tplRes.ok) {
            console.error("MOCK WORKER labelTemplates failed:", tplRes.status, await tplRes.text());
          }
          continue;
        }

        stockRequestsCount += 1;
        const q = String(job.query || "").trim().toLowerCase();
        const includePrice = Boolean(job.options?.priceType);
        const filtered = (q
          ? allStock.filter((p) => `${p.name} ${p.article} ${p.barcodes.join(" ")}`.toLowerCase().includes(q))
          : allStock).map((p) => {
          if (includePrice) return p;
          const { price: _omit, ...rest } = p;
          return rest;
        });
        const body = {
          requestId: job.id,
          leaseId: job.leaseId,
          status: "completed",
          products: filtered,
          hasMore: false,
          totalCount: filtered.length,
          priceTypes: [{ id: retailPriceId, name: "Розничная цена" }],
        };
        const postRes = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
          method: "POST",
          ...json(body, nomWorkerHeader),
        });
        if (!postRes.ok) {
          console.error("MOCK WORKER stock-results failed:", postRes.status, await postRes.text());
        }
      }
    })();

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const jsErrors = [];
    page.on("pageerror", (err) => jsErrors.push(err.message));

    await page.addInitScript(() => {
      window.localStorage.setItem("autoservice.desktopWorkspaceEnabled", "1");
    });

    await page.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "test-admin-password" },
    });
    await page.route("**/*", (route) => (route.request().url().startsWith(origin) ? route.continue() : route.abort()));
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.aggregatorAuthState?.ready), null, { timeout: 8_000 });
    await page.waitForSelector("#dw-sections-nav .dw-section-btn", { timeout: 8_000 });

    const stockBeforeOpen = stockRequestsCount;

    // Open "Склад" flyout and click "Печать этикеток и ценников"
    await page.locator("#dw-sections-nav .dw-section-btn", { hasText: "Склад" }).click();
    await page.waitForSelector("#dw-section-flyout:not([hidden])");
    await page.locator("#dw-section-flyout button", { hasText: "Печать этикеток и ценников" }).click();
    await page.waitForSelector("#label-printing-function:not([hidden]) .lp-table");

    // 0 network calls to 1C nomenclature when opening the empty form
    await page.waitForTimeout(200);
    assert.equal(stockRequestsCount, stockBeforeOpen, "Opening empty label printing form must not hit 1C");

    // No duplicate top title bar inside the form (UI Kit: title is in workspace topbar)
    assert.equal(await page.locator("#label-printing-function .lp-topbar").count(), 0, "Form must not render duplicate topbar title");

    // UI Kit empty-table rule: empty notice MUST NOT be a <tr> inside <tbody>; must be centered .dg-table-empty outside <table>
    const emptyStateCheck = await page.evaluate(() => {
      const tbodyRows = document.querySelectorAll("#label-printing-function .lp-table tbody tr").length;
      const scrollEl = document.querySelector("#label-printing-function .dg-scroll");
      const emptyEl = scrollEl?.querySelector(":scope > .dg-table-empty");
      const st = emptyEl ? getComputedStyle(emptyEl) : null;
      return {
        tbodyRows,
        hasEmptyEl: Boolean(emptyEl && !emptyEl.hidden),
        outsideTable: Boolean(emptyEl && !emptyEl.closest("table")),
        pointerEvents: st?.pointerEvents || "",
        userSelect: st?.userSelect || "",
        text: emptyEl?.textContent?.trim() || "",
      };
    });
    assert.equal(emptyStateCheck.tbodyRows, 0, "Empty table must NOT render a <tr> row inside <tbody>");
    assert.equal(emptyStateCheck.hasEmptyEl, true, "Empty state .dg-table-empty must be visible");
    assert.equal(emptyStateCheck.outsideTable, true, "Empty state must live outside <table>");
    assert.equal(emptyStateCheck.pointerEvents, "none", "Empty state must have pointer-events: none");
    assert.equal(emptyStateCheck.userSelect, "none", "Empty state must have user-select: none");
    assert.match(emptyStateCheck.text, /Список товаров для печати пуст/);
    if (process.env.LABEL_PRINT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.LABEL_PRINT_SCREENSHOT_DIR, "label-printing-empty.png") });
    }

    // Verify default visible columns and zero header truncation
    const headerCheck = await page.evaluate(() => {
      const ths = [...document.querySelectorAll("#label-printing-function .lp-table thead th")];
      return ths.map((th) => {
        const labelEl = th.querySelector(".dg-th-sort-btn") || th;
        const clipped = labelEl === th
          ? th.scrollWidth > th.clientWidth + 1
          : labelEl.scrollWidth > labelEl.clientWidth + 1 || th.clientWidth < labelEl.scrollWidth + 8;
        return {
          key: th.dataset.dgCol,
          text: labelEl.textContent.trim(),
          clipped,
        };
      });
    });
    assert.deepEqual(
      headerCheck.map((h) => h.key),
      ["selected", "name", "article", "unit", "barcode", "price", "template", "quantity"],
    );
    assert.deepEqual(headerCheck.filter((h) => h.clipped), [], "No table header should be clipped");

    // Open "Подобрать товары..." modal (screenshot 3 layout)
    await page.click("#lp-pick-goods-btn");
    await page.waitForSelector("dialog.lp-picker-dialog[open]");
    try {
      await page.waitForSelector("dialog.lp-picker-dialog[open] .lp-picker__table tbody tr[data-product-id]", { timeout: 5_000 });
    } catch (err) {
      const diag = await page.evaluate(() => ({
        status: document.querySelector("dialog.lp-picker-dialog .lp-picker__status")?.textContent,
        tbodyHtml: document.querySelector("dialog.lp-picker-dialog .lp-picker__table tbody")?.innerHTML,
      }));
      console.error("PICKER DIAG:", diag, "stockRequestsCount=", stockRequestsCount, "jsErrors=", jsErrors);
      throw err;
    }

    // Wait for prices to be loaded after default retail priceType auto-selection
    await page.waitForFunction(
      () => {
        const priceCell = document.querySelector("dialog.lp-picker-dialog .lp-picker__table tbody tr[data-product-id] td[data-picker-price-td]");
        return Boolean(priceCell && /\d/.test(priceCell.textContent || ""));
      },
      null,
      { timeout: 5_000 },
    );

    // Picker tables must use unified UI Kit .dg-table with column resizers, pointer cursor, hover highlight, and zero header clipping
    const pickerUiKitCheck = await page.evaluate(() => {
      const ths = [...document.querySelectorAll("dialog.lp-picker-dialog .lp-picker__table thead th")];
      const clippedHeaders = ths
        .map((th) => {
          const splitTitle = th.querySelector(".nomenclature-stock-header > span:first-child");
          let clipped = false;
          let text = "";
          if (splitTitle) {
            text = splitTitle.textContent?.trim() || "";
            clipped = splitTitle.scrollWidth > splitTitle.clientWidth + 1;
          } else {
            text = th.textContent?.trim() || "";
            const range = document.createRange();
            const textNodes = [...th.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
            if (textNodes.length) {
              range.selectNodeContents(textNodes[0]);
              const textW = range.getBoundingClientRect().width;
              const style = getComputedStyle(th);
              const availW = th.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
              clipped = textW > availW + 1;
            }
          }
          return { text, clipped };
        })
        .filter((h) => h.clipped);
      const firstRow = document.querySelector("dialog.lp-picker-dialog .lp-picker__table tbody tr[data-product-id]");
      const firstTd = firstRow?.querySelector("td");
      return {
        listIsDgTable: Boolean(document.querySelector("dialog.lp-picker-dialog table.dg-table.lp-picker__table")),
        basketIsDgTable: Boolean(document.querySelector("dialog.lp-picker-dialog table.dg-table.lp-basket__table")),
        resizerCount: document.querySelectorAll("dialog.lp-picker-dialog .lp-picker__table thead th .dg-col-resizer").length,
        preselectedListRows: document.querySelectorAll("dialog.lp-picker-dialog .lp-picker__table tbody tr.is-selected").length,
        rowHasDgRow: Boolean(firstRow?.classList.contains("dg-row")),
        rowCursor: firstRow ? getComputedStyle(firstRow).cursor : "",
        cellCursor: firstTd ? getComputedStyle(firstTd).cursor : "",
        clippedHeaders,
      };
    });
    assert.equal(pickerUiKitCheck.listIsDgTable, true, "Picker list must use unified UI Kit .dg-table");
    assert.equal(pickerUiKitCheck.basketIsDgTable, true, "Picker basket must use unified UI Kit .dg-table");
    assert.ok(pickerUiKitCheck.resizerCount >= 5, "Picker table columns must have UI Kit resizers");
    assert.equal(pickerUiKitCheck.preselectedListRows, 0, "Picker list must not pre-select rows before user click");
    assert.equal(pickerUiKitCheck.rowHasDgRow, true, "Picker rows must use .dg-row for unified hover/cursor");
    assert.equal(pickerUiKitCheck.rowCursor, "pointer", "Picker row cursor must be pointer");
    assert.equal(pickerUiKitCheck.cellCursor, "pointer", "Picker cell cursor must inherit pointer (not text edit)");
    assert.deepEqual(pickerUiKitCheck.clippedHeaders, [], "No picker table header (including Поступление) should be clipped");

    // Hovering a picker row must show 1C warm hover highlight and left indicator bar
    const firstPickerRow = page.locator("dialog.lp-picker-dialog .lp-picker__table tbody tr[data-product-id]").first();
    await firstPickerRow.hover();
    const hoverVisual = await firstPickerRow.evaluate((tr) => {
      const td = tr.querySelector("td");
      return {
        bg: td ? getComputedStyle(td).backgroundColor : "",
        shadow: td ? getComputedStyle(td).boxShadow : "",
      };
    });
    assert.equal(hoverVisual.bg, "rgb(238, 244, 251)", "Hovering an unselected picker row must apply distinct --dg-row-hover highlight");
    assert.match(hoverVisual.shadow, /3px 0px 0px/, "Hovering a picker row must show left 3px indicator bar");

    // Empty basket must be hidden on open (UI Kit auto-hide empty rule)
    assert.equal(
      await page.locator("dialog.lp-picker-dialog .lp-basket").isVisible(),
      false,
      "Empty picker basket must be hidden until at least one product is added",
    );
    if (process.env.LABEL_PRINT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.LABEL_PRINT_SCREENSHOT_DIR, "picker-empty.png") });
    }

    // Shift+Click and Ctrl+Click multi-selection in picker + batch add via toolbar button
    const row1 = page.locator(`dialog.lp-picker-dialog .lp-picker__table tbody tr[data-product-id="${prodWithBc}"]`);
    const row2 = page.locator(`dialog.lp-picker-dialog .lp-picker__table tbody tr[data-product-id="${prodNoBc}"]`);
    const row3 = page.locator(`dialog.lp-picker-dialog .lp-picker__table tbody tr[data-product-id="${prodThird}"]`);
    await row1.click();
    await row3.click({ modifiers: ["Shift"] });
    assert.equal(
      await page.locator("dialog.lp-picker-dialog .lp-picker__table tbody tr.is-selected").count(),
      3,
      "Shift+Click must select range of 3 rows in picker",
    );
    const addSelBtn = page.locator("#lp-picker-add-selected-btn");
    await addSelBtn.waitFor({ state: "visible" });
    assert.match(await addSelBtn.textContent(), /Добавить выбранные \(3\)/);

    // Ctrl+Click toggles middle row off (leaving 2 selected), hover row 2 to visually verify hover + selection contrast
    await row2.click({ modifiers: ["Control"] });
    assert.equal(
      await page.locator("dialog.lp-picker-dialog .lp-picker__table tbody tr.is-selected").count(),
      2,
      "Ctrl+Click must toggle individual row selection in picker",
    );
    assert.match(await addSelBtn.textContent(), /Добавить выбранные \(2\)/);
    if (process.env.LABEL_PRINT_SCREENSHOT_DIR) {
      await row2.hover();
      await page.screenshot({ path: join(process.env.LABEL_PRINT_SCREENSHOT_DIR, "picker-multiselect.png") });
    }

    // Batch-add selected 2 rows via toolbar button, then clear basket to verify hide-on-empty still works
    await addSelBtn.click();
    await page.locator("dialog.lp-picker-dialog .lp-basket").waitFor({ state: "visible" });
    assert.equal(
      await page.locator("dialog.lp-picker-dialog .lp-basket__table tbody tr[data-basket-key]").count(),
      2,
      "Clicking 'Добавить выбранные (2)' must add both selected rows into the basket",
    );
    await page.locator("dialog.lp-picker-dialog .lp-basket button", { hasText: "Очистить" }).click();
    await page.locator("dialog.lp-picker-dialog .lp-basket").waitFor({ state: "hidden" });

    // Double-click two products to add to top basket
    await row1.dblclick();
    await row2.dblclick();
    await page.locator("dialog.lp-picker-dialog .lp-basket").waitFor({ state: "visible" });

    const basketCount = await page.locator("dialog.lp-picker-dialog .lp-basket__table tbody tr[data-basket-key]").count();
    assert.equal(basketCount, 2);

    // Optional screenshot of picker modal for visual verification
    if (process.env.LABEL_PRINT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.LABEL_PRINT_SCREENSHOT_DIR, "picker-modal.png") });
    }

    // Transfer to main table
    await page.locator("dialog.lp-picker-dialog button", { hasText: "Перенести в документ" }).click();
    await page.locator("dialog.lp-picker-dialog").waitFor({ state: "hidden" });

    const rowCountAfterPick = await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").count();
    assert.equal(rowCountAfterPick, 2);
    const selectedAfterPick = await page.locator("#label-printing-function .lp-table tbody tr.is-selected").count();
    assert.equal(selectedAfterPick, 0, "Transferred rows must NOT be pre-selected by default");

    // Lookup existing barcode via barcode dialog -> increments quantity on prodWithBc from 1 to 2
    await page.click("#lp-barcode-btn");
    await page.waitForSelector("dialog.lp-barcode-dialog[open]");
    await page.fill("dialog.lp-barcode-dialog input.dg-input", "2000077811033");
    await page.click("dialog.lp-barcode-dialog button[type='submit']");
    await page.locator("dialog.lp-barcode-dialog").waitFor({ state: "hidden" });
    assert.ok(lookupRequestsCount >= 1);

    const qtyAfterScan = await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").first().locator('td[data-col-key="quantity"]').textContent();
    assert.equal(qtyAfterScan.trim(), "2");

    // Move row down and up
    await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").first().click();
    await page.click("#lp-move-down-btn");
    const firstNameAfterDown = await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").first().locator('td[data-col-key="name"]').textContent();
    assert.match(firstNameAfterDown, /термостойкая/i);
    await page.click("#lp-move-up-btn");

    // Uncheck all & Check all
    await page.click("#lp-uncheck-all-btn");
    const checkedAfterUncheck = await page.locator("#label-printing-function .lp-check-input:checked").count();
    assert.equal(checkedAfterUncheck, 0);
    await page.click("#lp-check-all-btn");
    const checkedAfterCheck = await page.locator("#label-printing-function .lp-check-input:checked").count();
    assert.equal(checkedAfterCheck, 2);

    // Double-click Template cell -> opens 1C UI Kit floating dropdown from /api/nomenclature/label-templates
    const tplCell = page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").first().locator('td[data-col-key="template"]');
    await tplCell.dblclick();
    const tplMenu = page.locator(".lp-template-menu");
    await tplMenu.waitFor({ state: "visible" });
    await tplMenu.locator('button[role="option"]', { hasText: "Этикетка 58×40" }).waitFor({ state: "visible" });
    assert.equal(templateRequestsCount, 1, "Must fetch label templates from 1C once");
    if (process.env.LABEL_PRINT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.LABEL_PRINT_SCREENSHOT_DIR, "template-dropdown.png") });
    }
    await tplMenu.locator('button[role="option"]', { hasText: "Этикетка 58×40" }).click();
    await tplMenu.waitFor({ state: "hidden" });
    assert.equal((await tplCell.textContent()).trim(), "Этикетка 58×40");

    // Re-opening template dropdown on second row uses client cache (0 extra 1C requests)
    const secondTplCell = page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").nth(1).locator('td[data-col-key="template"]');
    await secondTplCell.dblclick();
    await page.locator(".lp-template-menu").waitFor({ state: "visible" });
    assert.equal(templateRequestsCount, 1, "Second template open must use cached 1C templates");
    await page.locator(".lp-template-menu").locator('button[role="option"]', { hasText: "Ценник 58×40" }).click();
    await page.locator(".lp-template-menu").waitFor({ state: "hidden" });
    assert.equal((await secondTplCell.textContent()).trim(), "Ценник 58×40");

    // Set second row (no barcode) quantity to 50 to test BOTH missing-barcode green assign button and >5 quantity safeguard
    const secondQtyCell = page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").nth(1).locator('td[data-col-key="quantity"]');
    await secondQtyCell.dblclick();
    const secondQtyInput = secondQtyCell.locator("input.lp-cell-input");
    await secondQtyInput.fill("50");
    await secondQtyInput.press("Enter");
    assert.equal((await secondQtyCell.textContent()).trim(), "50");

    // Test "Печать" -> 1) Missing barcode dialog with compact green "Установить штрихкод" button
    await page.click("#lp-print-btn");
    const missingBcDialog = page.locator('dialog.lp-print-check-dialog[open][aria-label*="нет штрихкода"]');
    await missingBcDialog.waitFor({ state: "visible" });
    const greenAssignBtn = missingBcDialog.locator("button.dg-btn--green", { hasText: "Установить штрихкод" });
    await greenAssignBtn.waitFor({ state: "visible" });
    await missingBcDialog.locator("button", { hasText: "Отменить печать" }).waitFor({ state: "visible" });
    if (process.env.LABEL_PRINT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.LABEL_PRINT_SCREENSHOT_DIR, "missing-barcode-dialog.png") });
    }
    await greenAssignBtn.click();
    await missingBcDialog.waitFor({ state: "hidden" });

    // Barcode was generated in 1C and written into the second row
    const assignedBc = (await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").nth(1).locator('td[data-col-key="barcode"]').textContent()).trim();
    assert.equal(assignedBc, "2000099000018");

    // 2) High quantity (> 5) safeguard dialog opens immediately with list of rows > 5
    const highQtyDialog = page.locator('dialog.lp-print-check-dialog[open][aria-label*="большого количества"]');
    await highQtyDialog.waitFor({ state: "visible" });
    assert.match(await highQtyDialog.textContent(), /50\s*шт/i);
    if (process.env.LABEL_PRINT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.LABEL_PRINT_SCREENSHOT_DIR, "high-qty-dialog.png") });
    }
    // Use quick "→ 1" button to reduce 50 labels down to 1, then confirm print
    await highQtyDialog.locator("button.lp-check-list__set1").first().click();
    await highQtyDialog.locator("button", { hasText: "Да, печатать" }).click();
    await highQtyDialog.waitFor({ state: "hidden" });
    assert.equal((await secondQtyCell.textContent()).trim(), "1");

    // 3) Mockup summary dialog appears next
    const mockupDialog = page.locator("dialog.dg-confirm-dialog[open]");
    await mockupDialog.waitFor({ state: "visible" });
    assert.match(await mockupDialog.textContent(), /Готово к печати/i);
    await mockupDialog.locator("button", { hasText: "Понятно" }).click();

    // Test "Ещё ▾" -> "Изменить форму" (enable hidden column "Партия" & resize)
    await page.click("#lp-more-menu-btn");
    await page.locator(".dg-more-menu__list button", { hasText: "Изменить форму" }).click();
    const colDialog = page.locator("dialog.dg-col-order-dialog[open]");
    await colDialog.waitFor({ state: "visible" });

    // Enable "Партия" checkbox and customize its width to 164px
    const partyRow = colDialog.locator('.dg-col-order-item[data-col-id="party"]');
    await partyRow.locator('input[type="checkbox"]').check();
    await partyRow.click();
    const widthInput = colDialog.locator('.dg-form-settings-width-row input[type="number"]');
    await widthInput.fill("164");
    await widthInput.dispatchEvent("input");
    await colDialog.locator("button", { hasText: /Сохранить для себя|Применить/i }).first().click();
    await colDialog.waitFor({ state: "hidden" });

    const colsAfterConfig = await page.evaluate(() =>
      [...document.querySelectorAll("#label-printing-function .lp-table thead th")].map((th) => ({
        key: th.dataset.dgCol,
        width: Math.round(th.getBoundingClientRect().width),
      })),
    );
    const partyCol = colsAfterConfig.find((c) => c.key === "party");
    assert.ok(partyCol, "Column 'Партия' should become visible after Изменить форму");
    assert.ok(partyCol.width >= 150 && partyCol.width <= 180, `Expected custom width ~164px for Партия, got ${partyCol.width}`);

    if (process.env.LABEL_PRINT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.LABEL_PRINT_SCREENSHOT_DIR, "label-printing-main.png") });
    }

    // Verify receipt form printer PNG dropdown -> "Печать этикеток" -> mixed shop/order choice -> transfer to label printing
    const receiptId = randomUUID();
    const buyerOrderId = randomUUID();
    const partyId = randomUUID();
    const contractId = randomUUID();
    const orgId = randomUUID();
    const whId = randomUUID();

    await page.route("**/api/purchasing/documents", async (route) => {
      const reqBody = route.request().postDataJSON();
      if (reqBody?.operation === "list") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            view: "documents",
            operation: "list",
            items: [{
              id: receiptId,
              number: "НФНФ-000912",
              incomingNumber: "УПД-771",
              date: "2026-12-31T10:15:00",
              party: "ООО АвтоСнаб",
              warehouse: "Основной склад",
              organization: "ИП Кивасёв",
              sum: 2500,
              posted: true,
              deletionMark: false,
            }],
            hasMore: false,
          }),
        });
        return;
      }
      if (reqBody?.operation === "get" && reqBody?.documentId === receiptId) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            view: "documents",
            operation: "get",
            documentId: receiptId,
            document: {
              number: "НФНФ-000912",
              date: "2026-12-31T10:15:00",
              posted: true,
              editable: true,
              partyId,
              party: "ООО АвтоСнаб",
              contractId,
              contract: "Основной договор",
              organizationId: orgId,
              organization: "ИП Кивасёв",
              warehouseId: whId,
              warehouse: "Основной склад",
              supplierOrderId: "",
              supplierOrder: "",
              incomingNumber: "УПД-771",
              incomingDate: "2026-12-31",
              upd: true,
              vat: false,
              vatIncluded: true,
              comment: "",
              total: 2500,
              rows: [
                {
                  line: 1,
                  productId: prodWithBc,
                  name: "Эмаль для дисков чёрная (аэрозоль) | Kerry",
                  article: "KR-960.3",
                  service: false,
                  quantity: 3,
                  price: 290,
                  discount: 0,
                  sum: 870,
                  total: 870,
                  tax: 0,
                  rate: 0,
                  buyer: "",
                },
                {
                  line: 2,
                  productId: prodThird,
                  name: "Электровентилятор отопителя 2108-2115 | LUZAR",
                  article: "LFH 12031",
                  service: false,
                  quantity: 1,
                  price: 1630,
                  discount: 0,
                  sum: 1630,
                  total: 1630,
                  tax: 0,
                  rate: 0,
                  buyer: "Иванов И.И.",
                  buyerOrderId,
                },
              ],
            },
          }),
        });
        return;
      }
      await route.continue();
    });

    // Open Приходные накладные and open the receipt document
    await page.locator("#dw-sections-nav .dw-section-btn", { hasText: "Закупки" }).click();
    await page.waitForSelector("#dw-section-flyout:not([hidden])");
    await page.locator("#dw-section-flyout button", { hasText: "Приходные накладные" }).click();
    await page.waitForSelector("#receipts-function:not([hidden]) tbody tr");
    await page.locator("#receipts-function tbody tr").first().dblclick();
    await page.waitForSelector(".dg-doc-form .dg-print-btn");

    // Verify black printer PNG loaded cleanly
    const printerImgOk = await page.evaluate(() => {
      const img = document.querySelector(".dg-doc-form .dg-print-btn img.dg-print-btn__img");
      return Boolean(img && img.complete && img.naturalWidth > 0 && img.getAttribute("src") === "/printer.png");
    });
    assert.equal(printerImgOk, true, "Printer button must render loaded black /printer.png");

    // Click printer dropdown -> screenshot -> click "Печать этикеток"
    await page.locator(".dg-doc-form .dg-print-btn").click();
    const printMenuItem = page.locator('.dg-doc-form .dg-dropdown__menu button[role="menuitem"]', { hasText: "Печать этикеток" });
    await printMenuItem.waitFor({ state: "visible" });
    if (process.env.LABEL_PRINT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.LABEL_PRINT_SCREENSHOT_DIR, "receipt-print-menu.png") });
    }
    await printMenuItem.click();

    // Mixed shop/order dialog (1C АС_ПечатьЭтикетокКлиент) appears -> choose "Только для товаров в магазине (1)"
    const modeDialog = page.locator("dialog.dg-price-mode-dialog[open]");
    await modeDialog.waitFor({ state: "visible" });
    await modeDialog.locator("button", { hasText: "Только для товаров в магазине (1)" }).click();

    // Label printing form opens automatically with the shop item enriched from 1C (qty 3, retail price 420, barcode, template)
    await page.waitForSelector("#label-printing-function:not([hidden]) .lp-table tbody tr[data-row-uid]");
    const transferred = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("#label-printing-function .lp-table tbody tr[data-row-uid]")];
      return rows.map((tr) => ({
        name: tr.querySelector('td[data-col-key="name"]')?.textContent?.trim(),
        barcode: tr.querySelector('td[data-col-key="barcode"]')?.textContent?.trim(),
        price: tr.querySelector('td[data-col-key="price"]')?.textContent?.trim(),
        template: tr.querySelector('td[data-col-key="template"]')?.textContent?.trim(),
        qty: tr.querySelector('td[data-col-key="quantity"]')?.textContent?.trim(),
      }));
    });
    assert.equal(transferred.length, 1);
    assert.match(transferred[0].name, /Kerry/i);
    assert.equal(transferred[0].barcode, "2000077811033");
    assert.match(transferred[0].price, /420,00/);
    assert.equal(transferred[0].template, "Этикетка 58×40");
    assert.equal(transferred[0].qty, "3");

    // 1. Clicking "Ещё ▾ -> Обновить" must NOT clear added goods (refreshes data in place)
    await page.click("#lp-more-menu-btn");
    await page.locator(".dg-more-menu__list button", { hasText: "Обновить" }).click();
    await page.waitForSelector("#label-printing-function .lp-banner:not([hidden])");
    assert.equal(
      await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").count(),
      1,
      "Clicking 'Обновить' must preserve added goods",
    );

    // 2. Reloading the browser page (F5) must preserve added goods via createPersistedFormDraft
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.aggregatorAuthState?.ready), null, { timeout: 8_000 });
    await page.waitForSelector("#label-printing-function:not([hidden]) .lp-table tbody tr[data-row-uid]", { timeout: 8_000 });
    const afterReload = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("#label-printing-function .lp-table tbody tr[data-row-uid]")];
      return rows.map((tr) => ({
        name: tr.querySelector('td[data-col-key="name"]')?.textContent?.trim(),
        barcode: tr.querySelector('td[data-col-key="barcode"]')?.textContent?.trim(),
        price: tr.querySelector('td[data-col-key="price"]')?.textContent?.trim(),
        template: tr.querySelector('td[data-col-key="template"]')?.textContent?.trim(),
        qty: tr.querySelector('td[data-col-key="quantity"]')?.textContent?.trim(),
      }));
    });
    assert.equal(afterReload.length, 1, "Added goods must survive browser F5 reload");
    assert.match(afterReload[0].name, /Kerry/i);
    assert.equal(afterReload[0].barcode, "2000077811033");
    assert.equal(afterReload[0].template, "Этикетка 58×40");
    assert.equal(afterReload[0].qty, "3");

    // 3. Right-click (ПКМ) -> "Дублировать строку", then ПКМ -> "Удалить строку (Del)" must actually work
    const firstRow = page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").first();
    await firstRow.click({ button: "right" });
    const ctxMenu = page.locator(".dg-ctx-menu:not([hidden])");
    await ctxMenu.waitFor({ state: "visible" });
    await ctxMenu.locator('button[role="menuitem"]', { hasText: "Дублировать строку" }).click();
    assert.equal(
      await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").count(),
      2,
      "Context menu 'Дублировать строку' must duplicate the row",
    );

    await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").first().click({ button: "right" });
    await ctxMenu.waitFor({ state: "visible" });
    await ctxMenu.locator('button[role="menuitem"]', { hasText: "Удалить строку" }).click();
    assert.equal(
      await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").count(),
      1,
      "Context menu 'Удалить строку' must delete the row",
    );

    // Clicking outside an open context menu must close it automatically
    await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").first().click({ button: "right" });
    await ctxMenu.waitFor({ state: "visible" });
    await page.locator("#label-printing-function .lp-footer").click();
    await ctxMenu.waitFor({ state: "hidden" });

    // 4. Closing the tab via open tabs panel "×" must clear items and localStorage draft so next open is empty
    await page.locator('.dw-open-tab[data-dw-tab-key="label-printing"] .dw-open-tab__close').click();
    await page.locator("#label-printing-function").waitFor({ state: "hidden" });
    const draftAfterTabClose = await page.evaluate(() => {
      const keys = Object.keys(localStorage).filter((k) => k.includes("label-printing.v1"));
      return keys.map((k) => ({ k, v: localStorage.getItem(k) }));
    });
    assert.equal(draftAfterTabClose.length, 0, "Closing the tab must remove persisted draft from localStorage");

    // Reopen from Склад -> Печать этикеток и ценников -> must be empty
    await page.locator("#dw-sections-nav .dw-section-btn", { hasText: "Склад" }).click();
    await page.waitForSelector("#dw-section-flyout:not([hidden])");
    await page.locator("#dw-section-flyout button", { hasText: "Печать этикеток и ценников" }).click();
    await page.waitForSelector("#label-printing-function:not([hidden])");
    assert.equal(
      await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").count(),
      0,
      "Reopening form after tab close must start with 0 items",
    );

    // 5. Add a product by barcode, then close via inner form "×" (#lp-close-btn) + confirm -> reopen -> must be empty
    await page.click("#lp-barcode-btn");
    const bcDialog = page.locator("dialog.lp-barcode-dialog[open]");
    await bcDialog.waitFor({ state: "visible" });
    await bcDialog.locator("input").fill("2000077811033");
    await bcDialog.locator('button[type="submit"]').click();
    await page.waitForSelector("#label-printing-function .lp-table tbody tr[data-row-uid]");
    assert.equal(await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").count(), 1);

    await page.click("#lp-close-btn");
    const closeConfirm = page.locator("dialog.dg-confirm-dialog[open]");
    await closeConfirm.waitFor({ state: "visible" });
    await closeConfirm.locator("button", { hasText: "Закрыть" }).click();
    await page.locator("#label-printing-function").waitFor({ state: "hidden" });

    await page.locator("#dw-sections-nav .dw-section-btn", { hasText: "Склад" }).click();
    await page.waitForSelector("#dw-section-flyout:not([hidden])");
    await page.locator("#dw-section-flyout button", { hasText: "Печать этикеток и ценников" }).click();
    await page.waitForSelector("#label-printing-function:not([hidden])");
    assert.equal(
      await page.locator("#label-printing-function .lp-table tbody tr[data-row-uid]").count(),
      0,
      "Reopening form after inner form close must start with 0 items",
    );

    assert.deepEqual(jsErrors, [], `Unexpected JS errors: ${jsErrors.join("; ")}`);

    stopWorker = true;
    await workerLoop;
    await context.close();
  } finally {
    stopWorker = true;
    await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
