import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { cartOfferKey, renderCartOfferControls } from "../src/frontend/cart-ui.js";

const json = (body, headers = {}) => ({ headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

async function withAuthServer(check) {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-nomenclature-order-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  const path = join(directory, "database.sqlite");
  process.env.GARAGE_DB_PATH = path;
  const auth = new UserAuthService(path, "Администратор", "admin-secret");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });
  try {
    await new Promise((resolvePromise, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolvePromise); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = (url, options) => fetch(origin + url, options);
    await check({ request, path });
  } finally {
    server.closeAllConnections();
    await new Promise((resolvePromise) => server.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH; else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
}

async function login(request, fio, password) {
  const response = await request("/api/auth/login", { method: "POST", ...json({ fio, password }) });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  return { cookie, user: (await response.json()).user };
}

const pollStock = (request, token, version = 16, waitSeconds = 0) =>
  request(`/api/integration/1c/nomenclature/requests?waitSeconds=${waitSeconds}&stock=${version}&testPlatform=false`, {
    headers: { Authorization: `Bearer ${token}` },
  });

const sendStockResult = (request, token, data) =>
  request("/api/integration/1c/nomenclature/stock-results", {
    method: "POST",
    ...json(data, { Authorization: `Bearer ${token}` }),
  });

test("admin 1C user mapping and adding products to supplier orders from nomenclature", async () => {
  await withAuthServer(async ({ request }) => {
    const admin = await login(request, "Администратор", "admin-secret");
    const keyResponse = await request("/api/nomenclature/connection", { method: "POST", ...json({}, { Cookie: admin.cookie }) });
    const { token } = await keyResponse.json();

    // Create a regular nomenclature-only user (without purchasing permission).
    const createUser = await request("/api/users", {
      method: "POST",
      ...json({ fio: "Иванов Иван Иванович", password: "user-secret", permissions: ["nomenclature"] }, { Cookie: admin.cookie }),
    });
    assert.equal(createUser.status, 201);
    const regular = await login(request, "Иванов Иван Иванович", "user-secret");

    // Non-admin cannot list 1C users.
    const forbiddenUsers = await request("/api/nomenclature/1c-users", { headers: { Cookie: regular.cookie } });
    assert.equal(forbiddenUsers.status, 403);

    // Worker v15 cannot serve v16 1C users request.
    assert.deepEqual(await (await pollStock(request, token, 15, 0)).json(), { request: null });
    const unsupported = await request("/api/nomenclature/1c-users", { headers: { Cookie: admin.cookie } });
    assert.equal(unsupported.status, 503);
    assert.equal((await unsupported.json()).code, "stock_unsupported");

    // Worker v16 comes online.
    assert.deepEqual(await (await pollStock(request, token, 16, 0)).json(), { request: null });

    // Admin fetches 1C users list.
    const oneCUserId = "11111111-2222-4333-8444-555555555555";
    const usersPromise = request("/api/nomenclature/1c-users", { headers: { Cookie: admin.cookie } });
    const usersJob = (await (await pollStock(request, token, 16, 5)).json()).request;
    assert.equal(usersJob.options.supplierOrders.view, "users");
    const sendUsers = await sendStockResult(request, token, {
      requestId: usersJob.id,
      leaseId: usersJob.leaseId,
      status: "completed",
      products: [],
      hasMore: false,
      lastSortValue: null,
      supplierOrders: { view: "users", users: [{ id: oneCUserId, name: "Петров Пётр Петрович" }] },
    });
    assert.equal(sendUsers.status, 200);
    const usersResponse = await usersPromise;
    assert.equal(usersResponse.status, 200);
    assert.deepEqual(await usersResponse.json(), { users: [{ id: oneCUserId, name: "Петров Пётр Петрович" }] });

    const orderId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const productId = "22222222-3333-4444-8555-666666666666";

    // Admin without mapped 1C user gets a clear 400 error before queueing any 1C job.
    const unmapped = await request("/api/nomenclature/supplier-orders/add", {
      method: "POST",
      ...json({ orderId, productId, quantity: 2 }, { Cookie: admin.cookie }),
    });
    assert.equal(unmapped.status, 400);
    assert.match((await unmapped.json()).message, /не выбран пользователь 1С/);

    // Map 1C user to Admin via PATCH /api/users.
    const patchAdmin = await request("/api/users", {
      method: "PATCH",
      ...json({
        id: admin.user.id,
        fio: admin.user.fio,
        permissions: admin.user.permissions,
        oneCUser: { id: oneCUserId, name: "Петров Пётр Петрович" },
      }, { Cookie: admin.cookie }),
    });
    assert.equal(patchAdmin.status, 200);
    const updatedAdmin = (await patchAdmin.json()).user;
    assert.deepEqual(updatedAdmin.oneCUser, { id: oneCUserId, name: "Петров Пётр Петрович" });

    // Nomenclature-only user can list supplier orders via /api/nomenclature/supplier-orders.
    const ordersPromise = request("/api/nomenclature/supplier-orders", { headers: { Cookie: regular.cookie } });
    const ordersJob = (await (await pollStock(request, token, 16, 5)).json()).request;
    assert.equal(ordersJob.options.supplierOrders.view, "list");
    await sendStockResult(request, token, {
      requestId: ordersJob.id,
      leaseId: ordersJob.leaseId,
      status: "completed",
      products: [],
      hasMore: false,
      lastSortValue: null,
      supplierOrders: {
        view: "list",
        orders: [{ id: orderId, number: "000042", date: "2026-12-01T12:00:00", supplier: "Рынок", buyer: "", amount: null, currency: "643" }],
        hasMore: false,
      },
    });
    const ordersResponse = await ordersPromise;
    assert.equal(ordersResponse.status, 200);
    assert.equal((await ordersResponse.json()).orders[0].number, "000042");

    // Admin adds product -> sends mapped userId & userName.
    const adminAddPromise = request("/api/nomenclature/supplier-orders/add", {
      method: "POST",
      ...json({ orderId, productId, quantity: 3 }, { Cookie: admin.cookie }),
    });
    const adminAddJob = (await (await pollStock(request, token, 16, 5)).json()).request;
    assert.equal(adminAddJob.options.supplierOrders.view, "addProduct");
    assert.equal(adminAddJob.options.supplierOrders.userId, oneCUserId);
    assert.equal(adminAddJob.options.supplierOrders.userName, "Петров Пётр Петрович");
    assert.equal(adminAddJob.options.supplierOrders.quantity, 3);
    assert.ok(adminAddJob.options.supplierOrders.actionId);

    await sendStockResult(request, token, {
      requestId: adminAddJob.id,
      leaseId: adminAddJob.leaseId,
      status: "completed",
      products: [],
      hasMore: false,
      lastSortValue: null,
      supplierOrders: {
        view: "addProduct",
        orderId,
        productId,
        added: true,
        posted: true,
        orderNumber: "000042",
        quantity: 3,
        warning: "",
        error: "",
      },
    });
    const adminAddResponse = await adminAddPromise;
    assert.equal(adminAddResponse.status, 200);
    assert.deepEqual(await adminAddResponse.json(), {
      orderId,
      productId,
      orderNumber: "000042",
      quantity: 3,
      posted: true,
      warning: "",
    });

    // Regular user adds product -> sends userId: null and userName: fio; two concurrent adds are NOT coalesced.
    const firstUserAdd = request("/api/nomenclature/supplier-orders/add", {
      method: "POST",
      ...json({ orderId, productId, quantity: 1 }, { Cookie: regular.cookie }),
    });
    const secondUserAdd = request("/api/nomenclature/supplier-orders/add", {
      method: "POST",
      ...json({ orderId, productId, quantity: 1 }, { Cookie: regular.cookie }),
    });
    const job1 = (await (await pollStock(request, token, 16, 5)).json()).request;
    const job2 = (await (await pollStock(request, token, 16, 5)).json()).request;
    assert.notEqual(job1.id, job2.id);
    assert.notEqual(job1.options.supplierOrders.actionId, job2.options.supplierOrders.actionId);
    assert.equal(job1.options.supplierOrders.userId, null);
    assert.equal(job1.options.supplierOrders.userName, "Иванов Иван Иванович");

    await sendStockResult(request, token, {
      requestId: job1.id, leaseId: job1.leaseId, status: "completed", products: [], hasMore: false, lastSortValue: null,
      supplierOrders: { view: "addProduct", orderId, productId, added: true, posted: false, orderNumber: "000042", quantity: 1, warning: "Не заполнена цена", error: "" },
    });
    await sendStockResult(request, token, {
      requestId: job2.id, leaseId: job2.leaseId, status: "completed", products: [], hasMore: false, lastSortValue: null,
      supplierOrders: { view: "addProduct", orderId, productId, added: false, posted: false, orderNumber: "", quantity: 0, warning: "", error: "Пользователь 1С не найден." },
    });
    const res1 = await firstUserAdd;
    const res2 = await secondUserAdd;
    const statuses = [res1.status, res2.status].sort();
    assert.deepEqual(statuses, [200, 400]);
  });
});

test("cartOfferKey normalizes offers and renderCartOfferControls includes hidden cart badge markup", () => {
  const offer = {
    supplier: "armtek",
    brand: "Bosch",
    article: " 0986494019 ",
    warehouse: "Самара",
    price: 1250.5,
    quantity: 4,
    offerId: "12345678-1234-4123-8123-123456789abc",
  };
  const sameOfferDifferentCase = { ...offer, brand: "BOSCH", article: "0986494019", warehouse: "самара" };
  assert.equal(cartOfferKey(offer), cartOfferKey(sameOfferDifferentCase));
  const markup = renderCartOfferControls(offer);
  assert.match(markup, /data-cart-key="/);
  assert.match(markup, /class="cart-in-cart-badge" hidden/);
});
