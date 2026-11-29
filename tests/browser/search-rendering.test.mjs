import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, sep } from "node:path";
import { chromium } from "playwright";

// Supplier formats from the reported Mazda search, with enough rows to exercise batching.
const article = "L309-14-248";
const oemOnly = "OEM-012345";
const offers = Array.from({ length: 308 }, (_, index) => ({ supplier: "autopiter",
  article: index === 2 ? "l30914248" : index === 3 ? "'L30914248" : index === 5 ? "L309-14-249" : article,
  brand: index === 3 ? "mA.zda" : [1, 2, 5].includes(index) ? "Mazda" : "TEST",
  title: `Тестовый товар ${index}`, price: 100 + index, quantity: 5, warehouse: `Тестовый склад ${index % 4}`,
  deliveryDate: null, deliveryDateApproximate: false, isReturnable: index % 4 !== 0, link: "https://autopiter.ru/" }));
const sse = (events) => events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");

for (const ending of ["completed", "fatal_error", "disconnect"]) {
test(`large pricing streams batch updates and retain all offers on ${ending}`, async (t) => {
  const frontend = resolve("src/frontend");
  let activeResponse;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const path = url.pathname;
    if (path === "/api/search") {
      if (url.searchParams.get("article") === oemOnly) {
        response.writeHead(200, { "Content-Type": "text/event-stream" });
        const found = url.searchParams.get("mode") === "brands" ? [{ type: "brand_candidates", brands: ["Mazda"] }] : [];
        response.end(sse([{ type: "search_started", article: oemOnly, suppliers: ["autopiter"] }, ...found,
          { type: "supplier_status", supplier: "autopiter", status: "completed" }, { type: "search_completed", article: oemOnly }]));
        return;
      }
      activeResponse = response;
      response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      response.write(sse([{ type: "search_started", article, suppliers: ["autopiter"] },
        { type: "supplier_status", supplier: "autopiter", status: "searching" },
        ...offers.slice(0, 154).map((result) => ({ type: "result", result }))]));
      return;
    }
    const file = resolve(frontend, `.${path === "/" ? "/index.html" : path}`);
    if (!file.startsWith(`${frontend}${sep}`)) return response.writeHead(404).end();
    try {
      const source = path === "/app.js" && process.env.TEST_SEARCH_RENDER_APP ? process.env.TEST_SEARCH_RENDER_APP : file;
      response.writeHead(200, { "Content-Type": file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html" }).end(await readFile(source));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: ending === "completed" ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
    page.setDefaultTimeout(60_000);
    const origin = `http://127.0.0.1:${server.address().port}`;
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem("autoservice.supplierVisibility", JSON.stringify(["autopiter"]));
      if (!localStorage.getItem("autoservice.searchState")) localStorage.setItem("autoservice.searchState", JSON.stringify({
        activeTabId: "render-test", tabs: [{ id: "render-test", article: "", enabledSuppliers: ["autopiter"], results: [] }],
      }));
      const original = Storage.prototype.setItem;
      window.searchStateWrites = 0;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage && key === "autoservice.searchState") window.searchStateWrites++;
        return original.call(this, key, value);
      };
    });
    const stockCalls = [];
    let releaseStock;
    const stockResponse = new Promise((resolve) => { releaseStock = resolve; });
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || url.pathname === "/api/search") return route.continue();
      if (url.pathname === "/api/search/local-stock") {
        const { items } = route.request().postDataJSON();
        stockCalls.push(items);
        if (items.some(({ article }) => article === oemOnly)) {
          return route.fulfill({ json: { available: [{ article: oemOnly, brand: "", kind: "replacement" }] } });
        }
        if (ending !== "completed") return route.fulfill({ status: 503, json: { code: "stock_unsupported" } });
        await stockResponse;
        return route.fulfill({ json: { available: [
          { article: "l30914248", brand: "MAZDA", kind: "original" },
          { article: "L30914249", brand: "MAZDA", kind: "replacement" },
        ] } });
      }
      const data = {
        "/api/suppliers/sessions": { sessions: [{ supplier: "autopiter", authorized: true, lastCheckedAt: null, lastAuthorizedAt: null }] },
        "/api/applicability/api-key": { configured: false, persistent: false, maskedKey: null },
        "/api/applicability/proxies": { persistent: false, activeRouteId: null, proxies: [], directLimited: false, usage: { requestCount: 0 }, directUsage: { requestCount: 0, secondsUntilReset: null } },
        "/api/garage/vehicles": { vehicles: [] },
      };
      return route.fulfill({ json: data[url.pathname] ?? { articles: [], brandCounts: [], hasMore: false } });
    });
    await page.goto(origin);
    await page.locator('#autopiter-auth-form[data-authorized="true"]').waitFor({ state: "attached" });
    await page.locator("#article-input").fill(article);
    const stockTab = page.locator('#results-delivery-tabs [data-delivery-window="stock"]');
    const soonTab = page.locator('#results-delivery-tabs [data-delivery-window="soon"]');
    assert.equal(await stockTab.isVisible(), false);
    await page.evaluate(() => {
      window.searchStateWrites = 0;
      window.tableReplacements = 0;
      new MutationObserver((records) => { window.tableReplacements += records.filter((record) => record.type === "childList").length; })
        .observe(document.querySelector("#results-body"), { childList: true });
    });
    const started = performance.now();
    await page.locator("#submit-button").click();
    await page.waitForFunction(() => document.querySelectorAll("#results-body .main-result-row").length === 115);
    assert.equal(await page.locator("#submit-button").isDisabled(), true);
    assert.equal(await page.locator("#results-body .main-result-row").first().isVisible(), true);
    if (ending === "completed") {
      assert.equal(await stockTab.isVisible(), false, "only confirmed availability exposes the tab");
      const before = await page.evaluate(() => window.tableReplacements);
      releaseStock();
      await stockTab.waitFor({ state: "visible" });
      assert.equal(await stockTab.innerText(), "На складе");
      const original = page.locator('#results-body [data-local-stock="original"]');
      assert.equal(await original.count(), 3, "dash, compact and apostrophe forms receive the same stock result");
      assert.equal(await original.first().locator(".local-stock-badge").innerText(), "На складе");
      const replacement = page.locator('#results-body [data-local-stock="replacement"]');
      assert.equal(await replacement.locator(".local-stock-badge").innerText(), "Есть аналог на складе");
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#results-body [data-local-stock="replacement"]')).backgroundColor === "rgb(255, 244, 213)");
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#results-body [data-local-stock="original"]')).backgroundColor === "rgb(225, 245, 232)");
      assert.equal(await page.evaluate(() => window.tableReplacements), before, "stock paints existing rows in place");
      assert.equal(await page.locator("#submit-button").isDisabled(), true, "stock can arrive before the last supplier");
      assert.equal(await soonTab.isVisible(), false);
      await page.locator('#results-delivery-tabs [data-delivery-window="all"]').press("ArrowRight");
      assert.equal(await stockTab.getAttribute("aria-selected"), "true");
      assert.equal(await page.locator("#results-body .main-result-row").count(), 4);
      await page.locator('#results-delivery-tabs [data-delivery-window="all"]').click();
    }
    activeResponse.end(sse([...offers.slice(154).map((result) => ({ type: "result", result })),
      ...(ending === "completed" ? [{ type: "supplier_status", supplier: "autopiter", status: "completed" }, { type: "search_completed", article }]
        : ending === "fatal_error" ? [{ type: "fatal_error", message: "Search failed" }] : [])]));
    await page.waitForFunction(() => document.querySelectorAll("#results-body .main-result-row").length === 231 && !document.querySelector("#submit-button").disabled);
    const metrics = await page.evaluate((article) => ({ writes: window.searchStateWrites, renders: window.tableReplacements,
      saved: JSON.parse(localStorage.getItem("autoservice.searchState")).tabs.find((tab) => tab.article === article).results.length }), article);
    t.diagnostic(`308 offers: ${Math.round(performance.now() - started)} ms; ${metrics.renders} table replacements; ${metrics.writes} state writes`);
    assert.equal(metrics.saved, 308);
    if (ending === "completed") {
      assert.equal(stockCalls.length, 1);
      assert.equal(stockCalls[0].length, 3, "308 offers have only three distinct stock keys");
    } else {
      assert.equal(await stockTab.isVisible(), false);
      await page.locator("#results-stock-status").getByText("Для проверки остатков обновите обработчик 1С").waitFor();
    }
    assert.ok(metrics.renders < 20, `Expected batched renders, received ${metrics.renders}`);
    assert.ok(metrics.writes < 20, `Expected batched persistence, received ${metrics.writes}`);
    if (ending !== "completed") assert.match(await page.locator("#global-status").textContent(), ending === "fatal_error" ? /Search failed/ : /Соединение/);
    assert.equal(await page.locator("#results-body .cart-offer-button:enabled").count(), 0);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll("#results-body .main-result-row").length === 231);
    if (ending === "completed") {
      await page.locator("#article-input").fill(oemOnly);
      await page.locator("#submit-button").click();
      const modalStock = page.locator("#article-analogs-stock-match");
      await modalStock.waitFor({ state: "visible" });
      assert.equal(await modalStock.innerText(), "Есть аналог на складе");
      assert.equal(await modalStock.getAttribute("data-stock-kind"), "replacement");
      assert.deepEqual(stockCalls.at(-1), [{ article: oemOnly, brand: "" }], "a search without offers checks the entered OEM once");
      await page.locator(".article-analogs-modal__close").click();
      assert.equal(await page.locator("#results-stock-match").innerText(), "Есть аналог на складе");
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close(); activeResponse?.destroy(); server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
}
