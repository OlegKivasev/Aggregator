import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";
import { documentInput, documentResult } from "../../src/backend/repairs/documents.ts";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const CASH_DOC_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BANK_DOC_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CASHBOX_ID = "22222222-2222-4222-8222-222222222222";
const BANK_ACC_ID = "33333333-3333-4333-8333-333333333333";
const PARTY_ID = "44444444-4444-4444-8444-444444444444";
const CONTRACT_ID = "55555555-5555-4555-8555-555555555555";
const ORG_ID = "66666666-6666-4666-8666-666666666666";
const CF_ID = "77777777-7777-4777-8777-777777777777";

test("backend validates paymentPrepare, paymentBalance, paymentSave and relatedDocs for cash/bank receipts", () => {
  const prep = documentInput({
    operation: "paymentPrepare",
    kind: "bankReceipt",
    baseDocumentId: ORDER_ID,
  }, false);
  assert.equal(prep.operation, "paymentPrepare");
  assert.equal(prep.paymentTarget, "");
  assert.throws(() => documentInput({
    operation: "paymentPrepare",
    kind: "bankReceipt",
    baseDocumentId: ORDER_ID,
    paymentTarget: "Сбербанк",
  }, false));

  const saved = documentInput({
    operation: "paymentSave",
    kind: "cashReceipt",
    documentId: "",
    version: "",
    baseDocumentId: ORDER_ID,
    post: true,
    date: "2026-12-14T11:30:00",
    accountId: CASHBOX_ID,
    partyId: PARTY_ID,
    organizationId: ORG_ID,
    operationType: "ОтПокупателя",
    cashFlowItemId: CF_ID,
    sum: 20600,
    comment: "",
    incomingNumber: "",
    incomingDate: "",
    paymentPurpose: "",
    rows: [{ line: 1, sum: 20600, advance: true, contractId: CONTRACT_ID, orderId: ORDER_ID, cashFlowItemId: CF_ID }],
  }, false);
  assert.equal(saved.sum, 20600);

  const parsed = documentResult({
    view: "documents",
    operation: "paymentPrepare",
    documentId: "",
    version: "",
    paymentDoc: {
      kind: "cashReceipt",
      number: "",
      date: "2026-12-14T11:30:00",
      posted: false,
      deletionMark: false,
      editable: true,
      accountId: CASHBOX_ID,
      account: "Касса магазина (ИП КИВАСЁВ)",
      accountBalanceText: "Остаток 21 862,86",
      accountBalance: 21862.86,
      partyId: PARTY_ID,
      party: "Volkswagen Passat | P937MA163",
      partyBalanceText: "Мы должны 7 350,00",
      partyBalance: -7350,
      organizationId: ORG_ID,
      organization: "ИП КИВАСЁВ",
      operationType: "ОтПокупателя",
      operationLabel: "От покупателя",
      operations: [{ id: "ОтПокупателя", name: "От покупателя" }],
      cashFlowItemId: CF_ID,
      cashFlowItem: "Оплата от покупателей",
      sum: 20600,
      comment: "",
      incomingNumber: "",
      incomingDate: "",
      paymentPurpose: "",
      baseDocumentId: ORDER_ID,
      baseDocumentKind: "workOrder",
      baseDocumentTitle: "Заказ-наряд 2414 от 29.11.2026",
      rows: [{
        line: 1,
        method: "вручную",
        sum: 20600,
        advance: true,
        contractId: CONTRACT_ID,
        contract: "Основной договор",
        orderId: ORDER_ID,
        orderTitle: "Заказ-наряд 2414 от 29.11.2026",
        documentTitle: "",
        invoiceTitle: "",
        cashFlowItemId: CF_ID,
        cashFlowItem: "Оплата от покупателей",
      }],
    },
  });
  assert.equal(parsed.paymentDoc.sum, 20600);

  const batchIn = documentInput({
    operation: "batchSetState",
    targets: [{ id: ORDER_ID, workOrder: true, archive: false }],
    completionVariant: "cancelled",
  }, false);
  assert.equal(batchIn.operation, "batchSetState");
  assert.equal(batchIn.completionVariant, "cancelled");

  const batchOut = documentResult({
    view: "documents",
    operation: "batchSetState",
    updated: [{ id: ORDER_ID, workOrder: true, number: "2414", state: "Отменен", completed: true, cancelled: true }],
    errors: [],
  });
  assert.equal(batchOut.updated[0].cancelled, true);
});

test("admin without position sees all non-completed repair statuses in GET /api/repairs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-admin-open-statuses-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  const prevSecret = process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = "test-open-statuses-secret-1234567890";
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-1");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const postCard = (card) => fetch(`${origin}/api/integration/1c/repairs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-open-statuses-secret-1234567890" },
      body: JSON.stringify(card),
    });
    const base = { date: "2026-12-14T10:00:00", vehicleName: "Lada Vesta" };
    for (const [id, num, status, extra] of [
      ["11111111-1111-4111-8111-111111111101", "101", "В работе", {}],
      ["11111111-1111-4111-8111-111111111102", "102", "Готов к проверке", {}],
      ["11111111-1111-4111-8111-111111111103", "103", "Готов к отправке", {}],
      ["11111111-1111-4111-8111-111111111104", "104", "Обратить внимание", { unposted: true }],
      ["11111111-1111-4111-8111-111111111105", "105", "Завершен", {}],
    ]) {
      assert.equal((await postCard({ ...base, documentId: id, number: num, status, ...extra })).status, 200);
    }
    const loginRes = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-1" }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get("set-cookie").split(";")[0];
    const listRes = await fetch(`${origin}/api/repairs`, { headers: { Cookie: cookie } });
    assert.equal(listRes.status, 200);
    const body = await listRes.json();
    assert.equal(body.allOpen, true, "Admin must receive allOpen: true");
    assert.deepEqual(
      body.repairs.map((r) => r.status).sort(),
      ["В работе", "Готов к отправке", "Готов к проверке", "Обратить внимание"].sort(),
      "Admin must see every non-completed status and exclude Завершен",
    );
  } finally {
    server.close();
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = prevDb;
    if (prevSecret === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = prevSecret;
    await rm(dir, { recursive: true, force: true });
  }
});

test("PC work order creates Поступление в кассу and Поступление на счёт directly (no bank choice dialog) in separate tabs and opens existing payments from Связанные документы", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-payment-docs-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pay-pass");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const savedPayloads = [];
  const stateCalls = [];
  let currentOrderStatus = "В работе";
  let currentOrderCompleted = false;
  let browser;
  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH,
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const loginRes = await page.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-pay-pass" },
    });
    assert.equal(loginRes.status(), 200);

    await page.addInitScript(() => {
      localStorage.setItem("autoservice.desktopWorkspaceEnabled", "1");
      localStorage.setItem("autoservice.activeFunction", "repairs");
    });

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();

      if (url.pathname === "/api/repairs/customer-orders" && route.request().method() === "GET") {
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ updatedAt: "2026-12-14T11:30:00Z", customerOrders: [] }),
        });
      }

      if (url.pathname === "/api/repairs" && route.request().method() === "GET") {
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            allOpen: true,
            updatedAt: "2026-12-14T11:30:00Z",
            repairs: currentOrderCompleted ? [] : [{
              documentId: ORDER_ID,
              number: "НФНФ-002414",
              date: "2026-11-29T09:26:41",
              vehicleName: "Volkswagen Passat | P937MA163",
              status: currentOrderStatus,
              responsibleFio: "Белякин Сергей Александрович",
              contactPhone: "89272171181",
              goodsReadiness: { totalPositions: 1, availablePositions: 1 },
              paymentStatus: "partially_paid",
              amountDue: 20400,
              total: 20600,
            }],
          }),
        });
      }

      if (url.pathname === "/api/repairs/refresh" && route.request().method() === "POST") {
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            refresh: {
              id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
              status: "completed",
              expiresAt: "2026-12-14T12:00:00Z",
              repairs: [{
                documentId: ORDER_ID,
                number: "НФНФ-002414",
                date: "2026-11-29T09:26:41",
                vehicleName: "Volkswagen Passat | P937MA163",
                status: currentOrderStatus,
                responsibleFio: "Белякин Сергей Александрович",
                contactPhone: "89272171181",
                goodsReadiness: { totalPositions: 1, availablePositions: 1 },
                paymentStatus: "partially_paid",
                amountDue: 20400,
                total: 20600,
              }],
              details: {
                customer: "Volkswagen Passat | P937MA163",
                customerId: PARTY_ID,
                contract: "Основной договор",
                contractId: CONTRACT_ID,
                mileage: 0,
                vin: "WVWPD63B22P349450",
                keySlot: 0,
                cashPayment: true,
                total: 20600,
                cashTotal: 20600,
                cardTotal: 22096,
                paidAmount: 200,
                discountAmount: 0,
                discountPercent: 0,
                vat: false,
                vatIncluded: true,
                header: { organization: "ИП КИВАСЁВ", warehouse: "Основной склад" },
                goods: [{
                  rowId: "row-1",
                  lineNumber: 1,
                  name: "Антифриз красный G12+",
                  article: "G12",
                  productId: "88888888-8888-4888-8888-888888888888",
                  stock: 3,
                  quantity: 1,
                  price: 20600,
                  original: 0,
                  replacement: 0,
                  returnDays: null,
                  discountAmount: 0,
                  discountPercent: 0,
                  total: 20600,
                  seller: "Кивасёв Олег",
                }],
                work: [],
                drafts: [],
              },
              canOpenProductCards: true,
              canChangeStatus: true,
              statusSource: "oneC",
              canEditPermanent: false,
              canEditDrafts: false,
              canEditHeader: false,
              hasOneCUser: true,
            },
          }),
        });
      }

      if (url.pathname === "/api/repairs/performers") {
        return route.fulfill({ contentType: "application/json", body: JSON.stringify({ items: [] }) });
      }

      if (url.pathname === "/api/repairs/documents" && route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        if (body.operation === "states") {
          stateCalls.push(body);
          return route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              view: "documents",
              operation: "states",
              documentId: body.documentId,
              version: "st-v1",
              items: [
                { id: "10000000-0000-4000-8000-000000000001", name: "В работе", current: currentOrderStatus === "В работе", completed: false, completionVariant: "" },
                { id: "10000000-0000-4000-8000-000000000002", name: "Готов к проверке", current: currentOrderStatus === "Готов к проверке", completed: false, completionVariant: "" },
                { id: "10000000-0000-4000-8000-000000000003", name: "Готов к отправке", current: currentOrderStatus === "Готов к отправке", completed: false, completionVariant: "" },
                { id: "10000000-0000-4000-8000-000000000004", name: "Обратить внимание", current: currentOrderStatus === "Обратить внимание", completed: false, completionVariant: "" },
                { id: "10000000-0000-4000-8000-000000000099", name: "Завершен успешно", current: false, completed: true, completionVariant: "success" },
                { id: "10000000-0000-4000-8000-000000000099", name: "Отменен", current: false, completed: true, completionVariant: "cancelled" },
              ],
            }),
          });
        }
        if (body.operation === "batchSetState") {
          stateCalls.push(body);
          if (!body.completionVariant && body.stateName) currentOrderStatus = body.stateName;
          return route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              view: "documents",
              operation: "batchSetState",
              updated: body.targets.map((t) => ({
                id: t.id,
                workOrder: t.workOrder,
                number: "НФНФ-002414",
                state: body.completionVariant === "cancelled" ? "Отменен" : body.completionVariant === "success" ? "Завершен успешно" : (body.stateName || "Обратить внимание"),
                completed: Boolean(body.completionVariant),
                cancelled: body.completionVariant === "cancelled",
              })),
              errors: [],
            }),
          });
        }
        if (body.operation === "setState") {
          stateCalls.push(body);
          if (body.completionVariant) currentOrderCompleted = true;
          return route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              view: "documents",
              operation: "setState",
              documentId: body.documentId,
              state: body.completionVariant === "cancelled" ? "Отменен" : "Завершен успешно",
              completed: Boolean(body.completionVariant),
              cancelled: body.completionVariant === "cancelled",
            }),
          });
        }
        if (body.operation === "paymentPrepare") {
          const isCash = body.kind === "cashReceipt";
          const isExisting = Boolean(body.documentId);
          const comment = isExisting && isCash ? "Оплата наличными" : "";
          return route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              view: "documents",
              operation: "paymentPrepare",
              documentId: body.documentId || "",
              version: isExisting ? "v1" : "",
              paymentDoc: {
                kind: body.kind,
                number: isExisting ? (isCash ? "НФНФ-000101" : "НФНФ-000202") : "",
                date: "2026-12-14T11:30:00",
                posted: isExisting,
                deletionMark: false,
                editable: true,
                accountId: isCash ? CASHBOX_ID : BANK_ACC_ID,
                account: isCash ? "Касса магазина (ИП КИВАСЁВ)" : "40802810354070001211, в 043601607",
                accountBalanceText: isCash ? "Остаток 21 862,86" : "Остаток 3 368 085,83",
                accountBalance: isCash ? 21862.86 : 3368085.83,
                partyId: PARTY_ID,
                party: "Volkswagen Passat | P937MA163",
                partyBalanceText: "Мы должны 7 350,00",
                partyBalance: -7350,
                organizationId: ORG_ID,
                organization: "ИП КИВАСЁВ",
                operationType: "ОтПокупателя",
                operationLabel: "От покупателя",
                operations: [{ id: "ОтПокупателя", name: "От покупателя" }, { id: "Прочее", name: "Прочее поступление" }],
                cashFlowItemId: CF_ID,
                cashFlowItem: "Оплата от покупателей",
                sum: 20400,
                comment,
                incomingNumber: "",
                incomingDate: "",
                paymentPurpose: "",
                baseDocumentId: ORDER_ID,
                baseDocumentKind: "workOrder",
                baseDocumentTitle: "Заказ-наряд 2414 от 29.11.2026",
                rows: [{
                  line: 1,
                  method: "вручную",
                  sum: 20400,
                  advance: true,
                  contractId: CONTRACT_ID,
                  contract: "Основной договор",
                  orderId: ORDER_ID,
                  orderTitle: "Заказ-наряд 2414 от 29.11.2026",
                  documentTitle: "",
                  invoiceTitle: "",
                  cashFlowItemId: CF_ID,
                  cashFlowItem: "Оплата от покупателей",
                }],
              },
            }),
          });
        }
        if (body.operation === "paymentSave") {
          savedPayloads.push(body);
          const isCash = body.kind === "cashReceipt";
          const newId = body.documentId || (isCash ? CASH_DOC_ID : BANK_DOC_ID);
          return route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              view: "documents",
              operation: "paymentSave",
              documentId: newId,
              version: "v2",
              paymentDoc: {
                kind: body.kind,
                number: isCash ? "НФНФ-000101" : "НФНФ-000202",
                date: body.date,
                posted: body.post,
                deletionMark: false,
                editable: true,
                accountId: body.accountId,
                account: isCash ? "Касса магазина (ИП КИВАСЁВ)" : "40802810354070001211, в 043601607",
                accountBalanceText: isCash ? "Остаток 36 862,86" : "Остаток 3 388 485,83",
                accountBalance: 36862.86,
                partyId: body.partyId,
                party: "Volkswagen Passat | P937MA163",
                partyBalanceText: "Мы должны 22 350,00",
                partyBalance: -22350,
                organizationId: body.organizationId,
                organization: "ИП КИВАСЁВ",
                operationType: body.operationType,
                operationLabel: "От покупателя",
                operations: [{ id: "ОтПокупателя", name: "От покупателя" }],
                cashFlowItemId: body.cashFlowItemId,
                cashFlowItem: "Оплата от покупателей",
                sum: body.sum,
                comment: body.comment,
                incomingNumber: body.incomingNumber,
                incomingDate: body.incomingDate,
                paymentPurpose: body.paymentPurpose,
                baseDocumentId: body.baseDocumentId,
                baseDocumentKind: "workOrder",
                baseDocumentTitle: "Заказ-наряд 2414 от 29.11.2026",
                rows: body.rows.map((r, i) => ({
                  line: i + 1,
                  method: "вручную",
                  sum: r.sum,
                  advance: r.advance,
                  contractId: r.contractId,
                  contract: "Основной договор",
                  orderId: r.orderId,
                  orderTitle: "Заказ-наряд 2414 от 29.11.2026",
                  documentTitle: "",
                  invoiceTitle: "",
                  cashFlowItemId: r.cashFlowItemId,
                  cashFlowItem: "Оплата от покупателей",
                })),
              },
            }),
          });
        }
        if (body.operation === "relatedDocs") {
          return route.fulfill({
            contentType: "application/json",
            body: JSON.stringify({
              view: "documents",
              operation: "relatedDocs",
              documentId: body.documentId,
              items: [
                {
                  id: ORDER_ID,
                  kind: "workOrder",
                  title: "Заказ-наряд НФНФ-002414 от 29.11.2026",
                  date: "2026-11-29T09:26:41",
                  sum: 20600,
                  party: "Volkswagen Passat | P937MA163",
                  organization: "ИП КИВАСЁВ",
                  comment: "",
                  posted: true,
                  deletionMark: false,
                  level: 0,
                  openable: false,
                  current: true,
                },
                {
                  id: CASH_DOC_ID,
                  kind: "cashReceipt",
                  title: "Поступление в кассу НФНФ-000101 от 14.12.2026",
                  date: "2026-12-14T11:30:00",
                  sum: 15000,
                  party: "Volkswagen Passat | P937MA163",
                  organization: "ИП КИВАСЁВ",
                  comment: "Оплата наличными",
                  posted: true,
                  deletionMark: false,
                  level: 1,
                  openable: true,
                  current: false,
                },
              ],
            }),
          });
        }
      }

      return route.continue();
    });

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.locator("#dw-sidebar").waitFor({ state: "visible" });
    await page.locator('[data-dw-section-id="works"]').click();
    await page.locator('.dw-flyout__item', { hasText: "Заказ-наряды" }).first().click();
    await page.locator("#repairs-pc-mount tbody tr.dg-row").first().waitFor({ state: "visible" });

    // 1. Check RMB menu in PC З-Н list has 1C-style "Установить состояние ▸" & "Создать на основании ▸" submenus
    await page.locator("#repairs-pc-mount tbody tr.dg-row").first().click({ button: "right" });
    await page.locator(".dg-ctx-menu:not([hidden])").waitFor({ state: "visible" });
    await page.locator('.dg-ctx-menu [data-ctx-menu-action="createBasedOn"]').click();
    const baseSub = page.locator('.dg-ctx-submenu[data-ctx-submenu="create-based-on"]');
    await baseSub.waitFor({ state: "visible" });
    const baseSubText = await baseSub.textContent();
    assert.match(baseSubText, /Поступление в кассу/);
    assert.match(baseSubText, /Поступление на счёт/);

    await page.locator('.dg-ctx-menu [data-ctx-menu-action="setStatus"]').click();
    const statusSub = page.locator('.dg-ctx-submenu[data-ctx-submenu="set-status"]');
    await statusSub.locator('[data-ctx-status-action="success"]').waitFor({ state: "visible" });
    const statusSubText = await statusSub.textContent();
    assert.match(statusSubText, /1\. В работе/);
    assert.match(statusSubText, /4\. Обратить внимание/);
    assert.match(statusSubText, /Завершен успешно/);
    assert.match(statusSubText, /Отменен/);
    await statusSub.locator('[data-ctx-status-name="Обратить внимание"]').click();
    await page.locator("#repairs-pc-mount tbody tr.dg-row", { hasText: "Обратить внимание" }).first().waitFor({ state: "visible" });
    assert.equal(stateCalls.some((c) => c.operation === "batchSetState" && c.stateName === "Обратить внимание"), true);

    // 2. Open Work Order -> click "Создать на основании" -> "Поступление в кассу"
    await page.locator("#repairs-pc-mount tbody tr.dg-row").first().dblclick();
    const orderForm = page.locator("dialog.repair-order.repair-order--workspace-tab[open]");
    await orderForm.locator("#repair-order-goods .repair-order-table").waitFor({ state: "visible" });

    await orderForm.locator('.dg-ro-toolbar button', { hasText: "Создать на основании" }).click();
    const cashMenuBtn = orderForm.locator('[data-order-base-action="cashReceipt"]');
    await cashMenuBtn.waitFor({ state: "visible" });
    const menuItemStyle = await cashMenuBtn.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        hasUiKitClass: el.classList.contains("dg-ctx-menu__item"),
        borderTopStyle: cs.borderTopStyle,
        backgroundColor: cs.backgroundColor,
      };
    });
    assert.equal(menuItemStyle.hasUiKitClass, true, "Base dropdown items must use UI Kit .dg-ctx-menu__item");
    assert.equal(menuItemStyle.borderTopStyle, "none", "Base dropdown items must not render native browser bevel borders");
    assert.equal(menuItemStyle.backgroundColor, "rgba(0, 0, 0, 0)", "Base dropdown items must have transparent UI Kit background");
    await cashMenuBtn.click();

    const cashTab = page.locator('#dw-payment-host .dg-payment-doc-tab[data-payment-kind="cashReceipt"]:not([hidden])');
    await cashTab.waitFor({ state: "visible" });
    const switchState = await page.evaluate(() => {
      const orderHost = document.getElementById("dw-order-host");
      const paymentHost = document.getElementById("dw-payment-host");
      const openOrderDialogs = document.querySelectorAll("dialog.repair-order[open]").length;
      const payRect = paymentHost?.getBoundingClientRect();
      return {
        orderHostHidden: Boolean(orderHost?.hidden),
        paymentHostHidden: Boolean(paymentHost?.hidden),
        openOrderDialogs,
        payTop: payRect ? Math.round(payRect.top) : -1,
      };
    });
    assert.equal(switchState.orderHostHidden, true, "Opening payment from Work Order must hide #dw-order-host");
    assert.equal(switchState.openOrderDialogs, 0, "Opening payment from Work Order must close open repair-order dialog");
    assert.equal(switchState.paymentHostHidden, false, "#dw-payment-host must be visible");
    assert.ok(switchState.payTop >= 0 && switchState.payTop < 100, `Payment form must appear right under topbar, got top=${switchState.payTop}`);
    assert.equal(await page.locator('#dw-open-tabs-list .dw-open-tab--payment').count(), 1, "Cash receipt must open in its own sidebar tab");
    assert.match(await cashTab.locator("[data-pay-account-balance]").textContent(), /21 862,86/);
    assert.match(await cashTab.locator("[data-pay-party-balance]").textContent(), /7 350,00/);

    // Edit breakdown row sum via double-click-to-edit -> syncs header sum!
    const sumCell = cashTab.locator('tbody tr td[data-dg-edit-cell="sum"]').first();
    await sumCell.dblclick();
    const cellInput = sumCell.locator("input.dg-cell-input--inline");
    await cellInput.fill("15000");
    await cellInput.press("Enter");
    assert.equal(await cashTab.locator('input[data-pay-field="sum"]').inputValue(), "15000");

    // Post cash receipt
    await cashTab.locator('[data-pay-save="post"]').click();
    await cashTab.locator('.dg-ro-banner[data-tone="success"]').waitFor({ state: "visible" });
    assert.equal(savedPayloads.length, 1);
    assert.equal(savedPayloads[0].kind, "cashReceipt");
    assert.equal(savedPayloads[0].sum, 15000);
    assert.equal(savedPayloads[0].rows[0].sum, 15000);

    // Verify no clipped table headers & no horizontal page overflow
    const payGeom = await page.evaluate(() => {
      const tab = document.querySelector('#dw-payment-host .dg-payment-doc-tab:not([hidden])');
      const clipped = [...tab.querySelectorAll("thead th")].filter((th) => {
        const labelEl = th.querySelector(".dg-th-sort-btn, span") || th;
        const style = getComputedStyle(th);
        const availW = th.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return labelEl !== th
          ? (labelEl.scrollWidth > labelEl.clientWidth + 1 || labelEl.getBoundingClientRect().width > availW + 2)
          : th.scrollWidth > th.clientWidth + 6;
      }).map((th) => th.textContent);
      return { clipped, noOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth };
    });
    assert.deepEqual(payGeom.clipped, [], `Payment table headers must not clip: ${payGeom.clipped.join(", ")}`);
    assert.equal(payGeom.noOverflow, true);

    // 3. Return to order via "← Назад", then create "Поступление на счёт" -> opens directly without bank choice dialog
    await cashTab.getByRole("button", { name: "← Назад" }).click();
    await orderForm.locator("#repair-order-goods .repair-order-table").waitFor({ state: "visible" });
    const backState = await page.evaluate(() => ({
      orderHostHidden: Boolean(document.getElementById("dw-order-host")?.hidden),
      paymentHostHidden: Boolean(document.getElementById("dw-payment-host")?.hidden),
      openOrderDialogs: document.querySelectorAll("dialog.repair-order[open]").length,
    }));
    assert.equal(backState.orderHostHidden, false, "Returning to Work Order must show #dw-order-host");
    assert.equal(backState.paymentHostHidden, true, "Returning to Work Order must hide #dw-payment-host");
    assert.equal(backState.openOrderDialogs, 1, "Returning to Work Order must reopen the repair-order dialog");

    await orderForm.locator('.dg-ro-toolbar button', { hasText: "Создать на основании" }).click();
    await orderForm.locator('[data-order-base-action="bankReceipt"]').click();

    const bankTab = page.locator('#dw-payment-host .dg-payment-doc-tab[data-payment-kind="bankReceipt"]:not([hidden])');
    await bankTab.waitFor({ state: "visible" });
    assert.equal(await page.locator("dialog.dg-payment-target-dialog").count(), 0, "No bank choice dialog should appear");
    const bankSwitchState = await page.evaluate(() => ({
      orderHostHidden: Boolean(document.getElementById("dw-order-host")?.hidden),
      openOrderDialogs: document.querySelectorAll("dialog.repair-order[open]").length,
      payTop: Math.round(document.getElementById("dw-payment-host")?.getBoundingClientRect().top ?? -1),
    }));
    assert.equal(bankSwitchState.orderHostHidden, true, "Opening bank receipt from Work Order must hide #dw-order-host");
    assert.equal(bankSwitchState.openOrderDialogs, 0, "Opening bank receipt from Work Order must close repair-order dialog");
    assert.ok(bankSwitchState.payTop >= 0 && bankSwitchState.payTop < 100, `Bank receipt must appear under topbar, got top=${bankSwitchState.payTop}`);
    assert.equal(await page.locator('#dw-open-tabs-list .dw-open-tab--payment').count(), 2, "Both cash and bank receipts must coexist as separate sidebar tabs");
    assert.equal(await bankTab.locator('input[data-pay-field="comment"]').inputValue(), "");

    // 4. Open existing cash receipt from "Связанные документы" of the work order
    await bankTab.getByRole("button", { name: "← Назад" }).click();
    await orderForm.locator("#repair-order-goods .repair-order-table").waitFor({ state: "visible" });
    await orderForm.locator(".dg-ro-toolbar").getByRole("button", { name: "Связанные документы" }).click();
    const relHost = page.locator("#dw-related-host:not([hidden]), dialog.dg-related-dialog[open]");
    await relHost.first().waitFor({ state: "visible" });
    const relCashRow = relHost.locator("tbody tr", { hasText: "Поступление в кассу НФНФ-000101" });
    await relCashRow.waitFor({ state: "visible" });
    await relCashRow.dblclick();
    await cashTab.waitFor({ state: "visible" });

    // 5. Return to Work Order -> complete it via UI Kit "Состояние" dropdown (zero native <select>, instant list removal, zero AbortError!)
    const woRefreshDone = page.waitForResponse((r) => r.url().includes("/api/repairs/refresh") && r.request().method() === "POST");
    await cashTab.getByRole("button", { name: "← Назад" }).click();
    await woRefreshDone;
    await orderForm.locator("#repair-order-goods .repair-order-table").waitFor({ state: "visible" });
    assert.equal(await orderForm.locator(".dg-ro-header select").count(), 0, "Header must use UI Kit custom dropdown, not native <select>");
    const statusBtn = orderForm.locator('.dg-ro-header [data-ro-field="status"]');
    await statusBtn.click();
    const statusMenu = orderForm.locator(".dg-ro-header .dg-select-menu");
    await statusMenu.waitFor({ state: "visible" });
    const statusMenuText = await statusMenu.textContent();
    assert.match(statusMenuText, /Обратить внимание/);
    assert.match(statusMenuText, /Завершен успешно/);
    assert.match(statusMenuText, /Отменен/);
    await statusMenu.locator('[role="option"]', { hasText: "Завершен успешно" }).click();
    await orderForm.waitFor({ state: "hidden" });
    assert.equal(
      stateCalls.some((c) => c.operation === "setState" && c.completionVariant === "success"),
      true,
      "Selecting Завершен успешно in Work Order header must call setState with completionVariant=success",
    );
    // Completed order must disappear IMMEDIATELY from active list without manual refresh & with zero error dialogs!
    assert.equal(await page.locator("dialog.dg-confirm-dialog[open]").count(), 0, "No spurious AbortError dialog after completing order");
    await page.locator("#repairs-pc-mount tbody tr.dg-row").waitFor({ state: "detached" });

    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    if (browser) await browser.close();
    server.close();
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
