import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { createFilesystemPolicy } from "../src/filesystem-policy.js";
import { createServer } from "../src/server.js";
import { createConversationFetch } from "../test-support/conversation-client.js";
const fetch = createConversationFetch();
import { createStorage } from "../src/storage.js";

function sandbox(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "apex-fs-policy-"));
  const root = path.join(base, "project");
  const outside = path.join(base, "outside");
  fs.mkdirSync(root); fs.mkdirSync(outside);
  t.after(() => { assert.ok(base.startsWith(path.resolve(os.tmpdir()) + path.sep)); fs.rmSync(base, { recursive: true, force: true }); });
  const policy = createFilesystemPolicy(root, { blockedDirs: ["data", "node_modules"] });
  return { root, outside, policy };
}

for (const value of ["../outside/file.txt", "DATA/file.txt", ".GIT/config", "node_MODULES/a.js", ".aws/config", ".env", ".env.production",
  "file.txt:payload", "folder./file.txt", "folder /file.txt", "NUL.txt", "COM1", "\\\\server\\share\\a.txt", "C:relative.txt", "bad\0file.txt"]) {
  test(`Stage 3.2.2: path policy blocks ${JSON.stringify(value)}`, (t) => {
    assert.equal(sandbox(t).policy.resolve(value).ok, false);
  });
}

test("Stage 3.2.2: normalized paths and new descendants retain canonical containment", (t) => {
  const { root, policy } = sandbox(t);
  fs.mkdirSync(path.join(root, "src"));
  assert.equal(policy.resolve("new/dir/file.txt").absolutePath, path.join(root, "new", "dir", "file.txt"));
  assert.equal(policy.sensitive("scratch/../package.json"), true);
  assert.equal(policy.sensitive(path.join(root, "src", "..", "src", "new.txt")), true);
  assert.equal(policy.sensitive("notes/file.txt"), false);
  assert.equal(policy.resolve(path.join(root + "-sibling", "file.txt")).ok, false);
  assert.equal(policy.resolve(".env.example").ok, true);
});

test("Stage 3.2.2: junctions are blocked for existing and nonexistent descendants", (t) => {
  const { root, outside, policy } = sandbox(t);
  fs.writeFileSync(path.join(outside, "secret.txt"), "Synthetic outside content");
  fs.symlinkSync(outside, path.join(root, "escape"), process.platform === "win32" ? "junction" : "dir");
  for (const value of ["escape", "escape/secret.txt", "escape/new/deeper/file.txt"]) {
    assert.equal(policy.resolve(value).code, "linked_project_path");
  }
  fs.mkdirSync(path.join(root, "inside"));
  fs.symlinkSync(path.join(root, "inside"), path.join(root, "alias"), process.platform === "win32" ? "junction" : "dir");
  assert.equal(policy.resolve("alias/new.txt").ok, false);
});

test("Stage 3.2.2: hard-linked files and changed ancestor links are rejected", (t) => {
  const { root, outside, policy } = sandbox(t);
  fs.writeFileSync(path.join(outside, "external.txt"), "Do not modify");
  fs.linkSync(path.join(outside, "external.txt"), path.join(root, "linked.txt"));
  assert.equal(policy.resolve("linked.txt").ok, false);
  fs.mkdirSync(path.join(root, "changing"));
  assert.equal(policy.resolve("changing/new.txt").ok, true);
  fs.rmdirSync(path.join(root, "changing"));
  fs.symlinkSync(outside, path.join(root, "changing"), process.platform === "win32" ? "junction" : "dir");
  assert.equal(policy.resolve("changing/new.txt").ok, false);
  assert.equal(fs.readFileSync(path.join(outside, "external.txt"), "utf8"), "Do not modify");
});

for (const extension of ["exe", "cmd", "bat", "ps1", "vbs", "hta", "lnk", "url", "msi", "scr", "jar", "desktop"]) {
  test(`Stage 3.2.2: project opening cannot execute .${extension}`, (t) => {
    const { policy } = sandbox(t);
    assert.equal(policy.document(`payload.${extension}`).code, "executable_or_unsupported_file");
  });
}

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(process.cwd(), ".apex-fs-test-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "apex-fs-external-"));
  const storagePath = path.join(outside, "state.json");
  const storage = createStorage(storagePath);
  Object.assign(storage.data.settings, { agentEnabled: false, selfLearningEnabled: false, allowedComputerActions: ["notepad"], autoApproveTools: false });
  storage.save();
  const launches = [];
  const spawnMock = t.mock.method(childProcess, "spawn", () => { throw new Error("Real launches are forbidden"); });
  syncBuiltinESMExports();
  const server = createServer({ storagePath, apiKey: "test-key", openAiApiKey: null, anthropicApiKey: null, deepSeekApiKey: null, localAiBaseUrl: null,
    openTarget: async (target, options) => { launches.push({ target, options }); },
    fetchImpl: async () => { throw new Error("No provider calls allowed"); } });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const name = path.basename(root);
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    spawnMock.mock.restore(); syncBuiltinESMExports();
    assert.equal(path.dirname(root), process.cwd());
    assert.ok(outside.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true });
  });
  const request = async (route, body, method = "POST") => {
    const response = await fetch(base + route, { method, headers: { "Content-Type": "application/json", "x-api-key": "test-key" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  const chat = async (message) => (await request("/api/assistant/message", { message })).body;
  return { root, outside, name, request, chat, launches };
}

test("Stage 3.2.2: REST create, write, list and rename reject an escape junction", async (t) => {
  const f = await fixture(t);
  const victim = path.join(f.outside, "victim.txt");
  fs.writeFileSync(victim, "Unchanged synthetic content");
  fs.symlinkSync(f.outside, path.join(f.root, "escape"), process.platform === "win32" ? "junction" : "dir");
  for (const [route, body] of [
    ["create", { path: `${f.name}/escape/new.txt`, content: "bad" }],
    ["write", { path: `${f.name}/escape/victim.txt`, content: "bad" }],
    ["rename", { from: `${f.name}/escape/victim.txt`, to: `${f.name}/moved.txt` }],
    ["open", { path: `${f.name}/escape/victim.txt` }]
  ]) assert.equal((await f.request(`/api/computer/files/${route}`, body)).status, 403);
  assert.equal((await f.request(`/api/computer/files/list?path=${encodeURIComponent(f.name + "/escape")}`, undefined, "GET")).status, 403);
  assert.equal((await f.request("/api/computer/folders/create", { path: `${f.name}/escape/new` })).status, 403);
  assert.equal(fs.readFileSync(victim, "utf8"), "Unchanged synthetic content");
  assert.equal(fs.existsSync(path.join(f.outside, "new.txt")), false);
  assert.deepEqual(f.launches, []);
});

test("Stage 3.2.2: text documents use the approved editor and executable files remain blocked", async (t) => {
  const f = await fixture(t);
  fs.writeFileSync(path.join(f.root, "example.js"), "// Synthetic text; never execute");
  fs.writeFileSync(path.join(f.root, "payload.cmd"), "Synthetic only");
  assert.equal((await f.request("/api/computer/files/open", { path: `${f.name}/payload.cmd` })).status, 403);
  const opened = await f.request("/api/computer/files/open", { path: `${f.name}/example.js` });
  assert.equal(opened.status, 200);
  assert.deepEqual(f.launches, [{ target: path.join(f.root, "example.js"), options: { document: true } }]);
  await f.chat("Revoke Notepad permission");
  assert.equal((await f.request("/api/computer/files/open", { path: `${f.name}/example.js` })).status, 403);
  assert.equal(f.launches.length, 1);
  const chat = await f.chat(`Open ${f.name}/payload.cmd`);
  assert.notEqual(chat.action.status, "completed");
  assert.equal(f.launches.length, 1);
});

test("Stage 3.2.2: canonical sensitive paths require chat confirmation and REST cannot bypass it", async (t) => {
  const f = await fixture(t);
  const filename = `${f.name}-sensitive.txt`;
  const sensitive = path.join(process.cwd(), "src", filename);
  assert.equal(fs.existsSync(sensitive), false);
  t.after(() => { assert.equal(path.dirname(sensitive), path.join(process.cwd(), "src")); fs.rmSync(sensitive, { force: true }); });
  const alias = `${f.name}/../src/${filename}`;
  assert.equal((await f.request("/api/computer/files/write", { path: alias, content: "Denied", allowSensitive: true })).status, 403);
  assert.equal(fs.existsSync(sensitive), false);
  const pending = await f.chat(`write Synthetic approved text to file called ${alias}`);
  assert.equal(pending.action.status, "needs_confirmation");
  assert.equal(fs.existsSync(sensitive), false);
  assert.equal((await f.chat("confirm")).action.status, "completed");
  assert.equal(fs.readFileSync(sensitive, "utf8"), "Synthetic approved text");
});

test("Stage 3.2.2: safe writes work, renames cannot overwrite or create executables", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.request("/api/computer/files/create", { path: `${f.name}/note.txt`, content: "Before" })).status, 201);
  assert.equal((await f.request("/api/computer/files/write", { path: `${f.name}/note.txt`, content: "After" })).status, 200);
  fs.writeFileSync(path.join(f.root, "existing.txt"), "Keep");
  assert.equal((await f.request("/api/computer/files/rename", { from: `${f.name}/note.txt`, to: `${f.name}/existing.txt` })).status, 409);
  assert.equal((await f.request("/api/computer/files/rename", { from: `${f.name}/note.txt`, to: `${f.name}/payload.cmd` })).status, 403);
  assert.equal(fs.readFileSync(path.join(f.root, "note.txt"), "utf8"), "After");
  assert.equal(fs.readFileSync(path.join(f.root, "existing.txt"), "utf8"), "Keep");
});

test("Stage 3.2.2: a parent replaced between mkdir and write is revalidated", async (t) => {
  const f = await fixture(t);
  const parent = path.join(f.root, "changing");
  const mkdir = fs.promises.mkdir;
  const mock = t.mock.method(fs.promises, "mkdir", async (directory, options) => {
    const result = await mkdir(directory, options);
    if (directory === parent) {
      fs.rmdirSync(parent);
      fs.symlinkSync(f.outside, parent, process.platform === "win32" ? "junction" : "dir");
    }
    return result;
  });
  try {
    const result = await f.request("/api/computer/files/write", { path: `${f.name}/changing/new.txt`, content: "Blocked" });
    assert.equal(result.status, 403);
    assert.equal(fs.existsSync(path.join(f.outside, "new.txt")), false);
  } finally { mock.mock.restore(); }
});
