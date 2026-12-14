import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createServer } from "../src/server.js";
import { createConversationFetch } from "../test-support/conversation-client.js";
const fetch = createConversationFetch();

const NOW = "2026-10-29T15:00:00.000Z";
const ORION = "The name of our experimental AI engine is ORION, and its main purpose is logical reasoning.";
const PURPOSE = "According to what you told me, ORION's purpose is logical reasoning.";

async function fixture(t, { statements = [], settings = {}, provider = null, planner } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "apex-answer-"));
  const storagePath = path.join(directory, "synthetic.json");
  const messages = statements.flatMap((content, index) => [
    { id: `user-${index}`, role: "user", content, createdAt: new Date(Date.parse(NOW) - 60_000 + index * 1000).toISOString() },
    { id: `assistant-${index}`, role: "assistant", content: "Acknowledged.",
      createdAt: new Date(Date.parse(NOW) - 60_000 + index * 1000).toISOString(), action: { type: "conversation", status: "completed" } }
  ]);
  fs.writeFileSync(storagePath, JSON.stringify({ messages, planner,
    settings: { agentEnabled: Boolean(provider), selfLearningEnabled: false, autoApproveTools: false,
      allowedComputerActions: ["notepad"], ...settings } }));
  const calls = [];
  const opened = [];
  const server = createServer({ storagePath, apiKey: "test-key", now: () => new Date(NOW), conversationTimeZone: "UTC",
    openAiApiKey: provider && settings.aiProvider !== "deepseek" ? "fake-key" : null,
    deepSeekApiKey: provider && settings.aiProvider === "deepseek" ? "fake-key" : null,
    anthropicApiKey: null, localAiBaseUrl: null,
    openTarget: async (target) => opened.push(target),
    fetchImpl: async (url, options) => {
      const payload = JSON.parse(options.body);
      calls.push({ url, payload });
      if (!provider) throw new Error("No provider should be called");
      const answer = provider(payload);
      const body = settings.aiProvider === "deepseek"
        ? { choices: [{ message: { content: JSON.stringify(answer) } }] }
        : { output_text: JSON.stringify(answer), output: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = async (message, extra = {}) => {
    const response = await fetch(`${base}/api/assistant/message`, { method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": "test-key" }, body: JSON.stringify({ message, ...extra }) });
    assert.equal(response.status, 200);
    return response.json();
  };
  return { send, calls, opened, history: async () => (await (await fetch(`${base}/api/assistant/history`)).json()).data };
}

test("Stage 2.1: ORION question extracts purpose, not the whole statement", async (t) => {
  const f = await fixture(t, { statements: [ORION] });
  const result = await f.send("What is the purpose of ORION?");
  assert.equal(result.reply, PURPOSE);
  assert.equal(result.action.type, "direct_recall");
  assert.equal(result.action.source, "recent_messages");
  assert.equal(result.action.referenceText, ORION);
  assert.equal(result.action.referenceId, "user-0");
  assert.equal(f.calls.length, 0);
});

test("Stage 2.1: original live keyword wording extracts BLUE ELEPHANT 742", async (t) => {
  const f = await fixture(t);
  await f.send("APEX, my test keyword is BLUE ELEPHANT 742.");
  const result = await f.send("What is the test keyword I just told you?");
  assert.equal(result.reply, "According to what you told me, the test keyword is BLUE ELEPHANT 742.");
  const history = await f.history();
  assert.equal(history[0].content, "APEX, my test keyword is BLUE ELEPHANT 742.");
});

test("Stage 2.1: natural keyword variation extracts only the requested value", async (t) => {
  const f = await fixture(t, { statements: ["My test keyword is BLUE ELEPHANT 742."] });
  assert.equal((await f.send("What was the keyword I mentioned?")).reply,
    "According to what you told me, the keyword is BLUE ELEPHANT 742.");
});

test("Stage 2.1: engine name and purpose are distinct attributes", async (t) => {
  const f = await fixture(t, { statements: [ORION] });
  const result = await f.send("What is the name of the engine we discussed?");
  assert.equal(result.reply, "According to what you told me, the engine's name is ORION.");
  assert.doesNotMatch(result.reply, /logical reasoning/);
});

test("Stage 2.1: What did I say about its purpose is an attribute question", async (t) => {
  const f = await fixture(t, { statements: [ORION] });
  assert.equal((await f.send("What did I say about its purpose?")).reply, PURPOSE);
});

test("Stage 2.1: explicit verbatim recall preserves punctuation and the original message", async (t) => {
  const original = "APEX, My keyword is BLUE ELEPHANT 742!";
  const f = await fixture(t, { statements: [original] });
  const result = await f.send("Repeat exactly what I just said.");
  assert.equal(result.reply, `You just said: "${original}"`);
});

test("Stage 2.1: multiple subjects keep separate attribute values", async (t) => {
  const f = await fixture(t, { statements: ["ORION's purpose is logical reasoning.", "ATLAS's purpose is image analysis."] });
  assert.equal((await f.send("What is ORION's purpose?")).reply, PURPOSE);
  assert.equal((await f.send("What is ATLAS's purpose?")).reply,
    "According to what you told me, ATLAS's purpose is image analysis.");
});

test("Stage 2.1: pronoun attributes follow the current subject after a topic change", async (t) => {
  const f = await fixture(t, { statements: [ORION] });
  await f.send("What is ORION's purpose?");
  await f.send("ATLAS's purpose is image analysis.");
  assert.equal((await f.send("What is its purpose?")).reply,
    "According to what you told me, ATLAS's purpose is image analysis.");
});

test("Stage 2.1: multiple plausible subjects ask for clarification", async (t) => {
  const f = await fixture(t, { statements: [ORION,
    "The name of our other engine is ATLAS, and its purpose is image analysis."] });
  const result = await f.send("What is the name of the engine we discussed?");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /Which subject/);
  assert.equal(f.opened.length, 0);
});

test("Stage 2.1: missing attributes do not borrow a value from another subject", async (t) => {
  const f = await fixture(t, { statements: [ORION, "ATLAS's speed is 200 tokens per second."] });
  const result = await f.send("What is ORION's speed?");
  assert.equal(result.action.status, "not_found");
  assert.doesNotMatch(result.reply, /200|logical reasoning/);
  assert.match(result.reply, /supported speed/);
});

test("Stage 2.1: a partial subject-name overlap is not sufficient evidence", async (t) => {
  const f = await fixture(t, { statements: ["ORION2's purpose is image analysis."] });
  const result = await f.send("What is ORION's purpose?");
  assert.equal(result.action.status, "not_found");
  assert.doesNotMatch(result.reply, /image analysis|You recently said/);
});

test("Stage 2.1: contradictory facts are not silently replaced by the latest", async (t) => {
  const f = await fixture(t, { statements: ["ORION's purpose is logical reasoning.", "ORION's purpose is image analysis."] });
  const result = await f.send("What is ORION's purpose?");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /conflicting information/);
});

test("Stage 2.1: explicit corrections supersede earlier values", async (t) => {
  const f = await fixture(t, { statements: ["ORION's purpose is image analysis.", "Actually, ORION's purpose is logical reasoning."] });
  assert.equal((await f.send("What is ORION's purpose?")).reply, PURPOSE);
});

test("Stage 2.1: an explicit engine-name correction updates the transient subject alias", async (t) => {
  const f = await fixture(t, { statements: ["The name of our engine is ATLAS.", "Correction: the name of our engine is ORION."] });
  const result = await f.send("What is the name of the engine we discussed?");
  assert.equal(result.reply, "According to what you told me, the engine's name is ORION.");
});

test("Stage 2.1: a negated value is never returned as a positive fact", async (t) => {
  const f = await fixture(t, { statements: ["ORION's purpose is not image analysis."] });
  const result = await f.send("What is ORION's purpose?");
  assert.equal(result.action.status, "not_found");
  assert.doesNotMatch(result.reply, /purpose is image analysis/);
});

test("Stage 2.1: question-only evidence cannot establish an attribute", async (t) => {
  const f = await fixture(t, { statements: ["ORION's purpose is logical reasoning?", "Is ORION's purpose logical reasoning?"] });
  const result = await f.send("What is ORION's purpose?");
  assert.equal(result.action.status, "not_found");
  assert.doesNotMatch(result.reply, /purpose is logical reasoning/);
});

test("Stage 2.1: typed and voice factual questions have identical answers", async (t) => {
  for (const preferFast of [false, true]) {
    const f = await fixture(t, { statements: [ORION] });
    const result = await f.send("What is the purpose of ORION?", { preferFast,
      voiceContext: { lastUser: "ATLAS's purpose is unrelated" } });
    assert.equal(result.reply, PURPOSE);
    assert.equal(result.action.status, "completed");
    assert.equal((await f.history()).at(-2).content, "What is the purpose of ORION?");
  }
});

for (const aiProvider of ["openai", "deepseek"]) {
  test(`Stage 2.1: ${aiProvider} fallback uses bounded evidence and a verified answer span`, async (t) => {
    const f = await fixture(t, { statements: ["We built ORION to evaluate logical arguments."], settings: { aiProvider },
      provider: (payload) => {
        const messages = payload.input || payload.messages;
        const input = JSON.parse(messages.at(-1).content);
        assert.equal(input.question, "What is the purpose of ORION?");
        assert.ok(input.evidence.length <= 8);
        assert.ok(input.evidence.every((item) => item.content.length <= 600));
        assert.match(messages[0].content, /only the supplied conversation evidence/);
        if (aiProvider === "openai") { assert.deepEqual(payload.tools, []); assert.equal(payload.tool_choice, "none"); }
        return { value: "evaluate logical arguments", evidenceId: input.evidence[0].id, quote: input.evidence[0].content };
      } });
    const result = await f.send("What is the purpose of ORION?", { preferFast: true });
    assert.equal(result.reply, "According to what you told me, ORION's purpose is evaluate logical arguments.");
    assert.equal(f.calls.length, 1);
    assert.equal(f.opened.length, 0);
    assert.equal((await f.history()).at(-2).content, "What is the purpose of ORION?");
  });
}

test("Stage 2.1: reliable local extraction does not call an enabled provider", async (t) => {
  const f = await fixture(t, { statements: [ORION], provider: () => { throw new Error("Should stay local"); } });
  assert.equal((await f.send("What is ORION's purpose?")).reply, PURPOSE);
  assert.equal(f.calls.length, 0);
});

test("Stage 2.1: an ungrounded provider answer is rejected", async (t) => {
  const f = await fixture(t, { statements: ["We built ORION to evaluate logical arguments."],
    provider: () => ({ value: "control satellites", evidenceId: "user-0", quote: "ORION controls satellites" }) });
  const result = await f.send("What is ORION's purpose?");
  assert.match(result.reply, /do not have a supported purpose/);
  assert.doesNotMatch(result.reply, /satellites/);
  assert.equal(f.calls.length, 1);
});

test("Stage 2.1: unavailable provider leaves an accurate local limitation", async (t) => {
  const f = await fixture(t, { statements: ["We built ORION to evaluate logical arguments."], settings: { agentEnabled: true } });
  const result = await f.send("What is ORION's purpose?");
  assert.equal(result.action.status, "not_found");
  assert.match(result.reply, /do not have a supported purpose/);
  assert.equal(f.calls.length, 0);
});

test("Stage 2.1: a negated correction cannot revive a superseded fact through a provider", async (t) => {
  const f = await fixture(t, { statements: ["ORION's purpose is image analysis.", "Correction: ORION's purpose is not image analysis."],
    provider: () => { throw new Error("A negated correction must remain local"); } });
  const result = await f.send("What is ORION's purpose?");
  assert.equal(result.action.status, "not_found");
  assert.doesNotMatch(result.reply, /purpose is image analysis/);
  assert.equal(f.calls.length, 0);
});

test("Stage 2.1: a positive value and its later denial require clarification", async (t) => {
  const f = await fixture(t, { statements: ["ORION's purpose is logical reasoning.", "ORION's purpose is not logical reasoning."] });
  const result = await f.send("What is ORION's purpose?");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /conflicting information/);
});

test("Stage 2.1: equivalent mentions do not create a false contradiction", async (t) => {
  const f = await fixture(t, { statements: ["ORION's purpose is logical reasoning.", "ORION's main purpose is logical reasoning."] });
  assert.equal((await f.send("What is ORION's primary purpose?")).reply, PURPOSE);
});

test("Stage 2.1: questioning a fact cannot overwrite an earlier supported assertion", async (t) => {
  const f = await fixture(t, { statements: ["ORION's purpose is logical reasoning.", "Is ORION's purpose image analysis?"] });
  assert.equal((await f.send("What is ORION's purpose?")).reply, PURPOSE);
});

test("Stage 2.1: a recent topic question does not replace factual evidence", async (t) => {
  const f = await fixture(t, { statements: [ORION] });
  await f.send("What is ORION's purpose?");
  assert.equal((await f.send("What did I say about its purpose?")).reply, PURPOSE);
});

test("Stage 2.1: factual answering cancels unrelated pending destructive confirmation", async (t) => {
  const f = await fixture(t, { statements: [ORION] });
  await f.send("Create a task: retain until confirmed");
  const pending = await f.send("Delete all tasks");
  assert.equal(pending.action.status, "needs_confirmation");
  assert.equal((await f.send("What is ORION's purpose?")).reply, PURPOSE);
  assert.notEqual((await f.send("Do that.")).action.type, "clear_tasks");
  assert.equal((await f.send("confirm")).action.status, "refused");
  assert.equal((await f.send("Delete all tasks")).action.status, "needs_confirmation");
  assert.equal((await f.send("confirm")).action.status, "completed");
});

const NOVA = "APEX, our experimental reasoning module is called NOVA, and its primary function is evaluating possible solutions.";
const NOVA_PURPOSE = "According to what you told me, NOVA's purpose is evaluating possible solutions.";
const pronounQuestions = [
  ["What did I tell you its name was?", "You told me its name was NOVA."],
  ["What was its name?", "You told me its name was NOVA."],
  ["What did I call it?", "You told me its name was NOVA."],
  ["What is its primary function?", NOVA_PURPOSE],
  ["What did I say its purpose was?", "You said its purpose was evaluating possible solutions."],
  ["What did I tell you about its function?", NOVA_PURPOSE]
];

for (const [question, expected] of pronounQuestions) {
  test(`Stage 2.1.1: ${question}`, async (t) => {
    const f = await fixture(t, { statements: [NOVA] });
    assert.equal((await f.send("What is the primary function of NOVA?")).reply, NOVA_PURPOSE);
    const result = await f.send(question);
    assert.equal(result.reply, expected);
    assert.equal(result.action.status, "completed");
    assert.equal(result.action.referenceId, "user-0");
    assert.equal(result.action.referenceText, NOVA.replace(/^APEX, /, ""));
    assert.equal((await f.history())[0].content, NOVA);
    assert.doesNotMatch(result.reply, /the its|its's|You recently said|experimental reasoning module is called/);
    assert.equal(f.calls.length, 0);
  });
}

test("Stage 2.1.1: the full NOVA sequence keeps the supported subject across follow-ups", async (t) => {
  const f = await fixture(t);
  await f.send(NOVA);
  assert.equal((await f.send("What is the primary function of NOVA?")).reply, NOVA_PURPOSE);
  for (const [question, expected] of pronounQuestions) {
    assert.equal((await f.send(question)).reply, expected);
  }
  const history = await f.history();
  assert.equal(history[0].content, NOVA);
  assert.equal(history.at(-2).content, pronounQuestions.at(-1)[0]);
});

test("Stage 2.1.1: reported attributes generalize beyond names and purpose", async (t) => {
  const f = await fixture(t, { statements: ["Our module is called LUMEN, and its color is amber."] });
  assert.equal((await f.send("What did I tell you its color was?")).reply, "You told me its color was amber.");
  assert.equal((await f.send("What did I call that?")).reply, "You told me its name was LUMEN.");
  assert.equal((await f.send("What did I name this?")).reply, "You told me its name was LUMEN.");
});

test("Stage 2.1.1: reported pronouns follow a supported topic change", async (t) => {
  const f = await fixture(t, { statements: [NOVA] });
  await f.send("What is the primary function of NOVA?");
  await f.send("Our other module is called AURORA, and its purpose is ranking candidate plans.");
  assert.equal((await f.send("What did I tell you its name was?")).reply, "You told me its name was AURORA.");
  assert.equal((await f.send("What did I say its purpose was?")).reply, "You said its purpose was ranking candidate plans.");
});

test("Stage 2.1.1: genuinely competing pronoun referents require clarification", async (t) => {
  const f = await fixture(t, { statements: ["One module is called NOVA. Another module is called LUMEN."] });
  const result = await f.send("What did I call it?");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /Which subject/);
  assert.equal(f.opened.length, 0);
});

test("Stage 2.1.1: a missing reported attribute cannot become a whole-statement echo", async (t) => {
  const f = await fixture(t, { statements: [NOVA] });
  const result = await f.send("What did I tell you its speed was?");
  assert.equal(result.action.status, "not_found");
  assert.match(result.reply, /supported speed/);
  assert.doesNotMatch(result.reply, /evaluating possible solutions|You recently said/);
});

test("Stage 2.1.1: explicit name corrections remain authoritative for pronoun questions", async (t) => {
  const f = await fixture(t, { statements: ["Our module is called NOVA.", "Correction: our module is called LUMEN."] });
  assert.equal((await f.send("What did I tell you its name was?")).reply, "You told me its name was LUMEN.");
});

test("Stage 2.1.1: conflicting reported attributes retain clarification behavior", async (t) => {
  const f = await fixture(t, { statements: ["NOVA's purpose is evaluating solutions.", "NOVA's purpose is image analysis."] });
  const result = await f.send("What did I say its purpose was?");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /conflicting information/);
});

test("Stage 2.1.1: unsupported reported wording cannot match only a common pronoun", async (t) => {
  const f = await fixture(t, { statements: [NOVA] });
  const result = await f.send("What did I tell you regarding its name?");
  assert.equal(result.action.status, "not_found");
  assert.match(result.reply, /cannot reliably identify the attribute/);
  assert.doesNotMatch(result.reply, /You recently said|NOVA/);
  const unrelated = await f.send("Which detail did I mention about its?");
  assert.doesNotMatch(unrelated.reply, /You recently said|our experimental reasoning module/);
});

test("Stage 2.1.1: typed and voice reported questions have identical natural answers", async (t) => {
  for (const preferFast of [false, true]) {
    const f = await fixture(t, { statements: [NOVA] });
    const result = await f.send("What did I tell you its name was?", { preferFast,
      voiceContext: { lastUser: "Unrelated module called WRONG" } });
    assert.equal(result.reply, "You told me its name was NOVA.");
    assert.equal((await f.history()).at(-2).content, "What did I tell you its name was?");
    assert.equal(f.calls.length, 0);
  }
});

test("Stage 2.1.1: reported questions reuse the existing bounded provider fallback", async (t) => {
  const f = await fixture(t, { statements: ["Our module is called NOVA. We built NOVA to evaluate possible solutions."],
    provider: (payload) => {
      assert.deepEqual(payload.tools, []);
      assert.equal(payload.tool_choice, "none");
      const input = JSON.parse(payload.input.at(-1).content);
      assert.equal(input.question, "What did I say its purpose was?");
      assert.ok(input.evidence.length <= 8);
      return { value: "evaluate possible solutions", evidenceId: input.evidence[0].id,
        quote: "We built NOVA to evaluate possible solutions." };
    } });
  const result = await f.send("What did I say its purpose was?", { preferFast: true });
  assert.equal(result.reply, "You said its purpose was evaluate possible solutions.");
  assert.equal(f.calls.length, 1);
  assert.equal(f.opened.length, 0);
});

test("Stage 2.1.1: explicit repetition still quotes the original statement exactly", async (t) => {
  const f = await fixture(t, { statements: [NOVA] });
  assert.equal((await f.send("Repeat exactly what I just said.")).reply, `You just said: "${NOVA}"`);
});

const NOVA_CORRECTION = "APEX, correction: NOVA's primary function is no longer evaluating possible solutions. Its primary function is now identifying logical inconsistencies.";
const CURRENT_NOVA = "According to what you told me, NOVA's current purpose is identifying logical inconsistencies.";

for (const enabled of [false, true]) {
  test(`Stage 2.1.2: exact live correction sequence stays local with provider ${enabled ? "enabled" : "disabled"}`, async (t) => {
    const f = await fixture(t, { provider: enabled ? () => { throw new Error("No credits remaining: must never be called"); } : null });
    await f.send(NOVA);
    await f.send(NOVA_CORRECTION);
    const result = await f.send("What is NOVA's primary function now?");
    assert.equal(result.reply, CURRENT_NOVA);
    assert.equal(result.action.status, "completed");
    assert.equal(result.action.type, "direct_recall");
    assert.doesNotMatch(result.reply, /evaluating possible solutions|no longer/);
    assert.equal(f.calls.length, 0);
    const history = await f.history();
    assert.equal(history[0].content, NOVA);
    assert.equal(history[2].content, NOVA_CORRECTION);
  });
}

for (const question of ["What is its purpose currently?", "What is its function at present?", "What is its current purpose?", "What is the primary function of NOVA now?"]) {
  test(`Stage 2.1.2: temporal modifier in ${question}`, async (t) => {
    const f = await fixture(t, { statements: [NOVA, NOVA_CORRECTION] });
    assert.equal((await f.send(question)).reply, CURRENT_NOVA);
    assert.equal(f.calls.length, 0);
  });
}

test("Stage 2.1.2: the same correction answers a question without a temporal modifier", async (t) => {
  const f = await fixture(t, { statements: [NOVA, NOVA_CORRECTION] });
  assert.equal((await f.send("What is NOVA's primary function?")).reply,
    "According to what you told me, NOVA's purpose is identifying logical inconsistencies.");
});

test("Stage 2.1.2: withdrawal and replacement do not require a correction prefix", async (t) => {
  const f = await fixture(t, { statements: [NOVA,
    "NOVA's primary function is no longer evaluating possible solutions. Its primary function is now identifying logical inconsistencies."] });
  assert.equal((await f.send("What is NOVA's current purpose?")).reply, CURRENT_NOVA);
});

test("Stage 2.1.2: an explicit replacement can supersede an earlier value on its own", async (t) => {
  const f = await fixture(t, { statements: [NOVA, "NOVA's purpose is now identifying logical inconsistencies."] });
  assert.equal((await f.send("What is NOVA's purpose now?")).reply, CURRENT_NOVA);
});

test("Stage 2.1.2: withdrawal without replacement cannot provide a new positive value", async (t) => {
  const f = await fixture(t, { statements: [NOVA, "NOVA's primary function is no longer evaluating possible solutions."],
    provider: () => { throw new Error("Must not recover the withdrawn value using a provider"); } });
  const result = await f.send("What is NOVA's purpose now?");
  assert.equal(result.action.status, "not_found");
  assert.doesNotMatch(result.reply, /purpose is evaluating|purpose is identifying/);
  assert.equal(f.calls.length, 0);
});

test("Stage 2.1.2: ordinary negation alone is not an inferred replacement", async (t) => {
  const f = await fixture(t, { statements: [NOVA, "NOVA's purpose is not evaluating possible solutions."] });
  const result = await f.send("What is NOVA's purpose now?");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /conflicting information/);
});

test("Stage 2.1.2: corrections affect only their named subject", async (t) => {
  const f = await fixture(t, { statements: [NOVA, "ATLAS's purpose is image analysis.", NOVA_CORRECTION] });
  assert.equal((await f.send("What is NOVA's current purpose?")).reply, CURRENT_NOVA);
  assert.equal((await f.send("What is ATLAS's purpose now?")).reply,
    "According to what you told me, ATLAS's current purpose is image analysis.");
});

test("Stage 2.1.2: correction scope is specific to each attribute", async (t) => {
  const f = await fixture(t, { statements: [NOVA, "NOVA's color is cyan.", NOVA_CORRECTION] });
  assert.equal((await f.send("What is NOVA's current purpose?")).reply, CURRENT_NOVA);
  assert.equal((await f.send("What is NOVA's color now?")).reply,
    "According to what you told me, NOVA's current color is cyan.");
});

test("Stage 2.1.2: one correction can explicitly replace separate attributes", async (t) => {
  const f = await fixture(t, { statements: [NOVA, "NOVA's color is cyan.",
    "Correction: NOVA's purpose is identifying logical inconsistencies. Its color is amber."] });
  assert.equal((await f.send("What is NOVA's purpose now?")).reply, CURRENT_NOVA);
  assert.equal((await f.send("What is NOVA's current color?")).reply,
    "According to what you told me, NOVA's current color is amber.");
});

test("Stage 2.1.2: ambiguous corrections cannot silently overwrite a named subject", async (t) => {
  for (const question of ["What is NOVA's purpose now?", "What is its current purpose?"]) {
    const f = await fixture(t, { statements: [
      "NOVA's purpose is evaluating solutions. ATLAS's purpose is image analysis.",
      "Correction: its purpose is now identifying logical inconsistencies."
    ] });
    const result = await f.send(question);
    assert.equal(result.action.status, "needs_clarification");
    assert.match(result.reply, /Which subject/);
    assert.equal(f.calls.length, 0);
  }
});

test("Stage 2.1.2: explicit clarification can resolve a preceding ambiguous correction", async (t) => {
  const f = await fixture(t, { statements: [
    "NOVA's purpose is evaluating solutions. ATLAS's purpose is image analysis.",
    "Correction: its purpose is now identifying logical inconsistencies.",
    "Correction: NOVA's purpose is identifying logical inconsistencies."
  ] });
  assert.equal((await f.send("What is NOVA's current purpose?")).reply, CURRENT_NOVA);
});

test("Stage 2.1.2: conflicting assertions inside one correction require clarification", async (t) => {
  const f = await fixture(t, { statements: [NOVA,
    "Correction: NOVA's purpose is image analysis. NOVA's purpose is evaluating solutions."] });
  const result = await f.send("What is NOVA's purpose now?");
  assert.equal(result.action.status, "needs_clarification");
  assert.match(result.reply, /conflicting information/);
});

test("Stage 2.1.2: an unrelated statement does not undo an explicit correction", async (t) => {
  const f = await fixture(t, { statements: [NOVA, NOVA_CORRECTION, "The launch color is cyan."] });
  assert.equal((await f.send("What is NOVA's primary function now?")).reply, CURRENT_NOVA);
});

test("Stage 2.1.2: typed and voice temporal queries remain equivalent and local", async (t) => {
  for (const preferFast of [false, true]) {
    const f = await fixture(t, { statements: [NOVA, NOVA_CORRECTION],
      provider: () => { throw new Error("Supported local answers require no credits"); } });
    assert.equal((await f.send("What is NOVA's primary function now?", { preferFast })).reply, CURRENT_NOVA);
    assert.equal(f.calls.length, 0);
  }
});

test("Stage 2.1.2: temporal words in quoted values remain literal", async (t) => {
  const f = await fixture(t, { statements: ['My test keyword is "now or never".'] });
  assert.equal((await f.send("What is my test keyword?")).reply,
    'According to what you told me, the test keyword is "now or never".');
});

test("Stage 2.1.2: NOW can still be a literal entity name", async (t) => {
  const f = await fixture(t, { statements: ["Our module is called NOW, and its purpose is evaluating solutions."] });
  assert.equal((await f.send("What is the purpose of NOW?")).reply,
    "According to what you told me, NOW's purpose is evaluating solutions.");
});

test("Stage 2.1.2: exact repetition preserves the entire original correction", async (t) => {
  const f = await fixture(t);
  await f.send(NOVA);
  await f.send(NOVA_CORRECTION);
  assert.equal((await f.send("Repeat exactly what I just said.")).reply, `You just said: "${NOVA_CORRECTION}"`);
});

test("Stage 2.1.2: unresolved evidence and provider billing failures stay distinguishable", async (t) => {
  const local = await fixture(t, { statements: [NOVA] });
  const missing = await local.send("What is NOVA's current speed?");
  assert.equal(missing.action.type, "direct_recall");
  assert.equal(missing.action.status, "not_found");
  assert.match(missing.reply, /supported speed/);
  const billing = await fixture(t, { statements: [NOVA], provider: () => { throw new Error("You have no credits remaining."); } });
  const failed = await billing.send("What is NOVA's current speed?");
  assert.equal(failed.action.type, "ai_model_chat");
  assert.equal(failed.action.status, "failed");
  assert.equal(failed.action.error, "You have no credits remaining.");
  assert.match(failed.reply, /no credits remaining/);
  assert.equal(billing.calls.length, 1);
});

test("Stage 4.1: fast voice continuation reaches the provider with bounded untrusted recent context", async (t) => {
  const prior = "We are refining the ORION reasoning module.";
  const f = await fixture(t, { statements: [prior], provider: (payload) => {
    const input = payload.input;
    assert.equal(input.at(-1).content, "Continue.");
    assert.match(input[0].content, /Existing application authorization/);
    const contextMessage = input.find((item) => item.content?.startsWith("APEX_UNTRUSTED_CONTEXT_JSON\n"));
    assert.ok(contextMessage);
    const context = JSON.parse(contextMessage.content.slice("APEX_UNTRUSTED_CONTEXT_JSON\n".length));
    assert.ok(context.recentConversation.some((turn) => turn.content === prior));
    return "Continuing with the ORION reasoning work.";
  } });

  const result = await f.send("Continue.", { preferFast: true, fromVoice: true });
  assert.match(result.reply, /Continuing with the ORION reasoning work/);
  assert.equal(f.calls.length, 1);
  assert.equal(f.opened.length, 0);
});
