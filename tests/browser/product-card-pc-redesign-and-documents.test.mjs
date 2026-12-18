import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const PRODUCT_ID = "11111111-2222-4333-8444-555555555555";
const ANALOG_ID = "22222222-3333-4444-8555-666666666666";
const BRAND_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const CAT_ID = "bbbbbbbb-2222-4222-8222-222222222222";
const CAT2_ID = "cccccccc-3333-4333-8333-333333333333";

const PT_PURCHASE = "dddddddd-1111-4111-8111-111111111111";
const PT_RETAIL40 = "dddddddd-2222-4222-8222-222222222222";
const PT_RETAIL = "dddddddd-3333-4333-8333-333333333333";
const PT_CASHLESS = "dddddddd-4444-4444-8444-444444444444";
const PT_RETAIL7 = "dddddddd-5555-4555-8555-555555555555";

const DOC_WO_ID = "e1111111-1111-4111-8111-111111111111";
const DOC_RECEIPT_ID = "e2222222-2222-4222-8222-222222222222";
const DOC_SALE_ID = "e3333333-3333-4333-8333-333333333333";
const DOC_CHECK_ID = "e4444444-4444-4444-8444-444444444444";
const DOC_INV_ID = "e5555555-5555-4555-8555-555555555555";

function buildRichCard() {
  return {
    code: "НФ-00011673",
    type: "stock",
    typeName: "Запас",
    name: "CEKH-7 Наконечник рулевой тяги | прав/лев | CTR",
    printName: "CEKH-7 Наконечник рулевой тяги | прав/лев | CTR",
    description: "Подходит для передней оси, левый и правый.",
    noFractionalQuantity: true,
    invalid: false,
    article: "CE0323",
    brand: "CTR",
    brandId: BRAND_ID,
    category: "Запчасти ЛАДА",
    categoryId: CAT_ID,
    unit: "шт",
    stock: 5,
    stockDetails: {
      original: 3,
      replacements: [
        { id: ANALOG_ID, name: "Наконечник рулевой тяги | LYNXauto", article: "C4123LR", quantity: 2 },
      ],
    },
    image: null,
    incoming: { original: 2, replacement: 0 },
    monthlySales: [
      { month: "2026-12", quantity: 4 },
      { month: "2026-11", quantity: 2 },
      { month: "2026-10", quantity: 1 },
      { month: "2026-09", quantity: 0 },
      { month: "2026-08", quantity: 3 },
    ],
    average: 2.2,
    recommendation: 4,
    period: { from: "2026-11-06", to: "2026-12-18" },
    priceTypes: [
      { id: PT_PURCHASE, name: "Закупочная цена" },
      { id: PT_RETAIL40, name: "Розничная 40%" },
      { id: PT_RETAIL, name: "Розничная цена" },
      { id: PT_CASHLESS, name: "Розничная цена (безналичный расчёт)" },
      { id: PT_RETAIL7, name: "Розничная 7%" },
    ],
    defaultPriceTypes: [PT_PURCHASE, PT_RETAIL, PT_CASHLESS],
    prices: [
      { typeId: PT_PURCHASE, name: "Закупочная цена", characteristic: "", unit: "шт", amount: 706, currency: "RUB", primary: true },
      { typeId: PT_RETAIL40, name: "Розничная 40%", characteristic: "", unit: "шт", amount: 1024, currency: "RUB", primary: true },
      { typeId: PT_RETAIL, name: "Розничная цена", characteristic: "", unit: "шт", amount: 950, currency: "RUB", primary: true },
      { typeId: PT_CASHLESS, name: "Розничная цена (безналичный расчёт)", characteristic: "", unit: "шт", amount: 1050, currency: "RUB", primary: true },
      { typeId: PT_RETAIL7, name: "Розничная 7%", characteristic: "", unit: "шт", amount: 760, currency: "RUB", primary: true },
    ],
    oem: [
      { article: "56820-25000", make: "HYUNDAI / KIA" },
      { article: "56820-1C000", make: "HYUNDAI" },
    ],
    applicability: [
      { make: "Hyundai", model: "Accent II (LC)", from: "2000", to: "2012", body: "Седан", bodyCode: "LC", engine: "1.5", engineCode: "G4EC", note: "передняя ось" },
      { make: "Hyundai", model: "Getz (TB)", from: "2002", to: "2011", body: "Хэтчбек", bodyCode: "TB", engine: "1.4", engineCode: "G4EE", note: "" },
    ],
    replacements: [
      { id: ANALOG_ID, name: "Наконечник рулевой тяги | LYNXauto", article: "C4123LR", brand: "LYNXauto", automatic: false },
    ],
    canEditProduct: true,
    canEditReplacements: true,
    detailsPending: false,
  };
}

function buildDocumentsPayload() {
  return {
    truncated: false,
    items: [
      {
        id: DOC_WO_ID,
        metaName: "ЗаказПокупателя",
        docKind: "workOrder",
        openable: true,
        group: "orders",
        number: "НФНФ-001535",
        date: "2026-12-10T11:20:00",
        documentType: "Заказ-наряд",
        posted: true,
        deletionMark: false,
        amount: 189935,
        quantity: 2,
        operation: "Заказ-наряд",
        counterparty: "Hyundai Accent | К181ОТ63",
        organization: "ИП КИВАСЁВ",
        comment: "Замена рулевых наконечников",
      },
      {
        id: DOC_RECEIPT_ID,
        metaName: "ПриходнаяНакладная",
        docKind: "receipt",
        openable: true,
        group: "invoices",
        number: "НФНФ-001326",
        date: "2026-11-30T09:15:00",
        documentType: "Приходная накладная",
        posted: true,
        deletionMark: false,
        amount: 3326,
        quantity: 4,
        operation: "Поступление от поставщика",
        counterparty: "«Росско (Гринлайт)» ООО",
        organization: "ИП КИВАСЁВ",
        comment: "",
      },
      {
        id: DOC_SALE_ID,
        metaName: "РасходнаяНакладная",
        docKind: "other",
        openable: false,
        group: "invoices",
        number: "НФНФ-001544",
        date: "2026-12-12T15:40:00",
        documentType: "Расходная накладная",
        posted: true,
        deletionMark: false,
        amount: 1900,
        quantity: 2,
        operation: "Продажа покупателю",
        counterparty: "Hyundai Accent | К181ОТ63",
        organization: "ИП КИВАСЁВ",
        comment: "",
      },
      {
        id: DOC_CHECK_ID,
        metaName: "ЧекККМ",
        docKind: "other",
        openable: false,
        group: "retail",
        number: "ЧК-000412",
        date: "2026-12-15T10:05:00",
        documentType: "Чек ККМ",
        posted: true,
        deletionMark: false,
        amount: 950,
        quantity: 1,
        operation: "Продажа",
        counterparty: "Розничный покупатель",
        organization: "ИП КИВАСЁВ",
        comment: "",
      },
      {
        id: DOC_INV_ID,
        metaName: "ИнвентаризацияЗапасов",
        docKind: "inventory",
        openable: true,
        group: "other",
        number: "ИНВ-000019",
        date: "2026-10-01T18:00:00",
        documentType: "Инвентаризация запасов",
        posted: false,
        deletionMark: false,
        amount: null,
        quantity: 3,
        operation: "",
        counterparty: "",
        organization: "ООО АвтоСервис",
        comment: "Плановая ревизия",
      },
    ],
  };
}

test("PC Product Card UI Kit redesign + inline edit + lazy Documents tab", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-prod-card-pc-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "db.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
  });
  let browser;
  try {
    await new Promise((res, rej) => { server.once("error", rej); server.listen(0, "127.0.0.1", res); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const cardState = buildRichCard();
    let docsRequestCount = 0;
    let lastPatchBody = null;

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();

      if (url.pathname === "/api/auth/session") {
        return route.fulfill({
          json: {
            enabled: true,
            user: {
              id: "u-admin",
              fio: "Иван Админ",
              isAdmin: true,
              permissions: ["nomenclature", "markup", "repairs", "purchasing", "sales"],
            },
          },
        });
      }
      if (url.pathname === "/api/nomenclature/connection") {
        return route.fulfill({ json: { configured: true, online: true, lastSeenAt: new Date().toISOString() } });
      }
      if (url.pathname === "/api/nomenclature/stock") {
        return route.fulfill({
          json: {
            products: [{
              id: PRODUCT_ID,
              name: cardState.name,
              article: cardState.article,
              brand: cardState.brand,
              quantity: 5,
              unit: "шт",
              stockDetails: { original: 3, replacements: [] },
              incoming: { original: 2, replacement: 0 },
              price: { amount: 950, currency: "RUB" },
            }],
            totalCount: 1,
            hasMore: false,
            nextCursor: null,
            receivedAt: new Date().toISOString(),
            priceTypes: [{ id: PT_RETAIL, name: "Розничная цена" }],
            navigation: {
              categories: [{ id: CAT_ID, name: "Запчасти ЛАДА", parentId: null }],
              groups: [],
              oemBrands: [],
            },
          },
        });
      }
      if (url.pathname === `/api/nomenclature/products/${PRODUCT_ID}` && route.request().method() === "GET") {
        return route.fulfill({ json: cardState });
      }
      if (url.pathname === `/api/nomenclature/products/${PRODUCT_ID}` && route.request().method() === "PATCH") {
        lastPatchBody = JSON.parse(route.request().postData() || "{}");
        cardState.name = lastPatchBody.name ?? cardState.name;
        cardState.article = lastPatchBody.article ?? cardState.article;
        if (lastPatchBody.printName !== undefined) cardState.printName = lastPatchBody.printName;
        if (lastPatchBody.description !== undefined) cardState.description = lastPatchBody.description;
        if (lastPatchBody.noFractionalQuantity !== undefined) cardState.noFractionalQuantity = lastPatchBody.noFractionalQuantity;
        if (lastPatchBody.invalid !== undefined) cardState.invalid = lastPatchBody.invalid;
        return route.fulfill({
          json: {
            productId: PRODUCT_ID,
            name: cardState.name,
            article: cardState.article,
            brand: cardState.brand,
            brandId: cardState.brandId,
            category: cardState.category,
            categoryId: cardState.categoryId,
            printName: cardState.printName,
            description: cardState.description,
            noFractionalQuantity: cardState.noFractionalQuantity,
            invalid: cardState.invalid,
            renamedReplacementsCount: 0,
            replacements: cardState.replacements,
            stock: cardState.stock,
            stockDetails: cardState.stockDetails,
          },
        });
      }
      if (url.pathname === `/api/nomenclature/products/${PRODUCT_ID}/documents`) {
        docsRequestCount += 1;
        return route.fulfill({ json: buildDocumentsPayload() });
      }
      if (url.pathname === "/api/nomenclature/categories") {
        return route.fulfill({ json: { items: [{ id: CAT_ID, name: "Запчасти ЛАДА" }, { id: CAT2_ID, name: "Подвеска" }] } });
      }
      if (url.pathname === "/api/nomenclature/category-rules") {
        return route.fulfill({ json: { rules: [] } });
      }
      if (url.pathname === "/api/nomenclature/brands") {
        return route.fulfill({ json: { items: [{ id: BRAND_ID, name: "CTR", synonyms: "" }] } });
      }
      return route.fulfill({ json: { ok: true, repairs: [], vehicles: [], sessions: [], items: [], orders: [] } });
    });

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready && document.documentElement.classList.contains("desktop-workspace"));

    // Open Nomenclature from desktop workspace sidebar and open our Product Card
    await page.locator('#dw-sections-nav [data-dw-section-id="purchasing"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:nomenclature"]').click();
    const productLink = page.locator("#nomenclature-stock-rows button.product-card-link").first();
    await productLink.waitFor({ state: "visible" });
    await productLink.click();

    const shell = page.locator("dialog.product-card.product-card--pc-ui[open] .dg-prod-card-shell");
    await shell.waitFor({ state: "visible" });

    // 1. Verify lazy loading: Documents endpoint MUST NOT be called while on Основное
    assert.equal(docsRequestCount, 0, "Documents tab must lazy-load only when opened");

    // 2. Verify Основное shows 1C fields, ALL 5 prices immediately, OEM, Применяемость, Взаимозаменяемые
    assert.equal(await shell.locator("#dg-prod-name-input").inputValue(), cardState.name);
    assert.equal(await shell.locator("#dg-prod-article-input").inputValue(), "CE0323");
    assert.equal(await shell.locator(".dg-prod-price-row").count(), 5, "All 5 current price types shown immediately like 1C");
    assert.equal(await shell.locator(".dg-prod-oem-block tbody tr").count(), 2);
    assert.equal(await shell.locator(".dg-prod-full-section").nth(0).locator("tbody tr").count(), 2);
    assert.equal(await shell.locator(".product-card-replacements tbody tr").count(), 1);
    assert.equal(await shell.locator("select").count(), 0, "No native <select> elements on PC UI Kit card");

    // Verify no truncated header labels in Основное tables (excluding the 4px right-edge .dg-col-resizer handle)
    const mainTruncated = await shell.evaluate((root) => {
      const bad = [];
      for (const th of root.querySelectorAll("table th")) {
        if (!th.offsetParent) continue;
        const inner = th.querySelector(".dg-th-sort-btn") || th;
        const slack = inner === th && th.querySelector(".dg-col-resizer") ? 5 : 1;
        if (inner.scrollWidth > inner.clientWidth + slack) {
          bad.push({ text: th.textContent?.trim(), sw: inner.scrollWidth, cw: inner.clientWidth });
        }
      }
      return bad;
    });
    assert.deepEqual(mainTruncated, [], `Truncated headers in Основное: ${JSON.stringify(mainTruncated)}`);

    // Screenshot of Основное tab (1440x900)
    const shotDir = process.env.PRODUCT_CARD_SHOT_DIR;
    if (shotDir) {
      await page.screenshot({ path: join(shotDir, "01-product-card-main-1440.png") });
    }

    // 3. Inline edit + extra spoiler fields + Save ("Записать")
    await shell.locator(".dg-prod-extra > summary").click();
    await shell.locator("#dg-prod-description").fill("Обновлённое описание детали");
    await shell.locator("#dg-prod-article-input").fill("CE0323-NEW");
    await shell.locator(".dg-prod-dirty-pill").waitFor({ state: "visible" });
    await shell.locator(".dg-prod-save").click();
    await shell.locator(".dg-prod-banner").getByText(/Изменения сохранены/).waitFor();
    assert.equal(lastPatchBody.article, "CE0323-NEW");
    assert.equal(lastPatchBody.description, "Обновлённое описание детали");
    assert.equal(await shell.locator(".dg-prod-dirty-pill").isVisible(), false);

    // 4. Verify Операции ▾ menu contains warehouse & maintenance tools
    await shell.locator("#dg-prod-ops-menu").click();
    await shell.locator(".dg-prod-ops-menu .dg-more-menu__list").getByText("Оприходовать").waitFor({ state: "visible" });
    await shell.locator(".dg-prod-ops-menu .dg-more-menu__list").getByText("Разделить товар").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");

    // 5. Switch to Документы tab -> triggers exactly 1 request, displays all 5 docs
    await shell.locator(".dg-prod-tabs-bar .dg-tab").nth(1).click();
    await shell.locator(".dg-prod-pane--docs tbody tr[data-doc-id]").first().waitFor({ state: "visible" });
    assert.equal(docsRequestCount, 1);
    assert.equal(await shell.locator(".dg-prod-pane--docs tbody tr[data-doc-id]").count(), 5);

    // Check zero truncated header labels in Документы table
    const docsTruncated = await shell.locator(".dg-prod-pane--docs").evaluate((root) => {
      const bad = [];
      for (const th of root.querySelectorAll("table th")) {
        if (!th.offsetParent) continue;
        const inner = th.querySelector(".dg-th-sort-btn") || th;
        const slack = inner === th && th.querySelector(".dg-col-resizer") ? 5 : 1;
        if (inner.scrollWidth > inner.clientWidth + slack) {
          bad.push({ text: th.textContent?.trim(), sw: inner.scrollWidth, cw: inner.clientWidth });
        }
      }
      return bad;
    });
    assert.deepEqual(docsTruncated, [], `Truncated headers in Документы: ${JSON.stringify(docsTruncated)}`);

    if (shotDir) {
      await page.screenshot({ path: join(shotDir, "02-product-card-documents-1440.png") });
    }

    // 6. Test instant client-side group filtering (0 extra server requests)
    await shell.locator('.dg-prod-docs-groups input[data-doc-group="invoices"]').check();
    assert.equal(await shell.locator(".dg-prod-pane--docs tbody tr[data-doc-id]").count(), 2);
    await shell.locator('.dg-prod-docs-groups input[data-doc-group="invoices"]').uncheck();
    assert.equal(await shell.locator(".dg-prod-pane--docs tbody tr[data-doc-id]").count(), 5);

    // Search filter
    await shell.locator("#dg-prod-docs-search").fill("Росско");
    assert.equal(await shell.locator(".dg-prod-pane--docs tbody tr[data-doc-id]").count(), 1);
    await shell.locator("#dg-prod-docs-search").fill("");
    assert.equal(await shell.locator(".dg-prod-pane--docs tbody tr[data-doc-id]").count(), 5);
    assert.equal(docsRequestCount, 1, "Local filtering & search must make 0 extra 1C requests");

    // 7. Test keyboard navigation (ArrowDown + Enter on 1C-only doc shows informative banner)
    await shell.locator(`.dg-prod-pane--docs tbody tr[data-doc-id="${DOC_SALE_ID}"]`).click();
    assert.equal(await shell.locator(`.dg-prod-pane--docs tbody tr[data-doc-id="${DOC_SALE_ID}"]`).evaluate((el) => el.classList.contains("is-selected")), true);
    await page.keyboard.press("Enter");
    await shell.locator(".dg-prod-pane--docs .dg-prod-banner").getByText(/пока открывается только в 1С/).waitFor();

    // 8. Test opening a supported document (workOrder via bridge hook)
    await page.evaluate(() => {
      window.__openedWo = null;
      window.__aggregatorRepairsBridge = {
        openWorkOrder: (payload) => { window.__openedWo = payload; },
        openCustomerOrder: () => {},
      };
    });
    await shell.locator(`.dg-prod-pane--docs tbody tr[data-doc-id="${DOC_WO_ID}"]`).dblclick();
    const openedWo = await page.evaluate(() => window.__openedWo);
    assert.equal(openedWo?.documentId, DOC_WO_ID);
    assert.equal(openedWo?.number, "НФНФ-001535");

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((res) => server.close(res));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
