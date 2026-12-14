import fs from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

const DENY = Object.freeze({ valid: false, autoListenAllowed: false });

export function loadMicrophoneStartupSafety(filePath, fsImpl = fs) {
  try {
    const record = JSON.parse(fsImpl.readFileSync(filePath, "utf8"));
    if (record?.version !== 1 || typeof record.autoListenAllowed !== "boolean") return { ...DENY };
    return { valid: true, autoListenAllowed: record.autoListenAllowed };
  } catch {
    return { ...DENY };
  }
}

export function summarizeMutePersistence(safetyWrite, preferenceWrite) {
  const durableDeny = Boolean(safetyWrite?.ok || safetyWrite?.failClosed ||
    preferenceWrite?.ok || preferenceWrite?.invalidated);
  const persistenceFailed = safetyWrite?.ok !== true || preferenceWrite?.ok !== true;
  return {
    ok: !persistenceFailed,
    durableDeny,
    persistenceFailed,
    startupSafetyPersisted: safetyWrite?.ok === true,
    microphonePreferencePersisted: preferenceWrite?.ok === true
  };
}

export function saveMicrophoneStartupSafety(filePath, autoListenAllowed, fsImpl = fs) {
  if (typeof autoListenAllowed !== "boolean") return { ok: false, failClosed: false };
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  let descriptor;
  try {
    fsImpl.mkdirSync(path.dirname(filePath), { recursive: true });
    descriptor = fsImpl.openSync(temporaryPath, "wx", 0o600);
    fsImpl.writeFileSync(descriptor, JSON.stringify({ version: 1, autoListenAllowed }));
    fsImpl.fsyncSync(descriptor);
    fsImpl.closeSync(descriptor);
    descriptor = undefined;
    fsImpl.renameSync(temporaryPath, filePath);
    return { ok: true, failClosed: autoListenAllowed === false };
  } catch {
    if (descriptor !== undefined) {
      try { fsImpl.closeSync(descriptor); } catch {}
    }
    try { fsImpl.rmSync(temporaryPath, { force: true }); } catch {}

    // On a failed grant, make a best effort to leave a denying record. A partial
    // write becomes malformed and is denied by the loader.
    if (autoListenAllowed === true) {
      const failClosed = persistDenyingRecord(filePath, fsImpl);
      return { ok: false, failClosed };
    }

    return { ok: false, failClosed: persistDenyingRecord(filePath, fsImpl) };
  }
}

function persistDenyingRecord(filePath, fsImpl) {
  try {
    const descriptor = fsImpl.openSync(filePath, "w", 0o600);
    try {
      fsImpl.writeFileSync(descriptor, JSON.stringify({ version: 1, autoListenAllowed: false }));
      fsImpl.fsyncSync(descriptor);
    } finally {
      fsImpl.closeSync(descriptor);
    }
    return true;
  } catch {
    try {
      fsImpl.rmSync(filePath, { force: true });
      return true;
    } catch {
      return false;
    }
  }
}
