import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

test("typing uses a ready WebSocket that advertises the capability", async (t) => {
  const vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  t.after(() => vite.close());
  const { createRealtime } = await vite.ssrLoadModule(
    "/src/messaging/realtime.ts",
  );

  let socket;
  const sent = [];
  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = Socket.OPEN;

    constructor() {
      super();
      socket = this;
    }

    send(frame) {
      sent.push(JSON.parse(frame));
    }

    close() {}
  }

  const globals = {
    window: {
      location: { href: "https://messaging.test/app" },
      setTimeout,
      clearTimeout,
    },
    navigator: { onLine: true },
    WebSocket: Socket,
  };
  const descriptors = new Map();
  for (const [name, value] of Object.entries(globals)) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }

  const realtime = createRealtime({
    ready() {},
    disconnected() {},
    notice() {},
    authFailure() {},
  });
  t.after(() => {
    realtime.stop();
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  realtime.connect();

  assert.equal(realtime.typing("typing.watch.v1", "direct"), false);

  socket.dispatchEvent(
    new MessageEvent("message", {
      data: JSON.stringify({
        type: "connection.ready.v1",
        payload: { typingAvailable: true },
      }),
    }),
  );
  assert.equal(realtime.typing("typing.watch.v1", "direct"), true);
  assert.deepEqual(sent, [
    { type: "typing.watch.v1", payload: { dialogId: "direct" } },
  ]);
});
