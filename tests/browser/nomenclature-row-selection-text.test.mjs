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

test("nomenclature multi-row selection produces no browser text selection while targeted cell text drag still works", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-row-selection-text-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const products = [
    { id: randomUUID(), name: "Гидрокомпенсатор 3302 БИЗНЕС | Keno", article: "KNU-1007040-71", quantity: 2, incoming: { original: 0, replacement: 0 } },
    { id: randomUUID(), name: "Пламягаситель 108*158*110", article: "PG-108158", quantity: 1, incoming: { original: 0, replacement: 0 } },
    { id: randomUUID(), name: "Замок наружный правой двери 2110 | ДААЗ", article: "21080-6105015-00", quantity: 1, incoming: { original: 0, replacement: 0 } },
    { id: randomUUID(), name: "Фильтр масляный Lada/ГАЗ/УАЗ | FILTRON", article: "OP520", quantity: 3, incoming: { original: 0, replacement: 0 } },
    { id: randomUUID(), name: "Масло моторное Expert G 10W-40 | G-Energy", article: "1090", quantity: 19, incoming: { original: 0, replacement: 0 } },
  ];

  let stopWorker = false;
  const browser = await chromium.launch({ headless: true });
  try {
    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, { method: "POST", ...json({}) });
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=47`, { headers: workerHeaders });

    const workerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=47`, { headers: workerHeaders }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products, totalCount: products.length, hasMore: false, priceTypes: [] };
        if (job.options?.navigation) {
          body.navigation = { categories: [], groups: [], oemBrands: [] };
        }

        await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
          method: "POST",
          headers: { ...workerHeaders, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }
    })();

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const jsErrors = [];
    page.on("pageerror", (err) => jsErrors.push(err.message));

    let productCardFetchCount = 0;
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/nomenclature/products/")) {
        productCardFetchCount += 1;
        const prod = products[0];
        return route.fulfill({
          json: {
            product: {
              id: prod.id,
              name: prod.name,
              article: prod.article,
              quantity: prod.quantity,
              incoming: { original: 0, replacement: 0 },
              prices: [],
              barcodes: [],
              oemNumbers: [],
            },
          },
        });
      }
      if (!url.pathname.startsWith("/api/") || url.pathname.startsWith("/api/nomenclature/")) return route.continue();
      const responses = {
        "/api/auth/session": { enabled: false, user: null },
        "/api/repairs": { repairs: [] },
        "/api/suppliers/sessions": { sessions: [] },
        "/api/applicability/api-key": { configured: false },
        "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
        "/api/garage/vehicles": { vehicles: [] },
        "/api/notifications/orders": { items: [], unreadCount: 0 },
      };
      return route.fulfill({ json: responses[url.pathname] ?? {} });
    });

    await page.goto(origin);
    await page.waitForSelector(".dw-nav-item[data-dw-nav='nomenclature'], #nomenclature-function-tab", { state: "attached", timeout: 10000 });
    const dwNomBtn = page.locator(".dw-nav-item[data-dw-nav='nomenclature']");
    if (await dwNomBtn.isVisible()) {
      await dwNomBtn.click();
    } else {
      await page.evaluate(() => document.getElementById("nomenclature-function-tab")?.click());
    }
    await page.locator("#nomenclature-stock-rows tr[data-product-id]").nth(4).waitFor({ state: "visible", timeout: 10000 });

    const rows = page.locator("#nomenclature-stock-rows tr[data-product-id]");
    const getSelectedIds = () => rows.evaluateAll((els) =>
      els.filter((el) => el.getAttribute("aria-selected") === "true").map((el) => el.dataset.productId),
    );
    const getDomSelectionText = () => page.evaluate(() => window.getSelection()?.toString() || "");
    const hasOpenProductCard = () => page.evaluate(() =>
      Boolean(document.querySelector(".product-card[open], .dw-tab[data-dw-tab-id^='product:']")),
    );

    // 1. Click Row 1 article cell, then Shift+Click Row 4 article cell -> 4 rows selected, 0 text selected
    await rows.nth(0).locator("td").nth(1).click();
    await rows.nth(3).locator("td").nth(1).click({ modifiers: ["Shift"] });

    assert.equal((await getSelectedIds()).length, 4, "Shift+Click across article cells must select 4 rows");
    assert.equal(await getDomSelectionText(), "", "Shift+Click multi-row selection must not select browser text");
    assert.equal(await hasOpenProductCard(), false, "Shift+Click must not open product card");

    // 2. Shift+Click directly on Row 5's .product-card-link -> 5 rows selected, 0 text selected, card not opened
    await rows.nth(4).locator(".product-card-link").click({ modifiers: ["Shift"] });

    assert.equal((await getSelectedIds()).length, 5, "Shift+Click on product name link must extend selection to 5 rows");
    assert.equal(await getDomSelectionText(), "", "Shift+Click on product name link must not select browser text");
    assert.equal(await hasOpenProductCard(), false, "Shift+Click on product name link must not open product card");

    // 3. Ctrl+Click toggles Row 3 (article cell) and Row 2 (.product-card-link) with 0 text selection
    await rows.nth(2).locator("td").nth(1).click({ modifiers: ["Control"] });
    await rows.nth(1).locator(".product-card-link").click({ modifiers: ["Control"] });

    assert.equal((await getSelectedIds()).length, 3, "Ctrl+Click must deselect two rows leaving 3 selected");
    assert.equal(await getDomSelectionText(), "", "Ctrl+Click must not select browser text");
    assert.equal(await hasOpenProductCard(), false, "Ctrl+Click on product name link must not open product card");

    // 4. Targeted drag-selection inside Article cell of Row 3 ("21080-6105015-00") MUST work!
    const articleSpan = rows.nth(2).locator("td").nth(1).locator("span").first();
    const artBox = await articleSpan.boundingBox();
    assert.ok(artBox && artBox.width > 10, "Article span must have measurable bounding box");
    await page.mouse.move(artBox.x + 2, artBox.y + artBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(artBox.x + artBox.width - 2, artBox.y + artBox.height / 2, { steps: 8 });
    await page.mouse.up();

    const selectedArticleText = (await getDomSelectionText()).trim();
    assert.ok(
      selectedArticleText.includes("21080") || selectedArticleText.includes("6105015"),
      `Targeted drag in article cell must select article text, got: ${JSON.stringify(selectedArticleText)}`,
    );
    assert.equal((await getSelectedIds()).length, 3, "Targeted text drag must not wipe existing multi-row selection");

    // 5. Targeted drag-selection inside Product Name button (.product-card-link) MUST select text and NOT open card!
    const nameBtn = rows.nth(1).locator(".product-card-link");
    const nameBox = await nameBtn.boundingBox();
    assert.ok(nameBox && nameBox.width > 20, "Product name button must have measurable bounding box");
    await page.mouse.move(nameBox.x + 2, nameBox.y + nameBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(nameBox.x + Math.min(90, nameBox.width - 2), nameBox.y + nameBox.height / 2, { steps: 8 });
    await page.mouse.up();

    const selectedNameText = (await getDomSelectionText()).trim();
    assert.ok(
      selectedNameText.length >= 3,
      `Targeted drag inside product name must select text, got: ${JSON.stringify(selectedNameText)}`,
    );
    assert.equal(await hasOpenProductCard(), false, "Targeted text drag inside product name must not open product card");

    // 6. Plain single click on Row 4 clears text selection and selects only Row 4
    await rows.nth(3).locator("td").nth(1).click();
    assert.deepEqual(await getSelectedIds(), [products[3].id], "Plain click must select only clicked row");
    assert.equal(await getDomSelectionText(), "", "Plain click after text selection must clear old text selection");

    // 7. Plain single click on .product-card-link (no drag, no modifier) STILL opens product card
    assert.equal(productCardFetchCount, 0, "Product card must not have been requested during multi-select or text drag");
    await rows.nth(0).locator(".product-card-link").click();
    await page.waitForFunction(
      () => Boolean(document.querySelector(".product-card[open], [data-dw-tab-id^='product:'], .dw-tab[data-dw-tab^='product:']")),
      { timeout: 5000 },
    );
    assert.ok(productCardFetchCount >= 1, "Plain single click on product name link must open product card");

    assert.deepEqual(jsErrors, [], `Unexpected JS errors: ${jsErrors.join("; ")}`);
    await context.close();
    stopWorker = true;
    await workerLoop;
  } finally {
    stopWorker = true;
    await browser.close();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
