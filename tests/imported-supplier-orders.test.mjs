import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { importedSupplierOrdersCheckPath, importedSupplierOrdersIntegrationPath } from "../src/backend/http/imported-supplier-orders.ts";
import { NomenclatureService } from "../src/backend/nomenclature/nomenclature-service.ts";
import { ImportedSupplierOrders } from "../src/backend/purchasing/imported-supplier-orders.ts";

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
  } finally {
    sseAbort.abort();
    await new Promise((resolveClose) => server.close(resolveClose));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(dir, { recursive: true, force: true });
  }
});
