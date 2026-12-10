import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const secret = "customers-archive-browser-secret-0123456789";
const workerHeader = { Authorization: `Bearer ${secret}` };

test("Покупатели (список, карточка, договоры, товары и работы), переход из заказ-наряда и Архив завершённых заказов на ПК и телефоне", async () => {
  const dir = await mkdtemp(join(tmpdir(), "customers-archive-browser-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const customerLegalId = randomUUID();
  const customerIndivId = randomUUID();
  const contract1Id = randomUUID();
  const contract2Id = randomUUID();
  const activeRepairId = randomUUID();
  const archivedWorkOrderId = randomUUID();
  const archivedSaleOrderId = randomUUID();
  const product1Id = randomUUID();

  let stopWorker = false;
  let browser;
  const workerCalls = [];

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (path, data, headers = {}) => fetch(`${origin}${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data),
    });

    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password: "admin-pass" })).headers.get("set-cookie").split(";", 1)[0];

    // Create a restricted mechanic (only repairs, hideArticle + hideBrand)
    const posRes = await post("/api/users/positions", {
      name: "Механик", hideArticle: true, hideBrand: true, allOpenRepairs: true,
    }, { Cookie: adminCookie });
    assert.equal(posRes.status, 201);
    const positionId = (await posRes.json()).position.id;

    const mechRes = await post("/api/users", {
      fio: "Иван Механик", password: "mech-password", permissions: ["repairs"], positionId,
    }, { Cookie: adminCookie });
    assert.equal(mechRes.status, 201);

    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const stockHeaders = { Authorization: `Bearer ${token}` };

    // Push an active legal-entity repair card
    const activeCard = {
      documentId: activeRepairId, number: "НФНФ-003001", date: "2026-12-09T10:15:00",
      vehicleName: "ГАЗель NEXT | В456ОР163", status: "В работе",
      responsibleFio: "Иван Механик", counterpartyId: customerLegalId,
      counterpartyName: "ООО «Автопарк»", contractId: contract1Id,
      contactName: "Петр Петров", contactPhone: "+7 927 123-45-67",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
      paymentStatus: "payment_required", amountDue: 5200,
    };
    assert.equal((await post("/api/integration/1c/repairs", activeCard, workerHeader)).status, 200);

    // Background 1C stock=31 worker simulator
    const buildCustomersReply = (req) => {
      workerCalls.push(req);
      if (req.view === "list") {
        const allItems = [
          {
            id: customerLegalId, name: "ООО «Автопарк»", isLegalEntity: true, inactive: false,
            contactName: "Петр Петров", phone: "+7 927 123-45-67", plate: "", vin: "", vehicleYear: null,
            inn: "6312000555", contractsCount: 2,
            matchedContracts: req.query && /456|газел/i.test(req.query)
              ? [{ id: contract1Id, name: "ГАЗель NEXT | В456ОР163", plate: "В456ОР163", vin: "X96A21R22K0004567" }]
              : [],
          },
          {
            id: customerIndivId, name: "Toyota Camry | А123ВС163", isLegalEntity: false, inactive: false,
            contactName: "Алексей Иванов", phone: "+7 927 777-88-99", plate: "А123ВС163", vin: "JTNBF4HK003001234",
            vehicleYear: 2019, inn: "", contractsCount: 0, matchedContracts: [],
          },
        ];
        const filtered = allItems.filter((item) => {
          if (req.clientType === "legal" && !item.isLegalEntity) return false;
          if (req.clientType === "individual" && item.isLegalEntity) return false;
          if (req.query) {
            const q = req.query.toLowerCase();
            return item.name.toLowerCase().includes(q)
              || item.plate.toLowerCase().includes(q)
              || item.matchedContracts.length > 0;
          }
          return true;
        });
        return { view: "list", items: filtered, hasMore: false, offset: 0, limit: 50, totalCount: filtered.length };
      }
      if (req.view === "card") {
        if (req.customerId === customerLegalId) {
          return {
            view: "card", found: true,
            customer: {
              id: customerLegalId, name: "ООО «Автопарк»", fullName: "Общество с ограниченной ответственностью «Автопарк»",
              isLegalEntity: true, inactive: false, contactName: "Петр Петров", phone: "+7 927 123-45-67",
              inn: "6312000555", kpp: "631201001", plate: "", vin: "", vehicleBrand: "", vehicleModel: "", vehicleYear: null,
              comment: "Корпоративный клиент, безнал",
            },
            contracts: [
              {
                id: contract1Id, name: "ГАЗель NEXT | В456ОР163", isMain: false, inactive: false,
                plate: "В456ОР163", vin: "X96A21R22K0004567", vehicleBrand: "ГАЗ", vehicleModel: "ГАЗель NEXT",
                vehicleYear: 2022, comment: "", documentsCount: 4, lastDocumentDate: "2026-11-20T14:00:00",
              },
              {
                id: contract2Id, name: "Lada Largus | К789МН163", isMain: false, inactive: false,
                plate: "К789МН163", vin: "XTAKS045LK0007890", vehicleBrand: "LADA", vehicleModel: "Largus",
                vehicleYear: 2021, comment: "", documentsCount: 2, lastDocumentDate: "2026-10-12T09:30:00",
              },
            ],
          };
        }
        return {
          view: "card", found: true,
          customer: {
            id: customerIndivId, name: "Toyota Camry | А123ВС163", fullName: "", isLegalEntity: false, inactive: false,
            contactName: "Алексей Иванов", phone: "+7 927 777-88-99", inn: "", kpp: "", plate: "А123ВС163",
            vin: "JTNBF4HK003001234", vehicleBrand: "Toyota", vehicleModel: "Camry", vehicleYear: 2019, comment: "",
          },
          contracts: [],
        };
      }
      if (req.view === "history") {
        const isContract = req.scope === "contract";
        const allGoods = [
          {
            date: "2026-11-20T14:00:00", name: "Фильтр масляный | MANN", article: "W712/95", productId: product1Id,
            isTemporary: false, quantity: 1, unitPrice: 850, total: 850,
            documentId: archivedWorkOrderId, documentType: "workOrder", documentNumber: "НФНФ-002100",
            documentStatus: "Завершен", mileage: 112400, contractId: contract1Id, contractName: "ГАЗель NEXT | В456ОР163", lineNumber: 1,
          },
          {
            date: "2026-11-20T14:00:00", name: "Прокладка коллектора (временный)", article: "", productId: "",
            isTemporary: true, quantity: 1, unitPrice: 420, total: 420,
            documentId: archivedWorkOrderId, documentType: "workOrder", documentNumber: "НФНФ-002100",
            documentStatus: "Завершен", mileage: 112400, contractId: contract1Id, contractName: "ГАЗель NEXT | В456ОР163", lineNumber: 2,
          },
          {
            date: "2026-10-12T09:30:00", name: "Свеча зажигания | NGK", article: "BKR6E", productId: randomUUID(),
            isTemporary: false, quantity: 4, unitPrice: 450, total: 1800,
            documentId: archivedSaleOrderId, documentType: "order", documentNumber: "НФНФ-001905",
            documentStatus: "Завершен", mileage: 64000, contractId: contract2Id, contractName: "Lada Largus | К789МН163", lineNumber: 1,
          },
        ];
        const allWorks = [
          {
            date: "2026-11-20T14:00:00", name: "Замена масла ДВС и фильтра", performer: "Иван Механик",
            quantity: 1, unitPrice: 1500, total: 1500,
            documentId: archivedWorkOrderId, documentType: "workOrder", documentNumber: "НФНФ-002100",
            documentStatus: "Завершен", mileage: 112400, contractId: contract1Id, contractName: "ГАЗель NEXT | В456ОР163", lineNumber: 1,
          },
        ];
        const targetContractId = req.contractId || contract1Id;
        let goods = isContract ? allGoods.filter((g) => g.contractId === targetContractId) : allGoods;
        let works = isContract ? allWorks.filter((w) => w.contractId === targetContractId) : allWorks;
        let usedSynonyms = false;
        if (req.query) {
          usedSynonyms = true;
          const q = req.query.toLowerCase();
          goods = goods.filter((g) => g.name.toLowerCase().includes(q) || g.article.toLowerCase().includes(q) || q === "масло");
          works = works.filter((w) => w.name.toLowerCase().includes(q) || q === "масло");
        }
        return {
          view: "history", found: true, scope: isContract ? "contract" : "customer",
          customer: { id: customerLegalId, name: "ООО «Автопарк»", isLegalEntity: true, inactive: false, contactName: "Петр Петров", phone: "+7 927 123-45-67", plate: "", vin: "" },
          contract: isContract ? { id: targetContractId, name: targetContractId === contract2Id ? "Lada Largus | К789МН163" : "ГАЗель NEXT | В456ОР163", plate: "В456ОР163", vin: "X96A21R22K0004567", vehicleYear: 2022 } : null,
          query: req.query || "", usedSynonyms,
          goods, works,
          goodsTotalCount: goods.length, worksTotalCount: works.length,
          goodsTotalSum: goods.reduce((s, r) => s + r.total, 0),
          worksTotalSum: works.reduce((s, r) => s + r.total, 0),
          goodsHasMore: false, worksHasMore: false,
        };
      }
      if (req.view === "archiveOrders") {
        archiveRequestLog.push({ query: req.query || "", offset: Number(req.offset || 0), docType: req.docType || "all" });
        const allOrders = [
          {
            documentId: archivedWorkOrderId, documentType: "workOrder", number: "НФНФ-002100", date: "2026-11-20T14:00:00",
            status: "Завершен", cancelled: false, unposted: false, isLegalEntity: true,
            customerId: customerLegalId, customerName: "ООО «Автопарк»", contractId: contract1Id, contractName: "ГАЗель NEXT | В456ОР163",
            vehicleName: "ГАЗель NEXT | В456ОР163", responsibleFio: "Иван Механик", contactName: "Петр Петров",
            contactPhone: "+7 927 123-45-67", mileage: 112400, total: 2770, paidAmount: 2770, amountDue: 0,
            paymentStatus: "paid", goodsCount: 2, worksCount: 1,
          },
          {
            documentId: archivedSaleOrderId, documentType: "order", number: "НФНФ-001905", date: "2026-10-12T09:30:00",
            status: "Завершен", cancelled: false, unposted: false, isLegalEntity: true,
            customerId: customerLegalId, customerName: "ООО «Автопарк»", contractId: contract2Id, contractName: "Lada Largus | К789МН163",
            vehicleName: "Lada Largus | К789МН163", responsibleFio: "Менеджер Зала", contactName: "Петр Петров",
            contactPhone: "+7 927 123-45-67", mileage: 64000, total: 1800, paidAmount: 1800, amountDue: 0,
            paymentStatus: "paid", goodsCount: 1, worksCount: 0,
          },
          {
            documentId: randomUUID(), documentType: "workOrder", number: "НФНФ-001901", date: "2026-10-05T11:15:00",
            status: "Завершен", cancelled: false, unposted: false, isLegalEntity: false,
            customerId: customerIndivId, customerName: "Kia Rio | Х412ТМ163", contractId: "", contractName: "",
            vehicleName: "Kia Rio | Х412ТМ163", responsibleFio: "Иван Механик", contactName: "Сергей",
            contactPhone: "+7 927 412-00-01", mileage: 82000, total: 3500, paidAmount: 3500, amountDue: 0,
            paymentStatus: "paid", goodsCount: 2, worksCount: 1,
          },
          ...Array.from({ length: 18 }, (_, i) => ({
            documentId: randomUUID(), documentType: i % 2 === 0 ? "workOrder" : "order",
            number: `НФНФ-0018${String(i).padStart(2, "0")}`, date: `2026-09-${String(28 - i).padStart(2, "0")}T10:00:00`,
            status: "Завершен", cancelled: false, unposted: false, isLegalEntity: false,
            customerId: customerIndivId, customerName: `Toyota Camry #${i + 1} | А123ВС163`,
            contractId: "", contractName: "", vehicleName: `Toyota Camry #${i + 1} | А123ВС163`,
            responsibleFio: "Иван Механик", contactName: "Иван", contactPhone: "+7 927 000-00-01",
            mileage: 95000 + i * 100, total: 1200 + i * 50, paidAmount: 1200 + i * 50, amountDue: 0,
            paymentStatus: "paid", goodsCount: 1, worksCount: 1,
          })),
        ];
        const q = (req.query || "").trim().toLowerCase();
        const filtered = allOrders.filter((o) => (req.docType === "all" || o.documentType === req.docType)
          && (!q || o.vehicleName.toLowerCase().includes(q) || o.customerName.toLowerCase().includes(q)));
        const offset = Number(req.offset || 0);
        const pageSize = req.docType === "all" ? 12 : 50;
        const slice = filtered.slice(offset, offset + pageSize);
        return {
          view: "archiveOrders",
          items: slice,
          hasMore: offset + slice.length < filtered.length,
          offset,
          limit: pageSize,
          totalCount: filtered.length,
        };
      }
      if (req.view === "document") {
        const isSale = req.documentId === archivedSaleOrderId;
        return {
          view: "document", found: true,
          document: {
            documentId: req.documentId,
            documentType: isSale ? "order" : "workOrder",
            number: isSale ? "НФНФ-001905" : "НФНФ-002100",
            date: isSale ? "2026-10-12T09:30:00" : "2026-11-20T14:00:00",
            status: "Завершен", cancelled: false, unposted: false, isLegalEntity: true,
            customerId: customerLegalId, customerName: "ООО «Автопарк»",
            contractId: isSale ? contract2Id : contract1Id,
            contractName: isSale ? "Lada Largus | К789МН163" : "ГАЗель NEXT | В456ОР163",
            mileage: isSale ? 64000 : 112400, vin: "X96A21R22K0004567", keySlot: 0, cashPayment: false,
            responsibleFio: isSale ? "Менеджер Зала" : "Иван Механик",
            contactName: "Петр Петров", contactPhone: "+7 927 123-45-67",
            comment: isSale ? "Самовывоз свечей" : "Плановое ТО 110 000",
            goods: [{
              lineNumber: 1, name: isSale ? "Свеча зажигания | NGK" : "Фильтр масляный | MANN",
              article: isSale ? "BKR6E" : "W712/95", productId: product1Id, isTemporary: false,
              quantity: isSale ? 4 : 1, price: isSale ? 450 : 850, unitPrice: isSale ? 450 : 850,
              discountPercent: 0, discountAmount: 0, total: isSale ? 1800 : 850, seller: "Менеджер",
              addedAt: isSale ? "2026-10-12T09:35:00" : "2026-11-20T14:15:00",
            }],
            works: isSale ? [] : [{
              lineNumber: 1, name: "Замена масла ДВС и фильтра", performer: "Иван Механик",
              quantity: 1, multiplier: 1, price: 1500, total: 1500, seller: "Менеджер",
            }],
            goodsTotal: isSale ? 1800 : 850, worksTotal: isSale ? 0 : 1500,
            total: isSale ? 1800 : 2350, paidAmount: isSale ? 1800 : 2350, amountDue: 0, paymentStatus: "paid",
          },
        };
      }
      throw new Error(`Unexpected view: ${req.view}`);
    };

    const archiveRequestLog = [];
    let archiveWorkerDelayMs = 0;

    // Initial v31 handshake
    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=31`, { headers: stockHeaders });

    const stockWorkerLoop = (async () => {
      while (!stopWorker) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=31`, { headers: stockHeaders });
          if (!res.ok) continue;
          const job = (await res.json()).request;
          if (!job?.options?.customers) continue;
          if (job.options.customers.view === "archiveOrders" && archiveWorkerDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, archiveWorkerDelayMs));
          }
          const customers = buildCustomersReply(job.options.customers);
          await post("/api/integration/1c/nomenclature/stock-results", {
            requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, customers,
          }, stockHeaders);
        } catch { /* ignore shutdown */ }
      }
    })();

    const repairWorkerLoop = (async () => {
      while (!stopWorker) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: workerHeader });
          if (!res.ok) continue;
          const job = (await res.json()).request;
          if (!job) continue;
          await post("/api/integration/1c/repairs/refresh/results", {
            requestId: job.id, leaseId: job.leaseId, status: "success",
            repairs: [activeCard], removedDocumentIds: [],
            details: {
              customer: "ООО «Автопарк»", customerId: customerLegalId,
              contract: "ГАЗель NEXT | В456ОР163", contractId: contract1Id, isLegalEntity: true,
              mileage: 120000, vin: "X96A21R22K0004567", keySlot: 2, cashPayment: false,
              total: 5200, cashTotal: null, cardTotal: 5200, paidAmount: 0, discountAmount: 0, discountPercent: 0,
              goods: [{
                name: "Колодки тормозные | TRW", article: "GDB1550", productId: product1Id, stock: 4, quantity: 1,
                price: 3400, original: 0, replacement: 0, returnDays: null, discountPercent: 0, discountAmount: 0, total: 3400, seller: "Менеджер",
              }],
              work: [{ name: "Замена передних колодок", performer: "Иван Механик", price: 1800, hours: 1, multiplier: 1, total: 1800, seller: "Менеджер" }],
            },
          }, workerHeader);
        } catch { /* ignore shutdown */ }
      }
    })();

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });

    // 1. Login as Admin -> browse Покупатели -> open Legal Entity -> view Goods/Works & temporary highlight -> switch Contract -> check caching
    await page.request.post(`${origin}/api/auth/login`, { data: { fio: "Администратор", password: "admin-pass" } });
    await page.goto(origin);
    await page.waitForSelector("#customers-function-tab:not([hidden])");
    await page.click("#customers-function-tab");
    await page.locator("#customers-rows").getByText("ООО «Автопарк»").waitFor();
    await page.locator("#customers-rows").getByText("Toyota Camry").waitFor();

    // Open ООО «Автопарк»
    await page.getByRole("button", { name: "ООО «Автопарк»" }).click();
    await page.getByText("Договоры (2)").waitFor();
    await page.getByText("Фильтр масляный | MANN").waitFor();
    await page.getByText("Прокладка коллектора (временный)").waitFor();

    // Verify 1C temporary good purple highlight rgb(237, 230, 255)
    const tempBg = await page.locator(".customer-history-table tbody tr.is-temporary").evaluate((tr) => getComputedStyle(tr).backgroundColor);
    assert.equal(tempBg, "rgb(237, 230, 255)");

    // Verify image-search button stays compact and on the SAME line as product name (does not drop onto a second row)
    const historyActionLayout = await page.locator(".customer-history-table tbody tr").first().evaluate((tr) => {
      const nameEl = tr.querySelector(".customer-history-name-main");
      const photoEl = tr.querySelector(".photo-search-button");
      const nameRect = nameEl?.getBoundingClientRect();
      const photoRect = photoEl?.getBoundingClientRect();
      return {
        width: photoRect?.width ?? 0,
        height: photoRect?.height ?? 0,
        sameRow: Boolean(nameRect && photoRect && photoRect.top < nameRect.bottom && photoRect.left >= nameRect.right - 2),
      };
    });
    assert.ok(historyActionLayout.width > 0 && historyActionLayout.width <= 30, "photo search icon stays compact");
    assert.ok(historyActionLayout.height > 0 && historyActionLayout.height <= 30, "photo search icon height stays compact");
    assert.equal(historyActionLayout.sameRow, true, "photo search icon stays inline on the same line as product name");

    // Instant client-side search (0 network calls!)
    const callsBeforeSearch = workerCalls.length;
    await page.locator("#customers-history-host input[type=search]").fill("Свеча");
    await page.getByText("Свеча зажигания | NGK").waitFor();
    assert.equal(await page.getByText("Фильтр масляный | MANN").count(), 0);
    assert.equal(workerCalls.length, callsBeforeSearch, "local filter inside loaded history makes 0 server calls");
    await page.locator("#customers-history-host .customers-search__clear").click();

    // Select specific contract ГАЗель NEXT | В456ОР163 -> only its 2 goods shown, NGK (Largus) hidden
    await page.locator('[data-contract-select="' + contract1Id + '"]').click();
    await page.locator(".customer-history-scope__pill", { hasText: "Договор: ГАЗель NEXT | В456ОР163" }).waitFor();
    assert.equal(await page.getByText("Свеча зажигания | NGK").count(), 0);
    assert.equal(await page.getByText("Фильтр масляный | MANN").isVisible(), true);

    // Switch back to Весь покупатель -> served from session cache (0 new worker calls!)
    const callsBeforeBack = workerCalls.length;
    await page.locator('[data-contract-select=""]').click();
    await page.getByText("Свеча зажигания | NGK").waitFor();
    assert.equal(workerCalls.length, callsBeforeBack, "returning to cached scope makes 0 1C calls");

    // Click Works tab and open document preview modal
    await page.locator('#customers-history-host [data-history-tab="works"]').click();
    await page.getByText("Замена масла ДВС и фильтра").waitFor();
    await page.locator("#customers-history-host .customer-history-doc-link").first().click();
    const docDialog = page.locator(".customer-doc-dialog[open]");
    await docDialog.waitFor();
    await docDialog.getByText("Плановое ТО 110 000").waitFor();
    await docDialog.locator(".repair-order-close").click();

    // 2. Navigate to Заказ-наряды -> open active Work Order -> click clickable Contract link -> return back!
    await page.click("#repairs-function-tab");
    await page.getByRole("button", { name: /Открыть заказ-наряд НФНФ-003001/ }).click();
    const orderDialog = page.locator("dialog.repair-order[open]");
    const contractLink = orderDialog.locator('.repair-order-fact-link[data-repair-history-scope="contract"]');
    const customerLink = orderDialog.locator('.repair-order-fact-link[data-repair-history-scope="customer"]');
    await contractLink.waitFor();
    await customerLink.waitFor();
    assert.equal(await orderDialog.locator(".repair-order-history-bar").count(), 0, "no extra history button bar");
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "repair-order-links-desktop.png"), fullPage: false });
    }
    await contractLink.click();

    // Should now be in Покупатели on contract1Id with "← Вернуться к заказ-наряду № 3001"
    await page.locator("#customers-return-repair-btn", { hasText: "Вернуться к заказ-наряду № 3001" }).waitFor();
    await page.locator(".customer-history-scope__pill", { hasText: "Договор: ГАЗель NEXT | В456ОР163" }).waitFor();

    // Click return -> switches back to Заказ-наряды and reopens Заказ-наряд 3001!
    await page.click("#customers-return-repair-btn");
    await page.locator("dialog.repair-order[open]").getByText("№ НФНФ-003001").waitFor();
    await page.locator("dialog.repair-order[open] .repair-order-close").click();

    // 3. Switch to Архив in Заказ-наряды -> see completed Work Order & Customer Order together!
    await page.click('#repairs-mode-switch [data-repairs-mode="archive"]');
    await page.locator("#repairs-archive-rows").getByText("№ 2100").waitFor();
    await page.locator("#repairs-archive-rows").getByText("№ 1905").waitFor();

    // Verify zero horizontal overflow on desktop 1440px (including inside .repairs-archive-table)
    const archiveDesktopCheck = await page.evaluate(() => {
      const tableWrap = document.querySelector(".repairs-archive-table");
      const tabs = document.querySelector(".function-tabs");
      return {
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
        tableOverflow: tableWrap ? tableWrap.scrollWidth > tableWrap.clientWidth + 1 : true,
        tabsDirection: tabs ? getComputedStyle(tabs).flexDirection : "",
      };
    });
    assert.equal(archiveDesktopCheck.pageOverflow, false, "no page horizontal overflow at 1440px");
    assert.equal(archiveDesktopCheck.tableOverflow, false, "archive table fits 1440px without horizontal scroll");
    assert.equal(archiveDesktopCheck.tabsDirection, "column", "desktop keeps vertical left navigation");
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "repairs-archive-desktop.png"), fullPage: false });
    }

    // Verify OnePlus Pad Lite tablet landscape (1024x640) & portrait (800x1280): top horizontal nav + archive fits without scrolling!
    for (const [label, size] of [["tablet-landscape", { width: 1024, height: 640 }], ["tablet-portrait", { width: 800, height: 1280 }]]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(100);
      const tabletCheck = await page.evaluate(() => {
        const tableWrap = document.querySelector(".repairs-archive-table");
        const tabs = document.querySelector(".function-tabs");
        const content = document.querySelector(".function-content");
        const tabsRect = tabs?.getBoundingClientRect();
        const contentRect = content?.getBoundingClientRect();
        return {
          pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
          tableOverflow: tableWrap ? tableWrap.scrollWidth > tableWrap.clientWidth + 1 : true,
          tabsDirection: tabs ? getComputedStyle(tabs).flexDirection : "",
          tabsAboveContent: Boolean(tabsRect && contentRect && tabsRect.bottom <= contentRect.top + 2),
        };
      });
      assert.equal(tabletCheck.pageOverflow, false, `no page horizontal overflow on ${label}`);
      assert.equal(tabletCheck.tableOverflow, false, `archive fits without horizontal scroll on ${label}`);
      assert.equal(tabletCheck.tabsDirection, "row", `horizontal top tabs on ${label}`);
      assert.equal(tabletCheck.tabsAboveContent, true, `navigation sits above content on ${label}`);
      if (label === "tablet-landscape") {
        // Verify vertical scrolling works inside #repairs-archive-table-wrap and auto-loads page 2 without clicking a button
        const scrollInfo = await page.evaluate(() => {
          const wrap = document.querySelector("#repairs-archive-table-wrap");
          if (!wrap) return { canScroll: false, scrolledTo: 0 };
          const canScroll = wrap.scrollHeight > wrap.clientHeight;
          wrap.scrollTop = wrap.scrollHeight;
          wrap.dispatchEvent(new Event("scroll"));
          return { canScroll, scrolledTo: wrap.scrollTop };
        });
        assert.equal(scrollInfo.canScroll, true, "archive table is vertically scrollable on tablet landscape");
        assert.ok(scrollInfo.scrolledTo > 0, "archive scrollTop actually moves down on tablet");
        await page.waitForFunction(() => document.querySelectorAll("#repairs-archive-rows tr").length >= 20);
        await page.evaluate(() => {
          const wrap = document.querySelector("#repairs-archive-table-wrap");
          if (wrap) wrap.scrollTop = 0;
        });
      }
      if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
        await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, `repairs-archive-${label}.png`), fullPage: false });
      }
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(50);

    // Reload page 1 of archive so archiveHasMore is true (12 of 21 rows), then reproduce the live race bug:
    // typing "4" starts an in-flight request, then typing "412" + Enter aborts it -> aborted request must NOT trigger rogue offset>0 append or reveal «Показать ещё»!
    await page.click("#repairs-refresh");
    await page.waitForFunction(() => document.querySelectorAll("#repairs-archive-rows tr").length === 12);
    archiveWorkerDelayMs = 150;
    archiveRequestLog.length = 0;
    await page.locator("#repairs-search").focus();
    await page.locator("#repairs-search").fill("4");
    await page.waitForTimeout(290); // let "4" request start in-flight
    await page.locator("#repairs-search").fill("412");
    assert.equal(await page.locator("#repairs-archive-rows tr").count(), 0, "old archive rows cleared immediately while searching");
    assert.equal(await page.locator("#repairs-archive-loading").isVisible(), true, "nomenclature-style spinner shown during archive search");
    assert.equal(await page.locator("#repairs-archive-more-wrap").isVisible(), false, "show-more button hidden while searching");
    await page.locator("#repairs-search").press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement?.id !== "repairs-search"), true, "Enter blurs search input to hide tablet keyboard");
    await page.locator("#repairs-archive-rows").getByText("№ 1901").waitFor();
    await page.waitForTimeout(100);
    assert.equal(await page.locator("#repairs-archive-rows tr").count(), 1, "archive search for 412 renders only the 1 matching row (no stale unfiltered rows)");
    assert.equal(await page.locator("#repairs-archive-loading").isVisible(), false, "spinner hides once archive results arrive");
    assert.equal(await page.locator("#repairs-archive-more-wrap").isVisible(), false, "show-more button stays hidden when all matching results fit on page 1");
    assert.equal(archiveRequestLog.some((entry) => entry.query === "412" && entry.offset > 0), false, "no rogue offset>0 append request for 412");
    archiveWorkerDelayMs = 0;

    // Verify switching from Active (with a new query in #repairs-search) to Archive automatically searches Archive for that query
    await page.click('#repairs-mode-switch [data-repairs-mode="active"]');
    await page.locator("#repairs-search").fill("ГАЗель");
    await page.click('#repairs-mode-switch [data-repairs-mode="archive"]');
    await page.locator("#repairs-archive-rows").getByText("№ 2100").waitFor();
    assert.equal(await page.locator("#repairs-archive-rows tr").count(), 1, "switching to archive reloads for current search query");

    await page.locator("#repairs-search").fill("");
    await page.locator("#repairs-search").press("Enter");
    await page.locator("#repairs-archive-rows").getByText("№ 1905").waitFor();

    // Filter to Заказы покупателя only
    await page.click('#repairs-archive-doctype [data-archive-doctype="order"]');
    await page.locator("#repairs-archive-rows").getByText("№ 1905").waitFor();
    assert.equal(await page.locator("#repairs-archive-rows").getByText("№ 2100").count(), 0);

    // Open archived Customer Order № 1905 -> verify contents, seller / addedAt, & click clickable Contract link to jump to history
    await page.locator("#repairs-archive-rows").getByRole("button", { name: "№ 1905" }).click();
    const archModal = page.locator(".customer-doc-dialog[open]");
    await archModal.getByText("Самовывоз свечей").waitFor();
    const archSellerCell = (await archModal.locator("#customer-doc-goods td.repair-order-seller").first().innerText()).trim();
    assert.equal(archSellerCell, "Менеджер / 12.10.2026 09:35", "archive order displays seller / addedAt");
    assert.equal(await archModal.locator(".repair-order-history-bar").count(), 0, "no extra history button bar in archive doc modal");
    await archModal.locator('.repair-order-fact-link[data-repair-history-scope="contract"]').click();
    await page.locator("#customers-return-repair-btn", { hasText: "Вернуться к заказу № 1905" }).waitFor();
    await page.locator(".customer-history-scope__pill", { hasText: "Договор: Lada Largus | К789МН163" }).waitFor();

    // Check Desktop 1440px no horizontal overflow
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(desktopOverflow, false, "no horizontal overflow at 1440px");
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "customers-detail-desktop.png"), fullPage: false });
    }

    // Check Tablet (OnePlus Pad Lite) customer detail view: zero overflow on BOTH page AND history table wrapper!
    await page.setViewportSize({ width: 1024, height: 640 });
    await page.waitForTimeout(80);
    const tabletDetailCheck = await page.evaluate(() => {
      const wrap = document.querySelector(".customer-history-table-wrap");
      return {
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
        tableOverflow: wrap ? wrap.scrollWidth > wrap.clientWidth + 1 : false,
      };
    });
    assert.equal(tabletDetailCheck.pageOverflow, false, "no horizontal overflow on tablet customer detail at 1024px");
    assert.equal(tabletDetailCheck.tableOverflow, false, "history table fits 1024px tablet without horizontal scroll");
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "customers-detail-tablet.png"), fullPage: false });
    }

    // Check Mobile 390px no horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const mobileDetailOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(mobileDetailOverflow, false, "no horizontal overflow on mobile detail view at 390px");
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "customers-detail-mobile.png"), fullPage: false });
    }

    await page.click("#customers-back-btn");
    await page.locator("#customers-rows").getByText("ООО «Автопарк»").waitFor();
    const mobileListOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(mobileListOverflow, false, "no horizontal overflow on mobile list view at 390px");
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "customers-list-mobile.png"), fullPage: false });
    }

    // 4. Restricted Mechanic (only repairs permission, NO customers tab, hideArticle + hideBrand)
    const mechContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const mechPage = await mechContext.newPage();
    mechPage.on("pageerror", (err) => pageErrors.push(err.message));
    await mechPage.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });
    await mechPage.request.post(`${origin}/api/auth/login`, { data: { fio: "Иван Механик", password: "mech-password" } });
    await mechPage.goto(origin);
    await mechPage.getByRole("button", { name: /Открыть заказ-наряд НФНФ-003001/ }).waitFor();
    assert.equal(await mechPage.locator("#customers-function-tab").isVisible(), false);

    // Open active repair order -> click clickable Contract link -> opens inline History Dialog with masked articles & brands!
    await mechPage.getByRole("button", { name: /Открыть заказ-наряд НФНФ-003001/ }).click();
    const mechOrder = mechPage.locator("dialog.repair-order[open]");
    await mechOrder.locator('.repair-order-fact-link[data-repair-history-scope="contract"]').click();
    const inlineHistory = mechPage.locator(".customer-history-dialog[open]");
    await inlineHistory.waitFor();
    await inlineHistory.getByText("Фильтр масляный").waitFor();
    assert.equal(await inlineHistory.getByText("W712/95").count(), 0, "articles hidden for restricted mechanic");
    assert.equal(await inlineHistory.getByText("MANN").count(), 0, "brands hidden for restricted mechanic");
    await inlineHistory.locator(".repair-order-close").click();
    await mechOrder.locator(".repair-order-close").click();

    assert.deepEqual(pageErrors, [], "no uncaught page errors");
    await mechContext.close();
  } finally {
    stopWorker = true;
    if (browser) await browser.close();
    await new Promise((done) => server.close(done));
    process.env.GARAGE_DB_PATH = previous[0];
    process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
});
