import assert from "node:assert/strict";
import test from "node:test";
import {
  parseBulkRenameProductsInput,
  parseProductEditResult,
} from "../src/backend/nomenclature/product-edit-contract.ts";
import {
  BULK_RENAME_AI_PROMPT,
  formatNameWithBrand,
  matchBulkRenameItems,
  parseRenamePayload,
  stripBrandSuffix,
} from "../src/frontend/nomenclature-bulk-rename-dialog.js";

test("parseBulkRenameProductsInput validates, deduplicates and defaults autoCategory", () => {
  const id1 = "11111111-1111-4111-8111-111111111111";
  const id2 = "22222222-2222-4222-8222-222222222222";
  const parsed = parseBulkRenameProductsInput({
    items: [
      { productId: id1, baseName: "  Ролик натяжной ГРМ ВАЗ 2190 8 кл.  " },
      { productId: id1, baseName: "Дубль" },
      { productId: id2, baseName: "Ролик опорный ГРМ ВАЗ 2170 16 кл." },
    ],
  });
  assert.equal(parsed.autoCategory, true);
  assert.deepEqual(parsed.items, [
    { productId: id1, baseName: "Ролик натяжной ГРМ ВАЗ 2190 8 кл." },
    { productId: id2, baseName: "Ролик опорный ГРМ ВАЗ 2170 16 кл." },
  ]);

  assert.throws(() => parseBulkRenameProductsInput({ items: [] }));
  assert.throws(() => parseBulkRenameProductsInput({ items: [{ productId: id1, baseName: "   " }] }));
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
});
