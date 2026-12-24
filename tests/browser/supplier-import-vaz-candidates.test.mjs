import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("supplier import preview shows Выбрать (N) for VAZ multi-match candidates with 0 extra lookup calls and searches unmatched rows by article", async () => {
  const dir = await mkdtemp(join(tmpdir(), "supplier-import-vaz-choice-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const cpId = randomUUID();
  const orgId = randomUUID();
  const whId = randomUUID();
  const orderId = randomUUID();
  const lock1Id = randomUUID();
  const lock2Id = randomUUID();
  const plugId = randomUUID();
  const lookupQueries = [];
  let stopWorker = false;

  const browser = await chromium.launch({ headless: true });
  try {
    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, { method: "POST", ...json({}) });
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=47`, { headers: workerHeaders });

    const workerLoop = (async () => {
      while (!stopWorker) {
        const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=47`, { headers: workerHeaders }).catch(() => null);
        if (!res || !res.ok || stopWorker) break;
        const { request: job } = await res.json();
        if (!job) continue;

        const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };
        if (job.options?.supplierOrders) {
          const view = job.options.supplierOrders.view;
          if (view === "listPage") {
            body.supplierOrders = { view: "listPage", orders: [], hasMore: false };
          } else if (view === "importPrepare") {
            body.supplierOrders = {
              view: "importPrepare",
              alreadyCreatedIds: [],
              organizationId: orgId,
              organization: "ИП Тест",
              warehouseId: whId,
              warehouse: "Основной склад",
              orders: [{
                id: orderId,
                number: "ORD-1",
                sourceOrderNumber: "ORD-1",
                supplier: "part-kom",
                counterpartyId: cpId,
                counterpartyName: "Партком",
                organizationId: orgId,
                organization: "ИП Тест",
                warehouseId: whId,
                warehouse: "Основной склад",
                fixedReturnDays: 14,
                items: [
                  {
                    article: "21086105015",
                    brand: "Дааз",
                    title: "Механизм замка двери левый (65115)",
                    matchedName: "Механизм замка двери левый (65115) | ДААЗ",
                    productId: "",
                    found: false,
                    needsChoice: true,
                    candidates: [
                      { id: lock1Id, name: "Замок наружный правой двери 2110/2111/2112/2113/2114/2115 | ДААЗ", article: "21080-6105015-00", stock: 1 },
                      { id: lock2Id, name: "замок двери 2108-610501500 лев. наружный ДААЗ | ДААЗ", article: "2108-610501500", stock: 0 },
                    ],
                    quantity: 1,
                    price: 310,
                    deliveryDate: "2026-12-24",
                    returnDays: 14,
                  },
                  {
                    article: "BPR5E",
                    brand: "Ngk",
                    title: "Свеча зажигания",
                    matchedName: "Свеча зажигания BPR5E | NGK",
                    productId: plugId,
                    found: true,
                    needsChoice: false,
                    candidates: [],
                    quantity: 5,
                    price: 148,
                    deliveryDate: "2026-12-24",
                    returnDays: 14,
                  },
                  {
                    article: "11193414056",
                    brand: "Трек",
                    title: "Наконечник рулевой левый (редкий)",
                    matchedName: "Наконечник рулевой левый (редкий) | Трек",
                    productId: "",
                    found: false,
                    needsChoice: false,
                    candidates: [],
                    quantity: 1,
                    price: 500,
                    deliveryDate: "2026-12-24",
                    returnDays: 14,
                  },
                ],
              }],
            };
          }
        } else if (job.options?.orderEdit?.operation === "lookup") {
          lookupQueries.push(job.options.orderEdit.query);
          body.orderEdit = {
            action: "documents",
            view: "documents",
            operation: "lookup",
            items: [],
          };
        }
        await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
          method: "POST",
          headers: { ...workerHeaders, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }
    })();

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const jsErrors = [];
    page.on("pageerror", (e) => jsErrors.push(e.message));

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || url.pathname.startsWith("/api/purchasing/") || url.pathname.startsWith("/api/nomenclature/")) {
        return route.continue();
      }
      const responses = {
        "/api/auth/session": { enabled: false, user: null },
        "/api/repairs": { repairs: [] },
        "/api/suppliers/sessions": { sessions: [] },
        "/api/applicability/api-key": { configured: false },
        "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
        "/api/garage/vehicles": { vehicles: [] },
        "/api/notifications/orders": { items: [], unreadCount: 0 },
      };
      return route.fulfill({ json: responses[url.pathname] ?? {} });
    });

    await page.goto(origin);
    // Open import preview directly with pre-mapped order using supplier-order-tools.js
    await page.evaluate(async ({ orderId, cpId }) => {
      const mod = await import("/supplier-order-tools.js?v=import-choice-1");
      mod.openImportFromAggregatorDialog({
        initialOrders: [{
          id: orderId,
          number: "ORD-1",
          sourceOrderNumber: "ORD-1",
          supplier: "part-kom",
          counterpartyId: cpId,
          counterpartyName: "Партком",
          items: [
            { article: "21086105015", brand: "Дааз", title: "Механизм замка двери левый (65115)", quantity: 1, price: 310, deliveryDate: "2026-12-24", returnDays: 14 },
            { article: "BPR5E", brand: "Ngk", title: "Свеча зажигания", quantity: 5, price: 148, deliveryDate: "2026-12-24", returnDays: 14 },
            { article: "11193414056", brand: "Трек", title: "Наконечник рулевой левый (редкий)", quantity: 1, price: 500, deliveryDate: "2026-12-24", returnDays: 14 },
          ],
        }],
      });
    }, { orderId, cpId });

    const dialog = page.locator("dialog.dg-import-dialog[open]");
    await dialog.waitFor({ state: "visible", timeout: 15_000 });
    const rows = dialog.locator("tbody tr");
    await rows.first().waitFor({ state: "visible", timeout: 15_000 });
    assert.equal(await rows.count(), 3);

    // Row 0 (21086105015 with 2 active VAZ cards in 1C) MUST display amber "Выбрать (2)", NOT "Новый"!
    const choiceBtn = rows.nth(0).locator("button.dg-import-badge.is-choice");
    await choiceBtn.waitFor({ state: "visible" });
    assert.equal((await choiceBtn.textContent()).trim(), "Выбрать (2)");

    // Clicking "Выбрать (2)" immediately shows both 1C cards with 0 extra lookup calls!
    const lookupsBefore = lookupQueries.length;
    await choiceBtn.click();
    const dropdown = rows.nth(0).locator(".doc-choices");
    await dropdown.waitFor({ state: "visible" });
    assert.equal(lookupQueries.length, lookupsBefore);
    const opts = dropdown.locator("button.dg-picker-option");
    assert.equal(await opts.count(), 2);
    assert.match(await opts.nth(0).textContent(), /21080-6105015-00/);
    assert.match(await opts.nth(1).textContent(), /2108-610501500/);

    // Picking card #2 switches the row to green "В 1С".
    await opts.nth(1).click();
    assert.equal((await rows.nth(0).locator(".dg-import-badge.is-found").textContent()).trim(), "В 1С");
    assert.match(await rows.nth(0).locator('td[data-edit-col="name"]').textContent(), /2108-610501500/);

    // Row 2 (truly "Новый", 0 preset candidates): opening Name cell searches by article ("11193414056"), NOT supplier title!
    assert.equal((await rows.nth(2).locator(".dg-import-badge.is-new").textContent()).trim(), "Новый");
    await rows.nth(2).locator('td[data-edit-col="name"]').dblclick();
    await page.waitForFunction(() => document.querySelectorAll("dialog.dg-import-dialog .dg-picker-empty").length > 0, { timeout: 10_000 });
    await page.waitForTimeout(200);
    assert.ok(lookupQueries.includes("11193414056"), `Expected lookup by article 11193414056, got: ${JSON.stringify(lookupQueries)}`);

    assert.deepEqual(jsErrors, []);
    await context.close();
    stopWorker = true;
    await workerLoop;
  } finally {
    stopWorker = true;
    await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
