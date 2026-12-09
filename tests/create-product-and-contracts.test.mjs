import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import {
  parseCreateProductInput,
  parseProductEditResult,
} from "../src/backend/nomenclature/product-edit-contract.ts";

test("createProduct contract validates input and 1C response (success & duplicateConflict)", () => {
  const brandId = randomUUID();
  const catId = randomUUID();
  const parsed = parseCreateProductInput({
    name: "Ремень поликлиновой 6PK1200 | Miles",
    article: "6PK1200",
    brandId,
    categoryId: catId,
    barcode: "",
    generateBarcode: true,
    integerOnly: true,
    purchasePrice: 450.5,
  });
  assert.equal(parsed.name, "Ремень поликлиновой 6PK1200 | Miles");
  assert.equal(parsed.article, "6PK1200");
  assert.equal(parsed.brandId, brandId);
  assert.equal(parsed.categoryId, catId);
  assert.equal(parsed.generateBarcode, true);
  assert.equal(parsed.integerOnly, true);
  assert.equal(parsed.purchasePrice, 450.5);

  assert.throws(() => parseCreateProductInput({ name: "   " }));
  assert.throws(() => parseCreateProductInput({ name: "Фильтр", purchasePrice: 0 }));
  assert.throws(() => parseCreateProductInput({ name: "Фильтр", brandId: "not-a-uuid" }));

  const prodId = randomUUID();
  const okResult = parseProductEditResult({
    action: "createProduct",
    ok: true,
    product: {
      id: prodId,
      name: "Ремень поликлиновой 6PK1200 | Miles",
      article: "6PK1200",
      brand: "Miles",
      barcode: "2000000000014",
      barcodeGenerated: true,
    },
    priceDocumentNumber: "УЦ-0001",
  });
  assert.equal(okResult.action, "createProduct");
  assert.equal(okResult.ok, true);
  assert.equal(okResult.product?.id, prodId);
  assert.equal(okResult.product?.barcodeGenerated, true);
  assert.equal(okResult.priceDocumentNumber, "УЦ-0001");

  const conflictResult = parseProductEditResult({
    action: "createProduct",
    ok: false,
    error: "Товар с таким артикулом и брендом уже существует.",
    duplicateConflict: {
      existingProduct: { id: prodId, name: "Ремень 6PK1200 | Miles", article: "6PK1200" },
    },
  });
  assert.equal(conflictResult.ok, false);
  assert.equal(conflictResult.duplicateConflict?.existingProduct.id, prodId);
});

test("HTTP createProduct enforces v30 worker, handles 409 duplicate, and allows purchasing-only user", async () => {
  const directory = mkdtempSync(join(tmpdir(), "aggregator-create-prod-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const createdUser = auth.createUser({
    fio: "Закупщик Тестовый",
    password: "buyer-pass-123",
    role: "user",
    permissions: ["purchasing"],
  });
  assert.ok(createdUser.id);

  const server = createAggregatorServer({
    application: { listSupplierSessions: () => [], streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
    auth,
  });

  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const json = (body, extraHeaders = {}) => ({
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });

  try {
    const login = async (fio, password) => {
      const res = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", ...json({ fio, password }) });
      assert.equal(res.status, 200);
      return res.headers.get("set-cookie").split(";")[0];
    };
    const adminCookie = await login("Администратор", "admin-pass-123");
    const buyerCookie = await login("Закупщик Тестовый", "buyer-pass-123");

    const keyRes = await fetch(`${baseUrl}/api/nomenclature/connection`, {
      method: "POST",
      ...json({}, { Cookie: adminCookie }),
    });
    assert.equal(keyRes.status, 200);
    const { token } = await keyRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const pollJob = async (version = 30) => {
      for (let attempt = 0; attempt < 25; attempt += 1) {
        const res = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=${version}`, {
          headers: workerHeaders,
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        if (body.stockRequest) return body.stockRequest;
        if (body.request) return body.request;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error("Timed out waiting for 1C worker job");
    };
    const replyJob = async (job, body) => {
      const res = await fetch(`${baseUrl}/api/integration/1c/nomenclature/stock-results`, {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, ...body }, workerHeaders),
      });
      assert.equal(res.status, 200);
    };

    // 1. Register v29 worker -> createProduct must be rejected with 503 immediately
    await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=29`, { headers: workerHeaders });
    const v29Res = await fetch(`${baseUrl}/api/nomenclature/products`, {
      method: "POST",
      ...json({ name: "Фильтр тестовый", article: "T-1" }, { Cookie: adminCookie }),
    });
    assert.equal(v29Res.status, 503);

    // 2. Register v30 worker -> POST /api/nomenclature/products succeeds with 201
    await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=30`, { headers: workerHeaders });
    const prodId = randomUUID();
    const createPromise = fetch(`${baseUrl}/api/nomenclature/products`, {
      method: "POST",
      ...json({ name: "Фильтр масляный W712 | MANN", article: "W712", generateBarcode: true, purchasePrice: 380 }, { Cookie: adminCookie }),
    });
    const createJob = await pollJob(30);
    assert.equal(createJob.options.productEdit.action, "createProduct");
    assert.equal(createJob.options.productEdit.purchasePrice, 380);
    await replyJob(createJob, {
      productEdit: {
        action: "createProduct",
        ok: true,
        product: { id: prodId, name: "Фильтр масляный W712 | MANN", article: "W712", brand: "MANN", barcode: "2000000000120", barcodeGenerated: true },
      },
    });
    const createRes = await createPromise;
    assert.equal(createRes.status, 201);
    const createBody = await createRes.json();
    assert.equal(createBody.ok, true);
    assert.equal(createBody.product.id, prodId);

    // 3. Purchasing-only user CANNOT hit /api/nomenclature/products (403)
    const forbiddenRes = await fetch(`${baseUrl}/api/nomenclature/products`, {
      method: "POST",
      ...json({ name: "Запрещённый", article: "X1" }, { Cookie: buyerCookie }),
    });
    assert.equal(forbiddenRes.status, 403);

    // 4. Purchasing-only user CAN create via /api/purchasing/supplier-orders/products/create + handle 409 duplicate
    const dupPromise = fetch(`${baseUrl}/api/purchasing/supplier-orders/products/create`, {
      method: "POST",
      ...json({ name: "Фильтр масляный W712 | MANN", article: "W712" }, { Cookie: buyerCookie }),
    });
    const dupJob = await pollJob(30);
    assert.equal(dupJob.options.productEdit.action, "createProduct");
    await replyJob(dupJob, {
      productEdit: {
        action: "createProduct",
        ok: false,
        error: "Товар уже существует",
        duplicateConflict: {
          existingProduct: { id: prodId, name: "Фильтр масляный W712 | MANN", article: "W712" },
        },
      },
    });
    const dupRes = await dupPromise;
    assert.equal(dupRes.status, 409);
    const dupBody = await dupRes.json();
    assert.equal(dupBody.duplicateConflict.existingProduct.id, prodId);

    // 5. Purchasing-only user can fetch brands & categories for the create dialog
    const brandsPromise = fetch(`${baseUrl}/api/purchasing/supplier-orders/brands?q=MANN`, {
      headers: { Cookie: buyerCookie },
    });
    const brandsJob = await pollJob(30);
    assert.equal(brandsJob.options.productEdit.action, "brands");
    await replyJob(brandsJob, {
      productEdit: { action: "brands", items: [{ id: randomUUID(), name: "MANN" }] },
    });
    const brandsRes = await brandsPromise;
    assert.equal(brandsRes.status, 200);
    assert.equal((await brandsRes.json()).items[0].name, "MANN");
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});
