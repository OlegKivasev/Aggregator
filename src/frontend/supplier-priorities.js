export const DEFAULT_SUPPLIER_PRIORITIES = [
  "rossko",
  "armtek",
  "part-kom",
  "stparts",
  "forum-auto",
  "autopiter",
  "motordetal",
  "mladov",
];

export const SUPPLIER_LABELS = {
  rossko: "Rossko",
  armtek: "Armtek",
  "part-kom": "PartKOM",
  stparts: "STParts",
  "forum-auto": "Forum Auto",
  autopiter: "Автопитер",
  motordetal: "Мотордеталь",
  mladov: "Младов",
};

let currentPriorities = [...DEFAULT_SUPPLIER_PRIORITIES];
let priorityRankMap = new Map(currentPriorities.map((id, idx) => [id, idx]));

export function normalizeSupplierPriorities(list) {
  const seen = new Set();
  const out = [];
  if (Array.isArray(list)) {
    for (const id of list) {
      if (typeof id === "string" && DEFAULT_SUPPLIER_PRIORITIES.includes(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  for (const id of DEFAULT_SUPPLIER_PRIORITIES) {
    if (!seen.has(id)) out.push(id);
  }
  return out;
}

function applyPriorities(list) {
  currentPriorities = normalizeSupplierPriorities(list);
  priorityRankMap = new Map(currentPriorities.map((id, idx) => [id, idx]));
  return [...currentPriorities];
}

export function getSupplierPriorities() {
  return [...currentPriorities];
}

export function getSupplierPriorityRank(supplier) {
  const rank = priorityRankMap.get(supplier);
  return rank === undefined ? DEFAULT_SUPPLIER_PRIORITIES.length : rank;
}

export function compareSupplierPriority(left, right) {
  const leftSupplier = typeof left === "string" ? left : left?.supplier;
  const rightSupplier = typeof right === "string" ? right : right?.supplier;
  return getSupplierPriorityRank(leftSupplier) - getSupplierPriorityRank(rightSupplier);
}

export async function loadSupplierPriorities() {
  try {
    const response = await fetch("/api/ui-preferences/supplier-priorities", { cache: "no-store" });
    if (!response.ok) return getSupplierPriorities();
    const payload = await response.json();
    const next = applyPriorities(payload?.priorities);
    window.dispatchEvent(new CustomEvent("aggregator-supplier-priorities-changed", { detail: next }));
    return next;
  } catch {
    return getSupplierPriorities();
  }
}

export async function saveSupplierPriorities(list) {
  const normalized = normalizeSupplierPriorities(list);
  const response = await fetch("/api/ui-preferences/supplier-priorities", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ priorities: normalized }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.message || "Не удалось сохранить приоритеты поставщиков.");
  }
  const next = applyPriorities(payload?.priorities ?? normalized);
  window.dispatchEvent(new CustomEvent("aggregator-supplier-priorities-changed", { detail: next }));
  return next;
}

export function mountSupplierPrioritiesEditor(container) {
  if (!container) return;
  let draft = getSupplierPriorities();
  let saving = false;
  let dragIndex = -1;

  container.innerHTML = `
    <div class="supplier-priority-editor">
      <p class="supplier-priority-editor__hint">
        При одинаковой цене и сроке доставки выше в таблице и с меткой «Лучшая цена» отображается поставщик с более высоким приоритетом. Перетащите строки или используйте стрелки.
      </p>
      <ol class="supplier-priority-list" aria-label="Порядок приоритета поставщиков"></ol>
      <div class="supplier-priority-editor__actions">
        <button type="button" class="btn btn-primary btn-sm" data-priority-save>Сохранить порядок</button>
        <button type="button" class="btn btn-outline-secondary btn-sm" data-priority-reset>По умолчанию</button>
        <span class="supplier-priority-editor__status" role="status" aria-live="polite"></span>
      </div>
    </div>
  `;

  const listEl = container.querySelector(".supplier-priority-list");
  const saveBtn = container.querySelector("[data-priority-save]");
  const resetBtn = container.querySelector("[data-priority-reset]");
  const statusEl = container.querySelector(".supplier-priority-editor__status");

  const setStatus = (msg, isError = false) => {
    statusEl.textContent = msg;
    statusEl.classList.toggle("is-error", isError);
  };

  const render = () => {
    listEl.innerHTML = "";
    draft.forEach((supplierId, index) => {
      const li = document.createElement("li");
      li.className = "supplier-priority-row";
      li.draggable = !saving;
      li.dataset.supplier = supplierId;
      li.dataset.index = String(index);

      const handle = document.createElement("span");
      handle.className = "supplier-priority-row__handle";
      handle.setAttribute("aria-hidden", "true");
      handle.textContent = "⋮⋮";

      const rank = document.createElement("span");
      rank.className = "supplier-priority-row__rank";
      rank.textContent = String(index + 1);

      const name = document.createElement("span");
      name.className = "supplier-priority-row__name";
      name.textContent = SUPPLIER_LABELS[supplierId] || supplierId;

      const controls = document.createElement("span");
      controls.className = "supplier-priority-row__controls";

      const upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.className = "btn btn-outline-secondary btn-sm supplier-priority-move";
      upBtn.textContent = "↑";
      upBtn.title = "Поднять выше";
      upBtn.setAttribute("aria-label", `Поднять ${name.textContent} выше`);
      upBtn.disabled = saving || index === 0;
      upBtn.addEventListener("click", () => {
        if (index === 0 || saving) return;
        const next = [...draft];
        [next[index - 1], next[index]] = [next[index], next[index - 1]];
        draft = next;
        setStatus("");
        render();
      });

      const downBtn = document.createElement("button");
      downBtn.type = "button";
      downBtn.className = "btn btn-outline-secondary btn-sm supplier-priority-move";
      downBtn.textContent = "↓";
      downBtn.title = "Опустить ниже";
      downBtn.setAttribute("aria-label", `Опустить ${name.textContent} ниже`);
      downBtn.disabled = saving || index === draft.length - 1;
      downBtn.addEventListener("click", () => {
        if (index >= draft.length - 1 || saving) return;
        const next = [...draft];
        [next[index], next[index + 1]] = [next[index + 1], next[index]];
        draft = next;
        setStatus("");
        render();
      });

      li.addEventListener("dragstart", (event) => {
        dragIndex = index;
        li.classList.add("is-dragging");
        event.dataTransfer?.setData("text/plain", supplierId);
      });
      li.addEventListener("dragend", () => {
        dragIndex = -1;
        li.classList.remove("is-dragging");
        for (const el of listEl.querySelectorAll(".is-drop-target")) el.classList.remove("is-drop-target");
      });
      li.addEventListener("dragover", (event) => {
        event.preventDefault();
        if (dragIndex >= 0 && dragIndex !== index) li.classList.add("is-drop-target");
      });
      li.addEventListener("dragleave", () => li.classList.remove("is-drop-target"));
      li.addEventListener("drop", (event) => {
        event.preventDefault();
        li.classList.remove("is-drop-target");
        if (dragIndex < 0 || dragIndex === index || saving) return;
        const next = [...draft];
        const [moved] = next.splice(dragIndex, 1);
        next.splice(index, 0, moved);
        draft = next;
        dragIndex = -1;
        setStatus("");
        render();
      });

      controls.append(upBtn, downBtn);
      li.append(handle, rank, name, controls);
      listEl.append(li);
    });
    saveBtn.disabled = saving;
    resetBtn.disabled = saving;
  };

  saveBtn.addEventListener("click", async () => {
    if (saving) return;
    saving = true;
    setStatus("Сохраняю…");
    render();
    try {
      draft = await saveSupplierPriorities(draft);
      setStatus("Приоритеты сохранены.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Ошибка сохранения.", true);
    } finally {
      saving = false;
      render();
    }
  });

  resetBtn.addEventListener("click", () => {
    if (saving) return;
    draft = [...DEFAULT_SUPPLIER_PRIORITIES];
    setStatus("Нажмите «Сохранить порядок», чтобы применить стандартный список.");
    render();
  });

  window.addEventListener("aggregator-supplier-priorities-changed", (event) => {
    if (!saving && Array.isArray(event.detail)) {
      draft = [...event.detail];
      render();
    }
  });

  render();
}
