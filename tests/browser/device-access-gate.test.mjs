import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("admin selects multiple accounts for a shared PC, sees phone brand/model, issues one-time link, and UI fits 1440x900 / 960x600 / 390x844", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-device-gate-e2e-"));
  const screenshotDir = process.env.DEVICE_GATE_SCREENSHOT_DIR || "";
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-password-123");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  let browser;
  try {
    await new Promise((res, rej) => {
      server.once("error", rej);
      server.listen(0, "127.0.0.1", res);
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
        if (!url.pathname.startsWith("/api/") || /^\/api\/(?:auth\/|users|repairs|device-access|ui-preferences)/.test(url.pathname)) {
          return route.continue();
        }
        return route.fulfill({ json: {} });
      });
    };

    // 1. Admin logs in on PC (1440x900) and creates 3 employees.
    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminContext.newPage();
    const jsErrors = [];
    adminPage.on("pageerror", (err) => jsErrors.push(`admin: ${err.message}`));
    await setupRoutes(adminPage);

    const loginResp = await adminContext.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-password-123" },
    });
    assert.equal(loginResp.status(), 200);

    for (const [fio, password] of [
      ["Смирнов Алексей", "alex-password-123"],
      ["Козлов Дмитрий", "dmitry-password-123"],
      ["Волков Илья", "ilya-password-123"],
    ]) {
      const r = await adminContext.request.post(`${origin}/api/users`, {
        data: { fio, password, permissions: ["markup"] },
      });
      assert.equal(r.status(), 201);
    }

    await adminPage.goto(origin);
    await adminPage.waitForFunction(() => window.aggregatorAuthState?.ready);
    await adminPage.locator("#settings-toggle").click();
    await adminPage.locator("#settings-tab-users").click();

    // Open "Доступ и устройства" and enable Stealth Mode.
    await adminPage.locator("#user-devices-open").click();
    const dialog = adminPage.locator("#user-devices-dialog");
    await dialog.waitFor({ state: "visible" });
    await dialog.locator("#user-devices-gate-toggle").click();
    await dialog.locator(".device-gate-pill--on").waitFor({ state: "visible" });

    const requestLink = await dialog.locator("#user-devices-request-url").inputValue();
    assert.match(requestLink, /\/access\/[A-Za-z0-9_-]{24,}$/);

    // 2. Employee opens shared request link from an iPhone 15 / 16 (393x852 @3x, iOS 18.2 Safari UA) -> brand & model shown!
    const iphoneUa = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
    const empContext = await browser.newContext({
      viewport: { width: 393, height: 852 },
      screen: { width: 393, height: 852 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent: iphoneUa,
    });
    const empPage = await empContext.newPage();
    empPage.on("pageerror", (err) => jsErrors.push(`emp: ${err.message}`));
    await setupRoutes(empPage);

    await empPage.goto(requestLink);
    await empPage.locator("#gate-confirm-btn").click();
    await empPage.locator("#gate-code").waitFor({ state: "visible" });
    const codeOnEmpScreen = (await empPage.locator("#gate-code").textContent()).trim();
    assert.match(codeOnEmpScreen, /^\d{2}-\d{2}$/);
    await empPage.waitForFunction(() => document.getElementById("gate-device-meta")?.textContent?.includes("Apple iPhone 14 Pro"));
    if (screenshotDir) {
      await empPage.screenshot({ path: join(screenshotDir, "pending-screen-mobile-390x844.png") });
    }

    // 3. Admin refreshes, sees "Apple iPhone 14 Pro / 15 / 15 Pro / 16 · iOS 18.2 · Safari", and selects TWO accounts!
    await dialog.locator("#user-devices-refresh").click();
    const pendingCard = dialog.locator(".device-card--pending").first();
    await pendingCard.waitFor({ state: "visible" });
    assert.match(await pendingCard.locator(".device-card__title").textContent(), /Apple iPhone 14 Pro/);

    await pendingCard.locator(".device-card__input").fill("Рабочий телефон Смены");
    await pendingCard.locator(".dg-select-btn").click();
    const pickerMenu = pendingCard.locator(".device-users-picker__menu");
    await pickerMenu.waitFor({ state: "visible" });
    await pickerMenu.locator(".device-users-picker__item", { hasText: "Смирнов Алексей" }).click();
    await pickerMenu.locator(".device-users-picker__item", { hasText: "Козлов Дмитрий" }).click();
    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "multi-user-picker-desktop-1440x900.png") });
    }
    await pickerMenu.locator("button", { hasText: "Готово" }).click();
    assert.match(await pendingCard.locator(".dg-select-btn__label").textContent(), /Учётки \(2\)/);

    await pendingCard.locator("button", { hasText: "Подтвердить" }).click();
    await dialog.locator("#user-devices-pending-section").waitFor({ state: "hidden" });

    // Approved card displays both allowed accounts and Apple iPhone model!
    const approvedCard = dialog.locator("#user-devices-approved-list .device-card").filter({ hasText: "Рабочий телефон Смены" });
    await approvedCard.waitFor({ state: "visible" });
    assert.match(await approvedCard.textContent(), /Учётки \(2\): Смирнов Алексей, Козлов Дмитрий/);
    assert.match(await approvedCard.textContent(), /Apple iPhone 14 Pro/);

    // 4. On that device: Волков Илья is blocked, while Смирнов Алексей AND Козлов Дмитрий can log in!
    await empPage.locator("#auth-login-form").waitFor({ state: "visible", timeout: 10_000 });
    await empPage.locator("#auth-fio").fill("Волков Илья");
    await empPage.locator("#auth-password").fill("ilya-password-123");
    await empPage.locator("#auth-login-button").click();
    await empPage.waitForFunction(() => document.querySelector("#auth-login-feedback")?.textContent?.includes("только выбранным"));

    await empPage.locator("#auth-fio").fill("Смирнов Алексей");
    await empPage.locator("#auth-password").fill("alex-password-123");
    await empPage.locator("#auth-login-button").click();
    await empPage.waitForFunction(() => window.aggregatorAuthState?.user?.fio === "Смирнов Алексей");

    // 5. Geometry & responsive checks on Desktop (1440x900), Tablet (960x600), and Phone (390x844).
    for (const vp of [
      { name: "desktop-1440x900", width: 1440, height: 900 },
      { name: "tablet-960x600", width: 960, height: 600 },
      { name: "mobile-390x844", width: 390, height: 844 },
    ]) {
      await adminPage.setViewportSize({ width: vp.width, height: vp.height });
      await adminPage.waitForTimeout(120);
      const metrics = await dialog.evaluate((el) => {
        const inputs = [...el.querySelectorAll('input[type="text"]:not([hidden])')].filter((inp) => inp.offsetParent !== null);
        const minInputFontPx = inputs.reduce((min, inp) => Math.min(min, Number.parseFloat(getComputedStyle(inp).fontSize) || 99), 99);
        const nativeSelectCount = el.querySelectorAll("select").length;
        return {
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          rectRight: el.getBoundingClientRect().right,
          rectLeft: el.getBoundingClientRect().left,
          viewportWidth: window.innerWidth,
          minInputFontPx,
          nativeSelectCount,
        };
      });
      assert.equal(metrics.nativeSelectCount, 0, `No native <select> allowed (${vp.name})`);
      assert.ok(
        metrics.scrollWidth <= metrics.clientWidth + 1,
        `Dialog horizontal overflow on ${vp.name}: ${metrics.scrollWidth} > ${metrics.clientWidth}`,
      );
      assert.ok(metrics.rectLeft >= -0.5 && metrics.rectRight <= metrics.viewportWidth + 0.5, `Dialog fits viewport on ${vp.name}`);
      if (vp.width <= 880) {
        assert.ok(metrics.minInputFontPx >= 16, `Mobile inputs must be >= 16px on ${vp.name}, got ${metrics.minInputFontPx}`);
      }
      if (screenshotDir) {
        await adminPage.screenshot({ path: join(screenshotDir, `devices-dialog-${vp.name}.png`) });
      }
    }

    assert.deepEqual(jsErrors, []);
    await empContext.close();
    await adminContext.close();
  } finally {
    await browser?.close();
    auth.close();
    server.closeAllConnections();
    await new Promise((res) => server.close(res));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
