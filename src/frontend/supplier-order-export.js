const RUB_CURRENCIES = new Set(["", "643", "810", "RUB", "RUR"]);
const quantityFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const decimalFormatter = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const utf8Encoder = new TextEncoder();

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

export function formatExportDate(value) {
  if (!value || typeof value !== "string") return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : value;
}

export function currencySymbol(currency) {
  const normalized = String(currency || "").trim().toUpperCase();
  if (RUB_CURRENCIES.has(normalized)) return "₽";
  return normalized;
}

export function formatExportMoney(amount, currency) {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "—";
  const symbol = currencySymbol(currency);
  return symbol ? `${decimalFormatter.format(amount)} ${symbol}` : decimalFormatter.format(amount);
}

export function formatExportQuantity(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return quantityFormatter.format(value);
}

export function isProductReceived(product) {
  return product?.receipt === "Пришёл";
}

export function prepareSupplierExportData(order, options = {}) {
  const products = Array.isArray(order?.products) ? order.products : [];
  const hasPrices = !order?.market && products.some((item) => (
    (item.price !== null && Number.isFinite(item.price))
    || (item.amount !== null && Number.isFinite(item.amount))
  ));
  const includePrices = options.includePrices === undefined ? hasPrices : Boolean(options.includePrices && hasPrices);
  const onlyUnreceived = Boolean(options.onlyUnreceived);
  const excluded = options.excludedIndices instanceof Set ? options.excludedIndices : new Set();

  let receivedCount = 0;
  let unreceivedCount = 0;
  for (const item of products) {
    if (isProductReceived(item)) receivedCount++;
    else unreceivedCount++;
  }
  const hasMixedReceipt = receivedCount > 0 && unreceivedCount > 0;

  const candidateRows = [];
  for (let sourceIndex = 0; sourceIndex < products.length; sourceIndex++) {
    const item = products[sourceIndex];
    if (onlyUnreceived && isProductReceived(item)) continue;
    const qty = Number.isFinite(item.quantity) ? item.quantity : 0;
    const price = item.price !== null && Number.isFinite(item.price) ? item.price : null;
    const amount = item.amount !== null && Number.isFinite(item.amount)
      ? item.amount
      : (price !== null ? Math.round(price * qty * 100) / 100 : null);
    candidateRows.push({
      sourceIndex,
      selected: !excluded.has(sourceIndex),
      name: String(item.name ?? "").trim(),
      article: String(item.article ?? "").trim(),
      quantity: qty,
      price,
      amount,
      receipt: String(item.receipt ?? ""),
    });
  }

  const rows = [];
  let totalQtyMilli = 0;
  let totalAmountKopecks = 0;
  let hasAnyAmount = false;

  for (const row of candidateRows) {
    if (!row.selected) continue;
    const numbered = { ...row, index: rows.length + 1 };
    rows.push(numbered);
    totalQtyMilli += Math.round(row.quantity * 1000);
    if (includePrices && row.amount !== null) {
      totalAmountKopecks += Math.round(row.amount * 100);
      hasAnyAmount = true;
    }
  }

  return {
    number: String(order?.number ?? "").trim(),
    dateText: formatExportDate(order?.date),
    supplier: String(order?.supplier ?? "").trim(),
    currency: String(order?.currency ?? "643"),
    hasPrices,
    includePrices,
    onlyUnreceived,
    hasMixedReceipt,
    receivedCount,
    unreceivedCount,
    candidateRows,
    rows,
    totalQuantity: Math.round(totalQtyMilli) / 1000,
    totalAmount: includePrices && hasAnyAmount ? totalAmountKopecks / 100 : null,
  };
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function columnLetter(index) {
  let n = index;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function inlineStrCell(ref, value, styleIndex) {
  const safe = escapeXml(value);
  const preserve = /^\s|\s$|\n/.test(String(value ?? "")) ? ' xml:space="preserve"' : "";
  return `<c r="${ref}" s="${styleIndex}" t="inlineStr"><is><t${preserve}>${safe}</t></is></c>`;
}

function numberCell(ref, value, styleIndex) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return `<c r="${ref}" s="${styleIndex}"/>`;
  }
  return `<c r="${ref}" s="${styleIndex}"><v>${value}</v></c>`;
}

function formulaCell(ref, formula, cachedValue, styleIndex) {
  if (cachedValue === null || cachedValue === undefined || !Number.isFinite(cachedValue)) {
    return `<c r="${ref}" s="${styleIndex}"/>`;
  }
  return `<c r="${ref}" s="${styleIndex}"><f>${escapeXml(formula)}</f><v>${cachedValue}</v></c>`;
}

function emptyCell(ref, styleIndex) {
  return `<c r="${ref}" s="${styleIndex}"/>`;
}

function createStoredZip(entries) {
  const encodedEntries = entries.map((entry) => {
    const nameBytes = utf8Encoder.encode(entry.name);
    const dataBytes = entry.data instanceof Uint8Array ? entry.data : utf8Encoder.encode(entry.data);
    return {
      nameBytes,
      dataBytes,
      crc: computeCrc32(dataBytes),
      offset: 0,
    };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const entry of encodedEntries) {
    entry.offset = localSize;
    localSize += 30 + entry.nameBytes.length + entry.dataBytes.length;
    centralSize += 46 + entry.nameBytes.length;
  }

  const totalSize = localSize + centralSize + 22;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  // Fixed valid MS-DOS timestamp (2026-01-01 00:00:00) for deterministic output.
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  let cursor = 0;
  for (const entry of encodedEntries) {
    view.setUint32(cursor, 0x04034b50, true); // Local file header signature
    view.setUint16(cursor + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(cursor + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 8, 0, true); // Compression method: 0 (stored)
    view.setUint16(cursor + 10, dosTime, true);
    view.setUint16(cursor + 12, dosDate, true);
    view.setUint32(cursor + 14, entry.crc, true);
    view.setUint32(cursor + 18, entry.dataBytes.length, true);
    view.setUint32(cursor + 22, entry.dataBytes.length, true);
    view.setUint16(cursor + 26, entry.nameBytes.length, true);
    view.setUint16(cursor + 28, 0, true); // Extra field length
    cursor += 30;
    output.set(entry.nameBytes, cursor);
    cursor += entry.nameBytes.length;
    output.set(entry.dataBytes, cursor);
    cursor += entry.dataBytes.length;
  }

  const centralOffset = cursor;
  for (const entry of encodedEntries) {
    view.setUint32(cursor, 0x02014b50, true); // Central directory signature
    view.setUint16(cursor + 4, 20, true); // Version made by
    view.setUint16(cursor + 6, 20, true); // Version needed
    view.setUint16(cursor + 8, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 10, 0, true); // Compression method: 0 (stored)
    view.setUint16(cursor + 12, dosTime, true);
    view.setUint16(cursor + 14, dosDate, true);
    view.setUint32(cursor + 16, entry.crc, true);
    view.setUint32(cursor + 20, entry.dataBytes.length, true);
    view.setUint32(cursor + 24, entry.dataBytes.length, true);
    view.setUint16(cursor + 28, entry.nameBytes.length, true);
    view.setUint16(cursor + 30, 0, true); // Extra field length
    view.setUint16(cursor + 32, 0, true); // Comment length
    view.setUint16(cursor + 34, 0, true); // Disk number start
    view.setUint16(cursor + 36, 0, true); // Internal file attributes
    view.setUint32(cursor + 38, 0, true); // External file attributes
    view.setUint32(cursor + 42, entry.offset, true); // Relative offset of local header
    cursor += 46;
    output.set(entry.nameBytes, cursor);
    cursor += entry.nameBytes.length;
  }

  view.setUint32(cursor, 0x06054b50, true); // End of central directory signature
  view.setUint16(cursor + 4, 0, true); // Disk number
  view.setUint16(cursor + 6, 0, true); // Disk with central directory
  view.setUint16(cursor + 8, encodedEntries.length, true);
  view.setUint16(cursor + 10, encodedEntries.length, true);
  view.setUint32(cursor + 12, centralSize, true);
  view.setUint32(cursor + 16, centralOffset, true);
  view.setUint16(cursor + 20, 0, true); // ZIP comment length

  return output;
}

function buildStylesXml() {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<numFmts count="2">',
    '<numFmt numFmtId="164" formatCode="#,##0.###"/>',
    '<numFmt numFmtId="165" formatCode="#,##0.00"/>',
    '</numFmts>',
    '<fonts count="4">',
    '<font><sz val="11"/><color rgb="FF16222E"/><name val="Calibri"/></font>',
    '<font><b/><sz val="11"/><color rgb="FF16222E"/><name val="Calibri"/></font>',
    '<font><b/><sz val="13"/><color rgb="FF16222E"/><name val="Calibri"/></font>',
    '<font><sz val="10"/><color rgb="FF5A6A7A"/><name val="Calibri"/></font>',
    '</fonts>',
    '<fills count="4">',
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F6"/><bgColor indexed="64"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFF6F8FA"/><bgColor indexed="64"/></patternFill></fill>',
    '</fills>',
    '<borders count="4">',
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
    '<border><left style="thin"><color rgb="FFD5DDE5"/></left><right style="thin"><color rgb="FFD5DDE5"/></right><top style="thin"><color rgb="FFD5DDE5"/></top><bottom style="thin"><color rgb="FFD5DDE5"/></bottom><diagonal/></border>',
    '<border><left style="thin"><color rgb="FFB8C4D0"/></left><right style="thin"><color rgb="FFB8C4D0"/></right><top style="thin"><color rgb="FFB8C4D0"/></top><bottom style="medium"><color rgb="FF8A99A8"/></bottom><diagonal/></border>',
    '<border><left style="thin"><color rgb="FFB8C4D0"/></left><right style="thin"><color rgb="FFB8C4D0"/></right><top style="medium"><color rgb="FF8A99A8"/></top><bottom style="thin"><color rgb="FFB8C4D0"/></bottom><diagonal/></border>',
    '</borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="18">',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>',
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>',
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>',
    '<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="165" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="1" fillId="3" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="3" fontId="1" fillId="3" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="1" fillId="3" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="165" fontId="1" fillId="3" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '<xf numFmtId="164" fontId="1" fillId="3" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>',
    '</cellXfs>',
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
    '</styleSheet>',
  ].join("");
}

function buildWorksheetXml(data) {
  const { includePrices, rows, number, dateText, supplier, currency, totalQuantity, totalAmount } = data;
  const colCount = includePrices ? 6 : 4;
  const lastCol = columnLetter(colCount);
  const symbol = currencySymbol(currency);
  const priceLabel = symbol ? `Цена, ${symbol}` : "Цена";
  const amountLabel = symbol ? `Сумма, ${symbol}` : "Сумма";

  const maxNameLen = Math.min(62, Math.max(24, ...rows.map((r) => Math.min(62, r.name.length + 2))));
  const maxArticleLen = Math.min(30, Math.max(13, ...rows.map((r) => r.article.length + 3)));

  const colWidths = includePrices
    ? [6, maxNameLen, maxArticleLen, 11, 14, 16]
    : [6, maxNameLen, maxArticleLen, 12];

  const colsXml = colWidths
    .map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
    .join("");

  const sheetRows = [];
  const merges = [];
  let rowIndex = 1;

  const titleText = dateText
    ? `Заказ поставщику № ${number} от ${dateText}`
    : `Заказ поставщику № ${number}`;
  sheetRows.push(`<row r="${rowIndex}" ht="24" customHeight="1">${inlineStrCell(`A${rowIndex}`, titleText, 1)}</row>`);
  merges.push(`<mergeCell ref="A${rowIndex}:${lastCol}${rowIndex}"/>`);
  rowIndex++;

  if (supplier) {
    sheetRows.push(`<row r="${rowIndex}" ht="18" customHeight="1">${inlineStrCell(`A${rowIndex}`, `Поставщик: ${supplier}`, 2)}</row>`);
    merges.push(`<mergeCell ref="A${rowIndex}:${lastCol}${rowIndex}"/>`);
    rowIndex++;
  }

  // Blank visual separator row before table header
  rowIndex++;

  const headerCells = [
    inlineStrCell(`A${rowIndex}`, "№", 5),
    inlineStrCell(`B${rowIndex}`, "Наименование", 3),
    inlineStrCell(`C${rowIndex}`, "Артикул", 3),
    inlineStrCell(`D${rowIndex}`, "Кол-во", 4),
  ];
  if (includePrices) {
    headerCells.push(
      inlineStrCell(`E${rowIndex}`, priceLabel, 4),
      inlineStrCell(`F${rowIndex}`, amountLabel, 4),
    );
  }
  sheetRows.push(`<row r="${rowIndex}" ht="24" customHeight="1">${headerCells.join("")}</row>`);
  rowIndex++;

  const firstDataRow = rowIndex;
  for (const item of rows) {
    const qtyStyle = Number.isInteger(item.quantity) ? 9 : 16;
    const cells = [
      numberCell(`A${rowIndex}`, item.index, 6),
      inlineStrCell(`B${rowIndex}`, item.name, 7),
      inlineStrCell(`C${rowIndex}`, item.article, 8),
      numberCell(`D${rowIndex}`, item.quantity, qtyStyle),
    ];
    if (includePrices) {
      cells.push(
        numberCell(`E${rowIndex}`, item.price, 10),
        numberCell(`F${rowIndex}`, item.amount, 11),
      );
    }
    const estimatedLines = Math.max(1, Math.ceil(item.name.length / Math.max(24, maxNameLen - 4)));
    const rowHeight = estimatedLines > 1 ? Math.min(72, estimatedLines * 16 + 6) : 21;
    sheetRows.push(`<row r="${rowIndex}" ht="${rowHeight}" customHeight="1">${cells.join("")}</row>`);
    rowIndex++;
  }
  const lastDataRow = rowIndex - 1;

  if (rows.length > 0) {
    const totalQtyStyle = Number.isInteger(totalQuantity) ? 13 : 17;
    const totalCells = [
      inlineStrCell(`A${rowIndex}`, "Итого", 12),
      emptyCell(`B${rowIndex}`, 12),
      emptyCell(`C${rowIndex}`, 12),
      formulaCell(`D${rowIndex}`, `SUM(D${firstDataRow}:D${lastDataRow})`, totalQuantity, totalQtyStyle),
    ];
    if (includePrices) {
      totalCells.push(
        emptyCell(`E${rowIndex}`, 14),
        totalAmount !== null
          ? formulaCell(`F${rowIndex}`, `SUM(F${firstDataRow}:F${lastDataRow})`, totalAmount, 15)
          : emptyCell(`F${rowIndex}`, 15),
      );
    }
    sheetRows.push(`<row r="${rowIndex}" ht="24" customHeight="1">${totalCells.join("")}</row>`);
    merges.push(`<mergeCell ref="A${rowIndex}:C${rowIndex}"/>`);
  }

  const mergeXml = merges.length ? `<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>` : "";

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>',
    '<sheetViews><sheetView workbookViewId="0"/></sheetViews>',
    '<sheetFormatPr defaultRowHeight="20"/>',
    `<cols>${colsXml}</cols>`,
    `<sheetData>${sheetRows.join("")}</sheetData>`,
    mergeXml,
    '<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>',
    '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>',
    '</worksheet>',
  ].join("");
}

export function buildSupplierOrderXlsx(order, options = {}) {
  const data = options && Array.isArray(options.rows) ? options : prepareSupplierExportData(order, options);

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
    '<sheets><sheet name="Заказ поставщику" sheetId="1" r:id="rId1"/></sheets>',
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
    { name: "xl/worksheets/sheet1.xml", data: buildWorksheetXml(data) },
  ]);
}

export function supplierOrderExportFilename(order) {
  const rawNumber = String(order?.number ?? "заказ").trim().replace(/[<>:"/\\|?*\s]+/g, "_");
  const datePart = formatExportDate(order?.date);
  return datePart ? `Заказ_поставщику_${rawNumber}_${datePart}.xlsx` : `Заказ_поставщику_${rawNumber}.xlsx`;
}

function sanitizeTsvCell(value) {
  return String(value ?? "").replace(/[\t\r\n]+/g, " ").trim();
}

export function buildSupplierOrderClipboard(order, options = {}) {
  const data = options && Array.isArray(options.rows) ? options : prepareSupplierExportData(order, options);
  const { includePrices, rows, currency, totalQuantity, totalAmount } = data;

  const headers = includePrices
    ? ["№", "Наименование", "Артикул", "Кол-во", "Цена", "Сумма"]
    : ["№", "Наименование", "Артикул", "Кол-во"];

  const tsvLines = [headers.join("\t")];
  for (const row of rows) {
    const cols = [
      String(row.index),
      sanitizeTsvCell(row.name),
      sanitizeTsvCell(row.article),
      formatExportQuantity(row.quantity),
    ];
    if (includePrices) {
      cols.push(
        row.price !== null ? decimalFormatter.format(row.price) : "",
        row.amount !== null ? decimalFormatter.format(row.amount) : "",
      );
    }
    tsvLines.push(cols.join("\t"));
  }
  if (rows.length) {
    const totalCols = ["", "Итого", "", formatExportQuantity(totalQuantity)];
    if (includePrices) {
      totalCols.push("", totalAmount !== null ? decimalFormatter.format(totalAmount) : "");
    }
    tsvLines.push(totalCols.join("\t"));
  }

  const thStyle = "border:1px solid #cbd5e1;background:#eef2f6;padding:6px 10px;font-weight:700;text-align:left;";
  const thRightStyle = "border:1px solid #cbd5e1;background:#eef2f6;padding:6px 10px;font-weight:700;text-align:right;";
  const tdStyle = "border:1px solid #d5dde5;padding:6px 10px;";
  const tdRightStyle = "border:1px solid #d5dde5;padding:6px 10px;text-align:right;white-space:nowrap;";
  const tfootStyle = "border:1px solid #cbd5e1;background:#f6f8fa;padding:7px 10px;font-weight:700;text-align:right;white-space:nowrap;";

  const htmlHead = `<tr><th style="${thRightStyle}">№</th><th style="${thStyle}">Наименование</th><th style="${thStyle}">Артикул</th><th style="${thRightStyle}">Кол-во</th>${includePrices ? `<th style="${thRightStyle}">Цена</th><th style="${thRightStyle}">Сумма</th>` : ""}</tr>`;
  const htmlBody = rows.map((row) => {
    const priceCells = includePrices
      ? `<td style="${tdRightStyle}">${escapeHtml(formatExportMoney(row.price, currency))}</td><td style="${tdRightStyle}font-weight:700;">${escapeHtml(formatExportMoney(row.amount, currency))}</td>`
      : "";
    return `<tr><td style="${tdRightStyle}">${row.index}</td><td style="${tdStyle}">${escapeHtml(row.name)}</td><td style="${tdStyle}white-space:nowrap;">${escapeHtml(row.article || "—")}</td><td style="${tdRightStyle}">${escapeHtml(formatExportQuantity(row.quantity))}</td>${priceCells}</tr>`;
  }).join("");
  const htmlFoot = rows.length
    ? `<tfoot><tr><td colspan="3" style="${tfootStyle}">Итого</td><td style="${tfootStyle}">${escapeHtml(formatExportQuantity(totalQuantity))}</td>${includePrices ? `<td style="${tfootStyle}"></td><td style="${tfootStyle}">${escapeHtml(formatExportMoney(totalAmount, currency))}</td>` : ""}</tr></tfoot>`
    : "";

  const html = `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:13px;color:#16222e;"><thead>${htmlHead}</thead><tbody>${htmlBody}</tbody>${htmlFoot}</table>`;

  return {
    tsv: tsvLines.join("\n"),
    html,
  };
}

export function triggerXlsxDownload(order, options = {}) {
  const bytes = buildSupplierOrderXlsx(order, options);
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = supplierOrderExportFilename(order);
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
