import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integration = "/api/integration/1c/nomenclature";
const password = "test-password";

test("Split View renders Nomenclature side-by-side with Purchasing Reconcile, shows split tabs separately, and Supplier Orders search accepts articles", { timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "split-nom-search-"));
  const original = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const cpPartkomId = randomUUID();
  const orderId1 = randomUUID();
  const orderId2 = randomUUID();
  const prodId1 = randomUUID();
  const prodId2 = randomUUID();

  const server = createAggregatorServer({
    application: {
      streamSearch: async () => {},
      listSupplierSessions: () => [
        { supplier: "part-kom", authorized: true },
        { supplier: "rossko", authorized: false },
        { supplier: "armtek", authorized: false },
        { supplier: "forum-auto", authorized: false },
        { supplier: "autopiter", authorized: false },
      ],
      partKomOrderHistory: async () => ({
        limited: false,
        orders: [{
          number: "PK-1001",
          date: "2026-12-17 10:00:00",
          items: [{
            article: "OC90",
            brand: "MAHLE",
            title: "Фильтр масляный OC90",
            quantity: 2,
            price: 550,
            status: "Отменён",
            fulfillment: "cancelled",
            cancelledQuantity: 2,
            expectedDate: "2026-12-19",
            guaranteedDate: null,
            warehouse: "Самара",
          }],
        }],
      }),
      supplierOrderHistory: async () => ({ orders: [], limited: false }),
    },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  let stopWorker = false;
  let workerLoop = Promise.resolve();
  const workerAbort = new AbortController();
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (url, options) => fetch(origin + url, options);
    const post = (url, data, headers = {}) => request(url, {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", ...headers },
    });
    const put = (url, data, headers = {}) => request(url, {
      method: "PUT",
      body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", ...headers },
    });

    const loginRes = await post("/api/auth/login", { fio: "Администратор", password });
    const adminCookie = loginRes.headers.get("set-cookie").split(";", 1)[0];
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const seenOrderQueries = [];
    const seenStockQueries = [];
    const allOrders = [
      {
        id: orderId1,
        number: "ЗП-000101",
        date: "2026-12-17T09:00:00",
        supplier: "«Автоконтракты» ООО",
        buyer: "Иванов И.И.",
        amount: 1100,
        currency: "643",
        posted: true,
        state: "В работе",
        expectedDate: "2026-12-20",
        completed: false,
        cancelled: false,
        receiptStatus: "none",
      },
      {
        id: orderId2,
        number: "ЗП-000102",
        date: "2026-12-16T09:00:00",
        supplier: "«Армтек» ООО",
        buyer: "",
        amount: 2450,
        currency: "643",
        posted: true,
        state: "В работе",
        expectedDate: "2026-12-21",
        completed: false,
        cancelled: false,
        receiptStatus: "none",
      },
    ];
    const allProducts = [
      {
        id: prodId1,
        name: "Фильтр масляный OC90 | MAHLE",
        article: "OC-90",
        quantity: 6,
        incoming: { original: 2, replacement: 0 },
      },
      {
        id: prodId2,
        name: "Колодки тормозные передние | BOSCH",
        article: "0 986 424 795",
        quantity: 3,
        incoming: { original: 0, replacement: 0 },
      },
    ];

    const claim = async (waitSeconds = 1) => {
      const response = await request(`${integration}/requests?stock=44&waitSeconds=${waitSeconds}`, {
        headers: workerHeaders,
        signal: workerAbort.signal,
      });
      if (response.status !== 200) return null;
      return (await response.json()).request;
    };
    const reply = (job, body) => post(integration + "/stock-results", {
      requestId: job.id,
      leaseId: job.leaseId,
      status: "completed",
      products: [],
      hasMore: false,
      lastSortValue: null,
      ...body,
    }, workerHeaders);

    // Register 1C worker v44 before queuing any jobs
    assert.equal(await claim(0), null);

    // Background mock 1C worker handling supplier orders, reconcile, counterparties, and nomenclature stock
    workerLoop = (async () => {
      while (!stopWorker) {
        let job;
        try { job = await claim(1); } catch { break; }
        if (!job) continue;
        const so = job.options?.supplierOrders;
        if (so?.view === "counterparties") {
          await reply(job, { supplierOrders: { view: "counterparties", counterparties: [{ id: cpPartkomId, name: "«Автоконтракты» ООО", taxId: "6320000000" }] } });
        } else if (so?.view === "listPage" || so?.view === "list") {
          const q = String(so.query || "").trim().toLowerCase();
          seenOrderQueries.push(q);
          const filtered = q === "oc-90"
            ? allOrders.filter((o) => o.id === orderId1)
            : allOrders;
          await reply(job, { supplierOrders: { view: so.view, orders: filtered, hasMore: false } });
        } else if (so?.view === "reconcileData") {
          await reply(job, {
            supplierOrders: {
              view: "reconcileData",
              documentCount: 1,
              counterparties: [{
                id: cpPartkomId,
                name: "«Автоконтракты» ООО",
                items: [{ article: "OC90", brand: "MAHLE", title: "Фильтр масляный OC90", quantity: 2, brandAliases: "MAHLE" }],
              }],
            },
          });
        } else if (job.options?.orderEdit) {
          if (job.options.orderEdit.view === "openOrders") {
            await reply(job, { orderEdit: { view: "openOrders", items: [], hasMore: false } });
          } else {
            await reply(job, { status: "error" });
          }
        } else if (job.options?.customers || job.options?.personnel || job.options?.certificates || job.options?.batteries) {
          await reply(job, { status: "error" });
        } else {
          // Nomenclature stock request
          const q = String(job.query || "").trim().toLowerCase();
          seenStockQueries.push(q);
          const matched = q
            ? allProducts.filter((p) => p.article.toLowerCase().includes(q) || p.name.toLowerCase().includes(q))
            : allProducts;
          const products = matched.map(({ incoming, ...base }) => (job.options?.inventory ? { ...base, incoming } : base));
          const stockReply = await reply(job, {
            products,
            hasMore: false,
            lastSortValue: null,
            ...(job.options && !job.after ? { totalCount: products.length, priceTypes: [] } : {}),
            ...(job.options?.navigation && !job.after ? { navigation: { categories: [], groups: [], oemBrands: [] } } : {}),
          });
          if (stockReply.status !== 200) {
            throw new Error(`Unexpected stock-results status ${stockReply.status}: ${await stockReply.text()}`);
          }
        }
      }
    })();

    // Map PartKOM counterparty
    const saveCp = await put("/api/suppliers/onec-counterparties", { supplier: "part-kom", id: cpPartkomId }, { Cookie: adminCookie });
    assert.equal(saveCp.status, 200);

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });

    const jsErrors = [];
    page.on("pageerror", (err) => jsErrors.push(err.message));

    await page.request.post(origin + "/api/auth/login", { data: { fio: "Администратор", password } });
    await page.goto(origin);
    await page.waitForFunction(() => document.documentElement.classList.contains("desktop-workspace"));

    // 1. Open Заказы поставщикам & verify search by article sends ?q=oc-90 and filters rows
    await page.locator('#dw-sections-nav [data-dw-section-id="purchasing"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:purchasing"]').click();
    await page.locator('#supplier-orders-rows tr[data-supplier-order-id]').first().waitFor({ state: "visible" });
    assert.equal(await page.locator('#supplier-orders-rows tr[data-supplier-order-id]').count(), 2);

    const searchInput = page.locator("#supplier-orders-query");
    const placeholder = await searchInput.getAttribute("placeholder");
    assert.match(placeholder || "", /артикул/i, "Supplier orders search placeholder must mention артикул");

    await searchInput.fill("OC-90");
    await searchInput.press("Enter");
    await page.waitForFunction(() => document.querySelectorAll("#supplier-orders-rows tr[data-supplier-order-id]").length === 1);
    assert.equal(seenOrderQueries.includes("oc-90"), true, "Expected normalized article query oc-90 sent to 1C");
    assert.match(await page.locator("#supplier-orders-rows").textContent(), /ЗП-000101/);

    // 2. Open "Выполнить проверку" (Reconcile workspace tab) inside Заказы поставщикам
    await page.locator("#purchasing-function").getByRole("button", { name: "Выполнить проверку" }).click();
    await page.locator("#purchasing-function .dg-reconcile-tab").waitFor({ state: "visible" });
    await page.locator("#purchasing-function .dg-reconcile-tab tbody tr.dg-reconcile-row").first().waitFor({ state: "visible" });

    // 3. Open Номенклатура so it is in open tabs, then switch back to Заказы поставщикам
    await page.locator('#dw-sections-nav [data-dw-section-id="warehouse"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:nomenclature"]').click();
    await page.locator("#nomenclature-stock-rows tr[data-product-id]").first().waitFor({ state: "visible" });

    // Switch back to Заказы поставщикам (showing Сверка заказов поставщикам)
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="purchasing"] .dw-open-tab__main').click();
    await page.locator("#purchasing-function .dg-reconcile-tab").waitFor({ state: "visible" });

    // 4. Right-click Номенклатура -> "Показать рядом (вертикально)"
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"]').click({ button: "right" });
    await page.locator('#dw-tab-context-menu [data-dw-context-action="split-v"]').click();

    await page.locator(".function-content.dw-split--vertical").waitFor({ state: "visible" });
    await page.locator("#nomenclature-stock-rows tr[data-product-id]").first().waitFor({ state: "visible" });

    // Verify CSS display is grid (NOT overridden by :has(#nomenclature-function:not([hidden])))
    const layoutMetrics = await page.evaluate(() => {
      const fc = document.querySelector(".function-content");
      const purch = document.getElementById("purchasing-function");
      const nom = document.getElementById("nomenclature-function");
      const resizer = document.getElementById("dw-split-resizer");
      const bar = document.getElementById("dw-split-bar");
      return {
        display: getComputedStyle(fc).display,
        purchRect: purch.getBoundingClientRect().toJSON(),
        nomRect: nom.getBoundingClientRect().toJSON(),
        resizerRect: resizer.getBoundingClientRect().toJSON(),
        barText: bar.textContent.trim(),
        nomRows: document.querySelectorAll("#nomenclature-stock-rows tr[data-product-id]").length,
      };
    });
    assert.equal(layoutMetrics.display, "grid", "Split container must stay display: grid when Nomenclature is open");
    assert.ok(layoutMetrics.purchRect.width > 450, `Expected Purchasing pane width > 450, got ${layoutMetrics.purchRect.width}`);
    assert.ok(layoutMetrics.nomRect.width > 450, `Expected Nomenclature pane width > 450, got ${layoutMetrics.nomRect.width}`);
    assert.ok(layoutMetrics.nomRect.height > 400, `Expected Nomenclature pane height > 400, got ${layoutMetrics.nomRect.height}`);
    assert.ok(layoutMetrics.purchRect.right <= layoutMetrics.nomRect.left + 12, "Panes must sit side-by-side without overlapping");
    assert.ok(layoutMetrics.resizerRect.width >= 4 && layoutMetrics.resizerRect.height > 400, "Resizer must be visible");
    assert.equal(layoutMetrics.nomRows, 2, "Nomenclature rows must be loaded and rendered in secondary split pane");
    assert.match(layoutMetrics.barText, /Сверка заказов поставщикам/, "Split bar must show active reconcile sub-tab title");
    assert.match(layoutMetrics.barText, /Номенклатура/);

    // Verify search inside Nomenclature STILL works while it is the secondary split pane!
    await page.locator("#nomenclature-stock-query").fill("bosch");
    await page.locator("#nomenclature-stock-query").press("Enter");
    await page.waitForFunction(() => document.querySelectorAll("#nomenclature-stock-rows tr[data-product-id]").length === 1);
    assert.equal(seenStockQueries.includes("bosch"), true, "Nomenclature search must remain active in secondary split pane");

    // Verify Nomenclature table columns are readable and do not overlap in vertical split
    const nomColMetrics = await page.evaluate(() => {
      const ths = [...document.querySelectorAll("#nomenclature-stock-table thead tr:first-child th")].filter((el) => el.offsetWidth > 0);
      const firstCell = document.querySelector("#nomenclature-stock-rows tr[data-product-id] td:first-child");
      let overlapped = false;
      for (let i = 1; i < ths.length; i += 1) {
        if (ths[i - 1].getBoundingClientRect().right > ths[i].getBoundingClientRect().left + 1) overlapped = true;
      }
      return {
        overlapped,
        firstCellWidth: firstCell ? firstCell.getBoundingClientRect().width : 0,
      };
    });
    assert.equal(nomColMetrics.overlapped, false, "Nomenclature table headers must not overlap in vertical split");
    assert.ok(nomColMetrics.firstCellWidth >= 150, `Expected readable product name column width >= 150, got ${nomColMetrics.firstCellWidth}`);

    // Verify sticky .nomenclature-header stays pinned at pane top: 0 when scrolling inside Split View (even with New Year garland offset)
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "new-year";
      document.documentElement.dataset.nyGarland = "on";
      const pane = document.getElementById("nomenclature-function");
      const spacer = document.createElement("div");
      spacer.id = "dw-test-scroll-spacer";
      spacer.style.height = "1200px";
      spacer.style.flexShrink = "0";
      pane.append(spacer);
      pane.scrollTop = 160;
    });
    const stickyMetrics = await page.evaluate(() => {
      const pane = document.getElementById("nomenclature-function");
      const header = pane.querySelector(".nomenclature-header");
      return {
        scrollTop: pane.scrollTop,
        paneTop: pane.getBoundingClientRect().top,
        headerTop: header.getBoundingClientRect().top,
        computedTop: getComputedStyle(header).top,
      };
    });
    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "split-nomenclature-scrolled-1440.png") });
    }
    await page.evaluate(() => {
      const pane = document.getElementById("nomenclature-function");
      document.getElementById("dw-test-scroll-spacer")?.remove();
      pane.scrollTop = 0;
      delete document.documentElement.dataset.theme;
      delete document.documentElement.dataset.nyGarland;
    });
    assert.ok(stickyMetrics.scrollTop >= 120, `Expected pane to actually scroll (>= 120px), got ${stickyMetrics.scrollTop}`);
    assert.equal(stickyMetrics.computedTop, "0px", "Sticky .nomenclature-header must use top: 0px inside Split View pane");
    assert.ok(
      Math.abs(stickyMetrics.headerTop - stickyMetrics.paneTop) <= 2,
      `Expected sticky header pinned flush to pane top (${stickyMetrics.paneTop}), got ${stickyMetrics.headerTop}`,
    );

    // Verify split tabs are shown SEPARATELY in the sidebar (#dw-open-split-group)
    const splitGroupTabs = await page.locator("#dw-open-split-group .dw-open-tab").evaluateAll((nodes) =>
      nodes.map((n) => ({
        key: n.dataset.dwTabKey,
        slot: n.dataset.dwSplitSlot,
        slotText: n.querySelector(".dw-open-tab__slot")?.textContent?.trim(),
        active: n.classList.contains("is-active"),
      })),
    );
    assert.deepEqual(splitGroupTabs, [
      { key: "purchasing", slot: "primary", slotText: "Слева", active: true },
      { key: "nomenclature", slot: "secondary", slotText: "Справа", active: true },
    ]);
    const otherTabs = await page.locator("#dw-open-tabs-list > .dw-open-tab").evaluateAll((nodes) =>
      nodes.map((n) => n.dataset.dwTabKey),
    );
    assert.deepEqual(otherTabs, ["markup"], "Non-split tabs must stay cleanly separated below the split group");

    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "split-nomenclature-vertical-1440.png") });
    }

    // 5. Toggle to Horizontal split and verify stacked layout + updated slot labels ("Сверху" / "Снизу")
    await page.locator("#dw-split-toggle-dir").click();
    await page.locator(".function-content.dw-split--horizontal").waitFor({ state: "visible" });
    const horizMetrics = await page.evaluate(() => ({
      display: getComputedStyle(document.querySelector(".function-content")).display,
      purchRect: document.getElementById("purchasing-function").getBoundingClientRect().toJSON(),
      nomRect: document.getElementById("nomenclature-function").getBoundingClientRect().toJSON(),
    }));
    assert.equal(horizMetrics.display, "grid");
    assert.ok(horizMetrics.purchRect.height > 200);
    assert.ok(horizMetrics.nomRect.height > 200);
    assert.ok(horizMetrics.purchRect.bottom <= horizMetrics.nomRect.top + 12);

    const horizSlots = await page.locator("#dw-open-split-group .dw-open-tab__slot").allTextContents();
    assert.deepEqual(horizSlots, ["Сверху", "Снизу"]);

    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "split-nomenclature-horizontal-1440.png") });
    }

    // 6. Swap panes and verify order updates in sidebar
    await page.locator("#dw-split-bar button[aria-label='Поменять области местами']").click();
    const swappedKeys = await page.locator("#dw-open-split-group .dw-open-tab").evaluateAll((nodes) =>
      nodes.map((n) => n.dataset.dwTabKey),
    );
    assert.deepEqual(swappedKeys, ["nomenclature", "purchasing"]);

    // 7. Exit split via the split-group close button
    await page.locator("#dw-open-split-group .dw-open-split-group__exit").click();
    await page.waitForFunction(() => !document.querySelector(".function-content").classList.contains("dw-split-active"));
    assert.equal(await page.locator("#dw-open-split-group").count(), 0);

    // 8. Split TWO NESTED tabs of Заказы поставщикам via hover popover right-click!
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="purchasing"] .dw-open-tab__main').click();
    await page.locator("#purchasing-function .dg-reconcile-tab").waitFor({ state: "visible" });

    // Hover Заказы поставщикам (2) -> popover lists "(список)" and "Сверка заказов поставщикам"
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="purchasing"]').hover();
    await page.locator("#dw-tab-group-popover").waitFor({ state: "visible" });
    const listPopoverRow = page.locator("#dw-tab-group-popover .dw-group-popover__row").filter({ hasText: "Заказы поставщикам (список)" });
    await listPopoverRow.waitFor({ state: "visible" });

    // Right-click nested list tab -> custom context menu opens -> "Показать рядом (вертикально)"
    await listPopoverRow.click({ button: "right" });
    await page.locator('#dw-tab-context-menu [data-dw-context-action="split-v"]').waitFor({ state: "visible" });
    await page.locator('#dw-tab-context-menu [data-dw-context-action="split-v"]').click();

    await page.locator(".function-content.dw-split--vertical").waitFor({ state: "visible" });
    await page.locator("#dw-subtab-host #supplier-orders-rows tr[data-supplier-order-id]").first().waitFor({ state: "visible" });

    const nestedSplitMetrics = await page.evaluate(() => {
      const purch = document.getElementById("purchasing-function");
      const subHost = document.getElementById("dw-subtab-host");
      const bar = document.getElementById("dw-split-bar");
      return {
        purchRect: purch.getBoundingClientRect().toJSON(),
        subRect: subHost.getBoundingClientRect().toJSON(),
        barText: bar.textContent.trim(),
        hasReconcile: Boolean(purch.querySelector(".dg-reconcile-tab")),
        hasJournalRows: subHost.querySelectorAll("#supplier-orders-rows tr[data-supplier-order-id]").length,
      };
    });
    assert.ok(nestedSplitMetrics.purchRect.width > 450, `Expected reconcile pane width > 450, got ${nestedSplitMetrics.purchRect.width}`);
    assert.ok(nestedSplitMetrics.subRect.width > 450, `Expected list subtab pane width > 450, got ${nestedSplitMetrics.subRect.width}`);
    assert.ok(nestedSplitMetrics.purchRect.right <= nestedSplitMetrics.subRect.left + 12, "Nested split panes must not overlap");
    assert.equal(nestedSplitMetrics.hasReconcile, true, "Primary pane must show Сверка заказов поставщикам");
    assert.ok(nestedSplitMetrics.hasJournalRows >= 1, "Secondary subtab host must render Заказы поставщикам list rows");
    assert.match(nestedSplitMetrics.barText, /Сверка заказов поставщикам/);
    assert.match(nestedSplitMetrics.barText, /Заказы поставщикам \(список\)/);

    const nestedSidebarRows = await page.locator("#dw-open-split-group .dw-open-tab").evaluateAll((nodes) =>
      nodes.map((n) => ({
        title: n.querySelector(".dw-open-tab__title")?.textContent?.trim(),
        slot: n.querySelector(".dw-open-tab__slot")?.textContent?.trim(),
      })),
    );
    assert.deepEqual(nestedSidebarRows, [
      { title: "Сверка заказов поставщикам", slot: "Слева" },
      { title: "Заказы поставщикам (список)", slot: "Справа" },
    ]);

    if (process.env.SPLIT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SPLIT_SCREENSHOT_DIR, "split-nested-purchasing-1440.png") });
    }

    // Swap nested panes and then exit split cleanly
    await page.locator("#dw-split-bar button[aria-label='Поменять области местами']").click();
    const swappedNested = await page.locator("#dw-open-split-group .dw-open-tab__title").allTextContents();
    assert.deepEqual(swappedNested, ["Заказы поставщикам (список)", "Сверка заказов поставщикам"]);

    await page.locator("#dw-open-split-group .dw-open-split-group__exit").click();
    await page.waitForFunction(() => !document.querySelector(".function-content").classList.contains("dw-split-active"));
    assert.equal(await page.locator("#dw-subtab-host").isHidden(), true, "Subtab host must hide after exiting split");
    await page.locator("#purchasing-function #supplier-orders-rows tr[data-supplier-order-id]").first().waitFor({ state: "visible" });

    assert.deepEqual(jsErrors, [], `Unexpected JS errors: ${jsErrors.join("; ")}`);
  } finally {
    stopWorker = true;
    workerAbort?.abort();
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await workerLoop.catch(() => {});
    if (original === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = original;
    await rm(directory, { recursive: true, force: true });
  }
});
