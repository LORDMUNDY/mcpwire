/**
 * Transports carry JSON-RPC messages. A transport has three methods:
 *   start(onMessage, onClose)  begin delivering parsed messages
 *   send(message)              write one message
 *   close()                    stop
 * A line that is not valid JSON is delivered as a SyntaxError, so the server
 * can answer with a parse error.
 */

/** Newline delimited JSON over a pair of streams (stdin and stdout by default). */
export function stdioTransport({ input = process.stdin, output = process.stdout } = {}) {
  let buffer = "";
  let onData, onEnd;
  return {
    start(onMessage, onClose) {
      input.setEncoding?.("utf8");
      onData = (chunk) => {
        buffer += chunk;
        let nl;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, nl).replace(/\r$/, "");
          buffer = buffer.slice(nl + 1);
          if (line.trim() === "") continue;
          onMessage(parse(line));
        }
      };
      onEnd = () => onClose();
      input.on("data", onData);
      input.on("end", onEnd);
      input.resume?.();
    },
    send(message) {
      output.write(JSON.stringify(message) + "\n");
    },
    close() {
      input.off?.("data", onData);
      input.off?.("end", onEnd);
      input.pause?.();
    },
  };
}

/**
 * Two connected in-memory transports, for tests and for embedding a server in
 * the same process as its client. Messages are delivered asynchronously.
 */
export function memoryTransportPair() {
  const make = () => ({ onMessage: null, onClose: null, peer: null, open: true });
  const a = make(), b = make();
  a.peer = b; b.peer = a;
  const wrap = (side) => ({
    start(onMessage, onClose) { side.onMessage = onMessage; side.onClose = onClose; },
    send(message) {
      const copy = JSON.parse(JSON.stringify(message));
      queueMicrotask(() => side.peer.open && side.peer.onMessage?.(copy));
    },
    close() {
      for (const s of [side, side.peer]) {
        if (!s.open) continue;
        s.open = false;
        s.onClose?.();
      }
    },
  });
  return [wrap(a), wrap(b)];
}

function parse(line) {
  try {
    return JSON.parse(line);
  } catch {
    return new SyntaxError("parse error");
  }
}
