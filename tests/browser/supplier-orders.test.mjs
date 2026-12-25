import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { productCardFixture } from "../fixtures/product-card.mjs";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const path = "/api/purchasing/supplier-orders";
const integration = "/api/integration/1c/nomenclature";
const password = "test-password";
const market = { id: randomUUID(), number: "НФНФ-000534", date: "2026-11-16T17:04:27", supplier: "Глушители", buyer: "", amount: null, currency: "643", posted: true, deletionMark: false, state: "В работе", expectedDate: "2026-11-20", completed: false, receiptStatus: "none" };
const other = { id: randomUUID(), number: "НФНФ-000545", date: "2026-11-15T15:03:20", supplier: "«Автопитер» ООО",
  buyer: "Chevrolet Cruze | Р555ОХ63", amount: 1943, currency: "643", posted: true, deletionMark: false, state: "В работе", expectedDate: "2026-11-22", completed: false, receiptStatus: "partial" };
const goods = { name: "Радиатор отопителя ГАЗель 3302 (с 2003 г.в.) d=20 мм | АвтоРад", article: "3302810106010", quantity: 2 };
const marketGoods = { name: "Глушитель 2217,2752, УМЗ 4216, дв. Cummins, Евро-3 | Автоглушитель", article: "AK27527-1201008-10", quantity: 1 };

test("supplier orders search and sort across pages with one 1C job per action and fit narrow screens", { timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "supplier-orders-browser-"));
  const original = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const server = createAggregatorServer({ application: { streamSearch: async () => {}, listSupplierSessions: () => [] }, publicDir: resolve("src/frontend"), auth });
  let browser;
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (url, options) => fetch(origin + url, options);
    const post = (url, data, headers = {}) => request(url, { method: "POST", body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", ...headers } });
    const login = async (fio) => (await post("/api/auth/login", { fio, password })).headers.get("set-cookie").split(";", 1)[0];
    const admin = await login("Администратор");
    for (const [fio, permissions] of [["Специалист по закупкам", ["purchasing"]], ["Другой сотрудник", ["nomenclature"]]]) {
      assert.equal((await post("/api/users", { fio, password, permissions }, { Cookie: admin })).status, 201);
    }
    const blocked = await login("Другой сотрудник");
    assert.equal((await request(path)).status, 401);
    assert.equal((await request(path + "?q=рынок", { headers: { Cookie: blocked } })).status, 403);
    assert.equal((await request(`${path}/${other.id}`, { headers: { Cookie: blocked } })).status, 403);
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: admin })).json()).token;
    const worker = { Authorization: `Bearer ${token}` };
    const claim = async (version, waitSeconds = 0) => {
      const response = await request(`${integration}/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: worker });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const reply = (job, result) => post(integration + "/stock-results", { requestId: job.id, leaseId: job.leaseId,
      status: "completed", products: [], hasMore: false, lastSortValue: null, supplierOrders: result }, worker);
    assert.equal(await claim(8), null);
    assert.equal((await request(path, { headers: { Cookie: admin } })).status, 503);
    assert.equal(await claim(9), null);
    assert.equal((await request(path + "?after=broken", { headers: { Cookie: admin } })).status, 400);
    assert.equal((await request(path + "?sort=amount", { headers: { Cookie: admin } })).status, 503);
    assert.equal(await claim(10), null);
    assert.equal((await request(`${path}/${market.id}/preview`, { headers: { Cookie: admin } })).status, 404);

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });
    const requests = [];
    const errors = [];
    page.on("request", (event) => { if (new URL(event.url()).pathname.startsWith(path)) requests.push(event.url()); });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.request.post(origin + "/api/auth/login", { data: { fio: "Специалист по закупкам", password } });
    await page.goto(origin);
    const table = page.locator("#supplier-orders-table");
    const sortBy = (field) => table.locator(`[data-supplier-sort="${field}"]`);
    const search = page.getByRole("searchbox", { name: "Поиск заказов поставщикам" });
    const moreMenu = page.locator("#supplier-orders-more");
    const supplier = (number) => table.locator("tbody tr.dg-row", { hasText: number });
    const orderTab = page.locator("#purchasing-function .dg-supplier-order-form");
    const scrollPane = page.locator("#purchasing-function .dg-scroll");

    const defaultFilters = { completion: "active" };

    // Default initial load requests all-time active (uncompleted) orders via listPage
    const listJob = await claim(10, 5);
    assert.deepEqual(listJob.options.supplierOrders, { view: "listPage", sort: "date", direction: "desc", query: "", ...defaultFilters, after: null });
    assert.equal(await claim(8), null);
    const many = Array.from({ length: 48 }, (_, index) => ({ ...other, id: randomUUID(), number: `НФНФ-01${index}`, date: "2026-11-13T15:00:00", receiptStatus: "full", completed: true, state: "Завершен" }));
    const last = many.at(-1);
    const list = { view: "listPage", orders: [market, other, ...many], hasMore: true, lastValue: last.date };
    const delivered = await reply(listJob, list);
    assert.equal(delivered.status, 200);
    assert.equal((await reply(listJob, list)).status, 200);
    await page.waitForLoadState("networkidle");
    await table.waitFor();
    assert.equal(await table.locator("tbody tr").count(), 50);
    assert.match(await table.locator("tbody").innerText(), /Глушители/);
    assert.match(await table.locator("tbody").innerText(), /В работе/);
    assert.match(await table.locator("tbody").innerText(), /Завершен/);
    assert.match(await table.locator("tbody").innerText(), /20\.11\.2026/);
    // Verify 1C columns including receipt completion circle column (none / partial / full)
    assert.deepEqual(
      (await table.locator("thead th").allTextContents()).map((t) => t.replace(/[▲▼]/g, "").trim()),
      ["", "", "", "Дата", "Номер", "Состояние", "Поставщик", "Покупатель", "Сумма", "Дата поступления"],
    );
    assert.equal(await supplier(market.number).locator(".dg-receipt-status.is-none").count(), 1, "Unreceived order shows empty red circle");
    assert.equal(await supplier(other.number).locator(".dg-receipt-status.is-partial").count(), 1, "Partially received order shows half-filled circle");
    assert.equal(await table.locator(".dg-receipt-status.is-full").count(), 48, "Fully received orders show full green circle");
    // Verify toolbar has Создать, Выполнить проверку, Добавить из агрегатора
    assert.equal(await page.locator("#purchasing-function .dg-toolbar").getByRole("button", { name: "Создать" }).isVisible(), true);
    assert.equal(await page.locator("#purchasing-function .dg-toolbar").getByRole("button", { name: "Выполнить проверку" }).isVisible(), true);
    assert.equal(await page.locator("#purchasing-function .dg-toolbar").getByRole("button", { name: "Добавить из агрегатора" }).isVisible(), true);
    assert.equal(await page.getByRole("button", { name: "Показать ещё" }).count(), 0, "No legacy Show more button — uses infinite scroll");
    assert.equal(await page.locator('#purchasing-function .dg-toolbar button:has-text("Фильтры")').count(), 0, "Toolbar must NOT have a separate Фильтры button");
    assert.equal((await moreMenu.textContent()).trim(), "Ещё", "Toolbar must have 'Ещё' menu button");
    const searchBox = await search.boundingBox();
    const moreBox = await moreMenu.boundingBox();
    const createBox = await page.locator("#purchasing-function .dg-toolbar").getByRole("button", { name: "Создать" }).boundingBox();
    assert.ok(searchBox.x > createBox.x, "Search sits on right of unified 1C toolbar");
    assert.ok(moreBox.x >= searchBox.x + searchBox.width - 1, "'Ещё' menu button sits to the right of search");
    const clippedHeaders = await page.evaluate(() => {
      const out = [];
      for (const th of document.querySelectorAll("#supplier-orders-table thead th")) {
        const span = th.querySelector(".dg-th-label");
        if (span && span.scrollWidth > span.clientWidth + 2) {
          out.push({ text: span.textContent, sw: span.scrollWidth, cw: span.clientWidth });
        }
      }
      return out;
    });
    assert.deepEqual(clippedHeaders, [], `Supplier orders table headers must not clip: ${JSON.stringify(clippedHeaders)}`);
    assert.equal(requests.length, 1, "No prefetch or per-row requests");

    // Infinite auto-scroll triggers loading the next page when scrolled to bottom
    await scrollPane.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const next = await claim(10, 5);
    assert.deepEqual(next.options.supplierOrders, { view: "listPage", sort: "date", direction: "desc", query: "", ...defaultFilters, after: { id: last.id, value: last.date } });
    assert.equal((await reply(next, { view: "listPage", orders: [last], hasMore: false })).status, 400);
    assert.equal((await reply(next, { view: "listPage", orders: [{ ...last, date: "2026-11-12T00:00:00", id: randomUUID() }], hasMore: false })).status, 200);
    await page.waitForFunction(() => document.querySelectorAll("#supplier-orders-table tbody tr").length === 51);
    assert.equal(await table.locator("tbody tr").count(), 51);

    // Single-click selects row without opening; ПКМ opens unified 1C context menu
    await scrollPane.evaluate((el) => { el.scrollTop = 0; });
    await supplier(market.number).click();
    assert.equal(await supplier(market.number).evaluate((el) => el.classList.contains("is-selected")), true);
    assert.equal(await orderTab.count(), 0, "Single-click selects row and does not open order tab");
    await supplier(market.number).click({ button: "right" });
    const ctxMenu = page.locator("#purchasing-function .dg-ctx-menu");
    await ctxMenu.waitFor({ state: "visible" });
    assert.match(await ctxMenu.innerText(), /Открыть/);
    assert.match(await ctxMenu.innerText(), /Создать на основании → Приходная накладная/);
    assert.match(await ctxMenu.innerText(), /Связанные документы/);
    assert.match(await ctxMenu.innerText(), /Отменить проведение/);
    assert.match(await ctxMenu.innerText(), /Пометить на удаление/);
    await page.keyboard.press("Escape");
    await ctxMenu.waitFor({ state: "hidden" });

    // Double-click opens Market order as a SEPARATE TAB (.dg-supplier-order-form, NOT modal dialog!)
    await supplier(market.number).dblclick();
    const marketJob = await claim(10, 5);
    assert.deepEqual(marketJob.options.supplierOrders, { view: "order", id: market.id });
    assert.equal((await reply(marketJob, { view: "order", id: other.id, order: null })).status, 400);
    assert.equal((await reply(marketJob, { view: "order", id: market.id, order: {
      ...market, supplier: "Рынок", contract: "Глушители", market: true,
      products: [{ ...marketGoods, stock: 0, receipt: "Не пришёл", price: null, amount: null, returnDays: 0, expectedDate: null }],
    } })).status, 200);
    await orderTab.waitFor({ state: "visible" });
    await orderTab.getByText("Не пришёл", { exact: true }).waitFor();
    assert.equal(await orderTab.getByText("Договор", { exact: true }).isVisible(), true);
    assert.equal(await orderTab.getByRole("columnheader", { name: "Цена" }).count(), 0, "Market order hides Price column");
    assert.equal(await orderTab.getByRole("columnheader", { name: "Отмена" }).count(), 1, "Cancel column present");
    assert.equal(requests.length, 3);
    // Close tab back to list
    await orderTab.getByRole("button", { name: "Закрыть вкладку" }).click();
    await orderTab.waitFor({ state: "detached" });

    // Warehouse box button shows cached quick preview popover without extra 1C request
    await supplier(market.number).locator(".dg-box-btn").click();
    const goodsPopover = page.locator("#purchasing-function .dg-goods-popover");
    await goodsPopover.waitFor({ state: "visible" });
    assert.match(await goodsPopover.innerText(), /Глушитель 2217/);
    assert.equal(requests.length, 3, "Cached order goods popover makes zero extra requests");
    await page.keyboard.press("Escape");
    await goodsPopover.waitFor({ state: "hidden" });

    const productId = randomUUID();
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 760 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await supplier(other.number).dblclick();
      const job = await claim(10, 5);
      assert.deepEqual(job.options.supplierOrders, { view: "order", id: other.id });
      assert.equal((await reply(job, { view: "order", id: other.id, order: { ...other, contract: "", market: false,
        products: [{ ...goods, productId, stock: 7, stockDetails: { original: 0, replacements: [{ name: "Радиатор-замена", article: "R7", quantity: 7 }] },
          receipt: "Пришло 1 из 2", price: 971.5, amount: 1943, returnDays: 14, expectedDate: "2026-11-20", cancelled: false }],
      } })).status, 200);
      await orderTab.waitFor({ state: "visible" });
      await orderTab.getByText("Пришло 1 из 2", { exact: true }).waitFor();
      assert.match(await orderTab.locator(".dg-footer__sum-value").innerText(), /1\s943,00\s*₽/);
      assert.equal(await orderTab.getByText("20.11.2026", { exact: true }).isVisible(), true);
      // Verify Cancel checkbox toggles row into cancelled state and excludes from total immediately!
      if (width === 1440) {
        const cancelBox = orderTab.locator(".dg-so-cancel-check").first();
        await cancelBox.click();
        assert.equal(await orderTab.locator("tbody tr.is-cancelled").count(), 1, "Cancelled row gets strikethrough styling");
        assert.match(await orderTab.locator(".dg-footer__sum-value").innerText(), /0,00\s*₽/);
        await cancelBox.click();
        assert.equal(await orderTab.locator("tbody tr.is-cancelled").count(), 0);
        assert.match(await orderTab.locator(".dg-footer__sum-value").innerText(), /1\s943,00\s*₽/);
      }
      const stockButton = orderTab.getByRole("button", { name: /Остаток замен 7, оригинала нет/ });
      await stockButton.click();
      const stockDetails = orderTab.getByRole("dialog", { name: "Остаток с учётом заказов" });
      assert.equal(await stockDetails.getByText("Радиатор-замена").isVisible(), true);
      assert.equal(await stockDetails.getByText("Всего 7").isVisible(), true);
      await stockDetails.getByRole("button", { name: "Закрыть расшифровку остатка" }).click();
      if (width === 390) {
        assert.equal(await claim(11), null);
        const productLink = orderTab.getByRole("button", { name: goods.name, exact: true });
        await productLink.click();
        const cardJob = await claim(11, 5);
        assert.deepEqual(cardJob.options.productCard, { view: "card", id: productId });
        const cardRequest = new URL(requests.at(-1));
        const proof = cardRequest.searchParams.get("grant");
        assert.ok(proof);
        const differentProduct = `${path}/${other.id}/products/${randomUUID()}?grant=${proof}`;
        assert.equal((await page.request.get(origin + differentProduct)).status(), 404);
        assert.equal((await page.request.get(`${origin}/api/nomenclature/products/${productId}`)).status(), 403);
        assert.equal((await post(integration + "/stock-results", { requestId: cardJob.id, leaseId: cardJob.leaseId,
          status: "completed", products: [], hasMore: false, lastSortValue: null,
          productCard: { view: "card", id: productId, data: productCardFixture(goods) } }, worker)).status, 200);
        const card = page.locator(".product-card");
        await card.getByText("Розничная цена", { exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await card.waitFor({ state: "hidden" });
      }
      // Close order tab (confirm discard if dirty from cancel toggle)
      await orderTab.getByRole("button", { name: "Закрыть вкладку" }).click();
      const confirmDlg = page.locator("dialog.dg-confirm-dialog");
      if (await confirmDlg.isVisible()) {
        await confirmDlg.getByRole("button", { name: "Закрыть без сохранения" }).click();
      }
      await orderTab.waitFor({ state: "detached" });
    }
    assert.equal(requests.length, 7, "Opening a product adds only its card request and closing it does not reload the order");

    assert.equal(await claim(10), null);
    const sortableFields = ["receiptStatus", "posted", "date", "number", "state", "supplier", "buyer", "expectedDate", "amount"];
    for (const sort of sortableFields) {
      for (const direction of ["asc", "desc"]) {
        const beforeSort = requests.length;
        await sortBy(sort).click();
        assert.equal(await sortBy(sort).locator("..").getAttribute("aria-sort"), direction === "asc" ? "ascending" : "descending");
        const read = await claim(10, 5);
        assert.deepEqual(read.options.supplierOrders, { view: "listPage", sort, direction, query: "", ...defaultFilters, after: null });
        const sorted = sort === "date" && direction === "asc" ? [other, market] : [market, other];
        const orders = sort === "amount" ? [other, market] : sorted;
        assert.equal((await reply(read, { view: "listPage", orders, hasMore: false })).status, 200);
        await supplier(market.number).waitFor();
        assert.equal(requests.length, beforeSort + 1);
      }
    }
    assert.ok((await sortBy("buyer").boundingBox()).height >= 44, "Phone sort controls have touch targets");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    const beforeSearch = requests.length;
    await search.fill("А");
    await search.fill("Автопитер");
    await search.fill("АВТОПИТЕР   НФНФ");
    await search.press("Enter");
    assert.equal(await claim(9), null, "Older workers cannot consume filtered requests");
    const searched = await claim(10, 5);
    assert.deepEqual(searched.options.supplierOrders, { view: "listPage", sort: "amount", direction: "desc",
      query: "автопитер нфнф", ...defaultFilters, after: null });
    const withoutPrice = many.map((order) => ({ ...order, amount: null }));
    const unpricedLast = { ...last, id: randomUUID(), number: "НФНФ-01099", amount: null };
    assert.equal((await reply(searched, { view: "listPage", orders: [...withoutPrice, unpricedLast, other], hasMore: true, lastValue: other.amount })).status, 400);
    assert.equal((await reply(searched, { view: "listPage", orders: [other, ...withoutPrice, unpricedLast], hasMore: true, lastValue: null })).status, 200);
    await supplier(other.number).waitFor();
    assert.equal(requests.length, beforeSearch + 1, "Rapid input and Enter share one request");
    await scrollPane.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const continuation = await claim(10, 5);
    assert.deepEqual(continuation.options.supplierOrders, { ...searched.options.supplierOrders, after: { id: unpricedLast.id, value: null } });
    const nextUrl = new URL(requests.at(-1));
    nextUrl.searchParams.set("direction", "asc");
    assert.equal((await request(path + nextUrl.search, { headers: { Cookie: admin } })).status, 400);
    assert.equal((await reply(continuation, { view: "listPage", orders: [{ ...other, id: randomUUID() }], hasMore: false })).status, 400);
    assert.equal((await reply(continuation, { view: "listPage", orders: [], hasMore: false })).status, 200);
    await page.locator("#purchasing-function .dg-footer__hint").waitFor({ state: "hidden" });
    await moreMenu.click();
    await page.locator("#supplier-orders-more + .dg-more-menu__list:not([hidden])").getByRole("menuitem", { name: "Обновить" }).click();
    const refreshed = await claim(10, 5);
    assert.deepEqual(refreshed.options.supplierOrders, searched.options.supplierOrders);
    assert.equal((await reply(refreshed, { view: "listPage", orders: [other], hasMore: false })).status, 200);
    await supplier(other.number).waitFor();
    assert.equal(requests.length, beforeSearch + 3);

    await search.fill("");
    const cleared = await claim(10, 5);
    assert.equal(cleared.options.supplierOrders.query, "");
    assert.equal((await reply(cleared, { view: "listPage", orders: [other, market], hasMore: false })).status, 200);
    await supplier(market.number).waitFor();
    assert.equal(requests.length, beforeSearch + 4);
    assert.equal(await claim(10), null);

    const product = { ...goods, productId: randomUUID(), stock: 7, receipt: "Не пришёл", price: 971.5, amount: 1943, returnDays: 14, expectedDate: null };
    const different = { ...product, name: "Другой товар с тем же артикулом" };
    const duplicate = { ...product, quantity: 1 };
    const card = (order, products) => ({ view: "order", id: order.id, order: { ...order, contract: "", market: false, products } });
    const beforeNotes = requests.length;
    await supplier(other.number).dblclick();
    assert.equal((await reply(await claim(10, 5), card(other, [product, different, duplicate]))).status, 200);
    await orderTab.waitFor({ state: "visible" });
    const productRows = orderTab.locator("tbody tr");
    const noteButton = (index) => productRows.nth(index).getByRole("button", { name: /заметка|добавить заметку/i });
    assert.ok((await noteButton(0).boundingBox()).height >= 24);
    assert.equal(await noteButton(0).textContent(), "");
    assert.equal(await noteButton(0).locator("img").getAttribute("src"), "/product-note.png");
    const images = productRows.first().getByRole("link", { name: /найти картинки в google/i });
    assert.equal(new URL(await images.getAttribute("href")).searchParams.get("q"), product.article);
    assert.equal(await productRows.first().getByRole("button", { name: /проценить/i }).count(), 0);
    await noteButton(0).click();
    assert.equal(requests.length, beforeNotes + 1, "The card supplies notes without requests per row or per editor");
    const editor = page.getByRole("dialog", { name: "Заметка к товару" });
    const draft = editor.getByRole("textbox", { name: "Текст заметки" });
    const save = editor.getByRole("button", { name: "Сохранить" });
    assert.equal(await draft.inputValue(), "");
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 760 });
      assert.equal(await editor.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    }
    await draft.fill("Черновик");
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "hidden" });
    assert.equal(await noteButton(0).evaluate((node) => node === document.activeElement), true);
    await noteButton(0).click();
    assert.equal(await draft.inputValue(), "");
    assert.equal(requests.length, beforeNotes + 1, "Closing an editor does not write a draft");

    const noteText = "Бренд: Trialli\nАртикул: <b>AB123</b>\nСумма: 1 943 ₽";
    await draft.fill(noteText);
    const firstSave = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/note"));
    await save.click();
    const saved = await firstSave;
    assert.equal(saved.status(), 200);
    await editor.waitFor({ state: "hidden" });
    assert.equal(requests.length, beforeNotes + 2, "Saving sends one local PUT");
    assert.equal(await claim(10), null, "Saving does not enqueue a job in 1C");
    assert.equal(await productRows.nth(0).locator(".supplier-note-preview").textContent(), noteText);
    assert.equal(await productRows.nth(0).locator(".supplier-note-preview b").count(), 0, "Note text is displayed without interpreting markup");
    assert.equal(await productRows.nth(1).locator(".supplier-note-preview").count(), 0);
    assert.equal(await productRows.nth(2).locator(".supplier-note-preview").count(), 0);

    const noteUrl = new URL(saved.url()).pathname;
    const putNote = (cookie, text, revision) => request(noteUrl, { method: "PUT", body: JSON.stringify({ text, revision }),
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) } });
    const { note } = await saved.json();
    assert.equal((await putNote(null, "Закрыто", note.revision)).status, 401);
    assert.equal((await putNote(blocked, "Закрыто", note.revision)).status, 403);
    assert.equal((await putNote(admin, "X".repeat(2001), note.revision)).status, 400);

    const adminCard = request(`${path}/${other.id}`, { headers: { Cookie: admin } });
    assert.equal((await reply(await claim(10, 5), card(other, [different, { ...product, quantity: 4 }, duplicate]))).status, 200);
    const { products: adminProducts } = await (await adminCard).json();
    assert.deepEqual(adminProducts.map((item) => item.note?.text ?? null), [null, noteText, null],
      "A second user sees the note after distinct rows move and the order quantity changes");
    const anotherOrder = request(`${path}/${market.id}`, { headers: { Cookie: admin } });
    assert.equal((await reply(await claim(10, 5), card({ ...market, amount: 1943 }, [product]))).status, 200);
    assert.equal((await (await anotherOrder).json()).products[0].note, null);

    await noteButton(0).click();
    assert.equal(await draft.inputValue(), noteText);
    await draft.fill("Наш черновик");
    assert.equal((await putNote(admin, "Заметка коллеги", note.revision)).status, 200);
    await save.click();
    await editor.getByText("Заметка коллеги", { exact: true }).waitFor();
    assert.equal(await draft.inputValue(), "Наш черновик");
    assert.match(await editor.getByRole("status").textContent(), /уже изменили/);
    await draft.fill("");
    await save.click();
    await editor.waitFor({ state: "hidden" });
    assert.equal(await productRows.nth(0).locator(".supplier-note-preview").count(), 0);
    assert.equal(await claim(10), null);

    await page.request.post(origin + "/api/auth/login", { data: { fio: "Администратор", password } });
    await page.reload();
    const adminList = await claim(10, 5);
    assert.equal((await reply(adminList, { view: "listPage", orders: [other], hasMore: false })).status, 200);
    await supplier(other.number).dblclick();
    assert.equal((await reply(await claim(10, 5), card(other, [product]))).status, 200);
    await orderTab.waitFor({ state: "visible" });
    const pricingRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/search");
    await orderTab.getByRole("button", { name: `Проценить ${product.article}` }).click();
    assert.equal(new URL((await pricingRequest).url()).searchParams.get("article"), product.article);
    assert.equal(await page.locator("#markup-function-tab").getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#article-input").inputValue(), product.article);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (original === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = original;
    await rm(directory, { recursive: true, force: true });
  }
});

test("posting supplier order with selected customer order sends lineNumber, refreshes work order, and surfaces sync warnings", { timeout: 90000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "supplier-orders-sync-"));
  const original = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const server = createAggregatorServer({ application: { streamSearch: async () => {}, listSupplierSessions: () => [] }, publicDir: resolve("src/frontend"), auth });
  let browser;
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (url, options) => fetch(origin + url, options);
    const post = (url, data, headers = {}) => request(url, { method: "POST", body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", ...headers } });
    const login = async (fio) => (await post("/api/auth/login", { fio, password })).headers.get("set-cookie").split(";", 1)[0];
    const admin = await login("Администратор");
    assert.equal((await post("/api/users", { fio: "Менеджер закупок", password, permissions: ["purchasing"] }, { Cookie: admin })).status, 201);
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: admin })).json()).token;
    const worker = { Authorization: `Bearer ${token}` };
    const claim = async (version = 46, waitSeconds = 5) => {
      const response = await request(`${integration}/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: worker });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const reply = (job, payload) => post(integration + "/stock-results", {
      requestId: job.id,
      leaseId: job.leaseId,
      status: "completed",
      products: [],
      hasMore: false,
      lastSortValue: null,
      ...payload,
    }, worker);

    const orderId = randomUUID();
    const partyId = randomUUID();
    const contractId = randomUUID();
    const stateId = randomUUID();
    const orgId = randomUUID();
    const whId = randomUUID();
    const prodId = randomUUID();
    const customerOrderId = randomUUID();
    const orderSummary = {
      id: orderId,
      number: "НФНФ-000777",
      date: "2026-12-19T12:00:00",
      supplier: "«Автопитер» ООО",
      buyer: "",
      amount: 1500,
      currency: "643",
      posted: true,
      deletionMark: false,
      state: "В работе",
      expectedDate: "2026-12-20",
      completed: false,
      receiptStatus: "none",
    };
    const orderDetails = {
      ...orderSummary,
      market: false,
      contract: "",
      contractName: "Основной договор",
      partyId,
      contractId,
      stateId,
      states: [{ id: stateId, name: "В работе", completed: false }],
      customerOrderId: "",
      customerOrderKind: "",
      organizationId: orgId,
      organization: "ИП Тест",
      warehouseId: whId,
      warehouse: "Основной склад",
      incomingNumber: "",
      incomingDate: "",
      comment: "",
      vat: false,
      vatIncluded: true,
      vatRates: [],
      fixedReturnDays: 14,
      taxTotal: 0,
      editable: true,
      version: "v1",
      products: [{
        lineNumber: 3,
        productId: prodId,
        name: "Фильтр масляный",
        article: "OF-101",
        quantity: 2,
        stock: 0,
        receipt: "Не пришёл",
        price: 750,
        amount: 1500,
        total: 1500,
        returnDays: 14,
        expectedDate: "2026-12-20",
        cancelled: false,
      }],
    };

    // Prime worker version before opening browser
    assert.equal(await claim(46, 0), null);

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.request.post(origin + "/api/auth/login", { data: { fio: "Менеджер закупок", password } });
    await page.goto(origin);

    await page.evaluate(() => {
      window.__refreshEvents = [];
      window.__ordersUpdatedCount = 0;
      document.addEventListener("aggregator-orders-refresh", (e) => window.__refreshEvents.push(e.detail));
      document.addEventListener("orders-updated", () => { window.__ordersUpdatedCount += 1; });
    });

    const listJob = await claim(46, 5);
    assert.equal((await reply(listJob, { supplierOrders: { view: "listPage", orders: [orderSummary], hasMore: false } })).status, 200);
    const table = page.locator("#supplier-orders-table");
    await table.locator("tbody tr.dg-row", { hasText: orderSummary.number }).dblclick();

    const openJob = await claim(46, 5);
    assert.equal((await reply(openJob, { supplierOrders: { view: "order", id: orderId, order: orderDetails } })).status, 200);
    const orderTab = page.locator("#purchasing-function .dg-supplier-order-form");
    await orderTab.waitFor({ state: "visible" });

    // Select an existing work order in "Заказ покупателя" picker
    const assignedMechanicId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const buyerInput = orderTab.locator('.dg-so-buyer-field input');
    await buyerInput.focus();
    const lookupJob = await claim(46, 5);
    assert.equal(lookupJob.options.orderEdit?.action, "documents");
    assert.equal(lookupJob.options.orderEdit?.operation, "lookup");
    assert.equal((await reply(lookupJob, {
      orderEdit: {
        view: "documents",
        operation: "lookup",
        items: [{
          id: customerOrderId,
          name: "ЗН-000777 · Иванов",
          orderKind: "workOrder",
          responsibleId: assignedMechanicId,
          responsibleName: "Петров П.П.",
        }],
      },
    })).status, 200);
    const option = orderTab.locator(".dg-so-buyer-field button", { hasText: "ЗН-000777" });
    await option.waitFor({ state: "visible" });
    await option.click();

    const perfJob = await claim(46, 5);
    assert.equal(perfJob.options.orderEdit?.action, "listPerformers");
    assert.equal((await reply(perfJob, {
      orderEdit: {
        view: "listPerformers",
        items: [{ id: assignedMechanicId, name: "Петров П.П." }],
      },
    })).status, 200);

    // Click quick-select button for the vehicle's assigned mechanic
    const quickBtn = orderTab.locator(".dg-mechanic-quick-btn");
    await quickBtn.waitFor({ state: "visible" });
    assert.match(await quickBtn.textContent(), /Назначенный на машину: Петров П\.П\./);
    await quickBtn.click();

    // First attempt: 1C returns a sync warning (e.g. completed work order) -> tab stays open and displays warning
    await orderTab.getByRole("button", { name: "Провести и закрыть" }).click();
    const warnSaveJob = await claim(46, 5);
    assert.equal(warnSaveJob.options.supplierOrders.view, "saveOrder");
    assert.equal(warnSaveJob.options.supplierOrders.post, true);
    assert.equal(warnSaveJob.options.supplierOrders.customerOrderId, customerOrderId);
    assert.equal(warnSaveJob.options.supplierOrders.performerId, assignedMechanicId);
    assert.equal(warnSaveJob.options.supplierOrders.rows[0].lineNumber, 3);
    assert.equal((await reply(warnSaveJob, {
      supplierOrders: {
        view: "saveOrder",
        orderId,
        ok: true,
        posted: true,
        warning: "Заказ поставщику проведён, но не удалось обновить заказ покупателя: Выбранный заказ-наряд завершён.",
        error: "",
        order: { ...orderDetails, version: "v2", customerOrderId, customerOrderKind: "workOrder", buyer: "ЗН-000777 · Иванов" },
      },
    })).status, 200);
    await orderTab.locator(".dg-banner[data-tone='error']").waitFor({ state: "visible" });
    assert.match(await orderTab.locator(".dg-banner").textContent(), /не удалось обновить заказ покупателя/);
    assert.equal(await orderTab.isVisible(), true, "Tab stays open so user sees sync warning");

    // Second attempt: clean post & close -> dispatches aggregator-orders-refresh + orders-updated and closes tab
    await orderTab.getByRole("button", { name: "Провести и закрыть" }).click();
    const okSaveJob = await claim(46, 5);
    assert.equal(okSaveJob.options.supplierOrders.view, "saveOrder");
    assert.equal(okSaveJob.options.supplierOrders.customerOrderId, customerOrderId);
    assert.equal(okSaveJob.options.supplierOrders.rows[0].lineNumber, 3);
    assert.equal((await reply(okSaveJob, {
      supplierOrders: {
        view: "saveOrder",
        orderId,
        ok: true,
        posted: true,
        warning: "",
        error: "",
        order: { ...orderDetails, version: "v3", customerOrderId, customerOrderKind: "workOrder", buyer: "ЗН-000777 · Иванов" },
      },
    })).status, 200);
    // List reloads after closing tab
    const reloadListJob = await claim(46, 5);
    assert.equal((await reply(reloadListJob, {
      supplierOrders: { view: "listPage", orders: [{ ...orderSummary, buyer: "ЗН-000777 · Иванов" }], hasMore: false },
    })).status, 200);
    await orderTab.waitFor({ state: "detached" });

    const refreshEvents = await page.evaluate(() => window.__refreshEvents);
    const updatedCount = await page.evaluate(() => window.__ordersUpdatedCount);
    assert.ok(refreshEvents.some((e) => e?.documentId === customerOrderId && e?.source === "supplier-order-editor"));
    assert.ok(updatedCount >= 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (original === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = original;
    await rm(directory, { recursive: true, force: true });
  }
});
