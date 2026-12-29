import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { rmkInput, rmkResult } from "../src/backend/sales/rmk-contract.ts";
import {
  formatCertificatesButtonLabel,
  recalculateRmkCheck,
  roundCashTotal,
} from "../src/frontend/rmk-calculations.js";

test("RMK calculations: cash rounding (10/50 half-up, min 10), cash/card mode, discount limits 20%/23%, noMarkup, certificates", () => {
  // Правило округления наличного итога 1-в-1 с АС_РежимОплатыКлиентСервер.ОкруглитьНаличныйИтог
  assert.equal(roundCashTotal(0), 0);
  assert.equal(roundCashTotal(5), 10);
  assert.equal(roundCashTotal(124), 120);
  assert.equal(roundCashTotal(125), 130);
  assert.equal(roundCashTotal(200), 200);
  assert.equal(roundCashTotal(523), 500);
  assert.equal(roundCashTotal(525), 550);
  assert.equal(roundCashTotal(6975), 7000);

  const items = [
    {
      uid: "r1",
      productId: randomUUID(),
      name: "Уплотнительное кольцо",
      cashPrice: 523,
      cardPrice: 560,
      noMarkup: false,
      manualPrice: null,
      qty: 1,
      discountValue: 25, // превышает лимит продавца
      discountMode: "pct",
    },
  ];

  // Карта (продавец): лимит скидки 23%, но итог не ниже округлённого наличного
  const cardSeller = recalculateRmkCheck({
    items,
    cashMode: false,
    mode: "sale",
    isAdmin: false,
  });
  assert.equal(cardSeller.maxDiscountPct, 23);
  assert.equal(cardSeller.lines[0].discountPct <= 23, true);

  // Наличные (продавец): лимит скидки 20%, итог округляется до кратного 50 ₽ изменением цены
  const cashSeller = recalculateRmkCheck({
    items,
    cashMode: true,
    mode: "sale",
    isAdmin: false,
  });
  assert.equal(cashSeller.maxDiscountPct, 20);
  assert.equal(cashSeller.finalTotal % 50, 0);
  assert.ok(cashSeller.lines[0].priceBeforeRounding > 0);
  assert.equal(cashSeller.lines[0].priceAfterRounding, cashSeller.lines[0].price);

  // Администратор: скидка 25% не урезается
  const cashAdmin = recalculateRmkCheck({
    items,
    cashMode: true,
    mode: "sale",
    isAdmin: true,
  });
  assert.equal(cashAdmin.maxDiscountPct, 100);
  assert.equal(cashAdmin.lines[0].discountPctBeforeRounding, 25);

  // Товар без доп. наценки: не округляется, цена одинакова для нал/карта
  const noMarkupCalc = recalculateRmkCheck({
    items: [{
      uid: "r2",
      productId: randomUUID(),
      name: "Масло единая цена",
      cashPrice: 523,
      cardPrice: 590,
      noMarkup: true,
      manualPrice: null,
      qty: 1,
      discountValue: 0,
      discountMode: "pct",
    }],
    cashMode: true,
    mode: "sale",
    isAdmin: false,
  });
  assert.equal(noMarkupCalc.finalTotal, 523);
  assert.ok(noMarkupCalc.roundingWarning.length > 0);

  // Подарочный сертификат: распределение по строкам и урезание при превышении суммы чека
  const certCalc = recalculateRmkCheck({
    items: [
      { uid: "a", productId: randomUUID(), name: "A", cashPrice: 300, cardPrice: 300, noMarkup: false, manualPrice: null, qty: 1, discountValue: 0, discountMode: "pct" },
      { uid: "b", productId: randomUUID(), name: "B", cashPrice: 200, cardPrice: 200, noMarkup: false, manualPrice: null, qty: 1, discountValue: 0, discountMode: "pct" },
    ],
    cashMode: true,
    mode: "sale",
    isAdmin: false,
    certificates: [{ id: randomUUID(), code: "CERT-1", availableAmount: 1000, amount: 800 }],
  });
  assert.equal(certCalc.totalBeforeCerts, 500);
  assert.equal(certCalc.totalCertsApplied, 500);
  assert.equal(certCalc.finalTotal, 0);
  assert.equal(certCalc.adjustedCertificates[0].amount, 500);
  assert.match(formatCertificatesButtonLabel(certCalc.adjustedCertificates), /Сертификат: −500,00 ₽/);
});

test("RMK contract validates all operations and rejects malformed payloads", () => {
  const settingId = randomUUID();
  const prodId = randomUUID();
  const certId = randomUUID();

  assert.equal(rmkInput({ operation: "bootstrap", settingId }).operation, "bootstrap");
  assert.equal(rmkInput({ operation: "catalog", settingId, mode: "sale", query: "кольцо", offset: 0, limit: 50 }).mode, "sale");
  assert.equal(rmkInput({ operation: "scanBarcode", settingId, barcode: "4601234567890" }).barcode, "4601234567890");
  assert.equal(rmkInput({ operation: "customers", query: "Авто", buyers: true, suppliers: false, other: false }).buyers, true);
  assert.equal(rmkInput({ operation: "openShift", settingId }).operation, "openShift");
  assert.equal(rmkInput({ operation: "closeShift", settingId }).operation, "closeShift");
  assert.equal(rmkInput({ operation: "retailReports", settingId, limit: 20 }).limit, 20);

  const submit = rmkInput({
    operation: "submitCheck",
    settingId,
    mode: "sale",
    cashMode: false,
    cashAmount: 0,
    cashReceived: 0,
    cardAmount: 523,
    cardDestination: "Озон",
    items: [{ productId: prodId, qty: 1, price: 523, sum: 523 }],
    certificates: [{ id: certId, amount: 100 }],
  });
  assert.equal(submit.cardDestination, "Озон");
  assert.equal(submit.items.length, 1);

  assert.throws(() => rmkInput({ operation: "unknown" }));
  assert.throws(() => rmkInput({ operation: "submitCheck", items: [] }));
  assert.throws(() => rmkInput({
    operation: "submitCheck",
    cardDestination: "НеизвестныйБанк",
    items: [{ productId: prodId, qty: 1, price: 100, sum: 100 }],
  }));

  const parsed = rmkResult({
    view: "rmk",
    operation: "submitCheck",
    checkId: randomUUID(),
    checkNumber: "0000-000123",
    total: 523,
    duplicate: false,
    postSaleStock: [{ productId: prodId, name: "Кольцо", article: "L309", soldQty: 1, availableQty: 2, stockColor: "#fbd5d5" }],
    shift: null,
    transferWarning: "",
  });
  assert.equal(parsed.checkNumber, "0000-000123");
  assert.equal(parsed.postSaleStock.length, 1);
});

test("POST /api/sales/rmk enforces sales permission, v41 worker gate, cashier binding, and Server-Timing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-rmk-http-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-123");
  const server = createAggregatorServer({
    application: { listSupplierSessions: () => [], async streamSearch() {} },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const settingId = randomUUID();
  const cashDeskId = randomUUID();
  const orgId = randomUUID();
  const whId = randomUUID();
  const oneCUserId = randomUUID();

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Login as admin
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-pass-123" }),
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.headers.get("set-cookie").split(";")[0];

    // Создаём двух пользователей: без права sales и с правом sales + привязанным oneCUser
    const noSalesCreate = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ fio: "Механик Без Продаж", password: "user-pass-123", permissions: ["repairs"] }),
    });
    assert.equal(noSalesCreate.status, 201);

    const cashierCreate = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        fio: "Кассир Петров",
        password: "user-pass-123",
        permissions: ["sales"],
        oneCUser: { id: oneCUserId, name: "Петров Иван" },
      }),
    });
    assert.equal(cashierCreate.status, 201);

    const noSalesLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Механик Без Продаж", password: "user-pass-123" }),
    });
    const noSalesCookie = noSalesLogin.headers.get("set-cookie").split(";")[0];

    const cashierLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Кассир Петров", password: "user-pass-123" }),
    });
    const cashierCookie = cashierLogin.headers.get("set-cookie").split(";")[0];

    // 1) Без права sales → 403
    const forbidden = await fetch(`${baseUrl}/api/sales/rmk`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: noSalesCookie },
      body: JSON.stringify({ operation: "bootstrap" }),
    });
    assert.equal(forbidden.status, 403);

    // Подключаем воркер 1С
    const connRes = await fetch(`${baseUrl}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({}),
    });
    const { token } = await connRes.json();

    // 2) Старый воркер v40 мгновенно отсекается 503
    const poll40 = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=40`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(poll40.status, 200);
    const oldWorkerRes = await fetch(`${baseUrl}/api/sales/rmk`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cashierCookie },
      body: JSON.stringify({ operation: "bootstrap" }),
    });
    assert.equal(oldWorkerRes.status, 503);

    // 3) Новый воркер v41 обрабатывает bootstrap и получает кассира из сессии
    const poll41 = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=41`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(poll41.status, 200);

    let receivedJob = null;
    const clientPromise = fetch(`${baseUrl}/api/sales/rmk`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cashierCookie },
      body: JSON.stringify({ operation: "bootstrap", settingId }),
    });

    for (let i = 0; i < 30; i += 1) {
      const claim = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=41`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await claim.json();
      if (data.request) {
        receivedJob = data.request;
        break;
      }
    }
    assert.ok(receivedJob);
    assert.equal(receivedJob.options.orderEdit.action, "rmk");
    assert.equal(receivedJob.options.orderEdit.userId, oneCUserId);
    assert.equal(receivedJob.options.orderEdit.isAdmin, false);

    const push = await fetch(`${baseUrl}/api/integration/1c/nomenclature/stock-results`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId: receivedJob.id,
        leaseId: receivedJob.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        orderEdit: {
          view: "rmk",
          operation: "bootstrap",
          settings: [{
            id: settingId,
            name: "Основная касса",
            workplaceName: "Касса 1",
            cashDeskId,
            cashDeskName: "ККМ 1",
            organizationId: orgId,
            organizationName: "ИП Тест",
            warehouseId: whId,
            warehouseName: "Основной склад",
            currencyName: "руб.",
            useMainCash: true,
            mainCashName: "Основная касса",
            autoCardReceipt: true,
            cardBankAccountName: "Р/с основной",
            acquiringTerminals: [{ id: randomUUID(), name: "Терминал без подключения", withoutEquipment: true }],
          }],
          activeSettingId: settingId,
          pricing: {
            cashPriceTypeId: randomUUID(),
            cardPriceTypeId: randomUUID(),
            noMarkupPriceTypeId: randomUUID(),
            noMarkupProductIds: [],
            cashIncludesVat: true,
            cardIncludesVat: true,
            maxCashDiscountPct: 20,
            maxCardDiscountPct: 23,
          },
          shift: {
            isOpen: true,
            isOver24h: false,
            shiftId: randomUUID(),
            shiftNumber: "001",
            statusDate: "2026-12-13T09:00:00",
            retailReportId: randomUUID(),
            retailReportNumber: "001",
            cashInKkm: 0,
            mainCashBalance: 15000,
            checksCount: 2,
            salesTotal: 4200,
            cashTotal: 2000,
            cardTotal: 2200,
            returnsCount: 0,
            returnsTotal: 0,
          },
          warning: "",
        },
      }),
    });
    assert.equal(push.status, 200);

    const res = await clientPromise;
    assert.equal(res.status, 200);
    assert.match(res.headers.get("server-timing") || "", /^rmk;dur=\d+;desc="bootstrap"$/);
    const payload = await res.json();
    assert.equal(payload.cashier.fio, "Кассир Петров");
    assert.equal(payload.cashier.oneCUserName, "Петров Иван");
    assert.equal(payload.cashier.isAdmin, false);
    assert.equal(payload.activeSettingId, settingId);
  } finally {
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});

test("rmkResult parses shiftChecks with optional matchedProductIds and hasMore/offset pagination", () => {
  const req = rmkInput({ operation: "shiftChecks", query: "2000077789776", limit: 30, offset: 30 });
  assert.equal(req.operation, "shiftChecks");
  assert.equal(req.offset, 30);

  const checkId = randomUUID();
  const prodId = randomUUID();
  const withMatched = rmkResult({
    view: "rmk",
    operation: "shiftChecks",
    hasMore: true,
    checks: [{
      id: checkId,
      number: "НФНФ-000111",
      date: "2026-12-29T09:49:00",
      total: 2400,
      cashAmount: 2400,
      cardAmount: 0,
      cashMode: true,
      customerId: "",
      customerName: "Розничный покупатель",
      cashierName: "Слепышева Елена Сергеевна",
      comment: "",
      matchedProductIds: [prodId],
      items: [{
        productId: prodId,
        code: "001",
        article: "21700-3724070-00",
        name: "Жгут проводов",
        unitId: "",
        unitName: "шт",
        qty: 1,
        returnedQty: 0,
        availableReturnQty: 1,
        price: 2400,
        discountAmount: 0,
        discountPct: 0,
        sum: 2400,
        certAmount: 0,
        linkKey: 0,
      }],
    }],
  });
  assert.equal(withMatched.operation, "shiftChecks");
  assert.equal(withMatched.hasMore, true);
  assert.deepEqual(withMatched.checks[0].matchedProductIds, [prodId]);

  const legacyWithoutMatched = rmkResult({
    view: "rmk",
    operation: "shiftChecks",
    checks: [{
      id: checkId,
      number: "НФНФ-000110",
      date: "2026-12-28T13:23:00",
      total: 750,
      cashAmount: 0,
      cardAmount: 750,
      cashMode: false,
      customerId: "",
      customerName: "",
      cashierName: "",
      comment: "",
      items: [],
    }],
  });
  assert.equal(legacyWithoutMatched.hasMore, false);
  assert.deepEqual(legacyWithoutMatched.checks[0].matchedProductIds, []);
});
