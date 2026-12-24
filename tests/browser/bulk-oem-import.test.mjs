import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("browser bulk OEM import from TXT via More menu, brand resolution, prompt copy, and mobile layout", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-browser-bulk-oem-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const p1 = randomUUID();
  const p2 = randomUUID();
  const p3 = randomUUID();
  const p4 = randomUUID();
  const bFord = randomUUID();
  const bVolvo = randomUUID();
  const bRenault = randomUUID();
  const bLada = randomUUID();
  const catFilters = randomUUID();

  const carBrands = [
    { id: bFord, name: "Ford", synonyms: "Форд" },
    { id: bVolvo, name: "Volvo", synonyms: "Вольво" },
    { id: bRenault, name: "Renault", synonyms: "Рено" },
    { id: bLada, name: "Lada", synonyms: "ВАЗ, АвтоВАЗ" },
  ];

  const products = [
    { id: p1, name: "Фильтр салона | Stellox", article: "71-10231-SX", quantity: 4, incoming: { original: 0, replacement: 0 } },
    { id: p2, name: "Фильтр салона | Filtron", article: "K 1377", quantity: 2, incoming: { original: 0, replacement: 0 } },
    { id: p3, name: "Фильтр салона Приора | LADA", article: "21700812202082", quantity: 6, incoming: { original: 0, replacement: 0 } },
    { id: p4, name: "Фильтр салона без TXT | Zekkert", article: "MC4694", quantity: 1, incoming: { original: 0, replacement: 0 } },
  ];

  const sampleTxtPath = join(dir, "OEM_sample.txt");
  await writeFile(sampleTxtPath, [
    "Артикул: 71-10231-SX",
    "AV6N19G244AAHF | Ford",
    "31404958 | Volvo",
    "13271190 | GMC",
    "",
    "Артикул: K 1377",
    "1745 604 | Ford",
    "74 24 999 239 | RENAULT TRUCKS (OKELIA)",
    "9999-UNKNOWN | Марка не найдена",
    "",
    "Артикул: 2170-8122020-82",
    "2170-8122020-82 | Lada",
  ].join("\n"), "utf8");

  let previewCalls = 0;
  let applyCalls = 0;
  let lastApplyPayload = null;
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

        const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
        if (job.options?.productEdit) {
          const req = job.options.productEdit;
          if (req.action === "bulkOemPreview") {
            previewCalls += 1;
            body.productEdit = {
              action: "bulkOemPreview",
              ok: true,
              products: products.map((p) => ({
                id: p.id,
                name: p.name,
                article: p.article,
                isGroup: false,
                deletionMark: false,
                invalid: false,
                existingOemCount: p.id === p1 ? 1 : 0,
              })),
              carBrands,
              brandResolutions: [
                { rawName: "Ford", key: "FORD", status: "found", brandId: bFord, brandName: "Ford", candidates: [] },
                { rawName: "Volvo", key: "VOLVO", status: "found", brandId: bVolvo, brandName: "Volvo", candidates: [] },
                { rawName: "Lada", key: "LADA", status: "found", brandId: bLada, brandName: "Lada", candidates: [] },
                { rawName: "GMC", key: "GMC", status: "not_found", brandId: "", brandName: "", candidates: [] },
                { rawName: "RENAULT TRUCKS (OKELIA)", key: "RENAULT TRUCKS OKELIA", status: "not_found", brandId: "", brandName: "", candidates: [] },
                { rawName: "Марка не найдена", key: "МАРКА НЕ НАЙДЕНА", status: "not_found", brandId: "", brandName: "", candidates: [] },
              ],
            };
          } else if (req.action === "bulkOemApply") {
            applyCalls += 1;
            lastApplyPayload = req;
            body.productEdit = {
              action: "bulkOemApply",
              ok: true,
              updatedProductsCount: 3,
              unchangedProductsCount: 0,
              failedCount: 0,
              addedOemCount: 6,
              alreadyExistsCount: 0,
              skippedByBrandCount: 1,
              createdBrandsCount: 1,
              createdBrands: ["GMC"],
              details: [
                { productId: p1, article: "71-10231-SX", name: products[0].name, added: 3, alreadyExists: 0, skipped: 0, error: "" },
                { productId: p2, article: "K 1377", name: products[1].name, added: 2, alreadyExists: 0, skipped: 1, error: "" },
                { productId: p3, article: "21700812202082", name: products[2].name, added: 1, alreadyExists: 0, skipped: 0, error: "" },
              ],
            };
          }
        } else {
          body.products = products;
          body.totalCount = products.length;
          body.priceTypes = [];
          if (job.options?.navigation) {
            body.navigation = { categories: [], groups: [], oemBrands: [] };
          }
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

    // Stub clipboard API to verify copied prompt text reliably in headless Chromium.
    await page.addInitScript(() => {
      window.__copiedTexts = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text) => { window.__copiedTexts.push(text); },
        },
      });
    });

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
        "/api/garage/vehicles": { vehicles: [] },
        "/api/notifications/orders": { items: [], unreadCount: 0 },
      };
      return route.fulfill({ json: responses[url.pathname] ?? {} });
    });

    await page.goto(origin);
    await page.waitForSelector(".dw-nav-item[data-dw-nav='nomenclature'], #nomenclature-function-tab", { state: "attached", timeout: 15_000 });
    const dwNomBtn = page.locator(".dw-nav-item[data-dw-nav='nomenclature']");
    if (await dwNomBtn.isVisible()) {
      await dwNomBtn.click();
    } else {
      await page.evaluate(() => document.getElementById("nomenclature-function-tab")?.click());
    }
    await page.waitForSelector('tr[data-product-id]', { timeout: 15_000 });

    // 1. Copy AI prompt directly from "Ещё" menu even with 0 rows selected!
    await page.locator("#nomenclature-stock-more").click();
    const promptMenuItem = page.locator(".dg-more-menu__list button", { hasText: "Скопировать промпт OEM для ИИ" });
    await promptMenuItem.waitFor({ state: "visible" });
    await promptMenuItem.click();
    const copiedList = await page.evaluate(() => window.__copiedTexts);
    assert.equal(copiedList.length, 1);
    assert.match(copiedList[0], /ТОЛЬКО оригинальные \(OE \/ OEM\)/i);
    assert.match(copiedList[0], /Zekkert/i);

    // 2. Select all 4 rows (click first, Shift+click fourth).
    const rows = page.locator("tr[data-product-id]");
    assert.equal(await rows.count(), 4);
    await rows.nth(0).click();
    await rows.nth(3).click({ modifiers: ["Shift"] });

    // 3. Open "Ещё" menu and click "Загрузить OEM из TXT (4)".
    await page.locator("#nomenclature-stock-more").click();
    const oemMenuItem = page.locator(".dg-more-menu__list button", { hasText: "Загрузить OEM из TXT (4)" });
    await oemMenuItem.waitFor({ state: "visible" });
    await oemMenuItem.click();

    await page.locator("#nomenclature-oem-import-dialog[open]").waitFor({ state: "visible" });

    // 4. Upload TXT file -> auto preview in 1C (1 request).
    await page.locator("#nomenclature-oem-import-file").setInputFiles(sampleTxtPath);
    await page.locator("#nomenclature-oem-import-step-resolve").waitFor({ state: "visible", timeout: 15_000 });
    assert.equal(previewCalls, 1);

    // Verify 3 unresolved brands appear in resolution table.
    const brandTableRows = page.locator("#nomenclature-oem-import-brands-tbody tr");
    assert.equal(await brandTableRows.count(), 3);

    // Verify no table headers are clipped on desktop.
    const headerClip = await page.evaluate(() => {
      const ths = [...document.querySelectorAll("#nomenclature-oem-import-brands-table thead th")].filter((el) => el.offsetParent !== null);
      return ths.filter((th) => th.scrollWidth > th.clientWidth + 1).map((th) => th.textContent?.trim());
    });
    assert.deepEqual(headerClip, []);

    // 5a. GMC -> check "Создать" (keeps uppercase GMC since normalizeName is unchecked).
    const gmcRow = page.locator('#nomenclature-oem-import-brands-tbody tr[data-brand-key="GMC"]');
    await gmcRow.locator('input[aria-label^="Создать марку"]').check();
    await assert.doesNotReject(async () => {
      await gmcRow.locator(".oem-brand-create-preview.is-new", { hasText: "Создастся: GMC" }).waitFor({ state: "visible" });
    });

    // 5b. RENAULT TRUCKS (OKELIA) -> pick existing "Renault" via searchable combobox (0 network calls).
    const renaultRow = page.locator('#nomenclature-oem-import-brands-tbody tr[data-brand-key="RENAULT TRUCKS OKELIA"]');
    const searchInput = renaultRow.locator(".oem-brand-search-input");
    await searchInput.click();
    await searchInput.fill("Рено");
    const renaultOpt = page.locator(".oem-brand-dropdown button", { hasText: "Renault" });
    await renaultOpt.waitFor({ state: "visible" });
    await renaultOpt.dispatchEvent("mousedown");
    assert.equal(await renaultRow.locator(".oem-brand-search-input").inputValue(), "Renault");

    // 5c. "Марка не найдена" -> test batch "Изменить" bar on that row to mark "Пропустить".
    await page.locator("#nomenclature-oem-import-batch-toggle").click();
    await page.locator("#nomenclature-oem-import-batch-host").waitFor({ state: "visible" });
    // Uncheck all first, then check only "Марка не найдена".
    await page.locator("#nomenclature-oem-import-brands-select-all").uncheck();
    const unknownRow = page.locator('#nomenclature-oem-import-brands-tbody tr[data-brand-key="МАРКА НЕ НАЙДЕНА"]');
    await unknownRow.locator(".oem-brand-cell--check input").check();
    await page.locator('#nomenclature-oem-import-batch-host .dg-batch-bar__action-select .dg-select-btn').click();
    await page.locator('#nomenclature-oem-import-batch-host .dg-select-menu button', { hasText: "Пропустить" }).click();
    await page.locator('#nomenclature-oem-import-batch-host [data-dg-batch-execute="true"]').click();
    await page.locator('#nomenclature-oem-import-batch-host [data-dg-batch-cancel="true"]').click();
    assert.equal(await unknownRow.locator('input[aria-label^="Пропустить марку"]').isChecked(), true);

    const shotDir = process.env.OEM_SCREENSHOT_DIR;
    if (shotDir) {
      await page.screenshot({ path: join(shotDir, "oem-desktop-1440.png"), fullPage: false });
    }

    // Verify tablet 960x600 has 0 dialog overflow.
    await page.setViewportSize({ width: 960, height: 600 });
    const tabletOverflow = await page.evaluate(() => {
      const inner = document.querySelector(".nomenclature-oem-import-dialog__inner");
      return inner ? inner.scrollWidth - inner.clientWidth : 0;
    });
    assert.ok(tabletOverflow <= 1, `Tablet dialog overflow: ${tabletOverflow}`);
    if (shotDir) {
      await page.screenshot({ path: join(shotDir, "oem-tablet-960.png"), fullPage: false });
    }

    // Verify phone 390x844 has 0 horizontal overflow on resolve step!
    await page.setViewportSize({ width: 390, height: 844 });
    const phoneOverflow = await page.evaluate(() => {
      const inner = document.querySelector(".nomenclature-oem-import-dialog__inner");
      return {
        dialogOverflow: inner ? inner.scrollWidth - inner.clientWidth : 0,
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    assert.ok(phoneOverflow.dialogOverflow <= 1, `Phone dialog overflow: ${phoneOverflow.dialogOverflow}`);
    if (shotDir) {
      await page.screenshot({ path: join(shotDir, "oem-phone-390.png"), fullPage: false });
    }

    // Switch back to desktop 1440x900 and click "Применить в 1С".
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator("#nomenclature-oem-import-apply").click();
    await page.locator("#nomenclature-oem-import-step-report").waitFor({ state: "visible", timeout: 15_000 });

    assert.equal(applyCalls, 1);
    assert.equal(lastApplyPayload.items.length, 3);
    const gmcDecision = lastApplyPayload.brands.find((b) => b.rawName === "GMC");
    assert.deepEqual(gmcDecision, { rawName: "GMC", mode: "create", createName: "GMC", normalizeName: false });
    const renaultDecision = lastApplyPayload.brands.find((b) => b.rawName === "RENAULT TRUCKS (OKELIA)");
    assert.deepEqual(renaultDecision, { rawName: "RENAULT TRUCKS (OKELIA)", mode: "existing", brandId: bRenault });
    const skipDecision = lastApplyPayload.brands.find((b) => b.rawName === "Марка не найдена");
    assert.deepEqual(skipDecision, { rawName: "Марка не найдена", mode: "skip" });

    // Report displays created brand and per-product details.
    await page.locator("#nomenclature-oem-import-report-brands", { hasText: "GMC" }).waitFor({ state: "visible" });
    await page.locator("#nomenclature-oem-import-report-done").click();
    await page.locator("#nomenclature-oem-import-dialog").waitFor({ state: "hidden" });

    assert.deepEqual(jsErrors, []);
    await context.close();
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
