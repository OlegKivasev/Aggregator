import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    return await chromium.launch({ headless: true, channel: "chrome" });
  }
}

test("E2E inventory: list, new tab, 1C filters, updateAccounting zeroed-row rule, HID scanner + unknown barcode error, 5-min autosave", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-inventory-e2e-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-e2e-pass");
  const server = createAggregatorServer({
    application: { listSupplierSessions: () => [], async streamSearch() {} },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const whId = randomUUID();
  const orgId = randomUUID();
  const docId = randomUUID();
  const oneCUserId = randomUUID();
  const ptRetailId = randomUUID();
  const prod1 = randomUUID();
  const prod2 = randomUUID();
  const prod3 = randomUUID();
  const prodNew = randomUUID();

  let savedPayloads = [];
  let scanNetworkCalls = 0;
  const refreshMetricsBatches = [];
  let stopWorker = false;
  let workerLoop;
  let browser;

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-e2e-pass" }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get("set-cookie").split(";")[0];

    const loginData = await loginRes.json();
    await fetch(`${baseUrl}/api/users`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        id: loginData.user.id,
        fio: loginData.user.fio,
        permissions: loginData.user.permissions,
        oneCUser: { id: oneCUserId, name: "Кивасёв Олег Владимирович" },
      }),
    });

    const connRes = await fetch(`${baseUrl}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    const { token } = await connRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    workerLoop = (async () => {
      while (!stopWorker) {
        try {
          const poll = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=40`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!poll.ok) { await new Promise((r) => setTimeout(r, 30)); continue; }
          const data = await poll.json();
          const job = data.request;
          if (!job) continue;

          const edit = job.options?.orderEdit;
          const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };

          if (edit?.action === "inventory") {
            const op = edit.operation;
            if (op === "list") {
              body.orderEdit = {
                view: "inventory",
                operation: "list",
                hasMore: false,
                defaults: {
                  warehouseId: whId,
                  warehouse: "Основной склад (ИП КИВАСЁВ)",
                  organizationId: orgId,
                  organization: "ИП КИВАСЁВ",
                  useCells: false,
                  priceTypes: [{ id: ptRetailId, name: "Розничная" }],
                  warehouses: [{ id: whId, name: "Основной склад (ИП КИВАСЁВ)" }],
                  organizations: [{ id: orgId, name: "ИП КИВАСЁВ" }],
                },
                items: [{
                  id: docId,
                  date: "2026-10-14T16:35:18",
                  number: "НФНФ-000002",
                  warehouse: "Основной склад (ИП КИВАСЁВ)",
                  cell: "",
                  organization: "ИП КИВАСЁВ",
                  comment: "Крепёж",
                  author: "Кивасёв Олег Владимирович",
                  deletionMark: false,
                  rowsCount: 3,
                  surplus: 1,
                  shortage: 2,
                  qty: 20,
                  qtyAccounting: 21,
                  sum: 0,
                  sumAccounting: 1200,
                  deviationStatus: "both",
                }],
              };
            } else if (op === "get") {
              body.orderEdit = {
                view: "inventory",
                operation: "get",
                documentId: edit.documentId || "",
                version: edit.documentId ? "v1" : "",
                document: {
                  id: edit.documentId || "",
                  version: edit.documentId ? "v1" : "",
                  number: edit.documentId ? "НФНФ-000002" : "",
                  date: "2026-10-14T16:35:18",
                  deletionMark: false,
                  warehouseId: whId,
                  warehouse: "Основной склад (ИП КИВАСЁВ)",
                  cellId: "",
                  cell: "",
                  organizationId: orgId,
                  organization: "ИП КИВАСЁВ",
                  comment: "Крепёж",
                  author: "Кивасёв Олег Владимирович",
                  endDate: "",
                  basisNumber: "",
                  basisDate: "",
                  commissionId: "",
                  commission: "",
                  signMol1Id: "",
                  signMol1: "",
                  signMol2Id: "",
                  signMol2: "",
                  signInspectorId: "",
                  signInspector: "",
                  useCells: false,
                  priceTypes: [{ id: ptRetailId, name: "Розничная" }],
                  rows: edit.documentId ? [
                    {
                      line: 1, origIndex: 0, productId: prod1, name: "Болт M6*36*1 | БелЗАН", article: "21120-1003086",
                      barcode: "4680001192644", barcodes: ["4680001192644"], unitId: "", unitName: "шт",
                      characteristicId: "", batchId: "", series: "", linkKey: 0, cellId: "",
                      agreed: false, qty: 11, qtyAccounting: 10, activeOrdersQty: 0, expenseAfterQty: 0,
                      soldOrActive: false, currentStock: 9, needsRefresh: true, price: 0, sum: 0, sumAccounting: 500,
                    },
                    {
                      line: 2, origIndex: 1, productId: prod2, name: "Болт M8*70*1 | Красная Этна", article: "290233-п29",
                      barcode: "2900000028750", barcodes: ["2900000028750"], unitId: "", unitName: "шт",
                      characteristicId: "", batchId: "", series: "", linkKey: 0, cellId: "",
                      agreed: false, qty: 8, qtyAccounting: 10, activeOrdersQty: 2, expenseAfterQty: 1,
                      soldOrActive: true, currentStock: 10, needsRefresh: false, price: 0, sum: 0, sumAccounting: 600,
                    },
                    {
                      line: 3, origIndex: 2, productId: prod3, name: "Гайка M8 | БелЗАН", article: "250510-п29",
                      barcode: "2900000099991", barcodes: ["2900000099991"], unitId: "", unitName: "шт",
                      characteristicId: "", batchId: "", series: "", linkKey: 0, cellId: "",
                      agreed: false, qty: 0, qtyAccounting: 1, activeOrdersQty: 0, expenseAfterQty: 0,
                      soldOrActive: false, currentStock: 0, needsRefresh: true, price: 0, sum: 0, sumAccounting: 100,
                    },
                  ] : [],
                },
              };
            } else if (op === "scanBarcode") {
              scanNetworkCalls++;
              if (edit.barcode === "4607000001234") {
                body.orderEdit = {
                  view: "inventory",
                  operation: "scanBarcode",
                  barcode: edit.barcode,
                  scannedQty: 1,
                  matches: [{
                    productId: prodNew,
                    name: "Шайба M8 пружинная | БелЗАН",
                    article: "252135-п2",
                    barcode: "4607000001234",
                    barcodes: ["4607000001234"],
                    unitId: "",
                    unitName: "шт",
                    activeOrdersQty: 0,
                    expenseAfterQty: 0,
                    soldOrActive: false,
                    currentStock: 0,
                    metricsPending: true,
                  }],
                };
              } else {
                body.orderEdit = {
                  view: "inventory",
                  operation: "scanBarcode",
                  barcode: edit.barcode,
                  scannedQty: 1,
                  matches: [],
                };
              }
            } else if (op === "updateAccounting") {
              // Simulate prod3 stock becoming 0 (tests exact 1C extension zeroed-out -> delete + add qty=1 zero-accounting row!)
              body.orderEdit = {
                view: "inventory",
                operation: "updateAccounting",
                items: edit.rows.map((r, idx) => ({
                  index: idx,
                  qtyAccounting: r.productId === prod3 ? 0 : (r.productId === prod1 ? 9 : 10),
                  sumAccounting: r.productId === prod3 ? 0 : 450,
                  activeOrdersQty: r.productId === prod2 ? 2 : 0,
                  expenseAfterQty: r.productId === prod2 ? 1 : 0,
                  soldOrActive: r.productId === prod2,
                  currentStock: r.productId === prod3 ? 0 : (r.productId === prod1 ? 9 : 10),
                  needsRefresh: false,
                })),
              };
            } else if (op === "refreshMetrics") {
              refreshMetricsBatches.push(edit.rows.length);
              body.orderEdit = {
                view: "inventory",
                operation: "refreshMetrics",
                items: edit.rows.map((r, idx) => ({
                  index: idx,
                  article: "252135-п2",
                  barcode: "4607000001234",
                  barcodes: ["4607000001234"],
                  activeOrdersQty: 1,
                  expenseAfterQty: 0,
                  soldOrActive: true,
                  currentStock: 7,
                })),
              };
            } else if (op === "fill") {
              const bigRows = Array.from({ length: 250 }, (_, i) => ({
                line: i + 1,
                origIndex: i,
                productId: randomUUID(),
                name: `Товар виртуального скролла #${i + 1}`,
                article: `ART-${String(i + 1).padStart(4, "0")}`,
                barcode: `2900009${String(i + 1).padStart(6, "0")}`,
                barcodes: [`2900009${String(i + 1).padStart(6, "0")}`],
                unitId: "",
                unitName: "шт",
                characteristicId: "",
                batchId: "",
                series: "",
                linkKey: 0,
                cellId: "",
                agreed: false,
                qty: 5,
                qtyAccounting: 5,
                activeOrdersQty: 0,
                expenseAfterQty: 0,
                soldOrActive: false,
                currentStock: 5,
                needsRefresh: false,
                price: 100,
                sum: 500,
                sumAccounting: 500,
              }));
              body.orderEdit = { view: "inventory", operation: "fill", rows: bigRows };
            } else if (op === "pricesByType") {
              body.orderEdit = {
                view: "inventory",
                operation: "pricesByType",
                items: edit.productIds.map((id) => ({ productId: id, price: 25 })),
              };
            } else if (op === "save") {
              savedPayloads.push(edit);
              body.orderEdit = {
                view: "inventory",
                operation: "save",
                documentId: edit.documentId || docId,
                version: `v${savedPayloads.length + 1}`,
                number: "НФНФ-000002",
                date: edit.date,
                rowsCount: edit.rows.length,
              };
            } else if (op === "refreshMetrics") {
              body.orderEdit = {
                view: "inventory",
                operation: "refreshMetrics",
                items: edit.rows.map((_, idx) => ({
                  index: idx, article: "", barcode: "", barcodes: [],
                  activeOrdersQty: 0, expenseAfterQty: 0, soldOrActive: false, currentStock: 0,
                })),
              };
            } else {
              body.orderEdit = { view: "inventory", operation: op, items: [] };
            }
          }

          await fetch(`${baseUrl}/api/integration/1c/nomenclature/stock-results`, {
            method: "POST",
            headers: workerHeaders,
            body: JSON.stringify(body),
          });
        } catch {
          await new Promise((r) => setTimeout(r, 30));
        }
      }
    })();

    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), url: baseUrl }]);
    const page = await context.newPage();

    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#auth-toolbar:not([hidden])", { timeout: 10_000 });
    await page.waitForTimeout(200);
    // Open via Desktop Workspace "Склад" -> "Инвентаризации запасов" when PC workspace is active, else normal tab
    const isDw = await page.evaluate(() => document.documentElement.classList.contains("desktop-workspace"));
    if (isDw) {
      await page.locator('.dw-section-btn:has-text("Склад")').click();
      await page.locator('.dw-flyout__item:has-text("Инвентаризации запасов")').click();
    } else {
      await page.waitForSelector("#inventory-function-tab:not([hidden])", { timeout: 10_000 });
      await page.click("#inventory-function-tab");
    }

    // 1. Verify list view: all-time default, NO 7-day preset, document visible
    await page.waitForSelector(".dg-inv-list tbody tr[data-doc-id]", { timeout: 10_000 });
    const periodButtons = await page.locator(".dg-inv-list .dg-period-btn").allTextContents();
    assert.deepEqual(periodButtons, ["Всё", "Сегодня", "Месяц"]);
    assert.match(await page.locator(".dg-inv-list .dg-filter-rail__heading").textContent(), /за всё время/);

    // 1b. Verify UI Kit rules: NO "Фильтры" button in toolbar, search on right, "Ещё" menu right of search with "Обновить", no clipped headers
    assert.equal(await page.locator('.dg-inv-list .dg-toolbar button:has-text("Фильтры")').count(), 0, "Toolbar must NOT have a separate Фильтры button");
    const toolbarLayout = await page.evaluate(() => {
      const tb = document.querySelector(".dg-inv-list .dg-toolbar");
      const search = tb.querySelector(".dg-search");
      const more = tb.querySelector(".dg-more-menu__btn");
      const tbRect = tb.getBoundingClientRect();
      const sRect = search.getBoundingClientRect();
      const rRect = more.getBoundingClientRect();
      return {
        moreText: more.textContent.trim(),
        searchRightOfCenter: sRect.left > tbRect.left + tbRect.width * 0.4,
        moreRightOfSearch: rRect.left >= sRect.right - 1,
        moreInsideToolbar: rRect.right <= tbRect.right + 1,
      };
    });
    assert.equal(toolbarLayout.moreText, "Ещё", "Toolbar must have 'Ещё' menu button");
    assert.equal(toolbarLayout.searchRightOfCenter, true, "Search must be on the right side");
    assert.equal(toolbarLayout.moreRightOfSearch, true, "'Ещё' menu must be right of search");
    assert.equal(toolbarLayout.moreInsideToolbar, true, "'Ещё' menu must not clip past toolbar right edge");
    await page.locator(".dg-inv-list #dg-inv-list-more").click();
    await page.locator(".dg-inv-list #dg-inv-list-more + .dg-more-menu__list:not([hidden])").getByRole("menuitem", { name: "Обновить" }).waitFor();
    await page.keyboard.press("Escape");

    const listHeaderClip = await page.evaluate(() => {
      const clipped = [];
      for (const th of document.querySelectorAll(".dg-inv-list thead th")) {
        const span = th.querySelector(".dg-th-label");
        if (span && span.scrollWidth > span.clientWidth + 2) {
          clipped.push({ text: span.textContent, sw: span.scrollWidth, cw: span.clientWidth });
        }
      }
      return clipped;
    });
    assert.deepEqual(listHeaderClip, [], `List column headers must not clip: ${JSON.stringify(listHeaderClip)}`);

    // 1c. Verify draggable right filter rail: drag right -> closes; right-click on collapsed filter icon -> opens!
    const resizeBox = await page.locator(".dg-inv-list .dg-rail__resize").boundingBox();
    assert.ok(resizeBox, "Filter rail resize handle must be visible");
    await page.mouse.move(resizeBox.x + resizeBox.width / 2, resizeBox.y + resizeBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(resizeBox.x + 260, resizeBox.y + resizeBox.height / 2, { steps: 6 });
    await page.mouse.up();
    assert.equal(await page.locator(".dg-inv-list .dg-rail").isHidden(), true, "Dragging filter rail right must collapse it");
    assert.equal(await page.locator(".dg-inv-list .dg-rail-toggle").isVisible(), true, "Collapsed filter icon handle must appear");
    await page.locator(".dg-inv-list .dg-rail-toggle").click({ button: "right" });
    assert.equal(await page.locator(".dg-inv-list .dg-rail").isVisible(), true, "Right-clicking collapsed filter handle must reopen it");

    if (process.env.INVENTORY_E2E_LIST_SHOT) {
      await page.screenshot({ path: process.env.INVENTORY_E2E_LIST_SHOT, fullPage: false });
    }

    // 2. Double-click row -> opens inventory document in a new tab
    await page.locator(".dg-inv-list tbody tr[data-doc-id]").first().dblclick();
    await page.waitForSelector(".dg-inv-table tbody tr[data-row-uid]", { timeout: 10_000 });
    assert.equal(await page.locator(".dg-inv-table tbody tr[data-row-uid]").count(), 3);
    const docHeaderClip = await page.evaluate(() => {
      const clipped = [];
      for (const th of document.querySelectorAll(".dg-inv-table thead th")) {
        const span = th.querySelector(".dg-th-label");
        if (span && span.scrollWidth > span.clientWidth + 2) {
          clipped.push({ text: span.textContent, sw: span.scrollWidth, cw: span.clientWidth });
        }
      }
      return clipped;
    });
    assert.deepEqual(docHeaderClip, [], `Document table column headers must not clip: ${JSON.stringify(docHeaderClip)}`);

    // Verify unified UI Kit table section (.dg-doc-section > .dg-tabs above .dg-panel-toolbar) & 30px left-side action buttons
    const invTblBarCheck = await page.evaluate(() => {
      const sec = document.querySelector(".dg-inv-doc .dg-doc-section");
      const tab = sec.querySelector('.dg-tabs > .dg-tab[aria-pressed="true"]');
      const bar = sec.querySelector(".dg-inv-tblbar");
      const addBtn = [...bar.querySelectorAll("button")].find((b) => b.textContent.trim() === "Добавить");
      const editBtn = [...bar.querySelectorAll("button")].find((b) => b.textContent.trim() === "Изменить");
      const copyBtn = bar.querySelector('button[aria-label="Копировать строки"]');
      const pasteBtn = bar.querySelector('button[aria-label="Вставить строки"]');
      const searchEl = bar.querySelector(".dg-search");
      const t = tab.getBoundingClientRect();
      const b = bar.getBoundingClientRect();
      const a = addBtn.getBoundingClientRect();
      const e = editBtn.getBoundingClientRect();
      const c = copyBtn.getBoundingClientRect();
      const p = pasteBtn.getBoundingClientRect();
      const s = searchEl.getBoundingClientRect();
      return {
        tabText: tab.textContent.trim(),
        tabAboveBar: t.bottom <= b.top + 2,
        heights: [Math.round(a.height), Math.round(e.height), Math.round(c.height), Math.round(p.height)],
        actionsLeftOfSearch: a.right < s.left && e.right < s.left && c.right < s.left && p.right < s.left,
      };
    });
    assert.match(invTblBarCheck.tabText, /Запасы \(3\)/, "Table section must use unified .dg-tabs folder tab");
    assert.equal(invTblBarCheck.tabAboveBar, true, "Folder tab must sit above the table toolbar like Receipts");
    assert.deepEqual(invTblBarCheck.heights, [30, 30, 30, 30], "Inventory table action buttons must share uniform 30px height");
    assert.equal(invTblBarCheck.actionsLeftOfSearch, true, "Add/Edit/Copy/Paste buttons must sit on the left side of the table");

    // Verify 1C conditional highlighting on 3 rows:
    // Row 1: surplus (11 vs 10) -> green qty, stale currentStock (9 vs 10) -> pink currentStock
    const row1QtyClass = await page.locator('.dg-inv-table tbody tr:nth-child(1) td[data-col="qty"]').getAttribute("class");
    assert.match(row1QtyClass, /dg-inv-cell-surplus/);
    const row1StaleClass = await page.locator('.dg-inv-table tbody tr:nth-child(1) td[data-col="currentStock"]').getAttribute("class");
    assert.match(row1StaleClass, /dg-inv-cell-stale/);
    // Row 2: shortage (8 vs 10, qty != 0) -> pink qty
    const row2QtyClass = await page.locator('.dg-inv-table tbody tr:nth-child(2) td[data-col="qty"]').getAttribute("class");
    assert.match(row2QtyClass, /dg-inv-cell-shortage/);
    // Row 3: qty = 0 -> "Отсутствует", NOT pink shortage (exact 1C extension rule!)
    const row3QtyText = await page.locator('.dg-inv-table tbody tr:nth-child(3) td[data-col="qty"]').textContent();
    const row3QtyClass = await page.locator('.dg-inv-table tbody tr:nth-child(3) td[data-col="qty"]').getAttribute("class");
    assert.equal(row3QtyText, "Отсутствует");
    assert.doesNotMatch(row3QtyClass, /dg-inv-cell-shortage/);

    // Verify autosave control defaults to 5 min
    assert.match(await page.locator(".dg-inv-autosave__btn").textContent(), /Автосохр\. 5 мин/);

    // 3. Filter funnel: test "Отсутствующие" (only row 3), then scan row 1's barcode while filter is active!
    await page.locator('.dg-inv-tblbar button[title*="Фильтр"]').click();
    await page.locator('.dg-inv-filter-menu button:has-text("Отсутствующие")').click();
    assert.equal(await page.locator(".dg-inv-table tbody tr[data-row-uid]").count(), 1);

    // Simulate fast USB HID scan of prod1 (already in table, outside "Отсутствующие" filter!) -> 0 network calls, filter NOT reset!
    const scansBefore = scanNetworkCalls;
    for (const ch of "4680001192644") {
      await page.keyboard.press(ch);
    }
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    assert.equal(scanNetworkCalls, scansBefore, "Loaded item barcode scan must use <1ms local fast-path with 0 network calls");
    assert.equal(await page.locator(".dg-inv-table tbody tr[data-row-uid]").count(), 1, "Active filter must NOT reset on scan");
    assert.match(await page.locator(".dg-inv-toast").textContent(), /стало 12/);

    // Simulate HID scan of unknown barcode -> red error toast, continues working!
    for (const ch of "9999999999999") {
      await page.keyboard.press(ch);
    }
    await page.keyboard.press("Enter");
    await page.waitForSelector(".dg-inv-toast.is-error", { timeout: 5000 });
    assert.match(await page.locator(".dg-inv-toast.is-error").textContent(), /не найден в 1С/);

    // Reset filter and scan a new product that exists in 1C -> appended as row 4!
    await page.locator(".dg-inv-filter-ribbon button").click();
    assert.equal(await page.locator(".dg-inv-table tbody tr[data-row-uid]").count(), 3);
    for (const ch of "4607000001234") {
      await page.keyboard.press(ch);
    }
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelectorAll(".dg-inv-table tbody tr[data-row-uid]").length === 4, { timeout: 5000 });
    // Background debounced batch refreshMetrics enriches ONLY the newly scanned row (1 row, not full table!)
    await page.waitForFunction(() => {
      const cells = [...document.querySelectorAll('.dg-inv-table tbody tr[data-row-uid] td[data-col="currentStock"]')];
      return cells.some((td) => td.textContent.includes("7"));
    }, { timeout: 5000 });
    assert.deepEqual(refreshMetricsBatches, [1], "Background refreshMetrics must batch only newly scanned pending rows");

    // 4. Test "Изменить" -> "Обновить только учётные данные" (exact 1C extension rule: prod3 had qtyAccounting=1 -> became 0 -> deleted & re-added with qty=1, qtyAccounting=0!)
    await page.locator('.dg-inv-tblbar button:has-text("Изменить")').click();
    await page.waitForSelector(".dg-inv-batch-bar:not([hidden])");
    await page.locator('.dg-inv-batch-bar button:has-text("Выполнить")').click();
    await page.waitForSelector(".dg-inv-toast.is-success", { timeout: 5000 });
    assert.match(await page.locator(".dg-inv-toast").textContent(), /перенесено без учёта: 1/);

    // Capture screenshot for visual verification
    const shotPath = process.env.INVENTORY_E2E_SHOT || join(directory, "inventory-doc.png");
    await page.screenshot({ path: shotPath, fullPage: false });

    // 5. Save to 1C
    await page.locator('.dg-toolbar--doc button:has-text("Записать")').last().click();
    await page.waitForFunction(() => document.querySelector(".dg-inv-toast.is-success")?.textContent?.includes("записана в 1С"), { timeout: 5000 });
    assert.equal(savedPayloads.length, 1);
    assert.equal(savedPayloads[0].rows.length, 4);

    // 6. Test Virtual Scroll on 250 rows (Заполнить -> Остатками по условию): DOM must stay windowed (<= 75 rows) + O(1) scan of row #240 with 0 network calls!
    await page.locator('.dg-inv-tblbar button:has-text("Заполнить")').click();
    await page.locator('.dg-dropdown__menu button:has-text("Остатками по условию")').click();
    await page.locator('.dg-confirm-dialog[open] button:has-text("Заполнить заново")').click();
    await page.waitForFunction(() => document.querySelector(".dg-inv-doc .dg-tab")?.textContent?.includes("Запасы (250)"), undefined, { timeout: 5000 });
    const virtStats = await page.evaluate(() => ({
      renderedRows: document.querySelectorAll(".dg-inv-table tbody tr[data-row-uid]").length,
      spacers: document.querySelectorAll(".dg-inv-table tbody tr.dg-virt-spacer").length,
    }));
    assert.ok(virtStats.renderedRows > 0 && virtStats.renderedRows <= 75, `Virtual scroll must cap rendered DOM rows, got ${virtStats.renderedRows}`);
    assert.ok(virtStats.spacers >= 1, "Virtual scroll must render spacer row for offscreen rows");

    const scansBeforeVirt = scanNetworkCalls;
    for (const ch of "2900009000240") {
      await page.keyboard.press(ch);
    }
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector(".dg-inv-toast")?.textContent?.includes("Товар виртуального скролла #240"), { timeout: 3000 });
    assert.equal(scanNetworkCalls, scansBeforeVirt, "O(1) barcode index scan on 250-row virtual table must use 0 network calls");
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    stopWorker = true;
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await workerLoop?.catch(() => {});
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
