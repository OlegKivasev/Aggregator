// Header edits stay with the order until the existing «Провести» action succeeds.
import { attachRuPhoneMask } from "./onec-ui-kit.js?v=dg-kit-29";
const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });

export function projectedHeader(view) {
  if (!view.headerDraft) return view;
  const { patch, names } = view.headerDraft;
  const card = { ...view.card };
  const data = { ...view.data, header: { ...view.data.header } };
  for (const key of ["number", "date", "status"]) if (key in patch) card[key] = patch[key];
  for (const key of ["mileage", "keySlot", "cashPayment", "vin", "vat", "vatIncluded"]) if (key in patch) data[key] = patch[key];
  for (const key of ["startedAt", "finishedAt", "paidAt", "comment", "mechanic", "mechanicPhone"]) if (key in patch) data.header[key] = patch[key];
  if (names.customerId) {
    data.customer = names.customerId;
    data.customerId = patch.customerId;
    card.contactPhone = "";
  }
  if (names.contractId) {
    data.contract = names.contractId;
    data.contractId = patch.contractId;
    data.vin = "";
  }
  if ("phone" in patch) card.contactPhone = patch.phone;
  if (names.responsibleId) card.responsibleFio = names.responsibleId;
  if (names.kindId) data.header.kind = names.kindId;
  if (names.organizationId) data.header.organization = names.organizationId;
  if (names.warehouseId) {
    data.header.warehouse = names.warehouseId;
    data.header.warehouseId = patch.warehouseId;
  }
  if (patch.certificates) {
    data.header.certificateCount = patch.certificates.length;
    data.header.certificateAmount = patch.certificates.reduce((sum, item) => sum + item.amount, 0);
  }
  return { card, data };
}

export function openRepairHeader(view, stage) {
  const { card, data } = projectedHeader(view);
  const isFullAdmin = view?.orderPermissions
    ? Boolean(view.orderPermissions.isFullAdmin)
    : Boolean(!window.aggregatorAuthState?.user || window.aggregatorAuthState.user.isAdmin);
  const draft = structuredClone(view.headerDraft ?? { patch: {}, names: {} });
  const { patch, names } = draft;
  const dialog = document.createElement("dialog");
  dialog.className = "repair-header-dialog";
  dialog.setAttribute("aria-labelledby", "repair-header-title");
  dialog.innerHTML = `
    <form>
      <h2 id="repair-header-title">Реквизиты заказ-наряда</h2>
      <div class="rh-grid"></div>
      <p class="rh-note">Очистите дату финиша или оплаты, чтобы вернуть автоматическую дату из 1С.</p>
      <div class="rh-certs"></div>
      <p class="rh-note rh-shared" hidden>Телефон изменится в карточке покупателя, VIN — в карточке или договоре. Изменения будут видны в других заказах.</p>
      <p class="rh-note rh-owner" hidden>После смены покупателя или договора проверьте телефон и VIN в проведённом заказе.</p>
      <p class="rh-error" role="alert"></p>
      <footer><span>Для записи в 1С нажмите «Провести» в заказе.</span>
        <button type="button" class="rh-cancel">Отмена</button>
        <button type="submit">Применить</button>
      </footer>
    </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form");
  const grid = form.querySelector(".rh-grid");
  const error = form.querySelector(".rh-error");
  const controller = new AbortController();
  const inputs = {};
  const initial = {};
  const node = (tag, text, parent) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    parent.append(n);
    return n;
  };
  const field = (key, label, value, type = "text", attrs = {}) => {
    const wrap = node("div", undefined, grid);
    const caption = node("label", label, wrap);
    const input = node("input", undefined, wrap);
    input.id = caption.htmlFor = "rh-" + key;
    input.name = key;
    input.autocomplete = "off";
    input.type = type;
    Object.assign(input, attrs);
    if (type === "checkbox") input.checked = value;
    else input.value = value ?? "";
    inputs[key] = input;
    initial[key] = input.value;
    return input;
  };
  const fetchOptions = async (key, query, signal) => {
    const params = new URLSearchParams({ field: key, query });
    if (key === "contractId") params.set("customerId", patch.customerId || data.customerId || "");
    const res = await fetch("/api/repairs/" + card.documentId + "/header-options?" + params, {
      signal: AbortSignal.any([controller.signal, signal, AbortSignal.timeout(35000)]), cache: "no-store",
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.message || "Не удалось получить данные 1С.");
    return body.items;
  };
  let closeList;
  const lookup = (key, label, value, onPick) => {
    const input = field(key, label, value, "search", { placeholder: "Выбрать из 1С…" });
    input.maxLength = 100;
    const list = node("div", undefined, input.parentElement);
    list.className = "rh-options";
    list.hidden = true;
    const search = (query, delay) => {
      closeList?.();
      const request = new AbortController();
      list.hidden = false;
      list.textContent = "Поиск в 1С…";
      const timer = setTimeout(async () => {
        try {
          const items = await fetchOptions(key, query, request.signal);
          if (request.signal.aborted) return;
          list.replaceChildren();
          if (!items.length) list.textContent = "Не найдено";
          for (const item of items) {
            const option = node("button", item.name + (item.amount == null ? "" : " · " + money.format(item.amount)), list);
            option.type = "button";
            option.onclick = () => {
              closeList?.();
              if (onPick) {
                input.value = "";
                onPick(item);
              } else {
                names[key] = input.value = item.name;
                patch[key] = item.id;
                if (key === "customerId") {
                  inputs.contractId.value = "";
                  delete patch.contractId;
                  delete names.contractId;
                }
                syncOwner();
              }
              error.textContent = "";
            };
          }
        } catch (e) {
          if (!request.signal.aborted) list.textContent = e.message;
        }
      }, delay);
      closeList = () => {
        clearTimeout(timer);
        request.abort();
        list.hidden = true;
        closeList = null;
      };
    };
    input.onclick = () => { input.select(); search("", 0); };
    input.oninput = () => search(input.value.trim(), 300);
    input.onkeydown = (event) => {
      if (event.key === "ArrowDown" || event.key === "Enter") {
        event.preventDefault();
        if (list.hidden) search("", 0);
        else list.querySelector("button")?.focus();
      } else if (event.key === "Escape" && !list.hidden) {
        event.preventDefault();
        closeList?.();
      }
    };
    input.parentElement.onfocusout = (event) => {
      if (!input.parentElement.contains(event.relatedTarget) && !list.hidden) closeList?.();
    };
    return input;
  };

  field("number", "Номер", card.number, "text", { required: true, maxLength: 11, readOnly: !isFullAdmin });
  field("date", "Дата документа", card.date, "datetime-local", { required: true, step: 1, readOnly: !isFullAdmin });
  lookup("kindId", "Вид заказа", data.header?.kind);
  lookup("customerId", "Покупатель", data.customer);
  lookup("contractId", "Договор", data.contract || data.header?.contractName);
  if (isFullAdmin) {
    lookup("organizationId", "Организация", data.header?.organization);
  } else {
    field("organizationId", "Организация", data.header?.organization, "text", { readOnly: true });
  }
  field("phone", "Телефон", card.contactPhone, "tel", { maxLength: 50, placeholder: "8 (999) 123-45-67" });
  attachRuPhoneMask(inputs.phone);
  field("vin", "VIN", data.vin, "text", { maxLength: 17 });
  lookup("responsibleId", "Ответственный", card.responsibleFio);
  field("mileage", "Пробег, км", data.mileage, "number", { min: 0, max: 9999999999, required: true });
  field("keySlot", "Ячейка для ключей", data.keySlot, "number", { min: 0, max: 999999, required: true });
  field("cashPayment", "Оплата наличными", data.cashPayment, "checkbox");
  field("startedAt", "Старт", data.header?.startedAt, "datetime-local", { step: 1 });
  field("finishedAt", "Финиш", data.header?.finishedAt, "datetime-local", { step: 1, readOnly: !isFullAdmin });
  field("paidAt", "Оплата", data.header?.paidAt, "datetime-local", { step: 1, readOnly: !isFullAdmin });
  const syncOwner = () => {
    const changed = Boolean(patch.customerId || patch.contractId);
    inputs.phone.disabled = Boolean(patch.customerId);
    inputs.vin.disabled = changed;
    if (inputs.phone.disabled) inputs.phone.value = "";
    if (inputs.vin.disabled) inputs.vin.value = "";
    form.querySelector(".rh-owner").hidden = !changed;
    form.querySelector(".rh-shared").hidden = !(
      (!inputs.phone.disabled && inputs.phone.value !== (view.card.contactPhone || ""))
      || (!inputs.vin.disabled && inputs.vin.value !== view.data.vin)
    );
  };
  inputs.phone.oninput = inputs.vin.oninput = syncOwner;
  syncOwner();

  const certs = form.querySelector(".rh-certs");
  if (!isFullAdmin) {
    certs.hidden = true;
    const timingNote = form.querySelector(".rh-note");
    if (timingNote) timingNote.hidden = true;
  }
  const applied = node("div", undefined, certs);
  const rows = draft.certificates ?? [];
  let certsChanged = false;
  const drawCertificates = () => {
    applied.replaceChildren();
    for (const item of rows) {
      const row = node("div", undefined, applied);
      const label = node("label", item.name, row);
      const amount = node("input", undefined, label);
      Object.assign(amount, { type: "number", value: item.amount, required: true, min: 0.01, step: 0.01 });
      amount.oninput = () => { item.amount = amount.valueAsNumber; certsChanged = true; };
      const remove = node("button", "Убрать", row);
      remove.type = "button";
      remove.onclick = () => {
        rows.splice(rows.indexOf(item), 1);
        certsChanged = true;
        drawCertificates();
      };
    }
  };
  const addCert = lookup("certificates", "Сертификаты", "", (item) => {
    if (rows.some((row) => row.id === item.id)) return;
    rows.push({ ...item });
    certsChanged = true;
    drawCertificates();
  });
  certs.prepend(addCert.parentElement);
  drawCertificates();
  if (isFullAdmin && !draft.certificates && data.header?.certificateCount) {
    addCert.disabled = true;
    applied.textContent = "Загружаем сертификаты…";
    fetchOptions("applied", "", controller.signal).then((items) => {
      if (items.length !== data.header.certificateCount) throw new Error("Список сертификатов изменился. Откройте заказ повторно.");
      rows.push(...items);
      addCert.disabled = false;
      drawCertificates();
    }).catch((e) => { applied.textContent = e.message; });
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    const lookupKeys = isFullAdmin
      ? ["customerId", "contractId", "kindId", "organizationId", "responsibleId"]
      : ["customerId", "contractId", "kindId", "responsibleId"];
    for (const key of lookupKeys) {
      if (inputs[key].value !== (names[key] ?? initial[key]) || (key === "contractId" && patch.customerId && !patch.contractId)) {
        error.textContent = "Выберите значение из списка 1С.";
        inputs[key].focus();
        return;
      }
    }
    const set = (key, value, saved) => {
      if (value === saved) delete patch[key];
      else patch[key] = value;
    };
    if (isFullAdmin) {
      set("number", inputs.number.value.trim(), view.card.number);
    }
    const dateKeys = isFullAdmin ? ["date", "startedAt", "finishedAt", "paidAt"] : ["startedAt"];
    for (const key of dateKeys) {
      const value = inputs[key].value;
      set(key, value.length === 16 ? value + ":00" : value, key === "date" ? view.card.date : view.data.header?.[key] || "");
    }
    for (const key of ["mileage", "keySlot"]) set(key, inputs[key].valueAsNumber, view.data[key]);
    set("cashPayment", inputs.cashPayment.checked, view.data.cashPayment);
    const oldPhone = view.card.contactPhone || "";
    const oldVin = view.data.vin || "";
    set("phone", inputs.phone.disabled ? oldPhone : inputs.phone.value.trim(), oldPhone);
    const vin = inputs.vin.value.trim();
    set("vin", inputs.vin.disabled || vin === oldVin ? oldVin : vin.toUpperCase(), oldVin);
    if (patch.phone === "") { error.textContent = "Введите новый номер телефона."; return; }
    delete patch.previousVin;
    delete patch.previousPhone;
    delete patch.expectedCustomerId;
    delete patch.expectedContractId;
    if ("vin" in patch) {
      patch.previousVin = oldVin;
      if (view.data.isLegalEntity && view.data.contractId) patch.expectedContractId = view.data.contractId;
    }
    if ("phone" in patch) patch.previousPhone = oldPhone;
    if ("phone" in patch || "vin" in patch) patch.expectedCustomerId = view.data.customerId;
    if (isFullAdmin && certsChanged) {
      draft.certificates = rows;
      patch.certificates = rows.map(({ id, amount }) => ({ id, amount }));
    }
    dialog.close();
    stage(draft);
  };
  form.querySelector(".rh-cancel").onclick = () => dialog.close();
  dialog.onclose = () => {
    controller.abort();
    closeList?.();
    dialog.remove();
  };
  dialog.showModal();
}
