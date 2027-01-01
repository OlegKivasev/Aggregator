// Printable monochrome A4 Landscape Employee Work Sheet ("Лист учёта выполненных работ").
// Designed for mechanics/employees to log completed jobs by hand, get senior mechanic sign-off,
// and hand in to the shop for 1C entry & counter-signature.

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderBlankRows(count) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    rows.push(`
      <tr>
        <td class="col-date">&nbsp;</td>
        <td class="col-car">&nbsp;</td>
        <td class="col-works">&nbsp;</td>
        <td class="col-amount">&nbsp;</td>
        <td class="col-sig-senior">&nbsp;</td>
        <td class="col-sig-shop">&nbsp;</td>
      </tr>
    `);
  }
  return rows.join("");
}

function renderSheetPage(empName, empPosition, pageNum, totalPages, rowsCount) {
  const pageTag = totalPages > 1 ? `Стр. ${pageNum} из ${totalPages}` : "Лист № ________";
  const posPart = empPosition ? `<span class="emp-pos">(${escapeHtml(empPosition)})</span>` : "";

  return `
    <section class="sheet-page">
      <header class="sheet-head">
        <div class="sheet-head__left">
          <div class="sheet-kicker">ЛИСТ УЧЁТА ВЫПОЛНЕННЫХ РАБОТ</div>
          <div class="sheet-employee">
            <span class="emp-label">Сотрудник:</span>
            <strong class="emp-name">${escapeHtml(empName || "________________________________________")}</strong>
            ${posPart}
          </div>
        </div>
        <div class="sheet-head__right">
          <div class="sheet-meta-line">${escapeHtml(pageTag)}</div>
          <div class="sheet-meta-line">Период: ______________________</div>
        </div>
      </header>

      <table class="work-table">
        <thead>
          <tr>
            <th class="col-date">Дата</th>
            <th class="col-car">Автомобиль</th>
            <th class="col-works">Выполненные работы</th>
            <th class="col-amount">Сумма, ₽</th>
            <th class="col-sig-senior">Подпись старшего механика</th>
            <th class="col-sig-shop">Подпись сотрудника (внёс в базу)</th>
          </tr>
        </thead>
        <tbody>
          ${renderBlankRows(rowsCount)}
        </tbody>
      </table>

      <footer class="sheet-foot">
        <span>Заполняется сотрудником → подпись старшего механика → внесение в базу и подпись в магазине</span>
        <span>Итого по листу: ________________ ₽</span>
      </footer>
    </section>
  `;
}

export function buildEmployeeWorkSheetHtml(employee, { doubleSided = false, rowsPerPage = 12 } = {}) {
  const empName = (employee?.name || "").trim();
  const empPosition = (employee?.position || "").trim();
  const safeRows = Number.isInteger(rowsPerPage) && rowsPerPage >= 6 && rowsPerPage <= 20 ? rowsPerPage : 12;
  const totalPages = doubleSided ? 2 : 1;
  const pages = [];
  for (let p = 1; p <= totalPages; p += 1) {
    pages.push(renderSheetPage(empName, empPosition, p, totalPages, safeRows));
  }

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <title>Листок работ — ${escapeHtml(empName || "Сотрудник")}</title>
  <style>
    @page {
      size: A4 landscape;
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
      font-size: 9.5pt;
      line-height: 1.25;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    @media screen {
      html, body {
        background: #eef2f6;
        padding: 10px 0 18px;
      }
      .sheet-page {
        width: 287mm;
        max-width: calc(100vw - 24px);
        margin: 0 auto 14px;
        background: #ffffff;
        padding: 8mm 9mm;
        box-shadow: 0 4px 18px rgba(15, 23, 42, 0.14);
      }
    }
    @media print {
      .sheet-page {
        width: 297mm;
        height: 210mm;
        padding: 8mm 9mm;
        page-break-after: always;
        break-after: page;
        display: flex;
        flex-direction: column;
      }
      .sheet-page:last-child {
        page-break-after: auto;
        break-after: auto;
      }
    }
    .sheet-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 10mm;
      padding-bottom: 3mm;
      margin-bottom: 3mm;
      border-bottom: 1.4pt solid #111111;
    }
    .sheet-kicker {
      font-size: 8.5pt;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #333333;
      margin-bottom: 1.5mm;
    }
    .sheet-employee {
      font-size: 13pt;
      line-height: 1.2;
    }
    .emp-label {
      font-weight: 600;
      color: #222222;
      margin-right: 1.5mm;
    }
    .emp-name {
      font-weight: 800;
      color: #000000;
    }
    .emp-pos {
      font-size: 9.5pt;
      font-weight: 500;
      color: #444444;
      margin-left: 2mm;
    }
    .sheet-head__right {
      text-align: right;
      white-space: nowrap;
      font-size: 9pt;
      color: #222222;
    }
    .sheet-meta-line + .sheet-meta-line {
      margin-top: 1.5mm;
    }
    .work-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      flex: 1 1 auto;
    }
    .work-table th,
    .work-table td {
      border: 0.85pt solid #111111;
      padding: 1.8mm 2mm;
      vertical-align: middle;
    }
    .work-table thead th {
      background: #f2f2f2;
      font-size: 8.8pt;
      font-weight: 700;
      text-align: center;
      color: #000000;
      line-height: 1.2;
    }
    .work-table tbody td {
      height: 12.6mm;
    }
    .col-date {
      width: 9%;
    }
    .col-car {
      width: 17%;
    }
    .col-works {
      width: 41%;
    }
    .col-amount {
      width: 9%;
    }
    .col-sig-senior {
      width: 12%;
    }
    .col-sig-shop {
      width: 12%;
    }
    .sheet-foot {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8mm;
      margin-top: 2.5mm;
      font-size: 8.5pt;
      color: #333333;
      font-weight: 600;
    }
  </style>
</head>
<body>
  ${pages.join("\n")}
</body>
</html>`;
}

export function printEmployeeWorkSheetIframe(employee, options = {}) {
  const html = buildEmployeeWorkSheetHtml(employee, options);
  const existing = document.getElementById("employee-worksheet-print-frame");
  if (existing) existing.remove();

  const iframe = document.createElement("iframe");
  iframe.id = "employee-worksheet-print-frame";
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

export function openEmployeeWorkSheetPreview(employee) {
  const dialog = document.getElementById("employee-worksheet-dialog");
  const frame = document.getElementById("employee-worksheet-preview-frame");
  const printBtn = document.getElementById("employee-worksheet-print-btn");
  const closeBtn = document.getElementById("employee-worksheet-close-btn");
  const subtitle = document.getElementById("employee-worksheet-subtitle");
  const doubleSidedToggle = document.getElementById("employee-worksheet-double-sided");

  if (!dialog || !frame) {
    printEmployeeWorkSheetIframe(employee, { doubleSided: false });
    return;
  }

  const empName = (employee?.name || "Сотрудник").trim();
  const empPos = (employee?.position || "").trim();
  if (subtitle) {
    subtitle.textContent = empPos ? `${empName} · ${empPos} · А4 альбомная` : `${empName} · А4 альбомная`;
  }

  const renderPreview = () => {
    const doubleSided = Boolean(doubleSidedToggle?.checked);
    frame.srcdoc = buildEmployeeWorkSheetHtml(employee, { doubleSided });
  };

  if (doubleSidedToggle) {
    doubleSidedToggle.checked = false;
    doubleSidedToggle.onchange = renderPreview;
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
        // Fallback to hidden iframe print below
      }
      printEmployeeWorkSheetIframe(employee, { doubleSided: Boolean(doubleSidedToggle?.checked) });
    };
  }

  if (closeBtn) {
    closeBtn.onclick = () => dialog.close();
  }
  dialog.onclick = (event) => {
    if (event.target === dialog) dialog.close();
  };

  if (!dialog.open) {
    dialog.showModal();
  }
}
