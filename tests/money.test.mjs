import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";
import {
  parseMoneyActionRequest,
  parseMoneyRequest,
  parsePersonnelResult,
  validatePersonnelResponse,
} from "../src/backend/personnel/personnel-contract.ts";

const integration = "/api/integration/1c/nomenclature";
const adminPassword = "admin-password";

test("parseMoneyRequest validates lookups, journal filters, and statement params", () => {
  assert.deepEqual(parseMoneyRequest("/api/money/lookups", new URLSearchParams()), {
    view: "moneyLookups",
  });

  const accId = randomUUID();
  const opId = randomUUID();
  const authorId = randomUUID();
  const orgId = randomUUID();
  const journalReq = parseMoneyRequest("/api/money/journal", new URLSearchParams({
    from: "2026-12-01",
    to: "2027-01-01",
    sortDir: "asc",
    offset: "25",
    limit: "50",
    search: "Захаров",
    operationId: opId,
    counterparty: "6377002820",
    accountId: accId,
    accountKind: "cash",
    authorId,
    organizationId: orgId,
    bank: "1",
    cash: "true",
    receipts: "1",
    expenses: "0",
    transfers: "1",
  }));
  assert.deepEqual(journalReq, {
    view: "moneyJournal",
    from: "2026-12-01",
    to: "2027-01-01",
    sortDir: "asc",
    offset: 25,
    limit: 50,
    search: "Захаров",
    operationId: opId,
    counterparty: "6377002820",
    accountId: accId,
    accountKind: "cash",
    authorId,
    organizationId: orgId,
    bank: true,
    cash: true,
    receipts: true,
    expenses: false,
    transfers: true,
  });

  assert.deepEqual(parseMoneyRequest("/api/money/statement", new URLSearchParams({
    date: "2027-01-01",
    accountId: accId,
    accountKind: "bank",
  })), {
    view: "moneyStatement",
    date: "2027-01-01",
    accountId: accId,
    accountKind: "bank",
  });

  assert.throws(
    () => parseMoneyRequest("/api/money/journal", new URLSearchParams({ from: "2027-02-01", to: "2027-01-01" })),
    /Дата начала периода/,
  );
  assert.throws(
    () => parseMoneyRequest("/api/money/statement", new URLSearchParams({ date: "2027-01-01" })),
    /Идентификатор|UUID|счёт|accountId/i,
  );
  assert.throws(
    () => parseMoneyRequest("/api/money/unknown", new URLSearchParams()),
    /не найден/,
  );
});

test("parsePersonnelResult and validatePersonnelResponse validate money views", () => {
    const accId = randomUUID();
    const docId = randomUUID();
    const opId = randomUUID();
  const journal = parsePersonnelResult({
    view: "moneyJournal",
    offset: 0,
    limit: 50,
    hasMore: false,
    sortDir: "desc",
    items: [
      {
        id: docId,
        docType: "cashExpense",
        number: "00НФ-000001",
        date: "2027-01-01T16:56:00",
        posted: true,
        deletionMark: false,
        channelLabel: "Касса",
        direction: "expense",
        operationName: "Зарплата сотруднику",
        amount: -100,
        counterpartyName: "Захаров Павел Анатольевич",
        accountId: accId,
        accountName: "Касса магазина (ИП КИВАСЁВ)",
        accountKind: "cash",
        authorName: "Кивасёв Олег",
        organizationName: "ООО «БРИЗ»",
        comment: "",
        purpose: "",
      },
    ],
    initialStatement: {
      date: "2027-01-01",
      accountId: accId,
      accountName: "Касса магазина (ИП КИВАСЁВ)",
      accountKind: "cash",
      openingBalance: 12630.96,
      income: 0,
      expense: 100,
      closingBalance: 12530.96,
    },
  });
  assert.equal(journal.view, "moneyJournal");
  assert.equal(journal.items.length, 1);
  assert.equal(journal.initialStatement?.closingBalance, 12530.96);

  validatePersonnelResponse(
    parseMoneyRequest("/api/money/journal", new URLSearchParams()),
    journal,
  );
});

test("HTTP /api/money/* enforces auth, money permission, GET-only, worker v53 gate, and Server-Timing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "money-http-"));
  const prevDb = process.env.GARAGE_DB_PATH;
  const dbPath = join(dir, "auth.sqlite");
  process.env.GARAGE_DB_PATH = dbPath;
  const auth = new UserAuthService(dbPath, "Администратор", adminPassword);
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

    const accId = randomUUID();
    const docId = randomUUID();
    const opId = randomUUID();

  try {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (url, data, headers = {}) => fetch(origin + url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(data),
    });

    // Unauthenticated -> 401
    const anonRes = await fetch(`${origin}/api/money/journal`);
    assert.equal(anonRes.status, 401);

    const adminCookie = (await post("/api/auth/login", { fio: "Администратор", password: adminPassword }))
      .headers.get("set-cookie").split(";", 1)[0];

    // Create two non-admin users: one without "money", one with "money"
    const noMoneyRes = await post("/api/users", {
      fio: "Менеджер Без Денег",
      password: "user-pass",
      permissions: ["markup", "personnel"],
    }, { Cookie: adminCookie });
    assert.equal(noMoneyRes.status, 201);
    const noMoneyCookie = (await post("/api/auth/login", { fio: "Менеджер Без Денег", password: "user-pass" }))
      .headers.get("set-cookie").split(";", 1)[0];

    const withMoneyRes = await post("/api/users", {
      fio: "Бухгалтер Деньги",
      password: "user-pass",
      permissions: ["money"],
    }, { Cookie: adminCookie });
    assert.equal(withMoneyRes.status, 201);
    const withMoneyCookie = (await post("/api/auth/login", { fio: "Бухгалтер Деньги", password: "user-pass" }))
      .headers.get("set-cookie").split(";", 1)[0];

    // Forbidden for user without "money" permission
    const forbidden = await fetch(`${origin}/api/money/journal`, { headers: { Cookie: noMoneyCookie } });
    assert.equal(forbidden.status, 403);

    // Non-GET rejected with 405
    const wrongMethod = await post("/api/money/journal", {}, { Cookie: withMoneyCookie });
    assert.equal(wrongMethod.status, 405);

    const token = (await (await post("/api/nomenclature/connection", {}, { Cookie: adminCookie })).json()).token;
    const workerHeaders = { Authorization: `Bearer ${token}` };

    // Worker v52 must be rejected with 503 for money views
    const pollV52 = await fetch(`${origin}${integration}/requests?stock=52&waitSeconds=0`, { headers: workerHeaders });
    assert.equal(pollV52.status, 200);
    const outdatedRes = await fetch(`${origin}/api/money/lookups`, { headers: { Cookie: withMoneyCookie } });
    assert.equal(outdatedRes.status, 503);

    // Worker v53 serves lookups, journal, statement
    const pollV53 = await fetch(`${origin}${integration}/requests?stock=53&waitSeconds=0`, { headers: workerHeaders });
    assert.equal(pollV53.status, 200);

    const answerNextJob = async (buildResult) => {
      const poll = await fetch(`${origin}${integration}/requests?stock=53&waitSeconds=2`, { headers: workerHeaders });
      const { request: job } = await poll.json();
      assert.ok(job?.id, "expected queued job");
      const result = buildResult(job.options.personnel);
      const reply = await post(`${integration}/stock-results`, {
        requestId: job.id,
        leaseId: job.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        lastSortValue: null,
        personnel: result,
      }, workerHeaders);
      assert.equal(reply.status, 200);
    };

    const [lookupsHttp] = await Promise.all([
      fetch(`${origin}/api/money/lookups`, { headers: { Cookie: withMoneyCookie } }),
      answerNextJob((req) => {
        assert.equal(req.view, "moneyLookups");
        return {
          view: "moneyLookups",
          accounts: [{ id: accId, name: "Касса магазина", kind: "cash" }],
          operations: [{ id: opId, name: "От покупателя" }],
          authors: [],
          organizations: [],
        };
      }),
    ]);
    assert.equal(lookupsHttp.status, 200);
    assert.match(lookupsHttp.headers.get("server-timing") || "", /^money;dur=/);
    const lookupsBody = await lookupsHttp.json();
    assert.equal(lookupsBody.accounts[0].name, "Касса магазина");

    const [journalHttp] = await Promise.all([
      fetch(`${origin}/api/money/journal?sortDir=desc&cash=1&expenses=1`, { headers: { Cookie: withMoneyCookie } }),
      answerNextJob((req) => {
        assert.equal(req.view, "moneyJournal");
        assert.equal(req.cash, true);
        assert.equal(req.expenses, true);
        return {
          view: "moneyJournal",
          offset: 0,
          limit: 50,
          hasMore: false,
          sortDir: "desc",
          items: [
            {
              id: docId,
              docType: "cashExpense",
              number: "0001",
              date: "2027-01-01T16:56:00",
              posted: true,
              deletionMark: false,
              channelLabel: "Касса",
              direction: "expense",
              operationName: "Зарплата сотруднику",
              amount: -100,
              counterpartyName: "Захаров Павел Анатольевич",
              accountId: accId,
              accountName: "Касса магазина",
              accountKind: "cash",
              authorName: "Кивасёв Олег",
              organizationName: "ООО БРИЗ",
              comment: "",
              purpose: "",
            },
          ],
          initialStatement: {
            date: "2027-01-01",
            accountId: accId,
            accountName: "Касса магазина",
            accountKind: "cash",
            openingBalance: 12630.96,
            income: 0,
            expense: 100,
            closingBalance: 12530.96,
          },
        };
      }),
    ]);
    assert.equal(journalHttp.status, 200);
    const journalBody = await journalHttp.json();
    assert.equal(journalBody.items.length, 1);
    assert.equal(journalBody.initialStatement.closingBalance, 12530.96);

    const [statementHttp] = await Promise.all([
      fetch(`${origin}/api/money/statement?date=2026-12-30&accountId=${accId}&accountKind=cash`, { headers: { Cookie: withMoneyCookie } }),
      answerNextJob((req) => {
        assert.equal(req.view, "moneyStatement");
        assert.equal(req.date, "2026-12-30");
        assert.equal(req.accountId, accId);
        return {
          view: "moneyStatement",
          date: "2026-12-30",
          accountId: accId,
          accountName: "Касса магазина",
          accountKind: "cash",
          openingBalance: 20890.96,
          income: 41740,
          expense: 50000,
          closingBalance: 12630.96,
        };
      }),
    ]);
    assert.equal(statementHttp.status, 200);
    const stBody = await statementHttp.json();
    assert.equal(stBody.openingBalance, 20890.96);
    assert.equal(stBody.closingBalance, 12630.96);

    // --- Money document actions: position RBAC & v54 gate ---
    assert.deepEqual(
      parseMoneyActionRequest({ docId, docType: "cashExpense", command: "unpost" }, { name: "Иванов" }),
      { view: "moneyDocumentAction", docId, docType: "cashExpense", command: "unpost", actorName: "Иванов" },
    );

    // GET on action endpoint -> 405
    const wrongActionMethod = await fetch(`${origin}/api/money/documents/action`, { headers: { Cookie: adminCookie } });
    assert.equal(wrongActionMethod.status, 405);

    // User with "money" permission but no position -> can view journal, but 403 on unpost & deletion mark
    const userUnpostDenied = await post("/api/money/documents/action", {
      docId, docType: "cashExpense", command: "unpost",
    }, { Cookie: withMoneyCookie });
    assert.equal(userUnpostDenied.status, 403);
    const userDeleteDenied = await post("/api/money/documents/action", {
      docId, docType: "cashExpense", command: "toggleDeletionMark",
    }, { Cookie: withMoneyCookie });
    assert.equal(userDeleteDenied.status, 403);

    // Create position allowing ONLY unpost (not deletion mark) and assign to a user
    const posRes = await post("/api/users/positions", {
      name: "Старший кассир",
      hideArticle: false,
      hideBrand: false,
      moneySettings: { canUnpost: true, canDeletionMark: false },
    }, { Cookie: adminCookie });
    assert.equal(posRes.status, 201);
    const posId = (await posRes.json()).position.id;

    const seniorRes = await post("/api/users", {
      fio: "Старший Кассир",
      password: "user-pass",
      permissions: ["money"],
      positionId: posId,
    }, { Cookie: adminCookie });
    assert.equal(seniorRes.status, 201);
    const seniorCookie = (await post("/api/auth/login", { fio: "Старший Кассир", password: "user-pass" }))
      .headers.get("set-cookie").split(";", 1)[0];

    // Senior cashier: deletionMark is still 403
    const seniorDeleteDenied = await post("/api/money/documents/action", {
      docId, docType: "cashExpense", command: "toggleDeletionMark",
    }, { Cookie: seniorCookie });
    assert.equal(seniorDeleteDenied.status, 403);

    // Worker v53 rejects moneyDocumentAction with 503 (requires v54)
    const actionV53 = await post("/api/money/documents/action", {
      docId, docType: "cashExpense", command: "unpost",
    }, { Cookie: seniorCookie });
    assert.equal(actionV53.status, 503);

    // Register worker v54 and execute unpost for senior cashier + toggleDeletionMark for admin
    const pollV54 = await fetch(`${origin}${integration}/requests?stock=54&waitSeconds=0`, { headers: workerHeaders });
    assert.equal(pollV54.status, 200);

    const answerNextJobV54 = async (buildResult) => {
      const poll = await fetch(`${origin}${integration}/requests?stock=54&waitSeconds=2`, { headers: workerHeaders });
      const { request: job } = await poll.json();
      assert.ok(job?.id, "expected queued v54 job");
      const result = buildResult(job.options.personnel);
      const reply = await post(`${integration}/stock-results`, {
        requestId: job.id,
        leaseId: job.leaseId,
        status: "completed",
        products: [],
        hasMore: false,
        lastSortValue: null,
        personnel: result,
      }, workerHeaders);
      assert.equal(reply.status, 200);
    };

    const [seniorUnpostHttp] = await Promise.all([
      post("/api/money/documents/action", {
        docId, docType: "cashExpense", command: "unpost",
      }, { Cookie: seniorCookie }),
      answerNextJobV54((req) => {
        assert.equal(req.view, "moneyDocumentAction");
        assert.equal(req.command, "unpost");
        assert.equal(req.docId, docId);
        return {
          view: "moneyDocumentAction",
          id: docId,
          docType: "cashExpense",
          command: "unpost",
          posted: false,
          deletionMark: false,
          updatedStatement: {
            date: "2027-01-01",
            accountId: accId,
            accountName: "Касса магазина",
            accountKind: "cash",
            openingBalance: 12630.96,
            income: 0,
            expense: 0,
            closingBalance: 12630.96,
          },
        };
      }),
    ]);
    assert.equal(seniorUnpostHttp.status, 200);
    const seniorUnpostBody = await seniorUnpostHttp.json();
    assert.equal(seniorUnpostBody.posted, false);
    assert.equal(seniorUnpostBody.updatedStatement.closingBalance, 12630.96);

    const [adminDeleteHttp] = await Promise.all([
      post("/api/money/documents/action", {
        docId, docType: "cashExpense", command: "toggleDeletionMark",
      }, { Cookie: adminCookie }),
      answerNextJobV54((req) => {
        assert.equal(req.view, "moneyDocumentAction");
        assert.equal(req.command, "toggleDeletionMark");
        return {
          view: "moneyDocumentAction",
          id: docId,
          docType: "cashExpense",
          command: "toggleDeletionMark",
          posted: false,
          deletionMark: true,
        };
      }),
    ]);
    assert.equal(adminDeleteHttp.status, 200);
    assert.equal((await adminDeleteHttp.json()).deletionMark, true);
  } finally {
    server.closeAllConnections?.();
    await new Promise((done) => server.close(done));
    if (prevDb === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = prevDb;
    await rm(dir, { recursive: true, force: true });
  }
});
