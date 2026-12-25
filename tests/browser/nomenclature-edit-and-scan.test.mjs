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

test("browser scans barcode to add interchangeable product, edits product card, and bulk-edits selected rows", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-browser-edit-scan-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const p1 = randomUUID();
  const p2 = randomUUID();
  const p3 = randomUUID();
  const brandMahle = randomUUID();
  const brandMann = randomUUID();
  const catFilters = randomUUID();
  const catOils = randomUUID();

  let cardState = {
    name: "Фильтр масляный | MAHLE",
    article: "OC90",
    brand: "MAHLE",
    brandId: brandMahle,
    category: "Фильтры",
    categoryId: catFilters,
    replacements: [],
  };
  let cardFetchCount = 0;
  let bulkEdits = [];
  let stopWorker = false;

  const browser = await chromium.launch({ headless: true });
  try {
    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST", ...json({}),
    });
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=45`, { headers: workerHeaders });

    const createdBrands = [];
    const workerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=45`, { headers: workerHeaders }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        if (typeof job.barcode === "string" && job.barcode.length > 0 && !job.options) {
          const makeLookupProduct = (id, name) => ({
            id,
            name,
            characteristicId: null,
            characteristicName: null,
            prices: { purchase: null, retail: null, retailCashless: null },
            statistics: { stockWithOrders: 3, unit: "шт", monthlySales: null },
          });
          let products = [];
          if (job.barcode === "4601234567890") {
            products = [makeLookupProduct(p2, "Фильтр W712/75 | MANN-FILTER")];
          } else if (job.barcode === "4609999999999") {
            products = [
              makeLookupProduct(p2, "Фильтр W712/75 | MANN-FILTER"),
              makeLookupProduct(p3, "Фильтр P550 | BOSCH"),
            ];
          }
          await fetch(`${origin}/api/integration/1c/nomenclature/results`, {
            method: "POST",
            ...json({
              requestId: job.id,
              leaseId: job.leaseId,
              status: products.length ? "found" : "not_found",
              products,
            }, workerHeaders),
          }).catch(() => null);
          continue;
        }
        let body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
        if (job.options?.productEdit) {
          const req = job.options.productEdit;
          if (req.action === "brands") {
            const all = [
              { id: brandMahle, name: "MAHLE" },
              { id: brandMann, name: "MANN-FILTER" },
              ...createdBrands,
            ];
            const items = req.query ? all.filter((b) => b.name.toLowerCase().includes(req.query.toLowerCase())) : all;
            body.productEdit = { action: "brands", items };
          } else if (req.action === "createBrand") {
            const normalized = req.normalizeName
              ? req.name.toLowerCase().replace(/(^|\s)\S/g, (ch) => ch.toUpperCase())
              : req.name;
            const created = { id: randomUUID(), name: normalized };
            createdBrands.push(created);
            body.productEdit = { action: "createBrand", ok: true, brand: created };
          } else if (req.action === "categories") {
            body.productEdit = {
              action: "categories",
              items: [
                { id: catFilters, name: "Фильтры" },
                { id: catOils, name: "Масла" },
              ],
            };
          } else if (req.action === "update") {
            const brandName = req.brandId === brandMann ? "MANN-FILTER" : req.brandId === brandMahle ? "MAHLE" : "";
            const categoryName = req.categoryId === catOils ? "Масла" : req.categoryId === catFilters ? "Фильтры" : "";
            const base = req.name.replace(/\s*\|\s*[^|]+$/, "").trim();
            const fullName = brandName ? `${base} | ${brandName}` : base;
            const renamedCount = req.applyNameToReplacements ? cardState.replacements.length : 0;
            if (req.applyNameToReplacements) {
              cardState.replacements = cardState.replacements.map((r) => ({
                ...r,
                name: r.brand ? `${base} | ${r.brand}` : base,
              }));
            }
            cardState = {
              ...cardState,
              name: fullName,
              article: req.article,
              brand: brandName,
              brandId: req.brandId,
              category: categoryName,
              categoryId: req.categoryId,
            };
            body.productEdit = {
              action: "update",
              productId: req.productId,
              ok: true,
              name: cardState.name,
              article: cardState.article,
              brand: cardState.brand,
              brandId: cardState.brandId,
              category: cardState.category,
              categoryId: cardState.categoryId,
              renamedReplacementsCount: renamedCount,
              replacements: cardState.replacements,
              stock: 2 + cardState.replacements.length * 3,
              stockDetails: {
                original: 2,
                replacements: cardState.replacements.map((r) => ({ id: r.id, name: r.name, article: r.article, quantity: 3 })),
              },
            };
          } else if (req.action === "bulkUpdate") {
            bulkEdits.push(req);
            body.productEdit = { action: "bulkUpdate", ok: true, updatedCount: req.productIds.length };
          }
        } else if (job.options?.replacements) {
          const req = job.options.replacements;
          if (req.action === "add" && req.targetId === p2) {
            const added = { id: p2, name: "Фильтр W712/75 | MANN-FILTER", article: "W712/75", brand: "MANN-FILTER", automatic: false };
            cardState.replacements = [...cardState.replacements.filter((r) => r.id !== p2), added];
            body.replacements = {
              action: "add",
              productId: req.productId,
              ok: true,
              addedProduct: { id: added.id, name: added.name, article: added.article, brand: added.brand },
              linkedCount: 2,
              replacements: cardState.replacements,
              stock: 5,
              stockDetails: { original: 2, replacements: [{ id: p2, name: added.name, article: added.article, quantity: 3 }] },
            };
          } else if (req.action === "add" && req.targetId === p3) {
            const added = { id: p3, name: "Фильтр P550 | BOSCH", article: "P550", brand: "BOSCH", automatic: false };
            cardState.replacements = [...cardState.replacements, added];
            body.replacements = {
              action: "add",
              productId: req.productId,
              ok: true,
              linkedCount: 3,
              replacements: cardState.replacements,
              stock: 8,
              stockDetails: {
                original: 2,
                replacements: cardState.replacements.map((r) => ({ id: r.id, name: r.name, article: r.article, quantity: 3 })),
              },
            };
          }
        } else if (job.options?.productCard) {
          cardFetchCount += 1;
          body.productCard = {
            id: job.options.productCard.id,
            view: job.options.productCard.view,
            data: job.options.productCard.view === "preview" ? {
              name: cardState.name,
              article: cardState.article,
              brand: cardState.brand,
              brandId: cardState.brandId,
              category: cardState.category,
              categoryId: cardState.categoryId,
              unit: "шт",
              stock: 2,
              stockDetails: { original: 2, replacements: [] },
              image: null, incoming: null, monthlySales: null, average: null, recommendation: null,
              period: { from: "2026-11-01", to: "2026-12-01" },
              prices: [], oem: [], applicability: [],
              replacements: cardState.replacements,
              canEditReplacements: true,
              canEditProduct: true,
              detailsPending: false,
              priceTypes: [],
              defaultPriceTypes: [],
            } : null,
          };
        } else {
          body.products = [
            { id: p1, name: cardState.name, article: cardState.article, quantity: 2, incoming: { original: 0, replacement: 0 }, stockDetails: { original: 2, replacements: [] } },
            { id: p2, name: "Фильтр W712/75 | MANN-FILTER", article: "W712/75", quantity: 3, incoming: { original: 0, replacement: 0 }, stockDetails: { original: 3, replacements: [] } },
          ];
          body.totalCount = 2;
          body.priceTypes = [];
          if (job.options?.navigation) body.navigation = { categories: [], groups: [], oemBrands: [] };
        }
        await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
          method: "POST", ...json(body, workerHeaders),
        }).catch(() => null);
      }
    })();

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);

    // Stub camera & ZXing to emit queued barcodes when decodeFromStream is called
    await page.addInitScript(() => {
      window.__scanQueue = ["4601234567890", "4609999999999"];
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            const canvas = document.createElement("canvas");
            canvas.width = 64;
            canvas.height = 64;
            canvas.getContext("2d").fillRect(0, 0, 64, 64);
            return canvas.captureStream(5);
          },
        },
      });
      window.ZXingBrowser = {
        BrowserMultiFormatReader: class {
          decodeFromCanvas() { return null; }
          async decodeFromStream(_stream, _video, callback) {
            const next = window.__scanQueue.shift();
            const controls = { stop() {} };
            setTimeout(() => {
              if (next) callback({ getText: () => next }, null, controls);
            }, 30);
            return controls;
          }
        },
      };
    });

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.includes("/vendor/zxing-browser.min.js")) {
        return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
      }
      if (!url.pathname.startsWith("/api/") || url.pathname.startsWith("/api/nomenclature/")) return route.continue();
      const responses = {
        "/api/auth/session": { enabled: false, user: null }, "/api/repairs": { repairs: [] },
        "/api/suppliers/sessions": { sessions: [] }, "/api/applicability/api-key": { configured: false },
        "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
        "/api/garage/vehicles": { vehicles: [] },
      };
      return route.fulfill({ json: responses[url.pathname] ?? { articles: [], brandCounts: [], hasMore: false } });
    });

    // Open product card for p1 (classic/mobile mode so we exercise camera scan & mobile edit comboboxes)
    await page.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"));
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.locator("#nomenclature-function-tab").click();
    await page.waitForSelector('#nomenclature-stock-rows tr');

    // Open product card for p1 and reveal replacements via "Операции -> Добавить замену" (hidden while empty)
    await page.locator("#nomenclature-stock-rows .product-card-link").first().click();
    await page.waitForSelector(".product-card[open] .mt-prod-ops-toggle");
    await page.click(".mt-prod-ops-toggle");
    await page.locator('.mt-prod-ops-drawer button:has-text("Добавить замену")').click();
    await page.waitForSelector(".product-card[open] .product-card-replacements-scan");
    assert.equal(cardFetchCount, 1);

    // 1. Scan-add single matching product -> staged locally (NOT written to 1C until "Записать"!)
    await page.click(".product-card-replacements-scan");
    await page.waitForSelector('.product-card-replacements-list td:has-text("W712/75")');
    assert.equal(cardState.replacements.length, 0, "Scanned replacement must stay staged until Записать");
    await page.waitForSelector(".mt-prod-save-bar");

    // 2. Scan-add ambiguous barcode -> opens picker with 2 candidates -> stage P550 -> click "Записать" to commit both!
    await page.click(".product-card-replacements-scan");
    await page.waitForSelector('.product-card-picker-item:has-text("P550")');
    await page.locator('.product-card-picker-item:has-text("P550") .product-card-picker-add').click();
    await page.waitForSelector('.product-card-replacements-list td:has-text("P550")');
    assert.equal(cardState.replacements.length, 0, "Picked replacement must stay staged until Записать");
    await page.locator(".mt-prod-save-bar").getByRole("button", { name: "Записать" }).click();
    await page.locator(".mt-prod-save-bar").waitFor({ state: "hidden" });
    assert.equal(cardState.replacements.length, 2, "Both staged replacements committed on Записать");

    // 3. Edit product name, article, brand, category + apply name to replacements
    await page.click(".product-card-edit-trigger");
    await page.waitForSelector(".product-card-edit-form");
    const nameInput = page.locator("#mt-prod-edit-name");
    const articleInput = page.locator("#mt-prod-edit-article");
    await nameInput.fill("Фильтр масляный новый");
    await articleInput.fill("OC-90-NEW");
    const brandInput = page.locator("#mt-prod-edit-brand");
    await brandInput.click();
    await brandInput.fill("MANN");
    await page.waitForSelector(`.mt-picker-option[data-combo-option-id="${brandMann}"]`);
    await page.click(`.mt-picker-option[data-combo-option-id="${brandMann}"]`);
    assert.equal(await nameInput.inputValue(), "Фильтр масляный новый | MANN-FILTER");
    const catInput = page.locator("#mt-prod-edit-category");
    await catInput.click();
    await catInput.fill("Масл");
    await page.waitForSelector(`.mt-picker-option[data-combo-option-id="${catOils}"]`);
    await page.click(`.mt-picker-option[data-combo-option-id="${catOils}"]`);
    await page.locator(".product-card-edit-replacements input[type='checkbox']").check();
    await page.click('.product-card-edit-form button[type="submit"]');

    await page.waitForSelector('#product-card-title:has-text("Фильтр масляный новый | MANN-FILTER")');
    assert.equal(cardFetchCount, 1, "Saving edit updates card in-place without an extra GET");
    assert.match(await page.locator(".mt-prod-identity").textContent(), /OC-90-NEW/);
    assert.match(await page.locator(".mt-prod-identity").textContent(), /Масла/);
    assert.match(await page.locator(".product-card-replacements-list").textContent(), /Фильтр масляный новый \| BOSCH/);

    // 3b. Verify inline brand creation inside product card edit when brand is not found
    await page.click(".product-card-edit-trigger");
    await page.waitForSelector(".product-card-edit-form");
    await page.locator("#mt-prod-edit-brand").click();
    await page.locator("#mt-prod-edit-brand").fill("KYB");
    await page.waitForSelector('[data-mt-picker-create-brand="true"]:has-text("Создать бренд «KYB»")');
    await page.click('[data-mt-picker-create-brand="true"]');
    await page.waitForSelector(".product-card-edit-form .brand-creator-panel");
    await page.locator(".product-card-edit-form .brand-creator-normalize input[type='checkbox']").uncheck();
    await page.click('.product-card-edit-form .brand-creator-actions button:has-text("Создать бренд")');
    await page.waitForFunction(() => document.querySelector("#mt-prod-edit-brand")?.value === "KYB");
    assert.equal(createdBrands.length, 1);
    assert.equal(createdBrands[0].name, "KYB");
    await page.click('.product-card-edit-actions button:has-text("Отмена")');
    await page.waitForSelector(".product-card-edit-trigger");

    // Close product card
    await page.click('.product-card-header button:has-text("Закрыть")');
    await page.waitForSelector(".product-card", { state: "hidden" });

    // 4. Bulk edit brand & category for 2 selected rows in nomenclature list
    await page.waitForSelector("#nomenclature-stock-rows tr");
    const listRows = page.locator("#nomenclature-stock-rows tr");
    await listRows.nth(0).locator("td:nth-child(2)").click();
    await listRows.nth(1).locator("td:nth-child(2)").click({ modifiers: ["Control"] });
    const bulkBtn = page.locator("#nomenclature-bulk-edit");
    await bulkBtn.waitFor({ state: "visible" });
    await bulkBtn.click();
    await page.waitForSelector("#nomenclature-bulk-edit-dialog[open]");
    await page.fill("#nomenclature-bulk-edit-brand", "MAHLE");
    await page.waitForSelector('#nomenclature-bulk-edit-brand-list .product-card-brand-option:has-text("MAHLE")');
    await page.click('#nomenclature-bulk-edit-brand-list .product-card-brand-option:has-text("MAHLE")');
    await page.fill("#nomenclature-bulk-edit-category", "Фильтр");
    await page.locator(`#nomenclature-bulk-edit-dialog .dg-combo__menu [data-combo-option-id="${catFilters}"]`).click();
    await page.click("#nomenclature-bulk-edit-submit");
    await page.waitForSelector("#nomenclature-bulk-edit-dialog", { state: "hidden" });
    assert.equal(bulkEdits.length, 1);
    assert.equal(bulkEdits[0].brandId, brandMahle);
    assert.equal(bulkEdits[0].categoryId, catFilters);

    // 5. Verify mobile viewport layout (390px) has no horizontal overflow in product card edit
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#nomenclature-stock-rows .product-card-link").first().click();
    await page.waitForSelector(".product-card[open] .product-card-edit-trigger");
    await page.click(".product-card-edit-trigger");
    await page.waitForSelector(".product-card-edit-form");
    const overflow = await page.locator(".product-card").evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, `Mobile product card edit should not overflow horizontally (overflow=${overflow})`);

    stopWorker = true;
    await workerLoop;
    await context.close();
  } finally {
    stopWorker = true;
    await browser.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
