import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { parsePricingStockMatches } from "../src/backend/nomenclature/pricing-stock-contract.ts";
import { parseReplacementsResult, parseStockAnalogsInput, validateReplacementsResponse } from "../src/backend/nomenclature/replacements-contract.ts";
import { buildInterchangeabilityPrompt, matchSupplierBrands } from "../src/frontend/nomenclature-stock-analogs-dialog.js";

const json = (value, headers = {}) => ({ headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(value) });

async function withServer(run) {
  const directory = await mkdtemp(join(tmpdir(), "nomenclature-stock-analogs-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "database.sqlite");
  const server = createAggregatorServer({ application: { streamSearch: async () => {} }, publicDir: resolve("src/frontend") });
  const base = await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`)));
  try {
    await run({
      request: (path, options) => fetch(`${base}${path}`, options),
    });
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
}

test("pricing stock contract drops legacy OEM matches and keeps original/replacement only", () => {
  const parsed = parsePricingStockMatches([
    { index: 0, kind: "oem", quantity: 5 },
    { index: 1, kind: "original", quantity: 3 },
    { index: 2, kind: "replacement", quantity: 2 },
  ]);
  assert.deepEqual(parsed, [
    { index: 1, kind: "original", quantity: 3 },
    { index: 2, kind: "replacement", quantity: 2 },
  ]);
});

test("stock-analogs endpoint gates worker v42 -> 503 and completes v43 -> 200 in one batch", async () => {
  await withServer(async ({ request }) => {
    const keyRes = await request("/api/nomenclature/connection", { method: "POST", ...json({}) });
    const { token } = await keyRes.json();
    const headers = { Authorization: `Bearer ${token}` };
    const poll = async (version, waitSeconds = 0) => {
      const res = await request(`/api/integration/1c/nomenclature/requests?waitSeconds=${waitSeconds}&stock=${version}`, { headers });
      assert.equal(res.status, 200);
      return (await res.json()).request;
    };

    const sourceId = randomUUID();
    const analogA = randomUUID();
    const analogB = randomUUID();
    const payload = {
      sourceProductId: sourceId,
      items: [
        { article: "OP616/3", brand: "FILTRON" },
        { article: "OC977/1", brand: "MAHLE" },
      ],
    };

    // Older v42 worker must be rejected immediately with 503 stock_unsupported.
    assert.equal(await poll(42), null);
    const v42Res = await request("/api/nomenclature/replacements/stock-analogs", { method: "POST", ...json(payload) });
    assert.equal(v42Res.status, 503);
    const v42Body = await v42Res.json();
    assert.equal(v42Body.code, "stock_unsupported");

    // Updated v43 worker claims the job and completes in one batch.
    assert.equal(await poll(43), null);
    const waiting = request("/api/nomenclature/replacements/stock-analogs", { method: "POST", ...json(payload) });
    const job = await poll(43, 2);
    assert.ok(job);
    assert.equal(job.options.replacements.action, "stockMatches");
    assert.equal(job.options.replacements.sourceProductId, sourceId);
    assert.equal(job.options.replacements.items.length, 2);

    // Reject if sourceProductId is returned in items.
    const badRes = await request("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({
        requestId: job.id,
        leaseId: job.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        replacements: {
          action: "stockMatches",
          items: [{ id: sourceId, name: "Self", article: "W712/95", brand: "MANN", kind: "original", quantity: 1, alreadyLinked: false }],
        },
      }, headers),
    });
    assert.equal(badRes.status, 400);

    // Reject OEM kind in stockMatches.
    const oemRes = await request("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({
        requestId: job.id,
        leaseId: job.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        replacements: {
          action: "stockMatches",
          items: [{ id: analogA, name: "Filter", article: "OP616/3", brand: "FILTRON", kind: "oem", quantity: 4, alreadyLinked: false }],
        },
      }, headers),
    });
    assert.equal(oemRes.status, 400);

    const okRes = await request("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({
        requestId: job.id,
        leaseId: job.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        replacements: {
          action: "stockMatches",
          items: [
            { id: analogA, name: "Фильтр масляный OP616/3 | FILTRON", article: "OP616/3", brand: "FILTRON", kind: "original", quantity: 4, alreadyLinked: false },
            { id: analogB, name: "Фильтр масляный OC977/1 | MAHLE", article: "OC977/1", brand: "MAHLE", kind: "replacement", quantity: 2, alreadyLinked: true },
          ],
        },
      }, headers),
    });
    assert.equal(okRes.status, 200);

    const res = await waiting;
    assert.equal(res.status, 200);
    assert.match(res.headers.get("server-timing"), /^stock-analogs;dur=/);
    const body = await res.json();
    assert.equal(body.items.length, 2);
    assert.equal(body.items[0].id, analogA);
    assert.equal(body.items[0].alreadyLinked, false);
    assert.equal(body.items[1].id, analogB);
    assert.equal(body.items[1].alreadyLinked, true);
  });
});

test("matchSupplierBrands and buildInterchangeabilityPrompt produce exact brand matches and strict 100% prompt", () => {
  assert.deepEqual(matchSupplierBrands("MANN", ["MANN-FILTER", "FILTRON", "BOSCH"]), ["MANN-FILTER"]);
  assert.deepEqual(matchSupplierBrands("BOSCH", ["BOSCH", "ROBERT BOSCH"]), ["BOSCH"]);
  assert.deepEqual(matchSupplierBrands("VICTOR REINZ", ["REINZ", "ELRING"]), ["REINZ"]);

  const parsedInput = parseStockAnalogsInput({ items: [{ article: "OP616/3", brand: "Filtron" }] });
  assert.equal(parsedInput.items.length, 1);
  const parsedResult = parseReplacementsResult({
    action: "stockMatches",
    items: [{ id: randomUUID(), name: "Фильтр", article: "OP616/3", brand: "FILTRON", kind: "original", quantity: 3, alreadyLinked: false }],
  });
  validateReplacementsResponse({ action: "stockMatches", items: parsedInput.items }, parsedResult);

  const prompt = buildInterchangeabilityPrompt(
    { name: "Фильтр масляный W712/95 | MANN", brand: "MANN", article: "W712/95" },
    [
      { displayNumber: 1, brand: "FILTRON", article: "OP616/3", name: "Фильтр масляный OP616/3 | FILTRON", kind: "original", quantity: 4 },
      { displayNumber: 2, brand: "MAHLE", article: "OC977/1", name: "Фильтр масляный OC977/1 | MAHLE", kind: "replacement", quantity: 2 },
    ],
  );
  assert.match(prompt, /взаимозаменяемость/i);
  assert.match(prompt, /подумай/i);
  assert.match(prompt, /100 процентов|100%/i);
  assert.match(prompt, /W712\/95/);
  assert.match(prompt, /1\. FILTRON \| OP616\/3/);
  assert.match(prompt, /2\. MAHLE \| OC977\/1/);
});
