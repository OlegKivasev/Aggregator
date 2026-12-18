import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { parseProductCardResult } from "../src/backend/nomenclature/product-card-contract.ts";
import { parseProductEditResult, parseUpdateProductInput } from "../src/backend/nomenclature/product-edit-contract.ts";

const PRODUCT_ID = "11111111-2222-4333-8444-555555555555";
const DOC_ID = "e1111111-1111-4111-8111-111111111111";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("product card documents and extended card fields contracts validate strictly", () => {
  const docsResult = parseProductCardResult({
    id: PRODUCT_ID,
    view: "documents",
    data: {
      truncated: false,
      items: [{
        id: DOC_ID,
        metaName: "ЗаказПокупателя",
        docKind: "workOrder",
        openable: true,
        group: "orders",
        number: "НФНФ-001535",
        date: "2026-12-10T11:20:00",
        documentType: "Заказ-наряд",
        posted: true,
        deletionMark: false,
        amount: 189935,
        quantity: 2,
        operation: "Заказ-наряд",
        counterparty: "Hyundai Accent | К181ОТ63",
        organization: "ИП КИВАСЁВ",
        comment: "Замена наконечников",
      }],
    },
  });
  assert.equal(docsResult.view, "documents");
  assert.equal(docsResult.data?.items.length, 1);
  assert.equal(docsResult.data?.items[0].quantity, 2);

  const editInput = parseUpdateProductInput(PRODUCT_ID, {
    name: "Наконечник рулевой | CTR",
    article: "CE0323",
    brandId: null,
    categoryId: null,
    applyNameToReplacements: false,
    printName: "Наконечник рулевой (печать)",
    description: "Строка 1\nСтрока 2",
    noFractionalQuantity: true,
    invalid: false,
  });
  assert.equal(editInput.printName, "Наконечник рулевой (печать)");
  assert.equal(editInput.description, "Строка 1\nСтрока 2");
  assert.equal(editInput.noFractionalQuantity, true);
  assert.equal(editInput.invalid, false);

  const editRes = parseProductEditResult({
    action: "update",
    productId: PRODUCT_ID,
    ok: true,
    name: editInput.name,
    article: editInput.article,
    brand: "",
    brandId: null,
    category: "",
    categoryId: null,
    printName: editInput.printName,
    description: editInput.description,
    noFractionalQuantity: true,
    invalid: false,
    renamedReplacementsCount: 0,
    replacements: [],
    stock: 0,
    stockDetails: { original: 0, replacements: [] },
  });
  assert.equal(editRes.action, "update");
  assert.equal(editRes.printName, "Наконечник рулевой (печать)");
  assert.equal(editRes.noFractionalQuantity, true);
});

test("GET /api/nomenclature/products/:id/documents enforces v45 worker and returns documents end-to-end", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-prod-docs-http-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "db.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {} },
    publicDir: resolve("src/frontend"),
  });
  try {
    await new Promise((res, rej) => { server.once("error", rej); server.listen(0, "127.0.0.1", res); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const req = (path, opts) => fetch(origin + path, opts);
    const { token } = await (await req("/api/nomenclature/connection", { method: "POST", ...json({}) })).json();
    const auth = { Authorization: `Bearer ${token}` };

    // v44 worker -> 503 stock_unsupported for /documents
    assert.equal((await req("/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=44", { headers: auth })).status, 200);
    const unsupported = await req(`/api/nomenclature/products/${PRODUCT_ID}/documents`);
    assert.equal(unsupported.status, 503);

    // v45 worker -> handles /documents cleanly
    assert.equal((await req("/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=45", { headers: auth })).status, 200);
    const browserReq = req(`/api/nomenclature/products/${PRODUCT_ID}/documents`);
    const jobRes = await (await req("/api/integration/1c/nomenclature/requests?waitSeconds=5&stock=45", { headers: auth })).json();
    assert.equal(jobRes.request?.options?.productCard?.view, "documents");
    assert.equal(jobRes.request?.options?.productCard?.id, PRODUCT_ID);

    const postRes = await req("/api/integration/1c/nomenclature/stock-results", {
      method: "POST",
      ...json({
        requestId: jobRes.request.id,
        leaseId: jobRes.request.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        lastSortValue: null,
        productCard: {
          id: PRODUCT_ID,
          view: "documents",
          data: {
            truncated: false,
            items: [{
              id: DOC_ID,
              metaName: "ПриходнаяНакладная",
              docKind: "receipt",
              openable: true,
              group: "invoices",
              number: "НФНФ-001326",
              date: "2026-11-30T09:15:00",
              documentType: "Приходная накладная",
              posted: true,
              deletionMark: false,
              amount: 3326,
              quantity: 4,
              operation: "Поступление от поставщика",
              counterparty: "«Росско (Гринлайт)» ООО",
              organization: "ИП КИВАСЁВ",
              comment: "",
            }],
          },
        },
      }, auth),
    });
    assert.equal(postRes.status, 200);

    const finalRes = await browserReq;
    assert.equal(finalRes.status, 200);
    const body = await finalRes.json();
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].docKind, "receipt");
    assert.equal(body.items[0].quantity, 4);
  } finally {
    server.closeAllConnections();
    await new Promise((res) => server.close(res));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
