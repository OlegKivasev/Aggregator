import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const secret = "f2-quick-edit-browser-test-secret-0123456789";
const repairWorkerHeader = { Authorization: `Bearer ${secret}` };
const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("F2 quick edit updates product and service immediately without form refresh and hides product fields for services", async () => {
  const dir = await mkdtemp(join(tmpdir(), "f2-quick-edit-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const docId = randomUUID();
  const goodsId = randomUUID();
  const serviceId = randomUUID();
  const brandId = randomUUID();
  const catId = randomUUID();

  let goodsName = "Фильтр масляный | MAHLE";
  let goodsArticle = "OC90";
  let serviceName = "Замена масла двигателя";
  let serviceNormalize = true;

  let categoriesFetches = 0;
  let rulesFetches = 0;
  let stockFetches = 0;
  let repairRefreshFetches = 0;
  let lastPatchBody = null;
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

    const repairCardPayload = {
      documentId: docId,
      number: "ЗН-000123",
      date: "2026-12-30T10:00:00",
      vehicleName: "LADA Vesta",
      status: "В работе",
      responsibleFio: "Администратор",
      contactPhone: "+7 999 000 00 00",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
      paymentStatus: "partially_paid",
      amountDue: 1850,
    };
    const pushRes = await fetch(`${origin}/api/integration/1c/repairs`, {
      method: "POST",
      ...json(repairCardPayload, repairWorkerHeader),
    });
    assert.equal(pushRes.status, 200);

    // Prime workers
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=45`, { headers: nomWorkerHeader });
    await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=0`, { headers: repairWorkerHeader });

    const nomWorkerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=45`, { headers: nomWorkerHeader }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        let body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };

        if (job.options?.productEdit) {
          const req = job.options.productEdit;
          if (req.action === "categories") {
            categoriesFetches += 1;
            body.productEdit = { action: "categories", items: [{ id: catId, name: "Фильтры" }] };
          } else if (req.action === "categoryRules") {
            rulesFetches += 1;
            body.productEdit = { action: "categoryRules", rules: [] };
          } else if (req.action === "brands") {
            body.productEdit = { action: "brands", items: [{ id: brandId, name: "MAHLE" }] };
          } else if (req.action === "update") {
            lastPatchBody = req;
            if (req.productId === goodsId) {
              goodsName = req.name;
              goodsArticle = req.article ?? "";
              body.productEdit = {
                action: "update",
                productId: goodsId,
                ok: true,
                name: goodsName,
                article: goodsArticle,
                brand: "MAHLE",
                brandId,
                category: "Фильтры",
                categoryId: catId,
                renamedReplacementsCount: 0,
                replacements: [],
                stock: 5,
                stockDetails: { original: 5, replacements: [] },
              };
            } else if (req.productId === serviceId) {
              serviceName = req.name;
              if (typeof req.normalizeServiceName === "boolean") serviceNormalize = req.normalizeServiceName;
              body.productEdit = {
                action: "update",
                productId: serviceId,
                ok: true,
                name: serviceName,
                article: "",
                brand: "",
                brandId: null,
                category: "",
                categoryId: null,
                normalizeServiceName: serviceNormalize,
                renamedReplacementsCount: 0,
                replacements: [],
                stock: 0,
                stockDetails: { original: 0, replacements: [] },
              };
            }
          }
        } else if (job.options?.productCard) {
          const { id } = job.options.productCard;
          const isSrv = id === serviceId;
          body.productCard = {
            id,
            view: job.options.productCard.view,
            data: {
              type: isSrv ? "service" : "stock",
              typeName: isSrv ? "Услуга" : "Запас",
              name: isSrv ? serviceName : goodsName,
              ...(isSrv ? { normalizeServiceName: serviceNormalize } : {}),
              article: isSrv ? "" : goodsArticle,
              brand: isSrv ? "" : "MAHLE",
              brandId: isSrv ? null : brandId,
              category: isSrv ? "" : "Фильтры",
              categoryId: isSrv ? null : catId,
              unit: "шт",
              stock: isSrv ? 0 : 5,
              stockDetails: { original: isSrv ? 0 : 5, replacements: [] },
              image: null,
              incoming: null,
              monthlySales: null,
              average: null,
              recommendation: null,
              period: { from: "2026-11-01", to: "2026-12-30" },
              prices: [],
              oem: [],
              applicability: [],
              barcodes: [],
              replacements: [],
              canEditProduct: true,
              canEditReplacements: !isSrv,
            },
          };
        } else {
          stockFetches += 1;
          body.products = [{
            id: goodsId,
            name: goodsName,
            article: goodsArticle,
            quantity: 5,
            stockDetails: { original: 5, replacements: [] },
            incoming: { original: 0, replacement: 0 },
          }];
          body.totalCount = 1;
          body.priceTypes = [];
          if (job.options?.navigation) body.navigation = { categories: [], groups: [], oemBrands: [] };
        }

        await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
          method: "POST",
          ...json(body, nomWorkerHeader),
        }).catch(() => null);
      }
    })();

    const repairWorkerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: repairWorkerHeader }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;
        if (!job.includeDetails) {
          await fetch(`${origin}/api/integration/1c/repairs/refresh/results`, {
            method: "POST",
            ...json({
              requestId: job.id,
              leaseId: job.leaseId,
              status: "success",
              repairs: [repairCardPayload],
              removedDocumentIds: [],
            }, repairWorkerHeader),
          }).catch(() => null);
          continue;
        }
        repairRefreshFetches += 1;
        await fetch(`${origin}/api/integration/1c/repairs/refresh/results`, {
          method: "POST",
          ...json({
            requestId: job.id,
            leaseId: job.leaseId,
            status: "success",
            repairs: [repairCardPayload],
            removedDocumentIds: [],
            details: {
              customer: "Иванов Иван",
              contract: "Основной договор",
              mileage: 12000,
              vin: "XTA00000000000001",
              keySlot: 1,
              cashPayment: true,
              total: 1850,
              cashTotal: 1850,
              cardTotal: 1950,
              paidAmount: 0,
              discountAmount: 0,
              discountPercent: 0,
              goods: [{
                rowId: randomUUID(),
                lineNumber: 1,
                productId: goodsId,
                name: goodsName,
                article: goodsArticle,
                stock: 5,
                quantity: 1,
                original: 0,
                replacement: 0,
                returnDays: null,
                discountPercent: 0,
                discountAmount: 0,
                price: 650,
                total: 650,
                seller: "Администратор",
              }],
              work: [{
                rowId: randomUUID(),
                lineNumber: 1,
                productId: serviceId,
                name: serviceName,
                performer: "Администратор",
                hours: 1,
                multiplier: 1,
                price: 1200,
                total: 1200,
                seller: "Администратор",
              }],
            },
          }, repairWorkerHeader),
        }).catch(() => null);
      }
    })();

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "test-admin-password" },
    });
    await page.route("**/*", (route) => (route.request().url().startsWith(origin) ? route.continue() : route.abort()));
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.aggregatorAuthState?.ready), null, { timeout: 8_000 });

    // 1. Open Nomenclature stock table and test F2 in-place update without extra stock reload
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "nomenclature" } }));
    });
    const nomRow = page.locator(`#nomenclature-stock-rows tr[data-product-id="${goodsId}"]`);
    await nomRow.waitFor({ state: "visible", timeout: 10_000 });
    const stockFetchesBeforeF2 = stockFetches;

    await nomRow.click();
    await page.keyboard.press("F2");
    const qDialog = page.locator("#nomenclature-quick-edit-dialog");
    await qDialog.waitFor({ state: "visible", timeout: 8_000 });

    assert.equal(await page.locator("#nqe-article").isVisible(), true);
    assert.equal(await page.locator("#nqe-brand").isVisible(), true);
    assert.equal(await page.locator("#nqe-category").isVisible(), true);
    assert.equal(await page.locator("#nqe-normalize-service-name").isVisible(), false, "Service normalization checkbox must be hidden for product");

    await page.locator("#nqe-name").fill("Фильтр масляный ОБНОВЛЁННЫЙ | MAHLE");
    await page.locator("#nqe-article").fill("OC90-NEW");
    await page.locator("#nqe-submit").click();
    await qDialog.waitFor({ state: "hidden", timeout: 8_000 });

    await page.waitForFunction(
      ({ id }) => {
        const row = document.querySelector(`#nomenclature-stock-rows tr[data-product-id="${id}"]`);
        return row && row.textContent.includes("Фильтр масляный ОБНОВЛЁННЫЙ | MAHLE") && row.textContent.includes("OC90-NEW");
      },
      { id: goodsId },
      { timeout: 5_000 },
    );
    assert.equal(stockFetches, stockFetchesBeforeF2, "F2 quick edit in Nomenclature should update row in-place without reloading stock");

    // 1b. Open PC Product Card and verify unified blur overlay ("Запись номенклатуры") shows on Записать
    await nomRow.dblclick();
    const pcCardShell = page.locator("dialog.product-card.product-card--pc-ui[open] .dg-prod-card-shell");
    await pcCardShell.waitFor({ state: "visible", timeout: 10_000 });
    const cardNameInput = pcCardShell.locator("#dg-prod-name-input");
    await cardNameInput.fill("Фильтр масляный КАРТОЧКА | MAHLE");
    let releasePatch;
    const patchGate = new Promise((resolve) => { releasePatch = resolve; });
    await page.route(`**/api/nomenclature/products/${goodsId}`, async (route) => {
      if (route.request().method() === "PATCH") {
        await patchGate;
      }
      await route.continue();
    });
    const saveClickPromise = pcCardShell.locator(".dg-prod-save").click();
    const saveOverlay = pcCardShell.locator(".dg-posting-overlay");
    await saveOverlay.waitFor({ state: "visible", timeout: 5_000 });
    assert.equal(await pcCardShell.evaluate((el) => el.classList.contains("dg-posting-host")), true, "Product card shell must receive .dg-posting-host blur during save");
    assert.match(await saveOverlay.textContent(), /Запись номенклатуры/);
    if (process.env.SAVE_OVERLAY_SCREENSHOT_PATH) {
      await page.screenshot({ path: process.env.SAVE_OVERLAY_SCREENSHOT_PATH });
    }
    releasePatch();
    await saveClickPromise;
    await saveOverlay.waitFor({ state: "hidden", timeout: 8_000 });
    await page.unroute(`**/api/nomenclature/products/${goodsId}`);
    await pcCardShell.locator("#dg-prod-card-close").click();

    // 2. Open Repairs -> open repair order ЗН-000123
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "repairs" } }));
    });
    const repairRow = page.locator("#repairs-pc-mount tbody tr").filter({ hasText: "LADA Vesta" }).first();
    await repairRow.waitFor({ state: "visible", timeout: 10_000 });
    await repairRow.dblclick();

    const orderGoodsRow = page.locator(`.repair-order-table tbody tr[data-order-product-id="${goodsId}"]`).first();
    await orderGoodsRow.waitFor({ state: "visible", timeout: 15_000 });

    const refreshBeforeOrderF2 = repairRefreshFetches;
    await orderGoodsRow.hover();
    await page.keyboard.press("F2");
    await qDialog.waitFor({ state: "visible", timeout: 10_000 });
    assert.equal(await page.locator("#nqe-article").isVisible(), true);
    assert.equal(await page.locator("#nqe-brand").isVisible(), true);

    await page.locator("#nqe-name").fill("Фильтр масляный ИЗ ЗН | MAHLE");
    await page.locator("#nqe-article").fill("OC90-ZN");
    await page.locator("#nqe-submit").click();
    await qDialog.waitFor({ state: "hidden", timeout: 10_000 });

    await page.waitForFunction(
      ({ id }) => {
        const row = document.querySelector(`.repair-order-table tbody tr[data-order-product-id="${id}"]`);
        return row && row.textContent.includes("Фильтр масляный ИЗ ЗН | MAHLE") && row.textContent.includes("OC90-ZN");
      },
      { id: goodsId },
      { timeout: 5_000 },
    );
    assert.equal(repairRefreshFetches, refreshBeforeOrderF2, "Repair order must update immediately without form refresh");

    // 3. Switch to Работы (services) tab in Repair Order and press F2 on a service
    const worksTab = page.locator('.dg-tab:has-text("Работы"), button[role="tab"]:has-text("Работы")').first();
    await worksTab.click();
    const orderServiceRow = page.locator(`.repair-order-table tbody tr[data-order-product-id="${serviceId}"]`).first();
    await orderServiceRow.waitFor({ state: "visible", timeout: 10_000 });

    const catBeforeService = categoriesFetches;
    const rulesBeforeService = rulesFetches;
    await orderServiceRow.hover();
    await page.keyboard.press("F2");
    await qDialog.waitFor({ state: "visible", timeout: 10_000 });

    assert.equal(await page.locator("#nomenclature-quick-edit-title").textContent(), "Быстрое изменение услуги");
    assert.equal(await page.locator("#nqe-name").isVisible(), true);
    const normCb = page.locator("#nqe-normalize-service-name");
    assert.equal(await normCb.isVisible(), true, "Normalization checkbox must be visible for service");
    assert.equal(await normCb.isChecked(), true, "Normalization checkbox should match card.normalizeServiceName");
    assert.equal(await page.locator("#nqe-article").isVisible(), false, "Article must be hidden for service");
    assert.equal(await page.locator("#nqe-category").isVisible(), false, "Category must be hidden for service");
    assert.equal(await page.locator("#nqe-brand").isVisible(), false, "Brand must be hidden for service");

    // Uncheck normalization so uppercase "ДВС" is preserved
    await normCb.uncheck();
    await page.locator("#nqe-name").fill("Замена масла ДВС (полная)");
    await page.locator("#nqe-submit").click();
    await qDialog.waitFor({ state: "hidden", timeout: 10_000 });

    assert.equal(categoriesFetches, catBeforeService);
    assert.equal(rulesFetches, rulesBeforeService);
    assert.equal(lastPatchBody?.productId, serviceId);
    assert.equal(lastPatchBody?.name, "Замена масла ДВС (полная)");
    assert.equal(lastPatchBody?.normalizeServiceName, false);
    assert.equal(lastPatchBody?.article, "");
    assert.equal(lastPatchBody?.brandId, null);
    assert.equal(lastPatchBody?.categoryId, null);

    await page.waitForFunction(
      ({ id }) => {
        const row = document.querySelector(`.repair-order-table tbody tr[data-order-product-id="${id}"]`);
        return row && row.textContent.includes("Замена масла ДВС (полная)");
      },
      { id: serviceId },
      { timeout: 5_000 },
    );
    assert.equal(repairRefreshFetches, refreshBeforeOrderF2, "Service rename must update repair order immediately without form refresh");

    // Re-open F2 on service: checkbox stays unchecked, then check it to normalize name
    await orderServiceRow.hover();
    await page.keyboard.press("F2");
    await qDialog.waitFor({ state: "visible", timeout: 10_000 });
    await page.waitForFunction(() => document.getElementById("nqe-normalize-service-name")?.checked === false, null, { timeout: 5_000 });
    await normCb.check();
    assert.equal(await page.locator("#nqe-name").inputValue(), "Замена масла двс (полная)");
    await page.locator("#nqe-submit").click();
    await qDialog.waitFor({ state: "hidden", timeout: 10_000 });
    assert.equal(lastPatchBody?.normalizeServiceName, true);
    assert.equal(lastPatchBody?.name, "Замена масла двс (полная)");
    await page.waitForFunction(
      ({ id }) => {
        const row = document.querySelector(`.repair-order-table tbody tr[data-order-product-id="${id}"]`);
        return row && row.textContent.includes("Замена масла двс (полная)");
      },
      { id: serviceId },
      { timeout: 5_000 },
    );

    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join("; ")}`);

    stopWorker = true;
    await Promise.all([nomWorkerLoop, repairWorkerLoop]);
    await context.close();
  } finally {
    stopWorker = true;
    await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previous[0] === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous[0];
    if (previous[1] === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
    else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
});
