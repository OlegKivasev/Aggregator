import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { parseBatterySerialSlotsInput } from "../batteries/batteries-contract.ts";

const MAX_CHECK_ITEMS = 500;
const MAX_CERTIFICATES = 50;

function fail(message = "Некорректные данные РМК."): never {
  throw new NomenclatureError(400, "invalid_rmk", message);
}

function str(v: unknown, max = 300, required = false): string {
  if (typeof v !== "string" || v.length > max || (required && !v.trim()) || /[\0-\x08\x0b\x0c\x0e-\x1f]/.test(v)) fail();
  return v.trim();
}

function flag(v: unknown): boolean {
  return typeof v === "boolean" ? v : fail();
}

function num(v: unknown, min = -1e12, max = 1e12): number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : fail();
}

function decimal(v: unknown, min: number, max: number, scale: number): number {
  const value = num(v, min, max);
  if (Number(value.toFixed(scale)) !== value) fail("Проверьте точность количества, цены или суммы.");
  return value;
}

function optId(v: unknown): string {
  return v === undefined || v === null || v === "" ? "" : parseUuid(v);
}

function entries(v: unknown, limit: number): unknown[] {
  if (!Array.isArray(v) || v.length > limit) fail("Превышено допустимое количество строк.");
  return v;
}

export function rmkInput(body: unknown) {
  const operation = (body as { operation?: unknown })?.operation;
  const fields = (...keys: string[]) => objectFields(body, ["operation", ...keys]);

  if (operation === "bootstrap") {
    const d = fields("settingId");
    return { operation: "bootstrap" as const, settingId: optId(d.settingId) };
  }

  if (operation === "catalog") {
    const d = fields("settingId", "mode", "query", "offset", "limit");
    const mode = d.mode === undefined ? "sale" : str(d.mode, 20, true);
    if (mode !== "sale" && mode !== "return") fail();
    const offset = d.offset === undefined ? 0 : num(d.offset, 0, 1_000_000);
    const limit = d.limit === undefined ? 50 : num(d.limit, 1, 100);
    if (!Number.isInteger(offset) || !Number.isInteger(limit)) fail();
    return {
      operation: "catalog" as const,
      settingId: optId(d.settingId),
      mode: mode as "sale" | "return",
      query: str(d.query ?? "", 160),
      offset,
      limit,
    };
  }

  if (operation === "scanBarcode") {
    const d = fields("settingId", "barcode");
    return {
      operation: "scanBarcode" as const,
      settingId: optId(d.settingId),
      barcode: str(d.barcode, 200, true),
    };
  }

  if (operation === "customers") {
    const d = fields("query", "buyers", "suppliers", "other", "offset", "limit");
    const offset = d.offset === undefined ? 0 : num(d.offset, 0, 1_000_000);
    const limit = d.limit === undefined ? 50 : num(d.limit, 1, 100);
    if (!Number.isInteger(offset) || !Number.isInteger(limit)) fail();
    return {
      operation: "customers" as const,
      query: str(d.query ?? "", 160),
      buyers: d.buyers === undefined ? true : flag(d.buyers),
      suppliers: d.suppliers === undefined ? false : flag(d.suppliers),
      other: d.other === undefined ? false : flag(d.other),
      offset,
      limit,
    };
  }

  if (operation === "certificates") {
    const d = fields("query", "code");
    return {
      operation: "certificates" as const,
      query: str(d.query ?? "", 160),
      code: str(d.code ?? "", 120),
    };
  }

  if (operation === "shiftChecks") {
    const d = fields("settingId", "query", "limit", "offset");
    const limit = d.limit === undefined ? 30 : num(d.limit, 1, 50);
    const offset = d.offset === undefined ? 0 : num(d.offset, 0, 100_000);
    if (!Number.isInteger(limit) || !Number.isInteger(offset)) fail();
    return {
      operation: "shiftChecks" as const,
      settingId: optId(d.settingId),
      query: str(d.query ?? "", 120),
      limit,
      offset,
    };
  }

  if (operation === "openShift" || operation === "closeShift") {
    const d = fields("settingId");
    return { operation: operation as "openShift" | "closeShift", settingId: optId(d.settingId) };
  }

  if (operation === "retailReports") {
    const d = fields("settingId", "limit");
    const limit = d.limit === undefined ? 30 : num(d.limit, 1, 50);
    if (!Number.isInteger(limit)) fail();
    return { operation: "retailReports" as const, settingId: optId(d.settingId), limit };
  }

  if (operation === "retailReportDetails") {
    const d = fields("reportId");
    return { operation: "retailReportDetails" as const, reportId: parseUuid(d.reportId) };
  }

  if (operation === "submitCheck") {
    const d = fields(
      "settingId", "mode", "cashMode", "cashAmount", "cashReceived", "cardAmount",
      "cardDestination", "acquiringTerminalId", "customerId", "sourceCheckId",
      "comment", "returnReason", "items", "certificates", "idempotencyKey",
      "batterySerials", "returnBatterySerialIds",
    );
    const mode = d.mode === undefined ? "sale" : str(d.mode, 20, true);
    if (mode !== "sale" && mode !== "return") fail();
    const cardDestination = d.cardDestination === undefined ? "Счет" : str(d.cardDestination, 30, true);
    if (!["Счет", "Озон", "Сбербанк"].includes(cardDestination)) {
      fail("Выберите корректный способ поступления оплаты картой (Счёт, Озон или Сбербанк).");
    }
    const rawItems = entries(d.items, MAX_CHECK_ITEMS);
    if (!rawItems.length) fail("Добавьте хотя бы один товар в чек.");
    const items = rawItems.map((entry) => {
      const r = objectFields(entry, [
        "productId", "qty", "price", "discountPct", "discountAmount", "sum", "certAmount",
        "priceBeforeRounding", "priceAfterRounding", "discountBeforeRounding", "discountAfterRounding",
        "discountPctBeforeRounding", "discountPctAfterRounding", "sumBeforeRounding", "sumAfterRounding",
        "qtyAtRounding",
      ]);
      return {
        productId: parseUuid(r.productId),
        qty: decimal(r.qty, 0.001, 1e6, 3),
        price: decimal(r.price, 0, 1e9, 2),
        discountPct: r.discountPct === undefined ? 0 : decimal(r.discountPct, 0, 100, 2),
        discountAmount: r.discountAmount === undefined ? 0 : decimal(r.discountAmount, 0, 1e9, 2),
        sum: decimal(r.sum, 0, 1e9, 2),
        certAmount: r.certAmount === undefined ? 0 : decimal(r.certAmount, 0, 1e9, 2),
        priceBeforeRounding: r.priceBeforeRounding === undefined ? 0 : decimal(r.priceBeforeRounding, 0, 1e9, 2),
        priceAfterRounding: r.priceAfterRounding === undefined ? 0 : decimal(r.priceAfterRounding, 0, 1e9, 2),
        discountBeforeRounding: r.discountBeforeRounding === undefined ? 0 : decimal(r.discountBeforeRounding, -1e9, 1e9, 2),
        discountAfterRounding: r.discountAfterRounding === undefined ? 0 : decimal(r.discountAfterRounding, -1e9, 1e9, 2),
        discountPctBeforeRounding: r.discountPctBeforeRounding === undefined ? 0 : decimal(r.discountPctBeforeRounding, -100, 100, 2),
        discountPctAfterRounding: r.discountPctAfterRounding === undefined ? 0 : decimal(r.discountPctAfterRounding, -100, 100, 2),
        sumBeforeRounding: r.sumBeforeRounding === undefined ? 0 : decimal(r.sumBeforeRounding, 0, 1e9, 2),
        sumAfterRounding: r.sumAfterRounding === undefined ? 0 : decimal(r.sumAfterRounding, 0, 1e9, 2),
        qtyAtRounding: r.qtyAtRounding === undefined ? 0 : decimal(r.qtyAtRounding, 0, 1e6, 3),
      };
    });
    const certificates = entries(d.certificates ?? [], MAX_CERTIFICATES).map((entry) => {
      const c = objectFields(entry, ["id", "amount"]);
      return {
        id: parseUuid(c.id),
        amount: decimal(c.amount, 0.01, 1e9, 2),
      };
    });
    const batterySerials = d.batterySerials === undefined ? undefined : parseBatterySerialSlotsInput(d.batterySerials);
    const returnBatterySerialIds = d.returnBatterySerialIds === undefined
      ? undefined
      : entries(d.returnBatterySerialIds, 200).map((id) => parseUuid(id));
    const out: {
      operation: "submitCheck";
      settingId: string;
      mode: "sale" | "return";
      cashMode: boolean;
      cashAmount: number;
      cashReceived: number;
      cardAmount: number;
      cardDestination: "Счет" | "Озон" | "Сбербанк";
      acquiringTerminalId: string;
      customerId: string;
      sourceCheckId: string;
      comment: string;
      returnReason: string;
      idempotencyKey: string;
      items: typeof items;
      certificates: typeof certificates;
      batterySerials?: ReturnType<typeof parseBatterySerialSlotsInput>;
      returnBatterySerialIds?: string[];
    } = {
      operation: "submitCheck",
      settingId: optId(d.settingId),
      mode: mode as "sale" | "return",
      cashMode: d.cashMode === undefined ? false : flag(d.cashMode),
      cashAmount: d.cashAmount === undefined ? 0 : decimal(d.cashAmount, 0, 1e9, 2),
      cashReceived: d.cashReceived === undefined ? 0 : decimal(d.cashReceived, 0, 1e9, 2),
      cardAmount: d.cardAmount === undefined ? 0 : decimal(d.cardAmount, 0, 1e9, 2),
      cardDestination: cardDestination as "Счет" | "Озон" | "Сбербанк",
      acquiringTerminalId: optId(d.acquiringTerminalId),
      customerId: optId(d.customerId),
      sourceCheckId: optId(d.sourceCheckId),
      comment: str(d.comment ?? "", 400),
      returnReason: str(d.returnReason ?? "", 400),
      idempotencyKey: d.idempotencyKey === undefined ? "" : str(d.idempotencyKey, 64),
      items,
      certificates,
    };
    if (batterySerials) out.batterySerials = batterySerials;
    if (returnBatterySerialIds) out.returnBatterySerialIds = returnBatterySerialIds;
    return out;
  }

  fail("Неизвестная операция РМК.");
}

export type RmkJob = ReturnType<typeof rmkInput> & {
  action: "rmk";
  actionId: string;
  userId: string;
  userName: string;
  isAdmin: boolean;
};

function parseStockDetails(raw: unknown) {
  const x = objectFields(raw, ["original", "replacements"]);
  const replacements = entries(x.replacements ?? [], 200).map((entry) => {
    const r = objectFields(entry, ["id", "name", "article", "quantity"]);
    return {
      ...(r.id === undefined ? {} : { id: optId(r.id) }),
      name: str(r.name ?? "", 500),
      article: str(r.article ?? "", 150),
      quantity: num(r.quantity, -1e9, 1e9),
    };
  });
  return { original: num(x.original, -1e9, 1e9), replacements };
}

function parseCatalogItem(entry: unknown) {
  const x = objectFields(entry, [
    "id", "code", "article", "name", "unitId", "unitName",
    "cashPrice", "cardPrice", "noMarkup", "quantity", "stockDetails", "stockColor", "barcodes", "isBattery",
  ]);
  return {
    id: parseUuid(x.id),
    code: str(x.code ?? "", 60),
    article: str(x.article ?? "", 150),
    name: str(x.name, 500),
    unitId: optId(x.unitId),
    unitName: str(x.unitName ?? "шт", 60),
    cashPrice: num(x.cashPrice, 0, 1e9),
    cardPrice: num(x.cardPrice, 0, 1e9),
    noMarkup: flag(x.noMarkup),
    quantity: num(x.quantity, -1e9, 1e9),
    stockDetails: parseStockDetails(x.stockDetails),
    stockColor: str(x.stockColor ?? "", 30),
    barcodes: entries(x.barcodes ?? [], 30).map((b) => str(b, 200)),
    ...(x.isBattery === undefined ? {} : { isBattery: flag(x.isBattery) }),
  };
}

function parseShift(raw: unknown) {
  if (raw === null || raw === undefined) return null;
  const x = objectFields(raw, [
    "isOpen", "isOver24h", "shiftId", "shiftNumber", "statusDate",
    "retailReportId", "retailReportNumber", "cashInKkm", "mainCashBalance",
    "checksCount", "salesTotal", "cashTotal", "cardTotal", "returnsCount", "returnsTotal",
  ]);
  return {
    isOpen: flag(x.isOpen),
    isOver24h: flag(x.isOver24h),
    shiftId: optId(x.shiftId),
    shiftNumber: str(x.shiftNumber ?? "", 50),
    statusDate: str(x.statusDate ?? "", 30),
    retailReportId: optId(x.retailReportId),
    retailReportNumber: str(x.retailReportNumber ?? "", 50),
    cashInKkm: num(x.cashInKkm, -1e12, 1e12),
    mainCashBalance: num(x.mainCashBalance, -1e12, 1e12),
    checksCount: num(x.checksCount, 0, 1e6),
    salesTotal: num(x.salesTotal, -1e12, 1e12),
    cashTotal: num(x.cashTotal, -1e12, 1e12),
    cardTotal: num(x.cardTotal, -1e12, 1e12),
    returnsCount: num(x.returnsCount, 0, 1e6),
    returnsTotal: num(x.returnsTotal, -1e12, 1e12),
  };
}

function parseRetailReportDetail(raw: unknown) {
  if (raw === null || raw === undefined) return null;
  const x = objectFields(raw, [
    "id", "number", "date", "posted", "shiftStatus",
    "organizationName", "cashDeskName", "warehouseName", "responsibleName",
    "openedAt", "closedAt", "total", "cashTotal", "cardTotal", "returnsTotal", "items",
  ]);
  return {
    id: parseUuid(x.id),
    number: str(x.number ?? "", 50),
    date: str(x.date ?? "", 30),
    posted: flag(x.posted),
    shiftStatus: str(x.shiftStatus ?? "", 60),
    organizationName: str(x.organizationName ?? "", 300),
    cashDeskName: str(x.cashDeskName ?? "", 300),
    warehouseName: str(x.warehouseName ?? "", 300),
    responsibleName: str(x.responsibleName ?? "", 300),
    openedAt: str(x.openedAt ?? "", 30),
    closedAt: str(x.closedAt ?? "", 30),
    total: num(x.total, -1e12, 1e12),
    cashTotal: num(x.cashTotal, -1e12, 1e12),
    cardTotal: num(x.cardTotal, -1e12, 1e12),
    returnsTotal: num(x.returnsTotal, -1e12, 1e12),
    items: entries(x.items ?? [], 5000).map((entry) => {
      const r = objectFields(entry, [
        "line", "productId", "code", "article", "name", "unitName",
        "qty", "price", "discountAmount", "sum", "isReturn",
      ]);
      return {
        line: num(r.line, 1, 100_000),
        productId: optId(r.productId),
        code: str(r.code ?? "", 60),
        article: str(r.article ?? "", 150),
        name: str(r.name ?? "", 500),
        unitName: str(r.unitName ?? "шт", 60),
        qty: num(r.qty, -1e9, 1e9),
        price: num(r.price, 0, 1e9),
        discountAmount: num(r.discountAmount, -1e9, 1e9),
        sum: num(r.sum, -1e12, 1e12),
        isReturn: flag(r.isReturn),
      };
    }),
  };
}

export function rmkResult(raw: unknown) {
  const rec = raw as { view?: unknown; operation?: unknown; error?: unknown };
  if (!rec || typeof rec !== "object" || rec.view !== "rmk") fail("Некорректный ответ РМК из 1С.");
  const op = str(rec.operation, 40, true);
  if (rec.error !== undefined && rec.error !== "") {
    return { view: "rmk" as const, operation: op, error: str(rec.error, 2000, true) };
  }

  if (op === "bootstrap") {
    const d = objectFields(raw, ["view", "operation", "settings", "activeSettingId", "pricing", "shift", "warning"]);
    const settings = entries(d.settings ?? [], 100).map((entry) => {
      const s = objectFields(entry, [
        "id", "name", "workplaceName", "cashDeskId", "cashDeskName",
        "organizationId", "organizationName", "warehouseId", "warehouseName",
        "currencyName", "useMainCash", "mainCashName", "autoCardReceipt",
        "cardBankAccountName", "acquiringTerminals",
      ]);
      return {
        id: parseUuid(s.id),
        name: str(s.name, 300),
        workplaceName: str(s.workplaceName ?? "", 300),
        cashDeskId: optId(s.cashDeskId),
        cashDeskName: str(s.cashDeskName ?? "", 300),
        organizationId: optId(s.organizationId),
        organizationName: str(s.organizationName ?? "", 300),
        warehouseId: optId(s.warehouseId),
        warehouseName: str(s.warehouseName ?? "", 300),
        currencyName: str(s.currencyName ?? "руб.", 40),
        useMainCash: flag(s.useMainCash),
        mainCashName: str(s.mainCashName ?? "", 300),
        autoCardReceipt: flag(s.autoCardReceipt),
        cardBankAccountName: str(s.cardBankAccountName ?? "", 300),
        acquiringTerminals: entries(s.acquiringTerminals ?? [], 50).map((t) => {
          const term = objectFields(t, ["id", "name", "withoutEquipment"]);
          return {
            id: parseUuid(term.id),
            name: str(term.name, 300),
            withoutEquipment: flag(term.withoutEquipment),
          };
        }),
      };
    });
    const p = objectFields(d.pricing, [
      "cashPriceTypeId", "cardPriceTypeId", "noMarkupPriceTypeId", "noMarkupProductIds",
      "cashIncludesVat", "cardIncludesVat", "maxCashDiscountPct", "maxCardDiscountPct",
    ]);
    return {
      view: "rmk" as const,
      operation: "bootstrap" as const,
      settings,
      activeSettingId: optId(d.activeSettingId),
      pricing: {
        cashPriceTypeId: optId(p.cashPriceTypeId),
        cardPriceTypeId: optId(p.cardPriceTypeId),
        noMarkupPriceTypeId: optId(p.noMarkupPriceTypeId),
        noMarkupProductIds: entries(p.noMarkupProductIds ?? [], 10_000).map((id) => parseUuid(id)),
        cashIncludesVat: flag(p.cashIncludesVat),
        cardIncludesVat: flag(p.cardIncludesVat),
        maxCashDiscountPct: num(p.maxCashDiscountPct, 0, 100),
        maxCardDiscountPct: num(p.maxCardDiscountPct, 0, 100),
      },
      shift: parseShift(d.shift),
      warning: str(d.warning ?? "", 1000),
    };
  }

  if (op === "catalog") {
    const d = objectFields(raw, ["view", "operation", "items", "hasMore"]);
    return {
      view: "rmk" as const,
      operation: "catalog" as const,
      items: entries(d.items ?? [], 100).map(parseCatalogItem),
      hasMore: flag(d.hasMore),
    };
  }

  if (op === "scanBarcode") {
    const d = objectFields(raw, ["view", "operation", "items"]);
    return {
      view: "rmk" as const,
      operation: "scanBarcode" as const,
      items: entries(d.items ?? [], 30).map(parseCatalogItem),
    };
  }

  if (op === "customers") {
    const d = objectFields(raw, ["view", "operation", "items", "hasMore"]);
    return {
      view: "rmk" as const,
      operation: "customers" as const,
      items: entries(d.items ?? [], 100).map((entry) => {
        const c = objectFields(entry, ["id", "name", "mainContact", "debt", "kindLabel", "isLegal"]);
        return {
          id: parseUuid(c.id),
          name: str(c.name, 500),
          mainContact: str(c.mainContact ?? "", 300),
          debt: num(c.debt, -1e12, 1e12),
          kindLabel: str(c.kindLabel ?? "", 120),
          isLegal: flag(c.isLegal),
        };
      }),
      hasMore: flag(d.hasMore),
    };
  }

  if (op === "certificates") {
    const d = objectFields(raw, ["view", "operation", "items", "notFound"]);
    return {
      view: "rmk" as const,
      operation: "certificates" as const,
      notFound: flag(d.notFound),
      items: entries(d.items ?? [], 500).map((entry) => {
        const c = objectFields(entry, [
          "id", "code", "contactName", "contactPhone", "availableAmount",
          "totalAmount", "status", "expiresAt", "isPerpetual",
        ]);
        return {
          id: parseUuid(c.id),
          code: str(c.code, 120),
          contactName: str(c.contactName ?? "", 200),
          contactPhone: str(c.contactPhone ?? "", 80),
          availableAmount: num(c.availableAmount, 0, 1e9),
          totalAmount: num(c.totalAmount, 0, 1e9),
          status: str(c.status, 30),
          expiresAt: str(c.expiresAt ?? "", 30),
          isPerpetual: flag(c.isPerpetual),
        };
      }),
    };
  }

  if (op === "shiftChecks") {
    const d = objectFields(raw, ["view", "operation", "checks", "hasMore"]);
    return {
      view: "rmk" as const,
      operation: "shiftChecks" as const,
      hasMore: d.hasMore === undefined ? false : flag(d.hasMore),
      checks: entries(d.checks ?? [], 60).map((entry) => {
        const ch = objectFields(entry, [
          "id", "number", "date", "total", "cashAmount", "cardAmount",
          "cashMode", "customerId", "customerName", "cashierName", "comment", "items", "matchedProductIds",
        ]);
        return {
          id: parseUuid(ch.id),
          number: str(ch.number ?? "", 50),
          date: str(ch.date ?? "", 30),
          total: num(ch.total, -1e12, 1e12),
          cashAmount: num(ch.cashAmount, 0, 1e12),
          cardAmount: num(ch.cardAmount, 0, 1e12),
          cashMode: flag(ch.cashMode),
          customerId: optId(ch.customerId),
          customerName: str(ch.customerName ?? "", 400),
          cashierName: str(ch.cashierName ?? "", 300),
          comment: str(ch.comment ?? "", 500),
          matchedProductIds: ch.matchedProductIds === undefined
            ? []
            : entries(ch.matchedProductIds, 500).map((id) => optId(id)).filter(Boolean),
          items: entries(ch.items ?? [], 500).map((item) => {
            const it = objectFields(item, [
              "productId", "code", "article", "name", "unitId", "unitName",
              "qty", "returnedQty", "availableReturnQty", "price", "discountAmount",
              "discountPct", "sum", "certAmount", "linkKey",
            ]);
            return {
              productId: optId(it.productId),
              code: str(it.code ?? "", 60),
              article: str(it.article ?? "", 150),
              name: str(it.name ?? "", 500),
              unitId: optId(it.unitId),
              unitName: str(it.unitName ?? "шт", 60),
              qty: num(it.qty, 0, 1e9),
              returnedQty: num(it.returnedQty, 0, 1e9),
              availableReturnQty: num(it.availableReturnQty, 0, 1e9),
              price: num(it.price, 0, 1e9),
              discountAmount: num(it.discountAmount, -1e9, 1e9),
              discountPct: num(it.discountPct, -100, 100),
              sum: num(it.sum, -1e12, 1e12),
              certAmount: num(it.certAmount, 0, 1e9),
              linkKey: num(it.linkKey, 0, 100_000),
            };
          }),
        };
      }),
    };
  }

  if (op === "openShift") {
    const d = objectFields(raw, ["view", "operation", "shift", "message"]);
    return {
      view: "rmk" as const,
      operation: "openShift" as const,
      shift: parseShift(d.shift),
      message: str(d.message ?? "", 500),
    };
  }

  if (op === "closeShift") {
    const d = objectFields(raw, ["view", "operation", "shift", "report", "message"]);
    return {
      view: "rmk" as const,
      operation: "closeShift" as const,
      shift: parseShift(d.shift),
      report: parseRetailReportDetail(d.report),
      message: str(d.message ?? "", 500),
    };
  }

  if (op === "retailReports") {
    const d = objectFields(raw, ["view", "operation", "reports"]);
    return {
      view: "rmk" as const,
      operation: "retailReports" as const,
      reports: entries(d.reports ?? [], 60).map((entry) => {
        const r = objectFields(entry, [
          "id", "number", "date", "posted", "shiftStatus", "total", "cashTotal",
          "cardTotal", "returnsTotal", "rowsCount", "openedAt", "closedAt", "responsibleName",
        ]);
        return {
          id: parseUuid(r.id),
          number: str(r.number ?? "", 50),
          date: str(r.date ?? "", 30),
          posted: flag(r.posted),
          shiftStatus: str(r.shiftStatus ?? "", 60),
          total: num(r.total, -1e12, 1e12),
          cashTotal: num(r.cashTotal, -1e12, 1e12),
          cardTotal: num(r.cardTotal, -1e12, 1e12),
          returnsTotal: num(r.returnsTotal, -1e12, 1e12),
          rowsCount: num(r.rowsCount, 0, 1e6),
          openedAt: str(r.openedAt ?? "", 30),
          closedAt: str(r.closedAt ?? "", 30),
          responsibleName: str(r.responsibleName ?? "", 300),
        };
      }),
    };
  }

  if (op === "retailReportDetails") {
    const d = objectFields(raw, ["view", "operation", "report"]);
    return {
      view: "rmk" as const,
      operation: "retailReportDetails" as const,
      report: parseRetailReportDetail(d.report),
    };
  }

  if (op === "submitCheck") {
    const d = objectFields(raw, [
      "view", "operation", "checkId", "checkNumber", "total",
      "duplicate", "postSaleStock", "shift", "transferWarning",
    ]);
    return {
      view: "rmk" as const,
      operation: "submitCheck" as const,
      checkId: optId(d.checkId),
      checkNumber: str(d.checkNumber ?? "", 50),
      total: num(d.total, -1e12, 1e12),
      duplicate: flag(d.duplicate),
      postSaleStock: entries(d.postSaleStock ?? [], 500).map((entry) => {
        const s = objectFields(entry, ["productId", "name", "article", "soldQty", "availableQty", "stockColor"]);
        return {
          productId: parseUuid(s.productId),
          name: str(s.name ?? "", 500),
          article: str(s.article ?? "", 150),
          soldQty: num(s.soldQty, 0, 1e9),
          availableQty: num(s.availableQty, -1e9, 1e9),
          stockColor: str(s.stockColor ?? "", 30),
        };
      }),
      shift: parseShift(d.shift),
      transferWarning: str(d.transferWarning ?? "", 1000),
    };
  }

  fail("Неизвестный ответ РМК из 1С.");
}
