import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("All 9 UI improvements: cart badge in nomenclature & card, stock row highlight, sold date=today, separate search tabs, Ctrl+K quick search, hide empty goods/works, resizable persistent order columns, scanned green row, pricing stock qty", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-ui-improvements-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass-9");

  const mockOffers = [
    {
      offerId: "11111111-1111-4111-8111-111111111111",
      supplier: "armtek",
      brand: "MANN",
      article: "W712/75",
      title: "Фильтр масляный MANN W712/75",
      warehouse: "Москва",
      deliveryDate: "2026-12-14",
      quantity: 12,
      price: 520,
      isAnalog: false,
    },
    {
      offerId: "22222222-2222-4222-8222-222222222222",
      supplier: "rossko",
      brand: "FILTRON",
      article: "OP570",
      title: "Фильтр масляный FILTRON OP570",
      warehouse: "Самара",
      deliveryDate: "2026-12-15",
      quantity: 5,
      price: 390,
      isAnalog: false,
    },
  ];

  const server = createAggregatorServer({
    application: {
      streamSearch: async ({ article }, emit) => {
        for (const offer of mockOffers) emit({ type: "result", result: offer });
        emit({ type: "supplier_status", supplier: "armtek", status: "completed" });
        emit({ type: "search_completed", article });
      },
      listSupplierSessions: () => [],
    },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  try {
    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const mockProducts = [
      {
        id: "prod-1",
        name: "Фильтр масляный | MANN",
        article: "W712/75",
        quantity: 7,
        incoming: { original: 0, replacement: 0 },
        stockDetails: { own: 7, replacements: [] },
        price: { amount: 650, currency: "RUB" },
      },
      {
        id: "prod-2",
        name: "Колодки тормозные передние | TRW",
        article: "GDB1550",
        quantity: 3,
        incoming: { original: 0, replacement: 0 },
        stockDetails: { own: 3, replacements: [] },
        price: { amount: 2400, currency: "RUB" },
      },
    ];

    const woWorksId = "11111111-1111-4111-8111-111111111101";
    const woGoodsId = "11111111-1111-4111-8111-111111111102";
    const coOrderId = "11111111-1111-4111-8111-111111111103";

    const workOrderWorksOnly = {
      documentId: woWorksId,
      number: "НФНФ-009001",
      date: "2026-12-12T09:30:00",
      status: "В работе",
      counterpartyName: "АльтИнвест ООО",
      vehicleName: "УАЗ Буханка | Х140СО163",
      responsibleFio: "Булатов Марат Вячеславович",
      total: 2700,
      amountDue: 2700,
      paymentStatus: "payment_required",
    };

    const workOrderGoodsOnly = {
      documentId: woGoodsId,
      number: "НФНФ-009002",
      date: "2026-12-12T10:00:00",
      status: "В работе",
      counterpartyName: "АвтоЛогистика ООО",
      vehicleName: "ГАЗель NEXT | А777АА163",
      responsibleFio: "Сидоров Иван Петрович",
      total: 1300,
      amountDue: 650,
      paymentStatus: "partially_paid",
    };

    const customerOrder1 = {
      documentId: coOrderId,
      number: "ЗП-000501",
      date: "2026-12-12T11:15:00",
      status: "В работе",
      customerName: "АльтИнвест ООО",
      contractName: "Основной договор",
      responsibleFio: "Булатов Марат Вячеславович",
      total: 4200,
      paidAmount: 0,
      paymentStatus: "payment_required",
    };

    await page.route("**/api/cart/tabs**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ tabs: [], revision: 0 }),
      });
    });

    await page.route("**/api/cart", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          revision: 1,
          count: 3,
          total: 1560,
          testing: false,
          pendingIds: [],
          items: [
            {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              quantity: 3,
              result: mockOffers[0],
            },
          ],
        }),
      });
    });

    await page.route("**/api/search/local-stock", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          available: [
            { article: "W712/75", brand: "MANN", kind: "original", quantity: 7 },
            { article: "OP570", brand: "FILTRON", kind: "replacement", quantity: 3 },
          ],
        }),
      });
    });

    await page.route("**/api/nomenclature/stock**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          products: mockProducts,
          hasMore: false,
          nextCursor: null,
          receivedAt: new Date().toISOString(),
          totalCount: mockProducts.length,
          priceTypes: [{ id: "p-1", name: "Розничная" }],
          navigation: { categories: [], groups: [], oemBrands: [] },
        }),
      });
    });

    const quickEditPatches = [];
    await page.route("**/api/nomenclature/categories**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [{ id: "cat-1", name: "Фильтры" }, { id: "cat-2", name: "Тормоза" }] }),
      });
    });

    await page.route("**/api/nomenclature/brands**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [{ id: "br-1", name: "MANN" }, { id: "br-2", name: "BOSCH" }] }),
      });
    });

    await page.route("**/api/nomenclature/products/prod-1**", async (route) => {
      if (route.request().method() === "PATCH") {
        const body = route.request().postDataJSON();
        quickEditPatches.push(body);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true, id: "prod-1", ...body }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "prod-1",
          name: "Фильтр масляный | MANN",
          article: "W712/75",
          brand: "MANN",
          brandId: "br-1",
          category: "Фильтры",
          categoryId: "cat-1",
          unit: "шт",
          stock: 7,
          prices: [{ typeId: "p-1", name: "Розничная", amount: 650, currency: "RUB", unit: "шт", primary: true }],
          priceTypes: [{ id: "p-1", name: "Розничная" }],
          incoming: { original: 0, replacement: 0 },
          stockDetails: { original: 7, replacements: [] },
          monthlySales: [],
          average: 0,
          recommendation: 0,
          detailsPending: false,
          replacements: [],
        }),
      });
    });

    await page.route("**/api/repairs", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ repairs: [workOrderWorksOnly, workOrderGoodsOnly] }),
      });
    });

    await page.route("**/api/repairs/open-orders**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [customerOrder1], hasMore: false }),
      });
    });

    await page.route("**/api/repairs/performers", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ performers: [{ id: "perf-1", name: "Петров Алексей" }] }),
      });
    });

    await page.route("**/api/repairs/refresh", async (route) => {
      const body = JSON.parse(route.request().postData() || "{}");
      const docId = body.documentIds?.[0] || body.documentId;
      if (docId === woWorksId) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            refresh: {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01",
              status: "completed",
              canEditPermanent: true,
              canEditDrafts: false,
              canOpenProductCards: true,
              repairs: [workOrderWorksOnly],
              details: {
                documentId: woWorksId,
                number: "НФНФ-009001",
                date: "2026-12-12T09:30:00",
                status: "В работе",
                counterpartyName: "АльтИнвест ООО",
                vehicleName: "УАЗ Буханка | Х140СО163",
                responsibleFio: "Булатов Марат Вячеславович",
                total: 2700,
                goods: [],
                work: [
                  { rowId: "w-1", lineNumber: 1, name: "Замена масла ДВС", performer: "Петров Алексей", price: 1500, hours: 1, multiplier: 1, total: 1500 },
                  { rowId: "w-2", lineNumber: 2, name: "Диагностика подвески", performer: "Петров Алексей", price: 1200, hours: 1, multiplier: 1, total: 1200 },
                ],
                drafts: [],
              },
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          refresh: {
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02",
            status: "completed",
            canEditPermanent: true,
            canEditDrafts: false,
            canOpenProductCards: true,
            repairs: [workOrderGoodsOnly],
            details: {
              documentId: woGoodsId,
              number: "НФНФ-009002",
              date: "2026-12-12T10:00:00",
              status: "В работе",
              counterpartyName: "АвтоЛогистика ООО",
              vehicleName: "ГАЗель NEXT | А777АА163",
              responsibleFio: "Сидоров Иван Петрович",
              total: 1300,
              goods: [
                { rowId: "g-1", lineNumber: 1, productId: "prod-1", name: "Фильтр масляный | MANN", article: "W712/75", stock: 7, stockColor: "", price: 650, quantity: 2, discountPercent: 0, discountAmount: 0, total: 1300, original: 0, replacement: 0, returnDays: null },
                { rowId: "g-2", lineNumber: 2, productId: "prod-99", name: "Ролик натяжителя | УАЗ", article: "40911-10080", stock: 0, stockColor: "#ff4d4d", price: 410, quantity: 1, discountPercent: 0, discountAmount: 0, total: 410, original: 0, replacement: 0, returnDays: null },
              ],
              work: [],
              drafts: [],
            },
          },
        }),
      });
    });

    await page.route(`**/api/repairs/open-orders/${coOrderId}**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          canEditPermanent: true,
          canEditDrafts: false,
          canOpenProductCards: true,
          card: customerOrder1,
          details: {
            documentId: coOrderId,
            number: "ЗП-000501",
            date: "2026-12-12T11:15:00",
            status: "В работе",
            counterpartyName: "АльтИнвест ООО",
            contractName: "Основной договор",
            responsibleFio: "Булатов Марат Вячеславович",
            total: 4200,
            goods: [
              { rowId: "cg-1", lineNumber: 1, productId: "prod-2", name: "Колодки тормозные передние | TRW", article: "GDB1550", stock: 3, price: 2100, quantity: 2, discountPercent: 0, discountAmount: 0, total: 4200, original: 0, replacement: 0, returnDays: null },
            ],
            work: [],
            drafts: [],
          },
        }),
      });
    });

    await page.route(`**/api/repairs/${woGoodsId}/scan-barcode`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            {
              id: "prod-2",
              itemType: "goods",
              name: "Колодки тормозные передние | TRW",
              article: "GDB1550",
              stock: 3,
              price: 2400,
            },
          ],
        }),
      });
    });

    await page.route("**/api/customers**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/customers") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            items: [
              { id: "cust-1", name: "АльтИнвест ООО", clientType: "legal", phone: "+79990001122", inn: "6311000111" },
            ],
            hasMore: false,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          customer: { id: "cust-1", name: "АльтИнвест ООО", clientType: "legal", phone: "+79990001122", inn: "6311000111", contracts: [] },
        }),
      });
    });

    // Login via API session cookie (instant)
    const loginRes = await context.request.post(`${baseUrl}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-pass-9" },
    });
    assert.equal(loginRes.status(), 200);
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.locator("#dw-sidebar").waitFor({ state: "visible" });

    // --- TEST #6: Pricing local stock badge shows exact quantity ---
    await page.locator("#article-input").fill("W712/75");
    await page.locator("#submit-button").click();
    await page.locator('#results-body [data-local-stock="original"] .local-stock-badge').waitFor({ state: "visible" });
    assert.equal(
      await page.locator('#results-body [data-local-stock="original"] .local-stock-badge').innerText(),
      "На складе · 7 шт.",
    );
    assert.equal(
      await page.locator('#results-body [data-local-stock="replacement"] .local-stock-badge').innerText(),
      "Есть замена на складе · 3 шт.",
    );

    // --- TEST #1, #2, #8, #9: Nomenclature cart status, stock row highlight, sold date=today, separate tabs ---
    // Open Nomenclature from section menu
    await page.locator('.dw-section-btn[data-dw-section-id="warehouse"]').click();
    await page.locator('#dw-section-flyout [data-dw-catalog-id="fn:nomenclature"]').click();
    await page.locator('#nomenclature-stock-rows tr[data-product-id="prod-1"]').waitFor({ state: "visible" });

    // #1: Cart status badge in nomenclature row
    const cartBadge = page.locator('#nomenclature-stock-rows tr[data-product-id="prod-1"] .nomenclature-cart-badge');
    await cartBadge.waitFor({ state: "visible" });
    assert.equal(await cartBadge.innerText(), "В корзине: 3 шт.");

    // #2: Dynamic row highlight (hover and selected)
    const row2 = page.locator('#nomenclature-stock-rows tr[data-product-id="prod-2"]');
    const row2Cell = row2.locator("td").first();
    await row2.hover();
    const hoverBg = await row2Cell.evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(hoverBg, "rgb(234, 242, 251)", "Hovered stock row must have clear #eaf2fb highlight");
    await row2.locator("td").nth(1).click();
    assert.equal(await row2.getAttribute("aria-selected"), "true");
    const selectedHoverBg = await row2Cell.evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(selectedHoverBg, "rgb(255, 222, 201)", "Selected hovered stock row must stay clearly highlighted (#ffdec9)");

    // #8: Sold items date filter defaults to today
    const todayIso = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Samara", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    assert.equal(await page.locator("#nomenclature-sale-from").inputValue(), todayIso, "saleFrom must default to today");
    assert.equal(await page.locator("#nomenclature-sale-to").inputValue(), todayIso, "saleTo must default to today");

    // #1b: Cart status badge inside opened Product Card header
    await page.locator('#nomenclature-stock-rows tr[data-product-id="prod-1"] .product-card-link').click();
    await page.locator(".product-card-cart-badge").waitFor({ state: "visible" });
    assert.equal(await page.locator(".product-card-cart-badge").innerText(), "В корзине: 3 шт.");
    await page.locator("dialog.product-card .product-card-close-trigger").click();

    // #9: Separate tabs for OEM search & Oil approvals search
    await page.locator('.dw-section-btn[data-dw-section-id="warehouse"]').click();
    await page.locator('#dw-section-flyout [data-dw-catalog-id="fn:nomenclature:oem"]').click();
    await page.locator('.dw-open-tab[data-dw-tab-key="nomenclature:oem"]').waitFor({ state: "visible" });

    await page.locator('.dw-section-btn[data-dw-section-id="warehouse"]').click();
    await page.locator('#dw-section-flyout [data-dw-catalog-id="fn:nomenclature:oil"]').click();
    await page.locator('.dw-open-tab[data-dw-tab-key="nomenclature:oil"]').waitFor({ state: "visible" });

    assert.equal(await page.locator('.dw-open-tab[data-dw-tab-key="nomenclature"]').isVisible(), true);
    assert.equal(await page.locator('.dw-open-tab[data-dw-tab-key="nomenclature:oem"]').isVisible(), true);
    assert.equal(await page.locator('.dw-open-tab[data-dw-tab-key="nomenclature:oil"]').isVisible(), true);

    // --- TEST #3: Ctrl+K quick search by responsible & counterparty (З-Н, З-П, Покупатель) ---
    await page.keyboard.press("Control+k");
    await page.locator("#dw-palette-input").waitFor({ state: "visible" });

    // Search by responsible person "Булатов" -> finds BOTH his work order & customer order
    await page.locator("#dw-palette-input").fill("Булатов");
    await page.locator('.dw-palette__item:has-text("НФНФ-009001")').waitFor({ state: "visible" });
    assert.equal(await page.locator('.dw-palette__item:has-text("ЗП-000501")').isVisible(), true);

    // Search by counterparty "АльтИнвест" -> finds З-Н, З-П, AND regular Customer
    await page.locator("#dw-palette-input").fill("АльтИнвест");
    await page.locator('.dw-palette__item:has-text("Покупатель")').waitFor({ state: "visible" });
    assert.equal(await page.locator('.dw-palette__item:has-text("НФНФ-009001")').isVisible(), true);
    assert.equal(await page.locator('.dw-palette__item:has-text("ЗП-000501")').isVisible(), true);

    // Click work order (works-only) directly from Ctrl+K -> TEST #4 (hide empty Goods table)
    await page.locator('.dw-palette__item:has-text("НФНФ-009001")').click();
    await page.locator("#repair-order-work table.repair-order-table").waitFor({ state: "visible" });
    assert.equal(await page.locator("#repair-order-goods-tab").isVisible(), false, "Empty Goods tab must be hidden when goods=0");
    assert.equal(await page.locator("#repair-order-goods").isVisible(), false, "Empty Goods panel must be hidden when goods=0");
    assert.equal(await page.locator("#repair-order-work").isVisible(), true, "Works panel must be visible when works>0");

    // Open goods-only work order from Ctrl+K -> TEST #4 (hide empty Works), #5 (resizable columns), #7 (scanner green row)
    await page.keyboard.press("Control+k");
    await page.locator("#dw-palette-input").fill("АвтоЛогистика");
    await page.locator('.dw-palette__item:has-text("НФНФ-009002")').click();
    await page.locator("#repair-order-goods table.repair-order-table").waitFor({ state: "visible" });
    assert.equal(await page.locator("#repair-order-work-tab").isVisible(), false, "Empty Works tab must be hidden when works=0");

    // Verify 1C column order: Наименование, Артикул, Кол-во, Цена, Остаток, ...
    const colKeys = await page.locator("#repair-order-goods table.repair-order-table thead th").evaluateAll(
      (ths) => ths.map((th) => th.dataset.colKey || ""),
    );
    assert.deepEqual(colKeys.slice(0, 5), ["name", "article", "quantity", "price", "stock"], "Column order must match 1C screenshot");

    // Verify dynamic stock cell indication (row 2 has stock=0, stockColor=#ff4d4d -> red; row 1 has stock=7 -> not red)
    const stockCell1 = page.locator("#repair-order-goods table.repair-order-table tbody tr").nth(0).locator("td.repair-order-stock");
    const stockCell2 = page.locator("#repair-order-goods table.repair-order-table tbody tr").nth(1).locator("td.repair-order-stock");
    assert.equal(await stockCell1.evaluate((el) => el.classList.contains("has-stock-indication")), false);
    assert.equal(await stockCell2.evaluate((el) => el.classList.contains("has-stock-indication")), true);
    assert.equal(await stockCell2.evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(255, 77, 77)");

    // Hover row 1 -> crisp #ffe8a3 highlight + press KeyT (Russian 'е') to enter edit mode, Escape to exit edit mode
    const firstCommittedRow = page.locator("#repair-order-goods table.repair-order-table tbody tr.order-committed-row").first();
    await firstCommittedRow.hover();
    const rowHoverBg = await firstCommittedRow.locator("th").first().evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(rowHoverBg, "rgb(255, 232, 163)", "Hovered order row must have noticeable #ffe8a3 highlight");
    await page.keyboard.press("KeyT");
    await page.locator("#repair-order-goods table.repair-order-table tbody tr.order-committed-row.is-editing").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.locator("#repair-order-goods table.repair-order-table tbody tr.order-committed-row.is-editing").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#repair-order-goods table.repair-order-table").isVisible(), true, "Escape must exit row edit without closing order");

    // Hover row 1 and press F2 -> opens Quick Edit dialog for Name, Article, Category, Brand and saves via PATCH
    await firstCommittedRow.hover();
    await page.keyboard.press("F2");
    const qed = page.locator("#nomenclature-quick-edit-dialog");
    await qed.waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("#nqe-category")?.value === "Фильтры");
    await page.locator("#nqe-name").fill("Фильтр масляный усиленный | MANN");
    await page.locator("#nqe-article").fill("W712/75-NEW");
    await page.locator("#nqe-category").fill("Масл");
    await page.locator('#nomenclature-quick-edit-dialog .dg-combo__menu [data-combo-option-id="cat-2"]').click();
    await page.locator("#nqe-brand").fill("BOSCH");
    await page.locator("#nqe-brand-list .product-card-brand-option", { hasText: "BOSCH" }).click();
    assert.equal(await page.locator("#nqe-name").inputValue(), "Фильтр масляный усиленный | BOSCH", "Changing brand must update suffix in name");
    await page.locator("#nqe-submit").click();
    await qed.waitFor({ state: "hidden" });
    assert.equal(quickEditPatches.length, 1);
    assert.deepEqual(quickEditPatches[0], {
      name: "Фильтр масляный усиленный | BOSCH",
      article: "W712/75-NEW",
      brandId: "br-2",
      categoryId: "cat-2",
      applyNameToReplacements: false,
    });

    // --- TEST #5: Resize column 'article' in work order, then verify saved width persists in customer order ---
    const resizer = page.locator('#repair-order-goods .ro-col-resizer[data-col-resizer="article"]');
    const box = await resizer.boundingBox();
    assert.ok(box, "Column resizer handle must be visible");
    const widthBefore = await page.locator('#repair-order-goods th[data-col-key="article"]').evaluate((el) => Math.round(el.getBoundingClientRect().width));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    const widthAfter = await page.locator('#repair-order-goods th[data-col-key="article"]').evaluate((el) => Math.round(el.getBoundingClientRect().width));
    assert.ok(widthAfter >= widthBefore + 50, `Expected article column to grow (before=${widthBefore}, after=${widthAfter})`);

    // --- TEST #7: Barcode scanner adds green row at top WITHOUT "к проведению" badge ---
    await page.locator('#repair-order-goods [data-order-scan-btn="goods"]').click();
    await page.locator(".order-barcode-manual__input").fill("4601234567890");
    await page.locator(".order-barcode-manual__input").press("Enter");
    await page.locator("#repair-order-goods table.repair-order-table tbody tr.is-scanned").waitFor({ state: "visible" });
    const topScannedRow = page.locator("#repair-order-goods table.repair-order-table tbody tr").first();
    assert.equal(await topScannedRow.evaluate((el) => el.classList.contains("is-scanned")), true, "Scanned row must be first row and have is-scanned class");
    const scannedText = await topScannedRow.innerText();
    assert.match(scannedText, /Колодки тормозные передние/);
    assert.doesNotMatch(scannedText, /к проведению/i, "Scanned row must NOT display 'к проведению' text");
    const scannedBg = await topScannedRow.locator("th").first().evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(scannedBg, "rgb(230, 246, 236)", "Scanned row must have crisp green background (#e6f6ec)");

    // Open customer order via Ctrl+K and verify saved column width from work order is applied!
    await page.keyboard.press("Control+k");
    await page.locator("#dw-palette-input").fill("ЗП-000501");
    await page.locator('.dw-palette__item:has-text("ЗП-000501")').click();
    await page.locator("#repair-order-goods table.repair-order-table.has-custom-col-widths").waitFor({ state: "visible" });
    const coColWidth = await page.locator('#repair-order-goods col[data-col-key="article"]').evaluate((el) => parseInt(el.style.width, 10));
    assert.ok(Math.abs(coColWidth - widthAfter) <= 2, `Customer order must restore saved column width (${coColWidth} vs ${widthAfter})`);

    // Verify partially_paid payment circle in PC repairs list is half-green / half-empty (no yellow)
    await page.locator('.dw-section-btn[data-dw-section-id="works"]').click();
    await page.locator('#dw-section-flyout [data-dw-catalog-id="fn:repairs"]').click();
    const partialDot = page.locator('.repairs-pc-table .rpc-dot[data-pay="partially_paid"]').first();
    await partialDot.waitFor({ state: "visible" });
    const partialBg = await partialDot.evaluate((el) => getComputedStyle(el).backgroundImage);
    assert.match(partialBg, /rgb\(22, 163, 74\) 50%, rgba\(0, 0, 0, 0\) 50%/, "Partially paid circle must be half-filled green and half-empty (no yellow)");
  } finally {
    await browser?.close();
    await server.close();
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
