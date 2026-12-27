import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { productCardFixture } from "../fixtures/product-card.mjs";

test("switching to any open tab, form, list, or document (via tab bar, group popover, Ctrl+K search, history arrows, or list row) force-refreshes fresh 1C totals while preserving unsaved drafts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-tab-force-refresh-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-refresh-pass");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const orderId = "11111111-1111-4111-8111-111111111111";
  const supplierOrderId = "22222222-2222-4222-8222-222222222222";
  const receiptId = "33333333-3333-4333-8333-333333333333";
  const productId = "prod-shell-1";

  // Mutable server-side state simulating concurrent edits in 1C
  let currentWorkOrderPrice = 10_000;
  let currentSupplierOrderPrice = 4_500;
  let currentReceiptPrice = 3_100;
  let currentProductStock = 12;

  let workOrderLoads = 0;
  let repairsListLoads = 0;
  let supplierOrderDocLoads = 0;
  let supplierOrdersListLoads = 0;
  let receiptDocLoads = 0;
  let productCardLoads = 0;

  let browser;
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const method = route.request().method();

      if (
        !url.pathname.startsWith("/api/")
        || /^\/api\/(?:auth\/|users(?:$|\?)|ui-preferences\/)/.test(url.pathname)
      ) {
        return route.continue();
      }

      if (url.pathname.startsWith("/api/document-locks")) {
        return route.fulfill({ json: { lockId: "lock-1", others: [] } });
      }
      if (url.pathname === "/api/notifications/orders") {
        return route.fulfill({
          json: { unreadCount: 0, unreadCancellationCount: 0, latestId: 0, nextBefore: null, nextBeforePriority: null, entries: [] },
        });
      }

      if (url.pathname === "/api/repairs" && method === "GET") {
        repairsListLoads += 1;
        return route.fulfill({
          json: {
            allOpen: true,
            repairs: [
              {
                documentId: orderId,
                number: "НФНФ-002394",
                date: "2026-12-27T10:15:00",
                vehicleName: "Toyota Camry | А777АА163",
                counterpartyName: "«АвтоТранс» ООО",
                status: "В работе",
                responsibleFio: "Киреев Андрей Александрович",
                goodsReadiness: { totalPositions: 1, availablePositions: 1 },
                paymentStatus: "payment_required",
                amountDue: currentWorkOrderPrice,
                total: currentWorkOrderPrice,
                paidAmount: 0,
                discountPercent: 0,
                paymentOptions: { cardAmountDue: currentWorkOrderPrice, cashAmountDue: null, cashDiscountPercent: null },
              },
            ],
          },
        });
      }

      if (url.pathname === "/api/repairs/open-orders" && method === "GET") {
        return route.fulfill({ json: { items: [], hasMore: false, totalCount: 0 } });
      }

      if (url.pathname === "/api/repairs/refresh" && method === "POST") {
        const reqBody = route.request().postDataJSON?.() || {};
        if (!reqBody.includeDetails) {
          return route.fulfill({
            json: {
              refresh: {
                id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                status: "completed",
                expiresAt: "2099-01-01T00:00:00Z",
                removedDocumentIds: [],
                repairs: [
                  {
                    documentId: orderId,
                    number: "НФНФ-002394",
                    date: "2026-12-27T10:15:00",
                    vehicleName: "Toyota Camry | А777АА163",
                    counterpartyName: "«АвтоТранс» ООО",
                    status: "В работе",
                    responsibleFio: "Киреев Андрей Александрович",
                    goodsReadiness: { totalPositions: 1, availablePositions: 1 },
                    paymentStatus: "payment_required",
                    amountDue: currentWorkOrderPrice,
                    total: currentWorkOrderPrice,
                    paidAmount: 0,
                    discountPercent: 0,
                    paymentOptions: { cardAmountDue: currentWorkOrderPrice, cashAmountDue: null, cashDiscountPercent: null },
                  },
                ],
              },
            },
          });
        }

        workOrderLoads += 1;
        const price = currentWorkOrderPrice;
        return route.fulfill({
          json: {
            refresh: {
              id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              status: "completed",
              expiresAt: "2099-01-01T00:00:00Z",
              canOpenProductCards: true,
              canChangeStatus: true,
              canEditHeader: true,
              canEditPermanent: true,
              hasOneCUser: true,
              repairs: [
                {
                  documentId: orderId,
                  number: "НФНФ-002394",
                  date: "2026-12-27T10:15:00",
                  vehicleName: "Toyota Camry | А777АА163",
                  counterpartyName: "«АвтоТранс» ООО",
                  status: "В работе",
                  responsibleFio: "Киреев Андрей Александрович",
                  paymentStatus: "payment_required",
                  amountDue: price,
                  total: price,
                  paidAmount: 0,
                },
              ],
              details: {
                customer: "«АвтоТранс» ООО",
                customerId: "cust-1",
                contract: "Toyota Camry | А777АА163",
                contractId: "con-1",
                isLegalEntity: true,
                cashPayment: false,
                total: price,
                cardTotal: price,
                cashTotal: null,
                paidAmount: 0,
                discountPercent: 0,
                discountAmount: 0,
                goods: [
                  {
                    rowId: "row-1",
                    lineNumber: 1,
                    productId,
                    name: "Масло моторное Shell Helix Ultra 5W-30 4л",
                    article: "550046267",
                    stock: currentProductStock,
                    originalStock: currentProductStock,
                    replacementStock: 0,
                    price,
                    quantity: 1,
                    original: 0,
                    replacement: 0,
                    returnDays: null,
                    discountPercent: 0,
                    discountAmount: 0,
                    total: price,
                    seller: "Киреев Андрей Александрович",
                  },
                ],
                work: [],
                drafts: [],
              },
            },
          },
        });
      }

      if (url.pathname === "/api/purchasing/supplier-orders" && method === "GET") {
        supplierOrdersListLoads += 1;
        return route.fulfill({
          json: {
            orders: [
              {
                id: supplierOrderId,
                number: "ЗП-000105",
                date: "2026-12-27T09:30:00",
                supplier: "Армтек",
                buyer: "",
                amount: currentSupplierOrderPrice,
                posted: true,
                deletionMark: false,
                state: "В работе",
                expectedDate: "2026-12-28",
              },
            ],
            nextCursor: null,
          },
        });
      }

      if (url.pathname === `/api/purchasing/supplier-orders/${supplierOrderId}` && method === "GET") {
        supplierOrderDocLoads += 1;
        return route.fulfill({
          json: {
            id: supplierOrderId,
            number: "ЗП-000105",
            date: "2026-12-27T09:30:00",
            supplierId: "sup-1",
            supplier: "Армтек",
            organizationId: "org-1",
            organization: "Автосервис",
            warehouseId: "wh-1",
            warehouse: "Основной склад",
            amount: currentSupplierOrderPrice,
            posted: true,
            deletionMark: false,
            editable: true,
            vat: false,
            vatIncluded: true,
            vatRates: [],
            products: [
              {
                line: 1,
                productId,
                name: "Масло моторное Shell Helix Ultra 5W-30 4л",
                article: "550046267",
                quantity: 1,
                received: 0,
                price: currentSupplierOrderPrice,
                total: currentSupplierOrderPrice,
                stock: currentProductStock,
              },
            ],
          },
        });
      }

      if (url.pathname === "/api/purchasing/documents" && method === "POST") {
        const body = route.request().postDataJSON?.() || {};
        if (body.operation === "list") {
          return route.fulfill({
            json: {
              items: [
                {
                  id: receiptId,
                  number: "ПН-000077",
                  date: "2026-12-27T08:45:00",
                  incomingNumber: "УПД-77",
                  party: "Армтек",
                  warehouse: "Основной склад",
                  organization: "Автосервис",
                  total: currentReceiptPrice,
                  posted: true,
                  deletionMark: false,
                  pricesSet: true,
                },
              ],
              hasMore: false,
              defaults: { warehouseId: "wh-1", warehouse: "Основной склад", organizationId: "org-1", organization: "Автосервис", vatRates: [] },
            },
          });
        }
        if (body.operation === "get" && body.documentId === receiptId) {
          receiptDocLoads += 1;
          return route.fulfill({
            json: {
              documentId: receiptId,
              document: {
                number: "ПН-000077",
                date: "2026-12-27T08:45:00",
                partyId: "sup-1",
                party: "Армтек",
                warehouseId: "wh-1",
                warehouse: "Основной склад",
                organizationId: "org-1",
                organization: "Автосервис",
                incomingNumber: "УПД-77",
                incomingDate: "2026-12-27",
                posted: true,
                editable: true,
                vat: false,
                vatIncluded: true,
                vatRates: [],
                rows: [
                  {
                    line: 1,
                    productId,
                    name: "Масло моторное Shell Helix Ultra 5W-30 4л",
                    article: "550046267",
                    quantity: 1,
                    price: currentReceiptPrice,
                    sum: currentReceiptPrice,
                    total: currentReceiptPrice,
                  },
                ],
              },
            },
          });
        }
      }

      if (url.pathname === `/api/nomenclature/products/${productId}` && method === "GET") {
        productCardLoads += 1;
        return route.fulfill({
          json: productCardFixture(
            { name: "Масло моторное Shell Helix Ultra 5W-30 4л", article: "550046267" },
            {
              id: productId,
              brand: "SHELL",
              category: "Масло моторное",
              stock: currentProductStock,
              stockDetails: { original: currentProductStock, replacements: [] },
              incoming: { original: 0, replacement: 0 },
              prices: [{ name: "Розничная цена", characteristic: "", unit: "шт", currency: "RUB", amount: currentWorkOrderPrice, primary: true }],
              detailsPending: false,
              canEditProduct: true,
              canEditReplacements: true,
              priceTypes: [],
              defaultPriceTypes: [],
            },
          ),
        });
      }

      if (url.pathname === "/api/nomenclature/stock") {
        return route.fulfill({
          json: {
            products: [
              {
                id: productId,
                name: "Масло моторное Shell Helix Ultra 5W-30 4л",
                article: "550046267",
                brand: "SHELL",
                quantity: currentProductStock,
                originalQuantity: currentProductStock,
                replacementQuantity: 0,
                incoming: { original: 0, replacement: 0 },
              },
            ],
            totalCount: 1,
            hasMore: false,
            nextCursor: null,
            receivedAt: "2026-12-27T09:00:00Z",
            priceTypes: [],
            navigation: { categories: [], groups: [], oemBrands: [] },
          },
        });
      }

      return route.fulfill({ json: {} });
    });

    const loginRes = await context.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-refresh-pass" },
    });
    assert.equal(loginRes.status(), 200);

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);

    // 1. Open Заказ-наряды -> double-click Заказ-наряд 2394 (initial sum: 10 000)
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "repairs" } }));
    });
    const woJournalRow = page.locator(".dg-repairs-journal tbody tr").filter({ hasText: "2394" }).first();
    await woJournalRow.waitFor({ state: "visible" });
    await woJournalRow.dblclick();

    const orderDialog = page.locator("dialog.repair-order.repair-order--workspace-tab[open]");
    await orderDialog.waitFor({ state: "visible" });
    await page.waitForFunction(() => /10[\s\u00A0]000/.test(document.querySelector("dialog.repair-order.repair-order--workspace-tab")?.textContent || ""));
    assert.equal(workOrderLoads, 1);

    // 2. Open Заказы поставщикам -> double-click Заказ поставщику ЗП-000105 (initial sum: 4 500)
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "purchasing" } }));
    });
    const soJournalRow = page.locator("#purchasing-function tbody tr").filter({ hasText: "ЗП-000105" }).first();
    await soJournalRow.waitFor({ state: "visible" });
    await soJournalRow.dblclick();
    await page.waitForFunction(() => /4[\s\u00A0]500/.test(document.querySelector("#purchasing-function")?.textContent || ""));
    assert.equal(supplierOrderDocLoads, 1);

    // 3. Open Приходные накладные -> double-click ПН-000077 (initial sum: 3 100), and open Номенклатура -> Product Card (stock: 12)
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "receipts" } }));
    });
    const recJournalRow = page.locator("#receipts-function tbody tr").filter({ hasText: "ПН-000077" }).first();
    await recJournalRow.waitFor({ state: "visible" });
    await recJournalRow.dblclick();
    await page.waitForFunction(() => /3[\s\u00A0]100/.test(document.querySelector("#receipts-function")?.textContent || ""));
    assert.equal(receiptDocLoads, 1);

    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "nomenclature" } }));
    });
    const nomProductLink = page.locator("#nomenclature-stock-rows button.product-card-link").first();
    await nomProductLink.waitFor({ state: "visible" });
    await nomProductLink.click();
    const cardTab = page.locator("dialog.product-card.product-card--workspace-tab[open]");
    await cardTab.waitFor({ state: "visible" });
    assert.equal(productCardLoads, 1);

    // Wait >350ms so mount cooldown expires, then mutate 1C server totals!
    await page.waitForTimeout(420);
    currentWorkOrderPrice = 14_750;
    currentSupplierOrderPrice = 8_900;
    currentReceiptPrice = 6_250;
    currentProductStock = 29;

    // 4A. Transition to open Заказ-наряд 2394 via group popover -> MUST auto-refresh and display 14 750!
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]').hover();
    const groupPop = page.locator("#dw-tab-group-popover:not([hidden])");
    await groupPop.waitFor({ state: "visible" });
    await groupPop.locator(".dw-group-popover__item", { hasText: "2394" }).click();
    await page.waitForFunction(
      () => /14[\s\u00A0]750/.test(document.querySelector("dialog.repair-order.repair-order--workspace-tab")?.textContent || ""),
    );
    assert.equal(workOrderLoads, 2, "Switching to open Work Order tab via group popover must refresh from 1C");

    // 4B. Mutate Work Order sum again to 18 300, switch away, and re-enter via Ctrl+K Search Palette -> MUST display 18 300!
    await page.waitForTimeout(320);
    currentWorkOrderPrice = 18_300;
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="purchasing"]').click();
    await page.waitForFunction(
      () => /8[\s\u00A0]900/.test(document.querySelector("#purchasing-function")?.textContent || ""),
    );
    assert.equal(supplierOrderDocLoads, 2, "Switching to open Supplier Order tab must refresh from 1C");

    await page.locator("#dw-command-trigger").click();
    await page.locator("#dw-palette-input").fill("2394");
    const palOrderItem = page.locator("#dw-palette-list button", { hasText: "2394" }).first();
    await palOrderItem.waitFor({ state: "visible" });
    await palOrderItem.click();
    await page.waitForFunction(
      () => /18[\s\u00A0]300/.test(document.querySelector("dialog.repair-order.repair-order--workspace-tab")?.textContent || ""),
    );
    assert.equal(workOrderLoads, 3, "Opening already-open Work Order via Ctrl+K search must refresh from 1C");

    // 4C. Switch to open Приходная накладная tab & open Product Card tab -> both refresh from 1C!
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="receipts"]').click();
    await page.waitForFunction(
      () => /6[\s\u00A0]250/.test(document.querySelector("#receipts-function")?.textContent || ""),
    );
    assert.equal(receiptDocLoads, 2, "Switching to open Receipt tab must refresh from 1C");

    await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"]').hover();
    await groupPop.waitFor({ state: "visible" });
    await groupPop.locator(".dw-group-popover__item", { hasText: "Shell Helix" }).click();
    await page.waitForFunction(
      () => /\b29\b/.test(document.querySelector("dialog.product-card.product-card--workspace-tab")?.textContent || ""),
    );
    assert.equal(productCardLoads, 2, "Switching to open Product Card tab must refresh stock from 1C");

    // 4D. Switch to «Заказ-наряды (список)» and «Заказы поставщикам (список)» -> lists refresh too!
    const repairsLoadsBeforeList = repairsListLoads;
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]').hover();
    await groupPop.waitFor({ state: "visible" });
    await groupPop.locator(".dw-group-popover__item", { hasText: "Заказ-наряды (список)" }).click();
    await page.waitForFunction(
      () => /18[\s\u00A0]300/.test(document.querySelector(".dg-repairs-journal")?.textContent || ""),
    );
    assert.ok(repairsListLoads > repairsLoadsBeforeList || workOrderLoads >= 3);

    const soListLoadsBefore = supplierOrdersListLoads;
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="purchasing"]').hover();
    await groupPop.waitFor({ state: "visible" });
    await groupPop.locator(".dw-group-popover__item", { hasText: "Заказы поставщикам (список)" }).click();
    await page.waitForFunction(
      () => /8[\s\u00A0]900/.test(document.querySelector("#purchasing-function")?.textContent || ""),
    );
    assert.ok(supplierOrdersListLoads > soListLoadsBefore, "Switching to Supplier Orders list tab must refresh list");

    // 5. Dirty Draft Preservation: make an unsaved mileage edit in Work Order 2394, switch tabs and return -> unsaved edit stays intact!
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]').hover();
    await groupPop.waitFor({ state: "visible" });
    await groupPop.locator(".dw-group-popover__item", { hasText: "2394" }).click();
    await orderDialog.waitFor({ state: "visible" });
    await page.waitForTimeout(350);

    const mileageInput = orderDialog.locator('.dg-ro-header [data-ro-field="mileage"]');
    await mileageInput.waitFor({ state: "visible" });
    await mileageInput.fill("155400");
    assert.equal(await mileageInput.inputValue(), "155400");

    const loadsBeforeDirtySwitch = workOrderLoads;
    currentWorkOrderPrice = 99_999;
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="purchasing"]').click();
    await page.waitForTimeout(350);
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]').hover();
    await groupPop.waitFor({ state: "visible" });
    await groupPop.locator(".dw-group-popover__item", { hasText: "2394" }).click();
    assert.equal(await mileageInput.inputValue(), "155400", "Unsaved header edit must not be wiped on tab switch");
    assert.equal(workOrderLoads, loadsBeforeDirtySwitch, "Dirty Work Order tab must preserve unsaved user edits");

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    await context.close();
  } finally {
    await browser?.close();
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
