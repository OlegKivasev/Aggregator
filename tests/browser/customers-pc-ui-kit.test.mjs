import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const secret = "customers-pc-ui-kit-secret-0123456789";

test("ПК UI Kit форма списка покупателей: Наименование + VIN по умолчанию, сортировка, колонки, клавиатура и ПКМ", async () => {
  const dir = await mkdtemp(join(tmpdir(), "customers-pc-ui-kit-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-pass");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const c1Id = randomUUID();
  const c2Id = randomUUID();
  const c3Id = randomUUID();
  let stopWorker = false;
  let browser;

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (path, data, headers = {}) => fetch(`${origin}${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data),
    });

    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password: "admin-pass" }))
      .headers.get("set-cookie").split(";", 1)[0];
    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const stockHeaders = { Authorization: `Bearer ${token}` };

    const allCustomers = [
      {
        id: c1Id, name: "Toyota Camry | А123ВС163", isLegalEntity: false, inactive: false,
        contactName: "Алексей Иванов", phone: "+7 927 777-88-99",
        plate: "А123ВС163", vin: "JTNBF4HK003001234", vehicleYear: 2019,
        inn: "", contractsCount: 1, matchedContracts: [],
      },
      {
        id: c2Id, name: "ООО «Автопарк»", isLegalEntity: true, inactive: false,
        contactName: "Петр Петров", phone: "+7 927 123-45-67",
        plate: "", vin: "X96A21R22K0004567", vehicleYear: null,
        inn: "6312000555", contractsCount: 2, matchedContracts: [],
      },
      {
        id: c3Id, name: "ИП Сидоров (архив)", isLegalEntity: true, inactive: true,
        contactName: "Иван Сидоров", phone: "+7 927 555-00-11",
        plate: "К777КК163", vin: "Z8NFEAC11U0009988", vehicleYear: 2021,
        inn: "631299988877", contractsCount: 0, matchedContracts: [],
      },
    ];

    await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=0&stock=31`, { headers: stockHeaders });

    const mainContractId = randomUUID();
    const orgId = randomUUID();
    const contractsByCustomer = new Map();
    const getCustomerContracts = (customer) => {
      if (!contractsByCustomer.has(customer.id)) {
        contractsByCustomer.set(customer.id, [
          {
            id: mainContractId,
            name: "Chevrolet Niva | Р191АО797",
            isMain: true,
            inactive: false,
            signed: false,
            createdDate: "2026-08-22T10:00:00",
            organizationId: orgId,
            organizationName: "ИП КИВАСЕВ",
            debtAmount: 0,
            contractKind: "С покупателем",
            status: "Бессрочный",
            plate: "Р191АО797",
            vin: customer.vin || "",
            vehicleBrandId: "",
            vehicleBrand: "Chevrolet",
            vehicleModelId: "",
            vehicleModel: "Niva",
            vehicleYear: 2020,
            comment: "",
            documentsCount: 1,
            lastDocumentDate: "2026-08-22T10:59:39",
          },
        ]);
      }
      return contractsByCustomer.get(customer.id);
    };

    const workerLoop = (async () => {
      while (!stopWorker) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?waitSeconds=1&stock=31`, { headers: stockHeaders });
          if (!res.ok) continue;
          const job = (await res.json()).request;
          if (!job?.options) continue;
          if (job.options.repairsDocument) {
            const docReq = job.options.repairsDocument;
            let docReply = { ok: true, items: [] };
            if (docReq.operation === "lookup") {
              if (docReq.field === "organizationId") {
                docReply = { items: [{ id: orgId, name: "ИП КИВАСЕВ" }] };
              } else if (docReq.field === "warehouseId") {
                docReply = { items: [{ id: randomUUID(), name: "Основной склад" }] };
              } else if (docReq.field === "contractId") {
                docReply = { items: [{ id: randomUUID(), name: "Основной договор" }] };
              } else if (docReq.field === "partyId") {
                const q = String(docReq.query || "").toLowerCase();
                const matched = allCustomers
                  .filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q))
                  .map((c) => ({ id: c.id, name: c.name }));
                docReply = { items: matched };
              } else {
                docReply = { items: [] };
              }
            }
            await post("/api/integration/1c/nomenclature/stock-results", {
              requestId: job.id,
              leaseId: job.leaseId,
              status: "completed",
              products: [],
              hasMore: false,
              repairsDocument: docReply,
            }, stockHeaders);
            continue;
          }
          if (!job.options.customers) continue;
          const req = job.options.customers;
          let reply;
          if (req.view === "list") {
            let filtered = allCustomers.filter((it) => {
              if (!req.includeInactive && it.inactive) return false;
              if (req.clientType === "legal" && !it.isLegalEntity) return false;
              if (req.clientType === "individual" && it.isLegalEntity) return false;
              if (req.query) {
                const q = req.query.toLowerCase();
                return it.name.toLowerCase().includes(q) || it.vin.toLowerCase().includes(q);
              }
              return true;
            });
            const sortKey = req.sort || "name";
            const dir = req.direction === "desc" ? -1 : 1;
            filtered = [...filtered].sort((a, b) => {
              const va = sortKey === "vin" ? (a.vin || "") : (a.name || "");
              const vb = sortKey === "vin" ? (b.vin || "") : (b.name || "");
              return va.localeCompare(vb, "ru") * dir;
            });
            const limit = Number(req.limit || 50);
            const offset = req.tail ? Math.max(0, filtered.length - limit) : Number(req.offset || 0);
            const slice = filtered.slice(offset, offset + limit);
            reply = {
              view: "list",
              items: slice,
              hasMore: !req.tail && offset + slice.length < filtered.length,
              offset,
              limit,
              totalCount: filtered.length,
            };
          } else if (req.view === "card") {
            const found = allCustomers.find((it) => it.id === req.customerId) || allCustomers[0];
            reply = {
              view: "card",
              found: true,
              customer: {
                id: found.id,
                name: found.name,
                fullName: found.name,
                clientKind: found.isLegalEntity ? "legal" : "individual",
                isLegalEntity: found.isLegalEntity,
                isBuyer: true,
                isSupplier: false,
                isOther: false,
                inactive: found.inactive,
                contactName: found.contactName,
                phone: found.phone,
                phoneNote: "",
                inn: found.inn,
                kpp: "",
                opf: "",
                orgName: "",
                plate: found.plate,
                vin: found.vin,
                vehicleBrandId: "",
                vehicleBrand: "ГАЗ",
                vehicleModelId: "",
                vehicleModel: "Газель Бизнес",
                vehicleYear: found.vehicleYear,
                comment: "Заметка клиента",
                responsibleName: "Спепышева Елена Сергеевна",
                createdDate: "2026-08-22T10:00:00",
                debtAmount: 0,
                salesAmount: 1250,
                lastSaleDate: "2026-08-22T10:59:39",
                lastEventDate: null,
                contacts: [],
              },
              contracts: getCustomerContracts(found),
            };
          } else if (req.view === "saveContract") {
            const found = allCustomers.find((it) => it.id === req.customerId) || allCustomers[0];
            const list = getCustomerContracts(found);
            const targetId = req.contractId || randomUUID();
            const existing = list.find((c) => c.id === targetId);
            const updated = {
              id: targetId,
              name: req.name,
              isMain: existing ? existing.isMain : false,
              inactive: Boolean(req.inactive),
              signed: Boolean(req.signed),
              createdDate: existing?.createdDate || "2026-12-16T12:00:00",
              organizationId: req.organizationId || "",
              organizationName: req.organizationId === orgId ? "ИП КИВАСЕВ" : "",
              debtAmount: existing?.debtAmount || 0,
              contractKind: "С покупателем",
              status: req.inactive ? "Недействителен" : "Бессрочный",
              plate: req.plate || "",
              vin: req.vin || "",
              vehicleBrandId: req.vehicleBrandId || "",
              vehicleBrand: existing?.vehicleBrand || "",
              vehicleModelId: req.vehicleModelId || "",
              vehicleModel: existing?.vehicleModel || "",
              vehicleYear: req.vehicleYear || null,
              comment: req.comment || "",
              documentsCount: existing?.documentsCount || 0,
              lastDocumentDate: existing?.lastDocumentDate || null,
            };
            if (existing) Object.assign(existing, updated);
            else list.push(updated);
            reply = {
              view: "saveContract",
              found: true,
              contractId: targetId,
              customer: {
                id: found.id,
                name: found.name,
                fullName: found.name,
                clientKind: found.isLegalEntity ? "legal" : "individual",
                isLegalEntity: found.isLegalEntity,
                isBuyer: true,
                isSupplier: false,
                isOther: false,
                inactive: found.inactive,
                contactName: found.contactName,
                phone: found.phone,
                phoneNote: "",
                inn: found.inn,
                kpp: "",
                opf: "",
                orgName: "",
                plate: found.plate,
                vin: found.vin,
                vehicleBrandId: "",
                vehicleBrand: "ГАЗ",
                vehicleModelId: "",
                vehicleModel: "Газель Бизнес",
                vehicleYear: found.vehicleYear,
                comment: "Заметка клиента",
                responsibleName: "Спепышева Елена Сергеевна",
                createdDate: "2026-08-22T10:00:00",
                debtAmount: 0,
                salesAmount: 1250,
                lastSaleDate: "2026-08-22T10:59:39",
                lastEventDate: null,
                contacts: [],
              },
              contracts: list,
            };
          } else if (req.view === "saveCustomer") {
            const existing = req.customerId ? allCustomers.find((it) => it.id === req.customerId) : null;
            const savedId = existing ? existing.id : randomUUID();
            const savedItem = {
              id: savedId,
              name: req.name,
              isLegalEntity: req.clientKind === "legal",
              inactive: Boolean(req.inactive),
              contactName: "",
              phone: req.phone || "",
              plate: req.plate || "",
              vin: req.vin || "",
              vehicleYear: req.vehicleYear || null,
              inn: req.inn || "",
              contractsCount: 1,
              matchedContracts: [],
            };
            if (existing) Object.assign(existing, savedItem);
            else allCustomers.unshift(savedItem);
            reply = {
              view: "saveCustomer",
              found: true,
              customer: {
                id: savedItem.id,
                name: savedItem.name,
                fullName: req.fullName || req.name,
                clientKind: req.clientKind,
                isLegalEntity: savedItem.isLegalEntity,
                isBuyer: req.isBuyer,
                isSupplier: req.isSupplier,
                isOther: req.isOther,
                inactive: savedItem.inactive,
                contactName: "",
                phone: savedItem.phone,
                phoneNote: "",
                inn: savedItem.inn,
                kpp: req.kpp || "",
                opf: "",
                orgName: req.orgName || "",
                plate: savedItem.plate,
                vin: savedItem.vin,
                vehicleBrandId: req.vehicleBrandId || "",
                vehicleBrand: req.vehicleBrand || "",
                vehicleModelId: req.vehicleModelId || "",
                vehicleModel: req.vehicleModel || "",
                vehicleYear: savedItem.vehicleYear,
                comment: req.comment || "",
                responsibleName: "Администратор",
                createdDate: "2026-12-16T12:00:00",
                debtAmount: 0,
                salesAmount: 0,
                lastSaleDate: null,
                lastEventDate: null,
                contacts: [],
              },
              contracts: [
                {
                  id: randomUUID(),
                  name: "Основной договор",
                  isMain: true,
                  inactive: false,
                  signed: false,
                  createdDate: "2026-12-16T12:00:00",
                  organizationId: orgId,
                  organizationName: "ИП КИВАСЕВ",
                  debtAmount: 0,
                  contractKind: "С покупателем",
                  status: "Бессрочный",
                  plate: savedItem.plate,
                  vin: savedItem.vin,
                  vehicleBrandId: "",
                  vehicleBrand: "",
                  vehicleModelId: "",
                  vehicleModel: "",
                  vehicleYear: null,
                  comment: "",
                  documentsCount: 0,
                  lastDocumentDate: null,
                },
              ],
            };
          } else if (req.view === "vehicleOptions") {
            reply = { view: "vehicleOptions", items: [{ id: randomUUID(), name: "ГАЗ" }] };
          } else if (req.view === "formOptions") {
            reply = {
              view: "formOptions",
              opfOptions: [{ id: randomUUID(), name: "ООО" }, { id: randomUUID(), name: "АО" }],
              organizationOptions: [{ id: orgId, name: "ИП КИВАСЕВ" }],
            };
          } else if (req.view === "setDeletionMark") {
            reply = { view: "setDeletionMark", customerId: req.customerId, deletionMark: req.mark };
          } else if (req.view === "setContractDeletionMark") {
            reply = { view: "setContractDeletionMark", contractId: req.contractId, deletionMark: req.mark };
          } else {
            const c = allCustomers[0];
            reply = {
              view: "history",
              found: true,
              scope: req.scope || "customer",
              customer: {
                id: c.id,
                name: c.name,
                isLegalEntity: c.isLegalEntity,
                inactive: c.inactive,
                contactName: c.contactName,
                phone: c.phone,
                plate: c.plate,
                vin: c.vin,
              },
              contract: null,
              query: req.query || "",
              usedSynonyms: false,
              goods: [
                {
                  date: "2026-08-22T10:59:39",
                  name: "Фильтр топливный сепаратора GAZ Cummins ISF 2.8",
                  article: "FS19925",
                  productId: randomUUID(),
                  isTemporary: false,
                  quantity: 1,
                  unitPrice: 1250,
                  total: 1250,
                  documentId: randomUUID(),
                  documentType: "order",
                  documentNumber: "0001725",
                  documentStatus: "Завершен",
                  mileage: 0,
                  contractId: "",
                  contractName: "Основной договор",
                  lineNumber: 1,
                },
              ],
              works: [],
              goodsTotalCount: 1,
              worksTotalCount: 0,
              goodsTotalSum: 1250,
              worksTotalSum: 0,
              goodsHasMore: false,
              worksHasMore: false,
            };
          }
          await post("/api/integration/1c/nomenclature/stock-results", {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            customers: reply,
          }, stockHeaders);
        } catch { /* ignore shutdown */ }
      }
    })();

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => { console.error("PAGEERROR:", err); pageErrors.push(err.message); });
    page.on("console", (msg) => { if (msg.type() === "error") console.error("CONSOLE ERROR:", msg.text()); });
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (url === `${origin}/api/repairs/documents` && route.request().method() === "POST") {
        const docReq = route.request().postDataJSON();
        let docReply = { ok: true, items: [] };
        if (docReq.operation === "lookup") {
          if (docReq.field === "organizationId") {
            docReply = { items: [{ id: orgId, name: "ИП КИВАСЕВ" }] };
          } else if (docReq.field === "warehouseId") {
            docReply = { items: [{ id: randomUUID(), name: "Основной склад" }] };
          } else if (docReq.field === "contractId") {
            docReply = { items: [{ id: randomUUID(), name: "Основной договор" }] };
          } else if (docReq.field === "partyId") {
            const q = String(docReq.query || "").toLowerCase();
            const matched = allCustomers
              .filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q))
              .map((c) => ({ id: c.id, name: c.name }));
            docReply = { items: matched };
          }
        }
        return route.fulfill({ contentType: "application/json", body: JSON.stringify(docReply) });
      }
      if (url === "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" && process.env.REPAIRS_BOOTSTRAP_CSS_PATH) {
        return route.fulfill({ contentType: "text/css", body: await readFile(process.env.REPAIRS_BOOTSTRAP_CSS_PATH) });
      }
      return url.startsWith(origin) ? route.continue() : route.abort();
    });

    await page.request.post(`${origin}/api/auth/login`, { data: { fio: "Администратор", password: "admin-pass" } });
    await page.goto(origin);
    await page.waitForSelector("html.desktop-workspace");
    await page.locator('#dw-sections-nav [data-dw-section-id="sales"]').click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:customers"]').click();

    const mount = page.locator("#customers-pc-mount");
    await mount.locator(".dg-customers-journal").waitFor();
    try {
      await mount.locator("tbody").getByText("Toyota Camry | А123ВС163").waitFor({ timeout: 5000 });
    } catch (e) {
      console.error("MOUNT HTML:", await mount.innerHTML());
      throw e;
    }
    await mount.locator("tbody").getByText("ООО «Автопарк»").waitFor();

    // 1. Default columns: ONLY Наименование and VIN, no clipped headers, no overflow
    const layoutAudit = await page.evaluate(() => {
      const mountEl = document.querySelector("#customers-pc-mount");
      const ths = [...mountEl.querySelectorAll("thead th")];
      const headers = ths.map((th) => {
        const btn = th.querySelector(".dg-th-sort-btn") || th;
        return {
          key: th.dataset.dgCol,
          text: th.textContent?.trim(),
          scrollWidth: btn.scrollWidth,
          clientWidth: btn.clientWidth,
          clipped: btn.scrollWidth > btn.clientWidth + 1,
        };
      });
      const firstRowCells = [...mountEl.querySelectorAll("tbody tr:first-child td")].map((td) => ({
        key: td.dataset.dgCol,
        text: td.textContent?.trim(),
      }));
      const selectedTdBg = getComputedStyle(mountEl.querySelector("tbody tr.is-selected td")).backgroundColor;
      const navInRightFooter = Boolean(mountEl.querySelector(".dg-footer__right .dg-nav-cluster"));
      const countInLeftFooter = Boolean(mountEl.querySelector(".dg-footer__left .dg-footer__meta"));
      const footerText = mountEl.querySelector(".dg-footer")?.textContent || "";
      return {
        headers,
        firstRowCells,
        selectedTdBg,
        navInRightFooter,
        countInLeftFooter,
        hasHintText: footerText.includes("Enter — открыть"),
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      };
    });

    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "customers-pc-uikit.png"), fullPage: false });
    }

    assert.deepEqual(layoutAudit.headers.map((h) => h.key), ["name", "vin"]);
    assert.deepEqual(layoutAudit.headers.map((h) => h.text), ["Наименование", "VIN"]);
    assert.ok(layoutAudit.headers.every((h) => !h.clipped), `No column headers should be clipped: ${JSON.stringify(layoutAudit.headers)}`);
    assert.equal(layoutAudit.selectedTdBg, "rgb(253, 230, 138)", "Selected row must have yellow UI Kit highlight");
    assert.equal(layoutAudit.navInRightFooter, true, "Nav cluster must be in .dg-footer__right");
    assert.equal(layoutAudit.countInLeftFooter, true, "Count must be in .dg-footer__left");
    assert.equal(layoutAudit.hasHintText, false, "Footer must not show instruction hint text");
    assert.equal(layoutAudit.overflowX, false, "No horizontal page overflow");
    assert.equal(layoutAudit.firstRowCells[0].text, "ООО «Автопарк»");
    assert.equal(layoutAudit.firstRowCells[1].text, "X96A21R22K0004567");

    // 2. Sorting by VIN
    await mount.locator('thead th[data-dg-col="vin"] button.dg-th-sort-btn').click();
    const firstVinAsc = await mount.locator('tbody tr:first-child td[data-dg-col="vin"]').textContent();
    assert.equal(firstVinAsc?.trim(), "JTNBF4HK003001234");
    await mount.locator('thead th[data-dg-col="vin"] button.dg-th-sort-btn').click();
    const firstVinDesc = await mount.locator('tbody tr:first-child td[data-dg-col="vin"]').textContent();
    assert.equal(firstVinDesc?.trim(), "X96A21R22K0004567");

    // 3. First row is pre-selected; ArrowDown moves selection, ArrowUp returns, Enter opens card, Back returns to list
    await mount.locator("tbody tr.is-selected").waitFor();
    await page.keyboard.press("ArrowDown");
    assert.equal(await mount.locator("tbody tr.is-selected").getAttribute("data-customer-id"), c1Id);
    await page.keyboard.press("ArrowUp");
    assert.equal(await mount.locator("tbody tr.is-selected").getAttribute("data-customer-id"), c2Id);

    // Focus search input, then click row -> focus must leave search so Enter/arrows still work
    await mount.locator("#dg-customers-search").focus();
    await mount.locator("tbody tr").first().click();
    assert.equal(await page.locator("#customers-card-pc-mount").isVisible(), false, "Single click only selects row");
    await page.keyboard.press("Enter");
    const cardMount = page.locator("#customers-card-pc-mount .dg-customer-card-form");
    await cardMount.waitFor({ state: "visible" });
    await cardMount.getByText("Продажи на").waitFor();
    await cardMount.getByText(/1\s*250,00/).waitFor();
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "customer-card-main-pc.png"), fullPage: false });
    }
    // Switch to Договоры tab -> verify 1C columns and double-click opens Contract Form ("Основное" | "Товары и работы")
    await cardMount.locator(".dg-cust-form-tabs-host").getByRole("button", { name: /Договоры/ }).click();
    await cardMount.locator(".dg-cust-pane--table tbody tr").getByText("Chevrolet Niva | Р191АО797").waitFor();
    await cardMount.locator(".dg-cust-pane--table tbody tr").getByText("ИП КИВАСЕВ").waitFor();
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "customer-card-contracts-pc.png"), fullPage: false });
    }
    await cardMount.locator(".dg-cust-pane--table tbody tr").first().dblclick();
    const contractPane = cardMount.locator(".dg-contract-pane");
    await contractPane.waitFor({ state: "visible" });
    await cardMount.locator(".dg-cust-form-title-pill", { hasText: "Chevrolet Niva | Р191АО797 (Договор)" }).waitFor();
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "customer-contract-form-pc.png"), fullPage: false });
    }
    // Check "Договор подписан" and save via "Записать"
    await contractPane.locator("#dg-contract-signed-chk").check();
    await cardMount.getByRole("button", { name: "Записать", exact: true }).click();
    await contractPane.locator("#dg-contract-signed-chk:checked").waitFor();

    // Switch to "Товары и работы" tab INSIDE the contract form
    await cardMount.locator(".dg-cust-form-tabs-host").getByRole("button", { name: "Товары и работы" }).click();
    await cardMount.locator(".dg-cust-history-section tbody").getByText("Фильтр топливный сепаратора GAZ Cummins ISF 2.8").waitFor();
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "customer-card-history-pc.png"), fullPage: false });
    }

    // Clicking "Заказ покупателя 1725" in PC mode must open a NEW desktop tab via __aggregatorRepairsBridge, NOT a modal overlay
    await page.evaluate(() => {
      window.__openedDocs = [];
      const orig = window.__aggregatorRepairsBridge || {};
      window.__aggregatorRepairsBridge = {
        ...orig,
        openCustomerOrder: (arg) => { window.__openedDocs.push({ type: "order", ...arg }); },
        openWorkOrder: (arg) => { window.__openedDocs.push({ type: "workOrder", ...arg }); },
      };
    });
    await cardMount.locator(".dg-cust-history-section tbody button.dg-link-btn").first().click();
    const openedDocs = await page.evaluate(() => window.__openedDocs);
    assert.equal(openedDocs.length, 1, "Document link must open via desktop tab bridge");
    assert.equal(openedDocs[0].type, "order");
    assert.equal(openedDocs[0].number, "0001725");
    assert.equal(await page.locator("dialog[open]").count(), 0, "Must NOT open modal dialog overlay for З-П / З-Н on PC");

    // Sidebar grouped tab must show 3 windows (List + Customer Card + Contract) and every sub-tab must have an × close button
    const custOpenTab = page.locator('#dw-open-tabs-list .dw-open-tab[data-dw-tab-key="customers"]');
    await custOpenTab.locator(".dw-open-tab__count", { hasText: "3" }).waitFor();
    await custOpenTab.hover();
    const groupPop = page.locator("#dw-tab-group-popover:not([hidden])");
    await groupPop.waitFor();
    assert.equal(await groupPop.locator(".dw-group-popover__row").count(), 3, "Popover must list List + Customer + Contract");
    const customerPopRow = groupPop.locator(".dw-group-popover__row", { hasText: "ООО «Автопарк»" });
    const contractPopRow = groupPop.locator(".dw-group-popover__row", { hasText: "Chevrolet Niva | Р191АО797" });
    await customerPopRow.locator(".dw-group-popover__close").waitFor({ state: "visible" });
    await contractPopRow.locator(".dw-group-popover__close").waitFor({ state: "visible" });

    // Switch to Customer Card via popover while keeping Contract tab open, then switch back to Contract
    const contractTitlePill = cardMount.locator(".dg-cust-form-title-pill");
    await customerPopRow.locator(".dw-group-popover__item").click();
    await contractTitlePill.waitFor({ state: "hidden", timeout: 5000 });
    await custOpenTab.locator(".dw-open-tab__count", { hasText: "3" }).waitFor({ timeout: 5000 });
    await custOpenTab.hover();
    await groupPop.waitFor({ timeout: 5000 });
    await groupPop.locator(".dw-group-popover__row", { hasText: "Chevrolet Niva | Р191АО797" }).locator(".dw-group-popover__item").click();
    await contractTitlePill.waitFor({ state: "visible", timeout: 5000 });

    // Close Contract via popover × -> returns to "Договоры" tab and count drops to 2
    await custOpenTab.hover();
    await groupPop.waitFor();
    await groupPop.locator(".dw-group-popover__row", { hasText: "Chevrolet Niva | Р191АО797" }).locator(".dw-group-popover__close").click();
    await cardMount.locator(".dg-cust-pane--table tbody tr").getByText("Chevrolet Niva | Р191АО797").waitFor();
    await custOpenTab.locator(".dw-open-tab__count", { hasText: "2" }).waitFor();

    // Right-click on a contract row -> context menu MUST have "Пометить на удаление" (Del), NO "Скопировать", NO "Обновить"
    await cardMount.locator(".dg-cust-pane--table:not([hidden]) tbody tr").first().click({ button: "right", timeout: 5000 });
    const contractCtx = page.locator(".dg-ctx-menu:not([hidden])");
    await contractCtx.waitFor({ timeout: 5000 });
    const contractDelItem = contractCtx.locator(".dg-ctx-menu__item", { hasText: "Пометить на удаление" });
    await contractDelItem.waitFor({ timeout: 5000 });
    assert.match(await contractDelItem.textContent(), /Del/);
    assert.equal(await contractCtx.getByText(/Скопировать/).count(), 0);
    assert.equal(await contractCtx.getByText(/Обновить/).count(), 0);
    await contractDelItem.click({ timeout: 5000 });
    const contractDelDlg = page.locator("dialog.dg-confirm-dialog");
    await contractDelDlg.waitFor({ timeout: 5000 });
    await contractDelDlg.getByRole("button", { name: "Пометить на удаление" }).click({ timeout: 5000 });
    await contractDelDlg.waitFor({ state: "detached", timeout: 5000 });
    assert.equal(await cardMount.locator(".dg-cust-pane--table:not([hidden]) tbody tr").count(), 0, "Deleted contract removed from list");

    // Close Customer Card via popover × -> returns to customers list
    await custOpenTab.hover();
    await groupPop.waitFor();
    await groupPop.locator(".dw-group-popover__row", { hasText: "ООО «Автопарк»" }).locator(".dw-group-popover__close").click();
    await mount.locator(".dg-customers-journal").waitFor();

    // Create new buyer via "Создать" -> fill name & VIN -> "Записать и закрыть"
    await mount.getByRole("button", { name: "Создать" }).click();
    await cardMount.waitFor({ state: "visible" });
    const mainPaneLoc = cardMount.locator(".dg-cust-pane--main:not(.dg-contract-pane)");
    await mainPaneLoc.locator('input[placeholder="Выберите или введите марку"]').fill("Lada");
    await mainPaneLoc.locator('input[placeholder="Выберите или введите модель"]').fill("Vesta");
    await mainPaneLoc.locator('input[placeholder="Например, Р891СР163"]').fill("Е555КХ163");
    await mainPaneLoc.locator('input[placeholder="17-значный VIN"]').fill("XTAGFL110K1234567");
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "customer-card-indiv-pc.png"), fullPage: false });
    }
    await cardMount.getByRole("button", { name: "Записать и закрыть" }).click();
    await mount.locator(".dg-customers-journal").waitFor();
    await mount.locator("tbody").getByText("Lada Vesta | Е555КХ163").waitFor();
    await mount.locator("tbody").getByText("XTAGFL110K1234567").waitFor();

    // 4. Column settings via "Ещё" -> "Изменить форму" (NO standalone columns button in left toolbar)
    assert.equal(await mount.locator('button[aria-label="Порядок колонок"]').count(), 0, "No standalone columns button in left toolbar");
    await mount.locator("#dg-customers-more").click();
    await mount.locator("#dg-customers-more + .dg-more-menu__list:not([hidden])").getByRole("menuitem", { name: "Изменить форму" }).click();
    const colDlg = page.locator("dialog.dg-col-order-dialog");
    await colDlg.waitFor();
    await colDlg.locator(".dg-col-order-item", { hasText: "Госномер" }).locator('input[type="checkbox"]').check();
    await colDlg.getByRole("button", { name: "ОК", exact: true }).click();
    await mount.locator('thead th[data-dg-col="plate"]').waitFor();

    await mount.locator("#dg-customers-more").click();
    await mount.locator("#dg-customers-more + .dg-more-menu__list:not([hidden])").getByRole("menuitem", { name: "Изменить форму" }).click();
    await colDlg.waitFor();
    await colDlg.getByRole("button", { name: "По умолчанию" }).click();
    await colDlg.getByRole("button", { name: "ОК", exact: true }).click();
    assert.equal(await mount.locator('thead th[data-dg-col="plate"]').count(), 0);
    assert.deepEqual(
      await mount.locator("thead th").evaluateAll((els) => els.map((e) => e.dataset.dgCol)),
      ["name", "vin"],
    );

    // 5. Right-click context menu: has "Пометить на удаление" with Del shortcut, NO "Скопировать" and NO "Обновить список"
    await mount.locator("tbody tr").first().click({ button: "right" });
    const ctxMenu = page.locator(".dg-ctx-menu:not([hidden])");
    await ctxMenu.waitFor();
    const delItem = ctxMenu.locator(".dg-ctx-menu__item", { hasText: "Пометить на удаление" });
    await delItem.waitFor();
    assert.match(await delItem.textContent(), /Del/);
    assert.equal(await ctxMenu.getByText(/Скопировать/).count(), 0, "No Скопировать in customers context menu");
    assert.equal(await ctxMenu.getByText("Обновить список").count(), 0, "No Обновить список in context menu");
    await page.keyboard.press("Escape");

    // 5b. Pressing Delete key opens deletion-mark confirmation dialog and removes buyer on confirm
    await mount.locator("tbody tr").first().click();
    await page.keyboard.press("Delete");
    const delDlg = page.locator("dialog.dg-confirm-dialog");
    await delDlg.waitFor();
    await delDlg.getByRole("button", { name: "Пометить на удаление" }).click();
    await delDlg.waitFor({ state: "detached" });
    assert.equal(await mount.locator("tbody tr").count(), 2, "Deleted buyer removed from active list");

    // 6. Collapsible filter rail: show inactive
    await mount.locator(".dg-rail-toggle").click();
    await mount.locator("#dg-customers-filter-inactive").check();
    await mount.locator("tbody").getByText("ИП Сидоров (архив)").waitFor();
    await mount.getByText("Z8NFEAC11U0009988").waitFor();

    // 7. Toolbar "Ещё" menu (right of search, contains "Обновить" + "Настроить список…")
    const moreBtn = mount.locator("#dg-customers-more");
    await moreBtn.waitFor();
    await moreBtn.click();
    const moreMenu = mount.locator("#dg-customers-more + .dg-more-menu__list:not([hidden])");
    await moreMenu.waitFor();
    await moreMenu.getByRole("menuitem", { name: "Обновить" }).click();
    await mount.locator("tbody").getByText("ИП Сидоров (архив)").waitFor();

    // 8. Jump to end (tail: true) with 120 items and scroll UP seamlessly without losing scroll anchor
    allCustomers.length = 0;
    for (let i = 1; i <= 120; i += 1) {
      allCustomers.push({
        id: randomUUID(),
        name: `Покупатель ${String(i).padStart(3, "0")}`,
        isLegalEntity: false,
        inactive: false,
        contactName: "",
        phone: "",
        plate: "",
        vin: `VIN00000000000${String(i).padStart(3, "0")}`,
        vehicleYear: 2020,
        inn: "",
        contractsCount: 0,
        matchedContracts: [],
      });
    }
    await mount.locator('thead th[data-dg-col="name"] button.dg-th-sort-btn').click();
    await mount.locator(".dg-footer__meta", { hasText: "Показано 50 из 120" }).waitFor();

    await mount.locator('.dg-nav-btn[aria-label="В конец списка"]').click();
    await mount.locator(".dg-footer__meta", { hasText: "Показаны 71–120 из 120" }).waitFor();
    assert.equal(await mount.locator("tbody tr.is-selected").innerText().then((t) => t.includes("Покупатель 120")), true);

    await mount.locator(".dg-customers-scroll").evaluate((el) => { el.scrollTop = 50; });
    await mount.locator(".dg-footer__meta", { hasText: "Показаны 21–120 из 120" }).waitFor();
    const scrollAfterPrepend1 = await mount.locator(".dg-customers-scroll").evaluate((el) => el.scrollTop);
    assert.ok(scrollAfterPrepend1 > 500, `Expected preserved scrollTop > 500 after prepend, got ${scrollAfterPrepend1}`);

    await mount.locator(".dg-customers-scroll").evaluate((el) => { el.scrollTop = 50; });
    await mount.locator(".dg-footer__meta", { hasText: "Всего: 120" }).waitFor();
    assert.equal(await mount.locator("tbody tr").count(), 120);

    // 9. New Work Order opens as a SEPARATE workspace tab (NOT modal), auto-fills Org & Warehouse,
    //    and "+ Создать нового покупателя" creates a buyer and auto-fills Buyer + Contract back in the tab!
    await page.locator('#dw-sections-nav [data-dw-section-id="works"]').click({ timeout: 5000 });
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:repairs"]').click({ timeout: 5000 });
    await page.locator("#repairs-pc-mount .dg-repairs-create-btn").click({ timeout: 5000 });

    const newOrderTab = page.locator("#dw-order-host .dg-new-order-tab");
    await newOrderTab.waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await page.locator("dialog.doc-popup[open]").count(), 0, "New work order must NOT open as a modal popup on PC");
    await page.locator('#dw-open-tabs-list .dw-open-tab[data-dw-tab-key="repairs"] .dw-open-tab__count', { hasText: "2" }).waitFor({ timeout: 5000 });

    // Auto-filled Organization ("ИП КИВАСЕВ") and Warehouse ("Основной склад") in collapsible Доп. реквизиты summary
    await newOrderTab.locator(".dg-doc-extra-summary", { hasText: /Основной склад.*ИП КИВАСЕВ/ }).waitFor({ timeout: 5000 });
    await newOrderTab.getByRole("button", { name: "Провести и закрыть" }).waitFor({ state: "visible" });
    await newOrderTab.getByRole("button", { name: "Записать", exact: true }).waitFor({ state: "visible" });
    await newOrderTab.getByRole("button", { name: "Провести", exact: true }).waitFor({ state: "visible" });
    await newOrderTab.locator(".dg-tab", { hasText: /Товары \(0\)/ }).waitFor({ state: "visible" });
    await newOrderTab.locator(".dg-tab", { hasText: /Работы \(0\)/ }).waitFor({ state: "visible" });
    await newOrderTab.getByRole("button", { name: "Добавить товар" }).waitFor({ state: "visible" });
    const newOrderHeight = await newOrderTab.evaluate((el) => ({ h: el.getBoundingClientRect().height, vh: window.innerHeight }));
    assert.ok(newOrderHeight.h >= newOrderHeight.vh - 60, `New work order tab must stretch full height (${newOrderHeight.h}/${newOrderHeight.vh})`);

    // Type unknown phone into Покупатель -> click "+ Создать нового покупателя" -> save -> returns & auto-fills Buyer + Contract!
    const buyerInput = newOrderTab.locator(".doc-field", { hasText: "Покупатель" }).locator("input");
    await buyerInput.click();
    await buyerInput.fill("89270001122");
    const createBuyerBtn = newOrderTab.locator(".dg-picker-create-btn", { hasText: "Создать нового покупателя" });
    await createBuyerBtn.waitFor({ state: "visible", timeout: 5000 });
    await createBuyerBtn.click();

    await cardMount.waitFor({ state: "visible", timeout: 5000 });
    const newBuyerPane = cardMount.locator(".dg-cust-pane--main:not(.dg-contract-pane)");
    assert.equal(await newBuyerPane.locator('input[placeholder="+7 (___) ___-__-__"]').inputValue(), "89270001122");
    await newBuyerPane.locator('input[placeholder="Выберите или введите марку"]').fill("Skoda");
    await newBuyerPane.locator('input[placeholder="Выберите или введите модель"]').fill("Octavia");
    await newBuyerPane.locator('input[placeholder="Например, Р891СР163"]').fill("К664НМ163");
    await newBuyerPane.locator('input[placeholder="17-значный VIN"]').fill("XW8AC4NE7KH001234");
    await cardMount.getByRole("button", { name: "Записать и закрыть" }).click();

    // Automatically returned to Новый заказ-наряд tab with Buyer & Contract filled!
    await newOrderTab.waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await buyerInput.inputValue(), "Skoda Octavia | К664НМ163");
    const contractInput = newOrderTab.locator(".doc-field", { hasText: "Договор" }).locator("input");
    assert.equal(await contractInput.inputValue(), "Основной договор");
    if (process.env.SAVE_TEST_SCREENSHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SAVE_TEST_SCREENSHOTS_DIR, "new-work-order-tab-pc.png"), fullPage: false });
    }
    // Close new work order tab via top-right ×
    await newOrderTab.locator(".dg-form-close-btn").click();
    await newOrderTab.waitFor({ state: "detached", timeout: 5000 });

    assert.deepEqual(pageErrors, []);
    stopWorker = true;
    await workerLoop.catch(() => {});
  } finally {
    stopWorker = true;
    if (browser) await browser.close();
    await new Promise((done) => server.close(done));
    process.env.GARAGE_DB_PATH = previous[0];
    process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
});
