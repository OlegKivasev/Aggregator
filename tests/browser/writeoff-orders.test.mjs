import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    return await chromium.launch({ headless: true, channel: "chrome" });
  }
}

test("E2E write-off offers removing goods from active customer orders like 1C (single auto-selected & multi-order allocation)", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-writeoff-orders-e2e-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-e2e-pass");
  const server = createAggregatorServer({
    application: { listSupplierSessions: () => [], async streamSearch() {} },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const prodId = randomUUID();
  const orgId = randomUUID();
  const warehouseId = randomUUID();
  const reasonId = randomUUID();
  const orderId1 = randomUUID();
  const orderId2 = randomUUID();
  const sampleLocation = {
    key: `${orgId}|${warehouseId}|`,
    organizationId: orgId,
    organizationName: "ИП Кивасёв",
    warehouseId,
    warehouseName: "Основной склад",
    cellId: null,
    cellName: "",
    physicalStock: 5,
    reservedStock: 0,
    freeStock: 5,
    costAmount: 2250,
    zeroCost: false,
    isOrderWarehouse: false,
  };

  let scenario = "single";
  const submittedWriteOffs = [];
  let stopWorker = false;
  let workerLoop;
  let browser;

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-e2e-pass" }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get("set-cookie").split(";")[0];

    const connRes = await fetch(`${baseUrl}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    const conn = await connRes.json();
    const workerHeaders = { Authorization: `Bearer ${conn.token}`, "Content-Type": "application/json" };

    workerLoop = (async () => {
      while (!stopWorker) {
        try {
          const poll = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=36`, {
            headers: { Authorization: `Bearer ${conn.token}` },
          });
          if (!poll.ok) { await new Promise((r) => setTimeout(r, 30)); continue; }
          const data = await poll.json();
          const job = data.stockRequest || data.request;
          if (!job) continue;

          const opts = job.options || {};
          const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };

          if (opts.productCard) {
            body.productCard = {
              id: prodId,
              view: opts.productCard.view,
              data: {
                name: "Колодки тормозные Miles E500100",
                article: "E500100",
                brand: "Miles",
                category: "Тормоза",
                unit: "шт",
                stock: 5,
                stockDetails: { original: 5, replacements: [] },
                image: null,
                incoming: { original: 0, replacement: 0 },
                monthlySales: [],
                average: 0,
                recommendation: 0,
                canEditProduct: true,
                canEditReplacements: true,
                period: { from: "2026-11-01", to: "2026-12-12" },
                prices: [],
                oem: [],
                applicability: [],
                replacements: [],
              },
            };
          } else if (opts.productEdit?.action === "writeOffContext") {
            const orderItems = scenario === "single"
              ? [{
                  orderId: orderId1,
                  orderLabel: "Заказ-наряд НФ-000210 от 12.12.2026",
                  counterpartyName: "Иванов Иван",
                  supplierOrderLabel: "Заказ поставщику ЗП-101 от 10.12.2026",
                  hasSupplierOrder: true,
                  orderQuantity: 2,
                }]
              : [
                  {
                    orderId: orderId1,
                    orderLabel: "Заказ-наряд НФ-000210 от 12.12.2026",
                    counterpartyName: "Иванов Иван",
                    supplierOrderLabel: "Заказ поставщику ЗП-101 от 10.12.2026",
                    hasSupplierOrder: true,
                    orderQuantity: 2,
                  },
                  {
                    orderId: orderId2,
                    orderLabel: "Заказ покупателя НФ-000215 от 12.12.2026",
                    counterpartyName: "ООО Автопарк",
                    supplierOrderLabel: "Со склада",
                    hasSupplierOrder: false,
                    orderQuantity: 2,
                  },
                ];
            body.productEdit = {
              action: "writeOffContext",
              productId: prodId,
              ok: true,
              product: {
                id: prodId,
                name: "Колодки тормозные Miles E500100",
                article: "E500100",
                brand: "Miles",
                unit: "шт",
                integerOnly: true,
                canWriteOff: true,
              },
              locations: [sampleLocation],
              reasons: [{ id: reasonId, name: "Брак", requiresSupplier: false }],
              defaultReasonId: reasonId,
              suppliers: [],
              orderItems,
            };
          } else if (opts.productEdit?.action === "writeOffProduct") {
            submittedWriteOffs.push(opts.productEdit);
            const updatedOrders = (opts.productEdit.orderRemovals || []).map((item) => ({
              orderId: item.orderId,
              orderLabel: item.orderId === orderId1
                ? "Заказ-наряд НФ-000210 от 12.12.2026"
                : "Заказ покупателя НФ-000215 от 12.12.2026",
            }));
            body.productEdit = {
              action: "writeOffProduct",
              productId: prodId,
              ok: true,
              documentNumber: "НФ-000301",
              quantity: opts.productEdit.quantity,
              reasonName: "Брак",
              organizationName: "ИП Кивасёв",
              warehouseName: "Основной склад",
              updatedOrders,
              orderErrors: [],
              replacements: [],
              stock: Math.max(0, 5 - opts.productEdit.quantity),
              stockDetails: { original: Math.max(0, 5 - opts.productEdit.quantity), replacements: [] },
            };
          } else {
            body.products = [{
              id: prodId,
              name: "Колодки тормозные Miles E500100",
              article: "E500100",
              quantity: 5,
              incoming: { original: 0, replacement: 0 },
              stockDetails: { original: 5, replacements: [] },
            }];
            body.totalCount = 1;
            body.priceTypes = [];
            if (opts.navigation) body.navigation = { categories: [], groups: [], oemBrands: [] };
          }

          await fetch(`${baseUrl}/api/integration/1c/nomenclature/stock-results`, {
            method: "POST",
            headers: workerHeaders,
            body: JSON.stringify(body),
          });
        } catch {
          if (stopWorker) break;
          await new Promise((r) => setTimeout(r, 30));
        }
      }
    })();

    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const browserLogin = await context.request.post(`${baseUrl}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-e2e-pass" },
    });
    assert.equal(browserLogin.status(), 200);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(String(err)));

    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.locator("#nomenclature-function-tab").waitFor({ state: "visible" });
    await page.locator("#nomenclature-function-tab").click();

    const rowBtn = page.locator("#nomenclature-stock-rows button.product-card-link").first();
    await rowBtn.waitFor({ state: "visible" });
    await rowBtn.click();

    const card = page.locator("dialog.product-card");
    await card.waitFor({ state: "visible" });

    // Scenario 1: Single active order -> auto-checked by default, tracks write-off qty, submits orderRemovals
    await card.locator(".product-card-writeoff-trigger").click();
    const woForm = card.locator(".product-writeoff-form");
    await woForm.waitFor({ state: "visible" });
    const ordersBlock = woForm.locator(".product-writeoff-orders");
    await ordersBlock.waitFor({ state: "visible" });

    const singleCheckbox = ordersBlock.locator("input[type='checkbox']").first();
    const singleOrderQty = ordersBlock.locator(".product-writeoff-order-qty-input").first();
    assert.equal(await singleCheckbox.isChecked(), true, "Single active order must be checked by default like in 1C");
    assert.equal(await singleOrderQty.inputValue(), "1");
    assert.match(await woForm.locator("button[type='submit']").textContent(), /убрать из заказа/);

    // Increase write-off qty from 1 to 2 -> single auto-selected order tracks to 2
    await woForm.locator(".product-split-step").last().click();
    assert.equal(await singleOrderQty.inputValue(), "2");
    assert.match(await ordersBlock.locator(".product-writeoff-orders-badge").textContent(), /2 шт из 2 шт/);

    await woForm.locator("button[type='submit']").click();
    await card.locator(".product-card-toolbar").waitFor({ state: "visible" });
    assert.equal(submittedWriteOffs.length, 1);
    assert.deepEqual(submittedWriteOffs[0].orderRemovals, [{ orderId: orderId1, quantity: 2 }]);
    const cardNotice = await card.locator(".product-card-replacements-notice").textContent();
    assert.match(cardNotice, /Убрано из заказа: Заказ-наряд НФ-000210/);

    // Scenario 2: Multiple active orders -> unchecked by default, enforces write-off qty budget, works on mobile width
    scenario = "multiple";
    await page.setViewportSize({ width: 390, height: 844 });
    await card.locator(".product-card-writeoff-trigger").click();
    await woForm.waitFor({ state: "visible" });
    const checkboxes = ordersBlock.locator("input[type='checkbox']");
    assert.equal(await checkboxes.count(), 2);
    assert.equal(await checkboxes.nth(0).isChecked(), false, "Multiple orders must start unchecked like in 1C");
    assert.equal(await checkboxes.nth(1).isChecked(), false);
    assert.equal(await ordersBlock.locator(".product-writeoff-orders-unchecked").isVisible(), true);

    // Check first order with write-off qty=1 -> allocates 1
    await checkboxes.nth(0).check();
    assert.equal(await ordersBlock.locator(".product-writeoff-order-qty-input").nth(0).inputValue(), "1");

    // Try checking second order while write-off qty=1 -> must reject and stay unchecked
    await checkboxes.nth(1).click();
    assert.equal(await checkboxes.nth(1).isChecked(), false);
    assert.match(await woForm.locator(".product-card-replacements-error").textContent(), /уже распределено всё списываемое количество/);

    // Increase write-off qty to 2 -> now checking second order allocates 1
    await woForm.locator(".product-split-step").last().click();
    await checkboxes.nth(1).check();
    assert.equal(await checkboxes.nth(1).isChecked(), true);
    assert.equal(await ordersBlock.locator(".product-writeoff-order-qty-input").nth(1).inputValue(), "1");
    assert.match(await woForm.locator("button[type='submit']").textContent(), /убрать из 2 заказов/);

    // Verify no horizontal overflow on 390px mobile viewport
    const overflow = await card.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, `Expected no horizontal overflow on mobile write-off form, got ${overflow}px`);

    await woForm.locator("button[type='submit']").click();
    await card.locator(".product-card-toolbar").waitFor({ state: "visible" });
    assert.equal(submittedWriteOffs.length, 2);
    assert.deepEqual(submittedWriteOffs[1].orderRemovals, [
      { orderId: orderId1, quantity: 1 },
      { orderId: orderId2, quantity: 1 },
    ]);
    assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join("; ")}`);
  } finally {
    stopWorker = true;
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await workerLoop?.catch(() => {});
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
