import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integration = "/api/integration/1c/nomenclature";
const password = "test-password";

const emp1 = randomUUID();
const emp2 = randomUUID();
const emp3 = randomUUID();
const emp4 = randomUUID();

function rankingFixture(from, to, clientType) {
  const factor = clientType === "legal" ? 0.55 : clientType === "individual" ? 0.45 : 1;
  const employees = [
    {
      id: emp1,
      name: "Иванов Алексей",
      rank: 1,
      liveClients: Math.max(1, Math.round(42 * factor)),
      soldQuantity: Math.round(198 * factor),
      retailAmount: Math.round(512400 * factor),
      purchaseAmount: Math.round(327900 * factor),
      grossProfit: Math.round(184500 * factor),
      marginPercent: 36.0,
    },
    {
      id: emp2,
      name: "Петров Дмитрий",
      rank: 2,
      liveClients: Math.max(1, Math.round(31 * factor)),
      soldQuantity: Math.round(154 * factor),
      retailAmount: Math.round(389000 * factor),
      purchaseAmount: Math.round(256800 * factor),
      grossProfit: Math.round(132200 * factor),
      marginPercent: 34.0,
    },
    {
      id: emp3,
      name: "Сидорова Елена",
      rank: 3,
      liveClients: Math.max(1, Math.round(28 * factor)),
      soldQuantity: Math.round(130 * factor),
      retailAmount: Math.round(324200 * factor),
      purchaseAmount: Math.round(215780 * factor),
      grossProfit: Math.round(108420 * factor),
      marginPercent: 33.4,
    },
    {
      id: emp4,
      name: "Козлов Максим",
      rank: 4,
      liveClients: Math.max(1, Math.round(19 * factor)),
      soldQuantity: Math.round(92 * factor),
      retailAmount: Math.round(196500 * factor),
      purchaseAmount: Math.round(135300 * factor),
      grossProfit: Math.round(61200 * factor),
      marginPercent: 31.1,
    },
  ];
  const retailAmount = employees.reduce((acc, item) => acc + item.retailAmount, 0);
  const purchaseAmount = employees.reduce((acc, item) => acc + item.purchaseAmount, 0);
  const grossProfit = employees.reduce((acc, item) => acc + item.grossProfit, 0);
  const soldQuantity = employees.reduce((acc, item) => acc + item.soldQuantity, 0);
  const liveClients = employees.reduce((acc, item) => acc + item.liveClients, 0) - 2;
  return {
    view: "grossProfitRanking",
    from,
    to,
    clientType,
    summary: {
      employeesCount: employees.length,
      liveClients,
      soldQuantity,
      retailAmount,
      purchaseAmount,
      grossProfit,
      marginPercent: Math.round((grossProfit / retailAmount) * 1000) / 10,
    },
    employees,
  };
}

function detailsFixture(from, to, clientType) {
  const allItems = [
      {
        date: "2026-12-04T14:22:00",
        documentName: "Заказ покупателя 000314 от 04.12.2026",
        documentKind: "order",
        clientName: "Соколов Игорь (Toyota Camry)",
        clientType: "individual",
        productId: randomUUID(),
        productName: "Фильтр масляный | MANN-FILTER",
        article: "W712/95",
        quantity: 2,
        retailPrice: 1250,
        retailAmount: 2500,
        purchasePrice: 800,
        purchaseAmount: 1600,
        grossProfit: 900,
        sellerName: "Петров Дмитрий",
        sellerDiffers: true,
      },
      {
        date: "2026-12-03T10:05:00",
        documentName: "Заказ-наряд 000188 от 03.12.2026",
        documentKind: "workOrder",
        paymentMode: "card",
        clientName: "«Логистика Плюс» ООО",
        clientType: "legal",
        productId: randomUUID(),
        productName: "Колодки тормозные передние | TRW",
        article: "GDB1550",
        quantity: 4,
        retailPrice: 4200,
        retailAmount: 16800,
        purchasePrice: 2700,
        purchaseAmount: 10800,
        grossProfit: 6000,
        sellerName: "Иванов Алексей",
        sellerDiffers: false,
      },
      {
        date: "2026-12-03T10:05:00",
        documentName: "Заказ-наряд 000188 от 03.12.2026",
        documentKind: "workOrder",
        paymentMode: "card",
        clientName: "«Логистика Плюс» ООО",
        clientType: "legal",
        productId: randomUUID(),
        productName: "Диск тормозной передний | BREMBO",
        article: "09.9772.11",
        quantity: 2,
        retailPrice: 3500,
        retailAmount: 7000,
        purchasePrice: 2500,
        purchaseAmount: 5000,
        grossProfit: 2000,
        sellerName: "Иванов Алексей",
        sellerDiffers: false,
      },
      {
        date: "2026-12-02T16:40:00",
        documentName: "Заказ покупателя 000291 от 02.12.2026",
        documentKind: "order",
        clientName: "Морозов Андрей (Kia Rio)",
        clientType: "individual",
        productId: randomUUID(),
        productName: "Свеча зажигания иридиевая | NGK",
        article: "LZKR6B-10E",
        quantity: 4,
        retailPrice: 950,
        retailAmount: 3800,
        purchasePrice: 610,
        purchaseAmount: 2440,
        grossProfit: 1360,
        sellerName: "Сидорова Елена",
        sellerDiffers: true,
      },
    ];
  const allClients = [
    {
      id: randomUUID(),
      name: "Toyota Camry | А123ВС163",
      clientType: "individual",
      brand: "Toyota",
      model: "Camry",
      plate: "А123ВС163",
      phone: "+7 (927) 111-22-33",
    },
    {
      id: randomUUID(),
      name: "«Логистика Плюс» ООО",
      clientType: "legal",
      brand: "",
      model: "",
      plate: "",
      phone: "+7 (846) 555-00-99",
    },
    {
      id: randomUUID(),
      name: "Kia Rio | Е777КХ163",
      clientType: "individual",
      brand: "Kia",
      model: "Rio",
      plate: "Е777КХ163",
      phone: "+7 (937) 444-55-66",
    },
  ];
  const clients = clientType === "all" ? allClients : allClients.filter((client) => client.clientType === clientType);
  const items = clientType === "all" ? allItems : allItems.filter((item) => item.clientType === clientType);
  const soldQuantity = items.reduce((acc, item) => acc + item.quantity, 0);
  const retailAmount = items.reduce((acc, item) => acc + item.retailAmount, 0);
  const purchaseAmount = items.reduce((acc, item) => acc + item.purchaseAmount, 0);
  const grossProfit = items.reduce((acc, item) => acc + item.grossProfit, 0);
  return {
    view: "grossProfitDetails",
    from,
    to,
    clientType,
    employee: {
      id: emp1,
      name: "Иванов Алексей",
      liveClients: clientType === "legal" ? 1 : clientType === "individual" ? 2 : 42,
      soldQuantity,
      retailAmount,
      purchaseAmount,
      grossProfit,
      marginPercent: retailAmount > 0 ? Math.round((grossProfit / retailAmount) * 1000) / 10 : 0,
    },
    items,
    clients,
  };
}

test("personnel ranking, hover breakdown, client filter, drill-down search and responsive layout", { timeout: 90000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "personnel-browser-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  let browser;
  let workerRunning = true;
  const processedJobs = [];

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (url, data, headers = {}) => fetch(origin + url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    });

    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password }))
      .headers.get("set-cookie").split(";", 1)[0];
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    // Register worker v26 immediately
    const initialPoll = await fetch(`${origin}${integration}/requests?stock=26&waitSeconds=0`, { headers: workerHeaders });
    assert.equal(initialPoll.status, 200);

    // Background mock 1C worker
    const workerLoop = (async () => {
      while (workerRunning) {
        try {
          const poll = await fetch(`${origin}${integration}/requests?stock=26&waitSeconds=1`, { headers: workerHeaders });
          if (!poll.ok) break;
          const { request: job } = await poll.json();
          if (!job?.options?.personnel) continue;
          const req = job.options.personnel;
          processedJobs.push(req);
          const result = req.view === "grossProfitRanking"
            ? rankingFixture(req.from, req.to, req.clientType)
            : detailsFixture(req.from, req.to, req.clientType);
          await post(`${integration}/stock-results`, {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            lastSortValue: null,
            personnel: result,
          }, workerHeaders);
        } catch {
          break;
        }
      }
    })();

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });

    const pageErrors = [];
    const personnelRequests = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.startsWith("/api/personnel/")) {
        personnelRequests.push(req.url());
      }
    });

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.fill("#auth-fio", "Администратор");
    await page.fill("#auth-password", password);
    await page.click("#auth-login-button");

    // Open Gross Profit tab inside "Компания" (via Desktop Workspace navigation at 1440px)
    const dwSection = page.locator('#dw-sections-nav [data-dw-section-id="company"]');
    await dwSection.waitFor({ state: "visible" });
    await dwSection.click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:personnel"]').click();

    // Wait for ranking rows
    const rows = page.locator("#personnel-ranking-body tr");
    await rows.first().waitFor({ state: "visible" });
    assert.equal(await rows.count(), 4);
    assert.equal(personnelRequests.length, 1, "Opening tab makes exactly 1 request");

    // Verify default dates are current month
    const fromVal = await page.locator("#personnel-date-from").inputValue();
    const toVal = await page.locator("#personnel-date-to").inputValue();
    assert.match(fromVal, /^\d{4}-\d{2}-01$/);
    assert.ok(toVal >= fromVal);

    // Verify hover breakdown popover shows retail & purchase sums
    const firstProfitTrigger = rows.first().locator(".personnel-profit-trigger");
    await firstProfitTrigger.hover();
    const popover = page.locator("#personnel-profit-popover");
    await popover.waitFor({ state: "visible" });
    const popoverText = await popover.innerText();
    assert.match(popoverText, /Розничная сумма/);
    assert.match(popoverText, /Закупочная сумма/);
    assert.match(popoverText, /Валовая прибыль/);
    assert.match(popoverText, /512\s?400/);
    assert.match(popoverText, /327\s?900/);

    if (process.env.PERSONNEL_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.PERSONNEL_SCREENSHOT_DIR, "personnel-desktop-ranking.png"), fullPage: false });
    }

    // Switch client type filter -> Юр. лица
    await page.locator('[data-personnel-client-type="legal"]').click();
    await page.waitForFunction(() => document.querySelector("#personnel-total-clients")?.textContent?.trim() !== "118");
    assert.equal(processedJobs.at(-1).clientType, "legal");

    // Switch back to Все
    await page.locator('[data-personnel-client-type="all"]').click();
    await page.waitForFunction(() => document.querySelector("#personnel-total-clients")?.textContent?.trim() === "118");

    // Click first employee to open drill-down modal
    const reqCountBeforeDetail = personnelRequests.length;
    await rows.first().locator(".personnel-employee-name").click();
    const dialog = page.locator("#personnel-employee-dialog");
    await dialog.waitFor({ state: "visible" });
    const detailRows = page.locator("#personnel-detail-rows tr");
    await detailRows.first().waitFor({ state: "visible" });
    assert.equal(await detailRows.count(), 4);
    assert.equal(personnelRequests.length, reqCountBeforeDetail + 1);

    // "Только другой продавец" checkbox and yellow seller highlights are removed
    assert.equal(await page.locator("#personnel-detail-handoff").count(), 0);
    assert.equal(await page.locator(".personnel-seller--differs").count(), 0);

    if (process.env.PERSONNEL_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.PERSONNEL_SCREENSHOT_DIR, "personnel-desktop-modal.png"), fullPage: false });
    }

    // Client-side search inside modal makes 0 extra network requests
    await page.locator("#personnel-detail-search").fill("TRW");
    assert.equal(await detailRows.count(), 1);
    assert.match(await detailRows.first().innerText(), /GDB1550/);
    assert.equal(personnelRequests.length, reqCountBeforeDetail + 1, "Search inside modal must not trigger 1C requests");

    // Clear search
    await page.locator("#personnel-detail-search").fill("");
    assert.equal(await detailRows.count(), 4);

    // Switch to "Заказ-наряды" tab with 0 extra network requests:
    // shows both work orders and customer orders with their goods and overall order sums.
    const reqCountBeforeWorkOrdersTab = personnelRequests.length;
    await page.locator('[data-personnel-detail-tab="workOrders"]').click();
    const woRows = page.locator("#personnel-detail-work-orders-rows tr");
    await woRows.first().waitFor({ state: "visible" });
    assert.equal(await woRows.count(), 3);
    assert.equal(personnelRequests.length, reqCountBeforeWorkOrdersTab, "Switching to workOrders tab must not trigger 1C requests");

    // First row (newest): Заказ покупателя 000314 with its item and total sums
    const order314Text = await woRows.nth(0).innerText();
    assert.match(order314Text, /000314/);
    assert.match(order314Text, /Заказ покупателя/);
    assert.match(order314Text, /Фильтр масляный/);
    assert.match(order314Text, /W712\/95/);
    assert.match(order314Text, /2\s?500/);

    // Second row: Заказ-наряд 000188 with both parts listed and overall work-order sums
    const wo188Row = woRows.nth(1);
    const wo188Text = await wo188Row.innerText();
    assert.match(wo188Text, /000188/);
    assert.match(wo188Text, /Карта \(как нал\.\)/);
    assert.equal(await wo188Row.locator(".personnel-wo-item").count(), 2);
    assert.match(wo188Text, /Колодки тормозные передние/);
    assert.match(wo188Text, /GDB1550/);
    assert.match(wo188Text, /Диск тормозной передний/);
    assert.match(wo188Text, /09\.9772\.11/);
    assert.match(wo188Text, /15\s?800/);
    assert.match(wo188Text, /23\s?800/);
    assert.match(wo188Text, /8\s?000/);

    // Footer shows grand totals across all 3 orders
    const woFooterText = await page.locator("#personnel-dialog-footer").innerText();
    assert.match(woFooterText, /Заказов:\s*3/);
    assert.match(woFooterText, /30\s?100/);
    assert.match(woFooterText, /10\s?260/);

    if (process.env.PERSONNEL_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.PERSONNEL_SCREENSHOT_DIR, "personnel-desktop-work-orders.png"), fullPage: false });
    }

    // Search by product name inside "Заказ-наряды" filters orders with 0 extra network requests
    await page.locator("#personnel-detail-search").fill("BREMBO");
    assert.equal(await woRows.count(), 1);
    assert.match(await woRows.first().innerText(), /000188/);
    await page.locator("#personnel-detail-search").fill("");
    assert.equal(await woRows.count(), 3);
    assert.equal(personnelRequests.length, reqCountBeforeWorkOrdersTab);

    // Check mobile layout of the "Заказ-наряды" modal tab (0 horizontal overflow)
    await page.setViewportSize({ width: 390, height: 844 });
    if (process.env.PERSONNEL_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.PERSONNEL_SCREENSHOT_DIR, "personnel-mobile-work-orders.png"), fullPage: false });
    }
    const mobileWoOverflow = await page.evaluate(() => {
      const dlg = document.querySelector("#personnel-employee-dialog");
      const body = dlg?.querySelector(".personnel-dialog__body");
      return {
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        bodyOverflow: body ? body.scrollWidth > body.clientWidth + 1 : false,
      };
    });
    assert.equal(mobileWoOverflow.docOverflow, false, "No document overflow on mobile work-orders modal");
    assert.equal(mobileWoOverflow.bodyOverflow, false, "No dialog body horizontal overflow on mobile work-orders modal");
    await page.setViewportSize({ width: 1440, height: 900 });

    // Switch to "Уникальные клиенты" tab with 0 extra network requests
    const reqCountBeforeClientsTab = personnelRequests.length;
    await page.locator('[data-personnel-detail-tab="clients"]').click();
    const clientRows = page.locator("#personnel-detail-clients-rows tr");
    await clientRows.first().waitFor({ state: "visible" });
    assert.equal(await clientRows.count(), 3);
    assert.equal(personnelRequests.length, reqCountBeforeClientsTab, "Switching to clients view must not trigger 1C requests");
    const firstClientText = await clientRows.first().innerText();
    assert.match(firstClientText, /Toyota/);
    assert.match(firstClientText, /Camry/);
    assert.match(firstClientText, /А123ВС163/);
    assert.match(firstClientText, /\+7 \(927\) 111-22-33/);
    const phoneHref = await clientRows.first().locator("a.personnel-client-phone").getAttribute("href");
    assert.equal(phoneHref, "tel:+79271112233");

    // Search unique clients by license plate and by phone digits
    await page.locator("#personnel-detail-search").fill("Е777КХ163");
    assert.equal(await clientRows.count(), 1);
    assert.match(await clientRows.first().innerText(), /Kia/);
    await page.locator("#personnel-detail-search").fill("927111");
    assert.equal(await clientRows.count(), 1);
    assert.match(await clientRows.first().innerText(), /Camry/);
    await page.locator("#personnel-detail-search").fill("");
    assert.equal(await clientRows.count(), 3);
    assert.equal(personnelRequests.length, reqCountBeforeClientsTab);

    // Filter inside modal while staying on "Уникальные клиенты" tab (Юрлица)
    await page.locator('[data-personnel-detail-client-type="legal"]').click();
    await page.waitForFunction(() => document.querySelectorAll("#personnel-detail-clients-rows tr").length === 1);
    assert.equal(processedJobs.at(-1).view, "grossProfitDetails");
    assert.equal(processedJobs.at(-1).clientType, "legal");
    assert.match(await clientRows.first().innerText(), /Логистика Плюс/);

    // Switch back to "Товары" tab (0 extra requests) and test period preset
    const reqCountBeforeItemsTab = personnelRequests.length;
    await page.locator('[data-personnel-detail-tab="items"]').click();
    await detailRows.first().waitFor({ state: "visible" });
    assert.equal(await detailRows.count(), 2);
    assert.equal(personnelRequests.length, reqCountBeforeItemsTab);
    assert.match(await page.locator("#personnel-dialog-meta").innerText(), /Юр\. лица/);

    const reqCountBeforePreset = personnelRequests.length;
    await page.locator('[data-personnel-detail-preset="prev-month"]').click();
    await page.waitForFunction((expected) => {
      const from = document.querySelector("#personnel-detail-date-from")?.value;
      return Boolean(from && from !== expected);
    }, fromVal);
    await page.waitForFunction(() => document.querySelectorAll("#personnel-detail-rows tr").length === 2);
    assert.equal(personnelRequests.length, reqCountBeforePreset + 1);

    // Close modal makes 0 extra ranking requests
    const reqCountBeforeClose = personnelRequests.length;
    await page.locator("#personnel-dialog-close").click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(personnelRequests.length, reqCountBeforeClose);

    // Check desktop overflow
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(desktopOverflow, false, "No horizontal overflow at 1440px");

    // Check mobile viewport 390px
    await page.setViewportSize({ width: 390, height: 844 });
    if (process.env.PERSONNEL_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.PERSONNEL_SCREENSHOT_DIR, "personnel-mobile-ranking.png"), fullPage: true });
    }
    const mobileOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      offenders: [...document.querySelectorAll("*")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > window.innerWidth + 1;
      }).slice(0, 5).map((el) => `${el.tagName}.${el.className}#${el.id}:${Math.round(el.getBoundingClientRect().right)}`),
    }));
    assert.equal(
      mobileOverflow.scrollWidth <= mobileOverflow.innerWidth,
      true,
      `Horizontal overflow at 390px: scrollWidth=${mobileOverflow.scrollWidth}, offenders=${mobileOverflow.offenders.join(", ")}`,
    );

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

    workerRunning = false;
    await workerLoop;
  } finally {
    workerRunning = false;
    if (browser) await browser.close();
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
