import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    return await chromium.launch({ headless: true, channel: "chrome" });
  }
}

test("E2E RMK: Продажи -> РМК, открытие смены, каталог с О|З, HID-сканер (0 запросов на повтор), наличные/карта/Озон, остатки после продажи, закрытие смены + Отчёт о розн. продажах", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-rmk-e2e-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");

  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-e2e-pass");
  const server = createAggregatorServer({
    application: { listSupplierSessions: () => [], async streamSearch() {} },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const settingId = randomUUID();
  const cashDeskId = randomUUID();
  const orgId = randomUUID();
  const whId = randomUUID();
  const termId = randomUUID();
  const oneCUserId = randomUUID();
  const prod1 = randomUUID();
  const prodAnalog = randomUUID();
  const prodScan = randomUUID();
  const cust1 = randomUUID();
  const cert1 = randomUUID();
  const reportId = randomUUID();

  let shiftOpen = false;
  let scanNetworkCalls = 0;
  let submittedPayloads = [];
  let stopWorker = false;
  let workerLoop;
  let browser;

  const makeShift = () => ({
    isOpen: shiftOpen,
    isOver24h: false,
    shiftId: shiftOpen ? randomUUID() : "",
    shiftNumber: shiftOpen ? "000015" : "",
    statusDate: "2026-12-13T09:00:00",
    retailReportId: shiftOpen ? reportId : "",
    retailReportNumber: shiftOpen ? "НФ-000015" : "",
    cashInKkm: 0,
    mainCashBalance: 25000,
    checksCount: submittedPayloads.length,
    salesTotal: submittedPayloads.reduce((s, p) => s + p.cashAmount + p.cardAmount, 0),
    cashTotal: submittedPayloads.reduce((s, p) => s + p.cashAmount, 0),
    cardTotal: submittedPayloads.reduce((s, p) => s + p.cardAmount, 0),
    returnsCount: 0,
    returnsTotal: 0,
  });

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-e2e-pass" }),
    });
    const cookie = loginRes.headers.get("set-cookie").split(";")[0];
    const loginData = await loginRes.json();

    await fetch(`${baseUrl}/api/users`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        id: loginData.user.id,
        fio: loginData.user.fio,
        permissions: loginData.user.permissions,
        oneCUser: { id: oneCUserId, name: "Кивасёв Олег Владимирович" },
      }),
    });

    const connRes = await fetch(`${baseUrl}/api/nomenclature/connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({}),
    });
    const { token } = await connRes.json();
    const workerHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    workerLoop = (async () => {
      while (!stopWorker) {
        try {
          const poll = await fetch(`${baseUrl}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=41`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!poll.ok) { await new Promise((r) => setTimeout(r, 30)); continue; }
          const data = await poll.json();
          const job = data.request;
          if (!job) continue;

          const edit = job.options?.orderEdit;
          const body = { requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false };

          if (edit?.action === "rmk") {
            const op = edit.operation;
            if (op === "bootstrap") {
              body.orderEdit = {
                view: "rmk",
                operation: "bootstrap",
                settings: [{
                  id: settingId,
                  name: "Касса магазина",
                  workplaceName: "ПК-Касса",
                  cashDeskId,
                  cashDeskName: "Касса ККМ №1",
                  organizationId: orgId,
                  organizationName: "ИП Кивасёв",
                  warehouseId: whId,
                  warehouseName: "Основной склад",
                  currencyName: "руб.",
                  useMainCash: true,
                  mainCashName: "Основная касса",
                  autoCardReceipt: true,
                  cardBankAccountName: "Сбербанк Р/С",
                  acquiringTerminals: [{ id: termId, name: "Оплата картой", withoutEquipment: true }],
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
                shift: makeShift(),
                warning: "",
              };
            } else if (op === "openShift") {
              shiftOpen = true;
              body.orderEdit = { view: "rmk", operation: "openShift", shift: makeShift(), message: "Кассовая смена открыта." };
            } else if (op === "catalog") {
              body.orderEdit = {
                view: "rmk",
                operation: "catalog",
                hasMore: false,
                items: [{
                  id: prod1,
                  code: "НФ-00017401",
                  article: "L309-14-248",
                  name: "УПЛОТНИТЕЛЬНОЕ КОЛЬЦО МАСЛЯНОГО НАСОСА",
                  unitId: randomUUID(),
                  unitName: "шт",
                  cashPrice: 500,
                  cardPrice: 523,
                  noMarkup: false,
                  quantity: 5,
                  stockDetails: {
                    original: 2,
                    replacements: [{ id: prodAnalog, name: "КОЛЬЦО МАСЛЯНОГО НАСОСА АНАЛОГ", article: "AN-309", quantity: 3 }],
                  },
                  stockColor: "",
                  barcodes: ["4600001112223"],
                }],
              };
            } else if (op === "scanBarcode") {
              scanNetworkCalls += 1;
              if (edit.barcode === "4609998887776") {
                body.orderEdit = {
                  view: "rmk",
                  operation: "scanBarcode",
                  items: [{
                    id: prodScan,
                    code: "НФ-00017405",
                    article: "481H1008026",
                    name: "Прокладка выпускного коллектора",
                    unitId: randomUUID(),
                    unitName: "шт",
                    cashPrice: 350,
                    cardPrice: 383,
                    noMarkup: false,
                    quantity: 4,
                    stockDetails: { original: 4, replacements: [] },
                    stockColor: "",
                    barcodes: ["4609998887776"],
                  }],
                };
              } else {
                body.orderEdit = { view: "rmk", operation: "scanBarcode", items: [] };
              }
            } else if (op === "customers") {
              body.orderEdit = {
                view: "rmk",
                operation: "customers",
                hasMore: false,
                items: [{
                  id: cust1,
                  name: "«АвтоВолгаСтрой» ООО",
                  mainContact: "Иван Петрович",
                  debt: -1000,
                  kindLabel: "Общество с ограниченной ответственностью",
                  isLegal: true,
                }],
              };
            } else if (op === "certificates") {
              body.orderEdit = {
                view: "rmk",
                operation: "certificates",
                notFound: false,
                items: [{
                  id: cert1,
                  code: "GIFT-100",
                  contactName: "Иван",
                  contactPhone: "+79001112233",
                  availableAmount: 100,
                  totalAmount: 100,
                  status: "active",
                  expiresAt: "",
                  isPerpetual: true,
                }],
              };
            } else if (op === "submitCheck") {
              submittedPayloads.push(edit);
              body.orderEdit = {
                view: "rmk",
                operation: "submitCheck",
                checkId: randomUUID(),
                checkNumber: "0000-000042",
                total: edit.cardAmount + edit.cashAmount,
                duplicate: false,
                postSaleStock: [{
                  productId: prod1,
                  name: "УПЛОТНИТЕЛЬНОЕ КОЛЬЦО МАСЛЯНОГО НАСОСА",
                  article: "L309-14-248",
                  soldQty: 1,
                  availableQty: 1,
                  stockColor: "#f8a5a5",
                }],
                shift: makeShift(),
                transferWarning: "",
              };
            } else if (op === "closeShift") {
              shiftOpen = false;
              body.orderEdit = {
                view: "rmk",
                operation: "closeShift",
                shift: makeShift(),
                message: "Кассовая смена закрыта. Отчёт о розничных продажах сформирован.",
                report: {
                  id: reportId,
                  number: "НФ-000015",
                  date: "2026-12-13T21:00:00",
                  posted: true,
                  shiftStatus: "Закрыта",
                  organizationName: "ИП Кивасёв",
                  cashDeskName: "Касса ККМ №1",
                  warehouseName: "Основной склад",
                  responsibleName: "Кивасёв Олег Владимирович",
                  openedAt: "2026-12-13T09:00:00",
                  closedAt: "2026-12-13T21:00:00",
                  total: submittedPayloads.reduce((s, p) => s + p.cashAmount + p.cardAmount, 0),
                  cashTotal: 0,
                  cardTotal: submittedPayloads.reduce((s, p) => s + p.cashAmount + p.cardAmount, 0),
                  returnsTotal: 0,
                  items: [{
                    line: 1,
                    productId: prod1,
                    code: "НФ-00017401",
                    article: "L309-14-248",
                    name: "УПЛОТНИТЕЛЬНОЕ КОЛЬЦО МАСЛЯНОГО НАСОСА",
                    unitName: "шт",
                    qty: 1,
                    price: 523,
                    discountAmount: 0,
                    sum: 523,
                    isReturn: false,
                  }],
                },
              };
            }
          }

          await fetch(`${baseUrl}/api/integration/1c/nomenclature/stock-results`, {
            method: "POST",
            headers: workerHeaders,
            body: JSON.stringify(body),
          });
        } catch {
          await new Promise((r) => setTimeout(r, 30));
        }
      }
    })();

    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), url: baseUrl }]);
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#auth-toolbar:not([hidden])", { timeout: 10_000 });
    await page.waitForTimeout(200);

    // Открываем через раздел "Продажи" -> "РМК (Касса)" в ПК-режиме, либо через вкладку в обычном режиме
    const isDw = await page.evaluate(() => document.documentElement.classList.contains("desktop-workspace"));
    if (isDw) {
      await page.locator('.dw-section-btn:has-text("Продажи")').click();
      await page.locator('.dw-flyout__item:has-text("РМК (Касса)")').click();
    } else {
      const rmkTab = page.locator("#rmk-function-tab");
      await rmkTab.waitFor({ state: "visible", timeout: 10_000 });
      await rmkTab.click();
    }

    // Проверяем пустой экран, кассира и закрытую смену
    await page.locator(".rmk-empty__cashier").waitFor({ state: "visible" });
    assert.match(await page.locator(".rmk-empty__cashier").textContent(), /Кивасёв Олег Владимирович/);
    assert.match(await page.locator(".rmk-badge--closed").textContent(), /Смена закрыта/);

    // Открываем смену
    await page.getByRole("button", { name: "Открыть кассовую смену" }).click();
    await page.locator(".rmk-badge--open").waitFor({ state: "visible" });

    // Открываем каталог товаров (лупа)
    await page.getByRole("button", { name: "Открыть каталог товаров" }).click();
    await page.locator(".rmk-catalog-table tbody tr").first().waitFor({ state: "visible" });

    // Проверяем что ни один заголовок таблицы каталога не обрезается
    const headerOverflow = await page.evaluate(() => {
      const ths = [...document.querySelectorAll(".rmk-catalog-table th")];
      return ths.filter((th) => th.scrollWidth > th.clientWidth + 2).map((th) => th.textContent);
    });
    assert.deepEqual(headerOverflow, []);

    // Проверяем отображение О | З в каталоге (2 оригинал, 3 замена)
    const stockCellText = await page.locator(".rmk-catalog-table tbody tr .rmk-stock-cell").first().textContent();
    assert.match(stockCellText, /2/);
    assert.match(stockCellText, /3/);

    // Кликаем по товару -> добавляется в чек и каталог закрывается
    await page.locator(".rmk-catalog-table tbody tr").first().click();
    await page.locator(".rmk-check-table tbody tr").first().waitFor({ state: "visible" });

    // HID-сканирование нового товара (быстрый ввод + Enter)
    await page.evaluate(() => {
      const send = (key, code) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }));
      const codeStr = "4609998887776";
      for (const ch of codeStr) send(ch, `Digit${ch}`);
      send("Enter", "Enter");
    });
    await page.locator(".rmk-check-table tbody tr").nth(1).waitFor({ state: "visible" });
    assert.equal(scanNetworkCalls, 1);

    // Повторное сканирование того же штрихкода -> локальное +1 с 0 сетевых запросов!
    await page.evaluate(() => {
      const send = (key, code) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }));
      const codeStr = "4609998887776";
      for (const ch of codeStr) send(ch, `Digit${ch}`);
      send("Enter", "Enter");
    });
    await page.waitForTimeout(150);
    assert.equal(scanNetworkCalls, 1);
    const qtySecondRow = await page.locator(".rmk-check-table tbody tr").nth(1).locator("td").nth(2).textContent();
    assert.equal(qtySecondRow.trim(), "2,000");

    // Выбор покупателя
    await page.getByRole("button", { name: "Данные покупателя" }).click();
    await page.getByRole("button", { name: "Выбрать покупателя" }).click();
    await page.locator("dialog.rmk-dialog tbody tr").first().waitFor({ state: "visible" });
    await page.locator("dialog.rmk-dialog tbody tr").first().click();
    await page.locator("dialog.rmk-dialog").getByRole("button", { name: "Выбрать" }).click();
    assert.match(await page.locator(".rmk-customer-btn").textContent(), /АвтоВолгаСтрой/);

    // Применение подарочного сертификата
    await page.getByRole("button", { name: "Сертификаты" }).click();
    await page.locator("dialog.rmk-dialog").getByRole("button", { name: "Добавить" }).first().click();
    await page.locator("dialog.rmk-dialog").getByRole("button", { name: "Применить" }).click();
    assert.match(await page.locator(".rmk-right").textContent(), /Сертификат: −100,00 ₽/);

    // Переход к оплате -> Карта (F7) -> Пробить чек -> Выбор "Озон"
    await page.locator(".rmk-btn--pay").click();
    await page.locator(".rmk-btn--pay", { hasText: "Пробить чек" }).click();
    await page.locator("dialog.rmk-dialog").getByRole("button", { name: "Озон" }).click();

    // Проверяем окно остатков после продажи (включая отсутствие горизонтального скролла)
    await page.locator("dialog.rmk-dialog .rmk-dialog__title", { hasText: "Остатки после продажи" }).waitFor({ state: "visible" });
    const postSaleOverflowX = await page.evaluate(() => {
      const body = document.querySelector("dialog.rmk-dialog .rmk-dialog__body");
      const table = document.querySelector("dialog.rmk-dialog table");
      return Math.max(
        (body?.scrollWidth ?? 0) - (body?.clientWidth ?? 0),
        (table?.scrollWidth ?? 0) - (body?.clientWidth ?? 0),
      );
    });
    assert.ok(postSaleOverflowX <= 1, `Unexpected horizontal scroll in post-sale stock dialog: ${postSaleOverflowX}px`);
    assert.equal(submittedPayloads.length, 1);
    assert.equal(submittedPayloads[0].cardDestination, "Озон");
    assert.equal(submittedPayloads[0].customerId, cust1);
    assert.equal(submittedPayloads[0].certificates.length, 1);

    await page.locator("dialog.rmk-dialog").getByRole("button", { name: "Понятно" }).click();

    // Закрытие смены -> Отчёт о розничных продажах
    await page.getByRole("button", { name: "Ещё ▾" }).click();
    await page.getByRole("button", { name: /Закрыть смену/ }).click();
    await page.locator("dialog.dg-confirm-dialog").getByRole("button", { name: "Закрыть смену" }).click();
    await page.locator("dialog.rmk-dialog .rmk-dialog__title", { hasText: "Отчёт о розничных продажах № НФ-000015" }).waitFor({ state: "visible" });
    await page.locator("dialog.rmk-dialog").getByRole("button", { name: "Закрыть" }).click();

    // Проверка мобильного вида 390x844 (0 горизонтального переполнения)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflowX <= 1, `Unexpected horizontal overflow on mobile: ${overflowX}px`);

    assert.deepEqual(pageErrors, []);
  } finally {
    stopWorker = true;
    if (browser) await browser.close();
    if (workerLoop) await workerLoop.catch(() => {});
    await new Promise((done) => server.close(done));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
