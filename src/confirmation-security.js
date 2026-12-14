import { createHash, randomUUID } from "node:crypto";

const seals = new WeakMap();
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])]));
  return value;
}
export const confirmationFingerprint = (value) => createHash("sha256").update(JSON.stringify(ordered(value))).digest("hex");
const contents = (pending) => ({ id: pending.id, type: pending.type, summary: pending.summary, data: pending.data,
  canonicalTarget: pending.canonicalTarget, arguments: pending.arguments, authorization: pending.authorization,
  resources: pending.resources, callerContext: pending.callerContext, createdAt: pending.createdAt, expiresAt: pending.expiresAt });

export function bindConfirmation(raw, descriptor, callerContext, now, ttlMs = 120_000) {
  const pending = { ...structuredClone(raw), id: `confirm_${randomUUID()}`, ...structuredClone(descriptor), callerContext,
    createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + ttlMs).toISOString(), status: "pending" };
  pending.fingerprint = confirmationFingerprint(contents(pending));
  seals.set(pending, { fingerprint: pending.fingerprint, callerContext, status: "pending" });
  return pending;
}

export function invalidateConfirmation(pending, status = "invalidated") {
  if (pending) {
    pending.status = status;
    const seal = seals.get(pending);
    if (seal) seal.status = status;
  }
}

export function verifyConfirmation(pending, descriptor, callerContext, now) {
  const seal = pending && seals.get(pending);
  if (!seal || seal.status !== "pending" || pending.status !== "pending") return "inactive_confirmation";
  if (seal.callerContext !== callerContext || pending.callerContext !== callerContext) return "caller_context_mismatch";
  if (pending.fingerprint !== seal.fingerprint || confirmationFingerprint(contents(pending)) !== seal.fingerprint) return "confirmation_changed";
  if (now.getTime() < Date.parse(pending.createdAt) || now.getTime() >= Date.parse(pending.expiresAt)) return "confirmation_expired";
  if (confirmationFingerprint(descriptor) !== confirmationFingerprint({ canonicalTarget: pending.canonicalTarget,
    arguments: pending.arguments, authorization: pending.authorization, resources: pending.resources })) return "action_or_authorization_changed";
  return null;
}

export function consumeConfirmation(pending) {
  const seal = seals.get(pending);
  if (!seal || seal.status !== "pending" || pending.status !== "pending") return false;
  seal.status = "consumed";
  pending.status = "consumed";
  return true;
}
