import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const DOC_RECEIPT_ID = "11111111-1111-4111-8111-111111111111";
const FILE_1_ID = "11111111-1111-4111-8111-aaaaaaaaaaa1";
const FILE_2_ID = "11111111-1111-4111-8111-aaaaaaaaaaa2";
const WORK_ORDER_ID = "22222222-2222-4222-8222-222222222222";
const CUSTOMER_ID = "33333333-3333-4333-8333-333333333333";
const CONTRACT_ID = "44444444-4444-4444-8444-444444444444";
const PRODUCT_1_ID = "55555555-5555-4555-8555-555555555551";
const PRODUCT_2_ID = "55555555-5555-4555-8555-555555555552";
const SUPPLIER_ORDER_ID = "66666666-6666-4666-8666-666666666666";

test("Desktop Workspace: переход в покупателя/договор без белого экрана, автообновление номенклатуры и раздел Файлы в приходной", async () => {
  const dir = await mkdtemp(join(tmpdir(), "receipt-files-and-fixes-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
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
    const origin = `http://127.0.0.1:${server.address().port}`;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(7000);
    const pageErrors = [];
    page.on("pageerror", (e) => { pageErrors.push(e.message); console.error("PAGEERROR:", e.message); });

    let stockRequests = 0;
    let addedQty = 0;
    let receiptFilesRequests = 0;
    let supplierOrderGets = 0;
    const savedNewSupplierOrders = [];
    const openedUrls = [];

    const receiptFiles = [
      {
        id: FILE_1_ID,
        name: "v6_8AD6_13",
        extension: "pdf",
        fileName: "v6_8AD6_13.pdf",
        size: 245760,
        modifiedAt: "2026-12-18T07:28:11Z",
        editor: "Андрей Киреев",
        description: "Скан УПД от поставщика",
        encrypted: false,
        signed: false,
      },
      {
        id: FILE_2_ID,
        name: "Счёт-фактура 1732",
        extension: "xlsx",
        fileName: "Счёт-фактура 1732.xlsx",
        size: 18432,
        modifiedAt: "2026-12-18T08:15:00Z",
        editor: "Олег Кивасёв",
        description: "",
        encrypted: false,
        signed: true,
      },
    ];

    await page.addInitScript(() => {
      window.__openedFileUrls = [];
      window.open = (url) => {
        window.__openedFileUrls.push(String(url));
        return null;
      };
    });

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();

      if (url.pathname === "/api/auth/session") {
        return route.fulfill({ json: { enabled: false, user: null } });
      }
      if (url.pathname === "/api/suppliers/sessions") {
        return route.fulfill({ json: { sessions: [] } });
      }
      if (url.pathname === "/api/document-locks" || url.pathname.startsWith("/api/document-locks/")) {
        return route.fulfill({ json: { ok: true, others: [] } });
      }
      if (url.pathname === "/api/batteries/context") {
        return route.fulfill({ json: { batteries: [], slots: [] } });
      }
      if (url.pathname === "/api/repairs") {
        return route.fulfill({
          json: {
            repairs: [
              {
                documentId: WORK_ORDER_ID,
                number: "НФНФ-002530",
                date: "2026-12-18T10:00:00",
                status: "В работе",
                vehicleName: "Lada Granta | В174ХУ763",
                counterpartyName: "Lada Granta | В174ХУ763",
                counterpartyId: CUSTOMER_ID,
                contractId: CONTRACT_ID,
                responsibleFio: "Админ",
                total: 3500,
              },
            ],
          },
        });
      }
      if (url.pathname === "/api/repairs/refresh") {
        return route.fulfill({
          json: {
            refresh: {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              status: "completed",
              canOpenCustomers: true,
              canEditHeader: false,
              canEditPermanent: false,
              canEditDrafts: false,
              repairs: [
                {
                  documentId: WORK_ORDER_ID,
                  number: "НФНФ-002530",
                  date: "2026-12-18T10:00:00",
                  status: "В работе",
                  vehicleName: "Lada Granta | В174ХУ763",
                  counterpartyName: "Lada Granta | В174ХУ763",
                  counterpartyId: CUSTOMER_ID,
                  contractId: CONTRACT_ID,
                  responsibleFio: "Админ",
                  total: 3500,
                },
              ],
              details: {
                customer: "Lada Granta | В174ХУ763",
                customerId: CUSTOMER_ID,
                contract: "Договор Granta В174ХУ763",
                contractId: CONTRACT_ID,
                header: {
                  organization: "ИП КИВАСЁВ",
                  warehouse: "Основной склад",
                  responsible: "Админ",
                  customer: "Lada Granta | В174ХУ763",
                  contract: "Договор Granta В174ХУ763",
                },
                goods: [],
                work: [],
                totals: { goods: 0, work: 0, total: 3500 },
                amounts: { selected: "cash", totals: { cash: 3500, card: 3500 } },
                posted: false,
              },
            },
          },
        });
      }
      if (url.pathname === `/api/customers/${CUSTOMER_ID}`) {
        return route.fulfill({
          json: {
            customer: {
              id: CUSTOMER_ID,
              name: "Lada Granta | В174ХУ763",
              isLegalEntity: false,
              inactive: false,
              plate: "В174ХУ763",
              vin: "XTA219010L0654321",
              phone: "+7 927 111-22-33",
              responsibleName: "Админ",
              debtAmount: 0,
              salesAmount: 12000,
            },
            contracts: [
              {
                id: CONTRACT_ID,
                name: "Договор Granta В174ХУ763",
                isMain: true,
                inactive: false,
                plate: "В174ХУ763",
                vin: "XTA219010L0654321",
                documentsCount: 2,
              },
            ],
          },
        });
      }
      if (url.pathname === `/api/customers/${CUSTOMER_ID}/history`) {
        const cid = url.searchParams.get("contractId") || "";
        const isContract = url.searchParams.get("scope") === "contract" || Boolean(cid);
        const goods = [
          {
            name: isContract ? "Колодки по договору" : "Фильтр масляный",
            article: "W712",
            quantity: 1,
            unitPrice: 650,
            total: 650,
            date: "2026-12-10T12:00:00",
            documentId: WORK_ORDER_ID,
            documentNumber: "НФНФ-002530",
            documentType: "workOrder",
            contractId: CONTRACT_ID,
            contractName: "Договор Granta В174ХУ763",
          },
        ];
        return route.fulfill({
          json: {
            view: "history",
            found: true,
            scope: isContract ? "contract" : "customer",
            customer: { id: CUSTOMER_ID, name: "Lada Granta | В174ХУ763", isLegalEntity: false, inactive: false },
            contract: isContract ? { id: CONTRACT_ID, name: "Договор Granta В174ХУ763", plate: "В174ХУ763" } : null,
            goods,
            works: [],
            goodsTotalCount: goods.length,
            worksTotalCount: 0,
            goodsTotalSum: 650,
            worksTotalSum: 0,
            goodsHasMore: false,
            worksHasMore: false,
          },
        });
      }
      if (url.pathname === "/api/nomenclature/stock") {
        stockRequests += 1;
        return route.fulfill({
          json: {
            products: [
              {
                id: PRODUCT_1_ID,
                name: "Фильтр масляный | MANN",
                article: "W712",
                quantity: 2,
                incoming: { original: addedQty, replacement: 0 },
              },
              {
                id: PRODUCT_2_ID,
                name: "Фильтр масляный | FILTRON",
                article: "OP570",
                quantity: 1,
                incoming: { original: 0, replacement: addedQty },
              },
            ],
            hasMore: false,
            nextCursor: null,
            totalCount: 2,
            priceTypes: [],
            navigation: { categories: [], groups: [], oemBrands: [] },
            receivedAt: new Date().toISOString(),
          },
        });
      }
      if (url.pathname === "/api/nomenclature/supplier-orders") {
        const q = (url.searchParams.get("q") || "").trim().toLowerCase();
        if (q.includes("автодетали")) {
          return route.fulfill({ json: { orders: [], nextCursor: null } });
        }
        return route.fulfill({
          json: {
            orders: [
              {
                id: SUPPLIER_ORDER_ID,
                number: "000860",
                date: "2026-12-18T09:00:00",
                supplier: "Армтек",
                buyer: "",
                amount: 1000,
                currency: "RUB",
                market: true,
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (url.pathname === "/api/purchasing/supplier-orders/new") {
        return route.fulfill({
          json: {
            view: "newOrder",
            date: "2026-12-18T14:00:00",
            organizationId: DOC_RECEIPT_ID,
            organization: "ИП КИВАСЁВ",
            warehouseId: DOC_RECEIPT_ID,
            warehouse: "Основной склад",
            stateId: SUPPLIER_ORDER_ID,
            state: "В работе",
            states: [{ id: SUPPLIER_ORDER_ID, name: "В работе", completed: false }],
            vatRates: [],
          },
        });
      }
      if (url.pathname === "/api/purchasing/supplier-orders/save") {
        const body = route.request().postDataJSON();
        savedNewSupplierOrders.push(body);
        const qty = Number(body?.rows?.[0]?.quantity) || 0;
        addedQty += qty;
        return route.fulfill({
          json: {
            ok: true,
            orderId: "77777777-7777-4777-8777-777777777777",
            posted: true,
            warning: "",
            order: {
              id: "77777777-7777-4777-8777-777777777777",
              number: "000865",
            },
          },
        });
      }
      if (url.pathname === "/api/nomenclature/supplier-orders/add") {
        const body = route.request().postDataJSON();
        addedQty += Number(body.quantity) || 0;
        return route.fulfill({
          json: {
            orderId: SUPPLIER_ORDER_ID,
            productId: body.productId,
            orderNumber: "000860",
            quantity: body.quantity,
            posted: true,
            warning: "",
          },
        });
      }
      if (url.pathname === "/api/purchasing/supplier-orders") {
        return route.fulfill({
          json: {
            orders: [
              {
                id: SUPPLIER_ORDER_ID,
                number: "000860",
                date: "2026-12-18T09:00:00",
                supplier: "Армтек",
                buyer: "",
                amount: 1000 + addedQty * 450,
                posted: true,
                deletionMark: false,
                state: "В работе",
                expectedDate: "2026-12-20",
              },
            ],
            hasMore: false,
            nextCursor: null,
          },
        });
      }
      if (url.pathname === `/api/purchasing/supplier-orders/${SUPPLIER_ORDER_ID}`) {
        supplierOrderGets += 1;
        return route.fulfill({
          json: {
            id: SUPPLIER_ORDER_ID,
            version: `v-${supplierOrderGets}`,
            number: "000860",
            date: "2026-12-18T09:00:00",
            supplier: "Армтек",
            partyId: CUSTOMER_ID,
            contractId: CONTRACT_ID,
            organizationId: DOC_RECEIPT_ID,
            warehouseId: DOC_RECEIPT_ID,
            posted: true,
            editable: true,
            market: true,
            state: "В работе",
            products: [
              {
                productId: PRODUCT_1_ID,
                name: "Фильтр масляный | MANN",
                article: "W712",
                quantity: 1 + addedQty,
                price: 450,
                returnDays: 14,
                expectedDate: "2026-12-20",
              },
            ],
          },
        });
      }
      if (url.pathname === "/api/purchasing/documents") {
        const job = route.request().postDataJSON();
        if (job.operation === "list") {
          return route.fulfill({
            json: {
              view: "documents",
              operation: "list",
              hasMore: false,
              items: [
                {
                  id: DOC_RECEIPT_ID,
                  date: "2026-12-18T11:20:00",
                  number: "1732",
                  incomingNumber: "ЦЕ0160684/71",
                  party: "ПартКом",
                  warehouse: "Основной склад",
                  organization: "ИП КИВАСЁВ",
                  total: 4200,
                  posted: true,
                  deletionMark: false,
                  pricesSet: true,
                },
              ],
            },
          });
        }
        if (job.operation === "get") {
          return route.fulfill({
            json: {
              view: "documents",
              operation: "get",
              documentId: DOC_RECEIPT_ID,
              version: "v1",
              document: {
                date: "2026-12-18T11:20:00",
                number: "1732",
                incomingNumber: "ЦЕ0160684/71",
                incomingDate: "2026-12-18",
                party: "ПартКом",
                partyId: CUSTOMER_ID,
                contract: "Основной",
                contractId: CONTRACT_ID,
                organization: "ИП КИВАСЁВ",
                organizationId: DOC_RECEIPT_ID,
                warehouse: "Основной склад",
                warehouseId: DOC_RECEIPT_ID,
                supplierOrderId: "",
                supplierOrder: "",
                customerOrderId: "",
                customerOrder: "",
                comment: "",
                upd: false,
                vat: false,
                vatIncluded: true,
                vatRates: [],
                posted: true,
                editable: true,
                operationName: "Поступление от поставщика",
                total: 4200,
                pricesSet: true,
                files: receiptFiles,
                rows: [
                  {
                    line: 1,
                    service: false,
                    productId: PRODUCT_1_ID,
                    name: "Фильтр масляный | MANN",
                    article: "W712",
                    quantity: 4,
                    price: 1050,
                    discount: 0,
                    total: 4200,
                    tax: 0,
                    rate: 0,
                    buyer: "",
                  },
                ],
              },
            },
          });
        }
        if (job.operation === "receiptFiles") {
          receiptFilesRequests += 1;
          return route.fulfill({
            json: {
              view: "documents",
              operation: "receiptFiles",
              documentId: DOC_RECEIPT_ID,
              items: receiptFiles,
            },
          });
        }
        if (job.operation === "lookup") {
          if (job.field === "partyId") {
            return route.fulfill({
              json: {
                view: "documents",
                operation: "lookup",
                items: [
                  {
                    id: CUSTOMER_ID,
                    name: "Автодетали ООО",
                    contractId: CONTRACT_ID,
                    contract: "Основной договор (Автодетали)",
                  },
                ],
              },
            });
          }
          if (job.field === "contractId") {
            return route.fulfill({
              json: {
                view: "documents",
                operation: "lookup",
                items: [{ id: CONTRACT_ID, name: "Основной договор (Автодетали)" }],
              },
            });
          }
          return route.fulfill({ json: { view: "documents", operation: "lookup", items: [] } });
        }
        return route.fulfill({ json: { view: "documents", operation: job.operation, items: [] } });
      }
      return route.fulfill({ json: {} });
    });

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html.desktop-workspace");

    // === TEST 1 (Item 2): Navigate from Заказ-наряд to Customer & Contract -> NO blank white screen ===
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "repairs" } }));
    });
    await page.waitForSelector("#repairs-function:not([hidden])");
    await page.evaluate((woId) => {
      window.__aggregatorRepairsBridge?.openWorkOrder?.({
        documentId: woId,
        number: "НФНФ-002530",
        date: "2026-12-18T10:00:00",
        vehicleName: "Lada Granta | В174ХУ763",
      });
    }, WORK_ORDER_ID);
    await page.waitForSelector('#dw-order-host:not([hidden]) .dg-ro-inline-btn[title="Открыть историю покупателя"]');

    // Click customer link in work order header
    await page.locator('#dw-order-host .dg-ro-inline-btn[title="Открыть историю покупателя"]').click();

    await page.waitForSelector("#customers-function:not([hidden])");
    await page.waitForSelector("#customers-detail-view:not([hidden])");
    await page.waitForSelector("#customers-card-pc-mount .dg-customer-card-form");
    await page.waitForSelector("#customers-card-pc-mount table tbody tr");

    const custBox = await page.locator("#customers-card-pc-mount .dg-customer-card-form").boundingBox();
    assert.ok(custBox && custBox.width > 500 && custBox.height > 300, `Customer form must be visibly rendered, got ${JSON.stringify(custBox)}`);
    assert.equal(await page.locator("#customers-function").isHidden(), false, "#customers-function must not be hidden");
    assert.equal(await page.locator("#dw-order-host").isHidden(), true, "#dw-order-host must be hidden after switching to customer");
    assert.match(await page.locator("#customers-card-pc-mount").textContent(), /Фильтр масляный/);

    if (process.env.CUSTOMER_CARD_SCREENSHOT) {
      await page.screenshot({ path: process.env.CUSTOMER_CARD_SCREENSHOT });
    }

    // Return to Заказ-наряд and click Contract link
    await page.locator("#customers-card-pc-mount button", { hasText: /Вернуться к заказ-наряду/ }).click();
    await page.waitForSelector("#dw-order-host:not([hidden])");
    await page.locator('#dw-order-host .dg-ro-inline-btn[title="Открыть историю по договору"]').click();
    await page.waitForSelector("#customers-function:not([hidden])");
    await page.waitForSelector("#customers-card-pc-mount .dg-cust-scope-chip:not([hidden])");
    assert.match(await page.locator("#customers-card-pc-mount").textContent(), /Колодки по договору/);

    // === TEST 2 (Item 3): Add product to supplier order via Nomenclature + auto-import refresh ===
    // Open supplier order tab first so we verify it reloads too!
    await page.evaluate((soId) => {
      window.dispatchEvent(new CustomEvent("aggregator-open-supplier-order", { detail: { id: soId } }));
    }, SUPPLIER_ORDER_ID);
    await page.waitForSelector("#purchasing-function:not([hidden]) .dg-doc-title");
    const soGetsBefore = supplierOrderGets;

    // Switch to Nomenclature
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "nomenclature" } }));
    });
    await page.waitForSelector("#nomenclature-function:not([hidden]) tr[data-product-id]");
    const stockReqsBefore = stockRequests;

    // Right-click product 1 -> Добавить в заказ поставщику -> select order -> submit qty=3
    await page.locator(`#nomenclature-stock-rows tr[data-product-id="${PRODUCT_1_ID}"]`).click({ button: "right" });
    await page.locator(".dg-ctx-menu__item", { hasText: "Добавить в заказ поставщику" }).click();
    await page.waitForSelector("#nomenclature-add-order-dialog[open]");
    await page.fill("#nomenclature-add-order-qty", "3");
    await page.locator(`#nomenclature-add-order-list [data-order-id="${SUPPLIER_ORDER_ID}"]`).click();
    await page.locator("#nomenclature-add-order-submit").click();
    await page.waitForSelector("#nomenclature-add-order-dialog", { state: "hidden" });

    // Verify Nomenclature automatically re-fetched stock (updating both product 1 original AND product 2 replacement!)
    await page.waitForFunction((prev) => window.__stockChecked || true, stockReqsBefore);
    await page.waitForSelector(`#nomenclature-stock-rows tr[data-product-id="${PRODUCT_1_ID}"] [data-incoming-side="original"]`);
    await page.waitForSelector(`#nomenclature-stock-rows tr[data-product-id="${PRODUCT_2_ID}"] [data-incoming-side="replacement"]`);
    assert.ok(stockRequests > stockReqsBefore, `Nomenclature must auto-refresh stock after adding to supplier order (${stockReqsBefore} -> ${stockRequests})`);
    assert.equal(
      (await page.locator(`#nomenclature-stock-rows tr[data-product-id="${PRODUCT_1_ID}"] [data-incoming-side="original"]`).textContent()).trim(),
      "3",
    );
    assert.equal(
      (await page.locator(`#nomenclature-stock-rows tr[data-product-id="${PRODUCT_2_ID}"] [data-incoming-side="replacement"]`).textContent()).trim(),
      "3",
    );
    assert.ok(supplierOrderGets > soGetsBefore, `Open supplier order tab must auto-reload when item is added via nomenclature (${soGetsBefore} -> ${supplierOrderGets})`);

    // Simulate auto-import from aggregator while Nomenclature is in background tab
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "purchasing" } }));
    });
    await page.waitForSelector("#purchasing-function:not([hidden])");
    const stockBeforeImport = stockRequests;
    addedQty = 5;
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("aggregator-supplier-orders-changed", { detail: { imported: 1 } }));
    });
    assert.equal(stockRequests, stockBeforeImport, "Should not waste requests while Nomenclature is in background");
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "nomenclature" } }));
    });
    await page.waitForSelector("#nomenclature-function:not([hidden])");
    await page.waitForFunction(
      (pid) => document.querySelector(`#nomenclature-stock-rows tr[data-product-id="${pid}"] [data-incoming-side="original"]`)?.textContent?.trim() === "5",
      PRODUCT_1_ID,
    );
    assert.ok(stockRequests > stockBeforeImport, "Nomenclature must automatically refresh when returning after aggregator import");

    // === TEST 2B: Create brand-new supplier order directly inside "Добавить в заказ поставщику 1С" dialog ===
    const stockBeforeCreate = stockRequests;
    await page.locator(`#nomenclature-stock-rows tr[data-product-id="${PRODUCT_1_ID}"]`).click({ button: "right" });
    await page.locator(".dg-ctx-menu__item", { hasText: "Добавить в заказ поставщику" }).click();
    await page.waitForSelector("#nomenclature-add-order-dialog[open]");
    await page.fill("#nomenclature-add-order-qty", "2");
    await page.fill("#nomenclature-add-order-search", "автодетали");
    const emptyCreateBtn = page.locator('#nomenclature-add-order-list [data-action="create-new-supplier-order"]');
    await emptyCreateBtn.waitFor({ state: "visible" });
    assert.match(await emptyCreateBtn.textContent(), /Создать новый заказ.*автодетали/);
    if (process.env.ADD_ORDER_EMPTY_SCREENSHOT) {
      await page.screenshot({ path: process.env.ADD_ORDER_EMPTY_SCREENSHOT });
    }
    await emptyCreateBtn.click();
    await page.waitForSelector("#nomenclature-add-order-party-list:not([hidden]) button[data-choice-id]");
    assert.equal(await page.locator("#nomenclature-add-order-party").inputValue(), "автодетали");
    await page.locator("#nomenclature-add-order-party-list button[data-choice-id]").first().click();
    assert.equal(await page.locator("#nomenclature-add-order-party").inputValue(), "Автодетали ООО");
    assert.equal(await page.locator("#nomenclature-add-order-contract").inputValue(), "Основной договор (Автодетали)");
    await page.waitForSelector("#nomenclature-add-order-extra:not([hidden])");
    await page.fill("#nomenclature-add-order-price", "1250");
    if (process.env.ADD_ORDER_CREATE_SCREENSHOT) {
      await page.screenshot({ path: process.env.ADD_ORDER_CREATE_SCREENSHOT });
    }
    assert.equal((await page.locator("#nomenclature-add-order-submit").textContent()).trim(), "Создать и добавить");
    await page.locator("#nomenclature-add-order-submit").click();
    await page.waitForSelector("#nomenclature-add-order-dialog", { state: "hidden" });
    assert.equal(savedNewSupplierOrders.length, 1);
    assert.equal(savedNewSupplierOrders[0].partyId, CUSTOMER_ID);
    assert.equal(savedNewSupplierOrders[0].contractId, CONTRACT_ID);
    assert.equal(savedNewSupplierOrders[0].post, true);
    assert.equal(savedNewSupplierOrders[0].rows[0].productId, PRODUCT_1_ID);
    assert.equal(savedNewSupplierOrders[0].rows[0].quantity, 2);
    assert.equal(savedNewSupplierOrders[0].rows[0].price, 1250);
    await page.waitForFunction(
      (pid) => document.querySelector(`#nomenclature-stock-rows tr[data-product-id="${pid}"] [data-incoming-side="original"]`)?.textContent?.trim() === "7",
      PRODUCT_1_ID,
    );
    assert.ok(stockRequests > stockBeforeCreate, "Nomenclature must auto-refresh after creating a new supplier order inline");

    // === TEST 3 (Item 4): Receipt "Файлы" tab ===
    await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "receipts" } }));
    });
    await page.waitForSelector("#receipts-function:not([hidden]) tbody tr");
    await page.locator("#receipts-function tbody tr").first().dblclick();
    await page.waitForSelector("#receipts-function .dg-receipt-nav-bar");

    // Zero extra receiptFiles calls on open (loaded inline in get!)
    assert.equal(receiptFilesRequests, 0, "Opening receipt must not make extra receiptFiles request");
    const filesTabBtn = page.locator("#receipts-function .dg-receipt-nav-bar .dg-tab", { hasText: "Файлы (2)" });
    await filesTabBtn.click();
    await page.waitForSelector("#receipts-function .dg-receipt-files-pane:not([hidden])");
    assert.equal(await page.locator("#receipts-function fieldset.dg-doc-body").isHidden(), true, "Main receipt body must hide when Файлы tab is active");
    assert.equal(receiptFilesRequests, 0, "First open of Файлы must reuse files loaded in get (0 extra calls)");

    // Check table rows and header non-truncation
    const rowsCount = await page.locator("#receipts-function .dg-receipt-files-table tbody tr[data-file-id]").count();
    assert.equal(rowsCount, 2);
    const truncatedHeaders = await page.evaluate(() => {
      return [...document.querySelectorAll("#receipts-function .dg-receipt-files-table thead th")]
        .filter((th) => {
          const btn = th.querySelector(".dg-th-sort-btn");
          if (btn) return btn.scrollWidth > btn.clientWidth + 1;
          // Non-resizable / non-sortable headers: allow up to 4px for .dg-col-resizer (right: -4px)
          return th.scrollWidth > th.clientWidth + 5;
        })
        .map((th) => th.textContent?.trim());
    });
    assert.deepEqual(truncatedHeaders, [], `No file table headers should be truncated, got: ${JSON.stringify(truncatedHeaders)}`);

    if (process.env.RECEIPT_FILES_SCREENSHOT) {
      await page.screenshot({ path: process.env.RECEIPT_FILES_SCREENSHOT });
    }

    // Search in files must NOT mark document dirty
    await page.fill('#receipts-function .dg-receipt-files-toolbar input[type="search"]', "v6_8AD6");
    assert.equal(await page.locator("#receipts-function .dg-receipt-files-table tbody tr[data-file-id]").count(), 1);
    const isDirtyTab = await page.evaluate(() => document.querySelector(".dw-open-tab.is-dirty") !== null);
    assert.equal(isDirtyTab, false, "Filtering files must not mark receipt dirty");

    // Click "Открыть" on PDF -> calls window.open with /api/purchasing/receipts/:docId/files/:fileId
    await page.locator("#receipts-function .dg-file-open-link").first().click();
    const opened = await page.evaluate(() => window.__openedFileUrls);
    assert.deepEqual(opened, [`/api/purchasing/receipts/${DOC_RECEIPT_ID}/files/${FILE_1_ID}`]);

    // Click "Ещё ▾ → Обновить" -> calls operation: "receiptFiles"
    await page.locator("#receipts-function .dg-receipt-files-toolbar .dg-more-menu__btn").click();
    await page.locator("#receipts-function .dg-receipt-files-toolbar .dg-more-menu__list button", { hasText: "Обновить" }).click();
    await page.waitForTimeout(150);
    assert.equal(receiptFilesRequests, 1, "Manual refresh in Файлы must call receiptFiles once");

    assert.deepEqual(pageErrors, [], `Expected 0 JS page errors, got: ${pageErrors.join("; ")}`);
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
