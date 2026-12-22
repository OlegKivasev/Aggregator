import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const secret = "isolated-goods-mechanic-distribution-secret";
const workerHeader = { Authorization: `Bearer ${secret}` };
const screenshotDir = process.env.GOODS_MECH_SCREENSHOT_DIR || "";

test("undistributed goods tab blocks posting until mechanic assigned, allows write without post, and assigns via 1-click chips and per-row comboboxes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "goods-mechanic-dist-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const prodRelayId = randomUUID();
  const prodBallJointId = randomUUID();
  const prodBushingId = randomUUID();
  const perfElectricId = randomUUID();
  const perfChassisId = randomUUID();
  const perfEngineId = randomUUID();
  const performersList = [
    { id: perfElectricId, name: "Иванов Электрик" },
    { id: perfChassisId, name: "Петров Ходовщик" },
    { id: perfEngineId, name: "Сидоров Моторист" },
  ];

  const workOrderId = randomUUID();
  const row1Id = randomUUID();
  const row2Id = randomUUID();
  const row3Id = randomUUID();

  let workOrderCard = {
    documentId: workOrderId,
    number: "НФНФ-010200",
    date: "2026-12-18T10:15:00",
    vehicleName: "Toyota Camry | А123ВС163",
    status: "В работе",
    responsibleFio: "Иванов Электрик",
    contactPhone: "+7 917 555 11 22",
    goodsReadiness: { totalPositions: 3, availablePositions: 3 },
    paymentStatus: "payment_required",
    amountDue: 7400,
  };

  let workOrderDetails = {
    customer: "Toyota Camry | А123ВС163",
    contract: "",
    mileage: 112000,
    vin: "XW7BF4FK90S123456",
    keySlot: 2,
    cashPayment: false,
    requireGoodsPerformer: true,
    total: 7400,
    cashTotal: null,
    cardTotal: 7400,
    paidAmount: 0,
    discountAmount: 0,
    discountPercent: 0,
    goods: [
      {
        rowId: row1Id,
        lineNumber: 1,
        name: "Реле стартера",
        article: "REL-001",
        productId: prodRelayId,
        stock: 8,
        quantity: 1,
        price: 1200,
        original: 0,
        replacement: 0,
        returnDays: null,
        discountAmount: 0,
        discountPercent: 0,
        total: 1200,
        seller: "Продавец 1",
        performer: "Иванов Электрик",
        performerId: perfElectricId,
      },
      {
        rowId: row2Id,
        lineNumber: 2,
        name: "Шаровая опора передняя",
        article: "BJ-555",
        productId: prodBallJointId,
        stock: 4,
        quantity: 2,
        price: 2100,
        original: 0,
        replacement: 0,
        returnDays: null,
        discountAmount: 0,
        discountPercent: 0,
        total: 4200,
        seller: "Продавец 1",
        performer: "",
        performerId: "",
      },
      {
        rowId: row3Id,
        lineNumber: 3,
        name: "Сайлентблок рычага",
        article: "SB-777",
        productId: prodBushingId,
        stock: 6,
        quantity: 2,
        price: 1000,
        original: 0,
        replacement: 0,
        returnDays: null,
        discountAmount: 0,
        discountPercent: 0,
        total: 2000,
        seller: "Продавец 1",
        performer: "",
        performerId: "",
      },
    ],
    work: [
      {
        rowId: randomUUID(),
        lineNumber: 1,
        productId: randomUUID(),
        performerId: perfChassisId,
        name: "Замена шаровых опор",
        performer: "Петров Ходовщик",
        price: 2500,
        hours: 1,
        multiplier: 1,
        total: 2500,
        seller: "Продавец 1",
      },
    ],
  };

  const applyCalls = [];
  let stopWorkers = false;
  let browser;
  let repairsWorkerLoop;
  let stockWorkerLoop;

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (path, data, headers = {}) => fetch(`${origin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    });

    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password: "test-admin-password" })).headers.get("set-cookie").split(";", 1)[0];
    const adminUsers = (await (await fetch(`${origin}/api/users`, { headers: { Cookie: adminCookie } })).json()).users;
    const adminUser = adminUsers.find((u) => u.isAdmin);
    const adminOneCId = randomUUID();
    assert.equal((await fetch(`${origin}/api/users`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        id: adminUser.id,
        fio: adminUser.fio,
        permissions: adminUser.permissions,
        oneCUser: { id: adminOneCId, name: "Администратор 1С" },
      }),
    })).status, 200);

    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const nomenclatureHeader = { Authorization: `Bearer ${token}` };

    assert.equal((await post("/api/integration/1c/repairs", workOrderCard, workerHeader)).status, 200);

    repairsWorkerLoop = (async () => {
      while (!stopWorkers) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: workerHeader });
          if (!res.ok) break;
          const job = (await res.json()).request;
          if (!job) continue;
          await post("/api/integration/1c/repairs/refresh/results", {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "success",
            repairs: [workOrderCard],
            removedDocumentIds: [],
            ...(job.includeDetails ? { details: workOrderDetails } : {}),
          }, workerHeader);
        } catch {
          if (stopWorkers) break;
        }
      }
    })();

    stockWorkerLoop = (async () => {
      while (!stopWorkers) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=46&waitSeconds=1`, { headers: nomenclatureHeader });
          if (!res.ok) break;
          const job = (await res.json()).request;
          if (!job) continue;
          const oe = job.options?.orderEdit;
          if (!oe) continue;
          let result;
          if (oe.action === "listPerformers") {
            result = { view: "listPerformers", items: performersList };
          } else if (oe.action === "applyAdminChanges") {
            applyCalls.push(oe);
            const perfById = new Map(performersList.map((p) => [p.id, p.name]));
            for (const upd of oe.updateItems ?? []) {
              if (upd.itemType === "goods") {
                const target = workOrderDetails.goods.find((g) => g.rowId === upd.rowId || g.lineNumber === upd.lineNumber);
                if (target && upd.performerId !== undefined) {
                  target.performerId = upd.performerId;
                  target.performer = perfById.get(upd.performerId) || "";
                }
              }
            }
            const posted = oe.post !== false;
            result = {
              view: "applyAdminChanges",
              ok: true,
              documentId: oe.documentId,
              posted,
              addedCount: (oe.addItems ?? []).length,
              updatedCount: (oe.updateItems ?? []).length,
              deletedCount: (oe.deleteItems ?? []).length,
              approvedCount: (oe.approveDrafts ?? []).length,
              rejectedCount: (oe.rejectDraftIds ?? []).length,
              card: workOrderCard,
              details: workOrderDetails,
              drafts: [],
              draftsCount: 0,
              missingDraftsCount: 0,
            };
          } else {
            result = { view: oe.action, ok: true };
          }
          await post("/api/integration/1c/nomenclature/stock-results", {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            orderEdit: result,
          }, nomenclatureHeader);
        } catch {
          if (stopWorkers) break;
        }
      }
    })();

    // Wait briefly so stock worker registers online
    await new Promise((r) => setTimeout(r, 150));

    browser = await chromium.launch();
    const pageErrors = [];
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.fill("#auth-fio", "Администратор");
    await page.fill("#auth-password", "test-admin-password");
    await page.click("#auth-login-button");
    await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:repairs"]').click();

    // Open the work order in PC Desktop Workspace
    const pcRow = page.locator(`#repairs-pc-mount tbody tr.dg-row[data-repair-document-id="${workOrderId}"]`);
    await pcRow.waitFor({ state: "visible", timeout: 10000 });
    await pcRow.dblclick();
    await page.waitForSelector("dialog.repair-order[open]", { timeout: 10000 });

    // Wait for goods table and undistributed tab to appear
    await page.waitForSelector("[data-order-undistributed-tab='true']", { timeout: 10000 });
    const undistTabText = await page.locator("[data-order-undistributed-tab='true']").innerText();
    assert.match(undistTabText, /Нераспределённые/);
    assert.match(undistTabText, /2/);

    // Verify no clipped table headers on Goods tab (excluding absolute-positioned 4px column resizer handle)
    const clippedHeaders = await page.evaluate(() => {
      const ths = [...document.querySelectorAll("dialog.repair-order #repair-order-goods thead th")];
      return ths.filter((th) => {
        if (th.offsetWidth <= 0) return false;
        const resizer = th.querySelector(".ro-col-resizer");
        const allowance = resizer ? 6 : 1;
        return th.scrollWidth > th.clientWidth + allowance;
      }).map((th) => th.textContent?.trim());
    });
    assert.deepEqual(clippedHeaders, [], `Clipped headers on Goods tab: ${clippedHeaders.join(", ")}`);

    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true });
      await page.screenshot({ path: join(screenshotDir, "goods-pc.png") });
    }

    // Clicking "Провести" while undistributed goods exist must NOT send HTTP request to 1C
    // and must immediately switch to the "Нераспределённые" tab
    await page.click("[data-order-pc-save='post']");
    await page.waitForSelector("#repair-order-undistributed:not([hidden])", { timeout: 5000 });
    assert.equal(applyCalls.length, 0, "Should block posting client-side without calling 1C");

    // Verify quick mechanic chips include responsible and work performer
    await page.waitForSelector(`[data-order-assign-all-performer="${perfChassisId}"]`, { timeout: 5000 });
    await page.waitForSelector(`[data-order-assign-all-performer="${perfElectricId}"]`, { timeout: 5000 });

    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true });
      await page.screenshot({ path: join(screenshotDir, "undistributed-pc.png") });
    }

    // Verify NO row selection checkboxes are shown in PC UI Kit mode (1C standard: click selects row, dblclick edits cell)
    assert.equal(await page.locator("#repair-order-goods input[data-order-committed-check]").count(), 0, "PC Goods table must not render separate row selection checkboxes");
    assert.equal(await page.locator("#repair-order-undistributed input[data-order-undistributed-check]").count(), 0, "PC Undistributed table must not render separate row selection checkboxes");

    // Click ONLY the first undistributed row -> selects it in 1C style and switches bar to selective mode ("Назначить выбранным (1)")
    await page.locator("#repair-order-undistributed tbody tr").first().locator("th.repair-order-line-name").click();
    await page.waitForFunction(
      () => document.querySelector(".repair-order-undistributed__chips-label")?.textContent?.includes("Назначить выбранным (1)"),
      { timeout: 5000 },
    );
    assert.equal(await page.locator("[data-order-assign-selected-btn='true']").isVisible(), true);
    assert.match(await page.locator("[data-order-assign-selected-btn='true']").innerText(), /Назначить выбранным \(1\)/);

    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true });
      await page.screenshot({ path: join(screenshotDir, "undistributed-selected-pc.png") });
    }

    // Assign ONLY the 1 selected row via 1-click chip (Иванов Электрик) -> 2nd row must still remain undistributed!
    await page.click(`[data-order-assign-all-performer="${perfElectricId}"]`);

    // Tab counter should drop from 2 to 1 (only row3 left undistributed), and label resets to "Назначить всем:"
    await page.waitForFunction(
      () => document.querySelector("[data-order-undistributed-tab='true']")?.textContent?.includes("1"),
      { timeout: 5000 },
    );
    assert.match(await page.locator(".repair-order-undistributed__chips-label").innerText(), /Назначить всем:/);

    // Verify double-click on "Механик" cell in PC Undistributed opens inline combobox (and Escape cancels cleanly)
    const perfCellUndist = page.locator("#repair-order-undistributed tbody tr").first().locator("td[data-dg-edit-cell='performer']");
    await perfCellUndist.dblclick();
    await page.waitForSelector("#repair-order-undistributed td.dg-cell-editing .order-performer-combo__input", { timeout: 3000 });
    await page.keyboard.press("Escape");
    await page.waitForSelector("#repair-order-undistributed td.dg-cell-editing", { state: "detached", timeout: 3000 });

    // "Записать" (without posting) MUST succeed even though 1 row is still undistributed
    await page.click("[data-order-pc-save='write']");
    await page.waitForFunction(
      () => document.querySelector(".dg-ro-banner")?.textContent?.includes("Записано") || document.querySelector("[data-order-pc-save='write']")?.disabled,
      { timeout: 10000 },
    );
    assert.equal(applyCalls.length, 1, "Write without posting should call 1C once");
    assert.equal(applyCalls[0].post, false, "Write button must send post=false");
    assert.equal(applyCalls[0].updateItems.length, 1);
    assert.equal(applyCalls[0].updateItems[0].rowId, row2Id);
    assert.equal(applyCalls[0].updateItems[0].performerId, perfElectricId);

    // Trying to post while 1 undistributed row remains must still block client-side
    await page.click("[data-order-pc-save='post']");
    await page.waitForSelector("#repair-order-undistributed:not([hidden])", { timeout: 5000 });
    assert.equal(applyCalls.length, 1, "Should still block posting while 1 row is undistributed");

    // 1-click assign remaining undistributed row (with nothing checked -> assigns to all remaining) to Петров Ходовщик
    await page.click(`[data-order-assign-all-performer="${perfChassisId}"]`);

    // Tab should disappear once 0 undistributed remain, and view switches back to Goods
    await page.waitForSelector("[data-order-undistributed-tab='true']", { state: "detached", timeout: 5000 });
    await page.waitForSelector("#repair-order-goods:not([hidden])", { timeout: 5000 });

    // Now posting MUST succeed and send updateItems with performerId for row3
    await page.click("[data-order-pc-save='post']");
    await page.waitForFunction(
      () => document.querySelector(".dg-ro-banner")?.textContent?.includes("провед") || document.querySelector("[data-order-pc-save='post']")?.disabled,
      { timeout: 10000 },
    );
    assert.equal(applyCalls.length, 2);
    const postCall = applyCalls[1];
    assert.equal(postCall.post, true);
    const postUpdates = postCall.updateItems ?? [];
    assert.equal(postUpdates.length, 1);
    assert.deepEqual(
      postUpdates.map((u) => [u.rowId, u.performerId]),
      [[row3Id, perfChassisId]],
    );

    // Verify editable PC cells use pointer cursor (not I-beam text cursor) and Shift+Click highlights ALL rows including even rows
    const committedGoods = page.locator("#repair-order-goods tr.order-committed-row");
    const editableCursor = await committedGoods.nth(0).locator("td[data-dg-edit-cell='price']").evaluate((el) => getComputedStyle(el).cursor);
    assert.equal(editableCursor, "pointer", "Non-editing PC table cell must show pointer cursor, not text cursor");

    // Shift+Click from row 0 to row 2 must highlight ALL 3 rows (including even row 1!) with #fde68a
    await committedGoods.nth(0).locator("th.repair-order-line-name").click();
    await committedGoods.nth(2).locator("th.repair-order-line-name").click({ modifiers: ["Shift"] });
    await page.mouse.move(0, 0);
    const shiftBgs = await committedGoods.evaluateAll((rows) => rows.map((r) => ({
      selected: r.classList.contains("is-selected"),
      bg: getComputedStyle(r.querySelector("th.repair-order-line-name")).backgroundColor,
    })));
    assert.deepEqual(shiftBgs, [
      { selected: true, bg: "rgb(253, 230, 138)" },
      { selected: true, bg: "rgb(253, 230, 138)" },
      { selected: true, bg: "rgb(253, 230, 138)" },
    ], "Shift+Click must highlight both odd and even rows in #fde68a");

    // Now select rows 1 and 2 via Click + Ctrl+Click, toggle interactive "Изменить" bar, and bulk reassign mechanic
    await committedGoods.nth(1).locator("th.repair-order-line-name").click();
    await committedGoods.nth(2).locator("th.repair-order-line-name").click({ modifiers: ["Control"] });
    assert.equal(await page.locator('[data-order-committed-bulk-bar="goods"]').count(), 0, "Selecting rows on PC must not auto-show bulk bar");
    await page.click('[data-order-batch-toggle="goods"]');
    const batchBar = page.locator(".dg-batch-bar");
    await batchBar.waitFor({ state: "visible" });
    const batchGeom = await page.evaluate(() => {
      const bar = document.querySelector(".dg-batch-bar");
      const firstTh = document.querySelector("#repair-order-goods thead th");
      return {
        barNoScroll: bar ? bar.scrollWidth <= bar.clientWidth + 2 : false,
        firstIsCheckbox: Boolean(firstTh?.classList.contains("dg-batch-check-col")),
      };
    });
    assert.equal(batchGeom.barNoScroll, true, "1C batch modify bar must fit cleanly without horizontal scrollbar");
    assert.equal(batchGeom.firstIsCheckbox, true, "Batch checkbox column must always be leftmost");
    assert.equal(await page.locator('#repair-order-goods input[data-dg-batch-row-key]:checked').count(), 2, "Opening Изменить pre-checks currently selected rows");
    // Toggling Изменить again hides the bar and checkboxes
    await page.click('[data-order-batch-toggle="goods"]');
    assert.equal(await batchBar.count(), 0, "Clicking Изменить again must hide batch bar");
    assert.equal(await page.locator('#repair-order-goods input[data-dg-batch-row-key]').count(), 0, "Closing Изменить must remove row checkboxes");
    // Open Изменить again, pick mechanic by text, and execute
    await page.click('[data-order-batch-toggle="goods"]');
    await batchBar.waitFor({ state: "visible" });
    const bulkPerfInput = batchBar.locator(".order-performer-combo__input");
    await bulkPerfInput.click();
    await bulkPerfInput.fill("Сидоров");
    await page.locator(".order-performer-combo__option", { hasText: "Сидоров Моторист" }).first().click();
    await batchBar.locator('[data-dg-batch-execute="true"]').click();
    assert.equal(await batchBar.isVisible(), true, "Executing batch action keeps batch mode open until user closes it");
    await batchBar.locator('[data-dg-batch-cancel="true"]').click();
    assert.equal(await batchBar.count(), 0, "Clicking Отмена closes batch mode");
    await page.click("[data-order-pc-save='post']");
    await page.waitForFunction(
      () => document.querySelector("[data-order-pc-save='post']")?.disabled,
      { timeout: 10000 },
    );
    assert.equal(applyCalls.length, 3);
    assert.deepEqual(
      (applyCalls[2].updateItems ?? []).map((u) => [u.rowId, u.performerId]).sort(),
      [[row2Id, perfEngineId], [row3Id, perfEngineId]].sort(),
    );

    // Close PC dialog cleanly so document lock is released before tablet/mobile checks
    await page.click(".dg-ro-close-btn");
    await page.waitForSelector("dialog.repair-order[open]", { state: "detached", timeout: 5000 }).catch(() => {});
    await context.close();

    // Check tablet (960x600) and mobile (390x844) viewports with an undistributed row — zero horizontal overflow
    workOrderDetails.goods[1].performer = "";
    workOrderDetails.goods[1].performerId = "";
    for (const [label, viewport] of [["tablet", { width: 960, height: 600 }], ["mobile", { width: 390, height: 844 }]]) {
      const vpContext = await browser.newContext({ viewport });
      await vpContext.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"));
      const vpPage = await vpContext.newPage();
      vpPage.on("pageerror", (err) => pageErrors.push(`${label}: ${err.message}`));
      await vpPage.goto(origin, { waitUntil: "domcontentloaded" });
      await vpPage.fill("#auth-fio", "Администратор");
      await vpPage.fill("#auth-password", "test-admin-password");
      await vpPage.click("#auth-login-button");
      const repairsNav = vpPage.locator("#app-nav-repairs, [data-function='repairs'], button:has-text('Заказ-наряды')").first();
      await repairsNav.waitFor({ state: "visible", timeout: 10000 });
      await repairsNav.click();
      const rowSel = `tr[data-repair-document-id="${workOrderId}"] .repair-order-link`;
      await vpPage.waitForSelector(rowSel, { timeout: 10000 });
      await vpPage.locator(rowSel).first().click();
      await vpPage.waitForSelector("#repair-order-undistributed-tab:not([hidden])", { timeout: 10000 });
      await vpPage.click("#repair-order-undistributed-tab");
      await vpPage.waitForSelector("#repair-order-undistributed:not([hidden])", { timeout: 5000 });
      await vpPage.waitForSelector("#repair-order-undistributed tbody tr", { timeout: 5000 });
      const overflow = await vpPage.evaluate(() => {
        const doc = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const dlg = document.querySelector("dialog.repair-order[open]");
        return { doc, dlg: dlg ? dlg.scrollWidth - dlg.clientWidth : 0 };
      });
      assert.ok(overflow.doc <= 2, `${label} document horizontal overflow: ${overflow.doc}px`);
      assert.ok(overflow.dlg <= 2, `${label} dialog horizontal overflow: ${overflow.dlg}px`);
      if (screenshotDir) {
        await vpPage.screenshot({ path: join(screenshotDir, `undistributed-${label}.png`) });
      }
      await vpPage.click("dialog.repair-order[open] .repair-order-close", { timeout: 2000 }).catch(() => {});
      await vpPage.waitForSelector("dialog.repair-order[open]", { state: "detached", timeout: 2000 }).catch(() => {});
      await vpContext.close();
    }

    // Verify customer with "Не в валовой прибыли" restriction (excludeFromGrossProfit: true)
    // never asks for goods mechanic even when rows have empty performer
    workOrderDetails.excludeFromGrossProfit = true;
    workOrderDetails.requireGoodsPerformer = false;
    workOrderDetails.goods[1].performer = "";
    workOrderDetails.goods[1].performerId = "";
    const exemptCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const exemptPage = await exemptCtx.newPage();
    exemptPage.on("pageerror", (err) => pageErrors.push(`exempt: ${err.message}`));
    await exemptPage.goto(origin, { waitUntil: "domcontentloaded" });
    await exemptPage.fill("#auth-fio", "Администратор");
    await exemptPage.fill("#auth-password", "test-admin-password");
    await exemptPage.click("#auth-login-button");
    await exemptPage.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
    await exemptPage.locator('#dw-flyout-grid [data-dw-catalog-id="fn:repairs"]').click();
    const exemptRow = exemptPage.locator(`#repairs-pc-mount tbody tr.dg-row[data-repair-document-id="${workOrderId}"]`);
    await exemptRow.waitFor({ state: "visible", timeout: 10000 });
    await exemptRow.dblclick();
    await exemptPage.waitForSelector("dialog.repair-order[open] #repair-order-goods tbody tr", { timeout: 10000 });
    assert.equal(await exemptPage.locator("[data-order-undistributed-tab='true']").count(), 0, "Exempt customer must not show Undistributed tab");
    assert.equal(await exemptPage.locator(".repair-order-undistributed-notice").count(), 0, "Exempt customer must not show undistributed notice");
    assert.equal(await exemptPage.locator(".order-performer-unassigned").count(), 0, "Exempt customer must not show 'Не распределён' badges");
    await exemptCtx.close();

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    stopWorkers = true;
    await browser?.close().catch(() => {});
    server.close();
    server.closeAllConnections?.();
    await Promise.allSettled([repairsWorkerLoop, stockWorkerLoop]);
    process.env.GARAGE_DB_PATH = previous[0] ?? "";
    process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1] ?? "";
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});
