import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integration = "/api/integration/1c/nomenclature";
const password = "test-password";

test("Order History opens Все поставщики first by default and Выполнить проверку opens a 1C workspace tab", { timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "reconcile-tab-history-"));
  const original = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const cpPartkomId = randomUUID();
  const orderId = randomUUID();

  const partkomHistory = {
    limited: false,
    orders: [{
      number: "PK-1001",
      date: "2026-12-17 10:00:00",
      items: [{
        article: "OC90",
        brand: "MAHLE",
        title: "Фильтр масляный",
        quantity: 2,
        price: 550,
        status: "Отменён",
        fulfillment: "cancelled",
        cancelledQuantity: 2,
        expectedDate: "2026-12-19",
        guaranteedDate: null,
        warehouse: "Самара",
      }],
    }],
  };
  const rosskoHistory = {
    limited: false,
    orders: [{
      number: "RS-2002",
      date: "2026-12-17 11:00:00",
      items: [{
        article: "W71294",
        brand: "MANN",
        title: "Фильтр масляный MANN",
        quantity: 1,
        price: 780,
        status: "В работе",
        fulfillment: "in_transit",
        expectedDate: "2026-12-20",
        guaranteedDate: null,
        warehouse: "Росско",
      }],
    }],
  };

  const server = createAggregatorServer({
    application: {
      streamSearch: async () => {},
      listSupplierSessions: () => [
        { supplier: "part-kom", authorized: true },
        { supplier: "rossko", authorized: true },
        { supplier: "armtek", authorized: false },
        { supplier: "forum-auto", authorized: false },
        { supplier: "autopiter", authorized: false },
      ],
      partKomOrderHistory: async () => partkomHistory,
      supplierOrderHistory: async ({ supplier }) => (supplier === "rossko" ? rosskoHistory : { orders: [], limited: false }),
    },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (url, options) => fetch(origin + url, options);
    const post = (url, data, headers = {}) => request(url, {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", ...headers },
    });
    const put = (url, data, headers = {}) => request(url, {
      method: "PUT",
      body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", ...headers },
    });

    const loginRes = await post("/api/auth/login", { fio: "Администратор", password });
    const adminCookie = loginRes.headers.get("set-cookie").split(";", 1)[0];
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const worker = { Authorization: `Bearer ${token}` };

    const claim = async (version = 44, waitSeconds = 5) => {
      const response = await request(`${integration}/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: worker });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const reply = (job, supplierOrders) => post(integration + "/stock-results", {
      requestId: job.id,
      leaseId: job.leaseId,
      status: "completed",
      products: [],
      hasMore: false,
      lastSortValue: null,
      supplierOrders,
    }, worker);
    const claimFor = async (predicate) => {
      for (let i = 0; i < 12; i += 1) {
        const job = await claim(44, 5);
        assert.ok(job, "Expected matching 1C job");
        if (predicate(job)) return job;
        await reply(job, undefined);
      }
      throw new Error("Timed out waiting for matching 1C job");
    };

    // Register 1C worker v44 before queuing jobs
    assert.equal(await claim(44, 0), null);

    // Map PartKOM counterparty so reconciliation runs
    const saveCp = put("/api/suppliers/onec-counterparties", { supplier: "part-kom", id: cpPartkomId }, { Cookie: adminCookie });
    const cpJob = await claimFor((j) => j.options?.supplierOrders?.view === "counterparties");
    await reply(cpJob, { view: "counterparties", counterparties: [{ id: cpPartkomId, name: "«Автоконтракты» ООО", taxId: "6320000000" }] });
    assert.equal((await saveCp).status, 200);

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });

    const jsErrors = [];
    let reconcilePosts = 0;
    page.on("pageerror", (err) => jsErrors.push(err.message));
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/api/purchasing/supplier-orders/reconcile") reconcilePosts++;
    });

    await page.request.post(origin + "/api/auth/login", { data: { fio: "Администратор", password } });
    await page.goto(origin);

    // 1. Order History: "Все поставщики" must be the FIRST tab and active by default
    await page.locator("#history-toggle").click();
    const historyDialog = page.locator("#history-modal[open]");
    await historyDialog.waitFor({ state: "visible" });
    const tabOrder = await page.locator("#history-tabs button[role='tab']").evaluateAll((nodes) =>
      nodes.map((n) => ({ id: n.id, text: n.textContent.trim(), selected: n.getAttribute("aria-selected") })),
    );
    assert.equal(tabOrder[0].id, "history-tab-all", "Все поставщики must be the first tab");
    assert.equal(tabOrder[0].text, "Все поставщики");
    assert.equal(tabOrder[0].selected, "true", "Все поставщики must open selected by default");
    await page.waitForFunction(() => document.querySelectorAll("#history-results .history-card").length === 2);
    const historyHeadings = await page.locator("#history-results .history-card h3").allTextContents();
    assert.ok(historyHeadings.includes("Заказ № PK-1001") && historyHeadings.includes("Заказ № RS-2002"),
      `Expected both suppliers' orders on default Все поставщики tab, got: ${JSON.stringify(historyHeadings)}`);
    if (process.env.CAPTURE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.CAPTURE_SCREENSHOT_DIR, "history-all-first.png") });
    }
    await page.locator("#history-close").click();
    await historyDialog.waitFor({ state: "hidden" });

    // 2. Supplier Orders -> "Выполнить проверку" opens a NEW WORKSPACE TAB (not a modal dialog!)
    await page.getByRole("button", { name: "Закупки" }).click();
    const soItem = page.getByRole("button", { name: "Заказы поставщикам" });
    if (await soItem.isVisible().catch(() => false)) await soItem.click();

    const listJob = await claimFor((j) => j.options?.supplierOrders?.view === "listPage");
    await reply(listJob, {
      view: "listPage",
      orders: [{
        id: orderId,
        number: "НФНФ-000777",
        date: "2026-12-17T10:30:00",
        supplier: "«Автоконтракты» ООО",
        buyer: "",
        amount: 1100,
        currency: "643",
        posted: true,
        deletionMark: false,
        state: "В работе",
        expectedDate: "2026-12-19",
        completed: false,
        receiptStatus: "none",
      }],
      hasMore: false,
    });
    await page.locator("#supplier-orders-table tbody tr", { hasText: "НФНФ-000777" }).waitFor({ state: "visible" });

    // Click "Выполнить проверку" -> opens workspace tab .dg-reconcile-tab
    const clickReconcile = page.locator("#purchasing-function .dg-toolbar").getByRole("button", { name: "Выполнить проверку" }).click();
    const recJob = await claimFor((j) => j.options?.supplierOrders?.view === "reconcileData");
    await reply(recJob, {
      view: "reconcileData",
      documentCount: 1,
      counterparties: [{
        id: cpPartkomId,
        name: "«Автоконтракты» ООО",
        items: [{
          article: "OC90",
          brand: "MAHLE",
          title: "Фильтр масляный",
          brandAliases: "",
          quantity: 2,
        }],
      }],
    });
    await clickReconcile;

    const reconcileTab = page.locator("#purchasing-function .dg-reconcile-tab");
    await reconcileTab.waitFor({ state: "visible" });
    assert.equal(await page.locator("dialog.dg-reconcile-dialog").count(), 0, "Reconciliation must open as workspace tab, not a modal dialog");
    await reconcileTab.locator("tbody tr.dg-reconcile-row").first().waitFor({ state: "visible" });
    assert.equal(await reconcileTab.locator("tbody tr.dg-reconcile-row").count(), 1);
    assert.match(await reconcileTab.locator(".dg-modal-summary").textContent(), /Незавершённых заказов в 1С: 1/);

    // Verify no table header is clipped
    const clippedHeaders = await reconcileTab.evaluate((root) => {
      const bad = [];
      for (const th of root.querySelectorAll("thead th")) {
        const label = th.querySelector(".dg-th-label");
        if (label && label.scrollWidth > label.clientWidth + 1) bad.push(label.textContent);
      }
      return bad;
    });
    assert.deepEqual(clippedHeaders, [], `Reconcile tab headers must not clip: ${JSON.stringify(clippedHeaders)}`);

    // Verify local filter works with 0 extra network requests
    const callsBeforeFilter = reconcilePosts;
    const filterInput = reconcileTab.getByRole("searchbox", { name: "Фильтр результатов сверки" });
    await filterInput.fill("НЕИЗВЕСТНЫЙ");
    assert.equal(await reconcileTab.locator("tbody tr").count(), 0);
    await filterInput.fill("OC90");
    assert.equal(await reconcileTab.locator("tbody tr.dg-reconcile-row").count(), 1);
    assert.equal(reconcilePosts, callsBeforeFilter, "Local filter must not trigger network requests");

    // Verify desktop workspace sidebar reflects the open reconciliation tab
    const purchasingRow = page.locator('#dw-open-tabs-list .dw-open-tab[data-dw-tab-key="purchasing"]');
    assert.match(await purchasingRow.textContent(), /Сверка заказов поставщикам/);

    if (process.env.CAPTURE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.CAPTURE_SCREENSHOT_DIR, "reconcile-workspace-tab.png") });
    }

    // Return to list via "К списку" while keeping the reconciliation tab open
    await reconcileTab.getByRole("button", { name: "К списку" }).click();
    await page.locator("#supplier-orders-table").waitFor({ state: "visible" });
    assert.match(await purchasingRow.textContent(), /Открыто: Сверка/, "Reconciliation tab stays open after returning to list");

    // Clicking "Выполнить проверку" again re-activates the existing tab (no duplicate tab, no redundant fetch)
    await page.locator("#purchasing-function .dg-toolbar").getByRole("button", { name: "Выполнить проверку" }).click();
    await reconcileTab.waitFor({ state: "visible" });
    assert.equal(reconcilePosts, callsBeforeFilter);

    // Close via top-right close button (createFormCloseButton)
    await reconcileTab.getByRole("button", { name: "Закрыть сверку заказов поставщикам" }).click();
    await page.locator("#supplier-orders-table").waitFor({ state: "visible" });
    assert.equal(await reconcileTab.count(), 0);

    assert.deepEqual(jsErrors, [], `Expected 0 JS errors, got: ${JSON.stringify(jsErrors)}`);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (original === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = original;
    await rm(directory, { recursive: true, force: true });
  }
});
