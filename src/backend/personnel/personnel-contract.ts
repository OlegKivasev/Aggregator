import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { validCalendarDate } from "../nomenclature/incoming-contract.ts";

export type PersonnelClientType = "all" | "individual" | "legal";
export type PersonnelDocumentKind = "order" | "workOrder" | "retail";
export type PersonnelSalaryCategory = "mechanic" | "shop" | "management";
export type PersonnelSalaryPayModel = "percent" | "hourly" | "fixed";

export interface PersonnelSalaryPayoutAllocation {
  cashDeskId: string;
  amount: number;
}

export interface PersonnelSalaryReceiptAllocation {
  cashDeskId: string;
  cashDeskName: string;
  documentNumber: string;
  amount: number;
}

export interface PersonnelSalaryWorkedDayItem {
  documentId: string;
  documentNumber: string;
  reportDate: string;
  weekdayName: string;
  startTime: string;
  endTime: string;
  hours: number;
  hoursText: string;
  hourlyRate: number;
  amount: number;
}

export interface PersonnelOfficialSalaryEntry {
  employeeId: string;
  monthlyAmount: number;
}

export type PersonnelRequest =
  | { view: "grossProfitRanking"; from: string; to: string; clientType: PersonnelClientType }
  | { view: "grossProfitDetails"; employeeId: string; from: string; to: string; clientType: PersonnelClientType }
  | { view: "employees" }
  | { view: "salaryRanking"; from: string; to: string; clientType: PersonnelClientType; officialSalaries?: PersonnelOfficialSalaryEntry[] }
  | { view: "salaryDetails"; employeeId: string; from: string; to: string; clientType: PersonnelClientType; officialSalaries?: PersonnelOfficialSalaryEntry[] }
  | { view: "salaryPayoutContext"; employeeId: string; from: string; to: string; officialSalaries?: PersonnelOfficialSalaryEntry[] }
  | { view: "salaryPayoutHistory"; from: string; to: string }
  | { view: "moneyLookups" }
  | {
      view: "moneyJournal";
      from: string;
      to: string;
      sortDir: "desc" | "asc";
      offset: number;
      limit: number;
      search: string;
      operationId: string;
      counterparty: string;
      accountId: string;
      accountKind: "" | "cash" | "bank";
      authorId: string;
      organizationId: string;
      bank: boolean;
      cash: boolean;
      receipts: boolean;
      expenses: boolean;
      transfers: boolean;
    }
  | {
      view: "moneyStatement";
      date: string;
      accountId: string;
      accountKind: "" | "cash" | "bank";
    }
  | {
      view: "moneyDocumentAction";
      docId: string;
      docType: MoneyDocType;
      command: MoneyDocumentCommand;
      actorName: string;
      actorUserId?: string;
    }
  | {
      view: "createSalaryPayout";
      employeeId: string;
      cashDeskId: string;
      amount: number;
      allocations?: PersonnelSalaryPayoutAllocation[];
      periodMonth: string;
      from: string;
      to: string;
      comment: string;
      issuerName: string;
      issuerUserId?: string;
      officialSalaries?: PersonnelOfficialSalaryEntry[];
    }
  | { view: "dailyReportsLookups" }
  | {
      view: "dailyReportsList";
      from: string;
      to: string;
      reportDate: string;
      employeeId: string;
      authorId: string;
      workShiftId: string;
      search: string;
      sortBy: DailyReportsSortBy;
      sortDir: "desc" | "asc";
      offset: number;
      limit: number;
      tail: boolean;
    }
  | { view: "dailyReportGet"; id: string }
  | {
      view: "dailyReportSave";
      id?: string;
      reportDate: string;
      date?: string;
      number?: string;
      workShiftId?: string;
      post: boolean;
      rows: DailyReportSaveRow[];
      actorName: string;
      actorUserId?: string;
    }
  | {
      view: "dailyReportAction";
      docId: string;
      command: DailyReportCommand;
      actorName: string;
      actorUserId?: string;
    };

export interface PersonnelEmployeeRecord {
  id: string;
  parentId: string;
  isGroup: boolean;
  code: string;
  name: string;
  deletionMark: boolean;
  invalid: boolean;
  inArchive: boolean;
  isMainResponsible: boolean;
  salary: number | null;
  salaryCurrency: string;
  position: string;
  hireDate: string;
  dismissDate: string;
  department: string;
  organization: string;
}

export interface PersonnelSalarySummary {
  employeesCount: number;
  activeEmployeesCount: number;
  liveClients: number;
  workOrdersCount: number;
  worksCount: number;
  worksTotal: number;
  salaryAmount: number;
  companyAmount: number;
  salaryPercent: number;
  companyPercent: number;
  officialAmount?: number;
  cashAccruedAmount?: number;
  previousOverpayment?: number;
  paidAmount?: number;
  availableAmount?: number;
  overpaymentAmount?: number;
}

export interface PersonnelSalaryEmployee {
  id: string;
  name: string;
  rank: number;
  category?: PersonnelSalaryCategory;
  payModel?: PersonnelSalaryPayModel;
  position?: string;
  hireDate?: string;
  beforeHire?: boolean;
  hourlyRate?: number;
  monthlySalary?: number;
  officialMonthly?: number;
  officialAmount?: number;
  cashAccruedAmount?: number;
  workedHours?: number;
  workedDaysCount?: number;
  liveClients: number;
  workOrdersCount: number;
  worksCount: number;
  worksTotal: number;
  salaryAmount: number;
  companyAmount: number;
  salaryPercent: number;
  companyPercent: number;
  previousOverpayment?: number;
  paidAmount?: number;
  availableAmount?: number;
  overpaymentAmount?: number;
}

export interface PersonnelSalaryEmployeeSummary {
  id: string;
  name: string;
  category?: PersonnelSalaryCategory;
  payModel?: PersonnelSalaryPayModel;
  position?: string;
  hireDate?: string;
  beforeHire?: boolean;
  hourlyRate?: number;
  monthlySalary?: number;
  officialMonthly?: number;
  officialAmount?: number;
  cashAccruedAmount?: number;
  workedHours?: number;
  workedDaysCount?: number;
  organizationName?: string;
  organizationInn?: string;
  liveClients: number;
  workOrdersCount: number;
  worksCount: number;
  worksTotal: number;
  salaryAmount: number;
  companyAmount: number;
  salaryPercent: number;
  companyPercent: number;
  previousOverpayment?: number;
  paidAmount?: number;
  availableAmount?: number;
  overpaymentAmount?: number;
}

export interface PersonnelSalaryPayoutItem {
  documentId: string;
  documentNumber: string;
  documentName: string;
  date: string;
  periodMonth: string;
  cashDeskId: string;
  cashDeskName: string;
  organizationName: string;
  organizationInn: string;
  issuerName?: string;
  amount: number;
  reason: string;
  comment: string;
}

export interface PersonnelSalaryPayoutHistoryCashDesk {
  cashDeskId: string;
  cashDeskName: string;
  payoutsCount: number;
  totalAmount: number;
}

export interface PersonnelSalaryPayoutHistorySummary {
  payoutsCount: number;
  employeesCount: number;
  totalAmount: number;
  byCashDesk: PersonnelSalaryPayoutHistoryCashDesk[];
}

export interface PersonnelSalaryPayoutHistoryItem extends PersonnelSalaryPayoutItem {
  employeeId: string;
  employeeName: string;
  employeePosition: string;
  issuerName: string;
}

export interface PersonnelSalaryCashDesk {
  id: string;
  name: string;
  currency: string;
  balance: number;
}

export interface PersonnelSalaryBalance {
  worksTotal: number;
  salaryAmount: number;
  companyAmount: number;
  officialMonthly?: number;
  officialAmount?: number;
  cashAccruedAmount?: number;
  previousOverpayment: number;
  paidAmount: number;
  availableAmount: number;
  overpaymentAmount: number;
  payModel?: PersonnelSalaryPayModel;
  hourlyRate?: number;
  monthlySalary?: number;
  workedHours?: number;
  workedDaysCount?: number;
}

export interface PersonnelSalaryReceipt {
  documentNumber: string;
  documentDate: string;
  organizationName: string;
  organizationInn: string;
  cashDeskName: string;
  allocations?: PersonnelSalaryReceiptAllocation[];
  employeeName: string;
  employeePosition: string;
  payModel?: PersonnelSalaryPayModel;
  hourlyRate?: number;
  monthlySalary?: number;
  officialAmount?: number;
  cashAccruedAmount?: number;
  workedHours?: number;
  workedDaysCount?: number;
  periodFrom: string;
  periodTo: string;
  periodMonth: string;
  worksTotal: number;
  salaryAmount: number;
  companyAmount: number;
  previousOverpayment: number;
  paidBefore: number;
  amount: number;
  availableAfter: number;
  overpaymentAfter: number;
  issuerName: string;
  reason: string;
  comment: string;
}

export interface MoneyLookupItem {
  id: string;
  name: string;
}

export interface MoneyAccountLookupItem extends MoneyLookupItem {
  kind: "cash" | "bank";
}

export interface MoneyStatement {
  date: string;
  accountId: string;
  accountName: string;
  accountKind: "cash" | "bank";
  openingBalance: number;
  income: number;
  expense: number;
  closingBalance: number;
}

export type MoneyDocType = "cashReceipt" | "bankReceipt" | "cashExpense" | "bankExpense" | "transfer";
export type MoneyDocumentCommand = "unpost" | "toggleDeletionMark";

export type DailyReportsSortBy = "reportDate" | "weekday" | "posted";
export type DailyReportCommand = "post" | "unpost" | "toggleDeletionMark";

export interface DailyReportWorkShiftLookup {
  id: string;
  name: string;
  warehouseName: string;
}

export interface DailyReportEmployeeLookup {
  id: string;
  name: string;
  groupName: string;
}

export interface DailyReportListItem {
  id: string;
  number: string;
  date: string;
  reportDate: string;
  weekdayNumber: number;
  weekdayName: string;
  posted: boolean;
  deletionMark: boolean;
  workShiftId: string;
  workShiftName: string;
  warehouseName: string;
  authorId: string;
  authorName: string;
  employeesText: string;
  rowsCount: number;
  minSeconds: number;
  maxSeconds: number;
  normSeconds: number;
  hoursText: string;
  isDeviation: boolean;
}

export interface DailyReportRow {
  lineNumber: number;
  employeeId: string;
  employeeName: string;
  startTime: string;
  endTime: string;
  durationText: string;
  durationSeconds: number;
}

export interface DailyReportSaveRow {
  employeeId: string;
  startTime: string;
  endTime: string;
  durationText?: string;
}

export interface DailyReportDocument {
  id: string;
  number: string;
  date: string;
  reportDate: string;
  weekdayNumber: number;
  weekdayName: string;
  posted: boolean;
  deletionMark: boolean;
  workShiftId: string;
  workShiftName: string;
  warehouseName: string;
  authorId: string;
  authorName: string;
  hoursText: string;
  normSeconds: number;
  isDeviation: boolean;
  rows: DailyReportRow[];
}

export interface MoneyJournalItem {
  id: string;
  docType: MoneyDocType;
  number: string;
  date: string;
  posted: boolean;
  deletionMark: boolean;
  channelLabel: string;
  direction: "receipt" | "expense" | "transfer";
  operationName: string;
  amount: number;
  counterpartyName: string;
  accountId: string;
  accountName: string;
  accountKind: "cash" | "bank";
  authorName: string;
  organizationName: string;
  comment: string;
  purpose: string;
}

export interface PersonnelSalaryWorkItem {
  date: string;
  documentId: string;
  documentName: string;
  paymentMode: PersonnelPaymentMode;
  clientName: string;
  clientType: "individual" | "legal";
  workId: string;
  workName: string;
  quantity: number;
  documentAmount: number;
  workAmount: number;
  salaryAmount: number;
  companyAmount: number;
}

export interface PersonnelGrossProfitSummary {
  employeesCount: number;
  liveClients: number;
  soldQuantity: number;
  retailAmount: number;
  purchaseAmount: number;
  grossProfit: number;
  marginPercent: number;
}

export interface PersonnelGrossProfitEmployee {
  id: string;
  name: string;
  rank: number;
  liveClients: number;
  soldQuantity: number;
  retailAmount: number;
  purchaseAmount: number;
  grossProfit: number;
  marginPercent: number;
}

export interface PersonnelEmployeeSummary {
  id: string;
  name: string;
  liveClients: number;
  soldQuantity: number;
  retailAmount: number;
  purchaseAmount: number;
  grossProfit: number;
  marginPercent: number;
}

export type PersonnelPaymentMode = "cash" | "card";

export interface PersonnelGrossProfitItem {
  date: string;
  documentName: string;
  documentKind: PersonnelDocumentKind;
  paymentMode?: PersonnelPaymentMode;
  clientName: string;
  clientType: "individual" | "legal";
  productId: string;
  productName: string;
  article: string;
  quantity: number;
  retailPrice: number;
  retailAmount: number;
  purchasePrice: number;
  purchaseAmount: number;
  grossProfit: number;
  sellerName: string;
  sellerDiffers: boolean;
}

export interface PersonnelGrossProfitClient {
  id: string;
  name: string;
  clientType: "individual" | "legal";
  brand: string;
  model: string;
  plate: string;
  phone: string;
}

export type PersonnelResult =
  | {
      view: "grossProfitRanking";
      from: string;
      to: string;
      clientType: PersonnelClientType;
      summary: PersonnelGrossProfitSummary;
      employees: PersonnelGrossProfitEmployee[];
    }
  | {
      view: "grossProfitDetails";
      from: string;
      to: string;
      clientType: PersonnelClientType;
      employee: PersonnelEmployeeSummary;
      items: PersonnelGrossProfitItem[];
      clients?: PersonnelGrossProfitClient[];
    }
  | {
      view: "employees";
      items: PersonnelEmployeeRecord[];
    }
  | {
      view: "salaryRanking";
      from: string;
      to: string;
      clientType: PersonnelClientType;
      summary: PersonnelSalarySummary;
      employees: PersonnelSalaryEmployee[];
    }
  | {
      view: "salaryDetails";
      from: string;
      to: string;
      clientType: PersonnelClientType;
      employee: PersonnelSalaryEmployeeSummary;
      items: PersonnelSalaryWorkItem[];
      clients?: PersonnelGrossProfitClient[];
      payouts?: PersonnelSalaryPayoutItem[];
      workedDays?: PersonnelSalaryWorkedDayItem[];
    }
  | {
      view: "salaryPayoutContext";
      from: string;
      to: string;
      defaultPeriodMonth: string;
      defaultCashDeskId: string;
      organization: { id: string; name: string; inn: string };
      employee: {
        id: string;
        name: string;
        position: string;
        category?: PersonnelSalaryCategory;
        payModel?: PersonnelSalaryPayModel;
        hourlyRate?: number;
        monthlySalary?: number;
        workedHours?: number;
        workedDaysCount?: number;
      };
      balance: PersonnelSalaryBalance;
      cashDesks: PersonnelSalaryCashDesk[];
    }
  | {
      view: "salaryPayoutHistory";
      from: string;
      to: string;
      summary: PersonnelSalaryPayoutHistorySummary;
      items: PersonnelSalaryPayoutHistoryItem[];
    }
  | {
      view: "moneyLookups";
      accounts: MoneyAccountLookupItem[];
      operations: MoneyLookupItem[];
      authors: MoneyLookupItem[];
      organizations: MoneyLookupItem[];
    }
  | {
      view: "moneyJournal";
      offset: number;
      limit: number;
      hasMore: boolean;
      sortDir: "desc" | "asc";
      items: MoneyJournalItem[];
      initialStatement?: MoneyStatement;
    }
  | ({ view: "moneyStatement" } & MoneyStatement)
  | {
      view: "moneyDocumentAction";
      id: string;
      docType: MoneyDocType;
      command: MoneyDocumentCommand;
      posted: boolean;
      deletionMark: boolean;
      updatedStatement?: MoneyStatement;
    }
  | {
      view: "createSalaryPayout";
      payout: PersonnelSalaryPayoutItem;
      payouts?: PersonnelSalaryPayoutItem[];
      receipt: PersonnelSalaryReceipt;
      balance: PersonnelSalaryBalance;
    }
  | {
      view: "dailyReportsLookups";
      defaultWorkShiftId: string;
      workShifts: DailyReportWorkShiftLookup[];
      employees: DailyReportEmployeeLookup[];
      authors: MoneyLookupItem[];
    }
  | {
      view: "dailyReportsList";
      offset: number;
      limit: number;
      totalCount: number;
      hasMore: boolean;
      sortBy: DailyReportsSortBy;
      sortDir: "desc" | "asc";
      items: DailyReportListItem[];
    }
  | {
      view: "dailyReportGet";
      document: DailyReportDocument;
    }
  | {
      view: "dailyReportSave";
      document: DailyReportDocument;
      listItem: DailyReportListItem;
    }
  | {
      view: "dailyReportAction";
      id: string;
      command: DailyReportCommand;
      posted: boolean;
      deletionMark: boolean;
    };

const detailsRoute = /^\/api\/personnel\/gross-profit\/employees\/([^/]+)$/;
const salaryDetailsRoute = /^\/api\/personnel\/salary\/employees\/([^/]+)$/;
const salaryPayoutContextRoute = /^\/api\/personnel\/salary\/employees\/([^/]+)\/payout-context$/;
const salaryPayoutCreateRoute = /^\/api\/personnel\/salary\/employees\/([^/]+)\/payout$/;
const salaryOfficialRoute = /^\/api\/personnel\/salary\/employees\/([^/]+)\/official$/;
const dailyReportItemRoute = /^\/api\/daily-reports\/([^/]+)$/;

function parseEmployeeId(value: unknown): string {
  if (value === "unassigned") return "unassigned";
  return parseUuid(value);
}

function parseClientType(value: unknown): PersonnelClientType {
  if (value === null || value === undefined || value === "") return "all";
  if (value === "all" || value === "individual" || value === "legal") return value;
  throw new NomenclatureError(400, "invalid_personnel_query", "Некорректный фильтр типа клиентов.");
}

function parsePeriod(params: URLSearchParams): { from: string; to: string } {
  const from = params.get("from");
  const to = params.get("to");
  if (!validCalendarDate(from) || !validCalendarDate(to) || from > to) {
    throw new NomenclatureError(400, "invalid_personnel_query", "Укажите корректный период (с и по).");
  }
  return { from, to };
}

export function parsePersonnelRequest(pathname: string, searchParams: URLSearchParams): PersonnelRequest {
  if (pathname === "/api/personnel/employees") {
    for (const _key of searchParams.keys()) {
      throw new NomenclatureError(400, "invalid_personnel_query", "Неизвестные параметры запроса списка сотрудников.");
    }
    return { view: "employees" };
  }
  const allowedKeys = new Set(["from", "to", "clientType"]);
  for (const key of searchParams.keys()) {
    if (!allowedKeys.has(key) || searchParams.getAll(key).length > 1) {
      throw new NomenclatureError(400, "invalid_personnel_query", "Неизвестные параметры запроса персонала.");
    }
  }
  const { from, to } = parsePeriod(searchParams);
  const clientType = parseClientType(searchParams.get("clientType"));
  if (pathname === "/api/personnel/gross-profit") {
    return { view: "grossProfitRanking", from, to, clientType };
  }
  if (pathname === "/api/personnel/salary") {
    return { view: "salaryRanking", from, to, clientType };
  }
  if (pathname === "/api/personnel/salary/payouts") {
    return { view: "salaryPayoutHistory", from, to };
  }
  const match = detailsRoute.exec(pathname);
  if (match) {
    let rawId: string;
    try {
      rawId = decodeURIComponent(match[1]);
    } catch {
      throw new NomenclatureError(400, "invalid_personnel_query", "Некорректный идентификатор сотрудника.");
    }
    const employeeId = parseEmployeeId(rawId);
    return { view: "grossProfitDetails", employeeId, from, to, clientType };
  }
  const payoutCtxMatch = salaryPayoutContextRoute.exec(pathname);
  if (payoutCtxMatch) {
    let rawId: string;
    try {
      rawId = decodeURIComponent(payoutCtxMatch[1]);
    } catch {
      throw new NomenclatureError(400, "invalid_personnel_query", "Некорректный идентификатор сотрудника.");
    }
    const employeeId = parseUuid(rawId);
    return { view: "salaryPayoutContext", employeeId, from, to };
  }
  const salaryMatch = salaryDetailsRoute.exec(pathname);
  if (salaryMatch) {
    let rawId: string;
    try {
      rawId = decodeURIComponent(salaryMatch[1]);
    } catch {
      throw new NomenclatureError(400, "invalid_personnel_query", "Некорректный идентификатор сотрудника.");
    }
    const employeeId = parseUuid(rawId);
    return { view: "salaryDetails", employeeId, from, to, clientType };
  }
  throw new NomenclatureError(404, "not_found", "Маршрут персонала не найден.");
}

export function parseMoneyRequest(pathname: string, searchParams: URLSearchParams): PersonnelRequest {
  if (pathname === "/api/money/lookups") {
    for (const _key of searchParams.keys()) {
      throw new NomenclatureError(400, "invalid_money_query", "Неизвестные параметры запроса справочников «Деньги».");
    }
    return { view: "moneyLookups" };
  }

  if (pathname === "/api/money/statement") {
    const allowed = new Set(["date", "accountId", "accountKind"]);
    for (const key of searchParams.keys()) {
      if (!allowed.has(key) || searchParams.getAll(key).length > 1) {
        throw new NomenclatureError(400, "invalid_money_query", "Неизвестные параметры запроса ведомости.");
      }
    }
    const date = searchParams.get("date");
    if (!validCalendarDate(date)) {
      throw new NomenclatureError(400, "invalid_money_query", "Укажите корректную дату ведомости.");
    }
    const accountId = parseUuid(searchParams.get("accountId"));
    const rawKind = (searchParams.get("accountKind") ?? "").trim();
    if (rawKind !== "" && rawKind !== "cash" && rawKind !== "bank") {
      throw new NomenclatureError(400, "invalid_money_query", "Некорректный вид счёта/кассы.");
    }
    return { view: "moneyStatement", date, accountId, accountKind: rawKind as "" | "cash" | "bank" };
  }

  if (pathname === "/api/money/journal") {
    const allowed = new Set([
      "from", "to", "sortDir", "offset", "limit", "search",
      "operationId", "counterparty", "accountId", "accountKind",
      "authorId", "organizationId",
      "bank", "cash", "receipts", "expenses", "transfers",
    ]);
    for (const key of searchParams.keys()) {
      if (!allowed.has(key) || searchParams.getAll(key).length > 1) {
        throw new NomenclatureError(400, "invalid_money_query", "Неизвестные параметры запроса журнала «Банк и касса».");
      }
    }
    const from = (searchParams.get("from") ?? "").trim();
    const to = (searchParams.get("to") ?? "").trim();
    if (from && !validCalendarDate(from)) {
      throw new NomenclatureError(400, "invalid_money_query", "Некорректная дата начала периода.");
    }
    if (to && !validCalendarDate(to)) {
      throw new NomenclatureError(400, "invalid_money_query", "Некорректная дата окончания периода.");
    }
    if (from && to && from > to) {
      throw new NomenclatureError(400, "invalid_money_query", "Дата начала периода не может быть больше даты окончания.");
    }
    const rawSort = (searchParams.get("sortDir") ?? "desc").trim();
    if (rawSort !== "desc" && rawSort !== "asc") {
      throw new NomenclatureError(400, "invalid_money_query", "Некорректное направление сортировки.");
    }
    const rawOffset = searchParams.get("offset");
    const offset = rawOffset === null || rawOffset === "" ? 0 : Number(rawOffset);
    if (!Number.isInteger(offset) || offset < 0 || offset > 100_000) {
      throw new NomenclatureError(400, "invalid_money_query", "Некорректное смещение списка.");
    }
    const rawLimit = searchParams.get("limit");
    const limit = rawLimit === null || rawLimit === "" ? 100 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new NomenclatureError(400, "invalid_money_query", "Некорректный размер страницы.");
    }
    const optUuid = (name: string) => {
      const val = (searchParams.get(name) ?? "").trim();
      return val ? parseUuid(val) : "";
    };
    const rawKind = (searchParams.get("accountKind") ?? "").trim();
    if (rawKind !== "" && rawKind !== "cash" && rawKind !== "bank") {
      throw new NomenclatureError(400, "invalid_money_query", "Некорректный вид счёта/кассы.");
    }
    const boolFlag = (name: string) => {
      const val = (searchParams.get(name) ?? "").trim();
      if (val === "" || val === "0" || val === "false") return false;
      if (val === "1" || val === "true") return true;
      throw new NomenclatureError(400, "invalid_money_query", `Некорректный флаг ${name}.`);
    };
    return {
      view: "moneyJournal",
      from,
      to,
      sortDir: rawSort,
      offset,
      limit,
      search: cleanString(searchParams.get("search") ?? "", "search", 150),
      operationId: optUuid("operationId"),
      counterparty: cleanString(searchParams.get("counterparty") ?? "", "counterparty", 150),
      accountId: optUuid("accountId"),
      accountKind: rawKind as "" | "cash" | "bank",
      authorId: optUuid("authorId"),
      organizationId: optUuid("organizationId"),
      bank: boolFlag("bank"),
      cash: boolFlag("cash"),
      receipts: boolFlag("receipts"),
      expenses: boolFlag("expenses"),
      transfers: boolFlag("transfers"),
    };
  }

  throw new NomenclatureError(404, "not_found", "Маршрут раздела «Деньги» не найден.");
}

export function parseMoneyActionRequest(
  body: unknown,
  actor: { name: string; oneCUserId?: string },
): Extract<PersonnelRequest, { view: "moneyDocumentAction" }> {
  const data = objectFields(body, ["docId", "docType", "command"]);
  const docId = parseUuid(data.docId);
  const docType = data.docType;
  if (docType !== "cashReceipt" && docType !== "bankReceipt"
    && docType !== "cashExpense" && docType !== "bankExpense" && docType !== "transfer") {
    throw new NomenclatureError(400, "invalid_money_action", "Некорректный вид документа «Банк и касса».");
  }
  const command = data.command;
  if (command !== "unpost" && command !== "toggleDeletionMark") {
    throw new NomenclatureError(400, "invalid_money_action", "Некорректное действие с документом.");
  }
  const actorName = cleanString(actor.name ?? "", "actorName", 200);
  const actorUserId = actor.oneCUserId ? parseUuid(actor.oneCUserId) : undefined;
  return {
    view: "moneyDocumentAction",
    docId,
    docType,
    command,
    actorName,
    ...(actorUserId ? { actorUserId } : {}),
  };
}

function parseHhMmTime(value: unknown, field: string, allowEmpty = true): string {
  const raw = cleanString(value ?? "", field, 8);
  if (!raw) {
    if (!allowEmpty) {
      throw new NomenclatureError(400, "invalid_daily_report", `Заполните время (${field}).`);
    }
    return "";
  }
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
    throw new NomenclatureError(400, "invalid_daily_report", "Укажите время в формате ЧЧ:ММ.");
  }
  return raw;
}

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function parseDailyReportsRequest(pathname: string, searchParams: URLSearchParams): PersonnelRequest {
  if (pathname === "/api/daily-reports/lookups") {
    for (const _key of searchParams.keys()) {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Неизвестные параметры запроса справочников ежедневных отчётов.");
    }
    return { view: "dailyReportsLookups" };
  }

  if (pathname === "/api/daily-reports/list") {
    const allowed = new Set([
      "from", "to", "reportDate", "employeeId", "authorId", "workShiftId",
      "search", "sortBy", "sortDir", "offset", "limit", "tail",
    ]);
    for (const key of searchParams.keys()) {
      if (!allowed.has(key) || searchParams.getAll(key).length > 1) {
        throw new NomenclatureError(400, "invalid_daily_report_query", "Неизвестные параметры списка ежедневных отчётов.");
      }
    }
    const from = (searchParams.get("from") ?? "").trim();
    const to = (searchParams.get("to") ?? "").trim();
    const reportDate = (searchParams.get("reportDate") ?? "").trim();
    if (from && !validCalendarDate(from)) {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Некорректная дата начала периода.");
    }
    if (to && !validCalendarDate(to)) {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Некорректная дата окончания периода.");
    }
    if (from && to && from > to) {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Дата начала периода не может быть больше даты окончания.");
    }
    if (reportDate && !validCalendarDate(reportDate)) {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Некорректная дата отчёта.");
    }
    const rawSortBy = (searchParams.get("sortBy") ?? "reportDate").trim();
    if (rawSortBy !== "reportDate" && rawSortBy !== "weekday" && rawSortBy !== "posted") {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Некорректное поле сортировки.");
    }
    const rawSortDir = (searchParams.get("sortDir") ?? "desc").trim();
    if (rawSortDir !== "desc" && rawSortDir !== "asc") {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Некорректное направление сортировки.");
    }
    const rawOffset = searchParams.get("offset");
    const offset = rawOffset === null || rawOffset === "" ? 0 : Number(rawOffset);
    if (!Number.isInteger(offset) || offset < 0 || offset > 100_000) {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Некорректное смещение списка.");
    }
    const rawLimit = searchParams.get("limit");
    const limit = rawLimit === null || rawLimit === "" ? 100 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Некорректный размер страницы.");
    }
    const rawTail = (searchParams.get("tail") ?? "").trim();
    if (rawTail !== "" && rawTail !== "0" && rawTail !== "false" && rawTail !== "1" && rawTail !== "true") {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Некорректный флаг tail.");
    }
    const optUuid = (name: string) => {
      const val = (searchParams.get(name) ?? "").trim();
      return val ? parseUuid(val) : "";
    };
    return {
      view: "dailyReportsList",
      from,
      to,
      reportDate,
      employeeId: optUuid("employeeId"),
      authorId: optUuid("authorId"),
      workShiftId: optUuid("workShiftId"),
      search: cleanString(searchParams.get("search") ?? "", "search", 150),
      sortBy: rawSortBy,
      sortDir: rawSortDir,
      offset,
      limit,
      tail: rawTail === "1" || rawTail === "true",
    };
  }

  const itemMatch = dailyReportItemRoute.exec(pathname);
  if (itemMatch) {
    for (const _key of searchParams.keys()) {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Неизвестные параметры чтения ежедневного отчёта.");
    }
    let rawId: string;
    try {
      rawId = decodeURIComponent(itemMatch[1]);
    } catch {
      throw new NomenclatureError(400, "invalid_daily_report_query", "Некорректный идентификатор ежедневного отчёта.");
    }
    return { view: "dailyReportGet", id: parseUuid(rawId) };
  }

  throw new NomenclatureError(404, "not_found", "Маршрут ежедневных отчётов не найден.");
}

export function parseDailyReportSaveRequest(
  body: unknown,
  actor: { name: string; oneCUserId?: string },
): Extract<PersonnelRequest, { view: "dailyReportSave" }> {
  const data = objectFields(body, ["id", "reportDate", "date", "number", "workShiftId", "post", "rows"]);
  const id = data.id !== undefined && data.id !== "" ? parseUuid(data.id) : undefined;
  const reportDate = cleanString(data.reportDate ?? "", "reportDate", 16, false);
  if (!validCalendarDate(reportDate)) {
    throw new NomenclatureError(400, "invalid_daily_report", "Укажите корректную дату «Отчет за день».");
  }
  let date: string | undefined;
  if (data.date !== undefined && data.date !== "") {
    const cleanDate = cleanString(data.date, "date", 32, false);
    if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/.test(cleanDate) || !validCalendarDate(cleanDate.slice(0, 10))) {
      throw new NomenclatureError(400, "invalid_daily_report", "Укажите корректную дату документа.");
    }
    date = cleanDate.length === 16 ? `${cleanDate}:00` : cleanDate;
  }
  const number = data.number !== undefined && data.number !== ""
    ? cleanString(data.number, "number", 11)
    : undefined;
  const workShiftId = data.workShiftId !== undefined && data.workShiftId !== ""
    ? parseUuid(data.workShiftId)
    : undefined;
  const post = data.post === true;
  if (data.post !== undefined && typeof data.post !== "boolean") {
    throw new NomenclatureError(400, "invalid_daily_report", "Некорректный флаг проведения документа.");
  }
  if (!Array.isArray(data.rows) || data.rows.length > 500) {
    throw new NomenclatureError(400, "invalid_daily_report", "Некорректная таблица отработанного времени.");
  }
  const rows: DailyReportSaveRow[] = data.rows.map((entry, idx) => {
    const row = objectFields(entry, ["employeeId", "startTime", "endTime", "durationText"]);
    const employeeId = parseUuid(row.employeeId);
    const startTime = parseHhMmTime(row.startTime ?? "", "startTime", !post);
    const endTime = parseHhMmTime(row.endTime ?? "", "endTime", true);
    const durationText = parseHhMmTime(row.durationText ?? "", "durationText", true);
    if (startTime && endTime && timeToMinutes(endTime) < timeToMinutes(startTime)) {
      throw new NomenclatureError(
        400,
        "invalid_daily_report",
        `В строке ${idx + 1} время окончания работы не может быть меньше времени начала.`,
      );
    }
    return {
      employeeId,
      startTime,
      endTime,
      ...(durationText ? { durationText } : {}),
    };
  });
  const actorName = cleanString(actor.name ?? "", "actorName", 200);
  const actorUserId = actor.oneCUserId ? parseUuid(actor.oneCUserId) : undefined;
  return {
    view: "dailyReportSave",
    ...(id ? { id } : {}),
    reportDate,
    ...(date ? { date } : {}),
    ...(number ? { number } : {}),
    ...(workShiftId ? { workShiftId } : {}),
    post,
    rows,
    actorName,
    ...(actorUserId ? { actorUserId } : {}),
  };
}

export function parseDailyReportActionRequest(
  body: unknown,
  actor: { name: string; oneCUserId?: string },
): Extract<PersonnelRequest, { view: "dailyReportAction" }> {
  const data = objectFields(body, ["docId", "command"]);
  const docId = parseUuid(data.docId);
  const command = data.command;
  if (command !== "post" && command !== "unpost" && command !== "toggleDeletionMark") {
    throw new NomenclatureError(400, "invalid_daily_report_action", "Некорректное действие с ежедневным отчётом.");
  }
  const actorName = cleanString(actor.name ?? "", "actorName", 200);
  const actorUserId = actor.oneCUserId ? parseUuid(actor.oneCUserId) : undefined;
  return {
    view: "dailyReportAction",
    docId,
    command,
    actorName,
    ...(actorUserId ? { actorUserId } : {}),
  };
}

export function isSalaryPayoutCreatePath(pathname: string): boolean {
  return salaryPayoutCreateRoute.test(pathname);
}

export function isSalaryOfficialPath(pathname: string): boolean {
  return salaryOfficialRoute.test(pathname);
}

export function parseSalaryOfficialUpdateRequest(
  pathname: string,
  body: unknown,
): { employeeId: string; monthlyAmount: number } {
  const match = salaryOfficialRoute.exec(pathname);
  if (!match) {
    throw new NomenclatureError(404, "not_found", "Маршрут настройки белой зарплаты не найден.");
  }
  let rawId: string;
  try {
    rawId = decodeURIComponent(match[1]);
  } catch {
    throw new NomenclatureError(400, "invalid_id", "Некорректный идентификатор сотрудника.");
  }
  const employeeId = parseUuid(rawId);
  const data = objectFields(body, ["monthlyAmount"]);
  const monthlyAmount = finiteNumber(data.monthlyAmount, "monthlyAmount", 0, 10_000_000);
  return { employeeId, monthlyAmount: Math.round(monthlyAmount * 100) / 100 };
}

export function parseCreateSalaryPayoutRequest(
  pathname: string,
  body: unknown,
  issuerName = "",
  issuerUserId = "",
): Extract<PersonnelRequest, { view: "createSalaryPayout" }> {
  const match = salaryPayoutCreateRoute.exec(pathname);
  if (!match) {
    throw new NomenclatureError(404, "not_found", "Маршрут выдачи зарплаты не найден.");
  }
  let rawId: string;
  try {
    rawId = decodeURIComponent(match[1]);
  } catch {
    throw new NomenclatureError(400, "invalid_personnel_query", "Некорректный идентификатор сотрудника.");
  }
  const employeeId = parseUuid(rawId);
  const data = objectFields(body, ["cashDeskId", "amount", "allocations", "periodMonth", "from", "to", "comment"]);
  let allocations: PersonnelSalaryPayoutAllocation[] | undefined;
  let cashDeskId: string;
  let totalAmount: number;

  if (data.allocations !== undefined) {
    if (!Array.isArray(data.allocations) || data.allocations.length === 0 || data.allocations.length > 20) {
      throw new NomenclatureError(400, "invalid_personnel_query", "Укажите от 1 до 20 касс для списания зарплаты.");
    }
    const seenDesks = new Set<string>();
    allocations = data.allocations.map((entry) => {
      const row = objectFields(entry, ["cashDeskId", "amount"]);
      const deskId = parseUuid(row.cashDeskId);
      if (seenDesks.has(deskId)) {
        throw new NomenclatureError(400, "invalid_personnel_query", "Одна и та же касса указана дважды — объедините сумму в одну строку.");
      }
      seenDesks.add(deskId);
      const amt = Math.round(finiteNumber(row.amount, "amount", 0.01, 1e9) * 100) / 100;
      return { cashDeskId: deskId, amount: amt };
    });
    cashDeskId = allocations[0].cashDeskId;
    totalAmount = Math.round(allocations.reduce((s, a) => s + a.amount, 0) * 100) / 100;
  } else {
    cashDeskId = parseUuid(data.cashDeskId);
    totalAmount = Math.round(finiteNumber(data.amount, "amount", 0.01, 1e9) * 100) / 100;
  }

  if (!validCalendarDate(data.from) || !validCalendarDate(data.to) || data.from > data.to) {
    throw new NomenclatureError(400, "invalid_personnel_query", "Укажите корректный период расчёта зарплаты.");
  }
  if (!validCalendarDate(data.periodMonth)) {
    throw new NomenclatureError(400, "invalid_personnel_query", "Укажите корректный месяц начисления.");
  }
  const comment = cleanString(data.comment ?? "", "comment", 400);
  const cleanIssuer = cleanString(issuerName ?? "", "issuerName", 200);
  const cleanIssuerUserId = issuerUserId ? parseUuid(issuerUserId) : "";
  return {
    view: "createSalaryPayout",
    employeeId,
    cashDeskId,
    amount: totalAmount,
    ...(allocations ? { allocations } : {}),
    periodMonth: data.periodMonth,
    from: data.from,
    to: data.to,
    comment,
    issuerName: cleanIssuer,
    ...(cleanIssuerUserId ? { issuerUserId: cleanIssuerUserId } : {}),
  };
}

function finiteNumber(value: unknown, field: string, min = -1e15, max = 1e15): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new NomenclatureError(400, "invalid_personnel", `Некорректное числовое поле ${field}.`);
  }
  return value;
}

function cleanString(value: unknown, field: string, maxLength: number, allowEmpty = true): string {
  if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new NomenclatureError(400, "invalid_personnel", `Некорректное текстовое поле ${field}.`);
  }
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) {
    throw new NomenclatureError(400, "invalid_personnel", `Пустое поле ${field}.`);
  }
  return trimmed;
}

export function parsePersonnelResult(value: unknown): PersonnelResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректный ответ 1С по персоналу.");
  }
  const view = (value as { view?: unknown }).view;
  if (view === "grossProfitRanking") {
    const data = objectFields(value, ["view", "from", "to", "clientType", "summary", "employees"]);
    if (!validCalendarDate(data.from) || !validCalendarDate(data.to) || data.from > data.to) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный период в ответе 1С.");
    }
    const clientType = parseClientType(data.clientType);
    const summaryRaw = objectFields(data.summary, [
      "employeesCount", "liveClients", "soldQuantity", "retailAmount", "purchaseAmount", "grossProfit", "marginPercent",
    ]);
    const summary: PersonnelGrossProfitSummary = {
      employeesCount: finiteNumber(summaryRaw.employeesCount, "employeesCount", 0, 100_000),
      liveClients: finiteNumber(summaryRaw.liveClients, "liveClients", 0, 1e9),
      soldQuantity: finiteNumber(summaryRaw.soldQuantity, "soldQuantity"),
      retailAmount: finiteNumber(summaryRaw.retailAmount, "retailAmount"),
      purchaseAmount: finiteNumber(summaryRaw.purchaseAmount, "purchaseAmount"),
      grossProfit: finiteNumber(summaryRaw.grossProfit, "grossProfit"),
      marginPercent: finiteNumber(summaryRaw.marginPercent, "marginPercent", -1e6, 1e6),
    };
    if (!Array.isArray(data.employees) || data.employees.length > 5_000) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список сотрудников.");
    }
    const seenIds = new Set<string>();
    const employees: PersonnelGrossProfitEmployee[] = data.employees.map((entry) => {
      const row = objectFields(entry, [
        "id", "name", "rank", "liveClients", "soldQuantity", "retailAmount", "purchaseAmount", "grossProfit", "marginPercent",
      ]);
      const id = parseEmployeeId(row.id);
      if (seenIds.has(id)) {
        throw new NomenclatureError(400, "invalid_personnel", "Повторяющийся сотрудник в рейтинге.");
      }
      seenIds.add(id);
      return {
        id,
        name: cleanString(row.name, "name", 250, false),
        rank: finiteNumber(row.rank, "rank", 1, 100_000),
        liveClients: finiteNumber(row.liveClients, "liveClients", 0, 1e9),
        soldQuantity: finiteNumber(row.soldQuantity, "soldQuantity"),
        retailAmount: finiteNumber(row.retailAmount, "retailAmount"),
        purchaseAmount: finiteNumber(row.purchaseAmount, "purchaseAmount"),
        grossProfit: finiteNumber(row.grossProfit, "grossProfit"),
        marginPercent: finiteNumber(row.marginPercent, "marginPercent", -1e6, 1e6),
      };
    });
    return { view: "grossProfitRanking", from: data.from, to: data.to, clientType, summary, employees };
  }

  if (view === "grossProfitDetails") {
    const data = objectFields(value, ["view", "from", "to", "clientType", "employee", "items", "clients"]);
    if (!validCalendarDate(data.from) || !validCalendarDate(data.to) || data.from > data.to) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный период детализации.");
    }
    const clientType = parseClientType(data.clientType);
    const empRaw = objectFields(data.employee, [
      "id", "name", "liveClients", "soldQuantity", "retailAmount", "purchaseAmount", "grossProfit", "marginPercent",
    ]);
    const employee: PersonnelEmployeeSummary = {
      id: parseEmployeeId(empRaw.id),
      name: cleanString(empRaw.name, "employee.name", 250, false),
      liveClients: finiteNumber(empRaw.liveClients, "employee.liveClients", 0, 1e9),
      soldQuantity: finiteNumber(empRaw.soldQuantity, "employee.soldQuantity"),
      retailAmount: finiteNumber(empRaw.retailAmount, "employee.retailAmount"),
      purchaseAmount: finiteNumber(empRaw.purchaseAmount, "employee.purchaseAmount"),
      grossProfit: finiteNumber(empRaw.grossProfit, "employee.grossProfit"),
      marginPercent: finiteNumber(empRaw.marginPercent, "employee.marginPercent", -1e6, 1e6),
    };
    if (!Array.isArray(data.items) || data.items.length > 50_000) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список проданных товаров.");
    }
    const items: PersonnelGrossProfitItem[] = data.items.map((entry) => {
      const row = objectFields(entry, [
        "date", "documentName", "documentKind", "paymentMode", "clientName", "clientType", "productId",
        "productName", "article", "quantity", "retailPrice", "retailAmount",
        "purchasePrice", "purchaseAmount", "grossProfit", "sellerName", "sellerDiffers",
      ]);
      const date = cleanString(row.date, "date", 32, false);
      if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/.test(date)) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата позиции.");
      }
      if (row.documentKind !== "order" && row.documentKind !== "workOrder" && row.documentKind !== "retail") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный вид документа.");
      }
      let paymentMode: PersonnelPaymentMode | undefined;
      if (row.paymentMode !== undefined) {
        if (row.paymentMode !== "cash" && row.paymentMode !== "card") {
          throw new NomenclatureError(400, "invalid_personnel", "Некорректный способ оплаты в позиции.");
        }
        paymentMode = row.paymentMode;
      }
      if (row.clientType !== "individual" && row.clientType !== "legal") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный тип клиента в позиции.");
      }
      if (typeof row.sellerDiffers !== "boolean") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный признак отличия продавца.");
      }
      const productId = row.productId === "" ? "" : parseUuid(row.productId);
      const item: PersonnelGrossProfitItem = {
        date,
        documentName: cleanString(row.documentName, "documentName", 300),
        documentKind: row.documentKind,
        clientName: cleanString(row.clientName, "clientName", 300),
        clientType: row.clientType,
        productId,
        productName: cleanString(row.productName, "productName", 500),
        article: cleanString(row.article, "article", 100),
        quantity: finiteNumber(row.quantity, "quantity"),
        retailPrice: finiteNumber(row.retailPrice, "retailPrice"),
        retailAmount: finiteNumber(row.retailAmount, "retailAmount"),
        purchasePrice: finiteNumber(row.purchasePrice, "purchasePrice"),
        purchaseAmount: finiteNumber(row.purchaseAmount, "purchaseAmount"),
        grossProfit: finiteNumber(row.grossProfit, "grossProfit"),
        sellerName: cleanString(row.sellerName, "sellerName", 300),
        sellerDiffers: row.sellerDiffers,
      };
      if (paymentMode !== undefined) item.paymentMode = paymentMode;
      return item;
    });
    let clients: PersonnelGrossProfitClient[] | undefined;
    if (data.clients !== undefined) {
      if (!Array.isArray(data.clients) || data.clients.length > 20_000) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный список уникальных клиентов.");
      }
      const seenClients = new Set<string>();
      clients = data.clients.map((entry) => {
        const row = objectFields(entry, ["id", "name", "clientType", "brand", "model", "plate", "phone"]);
        const id = parseUuid(row.id);
        if (seenClients.has(id)) {
          throw new NomenclatureError(400, "invalid_personnel", "Повторяющийся клиент в списке.");
        }
        seenClients.add(id);
        if (row.clientType !== "individual" && row.clientType !== "legal") {
          throw new NomenclatureError(400, "invalid_personnel", "Некорректный тип уникального клиента.");
        }
        return {
          id,
          name: cleanString(row.name, "client.name", 300),
          clientType: row.clientType,
          brand: cleanString(row.brand, "client.brand", 120),
          model: cleanString(row.model, "client.model", 120),
          plate: cleanString(row.plate, "client.plate", 50),
          phone: cleanString(row.phone, "client.phone", 60),
        };
      });
    }
    return clients === undefined
      ? { view: "grossProfitDetails", from: data.from, to: data.to, clientType, employee, items }
      : { view: "grossProfitDetails", from: data.from, to: data.to, clientType, employee, items, clients };
  }

  if (view === "employees") {
    const data = objectFields(value, ["view", "items"]);
    if (!Array.isArray(data.items) || data.items.length > 10_000) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список сотрудников 1С.");
    }
    const seenIds = new Set<string>();
    const items: PersonnelEmployeeRecord[] = data.items.map((entry) => {
      const row = objectFields(entry, [
        "id", "parentId", "isGroup", "code", "name", "deletionMark", "invalid", "inArchive",
        "isMainResponsible", "salary", "salaryCurrency", "position", "hireDate", "dismissDate",
        "department", "organization",
      ]);
      const id = parseUuid(row.id);
      if (seenIds.has(id)) {
        throw new NomenclatureError(400, "invalid_personnel", "Повторяющийся сотрудник в справочнике.");
      }
      seenIds.add(id);
      const parentId = row.parentId === "" || row.parentId === null || row.parentId === undefined
        ? ""
        : parseUuid(row.parentId);
      for (const flagKey of ["isGroup", "deletionMark", "invalid", "inArchive", "isMainResponsible"] as const) {
        if (typeof row[flagKey] !== "boolean") {
          throw new NomenclatureError(400, "invalid_personnel", `Некорректное логическое поле ${flagKey}.`);
        }
      }
      let salary: number | null = null;
      if (row.salary !== null && row.salary !== undefined) {
        salary = finiteNumber(row.salary, "salary", 0, 1e12);
      }
      const hireDate = cleanString(row.hireDate ?? "", "hireDate", 16);
      if (hireDate && !validCalendarDate(hireDate)) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата приема сотрудника.");
      }
      const dismissDate = cleanString(row.dismissDate ?? "", "dismissDate", 16);
      if (dismissDate && !validCalendarDate(dismissDate)) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата увольнения сотрудника.");
      }
      return {
        id,
        parentId,
        isGroup: row.isGroup as boolean,
        code: cleanString(row.code ?? "", "code", 50),
        name: cleanString(row.name, "name", 250, false),
        deletionMark: row.deletionMark as boolean,
        invalid: row.invalid as boolean,
        inArchive: row.inArchive as boolean,
        isMainResponsible: row.isMainResponsible as boolean,
        salary,
        salaryCurrency: cleanString(row.salaryCurrency ?? "", "salaryCurrency", 30),
        position: cleanString(row.position ?? "", "position", 200),
        hireDate,
        dismissDate,
        department: cleanString(row.department ?? "", "department", 200),
        organization: cleanString(row.organization ?? "", "organization", 200),
      };
    });
    return { view: "employees", items };
  }

  if (view === "salaryRanking") {
    const data = objectFields(value, ["view", "from", "to", "clientType", "summary", "employees"]);
    if (!validCalendarDate(data.from) || !validCalendarDate(data.to) || data.from > data.to) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный период в ответе 1С по зарплате.");
    }
    const clientType = parseClientType(data.clientType);
    const summaryRaw = objectFields(data.summary, [
      "employeesCount", "activeEmployeesCount", "liveClients", "workOrdersCount",
      "worksCount", "worksTotal", "salaryAmount", "companyAmount", "salaryPercent", "companyPercent",
      "officialAmount", "cashAccruedAmount",
      "previousOverpayment", "paidAmount", "availableAmount", "overpaymentAmount",
    ]);
    const summary: PersonnelSalarySummary = {
      employeesCount: finiteNumber(summaryRaw.employeesCount, "employeesCount", 0, 100_000),
      activeEmployeesCount: finiteNumber(summaryRaw.activeEmployeesCount, "activeEmployeesCount", 0, 100_000),
      liveClients: finiteNumber(summaryRaw.liveClients, "liveClients", 0, 1e9),
      workOrdersCount: finiteNumber(summaryRaw.workOrdersCount, "workOrdersCount", 0, 1e9),
      worksCount: finiteNumber(summaryRaw.worksCount, "worksCount", 0, 1e9),
      worksTotal: finiteNumber(summaryRaw.worksTotal, "worksTotal"),
      salaryAmount: finiteNumber(summaryRaw.salaryAmount, "salaryAmount"),
      companyAmount: finiteNumber(summaryRaw.companyAmount, "companyAmount"),
      salaryPercent: finiteNumber(summaryRaw.salaryPercent, "salaryPercent", 0, 100),
      companyPercent: finiteNumber(summaryRaw.companyPercent, "companyPercent", 0, 100),
      ...(summaryRaw.officialAmount !== undefined ? { officialAmount: finiteNumber(summaryRaw.officialAmount, "officialAmount", 0) } : {}),
      ...(summaryRaw.cashAccruedAmount !== undefined ? { cashAccruedAmount: finiteNumber(summaryRaw.cashAccruedAmount, "cashAccruedAmount", 0) } : {}),
      ...(summaryRaw.previousOverpayment !== undefined ? { previousOverpayment: finiteNumber(summaryRaw.previousOverpayment, "previousOverpayment", 0) } : {}),
      ...(summaryRaw.paidAmount !== undefined ? { paidAmount: finiteNumber(summaryRaw.paidAmount, "paidAmount", 0) } : {}),
      ...(summaryRaw.availableAmount !== undefined ? { availableAmount: finiteNumber(summaryRaw.availableAmount, "availableAmount", 0) } : {}),
      ...(summaryRaw.overpaymentAmount !== undefined ? { overpaymentAmount: finiteNumber(summaryRaw.overpaymentAmount, "overpaymentAmount", 0) } : {}),
    };
    if (!Array.isArray(data.employees) || data.employees.length > 5_000) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список сотрудников по зарплате.");
    }
    const seenIds = new Set<string>();
    const employees: PersonnelSalaryEmployee[] = data.employees.map((entry) => {
      const row = objectFields(entry, [
        "id", "name", "rank",
        "category", "payModel", "position", "hireDate", "beforeHire",
        "hourlyRate", "monthlySalary", "officialMonthly", "officialAmount", "cashAccruedAmount",
        "workedHours", "workedDaysCount",
        "liveClients", "workOrdersCount", "worksCount",
        "worksTotal", "salaryAmount", "companyAmount", "salaryPercent", "companyPercent",
        "previousOverpayment", "paidAmount", "availableAmount", "overpaymentAmount",
      ]);
      const id = parseUuid(row.id);
      if (seenIds.has(id)) {
        throw new NomenclatureError(400, "invalid_personnel", "Повторяющийся сотрудник в списке зарплат.");
      }
      seenIds.add(id);
      const category = parseOptionalSalaryCategory(row.category);
      const payModel = parseOptionalSalaryPayModel(row.payModel);
      const hireDate = row.hireDate !== undefined ? cleanString(row.hireDate, "hireDate", 16) : undefined;
      if (hireDate && !validCalendarDate(hireDate)) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата приема сотрудника.");
      }
      if (row.beforeHire !== undefined && typeof row.beforeHire !== "boolean") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный флаг beforeHire.");
      }
      return {
        id,
        name: cleanString(row.name, "name", 250, false),
        rank: finiteNumber(row.rank, "rank", 1, 100_000),
        ...(category !== undefined ? { category } : {}),
        ...(payModel !== undefined ? { payModel } : {}),
        ...(row.position !== undefined ? { position: cleanString(row.position, "position", 200) } : {}),
        ...(hireDate !== undefined ? { hireDate } : {}),
        ...(row.beforeHire !== undefined ? { beforeHire: row.beforeHire } : {}),
        ...(row.hourlyRate !== undefined ? { hourlyRate: finiteNumber(row.hourlyRate, "hourlyRate", 0, 1e9) } : {}),
        ...(row.monthlySalary !== undefined ? { monthlySalary: finiteNumber(row.monthlySalary, "monthlySalary", 0, 1e9) } : {}),
        ...(row.officialMonthly !== undefined ? { officialMonthly: finiteNumber(row.officialMonthly, "officialMonthly", 0, 1e9) } : {}),
        ...(row.officialAmount !== undefined ? { officialAmount: finiteNumber(row.officialAmount, "officialAmount", 0, 1e12) } : {}),
        ...(row.cashAccruedAmount !== undefined ? { cashAccruedAmount: finiteNumber(row.cashAccruedAmount, "cashAccruedAmount", 0, 1e12) } : {}),
        ...(row.workedHours !== undefined ? { workedHours: finiteNumber(row.workedHours, "workedHours", 0, 1e6) } : {}),
        ...(row.workedDaysCount !== undefined ? { workedDaysCount: finiteNumber(row.workedDaysCount, "workedDaysCount", 0, 1e5) } : {}),
        liveClients: finiteNumber(row.liveClients, "liveClients", 0, 1e9),
        workOrdersCount: finiteNumber(row.workOrdersCount, "workOrdersCount", 0, 1e9),
        worksCount: finiteNumber(row.worksCount, "worksCount", 0, 1e9),
        worksTotal: finiteNumber(row.worksTotal, "worksTotal"),
        salaryAmount: finiteNumber(row.salaryAmount, "salaryAmount"),
        companyAmount: finiteNumber(row.companyAmount, "companyAmount"),
        salaryPercent: finiteNumber(row.salaryPercent, "salaryPercent", 0, 100),
        companyPercent: finiteNumber(row.companyPercent, "companyPercent", 0, 100),
        ...(row.previousOverpayment !== undefined ? { previousOverpayment: finiteNumber(row.previousOverpayment, "previousOverpayment", 0) } : {}),
        ...(row.paidAmount !== undefined ? { paidAmount: finiteNumber(row.paidAmount, "paidAmount", 0) } : {}),
        ...(row.availableAmount !== undefined ? { availableAmount: finiteNumber(row.availableAmount, "availableAmount", 0) } : {}),
        ...(row.overpaymentAmount !== undefined ? { overpaymentAmount: finiteNumber(row.overpaymentAmount, "overpaymentAmount", 0) } : {}),
      };
    });
    return { view: "salaryRanking", from: data.from, to: data.to, clientType, summary, employees };
  }

  if (view === "salaryDetails") {
    const data = objectFields(value, ["view", "from", "to", "clientType", "employee", "items", "clients", "payouts", "workedDays"]);
    if (!validCalendarDate(data.from) || !validCalendarDate(data.to) || data.from > data.to) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный период детализации зарплаты.");
    }
    const clientType = parseClientType(data.clientType);
    const empRaw = objectFields(data.employee, [
      "id", "name",
      "category", "payModel", "position", "hireDate", "beforeHire",
      "hourlyRate", "monthlySalary", "officialMonthly", "officialAmount", "cashAccruedAmount",
      "workedHours", "workedDaysCount",
      "organizationName", "organizationInn",
      "liveClients", "workOrdersCount", "worksCount",
      "worksTotal", "salaryAmount", "companyAmount", "salaryPercent", "companyPercent",
      "previousOverpayment", "paidAmount", "availableAmount", "overpaymentAmount",
    ]);
    const empCategory = parseOptionalSalaryCategory(empRaw.category);
    const empPayModel = parseOptionalSalaryPayModel(empRaw.payModel);
    const empHireDate = empRaw.hireDate !== undefined ? cleanString(empRaw.hireDate, "employee.hireDate", 16) : undefined;
    if (empHireDate && !validCalendarDate(empHireDate)) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата приема сотрудника.");
    }
    if (empRaw.beforeHire !== undefined && typeof empRaw.beforeHire !== "boolean") {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный флаг beforeHire.");
    }
    const employee: PersonnelSalaryEmployeeSummary = {
      id: parseUuid(empRaw.id),
      name: cleanString(empRaw.name, "employee.name", 250, false),
      ...(empCategory !== undefined ? { category: empCategory } : {}),
      ...(empPayModel !== undefined ? { payModel: empPayModel } : {}),
      ...(empRaw.position !== undefined ? { position: cleanString(empRaw.position, "employee.position", 200) } : {}),
      ...(empHireDate !== undefined ? { hireDate: empHireDate } : {}),
      ...(empRaw.beforeHire !== undefined ? { beforeHire: empRaw.beforeHire } : {}),
      ...(empRaw.hourlyRate !== undefined ? { hourlyRate: finiteNumber(empRaw.hourlyRate, "employee.hourlyRate", 0, 1e9) } : {}),
      ...(empRaw.monthlySalary !== undefined ? { monthlySalary: finiteNumber(empRaw.monthlySalary, "employee.monthlySalary", 0, 1e9) } : {}),
      ...(empRaw.officialMonthly !== undefined ? { officialMonthly: finiteNumber(empRaw.officialMonthly, "employee.officialMonthly", 0, 1e9) } : {}),
      ...(empRaw.officialAmount !== undefined ? { officialAmount: finiteNumber(empRaw.officialAmount, "employee.officialAmount", 0, 1e12) } : {}),
      ...(empRaw.cashAccruedAmount !== undefined ? { cashAccruedAmount: finiteNumber(empRaw.cashAccruedAmount, "employee.cashAccruedAmount", 0, 1e12) } : {}),
      ...(empRaw.workedHours !== undefined ? { workedHours: finiteNumber(empRaw.workedHours, "employee.workedHours", 0, 1e6) } : {}),
      ...(empRaw.workedDaysCount !== undefined ? { workedDaysCount: finiteNumber(empRaw.workedDaysCount, "employee.workedDaysCount", 0, 1e5) } : {}),
      ...(empRaw.organizationName !== undefined ? { organizationName: cleanString(empRaw.organizationName, "employee.organizationName", 300) } : {}),
      ...(empRaw.organizationInn !== undefined ? { organizationInn: cleanString(empRaw.organizationInn, "employee.organizationInn", 30) } : {}),
      liveClients: finiteNumber(empRaw.liveClients, "employee.liveClients", 0, 1e9),
      workOrdersCount: finiteNumber(empRaw.workOrdersCount, "employee.workOrdersCount", 0, 1e9),
      worksCount: finiteNumber(empRaw.worksCount, "employee.worksCount", 0, 1e9),
      worksTotal: finiteNumber(empRaw.worksTotal, "employee.worksTotal"),
      salaryAmount: finiteNumber(empRaw.salaryAmount, "employee.salaryAmount"),
      companyAmount: finiteNumber(empRaw.companyAmount, "employee.companyAmount"),
      salaryPercent: finiteNumber(empRaw.salaryPercent, "employee.salaryPercent", 0, 100),
      companyPercent: finiteNumber(empRaw.companyPercent, "employee.companyPercent", 0, 100),
      ...(empRaw.previousOverpayment !== undefined ? { previousOverpayment: finiteNumber(empRaw.previousOverpayment, "employee.previousOverpayment", 0) } : {}),
      ...(empRaw.paidAmount !== undefined ? { paidAmount: finiteNumber(empRaw.paidAmount, "employee.paidAmount", 0) } : {}),
      ...(empRaw.availableAmount !== undefined ? { availableAmount: finiteNumber(empRaw.availableAmount, "employee.availableAmount", 0) } : {}),
      ...(empRaw.overpaymentAmount !== undefined ? { overpaymentAmount: finiteNumber(empRaw.overpaymentAmount, "employee.overpaymentAmount", 0) } : {}),
    };
    if (!Array.isArray(data.items) || data.items.length > 50_000) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список выполненных работ.");
    }
    const items: PersonnelSalaryWorkItem[] = data.items.map((entry) => {
      const row = objectFields(entry, [
        "date", "documentId", "documentName", "paymentMode", "clientName", "clientType",
        "workId", "workName", "quantity", "documentAmount", "workAmount", "salaryAmount", "companyAmount",
      ]);
      const date = cleanString(row.date, "date", 32, false);
      if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/.test(date)) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата работы.");
      }
      if (row.paymentMode !== "cash" && row.paymentMode !== "card") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный способ оплаты работы.");
      }
      if (row.clientType !== "individual" && row.clientType !== "legal") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный тип клиента работы.");
      }
      return {
        date,
        documentId: row.documentId === "" ? "" : parseUuid(row.documentId),
        documentName: cleanString(row.documentName, "documentName", 300),
        paymentMode: row.paymentMode,
        clientName: cleanString(row.clientName, "clientName", 300),
        clientType: row.clientType,
        workId: row.workId === "" ? "" : parseUuid(row.workId),
        workName: cleanString(row.workName, "workName", 500),
        quantity: finiteNumber(row.quantity, "quantity"),
        documentAmount: finiteNumber(row.documentAmount, "documentAmount"),
        workAmount: finiteNumber(row.workAmount, "workAmount"),
        salaryAmount: finiteNumber(row.salaryAmount, "salaryAmount"),
        companyAmount: finiteNumber(row.companyAmount, "companyAmount"),
      };
    });
    let clients: PersonnelGrossProfitClient[] | undefined;
    if (data.clients !== undefined) {
      if (!Array.isArray(data.clients) || data.clients.length > 20_000) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный список уникальных клиентов.");
      }
      const seenClients = new Set<string>();
      clients = data.clients.map((entry) => {
        const row = objectFields(entry, ["id", "name", "clientType", "brand", "model", "plate", "phone"]);
        const id = parseUuid(row.id);
        if (seenClients.has(id)) {
          throw new NomenclatureError(400, "invalid_personnel", "Повторяющийся клиент в списке.");
        }
        seenClients.add(id);
        if (row.clientType !== "individual" && row.clientType !== "legal") {
          throw new NomenclatureError(400, "invalid_personnel", "Некорректный тип уникального клиента.");
        }
        return {
          id,
          name: cleanString(row.name, "client.name", 300),
          clientType: row.clientType,
          brand: cleanString(row.brand, "client.brand", 120),
          model: cleanString(row.model, "client.model", 120),
          plate: cleanString(row.plate, "client.plate", 50),
          phone: cleanString(row.phone, "client.phone", 60),
        };
      });
    }
    let payouts: PersonnelSalaryPayoutItem[] | undefined;
    if (data.payouts !== undefined) {
      if (!Array.isArray(data.payouts) || data.payouts.length > 5_000) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный список выплат зарплаты.");
      }
      payouts = data.payouts.map((entry) => parseSalaryPayoutItem(entry));
    }
    let workedDays: PersonnelSalaryWorkedDayItem[] | undefined;
    if (data.workedDays !== undefined) {
      if (!Array.isArray(data.workedDays) || data.workedDays.length > 5_000) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный список отработанных дней.");
      }
      workedDays = data.workedDays.map((entry) => {
        const row = objectFields(entry, [
          "documentId", "documentNumber", "reportDate", "weekdayName",
          "startTime", "endTime", "hours", "hoursText", "hourlyRate", "amount",
        ]);
        const reportDate = cleanString(row.reportDate ?? "", "workedDay.reportDate", 16);
        if (reportDate && !validCalendarDate(reportDate)) {
          throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата отработанного дня.");
        }
        return {
          documentId: row.documentId === "" || row.documentId === undefined ? "" : parseUuid(row.documentId),
          documentNumber: cleanString(row.documentNumber ?? "", "workedDay.documentNumber", 50),
          reportDate,
          weekdayName: cleanString(row.weekdayName ?? "", "workedDay.weekdayName", 32),
          startTime: cleanString(row.startTime ?? "", "workedDay.startTime", 10),
          endTime: cleanString(row.endTime ?? "", "workedDay.endTime", 10),
          hours: finiteNumber(row.hours, "workedDay.hours", 0, 240),
          hoursText: cleanString(row.hoursText ?? "", "workedDay.hoursText", 30),
          hourlyRate: finiteNumber(row.hourlyRate, "workedDay.hourlyRate", 0, 1e9),
          amount: finiteNumber(row.amount, "workedDay.amount", 0, 1e12),
        };
      });
    }
    return {
      view: "salaryDetails",
      from: data.from,
      to: data.to,
      clientType,
      employee,
      items,
      ...(clients === undefined ? {} : { clients }),
      ...(payouts === undefined ? {} : { payouts }),
      ...(workedDays === undefined ? {} : { workedDays }),
    };
  }

  if (view === "salaryPayoutContext") {
    const data = objectFields(value, [
      "view", "from", "to", "defaultPeriodMonth", "defaultCashDeskId",
      "organization", "employee", "balance", "cashDesks",
    ]);
    if (!validCalendarDate(data.from) || !validCalendarDate(data.to) || data.from > data.to) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный период контекста выдачи.");
    }
    if (!validCalendarDate(data.defaultPeriodMonth)) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный месяц начисления по умолчанию.");
    }
    const defaultCashDeskId = data.defaultCashDeskId === "" ? "" : parseUuid(data.defaultCashDeskId);
    const orgRaw = objectFields(data.organization, ["id", "name", "inn"]);
    const empRaw = objectFields(data.employee, [
      "id", "name", "position", "category", "payModel",
      "hourlyRate", "monthlySalary", "workedHours", "workedDaysCount",
    ]);
    const ctxCategory = parseOptionalSalaryCategory(empRaw.category);
    const ctxPayModel = parseOptionalSalaryPayModel(empRaw.payModel);
    const balance = parseSalaryBalance(data.balance);
    if (!Array.isArray(data.cashDesks) || data.cashDesks.length > 500) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список касс 1С.");
    }
    const seenDesks = new Set<string>();
    const cashDesks: PersonnelSalaryCashDesk[] = data.cashDesks.map((entry) => {
      const row = objectFields(entry, ["id", "name", "currency", "balance"]);
      const id = parseUuid(row.id);
      if (seenDesks.has(id)) {
        throw new NomenclatureError(400, "invalid_personnel", "Повторяющаяся касса в списке.");
      }
      seenDesks.add(id);
      return {
        id,
        name: cleanString(row.name, "cashDesk.name", 200, false),
        currency: cleanString(row.currency ?? "", "cashDesk.currency", 30),
        balance: finiteNumber(row.balance, "cashDesk.balance"),
      };
    });
    return {
      view: "salaryPayoutContext",
      from: data.from,
      to: data.to,
      defaultPeriodMonth: data.defaultPeriodMonth,
      defaultCashDeskId,
      organization: {
        id: orgRaw.id === "" ? "" : parseUuid(orgRaw.id),
        name: cleanString(orgRaw.name ?? "", "organization.name", 300),
        inn: cleanString(orgRaw.inn ?? "", "organization.inn", 30),
      },
      employee: {
        id: parseUuid(empRaw.id),
        name: cleanString(empRaw.name, "employee.name", 250, false),
        position: cleanString(empRaw.position ?? "", "employee.position", 200),
        ...(ctxCategory !== undefined ? { category: ctxCategory } : {}),
        ...(ctxPayModel !== undefined ? { payModel: ctxPayModel } : {}),
        ...(empRaw.hourlyRate !== undefined ? { hourlyRate: finiteNumber(empRaw.hourlyRate, "employee.hourlyRate", 0, 1e9) } : {}),
        ...(empRaw.monthlySalary !== undefined ? { monthlySalary: finiteNumber(empRaw.monthlySalary, "employee.monthlySalary", 0, 1e9) } : {}),
        ...(empRaw.workedHours !== undefined ? { workedHours: finiteNumber(empRaw.workedHours, "employee.workedHours", 0, 1e6) } : {}),
        ...(empRaw.workedDaysCount !== undefined ? { workedDaysCount: finiteNumber(empRaw.workedDaysCount, "employee.workedDaysCount", 0, 1e5) } : {}),
      },
      balance,
      cashDesks,
    };
  }

  if (view === "salaryPayoutHistory") {
    const data = objectFields(value, ["view", "from", "to", "summary", "items"]);
    if (!validCalendarDate(data.from) || !validCalendarDate(data.to) || data.from > data.to) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный период истории выплат.");
    }
    const sumRaw = objectFields(data.summary, ["payoutsCount", "employeesCount", "totalAmount", "byCashDesk"]);
    if (!Array.isArray(sumRaw.byCashDesk) || sumRaw.byCashDesk.length > 500) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректная сводка по кассам.");
    }
    const byCashDesk: PersonnelSalaryPayoutHistoryCashDesk[] = sumRaw.byCashDesk.map((entry) => {
      const row = objectFields(entry, ["cashDeskId", "cashDeskName", "payoutsCount", "totalAmount"]);
      return {
        cashDeskId: row.cashDeskId === "" ? "" : parseUuid(row.cashDeskId),
        cashDeskName: cleanString(row.cashDeskName ?? "", "byCashDesk.cashDeskName", 200),
        payoutsCount: finiteNumber(row.payoutsCount, "byCashDesk.payoutsCount", 0, 1e7),
        totalAmount: finiteNumber(row.totalAmount, "byCashDesk.totalAmount", 0),
      };
    });
    const summary: PersonnelSalaryPayoutHistorySummary = {
      payoutsCount: finiteNumber(sumRaw.payoutsCount, "summary.payoutsCount", 0, 1e7),
      employeesCount: finiteNumber(sumRaw.employeesCount, "summary.employeesCount", 0, 1e6),
      totalAmount: finiteNumber(sumRaw.totalAmount, "summary.totalAmount", 0),
      byCashDesk,
    };
    if (!Array.isArray(data.items) || data.items.length > 10_000) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список истории выплат.");
    }
    const items: PersonnelSalaryPayoutHistoryItem[] = data.items.map((entry) => {
      const row = objectFields(entry, [
        "documentId", "documentNumber", "documentName", "date", "periodMonth",
        "employeeId", "employeeName", "employeePosition",
        "cashDeskId", "cashDeskName", "organizationName", "organizationInn",
        "issuerName", "amount", "reason", "comment",
      ]);
      const base = parseSalaryPayoutItem({
        documentId: row.documentId,
        documentNumber: row.documentNumber,
        documentName: row.documentName,
        date: row.date,
        periodMonth: row.periodMonth,
        cashDeskId: row.cashDeskId,
        cashDeskName: row.cashDeskName,
        organizationName: row.organizationName,
        organizationInn: row.organizationInn,
        amount: row.amount,
        reason: row.reason,
        comment: row.comment,
      });
      return {
        ...base,
        employeeId: row.employeeId === "" ? "" : parseUuid(row.employeeId),
        employeeName: cleanString(row.employeeName ?? "", "history.employeeName", 250),
        employeePosition: cleanString(row.employeePosition ?? "", "history.employeePosition", 200),
        issuerName: cleanString(row.issuerName ?? "", "history.issuerName", 200),
      };
    });
    return { view: "salaryPayoutHistory", from: data.from, to: data.to, summary, items };
  }

  if (view === "moneyLookups") {
    const data = objectFields(value, ["view", "accounts", "operations", "authors", "organizations"]);
    const parseSimpleList = (raw: unknown, label: string): MoneyLookupItem[] => {
      if (!Array.isArray(raw) || raw.length > 5_000) {
        throw new NomenclatureError(400, "invalid_personnel", `Некорректный справочник ${label}.`);
      }
      return raw.map((entry) => {
        const row = objectFields(entry, ["id", "name"]);
        return { id: parseUuid(row.id), name: cleanString(row.name, `${label}.name`, 250, false) };
      });
    };
    if (!Array.isArray(data.accounts) || data.accounts.length > 2_000) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список счетов и касс.");
    }
    const accounts: MoneyAccountLookupItem[] = data.accounts.map((entry) => {
      const row = objectFields(entry, ["id", "name", "kind"]);
      if (row.kind !== "cash" && row.kind !== "bank") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный тип счёта/кассы.");
      }
      return { id: parseUuid(row.id), name: cleanString(row.name, "accounts.name", 250, false), kind: row.kind };
    });
    return {
      view: "moneyLookups",
      accounts,
      operations: parseSimpleList(data.operations, "operations"),
      authors: parseSimpleList(data.authors, "authors"),
      organizations: parseSimpleList(data.organizations, "organizations"),
    };
  }

  if (view === "moneyStatement") {
    const data = objectFields(value, [
      "view", "date", "accountId", "accountName", "accountKind",
      "openingBalance", "income", "expense", "closingBalance",
    ]);
    return { view: "moneyStatement", ...parseMoneyStatement(data) };
  }

  if (view === "moneyDocumentAction") {
    const data = objectFields(value, [
      "view", "id", "docType", "command", "posted", "deletionMark", "updatedStatement",
    ]);
    const docType = data.docType;
    if (docType !== "cashReceipt" && docType !== "bankReceipt"
      && docType !== "cashExpense" && docType !== "bankExpense" && docType !== "transfer") {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный вид документа в ответе 1С.");
    }
    const command = data.command;
    if (command !== "unpost" && command !== "toggleDeletionMark") {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректное действие в ответе 1С.");
    }
    if (typeof data.posted !== "boolean" || typeof data.deletionMark !== "boolean") {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректные статусы документа в ответе 1С.");
    }
    const updatedStatement = data.updatedStatement === undefined || data.updatedStatement === null
      ? undefined
      : parseMoneyStatement(objectFields(data.updatedStatement, [
          "date", "accountId", "accountName", "accountKind",
          "openingBalance", "income", "expense", "closingBalance",
        ]));
    return {
      view: "moneyDocumentAction",
      id: parseUuid(data.id),
      docType,
      command,
      posted: data.posted,
      deletionMark: data.deletionMark,
      ...(updatedStatement ? { updatedStatement } : {}),
    };
  }

  if (view === "moneyJournal") {
    const data = objectFields(value, ["view", "offset", "limit", "hasMore", "sortDir", "items", "initialStatement"]);
    const offset = finiteNumber(data.offset, "moneyJournal.offset", 0, 100_000);
    const limit = finiteNumber(data.limit, "moneyJournal.limit", 1, 200);
    if (typeof data.hasMore !== "boolean") {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный флаг hasMore.");
    }
    if (data.sortDir !== "desc" && data.sortDir !== "asc") {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректная сортировка журнала.");
    }
    if (!Array.isArray(data.items) || data.items.length > 500) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список документов «Банк и касса».");
    }
    const items: MoneyJournalItem[] = data.items.map((entry) => {
      const row = objectFields(entry, [
        "id", "docType", "number", "date", "posted", "deletionMark",
        "channelLabel", "direction", "operationName", "amount",
        "counterpartyName", "accountId", "accountName", "accountKind",
        "authorName", "organizationName", "comment", "purpose",
      ]);
      const docType = row.docType;
      if (docType !== "cashReceipt" && docType !== "bankReceipt"
        && docType !== "cashExpense" && docType !== "bankExpense" && docType !== "transfer") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный вид денежного документа.");
      }
      const direction = row.direction;
      if (direction !== "receipt" && direction !== "expense" && direction !== "transfer") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректное направление движения ДС.");
      }
      if (row.accountKind !== "cash" && row.accountKind !== "bank") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный вид счёта/кассы в строке.");
      }
      if (typeof row.posted !== "boolean" || typeof row.deletionMark !== "boolean") {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректные статусы документа.");
      }
      const date = cleanString(row.date, "money.date", 32, false);
      if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/.test(date)) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата денежного документа.");
      }
      return {
        id: parseUuid(row.id),
        docType,
        number: cleanString(row.number ?? "", "money.number", 50),
        date,
        posted: row.posted,
        deletionMark: row.deletionMark,
        channelLabel: cleanString(row.channelLabel ?? "", "money.channelLabel", 30),
        direction,
        operationName: cleanString(row.operationName ?? "", "money.operationName", 200),
        amount: finiteNumber(row.amount, "money.amount"),
        counterpartyName: cleanString(row.counterpartyName ?? "", "money.counterpartyName", 250),
        accountId: row.accountId === "" ? "" : parseUuid(row.accountId),
        accountName: cleanString(row.accountName ?? "", "money.accountName", 250),
        accountKind: row.accountKind,
        authorName: cleanString(row.authorName ?? "", "money.authorName", 200),
        organizationName: cleanString(row.organizationName ?? "", "money.organizationName", 250),
        comment: cleanString(row.comment ?? "", "money.comment", 400),
        purpose: cleanString(row.purpose ?? "", "money.purpose", 400),
      };
    });
    const initialStatement = data.initialStatement === undefined || data.initialStatement === null
      ? undefined
      : parseMoneyStatement(objectFields(data.initialStatement, [
          "date", "accountId", "accountName", "accountKind",
          "openingBalance", "income", "expense", "closingBalance",
        ]));
    return {
      view: "moneyJournal",
      offset,
      limit,
      hasMore: data.hasMore,
      sortDir: data.sortDir,
      items,
      ...(initialStatement ? { initialStatement } : {}),
    };
  }

  if (view === "createSalaryPayout") {
    const data = objectFields(value, ["view", "payout", "payouts", "receipt", "balance"]);
    const payout = parseSalaryPayoutItem(data.payout);
    let payouts: PersonnelSalaryPayoutItem[] | undefined;
    if (data.payouts !== undefined) {
      if (!Array.isArray(data.payouts) || data.payouts.length === 0 || data.payouts.length > 50) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректный список проведённых РКО.");
      }
      payouts = data.payouts.map((entry) => parseSalaryPayoutItem(entry));
    }
    const balance = parseSalaryBalance(data.balance);
    const recRaw = objectFields(data.receipt, [
      "documentNumber", "documentDate", "organizationName", "organizationInn",
      "cashDeskName", "allocations",
      "employeeName", "employeePosition",
      "payModel", "hourlyRate", "monthlySalary", "officialAmount", "cashAccruedAmount", "workedHours", "workedDaysCount",
      "periodFrom", "periodTo", "periodMonth",
      "worksTotal", "salaryAmount", "companyAmount", "previousOverpayment", "paidBefore",
      "amount", "availableAfter", "overpaymentAfter", "issuerName", "reason", "comment",
    ]);
    const documentDate = cleanString(recRaw.documentDate, "receipt.documentDate", 32, false);
    if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/.test(documentDate)) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата квитанции.");
    }
    if (!validCalendarDate(recRaw.periodFrom) || !validCalendarDate(recRaw.periodTo) || !validCalendarDate(recRaw.periodMonth)) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректные даты периода квитанции.");
    }
    let receiptAllocations: PersonnelSalaryReceiptAllocation[] | undefined;
    if (recRaw.allocations !== undefined) {
      if (!Array.isArray(recRaw.allocations) || recRaw.allocations.length > 50) {
        throw new NomenclatureError(400, "invalid_personnel", "Некорректная разбивка касс в квитанции.");
      }
      receiptAllocations = recRaw.allocations.map((entry) => {
        const line = objectFields(entry, ["cashDeskId", "cashDeskName", "documentNumber", "amount"]);
        return {
          cashDeskId: line.cashDeskId === "" || line.cashDeskId === undefined ? "" : parseUuid(line.cashDeskId),
          cashDeskName: cleanString(line.cashDeskName ?? "", "receipt.allocation.cashDeskName", 200),
          documentNumber: cleanString(line.documentNumber ?? "", "receipt.allocation.documentNumber", 50),
          amount: finiteNumber(line.amount, "receipt.allocation.amount", 0.01),
        };
      });
    }
    const recPayModel = parseOptionalSalaryPayModel(recRaw.payModel);
    const receipt: PersonnelSalaryReceipt = {
      documentNumber: cleanString(recRaw.documentNumber ?? "", "receipt.documentNumber", 150),
      documentDate,
      organizationName: cleanString(recRaw.organizationName ?? "", "receipt.organizationName", 300),
      organizationInn: cleanString(recRaw.organizationInn ?? "", "receipt.organizationInn", 30),
      cashDeskName: cleanString(recRaw.cashDeskName ?? "", "receipt.cashDeskName", 300),
      ...(receiptAllocations ? { allocations: receiptAllocations } : {}),
      employeeName: cleanString(recRaw.employeeName, "receipt.employeeName", 250, false),
      employeePosition: cleanString(recRaw.employeePosition ?? "", "receipt.employeePosition", 200),
      ...(recPayModel !== undefined ? { payModel: recPayModel } : {}),
      ...(recRaw.hourlyRate !== undefined ? { hourlyRate: finiteNumber(recRaw.hourlyRate, "receipt.hourlyRate", 0, 1e9) } : {}),
      ...(recRaw.monthlySalary !== undefined ? { monthlySalary: finiteNumber(recRaw.monthlySalary, "receipt.monthlySalary", 0, 1e9) } : {}),
      ...(recRaw.officialAmount !== undefined ? { officialAmount: finiteNumber(recRaw.officialAmount, "receipt.officialAmount", 0, 1e12) } : {}),
      ...(recRaw.cashAccruedAmount !== undefined ? { cashAccruedAmount: finiteNumber(recRaw.cashAccruedAmount, "receipt.cashAccruedAmount", 0, 1e12) } : {}),
      ...(recRaw.workedHours !== undefined ? { workedHours: finiteNumber(recRaw.workedHours, "receipt.workedHours", 0, 1e6) } : {}),
      ...(recRaw.workedDaysCount !== undefined ? { workedDaysCount: finiteNumber(recRaw.workedDaysCount, "receipt.workedDaysCount", 0, 1e5) } : {}),
      periodFrom: recRaw.periodFrom,
      periodTo: recRaw.periodTo,
      periodMonth: recRaw.periodMonth,
      worksTotal: finiteNumber(recRaw.worksTotal, "receipt.worksTotal"),
      salaryAmount: finiteNumber(recRaw.salaryAmount, "receipt.salaryAmount"),
      companyAmount: finiteNumber(recRaw.companyAmount, "receipt.companyAmount"),
      previousOverpayment: finiteNumber(recRaw.previousOverpayment, "receipt.previousOverpayment", 0),
      paidBefore: finiteNumber(recRaw.paidBefore, "receipt.paidBefore", 0),
      amount: finiteNumber(recRaw.amount, "receipt.amount", 0.01),
      availableAfter: finiteNumber(recRaw.availableAfter, "receipt.availableAfter", 0),
      overpaymentAfter: finiteNumber(recRaw.overpaymentAfter, "receipt.overpaymentAfter", 0),
      issuerName: cleanString(recRaw.issuerName ?? "", "receipt.issuerName", 200),
      reason: cleanString(recRaw.reason ?? "", "receipt.reason", 300),
      comment: cleanString(recRaw.comment ?? "", "receipt.comment", 500),
    };
    return {
      view: "createSalaryPayout",
      payout,
      ...(payouts ? { payouts } : {}),
      receipt,
      balance,
    };
  }

  if (view === "dailyReportsLookups") {
    const data = objectFields(value, ["view", "defaultWorkShiftId", "workShifts", "employees", "authors"]);
    const defaultWorkShiftId = data.defaultWorkShiftId === "" || data.defaultWorkShiftId === undefined
      ? ""
      : parseUuid(data.defaultWorkShiftId);
    if (!Array.isArray(data.workShifts) || !Array.isArray(data.employees) || !Array.isArray(data.authors)) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректные справочники ежедневных отчётов.");
    }
    const workShifts: DailyReportWorkShiftLookup[] = data.workShifts.map((entry) => {
      const row = objectFields(entry, ["id", "name", "warehouseName"]);
      return {
        id: parseUuid(row.id),
        name: cleanString(row.name, "workShift.name", 200, false),
        warehouseName: cleanString(row.warehouseName ?? "", "workShift.warehouseName", 200),
      };
    });
    const employees: DailyReportEmployeeLookup[] = data.employees.map((entry) => {
      const row = objectFields(entry, ["id", "name", "groupName"]);
      return {
        id: parseUuid(row.id),
        name: cleanString(row.name, "employee.name", 200, false),
        groupName: cleanString(row.groupName ?? "", "employee.groupName", 120),
      };
    });
    const authors: MoneyLookupItem[] = data.authors.map((entry) => {
      const row = objectFields(entry, ["id", "name"]);
      return {
        id: parseUuid(row.id),
        name: cleanString(row.name, "author.name", 200, false),
      };
    });
    return { view: "dailyReportsLookups", defaultWorkShiftId, workShifts, employees, authors };
  }

  if (view === "dailyReportsList") {
    const data = objectFields(value, ["view", "offset", "limit", "totalCount", "hasMore", "sortBy", "sortDir", "items"]);
    if (data.sortBy !== "reportDate" && data.sortBy !== "weekday" && data.sortBy !== "posted") {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректная сортировка списка ежедневных отчётов.");
    }
    if (data.sortDir !== "desc" && data.sortDir !== "asc") {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректное направление сортировки ежедневных отчётов.");
    }
    if (typeof data.hasMore !== "boolean" || !Array.isArray(data.items) || data.items.length > 500) {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный список ежедневных отчётов.");
    }
    return {
      view: "dailyReportsList",
      offset: finiteNumber(data.offset, "offset", 0, 100_000),
      limit: finiteNumber(data.limit, "limit", 1, 500),
      totalCount: finiteNumber(data.totalCount, "totalCount", 0, 1_000_000),
      hasMore: data.hasMore,
      sortBy: data.sortBy,
      sortDir: data.sortDir,
      items: data.items.map(parseDailyReportListItem),
    };
  }

  if (view === "dailyReportGet") {
    const data = objectFields(value, ["view", "document"]);
    return {
      view: "dailyReportGet",
      document: parseDailyReportDocument(data.document),
    };
  }

  if (view === "dailyReportSave") {
    const data = objectFields(value, ["view", "document", "listItem"]);
    return {
      view: "dailyReportSave",
      document: parseDailyReportDocument(data.document),
      listItem: parseDailyReportListItem(data.listItem),
    };
  }

  if (view === "dailyReportAction") {
    const data = objectFields(value, ["view", "id", "command", "posted", "deletionMark"]);
    if (data.command !== "post" && data.command !== "unpost" && data.command !== "toggleDeletionMark") {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректная команда действия с ежедневным отчётом.");
    }
    if (typeof data.posted !== "boolean" || typeof data.deletionMark !== "boolean") {
      throw new NomenclatureError(400, "invalid_personnel", "Некорректный статус ежедневного отчёта.");
    }
    return {
      view: "dailyReportAction",
      id: parseUuid(data.id),
      command: data.command,
      posted: data.posted,
      deletionMark: data.deletionMark,
    };
  }

  throw new NomenclatureError(400, "invalid_personnel", "Неизвестный вид ответа 1С по персоналу.");
}

function parseDailyReportListItem(entry: unknown): DailyReportListItem {
  const row = objectFields(entry, [
    "id", "number", "date", "reportDate", "weekdayNumber", "weekdayName",
    "posted", "deletionMark", "workShiftId", "workShiftName", "warehouseName",
    "authorId", "authorName", "employeesText", "rowsCount",
    "minSeconds", "maxSeconds", "normSeconds", "hoursText", "isDeviation",
  ]);
  if (typeof row.posted !== "boolean" || typeof row.deletionMark !== "boolean" || typeof row.isDeviation !== "boolean") {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректные флаги строки ежедневного отчёта.");
  }
  const reportDate = cleanString(row.reportDate ?? "", "reportDate", 16);
  if (reportDate && !validCalendarDate(reportDate)) {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата ежедневного отчёта.");
  }
  const date = cleanString(row.date ?? "", "date", 32);
  if (date && !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/.test(date)) {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата документа ежедневного отчёта.");
  }
  return {
    id: parseUuid(row.id),
    number: cleanString(row.number ?? "", "number", 40),
    date,
    reportDate,
    weekdayNumber: finiteNumber(row.weekdayNumber, "weekdayNumber", 0, 7),
    weekdayName: cleanString(row.weekdayName ?? "", "weekdayName", 32),
    posted: row.posted,
    deletionMark: row.deletionMark,
    workShiftId: row.workShiftId === "" || row.workShiftId === undefined ? "" : parseUuid(row.workShiftId),
    workShiftName: cleanString(row.workShiftName ?? "", "workShiftName", 200),
    warehouseName: cleanString(row.warehouseName ?? "", "warehouseName", 200),
    authorId: row.authorId === "" || row.authorId === undefined ? "" : parseUuid(row.authorId),
    authorName: cleanString(row.authorName ?? "", "authorName", 200),
    employeesText: cleanString(row.employeesText ?? "", "employeesText", 1000),
    rowsCount: finiteNumber(row.rowsCount, "rowsCount", 0, 10_000),
    minSeconds: finiteNumber(row.minSeconds, "minSeconds", 0, 86400),
    maxSeconds: finiteNumber(row.maxSeconds, "maxSeconds", 0, 86400),
    normSeconds: finiteNumber(row.normSeconds, "normSeconds", 0, 86400),
    hoursText: cleanString(row.hoursText ?? "", "hoursText", 40),
    isDeviation: row.isDeviation,
  };
}

function parseDailyReportDocument(entry: unknown): DailyReportDocument {
  const row = objectFields(entry, [
    "id", "number", "date", "reportDate", "weekdayNumber", "weekdayName",
    "posted", "deletionMark", "workShiftId", "workShiftName", "warehouseName",
    "authorId", "authorName", "hoursText", "normSeconds", "isDeviation", "rows",
  ]);
  if (typeof row.posted !== "boolean" || typeof row.deletionMark !== "boolean" || typeof row.isDeviation !== "boolean") {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректные флаги документа ежедневного отчёта.");
  }
  const reportDate = cleanString(row.reportDate ?? "", "reportDate", 16);
  if (reportDate && !validCalendarDate(reportDate)) {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата отчёта документа.");
  }
  const date = cleanString(row.date ?? "", "date", 32);
  if (date && !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/.test(date)) {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата документа.");
  }
  if (!Array.isArray(row.rows) || row.rows.length > 1000) {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректная табличная часть ежедневного отчёта.");
  }
  const rows: DailyReportRow[] = row.rows.map((item) => {
    const line = objectFields(item, [
      "lineNumber", "employeeId", "employeeName", "startTime", "endTime", "durationText", "durationSeconds",
    ]);
    return {
      lineNumber: finiteNumber(line.lineNumber, "lineNumber", 1, 10_000),
      employeeId: line.employeeId === "" || line.employeeId === undefined ? "" : parseUuid(line.employeeId),
      employeeName: cleanString(line.employeeName ?? "", "employeeName", 200),
      startTime: cleanString(line.startTime ?? "", "startTime", 10),
      endTime: cleanString(line.endTime ?? "", "endTime", 10),
      durationText: cleanString(line.durationText ?? "", "durationText", 10),
      durationSeconds: finiteNumber(line.durationSeconds, "durationSeconds", 0, 86400),
    };
  });
  return {
    id: parseUuid(row.id),
    number: cleanString(row.number ?? "", "number", 40),
    date,
    reportDate,
    weekdayNumber: finiteNumber(row.weekdayNumber, "weekdayNumber", 0, 7),
    weekdayName: cleanString(row.weekdayName ?? "", "weekdayName", 32),
    posted: row.posted,
    deletionMark: row.deletionMark,
    workShiftId: row.workShiftId === "" || row.workShiftId === undefined ? "" : parseUuid(row.workShiftId),
    workShiftName: cleanString(row.workShiftName ?? "", "workShiftName", 200),
    warehouseName: cleanString(row.warehouseName ?? "", "warehouseName", 200),
    authorId: row.authorId === "" || row.authorId === undefined ? "" : parseUuid(row.authorId),
    authorName: cleanString(row.authorName ?? "", "authorName", 200),
    hoursText: cleanString(row.hoursText ?? "", "hoursText", 40),
    normSeconds: finiteNumber(row.normSeconds, "normSeconds", 0, 86400),
    isDeviation: row.isDeviation,
    rows,
  };
}

function parseSalaryPayoutItem(entry: unknown): PersonnelSalaryPayoutItem {
  const row = objectFields(entry, [
    "documentId", "documentNumber", "documentName", "date", "periodMonth",
    "cashDeskId", "cashDeskName", "organizationName", "organizationInn",
    "issuerName", "amount", "reason", "comment",
  ]);
  const date = cleanString(row.date, "payout.date", 32, false);
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/.test(date)) {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата выплаты.");
  }
  if (!validCalendarDate(row.periodMonth)) {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректный месяц выплаты.");
  }
  return {
    documentId: parseUuid(row.documentId),
    documentNumber: cleanString(row.documentNumber ?? "", "payout.documentNumber", 50),
    documentName: cleanString(row.documentName ?? "", "payout.documentName", 300),
    date,
    periodMonth: row.periodMonth,
    cashDeskId: row.cashDeskId === "" ? "" : parseUuid(row.cashDeskId),
    cashDeskName: cleanString(row.cashDeskName ?? "", "payout.cashDeskName", 200),
    organizationName: cleanString(row.organizationName ?? "", "payout.organizationName", 300),
    organizationInn: cleanString(row.organizationInn ?? "", "payout.organizationInn", 30),
    ...(row.issuerName !== undefined ? { issuerName: cleanString(row.issuerName ?? "", "payout.issuerName", 200) } : {}),
    amount: finiteNumber(row.amount, "payout.amount", 0.01),
    reason: cleanString(row.reason ?? "", "payout.reason", 300),
    comment: cleanString(row.comment ?? "", "payout.comment", 500),
  };
}

function parseMoneyStatement(row: Record<string, unknown>): MoneyStatement {
  const date = cleanString(row.date, "statement.date", 16, false);
  if (!validCalendarDate(date)) {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректная дата ведомости.");
  }
  if (row.accountKind !== "cash" && row.accountKind !== "bank") {
    throw new NomenclatureError(400, "invalid_personnel", "Некорректный вид счёта/кассы в ведомости.");
  }
  return {
    date,
    accountId: row.accountId === "" ? "" : parseUuid(row.accountId),
    accountName: cleanString(row.accountName ?? "", "statement.accountName", 250),
    accountKind: row.accountKind,
    openingBalance: finiteNumber(row.openingBalance, "statement.openingBalance"),
    income: finiteNumber(row.income, "statement.income", 0),
    expense: finiteNumber(row.expense, "statement.expense", 0),
    closingBalance: finiteNumber(row.closingBalance, "statement.closingBalance"),
  };
}

function parseOptionalSalaryCategory(value: unknown): PersonnelSalaryCategory | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (value === "mechanic" || value === "shop" || value === "management") return value;
  throw new NomenclatureError(400, "invalid_personnel", "Некорректная категория сотрудника зарплаты.");
}

function parseOptionalSalaryPayModel(value: unknown): PersonnelSalaryPayModel | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (value === "percent" || value === "hourly" || value === "fixed") return value;
  throw new NomenclatureError(400, "invalid_personnel", "Некорректная модель расчёта зарплаты.");
}

function parseSalaryBalance(entry: unknown): PersonnelSalaryBalance {
  const row = objectFields(entry, [
    "worksTotal", "salaryAmount", "companyAmount",
    "officialMonthly", "officialAmount", "cashAccruedAmount",
    "previousOverpayment", "paidAmount", "availableAmount", "overpaymentAmount",
    "payModel", "hourlyRate", "monthlySalary", "workedHours", "workedDaysCount",
  ]);
  const payModel = parseOptionalSalaryPayModel(row.payModel);
  return {
    worksTotal: finiteNumber(row.worksTotal, "balance.worksTotal"),
    salaryAmount: finiteNumber(row.salaryAmount, "balance.salaryAmount"),
    companyAmount: finiteNumber(row.companyAmount, "balance.companyAmount"),
    ...(row.officialMonthly !== undefined ? { officialMonthly: finiteNumber(row.officialMonthly, "balance.officialMonthly", 0, 1e9) } : {}),
    ...(row.officialAmount !== undefined ? { officialAmount: finiteNumber(row.officialAmount, "balance.officialAmount", 0, 1e12) } : {}),
    ...(row.cashAccruedAmount !== undefined ? { cashAccruedAmount: finiteNumber(row.cashAccruedAmount, "balance.cashAccruedAmount", 0, 1e12) } : {}),
    previousOverpayment: finiteNumber(row.previousOverpayment, "balance.previousOverpayment", 0),
    paidAmount: finiteNumber(row.paidAmount, "balance.paidAmount", 0),
    availableAmount: finiteNumber(row.availableAmount, "balance.availableAmount", 0),
    overpaymentAmount: finiteNumber(row.overpaymentAmount, "balance.overpaymentAmount", 0),
    ...(payModel !== undefined ? { payModel } : {}),
    ...(row.hourlyRate !== undefined ? { hourlyRate: finiteNumber(row.hourlyRate, "balance.hourlyRate", 0, 1e9) } : {}),
    ...(row.monthlySalary !== undefined ? { monthlySalary: finiteNumber(row.monthlySalary, "balance.monthlySalary", 0, 1e9) } : {}),
    ...(row.workedHours !== undefined ? { workedHours: finiteNumber(row.workedHours, "balance.workedHours", 0, 1e6) } : {}),
    ...(row.workedDaysCount !== undefined ? { workedDaysCount: finiteNumber(row.workedDaysCount, "balance.workedDaysCount", 0, 1e5) } : {}),
  };
}

function roundMoney2(n: number): number {
  return Math.round(n * 100) / 100;
}

function countMonthsInclusive(fromIso: string, toIso: string): number {
  const fy = Number(fromIso.slice(0, 4));
  const fm = Number(fromIso.slice(5, 7));
  const ty = Number(toIso.slice(0, 4));
  const tm = Number(toIso.slice(5, 7));
  if (!Number.isInteger(fy) || !Number.isInteger(fm) || !Number.isInteger(ty) || !Number.isInteger(tm)) return 1;
  return Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
}

/**
 * Fallback official-salary calculation for workers older than v57.
 * When 1C v57+ already returns `officialMonthly !== undefined`, leaves the 1C calculation intact.
 */
export function applyOfficialSalaryOverlay(
  result: PersonnelResult,
  officialMap: Record<string, number>,
): PersonnelResult {
  const hasAny = Object.keys(officialMap).length > 0;
  if (!hasAny) return result;

  if (result.view === "salaryRanking") {
    const months = countMonthsInclusive(result.from, result.to);
    let touched = false;
    const employees = result.employees.map((emp) => {
      if (emp.officialMonthly !== undefined) return emp;
      const officialMonthly = officialMap[emp.id.toLowerCase()] || 0;
      if (officialMonthly <= 0) return emp;
      touched = true;
      if (emp.beforeHire) {
        return { ...emp, officialMonthly, officialAmount: 0, cashAccruedAmount: emp.salaryAmount, availableAmount: 0, overpaymentAmount: 0 };
      }
      const cap = roundMoney2(officialMonthly * months);
      const officialAmount = roundMoney2(Math.min(Math.max(0, emp.salaryAmount), cap));
      const cashAccruedAmount = roundMoney2(Math.max(0, emp.salaryAmount - officialAmount));
      const net = roundMoney2(cashAccruedAmount - (emp.previousOverpayment || 0) - (emp.paidAmount || 0));
      return {
        ...emp,
        officialMonthly,
        officialAmount,
        cashAccruedAmount,
        availableAmount: net > 0 ? net : 0,
        overpaymentAmount: net < 0 ? roundMoney2(-net) : 0,
      };
    });
    if (!touched) return result;
    const summary: PersonnelSalarySummary = {
      ...result.summary,
      officialAmount: roundMoney2(employees.reduce((s, e) => s + (e.officialAmount || 0), 0)),
      cashAccruedAmount: roundMoney2(employees.reduce((s, e) => s + (e.beforeHire ? 0 : (e.cashAccruedAmount ?? e.salaryAmount)), 0)),
      availableAmount: roundMoney2(employees.reduce((s, e) => s + (e.beforeHire ? 0 : (e.availableAmount ?? e.salaryAmount)), 0)),
      overpaymentAmount: roundMoney2(employees.reduce((s, e) => s + (e.beforeHire ? 0 : (e.overpaymentAmount || 0)), 0)),
    };
    return { ...result, summary, employees };
  }

  if (result.view === "salaryDetails") {
    const emp = result.employee;
    if (emp.officialMonthly !== undefined) return result;
    const officialMonthly = officialMap[emp.id.toLowerCase()] || 0;
    if (officialMonthly <= 0) return result;
    const months = countMonthsInclusive(result.from, result.to);
    if (emp.beforeHire) {
      return { ...result, employee: { ...emp, officialMonthly, officialAmount: 0, cashAccruedAmount: emp.salaryAmount, availableAmount: 0, overpaymentAmount: 0 } };
    }
    const cap = roundMoney2(officialMonthly * months);
    const officialAmount = roundMoney2(Math.min(Math.max(0, emp.salaryAmount), cap));
    const cashAccruedAmount = roundMoney2(Math.max(0, emp.salaryAmount - officialAmount));
    const net = roundMoney2(cashAccruedAmount - (emp.previousOverpayment || 0) - (emp.paidAmount || 0));
    return {
      ...result,
      employee: {
        ...emp,
        officialMonthly,
        officialAmount,
        cashAccruedAmount,
        availableAmount: net > 0 ? net : 0,
        overpaymentAmount: net < 0 ? roundMoney2(-net) : 0,
      },
    };
  }

  if (result.view === "salaryPayoutContext") {
    if (result.balance.officialMonthly !== undefined) return result;
    const officialMonthly = officialMap[result.employee.id.toLowerCase()] || 0;
    if (officialMonthly <= 0) return result;
    const months = countMonthsInclusive(result.from, result.to);
    const cap = roundMoney2(officialMonthly * months);
    const officialAmount = roundMoney2(Math.min(Math.max(0, result.balance.salaryAmount), cap));
    const cashAccruedAmount = roundMoney2(Math.max(0, result.balance.salaryAmount - officialAmount));
    const net = roundMoney2(cashAccruedAmount - result.balance.previousOverpayment - result.balance.paidAmount);
    return {
      ...result,
      balance: {
        ...result.balance,
        officialMonthly,
        officialAmount,
        cashAccruedAmount,
        availableAmount: net > 0 ? net : 0,
        overpaymentAmount: net < 0 ? roundMoney2(-net) : 0,
      },
    };
  }

  return result;
}

export function validatePersonnelResponse(expected: PersonnelRequest, actual: PersonnelResult): void {
  if (actual.view !== expected.view) {
    throw new NomenclatureError(400, "invalid_personnel", "Ответ 1С не соответствует виду запроса персонала.");
  }
  if (expected.view === "employees" || expected.view === "moneyLookups" || expected.view === "dailyReportsLookups") return;
  if (expected.view === "dailyReportsList" && actual.view === "dailyReportsList") {
    if (actual.sortBy !== expected.sortBy || actual.sortDir !== expected.sortDir) {
      throw new NomenclatureError(400, "invalid_personnel", "Ответ 1С по списку ежедневных отчётов не соответствует запросу.");
    }
    return;
  }
  if (expected.view === "dailyReportGet" && actual.view === "dailyReportGet") {
    if (actual.document.id !== expected.id) {
      throw new NomenclatureError(400, "invalid_personnel", "Документ ежедневного отчёта 1С не соответствует запрошенному ID.");
    }
    return;
  }
  if (expected.view === "dailyReportSave" && actual.view === "dailyReportSave") {
    if (expected.id && actual.document.id !== expected.id) {
      throw new NomenclatureError(400, "invalid_personnel", "Сохранённый ежедневный отчёт 1С не соответствует запрошенному ID.");
    }
    return;
  }
  if (expected.view === "dailyReportAction" && actual.view === "dailyReportAction") {
    if (actual.id !== expected.docId || actual.command !== expected.command) {
      throw new NomenclatureError(400, "invalid_personnel", "Ответ 1С не соответствует запрошенному действию с ежедневным отчётом.");
    }
    return;
  }
  if (expected.view === "moneyJournal" && actual.view === "moneyJournal") {
    if (actual.offset !== expected.offset || actual.sortDir !== expected.sortDir) {
      throw new NomenclatureError(400, "invalid_personnel", "Ответ 1С по журналу «Банк и касса» не соответствует запросу.");
    }
    return;
  }
  if (expected.view === "moneyStatement" && actual.view === "moneyStatement") {
    if (actual.date !== expected.date || (actual.accountId && actual.accountId !== expected.accountId)) {
      throw new NomenclatureError(400, "invalid_personnel", "Ведомость 1С не соответствует запрошенной дате или счёту.");
    }
    return;
  }
  if (expected.view === "moneyDocumentAction" && actual.view === "moneyDocumentAction") {
    if (actual.id !== expected.docId || actual.docType !== expected.docType || actual.command !== expected.command) {
      throw new NomenclatureError(400, "invalid_personnel", "Ответ 1С не соответствует запрошенному действию с документом.");
    }
    return;
  }
  if (expected.view === "createSalaryPayout" && actual.view === "createSalaryPayout") {
    const actualTotal = actual.payouts && actual.payouts.length > 0
      ? actual.payouts.reduce((sum, p) => sum + p.amount, 0)
      : actual.payout.amount;
    if (Math.abs(actualTotal - expected.amount) > 0.01) {
      throw new NomenclatureError(400, "invalid_personnel", "Сумма проведённой выплаты не совпадает с запрошенной.");
    }
    return;
  }
  if (expected.view === "salaryPayoutContext" && actual.view === "salaryPayoutContext") {
    if (actual.from !== expected.from || actual.to !== expected.to || actual.employee.id !== expected.employeeId) {
      throw new NomenclatureError(400, "invalid_personnel", "Контекст выдачи 1С не соответствует параметрам запроса.");
    }
    return;
  }
  if (expected.view === "salaryPayoutHistory" && actual.view === "salaryPayoutHistory") {
    if (actual.from !== expected.from || actual.to !== expected.to) {
      throw new NomenclatureError(400, "invalid_personnel", "Период истории выплат 1С не соответствует запросу.");
    }
    return;
  }
  if (actual.view === "employees"
    || actual.view === "moneyLookups"
    || actual.view === "moneyJournal"
    || actual.view === "moneyStatement"
    || actual.view === "moneyDocumentAction"
    || actual.view === "dailyReportsLookups"
    || actual.view === "dailyReportsList"
    || actual.view === "dailyReportGet"
    || actual.view === "dailyReportSave"
    || actual.view === "dailyReportAction"
    || actual.view === "salaryPayoutContext"
    || actual.view === "salaryPayoutHistory"
    || actual.view === "createSalaryPayout"
    || expected.view === "moneyJournal"
    || expected.view === "moneyStatement"
    || expected.view === "moneyDocumentAction"
    || expected.view === "dailyReportsList"
    || expected.view === "dailyReportGet"
    || expected.view === "dailyReportSave"
    || expected.view === "dailyReportAction"
    || expected.view === "salaryPayoutContext"
    || expected.view === "salaryPayoutHistory"
    || expected.view === "createSalaryPayout"
    || actual.from !== expected.from
    || actual.to !== expected.to
    || actual.clientType !== expected.clientType) {
    throw new NomenclatureError(400, "invalid_personnel", "Ответ 1С не соответствует параметрам запроса персонала.");
  }
  if ((expected.view === "grossProfitDetails" && actual.view === "grossProfitDetails"
    || expected.view === "salaryDetails" && actual.view === "salaryDetails")
    && actual.employee.id !== expected.employeeId) {
    throw new NomenclatureError(400, "invalid_personnel", "Ответ 1С относится к другому сотруднику.");
  }
}
