import test from "node:test";
import assert from "node:assert/strict";
import {
  isAllowedMicrophoneCheck,
  isAllowedMicrophoneRequest,
  isTrustedApexFrame,
  isTrustedApexOrigin,
  safeExternalUrl,
  shouldAllowNavigation
} from "../desktop/security-policy.js";

const serverUrl = "http://127.0.0.1:43127";

function fixture() {
  const frame = { url: serverUrl };
  const webContents = { mainFrame: frame };
  return { frame, webContents, mainWebContents: webContents, serverUrl };
}

test("trusted origin and IPC frame require the exact APEX loopback origin and main frame", () => {
  const context = fixture();
  assert.equal(isTrustedApexOrigin(`${serverUrl}/`, serverUrl), true);
  assert.equal(isTrustedApexOrigin("http://127.0.0.1:43128", serverUrl), false);
  assert.equal(isTrustedApexOrigin("http://localhost:43127", serverUrl), false);
  assert.equal(isTrustedApexOrigin("https://127.0.0.1:43127", serverUrl), false);
  assert.equal(isTrustedApexFrame(context), true);
  assert.equal(isTrustedApexFrame({ ...context, frame: { url: serverUrl } }), false);
  assert.equal(isTrustedApexFrame({ ...context, webContents: {} }), false);
  assert.equal(isTrustedApexFrame({ ...context, frame: { url: "https://evil.example" } }), false);
});

test("microphone permission request requires explicit consent and an unmuted audio-only main frame", () => {
  const context = fixture();
  const request = {
    ...context,
    permission: "media",
    details: { isMainFrame: true, mediaTypes: ["audio"], requestingUrl: serverUrl },
    consentGranted: true,
    muted: false,
    startupSafe: true
  };
  assert.equal(isAllowedMicrophoneRequest(request), true);
  for (const changes of [
    { consentGranted: false },
    { muted: true },
    { startupSafe: false },
    { permission: "camera" },
    { details: { ...request.details, isMainFrame: false } },
    { details: { ...request.details, mediaTypes: ["video"] } },
    { details: { ...request.details, mediaTypes: ["audio", "video"] } },
    { details: { ...request.details, requestingUrl: "http://127.0.0.1:43128" } },
    { webContents: {} },
    { details: { isMainFrame: true, mediaTypes: ["audio"] } }
  ]) {
    assert.equal(isAllowedMicrophoneRequest({ ...request, ...changes }), false);
  }
});

test("microphone permission checks require trusted main-frame audio and current consent state", () => {
  const context = fixture();
  const check = {
    ...context,
    permission: "media",
    requestingOrigin: serverUrl,
    details: { isMainFrame: true, mediaType: "audio", requestingUrl: serverUrl },
    consentGranted: true,
    muted: false,
    startupSafe: true
  };
  assert.equal(isAllowedMicrophoneCheck(check), true);
  assert.equal(isAllowedMicrophoneCheck({ ...check, muted: true }), false);
  assert.equal(isAllowedMicrophoneCheck({ ...check, startupSafe: false }), false);
  assert.equal(isAllowedMicrophoneCheck({ ...check, consentGranted: false }), false);
  assert.equal(isAllowedMicrophoneCheck({ ...check, details: { ...check.details, mediaType: "video" } }), false);
  assert.equal(isAllowedMicrophoneCheck({ ...check, details: { ...check.details, isMainFrame: false } }), false);
  assert.equal(isAllowedMicrophoneCheck({ ...check, requestingOrigin: "http://127.0.0.1:43128" }), false);
  assert.equal(isAllowedMicrophoneCheck({ ...check, webContents: {} }), false);
});

test("navigation stays inside the APEX origin and external windows accept only HTTP(S)", () => {
  assert.equal(shouldAllowNavigation(`${serverUrl}/settings`, serverUrl), true);
  assert.equal(shouldAllowNavigation("http://127.0.0.1:43128", serverUrl), false);
  assert.equal(shouldAllowNavigation("https://example.com", serverUrl), false);
  assert.equal(safeExternalUrl("https://example.com/path"), "https://example.com/path");
  assert.equal(safeExternalUrl("http://example.com"), "http://example.com/");
  assert.equal(safeExternalUrl("javascript:alert(1)"), null);
  assert.equal(safeExternalUrl("file:///etc/passwd"), null);
  assert.equal(safeExternalUrl("not a URL"), null);
});
