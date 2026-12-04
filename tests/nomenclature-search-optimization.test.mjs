import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { NomenclatureService } from "../src/backend/nomenclature/nomenclature-service.ts";
import { defaultStockSort } from "../src/backend/nomenclature/stock-sort.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

test("stock queue migrates legacy schema and backfills min_version and priority", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nomenclature-opt-migrate-"));
  const path = join(directory, "nomenclature.sqlite");
  const now = Date.now();
  const token = "a".repeat(48);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const db = new DatabaseSync(path);
  try {
    db.exec(`CREATE TABLE nomenclature_sources (id TEXT PRIMARY KEY, token_hash TEXT, last_seen INTEGER) STRICT;
      CREATE TABLE nomenclature_stock_requests (
      id TEXT PRIMARY KEY, cursor TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, lease_id TEXT, lease_until INTEGER, result_json TEXT, query TEXT NOT NULL DEFAULT '',
      sort_field TEXT NOT NULL DEFAULT 'id', sort_direction TEXT NOT NULL DEFAULT 'asc', options TEXT NOT NULL DEFAULT ''
    ) STRICT;`);
    db.prepare("INSERT INTO nomenclature_sources VALUES ('nomenclature', ?, ?)").run(tokenHash, now);
    db.prepare("INSERT INTO nomenclature_stock_requests VALUES (?,?, 'pending', ?,?, NULL,NULL,NULL, ?,?,?,?)")
      .run("pricing-job", "", now, now + 30_000, "", "id", "asc", JSON.stringify({ availability: "all", priceType: null, pricingStock: [{ article: "A1", brand: "B1" }] }));
    db.prepare("INSERT INTO nomenclature_stock_requests VALUES (?,?, 'pending', ?,?, NULL,NULL,NULL, ?,?,?,?)")
      .run("search-job", "", now + 1, now + 30_000, "колодки", "id", "asc", JSON.stringify({ availability: "available", priceType: null, searchMode: "text", inventory: true }));
  } finally { db.close(); }

  const service = new NomenclatureService(path, () => now);
  try {
    // Interactive search (priority 0, min_version 7) must overtake older pricing job (priority 1, min_version 15).
    const v6 = service.claimForWorker(token, 6);
    assert.equal(v6, null);
    const v7 = service.claimForWorker(token, 7);
    assert.equal(v7?.id, "search-job");
    const v14 = service.claimForWorker(token, 14);
    assert.equal(v14, null);
    const v15 = service.claimForWorker(token, 15);
    assert.equal(v15?.id, "pricing-job");
  } finally {
    service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("idle worker wait avoids periodic wakeups and wakes immediately on new work or lease expiry", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nomenclature-opt-wait-"));
  const path = join(directory, "nomenclature.sqlite");
  let clock = 1_000_000;
  const service = new NomenclatureService(path, () => clock);
  try {
    const token = service.rotateKey();
    service.claimForWorker(token, 16);

    // 1. Idle wait with no leased jobs should sleep full requested window (not wake at 1000 ms).
    const idleController = new AbortController();
    let idleFinished = false;
    const idlePromise = service.wait(idleController.signal, 5_000).then(() => { idleFinished = true; });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(idleFinished, false);

    // 2. Enqueueing a search wakes the waiting worker immediately.
    const loadController = new AbortController();
    const pending = service.loadStock(null, loadController.signal, "фильтр", defaultStockSort, {
      availability: "available", priceType: null, searchMode: "text", inventory: true,
    });
    await idlePromise;
    assert.equal(idleFinished, true);

    // 3. Claiming leases the job for 10_000 ms; advancing clock close to lease expiry makes wait wake promptly.
    const job = service.claimForWorker(token, 16);
    assert.ok(job);
    clock += 9_960;
    const started = performance.now();
    await service.wait(new AbortController().signal, 5_000);
    const waited = performance.now() - started;
    assert.ok(waited < 500, `Expected prompt wake near lease expiry, waited ${waited.toFixed(1)} ms`);

    loadController.abort(new Error("done"));
    await assert.rejects(pending);
  } finally {
    service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("aggregator HTTP server configures keepAliveTimeout for long 1C worker queries", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nomenclature-opt-keepalive-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const stub = new Proxy({}, { get: () => () => { throw new Error("unused"); } });
  const server = createAggregatorServer({ application: stub, publicDir: directory });
  try {
    assert.ok(server.keepAliveTimeout >= 65_000, `keepAliveTimeout was ${server.keepAliveTimeout}`);
    assert.ok(server.headersTimeout > server.keepAliveTimeout);
  } finally {
    server.close();
    if (previous === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});

test("rapid sequential stock searches complete quickly with precomputed queue columns", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nomenclature-opt-bench-"));
  const path = join(directory, "nomenclature.sqlite");
  const service = new NomenclatureService(path);
  try {
    const token = service.rotateKey();
    service.claimForWorker(token, 16);
    const product = { id: randomUUID(), name: "Тормозные колодки Honda", article: "L309-14-248", quantity: 3, incoming: { original: 0, replacement: 1 } };
    const started = performance.now();
    for (let i = 0; i < 50; i += 1) {
      const pending = service.loadStock(null, new AbortController().signal, `колодки ${i}`, defaultStockSort, {
        availability: "available", priceType: null, searchMode: "text", inventory: true,
      });
      const job = service.claimForWorker(token, 16);
      assert.ok(job);
      service.completeStock(token, {
        requestId: job.id, leaseId: job.leaseId, status: "completed",
        products: [product], hasMore: false, lastSortValue: null, totalCount: 1, priceTypes: [],
      });
      const page = await pending;
      assert.equal(page.products.length, 1);
    }
    const elapsed = performance.now() - started;
    console.log(`Nomenclature queue benchmark: 50 sequential searches (enqueue + claim + complete) in ${elapsed.toFixed(1)} ms (${(elapsed / 50).toFixed(2)} ms/search).`);
    assert.ok(elapsed < 5_000);
  } finally {
    service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("first-page interactive search overtakes pagination prefetch and pricing stock", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nomenclature-opt-priority-"));
  const path = join(directory, "nomenclature.sqlite");
  let clock = 1_000_000;
  const service = new NomenclatureService(path, () => clock);
  try {
    const token = service.rotateKey();
    service.claimForWorker(token, 20);
    const product = { id: randomUUID(), name: "Масло моторное", article: "OIL-1", quantity: 5, incoming: { original: 0, replacement: 0 } };
    const options = { availability: "available", priceType: null, searchMode: "text", inventory: true };

    const firstPage = service.loadStock(null, new AbortController().signal, "", defaultStockSort, options);
    const firstJob = service.claimForWorker(token, 20);
    assert.ok(firstJob);
    service.completeStock(token, {
      requestId: firstJob.id, leaseId: firstJob.leaseId, status: "completed",
      products: Array.from({ length: 100 }, () => ({ ...product, id: randomUUID() })),
      hasMore: true, lastSortValue: null, totalCount: 250, priceTypes: [],
    });
    const page1 = await firstPage;
    assert.ok(page1.nextCursor);

    // Enqueue pricing (prio 2), then page-2 prefetch (prio 1), then fresh interactive search (prio 0).
    clock += 10;
    const pricing = service.loadStock(null, new AbortController().signal, "", defaultStockSort, {
      availability: "all", priceType: null, pricingStock: [{ article: "OIL-1", brand: "TEST" }],
    });
    clock += 10;
    const page2 = service.loadStock(page1.nextCursor, new AbortController().signal, "", defaultStockSort, options);
    clock += 10;
    const freshSearch = service.loadStock(null, new AbortController().signal, "масло", defaultStockSort, options);

    const job1 = service.claimForWorker(token, 20);
    const job2 = service.claimForWorker(token, 20);
    const job3 = service.claimForWorker(token, 20);
    assert.equal(job1?.query, "масло", "fresh interactive search must be claimed before page-2 prefetch");
    assert.equal(job1?.after, null);
    assert.ok(job2?.after, "page-2 pagination must be claimed before background pricing");
    assert.ok(job3?.options?.pricingStock, "pricing stock must be claimed last");

    service.completeStock(token, { requestId: job1.id, leaseId: job1.leaseId, status: "completed", products: [product], hasMore: false, lastSortValue: null, totalCount: 1, priceTypes: [] });
    service.completeStock(token, { requestId: job2.id, leaseId: job2.leaseId, status: "completed", products: [product], hasMore: false, lastSortValue: null });
    service.completeStock(token, { requestId: job3.id, leaseId: job3.leaseId, status: "completed", products: [], hasMore: false, lastSortValue: null, pricingStock: [] });
    await Promise.all([freshSearch, page2, pricing]);
  } finally {
    service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("stock-results with nextStock piggybacks queued job and serveJson gzips large responses", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nomenclature-opt-http-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const stub = new Proxy({}, { get: () => () => { throw new Error("unused"); } });
  const server = createAggregatorServer({ application: stub, publicDir: directory });
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const conn = await (await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    })).json();
    const headers = { Authorization: `Bearer ${conn.token}`, "Content-Type": "application/json" };

    // Bring worker online at v20.
    const init = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=20`, { headers });
    assert.equal(init.status, 200);

    // Enqueue two browser searches.
    const req1 = fetch(`${origin}/api/nomenclature/stock?details=1&inventory=1&availability=available&searchMode=text&navigation=0&q=%D0%BC%D0%B0%D1%81%D0%BB%D0%BE`, {
      headers: { "Accept-Encoding": "gzip" },
    });
    const req2 = fetch(`${origin}/api/nomenclature/stock?details=1&inventory=1&availability=available&searchMode=text&navigation=0&q=%D1%84%D0%B8%D0%BB%D1%8C%D1%82%D1%80`);

    const polled = await (await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=20`, { headers })).json();
    assert.ok(polled.request);

    // Build a >1 KB payload so serveJson compresses it with gzip.
    const manyProducts = Array.from({ length: 20 }, (_, i) => ({
      id: randomUUID(), name: `Масло синтетическое 5W-40 канистра 4л #${i}`, article: `OIL-5W40-${i}`, quantity: 3, incoming: { original: 0, replacement: 0 },
    }));
    const post1 = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results?nextStock=20`, {
      method: "POST", headers,
      body: JSON.stringify({
        requestId: polled.request.id, leaseId: polled.request.leaseId, status: "completed",
        products: manyProducts, hasMore: false, lastSortValue: null, totalCount: 20, priceTypes: [],
      }),
    });
    assert.equal(post1.status, 200);
    const ack1 = await post1.json();
    assert.equal(ack1.accepted, true);
    assert.ok(ack1.nextRequest, "POST stock-results?nextStock=20 must piggyback the next queued job");

    const post2 = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results?nextStock=20`, {
      method: "POST", headers,
      body: JSON.stringify({
        requestId: ack1.nextRequest.id, leaseId: ack1.nextRequest.leaseId, status: "completed",
        products: [], hasMore: false, lastSortValue: null, totalCount: 0, priceTypes: [],
      }),
    });
    assert.equal(post2.status, 200);
    const ack2 = await post2.json();
    assert.equal(ack2.nextRequest, undefined);

    const res1 = await req1;
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get("content-encoding"), "gzip");
    const body1 = await res1.json();
    assert.equal(body1.products.length, 20);
    const res2 = await req2;
    assert.equal(res2.status, 200);

    // Invalid query parameter on stock-results must still return 400.
    const bad = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results?foo=1`, {
      method: "POST", headers, body: "{}",
    });
    assert.equal(bad.status, 400);
  } finally {
    server.close();
    if (previous === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
