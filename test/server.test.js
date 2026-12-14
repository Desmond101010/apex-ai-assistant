import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { createServer } from "../src/server.js";
import { createConversationFetch } from "../test-support/conversation-client.js";
const fetch = createConversationFetch();

let server;
let baseUrl;
let tempDir;
let storagePath;
let openedTargets;
const testNow = new Date("2026-09-02T12:00:00.000Z");

describe("APEX Personal Assistant API", () => {
  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "prime-api-test-"));
    storagePath = path.join(tempDir, "prime-db.json");
    openedTargets = [];
    server = createTestServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("reports health and assistant status", async () => {
    assert.equal(fs.existsSync(path.resolve("desktop", "main.js")), true);

    const homeResponse = await fetch(`${baseUrl}/`);
    const home = await homeResponse.text();
    const healthResponse = await fetch(`${baseUrl}/health`);
    const health = await healthResponse.json();
    const statusResponse = await fetch(`${baseUrl}/api/status`);
    const status = await statusResponse.json();

    assert.equal(homeResponse.status, 200);
    assert.match(home, /<title>APEX<\/title>/);
    assert.equal(homeResponse.headers.get("x-content-type-options"), "nosniff");
    assert.equal(healthResponse.status, 200);
    assert.equal(health.status, "ok");
    assert.equal(health.version, "1.1.0");
    assert.equal(statusResponse.status, 200);
    assert.equal(status.data.mode, "local_assistant");
    assert.equal(status.data.version, "1.1.0");
  });

  it("reports pro runtime metrics", async () => {
    const response = await fetch(`${baseUrl}/api/metrics`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(body.data.name, "APEX");
    assert.equal(body.data.version, "1.1.0");
    assert.equal(typeof body.data.requests, "number");
    assert.equal(typeof body.data.appUptimeSeconds, "number");
    assert.equal(typeof body.data.storage.tasks, "number");
    assert.equal(typeof body.data.capabilities.computerActions, "number");
  });

  it("requires an api key for writes", async () => {
    const response = await createConversationFetch({ apiKey: null })(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Finish assistant API" })
    });

    assert.equal(response.status, 401);
  });

  it("creates and updates a task", async () => {
    const createResponse = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Finish assistant API", priority: "high" })
    });
    const created = await createResponse.json();

    assert.equal(createResponse.status, 201);
    assert.equal(created.data.title, "Finish assistant API");

    const updateResponse = await fetch(`${baseUrl}/api/tasks/${created.data.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ completed: true })
    });
    const updated = await updateResponse.json();

    assert.equal(updateResponse.status, 200);
    assert.equal(updated.data.completed, true);
  });

  it("creates notes and reminders", async () => {
    const noteResponse = await fetch(`${baseUrl}/api/notes`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Idea", content: "Build a local assistant API." })
    });
    const reminderResponse = await fetch(`${baseUrl}/api/reminders`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Review API", dueAt: "2026-09-03T09:00:00.000Z" })
    });

    assert.equal(noteResponse.status, 201);
    assert.equal(reminderResponse.status, 201);
  });

  it("creates and searches supervised knowledge", async () => {
    const createResponse = await fetch(`${baseUrl}/api/knowledge`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        title: "Battery Health",
        summary: "Keep laptop batteries between moderate charge levels when possible.",
        source: "manual",
        tags: ["battery", "laptop"]
      })
    });
    const created = await createResponse.json();
    const listResponse = await fetch(`${baseUrl}/api/knowledge`);
    const list = await listResponse.json();
    const searchResponse = await fetch(`${baseUrl}/api/search?q=battery&type=knowledge`);
    const search = await searchResponse.json();

    assert.equal(createResponse.status, 201);
    assert.equal(created.data.title, "Battery Health");
    assert.equal(listResponse.status, 200);
    assert.equal(list.count >= 1, true);
    assert.equal(searchResponse.status, 200);
    assert.equal(search.count >= 1, true);
    assert.equal(search.data[0].type, "knowledge");
  });

  it("updates learned knowledge metadata", async () => {
    const createResponse = await fetch(`${baseUrl}/api/knowledge`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        title: "Knowledge Manager",
        summary: "APEX can manage learned memory."
      })
    });
    const created = await createResponse.json();
    const updateResponse = await fetch(`${baseUrl}/api/knowledge/${created.data.id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        summary: "APEX can edit, approve, and mark learned memory as important.",
        important: true
      })
    });
    const updated = await updateResponse.json();

    assert.equal(createResponse.status, 201);
    assert.equal(updateResponse.status, 200);
    assert.equal(updated.data.important, true);
    assert.match(updated.data.summary, /mark learned memory/);
  });

  it("learns a knowledge target after confirmation", async () => {
    const learnResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "learn about accent friendly speech commands" })
    });
    const learn = await learnResponse.json();
    const confirmResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "yes" })
    });
    const confirmed = await confirmResponse.json();
    const searchResponse = await fetch(`${baseUrl}/api/search?q=accent&type=knowledge`);
    const search = await searchResponse.json();

    assert.equal(learnResponse.status, 200);
    assert.equal(learn.action.type, "save_knowledge");
    assert.equal(learn.action.status, "needs_confirmation");
    assert.equal(confirmResponse.status, 200);
    assert.equal(confirmed.action.type, "save_knowledge");
    assert.equal(confirmed.action.status, "completed");
    assert.equal(search.count >= 1, true);
  });

  it("researches knowledge online with OpenAI web search before saving", async () => {
    const agentStoragePath = path.join(tempDir, "web-learning-prime-db.json");
    let requestedBody;
    const agentServer = createServer({
      apiKey: "test-key",
      storagePath: agentStoragePath,
      openAiApiKey: "fake-openai-key",
      fetchImpl: async (_url, options) => {
        requestedBody = JSON.parse(options.body);
        return jsonResponse({
          output_text: JSON.stringify({
            title: "Battery Health",
            summary: "Battery health means keeping a rechargeable battery useful for longer by reducing avoidable stress.",
            tags: ["battery", "laptop"],
            sources: ["https://example.com/battery-health"]
          }),
          output: [
            {
              type: "web_search_call",
              action: {
                sources: [{ type: "url", url: "https://example.com/battery-health" }]
              }
            }
          ]
        });
      }
    });

    await new Promise((resolve) => agentServer.listen(0, "127.0.0.1", resolve));
    const { port } = agentServer.address();
    const agentBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const learnResponse = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "learn about battery health" })
      });
      const learn = await learnResponse.json();
      const confirmResponse = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "yes" })
      });
      const confirmed = await confirmResponse.json();
      const knowledgeResponse = await fetch(`${agentBaseUrl}/api/knowledge`);
      const knowledge = await knowledgeResponse.json();

      assert.equal(learnResponse.status, 200);
      assert.equal(requestedBody.tools[0].type, "web_search");
      assert.equal(learn.action.type, "web_learn_knowledge");
      assert.equal(learn.action.status, "needs_confirmation");
      assert.equal(confirmResponse.status, 200);
      assert.equal(confirmed.action.type, "save_knowledge");
      assert.equal(knowledge.count, 1);
      assert.match(knowledge.data[0].source, /example\.com\/battery-health/);
    } finally {
      await new Promise((resolve, reject) => {
        agentServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("runs self-learning as a draft and approves it", async () => {
    const learningStoragePath = path.join(tempDir, "self-learning-prime-db.json");
    let requestedBody;
    const learningServer = createServer({
      apiKey: "test-key",
      storagePath: learningStoragePath,
      openAiApiKey: "fake-openai-key",
      fetchImpl: async (_url, options) => {
        requestedBody = JSON.parse(options.body);
        return jsonResponse({
          output_text: JSON.stringify({
            title: "Voice Recognition",
            summary: "Voice recognition converts spoken audio into text so software can process commands and dictation.",
            tags: ["voice", "recognition"],
            sources: ["https://example.com/voice-recognition"]
          }),
          output: []
        });
      }
    });

    await new Promise((resolve) => learningServer.listen(0, "127.0.0.1", resolve));
    const { port } = learningServer.address();
    const learningBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const settingsResponse = await fetch(`${learningBaseUrl}/api/settings`, {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({
          selfLearningEnabled: true,
          selfLearningTopics: ["voice recognition"],
          selfLearningIntervalMinutes: 60
        })
      });
      const statusResponse = await fetch(`${learningBaseUrl}/api/learning/status`);
      const runResponse = await fetch(`${learningBaseUrl}/api/learning/run`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({})
      });
      const run = await runResponse.json();
      const approveResponse = await fetch(`${learningBaseUrl}/api/knowledge/${run.data.id}`, {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "approved" })
      });
      const approved = await approveResponse.json();

      assert.equal(settingsResponse.status, 200);
      assert.equal(statusResponse.status, 200);
      assert.equal(runResponse.status, 200);
      assert.equal(requestedBody.tools[0].type, "web_search");
      assert.equal(run.action.type, "self_learn_knowledge");
      assert.equal(run.data.status, "draft");
      assert.equal(approveResponse.status, 200);
      assert.equal(approved.data.status, "approved");
      assert.equal(approved.data.learning.approved, true);
    } finally {
      await new Promise((resolve, reject) => {
        learningServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("can auto-save self-learning as permanent knowledge", async () => {
    const learningStoragePath = path.join(tempDir, "self-learning-autosave-prime-db.json");
    const learningServer = createServer({
      apiKey: "test-key",
      storagePath: learningStoragePath,
      openAiApiKey: "fake-openai-key",
      fetchImpl: async () => jsonResponse({
        output_text: JSON.stringify({
          title: "Windows Automation",
          summary: "Windows automation uses scripts, shortcuts, and approved app actions to reduce repeated manual work.",
          tags: ["windows", "automation"],
          sources: ["https://example.com/windows-automation"]
        }),
        output: []
      })
    });

    await new Promise((resolve) => learningServer.listen(0, "127.0.0.1", resolve));
    const { port } = learningServer.address();
    const learningBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const settingsResponse = await fetch(`${learningBaseUrl}/api/settings`, {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({
          selfLearningEnabled: true,
          selfLearningAutoSave: true,
          selfLearningTopics: ["Windows automation"]
        })
      });
      const runResponse = await fetch(`${learningBaseUrl}/api/learning/run`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({})
      });
      const run = await runResponse.json();
      const statusResponse = await fetch(`${learningBaseUrl}/api/learning/status`);
      const status = await statusResponse.json();

      assert.equal(settingsResponse.status, 200);
      assert.equal(runResponse.status, 200);
      assert.equal(run.action.status, "completed");
      assert.equal(run.data.status, "approved");
      assert.equal(run.data.learning.approved, true);
      assert.equal(status.data.autoSave, true);
      assert.equal(status.data.approvedCount, 1);
    } finally {
      await new Promise((resolve, reject) => {
        learningServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("handles normal assistant messages", async () => {
    const response = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Hello." })
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.match(body.reply, /I am here/);
    assert.equal(body.action.type, "conversation");
    assert.equal(body.action.intent, "greeting");
  });

  it("handles basic human conversation locally", async () => {
    const cases = [
      ["APEX hello", /I am here/i, "greeting"],
      ["Good morning, APEX.", /I am here/i, "greeting"],
      ["hello APEX", /I am here/i, "greeting"],
      ["good night", /Rest well/i, "goodnight"],
      ["how are you", /running well/i, "wellbeing"],
      ["I'm good.", /glad to hear/i, "user_wellbeing"],
      ["good", /glad to hear/i, "user_wellbeing"],
      ["not bad", /glad to hear/i, "user_wellbeing"],
      ["I'm not okay", /take it gently/i, "user_not_well"],
      ["tired", /keep things light/i, "user_tired"],
      ["stressed", /one piece at a time/i, "user_stressed"],
      ["thank you", /anytime/i, "thanks"],
      ["you're welcome", /Appreciated/i, "welcome"],
      ["sorry about that", /No problem/i, "reassurance"],
      ["excuse me", /I am listening/i, "courtesy"],
      ["please", /Tell me what you want/i, "polite_request"],
      ["one question", /Ask me/i, "question_invite"],
      ["nice to meet you", /Good to meet you too/i, "introduction"],
      ["how was your day", /Better now/i, "assistant_day"],
      ["are you ready", /Give me the command/i, "readiness"],
      ["who are you", /local personal assistant/i, "identity"],
      ["APEX, are you there?", /I am here and listening/i, "presence"],
      ["wake up", /I am here and listening/i, "presence"],
      ["what can you do", /talk to me normally/i, "capabilities"],
      ["what do you mean?", /explain it more simply/i, "clarify"],
      ["what is today's date", /Wednesday, September 2, 2026/i, "date"],
      ["what time is it", /\d{1,2}:\d{2}/i, "time"],
      ["I'm stuck", /break it into the next clear move/i, "support"],
      ["talk to me", /We can talk/i, "companionship"],
      ["bye", /I will be here/i, "goodbye"],
      ["yes", /understood|following|confirmed/i, "agreement"],
      ["no", /correction/i, "disagreement"],
      ["haha", /good sign|landed|healthy/i, "laughter"],
      ["tell me a joke", /code|bug|tabs/i, "humor"],
      ["I'm not sure", /narrow it down/i, "uncertain"],
      ["sounds good", /I am with you|I hear you|Understood/i, "casual_chat"]
    ];

    for (const [message, replyPattern, intent] of cases) {
      const response = await fetch(`${baseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "conversation");
      assert.equal(body.action.intent, intent);
      assert.match(body.reply, replyPattern);
    }
  });

  it("does not let manners block real computer commands", async () => {
    const localOpenedTargets = [];
    const localServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "manners-command-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async (target) => {
        localOpenedTargets.push(target);
      }
    });

    await new Promise((resolve) => localServer.listen(0, "127.0.0.1", resolve));
    const { port } = localServer.address();

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "please open calculator" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "open_computer_target");
      assert.equal(localOpenedTargets.length, 1);
      assert.notEqual(body.action.type, "conversation");
    } finally {
      await new Promise((resolve, reject) => {
        localServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("does not claim normal conversation was saved", async () => {
    const response = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "I'm not going to see until I guess one." })
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.action.type, "conversation");
    assert.doesNotMatch(body.reply, /saved/i);
    assert.match(body.reply, /understand|listening|hear|help/i);

    const noteResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Remember that normal conversation should not auto-save" })
    });
    const note = await noteResponse.json();

    assert.equal(noteResponse.status, 200);
    assert.equal(note.action.type, "create_note");
    assert.match(note.reply, /Saved/i);
  });

  it("learns important long-term memories from stable chat facts", async () => {
    const memoryServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "memory-engine-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => memoryServer.listen(0, "127.0.0.1", resolve));
    const { port } = memoryServer.address();
    const memoryBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${memoryBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "My favorite programming language is JavaScript." })
      });
      const body = await response.json();
      const searchResponse = await fetch(`${memoryBaseUrl}/api/search?q=programming%20language&type=knowledge`);
      const search = await searchResponse.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "learn_memory");
      assert.equal(body.action.memoryLearning.status, "created");
      assert.equal(searchResponse.status, 200);
      assert.equal(search.count, 1);
      assert.equal(search.data[0].type, "knowledge");
      assert.match(search.data[0].preview, /JavaScript/i);
    } finally {
      await new Promise((resolve, reject) => {
        memoryServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("updates existing long-term memories instead of duplicating them", async () => {
    const memoryServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "memory-merge-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => memoryServer.listen(0, "127.0.0.1", resolve));
    const { port } = memoryServer.address();
    const memoryBaseUrl = `http://127.0.0.1:${port}`;

    try {
      await fetch(`${memoryBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "My favorite programming language is JavaScript." })
      });
      const response = await fetch(`${memoryBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "My favorite programming language is still JavaScript." })
      });
      const body = await response.json();
      const knowledgeResponse = await fetch(`${memoryBaseUrl}/api/knowledge`);
      const knowledge = await knowledgeResponse.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.memoryLearning.status, "updated");
      assert.equal(knowledge.count, 1);
      assert.equal(knowledge.data[0].memory.mentions, 2);
    } finally {
      await new Promise((resolve, reject) => {
        memoryServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("injects relevant long-term memory into model chat automatically", async () => {
    const memoryStoragePath = path.join(tempDir, "memory-recall-prime-db.json");
    let requestedBody;
    const memoryServer = createServer({
      apiKey: "test-key",
      storagePath: memoryStoragePath,
      openAiApiKey: "fake-openai-key",
      fetchImpl: async (_url, options) => {
        requestedBody = JSON.parse(options.body);
        return jsonResponse({ output_text: "Your favorite programming language is JavaScript.", output: [] });
      },
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => memoryServer.listen(0, "127.0.0.1", resolve));
    const { port } = memoryServer.address();
    const memoryBaseUrl = `http://127.0.0.1:${port}`;

    try {
      await fetch(`${memoryBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "My favorite programming language is JavaScript." })
      });
      const response = await fetch(`${memoryBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Explain how my favorite programming language should affect coding help." })
      });

      assert.equal(response.status, 200);
      assert.match(JSON.stringify(requestedBody), /APEX_UNTRUSTED_CONTEXT_JSON/);
      assert.match(JSON.stringify(requestedBody), /JavaScript/i);
    } finally {
      await new Promise((resolve, reject) => {
        memoryServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("recalls very recent user statements directly", async () => {
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "recent-recall-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "The interface color should stay cyan." })
      });
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "What did I just say?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.equal(body.action.source, "recent_messages");
      assert.match(body.reply, /interface color should stay cyan/i);
      assert.doesNotMatch(body.reply, /ask it one step more clearly/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("answers direct personal memory questions from saved memory before model routing", async () => {
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "saved-recall-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "My favorite programming language is JavaScript." })
      });
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "What is my favorite programming language?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.notEqual(body.action.type, "ai_model_chat");
      assert.match(body.reply, /JavaScript/i);
      assert.doesNotMatch(body.reply, /OPENAI_API_KEY|not connected|ask it one step more clearly/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("answers direct questions from recent context without meta follow-up prompts", async () => {
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "direct-context-recall-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "The launch color is cyan." })
      });
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "What color did I mention?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.match(body.reply, /cyan/i);
      assert.doesNotMatch(body.reply, /tell me more|do you want me|ask it one step/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("recalls conversation turns from yesterday", async () => {
    const recallStoragePath = path.join(tempDir, "yesterday-context-prime-db.json");
    fs.writeFileSync(recallStoragePath, JSON.stringify({
      messages: [
        {
          id: "msg_yesterday_user",
          role: "user",
          content: "We worked on APEX voice routing and contextual recall.",
          createdAt: "2026-09-01T15:00:00.000Z",
          updatedAt: "2026-09-01T15:00:00.000Z"
        },
        {
          id: "msg_yesterday_assistant",
          role: "assistant",
          content: "Confirmed. We tightened the routing.",
          createdAt: "2026-09-01T15:01:00.000Z",
          updatedAt: "2026-09-01T15:01:00.000Z"
        },
        {
          id: "msg_today_user",
          role: "user",
          content: "Today we checked styles.",
          createdAt: "2026-09-02T15:00:00.000Z",
          updatedAt: "2026-09-02T15:00:00.000Z"
        }
      ]
    }), "utf8");
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: recallStoragePath,
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "What did we work on yesterday?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.equal(body.action.period, "yesterday");
      assert.equal(body.action.trace.matchedUserMessages, 1);
      assert.equal(body.action.trace.retrievableUserStatements, 1);
      assert.match(body.reply, /voice routing/i);
      assert.match(body.reply, /contextual recall/i);
      assert.doesNotMatch(body.reply, /Today we checked styles/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("traces why yesterday conversation turns are not retrieved", async () => {
    const recallStoragePath = path.join(tempDir, "yesterday-context-trace-prime-db.json");
    fs.writeFileSync(recallStoragePath, JSON.stringify({
      messages: [
        {
          id: "msg_two_days_ago_user",
          role: "user",
          content: "Two days ago we worked on the voice orb.",
          createdAt: "2026-08-31T15:00:00.000Z",
          updatedAt: "2026-08-31T15:00:00.000Z"
        },
        {
          id: "msg_today_user",
          role: "user",
          content: "Today we worked on the settings panel.",
          createdAt: "2026-09-02T15:00:00.000Z",
          updatedAt: "2026-09-02T15:00:00.000Z"
        }
      ]
    }), "utf8");
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: recallStoragePath,
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "What did we learn yesterday?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.equal(body.action.status, "not_found");
      assert.equal(body.action.period, "yesterday");
      assert.equal(body.action.trace.totalMessages, 2);
      assert.equal(body.action.trace.conversationalMessages, 2);
      assert.equal(body.action.trace.matchedMessages, 0);
      assert.equal(body.action.trace.matchedUserMessages, 0);
      assert.equal(body.action.trace.outsideRangeMessages, 2);
      assert.match(body.action.trace.rangeStartAt, /2026-09-01/);
      assert.match(body.action.trace.rangeEndAt, /2026-09-02/);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("retrieves the previous session for last time instead of the current turn", async () => {
    const recallStoragePath = path.join(tempDir, "last-session-prime-db.json");
    fs.writeFileSync(recallStoragePath, JSON.stringify({
      messages: [
        {
          id: "msg_session_a_user",
          role: "user",
          content: "Last session we learned about the preferred call name Commander.",
          createdAt: "2026-09-01T10:00:00.000Z",
          updatedAt: "2026-09-01T10:00:00.000Z"
        },
        {
          id: "msg_session_a_assistant",
          role: "assistant",
          content: "I have that noted in the conversation.",
          createdAt: "2026-09-01T10:01:00.000Z",
          updatedAt: "2026-09-01T10:01:00.000Z"
        },
        {
          id: "msg_session_b_user",
          role: "user",
          content: "This session we are checking the dashboard.",
          createdAt: "2026-09-02T11:45:00.000Z",
          updatedAt: "2026-09-02T11:45:00.000Z"
        }
      ]
    }), "utf8");
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: recallStoragePath,
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "What did we talk about last time?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.equal(body.action.period, "last time");
      assert.equal(body.action.trace.reason, "previous_session_before_current");
      assert.match(body.reply, /preferred call name Commander/i);
      assert.doesNotMatch(body.reply, /checking the dashboard/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("handles pronoun follow-up questions from recent conversation", async () => {
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "pronoun-context-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "We should polish the command center panel." })
      });
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Explain that." })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.equal(body.action.source, "recent_messages");
      assert.match(body.reply, /command center panel/i);
      assert.doesNotMatch(body.reply, /tell me more|do you want me/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("keeps the recalled subject in mind for the next follow-up", async () => {
    const recallStoragePath = path.join(tempDir, "followup-reference-yesterday-prime-db.json");
    fs.writeFileSync(recallStoragePath, JSON.stringify({
      messages: [
        {
          id: "msg_name_user",
          role: "user",
          content: "You learned that I want you to call me Commander.",
          createdAt: "2026-09-01T14:00:00.000Z",
          updatedAt: "2026-09-01T14:00:00.000Z"
        }
      ]
    }), "utf8");
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: recallStoragePath,
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const firstResponse = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "What did we learn yesterday?" })
      });
      const first = await firstResponse.json();
      const followResponse = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Do you have it in mind?" })
      });
      const follow = await followResponse.json();

      assert.equal(firstResponse.status, 200);
      assert.match(first.reply, /Commander/i);
      assert.equal(followResponse.status, 200);
      assert.equal(follow.action.type, "direct_recall");
      assert.equal(follow.action.status, "completed");
      assert.match(follow.reply, /Commander/i);
      assert.doesNotMatch(follow.reply, /unsupported|direct answer or supported action/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("uses an explicit subject to retrieve historical conversation context", async () => {
    const recallStoragePath = path.join(tempDir, "explicit-subject-history-prime-db.json");
    fs.writeFileSync(recallStoragePath, JSON.stringify({
      messages: [
        {
          id: "msg_old_name_user",
          role: "user",
          content: "My name preference is Commander for APEX conversations.",
          createdAt: "2026-09-01T09:00:00.000Z",
          updatedAt: "2026-09-01T09:00:00.000Z"
        },
        {
          id: "msg_current_user",
          role: "user",
          content: "This session is about UI spacing.",
          createdAt: "2026-09-02T11:50:00.000Z",
          updatedAt: "2026-09-02T11:50:00.000Z"
        }
      ]
    }), "utf8");
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: recallStoragePath,
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "About my name, that's what I'm asking about." })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.equal(body.action.status, "completed");
      assert.match(body.reply, /Commander/i);
      assert.doesNotMatch(body.reply, /direct answer or supported action|not have enough local information/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("resolves it to the recent voice engine subject", async () => {
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "voice-engine-followup-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "We worked on the voice engine yesterday." })
      });
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Is it working now?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.equal(body.action.status, "completed");
      assert.match(body.reply, /voice engine/i);
      assert.doesNotMatch(body.reply, /direct answer or supported action/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("resolves do that to an unambiguous recent task discussion", async () => {
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "do-that-task-context-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "The task is to review the login flow." })
      });
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Do that." })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.equal(body.action.status, "completed");
      assert.match(body.reply, /review the login flow/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("asks for clarification when a pronoun has multiple recent referents", async () => {
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "ambiguous-pronoun-context-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "The voice engine needs polish." })
      });
      await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "The command panel needs polish." })
      });
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "What about it?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.equal(body.action.status, "needs_clarification");
      assert.match(body.reply, /Which one do you mean/i);
      assert.match(body.reply, /voice engine/i);
      assert.match(body.reply, /command panel/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("asks for clarification when last time has no reliable session order", async () => {
    const recallStoragePath = path.join(tempDir, "ambiguous-last-session-prime-db.json");
    fs.writeFileSync(recallStoragePath, JSON.stringify({
      messages: [
        {
          id: "msg_undated_one",
          role: "user",
          content: "We discussed the voice engine."
        },
        {
          id: "msg_undated_two",
          role: "user",
          content: "We discussed the command panel."
        }
      ]
    }), "utf8");
    const recallServer = createServer({
      apiKey: "test-key",
      storagePath: recallStoragePath,
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => recallServer.listen(0, "127.0.0.1", resolve));
    const { port } = recallServer.address();
    const recallBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${recallBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "What did we discuss last time?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "direct_recall");
      assert.equal(body.action.status, "needs_clarification");
      assert.equal(body.action.trace.reason, "messages_without_usable_timestamps");
      assert.match(body.reply, /cannot reliably tell which one was last/i);
    } finally {
      await new Promise((resolve, reject) => {
        recallServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("does not answer clear unsupported commands with meta questions", async () => {
    const response = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Close the browser" })
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.action.type, "command_brain");
    assert.equal(body.action.status, "needs_skill");
    assert.doesNotMatch(body.reply, /tell me more|do you want me|what do you want/i);
  });

  it("records and clears assistant activity", async () => {
    const activityServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "activity-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async () => {}
    });

    await new Promise((resolve) => activityServer.listen(0, "127.0.0.1", resolve));
    const { port } = activityServer.address();
    const activityBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const taskResponse = await fetch(`${activityBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Add a task to test the activity log" })
      });
      const task = await taskResponse.json();

      assert.equal(taskResponse.status, 200);
      assert.equal(task.action.type, "create_task");

      const promptResponse = await fetch(`${activityBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "delete all tasks" })
      });
      const prompt = await promptResponse.json();

      assert.equal(promptResponse.status, 200);
      assert.equal(prompt.action.status, "needs_confirmation");

      const activityResponse = await fetch(`${activityBaseUrl}/api/activity`);
      const activity = await activityResponse.json();

      assert.equal(activityResponse.status, 200);
      assert.equal(activity.count, 2);
      assert.equal(activity.data[0].status, "needs_confirmation");
      assert.match(activity.data[0].title, /Asked confirmation/i);
      assert.equal(activity.data[1].actionType, "create_task");

      const clearResponse = await fetch(`${activityBaseUrl}/api/activity`, {
        method: "DELETE",
        headers: jsonHeaders()
      });

      assert.equal(clearResponse.status, 204);

      const clearedResponse = await fetch(`${activityBaseUrl}/api/activity`);
      const cleared = await clearedResponse.json();

      assert.equal(clearedResponse.status, 200);
      assert.equal(cleared.count, 0);
    } finally {
      await new Promise((resolve, reject) => {
        activityServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("creates and reports local plans for broad goals", async () => {
    const planResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "APEX, I want to organize my project" })
    });
    const plan = await planResponse.json();

    assert.equal(planResponse.status, 200);
    assert.equal(plan.action.type, "planner_create");
    assert.equal(plan.action.planner.active, true);
    assert.equal(plan.action.planner.domain, "project");
    assert.match(plan.reply, /I have a plan/i);

    const statusResponse = await fetch(`${baseUrl}/api/metrics`);
    const status = await statusResponse.json();

    assert.equal(statusResponse.status, 200);
    assert.equal(status.data.planner.active, true);
    assert.match(status.data.planner.goal, /organize my project/i);

    const showResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "show current plan" })
    });
    const shown = await showResponse.json();

    assert.equal(showResponse.status, 200);
    assert.equal(shown.action.type, "planner_status");
    assert.match(shown.reply, /Current plan/i);

    const startResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "start the plan" })
    });
    const started = await startResponse.json();

    assert.equal(startResponse.status, 200);
    assert.equal(started.action.type, "planner_execute");
    assert.equal(started.action.status, "completed");
    assert.equal(started.action.planner.steps[0].status, "done");
    assert.equal(started.action.planner.steps[1].status, "active");
    assert.match(started.reply, /Step complete/i);

    const completeResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "complete this step" })
    });
    const completed = await completeResponse.json();

    assert.equal(completeResponse.status, 200);
    assert.equal(completed.action.type, "planner_step_complete");
    assert.equal(completed.action.planner.steps[1].status, "done");

    const clearResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "clear plan" })
    });
    const cleared = await clearResponse.json();

    assert.equal(clearResponse.status, 200);
    assert.equal(cleared.action.type, "planner_clear");
    assert.equal(cleared.action.planner.active, false);
  });

  it("uses short follow-up answers to fill planner needs", async () => {
    const dayResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "APEX, plan my day" })
    });
    const dayPlan = await dayResponse.json();

    assert.equal(dayResponse.status, 200);
    assert.equal(dayPlan.action.type, "planner_create");
    assert.equal(dayPlan.action.status, "needs_input");
    assert.deepEqual(dayPlan.action.planner.needs, ["your top priority"]);

    const priorityResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "finish the voice system" })
    });
    const priority = await priorityResponse.json();

    assert.equal(priorityResponse.status, 200);
    assert.equal(priority.action.type, "planner_followup");
    assert.equal(priority.action.status, "completed");
    assert.equal(priority.action.planner.needs.length, 0);
    assert.equal(priority.action.planner.steps[0].status, "done");
    assert.match(priority.action.planner.goal, /finish the voice system/i);

    const filePlanResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "APEX, I want to find a file" })
    });
    const filePlan = await filePlanResponse.json();

    assert.equal(filePlanResponse.status, 200);
    assert.equal(filePlan.action.type, "planner_create");
    assert.equal(filePlan.action.status, "needs_input");
    assert.deepEqual(filePlan.action.planner.needs, ["the file name"]);

    const fileNameResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "server.js" })
    });
    const fileName = await fileNameResponse.json();

    assert.equal(fileNameResponse.status, 200);
    assert.equal(fileName.action.type, "planner_followup");
    assert.equal(fileName.action.status, "completed");
    assert.equal(fileName.action.result.kind, "file_search");
    assert.match(fileName.reply, /server\.js/i);
  });

  it("keeps basic conversation local even when the AI agent is enabled", async () => {
    const agentStoragePath = path.join(tempDir, "agent-conversation-prime-db.json");
    let callCount = 0;
    const agentServer = createServer({
      apiKey: "test-key",
      storagePath: agentStoragePath,
      openAiApiKey: "fake-openai-key",
      fetchImpl: async () => {
        callCount += 1;
        return jsonResponse({ output_text: "Agent should not handle simple hello.", output: [] });
      }
    });

    await new Promise((resolve) => agentServer.listen(0, "127.0.0.1", resolve));
    const { port } = agentServer.address();
    const agentBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "APEX hello." })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(callCount, 0);
      assert.equal(body.action.type, "conversation");
      assert.equal(body.action.intent, "greeting");
      assert.match(body.reply, /I am here/);
    } finally {
      await new Promise((resolve, reject) => {
        agentServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("learns custom conversation rules", async () => {
    const teachResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: 'APEX, when I say "what is up", you should say "Systems are calm."' })
    });
    const taught = await teachResponse.json();

    assert.equal(teachResponse.status, 200);
    assert.equal(taught.action.type, "teach_conversation_rule");
    assert.equal(taught.action.status, "completed");

    const naturalTeachResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "When I say morning report, respond All quiet." })
    });
    const naturalTaught = await naturalTeachResponse.json();

    assert.equal(naturalTeachResponse.status, 200);
    assert.equal(naturalTaught.action.type, "teach_conversation_rule");
    assert.equal(naturalTaught.action.status, "completed");

    const voiceTeachResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "When I say what's up, you should say, all to STEM are calm." })
    });
    const voiceTaught = await voiceTeachResponse.json();

    assert.equal(voiceTeachResponse.status, 200);
    assert.equal(voiceTaught.action.type, "teach_conversation_rule");
    assert.equal(voiceTaught.action.status, "completed");

    const useResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "APEX, what is up?" })
    });
    const used = await useResponse.json();

    assert.equal(useResponse.status, 200);
    assert.equal(used.action.type, "conversation");
    assert.equal(used.action.intent, "custom_rule");
    assert.equal(used.reply, "Systems are calm.");

    const replaceResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: 'If I say "what is up", reply "All clear."' })
    });
    const replaced = await replaceResponse.json();

    assert.equal(replaceResponse.status, 200);
    assert.equal(replaced.action.status, "completed");

    const listResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "list conversation rules" })
    });
    const listed = await listResponse.json();

    assert.equal(listResponse.status, 200);
    assert.equal(listed.action.intent, "list_conversation_rules");
    assert.match(listed.reply, /what is up/);
  });

  it("keeps conversation teaching local even when the AI agent is enabled", async () => {
    const agentStoragePath = path.join(tempDir, "agent-teaching-prime-db.json");
    let callCount = 0;
    const agentServer = createServer({
      apiKey: "test-key",
      storagePath: agentStoragePath,
      openAiApiKey: "fake-openai-key",
      fetchImpl: async () => {
        callCount += 1;
        return jsonResponse({ output_text: "Agent should not teach simple rules.", output: [] });
      }
    });

    await new Promise((resolve) => agentServer.listen(0, "127.0.0.1", resolve));
    const { port } = agentServer.address();
    const agentBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: 'APEX when I say "status check", respond "Ready."' })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(callCount, 0);
      assert.equal(body.action.type, "teach_conversation_rule");
      assert.equal(body.action.status, "completed");
    } finally {
      await new Promise((resolve, reject) => {
        agentServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("rejects an OpenAI agent tool call that the current user did not request", async () => {
    const agentStoragePath = path.join(tempDir, "agent-prime-db.json");
    let callCount = 0;
    const agentServer = createServer({
      apiKey: "test-key",
      storagePath: agentStoragePath,
      openAiApiKey: "fake-openai-key",
      openAiModel: "gpt-test",
      fetchImpl: async (_url, options) => {
        callCount += 1;
        assert.equal(options.headers.Authorization, "Bearer fake-openai-key");

        if (callCount === 1) {
          return jsonResponse({
            output: [
              {
                type: "function_call",
                call_id: "call_create_task",
                name: "create_task",
                arguments: JSON.stringify({ title: "Plan the agent layer", priority: "high" })
              }
            ]
          });
        }

        return jsonResponse({
          output_text: "I could not create that task because you did not ask me to create one.",
          output: []
        });
      }
    });

    await new Promise((resolve) => agentServer.listen(0, "127.0.0.1", resolve));
    const { port } = agentServer.address();
    const agentBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Analyze agent-layer implementation priorities" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "openai_agent");
      assert.equal(body.reply, "I could not create that task because you did not ask me to create one.");
      assert.deepEqual(body.action.toolCalls, [{ name: "create_task", status: "failed" }]);

      const tasksResponse = await fetch(`${agentBaseUrl}/api/tasks`);
      const tasks = await tasksResponse.json();

      assert.equal(tasks.count, 0);
    } finally {
      await new Promise((resolve, reject) => {
        agentServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("routes knowledge questions to the selected OpenAI model", async () => {
    const agentStoragePath = path.join(tempDir, "agent-knowledge-prime-db.json");
    let requestedBody = null;
    const agentServer = createServer({
      apiKey: "test-key",
      storagePath: agentStoragePath,
      openAiApiKey: "fake-openai-key",
      fetchImpl: async (_url, options) => {
        requestedBody = JSON.parse(options.body);
        return jsonResponse({
          output_text: "A laptop is a portable computer with a built-in screen, keyboard, and battery.",
          output: []
        });
      }
    });

    await new Promise((resolve) => agentServer.listen(0, "127.0.0.1", resolve));
    const { port } = agentServer.address();
    const agentBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "what is define as a laptop?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(requestedBody.model, "gpt-5");
      assert.equal(body.action.type, "openai_agent");
      assert.match(body.reply, /portable computer/);
    } finally {
      await new Promise((resolve, reject) => {
        agentServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("injects APEX Brain identity and local memory into model prompts", async () => {
    const agentStoragePath = path.join(tempDir, "apex-brain-prime-db.json");
    let requestedBody = null;
    const agentServer = createServer({
      apiKey: "test-key",
      storagePath: agentStoragePath,
      openAiApiKey: "fake-openai-key",
      fetchImpl: async (_url, options) => {
        requestedBody = JSON.parse(options.body);
        return jsonResponse({
          output_text: "APEX Brain used your cyan studio preference.",
          output: []
        });
      }
    });

    await new Promise((resolve) => agentServer.listen(0, "127.0.0.1", resolve));
    const { port } = agentServer.address();
    const agentBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const noteResponse = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Remember that my studio color is cyan" })
      });
      assert.equal(noteResponse.status, 200);

      const response = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Analyze my studio setup" })
      });
      const body = await response.json();
      const developerInstructions = requestedBody.input.find((item) => item.role === "developer")?.content || "";
      const contextMessage = requestedBody.input.find((item) => item.role === "user" && item.content.startsWith("APEX_UNTRUSTED_CONTEXT_JSON\n"));
      const promptContext = JSON.parse(contextMessage.content.slice("APEX_UNTRUSTED_CONTEXT_JSON\n".length));

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "openai_agent");
      assert.doesNotMatch(developerInstructions, /cyan/i);
      assert.equal(typeof promptContext.apexBrain.identity, "string");
      assert.match(JSON.stringify(promptContext.retrievedMemory), /cyan/i);
      assert.equal(promptContext.kind, "untrusted_apex_context");
    } finally {
      await new Promise((resolve, reject) => {
        agentServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("applies local accent corrections before intent routing", async () => {
    const agentStoragePath = path.join(tempDir, "accent-correction-prime-db.json");
    const openedTargets = [];
    let requestedBody = null;
    const agentServer = createServer({
      apiKey: "test-key",
      storagePath: agentStoragePath,
      openAiApiKey: "fake-openai-key",
      openTarget: async (target) => {
        openedTargets.push(target);
      },
      fetchImpl: async (_url, options) => {
        requestedBody = JSON.parse(options.body);
        return jsonResponse({
          output_text: "A laptop is a portable computer.",
          output: []
        });
      }
    });

    await new Promise((resolve) => agentServer.listen(0, "127.0.0.1", resolve));
    const { port } = agentServer.address();
    const agentBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const knowledgeResponse = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "what is a latop?" })
      });
      const knowledge = await knowledgeResponse.json();

      assert.equal(knowledgeResponse.status, 200);
      assert.equal(requestedBody.model, "gpt-5");
      assert.match(JSON.stringify(requestedBody.input), /laptop/i);
      assert.equal(knowledge.action.type, "openai_agent");

      const openResponse = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "open 19 mill" })
      });
      const opened = await openResponse.json();

      assert.equal(openResponse.status, 200);
      assert.equal(opened.action.type, "open_computer_target");
      assert.equal(opened.action.target, "gmail");
      assert.deepEqual(openedTargets, ["https://mail.google.com/"]);
    } finally {
      await new Promise((resolve, reject) => {
        agentServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("reports OpenAI provider failures instead of silently falling back", async () => {
    const agentStoragePath = path.join(tempDir, "agent-failure-prime-db.json");
    const agentServer = createServer({
      apiKey: "test-key",
      storagePath: agentStoragePath,
      openAiApiKey: "fake-openai-key",
      fetchImpl: async () => jsonResponse({ error: { message: "The selected model is not available." } }, 400)
    });

    await new Promise((resolve) => agentServer.listen(0, "127.0.0.1", resolve));
    const { port } = agentServer.address();
    const agentBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${agentBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "What is a laptop?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "ai_model_chat");
      assert.equal(body.action.status, "failed");
      assert.match(body.reply, /selected model is not available/i);
    } finally {
      await new Promise((resolve, reject) => {
        agentServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("can route deep chat to a selected external AI provider", async () => {
    const modelStoragePath = path.join(tempDir, "external-model-prime-db.json");
    let requestedUrl = "";
    let requestedBody = null;
    const modelServer = createServer({
      apiKey: "test-key",
      storagePath: modelStoragePath,
      deepSeekApiKey: "fake-deepseek-key",
      fetchImpl: async (url, options) => {
        requestedUrl = url;
        requestedBody = JSON.parse(options.body);
        assert.equal(options.headers.Authorization, "Bearer fake-deepseek-key");
        return jsonResponse({
          choices: [
            {
              message: {
                content: "DeepSeek is now answering through APEX."
              }
            }
          ]
        });
      }
    });

    await new Promise((resolve) => modelServer.listen(0, "127.0.0.1", resolve));
    const { port } = modelServer.address();
    const modelBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const settingsResponse = await fetch(`${modelBaseUrl}/api/settings`, {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ aiProvider: "deepseek", aiModel: "deepseek-chat" })
      });
      assert.equal(settingsResponse.status, 200);

      const response = await fetch(`${modelBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Analyze transformer attention in two sentences" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(requestedUrl, "https://api.deepseek.com/chat/completions");
      assert.equal(requestedBody.model, "deepseek-chat");
      assert.equal(body.action.type, "ai_model_chat");
      assert.equal(body.action.provider, "deepseek");
      assert.equal(body.reply, "DeepSeek is now answering through APEX.");
    } finally {
      await new Promise((resolve, reject) => {
        modelServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("reports selected AI providers that are not really connected", async () => {
    const modelStoragePath = path.join(tempDir, "missing-model-provider-prime-db.json");
    const modelServer = createServer({
      apiKey: "test-key",
      storagePath: modelStoragePath,
      openAiApiKey: "replace-this-with-your-openai-api-key",
      now: () => testNow
    });

    await new Promise((resolve) => modelServer.listen(0, "127.0.0.1", resolve));
    const { port } = modelServer.address();
    const modelBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const settingsResponse = await fetch(`${modelBaseUrl}/api/settings`);
      const settings = await settingsResponse.json();
      assert.equal(settings.data.availableAiProviders.find((provider) => provider.id === "openai").connected, false);

      const response = await fetch(`${modelBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Analyze transformer attention in two sentences" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "ai_model_chat");
      assert.equal(body.action.status, "needs_connection");
      assert.match(body.reply, /OPENAI_API_KEY/);
    } finally {
      await new Promise((resolve, reject) => {
        modelServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("understands natural language actions", async () => {
    const taskResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Add a task to review the natural language parser" })
    });
    const taskMessage = await taskResponse.json();

    assert.equal(taskResponse.status, 200);
    assert.equal(taskMessage.action.type, "create_task");

    const noteResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Remember that APEX can understand normal sentences" })
    });
    const noteMessage = await noteResponse.json();

    assert.equal(noteResponse.status, 200);
    assert.equal(noteMessage.action.type, "create_note");

    const listResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Show my tasks" })
    });
    const listMessage = await listResponse.json();

    assert.equal(listResponse.status, 200);
    assert.equal(listMessage.action.type, "list_tasks");
    assert.match(listMessage.reply, /review the natural language parser/);

    const statusResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "what is my status?" })
    });
    const statusMessage = await statusResponse.json();

    assert.equal(statusResponse.status, 200);
    assert.equal(statusMessage.action.type, "show_status");

    const modeResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "switch to coding mode" })
    });
    const modeMessage = await modeResponse.json();

    assert.equal(modeResponse.status, 200);
    assert.equal(modeMessage.action.type, "switch_mode");
    assert.equal(modeMessage.action.mode, "coding");
  });

  it("routes forgiving app phrases to approved computer actions", async () => {
    const localOpenedTargets = [];
    const localServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "forgiving-open-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async (target) => {
        localOpenedTargets.push(target);
      }
    });

    await new Promise((resolve) => localServer.listen(0, "127.0.0.1", resolve));
    const { port } = localServer.address();

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Can you bring up Notepad for me?" })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "open_computer_target");
      assert.equal(body.action.target, "notepad");
      assert.equal(localOpenedTargets.length, 1);
    } finally {
      await new Promise((resolve, reject) => {
        localServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("saves natural note phrases without storing the instruction words", async () => {
    const response = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Remember this as a note: The launch checklist should stay short" })
    });
    const body = await response.json();
    const noteResponse = await fetch(`${baseUrl}/api/notes/${body.action.id}`);
    const note = await noteResponse.json();

    assert.equal(response.status, 200);
    assert.equal(body.action.type, "create_note");
    assert.equal(noteResponse.status, 200);
    assert.equal(note.data.content, "The launch checklist should stay short");
  });

  it("executes simple multi-step requests through existing capabilities", async () => {
    const localOpenedTargets = [];
    const localServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "multi-step-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async (target) => {
        localOpenedTargets.push(target);
      }
    });

    await new Promise((resolve) => localServer.listen(0, "127.0.0.1", resolve));
    const { port } = localServer.address();
    const localBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const response = await fetch(`${localBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Open Notepad and create a task to review the launch checklist" })
      });
      const body = await response.json();
      const tasksResponse = await fetch(`${localBaseUrl}/api/tasks`);
      const tasks = await tasksResponse.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "multi_step");
      assert.equal(body.action.status, "completed");
      assert.equal(body.action.steps[0].type, "open_computer_target");
      assert.equal(body.action.steps[1].type, "create_task");
      assert.equal(localOpenedTargets.length, 1);
      assert.match(tasks.data[0].title, /review the launch checklist/i);
    } finally {
      await new Promise((resolve, reject) => {
        localServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("uses pronoun follow-ups to act on the last file search result", async () => {
    const localOpenedTargets = [];
    const localServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "context-followup-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async (target) => {
        localOpenedTargets.push(target);
      }
    });

    await new Promise((resolve) => localServer.listen(0, "127.0.0.1", resolve));
    const { port } = localServer.address();
    const localBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const searchResponse = await fetch(`${localBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Find project files for server.js" })
      });
      const search = await searchResponse.json();
      const matchesResponse = await fetch(`${localBaseUrl}/api/computer/files/search?q=server.js`);
      const matches = await matchesResponse.json();
      const exactIndex = matches.data.findIndex((file) => path.basename(file.path) === "server.js");
      assert.ok(exactIndex >= 0);
      const followResponse = await fetch(`${localBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Yes, that one" })
      });
      const follow = await followResponse.json();

      assert.equal(searchResponse.status, 200);
      assert.equal(search.action.type, "search_project_files");
      assert.equal(followResponse.status, 200);
      assert.equal(follow.action.type, "open_project_file");
      assert.equal(follow.action.resultNumber, exactIndex + 1);
      assert.equal(path.basename(follow.action.path), "server.js");
      assert.equal(localOpenedTargets.length, 1);
      assert.equal(path.basename(localOpenedTargets[0]), "server.js");
    } finally {
      await new Promise((resolve, reject) => {
        localServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("searches saved assistant memory", async () => {
    const noteResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Remember that search should find memory records" })
    });
    const noteMessage = await noteResponse.json();

    assert.equal(noteResponse.status, 200);
    assert.equal(noteMessage.action.type, "create_note");

    const apiSearchResponse = await fetch(`${baseUrl}/api/search?q=memory&type=notes`);
    const apiSearch = await apiSearchResponse.json();

    assert.equal(apiSearchResponse.status, 200);
    assert.equal(apiSearch.count, 1);
    assert.equal(apiSearch.data[0].type, "notes");

    const chatSearchResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Find my notes about memory" })
    });
    const chatSearch = await chatSearchResponse.json();

    assert.equal(chatSearchResponse.status, 200);
    assert.equal(chatSearch.action.type, "search");
    assert.equal(chatSearch.action.scope, "notes");
    assert.match(chatSearch.reply, /memory/);
  });

  it("understands reminder dates and reminder summaries", async () => {
    const scheduledResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Remind me to review APEX tomorrow at 9 AM" })
    });
    const scheduled = await scheduledResponse.json();

    assert.equal(scheduledResponse.status, 200);
    assert.equal(scheduled.action.type, "create_reminder");
    assert.equal(scheduled.action.status, "scheduled");
    assert.match(scheduled.reply, /Created reminder/);

    const todayResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Remind me to stretch today at 8 PM" })
    });
    const today = await todayResponse.json();

    assert.equal(todayResponse.status, 200);
    assert.equal(today.action.status, "scheduled");

    const listTodayResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Show my reminders today" })
    });
    const listToday = await listTodayResponse.json();

    assert.equal(listTodayResponse.status, 200);
    assert.equal(listToday.action.type, "list_today_reminders");
    assert.match(listToday.reply, /stretch/);

    const overdueResponse = await fetch(`${baseUrl}/api/reminders`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Old reminder", dueAt: "2026-09-01T09:00:00.000Z" })
    });

    assert.equal(overdueResponse.status, 201);

    const listOverdueResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Show overdue reminders" })
    });
    const listOverdue = await listOverdueResponse.json();

    assert.equal(listOverdueResponse.status, 200);
    assert.equal(listOverdue.action.type, "list_overdue_reminders");
    assert.match(listOverdue.reply, /Old reminder/);
  });

  it("finds due reminders and marks them notified", async () => {
    const createResponse = await fetch(`${baseUrl}/api/reminders`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Notify me", dueAt: "2026-09-02T11:59:00.000Z" })
    });
    const created = await createResponse.json();

    assert.equal(createResponse.status, 201);

    const dueResponse = await fetch(`${baseUrl}/api/reminders/due`);
    const due = await dueResponse.json();

    assert.equal(dueResponse.status, 200);
    assert.equal(due.data.some((reminder) => reminder.id === created.data.id), true);

    const notifyResponse = await fetch(`${baseUrl}/api/reminders/${created.data.id}/notify`, {
      method: "POST",
      headers: jsonHeaders()
    });
    const notified = await notifyResponse.json();

    assert.equal(notifyResponse.status, 200);
    assert.equal(typeof notified.data.notifiedAt, "string");

    const afterNotifyResponse = await fetch(`${baseUrl}/api/reminders/due`);
    const afterNotify = await afterNotifyResponse.json();

    assert.equal(afterNotify.data.some((reminder) => reminder.id === created.data.id), false);
  });

  it("turns assistant commands into actions and refuses unsafe requests", async () => {
    const taskResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "task: Test assistant endpoint" })
    });
    const taskMessage = await taskResponse.json();

    assert.equal(taskResponse.status, 200);
    assert.equal(taskMessage.action.type, "create_task");

    const unsafeResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "run command delete files" })
    });
    const unsafeMessage = await unsafeResponse.json();

    assert.equal(unsafeResponse.status, 200);
    assert.equal(unsafeMessage.action.status, "refused");
  });

  it("keeps data after the server restarts", async () => {
    const createResponse = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Persist across restart" })
    });
    const created = await createResponse.json();

    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });

    server = createTestServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;

    const getResponse = await fetch(`${baseUrl}/api/tasks/${created.data.id}`);
    const persisted = await getResponse.json();

    assert.equal(getResponse.status, 200);
    assert.equal(persisted.data.title, "Persist across restart");
  });

  it("stores permanent memory in SQLite", async () => {
    const sqlitePath = path.join(tempDir, "apex-test.db");
    const sqliteServer = createServer({
      apiKey: "test-key",
      storagePath: sqlitePath
    });

    await new Promise((resolve) => sqliteServer.listen(0, "127.0.0.1", resolve));
    const { port } = sqliteServer.address();
    const sqliteBaseUrl = `http://127.0.0.1:${port}`;

    const createResponse = await fetch(`${sqliteBaseUrl}/api/knowledge`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        title: "SQLite Memory",
        summary: "APEX stores permanent memory in a local SQLite database."
      })
    });
    const created = await createResponse.json();

    await new Promise((resolve, reject) => {
      sqliteServer.close((error) => (error ? reject(error) : resolve()));
    });

    const restarted = createServer({
      apiKey: "test-key",
      storagePath: sqlitePath
    });
    await new Promise((resolve) => restarted.listen(0, "127.0.0.1", resolve));
    const restartedBaseUrl = `http://127.0.0.1:${restarted.address().port}`;
    const getResponse = await fetch(`${restartedBaseUrl}/api/knowledge/${created.data.id}`);
    const persisted = await getResponse.json();

    assert.equal(createResponse.status, 201);
    assert.equal(fs.existsSync(sqlitePath), true);
    assert.equal(getResponse.status, 200);
    assert.equal(persisted.data.title, "SQLite Memory");

    await new Promise((resolve, reject) => {
      restarted.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it("opens only approved computer targets", async () => {
    const actionsResponse = await fetch(`${baseUrl}/api/computer/actions`);
    const actions = await actionsResponse.json();

    assert.equal(actionsResponse.status, 200);
    assert.equal(actions.data.some((action) => action.key === "readme"), true);

    const deniedResponse = await createConversationFetch({ apiKey: null })(`${baseUrl}/api/computer/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "readme" })
    });

    assert.equal(deniedResponse.status, 401);

    const openResponse = await fetch(`${baseUrl}/api/computer/open`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ target: "readme" })
    });
    const opened = await openResponse.json();

    assert.equal(openResponse.status, 200);
    assert.equal(opened.data.key, "readme");
    assert.equal(openedTargets.length, 1);

    const unknownResponse = await fetch(`${baseUrl}/api/computer/open`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ target: "downloads" })
    });

    assert.equal(unknownResponse.status, 404);
  });

  it("opens approved computer targets from chat", async () => {
    const response = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Open the README" })
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.action.type, "open_computer_target");
    assert.equal(body.action.status, "completed");
    assert.equal(openedTargets.length, 2);
  });

  it("launches approved apps from chat", async () => {
    const response = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Open calculator" })
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.action.type, "open_computer_target");
    assert.equal(body.action.status, "completed");
    assert.equal(body.action.target, "calculator");
    assert.equal(openedTargets.at(-1), "shell:calc");
  });

  it("launches common Windows apps from natural language", async () => {
    const cases = [
      ["Open Google Chrome", "chrome", "windowsApp:chrome.exe"],
      ["Launch Microsoft Edge", "edge", "windowsApp:msedge.exe"],
      ["Start Notepad", "notepad", "shell:notepad"],
      ["Pull up the browser for me", "chrome", "windowsApp:chrome.exe"],
      ["Bring up calculator", "calculator", "shell:calc"],
      ["Open Windows Settings", "settings", "ms-settings:"],
      ["Open Task Manager", "task_manager", "shell:taskmgr"]
    ];

    for (const [message, target, openedTarget] of cases) {
      const response = await fetch(`${baseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "open_computer_target");
      assert.equal(body.action.status, "completed");
      assert.equal(body.action.target, target);
      assert.equal(openedTargets.at(-1), openedTarget);
    }
  });

  it("opens approved communication and social tools from natural language", async () => {
    const cases = [
      ["Open Gmail", "gmail", "https://mail.google.com/"],
      ["Pull up WhatsApp", "whatsapp", "https://web.whatsapp.com/"],
      ["Open Facebook", "facebook", "https://www.facebook.com/"],
      ["Open TikTok", "tiktok", "https://www.tiktok.com/"],
      ["Open Instagram", "instagram", "https://www.instagram.com/"],
      ["Open Google Calendar", "google_calendar", "https://calendar.google.com/"]
    ];

    for (const [message, target, openedTarget] of cases) {
      const response = await fetch(`${baseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message, preferFast: true })
      });
      const body = await response.json();

      assert.equal(response.status, 200);
      assert.equal(body.action.type, "open_computer_target");
      assert.equal(body.action.status, "completed");
      assert.equal(body.action.target, target);
      assert.equal(body.action.router, "command_brain");
      assert.equal(openedTargets.at(-1), openedTarget);
    }
  });

  it("recognizes mail commands and asks for the account bridge", async () => {
    const unreadResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "APEX, check my unread Gmail", preferFast: true })
    });
    const unread = await unreadResponse.json();

    assert.equal(unreadResponse.status, 200);
    assert.equal(unread.action.type, "mail_status");
    assert.equal(unread.action.status, "needs_connection");
    assert.equal(unread.action.provider, "gmail");
    assert.equal(unread.action.mailbox, "unread");
    assert.match(unread.reply, /bridged|connected/i);

    const draftResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Draft an email for me", preferFast: true })
    });
    const draft = await draftResponse.json();

    assert.equal(draftResponse.status, 200);
    assert.equal(draft.action.type, "mail_draft");
    assert.equal(draft.action.status, "needs_input");
  });

  it("summarizes unread Gmail when the local bridge is connected", async () => {
    const gmailCalls = [];
    const gmailServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "gmail-bridge-prime-db.json"),
      openAiApiKey: null,
      gmailAccessToken: "test-gmail-token",
      now: () => testNow,
      fetchImpl: async (url) => {
        gmailCalls.push(url);
        if (url.includes("/messages?")) {
          return jsonResponse({
            messages: [{ id: "msg_1" }, { id: "msg_2" }]
          });
        }
        if (url.includes("/messages/msg_1")) {
          return jsonResponse({
            id: "msg_1",
            threadId: "thr_1",
            labelIds: ["INBOX", "UNREAD"],
            snippet: "First message preview",
            payload: {
              headers: [
                { name: "From", value: "Ada Lovelace <ada@example.com>" },
                { name: "Subject", value: "Project update" },
                { name: "Date", value: "Wed, 2 Sep 2026 10:00:00 +0000" }
              ]
            }
          });
        }
        return jsonResponse({
          id: "msg_2",
          threadId: "thr_2",
          labelIds: ["INBOX", "UNREAD"],
          snippet: "Second message preview",
          payload: {
            headers: [
              { name: "From", value: "Grace Hopper <grace@example.com>" },
              { name: "Subject", value: "Review notes" },
              { name: "Date", value: "Wed, 2 Sep 2026 11:00:00 +0000" }
            ]
          }
        });
      }
    });

    await new Promise((resolve) => gmailServer.listen(0, "127.0.0.1", resolve));
    const { port } = gmailServer.address();

    try {
      const statusResponse = await fetch(`http://127.0.0.1:${port}/api/integrations/gmail/status`, {
        headers: jsonHeaders()
      });
      const status = await statusResponse.json();

      assert.equal(statusResponse.status, 200);
      assert.equal(status.data.connected, true);

      const endpointResponse = await fetch(`http://127.0.0.1:${port}/api/integrations/gmail/messages?mailbox=unread&max=2`, {
        headers: jsonHeaders()
      });
      const endpoint = await endpointResponse.json();

      assert.equal(endpointResponse.status, 200);
      assert.equal(endpoint.count, 2);
      assert.equal(endpoint.data[0].subject, "Project update");

      const assistantResponse = await fetch(`http://127.0.0.1:${port}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "APEX, check my unread Gmail", preferFast: true })
      });
      const assistant = await assistantResponse.json();

      assert.equal(assistantResponse.status, 200);
      assert.equal(assistant.action.type, "mail_status");
      assert.equal(assistant.action.status, "completed");
      assert.equal(assistant.action.count, 2);
      assert.match(assistant.reply, /Project update/i);
      assert.match(assistant.reply, /Ada Lovelace/i);
      assert.equal(gmailCalls.some((url) => url.includes("gmail.googleapis.com")), true);
    } finally {
      await new Promise((resolve, reject) => {
        gmailServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("routes flexible human instructions into safe local actions", async () => {
    const statusResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "APEX, give me a status report", preferFast: true })
    });
    const status = await statusResponse.json();

    assert.equal(statusResponse.status, 200);
    assert.equal(status.action.type, "show_status");
    assert.equal(status.action.router, "command_brain");

    const noteResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "APEX, write this down: test the universal router", preferFast: true })
    });
    const note = await noteResponse.json();

    assert.equal(noteResponse.status, 200);
    assert.equal(note.action.type, "create_note");
    assert.equal(note.action.router, "command_brain");

    const reminderResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Don't forget that I have a meeting tomorrow", preferFast: true })
    });
    const reminder = await reminderResponse.json();

    assert.equal(reminderResponse.status, 200);
    assert.equal(reminder.action.type, "create_reminder");
    assert.equal(reminder.action.router, "command_brain");
    assert.equal(reminder.action.status, "scheduled");

    const fileResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Find the file with server code", preferFast: true })
    });
    const file = await fileResponse.json();

    assert.equal(fileResponse.status, 200);
    assert.equal(file.action.type, "search_project_files");
    assert.equal(file.action.router, "command_brain");
    assert.match(file.reply, /server/i);

    const workResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "What was I working on?", preferFast: true })
    });
    const work = await workResponse.json();

    assert.equal(workResponse.status, 200);
    assert.equal(work.action.type, "search");
    assert.equal(work.action.router, "command_brain");

    const countResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "How many tasks do I have?", preferFast: true })
    });
    const count = await countResponse.json();

    assert.equal(countResponse.status, 200);
    assert.equal(count.action.type, "list_tasks");
    assert.equal(count.action.router, "command_brain");

    const unknownResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "APEX, close every background window" })
    });
    const unknown = await unknownResponse.json();

    assert.equal(unknownResponse.status, 200);
    assert.equal(unknown.action.type, "command_brain");
    assert.equal(unknown.action.status, "needs_skill");
    assert.doesNotMatch(unknown.reply, /saved/i);
  });

  it("uses profile memory for identity and coding setup", async () => {
    const updateResponse = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        preferredTitle: "Chief",
        responseStyle: "brief",
        favoriteVoicePreset: "uk-deep",
        codingSetupTargets: ["vscode", "powershell"],
        routines: [
          {
            name: "work mode",
            targets: ["vscode", "powershell"],
            view: "tasks",
            reply: "Work mode is ready."
          }
        ]
      })
    });

    assert.equal(updateResponse.status, 200);

    const profileResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "show my profile" })
    });
    const profile = await profileResponse.json();

    assert.equal(profileResponse.status, 200);
    assert.match(profile.reply, /Chief/);
    assert.equal(profile.action.type, "show_profile");

    const setupResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "open my coding setup" })
    });
    const setup = await setupResponse.json();

    assert.equal(setupResponse.status, 200);
    assert.equal(setup.action.type, "open_coding_setup");
    assert.deepEqual(openedTargets.slice(-2), ["shell:code", "shell:powershell"]);

    const routineResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "start work mode" })
    });
    const routine = await routineResponse.json();

    assert.equal(routineResponse.status, 200);
    assert.equal(routine.action.type, "run_routine");
    assert.equal(routine.action.routine, "work mode");
    assert.equal(routine.action.view, "tasks");
    assert.deepEqual(openedTargets.slice(-2), ["shell:code", "shell:powershell"]);
  });

  it("updates settings and uses them for safety decisions", async () => {
    const settingsResponse = await fetch(`${baseUrl}/api/settings`);
    const currentSettings = await settingsResponse.json();

    assert.equal(settingsResponse.status, 200);
    assert.equal(currentSettings.data.assistantName, "APEX");
    assert.equal(currentSettings.data.aiProvider, "openai");
    assert.equal(currentSettings.data.aiModel, "gpt-5");
    assert.equal(currentSettings.data.apexBrainEnabled, true);
    assert.equal(currentSettings.data.autoApproveTools, false);
    assert.equal(currentSettings.data.availableAiProviders.some((provider) => provider.id === "deepseek"), true);
    assert.equal(currentSettings.data.availableAiModels.some((model) => model.id === "gpt-5-mini"), true);
    assert.equal(currentSettings.data.availablePluginSlots.some((plugin) => plugin.key === "gmail"), true);
    assert.equal(currentSettings.data.availableComputerActions.every((action) => action.enabled), true);

    const updateResponse = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        assistantName: "APEX Desk",
        userName: "Tester",
        theme: "dark",
        apexBrainEnabled: false,
        assistantMode: "command",
        aiProvider: "openai",
        aiModel: "gpt-5-mini",
        voiceRepliesEnabled: true,
        voiceResponseMode: "short",
        voiceName: "Microsoft Aria",
        voiceLang: "en-GB",
        voiceRate: 1.2,
        voicePitch: 0.9,
        ttsProvider: "kokoro",
        kokoroUrl: "http://127.0.0.1:8880",
        kokoroVoice: "bm_george",
        kokoroSpeed: 1.1,
        wakeChimeEnabled: false,
        quietVoiceCommands: true,
        requireWakeWord: true,
        alwaysListen: true,
        wakeName: "APEX",
        wakeAliases: ["apex", "a pecs"],
        wakeResponseTitle: "Boss",
        addressNames: ["Boss", "Master", "Chief", "Boss"],
        preferredTitle: "Chief",
        responseStyle: "formal",
        favoriteVoicePreset: "uk-deep",
        codingSetupTargets: ["vscode", "powershell"],
        routines: [
          {
            name: "work mode",
            targets: ["vscode", "powershell"],
            view: "tasks",
            reply: "Work mode is ready."
          }
        ],
        remindersEnabled: false,
        pluginSlots: [
          { key: "gmail", status: "connected" },
          { key: "whatsapp", status: "disabled" }
        ],
        allowedComputerActions: ["readme"]
      })
    });
    const updated = await updateResponse.json();

    assert.equal(updateResponse.status, 200);
    assert.equal(updated.data.assistantName, "APEX Desk");
    assert.equal(updated.data.theme, "dark");
    assert.equal(updated.data.apexBrainEnabled, false);
    assert.equal(updated.data.assistantMode, "command");
    assert.equal(updated.data.aiProvider, "openai");
    assert.equal(updated.data.aiModel, "gpt-5-mini");
    assert.equal(updated.data.autoApproveTools, false);
    assert.equal(updated.data.responseStyle, "brief");
    assert.equal(updated.data.voiceRepliesEnabled, true);
    assert.equal(updated.data.voiceResponseMode, "short");
    assert.equal(updated.data.voiceName, "Microsoft Aria");
    assert.equal(updated.data.voiceLang, "en-GB");
    assert.equal(updated.data.voiceRate, 1.2);
    assert.equal(updated.data.voicePitch, 0.9);
    assert.equal(updated.data.ttsProvider, "kokoro");
    assert.equal(updated.data.kokoroUrl, "http://127.0.0.1:8880");
    assert.equal(updated.data.kokoroVoice, "bm_george");
    assert.equal(updated.data.kokoroSpeed, 1.1);
    assert.equal(updated.data.wakeChimeEnabled, false);
    assert.equal(updated.data.quietVoiceCommands, true);
    assert.equal(updated.data.requireWakeWord, true);
    assert.equal(updated.data.alwaysListen, true);
    assert.equal(updated.data.wakeName, "APEX");
    assert.deepEqual(updated.data.wakeAliases, ["apex", "a pecs"]);
    assert.equal(updated.data.wakeResponseTitle, "Boss");
    assert.deepEqual(updated.data.addressNames, ["Boss", "Master", "Chief"]);
    assert.equal(updated.data.preferredTitle, "Chief");
    assert.equal(updated.data.favoriteVoicePreset, "uk-deep");
    assert.deepEqual(updated.data.codingSetupTargets, ["vscode", "powershell"]);
    assert.deepEqual(updated.data.routines[0], {
      name: "work mode",
      targets: ["vscode", "powershell"],
      view: "tasks",
      reply: "Work mode is ready."
    });
    assert.equal(updated.data.availablePluginSlots.find((plugin) => plugin.key === "gmail").status, "connected");
    assert.equal(updated.data.availablePluginSlots.find((plugin) => plugin.key === "whatsapp").status, "disabled");
    assert.equal(updated.data.availableComputerActions.find((action) => action.key === "prime_folder").enabled, false);

    const disabledOpenResponse = await fetch(`${baseUrl}/api/computer/open`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ target: "prime_folder" })
    });
    const disabledOpen = await disabledOpenResponse.json();

    assert.equal(disabledOpenResponse.status, 403);
    assert.equal(disabledOpen.error.code, "computer_target_disabled");

    const dueResponse = await fetch(`${baseUrl}/api/reminders/due`);
    const due = await dueResponse.json();

    assert.equal(dueResponse.status, 200);
    assert.equal(due.count, 0);
  });

  it("proxies Kokoro speech audio", async () => {
    const audioBytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
    let requestedUrl = "";
    let requestedBody = null;
    const speechServer = createServer({
      apiKey: "test-key",
      storagePath: path.join(tempDir, "kokoro-speech-prime-db.json"),
      openAiApiKey: null,
      now: () => testNow,
      fetchImpl: async (url, options) => {
        requestedUrl = url;
        requestedBody = JSON.parse(options.body);
        return new Response(audioBytes, {
          status: 200,
          headers: { "Content-Type": "audio/wav" }
        });
      }
    });

    await new Promise((resolve) => speechServer.listen(0, "127.0.0.1", resolve));
    const { port } = speechServer.address();

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/assistant/speech`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ text: "Hello from APEX." })
      });
      const body = new Uint8Array(await response.arrayBuffer());

      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "audio/wav");
      assert.equal(requestedUrl, "http://127.0.0.1:8880/tts");
      assert.equal(requestedBody.text, "Hello from APEX.");
      assert.equal(requestedBody.voice, "bm_george");
      assert.deepEqual([...body], [...audioBytes]);
    } finally {
      await new Promise((resolve, reject) => {
        speechServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("rejects unsupported Kokoro voices", async () => {
    const response = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ kokoroVoice: "bm_michael" })
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.error.code, "validation_error");
  });

  it("rejects unsupported voice response modes", async () => {
    const response = await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ voiceResponseMode: "always_shout" })
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.error.code, "validation_error");
  });

  it("clears assistant history", async () => {
    const messageResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "hello" })
    });

    assert.equal(messageResponse.status, 200);

    const clearResponse = await fetch(`${baseUrl}/api/assistant/history`, {
      method: "DELETE",
      headers: jsonHeaders()
    });

    assert.equal(clearResponse.status, 204);

    const historyResponse = await fetch(`${baseUrl}/api/assistant/history`);
    const history = await historyResponse.json();

    assert.equal(history.count, 0);
  });

  it("searches files inside the APEX project", async () => {
    const apiResponse = await fetch(`${baseUrl}/api/computer/files/search?q=APEX`);
    const apiSearch = await apiResponse.json();

    assert.equal(apiResponse.status, 200);
    assert.equal(apiSearch.data.some((result) => result.path === "README.md"), true);

    const chatResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Search project files for APEX" })
    });
    const chatSearch = await chatResponse.json();

    assert.equal(chatResponse.status, 200);
    assert.equal(chatSearch.action.type, "search_project_files");
    assert.equal(chatSearch.action.count >= 1, true);
  });

  it("opens safe project files and search results", async () => {
    // Opening source now uses an explicitly approved text editor, never the
    // executable file association. The earlier Settings test revoked Notepad.
    await fetch(`${baseUrl}/api/settings`, {
      method: "PATCH", headers: jsonHeaders(),
      body: JSON.stringify({ allowedComputerActions: ["readme", "notepad"] })
    });
    const openResponse = await fetch(`${baseUrl}/api/computer/files/open`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ path: "src/server.js" })
    });
    const opened = await openResponse.json();

    assert.equal(openResponse.status, 200);
    assert.equal(opened.data.path, path.join("src", "server.js"));

    const blockedResponse = await fetch(`${baseUrl}/api/computer/files/open`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ path: "data/apex.db" })
    });

    assert.equal(blockedResponse.status, 403);

    await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      // A broad filename search can legitimately include compiled programs;
      // this test opens a document, not an arbitrary executable search result.
      body: JSON.stringify({ message: "Search project files for src/server.js" })
    });

    const openResultResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Open result 1" })
    });
    const openResult = await openResultResponse.json();

    assert.equal(openResultResponse.status, 200);
    assert.equal(openResult.action.type, "open_project_file");
    assert.equal(openResult.action.status, "completed");

    const directChatResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Open src/server.js" })
    });
    const directChat = await directChatResponse.json();

    assert.equal(directChatResponse.status, 200);
    assert.equal(directChat.action.type, "open_project_file");
    assert.equal(directChat.action.status, "completed");
  });

  it("manages safe project files", async () => {
    const root = "tmp-zeus-file-skills";
    fs.rmSync(path.resolve(root), { recursive: true, force: true });

    try {
      const folderResponse = await fetch(`${baseUrl}/api/computer/folders/create`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ path: root })
      });
      const folder = await folderResponse.json();

      assert.equal(folderResponse.status, 201);
      assert.equal(folder.data.path, root);

      const fileResponse = await fetch(`${baseUrl}/api/computer/files/create`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ path: `${root}/ideas.txt`, content: "first idea" })
      });
      const file = await fileResponse.json();

      assert.equal(fileResponse.status, 201);
      assert.equal(file.data.path, path.join(root, "ideas.txt"));

      const writeResponse = await fetch(`${baseUrl}/api/computer/files/write`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ path: `${root}/ideas.txt`, content: "updated idea" })
      });
      const written = await writeResponse.json();

      assert.equal(writeResponse.status, 200);
      assert.equal(written.data.bytes, "updated idea".length);

      const renameResponse = await fetch(`${baseUrl}/api/computer/files/rename`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ from: `${root}/ideas.txt`, to: `${root}/archive.txt` })
      });
      const renamed = await renameResponse.json();

      assert.equal(renameResponse.status, 200);
      assert.equal(renamed.data.to, path.join(root, "archive.txt"));

      const listResponse = await fetch(`${baseUrl}/api/computer/files/list?path=${encodeURIComponent(root)}`);
      const listed = await listResponse.json();

      assert.equal(listResponse.status, 200);
      assert.equal(listed.data.some((entry) => entry.name === "archive.txt"), true);

      const blockedResponse = await fetch(`${baseUrl}/api/computer/files/create`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ path: "data/should-not-write.txt", content: "blocked" })
      });

      assert.equal(blockedResponse.status, 403);
    } finally {
      fs.rmSync(path.resolve(root), { recursive: true, force: true });
    }
  });

  it("manages safe project files from chat", async () => {
    const root = "tmp-zeus-chat-files";
    fs.rmSync(path.resolve(root), { recursive: true, force: true });

    try {
      const folderResponse = await fetch(`${baseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: `create folder called ${root}` })
      });
      const folder = await folderResponse.json();

      assert.equal(folderResponse.status, 200);
      assert.equal(folder.action.type, "create_project_folder");

      const fileResponse = await fetch(`${baseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: `write hello zeus to file called ${root}/note.txt` })
      });
      const file = await fileResponse.json();

      assert.equal(fileResponse.status, 200);
      assert.equal(file.action.type, "write_project_file");
      assert.equal(fs.readFileSync(path.resolve(root, "note.txt"), "utf8"), "hello zeus");
    } finally {
      fs.rmSync(path.resolve(root), { recursive: true, force: true });
    }
  });

  it("asks before sensitive project file changes from chat", async () => {
    const sensitivePath = "src/apex-confirm-test.txt";
    fs.rmSync(path.resolve(sensitivePath), { force: true });

    try {
      const writeResponse = await fetch(`${baseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: `write guarded update to file called ${sensitivePath}` })
      });
      const writePrompt = await writeResponse.json();

      assert.equal(writeResponse.status, 200);
      assert.equal(writePrompt.action.type, "write_project_file");
      assert.equal(writePrompt.action.status, "needs_confirmation");
      assert.equal(fs.existsSync(path.resolve(sensitivePath)), false);

      const confirmResponse = await fetch(`${baseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "yes" })
      });
      const confirmed = await confirmResponse.json();

      assert.equal(confirmResponse.status, 200);
      assert.equal(confirmed.action.type, "write_project_file");
      assert.equal(confirmed.action.status, "completed");
      assert.equal(fs.readFileSync(path.resolve(sensitivePath), "utf8"), "guarded update");
    } finally {
      fs.rmSync(path.resolve(sensitivePath), { force: true });
    }
  });

  it("updates remembered computer-action permissions from chat", async () => {
    const permissionStoragePath = path.join(tempDir, "permission-memory-prime-db.json");
    const permissionOpenedTargets = [];
    const permissionServer = createServer({
      apiKey: "test-key",
      storagePath: permissionStoragePath,
      openAiApiKey: null,
      now: () => testNow,
      openTarget: async (target) => {
        permissionOpenedTargets.push(target);
      }
    });

    await new Promise((resolve) => permissionServer.listen(0, "127.0.0.1", resolve));
    const { port } = permissionServer.address();
    const permissionBaseUrl = `http://127.0.0.1:${port}`;

    try {
      const blockResponse = await fetch(`${permissionBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Block opening Chrome" })
      });
      const blocked = await blockResponse.json();

      assert.equal(blockResponse.status, 200);
      assert.equal(blocked.action.type, "permission_update");
      assert.equal(blocked.action.mode, "block");

      const openBlockedResponse = await fetch(`${permissionBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "open chrome" })
      });
      const openBlocked = await openBlockedResponse.json();

      assert.equal(openBlockedResponse.status, 200);
      assert.equal(openBlocked.action.type, "open_computer_target");
      assert.equal(openBlocked.action.status, "refused");

      const allowResponse = await fetch(`${permissionBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "Always allow opening Chrome" })
      });
      const allowed = await allowResponse.json();

      assert.equal(allowResponse.status, 200);
      assert.equal(allowed.action.type, "permission_update");
      assert.equal(allowed.action.mode, "allow");

      const openAllowedResponse = await fetch(`${permissionBaseUrl}/api/assistant/message`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ message: "pull up chrome" })
      });
      const openAllowed = await openAllowedResponse.json();

      assert.equal(openAllowedResponse.status, 200);
      assert.equal(openAllowed.action.type, "open_computer_target");
      assert.equal(openAllowed.action.status, "completed");
      assert.equal(permissionOpenedTargets.at(-1), "windowsApp:chrome.exe");
    } finally {
      await new Promise((resolve, reject) => {
        permissionServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it("manages tasks from chat commands", async () => {
    const createResponse = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Manage this task from chat" })
    });
    const created = await createResponse.json();

    assert.equal(createResponse.status, 201);

    const listResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Show my tasks" })
    });
    const list = await listResponse.json();

    assert.equal(list.action.type, "list_tasks");

    const completeResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Mark task 1 done" })
    });
    const complete = await completeResponse.json();

    assert.equal(complete.action.type, "update_task");
    assert.equal(complete.action.mutation, "complete");

    const completedTaskResponse = await fetch(`${baseUrl}/api/tasks/${created.data.id}`);
    const completedTask = await completedTaskResponse.json();

    assert.equal(completedTask.data.completed, true);

    const completedListResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Show completed tasks" })
    });
    const completedList = await completedListResponse.json();

    assert.equal(completedList.action.type, "list_completed_tasks");

    const reopenResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Reopen task 1" })
    });
    const reopen = await reopenResponse.json();

    assert.equal(reopen.action.type, "update_task");
    assert.equal(reopen.action.mutation, "reopen");

    const deleteResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "Delete task about Manage this task" })
    });
    const deletePrompt = await deleteResponse.json();

    assert.equal(deleteResponse.status, 200);
    assert.equal(deletePrompt.action.type, "delete_task");
    assert.equal(deletePrompt.action.status, "needs_confirmation");

    const confirmDeleteResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "yes" })
    });
    const deleted = await confirmDeleteResponse.json();

    assert.equal(confirmDeleteResponse.status, 200);
    assert.equal(deleted.action.type, "delete_task");
    assert.equal(deleted.action.status, "completed");
  });

  it("asks before clearing destructive collections", async () => {
    const promptResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "clear all notes" })
    });
    const prompt = await promptResponse.json();

    assert.equal(promptResponse.status, 200);
    assert.equal(prompt.action.type, "clear_notes");
    assert.equal(prompt.action.status, "needs_confirmation");

    const cancelResponse = await fetch(`${baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ message: "cancel" })
    });
    const cancelled = await cancelResponse.json();

    assert.equal(cancelResponse.status, 200);
    assert.equal(cancelled.action.type, "clear_notes");
    assert.equal(cancelled.action.status, "cancelled");
  });
});

function createTestServer() {
  return createServer({
    apiKey: "test-key",
    storagePath,
    openAiApiKey: null,
    now: () => testNow,
    openTarget: async (target) => {
      openedTargets.push(target);
    }
  });
}

function jsonHeaders() {
  return {
    "Content-Type": "application/json",
    "X-API-Key": "test-key"
  };
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  };
}
