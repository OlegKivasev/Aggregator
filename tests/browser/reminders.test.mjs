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
const screenshotDir = process.env.REMINDERS_SCREENSHOT_DIR || "";

test("Reminders E2E: Admin assigns task -> Employee login digest, live SSE push, PC UI Kit & Tablet/Phone responsive audit", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reminders-e2e-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  const dbPath = join(dir, "auth.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;

  const auth = new UserAuthService(dbPath, "Администратор", adminPassword);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  if (screenshotDir) {
    await mkdir(screenshotDir, { recursive: true });
  }

  let browser;
  try {
    await new Promise((res) => server.listen(0, "127.0.0.1", res));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    // Seed an employee via HTTP so admin can assign tasks to them
    const adminLoginRes = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ fio: "Администратор", password: adminPassword }),
    });
    const adminCookie = adminLoginRes.headers.get("set-cookie").split(";")[0];

    await fetch(`${base}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: base },
      body: JSON.stringify({ fio: "Сидоров Алексей", password: employeePassword, permissions: ["repairs", "markup"] }),
    });

    browser = await chromium.launch({ headless: true });

    // --- 1. Admin on Desktop (1440x900) ---
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    const pageErrors = [];
    adminPage.on("pageerror", (err) => pageErrors.push(`admin: ${err.message}`));

    await adminPage.goto(base, { waitUntil: "domcontentloaded" });
    await adminPage.fill("#auth-fio", "Администратор");
    await adminPage.fill("#auth-password", adminPassword);
    await adminPage.click("#auth-login-button");
    await adminPage.waitForFunction(() => window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user?.isAdmin);
    await adminPage.waitForSelector("html.desktop-workspace");

    // Open Reminders via left sidebar section "Напоминания"
    await adminPage.locator('#dw-sections-nav .dw-section-btn[data-dw-section-id="reminders"]').click();
    await adminPage.locator('#dw-section-flyout [data-dw-catalog-id="fn:reminders"]').click();
    await adminPage.waitForSelector("#reminders-function:not([hidden])");

    // Click "+ Создать" and create a reminder for "Сидоров Алексей" with custom nagging (45 min) & required comment
    await adminPage.click("#reminders-create-btn");
    await adminPage.waitForSelector("#reminders-editor-dialog[open]");

    // Verify 0 native <select> inside PC editor & PC filter rail!
    const nativeSelectCount = await adminPage.evaluate(() => (
      document.querySelectorAll("#reminders-function select, #reminders-editor-dialog select").length
    ));
    assert.equal(nativeSelectCount, 0, "PC Reminders UI must have 0 native <select> elements");

    await adminPage.fill("#rem-ed-title", "Проверить остаток масла 5W-30");
    await adminPage.fill("#rem-ed-body", "Сверить 4-литровые канистры на складе и сообщить остаток.");
    await adminPage.locator('#reminders-editor-dialog .rem-preset-chip[data-mode="users"]').click();
    await adminPage.locator('#reminders-editor-dialog .rem-user-chip', { hasText: "Сидоров Алексей" }).click();
    // Unselect admin if selected by default
    const adminChip = adminPage.locator('#reminders-editor-dialog .rem-user-chip', { hasText: "Администратор" });
    if (await adminChip.evaluate((el) => el.classList.contains("is-selected"))) {
      await adminChip.click();
    }
    // Set custom 45 min nagging
    await adminPage.locator('#reminders-editor-dialog .rem-preset-chip[data-mins="custom"]').click();
    await adminPage.fill("#rem-ed-nag-num", "45");
    // Require completion comment
    await adminPage.locator('#reminders-editor-dialog label:has-text("Требовать комментарий") input').check();

    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "01-pc-editor-1440.png") });
    }

    await adminPage.click("#rem-ed-submit");
    await adminPage.waitForSelector("#reminders-editor-dialog", { state: "hidden" });

    // Switch to "Контроль (поставленные)" tab and verify row appears + UI Kit contract!
    await adminPage.locator('#reminders-function .rem-scope-tab[data-scope="assigned"]').click();
    const firstRow = adminPage.locator("#reminders-function tbody tr.dg-row").first();
    await firstRow.waitFor({ state: "visible" });

    // Verify 0 preselected rows, cursor: pointer, and click selection highlight (#fde68a / #fcd34d)
    const preselected = await adminPage.locator("#reminders-function tbody tr.dg-row.is-selected").count();
    assert.equal(preselected, 0, "Table must not preselect rows on load");
    await firstRow.click();
    const rowStyles = await firstRow.evaluate((tr) => {
      const td = tr.querySelector("td");
      return {
        selected: tr.classList.contains("is-selected"),
        cursor: getComputedStyle(tr).cursor,
        bg: getComputedStyle(td).backgroundColor,
      };
    });
    assert.equal(rowStyles.selected, true);
    assert.equal(rowStyles.cursor, "pointer");
    assert.match(rowStyles.bg, /rgb\(253,\s*230,\s*138\)|rgb\(252,\s*211,\s*77\)/, `Unexpected selected bg: ${rowStyles.bg}`);

    // Verify no clipped column headers and pure white top toolbar
    const headerAudit = await adminPage.evaluate(() => {
      const sec = document.querySelector("#reminders-function");
      const headers = [...sec.querySelectorAll("thead th")].map((th) => {
        const labelEl = th.querySelector(".dg-th-sort-btn") || th.querySelector("span, svg");
        const style = getComputedStyle(th);
        const availW = th.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return {
          text: th.textContent?.trim(),
          clipped: labelEl
            ? (labelEl.scrollWidth > labelEl.clientWidth + 1 || labelEl.getBoundingClientRect().width > availW + 2)
            : false,
        };
      });
      const toolbarBg = getComputedStyle(sec.querySelector(".dg-toolbar")).backgroundColor;
      const footerText = sec.querySelector(".dg-footer").textContent || "";
      return { headers, toolbarBg, hasObjectObject: footerText.includes("[object Object]") };
    });
    assert.deepEqual(headerAudit.headers.filter((h) => h.clipped), [], `Clipped headers: ${JSON.stringify(headerAudit.headers)}`);
    assert.equal(headerAudit.toolbarBg, "rgb(255, 255, 255)", "Top toolbar must have pure white background");
    assert.equal(headerAudit.hasObjectObject, false, "Footer must not contain [object Object]");

    // Verify right-click context menu opens without JS errors
    await firstRow.click({ button: "right" });
    await adminPage.locator(".dg-ctx-menu:not([hidden])").waitFor({ state: "visible" });
    await adminPage.keyboard.press("Escape");

    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "02-pc-admin-control-1440.png") });
    }

    // --- 2. Employee logs in on Desktop (1440x900) -> Login Digest Popup opens immediately! ---
    const empCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const empPage = await empCtx.newPage();
    empPage.on("pageerror", (err) => pageErrors.push(`emp: ${err.message}`));

    await empPage.goto(base, { waitUntil: "domcontentloaded" });
    await empPage.fill("#auth-fio", "Сидоров Алексей");
    await empPage.fill("#auth-password", employeePassword);
    await empPage.click("#auth-login-button");

    // Consolidated login digest modal MUST appear automatically!
    await empPage.waitForSelector("#reminders-due-dialog[open]", { timeout: 10_000 });
    const dueTitle = await empPage.locator("#reminders-due-dialog .rem-card__title").first().textContent();
    assert.equal(dueTitle, "Проверить остаток масла 5W-30");
    const dueText = await empPage.locator("#reminders-due-dialog").textContent();
    assert.equal(dueText.includes("Запланировано"), false, "Due digest card must show К выполнению / Просрочено, not Запланировано");

    if (screenshotDir) {
      await empPage.screenshot({ path: join(screenshotDir, "03-pc-emp-login-digest-1440.png") });
    }

    // Employee completes the reminder with required comment directly from the login popup!
    await empPage.locator("#reminders-due-dialog button:has-text('✓ Выполнено')").first().click();
    const commentInput = empPage.locator("#reminders-due-dialog .rem-card__comment-row input").first();
    await commentInput.waitFor({ state: "visible" });
    await commentInput.fill("В наличии 6 канистр");
    await empPage.locator("#reminders-due-dialog button:has-text('Подтвердить')").first().click();
    await empPage.waitForSelector("#reminders-due-dialog", { state: "hidden", timeout: 5_000 });

    // Admin's open browser receives real-time completion toast & updated table without F5!
    await adminPage.locator(".reminders-toast--admin-event").waitFor({ state: "visible", timeout: 6_000 });
    await adminPage.locator("#reminders-function tbody tr.dg-row").first().dblclick();
    await adminPage.waitForSelector("#reminders-detail-dialog[open]");
    const detailText = await adminPage.locator("#reminders-detail-dialog").textContent();
    assert.match(detailText, /В наличии 6 канистр/);
    assert.equal(detailText.includes("null"), false, "Detail dialog must not render literal 'null'");
    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "04-pc-admin-detail-1440.png") });
    }
    await adminPage.keyboard.press("Escape");

    // --- 3. Tablet (960x600, OnePlus Pad Lite) & Phone (390x844, iPhone 13) responsive audit ---
    const tabletCtx = await browser.newContext({ viewport: { width: 960, height: 600 }, hasTouch: true, isMobile: false });
    const tabletPage = await tabletCtx.newPage();
    tabletPage.on("pageerror", (err) => pageErrors.push(`tablet: ${err.message}`));
    await tabletPage.goto(base, { waitUntil: "domcontentloaded" });
    await tabletPage.fill("#auth-fio", "Сидоров Алексей");
    await tabletPage.fill("#auth-password", employeePassword);
    await tabletPage.click("#auth-login-button");
    await tabletPage.waitForFunction(() => window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user);
    await tabletPage.click("#reminders-topbar-trigger");
    await tabletPage.waitForSelector("#reminders-popover:not([hidden])");
    await tabletPage.locator('#reminders-popover button:has-text("Открыть все напоминания")').click();
    await tabletPage.waitForSelector("#reminders-function:not([hidden])");

    // Employee creates a personal reminder on tablet
    await tabletPage.click("#reminders-create-btn");
    await tabletPage.waitForSelector("#reminders-editor-dialog[open]");
    await tabletPage.fill("#rem-ed-title", "Позвонить клиенту по Skoda");
    await tabletPage.click("#rem-ed-submit");
    await tabletPage.waitForSelector("#reminders-editor-dialog", { state: "hidden" });

    const tabletOverflow = await tabletPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(tabletOverflow <= 2, `Tablet horizontal overflow: ${tabletOverflow}px`);
    if (screenshotDir) {
      await tabletPage.screenshot({ path: join(screenshotDir, "05-tablet-reminders-960x600.png") });
    }

    // Phone (390x844)
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const phonePage = await phoneCtx.newPage();
    phonePage.on("pageerror", (err) => pageErrors.push(`phone: ${err.message}`));
    await phonePage.goto(base, { waitUntil: "domcontentloaded" });
    await phonePage.fill("#auth-fio", "Сидоров Алексей");
    await phonePage.fill("#auth-password", employeePassword);
    await phonePage.click("#auth-login-button");
    await phonePage.waitForSelector("#reminders-due-dialog[open]", { timeout: 10_000 });

    const phoneDueMetrics = await phonePage.evaluate(() => {
      const dlg = document.querySelector("#reminders-due-dialog");
      const btn = dlg.querySelector(".rem-card__actions .rem-mini-btn--ok");
      return {
        overflow: dlg.scrollWidth - dlg.clientWidth,
        btnHeight: btn ? Math.round(btn.getBoundingClientRect().height) : 0,
      };
    });
    assert.ok(phoneDueMetrics.overflow <= 1, `Phone due dialog overflow: ${phoneDueMetrics.overflow}px`);
    assert.ok(phoneDueMetrics.btnHeight >= 38, `Phone touch button too small: ${phoneDueMetrics.btnHeight}px`);

    if (screenshotDir) {
      await phonePage.screenshot({ path: join(screenshotDir, "06-phone-due-sheet-390x844.png") });
    }

    await phonePage.locator('#reminders-due-dialog button:has-text("Открыть раздел")').click();
    await phonePage.waitForSelector("#reminders-function:not([hidden])");
    const phonePageOverflow = await phonePage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(phonePageOverflow <= 1, `Phone page horizontal overflow: ${phonePageOverflow}px`);
    if (screenshotDir) {
      await phonePage.screenshot({ path: join(screenshotDir, "07-phone-list-390x844.png") });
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
