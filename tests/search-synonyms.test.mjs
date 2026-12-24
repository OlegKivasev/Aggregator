import assert from "node:assert/strict";
import test from "node:test";
import {
  parseDeleteSearchSynonymInput,
  parseProductEditResult,
  parseSaveSearchSynonymInput,
  validateProductEditResponse,
} from "../src/backend/nomenclature/product-edit-contract.ts";
import {
  filterSynonymGroups,
  mergeUniqueSynonyms,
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
