import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { stockRequiredVersion } from "../src/backend/nomenclature/stock-requests.ts";
import {
  parseBatteriesResult,
  parseBatterySerialSlotsInput,
  parseCreateBatterySerialInput,
  parseUpdateBatterySerialInput,
  parseSetBatteryStatusInput,
  validateBatteriesResponse,
} from "../src/backend/batteries/batteries-contract.ts";
import { parseAdminApplyBody } from "../src/backend/repairs/order-edit-contract.ts";
import { rmkInput } from "../src/backend/sales/rmk-contract.ts";
import { documentInput } from "../src/backend/repairs/documents.ts";
import { parseReceiptProductInput, parseWriteOffProductInput } from "../src/backend/nomenclature/product-edit-contract.ts";

const integration = "/api/integration/1c/nomenclature";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("battery serial contracts enforce mandatory manufactureDate, slot uniqueness, and worker version 44", () => {
  const productId = randomUUID();
  const serialId = randomUUID();

  // Create input: mandatory manufactureDate
  const created = parseCreateBatterySerialInput({
    productId,
    serials: [" SN-2026-001 ", "SN-2026-002"],
    manufactureDate: "2026-08-15",
    comment: "Поставка с завода",
  });
  assert.deepEqual(created.serials, ["SN-2026-001", "SN-2026-002"]);
  assert.equal(created.manufactureDate, "2026-08-15");

  assert.throws(() => parseCreateBatterySerialInput({ productId, serials: ["SN-1"], manufactureDate: "" }));
  assert.throws(() => parseCreateBatterySerialInput({ productId, serials: ["SN-1"], manufactureDate: "2026-02-30" }));
  assert.throws(() => parseUpdateBatterySerialInput({ serial: "SN-1", manufactureDate: "" }));
  assert.throws(() => parseSetBatteryStatusInput({ status: "sold", comment: "" }));

  // Slots input: valid + rejects duplicate slot
  const slots = parseBatterySerialSlotsInput([
    { productId, slot: 1, serialId, serial: "SN-2026-001", withoutSerial: false },
    { productId, slot: 2, withoutSerial: true },
  ]);
  assert.equal(slots.length, 2);
  assert.throws(() => parseBatterySerialSlotsInput([
    { productId, slot: 1, serialId, withoutSerial: false },
    { productId, slot: 1, withoutSerial: true },
  ]));

  // Orders apply body accepts batterySerials even without other changes
  const adminBody = parseAdminApplyBody({
    post: false,
    batterySerials: [{ productId, slot: 1, serialId, withoutSerial: false }],
  });
  assert.equal(adminBody.batterySerials?.length, 1);

  // RMK submitCheck accepts batterySerials
  const rmkBody = rmkInput({
    operation: "submitCheck",
    mode: "sale",
    items: [{ productId, qty: 1, price: 8500, sum: 8500 }],
    batterySerials: [{ productId, slot: 1, serialId, withoutSerial: false }],
  });
  assert.equal(rmkBody.operation, "submitCheck");
  assert.equal(rmkBody.batterySerials?.length, 1);

  // Receipt save accepts batterySerials with manufactureDate
  const orgId = randomUUID();
  const receiptBody = documentInput({
    operation: "save",
    date: "2026-12-16T10:00:00",
    partyId: orgId,
    contractId: orgId,
    organizationId: orgId,
    warehouseId: orgId,
    supplierOrderId: "",
    incomingNumber: "ПН-1",
    incomingDate: "2026-12-16",
    comment: "",
    upd: false,
    documentId: "",
    version: "",
    post: true,
    rows: [{ service: false, line: 0, productId, quantity: 1, price: 6500, discount: 0 }],
    batterySerials: [{ productId, slot: 1, serial: "SN-NEW-1", manufactureDate: "2026-08-15", withoutSerial: false }],
  }, true);
  assert.equal(receiptBody.batterySerials?.length, 1);

  // Product card receipt & writeoff inputs accept batterySerials
  const prodReceipt = parseReceiptProductInput(productId, {
    organizationId: orgId,
    warehouseId: orgId,
    quantity: 1,
    price: 6500,
    updatePurchasePrice: false,
    comment: "",
    batterySerials: [{ productId, slot: 1, serial: "SN-CARD-1", manufactureDate: "2026-08-15", withoutSerial: false }],
  });
  assert.equal(prodReceipt.batterySerials?.length, 1);

  const prodWriteOff = parseWriteOffProductInput(productId, {
    organizationId: orgId,
    warehouseId: orgId,
    quantity: 1,
    reasonId: orgId,
    comment: "Брак",
    batterySerials: [{ productId, slot: 1, serialId, withoutSerial: false }],
  });
  assert.equal(prodWriteOff.batterySerials?.length, 1);

  // Worker version requirement = 44
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, {
      availability: "all",
      priceType: null,
      batteries: { action: "list", status: "all", query: "", productId: "" },
    }),
    44,
  );

  const parsedList = parseBatteriesResult({
    ok: true,
    items: [],
    models: [],
    summary: { inStock: 0, reserved: 0, sold: 0, writtenOff: 0, withoutSerial: 0, total: 0 },
  });
  validateBatteriesResponse({ action: "list", status: "all", query: "", productId: "" }, parsedList);
});

test("HTTP /api/batteries enforces worker v44 gating, returns Server-Timing, and handles CRUD + document-context", async () => {
  const directory = await mkdtemp(join(tmpdir(), "batteries-http-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
  });

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = "http://127.0.0.1:" + server.address().port;

    // Rotate 1C integration key
    const connRes = await fetch(origin + "/api/nomenclature/connection", { method: "POST", ...json({}) });
    assert.equal(connRes.status, 200);
    const { token } = await connRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}` };

    // 1. Worker v43 connected -> /api/batteries rejects immediately with 503
    const poll43 = await fetch(origin + `${integration}/requests?waitSeconds=0&stock=43`, { headers: workerHeaders });
    assert.equal(poll43.status, 200);
    const rejRes = await fetch(origin + "/api/batteries");
    assert.equal(rejRes.status, 503);

    // 2. Worker v44 connected -> /api/batteries works end-to-end
    const poll44Init = await fetch(origin + `${integration}/requests?waitSeconds=0&stock=44`, { headers: workerHeaders });
    assert.equal(poll44Init.status, 200);

    const productId = randomUUID();
    const serialId = randomUUID();
    const receiptId = randomUUID();

    // Start GET /api/batteries?status=in_stock
    const listPromise = fetch(origin + "/api/batteries?status=in_stock");
    await new Promise((r) => setTimeout(r, 20));
    const claimedList = await (await fetch(origin + `${integration}/requests?waitSeconds=0&stock=44`, { headers: workerHeaders })).json();
    assert.equal(claimedList.request?.options?.batteries?.action, "list");
    assert.equal(claimedList.request?.options?.batteries?.status, "in_stock");

    const completeListRes = await fetch(origin + `${integration}/stock-results`, {
      method: "POST",
      ...json({
        requestId: claimedList.request.id,
        leaseId: claimedList.request.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        batteries: {
          ok: true,
          items: [{
            id: serialId,
            serial: "SN-VARTA-001",
            productId,
            productName: "Аккумулятор Varta 60Ah",
            article: "D24",
            status: "in_stock",
            statusLabel: "На складе",
            manufactureDate: "2026-08-15",
            manufactureDateText: "15 августа 2026",
            receiptDocId: receiptId,
            receiptDocType: "receipt",
            receiptDocLabel: "Приходная накладная № 12 от 01.09.2026",
            receiptDate: "2026-09-01T10:00:00",
            supplierId: "",
            supplierName: "ООО Аккумулятор-Опт",
            reserveDocId: "",
            reserveDocLabel: "",
            saleDocId: "",
            saleDocType: "",
            saleDocLabel: "",
            activeDocId: "",
            activeDocType: "",
            activeDocLabel: "",
            saleDate: "",
            counterpartyId: "",
            counterpartyName: "",
            comment: "",
            author: "Иванов",
            createdAt: "2026-09-01T10:05:00",
          }],
          models: [{
            productId,
            productName: "Аккумулятор Varta 60Ah",
            article: "D24",
            physicalStock: 3,
            inStockSerials: 1,
            reservedSerials: 0,
            withoutSerialStock: 2,
            soldSerials: 0,
            writtenOffSerials: 0,
          }],
          summary: { inStock: 1, reserved: 0, sold: 0, writtenOff: 0, withoutSerial: 2, total: 1 },
        },
      }, workerHeaders),
    });
    assert.equal(completeListRes.status, 200);

    const listRes = await listPromise;
    assert.equal(listRes.status, 200);
    assert.match(listRes.headers.get("server-timing") || "", /^batteries;dur=/);
    const listData = await listRes.json();
    assert.equal(listData.items.length, 1);
    assert.equal(listData.items[0].supplierName, "ООО Аккумулятор-Опт");
    assert.equal(listData.items[0].manufactureDateText, "15 августа 2026");
    assert.equal(listData.summary.withoutSerial, 2);

    // 3. POST /api/batteries without manufactureDate -> 400
    const badCreate = await fetch(origin + "/api/batteries", {
      method: "POST",
      ...json({ productId, serials: ["SN-BAD"], manufactureDate: "" }),
    });
    assert.equal(badCreate.status, 400);

    // 4. POST /api/batteries/document-context
    const ctxPromise = fetch(origin + "/api/batteries/document-context", {
      method: "POST",
      ...json({ documentType: "rmk", documentId: "", productIds: [productId] }),
    });
    await new Promise((r) => setTimeout(r, 20));
    const claimedCtx = await (await fetch(origin + `${integration}/requests?waitSeconds=0&stock=44`, { headers: workerHeaders })).json();
    assert.equal(claimedCtx.request?.options?.batteries?.action, "documentContext");

    await fetch(origin + `${integration}/stock-results`, {
      method: "POST",
      ...json({
        requestId: claimedCtx.request.id,
        leaseId: claimedCtx.request.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        batteries: {
          ok: true,
          batteryProductIds: [productId],
          models: [{
            productId,
            productName: "Аккумулятор Varta 60Ah",
            article: "D24",
            physicalStock: 3,
            inStockSerials: 1,
            reservedSerials: 0,
            withoutSerialStock: 2,
            withoutSerialAvailable: 2,
            availableSerials: [{
              id: serialId,
              serial: "SN-VARTA-001",
              manufactureDate: "2026-08-15",
              manufactureDateText: "15 августа 2026",
              manufactureDateShort: "15 августа",
              status: "in_stock",
              isCurrentDoc: false,
            }],
          }],
          slots: [],
        },
      }, workerHeaders),
    });

    const ctxRes = await ctxPromise;
    assert.equal(ctxRes.status, 200);
    const ctxData = await ctxRes.json();
    assert.deepEqual(ctxData.batteryProductIds, [productId]);
    assert.equal(ctxData.models[0].availableSerials[0].manufactureDateText, "15 августа 2026");
  } finally {
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
