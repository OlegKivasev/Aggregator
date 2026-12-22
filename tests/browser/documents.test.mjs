import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("Приходные накладные, создание заказов и справочник в рабочей области", async () => {
  const directory = await mkdtemp(join(tmpdir(), "docs-ui-"));
  const previous = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
  });
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.TEST_BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH } : {}),
  });
  try {
    await new Promise(done => server.listen(0, "127.0.0.1", done));
    const origin = "http://127.0.0.1:" + server.address().port;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = [], calls = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    const id = "11111111-1111-4111-8111-111111111111";
    const id2 = "22222222-2222-4222-8222-222222222222";
    const znId = "33333333-3333-4333-8333-333333333333";
    const priceDocId = "44444444-4444-4444-8444-444444444444";
    const ptPurchase = "55555555-5555-4555-8555-555555555555";
    const ptRetail = "66666666-6666-4666-8666-666666666666";
    const ptRetail15 = "77777777-7777-4777-8777-777777777777";
    const vr22 = "88888888-8888-4888-8888-888888888881";
    const vrNone = "88888888-8888-4888-8888-888888888882";
    const sampleVatRates = [
      { id: vr22, name: "22%", rate: 22, calc: false, exempt: false },
      { id: vrNone, name: "Без НДС", rate: 0, calc: false, exempt: true },
    ];
    let priceDocSaved = false;
    const todayLocal = (() => {
      const d = new Date();
      return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    })();
    const doc = { editable: true, posted: true, incomingNumber: "Н-101", number: "235", date: "2026-12-11T15:40:00",
      party: "Поставщик", partyId: id, organizationId: id, warehouseId: id, contractId: id, organization: "ИП КИВАСЁВ",
      warehouse: "Основной склад (ИП КИВАСЁВ)", contract: "Основной договор", vat: false, vatIncluded: true, vatRates: sampleVatRates,
      rows: [{
        line: 1, name: "Фильтр", article: "W712", productId: id, price: 36, quantity: 4, service: false, discount: 0,
        stockOrig: 12, stockRepl: 4, hadStockBefore: true,
        buyer: "Иванов Иван", buyerOrderId: znId, buyerOrderKind: "workOrder", buyerOrderNumber: "2401", buyerOrderDate: "2026-12-10T10:00:00",
      }] };
    const doc2 = { ...doc, id: id2, number: "236", date: `${todayLocal}T15:30:00`, incomingNumber: "Н-102", posted: true, pricesSet: false, deletionMark: false, total: 200 };
    const samplePriceTypes = [
      { id: ptPurchase, name: "Закупочная цена", isPurchase: true, editable: true },
      { id: ptRetail, name: "Розничная цена", isPurchase: false, editable: false },
      { id: ptRetail15, name: "Розничная 15%", isPurchase: false, editable: false },
    ];
    const makePriceDoc = (posted, purchasePrice = 36) => ({
      number: "502",
      date: `${todayLocal}T16:00:00`,
      posted,
      editable: true,
      comment: "",
      baseReceiptId: id,
      baseReceiptTitle: "Приходная накладная 235 от 11.12.2026",
      purchasePriceTypeId: ptPurchase,
      priceTypes: samplePriceTypes,
      rows: [
        {
          productId: id,
          name: "Фильтр масляный",
          article: "W712",
          purchasePrice,
          isOrderItem: false,
          cells: [
            { typeId: ptPurchase, oldPrice: 36, price: purchasePrice },
            { typeId: ptRetail, oldPrice: 80, price: Math.round(purchasePrice * 2.2) },
            { typeId: ptRetail15, oldPrice: 40, price: Math.round(purchasePrice * 1.15) },
          ],
        },
      ],
    });
    const nativeDialogs = [];
    page.on("dialog", d => { nativeDialogs.push(d.message()); d.dismiss(); });
    const responses = {
      "/api/auth/session": { enabled: false, user: null }, "/api/repairs": { repairs: [] },
      "/api/suppliers/sessions": { sessions: [] }, "/api/applicability/api-key": { configured: false },
      "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
      "/api/nomenclature/brands": { items: [] },
      "/api/nomenclature/categories": { items: [{ id: id2, name: "Фильтры" }] },
    };
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname.startsWith("/api/nomenclature/products/")) {
        if (route.request().method() === "PATCH") {
          const patch = route.request().postDataJSON();
          return route.fulfill({ json: { id, name: patch.name, article: patch.article, brand: "", brandId: null, categoryId: patch.categoryId || null } });
        }
        return route.fulfill({ json: { id, name: "Фильтр", article: "W712", brand: "MANN", brandId: null, categoryId: id2, category: "Фильтры", stock: 3, price: 36 } });
      }
      if (url.pathname.endsWith("/documents")) {
        const job = route.request().postDataJSON();
        calls.push(job);
        const data = {
          create: { documentId: id },
          states: { version: "state-v", items: [{ id, name: "Контроль качества" }] },
          setState: { state: "Контроль качества", completed: false },
          list: {
            items: job.offset > 0 ? [doc2] : [{ ...doc, id, total: 144, posted: false, deletionMark: false }],
            hasMore: job.offset === 0,
            defaults: { warehouseId: id, warehouse: "Основной склад (ИП КИВАСЁВ)", organizationId: id, organization: "ИП КИВАСЁВ" },
          },
          get: { document: { ...doc, posted: false }, documentId: job.documentId || id, version: "first" },
          batchAction: {
            updated: (job.documentIds || []).map(docId => ({
              id: docId,
              posted: job.command === "post",
              deletionMark: job.command === "toggleDeletionMark",
            })),
            errors: [],
          },
          relatedAction: {
            updated: (job.targets || []).map(t => ({
              id: t.id,
              kind: t.kind,
              posted: job.command === "post",
              deletionMark: job.command === "toggleDeletionMark",
            })),
            errors: [],
          },
          lookup: {
            items: job.field === "partyId"
              ? [{ id, name: "«Автоконтракты» ООО", contractId: id, contract: "Основной договор" }]
              : job.field === "supplierOrderId"
                ? [{ id: znId, name: "Заказ-наряд 00НФ-000064 · С412МО797 · Клиент", orderKind: "customerOrder" }]
                : job.field === "productId" && !job.barcode
                  ? (job.query && /скоба/i.test(job.query)
                    ? []
                    : [
                      { id: id2, name: "Фильтр пустой", article: "ZERO-1", stock: 0 },
                      { id, name: "Фильтр", article: "W712", stock: 4 },
                    ])
                  : [{ id, name: "Фильтр", article: "W712", stock: 4 }],
          },
          save: {
            document: { ...doc, ...job, number: "235", posted: Boolean(job.post), pricesSet: priceDocSaved },
            documentId: id,
            version: "second",
            ...(job.customerOrderId ? { customerOrderUpdated: true, customerOrderAddedCount: (job.rows || []).length } : {}),
          },
          relatedDocs: {
            items: [
              { id: znId, kind: "workOrder", title: "Заказ-наряд 2401 от 10.12.2026", date: "2026-12-10T10:00:00", sum: 144, party: "Клиент", organization: "ИП КИВАСЁВ", comment: "", posted: true, deletionMark: false, level: 0, current: false, openable: true },
              { id, kind: "receipt", title: "Приходная накладная 235 (вх. Н-101) от 11.12.2026", date: doc.date, sum: 144, party: "Поставщик", organization: "ИП КИВАСЁВ", comment: "", posted: true, deletionMark: false, level: 1, current: true, openable: false },
              ...(priceDocSaved ? [{ id: priceDocId, kind: "priceSetting", title: "Установка цен 502 от 13.12.2026", date: `${todayLocal}T16:00:00`, sum: 0, party: "", organization: "", comment: "", posted: true, deletionMark: false, level: 2, current: false, openable: true }] : []),
            ],
          },
          pricePrepare: job.mode === "check"
            ? { needsModeChoice: true, shopCount: 1, orderCount: 1, totalCount: 2 }
            : { needsModeChoice: false, shopCount: 1, orderCount: 1, totalCount: 2, priceDocId: job.priceDocId || "", version: job.priceDocId ? "pv1" : "", priceDoc: makePriceDoc(Boolean(job.priceDocId), 36) },
          priceRecalc: {
            cells: [
              { typeId: ptPurchase, price: Number(job.purchasePrice) || 0 },
              { typeId: ptRetail, price: Math.round((Number(job.purchasePrice) || 0) * 2.2) },
              { typeId: ptRetail15, price: Math.round((Number(job.purchasePrice) || 0) * 1.15) },
            ],
          },
          priceSave: (() => {
            if (job.operation === "priceSave") priceDocSaved = Boolean(job.post);
            return { priceDocId, version: "pv2", priceDoc: makePriceDoc(Boolean(job.post), job.rows?.[0]?.purchasePrice || 50) };
          })(),
        };
        return route.fulfill({ json: data[job.operation] });
      }
      if (url.pathname.startsWith("/api/repairs/open-orders/")) {
        return route.fulfill({ json: { card: { documentId: id, date: doc.date, number: "555", status: "Открыт" },
          documentType: "order", canEditPermanent: true, canChangeStatus: true, statusSource: "oneC", hasOneCUser: true, drafts: [],
          details: { customer: "Клиент", contract: "Договор", vat: true, vatRate: 20, vatIncluded: true, goods: [{
            name: "Ремень", lineNumber: 1, productId: id, quantity: 1, price: 120, tax: 20, rate: 20, total: 120,
            original: 0, replacement: 0, discountAmount: 0, discountPercent: 0, priceFromSupplierOrder: true }], work: [], total: 120, paidAmount: 0 } } });
      }
      if (url.pathname.endsWith("/apply")) {
        calls.push(route.request().postDataJSON());
        return route.fulfill({ json: { posted: true, drafts: [] } });
      }
      if (url.pathname.includes("catalog")) return route.fulfill({ json: { items: [] } });
      await route.fulfill({ json: responses[url.pathname] ?? { articles: [], brandCounts: [], hasMore: false } });
    });
    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.click('[data-dw-section-id="purchasing"]');
    await page.locator("#dw-section-flyout").getByText("Приходные накладные", { exact: true }).click();
    const form = page.locator("#receipts-function");
    await form.locator("tbody tr").first().waitFor();
    // Default 7-day period filter + auto-load infinite scroll without "Показать ещё" button
    assert.ok(calls[0].operation === "list" && calls[0].from && calls[0].to);
    assert.equal(await form.locator('[data-dg-preset="week"].is-active').count(), 1);
    assert.equal(await form.getByRole("button", { name: "Показать ещё" }).count(), 0);
    await form.locator("tbody tr").nth(1).waitFor();
    assert.equal(calls.filter(x => x.operation === "list").length, 2);
    // Past day shows DD.MM.YYYY, today shows HH:MM like in 1C; posted receipt without prices shows amber "Нет цен" badge
    assert.equal(await form.locator("tbody tr").nth(0).locator('[data-dg-cell="date"]').textContent(), "11.12.2026");
    assert.equal(await form.locator("tbody tr").nth(1).locator('[data-dg-cell="date"]').textContent(), "15:30");
    assert.equal(await form.locator("tbody tr").nth(1).locator(".dg-price-warn-badge").textContent(), "Нет цен");
    // Warehouse box icon quick goods preview (cached on repeat click, does not open editor)
    await form.locator("tbody tr").first().locator(".dg-box-btn").click();
    await form.locator(".dg-goods-popover__item").first().waitFor();
    assert.match(await form.locator(".dg-goods-popover").textContent(), /W712.*Фильтр.*4 шт\./);
    assert.equal(await form.locator(".dg-doc-form").count(), 0);
    const getsAfterPeek = calls.filter(x => x.operation === "get").length;
    await form.locator(".dg-goods-popover__close").click();
    await form.locator("tbody tr").first().locator(".dg-box-btn").click();
    await form.locator(".dg-goods-popover__item").first().waitFor();
    assert.equal(calls.filter(x => x.operation === "get").length, getsAfterPeek);
    await form.locator(".dg-goods-popover__close").click();
    // Right-click context menu on row -> Провести via batchAction
    await form.locator("tbody tr").first().locator("td").nth(3).click({ button: "right" });
    await form.locator(".dg-ctx-menu").getByText("Провести", { exact: true }).click();
    await form.getByText("Накладная проведена.").waitFor();
    assert.equal(calls.at(-1).operation, "batchAction");
    assert.equal(calls.at(-1).command, "post");
    // List navigation cluster (End / Start)
    await form.getByRole("button", { name: "В конец списка" }).click();
    assert.equal(await form.locator("tbody tr").nth(1).evaluate(el => el.classList.contains("is-selected")), true);
    await form.getByRole("button", { name: "В начало списка" }).click();
    assert.equal(await form.locator("tbody tr").first().evaluate(el => el.classList.contains("is-selected")), true);
    // Single click selects the row without opening the receipt; double click opens the editor
    const firstCell = form.locator("tbody tr").first().locator("td").nth(3);
    await firstCell.click();
    assert.equal(await form.locator(".dg-doc-form").count(), 0);
    assert.equal(await form.locator("tbody tr.is-selected").count(), 1);
    await firstCell.dblclick();
    await form.locator('.dg-table--editor tbody tr[data-dg-row]').first().waitFor();
    // 1C spreadsheet style: resting rows have ZERO visible <input> boxes inside the table!
    assert.equal(await form.locator(".dg-table--editor tbody input").count(), 0);
    // Separate tab created under Приходные накладные [2], no "Сканер готов" pill, mobile camera scan hidden on desktop
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="receipts"] .dw-open-tab__count').textContent(), "2");
    assert.equal(await form.locator(".dg-scanner-pill").count(), 0);
    assert.equal(await form.locator(".dg-mobile-scan-btn").isHidden(), true);
    // Скидка, % column is hidden when no row has a discount; VAT columns hidden when НДС is not set; Остаток О/З + pink stock highlight + clickable buyer link visible!
    assert.equal(await form.locator(".dg-table--editor thead th", { hasText: "Скидка" }).count(), 0);
    assert.equal(await form.locator(".dg-table--editor thead th", { hasText: "% НДС" }).count(), 0);
    assert.equal(await form.locator(".dg-table--editor thead th", { hasText: "Остаток" }).count(), 1);
    assert.equal((await form.locator(".dg-table--editor tbody tr[data-dg-row] .dg-ed-stock-o").first().textContent()).trim(), "12");
    assert.equal((await form.locator(".dg-table--editor tbody tr[data-dg-row] .dg-ed-stock-z").first().textContent()).trim(), "4");
    assert.equal(await form.locator(".dg-table--editor tbody tr[data-dg-row].is-had-stock").count(), 1);
    const pinkBg = await form.locator(".dg-table--editor tbody tr[data-dg-row].is-had-stock td").first().evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(pinkBg, "rgb(255, 224, 224)");
    assert.equal((await form.locator(".dg-buyer-order-link").first().textContent()).trim(), "Иванов Иван");
    // Toggling VAT link "без НДС" -> "НДС в сумме" shows % НДС, Сумма НДС, Всего columns; toggling back hides them
    await form.locator(".dg-vat-toggle-link").click();
    await form.locator(".dg-vat-menu").getByText("НДС в сумме", { exact: true }).click();
    assert.equal(await form.locator(".dg-table--editor thead th", { hasText: "% НДС" }).count(), 1);
    assert.equal(await form.locator(".dg-table--editor thead th", { hasText: "Сумма НДС" }).count(), 1);
    assert.equal(await form.locator(".dg-table--editor thead th", { hasText: "Всего" }).count(), 1);
    await form.locator(".dg-vat-toggle-link").click();
    await form.locator(".dg-vat-menu").getByText("Без НДС", { exact: true }).click();
    assert.equal(await form.locator(".dg-table--editor thead th", { hasText: "% НДС" }).count(), 0);
    const editCell = async (rowLoc, key, value) => {
      await rowLoc.locator(`td[data-dg-edit-cell="${key}"]`).dblclick();
      const inp = rowLoc.locator(`td[data-dg-edit-cell="${key}"] input`);
      await inp.waitFor();
      await inp.fill(value);
      await inp.press("Enter");
    };
    const firstRow = form.locator(".dg-table--editor tbody tr[data-dg-row]").first();
    await editCell(firstRow, "quantity", "5");
    await editCell(firstRow, "sum", "500");
    assert.equal((await firstRow.locator('td[data-dg-edit-cell="price"]').textContent()).replace(/\s/g, " "), "100,00");
    // Double-clicking Наименование opens inline product picker showing stock badges & in-stock items FIRST; Escape restores cleanly
    await firstRow.locator('td[data-dg-edit-cell="name"]').dblclick();
    await firstRow.locator('td[data-dg-edit-cell="name"] input').waitFor();
    await firstRow.locator(".dg-picker-option").first().waitFor();
    assert.match(await firstRow.locator(".dg-picker-option").first().textContent(), /Фильтр.*W712.*Ост\.: 4/);
    assert.match(await firstRow.locator(".dg-picker-option").nth(1).textContent(), /Фильтр пустой.*Нет/);
    assert.equal(await firstRow.locator('[data-dg-picker-create-product="true"]').isVisible(), true);
    // Searching a missing product shows "Ничего не найдено" + unified "+ Создать товар «…» в 1С" button!
    await firstRow.locator('td[data-dg-edit-cell="name"] input').fill("Скоба под саморез");
    await firstRow.locator(".dg-picker-empty").waitFor();
    assert.match(await firstRow.locator('[data-dg-picker-create-product="true"]').textContent(), /\+ Создать товар «Скоба под саморез» в 1С/);
    await page.keyboard.press("Escape");
    assert.equal(await firstRow.locator('td[data-dg-edit-cell="name"] input').count(), 0);
    // Clicking open-card icon opens Product Card as a workspace tab; closing it and returning to receipt tab works cleanly
    await firstRow.locator(".dg-ed-open-card").click();
    await page.locator("dialog.product-card[open]").waitFor();
    await page.keyboard.press("Alt+w");
    await page.locator("dialog.product-card[open]").waitFor({ state: "detached" });
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="receipts"] .dw-open-tab__main').click();
    await page.mouse.move(700, 10);
    await page.locator("#dw-tab-group-popover").waitFor({ state: "hidden" }).catch(() => {});
    await form.locator(".dg-table--editor tbody tr[data-dg-row]").first().waitFor();
    // Right-click menu on goods row: Скопировать, Переместить вверх/вниз, Переименовать (F2), Удалить + Click/Ctrl+Click selection with amber highlight
    await form.locator(".dg-table--editor tbody tr[data-dg-row]").first().locator("td").first().click();
    await page.mouse.move(0, 0);
    const selBg = await form.locator(".dg-table--editor tbody tr[data-dg-row].is-selected td").first().evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(selBg, "rgb(253, 230, 138)");
    await form.locator(".dg-table--editor tbody tr[data-dg-row]").first().click({ button: "right" });
    await form.locator(".dg-ctx-menu").getByText("Скопировать", { exact: true }).click();
    assert.equal(await form.locator(".dg-table--editor tbody tr[data-dg-row]").count(), 2);
    // Ctrl+Click selects both rows
    await form.locator(".dg-table--editor tbody tr[data-dg-row]").first().locator("td").first().click({ modifiers: ["Control"] });
    assert.equal(await form.locator(".dg-table--editor tbody tr[data-dg-row].is-selected").count(), 2);
    // Change second row price to 200 and move it up -> first row should now have price 200,00
    await editCell(form.locator(".dg-table--editor tbody tr[data-dg-row]").nth(1), "price", "200");
    await form.locator(".dg-table--editor tbody tr[data-dg-row]").nth(1).locator("td").first().click();
    await form.locator(".dg-table--editor tbody tr[data-dg-row]").nth(1).click({ button: "right" });
    await form.locator(".dg-ctx-menu").getByText("Переместить вверх", { exact: true }).click();
    assert.equal((await form.locator(".dg-table--editor tbody tr[data-dg-row]").first().locator('td[data-dg-edit-cell="price"]').textContent()).replace(/\s/g, " "), "200,00");
    // Delete the moved duplicate row via context menu
    await form.locator(".dg-table--editor tbody tr[data-dg-row]").first().click({ button: "right" });
    await form.locator(".dg-ctx-menu").getByText("Удалить", { exact: true }).click();
    assert.equal(await form.locator(".dg-table--editor tbody tr[data-dg-row]").count(), 1);
    // F2 quick rename dialog on selected goods row updates name/article in-place
    await form.locator(".dg-table--editor tbody tr[data-dg-row]").first().locator("td").first().click();
    await page.keyboard.press("F2");
    await page.locator("#nomenclature-quick-edit-dialog[open]").waitFor();
    await page.locator("#nqe-name").fill("Фильтр масляный");
    await page.locator("#nqe-submit").click();
    await page.locator("#nomenclature-quick-edit-dialog[open]").waitFor({ state: "detached" });
    assert.equal(await form.locator(".dg-ed-name-text").first().textContent(), "Фильтр масляный");
    await page.locator(".cart-toast:not([hidden]) .cart-toast__close").click().catch(() => {});
    // Unsaved changes close button (×) shows styled in-app dialog (NOT native browser confirm)
    await form.locator(".dg-doc-close-btn").click();
    await page.locator(".dg-confirm-dialog[open]").waitFor();
    assert.equal(nativeDialogs.length, 0);
    await page.locator(".dg-confirm-dialog").getByRole("button", { name: "Остаться" }).click();
    await page.locator(".dg-confirm-dialog[open]").waitFor({ state: "detached" });
    // Unified UI Kit table toolbar: Добавить + Копировать/Вставить are on the LEFT with equal 30px height, search is on the RIGHT
    const receiptToolbarCheck = await form.evaluate((el) => {
      const bar = el.querySelector(".dg-panel-toolbar");
      const addBtn = bar.querySelector(".dg-doc-add-btn");
      const copyBtn = bar.querySelector('button[aria-label="Копировать строки"]');
      const pasteBtn = bar.querySelector('button[aria-label="Вставить строки"]');
      const searchEl = bar.querySelector(".dg-search");
      const a = addBtn.getBoundingClientRect();
      const c = copyBtn.getBoundingClientRect();
      const p = pasteBtn.getBoundingClientRect();
      const s = searchEl.getBoundingClientRect();
      return {
        heights: [Math.round(a.height), Math.round(c.height), Math.round(p.height)],
        actionsLeftOfSearch: a.right < s.left && c.right < s.left && p.right < s.left,
      };
    });
    assert.deepEqual(receiptToolbarCheck.heights, [30, 30, 30], "Receipt table toolbar buttons must share uniform 30px height");
    assert.equal(receiptToolbarCheck.actionsLeftOfSearch, true, "Add/Copy/Paste buttons must sit on the left side of the table");
    // + Добавить товар inserts inline picker row inside table; no × button — delete via ПКМ even inside input
    await form.getByRole("button", { name: "+ Добавить товар" }).click();
    await form.locator(".dg-inline-add-row input").waitFor();
    assert.equal(await form.locator(".dg-row-remove").count(), 0, "PC receipt table must not render × delete buttons");
    await form.locator(".dg-inline-add-row input").click({ button: "right" });
    await form.locator(".dg-ctx-menu:not([hidden])").getByRole("menuitem", { name: /Удалить строку/ }).click();
    assert.equal(await form.locator(".dg-inline-add-row").count(), 0);
    // Empty "Услуги (0)" tab is hidden until user clicks "+ Добавить услугу"
    assert.equal(await form.locator(".dg-tab", { hasText: "Услуги" }).count(), 0);
    await form.getByRole("button", { name: "+ Добавить услугу" }).click();
    await form.locator(".dg-tab", { hasText: "Услуги (0)" }).waitFor();
    await form.locator(".dg-tab", { hasText: "Товары (1)" }).click();
    assert.equal((await form.locator('.dg-table--editor tbody tr[data-dg-row]').first().locator('td[data-dg-edit-cell="quantity"]').textContent()).trim(), "5");
    // 1C Copy & Paste toolbar buttons share clipboard (aggregator_order_clipboard_v1) across receipts & orders
    await form.locator(".dg-table--editor tbody tr[data-dg-row]").first().locator("td").first().click();
    await form.getByRole("button", { name: "Копировать строки" }).click();
    assert.equal(await form.locator(".dg-clip-badge").textContent(), "1");
    await form.getByRole("button", { name: "Вставить строки" }).click();
    assert.equal(await form.locator(".dg-table--editor tbody tr[data-dg-row]").count(), 2);
    // Remove pasted row via ПКМ so count is back to 1 before saving
    await form.locator(".dg-table--editor tbody tr[data-dg-row]").nth(1).click({ button: "right" });
    await form.locator(".dg-ctx-menu:not([hidden])").getByRole("menuitem", { name: /Удалить/ }).click();
    assert.equal(await form.locator(".dg-table--editor tbody tr[data-dg-row]").count(), 1);
    await form.getByText("Записать", { exact: true }).click();
    await form.getByText("Записано в 1С").waitFor();
    assert.equal(calls.at(-1).version, "first");
    assert.equal(calls.at(-1).rows[0].quantity, 5);
    // Post receipt -> amber "Цены по этой приходной накладной ещё не установлены" alert appears + Related Docs modal works + Create on Basis -> Установка цен
    await form.getByText("Провести", { exact: true }).click();
    await form.locator(".dg-price-alert").waitFor({ state: "visible" });
    assert.match(await form.locator(".dg-price-alert").textContent(), /Цены по этой приходной накладной ещё не установлены/);
    // Related documents tree dialog: click selects row, ПКМ menu executes relatedAction (Отмена проведения)
    await form.getByRole("button", { name: "Связанные документы" }).click();
    await page.locator(".dg-related-dialog[open] .dg-related-table tbody tr").first().waitFor();
    assert.equal(await page.locator(".dg-related-dialog .dg-related-table tbody tr").count(), 2);
    await page.locator(".dg-related-dialog .dg-related-table tbody tr").first().click({ button: "right" });
    await page.locator(".dg-related-dialog .dg-ctx-menu").getByText("Отмена проведения", { exact: true }).click();
    await page.locator(".dg-related-dialog .dg-banner", { hasText: "Проведение отменено." }).waitFor();
    assert.equal(calls.at(-1).operation, "relatedAction");
    assert.equal(calls.at(-1).command, "unpost");
    await page.locator(".dg-related-dialog footer").getByRole("button", { name: "Закрыть", exact: true }).click();
    await page.locator(".dg-related-dialog[open]").waitFor({ state: "detached" });
    // Создать на основании ▾ -> Установка цен -> asks mode choice (Только товары в магазине vs Все товары) -> opens Установка цен tab
    await form.getByText("Создать на основании", { exact: true }).click();
    await form.locator(".dg-dropdown__menu").getByText("Установка цен", { exact: true }).click();
    await page.locator(".dg-price-mode-dialog[open]").waitFor();
    await page.locator(".dg-price-mode-dialog").getByRole("button", { name: /Только товары в магазине/ }).click();
    await form.locator(".dg-price-table tbody tr").first().waitFor();
    assert.equal(await form.locator(".dg-price-th-group").count(), 3);
    // "Старая" column is visible for every price type group
    assert.equal(await form.locator(".dg-price-th-old").count(), 3);
    // Double-click-to-edit "% изм." on retail price updates Цена новая & marks manual override
    await form.locator(`.dg-price-table td[data-dg-price-pct="${ptRetail}"]`).first().dblclick();
    const pctInp = form.locator(`.dg-price-table td[data-dg-price-pct="${ptRetail}"] input`).first();
    await pctInp.waitFor();
    await pctInp.fill("25");
    await pctInp.press("Enter");
    assert.equal((await form.locator(`.dg-price-table td[data-dg-price-input="${ptRetail}"]`).first().textContent()).replace(/\s/g, " ").trim(), "100,00");
    // "Порядок колонок" dialog reorders price type columns
    await form.locator(".dg-price-doc").getByRole("button", { name: "Порядок колонок" }).click();
    await page.locator(".dg-col-order-dialog[open]").waitFor();
    await page.locator(".dg-col-order-dialog .dg-col-order-item").nth(2).click();
    await page.locator(".dg-col-order-dialog").getByTitle("Переместить выше").click();
    await page.locator(".dg-col-order-dialog").getByRole("button", { name: "ОК", exact: true }).click();
    await page.locator(".dg-col-order-dialog[open]").waitFor({ state: "detached" });
    assert.equal((await form.locator(".dg-price-th-group").nth(1).textContent()).trim(), "Розничная 15%");
    // Double-click-to-edit Закупочная цена triggers priceRecalc and updates untouched dependent Розничная 15% while preserving manual Розничная цена
    await form.locator('.dg-price-table td[data-dg-price-input="purchase"]').first().dblclick();
    const pInp = form.locator('.dg-price-table td[data-dg-price-input="purchase"] input').first();
    await pInp.waitFor();
    await pInp.fill("50");
    await pInp.press("Enter");
    await page.waitForFunction(() => {
      const cells = [...document.querySelectorAll("#receipts-function .dg-price-table tbody tr td.dg-price-val")];
      return cells.some(td => td.textContent.replace(/\s/g, " ").trim() === "57,00");
    });
    assert.equal(calls.some(c => c.operation === "priceRecalc" && c.purchasePrice === 50), true);
    // Провести и закрыть posts Установка цен with manual retail override & clears amber alert on the parent receipt tab!
    await form.locator(".dg-price-doc").getByText("Провести и закрыть", { exact: true }).click();
    await form.locator(".dg-price-doc").waitFor({ state: "detached" });
    const psCall = calls.find(c => c.operation === "priceSave");
    assert.equal(psCall?.post, true);
    assert.equal(psCall?.rows?.[0]?.purchasePrice, 50);
    assert.equal(psCall?.rows?.[0]?.cells?.[0]?.typeId, ptRetail);
    assert.equal(psCall?.rows?.[0]?.cells?.[0]?.price, 100);
    // Switch back to receipt tab #235 and verify amber alert is gone & green status chip is visible
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="receipts"]').hover();
    await page.locator('#dw-tab-group-popover').getByText(/Приходная № 235/).click();
    await form.locator(".dg-price-status-chip.is-posted").waitFor({ state: "visible" });
    assert.equal(await form.locator(".dg-price-alert").isHidden(), true);
    assert.match(await form.locator(".dg-price-status-chip").textContent(), /Цены установлены · № 502/);
    // ← К списку keeps receipt tab open in desktop workspace; × closes it
    await form.getByText("← К списку").click();
    await form.locator("tbody tr").first().waitFor();
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="receipts"] .dw-open-tab__count').textContent(), "2");
    // Create new receipt: required Поставщик & Договор marked with 1C red dotted underline until filled; Склад & Организация auto-filled & hidden; Заказ picks З-Н by car plate; HID scanner adds item with required Цена underline
    await form.getByText("Создать", { exact: true }).click();
    assert.equal(await form.locator(".dg-doc-extra-fields").isHidden(), true);
    assert.equal(await form.locator(".dg-doc-header .doc-picker.dg-required-empty").count(), 2);
    await form.getByText("Поставщик", { exact: true }).locator("..").locator("input").click();
    await form.locator(".doc-choices:visible button").first().click();
    assert.equal(await form.getByText("Договор", { exact: true }).locator("..").locator("input").inputValue(), "Основной договор");
    assert.equal(await form.locator(".dg-doc-header .doc-picker.dg-required-empty").count(), 0);
    const orderInput = form.getByPlaceholder(/Номер машины/);
    await orderInput.fill("С412МО");
    await form.locator(".doc-choices:visible button").first().click();
    // HID scanner burst #1 (F7 + barcode + Enter) inside open receipt
    await form.locator(".dg-doc-title").click();
    await page.keyboard.press("F7");
    for (const ch of "1234567890123") await page.keyboard.press(ch);
    await page.keyboard.press("Enter");
    await form.locator('.dg-table--editor tbody tr[data-dg-row]').first().waitFor();
    assert.equal((await form.locator('.dg-table--editor tbody tr[data-dg-row]').first().locator('td[data-dg-edit-cell="quantity"]').textContent()).trim(), "1");
    assert.equal(await form.locator('.dg-table--editor tbody tr[data-dg-row]').first().locator('td[data-dg-edit-cell="price"].dg-cell-required').count(), 1);
    // User double-clicks Цена, types 56, and LEAVES cursor inside active Цена input, then scans barcode #2 -> Цена MUST stay 56 (and no longer required-empty) and qty MUST become 2!
    await form.locator('.dg-table--editor tbody tr[data-dg-row]').first().locator('td[data-dg-edit-cell="price"]').dblclick();
    await form.locator('.dg-table--editor tbody tr[data-dg-row]').first().locator('td[data-dg-edit-cell="price"] input').fill("56");
    await page.keyboard.press("F7");
    for (const ch of "1234567890123") await page.keyboard.press(ch);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector('#receipts-function td[data-dg-edit-cell="quantity"]')?.textContent?.trim() === "2");
    assert.equal((await form.locator('.dg-table--editor tbody tr[data-dg-row]').first().locator('td[data-dg-edit-cell="price"]').textContent()).replace(/\s/g, " "), "56,00");
    assert.equal(await form.locator('.dg-table--editor tbody tr[data-dg-row]').first().locator('td[data-dg-edit-cell="price"].dg-cell-required').count(), 0);
    await form.getByText("Провести", { exact: true }).click();
    await form.getByText(/Проведено в 1С · В заказ-наряд добавлено поз\.: 1/).waitFor();
    assert.equal(calls.at(-1).post, true);
    assert.equal(calls.at(-1).documentId, "");
    assert.equal(calls.at(-1).customerOrderId, znId);
    assert.equal(calls.at(-1).rows[0].quantity, 2);
    assert.equal(calls.at(-1).rows[0].price, 56);
    assert.equal(calls.at(-2).barcode, true);
    // Verify mobile camera scanner icon is visible on mobile viewport (390x844, touch)
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const mPage = await mobileCtx.newPage();
      await mPage.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        if (url.pathname.endsWith("/documents")) {
          const job = route.request().postDataJSON();
          return route.fulfill({ json: job.operation === "list" ? { items: [], hasMore: false, defaults: { warehouseId: id, warehouse: "Склад", organizationId: id, organization: "Орг" } } : {} });
        }
        return route.fulfill({ json: responses[url.pathname] ?? { items: [], articles: [], brandCounts: [], hasMore: false } });
      });
      await mPage.goto(origin);
      await mPage.waitForFunction(() => window.aggregatorAuthState?.ready);
      await mPage.evaluate(() => document.querySelector("#receipts-function-tab")?.click());
      await mPage.locator("#receipts-function").getByText("Создать", { exact: true }).click();
      await mPage.locator("#receipts-function .dg-mobile-scan-btn").waitFor({ state: "visible" });
      assert.equal(await mPage.locator("#receipts-function .dg-mobile-scan-btn").isVisible(), true);
    } finally {
      await mobileCtx.close();
    }
    await page.click("#settings-toggle");
    await page.click("#settings-tab-directories");
    await page.click('[data-directory="brands"]');
    await page.waitForSelector("#brands-function");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.evaluate(() => document.querySelector("#repairs-function-tab").click());
    await page.locator("#repairs-pc-mount .dg-repairs-create-btn").click();
    await page.getByText("Новый заказ-наряд", { exact: true }).waitFor();
    const popup = page.locator(".doc-popup");
    for (const input of await popup.locator("input[type=search]").all()) {
      await input.click();
      await popup.locator(".doc-choices:visible button").first().click();
    }
    await popup.getByText("Записать и открыть").click();
    const order = page.locator(".repair-order[open]").first();
    await order.getByText("НДС", { exact: true }).first().waitFor();
    const blueCellBg = await order.locator("td.order-supplier-price-cell").first().evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(blueCellBg, "rgb(204, 238, 255)");
    await order.locator('[aria-label="Не учитывать"]').first().click();
    await order.locator(".order-panel-toolbar__add").first().click();
    await order.locator("[data-order-row-search]").fill("Временный фильтр");
    await order.locator("[data-order-temporary]").click();
    assert.equal(await order.locator('[aria-label="Не списывать"]:disabled:checked').count(), 1);
    const tempRowStyle = await order.locator("tr.order-inline-row.is-temporary td").first().evaluate((el) => ({
      bg: getComputedStyle(el).backgroundColor,
      color: getComputedStyle(el).color,
    }));
    assert.equal(tempRowStyle.bg, "rgb(237, 230, 255)");
    assert.equal(tempRowStyle.color, "rgb(76, 45, 120)");
    await order.locator('[data-order-pc-save="post"]').click();
    await order.locator('.dg-ro-banner[data-tone="success"]').waitFor();
    const patch = calls.at(-1);
    assert.equal(patch.addItems[0].temporaryName, "Временный фильтр");
    assert.equal(patch.addItems[0].noWriteOff, true);
    assert.equal(patch.updateItems[0].noAccounting, true);
    // Status on PC is changed directly from the unified UI Kit header "Состояние" dropdown (no native <select> or separate "Изменить статус" button)
    assert.equal(await order.locator(".dg-ro-toolbar").getByText("Изменить статус").count(), 0);
    assert.equal(await order.locator(".dg-ro-header select").count(), 0);
    const statusSel = order.locator('.dg-ro-header [data-ro-field="status"]');
    await statusSel.click();
    const statusOpt = order.locator(`.dg-ro-header .dg-select-menu [role="option"][data-value="${id}"]`);
    await statusOpt.waitFor({ state: "visible" });
    await statusOpt.click();
    await order.waitFor({ state: "hidden" });
    assert.equal(calls.at(-1).operation, "setState");
    assert.equal(calls.at(-1).version, "state-v");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    if (previous === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
