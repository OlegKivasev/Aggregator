import { createCartToast } from "./cart-toast.js";

const utf8Encoder = new TextEncoder();
const qtyFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const moneyFormatter = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const NOMENCLATURE_EXPORT_COLUMNS = [
  { key: "name", label: "Наименование", width: 46, type: "string", defaultChecked: true },
  { key: "article", label: "Артикул", width: 20, type: "string", defaultChecked: true },
  { key: "barcode", label: "Штрихкод", width: 22, type: "string", defaultChecked: true },
  { key: "quantity", label: "Остаток (склад)", width: 15, type: "number", defaultChecked: true },
  { key: "replacementQty", label: "Замены / аналоги", width: 16, type: "number", defaultChecked: true },
  { key: "totalQty", label: "Остаток всего", width: 14, type: "number", defaultChecked: true },
  { key: "incoming", label: "К поступлению", width: 15, type: "number", defaultChecked: false },
  { key: "price", label: "Цена", width: 14, type: "money", defaultChecked: true },
];

const roundQty = (value) => Math.round((Number(value) || 0) * 1000) / 1000;

export function getProductStockBreakdown(product) {
  const total = Number.isFinite(product?.quantity) ? product.quantity : 0;
  const details = product?.stockDetails;
  if (!details) {
    return { original: roundQty(total), replacement: 0, total: roundQty(total) };
  }
  const original = Number.isFinite(details.original) ? details.original : 0;
  const replacements = Array.isArray(details.replacements) ? details.replacements : [];
  const replacement = replacements.reduce((sum, line) => sum + (line?.quantity > 0 ? line.quantity : 0), 0);
  return {
    original: roundQty(original),
    replacement: roundQty(replacement),
    total: roundQty(original + replacement),
  };
}

export function summarizeSelectionStock(products) {
  const list = Array.isArray(products) ? products.filter(Boolean) : [];
  const selectedIds = new Set(list.map((p) => p?.id).filter(Boolean));
  const seenReplKeys = new Set();
  let ownStock = 0;
  let replacementStock = 0;

  for (const product of list) {
    const details = product?.stockDetails;
    if (!details) {
      ownStock += Number.isFinite(product?.quantity) ? product.quantity : 0;
      continue;
    }
    ownStock += Number.isFinite(details.original) ? details.original : 0;
    const replacements = Array.isArray(details.replacements) ? details.replacements : [];
    for (const line of replacements) {
      if (!(line?.quantity > 0)) continue;
      if (line.id && selectedIds.has(line.id)) continue;
      const key = line.id || `${String(line.name ?? "").trim()}|${String(line.article ?? "").trim()}`;
      if (seenReplKeys.has(key)) continue;
      seenReplKeys.add(key);
      replacementStock += line.quantity;
    }
  }

  ownStock = roundQty(ownStock);
  replacementStock = roundQty(replacementStock);
  return {
    count: list.length,
    ownStock,
    replacementStock,
    totalWithReplacements: roundQty(ownStock + replacementStock),
  };
}

const crc32Table = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

function computeCrc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = crc32Table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function colLetter(index) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function createStoredZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = utf8Encoder.encode(entry.name);
    const dataBytes = typeof entry.data === "string" ? utf8Encoder.encode(entry.data) : entry.data;
    const crc = computeCrc32(dataBytes);
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);
    parts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    central.push(centralHeader);

    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const chunk of [...parts, ...central, eocd]) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

export function formatProductBarcodes(product) {
  if (Array.isArray(product?.barcodes) && product.barcodes.length > 0) {
    return product.barcodes.join(", ");
  }
  return "";
}

export function extractExportCellValue(product, colKey) {
  if (colKey === "name") return String(product?.name ?? "").trim();
  if (colKey === "article") return String(product?.article ?? "").trim();
  if (colKey === "barcode") return formatProductBarcodes(product);
  if (colKey === "quantity") return getProductStockBreakdown(product).original;
  if (colKey === "replacementQty") return getProductStockBreakdown(product).replacement;
  if (colKey === "totalQty") return getProductStockBreakdown(product).total;
  if (colKey === "incoming") {
    const orig = Number(product?.incoming?.original ?? 0);
    const repl = Number(product?.incoming?.replacement ?? 0);
    return Number.isFinite(orig + repl) ? roundQty(orig + repl) : 0;
  }
  if (colKey === "price") {
    return product?.price && Number.isFinite(product.price.amount) ? product.price.amount : null;
  }
  return "";
}

export function formatExportCellDisplay(value, colType) {
  if (value === null || value === undefined || value === "") return "";
  if (colType === "number") return qtyFormatter.format(value);
  if (colType === "money") return moneyFormatter.format(value);
  return String(value);
}

function buildStylesXml() {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<numFmts count="2">',
    '<numFmt numFmtId="164" formatCode="#,##0.00"/>',
    '<numFmt numFmtId="165" formatCode="#,##0.###"/>',
    '</numFmts>',
    '<fonts count="2">',
    '<font><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><sz val="11"/><name val="Calibri"/></font>',
    '</fonts>',
    '<fills count="3">',
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F6"/><bgColor indexed="64"/></patternFill></fill>',
    '</fills>',
    '<borders count="2">',
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
    '<border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>',
    '</borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="4">',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"/>',
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="left" vertical="center"/></xf>',
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>',
    '</cellXfs>',
    '</styleSheet>',
  ].join("");
}

export function buildNomenclatureXlsx(products, columnKeys) {
  const columns = NOMENCLATURE_EXPORT_COLUMNS.filter((c) => columnKeys.includes(c.key));
  const activeCols = columns.length ? columns : [NOMENCLATURE_EXPORT_COLUMNS[0]];
  const allCols = [{ key: "index", label: "№", width: 6, type: "number" }, ...activeCols];

  const colsXml = allCols
    .map((col, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${col.width}" customWidth="1"/>`)
    .join("");

  const headerCells = allCols
    .map((col, idx) => `<c r="${colLetter(idx)}1" t="inlineStr" s="1"><is><t>${escapeXml(col.label)}</t></is></c>`)
    .join("");
  const rowXmls = [`<row r="1" ht="22" customHeight="1">${headerCells}</row>`];

  const stockSummary = summarizeSelectionStock(products);

  products.forEach((product, rowIdx) => {
    const excelRow = rowIdx + 2;
    const cells = allCols.map((col, colIdx) => {
      const ref = `${colLetter(colIdx)}${excelRow}`;
      if (col.key === "index") {
        return `<c r="${ref}" s="2"><v>${rowIdx + 1}</v></c>`;
      }
      const val = extractExportCellValue(product, col.key);
      if (val === null || val === undefined || val === "") {
        return `<c r="${ref}" t="inlineStr" s="0"><is><t></t></is></c>`;
      }
      if (col.type === "number" && typeof val === "number") {
        return `<c r="${ref}" s="2"><v>${val}</v></c>`;
      }
      if (col.type === "money" && typeof val === "number") {
        return `<c r="${ref}" s="3"><v>${val}</v></c>`;
      }
      return `<c r="${ref}" t="inlineStr" s="0"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
    }).join("");
    rowXmls.push(`<row r="${excelRow}">${cells}</row>`);
  });

  if (products.length > 0) {
    const totalExcelRow = products.length + 2;
    const totalCells = allCols.map((col, colIdx) => {
      const ref = `${colLetter(colIdx)}${totalExcelRow}`;
      if (col.key === "index") return `<c r="${ref}" t="inlineStr" s="1"><is><t></t></is></c>`;
      if (col.key === "name") return `<c r="${ref}" t="inlineStr" s="1"><is><t>Итого (${stockSummary.count})</t></is></c>`;
      if (col.key === "quantity") return `<c r="${ref}" s="2"><v>${stockSummary.ownStock}</v></c>`;
      if (col.key === "replacementQty") return `<c r="${ref}" s="2"><v>${stockSummary.replacementStock}</v></c>`;
      if (col.key === "totalQty") return `<c r="${ref}" s="2"><v>${stockSummary.totalWithReplacements}</v></c>`;
      return `<c r="${ref}" t="inlineStr" s="1"><is><t></t></is></c>`;
    }).join("");
    rowXmls.push(`<row r="${totalExcelRow}" ht="20" customHeight="1">${totalCells}</row>`);
  }

  const sheetXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    `<cols>${colsXml}</cols>`,
    `<sheetData>${rowXmls.join("")}</sheetData>`,
    '</worksheet>',
  ].join("");

  const contentTypesXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    '</Types>',
  ].join("");

  const rootRelsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    '</Relationships>',
  ].join("");

  const workbookXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    '<sheets><sheet name="Номенклатура" sheetId="1" r:id="rId1"/></sheets>',
    '</workbook>',
  ].join("");

  const workbookRelsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>',
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '</Relationships>',
  ].join("");

  return createStoredZip([
    { name: "[Content_Types].xml", data: contentTypesXml },
    { name: "_rels/.rels", data: rootRelsXml },
    { name: "xl/workbook.xml", data: workbookXml },
    { name: "xl/_rels/workbook.xml.rels", data: workbookRelsXml },
    { name: "xl/styles.xml", data: buildStylesXml() },
    { name: "xl/worksheets/sheet1.xml", data: sheetXml },
  ]);
}

export function buildNomenclatureClipboard(products, columnKeys) {
  const columns = NOMENCLATURE_EXPORT_COLUMNS.filter((c) => columnKeys.includes(c.key));
  const activeCols = columns.length ? columns : [NOMENCLATURE_EXPORT_COLUMNS[0]];
  const headers = ["№", ...activeCols.map((c) => c.label)];
  const sanitize = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();

  const stockSummary = summarizeSelectionStock(products);
  const tsvLines = [headers.join("\t")];
  products.forEach((product, idx) => {
    const row = [
      String(idx + 1),
      ...activeCols.map((c) => sanitize(formatExportCellDisplay(extractExportCellValue(product, c.key), c.type))),
    ];
    tsvLines.push(row.join("\t"));
  });
  if (products.length > 0) {
    tsvLines.push([
      "",
      ...activeCols.map((c) => {
        if (c.key === "name") return `Итого (${stockSummary.count})`;
        if (c.key === "quantity") return formatExportCellDisplay(stockSummary.ownStock, "number");
        if (c.key === "replacementQty") return formatExportCellDisplay(stockSummary.replacementStock, "number");
        if (c.key === "totalQty") return formatExportCellDisplay(stockSummary.totalWithReplacements, "number");
        return "";
      }),
    ].join("\t"));
  }

  const thStyle = "border:1px solid #cbd5e1;background:#eef2f6;padding:6px 10px;font-weight:700;text-align:left;";
  const tdStyle = "border:1px solid #d5dde5;padding:6px 10px;";
  const tfStyle = "border:1px solid #cbd5e1;background:#f6f8fa;padding:6px 10px;font-weight:700;";
  const htmlHead = `<tr>${headers.map((h) => `<th style="${thStyle}">${escapeHtml(h)}</th>`).join("")}</tr>`;
  const htmlBody = products.map((product, idx) => {
    const cells = [
      `<td style="${tdStyle}text-align:right;">${idx + 1}</td>`,
      ...activeCols.map((c) => {
        const text = formatExportCellDisplay(extractExportCellValue(product, c.key), c.type);
        const align = c.type === "number" || c.type === "money" ? "text-align:right;white-space:nowrap;" : "";
        return `<td style="${tdStyle}${align}">${escapeHtml(text || "—")}</td>`;
      }),
    ].join("");
    return `<tr>${cells}</tr>`;
  }).join("");
  const htmlFoot = products.length > 0
    ? `<tfoot><tr><td style="${tfStyle}"></td>${activeCols.map((c) => {
      if (c.key === "name") return `<td style="${tfStyle}">Итого (${stockSummary.count})</td>`;
      if (c.key === "quantity") return `<td style="${tfStyle}text-align:right;">${escapeHtml(formatExportCellDisplay(stockSummary.ownStock, "number"))}</td>`;
      if (c.key === "replacementQty") return `<td style="${tfStyle}text-align:right;">${escapeHtml(formatExportCellDisplay(stockSummary.replacementStock, "number"))}</td>`;
      if (c.key === "totalQty") return `<td style="${tfStyle}text-align:right;">${escapeHtml(formatExportCellDisplay(stockSummary.totalWithReplacements, "number"))}</td>`;
      return `<td style="${tfStyle}"></td>`;
    }).join("")}</tr></tfoot>`
    : "";

  return {
    tsv: tsvLines.join("\n"),
    html: `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:13px;color:#16222e;"><thead>${htmlHead}</thead><tbody>${htmlBody}</tbody>${htmlFoot}</table>`,
  };
}

export function createNomenclatureExportDialog() {
  const dialog = document.getElementById("nomenclature-export-dialog");
  const summary = document.getElementById("nomenclature-export-summary");
  const columnsWrap = document.getElementById("nomenclature-export-columns");
  const thead = document.getElementById("nomenclature-export-thead");
  const tbody = document.getElementById("nomenclature-export-tbody");
  const copyBtn = document.getElementById("nomenclature-export-copy");
  const xlsxBtn = document.getElementById("nomenclature-export-xlsx");
  const closeBtn = document.getElementById("nomenclature-export-close");
  const status = document.getElementById("nomenclature-export-status");
  const showToast = createCartToast(document.body);

  if (!dialog || !summary || !columnsWrap || !thead || !tbody || !copyBtn || !xlsxBtn || !closeBtn) {
    return { open() {} };
  }

  let currentProducts = [];
  let selectedKeys = new Set(NOMENCLATURE_EXPORT_COLUMNS.filter((c) => c.defaultChecked).map((c) => c.key));
  let opener = null;

  const activeColumnKeys = () => NOMENCLATURE_EXPORT_COLUMNS.filter((c) => selectedKeys.has(c.key)).map((c) => c.key);

  const renderPreview = () => {
    const keys = activeColumnKeys();
    const cols = NOMENCLATURE_EXPORT_COLUMNS.filter((c) => keys.includes(c.key));
    thead.replaceChildren();
    const headRow = document.createElement("tr");
    for (const label of ["№", ...cols.map((c) => c.label)]) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = label;
      headRow.append(th);
    }
    thead.append(headRow);

    tbody.replaceChildren();
    const frag = document.createDocumentFragment();
    currentProducts.forEach((product, idx) => {
      const tr = document.createElement("tr");
      const numTd = document.createElement("td");
      numTd.textContent = String(idx + 1);
      tr.append(numTd);
      for (const col of cols) {
        const td = document.createElement("td");
        if (col.key === "article" || col.key === "barcode") td.className = "bulk-rename-cell--article";
        const val = formatExportCellDisplay(extractExportCellValue(product, col.key), col.type);
        td.textContent = val || "—";
        tr.append(td);
      }
      frag.append(tr);
    });
    if (currentProducts.length > 0) {
      const st = summarizeSelectionStock(currentProducts);
      const totalTr = document.createElement("tr");
      totalTr.className = "nomenclature-export-total-row";
      const emptyTd = document.createElement("td");
      totalTr.append(emptyTd);
      for (const col of cols) {
        const td = document.createElement("td");
        if (col.key === "name") td.textContent = `Итого (${st.count})`;
        else if (col.key === "quantity") td.textContent = formatExportCellDisplay(st.ownStock, "number");
        else if (col.key === "replacementQty") td.textContent = formatExportCellDisplay(st.replacementStock, "number");
        else if (col.key === "totalQty") td.textContent = formatExportCellDisplay(st.totalWithReplacements, "number");
        totalTr.append(td);
      }
      frag.append(totalTr);
    }
    tbody.append(frag);

    const disabled = currentProducts.length === 0 || cols.length === 0;
    copyBtn.disabled = disabled;
    xlsxBtn.disabled = disabled;
  };

  const renderColumnToggles = () => {
    columnsWrap.replaceChildren();
    for (const col of NOMENCLATURE_EXPORT_COLUMNS) {
      const label = document.createElement("label");
      label.className = "bulk-rename-auto-cat";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = selectedKeys.has(col.key);
      cb.addEventListener("change", () => {
        if (cb.checked) selectedKeys.add(col.key);
        else selectedKeys.delete(col.key);
        renderPreview();
      });
      const span = document.createElement("span");
      span.textContent = col.label;
      label.append(cb, span);
      columnsWrap.append(label);
    }
  };

  const open = (products, { sourceLabel = "", trigger = null } = {}) => {
    const list = Array.isArray(products) ? products.filter(Boolean) : [];
    if (!list.length) return;
    currentProducts = list;
    opener = trigger;
    const hasPrice = list.some((p) => p?.price && Number.isFinite(p.price.amount));
    if (!hasPrice) selectedKeys.delete("price");
    else selectedKeys.add("price");
    const st = summarizeSelectionStock(list);
    summary.textContent = `${sourceLabel || "Позиций для экспорта"}: ${list.length.toLocaleString("ru-RU")} (на складе: ${qtyFormatter.format(st.ownStock)}, замен/аналогов: ${qtyFormatter.format(st.replacementStock)}, всего: ${qtyFormatter.format(st.totalWithReplacements)})`;
    if (status) status.textContent = "";
    renderColumnToggles();
    renderPreview();
    dialog.showModal();
  };

  copyBtn.addEventListener("click", async () => {
    const keys = activeColumnKeys();
    const { tsv, html } = buildNomenclatureClipboard(currentProducts, keys);
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([tsv], { type: "text/plain" }),
            "text/html": new Blob([html], { type: "text/html" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(tsv);
      }
      showToast("Таблица скопирована в буфер обмена.");
      if (status) status.textContent = "Таблица скопирована в буфер обмена.";
    } catch {
      if (status) status.textContent = "Не удалось скопировать таблицу.";
    }
  });

  xlsxBtn.addEventListener("click", () => {
    const keys = activeColumnKeys();
    const bytes = buildNomenclatureXlsx(currentProducts, keys);
    const blob = new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const today = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `Номенклатура_${today}.xlsx`;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Файл Excel (.xlsx) скачан.");
  });

  closeBtn.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    currentProducts = [];
    tbody.replaceChildren();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  });

  return { open };
}
