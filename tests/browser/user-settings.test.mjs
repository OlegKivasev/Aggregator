import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

// These accounts and their passwords exist only in the temporary test database.
test("user settings edit accounts, preserve passwords, and hide navigation for a single assigned form", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-user-settings-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const repairSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET = "isolated-user-settings-repair-secret";
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"), auth,
  });
  let browser;
  try {
    await new Promise((resolvePromise, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolvePromise); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const sourceStatuses = await fetch(`${origin}/api/integration/1c/repairs/statuses`, { method: "PUT",
      headers: { Authorization: `Bearer ${repairSecret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ statuses: ["В работе", "Готов к проверке", "Обратить внимание", "Отложен до согласования"] }) });
    assert.equal(sourceStatuses.status, 200);
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => { localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"); });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.href === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || /^\/api\/(?:auth\/|users(?:$|\/positions$)|repairs)/.test(url.pathname)) return route.continue();
      const responses = {
        "/api/suppliers/sessions": { sessions: [] },
        "/api/applicability/api-key": { configured: false, persistent: false, maskedKey: null },
        "/api/applicability/proxies": { persistent: false, activeRouteId: null, proxies: [], directLimited: false, usage: { requestCount: 0 }, directUsage: { requestCount: 0, secondsUntilReset: null } },
        "/api/garage/vehicles": { vehicles: [] },
      };
      return route.fulfill({ json: responses[url.pathname] ?? { articles: [], brandCounts: [], hasMore: false } });
    });
    const login = async (fio, password) => {
      const response = await context.request.post(`${origin}/api/auth/login`, { data: { fio, password } });
      assert.equal(response.status(), 200);
    };
    const ready = async () => {
      await page.waitForFunction(() => window.aggregatorAuthState?.ready);
      await page.waitForLoadState("networkidle");
    };
    const openSettings = async () => {
      await page.locator("#settings-toggle").click();
      await page.locator("#settings-tab-users").click();
    };
    const userRow = (fio) => page.locator(".users-list__row").filter({ has: page.locator("summary strong", { hasText: fio }) });
    await login("Администратор", "test-admin-password");
    await page.goto(origin);
    await ready();
    assert.equal(await page.locator("#auth-toolbar #settings-toggle").isVisible(), true);
    await page.locator("#applicability-function-tab").click();
    await page.locator("#settings-toggle").click();
    assert.equal(await page.locator("#settings-drawer").isVisible(), true);
    await page.locator("#settings-close").click();
    await page.locator("#markup-function-tab").click();
    await openSettings();
    const create = page.locator("#user-create-form");
    const createDialog = page.locator("#user-create-dialog");
    const createOpen = page.locator("#user-create-open");
    assert.equal(await create.isVisible(), false);
    const assertSettingsLayout = async () => {
      const state = await page.locator("#settings-drawer > .settings-drawer__panel").evaluate((panel) => {
        const nav = panel.querySelector("#settings-nav").getBoundingClientRect();
        const content = panel.querySelector("#settings-workspace-content").getBoundingClientRect();
        const openSections = [...panel.querySelectorAll("#settings-workspace-content > details[open]")].map((el) => el.id);
        return {
          overflow: panel.scrollWidth > panel.clientWidth + 1,
          navWidth: nav.width,
          contentWidth: content.width,
          sideBySide: nav.right <= content.left + 1,
          openSections,
        };
      });
      assert.equal(state.overflow, false);
      assert.deepEqual(state.openSections, ["users-settings"]);
      return state;
    };
    const desktopLayout = await assertSettingsLayout();
    assert.equal(desktopLayout.sideBySide, true);
    if (process.env.USER_SETTINGS_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.USER_SETTINGS_SCREENSHOT_DIR, "settings-overview-desktop.png"), fullPage: true });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileLayout = await assertSettingsLayout();
    assert.equal(mobileLayout.sideBySide, false);
    if (process.env.USER_SETTINGS_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.USER_SETTINGS_SCREENSHOT_DIR, "settings-overview-mobile.png"), fullPage: true });
    }
    const positions = page.locator("#user-positions-dialog");
    await page.locator("#user-positions-open").click();
    await positions.getByRole("button", { name: "Новая должность" }).click();
    assert.equal(await positions.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
    await positions.getByRole("textbox", { name: "Название" }).fill("Механик");
    await positions.locator('#user-position-permissions input[value="repairs"]').check();
    await positions.getByRole("tab", { name: /Заказ-наряды/ }).click();
    assert.equal(await positions.locator('[data-repairs-preset="mechanic_view"]').getAttribute("aria-pressed"), "true", "Default repairs preset is mechanic_view");
    assert.equal(await positions.locator("#user-position-order-restrictions-card").isVisible(), false, "Manager 1C order restrictions must be hidden in mechanic_view");
    assert.equal(await positions.locator("#user-position-allowed-statuses-box").isVisible(), false, "Allowed statuses box hidden when status change disabled");
    assert.equal(await positions.locator("#user-position-draft-fields-box").isVisible(), false, "Draft fields box hidden when drafts disabled");
    assert.equal(await positions.locator('input[name="canViewCustomerHistory"]').isChecked(), false, "Customer history must be unchecked by default");
    assert.equal(await positions.locator('input[name="headerFieldKeySlot"]').isChecked(), false, "Key slot header field must be unchecked by default");
    assert.equal(await positions.locator('input[name="headerFieldVin"]').isChecked(), true, "VIN header field is checked by default");
    assert.equal(await positions.locator('input[name="headerFieldMileage"]').isChecked(), true, "Mileage header field is checked by default");
    await positions.getByRole("checkbox", { name: "Скрывать артикул" }).check();
    await positions.getByRole("checkbox", { name: "Скрывать бренд" }).check();
    await positions.getByRole("button", { name: "Сохранить" }).click();
    await positions.getByText(/Разделы: Заказ-наряды/).waitFor();
    await positions.getByText(/Артикул скрыт · Бренд скрыт/).waitFor();
    await positions.getByRole("button", { name: "Изменить должность Механик" }).click();
    await positions.getByRole("textbox", { name: "Название" }).fill("Мастер цеха");
    await positions.getByRole("tab", { name: /Заказ-наряды/ }).click();
    const allOpen = positions.getByRole("checkbox", { name: "Показывать наряды всех ответственных" });
    const showStatus = positions.getByRole("checkbox", { name: "Показывать статус" });
    const showAssignee = positions.getByRole("checkbox", { name: "Показывать исполнителя" });
    const draftStatus = positions.locator("#user-position-statuses").getByRole("checkbox", { name: "Отложен до согласования" });
    assert.equal(await allOpen.isChecked(), false);
    await allOpen.check();
    await showAssignee.check();
    await draftStatus.check();
    await positions.getByRole("button", { name: "Сохранить" }).click();
    await positions.getByText(/Все ответственные · Отложен до согласования · Артикул скрыт · Бренд скрыт/).waitFor();
    await positions.getByRole("button", { name: "Изменить должность Мастер цеха" }).click();
    await positions.getByRole("tab", { name: /Заказ-наряды/ }).click();
    assert.equal(await allOpen.isChecked(), true);
    assert.equal(await showStatus.isChecked(), false);
    assert.equal(await showAssignee.isChecked(), true);
    assert.equal(await draftStatus.isChecked(), true);
    if (process.env.USER_SETTINGS_SCREENSHOT_DIR) {
      await positions.locator(".user-positions-panels").evaluate((el) => { el.scrollTop = 0; });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.screenshot({ path: join(process.env.USER_SETTINGS_SCREENSHOT_DIR, "positions-editor-desktop.png"), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await positions.locator(".user-positions-panels").evaluate((el) => { el.scrollTop = 0; });
      await page.screenshot({ path: join(process.env.USER_SETTINGS_SCREENSHOT_DIR, "positions-editor-mobile.png"), fullPage: true });
    }
    await positions.getByRole("button", { name: "Закрыть должности" }).click();
    const createRequests = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/users" && request.method() === "POST") createRequests.push(request);
    });
    await createOpen.click();
    assert.equal(await createDialog.isVisible(), true);
    assert.equal(await create.locator("#user-permissions").count(), 0, "Create user dialog must not have per-user section checkboxes");
    assert.equal(await create.locator("#user-fio").evaluate((element) => element === document.activeElement), true);
    await create.locator("#user-fio").fill("Отменённый пользователь");
    await create.locator("#user-password").fill("cancelled-test-password");
    await create.getByRole("button", { name: "Отмена", exact: true }).click();
    await createDialog.waitFor({ state: "hidden" });
    assert.equal(createRequests.length, 0);
    assert.equal(await createOpen.evaluate((element) => element === document.activeElement), true);
    await createOpen.click();
    assert.equal(await create.locator("#user-fio").inputValue(), "");
    assert.equal(await create.locator("#user-password").inputValue(), "");
    assert.equal(await create.locator("#user-position").inputValue(), "");
    assert.equal(await create.locator("input[type=checkbox]:checked").count(), 0);
    await create.locator("#user-fio").fill("Пробное имя");
    assert.equal(await createDialog.evaluate((element) => element.scrollWidth <= element.clientWidth), true);
    if (process.env.USER_SETTINGS_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.USER_SETTINGS_SCREENSHOT_DIR, "user-create-mobile.png"), fullPage: true });
    }
    await page.keyboard.press("Escape");
    await createDialog.waitFor({ state: "hidden" });
    await createOpen.click();
    assert.equal(await create.locator("#user-fio").inputValue(), "");
    await createDialog.getByRole("button", { name: "Закрыть создание пользователя" }).click();
    await createDialog.waitFor({ state: "hidden" });
    assert.equal(createRequests.length, 0);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await createOpen.click();
    await create.locator("#user-fio").fill("Администратор");
    await create.locator("#user-password").fill("original-test-password");
    await create.locator('[type="submit"]').click();
    await create.getByText("User with this FIO already exists", { exact: true }).waitFor();
    assert.equal(await createDialog.isVisible(), true);
    assert.equal(await create.locator("#user-fio").inputValue(), "Администратор");
    assert.equal(await create.locator("#user-password").inputValue(), "original-test-password");
    await create.locator("#user-fio").fill("Иванов Иван Иванович");
    await create.locator("#user-password").fill("original-test-password");
    await create.locator(".password-toggle").click();
    assert.equal(await create.locator("#user-password").getAttribute("type"), "text");
    await create.locator(".password-toggle").click();
    assert.equal(await create.locator("#user-password").getAttribute("type"), "password");
    await create.locator("#user-position").selectOption({ label: "Мастер цеха" });
    assert.match(await create.locator("#user-create-position-perms").textContent(), /Разделы должности: Заказ-наряды/);
    if (process.env.USER_SETTINGS_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.USER_SETTINGS_SCREENSHOT_DIR, "user-create-desktop.png"), fullPage: true });
    }
    await create.locator('[type="submit"]').click();
    await userRow("Иванов").waitFor();
    await createDialog.waitFor({ state: "hidden" });
    assert.equal(createRequests.length, 2);
    assert.equal(await userRow("Отменённый").count(), 0);
    const employee = userRow("Иванов");
    assert.equal(await employee.locator("summary").getByText("Мастер цеха", { exact: true }).isVisible(), true);
    assert.equal(await userRow("Администратор").locator(".users-list__presence").getAttribute("data-presence-state"), "online");
    assert.equal(await userRow("Администратор").locator(".users-list__presence-text").textContent(), "В сети");
    assert.equal(await employee.locator(".users-list__presence").getAttribute("data-presence-state"), "never");
    assert.equal(await employee.locator(".users-list__presence-text").textContent(), "Ещё не заходил");
    assert.match(await page.locator("#users-online-summary").textContent(), /В сети: 1 из 2/);
    assert.equal(await employee.getAttribute("open"), null);
    assert.equal(await employee.locator("form").isVisible(), false);
    await employee.locator("summary").click();
    assert.equal(await employee.locator("fieldset.supplier-options__list").count(), 0, "User edit card must not have per-user section checkboxes");
    assert.match(await employee.locator("[data-user-position-perms]").textContent(), /Разделы должности: Заказ-наряды/);
    const fioField = employee.locator('[name="fio"]');
    const positionField = employee.locator('[name="positionId"]');
    assert.equal(await positionField.locator("option:checked").textContent(), "Мастер цеха");
    const passwordField = employee.locator('[name="password"]');
    const eye = employee.locator(".password-toggle");
    assert.equal(await passwordField.inputValue(), "");
    await passwordField.fill("replacement-test-password");
    await eye.click();
    assert.equal(await passwordField.getAttribute("type"), "text");
    assert.equal(await eye.getAttribute("aria-pressed"), "true");
    await eye.click();
    assert.equal(await passwordField.getAttribute("type"), "password");
    await eye.click();
    await fioField.focus();
    assert.equal(await passwordField.getAttribute("type"), "password");
    await fioField.fill("Петров Пётр Петрович");
    const savedEmployee = userRow("Петров");
    await employee.locator('[type="submit"]').click();
    await savedEmployee.getByText("Изменения сохранены.", { exact: true }).waitFor();
    assert.equal(await savedEmployee.locator('[name="password"]').inputValue(), "");
    assert.equal(await savedEmployee.locator(".users-list__delete img").getAttribute("src"), "/recycle-bin.png");
    assert.equal(await savedEmployee.locator(".users-list__delete").evaluate((element) => element.getBoundingClientRect().width), 40);
    assert.equal(await userRow("Администратор").locator(".users-list__delete").count(), 0);
    const oldLogin = await context.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Петров Пётр Петрович", password: "original-test-password" },
    });
    assert.equal(oldLogin.status(), 401);

    // A server rejection keeps entered edits available for correction.
    await savedEmployee.locator('[name="fio"]').fill("Администратор");
    await savedEmployee.locator('[type="submit"]').click();
    await savedEmployee.getByText("User with this FIO already exists", { exact: true }).waitFor();
    assert.equal(await savedEmployee.locator('[name="fio"]').inputValue(), "Администратор");
    await savedEmployee.locator('[name="fio"]').fill("Петров Пётр Петрович");
    await savedEmployee.locator('[type="submit"]').click();
    await savedEmployee.getByText("Изменения сохранены.", { exact: true }).waitFor();

    // Update position sections to ["markup", "applicability"] -> employee card immediately reflects new sections!
    await page.locator("#user-positions-open").click();
    await positions.getByRole("button", { name: "Изменить должность Мастер цеха" }).click();
    await positions.locator('#user-position-permissions input[value="repairs"]').uncheck();
    await positions.locator('#user-position-permissions input[value="markup"]').check();
    await positions.locator('#user-position-permissions input[value="applicability"]').check();
    await positions.getByRole("button", { name: "Сохранить" }).click();
    await positions.getByText(/Разделы: Проценка, Применимость/).waitFor();
    await positions.getByRole("button", { name: "Закрыть должности" }).click();
    await savedEmployee.locator("summary").getByText(/Проценка, Применимость/).waitFor();
    if (process.env.USER_SETTINGS_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.USER_SETTINGS_SCREENSHOT_DIR, "user-settings-desktop.png"), fullPage: true });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await savedEmployee.locator("form").evaluate((form) => form.scrollWidth <= form.clientWidth), true);
    if (process.env.USER_SETTINGS_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.USER_SETTINGS_SCREENSHOT_DIR, "user-settings-mobile.png"), fullPage: true });
    }

    await login("Петров Пётр Петрович", "replacement-test-password");
    await page.goto(origin);
    await ready();
    assert.equal(await page.locator("#settings-toggle").isVisible(), false);
    assert.equal(await page.locator("#auth-logout-button").isVisible(), true);
    assert.equal(await page.locator(".function-tabs").isVisible(), true);
    assert.equal(await page.locator("#applicability-function-tab").isVisible(), true);

    // Each sole permission on the position must win over an inaccessible saved section, including empty repairs.
    for (const [permission, section] of [["markup", "markup"], ["applicability", "applicability"], ["repairs", "repairs"], ["nomenclature", "nomenclature"]]) {
      await login("Администратор", "test-admin-password");
      const users = await (await context.request.get(`${origin}/api/users`)).json();
      const user = users.users.find((user) => user.fio === "Петров Пётр Петрович");
      const pos = users.positions.find((p) => p.id === user.positionId);
      const update = await context.request.patch(`${origin}/api/users/positions`, {
        data: { id: pos.id, name: pos.name, permissions: [permission], hideArticle: pos.hideArticle, hideBrand: pos.hideBrand },
      });
      assert.equal(update.status(), 200);
      await login(user.fio, "replacement-test-password");
      await page.evaluate((value) => localStorage.setItem("autoservice.activeFunction", value), section === "markup" ? "applicability" : "markup");
      await page.reload();
      await ready();
      assert.equal(await page.locator(".function-tabs").isVisible(), false);
      assert.equal(await page.locator(`#${section}-function`).isVisible(), true);
      assert.equal(await page.locator(".function-tab.active").getAttribute("id"), `${section}-function-tab`);
      assert.equal(await page.locator(".function-content").evaluate((element) => getComputedStyle(element).gridColumnStart), "1");
      await page.setViewportSize({ width: 1440, height: 1000 });
      assert.equal(await page.locator(".function-layout").evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length), 1);
      if (section.includes("repairs")) {
        await page.locator(`#${section}-rows`).getByText("По текущему отбору заказ-нарядов нет.", { exact: true }).waitFor();
        assert.equal(await page.locator(`#${section}-function`).isVisible(), true);
      }
      await page.reload();
      await ready();
      assert.equal(await page.locator(`#${section}-function`).isVisible(), true);
    }

    await login("Администратор", "test-admin-password");
    // Simulate the employee remaining logged in on their own separate device (separate cookie jar),
    // since logging in as Admin on the shared browser context now revokes the prior browser session cookie.
    const separateDeviceLogin = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Петров Пётр Петрович", password: "replacement-test-password" }),
    });
    assert.equal(separateDeviceLogin.status, 200);
    await page.goto(origin);
    await ready();
    assert.equal(await page.locator(".function-tabs").isVisible(), true);
    await page.locator("#markup-function-tab").click();
    await openSettings();
    assert.equal(await savedEmployee.locator(".users-list__presence").getAttribute("data-presence-state"), "online");
    assert.equal(await savedEmployee.locator(".users-list__presence-text").textContent(), "В сети");
    assert.match(await page.locator("#users-online-summary").textContent(), /В сети: 2 из 2/);
    // Capture desktop + mobile screenshots with both online and offline users visible
    if (process.env.USER_SETTINGS_SCREENSHOT_DIR) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.screenshot({ path: join(process.env.USER_SETTINGS_SCREENSHOT_DIR, "users-presence-desktop.png"), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: join(process.env.USER_SETTINGS_SCREENSHOT_DIR, "users-presence-mobile.png"), fullPage: true });
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    await savedEmployee.locator("summary").click();
    page.once("dialog", (dialog) => dialog.dismiss());
    await savedEmployee.locator(".users-list__delete").click();
    assert.equal(await savedEmployee.count(), 1);
    page.once("dialog", (dialog) => dialog.accept());
    await savedEmployee.locator(".users-list__delete").click();
    await page.waitForFunction(() => document.querySelectorAll(".users-list__row").length === 1);
    const deletedLogin = await context.request.post(`${origin}/api/auth/login`, { data: { fio: "Петров Пётр Петрович", password: "replacement-test-password" } });
    assert.equal(deletedLogin.status(), 401);
    const admin = userRow("Администратор");
    await admin.locator("summary").click();
    await admin.locator('[name="fio"]').fill("Главный администратор");
    await admin.locator('[type="submit"]').click();
    await userRow("Главный администратор").getByText("Изменения сохранены.", { exact: true }).waitFor();
    assert.equal(await page.locator("#auth-user-badge").textContent(), "Главный администратор");
    await login("Главный администратор", "test-admin-password");
    await page.reload();
    await ready();
    assert.equal(await page.locator("#auth-user-badge").textContent(), "Главный администратор");
    assert.equal(await page.locator(".function-tabs").isVisible(), true);

    // Transient 502 during a server restart retries /api/auth/session without showing the login screen.
    let transientFailures = 0;
    await page.route("**/api/auth/session", async (route) => {
      if (transientFailures === 0) {
        transientFailures += 1;
        return route.fulfill({ status: 502, contentType: "text/plain", body: "Bad Gateway" });
      }
      return route.continue();
    });
    await page.reload();
    await ready();
    assert.equal(transientFailures, 1);
    assert.equal(await page.locator("#auth-screen").isVisible(), false);
    assert.equal(await page.locator("#auth-user-badge").textContent(), "Главный администратор");
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
    else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(directory, { recursive: true, force: true });
  }
});
