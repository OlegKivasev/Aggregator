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
