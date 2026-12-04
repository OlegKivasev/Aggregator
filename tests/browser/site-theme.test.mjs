import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("New Year theme toggles globally from Settings, renders non-blocking garland and snow across users and viewports", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-theme-browser-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-browser-pass");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  const screenshotDir = process.env.THEME_SCREENSHOT_DIR || "";
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

  const intercept = async (page, origin) => {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.href === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || /^\/api\/(?:auth\/|users(?:$|\?)|ui-preferences\/theme$)/.test(url.pathname)) {
        return route.continue();
      }
      const responses = {
        "/api/suppliers/sessions": { sessions: [] },
        "/api/applicability/api-key": { configured: false, persistent: false, maskedKey: null },
        "/api/applicability/proxies": {
          persistent: false,
          activeRouteId: null,
          proxies: [],
          directLimited: false,
          usage: { requestCount: 0 },
          directUsage: { requestCount: 0, secondsUntilReset: null },
        },
        "/api/garage/vehicles": { vehicles: [] },
      };
      return route.fulfill({ json: responses[url.pathname] ?? { articles: [], brandCounts: [], hasMore: false } });
    });
  };

  try {
    await new Promise((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });

    // Admin context
    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminLogin = await adminContext.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-browser-pass" },
    });
    assert.equal(adminLogin.status(), 200);
    const createEmp = await adminContext.request.post(`${origin}/api/users`, {
      data: { fio: "Сотрудник Петров", password: "emp-browser-pass", permissions: ["markup"] },
    });
    assert.equal(createEmp.status(), 201);

    const adminPage = await adminContext.newPage();
    const errors = [];
    adminPage.on("pageerror", (err) => errors.push(err.message));
    await intercept(adminPage, origin);

    await adminPage.goto(origin);
    await adminPage.waitForFunction(() => window.aggregatorAuthState?.ready);
    await adminPage.waitForLoadState("networkidle");

    // Default state: no garland, snow canvas, logo hat, or search snow visible.
    assert.equal(await adminPage.locator("#ny-garland").count(), 0);
    assert.equal(await adminPage.locator("#ny-snow-canvas").count(), 0);
    assert.equal(await adminPage.locator("#app-favicon").getAttribute("href"), "/favicon.svg");
    assert.equal(await adminPage.locator(".ny-logo-decor").isVisible(), false);
    assert.equal(await adminPage.locator(".search-toolbar .ny-search-snow__cap--left").isVisible(), false);

    // Open Settings -> Appearance -> Enable New Year theme.
    await adminPage.locator("#settings-toggle").click();
    await adminPage.locator("#settings-tab-appearance").click();
    assert.equal(await adminPage.locator("#appearance-settings").isVisible(), true);

    const savePromise = adminPage.waitForResponse(
      (res) => new URL(res.url()).pathname === "/api/ui-preferences/theme" && res.request().method() === "PUT",
    );
    await adminPage.locator('[data-theme-card="new-year"]').click();
    const saveResponse = await savePromise;
    assert.equal(saveResponse.status(), 200);
    await adminPage.locator("#appearance-feedback").getByText("Новогодняя тема включена для всех сотрудников.").waitFor();

    if (screenshotDir) {
      await adminPage.waitForTimeout(260);
      await adminPage.screenshot({ path: join(screenshotDir, "ny-settings-desktop.png") });
    }

    // Adjust garland blink intensity, blink speed, and snow speed sliders -> live CSS vars + single persisted PUT.
    const setRange = async (selector, value) => {
      const putPromise = adminPage.waitForResponse(
        (res) => new URL(res.url()).pathname === "/api/ui-preferences/theme" && res.request().method() === "PUT",
      );
      await adminPage.locator(selector).evaluate((el, nextValue) => {
        el.value = String(nextValue);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, value);
      return (await putPromise).json();
    };

    const updatedIntensity = await setRange("#appearance-garland-intensity", 95);
    assert.equal(updatedIntensity.garlandBlinkIntensity, 95);
    assert.equal(await adminPage.locator("#appearance-garland-intensity-value").textContent(), "95%");

    const updatedSpeed = await setRange("#appearance-garland-speed", 2.5);
    assert.equal(updatedSpeed.garlandBlinkSpeed, 2.5);
    assert.equal(await adminPage.locator("#appearance-garland-speed-value").textContent(), "2,5×");

    const updatedSnowSpeed = await setRange("#appearance-snow-speed", 2);
    assert.equal(updatedSnowSpeed.snowSpeed, 2);
    assert.equal(await adminPage.locator("#appearance-snow-speed-value").textContent(), "2,0×");

    const cssVars = await adminPage.evaluate(() => {
      const style = document.documentElement.style;
      return {
        blinkSpeed: style.getPropertyValue("--ny-blink-speed"),
        bulbDim: Number(style.getPropertyValue("--ny-bulb-dim")),
        blinkState: document.documentElement.dataset.nyBlink,
      };
    });
    assert.equal(cssVars.blinkSpeed, "2.5");
    assert.ok(cssVars.bulbDim < 0.25, `Expected deep blink dim < 0.25 at 95%, got ${cssVars.bulbDim}`);
    assert.equal(cssVars.blinkState, "on");

    await adminPage.locator("#settings-close").click();

    // Verify garland, snow, logo hat, search snow, and festive favicon are active and non-blocking.
    assert.equal(await adminPage.locator("#app-favicon").getAttribute("href"), "/favicon-ny.svg");
    assert.equal(await adminPage.locator(".ny-logo-decor").isVisible(), true);
    assert.equal(await adminPage.locator(".search-toolbar .ny-search-snow__cap--left").isVisible(), true);
    assert.equal(await adminPage.locator(".search-toolbar .ny-search-snow__cap--right").isVisible(), true);
    const desktopMetrics = await adminPage.evaluate(() => {
      const garland = document.querySelector("#ny-garland");
      const snow = document.querySelector("#ny-snow-canvas");
      const logoDecor = document.querySelector(".ny-logo-decor");
      const searchSnow = document.querySelector(".search-toolbar .ny-search-snow");
      const toolbar = document.querySelector("#auth-toolbar");
      const garlandStyle = garland ? getComputedStyle(garland) : null;
      const snowStyle = snow ? getComputedStyle(snow) : null;
      const toolbarRect = toolbar?.getBoundingClientRect();
      return {
        theme: document.documentElement.dataset.theme,
        garlandCount: garland ? garland.querySelectorAll(".ny-bulb").length : 0,
        garlandPointer: garlandStyle?.pointerEvents,
        snowPointer: snowStyle?.pointerEvents,
        logoDecorPointer: logoDecor ? getComputedStyle(logoDecor).pointerEvents : null,
        searchSnowPointer: searchSnow ? getComputedStyle(searchSnow).pointerEvents : null,
        toolbarTop: toolbarRect?.top ?? 0,
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    assert.equal(desktopMetrics.theme, "new-year");
    assert.ok(desktopMetrics.garlandCount >= 12, `Expected >= 12 bulbs, got ${desktopMetrics.garlandCount}`);
    assert.equal(desktopMetrics.garlandPointer, "none");
    assert.equal(desktopMetrics.snowPointer, "none");
    assert.equal(desktopMetrics.logoDecorPointer, "none");
    assert.equal(desktopMetrics.searchSnowPointer, "none");
    assert.ok(desktopMetrics.toolbarTop >= 44, `Expected toolbar clearance >= 44px, got ${desktopMetrics.toolbarTop}`);
    assert.equal(desktopMetrics.overflowX, false);

    if (screenshotDir) {
      await adminPage.waitForTimeout(250);
      await adminPage.screenshot({ path: join(screenshotDir, "ny-workspace-desktop.png") });
      await adminPage.screenshot({
        path: join(screenshotDir, "ny-logo-closeup.png"),
        clip: { x: 0, y: 40, width: 320, height: 100 },
      });
      await adminPage.screenshot({
        path: join(screenshotDir, "ny-search-closeup.png"),
        clip: { x: 380, y: 205, width: 1020, height: 110 },
      });
    }

    // Mobile viewport check (390x844).
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await adminPage.waitForTimeout(250);
    const mobileMetrics = await adminPage.evaluate(() => {
      const toolbarRect = document.querySelector("#auth-toolbar")?.getBoundingClientRect();
      return {
        garlandCount: document.querySelectorAll("#ny-garland .ny-bulb").length,
        toolbarTop: toolbarRect?.top ?? 0,
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    assert.ok(mobileMetrics.garlandCount >= 6);
    assert.ok(mobileMetrics.toolbarTop >= 30, `Expected mobile toolbar clearance >= 30px, got ${mobileMetrics.toolbarTop}`);
    assert.equal(mobileMetrics.overflowX, false);

    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "ny-workspace-mobile.png") });
    }

    // Separate unauthenticated browser context: login screen gets the New Year theme automatically!
    const guestContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const guestPage = await guestContext.newPage();
    guestPage.on("pageerror", (err) => errors.push(err.message));
    await intercept(guestPage, origin);
    await guestPage.goto(origin);
    await guestPage.waitForFunction(() => document.documentElement.dataset.theme === "new-year");
    assert.equal(await guestPage.locator("#auth-screen").isVisible(), true);
    assert.equal(await guestPage.locator("#ny-garland").count(), 1);
    assert.equal(await guestPage.locator("#ny-snow-canvas").count(), 1);

    if (screenshotDir) {
      await guestPage.waitForTimeout(250);
      await guestPage.screenshot({ path: join(screenshotDir, "ny-login-desktop.png") });
    }

    // Login as non-admin employee in that context -> still sees New Year theme, no settings button.
    const empLogin = await guestContext.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Сотрудник Петров", password: "emp-browser-pass" },
    });
    assert.equal(empLogin.status(), 200);
    await guestPage.reload();
    await guestPage.waitForFunction(() => window.aggregatorAuthState?.ready && document.documentElement.dataset.theme === "new-year");
    assert.equal(await guestPage.locator("#settings-toggle").isVisible(), false);
    assert.equal(await guestPage.locator("#ny-garland").count(), 1);
    assert.equal(await guestPage.locator("#ny-snow-canvas").count(), 1);
    await guestContext.close();

    // Admin toggles snow off, then switches back to default theme.
    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await adminPage.locator("#settings-toggle").click();
    await adminPage.locator("#settings-tab-appearance").click();

    const snowOffPromise = adminPage.waitForResponse(
      (res) => new URL(res.url()).pathname === "/api/ui-preferences/theme" && res.request().method() === "PUT",
    );
    await adminPage.locator('label[for="appearance-snow-toggle"]').click();
    assert.equal((await snowOffPromise).status(), 200);
    assert.equal(await adminPage.locator("#ny-snow-canvas").count(), 0);
    assert.equal(await adminPage.locator("#ny-garland").count(), 1);

    const resetPromise = adminPage.waitForResponse(
      (res) => new URL(res.url()).pathname === "/api/ui-preferences/theme" && res.request().method() === "PUT",
    );
    await adminPage.locator('[data-theme-card="default"]').click();
    assert.equal((await resetPromise).status(), 200);
    assert.equal(await adminPage.locator("#ny-garland").count(), 0);
    assert.equal(await adminPage.locator("#ny-snow-canvas").count(), 0);
    assert.equal(await adminPage.locator("#app-favicon").getAttribute("href"), "/favicon.svg");
    assert.equal(await adminPage.locator(".ny-logo-decor").isVisible(), false);
    assert.equal(await adminPage.locator(".search-toolbar .ny-search-snow__cap--left").isVisible(), false);
    assert.equal(await adminPage.evaluate(() => document.documentElement.dataset.theme ?? ""), "");

    assert.deepEqual(errors, []);
    await adminContext.close();
  } finally {
    await browser?.close();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
