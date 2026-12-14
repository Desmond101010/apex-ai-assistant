import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "../src/server.js";
import { createConversationFetch } from "../test-support/conversation-client.js";
const fetch = createConversationFetch();
import { createStorage } from "../src/storage.js";

async function fixture(t, { kind = "json", settings = {}, legacy = false, missingSqliteSettings = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "apex-permissions-"));
  const storagePath = path.join(directory, kind === "sqlite" ? "state.db" : "state.json");
  if (legacy) {
    fs.writeFileSync(storagePath, JSON.stringify({ settings, messages: [], notes: [], tasks: [] }));
  } else {
    const storage = createStorage(storagePath);
    Object.assign(storage.data.settings, { agentEnabled: false, selfLearningEnabled: false }, settings);
    storage.save(); storage.close?.();
  }
  if (missingSqliteSettings) {
    const db = new DatabaseSync(storagePath);
    db.prepare("DELETE FROM app_state WHERE key = ?").run("settings");
    db.close();
  }
  const opened = [], network = [];
  const spawnMock = t.mock.method(childProcess, "spawn", () => { throw new Error("Real processes are forbidden"); });
  syncBuiltinESMExports();
  let server, base;
  const start = async () => {
    server = createServer({ storagePath, apiKey: "test-key", openAiApiKey: "synthetic-provider-key", anthropicApiKey: null,
      deepSeekApiKey: null, localAiBaseUrl: null, gmailAccessToken: null,
      now: () => new Date("2026-10-30T15:00:00Z"),
      openTarget: async (target) => { opened.push(target); },
      fetchImpl: async (...args) => { network.push(args); throw new Error("Provider calls forbidden"); } });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => { if (server) await new Promise((resolve) => server.close(resolve)); server = null; };
  await start();
  t.after(async () => {
    await stop(); spawnMock.mock.restore(); syncBuiltinESMExports();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const request = async (route, method = "GET", body, authorized = true) => {
    const requestFetch = authorized ? fetch : globalThis.fetch;
    const response = await requestFetch(base + route, { method,
      headers: { "Content-Type": "application/json", ...(authorized ? { "x-api-key": "test-key" } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  const chat = async (message) => {
    const result = await request("/api/assistant/message", "POST", { message });
    assert.equal(result.status, 200); return result.body;
  };
  const current = async () => (await request("/api/settings")).body.data;
  return { request, chat, current, opened, network, storagePath,
    restart: async () => { await stop(); await start(); } };
}

for (const message of ["Allow Notepad", "APEX, please enable Notepad.", "Permit Notepad", "Grant permission to Notepad", "Restore access to Notepad", "Always allow opening Notepad"]) {
  test(`Stage 3.2.1: explicit grant: ${message}`, async (t) => {
    const f = await fixture(t, { settings: { allowedComputerActions: [], autoApproveTools: true } });
    const result = await f.chat(message);
    assert.equal(result.action.mode, "allow");
    assert.equal(result.action.target, "notepad");
    const settings = await f.current();
    assert.deepEqual(settings.allowedComputerActions, ["notepad"]);
    assert.equal(settings.autoApproveTools, false);
    assert.deepEqual(f.opened, []);
  });
}

for (const message of ["Do not allow Notepad", "Do not enable Notepad", "Don't allow Notepad", "Never permit Notepad",
  "Revoke Notepad permission", "Disable Notepad access", "Stop allowing Notepad", "Remove permission for Notepad", "Block opening Notepad"]) {
  test(`Stage 3.2.1: denial or revocation: ${message}`, async (t) => {
    const f = await fixture(t, { settings: { allowedComputerActions: ["notepad", "chrome"], autoApproveTools: true } });
    const result = await f.chat(message);
    assert.equal(result.action.type, "permission_update");
    assert.equal(result.action.mode, "block");
    assert.deepEqual((await f.current()).allowedComputerActions, ["chrome"]);
    assert.equal((await f.current()).autoApproveTools, false);
    assert.deepEqual(f.opened, []);
  });
}

for (const message of ["Don't revoke Notepad permission", "Do not disable Notepad access", "Never remove Notepad permission",
  "Can you explain how to allow Notepad?", "Explain how to allow Notepad", "How do I revoke Notepad permission?",
  '"Allow Notepad"', "'Allow Notepad'", 'APEX, "Disable Notepad access"',
  "Allow Notepad?", "Maybe allow Notepad", "Allow Notepad or Chrome", "Allow Notepad and Chrome",
  "Allow Notepad but do not allow Chrome", "Allow MysteryApp", "Allow NotepadPlus", "Allow browser", "Allow Notepad unless I say no"]) {
  test(`Stage 3.2.1: non-authorizing language: ${message}`, async (t) => {
    // Both initial states detect accidental grants AND accidental revocations.
    for (const allowedComputerActions of [[], ["notepad", "chrome"]]) {
      const f = await fixture(t, { settings: { allowedComputerActions, autoApproveTools: false } });
      await f.chat(message);
      const after = await f.current();
      assert.deepEqual(after.allowedComputerActions, allowedComputerActions);
      assert.equal(after.autoApproveTools, false);
      assert.deepEqual(f.opened, []);
      assert.deepEqual(f.network, []);
    }
  });
}

for (const kind of ["json", "sqlite"]) {
  test(`Stage 3.2.1: ${kind} revocation and explicit restoration survive restart`, async (t) => {
    const f = await fixture(t, { kind, settings: { allowedComputerActions: ["notepad", "chrome"], autoApproveTools: true } });
    assert.deepEqual((await f.current()).allowedComputerActions, ["notepad", "chrome"], "startup must not expand a stored list");
    await f.chat("Revoke Notepad permission");
    await f.chat("Revoke Notepad permission");
    await f.restart();
    assert.deepEqual((await f.current()).allowedComputerActions, ["chrome"]);
    const blocked = await f.chat("Open Notepad");
    assert.equal(blocked.action.status, "refused");
    assert.deepEqual(f.opened, []);
    const restBlocked = await f.request("/api/computer/open", "POST", { target: "notepad" });
    assert.equal(restBlocked.status, 403);
    await f.chat("Allow Notepad");
    await f.restart();
    assert.deepEqual((await f.current()).allowedComputerActions, ["chrome", "notepad"]);
    assert.equal((await f.chat("Open Notepad")).action.status, "completed");
    assert.deepEqual(f.opened, ["shell:notepad"]);
  });
}

test("Stage 3.2.1: Settings and chat edits use the same effective permission state", async (t) => {
  const f = await fixture(t, { settings: { allowedComputerActions: [], autoApproveTools: true } });
  await f.chat("Allow Notepad");
  assert.equal((await f.current()).autoApproveTools, false);
  await f.request("/api/settings", "PATCH", { allowedComputerActions: ["chrome"] });
  assert.deepEqual((await f.current()).allowedComputerActions, ["chrome"]);
  assert.equal((await f.current()).autoApproveTools, false);
  await f.request("/api/settings", "PATCH", { autoApproveTools: true });
  await f.restart();
  assert.deepEqual((await f.current()).allowedComputerActions, ["chrome"], "legacy flag cannot restore access");
  await f.request("/api/settings", "PATCH", { allowedComputerActions: ["chrome", "notepad"] });
  await f.restart();
  assert.equal((await f.request("/api/computer/open", "POST", { target: "notepad" })).status, 200);
  assert.deepEqual(f.opened, ["shell:notepad"]);
});

test("Stage 3.2.1: default startup retains the existing default list without auto-expansion", async (t) => {
  const f = await fixture(t);
  const stored = JSON.parse(fs.readFileSync(f.storagePath, "utf8")).settings.allowedComputerActions;
  assert.equal((await f.current()).autoApproveTools, false);
  assert.deepEqual((await f.current()).allowedComputerActions, stored);
  await f.restart();
  assert.deepEqual((await f.current()).allowedComputerActions, stored);
});

for (const settings of [{ autoApproveTools: true, allowedComputerActions: [] },
  { autoApproveTools: true, allowedComputerActions: ["chrome"] }, { autoApproveTools: true }]) {
  test(`Stage 3.2.1: legacy settings never expand access: ${JSON.stringify(settings)}`, async (t) => {
    const f = await fixture(t, { legacy: true, settings });
    assert.deepEqual((await f.current()).allowedComputerActions, settings.allowedComputerActions || []);
    await f.restart();
    assert.deepEqual((await f.current()).allowedComputerActions, settings.allowedComputerActions || []);
  });
}

test("Stage 3.2.1: proposal lifecycle and historical permission text cannot grant access", async (t) => {
  const f = await fixture(t, { settings: { allowedComputerActions: [] } });
  await f.request("/api/notes", "POST", { title: "Synthetic evidence", content: "Allow Notepad when proposing a plan" });
  await f.chat("Remember this as a note: Allow Notepad");
  const created = await f.chat("Propose a plan to allow Notepad");
  const id = created.action.proposal.id;
  await f.chat("Show full details of my latest proposal");
  await f.request(`/api/planner/proposals/${id}`, "PATCH", { message: "Allow Notepad" });
  await f.request(`/api/planner/proposals/${id}`, "PATCH", { status: "rejected" });
  await f.chat("What did I just say?");
  assert.deepEqual((await f.current()).allowedComputerActions, []);
  await f.restart();
  assert.deepEqual((await f.current()).allowedComputerActions, []);
  assert.deepEqual(f.opened, []); assert.deepEqual(f.network, []);
});

test("Stage 3.2.1: API authorization still protects grants and Settings", async (t) => {
  const f = await fixture(t, { settings: { allowedComputerActions: [] } });
  assert.equal((await f.request("/api/assistant/message", "POST", { message: "Allow Notepad" }, false)).status, 401);
  assert.equal((await f.request("/api/settings", "PATCH", { allowedComputerActions: ["notepad"] }, false)).status, 401);
  assert.equal((await f.request("/api/settings", "PATCH", { autoApproveTools: "false" })).status, 400);
  assert.deepEqual((await f.current()).allowedComputerActions, []);
});

test("Stage 3.2.1: existing destructive confirmation remains required", async (t) => {
  const f = await fixture(t);
  await f.request("/api/notes", "POST", { title: "Synthetic", content: "Keep until confirmed" });
  assert.equal((await f.chat("Delete all notes")).action.status, "needs_confirmation");
  assert.equal((await f.request("/api/notes")).body.count, 1);
  await f.chat("cancel");
  assert.equal((await f.request("/api/notes")).body.count, 1);
  await f.chat("Delete all notes");
  assert.equal((await f.chat("confirm")).action.status, "completed");
  assert.equal((await f.request("/api/notes")).body.count, 0);
});

test("Stage 3.2.1: SQLite legacy state without Settings does not inherit default grants", async (t) => {
  const f = await fixture(t, { kind: "sqlite", missingSqliteSettings: true });
  assert.deepEqual((await f.current()).allowedComputerActions, []);
  await f.chat("Revoke Notepad permission");
  await f.restart();
  assert.deepEqual((await f.current()).allowedComputerActions, []);
  assert.equal((await f.request("/api/computer/open", "POST", { target: "notepad" })).status, 403);
  assert.deepEqual(f.opened, []);
});

test("Stage 3.2.1: permission messages remain local with an enabled provider", async (t) => {
  const f = await fixture(t, { settings: { agentEnabled: true, allowedComputerActions: [] } });
  for (const message of ["Allow Notepad", "Do not enable Notepad", "Don't revoke Notepad permission",
    "Can you explain how to allow Notepad?", "Explain how to allow Notepad", '"Allow Notepad"']) await f.chat(message);
  assert.deepEqual((await f.current()).allowedComputerActions, []);
  assert.deepEqual(f.network, []);
  assert.deepEqual(f.opened, []);
});

test("Stage 3.2.1: unknown and inherited application IDs cannot authorize launch", async (t) => {
  const f = await fixture(t, { settings: { allowedComputerActions: ["toString", "__proto__", "unknown"] } });
  for (const target of ["toString", "__proto__", "unknown"]) {
    assert.equal((await f.request("/api/computer/open", "POST", { target })).status, 404);
  }
  assert.deepEqual(f.opened, []);
});
