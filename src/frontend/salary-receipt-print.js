// Printable monochrome A4 Salary Payout Receipt (2 halves: Company archival copy + Employee stub).
// Designed for standard A4 laser printing, wet signature by employee & cashier, and physical/PDF archiving.

const exactMoneyFormatter = new Intl.NumberFormat("ru-RU", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const MONTH_NAMES_NOM = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь",
];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatRub(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0,00\u00A0₽";
  return `${exactMoneyFormatter.format(value)}\u00A0₽`;
}

function formatDateRu(iso) {
  if (!iso || iso.length < 10) return "—";
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

function formatDateTimeRu(iso) {
  if (!iso || iso.length < 10) return "—";
  const d = formatDateRu(iso);
  if (iso.length >= 16 && iso.includes("T")) {
    return `${d} ${iso.slice(11, 16)}`;
  }
  return d;
}

export function formatMonthLabelRu(isoDate) {
  if (!isoDate || isoDate.length < 7) return "—";
  const year = Number(isoDate.slice(0, 4));
  const monthIdx = Number(isoDate.slice(5, 7)) - 1;
  if (!Number.isInteger(year) || monthIdx < 0 || monthIdx > 11) return isoDate;
  return `${MONTH_NAMES_NOM[monthIdx]} ${year}`;
}

function pluralForm(n, one, few, many) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs >= 11 && abs <= 19) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

function tripletToWords(num, feminine) {
  const hundreds = [
    "", "сто", "двести", "триста", "четыреста",
    "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот",
  ];
  const tens = [
    "", "", "двадцать", "тридцать", "сорок",
    "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто",
  ];
  const teens = [
    "десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать",
    "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать",
  ];
  const onesM = ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
  const onesF = ["", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];

  const out = [];
  const h = Math.floor(num / 100);
  const rem = num % 100;
  if (h > 0) out.push(hundreds[h]);
  if (rem >= 10 && rem <= 19) {
    out.push(teens[rem - 10]);
  } else {
    const t = Math.floor(rem / 10);
    const o = rem % 10;
    if (t > 0) out.push(tens[t]);
    if (o > 0) out.push((feminine ? onesF : onesM)[o]);
  }
  return out.join(" ");
}

export function amountToWordsRu(amount) {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  const totalKopecks = Math.round(safe * 100);
  const rubles = Math.floor(totalKopecks / 100);
  const kopecks = totalKopecks % 100;

  let words = "";
  if (rubles === 0) {
    words = "ноль";
  } else {
    const groups = [
      { div: 1_000_000_000, fem: false, forms: ["миллиард", "миллиарда", "миллиардов"] },
      { div: 1_000_000, fem: false, forms: ["миллион", "миллиона", "миллионов"] },
      { div: 1_000, fem: true, forms: ["тысяча", "тысячи", "тысяч"] },
      { div: 1, fem: false, forms: null },
    ];
    let left = rubles;
    const parts = [];
    for (const g of groups) {
      const chunk = Math.floor(left / g.div);
      left %= g.div;
      if (chunk > 0) {
        parts.push(tripletToWords(chunk, g.fem));
        if (g.forms) parts.push(pluralForm(chunk, g.forms[0], g.forms[1], g.forms[2]));
      }
    }
    words = parts.join(" ");
  }

  const rubWord = pluralForm(rubles, "рубль", "рубля", "рублей");
  const kopStr = String(kopecks).padStart(2, "0");
  const kopWord = pluralForm(kopecks, "копейка", "копейки", "копеек");
  const capitalized = words.charAt(0).toUpperCase() + words.slice(1);
  return `${capitalized} ${rubWord} ${kopStr} ${kopWord}`;
}

export function buildManualPayoutReceipt({
  employeeName = "",
  employeePosition = "",
  organizationName = "",
  amount = 0,
  periodMonth = "",
  comment = "",
  issuerName = "",
  documentDate = "",
} = {}) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const defaultDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:00`;
  const normalizedMonth = /^\d{4}-\d{2}$/.test(periodMonth)
    ? `${periodMonth}-01`
    : (/^\d{4}-\d{2}-\d{2}$/.test(periodMonth) ? periodMonth : `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`);
  const safeAmount = Number.isFinite(Number(amount)) && Number(amount) > 0
    ? Math.round(Number(amount) * 100) / 100
    : 0;
  const cleanComment = String(comment ?? "").trim();

  return {
    manualReceipt: true,
    documentNumber: "",
    documentDate: documentDate || defaultDate,
    organizationName: String(organizationName ?? "").trim(),
    organizationInn: "",
    cashDeskName: "",
    employeeName: String(employeeName ?? "").trim(),
    employeePosition: String(employeePosition ?? "").trim() || "Сотрудник",
    payModel: "",
    hourlyRate: 0,
    monthlySalary: 0,
    officialAmount: 0,
    cashAccruedAmount: 0,
    workedHours: 0,
    workedDaysCount: 0,
    periodFrom: "",
    periodTo: "",
    periodMonth: normalizedMonth,
    worksTotal: 0,
    salaryAmount: 0,
    companyAmount: 0,
    previousOverpayment: 0,
    paidBefore: 0,
    amount: safeAmount,
    availableAfter: 0,
    overpaymentAfter: 0,
    issuerName: String(issuerName ?? "").trim(),
    reason: "Выплата денежных средств",
    comment: cleanComment || "Выплата заработной платы",
  };
}

export function buildReceiptFromHistoryItem(item) {
  return {
    documentNumber: item?.documentNumber || "",
    documentDate: item?.date || "",
    organizationName: item?.organizationName || "",
    organizationInn: item?.organizationInn || "",
    cashDeskName: item?.cashDeskName || "",
    employeeName: item?.employeeName || "",
    employeePosition: item?.employeePosition || "Сотрудник",
    payModel: item?.payModel || "",
    hourlyRate: Number(item?.hourlyRate) || 0,
    monthlySalary: Number(item?.monthlySalary) || 0,
    workedHours: Number(item?.workedHours) || 0,
    workedDaysCount: Number(item?.workedDaysCount) || 0,
    periodFrom: "",
    periodTo: "",
    periodMonth: item?.periodMonth || "",
    worksTotal: 0,
    salaryAmount: 0,
    companyAmount: 0,
    previousOverpayment: 0,
    paidBefore: 0,
    amount: Number(item?.amount) || 0,
    availableAfter: 0,
    overpaymentAfter: 0,
    issuerName: item?.issuerName || "",
    reason: item?.reason || "Выплата заработной платы",
    comment: item?.comment || "",
  };
}

export function buildReceiptFromPayout(payout, employeeSummary, periodFrom, periodTo, issuerName = "") {
  const worksTotal = Number(employeeSummary?.worksTotal) || 0;
  const salaryAmount = Number(employeeSummary?.salaryAmount) || 0;
  const companyAmount = Number(employeeSummary?.companyAmount) || 0;
  const previousOverpayment = Number(employeeSummary?.previousOverpayment) || 0;
  const paidTotal = Number(employeeSummary?.paidAmount) || 0;
  const availableAfter = Number(employeeSummary?.availableAmount) || 0;
  const overpaymentAfter = Number(employeeSummary?.overpaymentAmount) || 0;
  const paidBefore = Math.max(0, Math.round((paidTotal - payout.amount) * 100) / 100);
  const payModel = employeeSummary?.payModel || "percent";

  return {
    documentNumber: payout.documentNumber || "",
    documentDate: payout.date || "",
    organizationName: payout.organizationName || employeeSummary?.organizationName || "",
    organizationInn: payout.organizationInn || employeeSummary?.organizationInn || "",
    cashDeskName: payout.cashDeskName || "",
    employeeName: employeeSummary?.name || "",
    employeePosition: employeeSummary?.position || (payModel === "hourly" ? "Продавец" : payModel === "fixed" ? "Руководитель" : "Автомеханик"),
    payModel,
    hourlyRate: Number(employeeSummary?.hourlyRate) || 0,
    monthlySalary: Number(employeeSummary?.monthlySalary) || 0,
    officialAmount: Number(employeeSummary?.officialAmount) || 0,
    cashAccruedAmount: employeeSummary?.cashAccruedAmount !== undefined
      ? Number(employeeSummary.cashAccruedAmount)
      : Math.max(0, salaryAmount - (Number(employeeSummary?.officialAmount) || 0)),
    workedHours: Number(employeeSummary?.workedHours) || 0,
    workedDaysCount: Number(employeeSummary?.workedDaysCount) || 0,
    periodFrom: periodFrom || payout.periodMonth || "",
    periodTo: periodTo || payout.periodMonth || "",
    periodMonth: payout.periodMonth || "",
    worksTotal,
    salaryAmount,
    companyAmount,
    previousOverpayment,
    paidBefore,
    amount: payout.amount,
    availableAfter,
    overpaymentAfter,
    issuerName: payout.issuerName || issuerName || "",
    reason: payout.reason || "Выплата заработной платы",
    comment: payout.comment || "",
  };
}

function formatHoursShort(hours) {
  if (!Number.isFinite(hours) || hours <= 0) return "0";
  return String(Math.round(hours * 100) / 100).replace(".", ",");
}

function renderReceiptRowsHtml(r) {
  const rows = [];
  if (r.payModel === "hourly" && r.salaryAmount > 0) {
    const rateLabel = r.hourlyRate > 0 ? formatRub(r.hourlyRate) : "—";
    const hoursLabel = formatHoursShort(r.workedHours);
    rows.push(`
      <tr>
        <td>Начислено за период (почасовая оплата: ${escapeHtml(hoursLabel)} ч × ${escapeHtml(rateLabel)}/ч)</td>
        <td class="num">${escapeHtml(formatRub(r.salaryAmount))}</td>
      </tr>
    `);
  } else if (r.payModel === "fixed" && r.salaryAmount > 0) {
    const okladLabel = r.monthlySalary > 0 ? formatRub(r.monthlySalary) : formatRub(r.salaryAmount);
    rows.push(`
      <tr>
        <td>Начислено за период (должностной оклад: ${escapeHtml(okladLabel)}/мес.)</td>
        <td class="num">${escapeHtml(formatRub(r.salaryAmount))}</td>
      </tr>
    `);
  } else if (r.worksTotal > 0 || r.salaryAmount > 0) {
    rows.push(`
      <tr>
        <td>Начислено за период (60% от выполненных работ; база ${escapeHtml(formatRub(r.worksTotal))})</td>
        <td class="num">${escapeHtml(formatRub(r.salaryAmount))}</td>
      </tr>
    `);
  }
  if (r.officialAmount > 0) {
    const cashAccrued = Number.isFinite(r.cashAccruedAmount)
      ? r.cashAccruedAmount
      : Math.max(0, Math.round((r.salaryAmount - r.officialAmount) * 100) / 100);
    rows.push(`
      <tr>
        <td>В т.ч. официальная (белая) часть</td>
        <td class="num">−${escapeHtml(formatRub(r.officialAmount))}</td>
      </tr>
    `);
    rows.push(`
      <tr class="row-sub">
        <td>К выдаче наличными (из кассы)</td>
        <td class="num">${escapeHtml(formatRub(cashAccrued))}</td>
      </tr>
    `);
  }
  if (r.previousOverpayment > 0) {
    rows.push(`
      <tr>
        <td>Зачтена переплата (аванс) с прошлых периодов</td>
        <td class="num">−${escapeHtml(formatRub(r.previousOverpayment))}</td>
      </tr>
    `);
  }
  if (r.paidBefore > 0) {
    rows.push(`
      <tr>
        <td>Ранее выдано за расчётный период</td>
        <td class="num">−${escapeHtml(formatRub(r.paidBefore))}</td>
      </tr>
    `);
  }
  if (Array.isArray(r.allocations) && r.allocations.length > 1) {
    for (const a of r.allocations) {
      const numPart = a.documentNumber ? ` (РКО № ${a.documentNumber})` : "";
      rows.push(`
        <tr class="row-sub">
          <td>в т.ч. из кассы «${escapeHtml(a.cashDeskName || "Касса")}»${escapeHtml(numPart)}</td>
          <td class="num">${escapeHtml(formatRub(a.amount))}</td>
        </tr>
      `);
    }
  }
  rows.push(`
    <tr class="row-total">
      <td>ВЫДАНО НА РУКИ</td>
      <td class="num">${escapeHtml(formatRub(r.amount))}</td>
    </tr>
  `);
  if (r.availableAfter > 0) {
    rows.push(`
      <tr class="row-sub">
        <td>Остаток к выдаче за период после данной выплаты</td>
        <td class="num">${escapeHtml(formatRub(r.availableAfter))}</td>
      </tr>
    `);
  }
  if (r.overpaymentAfter > 0) {
    rows.push(`
      <tr class="row-advance">
        <td>Переплата (аванс), переносимая на следующее начисление</td>
        <td class="num">${escapeHtml(formatRub(r.overpaymentAfter))}</td>
      </tr>
    `);
  }
  return rows.join("");
}

export function buildSalaryReceiptHtml(receipt, { includeEmployeeCopy = false } = {}) {
  const r = receipt || {};
  const isManual = Boolean(r.manualReceipt);
  const docNum = r.documentNumber ? `№ ${r.documentNumber}` : "б/н";
  const orgTitle = r.organizationName || (isManual ? "" : "Организация");
  const innLine = r.organizationInn ? `ИНН ${r.organizationInn}` : "";
  const dateDisplay = formatDateTimeRu(r.documentDate);
  const periodDisplay = r.periodFrom && r.periodTo
    ? `${formatDateRu(r.periodFrom)} — ${formatDateRu(r.periodTo)}`
    : formatMonthLabelRu(r.periodMonth);
  const monthDisplay = formatMonthLabelRu(r.periodMonth);
  const words = amountToWordsRu(r.amount);
  const positionText = r.employeePosition || (r.payModel === "hourly" ? "Продавец" : r.payModel === "fixed" ? "Руководитель" : "Сотрудник");
  const rowsHtml = renderReceiptRowsHtml(r);
  const commentClean = (r.comment || "").trim();
  const reasonClean = (r.reason || "").trim();
  const commentStartsWithReason = Boolean(
    reasonClean && commentClean && commentClean.toLocaleLowerCase("ru-RU").startsWith(reasonClean.toLocaleLowerCase("ru-RU")),
  );
  const basisText = isManual
    ? (commentClean || "Выплата заработной платы")
    : (commentClean && reasonClean && commentClean !== reasonClean && !commentStartsWithReason
        ? `${reasonClean} · ${commentClean}`
        : (commentClean || reasonClean || "Выплата заработной платы"));
  const docTitleText = isManual
    ? "Квитанция (расписка) о выдаче денежных средств"
    : "Квитанция (расписка) о выдаче заработной платы";
  const docTitleSub = isManual
    ? (r.periodMonth ? `Месяц начисления: ${monthDisplay}` : "")
    : `Расчётный период: ${periodDisplay} · Месяц начисления: ${monthDisplay}`;
  const pageTitle = isManual
    ? `Квитанция о выдаче денежных средств — ${r.employeeName || "Сотрудник"}`
    : `Квитанция о выдаче заработной платы ${docNum}`;
  const ackText = isManual
    ? "Указанную денежную сумму получил(а) наличными полностью. Претензий по сумме выплаты не имею."
    : `Указанную денежную сумму получил(а) наличными полностью. С расчётом ознакомлен(а), претензий по сумме выплаты за указанный период не имею${r.overpaymentAfter > 0 ? "; с зачётом суммы переплаты (аванса) в счёт следующего начисления согласен(на)" : ""}.`;

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(pageTitle)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #111111;
      font-family: "Segoe UI", Arial, Helvetica, sans-serif;
      font-size: 10.5pt;
      line-height: 1.35;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      width: 100%;
      max-width: 186mm;
      margin: 0 auto;
    }
    .copy {
      border: 1.2pt solid #111111;
      padding: 5.5mm 6.5mm;
    }
    .copy--stub {
      padding: 4.5mm 6.5mm;
    }
    .copy__top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8mm;
      padding-bottom: 3mm;
      border-bottom: 1pt solid #111111;
    }
    .org-name {
      font-size: 10.5pt;
      font-weight: 700;
      line-height: 1.25;
    }
    .org-meta {
      font-size: 8.5pt;
      color: #333333;
      margin-top: 1mm;
    }
    .doc-stamp {
      text-align: right;
      white-space: nowrap;
      font-size: 8.8pt;
    }
    .doc-stamp__badge {
      display: inline-block;
      border: 0.9pt solid #111111;
      padding: 0.8mm 2.2mm;
      font-size: 7.8pt;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      margin-bottom: 1.2mm;
    }
    .doc-title {
      text-align: center;
      margin: 3.5mm 0 2.5mm;
    }
    .doc-title h1 {
      margin: 0;
      font-size: 12pt;
      font-weight: 800;
      letter-spacing: 0.02em;
      text-transform: uppercase;
    }
    .doc-title__sub {
      margin: 1mm 0 0;
      font-size: 9pt;
      color: #222222;
    }
    .meta-grid {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 3mm;
      font-size: 9.5pt;
    }
    .meta-grid td {
      padding: 1.1mm 0;
      vertical-align: baseline;
    }
    .meta-grid td.label {
      width: 42mm;
      color: #333333;
      font-weight: 600;
      padding-right: 3mm;
      white-space: nowrap;
    }
    .meta-grid td.val {
      border-bottom: 0.5pt solid #888888;
      font-weight: 600;
    }
    .calc-table {
      width: 100%;
      border-collapse: collapse;
      margin: 2.5mm 0;
      font-size: 9.5pt;
    }
    .calc-table th,
    .calc-table td {
      border: 0.6pt solid #333333;
      padding: 1.6mm 2.6mm;
    }
    .calc-table th {
      background: #f2f2f2;
      font-size: 8.5pt;
      font-weight: 700;
      text-align: left;
      text-transform: uppercase;
      letter-spacing: 0.02em;
    }
    .calc-table th.num,
    .calc-table td.num {
      text-align: right;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
      width: 38mm;
    }
    .calc-table tr.row-total td {
      font-size: 10.5pt;
      font-weight: 800;
      background: #ececec;
      border-top: 1.1pt solid #111111;
      border-bottom: 1.1pt solid #111111;
    }
    .calc-table tr.row-advance td {
      font-weight: 700;
      background: #f7f7f7;
    }
    .calc-table tr.row-sub td {
      color: #222222;
      font-size: 9pt;
    }
    .amount-words {
      margin: 2mm 0 2.5mm;
      font-size: 9.3pt;
      padding: 1.8mm 2.5mm;
      border: 0.6pt solid #555555;
      background: #fafafa;
    }
    .amount-words strong {
      font-weight: 700;
    }
    .ack-text {
      margin: 2.5mm 0 4.5mm;
      font-size: 9pt;
      font-style: italic;
      color: #111111;
    }
    .sig-grid {
      width: 100%;
      border-collapse: collapse;
      margin-top: 2mm;
      font-size: 9pt;
    }
    .sig-grid td {
      padding: 2.5mm 1.5mm 0.5mm 0;
      vertical-align: bottom;
    }
    .sig-role {
      width: 44mm;
      font-weight: 700;
      white-space: nowrap;
    }
    .sig-line {
      border-bottom: 0.7pt solid #111111;
      text-align: center;
      min-width: 34mm;
      padding-bottom: 0.5mm;
    }
    .sig-fio {
      border-bottom: 0.7pt solid #111111;
      padding-left: 2mm;
      padding-bottom: 0.5mm;
      width: 54mm;
    }
    .sig-date {
      width: 38mm;
      text-align: right;
      white-space: nowrap;
    }
    .sig-caption td {
      padding: 0.5mm 1.5mm 2.2mm 0;
      font-size: 7.4pt;
      color: #555555;
      text-align: center;
    }
    .sig-caption td:first-child {
      text-align: left;
    }
    .cut-line {
      display: flex;
      align-items: center;
      gap: 3mm;
      margin: 5.5mm 0;
      color: #444444;
      font-size: 8pt;
      letter-spacing: 0.03em;
    }
    .cut-line::before,
    .cut-line::after {
      content: "";
      flex: 1 1 auto;
      border-top: 0.8pt dashed #555555;
    }
    @media print {
      html, body {
        margin: 0;
        padding: 0;
        background: #ffffff;
      }
      .sheet {
        width: 100%;
        max-width: none;
        margin: 0;
        padding: 10mm 12mm;
        box-shadow: none;
      }
    }
    @media screen {
      body {
        background: #eef2f6;
        padding: 14px;
      }
      .sheet {
        background: #ffffff;
        padding: 10mm 12mm;
        box-shadow: 0 4px 20px rgba(15, 23, 42, 0.14);
      }
    }
  </style>
</head>
<body>
  <div class="sheet">
    <!-- TOP HALF: COMPANY ARCHIVAL COPY WITH WET SIGNATURE -->
    <section class="copy copy--company">
      <div class="copy__top">
        <div>
          ${orgTitle ? `<div class="org-name">${escapeHtml(orgTitle)}</div>` : ""}
          ${innLine ? `<div class="org-meta">${escapeHtml(innLine)}</div>` : ""}
          ${(!isManual || r.cashDeskName) ? `<div class="org-meta">Касса: ${escapeHtml(r.cashDeskName || "—")}</div>` : ""}
        </div>
        <div class="doc-stamp">
          <div class="doc-stamp__badge">Экземпляр организации</div>
          ${isManual ? `<div>Расписка о выдаче</div>` : `<div>Расход из кассы <strong>${escapeHtml(docNum)}</strong></div>`}
          <div>Дата выдачи: <strong>${escapeHtml(dateDisplay)}</strong></div>
        </div>
      </div>

      <div class="doc-title">
        <h1>${escapeHtml(docTitleText)}</h1>
        ${docTitleSub ? `<p class="doc-title__sub">${escapeHtml(docTitleSub)}</p>` : ""}
      </div>

      <table class="meta-grid">
        <tr>
          <td class="label">Получатель (ФИО):</td>
          <td class="val">${escapeHtml(r.employeeName || "—")}</td>
        </tr>
        <tr>
          <td class="label">Должность:</td>
          <td class="val">${escapeHtml(positionText)}</td>
        </tr>
        <tr>
          <td class="label">Основание:</td>
          <td class="val">${escapeHtml(basisText)}</td>
        </tr>
      </table>

      <table class="calc-table">
        <thead>
          <tr>
            <th>${isManual ? "Выплата" : "Показатель расчёта"}</th>
            <th class="num">Сумма</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="amount-words">
        <strong>Сумма прописью:</strong> ${escapeHtml(words)}.
      </div>

      <p class="ack-text">
        ${escapeHtml(ackText)}
      </p>

      <table class="sig-grid">
        <tr>
          <td class="sig-role">Получил (сотрудник):</td>
          <td class="sig-line">&nbsp;</td>
          <td class="sig-fio">${escapeHtml(r.employeeName || "")}</td>
          <td class="sig-date">«___» __________ 20___ г.</td>
        </tr>
        <tr class="sig-caption">
          <td></td>
          <td>личная подпись</td>
          <td>расшифровка подписи (ФИО)</td>
          <td>дата получения</td>
        </tr>
        <tr>
          <td class="sig-role">Выдал (кассир / рук.):</td>
          <td class="sig-line">&nbsp;</td>
          <td class="sig-fio">${escapeHtml(r.issuerName || "")}</td>
          <td class="sig-date">${escapeHtml(formatDateRu(r.documentDate))}</td>
        </tr>
        <tr class="sig-caption">
          <td></td>
          <td>подпись</td>
          <td>расшифровка подписи (ФИО)</td>
          <td>дата выдачи</td>
        </tr>
      </table>
    </section>
${includeEmployeeCopy ? `
    <div class="cut-line">✂ Линия отреза (верхняя часть хранится в организации, нижняя передаётся сотруднику)</div>

    <!-- BOTTOM HALF: EMPLOYEE PAY STUB -->
    <section class="copy copy--stub">
      <div class="copy__top">
        <div>
          ${orgTitle ? `<div class="org-name">${escapeHtml(orgTitle)}</div>` : ""}
          ${isManual
            ? (r.periodMonth ? `<div class="org-meta">Месяц начисления: ${escapeHtml(monthDisplay)}</div>` : "")
            : `<div class="org-meta">Касса: ${escapeHtml(r.cashDeskName || "—")} · ${escapeHtml(periodDisplay)}</div>`}
        </div>
        <div class="doc-stamp">
          <div class="doc-stamp__badge">Экземпляр сотрудника</div>
          ${isManual
            ? `<div>Квитанция от <strong>${escapeHtml(dateDisplay)}</strong></div>`
            : `<div>РКО <strong>${escapeHtml(docNum)}</strong> от <strong>${escapeHtml(dateDisplay)}</strong></div>`}
        </div>
      </div>

      <div class="doc-title">
        <h1>${isManual ? "Квитанция о выдаче" : "Расчётный листок"}</h1>
      </div>

      <table class="meta-grid">
        <tr>
          <td class="label">Сотрудник:</td>
          <td class="val">${escapeHtml(r.employeeName || "—")} (${escapeHtml(positionText)})</td>
        </tr>
      </table>

      <table class="calc-table">
        <thead>
          <tr>
            <th>${isManual ? "Выплата" : "Показатель расчёта"}</th>
            <th class="num">Сумма</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="amount-words">
        <strong>Получено на руки прописью:</strong> ${escapeHtml(words)}.
      </div>

      <table class="sig-grid">
        <tr>
          <td class="sig-role">Выдал (кассир / рук.):</td>
          <td class="sig-line">&nbsp;</td>
          <td class="sig-fio">${escapeHtml(r.issuerName || "")}</td>
          <td class="sig-date">${escapeHtml(formatDateRu(r.documentDate))}</td>
        </tr>
      </table>
    </section>` : ""}
  </div>
</body>
</html>`;
}

export function printSalaryReceiptIframe(receipt, options = {}) {
  const html = buildSalaryReceiptHtml(receipt, options);
  const existing = document.getElementById("salary-receipt-print-frame");
  if (existing) existing.remove();

  const iframe = document.createElement("iframe");
  iframe.id = "salary-receipt-print-frame";
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.append(iframe);

  const win = iframe.contentWindow;
  if (!win) {
    iframe.remove();
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();

  const triggerPrint = () => {
    try {
      win.focus();
      win.print();
    } finally {
      window.setTimeout(() => iframe.remove(), 1200);
    }
  };
  if (win.document.readyState === "complete") {
    window.setTimeout(triggerPrint, 60);
  } else {
    iframe.addEventListener("load", () => window.setTimeout(triggerPrint, 60), { once: true });
  }
}

export function openSalaryReceiptPreview(receipt) {
  const dialog = document.getElementById("salary-receipt-dialog");
  const titleEl = document.getElementById("salary-receipt-title");
  const frame = document.getElementById("salary-receipt-preview-frame");
  const printBtn = document.getElementById("salary-receipt-print-btn");
  const closeBtn = document.getElementById("salary-receipt-close-btn");
  const subtitle = document.getElementById("salary-receipt-subtitle");
  const employeeCopyToggle = document.getElementById("salary-receipt-include-employee-copy");
  if (!dialog || !frame) {
    printSalaryReceiptIframe(receipt, { includeEmployeeCopy: false });
    return;
  }

  const isManual = Boolean(receipt?.manualReceipt);
  const docNum = receipt?.documentNumber ? `№ ${receipt.documentNumber}` : "б/н";
  if (titleEl) {
    titleEl.textContent = isManual ? "Квитанция о выдаче денег" : "Квитанция о выдаче заработной платы";
  }
  if (subtitle) {
    subtitle.textContent = isManual
      ? `${receipt?.employeeName || ""} · ${formatRub(receipt?.amount || 0)}`
      : `Расход из кассы ${docNum} · ${receipt?.employeeName || ""} · ${formatRub(receipt?.amount || 0)}`;
  }

  const renderPreview = () => {
    const includeEmployeeCopy = Boolean(employeeCopyToggle?.checked);
    frame.srcdoc = buildSalaryReceiptHtml(receipt, { includeEmployeeCopy });
  };

  if (employeeCopyToggle) {
    employeeCopyToggle.checked = false;
    employeeCopyToggle.onchange = renderPreview;
  }
  renderPreview();

  if (printBtn) {
    printBtn.onclick = () => {
      try {
        if (frame.contentWindow) {
          frame.contentWindow.focus();
          frame.contentWindow.print();
          return;
        }
      } catch {
        // Fallback to hidden iframe printer
      }
      printSalaryReceiptIframe(receipt, { includeEmployeeCopy: Boolean(employeeCopyToggle?.checked) });
    };
  }
  if (closeBtn) {
    closeBtn.onclick = () => dialog.close();
  }
  if (!dialog.dataset.backdropBound) {
    dialog.dataset.backdropBound = "1";
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  if (!dialog.open) dialog.showModal();
}
