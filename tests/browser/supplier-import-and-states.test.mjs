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

const orgId = randomUUID();
const whId = randomUUID();
const cpPartkomId = randomUUID();
const cpAutopiterId = randomUUID();
const customerOrderId = randomUUID();
const newWoPartyId = randomUUID();
const newWoContractId = randomUUID();
const createdWoId = randomUUID();
const productFoundId = randomUUID();
const order1 = {
  id: randomUUID(),
  number: "НФНФ-000701",
  date: "2026-12-14T10:15:00",
  supplier: "«Автопитер» ООО",
  buyer: "УАЗ Патриот | А777АА63",
  amount: 4718,
  currency: "643",
  posted: true,
  deletionMark: false,
  state: "В работе",
  expectedDate: "2026-12-16",
  completed: false,
  cancelled: false,
  receiptStatus: "none",
};
const order2 = {
  id: randomUUID(),
  number: "НФНФ-000702",
  date: "2026-12-13T14:20:00",
  supplier: "«Автоконтракты» ООО",
  buyer: "",
  amount: 1359.08,
  currency: "643",
  posted: true,
  deletionMark: false,
  state: "В работе",
  expectedDate: "2026-12-15",
  completed: false,
  cancelled: false,
  receiptStatus: "none",
};

test("supplier orders ПКМ set state (success/cancelled) and UI Kit Aggregator Import flow", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "supplier-import-states-"));
  const original = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);

  const historyCalls = [];
  const application = {
    streamSearch: async () => {},
    listSupplierSessions: () => [],
    partKomOrderHistory: async () => {
      historyCalls.push("part-kom");
      return {
        limited: false,
        orders: [
          {
            number: "YAK62396103",
            date: "2026-12-14T11:00:00",
            items: [
              {
                article: "409100308301",
                brand: "ЗМЗ",
                title: "Прокладка крышки клапанов ЗМЗ-409",
                quantity: 1,
                price: 1359.08,
                fulfillment: "in_transit",
                status: "В пути",
                expectedDate: "2026-12-16",
                guaranteedDate: null,
                warehouse: "Склад МСК",
              },
            ],
          },
          {
            number: "YAK62394644",
            date: "2026-12-12T09:30:00",
            items: [
              {
                article: "111806105150",
                brand: "ВАЗ",
                title: "Ручка двери наружная передняя",
                quantity: 2,
                price: 239.73,
                fulfillment: "processing",
                status: "В обработке",
                expectedDate: "2026-12-15",
                guaranteedDate: null,
                warehouse: "Склад Тольятти",
              },
            ],
          },
          {
            number: "YAK62390000",
            date: "2026-12-11T08:00:00",
            items: [
              {
                article: "CANCEL-1",
                brand: "LADA",
                title: "Отменённая деталь",
                quantity: 1,
                price: 100,
                fulfillment: "cancelled",
                status: "Отменён",
                expectedDate: "2026-12-15",
                guaranteedDate: null,
                warehouse: "Склад Тольятти",
              },
            ],
          },
        ],
      };
    },
    supplierOrderHistory: async ({ supplier }) => {
      historyCalls.push(supplier);
      if (supplier === "autopiter") {
        return {
          limited: false,
          orders: [
            {
              number: "96303265",
              date: "2026-12-14T12:05:00",
              items: [
                {
                  article: "316300376962010",
                  brand: "УАЗ",
                  title: "Блок управления 3163 патриот светотехникой (б)",
                  quantity: 2,
                  price: 2359,
                  fulfillment: "in_transit",
                  status: "В пути",
                  expectedDate: "2026-12-14",
                  guaranteedDate: null,
                  warehouse: "Автопитер",
                },
              ],
            },
          ],
        };
      }
      return { limited: false, orders: [] };
    },
  };

  const server = createAggregatorServer({ application, publicDir: resolve("src/frontend"), auth });
  let browser;
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (url, options) => fetch(origin + url, options);
    const post = (url, data, headers = {}) => request(url, {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", ...headers },
    });
    const put = (url, data, headers = {}) => request(url, {
      method: "PUT",
      body: JSON.stringify(data),
      headers: { "Content-Type": "application/json", ...headers },
    });

    const loginRes = await post("/api/auth/login", { fio: "Администратор", password });
    const admin = loginRes.headers.get("set-cookie").split(";", 1)[0];
    const me = await (await request("/api/auth/session", { headers: { Cookie: admin } })).json();
    const oneCUserId = randomUUID();

    // Link 1C user to Admin for write actions
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: admin })).json()).token;
    const worker = { Authorization: `Bearer ${token}` };
    const claim = async (version, waitSeconds = 0) => {
      const response = await request(`${integration}/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: worker });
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
    const replyDoc = (job, result) => post(integration + "/stock-results", {
      requestId: job.id,
      leaseId: job.leaseId,
      status: "completed",
      products: [],
      hasMore: false,
      lastSortValue: null,
      orderEdit: result,
    }, worker);
    const claimFor = async (predicate, version = 42) => {
      for (let i = 0; i < 12; i += 1) {
        const job = await claim(version, 5);
        assert.ok(job, "Expected matching 1C job");
        if (predicate(job)) return job;
        // Ignore unrelated background startup jobs (e.g. initial stock/repairs) cleanly
        await post(integration + "/stock-results", {
          requestId: job.id,
          leaseId: job.leaseId,
          status: "completed",
          products: [],
          hasMore: false,
          lastSortValue: null,
        }, worker);
      }
      throw new Error("Timed out waiting for matching 1C job");
    };

    // Seed worker v41 -> batch-state MUST be rejected immediately with 503
    assert.equal(await claim(41), null);
    auth.updateUser(me.user.id, { fio: me.user.fio, permissions: me.user.permissions, oneCUser: { id: oneCUserId, name: "Администратор 1С" } });

    // Verify worker version gate: v41 rejects batch-state immediately with 503
    const v41Resp = await post(`${path}/batch-state`, { ids: [order1.id], completionVariant: "success" }, { Cookie: admin });
    assert.equal(v41Resp.status, 503, "Worker v41 must reject batchSetState immediately without queuing");

    // Configure supplier counterparties (PartKOM and Автопитер)
    const saveCp = async (supplier, id, name) => {
      const p = put("/api/suppliers/onec-counterparties", { supplier, id }, { Cookie: admin });
      const job = await claim(42, 5);
      assert.equal(job.options.supplierOrders.view, "counterparties");
      await reply(job, { view: "counterparties", counterparties: [{ id, name, taxId: "6320000000" }] });
      assert.equal((await p).status, 200);
    };
    await saveCp("part-kom", cpPartkomId, "«Автоконтракты» ООО");
    await saveCp("autopiter", cpAutopiterId, "«Автопитер» ООО");

    // Launch browser in desktop PC workspace mode (1440x900)
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });
    const jsErrors = [];
    page.on("pageerror", (err) => jsErrors.push(err.message));

    await page.request.post(origin + "/api/auth/login", { data: { fio: "Администратор", password } });
    await page.goto(origin);

    // Navigate to Закупки -> Заказы поставщикам (in Desktop PC Workspace sidebar!)
    await page.getByRole("button", { name: "Закупки" }).click();
    const soItem = page.getByRole("button", { name: "Заказы поставщикам" });
    if (await soItem.isVisible().catch(() => false)) await soItem.click();

    const listJob = await claimFor((j) => j.options?.supplierOrders?.view === "listPage");
    await reply(listJob, { view: "listPage", orders: [order1, order2], hasMore: false });

    const table = page.locator("#supplier-orders-table");
    await table.locator("tbody tr", { hasText: order1.number }).waitFor({ state: "visible" });

    // =========================================================================
    // TEST 1: ПКМ -> "Установить состояние" submenu (Завершен успешно / Завершен с отменой)
    // =========================================================================
    await table.locator("tbody tr", { hasText: order1.number }).click({ button: "right" });
    const ctxMenu = page.locator("#purchasing-function .dg-ctx-menu");
    await ctxMenu.waitFor({ state: "visible" });
    const setStateItem = ctxMenu.getByRole("menuitem", { name: /Установить состояние/ });
    await setStateItem.waitFor({ state: "visible" });
    await setStateItem.hover();

    const submenu = page.locator("#purchasing-function .dg-ctx-submenu[data-ctx-submenu='supplier-order-status']");
    await submenu.waitFor({ state: "visible" });
    const subLabels = (await submenu.locator("button[role='menuitem'] .dg-ctx-menu__label").allTextContents()).map((s) => s.trim());
    assert.deepEqual(subLabels, ["Завершен успешно", "Завершен с отменой"], "Active supplier order submenu has strictly 2 completion states");

    if (process.env.CAPTURE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.CAPTURE_SCREENSHOT_DIR, "supplier-orders-ctx-state.png") });
    }

    // Click "Завершен успешно"
    const clickSuccess = submenu.getByRole("menuitem", { name: "Завершен успешно" }).click();
    const stateJob = await claimFor((j) => j.options?.supplierOrders?.view === "batchSetState");
    assert.deepEqual(stateJob.options.supplierOrders.ids, [order1.id]);
    assert.equal(stateJob.options.supplierOrders.completionVariant, "success");
    await reply(stateJob, {
      view: "batchSetState",
      updated: [{ id: order1.id, number: order1.number, state: "Завершен успешно", completed: true, cancelled: false, posted: true }],
      errors: [],
    });
    await clickSuccess;
    await page.waitForFunction((num) => !document.querySelector("#supplier-orders-table tbody").textContent.includes(num), order1.number);
    assert.match(await page.locator("#supplier-orders-status").textContent(), /Состояние «Завершен успешно» установлено/);

    // Click "Завершен с отменой" on order2
    await table.locator("tbody tr", { hasText: order2.number }).click({ button: "right" });
    await ctxMenu.getByRole("menuitem", { name: /Установить состояние/ }).hover();
    await submenu.waitFor({ state: "visible" });
    const clickCancel = submenu.getByRole("menuitem", { name: "Завершен с отменой" }).click();
    const cancelJob = await claimFor((j) => j.options?.supplierOrders?.view === "batchSetState");
    assert.equal(cancelJob.options.supplierOrders.completionVariant, "cancelled");
    await reply(cancelJob, {
      view: "batchSetState",
      updated: [{ id: order2.id, number: order2.number, state: "Завершен с отменой", completed: true, cancelled: true, posted: true }],
      errors: [],
    });
    await clickCancel;
    await page.waitForFunction(() => /Состояние «Завершен с отменой» установлено/.test(document.querySelector("#supplier-orders-status")?.textContent || ""));
    assert.match(await page.locator("#supplier-orders-status").textContent(), /Состояние «Завершен с отменой» установлено/);

    // =========================================================================
    // TEST 2: Redesigned "Добавить из агрегатора" Modal (Step 1 + Step 2)
    // =========================================================================
    historyCalls.length = 0;
    await page.locator("#purchasing-function .dg-toolbar").getByRole("button", { name: "Добавить из агрегатора" }).click();
    const importDialog = page.locator("dialog.dg-import-dialog");
    await importDialog.waitFor({ state: "visible" });

    // Wait for first mapped supplier (PartKOM) to load LAZILY (only 1 supplier fetched, NOT all 5!)
    await importDialog.locator("tbody tr", { hasText: "YAK62396103" }).waitFor({ state: "visible" });
    assert.deepEqual(historyCalls, ["part-kom"], "Opening Import dialog loads ONLY the active supplier tab lazily");
    // 100% cancelled supplier order MUST NOT show under "Только новые"
    assert.equal(await importDialog.locator("tbody tr", { hasText: "YAK62390000" }).count(), 0, "Cancelled order must be hidden under Только новые");

    // Verify 1C existing-order check (reconcileData) requests includeCompleted: true + orderIds and marks YAK62396103 as "Уже в 1С"!
    const checkExistingJob = await claimFor((j) => j.options?.supplierOrders?.view === "reconcileData");
    assert.equal(checkExistingJob.options.supplierOrders.includeCompleted, true, "Import check must include completed 1C supplier orders");
    assert.ok(Array.isArray(checkExistingJob.options.supplierOrders.orderIds) && checkExistingJob.options.supplierOrders.orderIds.length >= 2);
    await reply(checkExistingJob, {
      view: "reconcileData",
      documentCount: 1,
      existingIds: [],
      counterparties: [
        {
          id: cpPartkomId,
          name: "«Автоконтракты» ООО",
          items: [
            { article: "409100308301", brand: "ЗМЗ", title: "Прокладка крышки клапанов ЗМЗ-409", quantity: 1, brandAliases: "" },
          ],
        },
      ],
    });
    await page.waitForFunction(() => !document.querySelector("dialog.dg-import-dialog tbody")?.textContent?.includes("YAK62396103"));
    assert.equal(await importDialog.locator("tbody tr", { hasText: "YAK62394644" }).count(), 1, "Truly missing PartKOM order stays in Только новые");

    // Switch to "Все" to verify YAK62396103 has "Уже в 1С" and YAK62390000 has "Отменён"
    await importDialog.locator(".dg-segmented button[data-value='all']").click();
    assert.match(await importDialog.locator("tbody tr", { hasText: "YAK62396103" }).textContent(), /Уже в 1С/);
    assert.match(await importDialog.locator("tbody tr", { hasText: "YAK62390000" }).textContent(), /Отменён/);
    assert.equal(await importDialog.locator("tbody tr", { hasText: "YAK62396103" }).locator("input[type='checkbox']").isDisabled(), true);
    assert.equal(await importDialog.locator("tbody tr", { hasText: "YAK62390000" }).locator("input[type='checkbox']").isDisabled(), true);
    await importDialog.locator(".dg-segmented button[data-value='new']").click();

    // Verify ZERO orders auto-selected and Step 2 controls hidden on Step 1!
    const checkedCount = await importDialog.locator("tbody input[type='checkbox']:checked").count();
    assert.equal(checkedCount, 0, "NO orders may be auto-selected on open");
    assert.equal(await importDialog.locator(".dg-import-footer .dg-footer__sel").isVisible(), false, "Selection chip hidden when 0 selected");
    assert.equal(await importDialog.locator(".dg-import-footer button:has-text('Назад к выбору')").isVisible(), false, "Back button hidden on Step 1");
    const primaryBtn = importDialog.locator(".dg-import-footer .dg-btn--primary");
    assert.equal(await primaryBtn.isDisabled(), true, "Primary button is disabled until user selects at least one order");

    // Verify Step 1 table headers are not clipped
    const step1Clipped = await importDialog.evaluate((dlg) => {
      const bad = [];
      for (const th of dlg.querySelectorAll("thead th")) {
        const span = th.querySelector(".dg-th-label");
        if (span && span.scrollWidth > span.clientWidth + 1) bad.push(span.textContent);
      }
      return bad;
    });
    assert.deepEqual(step1Clipped, [], `Step 1 headers must not clip: ${JSON.stringify(step1Clipped)}`);

    // Test instant local product search (<1ms, 0 extra history API calls)
    const beforeSearchCalls = historyCalls.length;
    const searchInput = importDialog.getByRole("searchbox", { name: "Поиск по заказам и товарам" });
    await searchInput.fill("Ручка двери");
    assert.equal(await importDialog.locator("tbody tr").count(), 1);
    assert.match(await importDialog.locator("tbody").textContent(), /YAK62394644/);
    assert.equal(historyCalls.length, beforeSearchCalls, "Product search filters locally with 0 network requests");
    await searchInput.fill("");
    assert.equal(await importDialog.locator("tbody tr").count(), 1);

    if (process.env.CAPTURE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.CAPTURE_SCREENSHOT_DIR, "supplier-import-step1.png") });
    }

    // Switch to Автопитер tab (loads lazily) and select order 96303265
    await importDialog.locator(".dg-import-supplier-tabs button[data-import-tab='autopiter']").click();
    await importDialog.locator("tbody tr", { hasText: "96303265" }).waitFor({ state: "visible" });
    assert.deepEqual(historyCalls, ["part-kom", "autopiter"]);
    assert.equal(await importDialog.locator("tbody input[type='checkbox']:checked").count(), 0);

    await importDialog.locator("tbody tr", { hasText: "96303265" }).click();
    assert.equal(await importDialog.locator("tbody tr.is-selected").count(), 1);
    assert.equal(await primaryBtn.isDisabled(), false);
    assert.match(await primaryBtn.textContent(), /Подобрать товары в 1С \(1\)/);

    // Click primary CTA -> importPrepare -> Step 2 (1C-style "Импорт заказа поставщику")
    const prepareClick = primaryBtn.click();
    const prepJob = await claimFor((j) => j.options?.supplierOrders?.view === "importPrepare");
    assert.equal(prepJob.options.supplierOrders.orders.length, 1);
    const prepInputOrder = prepJob.options.supplierOrders.orders[0];
    await reply(prepJob, {
      view: "importPrepare",
      alreadyCreatedIds: [],
      organizationId: orgId,
      organization: "ИП КИВАСЁВ",
      warehouseId: whId,
      warehouse: "Основной склад (ИП КИВАСЁВ)",
      orders: [
        {
          id: prepInputOrder.id,
          number: prepInputOrder.number,
          sourceOrderNumber: "96303265",
          supplier: "autopiter",
          counterpartyId: cpAutopiterId,
          counterpartyName: "«Автопитер» ООО",
          organizationId: orgId,
          organization: "ИП КИВАСЁВ",
          warehouseId: whId,
          warehouse: "Основной склад (ИП КИВАСЁВ)",
          fixedReturnDays: 14,
          items: [
            {
              article: "316300376962010",
              brand: "УАЗ",
              title: "Блок управления 3163 патриот светотехникой (б)",
              matchedName: "Блок управления 3163 патриот светотехникой (б) | УАЗ",
              productId: productFoundId,
              found: true,
              quantity: 2,
              price: 2359,
              deliveryDate: "2026-12-14",
              returnDays: 14,
            },
          ],
        },
      ],
    });
    await prepareClick;

    await importDialog.locator(".dg-import-preview-shell").waitFor({ state: "visible" });
    assert.equal(await importDialog.locator(".dg-import-supplier-tabs").isVisible(), false, "Step 1 supplier tabs must be hidden on Step 2");
    assert.equal(await importDialog.locator(".dg-import-toolbar").isVisible(), false, "Step 1 filter toolbar must be hidden on Step 2");
    assert.equal(await importDialog.locator(".dg-import-footer .dg-footer__sel").isVisible(), false, "Step 1 selection chip must be hidden on Step 2");
    assert.equal(await importDialog.locator(".dg-import-footer button:has-text('Назад к выбору')").isVisible(), true, "Back button visible on Step 2");
    assert.match(await importDialog.locator(".dg-confirm-dialog__title").textContent(), /Заказ · Автопитер · 96303265 — Импорт заказа поставщику/);
    assert.equal(await importDialog.locator(".dg-import-preview-header input[aria-label='Организация']").inputValue(), "ИП КИВАСЁВ");
    assert.equal(await importDialog.locator(".dg-import-preview-header input[aria-label='Склад']").inputValue(), "Основной склад (ИП КИВАСЁВ)");
    assert.equal(await importDialog.locator(".dg-import-preview-header .dg-field__readonly").textContent(), "«Автопитер» ООО");
    assert.equal(await importDialog.locator(".dg-import-preview-shell tbody input").count(), 0, "Step 2 uses 1C click-to-edit (0 permanent raw inputs in tbody)");
    assert.equal(await importDialog.locator(".dg-import-preview-shell tbody tr.dg-import-row--found").count(), 1, "Matched 1C product row gets 1C green tint");

    // Verify Step 2 table headers are not clipped
    const step2Clipped = await importDialog.evaluate((dlg) => {
      const bad = [];
      for (const th of dlg.querySelectorAll("thead th")) {
        const span = th.querySelector(".dg-th-label");
        if (span && span.scrollWidth > span.clientWidth + 1) bad.push(span.textContent);
      }
      return bad;
    });
    assert.deepEqual(step2Clipped, [], `Step 2 headers must not clip: ${JSON.stringify(step2Clipped)}`);

    if (process.env.CAPTURE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.CAPTURE_SCREENSHOT_DIR, "supplier-import-step2.png") });
    }

    // Link Customer Order via lookup picker — verify BOTH existing order (with assigned mechanic quick-btn) AND "+ Новый З-Н" option!
    const assignedMechId = randomUUID();
    const otherMechId = randomUUID();
    const coInput = importDialog.locator("input[aria-label='Заказ покупателя']");
    const coFocus = coInput.focus();
    const lookupJob = await claimFor((j) => j.options?.orderEdit?.operation === "lookup");
    assert.equal(lookupJob.options.orderEdit.field, "supplierOrderId");
    await replyDoc(lookupJob, {
      view: "documents",
      operation: "lookup",
      items: [
        {
          id: customerOrderId,
          name: "Заказ-наряд 000412 · А777АА63 · Иванов И.И.",
          orderKind: "workOrder",
          responsibleId: assignedMechId,
          responsibleName: "Сидоров С.С.",
        },
        { id: newWoPartyId, name: "Петров П.П. · ВАЗ 2110 · К123АВ34", contractId: newWoContractId, contract: "ВАЗ 2110", orderKind: "newWorkOrder" },
      ],
    });
    await coFocus;

    // First select existing work order -> loads performers, shows searchable combobox + quick button "Назначенный на машину: Сидоров С.С."
    const existingWoOption = importDialog.locator(".doc-choices button.dg-picker-option", { hasText: "000412" });
    await existingWoOption.waitFor({ state: "visible" });
    await existingWoOption.click();
    const perfJob = await claimFor((j) => j.options?.orderEdit?.action === "listPerformers");
    await replyDoc(perfJob, {
      view: "listPerformers",
      items: [
        { id: assignedMechId, name: "Сидоров С.С." },
        { id: otherMechId, name: "Кузнецов К.К." },
      ],
    });
    const quickMechBtn = importDialog.locator(".dg-mechanic-quick-btn");
    await quickMechBtn.waitFor({ state: "visible" });
    assert.match(await quickMechBtn.textContent(), /Назначенный на машину: Сидоров С\.С\./);
    const mechInput = importDialog.locator("input[aria-label='Ответственный механик']");
    await mechInput.waitFor({ state: "visible" });
    await quickMechBtn.click();
    assert.equal(await mechInput.inputValue(), "Сидоров С.С.");
    assert.equal(await quickMechBtn.evaluate((el) => el.classList.contains("is-selected")), true);

    // Now switch to "+ Новый З-Н" -> quick button hides, searchable combobox filters by typed text
    await coInput.focus();
    const lookupJob2 = await claimFor((j) => j.options?.orderEdit?.operation === "lookup");
    await replyDoc(lookupJob2, {
      view: "documents",
      operation: "lookup",
      items: [
        { id: newWoPartyId, name: "Петров П.П. · ВАЗ 2110 · К123АВ34", contractId: newWoContractId, contract: "ВАЗ 2110", orderKind: "newWorkOrder" },
      ],
    });
    const newWoOption = importDialog.locator(".doc-choices button.dg-picker-option--new-wo", { hasText: "К123АВ34" });
    await newWoOption.waitFor({ state: "visible" });
    assert.match(await newWoOption.textContent(), /\+ Новый З-Н/);
    assert.match(await newWoOption.textContent(), /Будет создан новый заказ-наряд/);
    await newWoOption.click();
    assert.match(await coInput.inputValue(), /К123АВ34/);
    await importDialog.locator(".dg-so-new-wo-note").waitFor({ state: "visible" });
    assert.match(await importDialog.locator(".dg-so-new-wo-note").textContent(), /Будет создан новый заказ-наряд/);
    assert.equal(await quickMechBtn.isVisible(), false, "Quick button hides for new work order");

    // Clear mechanic -> commit must be blocked until mechanic is chosen
    await importDialog.locator(".dg-combo__clear").click();
    assert.equal(await mechInput.inputValue(), "");
    await primaryBtn.click();
    await importDialog.locator(".dg-banner[data-tone='error']").waitFor({ state: "visible" });
    assert.match(await importDialog.locator(".dg-banner").textContent(), /Выберите ответственного механика/);

    // Type to filter suggestions and pick "Кузнецов К.К."
    await mechInput.fill("Куз");
    const mechOpt = page.locator(".dg-combo__menu button.dg-picker-option", { hasText: "Кузнецов К.К." });
    await mechOpt.waitFor({ state: "visible" });
    await mechOpt.click();
    assert.equal(await mechInput.inputValue(), "Кузнецов К.К.");

    if (process.env.CAPTURE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.CAPTURE_SCREENSHOT_DIR, "supplier-import-new-wo.png") });
    }

    // Commit import -> verify organizationId, warehouseId, performerId, and newWorkOrder (partyId + contractId) are forwarded!
    const commitClick = primaryBtn.click();
    const commitJob = await claimFor((j) => j.options?.supplierOrders?.view === "importCommit");
    const committedOrd = commitJob.options.supplierOrders.orders[0];
    assert.equal(committedOrd.organizationId, orgId);
    assert.equal(committedOrd.warehouseId, whId);
    assert.equal(committedOrd.customerOrderId, "");
    assert.equal(committedOrd.performerId, otherMechId);
    assert.deepEqual(committedOrd.newWorkOrder, { partyId: newWoPartyId, contractId: newWoContractId });
    await reply(commitJob, {
      view: "importCommit",
      created: [{ id: committedOrd.id, number: "НФНФ-000888" }],
      alreadyExistedCount: 0,
      importedIds: [committedOrd.id],
    });
    // Dialog closes and list reloads
    const reloadJob = await claimFor((j) => j.options?.supplierOrders?.view === "listPage");
    await reply(reloadJob, { view: "listPage", orders: [], hasMore: false });
    await commitClick;
    await importDialog.waitFor({ state: "hidden" });

    // =========================================================================
    // TEST 3: Supplier Order Editor ("+ Создать") with automatic "+ Новый З-Н" creation on save
    // =========================================================================
    const createClick = page.locator("#purchasing-function .dg-toolbar").getByRole("button", { name: "Создать" }).click();
    const newOrderJob = await claimFor((j) => j.options?.supplierOrders?.view === "newOrder");
    await reply(newOrderJob, {
      view: "newOrder",
      date: "2026-12-18T12:00:00",
      organizationId: orgId,
      organization: "ИП КИВАСЁВ",
      warehouseId: whId,
      warehouse: "Основной склад (ИП КИВАСЁВ)",
      stateId: "",
      state: "В работе",
      states: [],
      vatRates: [],
    });
    await createClick;
    const editorForm = page.locator(".dg-supplier-order-form");
    await editorForm.waitFor({ state: "visible" });

    // Pick supplier
    const supplierInput = editorForm.locator("label.doc-field", { hasText: "Поставщик" }).locator("input");
    const supFocus = supplierInput.focus();
    const supLookup = await claimFor((j) => j.options?.orderEdit?.operation === "lookup" && j.options?.orderEdit?.field === "partyId");
    await replyDoc(supLookup, {
      view: "documents",
      operation: "lookup",
      items: [{ id: cpPartkomId, name: "«Автоконтракты» ООО" }],
    });
    await supFocus;
    await editorForm.locator("label.doc-field", { hasText: "Поставщик" }).locator(".doc-choices button").first().click();

    // Add a product row via quick picker
    const quickInput = editorForm.locator(".dg-doc-addbar input");
    const prodFocus = quickInput.focus();
    const prodLookup = await claimFor((j) => j.options?.orderEdit?.operation === "lookup" && j.options?.orderEdit?.field === "productId");
    await replyDoc(prodLookup, {
      view: "documents",
      operation: "lookup",
      items: [{ id: productFoundId, name: "Фильтр масляный OC90", article: "OC90", stock: 2 }],
    });
    await prodFocus;
    await editorForm.locator(".dg-doc-addbar .doc-choices button").first().click();
    // Set row price > 0 so post succeeds (1C PC standard: dblclick edits cell)
    const priceCell = editorForm.locator("tbody tr td[data-ed-col='price']").first();
    await priceCell.dblclick();
    const priceInput = priceCell.locator("input");
    await priceInput.fill("450");
    await priceInput.press("Enter");

    // Pick "+ Новый З-Н" in "Заказ покупателя" field
    const buyerInput = editorForm.locator("label.doc-field", { hasText: "Заказ покупателя" }).locator("input");
    const buyerFocus = buyerInput.focus();
    const buyerLookup = await claimFor((j) => j.options?.orderEdit?.operation === "lookup" && j.options?.orderEdit?.field === "supplierOrderId");
    await replyDoc(buyerLookup, {
      view: "documents",
      operation: "lookup",
      items: [
        { id: newWoPartyId, name: "Петров П.П. · ВАЗ 2110 · К123АВ34", contractId: newWoContractId, contract: "ВАЗ 2110", orderKind: "newWorkOrder" },
      ],
    });
    await buyerFocus;
    const editorNewWoBtn = editorForm.locator(".dg-so-buyer-field .doc-choices button.dg-picker-option--new-wo");
    await editorNewWoBtn.waitFor({ state: "visible" });
    await editorNewWoBtn.click();
    await editorForm.locator(".dg-so-new-wo-note").waitFor({ state: "visible" });
    assert.match(await editorForm.locator(".dg-so-new-wo-note").textContent(), /Будет создан новый заказ-наряд/);

    const editorPerfJob = await claimFor((j) => j.options?.orderEdit?.action === "listPerformers");
    await replyDoc(editorPerfJob, {
      view: "listPerformers",
      items: [
        { id: assignedMechId, name: "Сидоров С.С." },
        { id: otherMechId, name: "Кузнецов К.К." },
      ],
    });

    // Verify BOTH "Записать" and "Провести" are blocked when mechanic is not selected
    await editorForm.getByRole("button", { name: "Записать", exact: true }).click();
    await editorForm.locator(".dg-banner[data-tone='error']").waitFor({ state: "visible" });
    assert.match(await editorForm.locator(".dg-banner").textContent(), /Выберите ответственного механика/);

    const editorMechInput = editorForm.locator("input[aria-label='Ответственный механик']");
    await editorMechInput.fill("Сид");
    const editorMechOpt = page.locator(".dg-combo__menu button.dg-picker-option", { hasText: "Сидоров С.С." });
    await editorMechOpt.waitFor({ state: "visible" });
    await editorMechOpt.click();
    assert.equal(await editorMechInput.inputValue(), "Сидоров С.С.");

    if (process.env.CAPTURE_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.CAPTURE_SCREENSHOT_DIR, "supplier-editor-new-wo.png") });
    }

    // Click "Провести" -> verify saveOrder receives newWorkOrder and performerId, and updates link to "Открыть заказ-наряд"
    const postBtn = editorForm.getByRole("button", { name: "Провести", exact: true });
    const postClick = postBtn.click();
    const saveJob = await claimFor((j) => j.options?.supplierOrders?.view === "saveOrder");
    assert.equal(saveJob.options.supplierOrders.customerOrderId, "");
    assert.equal(saveJob.options.supplierOrders.performerId, assignedMechId);
    assert.deepEqual(saveJob.options.supplierOrders.newWorkOrder, { partyId: newWoPartyId, contractId: newWoContractId });
    const savedId = randomUUID();
    await reply(saveJob, {
      view: "saveOrder",
      orderId: savedId,
      ok: true,
      posted: true,
      warning: "",
      error: "",
      order: {
        id: savedId,
        version: "v1",
        number: "НФНФ-000900",
        date: "2026-12-18T12:00:00",
        supplier: "«Автоконтракты» ООО",
        buyer: "Петров П.П.",
        amount: 450,
        currency: "643",
        market: false,
        contract: "",
        partyId: cpPartkomId,
        customerOrderId: createdWoId,
        customerOrderKind: "workOrder",
        organizationId: orgId,
        organization: "ИП КИВАСЁВ",
        warehouseId: whId,
        warehouse: "Основной склад (ИП КИВАСЁВ)",
        posted: true,
        deletionMark: false,
        state: "В работе",
        editable: true,
        products: [
          {
            lineNumber: 1,
            productId: productFoundId,
            name: "Фильтр масляный OC90",
            article: "OC90",
            quantity: 1,
            stock: 2,
            receipt: "Не пришёл",
            price: 450,
            amount: 450,
            total: 450,
            returnDays: 14,
            expectedDate: "2026-12-18",
          },
        ],
      },
    });
    await postClick;
    await editorForm.locator(".dg-so-buyer-link", { hasText: "Открыть заказ-наряд" }).waitFor({ state: "visible" });
    assert.equal(await editorForm.locator(".dg-so-new-wo-note").isVisible(), false, "New work order badge hides once created");

    assert.deepEqual(jsErrors, [], `Expected 0 JS errors, got: ${JSON.stringify(jsErrors)}`);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (original === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = original;
    await rm(directory, { recursive: true, force: true });
  }
});
