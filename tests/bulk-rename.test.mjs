import assert from "node:assert/strict";
import test from "node:test";
import {
  parseBulkRenameProductsInput,
  parseProductEditResult,
} from "../src/backend/nomenclature/product-edit-contract.ts";
import {
  BULK_RENAME_AI_PROMPT,
  buildBulkRenameSubmitItems,
  formatNameWithBrand,
  inferBrandFromProduct,
  matchBulkRenameItems,
  parseRenamePayload,
  stripBrandSuffix,
} from "../src/frontend/nomenclature-bulk-rename-dialog.js";
import {
  buildNomenclatureClipboard,
  buildNomenclatureXlsx,
  summarizeSelectionStock,
} from "../src/frontend/nomenclature-export-dialog.js";
import { parseStockResult } from "../src/backend/nomenclature/stock-contract.ts";

test("parseBulkRenameProductsInput validates, deduplicates, supports explicit categoryId and defaults autoCategory", () => {
  const id1 = "11111111-1111-4111-8111-111111111111";
  const id2 = "22222222-2222-4222-8222-222222222222";
  const id3 = "33333333-3333-4333-8333-333333333333";
  const catId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const parsed = parseBulkRenameProductsInput({
    items: [
      { productId: id1, baseName: "  Ролик натяжной ГРМ ВАЗ 2190 8 кл.  " },
      { productId: id1, baseName: "Дубль" },
      { productId: id2, baseName: "Ролик опорный ГРМ ВАЗ 2170 16 кл.", categoryId: catId },
      { productId: id3, baseName: "Ступица задняя Hyundai Solaris", categoryId: "" },
    ],
  });
  assert.equal(parsed.autoCategory, true);
  assert.deepEqual(parsed.items, [
    { productId: id1, baseName: "Ролик натяжной ГРМ ВАЗ 2190 8 кл." },
    { productId: id2, baseName: "Ролик опорный ГРМ ВАЗ 2170 16 кл.", categoryId: catId },
    { productId: id3, baseName: "Ступица задняя Hyundai Solaris", categoryId: "" },
  ]);

  assert.throws(() => parseBulkRenameProductsInput({ items: [] }));
  assert.throws(() => parseBulkRenameProductsInput({ items: [{ productId: id1, baseName: "   " }] }));
  assert.throws(() => parseBulkRenameProductsInput({ items: [{ productId: id1, baseName: "Тест", categoryId: "not-a-uuid" }] }));
  assert.throws(() => parseBulkRenameProductsInput({ items: [{ productId: id1, baseName: "Тест", categoryId: 123 }] }));

  const built = buildBulkRenameSubmitItems([
    { product: { id: id1, brand: "Trialli" }, checked: true, newBaseName: "Подшипник ступицы | Trialli" },
    { product: { id: id2, brand: "LYNXauto" }, checked: true, newBaseName: "Ступица задняя", manualCategoryId: catId },
    { product: { id: id3, brand: "" }, checked: true, newBaseName: "К-т подшипника", manualCategoryId: "" },
    { product: { id: "44444444-4444-4444-8444-444444444444", brand: "" }, checked: false, newBaseName: "Пропустить", manualCategoryId: catId },
  ]);
  assert.deepEqual(built, [
    { productId: id1, baseName: "Подшипник ступицы" },
    { productId: id2, baseName: "Ступица задняя", categoryId: catId },
    { productId: id3, baseName: "К-т подшипника", categoryId: "" },
  ]);
});

test("parseProductEditResult parses bulkRename success and error payloads", () => {
  const id1 = "11111111-1111-4111-8111-111111111111";
  const okRes = parseProductEditResult({
    action: "bulkRename",
    ok: true,
    updatedCount: 2,
    categoryUpdatedCount: 1,
    unchangedCount: 0,
    failedCount: 1,
    errors: [{ productId: id1, name: "Товар 1", error: "Заблокирован" }],
  });
  assert.equal(okRes.action, "bulkRename");
  assert.equal(okRes.ok, true);
  assert.equal(okRes.updatedCount, 2);
  assert.equal(okRes.categoryUpdatedCount, 1);
  assert.equal(okRes.errors?.length, 1);

  const errRes = parseProductEditResult({
    action: "bulkRename",
    ok: false,
    error: "Нет доступа",
  });
  assert.deepEqual(errRes, { action: "bulkRename", ok: false, error: "Нет доступа" });
});

test("formatNameWithBrand preserves brand suffix and 100-char limit", () => {
  assert.equal(stripBrandSuffix("Ролик натяжной | Trialli", "Trialli"), "Ролик натяжной");
  assert.equal(formatNameWithBrand("Ролик натяжной", "Trialli"), "Ролик натяжной | Trialli");
  assert.equal(formatNameWithBrand("Ролик натяжной | Trialli", "Trialli"), "Ролик натяжной | Trialli");
  const longBase = "А".repeat(120);
  const formatted = formatNameWithBrand(longBase, "LYNXauto");
  assert.equal(formatted.length, 100);
  assert.ok(formatted.endsWith(" | LYNXauto"));
});

test("matchBulkRenameItems matches by id, normalized VAZ article, duplicate article+oldName, and empty article", () => {
  const selected = [
    { id: "aaa", article: "40911308080", brand: "RUSSIA", name: "Ролик натяжной дв.409 (ручейковый) | RUSSIA" },
    { id: "bbb", article: "40911308080", brand: "УАЗ", name: "Ролик натяжителя ремня ЗМЗ 409 | УАЗ" },
    { id: "ccc", article: "21080-1006130-10", brand: "ВАЗ", name: "Шайба ролика натяжителя н/о 2108 | ВАЗ" },
    { id: "ddd", article: "", brand: "", name: "Ролик ГРМ 2108" },
    { id: "eee", article: "HF103104", brand: "Hofer", name: "Ролик ГРМ ВАЗ 2190 Хофер | Hofer" },
  ];

  const payload = parseRenamePayload(JSON.stringify({
    version: 1,
    items: [
      { id: "", article: "4091-1308080", oldName: "Ролик натяжителя ремня ЗМЗ 409 | УАЗ", newBaseName: "Ролик ремня руч. ГАЗ, УАЗ ЗМЗ-405, 409", confidence: "high", warning: "" },
      { id: "", article: "40911308080", oldName: "Ролик натяжной дв.409 (ручейковый) | RUSSIA", newBaseName: "Ролик ремня руч. ГАЗ, УАЗ ЗМЗ-405, 409", confidence: "high", warning: "" },
      { id: "", article: "2108-100613010", oldName: "Шайба ролика", newBaseName: "Шайба ролика натяжителя ГРМ н/о ВАЗ 2108-2115 8 кл.", confidence: "high", warning: "" },
      { id: "", article: "", oldName: "Ролик ГРМ 2108", newBaseName: "Ролик натяжной ГРМ ВАЗ 2108-2115 8 кл.", confidence: "low", warning: "Нет артикула" },
      { id: "EEE", article: "HF103104", oldName: "Ролик ГРМ ВАЗ 2190 Хофер", newBaseName: "Ремень ГРМ ВАЗ 2190, 1118, 2170 8 кл. (113 зуб.)", confidence: "check", warning: "Это ремень" },
    ],
  }));

  const { rows, unmatchedIncomingCount } = matchBulkRenameItems(selected, payload);
  assert.equal(unmatchedIncomingCount, 0);
  assert.equal(rows[0].matched, true);
  assert.equal(rows[0].checked, true);
  assert.equal(rows[1].matched, true);
  assert.equal(rows[1].checked, true);
  assert.equal(rows[2].matched, true);
  assert.equal(rows[2].matchMethod, "article");
  assert.equal(rows[2].checked, true);
  assert.equal(rows[3].matched, true);
  assert.equal(rows[3].matchMethod, "name");
  assert.equal(rows[3].checked, false);
  assert.equal(rows[4].matched, true);
  assert.equal(rows[4].matchMethod, "id");
  assert.equal(rows[4].checked, false);
});

test("BULK_RENAME_AI_PROMPT includes verification rules and parseRenamePayload unwraps markdown code fences", () => {
  assert.match(BULK_RENAME_AI_PROMPT, /минимум у 3/i);
  assert.match(BULK_RENAME_AI_PROMPT, /ответственность/i);
  assert.match(BULK_RENAME_AI_PROMPT, /Бренд.*НЕ указывать/i);

  const items = parseRenamePayload("Вот результат:\n```json\n{\"version\":1,\"items\":[{\"id\":\"x\",\"article\":\"64193\",\"oldName\":\"H4\",\"newBaseName\":\"Лампа галогеновая H4 12V 60/55W P43t\",\"confidence\":\"high\",\"warning\":\"\"}]}\n```\nПроверил.");
  assert.equal(items.length, 1);
  assert.equal(items[0].article, "64193");
  assert.equal(items[0].newBaseName, "Лампа галогеновая H4 12V 60/55W P43t");
  assert.equal(inferBrandFromProduct({ name: "Комплект 2110 | LADA", brand: "" }), "LADA");
});

test("summarizeSelectionStock deduplicates replacements and Excel export produces valid zip + totals", () => {
  const products = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Наконечник рулевой | LADA",
      article: "2110-3414100",
      barcodes: ["4607123456789"],
      quantity: 5,
      stockDetails: {
        original: 2,
        replacements: [
          { id: "22222222-2222-4222-8222-222222222222", name: "Аналог A", article: "A1", quantity: 1 },
          { id: "33333333-3333-4333-8333-333333333333", name: "Аналог B", article: "B1", quantity: 2 },
        ],
      },
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Аналог A",
      article: "A1",
      barcodes: ["4607000000001"],
      quantity: 5,
      stockDetails: {
        original: 1,
        replacements: [
          { id: "11111111-1111-4111-8111-111111111111", name: "Наконечник рулевой | LADA", article: "2110-3414100", quantity: 2 },
          { id: "33333333-3333-4333-8333-333333333333", name: "Аналог B", article: "B1", quantity: 2 },
        ],
      },
    },
  ];

  const summary = summarizeSelectionStock(products);
  assert.deepEqual(summary, {
    count: 2,
    ownStock: 3,
    replacementStock: 2,
    totalWithReplacements: 5,
  });

  const xlsxBytes = buildNomenclatureXlsx(products, ["name", "article", "barcode", "quantity", "replacementQty", "totalQty"]);
  assert.ok(xlsxBytes instanceof Uint8Array);
  assert.equal(xlsxBytes[0], 0x50); // 'P'
  assert.equal(xlsxBytes[1], 0x4b); // 'K'

  const clip = buildNomenclatureClipboard(products, ["name", "barcode", "quantity", "replacementQty", "totalQty"]);
  assert.match(clip.tsv, /4607123456789/);
  assert.match(clip.tsv, /Итого \(2\)\t\t3\t2\t5/);
  assert.match(clip.html, /<tfoot>/);

  const parsedStock = parseStockResult({
    requestId: "11111111-1111-4111-8111-111111111111",
    leaseId: "22222222-2222-4222-8222-222222222222",
    status: "completed",
    hasMore: false,
    products: [{
      id: "33333333-3333-4333-8333-333333333333",
      name: "Товар со штрихкодом",
      article: "ART-1",
      barcodes: ["4607123456789", "4607123456789", "4607999999999"],
      quantity: 3,
    }],
  }, true);
  assert.deepEqual(parsedStock.products[0].barcodes, ["4607123456789", "4607999999999"]);
});
