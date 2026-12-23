import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integrationSecret = "group-popover-continuous-close-secret";

test("group popover allows continuous closing of nested tabs without collapsing or jumping", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-popover-close-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const previousSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = integrationSecret;

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  let stopWorker = false;
  let workerLoop;

  try {
    await new Promise((res, rej) => {
      server.once("error", rej);
      server.listen(0, "127.0.0.1", res);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const secretHeaders = { Authorization: `Bearer ${integrationSecret}`, "Content-Type": "application/json" };

    assert.equal((await fetch(`${origin}/api/integration/1c/repairs/statuses`, {
      method: "PUT",
      headers: secretHeaders,
      body: JSON.stringify({ statuses: ["В работе"] }),
    })).status, 200);

    const orders = [
      { id: randomUUID(), number: "НФНФ-002530", short: "2530", customer: "ИП Иванов", vehicle: "Lada Vesta" },
      { id: randomUUID(), number: "НФНФ-002568", short: "2568", customer: "ООО БРИЗ", vehicle: "Ford Focus I" },
      { id: randomUUID(), number: "НФНФ-002599", short: "2599", customer: "ООО Вектор", vehicle: "Kia Rio" },
    ];

    const cards = orders.map((o, idx) => ({
      documentId: o.id,
      number: o.number,
      date: `2026-12-23T10:${10 + idx}:00`,
      counterpartyName: o.customer,
      vehicleName: o.vehicle,
      status: "В работе",
      responsibleFio: "Мусин Максим Владимирович",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
      paymentStatus: "payment_required",
      amountDue: 1000,
      total: 1000,
    }));

    for (const card of cards) {
      assert.equal((await fetch(`${origin}/api/integration/1c/repairs`, {
        method: "POST",
        headers: secretHeaders,
        body: JSON.stringify(card),
      })).status, 200);
    }

    const adminLoginRes = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminCookie = adminLoginRes.headers.get("set-cookie").split(";")[0];

    const { token } = await (await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: "{}",
    })).json();
    const workerHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const detailsFor = (docId) => {
      const ord = orders.find((o) => o.id === docId) || orders[0];
      return {
        customer: ord.customer,
        contract: "Основной договор",
        mileage: 10000,
        vin: "",
        keySlot: 1,
        cashPayment: false,
        isLegalEntity: true,
        vat: false,
        vatIncluded: false,
        vatRate: 0,
        total: 1000,
        cashTotal: 1000,
        cardTotal: 1000,
        paidAmount: 0,
        discountAmount: 0,
        discountPercent: 0,
        header: {
          organization: "БРИЗ ООО",
          warehouse: "Основной склад",
          kind: "Основной",
          posted: true,
          certificateCount: 0,
          certificateAmount: 0,
        },
        goods: [
          {
            rowId: randomUUID(),
            lineNumber: 1,
            productId: randomUUID(),
            name: `Фильтр для ${ord.short}`,
            article: `ART-${ord.short}`,
            quantity: 1,
            price: 1000,
            sum: 1000,
            total: 1000,
            discountPercent: 0,
            discountAmount: 0,
            stock: 5,
            original: 0,
            replacement: 0,
            returnDays: null,
            seller: "Иванов Сергей",
            performer: "Мусин Максим Владимирович",
          },
        ],
        work: [],
      };
    };

    workerLoop = (async () => {
      const refreshPoll = (async () => {
        while (!stopWorker) {
          try {
            const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: secretHeaders });
            if (!res.ok) continue;
            const { request: job } = await res.json();
            if (!job) continue;
            const targetId = job.documentIds?.[0] || orders[0].id;
            const targetCard = cards.find((c) => c.documentId === targetId) || cards[0];
            await fetch(`${origin}/api/integration/1c/repairs/refresh/results`, {
              method: "POST",
              headers: secretHeaders,
              body: JSON.stringify({
                requestId: job.id,
                leaseId: job.leaseId,
                status: "success",
                repairs: job.includeDetails ? [targetCard] : cards,
                removedDocumentIds: [],
                ...(job.includeDetails ? { details: detailsFor(targetId) } : {}),
              }),
            });
          } catch {
            if (stopWorker) break;
          }
        }
      })();
      const stockPoll = (async () => {
        while (!stopWorker) {
          try {
            const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=46&waitSeconds=1`, { headers: workerHeaders });
            if (!res.ok) continue;
            const { request: job } = await res.json();
            if (!job) continue;
            const oe = job.options?.orderEdit;
            if (oe?.action === "openOrders") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: { view: "openOrders", items: [], hasMore: false, totalCount: 0 },
                }),
              });
            } else if (oe?.action === "getOrder") {
              const targetId = oe.documentId || orders[0].id;
              const targetCard = cards.find((c) => c.documentId === targetId) || cards[0];
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: {
                    view: "getOrder",
                    found: true,
                    documentType: "workOrder",
                    card: targetCard,
                    details: detailsFor(targetId),
                    drafts: [],
                  },
                }),
              });
            } else if (oe?.action === "listPerformers") {
              await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
                method: "POST",
                headers: workerHeaders,
                body: JSON.stringify({
                  requestId: job.id,
                  leaseId: job.leaseId,
                  status: "completed",
                  products: [],
                  hasMore: false,
                  orderEdit: { view: "listPerformers", items: [{ id: randomUUID(), name: "Мусин Максим Владимирович" }] },
                }),
              });
            }
          } catch {
            if (stopWorker) break;
          }
        }
      })();
      await Promise.all([refreshPoll, stockPoll]);
    })();

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });

    await context.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-pass-123" },
    });
    await page.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "1"));
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready === true);

    await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:repairs"]').click();

    // Open all 3 work orders so the Заказ-наряды group popover lists 4 rows (list + 3 orders)
    for (const ord of orders) {
      const row = page.locator(`#repairs-pc-mount tbody tr.dg-row[data-repair-document-id="${ord.id}"]`);
      if (!(await row.isVisible().catch(() => false))) {
        await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]').click();
      }
      await row.waitFor({ state: "visible" });
      await row.dblclick();
      await page.locator("#repair-order-goods table.repair-order-table").waitFor({ state: "visible" });
      await page.waitForFunction((num) => (document.querySelector("#dw-active-title")?.textContent || "").includes(num), ord.short);
    }

    // Hover Заказ-наряды rail tab -> popover opens with 4 items (list + 2530, 2568, 2599)
    const railTab = page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]');
    await railTab.hover();
    const popover = page.locator("#dw-tab-group-popover");
    await popover.waitFor({ state: "visible" });
    assert.equal(await popover.locator(".dw-group-popover__row").count(), 4);
    assert.equal((await popover.locator(".dw-group-popover__count").innerText()).trim(), "4");
    const boxBefore = await popover.boundingBox();
    assert.ok(boxBefore);

    // 1. Close non-active top nested order (2530) -> popover MUST stay open & anchored at same top/left!
    await popover.locator('.dw-group-popover__row', { hasText: "2530" }).locator(".dw-group-popover__close").click();
    await page.waitForTimeout(260);
    assert.equal(await popover.isVisible(), true, "Popover must stay open after closing non-active nested tab");
    assert.equal(await popover.locator(".dw-group-popover__row").count(), 3);
    assert.equal((await popover.locator(".dw-group-popover__count").innerText()).trim(), "3");
    const boxAfterFirst = await popover.boundingBox();
    assert.ok(Math.abs(boxAfterFirst.y - boxBefore.y) <= 1, `Popover top jumped: ${boxBefore.y} -> ${boxAfterFirst.y}`);
    assert.ok(Math.abs(boxAfterFirst.x - boxBefore.x) <= 1, `Popover left jumped: ${boxBefore.x} -> ${boxAfterFirst.x}`);

    // 2. Close bottom (active!) order (2599) -> popover shrinks upward under cursor, MUST STILL stay open!
    await popover.locator('.dw-group-popover__row', { hasText: "2599" }).locator(".dw-group-popover__close").click();
    await page.waitForTimeout(260);
    assert.equal(await popover.isVisible(), true, "Popover must stay open after closing bottom active nested tab");
    assert.equal(await popover.locator(".dw-group-popover__row").count(), 2);
    assert.equal((await popover.locator(".dw-group-popover__count").innerText()).trim(), "2");
    const boxAfterSecond = await popover.boundingBox();
    assert.ok(Math.abs(boxAfterSecond.y - boxBefore.y) <= 1, `Popover top jumped on 2nd close: ${boxBefore.y} -> ${boxAfterSecond.y}`);

    // 3. Close final remaining nested order (2568) without re-hovering -> popover auto-closes cleanly!
    await popover.locator('.dw-group-popover__row', { hasText: "2568" }).locator(".dw-group-popover__close").click();
    await popover.waitFor({ state: "hidden" });

    // Re-open 2 orders, close 1, then move pointer away into workspace -> popover hides cleanly
    for (const ord of orders.slice(0, 2)) {
      const row = page.locator(`#repairs-pc-mount tbody tr.dg-row[data-repair-document-id="${ord.id}"]`);
      if (!(await row.isVisible().catch(() => false))) {
        await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]').click();
      }
      await row.waitFor({ state: "visible" });
      await row.dblclick();
      await page.waitForFunction((num) => (document.querySelector("#dw-active-title")?.textContent || "").includes(num), ord.short);
    }
    await railTab.hover();
    await popover.waitFor({ state: "visible" });
    await popover.locator('.dw-group-popover__row', { hasText: "2530" }).locator(".dw-group-popover__close").click();
    await page.waitForTimeout(220);
    assert.equal(await popover.isVisible(), true);
    await page.mouse.move(950, 500);
    await popover.waitFor({ state: "hidden" });

    assert.deepEqual(pageErrors, [], `Uncaught JS errors: ${pageErrors.join("; ")}`);
    await context.close();
  } finally {
    stopWorker = true;
    if (browser) await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    if (previousSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previousSecret;
    await rm(dir, { recursive: true, force: true });
  }
});
