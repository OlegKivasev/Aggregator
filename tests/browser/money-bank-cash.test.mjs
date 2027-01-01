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

const cashShopId = randomUUID();
const cashOlegId = randomUUID();
const bankSberId = randomUUID();
const authorOlegId = randomUUID();
const orgBrizId = randomUUID();
const opFromBuyerId = randomUUID();
const opSalaryId = randomUUID();

const doc1Id = randomUUID();
const doc2Id = randomUUID();
const doc3Id = randomUUID();
const doc4Id = randomUUID();
const doc5Id = randomUUID();
const doc6Id = randomUUID();

const ALL_DOCS = [
  {
    id: doc1Id,
    docType: "cashExpense",
    number: "00НФ-000001",
    date: "2027-01-01T16:56:00",
    posted: true,
    deletionMark: false,
    channelLabel: "Касса",
    direction: "expense",
    operationName: "Зарплата сотруднику",
    amount: -100,
    counterpartyName: "Захаров Павел Анатольевич",
    accountId: cashShopId,
    accountName: "Касса магазина (ИП КИВАСЁВ)",
    accountKind: "cash",
    authorId: authorOlegId,
    authorName: "Кивасёв Олег Владимирович",
    organizationId: orgBrizId,
    organizationName: "ООО «БРИЗ»",
    comment: "",
    purpose: "",
  },
  {
    id: doc2Id,
    docType: "bankReceipt",
    number: "00НФ-000112",
    date: "2027-01-01T16:51:00",
    posted: true,
    deletionMark: false,
    channelLabel: "Банк",
    direction: "receipt",
    operationName: "От покупателя",
    amount: 50000,
    counterpartyName: "«Верхне-Съезженское» ООО",
    accountId: bankSberId,
    accountName: "40802810354070001211, в 043601607 ПОВОЛЖСКИЙ БАНК ПАО СБЕРБАНК",
    accountKind: "bank",
    authorId: authorOlegId,
    authorName: "Кивасёв Олег Владимирович",
    organizationId: orgBrizId,
    organizationName: "ООО «БРИЗ»",
    comment: "",
    purpose: "Оплата по счёту",
  },
  {
    id: doc3Id,
    docType: "bankReceipt",
    number: "00НФ-000111",
    date: "2027-01-01T16:23:00",
    posted: true,
    deletionMark: false,
    channelLabel: "Банк",
    direction: "receipt",
    operationName: "От покупателя",
    amount: 9666,
    counterpartyName: "«Азия-Авто» ООО",
    accountId: bankSberId,
    accountName: "40802810354070001211, в 043601607 ПОВОЛЖСКИЙ БАНК ПАО СБЕРБАНК",
    accountKind: "bank",
    authorId: authorOlegId,
    authorName: "Кивасёв Олег Владимирович",
    organizationId: orgBrizId,
    organizationName: "ООО «БРИЗ»",
    comment: "",
    purpose: "",
  },
  {
    id: doc4Id,
    docType: "cashReceipt",
    number: "00НФ-000099",
    date: "2026-12-30T18:10:00",
    posted: true,
    deletionMark: false,
    channelLabel: "Касса",
    direction: "receipt",
    operationName: "От покупателя",
    amount: 750,
    counterpartyName: "Mitsubishi Lancer 10 | T828BO163",
    accountId: cashShopId,
    accountName: "Касса магазина (ИП КИВАСЁВ)",
    accountKind: "cash",
    authorId: authorOlegId,
    authorName: "Кивасёв Олег Владимирович",
    organizationId: orgBrizId,
    organizationName: "ООО «БРИЗ»",
    comment: "",
    purpose: "",
  },
  {
    id: doc5Id,
    docType: "transfer",
    number: "00НФ-000044",
    date: "2026-12-30T15:00:00",
    posted: true,
    deletionMark: false,
    channelLabel: "Касса/Касса",
    direction: "transfer",
    operationName: "",
    amount: 50000,
    counterpartyName: "Касса магазина (ИП КИВАСЁВ)",
    accountId: cashOlegId,
    accountName: "Касса Олега",
    accountKind: "cash",
    authorId: authorOlegId,
    authorName: "Кивасёв Олег Владимирович",
    organizationId: orgBrizId,
    organizationName: "ООО «БРИЗ»",
    comment: "",
    purpose: "",
  },
  {
    id: doc6Id,
    docType: "cashExpense",
    number: "00НФ-000041",
    date: "2026-12-30T12:15:00",
    posted: true,
    deletionMark: false,
    channelLabel: "Касса",
    direction: "expense",
    operationName: "Зарплата сотруднику",
    amount: -17000,
    counterpartyName: "Слепышева Елена Сергеевна",
    accountId: cashOlegId,
    accountName: "Касса Олега",
    accountKind: "cash",
    authorId: authorOlegId,
    authorName: "Кивасёв Олег Владимирович",
    organizationId: orgBrizId,
    organizationName: "ООО «БРИЗ»",
    comment: "",
    purpose: "",
  },
];

const STATEMENTS = new Map([
  [`2027-01-01|${cashShopId}`, {
    date: "2027-01-01",
    accountId: cashShopId,
    accountName: "Касса магазина (ИП КИВАСЁВ)",
    accountKind: "cash",
    openingBalance: 12630.96,
    income: 0,
    expense: 100,
    closingBalance: 12530.96,
  }],
  [`2027-01-01|${bankSberId}`, {
    date: "2027-01-01",
    accountId: bankSberId,
    accountName: "40802810354070001211, в 043601607 ПОВОЛЖСКИЙ БАНК ПАО СБЕРБАНК",
    accountKind: "bank",
    openingBalance: 140000,
    income: 59666,
    expense: 0,
    closingBalance: 199666,
  }],
  [`2026-12-30|${cashShopId}`, {
    date: "2026-12-30",
    accountId: cashShopId,
    accountName: "Касса магазина (ИП КИВАСЁВ)",
    accountKind: "cash",
    openingBalance: 20890.96,
    income: 41740,
    expense: 50000,
    closingBalance: 12630.96,
  }],
  [`2026-12-30|${cashOlegId}`, {
    date: "2026-12-30",
    accountId: cashOlegId,
    accountName: "Касса Олега",
    accountKind: "cash",
    openingBalance: 118000,
    income: 50000,
    expense: 17000,
    closingBalance: 151000,
  }],
]);

function filterDocs(req) {
  let rows = [...ALL_DOCS];
  if (req.from) rows = rows.filter((r) => r.date.slice(0, 10) >= req.from);
  if (req.to) rows = rows.filter((r) => r.date.slice(0, 10) <= req.to);
  if (req.operationId) {
    const opName = req.operationId === opFromBuyerId ? "От покупателя"
      : req.operationId === opSalaryId ? "Зарплата сотруднику" : "";
    rows = rows.filter((r) => r.operationName === opName);
  }
  if (req.counterparty) {
    const q = req.counterparty.toLowerCase();
    rows = rows.filter((r) => r.counterpartyName.toLowerCase().includes(q));
  }
  if (req.accountId) rows = rows.filter((r) => r.accountId === req.accountId);
  if (req.authorId) rows = rows.filter((r) => r.authorId === req.authorId);
  if (req.organizationId) rows = rows.filter((r) => r.organizationId === req.organizationId);
  if (req.bank !== req.cash) {
    rows = rows.filter((r) => (req.bank ? r.accountKind === "bank" : r.accountKind === "cash"));
  }
  if (req.receipts || req.expenses || req.transfers) {
    rows = rows.filter((r) => (
      (req.receipts && r.direction === "receipt")
      || (req.expenses && r.direction === "expense")
      || (req.transfers && r.direction === "transfer")
    ));
  }
  if (req.search) {
    const q = req.search.toLowerCase();
    rows = rows.filter((r) => (
      r.number.toLowerCase().includes(q)
      || r.operationName.toLowerCase().includes(q)
      || r.counterpartyName.toLowerCase().includes(q)
      || r.accountName.toLowerCase().includes(q)
    ));
  }
  rows.sort((a, b) => (req.sortDir === "asc" ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)));
  const sliced = rows.slice(req.offset, req.offset + req.limit);
  const first = sliced[0];
  const initialStatement = req.offset === 0 && first
    ? STATEMENTS.get(`${first.date.slice(0, 10)}|${first.accountId}`)
    : undefined;
  const publicItems = sliced.map(({ authorId: _a, organizationId: _o, ...rest }) => rest);
  return {
    view: "moneyJournal",
    offset: req.offset,
    limit: req.limit,
    hasMore: rows.length > req.offset + req.limit,
    sortDir: req.sortDir,
    items: publicItems,
    ...(initialStatement ? { initialStatement } : {}),
  };
}

test("Money -> Bank and Cash UI: 1C journal, live statement cache, filters, collapse, read-only, responsive", { timeout: 90000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "money-browser-"));
  const screenshotDir = process.env.MONEY_SCREENSHOT_DIR || join(dir, "shots");
  await mkdir(screenshotDir, { recursive: true });
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  let workerRunning = true;
  const processedJobs = [];

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (url, data, headers = {}) => fetch(origin + url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    });

    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password }))
      .headers.get("set-cookie").split(";", 1)[0];
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const initialPoll = await fetch(`${origin}${integration}/requests?stock=54&waitSeconds=0`, { headers: workerHeaders });
    assert.equal(initialPoll.status, 200);

    const docsState = ALL_DOCS.map((d) => ({ ...d }));
    const statementsState = new Map([...STATEMENTS.entries()].map(([k, v]) => [k, { ...v }]));

    const workerLoop = (async () => {
      while (workerRunning) {
        try {
          const poll = await fetch(`${origin}${integration}/requests?stock=54&waitSeconds=1`, { headers: workerHeaders });
          if (!poll.ok) break;
          const { request: job } = await poll.json();
          if (!job?.options?.personnel) continue;
          const req = job.options.personnel;
          processedJobs.push(req);
          let result;
          if (req.view === "moneyLookups") {
            result = {
              view: "moneyLookups",
              accounts: [
                { id: cashShopId, name: "Касса магазина (ИП КИВАСЁВ)", kind: "cash" },
                { id: cashOlegId, name: "Касса Олега", kind: "cash" },
                { id: bankSberId, name: "40802810354070001211, в 043601607 ПОВОЛЖСКИЙ БАНК ПАО СБЕРБАНК", kind: "bank" },
              ],
              operations: [
                { id: opFromBuyerId, name: "От покупателя" },
                { id: opSalaryId, name: "Зарплата сотруднику" },
              ],
              authors: [
                { id: authorOlegId, name: "Кивасёв Олег Владимирович" },
              ],
              organizations: [
                { id: orgBrizId, name: "ООО «БРИЗ»" },
              ],
            };
          } else if (req.view === "moneyJournal") {
            const prevDocs = ALL_DOCS.splice(0, ALL_DOCS.length, ...docsState);
            void prevDocs;
            result = filterDocs(req);
          } else if (req.view === "moneyStatement") {
            result = {
              view: "moneyStatement",
              ...(statementsState.get(`${req.date}|${req.accountId}`) || {
                date: req.date,
                accountId: req.accountId,
                accountName: "",
                accountKind: req.accountKind || "cash",
                openingBalance: 0,
                income: 0,
                expense: 0,
                closingBalance: 0,
              }),
            };
          } else if (req.view === "moneyDocumentAction") {
            const target = docsState.find((d) => d.id === req.docId);
            assert.ok(target, "target doc exists");
            const stKey = `${target.date.slice(0, 10)}|${target.accountId}`;
            const st = statementsState.get(stKey);
            if (req.command === "unpost") {
              if (target.posted && st && target.direction === "expense") {
                st.expense = Math.max(0, st.expense - Math.abs(target.amount));
                st.closingBalance = Math.round((st.openingBalance + st.income - st.expense) * 100) / 100;
              }
              target.posted = false;
            } else if (req.command === "toggleDeletionMark") {
              target.deletionMark = !target.deletionMark;
              if (target.deletionMark) target.posted = false;
            }
            result = {
              view: "moneyDocumentAction",
              id: target.id,
              docType: target.docType,
              command: req.command,
              posted: target.posted,
              deletionMark: target.deletionMark,
              ...(st ? { updatedStatement: { ...st } } : {}),
            };
          } else {
            continue;
          }
          await post(`${integration}/stock-results`, {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            lastSortValue: null,
            personnel: result,
          }, workerHeaders);
        } catch {
          break;
        }
      }
    })();

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });

    // --- 1. Desktop 1440x900 ---
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktopCtx.newPage();
    page.setDefaultTimeout(8000);
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      return url.startsWith(origin) ? route.continue() : route.abort();
    });
    const jsErrors = [];
    const moneyApiErrors = [];
    page.on("pageerror", (e) => jsErrors.push(e.message));
    page.on("response", (res) => {
      if (new URL(res.url()).pathname.startsWith("/api/money/") && res.status() >= 400) {
        moneyApiErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.fill("#auth-fio", "Администратор");
    await page.fill("#auth-password", password);
    await page.click("#auth-login-button");

    // Click "Деньги" in left sidebar -> "Банк и касса"
    const moneyRailBtn = page.locator('#dw-sections-nav [data-dw-section-id="money"]');
    await moneyRailBtn.waitFor({ state: "visible" });
    assert.match(await moneyRailBtn.innerText(), /Деньги/);
    await moneyRailBtn.click();
    const bankCashItem = page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:money"]');
    await bankCashItem.waitFor({ state: "visible" });
    assert.match(await bankCashItem.innerText(), /Банк и касса/);
    await bankCashItem.click();

    await page.waitForSelector("#money-journal-rows tr[data-doc-id]", { timeout: 15000 });

    // Verify 0 native <select> inside #money-function
    const nativeSelectCount = await page.locator("#money-function select").count();
    assert.equal(nativeSelectCount, 0, "Expected 0 native <select> inside #money-function");

    // Verify 6 rows rendered newest-first (first row is Захаров -100,00)
    const rowCount = await page.locator("#money-journal-rows tr[data-doc-id]").count();
    assert.equal(rowCount, 6);
    const firstRowText = await page.locator("#money-journal-rows tr[data-doc-id]").first().textContent();
    assert.match(firstRowText, /Захаров Павел Анатольевич/);
    assert.match(firstRowText, /-100,00/);

    // Verify 1C amount colors (red expense, green receipt) and yellow selected row
    const colorCheck = await page.evaluate(() => {
      const exp = document.querySelector("#money-journal-rows td.mny-cell-amount--expense");
      const rec = document.querySelector("#money-journal-rows td.mny-cell-amount--receipt");
      const sel = document.querySelector("#money-journal-rows tr.is-selected td");
      return {
        expColor: exp ? getComputedStyle(exp).color : "",
        recColor: rec ? getComputedStyle(rec).color : "",
        selBg: sel ? getComputedStyle(sel).backgroundColor : "",
      };
    });
    assert.equal(colorCheck.expColor, "rgb(220, 38, 38)", "Expense amount must be red");
    assert.equal(colorCheck.recColor, "rgb(21, 128, 61)", "Receipt amount must be green");
    assert.equal(colorCheck.selBg, "rgb(254, 243, 199)", "Selected row must have 1C yellow highlight");

    // Verify initialStatement rendered with 0 separate moneyStatement requests!
    assert.equal(
      processedJobs.filter((j) => j.view === "moneyStatement").length,
      0,
      "Expected 0 extra moneyStatement requests on initial load",
    );
    await assert.doesNotReject(() => page.locator("#money-statement-title", { hasText: "Ведомость за 01.01.2027" }).waitFor());
    const stText1 = await page.locator("#money-statement").textContent();
    assert.match(stText1, /12\s*630,96/);
    assert.match(stText1, /12\s*530,96/);

    // Screenshot Desktop 1440x900
    await page.screenshot({ path: join(screenshotDir, "money-desktop-1440.png"), fullPage: false });

    // Verify 0 horizontal overflow on desktop
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(desktopOverflow <= 1, `Desktop horizontal overflow: ${desktopOverflow}`);

    // Click row 2 (bank receipt 50 000,00) -> loads bank statement (1 request)
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc2Id}"]`).click();
    await page.locator("#money-statement-account", { hasText: "СБЕРБАНК" }).waitFor({ timeout: 5000 });
    const bankStText = await page.locator("#money-statement").textContent();
    assert.match(bankStText, /199\s*666,00/);
    assert.equal(processedJobs.filter((j) => j.view === "moneyStatement").length, 1);

    // Click row 1 again -> cache hit, STILL 1 statement request total!
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"]`).click();
    await page.locator("#money-statement-account", { hasText: "Касса магазина" }).waitFor({ timeout: 5000 });
    assert.equal(processedJobs.filter((j) => j.view === "moneyStatement").length, 1, "Expected statement cache hit");

    // Read-only check: double-click & Enter do not open any dialog
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"]`).dblclick();
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("dialog[open]").count(), 0, "Expected read-only rows not to open any dialog");

    // Keyboard navigation: ArrowDown selects row 2
    await page.keyboard.press("ArrowDown");
    await assert.doesNotReject(() => page.locator(`#money-journal-rows tr[data-doc-id="${doc2Id}"].is-selected`).waitFor());

    // Multi-row UI Kit selection: Shift+Click selects range without native blue text selection
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"]`).click();
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc4Id}"]`).click({ modifiers: ["Shift"] });
    const shiftSel = await page.evaluate(() => ({
      selectedCount: document.querySelectorAll("#money-journal-rows tr.is-selected").length,
      browserText: window.getSelection()?.toString() || "",
    }));
    assert.equal(shiftSel.selectedCount, 4, "Shift+Click should select 4 contiguous rows");
    assert.equal(shiftSel.browserText, "", "Shift+Click must not produce native browser text selection");
    await page.screenshot({ path: join(screenshotDir, "money-shift-select.png"), fullPage: false });

    // Ctrl+Click toggles one row out of selection
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc2Id}"]`).click({ modifiers: ["Control"] });
    assert.equal(await page.locator("#money-journal-rows tr.is-selected").count(), 3);

    // Ctrl+A selects all 6 rows without native text selection
    await page.keyboard.press("Control+a");
    const allSel = await page.evaluate(() => ({
      selectedCount: document.querySelectorAll("#money-journal-rows tr.is-selected").length,
      browserText: window.getSelection()?.toString() || "",
    }));
    assert.equal(allSel.selectedCount, 6, "Ctrl+A should select all rows");
    assert.equal(allSel.browserText, "", "Ctrl+A must not produce native browser text selection");

    // Escape collapses multi-selection back to 1 row, Shift+ArrowDown extends selection
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#money-journal-rows tr.is-selected").count(), 1);
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"]`).click();
    await page.keyboard.press("Shift+ArrowDown");
    assert.equal(await page.locator("#money-journal-rows tr.is-selected").count(), 2);

    // Right-click on selected range preserves 2 selected rows and shows "(2)" batch count
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc2Id}"]`).click({ button: "right" });
    await page.locator('.dg-ctx-menu button[data-money-action="unpost"]', { hasText: "(2)" }).waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"]`).click();

    // Sort toggle: click Дата header -> asc (oldest doc6 first)
    await page.click("#money-sort-date");
    await page.locator("#money-sort-date .mny-sort-arrow", { hasText: "↑" }).waitFor();
    await page.waitForFunction((oldestId) => {
      const first = document.querySelector("#money-journal-rows tr[data-doc-id]");
      return first?.dataset.docId === oldestId;
    }, doc6Id);
    // Toggle back to desc
    await page.click("#money-sort-date");
    await page.locator("#money-sort-date .mny-sort-arrow", { hasText: "↓" }).waitFor();

    // Filter by checkbox "Расходы" -> only 2 expense rows
    await page.check("#money-flag-expenses");
    await page.waitForFunction(() => document.querySelectorAll("#money-journal-rows tr[data-doc-id]").length === 2);

    // Collapse right sidebar via "свернуть" -> sidebar hidden, expand button visible
    await page.click("#money-sidebar-collapse");
    await page.locator("#money-sidebar.is-collapsed").waitFor({ state: "attached" });
    await page.locator("#money-sidebar-expand").waitFor({ state: "visible" });
    await page.click("#money-sidebar-expand");
    await page.locator("#money-sidebar:not(.is-collapsed)").waitFor({ state: "visible" });

    // Filter via UI Kit select "Счет / касса" -> "Касса Олега"
    await page.uncheck("#money-flag-expenses");
    await page.waitForFunction(() => document.querySelectorAll("#money-journal-rows tr[data-doc-id]").length === 6);
    await page.locator('[data-money-filter="account"]').click();
    await page.locator('.dg-select-menu button[role="option"]', { hasText: "Касса Олега" }).click();
    await page.waitForFunction(() => document.querySelectorAll("#money-journal-rows tr[data-doc-id]").length === 2);

    // Reset filters
    await page.click("#money-filters-reset");
    await page.waitForFunction(() => document.querySelectorAll("#money-journal-rows tr[data-doc-id]").length === 6);

    // Admin actions: right-click row 1 -> Unpost & Mark for deletion (with 0 extra moneyStatement requests!)
    const statementsBeforeActions = processedJobs.filter((j) => j.view === "moneyStatement").length;
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"]`).click({ button: "right" });
    await page.locator('.dg-ctx-menu button[data-money-action="unpost"]').click();
    await page.locator("dialog.dg-confirm-dialog[open] .dg-btn--danger").click();
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"].is-unposted`).waitFor({ timeout: 5000 });
    // Updated statement arrived inside action response: closingBalance changed from 12 530,96 -> 12 630,96
    const stAfterUnpost = await page.locator("#money-statement").textContent();
    assert.match(stAfterUnpost, /12\s*630,96/);
    assert.equal(
      processedJobs.filter((j) => j.view === "moneyStatement").length,
      statementsBeforeActions,
      "Expected 0 extra moneyStatement requests after unpost",
    );

    // Mark for deletion via right-click, then unmark via right-click
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"]`).click({ button: "right" });
    await page.locator('.dg-ctx-menu button[data-money-action="toggleDeletionMark"]').click();
    await page.locator("dialog.dg-confirm-dialog[open] .dg-btn--danger").click();
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"].is-deleted`).waitFor({ timeout: 5000 });

    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"]`).click({ button: "right" });
    await page.locator('.dg-ctx-menu button[data-money-action="toggleDeletionMark"]', { hasText: "Снять пометку" }).click();
    await page.locator("dialog.dg-confirm-dialog[open] .dg-btn--primary").click();
    await page.locator(`#money-journal-rows tr[data-doc-id="${doc1Id}"]:not(.is-deleted)`).waitFor({ timeout: 5000 });

    // Verify "Деньги" tab inside Settings -> Должности UI
    await page.click("#settings-toggle");
    await page.click("#settings-tab-users");
    await page.click("#user-positions-open");
    await page.click("#user-positions-add");
    await page.fill('#user-positions-form input[name="name"]', "Кассир с отменой");
    await page.click("#user-position-tab-money");
    await page.locator("#user-position-panel-money").waitFor({ state: "visible" });
    assert.equal(await page.locator("#user-position-badge-money").textContent(), "Просмотр");
    await page.check('#user-position-panel-money input[name="moneyCanUnpost"]');
    assert.equal(await page.locator("#user-position-badge-money").textContent(), "Отмена");
    await page.screenshot({ path: join(screenshotDir, "money-position-settings.png"), fullPage: false });
    await page.click('#user-positions-form button[type="submit"]');
    await page.locator("#user-positions-list", { hasText: "Кассир с отменой" }).waitFor({ timeout: 5000 });
    await page.click("#user-positions-close");
    await page.click("#settings-close");

    // --- 2. Tablet 960x600 ---
    await page.setViewportSize({ width: 960, height: 600 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(screenshotDir, "money-tablet-960.png"), fullPage: false });
    const tabletOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(tabletOverflow <= 1, `Tablet horizontal overflow: ${tabletOverflow}`);

    assert.deepEqual(jsErrors, [], `Unexpected desktop/tablet JS errors: ${jsErrors.join("; ")}`);
    assert.deepEqual(moneyApiErrors, [], `Unexpected /api/money errors: ${moneyApiErrors.join("; ")}`);
    await desktopCtx.close();

    // --- 2b. Restricted employee with "money" permission (view-only: canUnpost=false, canDeletionMark=false) ---
    const posCreate = await post("/api/users/positions", {
      name: "Кассир просмотр",
      hideArticle: false,
      hideBrand: false,
      moneySettings: { canUnpost: false, canDeletionMark: false },
    }, { Cookie: adminCookie });
    assert.equal(posCreate.status, 201);
    const viewOnlyPosId = (await posCreate.json()).position.id;
    const empCreate = await post("/api/users", {
      fio: "Кассир Просмотр",
      password: "emp-password",
      permissions: ["money"],
      positionId: viewOnlyPosId,
    }, { Cookie: adminCookie });
    assert.equal(empCreate.status, 201);

    const empCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const empPage = await empCtx.newPage();
    empPage.setDefaultTimeout(8000);
    await empPage.route("**/*", async (route) => {
      const url = route.request().url();
      return url.startsWith(origin) ? route.continue() : route.abort();
    });
    const empErrors = [];
    empPage.on("pageerror", (e) => empErrors.push(e.message));

    await empPage.goto(origin, { waitUntil: "domcontentloaded" });
    await empPage.fill("#auth-fio", "Кассир Просмотр");
    await empPage.fill("#auth-password", "emp-password");
    await empPage.click("#auth-login-button");
    await empPage.waitForSelector("#money-journal-rows tr[data-doc-id]", { timeout: 15000 });

    // Right-click must NOT open unpost/delete context menu, "Ещё" must NOT contain them, Del must NOT open dialog
    await empPage.locator(`#money-journal-rows tr[data-doc-id="${doc2Id}"]`).click({ button: "right" });
    assert.equal(await empPage.locator('.dg-ctx-menu:not([hidden]) button[data-money-action]').count(), 0);
    await empPage.click("#money-more");
    assert.equal(await empPage.locator('.dg-more-menu__list:not([hidden]) button', { hasText: /Отменить проведение|Пометить на удаление/ }).count(), 0);
    await empPage.keyboard.press("Escape");
    await empPage.keyboard.press("Delete");
    assert.equal(await empPage.locator("dialog[open]").count(), 0);
    assert.deepEqual(empErrors, [], `Unexpected employee JS errors: ${empErrors.join("; ")}`);
    await empCtx.close();

    // --- 3. Mobile 390x844 ---
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mobileCtx.newPage();
    mPage.setDefaultTimeout(8000);
    await mPage.route("**/*", async (route) => {
      const url = route.request().url();
      return url.startsWith(origin) ? route.continue() : route.abort();
    });
    const mobileErrors = [];
    const mobileMoneyErrors = [];
    mPage.on("pageerror", (e) => mobileErrors.push(e.message));
    mPage.on("response", (res) => {
      if (new URL(res.url()).pathname.startsWith("/api/money/") && res.status() >= 400) {
        mobileMoneyErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    await mPage.goto(origin, { waitUntil: "domcontentloaded" });
    await mPage.fill("#auth-fio", "Администратор");
    await mPage.fill("#auth-password", password);
    await mPage.click("#auth-login-button");
    await mPage.waitForSelector("#money-function-tab", { timeout: 15000 });
    await mPage.click("#money-function-tab");
    await mPage.waitForSelector("#money-journal-rows tr[data-doc-id]", { timeout: 15000 });

    const mobileOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(mobileOverflow <= 1, `Mobile horizontal overflow: ${mobileOverflow}`);
    await mPage.screenshot({ path: join(screenshotDir, "money-mobile-390.png"), fullPage: false });
    assert.deepEqual(mobileErrors, [], `Unexpected mobile JS errors: ${mobileErrors.join("; ")}`);
    assert.deepEqual(mobileMoneyErrors, [], `Unexpected mobile /api/money errors: ${mobileMoneyErrors.join("; ")}`);
    await mobileCtx.close();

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
