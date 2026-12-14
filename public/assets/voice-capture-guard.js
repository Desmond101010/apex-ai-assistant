export function createVoiceCaptureGuard() {
  let generation = 0;
  let active = false;
  const controllers = new Set();

  return {
    activate() {
      active = true;
      generation += 1;
      return generation;
    },
    invalidate() {
      active = false;
      generation += 1;
      for (const controller of controllers) controller.abort();
      controllers.clear();
      return generation;
    },
    snapshot() {
      return generation;
    },
    isCurrent(token) {
      return active && token === generation;
    },
    track(controller) {
      controllers.add(controller);
      return () => controllers.delete(controller);
    }
  };
}

export function createMediaStreamRegistry() {
  const pending = new Map();
  let active = null;

  function stopStream(stream) {
    for (const track of stream?.getTracks?.() ?? []) {
      try { track.stop(); } catch {}
    }
  }

  return {
    acquire(generation, isCurrent, getUserMedia) {
      if (!isCurrent(generation)) return Promise.reject(new Error("Microphone request is stale."));
      if (active?.generation === generation && active.stream?.active) return Promise.resolve(active.stream);
      if (pending.has(generation)) return pending.get(generation);

      let request;
      request = Promise.resolve()
        .then(getUserMedia)
        .then((stream) => {
          if (!isCurrent(generation)) {
            stopStream(stream);
            throw new Error("Microphone request is stale.");
          }

          if (active?.stream && active.stream !== stream) stopStream(active.stream);
          active = { generation, stream };
          return stream;
        })
        .finally(() => {
          if (pending.get(generation) === request) pending.delete(generation);
        });
      pending.set(generation, request);
      return request;
    },
    owns(stream) {
      return active?.stream === stream && Boolean(stream?.active);
    },
    stopAll() {
      const previous = active?.stream;
      active = null;
      stopStream(previous);
    },
    getActive(generation) {
      return active?.generation === generation && active.stream?.active ? active.stream : null;
    }
  };
}
