import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createServer } from "../src/server.js";
import { createStorage } from "../src/storage.js";
import { conversationPeriodRange, conversationHistoryForPeriod, conversationHistorySessions, summarizeHistory } from "../src/conversation-history.js";

const fixedNow = "2026-10-29T15:00:00.000Z";
const msg = (id, role, content, createdAt, action) => ({ id, role, content, createdAt, updatedAt: createdAt, ...(action ? { action } : {}) });
const discussion = [
  msg("z-user", "user", "Should we use SQLite for our notes?", "2026-10-28T15:00:00.000Z"),
  msg("a-assistant", "assistant", "We agreed to keep SQLite. The database migration has not been run.", "2026-10-28T15:01:00.000Z")
];

async function fixture(t, { messages = [], settings = {}, now = fixedNow, kind = "json", timeZone = "UTC", provider = {} } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "apex-history-"));
  const storagePath = path.join(directory, kind === "sqlite" ? "apex.db" : "history.json");
  const storage = createStorage(storagePath);
  storage.data.messages = structuredClone(messages);
  storage.data.settings = { ...storage.data.settings, agentEnabled: false, selfLearningEnabled: false, ...settings };
  storage.save();
  storage.close?.();
  let clock = new Date(now);
  let server;
  let base;
  let providerCalls = 0;
  const opened = [];
  const start = async () => {
    server = createServer({ storagePath, apiKey: "test-key", conversationTimeZone: timeZone,
      openAiApiKey: provider.openAiApiKey || null, anthropicApiKey: null, deepSeekApiKey: provider.deepSeekApiKey || null, localAiBaseUrl: null,
      now: () => new Date(clock), openTarget: async (target) => opened.push(target),
      fetchImpl: async () => {
        providerCalls++;
        if (provider.response) return new Response(JSON.stringify(provider.response), { status: provider.status || 200 });
        throw new Error("Unexpected provider call");
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => {
    if (!server) return;
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    server = null;
  };
  await start();
  t.after(async () => { await stop(); fs.rmSync(directory, { recursive: true, force: true }); });
  const request = async (route, options) => {
    const response = await fetch(`${base}${route}`, { ...options,
      headers: { "x-api-key": "test-key", ...(options?.headers ?? {}) } });
    return { status: response.status, body: await response.json() };
  };
  const post = async (route, body, method = "POST") => request(route, {
    method, headers: { "Content-Type": "application/json", "x-api-key": "test-key" }, body: JSON.stringify(body)
  });
  const send = async (message, extra = {}) => {
    const result = await post("/api/assistant/message", { message, ...extra });
    assert.equal(result.status, 200);
    return result.body;
  };
  return { send, post, request, opened, providerCalls: () => providerCalls,
    setTime: (value) => { clock = new Date(value); }, restart: async () => { await stop(); await start(); } };
}

test("Stage 2: yesterday recall preserves questions, answers and recorded conclusions", async (t) => {
  const f = await fixture(t, { messages: discussion });
  for (const question of ["What did we discuss yesterday?", "What did we learn yesterday?"]) {
    const result = await f.send(question);
    assert.equal(result.action.status, "completed");
    assert.match(result.reply, /You asked: "Should we use SQLite/);
    assert.match(result.reply, /APEX replied: "We agreed to keep SQLite/);
    assert.match(result.reply, /has not been run/);
    assert.ok(result.reply.indexOf("You asked") < result.reply.indexOf("APEX replied"));
    assert.equal(result.action.trace.matchedMessages, 2);
  }
  assert.equal(f.providerCalls(), 0);
});

test("Stage 2: question-only history is discussion evidence, never a confirmed completion", async (t) => {
  const f = await fixture(t, { messages: [msg("question", "user", "Did we finish deploying the app?", discussion[0].createdAt)] });
  const result = await f.send("What did we learn yesterday?");
  assert.equal(result.action.status, "completed");
  assert.match(result.reply, /You asked: "Did we finish/);
  assert.match(result.reply, /No assistant answer is recorded/);
  assert.doesNotMatch(result.reply, /we worked on|deployment completed|successfully deployed/i);
});

test("Stage 2: factual recall answers remain part of the saved discussion", async (t) => {
  const f = await fixture(t, { messages: [
    msg("name-question", "user", "What is my preferred name?", discussion[0].createdAt),
    msg("name-answer", "assistant", "You asked me to call you Captain.", discussion[1].createdAt,
      { type: "direct_recall", source: "knowledge", referenceText: "Captain" })
  ] });
  const result = await f.send("What did we learn yesterday?");
  assert.equal(result.action.status, "completed");
  assert.match(result.reply, /preferred name/);
  assert.match(result.reply, /You asked me to call you Captain/);
});

test("Stage 2: missing and available-but-unreadable history are distinguishable", async (t) => {
  const empty = await fixture(t);
  const missing = await empty.send("What did we discuss yesterday?");
  assert.equal(missing.action.status, "not_found");
  assert.equal(missing.action.trace.reason, "no_matching_history");
  const unreadable = await fixture(t, { messages: [msg("empty", "assistant", "  ", discussion[0].createdAt)] });
  const insufficient = await unreadable.send("What did we discuss yesterday?");
  assert.equal(insufficient.action.status, "insufficient_history");
  assert.equal(insufficient.action.trace.reason, "available_unsummarizable");
  assert.match(insufficient.reply, /found conversation records/i);
});

test("Stage 2: previous session excludes current conversation", async (t) => {
  const f = await fixture(t, { messages: [...discussion,
    msg("current", "user", "Today we are discussing navigation", "2026-10-29T14:50:00.000Z")] });
  for (const question of ["What did we talk about last time?", "What were we working on before?"]) {
    const result = await f.send(question);
    assert.match(result.reply, /SQLite/);
    assert.doesNotMatch(result.reply, /navigation/);
    assert.equal(result.action.trace.reason, "previous_session_before_current");
  }
});

test("Stage 2: one current session is never returned as a previous session", async (t) => {
  const f = await fixture(t, { messages: [msg("current", "user", "Discussing navigation", "2026-10-29T14:50:00.000Z")] });
  const result = await f.send("What did we talk about last time?");
  assert.equal(result.action.status, "not_found");
  assert.equal(result.action.trace.reason, "no_previous_session");
  assert.equal(result.action.trace.selectedSessionIndex, null);
  assert.match(result.reply, /current session, but no previous session/);
});

test("Stage 2: one inactive session is the last available discussion", async (t) => {
  const f = await fixture(t, { messages: discussion });
  const first = await f.send("What did we talk about last time?");
  assert.equal(first.action.trace.reason, "latest_available_session");
  const follow = await f.send("What about the last time?");
  assert.equal(follow.action.trace.reason, "previous_session_before_current");
  assert.match(first.reply, /SQLite/);
  assert.match(follow.reply, /SQLite/);
});

test("Stage 2: inactivity threshold is consistently greater than 45 minutes", () => {
  const one = msg("first", "user", "First topic", "2026-10-29T12:00:00.000Z");
  const exact = msg("second", "assistant", "Second topic", "2026-10-29T12:45:00.000Z");
  const later = { ...exact, createdAt: "2026-10-29T12:45:00.001Z" };
  assert.equal(conversationHistorySessions([one, exact], new Date(fixedNow)).items.length, 1);
  assert.equal(conversationHistorySessions([one, later], new Date(fixedNow)).items.length, 2);
});

test("Stage 2: earlier today excludes yesterday and future turns", async (t) => {
  const f = await fixture(t, { messages: [...discussion,
    msg("today", "user", "Today we checked navigation", "2026-10-29T10:00:00.000Z"),
    msg("future", "assistant", "FUTURE MARKER", "2026-10-29T16:00:00.000Z")] });
  const result = await f.send("What did we discuss earlier today?");
  assert.equal(result.action.period, "earlier today");
  assert.match(result.reply, /navigation/);
  assert.doesNotMatch(result.reply, /SQLite|FUTURE MARKER/);
  assert.equal(result.action.trace.rangeEndAt, "2026-10-29T15:00:00.001Z");
});

test("Stage 2: previous week means Monday through next Monday, not rolling seven days", async (t) => {
  const f = await fixture(t, { messages: [
    msg("before", "user", "BEFORE WEEK", "2026-10-19T02:59:59.999Z"),
    msg("monday", "user", "MONDAY TOPIC", "2026-10-19T03:00:00.000Z"),
    msg("sunday", "assistant", "SUNDAY ANSWER", "2026-10-26T02:59:59.999Z"),
    msg("after", "user", "CURRENT WEEK", "2026-10-26T03:00:00.000Z")
  ], timeZone: "America/Santiago" });
  const result = await f.send("What did we discuss last week?");
  assert.match(result.reply, /MONDAY TOPIC/);
  assert.match(result.reply, /SUNDAY ANSWER/);
  assert.doesNotMatch(result.reply, /BEFORE WEEK|CURRENT WEEK/);
  assert.equal(result.action.trace.weekStartsOn, "Monday");
  assert.equal(result.action.trace.rangeStartAt, "2026-10-19T03:00:00.000Z");
  assert.equal(result.action.trace.rangeEndAt, "2026-10-26T03:00:00.000Z");
});

test("Stage 2: Santiago local midnight differs from the UTC calendar date", async (t) => {
  const f = await fixture(t, { timeZone: "America/Santiago", now: "2026-10-29T02:30:00.000Z", messages: [
    msg("included", "user", "LOCAL YESTERDAY", "2026-10-28T02:59:59.999Z"),
    msg("excluded", "user", "LOCAL TODAY", "2026-10-28T03:00:00.000Z")
  ] });
  const result = await f.send("What did we discuss yesterday?");
  assert.match(result.reply, /LOCAL YESTERDAY/);
  assert.doesNotMatch(result.reply, /LOCAL TODAY/);
  assert.equal(result.action.trace.rangeStartAt, "2026-10-27T03:00:00.000Z");
});

for (const [title, now, start, end, hours] of [
  ["spring skips midnight", "2026-09-07T12:00:00Z", "2026-09-06T04:00:00.000Z", "2026-09-07T03:00:00.000Z", 23],
  ["autumn repeats an hour", "2026-04-05T12:00:00Z", "2026-04-04T03:00:00.000Z", "2026-04-05T04:00:00.000Z", 25]
]) {
  test(`Stage 2: Santiago DST ${title}`, () => {
    const range = conversationPeriodRange("yesterday", new Date(now), "America/Santiago");
    assert.equal(range.start.toISOString(), start);
    assert.equal(range.end.toISOString(), end);
    assert.equal((range.end - range.start) / 3_600_000, hours);
    const result = conversationHistoryForPeriod([
      msg("before", "user", "before", new Date(Date.parse(start) - 1).toISOString()),
      msg("at", "user", "at", start), msg("inside", "assistant", "inside", new Date(Date.parse(end) - 1).toISOString()),
      msg("after", "user", "after", end)
    ], "yesterday", new Date(now), "America/Santiago");
    assert.deepEqual(result.messages.map((message) => message.id), ["at", "inside"]);
  });
}

test("Stage 2: uncertain and future timestamps are excluded without rewriting data", async (t) => {
  const messages = [
    msg("missing", "user", "MISSING", undefined), msg("invalid", "user", "INVALID", "nonsense"),
    msg("naive", "assistant", "NAIVE", "2026-10-28T12:00:00"),
    msg("impossible", "assistant", "IMPOSSIBLE", "2026-02-30T12:00:00Z"),
    msg("future", "assistant", "FUTURE", "2027-01-01T00:00:00Z"), ...discussion
  ];
  const f = await fixture(t, { messages });
  const result = await f.send("What did we discuss yesterday?");
  assert.equal(result.action.trace.invalidDateMessages, 4);
  assert.equal(result.action.trace.futureTimestampMessages, 1);
  assert.match(result.reply, /SQLite/);
  assert.doesNotMatch(result.reply, /MISSING|INVALID|NAIVE|IMPOSSIBLE|FUTURE/);
  const persisted = (await f.request("/api/assistant/history")).body.data.slice(0, messages.length);
  assert.deepEqual(persisted, JSON.parse(JSON.stringify(messages)));
});

test("Stage 2: undated-only session history asks for clarification", async (t) => {
  const f = await fixture(t, { messages: [msg("undated", "user", "No reliable date", undefined)] });
  const result = await f.send("What did we talk about last time?");
  assert.equal(result.action.status, "needs_clarification");
  assert.equal(result.action.trace.reason, "messages_without_usable_timestamps");
});

test("Stage 2: topic fallback cannot reintroduce future or undated conversation turns", async (t) => {
  const f = await fixture(t, { messages: [
    msg("future", "user", "Mars project FUTURE MARKER", "2027-01-01T00:00:00Z"),
    msg("undated", "user", "Mars project UNDATED MARKER", undefined)
  ] });
  const result = await f.send("About the Mars project");
  assert.equal(result.action.status, "not_found");
  assert.doesNotMatch(result.reply, /FUTURE MARKER|UNDATED MARKER/);
});

test("Stage 2: long histories retain early and late evidence with a bounded summary", async (t) => {
  const messages = Array.from({ length: 1000 }, (_, i) => msg(`turn-${i}`, i % 2 ? "assistant" : "user",
    i === 1 ? "We concluded the initial prototype should keep SQLite." : `Discussion turn ${i}: ${"details ".repeat(100)}`,
    new Date(Date.parse("2026-10-28T12:00:00Z") + i * 1000).toISOString()));
  messages.at(-1).content = "Final recorded answer: testing remains unfinished.";
  const f = await fixture(t, { messages });
  const result = await f.send("What did we discuss yesterday?");
  assert.equal(result.action.trace.matchedMessages, 1000);
  assert.ok(result.action.count <= 12);
  assert.ok(result.reply.length < 6000);
  assert.match(result.reply, /initial prototype should keep SQLite/);
  assert.match(result.reply, /testing remains unfinished/);
  assert.match(result.reply, /some content is omitted/);
  assert.equal(f.providerCalls(), 0);
});

test("Stage 2: conclusion recall quotes recorded decisions from the latest discussion", async (t) => {
  const f = await fixture(t, { messages: discussion });
  const result = await f.send("Can you remind me what we concluded?");
  assert.equal(result.action.status, "completed");
  assert.match(result.reply, /We agreed to keep SQLite/);
  assert.match(result.reply, /has not been run/);
});

test("Stage 2: questions about conclusions cannot invent a decision", async (t) => {
  const f = await fixture(t, { messages: [msg("question", "user", "Should we conclude that deployment succeeded?", discussion[0].createdAt)] });
  const result = await f.send("Can you remind me what we concluded?");
  assert.equal(result.action.status, "insufficient_history");
  assert.match(result.reply, /does not contain an explicit recorded conclusion/);
  assert.doesNotMatch(result.reply, /we concluded that deployment succeeded/i);
});

test("Stage 2: hypothetical or negated decisions are not confirmed conclusions", () => {
  for (const content of ["If we agreed to deploy, testing would be next.", "We have not decided to deploy.", "Maybe we decided to deploy."]) {
    const summary = summarizeHistory([msg("uncertain", "user", content, discussion[0].createdAt)], { conclusionsOnly: true });
    assert.equal(summary.text, "");
  }
  const decision = summarizeHistory([msg("negative-decision", "user", "We decided not to deploy.", discussion[0].createdAt)], { conclusionsOnly: true });
  assert.match(decision.text, /We decided not to deploy/);
  const explicit = summarizeHistory([msg("label", "assistant", "Decision: keep SQLite.", discussion[0].createdAt)], { conclusionsOnly: true });
  assert.match(explicit.text, /Decision: keep SQLite/);
});

for (const [label, provider, settings, expectedType, expectedStatus] of [
  ["OpenAI success", { openAiApiKey: "fake-key", response: { output_text: "Synthetic explanation", output: [] } }, {}, "openai_agent", "completed"],
  ["external success", { deepSeekApiKey: "fake-key", response: { choices: [{ message: { content: "Synthetic explanation" } }] } }, { aiProvider: "deepseek", aiModel: "deepseek-chat" }, "ai_model_chat", "completed"],
  ["provider failure", { openAiApiKey: "fake-key", status: 500, response: { error: { message: "Synthetic provider failure" } } }, {}, "ai_model_chat", "failed"],
  ["missing connection", {}, {}, "ai_model_chat", "needs_connection"]
]) {
  test(`Stage 2: injected message clock also applies to ${label}`, async (t) => {
    const f = await fixture(t, { settings: { agentEnabled: true, ...settings }, provider });
    const result = await f.send("Explain gravitational lensing");
    assert.equal(result.action.type, expectedType);
    assert.equal(result.action.status, expectedStatus);
    assert.equal(result.data.userMessage.createdAt, fixedNow);
    assert.equal(result.data.assistantMessage.createdAt, fixedNow);
  });
}

test("Stage 2: injected clock timestamps both sides of chat and survives SQLite restart", async (t) => {
  const f = await fixture(t, { kind: "sqlite", now: "2026-10-28T12:00:00.000Z" });
  const result = await f.send("We agreed to keep the navigation layout");
  for (const record of [result.data.userMessage, result.data.assistantMessage]) {
    assert.equal(record.createdAt, "2026-10-28T12:00:00.000Z");
    assert.equal(record.updatedAt, record.createdAt);
  }
  f.setTime(fixedNow);
  await f.restart();
  const recall = await f.send("What did we discuss yesterday?");
  assert.match(recall.reply, /navigation layout/);
  const follow = await f.send("Do you have it in mind?");
  assert.match(follow.reply, /navigation layout/);
});

test("Stage 2: SQLite restart does not invent a session boundary", async (t) => {
  const f = await fixture(t, { kind: "sqlite", now: "2026-10-29T14:50:00.000Z" });
  await f.send("We discussed the navigation layout");
  f.setTime(fixedNow);
  await f.restart();
  const result = await f.send("What did we talk about last time?");
  assert.equal(result.action.trace.sessionCount, 1);
  assert.equal(result.action.trace.reason, "no_previous_session");
});

test("Stage 2: equal-timestamp turns keep insertion order across SQLite restarts", async (t) => {
  const stamp = discussion[0].createdAt;
  const messages = [msg("z-first", "user", "First question", stamp), msg("a-second", "assistant", "Second answer", stamp),
    msg("m-third", "user", "Third question", stamp)];
  const f = await fixture(t, { kind: "sqlite", messages });
  for (let i = 0; i < 2; i++) {
    const history = (await f.request("/api/assistant/history")).body.data;
    assert.deepEqual(history.slice(0, 3).map((message) => message.id), messages.map((message) => message.id));
    const result = await f.send("What did we discuss yesterday?");
    assert.ok(result.reply.indexOf("First question") < result.reply.indexOf("Second answer"));
    assert.ok(result.reply.indexOf("Second answer") < result.reply.indexOf("Third question"));
    await f.restart();
  }
});

test("Stage 2: timezone setting validates, persists and controls recall", async (t) => {
  const f = await fixture(t, { kind: "sqlite", now: "2026-10-29T02:30:00Z", messages: [
    msg("topic", "user", "SANTIAGO YESTERDAY", "2026-10-27T12:00:00Z")
  ] });
  const bad = await f.post("/api/settings", { conversationTimeZone: "Not/A_Timezone" }, "PATCH");
  assert.equal(bad.status, 400);
  const good = await f.post("/api/settings", { conversationTimeZone: "America/Santiago" }, "PATCH");
  assert.equal(good.status, 200);
  await f.restart();
  const result = await f.send("What did we discuss yesterday?");
  assert.equal(result.action.trace.timeZone, "America/Santiago");
  assert.match(result.reply, /SANTIAGO YESTERDAY/);
});

test("Stage 2: local summaries do not upgrade questions or tool failures into success", () => {
  const summary = summarizeHistory([
    msg("q", "user", "Did we complete the migration?", discussion[0].createdAt),
    msg("a", "assistant", "No. Migration failed and remains incomplete.", discussion[1].createdAt, { type: "migration", status: "failed" })
  ]);
  assert.match(summary.text, /You asked: "Did we complete/);
  assert.match(summary.text, /Migration failed and remains incomplete/);
  assert.doesNotMatch(summary.text, /successfully|we completed/i);
});
