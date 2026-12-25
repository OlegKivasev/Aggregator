import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { attachPurchaseReference } from "../../src/backend/purchasing/purchase-offer.ts";
import { SqliteCartRepository } from "../../src/backend/purchasing/sqlite-cart-repository.ts";

const integration = "/api/integration/1c/nomenclature";
const password = "test-password";

const orgId = randomUUID();
const whId = randomUUID();
const cpPartkomId = randomUUID();
const productDirectId = randomUUID();
const productWithReplId = randomUUID();
const productReplTargetId = randomUUID();
const receiptClientOnlyId = randomUUID();
const receiptShopId = randomUUID();
const buyerOrderId = randomUUID();
const archiveWo1Id = randomUUID();
const archiveWo2Id = randomUUID();
const archiveWo3Id = randomUUID();

test("E2E all 6 fixes: VAZ cart match, interchangeable cart badge, direct supplier import, stock replacements hover/click, receipt Нет цен, archive payment column", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "fixes-20261216-"));
  const original = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);

  const importPrepareBodies = [];
  const importCommitBodies = [];
  const productCardHits = [];

  const application = {
    streamSearch: async () => {},
    listSupplierSessions: () => [{ supplier: "part-kom", authorized: true, lastCheckedAt: null, lastAuthorizedAt: null }],
    partKomOrderHistory: async () => ({ limited: false, orders: [] }),
    armtekOrderHistory: async () => ({ limited: false, orders: [] }),
    forumAutoOrderHistory: async () => ({ limited: false, orders: [] }),
    rosskoOrderHistory: async () => ({ limited: false, orders: [] }),
    autopiterOrderHistory: async () => ({ limited: false, orders: [] }),
    realCartOrder: {
      refresh: async (lines) => lines.map((line) => structuredClone(line)),
      choices: async () => ({
        partKom: { deliveries: [{ id: "regular", label: "Обычная доставка", type: "regular" }] },
        rossko: { deliveries: [], payments: [], companies: [] },
      }),
      prepare: async (_supplier, lines) => async () => ({
        confirmed: lines.map((line) => ({
          id: line.id,
          acceptedQuantity: line.quantity,
          orderIds: ["PK-998877"],
          partKomOrders: [
            {
              orderNumber: "PK-998877",
              quantity: line.quantity,
              status: "В работе",
              orderedAt: "2026-12-15T12:00:00",
              article: "2109-6205012-10",
              brand: "БРТ",
              title: "Уплотнитель стекла 2109",
              price: 350,
              total: 700,
              expectedDate: "2026-12-18",
            },
          ],
        })),
        rejected: [],
      }),
    },
  };

  // Seed real cart item with short VAZ article "2109-6205012-10"
  const cartRepo = new SqliteCartRepository(process.env.GARAGE_DB_PATH);
  const seededOffer = attachPurchaseReference({
    supplier: "part-kom",
    article: "2109-6205012-10",
    brand: "БРТ",
    title: "Уплотнитель стекла 2109",
    price: 350,
    warehouse: "Склад МСК",
    quantity: 10,
    deliveryDate: "2026-12-18",
    deliveryDateApproximate: false,
    link: "https://www.part-kom.ru/",
  }, { supplier: "part-kom", makerId: "101", providerId: "202" });
  cartRepo.save({
    revision: 1,
    lines: [
      {
        id: randomUUID(),
        result: seededOffer,
        quantity: 2,
        reference: { supplier: "part-kom", makerId: "101", providerId: "202" },
      },
    ],
  }, 0);
  cartRepo.close();

  const server = createAggregatorServer({
    application,
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  let running = true;
  let browser = null;
  let workerLoop = Promise.resolve();
  const pageErrors = [];
  try {
    // Login and create 1C integration token + seed counterparty mapping
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
    const connRes = await fetch(`${baseUrl}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    const { token } = await connRes.json();
    const authHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // Link 1C user to Admin for write actions
    const me = await (await fetch(`${baseUrl}/api/auth/session`, { headers: { Cookie: cookie } })).json();
    auth.updateUser(me.user.id, { fio: me.user.fio, permissions: me.user.permissions, oneCUser: { id: randomUUID(), name: "Администратор 1С" } });

    // Seed worker v43 registration before issuing any 1C-gated requests
    await fetch(`${baseUrl}${integration}/requests?stock=43&waitSeconds=0`, { headers: authHeaders });

    const reply = async (job, extra = {}) => {
      const res = await fetch(`${baseUrl}${integration}/stock-results`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          requestId: job.id,
          leaseId: job.leaseId,
          status: "completed",
          products: [],
          hasMore: false,
          lastSortValue: null,
          ...extra,
        }),
      });
      if (!res.ok) {
        console.error("MOCK REPLY FAILED:", res.status, await res.text(), "JOB:", JSON.stringify(job));
      }
      return res;
    };

    workerLoop = (async () => {
      while (running) {
        let pollRes;
        try {
          pollRes = await fetch(`${baseUrl}${integration}/requests?stock=43&waitSeconds=1`, {
            headers: authHeaders,
          });
        } catch {
          break;
        }
        if (!pollRes.ok) continue;
        const payload = await pollRes.json();
        const job = payload?.request;
        if (!job) continue;

        if (job.kind === "supplierOrders" || job.options?.supplierOrders) {
          const soReq = job.options?.supplierOrders ?? job;
          if (soReq.view === "counterparties") {
            await reply(job, {
              supplierOrders: {
                view: "counterparties",
                counterparties: [{ id: cpPartkomId, name: "ПартКом ООО", taxId: "6320000000" }],
              },
            });
            continue;
          }
          if (soReq.view === "importPrepare") {
            importPrepareBodies.push(soReq.orders);
            await reply(job, {
              supplierOrders: {
                view: "importPrepare",
                organizationId: orgId,
                organization: "ИП Иванов",
                warehouseId: whId,
                warehouse: "Основной склад",
                alreadyCreatedIds: [],
                orders: soReq.orders.map((o) => ({
                  id: o.id,
                  number: o.number,
                  sourceOrderNumber: o.sourceOrderNumber || o.number,
                  supplier: o.supplier,
                  counterpartyId: o.counterpartyId,
                  counterpartyName: "ПартКом ООО",
                  items: o.items.map((it) => ({
                    article: it.article,
                    brand: it.brand,
                    title: it.title,
                    matchedName: "Уплотнитель стекла | БРТ",
                    productId: productDirectId,
                    found: true,
                    quantity: it.quantity,
                    price: it.price,
                    deliveryDate: it.deliveryDate || "2026-12-18",
                    returnDays: it.returnDays ?? 14,
                  })),
                })),
              },
            });
            continue;
          }
          if (soReq.view === "importCommit") {
            importCommitBodies.push(soReq.orders);
            await reply(job, {
              supplierOrders: {
                view: "importCommit",
                created: [{ id: randomUUID(), number: "ЗП-000999" }],
                importedIds: soReq.orders.map((o) => o.id),
                alreadyExistedCount: 0,
              },
            });
            continue;
          }
        }

        if (job.kind === "productCard" || job.options?.productCard) {
          const pcId = job.options?.productCard?.id ?? job.productId;
          productCardHits.push(pcId);
          await reply(job, {
            productCard: {
              view: "preview",
              id: pcId,
              name: "Уплотнитель стекла | БРТ (Замена)",
              article: "21090-6205012-10",
              brand: "БРТ",
              quantity: 2,
              stockDetails: { original: 2, replacements: [] },
              replacements: [],
              barcodes: [],
              prices: [],
              oems: [],
              applicability: [],
            },
          });
          continue;
        }

        if (job.kind === "orderEdit" || job.options?.orderEdit) {
          const oe = job.options?.orderEdit ?? job;
          if (oe.action === "openOrders") {
            await reply(job, {
              orderEdit: {
                view: "openOrders",
                items: [],
                hasMore: false,
              },
            });
            continue;
          }
          if (oe.action === "documents") {
            if (oe.operation === "list") {
              await reply(job, {
                orderEdit: {
                  view: "documents",
                  operation: "list",
                  hasMore: false,
                  items: [
                    {
                      id: receiptClientOnlyId,
                      date: "2026-12-15T11:00:00",
                      number: "ПН-000101",
                      incomingNumber: "УПД-101",
                      party: "Поставщик Под Заказ",
                      warehouse: "Основной склад",
                      organization: "ИП Иванов",
                      total: 1200,
                      posted: true,
                      deletionMark: false,
                      pricesSet: false,
                      needsPrices: true,
                    },
                    {
                      id: receiptShopId,
                      date: "2026-12-15T10:00:00",
                      number: "ПН-000102",
                      incomingNumber: "УПД-102",
                      party: "Поставщик Для Магазина",
                      warehouse: "Основной склад",
                      organization: "ИП Иванов",
                      total: 2400,
                      posted: true,
                      deletionMark: false,
                      pricesSet: false,
                      needsPrices: true,
                    },
                  ],
                },
              });
              continue;
            }
            if (oe.operation === "get") {
              const isClientOnly = oe.documentId === receiptClientOnlyId;
              await reply(job, {
                orderEdit: {
                  view: "documents",
                  operation: "get",
                  documentId: oe.documentId,
                  version: "v1",
                  document: {
                    date: "2026-12-15T11:00:00",
                    number: isClientOnly ? "ПН-000101" : "ПН-000102",
                    posted: true,
                    operationName: "Поступление от поставщика",
                    partyId: cpPartkomId,
                    party: isClientOnly ? "Поставщик Под Заказ" : "Поставщик Для Магазина",
                    contractId: "",
                    contract: "",
                    organizationId: orgId,
                    organization: "ИП Иванов",
                    warehouseId: whId,
                    warehouse: "Основной склад",
                    incomingNumber: "",
                    incomingDate: "",
                    supplierOrderId: "",
                    supplierOrder: "",
                    customerOrderId: "",
                    customerOrder: "",
                    comment: "",
                    upd: false,
                    vat: false,
                    vatIncluded: false,
                    editable: true,
                    total: isClientOnly ? 1200 : 2400,
                    pricesSet: false,
                    needsPrices: true,
                    rows: [
                      {
                        name: "Уплотнитель стекла | LADA",
                        article: "2108-6205012-10",
                        line: 1,
                        productId: productWithReplId,
                        service: false,
                        quantity: 1,
                        price: isClientOnly ? 1200 : 2400,
                        discount: 0,
                        total: isClientOnly ? 1200 : 2400,
                        tax: 0,
                        rate: 0,
                        stockOrig: 0,
                        stockRepl: 2,
                        stockDetails: {
                          original: 0,
                          replacements: [
                            {
                              id: productReplTargetId,
                              name: "Уплотнитель стекла | БРТ (Замена)",
                              article: "21090-6205012-10",
                              quantity: 2,
                            },
                          ],
                        },
                        buyer: isClientOnly ? "Иванов И.И." : "",
                        ...(isClientOnly ? { buyerOrderId, buyerOrderKind: "workOrder", buyerOrderNumber: "ЗН-1" } : {}),
                      },
                    ],
                  },
                },
              });
              continue;
            }
          }
        }

        if (job.kind === "customers" || job.options?.customers) {
          const cust = job.options?.customers ?? job;
          if (cust.view === "archiveOrders") {
            await reply(job, {
              customers: {
                view: "archiveOrders",
                hasMore: false,
                offset: 0,
                limit: 50,
                totalCount: 3,
                items: [
                  {
                    documentId: archiveWo1Id,
                    documentType: "workOrder",
                    number: "НФНФ-000501",
                    date: "2026-12-10T10:00:00",
                    status: "Завершен успешно",
                    cancelled: false,
                    unposted: false,
                    isLegalEntity: false,
                    customerId: randomUUID(),
                    customerName: "Петров П.П.",
                    contractId: "",
                    contractName: "Основной договор",
                    vehicleName: "LADA Vesta | А111АА63",
                    responsibleFio: "Иванов",
                    contactName: "Петров",
                    contactPhone: "+79001112233",
                    mileage: 50000,
                    total: 5000,
                    paidAmount: 5000,
                    amountDue: 0,
                    paymentStatus: "paid",
                    goodsCount: 1,
                    worksCount: 1,
                  },
                  {
                    documentId: archiveWo2Id,
                    documentType: "workOrder",
                    number: "НФНФ-000502",
                    date: "2026-12-09T12:00:00",
                    status: "Завершен успешно",
                    cancelled: false,
                    unposted: false,
                    isLegalEntity: true,
                    customerId: randomUUID(),
                    customerName: "ООО Логистика",
                    contractId: "",
                    contractName: "ГАЗель NEXT | В222ВВ63",
                    vehicleName: "",
                    responsibleFio: "Иванов",
                    contactName: "Механик",
                    contactPhone: "+79004445566",
                    mileage: 120000,
                    total: 8000,
                    paidAmount: 3000,
                    amountDue: 5000,
                    paymentStatus: "partially_paid",
                    goodsCount: 2,
                    worksCount: 1,
                  },
                  {
                    documentId: archiveWo3Id,
                    documentType: "workOrder",
                    number: "НФНФ-000503",
                    date: "2026-12-08T14:00:00",
                    status: "Отменен",
                    cancelled: true,
                    unposted: false,
                    isLegalEntity: false,
                    customerId: randomUUID(),
                    customerName: "Сидоров С.С.",
                    contractId: "",
                    contractName: "Основной договор",
                    vehicleName: "Kia Rio | Е333ЕЕ63",
                    responsibleFio: "Иванов",
                    contactName: "Сидоров",
                    contactPhone: "+79007778899",
                    mileage: 80000,
                    total: 2000,
                    paidAmount: 0,
                    amountDue: 0,
                    paymentStatus: "cancelled",
                    goodsCount: 1,
                    worksCount: 0,
                  },
                ],
              },
            });
            continue;
          }
        }

        if (!job.options?.orderEdit && !job.options?.customers && !job.options?.supplierOrders && !job.options?.productCard) {
          await reply(job, {
            totalCount: 2,
            priceTypes: [],
            ...(job.options?.navigation ? { navigation: { categories: [], groups: [], oemBrands: [] } } : {}),
            products: [
              {
                id: productDirectId,
                name: "Уплотнитель стекла | БРТ",
                article: "21090-6205012-10",
                quantity: 1,
                incoming: { original: 0, replacement: 0 },
                stockDetails: { original: 1, replacements: [] },
                replacements: [],
              },
              {
                id: productWithReplId,
                name: "Уплотнитель стекла | LADA",
                article: "2108-6205012-10",
                quantity: 2,
                incoming: { original: 0, replacement: 0 },
                stockDetails: {
                  original: 0,
                  replacements: [
                    { id: productReplTargetId, name: "Уплотнитель стекла | БРТ (Замена)", article: "21090-6205012-10", quantity: 2 },
                  ],
                },
                replacements: [
                  { id: productDirectId, name: "Уплотнитель стекла | БРТ", article: "21090-6205012-10" },
                ],
              },
            ],
          });
          continue;
        }

        await reply(job);
      }
    })();

    const saveCpRes = await fetch(`${baseUrl}/api/suppliers/onec-counterparties`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ supplier: "part-kom", id: cpPartkomId }),
    });
    assert.equal(saveCpRes.status, 200);

    const [cookieName, ...cookieValParts] = cookie.split("=");
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([{ name: cookieName, value: cookieValParts.join("="), url: baseUrl }]);
    const page = await context.newPage();
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.aggregatorAuthState?.user?.isAdmin), { timeout: 15000 });
    await page.waitForSelector("html.desktop-workspace .dw-sidebar, #nomenclature-function-tab:not([hidden])", { state: "attached" });

    const openSection = async (key, tabId) => {
      await page.evaluate(({ k, id }) => {
        if (document.documentElement.classList.contains("desktop-workspace")) {
          document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: k } }));
        } else {
          document.getElementById(id)?.click();
        }
      }, { k: key, id: tabId });
    };

    // 1 & 2. Nomenclature: VAZ full/incomplete cart badge + interchangeable cart badge
    await openSection("nomenclature", "nomenclature-function-tab");
    await page.waitForSelector(`tr[data-product-id="${productDirectId}"]`);
    const directBadge = page.locator(`tr[data-product-id="${productDirectId}"] .nomenclature-cart-badge`);
    await directBadge.waitFor({ state: "visible" });
    assert.match(await directBadge.textContent(), /В корзине:\s*2\s*шт\./);

    const replBadge = page.locator(`tr[data-product-id="${productWithReplId}"] .nomenclature-cart-badge`);
    await replBadge.waitFor({ state: "visible" });
    assert.equal(await replBadge.evaluate((el) => el.classList.contains("nomenclature-cart-badge--replacement")), true);
    assert.match(await replBadge.textContent(), /Замена в корзине:\s*2\s*шт\./);

    // PC keyboard navigation in Nomenclature: ArrowDown moves selection across rows, ArrowUp moves back
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.locator(`tr[data-product-id="${productDirectId}"]`).getAttribute("aria-selected"), "true");
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.locator(`tr[data-product-id="${productWithReplId}"]`).getAttribute("aria-selected"), "true");
    await page.keyboard.press("ArrowUp");
    assert.equal(await page.locator(`tr[data-product-id="${productDirectId}"]`).getAttribute("aria-selected"), "true");

    // 3. Cart order -> direct "В заказ поставщику" button -> Step 2 preview -> commit
    await openSection("markup", "markup-function-tab");
    await page.click("#cart-toggle");
    await page.waitForSelector("#cart-modal[open]");
    await page.locator("#cart-items .cart-item-select").first().check();
    await page.click("#cart-checkout");
    await page.waitForSelector("#cart-order-confirm[open]");
    await page.click("#cart-order-accept");
    const directImportBtn = page.locator("#cart-order-confirm .cart-import-order");
    await directImportBtn.waitFor({ state: "visible" });
    await directImportBtn.click();

    const importDialog = page.locator("dialog.dg-import-dialog[open]");
    await importDialog.waitFor({ state: "visible" });
    // Step 2 preview should appear directly with product matched and Back button hidden
    await importDialog.locator("text=Уплотнитель стекла | БРТ").waitFor({ state: "visible" });
    assert.equal(importPrepareBodies.length, 1);
    assert.equal(importPrepareBodies[0][0].sourceOrderNumber, "PK-998877");
    const commitBtn = importDialog.locator("button:has-text('Создать и провести в 1С')");
    await commitBtn.click();
    await importDialog.waitFor({ state: "detached" });
    assert.equal(importCommitBodies.length, 1);
    await page.locator("#cart-order-confirm .cart-copy-order-note:not([hidden])").waitFor({ state: "visible" });
    await page.click("#cart-order-cancel");
    if (await page.locator("#cart-modal[open]").count()) await page.click("#cart-close");

    // 4 & 5. Приходные накладные: Нет цен for all receipts (including client-order) + hover/click replacements popover -> product card
    await openSection("receipts", "receipts-function-tab");
    await page.waitForSelector(`tr[data-receipt-id="${receiptClientOnlyId}"]`);
    assert.equal(await page.locator(`tr[data-receipt-id="${receiptClientOnlyId}"] .dg-price-warn-badge`).count(), 1);
    assert.equal(await page.locator(`tr[data-receipt-id="${receiptShopId}"] .dg-price-warn-badge`).count(), 1);

    // Open client-only receipt -> banner must be visible too; test hover & click on replacement stock number
    await page.dblclick(`tr[data-receipt-id="${receiptClientOnlyId}"]`);
    await page.waitForSelector(".dg-stock-repl-trigger");
    await page.locator(".dg-price-alert:not([hidden])").waitFor({ state: "visible" });

    // Hover over replacement count -> popover appears with clickable link
    const replTrigger = page.locator(".dg-stock-repl-trigger").first();
    await replTrigger.hover();
    const stockPop = page.locator(".dg-stock-repl-popover:not([hidden])");
    await stockPop.waitFor({ state: "visible", timeout: 3000 });
    const replLink = stockPop.locator(".dg-stock-repl-popover__link", { hasText: "Уплотнитель стекла | БРТ (Замена)" });
    await replLink.waitFor({ state: "visible" });
    await replLink.click();
    await page.waitForTimeout(400);
    assert.ok(productCardHits.includes(productReplTargetId), "Clicking replacement link should open Product Card");

    // Open shop receipt via keyboard ArrowDown + Enter (testing unified PC list navigation!)
    await openSection("receipts", "receipts-function-tab");
    const backBtn = page.locator(".dg-doc-toolbar button:has-text('К списку')").first();
    if (await backBtn.isVisible()) await backBtn.click();
    await page.locator(`tr[data-receipt-id="${receiptClientOnlyId}"]`).click();
    assert.equal(await page.locator(`tr[data-receipt-id="${receiptClientOnlyId}"]`).evaluate((el) => el.classList.contains("is-selected")), true);
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.locator(`tr[data-receipt-id="${receiptShopId}"]`).evaluate((el) => el.classList.contains("is-selected")), true);
    await page.keyboard.press("Enter");
    await page.locator(".dg-price-alert:not([hidden])").waitFor({ state: "visible" });

    // 6A. Archive repair orders payment columns ("Оплата" icon + "Долг / Оплата")
    await openSection("repairs", "repairs-function-tab");
    const archiveTabBtn = page.locator("#repairs-function button:has-text('Архив')").first();
    await archiveTabBtn.waitFor({ state: "visible" });
    await archiveTabBtn.click();
    await page.waitForSelector(`tr[data-archive-document-id="${archiveWo1Id}"]`);
    assert.match(await page.locator(`tr[data-archive-document-id="${archiveWo1Id}"] td[data-dg-cell="paid"]`).textContent(), /Оплачен/);
    assert.match(await page.locator(`tr[data-archive-document-id="${archiveWo2Id}"] td[data-dg-cell="paid"]`).textContent(), /5\s?000/);
    assert.equal((await page.locator(`tr[data-archive-document-id="${archiveWo3Id}"] td[data-dg-cell="paid"]`).textContent()).trim(), "—");
    assert.equal(await page.locator(`tr[data-archive-document-id="${archiveWo1Id}"] td[data-dg-cell="payment"] .dg-payment-status`).count(), 1);

    // Verify no clipped header text in archive table
    const clippedHeaders = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('#repairs-function th .dg-th-sort-btn')];
      return btns.filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent?.trim());
    });
    assert.deepEqual(clippedHeaders, [], `Clipped archive headers: ${clippedHeaders.join(", ")}`);

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    running = false;
    await browser?.close();
    server.closeAllConnections?.();
    server.close();
    await workerLoop.catch(() => {});
    if (original === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = original;
    await rm(directory, { recursive: true, force: true });
  }
});
