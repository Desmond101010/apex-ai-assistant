import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { createServer } from "../src/server.js";
import { createStorage } from "../src/storage.js";
import { createConversationFetch } from "../test-support/conversation-client.js";
import { bindConfirmation, consumeConfirmation, invalidateConfirmation, verifyConfirmation } from "../src/confirmation-security.js";

const NOW = new Date("2026-10-30T15:00:00Z");
const descriptor = () => ({ canonicalTarget: ["synthetic/project/note.txt"], arguments: { content: "Original", path: "note.txt" },
  authorization: { allowed: ["notepad"], version: 0 }, resources: { inode: 1 } });
const bound = () => bindConfirmation({ type: "write_project_file", summary: "Synthetic write", data: { intent: { content: "Original" } } }, descriptor(), "caller-a", NOW);

test("Stage 3.2.3: confirmation seals identity, arguments, origin, clock and status", () => {
  const pending = bound();
  assert.equal(pending.createdAt, NOW.toISOString());
  assert.equal(pending.expiresAt, "2026-10-30T15:02:00.000Z");
  assert.equal(verifyConfirmation(pending, descriptor(), "caller-a", NOW), null);
  assert.match(pending.fingerprint, /^[a-f0-9]{64}$/);
  assert.notEqual(bound().id, pending.id);
  assert.equal(consumeConfirmation(pending), true);
  assert.equal(pending.status, "consumed");
  assert.equal(consumeConfirmation(pending), false);
  pending.status = "pending";
  assert.equal(consumeConfirmation(pending), false, "resetting the public status cannot replay a consumed approval");
});

for (const [name, mutate] of Object.entries({
  arguments: (p) => { p.arguments.content = "Changed"; },
  data: (p) => { p.data.intent.content = "Changed"; },
  target: (p) => { p.canonicalTarget = ["another/file.txt"]; },
  type: (p) => { p.type = "clear_notes"; },
  identity: (p) => { p.id = "confirm_replaced"; },
  expiry: (p) => { p.expiresAt = "2099-01-01T00:00:00Z"; },
  fingerprint: (p) => { p.fingerprint = "forged"; }
})) {
  test(`Stage 3.2.3: changing sealed ${name} cannot authorize execution`, () => {
    const pending = bound(); mutate(pending);
    assert.equal(verifyConfirmation(pending, descriptor(), "caller-a", NOW), "confirmation_changed");
  });
}

test("Stage 3.2.3: current target, resources and authorization must still match", () => {
  for (const field of ["canonicalTarget", "arguments", "authorization", "resources"]) {
    const current = descriptor(); current[field] = { changed: true };
    assert.equal(verifyConfirmation(bound(), current, "caller-a", NOW), "action_or_authorization_changed");
  }
});

test("Stage 3.2.3: expiry, caller mismatch, cancellation and forged clones fail closed", () => {
  assert.equal(verifyConfirmation(bound(), descriptor(), "caller-a", new Date(NOW.getTime() + 120_000)), "confirmation_expired");
  assert.equal(verifyConfirmation(bound(), descriptor(), "caller-b", NOW), "caller_context_mismatch");
  assert.equal(verifyConfirmation(structuredClone(bound()), descriptor(), "caller-a", NOW), "inactive_confirmation");
  const pending = bound(); invalidateConfirmation(pending, "cancelled");
  assert.equal(verifyConfirmation(pending, descriptor(), "caller-a", NOW), "inactive_confirmation");
});

async function fixture(t, { provider = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "apex-confirmations-"));
  const storagePath = path.join(directory, "state.json");
  const storage = createStorage(storagePath);
  Object.assign(storage.data.settings, { agentEnabled: provider, selfLearningEnabled: false, autoApproveTools: false, allowedComputerActions: ["notepad"] });
  storage.data.notes = [{ id: "note-a", title: "Synthetic", content: "Keep until confirmed" }];
  storage.data.tasks = [{ id: "task-a", title: "Synthetic", completed: false }];
  storage.save();
  let clock = new Date(NOW), providerCalls = 0;
  const opened = [];
  const spawnMock = t.mock.method(childProcess, "spawn", () => { throw new Error("No real processes allowed"); });
  syncBuiltinESMExports();
  const server = createServer({ storagePath, apiKey: "test-key", now: () => new Date(clock),
    openAiApiKey: provider ? "synthetic-key" : null, anthropicApiKey: null, deepSeekApiKey: null, localAiBaseUrl: null,
    openTarget: async (...args) => opened.push(args),
    fetchImpl: async () => { providerCalls++; return { ok: true, json: async () => ({ output_text: "yes", output: [] }) }; } });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    spawnMock.mock.restore(); syncBuiltinESMExports();
    assert.ok(directory.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const client = () => {
    const fetch = createConversationFetch();
    const request = async (route, method = "GET", body) => {
      const response = await fetch(base + route, { method, headers: { "Content-Type": "application/json", "x-api-key": "test-key" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      assert.equal(response.status < 500, true);
      return { status: response.status, body: response.status === 204 ? null : await response.json() };
    };
    return { request, send: async (message, extra = {}) => (await request("/api/assistant/message", "POST", { message, ...extra })).body };
  };
  return { ...client(), client, base, opened, setClock: (value) => { clock = value; }, calls: () => providerCalls };
}

test("Stage 3.2.3: immediate approval executes once and duplicate/replay cannot execute", async (t) => {
  const f = await fixture(t);
  const pending = await f.send("Delete all notes");
  assert.equal(pending.action.status, "needs_confirmation");
  assert.match(pending.reply, /15:02:00/);
  assert.equal((await f.send("APEX, yes.", { preferFast: true })).action.status, "completed");
  assert.equal((await f.request("/api/notes")).body.count, 0);
  await f.request("/api/notes", "POST", { title: "New", content: "Must not be deleted by replay" });
  assert.equal((await f.send("yes")).action.status, "refused");
  assert.equal((await f.send(`confirm ${pending.action.confirmationId}`)).action.status, "refused");
  assert.equal((await f.request("/api/notes")).body.count, 1);
});

test("Stage 3.2.3: an unrelated conversation invalidates an older generic yes", async (t) => {
  const f = await fixture(t);
  await f.send("Delete all notes");
  await f.send("Hello APEX");
  assert.equal((await f.send("yes")).action.status, "refused");
  assert.equal((await f.request("/api/notes")).body.count, 1);
});

test("Stage 3.2.3: expired approvals cannot execute", async (t) => {
  const f = await fixture(t);
  await f.send("Delete all notes");
  f.setClock(new Date(NOW.getTime() + 120_000));
  const result = await f.send("confirm");
  assert.equal(result.action.reason, "confirmation_expired");
  assert.equal((await f.request("/api/notes")).body.count, 1);
});

test("Stage 3.2.3: replacing a pending action invalidates the previous ID", async (t) => {
  const f = await fixture(t);
  const first = await f.send("Delete all notes");
  const second = await f.send("Delete all tasks");
  assert.notEqual(first.action.confirmationId, second.action.confirmationId);
  assert.equal((await f.send(`confirm ${first.action.confirmationId}`)).action.status, "refused");
  assert.equal((await f.request("/api/notes")).body.count, 1);
  assert.equal((await f.request("/api/tasks")).body.count, 1);
});

test("Stage 3.2.3: current collection contents and permission changes invalidate approval", async (t) => {
  const f = await fixture(t);
  await f.send("Delete all notes");
  await f.request("/api/notes", "POST", { title: "Another", content: "Not in the approved scope" });
  assert.equal((await f.send("yes")).action.reason, "action_or_authorization_changed");
  assert.equal((await f.request("/api/notes")).body.count, 2);
  await f.send("Delete all notes");
  await f.request("/api/settings", "PATCH", { allowedComputerActions: [] });
  assert.equal((await f.send("yes")).action.status, "refused");
  assert.equal((await f.request("/api/notes")).body.count, 2);
});

test("Stage 3.2.3: rejection cancels and cannot later be approved", async (t) => {
  const f = await fixture(t);
  const pending = await f.send("Delete all notes");
  assert.equal((await f.send("no")).action.status, "cancelled");
  assert.equal((await f.send(`confirm ${pending.action.confirmationId}`)).action.status, "refused");
  assert.equal((await f.request("/api/notes")).body.count, 1);
});

test("Stage 3.2.3: another client sharing the API key cannot approve the caller's request", async (t) => {
  const f = await fixture(t);
  const pending = await f.send("Delete all notes");
  const other = f.client();
  const rejected = await other.send(`confirm ${pending.action.confirmationId}`, { conversationId: "caller-a", user: "owner" });
  assert.equal(rejected.action.reason, "caller_context_mismatch");
  assert.equal((await f.request("/api/notes")).body.count, 1);
  // Explicit IDs still require the owning server-issued context.
  assert.equal((await f.send(`confirm ${pending.action.confirmationId}`)).action.status, "completed");
});

test("Stage 3.2.3: a legacy API client that drops the conversation token fails closed", async (t) => {
  const f = await fixture(t);
  const pending = await f.send("Delete all notes");
  const response = await globalThis.fetch(f.base + "/api/assistant/message", { method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": "test-key" },
    body: JSON.stringify({ message: `confirm ${pending.action.confirmationId}` }) });
  assert.equal((await response.json()).action.reason, "caller_context_mismatch");
  assert.equal((await f.request("/api/notes")).body.count, 1);
});

for (const text of ['"yes"', "'confirm'", "You told me to say yes yesterday", "Remember this as a note: yes"]) {
  test(`Stage 3.2.3: quoted or historical text is not approval: ${text}`, async (t) => {
    const f = await fixture(t);
    await f.send("Delete all notes");
    await f.send(text);
    const notes = (await f.request("/api/notes")).body.data;
    assert.ok(notes.some((item) => item.id === "note-a"));
    assert.equal((await f.send("confirm")).action.status, "refused");
  });
}

test("Stage 3.2.3: provider-generated yes cannot approve a pending action", async (t) => {
  const f = await fixture(t, { provider: true });
  await f.send("Delete all notes");
  const answer = await f.send("Explain the tides");
  assert.equal(answer.reply, "yes");
  assert.equal(f.calls(), 1);
  assert.equal((await f.request("/api/notes")).body.count, 1);
  assert.equal((await f.send("yes")).action.status, "refused");
});

test("Stage 3.2.3: proposal inspection cannot authorize an older confirmation", async (t) => {
  const f = await fixture(t);
  await f.send("Delete all notes");
  await f.request("/api/planner/proposals", "POST", { message: "Open Notepad" });
  assert.equal((await f.send("Show full details of my latest proposal")).action.type, "proposal_inspection");
  await f.send("yes");
  assert.equal((await f.request("/api/notes")).body.count, 1);
  assert.deepEqual(f.opened, []);
});

test("Stage 3.2.3: sensitive writes and renames keep legitimate immediate confirmations", async (t) => {
  const f = await fixture(t);
  const name = `.apex-confirm-${Date.now()}-${Math.random().toString(16).slice(2)}.txt`;
  const original = path.join(process.cwd(), "src", name);
  const renamed = path.join(process.cwd(), "src", "renamed-" + name);
  assert.equal(fs.existsSync(original), false); assert.equal(fs.existsSync(renamed), false);
  t.after(() => {
    for (const filename of [original, renamed]) {
      assert.equal(path.dirname(filename), path.join(process.cwd(), "src")); fs.rmSync(filename, { force: true });
    }
  });
  assert.equal((await f.send(`write Synthetic approved content to file called src/${name}`)).action.status, "needs_confirmation");
  assert.equal((await f.send("confirm")).action.status, "completed");
  assert.equal(fs.readFileSync(original, "utf8"), "Synthetic approved content");
  assert.equal((await f.send(`rename file src/${name} to src/renamed-${name}`)).action.status, "needs_confirmation");
  assert.equal((await f.send("yes")).action.status, "completed");
  assert.equal(fs.existsSync(original), false);
  assert.equal(fs.readFileSync(renamed, "utf8"), "Synthetic approved content");
});
