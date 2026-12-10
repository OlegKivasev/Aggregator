import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const path = "/api/purchasing/supplier-orders";
const integration = "/api/integration/1c/nomenclature";
const password = "test-password";

const orderSummary = {
  id: randomUUID(),
  number: "НФНФ-000747",
  date: "2026-12-09T11:20:00",
  supplier: "«Лукойл-Партнёр» ООО",
  buyer: "«НИВА» ООО",
  amount: 21819.92,
  currency: "643",
};

const sampleProducts = [
  {
    lineNumber: 1,
    productId: randomUUID(),
    name: "Масло моторное синтетическое GENESIS ARMORTECH DX1 5W-30 (1л) | LUKOIL",
    article: "3173878",
    quantity: 2,
    stock: 0,
    receipt: "Не пришёл",
    price: 763.29,
    amount: 1526.58,
    returnDays: 14,
    expectedDate: "2026-12-10",
  },
  {
    lineNumber: 2,
    productId: randomUUID(),
    name: "Масло моторное синтетическое GENESIS ARMORTECH CN 5W-40 (4л) | LUKOIL",
    article: "2405226",
    quantity: 2,
    stock: 0,
    receipt: "Не пришёл",
    price: 2464.0,
    amount: 4928.0,
    returnDays: 14,
    expectedDate: "2026-12-10",
  },
  {
    lineNumber: 3,
    productId: randomUUID(),
    name: "Масло моторное синтетическое GENESIS ARMORTECH CN 5W-40 (1л) | LUKOIL",
    article: "2405224",
    quantity: 2,
    stock: 0,
    receipt: "Пришёл",
    price: 755.0,
    amount: 1510.0,
    returnDays: 14,
    expectedDate: "2026-12-10",
  },
  {
    lineNumber: 4,
    productId: randomUUID(),
    name: "Масло моторное синтетическое GENESIS ARMORTECH DPF/GPF 5W-40 (4л) | LUKOIL",
    article: "2359762",
    quantity: 2,
    stock: 0,
    receipt: "Не пришёл",
    price: 2458.55,
    amount: 4917.1,
    returnDays: 14,
    expectedDate: "2026-12-10",
  },
  {
    lineNumber: 5,
    productId: randomUUID(),
    name: "Масло моторное синтетическое GENESIS ARMORTECH DPF/GPF 5W-30 (4л) | LUKOIL",
    article: "2359717",
    quantity: 2,
    stock: 0,
    receipt: "Не пришёл",
    price: 2200.0,
    amount: 4400.0,
    returnDays: 14,
    expectedDate: "2026-12-10",
  },
  {
    lineNumber: 6,
    productId: randomUUID(),
    name: "Масло моторное синтетическое GENESIS ARMORTECH DPF/GPF 5W-30 (1л) | LUKOIL",
    article: "2359703",
    quantity: 2,
    stock: 0,
    receipt: "Не пришёл",
    price: 800.37,
    amount: 1600.74,
    returnDays: 14,
    expectedDate: "2026-12-10",
  },
  {
    lineNumber: 7,
    productId: randomUUID(),
    name: "Масло моторное синтетическое GENESIS UNIVERSAL 5W-30 (1л) | LUKOIL",
    article: "003148620",
    quantity: 5,
    stock: 0,
    receipt: "Не пришёл",
    price: 587.5,
    amount: 2937.5,
    returnDays: 14,
    expectedDate: "2026-12-10",
  },
];

test("supplier order dialog renders clean export sheet, exports valid xlsx with zero network calls, and fixes line button layout", { timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "supplier-export-browser-"));
  const original = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  let browser;
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (url, data, headers = {}) => fetch(origin + url, {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", ...headers },
    });
    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password }))
      .headers.get("set-cookie").split(";", 1)[0];
    assert.equal(
      (await post("/api/users", { fio: "Закупщик", password, permissions: ["purchasing"] }, { Cookie: adminCookie })).status,
      201,
    );
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const worker = { Authorization: `Bearer ${token}` };
    const claim = async (waitSeconds = 5) => {
      const response = await fetch(`${origin}${integration}/requests?stock=11&waitSeconds=${waitSeconds}`, { headers: worker });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const reply = (job, result) => post(integration + "/stock-results", {
      requestId: job.id,
      leaseId: job.leaseId,
      status: "completed",
      products: [],
      hasMore: false,
      lastSortValue: null,
      supplierOrders: result,
    }, worker);

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    await page.route("**/*", (route) => (route.request().url().startsWith(origin) ? route.continue() : route.abort()));

    const apiRequests = [];
    const errors = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.startsWith("/api/")) apiRequests.push(req.url());
    });
    page.on("pageerror", (error) => errors.push(error.message));

    await claim(0);
    await page.request.post(origin + "/api/auth/login", { data: { fio: "Закупщик", password } });
    await page.goto(origin);

    const listJob = await claim(5);
    assert.equal((await reply(listJob, { view: "list", orders: [orderSummary], hasMore: false })).status, 200);
    const openBtn = page.getByRole("button", { name: `Открыть заказ № ${orderSummary.number}` });
    await openBtn.click();

    const orderJob = await claim(5);
    assert.equal((await reply(orderJob, {
      view: "order",
      id: orderSummary.id,
      order: { ...orderSummary, contract: "", market: false, products: sampleProducts },
    })).status, 200);

    const dialog = page.locator("#supplier-order-dialog");
    await dialog.getByText("3173878", { exact: true }).waitFor();

    // Verify fixed padding & non-squished Изменить/Удалить buttons in working view
    const contentPaddingLeft = await dialog.locator("#supplier-order-content").evaluate(
      (node) => parseFloat(getComputedStyle(node).paddingLeft),
    );
    assert.ok(contentPaddingLeft >= 20, `Expected dialog scroll padding >= 20px, got ${contentPaddingLeft}`);

    const editBtnBox = await dialog.locator(".supplier-order-line-btn").first().boundingBox();
    assert.ok(editBtnBox.width >= 26 && editBtnBox.height <= 36,
      `Expected compact icon edit button without wrapping, got ${editBtnBox.width}x${editBtnBox.height}`);

    if (process.env.SAVE_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_SCREENSHOTS_DIR, "supplier-order-work-desktop.png") });
    }

    const requestsBeforeExport = apiRequests.length;

    // Switch to "Для поставщика" mode
    await dialog.getByRole("button", { name: "Для поставщика" }).click();
    const sheet = dialog.locator("#supplier-export-sheet");
    await sheet.waitFor({ state: "visible" });

    // Clean columns & content verification
    assert.deepEqual(
      await sheet.locator("thead th").allTextContents(),
      ["№", "Наименование", "Артикул", "Кол-во", "Цена", "Сумма"],
    );
    assert.equal(await sheet.locator("tbody tr").count(), 7);
    assert.equal(await sheet.locator("input[type='checkbox']").count(), 0, "No checkboxes in clean screenshot mode");
    const sheetText = await sheet.innerText();
    assert.match(sheetText, /Заказ поставщику № НФНФ-000747 от 09\.12\.2026/);
    assert.match(sheetText, /Поставщик: «Лукойл-Партнёр» ООО/);
    assert.match(sheetText, /7 позиций · 17 шт\./);
    assert.match(sheetText, /21\s819,92\s*₽/);
    assert.doesNotMatch(sheetText, /НИВА|Остаток|Не пришёл|Изменить|Удалить/);

    if (process.env.SAVE_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_SCREENSHOTS_DIR, "supplier-order-export-desktop.png") });
    }

    // Download Excel and verify valid ZIP/XLSX binary
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Скачать Excel" }).click(),
    ]);
    assert.equal(download.suggestedFilename(), "Заказ_поставщику_НФНФ-000747_09.12.2026.xlsx");
    const downloadedPath = await download.path();
    const xlsxBytes = await readFile(downloadedPath);
    assert.equal(xlsxBytes[0], 0x50); // 'P'
    assert.equal(xlsxBytes[1], 0x4b); // 'K'
    assert.equal(xlsxBytes[2], 0x03);
    assert.equal(xlsxBytes[3], 0x04);
    assert.ok(xlsxBytes.length > 2000);

    // Filter only unreceived (removes 1 received row -> 6 rows, 15 pcs, 20 309,92 ₽)
    await dialog.getByLabel("Только не пришедшие").check();
    assert.equal(await sheet.locator("tbody tr").count(), 6);
    assert.match(await sheet.locator("#supplier-export-sheet-summary").innerText(), /6 позиций · 15 шт\./);
    assert.match(await sheet.locator("tfoot").innerText(), /20\s309,92\s*₽/);

    // Toggle prices off -> only 4 columns
    await dialog.getByLabel("Цены и суммы").uncheck();
    assert.deepEqual(
      await sheet.locator("thead th").allTextContents(),
      ["№", "Наименование", "Артикул", "Кол-во"],
    );
    await dialog.getByLabel("Цены и суммы").check();

    // Selection mode: exclude one item, then finish selection -> clean sheet with 5 rows and no checkboxes
    await dialog.getByRole("button", { name: "Выбрать позиции" }).click();
    assert.equal(await sheet.locator("tbody input[type='checkbox']").count(), 6);
    await sheet.locator("tbody input[type='checkbox']").first().uncheck();
    await dialog.getByRole("button", { name: "Готово" }).click();
    assert.equal(await sheet.locator("input[type='checkbox']").count(), 0);
    assert.equal(await sheet.locator("tbody tr").count(), 5);

    // Mobile viewport check (390px): 0 outer horizontal overflow
    await page.setViewportSize({ width: 390, height: 780 });
    assert.equal(await dialog.locator("#supplier-order-content").evaluate((n) => n.scrollWidth <= n.clientWidth), true);
    if (process.env.SAVE_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_SCREENSHOTS_DIR, "supplier-order-export-mobile.png") });
    }

    // Switch back to working view -> export table DOM cleared
    await dialog.getByRole("button", { name: "Заказ", exact: true }).click();
    assert.equal(await dialog.locator("#supplier-export-rows tr").count(), 0);
    assert.equal(await dialog.locator("#supplier-order-goods").isVisible(), true);
    assert.equal(await dialog.locator("#supplier-order-footer").isVisible(), true);

    assert.equal(apiRequests.length, requestsBeforeExport, "Export preview, filtering, selection, and XLSX download trigger 0 API calls");
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (original === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = original;
    await rm(directory, { recursive: true, force: true });
  }
});
