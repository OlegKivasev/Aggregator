import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";

const MAX_INVENTORY_ROWS = 15_000;

function fail(message = "Некорректные данные инвентаризации."): never {
  throw new NomenclatureError(400, "invalid_inventory", message);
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

function isoDate(v: unknown, time = false): string {
  const s = str(v, time ? 19 : 10, true);
  const d = new Date(s + (time ? "Z" : "T00:00:00Z"));
  if (s < "0001" || !Number.isFinite(+d) || d.toISOString().slice(0, time ? 19 : 10) !== s) fail("Проверьте дату.");
  return s;
}

function optIsoDate(v: unknown, time = false): string {
  if (v === undefined || v === null || v === "") return "";
  return isoDate(v, time);
}

function optId(v: unknown): string {
  return v === undefined || v === null || v === "" ? "" : parseUuid(v);
}

function entries(v: unknown, limit: number): unknown[] {
  if (!Array.isArray(v) || v.length > limit) fail("Превышено допустимое число строк.");
  return v;
}

function uuidArray(v: unknown, limit: number): string[] {
  if (v === undefined || v === null) return [];
  return [...new Set(entries(v, limit).map((item) => parseUuid(item)))];
}

function parseRefItems(raw: unknown, limit = 100) {
  return entries(raw ?? [], limit).map((entry) => {
    const x = objectFields(entry, ["id", "name"]);
    return { id: parseUuid(x.id), name: str(x.name, 500, true) };
  });
}

function parseInventoryRowResult(entry: unknown) {
  const x = objectFields(entry, [
    "line", "origIndex", "productId", "name", "article", "barcode", "barcodes",
    "unitId", "unitName", "characteristicId", "batchId", "series", "linkKey", "cellId",
    "agreed", "qty", "qtyAccounting", "activeOrdersQty", "expenseAfterQty", "soldOrActive",
    "currentStock", "needsRefresh", "price", "sum", "sumAccounting",
  ]);
  const barcodes = x.barcodes === undefined
    ? []
    : entries(x.barcodes, 30).map((b) => str(b, 120));
  return {
    line: num(x.line, 1, 100_000),
    origIndex: x.origIndex === undefined ? 0 : num(x.origIndex, 0, 100_000),
    productId: optId(x.productId),
    name: str(x.name, 500),
    article: str(x.article ?? "", 200),
    barcode: str(x.barcode ?? "", 120),
    barcodes,
    unitId: optId(x.unitId),
    unitName: str(x.unitName ?? "", 100),
    characteristicId: optId(x.characteristicId),
    batchId: optId(x.batchId),
    series: str(x.series ?? "", 150),
    linkKey: x.linkKey === undefined ? 0 : num(x.linkKey, 0, 100_000),
    cellId: optId(x.cellId),
    agreed: flag(x.agreed),
    qty: num(x.qty, 0, 1e9),
    qtyAccounting: num(x.qtyAccounting, -1e9, 1e9),
    activeOrdersQty: num(x.activeOrdersQty, 0, 1e9),
    expenseAfterQty: num(x.expenseAfterQty, 0, 1e9),
    soldOrActive: flag(x.soldOrActive),
    currentStock: num(x.currentStock, -1e9, 1e9),
    needsRefresh: flag(x.needsRefresh),
    price: num(x.price, 0, 1e12),
    sum: num(x.sum, -1e12, 1e12),
    sumAccounting: num(x.sumAccounting, -1e12, 1e12),
  };
}

export function inventoryInput(body: unknown) {
  const operation = (body as { operation?: unknown })?.operation;
  const fields = (...keys: string[]) => objectFields(body, ["operation", ...keys]);

  if (operation === "list") {
    const d = fields("query", "from", "to", "offset", "warehouse", "organization", "deviations", "tail");
    const offset = d.offset === undefined ? 0 : num(d.offset, 0, 1_000_000);
    if (!Number.isInteger(offset)) fail();
    const deviations = str(d.deviations ?? "", 20);
    if (!["", "any", "none", "surplus", "shortage"].includes(deviations)) fail();
    return {
      operation,
      query: str(d.query ?? "", 120),
      from: optIsoDate(d.from),
      to: optIsoDate(d.to),
      offset,
      warehouse: str(d.warehouse ?? "", 200),
      organization: str(d.organization ?? "", 200),
      deviations,
      ...(d.tail === undefined ? {} : { tail: flag(d.tail) }),
    };
  }

  if (operation === "get") {
    const d = fields("documentId");
    return { operation, documentId: optId(d.documentId) };
  }

  if (operation === "relatedDocs") {
    const d = fields("documentId");
    return { operation, documentId: parseUuid(d.documentId) };
  }

  if (operation === "batchAction") {
    const d = fields("command", "documentIds");
    const command = str(d.command, 30, true);
    if (command !== "toggleDeletionMark") fail();
    const documentIds = uuidArray(d.documentIds, 50);
    if (!documentIds.length) fail("Выберите хотя бы один документ инвентаризации.");
    return { operation, command: command as "toggleDeletionMark", documentIds };
  }

  if (operation === "lookup") {
    const d = fields("field", "query", "warehouseId");
    const field = str(d.field, 30, true);
    const allowed = [
      "warehouseId", "organizationId", "cellId", "groupId", "categoryId",
      "brandId", "commissionId", "signatureId", "priceTypeId", "productId",
    ];
    if (!allowed.includes(field)) fail();
    return {
      operation,
      field,
      query: str(d.query ?? "", 120),
      warehouseId: optId(d.warehouseId),
    };
  }

  if (operation === "fill") {
    const d = fields("warehouseId", "organizationId", "cellId", "date", "endOfDay", "groupIds", "categoryIds", "brandIds", "productIds");
    return {
      operation,
      warehouseId: parseUuid(d.warehouseId),
      organizationId: parseUuid(d.organizationId),
      cellId: optId(d.cellId),
      date: isoDate(d.date, true),
      endOfDay: d.endOfDay === undefined ? false : flag(d.endOfDay),
      groupIds: uuidArray(d.groupIds, 200),
      categoryIds: uuidArray(d.categoryIds, 200),
      brandIds: uuidArray(d.brandIds, 200),
      productIds: uuidArray(d.productIds, 500),
    };
  }

  if (operation === "updateAccounting") {
    const d = fields("mode", "warehouseId", "organizationId", "cellId", "date", "rows");
    const mode = str(d.mode ?? "current", 20, true);
    if (mode !== "current" && mode !== "docDate") fail();
    const rows = entries(d.rows, MAX_INVENTORY_ROWS).map((entry) => {
      const r = objectFields(entry, ["productId", "characteristicId", "batchId", "unitId"]);
      return {
        productId: parseUuid(r.productId),
        characteristicId: optId(r.characteristicId),
        batchId: optId(r.batchId),
        unitId: optId(r.unitId),
      };
    });
    return {
      operation,
      mode: mode as "current" | "docDate",
      warehouseId: parseUuid(d.warehouseId),
      organizationId: parseUuid(d.organizationId),
      cellId: optId(d.cellId),
      date: isoDate(d.date, true),
      rows,
    };
  }

  if (operation === "pricesByType") {
    const d = fields("priceTypeId", "date", "productIds");
    return {
      operation,
      priceTypeId: parseUuid(d.priceTypeId),
      date: isoDate(d.date, true),
      productIds: uuidArray(d.productIds, MAX_INVENTORY_ROWS),
    };
  }

  if (operation === "scanBarcode") {
    const d = fields("barcode", "warehouseId", "organizationId", "cellId", "date");
    return {
      operation,
      barcode: str(d.barcode, 128, true),
      warehouseId: optId(d.warehouseId),
      organizationId: optId(d.organizationId),
      cellId: optId(d.cellId),
      date: optIsoDate(d.date, true),
    };
  }

  if (operation === "refreshMetrics") {
    const d = fields("warehouseId", "organizationId", "cellId", "date", "rows");
    const rows = entries(d.rows, MAX_INVENTORY_ROWS).map((entry) => {
      const r = objectFields(entry, ["productId", "characteristicId", "batchId", "unitId"]);
      return {
        productId: parseUuid(r.productId),
        characteristicId: optId(r.characteristicId),
        batchId: optId(r.batchId),
        unitId: optId(r.unitId),
      };
    });
    return {
      operation,
      warehouseId: optId(d.warehouseId),
      organizationId: optId(d.organizationId),
      cellId: optId(d.cellId),
      date: isoDate(d.date, true),
      rows,
    };
  }

  if (operation === "save") {
    const d = fields(
      "documentId", "version", "date", "warehouseId", "cellId", "organizationId",
      "comment", "endDate", "basisNumber", "basisDate",
      "commissionId", "signMol1Id", "signMol2Id", "signInspectorId", "rows",
    );
    const documentId = optId(d.documentId);
    const rows = entries(d.rows, MAX_INVENTORY_ROWS).map((entry) => {
      const r = objectFields(entry, [
        "productId", "unitId", "characteristicId", "batchId", "cellId",
        "series", "linkKey", "agreed", "qty", "qtyAccounting", "price", "sum", "sumAccounting",
      ]);
      return {
        productId: parseUuid(r.productId),
        unitId: optId(r.unitId),
        characteristicId: optId(r.characteristicId),
        batchId: optId(r.batchId),
        cellId: optId(r.cellId),
        series: str(r.series ?? "", 150),
        linkKey: r.linkKey === undefined ? 0 : Math.trunc(num(r.linkKey, 0, 100_000)),
        agreed: r.agreed === undefined ? false : flag(r.agreed),
        qty: decimal(r.qty, 0, 1e9, 3),
        qtyAccounting: decimal(r.qtyAccounting, -1e9, 1e9, 3),
        price: decimal(r.price, 0, 1e12, 2),
        sum: decimal(r.sum, -1e12, 1e12, 2),
        sumAccounting: decimal(r.sumAccounting, -1e12, 1e12, 2),
      };
    });
    return {
      operation,
      documentId,
      version: str(d.version ?? "", 120, !!documentId),
      date: isoDate(d.date, true),
      warehouseId: parseUuid(d.warehouseId),
      cellId: optId(d.cellId),
      organizationId: parseUuid(d.organizationId),
      comment: str(d.comment ?? "", 2000),
      endDate: optIsoDate(d.endDate, true),
      basisNumber: str(d.basisNumber ?? "", 80),
      basisDate: optIsoDate(d.basisDate, true),
      commissionId: optId(d.commissionId),
      signMol1Id: optId(d.signMol1Id),
      signMol2Id: optId(d.signMol2Id),
      signInspectorId: optId(d.signInspectorId),
      rows,
    };
  }

  return fail("Неизвестная операция инвентаризации.");
}

export type InventoryJob = {
  action: "inventory";
  actionId: string;
  userId: string;
  userName: string;
} & ReturnType<typeof inventoryInput>;

export function inventoryResult(value: unknown) {
  const data = objectFields(value, [
    "view", "operation", "error", "items", "hasMore", "defaults",
    "documentId", "version", "document", "number", "date", "rowsCount",
    "rows", "barcode", "scannedQty", "matches", "updated", "errors",
  ]);
  const operation = str(data.operation, 30, true);
  const base = { view: "inventory" as const, operation };
  if (data.error) return { ...base, error: str(data.error, 1500, true) };

  if (operation === "list") {
    const defs = data.defaults === undefined ? undefined : (() => {
      const df = objectFields(data.defaults, [
        "warehouseId", "warehouse", "organizationId", "organization", "useCells",
        "priceTypes", "warehouses", "organizations",
      ]);
      return {
        warehouseId: optId(df.warehouseId),
        warehouse: str(df.warehouse ?? "", 300),
        organizationId: optId(df.organizationId),
        organization: str(df.organization ?? "", 300),
        useCells: flag(df.useCells),
        priceTypes: parseRefItems(df.priceTypes, 100),
        warehouses: parseRefItems(df.warehouses, 100),
        organizations: parseRefItems(df.organizations, 100),
      };
    })();
    const items = entries(data.items ?? [], 50).map((entry) => {
      const x = objectFields(entry, [
        "id", "date", "number", "warehouse", "cell", "organization", "comment", "author",
        "deletionMark", "rowsCount", "surplus", "shortage", "qty", "qtyAccounting",
        "sum", "sumAccounting", "deviationStatus",
      ]);
      const deviationStatus = str(x.deviationStatus ?? "none", 20);
      if (!["none", "surplus", "shortage", "both"].includes(deviationStatus)) fail();
      return {
        id: parseUuid(x.id),
        date: isoDate(x.date, true),
        number: str(x.number ?? "", 60),
        warehouse: str(x.warehouse ?? "", 300),
        cell: str(x.cell ?? "", 200),
        organization: str(x.organization ?? "", 300),
        comment: str(x.comment ?? "", 500),
        author: str(x.author ?? "", 200),
        deletionMark: flag(x.deletionMark),
        rowsCount: num(x.rowsCount, 0, 1_000_000),
        surplus: num(x.surplus, 0, 1e9),
        shortage: num(x.shortage, 0, 1e9),
        qty: num(x.qty, 0, 1e9),
        qtyAccounting: num(x.qtyAccounting, -1e9, 1e9),
        sum: num(x.sum, -1e12, 1e12),
        sumAccounting: num(x.sumAccounting, -1e12, 1e12),
        deviationStatus: deviationStatus as "none" | "surplus" | "shortage" | "both",
      };
    });
    return { ...base, hasMore: flag(data.hasMore), ...(defs ? { defaults: defs } : {}), items };
  }

  if (operation === "get") {
    const doc = objectFields(data.document, [
      "id", "version", "number", "date", "deletionMark",
      "warehouseId", "warehouse", "cellId", "cell", "organizationId", "organization",
      "comment", "author", "endDate", "basisNumber", "basisDate",
      "commissionId", "commission", "signMol1Id", "signMol1", "signMol2Id", "signMol2",
      "signInspectorId", "signInspector", "useCells", "priceTypes", "rows",
    ]);
    return {
      ...base,
      documentId: optId(data.documentId),
      version: str(data.version ?? "", 120),
      document: {
        id: optId(doc.id),
        version: str(doc.version ?? "", 120),
        number: str(doc.number ?? "", 60),
        date: isoDate(doc.date, true),
        deletionMark: flag(doc.deletionMark),
        warehouseId: optId(doc.warehouseId),
        warehouse: str(doc.warehouse ?? "", 300),
        cellId: optId(doc.cellId),
        cell: str(doc.cell ?? "", 200),
        organizationId: optId(doc.organizationId),
        organization: str(doc.organization ?? "", 300),
        comment: str(doc.comment ?? "", 2000),
        author: str(doc.author ?? "", 200),
        endDate: optIsoDate(doc.endDate, true),
        basisNumber: str(doc.basisNumber ?? "", 80),
        basisDate: optIsoDate(doc.basisDate, true),
        commissionId: optId(doc.commissionId),
        commission: str(doc.commission ?? "", 300),
        signMol1Id: optId(doc.signMol1Id),
        signMol1: str(doc.signMol1 ?? "", 300),
        signMol2Id: optId(doc.signMol2Id),
        signMol2: str(doc.signMol2 ?? "", 300),
        signInspectorId: optId(doc.signInspectorId),
        signInspector: str(doc.signInspector ?? "", 300),
        useCells: flag(doc.useCells),
        priceTypes: parseRefItems(doc.priceTypes, 100),
        rows: entries(doc.rows ?? [], MAX_INVENTORY_ROWS).map(parseInventoryRowResult),
      },
    };
  }

  if (operation === "save") {
    return {
      ...base,
      documentId: parseUuid(data.documentId),
      version: str(data.version, 120, true),
      number: str(data.number ?? "", 60),
      date: isoDate(data.date, true),
      rowsCount: num(data.rowsCount, 0, MAX_INVENTORY_ROWS),
    };
  }

  if (operation === "fill") {
    return {
      ...base,
      rows: entries(data.rows ?? [], MAX_INVENTORY_ROWS).map(parseInventoryRowResult),
    };
  }

  if (operation === "updateAccounting") {
    const items = entries(data.items ?? [], MAX_INVENTORY_ROWS).map((entry) => {
      const x = objectFields(entry, [
        "index", "qtyAccounting", "sumAccounting", "activeOrdersQty",
        "expenseAfterQty", "soldOrActive", "currentStock", "needsRefresh",
      ]);
      return {
        index: num(x.index, 0, MAX_INVENTORY_ROWS),
        qtyAccounting: num(x.qtyAccounting, -1e9, 1e9),
        sumAccounting: num(x.sumAccounting, -1e12, 1e12),
        activeOrdersQty: num(x.activeOrdersQty, 0, 1e9),
        expenseAfterQty: num(x.expenseAfterQty, 0, 1e9),
        soldOrActive: flag(x.soldOrActive),
        currentStock: num(x.currentStock, -1e9, 1e9),
        needsRefresh: flag(x.needsRefresh),
      };
    });
    return { ...base, items };
  }

  if (operation === "pricesByType") {
    const items = entries(data.items ?? [], MAX_INVENTORY_ROWS).map((entry) => {
      const x = objectFields(entry, ["productId", "price"]);
      return { productId: parseUuid(x.productId), price: num(x.price, 0, 1e12) };
    });
    return { ...base, items };
  }

  if (operation === "scanBarcode") {
    const matches = entries(data.matches ?? [], 30).map((entry) => {
      const x = objectFields(entry, [
        "productId", "name", "article", "barcode", "barcodes",
        "unitId", "unitName", "activeOrdersQty", "expenseAfterQty", "soldOrActive", "currentStock",
        "metricsPending",
      ]);
      return {
        productId: parseUuid(x.productId),
        name: str(x.name, 500, true),
        article: str(x.article ?? "", 200),
        barcode: str(x.barcode ?? "", 120),
        barcodes: entries(x.barcodes ?? [], 30).map((b) => str(b, 120)),
        unitId: optId(x.unitId),
        unitName: str(x.unitName ?? "", 100),
        activeOrdersQty: num(x.activeOrdersQty, 0, 1e9),
        expenseAfterQty: num(x.expenseAfterQty, 0, 1e9),
        soldOrActive: flag(x.soldOrActive),
        currentStock: num(x.currentStock, -1e9, 1e9),
        ...(x.metricsPending === undefined ? {} : { metricsPending: flag(x.metricsPending) }),
      };
    });
    return {
      ...base,
      barcode: str(data.barcode ?? "", 128),
      scannedQty: num(data.scannedQty ?? 1, 0.001, 1e6),
      matches,
    };
  }

  if (operation === "refreshMetrics") {
    const items = entries(data.items ?? [], MAX_INVENTORY_ROWS).map((entry) => {
      const x = objectFields(entry, [
        "index", "article", "barcode", "barcodes",
        "activeOrdersQty", "expenseAfterQty", "soldOrActive", "currentStock",
      ]);
      return {
        index: num(x.index, 0, MAX_INVENTORY_ROWS),
        article: str(x.article ?? "", 200),
        barcode: str(x.barcode ?? "", 120),
        barcodes: entries(x.barcodes ?? [], 30).map((b) => str(b, 120)),
        activeOrdersQty: num(x.activeOrdersQty, 0, 1e9),
        expenseAfterQty: num(x.expenseAfterQty, 0, 1e9),
        soldOrActive: flag(x.soldOrActive),
        currentStock: num(x.currentStock, -1e9, 1e9),
      };
    });
    return { ...base, items };
  }

  if (operation === "lookup") {
    const items = entries(data.items ?? [], 200).map((entry) => {
      const x = objectFields(entry, ["id", "name", "article", "unitId", "unitName", "stock"]);
      return {
        id: parseUuid(x.id),
        name: str(x.name, 500, true),
        ...(x.article === undefined ? {} : { article: str(x.article, 200) }),
        ...(x.unitId === undefined ? {} : { unitId: optId(x.unitId) }),
        ...(x.unitName === undefined ? {} : { unitName: str(x.unitName, 100) }),
        ...(x.stock === undefined ? {} : { stock: num(x.stock, -1e9, 1e9) }),
      };
    });
    return { ...base, items };
  }

  if (operation === "batchAction") {
    const updated = entries(data.updated ?? [], 50).map((entry) => {
      const x = objectFields(entry, ["id", "deletionMark"]);
      return { id: parseUuid(x.id), deletionMark: flag(x.deletionMark) };
    });
    const errors = entries(data.errors ?? [], 50).map((entry) => {
      const x = objectFields(entry, ["id", "number", "message"]);
      return { id: parseUuid(x.id), number: str(x.number ?? "", 60), message: str(x.message, 600, true) };
    });
    return { ...base, updated, errors };
  }

  if (operation === "relatedDocs") {
    const items = entries(data.items ?? [], 100).map((entry) => {
      const x = objectFields(entry, [
        "id", "kind", "title", "date", "sum", "party", "organization",
        "comment", "posted", "deletionMark", "level", "openable", "current",
      ]);
      return {
        id: parseUuid(x.id),
        kind: str(x.kind, 30, true),
        title: str(x.title, 500, true),
        date: x.date ? isoDate(x.date, true) : "",
        sum: num(x.sum, -1e12, 1e12),
        party: str(x.party ?? "", 500),
        organization: str(x.organization ?? "", 300),
        comment: str(x.comment ?? "", 500),
        posted: flag(x.posted),
        deletionMark: flag(x.deletionMark),
        level: num(x.level, 0, 10),
        openable: flag(x.openable),
        current: flag(x.current),
      };
    });
    return { ...base, documentId: parseUuid(data.documentId), items };
  }

  return fail("Неизвестный ответ инвентаризации.");
}
