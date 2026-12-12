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

const compactKey = (value) => String(value ?? "").toUpperCase().replace(/Ё/g, "Е").replace(/[^0-9A-ZА-Я]/g, "");
const normalize1C = (value) => String(value ?? "").replace(/\u00a0/g, " ").trim()
  .toLocaleLowerCase("ru-RU")
  .replace(/(^|[^0-9A-Za-zА-Яа-яЁё])([A-Za-zА-Яа-яЁё])/g, (_, sep, ch) => sep + ch.toLocaleUpperCase("ru-RU"));

const replaceSuffix1C = (rawName, oldName, newName) => {
  const result = String(rawName ?? "").trim();
  const suffix = ` | ${oldName}`;
  if (!result.endsWith(suffix)) return result;
  const base = result.slice(0, result.length - suffix.length).trim();
  return `${base} | ${newName}`;
};

test("browser edits brands identically to 1C (directory + product card) and renames all brand products", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-browser-brand-edit-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const brandMann = randomUUID();
  const brandMahle = randomUUID();
  const p1 = randomUUID();
  const p2 = randomUUID();
  const p3 = randomUUID();
  const catFilters = randomUUID();

  const brands = new Map([
    [brandMann, { id: brandMann, name: "MANN", synonyms: "Mann Filter", normalizeName: false }],
    [brandMahle, { id: brandMahle, name: "Mahle", synonyms: "Knecht", normalizeName: true }],
  ]);
  const products = [
    { id: p1, name: "Фильтр масляный | MANN", article: "W712/75", brandId: brandMann, categoryId: catFilters, category: "Фильтры", quantity: 3 },
    { id: p2, name: "Фильтр воздушный | MANN", article: "C27009", brandId: brandMann, categoryId: catFilters, category: "Фильтры", quantity: 5 },
    { id: p3, name: "Фильтр масляный | Mahle", article: "OC90", brandId: brandMahle, categoryId: catFilters, category: "Фильтры", quantity: 2 },
  ];

  let getBrandCalls = 0;
  let listBrandCalls = 0;
  let cardFetchCalls = 0;
  let stopWorker = false;

  const browser = await chromium.launch({ headless: true });
  try {
    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST", ...json({}),
    });
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=38`, { headers: workerHeaders });

    const workerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=38`, { headers: workerHeaders }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
        if (job.options?.productEdit) {
          const req = job.options.productEdit;
          if (req.action === "brands") {
            listBrandCalls += 1;
            const q = (req.query || "").toLowerCase();
            const items = [...brands.values()]
              .filter((b) => !q || b.name.toLowerCase().includes(q) || b.synonyms.toLowerCase().includes(q))
              .sort((a, b) => a.name.localeCompare(b.name, "ru-RU"));
            body.productEdit = { action: "brands", items };
          } else if (req.action === "getBrand") {
            getBrandCalls += 1;
            const found = brands.get(req.brandId);
            body.productEdit = found
              ? { action: "getBrand", brandId: req.brandId, ok: true, brand: found }
              : { action: "getBrand", brandId: req.brandId, ok: false, error: "Бренд не найден в 1С." };
          } else if (req.action === "createBrand") {
            const name = req.normalizeName ? normalize1C(req.name) : req.name.trim();
            const created = { id: randomUUID(), name, synonyms: req.synonyms || "", normalizeName: Boolean(req.normalizeName) };
            brands.set(created.id, created);
            body.productEdit = { action: "createBrand", ok: true, brand: created };
          } else if (req.action === "updateBrand") {
            const existing = brands.get(req.brandId);
            const nextName = req.normalizeName ? normalize1C(req.name) : req.name.trim();
            const nextKey = compactKey(nextName);
            const nextSyns = String(req.synonyms || "").split(/[,;\n\r]+/).map((s) => s.trim()).filter(Boolean);
            let conflict = "";
            for (const other of brands.values()) {
              if (other.id === req.brandId) continue;
              if (compactKey(other.name) === nextKey) {
                conflict = `Бренд «${nextName}» уже существует в справочнике: «${other.name}».`;
                break;
              }
              for (const s of nextSyns) {
                if (compactKey(s) === compactKey(other.name)) {
                  conflict = `Синоним «${s}» совпадает с наименованием существующего бренда «${other.name}».`;
                  break;
                }
              }
              if (conflict) break;
            }
            if (!existing) {
              body.productEdit = { action: "updateBrand", brandId: req.brandId, ok: false, error: "Бренд не найден." };
            } else if (conflict) {
              body.productEdit = { action: "updateBrand", brandId: req.brandId, ok: false, error: conflict };
            } else {
              const previousName = existing.name;
              const saved = { id: existing.id, name: nextName, synonyms: (req.synonyms || "").trim(), normalizeName: Boolean(req.normalizeName) };
              brands.set(saved.id, saved);
              let updatedProductsCount = 0;
              if (previousName !== saved.name) {
                for (const item of products) {
                  if (item.brandId !== saved.id) continue;
                  const renamed = replaceSuffix1C(item.name, previousName, saved.name);
                  if (renamed !== item.name) {
                    item.name = renamed;
                    updatedProductsCount += 1;
                  }
                }
              }
              body.productEdit = {
                action: "updateBrand",
                brandId: saved.id,
                ok: true,
                brand: saved,
                previousName,
                updatedProductsCount,
              };
            }
          } else if (req.action === "categories") {
            body.productEdit = { action: "categories", items: [{ id: catFilters, name: "Фильтры" }] };
          } else if (req.action === "categoryRules") {
            body.productEdit = { action: "categoryRules", rules: [] };
          }
        } else if (job.options?.productCard) {
          cardFetchCalls += 1;
          const item = products.find((p) => p.id === job.options.productCard.id);
          const brandObj = brands.get(item.brandId);
          body.productCard = {
            id: item.id,
            view: job.options.productCard.view,
            data: job.options.productCard.view === "preview" ? {
              name: item.name,
              article: item.article,
              brand: brandObj.name,
              brandId: brandObj.id,
              category: item.category,
              categoryId: item.categoryId,
              unit: "шт",
              stock: item.quantity,
              stockDetails: { original: item.quantity, replacements: [] },
              image: null, incoming: null, monthlySales: null, average: null, recommendation: null,
              period: { from: "2026-11-01", to: "2026-12-01" },
              prices: [], oem: [], applicability: [],
              replacements: [],
              canEditReplacements: true,
              canEditProduct: true,
              detailsPending: false,
              priceTypes: [],
              defaultPriceTypes: [],
            } : null,
          };
        } else {
          body.products = products.map((item) => ({
            id: item.id,
            name: item.name,
            article: item.article,
            quantity: item.quantity,
            incoming: { original: 0, replacement: 0 },
            stockDetails: { original: item.quantity, replacements: [] },
          }));
          body.totalCount = products.length;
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
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || url.pathname.startsWith("/api/nomenclature/")) return route.continue();
      const responses = {
        "/api/auth/session": { enabled: false, user: null }, "/api/repairs": { repairs: [] },
        "/api/suppliers/sessions": { sessions: [] }, "/api/applicability/api-key": { configured: false },
        "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
        "/api/garage/vehicles": { vehicles: [] },
      };
      return route.fulfill({ json: responses[url.pathname] ?? { articles: [], brandCounts: [], hasMore: false } });
    });

    await page.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"));
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.locator("#nomenclature-function-tab").click();
    await page.waitForSelector("#nomenclature-stock-rows tr");

    // 1. Open the standalone Brands directory from settings
    await page.click("#settings-toggle");
    await page.click("#settings-tab-directories");
    await page.click('[data-directory="brands"]');
    await page.waitForSelector("#brands-function .nomenclature-brand-row");
    assert.equal(listBrandCalls, 1);
    assert.match(await page.locator("#nomenclature-brands-list").textContent(), /MANN/);
    assert.match(await page.locator("#nomenclature-brands-list").textContent(), /Синонимы: Mann Filter/);

    // 2. Click MANN row -> opens editor with 0 extra getBrand calls
    await page.click(`.nomenclature-brand-row[data-brand-id="${brandMann}"]`);
    await page.waitForSelector("#nomenclature-brands-editor-view .brand-editor-form");
    assert.equal(getBrandCalls, 0, "Opening brand from list reuses loaded fields without extra GET");

    const nameField = page.locator('#nomenclature-brands-editor-host input[type="text"]').nth(0);
    const synField = page.locator('#nomenclature-brands-editor-host input[type="text"]').nth(1);
    const normCheck = page.locator('#nomenclature-brands-editor-host input[type="checkbox"]');
    assert.equal(await nameField.inputValue(), "MANN");
    assert.equal(await synField.inputValue(), "Mann Filter");
    assert.equal(await normCheck.isChecked(), false);

    // Duplicate synonym collision shows exact 1C error
    await synField.fill("Mahle");
    await page.click('#nomenclature-brands-editor-host button:has-text("Сохранить бренд")');
    await page.waitForSelector('#nomenclature-brands-editor-host .product-card-error:has-text("совпадает с наименованием")');

    // Rename MANN -> MANN-FILTER and update synonyms
    await nameField.fill("MANN-FILTER");
    await synField.fill("MANN, Mann Filter, MANN+HUMMEL");
    await page.waitForSelector('#nomenclature-brands-editor-host .brand-editor-rename-note:has-text("обновится в названии всех товаров")');
    await page.click('#nomenclature-brands-editor-host button:has-text("Сохранить бренд")');

    // Back in list view with updated brand & 0 extra brand list GETs
    await page.waitForSelector('#nomenclature-brands-list .nomenclature-brand-row:has-text("MANN-FILTER")');
    assert.equal(listBrandCalls, 1, "Brand list updates in-place after save without extra GET");
    assert.match(await page.locator("#nomenclature-brands-list").textContent(), /MANN\+HUMMEL/);

    // Close dialog -> stock table refreshes automatically showing both renamed products!
    await page.click("#nomenclature-function-tab");
    await page.waitForSelector("#brands-function", { state: "hidden" });
    await page.waitForSelector('#nomenclature-stock-rows td:has-text("Фильтр масляный | MANN-FILTER")');
    await page.waitForSelector('#nomenclature-stock-rows td:has-text("Фильтр воздушный | MANN-FILTER")');

    // 3. Edit brand directly from Product Card view mode (Mahle -> MAHLE ORIGINAL with normalization OFF)
    await page.locator('#nomenclature-stock-rows .product-card-link:has-text("Mahle")').click();
    await page.waitForSelector(".product-card[open] .product-card-brand-edit-link");
    assert.equal(cardFetchCalls, 1);
    await page.click(".product-card-brand-edit-link");
    await page.waitForSelector(".product-card .brand-editor-form");
    assert.equal(getBrandCalls, 1, "Opening brand from card view loads fresh details via getBrand");

    const cardBrandName = page.locator('.product-card .brand-editor-form input[type="text"]').nth(0);
    const cardBrandSyn = page.locator('.product-card .brand-editor-form input[type="text"]').nth(1);
    const cardBrandNorm = page.locator('.product-card .brand-editor-form input[type="checkbox"]');
    assert.equal(await cardBrandName.inputValue(), "Mahle");
    assert.equal(await cardBrandSyn.inputValue(), "Knecht");
    assert.equal(await cardBrandNorm.isChecked(), true);

    await cardBrandNorm.uncheck();
    await cardBrandName.fill("MAHLE ORIGINAL");
    await cardBrandSyn.fill("Knecht, Mahle");
    await page.click('.product-card .brand-editor-actions button:has-text("Сохранить бренд")');

    // Card updates in-place with 0 extra card GETs
    await page.waitForSelector('#product-card-title:has-text("Фильтр масляный | MAHLE ORIGINAL")');
    assert.equal(cardFetchCalls, 1, "Brand edit from card updates card in-place without reloading card");
    assert.match(await page.locator(".product-card-facts").textContent(), /MAHLE ORIGINAL/);

    // 4. Verify inline brand edit inside Product Card edit mode
    await page.click(".product-card-edit-trigger");
    await page.waitForSelector(".product-card-edit-form .product-card-brand-edit");
    await page.click(".product-card-edit-form .product-card-brand-edit");
    await page.waitForSelector(".product-card-edit-form .brand-editor-panel .brand-editor-form");
    await page.locator('.product-card-edit-form .brand-editor-panel input[type="text"]').nth(0).fill("MAHLE");
    await page.click('.product-card-edit-form .brand-editor-actions button:has-text("Сохранить бренд")');
    await page.waitForFunction(() => document.querySelector('.product-card-edit-form input[type="search"]')?.value === "MAHLE");
    assert.equal(await page.locator('.product-card-edit-form input[type="text"]').nth(0).inputValue(), "Фильтр масляный | MAHLE");
    await page.click('.product-card-header button:has-text("Закрыть")');
    await page.waitForSelector(".product-card", { state: "hidden" });
    await page.waitForSelector('#nomenclature-stock-rows td:has-text("Фильтр масляный | MAHLE")');

    // 5. Verify mobile viewport (390px) has no horizontal overflow in Brands directory
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#settings-toggle");
    await page.click("#settings-tab-directories");
    await page.click('[data-directory="brands"]');
    await page.waitForSelector("#brands-function .nomenclature-brand-row");
    const listOverflow = await page.locator("#brands-function").evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(listOverflow <= 1, `Mobile brands dialog list should not overflow (overflow=${listOverflow})`);
    await page.click(`.nomenclature-brand-row[data-brand-id="${brandMann}"]`);
    await page.waitForSelector("#nomenclature-brands-editor-view .brand-editor-form");
    const editOverflow = await page.locator("#brands-function").evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(editOverflow <= 1, `Mobile brands dialog editor should not overflow (overflow=${editOverflow})`);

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
