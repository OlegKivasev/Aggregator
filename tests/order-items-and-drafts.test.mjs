import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

const secret = "isolated-order-items-and-drafts-secret";
const json = (data, headers = {}) => ({
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(data),
});

async function withServer(run) {
  const dir = await mkdtemp(join(tmpdir(), "order-items-drafts-"));
  const previous = [process.env.GARAGE_DB_PATH, process.env.ONEC_REPAIRS_INTEGRATION_SECRET];
  const dbPath = process.env.GARAGE_DB_PATH = join(dir, "garage.sqlite");
  process.env.ONEC_REPAIRS_INTEGRATION_SECRET = secret;
  const auth = new UserAuthService(dbPath, "Администратор", "test-admin-password");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = async (path, init) => {
      try {
        return await fetch(`${origin}${path}`, init);
      } catch (error) {
        throw new Error(`Fetch ${init?.method ?? "GET"} ${path} failed: ${error?.cause?.message || error?.message}`, { cause: error });
      }
    };
    const login = async (fio, password = "test-admin-password") => {
      const response = await request("/api/auth/login", { method: "POST", ...json({ fio, password }) });
      assert.equal(response.status, 200);
      return { Cookie: response.headers.get("set-cookie").split(";")[0] };
    };
    const sendCard = (card) => request("/api/integration/1c/repairs", {
      method: "POST",
      ...json(card, { Authorization: `Bearer ${secret}` }),
    });
    await run({ request, login, sendCard, dbPath });
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (previous[0] === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previous[0];
    if (previous[1] === undefined) delete process.env.ONEC_REPAIRS_INTEGRATION_SECRET; else process.env.ONEC_REPAIRS_INTEGRATION_SECRET = previous[1];
    await rm(dir, { recursive: true, force: true });
  }
}

test("position canAddOrderDrafts, worker v34 gating, senior mechanic draft workflow, and admin permanent apply with posting", async () => {
  await withServer(async ({ request, login, sendCard }) => {
    const adminCookie = await login("Администратор");
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, adminCookie) })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    const claimStock = async (version, waitSeconds = 0) => {
      const response = await request(`/api/integration/1c/nomenclature/requests?stock=${version}&waitSeconds=${waitSeconds}`, { headers: workerHeaders });
      assert.equal(response.status, 200);
      return (await response.json()).request;
    };
    const completeStock = async (job, orderEdit, status = "completed") => {
      const res = await request("/api/integration/1c/nomenclature/stock-results", {
        method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status, products: [], hasMore: false, ...(orderEdit ? { orderEdit } : {}) }, workerHeaders),
      });
      assert.equal(res.status, 200, `completeStock failed: ${await res.clone().text()}`);
      return res;
    };

    // 1. Create positions: Senior Mechanic (with canAddOrderDrafts + hideArticle) & Regular Mechanic (without)
    const seniorPosRes = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Старший механик",
        hideArticle: true,
        hideBrand: true,
        showAllOpenRepairs: false,
        canAddOrderDrafts: true,
      }, adminCookie),
    });
    assert.equal(seniorPosRes.status, 201);
    const seniorPos = (await seniorPosRes.json()).position;
    assert.equal(seniorPos.canAddOrderDrafts, true);

    const regularPosRes = await request("/api/users/positions", {
      method: "POST",
      ...json({
        name: "Механик",
        hideArticle: false,
        hideBrand: false,
        showAllOpenRepairs: true,
        canAddOrderDrafts: false,
      }, adminCookie),
    });
    assert.equal(regularPosRes.status, 201);
    const regularPos = (await regularPosRes.json()).position;
    assert.equal(regularPos.canAddOrderDrafts, undefined);

    // 2. Create users
    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({ fio: "Старший Механик", password: "user-pass", permissions: ["repairs"], positionId: seniorPos.id }, adminCookie),
    })).status, 201);
    assert.equal((await request("/api/users", {
      method: "POST",
      ...json({ fio: "Обычный Механик", password: "user-pass", permissions: ["repairs"], positionId: regularPos.id }, adminCookie),
    })).status, 201);

    const seniorCookie = await login("Старший Механик", "user-pass");
    const regularCookie = await login("Обычный Механик", "user-pass");

    // 3. Seed two work orders: one visible to Senior Mechanic, one hidden from Senior Mechanic
    const ownWorkOrder = {
      documentId: randomUUID(),
      number: "ЗН-101",
      date: "2026-12-10T09:00:00",
      vehicleName: "Toyota Camry | А101ВС163",
      status: "В работе",
      responsibleFio: "Старший Механик",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
    };
    const hiddenWorkOrder = {
      documentId: randomUUID(),
      number: "ЗН-102",
      date: "2026-12-10T09:10:00",
      vehicleName: "Kia Rio | Е202КХ163",
      status: "В работе",
      responsibleFio: "Другой Мастер",
      goodsReadiness: { totalPositions: 1, availablePositions: 1 },
    };
    assert.equal((await sendCard(ownWorkOrder)).status, 200);
    assert.equal((await sendCard(hiddenWorkOrder)).status, 200);

    // 4. Verify capability flags in GET /api/repairs
    const seniorRepairs = await (await request("/api/repairs", { headers: seniorCookie })).json();
    assert.equal(seniorRepairs.canEditDrafts, true);
    assert.equal(seniorRepairs.canEditPermanent, undefined);

    const regularRepairs = await (await request("/api/repairs", { headers: regularCookie })).json();
    assert.equal(regularRepairs.canEditDrafts, undefined);
    assert.equal(regularRepairs.canEditPermanent, undefined);

    const adminRepairs = await (await request("/api/repairs", { headers: adminCookie })).json();
    assert.equal(adminRepairs.canEditPermanent, true);
    assert.equal(adminRepairs.canEditDrafts, true);

    // 5. Verify access denials before touching 1C
    assert.equal((await request(`/api/repairs/catalog-search?documentId=${ownWorkOrder.documentId}&itemType=goods&query=фильтр`, { headers: regularCookie })).status, 403);
    assert.equal((await request(`/api/repairs/${ownWorkOrder.documentId}/drafts`, {
      method: "POST",
      ...json({ add: [{ itemType: "goods", productId: null, name: "Фильтр", quantity: 1 }] }, regularCookie),
    })).status, 403);
    assert.equal((await request(`/api/repairs/${hiddenWorkOrder.documentId}/drafts`, {
      method: "POST",
      ...json({ add: [{ itemType: "goods", productId: null, name: "Фильтр", quantity: 1 }] }, seniorCookie),
    })).status, 403);
    assert.equal((await request(`/api/repairs/${ownWorkOrder.documentId}/apply`, {
      method: "POST",
      ...json({ rejectDraftIds: [randomUUID()] }, seniorCookie),
    })).status, 403);
    assert.equal((await request("/api/repairs/works", {
      method: "POST",
      ...json({ name: "Диагностика" }, seniorCookie),
    })).status, 403);
    // Admin without 1C user receives 409 on apply
    assert.equal((await request(`/api/repairs/${ownWorkOrder.documentId}/apply`, {
      method: "POST",
      ...json({ rejectDraftIds: [randomUUID()] }, adminCookie),
    })).status, 409);

    // 6. Worker version gating: stock=33 rejects immediately with 503
    assert.equal(await claimStock(33, 0), null);
    const v33Res = await request("/api/repairs/open-orders", { headers: seniorCookie });
    assert.equal(v33Res.status, 503);
    assert.match((await v33Res.json()).message, /Обновите расширение/);

    // Upgrade worker to stock=34
    assert.equal(await claimStock(34, 0), null);

    // 7. Catalog search respects position hideArticle/hideBrand for senior mechanic
    const productId = randomUUID();
    const searchPending = request(
      `/api/repairs/catalog-search?documentId=${ownWorkOrder.documentId}&itemType=goods&query=фильтр`,
      { headers: seniorCookie },
    );
    const searchJob = await claimStock(34, 2);
    assert.equal(searchJob.options.orderEdit.action, "searchCatalog");
    assert.equal(searchJob.options.orderEdit.itemType, "goods");
    await completeStock(searchJob, {
      view: "searchCatalog",
      itemType: "goods",
      items: [{ id: productId, itemType: "goods", name: "Фильтр масляный", article: "OC-196", brand: "Mahle", price: 650, stock: 8 }],
    });
    const searchRes = await searchPending;
    assert.equal(searchRes.status, 200);
    assert.match(searchRes.headers.get("server-timing") ?? "", /repairs-orders;dur=/);
    const searchData = await searchRes.json();
    assert.equal(searchData.items.length, 1);
    assert.equal(searchData.items[0].article, "");
    assert.equal(searchData.items[0].brand, "");
    assert.equal(searchData.items[0].price, 650);

    // 8. Senior mechanic saves one existing draft + one missing-from-1C draft (light red)
    const draftExistingId = randomUUID();
    const draftMissingId = randomUUID();
    const saveDraftsPending = request(`/api/repairs/${ownWorkOrder.documentId}/drafts`, {
      method: "POST",
      ...json({
        add: [
          { itemType: "goods", productId, name: "Фильтр масляный", quantity: 2, price: 650 },
          { itemType: "goods", productId: null, name: "Датчик редкий XYZ", quantity: 1, comment: "нужен оригинал" },
        ],
        update: [],
        remove: [],
      }, seniorCookie),
    });
    const draftJob = await claimStock(34, 2);
    assert.equal(draftJob.options.orderEdit.action, "saveDrafts");
    assert.equal(draftJob.options.orderEdit.authorName, "Старший Механик");
    assert.equal(draftJob.options.orderEdit.add.length, 2);
    await completeStock(draftJob, {
      view: "saveDrafts",
      ok: true,
      documentId: ownWorkOrder.documentId,
      draftsCount: 2,
      missingDraftsCount: 1,
      card: { ...ownWorkOrder, draftsCount: 2, missingDraftsCount: 1 },
      drafts: [
        {
          id: draftExistingId, itemType: "goods", productId, existsInBase: true,
          name: "Фильтр масляный", enteredName: "Фильтр масляный", article: "OC-196", quantity: 2, price: 650,
          performerId: "", performerName: "", authorName: "Старший Механик",
          addedAt: "2026-12-10T10:00:00", comment: "",
        },
        {
          id: draftMissingId, itemType: "goods", productId: "", existsInBase: false,
          name: "Датчик редкий XYZ", enteredName: "Датчик редкий XYZ", article: "", quantity: 1, price: 0,
          performerId: "", performerName: "", authorName: "Старший Механик",
          addedAt: "2026-12-10T10:00:00", comment: "нужен оригинал",
        },
      ],
    });
    const saveDraftsRes = await saveDraftsPending;
    assert.equal(saveDraftsRes.status, 200);
    const savedDrafts = await saveDraftsRes.json();
    assert.equal(savedDrafts.draftsCount, 2);
    assert.equal(savedDrafts.missingDraftsCount, 1);
    assert.equal(savedDrafts.drafts[0].article, "", "hideArticle hides draft article for senior mechanic");
    assert.equal(savedDrafts.drafts[1].existsInBase, false);

    // SQLite card now reflects draftsCount & missingDraftsCount!
    const refreshedAdminList = await (await request("/api/repairs", { headers: adminCookie })).json();
    const updatedCard = refreshedAdminList.repairs.find((r) => r.documentId === ownWorkOrder.documentId);
    assert.equal(updatedCard.draftsCount, 2);
    assert.equal(updatedCard.missingDraftsCount, 1);

    // 9. Assign 1C user to Admin and test createWork + applyAdminChanges (mandatory posting)
    const usersList = (await (await request("/api/users", { headers: adminCookie })).json()).users;
    const adminUser = usersList.find((u) => u.isAdmin);
    const adminOneCId = randomUUID();
    const patchAdmin = await request("/api/users", {
      method: "PATCH",
      ...json({
        id: adminUser.id,
        fio: adminUser.fio,
        permissions: adminUser.permissions,
        oneCUser: { id: adminOneCId, name: "Администратор 1С" },
      }, adminCookie),
    });
    assert.equal(patchAdmin.status, 200);

    const headerPath = "/api/repairs/" + ownWorkOrder.documentId;
    const headerOptions = headerPath + "/header-options?field=responsibleId";
    const applyHeader = (header, cookie = adminCookie) => request(headerPath + "/apply", {
      method: "POST", ...json({ header }, cookie),
    });
    assert.equal((await request(headerOptions, { headers: seniorCookie })).status, 403);
    assert.equal((await applyHeader({ mileage: 100 }, seniorCookie)).status, 403);
    for (const header of [{ number: "123456789012" }, { keySlot: -1 }, { mileage: 1.5 },
      { paidAt: "2026-02-31T12:15:00" }, { status: "Завершён" }, { customerId: randomUUID() },
      { vin: null, previousVin: "", expectedCustomerId: randomUUID() },
      { contractId: randomUUID(), vin: "TEST", previousVin: "", expectedCustomerId: randomUUID() },
      { phone: "81111111111", expectedCustomerId: randomUUID() },
      { paidAmount: 123 }, { certificates: [{ id: randomUUID(), amount: -1 }] }]) {
      assert.equal((await applyHeader(header)).status, 400);
    }
    await claimStock(36, 0);
    assert.equal((await applyHeader({ mileage: 100 })).status, 503);
    assert.equal((await request(headerOptions, { headers: adminCookie })).status, 503);
    await claimStock(37, 0);
    const lookup = request(headerOptions, { headers: adminCookie });
    const lookupJob = await claimStock(37, 2);
    assert.equal(lookupJob.options.orderEdit.field, "responsibleId");
    const employee = { id: randomUUID(), name: "Новый сотрудник" };
    await completeStock(lookupJob, { view: "headerOptions", items: [employee] });
    assert.deepEqual(await (await lookup).json(), { items: [employee] });
    const header = { status: "Готов к проверке", number: "НФНФ-002494", mileage: 0, keySlot: 11,
      date: "2026-12-10T10:49:22", finishedAt: "", paidAt: "2026-12-11T16:44:00",
      customerId: randomUUID(), contractId: randomUUID(), responsibleId: employee.id,
      organizationId: randomUUID(), kindId: randomUUID(), cashPayment: true,
      certificates: [{ id: randomUUID(), amount: 350.25 }] };
    const headerPending = applyHeader(header);
    const headerJob = await claimStock(37, 2);
    assert.deepEqual(headerJob.options.orderEdit.header, header);
    await completeStock(headerJob, { view: "applyAdminChanges", ok: false, error: "Документ занят" });
    assert.equal((await headerPending).status, 400);

    const newWorkId = randomUUID();
    const createWorkPending = request("/api/repairs/works", {
      method: "POST",
      ...json({ name: "Замена датчика XYZ", price: 1500 }, adminCookie),
    });
    const createWorkJob = await claimStock(34, 2);
    assert.equal(createWorkJob.options.orderEdit.action, "createWork");
    await completeStock(createWorkJob, {
      view: "createWork",
      ok: true,
      created: true,
      work: { id: newWorkId, name: "Замена датчика XYZ", price: 1500 },
    });
    const createWorkRes = await createWorkPending;
    assert.equal(createWorkRes.status, 201);
    assert.equal((await createWorkRes.json()).work.id, newWorkId);

    const contacts = { phone: "81111111111", previousPhone: "", vin: "XTT390995G1234567", previousVin: "",
      expectedCustomerId: randomUUID(), expectedContractId: randomUUID() };
    const applyPending = request(`/api/repairs/${ownWorkOrder.documentId}/apply`, {
      method: "POST",
      ...json({
        header: contacts,
        addItems: [{ itemType: "work", productId: newWorkId, quantity: 1, price: 1500 }],
        approveDrafts: [{ draftId: draftExistingId, productId, quantity: 2, price: 650 }],
        rejectDraftIds: [draftMissingId],
        linkDrafts: [],
      }, adminCookie),
    });
    const applyJob = await claimStock(37, 2);
    assert.deepEqual(applyJob.options.orderEdit.header, contacts);
    assert.equal(applyJob.options.orderEdit.action, "applyAdminChanges");
    assert.equal(applyJob.options.orderEdit.userId, adminOneCId);
    assert.equal(applyJob.options.orderEdit.addItems.length, 1);
    assert.equal(applyJob.options.orderEdit.approveDrafts.length, 1);
    assert.deepEqual(applyJob.options.orderEdit.rejectDraftIds, [draftMissingId]);
    await completeStock(applyJob, {
      view: "applyAdminChanges",
      ok: true,
      documentId: ownWorkOrder.documentId,
      posted: true,
      addedCount: 1,
      approvedCount: 1,
      rejectedCount: 1,
      draftsCount: 0,
      missingDraftsCount: 0,
      card: { ...ownWorkOrder, goodsReadiness: { totalPositions: 2, availablePositions: 2 } },
      details: {
        header: {
          organization: "ИП Кивасёв", kind: "Основной", contractName: "Основной договор",
          startedAt: "2026-12-10T12:15:00", paidAt: "2026-12-11T16:44:00",
          certificateCount: 1, certificateAmount: 700,
        },
        customer: "Toyota Camry | А101ВС163",
        contract: "",
        mileage: 0,
        vin: "",
        keySlot: 0,
        cashPayment: false,
        total: 2800,
        cashTotal: null,
        discountAmount: 0,
        discountPercent: 0,
        goods: [{
          name: "Фильтр масляный", article: "OC-196", productId, stock: 8, quantity: 2,
          price: 650, original: 0, replacement: 0, returnDays: null, discountAmount: 0, discountPercent: 0,
          total: 1300, seller: "Администратор 1С",
        }],
        work: [{
          name: "Замена датчика XYZ", performer: "Старший Механик", price: 1500, hours: 1, multiplier: 1,
          total: 1500, seller: "Администратор 1С",
        }],
      },
      drafts: [],
    });
    const applyRes = await applyPending;
    assert.equal(applyRes.status, 200);
    const applied = await applyRes.json();
    assert.equal(applied.posted, true);
    assert.equal(applied.draftsCount, 0);
    assert.equal(applied.details.header.paidAt, "2026-12-11T16:44:00");
    assert.equal(applied.details.header.certificateAmount, 700);
    assert.equal(applied.details.goods.length, 1);
    assert.equal(applied.details.work.length, 1);
    assert.equal(applied.details.goods[0].article, "OC-196", "admin sees full article");

    // SQLite card clears draft counters cleanly after apply
    const afterApplyList = await (await request("/api/repairs", { headers: adminCookie })).json();
    const clearedCard = afterApplyList.repairs.find((r) => r.documentId === ownWorkOrder.documentId);
    assert.equal(clearedCard.draftsCount, undefined);
    assert.equal(clearedCard.missingDraftsCount, undefined);

    // 10. Open customer order list & detail
    const customerOrderId = randomUUID();
    const listOrdersPending = request("/api/repairs/open-orders?clientType=all&offset=0&limit=50", { headers: seniorCookie });
    const listOrdersJob = await claimStock(34, 2);
    assert.equal(listOrdersJob.options.orderEdit.action, "openOrders");
    await completeStock(listOrdersJob, {
      view: "openOrders",
      items: [{
        documentId: customerOrderId,
        documentType: "order",
        number: "ЗП-0042",
        date: "2026-12-10T11:00:00",
        status: "В работе",
        unposted: false,
        customerId: randomUUID(),
        customerName: "Иванов Иван",
        contractId: "",
        contractName: "",
        isLegalEntity: false,
        responsibleFio: "Старший Механик",
        contactName: "",
        contactPhone: "",
        total: 1200,
        paidAmount: 0,
        amountDue: 1200,
        paymentStatus: "payment_required",
        draftsCount: 1,
        missingDraftsCount: 1,
      }],
      hasMore: false,
      totalCount: 1,
    });
    const listOrdersRes = await listOrdersPending;
    assert.equal(listOrdersRes.status, 200);
    const ordersPayload = await listOrdersRes.json();
    assert.equal(ordersPayload.totalCount, 1);
    assert.equal(ordersPayload.items[0].missingDraftsCount, 1);
    assert.equal(ordersPayload.canEditDrafts, true);
    assert.equal(ordersPayload.canEditPermanent, false);

    // 11. Admin resolve-prices endpoint (403 for senior mechanic, 200 batch for admin)
    assert.equal((await request(`/api/repairs/${ownWorkOrder.documentId}/resolve-prices`, {
      method: "POST",
      ...json({ productIds: [productId] }, seniorCookie),
    })).status, 403);

    const resolvePending = request(`/api/repairs/${ownWorkOrder.documentId}/resolve-prices`, {
      method: "POST",
      ...json({ productIds: [productId, productId] }, adminCookie),
    });
    const resolveJob = await claimStock(34, 2);
    assert.equal(resolveJob.options.orderEdit.action, "resolvePrices");
    assert.deepEqual(resolveJob.options.orderEdit.productIds, [productId], "deduplicates productIds");
    await completeStock(resolveJob, {
      view: "resolvePrices",
      ok: true,
      items: [{ productId, price: 790 }],
    });
    const resolveRes = await resolvePending;
    assert.equal(resolveRes.status, 200);
    assert.match(resolveRes.headers.get("server-timing") ?? "", /desc="resolve-prices"/);
    assert.deepEqual((await resolveRes.json()).items, [{ productId, price: 790 }]);

    // 12. Admin apply with updateItems, deleteItems, and pasted addItems metadata
    const rowGoodId = randomUUID();
    const rowWorkId = randomUUID();
    const rowDelId = randomUUID();
    const perfId = randomUUID();
    const adminEditPending = request(`/api/repairs/${ownWorkOrder.documentId}/apply`, {
      method: "POST",
      ...json({
        addItems: [{
          itemType: "goods",
          productId,
          quantity: 3,
          price: 910,
          discountPercent: 5,
          discountAmount: 136.5,
          priceFromSupplierOrder: true,
          preserveOriginalPrice: true,
        }],
        updateItems: [
          { itemType: "goods", rowId: rowGoodId, lineNumber: 1, quantity: 4, price: 700 },
          { itemType: "work", rowId: rowWorkId, lineNumber: 1, quantity: 2, price: 1800, performerId: perfId },
        ],
        deleteItems: [
          { itemType: "goods", rowId: rowDelId, lineNumber: 2 },
        ],
        approveDrafts: [],
        rejectDraftIds: [],
        linkDrafts: [],
      }, adminCookie),
    });
    const adminEditJob = await claimStock(34, 2);
    assert.equal(adminEditJob.options.orderEdit.action, "applyAdminChanges");
    assert.equal(adminEditJob.options.orderEdit.updateItems.length, 2);
    assert.equal(adminEditJob.options.orderEdit.deleteItems.length, 1);
    assert.equal(adminEditJob.options.orderEdit.addItems[0].priceFromSupplierOrder, true);
    assert.equal(adminEditJob.options.orderEdit.addItems[0].preserveOriginalPrice, true);
    assert.equal(adminEditJob.options.orderEdit.addItems[0].discountPercent, 5);
    await completeStock(adminEditJob, {
      view: "applyAdminChanges",
      ok: true,
      documentId: ownWorkOrder.documentId,
      posted: true,
      addedCount: 1,
      updatedCount: 2,
      deletedCount: 1,
      approvedCount: 0,
      rejectedCount: 0,
      draftsCount: 0,
      missingDraftsCount: 0,
      details: {
        customer: "Toyota Camry | А101ВС163",
        contract: "",
        mileage: 0,
        vin: "",
        keySlot: 0,
        cashPayment: false,
        total: 8993.5,
        cashTotal: null,
        discountAmount: 0,
        discountPercent: 0,
        goods: [{
          rowId: rowGoodId, lineNumber: 1, name: "Фильтр масляный", article: "OC-196", productId,
          stock: 8, quantity: 4, price: 700, original: 0, replacement: 0, returnDays: null,
          discountAmount: 0, discountPercent: 0, total: 2800, seller: "Администратор 1С",
          priceFromSupplierOrder: true,
        }],
        work: [{
          rowId: rowWorkId, lineNumber: 1, productId: newWorkId, performerId: perfId,
          name: "Замена датчика XYZ", performer: "Петров Алексей", price: 1800, hours: 1, multiplier: 2,
          total: 3600, seller: "Администратор 1С",
        }],
      },
      drafts: [],
    });
    const adminEditRes = await adminEditPending;
    assert.equal(adminEditRes.status, 200);
    const adminEdited = await adminEditRes.json();
    assert.equal(adminEdited.updatedCount, 2);
    assert.equal(adminEdited.deletedCount, 1);
    assert.equal(adminEdited.details.goods[0].rowId, rowGoodId);
    assert.equal(adminEdited.details.goods[0].priceFromSupplierOrder, true);
    assert.equal(adminEdited.details.work[0].performerId, perfId);

    // 13. Admin barcode scanning endpoint (403 for senior mechanic, 200 for admin with Server-Timing)
    assert.equal((await request(`/api/repairs/${ownWorkOrder.documentId}/scan-barcode`, {
      method: "POST",
      ...json({ barcode: "4601234567890" }, seniorCookie),
    })).status, 403);

    const scanPending = request(`/api/repairs/${ownWorkOrder.documentId}/scan-barcode`, {
      method: "POST",
      ...json({ barcode: "4601234567890" }, adminCookie),
    });
    const scanJob = await claimStock(34, 2);
    assert.equal(scanJob.options.orderEdit.action, "scanBarcode");
    assert.equal(scanJob.options.orderEdit.barcode, "4601234567890");
    await completeStock(scanJob, {
      view: "scanBarcode",
      ok: true,
      barcode: "4601234567890",
      items: [{
        id: productId,
        itemType: "goods",
        name: "Фильтр масляный",
        article: "OC-196",
        brand: "Mahle",
        price: 650,
        stock: 8,
      }],
    });
    const scanRes = await scanPending;
    assert.equal(scanRes.status, 200);
    assert.match(scanRes.headers.get("server-timing") ?? "", /desc="scan-barcode"/);
    const scanned = await scanRes.json();
    assert.equal(scanned.items.length, 1);
    assert.equal(scanned.items[0].id, productId);

    // 14. Senior mechanic committed-row edit & delete correction drafts + Admin per-row discount update
    const corrEditDraftId = randomUUID();
    const corrDelDraftId = randomUUID();
    const saveCorrPending = request(`/api/repairs/${ownWorkOrder.documentId}/drafts`, {
      method: "POST",
      ...json({
        add: [
          {
            itemType: "goods",
            productId,
            name: "Фильтр масляный",
            quantity: 5,
            price: 680,
            draftAction: "edit",
            targetRowId: rowGoodId,
            targetLineNumber: 1,
          },
          {
            itemType: "work",
            productId: newWorkId,
            name: "Замена датчика XYZ",
            quantity: 1,
            price: 1800,
            draftAction: "delete",
            targetRowId: rowWorkId,
            targetLineNumber: 1,
          },
        ],
        update: [],
        remove: [],
      }, seniorCookie),
    });
    const saveCorrJob = await claimStock(34, 2);
    assert.equal(saveCorrJob.options.orderEdit.action, "saveDrafts");
    assert.equal(saveCorrJob.options.orderEdit.add[0].draftAction, "edit");
    assert.equal(saveCorrJob.options.orderEdit.add[0].targetRowId, rowGoodId);
    assert.equal(saveCorrJob.options.orderEdit.add[1].draftAction, "delete");
    assert.equal(saveCorrJob.options.orderEdit.add[1].targetRowId, rowWorkId);
    await completeStock(saveCorrJob, {
      view: "saveDrafts",
      ok: true,
      documentId: ownWorkOrder.documentId,
      draftsCount: 2,
      missingDraftsCount: 0,
      drafts: [
        {
          id: corrEditDraftId,
          itemType: "goods",
          existsInBase: true,
          productId,
          name: "Фильтр масляный",
          enteredName: "Фильтр масляный",
          article: "OC-196",
          quantity: 5,
          price: 680,
          performerId: "",
          performerName: "",
          authorName: "Старший Механик",
          addedAt: "2026-12-12T01:00:00",
          comment: "",
          draftAction: "edit",
          targetRowId: rowGoodId,
          targetLineNumber: 1,
        },
        {
          id: corrDelDraftId,
          itemType: "work",
          existsInBase: true,
          productId: newWorkId,
          name: "Замена датчика XYZ",
          enteredName: "Замена датчика XYZ",
          article: "",
          quantity: 1,
          price: 1800,
          performerId: "",
          performerName: "",
          authorName: "Старший Механик",
          addedAt: "2026-12-12T01:00:00",
          comment: "",
          draftAction: "delete",
          targetRowId: rowWorkId,
          targetLineNumber: 1,
        },
      ],
    });
    const saveCorrRes = await saveCorrPending;
    assert.equal(saveCorrRes.status, 200);
    const savedCorr = await saveCorrRes.json();
    assert.equal(savedCorr.drafts[0].draftAction, "edit");
    assert.equal(savedCorr.drafts[1].draftAction, "delete");

    // Admin applies discount on goods + approves delete draft without productId
    const discApplyPending = request(`/api/repairs/${ownWorkOrder.documentId}/apply`, {
      method: "POST",
      ...json({
        addItems: [],
        updateItems: [
          {
            itemType: "goods",
            rowId: rowGoodId,
            lineNumber: 1,
            quantity: 4,
            price: 700,
            discountPercent: 10,
            discountAmount: 280,
            discountMode: "percent",
          },
        ],
        deleteItems: [],
        approveDrafts: [{ draftId: corrDelDraftId }],
        rejectDraftIds: [corrEditDraftId],
        linkDrafts: [],
      }, adminCookie),
    });
    const discApplyJob = await claimStock(34, 2);
    assert.equal(discApplyJob.options.orderEdit.updateItems[0].discountPercent, 10);
    assert.equal(discApplyJob.options.orderEdit.updateItems[0].discountAmount, 280);
    assert.equal(discApplyJob.options.orderEdit.updateItems[0].discountMode, "percent");
    assert.deepEqual(discApplyJob.options.orderEdit.approveDrafts, [{ draftId: corrDelDraftId }]);
    await completeStock(discApplyJob, {
      view: "applyAdminChanges",
      ok: true,
      documentId: ownWorkOrder.documentId,
      posted: true,
      addedCount: 0,
      updatedCount: 1,
      deletedCount: 1,
      approvedCount: 1,
      rejectedCount: 1,
      draftsCount: 0,
      missingDraftsCount: 0,
      details: {
        customer: "Toyota Camry | А101ВС163",
        contract: "",
        mileage: 0,
        vin: "",
        keySlot: 0,
        cashPayment: false,
        total: 2520,
        cashTotal: null,
        discountAmount: 280,
        discountPercent: 10,
        goods: [{
          rowId: rowGoodId, lineNumber: 1, name: "Фильтр масляный", article: "OC-196", productId,
          stock: 8, quantity: 4, price: 700, original: 0, replacement: 0, returnDays: null,
          discountAmount: 280, discountPercent: 10, total: 2520, seller: "Администратор 1С",
          noDiscount: false,
        }],
        work: [],
      },
      drafts: [],
    });
    const discApplyRes = await discApplyPending;
    assert.equal(discApplyRes.status, 200);
    const discApplied = await discApplyRes.json();
    assert.equal(discApplied.details.discountAmount, 280);
    assert.equal(discApplied.details.goods[0].discountPercent, 10);
  });
});

test("Документы версии 38: права, выбор состояния из 1С, запись строк и защита от устаревшего обработчика", async () => {
  await withServer(async ({ request, login }) => {
    const admin = await login("Администратор");
    const token = (await (await request("/api/nomenclature/connection", { method: "POST", ...json({}, admin) })).json()).token;
    const headers = { Authorization: "Bearer " + token };
    const claim = async (version, wait = 0) => {
      const res = await request("/api/integration/1c/nomenclature/requests?stock=" + version + "&waitSeconds=" + wait, { headers });
      assert.equal(res.status, 200);
      return (await res.json()).request;
    };
    const adminUser = (await (await request("/api/users", { headers: admin })).json()).users.find(u => u.isAdmin);
    const userId = randomUUID();
    const oneCUser = { id: userId, name: "Администратор 1С" };
    assert.equal((await request("/api/users", { method: "PATCH", ...json({ id: adminUser.id, fio: adminUser.fio,
      permissions: adminUser.permissions, oneCUser }, admin) })).status, 200);
    assert.equal((await request("/api/users", { method: "POST", ...json({ fio: "Механик Тест", password: "user-pass",
      permissions: ["repairs"] }, admin) })).status, 201);
    const mechanic = await login("Механик Тест", "user-pass");
    const send = (data, scope = "repairs", cookie = admin) => request("/api/" + scope + "/documents", { method: "POST", ...json(data, cookie) });
    const documentId = randomUUID(), stateId = randomUUID();
    const header = { partyId: randomUUID(), contractId: randomUUID(), organizationId: randomUUID(), warehouseId: randomUUID(), date: "2026-12-13T12:00:00" };
    const create = { operation: "create", ...header, responsibleId: randomUUID(), kindId: "", mechanic: "", phone: "", workOrder: true };
    const status = { documentId, operation: "states", workOrder: true, archive: true };
    const save = { operation: "save", ...header, documentId, version: "v1", post: true, incomingNumber: "Н-123", incomingDate: "",
      supplierOrderId: "", upd: true, comment: "", rows: [{ productId: randomUUID(), price: 36, quantity: 4, service: false, line: 1, discount: 0 }] };
    assert.equal((await send(create, "repairs", mechanic)).status, 403);
    assert.equal((await send(status, "repairs", mechanic)).status, 403);
    assert.equal((await send(save, "purchasing", mechanic)).status, 403);
    assert.equal((await send({ ...save, version: "" }, "purchasing")).status, 400);
    assert.equal((await send({ ...save, rows: [...save.rows, ...save.rows] }, "purchasing")).status, 400);
    await claim(37);
    assert.equal((await send(create)).status, 503);
    await claim(38);
    const exchange = async (body, result, scope = "repairs", code = 200) => {
      const response = send(body, scope);
      const job = await claim(38, 2);
      assert.equal(job.options.orderEdit.operation, body.operation);
      assert.equal(job.options.orderEdit.userId, userId);
      const ack = await request("/api/integration/1c/nomenclature/stock-results?nextStock=38", { method: "POST",
        ...json({ requestId: job.id, leaseId: job.leaseId, status: "completed", products: [], hasMore: false,
          orderEdit: { view: "documents", operation: body.operation, ...result } }, headers) });
      assert.equal(ack.status, 200, await ack.text());
      const res = await response;
      assert.equal(res.status, code, await res.clone().text());
      return res.json();
    };
    assert.equal((await exchange(create, { documentId })).documentId, documentId);
    await exchange({
      ...create,
      goods: [{ productId: randomUUID(), quantity: 2, price: 1500 }],
      works: [{ productId: randomUUID(), quantity: 1, price: 800 }],
      post: true,
    }, { documentId });
    const prodLookup = await exchange(
      { operation: "lookup", field: "productId", partyId: "", query: "фильтр", date: header.date, barcode: false },
      { items: [{ id: randomUUID(), name: "Фильтр масляный", article: "OC90", stock: 3 }] },
    );
    assert.equal(prodLookup.items.length, 1);
    const svcLookup = await exchange(
      { operation: "lookup", field: "serviceId", partyId: "", query: "замена", date: header.date, barcode: false },
      { items: [{ id: randomUUID(), name: "Замена масла", article: "" }] },
    );
    assert.equal(svcLookup.items.length, 1);
    await exchange({ ...create, workOrder: false }, { documentId });
    await exchange(status, { documentId, version: "v1", items: [{ id: stateId, name: "На согласовании" }] });
    await exchange({ ...status, operation: "setState", stateId, version: "v1" }, { documentId, state: "На согласовании", completed: false });
    await exchange(save, { error: "Документ изменён" }, "purchasing", 409);
    const document = { ...save, number: "001", posted: true, party: "ООО", warehouse: "Склад", supplierOrder: "",
      contract: "Основной", organization: "ИП", vat: false, vatIncluded: false, total: 144, operationName: "Поступление от поставщика",
      editable: true, rows: [{ ...save.rows[0], article: "316", name: "Эксцентрик", rate: 0, tax: 0, total: 144, buyer: "" }] };
    for (const key of ["operation","documentId","version","post"]) delete document[key];
    const result = await exchange(save, { document, documentId, version: "v2", customerOrderUpdated: true, customerOrderAddedCount: 3 }, "purchasing");
    assert.equal(result.document.rows[0].total, 144);
    assert.equal(result.customerOrderUpdated, true);
    assert.equal(result.customerOrderAddedCount, 3);
    // batchAction requires worker v39 (rejected immediately with 503 on v38)
    const batchBody = { operation: "batchAction", command: "unpost", documentIds: [documentId] };
    assert.equal((await send(batchBody, "purchasing")).status, 503);
    await claim(39);
    const batchResPromise = send(batchBody, "purchasing");
    const batchJob = await claim(39, 2);
    assert.equal(batchJob.options.orderEdit.operation, "batchAction");
    assert.equal(batchJob.options.orderEdit.command, "unpost");
    const batchAck = await request("/api/integration/1c/nomenclature/stock-results?nextStock=39", { method: "POST",
      ...json({ requestId: batchJob.id, leaseId: batchJob.leaseId, status: "completed", products: [], hasMore: false,
        orderEdit: { view: "documents", operation: "batchAction", updated: [{ id: documentId, posted: false, deletionMark: false }], errors: [] } }, headers) });
    assert.equal(batchAck.status, 200, await batchAck.text());
    const batchRes = await batchResPromise;
    assert.equal(batchRes.status, 200);
    const batchPayload = await batchRes.json();
    assert.equal(batchPayload.updated[0].posted, false);

    // Related docs + Price Setting operations (relatedDocs, pricePrepare, priceRecalc, priceSave)
    const priceDocId = randomUUID();
    const purchaseTypeId = randomUUID();
    const retailTypeId = randomUUID();
    const prodId = save.rows[0].productId;
    const relRes = await exchange(
      { operation: "relatedDocs", documentId },
      {
        documentId,
        items: [
          { id: documentId, kind: "receipt", title: "Приходная накладная 001 от 13.12.2026", date: "2026-12-13T12:00:00", sum: 144, party: "ООО", organization: "ИП", comment: "", posted: true, deletionMark: false, level: 0, current: true, openable: false },
          { id: priceDocId, kind: "priceSetting", title: "Установка цен 502 от 13.12.2026", date: "2026-12-13T12:05:00", sum: 0, party: "", organization: "", comment: "", posted: true, deletionMark: false, level: 1, current: false, openable: true },
        ],
      },
      "purchasing",
    );
    assert.equal(relRes.items.length, 2);
    assert.equal(relRes.items[1].kind, "priceSetting");

    const prepRes = await exchange(
      { operation: "pricePrepare", receiptId: documentId, mode: "check" },
      { needsModeChoice: true, shopCount: 1, orderCount: 1, totalCount: 2 },
      "purchasing",
    );
    assert.equal(prepRes.needsModeChoice, true);
    assert.equal(prepRes.shopCount, 1);

    const recalcRes = await exchange(
      { operation: "priceRecalc", productId: prodId, purchasePrice: 50 },
      { cells: [{ typeId: purchaseTypeId, price: 50 }, { typeId: retailTypeId, price: 100 }] },
      "purchasing",
    );
    assert.equal(recalcRes.cells[1].price, 100);

    const priceDoc = {
      number: "502",
      date: "2026-12-13T12:05:00",
      posted: true,
      editable: true,
      comment: "",
      baseReceiptId: documentId,
      baseReceiptTitle: "Приходная накладная 001",
      purchasePriceTypeId: purchaseTypeId,
      priceTypes: [
        { id: purchaseTypeId, name: "Закупочная цена", isPurchase: true, editable: true },
        { id: retailTypeId, name: "Розничная цена", isPurchase: false, editable: false },
      ],
      rows: [
        {
          productId: prodId,
          name: "Эксцентрик",
          article: "316",
          purchasePrice: 50,
          isOrderItem: false,
          cells: [
            { typeId: purchaseTypeId, oldPrice: 36, price: 50 },
            { typeId: retailTypeId, oldPrice: 80, price: 100 },
          ],
        },
      ],
    };
    const priceSaveRes = await exchange(
      {
        operation: "priceSave",
        priceDocId: "",
        version: "",
        baseReceiptId: documentId,
        date: "2026-12-13T12:05:00",
        comment: "",
        post: true,
        rows: [{ productId: prodId, purchasePrice: 50, cells: [{ typeId: retailTypeId, price: 115 }] }],
      },
      { priceDocId, version: "pv1", priceDoc },
      "purchasing",
    );
    assert.equal(priceSaveRes.priceDocId, priceDocId);
    assert.equal(priceSaveRes.priceDoc.posted, true);

    const relActRes = await exchange(
      { operation: "relatedAction", command: "unpost", targets: [{ id: priceDocId, kind: "priceSetting" }] },
      { updated: [{ id: priceDocId, kind: "priceSetting", posted: false, deletionMark: false }], errors: [] },
      "purchasing",
    );
    assert.equal(relActRes.updated[0].posted, false);
  });
});
