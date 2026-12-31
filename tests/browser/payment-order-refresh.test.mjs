import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const WORK_ORDER_ID = "11111111-1111-4111-8111-111111111101";
const CUSTOMER_ORDER_ID = "11111111-1111-4111-8111-111111111102";
const PARTY_ID = "22222222-2222-4222-8222-222222222222";
const CONTRACT_ID = "33333333-3333-4333-8333-333333333333";
const ORG_ID = "44444444-4444-4444-8444-444444444444";
const CASHBOX_ID = "55555555-5555-4555-8555-555555555555";
const BANK_ACC_ID = "66666666-6666-4666-8666-666666666666";
const CF_ID = "77777777-7777-4777-8777-777777777777";

test("Оплата из открытого З-П и З-Н (Поступление в кассу / на счёт) автоматически обновляет форму заказа", async () => {
  const dir = await mkdtemp(join(tmpdir(), "payment-order-refresh-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
  });
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.TEST_BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH } : {}),
  });
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(7000);
    const pageErrors = [];
    page.on("pageerror", (e) => { pageErrors.push(e.message); console.error("PAGEERROR:", e.message); });

    let coPaid = 0;
    let woPaid = 0;
    let coReads = 0;
    let woRefreshes = 0;
    let paySeq = 1;

    const paymentStatusFor = (paid, total) => (paid >= total ? "paid" : paid > 0 ? "partially_paid" : "payment_required");

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();

      if (url.pathname === "/api/auth/session") {
        return route.fulfill({ json: { enabled: false, user: null } });
      }
      if (url.pathname === "/api/suppliers/sessions") {
        return route.fulfill({ json: { sessions: [] } });
      }
      if (url.pathname === "/api/document-locks" || url.pathname.startsWith("/api/document-locks/")) {
        return route.fulfill({ json: { ok: true, others: [] } });
      }
      if (url.pathname === "/api/batteries/context") {
        return route.fulfill({ json: { batteries: [], slots: [] } });
      }
      if (url.pathname === "/api/repairs") {
        return route.fulfill({
          json: {
            repairs: [{
              documentId: WORK_ORDER_ID,
              number: "НФНФ-002601",
              date: "2026-12-18T10:00:00",
              status: "В работе",
              vehicleName: "Kia Rio | Х412ТМ163",
              counterpartyId: PARTY_ID,
              contractId: CONTRACT_ID,
              responsibleFio: "Админ",
              total: 3500,
              paidAmount: woPaid,
              amountDue: Math.max(0, 3500 - woPaid),
              paymentStatus: paymentStatusFor(woPaid, 3500),
            }],
          },
        });
      }
      if (url.pathname === "/api/repairs/open-orders") {
        return route.fulfill({
          json: {
            items: [{
              documentId: CUSTOMER_ORDER_ID,
              documentType: "order",
              number: "НФНФ-000912",
              date: "2026-12-18T11:00:00",
              status: "В работе",
              customerId: PARTY_ID,
              customerName: "ООО «Автопарк»",
              contractId: CONTRACT_ID,
              contractName: "Основной договор",
              isLegalEntity: true,
              responsibleFio: "Админ",
              total: 5000,
              paidAmount: coPaid,
              amountDue: Math.max(0, 5000 - coPaid),
              paymentStatus: paymentStatusFor(coPaid, 5000),
            }],
          },
        });
      }
      if (url.pathname === `/api/repairs/open-orders/${CUSTOMER_ORDER_ID}`) {
        coReads += 1;
        const due = Math.max(0, 5000 - coPaid);
        return route.fulfill({
          json: {
            documentType: "order",
            canOpenCustomers: true,
            canEditHeader: false,
            canEditPermanent: false,
            card: {
              documentId: CUSTOMER_ORDER_ID,
              documentType: "order",
              number: "НФНФ-000912",
              date: "2026-12-18T11:00:00",
              status: "В работе",
              customerId: PARTY_ID,
              customerName: "ООО «Автопарк»",
              counterpartyId: PARTY_ID,
              counterpartyName: "ООО «Автопарк»",
              contractId: CONTRACT_ID,
              contractName: "Основной договор",
              isLegalEntity: true,
              responsibleFio: "Админ",
              total: 5000,
              paidAmount: coPaid,
              amountDue: due,
              paymentStatus: paymentStatusFor(coPaid, 5000),
            },
            details: {
              customer: "ООО «Автопарк»",
              customerId: PARTY_ID,
              contract: "Основной договор",
              contractId: CONTRACT_ID,
              isLegalEntity: true,
              cashPayment: false,
              total: 5000,
              paidAmount: coPaid,
              header: {
                organization: "ИП КИВАСЁВ",
                warehouse: "Основной склад",
                posted: true,
                paidAt: coPaid > 0 ? "2026-12-18T13:00:00" : "",
              },
              goods: [{
                rowId: "r1",
                lineNumber: 1,
                name: "Колодки тормозные передние",
                article: "GDB1550",
                quantity: 1,
                price: 5000,
                total: 5000,
                discountAmount: 0,
                discountPercent: 0,
                original: 0,
                replacement: 0,
              }],
              work: [],
            },
          },
        });
      }
      if (url.pathname === "/api/repairs/refresh") {
        woRefreshes += 1;
        const due = Math.max(0, 3500 - woPaid);
        return route.fulfill({
          json: {
            refresh: {
              id: `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${woRefreshes}`,
              status: "completed",
              canOpenCustomers: true,
              canEditHeader: false,
              canEditPermanent: false,
              repairs: [{
                documentId: WORK_ORDER_ID,
                number: "НФНФ-002601",
                date: "2026-12-18T10:00:00",
                status: "В работе",
                vehicleName: "Kia Rio | Х412ТМ163",
                counterpartyId: PARTY_ID,
                contractId: CONTRACT_ID,
                responsibleFio: "Админ",
                total: 3500,
                paidAmount: woPaid,
                amountDue: due,
                paymentStatus: paymentStatusFor(woPaid, 3500),
              }],
              details: {
                customer: "Kia Rio | Х412ТМ163",
                customerId: PARTY_ID,
                contract: "Основной",
                contractId: CONTRACT_ID,
                cashPayment: true,
                total: 3500,
                cashTotal: 3500,
                cardTotal: 3700,
                paidAmount: woPaid,
                header: {
                  organization: "ИП КИВАСЁВ",
                  warehouse: "Основной склад",
                  posted: true,
                  paidAt: woPaid > 0 ? "2026-12-18T13:05:00" : "",
                },
                goods: [{
                  rowId: "w1",
                  lineNumber: 1,
                  name: "Масло моторное 5W-30 4л",
                  article: "OIL-5W30",
                  quantity: 1,
                  price: 3500,
                  total: 3500,
                  discountAmount: 0,
                  discountPercent: 0,
                  original: 0,
                  replacement: 0,
                }],
                work: [],
              },
            },
          },
        });
      }
      if (url.pathname === "/api/repairs/documents") {
        const body = route.request().postDataJSON();
        if (body.operation === "paymentPrepare") {
          const isCo = body.baseDocumentId === CUSTOMER_ORDER_ID;
          const remaining = isCo ? Math.max(0, 5000 - coPaid) : Math.max(0, 3500 - woPaid);
          const isBank = body.kind === "bankReceipt";
          return route.fulfill({
            json: {
              view: "documents",
              operation: "paymentPrepare",
              documentId: "",
              version: "",
              paymentDoc: {
                kind: body.kind,
                number: "",
                date: "2026-12-18T13:00:00",
                posted: false,
                deletionMark: false,
                editable: true,
                accountId: isBank ? BANK_ACC_ID : CASHBOX_ID,
                account: isBank ? "Расчётный счёт" : "Касса магазина",
                accountBalanceText: "Остаток 10 000,00",
                accountBalance: 10000,
                partyId: PARTY_ID,
                party: isCo ? "ООО «Автопарк»" : "Kia Rio | Х412ТМ163",
                partyBalanceText: "",
                partyBalance: 0,
                organizationId: ORG_ID,
                organization: "ИП КИВАСЁВ",
                operationType: "ОтПокупателя",
                operationLabel: "От покупателя",
                operations: [{ id: "ОтПокупателя", name: "От покупателя" }],
                cashFlowItemId: CF_ID,
                cashFlowItem: "Оплата от покупателей",
                sum: remaining,
                comment: body.paymentTarget ? `Перевод на ${body.paymentTarget}` : "",
                incomingNumber: "",
                incomingDate: "",
                paymentPurpose: "",
                baseDocumentId: body.baseDocumentId,
                baseDocumentKind: isCo ? "customerOrder" : "workOrder",
                baseDocumentTitle: isCo ? "Заказ покупателя 912" : "Заказ-наряд 2601",
                rows: [{
                  line: 1,
                  method: "вручную",
                  sum: remaining,
                  advance: false,
                  contractId: CONTRACT_ID,
                  contract: "Основной договор",
                  orderId: body.baseDocumentId,
                  orderTitle: isCo ? "Заказ покупателя 912" : "Заказ-наряд 2601",
                  documentTitle: "",
                  invoiceTitle: "",
                  cashFlowItemId: CF_ID,
                  cashFlowItem: "Оплата от покупателей",
                }],
              },
            },
          });
        }
        if (body.operation === "paymentSave") {
          const sum = Number(body.sum) || 0;
          if (body.post) {
            if (body.baseDocumentId === CUSTOMER_ORDER_ID || body.rows?.some((r) => r.orderId === CUSTOMER_ORDER_ID)) {
              coPaid += sum;
            }
            if (body.baseDocumentId === WORK_ORDER_ID || body.rows?.some((r) => r.orderId === WORK_ORDER_ID)) {
              woPaid += sum;
            }
          }
          const newId = `bbbbbbbb-bbbb-4bbb-8bbb-00000000000${paySeq++}`;
          return route.fulfill({
            json: {
              view: "documents",
              operation: "paymentSave",
              documentId: newId,
              version: "v1",
              paymentDoc: {
                kind: body.kind,
                number: `00000${paySeq}`,
                date: body.date,
                posted: Boolean(body.post),
                deletionMark: false,
                editable: true,
                accountId: body.accountId,
                account: body.kind === "bankReceipt" ? "Расчётный счёт" : "Касса магазина",
                accountBalanceText: "",
                accountBalance: 10000 + sum,
                partyId: body.partyId,
                party: "Контрагент",
                partyBalanceText: "",
                partyBalance: 0,
                organizationId: body.organizationId,
                organization: "ИП КИВАСЁВ",
                operationType: body.operationType,
                operationLabel: "От покупателя",
                operations: [{ id: "ОтПокупателя", name: "От покупателя" }],
                cashFlowItemId: body.cashFlowItemId,
                cashFlowItem: "Оплата от покупателей",
                sum,
                comment: body.comment || "",
                incomingNumber: "",
                incomingDate: "",
                paymentPurpose: "",
                baseDocumentId: body.baseDocumentId || "",
                baseDocumentKind: "",
                baseDocumentTitle: "",
                rows: body.rows.map((r, idx) => ({
                  line: idx + 1,
                  method: "вручную",
                  sum: r.sum,
                  advance: Boolean(r.advance),
                  contractId: r.contractId || "",
                  contract: "Основной договор",
                  orderId: r.orderId || "",
                  orderTitle: "",
                  documentTitle: "",
                  invoiceTitle: "",
                  cashFlowItemId: r.cashFlowItemId || "",
                  cashFlowItem: "Оплата от покупателей",
                })),
              },
            },
          });
        }
        return route.fulfill({ json: { view: "documents", operation: body.operation, items: [] } });
      }
      return route.fulfill({ json: {} });
    });

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html.desktop-workspace");

    // === 1. Open Заказ покупателя (З-П) -> partial Cash Receipt ("Провести и закрыть") -> auto-refresh! ===
    await page.evaluate((id) => {
      window.__aggregatorRepairsBridge.openCustomerOrder({
        documentId: id,
        number: "НФНФ-000912",
        date: "2026-12-18T11:00:00",
        customerName: "ООО «Автопарк»",
      });
    }, CUSTOMER_ORDER_ID);
    const orderForm = page.locator("dialog.repair-order.repair-order--workspace-tab[open]");
    await orderForm.locator('.dg-payment-pill[data-payment-status="payment_required"]').waitFor({ state: "visible" });
    assert.equal((await orderForm.locator(".dg-payment-pill").textContent()).trim(), "Не оплачен");
    const coReadsBeforeCash = coReads;

    // Create partial Поступление в кассу for 2000 ₽ -> Провести и закрыть
    await orderForm.locator('.dg-ro-toolbar button', { hasText: "Создать на основании" }).click();
    await orderForm.locator('[data-order-base-action="cashReceipt"]').click();
    const cashTab = page.locator('#dw-payment-host .dg-payment-doc-tab[data-payment-kind="cashReceipt"]:not([hidden])');
    await cashTab.waitFor({ state: "visible" });
    const sumCell = cashTab.locator('tbody tr td[data-dg-edit-cell="sum"]').first();
    await sumCell.dblclick();
    const cellInput = sumCell.locator("input.dg-cell-input--inline");
    await cellInput.fill("2000");
    await cellInput.press("Enter");
    await cashTab.locator('[data-pay-save="post-close"]').click();

    // Automatically returns to З-П and reloads from 1C!
    await orderForm.locator('.dg-payment-pill[data-payment-status="partially_paid"]').waitFor({ state: "visible" });
    assert.ok(coReads > coReadsBeforeCash, `З-П must automatically reload after Поступление в кассу (${coReadsBeforeCash} -> ${coReads})`);
    assert.equal((await orderForm.locator(".dg-payment-pill").textContent()).trim(), "Частично оплачен");
    assert.match(await orderForm.locator(".repair-order-paid-item dd").textContent(), /2[\s\u00a0]000,00/);
    assert.match(await orderForm.locator(".repair-order-due-item dd").textContent(), /3[\s\u00a0]000,00/);

    // Now create Поступление на счёт (Сбербанк) for remaining 3000 ₽ -> Провести (without close) -> click "← Назад"
    const coReadsBeforeBank = coReads;
    await orderForm.locator('.dg-ro-toolbar button', { hasText: "Создать на основании" }).click();
    await orderForm.locator('[data-order-base-action="bankReceipt"]').click();
    const targetDialog = page.locator("dialog.dg-payment-target-dialog[open]");
    await targetDialog.waitFor({ state: "visible" });
    await targetDialog.locator('[data-payment-target="Сбербанк"]').click();
    const bankTab = page.locator('#dw-payment-host .dg-payment-doc-tab[data-payment-kind="bankReceipt"]:not([hidden])');
    await bankTab.waitFor({ state: "visible" });
    await bankTab.locator('[data-pay-save="post"]').click();
    await bankTab.locator('.dg-ro-banner[data-tone="success"]').waitFor({ state: "visible" });
    // В открытом сохранённом «Поступлении на счёт» есть «Ещё ▾» -> «Обновить» и «Пометить на удаление»
    await bankTab.locator(".dg-ro-toolbar .dg-more-menu__btn").click();
    const payMoreMenu = bankTab.locator(".dg-ro-toolbar .dg-more-menu__list:not([hidden])");
    await payMoreMenu.waitFor({ state: "visible" });
    assert.equal(await payMoreMenu.locator(".dg-more-menu__item", { hasText: "Обновить" }).count(), 1);
    assert.equal(await payMoreMenu.locator(".dg-more-menu__item.is-danger", { hasText: "Пометить на удаление" }).count(), 1);
    await page.keyboard.press("Escape");
    await bankTab.getByRole("button", { name: "← Назад" }).click();

    await orderForm.locator('.dg-payment-pill[data-payment-status="paid"]').waitFor({ state: "visible" });
    assert.ok(coReads > coReadsBeforeBank, `З-П must automatically reload when returning after Поступление на счёт (${coReadsBeforeBank} -> ${coReads})`);
    assert.equal((await orderForm.locator(".dg-payment-pill").textContent()).trim(), "Оплачен");
    assert.match(await orderForm.locator(".repair-order-paid-item dd").textContent(), /5[\s\u00a0]000,00/);
    assert.equal(await orderForm.locator(".repair-order-due-item").count(), 0, "Fully paid З-П should not show Доплатить");

    if (process.env.CO_PAID_SCREENSHOT) {
      await page.screenshot({ path: process.env.CO_PAID_SCREENSHOT });
    }

    // === 2. Open Заказ-наряд (З-Н) -> Поступление на счёт ("Провести и закрыть") -> auto-refresh! ===
    await page.evaluate((id) => {
      window.__aggregatorRepairsBridge.openWorkOrder({
        documentId: id,
        number: "НФНФ-002601",
        date: "2026-12-18T10:00:00",
        vehicleName: "Kia Rio | Х412ТМ163",
      });
    }, WORK_ORDER_ID);
    await orderForm.locator('.dg-payment-pill[data-payment-status="payment_required"]').waitFor({ state: "visible" });
    const woRefreshesBefore = woRefreshes;

    await orderForm.locator('.dg-ro-toolbar button', { hasText: "Создать на основании" }).click();
    await orderForm.locator('[data-order-base-action="bankReceipt"]').click();
    await targetDialog.waitFor({ state: "visible" });
    await targetDialog.locator("button[data-payment-target]").first().click();
    const woBankTab = page.locator('#dw-payment-host .dg-payment-doc-tab[data-payment-kind="bankReceipt"]:not([hidden])');
    await woBankTab.waitFor({ state: "visible" });
    await woBankTab.locator('[data-pay-save="post-close"]').click();

    await orderForm.locator('.dg-payment-pill[data-payment-status="paid"]').waitFor({ state: "visible" });
    assert.ok(woRefreshes > woRefreshesBefore, `З-Н must automatically reload after Поступление на счёт (${woRefreshesBefore} -> ${woRefreshes})`);
    assert.match(await orderForm.locator(".repair-order-paid-item dd").textContent(), /3[\s\u00a0]500,00/);

    // В открытом «Заказ-наряде» в меню «Ещё ▾» есть «Обновить» и «Пометить на удаление»
    await orderForm.locator(".dg-ro-toolbar .dg-more-menu__btn").click();
    const woMoreMenu = orderForm.locator(".dg-ro-toolbar .dg-more-menu__list:not([hidden])");
    await woMoreMenu.waitFor({ state: "visible" });
    assert.equal(await woMoreMenu.locator(".dg-more-menu__item", { hasText: "Обновить" }).count(), 1);
    assert.equal(await woMoreMenu.locator(".dg-more-menu__item.is-danger", { hasText: "Пометить на удаление" }).count(), 1);
    await page.keyboard.press("Escape");

    if (process.env.WO_PAID_SCREENSHOT) {
      await page.screenshot({ path: process.env.WO_PAID_SCREENSHOT });
    }

    assert.deepEqual(pageErrors, [], `Expected 0 page errors, got: ${pageErrors.join("; ")}`);
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
