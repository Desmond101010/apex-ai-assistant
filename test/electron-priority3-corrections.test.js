import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { EventEmitter } from "node:events";
import { createSingleFlightApproval } from "../desktop/approval-gate.js";
import { createExternalLinkAuthorizer } from "../desktop/external-link-authorizer.js";
import { createWindowFocusController, startSingleInstanceApplication } from "../desktop/single-instance.js";
import { listenOnLoopback } from "../desktop/local-api-server.js";
import { loadMicrophonePreferences, saveMicrophonePreferences } from "../desktop/microphone-preferences.js";
import { loadMicrophoneStartupSafety, saveMicrophoneStartupSafety, summarizeMutePersistence } from "../desktop/microphone-startup-safety.js";
import { canAutoStartMicrophone } from "../public/assets/microphone-startup-policy.js";
import { createMediaStreamRegistry, createVoiceCaptureGuard } from "../public/assets/voice-capture-guard.js";

function temporaryPreferencePath(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "apex-mic-pref-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, "microphone-preferences.json");
}

test("native unmute approval is single-flight and only literal approval grants it", async () => {
  let finishPrompt;
  let calls = 0;
  const approve = createSingleFlightApproval(() => {
    calls += 1;
    return new Promise((resolve) => { finishPrompt = resolve; });
  });
  const first = approve();
  const second = approve();
  await Promise.resolve();
  assert.equal(calls, 1);
  finishPrompt(true);
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(await createSingleFlightApproval(async () => "true")(), false);
  let clock = 0;
  let laterPrompts = 0;
  const throttled = createSingleFlightApproval(async () => { laterPrompts += 1; return false; }, { now: () => clock, cooldownMs: 500 });
  assert.equal(await throttled(), false);
  assert.equal(await throttled(), false);
  assert.equal(laterPrompts, 1);
  clock = 501;
  assert.equal(await throttled(), false);
  assert.equal(laterPrompts, 2);
});

test("pending native approval is invalidated when its origin window is retired", async () => {
  let finishPrompt;
  let windowActive = true;
  const approve = createSingleFlightApproval(() => new Promise((resolve) => { finishPrompt = resolve; }), {
    isValid: (context) => windowActive && context.windowId === "window-1"
  });
  const result = approve({ windowId: "window-1" });
  await Promise.resolve();
  approve.invalidate();
  windowActive = false;
  finishPrompt(true);
  assert.equal(await result, false);
  assert.equal(await approve({ windowId: "window-2" }), false);
});

test("replacement windows cannot consume an approval started by the prior window", async () => {
  let finishOldPrompt;
  let oldWindowActive = true;
  const oldGate = createSingleFlightApproval(() => new Promise((resolve) => { finishOldPrompt = resolve; }), {
    isValid: (context) => oldWindowActive && context.windowId === "old"
  });
  const oldResult = oldGate({ windowId: "old" });
  await Promise.resolve();
  oldWindowActive = false;
  oldGate.invalidate();
  let newPromptCount = 0;
  const newGate = createSingleFlightApproval(async (context) => {
    newPromptCount += 1;
    return context.windowId === "new";
  }, { isValid: (context) => context.windowId === "new" });
  finishOldPrompt(true);
  assert.equal(await oldResult, false);
  assert.equal(await newGate({ windowId: "new" }), true);
  assert.equal(newPromptCount, 1);
});

test("approval is rejected when its sender loses authorization before the native prompt resolves", async () => {
  let finishPrompt;
  let authorized = true;
  const approve = createSingleFlightApproval(() => new Promise((resolve) => { finishPrompt = resolve; }), {
    isValid: (context) => authorized && context.senderId === "trusted-main-frame"
  });
  const pending = approve({ senderId: "trusted-main-frame" });
  await Promise.resolve();
  authorized = false;
  finishPrompt(true);
  assert.equal(await pending, false);
});

test("cancelled native approval does not grant microphone access", async () => {
  const approve = createSingleFlightApproval(async () => false);
  assert.equal(await approve({ windowId: "current" }), false);
});

test("primary instance locks before starting the application", () => {
  const order = [];
  const listeners = new Map();
  const app = {
    requestSingleInstanceLock() { order.push("lock"); return true; },
    on(name, callback) { order.push(`on:${name}`); listeners.set(name, callback); },
    quit() { order.push("quit"); }
  };
  const started = startSingleInstanceApplication(app, {
    onSecondInstance() {},
    startPrimary() { order.push("start"); }
  });
  assert.equal(started, true);
  assert.deepEqual(order, ["lock", "on:second-instance", "start"]);
  assert.equal(listeners.has("second-instance"), true);
});

test("secondary instance exits without starting server, window, or microphone setup", () => {
  const order = [];
  const app = {
    requestSingleInstanceLock() { order.push("lock"); return false; },
    on() { order.push("listener"); },
    quit() { order.push("quit"); }
  };
  const started = startSingleInstanceApplication(app, {
    onSecondInstance() {},
    startPrimary() { order.push("server-window-microphone-init"); }
  });
  assert.equal(started, false);
  assert.deepEqual(order, ["lock", "quit"]);
});

test("second-instance focus restores and focuses the existing window", () => {
  const actions = [];
  const window = {
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: () => actions.push("restore"),
    show: () => actions.push("show"),
    focus: () => actions.push("focus")
  };
  const controller = createWindowFocusController(() => window);
  controller.onSecondInstance();
  assert.deepEqual(actions, ["restore", "show", "focus"]);
});

test("second-instance event before window creation defers focus until window is ready", () => {
  const actions = [];
  let window = null;
  const controller = createWindowFocusController(() => window);
  assert.equal(controller.onSecondInstance(), false);
  assert.equal(controller.hasPendingFocus(), true);
  window = {
    isDestroyed: () => false,
    isMinimized: () => false,
    restore: () => actions.push("restore"),
    show: () => actions.push("show"),
    focus: () => actions.push("focus")
  };
  assert.equal(controller.onWindowReady(), true);
  assert.deepEqual(actions, ["show", "focus"]);
  assert.equal(controller.hasPendingFocus(), false);
});

test("desktop local API binds once to loopback on a dynamic port", async (t) => {
  let factoryCalls = 0;
  const started = await listenOnLoopback(() => {
    factoryCalls += 1;
    return http.createServer((_request, response) => response.end("ok"));
  });
  t.after(() => new Promise((resolve) => started.server.close(() => resolve())));
  assert.equal(factoryCalls, 1);
  assert.match(started.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  const response = await fetch(started.url);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok");
});

test("desktop local API startup errors reject and close the failed server", async () => {
  class FailingServer extends EventEmitter {
    closed = false;
    listen() { queueMicrotask(() => this.emit("error", Object.assign(new Error("synthetic failure"), { code: "EACCES" }))); }
    close(callback) { this.closed = true; callback?.(); }
  }
  const server = new FailingServer();
  await assert.rejects(listenOnLoopback(() => server), (error) => error.code === "EACCES");
  assert.equal(server.closed, true);
});

test("renderer startup module graph contains no Node-only imports", async () => {
  const assetRoot = new URL("../public/assets/", import.meta.url);
  const visited = new Set();
  const pending = ["app.js"];
  while (pending.length) {
    const relative = pending.pop();
    if (visited.has(relative)) continue;
    visited.add(relative);
    const source = fs.readFileSync(new URL(relative, assetRoot), "utf8");
    assert.doesNotMatch(source, /from\s+["']node:/, `${relative} must be browser-safe`);
    for (const [, specifier] of source.matchAll(/from\s+["'](\.[^"']+)["']/g)) {
      pending.push(path.posix.normalize(path.posix.join(path.posix.dirname(relative), specifier)));
    }
  }
  const { canAutoStartMicrophone } = await import("../public/assets/microphone-startup-policy.js");
  assert.equal(canAutoStartMicrophone({ alwaysListen: true, consentGranted: true, muted: false,
    startupSafety: { valid: true, autoListenAllowed: true } }), true);
  assert.equal(canAutoStartMicrophone({ alwaysListen: true, consentGranted: true, muted: false,
    startupSafety: { valid: false, autoListenAllowed: true } }), false);
});

test("microphone preferences atomically save and reload a valid consent/mute state", (t) => {
  const filePath = temporaryPreferencePath(t);
  assert.deepEqual(saveMicrophonePreferences(filePath, { consentGranted: true, muted: false }), { ok: true, invalidated: false });
  assert.deepEqual(loadMicrophonePreferences(filePath), { consentGranted: true, muted: false });
});

test("missing and malformed microphone preferences fail closed on restart", (t) => {
  const filePath = temporaryPreferencePath(t);
  assert.deepEqual(loadMicrophonePreferences(filePath), { consentGranted: false, muted: true });
  fs.writeFileSync(filePath, "{broken", "utf8");
  assert.deepEqual(loadMicrophonePreferences(filePath), { consentGranted: false, muted: true });
  fs.writeFileSync(filePath, JSON.stringify({ version: 99, consentGranted: true, muted: false }), "utf8");
  assert.deepEqual(loadMicrophonePreferences(filePath), { consentGranted: false, muted: true });
});

test("failed mute persistence invalidates a stale unmuted record where storage permits", (t) => {
  const filePath = temporaryPreferencePath(t);
  assert.equal(saveMicrophonePreferences(filePath, { consentGranted: true, muted: false }).ok, true);
  const failingFs = Object.create(fs);
  failingFs.renameSync = () => { const error = new Error("simulated replace failure"); error.code = "EACCES"; throw error; };
  const result = saveMicrophonePreferences(filePath, { consentGranted: true, muted: true }, failingFs);
  assert.equal(result.ok, false);
  assert.deepEqual(loadMicrophonePreferences(filePath), { consentGranted: true, muted: true });
});

test("write and permission failures do not report success and attempt fail-closed invalidation", (t) => {
  const filePath = temporaryPreferencePath(t);
  assert.equal(saveMicrophonePreferences(filePath, { consentGranted: true, muted: false }).ok, true);
  const failingFs = Object.create(fs);
  failingFs.openSync = (candidate, flags, mode) => {
    if (candidate === filePath || String(candidate).endsWith(".tmp")) {
      const error = new Error("simulated permission failure"); error.code = "EACCES"; throw error;
    }
    return fs.openSync(candidate, flags, mode);
  };
  const result = saveMicrophonePreferences(filePath, { consentGranted: true, muted: true }, failingFs);
  assert.equal(result.ok, false);
  assert.equal(result.invalidated, true);
  assert.deepEqual(loadMicrophonePreferences(filePath), { consentGranted: false, muted: true });
});

test("interrupted preference writes leave either a valid muted record or no record", (t) => {
  const filePath = temporaryPreferencePath(t);
  assert.equal(saveMicrophonePreferences(filePath, { consentGranted: true, muted: false }).ok, true);
  const interruptedFs = Object.create(fs);
  const realWrite = fs.writeFileSync.bind(fs);
  interruptedFs.writeFileSync = (target, data, options) => {
    if (typeof target === "number") {
      realWrite(target, String(data).slice(0, 8), options);
      const error = new Error("simulated interrupted write"); error.code = "EIO"; throw error;
    }
    return realWrite(target, data, options);
  };
  interruptedFs.renameSync = () => { const error = new Error("simulated interrupted replacement"); error.code = "EIO"; throw error; };
  const result = saveMicrophonePreferences(filePath, { consentGranted: true, muted: true }, interruptedFs);
  assert.equal(result.ok, false);
  const afterRestart = loadMicrophonePreferences(filePath);
  assert.equal(afterRestart.muted, true);
  assert.ok(afterRestart.consentGranted === true || afterRestart.consentGranted === false);
});

test("startup safety defaults fail closed for missing, malformed and inconsistent records", (t) => {
  const filePath = temporaryPreferencePath(t);
  assert.deepEqual(loadMicrophoneStartupSafety(filePath), { valid: false, autoListenAllowed: false });
  fs.writeFileSync(filePath, "{broken", "utf8");
  assert.deepEqual(loadMicrophoneStartupSafety(filePath), { valid: false, autoListenAllowed: false });
  fs.writeFileSync(filePath, JSON.stringify({ version: 1, autoListenAllowed: "yes" }), "utf8");
  assert.deepEqual(loadMicrophoneStartupSafety(filePath), { valid: false, autoListenAllowed: false });
  fs.writeFileSync(filePath, JSON.stringify({ version: 2, autoListenAllowed: true }), "utf8");
  assert.deepEqual(loadMicrophoneStartupSafety(filePath), { valid: false, autoListenAllowed: false });
});

test("unreadable startup safety storage fails closed", (t) => {
  const filePath = temporaryPreferencePath(t);
  const inaccessibleFs = Object.create(fs);
  inaccessibleFs.readFileSync = () => { const error = new Error("permission denied"); error.code = "EACCES"; throw error; };
  assert.deepEqual(loadMicrophoneStartupSafety(filePath, inaccessibleFs), { valid: false, autoListenAllowed: false });
});

test("stale unmuted preferences never auto-start without an explicitly valid safety grant", () => {
  const stalePreferences = { consentGranted: true, muted: false };
  const settings = { alwaysListen: true };
  for (const startupSafety of [
    undefined,
    { valid: false, autoListenAllowed: false },
    { valid: true, autoListenAllowed: false },
    { valid: false, autoListenAllowed: true }
  ]) {
    assert.equal(canAutoStartMicrophone({
      alwaysListen: settings.alwaysListen,
      consentGranted: stalePreferences.consentGranted,
      muted: stalePreferences.muted,
      startupSafety
    }), false);
  }
  assert.equal(canAutoStartMicrophone({ alwaysListen: true, consentGranted: true, muted: false,
    startupSafety: { valid: true, autoListenAllowed: true } }), true);
  assert.equal(canAutoStartMicrophone({ alwaysListen: true, consentGranted: true, muted: true,
    startupSafety: { valid: true, autoListenAllowed: true } }), false);
});

test("safety denial blocks auto-start even when microphone and settings stores retain stale enabled values", (t) => {
  const filePath = temporaryPreferencePath(t);
  assert.equal(saveMicrophoneStartupSafety(filePath, true).ok, true);
  const deniedWriteFs = Object.create(fs);
  deniedWriteFs.renameSync = () => { const error = new Error("write denied"); error.code = "EACCES"; throw error; };
  const denial = saveMicrophoneStartupSafety(filePath, false, deniedWriteFs);
  assert.equal(denial.ok, false);
  assert.equal(denial.failClosed, true);
  const startupSafety = loadMicrophoneStartupSafety(filePath);
  assert.deepEqual(startupSafety, { valid: true, autoListenAllowed: false });
  assert.equal(canAutoStartMicrophone({ alwaysListen: true, consentGranted: true, muted: false, startupSafety }), false);
});

test("startup safety temporary-write failure leaves denial or a missing fail-closed record", (t) => {
  const filePath = temporaryPreferencePath(t);
  assert.equal(saveMicrophoneStartupSafety(filePath, true).ok, true);
  const failedWriteFs = Object.create(fs);
  failedWriteFs.writeFileSync = (target, ...args) => {
    if (typeof target === "number") throw new Error("simulated temporary write failure");
    return fs.writeFileSync(target, ...args);
  };
  const result = saveMicrophoneStartupSafety(filePath, false, failedWriteFs);
  assert.equal(result.ok, false);
  assert.equal(result.failClosed, true);
  assert.equal(loadMicrophoneStartupSafety(filePath).autoListenAllowed, false);
});

test("if preference and settings writes fail, a durable safety denial blocks stale auto-listen state", (t) => {
  const preferencesPath = temporaryPreferencePath(t);
  const safetyPath = path.join(path.dirname(preferencesPath), "startup-safety.json");
  assert.equal(saveMicrophonePreferences(preferencesPath, { consentGranted: true, muted: false }).ok, true);
  assert.equal(saveMicrophoneStartupSafety(safetyPath, true).ok, true);
  const unavailableFs = Object.create(fs);
  unavailableFs.openSync = () => { const error = new Error("storage unavailable"); error.code = "EIO"; throw error; };
  unavailableFs.renameSync = () => { const error = new Error("storage unavailable"); error.code = "EIO"; throw error; };
  unavailableFs.rmSync = () => { const error = new Error("storage unavailable"); error.code = "EIO"; throw error; };
  const preferenceResult = saveMicrophonePreferences(preferencesPath, { consentGranted: true, muted: true }, unavailableFs);
  let settingsWriteSucceeded = false;
  try { throw new Error("settings store unavailable"); } catch { settingsWriteSucceeded = false; }
  const safetyResult = saveMicrophoneStartupSafety(safetyPath, false);
  assert.equal(preferenceResult.ok, false);
  assert.equal(preferenceResult.invalidated, false);
  assert.equal(settingsWriteSucceeded, false);
  assert.equal(safetyResult.ok, true);
  assert.deepEqual(loadMicrophonePreferences(preferencesPath), { consentGranted: true, muted: false });
  assert.equal(canAutoStartMicrophone({ alwaysListen: true,
    ...loadMicrophonePreferences(preferencesPath), startupSafety: loadMicrophoneStartupSafety(safetyPath) }), false);
});

test("successful mute persists startup denial and a fresh explicit grant can restore auto-start", (t) => {
  const filePath = temporaryPreferencePath(t);
  assert.deepEqual(saveMicrophoneStartupSafety(filePath, true), { ok: true, failClosed: false });
  assert.equal(loadMicrophoneStartupSafety(filePath).autoListenAllowed, true);
  assert.deepEqual(saveMicrophoneStartupSafety(filePath, false), { ok: true, failClosed: true });
  assert.deepEqual(loadMicrophoneStartupSafety(filePath), { valid: true, autoListenAllowed: false });
  assert.deepEqual(saveMicrophoneStartupSafety(filePath, true), { ok: true, failClosed: false });
  assert.deepEqual(loadMicrophoneStartupSafety(filePath), { valid: true, autoListenAllowed: true });
});

test("unavailable startup safety storage does not report a durable grant or denial", (t) => {
  const filePath = temporaryPreferencePath(t);
  const inaccessibleFs = Object.create(fs);
  inaccessibleFs.mkdirSync = () => { const error = new Error("permission denied"); error.code = "EACCES"; throw error; };
  inaccessibleFs.openSync = () => { const error = new Error("permission denied"); error.code = "EACCES"; throw error; };
  inaccessibleFs.rmSync = () => { const error = new Error("permission denied"); error.code = "EACCES"; throw error; };
  assert.deepEqual(saveMicrophoneStartupSafety(filePath, false, inaccessibleFs), { ok: false, failClosed: false });
  assert.deepEqual(saveMicrophoneStartupSafety(filePath, true, inaccessibleFs), { ok: false, failClosed: false });
});

test("mute persistence reports failure even when one store durably denies startup", () => {
  assert.deepEqual(summarizeMutePersistence(
    { ok: false, failClosed: true },
    { ok: false, invalidated: true }
  ), { ok: false, durableDeny: true, persistenceFailed: true,
    startupSafetyPersisted: false, microphonePreferencePersisted: false });
  assert.deepEqual(summarizeMutePersistence(
    { ok: false, failClosed: false },
    { ok: false, invalidated: false }
  ), { ok: false, durableDeny: false, persistenceFailed: true,
    startupSafetyPersisted: false, microphonePreferencePersisted: false });
  assert.deepEqual(summarizeMutePersistence(
    { ok: true, failClosed: true },
    { ok: true, invalidated: false }
  ), { ok: true, durableDeny: true, persistenceFailed: false,
    startupSafetyPersisted: true, microphonePreferencePersisted: true });
});

test("external HTTP(S) links open only after native approval; unsafe URLs and prompt spam are rejected", async () => {
  let now = 1000;
  let promptCalls = 0;
  const opened = [];
  let finishPrompt;
  const authorize = createExternalLinkAuthorizer({
    now: () => now,
    cooldownMs: 500,
    confirm: () => {
      promptCalls += 1;
      return new Promise((resolve) => { finishPrompt = resolve; });
    },
    openExternal: async (url) => opened.push(url)
  });
  const pending = authorize("https://example.test/path");
  await Promise.resolve();
  assert.equal(await authorize("https://attacker.test/"), false);
  assert.equal(await authorize("javascript:alert(1)"), false);
  assert.equal(promptCalls, 1);
  finishPrompt(false);
  assert.equal(await pending, false);
  assert.deepEqual(opened, []);
  now += 501;
  const approved = authorize("https://example.test/path");
  await Promise.resolve();
  finishPrompt(true);
  assert.equal(await approved, true);
  assert.deepEqual(opened, ["https://example.test/path"]);
});

test("external-link approval cannot open after its originating window is destroyed", async () => {
  let finishPrompt;
  let windowActive = true;
  const opened = [];
  const authorize = createExternalLinkAuthorizer({
    confirm: () => new Promise((resolve) => { finishPrompt = resolve; }),
    openExternal: async (url) => opened.push(url),
    isValid: (context) => windowActive && context.windowId === "window-1"
  });
  const pending = authorize("https://example.test", { windowId: "window-1" });
  await Promise.resolve();
  authorize.invalidate();
  windowActive = false;
  finishPrompt(true);
  assert.equal(await pending, false);
  assert.deepEqual(opened, []);
  assert.equal(await authorize("https://example.test", { windowId: "window-2" }), false);
});

test("voice capture invalidation aborts pending requests and rejects stale generations", () => {
  const guard = createVoiceCaptureGuard();
  const generation = guard.activate();
  const controller = new AbortController();
  guard.track(controller);
  assert.equal(guard.isCurrent(generation), true);
  guard.invalidate();
  assert.equal(controller.signal.aborted, true);
  assert.equal(guard.isCurrent(generation), false);
  assert.equal(guard.isCurrent(guard.snapshot()), false);
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function fakeStream(name) {
  const track = { stopped: false, stop() { this.stopped = true; } };
  return { name, active: true, track, getTracks: () => [track] };
}

test("stream ownership: mute, newer request resolves first, stale request resolves last", async () => {
  const registry = createMediaStreamRegistry();
  let generation = 1;
  let muted = false;
  const current = (token) => !muted && token === generation;
  const a = deferred();
  const b = deferred();
  const requestA = registry.acquire(1, current, () => a.promise);
  muted = true;
  generation += 1;
  registry.stopAll();
  muted = false;
  const requestB = registry.acquire(generation, current, () => b.promise);
  const streamB = fakeStream("B");
  b.resolve(streamB);
  assert.equal(await requestB, streamB);
  const streamA = fakeStream("A");
  a.resolve(streamA);
  await assert.rejects(requestA, /stale/i);
  assert.equal(streamA.track.stopped, true);
  assert.equal(registry.getActive(generation), streamB);
  registry.stopAll();
  assert.equal(streamB.track.stopped, true);
  assert.equal(registry.getActive(generation), null);
});

test("stream ownership: stale request resolves first and current request resolves last", async () => {
  const registry = createMediaStreamRegistry();
  let generation = 10;
  let muted = false;
  const current = (token) => !muted && token === generation;
  const a = deferred();
  const b = deferred();
  const requestA = registry.acquire(generation, current, () => a.promise);
  generation += 1;
  const requestB = registry.acquire(generation, current, () => b.promise);
  const streamA = fakeStream("A");
  a.resolve(streamA);
  await assert.rejects(requestA, /stale/i);
  assert.equal(streamA.track.stopped, true);
  assert.equal(registry.getActive(generation), null);
  const streamB = fakeStream("B");
  b.resolve(streamB);
  assert.equal(await requestB, streamB);
  assert.equal(registry.getActive(generation), streamB);
  registry.stopAll();
  assert.equal(streamB.track.stopped, true);
});

test("stream ownership: repeated mute/unmute cycles stop every late acquisition", async () => {
  const registry = createMediaStreamRegistry();
  let generation = 0;
  let muted = true;
  const current = (token) => !muted && token === generation;
  const requests = [];
  const streams = [];
  for (let cycle = 0; cycle < 4; cycle += 1) {
    muted = false;
    generation += 1;
    const pending = deferred();
    const token = generation;
    requests.push(registry.acquire(token, current, () => pending.promise));
    muted = true;
    generation += 1;
    registry.stopAll();
    const stream = fakeStream(`cycle-${cycle}`);
    streams.push(stream);
    pending.resolve(stream);
    await assert.rejects(requests.at(-1), /stale/i);
    assert.equal(stream.track.stopped, true);
    assert.equal(registry.getActive(generation), null);
  }
  assert.ok(streams.every((stream) => stream.track.stopped));
});

test("stream ownership: duplicate acquisition in one generation shares one active capture", async () => {
  const registry = createMediaStreamRegistry();
  const pending = deferred();
  let calls = 0;
  const getUserMedia = () => { calls += 1; return pending.promise; };
  const first = registry.acquire(1, (token) => token === 1, getUserMedia);
  const second = registry.acquire(1, (token) => token === 1, getUserMedia);
  assert.equal(calls, 0);
  const stream = fakeStream("shared");
  pending.resolve(stream);
  assert.deepEqual(await Promise.all([first, second]), [stream, stream]);
  assert.equal(calls, 1);
  assert.equal(registry.getActive(1), stream);
  registry.stopAll();
  assert.equal(stream.track.stopped, true);
});

test("Electron integration wires native unmute approval and external-link confirmation in the main process", () => {
  const main = fs.readFileSync(new URL("../desktop/main.js", import.meta.url), "utf8");
  const preload = fs.readFileSync(new URL("../desktop/preload.cjs", import.meta.url), "utf8");
  const renderer = fs.readFileSync(new URL("../public/assets/app.js", import.meta.url), "utf8");
  const singleInstance = fs.readFileSync(new URL("../desktop/single-instance.js", import.meta.url), "utf8");
  assert.ok(main.indexOf("startSingleInstanceApplication(app,") < main.indexOf("let microphonePreferences"));
  assert.match(main, /startPrimary: \(\) => \{ void app\.whenReady\(\)\.then\(ensurePrimeWindow\)\.catch\(reportStartupFailure\); \}/);
  assert.match(main, /const apiKey = configuredApiKey \?\? randomBytes\(32\)\.toString\("hex"\)/);
  assert.match(main, /createServer\(\{ apiKey \}\)/);
  assert.match(main, /dialog\.showErrorBox\("APEX could not start"/);
  assert.match(main, /serverStartPromise/);
  assert.match(main, /closeLoopbackServer\(activeServer, reportLocalServerError\)/);
  assert.match(main, /focusController\.onWindowReady\(\)/);
  assert.match(main, /if \(isPrimaryInstance\) \{/);
  assert.match(singleInstance, /app\.requestSingleInstanceLock\(\)/);
  assert.match(singleInstance, /app\.quit\(\)/);
  assert.match(singleInstance, /window\.restore\(\)/);
  assert.match(main, /windowApprovalGates\?\.unmute\(context\)/);
  assert.match(main, /createdWindow\.once\("closed"/);
  assert.match(main, /createdWindow\.webContents\.once\("destroyed"/);
  assert.match(main, /isApprovalContextActive\(context\)/);
  assert.match(main, /externalLinkApproval\.authorize\.invalidate\(\)/);
  assert.match(main, /saveMicrophoneStartupSafety\(microphoneStartupSafetyPath\(\), autoListenAllowed\)/);
  assert.match(main, /if \(!saveMicrophonePreferences\(microphonePreferencesPath\(\), candidate\)\.ok\)/);
  assert.match(main, /void authorizeExternalLink\(url, \{ window, lifecycle \}\);\s*return \{ action: "deny" \};/);
  assert.doesNotMatch(preload, /ipcRenderer\.send\s*[,\(]|exposeInMainWorld\([^\n]*ipcRenderer/);
  assert.match(renderer, /voiceCaptureGuard\.invalidate\(\)/);
  assert.match(renderer, /canAutoStartMicrophone\(/);
  assert.match(renderer, /failedStores\.push\("startup safety"\)/);
  assert.match(renderer, /microphoneStreams\.stopAll\(\)/);
  assert.match(renderer, /saveSettings\(\{ alwaysListen: false \}\)/);
  assert.match(renderer, /Metrics request failed/);
  assert.match(renderer, /HTTP \$\{status\} · \$\{code\}/);
  assert.match(renderer, /credentials: "same-origin"/);
  assert.match(renderer, /signal: controller\.signal/);
  assert.match(renderer, /processVoiceText\(text, captureGeneration\)/);
});
