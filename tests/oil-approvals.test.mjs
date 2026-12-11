import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { parseOilQueryTokens, isOilCategoryName } from "../src/frontend/oil-specs.js";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("parseOilQueryTokens parses space, comma, semicolon, mixed separators and Cyrillic homoglyphs", () => {
  const fromSpaces = parseOilQueryTokens("5W-30 API SN Plus ACEA C3 VW 504.00/507.00 MB 229.51 BMW Longlife-04");
  assert.deepEqual(
    fromSpaces.map((t) => t.key),
    ["5w30", "api:snplus", "acea:c3", "vw504", "vw507", "mb229.51", "bmwll04"],
  );

  const fromCommasAndSemicolons = parseOilQueryTokens("5w30, c3; 504.00, 229.51; gf-6a, jaso ma2, rn0700/rn0710, gm dexos1 gen 3");
  assert.deepEqual(
    fromCommasAndSemicolons.map((t) => t.key),
    ["5w30", "c3", "504", "229.51", "gf6a", "jaso:ma2", "rn0700", "rn0710", "dexos1gen3"],
  );

  // Cyrillic lookalikes С3, А3/В4, МВ 229.5, АРI SР
  const fromCyrillic = parseOilQueryTokens("5W-30 С3 А3/В4 МВ 229.5");
  assert.deepEqual(
    fromCyrillic.map((t) => t.key),
    ["5w30", "c3", "a3/b4", "mb229.5"],
  );

  // MB 229.5 vs MB 229.51 stay distinct; VW 504.00 equals VW 504; VW 505 00 / 505 01 with space
  const mb5 = parseOilQueryTokens("MB 229.5");
  const mb51 = parseOilQueryTokens("MB 229.51");
  assert.notEqual(mb5[0].key, mb51[0].key);
  assert.equal(parseOilQueryTokens("VW 504.00")[0].key, parseOilQueryTokens("VW 504")[0].key);
  const gEnergy = parseOilQueryTokens("VW 505 00; VW 505 01; Opel-Vauxhall OV0401547; Iveco 18-1811 SC1");
  assert.deepEqual(
    gEnergy.map((t) => t.key),
    ["vw505", "vw505.01", "gmov0401547", "iveco181811sc1"],
  );
});

test("isOilCategoryName matches oil categories and rejects oil filters/parts", () => {
  for (const ok of ["Масло", "Масла", "Моторное масло", "Моторные масла", "Трансмиссионное масло АКПП", "Масла ГУР"]) {
    assert.equal(isOilCategoryName(ok), true, `Expected true for "${ok}"`);
  }
  for (const bad of ["Масляные фильтры", "Маслянный фильтр", "Фильтр масляный", "Колпачки маслосъемные", "Промывка масляной системы", "Насос масляный", "Товар", ""]) {
    assert.equal(isOilCategoryName(bad), false, `Expected false for "${bad}"`);
  }
});

test("HTTP oil search and oilSpecs edit enforce v32 worker gate and round-trip oilSpecs cleanly", async () => {
  const directory = await mkdtemp(join(tmpdir(), "oil-approvals-http-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "database.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
  });
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const req = (path, init) => fetch(origin + path, init);
    const token = (await (await req("/api/nomenclature/connection", { method: "POST", ...json({}) })).json()).token;
    const headers = { Authorization: `Bearer ${token}` };

    const poll = async (capability = 32, wait = 0) => {
      const res = await req(`/api/integration/1c/nomenclature/requests?waitSeconds=${wait}&stock=${capability}`, { headers });
      assert.equal(res.status, 200);
      return (await res.json()).request;
    };

    // Validation: oilApprovedOnly is forbidden outside oil mode
    const invalidFilterRes = await req("/api/nomenclature/stock?details=1&inventory=1&availability=available&searchMode=text&oilApprovedOnly=1");
    assert.equal(invalidFilterRes.status, 400);

    // Worker v31 must reject searchMode=oil immediately with 503
    assert.equal(await poll(31, 0), null);
    const oldWorkerRes = await req("/api/nomenclature/stock?details=1&inventory=1&availability=available&searchMode=oil&q=5W-30%20C3");
    assert.equal(oldWorkerRes.status, 503);
    const oldWorkerBody = await oldWorkerRes.json();
    assert.equal(oldWorkerBody.code, "stock_unsupported");
    assert.match(oldWorkerBody.message, /допускам масла/);

    // Worker v31 must also reject PATCH with oilSpecs immediately with 503
    const productId = randomUUID();
    const oldPatchRes = await req(`/api/nomenclature/products/${productId}`, {
      method: "PATCH",
      ...json({
        name: "Масло моторное 5W-30 4л | MOBIL",
        article: "152564",
        brandId: null,
        categoryId: null,
        applyNameToReplacements: false,
        oilSpecs: {
          sae: "5W-30",
          api: "SP, SN Plus",
          acea: "C3",
          ilsac: "",
          jaso: "",
          oemApprovals: "VW 504.00/507.00, MB 229.51",
          oemRecommendations: "GM dexos2",
        },
      }),
    });
    assert.equal(oldPatchRes.status, 503);

    // Connect v32 worker
    assert.equal(await poll(32, 0), null);

    // Oil search with > 100 chars (up to 200 chars) + oilApprovedOnly=1
    const longOilQuery = "5W-30, API SP, ACEA C3, VW 504.00/507.00, MB 229.51, BMW Longlife-04, Porsche C30, GM dexos2, Renault RN0700/RN0710";
    assert.ok(longOilQuery.length > 100 && longOilQuery.length <= 200);
    const searchPromise = req(
      `/api/nomenclature/stock?details=1&inventory=1&availability=available&searchMode=oil&oilApprovedOnly=1&navigation=0&q=${encodeURIComponent(longOilQuery)}`,
    );
    const searchJob = await poll(32, 20);
    assert.equal(searchJob.kind, "stock");
    assert.equal(searchJob.options.searchMode, "oil");
    assert.equal(searchJob.options.oilApprovedOnly, true);
    assert.equal(searchJob.query, longOilQuery.toLocaleLowerCase("ru-RU"));

    const oilSpecs = {
      sae: "5W-30",
      api: "SP, SN Plus",
      acea: "C3",
      ilsac: "",
      jaso: "",
      oemApprovals: "VW 504.00/507.00, MB 229.51, BMW Longlife-04",
      oemRecommendations: "GM dexos2",
    };
    const completeSearch = await req("/api/integration/1c/nomenclature/stock-results?nextStock=32", {
      method: "POST",
      ...json({
        requestId: searchJob.id,
        leaseId: searchJob.leaseId,
        status: "completed",
        hasMore: false,
        lastSortValue: null,
        totalCount: 1,
        priceTypes: [],
        products: [{
          id: productId,
          name: "Масло моторное ESP 5W-30 4л | MOBIL",
          article: "154285",
          quantity: 12,
          incoming: { original: 0, replacement: 0 },
          oilSpecs,
        }],
      }, headers),
    });
    assert.equal(completeSearch.status, 200);
    const searchRes = await searchPromise;
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json();
    assert.equal(searchBody.products.length, 1);
    assert.deepEqual(searchBody.products[0].oilSpecs, oilSpecs);

    // PATCH product with oilSpecs on v32 worker
    const categoryId = randomUUID();
    const patchPromise = req(`/api/nomenclature/products/${productId}`, {
      method: "PATCH",
      ...json({
        name: "Масло моторное ESP 5W-30 4л | MOBIL",
        article: "154285",
        brandId: null,
        categoryId,
        applyNameToReplacements: false,
        oilSpecs,
      }),
    });
    const patchJob = await poll(32, 20);
    assert.equal(patchJob.options.productEdit.action, "update");
    assert.deepEqual(patchJob.options.productEdit.oilSpecs, oilSpecs);

    const completePatch = await req("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({
        requestId: patchJob.id,
        leaseId: patchJob.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        productEdit: {
          action: "update",
          productId,
          ok: true,
          name: "Масло моторное ESP 5W-30 4л | MOBIL",
          article: "154285",
          brand: "MOBIL",
          brandId: null,
          category: "Масло",
          categoryId,
          isOilCategory: true,
          oilSpecs,
          renamedReplacementsCount: 0,
          replacements: [],
          stock: 12,
          stockDetails: { original: 12, replacements: [] },
        },
      }, headers),
    });
    assert.equal(completePatch.status, 200);
    const patchRes = await patchPromise;
    assert.equal(patchRes.status, 200);
    const patchBody = await patchRes.json();
    assert.equal(patchBody.isOilCategory, true);
    assert.deepEqual(patchBody.oilSpecs, oilSpecs);
  } finally {
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
