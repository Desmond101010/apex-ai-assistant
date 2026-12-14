import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createServer } from "../src/server.js";
import { createConversationFetch } from "../test-support/conversation-client.js";
import { fetchDueReminders, markReminderNotified } from "../desktop/reminder-api.js";

async function fixture(t, { apiKey = "test-key", now = () => new Date() } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "apex-api-security-"));
  const options = {
    apiKey,
    storagePath: path.join(directory, "state.json"),
    openAiApiKey: null,
    anthropicApiKey: null,
    deepSeekApiKey: null,
    localAiBaseUrl: null,
    now
  };
  let activeServer = createServer(options);
  const listen = (instance) => new Promise((resolve) => instance.listen(0, "127.0.0.1", resolve));
  await listen(activeServer);
  let baseUrl = `http://127.0.0.1:${activeServer.address().port}`;
  t.after(async () => {
    if (activeServer?.listening) await new Promise((resolve, reject) => activeServer.close((error) => error ? reject(error) : resolve()));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return {
    get baseUrl() { return baseUrl; },
    get server() { return activeServer; },
    async restart(nextApiKey = apiKey) {
      await new Promise((resolve, reject) => activeServer.close((error) => error ? reject(error) : resolve()));
      activeServer = createServer({ ...options, apiKey: nextApiKey });
      await listen(activeServer);
      baseUrl = `http://127.0.0.1:${activeServer.address().port}`;
      return baseUrl;
    }
  };
}

test("Priority 1: API_KEY unset leaves only the approved public routes available", async (t) => {
  const { baseUrl } = await fixture(t, { apiKey: null });
  for (const route of ["/health", "/api", "/"]) {
    const response = await globalThis.fetch(`${baseUrl}${route}`);
    assert.equal(response.status, 200, route);
  }
  const root = await globalThis.fetch(`${baseUrl}/api`);
  const catalog = await root.json();
  assert.equal(Object.hasOwn(catalog, "database"), false);

  for (const route of ["/api/status", "/api/settings", "/api/tasks", "/api/assistant/history", "/api/brain"]) {
    const response = await globalThis.fetch(`${baseUrl}${route}`, { headers: { "X-API-Key": "test-key" } });
    assert.equal(response.status, 503, route);
    assert.equal((await response.json()).error.code, "api_auth_not_configured");
  }
  const write = await globalThis.fetch(`${baseUrl}/api/tasks`, {
    method: "POST",
    headers: { "X-API-Key": "test-key", "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Must remain inaccessible" })
  });
  assert.equal(write.status, 503);
  const home = await globalThis.fetch(baseUrl);
  assert.equal(home.headers.get("set-cookie"), null, "an unconfigured server must not issue a browser API session");
});

test("Priority 1: blank API key also fails closed for private routes", async (t) => {
  const { baseUrl } = await fixture(t, { apiKey: "   " });
  const response = await globalThis.fetch(`${baseUrl}/api/tasks`);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, "api_auth_not_configured");
});

test("Priority 1: every implemented private API route and method authenticates at the boundary", async (t) => {
  const { baseUrl } = await fixture(t);
  const routes = [
    ["GET", "/api/status"], ["GET", "/api/metrics"], ["GET", "/api/settings"], ["PATCH", "/api/settings"],
    ["GET", "/api/planner/proposals"], ["POST", "/api/planner/proposals"], ["GET", "/api/planner/proposals/prp_missing"], ["PATCH", "/api/planner/proposals/prp_missing"],
    ["GET", "/api/language/corrections"], ["GET", "/api/brain"], ["GET", "/api/search?q=synthetic"],
    ["GET", "/api/computer/actions"], ["POST", "/api/computer/open"], ["GET", "/api/computer/files/search?q=server"], ["GET", "/api/computer/files/list"],
    ["POST", "/api/computer/files/open"], ["POST", "/api/computer/files/create"], ["POST", "/api/computer/files/write"], ["POST", "/api/computer/files/rename"], ["POST", "/api/computer/folders/create"],
    ["GET", "/api/tasks"], ["POST", "/api/tasks"], ["GET", "/api/tasks/tsk_missing"], ["PATCH", "/api/tasks/tsk_missing"], ["DELETE", "/api/tasks/tsk_missing"],
    ["GET", "/api/notes"], ["POST", "/api/notes"], ["GET", "/api/notes/nte_missing"], ["DELETE", "/api/notes/nte_missing"],
    ["GET", "/api/knowledge"], ["POST", "/api/knowledge"], ["GET", "/api/knowledge/knw_missing"], ["PATCH", "/api/knowledge/knw_missing"], ["DELETE", "/api/knowledge/knw_missing"],
    ["GET", "/api/learning/status"], ["POST", "/api/learning/run"],
    ["GET", "/api/reminders"], ["POST", "/api/reminders"], ["GET", "/api/reminders/due"], ["GET", "/api/reminders/rem_missing"], ["DELETE", "/api/reminders/rem_missing"], ["POST", "/api/reminders/rem_missing/notify"],
    ["GET", "/api/integrations/gmail/status"], ["GET", "/api/integrations/gmail/messages"],
    ["POST", "/api/assistant/message"], ["POST", "/api/assistant/transcribe"], ["POST", "/api/assistant/speech"], ["GET", "/api/assistant/speech/status"], ["POST", "/api/assistant/speech/warm"],
    ["GET", "/api/assistant/history"], ["DELETE", "/api/assistant/history"], ["GET", "/api/activity"], ["DELETE", "/api/activity"]
  ];
  for (const [method, route] of routes) {
    const response = await globalThis.fetch(`${baseUrl}${route}`, { method });
    assert.equal(response.status, 401, `${method} ${route}`);
    assert.equal((await response.json()).error.code, "unauthorized", `${method} ${route}`);
  }
});

test("Priority 1: unknown, unsupported, and encoded API paths cannot skip authentication", async (t) => {
  const { baseUrl } = await fixture(t);
  for (const [method, route] of [
    ["GET", "/api/not-a-route"], ["PUT", "/api/tasks"], ["POST", "/api"],
    ["GET", "/api%2Ftasks"], ["GET", "/%61pi/tasks"], ["GET", "/api/%74asks"], ["GET", "/api/tasks/"]
  ]) {
    const response = await globalThis.fetch(`${baseUrl}${route}`, { method });
    assert.equal(response.status, 401, `${method} ${route}`);
  }
});

test("Priority 1: authentication rejects a mutation before parsing an invalid body", async (t) => {
  const { baseUrl } = await fixture(t);
  const response = await globalThis.fetch(`${baseUrl}/api/tasks`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "this is not JSON"
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "unauthorized");
  const list = await globalThis.fetch(`${baseUrl}/api/tasks`, { headers: { "X-API-Key": "test-key" } });
  assert.equal((await list.json()).count, 0);
});

test("Priority 1: private GET routes reject missing and invalid API keys", async (t) => {
  const { baseUrl } = await fixture(t);
  for (const route of ["/api/status", "/api/settings", "/api/tasks", "/api/notes", "/api/knowledge", "/api/reminders", "/api/search?q=x", "/api/assistant/history", "/api/activity", "/api/brain", "/api/computer/files/list"]) {
    for (const headers of [{}, { "X-API-Key": "wrong-key" }]) {
      const response = await globalThis.fetch(`${baseUrl}${route}`, { headers });
      assert.equal(response.status, 401, `${route} ${headers["X-API-Key"] ? "invalid key" : "missing key"}`);
      assert.equal((await response.json()).error.code, "unauthorized");
    }
  }
});

test("Priority 1: valid API keys authorize private reads and state-changing requests", async (t) => {
  const { baseUrl } = await fixture(t);
  const headers = { "X-API-Key": "test-key", "Content-Type": "application/json" };
  const read = await globalThis.fetch(`${baseUrl}/api/status`, { headers: { "X-API-Key": "test-key" } });
  assert.equal(read.status, 200);
  for (const key of [null, "wrong-key"]) {
    const denied = await globalThis.fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { "X-API-Key": key } : {}) },
      body: JSON.stringify({ title: "Must not persist" })
    });
    assert.equal(denied.status, 401);
  }
  const created = await globalThis.fetch(`${baseUrl}/api/tasks`, {
    method: "POST", headers, body: JSON.stringify({ title: "Synthetic authenticated task" })
  });
  assert.equal(created.status, 201);
  const list = await globalThis.fetch(`${baseUrl}/api/tasks`, { headers: { "X-API-Key": "test-key" } });
  assert.equal((await list.json()).count, 1);
});

test("Priority 1: HttpOnly same-origin application sessions preserve browser and Electron UI access", async (t) => {
  const { baseUrl } = await fixture(t);
  const browser = createConversationFetch({ apiKey: null });
  const home = await browser(baseUrl);
  assert.equal(home.status, 200);
  const cookie = home.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Strict/i);
  assert.match(cookie, /Path=\/api/i);

  const created = await browser(`${baseUrl}/api/tasks`, {
    method: "POST",
    headers: { Origin: baseUrl, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Synthetic browser task" })
  });
  assert.equal(created.status, 201);
  const list = await browser(`${baseUrl}/api/tasks`, { headers: { Origin: baseUrl } });
  assert.equal((await list.json()).count, 1);
});

test("desktop-style browser session authenticates the private metrics request", async (t) => {
  const { baseUrl } = await fixture(t, { apiKey: "synthetic-desktop-key" });
  const browser = createConversationFetch({ apiKey: null });
  const home = await browser(baseUrl);
  assert.equal(home.status, 200);
  assert.match(home.headers.get("set-cookie"), /HttpOnly/i);
  assert.match(home.headers.get("set-cookie"), /SameSite=Strict/i);

  const metrics = await browser(`${baseUrl}/api/metrics`);
  assert.equal(metrics.status, 200);
  assert.equal((await metrics.json()).data.name, "APEX");
});

test("Priority 1: foreign browser origins are rejected for reads, writes, and preflight", async (t) => {
  const { baseUrl } = await fixture(t);
  const read = await globalThis.fetch(`${baseUrl}/api/tasks`, {
    headers: { Origin: "https://attacker.example", "X-API-Key": "test-key" }
  });
  assert.equal(read.status, 403);

  const write = await globalThis.fetch(`${baseUrl}/api/tasks`, {
    method: "POST",
    headers: { Origin: "https://attacker.example", "X-API-Key": "test-key", "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Must not persist" })
  });
  assert.equal(write.status, 403);

  const preflight = await globalThis.fetch(`${baseUrl}/api/tasks`, {
    method: "OPTIONS",
    headers: { Origin: "https://attacker.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-api-key" }
  });
  assert.equal(preflight.status, 403);

  const list = await globalThis.fetch(`${baseUrl}/api/tasks`, { headers: { "X-API-Key": "test-key" } });
  assert.equal((await list.json()).count, 0);
});

test("Priority 1: state-changing JSON routes reject missing or incorrect content types", async (t) => {
  const { baseUrl } = await fixture(t);
  for (const contentType of [undefined, "text/plain", "application/x-www-form-urlencoded"]) {
    const headers = { "X-API-Key": "test-key" };
    if (contentType) headers["Content-Type"] = contentType;
    const response = await globalThis.fetch(`${baseUrl}/api/tasks`, {
      method: "POST", headers, body: JSON.stringify({ title: "Must not persist" })
    });
    assert.equal(response.status, 415, contentType || "missing Content-Type");
  }
  const list = await globalThis.fetch(`${baseUrl}/api/tasks`, { headers: { "X-API-Key": "test-key" } });
  assert.equal((await list.json()).count, 0);
});

test("Priority 1: same-origin preflight and non-browser API clients remain supported", async (t) => {
  const { baseUrl } = await fixture(t);
  const preflight = await globalThis.fetch(`${baseUrl}/api/tasks`, {
    method: "OPTIONS",
    headers: { Origin: baseUrl, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-api-key" }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), baseUrl);

  const created = await globalThis.fetch(`${baseUrl}/api/tasks`, {
    method: "POST",
    headers: { "X-API-Key": "test-key", "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Synthetic API client task" })
  });
  assert.equal(created.status, 201);
});

test("Priority 1: public diagnostics omit host and filesystem paths", async (t) => {
  const { baseUrl } = await fixture(t);
  const catalog = await (await globalThis.fetch(`${baseUrl}/api`)).json();
  const status = await (await globalThis.fetch(`${baseUrl}/api/status`, { headers: { "X-API-Key": "test-key" } })).json();
  assert.equal(Object.hasOwn(catalog, "database"), false);
  assert.equal(Object.hasOwn(status.data, "database"), false);
  assert.equal(Object.hasOwn(status.data, "hostname"), false);
});

test("Priority 1: public health and catalog responses disclose no private records", async (t) => {
  const { baseUrl } = await fixture(t);
  const created = await globalThis.fetch(`${baseUrl}/api/notes`, {
    method: "POST",
    headers: { "X-API-Key": "test-key", "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Synthetic private marker", content: "Private content marker" })
  });
  assert.equal(created.status, 201);

  const healthResponse = await globalThis.fetch(`${baseUrl}/health`);
  const health = await healthResponse.json();
  assert.equal(healthResponse.status, 200);
  assert.deepEqual(Object.keys(health).sort(), ["name", "status", "timestamp", "uptimeSeconds", "version"]);
  const catalog = await (await globalThis.fetch(`${baseUrl}/api`)).json();
  assert.equal(JSON.stringify(health).includes("Private content marker"), false);
  assert.equal(JSON.stringify(catalog).includes("Synthetic private marker"), false);
  assert.equal(JSON.stringify(catalog).includes("Private content marker"), false);
});

test("Priority 1: Electron reminder client authenticates both main-process requests", async (t) => {
  const { baseUrl } = await fixture(t);
  const create = await globalThis.fetch(`${baseUrl}/api/reminders`, {
    method: "POST",
    headers: { "X-API-Key": "test-key", "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Synthetic Electron reminder", dueAt: "2020-01-01T00:00:00.000Z" })
  });
  assert.equal(create.status, 201);
  const reminder = (await create.json()).data;

  const due = await fetchDueReminders({ serverUrl: baseUrl, apiKey: "test-key" });
  assert.equal(due.some((item) => item.id === reminder.id), true);
  const notified = await markReminderNotified({ serverUrl: baseUrl, apiKey: "test-key", reminderId: reminder.id });
  assert.equal(notified.data.id, reminder.id);
  assert.equal((await fetchDueReminders({ serverUrl: baseUrl, apiKey: "test-key" })).some((item) => item.id === reminder.id), false);

  await assert.rejects(fetchDueReminders({ serverUrl: baseUrl, apiKey: null }), /valid X-API-Key/i);
});

test("Priority 1: browser sessions expire after the configured lifetime", async (t) => {
  let clock = new Date("2026-12-10T12:00:00.000Z");
  const fixtureState = await fixture(t, { now: () => new Date(clock) });
  const home = await globalThis.fetch(fixtureState.baseUrl);
  const cookie = home.headers.get("set-cookie").split(";", 1)[0];
  const beforeExpiry = await globalThis.fetch(`${fixtureState.baseUrl}/api/tasks`, { headers: { Cookie: cookie } });
  assert.equal(beforeExpiry.status, 200);

  clock = new Date(clock.getTime() + 12 * 60 * 60_000);
  const expired = await globalThis.fetch(`${fixtureState.baseUrl}/api/tasks`, { headers: { Cookie: cookie } });
  assert.equal(expired.status, 401);
});

test("Priority 1: server restart and API key rotation invalidate prior browser sessions", async (t) => {
  const f = await fixture(t);
  const home = await globalThis.fetch(f.baseUrl);
  const cookie = home.headers.get("set-cookie").split(";", 1)[0];

  await f.restart("test-key");
  const afterRestart = await globalThis.fetch(`${f.baseUrl}/api/tasks`, { headers: { Cookie: cookie } });
  assert.equal(afterRestart.status, 401);

  const newHome = await globalThis.fetch(f.baseUrl);
  const oldCookie = newHome.headers.get("set-cookie").split(";", 1)[0];
  await f.restart("rotated-test-key");
  const afterRotation = await globalThis.fetch(`${f.baseUrl}/api/tasks`, { headers: { Cookie: oldCookie } });
  assert.equal(afterRotation.status, 401);
  const nativeClient = await globalThis.fetch(`${f.baseUrl}/api/tasks`, { headers: { "X-API-Key": "rotated-test-key" } });
  assert.equal(nativeClient.status, 200);
});

test("Priority 1: cookie-authenticated mutations require same-origin evidence", async (t) => {
  const { baseUrl } = await fixture(t);
  const home = await globalThis.fetch(baseUrl);
  const cookie = home.headers.get("set-cookie").split(";", 1)[0];
  for (const extraHeaders of [
    {},
    { Origin: baseUrl, "Sec-Fetch-Site": "cross-site" },
    { Origin: "http://127.0.0.1:1", "Sec-Fetch-Site": "same-origin" }
  ]) {
    const response = await globalThis.fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json", ...extraHeaders },
      body: JSON.stringify({ title: "Must not persist" })
    });
    assert.equal(response.status, 403);
  }
  const list = await globalThis.fetch(`${baseUrl}/api/tasks`, { headers: { "X-API-Key": "test-key" } });
  assert.equal((await list.json()).count, 0);
});

test("Priority 1: native API-key mutations without Origin remain supported", async (t) => {
  const { baseUrl } = await fixture(t);
  const response = await globalThis.fetch(`${baseUrl}/api/tasks`, {
    method: "POST",
    headers: { "X-API-Key": "test-key", "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Native client task" })
  });
  assert.equal(response.status, 201);
});

test("Priority 1: cookie sessions reject foreign and different-port origins", async (t) => {
  const { baseUrl } = await fixture(t);
  const home = await globalThis.fetch(baseUrl);
  const cookie = home.headers.get("set-cookie").split(";", 1)[0];
  for (const origin of ["https://attacker.example", "http://127.0.0.1:1"]) {
    const response = await globalThis.fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Must not persist" })
    });
    assert.equal(response.status, 403, origin);
  }
  const native = await globalThis.fetch(`${baseUrl}/api/tasks`, {
    headers: { "X-API-Key": "test-key" }
  });
  assert.equal(native.status, 200, "native key clients without Origin remain supported");
});
