import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSupplierOrderClipboard,
  buildSupplierOrderXlsx,
  prepareSupplierExportData,
  supplierOrderExportFilename,
} from "../src/frontend/supplier-order-export.js";

function parseStoredZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8");
  const files = new Map();
  let offset = 0;

  while (offset + 4 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    assert.equal(method, 0, "Expected stored ZIP entry");
    const crc = view.getUint32(offset + 14, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const uncompressedSize = view.getUint32(offset + 22, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    assert.equal(compressedSize, uncompressedSize);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
    const data = bytes.subarray(dataStart, dataStart + compressedSize);
    files.set(name, { text: decoder.decode(data), crc, size: compressedSize });
    offset = dataStart + compressedSize;
  }

  // Verify central directory + EOCD signatures
  let centralCount = 0;
  while (offset + 4 <= bytes.length && view.getUint32(offset, true) === 0x02014b50) {
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    offset += 46 + nameLen + extraLen + commentLen;
    centralCount++;
  }
  assert.equal(centralCount, files.size, "Central directory entry count matches local files");
  assert.equal(view.getUint32(offset, true), 0x06054b50, "Valid EOCD signature");
  assert.equal(view.getUint16(offset + 10, true), files.size, "EOCD entry count matches");
  return files;
}

const sampleOrder = {
  number: "НФНФ-000747",
  date: "2026-12-09T10:15:00",
  supplier: "«Лукойл-Партнёр» ООО",
  currency: "643",
  market: false,
  amount: 6454.58,
  products: [
    {
      name: "Масло моторное GENESIS ARMORTECH DX1 5W-30 (1л) | LUKOIL",
      article: "003173878",
      quantity: 2,
      price: 763.29,
      amount: 1526.58,
      receipt: "Не пришёл",
    },
    {
      name: "Масло <5W-40> & фильтр \"Pro\" | LUKOIL",
      article: "2405226",
      quantity: 2,
      price: 2464,
      amount: 4928,
      receipt: "Пришёл",
    },
  ],
};

test("prepareSupplierExportData computes exact totals, filters unreceived, and handles exclusions", () => {
  const full = prepareSupplierExportData(sampleOrder);
  assert.equal(full.hasPrices, true);
  assert.equal(full.includePrices, true);
  assert.equal(full.hasMixedReceipt, true);
  assert.equal(full.rows.length, 2);
  assert.equal(full.totalQuantity, 4);
  assert.equal(full.totalAmount, 6454.58);
  assert.equal(full.rows[0].article, "003173878");

  const unreceived = prepareSupplierExportData(sampleOrder, { onlyUnreceived: true });
  assert.equal(unreceived.rows.length, 1);
  assert.equal(unreceived.rows[0].index, 1);
  assert.equal(unreceived.totalQuantity, 2);
  assert.equal(unreceived.totalAmount, 1526.58);

  const withoutSecond = prepareSupplierExportData(sampleOrder, { excludedIndices: new Set([1]) });
  assert.equal(withoutSecond.rows.length, 1);
  assert.equal(withoutSecond.totalAmount, 1526.58);

  const noPrices = prepareSupplierExportData(sampleOrder, { includePrices: false });
  assert.equal(noPrices.includePrices, false);
  assert.equal(noPrices.totalAmount, null);
});

test("buildSupplierOrderXlsx produces a valid OOXML workbook preserving leading zeros, XML escaping, and SUM formulas", () => {
  const bytes = buildSupplierOrderXlsx(sampleOrder);
  const files = parseStoredZip(bytes);

  assert.deepEqual([...files.keys()].sort(), [
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/_rels/workbook.xml.rels",
    "xl/styles.xml",
    "xl/workbook.xml",
    "xl/worksheets/sheet1.xml",
  ]);

  const sheet = files.get("xl/worksheets/sheet1.xml").text;
  assert.match(sheet, /Заказ поставщику № НФНФ-000747 от 09\.12\.2026/);
  assert.match(sheet, /Поставщик: «Лукойл-Партнёр» ООО/);
  assert.match(sheet, /<t>Наименование<\/t>/);
  assert.match(sheet, /<t>Артикул<\/t>/);
  assert.match(sheet, /<t>Кол-во<\/t>/);
  assert.match(sheet, /<t>Цена, ₽<\/t>/);
  assert.match(sheet, /<t>Сумма, ₽<\/t>/);
  // Leading-zero article preserved as inlineStr
  assert.match(sheet, /t="inlineStr"><is><t>003173878<\/t><\/is>/);
  // XML special chars properly escaped
  assert.match(sheet, /Масло &lt;5W-40&gt; &amp; фильтр &quot;Pro&quot; \| LUKOIL/);
  // Integer quantities use integer format (s="9", numFmtId="3" -> no trailing comma in Excel)
  assert.match(sheet, /<c r="D5" s="9"><v>2<\/v><\/c>/);
  assert.match(sheet, /<c r="D7" s="13"><f>SUM\(D5:D6\)<\/f><v>4<\/v><\/c>/);
  assert.match(sheet, /<f>SUM\(F5:F6\)<\/f><v>6454\.58<\/v>/);

  // Fractional quantities use decimal format (s="16" / s="17") without breaking integers
  const fractional = buildSupplierOrderXlsx({
    ...sampleOrder,
    products: [{ ...sampleOrder.products[0], quantity: 1.5, amount: 1144.94 }],
  });
  const fractionalSheet = parseStoredZip(fractional).get("xl/worksheets/sheet1.xml").text;
  assert.match(fractionalSheet, /<c r="D5" s="16"><v>1\.5<\/v><\/c>/);
  assert.match(fractionalSheet, /<c r="D6" s="17"><f>SUM\(D5:D5\)<\/f><v>1\.5<\/v><\/c>/);

  // Market / no-prices export omits price/sum columns
  const unpriced = buildSupplierOrderXlsx({ ...sampleOrder, market: true, amount: null });
  const unpricedSheet = parseStoredZip(unpriced).get("xl/worksheets/sheet1.xml").text;
  assert.doesNotMatch(unpricedSheet, /Цена/);
  assert.doesNotMatch(unpricedSheet, /Сумма/);
  assert.match(unpricedSheet, /<f>SUM\(D5:D6\)<\/f><v>4<\/v>/);
});

test("buildSupplierOrderClipboard and supplierOrderExportFilename format cleanly and escape HTML", () => {
  const { tsv, html } = buildSupplierOrderClipboard(sampleOrder);
  const lines = tsv.split("\n");
  assert.equal(lines.length, 4);
  assert.equal(lines[0], "№\tНаименование\tАртикул\tКол-во\tЦена\tСумма");
  assert.match(lines[1], /^1\tМасло моторное.*\t003173878\t2\t763,29\t1\s526,58$/);
  assert.match(lines[3], /^\tИтого\t\t4\t\t6\s454,58$/);

  assert.match(html, /<table /);
  assert.match(html, /&lt;5W-40&gt; &amp; фильтр &quot;Pro&quot;/);
  assert.doesNotMatch(html, /<5W-40>/);

  assert.equal(
    supplierOrderExportFilename(sampleOrder),
    "Заказ_поставщику_НФНФ-000747_09.12.2026.xlsx",
  );
  assert.equal(
    supplierOrderExportFilename({ number: "A/B:C", date: "" }),
    "Заказ_поставщику_A_B_C.xlsx",
  );
});
