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

// Helper that dispatches realistic fast USB HID keyboard-wedge keydown events in the browser.
async function simulateHidScan(page, keys, { gapMs = 8, targetSelector = null } = {}) {
  await page.evaluate(async ({ keys, gapMs, targetSelector }) => {
    const target = targetSelector ? document.querySelector(targetSelector) : (document.activeElement || document.body);
    if (target instanceof HTMLElement && targetSelector) target.focus();
    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    for (let i = 0; i < keys.length; i += 1) {
      const spec = typeof keys[i] === "string"
        ? {
          key: keys[i],
          code: /^[0-9]$/.test(keys[i])
            ? `Digit${keys[i]}`
            : /^[a-zA-Z]$/.test(keys[i])
              ? `Key${keys[i].toUpperCase()}`
              : keys[i] === "-"
                ? "Minus"
                : keys[i] === "Enter"
                  ? "Enter"
                  : keys[i] === "F7"
                    ? "F7"
                    : "",
          shiftKey: /^[A-Z]$/.test(keys[i]),
        }
        : keys[i];

      const currentTarget = document.activeElement || target || document.body;
      const event = new KeyboardEvent("keydown", {
        key: spec.key,
        code: spec.code || "",
        shiftKey: Boolean(spec.shiftKey),
        repeat: Boolean(spec.repeat),
        bubbles: true,
        cancelable: true,
      });
      const notCancelled = currentTarget.dispatchEvent(event);

      // Emulate browser default text insertion into <input> when keydown is not cancelled.
      if (notCancelled && currentTarget instanceof HTMLInputElement && spec.key.length === 1 && !spec.ctrlKey && !spec.altKey && !spec.metaKey) {
        currentTarget.value += spec.key;
        currentTarget.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (notCancelled && currentTarget instanceof HTMLInputElement && spec.key === "Enter") {
        currentTarget.form?.requestSubmit();
      }
      if (notCancelled && currentTarget instanceof HTMLButtonElement && (spec.key === "Enter" || spec.key === " ")) {
        currentTarget.click();
      }
      if (gapMs > 0 && i < keys.length - 1) await delay(gapMs);
    }
  }, { keys, gapMs, targetSelector });
}

test("PC USB-HID barcode scanner opens product cards on Nomenclature list like 1C across layouts, focus states, and modals", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-browser-hid-scan-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");

  const server = createAggregatorServer({
    application: {
      listSupplierSessions: () => [],
      getApplicabilityApiKeyState: () => ({ configured: false }),
      getApplicabilityProxyState: () => ({ routes: [], selectedRouteId: null }),
      streamSearch: async () => {},
    },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const p1 = randomUUID();
  const p2 = randomUUID();
  const orgMain = randomUUID();
  const whMain = randomUUID();

  const barcodeCatalog = {
    "2000043626425": {
      id: p1,
      name: "Электровентилятор ВАЗ-21214 | Авто-Вираж",
      article: "2124-1300024-43",
      brand: "Авто-Вираж",
      stock: 1,
      purchase: 3600,
      retail: 4950,
    },
    "4607024123456": {
      id: p2,
      name: "Фильтр масляный W712/75 | MANN-FILTER",
      article: "W712/75",
      brand: "MANN-FILTER",
      stock: 5,
      purchase: 420,
      retail: 680,
    },
    "ABC-12345": {
      id: p2,
      name: "Фильтр масляный W712/75 | MANN-FILTER",
      article: "W712/75",
      brand: "MANN-FILTER",
      stock: 5,
      purchase: 420,
      retail: 680,
    },
    "4321": {
      id: p1,
      name: "Электровентилятор ВАЗ-21214 | Авто-Вираж",
      article: "2124-1300024-43",
      brand: "Авто-Вираж",
      stock: 1,
      purchase: 3600,
      retail: 4950,
    },
  };

  const productsById = {
    [p1]: barcodeCatalog["2000043626425"],
    [p2]: barcodeCatalog["4607024123456"],
  };

  const seenBarcodes = [];
  const seenStockQueries = [];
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

        // Barcode lookup job (does not have options.productCard/productEdit/stock)
        if (typeof job.barcode === "string") {
          seenBarcodes.push(job.barcode);
          const match = barcodeCatalog[job.barcode];
          const lookupBody = match
            ? {
              requestId: job.id,
              leaseId: job.leaseId,
              status: "found",
              products: [{
                id: match.id,
                name: match.name,
                characteristicId: null,
                characteristicName: null,
                prices: {
                  purchase: { amount: match.purchase, currency: "RUB" },
                  retail: { amount: match.retail, currency: "RUB" },
                  retailCashless: { amount: match.retail, currency: "RUB" },
                },
                statistics: { stockWithOrders: match.stock, unit: "шт", monthlySales: null },
              }],
            }
            : {
              requestId: job.id,
              leaseId: job.leaseId,
              status: "not_found",
              products: [],
            };
          await fetch(`${origin}/api/integration/1c/nomenclature/results`, {
            method: "POST", ...json(lookupBody, workerHeaders),
          }).catch(() => null);
          continue;
        }

        const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
        if (job.options?.productEdit?.action === "receiptContext") {
          const item = productsById[job.options.productEdit.productId];
          body.productEdit = {
            action: "receiptContext",
            productId: item.id,
            ok: true,
            product: {
              id: item.id,
              name: item.name,
              article: item.article,
              brand: item.brand,
              unit: "шт",
              integerOnly: true,
              canReceipt: true,
            },
            purchasePrice: item.purchase,
            canUpdatePurchasePrice: true,
            defaultOrganizationId: orgMain,
            defaultWarehouseId: whMain,
            organizations: [{ id: orgMain, name: "ООО Автосервис" }],
            warehouses: [{ id: whMain, name: "Основной склад", isOrderWarehouse: false, requiresIncomingOrder: false }],
          };
        } else if (job.options?.productCard) {
          const item = productsById[job.options.productCard.id];
          const view = job.options.productCard.view;
          body.productCard = {
            id: item.id,
            view,
            data: view === "preview" || view === "card" ? {
              name: item.name,
              article: item.article,
              brand: item.brand,
              brandId: null,
              category: "Запчасти",
              categoryId: null,
              unit: "шт",
              stock: item.stock,
              stockDetails: { original: item.stock, replacements: [] },
              image: null, incoming: null, monthlySales: null, average: null, recommendation: null,
              period: { from: "2026-11-01", to: "2026-12-01" },
              prices: [], oem: [], applicability: [], replacements: [],
              canEditReplacements: true, canEditProduct: true,
              detailsPending: false, priceTypes: [], defaultPriceTypes: [],
            } : null,
          };
        } else {
          seenStockQueries.push(job.query ?? "");
          const allRows = [
            { id: p1, name: productsById[p1].name, article: productsById[p1].article, quantity: 1, incoming: { original: 0, replacement: 0 }, stockDetails: { original: 1, replacements: [] } },
            { id: p2, name: productsById[p2].name, article: productsById[p2].article, quantity: 5, incoming: { original: 0, replacement: 0 }, stockDetails: { original: 5, replacements: [] } },
          ];
          const q = (job.query ?? "").toLowerCase();
          const filtered = q ? allRows.filter((row) => row.name.toLowerCase().includes(q) || row.article.toLowerCase().includes(q)) : allRows;
          body.products = filtered;
          body.totalCount = filtered.length;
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
        "/api/auth/session": { enabled: false, user: null },
        "/api/repairs": { repairs: [] },
        "/api/suppliers/sessions": { sessions: [] },
        "/api/applicability/api-key": { configured: false },
        "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
      };
      const body = responses[url.pathname];
      if (!body) return route.continue();
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });

    await page.goto(origin);
    await page.locator("#nomenclature-function-tab").click();
    await page.locator("#nomenclature-stock-rows tr").first().waitFor({ state: "visible" });

    // 1. Focus is on a button (#nomenclature-stock-refresh): fast scan opens product card and does NOT click the button.
    const refreshCallsBefore = seenStockQueries.length;
    await page.locator("#nomenclature-stock-refresh").focus();
    await simulateHidScan(page, [..."2000043626425", "Enter"], { gapMs: 8 });
    const cardDialog = page.locator("dialog.product-card");
    await cardDialog.waitFor({ state: "visible" });
    await page.waitForFunction(
      () => document.querySelector("dialog.product-card #product-card-title")?.textContent?.includes("Электровентилятор ВАЗ-21214"),
    );
    assert.equal(seenStockQueries.length, refreshCallsBefore, "Focused refresh button must not be clicked by scanner Enter");
    assert.equal(await page.locator("#nomenclature-code").inputValue(), "2000043626425");

    // 2. While view-only product card is open, scanning a second barcode with Russian keyboard layout switches card directly.
    await simulateHidScan(page, [
      { key: "Ф", code: "KeyA", shiftKey: true },
      { key: "И", code: "KeyB", shiftKey: true },
      { key: "С", code: "KeyC", shiftKey: true },
      { key: "-", code: "Minus", shiftKey: false },
      { key: "1", code: "Digit1", shiftKey: false },
      { key: "2", code: "Digit2", shiftKey: false },
      { key: "3", code: "Digit3", shiftKey: false },
      { key: "4", code: "Digit4", shiftKey: false },
      { key: "5", code: "Digit5", shiftKey: false },
      { key: "Enter", code: "Enter", shiftKey: false },
    ], { gapMs: 8 });
    await page.waitForFunction(
      () => document.querySelector("dialog.product-card #product-card-title")?.textContent?.includes("Фильтр масляный W712/75"),
    );
    assert.equal(seenBarcodes.at(-1), "ABC-12345");

    // 3. Scanning an unknown barcode while view-only card is open closes idle card and displays not-found feedback.
    await simulateHidScan(page, [..."9999999999999", "Enter"], { gapMs: 8 });
    await page.waitForFunction(() => {
      const dialog = document.querySelector("dialog.product-card");
      const msg = document.querySelector("#nomenclature-lookup-feedback")?.textContent || "";
      return (!dialog || !dialog.open) && msg.includes("Товар с таким кодом в 1С не найден.");
    });

    // 4. Focus inside readonly #nomenclature-code still allows scanning!
    await page.locator("#nomenclature-code").focus();
    await simulateHidScan(page, [..."4607024123456", "Enter"], { gapMs: 8 });
    await cardDialog.waitFor({ state: "visible" });
    await page.waitForFunction(
      () => document.querySelector("dialog.product-card #product-card-title")?.textContent?.includes("Фильтр масляный W712/75"),
    );

    // 5. While an interactive subview (Оприходовать) is open inside product card, HID scanner MUST NOT intercept typing!
    await cardDialog.locator(".product-card-receipt-trigger").click();
    await cardDialog.locator(".product-receipt-form").waitFor({ state: "visible" });
    await cardDialog.getByLabel("Количество к оприходованию").focus();
    const lookupsBeforeModal = seenBarcodes.length;
    await simulateHidScan(page, [..."2000043626425", "Enter"], { gapMs: 8 });
    await page.waitForTimeout(100);
    assert.equal(seenBarcodes.length, lookupsBeforeModal, "HID scanner must not hijack input inside receipt subview");
    await cardDialog.getByRole("button", { name: "Закрыть" }).click();
    await cardDialog.waitFor({ state: "hidden" });

    // 6. Focus inside #nomenclature-stock-query:
    //    (a) Fast HID scan cancels stock search (0 stock requests for barcode), restores search box, and opens card.
    const searchInput = page.locator("#nomenclature-stock-query");
    await searchInput.focus();
    const stockQueriesBeforeSearchScan = seenStockQueries.length;
    await simulateHidScan(page, [..."2000043626425", "Enter"], { gapMs: 8, targetSelector: "#nomenclature-stock-query" });
    await cardDialog.waitFor({ state: "visible" });
    await page.waitForFunction(
      () => document.querySelector("dialog.product-card #product-card-title")?.textContent?.includes("Электровентилятор ВАЗ-21214"),
    );
    await page.waitForTimeout(200);
    assert.equal(await searchInput.inputValue(), "", "Search input must be restored after fast HID barcode scan");
    assert.ok(
      !seenStockQueries.slice(stockQueriesBeforeSearchScan).some((q) => q.includes("2000043626425")),
      "Barcode must not trigger stock list text search",
    );
    await cardDialog.getByRole("button", { name: "Закрыть" }).click();
    await cardDialog.waitFor({ state: "hidden" });

    //    (b) 1C F7 prefix inside #nomenclature-stock-query does not even mutate input or reload table!
    await searchInput.focus();
    const stockQueriesBeforeF7 = seenStockQueries.length;
    await simulateHidScan(page, ["F7", ..."4321", "Enter"], { gapMs: 8, targetSelector: "#nomenclature-stock-query" });
    await cardDialog.waitFor({ state: "visible" });
    await page.waitForFunction(
      () => document.querySelector("dialog.product-card #product-card-title")?.textContent?.includes("Электровентилятор ВАЗ-21214"),
    );
    assert.equal(seenBarcodes.at(-1), "4321");
    assert.equal(seenStockQueries.length, stockQueriesBeforeF7, "F7-prefixed scan in search box must trigger 0 stock queries");
    await cardDialog.getByRole("button", { name: "Закрыть" }).click();
    await cardDialog.waitFor({ state: "hidden" });

    //    (b2) 1C F7 prefix without Enter suffix (idle flush) + Tab suffix outside inputs.
    await page.locator("#nomenclature-stock-refresh").focus();
    await simulateHidScan(page, ["F7", ..."4607024123456"], { gapMs: 8 });
    await cardDialog.waitFor({ state: "visible" });
    await page.waitForFunction(
      () => document.querySelector("dialog.product-card #product-card-title")?.textContent?.includes("Фильтр масляный W712/75"),
    );
    await simulateHidScan(page, [..."2000043626425", { key: "Tab", code: "Tab", shiftKey: false }], { gapMs: 8 });
    await page.waitForFunction(
      () => document.querySelector("dialog.product-card #product-card-title")?.textContent?.includes("Электровентилятор ВАЗ-21214"),
    );
    await cardDialog.getByRole("button", { name: "Закрыть" }).click();
    await cardDialog.waitFor({ state: "hidden" });

    //    (c) Normal human typing in #nomenclature-stock-query performs text search and does NOT trigger barcode lookup.
    const lookupsBeforeHumanTyping = seenBarcodes.length;
    await searchInput.focus();
    await simulateHidScan(page, [..."фильтр", "Enter"], { gapMs: 95, targetSelector: "#nomenclature-stock-query" });
    await page.waitForFunction(() => document.querySelectorAll("#nomenclature-stock-rows tr").length === 1);
    assert.equal(seenBarcodes.length, lookupsBeforeHumanTyping, "Human typing in search box must not trigger barcode lookup");
    assert.ok(seenStockQueries.includes("фильтр"), "Human typing must execute normal stock search");

    //    (d) Held-down key auto-repeat (event.repeat=true) must not trigger barcode lookup.
    await searchInput.fill("");
    const lookupsBeforeRepeat = seenBarcodes.length;
    await simulateHidScan(page, [
      { key: "1", code: "Digit1", repeat: false },
      ...Array.from({ length: 8 }, () => ({ key: "1", code: "Digit1", repeat: true })),
      { key: "Enter", code: "Enter", repeat: false },
    ], { gapMs: 20, targetSelector: "#nomenclature-stock-query" });
    await page.waitForTimeout(120);
    assert.equal(seenBarcodes.length, lookupsBeforeRepeat, "Key auto-repeat must not be misdetected as HID scan");

    // 7. Switching away from Nomenclature tab disables HID scanner.
    await page.locator("#markup-function-tab").click();
    const lookupsBeforeOtherTab = seenBarcodes.length;
    await simulateHidScan(page, [..."2000043626425", "Enter"], { gapMs: 8 });
    await page.waitForTimeout(120);
    assert.equal(seenBarcodes.length, lookupsBeforeOtherTab, "HID scanner must stay inactive outside Nomenclature tab");

    await context.close();
  } finally {
    stopWorker = true;
    await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

test("Product card HID scanner-receive button routes PC scans into interchangeable items instead of opening a new card", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-browser-hid-repl-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");

  const server = createAggregatorServer({
    application: {
      listSupplierSessions: () => [],
      getApplicabilityApiKeyState: () => ({ configured: false }),
      getApplicabilityProxyState: () => ({ routes: [], selectedRouteId: null }),
      streamSearch: async () => {},
    },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const p1 = randomUUID();
  const p2 = randomUUID();
  const p3 = randomUUID();
  const orgMain = randomUUID();
  const whMain = randomUUID();

  const productsById = {
    [p1]: { id: p1, name: "Фильтр масляный OC 90 | KNECHT", article: "OC 90", brand: "KNECHT", stock: 2, purchase: 300, retail: 480 },
    [p2]: { id: p2, name: "Фильтр масляный W712/75 | MANN-FILTER", article: "W712/75", brand: "MANN-FILTER", stock: 3, purchase: 420, retail: 680 },
    [p3]: { id: p3, name: "Фильтр масляный P550 | BOSCH", article: "P550", brand: "BOSCH", stock: 4, purchase: 390, retail: 620 },
  };
  const replacementsByBarcode = {
    "4607024123456": productsById[p2],
    "4607024777777": productsById[p3],
  };

  let p1Replacements = [];
  let cardFetches = 0;
  const seenCardLookups = [];
  const seenReplacementRequests = [];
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

        if (typeof job.barcode === "string") {
          seenCardLookups.push(job.barcode);
          const match = replacementsByBarcode[job.barcode];
          await fetch(`${origin}/api/integration/1c/nomenclature/results`, {
            method: "POST",
            ...json(match ? {
              requestId: job.id,
              leaseId: job.leaseId,
              status: "found",
              products: [{
                id: match.id,
                name: match.name,
                characteristicId: null,
                characteristicName: null,
                prices: {
                  purchase: { amount: match.purchase, currency: "RUB" },
                  retail: { amount: match.retail, currency: "RUB" },
                  retailCashless: { amount: match.retail, currency: "RUB" },
                },
                statistics: { stockWithOrders: match.stock, unit: "шт", monthlySales: null },
              }],
            } : { requestId: job.id, leaseId: job.leaseId, status: "not_found", products: [] }, workerHeaders),
          }).catch(() => null);
          continue;
        }

        const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
        if (job.options?.replacements) {
          const req = job.options.replacements;
          seenReplacementRequests.push(req);
          if (req.action === "add" && req.barcode === "4609999999999") {
            body.replacements = {
              action: "add",
              productId: req.productId,
              ok: false,
              error: "По штрихкоду найдено несколько товаров. Выберите нужный.",
              candidates: [
                { id: p2, name: productsById[p2].name, article: productsById[p2].article, brand: productsById[p2].brand },
                { id: p3, name: productsById[p3].name, article: productsById[p3].article, brand: productsById[p3].brand },
              ],
            };
          } else if (req.action === "add" && req.barcode && replacementsByBarcode[req.barcode]) {
            const added = replacementsByBarcode[req.barcode];
            if (!p1Replacements.some((item) => item.id === added.id)) {
              p1Replacements = [...p1Replacements, { id: added.id, name: added.name, article: added.article, brand: added.brand, automatic: false }];
            }
            const totalStock = productsById[p1].stock + p1Replacements.reduce((sum, item) => sum + (productsById[item.id]?.stock ?? 0), 0);
            body.replacements = {
              action: "add",
              productId: req.productId,
              ok: true,
              addedProduct: { id: added.id, name: added.name, article: added.article, brand: added.brand },
              linkedCount: p1Replacements.length + 1,
              replacements: p1Replacements,
              stock: totalStock,
              stockDetails: {
                original: productsById[p1].stock,
                replacements: p1Replacements.map((r) => ({ id: r.id, name: r.name, article: r.article, quantity: productsById[r.id]?.stock ?? 0 })),
              },
            };
          }
        } else if (job.options?.productEdit?.action === "receiptContext") {
          const item = productsById[job.options.productEdit.productId];
          body.productEdit = {
            action: "receiptContext",
            productId: item.id,
            ok: true,
            product: { id: item.id, name: item.name, article: item.article, brand: item.brand, unit: "шт", integerOnly: true, canReceipt: true },
            purchasePrice: item.purchase,
            canUpdatePurchasePrice: true,
            defaultOrganizationId: orgMain,
            defaultWarehouseId: whMain,
            organizations: [{ id: orgMain, name: "ООО Автосервис" }],
            warehouses: [{ id: whMain, name: "Основной склад", isOrderWarehouse: false, requiresIncomingOrder: false }],
          };
        } else if (job.options?.productCard) {
          cardFetches += 1;
          const item = productsById[job.options.productCard.id];
          const view = job.options.productCard.view;
          body.productCard = {
            id: item.id,
            view,
            data: view === "preview" || view === "card" ? {
              name: item.name,
              article: item.article,
              brand: item.brand,
              brandId: null,
              category: "Фильтры",
              categoryId: null,
              unit: "шт",
              stock: item.stock,
              stockDetails: { original: item.stock, replacements: [] },
              image: null, incoming: null, monthlySales: null, average: null, recommendation: null,
              period: { from: "2026-11-01", to: "2026-12-01" },
              prices: [], oem: [], applicability: [],
              replacements: item.id === p1 ? p1Replacements : [],
              canEditReplacements: true,
              canEditProduct: true,
              detailsPending: false,
              priceTypes: [],
              defaultPriceTypes: [],
            } : null,
          };
        } else {
          body.products = [
            { id: p1, name: productsById[p1].name, article: productsById[p1].article, quantity: 2, incoming: { original: 0, replacement: 0 }, stockDetails: { original: 2, replacements: [] } },
          ];
          body.totalCount = 1;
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
        "/api/auth/session": { enabled: false, user: null },
        "/api/repairs": { repairs: [] },
        "/api/suppliers/sessions": { sessions: [] },
        "/api/applicability/api-key": { configured: false },
        "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
      };
      const body = responses[url.pathname];
      if (!body) return route.continue();
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });

    await page.goto(origin);
    await page.locator("#nomenclature-function-tab").click();
    await page.locator("#nomenclature-stock-rows .product-card-link").first().click();

    const cardDialog = page.locator("dialog.product-card");
    const hidScanBtn = cardDialog.locator(".product-card-replacements-hid-scan");
    await hidScanBtn.waitFor({ state: "visible" });
    assert.equal(await hidScanBtn.getAttribute("aria-pressed"), "false");
    assert.equal(cardFetches, 1);

    // 1. Arm scanner-receive mode; focus stays on the toggle button.
    await hidScanBtn.click();
    assert.equal(await hidScanBtn.getAttribute("aria-pressed"), "true");
    assert.match(await cardDialog.locator(".product-card-replacements-feedback").textContent(), /Приём сканером включён/);

    // 2. Scan first barcode (USB-HID Enter suffix) -> adds to replacements without clicking button or opening another card!
    await simulateHidScan(page, [..."4607024123456", "Enter"], { gapMs: 8 });
    await cardDialog.locator(".product-card-replacements-list").getByRole("cell", { name: "W712/75", exact: true }).waitFor({ state: "visible" });
    assert.equal(seenCardLookups.length, 0, "Armed replacement scan must not run global card lookup");
    assert.equal(cardFetches, 1, "Adding replacement by PC scan must update card in-place with 0 extra GETs");
    assert.equal(await cardDialog.locator("#product-card-title").textContent(), productsById[p1].name);
    assert.equal(await hidScanBtn.getAttribute("aria-pressed"), "true", "Scanner-receive mode stays armed for consecutive scans");
    assert.deepEqual(
      { action: seenReplacementRequests[0].action, productId: seenReplacementRequests[0].productId, barcode: seenReplacementRequests[0].barcode, chain: seenReplacementRequests[0].chain },
      { action: "add", productId: p1, barcode: "4607024123456", chain: true },
    );

    // 3. Scan second barcode consecutively with 1C F7 prefix (no Enter) -> adds second replacement directly!
    await simulateHidScan(page, ["F7", ..."4607024777777"], { gapMs: 8 });
    await cardDialog.locator(".product-card-replacements-list").getByRole("cell", { name: "P550", exact: true }).waitFor({ state: "visible" });
    assert.equal(seenCardLookups.length, 0);
    assert.equal(await cardDialog.locator("#product-card-title").textContent(), productsById[p1].name);

    // 4. Ambiguous barcode (409) opens candidate picker without closing the card.
    await simulateHidScan(page, [..."4609999999999", "Enter"], { gapMs: 8 });
    await cardDialog.locator('.product-card-picker-item:has-text("P550")').waitFor({ state: "visible" });
    assert.equal(seenCardLookups.length, 0);

    // 5. Verify responsive layout at 390px has no horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await cardDialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true, "Product card must not overflow at 390px");
    await page.setViewportSize({ width: 1440, height: 900 });

    // 6. Entering a subview (Оприходовать) automatically disarms scanner-receive mode.
    await cardDialog.locator(".product-card-receipt-trigger").click();
    await cardDialog.locator(".product-receipt-form").waitFor({ state: "visible" });
    await cardDialog.locator(".product-card-back-btn").click();
    await hidScanBtn.waitFor({ state: "visible" });
    assert.equal(await hidScanBtn.getAttribute("aria-pressed"), "false");

    // 7. Re-arm, then manually turn off -> next scan returns to normal behavior (opens p2's card).
    await hidScanBtn.click();
    assert.equal(await hidScanBtn.getAttribute("aria-pressed"), "true");
    await hidScanBtn.click();
    assert.equal(await hidScanBtn.getAttribute("aria-pressed"), "false");
    await simulateHidScan(page, [..."4607024123456", "Enter"], { gapMs: 8 });
    await page.waitForFunction(
      () => document.querySelector("dialog.product-card #product-card-title")?.textContent?.includes("Фильтр масляный W712/75"),
    );
    assert.equal(seenCardLookups.at(-1), "4607024123456");

    await context.close();
  } finally {
    stopWorker = true;
    await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
