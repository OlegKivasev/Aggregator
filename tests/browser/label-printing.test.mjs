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

    // Empty basket must be hidden on open (UI Kit auto-hide empty rule)
    assert.equal(
      await page.locator("dialog.lp-picker-dialog .lp-basket").isVisible(),
      false,
      "Empty picker basket must be hidden until at least one product is added",
    );
    if (process.env.LABEL_PRINT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.LABEL_PRINT_SCREENSHOT_DIR, "picker-empty.png") });
    }

    // Double-click one product -> basket appears, click "Очистить" -> basket hides again
    await page.locator(`dialog.lp-picker-dialog .lp-picker__table tbody tr[data-product-id="${prodWithBc}"]`).dblclick();
    await page.locator("dialog.lp-picker-dialog .lp-basket").waitFor({ state: "visible" });
    await page.locator("dialog.lp-picker-dialog .lp-basket button", { hasText: "Очистить" }).click();
    await page.locator("dialog.lp-picker-dialog .lp-basket").waitFor({ state: "hidden" });

    // Double-click two products to add to top basket
    await page.locator(`dialog.lp-picker-dialog .lp-picker__table tbody tr[data-product-id="${prodWithBc}"]`).dblclick();
    await page.locator(`dialog.lp-picker-dialog .lp-picker__table tbody tr[data-product-id="${prodNoBc}"]`).dblclick();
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

    // Test "Печать" warning for item without barcode (1C extension АС_Печать)
    await page.click("#lp-print-btn");
    const warnDialog = page.locator("dialog.dg-confirm-dialog[open]");
    await warnDialog.waitFor({ state: "visible" });
    assert.match(await warnDialog.textContent(), /не указан штрихкод/i);
    await warnDialog.locator("button", { hasText: "Да" }).click();

    // Mockup summary dialog appears next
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
