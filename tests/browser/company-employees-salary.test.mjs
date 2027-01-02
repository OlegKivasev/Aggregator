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
const empShopSeller = randomUUID();
const empDirector = randomUUID();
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
  const bShop = balanceOf(empShopSeller, 8700);
  const bDir = balanceOf(empDirector, 50000);

  const employees = [
    {
      id: empMech1,
      name: "Иванов Алексей",
      category: "mechanic",
      payModel: "percent",
      position: "Автомеханик",
      hourlyRate: 0,
      monthlySalary: 0,
      workedHours: 0,
      workedDaysCount: 0,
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
      id: empDirector,
      name: "Кивасёв Олег Владимирович",
      category: "management",
      payModel: "fixed",
      position: "Директор",
      hourlyRate: 0,
      monthlySalary: 50000,
      workedHours: 0,
      workedDaysCount: 0,
      rank: 2,
      liveClients: 0,
      workOrdersCount: 0,
      worksCount: 0,
      worksTotal: 0,
      salaryAmount: 50000,
      companyAmount: 0,
      salaryPercent: 0,
      companyPercent: 0,
      ...bDir,
    },
    {
      id: empMech2,
      name: "Петров Дмитрий",
      category: "mechanic",
      payModel: "percent",
      position: "Автомеханик",
      hourlyRate: 0,
      monthlySalary: 0,
      workedHours: 0,
      workedDaysCount: 0,
      rank: 3,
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
      id: empShopSeller,
      name: "Слепышева Елена Сергеевна",
      category: "shop",
      payModel: "hourly",
      position: "Продавец",
      hourlyRate: 300,
      monthlySalary: 0,
      workedHours: 29,
      workedDaysCount: 3,
      rank: 4,
      liveClients: 0,
      workOrdersCount: 0,
      worksCount: 0,
      worksTotal: 0,
      salaryAmount: 8700,
      companyAmount: 0,
      salaryPercent: 0,
      companyPercent: 0,
      ...bShop,
    },
    {
      id: empMechZero,
      name: "Сидоров Павел",
      category: "mechanic",
      payModel: "percent",
      position: "Стажёр",
      hireDate: "2027-01-01",
      beforeHire: to < "2027-01-01",
      hourlyRate: 0,
      monthlySalary: 0,
      workedHours: 0,
      workedDaysCount: 0,
      rank: 5,
      liveClients: 0,
      workOrdersCount: 0,
      worksCount: 0,
      worksTotal: 0,
      salaryAmount: to < "2027-01-01" ? 12000 : 0,
      companyAmount: 0,
      salaryPercent: 60,
      companyPercent: 40,
      ...b3,
      ...(to < "2027-01-01" ? { availableAmount: 0, overpaymentAmount: 0 } : {}),
    },
  ];
  return {
    view: "salaryRanking",
    from,
    to,
    clientType,
    summary: {
      employeesCount: employees.length,
      activeEmployeesCount: 4,
      liveClients: employees[0].liveClients + employees[2].liveClients - 1,
      workOrdersCount: employees[0].workOrdersCount + employees[2].workOrdersCount,
      worksCount: employees[0].worksCount + employees[2].worksCount,
      worksTotal: works1 + works2,
      salaryAmount: sal1 + sal2 + 8700 + 50000,
      companyAmount: comp1 + comp2,
      salaryPercent: 60,
      companyPercent: 40,
      previousOverpayment: 0,
      paidAmount: b1.paidAmount + b2.paidAmount + b3.paidAmount + bShop.paidAmount + bDir.paidAmount,
      availableAmount: b1.availableAmount + b2.availableAmount + b3.availableAmount + bShop.availableAmount + bDir.availableAmount,
      overpaymentAmount: b1.overpaymentAmount + b2.overpaymentAmount + b3.overpaymentAmount + bShop.overpaymentAmount + bDir.overpaymentAmount,
    },
    employees,
  };
}

function salaryDetailsFixture(employeeId, from, to, clientType, payoutsByEmployee = new Map()) {
  const payouts = [...(payoutsByEmployee.get(employeeId) || [])];
  const paidAmount = payouts.reduce((s, p) => s + p.amount, 0);

  if (employeeId === empShopSeller) {
    const salaryAmount = 8700;
    const net = salaryAmount - paidAmount;
    return {
      view: "salaryDetails",
      from,
      to,
      clientType,
      employee: {
        id: empShopSeller,
        name: "Слепышева Елена Сергеевна",
        category: "shop",
        payModel: "hourly",
        position: "Продавец",
        hourlyRate: 300,
        monthlySalary: 0,
        workedHours: 29,
        workedDaysCount: 3,
        organizationName: "ООО «Автосервис»",
        organizationInn: "6315000001",
        liveClients: 0,
        workOrdersCount: 0,
        worksCount: 0,
        worksTotal: 0,
        salaryAmount,
        companyAmount: 0,
        salaryPercent: 0,
        companyPercent: 0,
        previousOverpayment: 0,
        paidAmount,
        availableAmount: net > 0 ? net : 0,
        overpaymentAmount: net < 0 ? -net : 0,
      },
      items: [],
      clients: [],
      workedDays: [
        {
          documentId: randomUUID(),
          documentNumber: "000015",
          reportDate: "2026-12-05",
          weekdayName: "Суббота",
          startTime: "09:00",
          endTime: "18:00",
          hours: 9,
          hoursText: "9",
          hourlyRate: 300,
          amount: 2700,
        },
        {
          documentId: randomUUID(),
          documentNumber: "000014",
          reportDate: "2026-12-04",
          weekdayName: "Пятница",
          startTime: "08:00",
          endTime: "18:00",
          hours: 10,
          hoursText: "10",
          hourlyRate: 300,
          amount: 3000,
        },
        {
          documentId: randomUUID(),
          documentNumber: "000013",
          reportDate: "2026-12-03",
          weekdayName: "Четверг",
          startTime: "08:00",
          endTime: "18:00",
          hours: 10,
          hoursText: "10",
          hourlyRate: 300,
          amount: 3000,
        },
      ],
      payouts,
    };
  }

  if (employeeId === empDirector) {
    const salaryAmount = 50000;
    const net = salaryAmount - paidAmount;
    return {
      view: "salaryDetails",
      from,
      to,
      clientType,
      employee: {
        id: empDirector,
        name: "Кивасёв Олег Владимирович",
        category: "management",
        payModel: "fixed",
        position: "Директор",
        hourlyRate: 0,
        monthlySalary: 50000,
        workedHours: 0,
        workedDaysCount: 0,
        organizationName: "ООО «Автосервис»",
        organizationInn: "6315000001",
        liveClients: 0,
        workOrdersCount: 0,
        worksCount: 0,
        worksTotal: 0,
        salaryAmount,
        companyAmount: 0,
        salaryPercent: 0,
        companyPercent: 0,
        previousOverpayment: 0,
        paidAmount,
        availableAmount: net > 0 ? net : 0,
        overpaymentAmount: net < 0 ? -net : 0,
      },
      items: [],
      clients: [],
      workedDays: [],
      payouts,
    };
  }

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
  const net = salaryAmount - paidAmount;
  return {
    view: "salaryDetails",
    from,
    to,
    clientType,
    employee: {
      id: employeeId,
      name: employeeId === empMech2 ? "Петров Дмитрий" : "Иванов Алексей",
      category: "mechanic",
      payModel: "percent",
      position: "Автомеханик",
      hourlyRate: 0,
      monthlySalary: 0,
      workedHours: 0,
      workedDaysCount: 0,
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

    const initialPoll = await fetch(`${origin}${integration}/requests?stock=57&waitSeconds=0`, { headers: workerHeaders });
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
          const poll = await fetch(`${origin}${integration}/requests?stock=57&waitSeconds=1`, { headers: workerHeaders });
          if (!poll.ok) break;
          const { request: job } = await poll.json();
          if (!job?.options?.personnel) continue;
          // 1C worker parses job JSON with ПрочитатьJSON(Чтение) (Structure mode): every JSON object key must be a valid 1C identifier.
          const assert1CStructKeys = (val, path = "options") => {
            if (Array.isArray(val)) {
              val.forEach((item, i) => assert1CStructKeys(item, `${path}[${i}]`));
            } else if (val && typeof val === "object") {
              for (const [k, v] of Object.entries(val)) {
                assert.match(k, /^[A-Za-zА-Яа-яЁё_][A-Za-zА-Яа-яЁё0-9_]*$/, `Invalid 1C Structure key ${JSON.stringify(k)} at ${path}`);
                assert1CStructKeys(v, `${path}.${k}`);
              }
            }
          };
          assert1CStructKeys(job.options);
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
              employee: {
                id: det.employee.id,
                name: det.employee.name,
                position: det.employee.position,
                category: det.employee.category,
                payModel: det.employee.payModel,
                hourlyRate: det.employee.hourlyRate,
                monthlySalary: det.employee.monthlySalary,
                workedHours: det.employee.workedHours,
                workedDaysCount: det.employee.workedDaysCount,
              },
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
            const empNames = {
              [empMech1]: ["Иванов Алексей", "Автомеханик"],
              [empMech2]: ["Петров Дмитрий", "Автомеханик"],
              [empShopSeller]: ["Слепышева Елена Сергеевна", "Продавец"],
              [empDirector]: ["Кивасёв Олег Владимирович", "Директор"],
            };
            for (const [eid, list] of payoutsByEmployee.entries()) {
              const [ename, epos] = empNames[eid] || ["Сотрудник", "Сотрудник"];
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
                  employeePosition: epos,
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
            const allocs = Array.isArray(req.allocations) && req.allocations.length
              ? req.allocations
              : [{ cashDeskId: req.cashDeskId, amount: req.amount }];
            const createdPayouts = [];
            const receiptAllocations = [];
            const list = payoutsByEmployee.get(req.employeeId) || [];
            let totalCreated = 0;
            for (const alloc of allocs) {
              const desk = cashDesks.find((d) => d.id === alloc.cashDeskId) || cashDesks[0];
              desk.balance = Math.round((desk.balance - alloc.amount) * 100) / 100;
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
                amount: alloc.amount,
                reason: "Выплата заработной платы",
                comment: req.comment || "",
              };
              list.unshift(payoutItem);
              createdPayouts.push(payoutItem);
              receiptAllocations.push({ cashDeskId: desk.id, cashDeskName: desk.name, documentNumber: docNum, amount: alloc.amount });
              totalCreated = Math.round((totalCreated + alloc.amount) * 100) / 100;
            }
            payoutsByEmployee.set(req.employeeId, list);
            const detAfter = salaryDetailsFixture(req.employeeId, req.from, req.to, "all", payoutsByEmployee);
            const combinedDocNum = createdPayouts.map((p) => p.documentNumber).join(", ");
            const combinedDesks = createdPayouts.map((p) => p.cashDeskName).join(", ");
            result = {
              view: "createSalaryPayout",
              payout: createdPayouts[0],
              payouts: createdPayouts,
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
                documentNumber: combinedDocNum,
                documentDate: createdPayouts[0].date,
                organizationName: "ООО «Автосервис»",
                organizationInn: "6315000001",
                cashDeskName: combinedDesks,
                employeeName: detAfter.employee.name,
                employeePosition: detAfter.employee.position,
                payModel: detAfter.employee.payModel,
                hourlyRate: detAfter.employee.hourlyRate,
                monthlySalary: detAfter.employee.monthlySalary,
                workedHours: detAfter.employee.workedHours,
                workedDaysCount: detAfter.employee.workedDaysCount,
                periodFrom: req.from,
                periodTo: req.to,
                periodMonth: req.periodMonth,
                worksTotal: detAfter.employee.worksTotal,
                salaryAmount: detAfter.employee.salaryAmount,
                companyAmount: detAfter.employee.companyAmount,
                previousOverpayment: detAfter.employee.previousOverpayment,
                paidBefore: detBefore.employee.paidAmount,
                amount: totalCreated,
                availableAfter: detAfter.employee.availableAmount,
                overpaymentAfter: detAfter.employee.overpaymentAmount,
                issuerName: req.issuerName || "Администратор",
                reason: createdPayouts[0].reason,
                comment: createdPayouts[0].comment,
                allocations: receiptAllocations,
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
    // Select employee row -> "Листок работ" button appears in toolbar and opens printable A4 preview (0 network requests)
    await page.locator(`#employees-function tr[data-row-id="${empMech1}"]`).click();
    await page.locator("#employees-worksheet-btn").waitFor({ state: "visible" });
    await page.locator("#employees-worksheet-btn").click();
    const wsDialog = page.locator("#employee-worksheet-dialog");
    await wsDialog.waitFor({ state: "visible" });
    const wsFrame = page.frameLocator("#employee-worksheet-preview-frame");
    await wsFrame.locator(".work-table").waitFor({ state: "visible" });
    const wsText = await wsFrame.locator("body").innerText();
    assert.match(wsText, /Иванов Алексей/);
    assert.match(wsText, /Дата/);
    assert.match(wsText, /Автомобиль/);
    assert.match(wsText, /Выполненные работы/);
    assert.match(wsText, /Сумма/);
    assert.match(wsText, /Подпись старшего механика/);
    assert.match(wsText, /Подпись продавца/);
    await page.locator("#employee-worksheet-close-btn").click();
    await wsDialog.waitFor({ state: "hidden" });
    await page.locator("#employees-search").fill("");
    assert.equal(personnelRequests.length, reqsBeforeExpand);

    // 2. Open "Компания" -> "Заработная плата"
    await companySection.click();
    await page.locator('#dw-flyout-grid [data-dw-catalog-id="fn:salary"]').click();

    const salRows = page.locator("#salary-ranking-body tr");
    await salRows.first().waitFor({ state: "visible" });
    assert.equal(await salRows.count(), 5, "Default 'Все' displays all 5 employed staff (3 mechanics + 1 shop + 1 management)");
    assert.equal(await page.locator('[data-salary-preset="first-half"], [data-salary-preset="second-half"], [data-salary-detail-preset="first-half"], [data-salary-detail-preset="second-half"]').count(), 0, "Half-month presets removed");
    assert.equal(await page.locator('[data-salary-preset]').count(), 4, "4 main period presets: current-month, prev-month, quarter, year");

    // Verify "Месяц ▾" quick month picker (pick October 2026 -> updates dates, button label, and shows gray beforeHire row)
    await page.locator("#salary-month-picker-btn").click();
    await page.locator("#salary-month-picker-popover").waitFor({ state: "visible" });
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-month-picker.png") });
    }
    await page.locator('#salary-month-picker-popover .salary-month-picker__nav[aria-label="Предыдущий год"]').click();
    await page.locator('#salary-month-picker-popover [data-month-index="9"]').click();
    assert.equal(await page.locator("#salary-date-from").inputValue(), "2026-10-01");
    assert.equal(await page.locator("#salary-date-to").inputValue(), "2026-10-31");
    assert.match(await page.locator("#salary-month-picker-label").innerText(), /Октябрь 2026/);
    await page.locator(`#salary-ranking-body tr[data-employee-id="${empMechZero}"].salary-row--before-hire`).waitFor({ state: "visible" });
    assert.match(await page.locator(`#salary-ranking-body tr[data-employee-id="${empMechZero}"]`).innerText(), /до приёма/);
    assert.match(await page.locator(`#salary-ranking-body tr[data-employee-id="${empMechZero}"]`).innerText(), /принят с 01\.01\.2027/);
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-before-hire-gray.png") });
    }
    // Switch back to current month
    await page.locator('[data-salary-preset="current-month"]').click();
    await page.waitForFunction(() => document.querySelector("#salary-month-picker-label")?.textContent === "Месяц");

    // Verify category switcher makes 0 extra network requests and updates rows/headers cleanly
    const reqsBeforeCategorySwitch = personnelRequests.length;
    await page.locator('[data-salary-category="shop"]').click();
    assert.equal(await salRows.count(), 1, "Shop filter shows 1 hourly shop employee");
    assert.match(await salRows.first().innerText(), /Слепышева Елена Сергеевна/);
    assert.match(await salRows.first().innerText(), /29\s?ч/);
    assert.match(await salRows.first().innerText(), /300\s?₽\/ч/);
    assert.match(await salRows.first().innerText(), /8\s?700/);
    assert.equal(await page.locator("#salary-client-type-group").isHidden(), true, "Client type filter hidden for Shop");

    await page.locator('[data-salary-category="management"]').click();
    assert.equal(await salRows.count(), 1, "Management filter shows 1 fixed-salary director");
    assert.match(await salRows.first().innerText(), /Кивасёв Олег Владимирович/);
    assert.match(await salRows.first().innerText(), /50\s?000/);
    assert.equal(await page.locator("#salary-client-type-group").isHidden(), true, "Client type filter hidden for Management");

    await page.locator('[data-salary-category="mechanic"]').click();
    assert.equal(await salRows.count(), 3, "Mechanic filter shows 3 mechanics including 0 ₽");
    assert.equal(await page.locator("#salary-client-type-group").isHidden(), false, "Client type filter visible for Mechanics");

    await page.locator('[data-salary-category="all"]').click();
    assert.equal(await salRows.count(), 5);
    assert.equal(personnelRequests.length, reqsBeforeCategorySwitch, "Switching salary categories makes 0 network requests");

    // Verify 0 ₽ mechanic is visible
    const zeroRowText = await salRows.nth(4).innerText();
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

    // Open printable Employee Work Sheet directly from employee modal (0 extra requests) + toggle 2-page mode
    await page.locator("#salary-worksheet-print-btn").click();
    await wsDialog.waitFor({ state: "visible" });
    await wsFrame.locator(".work-table").waitFor({ state: "visible" });
    assert.match(await wsFrame.locator("body").innerText(), /Иванов Алексей/);
    assert.equal(await wsFrame.locator(".sheet-page").count(), 1);
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "employee-worksheet-preview.png") });
    }
    await page.locator("#employee-worksheet-double-sided").check();
    await wsFrame.locator(".sheet-page").nth(1).waitFor({ state: "visible" });
    assert.equal(await wsFrame.locator(".sheet-page").count(), 2);
    await page.locator("#employee-worksheet-close-btn").click();
    await wsDialog.waitFor({ state: "hidden" });
    assert.equal(personnelRequests.length, reqsBeforeDetail + 1);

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

    // Switch back to "Начисления" tab, verify Shop employee (payouts + workedDays) & Multi-cash-desk split payout (5000 + 100)
    await page.locator('[data-salary-view="accruals"]').click();
    await salRows.first().waitFor({ state: "visible" });

    // 6. Open Shop employee -> opens directly on "Выплаты", hides Works/WorkOrders/Clients, shows "Отработанные дни"
    await page.locator(`#salary-ranking-body tr[data-employee-id="${empShopSeller}"] .personnel-employee-name`).click();
    await salDialog.waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const tab = document.querySelector('[data-salary-detail-tab="workedDays"]');
      return tab && !tab.hidden && tab.textContent && tab.textContent.includes("(3)");
    });
    assert.equal(await page.locator('[data-salary-detail-tab="works"]').isHidden(), true, "Shop employee hides Works tab");
    assert.equal(await page.locator('[data-salary-detail-tab="workOrders"]').isHidden(), true, "Shop employee hides WorkOrders tab");
    assert.equal(await page.locator('[data-salary-detail-tab="clients"]').isHidden(), true, "Shop employee hides Clients tab");
    assert.equal(await page.locator("#salary-detail-client-type-group").isHidden(), true, "Shop employee hides clientType filter");
    assert.equal(await page.locator('[data-salary-detail-tab="payouts"]').getAttribute("aria-selected"), "true", "Shop employee opens on Payouts tab");

    // Switch to "Отработанные дни" tab and verify daily reports breakdown
    await page.locator('[data-salary-detail-tab="workedDays"]').click();
    const workedDaysRows = page.locator("#salary-detail-worked-days-rows tr");
    await workedDaysRows.first().waitFor({ state: "visible" });
    assert.equal(await workedDaysRows.count(), 3);
    assert.match(await workedDaysRows.first().innerText(), /05\.12\.2026/);
    assert.match(await workedDaysRows.first().innerText(), /09:00 — 18:00/);
    assert.match(await workedDaysRows.first().innerText(), /2\s?700/);
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-shop-worked-days.png") });
    }

    // 7. Multi-cash-desk split payout in ONE window: 5 000 ₽ from Касса основная + 100 ₽ from Сейф директора = 5 100 ₽
    await page.locator("#salary-payout-open-btn").click();
    await payoutDialog.waitFor({ state: "visible" });
    await page.locator("#salary-payout-amount").waitFor({ state: "visible" });
    assert.equal(await page.locator("#salary-payout-amount").inputValue(), "8700");
    await page.locator("#salary-payout-amount").fill("5000");

    // Add second cash desk row -> auto-selects "Сейф директора" and prefills remaining 3700 -> change to 100
    await page.locator("#salary-payout-add-desk").click();
    const allocRows = payoutDialog.locator(".salary-payout-alloc-row");
    assert.equal(await allocRows.count(), 2);
    assert.equal(await payoutDialog.locator("#salary-payout-add-desk").isDisabled(), true, "Disabled once all 2 cash desks are added");
    const secondAmtInput = allocRows.nth(1).locator('input[type="number"]');
    assert.equal(await secondAmtInput.inputValue(), "3700");
    await secondAmtInput.fill("100");
    await page.locator("#salary-payout-total-bar").waitFor({ state: "visible" });
    assert.match(await page.locator("#salary-payout-total-bar").innerText(), /Итого к выдаче \(2 кассы\)/);
    assert.match(await page.locator("#salary-payout-total-amount").innerText(), /5\s?100/);

    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-payout-multi-desk.png") });
    }

    // Submit multi-cash-desk payout -> posts 2 RKOs and opens ONE combined A4 receipt for 5 100 ₽
    await page.locator("#salary-payout-submit").click();
    await receiptDialog.waitFor({ state: "visible" });
    await receiptFrame.locator(".copy").first().waitFor({ state: "visible" });
    const multiReceiptText = await receiptFrame.locator("body").innerText();
    assert.match(multiReceiptText, /РКО-000126, РКО-000127/);
    assert.match(multiReceiptText, /Слепышева Елена Сергеевна/);
    assert.match(multiReceiptText, /почасовая оплата: 29 ч × 300,00\s?₽\/ч/);
    assert.match(multiReceiptText, /Касса основная.*РКО-000126/);
    assert.match(multiReceiptText, /Сейф директора.*РКО-000127/);
    assert.match(multiReceiptText, /5\s?100,00\s?₽/);
    assert.match(multiReceiptText, /Пять тысяч сто рублей 00 копеек/);
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-receipt-multi-desk.png") });
    }
    await page.locator("#salary-receipt-close-btn").click();
    await receiptDialog.waitFor({ state: "hidden" });

    // Close Shop employee modal and open Director (fixed monthly salary 50 000 ₽) -> ONLY "Выплаты" tab visible
    // First test Official ("white") salary setting on Shop employee: set 4 000 ₽ white -> 8 700 total = 4 000 white + 4 700 cash; paid 5 100 -> -400 advance!
    await page.locator("#salary-official-edit-btn").click();
    await page.locator("#salary-official-popover").waitFor({ state: "visible" });
    await page.locator("#salary-official-input").fill("4000");
    await page.locator("#salary-official-save-btn").click();
    await page.waitForFunction(() => {
      const btn = document.querySelector("#salary-official-edit-btn");
      return btn && btn.textContent && btn.textContent.includes("4") && btn.classList.contains("has-value");
    });
    await page.waitForFunction(() => {
      const summary = document.querySelector("#salary-dialog-summary")?.textContent || "";
      return summary.includes("белыми") && summary.includes("400");
    });
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-shop-official-modal.png") });
    }

    await page.locator("#salary-dialog-close").click();
    await salDialog.waitFor({ state: "hidden" });

    // Verify Shop row in main list now displays white/cash breakdown and -400 advance, and ledger shows "Белыми 4 000 ₽"
    await page.waitForFunction((id) => {
      const row = document.querySelector(`#salary-ranking-body tr[data-employee-id="${id}"]`);
      return row && row.textContent && row.textContent.includes("белыми") && row.textContent.includes("400");
    }, empShopSeller);
    assert.equal(await page.locator("#salary-total-official-wrap").isHidden(), false, "Ledger shows Белыми subtotal");
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-desktop-with-official.png") });
    }

    await page.locator(`#salary-ranking-body tr[data-employee-id="${empDirector}"] .personnel-employee-name`).click();
    await salDialog.waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const summary = document.querySelector("#salary-dialog-summary")?.textContent || "";
      return summary.includes("50") && summary.includes("окладу");
    });
    assert.equal(await page.locator('[data-salary-detail-tab="works"]').isHidden(), true, "Director hides Works tab");
    assert.equal(await page.locator('[data-salary-detail-tab="workOrders"]').isHidden(), true, "Director hides WorkOrders tab");
    assert.equal(await page.locator('[data-salary-detail-tab="clients"]').isHidden(), true, "Director hides Clients tab");
    assert.equal(await page.locator('[data-salary-detail-tab="workedDays"]').isHidden(), true, "Director hides WorkedDays tab");
    assert.equal(await page.locator('[data-salary-detail-tab="payouts"]').getAttribute("aria-selected"), "true", "Director shows ONLY Payouts tab");
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-director-modal.png") });
    }
    await page.locator("#salary-dialog-close").click();
    await salDialog.waitFor({ state: "hidden" });

    // Check desktop & mobile (390px) overflow on Salary
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    if (process.env.COMPANY_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.COMPANY_SCREENSHOT_DIR, "salary-mobile.png"), fullPage: true });
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, "No mobile overflow on Salary");
    const mobileBtnClipped = await page.evaluate(() => {
      return [...document.querySelectorAll("#salary-function .personnel-controls__right .personnel-segmented__btn")]
        .filter((b) => !b.closest("[hidden]"))
        .map((b) => ({ text: b.textContent?.trim() || "", clipped: b.scrollWidth > b.clientWidth + 1 }))
        .filter((x) => x.clipped);
    });
    assert.deepEqual(mobileBtnClipped, [], `Mobile salary toolbar buttons clipped: ${JSON.stringify(mobileBtnClipped)}`);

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
