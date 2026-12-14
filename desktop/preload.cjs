const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("zeusWindow", {
  minimize: () => ipcRenderer.invoke("zeus-window:minimize"),
  maximize: () => ipcRenderer.invoke("zeus-window:maximize"),
  close: () => ipcRenderer.invoke("zeus-window:close"),
  microphoneState: () => ipcRenderer.invoke("zeus-microphone:state"),
  requestMicrophoneConsent: () => ipcRenderer.invoke("zeus-microphone:request-consent"),
  setMicrophoneMuted: (muted) => ipcRenderer.invoke("zeus-microphone:set-muted", muted === true)
});
