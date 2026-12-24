import assert from "node:assert/strict";
import test from "node:test";
import {
  parseDeleteSearchSynonymInput,
  parseProductEditResult,
  parseSaveSearchSynonymInput,
  parseSyncSearchSynonymsInput,
  validateProductEditResponse,
} from "../src/backend/nomenclature/product-edit-contract.ts";
import { stockRequiredVersion } from "../src/backend/nomenclature/stock-requests.ts";
import { defaultStockSort } from "../src/backend/nomenclature/stock-sort.ts";
import {
  diffSynonymGroups,
  filterSynonymGroups,
  formatSynonymsMarkdown,
  mergeUniqueSynonyms,
  parseSynonymsMarkdown,
  splitSynonymTokens,
} from "../src/frontend/search-synonyms-ui.js";

test("parseSaveSearchSynonymInput validates name, optional id, and deduplicates synonyms", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  assert.deepEqual(
    parseSaveSearchSynonymInput({
      name: "  niva  ",
      synonyms: [" нива ", "2120", "НИВА", "", "   "],
    }),
    { name: "niva", synonyms: ["нива", "2120"] },
  );

  assert.deepEqual(
    parseSaveSearchSynonymInput({
      id,
      name: "Ремкомплект",
      synonyms: ["РК", "рем.комплект"],
    }),
    { id, name: "Ремкомплект", synonyms: ["РК", "рем.комплект"] },
  );

  assert.throws(() => parseSaveSearchSynonymInput({ name: "   ", synonyms: [] }));
  assert.throws(() => parseSaveSearchSynonymInput({ id: "bad-id", name: "niva", synonyms: [] }));
  assert.throws(() => parseSaveSearchSynonymInput({ name: "niva", synonyms: [123] }));
  assert.deepEqual(parseDeleteSearchSynonymInput(id), { id });
  assert.throws(() => parseDeleteSearchSynonymInput("not-uuid"));
});

test("parseProductEditResult and validateProductEditResponse handle searchSynonyms CRUD", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const otherId = "22222222-2222-4222-8222-222222222222";

  const listRes = parseProductEditResult({
    action: "searchSynonyms",
    items: [
      { id, name: "niva", synonyms: ["нива", "2120"] },
      { id: otherId, name: "Суппорт", synonyms: [] },
    ],
  });
  assert.equal(listRes.action, "searchSynonyms");
  assert.equal(listRes.items.length, 2);

  const saveRes = parseProductEditResult({
    action: "saveSearchSynonym",
    ok: true,
    item: { id, name: "niva", synonyms: ["нива", "2120", "2121"] },
  });
  assert.equal(saveRes.action, "saveSearchSynonym");
  assert.equal(saveRes.ok, true);
  assert.deepEqual(saveRes.item?.synonyms, ["нива", "2120", "2121"]);

  const delRes = parseProductEditResult({
    action: "deleteSearchSynonym",
    ok: true,
    id,
  });
  assert.deepEqual(delRes, { action: "deleteSearchSynonym", ok: true, id });

  validateProductEditResponse({ action: "deleteSearchSynonym", id, actionId: "a1" }, delRes);
  assert.throws(() => validateProductEditResponse({ action: "deleteSearchSynonym", id: otherId, actionId: "a1" }, delRes));
});

test("frontend synonym helpers split tokens, deduplicate, and filter across names and synonyms", () => {
  assert.deepEqual(splitSynonymTokens("нива, 2120; 2121\n2131"), ["нива", "2120", "2121", "2131"]);
  assert.deepEqual(mergeUniqueSynonyms(["нива"], ["НИВА", "2120", "2120"]), ["нива", "2120"]);

  const groups = [
    { id: "1", name: "niva", synonyms: ["нива", "2120"] },
    { id: "2", name: "Ремкомплект", synonyms: ["РК", "рем.комплект"] },
    { id: "3", name: "Шарнир", synonyms: ["ШРУС", "граната"] },
  ];
  assert.deepEqual(filterSynonymGroups(groups, "2120").map((g) => g.id), ["1"]);
  assert.deepEqual(filterSynonymGroups(groups, "ГРАНАТА").map((g) => g.id), ["3"]);
  assert.deepEqual(filterSynonymGroups(groups, "ремкомпл").map((g) => g.id), ["2"]);
  assert.equal(filterSynonymGroups(groups, "").length, 3);
});

test("parseSyncSearchSynonymsInput, parseProductEditResult, and worker version 48", () => {
  const id1 = "11111111-1111-4111-8111-111111111111";
  const id2 = "22222222-2222-4222-8222-222222222222";

  const parsed = parseSyncSearchSynonymsInput({
    upsert: [
      { id: id1, name: "Опора шаровая", synonyms: ["опора шаровая", "шаровая опора", "шкворень", "ШКВОРЕНЬ"] },
      { name: "Помпа", synonyms: ["насос водяной", "водяной насос"] },
    ],
    deleteIds: [id2, id2],
  });
  assert.deepEqual(parsed, {
    upsert: [
      { id: id1, name: "Опора шаровая", synonyms: ["шаровая опора", "шкворень"] },
      { name: "Помпа", synonyms: ["насос водяной", "водяной насос"] },
    ],
    deleteIds: [id2],
  });

  // Reject group whose only synonym equals its name
  assert.throws(() => parseSyncSearchSynonymsInput({
    upsert: [{ name: "Помпа", synonyms: ["помпа"] }],
    deleteIds: [],
  }));
  // Reject duplicate id in upsert
  assert.throws(() => parseSyncSearchSynonymsInput({
    upsert: [
      { id: id1, name: "А", synonyms: ["Б"] },
      { id: id1, name: "В", synonyms: ["Г"] },
    ],
    deleteIds: [],
  }));
  // Reject same id in upsert and deleteIds
  assert.throws(() => parseSyncSearchSynonymsInput({
    upsert: [{ id: id1, name: "А", synonyms: ["Б"] }],
    deleteIds: [id1],
  }));

  const syncRes = parseProductEditResult({
    action: "syncSearchSynonyms",
    ok: true,
    created: 1,
    updated: 1,
    deleted: 1,
    items: [
      { id: id1, name: "Опора шаровая", synonyms: ["шаровая опора", "шкворень"] },
      { id: id2, name: "Помпа", synonyms: ["насос водяной"] },
    ],
  });
  assert.equal(syncRes.action, "syncSearchSynonyms");
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.created, 1);
  assert.equal(syncRes.updated, 1);
  assert.equal(syncRes.deleted, 1);
  assert.equal(syncRes.items?.length, 2);

  const errRes = parseProductEditResult({
    action: "syncSearchSynonyms",
    ok: false,
    error: "Нет прав",
  });
  assert.deepEqual(errRes, { action: "syncSearchSynonyms", ok: false, error: "Нет прав" });

  assert.equal(
    stockRequiredVersion("", defaultStockSort, {
      availability: "all",
      priceType: null,
      productEdit: { action: "syncSearchSynonyms", upsert: [], deleteIds: [], actionId: "a1" },
    }),
    48,
  );
});

test("Markdown export, parse, and diff support full editing, renaming by ID, and full sync deletion", () => {
  const id1 = "11111111-1111-4111-8111-111111111111";
  const id2 = "22222222-2222-4222-8222-222222222222";
  const id3 = "33333333-3333-4333-8333-333333333333";

  const existing = [
    { id: id1, name: "Опора шаровой", synonyms: ["Палец шаровой", "шкворень"] },
    { id: id2, name: "Пыльник", synonyms: ["Чехол"] },
    { id: id3, name: "Сальник", synonyms: ["Манжета"] },
  ];

  // Round-trip export -> parse -> zero diff
  const exported = formatSynonymsMarkdown(existing);
  const parsedExport = parseSynonymsMarkdown(exported);
  assert.deepEqual(parsedExport.errors, []);
  assert.equal(parsedExport.entries.length, 3);
  const zeroDiff = diffSynonymGroups(existing, parsedExport.entries, { deleteMissing: true });
  assert.equal(zeroDiff.create.length, 0);
  assert.equal(zeroDiff.update.length, 0);
  assert.equal(zeroDiff.remove.length, 0);
  assert.equal(zeroDiff.unchanged.length, 3);
  assert.deepEqual(zeroDiff.errors, []);

  // Edited MD: rename id1 via ID, update Пыльник by name (no ID), add new Амортизатор, omit Сальник
  const editedMd = [
    "# Синонимы",
    "## Ходовая",
    "| Группа | Синонимы | ID |",
    "| --- | --- | --- |",
    `| Опора шаровая | шаровая опора, палец шаровой, шкворень | \`${id1}\` |`,
    "| Пыльник | чехол, кожух | |",
    "",
    "## Новые",
    "| Группа | Синонимы |",
    "| --- | --- |",
    "| Амортизатор | стойка, аморт |",
    "- Помпа: насос водяной, водяной насос",
  ].join("\n");

  const parsedEdited = parseSynonymsMarkdown(editedMd);
  assert.deepEqual(parsedEdited.errors, []);
  assert.equal(parsedEdited.entries.length, 4);

  const mergeDiff = diffSynonymGroups(existing, parsedEdited.entries, { deleteMissing: false });
  assert.deepEqual(mergeDiff.errors, []);
  assert.equal(mergeDiff.update.length, 2);
  assert.equal(mergeDiff.update[0].id, id1);
  assert.equal(mergeDiff.update[0].renamed, true);
  assert.equal(mergeDiff.update[0].previousName, "Опора шаровой");
  assert.equal(mergeDiff.update[0].name, "Опора шаровая");
  assert.equal(mergeDiff.update[1].id, id2);
  assert.deepEqual(mergeDiff.update[1].synonyms, ["чехол", "кожух"]);
  assert.deepEqual(mergeDiff.create.map((c) => c.name), ["Амортизатор", "Помпа"]);
  assert.equal(mergeDiff.remove.length, 0);

  const fullSyncDiff = diffSynonymGroups(existing, parsedEdited.entries, { deleteMissing: true });
  assert.deepEqual(fullSyncDiff.remove.map((r) => r.id), [id3]);

  // Validation errors: bad UUID, duplicate name, no synonyms, unknown ID
  const badParsed = parseSynonymsMarkdown([
    "| Группа | Синонимы | ID |",
    "| --- | --- | --- |",
    "| Тест1 | син1 | not-a-uuid |",
    "| Тест2 | Тест2 | |",
    "| Дубль | син1 | |",
    "| дубль | син2 | |",
  ].join("\n"));
  assert.equal(badParsed.errors.length, 3);

  const unknownIdParsed = parseSynonymsMarkdown(`| Группа | Синонимы | ID |\n| --- | --- | --- |\n| Новая | син1 | 99999999-9999-4999-8999-999999999999 |`);
  const unknownDiff = diffSynonymGroups(existing, unknownIdParsed.entries, { deleteMissing: false });
  assert.equal(unknownDiff.errors.length, 1);
});
