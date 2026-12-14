export function createSingleFlightApproval(prompt, { now = Date.now, cooldownMs = 1000, isValid = () => true } = {}) {
  let pending = null;
  let lastRequestAt = -Infinity;
  let generation = 0;
  const approve = (...args) => {
    if (!isValid(...args)) return Promise.resolve(false);
    if (pending) return pending;
    const currentTime = now();
    if (currentTime - lastRequestAt < cooldownMs) return Promise.resolve(false);
    lastRequestAt = currentTime;
    const requestGeneration = generation;
    const current = Promise.resolve()
      .then(() => prompt(...args))
      .then((approved) => approved === true && requestGeneration === generation && isValid(...args))
      .catch(() => false)
      .finally(() => {
        if (pending === current) pending = null;
      });
    pending = current;
    return current;
  };
  approve.invalidate = () => {
    generation += 1;
    pending = null;
    lastRequestAt = -Infinity;
  };
  return approve;
}
