import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { productCardFixture } from "../fixtures/product-card.mjs";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("browser checks stock analogs from nomenclature ПКМ and product card, copies AI prompt, links by chain, and hides OEM pricing stock matches", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nomenclature-stock-analogs-e2e-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "database.sqlite");

  const sourceItem = { id: randomUUID(), name: "Фильтр масляный W712/95 | MANN", article: "W712/95", brand: "MANN", ownStock: 3 };
  const analogNew1 = { id: randomUUID(), name: "Фильтр масляный OP616/3 | FILTRON", article: "OP616/3", brand: "FILTRON", ownStock: 5 };
  const analogNew2 = { id: randomUUID(), name: "Фильтр масляный OC977/1 | MAHLE", article: "OC977/1", brand: "MAHLE", ownStock: 0, replacementStock: 2 };
  const analogLinked = { id: randomUUID(), name: "Фильтр масляный F026407143 | BOSCH", article: "F026407143", brand: "BOSCH", ownStock: 1 };
  const catalog = [sourceItem, analogNew1, analogNew2, analogLinked];
  const byId = new Map(catalog.map((item) => [item.id, item]));
  const linkedToSource = new Set([analogLinked.id]);
  const linkRequests = [];
  const stockAnalogBatches = [];
  const searchCalls = [];

  const server = createAggregatorServer({
    application: {
      async streamSearch(query, emit) {
        searchCalls.push(query);
        emit({ type: "search_started", article: query.article, suppliers: ["part-kom"] });
        if ("mode" in query && query.mode === "analogs") {
          const analogs = [
            { supplier: "part-kom", brand: "FILTRON", article: "OP616/3", title: "Фильтр масляный", price: 420, quantity: 10, warehouse: "МСК", deliveryDate: "2026-12-16" },
            { supplier: "part-kom", brand: "MAHLE", article: "OC977/1", title: "Фильтр масляный", price: 610, quantity: 4, warehouse: "МСК", deliveryDate: "2026-12-16" },
            { supplier: "part-kom", brand: "BOSCH", article: "F026407143", title: "Фильтр масляный", price: 590, quantity: 6, warehouse: "МСК", deliveryDate: "2026-12-16" },
            { supplier: "part-kom", brand: "UNKNOWN", article: "NO-STOCK-99", title: "Фильтр нет на складе", price: 300, quantity: 3, warehouse: "МСК", deliveryDate: "2026-12-16" },
          ];
          for (const result of analogs) emit({ type: "result", result });
          emit({ type: "search_completed", article: query.article });
          return;
        }
        // Step 1 regular pricing search
        emit({
          type: "result",
          result: { supplier: "part-kom", brand: "MANN-FILTER", article: "W712/95", title: "Фильтр масляный MANN", price: 890, quantity: 8, warehouse: "МСК", deliveryDate: "2026-12-16" },
        });
        emit({
          type: "result",
          result: { supplier: "part-kom", brand: "OEM-ONLY-BRAND", article: "OEM-12345", title: "OEM позиция без остатка", price: 950, quantity: 2, warehouse: "МСК", deliveryDate: "2026-12-16" },
        });
        emit({ type: "search_completed", article: query.article });
      },
    },
    publicDir: resolve("src/frontend"),
  });

  const base = await new Promise((resolveUrl) => server.listen(0, "127.0.0.1", () => resolveUrl(`http://127.0.0.1:${server.address().port}`)));
  const request = (path, options) => fetch(`${base}${path}`, options);
  const { token } = await (await request("/api/nomenclature/connection", { method: "POST", ...json({}) })).json();
  const headers = { Authorization: `Bearer ${token}` };

  let stopped = false;
  const workerLoop = (async () => {
    while (!stopped) {
      let pollRes;
      try {
        pollRes = await request("/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=43", { headers });
      } catch {
        break;
      }
      if (!pollRes.ok) break;
      const { request: job } = await pollRes.json();
      if (!job) continue;

      const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
      if (job.options?.pricingStock) {
        const matches = [];
        job.options.pricingStock.forEach((item, index) => {
          if (item.article === "W712/95") matches.push({ index, kind: "original", quantity: 3 });
          // Emit legacy OEM match too — must be dropped and never highlighted!
          if (item.article === "OEM-12345") matches.push({ index, kind: "oem", quantity: 9 });
        });
        body.pricingStock = matches;
      } else if (job.options?.productCard) {
        const item = byId.get(job.options.productCard.id);
        const replacements = [...linkedToSource]
          .filter((id) => id !== item.id)
          .map((id) => {
            const other = byId.get(id);
            return { id: other.id, name: other.name, article: other.article, brand: other.brand, automatic: false };
          });
        body.productCard = {
          id: job.options.productCard.id,
          view: job.options.productCard.view,
          data: job.options.productCard.view === "preview" || job.options.productCard.view === "card"
            ? productCardFixture(item, { brand: item.brand, stock: item.ownStock, stockDetails: { original: item.ownStock, replacements: [] }, replacements, canEditReplacements: true })
            : { image: null, incoming: { original: 0, replacement: 0 }, monthlySales: [], average: 0, recommendation: 0 },
        };
      } else if (job.options?.replacements?.action === "stockMatches") {
        stockAnalogBatches.push(job.options.replacements);
        const wanted = new Set(job.options.replacements.items.map((i) => i.article));
        const items = [];
        if (wanted.has("OP616/3")) {
          items.push({ id: analogNew1.id, name: analogNew1.name, article: analogNew1.article, brand: analogNew1.brand, kind: "original", quantity: 5, alreadyLinked: linkedToSource.has(analogNew1.id) });
        }
        if (wanted.has("OC977/1")) {
          items.push({ id: analogNew2.id, name: analogNew2.name, article: analogNew2.article, brand: analogNew2.brand, kind: "replacement", quantity: 2, alreadyLinked: linkedToSource.has(analogNew2.id) });
        }
        if (wanted.has("F026407143")) {
          items.push({ id: analogLinked.id, name: analogLinked.name, article: analogLinked.article, brand: analogLinked.brand, kind: "original", quantity: 1, alreadyLinked: linkedToSource.has(analogLinked.id) });
        }
        body.replacements = { action: "stockMatches", items };
      } else if (job.options?.productEdit?.action === "categories") {
        body.productEdit = { action: "categories", items: [] };
      } else if (job.options?.productEdit?.action === "update") {
        const req = job.options.productEdit;
        const target = byId.get(req.productId);
        if (target) {
          target.name = req.name;
          target.article = req.article;
        }
        body.productEdit = {
          action: "update",
          productId: req.productId,
          ok: true,
          name: req.name,
          article: req.article,
          brand: target?.brand || "",
          brandId: null,
          category: "",
          categoryId: null,
          renamedReplacementsCount: 0,
          replacements: [],
          stock: target?.ownStock || 0,
          stockDetails: { original: target?.ownStock || 0, replacements: [] },
        };
      } else if (job.options?.replacements?.action === "link") {
        linkRequests.push(job.options.replacements);
        for (const id of job.options.replacements.productIds) {
          if (id !== sourceItem.id) linkedToSource.add(id);
        }
        body.replacements = { action: "link", ok: true, linkedCount: linkedToSource.size + 1 };
      } else {
        body.products = catalog.map((item) => ({
          id: item.id,
          name: item.name,
          article: item.article,
          quantity: item.ownStock || item.replacementStock || 0,
          incoming: { original: 0, replacement: 0 },
        }));
        body.totalCount = catalog.length;
        body.priceTypes = [];
        if (job.options?.navigation) body.navigation = { categories: [], groups: [], oemBrands: [] };
      }

      await request("/api/integration/1c/nomenclature/stock-results", { method: "POST", ...json(body, headers) });
    }
  })();

  let browser = null;
  const pageErrors = [];
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.addInitScript(() => {
      window.__copiedTexts = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text) => { window.__copiedTexts.push(text); },
          readText: async () => window.__copiedTexts.at(-1) || "",
        },
      });
    });

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === "/api/suppliers/sessions") {
        return route.fulfill({ json: { sessions: [{ supplier: "part-kom", authorized: true }] } });
      }
      return route.continue();
    });

    // Register worker v43 heartbeat before opening the page.
    await request("/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=43", { headers });

    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);

    // 1. Verify OEM pricing stock match is NOT highlighted in Проценка, while original IS highlighted.
    await page.fill("#article-input", "W712/95");
    await page.click('#search-form button[type="submit"]');
    await page.waitForSelector('#results-body [data-local-stock="original"]');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#results-body [data-local-stock="oem"]').count(), 0, "OEM stock matches must never be highlighted");
    assert.equal(await page.locator('#results-body .local-stock-badge[data-stock-kind="oem"]').count(), 0);

    // 2. Open Номенклатура and trigger «Проверить аналоги на складе» via ПКМ menu.
    const nomTab = page.locator("#nomenclature-function-tab");
    if (await nomTab.isVisible()) {
      await nomTab.click();
    } else {
      await page.evaluate(() => document.getElementById("nomenclature-function-tab")?.click());
    }
    const sourceRow = page.locator(`#nomenclature-stock-rows tr[data-product-id="${sourceItem.id}"]`);
    await sourceRow.waitFor({ state: "visible" });
    await sourceRow.click({ button: "right" });

    const desktopMenuItem = page.locator(".dg-ctx-menu button", { hasText: "Проверить аналоги на складе" });
    const classicMenuItem = page.locator("#nomenclature-context-check-analogs");
    if (await desktopMenuItem.isVisible()) {
      await desktopMenuItem.click();
    } else {
      await classicMenuItem.waitFor({ state: "visible" });
      await classicMenuItem.click();
    }

    const dialog = page.locator("#nomenclature-stock-analogs-dialog");
    await dialog.waitFor({ state: "visible" });

    // Wait for pipeline (Step 1 pricing -> Step 2 analogs with matched MANN-FILTER -> Step 3 1C stock batch) to finish.
    await page.waitForSelector('#stock-analogs-list li[data-product-id="' + analogNew1.id + '"]');
    await page.waitForSelector('#stock-analogs-list li[data-product-id="' + analogNew2.id + '"]');
    await page.waitForSelector('#stock-analogs-list li[data-product-id="' + analogLinked.id + '"]');
    await page.waitForFunction(() => document.querySelector(".stock-analogs__status-text")?.textContent?.includes("Готово"));

    assert.equal(stockAnalogBatches.length, 1, "All analog candidates must be checked in a single 1C batch");
    assert.ok(searchCalls.some((q) => "mode" in q && q.mode === "analogs" && q.brand === "MANN-FILTER"), "Must auto-match MANN -> MANN-FILTER from Step 1 pricing");

    // Verify source header shows article, brand and name.
    assert.equal(await dialog.locator(".stock-analogs__article").textContent(), "W712/95");
    assert.equal(await dialog.locator(".stock-analogs__brand").textContent(), "MANN");
    assert.match(await dialog.locator(".stock-analogs__source-name").textContent(), /Фильтр масляный W712\/95/);

    // Verify ordering: unlinked items first (#1, #2), already-linked last (#3).
    const rowIds = await dialog.locator("#stock-analogs-list > li").evaluateAll((els) => els.map((e) => e.dataset.productId));
    assert.deepEqual(rowIds, [analogNew1.id, analogNew2.id, analogLinked.id]);

    // 3. Copy AI prompt and verify exact content.
    await dialog.locator("#stock-analogs-copy-prompt").click();
    const copied = await page.evaluate(() => window.__copiedTexts.at(-1));
    assert.match(copied, /взаимозаменяемость/i);
    assert.match(copied, /подумай/i);
    assert.match(copied, /100 процентов/i);
    assert.match(copied, /W712\/95/);
    assert.match(copied, /1\. FILTRON \| OP616\/3/);
    assert.match(copied, /2\. MAHLE \| OC977\/1/);
    assert.doesNotMatch(copied, /F026407143/, "Prompt defaults to unlinked candidates");

    // Take desktop screenshot before linking for visual verification.
    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, "stock-analogs-desktop.png") });
    }

    // 3b. Hover over analog #1 and press F2 -> quick rename dialog opens on top and updates row in place.
    const firstAnalogRow = dialog.locator(`#stock-analogs-list li[data-product-id="${analogNew1.id}"]`);
    await firstAnalogRow.hover();
    await page.keyboard.press("F2");
    const quickEditDialog = page.locator("#nomenclature-quick-edit-dialog");
    await quickEditDialog.waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#nqe-status")?.textContent === "");
    await quickEditDialog.locator("#nqe-name").fill("Фильтр масляный OP616/3 (обновлён) | FILTRON");
    await quickEditDialog.locator("#nqe-submit").click();
    await quickEditDialog.waitFor({ state: "hidden" });
    assert.equal(await firstAnalogRow.locator(".stock-analogs__row-name").textContent(), "Фильтр масляный OP616/3 (обновлён) | FILTRON");
    assert.equal(stockAnalogBatches.length, 1, "Renaming via F2 must update row in place with 0 extra analog stock requests");

    // Verify F2 on hovered source item opens quick rename dialog too.
    await dialog.locator(".stock-analogs__source-main").hover();
    await page.keyboard.press("F2");
    await quickEditDialog.waitFor({ state: "visible" });
    await quickEditDialog.locator("#nqe-cancel").click();
    await quickEditDialog.waitFor({ state: "hidden" });

    // 4. Select both new analogs and link with chain=true.
    await dialog.locator("#stock-analogs-select-all").check();
    assert.equal(await dialog.locator("#stock-analogs-chain").isChecked(), true);
    await dialog.locator("#stock-analogs-link-btn").click();

    await page.waitForFunction(
      (id) => document.querySelector(`#stock-analogs-list li[data-product-id="${id}"]`)?.classList.contains("is-linked"),
      analogNew1.id,
    );
    assert.equal(linkRequests.length, 1);
    assert.equal(linkRequests[0].chain, true);
    assert.deepEqual(new Set(linkRequests[0].productIds), new Set([sourceItem.id, analogNew1.id, analogNew2.id]));

    // Close modal.
    await dialog.locator(".stock-analogs__close").click();
    await dialog.waitFor({ state: "hidden" });

    // 5. Open Product Card and launch «Аналоги на складе» from card toolbar.
    await sourceRow.dblclick();
    const cardAnalogsBtn = page.locator(".product-card-stock-analogs-trigger");
    await cardAnalogsBtn.waitFor({ state: "visible" });
    await cardAnalogsBtn.click();
    await dialog.waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector(".stock-analogs__status-text")?.textContent?.includes("Готово"));

    // Now all 3 should be marked «Уже связан».
    const linkedBadges = await dialog.locator(".stock-analogs__badge--linked").count();
    assert.equal(linkedBadges, 3);
    await dialog.locator(".stock-analogs__close").click();

    // 6. Check mobile layout (390x844) for zero horizontal overflow.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(`#nomenclature-stock-rows tr[data-product-id="${sourceItem.id}"] .product-card-link`).click();
    await cardAnalogsBtn.waitFor({ state: "visible" });
    await cardAnalogsBtn.click();
    await dialog.waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector(".stock-analogs__status-text")?.textContent?.includes("Готово"));
    const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 1, `Mobile modal must not overflow horizontally, got ${overflow}px`);
    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, "stock-analogs-mobile.png") });
    }

    assert.deepEqual(pageErrors, [], `Unexpected JS page errors: ${pageErrors.join("; ")}`);
  } finally {
    stopped = true;
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await workerLoop.catch(() => {});
    if (previous === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
