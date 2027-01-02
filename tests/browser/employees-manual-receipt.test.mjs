import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integration = "/api/integration/1c/nomenclature";
const password = "test-password";

const grpShop = randomUUID();
const grpMech = randomUUID();
const empMech1 = randomUUID();
const empMech2 = randomUUID();
const empShop1 = randomUUID();
const empInvalid = randomUUID();

function employeesFixture() {
  return {
    view: "employees",
    items: [
      {
        id: grpShop, parentId: "", isGroup: true, code: "0001", name: "Сотрудники магазина",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: null, salaryCurrency: "", position: "", hireDate: "", dismissDate: "", department: "", organization: "",
      },
      {
        id: grpMech, parentId: "", isGroup: true, code: "0002", name: "Автомеханики",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: null, salaryCurrency: "", position: "", hireDate: "", dismissDate: "", department: "", organization: "",
      },
      {
        id: empMech1, parentId: grpMech, isGroup: false, code: "0011", name: "Иванов Алексей",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: 45000, salaryCurrency: "руб.", position: "Автомеханик", hireDate: "2024-03-15", dismissDate: "",
        department: "Сервис", organization: "ООО Автосервис",
      },
      {
        id: empMech2, parentId: grpMech, isGroup: false, code: "0012", name: "Петров Дмитрий",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: 40000, salaryCurrency: "руб.", position: "Автомеханик", hireDate: "2025-01-10", dismissDate: "",
        department: "Сервис", organization: "ООО Автосервис",
      },
      {
        id: empShop1, parentId: grpShop, isGroup: false, code: "0021", name: "Соколова Елена",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: true,
        salary: 60000, salaryCurrency: "руб.", position: "Менеджер по продажам", hireDate: "2023-06-01", dismissDate: "",
        department: "Магазин", organization: "ООО Автосервис",
      },
      {
        id: empInvalid, parentId: grpMech, isGroup: false, code: "0099", name: "Уволенный Мастер",
        deletionMark: false, invalid: true, inArchive: false, isMainResponsible: false,
        salary: 35000, salaryCurrency: "руб.", position: "Автомеханик", hireDate: "2022-01-10", dismissDate: "2025-11-30",
        department: "Сервис", organization: "ООО Автосервис",
      },
    ],
  };
}

test("Seller role with Employees permission: position UI, sanitized list, blind manual receipt & work sheet (PC, tablet, phone)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-employees-receipt-e2e-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const server = createAggregatorServer({
    publicDir: resolve("src/frontend"),
    auth,
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const post = (url, data, headers = {}) => fetch(baseUrl + url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(data),
  });
  const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password }))
    .headers.get("set-cookie").split(";", 1)[0];
  const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
  const workerHeaders = { Authorization: `Bearer ${token}` };

  const initialPoll = await fetch(`${baseUrl}${integration}/requests?stock=57&waitSeconds=0`, { headers: workerHeaders });
  assert.equal(initialPoll.status, 200);

  const personnelRequests = [];
  let workerRunning = true;
  const workerLoop = (async () => {
    while (workerRunning) {
      try {
        const res = await fetch(`${baseUrl}${integration}/requests?stock=57&waitSeconds=1`, { headers: workerHeaders });
        if (!res.ok) break;
        const { request: job } = await res.json();
        const p = job?.options?.personnel;
        if (!p) continue;
        personnelRequests.push(p);
        if (p.view === "employees") {
          await post(`${integration}/stock-results`, {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            lastSortValue: null,
            personnel: employeesFixture(),
          }, workerHeaders);
        }
      } catch {
        if (!workerRunning) break;
        await new Promise((r) => setTimeout(r, 40));
      }
    }
  })();

  let browser;
  try {
    if (process.env.EMP_RECEIPT_SCREENSHOT_DIR) {
      await mkdir(process.env.EMP_RECEIPT_SCREENSHOT_DIR, { recursive: true });
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const pageErrors = [];

    // 1. Admin creates "Продавец-консультант" position via UI with ONLY "Сотрудники" enabled
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    adminPage.setDefaultTimeout(8000);
    await adminPage.route("**/*", (route) => (
      route.request().url().startsWith(baseUrl) ? route.continue() : route.abort()
    ));
    adminPage.on("pageerror", (err) => pageErrors.push(`admin: ${err.message}`));

    await adminPage.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await adminPage.fill("#auth-fio", "Администратор");
    await adminPage.fill("#auth-password", password);
    await adminPage.click("#auth-login-button");
    await adminPage.locator("#dw-sections-nav").waitFor({ state: "visible" });

    // Open Settings -> Users & Positions
    await adminPage.locator("#settings-toggle").click();
    await adminPage.locator("#settings-drawer").waitFor({ state: "visible" });
    await adminPage.locator("#settings-tab-users").click();
    await adminPage.locator("#user-positions-open").waitFor({ state: "visible" });
    await adminPage.locator("#user-positions-open").click();
    await adminPage.locator("#user-positions-add").waitFor({ state: "visible" });
    await adminPage.locator("#user-positions-add").click();

    await adminPage.locator('#user-positions-form input[name="name"]').fill("Продавец-консультант");
    await adminPage.locator('#user-position-permissions input[name="positionPerm"][value="sales"]').check();
    await adminPage.locator('#user-position-permissions input[name="positionEmployees"]').check();

    // Auto-checked both sub-toggles and switched to Employees settings panel
    assert.equal(await adminPage.locator('#user-position-panel-employees').isVisible(), true);
    assert.equal(await adminPage.locator('#user-positions-form input[name="employeesCanView"]').isChecked(), true);
    assert.equal(await adminPage.locator('#user-positions-form input[name="employeesCanIssuePayoutReceipt"]').isChecked(), true);
    assert.equal(await adminPage.locator('#user-positions-form input[name="employeesCanPrintWorkSheet"]').isChecked(), true);
    assert.equal((await adminPage.locator("#user-position-badge-employees").innerText()).trim(), "Полный");

    if (process.env.EMP_RECEIPT_SCREENSHOT_DIR) {
      await adminPage.screenshot({ path: join(process.env.EMP_RECEIPT_SCREENSHOT_DIR, "01-position-settings.png") });
    }

    await adminPage.locator('#user-positions-form button[type="submit"]').click();
    await adminPage.locator("#user-positions-list").waitFor({ state: "visible" });
    assert.match(await adminPage.locator("#user-positions-list").innerText(), /Продавец-консультант/);
    assert.match(await adminPage.locator("#user-positions-list").innerText(), /Сотрудники: без окладов \(квитанция, листок работ\)/);

    // Create seller user assigned to this position via API using admin session
    const createdPos = await adminPage.evaluate(async () => {
      const res = await fetch("/api/users/positions");
      const data = await res.json();
      return data.positions.find((p) => p.name === "Продавец-консультант");
    });
    assert.ok(createdPos?.id);
    const createUserStatus = await adminPage.evaluate(async ({ posId, pass }) => {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fio: "Продавец Анна", password: pass, permissions: [], positionId: posId }),
      });
      return res.status;
    }, { posId: createdPos.id, pass: password });
    assert.equal(createUserStatus, 201);
    await adminCtx.close();

    // 2. Log in as Seller on PC (1440x900)
    const sellerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await sellerCtx.newPage();
    page.setDefaultTimeout(8000);
    await page.route("**/*", (route) => (
      route.request().url().startsWith(baseUrl) ? route.continue() : route.abort()
    ));
    page.on("pageerror", (err) => pageErrors.push(`seller: ${err.message}`));

    let employeesApiPayload = null;
    page.on("response", async (res) => {
      if (new URL(res.url()).pathname === "/api/personnel/employees" && res.status() === 200) {
        employeesApiPayload = await res.json().catch(() => null);
      }
    });

    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.fill("#auth-fio", "Продавец Анна");
    await page.fill("#auth-password", password);
    await page.click("#auth-login-button");
    await page.locator("#dw-sections-nav").waitFor({ state: "visible" });

    // Open Company group in sidebar -> ONLY "Сотрудники" is visible (no Salary, no Gross Profit, no Daily Reports)
    await page.locator('#dw-sections-nav [data-dw-section-id="company"]').click();
    await page.locator("#dw-flyout-grid").waitFor({ state: "visible" });
    const flyoutText = await page.locator("#dw-flyout-grid").innerText();
    assert.match(flyoutText, /Сотрудники/);
    assert.doesNotMatch(flyoutText, /Заработная плата/);
    assert.doesNotMatch(flyoutText, /Валовая прибыль/);
    assert.doesNotMatch(flyoutText, /Ежедневные отчёты/);

    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:employees"]').click();
    const empTable = page.locator("#employees-function .emp-table");
    await empTable.waitFor({ state: "visible" });
    await page.locator(`#employees-function tr[data-row-id="${grpMech}"]`).waitFor({ state: "visible" });

    // Verify server response stripped salaries & hire/dismiss dates
    assert.ok(employeesApiPayload?.items?.length > 0);
    for (const item of employeesApiPayload.items) {
      assert.equal(item.salary, null);
      assert.equal(item.salaryCurrency, "");
      assert.equal(item.hireDate, "");
      assert.equal(item.dismissDate, "");
    }

    // Verify ONLY 2 columns in table (Наименование, Должность), zero clipped headers, white toolbar
    const tableChecks = await page.evaluate(() => {
      const ths = [...document.querySelectorAll("#employees-function .emp-table thead th")];
      const headers = ths.map((th) => th.textContent.replace(/[▲▼]/g, "").trim());
      const clippedHeaders = ths
        .map((th) => {
          const btn = th.querySelector(".dg-th-sort-btn") || th;
          return { text: th.textContent.replace(/[▲▼]/g, "").trim(), sw: btn.scrollWidth, cw: btn.clientWidth };
        })
        .filter((x) => x.sw > x.cw + 1);
      const toolbarBg = getComputedStyle(document.querySelector("#employees-function .emp-toolbar")).backgroundColor;
      const bodyText = document.querySelector("#employees-function").innerText;
      const inputsCount = document.querySelectorAll("#employees-function .emp-table tbody input").length;
      return { headers, clippedHeaders, toolbarBg, bodyText, inputsCount };
    });
    assert.deepEqual(tableChecks.headers, ["Наименование", "Должность"]);
    assert.deepEqual(tableChecks.clippedHeaders, []);
    assert.equal(tableChecks.toolbarBg, "rgb(255, 255, 255)");
    assert.equal(tableChecks.inputsCount, 0);
    assert.doesNotMatch(tableChecks.bodyText, /45\s?000|60\s?000|Оклад|Дата приема|Дата увольнения/);

    // Expand Автомеханики and select Иванов Алексей -> verify UI Kit row styles & both buttons appear
    await page.locator(`#employees-function tr[data-row-id="${grpMech}"] .emp-tree-toggle`).click();
    const ivanovRow = page.locator(`#employees-function tr[data-row-id="${empMech1}"]`);
    await ivanovRow.waitFor({ state: "visible" });
    await ivanovRow.click();

    const rowStyles = await ivanovRow.evaluate((tr) => {
      const cs = getComputedStyle(tr);
      const tdCs = getComputedStyle(tr.querySelector("td"));
      return {
        hasDgRow: tr.classList.contains("dg-row"),
        isSelected: tr.classList.contains("is-selected"),
        cursor: cs.cursor,
        tdBg: tdCs.backgroundColor,
      };
    });
    assert.equal(rowStyles.hasDgRow, true);
    assert.equal(rowStyles.isSelected, true);
    assert.equal(rowStyles.cursor, "pointer");
    assert.ok(
      rowStyles.tdBg === "rgb(253, 230, 138)" || rowStyles.tdBg === "rgb(252, 211, 77)",
      `Expected UI Kit yellow selected row bg, got ${rowStyles.tdBg}`,
    );

    assert.equal(await page.locator("#employees-receipt-btn").isVisible(), true);
    assert.equal(await page.locator("#employees-worksheet-btn").isVisible(), true);

    // Verify right-click context menu on Иванов Алексей
    await ivanovRow.click({ button: "right" });
    const ctxMenu = page.locator(".dg-ctx-menu:not([hidden])");
    await ctxMenu.waitFor({ state: "visible" });
    const ctxText = await ctxMenu.innerText();
    assert.match(ctxText, /Выписать квитанцию о выдаче/);
    assert.match(ctxText, /Листок работ/);
    await page.keyboard.press("Escape");
    await ctxMenu.waitFor({ state: "hidden" });

    if (process.env.EMP_RECEIPT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.EMP_RECEIPT_SCREENSHOT_DIR, "02-seller-employees-pc.png") });
    }

    // 3. Issue blind payout receipt: 0 network calls to server or 1C!
    const reqsBeforeReceipt = personnelRequests.length;
    let apiCallsDuringReceipt = 0;
    const apiWatcher = (request) => {
      if (new URL(request.url()).pathname.startsWith("/api/")) apiCallsDuringReceipt += 1;
    };
    page.on("request", apiWatcher);

    await page.locator("#employees-receipt-btn").click();
    const manualDialog = page.locator("#employee-manual-receipt-dialog");
    await manualDialog.waitFor({ state: "visible" });
    const manualDialogText = await manualDialog.innerText();
    assert.match(manualDialogText, /Иванов Алексей/);
    assert.doesNotMatch(manualDialogText, /Начислено|Доступно к выдаче|Переплата|Остаток|45\s?000/);

    await page.locator("#employee-manual-receipt-amount").fill("12500");
    await page.locator("#employee-manual-receipt-comment").fill("Аванс наличными");

    if (process.env.EMP_RECEIPT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.EMP_RECEIPT_SCREENSHOT_DIR, "03-manual-receipt-input-pc.png") });
    }

    await page.locator("#employee-manual-receipt-submit").click();
    await manualDialog.waitFor({ state: "hidden" });

    const receiptDialog = page.locator("#salary-receipt-dialog");
    await receiptDialog.waitFor({ state: "visible" });
    const receiptFrame = page.frameLocator("#salary-receipt-preview-frame");
    await receiptFrame.locator(".copy").first().waitFor({ state: "visible" });

    const receiptText = await receiptFrame.locator("body").innerText();
    assert.match(receiptText, /Иванов Алексей/);
    assert.match(receiptText, /Автомеханик/);
    assert.match(receiptText, /ООО Автосервис/);
    assert.match(receiptText, /Аванс наличными/);
    assert.match(receiptText, /12\s?500,00\s?₽/);
    assert.match(receiptText, /Двенадцать тысяч пятьсот рублей 00 копеек/);
    assert.match(receiptText, /Продавец Анна/);
    assert.doesNotMatch(receiptText, /Начислено за период|Остаток к выдаче|Переплата|Расход из кассы|45\s?000/);

    if (process.env.EMP_RECEIPT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.EMP_RECEIPT_SCREENSHOT_DIR, "04-manual-receipt-preview-pc.png") });
    }

    // Toggle + Экземпляр сотрудника
    await page.locator("#salary-receipt-include-employee-copy").check();
    await receiptFrame.locator(".copy--stub").waitFor({ state: "visible" });
    const bothText = await receiptFrame.locator("body").innerText();
    assert.match(bothText, /Квитанция о выдаче/i);
    assert.doesNotMatch(bothText, /Расчётный листок/i);
    await page.locator("#salary-receipt-close-btn").click();
    await receiptDialog.waitFor({ state: "hidden" });

    // 4. Open Work Sheet preview: still 0 network calls!
    await page.locator("#employees-worksheet-btn").click();
    const wsDialog = page.locator("#employee-worksheet-dialog");
    await wsDialog.waitFor({ state: "visible" });
    const wsFrame = page.frameLocator("#employee-worksheet-preview-frame");
    await wsFrame.locator(".work-table").waitFor({ state: "visible" });
    assert.match(await wsFrame.locator("body").innerText(), /Иванов Алексей/);
    await page.locator("#employee-worksheet-close-btn").click();
    await wsDialog.waitFor({ state: "hidden" });

    page.off("request", apiWatcher);
    assert.equal(personnelRequests.length, reqsBeforeReceipt, "0 1C calls for receipt & worksheet");
    assert.equal(apiCallsDuringReceipt, 0, "0 API calls for receipt & worksheet");

    // 5. Tablet (960x600) & Mobile (390x844) checks in compact mode
    await page.locator("#dw-mode-toggle").click();
    await page.setViewportSize({ width: 960, height: 600 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, "No tablet overflow");
    if (process.env.EMP_RECEIPT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.EMP_RECEIPT_SCREENSHOT_DIR, "05-seller-employees-tablet.png") });
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, "No phone overflow");
    const mobileTouchHeights = await page.evaluate(() => ({
      receiptH: document.querySelector("#employees-receipt-btn")?.getBoundingClientRect().height || 0,
      wsH: document.querySelector("#employees-worksheet-btn")?.getBoundingClientRect().height || 0,
    }));
    assert.ok(mobileTouchHeights.receiptH >= 38, `Expected mobile touch height >= 38, got ${mobileTouchHeights.receiptH}`);
    assert.ok(mobileTouchHeights.wsH >= 38, `Expected mobile touch height >= 38, got ${mobileTouchHeights.wsH}`);
    const mobileColsFit = await page.evaluate(() => {
      const host = document.querySelector("#employees-function .emp-scroll");
      const lastTh = document.querySelector("#employees-function .emp-table thead th:last-child");
      return Boolean(host && lastTh && lastTh.getBoundingClientRect().right <= host.getBoundingClientRect().right + 1);
    });
    assert.equal(mobileColsFit, true, "Both Name and Position columns fit cleanly on 390px phone without clipping");
    if (process.env.EMP_RECEIPT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.EMP_RECEIPT_SCREENSHOT_DIR, "06-seller-employees-mobile.png") });
    }

    // Open manual receipt dialog on mobile (390x844) -> verify 16px input font-size and 0 overflow
    await page.locator("#employees-receipt-btn").click();
    await manualDialog.waitFor({ state: "visible" });
    const mobileDialogCheck = await manualDialog.evaluate((dlg) => {
      const amtInput = dlg.querySelector("#employee-manual-receipt-amount");
      return {
        overflow: dlg.scrollWidth > dlg.clientWidth + 1,
        fontSize: parseFloat(getComputedStyle(amtInput).fontSize),
      };
    });
    assert.equal(mobileDialogCheck.overflow, false, "No overflow in mobile manual receipt dialog");
    assert.ok(mobileDialogCheck.fontSize >= 16, `Expected >= 16px mobile input font-size, got ${mobileDialogCheck.fontSize}`);
    if (process.env.EMP_RECEIPT_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.EMP_RECEIPT_SCREENSHOT_DIR, "07-manual-receipt-mobile.png") });
    }
    await page.locator("#employee-manual-receipt-close").click();
    await manualDialog.waitFor({ state: "hidden" });

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    await sellerCtx.close();

    workerRunning = false;
    await workerLoop;
  } finally {
    workerRunning = false;
    if (browser) await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
