import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integration = "/api/integration/1c/nomenclature";
const password = "test-password";

test("Reconciliation RMB menu shows Открыть submenu to the right with Карточка номенклатуры and Заказ поставщику", async () => {
  const directory = await mkdtemp(join(tmpdir(), "reconcile-open-submenu-"));
  const original = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const cpPartkomId = randomUUID();
  const orderId1 = randomUUID();
  const orderId2 = randomUUID();
  const productId = randomUUID();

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

  const server = createAggregatorServer({
    application: {
      streamSearch: async () => {},
      listSupplierSessions: () => [
        { supplier: "part-kom", authorized: true },
        { supplier: "rossko", authorized: false },
        { supplier: "armtek", authorized: false },
        { supplier: "forum-auto", authorized: false },
        { supplier: "autopiter", authorized: false },
      ],
      partKomOrderHistory: async () => partkomHistory,
      supplierOrderHistory: async () => ({ orders: [], limited: false }),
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

    assert.equal(await claim(44, 0), null);

    const saveCp = put("/api/suppliers/onec-counterparties", { supplier: "part-kom", id: cpPartkomId }, { Cookie: adminCookie });
    const cpJob = await claimFor((j) => j.options?.supplierOrders?.view === "counterparties");
    await reply(cpJob, { view: "counterparties", counterparties: [{ id: cpPartkomId, name: "«Автоконтракты» ООО", taxId: "6320000000" }] });
    assert.equal((await saveCp).status, 200);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.request.post(origin + "/api/auth/login", { data: { fio: "Администратор", password } });
    const page = await context.newPage();

    const jsErrors = [];
    page.on("pageerror", (err) => jsErrors.push(err.message));

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html.desktop-workspace #dw-sidebar");

    await page.locator('#dw-sections-nav [data-dw-section-id="purchasing"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:purchasing"]').click();

    const listJob = await claimFor((j) => j.options?.supplierOrders?.view === "listPage");
    await reply(listJob, {
      view: "listPage",
      orders: [{
        id: orderId1,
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

    const clickReconcile = page.locator("#purchasing-function .dg-toolbar").getByRole("button", { name: "Выполнить проверку" }).click();
    const recJob = await claimFor((j) => j.options?.supplierOrders?.view === "reconcileData");
    await reply(recJob, {
      view: "reconcileData",
      documentCount: 2,
      counterparties: [{
        id: cpPartkomId,
        name: "«Автоконтракты» ООО",
        items: [{
          article: "OC90",
          brand: "MAHLE",
          title: "Фильтр масляный",
          brandAliases: "",
          quantity: 2,
          productId,
          orders: [
            { id: orderId1, number: "НФНФ-000777", date: "2026-12-17" },
            { id: orderId2, number: "НФНФ-000778", date: "2026-12-18" },
          ],
        }],
      }],
    });
    await clickReconcile;

    const reconcileTab = page.locator("#purchasing-function .dg-reconcile-tab");
    await reconcileTab.locator("tbody tr.dg-reconcile-row").first().waitFor({ state: "visible" });

    // 1. Open RMB menu -> hover "Открыть" -> submenu appears to the right with product card & both orders
    await reconcileTab.locator("tbody tr.dg-reconcile-row td").first().click({ button: "right" });
    const ctxMenu = reconcileTab.locator(".dg-ctx-menu:not([hidden])").first();
    await ctxMenu.waitFor({ state: "visible" });
    await ctxMenu.locator('[data-reconcile-action="open-menu"]').hover();

    const submenu = reconcileTab.locator('.dg-ctx-submenu[data-ctx-submenu="reconcile-open"]');
    await submenu.waitFor({ state: "visible" });
    const subLabels = await submenu.locator(".dg-ctx-menu__label").allTextContents();
    assert.deepEqual(subLabels, [
      "Карточка номенклатуры",
      "Заказ поставщику №НФНФ-000777 от 17.12.2026",
      "Заказ поставщику №НФНФ-000778 от 18.12.2026",
    ]);
    const subPos = await page.evaluate(() => {
      const btn = document.querySelector('#purchasing-function .dg-reconcile-tab [data-reconcile-action="open-menu"]');
      const sub = document.querySelector('#purchasing-function .dg-reconcile-tab .dg-ctx-submenu[data-ctx-submenu="reconcile-open"]');
      return { btnRight: btn.getBoundingClientRect().right, subLeft: sub.getBoundingClientRect().left };
    });
    assert.ok(subPos.subLeft >= subPos.btnRight - 6, `Submenu should appear to the right of Открыть, got ${JSON.stringify(subPos)}`);

    // 2. Clicking "Заказ поставщику №НФНФ-000777..." opens that supplier order tab
    const openOrderClick = submenu.locator(`[data-reconcile-action="open-order"][data-order-id="${orderId1}"]`).click();
    const detailsJob = await claimFor((j) => j.options?.supplierOrders?.view === "order");
    assert.equal(detailsJob.options.supplierOrders.id, orderId1);
    await reply(detailsJob, {
      view: "order",
      id: orderId1,
      order: {
        id: orderId1,
        number: "НФНФ-000777",
        date: "2026-12-17T10:30:00",
        supplier: "«Автоконтракты» ООО",
        buyer: "",
        amount: null,
        currency: "643",
        posted: true,
        deletionMark: false,
        state: "В работе",
        expectedDate: "2026-12-19",
        completed: false,
        receiptStatus: "none",
        market: false,
        contract: "",
        organization: "Основная",
        warehouse: "Основной склад",
        comment: "",
        products: [],
      },
    });
    await openOrderClick;
    await page.locator("#purchasing-function .dg-supplier-order-form:not(.dg-reconcile-tab)").waitFor({ state: "visible" });

    // Return to reconciliation tab and test "Карточка номенклатуры"
    await page.locator("#purchasing-function .dg-supplier-order-form:not(.dg-reconcile-tab)").getByRole("button", { name: "К списку" }).click();
    await page.locator("#supplier-orders-table").waitFor({ state: "visible" });
    await page.locator("#purchasing-function .dg-toolbar").getByRole("button", { name: "Выполнить проверку" }).click();
    await reconcileTab.waitFor({ state: "visible" });

    await reconcileTab.locator("tbody tr.dg-reconcile-row").first().click({ button: "right" });
    await reconcileTab.locator('[data-reconcile-action="open-menu"]').hover();
    await reconcileTab.locator('.dg-ctx-submenu[data-ctx-submenu="reconcile-open"] [data-reconcile-action="open-product"]').click();
    await page.locator("#dw-product-card-host:not([hidden])").waitFor({ state: "visible" });

    assert.deepEqual(jsErrors, [], `Expected 0 JS errors, got: ${JSON.stringify(jsErrors)}`);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (original === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = original;
    await rm(directory, { recursive: true, force: true });
  }
});
