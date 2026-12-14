export function canAutoStartMicrophone({ alwaysListen, consentGranted, muted, startupSafety }) {
  return alwaysListen === true && consentGranted === true && muted === false &&
    startupSafety?.valid === true && startupSafety.autoListenAllowed === true;
}
