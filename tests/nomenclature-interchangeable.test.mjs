import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import {
  parseAddReplacementInput,
  parseLinkReplacementsInput,
  parseReplacementSearchRequest,
  parseReplacementsResult,
  validateReplacementsResponse,
} from "../src/backend/nomenclature/replacements-contract.ts";
import { parseProductCardResult, productCardForRepair } from "../src/backend/nomenclature/product-card-contract.ts";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("replacements contract validates inputs and 1C responses strictly", () => {
  const a = randomUUID();
  const b = randomUUID();
  const c = randomUUID();

  assert.deepEqual(
    parseReplacementSearchRequest(new URLSearchParams({ q: "  Фильтр   OC 90  ", exclude: a })),
    { action: "search", query: "фильтр oc 90", excludeId: a },
  );
  assert.throws(() => parseReplacementSearchRequest(new URLSearchParams({ q: "   " })));
  assert.throws(() => parseReplacementSearchRequest(new URLSearchParams({ q: "ok", extra: "1" })));

  assert.deepEqual(parseAddReplacementInput(a, { targetId: b, chain: false }), { productId: a, targetId: b, chain: false });
  assert.deepEqual(parseAddReplacementInput(a, { targetId: b }), { productId: a, targetId: b, chain: true });
  assert.throws(() => parseAddReplacementInput(a, { targetId: a }));

  assert.deepEqual(parseLinkReplacementsInput({ productIds: [a, b, a, c], chain: true }), { productIds: [a, b, c], chain: true });
  assert.throws(() => parseLinkReplacementsInput({ productIds: [a, a] }));
  assert.throws(() => parseLinkReplacementsInput({ productIds: Array.from({ length: 51 }, () => randomUUID()) }));

  const searchResult = parseReplacementsResult({
    action: "search",
    items: [{ id: b, name: "Фильтр OC 90", article: "OC90", brand: "MAHLE" }],
  });
  assert.equal(searchResult.action, "search");
  assert.throws(() => validateReplacementsResponse({ action: "search", query: "oc", excludeId: b }, searchResult));

  const addResult = parseReplacementsResult({
    action: "add",
    productId: a,
    ok: true,
    linkedCount: 3,
    replacements: [
      { id: b, name: "Фильтр OC 90", article: "OC90", brand: "MAHLE", automatic: false },
      { id: c, name: "Фильтр W712/75", article: "W712/75", brand: "MANN", automatic: true },
    ],
    stock: 7,
    stockDetails: { original: 2, replacements: [{ id: b, name: "Фильтр OC 90", article: "OC90", quantity: 5 }] },
  });
  assert.equal(addResult.action, "add");
  assert.throws(() => validateReplacementsResponse({ action: "add", productId: b, targetId: c, chain: true, actionId: randomUUID() }, addResult));

  const cardResult = parseProductCardResult({
    id: a,
    view: "preview",
    data: {
      name: "Фильтр A", article: "A-1", brand: "Brand", category: "Фильтры", unit: "шт",
      stock: 2, stockDetails: { original: 2, replacements: [] },
      image: null, incoming: null, monthlySales: null, average: null, recommendation: null,
      period: { from: "2026-11-01", to: "2026-12-01" }, prices: [], oem: [], applicability: [],
      replacements: [{ id: b, name: "Фильтр B", article: "B-1", brand: "BrandB", automatic: true }],
      canEditReplacements: true,
    },
  });
  const unrestrictedRepairCard = productCardForRepair(cardResult, { hideArticle: false, hideBrand: false });
  assert.equal(unrestrictedRepairCard.data.canEditReplacements, true);
  const restrictedRepairCard = productCardForRepair(cardResult, { hideArticle: true, hideBrand: false });
  assert.equal(restrictedRepairCard.data.canEditReplacements, false);
});

test("interchangeable HTTP routes enforce worker v18, nomenclature permission, and full add/remove/link/search flow", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nomenclature-interchangeable-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "database.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "secret");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
    auth,
  });
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const login = async (fio, password) => {
      const response = await fetch(origin + "/api/auth/login", { method: "POST", ...json({ fio, password }) });
      assert.equal(response.status, 200);
      return response.headers.get("set-cookie").split(";")[0];
    };
    const adminCookie = await login("Администратор", "secret");
    const createUser = await fetch(origin + "/api/users", {
      method: "POST",
      ...json({ fio: "Механик", password: "pw1", permissions: ["repairs"] }, { Cookie: adminCookie }),
    });
    assert.equal(createUser.status, 201);
    const mechanicCookie = await login("Механик", "pw1");

    const connRes = await fetch(origin + "/api/nomenclature/connection", { method: "POST", ...json({}, { Cookie: adminCookie }) });
    const { token } = await connRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };
    const poll = async (version, wait = 0) => {
      const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=${wait}&stock=${version}`, { headers: workerHeaders });
      assert.equal(res.status, 200);
      return (await res.json()).request;
    };
    const complete = (job, replacements) => fetch(origin + "/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, lastSortValue: null, replacements }, workerHeaders),
    });

    const a = randomUUID();
    const b = randomUUID();
    const c = randomUUID();

    // User without nomenclature permission is rejected on all 4 routes.
    assert.equal((await fetch(`${origin}/api/nomenclature/replacements/search?q=filter`, { headers: { Cookie: mechanicCookie } })).status, 403);
    assert.equal((await fetch(`${origin}/api/nomenclature/replacements/link`, { method: "POST", ...json({ productIds: [a, b], chain: true }, { Cookie: mechanicCookie }) })).status, 403);
    assert.equal((await fetch(`${origin}/api/nomenclature/products/${a}/replacements`, { method: "POST", ...json({ targetId: b, chain: true }, { Cookie: mechanicCookie }) })).status, 403);
    assert.equal((await fetch(`${origin}/api/nomenclature/products/${a}/replacements/${b}`, { method: "DELETE", headers: { Cookie: mechanicCookie } })).status, 403);

    // Worker v17 rejects replacement actions immediately with 503 stock_unsupported.
    assert.equal(await poll(17), null);
    const oldRes = await fetch(`${origin}/api/nomenclature/replacements/search?q=filter`, { headers: { Cookie: adminCookie } });
    assert.equal(oldRes.status, 503);
    assert.equal((await oldRes.json()).code, "stock_unsupported");

    // Worker v18 handles search, add, remove (including automatic error), and link.
    assert.equal(await poll(18), null);

    // 1. Search
    const searchPromise = fetch(`${origin}/api/nomenclature/replacements/search?q=${encodeURIComponent("OC 90")}&exclude=${a}`, {
      headers: { Cookie: adminCookie },
    });
    const searchJob = await poll(18, 20);
    assert.deepEqual(searchJob.options.replacements, { action: "search", query: "oc 90", excludeId: a });
    assert.equal((await complete(searchJob, {
      action: "search",
      items: [{ id: b, name: "Фильтр OC 90 | MAHLE", article: "OC 90", brand: "MAHLE" }],
    })).status, 200);
    const searchResp = await searchPromise;
    assert.equal(searchResp.status, 200);
    assert.match(searchResp.headers.get("server-timing") ?? "", /replacements;dur=.*desc="search"/);
    assert.deepEqual(await searchResp.json(), {
      items: [{ id: b, name: "Фильтр OC 90 | MAHLE", article: "OC 90", brand: "MAHLE" }],
    });

    // 2. Add replacement in product card
    const addPromise = fetch(`${origin}/api/nomenclature/products/${a}/replacements`, {
      method: "POST",
      ...json({ targetId: b, chain: true }, { Cookie: adminCookie }),
    });
    const addJob = await poll(18, 20);
    assert.equal(addJob.options.replacements.action, "add");
    assert.equal(addJob.options.replacements.productId, a);
    assert.equal(addJob.options.replacements.targetId, b);
    assert.equal(addJob.options.replacements.chain, true);
    assert.equal((await complete(addJob, {
      action: "add",
      productId: a,
      ok: true,
      linkedCount: 3,
      replacements: [
        { id: b, name: "Фильтр OC 90 | MAHLE", article: "OC 90", brand: "MAHLE", automatic: false },
        { id: c, name: "Фильтр W712/75 | MANN", article: "W712/75", brand: "MANN", automatic: false },
      ],
      stock: 9,
      stockDetails: {
        original: 2,
        replacements: [
          { id: b, name: "Фильтр OC 90 | MAHLE", article: "OC 90", quantity: 4 },
          { id: c, name: "Фильтр W712/75 | MANN", article: "W712/75", quantity: 3 },
        ],
      },
    })).status, 200);
    const addResp = await addPromise;
    assert.equal(addResp.status, 200);
    const addedBody = await addResp.json();
    assert.equal(addedBody.linkedCount, 3);
    assert.equal(addedBody.replacements.length, 2);
    assert.equal(addedBody.stock, 9);

    // 3. Delete automatic replacement returns 400 business error
    const removeAutoPromise = fetch(`${origin}/api/nomenclature/products/${a}/replacements/${c}`, {
      method: "DELETE",
      headers: { Cookie: adminCookie },
    });
    const removeAutoJob = await poll(18, 20);
    assert.equal(removeAutoJob.options.replacements.action, "remove");
    assert.equal((await complete(removeAutoJob, {
      action: "remove",
      productId: a,
      ok: false,
      error: "Связь создана автоматически по совпадению артикула и не может быть удалена из карточки.",
    })).status, 200);
    const removeAutoResp = await removeAutoPromise;
    assert.equal(removeAutoResp.status, 400);
    assert.match((await removeAutoResp.json()).message, /автоматически/);

    // 4. Bulk link from list
    const linkPromise = fetch(`${origin}/api/nomenclature/replacements/link`, {
      method: "POST",
      ...json({ productIds: [a, b, c], chain: true }, { Cookie: adminCookie }),
    });
    const linkJob = await poll(18, 20);
    assert.equal(linkJob.options.replacements.action, "link");
    assert.deepEqual(linkJob.options.replacements.productIds, [a, b, c]);
    assert.equal(linkJob.options.replacements.chain, true);
    assert.equal((await complete(linkJob, { action: "link", ok: true, linkedCount: 4 })).status, 200);
    const linkResp = await linkPromise;
    assert.equal(linkResp.status, 200);
    assert.deepEqual(await linkResp.json(), { ok: true, linkedCount: 4 });
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
