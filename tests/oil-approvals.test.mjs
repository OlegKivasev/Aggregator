import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { parseOilQueryTokens, isOilCategoryName } from "../src/frontend/oil-specs.js";
import { parseBulkOilSpecsText, mergeOilSpecsPreview, oilSpecsEqual } from "../src/frontend/nomenclature-oil-import-dialog.js";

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

test("parseOilQueryTokens expands '<' (and '<=', '>=', '>') upward across all oil classifications", () => {
  // API S (petrol): sp<, API SP<, sn<, sn+<, sn plus<, space before <, >=sp, sp<=, Cyrillic СР<
  const spUp = parseOilQueryTokens("5W-30 sp<");
  assert.equal(spUp.length, 2);
  assert.equal(spUp[0].key, "5w30");
  assert.equal(spUp[0].atLeast, false);
  assert.equal(spUp[1].key, "sp");
  assert.equal(spUp[1].atLeast, true);
  assert.equal(spUp[1].label, "API SP и выше");
  assert.deepEqual(spUp[1].searchKeys, ["sp", "sq"]);
  assert.deepEqual(spUp[1].scaleCodes, ["sp", "sq"]);
  assert.deepEqual(spUp[1].expandedLabels, ["SP", "SQ"]);

  const apiSpUp = parseOilQueryTokens("API SP<");
  assert.deepEqual(apiSpUp[0].searchKeys, ["api:sp", "api:sq"]);
  assert.equal(apiSpUp[0].label, "API SP и выше");

  const snUp = parseOilQueryTokens("sn<");
  assert.deepEqual(snUp[0].searchKeys, ["sn", "snplus", "sp", "sq"]);

  const snPlusUp = parseOilQueryTokens("sn+<");
  assert.deepEqual(snPlusUp[0].searchKeys, ["snplus", "sp", "sq"]);
  assert.deepEqual(parseOilQueryTokens("API SN Plus<")[0].searchKeys, ["api:snplus", "api:sp", "api:sq"]);
  assert.deepEqual(parseOilQueryTokens("sp <")[0].searchKeys, ["sp", "sq"]);
  assert.deepEqual(parseOilQueryTokens("sp<=")[0].searchKeys, ["sp", "sq"]);
  assert.deepEqual(parseOilQueryTokens(">=sp")[0].searchKeys, ["sp", "sq"]);
  assert.deepEqual(parseOilQueryTokens(">= sp")[0].searchKeys, ["sp", "sq"]);
  assert.deepEqual(parseOilQueryTokens("API >= SP")[0].searchKeys, ["api:sp", "api:sq"]);

  // API C (diesel 4T): ch-4< excludes FA-4 (not backward compatible)
  const ch4Up = parseOilQueryTokens("ch-4<");
  assert.deepEqual(ch4Up[0].searchKeys, ["ch4", "ci4", "ci4+", "cj4", "ck4"]);
  assert.equal(ch4Up[0].label, "API CH-4 и выше");
  assert.deepEqual(parseOilQueryTokens("ci-4+<")[0].searchKeys, ["ci4+", "cj4", "ck4"]);
  assert.deepEqual(parseOilQueryTokens("ck-4<")[0].searchKeys, ["ck4"]);
  assert.deepEqual(parseOilQueryTokens("fa-4<")[0].searchKeys, ["fa4"]);

  // API GL (gear): bare keys for index compatibility
  const gl4Up = parseOilQueryTokens("API GL-4<");
  assert.deepEqual(gl4Up[0].searchKeys, ["gl4", "gl4+", "gl5"]);
  assert.equal(gl4Up[0].label, "API GL-4 и выше");
  assert.deepEqual(gl4Up[0].scaleCodes, []);
  assert.deepEqual(parseOilQueryTokens("gl-4<")[0].searchKeys, ["gl4", "gl4+", "gl5"]);

  // Compound API slash: SP</CF and SP/CF<
  const slash1 = parseOilQueryTokens("API SP</CF");
  assert.deepEqual(slash1.map((t) => t.searchKeys), [["api:sp", "api:sq"], ["api:cf"]]);
  const slash2 = parseOilQueryTokens("SP/CF<");
  assert.deepEqual(slash2.map((t) => t.searchKeys), [["sp"], ["cf", "cf4", "cg4", "ch4", "ci4", "ci4+", "cj4", "ck4"]]);

  // ILSAC: GF-5< excludes 0W-16 B-branch; GF-6B< -> GF-7B; generic GF-6< covers both
  const gf5Up = parseOilQueryTokens("gf-5<");
  assert.deepEqual(gf5Up[0].searchKeys, ["gf5", "gf6", "gf6a", "gf7", "gf7a"]);
  assert.deepEqual(gf5Up[0].expandedLabels, ["GF-5", "GF-6A", "GF-7A"]);
  assert.deepEqual(parseOilQueryTokens("ILSAC GF 6A<")[0].searchKeys, ["ilsac:gf6a", "ilsac:gf6", "ilsac:gf7a", "ilsac:gf7"]);
  assert.deepEqual(parseOilQueryTokens("gf-6b<")[0].searchKeys, ["gf6b", "gf7b"]);
  assert.deepEqual(parseOilQueryTokens("gf-6<")[0].searchKeys, ["gf6", "gf6a", "gf6b", "gf7", "gf7a", "gf7b"]);

  // ACEA: backward-compatible progressions only (C3 has no upward successor!)
  assert.deepEqual(parseOilQueryTokens("a1/b1<")[0].searchKeys, ["a1/b1", "a5/b5", "a7/b7"]);
  assert.deepEqual(parseOilQueryTokens("ACEA A5/B5<")[0].searchKeys, ["acea:a5/b5", "acea:a7/b7"]);
  assert.deepEqual(parseOilQueryTokens("a3/b3<")[0].searchKeys, ["a3/b3", "a3/b4"]);
  assert.deepEqual(parseOilQueryTokens("ACEA A5<")[0].searchKeys, ["a5", "a7"]);
  assert.deepEqual(parseOilQueryTokens("c5<")[0].searchKeys, ["c5", "c6"]);
  assert.deepEqual(parseOilQueryTokens("e6<")[0].searchKeys, ["e6", "e8"]);
  assert.deepEqual(parseOilQueryTokens("e9<")[0].searchKeys, ["e9", "e11"]);
  const c3NoRange = parseOilQueryTokens("c3<");
  assert.equal(c3NoRange[0].atLeast, false);
  assert.deepEqual(c3NoRange[0].searchKeys, ["c3"]);

  // JASO: 2T (FA..FD), 4T wet clutch (MA/MA1..MA2), DH (DH1..DH2); MB isolated
  assert.deepEqual(parseOilQueryTokens("JASO FA<")[0].searchKeys, ["jaso:fa", "jaso:fb", "jaso:fc", "jaso:fd"]);
  assert.deepEqual(parseOilQueryTokens("fb<")[0].searchKeys, ["fb", "fc", "fd"]);
  assert.deepEqual(parseOilQueryTokens("ma1<")[0].searchKeys, ["ma1", "ma2"]);
  assert.deepEqual(parseOilQueryTokens("ma<")[0].searchKeys, ["ma", "ma1", "ma2"]);
  assert.deepEqual(parseOilQueryTokens("dh-1<")[0].searchKeys, ["dh1", "dh2"]);
  assert.equal(parseOilQueryTokens("mb<")[0].atLeast, false);

  // OEM chains: MB 229.x, GM dexos1, DEXRON
  assert.deepEqual(parseOilQueryTokens("MB 229.51<")[0].searchKeys, ["mb229.51", "mb229.52"]);
  assert.deepEqual(parseOilQueryTokens("229.31<")[0].searchKeys, ["229.31", "229.51", "229.52"]);
  assert.deepEqual(parseOilQueryTokens("MB 229.3<")[0].searchKeys, ["mb229.3", "mb229.5"]);
  assert.deepEqual(parseOilQueryTokens("GM dexos1 Gen 2<")[0].searchKeys, ["dexos1gen2", "dexos1gen3"]);
  assert.deepEqual(parseOilQueryTokens("DEXRON III<")[0].searchKeys, ["dexroniii", "dexron3", "dexroniiig", "dexroniiih", "dexronvi", "dexron6"]);

  // Lone operator produces no garbage tokens
  assert.deepEqual(parseOilQueryTokens("<"), []);
  assert.deepEqual(parseOilQueryTokens(">="), []);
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

    // Worker v32 must reject bulk oil specs preview/apply with 503
    const oldBulkRes = await req("/api/nomenclature/oil-specs/bulk-preview", {
      method: "POST",
      ...json({ articles: ["2255948"] }),
    });
    assert.equal(oldBulkRes.status, 503);
    assert.match((await oldBulkRes.json()).message, /массовый импорт допусков масла/);

    // Connect v33 worker and verify bulk-preview + bulk-apply round-trip
    assert.equal(await poll(33, 0), null);
    const previewPromise = req("/api/nomenclature/oil-specs/bulk-preview", {
      method: "POST",
      ...json({ articles: ["2255948", "2255947"] }),
    });
    const previewJob = await poll(33, 20);
    assert.equal(previewJob.options.productEdit.action, "bulkOilSpecsPreview");
    assert.deepEqual(previewJob.options.productEdit.articles, ["2255948", "2255947"]);
    const completePreview = await req("/api/integration/1c/nomenclature/stock-results?nextStock=33", {
      method: "POST",
      ...json({
        requestId: previewJob.id,
        leaseId: previewJob.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        productEdit: {
          action: "bulkOilSpecsPreview",
          ok: true,
          matches: [{
            id: productId,
            name: "Масло моторное GENESIS ARMORTECH 5W-40 (4л) | LUKOIL",
            article: "2255948",
            searchKey: "2255948",
            brand: "LUKOIL",
            category: "Масло",
            isOilCategory: true,
            oilSpecs: { sae: "", api: "", acea: "", ilsac: "", jaso: "", oemApprovals: "", oemRecommendations: "" },
          }],
        },
      }, headers),
    });
    assert.equal(completePreview.status, 200);
    const previewRes = await previewPromise;
    assert.equal(previewRes.status, 200);
    assert.match(previewRes.headers.get("server-timing") ?? "", /bulkOilSpecsPreview/);
    const previewBody = await previewRes.json();
    assert.equal(previewBody.matches.length, 1);
    assert.equal(previewBody.matches[0].article, "2255948");

    const applyPromise = req("/api/nomenclature/oil-specs/bulk-apply", {
      method: "POST",
      ...json({
        items: [{ productId, oilSpecs, onlyEmpty: true }],
      }),
    });
    const applyJob = await poll(33, 20);
    assert.equal(applyJob.options.productEdit.action, "bulkOilSpecsApply");
    assert.equal(applyJob.options.productEdit.items.length, 1);
    assert.equal(applyJob.options.productEdit.items[0].onlyEmpty, true);
    const completeApply = await req("/api/integration/1c/nomenclature/stock-results?nextStock=33", {
      method: "POST",
      ...json({
        requestId: applyJob.id,
        leaseId: applyJob.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        productEdit: {
          action: "bulkOilSpecsApply",
          ok: true,
          updatedCount: 1,
          unchangedCount: 0,
          failedCount: 0,
          errors: [],
        },
      }, headers),
    });
    assert.equal(completeApply.status, 200);
    const applyRes = await applyPromise;
    assert.equal(applyRes.status, 200);
    assert.match(applyRes.headers.get("server-timing") ?? "", /bulkOilSpecsApply/);
    const applyBody = await applyRes.json();
    assert.equal(applyBody.updatedCount, 1);
    assert.equal(applyBody.failedCount, 0);

    // Worker v34 must reject range oil query ("sp<") immediately with 503, while allowing exact oil query
    assert.equal(await poll(34, 0), null);
    const oldRangeRes = await req(`/api/nomenclature/stock?details=1&inventory=1&availability=available&searchMode=oil&q=${encodeURIComponent("5W-30 sp<")}`);
    assert.equal(oldRangeRes.status, 503);
    assert.match((await oldRangeRes.json()).message, /«и выше»/);

    // Connect v35 worker and verify range oil query passes through cleanly
    assert.equal(await poll(35, 0), null);
    const rangePromise = req(`/api/nomenclature/stock?details=1&inventory=1&availability=available&searchMode=oil&navigation=0&q=${encodeURIComponent("5W-30 sp<")}`);
    const rangeJob = await poll(35, 20);
    assert.equal(rangeJob.options.searchMode, "oil");
    assert.equal(rangeJob.query, "5w-30 sp<");
    const completeRange = await req("/api/integration/1c/nomenclature/stock-results?nextStock=35", {
      method: "POST",
      ...json({
        requestId: rangeJob.id,
        leaseId: rangeJob.leaseId,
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
          oilSpecs: { ...oilSpecs, api: "SQ" },
        }],
      }, headers),
    });
    assert.equal(completeRange.status, 200);
    const rangeRes = await rangePromise;
    assert.equal(rangeRes.status, 200);
    assert.equal((await rangeRes.json()).products[0].oilSpecs.api, "SQ");
  } finally {
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});

test("parseBulkOilSpecsText parses fenced JSON, articles arrays, TSV rows and merges onlyEmpty", () => {
  const fenced = "```json\n" + JSON.stringify([
    {
      articles: ["2255948", "2255947"],
      label: "ARMORTECH 5W-40",
      sae: "5W-40",
      api: "SP, CF",
      acea: "A3/B4",
      meets: "MB 229.5, VW 502.00",
    },
  ]) + "\n```";
  const fromJson = parseBulkOilSpecsText(fenced);
  assert.equal(fromJson.error, "");
  assert.equal(fromJson.items.length, 2);
  assert.equal(fromJson.items[0].article, "2255948");
  assert.equal(fromJson.items[1].article, "2255947");
  assert.equal(fromJson.items[0].oilSpecs.oemRecommendations, "MB 229.5, VW 502.00");

  const tsv = "Артикул\tSAE\tAPI\tACEA\tILSAC\tJASO\tApproved\tMeets\n3149902, 3149900\t5W-30\tSP\t\tGF-6A\t\t\tFord WSS-M2C929-A";
  const fromTsv = parseBulkOilSpecsText(tsv);
  assert.equal(fromTsv.error, "");
  assert.equal(fromTsv.items.length, 2);
  assert.equal(fromTsv.items[1].oilSpecs.ilsac, "GF-6A");

  const cur = { sae: "5W-40", api: "", acea: "", ilsac: "", jaso: "", oemApprovals: "", oemRecommendations: "" };
  const inc = { sae: "5W-30", api: "SP", acea: "C3", ilsac: "", jaso: "", oemApprovals: "", oemRecommendations: "" };
  const merged = mergeOilSpecsPreview(cur, inc, true);
  assert.equal(merged.sae, "5W-40");
  assert.equal(merged.api, "SP");
  assert.equal(oilSpecsEqual(cur, merged), false);
});
