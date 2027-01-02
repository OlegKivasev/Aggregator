import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integrationSecret = "repair-goods-columns-e2e-secret-32b";

test("admin configures position goods columns and archive access; enforced on desktop, tablet, and mobile", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-goods-cols-e2e-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  let stopWorker = false;
  let workerLoop;
  const archiveApiHits = [];

  try {
    await new Promise((res, rej) => {
      server.once("error", rej);
      server.listen(0, "127.0.0.1", res);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const secretHeaders = { Authorization: `Bearer ${integrationSecret}`, "Content-Type": "application/json" };

    assert.equal((await fetch(`${origin}/api/integration/1c/repairs/statuses`, {
      method: "PUT",
      headers: secretHeaders,
      body: JSON.stringify({ statuses: ["В работе", "Готов к проверке", "Завершен"] }),
    })).status, 200);

    const docId = randomUUID();
    const productId = randomUUID();
    const cardState = {
      documentId: docId,
      number: "ЗН-000777",
      date: "2026-12-19T11:20:00",
      vehicleName: "Kia Rio | В777ОР163",
      status: "В работе",
      responsibleFio: "Механик Тестовый",
      goodsReadiness: { totalPositions: 2, availablePositions: 2 },
      paymentStatus: "payment_required",
      amountDue: 7200,
      total: 7200,
    };
    assert.equal((await fetch(`${origin}/api/integration/1c/repairs`, {
      method: "POST",
      headers: secretHeaders,
      body: JSON.stringify(cardState),
    })).status, 200);

    const adminLoginRes = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminCookie = adminLoginRes.headers.get("set-cookie").split(";")[0];
    const { token } = await (await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: "{}",
    })).json();
    const workerHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const detailsSnapshot = () => ({
      customer: "Сидоров Иван Петрович",
      contract: "Kia Rio | В777ОР163",
      mileage: 64200,
      vin: "Z94C241BBMR123456",
      keySlot: 4,
      cashPayment: true,
      total: 7200,
      cashTotal: 7200,
      cardTotal: 7200,
      paidAmount: 0,
      discountAmount: 0,
      discountPercent: 0,
      goods: [
        {
          rowId: randomUUID(),
          lineNumber: 1,
          productId,
          name: "Масло моторное 5W-40 4л",
          article: "OIL-5W40-4L",
          quantity: 1,
          price: 4200,
          total: 4200,
          discountPercent: 0,
          discountAmount: 0,
          stock: 19,
          stockDetails: { original: 19, replacements: [] },
          stockColor: "#16a34a",
          original: 3,
          replacement: 0,
          returnDays: 4,
          seller: "Кладовщик Иванов",
          performer: "Механик Тестовый",
          addedAt: "2026-12-19T11:25:00",
          noWriteOff: true,
          noAccounting: false,
        },
        {
          rowId: randomUUID(),
          lineNumber: 2,
          productId: randomUUID(),
          name: "Фильтр воздушный Kia Rio",
          article: "28113-H8100",
          quantity: 1,
          price: 1200,
          total: 1200,
          discountPercent: 0,
          discountAmount: 0,
          stock: 8,
          original: 0,
          replacement: 0,
          returnDays: null,
          seller: "Кладовщик Иванов",
          performer: "Механик Тестовый",
          addedAt: "2026-12-19T11:26:00",
          noWriteOff: false,
          noAccounting: true,
        },
      ],
      work: [
        {
          rowId: randomUUID(),
          lineNumber: 1,
          name: "Замена масла и фильтра",
          performer: "Механик Тестовый",
          price: 1800,
          hours: 1,
          multiplier: 1,
          total: 1800,
          seller: "Мастер",
        },
      ],
    });

    workerLoop = (async () => {
      const refreshPoll = (async () => {
        while (!stopWorker) {
          try {
            const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: secretHeaders });
            if (!res.ok) continue;
            const { request: job } = await res.json();
            if (!job) continue;
            await fetch(`${origin}/api/integration/1c/repairs/refresh/results`, {
              method: "POST",
              headers: secretHeaders,
              body: JSON.stringify({
                requestId: job.id,
                leaseId: job.leaseId,
                status: "success",
                repairs: [cardState],
                removedDocumentIds: [],
                ...(job.includeDetails ? { details: detailsSnapshot() } : {}),
              }),
            });
          } catch {
            if (stopWorker) break;
          }
        }
      })();
      const stockPoll = (async () => {
        while (!stopWorker) {
          try {
            const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=46&waitSeconds=1`, { headers: workerHeaders });
            if (!res.ok) continue;
            const { request: job } = await res.json();
            if (!job) continue;
            if (job.options?.orderEdit?.action === "openOrders") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: { view: "openOrders", items: [], hasMore: false, totalCount: 0 },
                }),
              });
            } else if (job.options?.orderEdit?.action === "searchCatalog") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: {
                    view: "searchCatalog",
                    itemType: job.options.orderEdit.itemType || "goods",
                    items: [{
                      id: productId,
                      name: "Свеча зажигания NGK",
                      article: "NGK-123",
                      brand: "NGK",
                      itemType: "goods",
                      stock: 25,
                      price: 650,
                    }],
                  },
                }),
              });
            } else if (job.options?.orderEdit?.action === "listPerformers") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: { view: "listPerformers", items: [{ id: randomUUID(), name: "Механик Тестовый" }] },
                }),
              });
            } else if (job.options?.customers?.view === "archiveOrders") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  customers: { view: "archiveOrders", items: [], hasMore: false, offset: 0, limit: 20, totalCount: 0 },
                }),
              });
            }
          } catch {
            if (stopWorker) break;
          }
        }
      })();
      await Promise.all([refreshPoll, stockPoll]);
    })();

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.startsWith("/api/repairs/archive")) {
        archiveApiHits.push(req.url());
      }
    });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });

    const login = async (fio, password) => {
      const res = await context.request.post(`${origin}/api/auth/login`, { data: { fio, password } });
      assert.equal(res.status(), 200);
    };

    // 1. Admin opens Positions dialog and creates "Механик без склада"
    await login("Администратор", "admin-pass-123");
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-users").click();
    await page.locator("#user-positions-open").click();
    const posDialog = page.locator("#user-positions-dialog[open]");
    await posDialog.waitFor();
    await posDialog.locator("#user-positions-add").click();
    await posDialog.locator('input[name="name"]').fill("Механик без склада");
    await posDialog.locator("#user-position-tab-repairs").click();

    // New position defaults: archive OFF, all goods columns ON
    assert.equal(await posDialog.locator('input[name="canViewArchive"]').isChecked(), false);
    assert.equal(await posDialog.locator('input[name="goodsColStock"]').isChecked(), true);
    assert.equal(await posDialog.locator('input[name="goodsColNoWriteOff"]').isChecked(), true);
    assert.equal(await posDialog.locator('input[name="goodsColNoAccounting"]').isChecked(), true);

    await posDialog.locator('input[name="canAddOrderDrafts"]').check();
    await posDialog.locator('input[name="goodsColStock"]').uncheck();
    await posDialog.locator('input[name="goodsColNoWriteOff"]').uncheck();
    await posDialog.locator('input[name="goodsColNoAccounting"]').uncheck();

    const noteText = await posDialog.locator("#user-position-goods-columns-note").textContent();
    assert.match(noteText ?? "", /Остаток.*Не списывать.*Не учитывать/);

    if (process.env.SCREENSHOT_DIR) {
      await posDialog.locator("#user-position-goods-columns-box").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, "01-positions-goods-columns-desktop.png") });
    }

    await posDialog.getByRole("button", { name: "Сохранить" }).click();
    await posDialog.getByText("Архив скрыт").waitFor();
    await posDialog.getByText("Скрыты столбцы: Остаток, Не списывать, Не учитывать").waitFor();
    await posDialog.getByRole("button", { name: "Закрыть должности" }).click();

    const { positions } = await (await context.request.get(`${origin}/api/users/positions`)).json();
    const pos = positions.find((p) => p.name === "Механик без склада");
    assert.ok(pos);
    assert.equal(pos.repairSettings.canViewArchive, false);
    assert.equal(pos.repairSettings.goodsColumns.stock, false);
    assert.equal(pos.repairSettings.goodsColumns.noWriteOff, false);
    assert.equal(pos.repairSettings.goodsColumns.noAccounting, false);
    assert.equal(pos.repairSettings.goodsColumns.price, true);

    assert.equal((await context.request.post(`${origin}/api/users`, {
      data: {
        fio: "Механик Тестовый",
        password: "emp-password-123",
        permissions: ["repairs"],
        positionId: pos.id,
      },
    })).status(), 201);

    // 2. Employee on DESKTOP (1440x900)
    await login("Механик Тестовый", "emp-password-123");
    await page.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "1"));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);

    // Archive button in PC journal is hidden
    const pcArchiveBtn = page.locator('.dg-repairs-mode-btn[data-pc-mode="archive"]');
    await page.locator('.dg-repairs-mode-btn[data-pc-mode="active"]').waitFor({ state: "visible" });
    assert.equal(await pcArchiveBtn.isVisible(), false, "PC Archive button must be hidden when canViewArchive is false");

    // Ctrl+K palette does not call /api/repairs/archive
    archiveApiHits.length = 0;
    await page.keyboard.press("Control+k");
    const paletteInput = page.locator("#dw-palette-input");
    if (await paletteInput.isVisible().catch(() => false)) {
      await paletteInput.fill("Kia Rio");
      await page.waitForTimeout(450);
      await page.keyboard.press("Escape");
    }
    assert.equal(archiveApiHits.length, 0, "palette must not query /api/repairs/archive when archive is disabled");

    // Open work order on desktop
    const pcRow = page.locator(".dg-repairs-journal tbody tr.dg-row").first();
    await pcRow.waitFor({ state: "visible" });
    await pcRow.dblclick();

    const goodsTable = page.locator("#repair-order-goods table.repair-order-table");
    await goodsTable.waitFor({ state: "visible" });
    const desktopHeaders = await goodsTable.locator("thead th").allTextContents();
    assert.ok(desktopHeaders.some((h) => h.includes("Наименование")));
    assert.ok(desktopHeaders.some((h) => h.includes("Кол-во")));
    assert.ok(desktopHeaders.some((h) => h.includes("Цена")));
    assert.ok(desktopHeaders.some((h) => h.includes("Сумма")));
    assert.equal(desktopHeaders.some((h) => h.includes("Остаток")), false, "stock header must be hidden on desktop");
    assert.equal(desktopHeaders.some((h) => h.includes("Не спис")), false, "noWriteOff header must be hidden on desktop");
    assert.equal(desktopHeaders.some((h) => h.includes("Не учит")), false, "noAccounting header must be hidden on desktop");
    assert.equal(await goodsTable.locator("td.repair-order-stock").count(), 0);
    assert.equal(await goodsTable.locator("td.doc-flag").count(), 0);

    // Personal column order dialog must NOT offer admin-hidden columns
    await page.locator('#repair-order-goods button[aria-label="Порядок колонок"]').click();
    const colDialog = page.locator("dialog.dg-col-order-dialog[open]");
    await colDialog.waitFor();
    const colDialogText = await colDialog.textContent();
    assert.equal(colDialogText?.includes("Остаток"), false, "employee must not be able to re-enable hidden stock column");
    assert.equal(colDialogText?.includes("Не списывать"), false);
    assert.equal(colDialogText?.includes("Не учитывать"), false);
    await colDialog.getByRole("button", { name: "Отмена" }).click();

    // Draft catalog search must not show stock pill ("Ост.: 25")
    await page.locator('#repair-order-goods [data-order-add-row="goods"]').click();
    const catalogInput = page.locator('#repair-order-goods input[data-order-row-search="goods"]').first();
    await catalogInput.waitFor({ state: "visible" });
    await catalogInput.fill("Свеча");
    const dropdownOption = page.locator(".order-composer__option").first();
    await dropdownOption.waitFor({ state: "visible" });
    const optionText = await dropdownOption.textContent();
    assert.match(optionText ?? "", /Свеча зажигания NGK/);
    assert.equal(optionText?.includes("Ост."), false, "catalog dropdown must not reveal stock when stock column is hidden");
    assert.equal(optionText?.includes("25"), false);

    if (process.env.SCREENSHOT_DIR) {
      await page.keyboard.press("Escape");
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, "02-work-order-hidden-cols-desktop.png") });
    }

    // 3. Employee on TABLET (960x600)
    await page.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"));
    await page.setViewportSize({ width: 960, height: 600 });
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);
    await page.locator("#repairs-rows .repair-order-link").first().waitFor({ state: "visible" });
    assert.equal(await page.locator('#repairs-mode-switch [data-repairs-mode="archive"]').isVisible(), false, "tablet archive tab must be hidden");
    await page.locator("#repairs-rows .repair-order-link").first().click();
    await goodsTable.waitFor({ state: "visible" });
    const tabletHeaders = await goodsTable.locator("thead th").allTextContents();
    assert.equal(tabletHeaders.some((h) => h.includes("Остаток")), false);
    assert.equal(tabletHeaders.some((h) => h.includes("Не спис")), false);
    assert.equal(tabletHeaders.some((h) => h.includes("Не учит")), false);
    const tabletOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(tabletOverflow <= 1, `tablet horizontal overflow: ${tabletOverflow}`);
    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, "03-work-order-hidden-cols-tablet.png") });
    }

    // 4. Employee on MOBILE (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);
    await page.locator("#repairs-rows .repair-order-link").first().waitFor({ state: "visible" });
    assert.equal(await page.locator('#repairs-mode-switch [data-repairs-mode="archive"]').isVisible(), false, "mobile archive tab must be hidden");
    await page.locator("#repairs-rows .repair-order-link").first().click();
    await goodsTable.waitFor({ state: "visible" });
    const mobileText = await goodsTable.textContent();
    assert.equal(mobileText?.includes("Остаток"), false);
    assert.equal(mobileText?.includes("Не списывать"), false);
    assert.equal(mobileText?.includes("Не учитывать"), false);
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(mobileOverflow <= 1, `mobile horizontal overflow: ${mobileOverflow}`);
    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, "04-work-order-hidden-cols-mobile.png") });
    }

    // 5. Admin enables Archive on the position -> employee now sees Archive tab
    await login("Администратор", "admin-pass-123");
    assert.equal((await context.request.patch(`${origin}/api/users/positions`, {
      data: { ...pos, repairSettings: { ...pos.repairSettings, canViewArchive: true } },
    })).status(), 200);
    await login("Механик Тестовый", "emp-password-123");
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);
    await page.locator('#repairs-mode-switch [data-repairs-mode="archive"]').waitFor({ state: "visible" });

    assert.deepEqual(pageErrors, [], "no uncaught JS errors");
    await context.close();
  } finally {
    stopWorker = true;
    if (browser) await browser.close();
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(dir, { recursive: true, force: true });
  }
});

test("own-goods mechanic banner + overall total, read-only skips lock warning, and position settings hide unused tabs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-own-goods-locks-pos-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  let stopWorker = false;
  let workerLoop;
  const lockPostHits = [];

  try {
    await new Promise((res, rej) => {
      server.once("error", rej);
      server.listen(0, "127.0.0.1", res);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const secretHeaders = { Authorization: `Bearer ${integrationSecret}`, "Content-Type": "application/json" };

    const adminLoginRes = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminCookie = adminLoginRes.headers.get("set-cookie").split(";")[0];

    // Create read-only mechanic position
    const posRes = await fetch(`${origin}/api/users/positions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        name: "Механик просмотр",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: false,
        canChangeRepairStatus: false,
        canAddOrderDrafts: false,
        repairSettings: {
          statuses: [],
          showStatus: false,
          showAssignee: false,
          canViewArchive: false,
          goodsColumns: {
            quantity: true, price: true, stock: false, incoming: false, returnDays: false,
            discount: false, noWriteOff: false, noAccounting: false, tax: false, total: true,
            performer: true, seller: false,
          },
        },
      }),
    });
    assert.equal(posRes.status, 201);
    const { position } = await posRes.json();

    // Assign employee with ONLY repairs tab enabled (NO markup tab!)
    assert.equal((await fetch(`${origin}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fio: "Белякин Сергей",
        password: "mech-password-123",
        permissions: ["repairs"],
        positionId: position.id,
      }),
    })).status, 201);

    const docId = randomUUID();
    const cardState = {
      documentId: docId,
      number: "ЗН-001234",
      date: "2026-12-19T14:00:00",
      vehicleName: "Hyundai Solaris | К123МН163",
      status: "В работе",
      responsibleFio: "Мусин Максим",
      goodsPerformers: ["Белякин Сергей", "Мусин Максим"],
      goodsReadiness: { totalPositions: 2, availablePositions: 2 },
      paymentStatus: "payment_required",
      amountDue: 15128,
      total: 15128,
    };
    assert.equal((await fetch(`${origin}/api/integration/1c/repairs`, {
      method: "POST",
      headers: secretHeaders,
      body: JSON.stringify(cardState),
    })).status, 200);

    // Hold an active document lock as Administrator so concurrent-open warning WOULD fire if read-only didn't skip locks!
    assert.equal((await fetch(`${origin}/api/document-locks/acquire`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ documentType: "workOrder", documentId: docId, tabId: "admin-session-1", editing: true }),
    })).status, 200);

    const detailsSnapshot = () => ({
      customer: "Петров Алексей",
      contract: "Hyundai Solaris | К123МН163",
      mileage: 95400,
      vin: "Z94CT41DBGR123456",
      keySlot: 9,
      cashPayment: true,
      total: 15128,
      cashTotal: 15128,
      cardTotal: 15128,
      paidAmount: 0,
      discountAmount: 0,
      discountPercent: 0,
      goods: [
        {
          rowId: randomUUID(), lineNumber: 1, productId: randomUUID(),
          name: "Тормозные колодки TRW", article: "GDB3548",
          stock: 10, quantity: 1, price: 4200, original: 0, replacement: 0,
          returnDays: null, discountPercent: 0, discountAmount: 0, total: 4200,
          seller: "Кладовщик", performer: "Белякин Сергей",
        },
        {
          rowId: randomUUID(), lineNumber: 2, productId: randomUUID(),
          name: "Масло моторное чужое 5л", article: "OIL-OTHER",
          stock: 20, quantity: 1, price: 7300, original: 0, replacement: 0,
          returnDays: null, discountPercent: 0, discountAmount: 0, total: 7300,
          seller: "Кладовщик", performer: "Мусин Максим",
        },
      ],
      work: [
        {
          rowId: randomUUID(), lineNumber: 1,
          name: "Замена масла ДВС", performer: "Мусин Максим",
          price: 3628, hours: 1, multiplier: 1, total: 3628, seller: "Мастер",
        },
      ],
    });

    workerLoop = (async () => {
      while (!stopWorker) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: secretHeaders });
          if (!res.ok) continue;
          const { request: job } = await res.json();
          if (!job) continue;
          await fetch(`${origin}/api/integration/1c/repairs/refresh/results`, {
            method: "POST",
            headers: secretHeaders,
            body: JSON.stringify({
              requestId: job.id,
              leaseId: job.leaseId,
              status: "success",
              repairs: [cardState],
              removedDocumentIds: [],
              ...(job.includeDetails ? { details: detailsSnapshot() } : {}),
            }),
          });
        } catch {
          if (stopWorker) break;
        }
      }
    })();

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.startsWith("/api/document-locks")) {
        lockPostHits.push(req.url());
      }
    });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });

    const login = async (fio, password) => {
      const res = await context.request.post(`${origin}/api/auth/login`, { data: { fio, password } });
      assert.equal(res.status(), 200);
    };

    // 1. Read-only mechanic opens work order on DESKTOP (1440x900)
    await login("Белякин Сергей", "mech-password-123");
    await page.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "1"));
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);

    const pcRow = page.locator(".dg-repairs-journal tbody tr.dg-row").first();
    await pcRow.waitFor({ state: "visible" });
    assert.match((await pcRow.textContent()) ?? "", /Ваши товары/);

    lockPostHits.length = 0;
    await pcRow.dblclick();

    const goodsTable = page.locator("#repair-order-goods table.repair-order-table");
    await goodsTable.waitFor({ state: "visible" });
    const banner = page.locator(".repair-order-own-goods-banner");
    await banner.waitFor({ state: "visible" });
    const bannerText = await banner.textContent();
    assert.match(bannerText ?? "", /Показаны только ваши товары \(1 из 2\)/);
    assert.match(bannerText ?? "", /Мусин Максим/);
    assert.match(bannerText ?? "", /Всего по З-Н/);

    const tableText = await goodsTable.textContent();
    assert.match(tableText ?? "", /Тормозные колодки TRW/);
    assert.equal(tableText?.includes("Масло моторное чужое"), false);

    const footerText = await page.locator("dialog.repair-order[open] > .repair-order-footer").textContent();
    assert.match(footerText ?? "", /Ваши товары/);
    assert.match(footerText ?? "", /4\s*200/);
    assert.match(footerText ?? "", /Всего по З-Н/);
    assert.match(footerText ?? "", /15\s*128/);

    // Read-only mechanic MUST NOT see lock banner and MUST make 0 POST /api/document-locks requests!
    assert.equal(await page.locator(".dg-doc-lock-banner").count(), 0, "read-only viewer must not see concurrent lock banner");
    assert.equal(lockPostHits.length, 0, "read-only viewer must not acquire document lock");

    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, "05-own-goods-no-lock-desktop.png") });
    }

    // 2. Read-only mechanic on MOBILE (390x844)
    await page.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);
    await page.locator("#repairs-rows .repairs-own-goods-pill").first().waitFor({ state: "visible" });
    await page.locator("#repairs-rows .repair-order-link").first().click();
    await banner.waitFor({ state: "visible" });
    assert.equal(await page.locator(".dg-doc-lock-banner").count(), 0);
    assert.equal(lockPostHits.length, 0);
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(mobileOverflow <= 1, `mobile overflow: ${mobileOverflow}`);
    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, "06-own-goods-no-lock-mobile.png") });
    }

    // 3. Admin opens Positions dialog -> "Механик просмотр" shows ONLY Заказ-наряды (NOT Проценка!)
    await login("Администратор", "admin-pass-123");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-users").click();
    await page.locator("#users-list .users-list__row").first().waitFor({ state: "visible" });
    await page.locator("#user-positions-open").click();

    const posDialog = page.locator("#user-positions-dialog[open]");
    await posDialog.waitFor();
    const posRow = posDialog.locator("#user-positions-list li", { hasText: "Механик просмотр" });
    await posRow.waitFor({ state: "visible" });
    const rowText = await posRow.textContent();
    assert.match(rowText ?? "", /Заказ-наряды:/);
    assert.equal(rowText?.includes("Проценка:"), false, "directory chip must hide Проценка when assigned employees don't have markup tab");

    await posRow.getByRole("button", { name: "Изменить" }).click();
    assert.equal(await posDialog.locator("#user-position-tab-pricing").isVisible(), false, "Проценка tab must be hidden");
    assert.equal(await posDialog.locator("#user-position-tab-money").isVisible(), false, "Деньги tab must be hidden");
    assert.equal(await posDialog.locator("#user-position-tab-daily-reports").isVisible(), false, "Ежедневные отчёты tab must be hidden");
    assert.equal(await posDialog.locator("#user-position-show-all-sections").count(), 0, "Show-all toggle must not exist");
    assert.equal(await posDialog.locator("#user-position-tab-repairs").isVisible(), true, "Заказ-наряды tab must be visible");
    assert.equal(await posDialog.locator("#user-position-tab-repairs").getAttribute("aria-selected"), "true");
    assert.equal(await posDialog.locator("#user-position-panel-repairs").isVisible(), true);

    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, "07-positions-filtered-tabs.png") });
    }
    await posDialog.locator('#user-position-permissions input[value="markup"]').check();
    assert.equal(await posDialog.locator("#user-position-tab-pricing").isVisible(), true, "checking Проценка reveals its settings tab");
    await posDialog.locator('#user-position-permissions input[value="markup"]').uncheck();
    assert.equal(await posDialog.locator("#user-position-tab-pricing").isVisible(), false, "unchecking Проценка immediately hides its settings tab");

    assert.deepEqual(pageErrors, [], "no uncaught JS errors");
    await context.close();
  } finally {
    stopWorker = true;
    if (browser) await browser.close();
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(dir, { recursive: true, force: true });
  }
});
