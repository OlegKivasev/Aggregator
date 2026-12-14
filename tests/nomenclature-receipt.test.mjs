import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import {
  parseProductEditResult,
  parseReceiptProductInput,
  validateProductEditResponse,
} from "../src/backend/nomenclature/product-edit-contract.ts";
import { stockRequiredVersion } from "../src/backend/nomenclature/stock-requests.ts";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("receipt product contracts validate requests, limits and 1C responses strictly", () => {
  const productId = randomUUID();
  const orgId = randomUUID();
  const whId = randomUUID();
  const priceTypeId = randomUUID();

  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, {
      availability: "all",
      priceType: null,
      productEdit: { action: "receiptContext", productId },
    }),
    28,
  );
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, {
      availability: "all",
      priceType: null,
      productEdit: {
        action: "receiptProduct",
        productId,
        actionId: randomUUID(),
        organizationId: orgId,
        warehouseId: whId,
        quantity: 2,
        price: 500,
        updatePurchasePrice: false,
        comment: "",
      },
    }),
    28,
  );

  const parsed = parseReceiptProductInput(productId, {
    organizationId: orgId,
    warehouseId: whId,
    quantity: 2.5,
    price: 450.256,
    updatePurchasePrice: true,
    comment: "  Найден на складе  ",
  });
  assert.deepEqual(parsed, {
    productId,
    organizationId: orgId,
    warehouseId: whId,
    quantity: 2.5,
    price: 450.26,
    updatePurchasePrice: true,
    comment: "Найден на складе",
  });

  // Invalid inputs
  assert.throws(() => parseReceiptProductInput(productId, { organizationId: orgId, warehouseId: whId, quantity: 0, price: 100 }));
  assert.throws(() => parseReceiptProductInput(productId, { organizationId: orgId, warehouseId: whId, quantity: -1, price: 100 }));
  assert.throws(() => parseReceiptProductInput(productId, { organizationId: orgId, warehouseId: whId, quantity: 1, price: 0 }));
  assert.throws(() => parseReceiptProductInput(productId, { organizationId: orgId, warehouseId: whId, quantity: 1, price: 100, comment: "x".repeat(301) }));
  assert.throws(() => parseReceiptProductInput(productId, { organizationId: orgId, warehouseId: whId, quantity: 1, price: 100, updatePurchasePrice: "yes" }));

  // receiptContext response parsing
  const ctxRes = parseProductEditResult({
    action: "receiptContext",
    productId,
    ok: true,
    product: {
      id: productId,
      name: "Электровентилятор ВАЗ-21214 | Авто-Вираж",
      article: "2124-1300024-43",
      brand: "Авто-Вираж",
      unit: "шт",
      integerOnly: true,
      canReceipt: true,
    },
    purchasePrice: 3600,
    canUpdatePurchasePrice: true,
    defaultOrganizationId: orgId,
    defaultWarehouseId: whId,
    organizations: [{ id: orgId, name: "Основная организация" }],
    warehouses: [{ id: whId, name: "Основной склад", isOrderWarehouse: false, requiresIncomingOrder: false }],
  });
  assert.equal(ctxRes.action, "receiptContext");
  assert.equal(ctxRes.ok, true);
  assert.equal(ctxRes.purchasePrice, 3600);
  validateProductEditResponse({ action: "receiptContext", productId }, ctxRes);
  assert.throws(() => validateProductEditResponse({ action: "receiptContext", productId: randomUUID() }, ctxRes));

  // receiptProduct response parsing
  const postRes = parseProductEditResult({
    action: "receiptProduct",
    productId,
    ok: true,
    receiptDocumentNumber: "НФНФ-000123",
    priceDocumentNumber: "НФНФ-000045",
    quantity: 2,
    price: 3600,
    amount: 7200,
    organizationName: "Основная организация",
    warehouseName: "Основной склад",
    purchasePrice: 3600,
    retailPrice: 4950,
    prices: [
      { typeId: priceTypeId, name: "Закупочная", characteristic: "", unit: "шт", amount: 3600, currency: "RUB", primary: true },
    ],
    replacements: [],
    stock: 3,
    stockDetails: { original: 3, replacements: [] },
  });
  assert.equal(postRes.action, "receiptProduct");
  assert.equal(postRes.receiptDocumentNumber, "НФНФ-000123");
  assert.equal(postRes.priceDocumentNumber, "НФНФ-000045");
  assert.equal(postRes.stock, 3);
  validateProductEditResponse({
    action: "receiptProduct",
    productId,
    actionId: randomUUID(),
    organizationId: orgId,
    warehouseId: whId,
    quantity: 2,
    price: 3600,
    updatePurchasePrice: true,
    comment: "",
  }, postRes);
});

test("receipt HTTP routes enforce worker v28, nomenclature permissions, Server-Timing and 1C round-trip", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nomenclature-receipt-http-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "database.sqlite");

  const auth = new UserAuthService(join(dir, "auth.sqlite"), "Администратор", "secret");
  const server = createAggregatorServer({
    application: {
      streamSearch: async () => {},
      listSupplierSessions: () => [],
      getApplicabilityApiKeyState: () => ({ configured: false }),
      getApplicabilityProxyState: () => ({ routes: [], selectedRouteId: null }),
    },
    publicDir: resolve("src/frontend"),
    auth,
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const loginAs = async (fio, password) => {
    const res = await fetch(`${origin}/api/auth/login`, { method: "POST", ...json({ fio, password }) });
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie").split(";")[0];
  };

  try {
    const adminCookie = await loginAs("Администратор", "secret");
    const createdLimited = await fetch(`${origin}/api/users`, {
      method: "POST",
      ...json({ fio: "Продавец", password: "SellerPassword123!", permissions: ["markup"] }, { Cookie: adminCookie }),
    });
    assert.equal(createdLimited.status, 201);
    const createdNom = await fetch(`${origin}/api/users`, {
      method: "POST",
      ...json({ fio: "Кладовщик", password: "StorePassword123!", permissions: ["nomenclature"] }, { Cookie: adminCookie }),
    });
    assert.equal(createdNom.status, 201);

    const limitedCookie = await loginAs("Продавец", "SellerPassword123!");
    const nomCookie = await loginAs("Кладовщик", "StorePassword123!");

    const keyRes = await fetch(`${origin}/api/nomenclature/connection`, { method: "POST", ...json({}, { Cookie: adminCookie }) });
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const productId = randomUUID();
    const orgId = randomUUID();
    const whId = randomUUID();

    // User without nomenclature permission AND non-admin nomenclature user -> 403 (warehouse receipt is admin-only)
    const forbiddenCtx = await fetch(`${origin}/api/nomenclature/products/${productId}/receipt-context`, {
      headers: { Cookie: limitedCookie },
    });
    assert.equal(forbiddenCtx.status, 403);
    const nonAdminCtx = await fetch(`${origin}/api/nomenclature/products/${productId}/receipt-context`, {
      headers: { Cookie: nomCookie },
    });
    assert.equal(nonAdminCtx.status, 403);

    // Worker on v27 -> 503 stock_unsupported (for admin)
    const pollV27 = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=27`, { headers: workerHeaders });
    assert.equal(pollV27.status, 200);
    const unsupportedCtx = await fetch(`${origin}/api/nomenclature/products/${productId}/receipt-context`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(unsupportedCtx.status, 503);
    const unsupportedBody = await unsupportedCtx.json();
    assert.equal(unsupportedBody.code, "stock_unsupported");
    assert.match(unsupportedBody.message, /оприходование/i);

    // Upgrade worker to v28 -> succeeds!
    const pollV28 = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=28`, { headers: workerHeaders });
    assert.equal(pollV28.status, 200);

    // Start receipt-context request from admin
    const ctxPromise = fetch(`${origin}/api/nomenclature/products/${productId}/receipt-context`, {
      headers: { Cookie: adminCookie },
    });
    const claimCtx = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=2&stock=28`, { headers: workerHeaders });
    const { request: ctxJob } = await claimCtx.json();
    assert.equal(ctxJob.options.productEdit.action, "receiptContext");
    assert.equal(ctxJob.options.productEdit.productId, productId);

    const completeCtx = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results?nextStock=28`, {
      method: "POST",
      ...json({
        requestId: ctxJob.id,
        leaseId: ctxJob.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        productEdit: {
          action: "receiptContext",
          productId,
          ok: true,
          product: {
            id: productId,
            name: "Свеча зажигания | NGK",
            article: "BKR6E",
            brand: "NGK",
            unit: "шт",
            integerOnly: true,
            canReceipt: true,
          },
          purchasePrice: 320,
          canUpdatePurchasePrice: true,
          defaultOrganizationId: orgId,
          defaultWarehouseId: whId,
          organizations: [{ id: orgId, name: "ООО Автосервис" }],
          warehouses: [{ id: whId, name: "Основной склад", isOrderWarehouse: false, requiresIncomingOrder: false }],
        },
      }, workerHeaders),
    });
    assert.equal(completeCtx.status, 200);

    const ctxResponse = await ctxPromise;
    assert.equal(ctxResponse.status, 200);
    assert.match(ctxResponse.headers.get("server-timing") ?? "", /product-edit;dur=.*desc="receiptContext"/);
    const ctxPayload = await ctxResponse.json();
    assert.equal(ctxPayload.purchasePrice, 320);
    assert.equal(ctxPayload.defaultWarehouseId, whId);

    // Non-admin receipt POST -> 403
    const nonAdminPost = await fetch(`${origin}/api/nomenclature/products/${productId}/receipt`, {
      method: "POST",
      ...json({
        organizationId: orgId,
        warehouseId: whId,
        quantity: 4,
        price: 350,
      }, { Cookie: nomCookie }),
    });
    assert.equal(nonAdminPost.status, 403);

    // Start receipt POST from admin
    const postPromise = fetch(`${origin}/api/nomenclature/products/${productId}/receipt`, {
      method: "POST",
      ...json({
        organizationId: orgId,
        warehouseId: whId,
        quantity: 4,
        price: 350,
        updatePurchasePrice: true,
        comment: "Излишек при пересчёте",
      }, { Cookie: adminCookie }),
    });
    const claimPost = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=2&stock=28`, { headers: workerHeaders });
    const { request: postJob } = await claimPost.json();
    assert.equal(postJob.options.productEdit.action, "receiptProduct");
    assert.equal(postJob.options.productEdit.quantity, 4);
    assert.equal(postJob.options.productEdit.price, 350);
    assert.equal(postJob.options.productEdit.updatePurchasePrice, true);
    assert.equal(postJob.options.productEdit.comment, "Излишек при пересчёте");

    const completePost = await fetch(`${origin}/api/integration/1c/nomenclature/stock-results?nextStock=28`, {
      method: "POST",
      ...json({
        requestId: postJob.id,
        leaseId: postJob.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        productEdit: {
          action: "receiptProduct",
          productId,
          ok: true,
          receiptDocumentNumber: "НФНФ-000777",
          priceDocumentNumber: "НФНФ-000888",
          quantity: 4,
          price: 350,
          amount: 1400,
          organizationName: "ООО Автосервис",
          warehouseName: "Основной склад",
          purchasePrice: 350,
          retailPrice: 490,
          prices: [
            { name: "Закупочная", characteristic: "", unit: "шт", amount: 350, currency: "RUB", primary: true },
            { name: "Розничная", characteristic: "", unit: "шт", amount: 490, currency: "RUB", primary: true },
          ],
          replacements: [],
          stock: 4,
          stockDetails: { original: 4, replacements: [] },
        },
      }, workerHeaders),
    });
    assert.equal(completePost.status, 200);

    const postResponse = await postPromise;
    assert.equal(postResponse.status, 200);
    assert.match(postResponse.headers.get("server-timing") ?? "", /product-edit;dur=.*desc="receiptProduct"/);
    const postPayload = await postResponse.json();
    assert.equal(postPayload.ok, true);
    assert.equal(postPayload.receiptDocumentNumber, "НФНФ-000777");
    assert.equal(postPayload.priceDocumentNumber, "НФНФ-000888");
    assert.equal(postPayload.stock, 4);
    assert.equal(postPayload.prices.length, 2);
  } finally {
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
