const MAX_DOCKED_CARDS = 8;

const entries = new Map();

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderDock() {
  const host = document.getElementById("nomenclature-card-dock");
  if (!host) return;
  if (!entries.size) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  host.hidden = false;

  const header = el("div", undefined, "nomenclature-dock-head");
  const titleWrap = el("div", undefined, "nomenclature-dock-heading");
  titleWrap.append(
    el("span", "Свёрнутые карточки", "nomenclature-dock-label"),
    el("span", String(entries.size), "nomenclature-dock-count"),
  );
  header.append(titleWrap);

  if (entries.size >= 2) {
    const clearAll = el("button", "Закрыть все", "nomenclature-dock-clear");
    clearAll.type = "button";
    clearAll.addEventListener("click", () => clearAllDockedCards());
    header.append(clearAll);
  }

  const list = el("div", undefined, "nomenclature-dock-list");
  list.setAttribute("role", "list");

  for (const item of entries.values()) {
    const chip = el("div", undefined, `nomenclature-dock-item${item.hasDraft ? " has-draft" : ""}`);
    chip.setAttribute("role", "listitem");
    chip.dataset.dockKey = item.key;

    const openBtn = el("button", undefined, "nomenclature-dock-open");
    openBtn.type = "button";
    openBtn.title = `Вернуться к «${item.title}»`;
    openBtn.append(el("strong", item.title, "nomenclature-dock-title"));

    if (item.badge?.text || item.subtitle) {
      const meta = el("span", undefined, "nomenclature-dock-meta");
      if (item.badge?.text) {
        meta.append(el("span", item.badge.text, `nomenclature-dock-badge is-${item.badge.tone || "neutral"}`));
      }
      if (item.subtitle) {
        meta.append(el("span", item.subtitle, "nomenclature-dock-sub"));
      }
      openBtn.append(meta);
    }

    openBtn.addEventListener("click", () => {
      item.onRestore?.(openBtn);
    });

    const closeBtn = el("button", "×", "nomenclature-dock-close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", `Закрыть «${item.title}»`);
    closeBtn.title = "Закрыть карточку";
    closeBtn.addEventListener("click", () => {
      const target = entries.get(item.key);
      if (!target) return;
      entries.delete(item.key);
      renderDock();
      target.onClose?.();
    });

    chip.append(openBtn, closeBtn);
    list.append(chip);
  }

  host.replaceChildren(header, list);
}

export function upsertDockedCard(entry) {
  if (!entry?.key) return;
  if (entries.has(entry.key)) {
    entries.delete(entry.key);
  } else if (entries.size >= MAX_DOCKED_CARDS) {
    // Evict the oldest entry without an active draft first; otherwise the oldest overall.
    let evictKey = null;
    for (const [k, item] of entries) {
      if (!item.hasDraft) { evictKey = k; break; }
    }
    if (!evictKey) evictKey = entries.keys().next().value;
    if (evictKey) {
      const evicted = entries.get(evictKey);
      entries.delete(evictKey);
      evicted?.onClose?.();
    }
  }
  entries.set(entry.key, entry);
  renderDock();
}

export function removeDockedCard(key) {
  if (!entries.has(key)) return;
  entries.delete(key);
  renderDock();
}

export function clearAllDockedCards() {
  const snapshot = [...entries.values()];
  entries.clear();
  renderDock();
  for (const item of snapshot) {
    item.onClose?.();
  }
}

export function hasDockedCard(key) {
  return entries.has(key);
}
