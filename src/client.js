import { PROTOCOL_VERSIONS } from "./server.js";

/**
 * A minimal MCP client, for testing servers in-process or driving one over stdio.
 * request() resolves with the result or rejects with an Error carrying `code` and `data`.
 */
export function createClient(transport, { name = "mcpwire-client", version = "1.0.0", timeoutMs = 30_000 } = {}) {
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();

  transport.start(
    (message) => {
      if (message?.id !== undefined && pending.has(message.id)) {
        const { resolve, reject, timer } = pending.get(message.id);
        pending.delete(message.id);
        clearTimeout(timer);
        if (message.error) reject(Object.assign(new Error(message.error.message), { code: message.error.code, data: message.error.data }));
        else resolve(message.result);
      } else if (message?.method) {
        for (const fn of listeners) fn(message);
      }
    },
    () => {
      for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(new Error("connection closed")); }
      pending.clear();
    },
  );

  const client = {
    /** Send a request and wait for its result. */
    request(method, params, { progressToken } = {}) {
      const id = nextId++;
      const withMeta = progressToken === undefined ? params : { ...params, _meta: { progressToken } };
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
        timer.unref?.();
        pending.set(id, { resolve, reject, timer });
        transport.send({ jsonrpc: "2.0", id, method, ...(withMeta === undefined ? {} : { params: withMeta }) });
      });
    },
    /** Send a notification. */
    notify(method, params) {
      transport.send({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
    },
    /** Listen to notifications from the server. Returns an unsubscribe function. */
    onNotification(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Run the initialize handshake. Resolves with the server's initialize result. */
    async initialize(protocolVersion = PROTOCOL_VERSIONS[0]) {
      const result = await client.request("initialize", { protocolVersion, capabilities: {}, clientInfo: { name, version } });
      client.notify("notifications/initialized");
      return result;
    },
    /** Request id of the most recent request, useful for cancellation. */
    get lastRequestId() { return nextId - 1; },
    close() { transport.close(); },
  };
  return client;
}
