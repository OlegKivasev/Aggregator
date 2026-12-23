import { svgIcon, ICONS } from "./onec-ui-kit.js?v=dg-kit-21";

// The complete small navigation snapshot is received with the first stock page.
// Expanding and searching it never sends catalogue requests.
export function createNomenclatureNavigation(changed) {
  const selected = { category: null, group: null };
  let mode = "category";
  const toggle = document.querySelector("#nomenclature-navigation-toggle");
  const shell = document.querySelector(".nomenclature-navigation-shell");
  const workspace = document.querySelector(".nomenclature-workspace");
  const isDesktopWs = () => document.documentElement.classList.contains("desktop-workspace");

  // Add UI Kit rail filter icon + active count badge for PC desktop-workspace mode
  // (classic mode keeps its "⋮" text untouched via CSS).
  const desktopToggleIcon = svgIcon(ICONS.filter, "dg-rail-toggle__icon dg-nom-rail-toggle-icon");
  const desktopToggleBadge = document.createElement("span");
  desktopToggleBadge.className = "dg-rail-toggle__badge dg-nom-rail-toggle-badge";
  desktopToggleBadge.hidden = true;
  if (toggle && !toggle.querySelector(".dg-nom-rail-toggle-icon")) {
    toggle.append(desktopToggleIcon, desktopToggleBadge);
  }

  const fitPanelHeight = () => {
    if (isDesktopWs()) {
      workspace.style.removeProperty("--nomenclature-navigation-height");
      return;
    }
    if (innerWidth <= 800 || !workspace.getClientRects().length) return;
    const form = workspace.closest(".nomenclature-function");
    const page = workspace.closest(".page");
    const top = workspace.getBoundingClientRect().top + scrollY;
    const height = Math.max(180, Math.floor(innerHeight - top - parseFloat(getComputedStyle(form).paddingBottom) - parseFloat(getComputedStyle(page).paddingBottom)));
    const value = `${height}px`;
    if (workspace.style.getPropertyValue("--nomenclature-navigation-height") !== value) workspace.style.setProperty("--nomenclature-navigation-height", value);
  };
  new ResizeObserver(fitPanelHeight).observe(workspace);
  window.addEventListener("resize", fitPanelHeight);
  const resize = document.querySelector("#nomenclature-navigation-resize");
  const close = document.querySelector("#nomenclature-navigation-close");
  const widthKey = "autoservice-aggregator.nomenclature-navigation-width.v1";
  const collapsedKey = "autoservice-aggregator.nomenclature-navigation-collapsed.v1";
  const collator = new Intl.Collator("ru", { sensitivity: "base" });
  let width = 280;
  let drag;
  let frame;
  let pendingWidth;
  const syncToggleBadge = () => {
    const active = Boolean(selected[mode]);
    toggle.classList.toggle("has-active-filters", active);
    desktopToggleBadge.textContent = active ? "1" : "";
    desktopToggleBadge.hidden = !active;
  };
  const setOpen = (open, persist = true) => {
    shell.hidden = !open;
    workspace.dataset.navOpen = open ? "true" : "false";
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Скрыть категории и группы" : "Открыть категории и группы");
    toggle.title = open ? "Скрыть категории и группы" : "Открыть категории и группы (ПКМ или клик)";
    if (persist) {
      try { localStorage.setItem(collapsedKey, open ? "0" : "1"); } catch { /* ignore */ }
    }
    if (!open && shell.contains(document.activeElement)) toggle.focus();
  };
  const setWidth = (value) => {
    if (!Number.isFinite(value)) return;
    width = Math.min(420, Math.max(180, Math.round(value / 10) * 10));
    workspace.style.setProperty("--nomenclature-navigation-width", `${width}px`);
    resize.setAttribute("aria-valuenow", String(width));
  };
  const saveWidth = () => { try { localStorage.setItem(widthKey, String(width)); } catch { /* Resizing still works for this session. */ } };
  try { setWidth(Number(localStorage.getItem(widthKey) ?? 280)); } catch { setWidth(280); }
  const applyInitialOpen = () => {
    let savedCollapsed = null;
    try { savedCollapsed = localStorage.getItem(collapsedKey); } catch { /* ignore */ }
    if (savedCollapsed === "1") setOpen(false, false);
    else if (document.documentElement.classList.contains("desktop-workspace")) setOpen(true, false);
    else workspace.dataset.navOpen = shell.hidden ? "false" : "true";
  };
  applyInitialOpen();
  new MutationObserver(() => {
    fitPanelHeight();
    let savedCollapsed = null;
    try { savedCollapsed = localStorage.getItem(collapsedKey); } catch { /* ignore */ }
    if (document.documentElement.classList.contains("desktop-workspace") && savedCollapsed !== "1" && shell.hidden) {
      setOpen(true, false);
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  // Open on right-click (ПКМ) AND drag-left matching UI Kit createCollapsibleFilterRail
  toggle.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    setOpen(true);
  });
  let dragOpenStart = null;
  let suppressToggleClick = false;
  toggle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !shell.hidden) return;
    dragOpenStart = { pointerId: event.pointerId, startX: event.clientX };
    try { toggle.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  });
  toggle.addEventListener("pointermove", (event) => {
    if (!dragOpenStart || event.pointerId !== dragOpenStart.pointerId) return;
    if (dragOpenStart.startX - event.clientX >= 14) {
      dragOpenStart = null;
      suppressToggleClick = true;
      try { toggle.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
      setOpen(true);
    }
  });
  const endDragOpen = (event) => {
    if (dragOpenStart && event.pointerId === dragOpenStart.pointerId) dragOpenStart = null;
  };
  toggle.addEventListener("pointerup", endDragOpen);
  toggle.addEventListener("pointercancel", endDragOpen);
  toggle.addEventListener("lostpointercapture", () => { dragOpenStart = null; });
  const finishResize = () => {
    if (frame !== undefined) { cancelAnimationFrame(frame); frame = undefined; }
    if (pendingWidth !== undefined) { setWidth(pendingWidth); pendingWidth = undefined; }
    if (drag) {
      saveWidth();
      resize.classList.remove("is-active");
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }
    drag = undefined;
  };
  const getCloseThreshold = () => {
    const containerW = workspace.getBoundingClientRect().width || window.innerWidth || 1200;
    return Math.max(96, Math.min(136, containerW * 0.1));
  };
  resize.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault(); resize.focus();
    const measuredW = shell.getBoundingClientRect().width || width;
    drag = { pointerId: event.pointerId, x: event.clientX, width: measuredW };
    resize.classList.add("is-active");
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    try { resize.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  });
  resize.addEventListener("pointermove", (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = drag.width + drag.x - event.clientX;
    if (next <= getCloseThreshold()) {
      const pid = event.pointerId;
      finishResize();
      try { resize.releasePointerCapture(pid); } catch { /* ignore */ }
      setOpen(false);
      toggle.focus({ preventScroll: true });
      return;
    }
    pendingWidth = next;
    frame ??= requestAnimationFrame(() => { frame = undefined; setWidth(pendingWidth); pendingWidth = undefined; });
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) resize.addEventListener(event, finishResize);
  resize.addEventListener("dblclick", () => { finishResize(); setOpen(false); toggle.focus(); });
  resize.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Escape" || event.key === "ArrowRight" && width <= 180) { setOpen(false); toggle.focus(); return; }
    setWidth(event.key === "Home" ? 180 : event.key === "End" ? 420 : width + (event.key === "ArrowLeft" ? 10 : -10));
    saveWidth();
  });
  window.addEventListener("pagehide", finishResize);
  close.addEventListener("click", () => setOpen(false));
  const trees = ["category", "group"].map((kind) => ({ kind, items: [], expanded: new Set(),
    input: document.querySelector(`#nomenclature-${kind}-query`), list: document.querySelector(`#nomenclature-${kind}-tree`) }));
  const paint = (tree) => {
    const query = tree.input.value.trim().toLocaleLowerCase("ru-RU");
    const ids = new Map(tree.items.map((item) => [item.id, item]));
    const visible = new Set();
    if (query) for (const item of tree.items) {
      const name = item.name.toLocaleLowerCase("ru-RU");
      if (!query.split(/\s+/).every((term) => name.includes(term))) continue;
      let parent = item;
      while (parent && !visible.has(parent.id)) { visible.add(parent.id); parent = ids.get(parent.parentId); }
    }
    const children = new Map();
    for (const item of tree.items) {
      const parent = ids.has(item.parentId) ? item.parentId : null;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(item);
    }
    const fragment = document.createDocumentFragment();
    const all = document.createElement("button"); all.type = "button"; all.className = "garage-vehicles__button nomenclature-tree-all";
    all.textContent = tree.kind === "category" ? "Все категории" : "Все группы";
    all.setAttribute("aria-pressed", String(!selected[tree.kind]));
    all.addEventListener("click", () => { if (!selected[tree.kind]) return; selected[tree.kind] = null; syncToggleBadge(); paint(tree); changed(); });
    const allRow = document.createElement("li"); allRow.append(all); fragment.append(allRow);
    const pending = [...(children.get(null) ?? [])].reverse().map((item) => ({ item, depth: 0 }));
    while (pending.length) {
        const { item, depth } = pending.pop();
        if (query && !visible.has(item.id)) continue;
        const row = document.createElement("li"); row.className = "garage-group-item nomenclature-tree-item";
        row.style.setProperty("--tree-depth", String(Math.min(depth, 12)));
        const hasChildren = children.has(item.id);
        const open = !!query || tree.expanded.has(item.id);
        const expand = document.createElement("button"); expand.type = "button"; expand.className = "nomenclature-tree-expand";
        expand.disabled = !hasChildren;
        expand.setAttribute("aria-label", `${open ? "Свернуть" : "Раскрыть"} ${item.name}`);
        if (hasChildren) expand.setAttribute("aria-expanded", String(open));
        const arrow = document.createElement("span"); arrow.className = "nomenclature-tree-arrow"; arrow.setAttribute("aria-hidden", "true"); expand.append(arrow);
        expand.addEventListener("click", () => { if (open) tree.expanded.delete(item.id); else tree.expanded.add(item.id); paint(tree); });
        const button = document.createElement("button"); button.type = "button"; button.className = "garage-vehicles__button garage-group-item__button";
        button.setAttribute("aria-pressed", String(selected[tree.kind] === item.id)); button.dataset.navigationId = item.id;
        const icon = document.createElement("img"); icon.src = "/nomenclature-folder.png"; icon.alt = ""; icon.className = "nomenclature-tree-folder";
        const label = document.createElement("span"); label.textContent = item.name;
        if (item.isFolder || tree.kind === "group") button.append(icon);
        button.append(label);
        button.addEventListener("click", () => {
          if (selected[tree.kind] === item.id) return;
          selected[tree.kind] = item.id;
          syncToggleBadge();
          for (let parent = ids.get(item.parentId); parent; parent = ids.get(parent.parentId)) tree.expanded.add(parent.id);
          paint(tree); changed();
        });
        row.append(expand, button); fragment.append(row);
        if (hasChildren && open) for (const child of [...children.get(item.id)].reverse()) pending.push({ item: child, depth: depth + 1 });
    }
    if (query && !visible.size) { const empty = document.createElement("li"); empty.className = "panel__meta"; empty.textContent = "Ничего не найдено"; fragment.append(empty); }
    tree.list.replaceChildren(fragment);
  };
  for (const tree of trees) tree.input.addEventListener("input", () => paint(tree));
  for (const radio of document.querySelectorAll('[name="nomenclature-navigation-mode"]')) radio.addEventListener("change", () => {
    const previous = mode; mode = radio.value;
    syncToggleBadge();
    for (const tree of trees) document.querySelector(`#nomenclature-${tree.kind}-panel`).hidden = tree.kind !== mode;
    if (selected[previous] || selected[mode]) changed();
  });
  toggle.addEventListener("click", () => {
    if (suppressToggleClick) { suppressToggleClick = false; return; }
    setOpen(shell.hidden);
  });
  syncToggleBadge();
  return {
    get selected() { return { category: mode === "category" ? selected.category : null, group: mode === "group" ? selected.group : null }; },
    update(value) {
      if (!value || !Array.isArray(value.categories) || !Array.isArray(value.groups) || !Array.isArray(value.oemBrands)) throw new Error("Не удалось загрузить категории из 1С.");
      for (const tree of trees) { tree.items = [...(tree.kind === "category" ? value.categories : value.groups)].sort((left, right) => Number(right.isFolder) - Number(left.isFolder) || collator.compare(left.name, right.name) || left.id.localeCompare(right.id)); paint(tree); }
    },
  };
}
