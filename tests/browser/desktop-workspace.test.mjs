import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

test("Desktop PC workspace mode unifies 1C sections, places grouped open tabs below static ones, opens product cards as full tabs, and harmonizes with New Year theme", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-desktop-workspace-v2-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-dw-pass");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  const screenshotDir = process.env.DW_SCREENSHOT_DIR || "";
  if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

  let prod1Requests = 0;
  let customersRequests = 0;
  let orderRefreshRequests = 0;
  const scannedOrderBarcodes = [];
  const headerChanges = [];
  const headerLookups = [];
  let firstOrder;

  const simulateHidScan = async (page, keys, { gapMs = 8, targetSelector = null } = {}) => {
    await page.evaluate(async ({ keys: keyList, gapMs: gap, targetSelector: sel }) => {
      const target = sel ? document.querySelector(sel) : (document.activeElement || document.body);
      const isInput = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
      for (let i = 0; i < keyList.length; i += 1) {
        const key = keyList[i];
        const code = key === "Enter" ? "Enter"
          : key === "Tab" ? "Tab"
          : key === "F7" ? "F7"
          : /^[0-9]$/.test(key) ? `Digit${key}`
          : /^[a-zA-Z]$/.test(key) ? `Key${key.toUpperCase()}`
          : "";
        const ev = new KeyboardEvent("keydown", {
          key,
          code,
          bubbles: true,
          cancelable: true,
        });
        const ok = target.dispatchEvent(ev);
        if (ok && isInput && key.length === 1) {
          target.value += key;
          target.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if (gap > 0 && i < keyList.length - 1) {
          await new Promise((r) => setTimeout(r, gap));
        }
      }
    }, { keys, gapMs, targetSelector });
  };

  const mockProducts = [
    {
      id: "prod-1",
      name: "Масло моторное Shell Helix Ultra 5W-30 4л | SHELL",
      article: "550046267",
      brand: "SHELL",
      category: "Масло моторное",
      quantity: 12,
      originalQuantity: 12,
      replacementQuantity: 4,
      incoming: { original: 0, replacement: 0 },
      oilSpecs: { sae: "5W-30", api: ["SP"], acea: ["A3/B4"] },
    },
    {
      id: "prod-2",
      name: "Фильтр масляный MANN W 712/95 | MANN",
      article: "W71295",
      brand: "MANN",
      category: "Фильтры",
      quantity: 8,
      originalQuantity: 8,
      replacementQuantity: 0,
      incoming: { original: 2, replacement: 0 },
    },
  ];

  const intercept = async (page, origin) => {
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/") || /^\/api\/(?:auth\/|users(?:$|\?)|ui-preferences\/theme$)/.test(url.pathname)) {
        return route.continue();
      }
      if (url.pathname === "/api/nomenclature/stock") {
        return route.fulfill({
          json: {
            products: mockProducts,
            totalCount: mockProducts.length,
            hasMore: false,
            nextCursor: null,
            receivedAt: "2026-12-12T09:00:00Z",
            priceTypes: [{ id: "pt-1", name: "Розничная" }],
            navigation: {
              categories: [{ id: "cat-1", name: "Масло моторное", parentId: null }],
              groups: [],
              oemBrands: [{ id: "b-1", name: "VAG" }],
            },
          },
        });
      }
      if (url.pathname === "/api/nomenclature/products/prod-1") {
        prod1Requests += 1;
        return route.fulfill({
          json: {
            ...mockProducts[0],
            unit: "шт",
            stock: 12,
            stockDetails: { original: 12, replacements: [] },
            prices: [{ name: "Закупочная", amount: 3200, currency: "RUB" }, { name: "Розничная", amount: 4250, currency: "RUB" }],
            monthlySales: [],
            average: 0,
            recommendation: 0,
            detailsPending: false,
            canEditProduct: true,
            canEditReplacements: true,
            priceTypes: [],
            defaultPriceTypes: [],
          },
        });
      }
      if (url.pathname === "/api/nomenclature/products/prod-2") {
        return route.fulfill({
          json: {
            ...mockProducts[1],
            unit: "шт",
            stock: 8,
            stockDetails: { original: 8, replacements: [] },
            prices: [{ name: "Закупочная", amount: 620, currency: "RUB" }, { name: "Розничная", amount: 890, currency: "RUB" }],
            monthlySales: [],
            average: 0,
            recommendation: 0,
            detailsPending: false,
            canEditProduct: true,
            canEditReplacements: true,
            priceTypes: [],
            defaultPriceTypes: [],
          },
        });
      }
      if (url.pathname === "/api/customers") {
        customersRequests += 1;
        return route.fulfill({
          json: {
            items: [
              { id: "cust-1", name: "ИП Иванов Сергей Петрович", isLegal: true, inactive: false },
              { id: "cust-2", name: "Смирнов Алексей", isLegal: false, inactive: false },
            ],
            total: 2,
            hasMore: false,
          },
        });
      }
      if (url.pathname === "/api/customers/cust-1") {
        return route.fulfill({
          json: {
            customer: { id: "cust-1", name: "ИП Иванов Сергей Петрович", isLegal: true, phone: "+7 999 000-11-22", inn: "1234567890" },
            contracts: [
              { id: "con-1", name: "Toyota Camry А123ВС77", documentsCount: 4, lastDocumentDate: "2026-12-10T10:00:00Z" },
            ],
          },
        });
      }
      if (url.pathname === "/api/repairs") {
        return route.fulfill({
          json: {
            allOpen: true,
            repairs: [
              {
                documentId: "11111111-1111-4111-8111-111111111111",
                number: "НФНФ-002394",
                date: "2026-11-26T10:15:00",
                vehicleName: "УАЗ Буханка | Х140СО163",
                counterpartyName: "«АльтИнвест» ООО",
                status: "В работе",
                responsibleFio: "Булатов Марат Вячеславович",
                contactName: "Алексей",
                contactPhone: "89649795162",
                goodsReadiness: { totalPositions: 10, availablePositions: 10 },
                paymentStatus: "payment_required",
                amountDue: 175330,
                total: 175330,
                paidAmount: 0,
                discountPercent: 7.5,
                paymentOptions: { cardAmountDue: 175330, cashAmountDue: null, cashDiscountPercent: null },
              },
              {
                documentId: "22222222-2222-4222-8222-222222222222",
                number: "НФНФ-002401",
                date: "2026-11-27T11:20:00",
                vehicleName: "Chevrolet Lacetti | Р558НМ763",
                status: "Готов к проверке",
                responsibleFio: "Кивасёв Олег Владимирович",
                contactPhone: "89991112233",
                goodsReadiness: { totalPositions: 5, availablePositions: 3 },
                paymentStatus: "partially_paid",
                amountDue: 55170,
                total: 85170,
                paidAmount: 30000,
                discountPercent: 5,
                paymentOptions: { cardAmountDue: 55170, cashAmountDue: 52000, cashDiscountPercent: 5 },
              },
              {
                documentId: "33333333-3333-4333-8333-333333333333",
                number: "НФНФ-002408",
                date: "2026-12-12T09:05:00",
                vehicleName: "Lada Priora | Н734ОР763",
                status: "Готов к отправке",
                responsibleFio: "Спитышко Алексей Александрович",
                goodsReadiness: { totalPositions: 4, availablePositions: 4 },
                paymentStatus: "paid",
                amountDue: 0,
                total: 14200,
                paidAmount: 14200,
                discountPercent: 0,
              },
            ],
          },
        });
      }
      if (url.pathname.endsWith("/header-options")) {
        const field = url.searchParams.get("field");
        headerLookups.push(field);
        return route.fulfill({ json: { items: field === "applied"
          ? [{ id: "c1", name: "GC-001", amount: 500 }, { id: "c2", name: "GC-002", amount: 250 }]
          : [{ id: "employee", name: "Смирнов Алексей" }] } });
      }
      if (url.pathname.endsWith("/apply")) {
        const { header } = route.request().postDataJSON();
        headerChanges.push(header);
        return route.fulfill({ json: { posted: true, card: { ...firstOrder.card, status: header.status },
          details: { ...firstOrder.details, mileage: header.mileage }, drafts: [] } });
      }
      if (url.pathname === "/api/repairs/refresh" && route.request().method() === "POST") {
        orderRefreshRequests += 1;
        const body = route.request().postDataJSON();
        const docId = body?.documentIds?.[0] || "11111111-1111-4111-8111-111111111111";
        const isFirst = docId === "11111111-1111-4111-8111-111111111111";
        const card = isFirst
          ? {
            documentId: "11111111-1111-4111-8111-111111111111",
            number: "НФНФ-002394",
            date: "2026-11-26T10:15:00",
            vehicleName: "УАЗ Буханка | Х140СО163",
            counterpartyName: "«АльтИнвест» ООО",
            counterpartyId: "cust-1",
            contractId: "con-1",
            status: "В работе",
            responsibleFio: "Булатов Марат Вячеславович",
            contactPhone: "89649795162",
            paymentStatus: "payment_required",
            amountDue: 7160,
          }
          : {
            documentId: docId,
            number: docId === "33333333-3333-4333-8333-333333333333" ? "НФНФ-002408" : "НФНФ-002401",
            date: docId === "33333333-3333-4333-8333-333333333333" ? "2026-12-12T09:05:00" : "2026-11-27T11:20:00",
            vehicleName: docId === "33333333-3333-4333-8333-333333333333" ? "Lada Priora | Н734ОР763" : "Chevrolet Lacetti | Р558НМ763",
            status: docId === "33333333-3333-4333-8333-333333333333" ? "Готов к отправке" : "Готов к проверке",
            responsibleFio: docId === "33333333-3333-4333-8333-333333333333" ? "Спитышко Алексей Александрович" : "Кивасёв Олег Владимирович",
            contactPhone: "89991112233",
            paymentStatus: "partially_paid",
            amountDue: 5170,
          };
        const goods = isFirst
          ? [
            { productId: "prod-1", name: "Трос ручн. торм. пер. 2101-3508068-00 ДААЗ", article: "2101-3508068-00", stock: 0, originalStock: 0, replacementStock: 0, price: 180, quantity: 1, original: 1, replacement: 2, returnDays: null, discountPercent: 0, discountAmount: 0, total: 180, seller: "Киреев Андрей Александрович", addedAt: "2026-12-11T15:05:00Z" },
            { productId: "prod-2", name: "Цилиндр тормозной задний 2105 | Hofer", article: "HF244185", stock: 7, originalStock: 1, replacementStock: 6, price: 490, quantity: 2, original: 0, replacement: 0, returnDays: null, discountPercent: 0, discountAmount: 0, total: 980, seller: "Киреев Андрей Александрович", addedAt: "2026-12-11T15:07:00Z" },
            { productId: "prod-3", name: "Колодки тормозные барабанные 2121 | BM", article: "BS1001", stock: 1, originalStock: 0, replacementStock: 1, price: 1400, quantity: 1, original: 2, replacement: 0, returnDays: null, discountPercent: 0, discountAmount: 0, total: 1400, seller: "Киреев Андрей Александрович", addedAt: "2026-12-11T15:07:00Z" },
            { productId: "prod-4", name: "Ремкомплект задних тормозных колодок ВАЗ 2101 (набор) ТЗТО", article: "", stock: 8, originalStock: 8, replacementStock: 0, price: 870, quantity: 1, original: 0, replacement: 0, returnDays: null, discountPercent: 0, discountAmount: 0, total: 870, seller: "Киреев Андрей Александрович", addedAt: "2026-12-11T15:08:00Z" },
            { productId: "", name: "Гайка М12*10*1.25", article: "", stock: null, originalStock: 0, replacementStock: 0, price: 40, quantity: 2, original: 0, replacement: 0, returnDays: null, discountPercent: 0, discountAmount: 0, total: 80, seller: "Киреев Андрей Александрович", addedAt: "2026-12-11T15:30:00Z", temporary: true, noWriteOff: true },
            { productId: "prod-6", name: "Р/к полуоси! ВАЗ 2101-2107 | Trialli", article: "CS 768", stock: 0, originalStock: 0, replacementStock: 0, price: 1050, quantity: 2, original: 2, replacement: 0, returnDays: null, discountPercent: 0, discountAmount: 0, total: 2100, seller: "Киреев Андрей Александрович", addedAt: "2026-12-11T15:53:00Z" },
            { productId: "prod-7", name: "Фильтр масляный ВАЗ 2108-2112 | Fortech", article: "FO-014", stock: 9, originalStock: 9, replacementStock: 0, price: 330, quantity: 1, original: 0, replacement: 0, returnDays: null, discountPercent: 10, discountAmount: 33, total: 297, seller: "Киреев Андрей Александрович", addedAt: "2026-12-11T15:55:00Z" },
            { productId: "prod-8", name: "Антифриз красный G12+ (5кг) | X-FREEZE", article: "430140009", stock: 49, originalStock: 49, replacementStock: 0, price: 1200, quantity: 1, original: 0, replacement: 0, returnDays: null, discountPercent: 0, discountAmount: 0, total: 1200, seller: "Киреев Андрей Александрович", addedAt: "2026-12-11T15:58:00Z" },
          ]
          : [
            { productId: "prod-2", name: "Фильтр масляный MANN W 712/95 | MANN", article: "W71295", stock: 8, originalStock: 8, replacementStock: 0, price: 890, quantity: 1, original: 0, replacement: 0, returnDays: null, discountPercent: 0, discountAmount: 0, total: 890, seller: "Кивасёв Олег Владимирович", addedAt: "2026-12-11T12:00:00Z" },
          ];
        const work = isFirst ? [
          { name: "Замена тормозных колодок", performer: "Киреев Андрей", price: 1800, hours: 1, multiplier: 1, total: 1800, seller: "Булатов Марат" },
          { name: "Замена масла и фильтра", performer: "Мусин Максим", price: 900, hours: 1, multiplier: 1, total: 900, seller: "Булатов Марат" },
        ] : [];
        const total = [...goods, ...work].reduce((acc, g) => acc + g.total, 0);
        const details = {
          customer: card.counterpartyName || card.vehicleName,
          customerId: card.counterpartyId || "cust-2",
          contract: isFirst ? "УАЗ Буханка | Х140СО163" : "Основной договор",
          contractId: card.contractId || "con-1",
          isLegalEntity: isFirst,
          vin: isFirst ? "XTT390995G1234567" : "",
          mileage: isFirst ? 148200 : 0,
          keySlot: isFirst ? 12 : 0,
          header: isFirst ? {
            organization: "ИП Кивасёв", kind: "Основной",
            startedAt: "2026-11-26T10:20:00", finishedAt: "2026-12-11T15:59:00",
            certificateCount: 2, certificateAmount: 750,
          } : undefined,
          cashPayment: false,
          total,
          cardTotal: total,
          cashTotal: isFirst ? null : Math.round(total * 0.95),
          paidAmount: 0,
          discountPercent: 0,
          discountAmount: 0,
          goods,
          work,
          drafts: [],
        };
        if (isFirst) firstOrder = { card, details };
        return route.fulfill({
          json: {
            refresh: {
              id: isFirst ? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" : "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              status: "completed",
              expiresAt: "2026-12-12T12:00:00Z",
              repairs: [card],
              canOpenProductCards: true,
              canChangeStatus: true,
              canEditHeader: !docId.startsWith("33333333"),
              canOpenCustomers: true,
              canEditPermanent: true,
              canEditDrafts: true,
              hasOneCUser: true,
              details,
            },
          },
        });
      }
      if (/^\/api\/repairs\/[a-f0-9-]{36}\/scan-barcode$/i.test(url.pathname) && route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        const barcode = String(body?.barcode || "");
        scannedOrderBarcodes.push(barcode);
        const catalog = {
          "4607024123456": { id: "scan-1", itemType: "goods", name: "Свеча зажигания NGK BKR6E | NGK", article: "BKR6E", stock: 14, price: 420 },
          "4607024999999": { id: "scan-2", itemType: "goods", name: "Ремень ГРМ Gates 5468XS | GATES", article: "5468XS", stock: 5, price: 1650 },
          "4607024888888": { id: "scan-3", itemType: "goods", name: "Лампа H7 Osram Original | OSRAM", article: "64210", stock: 22, price: 310 },
          "4607024777777": { id: "scan-4", itemType: "goods", name: "Щётка стеклоочистителя Bosch Aero | BOSCH", article: "3397007", stock: 7, price: 950 },
        };
        const found = catalog[barcode];
        return route.fulfill({ json: { barcode, items: found ? [found] : [] } });
      }
      if (url.pathname.endsWith("/incoming")) {
        return route.fulfill({ json: { orders: [], hasMore: false } });
      }
      if (url.pathname.startsWith("/api/repairs/open-orders/")) {
        return route.fulfill({ json: { documentType: "order", canOpenProductCards: true, canEditPermanent: true,
          details: { ...firstOrder.details, work: [], goods: [
            firstOrder.details.goods[0],
            { productId: "", name: "Разовая прокладка коллектора", article: "", stock: null, price: 450, quantity: 1, original: 0, replacement: 0, returnDays: null, discountPercent: 0, discountAmount: 0, total: 450, seller: "Киреев Андрей Александрович", temporary: true, noWriteOff: true },
          ] } } });
      }
      if (url.pathname === "/api/repairs/archive") {
        return route.fulfill({
          json: {
            items: [
              {
                documentId: "66666666-6666-4666-8666-666666666666",
                number: "НФНФ-002100",
                date: "2026-12-01T12:00:00",
                documentType: "workOrder",
                cancelled: false,
                isLegalEntity: true,
                customerName: "«Экологика» ООО",
                contractName: "Lada 2107 | О362РО63",
                total: 12400,
              },
              {
                documentId: "77777777-7777-4777-8777-777777777777",
                number: "НФНФ-002101",
                date: "2026-12-02T15:30:00",
                documentType: "order",
                cancelled: false,
                isLegalEntity: false,
                customerName: "Петров Иван",
                contractName: "Основной договор",
                total: 3500,
              },
            ],
            totalCount: 2,
            hasMore: false,
          },
        });
      }
      if (url.pathname === "/api/repairs/catalog-search") {
        return route.fulfill({
          json: {
            view: "searchCatalog",
            itemType: url.searchParams.get("itemType") || "goods",
            items: [
              { id: "prod-ant-1", name: "Антифриз красный 1л | Felix", article: "430206001", brand: "Felix", itemType: "goods", stock: 5, price: 440 },
              { id: "prod-ant-2", name: "Антифриз красный G12+ (5л) | Felix", article: "430206005", brand: "Felix", itemType: "goods", stock: 2, price: 1720 },
              { id: "prod-ant-3", name: "Антифриз красный 10л | Felix", article: "430206010", brand: "Felix", itemType: "goods", stock: 0, price: 3100 },
            ],
          },
        });
      }
      if (url.pathname === "/api/repairs/open-orders") {
        return route.fulfill({
          json: {
            items: [
              {
                documentId: "44444444-4444-4444-8444-444444444444",
                number: "НФНФ-003101",
                date: "2026-12-10T10:00:00",
                status: "В работе",
                isLegalEntity: true,
                customerId: "cust-1",
                customerName: "«АльтИнвест» ООО",
                contractId: "con-1",
                contractName: "Основной договор",
                responsibleFio: "Булатов Марат Вячеславович",
                total: 42500,
                paidAmount: 10000,
                amountDue: 32500,
                paymentStatus: "partially_paid",
                draftsCount: 0,
                missingDraftsCount: 0,
              },
              {
                documentId: "55555555-5555-4555-8555-555555555555",
                number: "НФНФ-003102",
                date: "2026-12-11T14:30:00",
                status: "Готов к проверке",
                isLegalEntity: false,
                customerId: "cust-2",
                customerName: "Смирнов Алексей",
                contractId: "con-2",
                contractName: "Основной договор",
                responsibleFio: "Кивасёв Олег Владимирович",
                total: 9800,
                paidAmount: 0,
                amountDue: 9800,
                paymentStatus: "payment_required",
                draftsCount: 1,
                missingDraftsCount: 0,
              },
            ],
            totalCount: 2,
            hasMore: false,
          },
        });
      }
      if (url.pathname === "/api/purchasing/supplier-orders") {
        return route.fulfill({ json: { items: [], total: 0, hasMore: false } });
      }
      const defaults = {
        "/api/suppliers/sessions": { sessions: [] },
        "/api/applicability/api-key": { configured: false, persistent: false, maskedKey: null },
        "/api/applicability/proxies": {
          persistent: false,
          activeRouteId: null,
          proxies: [],
          directLimited: false,
          usage: { requestCount: 0 },
          directUsage: { requestCount: 0, secondsUntilReset: null },
        },
        "/api/garage/vehicles": { vehicles: [] },
        "/api/cart": { tabs: [{ id: "default", name: "Корзина", items: [] }], activeTabId: "default" },
        "/api/order-notifications": { items: [], unreadCount: 0 },
      };
      return route.fulfill({ json: defaults[url.pathname] ?? { items: [], articles: [], brandCounts: [], hasMore: false } });
    });
  };

  try {
    await new Promise((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });

    // 1. Desktop PC 1440x900
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await desktopCtx.request.post(`${origin}/api/auth/login`, {
      data: { fio: "Администратор", password: "admin-dw-pass" },
    });

    const page = await desktopCtx.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await intercept(page, origin);

    await page.goto(origin);
    await page.waitForFunction(() => window.aggregatorAuthState?.ready);
    await page.waitForSelector("html.desktop-workspace");

    // Verify 6 unified static 1C sections in top zone (NOT 8 flat tabs) and NO second horizontal tab bar
    const sectionTitles = await page.locator("#dw-sections-nav .dw-section-btn__label").allTextContents();
    assert.deepEqual(sectionTitles, ["Подбор", "Продажи", "Закупки", "Склад", "Работы", "Персонал"]);

    // Verify vertical space savings: single 38px topbar -> content starts <= 48px!
    const topStart = await page.evaluate(() => Math.round(document.querySelector("#markup-function").getBoundingClientRect().top));
    assert.ok(topStart <= 50, `Expected content to start right below 38px topbar, got top=${topStart}px`);

    // Click unified section "Продажи" -> opens per-section 1C flyout for Продажи (without separate "Заказы покупателя")
    await page.locator('#dw-sections-nav [data-dw-section-id="sales"]').click();
    await page.locator("#dw-section-flyout:not([hidden])").waitFor({ state: "visible" });
    assert.equal(await page.locator("#dw-flyout-title").textContent(), "Продажи");
    const salesFlyoutItems = await page.locator("#dw-flyout-grid .dw-flyout__item-title").allTextContents();
    assert.equal(salesFlyoutItems.includes("Заказы покупателя"), false, "Продажи must not split out Заказы покупателя");

    // Click unified section "Работы" -> single Заказ-наряды without splitting Заказы покупателя / Архив
    await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
    assert.equal(await page.locator("#dw-flyout-title").textContent(), "Работы");
    const worksFlyoutItems = await page.locator("#dw-flyout-grid .dw-flyout__item-title").allTextContents();
    assert.deepEqual(worksFlyoutItems, ["Заказ-наряды", "Покупатели"]);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "01-desktop-section-works-1440.png") });
    }

    // Switch flyout straight to "Закупки" -> open "Номенклатура" from Закупки
    await page.locator('#dw-sections-nav [data-dw-section-id="purchasing"]').click();
    assert.equal(await page.locator("#dw-flyout-title").textContent(), "Закупки");
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:nomenclature"]').click();
    await page.locator("#nomenclature-stock-rows button.product-card-link").first().waitFor({ state: "visible" });
    // Verify Nomenclature PC UI-Kit layout: top filters, right collapsible Categories/Groups rail,
    // zero empty spacer/loading rows, list nav cluster UNDER table on the left, context menu
    assert.equal(await page.locator("#nomenclature-navigation").isVisible(), true, "Right categories/groups panel must be visible on PC");
    assert.equal(await page.locator("#nomenclature-stock-bar .dg-nav-cluster").isVisible(), true, "List nav cluster must be visible in Nomenclature bar");
    const nomGeom = await page.evaluate(() => {
      const tableRect = document.querySelector("#nomenclature-stock-table").getBoundingClientRect();
      const barRect = document.querySelector("#nomenclature-stock-bar").getBoundingClientRect();
      const navRect = document.querySelector("#nomenclature-stock-bar .dg-nav-cluster").getBoundingClientRect();
      const beforeH = document.querySelector("#nomenclature-stock-before").getBoundingClientRect().height;
      const afterH = document.querySelector("#nomenclature-stock-after").getBoundingClientRect().height;
      const loadingRow = document.querySelector("#nomenclature-stock-loading-row");
      const loadingHidden = getComputedStyle(loadingRow).display === "none" || loadingRow.getBoundingClientRect().height === 0;
      const clipped = [...document.querySelectorAll("#nomenclature-stock-table thead th")]
        .filter((th) => th.offsetWidth > 0 && th.scrollWidth > th.clientWidth + 1)
        .map((th) => `${th.textContent.trim()}:${th.scrollWidth}>${th.clientWidth}`);
      return {
        clipped,
        beforeH,
        afterH,
        loadingHidden,
        barBelowTable: barRect.top >= tableRect.bottom - 2,
        navOnRight: barRect.right - navRect.right <= 24,
      };
    });
    assert.deepEqual(nomGeom.clipped, [], `Clipped nomenclature headers: ${nomGeom.clipped.join(", ")}`);
    assert.equal(nomGeom.beforeH, 0, "Top virtual-scroll spacer must take 0px height (no empty row)");
    assert.equal(nomGeom.afterH, 0, "Bottom virtual-scroll spacer must take 0px height (no empty row)");
    assert.equal(nomGeom.loadingHidden, true, "Hidden loading row must not render an empty row");
    assert.equal(nomGeom.barBelowTable, true, "Nomenclature nav cluster bar must sit UNDER the table");
    assert.equal(nomGeom.navOnRight, true, "Nomenclature nav cluster must sit on the right side of the footer bar");
    assert.equal(await page.locator("#nomenclature-stock-refresh").isVisible(), false, "Standalone refresh icon must be hidden on PC");
    assert.equal((await page.locator("#nomenclature-stock-more").textContent()).trim(), "Ещё", "Nomenclature toolbar must show 'Ещё' menu on PC");
    await page.locator("#nomenclature-stock-more").click();
    await page.locator("#nomenclature-stock-more + .dg-more-menu__list:not([hidden])").getByRole("menuitem", { name: "Обновить" }).waitFor();
    await page.keyboard.press("Escape");
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "02a-desktop-nomenclature-1440.png") });
    }
    // Right-click on a nomenclature row opens unified UI-Kit context menu
    await page.locator("#nomenclature-stock-rows tr").first().click({ button: "right" });
    await page.locator(".dg-ctx-menu:not([hidden])").waitFor({ state: "visible" });
    const nomCtx = (await page.locator(".dg-ctx-menu:not([hidden]) .dg-ctx-menu__item").allTextContents()).map((s) => s.trim());
    assert.ok(nomCtx.some((t) => t.includes("Открыть карточку")), `Expected Открыть карточку in nomenclature context menu: ${nomCtx.join(", ")}`);
    assert.ok(nomCtx.some((t) => t.includes("Найти в Проценке")), `Expected Найти в Проценке in nomenclature context menu: ${nomCtx.join(", ")}`);
    await page.locator(".dg-ctx-menu:not([hidden]) .dg-ctx-menu__item", { hasText: "Найти в Проценке" }).click();
    await page.waitForFunction(() => Boolean(document.querySelector("#article-input")?.value?.trim()));
    assert.equal(await page.locator("#markup-function").isVisible(), true, "Clicking Найти в Проценке must open Проценка");
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"] .dw-open-tab__main').click();
    await page.locator("#nomenclature-stock-rows tr").first().waitFor({ state: "visible" });
    // Dragging right Categories rail handle by 40px right on a wide viewport MUST resize (not immediately close!)
    await page.setViewportSize({ width: 1920, height: 900 });
    const nomResizeHandle = page.locator("#nomenclature-navigation-resize");
    const nomPanel = page.locator("#nomenclature-navigation");
    const startW = Math.round((await nomPanel.boundingBox()).width);
    const rBox = await nomResizeHandle.boundingBox();
    await page.mouse.move(rBox.x + rBox.width / 2, rBox.y + rBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(rBox.x + 40, rBox.y + rBox.height / 2, { steps: 6 });
    await page.mouse.up();
    assert.equal(await nomPanel.isVisible(), true, "Dragging categories rail slightly right on 1920px must NOT immediately close it");
    const resizedW = Math.round((await nomPanel.boundingBox()).width);
    assert.ok(resizedW < startW && resizedW >= 180, `Expected categories rail to resize narrower (${startW} -> ${resizedW})`);
    // Close right categories panel and verify full-height right-edge toggle strip + reopen via right-click
    await page.locator("#nomenclature-navigation-close").click();
    assert.equal(await nomPanel.isVisible(), false);
    const toggleBox = await page.locator("#nomenclature-navigation-toggle").boundingBox();
    assert.ok(toggleBox.height >= 400, `Expected full-height UI Kit rail toggle strip, got ${toggleBox.height}px`);
    await page.locator("#nomenclature-navigation-toggle").click({ button: "right" });
    assert.equal(await nomPanel.isVisible(), true);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Open Product #1 -> opens as a FLUSH FULL-WORKSPACE TAB with 1C-style × close button!
    await page.locator("#nomenclature-stock-rows button.product-card-link").nth(0).click();
    await page.locator("dialog.product-card.product-card--workspace-tab[open]").waitFor({ state: "visible" });
    assert.equal(await page.locator("#dw-sidebar").isVisible(), true);
    assert.match(await page.locator("#dw-active-title").textContent(), /Shell Helix/);
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"] .dw-open-tab__count').textContent(), "2");
    const cardGeom = await page.evaluate(() => {
      const dlg = document.querySelector("dialog.product-card.product-card--workspace-tab[open]");
      const closeBtn = dlg.querySelector(".product-card-close-trigger");
      const cs = getComputedStyle(dlg);
      return {
        borderRadius: cs.borderRadius,
        closeWidth: Math.round(closeBtn.getBoundingClientRect().width),
      };
    });
    assert.equal(cardGeom.borderRadius, "0px", "Workspace product card tab must sit flush with 0px outer radius");
    assert.ok(cardGeom.closeWidth <= 36, `Expected compact 1C × close icon button, got width=${cardGeom.closeWidth}px`);

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "02-desktop-product-card-tab-1440.png") });
    }

    // Click Номенклатура in sidebar -> returns to list, keeping Product #1 open in the group!
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"] .dw-open-tab__main').click();
    await page.mouse.move(700, 100);
    await page.locator("#dw-tab-group-popover").waitFor({ state: "hidden" });
    await page.locator("#nomenclature-stock-rows button.product-card-link").nth(1).waitFor({ state: "visible" });

    // Open Product #2 -> now Номенклатура group has 3 items (list + 2 products!)
    await page.locator("#nomenclature-stock-rows button.product-card-link").nth(1).click();
    await page.locator("dialog.product-card.product-card--workspace-tab[open]").waitFor({ state: "visible" });
    assert.match(await page.locator("#dw-active-title").textContent(), /MANN W 712\/95/);
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"] .dw-open-tab__count').textContent(), "3");

    // Hover over Номенклатура row in sidebar -> grouped hover popover lists Список first, then Product #1 & Product #2!
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="nomenclature"]').hover();
    await page.locator("#dw-tab-group-popover:not([hidden])").waitFor({ state: "visible" });
    const groupItemTitles = await page.locator("#dw-tab-group-popover .dw-group-popover__item-title").allTextContents();
    assert.equal(groupItemTitles[0], "Номенклатура (список)");
    assert.ok(groupItemTitles.some((t) => /Shell Helix/.test(t)), `Expected Shell Helix in group popover: ${groupItemTitles}`);
    assert.ok(groupItemTitles.some((t) => /MANN W 712\/95/.test(t)), `Expected MANN in group popover: ${groupItemTitles}`);

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "03-desktop-hover-group-popover-1440.png") });
    }

    // Switch back to Product #1 directly from hover popover -> forces fresh reload from 1C!
    const prod1ReqsBefore = prod1Requests;
    await page.locator("#dw-tab-group-popover .dw-group-popover__item", { hasText: "Shell Helix" }).click();
    assert.match(await page.locator("#dw-active-title").textContent(), /Shell Helix/);
    await page.waitForFunction((expected) => true, prod1ReqsBefore);
    assert.ok(prod1Requests >= prod1ReqsBefore + 1, "Switching to already-open clean Product Card must refresh from 1C");

    // Open Покупатели from Продажи section and inspect customer card grouping
    await page.locator('#dw-sections-nav [data-dw-section-id="sales"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:customers"]').click();
    await page.locator("#customers-pc-mount tbody tr").first().dblclick();
    await page.locator("#customers-card-pc-mount .dg-customer-card-form").waitFor({ state: "visible" });
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="customers"] .dw-open-tab__count').textContent(), "2");

    // Back arrow returns to Shell Helix card tab, Forward arrow returns to Покупатели
    await page.locator("#dw-nav-back").click();
    assert.match(await page.locator("#dw-active-title").textContent(), /Shell Helix/);
    await page.locator("#dw-nav-forward").click();
    assert.match(await page.locator("#dw-active-title").textContent(), /Покупатели/);

    // Enable New Year Theme + Garland via Settings -> verify clean winter-sky garland integration & zero clipped buttons!
    await page.locator("#settings-toggle").click();
    await page.locator("#settings-tab-appearance").click();
    await page.locator('[data-theme-card="new-year"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "new-year");
    await page.locator("#settings-close").click();

    const nyGeometry = await page.evaluate(() => {
      const toolbarRect = document.getElementById("auth-toolbar").getBoundingClientRect();
      const sidebarRect = document.getElementById("dw-sidebar").getBoundingClientRect();
      const firstSectionRect = document.querySelector("#dw-sections-nav .dw-section-btn").getBoundingClientRect();
      const activeSectionRect = document.getElementById("customers-function").getBoundingClientRect();
      return {
        toolbarTop: Math.round(toolbarRect.top),
        toolbarBottom: Math.round(toolbarRect.bottom),
        sidebarTop: Math.round(sidebarRect.top),
        firstSectionTop: Math.round(firstSectionRect.top),
        activeSectionTop: Math.round(activeSectionRect.top),
        duplicateTitleVisible: getComputedStyle(document.getElementById("customers-title")).display !== "none",
      };
    });
    assert.ok(nyGeometry.toolbarTop >= 44, `Expected garland clearance >= 44px, got ${nyGeometry.toolbarTop}`);
    assert.ok(nyGeometry.firstSectionTop >= nyGeometry.toolbarBottom, `First sidebar section must NOT be clipped by topbar (${nyGeometry.firstSectionTop} vs ${nyGeometry.toolbarBottom})`);
    assert.ok(nyGeometry.activeSectionTop <= nyGeometry.toolbarBottom + 2, `Form must sit flush right below topbar with 0 dead gap in NY theme (got ${nyGeometry.activeSectionTop} vs toolbarBottom=${nyGeometry.toolbarBottom})`);
    assert.equal(nyGeometry.duplicateTitleVisible, false, "Duplicate H2 form title must be hidden when topbar already shows it");

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "04-desktop-new-year-garland-1440.png") });
    }

    // Open Заказ-наряды from Работы -> verify unified UI-Kit PC journal (merged ЗН + Заказы покупателя, Архив),
    // 1C icons (box, posted, money payment, readiness), Скидка %, Юр/Физ groups, right filter rail & Contact card!
    await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:repairs"]').click();
    const pcJournal = page.locator("#repairs-pc-mount");
    await pcJournal.locator("tbody tr.dg-row").first().waitFor({ state: "visible" });
    // Merged list includes 3 work orders + 2 open customer orders = 5 rows!
    await page.waitForFunction(() => document.querySelectorAll("#repairs-pc-mount tbody tr.dg-row").length === 5);
    assert.equal(await pcJournal.locator("tbody tr.dg-group-row").count(), 2, "Expected Юр. лица and Физ. лица groups");
    assert.deepEqual(
      await pcJournal.locator(".dg-repairs-mode-btn").allTextContents(),
      ["Заказ-наряды", "Архив"],
      "PC mode bar must merge Customer Orders into Заказ-наряды and keep Архив",
    );
    assert.equal(await pcJournal.locator("aside.dg-rail").isVisible(), true);
    const railPos = await page.evaluate(() => {
      const pane = document.querySelector("#repairs-pc-mount .dg-table-pane").getBoundingClientRect();
      const rail = document.querySelector("#repairs-pc-mount aside.dg-rail").getBoundingClientRect();
      const footer = document.querySelector("#repairs-pc-mount .dg-footer").getBoundingClientRect();
      return {
        railRightOfPane: rail.left >= pane.right - 2,
        footerNearBottom: footer.bottom >= window.innerHeight - 20,
      };
    });
    assert.equal(railPos.railRightOfPane, true, "Filter rail must sit to the right of the table pane");
    assert.equal(railPos.footerNearBottom, true, "Journal footer must be pinned to the bottom");
    assert.match(await pcJournal.locator(".dg-rail-inspector__body").textContent(), /89649795162/);
    assert.equal(await pcJournal.locator('thead th[data-dg-col="preview"]').count(), 0, "Quick preview column must be removed from ЗН/ЗП");
    assert.equal(await pcJournal.locator("[data-dg-preview-btn]").count(), 0, "Quick preview buttons must be removed from ЗН/ЗП");
    assert.equal(await pcJournal.locator('thead th[data-dg-col="payment"] svg').count(), 1, "Payment column must have 1C money icon header");
    assert.equal(await pcJournal.locator('thead th[data-dg-col="discount"]').textContent(), "Скидка, %");
    assert.match(await pcJournal.locator('tbody tr.dg-row[data-dg-id="11111111-1111-4111-8111-111111111111"]').textContent(), /7,5%/);

    // Programmatic header truncation check (excluding the -4px .dg-col-resizer handle)
    const clippedJournalHeaders = await page.evaluate(() => {
      return [...document.querySelectorAll("#repairs-pc-mount .dg-table thead th")]
        .filter((th) => {
          if (th.offsetWidth <= 0) return false;
          const label = th.querySelector("button") || th;
          return label.scrollWidth > label.clientWidth + 1;
        })
        .map((th) => {
          const label = th.querySelector("button") || th;
          return `${th.dataset.dgCol}:${label.scrollWidth}>${label.clientWidth}`;
        });
    });
    assert.deepEqual(clippedJournalHeaders, [], `Clipped journal headers: ${clippedJournalHeaders.join(", ")}`);

    // Right-click context menu on PC work order row has 1C actions
    await pcJournal.locator('tbody tr.dg-row[data-dg-id="11111111-1111-4111-8111-111111111111"]').click({ button: "right" });
    await page.locator(".dg-ctx-menu:not([hidden])").waitFor({ state: "visible" });
    const ctxLabels = (await page.locator(".dg-ctx-menu:not([hidden]) .dg-ctx-menu__item").allTextContents()).map((s) => s.trim());
    for (const expected of ["Открыть", "Изменить", "Провести", "Отмена проведения", "Пометить на удаление"]) {
      assert.ok(ctxLabels.some((t) => t.includes(expected)), `Expected context menu item «${expected}», got: ${ctxLabels.join(", ")}`);
    }
    await page.keyboard.press("Escape");

    // Archive ЗН / ЗП must have the EXACT SAME full RMB context menu!
    await pcJournal.locator('.dg-repairs-mode-btn[data-pc-mode="archive"]').click();
    await pcJournal.locator('tbody tr.dg-row[data-dg-id="66666666-6666-4666-8666-666666666666"]').waitFor({ state: "visible" });
    await pcJournal.locator('tbody tr.dg-row[data-dg-id="66666666-6666-4666-8666-666666666666"]').click({ button: "right" });
    await page.locator(".dg-ctx-menu:not([hidden])").waitFor({ state: "visible" });
    const archCtxLabels = (await page.locator(".dg-ctx-menu:not([hidden]) .dg-ctx-menu__item").allTextContents()).map((s) => s.trim());
    for (const expected of ["Открыть", "Изменить", "Провести", "Отмена проведения", "Пометить на удаление"]) {
      assert.ok(archCtxLabels.some((t) => t.includes(expected)), `Expected archive context menu item «${expected}», got: ${archCtxLabels.join(", ")}`);
    }
    await page.keyboard.press("Escape");
    await pcJournal.locator('.dg-repairs-mode-btn[data-pc-mode="active"]').click();
    await pcJournal.locator('tbody tr.dg-row[data-dg-id="11111111-1111-4111-8111-111111111111"]').waitFor({ state: "visible" });

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "06-desktop-repairs-dense-1c-1440.png") });
    }

    // Filter by Responsible locally across merged work orders + customer orders (0 network calls, UI Kit dropdown)
    assert.equal(await pcJournal.locator(".dg-rail select").count(), 0, "Filter rail must use UI Kit custom dropdowns, not native <select>");
    await pcJournal.locator("#dg-rep-filter-resp").click();
    await pcJournal.locator('.dg-select-menu:not([hidden]) [role="option"]', { hasText: "Кивасёв Олег Владимирович" }).click();
    assert.equal(await pcJournal.locator("tbody tr.dg-row").count(), 2);
    await pcJournal.locator(".dg-rail-reset:visible").click();
    assert.equal(await pcJournal.locator("tbody tr.dg-row").count(), 5);

    // Open Work Order #1 from UI-Kit PC table via double-click -> opens as FULL NON-MODAL PC WORKSPACE TAB!
    await pcJournal.locator('tbody tr.dg-row[data-dg-id="11111111-1111-4111-8111-111111111111"]').dblclick();
    await page.locator("dialog.repair-order.repair-order--workspace-tab[open] #repair-order-goods .repair-order-table").waitFor({ state: "visible" });
    assert.equal(await page.locator("#dw-sidebar").isVisible(), true);
    assert.match(await page.locator("#dw-active-title").textContent(), /Заказ-наряд 2394/);
    // Scanner-ready badge must be hidden on PC per user requirement (HID scanner works silently in background)
    assert.equal(await page.locator("dialog.repair-order.repair-order--workspace-tab .repair-order-scanner-ready").isVisible(), false, "Scanner-ready badge must be hidden on PC");

    const form = page.locator("dialog.repair-order.repair-order--workspace-tab[open]");
    // Verify UI-Kit top command bar buttons (and NO separate "Изменить статус" button on PC!)
    assert.equal(await form.locator(".dg-ro-toolbar").getByText("← К списку").isVisible(), true);
    assert.equal(await form.locator(".dg-ro-toolbar").getByText("Изменить статус").count(), 0, "Separate Изменить статус button must not be shown on PC toolbar");
    assert.equal(await form.locator(".dg-ro-toolbar").getByText("Создать на основании").isVisible(), true);
    assert.equal(await form.locator(".dg-ro-toolbar").getByText("Связанные документы").isVisible(), true);
    assert.equal(await form.locator('[data-order-pc-save="post-close"]').isVisible(), true);
    assert.equal(await form.locator('[data-order-pc-save="write"]').isVisible(), true);
    assert.equal(await form.locator('[data-order-pc-save="post"]').isVisible(), true);
    // Verify semantic grouping of PC header (3 main groups) & non-cramped table frame height + unclipped picker dropdown
    assert.equal(await form.locator(".dg-ro-header__groups > .dg-doc-header-group").count(), 3, "PC header must be grouped into 3 semantic blocks");
    // Expand «Доп. реквизиты» and assert 100% width alignment, zero overlapping labels/controls, and zero card overflow
    await form.locator(".dg-doc-extra > summary").click();
    await form.locator(".dg-ro-extra-groups").waitFor({ state: "visible" });
    const extraGeom = await form.evaluate((dlg) => {
      const mainGroups = dlg.querySelector(".dg-ro-header__groups");
      const extraGroups = dlg.querySelector(".dg-ro-extra-groups");
      const mainW = Math.round(mainGroups.getBoundingClientRect().width);
      const extraW = Math.round(extraGroups.getBoundingClientRect().width);
      const cards = [...extraGroups.querySelectorAll(".dg-doc-header-group")];
      const titleOverflows = [];
      const controlOverflows = [];
      const overlaps = [];
      const minInputWidth = { value: Infinity, label: "" };
      for (const card of cards) {
        const cr = card.getBoundingClientRect();
        const title = card.querySelector(".dg-doc-header-group__title");
        if (title) {
          const tr = title.getBoundingClientRect();
          if (tr.right > cr.right + 1 || title.scrollWidth > title.clientWidth + 1) {
            titleOverflows.push(title.textContent.trim());
          }
        }
        const fields = [...card.querySelectorAll(".dg-field")];
        const fieldRects = fields.map((f) => ({
          label: f.querySelector(".dg-field__label")?.textContent?.trim() || "",
          rect: f.getBoundingClientRect(),
          labelRect: f.querySelector(".dg-field__label")?.getBoundingClientRect() || null,
        }));
        for (const f of fields) {
          const fr = f.getBoundingClientRect();
          const lbl = f.querySelector(".dg-field__label");
          if (lbl && lbl.scrollWidth > lbl.clientWidth + 1) {
            controlOverflows.push(`label:${lbl.textContent.trim()}`);
          }
          for (const ctrl of f.querySelectorAll("input, button, select")) {
            const br = ctrl.getBoundingClientRect();
            if (br.width <= 0) continue;
            if (br.right > fr.right + 2 || br.right > cr.right + 2) {
              controlOverflows.push(`${lbl?.textContent?.trim() || ctrl.tagName}:${Math.round(br.right)}>${Math.round(fr.right)}`);
            }
            if (ctrl.tagName === "INPUT" && br.width < minInputWidth.value) {
              minInputWidth.value = Math.round(br.width);
              minInputWidth.label = lbl?.textContent?.trim() || "";
            }
          }
        }
        for (let i = 0; i < fieldRects.length; i++) {
          for (let j = i + 1; j < fieldRects.length; j++) {
            const a = fieldRects[i].rect;
            const b = fieldRects[j].rect;
            const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (xOverlap > 1 && yOverlap > 1) {
              overlaps.push(`${fieldRects[i].label}↔${fieldRects[j].label}`);
            }
          }
        }
      }
      const vatRect = dlg.querySelector(".dg-doc-extra-bar .dg-vat-dropdown")?.getBoundingClientRect();
      const extraTop = extraGroups.getBoundingClientRect().top;
      return {
        mainW,
        extraW,
        cardCount: cards.length,
        titleOverflows,
        controlOverflows,
        overlaps,
        minInputWidth,
        vatAboveExtra: vatRect ? vatRect.bottom <= extraTop + 4 : true,
      };
    });
    assert.ok(Math.abs(extraGeom.extraW - extraGeom.mainW) <= 2, `Expanded Доп. реквизиты (${extraGeom.extraW}px) must span full header width (${extraGeom.mainW}px)`);
    assert.equal(extraGeom.cardCount, 3);
    assert.deepEqual(extraGeom.titleOverflows, [], "Card titles in Доп. реквизиты must not overflow their cards");
    assert.deepEqual(extraGeom.controlOverflows, [], "Labels and controls in Доп. реквизиты must not overflow their fields");
    assert.deepEqual(extraGeom.overlaps, [], "Fields in Доп. реквизиты must never overlap each other");
    assert.ok(extraGeom.minInputWidth.value >= 140, `Inputs in Доп. реквизиты must not be crushed, smallest was ${extraGeom.minInputWidth.label}=${extraGeom.minInputWidth.value}px`);
    assert.equal(extraGeom.vatAboveExtra, true, "VAT link must remain pinned to the top summary row when Доп. реквизиты is expanded");
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "08c-desktop-work-order-extra-open-1440.png") });
    }
    await form.locator(".dg-doc-extra > summary").click();
    const tableFrameH = await form.locator("#repair-order-goods .repair-order-table-host.dg-doc-scroll").evaluate((el) => Math.round(el.getBoundingClientRect().height));
    assert.ok(tableFrameH >= 280, `Table frame must stretch when few items exist, got ${tableFrameH}px`);
    await form.locator('#repair-order-goods [data-order-add-row="goods"]').click();
    const inlineInput = form.locator('#repair-order-goods input[data-order-row-search="goods"]').first();
    assert.equal(await form.locator('#repair-order-goods [data-order-row-create]').count(), 0, "PC inline picker must not render mobile orange '+' button inside cell");
    await inlineInput.fill("ант");
    const inlineDrop = form.locator("#repair-order-goods .order-inline-search-dropdown:not([hidden])").first();
    await inlineDrop.locator(".order-composer__option").nth(2).waitFor({ state: "visible" });
    assert.equal(await inlineDrop.locator('[data-dg-picker-create-product="true"]').isVisible(), true, "PC picker dropdown must render unified UI Kit create-product button");
    const dropGeom = await inlineDrop.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const inp = el.closest(".order-inline-search-wrap")?.querySelector("input");
      const ir = inp?.getBoundingClientRect();
      return {
        position: getComputedStyle(el).position,
        height: r.height,
        width: r.width,
        bottom: r.bottom,
        vh: window.innerHeight,
        inputWidth: ir?.width || 0,
        textAlign: inp ? getComputedStyle(inp).textAlign : "",
      };
    });
    assert.equal(dropGeom.position, "fixed", "Inline picker dropdown must use fixed positioning to avoid scroll clipping");
    assert.equal(dropGeom.textAlign, "left", "Nomenclature picker input must be left-aligned");
    assert.ok(dropGeom.width >= dropGeom.inputWidth - 2, `Picker dropdown (${dropGeom.width}px) must not be narrower than input (${dropGeom.inputWidth}px)`);
    assert.ok(dropGeom.height >= 120 && dropGeom.bottom <= dropGeom.vh, `Picker dropdown must be unclipped, got height=${dropGeom.height}, bottom=${dropGeom.bottom}/${dropGeom.vh}`);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "08a-desktop-work-order-picker-open-1440.png") });
    }
    await page.keyboard.press("Escape");
    // PC UI Kit: no right-edge × delete buttons; right-clicking directly on the new row's input opens UI Kit menu with "Удалить строку"
    assert.equal(await form.locator('#repair-order-goods [data-order-row-remove="true"]').count(), 0, "PC table must not render × delete buttons on rows");
    await form.locator('#repair-order-goods tr.order-inline-row.is-new input[data-order-row-search="goods"]').first().click({ button: "right" });
    const newRowCtx = form.locator(".dg-ctx-menu:not([hidden])");
    await newRowCtx.waitFor({ state: "visible" });
    await newRowCtx.getByRole("menuitem", { name: /Удалить строку/ }).click();
    assert.equal(await form.locator("#repair-order-goods tr.order-inline-row.is-new").count(), 0, "Right-click 'Удалить строку' must remove newly added draft row");
    // PC UI Kit: left-click / dblclick on column header does NOT open width editor; ПКМ opens menu -> floating panel
    await form.locator('#repair-order-goods thead th[data-col-key="article"]').dblclick();
    assert.equal(await page.locator("aside.dg-col-widths-panel").count(), 0, "Double-clicking column header must not open width panel");
    await form.locator('#repair-order-goods thead th[data-col-key="article"]').click({ button: "right" });
    await page.locator(".dg-col-width-ctx-menu:not([hidden])").getByRole("menuitem", { name: /Ширина столбца/ }).click();
    const widthsPanel = page.locator("aside.dg-col-widths-panel");
    await widthsPanel.waitFor({ state: "visible" });
    assert.equal(await form.locator("#repair-order-goods .repair-order-table.dg-table--col-editing").count(), 1, "Target table must enter live column-editing mode");
    const artStretchChk = widthsPanel.locator('input[data-dg-width-stretch="article"]');
    assert.equal(await artStretchChk.isChecked(), false, "Fixed column article defaults to stretch=false");
    const artWidthInput = widthsPanel.locator('input[data-dg-width-col="article"]');
    await artWidthInput.fill("185");
    // Live preview updates table immediately before clicking Сохранить
    const liveArtWidth = await form.locator('#repair-order-goods col[data-col-key="article"]').evaluate((c) => c.style.width);
    assert.equal(liveArtWidth, "185px", "Live preview must update table column width immediately");
    await widthsPanel.locator('[data-dg-widths-apply="true"]').click();
    assert.equal(await widthsPanel.count(), 0);
    assert.equal(await form.locator("#repair-order-goods .repair-order-table.dg-table--col-editing").count(), 0, "Saving exits dynamic column-editing mode");
    const appliedArtWidth = await form.locator('#repair-order-goods col[data-col-key="article"]').evaluate((c) => c.style.width);
    assert.equal(appliedArtWidth, "185px", "Column width panel must persist custom column width");
    // Reset column widths via ПКМ -> panel "По умолчанию" so dense default layout is restored
    await form.locator('#repair-order-goods thead th[data-col-key="article"]').click({ button: "right" });
    await page.locator(".dg-col-width-ctx-menu:not([hidden])").getByRole("menuitem", { name: /Ширина столбца/ }).click();
    await widthsPanel.waitFor({ state: "visible" });
    await widthsPanel.locator('[data-dg-widths-reset-all="true"]').click();
    await widthsPanel.locator('[data-dg-widths-apply="true"]').click();
    assert.equal(await widthsPanel.count(), 0);
    const resetArtWidth = await form.locator('#repair-order-goods col[data-col-key="article"]').evaluate((c) => c.style.width);
    assert.equal(resetArtWidth, "", "Resetting column widths must clear custom width");
    // PC UI Kit: "Порядок и видимость колонок" lives inside "Ещё" menu to the right of search
    await form.locator("#repair-order-goods .dg-panel-toolbar__right .dg-more-menu__btn").click();
    assert.equal(await form.locator("#repair-order-goods .dg-more-menu__list").getByText("Порядок и видимость колонок").isVisible(), true);
    await page.keyboard.press("Escape");
    // Single click selects row (1C standard) without "Выбрано позиций" text; double click on Наименование cell opens clean UI Kit picker
    const firstNameCell = form.locator('#repair-order-goods tbody tr.order-committed-row th[data-dg-edit-cell="name"]').first();
    await firstNameCell.click();
    assert.equal(await firstNameCell.locator("input.dg-cell-input--name").count(), 0, "Single click selects row and must not open inline editor");
    assert.equal(await form.locator(".order-committed-bulk-bar__count").count(), 0, "PC UI Kit must not display 'Выбрано позиций' count label");
    await firstNameCell.dblclick();
    const editNameInput = firstNameCell.locator("input.dg-cell-input--name");
    await editNameInput.waitFor({ state: "visible" });
    const editNameDrop = firstNameCell.locator(".order-inline-search-dropdown:not([hidden])");
    await editNameDrop.waitFor({ state: "visible" });
    await editNameDrop.locator('[data-dg-picker-create-product="true"]').waitFor({ state: "visible" });
    await editNameDrop.locator('[data-order-temporary="true"]').waitFor({ state: "visible" });
    const editNameGeom = await editNameInput.evaluate((inp) => {
      const ir = inp.getBoundingClientRect();
      const dr = inp.closest(".order-inline-search-wrap")?.querySelector(".order-inline-search-dropdown")?.getBoundingClientRect();
      return {
        textAlign: getComputedStyle(inp).textAlign,
        hasOrangeCreate: Boolean(inp.closest("th")?.querySelector("[data-order-row-create]")),
        inputW: Math.round(ir.width),
        dropW: dr ? Math.round(dr.width) : 0,
      };
    });
    assert.equal(editNameGeom.textAlign, "left", "Click-to-edit nomenclature input must be left-aligned");
    assert.equal(editNameGeom.hasOrangeCreate, false, "Click-to-edit nomenclature cell must not render orange '+' button");
    assert.ok(editNameGeom.dropW >= editNameGeom.inputW - 2, `Click-to-edit dropdown (${editNameGeom.dropW}px) must match input width (${editNameGeom.inputW}px)`);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "08b-desktop-work-order-name-edit-1440.png") });
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    assert.equal(await firstNameCell.locator("input.dg-cell-input--name").count(), 0, "Escape closes nomenclature click-to-edit cleanly");
    // Verify № column in goods table & default "без НДС" VAT dropdown
    assert.equal(await form.locator("#repair-order-goods thead th").first().textContent(), "№");
    assert.match(await form.locator(".dg-vat-toggle-link").textContent(), /без НДС/i);
    // Verify PC UI Kit 1C dblclick-to-edit (ZERO pencil edit buttons, ZERO checkboxes, dblclick cell -> inline input, Enter commits, Esc reverts)
    assert.equal(await form.locator("#repair-order-goods [data-order-committed-edit]").count(), 0, "PC table must not render pencil edit buttons");
    const firstQtyCell = form.locator('#repair-order-goods tbody tr.order-committed-row td[data-dg-edit-cell="quantity"]').first();
    const origQtyText = (await firstQtyCell.textContent()).trim();
    await firstQtyCell.dblclick();
    const qtyInlineInput = firstQtyCell.locator("input.dg-cell-input--inline");
    await qtyInlineInput.waitFor({ state: "visible" });
    const qtyInputStyle = await qtyInlineInput.evaluate((inp) => {
      const cs = getComputedStyle(inp);
      return { borderTopWidth: cs.borderTopWidth, borderRadius: cs.borderRadius };
    });
    assert.equal(qtyInputStyle.borderTopWidth, "0px", "Inline numeric cell editor must be borderless (no box-in-box)");
    assert.equal(qtyInputStyle.borderRadius, "0px", "Inline numeric cell editor must have 0px border-radius");
    await qtyInlineInput.fill("3");
    await qtyInlineInput.press("Enter");
    assert.equal((await firstQtyCell.textContent()).trim(), "3");
    assert.equal(await firstQtyCell.locator("input").count(), 0, "Committed cell returns to clean text after Enter");
    const firstPriceCell = form.locator('#repair-order-goods tbody tr.order-committed-row td[data-dg-edit-cell="price"]').first();
    const origPriceText = (await firstPriceCell.textContent()).trim();
    await firstPriceCell.dblclick();
    const priceInlineInput = firstPriceCell.locator("input.dg-cell-input--inline");
    await priceInlineInput.waitFor({ state: "visible" });
    await priceInlineInput.fill("9999");
    await priceInlineInput.press("Escape");
    assert.equal((await firstPriceCell.textContent()).trim(), origPriceText, "Escape reverts cell value");
    await firstQtyCell.click({ button: "right" });
    await form.locator(".dg-ctx-menu:not([hidden])").getByRole("menuitem", { name: /Отменить правки строки/ }).click();
    assert.equal((await firstQtyCell.textContent()).trim(), origQtyText, "Context menu revert restores original quantity");

    const orderGeom = await page.evaluate(() => {
      const dlg = document.querySelector("dialog.repair-order.repair-order--workspace-tab[open]");
      const ths = [...dlg.querySelectorAll("#repair-order-goods .repair-order-table thead th:not(.repair-order-stock, .repair-order-supply)")];
      const wrappedHeaders = ths.filter((th) => {
        const range = document.createRange();
        range.selectNodeContents(th.querySelector("span") || th);
        const lines = new Set([...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1).map((r) => Math.round(r.top)));
        return lines.size > 1;
      }).map((th) => th.textContent.trim());
      const clippedHeaders = [...dlg.querySelectorAll("#repair-order-goods .repair-order-table thead th")]
        .filter((th) => {
          if (th.offsetWidth <= 0) return false;
          const thRect = th.getBoundingClientRect();
          const range = document.createRange();
          const contentNodes = [...th.childNodes].filter((n) => !(n instanceof HTMLElement && /resiz/i.test(n.className)));
          if (!contentNodes.length) return false;
          range.setStartBefore(contentNodes[0]);
          range.setEndAfter(contentNodes[contentNodes.length - 1]);
          return range.getBoundingClientRect().right > thRect.right + 1;
        })
        .map((th) => `${th.textContent.trim()}:${th.scrollWidth}>${th.clientWidth}`);
      const headerRowHeight = Math.round(dlg.querySelector(".repair-order-table thead tr")?.getBoundingClientRect().height || 0);
      const rows = [...dlg.querySelectorAll("#repair-order-goods .repair-order-table tbody tr")];
      const avgRowHeight = rows.length ? Math.round(rows.reduce((s, r) => s + r.getBoundingClientRect().height, 0) / rows.length) : 0;
      return {
        borderRadius: getComputedStyle(dlg).borderRadius,
        backVisible: getComputedStyle(dlg.querySelector(".repair-order-back")).display !== "none",
        h2Visible: getComputedStyle(dlg.querySelector("#repair-order-title")).display !== "none",
        wrappedHeaders,
        clippedHeaders,
        headerRowHeight,
        avgRowHeight,
        noOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      };
    });
    assert.equal(orderGeom.borderRadius, "0px", "PC Work Order tab must sit flush with 0px border-radius");
    assert.equal(orderGeom.backVisible, false, "Redundant mobile back link must be hidden on PC tab");
    assert.equal(orderGeom.h2Visible, false, "Duplicate giant H2 title must be hidden on PC tab");
    assert.deepEqual(orderGeom.wrappedHeaders, [], `Single-line table headers must not wrap: ${orderGeom.wrappedHeaders.join(", ")}`);
    assert.deepEqual(orderGeom.clippedHeaders, [], `Table headers must not clip: ${orderGeom.clippedHeaders.join(", ")}`);
    assert.ok(orderGeom.headerRowHeight <= 46, `Header row must stay compact, got ${orderGeom.headerRowHeight}px`);
    assert.ok(orderGeom.avgRowHeight <= 42, `Expected dense 1C-style table rows, got avgRowHeight=${orderGeom.avgRowHeight}px`);
    assert.equal(orderGeom.noOverflow, true, "PC Work Order tab must not overflow horizontally");

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "08-desktop-work-order-tab-1440.png") });
    }
    // Verify exact 1C temporary good highlight (#ede6ff / #4c2d78) in З-Н (both committed row and newly added row)
    const committedTempRow = form.locator("#repair-order-goods tbody tr.order-committed-row.is-temporary").first();
    await committedTempRow.waitFor({ state: "visible" });
    const committedTempStyle = await committedTempRow.locator("th.repair-order-line-name").evaluate((el) => ({
      bg: getComputedStyle(el).backgroundColor,
      color: getComputedStyle(el).color,
    }));
    assert.equal(committedTempStyle.bg, "rgb(237, 230, 255)", "Committed temporary row in З-Н must match 1C purple bg");
    assert.equal(committedTempStyle.color, "rgb(76, 45, 120)", "Committed temporary row in З-Н must match 1C purple text");
    // Toggling «Не учитывать» suppresses temporary purple highlight just like 1C
    const tempRowKey = await committedTempRow.getAttribute("data-committed-row-key");
    await committedTempRow.locator('input[aria-label="Не учитывать"]').click();
    assert.equal(await form.locator("#repair-order-goods tbody tr.order-committed-row.is-temporary").count(), 0, "Checking Не учитывать must suppress temporary purple highlight");
    await form.locator(`#repair-order-goods tbody tr.order-committed-row[data-committed-row-key="${tempRowKey}"]`).click({ button: "right" });
    await form.locator(".dg-ctx-menu:not([hidden])").getByRole("menuitem", { name: /Отменить правки строки/ }).click();
    assert.equal(await form.locator("#repair-order-goods tbody tr.order-committed-row.is-temporary").count(), 1, "Reverting restores temporary purple highlight");
    // Verify temporary highlight also works for З-П (Заказ покупателя) — both committed and newly added temporary rows
    await form.locator(".dg-ro-toolbar").getByText("← К списку").click();
    await pcJournal.locator('tbody tr.dg-row[data-dg-id="44444444-4444-4444-8444-444444444444"]').dblclick();
    const zpForm = page.locator('dialog.repair-order.repair-order--workspace-tab[open][data-document-type="order"]');
    await zpForm.locator("#repair-order-goods tbody tr.order-committed-row.is-temporary").first().waitFor({ state: "visible" });
    const zpTempStyle = await zpForm.locator("#repair-order-goods tbody tr.order-committed-row.is-temporary th.repair-order-line-name").first().evaluate((el) => ({
      bg: getComputedStyle(el).backgroundColor,
      color: getComputedStyle(el).color,
    }));
    assert.equal(zpTempStyle.bg, "rgb(237, 230, 255)", "Committed temporary row in З-П must match 1C purple bg");
    assert.equal(zpTempStyle.color, "rgb(76, 45, 120)", "Committed temporary row in З-П must match 1C purple text");
    await zpForm.locator('#repair-order-goods [data-order-add-row="order"]').click();
    await zpForm.locator('#repair-order-goods input[data-order-row-search="goods"]').first().fill("Временная заглушка");
    await zpForm.locator('#repair-order-goods [data-order-temporary="true"]').click();
    const zpNewTempStyle = await zpForm.locator("#repair-order-goods tbody tr.order-inline-row.is-temporary th.repair-order-line-name").first().evaluate((el) => ({
      bg: getComputedStyle(el).backgroundColor,
      color: getComputedStyle(el).color,
    }));
    assert.equal(zpNewTempStyle.bg, "rgb(237, 230, 255)", "Newly added temporary row in З-П must match 1C purple bg");
    assert.equal(zpNewTempStyle.color, "rgb(76, 45, 120)", "Newly added temporary row in З-П must match 1C purple text");
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "08d-desktop-zp-temporary-1440.png") });
    }
    await zpForm.locator("#repair-order-goods tbody tr.order-inline-row.is-new").first().click({ button: "right" });
    await zpForm.locator(".dg-ctx-menu:not([hidden])").getByRole("menuitem", { name: /Удалить строку/ }).click();
    await zpForm.locator(".dg-ro-toolbar .dg-btn--icon-only").last().click();
    await form.locator("#repair-order-goods .repair-order-table").waitFor({ state: "visible" });

    const host = page.locator("#dw-order-host");
    for (const width of [1920, 3200, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      if (width === 1440) await host.evaluate((node) => { node.style.width = "505px"; });
      assert.equal(await form.evaluate((node) => node.scrollWidth <= node.clientWidth), true, "Only table may scroll horizontally");
      if (screenshotDir) await form.screenshot({ path: join(screenshotDir, "order-" + (width === 1440 ? "split" : width) + ".png") });
    }
    await host.evaluate((node) => node.style.removeProperty("width"));

    const pcHeader = form.locator(".dg-ro-header");
    const selector = pcHeader.getByRole("combobox", { name: "Статус заказ-наряда" });
    const pickHeaderStatus = async (label) => {
      await selector.click();
      await pcHeader.locator('.dg-select-menu [role="option"]', { hasText: label }).first().click();
    };
    const discount = form.locator(".repair-order-footer [data-order-total-discount-pct]");
    assert.equal(await pcHeader.locator("select").count(), 0, "PC header must use UI Kit dropdowns instead of native OS <select>");
    assert.match(await pcHeader.locator(".dg-doc-extra__summary").innerText(), /ИП Кивасёв/);
    assert.match(await pcHeader.locator(".dg-doc-extra__summary").innerText(), /Серт\.: 2/);
    assert.equal(await discount.isVisible(), true);
    assert.equal(await form.locator("#repair-order-goods .order-discount-bar").count(), 0);
    assert.equal(await selector.getAttribute("data-value"), "В работе");
    // Changing status stages in draft and does NOT immediately post until "Провести"
    await pickHeaderStatus("Готов к проверке");
    assert.deepEqual(headerChanges, []);
    await form.locator('[data-order-pc-cancel="true"]').click();
    assert.equal(await selector.getAttribute("data-value"), "В работе");
    assert.deepEqual(headerChanges, []);
    assert.deepEqual(await form.locator("th.repair-order-supply .stock-split-header span").allTextContents(), ["О", "З"]);
    assert.deepEqual(await form.locator("td.repair-order-supply").first().locator("button").allTextContents(), ["1", "2"]);
    const verifyIncoming = async (endpoint, side) => {
      const [req] = await Promise.all([
        page.waitForRequest((req) => {
          const url = new URL(req.url());
          return url.pathname === endpoint && url.searchParams.get("side") === side && url.searchParams.get("product") === "prod-1";
        }, { timeout: 6000 }),
        form.locator("td.repair-order-supply").first().locator('[data-incoming-side="' + side + '"]').click({ timeout: 2000 }),
      ]);
      void req;
      await form.locator("#repair-order-incoming .nomenclature-incoming-close").click();
    };
    assert.deepEqual(headerLookups, [], "Read-only display needs no directory lookups");
    await verifyIncoming("/api/repairs/refresh/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/incoming", "original");

    // Edit inline header fields (status, mileage, responsible) + certificates inside Доп. реквизиты, then click Провести
    await pickHeaderStatus("Готов к проверке");
    await pcHeader.locator('[data-ro-field="mileage"]').fill("152000");
    await pcHeader.locator('[data-ro-field="mileage"]').dispatchEvent("change");
    await pcHeader.locator('[data-ro-field="responsibleId"]').click();
    await pcHeader.locator(".dg-ro-picker__opt", { hasText: "Смирнов Алексей" }).click();
    assert.deepEqual(headerChanges, [], "Inline header edits must wait until Провести / Записать");
    await form.locator('[data-order-pc-save="post"]').click();
    await form.locator('.dg-ro-banner[data-tone="success"]').waitFor();
    assert.deepEqual(headerChanges, [{ status: "Готов к проверке", mileage: 152000, responsibleId: "employee" }]);
    assert.equal(await selector.getAttribute("data-value"), "Готов к проверке");
    // After saving/posting, PC header fields must stay editable (not stuck disabled while saving!)
    assert.equal(await selector.isDisabled(), false, "Status select must remain enabled after posting");
    assert.equal(await pcHeader.locator('[data-ro-field="mileage"]').evaluate((el) => el.readOnly), false, "Mileage input must remain editable after posting");

    // Switch to Работы tab via unified .dg-tabs
    await form.locator(".dg-ro-tabs-host .dg-tab", { hasText: "Работы" }).click();
    assert.equal(await discount.isVisible(), true);
    assert.equal(await form.locator("#repair-order-work tbody tr").count(), 2);
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "work-1440.png") });
    await form.locator(".dg-ro-tabs-host .dg-tab", { hasText: "Товары" }).click();
    assert.equal(orderRefreshRequests, 1);
    await form.locator(".dg-ro-title").click();

    // INSTANT HID BARCODE SCAN WITHOUT CLICKING ANY BUTTON (silently active even without scanner badge!):
    // (a) Immediate beep right after opening the Work Order tab!
    await simulateHidScan(page, [..."4607024123456", "Enter"], { gapMs: 6 });
    await page.locator("dialog.repair-order.repair-order--workspace-tab .repair-order-table tbody", { hasText: "Свеча зажигания NGK BKR6E" }).waitFor({ state: "visible" });
    assert.equal(scannedOrderBarcodes.at(-1), "4607024123456");

    // (b) Beep with 1C F7 prefix while cursor is inside the order's table search input -> scans cleanly & leaves search empty!
    const orderSearchSel = 'dialog.repair-order.repair-order--workspace-tab [data-order-table-search="goods"]';
    await page.locator(orderSearchSel).focus();
    await simulateHidScan(page, ["F7", ..."4607024999999", "Enter"], { gapMs: 6, targetSelector: orderSearchSel });
    await page.locator("dialog.repair-order.repair-order--workspace-tab .repair-order-table tbody", { hasText: "Ремень ГРМ Gates 5468XS" }).waitFor({ state: "visible" });
    assert.equal(await page.locator(orderSearchSel).inputValue(), "", "Order search input must stay clean after F7 scan");

    // (c) Plain fast beep without F7 while cursor is inside order search input -> restores search input & adds product!
    await page.locator(orderSearchSel).focus();
    await simulateHidScan(page, [..."4607024888888", "Enter"], { gapMs: 6, targetSelector: orderSearchSel });
    await page.locator("dialog.repair-order.repair-order--workspace-tab .repair-order-table tbody", { hasText: "Лампа H7 Osram Original" }).waitFor({ state: "visible" });
    assert.equal(await page.locator(orderSearchSel).inputValue(), "", "Order search input must be restored after plain fast HID scan");

    // Return to Заказ-наряды list via left sidebar -> Work Order #1 stays open with unsaved edits in group!
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"] .dw-open-tab__main').click();
    await pcJournal.locator("tbody tr.dg-row").nth(1).waitFor({ state: "visible" });
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"] .dw-open-tab__count').textContent(), "2");

    // Open Work Order #2 -> now Заказ-наряды group has 3 items (list + 2 orders)!
    await pcJournal.locator('tbody tr.dg-row[data-dg-id="22222222-2222-4222-8222-222222222222"]').dblclick();
    await page.locator("dialog.repair-order.repair-order--workspace-tab[open] #repair-order-goods .repair-order-table").waitFor({ state: "visible" });
    assert.match(await page.locator("#dw-active-title").textContent(), /Заказ-наряд 2401/);
    assert.equal(await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"] .dw-open-tab__count').textContent(), "3");

    assert.equal(await selector.getAttribute("data-value"), "Готов к проверке", "Admin can change individual order status");
    assert.equal(await pcHeader.locator('[data-ro-field="mileage"]').inputValue(), "0");
    assert.doesNotMatch(await pcHeader.locator(".dg-doc-extra__summary").innerText(), /ИП Кивасёв/);
    // Individual work order: no «Оплата наличными» checkbox in header; footer «Наличными / Картой» toggle updates footer total immediately (like 1C)
    assert.equal(await pcHeader.locator('label.dg-checkbox-field input[type="checkbox"]').count(), 0, "Cash payment checkbox must be removed from PC header");
    const payCashBtn = form.locator('.repair-order-footer .repair-order-payment [data-payment="cash"]');
    const payCardBtn = form.locator('.repair-order-footer .repair-order-payment [data-payment="card"]');
    assert.equal(await payCashBtn.isDisabled(), false, "Cash payment toggle must be enabled for individual client");
    const totalEl = form.locator(".repair-order-footer .repair-order-total-item dd");
    const totalBeforeCashToggle = (await totalEl.textContent()).trim();
    const wasCashPressed = (await payCashBtn.getAttribute("aria-pressed")) === "true";
    await (wasCashPressed ? payCardBtn : payCashBtn).click();
    assert.equal(await payCashBtn.getAttribute("aria-pressed"), String(!wasCashPressed));
    const totalAfterCashToggle = (await totalEl.textContent()).trim();
    assert.notEqual(totalAfterCashToggle, totalBeforeCashToggle, "Clicking payment toggle must immediately update footer total before posting");
    // Toggle back to leave Order #2 clean
    await (wasCashPressed ? payCashBtn : payCardBtn).click();
    assert.equal((await totalEl.textContent()).trim(), totalBeforeCashToggle);
    // Hover over Заказ-наряды tab -> grouped hover popover shows Список first, then both open orders!
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="repairs"]').hover();
    await page.locator("#dw-tab-group-popover:not([hidden])").waitFor({ state: "visible" });
    const repairsGroupTitles = await page.locator("#dw-tab-group-popover .dw-group-popover__item-title").allTextContents();
    assert.equal(repairsGroupTitles[0], "Заказ-наряды (список)");
    assert.ok(repairsGroupTitles.some((t) => /Заказ-наряд 2394/.test(t)), `Expected order 2394 in group popover: ${repairsGroupTitles}`);
    assert.ok(repairsGroupTitles.some((t) => /Заказ-наряд 2401/.test(t)), `Expected order 2401 in group popover: ${repairsGroupTitles}`);

    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "09-desktop-orders-hover-group-1440.png") });
    }

    // Switch back to Order #1 via hover popover -> 0 extra 1C refresh requests AND all 3 scanned items preserved!
    const refreshReqsBefore = orderRefreshRequests;
    await page.locator("#dw-tab-group-popover .dw-group-popover__item", { hasText: "Заказ-наряд 2394" }).click();
    assert.match(await page.locator("#dw-active-title").textContent(), /Заказ-наряд 2394/);
    assert.equal(orderRefreshRequests, refreshReqsBefore, "Switching to already-open Work Order tab must trigger 0 extra 1C requests");
    await page.locator("dialog.repair-order.repair-order--workspace-tab .repair-order-table tbody", { hasText: "Свеча зажигания NGK BKR6E" }).waitFor({ state: "visible" });

    assert.equal(await selector.getAttribute("data-value"), "Готов к проверке");
    await discount.fill("10");
    await discount.press("Enter");
    assert.equal(await discount.inputValue(), "10");
    assert.ok(Number(await form.locator(".repair-order-footer [data-order-total-discount-amt]").inputValue()) > 0);
    const amountInput = form.locator(".repair-order-footer [data-order-total-discount-amt]");
    await amountInput.fill("150");
    await amountInput.press("Enter");
    assert.equal(await amountInput.inputValue(), "150");
    assert.equal(orderRefreshRequests, refreshReqsBefore);

    // Closing dirty Work Order #1 via topbar × triggers UI-Kit dgConfirmDialog -> discard closes cleanly!
    await page.locator("#dw-close-active-tab").click();
    await page.locator("dialog.dg-confirm-dialog[open]").waitFor({ state: "visible" });
    await page.locator("dialog.dg-confirm-dialog[open] .dg-btn--danger").click();
    // Auto-returns to remaining open Work Order #2 -> close it cleanly via topbar × -> returns to Заказ-наряды list!
    assert.match(await page.locator("#dw-active-title").textContent(), /Заказ-наряд 2401/);
    await page.locator("#dw-close-active-tab").click();
    await pcJournal.locator("tbody tr.dg-row").first().waitFor({ state: "visible" });

    // Open Work Order #3 (without header edit permission) -> status select is disabled
    await pcJournal.locator('tbody tr.dg-row[data-dg-id^="33333333"]').dblclick();
    await form.locator(".dg-ro-header").waitFor();
    assert.equal(await form.locator('.dg-ro-header [data-ro-field="status"]').isDisabled(), true);
    await page.locator("#dw-close-active-tab").click();

    // Open Customer Order directly from the merged Заказ-наряды list (filter by "Только заказы покупателя")!
    await pcJournal.locator("#dg-rep-filter-kind").click();
    await pcJournal.locator('.dg-select-menu:not([hidden]) [role="option"][data-value="customerOrder"]').click();
    assert.equal(await pcJournal.locator("tbody tr.dg-row").count(), 2, "Expected 2 customer orders in merged list");
    assert.equal(await pcJournal.locator("tbody tr.dg-group-row").count(), 2, "Expected Юр. лица and Физ. лица groups in З-П");

    await pcJournal.locator("tbody tr.dg-row").first().dblclick();
    await form.locator("td.repair-order-supply").first().waitFor();
    assert.deepEqual(await form.locator("th.repair-order-supply .stock-split-header span").allTextContents(), ["О", "З"]);
    assert.equal(await form.locator('.dg-ro-header [data-ro-field="status"]').isDisabled(), true);
    await verifyIncoming("/api/nomenclature/incoming", "replacement");
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, "customer-order.png") });
    await page.locator("#dw-close-active-tab").click();
    await pcJournal.locator(".dg-rail-reset:visible").click();

    // Test Vertical & Horizontal Split View (context menu + toggle orientation)
    await page.locator('#dw-open-tabs-list [data-dw-tab-key="markup"]').click({ button: "right" });
    await page.locator('#dw-tab-context-menu [data-dw-context-action="split-v"]').click();
    await page.locator(".function-content.dw-split--vertical").waitFor({ state: "visible" });
    assert.equal(await page.locator("#repairs-function").isVisible(), true);
    assert.equal(await page.locator("#markup-function").isVisible(), true);
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "07-desktop-split-vertical-1440.png") });
    }
    await page.locator("#dw-split-toggle-dir").click();
    await page.locator(".function-content.dw-split--horizontal").waitFor({ state: "visible" });
    await page.locator("#dw-close-active-tab").click();
    await page.waitForFunction(() => !document.querySelector(".function-content").classList.contains("dw-split-active"));

    // Home view screenshot
    await page.locator("#dw-home-tab").click();
    await page.locator("#dw-home-view:not([hidden])").waitFor({ state: "visible" });
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "05-desktop-home-new-year-1440.png") });
    }

    // Toggle back to Classic Mode -> verifies clean restore
    await page.locator("#dw-mode-toggle").click();
    await page.waitForFunction(() => !document.documentElement.classList.contains("desktop-workspace"));
    assert.equal(await page.locator("#dw-sidebar").isVisible(), false);
    assert.equal(await page.locator(".function-tabs").isVisible(), true);

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

    // 2. Tablet 1024x640 (touch) & Mobile 390x844 (touch) -> Desktop Workspace MUST stay OFF!
    for (const [label, opts] of [
      ["tablet", { viewport: { width: 1024, height: 640 }, hasTouch: true }],
      ["mobile", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
    ]) {
      const ctx = await browser.newContext(opts);
      await ctx.request.post(`${origin}/api/auth/login`, {
        data: { fio: "Администратор", password: "admin-dw-pass" },
      });
      const p = await ctx.newPage();
      await p.addInitScript(() => localStorage.setItem("autoservice.activeFunction", "repairs"));
      await intercept(p, origin);
      await p.goto(origin);
      await p.waitForFunction(() => window.aggregatorAuthState?.ready);
      assert.equal(await p.evaluate(() => document.documentElement.classList.contains("desktop-workspace")), false, `${label} must not enter desktop mode`);
      assert.equal(await p.locator("#dw-sidebar").isVisible(), false, `${label} must hide desktop sidebar`);
      assert.equal(await p.locator("#dw-mode-toggle").isVisible(), false, `${label} must hide mode toggle`);
      assert.equal(await p.locator("#repairs-pc-filters").isVisible(), false, `${label} must hide PC repairs filter sidebar`);
      assert.equal(await p.locator("#repairs-pc-mount").isVisible(), false, `${label} must hide PC repairs UI-Kit mount`);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `${label} no overflow`);
      await p.locator('#repairs-rows tr[data-repair-client-type="legal"] .repair-order-link').first().click();
      const classic = p.locator("dialog.repair-order[open]");
      await classic.locator(".repair-order-facts").waitFor();
      assert.equal(await classic.locator(".repair-order-status-select").count(), 0);
      assert.equal(await classic.locator(".repair-order-status-btn").count(), 3);
      assert.equal(await classic.locator("#repair-order-goods .order-discount-bar").isVisible(), true);
      assert.equal(await classic.locator(".repair-order-footer .order-discount-bar").count(), 0);
      assert.doesNotMatch(await classic.locator(".repair-order-facts").innerText(), /Организация|Сертификаты|Оплата наличными/);
      await ctx.close();
    }
  } finally {
    await browser?.close();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
