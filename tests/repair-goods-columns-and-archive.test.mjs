import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

const secret = "repair-goods-columns-and-archive-secret";
const json = (data, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(data),
});

async function withServer(run) {
  const dir = await mkdtemp(join(tmpdir(), "repair-goods-cols-archive-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  const dbPath = process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(dbPath, "Администратор", "admin-secret-pass");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (path, init) => fetch(`${origin}${path}`, init);
    const login = async (fio, password = "admin-secret-pass") => {
      const res = await request("/api/auth/login", { method: "POST", ...json({ fio, password }) });
      assert.equal(res.status, 200);
      return { Cookie: res.headers.get("set-cookie").split(";")[0] };
    };
    const sendCard = (card) => request("/api/integration/1c/repairs", {
      method: "POST",
      ...json(card, { Authorization: `Bearer ${secret}` }),
    });
    await run({ origin, request, login, sendCard });
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous[0] === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous[0];
    if (previous[1] === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
}

test("position goodsColumns and canViewArchive validate, persist, redact server responses, and gate archive endpoints", async () => {
  await withServer(async ({ request, login, sendCard }) => {
    const admin = await login("Администратор");
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, admin) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const claimStock = async (version = 46, waitSeconds = 1) => {
      const res = await request(`/api/integration/1c/nomenclature/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(res.status, 200);
      return (await res.json()).request;
    };
    const completeStock = async (job, extra = {}) => {
      const res = await request("/api/integration/1c/nomenclature/stock-results", {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, ...extra }, workerHeaders),
      });
      assert.equal(res.status, 200);
    };

    // 1. Validation rejects non-boolean canViewArchive and non-boolean goodsColumns fields
    assert.equal((await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Невалид архив",
        hideArticle: false,
        hideBrand: false,
        repairSettings: { statuses: [], showStatus: true, showAssignee: true, canViewArchive: "yes" },
      }, admin),
    })).status, 400);

    assert.equal((await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Невалид столбцы",
        hideArticle: false,
        hideBrand: false,
        repairSettings: { statuses: [], showStatus: true, showAssignee: true, goodsColumns: { stock: "no" } },
      }, admin),
    })).status, 400);

    // 2. Create restricted position (no archive, stock/incoming/returnDays/discount/noWriteOff/noAccounting/tax/performer/seller hidden)
    const createPos = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Механик без склада",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canAddOrderDrafts: true,
        repairSettings: {
          statuses: [],
          showStatus: true,
          showAssignee: true,
          canViewArchive: false,
          goodsColumns: {
            quantity: true,
            price: true,
            stock: false,
            incoming: false,
            returnDays: false,
            discount: false,
            noWriteOff: false,
            noAccounting: false,
            tax: false,
            total: true,
            performer: false,
            seller: false,
          },
        },
      }, admin),
    });
    assert.equal(createPos.status, 201);
    const pos = (await createPos.json()).position;
    assert.equal(pos.repairSettings.canViewArchive, false);
    assert.equal(pos.repairSettings.goodsColumns.stock, false);
    assert.equal(pos.repairSettings.goodsColumns.noWriteOff, false);
    assert.equal(pos.repairSettings.goodsColumns.noAccounting, false);
    assert.equal(pos.repairSettings.goodsColumns.price, true);

    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({ fio: "Сотрудник Скрытый", password: "emp-password", permissions: ["repairs"], positionId: pos.id }, admin),
    })).status, 201);
    const emp = await login("Сотрудник Скрытый", "emp-password");

    // Session exposes repairSettings.canViewArchive & goodsColumns
    const session = await (await request("/api/auth/session", { headers: emp })).json();
    assert.equal(session.user.repairSettings.canViewArchive, false);
    assert.equal(session.user.repairSettings.goodsColumns.stock, false);

    // 3. Seed an active repair card
    const docId = randomUUID();
    const productId = randomUUID();
    const card = {
      documentId: docId,
      number: "ЗН-000901",
      date: "2026-12-19T10:00:00",
      vehicleName: "Lada Vesta | А111АА163",
      status: "В работе",
      responsibleFio: "Сотрудник Скрытый",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
      paymentStatus: "payment_required",
      amountDue: 4500,
      total: 4500,
    };
    assert.equal((await sendCard(card)).status, 200);

    // GET /api/repairs returns canViewArchive: false for restricted employee and omits it for admin
    const empList = await (await request("/api/repairs", { headers: emp })).json();
    assert.equal(empList.canViewArchive, false);
    const adminList = await (await request("/api/repairs", { headers: admin })).json();
    assert.equal(adminList.canViewArchive, undefined);

    // 4. Archive endpoints immediately reject with 403 (0 1C jobs queued!)
    assert.equal((await request("/api/repairs/archive?limit=20", { headers: emp })).status, 403);
    assert.equal((await request(`/api/repairs/archive/${docId}`, { headers: emp })).status, 403);
    assert.equal((await request(`/api/repairs/archive/${docId}/history?scope=customer`, { headers: emp })).status, 403);
    assert.equal((await request(`/api/repairs/archive/${docId}/history/documents/${randomUUID()}?type=order&grant=bad`, { headers: emp })).status, 403);
    assert.equal(await claimStock(46, 0), null, "blocked archive requests must not enqueue 1C jobs");

    // Direct open-orders/:id also rejects archived workOrder with 403 for restricted user
    const archivedId = randomUUID();
    const empArchivedReq = request(`/api/repairs/open-orders/${archivedId}`, { headers: emp });
    const archOrderJob = await claimStock(46, 2);
    assert.ok(archOrderJob);
    await completeStock(archOrderJob, {
      orderEdit: {
        view: "getOrder",
        found: true,
        documentType: "workOrder",
        card: { ...card, documentId: archivedId, status: "Завершен успешно" },
        details: {
          customer: "Клиент",
          contract: "Договор",
          mileage: 10000,
          vin: "",
          keySlot: 0,
          cashPayment: true,
          goods: [],
          work: [],
          total: 0,
          cashTotal: 0,
          discountAmount: 0,
          discountPercent: 0,
        },
        drafts: [],
      },
    });
    assert.equal((await empArchivedReq).status, 403);

    // 5. Refresh details redacts stock, stockDetails, stockColor, incoming, returnDays, discount, tax, performer, seller
    const richDetails = {
      vat: true,
      vatIncluded: true,
      vatRate: 20,
      customer: "Клиент Тест",
      contract: "Договор 1",
      mileage: 45000,
      vin: "XTA123",
      keySlot: 3,
      cashPayment: true,
      goods: [{
        rowId: randomUUID(),
        lineNumber: 1,
        name: "Фильтр масляный | MANN",
        article: "W712/95",
        productId,
        stock: 14,
        stockDetails: { original: 10, replacements: [{ name: "Фильтр аналог", article: "ALT-1", quantity: 4 }] },
        stockColor: "#16a34a",
        quantity: 2,
        price: 1500,
        original: 5,
        replacement: 2,
        returnDays: 3,
        discountPercent: 10,
        discountAmount: 300,
        total: 2700,
        seller: "Секретный Продавец",
        performer: "Петров И.И.",
        performerId: randomUUID(),
        addedAt: "2026-12-19T09:15:00",
        noWriteOff: true,
        noAccounting: false,
        tax: 450,
        rate: 20,
      }],
      work: [],
      total: 2700,
      cashTotal: 2700,
      discountAmount: 300,
      discountPercent: 10,
    };

    const claimRefreshPromise = request("/api/integration/1c/repairs/refresh/requests?waitSeconds=2", {
      headers: { Authorization: `Bearer ${secret}` },
    });
    await new Promise((r) => setTimeout(r, 30));
    const createRefresh = await request("/api/repairs/refresh", {
      method: "POST",
      ...json({ documentIds: [docId], includeDetails: true }, emp),
    });
    assert.equal(createRefresh.status, 202);
    const { refresh: empRefreshJob } = await createRefresh.json();

    const claimed = await (await claimRefreshPromise).json();
    assert.equal(claimed.request.id, empRefreshJob.id);

    assert.equal((await request("/api/integration/1c/repairs/refresh/results", {
      method: "POST",
      ...json({
        requestId: claimed.request.id,
        leaseId: claimed.request.leaseId,
        status: "success",
        repairs: [card],
        removedDocumentIds: [],
        details: richDetails,
      }, { Authorization: `Bearer ${secret}` }),
    })).status, 200);

    const empRefreshRes = await (await request(`/api/repairs/refresh/${empRefreshJob.id}`, { headers: emp })).json();
    assert.equal(empRefreshRes.refresh.goodsColumns.stock, false);
    assert.equal(empRefreshRes.refresh.goodsColumns.noWriteOff, false);
    assert.equal(empRefreshRes.refresh.goodsColumns.noAccounting, false);
    const empRow = empRefreshRes.refresh.details.goods[0];
    assert.equal(empRow.name, "Фильтр масляный | MANN");
    assert.equal(empRow.article, "W712/95");
    assert.equal(empRow.quantity, 2);
    assert.equal(empRow.price, 1500);
    assert.equal(empRow.total, 2700);
    assert.equal(empRow.stock, null, "stock must be redacted");
    assert.equal(empRow.stockDetails, undefined, "stockDetails must be redacted");
    assert.equal(empRow.stockColor, undefined, "stockColor must be redacted");
    assert.equal(empRow.original, 0, "incoming original must be redacted");
    assert.equal(empRow.replacement, 0, "incoming replacement must be redacted");
    assert.equal(empRow.returnDays, null, "returnDays must be redacted");
    assert.equal(empRow.discountPercent, 0, "discountPercent must be redacted");
    assert.equal(empRow.discountAmount, 0, "discountAmount must be redacted");
    assert.equal(empRow.tax, undefined, "tax must be redacted");
    assert.equal(empRow.performer, undefined, "performer must be redacted");
    assert.equal(empRow.seller, "", "seller must be redacted");
    assert.equal(empRow.addedAt, undefined, "addedAt must be redacted");

    // Incoming endpoint is also blocked when incoming column is hidden
    const incomingBlocked = await request(`/api/repairs/refresh/${empRefreshJob.id}/incoming?product=${productId}&side=original`, { headers: emp });
    assert.equal(incomingBlocked.status, 404);

    // 6. Catalog search redacts stock when stock column is hidden
    const catReq = request("/api/repairs/catalog-search?itemType=goods&query=фильтр", { headers: emp });
    const catJob = await claimStock(46, 2);
    assert.ok(catJob);
    await completeStock(catJob, {
      orderEdit: {
        view: "searchCatalog",
        itemType: "goods",
        items: [{ id: productId, name: "Фильтр масляный", article: "W712/95", brand: "MANN", itemType: "goods", stock: 14, price: 1500 }],
      },
    });
    const catBody = await (await catReq).json();
    assert.equal(catBody.items[0].stock, null, "catalog search must not leak stock when stock column is hidden");

    // 7. Admin still receives full unredacted stock and has no goodsColumns restriction
    const adminClaimPromise = request("/api/integration/1c/repairs/refresh/requests?waitSeconds=2", {
      headers: { Authorization: `Bearer ${secret}` },
    });
    await new Promise((r) => setTimeout(r, 30));
    const adminRefreshCreate = await (await request("/api/repairs/refresh", {
      method: "POST",
      ...json({ documentIds: [docId], includeDetails: true }, admin),
    })).json();
    const adminClaimed = await (await adminClaimPromise).json();
    assert.equal((await request("/api/integration/1c/repairs/refresh/results", {
      method: "POST",
      ...json({
        requestId: adminClaimed.request.id,
        leaseId: adminClaimed.request.leaseId,
        status: "success",
        repairs: [card],
        removedDocumentIds: [],
        details: richDetails,
      }, { Authorization: `Bearer ${secret}` }),
    })).status, 200);
    const adminRefreshRes = await (await request(`/api/repairs/refresh/${adminRefreshCreate.refresh.id}`, { headers: admin })).json();
    assert.equal(adminRefreshRes.refresh.goodsColumns, undefined);
    assert.equal(adminRefreshRes.refresh.details.goods[0].stock, 14);
    assert.equal(adminRefreshRes.refresh.details.goods[0].stockColor, "#16a34a");
    assert.equal(adminRefreshRes.refresh.details.goods[0].seller, "Секретный Продавец");

    // 8. Admin enables archive on the position -> employee can now access /api/repairs/archive
    assert.equal((await request("/api/users/positions", {
      method: "PATCH",
      ...json({
        ...pos,
        repairSettings: { ...pos.repairSettings, canViewArchive: true },
      }, admin),
    })).status, 200);
    const empListAfter = await (await request("/api/repairs", { headers: emp })).json();
    assert.equal(empListAfter.canViewArchive, undefined);
    const empArchiveAfterReq = request("/api/repairs/archive?limit=20", { headers: emp });
    const archAfterJob = await claimStock(46, 2);
    assert.ok(archAfterJob);
    await completeStock(archAfterJob, {
      customers: { view: "archiveOrders", items: [], hasMore: false, offset: 0, limit: 20, totalCount: 0 },
    });
    assert.equal((await empArchiveAfterReq).status, 200);
  });
});

test("mechanic assigned only on goods rows sees only their own goods, overall total, and ownGoodsScope metadata", async () => {
  await withServer(async ({ request, login, sendCard }) => {
    const admin = await login("Администратор");
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, admin) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const claimStock = async (version = 46, waitSeconds = 1) => {
      const res = await request(`/api/integration/1c/nomenclature/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(res.status, 200);
      return (await res.json()).request;
    };
    const completeStock = async (job, extra = {}) => {
      const res = await request("/api/integration/1c/nomenclature/stock-results", {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false, ...extra }, workerHeaders),
      });
      assert.equal(res.status, 200);
    };

    // Restricted position that ALSO hides performer column (must still filter own goods BEFORE redacting performer!)
    const posRes = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Механик узкий",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: false,
        repairSettings: {
          statuses: [],
          showStatus: false,
          showAssignee: false,
          canViewArchive: true,
          goodsColumns: {
            quantity: true, price: true, stock: false, incoming: false, returnDays: false,
            discount: false, noWriteOff: false, noAccounting: false, tax: false, total: true,
            performer: false, seller: false,
          },
        },
      }, admin),
    });
    assert.equal(posRes.status, 201);
    const posId = (await posRes.json()).position.id;

    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({ fio: "Белякин Сергей Александрович", password: "mech-password", permissions: ["repairs"], positionId: posId }, admin),
    })).status, 201);
    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({ fio: "Мусин Максим Владимирович", password: "mech-password", permissions: ["repairs"], positionId: posId }, admin),
    })).status, 201);

    const belyakin = await login("Белякин Сергей Александрович", "mech-password");
    const musin = await login("Мусин Максим Владимирович", "mech-password");

    const docId = randomUUID();
    const ownProductId = randomUUID();
    const otherProductId = randomUUID();
    const card = {
      documentId: docId,
      number: "ЗН-001050",
      date: "2026-12-19T12:00:00",
      vehicleName: "Lada Granta | Е555ЕЕ163",
      status: "В работе",
      responsibleFio: "Мусин Максим Владимирович",
      goodsPerformers: ["Белякин Сергей Александрович", "Мусин Максим Владимирович"],
      goodsReadiness: { totalPositions: 2, availablePositions: 2 },
      paymentStatus: "payment_required",
      amountDue: 15128,
      total: 15128,
    };
    assert.equal((await sendCard(card)).status, 200);

    const fullDetails = {
      customer: "Иванов П.П.",
      contract: "Lada Granta | Е555ЕЕ163",
      mileage: 82000,
      vin: "",
      keySlot: 2,
      cashPayment: true,
      total: 15128,
      cashTotal: 14500,
      cardTotal: 15128,
      paidAmount: 0,
      discountAmount: 0,
      discountPercent: 0,
      goods: [
        {
          rowId: randomUUID(), lineNumber: 1, productId: ownProductId,
          name: "Тормозные колодки передние", article: "TRW-100",
          stock: 10, quantity: 1, price: 4200, original: 0, replacement: 0,
          returnDays: null, discountPercent: 0, discountAmount: 0, total: 4200,
          seller: "Кладовщик", performer: "Белякин Сергей Александрович",
        },
        {
          rowId: randomUUID(), lineNumber: 2, productId: otherProductId,
          name: "Масло моторное чужое", article: "OIL-999",
          stock: 20, quantity: 1, price: 7300, original: 0, replacement: 0,
          returnDays: null, discountPercent: 0, discountAmount: 0, total: 7300,
          seller: "Кладовщик", performer: "Мусин Максим Владимирович",
        },
      ],
      work: [
        {
          rowId: randomUUID(), lineNumber: 1,
          name: "Замена масла", performer: "Мусин Максим Владимирович",
          price: 3628, hours: 1, multiplier: 1, total: 3628, seller: "Мастер",
        },
      ],
    };

    // 1. Active refresh as Belyakin (goods performer only) -> sees ONLY his 1 good + full total 15128 + ownGoodsScope
    const claimPromise = request("/api/integration/1c/repairs/refresh/requests?waitSeconds=2", {
      headers: { Authorization: `Bearer ${secret}` },
    });
    await new Promise((r) => setTimeout(r, 30));
    const refreshCreate = await request("/api/repairs/refresh", {
      method: "POST",
      ...json({ documentIds: [docId], includeDetails: true }, belyakin),
    });
    assert.equal(refreshCreate.status, 202);
    const { refresh: jobInfo } = await refreshCreate.json();
    const claimed = await (await claimPromise).json();
    assert.equal((await request("/api/integration/1c/repairs/refresh/results", {
      method: "POST",
      ...json({
        requestId: claimed.request.id, leaseId: claimed.request.leaseId, status: "success",
        repairs: [card], removedDocumentIds: [], details: fullDetails,
      }, { Authorization: `Bearer ${secret}` }),
    })).status, 200);

    const belyakinRes = await (await request(`/api/repairs/refresh/${jobInfo.id}`, { headers: belyakin })).json();
    assert.equal(belyakinRes.refresh.details.goods.length, 1);
    assert.equal(belyakinRes.refresh.details.goods[0].name, "Тормозные колодки передние");
    assert.equal(belyakinRes.refresh.details.goods[0].performer, undefined, "performer column still redacted after filtering");
    assert.equal(belyakinRes.refresh.details.work.length, 0);
    assert.equal(belyakinRes.refresh.details.total, 15128, "overall work-order total preserved");
    assert.deepEqual(belyakinRes.refresh.ownGoodsScope, {
      responsibleFio: "Мусин Максим Владимирович",
      ownGoodsCount: 1,
      totalGoodsCount: 2,
      totalWorkCount: 1,
    });

    // 2. Direct open-orders/:id (archived work order) as Belyakin -> same own-goods filtering + overall total
    await claimStock(46, 0);
    const archId = randomUUID();
    const archReq = request(`/api/repairs/open-orders/${archId}`, { headers: belyakin });
    const archJob = await claimStock(46, 2);
    assert.ok(archJob);
    await completeStock(archJob, {
      orderEdit: {
        view: "getOrder",
        found: true,
        documentType: "workOrder",
        card: { ...card, documentId: archId, status: "Завершен успешно" },
        details: fullDetails,
        drafts: [],
      },
    });
    const archBody = await (await archReq).json();
    assert.equal(archBody.details.goods.length, 1);
    assert.equal(archBody.details.goods[0].name, "Тормозные колодки передние");
    assert.equal(archBody.details.work.length, 0);
    assert.equal(archBody.details.total, 15128);
    assert.deepEqual(archBody.ownGoodsScope, {
      responsibleFio: "Мусин Максим Владимирович",
      ownGoodsCount: 1,
      totalGoodsCount: 2,
      totalWorkCount: 1,
    });

    // 3. Header owner Musin sees ALL goods and works without ownGoodsScope
    const musinClaim = request("/api/integration/1c/repairs/refresh/requests?waitSeconds=2", {
      headers: { Authorization: `Bearer ${secret}` },
    });
    await new Promise((r) => setTimeout(r, 30));
    const musinCreate = await (await request("/api/repairs/refresh", {
      method: "POST",
      ...json({ documentIds: [docId], includeDetails: true }, musin),
    })).json();
    const musinClaimed = await (await musinClaim).json();
    assert.equal((await request("/api/integration/1c/repairs/refresh/results", {
      method: "POST",
      ...json({
        requestId: musinClaimed.request.id, leaseId: musinClaimed.request.leaseId, status: "success",
        repairs: [card], removedDocumentIds: [], details: fullDetails,
      }, { Authorization: `Bearer ${secret}` }),
    })).status, 200);
    const musinRes = await (await request(`/api/repairs/refresh/${musinCreate.refresh.id}`, { headers: musin })).json();
    assert.equal(musinRes.refresh.details.goods.length, 2);
    assert.equal(musinRes.refresh.details.work.length, 1);
    assert.equal(musinRes.refresh.ownGoodsScope, undefined);
  });
});
