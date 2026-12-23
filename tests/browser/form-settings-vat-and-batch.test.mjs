import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integrationSecret = "form-settings-vat-batch-e2e-secret-32b";

test("form settings (conditional temp preview & hiding), 1C VAT columns/per-row picker, and batch VAT/price-type actions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-form-vat-batch-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const screenshotDir = process.env.E2E_SCREENSHOT_DIR || "";
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

  let browser;
  let stopWorker = false;
  let workerLoop;

  const recordedResolvePrices = [];
  const recordedHeaderOptions = [];
  const recordedApplyPayloads = [];

  try {
    await new Promise((res, rej) => {
      server.once("error", rej);
      server.listen(0, "127.0.0.1", res);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const secretHeaders = { Authorization: `Bearer ${integrationSecret}`, "Content-Type": "application/json" };

    assert.equal((await fetch(`${origin}/api/integration/1c/repairs/statuses`, {
      method: "PUT",
      headers: secretHeaders,
      body: JSON.stringify({ statuses: ["В работе", "Готов к проверке", "Завершен"] }),
    })).status, 200);

    const docId = randomUUID();
    const prod1Id = randomUUID();
    const prod2Id = randomUUID();
    const work1Id = randomUUID();
    const perf1Id = randomUUID();
    const perf2Id = randomUUID();

    const vat22Id = randomUUID();
    const vat22CalcId = randomUUID();
    const vat10Id = randomUUID();
    const vat5Id = randomUUID();
    const vat0Id = randomUUID();
    const vatExemptId = randomUUID();

    const priceTypePurchaseId = randomUUID();
    const priceTypeRetailId = randomUUID();
    const priceTypeWholesaleId = randomUUID();

    const vatRatesCatalog = [
      { id: vat22Id, name: "22%", rate: 22, calc: false, exempt: false },
      { id: vat22CalcId, name: "22% / 122%", rate: 22, calc: true, exempt: false },
      { id: vat10Id, name: "10%", rate: 10, calc: false, exempt: false },
      { id: vat5Id, name: "5%", rate: 5, calc: false, exempt: false },
      { id: vat0Id, name: "0%", rate: 0, calc: false, exempt: false },
      { id: vatExemptId, name: "Без НДС", rate: 0, calc: false, exempt: true },
    ];

    const priceTypesCatalog = [
      { id: priceTypePurchaseId, name: "Закупочная цена" },
      { id: priceTypeRetailId, name: "Розничная цена" },
      { id: priceTypeWholesaleId, name: "Оптовая цена" },
    ];

    const cardState = {
      documentId: docId,
      number: "НФНФ-001055",
      date: "2026-12-23T10:15:00",
      counterpartyName: "ООО БРИЗ",
      vehicleName: "",
      status: "В работе",
      responsibleFio: "Мусин Максим Владимирович",
      goodsReadiness: { totalPositions: 2, availablePositions: 2 },
      paymentStatus: "payment_required",
      amountDue: 12510,
      total: 12510,
    };
    assert.equal((await fetch(`${origin}/api/integration/1c/repairs`, {
      method: "POST",
      headers: secretHeaders,
      body: JSON.stringify(cardState),
    })).status, 200);

    const adminLoginRes = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminCookie = adminLoginRes.headers.get("set-cookie").split(";")[0];

    // Give admin a 1C user so apply/post works
    const { users } = await (await fetch(`${origin}/api/users`, { headers: { Cookie: adminCookie } })).json();
    const adminUser = users.find((u) => u.fio === "Администратор");
    assert.ok(adminUser);
    assert.equal((await fetch(`${origin}/api/users`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        id: adminUser.id,
        fio: adminUser.fio,
        permissions: adminUser.permissions,
        oneCUser: { id: randomUUID(), name: "Администратор 1С" },
      }),
    })).status, 200);

    const { token } = await (await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: "{}",
    })).json();
    const workerHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const detailsSnapshot = () => ({
      customer: "ООО БРИЗ",
      contract: "Основной договор",
      mileage: 45100,
      vin: "XTA219000L0123456",
      keySlot: 2,
      cashPayment: false,
      isLegalEntity: true,
      vat: false,
      vatIncluded: false,
      vatRate: 22,
      vatRates: vatRatesCatalog,
      total: 12510,
      cashTotal: 12510,
      cardTotal: 12510,
      paidAmount: 0,
      discountAmount: 0,
      discountPercent: 0,
      header: {
        organization: "БРИЗ ООО",
        warehouse: "Основной склад (ИПКИВАСЁВ)",
        kind: "Основной",
        posted: true,
        certificateCount: 0,
        certificateAmount: 0,
      },
      goods: [
        {
          rowId: randomUUID(),
          lineNumber: 1,
          productId: prod1Id,
          name: "Аккумулятор 75 прям. полярность (СТАНДАРТ) | Тюмень",
          article: "TYUMEN-75",
          quantity: 1,
          price: 10900,
          sum: 10900,
          tax: 0,
          rate: 22,
          vatRateId: vat22Id,
          vatRateName: "22%",
          vatCalc: false,
          total: 10900,
          discountPercent: 0,
          discountAmount: 0,
          stock: 1,
          stockDetails: { original: 1, replacements: [] },
          original: 0,
          replacement: 0,
          returnDays: null,
          seller: "Иванов Сергей",
          performerId: perf1Id,
          performer: "Мусин Максим Владимирович",
          addedAt: "2026-12-23T10:18:00",
          noWriteOff: false,
          noAccounting: false,
        },
        {
          rowId: randomUUID(),
          lineNumber: 2,
          productId: prod2Id,
          name: "Клемма АКБ латунная",
          article: "KL-01",
          quantity: 2,
          price: 500,
          sum: 1000,
          tax: 0,
          rate: 22,
          vatRateId: vat22Id,
          vatRateName: "22%",
          vatCalc: false,
          total: 1000,
          discountPercent: 0,
          discountAmount: 0,
          stock: 10,
          original: 0,
          replacement: 0,
          returnDays: null,
          seller: "Иванов Сергей",
          performerId: perf1Id,
          performer: "Мусин Максим Владимирович",
          addedAt: "2026-12-23T10:19:00",
          noWriteOff: false,
          noAccounting: false,
        },
      ],
      work: [
        {
          rowId: randomUUID(),
          lineNumber: 1,
          productId: work1Id,
          name: "Замена аккумулятора",
          performerId: perf1Id,
          performer: "Мусин Максим Владимирович",
          price: 610,
          hours: 1,
          multiplier: 1,
          sum: 610,
          tax: 0,
          rate: 22,
          vatRateId: vat22Id,
          vatRateName: "22%",
          vatCalc: false,
          total: 610,
          seller: "Мастер",
        },
      ],
    });

    workerLoop = (async () => {
      const refreshPoll = (async () => {
        while (!stopWorker) {
          try {
            const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: secretHeaders });
            if (!res.ok) continue;
            const { request: job } = await res.json();
            if (!job) continue;
            const r = await fetch(`${origin}/api/integration/1c/repairs/refresh/results`, {
              method: "POST",
              headers: secretHeaders,
              body: JSON.stringify({
                requestId: job.id,
                leaseId: job.leaseId,
                status: "success",
                repairs: [cardState],
                removedDocumentIds: [],
                ...(job.includeDetails ? { details: detailsSnapshot() } : {}),
              }),
            });
            if (!r.ok) console.error("refresh/results error:", r.status, await r.text());
          } catch {
            if (stopWorker) break;
          }
        }
      })();
      const stockPoll = (async () => {
        while (!stopWorker) {
          try {
            const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=46&waitSeconds=1`, { headers: workerHeaders });
            if (!res.ok) continue;
            const { request: job } = await res.json();
            if (!job) continue;
            const oe = job.options?.orderEdit;
            if (oe?.action === "openOrders") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: { view: "openOrders", items: [], hasMore: false, totalCount: 0 },
                }),
              });
            } else if (oe?.action === "getOrder") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: {
                    view: "getOrder",
                    found: true,
                    documentType: "workOrder",
                    card: cardState,
                    details: detailsSnapshot(),
                    drafts: [],
                  },
                }),
              });
            } else if (oe?.action === "listPerformers") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: {
                    view: "listPerformers",
                    items: [
                      { id: perf1Id, name: "Мусин Максим Владимирович" },
                      { id: perf2Id, name: "Петров Алексей Иванович" },
                    ],
                  },
                }),
              });
            } else if (oe?.action === "headerOptions") {
              recordedHeaderOptions.push({ field: oe.field, query: oe.query || "" });
              const items = oe.field === "priceTypeId" ? priceTypesCatalog : [];
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: { view: "headerOptions", items },
                }),
              });
            } else if (oe?.action === "resolvePrices") {
              recordedResolvePrices.push({ productIds: oe.productIds, priceTypeId: oe.priceTypeId || "" });
              const items = (oe.productIds || []).map((pid) => {
                if (oe.priceTypeId === priceTypePurchaseId) {
                  if (pid === prod1Id) return { productId: pid, price: 8500 };
                  if (pid === prod2Id) return { productId: pid, price: 320 };
                  if (pid === work1Id) return { productId: pid, price: 450 };
                }
                return { productId: pid, price: 0 };
              });
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: { view: "resolvePrices", ok: true, items },
                }),
              });
            } else if (oe?.action === "applyAdminChanges") {
              recordedApplyPayloads.push(oe);
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: {
                    view: "applyAdminChanges",
                    ok: true,
                    documentId: docId,
                    posted: true,
                    addedCount: 0,
                    updatedCount: (oe.updateItems || []).length,
                    deletedCount: 0,
                    approvedCount: 0,
                    rejectedCount: 0,
                    card: cardState,
                    details: { ...detailsSnapshot(), vat: true, vatIncluded: false },
                    drafts: [],
                    draftsCount: 0,
                    missingDraftsCount: 0,
                  },
                }),
              });
            }
          } catch {
            if (stopWorker) break;
          }
        }
      })();
      await Promise.all([refreshPoll, stockPoll]);
    })();

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const pageErrors = [];
    const repairNetLog = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("response", (resp) => {
      if (resp.url().includes("/api/repairs") || resp.url().includes("/api/document-locks")) {
        repairNetLog.push(`${resp.request().method()} ${new URL(resp.url()).pathname} -> ${resp.status()}`);
      }
    });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });

    await context.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-pass-123" },
    });
    await page.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "1"));
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);

    const openOrder = async () => {
      const pcRow = page.locator(`#repairs-pc-mount tbody tr.dg-row[data-repair-document-id="${docId}"]`);
      if (!(await pcRow.isVisible().catch(() => false))) {
        await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
        await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:repairs"]').click();
      }
      await pcRow.waitFor({ state: "visible" });
      await pcRow.dblclick();
      try {
        await page.locator("#repair-order-goods table.repair-order-table").waitFor({ state: "visible" });
      } catch (e) {
        const diag = await page.evaluate(() => ({
          openDialogs: [...document.querySelectorAll("dialog[open]")].map((d) => d.className),
          statusText: document.querySelector(".repair-order-status")?.textContent || "",
          bodyHtmlLen: document.querySelector("#repair-order-goods")?.innerHTML?.length || 0,
        }));
        throw new Error(`${e.message} | diag=${JSON.stringify(diag)} | pageErrors=${JSON.stringify(pageErrors)} | repairNet=${JSON.stringify(repairNetLog.slice(-10))}`);
      }
    };

    const getGoodsHeaders = () => page.locator("#repair-order-goods table.repair-order-table thead th").evaluateAll(
      (ths) => ths.map((th) => (th.dataset.colKey || th.textContent || "").trim()),
    );
    const getGoodsHeaderKeys = () => page.locator("#repair-order-goods table.repair-order-table colgroup col").evaluateAll(
      (cols) => cols.map((c) => c.dataset.colKey || ""),
    );

    const openGoodsFormSettings = async () => {
      await page.locator("#repair-order-goods .dg-more-menu > button").click();
      await page.locator("#repair-order-goods .dg-more-menu__list button", { hasText: "Изменить форму" }).click();
      const dlg = page.locator("dialog.dg-col-order-dialog[open]");
      await dlg.waitFor({ state: "visible" });
      return dlg;
    };

    await openOrder();

    // --- 1. Conditional columns hidden initially, shown in Form Settings, temporarily toggleable ---
    const initialKeys = await getGoodsHeaderKeys();
    assert.equal(initialKeys.includes("returnDays"), false, "returnDays must be hidden when no returns");
    assert.equal(initialKeys.includes("discount"), false, "discount must be hidden when no discounts");
    assert.equal(initialKeys.includes("vatRate"), false, "vatRate must be hidden when без НДС");
    assert.equal(initialKeys.includes("tax"), false, "tax must be hidden when без НДС");
    assert.equal(initialKeys.includes("total"), false, "total must be hidden when без НДС");
    assert.equal(initialKeys.includes("sum"), true, "sum must be visible");

    let dlg = await openGoodsFormSettings();
    const listItemIds = await dlg.locator(".dg-col-order-item").evaluateAll((els) => els.map((e) => e.dataset.colId));
    assert.ok(listItemIds.includes("returnDays"), "returnDays must appear in Form Settings even when conditionally hidden");
    assert.ok(listItemIds.includes("discount"), "discount must appear in Form Settings even when conditionally hidden");
    assert.ok(listItemIds.includes("vatRate"), "vatRate must appear in Form Settings even when conditionally hidden");
    assert.ok(listItemIds.includes("tax"), "tax must appear in Form Settings even when conditionally hidden");
    assert.ok(listItemIds.includes("total"), "total must appear in Form Settings even when conditionally hidden");

    // Toggle temporary visibility of ALL conditional columns
    const tempAllChk = dlg.locator('input[data-form-settings-temp-all="true"]');
    await tempAllChk.check();
    const keysWithTemp = await getGoodsHeaderKeys();
    assert.ok(keysWithTemp.includes("returnDays"), "returnDays must temporarily appear in table");
    assert.ok(keysWithTemp.includes("vatRate"), "vatRate must temporarily appear in table");
    assert.ok(keysWithTemp.includes("tax"), "tax must temporarily appear in table");
    assert.ok(keysWithTemp.includes("total"), "total must temporarily appear in table");

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "01-form-settings-temp-visible.png") });
    }

    // Save for self -> temporary visibility MUST turn off once dialog closes
    await dlg.getByRole("button", { name: "Сохранить для себя" }).click();
    await dlg.waitFor({ state: "detached" });
    const keysAfterClose = await getGoodsHeaderKeys();
    assert.equal(keysAfterClose.includes("returnDays"), false, "returnDays must hide again after dialog closes");
    assert.equal(keysAfterClose.includes("vatRate"), false, "vatRate must hide again after dialog closes");

    // --- 2. Unchecking Механик & other fields hides them live, persists globally & across reload ---
    dlg = await openGoodsFormSettings();
    for (const colId of ["performer", "stock", "incoming", "noWriteOff", "noAccounting"]) {
      const cb = dlg.locator(`.dg-col-order-item[data-col-id="${colId}"] input[type="checkbox"]`);
      await cb.uncheck();
    }
    // Last clicked (noAccounting) should also be selected in right pane with unchecked Отображать в таблице
    const rightTitleVal = await dlg.locator(".dg-form-settings-props input.dg-form-settings-input[type='text']").inputValue();
    assert.equal(rightTitleVal, "Не учитывать");
    assert.equal(await dlg.locator(".dg-form-settings-props .dg-form-settings-check input[type='checkbox']").first().isChecked(), false);

    // Verify LIVE background table immediately hid all 5 columns!
    const keysAfterUncheck = await getGoodsHeaderKeys();
    for (const colId of ["performer", "stock", "incoming", "noWriteOff", "noAccounting"]) {
      assert.equal(keysAfterUncheck.includes(colId), false, `Column ${colId} must hide immediately on uncheck`);
    }

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "02-form-settings-hidden-cols.png") });
    }

    // Save globally "Для всех (по умолчанию)" and reload page to confirm persistence!
    await dlg.getByRole("button", { name: "Для всех (по умолчанию)" }).click();
    await dlg.waitFor({ state: "detached" });

    await page.reload();
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);
    await openOrder();
    const keysAfterReload = await getGoodsHeaderKeys();
    assert.equal(keysAfterReload.includes("performer"), false, "performer must remain hidden after reload");
    assert.equal(keysAfterReload.includes("stock"), false, "stock must remain hidden after reload");
    assert.equal(keysAfterReload.includes("noWriteOff"), false, "noWriteOff must remain hidden after reload");

    // Restore default columns so Механик is visible again
    dlg = await openGoodsFormSettings();
    await dlg.getByRole("button", { name: "По умолчанию", exact: true }).click();
    await dlg.getByRole("button", { name: "Для всех (по умолчанию)" }).click();
    await dlg.waitFor({ state: "detached" });
    assert.ok((await getGoodsHeaderKeys()).includes("performer"), "performer restored after reset to defaults");

    // --- 3. Toggle VAT mode to "НДС сверху" -> exact 1C columns (Сумма | % НДС | НДС | Всего) & per-row VAT picker ---
    const vatLink = page.locator(".dg-doc-extra-bar button", { hasText: /без НДС|НДС/ }).first();
    await vatLink.click();
    const vatMenuOpt = page.locator('.dg-select-menu button:visible, .dg-dropdown__menu button:visible', { hasText: "НДС сверху" }).first();
    if (await vatMenuOpt.isVisible().catch(() => false)) {
      await vatMenuOpt.click();
    }
    await page.waitForFunction(() => {
      const cols = [...document.querySelectorAll("#repair-order-goods table.repair-order-table colgroup col")].map((c) => c.dataset.colKey);
      return cols.includes("vatRate") && cols.includes("tax") && cols.includes("total");
    });

    const vatCols = await getGoodsHeaderKeys();
    assert.ok(vatCols.includes("sum") && vatCols.includes("vatRate") && vatCols.includes("tax") && vatCols.includes("total"));

    // Check exact 1C Screenshot 3 numbers on row 1: 10 900,00 | 22% | 2 398,00 | 13 298,00
    const row1 = page.locator("#repair-order-goods tr.order-committed-row").first();
    const getRowMoney = async (tr) => {
      const cols = await getGoodsHeaderKeys();
      const cells = await tr.locator(":scope > th, :scope > td").allInnerTexts();
      const map = {};
      cols.forEach((k, i) => { map[k] = (cells[i] || "").replace(/\u00a0/g, " ").trim(); });
      return map;
    };
    const r1Vat22 = await getRowMoney(row1);
    assert.equal(r1Vat22.sum, "10 900,00");
    assert.equal(r1Vat22.vatRate, "22%");
    assert.equal(r1Vat22.tax, "2 398,00");
    assert.equal(r1Vat22.total, "13 298,00");

    // Single-click % НДС cell -> pick 10% -> live recalc: 10 900,00 | 10% | 1 090,00 | 11 990,00
    const vatRateCell1 = row1.locator('td[data-dg-edit-cell="vatRate"]');
    await vatRateCell1.click();
    const vatDrop = page.locator(".dg-ro-vat-rate-menu");
    await vatDrop.waitFor({ state: "visible" });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "03-vat-columns-and-dropdown.png") });
    }
    await vatDrop.locator('button[role="option"]', { hasText: /^10%$/ }).click();
    const r1Vat10 = await getRowMoney(row1);
    assert.equal(r1Vat10.vatRate, "10%");
    assert.equal(r1Vat10.tax, "1 090,00");
    assert.equal(r1Vat10.total, "11 990,00");

    // --- 4. Bulk "Изменить" bar on Goods: Установить ставку НДС & Установить цены по виду ---
    await page.locator('#repair-order-goods [data-order-batch-toggle="goods"]').click();
    const batchBar = page.locator("#repair-order-goods .dg-batch-bar");
    await batchBar.waitFor({ state: "visible" });

    // Check "Выбрать все" so both rows are checked for batch VAT & price-type actions
    const toggleAllBtn = batchBar.locator('button[data-dg-batch-toggle-all="true"], button[title*="Отметить"], button[aria-label*="все"]').first();
    if (await toggleAllBtn.isVisible().catch(() => false)) {
      const checkedBefore = await page.locator("#repair-order-goods input[data-dg-batch-row-key]:checked").count();
      if (checkedBefore < 2) await toggleAllBtn.click();
    }

    // Switch action to "Установить ставку НДС"
    await batchBar.locator('.dg-batch-bar__action-select button[role="combobox"]').click();
    await page.locator('.dg-select-menu button[role="option"]', { hasText: "Установить ставку НДС" }).click();
    await batchBar.locator('button[data-dg-batch-vat-select="goods"]').click();
    await page.locator('.dg-select-menu button[role="option"]', { hasText: /^5%$/ }).click();
    await batchBar.getByRole("button", { name: "Выполнить" }).click();

    const r1Vat5 = await getRowMoney(page.locator("#repair-order-goods tr.order-committed-row").first());
    assert.equal(r1Vat5.vatRate, "5%");
    assert.equal(r1Vat5.tax, "545,00");
    assert.equal(r1Vat5.total, "11 445,00");

    // Switch action to "Установить цены по виду" -> test type-to-filter + dropdown suggestions
    await page.locator('#repair-order-goods .dg-batch-bar .dg-batch-bar__action-select button[role="combobox"]').click();
    await page.locator('.dg-select-menu button[role="option"]', { hasText: "Установить цены по виду" }).click();
    const priceComboInput = page.locator('#repair-order-goods input[data-dg-batch-price-type-input="goods"]');
    await priceComboInput.click();
    const comboMenu = page.locator('.dg-select-menu[role="listbox"]:visible').first();
    await comboMenu.waitFor({ state: "visible" });
    const allTypeLabels = await comboMenu.locator('button[role="option"]').allInnerTexts();
    assert.ok(allTypeLabels.some((t) => t.includes("Закупочная цена")), "dropdown must list Закупочная цена");
    assert.ok(allTypeLabels.some((t) => t.includes("Розничная цена")), "dropdown must list Розничная цена");

    await priceComboInput.fill("Закуп");
    const filteredLabels = await comboMenu.locator('button[role="option"]').allInnerTexts();
    assert.equal(filteredLabels.length, 1, "typing must filter dropdown suggestions");
    assert.ok(filteredLabels[0].includes("Закупочная цена"));
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "04-batch-price-type-combo.png") });
    }
    await comboMenu.locator('button[role="option"]').first().click();

    recordedResolvePrices.length = 0;
    await page.locator("#repair-order-goods .dg-batch-bar").getByRole("button", { name: "Выполнить" }).click();
    await page.waitForFunction(() => {
      const firstRow = document.querySelector("#repair-order-goods tr.order-committed-row");
      return firstRow && (firstRow.textContent || "").replace(/\u00a0/g, " ").includes("8 500,00");
    });
    assert.equal(recordedResolvePrices.length, 1, "must batch resolve-prices into 1 request");
    assert.equal(recordedResolvePrices[0].priceTypeId, priceTypePurchaseId);
    assert.equal(recordedResolvePrices[0].productIds.length, 2);

    const r1AfterPrice = await getRowMoney(page.locator("#repair-order-goods tr.order-committed-row").first());
    assert.equal(r1AfterPrice.price, "8 500,00");
    assert.equal(r1AfterPrice.sum, "8 500,00");
    assert.equal(r1AfterPrice.vatRate, "5%");
    assert.equal(r1AfterPrice.tax, "425,00");
    assert.equal(r1AfterPrice.total, "8 925,00");

    // Verify Works tab also shows VAT columns and has Изменить bar
    await page.locator(".dg-ro-tabs-host button", { hasText: /Работы/ }).click();
    await page.locator("#repair-order-work table.repair-order-table").waitFor({ state: "visible" });
    await page.locator('#repair-order-work [data-order-batch-toggle="work"]').click();
    await page.locator("#repair-order-work .dg-batch-bar").waitFor({ state: "visible" });

    // Check apply payload sends vatRateId and updated price to 1C
    await page.locator('.dg-ro-toolbar button[data-order-pc-save="post"]').click();
    await page.waitForFunction(() => {
      const banner = document.querySelector(".dg-ro-banner");
      return banner && !banner.hidden && /сохранен|провед[её]н/i.test(banner.textContent || "");
    });
    assert.equal(recordedApplyPayloads.length, 1);
    const sentUpdates = recordedApplyPayloads[0].updateItems || [];
    assert.ok(sentUpdates.length >= 2, "must send updated rows to 1C");
    assert.equal(sentUpdates[0].vatRateId, vat5Id, "must persist selected vatRateId to 1C");
    assert.equal(sentUpdates[0].price, 8500, "must persist resolved price to 1C");

    // --- 5. Mobile (390x844) isolation check: saved PC form settings MUST NOT hide/alter/resize mobile ---
    // Save aggressive PC form settings (hide Механик, Остаток, Цена, Артикул + custom width + custom label) both globally & personally!
    await page.locator(".dg-ro-tabs-host button", { hasText: /Товары/ }).click();
    await page.locator("#repair-order-goods table.repair-order-table").waitFor({ state: "visible" });
    dlg = await openGoodsFormSettings();
    for (const colId of ["performer", "stock", "price", "article"]) {
      await dlg.locator(`.dg-col-order-item[data-col-id="${colId}"] input[type="checkbox"]`).uncheck();
    }
    await dlg.locator('.dg-col-order-item[data-col-id="quantity"]').click();
    await dlg.locator(".dg-form-settings-props input.dg-form-settings-input[type='text']").fill("ПК-Кол-во");
    await dlg.getByRole("button", { name: "Для всех (по умолчанию)" }).click();
    await dlg.waitFor({ state: "detached" });
    const pcKeysAfterHide = await getGoodsHeaderKeys();
    assert.equal(pcKeysAfterHide.includes("performer"), false, "PC must hide performer");
    assert.equal(pcKeysAfterHide.includes("stock"), false, "PC must hide stock");
    assert.equal(pcKeysAfterHide.includes("price"), false, "PC must hide price");
    assert.equal(pcKeysAfterHide.includes("article"), false, "PC must hide article");

    assert.deepEqual(pageErrors, [], `Uncaught JS errors: ${pageErrors.join("; ")}`);
    await context.close();

    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileContext.newPage();
    mobilePage.setDefaultTimeout(10000);
    const mobileErrors = [];
    mobilePage.on("pageerror", (err) => mobileErrors.push(err.message));
    await mobilePage.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });
    await mobileContext.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-pass-123" },
    });
    await mobilePage.goto(origin);
    await mobilePage.waitForFunction(() => window.aggregatorAuthState?.ready === true);
    await mobilePage.locator("#repairs-function-tab").waitFor({ state: "visible" });
    await mobilePage.locator("#repairs-function-tab").click();
    await mobilePage.locator("#repairs-rows .repair-order-link").first().waitFor({ state: "visible", timeout: 12000 });
    await mobilePage.locator("#repairs-rows .repair-order-link").first().click();
    await mobilePage.locator("#repair-order-goods table.repair-order-table").waitFor({ state: "visible", timeout: 12000 });

    const mobileTableCheck = await mobilePage.evaluate(() => {
      const table = document.querySelector("#repair-order-goods table.repair-order-table");
      const headers = [...table.querySelectorAll("thead th")].map((th) => (th.textContent || "").trim());
      const cellLabels = [...table.querySelectorAll("tbody .repair-order-cell-label")].map((s) => (s.textContent || "").trim());
      return {
        isDesktopClass: document.documentElement.classList.contains("desktop-workspace"),
        hasCustomWidthsClass: table.classList.contains("has-custom-col-widths"),
        inlineTableLayout: table.style.tableLayout,
        inlineMinWidth: table.style.minWidth,
        resizerCount: table.querySelectorAll(".ro-col-resizer").length,
        headers,
        cellLabels,
      };
    });
    assert.equal(mobileTableCheck.isDesktopClass, false, "mobile must not have desktop-workspace class");
    assert.equal(mobileTableCheck.hasCustomWidthsClass, false, "mobile must not apply PC has-custom-col-widths");
    assert.equal(mobileTableCheck.inlineTableLayout, "", "mobile must not get PC fixed tableLayout");
    assert.equal(mobileTableCheck.inlineMinWidth, "", "mobile must not get PC minWidth");
    assert.equal(mobileTableCheck.resizerCount, 0, "mobile must not get PC column resizers");
    assert.ok(mobileTableCheck.cellLabels.includes("Механик"), "mobile must still keep Механик despite PC hiding it");
    assert.ok(mobileTableCheck.cellLabels.includes("Остаток"), "mobile must still keep Остаток despite PC hiding it");
    assert.ok(mobileTableCheck.cellLabels.includes("Цена"), "mobile must still keep Цена despite PC hiding it");
    assert.ok(mobileTableCheck.cellLabels.includes("Артикул"), "mobile must still keep Артикул despite PC hiding it");
    assert.ok(mobileTableCheck.cellLabels.includes("Кол-во"), "mobile must keep default Кол-во label");
    assert.equal(mobileTableCheck.cellLabels.includes("ПК-Кол-во"), false, "mobile must not apply PC custom column labels");

    const mobileOverflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(mobileOverflow <= 1, `mobile horizontal overflow: ${mobileOverflow}`);
    if (screenshotDir) {
      await mobilePage.screenshot({ path: join(screenshotDir, "05-mobile-order.png") });
    }
    assert.deepEqual(mobileErrors, [], `Uncaught mobile JS errors: ${mobileErrors.join("; ")}`);
    await mobileContext.close();
  } finally {
    stopWorker = true;
    if (browser) await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(dir, { recursive: true, force: true });
  }
});

test("legacy 1C extension fallback: single-click % НДС, batch setVatRate, and priceType search", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-vat-price-fallback-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  let stopWorker = false;
  let workerLoop;
  let fallbackVatRequests = 0;
  let fallbackPriceTypeRequests = 0;

  try {
    await new Promise((res, rej) => {
      server.once("error", rej);
      server.listen(0, "127.0.0.1", res);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const secretHeaders = { Authorization: `Bearer ${integrationSecret}`, "Content-Type": "application/json" };

    assert.equal((await fetch(`${origin}/api/integration/1c/repairs/statuses`, {
      method: "PUT",
      headers: secretHeaders,
      body: JSON.stringify({ statuses: ["В работе"] }),
    })).status, 200);

    const docId = randomUUID();
    const prod1Id = randomUUID();
    const perf1Id = randomUUID();
    const vat22Id = randomUUID();
    const vat10Id = randomUUID();
    const vat5Id = randomUUID();
    const priceTypePurchaseId = randomUUID();
    const priceTypeRetailId = randomUUID();

    const vatRatesCatalog = [
      { id: vat22Id, name: "22%", rate: 22, calc: false, exempt: false },
      { id: vat10Id, name: "10%", rate: 10, calc: false, exempt: false },
      { id: vat5Id, name: "5%", rate: 5, calc: false, exempt: false },
    ];
    const priceTypesCatalog = [
      { id: priceTypePurchaseId, name: "Закупочная цена" },
      { id: priceTypeRetailId, name: "Розничная цена" },
    ];

    const cardState = {
      documentId: docId,
      number: "НФНФ-002077",
      date: "2026-12-23T11:00:00",
      counterpartyName: "ООО БРИЗ",
      vehicleName: "",
      status: "В работе",
      responsibleFio: "Мусин Максим Владимирович",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
      paymentStatus: "payment_required",
      amountDue: 13298,
      total: 13298,
    };
    assert.equal((await fetch(`${origin}/api/integration/1c/repairs`, {
      method: "POST",
      headers: secretHeaders,
      body: JSON.stringify(cardState),
    })).status, 200);

    const adminLoginRes = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminCookie = adminLoginRes.headers.get("set-cookie").split(";")[0];

    const { token } = await (await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: "{}",
    })).json();
    const workerHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // Simulates OLDER 1C extension: no details.vatRates, no row.vatRateId/vatRateName
    const legacyDetailsSnapshot = () => ({
      customer: "ООО БРИЗ",
      contract: "Основной договор",
      mileage: 45100,
      vin: "XTA219000L0123456",
      keySlot: 2,
      cashPayment: false,
      isLegalEntity: true,
      vat: true,
      vatIncluded: false,
      vatRate: 22,
      total: 13298,
      cashTotal: 13298,
      cardTotal: 13298,
      paidAmount: 0,
      discountAmount: 0,
      discountPercent: 0,
      header: {
        organization: "БРИЗ ООО",
        warehouse: "Основной склад",
        kind: "Основной",
        posted: true,
        certificateCount: 0,
        certificateAmount: 0,
      },
      goods: [
        {
          rowId: randomUUID(),
          lineNumber: 1,
          productId: prod1Id,
          name: "Шрус наружный 2108 | Hofer",
          article: "HF-2108",
          quantity: 1,
          price: 10900,
          tax: 2398,
          rate: 22,
          total: 13298,
          discountPercent: 0,
          discountAmount: 0,
          stock: 3,
          original: 0,
          replacement: 0,
          returnDays: null,
          seller: "Иванов Сергей",
          performerId: perf1Id,
          performer: "Мусин Максим Владимирович",
          addedAt: "2026-12-23T11:05:00",
          noWriteOff: false,
          noAccounting: false,
        },
      ],
      work: [],
    });

    workerLoop = (async () => {
      const refreshPoll = (async () => {
        while (!stopWorker) {
          try {
            const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: secretHeaders });
            if (!res.ok) continue;
            const { request: job } = await res.json();
            if (!job) continue;
            await fetch(`${origin}/api/integration/1c/repairs/refresh/results`, {
              method: "POST",
              headers: secretHeaders,
              body: JSON.stringify({
                requestId: job.id,
                leaseId: job.leaseId,
                status: "success",
                repairs: [cardState],
                removedDocumentIds: [],
                ...(job.includeDetails ? { details: legacyDetailsSnapshot() } : {}),
              }),
            });
          } catch {
            if (stopWorker) break;
          }
        }
      })();
      const stockPoll = (async () => {
        while (!stopWorker) {
          try {
            const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=46&waitSeconds=1`, { headers: workerHeaders });
            if (!res.ok) continue;
            const { request: job } = await res.json();
            if (!job) continue;
            const oe = job.options?.orderEdit;
            if (oe?.action === "openOrders") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: { view: "openOrders", items: [], hasMore: false, totalCount: 0 },
                }),
              });
            } else if (oe?.action === "getOrder") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: {
                    view: "getOrder",
                    found: true,
                    documentType: "workOrder",
                    card: cardState,
                    details: legacyDetailsSnapshot(),
                    drafts: [],
                  },
                }),
              });
            } else if (oe?.action === "listPerformers") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: { view: "listPerformers", items: [{ id: perf1Id, name: "Мусин Максим Владимирович" }] },
                }),
              });
            } else if (oe?.action === "headerOptions") {
              // Simulates OLDER 1C extension rejecting priceTypeId (stock-results status: "error")
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "error",
                  products: [],
                  hasMore: false,
                }),
              });
            } else if (oe?.action === "documents" && oe?.operation === "list") {
              fallbackVatRequests += 1;
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: {
                    view: "documents",
                    operation: "list",
                    hasMore: false,
                    items: [],
                    defaults: {
                      warehouseId: "",
                      warehouse: "",
                      organizationId: "",
                      organization: "",
                      vatRates: vatRatesCatalog,
                    },
                  },
                }),
              });
            } else if (!oe && job.query === "__ac_price_types_probe__") {
              fallbackPriceTypeRequests += 1;
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  totalCount: 0,
                  priceTypes: priceTypesCatalog,
                }),
              });
            }
          } catch {
            if (stopWorker) break;
          }
        }
      })();
      await Promise.all([refreshPoll, stockPoll]);
    })();

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });

    await context.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-pass-123" },
    });
    await page.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "1"));
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);

    await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:repairs"]').click();
    const pcRow = page.locator(`#repairs-pc-mount tbody tr.dg-row[data-repair-document-id="${docId}"]`);
    await pcRow.waitFor({ state: "visible" });
    await pcRow.dblclick();
    await page.locator("#repair-order-goods table.repair-order-table").waitFor({ state: "visible" });

    // 1. Single-click % НДС loads VAT rates via fallback and lets user pick 10%
    const row1 = page.locator("#repair-order-goods tr.order-committed-row").first();
    await row1.locator('td[data-dg-edit-cell="vatRate"]').click();
    const vatDrop = page.locator(".dg-ro-vat-rate-menu");
    await vatDrop.waitFor({ state: "visible" });
    const opt10 = vatDrop.locator('button[role="option"]', { hasText: /^10%$/ });
    await opt10.waitFor({ state: "visible" });
    await opt10.click();
    assert.ok(fallbackVatRequests >= 1, "must load VAT rates via /api/purchasing/documents fallback");
    assert.equal((await row1.locator('td[data-dg-edit-cell="vatRate"]').innerText()).trim(), "10%");

    // 2. Batch bar "Изменить" STILL shows "Установить ставку НДС" and applies 5%
    await page.locator('#repair-order-goods [data-order-batch-toggle="goods"]').click();
    const batchBar = page.locator("#repair-order-goods .dg-batch-bar");
    await batchBar.waitFor({ state: "visible" });
    await batchBar.locator('.dg-batch-bar__action-select button[role="combobox"]').click();
    const setVatOpt = page.locator('.dg-select-menu button[role="option"]', { hasText: "Установить ставку НДС" });
    await setVatOpt.waitFor({ state: "visible" });
    await setVatOpt.click();
    await batchBar.locator('button[data-dg-batch-vat-select="goods"]').click();
    await page.locator('.dg-select-menu button[role="option"]', { hasText: /^5%$/ }).click();
    await batchBar.getByRole("button", { name: "Выполнить" }).click();
    assert.equal((await page.locator('#repair-order-goods tr.order-committed-row td[data-dg-edit-cell="vatRate"]').first().innerText()).trim(), "5%");

    // 3. Batch bar "Установить цены по виду" falls back to /api/nomenclature/stock and finds "Закупочная цена"
    await page.locator('#repair-order-goods .dg-batch-bar .dg-batch-bar__action-select button[role="combobox"]').click();
    await page.locator('.dg-select-menu button[role="option"]', { hasText: "Установить цены по виду" }).click();
    const priceComboInput = page.locator('#repair-order-goods input[data-dg-batch-price-type-input="goods"]');
    await priceComboInput.click();
    await priceComboInput.fill("закупо");
    const comboOpt = page.locator('.dg-select-menu[role="listbox"]:visible button[role="option"]', { hasText: "Закупочная цена" });
    await comboOpt.waitFor({ state: "visible" });
    assert.ok(fallbackPriceTypeRequests >= 1, "must load price types via /api/nomenclature/stock fallback");

    assert.deepEqual(pageErrors, [], `Uncaught JS errors: ${pageErrors.join("; ")}`);
    await context.close();
  } finally {
    stopWorker = true;
    if (browser) await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(dir, { recursive: true, force: true });
  }
});
