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
  parseReplacementsResult,
} from "../src/backend/nomenclature/replacements-contract.ts";
import {
  parseBrandSearchRequest,
  parseBulkEditProductsInput,
  parseCreateBrandInput,
  parseProductEditResult,
  parseUpdateBrandInput,
  parseUpdateProductInput,
  validateProductEditResponse,
} from "../src/backend/nomenclature/product-edit-contract.ts";
import { parseProductCardResult, productCardForRepair } from "../src/backend/nomenclature/product-card-contract.ts";
import { stockRequiredVersion } from "../src/backend/nomenclature/stock-requests.ts";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("product edit & barcode replacement contracts validate inputs and 1C responses strictly", () => {
  const a = randomUUID();
  const b = randomUUID();
  const brandId = randomUUID();
  const categoryId = randomUUID();

  // Barcode replacement input
  assert.deepEqual(parseAddReplacementInput(a, { barcode: "4601234567890", chain: true }), {
    productId: a,
    barcode: "4601234567890",
    chain: true,
  });
  assert.throws(() => parseAddReplacementInput(a, { targetId: b, barcode: "4601234567890" }));
  assert.throws(() => parseAddReplacementInput(a, {}));

  // Ambiguous candidates result
  const ambiguous = parseReplacementsResult({
    action: "add",
    productId: a,
    ok: false,
    error: "По штрихкоду найдено несколько товаров. Выберите нужный.",
    candidates: [
      { id: b, name: "Фильтр B", article: "B-1", brand: "MANN" },
    ],
  });
  assert.equal(ambiguous.action, "add");
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.candidates?.length, 1);

  // Brand search
  assert.deepEqual(parseBrandSearchRequest(new URLSearchParams({ q: "  mann  " })), { action: "brands", query: "mann" });
  assert.deepEqual(parseBrandSearchRequest(new URLSearchParams()), { action: "brands", query: "" });
  assert.throws(() => parseBrandSearchRequest(new URLSearchParams({ extra: "1" })));

  // Single product update input
  assert.deepEqual(
    parseUpdateProductInput(a, {
      name: "  Фильтр масляный  ",
      article: "  OC-90  ",
      brandId,
      categoryId,
      applyNameToReplacements: true,
    }),
    {
      productId: a,
      name: "Фильтр масляный",
      article: "OC-90",
      brandId,
      categoryId,
      applyNameToReplacements: true,
    },
  );
  assert.throws(() => parseUpdateProductInput(a, { name: "   " }));
  assert.throws(() => parseUpdateProductInput(a, { name: "A".repeat(101) }));
  assert.throws(() => parseUpdateProductInput(a, { name: "Товар", article: "X".repeat(51) }));

  // Bulk edit input
  assert.deepEqual(
    parseBulkEditProductsInput({ productIds: [a, b, a], brandId }),
    { productIds: [a, b], brandId },
  );
  assert.throws(() => parseBulkEditProductsInput({ productIds: [a] }));
  assert.throws(() => parseBulkEditProductsInput({ productIds: [], brandId }));

  // Response validation
  const updateResult = parseProductEditResult({
    action: "update",
    productId: a,
    ok: true,
    name: "Фильтр масляный | MAHLE",
    article: "OC-90",
    brand: "MAHLE",
    brandId,
    category: "Фильтры",
    categoryId,
    renamedReplacementsCount: 2,
    replacements: [{ id: b, name: "Фильтр масляный | MANN", article: "W712", brand: "MANN", automatic: false }],
    stock: 3,
    stockDetails: { original: 1, replacements: [{ id: b, name: "Фильтр масляный | MANN", article: "W712", quantity: 2 }] },
  });
  assert.equal(updateResult.action, "update");
  assert.throws(() => validateProductEditResponse({
    action: "update", productId: b, name: "X", article: "", brandId: null, categoryId: null,
    applyNameToReplacements: false, actionId: randomUUID(),
  }, updateResult));

  // Create & update brand validation
  assert.deepEqual(parseCreateBrandInput({ name: "  kyb  ", synonyms: "Kayaba, KYB Corp", normalizeName: false }), {
    name: "kyb",
    synonyms: "Kayaba, KYB Corp",
    normalizeName: false,
  });
  assert.deepEqual(parseCreateBrandInput({ name: "Bosch" }), { name: "Bosch", synonyms: "", normalizeName: true });
  assert.throws(() => parseCreateBrandInput({ name: "---" }));
  assert.throws(() => parseCreateBrandInput({ name: "A".repeat(101) }));
  assert.throws(() => parseCreateBrandInput({ name: "OK", synonyms: "S".repeat(501) }));

  assert.deepEqual(parseUpdateBrandInput(brandId, { name: "  MANN-FILTER  ", synonyms: "MANN, Mann Filter", normalizeName: false }), {
    brandId,
    name: "MANN-FILTER",
    synonyms: "MANN, Mann Filter",
    normalizeName: false,
  });
  assert.throws(() => parseUpdateBrandInput("not-a-uuid", { name: "MANN" }));
  assert.throws(() => parseUpdateBrandInput(brandId, { name: "   " }));

  const updateBrandResult = parseProductEditResult({
    action: "updateBrand",
    brandId,
    ok: true,
    brand: { id: brandId, name: "MANN-FILTER", synonyms: "MANN", normalizeName: false },
    previousName: "MANN",
    updatedProductsCount: 12,
  });
  assert.equal(updateBrandResult.action, "updateBrand");
  assert.equal(updateBrandResult.updatedProductsCount, 12);
  assert.throws(() => validateProductEditResponse({
    action: "updateBrand", brandId: randomUUID(), name: "MANN-FILTER", synonyms: "", normalizeName: false, actionId: randomUUID(),
  }, updateBrandResult));

  // Worker capability versions
  const defaultSort = { field: "id", direction: "asc" };
  assert.equal(stockRequiredVersion("", defaultSort, {
    availability: "all", priceType: null,
    replacements: { action: "add", productId: a, targetId: b, chain: true, actionId: randomUUID() },
  }), 18);
  assert.equal(stockRequiredVersion("", defaultSort, {
    availability: "all", priceType: null,
    replacements: { action: "add", productId: a, barcode: "46012345", chain: true, actionId: randomUUID() },
  }), 19);
  assert.equal(stockRequiredVersion("", defaultSort, {
    availability: "all", priceType: null,
    productEdit: { action: "categories" },
  }), 19);
  assert.equal(stockRequiredVersion("", defaultSort, {
    availability: "all", priceType: null,
    productEdit: { action: "createBrand", name: "KYB", synonyms: "", normalizeName: false, actionId: randomUUID() },
  }), 20);
  assert.equal(stockRequiredVersion("", defaultSort, {
    availability: "all", priceType: null,
    productEdit: { action: "getBrand", brandId },
  }), 22);
  assert.equal(stockRequiredVersion("", defaultSort, {
    availability: "all", priceType: null,
    productEdit: { action: "updateBrand", brandId, name: "KYB", synonyms: "", normalizeName: false, actionId: randomUUID() },
  }), 22);

  // Repair card hides canEditProduct and brandId
  const cardResult = parseProductCardResult({
    id: a,
    view: "preview",
    data: {
      name: "Фильтр A", article: "A-1", brand: "MAHLE", brandId, category: "Фильтры", categoryId, unit: "шт",
      stock: 2, stockDetails: { original: 2, replacements: [] },
      image: null, incoming: null, monthlySales: null, average: null, recommendation: null,
      period: { from: "2026-11-01", to: "2026-12-01" }, prices: [], oem: [], applicability: [],
      replacements: [],
      canEditReplacements: true,
      canEditProduct: true,
    },
  });
  const repairCard = productCardForRepair(cardResult, { hideArticle: false, hideBrand: true });
  assert.equal(repairCard.data.canEditProduct, false);
  assert.equal(repairCard.data.brandId, null);
});

test("product edit & barcode replacement HTTP routes enforce v19 worker and complete end-to-end", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-edit-scan-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "secret");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
    auth,
  });
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const login = await fetch(`${origin}/api/auth/login`, {
      method: "POST", ...json({ fio: "Администратор", password: "secret" }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];

    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST", ...json({}, { Cookie: cookie }),
    });
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const p1 = randomUUID();
    const p2 = randomUUID();
    const p3 = randomUUID();
    const brandId = randomUUID();
    const categoryId = randomUUID();

    // v18 worker is rejected for v19 operations
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=18`, { headers: workerHeaders });
    const unsupportedEdit = await fetch(`${origin}/api/nomenclature/categories`, { headers: { Cookie: cookie } });
    assert.equal(unsupportedEdit.status, 503);
    assert.equal((await unsupportedEdit.json()).code, "stock_unsupported");

    const unsupportedScan = await fetch(`${origin}/api/nomenclature/products/${p1}/replacements`, {
      method: "POST", ...json({ barcode: "4601234567890", chain: true }, { Cookie: cookie }),
    });
    assert.equal(unsupportedScan.status, 503);
    assert.equal((await unsupportedScan.json()).code, "stock_unsupported");

    // Register v19 worker
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=19`, { headers: workerHeaders });

    const runWithWorker = async (browserFetch, handleJob) => {
      const browserPromise = browserFetch();
      const pollRes = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=2&stock=19`, { headers: workerHeaders });
      const { request: job } = await pollRes.json();
      assert.ok(job, "worker should claim job");
      const resultPayload = handleJob(job);
      const completeRes = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, ...resultPayload }, workerHeaders),
      });
      assert.equal(completeRes.status, 200);
      return browserPromise;
    };

    // 1. Scan-add replacement (single match -> 200)
    const scanOkRes = await runWithWorker(
      () => fetch(`${origin}/api/nomenclature/products/${p1}/replacements`, {
        method: "POST", ...json({ barcode: "4601234567890", chain: true }, { Cookie: cookie }),
      }),
      (job) => {
        assert.equal(job.options.replacements.action, "add");
        assert.equal(job.options.replacements.barcode, "4601234567890");
        return {
          replacements: {
            action: "add",
            productId: p1,
            ok: true,
            addedProduct: { id: p2, name: "Фильтр B | MANN", article: "W712", brand: "MANN" },
            linkedCount: 2,
            replacements: [{ id: p2, name: "Фильтр B | MANN", article: "W712", brand: "MANN", automatic: false }],
            stock: 4,
            stockDetails: { original: 1, replacements: [{ id: p2, name: "Фильтр B | MANN", article: "W712", quantity: 3 }] },
          },
        };
      },
    );
    assert.equal(scanOkRes.status, 200);
    const scanOkBody = await scanOkRes.json();
    assert.equal(scanOkBody.addedProduct.id, p2);
    assert.equal(scanOkBody.stock, 4);

    // 2. Scan-add replacement (multiple matches -> 409 with candidates)
    const scanMultiRes = await runWithWorker(
      () => fetch(`${origin}/api/nomenclature/products/${p1}/replacements`, {
        method: "POST", ...json({ barcode: "4600000000001", chain: true }, { Cookie: cookie }),
      }),
      () => ({
        replacements: {
          action: "add",
          productId: p1,
          ok: false,
          error: "По штрихкоду найдено несколько товаров. Выберите нужный.",
          candidates: [
            { id: p2, name: "Фильтр B", article: "B-1", brand: "MANN" },
            { id: p3, name: "Фильтр C", article: "C-1", brand: "BOSCH" },
          ],
        },
      }),
    );
    assert.equal(scanMultiRes.status, 409);
    const scanMultiBody = await scanMultiRes.json();
    assert.equal(scanMultiBody.code, "replacements_ambiguous");
    assert.equal(scanMultiBody.candidates.length, 2);

    // 3. Brand search
    const brandsRes = await runWithWorker(
      () => fetch(`${origin}/api/nomenclature/brands?q=mann`, { headers: { Cookie: cookie } }),
      (job) => {
        assert.deepEqual(job.options.productEdit, { action: "brands", query: "mann" });
        return { productEdit: { action: "brands", items: [{ id: brandId, name: "MANN-FILTER" }] } };
      },
    );
    assert.equal(brandsRes.status, 200);
    assert.deepEqual(await brandsRes.json(), { items: [{ id: brandId, name: "MANN-FILTER" }] });

    // 4. Categories list
    const categoriesRes = await runWithWorker(
      () => fetch(`${origin}/api/nomenclature/categories`, { headers: { Cookie: cookie } }),
      (job) => {
        assert.deepEqual(job.options.productEdit, { action: "categories" });
        return { productEdit: { action: "categories", items: [{ id: categoryId, name: "Фильтры" }] } };
      },
    );
    assert.equal(categoriesRes.status, 200);
    assert.deepEqual(await categoriesRes.json(), { items: [{ id: categoryId, name: "Фильтры" }] });

    // 5. Single product PATCH
    const patchRes = await runWithWorker(
      () => fetch(`${origin}/api/nomenclature/products/${p1}`, {
        method: "PATCH",
        ...json({ name: "Фильтр масляный", article: "OC90", brandId, categoryId, applyNameToReplacements: true }, { Cookie: cookie }),
      }),
      (job) => {
        assert.equal(job.options.productEdit.action, "update");
        assert.equal(job.options.productEdit.applyNameToReplacements, true);
        return {
          productEdit: {
            action: "update",
            productId: p1,
            ok: true,
            name: "Фильтр масляный | MANN-FILTER",
            article: "OC90",
            brand: "MANN-FILTER",
            brandId,
            category: "Фильтры",
            categoryId,
            renamedReplacementsCount: 1,
            replacements: [{ id: p2, name: "Фильтр масляный | BOSCH", article: "W712", brand: "BOSCH", automatic: false }],
            stock: 4,
            stockDetails: { original: 1, replacements: [{ id: p2, name: "Фильтр масляный | BOSCH", article: "W712", quantity: 3 }] },
          },
        };
      },
    );
    assert.equal(patchRes.status, 200);
    const patchBody = await patchRes.json();
    assert.equal(patchBody.name, "Фильтр масляный | MANN-FILTER");
    assert.equal(patchBody.renamedReplacementsCount, 1);

    // 6. Bulk edit POST
    const bulkRes = await runWithWorker(
      () => fetch(`${origin}/api/nomenclature/products/bulk-edit`, {
        method: "POST",
        ...json({ productIds: [p1, p2], brandId, categoryId }, { Cookie: cookie }),
      }),
      (job) => {
        assert.equal(job.options.productEdit.action, "bulkUpdate");
        assert.deepEqual(job.options.productEdit.productIds, [p1, p2]);
        return { productEdit: { action: "bulkUpdate", ok: true, updatedCount: 2 } };
      },
    );
    assert.equal(bulkRes.status, 200);
    assert.deepEqual(await bulkRes.json(), { ok: true, updatedCount: 2 });

    // 7. Create brand requires worker v20
    const unsupportedCreateBrand = await fetch(`${origin}/api/nomenclature/brands`, {
      method: "POST", ...json({ name: "KYB", synonyms: "Kayaba", normalizeName: false }, { Cookie: cookie }),
    });
    assert.equal(unsupportedCreateBrand.status, 503);
    assert.equal((await unsupportedCreateBrand.json()).code, "stock_unsupported");

    // Register v20 worker and test brand creation (201 created + 400 duplicate)
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=20`, { headers: workerHeaders });
    const runWithV20 = async (browserFetch, handleJob) => {
      const browserPromise = browserFetch();
      const pollRes = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=2&stock=20`, { headers: workerHeaders });
      const { request: job } = await pollRes.json();
      assert.ok(job, "v20 worker should claim job");
      const resultPayload = handleJob(job);
      const completeRes = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, ...resultPayload }, workerHeaders),
      });
      assert.equal(completeRes.status, 200);
      return browserPromise;
    };
    const newBrandId = randomUUID();
    const createBrandRes = await runWithV20(
      () => fetch(`${origin}/api/nomenclature/brands`, {
        method: "POST", ...json({ name: "KYB", synonyms: "Kayaba", normalizeName: false }, { Cookie: cookie }),
      }),
      (job) => {
        assert.equal(job.options.productEdit.action, "createBrand");
        assert.equal(job.options.productEdit.name, "KYB");
        assert.equal(job.options.productEdit.synonyms, "Kayaba");
        assert.equal(job.options.productEdit.normalizeName, false);
        return { productEdit: { action: "createBrand", ok: true, brand: { id: newBrandId, name: "KYB" } } };
      },
    );
    assert.equal(createBrandRes.status, 201);
    assert.deepEqual(await createBrandRes.json(), { ok: true, brand: { id: newBrandId, name: "KYB" } });

    const dupBrandRes = await runWithV20(
      () => fetch(`${origin}/api/nomenclature/brands`, {
        method: "POST", ...json({ name: "Kayaba" }, { Cookie: cookie }),
      }),
      () => ({
        productEdit: { action: "createBrand", ok: false, error: "Наименование «Kayaba» уже указано в синонимах бренда «KYB»." },
      }),
    );
    assert.equal(dupBrandRes.status, 400);
    assert.match((await dupBrandRes.json()).message, /уже указано в синонимах/);

    // 8. Brand GET & PATCH require worker v22
    const unsupportedGetBrand = await fetch(`${origin}/api/nomenclature/brands/${newBrandId}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(unsupportedGetBrand.status, 503);
    assert.equal((await unsupportedGetBrand.json()).code, "stock_unsupported");

    const unsupportedPatchBrand = await fetch(`${origin}/api/nomenclature/brands/${newBrandId}`, {
      method: "PATCH", ...json({ name: "KYB", synonyms: "Kayaba, KYB Corp", normalizeName: false }, { Cookie: cookie }),
    });
    assert.equal(unsupportedPatchBrand.status, 503);
    assert.equal((await unsupportedPatchBrand.json()).code, "stock_unsupported");

    // Register v22 worker and verify GET/PATCH brand end-to-end
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=22`, { headers: workerHeaders });
    const runWithV22 = async (browserFetch, handleJob) => {
      const browserPromise = browserFetch();
      const pollRes = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=2&stock=22`, { headers: workerHeaders });
      const { request: job } = await pollRes.json();
      assert.ok(job, "v22 worker should claim job");
      const resultPayload = handleJob(job);
      const completeRes = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, ...resultPayload }, workerHeaders),
      });
      assert.equal(completeRes.status, 200);
      return browserPromise;
    };

    const getBrandRes = await runWithV22(
      () => fetch(`${origin}/api/nomenclature/brands/${newBrandId}`, { headers: { Cookie: cookie } }),
      (job) => {
        assert.deepEqual(job.options.productEdit, { action: "getBrand", brandId: newBrandId });
        return {
          productEdit: {
            action: "getBrand",
            brandId: newBrandId,
            ok: true,
            brand: { id: newBrandId, name: "KYB", synonyms: "Kayaba", normalizeName: false },
          },
        };
      },
    );
    assert.equal(getBrandRes.status, 200);
    assert.deepEqual(await getBrandRes.json(), {
      ok: true,
      brand: { id: newBrandId, name: "KYB", synonyms: "Kayaba", normalizeName: false },
    });

    const patchBrandRes = await runWithV22(
      () => fetch(`${origin}/api/nomenclature/brands/${newBrandId}`, {
        method: "PATCH",
        ...json({ name: "KYB Japan", synonyms: "Kayaba, KYB Corp", normalizeName: false }, { Cookie: cookie }),
      }),
      (job) => {
        assert.equal(job.options.productEdit.action, "updateBrand");
        assert.equal(job.options.productEdit.brandId, newBrandId);
        assert.equal(job.options.productEdit.name, "KYB Japan");
        assert.equal(job.options.productEdit.synonyms, "Kayaba, KYB Corp");
        assert.equal(job.options.productEdit.normalizeName, false);
        // Verify extended 90s TTL for updateBrand
        const expiresInMs = Date.parse(job.expiresAt) - Date.now();
        assert.ok(expiresInMs > 60_000, `Expected extended TTL for updateBrand, got ${expiresInMs}ms`);
        return {
          productEdit: {
            action: "updateBrand",
            brandId: newBrandId,
            ok: true,
            brand: { id: newBrandId, name: "KYB Japan", synonyms: "Kayaba, KYB Corp", normalizeName: false },
            previousName: "KYB",
            updatedProductsCount: 7,
          },
        };
      },
    );
    assert.equal(patchBrandRes.status, 200);
    assert.deepEqual(await patchBrandRes.json(), {
      ok: true,
      brand: { id: newBrandId, name: "KYB Japan", synonyms: "Kayaba, KYB Corp", normalizeName: false },
      previousName: "KYB",
      updatedProductsCount: 7,
    });

    const dupSynRes = await runWithV22(
      () => fetch(`${origin}/api/nomenclature/brands/${newBrandId}`, {
        method: "PATCH",
        ...json({ name: "KYB Japan", synonyms: "MANN-FILTER", normalizeName: false }, { Cookie: cookie }),
      }),
      () => ({
        productEdit: {
          action: "updateBrand",
          brandId: newBrandId,
          ok: false,
          error: "Синоним «MANN-FILTER» совпадает с наименованием существующего бренда «MANN-FILTER».",
        },
      }),
    );
    assert.equal(dupSynRes.status, 400);
    assert.match((await dupSynRes.json()).message, /совпадает с наименованием существующего бренда/);
  } finally {
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
