import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { SearchApplicationService } from "../../src/backend/application/search-application-service.ts";
import { SupplierSessionManager } from "../../src/backend/session/session-manager.ts";
import { attachPurchaseReference } from "../../src/backend/purchasing/purchase-offer.ts";

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    return await chromium.launch({ headless: true, channel: "chrome" });
  }
}

test("E2E verifies product card redesign, unified mini-pricing, write-off/service-expense UI, create nomenclature, purchasing icons/price/confirm, unified part links, and unmissable trigger warnings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-ui-redesign-e2e-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const screenshotDir = process.env.VISUAL_SCREENSHOT_DIR || "";
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-e2e-pass");

  const searchOffers = [
    attachPurchaseReference({
      supplier: "armtek",
      brand: "MILES",
      article: "6PK1200",
      title: "Ремень поликлиновой Miles 6PK1200",
      quantity: 10,
      price: 490,
      warehouse: "Склад А",
      deliveryDate: "2026-12-10T12:00:00Z",
      deliveryDateApproximate: false,
      isReturnable: true,
      link: "https://etp.armtek.ru/product/6PK1200",
    }, { supplier: "armtek", keyzak: "A1" }),
    attachPurchaseReference({
      supplier: "rossko",
      brand: "GATES",
      article: "6PK1200",
      title: "Ремень поликлиновой Gates 6PK1200",
      quantity: 5,
      price: 920,
      warehouse: "Склад Б",
      deliveryDate: "2026-12-10T12:00:00Z",
      deliveryDateApproximate: false,
      isReturnable: true,
      link: "https://rossko.ru/product/6PK1200",
    }, { supplier: "rossko", guid: "R1", stockId: "S1", partGuid: "P1" }),
  ];

  const sessions = new SupplierSessionManager();
  sessions.markAuthorized("armtek");
  sessions.markAuthorized("rossko");
  const adapters = [
    {
      id: "armtek",
      displayName: "Armtek",
      timeoutMs: 2000,
      async ensureSession() { return sessions.getSession("armtek"); },
      async search(_query, _context, onResult) { onResult(searchOffers[0]); },
    },
    {
      id: "rossko",
      displayName: "Rossko",
      timeoutMs: 2000,
      async ensureSession() { return sessions.getSession("rossko"); },
      async search(_query, _context, onResult) { onResult(searchOffers[1]); },
    },
  ];
  const search = new SearchApplicationService(adapters, sessions, (supplier) => sessions.markUnauthorized(supplier));
  const server = createAggregatorServer({
    application: {
      listSupplierSessions: () => sessions.getAllSessions(),
      streamSearch: search.streamSearch.bind(search),
    },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const prodId = randomUUID();
  const createdProdId = randomUUID();
  const orgId = randomUUID();
  const whId = randomUUID();
  const reasonId = randomUUID();
  const accountId = randomUUID();
  const dirId = randomUUID();
  const regularOrderId = randomUUID();
  const marketOrderId = randomUUID();
  const brandMilesId = randomUUID();

  let regularOrderProducts = [
    {
      lineNumber: 1,
      productId: prodId,
      name: "Ремень поликлиновой 6PK1200 | Miles",
      article: "6PK1200",
      quantity: 2,
      stock: 5,
      receipt: "Ожидается",
      price: 490,
      amount: 980,
      returnDays: 14,
      expectedDate: "2026-12-15",
    },
  ];
  let marketOrderProducts = [];
  let deleteCalls = 0;
  let addCalls = [];
  let createdProducts = [];
  let workerRunning = true;

  let browser;
  const pageErrors = [];
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const loginRes = await context.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-e2e-pass" },
    });
    assert.equal(loginRes.status(), 200);
    const loginPayload = await loginRes.json();
    const bindRes = await context.request.patch(`${origin}/api/users`, {
      data: {
        id: loginPayload.user.id,
        fio: "Администратор",
        permissions: [],
        oneCUser: { id: randomUUID(), name: "Администратор 1С" },
      },
    });
    assert.equal(bindRes.status(), 200);

    // Create 1C key & start simulated v30 worker loop
    const keyRes = await context.request.post(`${origin}/api/nomenclature/connection`, { data: {} });
    assert.equal(keyRes.status(), 200);
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    // Configure product warning trigger ("ремень" + brand "Miles" -> "Не брать, свистят")
    const warnRes = await context.request.put(`${origin}/api/ui-preferences/product-warnings`, {
      data: {
        rules: [{
          id: "miles-belt",
          brand: "Miles",
          keywords: "ремень",
          article: "",
          supplier: "",
          message: "Не брать, свистят",
          enabled: true,
        }],
      },
    });
    assert.equal(warnRes.status(), 200);

    const buildRegularOrder = () => ({
      id: regularOrderId,
      number: "ЗП-101",
      date: "2026-12-09T11:00:00",
      supplier: "Армтек",
      buyer: "Иванов",
      contract: "",
      amount: regularOrderProducts.reduce((s, p) => s + (p.amount || 0), 0),
      currency: "643",
      market: false,
      products: regularOrderProducts,
    });
    const buildMarketOrder = () => ({
      id: marketOrderId,
      number: "ЗП-102",
      date: "2026-12-09T10:00:00",
      supplier: "Рынок",
      buyer: "",
      contract: "",
      amount: null,
      currency: "643",
      market: true,
      products: marketOrderProducts,
    });

    // Register v30 worker before opening browser so nomenclature tab immediately sees online v30 worker
    const handshakeRes = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=30`, { headers: workerHeaders });
    assert.equal(handshakeRes.status, 200);

    const workerLoop = (async () => {
      while (workerRunning) {
        let pollRes;
        try {
          pollRes = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=30`, { headers: workerHeaders });
        } catch {
          break;
        }
        if (!pollRes.ok) {
          await new Promise((r) => setTimeout(r, 20));
          continue;
        }
        const pollBody = await pollRes.json();
        const job = pollBody.stockRequest || pollBody.request;
        if (!job) {
          await new Promise((r) => setTimeout(r, 20));
          continue;
        }

        let body = { products: [], hasMore: false };
        const opts = job.options || {};
        const catId = randomUUID();
        const locationKey = `${orgId}|${whId}|`;
        const sampleLocation = {
          key: locationKey,
          organizationId: orgId,
          organizationName: "ИП Кивасёв",
          warehouseId: whId,
          warehouseName: "Основной склад",
          cellId: null,
          cellName: "",
          physicalStock: 5,
          reservedStock: 0,
          freeStock: 5,
          costAmount: 2450,
          zeroCost: false,
          isOrderWarehouse: false,
        };
        if (opts.productCard) {
          body.productCard = {
            id: opts.productCard.id,
            view: opts.productCard.view,
            data: {
              name: "Ремень поликлиновой 6PK1200 | Miles",
              article: "6PK1200",
              brand: "Miles",
              brandId: brandMilesId,
              category: "Ремни",
              categoryId: catId,
              unit: "шт",
              stock: 5,
              stockDetails: { original: 5, replacements: [] },
              image: null,
              incoming: { original: 0, replacement: 0 },
              monthlySales: [],
              average: 0,
              recommendation: 0,
              detailsPending: false,
              canEditProduct: true,
              canEditReplacements: true,
              priceTypes: [],
              defaultPriceTypes: [],
              period: { from: "2026-11-01", to: "2026-12-09" },
              prices: [],
              oem: [],
              applicability: [],
              replacements: [],
            },
          };
        } else if (opts.productEdit) {
          const act = opts.productEdit.action;
          if (act === "writeOffContext") {
            body.productEdit = {
              action: "writeOffContext",
              productId: prodId,
              ok: true,
              product: {
                id: prodId,
                name: "Ремень поликлиновой 6PK1200 | Miles",
                article: "6PK1200",
                brand: "Miles",
                unit: "шт",
                integerOnly: true,
                canWriteOff: true,
              },
              locations: [sampleLocation],
              reasons: [{ id: reasonId, name: "Брак", requiresSupplier: false }],
              defaultReasonId: reasonId,
              suppliers: [],
            };
          } else if (act === "serviceExpenseContext") {
            body.productEdit = {
              action: "serviceExpenseContext",
              productId: prodId,
              ok: true,
              product: {
                id: prodId,
                name: "Ремень поликлиновой 6PK1200 | Miles",
                article: "6PK1200",
                brand: "Miles",
                unit: "шт",
                integerOnly: true,
                canTransfer: true,
              },
              locations: [sampleLocation],
              expenseAccounts: [{ id: accountId, name: "Расходные материалы" }],
              defaultExpenseAccountId: accountId,
              directions: [{ id: dirId, name: "Автосервис" }],
              defaultDirectionId: dirId,
            };
          } else if (act === "brands") {
            body.productEdit = { action: "brands", items: [{ id: brandMilesId, name: "Miles" }] };
          } else if (act === "categories") {
            body.productEdit = { action: "categories", items: [{ id: catId, name: "Ремни" }] };
          } else if (act === "categoryRules") {
            body.productEdit = { action: "categoryRules", rules: [] };
          } else if (act === "createProduct") {
            const p = {
              id: createdProdId,
              name: opts.productEdit.name,
              article: opts.productEdit.article || "",
              brand: opts.productEdit.brandId ? "Miles" : "",
              barcode: opts.productEdit.barcode || "2000000000120",
              barcodeGenerated: !opts.productEdit.barcode,
            };
            createdProducts.push(p);
            body.productEdit = { action: "createProduct", ok: true, product: p };
          }
        } else if (opts.supplierOrders) {
          const view = opts.supplierOrders.view;
          if (view === "list") {
            body.supplierOrders = {
              view: "list",
              orders: [
                { id: regularOrderId, number: "ЗП-101", date: "2026-12-09T11:00:00", supplier: "Армтек", buyer: "Иванов", amount: 980, currency: "643" },
                { id: marketOrderId, number: "ЗП-102", date: "2026-12-09T10:00:00", supplier: "Рынок", buyer: "", amount: null, currency: "643" },
              ],
              hasMore: false,
            };
          } else if (view === "order") {
            const targetId = opts.supplierOrders.id ?? opts.supplierOrders.orderId;
            body.supplierOrders = {
              view: "order",
              id: targetId,
              order: targetId === marketOrderId ? buildMarketOrder() : buildRegularOrder(),
            };
          } else if (view === "searchProducts") {
            const q = String(opts.supplierOrders.search || opts.supplierOrders.query || "").toLowerCase();
            body.supplierOrders = {
              view: "searchProducts",
              items: q.includes("6pk")
                ? [{ id: prodId, name: "Ремень поликлиновой 6PK1200 | Miles", article: "6PK1200", brand: "Miles" }]
                : [],
            };
          } else if (view === "addProduct") {
            addCalls.push(opts.supplierOrders);
            const targetId = opts.supplierOrders.orderId;
            const isMarket = targetId === marketOrderId;
            const target = isMarket ? marketOrderProducts : regularOrderProducts;
            target.push({
              lineNumber: target.length + 1,
              productId: opts.supplierOrders.productId,
              name: createdProducts.find((c) => c.id === opts.supplierOrders.productId)?.name || "Ремень поликлиновой 6PK1200 | Miles",
              article: createdProducts.find((c) => c.id === opts.supplierOrders.productId)?.article || "6PK1200",
              quantity: opts.supplierOrders.quantity,
              stock: 0,
              receipt: "Ожидается",
              price: opts.supplierOrders.price ?? null,
              amount: opts.supplierOrders.price ? opts.supplierOrders.price * opts.supplierOrders.quantity : null,
              returnDays: opts.supplierOrders.returnDays ?? 0,
              expectedDate: opts.supplierOrders.expectedDate ?? null,
            });
            body.supplierOrders = {
              view: "addProduct",
              orderId: targetId,
              productId: opts.supplierOrders.productId,
              added: true,
              posted: true,
              orderNumber: isMarket ? "ЗП-102" : "ЗП-101",
              quantity: opts.supplierOrders.quantity,
              warning: "",
              error: "",
              order: isMarket ? buildMarketOrder() : buildRegularOrder(),
            };
          } else if (view === "removeProduct") {
            deleteCalls += 1;
            regularOrderProducts = regularOrderProducts.filter((p) => p.lineNumber !== opts.supplierOrders.lineNumber);
            body.supplierOrders = {
              view: "removeProduct",
              orderId: regularOrderId,
              ok: true,
              posted: true,
              warning: "",
              error: "",
              order: buildRegularOrder(),
            };
          }
        } else if (opts.pricingStock) {
          body.pricingStock = [];
        } else {
          // Nomenclature stock list
          const allProducts = [
            {
              id: prodId,
              name: "Ремень поликлиновой 6PK1200 | Miles",
              article: "6PK1200",
              quantity: 5,
              incoming: { original: 0, replacement: 0 },
              stockDetails: { original: 5, replacements: [] },
            },
            ...createdProducts.map((c) => ({
              id: c.id,
              name: c.name,
              article: c.article,
              quantity: 1,
              incoming: { original: 0, replacement: 0 },
              stockDetails: { original: 1, replacements: [] },
            })),
          ];
          body.products = opts.availability === "available"
            ? allProducts.filter((p) => p.quantity > 0)
            : allProducts;
          body.totalCount = body.products.length;
          body.priceTypes = [];
          if (opts.navigation) {
            body.navigation = { categories: [], groups: [], oemBrands: [] };
          }
        }

        const replyRes = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...workerHeaders },
          body: JSON.stringify({ requestId: job.id, leaseId: job.leaseId, status: "completed", ...body }),
        }).catch(() => null);
        if (replyRes && !replyRes.ok) {
          console.error("WORKER_REPLY_ERROR", replyRes.status, await replyRes.text(), JSON.stringify(opts));
        }
      }
    })();

    const page = await context.newPage();
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(origin);

    // 1. PRICING: Verify high-visibility trigger warning pill + row highlight
    await page.locator("#article-input").fill("6PK1200");
    await page.locator("#submit-button").click();
    await page.locator("#results-body .main-result-row").first().waitFor({ state: "visible" });

    const warnedRow = page.locator("#results-body tr.offer-row--has-warning");
    assert.equal(await warnedRow.count(), 1, "Miles belt row must get offer-row--has-warning highlight");
    const warningPill = warnedRow.locator(".offer-warning-trigger");
    await warningPill.waitFor({ state: "visible" });
    assert.match(await warningPill.textContent(), /Не брать, свистят/, "Warning pill must display visible warning message text");
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "01-pricing-warning-1440.png") });

    // 2. NOMENCLATURE: Verify "+ Создать товар" button and Create dialog
    await page.locator("#nomenclature-function-tab").click();
    await page.locator("#nomenclature-stock-rows button.product-card-link").first().waitFor({ state: "visible" });
    await page.locator("#nomenclature-create-open").click();
    const createDialog = page.locator("dialog.nomenclature-create-dialog");
    await createDialog.waitFor({ state: "visible" });
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "02-create-nomenclature-1440.png") });
    await createDialog.getByRole("button", { name: "Закрыть" }).click();

    // 3. PRODUCT CARD: Verify header icon utility buttons + 3-tier toolbar + unified Mini-Pricing + Write-off + Service Expense
    await page.locator("#nomenclature-stock-rows button.product-card-link").first().click();
    const card = page.locator("dialog.product-card");
    await card.waitFor({ state: "visible" });
    await card.locator(".product-card-toolbar").waitFor({ state: "visible" });

    assert.equal(await card.locator(".product-card-header-utility .product-card-icon-btn").count(), 2, "Header should hold Edit & Google Photo icon actions");
    assert.equal(await card.locator(".product-card-toolbar-group").count(), 3, "Toolbar should have 3 semantic groups");
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "03-product-card-redesigned-1440.png") });

    // 3a. Click "Проценить" inside product card -> unified mini-pricing MUST finish & show offers (NOT stuck on "Ищем...")
    await card.locator(".product-card-quick-pricing-trigger").click();
    const miniPricing = card.locator(".mini-pricing");
    await miniPricing.waitFor({ state: "visible" });
    await miniPricing.locator(".mini-pricing__offer").first().waitFor({ state: "visible" });
    const miniSummaryText = await miniPricing.locator(".mini-pricing__summary").textContent();
    assert.match(miniSummaryText, /490,00/, "Mini-pricing must show min price from live search stream");
    assert.equal(await miniPricing.locator(".mini-pricing__offer--warning").count(), 1, "Mini-pricing must show trigger warning pill too");
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "04-product-card-mini-pricing-1440.png") });

    // 3b. Click "Списать" -> redesigned write-off form
    await card.locator(".product-card-writeoff-trigger").click();
    const woForm = card.locator(".product-writeoff-form");
    await woForm.waitFor({ state: "visible" });
    await woForm.locator(".product-split-summary").waitFor({ state: "visible" });
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "05-writeoff-redesigned-1440.png") });
    await woForm.getByRole("button", { name: "Отмена" }).click();

    // 3c. Click "На расходы сервиса" -> redesigned service expense form
    await card.locator(".product-card-service-expense-trigger").click();
    const seForm = card.locator(".product-service-expense-form");
    await seForm.waitFor({ state: "visible" });
    await seForm.locator(".product-split-summary").waitFor({ state: "visible" });
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "06-service-expense-redesigned-1440.png") });
    await card.getByRole("button", { name: "Закрыть" }).click();

    // 4. PURCHASING ("Закупки"): unified 1C list (single-click select, double-click open) + icon buttons + delete confirmation + mandatory price (non-Market) vs optional (Market) + create unknown product
    await page.locator("#purchasing-function-tab").click();
    const orderRow101 = page.locator("#supplier-orders-table tbody tr.dg-row", { hasText: "ЗП-101" });
    await orderRow101.waitFor({ state: "visible" });
    const orderDialog = page.locator("#supplier-order-dialog");

    // 4a. Single-click selects row without opening; double-click opens regular (non-Market) order ЗП-101
    await orderRow101.click();
    assert.equal(await orderRow101.evaluate((el) => el.classList.contains("is-selected")), true, "Single-click must select row in 1C style");
    assert.equal(await orderDialog.isVisible(), false, "Single-click must NOT open supplier order dialog");
    await orderRow101.dblclick();
    await orderDialog.waitFor({ state: "visible" });
    const editIconBtn = orderDialog.locator(".supplier-order-line-icon-btn").first();
    const deleteIconBtn = orderDialog.locator(".supplier-order-line-btn--danger").first();
    await editIconBtn.waitFor({ state: "visible" });
    await deleteIconBtn.waitFor({ state: "visible" });
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "07-purchasing-order-icons-1440.png") });

    // Verify pencil toggles .is-editing active state
    await editIconBtn.click();
    assert.equal(await orderDialog.locator(".supplier-order-line-icon-btn.is-editing").count(), 1, "Pencil button must show active edit state");
    await orderDialog.locator(".supplier-order-inline-edit button", { hasText: "Отмена" }).click();

    // Verify cross icon shows confirmation BEFORE deleting (no misclick delete!)
    await deleteIconBtn.click();
    assert.equal(deleteCalls, 0, "Clicking × must NOT immediately delete without confirmation");
    const confirmBar = orderDialog.locator(".supplier-order-delete-confirm");
    await confirmBar.waitFor({ state: "visible" });
    await confirmBar.getByRole("button", { name: "Отмена" }).click();
    assert.equal(deleteCalls, 0, "Cancelling delete must keep line");

    // Verify typing unknown product shows "+ Создать новую номенклатуру" & creates + selects it
    await orderDialog.locator("#supplier-order-add-toggle").click();
    // Verify top-pinned "+ Создать новый товар" button is immediately visible without scrolling
    await orderDialog.locator(".supplier-order-add-create-top").waitFor({ state: "visible" });
    const addSearch = orderDialog.locator(".supplier-order-add-form input[type='search']");
    await addSearch.fill("Сальник коленвала редкий");
    const createUnknownBtn = orderDialog.locator(".supplier-order-add-option--create");
    await createUnknownBtn.waitFor({ state: "visible" });
    await createUnknownBtn.click();
    const purchasingCreateDialog = page.locator("dialog.nomenclature-create-dialog");
    await purchasingCreateDialog.waitFor({ state: "visible" });
    await purchasingCreateDialog.getByRole("button", { name: "Создать номенклатуру" }).click();
    await purchasingCreateDialog.waitFor({ state: "detached" });

    // Non-Market order: price is MANDATORY -> submitting without price must NOT send addProduct and must keep price required
    const addSubmitBtn = orderDialog.locator(".supplier-order-add-form button[type='submit']");
    const priceField = orderDialog.locator(".supplier-order-add-field", { hasText: "Цена, ₽ *" }).locator("input");
    assert.equal(await priceField.getAttribute("required"), "", "Non-Market order price field must be required");
    const callsBeforePriceCheck = addCalls.length;
    await addSubmitBtn.click();
    assert.equal(addCalls.length, callsBeforePriceCheck, "Non-Market order must block submitting without price");
    await priceField.fill("350");
    await addSubmitBtn.click();
    await orderDialog.locator("#supplier-order-products tr", { hasText: "Сальник коленвала редкий" }).waitFor({ state: "visible" });
    assert.equal(addCalls.at(-1).price, 350);
    await orderDialog.getByRole("button", { name: "К списку" }).click();
    await orderDialog.waitFor({ state: "hidden" });

    // 4b. Open Market ("Рынок") order ЗП-102 via double-click -> price is hidden & NOT mandatory!
    await page.locator("#supplier-orders-table tbody tr.dg-row", { hasText: "ЗП-102" }).dblclick();
    await orderDialog.waitFor({ state: "visible" });
    await orderDialog.locator("#supplier-order-add-toggle").click();
    await orderDialog.locator(".supplier-order-add-form input[type='search']").fill("6PK1200");
    await orderDialog.locator(".supplier-order-add-option:not(.supplier-order-add-option--create)").first().click();
    assert.equal(await orderDialog.locator(".supplier-order-add-field", { hasText: "Цена" }).count(), 0, "Market order must not show price input");
    const marketSubmit = orderDialog.locator(".supplier-order-add-form button[type='submit']");
    assert.equal(await marketSubmit.isDisabled(), false, "Market order must allow adding without price");
    await marketSubmit.click();
    await orderDialog.locator("tbody tr", { hasText: "6PK1200" }).waitFor({ state: "visible" });
    assert.equal(addCalls.at(-1).price, undefined);
    await orderDialog.getByRole("button", { name: "К списку" }).click();
    await orderDialog.waitFor({ state: "hidden" });

    // 5. Mobile 390px visual check on redesigned product card
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#nomenclature-function-tab").click();
    await page.locator("#nomenclature-stock-rows button.product-card-link").first().click();
    await card.waitFor({ state: "visible" });
    const mobileOverflow = await card.evaluate((d) => d.scrollWidth - d.clientWidth);
    assert.ok(mobileOverflow <= 2, `Mobile product card horizontal overflow: ${mobileOverflow}px`);
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "08-product-card-mobile-390.png") });

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    workerRunning = false;
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
