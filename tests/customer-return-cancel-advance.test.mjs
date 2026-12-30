import test from "node:test";
import assert from "node:assert/strict";
import { documentInput, documentResult } from "../src/backend/repairs/documents.ts";
import { parseRepairDetails } from "../src/backend/repairs/repair-details.ts";
import { parseAdminApplyBody, parseHeaderLookup } from "../src/backend/repairs/order-edit-contract.ts";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const PROD_ID = "22222222-2222-4222-8222-222222222222";
const PARTY_ID = "33333333-3333-4333-8333-333333333333";
const CONTRACT_ID = "44444444-4444-4444-8444-444444444444";
const ORG_ID = "55555555-5555-4555-8555-555555555555";
const WH_ID = "66666666-6666-4666-8666-666666666666";
const RECEIPT_ID = "77777777-7777-4777-8777-777777777777";
const REASON_ID = "88888888-8888-4888-8888-888888888888";

test("documentInput & documentResult support returnPrepare and customerReturn save with returnCancelLines", () => {
  const prepIn = documentInput({ operation: "returnPrepare", baseDocumentId: ORDER_ID }, false);
  assert.equal(prepIn.operation, "returnPrepare");
  assert.equal(prepIn.baseDocumentId, ORDER_ID);

  const prepOut = documentResult({
    view: "documents",
    operation: "returnPrepare",
    documentId: "",
    version: "",
    document: {
      date: "2026-12-30T18:00:00",
      number: "",
      posted: false,
      operationName: "Возврат от покупателя",
      operationKind: "customerReturn",
      baseOrderId: ORDER_ID,
      baseOrderTitle: "Заказ-наряд 2596 от 25.12.2026",
      baseOrderKind: "workOrder",
      partyId: PARTY_ID,
      party: "Skoda Fabia | C865PX116",
      contractId: CONTRACT_ID,
      contract: "Основной договор",
      organizationId: ORG_ID,
      organization: "ООО Автосервис",
      warehouseId: WH_ID,
      warehouse: "Основной склад",
      supplierOrderId: "",
      supplierOrder: "",
      customerOrderId: "",
      customerOrder: "",
      incomingNumber: "",
      incomingDate: "",
      comment: "",
      upd: false,
      vat: false,
      vatIncluded: true,
      editable: true,
      total: 2500,
      rows: [
        {
          service: false,
          line: 0,
          productId: PROD_ID,
          name: "Катушка зажигания",
          article: "04E905110K",
          quantity: 1,
          price: 2500,
          discount: 0,
          sum: 2500,
          total: 2500,
          tax: 0,
          rate: 0,
          buyer: "",
        },
      ],
    },
  });
  assert.equal(prepOut.operation, "returnPrepare");
  assert.equal(prepOut.documentId, "");
  assert.equal(prepOut.document.operationKind, "customerReturn");
  assert.equal(prepOut.document.baseOrderId, ORDER_ID);
  assert.equal(prepOut.document.rows.length, 1);

  const saveIn = documentInput({
    operation: "save",
    operationKind: "customerReturn",
    baseOrderId: ORDER_ID,
    documentId: "",
    version: "",
    date: "2026-12-30T18:05:00",
    partyId: PARTY_ID,
    contractId: CONTRACT_ID,
    organizationId: ORG_ID,
    warehouseId: WH_ID,
    supplierOrderId: "",
    customerOrderId: "",
    incomingNumber: "",
    incomingDate: "",
    comment: "Брак",
    upd: false,
    vat: false,
    vatIncluded: true,
    post: true,
    rows: [
      { service: false, line: 0, productId: PROD_ID, quantity: 1, price: 2500, discount: 0 },
    ],
  }, false);
  assert.equal(saveIn.operation, "save");
  assert.equal(saveIn.operationKind, "customerReturn");
  assert.equal(saveIn.baseOrderId, ORDER_ID);

  const saveOut = documentResult({
    view: "documents",
    operation: "save",
    documentId: RECEIPT_ID,
    version: "v1",
    baseOrderId: ORDER_ID,
    baseOrderKind: "workOrder",
    returnCancelLines: [
      { productId: PROD_ID, name: "Катушка зажигания", article: "04E905110K", price: 2500, quantity: 1 },
    ],
    document: {
      date: "2026-12-30T18:05:00",
      number: "НФНФ-000123",
      posted: true,
      operationName: "Возврат от покупателя",
      operationKind: "customerReturn",
      baseOrderId: ORDER_ID,
      baseOrderTitle: "Заказ-наряд 2596 от 25.12.2026",
      baseOrderKind: "workOrder",
      partyId: PARTY_ID,
      party: "Skoda Fabia | C865PX116",
      contractId: CONTRACT_ID,
      contract: "Основной договор",
      organizationId: ORG_ID,
      organization: "ООО Автосервис",
      warehouseId: WH_ID,
      warehouse: "Основной склад",
      supplierOrderId: "",
      supplierOrder: "",
      customerOrderId: "",
      customerOrder: "",
      incomingNumber: "",
      incomingDate: "",
      comment: "Брак",
      upd: false,
      vat: false,
      vatIncluded: true,
      editable: true,
      total: 2500,
      rows: [
        {
          service: false,
          line: 1,
          productId: PROD_ID,
          name: "Катушка зажигания",
          article: "04E905110K",
          quantity: 1,
          price: 2500,
          discount: 0,
          sum: 2500,
          total: 2500,
          tax: 0,
          rate: 0,
          buyer: "",
        },
      ],
    },
  });
  assert.equal(saveOut.returnCancelLines?.length, 1);
  assert.equal(saveOut.returnCancelLines?.[0].productId, PROD_ID);
  assert.equal(saveOut.baseOrderId, ORDER_ID);
});

test("parseRepairDetails parses cancelledItems and customerAdvance", () => {
  const details = parseRepairDetails({
    customer: "Skoda Fabia | C865PX116",
    contract: "Основной договор",
    mileage: 120000,
    vin: "",
    keySlot: 0,
    cashPayment: false,
    goods: [],
    work: [],
    cancelledItems: [
      {
        lineNumber: 1,
        productId: PROD_ID,
        name: "Катушка зажигания",
        article: "04E905110K",
        quantity: 1,
        multiplier: 1,
        price: 2500,
        total: 2500,
        isWork: false,
        reasonId: REASON_ID,
        reasonName: "Брак",
        cancelDate: "2026-12-30T18:10:00",
        seller: "Иванов И.И.",
        performer: "",
        performerId: "",
      },
    ],
    customerAdvance: 2500,
    total: 3200,
    cashTotal: null,
    paidAmount: 0,
    discountAmount: 0,
    discountPercent: 0,
  });
  assert.equal(details.cancelledItems?.length, 1);
  assert.equal(details.cancelledItems?.[0].name, "Катушка зажигания");
  assert.equal(details.cancelledItems?.[0].reasonName, "Брак");
  assert.equal(details.customerAdvance, 2500);
});

test("parseAdminApplyBody parses cancelItems, restoreCancelledItems, and cancelReasonId lookup", () => {
  const body = parseAdminApplyBody({
    cancelItems: [
      { itemType: "goods", lineNumber: 2, quantity: 1, reasonId: REASON_ID },
    ],
    restoreCancelledItems: [
      { lineNumber: 1 },
    ],
  });
  assert.equal(body.cancelItems.length, 1);
  assert.equal(body.cancelItems[0].quantity, 1);
  assert.equal(body.cancelItems[0].reasonId, REASON_ID);
  assert.equal(body.restoreCancelledItems.length, 1);
  assert.equal(body.restoreCancelledItems[0].lineNumber, 1);

  const lookup = parseHeaderLookup(ORDER_ID, new URLSearchParams({ field: "cancelReasonId", query: "Брак" }));
  assert.equal(lookup.field, "cancelReasonId");
  assert.equal(lookup.query, "Брак");
});

test("paymentPrepare documentResult preserves customerAdvance and advanceDeducted", () => {
  const res = documentResult({
    view: "documents",
    operation: "paymentPrepare",
    documentId: "",
    version: "",
    paymentDoc: {
      kind: "cashReceipt",
      number: "",
      date: "2026-12-30T18:15:00",
      posted: false,
      deletionMark: false,
      editable: true,
      accountId: WH_ID,
      account: "Основная касса",
      accountBalanceText: "",
      accountBalance: 0,
      partyId: PARTY_ID,
      party: "Skoda Fabia | C865PX116",
      partyBalanceText: "",
      partyBalance: 0,
      organizationId: ORG_ID,
      organization: "ООО Автосервис",
      operationType: "ОтПокупателя",
      operationLabel: "От покупателя",
      operations: [{ id: "ОтПокупателя", name: "От покупателя" }],
      cashFlowItemId: "",
      cashFlowItem: "",
      sum: 700,
      comment: "",
      incomingNumber: "",
      incomingDate: "",
      paymentPurpose: "",
      baseDocumentId: ORDER_ID,
      baseDocumentKind: "workOrder",
      baseDocumentTitle: "Заказ-наряд 2597 от 30.12.2026",
      rows: [],
      customerAdvance: 2500,
      advanceDeducted: 2500,
    },
  });
  assert.equal(res.paymentDoc.sum, 700);
  assert.equal(res.paymentDoc.customerAdvance, 2500);
  assert.equal(res.paymentDoc.advanceDeducted, 2500);
});
