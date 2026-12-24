import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  parseBulkOemApplyInput,
  parseBulkOemPreviewInput,
  parseProductEditResult,
} from "../src/backend/nomenclature/product-edit-contract.ts";
import { stockRequiredVersion } from "../src/backend/nomenclature/stock-requests.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import {
  OEM_IMPORT_AI_PROMPT,
  buildCarBrandIndex,
  buildOemImportPlan,
  canonicalBrandKey,
  matchCarBrandLocal,
  normalizeBrandCreateName,
  normalizeOemValue,
  parseOemTxt,
} from "../src/frontend/nomenclature-oem-import-dialog.js";

test("OEM_IMPORT_AI_PROMPT specifies OEM-only filtering, brand group expansion, and exact TXT format", () => {
  assert.match(OEM_IMPORT_AI_PROMPT, /ТОЛЬКО оригинальные \(OE \/ OEM\)/i);
  assert.match(OEM_IMPORT_AI_PROMPT, /Bosch/i);
  assert.match(OEM_IMPORT_AI_PROMPT, /Zekkert/i);
  assert.match(OEM_IMPORT_AI_PROMPT, /Goodwill/i);
  assert.match(OEM_IMPORT_AI_PROMPT, /VAG.*Volkswagen.*Audi.*Skoda.*SEAT/i);
  assert.match(OEM_IMPORT_AI_PROMPT, /HYUNDAI\/KIA.*Hyundai.*Kia/i);
  assert.match(OEM_IMPORT_AI_PROMPT, /GENERAL MOTORS.*Chevrolet.*Buick.*Cadillac.*GMC/i);
  assert.match(OEM_IMPORT_AI_PROMPT, /Артикул:/);
  assert.match(OEM_IMPORT_AI_PROMPT, /Марка не найдена/);
});

test("normalizeOemValue, canonicalBrandKey, and normalizeBrandCreateName mirror 1C rules", () => {
  // Homoglyph Cyrillic -> Latin + strip separators
  assert.equal(normalizeOemValue("АВ6N-19G244-AA"), "ab6n19g244aa");
  assert.equal(normalizeOemValue("27 27 730 16R"), "272773016r");
  assert.equal(normalizeOemValue("12345@invalid"), "");

  assert.equal(canonicalBrandKey("Lada"), "LADA");
  assert.equal(canonicalBrandKey("ВАЗ"), "LADA");
  assert.equal(canonicalBrandKey("VAZ"), "LADA");
  assert.equal(canonicalBrandKey("УАЗ"), "UAZ");
  assert.equal(canonicalBrandKey("UAZ"), "UAZ");
  assert.equal(canonicalBrandKey("ГАЗ"), "GAZ");
  assert.equal(canonicalBrandKey("Mercedes-Benz"), "MERCEDES BENZ");
  assert.equal(canonicalBrandKey("RENAULT TRUCKS (OKELIA)"), "RENAULT TRUCKS OKELIA");

  assert.equal(normalizeBrandCreateName("  RENAULT   TRUCKS  "), "Renault Trucks");
  assert.equal(normalizeBrandCreateName("mercedes-benz"), "Mercedes-Benz");
});

test("parseOemTxt parses real TXT format, BOM, markdown fences, 1C export prefix, and reports errors", () => {
  const sample = `\uFEFFАртикул: 71-10231-SX
AV6N19G244AAHF | Ford
1 315 687 | Ford
1315687 | Ford
31404958 | Volvo

Артикул: 2170-8122020-82
OEM-артикул: 2170-8122020-82 | Lada

Артикул: FS003C
08790-2E200 | Марка не найдена
`;
  const parsed = parseOemTxt(sample);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.records.length, 3);
  assert.equal(parsed.records[0].article, "71-10231-SX");
  assert.equal(parsed.records[0].entries.length, 4);
  assert.equal(parsed.records[1].entries[0].oem, "2170-8122020-82");
  assert.equal(parsed.records[1].entries[0].brand, "Lada");
  assert.equal(parsed.records[2].entries[0].brand, "Марка не найдена");

  const fenced = parseOemTxt("```txt\nАртикул: K 1321\n272773016R | Lada\n```");
  assert.equal(fenced.errors.length, 0);
  assert.equal(fenced.records.length, 1);

  const badBeforeHeader = parseOemTxt("12345 | Ford\nАртикул: K 1321\n272773016R | Lada");
  assert.ok(badBeforeHeader.errors.length > 0);

  const badLine = parseOemTxt("Артикул: K 1321\n272773016R Ford");
  assert.equal(badLine.errors.length, 0);
  assert.equal(badLine.records[0].errors.length, 1);
});

test("buildOemImportPlan matches across punctuation and VAZ article variants and enforces safety skips", () => {
  const txt = parseOemTxt([
    "Артикул: 71-10231-SX",
    "AV6N19G244AAHF | Ford",
    "31404958 | Volvo",
    "",
    "Артикул: 2170-8122020-82",
    "2170-8122020-82 | Lada",
    "",
    "Артикул: 9.7. 31",
    "1H0091700 | Volkswagen",
    "",
    "Артикул: DUP-1",
    "111 | Ford",
    "",
    "Артикул: DUP 1",
    "222 | Ford",
  ].join("\n"));

  const selected = [
    { id: "p1", article: "7110231SX", name: "Фильтр салона | Stellox" },
    // VAZ full form matches short form in TXT!
    { id: "p2", article: "21700812202082", name: "Фильтр салона Приора" },
    // Space difference in article
    { id: "p3", article: "9.7.31", name: "Фильтр TSN" },
    // Missing from TXT
    { id: "p4", article: "NOT-IN-TXT", name: "Нет в файле" },
    // Empty article
    { id: "p5", article: "", name: "Без артикула" },
    // Duplicate TXT block
    { id: "p6", article: "DUP-1", name: "Двойной блок" },
    // Duplicate selected products
    { id: "p7", article: "SAME-1", name: "Дубль 1" },
    { id: "p8", article: "SAME 1", name: "Дубль 2" },
  ];

  const plan = buildOemImportPlan(selected, txt);
  assert.equal(plan.errors.length, 0);
  assert.equal(plan.plan.length, 3);
  assert.deepEqual(plan.plan.map((p) => p.product.id), ["p1", "p2", "p3"]);
  assert.equal(plan.totalOemLines, 4);
  assert.equal(plan.skippedProducts.length, 5);
  assert.match(plan.skippedProducts.find((s) => s.id === "p4").reason, /отсутствует/i);
  assert.match(plan.skippedProducts.find((s) => s.id === "p5").reason, /не заполнен/i);
  assert.match(plan.skippedProducts.find((s) => s.id === "p6").reason, /несколько блоков/i);
  assert.match(plan.skippedProducts.find((s) => s.id === "p7").reason, /несколько выделенных/i);
});

test("matchCarBrandLocal prioritizes exact name over synonym and detects ambiguity", () => {
  const index = buildCarBrandIndex([
    { id: "b-lada", name: "Lada", synonyms: "ВАЗ, АвтоВАЗ" },
    { id: "b-renault", name: "Renault", synonyms: "Рено, Trucks" },
    { id: "b-volvo", name: "Volvo", synonyms: "Trucks" },
    { id: "b-gaz", name: "ГАЗ", synonyms: "GAZ" },
  ]);

  assert.equal(matchCarBrandLocal(index, "ВАЗ").brand.id, "b-lada");
  assert.equal(matchCarBrandLocal(index, "GAZ").brand.id, "b-gaz");
  assert.equal(matchCarBrandLocal(index, "Рено").brand.id, "b-renault");
  assert.equal(matchCarBrandLocal(index, "Trucks").status, "ambiguous");
  assert.equal(matchCarBrandLocal(index, "GMC").status, "not_found");
});

test("backend contract validates bulkOemPreview and bulkOemApply and requires worker stock version 47", () => {
  const p1 = randomUUID();
  const b1 = randomUUID();
  const previewIn = parseBulkOemPreviewInput({
    productIds: [p1, p1],
    brands: ["Ford", "ford", "GMC"],
  });
  assert.deepEqual(previewIn, { productIds: [p1], brands: ["Ford", "GMC"] });
  assert.throws(() => parseBulkOemPreviewInput({ productIds: [] }));
  assert.throws(() => parseBulkOemPreviewInput({ productIds: ["bad-uuid"] }));

  const applyIn = parseBulkOemApplyInput({
    brands: [
      { rawName: "Ford", mode: "existing", brandId: b1 },
      { rawName: "GMC", mode: "create", createName: "GMC", normalizeName: false },
      { rawName: "Марка не найдена", mode: "skip" },
    ],
    items: [
      {
        productId: p1,
        expectedArticle: "71-10231-SX",
        entries: [{ oem: "AV6N19G244AAHF", brandRawName: "Ford" }],
      },
    ],
  });
  assert.equal(applyIn.brands.length, 3);
  assert.equal(applyIn.items.length, 1);
  assert.throws(() => parseBulkOemApplyInput({ brands: [{ rawName: "Ford", mode: "existing" }], items: applyIn.items }));
  assert.throws(() => parseBulkOemApplyInput({ brands: [], items: [] }));

  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, {
      availability: "all",
      priceType: null,
      productEdit: { action: "bulkOemPreview", productIds: [p1] },
    }),
    47,
  );
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, {
      availability: "all",
      priceType: null,
      productEdit: { action: "bulkOemApply", actionId: randomUUID(), brands: [], items: [] },
    }),
    47,
  );

  const parsedApplyRes = parseProductEditResult({
    action: "bulkOemApply",
    ok: true,
    updatedProductsCount: 1,
    unchangedProductsCount: 0,
    failedCount: 0,
    addedOemCount: 2,
    alreadyExistsCount: 1,
    skippedByBrandCount: 1,
    createdBrandsCount: 1,
    createdBrands: ["GMC"],
    details: [{ productId: p1, article: "71-10231-SX", name: "Фильтр", added: 2, alreadyExists: 1, skipped: 1, error: "" }],
  });
  assert.equal(parsedApplyRes.action, "bulkOemApply");
  assert.equal(parsedApplyRes.ok, true);
  assert.equal(parsedApplyRes.addedOemCount, 2);
});

test("HTTP /api/nomenclature/oem/bulk-preview and bulk-apply work end-to-end with mock 1C worker", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bulk-oem-http-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const p1 = randomUUID();
  const bFord = randomUUID();
  let stopWorker = false;
  let lastApplyRequest = null;

  try {
    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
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
        const edit = job.options?.productEdit;
        if (edit?.action === "bulkOemPreview") {
          body.productEdit = {
            action: "bulkOemPreview",
            ok: true,
            products: [{
              id: p1,
              name: "Фильтр салона | Stellox",
              article: "71-10231-SX",
              isGroup: false,
              deletionMark: false,
              invalid: false,
              existingOemCount: 1,
            }],
            carBrands: [{ id: bFord, name: "Ford", synonyms: "Форд" }],
            brandResolutions: [
              { rawName: "Ford", key: "FORD", status: "found", brandId: bFord, brandName: "Ford", candidates: [] },
              { rawName: "GMC", key: "GMC", status: "not_found", brandId: "", brandName: "", candidates: [] },
            ],
          };
        } else if (edit?.action === "bulkOemApply") {
          lastApplyRequest = edit;
          body.productEdit = {
            action: "bulkOemApply",
            ok: true,
            updatedProductsCount: 1,
            unchangedProductsCount: 0,
            failedCount: 0,
            addedOemCount: 2,
            alreadyExistsCount: 0,
            skippedByBrandCount: 0,
            createdBrandsCount: 1,
            createdBrands: ["GMC"],
            details: [{
              productId: p1,
              article: "71-10231-SX",
              name: "Фильтр салона | Stellox",
              added: 2,
              alreadyExists: 0,
              skipped: 0,
              error: "",
            }],
          };
        }
        await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
          method: "POST",
          headers: { ...workerHeaders, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }
    })();

    const previewRes = await fetch(`${origin}/api/nomenclature/oem/bulk-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productIds: [p1], brands: ["Ford", "GMC"] }),
    });
    assert.equal(previewRes.status, 200);
    const previewJson = await previewRes.json();
    assert.equal(previewJson.ok, true);
    assert.equal(previewJson.carBrands.length, 1);
    assert.equal(previewJson.brandResolutions[1].status, "not_found");

    const applyRes = await fetch(`${origin}/api/nomenclature/oem/bulk-apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        brands: [
          { rawName: "Ford", mode: "existing", brandId: bFord },
          { rawName: "GMC", mode: "create", createName: "GMC", normalizeName: false },
        ],
        items: [{
          productId: p1,
          expectedArticle: "71-10231-SX",
          entries: [
            { oem: "AV6N19G244AAHF", brandRawName: "Ford" },
            { oem: "13271190", brandRawName: "GMC" },
          ],
        }],
      }),
    });
    assert.equal(applyRes.status, 200);
    const applyJson = await applyRes.json();
    assert.equal(applyJson.ok, true);
    assert.equal(applyJson.createdBrandsCount, 1);
    assert.deepEqual(applyJson.createdBrands, ["GMC"]);
    assert.equal(lastApplyRequest.items.length, 1);

    stopWorker = true;
    await workerLoop;
  } finally {
    stopWorker = true;
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
