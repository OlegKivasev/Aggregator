import { cancelBarcodeScanner, openBarcodeScanner } from "./barcode-scanner.js?v=flow-scan-4";
import { createHidBarcodeScanner } from "./hid-barcode-scanner.js?v=hid-scan-3";
import { consumeProductCardHidScan, isProductCardHidScanArmed, isProductCardIdleDialog } from "./product-card.js?v=pcard-redesign-3";
import { bootstrapNomenclatureLookup, bootstrapNomenclatureSettings } from "./nomenclature-lookup-ui.js?v=hid-scan-4";
import { bootstrapNomenclatureStock } from "./nomenclature-stock-ui.js?v=row-sel-2";
import { bootstrapNomenclatureBrandFlow } from "./nomenclature-brand-flow.js?v=flow-scan-7";

export function bootstrapNomenclature({ productPricing } = {}) {
  const lookup = bootstrapNomenclatureLookup();
  const stock = bootstrapNomenclatureStock({ productPricing });
  bootstrapNomenclatureSettings();
  const section = document.querySelector("#nomenclature-function");
  const scanButton = document.querySelector("#nomenclature-scan");
  const codeToggleButton = document.querySelector("#nomenclature-code-toggle");
  const searchInput = document.querySelector("#nomenclature-stock-query");
  const feedback = document.querySelector("#nomenclature-feedback");
  const resultPanel = document.querySelector("#nomenclature-result");
  const code = document.querySelector("#nomenclature-code");
  const copyButton = document.querySelector("#nomenclature-copy");
  let active = false;
  const brandFlow = bootstrapNomenclatureBrandFlow({
    isSectionActive: () => active && !section.hidden,
  });

  const setFeedback = (message, tone = "notice") => {
    feedback.textContent = message;
    feedback.dataset.tone = tone;
  };

  const syncResultPanelVisibility = (visible) => {
    resultPanel.hidden = !visible;
    codeToggleButton?.setAttribute("aria-expanded", String(visible));
    if (copyButton) copyButton.hidden = !code.value.trim();
  };

  const handleScannedBarcode = (barcode) => {
    if (brandFlow.isOpen()) {
      brandFlow.handleBarcode(barcode);
      return;
    }
    if (consumeProductCardHidScan(barcode)) return;
    code.value = barcode;
    if (!document.documentElement.classList.contains("desktop-workspace")) {
      syncResultPanelVisibility(true);
    }
    setFeedback("");
    void lookup.start(barcode);
  };

  const hidScanner = createHidBarcodeScanner({
    isActive: () => (active && !section.hidden) || isProductCardHidScanArmed() || brandFlow.isOpen(),
    searchInput,
    isScannableInput: (el) => el === code,
    canScanWhenDialogOpen: (dialogEl) => isProductCardIdleDialog(dialogEl) || (brandFlow.isOpen() && dialogEl?.id === "nomenclature-preview"),
    onCancelSearchInput: (previousValue) => stock.restoreSearchAfterScan(previousValue),
    onCancelInput: (el, previousValue) => {
      if (el === searchInput) stock.restoreSearchAfterScan(previousValue);
      else if (el === code) code.value = previousValue;
    },
    onScan: handleScannedBarcode,
  });

  codeToggleButton?.addEventListener("click", () => {
    hidScanner.reset();
    syncResultPanelVisibility(true);
    code.focus();
    if (code.value) code.select();
  });

  code.addEventListener("input", () => {
    if (copyButton) copyButton.hidden = !code.value.trim();
  });

  resultPanel.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = code.value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
    if (!value) {
      setFeedback("Введите штрихкод или последние 4 цифры.");
      code.focus();
      return;
    }
    if (value.length < 4) {
      setFeedback("Введите штрихкод полностью или минимум 4 последние цифры.");
      code.focus();
      return;
    }
    code.value = value;
    syncResultPanelVisibility(true);
    setFeedback("");
    code.blur();
    void lookup.start(value);
  });

  scanButton.addEventListener("click", () => {
    hidScanner.reset();
    void openBarcodeScanner({
      isActive: () => active,
      canReturnFocus: () => active && !section.hidden,
      returnFocusTo: scanButton,
      onBusyChange: (value) => {
        scanButton.disabled = value;
      },
      onBeforeStart: () => {
        lookup.clear();
        code.value = "";
        syncResultPanelVisibility(false);
      },
      onFeedback: (message, tone) => {
        setFeedback(message, tone);
      },
      onResult: handleScannedBarcode,
      onCancel: () => {
        setFeedback("Сканирование остановлено. Можно начать снова.");
      },
    });
  });

  copyButton.addEventListener("click", async () => {
    const value = code.value;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      if (code.value === value) setFeedback("Код скопирован.", "success");
    } catch {
      if (code.value !== value) return;
      code.focus();
      code.select();
      setFeedback("Код выделен. Скопируйте его через меню телефона или клавишами Ctrl+C.");
    }
  });

  document.addEventListener("aggregator-auth-ready", (event) => {
    if (!event.detail?.isAdmin && !event.detail?.permissions?.includes("nomenclature")) {
      active = false;
      hidScanner.reset();
      lookup.setActive(null);
      stock.setActive(null);
      lookup.clear();
      stock.clear();
      brandFlow.close();
      cancelBarcodeScanner();
      code.value = "";
      syncResultPanelVisibility(false);
    }
  });

  return {
    setActive(name, options = {}) {
      active = name === "nomenclature" && !section.hidden;
      if (!active) hidScanner.reset();
      lookup.setActive(active ? name : null);
      stock.setActive(active ? name : null, options);
      if (!active) {
        brandFlow.close();
        cancelBarcodeScanner();
      }
    },
  };
}
