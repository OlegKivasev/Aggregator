import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import {
  applyOfficialSalaryOverlay,
  parseCreateSalaryPayoutRequest,
  parsePersonnelRequest,
  parsePersonnelResult,
  parseSalaryOfficialUpdateRequest,
  validatePersonnelResponse,
} from "../src/backend/personnel/personnel-contract.ts";
import {
  amountToWordsRu,
  buildManualPayoutReceipt,
  buildSalaryReceiptHtml,
  formatMonthLabelRu,
} from "../src/frontend/salary-receipt-print.js";
import { buildEmployeeWorkSheetHtml } from "../src/frontend/salary-work-sheet-print.js";
import { stockRequiredVersion } from "../src/backend/nomenclature/stock-requests.ts";

const integration = "/api/integration/1c/nomenclature";
const basePath = "/api/personnel/gross-profit";
const password = "test-password";

const json = (value, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(value),
});

test("personnel contracts validate requests, versions, and 1C responses strictly", () => {
  const empId = randomUUID();
  const productId = randomUUID();

  assert.deepEqual(
    parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31" })),
    { view: "grossProfitRanking", from: "2026-12-01", to: "2026-12-31", clientType: "all" },
  );
  assert.deepEqual(
    parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31", clientType: "legal" })),
    { view: "grossProfitRanking", from: "2026-12-01", to: "2026-12-31", clientType: "legal" },
  );
  assert.deepEqual(
    parsePersonnelRequest(`${basePath}/employees/${empId}`, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31", clientType: "individual" })),
    { view: "grossProfitDetails", employeeId: empId, from: "2026-12-01", to: "2026-12-31", clientType: "individual" },
  );
  assert.deepEqual(
    parsePersonnelRequest(`${basePath}/employees/unassigned`, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31" })),
    { view: "grossProfitDetails", employeeId: "unassigned", from: "2026-12-01", to: "2026-12-31", clientType: "all" },
  );

  // Rejections
  assert.throws(() => parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-12-31", to: "2026-12-01" })));
  assert.throws(() => parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-02-30", to: "2026-03-01" })));
  assert.throws(() => parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31", clientType: "vip" })));
  assert.throws(() => parsePersonnelRequest(basePath, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31", extra: "1" })));
  assert.throws(() => parsePersonnelRequest(`${basePath}/employees/not-a-uuid`, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31" })));

  // Worker version requirement
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, {
      availability: "all",
      priceType: null,
      personnel: { view: "grossProfitRanking", from: "2026-12-01", to: "2026-12-31", clientType: "all" },
    }),
    26,
  );

  // Result parsing & response matching
  const ranking = parsePersonnelResult({
    view: "grossProfitRanking",
    from: "2026-12-01",
    to: "2026-12-31",
    clientType: "all",
    summary: {
      employeesCount: 1,
      liveClients: 12,
      soldQuantity: 45,
      retailAmount: 120000,
      purchaseAmount: 78000,
      grossProfit: 42000,
      marginPercent: 35,
    },
    employees: [
      {
        id: empId,
        name: "Иванов Алексей",
        rank: 1,
        liveClients: 12,
        soldQuantity: 45,
        retailAmount: 120000,
        purchaseAmount: 78000,
        grossProfit: 42000,
        marginPercent: 35,
      },
    ],
  });
  validatePersonnelResponse({ view: "grossProfitRanking", from: "2026-12-01", to: "2026-12-31", clientType: "all" }, ranking);
  assert.throws(() => validatePersonnelResponse(
    { view: "grossProfitRanking", from: "2026-12-01", to: "2026-12-31", clientType: "legal" },
    ranking,
  ));

  const details = parsePersonnelResult({
    view: "grossProfitDetails",
    from: "2026-12-01",
    to: "2026-12-31",
    clientType: "all",
    employee: {
      id: empId,
      name: "Иванов Алексей",
      liveClients: 12,
      soldQuantity: 45,
      retailAmount: 120000,
      purchaseAmount: 78000,
      grossProfit: 42000,
      marginPercent: 35,
    },
    items: [
      {
        date: "2026-12-04T11:30:00",
        documentName: "Заказ покупателя 000101 от 04.12.2026",
        documentKind: "order",
        clientName: "Смирнов Олег",
        clientType: "individual",
        productId,
        productName: "Фильтр масляный | MANN",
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
    ],
  });
  const clientId1 = randomUUID();
  const detailsWithClients = parsePersonnelResult({
    view: "grossProfitDetails",
    from: "2026-12-01",
    to: "2026-12-31",
    clientType: "all",
    employee: {
      id: empId,
      name: "Иванов Алексей",
      liveClients: 1,
      soldQuantity: 2,
      retailAmount: 2500,
      purchaseAmount: 1600,
      grossProfit: 900,
      marginPercent: 36,
    },
    items: [
      {
        date: "2026-12-04T11:30:00",
        documentName: "Заказ-наряд 000101 от 04.12.2026",
        documentKind: "workOrder",
        paymentMode: "card",
        clientName: "Lada Niva 2121 | А021УО163",
        clientType: "individual",
        productId,
        productName: "Фильтр масляный | MANN",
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
    ],
    clients: [
      {
        id: clientId1,
        name: "Lada Niva 2121 | А021УО163",
        clientType: "individual",
        brand: "Lada",
        model: "Niva 2121",
        plate: "А021УО163",
        phone: "+7 (999) 123-45-67",
      },
    ],
  });
  assert.equal(detailsWithClients.view, "grossProfitDetails");
  assert.equal(detailsWithClients.items[0]?.paymentMode, "card");
  assert.equal(detailsWithClients.clients?.length, 1);
  assert.equal(detailsWithClients.clients?.[0]?.plate, "А021УО163");
  assert.equal(detailsWithClients.clients?.[0]?.phone, "+7 (999) 123-45-67");

  // Duplicate client IDs rejected
  assert.throws(() => parsePersonnelResult({
    view: "grossProfitDetails",
    from: "2026-12-01",
    to: "2026-12-31",
    clientType: "all",
    employee: {
      id: empId,
      name: "Иванов Алексей",
      liveClients: 1,
      soldQuantity: 0,
      retailAmount: 0,
      purchaseAmount: 0,
      grossProfit: 0,
      marginPercent: 0,
    },
    items: [],
    clients: [
      { id: clientId1, name: "A", clientType: "individual", brand: "Lada", model: "Granta", plate: "А001АА163", phone: "" },
      { id: clientId1, name: "B", clientType: "individual", brand: "Kia", model: "Rio", plate: "В002ВВ163", phone: "" },
    ],
  }));

  validatePersonnelResponse(
    { view: "grossProfitDetails", employeeId: empId, from: "2026-12-01", to: "2026-12-31", clientType: "all" },
    details,
  );
  assert.throws(() => validatePersonnelResponse(
    { view: "grossProfitDetails", employeeId: randomUUID(), from: "2026-12-01", to: "2026-12-31", clientType: "all" },
    details,
  ));

  // New Company views: employees, salaryRanking, salaryDetails (worker v50)
  const groupId = randomUUID();
  const docId = randomUUID();
  assert.deepEqual(parsePersonnelRequest("/api/personnel/employees", new URLSearchParams()), { view: "employees" });
  assert.throws(() => parsePersonnelRequest("/api/personnel/employees", new URLSearchParams({ extra: "1" })));
  assert.deepEqual(
    parsePersonnelRequest("/api/personnel/salary", new URLSearchParams({ from: "2026-12-01", to: "2026-12-31" })),
    { view: "salaryRanking", from: "2026-12-01", to: "2026-12-31", clientType: "all" },
  );
  assert.deepEqual(
    parsePersonnelRequest(`/api/personnel/salary/employees/${empId}`, new URLSearchParams({ from: "2026-12-01", to: "2026-12-31", clientType: "legal" })),
    { view: "salaryDetails", employeeId: empId, from: "2026-12-01", to: "2026-12-31", clientType: "legal" },
  );
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, { availability: "all", priceType: null, personnel: { view: "employees" } }),
    50,
  );
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, {
      availability: "all",
      priceType: null,
      personnel: { view: "salaryRanking", from: "2026-12-01", to: "2026-12-31", clientType: "all" },
    }),
    50,
  );

  const employeesRes = parsePersonnelResult({
    view: "employees",
    items: [
      {
        id: groupId,
        parentId: "",
        isGroup: true,
        code: "00001",
        name: "Автомеханики",
        deletionMark: false,
        invalid: false,
        inArchive: false,
        isMainResponsible: false,
        salary: null,
        salaryCurrency: "",
        position: "",
        hireDate: "",
        dismissDate: "",
        department: "",
        organization: "",
      },
      {
        id: empId,
        parentId: groupId,
        isGroup: false,
        code: "00002",
        name: "Иванов Алексей",
        deletionMark: false,
        invalid: false,
        inArchive: false,
        isMainResponsible: true,
        salary: 45000,
        salaryCurrency: "руб.",
        position: "Автомеханик",
        hireDate: "2025-05-01",
        dismissDate: "",
        department: "Сервис",
        organization: "ООО Автосервис",
      },
    ],
  });
  validatePersonnelResponse({ view: "employees" }, employeesRes);

  const salaryRanking = parsePersonnelResult({
    view: "salaryRanking",
    from: "2026-12-01",
    to: "2026-12-31",
    clientType: "all",
    summary: {
      employeesCount: 2,
      activeEmployeesCount: 1,
      liveClients: 5,
      workOrdersCount: 6,
      worksCount: 12,
      worksTotal: 100000,
      salaryAmount: 60000,
      companyAmount: 40000,
      salaryPercent: 60,
      companyPercent: 40,
    },
    employees: [
      {
        id: empId,
        name: "Иванов Алексей",
        rank: 1,
        liveClients: 5,
        workOrdersCount: 6,
        worksCount: 12,
        worksTotal: 100000,
        salaryAmount: 60000,
        companyAmount: 40000,
        salaryPercent: 60,
        companyPercent: 40,
      },
      {
        id: randomUUID(),
        name: "Новичок Петр",
        rank: 2,
        liveClients: 0,
        workOrdersCount: 0,
        worksCount: 0,
        worksTotal: 0,
        salaryAmount: 0,
        companyAmount: 0,
        salaryPercent: 60,
        companyPercent: 40,
      },
    ],
  });
  validatePersonnelResponse({ view: "salaryRanking", from: "2026-12-01", to: "2026-12-31", clientType: "all" }, salaryRanking);

  const salaryDetails = parsePersonnelResult({
    view: "salaryDetails",
    from: "2026-12-01",
    to: "2026-12-31",
    clientType: "all",
    employee: {
      id: empId,
      name: "Иванов Алексей",
      liveClients: 1,
      workOrdersCount: 1,
      worksCount: 1,
      worksTotal: 5000,
      salaryAmount: 3000,
      companyAmount: 2000,
      salaryPercent: 60,
      companyPercent: 40,
    },
    items: [
      {
        date: "2026-12-10T15:00:00",
        documentId: docId,
        documentName: "Заказ-наряд 000210 от 10.12.2026",
        paymentMode: "card",
        clientName: "Toyota Camry | А123ВС163",
        clientType: "individual",
        workId: productId,
        workName: "Замена ремня ГРМ",
        quantity: 1,
        documentAmount: 5250,
        workAmount: 5000,
        salaryAmount: 3000,
        companyAmount: 2000,
      },
    ],
    clients: [
      {
        id: clientId1,
        name: "Toyota Camry | А123ВС163",
        clientType: "individual",
        brand: "Toyota",
        model: "Camry",
        plate: "А123ВС163",
        phone: "+7 (927) 111-22-33",
      },
    ],
  });
  validatePersonnelResponse(
    { view: "salaryDetails", employeeId: empId, from: "2026-12-01", to: "2026-12-31", clientType: "all" },
    salaryDetails,
  );
  assert.throws(() => validatePersonnelResponse(
    { view: "salaryDetails", employeeId: randomUUID(), from: "2026-12-01", to: "2026-12-31", clientType: "all" },
    salaryDetails,
  ));

  // Salary payout context & creation contracts (worker v51)
  const cashDeskId = randomUUID();
  const payoutDocId = randomUUID();
  const payoutCtxReq = parsePersonnelRequest(
    `/api/personnel/salary/employees/${empId}/payout-context`,
    new URLSearchParams({ from: "2026-12-01", to: "2026-12-31" }),
  );
  assert.deepEqual(payoutCtxReq, {
    view: "salaryPayoutContext",
    employeeId: empId,
    from: "2026-12-01",
    to: "2026-12-31",
  });
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, { availability: "all", priceType: null, personnel: payoutCtxReq }),
    51,
  );

  const createPayoutReq = parseCreateSalaryPayoutRequest(
    `/api/personnel/salary/employees/${empId}/payout`,
    {
      cashDeskId,
      amount: 80000,
      periodMonth: "2026-12-01",
      from: "2026-12-01",
      to: "2026-12-31",
      comment: "Выплата с авансом",
    },
    "Администратор",
  );
  assert.deepEqual(createPayoutReq, {
    view: "createSalaryPayout",
    employeeId: empId,
    cashDeskId,
    amount: 80000,
    periodMonth: "2026-12-01",
    from: "2026-12-01",
    to: "2026-12-31",
    comment: "Выплата с авансом",
    issuerName: "Администратор",
  });
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, { availability: "all", priceType: null, personnel: createPayoutReq }),
    51,
  );
  assert.throws(() => parseCreateSalaryPayoutRequest(
    `/api/personnel/salary/employees/${empId}/payout`,
    { cashDeskId, amount: 0, periodMonth: "2026-12-01", from: "2026-12-01", to: "2026-12-31" },
    "Администратор",
  ));

  const payoutCtxRes = parsePersonnelResult({
    view: "salaryPayoutContext",
    from: "2026-12-01",
    to: "2026-12-31",
    defaultPeriodMonth: "2026-12-01",
    defaultCashDeskId: cashDeskId,
    organization: { id: randomUUID(), name: "ООО Автосервис", inn: "6315000001" },
    employee: { id: empId, name: "Иванов Алексей", position: "Автомеханик" },
    balance: {
      worksTotal: 120000,
      salaryAmount: 72000,
      companyAmount: 48000,
      previousOverpayment: 0,
      paidAmount: 0,
      availableAmount: 72000,
      overpaymentAmount: 0,
    },
    cashDesks: [
      { id: cashDeskId, name: "Касса основная", currency: "руб.", balance: 150000 },
    ],
  });
  validatePersonnelResponse(payoutCtxReq, payoutCtxRes);

  const createPayoutRes = parsePersonnelResult({
    view: "createSalaryPayout",
    payout: {
      documentId: payoutDocId,
      documentNumber: "РКО-000125",
      documentName: "Расход из кассы РКО-000125 от 25.12.2026",
      date: "2026-12-25T16:30:00",
      periodMonth: "2026-12-01",
      cashDeskId,
      cashDeskName: "Касса основная",
      organizationName: "ООО Автосервис",
      organizationInn: "6315000001",
      amount: 80000,
      reason: "Выплата заработной платы",
      comment: "Выплата с авансом",
    },
    balance: {
      worksTotal: 120000,
      salaryAmount: 72000,
      companyAmount: 48000,
      previousOverpayment: 0,
      paidAmount: 80000,
      availableAmount: 0,
      overpaymentAmount: 8000,
    },
    receipt: {
      documentNumber: "РКО-000125",
      documentDate: "2026-12-25T16:30:00",
      organizationName: "ООО Автосервис",
      organizationInn: "6315000001",
      cashDeskName: "Касса основная",
      employeeName: "Иванов Алексей",
      employeePosition: "Автомеханик",
      periodFrom: "2026-12-01",
      periodTo: "2026-12-31",
      periodMonth: "2026-12-01",
      worksTotal: 120000,
      salaryAmount: 72000,
      companyAmount: 48000,
      previousOverpayment: 0,
      paidBefore: 0,
      amount: 80000,
      availableAfter: 0,
      overpaymentAfter: 8000,
      issuerName: "Администратор",
      reason: "Выплата заработной платы",
      comment: "Выплата с авансом",
    },
  });
  validatePersonnelResponse(createPayoutReq, createPayoutRes);
  assert.throws(() => validatePersonnelResponse(
    { ...createPayoutReq, amount: 72000 },
    createPayoutRes,
  ));

  // Salary payout history contract (worker v52)
  const historyReq = parsePersonnelRequest(
    "/api/personnel/salary/payouts",
    new URLSearchParams({ from: "2026-12-01", to: "2026-12-31" }),
  );
  assert.deepEqual(historyReq, { view: "salaryPayoutHistory", from: "2026-12-01", to: "2026-12-31" });
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, { availability: "all", priceType: null, personnel: historyReq }),
    52,
  );
  const historyRes = parsePersonnelResult({
    view: "salaryPayoutHistory",
    from: "2026-12-01",
    to: "2026-12-31",
    summary: {
      payoutsCount: 1,
      employeesCount: 1,
      totalAmount: 80000,
      byCashDesk: [{ cashDeskId, cashDeskName: "Касса основная", payoutsCount: 1, totalAmount: 80000 }],
    },
    items: [
      {
        documentId: payoutDocId,
        documentNumber: "РКО-000125",
        documentName: "Расход из кассы РКО-000125 от 25.12.2026",
        date: "2026-12-25T16:30:00",
        periodMonth: "2026-12-01",
        employeeId: empId,
        employeeName: "Иванов Алексей",
        employeePosition: "Автомеханик",
        cashDeskId,
        cashDeskName: "Касса основная",
        organizationName: "ООО Автосервис",
        organizationInn: "6315000001",
        issuerName: "Администратор",
        amount: 80000,
        reason: "Выплата заработной платы",
        comment: "Выплата с авансом",
      },
    ],
  });
  validatePersonnelResponse(historyReq, historyRes);
  assert.throws(() => validatePersonnelResponse(
    { view: "salaryPayoutHistory", from: "2026-11-01", to: "2026-11-30" },
    historyRes,
  ));

  // Multi-category employed salary (shop hourly + management fixed) & multi-cash-desk payout (worker v56)
  const shopEmpId = randomUUID();
  const mgmtEmpId = randomUUID();
  const cashDesk2Id = randomUUID();
  const payoutDoc2Id = randomUUID();
  const dailyRepId = randomUUID();

  const mixedRanking = parsePersonnelResult({
    view: "salaryRanking",
    from: "2026-12-01",
    to: "2026-12-15",
    clientType: "all",
    summary: {
      employeesCount: 2,
      activeEmployeesCount: 2,
      liveClients: 0,
      workOrdersCount: 0,
      worksCount: 0,
      worksTotal: 0,
      salaryAmount: 58700,
      companyAmount: 0,
      salaryPercent: 60,
      companyPercent: 40,
      previousOverpayment: 0,
      paidAmount: 0,
      availableAmount: 58700,
      overpaymentAmount: 0,
    },
    employees: [
      {
        id: shopEmpId,
        name: "Слепышева Елена Сергеевна",
        category: "shop",
        payModel: "hourly",
        position: "Продавец",
        hourlyRate: 300,
        monthlySalary: 0,
        workedHours: 29,
        workedDaysCount: 3,
        rank: 1,
        liveClients: 0,
        workOrdersCount: 0,
        worksCount: 0,
        worksTotal: 0,
        salaryAmount: 8700,
        companyAmount: 0,
        salaryPercent: 0,
        companyPercent: 0,
        previousOverpayment: 0,
        paidAmount: 0,
        availableAmount: 8700,
        overpaymentAmount: 0,
      },
      {
        id: mgmtEmpId,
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
        previousOverpayment: 0,
        paidAmount: 0,
        availableAmount: 50000,
        overpaymentAmount: 0,
      },
    ],
  });
  assert.equal(mixedRanking.employees[0].payModel, "hourly");
  assert.equal(mixedRanking.employees[0].hourlyRate, 300);
  assert.equal(mixedRanking.employees[1].payModel, "fixed");
  assert.equal(mixedRanking.employees[1].monthlySalary, 50000);

  const shopDetails = parsePersonnelResult({
    view: "salaryDetails",
    from: "2026-12-01",
    to: "2026-12-15",
    clientType: "all",
    employee: {
      id: shopEmpId,
      name: "Слепышева Елена Сергеевна",
      category: "shop",
      payModel: "hourly",
      position: "Продавец",
      hourlyRate: 300,
      monthlySalary: 0,
      workedHours: 10,
      workedDaysCount: 1,
      liveClients: 0,
      workOrdersCount: 0,
      worksCount: 0,
      worksTotal: 0,
      salaryAmount: 3000,
      companyAmount: 0,
      salaryPercent: 0,
      companyPercent: 0,
    },
    items: [],
    clients: [],
    workedDays: [
      {
        documentId: dailyRepId,
        documentNumber: "000010",
        reportDate: "2026-12-02",
        weekdayName: "Среда",
        startTime: "08:00",
        endTime: "18:00",
        hours: 10,
        hoursText: "10",
        hourlyRate: 300,
        amount: 3000,
      },
    ],
    payouts: [],
  });
  assert.equal(shopDetails.workedDays?.length, 1);
  assert.equal(shopDetails.workedDays?.[0]?.hours, 10);

  const multiPayoutReq = parseCreateSalaryPayoutRequest(
    `/api/personnel/salary/employees/${shopEmpId}/payout`,
    {
      allocations: [
        { cashDeskId, amount: 5000 },
        { cashDeskId: cashDesk2Id, amount: 100 },
      ],
      periodMonth: "2026-12-01",
      from: "2026-12-01",
      to: "2026-12-15",
      comment: "С двух касс",
    },
    "Кивасёв Олег Владимирович",
  );
  assert.equal(multiPayoutReq.amount, 5100);
  assert.equal(multiPayoutReq.cashDeskId, cashDeskId);
  assert.equal(multiPayoutReq.allocations?.length, 2);
  assert.equal(
    stockRequiredVersion("", { field: "id", direction: "asc" }, { availability: "all", priceType: null, personnel: multiPayoutReq }),
    56,
  );
  // Duplicate cashDeskId in allocations rejected
  assert.throws(() => parseCreateSalaryPayoutRequest(
    `/api/personnel/salary/employees/${shopEmpId}/payout`,
    {
      allocations: [
        { cashDeskId, amount: 5000 },
        { cashDeskId, amount: 100 },
      ],
      periodMonth: "2026-12-01",
      from: "2026-12-01",
      to: "2026-12-15",
    },
    "Администратор",
  ));

  const multiPayoutRes = parsePersonnelResult({
    view: "createSalaryPayout",
    payout: {
      documentId: payoutDocId,
      documentNumber: "РКО-000126",
      documentName: "Расход из кассы РКО-000126 от 25.12.2026",
      date: "2026-12-25T16:30:00",
      periodMonth: "2026-12-01",
      cashDeskId,
      cashDeskName: "Касса основная",
      organizationName: "ООО Автосервис",
      organizationInn: "6315000001",
      amount: 5000,
      reason: "Выплата заработной платы",
      comment: "С двух касс",
    },
    payouts: [
      {
        documentId: payoutDocId,
        documentNumber: "РКО-000126",
        documentName: "Расход из кассы РКО-000126 от 25.12.2026",
        date: "2026-12-25T16:30:00",
        periodMonth: "2026-12-01",
        cashDeskId,
        cashDeskName: "Касса основная",
        organizationName: "ООО Автосервис",
        organizationInn: "6315000001",
        amount: 5000,
        reason: "Выплата заработной платы",
        comment: "С двух касс",
      },
      {
        documentId: payoutDoc2Id,
        documentNumber: "РКО-000127",
        documentName: "Расход из кассы РКО-000127 от 25.12.2026",
        date: "2026-12-25T16:30:00",
        periodMonth: "2026-12-01",
        cashDeskId: cashDesk2Id,
        cashDeskName: "Сейф директора",
        organizationName: "ООО Автосервис",
        organizationInn: "6315000001",
        amount: 100,
        reason: "Выплата заработной платы",
        comment: "С двух касс",
      },
    ],
    balance: {
      worksTotal: 0,
      salaryAmount: 8700,
      companyAmount: 0,
      previousOverpayment: 0,
      paidAmount: 5100,
      availableAmount: 3600,
      overpaymentAmount: 0,
    },
    receipt: {
      documentNumber: "РКО-000126, РКО-000127",
      documentDate: "2026-12-25T16:30:00",
      organizationName: "ООО Автосервис",
      organizationInn: "6315000001",
      cashDeskName: "Касса основная, Сейф директора",
      employeeName: "Слепышева Елена Сергеевна",
      employeePosition: "Продавец",
      payModel: "hourly",
      hourlyRate: 300,
      workedHours: 29,
      workedDaysCount: 3,
      periodFrom: "2026-12-01",
      periodTo: "2026-12-15",
      periodMonth: "2026-12-01",
      worksTotal: 0,
      salaryAmount: 8700,
      companyAmount: 0,
      previousOverpayment: 0,
      paidBefore: 0,
      amount: 5100,
      availableAfter: 3600,
      overpaymentAfter: 0,
      issuerName: "Кивасёв Олег Владимирович",
      reason: "Выплата заработной платы",
      comment: "С двух касс",
      allocations: [
        { cashDeskId, cashDeskName: "Касса основная", documentNumber: "РКО-000126", amount: 5000 },
        { cashDeskId: cashDesk2Id, cashDeskName: "Сейф директора", documentNumber: "РКО-000127", amount: 100 },
      ],
    },
  });
  validatePersonnelResponse(multiPayoutReq, multiPayoutRes);
  assert.throws(() => validatePersonnelResponse({ ...multiPayoutReq, amount: 5000 }, multiPayoutRes));

  // Official ("white") salary contract & overlay math (e.g. 41700 accrued, 25000 white, 17000 paid -> -300 advance; 2700 accrued -> 0 cash)
  assert.deepEqual(
    parseSalaryOfficialUpdateRequest(`/api/personnel/salary/employees/${shopEmpId}/official`, { monthlyAmount: 25000 }),
    { employeeId: shopEmpId, monthlyAmount: 25000 },
  );
  assert.throws(() => parseSalaryOfficialUpdateRequest(`/api/personnel/salary/employees/${shopEmpId}/official`, { monthlyAmount: -100 }));

  const overlaid = applyOfficialSalaryOverlay(
    {
      view: "salaryRanking",
      from: "2026-12-01",
      to: "2026-12-31",
      clientType: "all",
      summary: {
        employeesCount: 2,
        activeEmployeesCount: 2,
        liveClients: 0,
        workOrdersCount: 0,
        worksCount: 0,
        worksTotal: 0,
        salaryAmount: 98518.8,
        companyAmount: 0,
        salaryPercent: 60,
        companyPercent: 40,
        paidAmount: 17000,
        availableAmount: 81518.8,
        overpaymentAmount: 0,
      },
      employees: [
        {
          id: shopEmpId,
          name: "Слепышева Елена Сергеевна",
          category: "shop",
          payModel: "hourly",
          hireDate: "2026-09-01",
          beforeHire: false,
          rank: 1,
          liveClients: 0,
          workOrdersCount: 0,
          worksCount: 0,
          worksTotal: 0,
          salaryAmount: 41700,
          companyAmount: 0,
          salaryPercent: 0,
          companyPercent: 0,
          paidAmount: 17000,
          availableAmount: 24700,
          overpaymentAmount: 0,
        },
        {
          id: empId,
          name: "Слепышев Алексей",
          category: "mechanic",
          payModel: "percent",
          hireDate: "2027-01-01",
          beforeHire: true,
          rank: 2,
          liveClients: 6,
          workOrdersCount: 19,
          worksCount: 20,
          worksTotal: 94698,
          salaryAmount: 56818.8,
          companyAmount: 37879.2,
          salaryPercent: 60,
          companyPercent: 40,
          paidAmount: 0,
          availableAmount: 0,
          overpaymentAmount: 0,
        },
      ],
    },
    { [shopEmpId]: 25000 },
  );
  assert.equal(overlaid.view, "salaryRanking");
  assert.equal(overlaid.employees[0].officialMonthly, 25000);
  assert.equal(overlaid.employees[0].officialAmount, 25000);
  assert.equal(overlaid.employees[0].cashAccruedAmount, 16700);
  assert.equal(overlaid.employees[0].availableAmount, 0);
  assert.equal(overlaid.employees[0].overpaymentAmount, 300);
  assert.equal(overlaid.summary.availableAmount, 0);
  assert.equal(overlaid.summary.officialAmount, 25000);
});

test("salary receipt formatting: amountToWordsRu declensions, month labels, and HTML escaping", () => {
  assert.equal(amountToWordsRu(0), "Ноль рублей 00 копеек");
  assert.equal(amountToWordsRu(1.01), "Один рубль 01 копейка");
  assert.equal(amountToWordsRu(2122.42), "Две тысячи сто двадцать два рубля 42 копейки");
  assert.equal(amountToWordsRu(80000), "Восемьдесят тысяч рублей 00 копеек");
  assert.equal(amountToWordsRu(11511.15), "Одиннадцать тысяч пятьсот одиннадцать рублей 15 копеек");
  assert.equal(formatMonthLabelRu("2026-12-01"), "Декабрь 2026");

  const html = buildSalaryReceiptHtml({
    documentNumber: "РКО-<1>",
    documentDate: "2026-12-25T16:30:00",
    organizationName: 'ООО "Автосервис"',
    organizationInn: "6315000001",
    cashDeskName: "Касса основная",
    employeeName: "Иванов <script>alert(1)</script>",
    employeePosition: "Автомеханик",
    periodFrom: "2026-12-01",
    periodTo: "2026-12-31",
    periodMonth: "2026-12-01",
    worksTotal: 120000,
    salaryAmount: 72000,
    companyAmount: 48000,
    previousOverpayment: 0,
    paidBefore: 0,
    amount: 80000,
    availableAfter: 0,
    overpaymentAfter: 8000,
    issuerName: "Кивасёв Олег",
    reason: "Выплата заработной платы",
    comment: "Аванс 8000",
  });
  assert.match(html, /@page\s*\{[^}]*margin:\s*0;/);
  assert.match(html, /@media print\s*\{[\s\S]*?padding:\s*10mm 12mm;/);
  assert.match(html, /Экземпляр организации/);
  assert.doesNotMatch(html, /Экземпляр сотрудника/);
  assert.doesNotMatch(html, /Линия отреза/);
  assert.match(html, /Восемьдесят тысяч рублей 00 копеек/);
  assert.match(html, /личная подпись/);
  assert.match(html, /Получил \(сотрудник\):/);
  assert.match(html, /Переплата \(аванс\), переносимая на следующее начисление/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

  const htmlWithEmployeeCopy = buildSalaryReceiptHtml({
    documentNumber: "РКО-2",
    documentDate: "2026-12-25T16:30:00",
    organizationName: "ООО Автосервис",
    organizationInn: "6315000001",
    cashDeskName: "Касса основная",
    employeeName: "Иванов Алексей",
    employeePosition: "Автомеханик",
    periodFrom: "2026-12-01",
    periodTo: "2026-12-31",
    periodMonth: "2026-12-01",
    worksTotal: 10000,
    salaryAmount: 6000,
    companyAmount: 4000,
    previousOverpayment: 0,
    paidBefore: 0,
    amount: 6000,
    availableAfter: 0,
    overpaymentAfter: 0,
    issuerName: "Кивасёв Олег Владимирович",
    reason: "Выплата заработной платы",
    comment: "",
  }, { includeEmployeeCopy: true });
  assert.match(htmlWithEmployeeCopy, /Экземпляр организации/);
  assert.match(htmlWithEmployeeCopy, /Экземпляр сотрудника/);
  assert.match(htmlWithEmployeeCopy, /<h1>Расчётный листок<\/h1>/);
  assert.match(htmlWithEmployeeCopy, /Линия отреза/);

  // Hourly + multi-cash-desk receipt & Fixed monthly salary receipt
  const hourlyMultiHtml = buildSalaryReceiptHtml({
    documentNumber: "РКО-000126, РКО-000127",
    documentDate: "2026-12-25T16:30:00",
    organizationName: "ИП Кивасёв О.В.",
    organizationInn: "6315000001",
    cashDeskName: "Касса основная, Сейф директора",
    employeeName: "Слепышева Елена Сергеевна",
    employeePosition: "Продавец",
    payModel: "hourly",
    hourlyRate: 300,
    workedHours: 29,
    workedDaysCount: 3,
    periodFrom: "2026-12-01",
    periodTo: "2026-12-15",
    periodMonth: "2026-12-01",
    worksTotal: 0,
    salaryAmount: 8700,
    companyAmount: 0,
    previousOverpayment: 0,
    paidBefore: 0,
    amount: 5100,
    availableAfter: 3600,
    overpaymentAfter: 0,
    issuerName: "Кивасёв Олег Владимирович",
    reason: "Выплата заработной платы",
    comment: "",
    allocations: [
      { cashDeskName: "Касса основная", documentNumber: "РКО-000126", amount: 5000 },
      { cashDeskName: "Сейф директора", documentNumber: "РКО-000127", amount: 100 },
    ],
  });
  assert.match(hourlyMultiHtml, /почасовая оплата: 29 ч × 300,00\u00A0₽\/ч/);
  assert.match(hourlyMultiHtml, /в т\.ч\. из кассы «Касса основная» \(РКО № РКО-000126\)/);
  assert.match(hourlyMultiHtml, /в т\.ч\. из кассы «Сейф директора» \(РКО № РКО-000127\)/);
  assert.match(hourlyMultiHtml, /Пять тысяч сто рублей 00 копеек/);

  const fixedHtml = buildSalaryReceiptHtml({
    documentNumber: "РКО-000128",
    documentDate: "2026-12-25T16:30:00",
    organizationName: "ИП Кивасёв О.В.",
    organizationInn: "6315000001",
    cashDeskName: "Сейф директора",
    employeeName: "Кивасёв Олег Владимирович",
    employeePosition: "Директор",
    payModel: "fixed",
    monthlySalary: 50000,
    periodFrom: "2026-12-01",
    periodTo: "2026-12-15",
    periodMonth: "2026-12-01",
    worksTotal: 0,
    salaryAmount: 50000,
    companyAmount: 0,
    previousOverpayment: 0,
    paidBefore: 0,
    amount: 20000,
    availableAfter: 30000,
    overpaymentAfter: 0,
    issuerName: "Кивасёв Олег Владимирович",
    reason: "Выплата заработной платы",
    comment: "",
  });
  assert.match(fixedHtml, /должностной оклад: 50\s?000,00\u00A0₽\/мес\./);
  assert.match(fixedHtml, /Двадцать тысяч рублей 00 копеек/);

  // Employee Work Sheet (A4 landscape, minimal: only employee name + 6 required columns, XSS escaping, double-sided mode)
  const wsHtml = buildEmployeeWorkSheetHtml({
    name: "Иванов <script>x</script> Алексей",
    position: "Автомеханик",
  });
  assert.match(wsHtml, /@page\s*\{[^}]*size:\s*A4 landscape;/);
  assert.match(wsHtml, /Иванов &lt;script&gt;x&lt;\/script&gt; Алексей/);
  assert.doesNotMatch(wsHtml, /<script>x<\/script>/);
  assert.doesNotMatch(wsHtml, /ЛИСТ УЧЁТА ВЫПОЛНЕННЫХ РАБОТ/);
  assert.doesNotMatch(wsHtml, /Итого по листу/);
  assert.doesNotMatch(wsHtml, /Период:/);
  assert.match(wsHtml, /<th class="col-date">Дата<\/th>/);
  assert.match(wsHtml, /<th class="col-car">Автомобиль<\/th>/);
  assert.match(wsHtml, /<th class="col-works">Выполненные работы<\/th>/);
  assert.match(wsHtml, /<th class="col-amount">Сумма<\/th>/);
  assert.match(wsHtml, /<th class="col-sig-senior">Подпись старшего механика<\/th>/);
  assert.match(wsHtml, /<th class="col-sig-shop">Подпись продавца<\/th>/);
  assert.equal((wsHtml.match(/class="sheet-page"/g) || []).length, 1);

  const wsDouble = buildEmployeeWorkSheetHtml({ name: "Петров Дмитрий" }, { doubleSided: true });
  assert.equal((wsDouble.match(/class="sheet-page"/g) || []).length, 2);
});

test("personnel HTTP API enforces auth, v26 worker gating, deduplication and Server-Timing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "personnel-http-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const req = (path, init) => fetch(origin + path, init);
    const login = async (fio) => {
      const res = await req("/api/auth/login", { method: "POST", ...json({ fio, password }) });
      assert.equal(res.status, 200);
      return res.headers.get("set-cookie").split(";", 1)[0];
    };

    const adminCookie = await login("Администратор");
    const oneCUserId = randomUUID();
    assert.equal(
      (await req("/api/users", {
        method: "POST",
        ...json({
          fio: "Руководитель",
          password,
          permissions: ["personnel"],
          oneCUser: { id: oneCUserId, name: "Кивасёв Олег Владимирович" },
        }, { Cookie: adminCookie }),
      })).status,
      201,
    );
    assert.equal(
      (await req("/api/users", { method: "POST", ...json({ fio: "Продавец", password, permissions: ["nomenclature"] }, { Cookie: adminCookie }) })).status,
      201,
    );
    const managerCookie = await login("Руководитель");
    const sellerCookie = await login("Продавец");

    // Auth & permission checks
    assert.equal((await req(`${basePath}?from=2026-12-01&to=2026-12-31`)).status, 401);
    assert.equal((await req(`${basePath}?from=2026-12-01&to=2026-12-31`, { headers: { Cookie: sellerCookie } })).status, 403);
    assert.equal((await req(`${basePath}?from=2026-12-01&to=2026-12-31`, { method: "POST", headers: { Cookie: managerCookie } })).status, 405);

    const token = (await (await req("/api/nomenclature/connection", { method: "POST", ...json({}, { Cookie: adminCookie }) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };
    const claim = async (version, waitSeconds = 0) => {
      const res = await req(`${integration}/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(res.status, 200);
      return (await res.json()).request;
    };
    const reply = (job, personnel) => req(`${integration}/stock-results`, {
      method: "POST",
      ...json({
        requestId: job.id,
        leaseId: job.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        lastSortValue: null,
        personnel,
      }, workerHeaders),
    });

    // Worker v25 is rejected with 503 stock_unsupported
    assert.equal(await claim(25), null);
    const unsupported = await req(`${basePath}?from=2026-12-01&to=2026-12-31`, { headers: { Cookie: managerCookie } });
    assert.equal(unsupported.status, 503);
    const unsupportedBody = await unsupported.json();
    assert.equal(unsupportedBody.code, "stock_unsupported");

    // Worker v26 registers and handles concurrent deduplicated requests in 1 job
    assert.equal(await claim(26), null);
    const empId = randomUUID();
    const pending1 = req(`${basePath}?from=2026-12-01&to=2026-12-31&clientType=all`, { headers: { Cookie: managerCookie } });
    const pending2 = req(`${basePath}?from=2026-12-01&to=2026-12-31&clientType=all`, { headers: { Cookie: adminCookie } });

    const job = await claim(26, 5);
    assert.ok(job);
    assert.deepEqual(job.options.personnel, {
      view: "grossProfitRanking",
      from: "2026-12-01",
      to: "2026-12-31",
      clientType: "all",
    });
    // Second claim returns null because both requests share 1 deduplicated job
    assert.equal(await claim(26, 0), null);

    const rankingPayload = {
      view: "grossProfitRanking",
      from: "2026-12-01",
      to: "2026-12-31",
      clientType: "all",
      summary: {
        employeesCount: 1,
        liveClients: 8,
        soldQuantity: 19,
        retailAmount: 55000,
        purchaseAmount: 35000,
        grossProfit: 20000,
        marginPercent: 36.4,
      },
      employees: [
        {
          id: empId,
          name: "Иванов Алексей",
          rank: 1,
          liveClients: 8,
          soldQuantity: 19,
          retailAmount: 55000,
          purchaseAmount: 35000,
          grossProfit: 20000,
          marginPercent: 36.4,
        },
      ],
    };
    assert.equal((await reply(job, rankingPayload)).status, 200);

    const [res1, res2] = await Promise.all([pending1, pending2]);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assert.match(res1.headers.get("server-timing") ?? "", /^personnel;dur=\d+\.\d+;desc="grossProfitRanking"$/);
    assert.deepEqual(await res1.json(), rankingPayload);
    assert.deepEqual(await res2.json(), rankingPayload);

    // Employee drill-down endpoint
    const detailsPending = req(`${basePath}/employees/${empId}?from=2026-12-01&to=2026-12-31&clientType=legal`, {
      headers: { Cookie: managerCookie },
    });
    const detailJob = await claim(26, 5);
    assert.deepEqual(detailJob.options.personnel, {
      view: "grossProfitDetails",
      employeeId: empId,
      from: "2026-12-01",
      to: "2026-12-31",
      clientType: "legal",
    });
    const detailsPayload = {
      view: "grossProfitDetails",
      from: "2026-12-01",
      to: "2026-12-31",
      clientType: "legal",
      employee: {
        id: empId,
        name: "Иванов Алексей",
        liveClients: 3,
        soldQuantity: 6,
        retailAmount: 24000,
        purchaseAmount: 15000,
        grossProfit: 9000,
        marginPercent: 37.5,
      },
      items: [
        {
          date: "2026-12-03T10:15:00",
          documentName: "Заказ-наряд 000042 от 03.12.2026",
          documentKind: "workOrder",
          clientName: "«Автотранс» ООО",
          clientType: "legal",
          productId: randomUUID(),
          productName: "Колодки тормозные передние | TRW",
          article: "GDB1550",
          quantity: 2,
          retailPrice: 4500,
          retailAmount: 9000,
          purchasePrice: 2800,
          purchaseAmount: 5600,
          grossProfit: 3400,
          sellerName: "Сидорова Елена",
          sellerDiffers: true,
        },
      ],
    };
    assert.equal((await reply(detailJob, detailsPayload)).status, 200);
    const detailsRes = await detailsPending;
    assert.equal(detailsRes.status, 200);
    assert.match(detailsRes.headers.get("server-timing") ?? "", /^personnel;dur=\d+\.\d+;desc="grossProfitDetails"$/);
    assert.deepEqual(await detailsRes.json(), detailsPayload);

    // Salary payout HTTP checks: remote readOnly user gets 403, worker v50 gets 503, worker v51 returns 201
    assert.equal(
      (await req("/api/users", {
        method: "POST",
        ...json({
          fio: "Наблюдатель",
          password,
          permissions: ["personnel"],
          ipRestrictions: {
            enabled: true,
            allowedIps: ["10.99.99.99"],
            remotePermissions: ["personnel"],
            remoteReadOnly: true,
          },
        }, { Cookie: adminCookie }),
      })).status,
      201,
    );
    const readOnlyCookie = await login("Наблюдатель");
    const deskId = randomUUID();
    const payoutPath = `/api/personnel/salary/employees/${empId}/payout`;
    const payoutBody = {
      cashDeskId: deskId,
      amount: 15000,
      periodMonth: "2026-12-01",
      from: "2026-12-01",
      to: "2026-12-31",
      comment: "Выдача",
    };
    assert.equal(
      (await req(payoutPath, { method: "POST", ...json(payoutBody, { Cookie: readOnlyCookie }) })).status,
      403,
    );

    assert.equal(await claim(50), null);
    assert.equal(
      (await req(payoutPath, { method: "POST", ...json(payoutBody, { Cookie: managerCookie }) })).status,
      503,
    );

    assert.equal(await claim(51), null);
    const payoutPending = req(payoutPath, { method: "POST", ...json(payoutBody, { Cookie: managerCookie }) });
    const payoutJob = await claim(51, 5);
    assert.ok(payoutJob);
    assert.deepEqual(payoutJob.options.personnel, {
      view: "createSalaryPayout",
      employeeId: empId,
      cashDeskId: deskId,
      amount: 15000,
      periodMonth: "2026-12-01",
      from: "2026-12-01",
      to: "2026-12-31",
      comment: "Выдача",
      issuerName: "Кивасёв Олег Владимирович",
      issuerUserId: oneCUserId,
    });
    const payoutResult = {
      view: "createSalaryPayout",
      payout: {
        documentId: randomUUID(),
        documentNumber: "РКО-000010",
        documentName: "Расход из кассы РКО-000010 от 25.12.2026",
        date: "2026-12-25T12:00:00",
        periodMonth: "2026-12-01",
        cashDeskId: deskId,
        cashDeskName: "Касса основная",
        organizationName: "ООО Автосервис",
        organizationInn: "6315000001",
        amount: 15000,
        reason: "Выплата заработной платы",
        comment: "Выдача",
      },
      balance: {
        worksTotal: 25000,
        salaryAmount: 15000,
        companyAmount: 10000,
        previousOverpayment: 0,
        paidAmount: 15000,
        availableAmount: 0,
        overpaymentAmount: 0,
      },
      receipt: {
        documentNumber: "РКО-000010",
        documentDate: "2026-12-25T12:00:00",
        organizationName: "ООО Автосервис",
        organizationInn: "6315000001",
        cashDeskName: "Касса основная",
        employeeName: "Иванов Алексей",
        employeePosition: "Автомеханик",
        periodFrom: "2026-12-01",
        periodTo: "2026-12-31",
        periodMonth: "2026-12-01",
        worksTotal: 25000,
        salaryAmount: 15000,
        companyAmount: 10000,
        previousOverpayment: 0,
        paidBefore: 0,
        amount: 15000,
        availableAfter: 0,
        overpaymentAfter: 0,
        issuerName: "Руководитель",
        reason: "Выплата заработной платы",
        comment: "Выдача",
      },
    };
    assert.equal((await reply(payoutJob, payoutResult)).status, 200);
    const payoutRes = await payoutPending;
    assert.equal(payoutRes.status, 201);
    assert.deepEqual(await payoutRes.json(), payoutResult);
  } finally {
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});

test("manual payout receipt omits accrued/balance/RKO fields and escapes HTML cleanly", () => {
  const receipt = buildManualPayoutReceipt({
    employeeName: "Иванов <script>alert(1)</script>",
    employeePosition: "Автомеханик",
    organizationName: "ООО Автосервис",
    amount: 12500,
    periodMonth: "2026-12",
    comment: "Аванс <b>наличными</b>",
    issuerName: "Петрова Мария",
    documentDate: "2026-12-28T14:30:00",
  });
  assert.equal(receipt.manualReceipt, true);
  assert.equal(receipt.amount, 12500);
  assert.equal(receipt.salaryAmount, 0);
  assert.equal(receipt.availableAfter, 0);
  assert.equal(receipt.overpaymentAfter, 0);
  assert.equal(receipt.periodMonth, "2026-12-01");

  const htmlSingle = buildSalaryReceiptHtml(receipt, { includeEmployeeCopy: false });
  assert.match(htmlSingle, /Квитанция \(расписка\) о выдаче денежных средств/);
  assert.match(htmlSingle, /Расписка о выдаче/);
  assert.match(htmlSingle, /ВЫДАНО НА РУКИ/);
  assert.match(htmlSingle, /12\s?500,00\s?₽/);
  assert.match(htmlSingle, /Двенадцать тысяч пятьсот рублей 00 копеек/);
  assert.match(htmlSingle, /Петрова Мария/);
  assert.match(htmlSingle, /ООО Автосервис/);
  assert.match(htmlSingle, /Декабрь 2026/);
  assert.doesNotMatch(htmlSingle, /<script>/);
  assert.doesNotMatch(htmlSingle, /<b>наличными<\/b>/);
  assert.doesNotMatch(htmlSingle, /Начислено за период/);
  assert.doesNotMatch(htmlSingle, /Остаток к выдаче/);
  assert.doesNotMatch(htmlSingle, /Переплата/);
  assert.doesNotMatch(htmlSingle, /Расход из кассы/);
  assert.doesNotMatch(htmlSingle, /Касса:/);
  assert.doesNotMatch(htmlSingle, /Экземпляр сотрудника/);

  const htmlBoth = buildSalaryReceiptHtml(receipt, { includeEmployeeCopy: true });
  assert.match(htmlBoth, /Экземпляр сотрудника/);
  assert.match(htmlBoth, /Квитанция о выдаче/);
  assert.doesNotMatch(htmlBoth, /Расчётный листок/);
  assert.doesNotMatch(htmlBoth, /РКО/);
});

test("employeesSettings grants sanitized /api/personnel/employees without salary, dates, or /salary access", async () => {
  const dir = await mkdtemp(join(tmpdir(), "aggregator-employees-access-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", password);
  const server = createAggregatorServer({
    publicDir: resolve("src/frontend"),
    auth,
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  const url = (path) => `http://127.0.0.1:${port}${path}`;
  const req = (path, init = {}) => fetch(url(path), init);

  const login = async (fio, pass = password) => {
    const res = await req("/api/auth/login", { method: "POST", ...json({ fio, password: pass }) });
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie").split(";")[0];
  };

  try {
    const adminCookie = await login("Администратор");
    const token = (await (await req("/api/nomenclature/connection", {
      method: "POST",
      ...json({}, { Cookie: adminCookie }),
    })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const claim = async (workerVersion = 57, waitSeconds = 0) => {
      const res = await req(`${integration}/requests?stock=${workerVersion}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(res.status, 200);
      const body = await res.json();
      return body.request ?? null;
    };

    const reply = (job, result) => req(`${integration}/stock-results`, {
      method: "POST",
      ...json({
        requestId: job.id,
        leaseId: job.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        lastSortValue: null,
        personnel: result,
      }, workerHeaders),
    });

    // Register worker version 57
    assert.equal(await claim(57, 0), null);

    // 1. Create position with ONLY employeesSettings (no "personnel" permission)
    const posRes = await req("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Продавец (квитанции)",
        permissions: ["sales"],
        hideArticle: false,
        hideBrand: false,
        employeesSettings: {
          canView: true,
          canIssuePayoutReceipt: true,
          canPrintWorkSheet: true,
        },
      }, { Cookie: adminCookie }),
    });
    assert.equal(posRes.status, 201);
    const { position: sellerPos } = await posRes.json();
    assert.deepEqual(sellerPos.employeesSettings, {
      canView: true,
      canIssuePayoutReceipt: true,
      canPrintWorkSheet: true,
    });

    // 2. Create position WITHOUT employeesSettings (and without personnel)
    const noAccessPosRes = await req("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Механик без сотрудников",
        permissions: ["repairs"],
        hideArticle: false,
        hideBrand: false,
        employeesSettings: {
          canView: false,
          canIssuePayoutReceipt: true, // normalized to false because canView is false
          canPrintWorkSheet: true,
        },
      }, { Cookie: adminCookie }),
    });
    assert.equal(noAccessPosRes.status, 201);
    const { position: noAccessPos } = await noAccessPosRes.json();
    assert.deepEqual(noAccessPos.employeesSettings, {
      canView: false,
      canIssuePayoutReceipt: false,
      canPrintWorkSheet: false,
    });

    // Create two users
    assert.equal((await req("/api/users", {
      method: "POST",
      ...json({ fio: "Продавец Иван", password, permissions: [], positionId: sellerPos.id }, { Cookie: adminCookie }),
    })).status, 201);
    assert.equal((await req("/api/users", {
      method: "POST",
      ...json({ fio: "Механик Петр", password, permissions: [], positionId: noAccessPos.id }, { Cookie: adminCookie }),
    })).status, 201);

    const sellerCookie = await login("Продавец Иван");
    const mechCookie = await login("Механик Петр");

    // Verify /api/auth/session exposes employeesSettings on seller
    const meRes = await req("/api/auth/session", { headers: { Cookie: sellerCookie } });
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    assert.deepEqual(meData.user.employeesSettings, {
      canView: true,
      canIssuePayoutReceipt: true,
      canPrintWorkSheet: true,
    });

    // Seller CANNOT access salary, gross-profit, or payout endpoints (403 before 1C queue)
    assert.equal((await req("/api/personnel/salary?from=2026-12-01&to=2026-12-31", { headers: { Cookie: sellerCookie } })).status, 403);
    assert.equal((await req("/api/personnel/gross-profit?from=2026-12-01&to=2026-12-31", { headers: { Cookie: sellerCookie } })).status, 403);
    assert.equal((await req(`/api/personnel/salary/employees/${randomUUID()}/payout`, {
      method: "POST",
      ...json({ cashDeskId: randomUUID(), amount: 5000, periodMonth: "2026-12-01", from: "2026-12-01", to: "2026-12-31" }, { Cookie: sellerCookie }),
    })).status, 403);

    // Mechanic without employeesSettings CANNOT access /api/personnel/employees (403 before 1C queue)
    assert.equal((await req("/api/personnel/employees", { headers: { Cookie: mechCookie } })).status, 403);
    assert.equal(await claim(57), null, "Denied requests must never enqueue 1C jobs");

    // Seller CAN access /api/personnel/employees, and server MUST strip salary, salaryCurrency, hireDate, dismissDate, isMainResponsible
    const grpId = randomUUID();
    const emp1 = randomUUID();
    const emp2 = randomUUID();
    const rawEmployees = {
      view: "employees",
      items: [
        {
          id: grpId, parentId: "", isGroup: true, code: "001", name: "Автомеханики",
          deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
          salary: null, salaryCurrency: "", position: "", hireDate: "", dismissDate: "", department: "", organization: "",
        },
        {
          id: emp1, parentId: grpId, isGroup: false, code: "002", name: "Иванов Алексей",
          deletionMark: false, invalid: false, inArchive: false, isMainResponsible: true,
          salary: 55000, salaryCurrency: "руб.", position: "Автомеханик", hireDate: "2024-03-15", dismissDate: "",
          department: "Сервис", organization: "ООО Автосервис",
        },
        {
          id: emp2, parentId: "", isGroup: false, code: "003", name: "Стажёр Тест",
          deletionMark: false, invalid: false, inArchive: false, isMainResponsible: false,
          salary: 15000, salaryCurrency: "руб.", position: "", hireDate: "", dismissDate: "",
          department: "", organization: "",
        },
      ],
    };

    const sellerEmpPending = req("/api/personnel/employees", { headers: { Cookie: sellerCookie } });
    const job1 = await claim(57, 2);
    assert.ok(job1);
    assert.equal((await reply(job1, rawEmployees)).status, 200);
    const sellerEmpRes = await sellerEmpPending;
    assert.equal(sellerEmpRes.status, 200);
    const sellerEmpBody = await sellerEmpRes.json();
    assert.equal(sellerEmpBody.view, "employees");
    const rec1 = sellerEmpBody.items.find((i) => i.id === emp1);
    const rec2 = sellerEmpBody.items.find((i) => i.id === emp2);
    assert.equal(rec1.salary, null);
    assert.equal(rec1.salaryCurrency, "");
    assert.equal(rec1.hireDate, "");
    assert.equal(rec1.dismissDate, "");
    assert.equal(rec1.isMainResponsible, false);
    assert.equal(rec1.position, "Автомеханик");
    assert.equal(rec1.organization, "ООО Автосервис");
    assert.equal(rec2.salary, null);
    assert.equal(rec2.position, "Не трудоустроен");

    // Admin still gets full unsanitized data including salary & hireDate
    const adminEmpPending = req("/api/personnel/employees", { headers: { Cookie: adminCookie } });
    const job2 = await claim(57, 2);
    assert.ok(job2);
    assert.equal((await reply(job2, rawEmployees)).status, 200);
    const adminEmpRes = await adminEmpPending;
    assert.equal(adminEmpRes.status, 200);
    const adminEmpBody = await adminEmpRes.json();
    const adminRec1 = adminEmpBody.items.find((i) => i.id === emp1);
    assert.equal(adminRec1.salary, 55000);
    assert.equal(adminRec1.hireDate, "2024-03-15");
    assert.equal(adminRec1.isMainResponsible, true);
  } finally {
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
