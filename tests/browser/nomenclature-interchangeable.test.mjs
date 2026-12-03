import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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

// Stateful mock mirroring 1C АС_НоменклатураСервер bidirectional + transitive closure rules.
function createInterchangeableSimulator(catalog) {
  const byId = new Map(catalog.map((item) => [item.id, item]));
  const edges = new Map(catalog.map((item) => [item.id, new Map()])); // id -> Map<otherId, automatic>

  const linkPair = (a, b, automatic) => {
    if (a === b) return;
    edges.get(a).set(b, automatic);
    edges.get(b).set(a, automatic);
  };

  const connectedComponent = (seeds) => {
    const visited = new Set(seeds);
    const queue = [...seeds];
    while (queue.length) {
      const current = queue.shift();
      for (const next of edges.get(current).keys()) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    return [...visited];
  };

  const linkGroup = (ids, chain) => {
    const unique = [...new Set(ids)];
    for (let i = 0; i < unique.length - 1; i += 1) {
      for (let j = i + 1; j < unique.length; j += 1) {
        if (edges.get(unique[i]).get(unique[j]) !== false) {
          linkPair(unique[i], unique[j], false);
        }
      }
    }
    if (chain) {
      const group = connectedComponent(unique);
      for (let i = 0; i < group.length - 1; i += 1) {
        for (let j = i + 1; j < group.length; j += 1) {
          if (!edges.get(group[i]).has(group[j])) {
            linkPair(group[i], group[j], false);
          }
        }
      }
      return group.length;
    }
    return unique.length;
  };

  const removeManual = (a, b) => {
    const current = edges.get(a).get(b);
    if (current === true) return { ok: false, error: "Связь создана автоматически по совпадению артикула и не может быть удалена из карточки." };
    edges.get(a).delete(b);
    edges.get(b).delete(a);
    return { ok: true };
  };

  const replacementsFor = (id) => [...edges.get(id).entries()]
    .map(([otherId, automatic]) => {
      const item = byId.get(otherId);
      return { id: item.id, name: item.name, article: item.article, brand: item.brand, automatic };
    })
    .sort((left, right) => left.name.localeCompare(right.name, "ru"));

  const stockFor = (id) => {
    const original = byId.get(id).ownStock;
    const replacements = replacementsFor(id)
      .map((row) => ({ id: row.id, name: row.name, article: row.article, quantity: byId.get(row.id).ownStock }))
      .filter((row) => row.quantity > 0);
    const total = original + replacements.reduce((sum, row) => sum + row.quantity, 0);
    return { stock: total, stockDetails: { original, replacements } };
  };

  const stockListRow = (item) => {
    const { stock, stockDetails } = stockFor(item.id);
    return {
      id: item.id,
      name: item.name,
      article: item.article,
      quantity: stock,
      incoming: { original: 0, replacement: 0 },
      ...(stockDetails.replacements.length ? { stockDetails } : {}),
    };
  };

  const cardFor = (id) => {
    const item = byId.get(id);
    const { stock, stockDetails } = stockFor(id);
    return productCardFixture(item, {
      brand: item.brand,
      stock,
      stockDetails,
      replacements: replacementsFor(id),
      canEditReplacements: true,
    });
  };

  return { linkPair, linkGroup, removeManual, replacementsFor, stockFor, stockListRow, cardFor };
}

test("browser manages interchangeable goods in product card and links selected rows from nomenclature list", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nomenclature-interchangeable-browser-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "database.sqlite");
  const server = createAggregatorServer({ application: { streamSearch: async () => {} }, publicDir: resolve("src/frontend") });
  let browser;
  let workerRunning = true;
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const token = (await (await fetch(origin + "/api/nomenclature/connection", { method: "POST", ...json({}) })).json()).token;
    const headers = { Authorization: `Bearer ${token}` };

    const catalog = [
      { id: randomUUID(), name: "Фильтр масляный W712/75 | MANN", article: "W712/75", brand: "MANN", ownStock: 2 },
      { id: randomUUID(), name: "Фильтр масляный OC 90 | MAHLE", article: "OC 90", brand: "MAHLE", ownStock: 5 },
      { id: randomUUID(), name: "Фильтр масляный OP 570 | FILTRON", article: "OP 570", brand: "FILTRON", ownStock: 3 },
      { id: randomUUID(), name: "Фильтр масляный C-110 | VIC", article: "C-110", brand: "VIC", ownStock: 4 },
      { id: randomUUID(), name: "Фильтр масляный W712/75 | BOSCH", article: "W712/75", brand: "BOSCH", ownStock: 1 },
    ];
    const sim = createInterchangeableSimulator(catalog);
    // Pre-existing links: OC 90 <-> OP 570 (manual), W712/75 MANN <-> W712/75 BOSCH (auto by matching article).
    sim.linkPair(catalog[1].id, catalog[2].id, false);
    sim.linkPair(catalog[0].id, catalog[4].id, true);

    const navigation = { categories: [], groups: [], oemBrands: [] };
    const priceTypes = [{ id: randomUUID(), name: "Розничная цена" }];

    // Background mock 1C worker (v18)
    const workerLoop = (async () => {
      while (workerRunning) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=18`, { headers }).catch(() => null);
        if (!res || !res.ok) break;
        const { request: job } = await res.json();
        if (!job) continue;
        let payload;
        if (job.options?.replacements) {
          const req = job.options.replacements;
          let result;
          if (req.action === "search") {
            const q = req.query.toLowerCase();
            const items = catalog
              .filter((item) => item.id !== req.excludeId && (item.name.toLowerCase().includes(q) || item.article.toLowerCase().includes(q)))
              .map(({ id, name, article, brand }) => ({ id, name, article, brand }));
            result = { action: "search", items };
          } else if (req.action === "add") {
            const linkedCount = sim.linkGroup([req.productId, req.targetId], req.chain);
            const { stock, stockDetails } = sim.stockFor(req.productId);
            result = { action: "add", productId: req.productId, ok: true, linkedCount, replacements: sim.replacementsFor(req.productId), stock, stockDetails };
          } else if (req.action === "remove") {
            const outcome = sim.removeManual(req.productId, req.targetId);
            if (!outcome.ok) result = { action: "remove", productId: req.productId, ok: false, error: outcome.error };
            else {
              const { stock, stockDetails } = sim.stockFor(req.productId);
              result = { action: "remove", productId: req.productId, ok: true, replacements: sim.replacementsFor(req.productId), stock, stockDetails };
            }
          } else if (req.action === "link") {
            const linkedCount = sim.linkGroup(req.productIds, req.chain);
            result = { action: "link", ok: true, linkedCount };
          }
          payload = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, lastSortValue: null, replacements: result };
        } else if (job.options?.productCard) {
          const req = job.options.productCard;
          const card = sim.cardFor(req.id);
          const data = req.view === "preview" ? { ...card, detailsPending: false } : card;
          payload = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, lastSortValue: null, productCard: { id: req.id, view: req.view, data } };
        } else {
          const rows = catalog.map((item) => sim.stockListRow(item));
          payload = {
            requestId: job.id, leaseId: job.leaseId, status: "completed", products: rows, hasMore: false, lastSortValue: null,
            totalCount: rows.length, priceTypes, ...(job.options?.navigation ? { navigation } : {}),
          };
        }
        await fetch(origin + "/api/integration/1c/nomenclature/stock-results", { method: "POST", ...json(payload, headers) });
      }
    })();

    // Ensure worker heartbeat is registered before opening page.
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=18`, { headers });

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    let stockRequests = 0;
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (req) => { if (new URL(req.url()).pathname === "/api/nomenclature/stock") stockRequests += 1; });
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.href === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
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
    await page.locator("#nomenclature-function-tab").click();
    await page.waitForFunction(() => document.querySelectorAll("#nomenclature-stock-rows tr").length === 5);
    assert.equal(stockRequests, 1);

    // --- Part 1: Open card of W712/75 MANN, inspect Auto badge, add OC 90 (which chains OP 570!), verify reversibility & removal ---
    await page.locator("#nomenclature-stock-rows tr").first().locator(".product-card-link").click();
    const card = page.locator(".product-card");
    await card.getByRole("heading", { name: "Взаимозаменяемые товары" }).waitFor();
    // Automatic link (BOSCH) has "Авто" badge and no delete button.
    await card.locator(".product-card-badge-auto", { hasText: "Авто" }).waitFor();
    assert.equal(await card.locator(".product-card-replacement-remove").count(), 0);

    // Open inline picker and search for "OC 90".
    await card.getByRole("button", { name: "Добавить товар" }).click();
    const pickerInput = card.getByRole("searchbox", { name: "Поиск взаимозаменяемого товара" });
    await pickerInput.fill("OC 90");
    await card.locator(".product-card-picker-item", { hasText: "MAHLE" }).waitFor();
    if (process.env.INTERCHANGEABLE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.INTERCHANGEABLE_SCREENSHOT_DIR, "card-picker-desktop.png"), fullPage: false });
    }

    // Add OC 90 with chain=true -> should also bring OP 570 and update total stock (2 + 1 + 5 + 3 = 11 шт).
    await card.locator(".product-card-picker-item", { hasText: "MAHLE" }).getByRole("button", { name: "Добавить" }).click();
    await card.locator(".product-card-replacements-notice").waitFor();
    await card.locator(".product-card-replacements-list").getByText("Фильтр масляный OP 570 | FILTRON").waitFor();
    assert.equal(await card.locator(".product-card-stock-total").textContent(), "11 шт");
    // No list reload while the card is still open!
    assert.equal(stockRequests, 1);

    // Navigate directly to OP 570 card to verify full bidirectional reversibility (MANN, BOSCH, MAHLE all present!).
    await card.locator(".product-card-replacements-list").getByRole("button", { name: "Фильтр масляный OP 570 | FILTRON", exact: true }).click();
    await card.locator("#product-card-title", { hasText: "Фильтр масляный OP 570 | FILTRON" }).waitFor();
    await card.locator(".product-card-replacements-list").getByText("Фильтр масляный W712/75 | MANN").waitFor();
    await card.locator(".product-card-replacements-list").getByText("Фильтр масляный W712/75 | BOSCH").waitFor();
    await card.locator(".product-card-replacements-list").getByText("Фильтр масляный OC 90 | MAHLE").waitFor();

    // Remove manual link to W712/75 MANN via inline confirmation -> removes in both directions!
    await card.getByRole("button", { name: "Удалить связь с Фильтр масляный W712/75 | MANN" }).click();
    await card.locator(".product-card-danger", { hasText: "Удалить" }).click();
    await card.locator(".product-card-replacements-notice", { hasText: "удалена в обе стороны" }).waitFor();
    assert.equal(await card.locator(".product-card-replacements-list").getByText("Фильтр масляный W712/75 | MANN").count(), 0);
    assert.equal(sim.replacementsFor(catalog[0].id).some((item) => item.id === catalog[2].id), false);

    // Close card -> triggers ONE refresh of the nomenclature list.
    await card.getByRole("button", { name: "Закрыть" }).click();
    await page.waitForFunction(() => !document.querySelector(".product-card")?.open);
    await page.waitForTimeout(150);
    assert.equal(stockRequests, 2);

    // --- Part 2: Select multiple items in list and click "Сделать взаимозаменяемыми" ---
    const rows = page.locator("#nomenclature-stock-rows tr");
    // Select row 0 (MANN) and row 3 (C-110 VIC) with Ctrl+click.
    await rows.nth(0).locator("td:nth-child(2)").click();
    await rows.nth(3).locator("td:nth-child(2)").click({ modifiers: ["Control"] });
    const makeBtn = page.locator("#nomenclature-make-interchangeable");
    await makeBtn.waitFor({ state: "visible" });
    assert.equal(await makeBtn.isDisabled(), false);
    assert.equal(await makeBtn.textContent(), "Сделать взаимозаменяемыми (2)");
    if (process.env.INTERCHANGEABLE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.INTERCHANGEABLE_SCREENSHOT_DIR, "list-selection-desktop.png"), fullPage: false });
    }

    // Open confirmation dialog and submit.
    await makeBtn.click();
    const linkDialog = page.locator("#nomenclature-interchangeable-dialog");
    await linkDialog.waitFor({ state: "visible" });
    assert.equal(await page.locator("#nomenclature-interchangeable-chain").isChecked(), true);
    assert.equal(await linkDialog.locator(".nomenclature-interchangeable__item").count(), 2);
    if (process.env.INTERCHANGEABLE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.INTERCHANGEABLE_SCREENSHOT_DIR, "link-dialog-desktop.png"), fullPage: false });
    }
    await page.locator("#nomenclature-interchangeable-submit").click();
    await linkDialog.waitFor({ state: "hidden" });

    // Verify VIC C-110 is now mutually linked with MANN, MAHLE, OP 570, BOSCH (full clique!).
    assert.equal(sim.replacementsFor(catalog[3].id).length, 4);
    assert.equal(sim.replacementsFor(catalog[0].id).some((item) => item.id === catalog[3].id), true);
    assert.equal(await page.locator("#nomenclature-selection-actions").isVisible(), false);

    // Verify mobile viewport (390x844) has no horizontal overflow in card picker & dialog.
    await page.setViewportSize({ width: 390, height: 844 });
    await rows.nth(3).locator(".product-card-link").click();
    await card.getByRole("button", { name: "Добавить товар" }).click();
    await card.getByRole("searchbox", { name: "Поиск взаимозаменяемого товара" }).fill("OC");
    await card.locator(".product-card-picker-added", { hasText: "В списке" }).waitFor();
    const overflow = await card.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    assert.equal(overflow, false, "mobile product card should not overflow horizontally");
    if (process.env.INTERCHANGEABLE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.INTERCHANGEABLE_SCREENSHOT_DIR, "card-picker-mobile.png"), fullPage: false });
    }
    await card.getByRole("button", { name: "Закрыть" }).click();

    assert.deepEqual(errors, []);
  } finally {
    workerRunning = false;
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
