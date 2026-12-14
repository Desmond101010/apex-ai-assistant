export function listenOnLoopback(createServer, { onRuntimeError = () => {} } = {}) {
  const server = createServer();
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanStartupListeners = () => {
      server.removeListener("error", onStartupError);
      server.removeListener("listening", onListening);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanStartupListeners();
      try { server.close(() => {}); } catch {}
      reject(error);
    };
    const onStartupError = (error) => fail(error);
    const onListening = () => {
      if (settled) return;
      settled = true;
      cleanStartupListeners();
      const address = server.address();
      if (!address || typeof address === "string") {
        try { server.close(() => {}); } catch {}
        reject(new Error("Local API server did not provide a TCP address."));
        return;
      }
      server.on("error", onRuntimeError);
      resolve({ server, url: `http://127.0.0.1:${address.port}` });
    };

    server.once("error", onStartupError);
    server.once("listening", onListening);
    try {
      server.listen(0, "127.0.0.1");
    } catch (error) {
      fail(error);
    }
  });
}

export function closeLoopbackServer(server, onCloseError = () => {}) {
  if (!server) return;
  try {
    server.close((error) => {
      if (error) onCloseError(error);
    });
  } catch (error) {
    onCloseError(error);
  }
}
