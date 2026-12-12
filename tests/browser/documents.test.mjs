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
  const browser = await chromium.launch({ headless: true });
  try {
    await new Promise(done => server.listen(0, "127.0.0.1", done));
    const origin = "http://127.0.0.1:" + server.address().port;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = [], calls = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    const id = "11111111-1111-4111-8111-111111111111";
    const doc = { editable: true, incomingNumber: "Н-101", number: "235", date: "2026-12-11T15:40:00",
      party: "Поставщик", partyId: id, organizationId: id, warehouseId: id, contractId: id, organization: "ООО",
      warehouse: "Склад", contract: "Договор", rows: [{ line: 1, name: "Фильтр", productId: id, price: 36, quantity: 4, service: false, discount: 0 }] };
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const responses = {
        "/api/auth/session": { enabled: false, user: null }, "/api/repairs": { repairs: [] },
        "/api/suppliers/sessions": { sessions: [] }, "/api/applicability/api-key": { configured: false },
        "/api/applicability/proxies": { persistent: false, proxies: [], activeRouteId: null, directUsage: {}, usage: {} },
        "/api/nomenclature/brands": { items: [] },
      };
      if (url.pathname.endsWith("/documents")) {
        const job = route.request().postDataJSON();
        calls.push(job);
        const data = {
          create: { documentId: id },
          states: { version: "state-v", items: [{ id, name: "Контроль качества" }] },
          setState: { state: "Контроль качества", completed: false },
          list: { items: [{ ...doc, id, total: 144 }] }, get: { document: doc, documentId: id, version: "first" },
          lookup: { items: [{ id, name: "Фильтр" }] },
          save: { document: { ...doc, ...job, number: "235" }, documentId: id, version: "second" },
        };
        return route.fulfill({ json: data[job.operation] });
      }
      if (url.pathname.startsWith("/api/repairs/open-orders/")) {
        return route.fulfill({ json: { card: { documentId: id, date: doc.date, number: "555", status: "Открыт" },
          documentType: "order", canEditPermanent: true, canChangeStatus: true, statusSource: "oneC", hasOneCUser: true, drafts: [],
          details: { customer: "Клиент", contract: "Договор", vat: true, vatRate: 20, vatIncluded: true, goods: [{
            name: "Ремень", lineNumber: 1, productId: id, quantity: 1, price: 120, tax: 20, rate: 20, total: 120,
            original: 0, replacement: 0, discountAmount: 0, discountPercent: 0 }], work: [], total: 120, paidAmount: 0 } } });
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
    await form.locator("tbody tr").click();
    await form.getByLabel("Количество").fill("5");
    await form.getByText("Услуги (0)").click();
    await form.getByText("Товары (1)").click();
    assert.equal(await form.getByLabel("Количество").inputValue(), "5");
    assert.deepEqual(calls.map(x => x.operation), ["list","get"]);
    await form.getByText("Записать", { exact: true }).click();
    await form.getByText("Записано в 1С").waitFor();
    assert.equal(calls.at(-1).version, "first");
    assert.equal(calls.at(-1).rows[0].quantity, 5);
    await form.getByText("← К списку").click();
    await form.locator("tbody tr").waitFor();
    await form.getByText("Создать", { exact: true }).click();
    for (const name of ["Поставщик", "Договор", "Организация", "Склад"]) {
      await form.getByText(name, { exact: true }).locator("..").locator("input").click();
      await form.locator(".doc-choices:visible button").first().click();
    }
    await form.getByPlaceholder(/Добавить товар/).fill("1234567890123");
    await form.getByPlaceholder(/Добавить товар/).press("Enter");
    await form.getByLabel("Цена").fill("56");
    await form.getByText("Провести", { exact: true }).click();
    await form.getByText("Записано в 1С").waitFor();
    assert.equal(calls.at(-1).post, true);
    assert.equal(calls.at(-1).documentId, "");
    assert.equal(calls.at(-2).barcode, true);
    await page.click("#settings-toggle");
    await page.click("#settings-tab-directories");
    await page.click('[data-directory="brands"]');
    await page.waitForSelector("#brands-function");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.evaluate(() => document.querySelector("#repairs-function-tab").click());
    await page.click("#create-order");
    await page.getByText("Новый заказ-наряд", { exact: true }).waitFor();
    await page.locator(".doc-popup").getByText("Закрыть").click();
    await page.click('[data-repairs-mode="orders"]');
    await page.click("#create-order");
    await page.getByText("Новый заказ покупателя", { exact: true }).waitFor();
    const popup = page.locator(".doc-popup");
    for (const input of await popup.locator("input[type=search]").all()) {
      await input.click();
      await popup.locator(".doc-choices:visible button").first().click();
    }
    await popup.getByText("Записать и открыть").click();
    const order = page.locator(".repair-order[open]").first();
    await order.getByText("НДС", { exact: true }).first().waitFor();
    await order.locator('[aria-label="Не учитывать"]').first().click();
    await order.locator(".order-panel-toolbar__add").first().click();
    await order.locator("[data-order-row-search]").fill("Временный фильтр");
    await order.locator("[data-order-temporary]").click();
    assert.equal(await order.locator('[aria-label="Не списывать"]:disabled:checked').count(), 1);
    await order.locator("[data-order-save-btn]").click();
    await order.locator(".order-save-bar__feedback--success").waitFor();
    const patch = calls.at(-1);
    assert.equal(patch.addItems[0].temporaryName, "Временный фильтр");
    assert.equal(patch.addItems[0].noWriteOff, true);
    assert.equal(patch.updateItems[0].noAccounting, true);
    await order.getByText("Изменить статус").click();
    await popup.locator("select").selectOption(id);
    await popup.getByText("Применить").click();
    await popup.waitFor({ state: "hidden" });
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
