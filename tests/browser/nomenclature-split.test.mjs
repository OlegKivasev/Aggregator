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

test("browser splits a mixed-brand product with conflict resolution, zero-cost quick pricing and auto EAN-13 (desktop + phone)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-browser-split-"));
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
            brand: "Bosch",
            article: query.article,
            title: "Фильтр масляный",
            price: 495,
            quantity: 12,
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
            brand: "Bosch",
            article: query.article,
            title: "Фильтр масляный",
            price: 530,
            quantity: 5,
            warehouse: "СПБ",
            deliveryDate: null,
            deliveryDateApproximate: false,
            link: "https://example.com/2",
          },
        });
        emit({
          type: "result",
          result: {
            supplier: "rossko",
            brand: "OtherBrand",
            article: query.article,
            title: "Другой бренд",
            price: 310,
            quantity: 3,
            warehouse: "СПБ",
            deliveryDate: null,
            deliveryDateApproximate: false,
            link: "https://example.com/3",
          },
        });
        emit({ type: "search_completed" });
      },
    },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const brandMann = randomUUID();
  const brandBosch = randomUUID();
  const brandFiltron = randomUUID();
  const catFilters = randomUUID();
  const orgId = randomUUID();
  const whId = randomUUID();
  const locationKey = `${orgId}|${whId}|`;

  const pSource = randomUUID();
  const pExistingBosch = randomUUID();
  const pZeroCost = randomUUID();
  const pDuplicateCard = randomUUID();
  const pCreatedFiltron = randomUUID();
  const pCreatedBosch = randomUUID();
  const unitPcs = randomUUID();

  const brands = [
    { id: brandMann, name: "MANN", synonyms: "Mann Filter", normalizeName: false },
    { id: brandBosch, name: "Bosch", synonyms: "BOSCH", normalizeName: true },
    { id: brandFiltron, name: "Filtron", synonyms: "", normalizeName: true },
  ];

  let cardFetchCalls = 0;
  let splitContextCalls = 0;
  let splitAttempts = 0;
  let lastZeroCostPayload = null;
  const mergePayloads = [];
  let duplicateMergedAway = false;
  let stopWorker = false;

  const browser = await chromium.launch({ headless: true });
  try {
    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, { method: "POST", ...json({}) });
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=25`, { headers: workerHeaders });

    const workerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=25`, { headers: workerHeaders }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
        if (job.options?.productEdit) {
          const req = job.options.productEdit;
          if (req.action === "brands") {
            const q = (req.query || "").toLowerCase();
            body.productEdit = {
              action: "brands",
              items: brands.filter((b) => !q || b.name.toLowerCase().includes(q)),
            };
          } else if (req.action === "mergeContext") {
            const contextMap = {
              [pSource]: {
                id: pSource,
                name: "Фильтр масляный | MANN",
                article: "W712/75",
                brand: "MANN",
                brandId: brandMann,
                category: "Фильтры",
                unit: "шт",
                unitId: unitPcs,
                physicalStock: 3,
                reservedStock: 0,
                freeStock: 3,
                hasZeroCostStock: false,
                barcodes: ["2000000000100"],
                oemCount: 1,
                applicabilityCount: 1,
                canBeMergedAsDuplicate: true,
                blockedReason: "",
              },
              [pDuplicateCard]: {
                id: pDuplicateCard,
                name: "Фильтр масляный MANN (старый дубль)",
                article: "W712/75",
                brand: "MANN",
                brandId: brandMann,
                category: "Фильтры",
                unit: "шт",
                unitId: unitPcs,
                physicalStock: 2,
                reservedStock: 0,
                freeStock: 2,
                hasZeroCostStock: false,
                barcodes: ["4011558712754"],
                oemCount: 0,
                applicabilityCount: 0,
                canBeMergedAsDuplicate: true,
                blockedReason: "",
              },
              [pZeroCost]: {
                id: pZeroCost,
                name: "Сайлентблок передний",
                article: "SB-100",
                brand: "MANN",
                brandId: brandMann,
                category: "Подвеска",
                unit: "шт",
                unitId: unitPcs,
                physicalStock: 2,
                reservedStock: 0,
                freeStock: 2,
                hasZeroCostStock: false,
                barcodes: [],
                oemCount: 0,
                applicabilityCount: 0,
                canBeMergedAsDuplicate: true,
                blockedReason: "",
              },
            };
            body.productEdit = {
              action: "mergeContext",
              ok: true,
              items: req.productIds.map((id) => contextMap[id]).filter(Boolean),
            };
          } else if (req.action === "mergeProducts") {
            mergePayloads.push(req);
            if (req.sourceIds.includes(pDuplicateCard)) duplicateMergedAway = true;
            body.productEdit = {
              action: "mergeProducts",
              ok: true,
              targetId: req.targetId,
              targetName: req.targetId === pSource ? "Фильтр масляный | MANN" : "Сайлентблок передний",
              mergedCount: req.sourceIds.length,
              movedQuantity: 2,
              resortingDocumentNumbers: ["УНФ-000909"],
              transferredBarcodesCount: 1,
              transferredReplacementsCount: 0,
              replacements: [
                { id: pExistingBosch, name: "Фильтр масляный | Bosch", article: "0451103316", brand: "Bosch", automatic: false },
                { id: pCreatedFiltron, name: "Фильтр масляный | Filtron", article: "OP575", brand: "Filtron", automatic: false },
              ],
              stock: 5,
              stockDetails: { original: 5, replacements: [] },
            };
          } else if (req.action === "splitContext") {
            splitContextCalls += 1;
            if (req.productId === pSource) {
              body.productEdit = {
                action: "splitContext",
                productId: pSource,
                ok: true,
                product: {
                  id: pSource,
                  name: "Фильтр масляный | MANN",
                  baseName: "Фильтр масляный",
                  article: "W712/75",
                  brand: "MANN",
                  brandId: brandMann,
                  category: "Фильтры",
                  categoryId: catFilters,
                  unit: "шт",
                  integerOnly: true,
                  hasOemOrApplicability: true,
                  canSplit: true,
                },
                barcodes: ["2000000000100"],
                locations: [{
                  key: locationKey,
                  organizationId: orgId,
                  organizationName: "Автосервис",
                  warehouseId: whId,
                  warehouseName: "Основной склад",
                  cellId: null,
                  cellName: "",
                  physicalStock: 3,
                  reservedStock: 0,
                  freeStock: 3,
                  costAmount: 1800,
                  zeroCost: false,
                  isOrderWarehouse: false,
                }],
              };
            } else {
              body.productEdit = {
                action: "splitContext",
                productId: pZeroCost,
                ok: true,
                product: {
                  id: pZeroCost,
                  name: "Сайлентблок передний",
                  baseName: "Сайлентблок передний",
                  article: "SB-100",
                  brand: "",
                  brandId: null,
                  category: "Подвеска",
                  categoryId: catFilters,
                  unit: "шт",
                  integerOnly: true,
                  hasOemOrApplicability: false,
                  canSplit: true,
                },
                barcodes: [],
                locations: [{
                  key: locationKey,
                  organizationId: orgId,
                  organizationName: "Автосервис",
                  warehouseId: whId,
                  warehouseName: "Основной склад",
                  cellId: null,
                  cellName: "",
                  physicalStock: 2,
                  reservedStock: 0,
                  freeStock: 2,
                  costAmount: 0,
                  zeroCost: true,
                  isOrderWarehouse: false,
                }],
              };
            }
          } else if (req.action === "splitProduct") {
            if (req.productId === pSource) {
              splitAttempts += 1;
              if (splitAttempts === 1) {
                // First submit simulates duplicate conflict on item 0 (Bosch already exists in 1C)
                body.productEdit = {
                  action: "splitProduct",
                  productId: pSource,
                  ok: false,
                  error: "В 1С уже есть карточка бренда «Bosch» с артикулом «0451103316»: Фильтр масляный | Bosch.",
                  duplicateConflict: {
                    itemIndex: 0,
                    existingProduct: { id: pExistingBosch, name: "Фильтр масляный | Bosch", article: "0451103316", brand: "Bosch" },
                  },
                };
              } else {
                // Second submit after 1-tap resolution succeeds
                assert.equal(req.items.length, 2);
                assert.equal(req.items[0].mode, "existing");
                assert.equal(req.items[0].targetId, pExistingBosch);
                assert.equal(req.items[1].mode, "new");
                assert.equal(req.items[1].name, "Фильтр масляный | Filtron");
                assert.equal(req.items[1].barcode, "");
                assert.equal(req.items[1].costPrice, 410);
                body.productEdit = {
                  action: "splitProduct",
                  productId: pSource,
                  ok: true,
                  resortingDocumentNumber: "УНФ-000777",
                  priceDocumentNumber: "УНФ-Ц001",
                  movedQuantity: 2,
                  sourceRemainingStock: 1,
                  sourceName: "Фильтр масляный | MANN",
                  sourceBrand: "MANN",
                  sourceBrandId: brandMann,
                  linkedCount: 3,
                  createdOrUpdated: [
                    { id: pExistingBosch, mode: "existing", name: "Фильтр масляный | Bosch", article: "0451103316", brand: "Bosch", quantityMoved: 1, barcode: "4047024111111", barcodeGenerated: false, purchasePrice: null, retailPrice: null },
                    { id: pCreatedFiltron, mode: "new", name: "Фильтр масляный | Filtron", article: "OP575", brand: "Filtron", quantityMoved: 1, barcode: "2000000000888", barcodeGenerated: true, purchasePrice: 410, retailPrice: 620 },
                  ],
                  replacements: [
                    { id: pExistingBosch, name: "Фильтр масляный | Bosch", article: "0451103316", brand: "Bosch", automatic: false },
                    { id: pCreatedFiltron, name: "Фильтр масляный | Filtron", article: "OP575", brand: "Filtron", automatic: false },
                  ],
                  stock: 3,
                  stockDetails: {
                    original: 1,
                    replacements: [
                      { id: pExistingBosch, name: "Фильтр масляный | Bosch", article: "0451103316", quantity: 1 },
                      { id: pCreatedFiltron, name: "Фильтр масляный | Filtron", article: "OP575", quantity: 1 },
                    ],
                  },
                };
              }
            } else {
              lastZeroCostPayload = req;
              body.productEdit = {
                action: "splitProduct",
                productId: pZeroCost,
                ok: true,
                resortingDocumentNumber: "УНФ-000778",
                priceDocumentNumber: "УНФ-Ц002",
                movedQuantity: 1,
                sourceRemainingStock: 1,
                sourceName: "Сайлентблок передний | MANN",
                sourceBrand: "MANN",
                sourceBrandId: brandMann,
                linkedCount: 2,
                createdOrUpdated: [
                  { id: pCreatedBosch, mode: "new", name: "Сайлентблок передний | Bosch", article: "SB-100", brand: "Bosch", quantityMoved: 1, barcode: "2000000000889", barcodeGenerated: true, purchasePrice: 495, retailPrice: 740 },
                ],
                replacements: [
                  { id: pCreatedBosch, name: "Сайлентблок передний | Bosch", article: "SB-100", brand: "Bosch", automatic: false },
                ],
                stock: 2,
                stockDetails: {
                  original: 1,
                  replacements: [{ id: pCreatedBosch, name: "Сайлентблок передний | Bosch", article: "SB-100", quantity: 1 }],
                },
              };
            }
          }
        } else if (job.options?.replacements) {
          body.replacements = {
            action: "search",
            items: [
              { id: pDuplicateCard, name: "Фильтр масляный MANN (старый дубль)", article: "W712/75", brand: "MANN" },
            ],
          };
        } else if (job.options?.productCard) {
          const req = job.options.productCard;
          if (req.view === "preview" || req.view === "card") {
            cardFetchCalls += 1;
            const isZero = req.id === pZeroCost;
            body.productCard = {
              id: req.id,
              view: req.view,
              data: {
                name: isZero ? "Сайлентблок передний" : "Фильтр масляный | MANN",
                article: isZero ? "SB-100" : "W712/75",
                brand: isZero ? "" : "MANN",
                brandId: isZero ? null : brandMann,
                category: isZero ? "Подвеска" : "Фильтры",
                categoryId: catFilters,
                unit: "шт",
                stock: isZero ? 2 : 3,
                stockDetails: { original: isZero ? 2 : 3, replacements: [] },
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
                period: { from: "2026-11-01", to: "2026-12-05" },
                prices: [],
                oem: [],
                applicability: [],
                replacements: [],
              },
            };
          }
        } else {
          const list = [
            { id: pSource, name: "Фильтр масляный | MANN", article: "W712/75", quantity: duplicateMergedAway ? 5 : 3, incoming: { original: 0, replacement: 0 }, stockDetails: { original: duplicateMergedAway ? 5 : 3, replacements: [] } },
            { id: pZeroCost, name: "Сайлентблок передний", article: "SB-100", quantity: 2, incoming: { original: 0, replacement: 0 }, stockDetails: { original: 2, replacements: [] } },
          ];
          if (!duplicateMergedAway) {
            list.push({ id: pDuplicateCard, name: "Фильтр масляный MANN (старый дубль)", article: "W712/75", quantity: 2, incoming: { original: 0, replacement: 0 }, stockDetails: { original: 2, replacements: [] } });
          }
          body.products = list;
          body.totalCount = list.length;
          body.priceTypes = [];
          if (job.options?.navigation) body.navigation = { categories: [], groups: [], oemBrands: [] };
        }

        await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
          method: "POST",
          ...json(body, workerHeaders),
        });
      }
    })();

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.click("#nomenclature-function-tab");
    await page.waitForSelector(`button.product-card-link:has-text("Фильтр масляный | MANN")`);

    // Scenario 1 (Desktop 1440px): split with duplicate conflict resolution + auto EAN-13
    await page.click(`button.product-card-link:has-text("Фильтр масляный | MANN")`);
    await page.waitForSelector(".product-card-split-trigger:not([hidden])");
    assert.equal(cardFetchCalls, 1);

    await page.click(".product-card-split-trigger");
    await page.waitForSelector(".product-split-form");

    // Fill Item #1: Bosch 0451103316 (will trigger duplicateConflict on first submit)
    const firstItem = page.locator(".product-split-item").nth(0);
    // Variant 1 check: inline scan button sits right next to barcode field on "Новая карточка", NOT big scan button on top
    assert.equal(await firstItem.locator(".product-split-scan-btn").count(), 0);
    assert.equal(await firstItem.locator(".product-split-barcode-row .product-split-barcode-scan").count(), 1);
    // Switch to Existing tab -> big "Сканировать штрихкод карточки" appears, then switch back
    await firstItem.locator(".product-split-mode-tab:has-text('Существующая')").click();
    assert.equal(await firstItem.locator(".product-split-scan-btn").count(), 1);
    await firstItem.locator(".product-split-mode-tab:has-text('Новая карточка')").click();

    await firstItem.locator('input[aria-label="Бренд для товара #1"]').fill("Bosch");
    await firstItem.locator(".product-card-brand-option:has-text('Bosch')").click();
    // Auto-copied name with new brand suffix!
    assert.equal(await firstItem.locator('input[aria-label="Наименование для товара #1"]').inputValue(), "Фильтр масляный | Bosch");
    await firstItem.locator('input[aria-label="Артикул для товара #1"]').fill("0451103316");

    // Even when source has non-zero cost, purchase price MUST be visible & required for new cards!
    assert.equal(await firstItem.locator('input[aria-label="Закупочная цена для товара #1"]').isVisible(), true);
    await page.click('.product-split-form button[type="submit"]');
    assert.match(await page.locator('.product-split-form [role="alert"]').textContent(), /Укажите закупочную цену/);
    await firstItem.locator('input[aria-label="Закупочная цена для товара #1"]').fill("520");

    // Draft preservation check 1: return "К карточке товара" and go back into "Разделить" -> 0 extra splitContext calls, all inputs intact!
    const splitCallsBeforeBack = splitContextCalls;
    await page.click(".product-card-back-btn");
    await page.waitForSelector(".product-card-split-trigger.has-draft");
    await page.click(".product-card-split-trigger");
    await page.waitForSelector(".product-split-form");
    assert.equal(splitContextCalls, splitCallsBeforeBack, "Returning to split draft must not refetch splitContext");
    assert.equal(await firstItem.locator('input[aria-label="Артикул для товара #1"]').inputValue(), "0451103316");
    assert.equal(await firstItem.locator('input[aria-label="Закупочная цена для товара #1"]').inputValue(), "520");

    // Draft preservation check 2: minimize card A during split, open & minimize card B, restore A from dock (0 extra GETs!)
    const cardFetchesBeforeMinimize = cardFetchCalls;
    await page.click(".product-card-minimize-trigger");
    await page.waitForSelector("#nomenclature-card-dock:not([hidden])");
    assert.match(await page.locator("#nomenclature-card-dock").textContent(), /Фильтр масляный \| MANN/);
    assert.match(await page.locator("#nomenclature-card-dock").textContent(), /Разделение/);

    await page.click(`button.product-card-link:has-text("Сайлентблок передний")`);
    await page.waitForSelector(".product-card-minimize-trigger");
    await page.click(".product-card-minimize-trigger");
    assert.equal(await page.locator("#nomenclature-card-dock .nomenclature-dock-item").count(), 2);
    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "desktop-dock.png") });
    }
    // Close card B directly from the dock
    await page.locator('#nomenclature-card-dock .nomenclature-dock-close[aria-label*="Сайлентблок"]').click();
    assert.equal(await page.locator("#nomenclature-card-dock .nomenclature-dock-item").count(), 1);
    // Restore card A from dock -> instantly back in split draft with 0 extra card/split GETs!
    await page.locator('#nomenclature-card-dock .nomenclature-dock-open:has-text("Фильтр масляный")').click();
    await page.waitForSelector(".product-split-form");
    assert.equal(cardFetchCalls, cardFetchesBeforeMinimize + 1, "Restoring minimized card A must do 0 extra card GETs");
    assert.equal(splitContextCalls, splitCallsBeforeBack, "Restoring minimized split draft must do 0 extra splitContext calls");
    assert.equal(await firstItem.locator('input[aria-label="Артикул для товара #1"]').inputValue(), "0451103316");
    assert.equal(await firstItem.locator('input[aria-label="Закупочная цена для товара #1"]').inputValue(), "520");

    // Add Item #2: Filtron OP575 (empty barcode => auto EAN-13!)
    await page.click(".product-split-add-row");
    const secondItem = page.locator(".product-split-item").nth(1);
    await secondItem.locator('input[aria-label="Бренд для товара #2"]').fill("Filtron");
    await secondItem.locator(".product-card-brand-option:has-text('Filtron')").click();
    assert.equal(await secondItem.locator('input[aria-label="Наименование для товара #2"]').inputValue(), "Фильтр масляный | Filtron");
    await secondItem.locator('input[aria-label="Артикул для товара #2"]').fill("OP575");
    await secondItem.locator('input[aria-label="Закупочная цена для товара #2"]').fill("410");

    // First submit triggers 409 duplicateConflict
    await page.click('.product-split-form button[type="submit"]');
    await page.waitForSelector(".product-split-conflict");
    await page.click(".product-split-conflict button:has-text('Перенести остаток на эту карточку')");

    // Second submit succeeds
    await page.click('.product-split-form button[type="submit"]');
    await page.waitForSelector(".product-split-result");
    const resultText = await page.locator(".product-split-result").textContent();
    assert.match(resultText, /УНФ-000777/);
    assert.match(resultText, /установка цен № УНФ-Ц001/);
    assert.match(resultText, /закуп 410,00/);
    assert.match(resultText, /розница 620,00/);
    assert.match(resultText, /Создан новый EAN-13: 2000000000888/);

    // Return to source card -> 0 extra GETs, updated replacements immediately visible
    await page.click(".product-split-result button:has-text('К исходной карточке')");
    await page.waitForSelector(".product-card-replacements");
    assert.equal(cardFetchCalls, 2, "Must update source card in place with 0 extra GETs (only 1 for card A + 1 for card B)");
    assert.match(await page.locator(".product-card-replacements").textContent(), /Filtron/);

    // Scenario 1B (Desktop 1440px): Merge duplicate from INSIDE the product card
    await page.click(".product-card-merge-trigger");
    await page.waitForSelector(".product-merge-form");
    await page.locator(".product-merge-adder input[type='search']").fill("дубль");
    await page.locator(".product-merge-adder .product-card-brand-option:has-text('старый дубль')").click();
    await page.waitForSelector(`.product-merge-card[data-merge-product-id="${pDuplicateCard}"]`);
    // Return to card and back to merge -> draft with added duplicate is preserved!
    await page.click(".product-card-back-btn");
    await page.waitForSelector(".product-card-merge-trigger.has-draft");
    await page.click(".product-card-merge-trigger");
    await page.waitForSelector(`.product-merge-card[data-merge-product-id="${pDuplicateCard}"]`);
    await page.click('.product-merge-form button[type="submit"]');
    await page.waitForSelector(".product-split-result");
    assert.match(await page.locator(".product-split-result").textContent(), /УНФ-000909/);
    assert.equal(mergePayloads.length, 1);
    assert.equal(mergePayloads[0].targetId, pSource);
    assert.deepEqual(mergePayloads[0].sourceIds, [pDuplicateCard]);
    await page.click(".product-split-result button:has-text('Готово')");
    await page.waitForSelector(".product-card-toolbar");
    assert.equal(cardFetchCalls, 2, "Merging into current card must update card in place with 0 extra GETs");
    await page.click(".product-card-header button:has-text('Закрыть')");

    // Scenario 2 (Mobile phone 390px): redesigned 1-row header + toolbar + zero-cost + quick pricing + assigning empty source brand
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForSelector(`button.product-card-link:has-text("Сайлентблок передний")`);
    await page.click(`button.product-card-link:has-text("Сайлентблок передний")`);
    await page.waitForSelector(".product-card-split-trigger:not([hidden])");

    // Verify mobile card header stays 1 clean row (h2 + Закрыть) and toolbar sits cleanly below
    const mobileHeaderGeometry = await page.evaluate(() => {
      const h2 = document.querySelector(".product-card-header h2");
      const header = document.querySelector(".product-card-header");
      const toolbar = document.querySelector(".product-card-toolbar");
      const dialog = document.querySelector("dialog.product-card");
      const h2Rect = h2.getBoundingClientRect();
      const headerRect = header.getBoundingClientRect();
      const toolbarRect = toolbar.getBoundingClientRect();
      const toolbarButtons = [...toolbar.querySelectorAll("button")];
      return {
        h2Width: h2Rect.width,
        h2Height: h2Rect.height,
        toolbarBelowHeader: toolbarRect.top >= headerRect.bottom - 1,
        toolbarCount: toolbarButtons.length,
        toolbarButtonOverflow: Math.max(...toolbarButtons.map((b) => b.scrollWidth - b.clientWidth)),
        dialogOverflow: dialog.scrollWidth - dialog.clientWidth,
      };
    });
    assert.ok(mobileHeaderGeometry.h2Width >= 190, `Expected wide readable mobile title, got ${mobileHeaderGeometry.h2Width}px`);
    assert.ok(mobileHeaderGeometry.h2Height <= 90, `Title wrapped too tall on mobile: ${mobileHeaderGeometry.h2Height}px`);
    assert.equal(mobileHeaderGeometry.toolbarBelowHeader, true, "Card action toolbar must sit below sticky header");
    assert.ok(mobileHeaderGeometry.toolbarCount >= 3, `Toolbar must show stock & catalog actions, got ${mobileHeaderGeometry.toolbarCount}`);
    assert.ok(mobileHeaderGeometry.toolbarButtonOverflow <= 1, `Toolbar button text/icon clipped: ${mobileHeaderGeometry.toolbarButtonOverflow}px`);
    assert.ok(mobileHeaderGeometry.dialogOverflow <= 2, `Unexpected horizontal overflow on card: ${mobileHeaderGeometry.dialogOverflow}px`);
    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "mobile-card-redesigned.png") });
    }

    await page.click(".product-card-split-trigger");
    await page.waitForSelector(".product-split-warning:not([hidden])");
    const splitFormText = await page.locator(".product-split-form").textContent();
    assert.ok(!splitFormText.includes("undefined"), "Split form must never render literal undefined text");
    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "mobile-split-top.png") });
    }

    // Client-side validation: typing brand without selecting from list must show clear error
    const mobileItem = page.locator(".product-split-item").nth(0);
    await mobileItem.locator('input[aria-label="Бренд для товара #1"]').fill("Bosch");
    await page.click('.product-split-form button[type="submit"]');
    assert.match(await page.locator('.product-split-form [role="alert"]').textContent(), /Выберите бренд из списка/);

    // Assign brand to empty-brand source card
    const sourceBrandInput = page.locator(".product-split-source-brand input[type='search']");
    await sourceBrandInput.fill("MANN");
    await page.locator(".product-split-source-brand .product-card-brand-option:has-text('MANN')").click();

    // Select Bosch for separated item #1 & verify suffix sync even after manual name edit
    await mobileItem.locator('input[aria-label="Бренд для товара #1"]').fill("Bosch");
    await mobileItem.locator(".product-card-brand-option:has-text('Bosch')").click();
    await mobileItem.locator('input[aria-label="Наименование для товара #1"]').fill("Сайлентблок передний усиленный | Bosch");
    await mobileItem.locator('input[aria-label="Бренд для товара #1"]').fill("Filtron");
    await mobileItem.locator(".product-card-brand-option:has-text('Filtron')").click();
    assert.equal(await mobileItem.locator('input[aria-label="Наименование для товара #1"]').inputValue(), "Сайлентблок передний усиленный | Filtron");
    await mobileItem.locator('input[aria-label="Бренд для товара #1"]').fill("Bosch");
    await mobileItem.locator(".product-card-brand-option:has-text('Bosch')").click();
    assert.equal(await mobileItem.locator('input[aria-label="Наименование для товара #1"]').inputValue(), "Сайлентблок передний усиленный | Bosch");

    await mobileItem.locator("button:has-text('Взять «SB-100»')").click();

    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await mobileItem.locator(".product-split-barcode-row").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "mobile-split-barcode-v1.png") });
    }

    // Run quick pricing and apply min price (495 ₽ for Bosch, excluding 310 ₽ OtherBrand by default)
    await mobileItem.locator(".product-split-quick-price-btn").click();
    await mobileItem.locator(".mini-pricing__summary").waitFor();
    const pricingSummary = await mobileItem.locator(".mini-pricing__summary").textContent();
    assert.match(pricingSummary, /495,00/);
    await mobileItem.locator(".mini-pricing__summary button:has-text('Взять мин.')").click();
    assert.equal(await mobileItem.locator('input[aria-label="Закупочная цена для товара #1"]').inputValue(), "495");

    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "mobile-split-form.png") });
    }

    // Check no horizontal overflow on 390px phone viewport
    const overflow = await page.evaluate(() => {
      const dialog = document.querySelector("dialog.product-card");
      return dialog.scrollWidth - dialog.clientWidth;
    });
    assert.ok(overflow <= 2, `Unexpected horizontal overflow on 390px phone viewport: ${overflow}px`);

    await page.click('.product-split-form button[type="submit"]');
    await page.waitForSelector(".product-split-result");
    assert.ok(lastZeroCostPayload);
    assert.equal(lastZeroCostPayload.sourceBrandId, brandMann);
    assert.equal(lastZeroCostPayload.items[0].costPrice, 495);
    assert.equal(searchCalls.length, 1);
    await page.click(".product-card-header button:has-text('Закрыть')");

    // Scenario 3 (Mobile phone 390px): Touch multi-select in nomenclature list + Merge dialog
    await page.waitForSelector("#nomenclature-select-mode");
    await page.click("#nomenclature-select-mode");
    assert.equal(await page.locator("#nomenclature-select-mode").getAttribute("aria-pressed"), "true");
    // Tap directly on product names in select mode -> selects rows without opening product card!
    await page.click(`button.product-card-link:has-text("Фильтр масляный | MANN")`);
    await page.click(`button.product-card-link:has-text("Сайлентблок передний")`);
    assert.equal(await page.locator("dialog.product-card[open]").count(), 0, "Select mode tap must not open card");
    await page.waitForSelector("#nomenclature-merge-products:not([disabled])");
    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "mobile-list-multiselect.png") });
    }

    await page.click("#nomenclature-merge-products");
    await page.waitForSelector("#nomenclature-merge-dialog[open] .product-merge-form");
    // Minimize merge dialog on 390px phone -> verify dock on mobile, then restore & complete merge
    await page.click("#nomenclature-merge-minimize");
    await page.waitForSelector("#nomenclature-card-dock:not([hidden])");
    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "mobile-dock.png") });
    }
    const mobileDockOverflow = await page.evaluate(() => {
      const dock = document.getElementById("nomenclature-card-dock");
      return dock.scrollWidth - dock.clientWidth;
    });
    assert.ok(mobileDockOverflow <= 2, `Unexpected horizontal overflow on mobile dock: ${mobileDockOverflow}px`);
    await page.locator('#nomenclature-card-dock .nomenclature-dock-open:has-text("Объединение карточек")').click();
    await page.waitForSelector("#nomenclature-merge-dialog[open] .product-merge-form");
    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "mobile-merge-dialog.png") });
    }
    const mergeDialogOverflow = await page.evaluate(() => {
      const dialog = document.getElementById("nomenclature-merge-dialog");
      return dialog.scrollWidth - dialog.clientWidth;
    });
    assert.ok(mergeDialogOverflow <= 2, `Unexpected horizontal overflow on mobile merge dialog: ${mergeDialogOverflow}px`);
    await page.click('#nomenclature-merge-dialog .product-merge-form button[type="submit"]');
    await page.waitForSelector("#nomenclature-merge-dialog .product-split-result");
    assert.equal(mergePayloads.length, 2);
    await page.click("#nomenclature-merge-dialog button:has-text('Готово')");
    await page.waitForSelector("#nomenclature-merge-dialog", { state: "hidden" });
    assert.equal(await page.locator("#nomenclature-select-mode").getAttribute("aria-pressed"), "false");

    stopWorker = true;
    await workerLoop;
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
