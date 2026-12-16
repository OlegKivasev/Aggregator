import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { UserAuthService } from "../../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../../src/backend/http/create-server.ts";

const secret = "isolated-order-items-drafts-browser-secret";
const workerHeader = { Authorization: `Bearer ${secret}` };
const screenshotDir = process.env.ORDER_EDIT_SCREENSHOT_DIR || "";

test("senior mechanic adds catalog & missing light-red drafts; admin links, confirms, adds permanent items and saves with posting across desktop, tablet and mobile", async () => {
  const dir = await mkdtemp(join(tmpdir(), "order-items-drafts-browser-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  const prodOilId = randomUUID();
  const prodFilterId = randomUUID();
  const prodSensorId = randomUUID();
  const prodPadsId = randomUUID();
  const workDiagId = randomUUID();
  const workNewId = randomUUID();
  const perfId = randomUUID();
  const perf2Id = randomUUID();
  const perf3Id = randomUUID();
  const performersList = [
    { id: perfId, name: "Петров Алексей" },
    { id: perf2Id, name: "Сидоров Дмитрий" },
    { id: perf3Id, name: "Иванов Михаил" },
  ];

  const workOrderId = randomUUID();
  const customerOrderId = randomUUID();

  let workOrderCard = {
    documentId: workOrderId,
    number: "НФНФ-009100",
    date: "2026-12-10T09:30:00",
    vehicleName: "Toyota RAV4 | К777АА163",
    status: "В работе",
    responsibleFio: "Старший Механик",
    contactPhone: "+7 917 555 00 11",
    goodsReadiness: { totalPositions: 1, availablePositions: 1 },
    paymentStatus: "payment_required",
    amountDue: 1800,
  };

  let workOrderDetails = {
    customer: "Toyota RAV4 | К777АА163",
    contract: "",
    mileage: 84500,
    vin: "JTMBD33V105123456",
    keySlot: 4,
    cashPayment: false,
    total: 1800,
    cashTotal: null,
    cardTotal: 1800,
    paidAmount: 0,
    discountAmount: 0,
    discountPercent: 0,
    goods: [{
      rowId: randomUUID(),
      lineNumber: 1,
      name: "Масло моторное 5W-30 4л",
      article: "OIL-5W30",
      productId: prodOilId,
      stock: 12,
      quantity: 1,
      price: 1800,
      original: 0,
      replacement: 0,
      returnDays: null,
      discountAmount: 0,
      discountPercent: 0,
      total: 1800,
      seller: "Администратор 1С",
      priceFromSupplierOrder: true,
    }],
    work: [],
  };

  let workOrderDrafts = [];
  let customerOrderDrafts = [];
  let customerOrderTotal = 950;
  let customerOrderGoods = [{
    rowId: randomUUID(),
    lineNumber: 1,
    name: "Свеча зажигания NGK",
    article: "BKR6E",
    productId: randomUUID(),
    stock: 20,
    quantity: 1,
    price: 950,
    original: 0,
    replacement: 0,
    returnDays: null,
    discountAmount: 0,
    discountPercent: 0,
    total: 950,
    seller: "Администратор 1С",
  }];

  const catalogGoods = [
    ...Array.from({ length: 12 }, (_, idx) => ({
      id: randomUUID(),
      itemType: "goods",
      name: `Фильтр воздушный нет на складе #${idx + 1}`,
      article: `000-OUT-${idx + 1}`,
      brand: "Generic",
      stock: 0,
      price: 450 + idx * 10,
    })),
    { id: prodOilId, itemType: "goods", name: "Масло моторное 5W-30 4л", article: "OIL-5W30", brand: "Toyota", stock: 12, price: 2100 },
    { id: prodFilterId, itemType: "goods", name: "Фильтр масляный Toyota", article: "90915-YZZE1", brand: "Toyota", stock: 14, price: 650 },
    { id: prodSensorId, itemType: "goods", name: "Датчик давления масла", article: "83530-28020", brand: "Denso", stock: 3, price: 1450 },
    { id: prodPadsId, itemType: "goods", name: "Колодки тормозные передние", article: "DB1482", brand: "Brembo", stock: 6, price: 3200 },
  ];
  const catalogWorks = [
    { id: workDiagId, itemType: "work", name: "Диагностика ходовой части", article: "", brand: "", stock: null, price: 1200 },
  ];

  const applyCalls = [];
  const resolvePricesCalls = [];
  let stopWorkers = false;
  let browser;

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (path, data, headers = {}) => fetch(`${origin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    });

    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password: "test-admin-password" })).headers.get("set-cookie").split(";", 1)[0];
    const adminUsers = (await (await fetch(`${origin}/api/users`, { headers: { Cookie: adminCookie } })).json()).users;
    const adminUser = adminUsers.find((u) => u.isAdmin);
    const adminOneCId = randomUUID();
    assert.equal((await fetch(`${origin}/api/users`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        id: adminUser.id,
        fio: adminUser.fio,
        permissions: adminUser.permissions,
        oneCUser: { id: adminOneCId, name: "Администратор 1С" },
      }),
    })).status, 200);

    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const nomenclatureHeader = { Authorization: `Bearer ${token}` };

    assert.equal((await post("/api/integration/1c/repairs", workOrderCard, workerHeader)).status, 200);

    // Background mock 1C repairs refresh worker
    const repairsWorkerLoop = (async () => {
      while (!stopWorkers) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/repairs/refresh/requests?waitSeconds=1`, { headers: workerHeader });
          if (!res.ok) break;
          const job = (await res.json()).request;
          if (!job) continue;
          const draftsCount = workOrderDrafts.length;
          const missingDraftsCount = workOrderDrafts.filter((d) => !d.existsInBase).length;
          const cardWithDrafts = {
            ...workOrderCard,
            ...(draftsCount ? { draftsCount } : {}),
            ...(missingDraftsCount ? { missingDraftsCount } : {}),
          };
          const replyRes = await post("/api/integration/1c/repairs/refresh/results", {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "success",
            repairs: [cardWithDrafts],
            removedDocumentIds: [],
            ...(job.includeDetails ? {
              details: { ...workOrderDetails, ...(workOrderDrafts.length ? { drafts: workOrderDrafts } : {}) },
            } : {}),
          }, workerHeader);
          if (!replyRes.ok) console.error("repairs refresh reply error:", replyRes.status, await replyRes.text());
        } catch {
          if (stopWorkers) break;
        }
      }
    })();

    // Background mock 1C nomenclature/orderEdit stock=34 worker
    const stockWorkerLoop = (async () => {
      while (!stopWorkers) {
        try {
          const res = await fetch(`${origin}/api/integration/1c/nomenclature/requests?stock=34&waitSeconds=1`, { headers: nomenclatureHeader });
          if (!res.ok) break;
          const job = (await res.json()).request;
          if (!job) continue;
          const oe = job.options?.orderEdit;
          if (!oe) continue;
          let orderEdit = null;
          if (oe.action === "listPerformers") {
            orderEdit = { view: "listPerformers", items: performersList };
          } else if (oe.action === "scanBarcode") {
            const code = String(oe.barcode || "").trim();
            let items = [];
            if (code === "4601234567890") {
              items = [catalogGoods.find((c) => c.id === prodOilId)].filter(Boolean);
            } else if (code === "4609999999999") {
              items = [catalogGoods.find((c) => c.id === prodFilterId)].filter(Boolean);
            } else if (code === "4600000000002") {
              items = [
                catalogGoods.find((c) => c.id === prodFilterId),
                catalogGoods.find((c) => c.id === prodSensorId),
              ].filter(Boolean);
            }
            orderEdit = { view: "scanBarcode", ok: true, barcode: code, items };
          } else if (oe.action === "resolvePrices") {
            resolvePricesCalls.push(oe);
            const items = (oe.productIds || []).map((pid) => {
              if (pid === prodFilterId) return { productId: pid, price: 880 };
              if (pid === prodSensorId) return { productId: pid, price: 1650 };
              if (pid === prodOilId) return { productId: pid, price: 2100 };
              return { productId: pid, price: 0 };
            });
            orderEdit = { view: "resolvePrices", ok: true, items };
          } else if (oe.action === "searchCatalog") {
            const q = (oe.query || "").toLowerCase();
            const source = oe.itemType === "work" ? catalogWorks : catalogGoods;
            orderEdit = {
              view: "searchCatalog",
              itemType: oe.itemType,
              items: source.filter((item) => item.name.toLowerCase().includes(q) || item.article.toLowerCase().includes(q)),
            };
          } else if (oe.action === "createWork") {
            const work = { id: workNewId, name: oe.name, price: oe.price || 0 };
            catalogWorks.push({ ...work, itemType: "work", article: "", brand: "", stock: null });
            orderEdit = { view: "createWork", ok: true, created: true, work };
          } else if (oe.action === "openOrders") {
            orderEdit = {
              view: "openOrders",
              items: [{
                documentId: customerOrderId,
                documentType: "order",
                number: "ЗП-00412",
                date: "2026-12-10T10:15:00",
                status: "В работе",
                unposted: false,
                isLegalEntity: false,
                customerId: "",
                customerName: "Сидоров Сергей",
                contractId: "",
                contractName: "",
                responsibleFio: "Администратор 1С",
                contactName: "",
                contactPhone: "+7 900 111 22 33",
                total: customerOrderTotal,
                paidAmount: 0,
                amountDue: customerOrderTotal,
                paymentStatus: "payment_required",
                draftsCount: customerOrderDrafts.length,
                missingDraftsCount: customerOrderDrafts.filter((d) => !d.existsInBase).length,
              }],
              hasMore: false,
              totalCount: 1,
            };
          } else if (oe.action === "getOrder") {
            orderEdit = {
              view: "getOrder",
              found: true,
              documentType: "order",
              card: {
                documentId: customerOrderId,
                documentType: "order",
                number: "ЗП-00412",
                date: "2026-12-10T10:15:00",
                vehicleName: "Сидоров Сергей",
                status: "В работе",
                responsibleFio: "Администратор 1С",
                total: customerOrderTotal,
                draftsCount: customerOrderDrafts.length,
                missingDraftsCount: customerOrderDrafts.filter((d) => !d.existsInBase).length,
              },
              details: {
                customer: "Сидоров Сергей",
                contract: "",
                mileage: 0,
                vin: "",
                keySlot: 0,
                cashPayment: false,
                total: customerOrderTotal,
                cashTotal: null,
                discountAmount: 0,
                discountPercent: 0,
                goods: customerOrderGoods,
                work: [],
              },
              drafts: customerOrderDrafts,
            };
          } else if (oe.action === "saveDrafts") {
            const targetList = oe.documentId === customerOrderId ? customerOrderDrafts : workOrderDrafts;
            const removeSet = new Set(oe.remove || []);
            let nextList = targetList.filter((d) => !removeSet.has(d.id));
            for (const upd of oe.update || []) {
              nextList = nextList.map((d) => d.id === upd.id ? { ...d, quantity: upd.quantity ?? d.quantity } : d);
            }
            for (const add of oe.add || []) {
              const allCatalog = [...catalogGoods, ...catalogWorks];
              const found = add.productId ? allCatalog.find((c) => c.id === add.productId) : null;
              nextList.push({
                id: randomUUID(),
                itemType: add.itemType,
                existsInBase: Boolean(found),
                productId: found ? found.id : "",
                name: found ? found.name : add.name,
                enteredName: add.name,
                article: found ? found.article : (add.article || ""),
                quantity: add.quantity || 1,
                price: add.price > 0 ? add.price : (found ? found.price : 0),
                performerId: add.performerId || "",
                performerName: performersList.find((p) => p.id === add.performerId)?.name || "",
                authorName: oe.authorName,
                addedAt: "2026-12-10T11:00:00",
                comment: add.comment || "",
                draftAction: add.draftAction || "add",
                targetRowId: add.targetRowId || "",
                targetLineNumber: add.targetLineNumber || 0,
              });
            }
            if (oe.documentId === customerOrderId) customerOrderDrafts = nextList;
            else workOrderDrafts = nextList;
            const draftsCount = nextList.length;
            const missingDraftsCount = nextList.filter((d) => !d.existsInBase).length;
            const nextCard = oe.documentId === workOrderId
              ? { ...workOrderCard, ...(draftsCount ? { draftsCount } : {}), ...(missingDraftsCount ? { missingDraftsCount } : {}) }
              : undefined;
            if (nextCard) workOrderCard = nextCard;
            orderEdit = {
              view: "saveDrafts",
              ok: true,
              documentId: oe.documentId,
              drafts: nextList,
              draftsCount,
              missingDraftsCount,
              ...(nextCard ? { card: nextCard } : {}),
            };
          } else if (oe.action === "applyAdminChanges") {
            applyCalls.push(oe);
            const isCustOrder = oe.documentId === customerOrderId;
            const targetGoods = isCustOrder ? customerOrderGoods : workOrderDetails.goods;
            const targetWorks = isCustOrder ? [] : workOrderDetails.work;
            const targetDrafts = isCustOrder ? customerOrderDrafts : workOrderDrafts;
            const allCatalog = [...catalogGoods, ...catalogWorks];
            const findPerformerName = (pid) => performersList.find((p) => p.id === pid)?.name || "";

            let updatedCount = 0;
            for (const upd of oe.updateItems || []) {
              const list = upd.itemType === "work" && !isCustOrder ? targetWorks : targetGoods;
              const idx = list.findIndex((r, i) => (upd.rowId && r.rowId === upd.rowId) || (upd.lineNumber && (r.lineNumber === upd.lineNumber || i + 1 === upd.lineNumber)));
              if (idx >= 0) {
                const row = list[idx];
                if (upd.productId) {
                  const cat = allCatalog.find((c) => c.id === upd.productId);
                  if (cat) { row.productId = cat.id; row.name = cat.name; if ("article" in row) row.article = cat.article || ""; }
                }
                if (upd.price !== undefined) row.price = upd.price;
                if (upd.itemType === "work" && !isCustOrder) {
                  if (upd.quantity !== undefined) row.multiplier = upd.quantity;
                  if (upd.performerId !== undefined) {
                    row.performerId = upd.performerId;
                    row.performer = findPerformerName(upd.performerId);
                  }
                  row.total = Math.round(row.price * (row.hours || 1) * (row.multiplier || 1) * 100) / 100;
                } else {
                  if (upd.quantity !== undefined) row.quantity = upd.quantity;
                  const gross = Math.round(row.price * row.quantity * 100) / 100;
                  if (upd.discountMode === "amount" || (upd.discountAmount !== undefined && upd.discountMode !== "percent")) {
                    const discAmt = Math.min(gross, Math.max(0, Number(upd.discountAmount) || 0));
                    row.discountAmount = discAmt;
                    row.discountPercent = gross > 0 ? Math.round((discAmt / gross) * 10000) / 100 : 0;
                  } else if (upd.discountPercent !== undefined) {
                    const discPct = Math.min(100, Math.max(0, Number(upd.discountPercent) || 0));
                    row.discountPercent = discPct;
                    row.discountAmount = Math.round(gross * discPct) / 100;
                  }
                  row.total = Math.max(0, Math.round((gross - (row.discountAmount || 0)) * 100) / 100);
                }
                updatedCount += 1;
              }
            }

            let deletedCount = 0;
            const delGoodsKeys = new Set();
            const delWorksKeys = new Set();
            for (const del of oe.deleteItems || []) {
              const list = del.itemType === "work" && !isCustOrder ? targetWorks : targetGoods;
              const idx = list.findIndex((r, i) => (del.rowId && r.rowId === del.rowId) || (del.lineNumber && (r.lineNumber === del.lineNumber || i + 1 === del.lineNumber)));
              if (idx >= 0) (del.itemType === "work" && !isCustOrder ? delWorksKeys : delGoodsKeys).add(idx);
            }
            for (const idx of [...delGoodsKeys].sort((a, b) => b - a)) { targetGoods.splice(idx, 1); deletedCount += 1; }
            for (const idx of [...delWorksKeys].sort((a, b) => b - a)) { targetWorks.splice(idx, 1); deletedCount += 1; }

            const rejectSet = new Set(oe.rejectDraftIds || []);
            const approveMap = new Map((oe.approveDrafts || []).map((a) => [a.draftId, a]));
            const remaining = [];
            let approvedCount = 0;
            let addedCount = 0;
            for (const d of targetDrafts) {
              if (rejectSet.has(d.id)) continue;
              const appr = approveMap.get(d.id);
              if (appr) {
                const action = d.draftAction || "add";
                const list = d.itemType === "work" && !isCustOrder ? targetWorks : targetGoods;
                if (action === "delete") {
                  const idx = list.findIndex((r, i) => (d.targetRowId && r.rowId === d.targetRowId) || (d.targetLineNumber && (r.lineNumber === d.targetLineNumber || i + 1 === d.targetLineNumber)));
                  if (idx >= 0) list.splice(idx, 1);
                  deletedCount += 1;
                  approvedCount += 1;
                } else if (action === "edit") {
                  const idx = list.findIndex((r, i) => (d.targetRowId && r.rowId === d.targetRowId) || (d.targetLineNumber && (r.lineNumber === d.targetLineNumber || i + 1 === d.targetLineNumber)));
                  const pid = appr.productId || d.productId;
                  const cat = allCatalog.find((c) => c.id === pid);
                  const qty = appr.quantity ?? d.quantity;
                  const price = appr.price ?? (cat?.price || d.price);
                  if (idx >= 0) {
                    const row = list[idx];
                    if (cat) { row.productId = cat.id; row.name = cat.name; if ("article" in row) row.article = cat.article || ""; }
                    row.price = price;
                    if (d.itemType === "work" && !isCustOrder) {
                      row.multiplier = qty;
                      if (appr.performerId || d.performerId) {
                        row.performerId = appr.performerId || d.performerId;
                        row.performer = findPerformerName(row.performerId);
                      }
                      row.total = Math.round(row.price * (row.hours || 1) * (row.multiplier || 1) * 100) / 100;
                    } else {
                      row.quantity = qty;
                      const gross = Math.round(row.price * row.quantity * 100) / 100;
                      row.total = Math.max(0, Math.round((gross - (row.discountAmount || 0)) * 100) / 100);
                    }
                    updatedCount += 1;
                  }
                  approvedCount += 1;
                } else {
                  const pid = appr.productId || d.productId;
                  const cat = allCatalog.find((c) => c.id === pid);
                  const qty = appr.quantity ?? d.quantity;
                  const price = appr.price ?? (cat?.price || d.price);
                  const total = Math.round(qty * price * 100) / 100;
                  if (d.itemType === "work" && !isCustOrder) {
                    targetWorks.push({
                      rowId: randomUUID(), lineNumber: targetWorks.length + 1, productId: pid,
                      performerId: appr.performerId || d.performerId || perfId,
                      name: cat?.name || d.name, performer: findPerformerName(appr.performerId || d.performerId || perfId),
                      price, hours: 1, multiplier: qty, total, seller: oe.userName,
                    });
                  } else {
                    targetGoods.push({
                      rowId: randomUUID(), lineNumber: targetGoods.length + 1,
                      name: cat?.name || d.name, article: cat?.article || "", productId: pid, stock: cat?.stock ?? 0,
                      quantity: qty, price, original: 0, replacement: 0, returnDays: null, discountAmount: 0, discountPercent: 0, total, seller: oe.userName,
                    });
                  }
                  approvedCount += 1;
                }
              } else {
                remaining.push(d);
              }
            }
            for (const item of oe.addItems || []) {
              const cat = allCatalog.find((c) => c.id === item.productId);
              const qty = item.quantity || 1;
              const price = item.price ?? (cat?.price || 0);
              const discPct = item.discountPercent || 0;
              const discAmt = item.discountAmount || (discPct ? Math.round(price * qty * discPct) / 100 : 0);
              const total = Math.max(0, Math.round((qty * price - discAmt) * 100) / 100);
              if (item.itemType === "work" && !isCustOrder) {
                targetWorks.push({
                  rowId: randomUUID(), lineNumber: targetWorks.length + 1, productId: item.productId,
                  performerId: item.performerId || perfId,
                  name: cat?.name || "Работа", performer: findPerformerName(item.performerId || perfId),
                  price, hours: 1, multiplier: qty, total, seller: oe.userName,
                });
              } else {
                targetGoods.push({
                  rowId: randomUUID(), lineNumber: targetGoods.length + 1,
                  name: cat?.name || "Товар", article: cat?.article || "", productId: item.productId, stock: cat?.stock ?? 0,
                  quantity: qty, price, original: 0, replacement: 0, returnDays: null,
                  discountAmount: discAmt, discountPercent: discPct, total, seller: oe.userName,
                  ...(item.priceFromSupplierOrder ? { priceFromSupplierOrder: true } : {}),
                });
              }
              addedCount += 1;
            }
            targetGoods.forEach((r, i) => { r.lineNumber = i + 1; });
            targetWorks.forEach((r, i) => { r.lineNumber = i + 1; });
            if (isCustOrder) {
              customerOrderDrafts = remaining;
              customerOrderTotal = Math.round(targetGoods.reduce((s, r) => s + r.total, 0) * 100) / 100;
              orderEdit = {
                view: "applyAdminChanges",
                ok: true,
                documentId: oe.documentId,
                posted: approvedCount > 0 || addedCount > 0 || updatedCount > 0 || deletedCount > 0,
                addedCount,
                updatedCount,
                deletedCount,
                approvedCount,
                rejectedCount: rejectSet.size,
                details: {
                  customer: "Сидоров Сергей", contract: "", mileage: 0, vin: "", keySlot: 0,
                  cashPayment: false, total: customerOrderTotal, cashTotal: null, discountAmount: 0, discountPercent: 0,
                  goods: customerOrderGoods, work: [],
                },
                drafts: remaining,
                draftsCount: remaining.length,
                missingDraftsCount: remaining.filter((d) => !d.existsInBase).length,
              };
            } else {
              workOrderDrafts = remaining;
              const newTotal = [...workOrderDetails.goods, ...workOrderDetails.work].reduce((s, r) => s + r.total, 0);
              const totalDisc = workOrderDetails.goods.reduce((s, r) => s + (r.discountAmount || 0), 0);
              const totalGrossGoods = workOrderDetails.goods.reduce((s, r) => s + r.price * r.quantity, 0);
              workOrderDetails.total = Math.round(newTotal * 100) / 100;
              workOrderDetails.cardTotal = workOrderDetails.total;
              workOrderDetails.discountAmount = Math.round(totalDisc * 100) / 100;
              workOrderDetails.discountPercent = totalGrossGoods > 0 ? Math.round((totalDisc / totalGrossGoods) * 10000) / 100 : 0;
              workOrderCard = {
                ...workOrderCard,
                amountDue: workOrderDetails.total,
                goodsReadiness: { totalPositions: workOrderDetails.goods.length, availablePositions: workOrderDetails.goods.length },
              };
              delete workOrderCard.draftsCount;
              delete workOrderCard.missingDraftsCount;
              orderEdit = {
                view: "applyAdminChanges",
                ok: true,
                documentId: oe.documentId,
                posted: approvedCount > 0 || addedCount > 0 || updatedCount > 0 || deletedCount > 0,
                addedCount,
                updatedCount,
                deletedCount,
                approvedCount,
                rejectedCount: rejectSet.size,
                details: workOrderDetails,
                drafts: remaining,
                draftsCount: remaining.length,
                missingDraftsCount: remaining.filter((d) => !d.existsInBase).length,
                card: workOrderCard,
              };
            }
          }
          await post("/api/integration/1c/nomenclature/stock-results", {
            requestId: job.id,
            leaseId: job.leaseId,
            status: "completed",
            products: [],
            hasMore: false,
            orderEdit,
          }, nomenclatureHeader);
        } catch {
          if (stopWorkers) break;
        }
      }
    })();

    // Wait briefly so worker stock=34 registers online
    await new Promise((r) => setTimeout(r, 150));

    try {
      browser = await chromium.launch({ headless: true });
    } catch {
      browser = await chromium.launch({ headless: true, channel: "chrome" });
    }
    if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

    const pageErrors = [];
    const checkNoOverflow = async (page, label) => {
      const overflow = await page.evaluate(() => {
        const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const dialog = document.querySelector("dialog.repair-order[open]");
        const dialogOverflow = dialog ? dialog.scrollWidth - dialog.clientWidth : 0;
        return { docOverflow, dialogOverflow };
      });
      assert.ok(overflow.docOverflow <= 2, `${label}: document horizontal overflow ${overflow.docOverflow}px`);
      assert.ok(overflow.dialogOverflow <= 2, `${label}: dialog horizontal overflow ${overflow.dialogOverflow}px`);
    };

    // === PART 1: Admin creates position with canAddOrderDrafts via UI ===
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await adminCtx.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"));
    const adminPage = await adminCtx.newPage();
    adminPage.on("pageerror", (err) => pageErrors.push(`admin pageerror: ${err.message}`));

    await adminPage.goto(origin);
    await adminPage.fill("#auth-fio", "Администратор");
    await adminPage.fill("#auth-password", "test-admin-password");
    await adminPage.click("#auth-login-button");
    await adminPage.waitForSelector("#settings-toggle", { state: "visible" });

    await adminPage.click("#settings-toggle");
    await adminPage.click("#settings-tab-users");
    await adminPage.click("#user-positions-open");
    await adminPage.waitForSelector("#user-positions-dialog[open]");
    await adminPage.locator("#user-positions-dialog").getByRole("button", { name: "Новая должность" }).click();
    await adminPage.fill('#user-positions-form input[name="name"]', "Старший механик");
    await adminPage.click("#user-position-tab-repairs");
    await adminPage.check('#user-positions-form input[name="canAddOrderDrafts"]');
    await adminPage.click('#user-positions-form button[type="submit"]');
    await adminPage.waitForFunction(() => document.querySelector("#user-positions-list")?.textContent?.includes("Черновики в заказах"));
    await adminPage.click("#user-positions-close");
    await adminPage.click("#settings-close");

    // Fetch created position id and create Senior Mechanic user
    const positions = (await (await fetch(`${origin}/api/users/positions`, { headers: { Cookie: adminCookie } })).json()).positions;
    const seniorPos = positions.find((p) => p.name === "Старший механик");
    assert.equal(seniorPos.canAddOrderDrafts, true);
    assert.equal((await post("/api/users", {
      fio: "Старший Механик",
      password: "user-pass",
      permissions: ["repairs"],
      positionId: seniorPos.id,
    }, { Cookie: adminCookie })).status, 201);

    // === PART 2: Senior Mechanic adds catalog draft + light-red missing draft to Work Order & Customer Order ===
    const mechCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await mechCtx.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"));
    const mechPage = await mechCtx.newPage();
    mechPage.on("pageerror", (err) => pageErrors.push(`mech pageerror: ${err.message}`));

    await mechPage.goto(origin);
    await mechPage.fill("#auth-fio", "Старший Механик");
    await mechPage.fill("#auth-password", "user-pass");
    await mechPage.click("#auth-login-button");
    await mechPage.waitForSelector("#repairs-rows tr[data-repair-document-id]");

    await mechPage.click(`tr[data-repair-document-id="${workOrderId}"] .repair-order-link`);
    await mechPage.waitForSelector('dialog.repair-order[open] [data-order-add-row="goods"]');

    // Table search filters committed goods in-memory (0 extra network calls)
    let catalogCallsBeforeFilter = 0;
    mechPage.on("request", (req) => {
      if (req.url().includes("/api/repairs/catalog-search")) catalogCallsBeforeFilter += 1;
    });
    await mechPage.fill('#repair-order-goods [data-order-table-search="goods"]', "несуществующийтовар");
    await mechPage.waitForSelector('#repair-order-goods .repair-order-panel-empty--search');
    assert.equal(catalogCallsBeforeFilter, 0, "Table search must filter locally with 0 catalog API calls");
    await mechPage.click('#repair-order-goods .repair-order-panel-empty--search button:has-text("Сбросить поиск")');
    await mechPage.waitForSelector('#repair-order-goods table.repair-order-table tbody tr');

    // Click «+ Добавить товар» -> inserts editable row at top of goods table
    await mechPage.click('#repair-order-goods [data-order-add-row="goods"]');
    const firstGoodsRow = mechPage.locator('#repair-order-goods table.repair-order-table tbody tr >> nth=0');
    await firstGoodsRow.locator('[data-order-row-search="goods"]').fill("Фильтр");
    await firstGoodsRow.locator('.order-composer__option >> nth=0').waitFor({ state: "visible" });

    // In-stock item must appear BEFORE out-of-stock item even though server sent out-of-stock first
    const firstOptText = await firstGoodsRow.locator('.order-composer__option >> nth=0').innerText();
    const secondOptText = await firstGoodsRow.locator('.order-composer__option >> nth=1').innerText();
    assert.match(firstOptText, /Фильтр масляный Toyota/, "In-stock item must be listed first");
    assert.match(secondOptText, /Фильтр воздушный нет на складе/, "Out-of-stock item must follow in-stock items");

    // Interacting with the dropdown scrollbar edge & wheel scrolling MUST NOT close the dropdown
    const dropdownLoc = firstGoodsRow.locator(".order-inline-search-dropdown");
    const scrollMetrics = await dropdownLoc.evaluate((node) => ({
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
      offsetWidth: node.offsetWidth,
      clientWidth: node.clientWidth,
    }));
    assert.ok(scrollMetrics.scrollHeight > scrollMetrics.clientHeight, "Dropdown must overflow vertically to render a scrollbar");
    const dropdownBox = await dropdownLoc.boundingBox();
    assert.ok(dropdownBox, "Dropdown must be visible");
    const scrollbarX = dropdownBox.x + dropdownBox.width - Math.max(4, Math.floor((scrollMetrics.offsetWidth - scrollMetrics.clientWidth) / 2));
    await mechPage.mouse.move(scrollbarX, dropdownBox.y + 30);
    await mechPage.mouse.down();
    await mechPage.mouse.move(scrollbarX, dropdownBox.y + 180, { steps: 6 });
    await mechPage.waitForTimeout(200);
    await mechPage.mouse.up();
    await mechPage.waitForTimeout(200);
    assert.equal(await dropdownLoc.isVisible(), true, "Dropdown must stay open after scrollbar interaction");
    await mechPage.mouse.move(dropdownBox.x + 80, dropdownBox.y + 80);
    await mechPage.mouse.wheel(0, 160);
    await mechPage.waitForTimeout(100);
    assert.equal(await dropdownLoc.isVisible(), true, "Dropdown must stay open after wheel scroll");
    assert.ok((await dropdownLoc.evaluate((node) => node.scrollTop)) > 0, "Dropdown must scroll smoothly");

    // Scroll back to top and click the first (in-stock) option
    await dropdownLoc.evaluate((node) => { node.scrollTop = 0; });
    await firstGoodsRow.locator('.order-composer__option >> nth=0').click();
    await mechPage.waitForSelector('#repair-order-goods tr.order-inline-row.order-table-row--draft');
    const pickedGoodRow = mechPage.locator('#repair-order-goods tr.order-inline-row >> nth=0');
    assert.equal(await pickedGoodRow.locator('[data-order-row-price="true"]').inputValue(), "650", "Default 1C price must be prefilled");
    await pickedGoodRow.locator('[data-order-row-price="true"]').fill("720");
    assert.equal(await pickedGoodRow.locator('.order-inline-row__actions-cell [data-order-row-edit="true"]').isVisible(), true);
    assert.equal(await pickedGoodRow.locator('.order-inline-row__actions-cell [data-order-row-remove="true"]').isVisible(), true);

    // Click «+ Добавить товар» again -> add missing-from-1C product as custom draft (must glow light red at top of table!)
    await mechPage.click('#repair-order-goods [data-order-add-row="goods"]');
    const newTopRow = mechPage.locator('#repair-order-goods table.repair-order-table tbody tr >> nth=0');
    await newTopRow.locator('[data-order-row-search="goods"]').fill("Редкий датчик X99");
    await newTopRow.locator('[data-order-add-missing="goods"]').click();

    const missingBgMech = await mechPage.locator('#repair-order-goods tr.order-inline-row.is-missing').evaluate(
      (node) => getComputedStyle(node).backgroundColor,
    );
    assert.equal(missingBgMech, "rgb(253, 236, 236)", "Missing item row must glow light red (#fdecec)");

    // Works tab is hidden when work=0 (Requirement: hide empty table); click «+ Добавить работу» on goods toolbar to add a work and reveal Works tab
    assert.equal(await mechPage.locator("#repair-order-work-tab").isVisible(), false, "Empty Works tab must be hidden when work count is 0");
    await mechPage.click('#repair-order-goods .order-panel-toolbar__secondary-add');
    const firstWorkRow = mechPage.locator('#repair-order-work table.repair-order-table tbody tr >> nth=0');
    await firstWorkRow.locator('[data-order-row-search="work"]').fill("Диагностика");
    await firstWorkRow.locator('.order-composer__option >> nth=0').click();
    const workRowAfterPick = mechPage.locator('#repair-order-work tr.order-inline-row >> nth=0');
    const perfInput = workRowAfterPick.locator('[data-order-performer-input="true"]');
    await perfInput.click();
    await perfInput.fill("Петр");
    const perfOptions = workRowAfterPick.locator('.order-performer-combo__option');
    assert.equal(await perfOptions.count(), 1, "Searchable performer combobox must filter locally");
    assert.match(await perfOptions.first().innerText(), /Петров Алексей/);
    await perfOptions.first().click();
    assert.equal(await perfInput.inputValue(), "Петров Алексей");
    await workRowAfterPick.locator('[data-order-row-qty="multiplier"]').fill("2");
    await workRowAfterPick.locator('[data-order-row-total="true"]').fill("3000");
    assert.equal(await workRowAfterPick.locator('[data-order-row-price="true"]').inputValue(), "1500", "Changing work total must recalculate unit price");
    if (screenshotDir) {
      await mechPage.screenshot({ path: join(screenshotDir, "05-mechanic-work-row-desktop.png") });
    }

    // Save drafts via «Сохранить»
    const saveBtnMech = mechPage.locator('[data-order-save-btn="true"]');
    assert.equal(await saveBtnMech.textContent(), "Сохранить");
    if (screenshotDir) {
      await mechPage.click("#repair-order-goods-tab");
      await mechPage.screenshot({ path: join(screenshotDir, "01-mechanic-drafts-desktop.png") });
    }
    await checkNoOverflow(mechPage, "mechanic desktop");
    // Commit the active field before using the toolbar, which is refreshed on change.
    await mechPage.keyboard.press("Tab");
    await saveBtnMech.click();
    await mechPage.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("Черновики сохранены"));
    // Verify saved drafts for Senior Mechanic have editable price and right-side icon buttons (no text «Удалить» button)
    await mechPage.click("#repair-order-goods-tab");
    assert.equal(await mechPage.locator('#repair-order-goods tr.order-table-row--draft button:has-text("Удалить")').count(), 0);
    assert.equal(await mechPage.locator('#repair-order-goods tr.order-table-row--draft .order-inline-row__actions-cell [data-order-draft-edit="true"]').count(), 2);
    assert.equal(await mechPage.locator('#repair-order-goods tr.order-table-row--draft .order-inline-row__actions-cell [data-order-draft-remove="true"]').count(), 2);
    assert.equal(await mechPage.locator('#repair-order-goods tr.order-table-row--draft:not(.is-missing) [data-order-draft-price="true"]').inputValue(), "720");
    if (screenshotDir) {
      await mechPage.screenshot({ path: join(screenshotDir, "06-mechanic-saved-drafts-desktop.png") });
    }
    await mechPage.click("dialog.repair-order[open] .repair-order-close");

    // Verify draft badge appears in Work Orders table
    const draftPillText = await mechPage.locator(`tr[data-repair-document-id="${workOrderId}"] .repairs-draft-pill--missing`).textContent();
    assert.match(draftPillText, /Черновики: 3 \(нет в базе: 1\)/);

    // Open «Заказы покупателя» mode and add a draft via «+ Добавить строку»
    await mechPage.click('#repairs-mode-switch [data-repairs-mode="orders"]');
    await mechPage.waitForSelector(`tr[data-open-order-document-id="${customerOrderId}"]`);
    await mechPage.click(`tr[data-open-order-document-id="${customerOrderId}"] .repair-order-link`);
    await mechPage.waitForSelector('dialog.repair-order[open] [data-order-add-row="order"]');
    await mechPage.click('#repair-order-goods [data-order-add-row="order"]');
    const orderTopRow = mechPage.locator('#repair-order-goods table.repair-order-table tbody tr >> nth=0');
    await orderTopRow.locator('[data-order-row-search="goods"]').fill("Колодки");
    await orderTopRow.locator('.order-composer__option >> nth=0').click();
    await mechPage.click('[data-order-save-btn="true"]');
    await mechPage.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("Черновики сохранены"));
    await mechPage.click("dialog.repair-order[open] .repair-order-close");
    await mechCtx.close();

    // === PART 3: Admin reviews drafts inline in table, links light-red missing draft, confirms & rejects, adds permanent work, saves & posts ===
    await adminPage.click("#repairs-function-tab");
    await adminPage.click("#repairs-refresh");
    await adminPage.waitForSelector(`tr[data-repair-document-id="${workOrderId}"] .repairs-draft-pill--missing`);
    await adminPage.click(`tr[data-repair-document-id="${workOrderId}"] .repair-order-link`);
    await adminPage.waitForSelector("dialog.repair-order[open] tr.order-table-row--draft.is-missing");

    // Verify missing item is highlighted light red right in the goods table and checkbox is disabled until linked
    const missingRow = adminPage.locator('#repair-order-goods tr.order-table-row--draft.is-missing');
    assert.equal(await missingRow.evaluate((n) => getComputedStyle(n).backgroundColor), "rgb(253, 236, 236)");
    assert.equal(await missingRow.locator('input[type="checkbox"]').isDisabled(), true);

    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "02-admin-review-desktop.png") });
    }

    // Link missing light-red draft to an existing 1C product via «Подобрать из базы» (subrow right under draft row)
    await missingRow.locator('button:has-text("Подобрать из базы")').click();
    await adminPage.locator('#repair-order-goods tr.order-inline-subrow .order-draft-link-picker input[type="search"]').fill("Датчик");
    await adminPage.waitForSelector('#repair-order-goods .order-draft-link-picker .order-composer__option');
    await adminPage.click('#repair-order-goods .order-draft-link-picker .order-composer__option >> nth=0');
    assert.equal(await adminPage.locator('#repair-order-goods tr.order-table-row--draft.is-missing').count(), 0, "Light-red state clears once linked to 1C item");

    // Confirm existing filter draft too
    await adminPage.locator('#repair-order-goods tr.order-table-row--draft:not(.is-approving) button:has-text("Подтвердить")').click();

    // Switch to Works tab: reject mechanic's diagnostic draft + click «+ Добавить работу» and create new work in 1C via the inline «+» icon button
    await adminPage.click("#repair-order-work-tab");
    await adminPage.locator('#repair-order-work tr.order-table-row--draft button:has-text("Отклонить")').click();
    await adminPage.click('#repair-order-work [data-order-add-row="work"]');
    assert.equal(await adminPage.locator('#repair-order-work tr.order-inline-row [data-order-row-remove="true"]').isVisible(), true);
    await adminPage.click('#repair-order-work tr.order-inline-row [data-order-row-create="work"]');
    await adminPage.fill("#repair-order-work tr.order-inline-subrow .order-create-work-form__name", "Замена датчика давления");
    await adminPage.fill("#repair-order-work tr.order-inline-subrow .order-create-work-form__price", "1600");
    await adminPage.click('#repair-order-work tr.order-inline-subrow .order-create-work-form button[type="submit"]');
    await adminPage.waitForSelector('#repair-order-work tr.order-inline-row.is-approving');

    // Responsive check BEFORE saving (sticky save bar visible on tablet & mobile too)
    await adminPage.setViewportSize({ width: 1024, height: 640 });
    await checkNoOverflow(adminPage, "admin tablet 1024x640");
    if (screenshotDir) {
      await adminPage.click("#repair-order-goods-tab");
      await adminPage.screenshot({ path: join(screenshotDir, "03-admin-tablet-1024x640.png") });
    }
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await checkNoOverflow(adminPage, "admin mobile 390x844");
    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "04-admin-mobile-390x844.png") });
    }
    await adminPage.setViewportSize({ width: 1440, height: 900 });

    // Verify top-mounted save bar is above .repair-order-scroll and button label is «Провести» (like 1C)
    const adminSaveBarPlacement = await adminPage.evaluate(() => {
      const bar = document.querySelector("dialog.repair-order[open] .order-save-bar");
      const scroll = document.querySelector("dialog.repair-order[open] .repair-order-scroll");
      const btn = document.querySelector('[data-order-save-btn="true"]');
      return {
        barTop: bar?.getBoundingClientRect().top ?? 9999,
        scrollTop: scroll?.getBoundingClientRect().top ?? 0,
        btnText: btn?.textContent?.trim() ?? "",
      };
    });
    assert.ok(adminSaveBarPlacement.barTop < adminSaveBarPlacement.scrollTop, "Save bar must be pinned at top above scrollable body");
    assert.equal(adminSaveBarPlacement.btnText, "Провести", "Admin submit button must say «Провести» when posting to 1C");

    // Click «Провести» -> posts document in 1C!
    await adminPage.click('[data-order-save-btn="true"]');
    await adminPage.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("проведён в 1С"));

    assert.equal(applyCalls.length, 1);
    assert.equal(applyCalls[0].approveDrafts.length, 2);
    assert.equal(applyCalls[0].rejectDraftIds.length, 1);
    assert.equal(applyCalls[0].addItems.length, 1);

    // Verify committed ledger now shows approved goods & created work AND table search filters works too
    await adminPage.click("#repair-order-goods-tab");
    const goodsText = await adminPage.locator("#repair-order-goods").innerText();
    assert.match(goodsText, /Фильтр масляный Toyota/);
    assert.match(goodsText, /Датчик давления масла/);
    await adminPage.fill('#repair-order-goods [data-order-table-search="goods"]', "Датчик");
    assert.equal(await adminPage.locator("#repair-order-goods table.repair-order-table tbody tr").count(), 1);
    await adminPage.fill('#repair-order-goods [data-order-table-search="goods"]', "");

    await adminPage.click("#repair-order-work-tab");
    const workText = await adminPage.locator("#repair-order-work").innerText();
    assert.match(workText, /Замена датчика давления/);

    // === PART 4: Admin edits committed rows (goods + work with searchable performer), copies to clipboard, mass-deletes, and pastes into Customer Order with 1C price rules ===
    await adminPage.click("#repair-order-goods-tab");
    const committedGoodsRows = adminPage.locator("#repair-order-goods tr.order-committed-row");
    assert.equal(await committedGoodsRows.count(), 3);
    // Blue supplier-order price styling on first row (Масло моторное)
    assert.equal(await committedGoodsRows.nth(0).locator(".order-supplier-price").isVisible(), true);

    // Select first two committed goods (one blue supplier-order price 1800, one normal filter 720) and copy to clipboard
    await committedGoodsRows.nth(0).locator('input[data-order-committed-check]').check();
    await committedGoodsRows.nth(1).locator('input[data-order-committed-check]').check();
    await adminPage.locator('[data-order-committed-bulk-bar="goods"]').waitFor({ state: "visible" });
    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "07-admin-committed-selection-desktop.png") });
    }
    await adminPage.click('[data-order-copy-selected="goods"]');
    await adminPage.waitForFunction(() => document.querySelector(".order-clipboard-banner")?.textContent?.includes("Скопировано позиций: 2"));

    // Edit committed good #1 (Oil): change quantity 1 -> 2
    await committedGoodsRows.nth(0).locator('[data-order-committed-edit]').click();
    await committedGoodsRows.nth(0).locator('[data-order-committed-qty]').fill("2");
    await committedGoodsRows.nth(0).locator('[data-order-committed-done]').click();
    assert.equal(await adminPage.locator("#repair-order-goods tr.order-committed-row.is-edited").count(), 1);

    // Mass-delete committed goods #2 and #3
    await committedGoodsRows.nth(1).locator('input[data-order-committed-check]').check();
    await committedGoodsRows.nth(2).locator('input[data-order-committed-check]').check();
    await adminPage.click('[data-order-delete-selected="goods"]');
    assert.equal(await adminPage.locator("#repair-order-goods tr.order-committed-row.is-removing").count(), 2);

    // Switch to Works tab: edit committed work row, change performer via searchable combobox («Сидор» -> «Сидоров Дмитрий») & price
    await adminPage.click("#repair-order-work-tab");
    const committedWorkRow = adminPage.locator("#repair-order-work tr.order-committed-row >> nth=0");
    await committedWorkRow.locator('[data-order-committed-edit]').click();
    const adminPerfInput = committedWorkRow.locator('[data-order-performer-input="true"]');
    await adminPerfInput.click();
    await adminPerfInput.fill("Сидор");
    await committedWorkRow.locator('.order-performer-combo__option:has-text("Сидоров Дмитрий")').click();
    await committedWorkRow.locator('[data-order-committed-price]').fill("1900");
    await committedWorkRow.locator('[data-order-committed-done]').click();

    // Save & post committed edits + mass deletions atomically
    await adminPage.click('[data-order-save-btn="true"]');
    await adminPage.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("проведён в 1С"));
    assert.equal(applyCalls.length, 2);
    assert.equal(applyCalls[1].updateItems.length, 2, "1 good edit + 1 work edit");
    assert.equal(applyCalls[1].deleteItems.length, 2, "2 mass-deleted goods");
    const updatedWorkCall = applyCalls[1].updateItems.find((u) => u.itemType === "work");
    assert.equal(updatedWorkCall.performerId, perf2Id);
    assert.equal(updatedWorkCall.price, 1900);
    await adminPage.click("#repair-order-goods-tab");
    assert.equal(await adminPage.locator("#repair-order-goods tr.order-committed-row").count(), 1, "Only 1 committed good remains after mass delete");
    await adminPage.click("dialog.repair-order[open] .repair-order-close");

    // Open Customer Order (Order B) as Admin and paste the 2 copied goods!
    await adminPage.click('#repairs-mode-switch [data-repairs-mode="orders"]');
    await adminPage.waitForSelector(`tr[data-open-order-document-id="${customerOrderId}"]`);
    await adminPage.click(`tr[data-open-order-document-id="${customerOrderId}"] .repair-order-link`);
    await adminPage.waitForSelector('dialog.repair-order[open] [data-order-paste-btn="order"]');

    // Click «Вставить (2)» -> inline 1C price-mode choice prompt appears
    await adminPage.click('[data-order-paste-btn="order"]');
    await adminPage.waitForSelector('[data-order-paste-prompt="true"]');
    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "08-admin-paste-prompt-desktop.png") });
    }
    // Choose «Пересчитать по актуальным ценам» -> blue supplier price (1800) preserved, normal filter recalculated (720 -> 880)
    await adminPage.click('[data-order-paste-mode="actual"]');
    await adminPage.waitForSelector('#repair-order-goods tr.order-inline-row.is-approving');
    assert.equal(resolvePricesCalls.length, 1, "Batch resolvePrices called once for non-blue items");
    assert.deepEqual(resolvePricesCalls[0].productIds, [prodSensorId], "Blue supplier-order product skipped from recalculation");
    const pastedRows = adminPage.locator('#repair-order-goods tr.order-inline-row.is-approving');
    assert.equal(await pastedRows.count(), 2);
    assert.equal(await pastedRows.nth(0).locator('[data-order-row-price="true"]').inputValue(), "1800", "Blue supplier-order price preserved without recalculation");
    assert.equal(await pastedRows.nth(1).locator('[data-order-row-price="true"]').inputValue(), "1650", "Regular good recalculated to actual 1C price");

    // Also test «Сохранить исходные цены» (0 extra resolvePrices calls)
    await adminPage.click('[data-order-paste-btn="order"]');
    await adminPage.click('[data-order-paste-mode="original"]');
    assert.equal(resolvePricesCalls.length, 1, "Original-price paste must make 0 resolvePrices calls");
    assert.equal(await adminPage.locator('#repair-order-goods tr.order-inline-row.is-approving').count(), 4);

    // Check responsive zero overflow on Customer Order with pasted items & sticky save bar
    await adminPage.setViewportSize({ width: 1024, height: 640 });
    await checkNoOverflow(adminPage, "admin customer order paste tablet 1024x640");
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await checkNoOverflow(adminPage, "admin customer order paste mobile 390x844");
    await adminPage.setViewportSize({ width: 1440, height: 900 });

    // Save & post pasted items to Customer Order
    await adminPage.click('[data-order-save-btn="true"]');
    await adminPage.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("проведён в 1С"));
    assert.equal(applyCalls.length, 3);
    assert.equal(applyCalls[2].addItems.length, 4);
    assert.equal(applyCalls[2].addItems.some((i) => i.priceFromSupplierOrder === true && i.preserveOriginalPrice === true), true);
    await adminPage.click("dialog.repair-order[open] .repair-order-close");

    // === PART 5: Admin Barcode Scanning (USB HID burst + manual duplicate chooser) & Overall/Per-Row Discounts ===
    await adminPage.click('#repairs-mode-switch [data-repairs-mode="active"]');
    await adminPage.waitForSelector(`tr[data-repair-document-id="${workOrderId}"]`);
    await adminPage.click(`tr[data-repair-document-id="${workOrderId}"] .repair-order-link`);
    await adminPage.waitForSelector('dialog.repair-order[open] [data-order-scan-btn="goods"]');

    // Focus dialog heading (simulating normal open modal without typing in any input) and emit a USB HID barcode burst!
    await adminPage.locator("#repair-order-title").focus();
    // 1) Scan existing committed Oil (4601234567890) -> increments quantity 2 -> 3 (1C behavior!)
    await adminPage.keyboard.type("4601234567890", { delay: 5 });
    await adminPage.keyboard.press("Enter");
    await adminPage.waitForFunction(() => document.querySelector(".order-clipboard-banner")?.textContent?.includes("количество в заказе увеличено до 3"));

    // 2) Scan a brand new item (4609999999999 -> Filter) -> adds new staged row at top!
    await adminPage.locator("#repair-order-title").focus();
    await adminPage.keyboard.type("4609999999999", { delay: 5 });
    await adminPage.keyboard.press("Enter");
    await adminPage.waitForSelector('#repair-order-goods tr.order-inline-row.is-approving');
    assert.match(await adminPage.locator('#repair-order-goods tr.order-inline-row >> nth=0').innerText(), /Фильтр масляный Toyota/);

    // 3) Scan same new item again -> increments staged row quantity 1 -> 2!
    await adminPage.locator("#repair-order-title").focus();
    await adminPage.keyboard.type("4609999999999", { delay: 5 });
    await adminPage.keyboard.press("Enter");
    await adminPage.waitForFunction(() => document.querySelector(".order-clipboard-banner")?.textContent?.includes("увеличено до 2"));

    // 4) Open manual scan bar via «Сканер» button and enter duplicate barcode 4600000000002 -> duplicate chooser appears
    await adminPage.click('[data-order-scan-btn="goods"]');
    await adminPage.fill('[data-order-barcode-input="true"]', "4600000000002");
    await adminPage.locator('[data-order-barcode-manual="true"] button[type="submit"]').click();
    await adminPage.waitForSelector('[data-order-barcode-duplicates="true"]');
    // Pick 2nd item (Датчик давления масла)
    await adminPage.locator('[data-order-barcode-duplicates="true"] .order-composer__option >> nth=1').click();
    assert.equal(await adminPage.locator('#repair-order-goods tr.order-inline-row.is-approving').count(), 2);

    // 5) Discounts: set overall goods discount = 10% -> applies to all goods (committed + new), updates live footer!
    await adminPage.locator('[data-order-total-discount-pct="true"]').fill("10");
    await adminPage.locator('[data-order-total-discount-pct="true"]').press("Enter");
    await adminPage.waitForFunction(() => document.querySelector('[data-order-total-discount-pct="true"]')?.value === "10");

    // Verify per-row discount editing: click discount trigger on committed Oil row and set 500 ₽
    const oilCommittedRow = adminPage.locator("#repair-order-goods tr.order-committed-row").nth(0);
    await oilCommittedRow.locator("[data-order-committed-discount-btn]").click();
    const rowDiscAmtInput = oilCommittedRow.locator('[data-order-committed-discount-amt="true"]');
    await rowDiscAmtInput.fill("500");
    await rowDiscAmtInput.blur();
    await oilCommittedRow.locator("[data-order-committed-done]").click();
    // Verify footer shows live «Ручная скидка»
    assert.match(await adminPage.locator("dialog.repair-order[open] .repair-order-footer").innerText(), /Ручная скидка/);

    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "09-admin-barcode-discounts-desktop.png") });
    }
    await adminPage.setViewportSize({ width: 1024, height: 640 });
    await checkNoOverflow(adminPage, "admin barcode discounts tablet 1024x640");
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await checkNoOverflow(adminPage, "admin barcode discounts mobile 390x844");
    await adminPage.setViewportSize({ width: 1440, height: 900 });

    // Click «Провести» at top!
    await adminPage.click('[data-order-save-btn="true"]');
    await adminPage.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("проведён в 1С"));
    assert.equal(applyCalls.length, 4);
    assert.equal(applyCalls[3].addItems.length, 2, "2 newly scanned goods added");
    assert.equal(applyCalls[3].updateItems.length, 1, "committed oil updated (qty=3, discountAmount=500)");
    assert.equal(applyCalls[3].updateItems[0].quantity, 3);
    assert.equal(applyCalls[3].updateItems[0].discountAmount, 500);
    assert.equal(applyCalls[3].updateItems[0].discountMode, "amount");
    await adminPage.click("dialog.repair-order[open] .repair-order-close");

    // === PART 6: Senior Mechanic proposes corrections on committed goods & work -> Admin reviews & approves/rejects ===
    const mechCtx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await mechCtx2.addInitScript(() => localStorage.setItem("autoservice.desktopWorkspaceEnabled", "0"));
    const mechPage2 = await mechCtx2.newPage();
    mechPage2.on("pageerror", (err) => pageErrors.push(`mech2 pageerror: ${err.message}`));

    await mechPage2.goto(origin);
    await mechPage2.fill("#auth-fio", "Старший Механик");
    await mechPage2.fill("#auth-password", "user-pass");
    await mechPage2.click("#auth-login-button");
    await mechPage2.waitForSelector(`tr[data-repair-document-id="${workOrderId}"]`);
    await mechPage2.click(`tr[data-repair-document-id="${workOrderId}"] .repair-order-link`);
    await mechPage2.waitForSelector("#repair-order-goods tr.order-committed-row");

    // Mechanic clicks [ ✎ ] on committed Oil row and proposes quantity 3 -> 4
    const mechOilRow = mechPage2.locator("#repair-order-goods tr.order-committed-row >> nth=0");
    await mechOilRow.locator("[data-order-committed-edit]").click();
    await mechOilRow.locator("[data-order-committed-qty]").fill("4");
    await mechOilRow.locator("[data-order-committed-done]").click();
    assert.equal(await mechPage2.locator("#repair-order-goods tr.order-committed-row.is-mechanic-correction").count(), 1);

    // Mechanic switches to Works tab and proposes deleting the committed work row via [ × ]
    await mechPage2.click("#repair-order-work-tab");
    await mechPage2.locator("#repair-order-work tr.order-committed-row").nth(0).locator("[data-order-committed-delete]").click();
    assert.equal(await mechPage2.locator("#repair-order-work tr.order-committed-row.is-removing").count(), 1);
    if (screenshotDir) {
      await mechPage2.click("#repair-order-goods-tab");
      await mechPage2.screenshot({ path: join(screenshotDir, "10-mechanic-committed-correction-desktop.png") });
    }

    // Mechanic clicks «Сохранить» at top -> saves correction drafts!
    assert.equal(await mechPage2.locator('[data-order-save-btn="true"]').textContent(), "Сохранить");
    await mechPage2.click('[data-order-save-btn="true"]');
    await mechPage2.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("Черновики сохранены"));
    await mechPage2.click("dialog.repair-order[open] .repair-order-close");
    await mechCtx2.close();

    // Admin reopens Work Order, sees «Корректировка строки» with diff & «Запрос на удаление»
    await adminPage.click("#repairs-refresh");
    await adminPage.click(`tr[data-repair-document-id="${workOrderId}"] .repair-order-link`);
    await adminPage.waitForSelector("#repair-order-goods tr.order-table-row--draft .order-draft-row__diff");
    assert.match(await adminPage.locator("#repair-order-goods tr.order-table-row--draft").innerText(), /Корректировка строки/);
    assert.match(await adminPage.locator("#repair-order-goods tr.order-table-row--draft .order-draft-row__diff").innerText(), /Кол-во: 3 → 4/);
    if (screenshotDir) {
      await adminPage.screenshot({ path: join(screenshotDir, "11-admin-review-corrections-desktop.png") });
    }
    // Approve goods edit correction
    await adminPage.locator('#repair-order-goods tr.order-table-row--draft button:has-text("Принять правку")').click();

    // Switch to Works tab: see «Запрос на удаление» and reject it
    await adminPage.click("#repair-order-work-tab");
    assert.match(await adminPage.locator("#repair-order-work tr.order-table-row--draft").innerText(), /Запрос на удаление/);
    await adminPage.locator('#repair-order-work tr.order-table-row--draft button:has-text("Отклонить")').click();

    // Click «Провести» -> applies goods correction (qty -> 4) & keeps work!
    await adminPage.click('[data-order-save-btn="true"]');
    await adminPage.waitForFunction(() => document.querySelector(".order-save-bar__feedback--success")?.textContent?.includes("проведён в 1С"));
    assert.equal(applyCalls.length, 5);
    assert.equal(applyCalls[4].approveDrafts.length, 1);
    assert.equal(applyCalls[4].rejectDraftIds.length, 1);
    assert.equal(workOrderDetails.goods[0].quantity, 4, "Approved mechanic edit updated committed goods quantity to 4");
    assert.equal(workOrderDetails.work.length, 1, "Rejected delete request preserved committed work row");
    await adminPage.click("dialog.repair-order[open] .repair-order-close");

    await adminCtx.close();
    assert.deepEqual(pageErrors, [], `Unexpected browser runtime errors: ${pageErrors.join("; ")}`);
  } finally {
    stopWorkers = true;
    await browser?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous[0] === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous[0];
    if (previous[1] === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
});
