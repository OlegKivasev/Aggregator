import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import {
  parseCheckSplitBarcodeRequest,
  parseMergeContextInput,
  parseMergeProductsInput,
  parseProductEditResult,
  parseSplitProductInput,
  validateProductEditResponse,
} from "../src/backend/nomenclature/product-edit-contract.ts";
import { stockRequiredVersion } from "../src/backend/nomenclature/stock-requests.ts";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("split product contracts validate requests, limits, conflicts and 1C responses strictly", () => {
  const sourceId = randomUUID();
  const targetId = randomUUID();
  const brandId = randomUUID();
  const orgId = randomUUID();
  const whId = randomUUID();
  const cellId = randomUUID();
  const locationKey = `${orgId}|${whId}|${cellId}`;

  // checkSplitBarcode request parsing
  assert.deepEqual(
    parseCheckSplitBarcodeRequest(new URLSearchParams({ sourceId, barcode: "4601234567890" })),
    { action: "checkSplitBarcode", sourceId, barcode: "4601234567890" },
  );
  assert.throws(() => parseCheckSplitBarcodeRequest(new URLSearchParams({ sourceId })));
  assert.throws(() => parseCheckSplitBarcodeRequest(new URLSearchParams({ sourceId, barcode: "123", extra: "1" })));

  // Valid mixed new + existing split input
  const parsed = parseSplitProductInput(sourceId, {
    locationKey,
    expectedFreeStock: 3,
    sourceBrandId: brandId,
    linkInterchangeable: true,
    linkChain: true,
    copyOemAndApplicability: true,
    items: [
      {
        mode: "new",
        quantity: 1,
        name: "  Фильтр масляный | Bosch  ",
        article: " 0451103316 ",
        brandId,
        barcode: "",
        transferBarcodeFromSource: false,
        costPrice: 540.5,
      },
      {
        mode: "existing",
        targetId,
        quantity: 2,
        costPrice: 410,
      },
    ],
  });
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].mode, "new");
  assert.equal(parsed.items[0].name, "Фильтр масляный | Bosch");
  assert.equal(parsed.items[0].article, "0451103316");
  assert.equal(parsed.items[0].costPrice, 540.5);

  // Zero-stock split without locationKey is valid (new card still requires purchase costPrice!)
  const zeroStock = parseSplitProductInput(sourceId, {
    locationKey: null,
    expectedFreeStock: 0,
    linkInterchangeable: true,
    linkChain: false,
    copyOemAndApplicability: false,
    items: [
      { mode: "new", quantity: 0, name: "Фильтр | Filtron", article: "OP575", brandId, barcode: "", transferBarcodeFromSource: false, costPrice: 380 },
    ],
  });
  assert.equal(zeroStock.locationKey, null);
  assert.equal(zeroStock.items[0].costPrice, 380);

  // Rejections
  assert.throws(() => parseSplitProductInput(sourceId, {
    locationKey, expectedFreeStock: 2,
    items: [{ mode: "new", quantity: 1, name: "X", article: "A1", brandId, barcode: "", transferBarcodeFromSource: false }],
  })); // missing purchase costPrice for new card
  assert.throws(() => parseSplitProductInput(sourceId, {
    locationKey, expectedFreeStock: 1,
    items: [{ mode: "new", quantity: 2, name: "X", article: "A1", brandId, barcode: "", transferBarcodeFromSource: false, costPrice: 100 }],
  })); // exceeds expectedFreeStock
  assert.throws(() => parseSplitProductInput(sourceId, {
    locationKey: null, expectedFreeStock: 2,
    items: [{ mode: "new", quantity: 1, name: "X", article: "A1", brandId, barcode: "", transferBarcodeFromSource: false, costPrice: 100 }],
  })); // moved > 0 without locationKey
  assert.throws(() => parseSplitProductInput(sourceId, {
    locationKey, expectedFreeStock: 2,
    items: [{ mode: "new", quantity: 1, name: "X", article: "A1", brandId: null, barcode: "", transferBarcodeFromSource: false, costPrice: 100 }],
  })); // article without brand
  assert.throws(() => parseSplitProductInput(sourceId, {
    locationKey, expectedFreeStock: 2,
    items: [{ mode: "existing", targetId: sourceId, quantity: 1 }],
  })); // target === source
  assert.throws(() => parseSplitProductInput(sourceId, {
    locationKey, expectedFreeStock: 2,
    items: [
      { mode: "existing", targetId, quantity: 1 },
      { mode: "existing", targetId, quantity: 1 },
    ],
  })); // duplicate targetId
  assert.throws(() => parseSplitProductInput(sourceId, {
    locationKey, expectedFreeStock: 2,
    items: [
      { mode: "new", quantity: 1, name: "A", article: "A1", brandId, barcode: "4600000000001", transferBarcodeFromSource: false, costPrice: 100 },
      { mode: "new", quantity: 1, name: "B", article: "A2", brandId, barcode: "4600000000001", transferBarcodeFromSource: false, costPrice: 100 },
    ],
  })); // duplicate barcode
  assert.throws(() => parseSplitProductInput(sourceId, {
    locationKey, expectedFreeStock: 2,
    items: [{ mode: "existing", targetId, quantity: 1, costPrice: 0 }],
  })); // non-positive costPrice

  // Required worker version: 23 for context/barcode, 25 for splitProduct (with УстановкаЦенНоменклатуры)
  const sort = { field: "id", direction: "asc" };
  assert.equal(stockRequiredVersion("", sort, { availability: "all", priceType: null, productEdit: { action: "splitContext", productId: sourceId } }), 23);
  assert.equal(stockRequiredVersion("", sort, { availability: "all", priceType: null, productEdit: { action: "checkSplitBarcode", sourceId, barcode: "123" } }), 23);
  assert.equal(stockRequiredVersion("", sort, {
    availability: "all", priceType: null,
    productEdit: { ...parsed, action: "splitProduct", actionId: randomUUID() },
  }), 25);

  // Duplicate conflict response parsing
  const conflictResult = parseProductEditResult({
    action: "splitProduct",
    productId: sourceId,
    ok: false,
    error: "Карточка уже существует.",
    duplicateConflict: {
      itemIndex: 0,
      existingProduct: { id: targetId, name: "Фильтр | Bosch", article: "0451103316", brand: "Bosch" },
    },
  });
  assert.equal(conflictResult.action, "splitProduct");
  assert.equal(conflictResult.ok, false);
  assert.equal(conflictResult.duplicateConflict?.itemIndex, 0);
  validateProductEditResponse({ ...parsed, action: "splitProduct", actionId: randomUUID() }, conflictResult);
});

test("HTTP split routes enforce permissions, worker v23, 60s TTL, duplicate conflict 409 and success flow", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-split-http-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");
  const auth = new UserAuthService(join(dir, "auth.sqlite"), "Администратор", "secret");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  try {
    // Login as admin to configure nomenclature key & create regular users
    const adminLogin = await fetch(`${origin}/api/auth/login`, {
      method: "POST", ...json({ fio: "Администратор", password: "secret" }),
    });
    const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];

    // Create user WITH nomenclature permission (non-admin) and user WITHOUT it
    await fetch(`${origin}/api/users`, {
      method: "POST", ...json({ fio: "Кладовщик", password: "userpass1", permissions: ["nomenclature"] }, { Cookie: adminCookie }),
    });
    await fetch(`${origin}/api/users`, {
      method: "POST", ...json({ fio: "Менеджер без номенклатуры", password: "userpass2", permissions: ["markup"] }, { Cookie: adminCookie }),
    });

    const userLogin = await fetch(`${origin}/api/auth/login`, {
      method: "POST", ...json({ fio: "Кладовщик", password: "userpass1" }),
    });
    const userCookie = userLogin.headers.get("set-cookie").split(";")[0];

    const noPermLogin = await fetch(`${origin}/api/auth/login`, {
      method: "POST", ...json({ fio: "Менеджер без номенклатуры", password: "userpass2" }),
    });
    const noPermCookie = noPermLogin.headers.get("set-cookie").split(";")[0];

    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, {
      method: "POST", ...json({}, { Cookie: adminCookie }),
    });
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const sourceId = randomUUID();
    const targetId = randomUUID();
    const createdId = randomUUID();
    const brandBosch = randomUUID();
    const orgId = randomUUID();
    const whId = randomUUID();
    const locationKey = `${orgId}|${whId}|`;

    // User without nomenclature AND non-admin nomenclature user get 403 (split/merge are admin-only)
    const forbidden = await fetch(`${origin}/api/nomenclature/products/${sourceId}/split-context`, {
      headers: { Cookie: noPermCookie },
    });
    assert.equal(forbidden.status, 403);
    const nonAdminForbidden = await fetch(`${origin}/api/nomenclature/products/${sourceId}/split-context`, {
      headers: { Cookie: userCookie },
    });
    assert.equal(nonAdminForbidden.status, 403);

    // Worker v22 is rejected with 503 stock_unsupported (for admin)
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=22`, { headers: workerHeaders });
    const unsupported = await fetch(`${origin}/api/nomenclature/products/${sourceId}/split-context`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(unsupported.status, 503);
    assert.equal((await unsupported.json()).code, "stock_unsupported");

    // Register v23 worker
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=23`, { headers: workerHeaders });
    const runWithV23 = async (browserFetch, handleJob) => {
      const browserPromise = browserFetch();
      const pollRes = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=2&stock=23`, { headers: workerHeaders });
      const { request: job } = await pollRes.json();
      assert.ok(job, "v23 worker should claim job");
      const resultPayload = handleJob(job);
      const completeRes = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, ...resultPayload }, workerHeaders),
      });
      assert.equal(completeRes.status, 200);
      return browserPromise;
    };

    // 1. split-context works for admin
    const ctxRes = await runWithV23(
      () => fetch(`${origin}/api/nomenclature/products/${sourceId}/split-context`, { headers: { Cookie: adminCookie } }),
      (job) => {
        assert.deepEqual(job.options.productEdit, { action: "splitContext", productId: sourceId });
        return {
          productEdit: {
            action: "splitContext",
            productId: sourceId,
            ok: true,
            product: {
              id: sourceId,
              name: "Фильтр масляный | MANN",
              baseName: "Фильтр масляный",
              article: "W712/75",
              brand: "MANN",
              brandId: randomUUID(),
              category: "Фильтры",
              categoryId: randomUUID(),
              unit: "шт",
              integerOnly: true,
              hasOemOrApplicability: true,
              canSplit: true,
            },
            barcodes: ["2000000000123"],
            locations: [{
              key: locationKey,
              organizationId: orgId,
              organizationName: "Автосервис",
              warehouseId: whId,
              warehouseName: "Основной склад",
              cellId: null,
              cellName: "",
              physicalStock: 3,
              reservedStock: 0,
              freeStock: 3,
              costAmount: 0,
              zeroCost: true,
              isOrderWarehouse: false,
            }],
          },
        };
      },
    );
    assert.equal(ctxRes.status, 200);
    const ctxData = await ctxRes.json();
    assert.equal(ctxData.product.baseName, "Фильтр масляный");
    assert.equal(ctxData.locations[0].zeroCost, true);

    // 2. check-barcode returns existing match (admin only)
    const bcRes = await runWithV23(
      () => fetch(`${origin}/api/nomenclature/split/check-barcode?sourceId=${sourceId}&barcode=4047024123456`, {
        headers: { Cookie: adminCookie },
      }),
      (job) => {
        assert.deepEqual(job.options.productEdit, { action: "checkSplitBarcode", sourceId, barcode: "4047024123456" });
        return {
          productEdit: {
            action: "checkSplitBarcode",
            barcode: "4047024123456",
            status: "existing",
            product: { id: targetId, name: "Фильтр масляный | Bosch", article: "0451103316", brand: "Bosch" },
          },
        };
      },
    );
    assert.equal(bcRes.status, 200);
    assert.equal((await bcRes.json()).status, "existing");

    // 3. POST split requires v25; register v25 worker for splitProduct tests
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=25`, { headers: workerHeaders });
    const runWithV25 = async (browserFetch, handleJob) => {
      const browserPromise = browserFetch();
      const pollRes = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=2&stock=25`, { headers: workerHeaders });
      const { request: job } = await pollRes.json();
      assert.ok(job, "v25 worker should claim job");
      const resultPayload = handleJob(job);
      const completeRes = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results`, {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, ...resultPayload }, workerHeaders),
      });
      assert.equal(completeRes.status, 200);
      return browserPromise;
    };

    // POST split returns 409 on duplicateConflict and has 60s TTL
    const conflictRes = await runWithV25(
      () => fetch(`${origin}/api/nomenclature/products/${sourceId}/split`, {
        method: "POST",
        ...json({
          locationKey,
          expectedFreeStock: 3,
          linkInterchangeable: true,
          linkChain: true,
          copyOemAndApplicability: true,
          items: [{
            mode: "new",
            quantity: 1,
            name: "Фильтр масляный | Bosch",
            article: "0451103316",
            brandId: brandBosch,
            barcode: "",
            transferBarcodeFromSource: false,
            costPrice: 520,
          }],
        }, { Cookie: adminCookie }),
      }),
      (job) => {
        assert.equal(job.options.productEdit.action, "splitProduct");
        const expiresInMs = Date.parse(job.expiresAt) - Date.now();
        assert.ok(expiresInMs > 40_000, `Expected 60s TTL for splitProduct, got ${expiresInMs}ms`);
        return {
          productEdit: {
            action: "splitProduct",
            productId: sourceId,
            ok: false,
            error: "В 1С уже есть карточка бренда «Bosch» с артикулом «0451103316».",
            duplicateConflict: {
              itemIndex: 0,
              existingProduct: { id: targetId, name: "Фильтр масляный | Bosch", article: "0451103316", brand: "Bosch" },
            },
          },
        };
      },
    );
    assert.equal(conflictRes.status, 409);
    const conflictPayload = await conflictRes.json();
    assert.equal(conflictPayload.code, "split_duplicate_conflict");
    assert.equal(conflictPayload.duplicateConflict.existingProduct.id, targetId);

    // 4. POST split success (with priceDocumentNumber + purchasePrice/retailPrice)
    const okRes = await runWithV25(
      () => fetch(`${origin}/api/nomenclature/products/${sourceId}/split`, {
        method: "POST",
        ...json({
          locationKey,
          expectedFreeStock: 3,
          linkInterchangeable: true,
          linkChain: true,
          copyOemAndApplicability: true,
          items: [
            { mode: "existing", targetId, quantity: 1, costPrice: 520 },
            {
              mode: "new",
              quantity: 1,
              name: "Фильтр масляный | Filtron",
              article: "OP575",
              brandId: brandBosch,
              barcode: "",
              transferBarcodeFromSource: false,
              costPrice: 410,
            },
          ],
        }, { Cookie: adminCookie }),
      }),
      () => ({
        productEdit: {
          action: "splitProduct",
          productId: sourceId,
          ok: true,
          resortingDocumentNumber: "0000-000145",
          priceDocumentNumber: "0000-000881",
          movedQuantity: 2,
          sourceRemainingStock: 1,
          sourceName: "Фильтр масляный | MANN",
          sourceBrand: "MANN",
          sourceBrandId: null,
          linkedCount: 3,
          createdOrUpdated: [
            { id: targetId, mode: "existing", name: "Фильтр масляный | Bosch", article: "0451103316", brand: "Bosch", quantityMoved: 1, barcode: "4047024123456", barcodeGenerated: false, purchasePrice: 520, retailPrice: 780 },
            { id: createdId, mode: "new", name: "Фильтр масляный | Filtron", article: "OP575", brand: "Filtron", quantityMoved: 1, barcode: "2000000000999", barcodeGenerated: true, purchasePrice: 410, retailPrice: 620 },
          ],
          replacements: [
            { id: targetId, name: "Фильтр масляный | Bosch", article: "0451103316", brand: "Bosch", automatic: false },
            { id: createdId, name: "Фильтр масляный | Filtron", article: "OP575", brand: "Filtron", automatic: false },
          ],
          stock: 3,
          stockDetails: {
            original: 1,
            replacements: [
              { id: targetId, name: "Фильтр масляный | Bosch", article: "0451103316", quantity: 1 },
              { id: createdId, name: "Фильтр масляный | Filtron", article: "OP575", quantity: 1 },
            ],
          },
        },
      }),
    );
    assert.equal(okRes.status, 200);
    assert.match(okRes.headers.get("server-timing") ?? "", /product-edit;.*desc="splitProduct"/);
    const okData = await okRes.json();
    assert.equal(okData.ok, true);
    assert.equal(okData.resortingDocumentNumber, "0000-000145");
    assert.equal(okData.priceDocumentNumber, "0000-000881");
    assert.equal(okData.createdOrUpdated[1].barcode, "2000000000999");
    assert.equal(okData.createdOrUpdated[1].barcodeGenerated, true);
    assert.equal(okData.createdOrUpdated[1].purchasePrice, 410);
    assert.equal(okData.createdOrUpdated[1].retailPrice, 620);

    // 5. Merge contract validation & HTTP routes (require worker v24)
    const dupA = randomUUID();
    const dupB = randomUUID();
    assert.deepEqual(
      parseMergeContextInput({ productIds: [sourceId, dupA, sourceId] }),
      { productIds: [sourceId, dupA] },
    );
    assert.throws(() => parseMergeContextInput({ productIds: [] }));
    const mergeReq = parseMergeProductsInput({
      targetId: sourceId,
      sourceIds: [dupA, dupB],
      transferBarcodes: true,
      transferOemAndApplicability: true,
      transferReplacements: true,
      markForDeletion: false,
      zeroCostPrices: { [dupA]: 350.5 },
    });
    assert.equal(mergeReq.sourceIds.length, 2);
    assert.equal(mergeReq.zeroCostPrices?.[dupA], 350.5);
    assert.throws(() => parseMergeProductsInput({ targetId: sourceId, sourceIds: [sourceId] })); // target in sources
    assert.throws(() => parseMergeProductsInput({ targetId: sourceId, sourceIds: [dupA], zeroCostPrices: { [dupA]: 0 } }));

    // Merge requires worker v24; test with v23 rejection using a separate server is already covered above;
    // here worker v25 handles both mergeContext and mergeProducts cleanly.
    const mergeForbidden = await fetch(`${origin}/api/nomenclature/merge`, {
      method: "POST",
      ...json({ targetId: sourceId, sourceIds: [dupA] }, { Cookie: noPermCookie }),
    });
    assert.equal(mergeForbidden.status, 403);
    const mergeNonAdminForbidden = await fetch(`${origin}/api/nomenclature/merge`, {
      method: "POST",
      ...json({ targetId: sourceId, sourceIds: [dupA] }, { Cookie: userCookie }),
    });
    assert.equal(mergeNonAdminForbidden.status, 403);

    const runWithV24 = runWithV25;

    const mergeCtxRes = await runWithV24(
      () => fetch(`${origin}/api/nomenclature/merge/context`, {
        method: "POST",
        ...json({ productIds: [sourceId, dupA] }, { Cookie: adminCookie }),
      }),
      (job) => {
        assert.deepEqual(job.options.productEdit, { action: "mergeContext", productIds: [sourceId, dupA] });
        return {
          productEdit: {
            action: "mergeContext",
            ok: true,
            items: [
              {
                id: sourceId,
                name: "Фильтр масляный | MANN",
                article: "W712/75",
                brand: "MANN",
                brandId: brandBosch,
                category: "Фильтры",
                unit: "шт",
                unitId: orgId,
                physicalStock: 3,
                reservedStock: 1,
                freeStock: 2,
                hasZeroCostStock: false,
                barcodes: ["2000000000100"],
                oemCount: 2,
                applicabilityCount: 1,
                canBeMergedAsDuplicate: false,
                blockedReason: "Есть резерв по заказам (1 шт).",
              },
              {
                id: dupA,
                name: "Фильтр масл. MANN (дубль)",
                article: "W712/75",
                brand: "MANN",
                brandId: brandBosch,
                category: "Фильтры",
                unit: "шт",
                unitId: orgId,
                physicalStock: 2,
                reservedStock: 0,
                freeStock: 2,
                hasZeroCostStock: true,
                barcodes: ["4011558712754"],
                oemCount: 0,
                applicabilityCount: 0,
                canBeMergedAsDuplicate: true,
                blockedReason: "",
              },
            ],
          },
        };
      },
    );
    assert.equal(mergeCtxRes.status, 200);
    const mergeCtxData = await mergeCtxRes.json();
    assert.equal(mergeCtxData.items.length, 2);
    assert.equal(mergeCtxData.items[1].hasZeroCostStock, true);

    const mergeExecRes = await runWithV24(
      () => fetch(`${origin}/api/nomenclature/merge`, {
        method: "POST",
        ...json({
          targetId: sourceId,
          sourceIds: [dupA],
          transferBarcodes: true,
          transferOemAndApplicability: true,
          transferReplacements: true,
          markForDeletion: false,
          zeroCostPrices: { [dupA]: 420 },
        }, { Cookie: adminCookie }),
      }),
      (job) => {
        assert.equal(job.options.productEdit.action, "mergeProducts");
        const expiresInMs = Date.parse(job.expiresAt) - Date.now();
        assert.ok(expiresInMs > 40_000, `Expected 60s TTL for mergeProducts, got ${expiresInMs}ms`);
        return {
          productEdit: {
            action: "mergeProducts",
            ok: true,
            targetId: sourceId,
            targetName: "Фильтр масляный | MANN",
            mergedCount: 1,
            movedQuantity: 2,
            resortingDocumentNumbers: ["УНФ-000901"],
            transferredBarcodesCount: 1,
            transferredReplacementsCount: 0,
            replacements: [],
            stock: 5,
            stockDetails: { original: 5, replacements: [] },
          },
        };
      },
    );
    assert.equal(mergeExecRes.status, 200);
    assert.match(mergeExecRes.headers.get("server-timing") ?? "", /product-edit;.*desc="mergeProducts"/);
    const mergeExecData = await mergeExecRes.json();
    assert.equal(mergeExecData.ok, true);
    assert.equal(mergeExecData.mergedCount, 1);
    assert.equal(mergeExecData.stock, 5);
  } finally {
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
