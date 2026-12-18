// Compile-only check of the public types: tsc --noEmit
import { createServer, createClient, memoryTransportPair, ErrorCode, McpError, type ToolResult } from "../../src/index.js";

const server = createServer({ name: "typed", version: "1.0.0", instructions: "demo" });

server.tool<{ a: number; b: number }>({
  name: "add",
  inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
  annotations: { readOnlyHint: true },
}, ({ a, b }, ctx) => {
  ctx.progress(1, 1);
  ctx.log("info", { a, b });
  return String(a + b);
});

server.tool({ name: "full" }, async (): Promise<ToolResult> => ({ content: [{ type: "text", text: "ok" }], isError: false }));

const handle = server.resourceTemplate({ uriTemplate: "notes://{id}", name: "note" }, (_uri, { id }) => `note ${id}`);
handle.remove();
server.resource({ uri: "bin://x", name: "x" }, () => new Uint8Array([1]));
server.prompt<{ topic: string }>({ name: "explain", arguments: [{ name: "topic", required: true }] }, ({ topic }) => `explain ${topic}`);

const [clientSide, serverSide] = memoryTransportPair();
server.connect(serverSide);
const client = createClient(clientSide, { timeoutMs: 1000 });

async function main(): Promise<void> {
  const info = await client.initialize();
  const version: string = info.protocolVersion;
  const tools = await client.request<{ tools: { name: string }[] }>("tools/list");
  const names: string[] = tools.tools.map((t) => t.name);
  const code: -32602 = ErrorCode.InvalidParams;
  console.log(version, names, code, new McpError(code, "x").code);
}
console.log(main);

// @ts-expect-error inputSchema must be an object schema
server.tool({ name: "bad", inputSchema: { type: "string" } }, () => "");
// @ts-expect-error unknown log level
server.log("loud", "x");
