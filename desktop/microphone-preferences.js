import fs from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

export function loadMicrophonePreferences(filePath, fsImpl = fs) {
  try {
    const parsed = JSON.parse(fsImpl.readFileSync(filePath, "utf8"));
    if ((parsed?.version !== undefined && parsed.version !== 1) ||
        typeof parsed?.consentGranted !== "boolean" || typeof parsed?.muted !== "boolean") {
      return { consentGranted: false, muted: true };
    }
    return { consentGranted: parsed.consentGranted, muted: parsed.muted };
  } catch {
    return { consentGranted: false, muted: true };
  }
}

export function saveMicrophonePreferences(filePath, preferences, fsImpl = fs) {
  const directory = path.dirname(filePath);
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  let descriptor;
  try {
    fsImpl.mkdirSync(directory, { recursive: true });
    descriptor = fsImpl.openSync(temporaryPath, "wx", 0o600);
    fsImpl.writeFileSync(descriptor, JSON.stringify({
      version: 1,
      consentGranted: preferences.consentGranted === true,
      muted: preferences.muted !== false
    }));
    fsImpl.fsyncSync(descriptor);
    fsImpl.closeSync(descriptor);
    descriptor = undefined;
    fsImpl.renameSync(temporaryPath, filePath);
    return { ok: true, invalidated: false };
  } catch {
    if (descriptor !== undefined) {
      try { fsImpl.closeSync(descriptor); } catch {}
    }
    try { fsImpl.rmSync(temporaryPath, { force: true }); } catch {}
    let invalidated = false;
    const failClosedPreferences = {
      consentGranted: preferences.consentGranted === true && preferences.muted !== false,
      muted: true
    };
    // If replacement failed but the old file remains writable, persist the safe
    // state in place. A crash mid-write leaves malformed JSON, which fails closed.
    try {
      const fallbackDescriptor = fsImpl.openSync(filePath, "w", 0o600);
      try {
        fsImpl.writeFileSync(fallbackDescriptor, JSON.stringify({
          version: 1,
          consentGranted: failClosedPreferences.consentGranted,
          muted: true
        }));
        fsImpl.fsyncSync(fallbackDescriptor);
        invalidated = true;
      } finally {
        fsImpl.closeSync(fallbackDescriptor);
      }
    } catch {}
    if (!invalidated) {
      try {
        fsImpl.rmSync(filePath, { force: true });
        invalidated = true;
      } catch {}
    }
    return { ok: false, invalidated };
  }
}
