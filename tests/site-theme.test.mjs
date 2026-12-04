import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { UserAuthService } from "../src/backend/auth/user-auth-service.ts";
import { createAggregatorServer } from "../src/backend/http/create-server.ts";

function extractCookie(response) {
  const header = response.headers.get("set-cookie");
  assert.ok(header, "Expected Set-Cookie header");
  return header.split(";")[0];
}

test("site theme endpoint allows public GET with ETag, enforces admin PUT, validates input, and persists across restarts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aggregator-site-theme-"));
  const previousPath = process.env.GARAGE_DB_PATH;
  process.env.GARAGE_DB_PATH = join(directory, "garage.sqlite");
  const auth = new UserAuthService(process.env.GARAGE_DB_PATH, "Администратор", "admin-test-pass");
  const server = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
    auth,
  });

  try {
    await new Promise((resolvePromise, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;

    // 1. Public unauthenticated GET returns default theme and ETag.
    const initial = await fetch(`${origin}/api/ui-preferences/theme`);
    assert.equal(initial.status, 200);
    const initialEtag = initial.headers.get("etag");
    assert.ok(initialEtag);
    assert.deepEqual(await initial.json(), {
      theme: "default",
      snow: true,
      garland: true,
      garlandBlinkIntensity: 70,
      garlandBlinkSpeed: 1.25,
      snowSpeed: 1,
      updatedAt: null,
    });

    // 2. Conditional GET with matching ETag returns 304 Not Modified.
    const notModified = await fetch(`${origin}/api/ui-preferences/theme`, {
      headers: { "If-None-Match": initialEtag },
    });
    assert.equal(notModified.status, 304);
    assert.equal(await notModified.text(), "");

    // 3. Unauthenticated PUT is rejected with 401.
    const unauthPut = await fetch(`${origin}/api/ui-preferences/theme`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme: "new-year" }),
    });
    assert.equal(unauthPut.status, 401);

    // 4. Login as admin and create a non-admin employee with only repairs permission.
    const adminLogin = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Администратор", password: "admin-test-pass" }),
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = extractCookie(adminLogin);

    const createUser = await fetch(`${origin}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ fio: "Механик Иванов", password: "user-test-pass", permissions: ["repairs"] }),
    });
    assert.equal(createUser.status, 201);

    const userLogin = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fio: "Механик Иванов", password: "user-test-pass" }),
    });
    assert.equal(userLogin.status, 200);
    const userCookie = extractCookie(userLogin);

    // 5. Non-admin can GET theme, but cannot PUT theme (403).
    const userGet = await fetch(`${origin}/api/ui-preferences/theme`, { headers: { Cookie: userCookie } });
    assert.equal(userGet.status, 200);
    const userPut = await fetch(`${origin}/api/ui-preferences/theme`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: userCookie },
      body: JSON.stringify({ theme: "new-year" }),
    });
    assert.equal(userPut.status, 403);

    // 6. Invalid payloads return 400.
    for (const invalidBody of [
      { theme: "neon" },
      { theme: "new-year", snow: "yes" },
      { theme: "new-year", garland: 1 },
      { theme: "new-year", garlandBlinkIntensity: 150 },
      { theme: "new-year", garlandBlinkIntensity: -5 },
      { theme: "new-year", garlandBlinkSpeed: 5 },
      { theme: "new-year", snowSpeed: 0 },
      ["new-year"],
    ]) {
      const invalid = await fetch(`${origin}/api/ui-preferences/theme`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify(invalidBody),
      });
      assert.equal(invalid.status, 400);
    }

    // 7. Admin enables New Year theme with custom blink intensity, blink speed, and snow speed.
    const saved = await fetch(`${origin}/api/ui-preferences/theme`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        theme: "new-year",
        snow: false,
        garland: true,
        garlandBlinkIntensity: 90,
        garlandBlinkSpeed: 2.25,
        snowSpeed: 1.75,
      }),
    });
    assert.equal(saved.status, 200);
    const savedPayload = await saved.json();
    assert.equal(savedPayload.theme, "new-year");
    assert.equal(savedPayload.snow, false);
    assert.equal(savedPayload.garland, true);
    assert.equal(savedPayload.garlandBlinkIntensity, 90);
    assert.equal(savedPayload.garlandBlinkSpeed, 2.25);
    assert.equal(savedPayload.snowSpeed, 1.75);
    assert.equal(typeof savedPayload.updatedAt, "string");

    // 8. Non-admin immediately gets updated theme and new ETag.
    const afterUpdate = await fetch(`${origin}/api/ui-preferences/theme`, {
      headers: { Cookie: userCookie, "If-None-Match": initialEtag },
    });
    assert.equal(afterUpdate.status, 200);
    assert.notEqual(afterUpdate.headers.get("etag"), initialEtag);
    assert.deepEqual(await afterUpdate.json(), savedPayload);
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }

  // 9. Verify persistence across server restart with the same SQLite database.
  const server2 = createAggregatorServer({
    application: { streamSearch: async () => {}, listSupplierSessions: () => [] },
    publicDir: resolve("src/frontend"),
  });
  try {
    await new Promise((resolvePromise, reject) => {
      server2.once("error", reject);
      server2.listen(0, "127.0.0.1", resolvePromise);
    });
    const origin2 = `http://127.0.0.1:${server2.address().port}`;
    const persisted = await fetch(`${origin2}/api/ui-preferences/theme`);
    assert.equal(persisted.status, 200);
    const payload = await persisted.json();
    assert.equal(payload.theme, "new-year");
    assert.equal(payload.snow, false);
    assert.equal(payload.garland, true);
    assert.equal(payload.garlandBlinkIntensity, 90);
    assert.equal(payload.garlandBlinkSpeed, 2.25);
    assert.equal(payload.snowSpeed, 1.75);
  } finally {
    await new Promise((resolvePromise) => server2.close(resolvePromise));
    if (previousPath === undefined) delete process.env.GARAGE_DB_PATH;
    else process.env.GARAGE_DB_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
