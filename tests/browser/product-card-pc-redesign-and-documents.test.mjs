import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const PRODUCT_ID = "11111111-2222-4333-8444-555555555555";
const MINIMAL_PRODUCT_ID = "33333333-2222-4333-8444-555555555555";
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

const SAMPLE_PHOTO_DATA_URL = "data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">'
  + '<rect width="320" height="200" rx="12" fill="#f8fafc"/>'
  + '<rect x="52" y="42" width="216" height="116" rx="10" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"/>'
  + '<circle cx="115" cy="100" r="28" fill="#475569"/>'
  + '<rect x="158" y="84" width="84" height="32" rx="6" fill="#1e293b"/>'
  + '</svg>',
);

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
    image: SAMPLE_PHOTO_DATA_URL,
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

function buildMinimalCard() {
  return {
    code: "НФ-00005607",
    type: "stock",
    typeName: "Запас",
    name: "Прокладка выпускного коллектора ВАЗ 2110-12 16 кл.",
    printName: "Прокладка выпускного коллектора ВАЗ 2110-12 16 кл.",
    description: "",
    noFractionalQuantity: false,
    invalid: false,
    article: "2112-1008089-105",
    brand: "",
    brandId: null,
    category: "Товар",
    categoryId: "cat-tovar",
    unit: "шт",
    stock: 4,
    stockDetails: {
      original: 4,
      replacements: [],
    },
    image: null,
    incoming: { original: 0, replacement: 0 },
    monthlySales: [
      { month: "2026-12", quantity: 2 },
      { month: "2026-11", quantity: 0 },
      { month: "2026-10", quantity: 1 },
      { month: "2026-09", quantity: 0 },
      { month: "2026-08", quantity: 0 },
    ],
    average: 1,
    recommendation: 0,
    period: { from: "2026-11-06", to: "2026-12-12" },
    priceTypes: [
      { id: PT_PURCHASE, name: "Закупочная цена" },
      { id: PT_RETAIL40, name: "Розничная 40%" },
      { id: PT_RETAIL, name: "Розничная цена" },
      { id: PT_CASHLESS, name: "Розничная цена (безналичный расчёт)" },
    ],
    defaultPriceTypes: [PT_PURCHASE, PT_RETAIL, PT_CASHLESS],
    prices: [
      { typeId: PT_PURCHASE, name: "Закупочная цена", characteristic: "", unit: "шт", amount: 125.9, currency: "RUB", primary: true },
      { typeId: PT_RETAIL40, name: "Розничная 40%", characteristic: "", unit: "шт", amount: 188, currency: "RUB", primary: true },
      { typeId: PT_RETAIL, name: "Розничная цена", characteristic: "", unit: "шт", amount: 190, currency: "RUB", primary: true },
      { typeId: PT_CASHLESS, name: "Розничная цена (безналичный расчёт)", characteristic: "", unit: "шт", amount: 190, currency: "RUB", primary: true },
    ],
    oem: [],
    applicability: [],
    replacements: [],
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

test("PC, Tablet and Mobile Product Card UI Kit redesign + global client price + lazy Documents tab", async () => {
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

    const shotDir = process.env.PRODUCT_CARD_SHOT_DIR;
    if (shotDir) await mkdir(shotDir, { recursive: true });

    const cardState = buildRichCard();
    const minimalCardState = buildMinimalCard();
    let docsRequestCount = 0;
    let lastPatchBody = null;
    const replDeletes = [];
    const replAdds = [];
    const purchasePricePosts = [];

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      // Let real global client price preference API hit the test server SQLite store!
      if (url.pathname === "/api/ui-preferences/product-card-price") return route.continue();

      if (url.pathname === "/api/auth/session") {
        return route.fulfill({
          json: {
            enabled: false,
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
            products: [
              {
                id: PRODUCT_ID,
                name: cardState.name,
                article: cardState.article,
                brand: cardState.brand,
                quantity: 5,
                unit: "шт",
                stockDetails: { original: 3, replacements: [] },
                incoming: { original: 2, replacement: 0 },
                price: { amount: 1024, currency: "RUB" },
              },
              {
                id: MINIMAL_PRODUCT_ID,
                name: minimalCardState.name,
                article: minimalCardState.article,
                brand: minimalCardState.brand,
                quantity: 4,
                unit: "шт",
                stockDetails: { original: 4, replacements: [] },
                incoming: { original: 0, replacement: 0 },
                price: { amount: 188, currency: "RUB" },
              },
            ],
            totalCount: 2,
            hasMore: false,
            nextCursor: null,
            receivedAt: new Date().toISOString(),
            priceTypes: [{ id: PT_RETAIL40, name: "Розничная 40%" }],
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
      if (url.pathname === `/api/nomenclature/products/${MINIMAL_PRODUCT_ID}` && route.request().method() === "GET") {
        return route.fulfill({ json: minimalCardState });
      }
      if (url.pathname === `/api/nomenclature/products/${PRODUCT_ID}` && route.request().method() === "PATCH") {
        lastPatchBody = JSON.parse(route.request().postData() || "{}");
        cardState.name = lastPatchBody.name ?? cardState.name;
        cardState.article = lastPatchBody.article ?? cardState.article;
        if (lastPatchBody.categoryId !== undefined) {
          cardState.categoryId = lastPatchBody.categoryId;
          cardState.category = lastPatchBody.categoryId === CAT2_ID ? "Подвеска" : lastPatchBody.categoryId === CAT_ID ? "Запчасти ЛАДА" : "";
        }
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
      if (url.pathname === `/api/nomenclature/products/${PRODUCT_ID}/replacements/${ANALOG_ID}` && route.request().method() === "DELETE") {
        replDeletes.push({ id: ANALOG_ID, scope: url.searchParams.get("scope") || "one" });
        cardState.replacements = cardState.replacements.filter((r) => r.id !== ANALOG_ID);
        cardState.stockDetails = { original: 3, replacements: [] };
        cardState.stock = 3;
        return route.fulfill({ json: { productId: PRODUCT_ID, replacements: cardState.replacements, stock: cardState.stock, stockDetails: cardState.stockDetails } });
      }
      if (url.pathname === `/api/nomenclature/products/${PRODUCT_ID}/replacements` && route.request().method() === "POST") {
        const body = JSON.parse(route.request().postData() || "{}");
        replAdds.push(body);
        return route.fulfill({ json: { productId: PRODUCT_ID, replacements: cardState.replacements, stock: cardState.stock, stockDetails: cardState.stockDetails } });
      }
      if (url.pathname === `/api/nomenclature/products/${PRODUCT_ID}/purchase-price` && route.request().method() === "POST") {
        const body = JSON.parse(route.request().postData() || "{}");
        purchasePricePosts.push(body.price);
        cardState.prices = cardState.prices.map((p) => (p.typeId === PT_PURCHASE ? { ...p, amount: body.price } : p));
        return route.fulfill({ json: { ok: true, productId: PRODUCT_ID, priceDocumentNumber: "УЦ-0001", purchasePrice: body.price, prices: cardState.prices } });
      }
      if (url.pathname === "/api/nomenclature/categories") {
        return route.fulfill({ json: { items: [{ id: CAT_ID, name: "Запчасти ЛАДА" }, { id: CAT2_ID, name: "Подвеска" }, { id: "cat-tovar", name: "Товар" }] } });
      }
      if (url.pathname === "/api/nomenclature/category-rules") {
        return route.fulfill({ json: { rules: [] } });
      }
      if (url.pathname === "/api/nomenclature/brands") {
        const q = (url.searchParams.get("q") || "").toLowerCase();
        const all = [
          { id: BRAND_ID, name: "CTR", synonyms: "ЦТР" },
          { id: "bbbbbbbb-9999-4999-8999-999999999999", name: "LYNXauto", synonyms: "LYNX" },
        ];
        return route.fulfill({ json: { items: q ? all.filter((b) => `${b.name} ${b.synonyms}`.toLowerCase().includes(q)) : all } });
      }
      return route.fulfill({ json: { ok: true, repairs: [], vehicles: [], sessions: [], items: [], orders: [] } });
    });

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready && document.documentElement.classList.contains("desktop-workspace"));

    // Open Nomenclature from desktop workspace sidebar and open Rich Product Card
    await page.locator('#dw-sections-nav [data-dw-section-id="purchasing"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:nomenclature"]').click();
    const productLink = page.locator("#nomenclature-stock-rows button.product-card-link").first();
    await productLink.waitFor({ state: "visible" });
    await productLink.click();

    const shell = page.locator("dialog.product-card.product-card--pc-ui[open] .dg-prod-card-shell");
    await shell.waitFor({ state: "visible" });

    // 1. Lazy loading: Documents endpoint MUST NOT be called while on Основное
    assert.equal(docsRequestCount, 0, "Documents tab must lazy-load only when opened");

    // 2. Verify NO "Тип: Запас", NO "Нет изображения", NO "Найти в Google" placeholder, NO "Ед. изм."
    assert.equal(await shell.getByText("Запас", { exact: true }).count(), 0, "Type 'Запас' must not be shown");
    assert.equal(await shell.getByText("Нет изображения").count(), 0, "Empty image placeholder must not be shown");
    assert.equal(await shell.getByText("Найти в Google").count(), 0, "Google placeholder link must not be shown");
    assert.equal(await shell.getByText("Ед. изм.:").count(), 0, "Unit box must not be shown");
    assert.equal(await shell.locator(".dg-prod-photo-box").isVisible(), true, "Photo box visible when image exists");
    const photoAbovePrices = await shell.evaluate((root) => {
      const photoRect = root.querySelector(".dg-prod-photo-box")?.getBoundingClientRect();
      const pricesRect = root.querySelector(".dg-prod-prices-block")?.getBoundingClientRect();
      return Boolean(photoRect && pricesRect && photoRect.height > 0 && photoRect.bottom <= pricesRect.top + 2);
    });
    assert.equal(photoAbovePrices, true, "Product photo must appear strictly ABOVE the Prices block");

    // 3. Verify exact field order: Наименование -> Артикул -> Бренд -> Категория + proper UI Kit styling
    const orderCheck = await shell.evaluate((root) => {
      const ids = ["#dg-prod-name-input", "#dg-prod-article-input", "#dg-prod-brand-input", "#dg-prod-category-input"];
      const rects = ids.map((id) => root.querySelector(id)?.getBoundingClientRect());
      const style = getComputedStyle(root.querySelector("#dg-prod-name-input"));
      return {
        tops: rects.map((r) => r?.top ?? -1),
        widths: rects.map((r) => Math.round(r?.width ?? 0)),
        borderRadius: style.borderRadius,
        height: style.height,
      };
    });
    assert.ok(orderCheck.tops[0] > 0 && orderCheck.tops[0] < orderCheck.tops[1] && orderCheck.tops[1] < orderCheck.tops[2] && orderCheck.tops[2] < orderCheck.tops[3],
      `Field order must be Наименование < Артикул < Бренд < Категория, got ${JSON.stringify(orderCheck.tops)}`);
    assert.ok(orderCheck.widths[2] >= 450 && orderCheck.widths[3] >= 450,
      `Brand & Category comboboxes must stretch full width, got ${JSON.stringify(orderCheck.widths)}`);
    assert.equal(orderCheck.borderRadius, "6px", "Inputs must use PC UI Kit border-radius");
    assert.equal(await shell.locator("select").count(), 0, "No native <select> elements on PC UI Kit card");

    // 4. Verify Prices: ONLY Client Price (Розничная 40% = 1 024,00 ₽) + Purchase Price (706,00 ₽) upfront;
    //    "Все цены" is INSIDE the Prices block (not in Ещё ▾!) and expands all 5 prices inline
    assert.equal(await shell.locator(".dg-prod-price-slot--client").isVisible(), true);
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /1\s*024,00/);
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /Розничная 40%/);
    assert.match(await shell.locator(".dg-prod-price-slot--purchase").textContent(), /706,00/);
    assert.equal(await shell.locator(".dg-prod-all-prices-drawer").isVisible(), false, "All prices collapsed by default");

    // Verify "Все цены" is NOT inside "Ещё ▾"
    await shell.locator("#dg-prod-more-menu").click();
    assert.equal(await page.locator(".dg-more-menu__list").getByText(/Все цены/).count(), 0, "'Все цены' must NOT be in 'Ещё' menu");
    await page.keyboard.press("Escape");

    // Expand "Все цены (5)" inside Prices block
    await shell.locator(".dg-prod-all-prices-toggle").click();
    assert.equal(await shell.locator(".dg-prod-all-prices-drawer").isVisible(), true);
    assert.equal(await shell.locator(".dg-prod-all-price-row").count(), 5);
    await shell.locator(".dg-prod-all-prices-toggle").click();
    assert.equal(await shell.locator(".dg-prod-all-prices-drawer").isVisible(), false);

    // 5. Verify Stock: does NOT duplicate current product name inside Stock block, only lists replacement!
    const stockText = await shell.locator(".dg-prod-stock-block").textContent();
    assert.match(stockText, /3 шт/);
    assert.match(stockText, /В наличии/);
    assert.match(stockText, /\+ 2 шт в заменах/);
    assert.match(stockText, /LYNXauto/);
    assert.equal(stockText.includes("CEKH-7"), false, "Stock block must NOT repeat the current product itself!");

    // 6. Verify compact informative Sales History (5 monthly rows + inline bars + summary footer, no guessed coverage)
    assert.equal(await shell.locator(".pcard-sales-row").count(), 5);
    const salesSummaryText = await shell.locator(".pcard-sales-summary").textContent();
    assert.match(salesSummaryText, /В среднем за месяц/);
    assert.match(salesSummaryText, /Рекомендованная закупка/);
    assert.equal(salesSummaryText.includes("Запас"), false, "Must not display guessed stock-coverage estimate");

    // 7. Verify Rich card sections visible + no truncated table headers
    assert.equal(await shell.locator(".dg-prod-oem-block tbody tr").count(), 2);
    assert.equal(await shell.locator(".dg-prod-applicability-section tbody tr").count(), 2);
    assert.equal(await shell.locator(".product-card-replacements tbody tr").count(), 1);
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

    if (shotDir) {
      await page.screenshot({ path: join(shotDir, "01-pc-rich-1440.png") });
    }

    // 8. Brand combobox: typing unknown brand shows unified "+ Создать бренд «...» в 1С" inside dropdown
    const brandInput = shell.locator("#dg-prod-brand-input");
    await brandInput.click();
    await brandInput.fill("НовыйБрендТест");
    const createBrandBtn = page.locator(".dg-combo__menu [data-dg-picker-create-brand='true']");
    await createBrandBtn.waitFor({ state: "visible" });
    assert.match(await createBrandBtn.textContent(), /\+ Создать бренд «НовыйБрендТест» в 1С/);
    if (shotDir) {
      await page.screenshot({ path: join(shotDir, "03-pc-brand-dropdown-1440.png") });
    }
    // Restore original CTR brand via combobox search
    await brandInput.fill("CTR");
    await page.locator('.dg-combo__menu [data-combo-option-id="' + BRAND_ID + '"]').click();

    // 9. Category searchable combobox: typing filters dropdown and picks "Подвеска"
    const catInput = shell.locator("#dg-prod-category-input");
    await catInput.click();
    await catInput.fill("Подв");
    const catOpt = page.locator(`.dg-combo__menu [data-combo-option-id="${CAT2_ID}"]`);
    await catOpt.waitFor({ state: "visible" });
    await catOpt.click();
    assert.equal(await catInput.inputValue(), "Подвеска");

    // 10. Inline edit + extra spoiler + Save
    await shell.locator(".dg-prod-extra > summary").click();
    await shell.locator("#dg-prod-description").fill("Обновлённое описание детали");
    await shell.locator("#dg-prod-article-input").fill("CE0323-NEW");
    await shell.locator(".dg-prod-dirty-pill").waitFor({ state: "visible" });
    await shell.locator(".dg-prod-save").click();
    await shell.locator(".dg-prod-banner").getByText(/Изменения сохранены/).waitFor();
    assert.equal(lastPatchBody.article, "CE0323-NEW");
    assert.equal(lastPatchBody.categoryId, CAT2_ID);
    assert.equal(lastPatchBody.description, "Обновлённое описание детали");
    assert.equal(await shell.locator(".dg-prod-dirty-pill").isVisible(), false);

    // 11. Instant Карта / Наличные toggle + Global Client Price configuration (admin modal)
    const modeToggle = shell.locator(".dg-prod-price-mode-toggle");
    await modeToggle.waitFor({ state: "visible" });
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /1\s*024,00/);
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /Розничная 40%/);
    await modeToggle.getByRole("button", { name: "Наличные" }).click();
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /950,00/);
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /Розничная цена/);
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /\+35%/);
    await modeToggle.getByRole("button", { name: "Карта" }).click();
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /1\s*024,00/);

    await shell.locator(".product-card-price-settings").click();
    const priceDlg = page.locator("dialog.dg-prod-price-dialog[open]");
    await priceDlg.waitFor({ state: "visible" });
    await priceDlg.getByRole("combobox", { name: "Вид цены для оплаты по карте" }).click();
    await page.getByRole("option", { name: "Розничная цена", exact: true }).click();
    await priceDlg.getByRole("combobox", { name: "Вид цены для оплаты наличными" }).click();
    await page.getByRole("option", { name: "Розничная 7%", exact: true }).click();
    await priceDlg.getByRole("button", { name: "Сохранить для всех" }).click();
    await priceDlg.waitFor({ state: "hidden" });
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /950,00/);
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /Розничная цена/);
    await modeToggle.getByRole("button", { name: "Наличные" }).click();
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /760,00/);

    // Switch back to Розничная 40% (Card) & Розничная цена (Cash) for remaining checks/screenshots
    await shell.locator(".product-card-price-settings").click();
    await priceDlg.waitFor({ state: "visible" });
    await priceDlg.getByRole("combobox", { name: "Вид цены для оплаты по карте" }).click();
    await page.getByRole("option", { name: "Розничная 40%", exact: true }).click();
    await priceDlg.getByRole("combobox", { name: "Вид цены для оплаты наличными" }).click();
    await page.getByRole("option", { name: "Розничная цена", exact: true }).click();
    await priceDlg.getByRole("button", { name: "Сохранить для всех" }).click();
    await priceDlg.waitFor({ state: "hidden" });
    await modeToggle.getByRole("button", { name: "Карта" }).click();
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /1\s*024,00/);

    // 11b. Deferred Save: removing replacement & editing purchase price MUST NOT mutate 1C until "Записать"!
    await shell.locator(".product-card-replacement-remove").click();
    assert.equal(replDeletes.length, 0, "Clicking × on replacement must NOT send DELETE immediately");
    await shell.locator(".dg-prod-dirty-pill").waitFor({ state: "visible" });
    await shell.locator(".dg-prod-repl-row--removing").getByRole("button", { name: "Вернуть" }).click();
    assert.equal(await shell.locator(".dg-prod-dirty-pill").isVisible(), false, "Undoing staged removal restores clean state");

    // Stage removal with "У всех" + stage purchase price -> test close guard -> stay -> Save commits both!
    await shell.locator(".product-card-replacement-remove").click();
    await shell.locator(".dg-prod-repl-scope-toggle input").check();
    await shell.locator(".dg-prod-purchase-price-btn").click();
    await shell.locator(".dg-prod-purchase-price-form__input").fill("720");
    await shell.locator(".dg-prod-purchase-price-form").getByRole("button", { name: "Применить" }).click();
    assert.equal(purchasePricePosts.length, 0, "Staging purchase price must NOT send POST immediately");
    assert.equal(replDeletes.length, 0, "Staging replacement removal must NOT send DELETE immediately");
    await shell.locator(".dg-prod-staged-badge").waitFor({ state: "visible" });

    // Close guard prompts when dirty
    await shell.locator("#dg-prod-card-close").click();
    const confirmDlg = page.locator("dialog.dg-confirm-dialog[open]");
    await confirmDlg.waitFor({ state: "visible" });
    await confirmDlg.getByRole("button", { name: "Остаться" }).click();
    await confirmDlg.waitFor({ state: "hidden" });

    // Now click "Записать" -> commits BOTH replacement DELETE (?scope=all) and purchase price POST!
    await shell.locator(".dg-prod-save").click();
    await shell.locator(".dg-prod-banner").getByText(/Изменения сохранены/).waitFor();
    assert.deepEqual(replDeletes, [{ id: ANALOG_ID, scope: "all" }]);
    assert.deepEqual(purchasePricePosts, [720]);
    assert.equal(await shell.locator(".dg-prod-dirty-pill").isVisible(), false);
    // Restore cardState for subsequent mobile/tablet screenshot checks
    cardState.replacements = [{ id: ANALOG_ID, name: "Наконечник рулевой тяги | LYNXauto", article: "C4123LR", brand: "LYNXauto", automatic: false }];
    cardState.stockDetails = { original: 3, replacements: [{ id: ANALOG_ID, name: "Наконечник рулевой тяги | LYNXauto", article: "C4123LR", quantity: 2 }] };
    cardState.stock = 5;
    cardState.prices = cardState.prices.map((p) => (p.typeId === PT_PURCHASE ? { ...p, amount: 706 } : p));

    // 12. Switch to Документы tab -> triggers exactly 1 request, displays all 5 docs
    await shell.locator(".dg-prod-tabs-bar .dg-tab").nth(1).click();
    await shell.locator(".dg-prod-pane--docs tbody tr[data-doc-id]").first().waitFor({ state: "visible" });
    assert.equal(docsRequestCount, 1);
    assert.equal(await shell.locator(".dg-prod-pane--docs tbody tr[data-doc-id]").count(), 5);
    await shell.locator('.dg-prod-docs-groups input[data-doc-group="invoices"]').check();
    assert.equal(await shell.locator(".dg-prod-pane--docs tbody tr[data-doc-id]").count(), 2);
    await shell.locator('.dg-prod-docs-groups input[data-doc-group="invoices"]').uncheck();
    assert.equal(docsRequestCount, 1, "Local filtering must make 0 extra requests");

    // 13. Close rich card and open MINIMAL card -> verify empty OEM / Applicability / Replacements are HIDDEN
    await shell.locator("#dg-prod-card-close").click();
    await page.locator("#nomenclature-stock-rows button.product-card-link").nth(1).click();
    await shell.waitFor({ state: "visible" });
    assert.equal(await shell.locator(".dg-prod-oem-block").isVisible(), false, "Empty OEM must be hidden");
    assert.equal(await shell.locator(".dg-prod-applicability-section").isVisible(), false, "Empty Applicability must be hidden");
    assert.equal(await shell.locator(".product-card-replacements").isVisible(), true, "Empty Replacements must stay visible when editable so user can add first replacement");
    assert.equal(await shell.locator(".dg-prod-photo-box").isVisible(), false, "Empty Photo must be hidden");
    assert.match(await shell.locator(".dg-prod-price-slot--client").textContent(), /188,00/);
    assert.match(await shell.locator(".dg-prod-stock-block").textContent(), /4 шт/);
    assert.equal((await shell.locator(".dg-prod-stock-block").textContent()).includes("Прокладка"), false, "Stock must NOT repeat product name");
    if (shotDir) {
      await page.screenshot({ path: join(shotDir, "02-pc-minimal-1440.png") });
    }

    // Verify "Операции ▾ -> Добавить замену" reveals hidden replacements section
    await shell.locator("#dg-prod-ops-menu").click();
    await page.locator(".dg-more-menu__list").getByText("Добавить замену").click();
    assert.equal(await shell.locator(".product-card-replacements").isVisible(), true, "Add replacement action reveals section");
    await shell.locator("#dg-prod-card-close").click();

    // =========================================================================
    // 14. TABLET (960x600) & PHONE (390x844) — Redesigned Mobile UI Kit Card
    // =========================================================================
    const openMobileCard = async (viewport, shotName, { testEditShot = null } = {}) => {
      const mPage = await browser.newPage({ viewport });
      const mErrors = [];
      mPage.on("pageerror", (err) => mErrors.push(err.message));
      await mPage.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        if (url.pathname === "/api/ui-preferences/product-card-price") return route.continue();
        if (url.pathname === "/api/auth/session") {
          return route.fulfill({
            json: {
              enabled: false,
              user: { id: "u-admin", fio: "Иван Админ", isAdmin: true, permissions: ["nomenclature", "markup", "repairs", "purchasing", "sales"] },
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
                id: PRODUCT_ID, name: cardState.name, article: cardState.article, brand: cardState.brand,
                quantity: 5, unit: "шт", stockDetails: { original: 3, replacements: [] },
                incoming: { original: 2, replacement: 0 }, price: { amount: 1024, currency: "RUB" },
              }],
              totalCount: 1, hasMore: false, nextCursor: null, receivedAt: new Date().toISOString(),
              priceTypes: [{ id: PT_RETAIL40, name: "Розничная 40%" }],
              navigation: { categories: [{ id: CAT_ID, name: "Запчасти ЛАДА", parentId: null }], groups: [], oemBrands: [] },
            },
          });
        }
        if (url.pathname === `/api/nomenclature/products/${PRODUCT_ID}`) {
          return route.fulfill({ json: cardState });
        }
        if (url.pathname === "/api/nomenclature/categories") {
          return route.fulfill({ json: { items: [{ id: CAT_ID, name: "Запчасти ЛАДА" }, { id: CAT2_ID, name: "Подвеска" }] } });
        }
        if (url.pathname === "/api/nomenclature/category-rules") return route.fulfill({ json: { rules: [] } });
        if (url.pathname === "/api/nomenclature/brands") {
          const q = (url.searchParams.get("q") || "").toLowerCase();
          const all = [{ id: BRAND_ID, name: "CTR", synonyms: "ЦТР" }];
          return route.fulfill({ json: { items: q ? all.filter((b) => b.name.toLowerCase().includes(q)) : all } });
        }
        return route.fulfill({ json: { ok: true, repairs: [], vehicles: [], sessions: [], items: [], orders: [] } });
      });

      await mPage.goto(origin);
      await mPage.waitForFunction(() => window.aggregatorAuthState?.ready);
      await mPage.locator("#nomenclature-function-tab").click();
      const link = mPage.locator("#nomenclature-stock-rows button.product-card-link").first();
      await link.waitFor({ state: "visible" });
      await link.click();

      const dlg = mPage.locator("dialog.product-card.mt-prod-sheet[open]");
      await dlg.waitFor({ state: "visible" });

      // Verify zero horizontal overflow
      const overflow = await dlg.evaluate((el) => ({
        sw: el.scrollWidth,
        cw: el.clientWidth,
        bodySw: el.querySelector(".product-card-content")?.scrollWidth ?? 0,
        bodyCw: el.querySelector(".product-card-content")?.clientWidth ?? 0,
      }));
      assert.ok(overflow.sw <= overflow.cw + 1, `Dialog overflow at ${viewport.width}x${viewport.height}: ${JSON.stringify(overflow)}`);
      assert.ok(overflow.bodySw <= overflow.bodyCw + 1, `Body overflow at ${viewport.width}x${viewport.height}: ${JSON.stringify(overflow)}`);

      // Verify Client Price (Розничная 40% persisted from PC admin save!) + Карта/Наличные toggle + Purchase Price + All Prices disclosure
      assert.match(await dlg.locator(".mt-prod-price-slot--client").textContent(), /1\s*024,00/);
      assert.match(await dlg.locator(".mt-prod-price-slot--client").textContent(), /Розничная 40%/);
      const mobModeToggle = dlg.locator(".mt-prod-price-mode-toggle");
      await mobModeToggle.waitFor({ state: "visible" });
      await mobModeToggle.getByRole("button", { name: "Наличные" }).click();
      assert.match(await dlg.locator(".mt-prod-price-slot--client").textContent(), /950,00/);
      await mobModeToggle.getByRole("button", { name: "Карта" }).click();
      assert.match(await dlg.locator(".mt-prod-price-slot--client").textContent(), /1\s*024,00/);
      assert.match(await dlg.locator(".mt-prod-price-slot--purchase").textContent(), /706,00/);
      assert.equal(await dlg.locator(".mt-prod-all-prices-drawer").isVisible(), false);
      await dlg.locator(".mt-prod-all-prices-btn").click();
      assert.equal(await dlg.locator(".mt-prod-all-prices-drawer").isVisible(), true);
      assert.equal(await dlg.locator(".mt-prod-all-price-row").count(), 5);
      await dlg.locator(".mt-prod-all-prices-btn").click();

      // Verify Stock has NO self-duplicate and NO empty image placeholder; photo is strictly ABOVE prices
      assert.equal(await dlg.getByText("Нет изображения").count(), 0);
      assert.equal(await dlg.getByText("Запас", { exact: true }).count(), 0);
      assert.equal((await dlg.locator(".mt-prod-stock-card").textContent()).includes("CEKH-7"), false);
      assert.equal(await dlg.locator(".pcard-sales-row").count(), 5);
      const mobPhotoAbovePrices = await dlg.evaluate((root) => {
        const photoRect = root.querySelector(".mt-prod-photo")?.getBoundingClientRect();
        const pricesRect = root.querySelector(".mt-prod-prices-card")?.getBoundingClientRect();
        return Boolean(photoRect && pricesRect && photoRect.height > 0 && photoRect.bottom <= pricesRect.top + 2);
      });
      assert.equal(mobPhotoAbovePrices, true, `Photo must be above Prices at ${viewport.width}x${viewport.height}`);

      if (shotDir && shotName) {
        await mPage.screenshot({ path: join(shotDir, shotName) });
      }

      if (testEditShot) {
        await dlg.locator(".product-card-edit-trigger").click();
        await dlg.locator("#mt-prod-edit-name").waitFor({ state: "visible" });
        // Verify Category uses searchable combobox (0 <select> in edit form!)
        assert.equal(await dlg.locator(".mt-prod-edit-form select").count(), 0, "Mobile edit form must use searchable combobox, not <select>");
        // Verify phone inputs have font-size >= 16px (prevents iOS Safari zoom)
        const fontSize = await dlg.locator("#mt-prod-edit-name").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        assert.ok(fontSize >= 16, `Expected phone input font-size >= 16px, got ${fontSize}`);
        // Verify brand create action inside dropdown
        await dlg.locator("#mt-prod-edit-brand").fill("ТестМобБренд");
        const mobCreate = dlg.locator("[data-mt-picker-create-brand='true']");
        await mobCreate.waitFor({ state: "visible" });
        assert.match(await mobCreate.textContent(), /\+ Создать бренд «ТестМобБренд» в 1С/);
        if (shotDir) {
          await mPage.screenshot({ path: join(shotDir, testEditShot) });
        }
      }

      assert.deepEqual(mErrors, [], `Mobile/tablet errors at ${viewport.width}: ${mErrors.join("; ")}`);
      await mPage.close();
    };

    await openMobileCard({ width: 960, height: 600 }, "04-tablet-960.png");
    await openMobileCard({ width: 390, height: 844 }, "05-phone-390.png", { testEditShot: "06-phone-edit-390.png" });

    assert.deepEqual(pageErrors, [], `Unexpected desktop page errors: ${pageErrors.join("; ")}`);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((res) => server.close(res));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
