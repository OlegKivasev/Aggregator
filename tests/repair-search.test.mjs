import assert from "node:assert/strict";
import { test } from "node:test";
import { filterRepairCards, isLegalRepairCard, partitionRepairCards } from "../src/frontend/repair-search.js";

const cards = [
  { number: "НФНФ-004120", vehicleName: "Ford Focus | А 123 ВС 163", counterpartyName: "ООО Автопарк" },
  { number: "ЗН-2", vehicleName: "Toyota Camry | В456ЕН63" },
  { number: "ЗН-3", vehicleName: "Лада Гранта | Е789КМ163", counterpartyName: "ООО Ёлочка" },
];

test("repair search matches vehicle details, mixed alphabet registration and organization, ignoring order number", () => {
  for (const query of ["focus", "FORD 123", "а123вс163", "A123BC163", "а 123 вс 163", "автопарк"]) {
    assert.deepEqual(filterRepairCards(cards, query), [cards[0]], query);
  }
  assert.deepEqual(filterRepairCards(cards, "412"), [], "does not match digits from document number");
  assert.deepEqual(filterRepairCards(cards, "НФНФ-004120"), [], "does not match document number");
  assert.deepEqual(filterRepairCards(cards, "camry b456eh63"), [cards[1]]);
  assert.deepEqual(filterRepairCards(cards, "елочка гранта"), [cards[2]]);
});

test("repair search retains source data and excludes cards unless all query terms match", () => {
  assert.equal(filterRepairCards(cards, "  "), cards);
  assert.equal(filterRepairCards(cards, " | "), cards);
  assert.deepEqual(filterRepairCards(cards, "Ford 456"), []);
  assert.deepEqual(filterRepairCards(cards, "неизвестная машина"), []);
  assert.equal(cards[0].vehicleName, "Ford Focus | А 123 ВС 163");
});

test("repair partitioning puts legal entities first, keeps groups separate, and sorts each group by date (newest first by default)", () => {
  const mixed = [
    { documentId: "1", number: "ЗН-1", date: "2026-12-01T10:00:00", vehicleName: "Физ старый" },
    { documentId: "2", number: "ЗН-2", date: "2026-12-02T10:00:00", vehicleName: "Юр старый", counterpartyName: "ООО Первая" },
    { documentId: "3", number: "ЗН-3", date: "2026-12-09T15:00:00", vehicleName: "Физ свежий" },
    { documentId: "4", number: "ЗН-4", date: "2026-12-10T12:00:00", vehicleName: "Юр свежий", counterpartyName: "ООО Вторая" },
  ];
  assert.equal(isLegalRepairCard(mixed[0]), false);
  assert.equal(isLegalRepairCard(mixed[1]), true);

  // Default: newest first (desc) within Legal and Individual groups separately
  const desc = partitionRepairCards(mixed, "all");
  assert.deepEqual(desc.legal.map((c) => c.number), ["ЗН-4", "ЗН-2"]);
  assert.deepEqual(desc.individual.map((c) => c.number), ["ЗН-3", "ЗН-1"]);
  assert.deepEqual(desc.visible.map((c) => c.number), ["ЗН-4", "ЗН-2", "ЗН-3", "ЗН-1"]);

  // Ascending: oldest first within Legal and Individual groups separately
  const asc = partitionRepairCards(mixed, "all", "asc");
  assert.deepEqual(asc.legal.map((c) => c.number), ["ЗН-2", "ЗН-4"]);
  assert.deepEqual(asc.individual.map((c) => c.number), ["ЗН-1", "ЗН-3"]);
  assert.deepEqual(asc.visible.map((c) => c.number), ["ЗН-2", "ЗН-4", "ЗН-1", "ЗН-3"]);

  assert.deepEqual(partitionRepairCards(mixed, "legal").visible.map((c) => c.number), ["ЗН-4", "ЗН-2"]);
  assert.deepEqual(partitionRepairCards(mixed, "individual").visible.map((c) => c.number), ["ЗН-3", "ЗН-1"]);
});
