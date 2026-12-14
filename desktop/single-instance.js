export function startSingleInstanceApplication(app, { onSecondInstance, startPrimary }) {
  let hasLock = false;
  try {
    hasLock = app.requestSingleInstanceLock() === true;
  } catch {
    hasLock = false;
  }

  if (!hasLock) {
    app.quit();
    return false;
  }

  app.on("second-instance", onSecondInstance);
  startPrimary();
  return true;
}

export function createWindowFocusController(getWindow) {
  let focusPending = false;

  function focusOrDefer() {
    const window = getWindow();
    if (!window || window.isDestroyed()) {
      focusPending = true;
      return false;
    }

    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    focusPending = false;
    return true;
  }

  return {
    onSecondInstance: focusOrDefer,
    onWindowReady() {
      return focusPending ? focusOrDefer() : false;
    },
    hasPendingFocus() {
      return focusPending;
    }
  };
}
