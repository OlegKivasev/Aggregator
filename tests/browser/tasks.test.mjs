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

test("Unified Tasks + Reminders E2E: Single Tasks section with checklist, reminder login digest, done/not_done, live SSE on PC, Tablet, Phone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tasks-unified-e2e-"));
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
      body: JSON.stringify({ fio: "Козлов Дмитрий", password: employeePassword, permissions: ["repairs", "markup", "tasks"] }),
    });
    const mechPosRes = await fetch(`${base}/api/users/positions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ name: "Автомеханик", permissions: ["repairs"], hideArticle: false, hideBrand: false }),
    });
    assert.equal(mechPosRes.status, 201);
    const mechPosId = (await mechPosRes.json()).position.id;
    await fetch(`${base}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ fio: "Автомеханик Иванов", password: employeePassword, positionId: mechPosId }),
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

    // Verify ONLY ONE unified section "Задачи" (NO duplicate "Напоминания" sidebar item or topbar button!)
    assert.equal(await adminPage.locator('#dw-sections-nav [data-dw-section-id="reminders"]').count(), 0);
    assert.equal(await adminPage.locator("#reminders-topbar-trigger").count(), 0);

    await adminPage.locator('#dw-sections-nav .dw-section-btn[data-dw-section-id="tasks"]').click();
    await adminPage.locator('#dw-section-flyout [data-dw-catalog-id="fn:tasks"]').click();
    await adminPage.waitForSelector("#tasks-function:not([hidden])");

    // Admin creates Task #1 WITH Reminder + Checklist + Required Comment
    await adminPage.click("#tasks-create-btn");
    await adminPage.waitForSelector("#tasks-editor-dialog[open]");
    const nativeSelects = await adminPage.evaluate(() => document.querySelectorAll("#tasks-function select, #tasks-editor-dialog select").length);
    assert.equal(nativeSelects, 0, "PC Tasks UI must have 0 native <select>");

    await adminPage.fill("#task-ed-title", "Проверить остаток масла 5W-30");
    await adminPage.fill("#task-ed-desc", "Сверить 4-литровые канистры на складе и указать остаток.");
    await adminPage.locator('#tasks-editor-dialog .task-preset-chip[data-mode="users"]').click();
    await adminPage.locator('#tasks-editor-dialog .task-user-chip', { hasText: "Козлов Дмитрий" }).click();
    const admChip = adminPage.locator('#tasks-editor-dialog .task-user-chip', { hasText: "Администратор" });
    if (await admChip.evaluate((el) => el.classList.contains("is-selected"))) await admChip.click();

    await adminPage.fill("#task-ed-checklist-input", "Посчитать канистры 4л");
    await adminPage.click("#task-ed-checklist-add");
    await adminPage.fill("#task-ed-checklist-input", "Сверить с остатком в 1С");
    await adminPage.click("#task-ed-checklist-add");

    // Enable built-in reminder on this task!
    await adminPage.check("#task-ed-rem-enabled");
    await adminPage.locator('#tasks-editor-dialog label:has-text("Требовать комментарий") input').check();

    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "01-pc-editor-with-reminder-1440.png") });
    }

    await adminPage.click("#task-ed-submit");
    await adminPage.waitForSelector("#tasks-editor-dialog", { state: "hidden" });

    // Admin creates quiet Task #2 (WITHOUT reminder) via quickbar!
    await adminPage.locator("#tasks-function .tasks-quickbar__assignee .dg-select-btn").click();
    await adminPage.locator("#tasks-function .tasks-quickbar__assignee .dg-ctx-menu__item", { hasText: "Козлов" }).click();
    await adminPage.fill("#tasks-quick-title", "Проверить завоз фильтров MANN");
    await adminPage.click("#tasks-quick-submit");

    // Switch to "Поставленные" and verify UI Kit contract
    await adminPage.locator('#tasks-function .tasks-scope-tab[data-scope="assigned"]').click();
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

    // --- 2. Employee logs in on Desktop -> Login Digest pops up ONLY for Task #1 (the one WITH reminder)! ---
    const empCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const empPage = await empCtx.newPage();
    empPage.on("pageerror", (err) => pageErrors.push(`emp: ${err.message}`));

    await empPage.goto(base, { waitUntil: "domcontentloaded" });
    await empPage.fill("#auth-fio", "Козлов Дмитрий");
    await empPage.fill("#auth-password", employeePassword);
    await empPage.click("#auth-login-button");

    await empPage.waitForSelector("#tasks-due-dialog[open]", { timeout: 10_000 });
    const dueCardsCount = await empPage.locator("#tasks-due-dialog .task-card").count();
    assert.equal(dueCardsCount, 1, "Only the task WITH reminder enabled should appear in login digest");
    assert.equal(await empPage.locator("#tasks-due-dialog .task-card__title").first().textContent(), "Проверить остаток масла 5W-30");

    if (screenshotDir) {
      await empPage.screenshot({ path: join(screenshotDir, "02-pc-emp-login-digest-1440.png") });
    }

    // Employee completes Task #1 with required comment right from the login digest!
    await empPage.locator("#tasks-due-dialog button:has-text('✓ Выполнено')").first().click();
    const commentInp = empPage.locator("#tasks-due-dialog .task-card__comment-row input").first();
    await commentInp.waitFor({ state: "visible" });
    await commentInp.fill("В наличии 8 канистр");
    await empPage.locator("#tasks-due-dialog button:has-text('Подтвердить')").first().click();
    await empPage.waitForSelector("#tasks-due-dialog", { state: "hidden", timeout: 5_000 });

    // Employee opens "Задачи" via topbar popover -> "Открыть все задачи"
    await empPage.click("#tasks-topbar-trigger");
    await empPage.waitForSelector("#tasks-popover:not([hidden])");
    await empPage.locator('#tasks-popover button:has-text("Открыть все задачи")').click();
    await empPage.waitForSelector("#tasks-function:not([hidden])");
    await empPage.waitForFunction(() => document.querySelectorAll("#tasks-function tbody tr.dg-row").length === 2);

    // Employee marks quiet Task #2 as "✕ Не выполнено" with reason
    const mannRow = empPage.locator("#tasks-function tbody tr.dg-row", { hasText: "Проверить завоз фильтров MANN" });
    await mannRow.locator('button[aria-label="Отметить невыполненной"]').click();
    await empPage.waitForSelector("#tasks-not-done-dialog[open]");
    await empPage.fill("#tasks-not-done-reason", "Поставка перенесена на завтра");
    await empPage.click("#tasks-not-done-confirm");
    await empPage.waitForSelector("#tasks-not-done-dialog", { state: "hidden" });

    // Admin sees both live notifications & updated table without F5!
    await adminPage.locator(".tasks-toast--admin-event").first().waitFor({ state: "visible", timeout: 6_000 });
    await adminPage.waitForFunction(() => {
      const txt = document.querySelector("#tasks-function tbody")?.textContent || "";
      return txt.includes("Выполнено (1/1)") && txt.includes("Не выполнено (1/1)") && txt.includes("Поставка перенесена на завтра");
    }, { timeout: 6_000 });

    const admRow = adminPage.locator("#tasks-function tbody tr.dg-row").first();
    await admRow.click();
    const selBg = await admRow.evaluate((tr) => getComputedStyle(tr.querySelector("td")).backgroundColor);
    assert.match(selBg, /rgb\(253,\s*230,\s*138\)|rgb\(252,\s*211,\s*77\)/);
    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "03-pc-admin-unified-1440.png") });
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
    await tabletPage.click("#tasks-function-tab");
    await tabletPage.waitForSelector("#tasks-function:not([hidden])");
    await tabletPage.waitForFunction(() => document.querySelectorAll("#tasks-function tbody tr.dg-row").length === 2);
    const tabletOverflow = await tabletPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(tabletOverflow <= 2, `Tablet overflow: ${tabletOverflow}px`);
    if (screenshotDir) {
      await tabletPage.screenshot({ path: join(screenshotDir, "04-tablet-unified-960x600.png") });
    }

    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const phonePage = await phoneCtx.newPage();
    phonePage.on("pageerror", (err) => pageErrors.push(`phone: ${err.message}`));
    await phonePage.goto(base, { waitUntil: "domcontentloaded" });
    await phonePage.fill("#auth-fio", "Козлов Дмитрий");
    await phonePage.fill("#auth-password", employeePassword);
    await phonePage.click("#auth-login-button");
    await phonePage.waitForFunction(() => window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user);
    await phonePage.click("#tasks-function-tab");
    await phonePage.waitForSelector("#tasks-function:not([hidden])");
    await phonePage.waitForFunction(() => document.querySelectorAll("#tasks-function .tasks-mobile-list .task-card").length === 2);
    const phoneOverflow = await phonePage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(phoneOverflow <= 1, `Phone overflow: ${phoneOverflow}px`);
    if (screenshotDir) {
      await phonePage.screenshot({ path: join(screenshotDir, "05-phone-unified-390x844.png") });
    }

    // --- 4. Auto-mechanic without "tasks" permission: 0 tasks UI, 0 Home widget, 0 /api/tasks* requests ---
    const mechCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const mechPage = await mechCtx.newPage();
    mechPage.on("pageerror", (err) => pageErrors.push(`mech: ${err.message}`));
    const mechTaskReqs = [];
    mechPage.on("request", (req) => {
      if (new URL(req.url()).pathname.startsWith("/api/tasks")) mechTaskReqs.push(req.url());
    });
    await mechPage.goto(base, { waitUntil: "domcontentloaded" });
    await mechPage.fill("#auth-fio", "Автомеханик Иванов");
    await mechPage.fill("#auth-password", employeePassword);
    await mechPage.click("#auth-login-button");
    await mechPage.waitForFunction(() => window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user?.fio === "Автомеханик Иванов");
    await mechPage.waitForTimeout(300);
    assert.equal(await mechPage.locator("#tasks-topbar-trigger").isVisible(), false, "Tasks topbar trigger must be hidden without tasks permission");
    assert.equal(await mechPage.locator('#dw-sections-nav .dw-section-btn[data-dw-section-id="tasks"]').isVisible(), false, "Tasks sidebar section must be hidden without tasks permission");
    assert.equal(await mechPage.locator(".dw-home-tasks").count(), 0, "Home tasks widget must not render without tasks permission");
    assert.deepEqual(mechTaskReqs, [], `Mechanic without tasks must make 0 /api/tasks* requests, got: ${JSON.stringify(mechTaskReqs)}`);

    assert.deepEqual(pageErrors, [], `Unexpected JS errors: ${pageErrors.join("; ")}`);

    await adminCtx.close();
    await empCtx.close();
    await tabletCtx.close();
    await phoneCtx.close();
    await mechCtx.close();
  } finally {
    if (browser) await browser.close();
    await new Promise((res) => server.close(res));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
