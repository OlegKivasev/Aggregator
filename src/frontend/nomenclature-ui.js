import { cancelBarcodeScanner, openBarcodeScanner } from "./barcode-scanner.js?v=flow-scan-4";
import { createHidBarcodeScanner } from "./hid-barcode-scanner.js?v=hid-scan-3";
import { consumeProductCardHidScan, isProductCardHidScanArmed, isProductCardIdleDialog } from "./product-card.js?v=dw-2";
import { bootstrapNomenclatureLookup, bootstrapNomenclatureSettings } from "./nomenclature-lookup-ui.js?v=hid-scan-1";
import { bootstrapNomenclatureStock } from "./nomenclature-stock-ui.js?v=dw-split-7";
import { bootstrapNomenclatureBrandFlow } from "./nomenclature-brand-flow.js?v=flow-scan-4";

export function bootstrapNomenclature({ productPricing } = {}) {
  const lookup = bootstrapNomenclatureLookup();
  const stock = bootstrapNomenclatureStock({ productPricing });
  bootstrapNomenclatureSettings();
  const section = document.querySelector("#nomenclature-function");
  const scanButton = document.querySelector("#nomenclature-scan");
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

  const handleScannedBarcode = (barcode) => {
    if (brandFlow.isOpen()) {
      brandFlow.handleBarcode(barcode);
      return;
    }
    if (consumeProductCardHidScan(barcode)) return;
    code.value = barcode;
    resultPanel.hidden = false;
    setFeedback("");
    void lookup.start(barcode);
  };

  const hidScanner = createHidBarcodeScanner({
    isActive: () => (active && !section.hidden) || isProductCardHidScanArmed() || brandFlow.isOpen(),
    searchInput,
    canScanWhenDialogOpen: (dialogEl) => isProductCardIdleDialog(dialogEl) || (brandFlow.isOpen() && dialogEl?.id === "nomenclature-preview"),
    onCancelSearchInput: (previousValue) => stock.restoreSearchAfterScan(previousValue),
    onScan: handleScannedBarcode,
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
        resultPanel.hidden = true;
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
      resultPanel.hidden = true;
    }
  });

  return {
    setActive(name) {
      active = name === "nomenclature" && !section.hidden;
      if (!active) hidScanner.reset();
      lookup.setActive(active ? name : null);
      stock.setActive(active ? name : null);
      if (!active) {
        brandFlow.close();
        cancelBarcodeScanner();
      }
    },
  };
}
