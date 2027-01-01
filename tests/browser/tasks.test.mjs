import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const adminPassword = "admin-password";
const employeePassword = "employee-password";
const screenshotDir = process.env.TASKS_SCREENSHOT_DIR || "";

test("Tasks E2E: Separate Task Manager — Admin assigns tasks with checklist -> Employee marks done & not_done with reason on PC, Tablet, Phone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tasks-e2e-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  const dbPath = join(dir, "auth.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;

  const auth = new UserAuthService(dbPath, "Администратор", adminPassword);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

  let browser;
  try {
    await new Promise((res) => server.listen(0, "127.0.0.1", res));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const adminLoginRes = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ fio: "Администратор", password: adminPassword }),
    });
    const adminCookie = adminLoginRes.headers.get("set-cookie").split(";")[0];

    await fetch(`${base}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ fio: "Козлов Дмитрий", password: employeePassword, permissions: ["repairs", "markup"] }),
    });

    browser = await chromium.launch({ headless: true });
    const pageErrors = [];

    // --- 1. Admin on Desktop (1440x900) ---
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    adminPage.on("pageerror", (err) => pageErrors.push(`admin: ${err.message}`));

    await adminPage.goto(base, { waitUntil: "domcontentloaded" });
    await adminPage.fill("#auth-fio", "Администратор");
    await adminPage.fill("#auth-password", adminPassword);
    await adminPage.click("#auth-login-button");
    await adminPage.waitForFunction(() => window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user?.isAdmin);
    await adminPage.waitForSelector("html.desktop-workspace");

    // Open dedicated "Задачи" section (separate from "Напоминания"!)
    await adminPage.locator('#dw-sections-nav .dw-section-btn[data-dw-section-id="tasks"]').click();
    await adminPage.locator('#dw-section-flyout [data-dw-catalog-id="fn:tasks"]').click();
    await adminPage.waitForSelector("#tasks-function:not([hidden])");

    // Create Task #1 with checklist for "Козлов Дмитрий"
    await adminPage.click("#tasks-create-btn");
    await adminPage.waitForSelector("#tasks-editor-dialog[open]");
    const nativeSelects = await adminPage.evaluate(() => document.querySelectorAll("#tasks-function select, #tasks-editor-dialog select").length);
    assert.equal(nativeSelects, 0, "PC Tasks UI must have 0 native <select>");

    await adminPage.fill("#task-ed-title", "Подготовить Skoda Octavia к выдаче");
    await adminPage.fill("#task-ed-desc", "Полная проверка перед звонком клиенту");
    await adminPage.locator('#tasks-editor-dialog .rem-preset-chip[data-mode="users"]').click();
    await adminPage.locator('#tasks-editor-dialog .rem-user-chip', { hasText: "Козлов Дмитрий" }).click();
    const admChip = adminPage.locator('#tasks-editor-dialog .rem-user-chip', { hasText: "Администратор" });
    if (await admChip.evaluate((el) => el.classList.contains("is-selected"))) await admChip.click();

    await adminPage.fill("#task-ed-checklist-input", "Проверить давление в шинах");
    await adminPage.click("#task-ed-checklist-add");
    await adminPage.fill("#task-ed-checklist-input", "Протереть салон и положить наряд");
    await adminPage.click("#task-ed-checklist-add");
    await adminPage.click("#task-ed-submit");
    await adminPage.waitForSelector("#tasks-editor-dialog", { state: "hidden" });

    // Create Task #2 for "Козлов Дмитрий" via fast inline quickbar!
    await adminPage.locator("#tasks-function .tasks-quickbar__assignee .dg-select-btn").click();
    await adminPage.locator("#tasks-function .tasks-quickbar__assignee .dg-ctx-menu__item", { hasText: "Козлов" }).click();
    await adminPage.fill("#tasks-quick-title", "Проверить завоз фильтров MANN");
    await adminPage.click("#tasks-quick-submit");

    // Switch to "Поставленные" and verify both rows + UI Kit contract
    await adminPage.locator('#tasks-function .rem-scope-tab[data-scope="assigned"]').click();
    await adminPage.waitForFunction(() => document.querySelectorAll("#tasks-function tbody tr.dg-row").length === 2);

    const uiAudit = await adminPage.evaluate(() => {
      const sec = document.querySelector("#tasks-function");
      const headers = [...sec.querySelectorAll("thead th")].map((th) => {
        const labelEl = th.querySelector(".dg-th-sort-btn") || th.querySelector("span, svg");
        const style = getComputedStyle(th);
        const availW = th.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return {
          text: th.textContent?.trim(),
          clipped: labelEl ? (labelEl.scrollWidth > labelEl.clientWidth + 1 || labelEl.getBoundingClientRect().width > availW + 2) : false,
        };
      });
      return {
        toolbarBg: getComputedStyle(sec.querySelector(".dg-toolbar")).backgroundColor,
        preselected: sec.querySelectorAll("tbody tr.dg-row.is-selected").length,
        clipped: headers.filter((h) => h.clipped),
      };
    });
    assert.equal(uiAudit.toolbarBg, "rgb(255, 255, 255)");
    assert.equal(uiAudit.preselected, 0);
    assert.deepEqual(uiAudit.clipped, [], `Clipped headers: ${JSON.stringify(uiAudit.clipped)}`);

    // --- 2. Employee opens "Задачи" on Desktop (1440x900) ---
    const empCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const empPage = await empCtx.newPage();
    empPage.on("pageerror", (err) => pageErrors.push(`emp: ${err.message}`));

    await empPage.goto(base, { waitUntil: "domcontentloaded" });
    await empPage.fill("#auth-fio", "Козлов Дмитрий");
    await empPage.fill("#auth-password", employeePassword);
    await empPage.click("#auth-login-button");
    await empPage.waitForFunction(() => window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user);

    // Click dedicated topbar button "Задачи" -> opens task list!
    await empPage.click("#tasks-topbar-trigger");
    await empPage.waitForSelector("#tasks-function:not([hidden])");
    await empPage.waitForFunction(() => document.querySelectorAll("#tasks-function tbody tr.dg-row").length === 2);

    // Employee checks off Task #1 via 1-click checkbox -> Done!
    const skodaRow = empPage.locator("#tasks-function tbody tr.dg-row", { hasText: "Подготовить Skoda Octavia" });
    await skodaRow.locator(".task-check-btn").click();
    await empPage.waitForFunction(() => {
      const rows = [...document.querySelectorAll("#tasks-function tbody tr.dg-row")];
      const r = rows.find((tr) => tr.textContent.includes("Skoda Octavia"));
      return r?.classList.contains("task-row--done");
    });

    // Employee marks Task #2 as "✕ Не выполнено" with reason!
    const mannRow = empPage.locator("#tasks-function tbody tr.dg-row", { hasText: "Проверить завоз фильтров MANN" });
    await mannRow.locator('button[aria-label="Отметить невыполненной"]').click();
    await empPage.waitForSelector("#tasks-not-done-dialog[open]");
    await empPage.fill("#tasks-not-done-reason", "Поставка перенесена на завтра");
    await empPage.click("#tasks-not-done-confirm");
    await empPage.waitForSelector("#tasks-not-done-dialog", { state: "hidden" });

    if (screenshotDir) {
      await empPage.screenshot({ path: join(screenshotDir, "01-pc-emp-tasks-list-1440.png") });
    }

    // Employee opens Task #1 detail and toggles a checklist subtask
    await skodaRow.dblclick();
    await empPage.waitForSelector("#tasks-detail-dialog[open]");
    await empPage.locator("#tasks-detail-dialog .task-checklist-item .task-check-btn").first().click();
    await empPage.waitForFunction(() => document.querySelector("#tasks-detail-dialog")?.textContent?.includes("Чек-лист (1/2)"));
    if (screenshotDir) {
      await empPage.screenshot({ path: join(screenshotDir, "02-pc-emp-task-detail-1440.png") });
    }
    await empPage.keyboard.press("Escape");

    // Admin's open browser receives live status notification AND shows both statuses without F5!
    await adminPage.locator(".reminders-toast--admin-event").first().waitFor({ state: "visible", timeout: 6_000 });
    await adminPage.waitForFunction(() => {
      const txt = document.querySelector("#tasks-function tbody")?.textContent || "";
      return txt.includes("Выполнено (1/1)") && txt.includes("Не выполнено (1/1)") && txt.includes("Поставка перенесена на завтра");
    }, { timeout: 6_000 });

    // Select a row and verify yellow UI Kit highlight + context menu
    const admFirstRow = adminPage.locator("#tasks-function tbody tr.dg-row").first();
    await admFirstRow.click();
    const selBg = await admFirstRow.evaluate((tr) => getComputedStyle(tr.querySelector("td")).backgroundColor);
    assert.match(selBg, /rgb\(253,\s*230,\s*138\)|rgb\(252,\s*211,\s*77\)/);
    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "03-pc-admin-tasks-control-1440.png") });
    }

    // --- 3. Tablet (960x600) & Phone (390x844) ---
    const tabletCtx = await browser.newContext({ viewport: { width: 960, height: 600 }, hasTouch: true, isMobile: false });
    const tabletPage = await tabletCtx.newPage();
    tabletPage.on("pageerror", (err) => pageErrors.push(`tablet: ${err.message}`));
    await tabletPage.goto(base, { waitUntil: "domcontentloaded" });
    await tabletPage.fill("#auth-fio", "Козлов Дмитрий");
    await tabletPage.fill("#auth-password", employeePassword);
    await tabletPage.click("#auth-login-button");
    await tabletPage.waitForFunction(() => window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user);
    await tabletPage.click("#tasks-topbar-trigger");
    await tabletPage.waitForSelector("#tasks-function:not([hidden])");
    await tabletPage.waitForFunction(() => document.querySelectorAll("#tasks-function tbody tr.dg-row").length === 2);
    const tabletOverflow = await tabletPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(tabletOverflow <= 2, `Tablet overflow: ${tabletOverflow}px`);
    if (screenshotDir) {
      await tabletPage.screenshot({ path: join(screenshotDir, "04-tablet-tasks-960x600.png") });
    }

    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const phonePage = await phoneCtx.newPage();
    phonePage.on("pageerror", (err) => pageErrors.push(`phone: ${err.message}`));
    await phonePage.goto(base, { waitUntil: "domcontentloaded" });
    await phonePage.fill("#auth-fio", "Козлов Дмитрий");
    await phonePage.fill("#auth-password", employeePassword);
    await phonePage.click("#auth-login-button");
    await phonePage.waitForFunction(() => window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user);
    await phonePage.click("#tasks-topbar-trigger");
    await phonePage.waitForSelector("#tasks-function:not([hidden])");
    await phonePage.waitForFunction(() => document.querySelectorAll("#tasks-function .tasks-mobile-list .rem-card").length === 2);
    const phoneOverflow = await phonePage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(phoneOverflow <= 1, `Phone overflow: ${phoneOverflow}px`);
    if (screenshotDir) {
      await phonePage.screenshot({ path: join(screenshotDir, "05-phone-tasks-390x844.png") });
    }

    assert.deepEqual(pageErrors, [], `Unexpected JS errors: ${pageErrors.join("; ")}`);

    await adminCtx.close();
    await empCtx.close();
    await tabletCtx.close();
    await phoneCtx.close();
  } finally {
    if (browser) await browser.close();
    await new Promise((res) => server.close(res));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
