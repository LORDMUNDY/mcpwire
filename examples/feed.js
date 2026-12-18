#!/usr/bin/env node
// Expose any websocket feed to a model: keeps the latest messages in memory.
// usage: node examples/feed.js wss://feed.example.com
// Claude Code:  claude mcp add feed -- node /absolute/path/to/examples/feed.js wss://feed.example.com
import { createServer } from "../src/index.js";

const url = process.argv[2];
if (!url) {
  console.error("usage: node examples/feed.js <wss-url>");
  process.exit(1);
}

const KEEP = 200;
const buffer = [];
let connectedAt = null, received = 0, lastError = null;

function connect() {
  const ws = new WebSocket(url);
  ws.addEventListener("open", () => { connectedAt = Date.now(); lastError = null; });
  ws.addEventListener("message", (ev) => {
    received++;
    buffer.push({ at: new Date().toISOString(), data: String(ev.data).slice(0, 2000) });
    if (buffer.length > KEEP) buffer.shift();
  });
  ws.addEventListener("error", (ev) => { lastError = ev.message ?? "socket error"; });
  ws.addEventListener("close", () => { connectedAt = null; setTimeout(connect, 2000).unref(); });
}
connect();

const server = createServer({ name: "feed", version: "1.0.0", instructions: `reads the websocket feed at ${url}` });

server.tool({
  name: "latest_messages",
  description: "The most recent messages from the feed, newest last.",
  inputSchema: { type: "object", properties: { count: { type: "integer", minimum: 1, maximum: KEEP } } },
  annotations: { readOnlyHint: true },
}, ({ count = 10 }) => buffer.slice(-count));

server.tool({
  name: "feed_status",
  description: "Connection state and message counts.",
  outputSchema: {
    type: "object",
    properties: { connected: { type: "boolean" }, received: { type: "integer" }, buffered: { type: "integer" }, lastError: { type: ["string", "null"] } },
    required: ["connected", "received", "buffered", "lastError"],
  },
  annotations: { readOnlyHint: true },
}, () => ({ connected: connectedAt !== null, received, buffered: buffer.length, lastError }));

server.listen();
