// Printable monochrome A4 Landscape Employee Work Sheet.
// Minimal layout: employee name on top + 6-column table only.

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

function renderSheetPage(empName, rowsCount) {
  return `
    <section class="sheet-page">
      <header class="sheet-head">
        <div class="sheet-employee">
          <span class="emp-label">Сотрудник:</span>
          <strong class="emp-name">${escapeHtml(empName || "________________________________________")}</strong>
        </div>
      </header>

      <table class="work-table">
        <thead>
          <tr>
            <th class="col-date">Дата</th>
            <th class="col-car">Автомобиль</th>
            <th class="col-works">Выполненные работы</th>
            <th class="col-amount">Сумма</th>
            <th class="col-sig-senior">Подпись старшего механика</th>
            <th class="col-sig-shop">Подпись продавца</th>
          </tr>
        </thead>
        <tbody>
          ${renderBlankRows(rowsCount)}
        </tbody>
      </table>
    </section>
  `;
}

export function buildEmployeeWorkSheetHtml(employee, { doubleSided = false, rowsPerPage = 13 } = {}) {
  const empName = (employee?.name || "").trim();
  const safeRows = Number.isInteger(rowsPerPage) && rowsPerPage >= 6 && rowsPerPage <= 20 ? rowsPerPage : 13;
  const totalPages = doubleSided ? 2 : 1;
  const pages = [];
  for (let p = 1; p <= totalPages; p += 1) {
    pages.push(renderSheetPage(empName, safeRows));
  }

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(empName || "Сотрудник")}</title>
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
        padding: 7mm 9mm;
        box-shadow: 0 4px 18px rgba(15, 23, 42, 0.14);
      }
    }
    @media print {
      .sheet-page {
        width: 297mm;
        height: 210mm;
        padding: 7mm 9mm;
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
      margin-bottom: 3.5mm;
    }
    .sheet-employee {
      font-size: 13pt;
      line-height: 1.2;
    }
    .emp-label {
      font-weight: 600;
      color: #222222;
      margin-right: 2mm;
    }
    .emp-name {
      font-weight: 800;
      color: #000000;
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
      font-size: 8.5pt;
      font-weight: 700;
      text-align: center;
      color: #000000;
      line-height: 1.18;
      padding: 1.6mm 1.4mm;
    }
    .work-table tbody td {
      height: 13.2mm;
    }
    .col-date {
      width: 8.5%;
    }
    .col-car {
      width: 16.5%;
    }
    .col-works {
      width: 49%;
    }
    .col-amount {
      width: 9%;
    }
    .col-sig-senior {
      width: 8.5%;
    }
    .col-sig-shop {
      width: 8.5%;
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
  if (subtitle) {
    subtitle.textContent = empName;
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
