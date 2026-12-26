import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { matchCategoryByName } from "../../src/frontend/category-rules.js";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("matchCategoryByName handles priority order, + AND-tokens, ё/е normalization, and inactive rules", () => {
  const rules = [
    { categoryId: "c-oil-filter", categoryName: "Маслянные фильтры", triggers: "фильтр+маслян, маслофильтр", active: true },
    { categoryId: "c-filter", categoryName: "Фильтры", triggers: "фильтр", active: true },
    { categoryId: "c-disabled", categoryName: "Отключено", triggers: "щетка", active: false },
    { categoryId: "c-wipers", categoryName: "Дворники", triggers: "щетка стеклоочист, дворник", active: true },
  ];
  assert.equal(matchCategoryByName("Фильтр масляный ВАЗ 2110", rules)?.categoryId, "c-oil-filter");
  assert.equal(matchCategoryByName("Фильтр неизвестный", rules)?.categoryId, "c-filter");
  assert.equal(matchCategoryByName("Щётка стеклоочистителя 550мм", rules)?.categoryId, "c-wipers");
  assert.equal(matchCategoryByName("Неизвестная деталь XYZ", rules), null);
});

test("browser auto-assigns category by name, confirms on save, allows reject/override, and edits rules in 1C", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-category-rules-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const productId = randomUUID();
  const catGoods = randomUUID();
  const catOilFilter = randomUUID();
  const catBelts = randomUUID();

  const categories = [
    { id: catGoods, name: "Товар" },
    { id: catOilFilter, name: "Маслянные фильтры" },
    { id: catBelts, name: "Ремни" },
  ];

  let rulesState = [
    { categoryId: catOilFilter, categoryName: "Маслянные фильтры", triggers: "фильтр+маслян, маслофильтр", active: true },
  ];

  let cardState = {
    name: "Деталь базовая",
    article: "ART-1",
    brand: "",
    brandId: null,
    category: "Товар",
    categoryId: catGoods,
    replacements: [],
  };

  let rulesGetCount = 0;
  let patchCount = 0;
  let stopWorker = false;

  const browser = await chromium.launch({ headless: true });
  try {
    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST", ...json({}),
    });
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=21`, { headers: workerHeaders });

    const workerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=21`, { headers: workerHeaders }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        let body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
        if (job.options?.productEdit) {
          const req = job.options.productEdit;
          if (req.action === "categories") {
            body.productEdit = { action: "categories", items: categories };
          } else if (req.action === "categoryRules") {
            rulesGetCount += 1;
            body.productEdit = { action: "categoryRules", rules: rulesState };
          } else if (req.action === "saveCategoryRules") {
            rulesState = req.rules.map((r) => ({
              categoryId: r.categoryId,
              categoryName: categories.find((c) => c.id === r.categoryId)?.name || "",
              triggers: r.triggers,
              active: r.active,
            }));
            body.productEdit = { action: "saveCategoryRules", ok: true, rules: rulesState };
          } else if (req.action === "resetCategoryRules") {
            rulesState = [
              { categoryId: catOilFilter, categoryName: "Маслянные фильтры", triggers: "фильтр+маслян", active: true },
              { categoryId: catBelts, categoryName: "Ремни", triggers: "ремень", active: true },
            ];
            body.productEdit = { action: "resetCategoryRules", ok: true, rules: rulesState, missingCount: 0 };
          } else if (req.action === "update") {
            patchCount += 1;
            const categoryName = categories.find((c) => c.id === req.categoryId)?.name || "";
            cardState = {
              ...cardState,
              name: req.name,
              article: req.article,
              category: categoryName,
              categoryId: req.categoryId,
            };
            body.productEdit = {
              action: "update",
              productId: req.productId,
              ok: true,
              name: cardState.name,
              article: cardState.article,
              brand: "",
              brandId: null,
              category: cardState.category,
              categoryId: cardState.categoryId,
              renamedReplacementsCount: 0,
              replacements: [],
              stock: 2,
              stockDetails: { original: 2, replacements: [] },
            };
          }
        } else if (job.options?.productCard) {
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
          body.products = [{
            id: productId,
            name: cardState.name,
            article: cardState.article,
            quantity: 2,
            incoming: { original: 0, replacement: 0 },
            stockDetails: { original: 2, replacements: [] },
          }];
          body.totalCount = 1;
          body.priceTypes = [];
          if (job.options?.navigation) body.navigation = { categories: [], groups: [], oemBrands: [] };
        }
        await fetch(`${origin}/api/integration/1c/nomenclature/stock-results?nextStock=21`, {
          method: "POST", headers: { ...workerHeaders, "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
      }
    })();

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    const isDw = await page.evaluate(() => document.documentElement.classList.contains("desktop-workspace"));
    if (isDw) {
      await page.locator('#dw-sections-nav [data-dw-section-id="warehouse"]').click();
      await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:nomenclature"]').click();
    } else {
      await page.locator("#nomenclature-function-tab").click();
    }
    await page.waitForSelector("#nomenclature-stock-rows tr");
    await page.locator("#nomenclature-stock-rows .product-card-link").first().click();
    await page.waitForSelector(".product-card[open] .product-card-edit-trigger");
    await page.click(".product-card-edit-trigger");
    await page.waitForSelector(".product-card-edit-form");

    const nameInput = page.locator(".product-card-edit-form input[type='text']").first();
    const categorySelect = page.locator("#product-card-edit-category");
    await page.waitForFunction(() => document.querySelector("#product-card-edit-category")?.options.length >= 4);

    // 1. Open rules editor, add a rule for Ремни, and save
    await page.getByRole("button", { name: "Настроить правила автоподбора категорий" }).click();
    await page.getByRole("button", { name: "+ Добавить правило" }).click();
    const firstRuleRow = page.locator(".category-rule-row").first();
    await firstRuleRow.locator(".category-rule-category input").fill("Рем");
    await page.locator(`.dg-combo__menu [data-combo-option-id="${catBelts}"]`).click();
    await firstRuleRow.locator(".category-rule-triggers").fill("ремень генератора, ремень грм");
    await page.getByRole("button", { name: "Сохранить правила" }).click();
    await page.locator(".category-rules-panel").waitFor({ state: "hidden" });

    // 2. Type matching name -> auto-changes category with 0 extra category-rules fetches
    const rulesCountBeforeTyping = rulesGetCount;
    await nameInput.fill("Ремень генератора ВАЗ 2110");
    assert.equal(await categorySelect.inputValue(), catBelts);
    assert.equal(rulesGetCount, rulesCountBeforeTyping, "Typing must evaluate rules locally with 0 HTTP requests");

    // 3. Submit -> confirmation dialog appears; reject -> no PATCH, focus returns to category
    await page.getByRole("button", { name: "Сохранить" }).click();
    const confirmBox = page.locator(".category-auto-confirm");
    await confirmBox.waitFor({ state: "visible" });
    assert.match(await confirmBox.textContent(), /Автоматически была изменена категория на «Ремни»\. Вы согласны с этим\?/);
    await page.getByRole("button", { name: "Нет, изменить" }).click();
    await confirmBox.waitFor({ state: "hidden" });
    assert.equal(patchCount, 0);
    assert.equal(await page.evaluate(() => document.activeElement?.id), "product-card-edit-category");

    // 4. Submit again -> accept -> PATCH is sent with auto-selected category
    await page.getByRole("button", { name: "Сохранить" }).click();
    await confirmBox.waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Да, сохранить" }).click();
    await page.getByText("Изменения сохранены в 1С.").waitFor({ state: "visible" });
    assert.equal(patchCount, 1);
    assert.equal(cardState.categoryId, catBelts);

    // 5. Manual override clears confirmation requirement; also check mobile 390px layout
    await page.setViewportSize({ width: 390, height: 844 });
    if (!(await page.locator(".product-card[open]").isVisible())) {
      await page.locator("#nomenclature-stock-rows .product-card-link").first().click();
      await page.waitForSelector(".product-card[open] .product-card-edit-trigger");
    }
    await page.getByRole("button", { name: "Редактировать" }).click();
    await page.waitForSelector(".product-card-edit-form");
    await nameInput.fill("Фильтр масляный ГАЗ");
    assert.equal(await categorySelect.inputValue(), catOilFilter);
    // User manually overrides category to Товар -> no confirmation dialog needed on save
    await categorySelect.selectOption(catGoods);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `Expected no horizontal overflow at 390px, got ${overflow}px`);
    await page.getByRole("button", { name: "Сохранить" }).click();
    await page.getByText("Изменения сохранены в 1С.").waitFor({ state: "visible" });
    assert.equal(patchCount, 2);
    assert.equal(cardState.categoryId, catGoods);

    // 6. Quick Edit (F2): renaming auto-changes category and saving updates it in 1C
    await page.keyboard.press("Escape");
    await page.locator(".product-card[open]").waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator("#nomenclature-stock-rows tr").first().waitFor({ state: "visible" });
    cardState.name = "Старое название";
    cardState.categoryId = catGoods;
    cardState.category = "Товар";

    await page.locator("#nomenclature-stock-rows tr").first().click();
    await page.keyboard.press("F2");
    const quickDialog = page.locator("#nomenclature-quick-edit-dialog[open]");
    await quickDialog.waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#nqe-category")?.value === "Товар");

    // 6a. Renaming in F2 immediately switches category by rule and saves it
    await quickDialog.locator("#nqe-name").fill("Фильтр масляный HYUNDAI ACCENT 1994-2010");
    assert.equal(await quickDialog.locator("#nqe-category").inputValue(), "Маслянные фильтры");
    assert.match(await quickDialog.locator("#nqe-category-hint").textContent(), /Категория подобрана автоматически.*Маслянные фильтры/);
    await quickDialog.locator("#nqe-submit").click();
    await quickDialog.waitFor({ state: "hidden" });
    assert.equal(patchCount, 3);
    assert.equal(cardState.categoryId, catOilFilter);

    // 6b. Even if item ALREADY has matching name with wrong category, saving F2 checks rules and fixes category
    cardState.name = "Ремень генератора ВАЗ 2110";
    cardState.categoryId = catGoods;
    cardState.category = "Товар";
    await page.locator("#nomenclature-stock-rows tr").first().click();
    await page.keyboard.press("F2");
    await quickDialog.waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#nqe-name")?.value === "Ремень генератора ВАЗ 2110");
    assert.equal(await quickDialog.locator("#nqe-category").inputValue(), "Товар");
    await quickDialog.locator("#nqe-submit").click();
    await quickDialog.waitFor({ state: "hidden" });
    assert.equal(patchCount, 4);
    assert.equal(cardState.categoryId, catBelts);

    // 6c. Manual category override in F2 via searchable combobox is preserved on save
    await page.locator("#nomenclature-stock-rows tr").first().click();
    await page.keyboard.press("F2");
    await quickDialog.waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#nqe-category")?.value === "Ремни");
    await quickDialog.locator("#nqe-category").fill("Тов");
    await quickDialog.locator(`.dg-combo__menu [data-combo-option-id="${catGoods}"]`).click();
    await quickDialog.locator("#nqe-submit").click();
    await quickDialog.waitFor({ state: "hidden" });
    assert.equal(patchCount, 5);
    assert.equal(cardState.categoryId, catGoods);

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
