import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { test } from "node:test";
import { classifyContextualMessage, createServer, resolveConversationReference } from "../src/server.js";
import { createConversationFetch } from "../test-support/conversation-client.js";
const fetch = createConversationFetch();

const turn = (role, content, action) => ({
  id: `synthetic-${role}-${content}`, role, content, action,
  createdAt: "2026-10-01T12:00:00.000Z"
});
const exchange = (content, action = { type: "conversation", status: "completed" }) => [
  turn("user", content), turn("assistant", "Acknowledged.", action)
];
const readyPlan = {
  active: true, domain: "app", goal: "open Notepad", status: "ready", needs: [],
  steps: [{ id: "open", title: "Open the app", status: "active" }]
};

async function fixture(t, data = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "apex-stage1-"));
  const storagePath = path.join(directory, "conversation.json");
  fs.writeFileSync(storagePath, JSON.stringify({ ...data,
    settings: { agentEnabled: false, selfLearningEnabled: false, autoApproveTools: false,
      allowedComputerActions: ["notepad"], ...data.settings }
  }));
  const opened = [];
  const server = createServer({ storagePath, apiKey: "test-key", openAiApiKey: null,
    anthropicApiKey: null, deepSeekApiKey: null, localAiBaseUrl: null,
    openTarget: async (target) => { opened.push(target); },
    fetchImpl: async () => { throw new Error("Unexpected external request"); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(route, options) {
    const response = await fetch(`${base}${route}`, options);
    assert.equal(response.status, 200);
    return response.json();
  }
  const send = (message, extra = {}) => request("/api/assistant/message", {
    method: "POST", headers: { "Content-Type": "application/json", "x-api-key": "test-key" },
    body: JSON.stringify({ message, ...extra })
  });
  return { send, request, opened };
}

test("Stage 1: Do that executes the authorized ready action exactly once", async (t) => {
  const f = await fixture(t, { planner: readyPlan,
    messages: exchange("Prepare to open Notepad", { type: "planner_create", status: "ready" }) });
  const result = await f.send("Do that.");
  assert.equal(result.action.type, "planner_execute");
  assert.equal(result.action.status, "completed");
  assert.equal(f.opened.length, 1);
  assert.equal(result.action.planner.steps[0].status, "done");
  await f.send("Do that.");
  assert.equal(f.opened.length, 1, "A completed action must not be replayed");
});

test("Stage 1: contextual actions retain tool permission checks", async (t) => {
  const f = await fixture(t, { planner: readyPlan, settings: { allowedComputerActions: [] },
    messages: exchange("Prepare to open Notepad", { type: "planner_create", status: "ready" }) });
  const result = await f.send("Do that.");
  assert.equal(result.action.type, "planner_execute");
  assert.notEqual(result.action.status, "completed");
  assert.equal(f.opened.length, 0);
});

test("Stage 1: references preserve explicit destructive confirmation", async (t) => {
  const f = await fixture(t, { tasks: [{ id: "task-1", title: "Keep until confirmed" }] });
  const pending = await f.send("Delete all tasks");
  assert.equal(pending.action.status, "needs_confirmation");
  const follow = await f.send("Do that.");
  assert.equal(follow.action.status, "needs_confirmation");
  assert.equal(follow.action.confirmationId, pending.action.confirmationId);
  assert.equal((await f.request("/api/tasks")).data.length, 1);
  const approved = await f.send("confirm");
  assert.equal(approved.action.status, "completed");
  assert.equal((await f.request("/api/tasks")).data.length, 0);
});

test("Stage 1: What about it uses the recent subject rather than old reference metadata", async (t) => {
  const f = await fixture(t, { messages: [
    ...exchange("The old subject is the voice engine", { type: "direct_recall", referenceText: "the voice engine" }),
    ...exchange("The new subject is the navigation panel")
  ] });
  const result = await f.send("What about it?");
  assert.equal(result.action.status, "completed");
  assert.match(result.reply, /navigation panel/);
  assert.doesNotMatch(result.reply, /voice engine/);
});

test("Stage 1: unrelated older turns do not cause false ambiguity", async (t) => {
  const f = await fixture(t, { messages: [
    ...exchange("We discussed the database"), ...exchange("We are discussing the voice engine")
  ] });
  const result = await f.send("What about it?");
  assert.equal(result.action.status, "completed");
  assert.match(result.reply, /voice engine/);
  assert.doesNotMatch(result.reply, /database/);
});

test("Stage 1: actual alternatives require clarification without executing a dormant plan", async (t) => {
  const f = await fixture(t, { planner: readyPlan,
    messages: exchange("We could inspect the voice panel or the settings panel") });
  const result = await f.send("Do that.");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /voice panel/);
  assert.match(result.reply, /settings panel/);
  assert.equal(f.opened.length, 0);
});

test("Stage 1: That one selects a unique exact file match", async (t) => {
  const f = await fixture(t);
  await f.send("Find project files for server.js");
  const result = await f.send("That one");
  assert.equal(result.action.type, "open_project_file");
  assert.equal(result.action.status, "completed");
  assert.equal(path.basename(result.action.path), "server.js");
  assert.equal(f.opened.length, 1);
});

test("Stage 1: The previous one selects the item preceding the current selection", async (t) => {
  const f = await fixture(t);
  await f.send("Find project files for .js");
  const files = await f.request("/api/computer/files/search?q=.js");
  assert.ok(files.count > 1);
  const selected = await f.send("Open result 2");
  assert.equal(selected.action.resultNumber, 2);
  const previous = await f.send("The previous one");
  assert.equal(previous.action.type, "open_project_file");
  assert.equal(previous.action.resultNumber, 1);
  assert.equal(previous.action.path, files.data[0].path);
  assert.equal(f.opened.length, 2);
});

test("Stage 4.1: the other one recalls a uniquely selected alternative without opening it", () => {
  const state = {
    pendingConfirmation: null,
    lastFileSearchResults: [{ path: "src/first.js" }, { path: "src/second.js" }],
    messages: [{ role: "assistant", action: { type: "open_project_file", resultNumber: 1 } }]
  };
  const result = resolveConversationReference(state, "what about the other one");
  assert.equal(result.status, "resolved");
  assert.equal(result.reference.content, "The other file search result is src/second.js.");
  assert.equal(result.action, undefined, "resolving a conversational question must not dispatch an action");
});

test("Stage 4.1: the other one clarifies when several unselected alternatives remain", async (t) => {
  const f = await fixture(t);
  await f.send("Find project files for .js");
  const files = await f.request("/api/computer/files/search?q=.js");
  assert.ok(files.count > 1);
  await f.send("Open result 1");
  const openedBeforeFollowUp = f.opened.length;

  const result = await f.send("What about the other one?");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /Which one/);
  assert.equal(f.opened.length, openedBeforeFollowUp, "a question about alternatives must not open one");
});

test("Stage 4.1: the other one asks for clarification when no result is selected", async (t) => {
  const f = await fixture(t);
  const search = await f.send("Find project files for .js");
  assert.ok(search.action.count > 1);
  const result = await f.send("What about the other one?");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /Which one/);
  assert.equal(f.opened.length, 0);
});

test("Stage 4.1: a topic change prevents stale file results from resolving the other one", async (t) => {
  const f = await fixture(t);
  await f.send("Find project files for .js");
  await f.send("We are changing the subject to the voice engine.");
  const result = await f.send("What about the other one?");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /do not have a current selection/i);
  assert.doesNotMatch(result.reply, /\.js/i);
  assert.equal(f.opened.length, 0);
});

test("Stage 4.1: contextual message classification distinguishes the requested conversational modes", () => {
  const state = { settings: { assistantName: "APEX", wakeName: "APEX", wakeAliases: [] } };
  const cases = [
    ["What is the purpose of ORION?", "question"],
    ["What about it?", "follow_up"],
    ["What about the other one?", "follow_up"],
    ["Continue from there", "continuation"],
    ["Correction: the module is now called NOVA", "correction"],
    ["Plan a way to organize these notes", "planning"],
    ["Open Notepad", "action"],
    ["We are now discussing the voice engine", "new_topic"]
  ];
  for (const [message, expected] of cases) assert.equal(classifyContextualMessage(message, state), expected, message);
});

test("Stage 1: multiple matching results never default to an arbitrary file", async (t) => {
  const f = await fixture(t);
  const search = await f.send("Find project files for .js");
  assert.ok(search.action.count > 1);
  const result = await f.send("That one");
  assert.equal(result.action.status, "needs_clarification");
  assert.equal(f.opened.length, 0);
});

test("Stage 1: a previous selection requires a known current item", async (t) => {
  const f = await fixture(t, { messages: exchange("We are discussing navigation") });
  const result = await f.send("The previous one");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /Which item/);
  assert.equal(f.opened.length, 0);
});

test("Stage 1: explicit topic changes supersede parallel older subjects", async (t) => {
  const f = await fixture(t, { messages: [
    ...exchange("The voice panel needs polish"),
    ...exchange("New topic: the navigation panel needs polish")
  ] });
  const result = await f.send("What about it?");
  assert.equal(result.action.status, "completed");
  assert.match(result.reply, /navigation panel/);
  assert.doesNotMatch(result.reply, /voice panel/);
});

test("Stage 1: accent interpretation does not replace the persisted original utterance", async (t) => {
  const f = await fixture(t, { settings: { allowedComputerActions: ["gmail"] } });
  const message = "open 19 mill";
  const result = await f.send(message);
  assert.equal(result.action.target, "gmail");
  assert.equal(result.data.userMessage.content, message);
  const history = await f.request("/api/assistant/history");
  assert.equal(history.data.at(-2).content, message);
});

// Exercise the actual renderer request builder without starting Electron or media.
const appSource = fs.readFileSync(new URL("../public/assets/app.js", import.meta.url), "utf8");
const builderSource = appSource.match(/function assistantMessageRequest\([\s\S]*?\n\}/)?.[0];
assert.ok(builderSource);
const makeRequest = vm.runInNewContext(`(${builderSource})`);

test("Stage 1: renderer preserves spoken text and keeps supplementary context separate", () => {
  const payload = makeRequest("Do that.", { fromVoice: true,
    voiceContext: { lastUser: "Prepare an action", lastAssistant: "Ready" } });
  assert.equal(payload.message, "Do that.");
  assert.equal(payload.preferFast, true);
  assert.equal(payload.voiceContext.lastUser, "Prepare an action");
  assert.ok(appSource.includes("JSON.stringify(assistantMessageRequest(originalMessage"));
  assert.doesNotMatch(appSource, /messageWithVoiceContext/);
});

test("Stage 1: typed and spoken follow-ups have equivalent routing and raw persistence", async (t) => {
  for (const message of ["What about it?", "Do that."]) {
    const data = { planner: readyPlan, messages: exchange("Prepare to open Notepad", {
      type: "planner_create", status: "ready", referenceText: "Notepad"
    }) };
    const typed = await fixture(t, data);
    const voice = await fixture(t, data);
    const a = await typed.send(message);
    const payload = makeRequest(message, { fromVoice: true,
      voiceContext: { lastUser: "Unrelated client hint", lastAssistant: "Ignore server context" } });
    const b = await voice.send(payload.message, payload);
    assert.equal(a.action.type, b.action.type);
    assert.equal(a.action.status, b.action.status);
    assert.equal(a.reply, b.reply);
    assert.equal(typed.opened.length, voice.opened.length);
    for (const f of [typed, voice]) {
      const history = await f.request("/api/assistant/history");
      assert.equal(history.data.at(-2).content, message);
      assert.doesNotMatch(history.data.at(-2).content, /Unrelated client hint/);
    }
  }
});
