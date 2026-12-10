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

test("repair partitioning puts legal entities first and supports fast legal/individual filtering", () => {
  const mixed = [
    { number: "ЗН-1", vehicleName: "Физ 1" },
    { number: "ЗН-2", vehicleName: "Юр 1", counterpartyName: "ООО Первая" },
    { number: "ЗН-3", vehicleName: "Физ 2" },
    { number: "ЗН-4", vehicleName: "Юр 2", counterpartyName: "ООО Вторая" },
  ];
  assert.equal(isLegalRepairCard(mixed[0]), false);
  assert.equal(isLegalRepairCard(mixed[1]), true);
  const all = partitionRepairCards(mixed, "all");
  assert.deepEqual(all.legal.map((c) => c.number), ["ЗН-2", "ЗН-4"]);
  assert.deepEqual(all.individual.map((c) => c.number), ["ЗН-1", "ЗН-3"]);
  assert.deepEqual(all.visible.map((c) => c.number), ["ЗН-2", "ЗН-4", "ЗН-1", "ЗН-3"]);
  assert.deepEqual(partitionRepairCards(mixed, "legal").visible.map((c) => c.number), ["ЗН-2", "ЗН-4"]);
  assert.deepEqual(partitionRepairCards(mixed, "individual").visible.map((c) => c.number), ["ЗН-1", "ЗН-3"]);
});
