import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, readFile, mkdir } from "node:fs/promises";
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

test("oil approvals search mode, live chips, row badges, card view and editor work across desktop, tablet and mobile", async () => {
  const directory = await mkdtemp(join(tmpdir(), "oil-approvals-browser-"));
  const screenshotDir = process.env.OIL_SCREENSHOT_DIR || "";
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "database.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
  });
  let browser;
  let workerRunning = true;
  const workerAbort = new AbortController();
  let workerLoop = Promise.resolve();
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const req = (path, init) => fetch(origin + path, init);
    const token = (await (await req("/api/nomenclature/connection", { method: "POST", ...json({}) })).json()).token;
    const headers = { Authorization: `Bearer ${token}` };

    const oilCategoryId = randomUUID();
    const filterCategoryId = randomUUID();
    const mobilBrandId = randomUUID();
    const oil1Id = randomUUID();
    const oil2Id = randomUUID();
    const priceTypes = [{ id: randomUUID(), name: "Розничная цена" }];
    const navigation = {
      categories: [
        { id: oilCategoryId, name: "Масло", parentId: null, isFolder: false },
        { id: filterCategoryId, name: "Масляные фильтры", parentId: null, isFolder: false },
      ],
      groups: [],
      oemBrands: [{ id: randomUUID(), name: "VW" }],
    };

    const oilSpecs1 = {
      sae: "5W-30",
      api: "SP, SN Plus",
      acea: "C3",
      ilsac: "",
      jaso: "",
      oemApprovals: "VW 504.00/507.00, MB 229.51, BMW Longlife-04",
      oemRecommendations: "GM dexos2",
    };
    const oilSpecs2 = {
      sae: "5W-30",
      api: "SQ, CF",
      acea: "A5/B5",
      ilsac: "GF-7A",
      jaso: "",
      oemApprovals: "Ford WSS-M2C913-D",
      oemRecommendations: "Renault RN0700",
    };

    let currentOil1Specs = { ...oilSpecs1 };
    const seenStockJobs = [];
    const complete = (job, extra) => req("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, ...extra }, headers),
      signal: workerAbort.signal,
    });

    // Background mock 1C worker (v35)
    workerLoop = (async () => {
      while (workerRunning) {
        const res = await req("/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=35", {
          headers,
          signal: workerAbort.signal,
        }).catch(() => null);
        if (!res || !res.ok || !workerRunning) break;
        const { request: job } = await res.json();
        if (!job) continue;
        if (job.options?.productCard) {
          const { id, view } = job.options.productCard;
          if (view === "details" || view === "progressive") {
            await complete(job, {
              productCard: {
                id,
                view,
                data: view === "progressive"
                  ? { recommendation: 0 }
                  : { image: null, incoming: { original: 0, replacement: 0 }, monthlySales: [], average: 0, recommendation: 0 },
              },
            });
          } else {
            const base = productCardFixture({
              name: "Масло моторное ESP 5W-30 4л | MOBIL",
              article: "154285",
            });
            await complete(job, {
              productCard: {
                id,
                view,
                data: {
                  ...base,
                  brand: "MOBIL",
                  brandId: mobilBrandId,
                  category: "Масло",
                  categoryId: oilCategoryId,
                  isOilCategory: true,
                  oilSpecs: currentOil1Specs,
                  canEditProduct: true,
                  detailsPending: false,
                },
              },
            });
          }
          continue;
        }
        if (job.options?.productEdit) {
          const pe = job.options.productEdit;
          if (pe.action === "categories") {
            await complete(job, {
              productEdit: {
                action: "categories",
                items: [
                  { id: oilCategoryId, name: "Масло" },
                  { id: filterCategoryId, name: "Масляные фильтры" },
                ],
              },
            });
          } else if (pe.action === "categoryRules") {
            await complete(job, { productEdit: { action: "categoryRules", rules: [] } });
          } else if (pe.action === "bulkOilSpecsPreview") {
            const dupId = randomUUID();
            await complete(job, {
              productEdit: {
                action: "bulkOilSpecsPreview",
                ok: true,
                matches: [
                  {
                    id: oil1Id,
                    name: "Масло моторное ESP 5W-30 4л | MOBIL",
                    article: "154285",
                    searchKey: "154285",
                    brand: "MOBIL",
                    category: "Масло",
                    isOilCategory: true,
                    oilSpecs: currentOil1Specs,
                  },
                  {
                    id: dupId,
                    name: "5W-30 SynPower FE (старая карточка)",
                    article: "872551",
                    searchKey: "872551",
                    brand: "",
                    category: "Запчасти ЛАДА",
                    isOilCategory: false,
                    oilSpecs: { sae: "", api: "", acea: "", ilsac: "", jaso: "", oemApprovals: "", oemRecommendations: "" },
                  },
                  {
                    id: oil2Id,
                    name: "Масло моторное SynPower FE 5W-30 4л | VALVOLINE",
                    article: "872551",
                    searchKey: "872551",
                    brand: "VALVOLINE",
                    category: "Масло",
                    isOilCategory: true,
                    oilSpecs: oilSpecs2,
                  },
                ].filter((m) => pe.articles.includes(m.article)),
              },
            });
          } else if (pe.action === "bulkOilSpecsApply") {
            let updatedCount = 0;
            for (const entry of pe.items) {
              if (entry.productId === oil1Id) {
                currentOil1Specs = { ...entry.oilSpecs };
                updatedCount += 1;
              } else if (entry.productId === oil2Id) {
                updatedCount += 1;
              }
            }
            await complete(job, {
              productEdit: {
                action: "bulkOilSpecsApply",
                ok: true,
                updatedCount,
                unchangedCount: pe.items.length - updatedCount,
                failedCount: 0,
                errors: [],
              },
            });
          } else if (pe.action === "update") {
            if (pe.oilSpecs) currentOil1Specs = { ...pe.oilSpecs };
            await complete(job, {
              productEdit: {
                action: "update",
                productId: pe.productId,
                ok: true,
                name: pe.name,
                article: pe.article,
                brand: "MOBIL",
                brandId: pe.brandId,
                category: pe.categoryId === filterCategoryId ? "Масляные фильтры" : "Масло",
                categoryId: pe.categoryId,
                isOilCategory: pe.categoryId !== filterCategoryId,
                oilSpecs: currentOil1Specs,
                renamedReplacementsCount: 0,
                replacements: [],
                stock: 12,
                stockDetails: { original: 12, replacements: [] },
              },
            });
          }
          continue;
        }
        seenStockJobs.push({ query: job.query, options: job.options });
        const allProducts = [
          {
            id: oil1Id,
            name: "Масло моторное ESP 5W-30 4л | MOBIL",
            article: "154285",
            quantity: 12,
            incoming: { original: 0, replacement: 0 },
            ...(job.options?.searchMode === "oil" ? { oilSpecs: currentOil1Specs } : {}),
          },
          {
            id: oil2Id,
            name: "Масло моторное SynPower FE 5W-30 4л | VALVOLINE",
            article: "872551",
            quantity: 7,
            incoming: { original: 0, replacement: 0 },
            ...(job.options?.searchMode === "oil" ? { oilSpecs: oilSpecs2 } : {}),
          },
        ];
        const filtered = job.options?.searchMode === "oil" && job.query.includes("229.51")
          ? [allProducts[0]]
          : allProducts;
        await complete(job, {
          products: filtered,
          hasMore: false,
          lastSortValue: null,
          totalCount: filtered.length,
          priceTypes,
          ...(job.options?.navigation ? { navigation } : {}),
        });
      }
    })();

    // Ensure worker heartbeat is registered before opening page
    await new Promise((r) => setTimeout(r, 150));

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.href === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || url.pathname.startsWith("/api/nomenclature/")) return route.continue();
      const responses = {
        "/api/auth/session": { enabled: false, user: null },
        "/api/repairs": { repairs: [] },
        "/api/suppliers/sessions": { sessions: [] },
        "/api/applicability/api-key": { configured: false },
        "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
        "/api/garage/vehicles": { vehicles: [] },
      };
      return route.fulfill({ json: responses[url.pathname] ?? { articles: [], brandCounts: [], hasMore: false } });
    });

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.locator("#nomenclature-function-tab").click();
    await page.waitForFunction(() => document.querySelectorAll("#nomenclature-stock-rows tr").length === 2);

    // Switch to Oil Approvals search mode
    await page.locator("#nomenclature-search-settings").click();
    await page.locator('[data-nomenclature-mode="oil"]').click();
    await page.waitForFunction(() => document.querySelector("#nomenclature-oil-bar")?.hidden === false);
    assert.equal(await page.locator("#nomenclature-oil-approved").isVisible(), true);
    assert.equal(await page.locator("#nomenclature-oil-bar .oil-preset-chip").count(), 5);

    // Type mixed space/comma query and verify live chips + highlighted row badges
    await page.locator("#nomenclature-stock-query").fill("5W-30 C3, MB 229.51");
    await page.waitForFunction(() => document.querySelectorAll("#nomenclature-oil-bar .oil-query-chip").length === 3);
    const chipTexts = await page.locator("#nomenclature-oil-bar .oil-query-chip span:first-child").allTextContents();
    assert.deepEqual(chipTexts, ["5W-30", "ACEA C3", "MB 229.51"]);

    await page.waitForFunction(() => document.querySelectorAll("#nomenclature-stock-rows tr").length === 1);
    assert.ok(await page.locator("#nomenclature-stock-rows .oil-badge--sae.is-matched").isVisible());
    assert.ok(await page.locator("#nomenclature-stock-rows .oil-badge--approved.is-matched").isVisible());

    // Toggle "Только Approved"
    await page.locator("#nomenclature-oil-approved").click();
    await page.waitForFunction(() => document.querySelector("#nomenclature-oil-approved")?.getAttribute("aria-pressed") === "true");
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(seenStockJobs.at(-1).options.oilApprovedOnly, true);

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "oil-search-desktop.png"), fullPage: false });
    }

    // Hover over row API badge ("API SP, SN Plus") and verify API/ILSAC scale popover
    await page.locator('#nomenclature-stock-rows .oil-badge--has-scale[data-oil-scale*="sp"]').first().hover();
    await page.locator(".oil-scale-popover").waitFor({ state: "visible" });
    assert.equal(await page.locator('.oil-scale-popover [data-scale-code="sp"].is-current').count(), 1);
    assert.equal(await page.locator('.oil-scale-popover [data-scale-code="snplus"].is-current').count(), 1);
    const popoverBounds = await page.locator(".oil-scale-popover").evaluate((node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    });
    assert.ok(popoverBounds.left >= 0 && popoverBounds.right <= 1440, `Popover fits horizontally: ${JSON.stringify(popoverBounds)}`);
    assert.ok(popoverBounds.top >= 0 && popoverBounds.bottom <= 900, `Popover fits vertically: ${JSON.stringify(popoverBounds)}`);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "oil-api-tooltip-desktop.png"), fullPage: false });
    }

    // Hover over query API / ILSAC chips as well ("gf-5 sn")
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector(".oil-scale-popover")?.hidden === true);
    await page.locator("#nomenclature-stock-query").fill("gf-5 sn");
    await page.waitForFunction(() => document.querySelectorAll("#nomenclature-oil-bar .oil-query-chip").length === 2);
    await page.locator('#nomenclature-oil-bar .oil-query-chip[data-oil-scale="sn"]').hover();
    await page.locator(".oil-scale-popover").waitFor({ state: "visible" });
    assert.equal(await page.locator('.oil-scale-popover [data-scale-code="sn"].is-current').count(), 1);
    await page.locator('#nomenclature-oil-bar .oil-query-chip[data-oil-scale="gf5"]').hover();
    await page.waitForFunction(() => document.querySelectorAll('.oil-scale-popover [data-scale-codes*="gf5"].is-current').length === 1);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "oil-ilsac-tooltip-desktop.png"), fullPage: false });
    }
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector(".oil-scale-popover")?.hidden === true);

    // Test "sp<" range chip ("API SP и выше"), multi-stage scale popover (SP + SQ), and row badge highlighting for SQ oil
    await page.locator("#nomenclature-stock-query").fill("5W-30 sp<");
    await page.waitForFunction(() => document.querySelectorAll("#nomenclature-oil-bar .oil-query-chip").length === 2);
    const rangeChipTexts = await page.locator("#nomenclature-oil-bar .oil-query-chip span:first-child").allTextContents();
    assert.deepEqual(rangeChipTexts, ["5W-30", "API SP и выше"]);
    const spRangeChip = page.locator("#nomenclature-oil-bar .oil-query-chip--range");
    assert.equal(await spRangeChip.count(), 1);
    assert.equal(await spRangeChip.getAttribute("data-oil-scale"), "sp,sq");
    await spRangeChip.hover();
    await page.locator(".oil-scale-popover").waitFor({ state: "visible" });
    assert.equal(await page.locator('.oil-scale-popover [data-scale-code="sp"].is-current').count(), 1);
    assert.equal(await page.locator('.oil-scale-popover [data-scale-code="sq"].is-current').count(), 1);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "oil-range-tooltip-desktop.png"), fullPage: false });
    }
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector(".oil-scale-popover")?.hidden === true);
    await page.waitForFunction(() => document.querySelectorAll("#nomenclature-stock-rows tr").length === 2);
    // Oil 1 ("API SP, SN Plus") and Oil 2 ("API SQ, CF") must keep the matched badge frame/bg
    // while highlighting only "API" + matching grades and leaving non-matching grades dark/neutral
    const row1ApiBadge = page.locator("#nomenclature-stock-rows tr:nth-child(1) .oil-badge--std.is-matched.oil-badge--partial");
    assert.ok(await row1ApiBadge.isVisible());
    assert.deepEqual(await row1ApiBadge.locator(".oil-badge__match").allTextContents(), ["API", "SP"]);
    assert.deepEqual(await row1ApiBadge.locator(".oil-badge__unmatched").allTextContents(), ["SN Plus"]);

    const row2ApiBadge = page.locator("#nomenclature-stock-rows tr:nth-child(2) .oil-badge--std.is-matched.oil-badge--partial");
    assert.ok(await row2ApiBadge.isVisible());
    assert.deepEqual(await row2ApiBadge.locator(".oil-badge__match").allTextContents(), ["API", "SQ"]);
    assert.deepEqual(await row2ApiBadge.locator(".oil-badge__unmatched").allTextContents(), ["CF"]);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "oil-partial-badge-desktop.png"), fullPage: false });
    }

    // Restore query for product card test
    await page.locator("#nomenclature-stock-query").fill("5W-30 C3, MB 229.51");
    await page.waitForFunction(() => document.querySelectorAll("#nomenclature-stock-rows tr").length === 1);

    // Check zero horizontal overflow on desktop
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(desktopOverflow, false, "No horizontal overflow on desktop 1440px");

    // Open product card and verify Oil Specs section
    await page.locator("#nomenclature-stock-rows .product-card-link").first().click();
    await page.locator(".oil-card-section").waitFor({ state: "visible" });
    assert.equal(await page.locator(".oil-card-sae .oil-badge--sae").textContent(), "5W-30");
    assert.ok((await page.locator(".oil-card-oem-pills .oil-badge--approved").count()) === 3);

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "oil-card-desktop.png"), fullPage: false });
    }

    // Click "Изменить допуски" -> opens Edit view with oil editor visible and SAE focused
    await page.locator(".oil-card-section__edit").click();
    await page.locator(".oil-specs-editor").waitFor({ state: "visible" });
    assert.equal(await page.evaluate(() => document.activeElement?.id), "product-card-edit-oil-sae");
    assert.equal(await page.locator("#product-card-edit-oil-oem-approved").inputValue(), oilSpecs1.oemApprovals);
    assert.equal(await page.locator("#product-card-edit-oil-oem-meets").inputValue(), oilSpecs1.oemRecommendations);

    // Edit SAE via preset chip and add Porsche C30 to Approved
    await page.locator('.oil-specs-editor .oil-preset-chip[data-sae="0W-30"]').click();
    await page.locator("#product-card-edit-oil-oem-approved").fill("VW 504.00/507.00, MB 229.51, Porsche C30");

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "oil-edit-desktop.png"), fullPage: false });
    }

    await page.locator('.product-card-edit-actions button[type="submit"]').click();
    await page.locator(".oil-card-section").waitFor({ state: "visible" });
    assert.equal(await page.locator(".oil-card-sae .oil-badge--sae").textContent(), "0W-30");
    assert.equal(currentOil1Specs.sae, "0W-30");
    assert.match(currentOil1Specs.oemApprovals, /Porsche C30/);

    await page.locator("dialog.product-card[open] .product-card-close-trigger").click();

    // Test Bulk Oil Specs Import modal ("Импорт допусков")
    await page.locator("#nomenclature-oil-import-open").click();
    await page.locator("#nomenclature-oil-import-dialog[open]").waitFor({ state: "visible" });
    await page.locator("#nomenclature-oil-import-text").fill(JSON.stringify([
      {
        articles: ["154285", "872551"],
        label: "5W-30 batch",
        sae: "5W-30",
        api: "SP, SQ",
        acea: "C3",
        ilsac: "GF-6A",
        jaso: "",
        oemApprovals: "VW 504.00/507.00, MB 229.52",
        oemRecommendations: "GM dexos2",
      },
      {
        article: "9999999",
        label: "Отсутствующий артикул",
        sae: "10W-40",
        api: "SG, CD",
      },
    ], null, 2));
    await page.locator("#nomenclature-oil-import-preview").click();
    await page.locator("#nomenclature-oil-import-preview-step").waitFor({ state: "visible" });
    assert.equal(await page.locator("#nomenclature-oil-import-list .oil-import-row").count(), 3);
    assert.equal(await page.locator("#nomenclature-oil-import-list .oil-import-row.is-missing").count(), 1);
    assert.equal(await page.locator("#nomenclature-oil-import-list .oil-import-row.is-ambiguous").count(), 1);
    // Verify checkboxes and ambiguous radio buttons are clickable (not stuck disabled!)
    const firstRowCheckbox = page.locator('#nomenclature-oil-import-list .oil-import-row:first-child input[type="checkbox"]');
    assert.equal(await firstRowCheckbox.isDisabled(), false, "Matched row checkbox must be enabled");
    const radios = page.locator('#nomenclature-oil-import-list .oil-import-picker input[type="radio"]');
    assert.equal(await radios.count(), 2);
    assert.equal(await radios.first().isDisabled(), false, "Ambiguous radio button must be clickable");
    // Oil-category card should be sorted first in the picker
    const firstOptionText = await page.locator("#nomenclature-oil-import-list .oil-import-picker__option").first().textContent();
    assert.match(firstOptionText, /VALVOLINE/);
    await radios.first().check();
    assert.match(await page.locator("#nomenclature-oil-import-apply").textContent(), /Записать в 1С \(2\)/);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "oil-import-preview-desktop.png"), fullPage: false });
    }
    await page.locator("#nomenclature-oil-import-apply").click();
    await page.waitForFunction(() => /Обновлено карточек: 2/.test(document.querySelector("#nomenclature-oil-import-status")?.textContent ?? ""));
    assert.equal(currentOil1Specs.api, "SP, SQ");
    await page.locator("#nomenclature-oil-import-close").click();

    // Verify tablet (1024x640) & phone (390x844) have 0 horizontal overflow
    for (const [label, size] of [["tablet", { width: 1024, height: 640 }], ["mobile", { width: 390, height: 844 }]]) {
      await page.setViewportSize(size);
      await new Promise((r) => setTimeout(r, 100));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      assert.equal(overflow, false, `No horizontal overflow on ${label} (${size.width}x${size.height})`);
      if (screenshotDir) {
        await page.screenshot({ path: join(screenshotDir, `oil-search-${label}.png`), fullPage: false });
      }
    }

    assert.deepEqual(pageErrors, [], "Zero uncaught page errors");
  } finally {
    workerRunning = false;
    workerAbort.abort();
    await browser?.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    await workerLoop.catch(() => {});
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
