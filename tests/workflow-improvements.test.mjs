import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { listArmtekOrderHistory, parseArmtekOrderHistory } from "../src/backend/suppliers/armtek/armtek-order.ts";
import { compareDeliveryDatesThenPrice, findBestPriceResult } from "../src/frontend/result-formatting.js";
import { matchProductWarnings } from "../src/frontend/product-warnings.js";
import { normalizeSupplierPriorities } from "../src/frontend/supplier-priorities.js";
import { buildStandaloneCertificateHtml } from "../src/frontend/sales-certificates-print.js";

test("Armtek order history handles empty PHP array RESP: [], INF.NUM=0, and no-data MESSAGES without retrying or throwing", async () => {
  assert.deepEqual(parseArmtekOrderHistory([]), { orders: [], limited: false });
  assert.deepEqual(parseArmtekOrderHistory({ INF: { NUM: "0" } }), { orders: [], limited: false });

  // Full listArmtekOrderHistory call with RESP: [] and no-data MESSAGES makes only 1 HTTP call per report (no retry storm!)
  let reportCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("getUserVkorgList")) {
      return new Response(JSON.stringify({ STATUS: 200, RESP: [{ VKORG: "4000" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("getUserInfo")) {
      return new Response(JSON.stringify({ STATUS: 200, RESP: { STRUCTURE: { RG_TAB: [{ KUNNR: "43000001" }] } } }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("getOrderPositionsReportByDate2")) {
      reportCalls += 1;
      const body = reportCalls === 1
        ? { STATUS: 200, RESP: [], MESSAGES: [] }
        : { STATUS: 200, RESP: {}, MESSAGES: [{ TYPE: "E", TEXT: "Данные не найдены по заданным параметрам" }] };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };
  try {
    const signal = new AbortController().signal;
    const h1 = await listArmtekOrderHistory(
      { login: "user", password: "secret", vkorg: "4000", kunnrRg: "43000001" },
      "2026-12-09",
      "2026-12-09",
      signal,
      { retryDelaysMs: [0] },
    );
    assert.deepEqual(h1, { orders: [], limited: false });
    assert.equal(reportCalls, 1, "Empty RESP: [] must NOT trigger retry storm");

    const h2 = await listArmtekOrderHistory(
      { login: "user", password: "secret", vkorg: "4000", kunnrRg: "43000001" },
      "2025-01-01",
      "2025-01-01",
      signal,
      { retryDelaysMs: [0] },
    );
    assert.deepEqual(h2, { orders: [], limited: false });
    assert.equal(reportCalls, 2, "Explicit no-data MESSAGES must NOT trigger retry storm");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Armtek getInvoice handles single-object ITEMS payload without failing", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("getUserVkorgList")) {
      return new Response(JSON.stringify({ STATUS: 200, RESP: [{ VKORG: "4000" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("getUserInfo")) {
      return new Response(JSON.stringify({ STATUS: 200, RESP: { STRUCTURE: { RG_TAB: [{ KUNNR: "43000001" }] } } }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("getOrderPositionsReportByDate2")) {
      return new Response(JSON.stringify({
        STATUS: 200,
        RESP: {
          DATA: [{
            ORDER: "A-1001",
            ORDER_DATE: "20261208",
            PIN: "6PK1200",
            BRAND: "MILES",
            NAME: "Ремень поликлиновой",
            KWMENG: "1",
            PRICE: "450",
            CURRENCY: "RUB",
            STATUS: "Выдано",
            INVOICE: "INV-99",
          }],
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("getInvoice")) {
      return new Response(JSON.stringify({
        STATUS: 200,
        RESP: {
          ITEMS: {
            PIN: "6PK1200",
            BRAND: "MILES",
            NAME: "Ремень поликлиновой",
            QUANTITY: "1",
            PRICE: "450",
            WRN_DAYS: "14",
          },
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };
  try {
    const history = await listArmtekOrderHistory(
      { login: "user", password: "secret", vkorg: "4000", kunnrRg: "43000001" },
      "2026-12-01",
      "2026-12-09",
      new AbortController().signal,
      { retryDelaysMs: [0] },
    );
    assert.equal(history.orders.length, 1);
    assert.equal(history.orders[0].items.length, 1);
    assert.equal(history.orders[0].items[0].article, "6PK1200");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("supplier priorities tie-break equal price and delivery date in sorting and best-price badge", () => {
  const customOrder = normalizeSupplierPriorities(["rossko", "armtek", "part-kom"]);
  const rank = (offer) => {
    const idx = customOrder.indexOf(offer.supplier);
    return idx >= 0 ? idx : customOrder.length;
  };
  const tieBreaker = (a, b) => rank(a) - rank(b);

  const armtekOffer = { supplier: "armtek", price: 500, deliveryDate: "2026-12-10T12:00:00Z" };
  const rosskoOffer = { supplier: "rossko", price: 500, deliveryDate: "2026-12-10T12:00:00Z" };
  const cheaperOffer = { supplier: "part-kom", price: 490, deliveryDate: "2026-12-10T12:00:00Z" };

  assert.equal(findBestPriceResult([armtekOffer, rosskoOffer], (o) => o.price, tieBreaker), rosskoOffer);
  assert.equal(findBestPriceResult([armtekOffer, rosskoOffer, cheaperOffer], (o) => o.price, tieBreaker), cheaperOffer);
  assert.ok(compareDeliveryDatesThenPrice(rosskoOffer, armtekOffer, tieBreaker) < 0);
});

test("product warning trigger matches Russian word stems, brand + keyword combinations, and respects disabled rules", () => {
  const rules = [
    {
      id: "r1",
      enabled: true,
      brand: "Miles",
      keywords: "ремень",
      article: "",
      supplier: "",
      message: "Ремни Miles свистят, лучше не заказывать",
    },
    {
      id: "r2",
      enabled: false,
      brand: "Bosch",
      keywords: "",
      article: "",
      supplier: "",
      message: "Отключено",
    },
    {
      id: "r3",
      enabled: true,
      brand: "",
      keywords: "колодки + задние, диск тормозной",
      article: "",
      supplier: "armtek",
      message: "Проверить комплектность",
    },
  ];

  // Russian declension: "ремни" / "ремня" matches "ремень" stem!
  const hit1 = matchProductWarnings({ brand: "MILES", title: "Ремни поликлиновые 6PK1200", article: "AD123" }, rules);
  assert.equal(hit1.length, 1);
  assert.equal(hit1[0].id, "r1");

  const hit2 = matchProductWarnings({ brand: "Miles", title: "Ремень ГРМ 135 зубьев", article: "AD124" }, rules);
  assert.equal(hit2.length, 1);

  // Different product from Miles should NOT match "ремень"
  const miss1 = matchProductWarnings({ brand: "MILES", title: "Фильтр масляный", article: "AF123" }, rules);
  assert.equal(miss1.length, 0);

  // Disabled rule should NOT match
  const miss2 = matchProductWarnings({ brand: "BOSCH", title: "Свеча зажигания", article: "0242" }, rules);
  assert.equal(miss2.length, 0);

  // AND (+) + OR (,) + supplier filter
  const hit3 = matchProductWarnings({ supplier: "armtek", brand: "TRW", title: "Колодки тормозные задние комплект", article: "GDB1" }, rules);
  assert.equal(hit3.length, 1);
  assert.equal(hit3[0].id, "r3");

  const miss3 = matchProductWarnings({ supplier: "rossko", brand: "TRW", title: "Колодки тормозные задние комплект", article: "GDB1" }, rules);
  assert.equal(miss3.length, 0);
});

test("gift certificate print HTML enforces border-box and strict single-page A4 landscape bounds", () => {
  const html = buildStandaloneCertificateHtml({
    code: "AC-ZNUA-TH29",
    nominalAmount: 10000,
    availableAmount: 10000,
    perpetual: true,
    expiresAt: "",
    contactName: "Нестеров Павел",
  });
  assert.match(html, /\*,\s*\*::before,\s*\*::after\s*\{\s*box-sizing:\s*border-box;/);
  assert.match(html, /@media print[\s\S]*?height:\s*209\.5mm/);
  assert.match(html, /break-after:\s*avoid/);
});

test("HTTP endpoints persist supplier priorities & product warnings and route v29 nomenclature / supplier-order mutations", async () => {
  const directory = mkdtempSync(join(tmpdir(), "workflow-improvements-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "aggregator.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const json = (body) => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  try {
    // 1. Supplier priorities GET/PUT
    const initialPrio = await (await fetch(`${baseUrl}/api/ui-preferences/supplier-priorities`)).json();
    assert.ok(Array.isArray(initialPrio.priorities));
    const savePrio = await fetch(`${baseUrl}/api/ui-preferences/supplier-priorities`, {
      method: "PUT",
      ...json({ priorities: ["rossko", "armtek", "part-kom"] }),
    });
    assert.equal(savePrio.status, 200);
    const savedPrio = await savePrio.json();
    assert.equal(savedPrio.priorities[0], "rossko");
    assert.equal(savedPrio.priorities[1], "armtek");
    const reloadPrio = await (await fetch(`${baseUrl}/api/ui-preferences/supplier-priorities`)).json();
    assert.deepEqual(reloadPrio.priorities, savedPrio.priorities);

    // 2. Product warnings GET/PUT + validation
    const badWarn = await fetch(`${baseUrl}/api/ui-preferences/product-warnings`, {
      method: "PUT",
      ...json({ rules: [{ id: "bad", brand: "", keywords: "", article: "", message: "No condition" }] }),
    });
    assert.equal(badWarn.status, 400);

    const saveWarn = await fetch(`${baseUrl}/api/ui-preferences/product-warnings`, {
      method: "PUT",
      ...json({
        rules: [{
          id: "miles-belts",
          enabled: true,
          brand: "Miles",
          keywords: "ремень",
          article: "",
          supplier: "",
          message: "Свистят, не брать",
        }],
      }),
    });
    assert.equal(saveWarn.status, 200);
    const reloadWarn = await (await fetch(`${baseUrl}/api/ui-preferences/product-warnings`)).json();
    assert.equal(reloadWarn.rules.length, 1);
    assert.equal(reloadWarn.rules[0].brand, "Miles");

    // 3. 1C worker v29 integration: replacement scope=all, lookup-by-part, write-off, service-expense, supplier-order edit/delete
    const conn = await (await fetch(`${baseUrl}/api/nomenclature/connection`, { method: "POST", ...json({}) })).json();
    const workerHeaders = { Authorization: `Bearer ${conn.token}`, "Content-Type": "application/json" };
    const productId = randomUUID();
    const replacementId = randomUUID();
    const orderId = randomUUID();
    const reasonId = randomUUID();
    const warehouseId = randomUUID();
    const orgId = randomUUID();
    const accountId = randomUUID();
    const dirId = randomUUID();

    // Register worker v29 and poll helper
    const pollJob = async () => {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const res = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=29`, {
          headers: { Authorization: `Bearer ${conn.token}` },
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        if (body.stockRequest) return body.stockRequest;
        if (body.request) return body.request;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error("Timed out waiting for 1C worker job");
    };
    // Initial handshake so server knows worker is stockVersion 29
    await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=29`, {
      headers: { Authorization: `Bearer ${conn.token}` },
    });
    const replyJob = async (job, payload) => {
      const res = await fetch(`${baseUrl}/api/integration/1c/nomenclature/stock-results`, {
        method: "POST",
        headers: workerHeaders,
        body: JSON.stringify({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, ...payload }),
      });
      assert.equal(res.status, 200);
    };

    // 3a. DELETE replacement with ?scope=all
    const delPromise = fetch(
      `${baseUrl}/api/nomenclature/products/${productId}/replacements/${replacementId}?scope=all`,
      { method: "DELETE" },
    );
    const delJob = await pollJob();
    assert.equal(delJob.kind, "stock");
    assert.equal(delJob.options.replacements.action, "remove");
    assert.equal(delJob.options.replacements.removeFromAll, true);
    await replyJob(delJob, {
      replacements: {
        action: "remove",
        productId,
        ok: true,
        removedFromAll: true,
        removedCount: 4,
        replacements: [],
        stock: 5,
        stockDetails: { original: 5, replacements: [] },
      },
    });
    const delRes = await delPromise;
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.removedFromAll, true);
    assert.equal(delBody.removedCount, 4);

    // 3b. GET /api/nomenclature/lookup-by-part
    const lookupPromise = fetch(`${baseUrl}/api/nomenclature/lookup-by-part?article=6PK1200&brand=Miles`);
    const lookupJob = await pollJob();
    assert.equal(lookupJob.kind, "stock");
    assert.equal(lookupJob.options.productEdit.action, "lookupByPart");
    assert.equal(lookupJob.options.productEdit.article, "6PK1200");
    await replyJob(lookupJob, {
      productEdit: {
        action: "lookupByPart",
        ok: true,
        items: [{ id: productId, name: "Ремень Miles 6PK1200", article: "6PK1200", brand: "Miles", brandMatch: true }],
      },
    });
    const lookupRes = await lookupPromise;
    assert.equal(lookupRes.status, 200);
    assert.equal((await lookupRes.json()).items[0].id, productId);

    // 3c. GET write-off-context + POST write-off
    const locationKey = `${orgId}|${warehouseId}|`;
    const sampleLocation = {
      key: locationKey,
      organizationId: orgId,
      organizationName: "ИП Кивасёв",
      warehouseId,
      warehouseName: "Основной склад",
      cellId: null,
      cellName: "",
      physicalStock: 5,
      reservedStock: 0,
      freeStock: 5,
      costAmount: 2250,
      zeroCost: false,
      isOrderWarehouse: false,
    };
    const woCtxPromise = fetch(`${baseUrl}/api/nomenclature/products/${productId}/write-off-context`);
    const woCtxJob = await pollJob();
    assert.equal(woCtxJob.options.productEdit.action, "writeOffContext");
    await replyJob(woCtxJob, {
      productEdit: {
        action: "writeOffContext",
        productId,
        ok: true,
        product: {
          id: productId,
          name: "Ремень Miles 6PK1200",
          article: "6PK1200",
          brand: "Miles",
          unit: "шт",
          integerOnly: true,
          canWriteOff: true,
        },
        locations: [sampleLocation],
        reasons: [{ id: reasonId, name: "Брак", requiresSupplier: false }],
        defaultReasonId: reasonId,
        suppliers: [],
      },
    });
    const woCtxRes = await woCtxPromise;
    assert.equal(woCtxRes.status, 200);
    const woCtxBody = await woCtxRes.json();
    assert.equal(woCtxBody.defaultReasonId, reasonId);
    assert.deepEqual(woCtxBody.orderItems, []);
    assert.equal(woCtxBody.ordersCheckSupported, false);

    // v29 worker rejects write-off with orderRemovals immediately (503, 0 queued jobs)
    const customerOrderId1 = randomUUID();
    const customerOrderId2 = randomUUID();
    const woV29Reject = await fetch(`${baseUrl}/api/nomenclature/products/${productId}/write-off`, {
      method: "POST",
      ...json({
        organizationId: orgId,
        warehouseId,
        cellId: null,
        quantity: 2,
        reasonId,
        supplierId: null,
        comment: "",
        orderRemovals: [{ orderId: customerOrderId1, quantity: 1 }],
      }),
    });
    assert.equal(woV29Reject.status, 503);
    assert.equal((await woV29Reject.json()).code, "stock_unsupported");

    // Validation errors for orderRemovals (400 before queueing)
    const woOverQty = await fetch(`${baseUrl}/api/nomenclature/products/${productId}/write-off`, {
      method: "POST",
      ...json({
        organizationId: orgId,
        warehouseId,
        cellId: null,
        quantity: 1,
        reasonId,
        supplierId: null,
        comment: "",
        orderRemovals: [{ orderId: customerOrderId1, quantity: 2 }],
      }),
    });
    assert.equal(woOverQty.status, 400);
    const woDupOrder = await fetch(`${baseUrl}/api/nomenclature/products/${productId}/write-off`, {
      method: "POST",
      ...json({
        organizationId: orgId,
        warehouseId,
        cellId: null,
        quantity: 2,
        reasonId,
        supplierId: null,
        comment: "",
        orderRemovals: [
          { orderId: customerOrderId1, quantity: 1 },
          { orderId: customerOrderId1, quantity: 1 },
        ],
      }),
    });
    assert.equal(woDupOrder.status, 400);

    const woPostPromise = fetch(`${baseUrl}/api/nomenclature/products/${productId}/write-off`, {
      method: "POST",
      ...json({ organizationId: orgId, warehouseId, cellId: null, quantity: 2, reasonId, supplierId: null, comment: "Повреждение упаковки" }),
    });
    const woPostJob = await pollJob();
    assert.equal(woPostJob.options.productEdit.action, "writeOffProduct");
    assert.equal(woPostJob.options.productEdit.quantity, 2);
    assert.equal(woPostJob.options.productEdit.orderRemovals, undefined);
    await replyJob(woPostJob, {
      productEdit: {
        action: "writeOffProduct",
        productId,
        ok: true,
        documentNumber: "НФНФ-000101",
        quantity: 2,
        reasonName: "Брак",
        organizationName: "ИП Кивасёв",
        warehouseName: "Основной склад",
        replacements: [],
        stock: 3,
        stockDetails: { original: 3, replacements: [] },
      },
    });
    const woPostRes = await woPostPromise;
    assert.equal(woPostRes.status, 200);
    const woPostBody = await woPostRes.json();
    assert.equal(woPostBody.stock, 3);
    assert.deepEqual(woPostBody.updatedOrders, []);
    assert.deepEqual(woPostBody.orderErrors, []);

    // 3c-2. Upgrade worker to v36: write-off-context returns orderItems and write-off removes from selected orders
    const pollJobV36 = async () => {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const res = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=36`, {
          headers: { Authorization: `Bearer ${conn.token}` },
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        if (body.stockRequest) return body.stockRequest;
        if (body.request) return body.request;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error("Timed out waiting for v36 1C worker job");
    };
    await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=36`, {
      headers: { Authorization: `Bearer ${conn.token}` },
    });

    const woCtxV36Promise = fetch(`${baseUrl}/api/nomenclature/products/${productId}/write-off-context`);
    const woCtxV36Job = await pollJobV36();
    await replyJob(woCtxV36Job, {
      productEdit: {
        action: "writeOffContext",
        productId,
        ok: true,
        product: {
          id: productId,
          name: "Ремень Miles 6PK1200",
          article: "6PK1200",
          brand: "Miles",
          unit: "шт",
          integerOnly: true,
          isBattery: false,
          canWriteOff: true,
        },
        locations: [sampleLocation],
        reasons: [{ id: reasonId, name: "Брак", requiresSupplier: false }],
        defaultReasonId: reasonId,
        suppliers: [],
        batterySerials: null,
        orderItems: [
          {
            orderId: customerOrderId1,
            orderLabel: "Заказ-наряд НФ-000210 от 12.12.2026",
            counterpartyName: "Иванов Иван",
            supplierOrderLabel: "Заказ поставщику ЗП-101 от 10.12.2026",
            hasSupplierOrder: true,
            orderQuantity: 2,
          },
          {
            orderId: customerOrderId2,
            orderLabel: "Заказ покупателя НФ-000215 от 12.12.2026",
            counterpartyName: "ООО Автопарк",
            supplierOrderLabel: "Со склада",
            hasSupplierOrder: false,
            orderQuantity: 1,
          },
        ],
      },
    });
    const woCtxV36Res = await woCtxV36Promise;
    assert.equal(woCtxV36Res.status, 200);
    const woCtxV36Body = await woCtxV36Res.json();
    assert.equal(woCtxV36Body.ordersCheckSupported, true);
    assert.equal(woCtxV36Body.orderItems.length, 2);
    assert.equal(woCtxV36Body.orderItems[0].hasSupplierOrder, true);

    const woOrdersPostPromise = fetch(`${baseUrl}/api/nomenclature/products/${productId}/write-off`, {
      method: "POST",
      ...json({
        organizationId: orgId,
        warehouseId,
        cellId: null,
        quantity: 2,
        reasonId,
        supplierId: null,
        comment: "Брак при проверке",
        orderRemovals: [
          { orderId: customerOrderId1, quantity: 1 },
          { orderId: customerOrderId2, quantity: 1 },
        ],
      }),
    });
    const woOrdersPostJob = await pollJobV36();
    assert.deepEqual(woOrdersPostJob.options.productEdit.orderRemovals, [
      { orderId: customerOrderId1, quantity: 1 },
      { orderId: customerOrderId2, quantity: 1 },
    ]);
    await replyJob(woOrdersPostJob, {
      productEdit: {
        action: "writeOffProduct",
        productId,
        ok: true,
        documentNumber: "НФНФ-000102",
        quantity: 2,
        reasonName: "Брак",
        organizationName: "ИП Кивасёв",
        warehouseName: "Основной склад",
        updatedOrders: [
          { orderId: customerOrderId1, orderLabel: "Заказ-наряд НФ-000210 от 12.12.2026" },
        ],
        orderErrors: ["Заказ покупателя НФ-000215 от 12.12.2026: заблокирован другим пользователем."],
        replacements: [],
        stock: 1,
        stockDetails: { original: 1, replacements: [] },
      },
    });
    const woOrdersPostRes = await woOrdersPostPromise;
    assert.equal(woOrdersPostRes.status, 200);
    const woOrdersPostBody = await woOrdersPostRes.json();
    assert.equal(woOrdersPostBody.updatedOrders.length, 1);
    assert.equal(woOrdersPostBody.orderErrors.length, 1);

    // 3d. POST service-expense
    const sePostPromise = fetch(`${baseUrl}/api/nomenclature/products/${productId}/service-expense`, {
      method: "POST",
      ...json({
        organizationId: orgId,
        warehouseId,
        cellId: null,
        quantity: 1,
        expenseAccountId: accountId,
        directionId: dirId,
        comment: "Смазка для подъёмника",
      }),
    });
    const sePostJob = await pollJob();
    assert.equal(sePostJob.options.productEdit.action, "serviceExpenseProduct");
    await replyJob(sePostJob, {
      productEdit: {
        action: "serviceExpenseProduct",
        productId,
        ok: true,
        documentNumber: "НФНФ-000036",
        quantity: 1,
        organizationName: "ИП Кивасёв",
        warehouseName: "Основной склад",
        expenseAccountName: "Расходные материалы",
        directionName: "Автосервис",
        replacements: [],
        stock: 2,
        stockDetails: { original: 2, replacements: [] },
      },
    });
    const sePostRes = await sePostPromise;
    assert.equal(sePostRes.status, 200);
    assert.equal((await sePostRes.json()).documentNumber, "НФНФ-000036");

    // 3e. Supplier order searchProducts + PATCH line + DELETE line
    const searchProdPromise = fetch(`${baseUrl}/api/purchasing/supplier-orders/products/search?q=6PK1200`);
    const searchProdJob = await pollJob();
    assert.equal(searchProdJob.kind, "stock");
    assert.equal(searchProdJob.options.supplierOrders.view, "searchProducts");
    await replyJob(searchProdJob, {
      supplierOrders: {
        view: "searchProducts",
        items: [{ id: productId, name: "Ремень Miles 6PK1200", article: "6PK1200", brand: "Miles" }],
      },
    });
    const searchProdRes = await searchProdPromise;
    assert.equal(searchProdRes.status, 200);
    assert.equal((await searchProdRes.json()).items.length, 1);

    const updatedOrderPayload = {
      id: orderId,
      number: "ЗП-001",
      date: "2026-12-09T10:00:00",
      supplier: "Армтек",
      buyer: "",
      contract: "",
      amount: 900,
      currency: "RUB",
      market: false,
      products: [{
        lineNumber: 1,
        productId,
        name: "Ремень Miles 6PK1200",
        article: "6PK1200",
        quantity: 2,
        stock: 3,
        receipt: "Ожидается",
        price: 450,
        amount: 900,
        returnDays: 14,
        expectedDate: "2026-12-12",
      }],
    };
    const patchLinePromise = fetch(`${baseUrl}/api/purchasing/supplier-orders/${orderId}/products/1`, {
      method: "PATCH",
      ...json({ productId, quantity: 2, price: 450, returnDays: 14, expectedDate: "2026-12-12" }),
    });
    const patchLineJob = await pollJob();
    assert.equal(patchLineJob.options.supplierOrders.view, "updateProduct");
    assert.equal(patchLineJob.options.supplierOrders.lineNumber, 1);
    await replyJob(patchLineJob, {
      supplierOrders: {
        view: "updateProduct",
        orderId,
        ok: true,
        posted: true,
        warning: "",
        error: "",
        order: updatedOrderPayload,
      },
    });
    const patchLineRes = await patchLinePromise;
    assert.equal(patchLineRes.status, 200);
    const patchLineBody = await patchLineRes.json();
    assert.equal(patchLineBody.ok, true);
    assert.equal(patchLineBody.order.amount, 900);

    const delLinePromise = fetch(
      `${baseUrl}/api/purchasing/supplier-orders/${orderId}/products/1?productId=${productId}`,
      { method: "DELETE" },
    );
    const delLineJob = await pollJob();
    assert.equal(delLineJob.options.supplierOrders.view, "removeProduct");
    await replyJob(delLineJob, {
      supplierOrders: {
        view: "removeProduct",
        orderId,
        ok: true,
        posted: true,
        warning: "",
        error: "",
        order: { ...updatedOrderPayload, amount: null, products: [] },
      },
    });
    const delLineRes = await delLinePromise;
    assert.equal(delLineRes.status, 200);
    assert.equal((await delLineRes.json()).order.products.length, 0);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});
