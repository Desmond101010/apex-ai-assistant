import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { normalizePlanProposal } from "./plan-proposals.js";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");

const DEFAULT_DATABASE = {
  tasks: [],
  notes: [],
  reminders: [],
  knowledge: [],
  messages: [],
  activity: [],
  proposals: [],
  planner: {
    active: false,
    goal: "",
    domain: "general",
    status: "idle",
    steps: [],
    needs: [],
    updatedAt: null
  },
  settings: {
    assistantName: "APEX",
    userName: "You",
    theme: "dark",
    agentEnabled: true,
    apexBrainEnabled: true,
    memoryEngineEnabled: true,
    memoryImportanceThreshold: 0.62,
    selfLearningEnabled: false,
    selfLearningAutoSave: false,
    selfLearningTopics: ["AI assistants", "Windows automation", "programming", "voice recognition"],
    selfLearningIntervalMinutes: 720,
    lastSelfLearningAt: null,
    assistantMode: "standard",
    aiProvider: "openai",
    aiModel: "gpt-5",
    autoApproveTools: false,
    pluginSlots: [
      { key: "gmail", label: "Gmail", status: "ready" },
      { key: "google_calendar", label: "Google Calendar", status: "ready" },
      { key: "whatsapp", label: "WhatsApp", status: "planned" },
      { key: "instagram", label: "Instagram", status: "planned" },
      { key: "facebook", label: "Facebook", status: "planned" },
      { key: "tiktok", label: "TikTok", status: "planned" }
    ],
    remindersEnabled: true,
    voiceRepliesEnabled: true,
    voiceResponseMode: "full",
    voiceName: "",
    voiceLang: "",
    voiceRate: 1,
    voicePitch: 1,
    voiceShowDetails: false,
    voiceStayOnPage: true,
    voiceOrbSize: 1,
    voiceOrbSensitivity: 1,
    ttsProvider: "system",
    kokoroUrl: "http://127.0.0.1:8880",
    kokoroVoice: "bm_george",
    kokoroSpeed: 1,
    wakeChimeEnabled: true,
    quietVoiceCommands: false,
    requireWakeWord: true,
    alwaysListen: true,
    wakeName: "APEX",
    wakeAliases: ["apex", "a pecs", "a pecks", "apecs", "a pax"],
    wakeResponseTitle: "Boss",
    addressNames: ["Boss", "Master", "Sir"],
    preferredTitle: "Boss",
    responseStyle: "natural",
    favoriteVoicePreset: "uk-deep",
    codingSetupTargets: ["vscode", "powershell", "file_explorer"],
    routines: [
      {
        name: "work mode",
        targets: ["vscode", "powershell", "file_explorer"],
        view: "tasks",
        reply: "Work mode is ready."
      }
    ],
    conversationRules: [],
    allowedComputerActions: [
      "prime_folder",
      "readme",
      "memory_file",
      "chrome",
      "edge",
      "firefox",
      "brave",
      "vscode",
      "powershell",
      "file_explorer",
      "calculator",
      "notepad",
      "settings",
      "task_manager",
      "command_prompt",
      "word",
      "excel",
      "spotify",
      "gmail",
      "facebook",
      "messenger",
      "tiktok",
      "instagram",
      "whatsapp",
      "youtube",
      "x_twitter",
      "linkedin",
      "discord",
      "telegram",
      "outlook",
      "google_calendar"
    ]
  }
};

export function createStorage(filePath = path.resolve("data", "apex.db")) {
  const databasePath = path.resolve(filePath);
  if (path.extname(databasePath).toLowerCase() === ".json") {
    return createJsonStorage(databasePath);
  }

  return createSqliteStorage(databasePath);
}

function createJsonStorage(databasePath) {
  const database = loadJsonDatabase(databasePath);

  return {
    path: databasePath,
    kind: "json",
    data: database,
    save() {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
      fs.writeFileSync(databasePath, `${JSON.stringify(database, null, 2)}\n`, "utf8");
    }
  };
}

function createSqliteStorage(databasePath) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new DatabaseSync(databasePath);
  initializeSqlite(db);
  const database = loadSqliteDatabase(db);

  if (isEmptyDatabase(database)) {
    const legacy = legacyJsonPath(databasePath);
    if (legacy && fs.existsSync(legacy)) {
      const migrated = loadJsonDatabase(legacy);
      saveSqliteDatabase(db, migrated);
      Object.assign(database, migrated);
    }
  }

  return {
    path: databasePath,
    kind: "sqlite",
    data: database,
    save() {
      saveSqliteDatabase(db, database);
    },
    close() {
      db.close();
    }
  };
}

export function createState(storage) {
  return {
    storage,
    tasks: arrayToMap(storage.data.tasks),
    notes: arrayToMap(storage.data.notes),
    reminders: arrayToMap(storage.data.reminders),
    knowledge: arrayToMap(storage.data.knowledge),
    proposals: arrayToMap(normalizeProposals(storage.data.proposals)),
    messages: [...storage.data.messages],
    activity: [...storage.data.activity],
    planner: { ...storage.data.planner, steps: [...storage.data.planner.steps], needs: [...storage.data.planner.needs] },
    pendingConfirmation: null,
    settings: { ...storage.data.settings }
  };
}

export function persistState(state) {
  state.storage.data.tasks = [...state.tasks.values()];
  state.storage.data.notes = [...state.notes.values()];
  state.storage.data.reminders = [...state.reminders.values()];
  state.storage.data.knowledge = [...state.knowledge.values()];
  state.storage.data.proposals = [...state.proposals.values()];
  state.storage.data.messages = state.messages;
  state.storage.data.activity = state.activity;
  state.storage.data.planner = state.planner;
  state.storage.data.settings = state.settings;
  state.storage.save();
}

function loadJsonDatabase(databasePath) {
  if (!fs.existsSync(databasePath)) {
    return structuredClone(DEFAULT_DATABASE);
  }

  const raw = fs.readFileSync(databasePath, "utf8").trim();
  if (!raw) {
    return structuredClone(DEFAULT_DATABASE);
  }

  const parsed = JSON.parse(raw);

  return {
    tasks: normalizeArray(parsed.tasks),
    notes: normalizeArray(parsed.notes),
    reminders: normalizeArray(parsed.reminders),
    knowledge: normalizeArray(parsed.knowledge),
    messages: normalizeArray(parsed.messages),
    activity: normalizeArray(parsed.activity),
    proposals: normalizeProposals(parsed.proposals),
    planner: normalizePlanner(parsed.planner),
    settings: normalizeSettings(parsed.settings)
  };
}

function initializeSqlite(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS records (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT,
      updated_at TEXT,
      PRIMARY KEY (collection, id)
    );
    CREATE INDEX IF NOT EXISTS idx_records_collection_created ON records (collection, created_at);
    CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

function loadSqliteDatabase(db) {
  const database = structuredClone(DEFAULT_DATABASE);
  // Saves insert each collection in conversation order. Existing rowid preserves
  // that order when several turns share the same UTC timestamp, without a migration.
  const rows = db.prepare("SELECT collection, data FROM records ORDER BY created_at ASC, rowid ASC").all();
  for (const row of rows) {
    if (!Object.hasOwn(database, row.collection) || !Array.isArray(database[row.collection])) continue;
    const parsed = parseStoredJson(row.data);
    if (parsed) database[row.collection].push(parsed);
  }

  const stateRows = db.prepare("SELECT key, data FROM app_state").all();
  let hasSettings = false;
  for (const row of stateRows) {
    const parsed = parseStoredJson(row.data);
    if (!parsed) continue;
    if (row.key === "planner") database.planner = normalizePlanner(parsed);
    if (row.key === "settings") {
      database.settings = normalizeSettings(parsed);
      hasSettings = true;
    }
  }
  // Existing records without permission settings are not evidence of a grant.
  if (!hasSettings && (rows.length || stateRows.length)) database.settings.allowedComputerActions = [];

  return {
    tasks: normalizeArray(database.tasks),
    notes: normalizeArray(database.notes),
    reminders: normalizeArray(database.reminders),
    knowledge: normalizeArray(database.knowledge),
    messages: normalizeArray(database.messages),
    activity: normalizeArray(database.activity),
    proposals: normalizeProposals(database.proposals),
    planner: normalizePlanner(database.planner),
    settings: normalizeSettings(database.settings)
  };
}

function saveSqliteDatabase(db, database) {
  const collections = ["tasks", "notes", "reminders", "knowledge", "messages", "activity", "proposals"];
  const insertRecord = db.prepare(
    "INSERT OR REPLACE INTO records (collection, id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
  );
  const insertState = db.prepare(
    "INSERT OR REPLACE INTO app_state (key, data, updated_at) VALUES (?, ?, ?)"
  );
  const now = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE");
  try {
    for (const collection of collections) {
      db.prepare("DELETE FROM records WHERE collection = ?").run(collection);
      for (const record of normalizeArray(database[collection])) {
        if (!record?.id) continue;
        insertRecord.run(
          collection,
          record.id,
          JSON.stringify(record),
          typeof record.createdAt === "string" ? record.createdAt : null,
          typeof record.updatedAt === "string" ? record.updatedAt : null
        );
      }
    }
    insertState.run("planner", JSON.stringify(normalizePlanner(database.planner)), now);
    insertState.run("settings", JSON.stringify(normalizeSettings(database.settings)), now);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function parseStoredJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function isEmptyDatabase(database) {
  return ["tasks", "notes", "reminders", "knowledge", "messages", "activity", "proposals"].every((key) => database[key].length === 0);
}

function legacyJsonPath(databasePath) {
  const sameDirectory = path.join(path.dirname(databasePath), "prime-db.json");
  if (sameDirectory !== databasePath) return sameDirectory;
  return null;
}

function arrayToMap(records) {
  return new Map(records.filter((record) => record && record.id).map((record) => [record.id, record]));
}

function normalizeArray(value) {
  return Array.isArray(value) ? value : [];
}

function normalizeProposals(value) {
  return normalizeArray(value).map(normalizePlanProposal).filter(Boolean);
}

function normalizePlanner(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const fallback = DEFAULT_DATABASE.planner;
  return {
    active: Boolean(source.active),
    goal: typeof source.goal === "string" ? source.goal.trim().slice(0, 240) : fallback.goal,
    domain: typeof source.domain === "string" ? source.domain.trim().toLowerCase().slice(0, 40) : fallback.domain,
    status: ["idle", "planning", "needs_input", "ready", "completed"].includes(source.status) ? source.status : fallback.status,
    steps: normalizePlannerSteps(source.steps ?? fallback.steps),
    needs: normalizeStringArray(source.needs, fallback.needs, 6, 80),
    updatedAt: typeof source.updatedAt === "string" ? source.updatedAt : fallback.updatedAt
  };
}

function normalizePlannerSteps(value) {
  const source = Array.isArray(value) ? value : [];
  return source
    .map((step, index) => {
      if (typeof step === "string") {
        const title = step.trim().slice(0, 120);
        return title ? { id: `step-${index + 1}`, title, status: "pending" } : null;
      }
      if (!step || typeof step !== "object" || Array.isArray(step)) return null;
      const title = typeof step.title === "string" ? step.title.trim().slice(0, 120) : "";
      if (!title) return null;
      return {
        id: typeof step.id === "string" ? step.id.trim().slice(0, 40) : `step-${index + 1}`,
        title,
        status: ["pending", "active", "done"].includes(step.status) ? step.status : "pending"
      };
    })
    .filter(Boolean)
    .slice(0, 8);
}

function normalizeSettings(value) {
  return {
    ...DEFAULT_DATABASE.settings,
    ...(value && typeof value === "object" && !Array.isArray(value) ? value : {}),
    wakeAliases: normalizeStringArray(value?.wakeAliases, DEFAULT_DATABASE.settings.wakeAliases, 16, 32),
    addressNames: normalizeDisplayStringArray(value?.addressNames, DEFAULT_DATABASE.settings.addressNames, 12, 32),
    memoryImportanceThreshold: normalizeMemoryThreshold(value?.memoryImportanceThreshold, DEFAULT_DATABASE.settings.memoryImportanceThreshold),
    selfLearningTopics: normalizeDisplayStringArray(value?.selfLearningTopics, DEFAULT_DATABASE.settings.selfLearningTopics, 12, 80),
    selfLearningIntervalMinutes: normalizeIntervalMinutes(value?.selfLearningIntervalMinutes, DEFAULT_DATABASE.settings.selfLearningIntervalMinutes),
    lastSelfLearningAt: typeof value?.lastSelfLearningAt === "string" ? value.lastSelfLearningAt : DEFAULT_DATABASE.settings.lastSelfLearningAt,
    codingSetupTargets: normalizeStringArray(value?.codingSetupTargets, DEFAULT_DATABASE.settings.codingSetupTargets, 8, 40),
    routines: normalizeRoutines(value?.routines, DEFAULT_DATABASE.settings.routines),
    conversationRules: normalizeConversationRules(value?.conversationRules, DEFAULT_DATABASE.settings.conversationRules),
    pluginSlots: normalizePluginSlots(value?.pluginSlots, DEFAULT_DATABASE.settings.pluginSlots),
    allowedComputerActions: Array.isArray(value?.allowedComputerActions)
      ? [...new Set(value.allowedComputerActions.filter((action) => typeof action === "string"))]
      : []
  };
}

function normalizePluginSlots(value, fallback) {
  const source = Array.isArray(value) ? value : fallback;
  return source
    .map((slot) => {
      if (!slot || typeof slot !== "object" || Array.isArray(slot)) return null;
      const key = typeof slot.key === "string" ? slot.key.trim().toLowerCase().slice(0, 40) : "";
      const label = typeof slot.label === "string" ? slot.label.trim().slice(0, 60) : key;
      const status = ["planned", "ready", "connected", "disabled"].includes(slot.status) ? slot.status : "planned";
      return key ? { key, label, status } : null;
    })
    .filter(Boolean)
    .slice(0, 20);
}

function normalizeStringArray(value, fallback, maxItems, maxLength) {
  const source = Array.isArray(value) ? value : fallback;
  const cleaned = source
    .map((item) => (typeof item === "string" ? item.trim().toLowerCase() : ""))
    .filter(Boolean)
    .map((item) => item.slice(0, maxLength));

  return [...new Set(cleaned)].slice(0, maxItems);
}

function normalizeIntervalMinutes(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(15, Math.min(10_080, Math.round(number)));
}

function normalizeMemoryThreshold(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(0.1, Math.min(1, number));
}

function normalizeDisplayStringArray(value, fallback, maxItems, maxLength) {
  const source = Array.isArray(value) ? value : fallback;
  const cleaned = source
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean)
    .map((item) => item.slice(0, maxLength));
  const seen = new Set();

  return cleaned
    .filter((item) => {
      const key = item.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, maxItems);
}

function normalizeRoutines(value, fallback) {
  const source = Array.isArray(value) ? value : fallback;
  return source
    .map((routine) => {
      if (!routine || typeof routine !== "object" || Array.isArray(routine)) return null;
      const name = typeof routine.name === "string" ? routine.name.trim().toLowerCase().slice(0, 40) : "";
      if (!name) return null;

      return {
        name,
        targets: normalizeStringArray(routine.targets, [], 8, 40),
        view: typeof routine.view === "string" ? routine.view.trim().toLowerCase().slice(0, 20) : "",
        reply: typeof routine.reply === "string" ? routine.reply.trim().slice(0, 120) : ""
      };
    })
    .filter(Boolean)
    .slice(0, 8);
}

function normalizeConversationRules(value, fallback) {
  const source = Array.isArray(value) ? value : fallback;
  const seen = new Set();
  return source
    .map((rule) => {
      if (!rule || typeof rule !== "object" || Array.isArray(rule)) return null;
      const phrase = typeof rule.phrase === "string" ? rule.phrase.trim().slice(0, 80) : "";
      const reply = typeof rule.reply === "string" ? rule.reply.trim().slice(0, 240) : "";
      if (!phrase || !reply) return null;
      const key = phrase.toLowerCase();
      if (seen.has(key)) return null;
      seen.add(key);
      return {
        phrase,
        reply,
        createdAt: typeof rule.createdAt === "string" ? rule.createdAt : new Date().toISOString()
      };
    })
    .filter(Boolean)
    .slice(0, 40);
}
