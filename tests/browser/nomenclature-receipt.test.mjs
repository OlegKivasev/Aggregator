import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("browser posts stock receipt from product card with defaults, quick pricing, price update, drafts, and phone layout (1440px + 390px)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-browser-receipt-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");

  const searchCalls = [];
  const server = createAggregatorServer({
    application: {
      listSupplierSessions: () => [],
      getApplicabilityApiKeyState: () => ({ configured: false }),
      getApplicabilityProxyState: () => ({ routes: [], selectedRouteId: null }),
      streamSearch: async (query, emit) => {
        searchCalls.push(query.article);
        emit({ type: "search_started", suppliers: ["armtek", "rossko"] });
        emit({
          type: "result",
          result: {
            supplier: "armtek",
            brand: "NGK",
            article: query.article,
            title: "Свеча зажигания",
            price: 380,
            quantity: 10,
            warehouse: "МСК",
            deliveryDate: null,
            deliveryDateApproximate: false,
            link: "https://example.com/1",
          },
        });
        emit({
          type: "result",
          result: {
            supplier: "rossko",
            brand: "OtherBrand",
            article: query.article,
            title: "Аналог",
            price: 250,
            quantity: 4,
            warehouse: "СПБ",
            deliveryDate: null,
            deliveryDateApproximate: false,
            link: "https://example.com/2",
          },
        });
        emit({ type: "search_completed" });
      },
    },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const orgMain = randomUUID();
  const orgSecond = randomUUID();
  const whMain = randomUUID();
  const whOrderBlocked = randomUUID();
  const pWithPrice = randomUUID();
  const pNoPrice = randomUUID();
  const priceTypePurchase = randomUUID();
  const priceTypeRetail = randomUUID();

  const stockState = {
    [pWithPrice]: { stock: 1, purchasePrice: 3600, retailPrice: 4950 },
    [pNoPrice]: { stock: 1, purchasePrice: null, retailPrice: null },
  };

  let cardFetchCalls = 0;
  let receiptContextCalls = 0;
  const receiptPayloads = [];
  let stopWorker = false;

  const browser = await chromium.launch({ headless: true });
  try {
    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, { method: "POST", ...json({}) });
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=28`, { headers: workerHeaders });

    const workerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=28`, { headers: workerHeaders }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
        if (job.options?.productEdit) {
          const req = job.options.productEdit;
          if (req.action === "receiptContext") {
            receiptContextCalls += 1;
            const isNoPrice = req.productId === pNoPrice;
            const st = stockState[req.productId];
            body.productEdit = {
              action: "receiptContext",
              productId: req.productId,
              ok: true,
              product: {
                id: req.productId,
                name: isNoPrice ? "Свеча зажигания | NGK" : "Электровентилятор ВАЗ-21214 | Авто-Вираж",
                article: isNoPrice ? "BKR6E" : "2124-1300024-43",
                brand: isNoPrice ? "NGK" : "Авто-Вираж",
                unit: "шт",
                integerOnly: true,
                canReceipt: true,
              },
              purchasePrice: st.purchasePrice,
              canUpdatePurchasePrice: true,
              defaultOrganizationId: orgMain,
              defaultWarehouseId: whMain,
              organizations: [
                { id: orgMain, name: "ООО Автосервис" },
                { id: orgSecond, name: "ИП Иванов" },
              ],
              warehouses: [
                { id: whMain, name: "Основной склад", isOrderWarehouse: false, requiresIncomingOrder: false },
                { id: whOrderBlocked, name: "Склад ордерный", isOrderWarehouse: true, requiresIncomingOrder: true },
              ],
            };
          } else if (req.action === "receiptProduct") {
            receiptPayloads.push(req);
            const st = stockState[req.productId];
            st.stock += req.quantity;
            const updatedPrices = req.updatePurchasePrice
              ? [
                { typeId: priceTypePurchase, name: "Закупочная", characteristic: "", unit: "шт", amount: req.price, currency: "RUB", primary: true },
                { typeId: priceTypeRetail, name: "Розничная", characteristic: "", unit: "шт", amount: Math.round(req.price * 1.4), currency: "RUB", primary: true },
              ]
              : undefined;
            if (req.updatePurchasePrice) {
              st.purchasePrice = req.price;
              st.retailPrice = Math.round(req.price * 1.4);
            }
            body.productEdit = {
              action: "receiptProduct",
              productId: req.productId,
              ok: true,
              receiptDocumentNumber: `ОП-${String(receiptPayloads.length).padStart(4, "0")}`,
              ...(req.updatePurchasePrice ? { priceDocumentNumber: `УЦ-${String(receiptPayloads.length).padStart(4, "0")}` } : {}),
              quantity: req.quantity,
              price: req.price,
              amount: Math.round(req.quantity * req.price * 100) / 100,
              organizationName: req.organizationId === orgSecond ? "ИП Иванов" : "ООО Автосервис",
              warehouseName: "Основной склад",
              ...(req.updatePurchasePrice ? { purchasePrice: st.purchasePrice, retailPrice: st.retailPrice, prices: updatedPrices } : {}),
              replacements: [],
              stock: st.stock,
              stockDetails: { original: st.stock, replacements: [] },
            };
          }
        } else if (job.options?.productCard) {
          const id = job.options.productCard.id;
          const view = job.options.productCard.view;
          if (view === "preview" || view === "card") {
            cardFetchCalls += 1;
            const isNoPrice = id === pNoPrice;
            const st = stockState[id];
            const prices = [];
            if (st.purchasePrice !== null) {
              prices.push({ typeId: priceTypePurchase, name: "Закупочная", characteristic: "", unit: "шт", amount: st.purchasePrice, currency: "RUB", primary: true });
            }
            if (st.retailPrice !== null) {
              prices.push({ typeId: priceTypeRetail, name: "Розничная", characteristic: "", unit: "шт", amount: st.retailPrice, currency: "RUB", primary: true });
            }
            body.productCard = {
              id,
              view,
              data: {
                name: isNoPrice ? "Свеча зажигания | NGK" : "Электровентилятор ВАЗ-21214 | Авто-Вираж",
                article: isNoPrice ? "BKR6E" : "2124-1300024-43",
                brand: isNoPrice ? "NGK" : "Авто-Вираж",
                brandId: null,
                category: "Запчасти",
                categoryId: null,
                unit: "шт",
                stock: st.stock,
                stockDetails: { original: st.stock, replacements: [] },
                image: null,
                incoming: null,
                monthlySales: null,
                average: null,
                recommendation: null,
                period: { from: "2026-11-01", to: "2026-12-07" },
                prices,
                priceTypes: [
                  { id: priceTypePurchase, name: "Закупочная" },
                  { id: priceTypeRetail, name: "Розничная" },
                ],
                defaultPriceTypes: [priceTypePurchase, priceTypeRetail],
                oem: [],
                applicability: [],
                replacements: [],
                canEditReplacements: true,
                canEditProduct: true,
                detailsPending: false,
              },
            };
          }
        } else {
          const list = [
            {
              id: pWithPrice,
              name: "Электровентилятор ВАЗ-21214 | Авто-Вираж",
              article: "2124-1300024-43",
              quantity: stockState[pWithPrice].stock,
              incoming: { original: 0, replacement: 0 },
              stockDetails: { original: stockState[pWithPrice].stock, replacements: [] },
            },
            {
              id: pNoPrice,
              name: "Свеча зажигания | NGK",
              article: "BKR6E",
              quantity: stockState[pNoPrice].stock,
              incoming: { original: 0, replacement: 0 },
              stockDetails: { original: stockState[pNoPrice].stock, replacements: [] },
            },
          ];
          body.products = list;
          body.totalCount = list.length;
          body.priceTypes = [];
          if (job.options?.navigation) body.navigation = { categories: [], groups: [], oemBrands: [] };
        }

        const sr = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
          method: "POST",
          ...json(body, workerHeaders),
        }).catch(() => null);
        if (sr && !sr.ok) {
          console.error("stock-results error:", sr.status, await sr.text());
        }
      }
    })();

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(origin, { waitUntil: "domcontentloaded" });

    await page.click("#nomenclature-function-tab");
    await page.waitForSelector('button.product-card-link:has-text("Электровентилятор ВАЗ-21214 | Авто-Вираж")', { timeout: 15_000 });

    // 1. Open product card with purchase price and click "Оприходовать"
    await page.click('button.product-card-link:has-text("Электровентилятор ВАЗ-21214 | Авто-Вираж")');
    const dialog = page.locator("dialog.product-card");
    await dialog.waitFor({ state: "visible" });
    await dialog.locator(".product-card-receipt-trigger").click();

    await dialog.locator(".product-receipt-form").waitFor({ state: "visible" });
    assert.equal(await dialog.getByLabel("Цена оприходования").inputValue(), "3600");
    assert.equal(await dialog.getByLabel("Организация оприходования").inputValue(), orgMain);
    assert.equal(await dialog.getByLabel("Склад оприходования").inputValue(), whMain);
    assert.equal(await dialog.locator(".product-receipt-price-check input").isChecked(), false);

    // Order warehouse warning disables submit
    await dialog.getByLabel("Склад оприходования").selectOption(whOrderBlocked);
    assert.equal(await dialog.locator('button[type="submit"]').isDisabled(), true);
    await dialog.getByLabel("Склад оприходования").selectOption(whMain);
    assert.equal(await dialog.locator('button[type="submit"]').isDisabled(), false);

    // Increment quantity to 2 and test draft preservation on back + reopen (0 extra context GETs!)
    await dialog.getByRole("button", { name: "Увеличить количество" }).click();
    assert.equal(await dialog.getByLabel("Количество к оприходованию").inputValue(), "2");
    await dialog.getByLabel("Комментарий к оприходованию").fill("Проверка оприходования");
    const ctxCallsBeforeBack = receiptContextCalls;
    await dialog.locator(".product-card-back-btn").click();
    assert.equal(await dialog.locator(".product-card-receipt-trigger.has-draft").count(), 1);
    await dialog.locator(".product-card-receipt-trigger").click();
    assert.equal(receiptContextCalls, ctxCallsBeforeBack);
    assert.equal(await dialog.getByLabel("Количество к оприходованию").inputValue(), "2");

    // Submit receipt
    const cardFetchesBeforeSubmit = cardFetchCalls;
    await dialog.locator('button[type="submit"]').click();
    await dialog.locator(".product-receipt-result").waitFor({ state: "visible" });
    assert.match(await dialog.locator(".product-receipt-result").textContent(), /ОП-0001/);
    assert.equal(receiptPayloads.length, 1);
    assert.equal(receiptPayloads[0].quantity, 2);
    assert.equal(receiptPayloads[0].price, 3600);
    assert.equal(receiptPayloads[0].updatePurchasePrice, false);
    assert.equal(receiptPayloads[0].comment, "Проверка оприходования");

    // Return to card -> stock updated in place (1 + 2 = 3) with 0 extra card GETs!
    await dialog.locator(".product-receipt-result").getByRole("button", { name: "К карточке товара" }).click();
    assert.equal(cardFetchCalls, cardFetchesBeforeSubmit);
    assert.match(await dialog.locator(".product-card-stock-total").textContent(), /3 шт/);

    // Check 0 horizontal overflow on desktop
    const desktopOverflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(desktopOverflow <= 1, `Desktop dialog overflow: ${desktopOverflow}px`);
    await dialog.getByRole("button", { name: "Закрыть" }).click();

    // 2. Phone viewport (390px): product with NO purchase price + quick pricing + updatePurchasePrice
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Свеча зажигания | NGK" }).click();
    await dialog.waitFor({ state: "visible" });

    // Check 2x2 toolbar grid & zero horizontal overflow on 390px phone
    const phoneCardOverflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(phoneCardOverflow <= 1, `Phone card overflow: ${phoneCardOverflow}px`);

    await dialog.locator(".product-card-receipt-trigger").click();
    await dialog.locator(".product-receipt-form").waitFor({ state: "visible" });
    assert.equal(await dialog.getByLabel("Цена оприходования").inputValue(), "");
    // Auto-checked when purchase price is missing!
    assert.equal(await dialog.locator(".product-receipt-price-check input").isChecked(), true);

    // Quick pricing fills NGK price (380)
    await dialog.getByRole("button", { name: "Быстрая проценка" }).click();
    await dialog.getByRole("button", { name: /Взять мин/ }).waitFor({ state: "visible" });
    await dialog.getByRole("button", { name: /Взять мин/ }).click();
    assert.equal(await dialog.getByLabel("Цена оприходования").inputValue(), "380");

    const phoneFormOverflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(phoneFormOverflow <= 1, `Phone receipt form overflow: ${phoneFormOverflow}px`);

    const cardFetchesBeforeSecond = cardFetchCalls;
    await dialog.locator('button[type="submit"]').click();
    await dialog.locator(".product-receipt-result").waitFor({ state: "visible" });
    assert.match(await dialog.locator(".product-receipt-result").textContent(), /ОП-0002/);
    assert.match(await dialog.locator(".product-receipt-result").textContent(), /УЦ-0002/);
    assert.equal(receiptPayloads.length, 2);
    assert.equal(receiptPayloads[1].price, 380);
    assert.equal(receiptPayloads[1].updatePurchasePrice, true);

    // Return to card -> updated stock (2 шт) AND updated prices (380, 532) with 0 extra card GETs!
    await dialog.locator(".product-receipt-result").getByRole("button", { name: "К карточке товара" }).click();
    assert.equal(cardFetchCalls, cardFetchesBeforeSecond);
    assert.match(await dialog.locator(".product-card-stock-total").textContent(), /2 шт/);
    assert.match(await dialog.locator(".product-card-main").textContent(), /380/);
    assert.match(await dialog.locator(".product-card-main").textContent(), /532/);

    stopWorker = true;
    await workerLoop;
    await context.close();
  } finally {
    stopWorker = true;
    await browser.close();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
