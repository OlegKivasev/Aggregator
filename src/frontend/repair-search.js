const plateLetters = { а: "a", в: "b", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x" };

const normalize = (value) => value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/gu, "е")
  .replace(/[авекмнорстух]/gu, (letter) => plateLetters[letter]).replace(/[^\p{L}\p{N}]/gu, "");

export const repairClientFilters = ["all", "legal", "individual"];

export const isLegalRepairCard = (card) => Boolean(card?.counterpartyName);

export function sortRepairCardsByDate(cards, direction = "desc") {
  const factor = direction === "asc" ? 1 : -1;
  return [...cards].sort((a, b) => {
    const cmp = String(a?.date || "").localeCompare(String(b?.date || ""));
    if (cmp !== 0) return cmp * factor;
    return String(a?.documentId || "").localeCompare(String(b?.documentId || ""));
  });
}

export function partitionRepairCards(cards, clientFilter = "all", dateSort = "desc") {
  const legalRaw = [];
  const individualRaw = [];
  for (const card of cards) {
    if (isLegalRepairCard(card)) legalRaw.push(card);
    else individualRaw.push(card);
  }
  const legal = sortRepairCardsByDate(legalRaw, dateSort);
  const individual = sortRepairCardsByDate(individualRaw, dateSort);
  const visible = clientFilter === "legal" ? legal
    : clientFilter === "individual" ? individual
    : [...legal, ...individual];
  return { legal, individual, visible };
}

export function filterRepairCards(cards, query, { showStatus = false, showAssignee = false } = {}) {
  const terms = query.trim().split(/\s+/u).map(normalize).filter(Boolean);
  if (!terms.length) return cards;
  return cards.filter((card) => {
    const fields = [card.vehicleName, card.counterpartyName ?? ""];
    if (showStatus) fields.push(card.status);
    if (showAssignee) fields.push(card.responsibleFio ?? "");
    const searchFields = fields.map(normalize);
    return terms.every((term) => searchFields.some((field) => field.includes(term)));
  });
}
