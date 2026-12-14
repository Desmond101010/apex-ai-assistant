import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../src/server.js";
import { fetchDueReminders, markReminderNotified } from "./reminder-api.js";
import { createSingleFlightApproval } from "./approval-gate.js";
import { createExternalLinkAuthorizer } from "./external-link-authorizer.js";
import { loadMicrophonePreferences as readMicrophonePreferences, saveMicrophonePreferences } from "./microphone-preferences.js";
import { loadMicrophoneStartupSafety, saveMicrophoneStartupSafety, summarizeMutePersistence } from "./microphone-startup-safety.js";
import { createWindowFocusController, startSingleInstanceApplication } from "./single-instance.js";
import { closeLoopbackServer, listenOnLoopback } from "./local-api-server.js";
import { isAllowedMicrophoneCheck, isAllowedMicrophoneRequest, isTrustedApexFrame, shouldAllowNavigation } from "./security-policy.js";

const require = createRequire(import.meta.url);
const { app, BrowserWindow, Notification, ipcMain, session, dialog, shell } = require("electron");

let mainWindow;
const focusController = createWindowFocusController(() => mainWindow);
const isPrimaryInstance = startSingleInstanceApplication(app, {
  onSecondInstance: focusController.onSecondInstance,
  startPrimary: () => { void app.whenReady().then(ensurePrimeWindow).catch(reportStartupFailure); }
});

let server;
let serverUrl;
let reminderTimer;
let microphonePreferences = { consentGranted: false, muted: true };
let microphoneStartupSafety = { valid: false, autoListenAllowed: false };
let microphoneStateRevision = 0;
let windowApprovalGates = null;
let externalLinkApproval = null;
let currentWindowLifecycle = null;
let windowCreationPromise = null;
let serverStartPromise = null;
const configuredApiKey = typeof process.env.API_KEY === "string" && process.env.API_KEY.trim()
  ? process.env.API_KEY
  : null;
// Desktop-only credential: generated in the main process, retained there, and
// used to mint the renderer's HttpOnly same-origin session.
const apiKey = configuredApiKey ?? randomBytes(32).toString("hex");

function ensurePrimeWindow() {
  if (windowCreationPromise) return windowCreationPromise;
  windowCreationPromise = createPrimeWindow().catch((error) => {
    stopPrimeServer();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
    mainWindow = null;
    reportStartupFailure(error);
    return null;
  }).finally(() => { windowCreationPromise = null; });
  return windowCreationPromise;
}

function reportStartupFailure(error) {
  const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(error.code)
    ? error.code
    : "STARTUP_FAILED";
  console.error("[APEX] Desktop startup failed", { code });
  try {
    dialog.showErrorBox("APEX could not start", `The local service or dashboard could not be initialized. Restart APEX and try again. Error code: ${code}`);
  } catch {}
}

function reportLocalServerError(error) {
  const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(error.code)
    ? error.code
    : "LOCAL_API_ERROR";
  console.error("[APEX] Local API server error", { code });
}

async function createPrimeWindow() {
  if (mainWindow) invalidateWindowApprovals(mainWindow);
  serverUrl = await startPrimeServer();
  microphonePreferences = loadMicrophonePreferences();
  microphoneStartupSafety = loadStartupSafety();

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(isAllowedMicrophoneRequest({ webContents, permission, details, mainWebContents: mainWindow?.webContents,
      serverUrl, startupSafe: microphoneStartupSafety.valid && microphoneStartupSafety.autoListenAllowed,
      ...microphonePreferences }));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    return isAllowedMicrophoneCheck({ webContents, permission, requestingOrigin, details,
      mainWebContents: mainWindow?.webContents, serverUrl,
      startupSafe: microphoneStartupSafety.valid && microphoneStartupSafety.autoListenAllowed,
      ...microphonePreferences });
  });

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 620,
    title: "APEX",
    backgroundColor: "#0a1120",
    frame: false,
    titleBarStyle: "hidden",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      preload: fileURLToPath(new URL("preload.cjs", import.meta.url))
    }
  });

  const lifecycle = { window: mainWindow, active: true };
  const createdWindow = mainWindow;
  currentWindowLifecycle = lifecycle;
  windowApprovalGates = createWindowApprovalGates(createdWindow, lifecycle);
  createdWindow.once("closed", () => invalidateWindowApprovals(createdWindow));
  createdWindow.webContents.once("destroyed", () => invalidateWindowApprovals(createdWindow));
  configureWindowSecurity(createdWindow, lifecycle);
  await createdWindow.loadURL(serverUrl);
  focusController.onWindowReady();
  startReminderNotifications();
}

function startPrimeServer() {
  if (server?.listening && serverUrl) return Promise.resolve(serverUrl);
  if (serverStartPromise) return serverStartPromise;
  serverStartPromise = listenOnLoopback(() => createServer({ apiKey }), {
    onRuntimeError: reportLocalServerError
  }).then((started) => {
    server = started.server;
    serverUrl = started.url;
    console.info("[APEX] Local API server ready");
    return serverUrl;
  }).finally(() => { serverStartPromise = null; });
  return serverStartPromise;
}

function createWindowApprovalGates(window, lifecycle) {
  const contextIsActive = (context) => context?.window === window && context?.lifecycle === lifecycle &&
    lifecycle.active && isTrustedIpcEventFor(context.event, window);
  const showNativeApproval = async (context, options) => {
    if (!contextIsActive(context)) return false;
    const result = await dialog.showMessageBox(window, options);
    return result.response === 0;
  };
  return {
    window,
    lifecycle,
    unmute: createSingleFlightApproval((context) => showNativeApproval(context, {
      type: "question",
      title: "Unmute APEX microphone?",
      message: "Allow wake-word listening to resume?",
      detail: "APEX already has microphone consent. This confirmation is required each time you unmute it.",
      buttons: ["Unmute microphone", "Keep muted"],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    }), { isValid: contextIsActive }),
    consent: createSingleFlightApproval((context) => showNativeApproval(context, {
      type: "question",
      title: "Enable APEX wake-word listening?",
      message: "Allow APEX to listen for its wake word?",
      detail: "When enabled, APEX captures speech segments and sends them to its local transcription service for Whisper processing. The current server removes its temporary audio file after processing. Microphone access remains active for wake-word detection until you mute it.",
      buttons: ["Allow microphone", "Not now"],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    }), { isValid: contextIsActive })
  };
}

function invalidateWindowApprovals(window) {
  if (currentWindowLifecycle?.window === window) currentWindowLifecycle.active = false;
  if (windowApprovalGates?.window === window) {
    windowApprovalGates.unmute.invalidate();
    windowApprovalGates.consent.invalidate();
    windowApprovalGates = null;
  }
  if (externalLinkApproval?.window === window) {
    externalLinkApproval.authorize.invalidate();
    externalLinkApproval = null;
  }
}

function approvalContext(event) {
  return { window: mainWindow, lifecycle: currentWindowLifecycle, event };
}

function loadStartupSafety() {
  return loadMicrophoneStartupSafety(microphoneStartupSafetyPath());
}

function persistStartupSafety(autoListenAllowed) {
  const result = saveMicrophoneStartupSafety(microphoneStartupSafetyPath(), autoListenAllowed);
  microphoneStartupSafety = result.ok
    ? { valid: true, autoListenAllowed }
    : { valid: result.failClosed, autoListenAllowed: false };
  return result;
}

if (isPrimaryInstance) {
app.on("window-all-closed", () => {
  stopReminderNotifications();
  stopPrimeServer();

  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    ensurePrimeWindow();
  }
});

app.on("before-quit", stopPrimeServer);

ipcMain.handle("zeus-window:minimize", (event) => {
  if (!isTrustedIpcEvent(event)) return false;
  mainWindow?.minimize();
  return true;
});

ipcMain.handle("zeus-window:maximize", (event) => {
  if (!isTrustedIpcEvent(event) || !mainWindow) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
  return true;
});

ipcMain.handle("zeus-window:close", (event) => {
  if (!isTrustedIpcEvent(event)) return false;
  mainWindow?.close();
  return true;
});

ipcMain.handle("zeus-microphone:state", (event) => {
  if (!isTrustedIpcEvent(event)) return { consentGranted: false, muted: true };
  return { ...microphonePreferences, startupSafe: microphoneStartupSafety.valid && microphoneStartupSafety.autoListenAllowed };
});

ipcMain.handle("zeus-microphone:request-consent", async (event) => {
  if (!isTrustedIpcEvent(event)) return { consentGranted: false, muted: true };
  if (!microphonePreferences.consentGranted) {
    const context = approvalContext(event);
    const revisionAtRequest = microphoneStateRevision;
    const approved = await windowApprovalGates?.consent(context);
    if (!approved || !isApprovalContextActive(context) || revisionAtRequest !== microphoneStateRevision) {
      return { ...microphonePreferences, startupSafe: false };
    }
    const candidate = { consentGranted: approved, muted: !approved };
    if (!saveMicrophonePreferences(microphonePreferencesPath(), candidate).ok) {
      microphonePreferences = { consentGranted: false, muted: true };
      persistStartupSafety(false);
      microphoneStateRevision += 1;
      return { ...microphonePreferences, persistenceFailed: true };
    }
    microphonePreferences = candidate;
    persistStartupSafety(false);
    microphoneStateRevision += 1;
  }
  return { ...microphonePreferences, startupSafe: false };
});

ipcMain.handle("zeus-microphone:set-muted", async (event, muted) => {
  if (!isTrustedIpcEvent(event) || typeof muted !== "boolean") return { ok: false, ...microphonePreferences };
  if (!muted && !microphonePreferences.consentGranted) return { ok: false, ...microphonePreferences };
  const revisionAtRequest = microphoneStateRevision;
  if (!muted) {
    const context = approvalContext(event);
    const approved = await windowApprovalGates?.unmute(context);
    if (!approved || !isApprovalContextActive(context) || revisionAtRequest !== microphoneStateRevision) {
      return { ok: false, ...microphonePreferences, startupSafe: false };
    }
    const denyStartup = persistStartupSafety(false);
    if (!denyStartup.ok && !denyStartup.failClosed) {
      return { ok: false, ...microphonePreferences, startupSafe: false, persistenceFailed: true };
    }
  }

  const candidate = { ...microphonePreferences, muted };
  if (muted) {
    // Deny permission and invalidate automatic startup synchronously before I/O.
    microphonePreferences = candidate;
    microphoneStartupSafety = { valid: true, autoListenAllowed: false };
    microphoneStateRevision += 1;
    const safetyWrite = persistStartupSafety(false);
    const preferenceWrite = saveMicrophonePreferences(microphonePreferencesPath(), candidate);
    const persistence = summarizeMutePersistence(safetyWrite, preferenceWrite);
    return { ...persistence, ...microphonePreferences, startupSafe: false };
  }

  const preferenceWrite = saveMicrophonePreferences(microphonePreferencesPath(), candidate);
  if (!preferenceWrite.ok) {
    microphonePreferences = { ...microphonePreferences, muted: true };
    microphoneStartupSafety = { valid: true, autoListenAllowed: false };
    microphoneStateRevision += 1;
    return { ok: false, ...microphonePreferences, startupSafe: false, persistenceFailed: true };
  }
  const safetyGrant = persistStartupSafety(true);
  if (!safetyGrant.ok) {
    microphonePreferences = { ...microphonePreferences, muted: true };
    microphoneStartupSafety = { valid: safetyGrant.failClosed, autoListenAllowed: false };
    saveMicrophonePreferences(microphonePreferencesPath(), microphonePreferences);
    persistStartupSafety(false);
    microphoneStateRevision += 1;
    return { ok: false, ...microphonePreferences, startupSafe: false, persistenceFailed: true };
  }
  microphonePreferences = candidate;
  microphoneStateRevision += 1;
  return { ok: true, ...microphonePreferences, startupSafe: true };
});
}

function isTrustedIpcEvent(event) {
  return isTrustedIpcEventFor(event, mainWindow);
}

function isTrustedIpcEventFor(event, window) {
  return Boolean(window && window === mainWindow && !window.isDestroyed() && isTrustedApexFrame({
    webContents: event?.sender,
    frame: event?.senderFrame,
    mainWebContents: window.webContents,
    serverUrl
  }));
}

function isApprovalContextActive(context) {
  return Boolean(context?.lifecycle?.active && context.lifecycle === currentWindowLifecycle &&
    context.window === mainWindow && context.lifecycle.window === context.window &&
    isTrustedIpcEventFor(context.event, context.window));
}

function configureWindowSecurity(window, lifecycle) {
  const contents = window.webContents;
  const authorizeExternalLink = createExternalLinkAuthorizer({
    isValid: (context) => context?.window === window && context?.lifecycle === lifecycle &&
      lifecycle.active && mainWindow === window && !window.isDestroyed() && !contents.isDestroyed(),
    confirm: async (url, context) => {
      if (context?.window !== window || !lifecycle.active || window.isDestroyed() || contents.isDestroyed()) return false;
      const result = await dialog.showMessageBox(window, {
        type: "question",
        title: "Open external link?",
        message: "Open this link in your default browser?",
        detail: url,
        buttons: ["Open link", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      });
      return result.response === 0;
    },
    openExternal: (url) => shell.openExternal(url)
  });
  externalLinkApproval = { window, authorize: authorizeExternalLink };
  contents.on("will-navigate", (event, url) => {
    if (!shouldAllowNavigation(url, serverUrl)) event.preventDefault();
  });
  contents.on("will-redirect", (event, url) => {
    if (!shouldAllowNavigation(url, serverUrl)) event.preventDefault();
  });
  contents.on("will-frame-navigate", (event, url) => {
    if (!shouldAllowNavigation(url, serverUrl)) event.preventDefault();
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    void authorizeExternalLink(url, { window, lifecycle });
    return { action: "deny" };
  });
}

function microphonePreferencesPath() {
  return path.join(app.getPath("userData"), "microphone-preferences.json");
}

function microphoneStartupSafetyPath() {
  return path.join(app.getPath("userData"), "microphone-startup-safety.json");
}

function loadMicrophonePreferences() {
  return readMicrophonePreferences(microphonePreferencesPath());
}

function startReminderNotifications() {
  stopReminderNotifications();
  checkReminderNotifications();
  reminderTimer = setInterval(checkReminderNotifications, 30_000);
}

function stopReminderNotifications() {
  if (!reminderTimer) {
    return;
  }

  clearInterval(reminderTimer);
  reminderTimer = null;
}

async function checkReminderNotifications() {
  if (!serverUrl || !Notification.isSupported()) {
    return;
  }

  try {
    const reminders = await fetchDueReminders({ serverUrl, apiKey });

    for (const reminder of reminders) {
      showReminderNotification(reminder);
      await markReminderNotified({ serverUrl, apiKey, reminderId: reminder.id });
    }
  } catch {
    // Notification polling should never interrupt the desktop app.
  }
}

function showReminderNotification(reminder) {
  const notification = new Notification({
    title: "APEX Reminder",
    body: reminder.title,
    silent: false
  });

  notification.show();
  notification.on("click", () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function stopPrimeServer() {
  stopReminderNotifications();
  const activeServer = server;
  server = null;
  serverUrl = null;
  closeLoopbackServer(activeServer, reportLocalServerError);
}
