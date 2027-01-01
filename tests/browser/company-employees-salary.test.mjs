import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const integration = "/api/integration/1c/nomenclature";
const password = "test-password";

const grpMgmt = randomUUID();
const grpShop = randomUUID();
const grpMech = randomUUID();
const empMech1 = randomUUID();
const empMech2 = randomUUID();
const empMechZero = randomUUID();
const empShop1 = randomUUID();
const empTest = randomUUID();
const empDiana = randomUUID();
const empAdmin = randomUUID();
const empInvalid = randomUUID();
const cashDeskMain = randomUUID();
const cashDeskSafe = randomUUID();
const orgId = randomUUID();

function employeesFixture() {
  return {
    view: "employees",
    items: [
      {
        id: grpMgmt, parentId: "", isGroup: true, code: "0001", name: "Упрвление",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: null, salaryCurrency: "", position: "", hireDate: "", dismissDate: "", department: "", organization: "",
      },
      {
        id: grpShop, parentId: "", isGroup: true, code: "0002", name: "Сотрудники магазина",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: null, salaryCurrency: "", position: "", hireDate: "", dismissDate: "", department: "", organization: "",
      },
      {
        id: grpMech, parentId: "", isGroup: true, code: "0003", name: "Автомеханики",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: null, salaryCurrency: "", position: "", hireDate: "", dismissDate: "", department: "", organization: "",
      },
      {
        id: empMech1, parentId: grpMech, isGroup: false, code: "0011", name: "Иванов Алексей",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: 45000, salaryCurrency: "руб.", position: "Автомеханик", hireDate: "2024-03-15", dismissDate: "",
        department: "Сервис", organization: "ООО Автосервис",
      },
      {
        id: empMech2, parentId: grpMech, isGroup: false, code: "0012", name: "Петров Дмитрий",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: 40000, salaryCurrency: "руб.", position: "Автомеханик", hireDate: "2025-01-10", dismissDate: "",
        department: "Сервис", organization: "ООО Автосервис",
      },
      {
        id: empMechZero, parentId: grpMech, isGroup: false, code: "0013", name: "Сидоров Павел",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: null, salaryCurrency: "", position: "Стажёр", hireDate: "2026-12-01", dismissDate: "",
        department: "Сервис", organization: "ООО Автосервис",
      },
      {
        id: empShop1, parentId: grpShop, isGroup: false, code: "0021", name: "Кивасёв Олег Владимирович",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: true,
        salary: 60000, salaryCurrency: "руб.", position: "Менеджер по продажам", hireDate: "2023-06-01", dismissDate: "",
        department: "Магазин", organization: "ООО Автосервис",
      },
      {
        id: empTest, parentId: "", isGroup: false, code: "0091", name: "Тест",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: null, salaryCurrency: "", position: "", hireDate: "", dismissDate: "", department: "", organization: "",
      },
      {
        id: empDiana, parentId: "", isGroup: false, code: "0092", name: "ДианаГ",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: null, salaryCurrency: "", position: "", hireDate: "", dismissDate: "", department: "", organization: "",
      },
      {
        id: empAdmin, parentId: "", isGroup: false, code: "0093", name: "Администратор",
        deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
        salary: null, salaryCurrency: "", position: "", hireDate: "", dismissDate: "", department: "", organization: "",
      },
      {
        id: empInvalid, parentId: grpMech, isGroup: false, code: "0099", name: "Уволенный Мастер",
        deletionMark: false, invalid: true, inArchive: false, isMainResponsible: false,
        salary: 35000, salaryCurrency: "руб.", position: "Автомеханик", hireDate: "2022-01-10", dismissDate: "2025-11-30",
        department: "Сервис", organization: "ООО Автосервис",
      },
    ],
  };
}

function salaryRankingFixture(from, to, clientType, payoutsByEmployee = new Map()) {
  const factor = clientType === "legal" ? 0.4 : clientType === "individual" ? 0.6 : 1;
  const works1 = Math.round(120000 * factor);
  const sal1 = Math.round(works1 * 0.6);
  const comp1 = works1 - sal1;
  const works2 = Math.round(65000 * factor);
  const sal2 = Math.round(works2 * 0.6);
  const comp2 = works2 - sal2;

  const balanceOf = (empId, salaryAmount) => {
    const paidAmount = (payoutsByEmployee.get(empId) || []).reduce((s, p) => s + p.amount, 0);
    const net = salaryAmount - paidAmount;
    return {
      previousOverpayment: 0,
      paidAmount,
      availableAmount: net > 0 ? net : 0,
      overpaymentAmount: net < 0 ? -net : 0,
    };
  };

  const b1 = balanceOf(empMech1, sal1);
  const b2 = balanceOf(empMech2, sal2);
  const b3 = balanceOf(empMechZero, 0);

  const employees = [
    {
      id: empMech1,
      name: "Иванов Алексей",
      rank: 1,
      liveClients: Math.max(1, Math.round(18 * factor)),
      workOrdersCount: Math.max(1, Math.round(22 * factor)),
      worksCount: Math.max(1, Math.round(41 * factor)),
      worksTotal: works1,
      salaryAmount: sal1,
      companyAmount: comp1,
      salaryPercent: 60,
      companyPercent: 40,
      ...b1,
    },
    {
      id: empMech2,
      name: "Петров Дмитрий",
      rank: 2,
      liveClients: Math.max(1, Math.round(11 * factor)),
      workOrdersCount: Math.max(1, Math.round(14 * factor)),
      worksCount: Math.max(1, Math.round(26 * factor)),
      worksTotal: works2,
      salaryAmount: sal2,
      companyAmount: comp2,
      salaryPercent: 60,
      companyPercent: 40,
      ...b2,
    },
    {
      id: empMechZero,
      name: "Сидоров Павел",
      rank: 3,
      liveClients: 0,
      workOrdersCount: 0,
      worksCount: 0,
      worksTotal: 0,
      salaryAmount: 0,
      companyAmount: 0,
      salaryPercent: 60,
      companyPercent: 40,
      ...b3,
    },
  ];
  return {
    view: "salaryRanking",
    from,
    to,
    clientType,
    summary: {
      employeesCount: employees.length,
      activeEmployeesCount: 2,
      liveClients: employees[0].liveClients + employees[1].liveClients - 1,
      workOrdersCount: employees[0].workOrdersCount + employees[1].workOrdersCount,
      worksCount: employees[0].worksCount + employees[1].worksCount,
      worksTotal: works1 + works2,
      salaryAmount: sal1 + sal2,
      companyAmount: comp1 + comp2,
      salaryPercent: 60,
      companyPercent: 40,
      previousOverpayment: 0,
      paidAmount: b1.paidAmount + b2.paidAmount + b3.paidAmount,
      availableAmount: b1.availableAmount + b2.availableAmount + b3.availableAmount,
      overpaymentAmount: b1.overpaymentAmount + b2.overpaymentAmount + b3.overpaymentAmount,
    },
    employees,
  };
}

function salaryDetailsFixture(employeeId, from, to, clientType, payoutsByEmployee = new Map()) {
  const allItems = [
    {
      date: "2026-12-18T15:10:00",
      documentId: randomUUID(),
      documentName: "Заказ-наряд 000401 от 18.12.2026",
      paymentMode: "cash",
      clientName: "Toyota Camry | А123ВС163",
      clientType: "individual",
      workId: randomUUID(),
      workName: "Замена ремня ГРМ и роликов",
      quantity: 1,
      documentAmount: 8000,
      workAmount: 8000,
      salaryAmount: 4800,
      companyAmount: 3200,
    },
    {
      date: "2026-12-18T15:10:00",
      documentId: randomUUID(),
      documentName: "Заказ-наряд 000401 от 18.12.2026",
      paymentMode: "cash",
      clientName: "Toyota Camry | А123ВС163",
      clientType: "individual",
      workId: randomUUID(),
      workName: "Замена масла ДВС и фильтра",
      quantity: 1,
      documentAmount: 1500,
      workAmount: 1500,
      salaryAmount: 900,
      companyAmount: 600,
    },
    {
      date: "2026-12-15T11:40:00",
      documentId: randomUUID(),
      documentName: "Заказ-наряд 000385 от 15.12.2026",
      paymentMode: "card",
      clientName: "«Логистика Плюс» ООО",
      clientType: "legal",
      workId: randomUUID(),
      workName: "Замена тормозных колодок передних",
      quantity: 1,
      documentAmount: 3150,
      workAmount: 3000,
      salaryAmount: 1800,
      companyAmount: 1200,
    },
  ];
  // Share documentId for the two rows of order 000401 so they group into 1 work order
  allItems[1].documentId = allItems[0].documentId;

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
  ];
  const items = clientType === "all" ? allItems : allItems.filter((i) => i.clientType === clientType);
  const clients = clientType === "all" ? allClients : allClients.filter((c) => c.clientType === clientType);
  const worksTotal = items.reduce((s, i) => s + i.workAmount, 0);
  const salaryAmount = Math.round(worksTotal * 0.6);
  const companyAmount = worksTotal - salaryAmount;
  const uniqueDocs = new Set(items.map((i) => i.documentId)).size;
  const payouts = [...(payoutsByEmployee.get(employeeId) || [])];
  const paidAmount = payouts.reduce((s, p) => s + p.amount, 0);
  const net = salaryAmount - paidAmount;
  return {
    view: "salaryDetails",
    from,
    to,
    clientType,
    employee: {
      id: employeeId,
      name: employeeId === empMech2 ? "Петров Дмитрий" : "Иванов Алексей",
      position: "Автомеханик",
      organizationName: "ООО «Автосервис»",
      organizationInn: "6315000001",
      liveClients: clients.length,
      workOrdersCount: uniqueDocs,
      worksCount: items.length,
      worksTotal,
      salaryAmount,
      companyAmount,
      salaryPercent: 60,
      companyPercent: 40,
      previousOverpayment: 0,
      paidAmount,
      availableAmount: net > 0 ? net : 0,
      overpaymentAmount: net < 0 ? -net : 0,
    },
    items,
    clients,
    payouts,
  };
}

test("Company tab: Employees 1C tree & Mechanic Salary (60%/40%) with hover breakdown and drill-down", { timeout: 90000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "company-browser-"));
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

    const initialPoll = await fetch(`${origin}${integration}/requests?stock=52&waitSeconds=0`, { headers: workerHeaders });
    assert.equal(initialPoll.status, 200);

    const payoutsByEmployee = new Map();
    const cashDesks = [
      { id: cashDeskMain, name: "Касса основная", currency: "руб.", balance: 150000 },
      { id: cashDeskSafe, name: "Сейф директора", currency: "руб.", balance: 500000 },
    ];
    let rkoSeq = 124;

    const workerLoop = (async () => {
      while (workerRunning) {
        try {
          const poll = await fetch(`${origin}${integration}/requests?stock=52&waitSeconds=1`, { headers: workerHeaders });
          if (!poll.ok) break;
          const { request: job } = await poll.json();
          if (!job?.options?.personnel) continue;
          const req = job.options.personnel;
          processedJobs.push(req);
          let result;
          if (req.view === "employees") result = employeesFixture();
          else if (req.view === "salaryRanking") result = salaryRankingFixture(req.from, req.to, req.clientType, payoutsByEmployee);
          else if (req.view === "salaryDetails") result = salaryDetailsFixture(req.employeeId, req.from, req.to, req.clientType, payoutsByEmployee);
          else if (req.view === "salaryPayoutContext") {
            const det = salaryDetailsFixture(req.employeeId, req.from, req.to, "all", payoutsByEmployee);
            result = {
              view: "salaryPayoutContext",
              from: req.from,
              to: req.to,
              defaultPeriodMonth: `${req.to.slice(0, 7)}-01`,
              defaultCashDeskId: cashDeskMain,
              organization: { id: orgId, name: "ООО «Автосервис»", inn: "6315000001" },
              employee: { id: det.employee.id, name: det.employee.name, position: det.employee.position },
              balance: {
                worksTotal: det.employee.worksTotal,
                salaryAmount: det.employee.salaryAmount,
                companyAmount: det.employee.companyAmount,
                previousOverpayment: det.employee.previousOverpayment,
                paidAmount: det.employee.paidAmount,
                availableAmount: det.employee.availableAmount,
                overpaymentAmount: det.employee.overpaymentAmount,
              },
              cashDesks: cashDesks.map((d) => ({ ...d })),
            };
          } else if (req.view === "salaryPayoutHistory") {
            const allItems = [];
            const deskSummary = new Map();
            const empSet = new Set();
            let totalAmount = 0;
            for (const [eid, list] of payoutsByEmployee.entries()) {
              const ename = eid === empMech2 ? "Петров Дмитрий" : "Иванов Алексей";
              for (const p of list) {
                empSet.add(eid);
                totalAmount = Math.round((totalAmount + p.amount) * 100) / 100;
                const prevDesk = deskSummary.get(p.cashDeskId) || {
                  cashDeskId: p.cashDeskId,
                  cashDeskName: p.cashDeskName,
                  payoutsCount: 0,
                  totalAmount: 0,
                };
                prevDesk.payoutsCount += 1;
                prevDesk.totalAmount = Math.round((prevDesk.totalAmount + p.amount) * 100) / 100;
                deskSummary.set(p.cashDeskId, prevDesk);
                allItems.push({
                  ...p,
                  employeeId: eid,
                  employeeName: ename,
                  employeePosition: "Автомеханик",
                  issuerName: "Администратор",
                });
              }
            }
            result = {
              view: "salaryPayoutHistory",
              from: req.from,
              to: req.to,
              summary: {
                payoutsCount: allItems.length,
                employeesCount: empSet.size,
                totalAmount,
                byCashDesk: [...deskSummary.values()],
              },
              items: allItems,
            };
          } else if (req.view === "createSalaryPayout") {
            const detBefore = salaryDetailsFixture(req.employeeId, req.from, req.to, "all", payoutsByEmployee);
            const desk = cashDesks.find((d) => d.id === req.cashDeskId) || cashDesks[0];
            desk.balance = Math.round((desk.balance - req.amount) * 100) / 100;
            rkoSeq += 1;
            const docNum = `РКО-000${rkoSeq}`;
            const payoutItem = {
              documentId: randomUUID(),
              documentNumber: docNum,
              documentName: `Расход из кассы ${docNum} от 25.12.2026`,
              date: "2026-12-25T16:30:00",
              periodMonth: req.periodMonth,
              cashDeskId: desk.id,
              cashDeskName: desk.name,
              organizationName: "ООО «Автосервис»",
              organizationInn: "6315000001",
              amount: req.amount,
              reason: "Выплата заработной платы",
              comment: req.comment || "",
            };
            const list = payoutsByEmployee.get(req.employeeId) || [];
            list.unshift(payoutItem);
            payoutsByEmployee.set(req.employeeId, list);
            const detAfter = salaryDetailsFixture(req.employeeId, req.from, req.to, "all", payoutsByEmployee);
            result = {
              view: "createSalaryPayout",
              payout: payoutItem,
              balance: {
                worksTotal: detAfter.employee.worksTotal,
                salaryAmount: detAfter.employee.salaryAmount,
                companyAmount: detAfter.employee.companyAmount,
                previousOverpayment: detAfter.employee.previousOverpayment,
                paidAmount: detAfter.employee.paidAmount,
                availableAmount: detAfter.employee.availableAmount,
                overpaymentAmount: detAfter.employee.overpaymentAmount,
              },
              receipt: {
                documentNumber: docNum,
                documentDate: payoutItem.date,
                organizationName: "ООО «Автосервис»",
                organizationInn: "6315000001",
                cashDeskName: desk.name,
                employeeName: detAfter.employee.name,
                employeePosition: detAfter.employee.position,
                periodFrom: req.from,
                periodTo: req.to,
                periodMonth: req.periodMonth,
                worksTotal: detAfter.employee.worksTotal,
                salaryAmount: detAfter.employee.salaryAmount,
                companyAmount: detAfter.employee.companyAmount,
                previousOverpayment: detAfter.employee.previousOverpayment,
                paidBefore: detBefore.employee.paidAmount,
                amount: req.amount,
                availableAfter: detAfter.employee.availableAmount,
                overpaymentAfter: detAfter.employee.overpaymentAmount,
                issuerName: req.issuerName || "Администратор",
                reason: payoutItem.reason,
                comment: payoutItem.comment,
              },
            };
          } else continue;

          const res = await post(`${integration}/stock-results`, {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            lastSortValue: null,
            personnel: result,
          }, workerHeaders);
          if (!res.ok) {
            console.error("MOCK WORKER stock-results FAILED:", res.status, await res.text());
          }
        } catch {
          break;
        }
      }
    })();

    browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_EXECUTABLE_PATH });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(6000);
    await page.route("**/*", async (route) => {
      const url = route.request().url();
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

    // 1. Open "Компания" -> "Сотрудники"
    const companySection = page.locator('#dw-sections-nav [data-dw-section-id="company"]');
    await companySection.waitFor({ state: "visible" });
    assert.match(await companySection.innerText(), /Компания/);
    await companySection.click();

    // Verify all 3 Company forms exist in flyout and Admin settings is removed
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:employees"]').waitFor({ state: "visible" });
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:salary"]').waitFor({ state: "visible" });
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:personnel"]').waitFor({ state: "visible" });
    assert.equal(await page.locator('#dw-flyout-grid [data-dw-catalog-id="act:settings"]').count(), 0);

    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:employees"]').click();

    // Verify collapsed root rows: 3 groups + 3 root employees = 6 rows initially
    const empRows = page.locator("#employees-function tbody tr");
    await empRows.first().waitFor({ state: "visible" });
    assert.equal(await empRows.count(), 6, "Collapsed tree shows 3 folders + 3 root employees");
    assert.equal(personnelRequests.length, 1, "Employees directory loads in 1 request");

    // Verify red "Не трудоустроен" on root employees
    const unemployedCells = page.locator("#employees-function td.emp-cell-unemployed");
    assert.equal(await unemployedCells.count(), 3);
    assert.equal(await unemployedCells.first().innerText(), "Не трудоустроен");

    // Verify no header truncation in Employees table (checking label/button inside th, excluding -4px .dg-col-resizer)
    const empHeaderCheck = await page.evaluate(() => {
      return [...document.querySelectorAll("#employees-function thead th")].map((th) => {
        const labelEl = th.querySelector(".dg-th-sort-btn") || th.querySelector("span, svg");
        const style = getComputedStyle(th);
        const availW = th.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return {
          text: th.textContent?.trim() || "",
          overflow: labelEl
            ? (labelEl.scrollWidth > labelEl.clientWidth + 1 || labelEl.getBoundingClientRect().width > availW + 2)
            : false,
        };
      });
    });
    assert.equal(empHeaderCheck.some((h) => h.overflow), false, `Header overflow: ${JSON.stringify(empHeaderCheck)}`);

    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await mkdir(process.env.COMPANY_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "employees-collapsed.png") });
    }

    // Expand "Автомеханики" folder with 0 extra network requests
    const reqsBeforeExpand = personnelRequests.length;
    await page.locator(`#employees-function tr[data-row-id="${grpMech}"] .emp-tree-toggle`).click();
    assert.equal(await empRows.count(), 9, "Expanding Автомеханики reveals 3 active mechanics (hiding invalid)");
    assert.equal(personnelRequests.length, reqsBeforeExpand, "Expanding folder makes 0 network requests");

    // Expand "Сотрудники магазина" -> verifies green main responsible checkmark
    await page.locator(`#employees-function tr[data-row-id="${grpShop}"] .emp-tree-toggle`).click();
    assert.equal(await page.locator(`#employees-function tr[data-row-id="${empShop1}"] .emp-main-check`).count(), 1);
    assert.match(await page.locator(`#employees-function tr[data-row-id="${empShop1}"] .emp-cell-salary`).innerText(), /60\s?000/);

    // Toggle "Показывать недействительных" in "Ещё" menu (0 extra network requests)
    await page.locator("#employees-more").click();
    await page.locator(".dg-more-menu__item", { hasText: "Показывать недействительных" }).click();
    assert.equal(await page.locator(`#employees-function tr[data-row-id="${empInvalid}"].emp-row--invalid`).count(), 1);
    assert.equal(personnelRequests.length, reqsBeforeExpand);

    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "employees-expanded.png") });
    }

    // Local search auto-expands & filters with 0 network requests
    await page.locator("#employees-search").fill("Иванов");
    assert.equal(await empRows.count(), 2, "Group Автомеханики + Иванов Алексей");
    await page.locator("#employees-search").fill("");
    assert.equal(personnelRequests.length, reqsBeforeExpand);

    // 2. Open "Компания" -> "Заработная плата"
    await companySection.click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:salary"]').click();

    const salRows = page.locator("#salary-ranking-body tr");
    await salRows.first().waitFor({ state: "visible" });
    assert.equal(await salRows.count(), 3, "Displays all 3 mechanics including 0 ₽");

    // Verify 0 ₽ mechanic is visible
    const zeroRowText = await salRows.nth(2).innerText();
    assert.match(zeroRowText, /Сидоров Павел/);
    assert.match(zeroRowText, /0\s?₽/);

    // Verify hover breakdown shows 100% total, 60% mechanic, 40% company
    const firstSalaryTrigger = salRows.first().locator(".personnel-profit-trigger");
    await firstSalaryTrigger.hover();
    const salPopover = page.locator("#salary-breakdown-popover");
    await salPopover.waitFor({ state: "visible" });
    const salPopText = await salPopover.innerText();
    assert.match(salPopText, /Всего заработал \(100%\)/);
    assert.match(salPopText, /120\s?000/);
    assert.match(salPopText, /Зарплата сотрудника \(60%\)/);
    assert.match(salPopText, /72\s?000/);
    assert.match(salPopText, /Идёт компании \(40%\)/);
    assert.match(salPopText, /48\s?000/);

    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-desktop-ranking.png") });
    }

    // 3. Click first mechanic to open drill-down modal (Работы / Заказ-наряды / Уникальные клиенты)
    const reqsBeforeDetail = personnelRequests.length;
    await salRows.first().locator(".personnel-employee-name").click();
    const salDialog = page.locator("#salary-employee-dialog");
    await salDialog.waitFor({ state: "visible" });
    const workRows = page.locator("#salary-detail-rows tr");
    await workRows.first().waitFor({ state: "visible" });
    assert.equal(await workRows.count(), 3);
    assert.equal(personnelRequests.length, reqsBeforeDetail + 1);
    assert.match(await workRows.nth(2).innerText(), /Карта \(без \+5%\)/);
    assert.match(await workRows.nth(2).innerText(), /в ЗН 3\s?150/);

    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-desktop-modal-works.png") });
    }

    // Local search inside modal makes 0 extra network requests
    await page.locator("#salary-detail-search").fill("ГРМ");
    assert.equal(await workRows.count(), 1);
    await page.locator("#salary-detail-search").fill("");
    assert.equal(personnelRequests.length, reqsBeforeDetail + 1);

    // Switch to "Заказ-наряды" tab (0 extra requests)
    await page.locator('[data-salary-detail-tab="workOrders"]').click();
    const woRows = page.locator("#salary-detail-work-orders-rows tr");
    await woRows.first().waitFor({ state: "visible" });
    assert.equal(await woRows.count(), 2, "3 works grouped into 2 work orders");
    assert.match(await woRows.first().innerText(), /000401/);
    assert.match(await woRows.first().innerText(), /9\s?500/);
    assert.match(await woRows.first().innerText(), /5\s?700/);
    assert.match(await woRows.first().innerText(), /3\s?800/);
    assert.equal(personnelRequests.length, reqsBeforeDetail + 1);

    // Switch to "Уникальные клиенты" tab (0 extra requests)
    await page.locator('[data-salary-detail-tab="clients"]').click();
    const clRows = page.locator("#salary-detail-clients-rows tr");
    await clRows.first().waitFor({ state: "visible" });
    assert.equal(await clRows.count(), 2);
    assert.match(await clRows.first().innerText(), /Toyota/);
    assert.match(await clRows.first().innerText(), /А123ВС163/);
    assert.equal(personnelRequests.length, reqsBeforeDetail + 1);

    // 4. Salary Payout with cash desk selection, overpayment carry-over notice, and printable A4 receipt
    const payoutBtn = page.locator("#salary-payout-open-btn");
    await payoutBtn.waitFor({ state: "visible" });
    await payoutBtn.click();

    const payoutDialog = page.locator("#salary-payout-dialog");
    await payoutDialog.waitFor({ state: "visible" });
    const cashDeskTrigger = payoutDialog.locator(".dg-select-btn");
    await cashDeskTrigger.waitFor({ state: "visible" });
    assert.equal(await payoutDialog.locator("select").count(), 0, "No native <select> in payout dialog");
    assert.match(await cashDeskTrigger.innerText(), /Касса основная/);

    // Switch cash desk via UI Kit select to "Сейф директора"
    await cashDeskTrigger.click();
    await payoutDialog.locator('.dg-select-menu [role="option"]', { hasText: "Сейф директора" }).click();
    assert.match(await cashDeskTrigger.innerText(), /Сейф директора/);
    assert.match(await page.locator("#salary-payout-cashdesk-balance").innerText(), /500\s?000/);

    // Default suggested amount equals available (7 500 ₽ in details fixture) -> enter overpayment 10 000 ₽ (+2 500 ₽ advance)
    assert.equal(await page.locator("#salary-payout-amount").inputValue(), "7500");
    await page.locator("#salary-payout-amount").fill("10000");
    const advanceNotice = page.locator("#salary-payout-advance-notice");
    await advanceNotice.waitFor({ state: "visible" });
    assert.match(await advanceNotice.innerText(), /2\s?500/);
    assert.match(await advanceNotice.innerText(), /следующее начисление/);

    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-payout-modal-overpayment.png") });
    }

    // Submit payout -> posts 1C RKO and automatically opens A4 receipt preview
    await page.locator("#salary-payout-submit").click();
    const receiptDialog = page.locator("#salary-receipt-dialog");
    await receiptDialog.waitFor({ state: "visible" });
    const receiptFrame = page.frameLocator("#salary-receipt-preview-frame");
    await receiptFrame.locator(".copy").first().waitFor({ state: "visible" });
    const receiptText = await receiptFrame.locator("body").innerText();
    assert.match(receiptText, /РКО-000125/);
    assert.match(receiptText, /Иванов Алексей/);
    assert.match(receiptText, /Сейф директора/);
    assert.match(receiptText, /Десять тысяч рублей 00 копеек/);
    assert.match(receiptText, /2\s?500,00\s?₽/);
    assert.match(receiptText, /ЭКЗЕМПЛЯР ОРГАНИЗАЦИИ/i);
    assert.doesNotMatch(receiptText, /ЭКЗЕМПЛЯР СОТРУДНИКА/i, "Employee copy must be hidden by default");
    assert.match(receiptText, /личная подпись/i);

    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-receipt-preview.png") });
    }

    // Opt-in checkbox reveals Employee copy when needed
    const empCopyToggle = page.locator("#salary-receipt-include-employee-copy");
    assert.equal(await empCopyToggle.isChecked(), false);
    await empCopyToggle.check();
    await receiptFrame.locator(".copy--stub").waitFor({ state: "visible" });
    assert.match(await receiptFrame.locator("body").innerText(), /ЭКЗЕМПЛЯР СОТРУДНИКА/i);

    await page.locator("#salary-receipt-close-btn").click();
    await receiptDialog.waitFor({ state: "hidden" });

    // Employee modal automatically refreshed -> shows overpayment and Выплаты (1) tab with reprint button
    const payoutsTab = page.locator('[data-salary-detail-tab="payouts"]');
    await page.waitForFunction(() => {
      const btn = document.querySelector('[data-salary-detail-tab="payouts"]');
      return btn && btn.textContent && btn.textContent.includes("(1)");
    });
    assert.match(await page.locator("#salary-dialog-summary").innerText(), /Переплата/);
    await payoutsTab.click();
    const payoutRows = page.locator("#salary-detail-payouts-rows tr");
    await payoutRows.first().waitFor({ state: "visible" });
    assert.equal(await payoutRows.count(), 1);
    assert.match(await payoutRows.first().innerText(), /РКО-000125/);
    assert.match(await payoutRows.first().innerText(), /Сейф директора/);
    assert.match(await payoutRows.first().innerText(), /10\s?000/);

    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-modal-payouts-tab.png") });
    }

    // Reprint receipt directly from Выплаты tab
    await payoutRows.first().locator(".salary-receipt-row-btn").click();
    await receiptDialog.waitFor({ state: "visible" });
    await page.locator("#salary-receipt-close-btn").click();
    await receiptDialog.waitFor({ state: "hidden" });

    // Close modal & verify main list refreshed: no rank column, separate Выдано (10 000 ₽) and green К выдаче (62 000 ₽)
    await page.locator("#salary-dialog-close").click();
    await salDialog.waitFor({ state: "hidden" });
    assert.equal(await page.locator("#salary-ranking-frame th.personnel-col-rank").count(), 0, "No rank column in Salary table");
    assert.equal(await page.locator("#salary-ranking-body td.personnel-rank-cell").count(), 0, "No rank badges in Salary table");
    await page.waitForFunction(() => {
      const firstRow = document.querySelector("#salary-ranking-body tr");
      const paid = firstRow?.querySelector(".salary-paid-value")?.textContent || "";
      const remaining = firstRow?.querySelector(".personnel-profit-amount")?.textContent || "";
      return paid.includes("10") && remaining.includes("62");
    });
    // Green progress bar width shrank proportionally after 10 000 payout (62 000 / 72 000 = 86% instead of 100%)
    const barWidthAfterPayout = await page.evaluate(() => {
      const fill = document.querySelector("#salary-ranking-body tr .personnel-share-fill");
      return fill ? parseFloat(fill.style.width) : 0;
    });
    assert.ok(barWidthAfterPayout < 95 && barWidthAfterPayout >= 80, `Expected green bar to shrink to ~86%, got ${barWidthAfterPayout}%`);
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-desktop-after-payout.png") });
    }

    // 5. Switch to "История выплат" tab -> verify general payout history, filters (0 extra requests), and receipt reprint
    await page.locator('[data-salary-view="history"]').click();
    const historyRows = page.locator("#salary-history-body tr");
    await historyRows.first().waitFor({ state: "visible" });
    assert.equal(await historyRows.count(), 1);
    assert.match(await historyRows.first().innerText(), /РКО-000125/);
    assert.match(await historyRows.first().innerText(), /Иванов Алексей/);
    assert.match(await historyRows.first().innerText(), /Сейф директора/);
    assert.match(await historyRows.first().innerText(), /10\s?000/);
    assert.equal(await page.locator("#salary-history-panel select").count(), 0, "No native <select> in payout history");
    assert.match(await page.locator("#salary-history-total-amount").innerText(), /10\s?000/);

    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-payout-history-desktop.png") });
    }

    // Local search in History makes 0 extra network requests
    const reqsBeforeHistorySearch = personnelRequests.length;
    await page.locator("#salary-history-search").fill("Сейф");
    assert.equal(await historyRows.count(), 1);
    await page.locator("#salary-history-search").fill("НесуществующаяКасса");
    assert.equal(await historyRows.count(), 0);
    await page.locator("#salary-history-search").fill("");
    assert.equal(await historyRows.count(), 1);
    assert.equal(personnelRequests.length, reqsBeforeHistorySearch, "History search makes 0 network requests");

    // Reprint receipt directly from general History tab (0 extra requests)
    await historyRows.first().locator(".salary-receipt-row-btn").click();
    await receiptDialog.waitFor({ state: "visible" });
    assert.match(await receiptFrame.locator("body").innerText(), /РКО-000125/);
    await page.locator("#salary-receipt-close-btn").click();
    await receiptDialog.waitFor({ state: "hidden" });
    assert.equal(personnelRequests.length, reqsBeforeHistorySearch);

    // Switch back to "Начисления" tab before mobile check
    await page.locator('[data-salary-view="accruals"]').click();
    await salRows.first().waitFor({ state: "visible" });

    // Check desktop & mobile (390px) overflow on Salary
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await page.setViewportSize({ width: 390, height: 844 });
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-mobile.png"), fullPage: true });
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, "No mobile overflow on Salary");

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

    workerRunning = false;
    await workerLoop;
  } finally {
    workerRunning = false;
    if (browser) await browser.close();
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
