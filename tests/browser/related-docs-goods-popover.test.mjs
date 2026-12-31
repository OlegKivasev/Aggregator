import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("Связанные документы: 14 заказов поставщику и просмотр товаров по наведению/клику на коробочку", async () => {
  const directory = await mkdtemp(join(tmpdir(), "related-docs-ui-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.TEST_BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH } : {}),
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err)));

  const receiptId = "11111111-1111-4111-8111-111111111802";
  const znId = "11111111-1111-4111-8111-111111112564";
  const priceDocId = "11111111-1111-4111-8111-111111110582";
  const productId = "22222222-2222-4222-8222-222222222222";
  const supplierOrderIds = Array.from({ length: 14 }, (_, idx) =>
    `33333333-3333-4333-8333-${String(800 + idx).padStart(12, "0")}`,
  );
  const orderPreviewCalls = new Map();
  let receiptPreviewCalls = 0;

  try {
    const mockGet = {
      "/api/auth/session": { enabled: false, user: null },
      "/api/repairs": { repairs: [] },
      "/api/suppliers/sessions": { sessions: [] },
      "/api/applicability/api-key": { configured: false },
      "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
      "/api/nomenclature/brands": { items: [] },
      "/api/nomenclature/categories": { items: [] },
    };

    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();

      if (url.pathname.startsWith("/api/purchasing/supplier-orders/")) {
        const ordId = url.pathname.split("/").pop();
        orderPreviewCalls.set(ordId, (orderPreviewCalls.get(ordId) || 0) + 1);
        const idx = supplierOrderIds.indexOf(ordId);
        return route.fulfill({
          json: {
            id: ordId,
            products: [
              {
                productId,
                name: `Товар заказа №${800 + idx}`,
                article: `ART-${800 + idx}`,
                quantity: idx + 1,
                receipt: "Пришёл",
                cancelled: false,
              },
            ],
          },
        });
      }

      if (url.pathname.endsWith("/documents")) {
        const job = route.request().postDataJSON();
        if (job.operation === "list") {
          return route.fulfill({
            json: {
              items: [{
                id: receiptId,
                number: "НФНФ-001802",
                date: "2026-12-28T12:47:10",
                incomingNumber: "УАК19493600/1",
                party: "«Автоконтракты» ООО",
                warehouse: "Основной склад",
                organization: "ИП КИВАСЁВ",
                total: 24840.58,
                posted: true,
                deletionMark: false,
                pricesSet: true,
              }],
              hasMore: false,
              defaults: { warehouseId: productId, warehouse: "Основной склад", organizationId: productId, organization: "ИП КИВАСЁВ" },
            },
          });
        }
        if (job.operation === "get") {
          receiptPreviewCalls += 1;
          return route.fulfill({
            json: {
              documentId: receiptId,
              version: "v1",
              document: {
                date: "2026-12-28T12:47:10",
                number: "НФНФ-001802",
                posted: true,
                editable: true,
                operationName: "Поступление от поставщика",
                partyId: productId,
                party: "«Автоконтракты» ООО",
                contractId: productId,
                contract: "Основной договор",
                warehouseId: productId,
                warehouse: "Основной склад",
                organizationId: productId,
                organization: "ИП КИВАСЁВ",
                supplierOrderId: "",
                supplierOrder: "Несколько заказов (14)",
                customerOrderId: "",
                customerOrder: "",
                incomingNumber: "УАК19493600/1",
                incomingDate: "2026-12-28",
                comment: "",
                upd: false,
                vat: false,
                vatIncluded: true,
                vatRates: [],
                total: 24840.58,
                pricesSet: true,
                needsPrices: true,
                priceDocId,
                priceDocNumber: "НФ-00000582",
                priceDocDate: "2026-12-28T13:00:00",
                priceDocPosted: true,
                rows: [
                  { service: false, line: 1, productId, name: "Очиститель контактов 335 мл", article: "LN1728", quantity: 3, price: 315.82, discount: 0, sum: 947.46, total: 947.46, tax: 0, rate: 0 },
                ],
                files: [],
              },
            },
          });
        }
        if (job.operation === "relatedDocs") {
          return route.fulfill({
            json: {
              documentId: receiptId,
              items: [
                ...supplierOrderIds.map((ordId, idx) => ({
                  id: ordId,
                  kind: "supplierOrder",
                  title: `Заказ поставщику ${800 + idx} от 23.12.2026`,
                  date: "2026-12-23T10:00:00",
                  sum: 500 + idx * 100,
                  party: "«Автоконтракты» ООО",
                  organization: "ИП КИВАСЁВ",
                  comment: "",
                  posted: true,
                  deletionMark: false,
                  level: 0,
                  openable: true,
                  current: false,
                })),
                {
                  id: znId,
                  kind: "workOrder",
                  title: "Заказ-наряд 2564 от 22.12.2026",
                  date: "2026-12-22T10:00:00",
                  sum: 7651,
                  party: "Lifan X60",
                  organization: "ИП КИВАСЁВ",
                  comment: "",
                  posted: true,
                  deletionMark: false,
                  level: 0,
                  openable: true,
                  current: false,
                },
                {
                  id: receiptId,
                  kind: "receipt",
                  title: "Приходная накладная НФНФ-001802 (вх. УАК19493600/1) от 28.12.2026",
                  date: "2026-12-28T12:47:10",
                  sum: 24840.58,
                  party: "«Автоконтракты» ООО",
                  organization: "ИП КИВАСЁВ",
                  comment: "",
                  posted: true,
                  deletionMark: false,
                  level: 1,
                  openable: false,
                  current: true,
                },
                {
                  id: priceDocId,
                  kind: "priceSetting",
                  title: "Установка цен НФ-00000582 от 28.12.2026",
                  date: "2026-12-28T13:00:00",
                  sum: 0,
                  party: "",
                  organization: "",
                  comment: "",
                  posted: true,
                  deletionMark: false,
                  level: 2,
                  openable: true,
                  current: false,
                },
              ],
            },
          });
        }
        if (job.operation === "relatedAction") {
          return route.fulfill({
            json: {
              updated: [],
              errors: [{
                id: job.targets?.[0]?.id || supplierOrderIds[5],
                number: "НФНФ-000805",
                message: "Пометка на удаление запрещена в 1С.",
              }],
            },
          });
        }
        return route.fulfill({ json: {} });
      }

      if (mockGet[url.pathname]) return route.fulfill({ json: mockGet[url.pathname] });
      return route.fulfill({ json: {} });
    });

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.click('[data-dw-section-id="purchasing"]');
    await page.locator("#dw-section-flyout").getByText("Приходные накладные", { exact: true }).click();
    await page.locator("#receipts-function .dg-table tbody tr").first().waitFor({ state: "visible" });
    await page.locator("#receipts-function .dg-table tbody tr").first().locator("td").nth(3).dblclick();

    const form = page.locator("#receipts-function .dg-doc-form");
    await form.waitFor({ state: "visible" });
    await form.getByRole("button", { name: "Связанные документы" }).click();

    // На ПК «Связанные документы» открываются отдельной вкладкой (не модалкой)
    assert.equal(await page.locator(".dg-related-dialog[open]").count(), 0);
    const relTab = page.locator("#dw-related-host .dg-related-tab");
    await relTab.locator(".dg-related-table tbody tr").first().waitFor({ state: "visible" });

    // Отдельная активная вкладка в левой панели открытых вкладок
    const sidebarTab = page.locator('#dw-open-tabs-list .dw-open-tab[data-dw-tab-kind="related"].is-active');
    assert.equal(await sidebarTab.count(), 1);
    assert.match(await sidebarTab.textContent(), /Связанные документы/);

    // В тулбаре есть кнопка «Ещё», в подвале кнопки листания, и нигде нет «undefined» или «[object Object]»
    assert.equal(await relTab.locator(".dg-more-menu__btn").count(), 1);
    assert.equal(await relTab.locator(".dg-nav-cluster .dg-nav-btn").count(), 4);
    assert.doesNotMatch(await relTab.textContent(), /undefined|\[object Object\]/i);
    const theadHeight = await relTab.locator(".dg-related-table thead").evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(theadHeight > 20 && theadHeight <= 42, `Expected compact thead height, got ${theadHeight}`);

    if (process.env.SAVE_RELATED_SCREENSHOT) {
      await page.screenshot({ path: process.env.SAVE_RELATED_SCREENSHOT });
    }

    // Ни один заголовок колонки не обрезан (проверяем текстовый узел / внутреннюю ширину без учёта 4px вылета .dg-col-resizer)
    const clippedHeaders = await relTab.locator(".dg-related-table thead th").evaluateAll((ths) =>
      ths.filter((th) => {
        const inner = th.querySelector(".dg-th-sort-btn, .dg-th-label") || th;
        return inner.scrollWidth > inner.clientWidth + 6;
      }).map((th) => th.textContent?.trim()),
    );
    assert.deepEqual(clippedHeaders, []);

    // 14 заказов поставщику + 1 заказ-наряд + 1 приходная + 1 установка цен = 17 строк
    assert.equal(await relTab.locator(".dg-related-table tbody tr").count(), 17);
    // Коробочка только у 14 заказов поставщику + 1 приходной = 15 кнопок
    assert.equal(await relTab.locator(".dg-related-table tbody .dg-box-btn").count(), 15);
    assert.equal(await relTab.locator(`tr[data-rel-id="${znId}"] .dg-box-btn`).count(), 0);
    assert.equal(await relTab.locator(`tr[data-rel-id="${priceDocId}"] .dg-box-btn`).count(), 0);

    // 1. Наведение на коробочку 1-го заказа поставщику показывает поповер с товарами
    const firstBox = relTab.locator(`tr[data-rel-id="${supplierOrderIds[0]}"] .dg-box-btn`);
    await firstBox.hover();
    const popover = relTab.locator(".dg-goods-popover");
    await popover.locator(".dg-goods-popover__item").first().waitFor({ state: "visible" });
    assert.match(await popover.textContent(), /ART-800.*Товар заказа №800.*1 шт\./);
    assert.equal(orderPreviewCalls.get(supplierOrderIds[0]), 1);

    // 2. Переход на 2-й заказ поставщику обновляет поповер
    const secondBox = relTab.locator(`tr[data-rel-id="${supplierOrderIds[1]}"] .dg-box-btn`);
    await secondBox.click();
    await popover.locator(".dg-goods-popover__art", { hasText: "ART-801" }).waitFor({ state: "visible" });
    assert.match(await popover.textContent(), /ART-801.*Товар заказа №801.*2 шт\./);
    assert.equal(orderPreviewCalls.get(supplierOrderIds[1]), 1);

    // 3. Повторное открытие 1-го заказа поставщику берётся из кэша (0 повторных запросов)
    await popover.locator(".dg-goods-popover__close").click();
    await popover.waitFor({ state: "hidden" });
    await firstBox.click();
    await popover.locator(".dg-goods-popover__art", { hasText: "ART-800" }).waitFor({ state: "visible" });
    assert.equal(orderPreviewCalls.get(supplierOrderIds[0]), 1);

    // 4. Клик по коробочке приходной накладной показывает товары накладной (из общего goodsCache — 0 повторных запросов)
    await popover.locator(".dg-goods-popover__close").click();
    await popover.waitFor({ state: "hidden" });
    const prevReceiptCalls = receiptPreviewCalls;
    await relTab.locator(`tr[data-rel-id="${receiptId}"] .dg-box-btn`).click();
    await popover.locator(".dg-goods-popover__art", { hasText: "LN1728" }).waitFor({ state: "visible" });
    assert.match(await popover.textContent(), /LN1728.*Очиститель контактов 335 мл.*3 шт\./);
    assert.equal(receiptPreviewCalls, prevReceiptCalls);
    await popover.locator(".dg-goods-popover__close").click();

    // 5. Поиск в тулбаре локально фильтрует строки, а выделение строки активирует кнопку «Открыть»
    const openBtn = relTab.getByRole("button", { name: "Открыть", exact: true });
    assert.equal(await openBtn.isDisabled(), true);
    await relTab.locator(".dg-search__input").fill("805");
    assert.equal(await relTab.locator(".dg-related-table tbody tr").count(), 1);
    const filteredRow = relTab.locator(".dg-related-table tbody tr").first();
    await filteredRow.locator("td").nth(2).click();
    assert.equal(await openBtn.isDisabled(), false);

    // 5.5. Ошибка relatedAction в формате { id, number, message } отображается читаемым текстом, а не [object Object]
    await filteredRow.locator("td").nth(2).click({ button: "right" });
    await page.locator(".dg-ctx-menu .dg-ctx-menu__item", { hasText: "Пометить на удаление" }).click();
    const banner = relTab.locator('.dg-banner[data-tone="error"]');
    await banner.waitFor({ state: "visible" });
    const bannerText = (await banner.textContent() || "").trim();
    assert.doesNotMatch(bannerText, /\[object Object\]/);
    assert.equal(bannerText, "№ НФНФ-000805: Пометка на удаление запрещена в 1С.");

    // 6. Закрытие вкладки крестиком × возвращает к приходной накладной
    await relTab.locator(".dg-form-close-btn").click();
    assert.equal(await page.locator('#dw-open-tabs-list .dw-open-tab[data-dw-tab-kind="related"]').count(), 0);
    await form.waitFor({ state: "visible" });

    // 7. В открытой Приходной накладной в меню «Ещё ▾» есть «Обновить» и «Пометить на удаление»
    const receiptMoreBtn = form.locator(".dg-doc-toolbar .dg-more-menu__btn");
    await receiptMoreBtn.click();
    const receiptMoreList = form.locator(".dg-doc-toolbar .dg-more-menu__list:not([hidden])");
    await receiptMoreList.waitFor({ state: "visible" });
    assert.equal(await receiptMoreList.locator(".dg-more-menu__item", { hasText: "Обновить" }).count(), 1);
    assert.equal(await receiptMoreList.locator(".dg-more-menu__item.is-danger", { hasText: "Пометить на удаление" }).count(), 1);
    await page.keyboard.press("Escape");

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
