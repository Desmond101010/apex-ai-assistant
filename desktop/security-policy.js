export function isTrustedApexOrigin(candidate, serverUrl) {
  try {
    return new URL(candidate).origin === new URL(serverUrl).origin && new URL(serverUrl).protocol === "http:";
  } catch {
    return false;
  }
}

export function isTrustedApexFrame({ webContents, frame, mainWebContents, serverUrl }) {
  return Boolean(webContents && mainWebContents && webContents === mainWebContents && frame &&
    frame === mainWebContents.mainFrame && isTrustedApexOrigin(frame.url, serverUrl));
}

export function isAllowedMicrophoneRequest({ webContents, permission, details, mainWebContents, serverUrl, consentGranted, muted, startupSafe }) {
  return Boolean(consentGranted && !muted && startupSafe === true && webContents && webContents === mainWebContents &&
    permission === "media" && details?.isMainFrame === true &&
    Array.isArray(details.mediaTypes) && details.mediaTypes.includes("audio") &&
    !details.mediaTypes.includes("video") && isTrustedApexOrigin(details.requestingUrl, serverUrl));
}

export function isAllowedMicrophoneCheck({ webContents, permission, requestingOrigin, details, mainWebContents, serverUrl, consentGranted, muted, startupSafe }) {
  return Boolean(consentGranted && !muted && startupSafe === true && webContents && webContents === mainWebContents &&
    permission === "media" && details?.isMainFrame === true && details.mediaType === "audio" &&
    isTrustedApexOrigin(requestingOrigin, serverUrl) && isTrustedApexOrigin(details.requestingUrl, serverUrl));
}

export function shouldAllowNavigation(candidate, serverUrl) {
  return isTrustedApexOrigin(candidate, serverUrl);
}

export function safeExternalUrl(candidate) {
  try {
    const url = new URL(candidate);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
