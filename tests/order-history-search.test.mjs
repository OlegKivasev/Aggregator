import assert from "node:assert/strict";
import test from "node:test";
import {
  compareHistoryEntries,
  compileHistorySearchQuery,
  entryMatchesHistoryFilters,
  matchesHistorySearchQuery,
  prepareHistoryOrderEntry,
} from "../src/frontend/order-history-search.js";

const makeOrder = ({
  number = "96159213",
  documentNumber,
  date = "2026-12-08 08:40",
  cancellationDetectedAt,
  items = [{
    article: "316300376962010",
    brand: "Уаз",
    title: "Блок управления уаз 3163 патриот светотехникой (б)",
    fulfillment: "processing",
    quantity: 1,
    price: 2406,
    status: "Обработка заказа",
    expectedDate: "2026-12-14 00:00",
    guaranteedDate: null,
    warehouse: "Нижний Новгород",
  }],
} = {}) => ({ number, ...(documentNumber ? { documentNumber } : {}), date, ...(cancellationDetectedAt ? { cancellationDetectedAt } : {}), items });

test("history search matches articles with symbols against compact articles and vice versa", () => {
  const plainArticle = prepareHistoryOrderEntry(makeOrder(), "autopiter", "Автопитер", false);
  for (const query of [
    "3163003769620-10",
    "3163-00-3769620-10",
    "316300.3769620/10",
    "316300 3769620 10",
    "3163003769620 - 10",
    "3163003769620-",
    "УАЗ 3163003769620-10",
    "3163003769620-10 уаз",
    "блок 3163003769620-10",
    "№ 96159213",
    "9615-9213",
  ]) {
    assert.equal(matchesHistorySearchQuery(plainArticle, compileHistorySearchQuery(query)), true, `expected "${query}" to match`);
  }

  for (const query of ["3163003769620-99", ".*", "---", "уаз .*", "999999"]) {
    assert.equal(matchesHistorySearchQuery(plainArticle, compileHistorySearchQuery(query)), false, `expected "${query}" not to match`);
  }

  const dashedArticle = prepareHistoryOrderEntry(makeOrder({
    number: "ORD-77",
    documentNumber: "DOC-2/2026",
    items: [{
      article: "W 712/95-00",
      brand: "MANN-FILTER",
      title: "Фильтр масляный щётка 6PK-1880",
      fulfillment: "in_transit",
      quantity: 1,
      price: 500,
      status: null,
      expectedDate: "2026-12-10",
      guaranteedDate: null,
      warehouse: null,
    }],
  }), "part-kom", "PartKOM", false);

  for (const query of [
    "W7129500",
    "w712-95",
    "w 712 / 95",
    "mannfilter",
    "MANN FILTER W71295",
    "щетка",
    "щётка",
    "6pk1880",
    "doc22026",
    "ord77",
  ]) {
    assert.equal(matchesHistorySearchQuery(dashedArticle, compileHistorySearchQuery(query)), true, `expected "${query}" to match dashed article`);
  }
});

test("history entry filters handle status, today, date range and sorting without recomputing", () => {
  const active = prepareHistoryOrderEntry(makeOrder({ number: "A", date: "2026-12-08", items: [{
    article: "A-1", brand: "TEST", title: "Деталь", fulfillment: "in_transit",
    quantity: 1, price: 100, status: null, expectedDate: "2026-12-08 14:00", guaranteedDate: null, warehouse: null,
  }] }), "part-kom", "PartKOM", false);
  const delivered = prepareHistoryOrderEntry(makeOrder({ number: "B", date: "2026-12-07", items: [{
    article: "B-1", brand: "TEST", title: "Деталь", fulfillment: "delivered",
    quantity: 1, price: 100, status: null, expectedDate: "2026-12-08", guaranteedDate: null, warehouse: null,
  }] }), "part-kom", "PartKOM", false);
  const cancelledOld = prepareHistoryOrderEntry(makeOrder({
    number: "C", date: "2026-12-01", cancellationDetectedAt: "2026-12-08T10:00:00Z",
    items: [{ article: "C-1", brand: "TEST", title: "Деталь", fulfillment: "cancelled", quantity: 1, price: 100, status: null, expectedDate: null, guaranteedDate: null, warehouse: null }],
  }), "part-kom", "PartKOM", false);
  const cancelledNew = prepareHistoryOrderEntry(makeOrder({
    number: "D", date: "2026-12-05", cancellationDetectedAt: "2026-12-07T10:00:00Z",
    items: [{ article: "D-1", brand: "TEST", title: "Деталь", fulfillment: "cancelled", quantity: 1, price: 100, status: null, expectedDate: null, guaranteedDate: null, warehouse: null }],
  }), "part-kom", "PartKOM", false);

  assert.equal(entryMatchesHistoryFilters(active, { status: "today", from: "", to: "", query: "" }, null, [], "2026-12-08"), true);
  assert.equal(entryMatchesHistoryFilters(delivered, { status: "today", from: "", to: "", query: "" }, null, [], "2026-12-08"), false);
  assert.equal(entryMatchesHistoryFilters(active, { status: "", from: "2026-12-08", to: "2026-12-08", query: "" }, null, [], "2026-12-08"), true);
  assert.equal(entryMatchesHistoryFilters(delivered, { status: "", from: "2026-12-08", to: "2026-12-08", query: "" }, null, [], "2026-12-08"), false);

  const byDate = [delivered, active].sort((a, b) => compareHistoryEntries(a, b, ""));
  assert.deepEqual(byDate.map((entry) => entry.order.number), ["A", "B"]);

  const byCancellation = [cancelledNew, cancelledOld].sort((a, b) => compareHistoryEntries(a, b, "cancelled"));
  assert.deepEqual(byCancellation.map((entry) => entry.order.number), ["C", "D"]);
});
