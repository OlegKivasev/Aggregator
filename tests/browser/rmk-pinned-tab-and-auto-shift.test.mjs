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
    return await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
  } catch {
    return await chromium.launch({ headless: true, channel: "chrome" });
  }
}

test("Pinned RMK tab before Home, login defaults to RMK with open-shift prompt (Cancel/Open), F5 stays without re-prompt, and scheduled 12:00 auto-logout closes shift automatically", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-rmk-auto-shift-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");

  // 2026-12-27 11:00:00 Samara (UTC+4) = 07:00:00 UTC
  let currentNowMs = Date.UTC(2026, 11, 27, 7, 0, 0);
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123", () => currentNowMs);
  const server = createAggregatorServer({
    application: { listSupplierSessions: () => [], async streamSearch() {} },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const settingId = randomUUID();
  const cashDeskId = randomUUID();
  const orgId = randomUUID();
  const whId = randomUUID();
  const oneCUserId = randomUUID();
  const reportId = randomUUID();

  let shiftOpen = false;
  const rmkOperations = [];
  let stopWorker = false;
  let workerLoop;
  let browser;

  const makeShift = () => ({
    isOpen: shiftOpen,
    isOver24h: false,
    shiftId: shiftOpen ? randomUUID() : "",
    shiftNumber: shiftOpen ? "000042" : "",
    statusDate: "2026-12-27T11:05:00",
    retailReportId: shiftOpen ? reportId : "",
    retailReportNumber: shiftOpen ? "НФ-000042" : "",
    cashInKkm: 0,
    mainCashBalance: 15000,
    checksCount: 0,
    salesTotal: 0,
    cashTotal: 0,
    cardTotal: 0,
    returnsCount: 0,
    returnsTotal: 0,
  });

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Admin login via API to set up cashier with sales permission, 1C user, and 12:00 auto-logout
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminCookie = adminLoginRes.headers.get("set-cookie").split(";")[0];

    const createCashierRes = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fio: "Кассир Тестовый",
        password: "cashier-pass-123",
        permissions: ["markup", "sales", "nomenclature"],
        oneCUser: { id: oneCUserId, name: "Кассир 1С" },
        autoLogoutTime: "12:00",
        autoRmkShift: true,
      }),
    });
    assert.equal(createCashierRes.status, 201);
    const { user: cashierUser } = await createCashierRes.json();

    const createManualCashierRes = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fio: "Кассир Без Автосмены",
        password: "manual-cashier-pass-123",
        permissions: ["markup", "sales", "nomenclature"],
        oneCUser: { id: randomUUID(), name: "Менеджер 1С" },
        autoLogoutTime: "12:00",
      }),
    });
    assert.equal(createManualCashierRes.status, 201);
    const { user: manualCashierUser } = await createManualCashierRes.json();
    assert.equal(manualCashierUser.autoRmkShift, false);

    const createMechanicRes = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fio: "Механик Без Кассы",
        password: "mechanic-pass-123",
        permissions: ["repairs"],
        autoLogoutTime: "12:00",
      }),
    });
    assert.equal(createMechanicRes.status, 201);

    // Connect mock 1C worker
    const connRes = await fetch(`${baseUrl}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({}),
    });
    const { token } = await connRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    workerLoop = (async () => {
      while (!stopWorker) {
        try {
          const poll = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=41`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!poll.ok) { await new Promise((r) => setTimeout(r, 30)); continue; }
          const data = await poll.json();
          const job = data.request;
          if (!job) continue;

          const edit = job.options?.orderEdit;
          const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };

          if (edit?.action === "rmk") {
            rmkOperations.push({
              operation: edit.operation,
              settingId: edit.settingId,
              userId: edit.userId,
              userName: edit.userName,
            });
            if (edit.operation === "bootstrap") {
              body.orderEdit = {
                view: "rmk",
                operation: "bootstrap",
                activeSettingId: settingId,
                settings: [{
                  id: settingId,
                  name: "Касса Магазин №1",
                  workplaceName: "ПК-Касса",
                  cashDeskId,
                  cashDeskName: "Основная касса",
                  organizationId: orgId,
                  organizationName: "ИП Тест",
                  warehouseId: whId,
                  warehouseName: "Основной склад",
                  currencyName: "руб.",
                  useMainCash: true,
                  mainCashName: "Главная касса",
                  autoCardReceipt: true,
                  cardBankAccountName: "Сбербанк Р/С",
                  acquiringTerminals: [],
                }],
                pricing: {
                  cashPriceTypeId: randomUUID(),
                  cardPriceTypeId: randomUUID(),
                  noMarkupPriceTypeId: randomUUID(),
                  noMarkupProductIds: [],
                  cashIncludesVat: true,
                  cardIncludesVat: true,
                  maxCashDiscountPct: 20,
                  maxCardDiscountPct: 23,
                },
                shift: makeShift(),
                warning: "",
              };
            } else if (edit.operation === "openShift") {
              shiftOpen = true;
              body.orderEdit = {
                view: "rmk",
                operation: "openShift",
                shift: makeShift(),
                message: "Кассовая смена открыта.",
              };
            } else if (edit.operation === "closeShift") {
              if (!shiftOpen) {
                body.orderEdit = {
                  view: "rmk",
                  operation: "closeShift",
                  error: "Кассовая смена уже закрыта.",
                };
              } else {
                shiftOpen = false;
                body.orderEdit = {
                  view: "rmk",
                  operation: "closeShift",
                  shift: makeShift(),
                  report: {
                    id: reportId,
                    number: "НФ-000042",
                    date: "2026-12-27T12:00:00",
                    posted: true,
                    shiftStatus: "Закрыта",
                    organizationName: "ИП Тест",
                    cashDeskName: "Основная касса",
                    warehouseName: "Основной склад",
                    responsibleName: "Кассир 1С",
                    openedAt: "2026-12-27T11:05:00",
                    closedAt: "2026-12-27T12:00:00",
                    total: 0,
                    cashTotal: 0,
                    cardTotal: 0,
                    returnsTotal: 0,
                    items: [],
                  },
                  message: "Кассовая смена закрыта.",
                };
              }
            } else {
              body.orderEdit = { view: "rmk", operation: edit.operation };
            }
          }

          await fetch(`${baseUrl}/api/integration/1c/nomenclature/stock-results`, {
            method: "POST",
            headers: workerHeaders,
            body: JSON.stringify(body),
          });
        } catch {
          if (!stopWorker) await new Promise((r) => setTimeout(r, 30));
        }
      }
    })();

    browser = await launchBrowser();
    const errors = [];

    const setupRoutes = async (p) => {
      await p.route("**/*", (route) => {
        const u = new URL(route.request().url());
        if (u.origin !== baseUrl) return route.abort();
        return route.continue();
      });
    };

    // 1. Cashier logs in via UI in PC desktop workspace mode
    const cashierCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await cashierCtx.newPage();
    page.setDefaultTimeout(10_000);
    await setupRoutes(page);
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(baseUrl);
    await page.locator("#auth-screen").waitFor({ state: "visible" });
    await page.locator("#auth-fio").fill("Кассир Тестовый");
    await page.locator("#auth-password").fill("cashier-pass-123");
    await page.locator("#auth-login-button").click();

    // After reload, RMK opens by default and asks to open shift
    await page.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Кассир Тестовый");
    await page.locator("#dw-rmk-tab").waitFor({ state: "visible" });
    await page.locator("#rmk-function").waitFor({ state: "visible" });

    // Check pinned RMK tab is strictly BEFORE Home tab and NOT duplicated in #dw-open-tabs-list
    const tabLayout = await page.evaluate(() => {
      const panel = document.getElementById("dw-open-panel");
      const rmk = document.getElementById("dw-rmk-tab");
      const home = document.getElementById("dw-home-tab");
      const dupes = document.querySelectorAll('#dw-open-tabs-list [data-dw-tab-key="rmk"]').length;
      const children = panel ? [...panel.children].map((el) => el.id) : [];
      const rmkRect = rmk?.getBoundingClientRect();
      const homeRect = home?.getBoundingClientRect();
      return {
        order: children,
        rmkAboveHome: Boolean(rmkRect && homeRect && rmkRect.top < homeRect.top),
        rmkActive: rmk?.classList.contains("is-active") ?? false,
        dupes,
      };
    });
    assert.equal(tabLayout.order[0], "dw-rmk-tab");
    assert.equal(tabLayout.order[1], "dw-home-tab");
    assert.equal(tabLayout.rmkAboveHome, true);
    assert.equal(tabLayout.rmkActive, true);
    assert.equal(tabLayout.dupes, 0);

    // Wait for the "Открыть кассовую смену?" confirmation dialog
    const confirmDialog = page.locator("dialog.dg-confirm-dialog[open]");
    await confirmDialog.waitFor({ state: "visible" });
    assert.match(await confirmDialog.textContent(), /Открыть кассовую смену\?/);

    if (process.env.RMK_PIN_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.RMK_PIN_SCREENSHOT_DIR, "rmk-pinned-and-prompt.png") });
    }

    // First click "Отмена" -> shift stays closed
    await confirmDialog.getByRole("button", { name: "Отмена" }).click();
    await confirmDialog.waitFor({ state: "hidden" });
    assert.equal(shiftOpen, false);

    // Reload page (F5): must NOT re-prompt for opening shift
    await page.reload();
    await page.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Кассир Тестовый");
    await page.locator("#dw-rmk-tab").waitFor({ state: "visible" });
    await page.waitForTimeout(400);
    assert.equal(await page.locator("dialog.dg-confirm-dialog[open]").count(), 0);

    // Switch to Home, verify pinned RMK tab is still visible & highlighted, then log out and log in again
    await page.locator("#dw-home-tab").click();
    await page.locator("#dw-home-view").waitFor({ state: "visible" });
    assert.equal(await page.locator("#dw-rmk-tab").isVisible(), true);
    if (process.env.RMK_PIN_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.RMK_PIN_SCREENSHOT_DIR, "rmk-pinned-from-home.png") });
    }

    await page.locator("#auth-logout-button").click();
    await page.locator("#auth-screen").waitFor({ state: "visible" });

    // Log in again -> RMK opens by default even though last tab was Home -> click "Открыть"
    await page.locator("#auth-fio").fill("Кассир Тестовый");
    await page.locator("#auth-password").fill("cashier-pass-123");
    await page.locator("#auth-login-button").click();
    await page.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Кассир Тестовый");
    await confirmDialog.waitFor({ state: "visible" });
    await confirmDialog.getByRole("button", { name: "Открыть", exact: true }).click();
    await confirmDialog.waitFor({ state: "hidden" });

    await page.locator(".rmk-badge--open").waitFor({ state: "visible" });
    assert.equal(shiftOpen, true);

    // 1b. Manual logout ("Выйти") MUST close open shift first, then log out
    const closeOpsBeforeManual = rmkOperations.filter((op) => op.operation === "closeShift").length;
    await page.locator("#auth-logout-button").click();
    await page.locator("#auth-screen").waitFor({ state: "visible" });
    assert.equal(shiftOpen, false, "Expected manual logout to close open RMK shift before logging out");
    assert.equal(
      rmkOperations.filter((op) => op.operation === "closeShift").length,
      closeOpsBeforeManual + 1,
      "Expected one closeShift call on manual logout",
    );

    // Log in again and open shift so we can also verify scheduled 12:00 auto-logout
    await page.locator("#auth-fio").fill("Кассир Тестовый");
    await page.locator("#auth-password").fill("cashier-pass-123");
    await page.locator("#auth-login-button").click();
    await page.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Кассир Тестовый");
    await confirmDialog.waitFor({ state: "visible" });
    await confirmDialog.getByRole("button", { name: "Открыть", exact: true }).click();
    await confirmDialog.waitFor({ state: "hidden" });
    await page.locator(".rmk-badge--open").waitFor({ state: "visible" });
    assert.equal(shiftOpen, true);

    // 1c. IP restrictions: cashier restricted to shop IP 10.20.30.40 without sales in remotePermissions
    const createIpCashierRes = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fio: "Кассир По IP",
        password: "ip-cashier-pass-123",
        permissions: ["markup", "sales", "nomenclature"],
        oneCUser: { id: randomUUID(), name: "Кассир IP 1С" },
        autoLogoutTime: "12:00",
        autoRmkShift: true,
        ipRestrictions: {
          enabled: true,
          allowedIps: ["10.20.30.40"],
          remoteReadOnly: true,
          remotePermissions: ["markup", "nomenclature"],
        },
      }),
    });
    assert.equal(createIpCashierRes.status, 201);

    // Home IP (198.51.100.77): RMK tab hidden, shift NOT prompted, manual logout does NOT close shop shift!
    const homeCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      extraHTTPHeaders: { "X-Forwarded-For": "198.51.100.77" },
    });
    const homePage = await homeCtx.newPage();
    homePage.setDefaultTimeout(10_000);
    await setupRoutes(homePage);
    homePage.on("pageerror", (err) => errors.push(err.message));
    await homePage.goto(baseUrl);
    await homePage.locator("#auth-fio").fill("Кассир По IP");
    await homePage.locator("#auth-password").fill("ip-cashier-pass-123");
    await homePage.locator("#auth-login-button").click();
    await homePage.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Кассир По IP");
    await homePage.waitForTimeout(300);
    assert.equal(await homePage.locator("#dw-rmk-tab").isVisible(), false, "RMK tab must be hidden on non-work IP when sales is not in remotePermissions");
    assert.equal(await homePage.locator("dialog.dg-confirm-dialog[open]").count(), 0, "Open-shift dialog must NOT appear on non-work IP");
    const closeOpsBeforeHomeLogout = rmkOperations.filter((op) => op.operation === "closeShift").length;
    await homePage.locator("#auth-logout-button").click();
    await homePage.locator("#auth-screen").waitFor({ state: "visible" });
    assert.equal(shiftOpen, true, "Manual logout from home IP must NOT close shop shift");
    assert.equal(rmkOperations.filter((op) => op.operation === "closeShift").length, closeOpsBeforeHomeLogout);
    await homeCtx.close();

    // Work IP (10.20.30.40): RMK tab IS visible and opens by default
    const workCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      extraHTTPHeaders: { "X-Forwarded-For": "10.20.30.40" },
    });
    const workPage = await workCtx.newPage();
    workPage.setDefaultTimeout(10_000);
    await setupRoutes(workPage);
    workPage.on("pageerror", (err) => errors.push(err.message));
    await workPage.goto(baseUrl);
    await workPage.locator("#auth-fio").fill("Кассир По IP");
    await workPage.locator("#auth-password").fill("ip-cashier-pass-123");
    await workPage.locator("#auth-login-button").click();
    await workPage.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Кассир По IP");
    await workPage.locator("#dw-rmk-tab").waitFor({ state: "visible" });
    await workPage.locator("#rmk-function").waitFor({ state: "visible" });
    await workCtx.close();

    // 1d. Cashier with sales permission + 1C user, but autoRmkShift = false:
    // sees pinned RMK tab, does NOT get open-shift prompt on login, and manual logout does NOT close open shift!
    const manualCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const manualPage = await manualCtx.newPage();
    manualPage.setDefaultTimeout(10_000);
    await setupRoutes(manualPage);
    manualPage.on("pageerror", (err) => errors.push(err.message));
    await manualPage.goto(baseUrl);
    await manualPage.locator("#auth-fio").fill("Кассир Без Автосмены");
    await manualPage.locator("#auth-password").fill("manual-cashier-pass-123");
    await manualPage.locator("#auth-login-button").click();
    await manualPage.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Кассир Без Автосмены");
    await manualPage.locator("#dw-rmk-tab").waitFor({ state: "visible" });
    await manualPage.waitForTimeout(300);
    assert.equal(await manualPage.locator("dialog.dg-confirm-dialog[open]").count(), 0, "autoRmkShift=false must NOT prompt to open shift");
    const closeOpsBeforeManualNoAuto = rmkOperations.filter((op) => op.operation === "closeShift").length;
    await manualPage.locator("#auth-logout-button").click();
    await manualPage.locator("#auth-screen").waitFor({ state: "visible" });
    assert.equal(shiftOpen, true, "Manual logout with autoRmkShift=false must NOT close open shift");
    assert.equal(rmkOperations.filter((op) => op.operation === "closeShift").length, closeOpsBeforeManualNoAuto);
    await manualCtx.close();

    // 1e. Admin UI: toggle autoRmkShift checkbox on a user and verify chip + persistence
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    adminPage.setDefaultTimeout(10_000);
    await setupRoutes(adminPage);
    adminPage.on("pageerror", (err) => errors.push(err.message));
    await adminPage.goto(baseUrl);
    await adminPage.locator("#auth-fio").fill("Администратор");
    await adminPage.locator("#auth-password").fill("admin-pass-123");
    await adminPage.locator("#auth-login-button").click();
    await adminPage.waitForFunction(() => window.aggregatorAuthState?.user?.isAdmin === true);
    await adminPage.locator("#settings-toggle").click();
    await adminPage.locator("#settings-tab-users").click();
    const manualRow = adminPage.locator(".users-list__row").filter({
      has: adminPage.locator("summary strong", { hasText: "Кассир Без Автосмены" }),
    });
    await manualRow.locator("summary").click();
    await manualRow.locator("[data-user-security-toggle]").click();
    const autoShiftCheckbox = manualRow.locator('input[name="autoRmkShift"]');
    assert.equal(await autoShiftCheckbox.isChecked(), false);
    await autoShiftCheckbox.check();
    await manualRow.locator('button[type="submit"]').click();
    await manualRow.locator('.auth-feedback[data-state="success"]').waitFor();
    assert.match(await manualRow.locator("summary").first().textContent(), /Автосмена РМК/);
    await autoShiftCheckbox.uncheck();
    await manualRow.locator('button[type="submit"]').click();
    await manualRow.locator('.auth-feedback[data-state="success"]').waitFor();
    assert.doesNotMatch(await manualRow.locator("summary").first().textContent(), /Автосмена РМК/);
    await adminCtx.close();

    // 2. Verify mechanic without sales permission does NOT see #dw-rmk-tab and is NOT redirected to RMK
    const mechCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const mechPage = await mechCtx.newPage();
    mechPage.setDefaultTimeout(10_000);
    await setupRoutes(mechPage);
    mechPage.on("pageerror", (err) => errors.push(err.message));
    await mechPage.goto(baseUrl);
    await mechPage.locator("#auth-fio").fill("Механик Без Кассы");
    await mechPage.locator("#auth-password").fill("mechanic-pass-123");
    await mechPage.locator("#auth-login-button").click();
    await mechPage.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Механик Без Кассы");
    assert.equal(await mechPage.locator("#dw-rmk-tab").isVisible(), false);
    assert.equal(await mechPage.locator("dialog.dg-confirm-dialog[open]").count(), 0);
    await mechCtx.close();

    // 3. Advance clock past 12:00 Samara (08:01 UTC) -> trigger scheduled auto-logout
    // Mechanic has no sales permission -> must NOT trigger closeShift.
    // Cashier has sales permission + 1C user -> MUST automatically close shift with remembered settingId!
    const closeOpsBeforeAuto = rmkOperations.filter((op) => op.operation === "closeShift").length;
    currentNowMs = Date.UTC(2026, 11, 27, 8, 1, 0);
    const revoked = auth.runScheduledAutoLogouts();
    assert.ok(revoked >= 1, "Expected cashier session to be revoked at 12:00");

    // Wait for async closeShift to finish on mock 1C worker
    const deadline = Date.now() + 8000;
    while (shiftOpen && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(shiftOpen, false, "Expected shift to be closed automatically at 12:00 auto-logout");

    const autoCloseOps = rmkOperations.filter((op) => op.operation === "closeShift").slice(closeOpsBeforeAuto);
    assert.ok(autoCloseOps.length >= 1, "Expected closeShift call at 12:00 auto-logout");
    assert.equal(autoCloseOps.some((op) => op.userId === oneCUserId && op.settingId === settingId), true);

    // Wait briefly for auth history event to be written
    await new Promise((r) => setTimeout(r, 150));
    const history = auth.getAuthHistory({ userId: cashierUser.id, category: "logouts" });
    const autoLogoutEv = history.events.find((e) => e.eventType === "auto_logout");
    const autoShiftEv = history.events.find((e) => e.eventType === "auto_shift_closed");
    assert.ok(autoLogoutEv, "Expected auto_logout event in history");
    assert.ok(autoShiftEv, "Expected auto_shift_closed event in history");
    assert.equal(autoShiftEv.success, true);
    assert.match(autoShiftEv.details, /НФ-000042/);

    // 4. Next cycle: cashier logs in again after 12:00 -> RMK opens & prompts to open shift again!
    await page.reload();
    await page.locator("#auth-screen").waitFor({ state: "visible" });
    await page.locator("#auth-fio").fill("Кассир Тестовый");
    await page.locator("#auth-password").fill("cashier-pass-123");
    await page.locator("#auth-login-button").click();
    await page.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Кассир Тестовый");
    await confirmDialog.waitFor({ state: "visible" });
    assert.match(await confirmDialog.textContent(), /Открыть кассовую смену\?/);

    await cashierCtx.close();
    assert.deepEqual(errors, []);
  } finally {
    stopWorker = true;
    await browser?.close();
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    await workerLoop?.catch(() => {});
    auth.close();
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
