import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("Desktop split windows stay grouped when switching to other tabs and restore on return", async () => {
  const dir = await mkdtemp(join(tmpdir(), "split-persist-"));
  const previousDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const loginRes = await context.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "test-admin-password" },
    });
    assert.equal(loginRes.status(), 200);

    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html.desktop-workspace #dw-sidebar");

    // Open three function tabs: markup (Проценка), repairs (Заказ-наряды), customers (Покупатели)
    const openSectionItem = async (sectionId, catalogId) => {
      await page.locator(`#dw-sections-nav [data-dw-section-id="${sectionId}"]`).click();
      await page.locator(`#dw-flyout-grid [data-dw-catalog-id="${catalogId}"]`).click();
    };
    await openSectionItem("sourcing", "fn:markup");
    await page.locator("#markup-function:not([hidden])").waitFor({ state: "visible" });
    await openSectionItem("works", "fn:repairs");
    await page.locator("#repairs-function:not([hidden])").waitFor({ state: "visible" });
    await openSectionItem("works", "fn:customers");
    await page.locator("#customers-function:not([hidden])").waitFor({ state: "visible" });

    // Focus repairs and split vertically with markup via tab context menu
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]').click();
    await page.locator("#repairs-function:not([hidden])").waitFor({ state: "visible" });
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="markup"]').click({ button: "right" });
    await page.locator('#dw-tab-context-menu [data-dw-context-action="split-v"]').click();

    await page.locator(".function-content.dw-split-active.dw-split--vertical").waitFor({ state: "visible" });
    await page.locator("#dw-open-split-group.is-active").waitFor({ state: "visible" });
    assert.equal(await page.locator("#repairs-function").isVisible(), true);
    assert.equal(await page.locator("#markup-function").isVisible(), true);

    // Toggle to horizontal split so we also verify orientation preservation
    await page.locator("#dw-split-toggle-dir").click();
    await page.locator(".function-content.dw-split-active.dw-split--horizontal").waitFor({ state: "visible" });

    // 1. Switch to another open tab (customers) -> split view suspends, group stays intact in sidebar
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="customers"]').click();
    await page.locator("#customers-function:not([hidden])").waitFor({ state: "visible" });
    await page.waitForFunction(() => !document.querySelector(".function-content").classList.contains("dw-split-active"));
    await page.locator("#dw-open-split-group.is-suspended").waitFor({ state: "visible" });
    assert.equal(await page.locator("#dw-open-split-group .dw-open-tab.is-active").count(), 0);
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="customers"].is-active').count(), 1);

    // 2. Switch to Home -> split group still remains preserved
    await page.locator("#dw-home-tab").click();
    await page.locator("#dw-home-view:not([hidden])").waitFor({ state: "visible" });
    await page.locator("#dw-open-split-group.is-suspended").waitFor({ state: "visible" });

    // 3. Click one of the tabs inside the split group -> restores horizontal split with both panes visible
    await page.locator('#dw-open-split-group [data-dw-tab-key="markup"]').click();
    await page.locator(".function-content.dw-split-active.dw-split--horizontal").waitFor({ state: "visible" });
    await page.locator("#dw-open-split-group.is-active").waitFor({ state: "visible" });
    assert.equal(await page.locator("#repairs-function").isVisible(), true);
    assert.equal(await page.locator("#markup-function").isVisible(), true);
    assert.equal(await page.locator("#customers-function").isVisible(), false);

    // 4. Switch to customers again and restore via clicking the split group header
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="customers"]').click();
    await page.locator("#customers-function:not([hidden])").waitFor({ state: "visible" });
    await page.locator("#dw-open-split-group.is-suspended").waitFor({ state: "visible" });
    await page.locator("#dw-open-split-group .dw-open-split-group__head").click();
    await page.locator(".function-content.dw-split-active.dw-split--horizontal").waitFor({ state: "visible" });
    assert.equal(await page.locator("#repairs-function").isVisible(), true);
    assert.equal(await page.locator("#markup-function").isVisible(), true);

    // 5. While suspended on customers, clicking the split group exit button disbands split WITHOUT leaving customers
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="customers"]').click();
    await page.locator("#customers-function:not([hidden])").waitFor({ state: "visible" });
    await page.locator("#dw-open-split-group.is-suspended .dw-open-split-group__exit").click();
    assert.equal(await page.locator("#dw-open-split-group").count(), 0);
    assert.equal(await page.locator("#customers-function").isVisible(), true);
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]').count(), 1);
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="markup"]').count(), 1);

    // 6. Create TWO independent split pairs simultaneously — the second pair must NOT replace the first!
    await openSectionItem("sourcing", "fn:applicability");
    await page.locator("#applicability-function:not([hidden])").waitFor({ state: "visible" });

    // Pair 1: repairs + markup (horizontal)
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]').click();
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="markup"]').click({ button: "right" });
    await page.locator('#dw-tab-context-menu [data-dw-context-action="split-v"]').click();
    await page.locator(".function-content.dw-split-active.dw-split--vertical").waitFor({ state: "visible" });
    await page.locator("#dw-split-toggle-dir").click();
    await page.locator(".function-content.dw-split-active.dw-split--horizontal").waitFor({ state: "visible" });

    // Pair 2: customers + applicability (vertical)
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="customers"]').click();
    await page.locator("#customers-function:not([hidden])").waitFor({ state: "visible" });
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="applicability"]').click({ button: "right" });
    await page.locator('#dw-tab-context-menu [data-dw-context-action="split-v"]').click();
    await page.locator(".function-content.dw-split-active.dw-split--vertical").waitFor({ state: "visible" });

    // Both split groups must coexist in the sidebar!
    assert.equal(await page.locator("#dw-open-tabs-list .dw-open-split-group").count(), 2, "Two independent split pairs must coexist");
    assert.equal(await page.locator("#dw-open-tabs-list .dw-open-split-group.is-active").count(), 1);
    assert.equal(await page.locator("#dw-open-tabs-list .dw-open-split-group.is-suspended").count(), 1);
    assert.equal(await page.locator("#customers-function").isVisible(), true);
    assert.equal(await page.locator("#applicability-function").isVisible(), true);
    assert.equal(await page.locator("#repairs-function").isVisible(), false);

    // Switch back to Pair 1 -> restores horizontal split repairs + markup, Pair 2 stays suspended
    await page.locator('.dw-open-split-group [data-dw-tab-key="repairs"]').click();
    await page.locator(".function-content.dw-split-active.dw-split--horizontal").waitFor({ state: "visible" });
    assert.equal(await page.locator("#repairs-function").isVisible(), true);
    assert.equal(await page.locator("#markup-function").isVisible(), true);
    assert.equal(await page.locator("#customers-function").isVisible(), false);
    assert.equal(await page.locator("#dw-open-tabs-list .dw-open-split-group").count(), 2);

    // Switch back to Pair 2 -> restores vertical split customers + applicability, Pair 1 stays suspended
    await page.locator('.dw-open-split-group [data-dw-tab-key="applicability"]').click();
    await page.locator(".function-content.dw-split-active.dw-split--vertical").waitFor({ state: "visible" });
    assert.equal(await page.locator("#customers-function").isVisible(), true);
    assert.equal(await page.locator("#applicability-function").isVisible(), true);
    assert.equal(await page.locator("#dw-open-tabs-list .dw-open-split-group").count(), 2);

    // Closing active Pair 2 disbands ONLY Pair 2 — Pair 1 stays intact in the sidebar!
    await page.locator("#dw-close-active-tab").click();
    await page.waitForFunction(() => !document.querySelector(".function-content").classList.contains("dw-split-active"));
    assert.equal(await page.locator("#dw-open-tabs-list .dw-open-split-group").count(), 1, "Disbanding Pair 2 must keep Pair 1 intact");
    assert.equal(await page.locator('.dw-open-split-group [data-dw-tab-key="repairs"]').count(), 1);

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
    if (previousDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousDb;
    await rm(dir, { recursive: true, force: true });
  }
});
