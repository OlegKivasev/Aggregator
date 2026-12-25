import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { importedSupplierOrdersCheckPath, importedSupplierOrdersIntegrationPath } from "../src/backend/http/imported-supplier-orders.ts";
import { NomenclatureService } from "../src/backend/nomenclature/nomenclature-service.ts";
import { ImportedSupplierOrders } from "../src/backend/purchasing/imported-supplier-orders.ts";
import { orderImportPayload, orderDeltaImportPayload } from "../src/frontend/order-copy.js";

test("ImportedSupplierOrders persists UUIDs idempotently and notifies subscribers", async () => {
  const dir = await mkdtemp(join(tmpdir(), "imported-orders-store-"));
  const store = new ImportedSupplierOrders(join(dir, "orders.sqlite"));
  try {
    const id1 = "11111111-2222-8333-8444-555555555555";
    const id2 = "aaaaaaaa-bbbb-8ccc-8ddd-eeeeeeeeeeee";
    const events = [];
    const unsubscribe = store.subscribe((ids) => events.push(ids));
    assert.ok(unsubscribe);

    assert.deepEqual(store.filterImported([id1, id2]), []);
    assert.deepEqual(store.markImported([id1.toUpperCase(), id1]), [id1]);
    assert.deepEqual(events, [[id1]]);
    assert.deepEqual(store.filterImported([id1, id2]), [id1]);

    // Marking the same ID again does not re-emit an event.
    assert.deepEqual(store.markImported([id1]), [id1]);
    assert.deepEqual(events, [[id1]]);

    assert.deepEqual(store.markImported([id1, id2]), [id1, id2]);
    assert.deepEqual(events, [[id1], [id2]]);
    assert.deepEqual(new Set(store.filterImported([id1, id2])), new Set([id1, id2]));

    unsubscribe();
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("1C integration endpoint marks imported orders, check endpoint returns them, and SSE broadcasts live", async () => {
  const dir = await mkdtemp(join(tmpdir(), "imported-orders-http-"));
  const db = join(dir, "orders.sqlite");
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = db;

  const nomenclature = new NomenclatureService(db);
  const key = nomenclature.rotateKey();
  nomenclature.close();

  const server = createAggregatorServer({
    publicDir: resolve("src/frontend"),
    application: {
      streamSearch: async () => {},
      listSupplierSessions: () => [],
      validateSession: async () => ({ supplier: "armtek", authorized: false }),
      setArmtekCredentials: async () => ({ supplier: "armtek", authorized: false }),
      setAutopiterCredentials: async () => ({ supplier: "autopiter", authorized: false }),
      setForumAutoCredentials: async () => ({ supplier: "forum-auto", authorized: false }),
      setMladovCredentials: async () => ({ supplier: "mladov", authorized: false }),
      setMotorDetalCredentials: async () => ({ supplier: "motor-detal", authorized: false }),
      setPartKomCredentials: async () => ({ supplier: "part-kom", authorized: false }),
      setRosskoCredentials: async () => ({ supplier: "rossko", authorized: false }),
      setStpartsCredentials: async () => ({ supplier: "stparts", authorized: false }),
      disconnectSupplier: async () => ({ supplier: "armtek", authorized: false }),
    },
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const orderId1 = "12345678-1234-8123-8123-1234567890ab";
  const orderId2 = "abcdef12-3456-8789-8abc-def123456789";

  const sseAbort = new AbortController();
  try {
    // Reject unauthorized 1C request
    const unauth = await fetch(`${baseUrl}${importedSupplierOrdersIntegrationPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderIds: [orderId1] }),
    });
    assert.equal(unauth.status, 401);

    // Open SSE stream
    const sseResponse = await fetch(`${baseUrl}/api/order-history/counterparties/events`, { signal: sseAbort.signal });
    assert.equal(sseResponse.status, 200);
    const reader = sseResponse.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "";
    const readUntil = async (predicate) => {
      while (!predicate(sseBuffer)) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
      }
      return sseBuffer;
    };
    await readUntil((text) => text.includes("data: "));

    // Initially none imported
    const beforeCheck = await fetch(`${baseUrl}${importedSupplierOrdersCheckPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [orderId1, orderId2] }),
    });
    assert.equal(beforeCheck.status, 200);
    assert.deepEqual(await beforeCheck.json(), { importedIds: [] });

    // 1C reports imported orders
    const markRes = await fetch(`${baseUrl}${importedSupplierOrdersIntegrationPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({ orderIds: [orderId1, orderId2] }),
    });
    assert.equal(markRes.status, 200);
    const markBody = await markRes.json();
    assert.equal(markBody.ok, true);
    assert.deepEqual(new Set(markBody.importedIds), new Set([orderId1, orderId2]));

    // SSE receives live event: imported
    const streamText = await readUntil((text) => text.includes("event: imported") && text.includes(orderId2));
    assert.match(streamText, /event: imported\ndata: \{"ids":\[/);

    // Subsequent check returns both IDs
    const afterCheck = await fetch(`${baseUrl}${importedSupplierOrdersCheckPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [orderId1, orderId2] }),
    });
    assert.equal(afterCheck.status, 200);
    const afterBody = await afterCheck.json();
    assert.deepEqual(new Set(afterBody.importedIds), new Set([orderId1, orderId2]));

    // 1C reports item details for orderId1 (initial 1 item), then supplier adds a second item
    const markDetailsRes = await fetch(`${baseUrl}${importedSupplierOrdersIntegrationPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        orderIds: [orderId1],
        orderDetails: [
          {
            id: orderId1,
            items: [{ article: "'21700372407000", brand: "LADA", quantity: 1 }],
          },
        ],
      }),
    });
    assert.equal(markDetailsRes.status, 200);

    // Check with VAZ short form + newly appended item: first item matches, second item is returned as partial delta
    const partialCheckRes = await fetch(`${baseUrl}${importedSupplierOrdersCheckPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orders: [
          {
            id: orderId1,
            items: [
              { article: "2170-3724070", brand: "LADA", quantity: 1 },
              { article: "OC-384", brand: "KNECHT", quantity: 2 },
            ],
          },
        ],
      }),
    });
    assert.equal(partialCheckRes.status, 200);
    const partialBody = await partialCheckRes.json();
    assert.deepEqual(partialBody.importedIds, []);
    assert.deepEqual(partialBody.partialOrders, [
      {
        id: orderId1,
        remainingItems: [{ index: 1, quantity: 2 }],
        importedItemsCount: 1,
      },
    ]);

    // Delta import reported with baseOrderId closes the remaining item
    const deltaId = "99999999-8888-8777-8666-555555555555";
    const markDeltaRes = await fetch(`${baseUrl}${importedSupplierOrdersIntegrationPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        orderIds: [deltaId],
        orderDetails: [
          {
            id: deltaId,
            baseOrderId: orderId1,
            items: [{ article: "OC384", brand: "Knecht", quantity: 2 }],
          },
        ],
      }),
    });
    assert.equal(markDeltaRes.status, 200);

    const fullCheckRes = await fetch(`${baseUrl}${importedSupplierOrdersCheckPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orders: [
          {
            id: orderId1,
            items: [
              { article: "2170-3724070", brand: "LADA", quantity: 1 },
              { article: "OC-384", brand: "KNECHT", quantity: 2 },
            ],
          },
        ],
      }),
    });
    assert.equal(fullCheckRes.status, 200);
    const fullBody = await fullCheckRes.json();
    assert.deepEqual(fullBody.importedIds, [orderId1]);
    assert.deepEqual(fullBody.partialOrders, []);
  } finally {
    sseAbort.abort();
    await new Promise((resolveClose) => server.close(resolveClose));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(dir, { recursive: true, force: true });
  }
});

test("ImportedSupplierOrders detects newly appended items, quantity increases, and legacy backfill", async () => {
  const dir = await mkdtemp(join(tmpdir(), "imported-orders-partial-"));
  const store = new ImportedSupplierOrders(join(dir, "orders.sqlite"));
  try {
    const baseId = "11111111-2222-8333-8444-555555555555";
    const legacyId = "22222222-3333-8444-8555-666666666666";

    // 1. Initial import with 1 item
    store.recordImportedOrderItems([
      { orderId: baseId, items: [{ article: "2109-6205012-10", brand: "LADA", quantity: 1 }] },
    ]);

    // Same item with VAZ 5th-digit 0 variant is fully covered
    let ev = store.evaluateOrders([
      { id: baseId, items: [{ article: "21090-6205012-10", brand: "LADA", quantity: 1 }] },
    ]);
    assert.equal(ev[0].status, "imported");
    assert.deepEqual(ev[0].remainingItems, []);

    // Supplier increases qty of existing item to 3 AND adds a brand new item
    ev = store.evaluateOrders([
      {
        id: baseId,
        items: [
          { article: "21090-6205012-10", brand: "LADA", quantity: 3 },
          { article: "W-712/95", brand: "MANN-FILTER", quantity: 2 },
        ],
      },
    ]);
    assert.equal(ev[0].status, "partial");
    assert.deepEqual(ev[0].remainingItems, [
      { index: 0, quantity: 2 },
      { index: 1, quantity: 2 },
    ]);

    // 2. Legacy order without snapshot -> status "legacy", then backfilled with onlyIfUntracked
    store.markImported([legacyId]);
    ev = store.evaluateOrders([
      {
        id: legacyId,
        items: [
          { article: "A-100", brand: "BOSCH", quantity: 1 },
          { article: "B-200", brand: "TRW", quantity: 1 },
        ],
      },
    ]);
    assert.equal(ev[0].status, "legacy");

    store.recordImportedOrderItems(
      [{ orderId: legacyId, items: [{ article: "A100", brand: "Bosch", quantity: 1 }] }],
      { mode: "replace", onlyIfUntracked: true },
    );
    ev = store.evaluateOrders([
      {
        id: legacyId,
        items: [
          { article: "A-100", brand: "BOSCH", quantity: 1 },
          { article: "B-200", brand: "TRW", quantity: 1 },
        ],
      },
    ]);
    assert.equal(ev[0].status, "partial");
    assert.deepEqual(ev[0].remainingItems, [{ index: 1, quantity: 1 }]);

    // 3. Unmarking a deleted-in-1C order resets status to "new" and clears snapshot/items
    const removed = store.unmarkImported([baseId]);
    assert.deepEqual(removed, [baseId]);
    ev = store.evaluateOrders([
      { id: baseId, items: [{ article: "21090-6205012-10", brand: "LADA", quantity: 1 }] },
    ]);
    assert.equal(ev[0].status, "new");
  } finally {
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("orderDeltaImportPayload builds deterministic 1C-compatible delta JSON with baseOrderId", async () => {
  const order = {
    number: "ORD-777",
    date: "2026-12-23",
    items: [
      { article: "2170-3724070", brand: "LADA", title: "Жгут", quantity: 1, price: 500, expectedDate: "2026-12-25", returnDays: 14 },
      { article: "OC-384", brand: "KNECHT", title: "Фильтр", quantity: 2, price: 350, expectedDate: "2026-12-26", returnDays: 14 },
    ],
  };
  const cp = "11111111-2222-4333-8444-555555555555";
  const base = await orderImportPayload(order, "armtek", cp);
  const delta1 = await orderDeltaImportPayload(order, "armtek", cp, [{ index: 1, quantity: 2 }]);
  const delta2 = await orderDeltaImportPayload(order, "armtek", cp, [{ index: 1, quantity: 2 }]);

  assert.notEqual(delta1.id, base.id);
  assert.equal(delta1.id, delta2.id);
  assert.equal(delta1.baseOrderId, base.id);
  assert.equal(delta1.number, `TEST-${delta1.id.replaceAll("-", "").slice(0, 20).toUpperCase()}`);
  assert.equal(delta1.sourceOrderNumber, "ORD-777");
  assert.equal(delta1.items.length, 1);
  assert.equal(delta1.items[0].article, "OC-384");
  assert.equal(delta1.items[0].quantity, 2);
});
