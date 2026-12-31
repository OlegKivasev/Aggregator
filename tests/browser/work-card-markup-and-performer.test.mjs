import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const secret = "isolated-work-card-markup-performer-secret";
const workerHeader = { Authorization: `Bearer ${secret}` };

test("work rows apply +5% on card payment, toggle with cashPayment, skip legal entities, and keep performer empty by default", async () => {
  const dir = await mkdtemp(join(tmpdir(), "work-card-markup-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const workZeroPriceId = randomUUID();
  const workPricedId = randomUUID();
  const workCommittedId = randomUUID();
  const committedRowId = randomUUID();
  const perf1Id = randomUUID();
  const perf2Id = randomUUID();
  const performersList = [
    { id: perf1Id, name: "Мусин Максим Владимирович" },
    { id: perf2Id, name: "Петров Алексей" },
  ];

  const physOrderId = randomUUID();
  const legalOrderId = randomUUID();

  const physCard = {
    documentId: physOrderId,
    number: "НФНФ-002536",
    date: "2026-12-17T14:42:18",
    vehicleName: "Skoda Fabia I С865РХ116",
    status: "В работе",
    responsibleFio: "Мусин Максим Владимирович",
    contactPhone: "89276567943",
    goodsReadiness: { totalPositions: 0, availablePositions: 0 },
    paymentStatus: "payment_required",
    amountDue: 1000,
  };

  const legalCard = {
    documentId: legalOrderId,
    number: "НФНФ-002537",
    date: "2026-12-17T15:00:00",
    vehicleName: "Lada Largus",
    counterpartyName: "ООО Ромашка",
    status: "В работе",
    responsibleFio: "Мусин Максим Владимирович",
    goodsReadiness: { totalPositions: 0, availablePositions: 0 },
    paymentStatus: "paid",
    amountDue: 0,
  };

  let physDetails = {
    header: {
      organization: "ИП КИВАСЁВ",
      warehouse: "Основной склад (ИП КИВАСЁВ)",
      kind: "Основной",
      contractName: "Основной договор",
      startedAt: "",
      finishedAt: "",
      paidAt: "",
      certificateCount: 0,
      certificateAmount: 0,
      posted: true,
    },
    customer: "Skoda Fabia I С865РХ116",
    contract: "Основной договор",
    isLegalEntity: false,
    mileage: 0,
    vin: "XW8EH45J3DK555773",
    keySlot: 0,
    cashPayment: false,
    requireGoodsPerformer: false,
    total: 1050,
    cashTotal: 1000,
    cardTotal: 1050,
    paidAmount: 0,
    discountAmount: 0,
    discountPercent: 0,
    goods: [],
    work: [
      {
        rowId: committedRowId,
        lineNumber: 1,
        productId: workCommittedId,
        name: "Замена масла ДВС",
        performer: "Петров Алексей",
        performerId: perf2Id,
        price: 1050,
        basePrice: 1000,
        hours: 1,
        multiplier: 1,
        total: 1050,
        seller: "Администратор 1С",
      },
    ],
  };

  const legalDetails = {
    header: {
      organization: "ИП КИВАСЁВ",
      warehouse: "Основной склад (ИП КИВАСЁВ)",
      kind: "Основной",
      contractName: "Основной договор",
      startedAt: "",
      finishedAt: "",
      paidAt: "",
      certificateCount: 0,
      certificateAmount: 0,
      posted: true,
    },
    customer: "ООО Ромашка",
    contract: "Основной договор",
    isLegalEntity: true,
    mileage: 0,
    vin: "",
    keySlot: 0,
    cashPayment: false,
    requireGoodsPerformer: false,
    total: 0,
    cashTotal: null,
    cardTotal: 0,
    paidAmount: 0,
    discountAmount: 0,
    discountPercent: 0,
    goods: [],
    work: [],
  };

  const catalogWorks = [
    { id: workZeroPriceId, itemType: "work", name: "Диагностика топливных форсунок", article: "", brand: "", stock: null, price: 0 },
    { id: workPricedId, itemType: "work", name: "Компьютерная диагностика", article: "", brand: "", stock: null, price: 200 },
  ];

  const applyCalls = [];
  let stopWorkers = false;
  let browser;
  let repairsWorkerLoop;
  let stockWorkerLoop;

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (path, data, headers = {}) => fetch(`${origin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    });

    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password: "test-admin-password" }))
      .headers.get("set-cookie").split(";", 1)[0];
    const adminUsers = (await (await fetch(`${origin}/api/users`, { headers: { Cookie: adminCookie } })).json()).users;
    const adminUser = adminUsers.find((u) => u.isAdmin);
    const adminOneCId = randomUUID();
    assert.equal((await fetch(`${origin}/api/users`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        id: adminUser.id,
        fio: adminUser.fio,
        permissions: adminUser.permissions,
        oneCUser: { id: adminOneCId, name: "Администратор 1С" },
      }),
    })).status, 200);

    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const nomenclatureHeader = { Authorization: `Bearer ${token}` };

    assert.equal((await post("/api/integration/1c/repairs", physCard, workerHeader)).status, 200);
    assert.equal((await post("/api/integration/1c/repairs", legalCard, workerHeader)).status, 200);

    repairsWorkerLoop = (async () => {
      while (!stopWorkers) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: workerHeader });
          if (!res.ok) break;
          const job = (await res.json()).request;
          if (!job) continue;
          const docId = job.documentIds?.[0];
          const isLegal = docId === legalOrderId;
          await post("/api/integration/1c/repairs/refresh/results", {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "success",
            repairs: [isLegal ? legalCard : physCard],
            removedDocumentIds: [],
            ...(job.includeDetails ? { details: isLegal ? legalDetails : physDetails } : {}),
          }, workerHeader);
        } catch {
          if (stopWorkers) break;
        }
      }
    })();

    stockWorkerLoop = (async () => {
      while (!stopWorkers) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=46&waitSeconds=1`, { headers: nomenclatureHeader });
          if (!res.ok) break;
          const job = (await res.json()).request;
          if (!job) continue;
          const oe = job.options?.orderEdit;
          if (!oe) continue;
          let orderEdit = null;
          if (oe.action === "listPerformers") {
            orderEdit = { view: "listPerformers", items: performersList };
          } else if (oe.action === "searchCatalog") {
            const q = (oe.query || "").toLowerCase();
            orderEdit = {
              view: "searchCatalog",
              itemType: oe.itemType,
              items: catalogWorks.filter((item) => item.name.toLowerCase().includes(q)),
            };
          } else if (oe.action === "applyAdminChanges") {
            applyCalls.push(oe);
            orderEdit = {
              view: "applyAdminChanges",
              ok: true,
              documentId: oe.documentId,
              posted: oe.post !== false,
              addedCount: (oe.addItems || []).length,
              updatedCount: (oe.updateItems || []).length,
              deletedCount: 0,
              approvedCount: 0,
              rejectedCount: 0,
              draftsCount: 0,
              missingDraftsCount: 0,
              card: oe.documentId === legalOrderId ? legalCard : physCard,
              details: oe.documentId === legalOrderId ? legalDetails : physDetails,
              drafts: [],
            };
          }
          if (orderEdit) {
            await post("/api/integration/1c/nomenclature/stock-results", {
              requestId: job.id,
              leaseId: job.leaseId,
              status: "completed",
              products: [],
              hasMore: false,
              orderEdit,
            }, nomenclatureHeader);
          }
        } catch {
          if (stopWorkers) break;
        }
      }
    })();

    await new Promise((r) => setTimeout(r, 150));

    browser = await chromium.launch();
    const pageErrors = [];
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.fill("#auth-fio", "Администратор");
    await page.fill("#auth-password", "test-admin-password");
    await page.click("#auth-login-button");
    await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:repairs"]').click();

    // 1. Open physical-person work order (card payment: cashPayment=false)
    const physRow = page.locator(`#repairs-pc-mount tbody tr.dg-row[data-repair-document-id="${physOrderId}"]`);
    await physRow.waitFor({ state: "visible", timeout: 10000 });
    await physRow.dblclick();
    await page.waitForSelector("dialog.repair-order[open]", { timeout: 10000 });

    // Header must NOT have the old «Оплата наличными» checkbox; only footer toggle is used
    assert.equal(await page.locator('.dg-ro-header label.dg-checkbox-field input[type="checkbox"]').count(), 0, "Cash payment checkbox must be removed from PC header");
    const payCashBtn = page.locator('dialog.repair-order[open] .repair-order-footer .repair-order-payment [data-payment="cash"]');
    const payCardBtn = page.locator('dialog.repair-order[open] .repair-order-footer .repair-order-payment [data-payment="card"]');
    assert.equal(await payCashBtn.isVisible(), true);
    assert.equal(await payCardBtn.getAttribute("aria-pressed"), "true");

    // Switch to Работы tab
    await page.locator('dialog.repair-order[open] .dg-tab', { hasText: "Работы" }).click();
    await page.waitForSelector('#repair-order-work [data-order-add-row="work"]', { timeout: 5000 });

    // Committed work row starts at 1 050,00 under card -> toggling Наличными strips +5% to 1 000,00!
    const initCommittedRow = page.locator('#repair-order-work tr.order-committed-row').first();
    assert.equal((await initCommittedRow.locator('td[data-dg-edit-cell="price"]').innerText()).replace(/\u00a0/g, " ").trim(), "1 050,00");
    await payCashBtn.click();
    assert.equal(await payCashBtn.getAttribute("aria-pressed"), "true");
    assert.equal((await page.locator('#repair-order-work tr.order-committed-row').first().locator('td[data-dg-edit-cell="price"]').innerText()).replace(/\u00a0/g, " ").trim(), "1 000,00", "Switching to cash toggle must strip +5% from committed work row");
    await payCardBtn.click();
    assert.equal(await payCardBtn.getAttribute("aria-pressed"), "true");
    assert.equal((await page.locator('#repair-order-work tr.order-committed-row').first().locator('td[data-dg-edit-cell="price"]').innerText()).replace(/\u00a0/g, " ").trim(), "1 050,00", "Switching back to card toggle must restore +5% on committed work row");

    // Add work #1 (catalog price = 0)
    await page.click('#repair-order-work [data-order-add-row="work"]');
    const searchInput1 = page.locator('#repair-order-work tr.order-inline-row').first().locator('[data-order-row-search="work"]');
    await searchInput1.fill("Диагностика топливных");
    await page.locator('.order-composer__option:visible').first().click();

    const row1 = page.locator('#repair-order-work tr.order-inline-row').first();
    const perfCell1 = row1.locator('td[data-dg-edit-cell="performer"]');
    // After picking a work, 1C-style inline chain immediately opens Performer combobox (empty, NO «Не указан» option)
    const perfComboInput = perfCell1.locator('[data-order-performer-input="true"]');
    await perfComboInput.waitFor({ state: "visible" });
    assert.equal(await perfComboInput.inputValue(), "", "New work performer must be empty, NOT Ответственный");
    assert.equal(await perfComboInput.getAttribute("placeholder"), "Выберите исполнителя");
    assert.equal(await perfCell1.locator('.order-performer-combo__option.is-default').count(), 0, "Work performer dropdown must not offer empty «Не указан» option");
    await perfComboInput.press("Escape");
    assert.equal((await perfCell1.innerText()).trim(), "—", "New work performer must be empty dash, NOT Ответственный");
    assert.equal(await perfCell1.evaluate((el) => el.classList.contains("dg-cell-required")), true, "Closing combobox without picking must keep red empty highlight");
    assert.equal(await perfCell1.evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(254, 242, 242)", "Empty work performer cell must have red tint background");

    // Enter 100 in Price cell -> must become 105,00 (card +5% markup)
    const priceCell1 = row1.locator('td[data-dg-edit-cell="price"]');
    const totalCell1 = row1.locator('td[data-dg-edit-cell="total"]');
    await priceCell1.dblclick();
    const priceInp1 = priceCell1.locator('[data-order-row-price="true"]');
    await priceInp1.fill("100");
    await priceInp1.press("Enter");
    assert.equal((await priceCell1.innerText()).trim(), "105,00", "Work price under card payment must include +5%");
    assert.equal((await totalCell1.innerText()).trim(), "105,00", "Work total under card payment must include +5%");

    // Re-open Price cell and press Enter WITHOUT changing value -> must stay 105,00 (NO double +5%!)
    await priceCell1.dblclick();
    await priceCell1.locator('[data-order-row-price="true"]').press("Enter");
    assert.equal((await priceCell1.innerText()).trim(), "105,00", "Re-committing unchanged work price must not re-apply +5%");

    // Add work #2 with catalog base price 200 -> immediately shows 210,00
    await page.click('#repair-order-work [data-order-add-row="work"]');
    const searchInput2 = page.locator('#repair-order-work tr.order-inline-row').first().locator('[data-order-row-search="work"]');
    await searchInput2.fill("Компьютерная диагностика");
    await page.locator('.order-composer__option:visible').first().click();

    const row2 = page.locator('#repair-order-work tr.order-inline-row').first();
    assert.equal((await row2.locator('td[data-dg-edit-cell="price"]').innerText()).trim(), "210,00", "Catalog work price 200 must show 210,00 for card payment");
    // Press Escape to leave work #2 performer empty briefly for toggle check
    await row2.locator('td[data-dg-edit-cell="performer"] [data-order-performer-input="true"]').press("Escape");
    assert.equal((await row2.locator('td[data-dg-edit-cell="performer"]').innerText()).trim(), "—");

    // Toggle «Наличными» ON via footer toggle -> both staged works AND committed work drop back to base prices!
    await payCashBtn.click();
    assert.equal((await page.locator('#repair-order-work tr.order-inline-row').first().locator('td[data-dg-edit-cell="price"]').innerText()).trim(), "200,00", "Switching to cash must remove +5% from work #2");
    assert.equal((await page.locator('#repair-order-work tr.order-inline-row').nth(1).locator('td[data-dg-edit-cell="price"]').innerText()).trim(), "100,00", "Switching to cash must remove +5% from work #1");
    assert.equal((await page.locator('#repair-order-work tr.order-committed-row').first().locator('td[data-dg-edit-cell="price"]').innerText()).replace(/\u00a0/g, " ").trim(), "1 000,00", "Switching to cash must remove +5% from committed work");

    // Toggle «Картой» back ON -> returns to 210,00, 105,00 and 1 050,00
    await payCardBtn.click();
    assert.equal((await page.locator('#repair-order-work tr.order-inline-row').first().locator('td[data-dg-edit-cell="price"]').innerText()).trim(), "210,00");
    assert.equal((await page.locator('#repair-order-work tr.order-inline-row').nth(1).locator('td[data-dg-edit-cell="price"]').innerText()).trim(), "105,00");
    assert.equal((await page.locator('#repair-order-work tr.order-committed-row').first().locator('td[data-dg-edit-cell="price"]').innerText()).replace(/\u00a0/g, " ").trim(), "1 050,00");

    // Enter manual Total = 300 on work #2 -> final sale total stays 300,00 (no second +5% like in 1C)
    const totalCell2 = page.locator('#repair-order-work tr.order-inline-row').first().locator('td[data-dg-edit-cell="total"]');
    await totalCell2.dblclick();
    const totalInp2 = totalCell2.locator('[data-order-row-total="true"]');
    await totalInp2.fill("300");
    await totalInp2.press("Enter");
    assert.equal((await page.locator('#repair-order-work tr.order-inline-row').first().locator('td[data-dg-edit-cell="price"]').innerText()).trim(), "300,00");
    assert.equal((await page.locator('#repair-order-work tr.order-inline-row').first().locator('td[data-dg-edit-cell="total"]').innerText()).trim(), "300,00");

    // Edit committed work row: change price to 400 -> becomes 420,00
    const committedRow = page.locator('#repair-order-work tr.order-committed-row').first();
    const committedPrice = committedRow.locator('td[data-dg-edit-cell="price"]');
    await committedPrice.dblclick();
    await committedPrice.locator('[data-order-committed-price]').fill("400");
    await committedPrice.locator('[data-order-committed-price]').press("Enter");
    assert.equal((await committedPrice.innerText()).trim(), "420,00", "Edited committed work price must include +5%");

    // Re-open committed work price and press Enter without editing -> stays 420,00
    await committedPrice.dblclick();
    await committedPrice.locator('[data-order-committed-price]').press("Enter");
    assert.equal((await committedPrice.innerText()).trim(), "420,00");

    const committedPerf = committedRow.locator('td[data-dg-edit-cell="performer"]');
    assert.equal(await committedPerf.evaluate((el) => el.classList.contains("dg-cell-required")), false, "Assigned committed work performer must not have red highlight");

    // Trying to post while work #1 / #2 have empty performer MUST be blocked!
    await page.click("[data-order-pc-save='post']");
    await page.waitForFunction(
      () => /Укажите исполнителя/u.test(document.querySelector(".dg-ro-banner")?.textContent || ""),
      { timeout: 5000 },
    );
    assert.equal(applyCalls.length, 0, "Posting must be blocked when a work has empty performer");

    // Assign performers to both new works
    await page.locator('#repair-order-work tr.order-inline-row').first().locator('td[data-dg-edit-cell="performer"]').dblclick();
    await page.locator('#repair-order-work tr.order-inline-row').first().locator('.order-performer-combo__option', { hasText: "Мусин Максим Владимирович" }).click();
    await page.locator('#repair-order-work tr.order-inline-row').nth(1).locator('td[data-dg-edit-cell="performer"]').dblclick();
    await page.locator('#repair-order-work tr.order-inline-row').nth(1).locator('.order-performer-combo__option', { hasText: "Петров Алексей" }).click();

    // Post and check payload sent to 1C
    await page.click("[data-order-pc-save='post']");
    await page.waitForFunction(
      () => document.querySelector(".dg-ro-banner")?.textContent?.includes("провед")
        || document.querySelector("[data-order-pc-save='post']")?.disabled,
      { timeout: 10000 },
    );
    assert.equal(applyCalls.length, 1);
    const call = applyCalls[0];
    assert.equal(call.addItems.length, 2);
    const addedZero = call.addItems.find((i) => i.productId === workZeroPriceId);
    const addedPriced = call.addItems.find((i) => i.productId === workPricedId);
    assert.equal(addedZero.price, 105);
    assert.equal(addedZero.performerId, perf2Id);
    assert.equal(addedPriced.price, 300);
    assert.equal(addedPriced.performerId, perf1Id);
    assert.equal(call.updateItems.length, 1);
    assert.equal(call.updateItems[0].price, 420);

    // Toggle «Наличными» and save -> sends header.cashPayment = true to 1C!
    await payCashBtn.click();
    assert.equal(await payCashBtn.getAttribute("aria-pressed"), "true");
    assert.equal((await page.locator('#repair-order-work tr.order-committed-row').first().locator('td[data-dg-edit-cell="price"]').innerText()).replace(/\u00a0/g, " ").trim(), "1 000,00");
    await page.click("[data-order-pc-save='post']");
    await page.waitForFunction(
      () => document.querySelector("[data-order-pc-save='post']")?.disabled,
      { timeout: 10000 },
    );
    assert.equal(applyCalls.length, 2);
    assert.equal(applyCalls[1].header?.cashPayment, true, "Toggling Наличными and posting must send header.cashPayment=true to 1C");

    // 2. Legal entity work order: NO +5% markup even when cashPayment=false, and payment toggle is hidden!
    await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:repairs"]').click();
    const legalRow = page.locator(`#repairs-pc-mount tbody tr.dg-row[data-repair-document-id="${legalOrderId}"]`);
    await legalRow.waitFor({ state: "visible", timeout: 10000 });
    await legalRow.dblclick();
    await page.waitForFunction(
      () => [...document.querySelectorAll('.dg-ro-header input')].some((el) => el.value === "НФНФ-002537"),
      { timeout: 10000 },
    );
    assert.equal(await page.locator('dialog.repair-order[open] .repair-order-footer .repair-order-payment').isVisible(), false, "Payment toggle must be hidden for legal entity");

    await page.locator('dialog.repair-order[open] .dg-tab', { hasText: "Работы" }).click();
    await page.click('#repair-order-work [data-order-add-row="work"]');
    await page.locator('#repair-order-work tr.order-inline-row').first().locator('[data-order-row-search="work"]').fill("Диагностика топливных");
    await page.locator('.order-composer__option:visible').first().click();

    const legalWorkRow = page.locator('#repair-order-work tr.order-inline-row').first();
    await legalWorkRow.locator('td[data-dg-edit-cell="performer"] [data-order-performer-input="true"]').press("Escape");
    assert.equal((await legalWorkRow.locator('td[data-dg-edit-cell="performer"]').innerText()).trim(), "—");
    const legalPriceCell = legalWorkRow.locator('td[data-dg-edit-cell="price"]');
    await legalPriceCell.dblclick();
    await legalPriceCell.locator('[data-order-row-price="true"]').fill("100");
    await legalPriceCell.locator('[data-order-row-price="true"]').press("Enter");
    assert.equal((await legalPriceCell.innerText()).trim(), "100,00", "Legal entity work must NOT get +5% card markup");

    // 3. Mobile viewport (390x844): verify input markup & placeholder & 0 overflow
    const mobContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await mobContext.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"));
    const mobPage = await mobContext.newPage();
    mobPage.setDefaultTimeout(10_000);
    mobPage.on("pageerror", (err) => pageErrors.push(err.message));
    await mobPage.goto(origin, { waitUntil: "domcontentloaded" });
    await mobPage.fill("#auth-fio", "Администратор");
    await mobPage.fill("#auth-password", "test-admin-password");
    await mobPage.click("#auth-login-button");
    const mobRepairsNav = mobPage.locator("#app-nav-repairs, [data-function='repairs'], button:has-text('Заказ-наряды')").first();
    await mobRepairsNav.waitFor({ state: "visible", timeout: 10000 });
    await mobRepairsNav.click();
    const mobRowSel = `tr[data-repair-document-id="${physOrderId}"] .repair-order-link`;
    await mobPage.waitForSelector(mobRowSel, { timeout: 10000 });
    await mobPage.locator(mobRowSel).first().click();
    await mobPage.waitForSelector("dialog.repair-order[open]", { timeout: 10000 });
    await mobPage.waitForSelector('#repair-order-work [data-order-add-row="work"]', { timeout: 10000 });
    await mobPage.click('#repair-order-work [data-order-add-row="work"]');
    await mobPage.locator('#repair-order-work tr.order-inline-row').first().locator('[data-order-row-search="work"]').fill("Диагностика топливных");
    await mobPage.locator('.order-composer__option:visible').first().click();
    const mobWorkRow = mobPage.locator('#repair-order-work tr.order-inline-row').first();
    const mobPerfInp = mobWorkRow.locator('[data-order-performer-input="true"]');
    assert.equal(await mobPerfInp.getAttribute("placeholder"), "Выберите исполнителя");
    assert.equal(await mobPerfInp.evaluate((el) => el.classList.contains("dg-required-empty")), true, "Mobile empty work performer input must be highlighted red");
    const mobPriceInp = mobWorkRow.locator('[data-order-row-price="true"]');
    await mobPriceInp.fill("100");
    await mobPriceInp.blur();
    assert.equal(await mobPriceInp.inputValue(), "105", "Mobile work price input must apply +5% on commit");
    const mobOverflow = await mobPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(mobOverflow <= 1, `Mobile horizontal overflow detected: ${mobOverflow}px`);
    await mobContext.close();

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    stopWorkers = true;
    await browser?.close().catch(() => {});
    server.close();
    server.closeAllConnections?.();
    await Promise.allSettled([repairsWorkerLoop, stockWorkerLoop]);
    if (previous[0] === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previous[0];
    if (previous[1] === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET;
    else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
});
