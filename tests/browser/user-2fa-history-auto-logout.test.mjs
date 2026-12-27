import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { generateTotpCode, totpStepForTime } from "../../src/backend/auth/totp.ts";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("admin configures Google Authenticator 2FA, daily 00:00 auto-logout, and inspects user auth history across desktop/tablet/mobile", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-user-2fa-browser-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  let browser;
  try {
    await new Promise((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });

    const setupRoutes = async (page) => {
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.href === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
          return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
        }
        if (url.origin !== origin) return route.abort();
        if (!url.pathname.startsWith("/api/") || /^\/api\/(?:auth\/|users|repairs)/.test(url.pathname)) return route.continue();
        return route.fulfill({ json: {} });
      });
    };

    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await adminContext.addInitScript(() => { localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"); });
    const adminPage = await adminContext.newPage();
    const errors = [];
    adminPage.on("pageerror", (error) => errors.push(error.message));
    await setupRoutes(adminPage);

    const adminLoginResp = await adminContext.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "test-admin-password" },
    });
    assert.equal(adminLoginResp.status(), 200);

    const createResp = await adminContext.request.post(`${origin}/api/users`, {
      data: { fio: "Петров Пётр", password: "employee-password-123", permissions: ["repairs"] },
    });
    assert.equal(createResp.status(), 201);

    await adminPage.goto(origin);
    await adminPage.waitForFunction(() => window.aggregatorAuthState?.ready);
    await adminPage.locator("#settings-toggle").click();
    await adminPage.locator("#settings-tab-users").click();

    const employeeRow = adminPage.locator(".users-list__row").filter({
      has: adminPage.locator("summary strong", { hasText: "Петров Пётр" }),
    });
    await employeeRow.locator("summary").click();
    await employeeRow.locator("[data-user-security-toggle]").click();

    // 1. Configure daily auto-logout at 00:00 (midnight).
    await employeeRow.locator("[data-auto-logout-midnight]").click();
    await employeeRow.locator('button[type="submit"]').click();
    await employeeRow.locator('.auth-feedback[data-state="success"]').waitFor();
    assert.match(await employeeRow.locator("summary").first().textContent(), /Автовыход: 00:00/);

    // 2. Configure Google Authenticator 2FA via modal.
    await employeeRow.locator("[data-user-totp-setup]").click();
    const totpDialog = adminPage.locator("#user-totp-dialog");
    await totpDialog.waitFor({ state: "visible" });
    await totpDialog.locator("#user-totp-qr svg").waitFor({ state: "visible" });
    const rawSecret = (await totpDialog.locator("#user-totp-secret").textContent()).replace(/\s+/g, "");
    assert.equal(rawSecret.length, 32);

    const confirmCode = generateTotpCode(rawSecret, totpStepForTime(Date.now()));
    if (process.env.USER_2FA_SCREENSHOT_DIR) {
      await adminPage.screenshot({ path: join(process.env.USER_2FA_SCREENSHOT_DIR, "totp-setup-desktop.png") });
    }
    await totpDialog.locator("#user-totp-confirm-code").fill(confirmCode);
    await totpDialog.locator("#user-totp-confirm-submit").click();
    await totpDialog.waitFor({ state: "hidden" });
    assert.match(await employeeRow.locator("summary").first().textContent(), /2FA: Google Authenticator/);

    // 3. Employee logs in through the 2FA UI in a fresh browser context.
    const employeeContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await employeeContext.addInitScript(() => { localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"); });
    const employeePage = await employeeContext.newPage();
    employeePage.on("pageerror", (error) => errors.push(error.message));
    await setupRoutes(employeePage);

    await employeePage.goto(origin);
    await employeePage.locator("#auth-screen").waitFor({ state: "visible" });
    await employeePage.locator("#auth-fio").fill("Петров Пётр");
    await employeePage.locator("#auth-password").fill("employee-password-123");
    await employeePage.locator("#auth-login-button").click();

    await employeePage.locator("#auth-totp-form").waitFor({ state: "visible" });
    // Submit an invalid 6-digit code first.
    await employeePage.locator("#auth-totp-code").fill("000000");
    await employeePage.locator("#auth-totp-submit").click();
    await employeePage.locator("#auth-login-feedback").filter({ hasText: /Неверный код/ }).waitFor();

    // Advance one step for a valid code (current step may be consumed by confirmation).
    const nextCode = generateTotpCode(rawSecret, totpStepForTime(Date.now()) + 1);
    await employeePage.locator("#auth-totp-code").fill(nextCode);
    await employeePage.locator("#auth-totp-submit").click();
    await employeePage.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Петров Пётр");
    await employeeContext.close();

    // 4. Admin opens auth history dialog for employee and checks events & filters.
    await employeeRow.locator("[data-user-auth-history]").click();
    const historyDialog = adminPage.locator("#user-auth-history-dialog");
    await historyDialog.waitFor({ state: "visible" });
    await historyDialog.locator(".auth-history-item").first().waitFor({ state: "visible" });
    const historyText = await historyDialog.locator("#user-auth-history-list").textContent();
    assert.match(historyText, /Успешный вход/);
    assert.match(historyText, /Неверный код 2FA/);
    assert.match(historyText, /Подключён Google Authenticator/);
    assert.match(historyText, /Изменено расписание автовыхода/);

    // Filter by failures.
    await historyDialog.locator('[data-history-category="failures"]').click();
    await adminPage.waitForFunction(() => {
      const items = [...document.querySelectorAll("#user-auth-history-list .auth-history-item")];
      return items.length >= 1 && items.every((el) => el.classList.contains("auth-history-item--failure"));
    });
    await historyDialog.locator('[data-history-category="all"]').click();

    // Check 0 horizontal overflow on desktop (1440x900), tablet (960x600), mobile (390x844).
    for (const viewport of [
      { width: 1440, height: 900, name: "desktop" },
      { width: 960, height: 600, name: "tablet" },
      { width: 390, height: 844, name: "mobile" },
    ]) {
      await adminPage.setViewportSize({ width: viewport.width, height: viewport.height });
      const overflow = await historyDialog.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      assert.equal(overflow, false, `History dialog overflowed at ${viewport.width}x${viewport.height}`);
      if (process.env.USER_2FA_SCREENSHOT_DIR) {
        await adminPage.screenshot({ path: join(process.env.USER_2FA_SCREENSHOT_DIR, `auth-history-${viewport.name}.png`) });
      }
    }
    await historyDialog.locator("[data-user-auth-history-close]").click();
    await historyDialog.waitFor({ state: "hidden" });

    // Close settings drawer and return to desktop viewport before testing topbar logout & cross-account storage isolation.
    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await adminPage.locator("#settings-close").click();
    await adminPage.locator("#settings-drawer").waitFor({ state: "hidden" });

    // 5. Shared-device isolation: seed sensitive Admin search tabs (with wholesale purchase prices), search history, and shared clipboard,
    // then log out and verify all cross-account storage is wiped and <main> is hidden behind #auth-screen.
    await adminPage.evaluate(() => {
      localStorage.setItem("autoservice.searchState", JSON.stringify({
        activeTabId: "tab-secret",
        tabs: [{ id: "tab-secret", article: "SECRET-OEM-777", results: [{ price: 1234.56, title: "Оптовая позиция" }] }],
      }));
      localStorage.setItem("autoservice.searchHistory", JSON.stringify([{ query: "SECRET-OEM-777", brands: [] }]));
      localStorage.setItem("aggregator_order_clipboard_v1", JSON.stringify({ ts: Date.now(), items: [{ price: 999 }] }));
      sessionStorage.setItem("repairs-verify-temp", "secret");
    });
    await adminPage.locator("#auth-logout-button").click();
    await adminPage.locator("#auth-screen").waitFor({ state: "visible" });
    const postLogoutCheck = await adminPage.evaluate(() => ({
      searchState: localStorage.getItem("autoservice.searchState"),
      searchHistoryEntries: JSON.parse(localStorage.getItem("autoservice.searchHistory") ?? "[]"),
      clipboard: localStorage.getItem("aggregator_order_clipboard_v1"),
      sessionTemp: sessionStorage.getItem("repairs-verify-temp"),
      activeUserId: localStorage.getItem("autoservice.activeUserId"),
      mainDisplay: window.getComputedStyle(document.querySelector("main.page")).display,
    }));
    assert.equal(postLogoutCheck.searchState, null);
    assert.deepEqual(postLogoutCheck.searchHistoryEntries, []);
    assert.equal(postLogoutCheck.clipboard, null);
    assert.equal(postLogoutCheck.sessionTemp, null);
    assert.equal(postLogoutCheck.activeUserId, null);
    assert.equal(postLogoutCheck.mainDisplay, "none");

    // Also verify account-switch cleanup when a previous user's activeUserId and cached state remain on disk without explicit logout.
    await adminPage.evaluate(() => {
      localStorage.setItem("autoservice.activeUserId", "stale-other-user-id");
      localStorage.setItem("autoservice.searchState", JSON.stringify({
        activeTabId: "tab-stale",
        tabs: [{ id: "tab-stale", article: "STALE-PRICE", results: [{ price: 555 }] }],
      }));
      localStorage.setItem("autoservice.searchHistory", JSON.stringify([{ query: "STALE-PRICE", brands: [] }]));
    });
    const reloginResp = await adminContext.request.post(`${origin}/api/auth/login`, {
      data: {
        fio: "Администратор",
        password: "test-admin-password",
      },
    });
    assert.equal(reloginResp.status(), 200);
    await adminPage.reload();
    await adminPage.waitForFunction(() => window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user?.fio === "Администратор");
    const postSwitchCheck = await adminPage.evaluate(() => ({
      searchState: localStorage.getItem("autoservice.searchState"),
      searchHistoryEntries: JSON.parse(localStorage.getItem("autoservice.searchHistory") ?? "[]"),
      articleInputValue: document.querySelector("#article-input")?.value ?? "",
      activeUserId: localStorage.getItem("autoservice.activeUserId"),
      mainDisplay: window.getComputedStyle(document.querySelector("main.page")).display,
    }));
    assert.equal(postSwitchCheck.searchState, null);
    assert.deepEqual(postSwitchCheck.searchHistoryEntries, []);
    assert.equal(postSwitchCheck.articleInputValue, "");
    assert.equal(typeof postSwitchCheck.activeUserId, "string");
    assert.notEqual(postSwitchCheck.activeUserId, "stale-other-user-id");
    assert.notEqual(postSwitchCheck.mainDisplay, "none");

    assert.deepEqual(errors, []);
    await adminContext.close();
  } finally {
    if (browser) await browser.close();
    auth.close();
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
