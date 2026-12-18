import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import {
  createServer, createClient, memoryTransportPair, stdioTransport, ErrorCode, PROTOCOL_VERSIONS,
} from "../src/index.js";

function connect(setup, info = {}) {
  const server = createServer({ name: "test", version: "1.0.0", ...info });
  setup?.(server);
  const [clientSide, serverSide] = memoryTransportPair();
  server.connect(serverSide);
  const client = createClient(clientSide);
  const notes = [];
  client.onNotification((n) => notes.push(n));
  return { server, client, notes };
}

async function ready(setup, info) {
  const c = connect(setup, info);
  await c.client.initialize();
  return c;
}

const tick = () => new Promise((r) => setImmediate(r));

test("initialize negotiates the requested version and advertises capabilities", async () => {
  const { client } = connect(null, { title: "Test Server", instructions: "use the tools" });
  const result = await client.initialize("2025-03-26");
  assert.equal(result.protocolVersion, "2025-03-26");
  assert.deepEqual(result.serverInfo, { name: "test", version: "1.0.0", title: "Test Server" });
  assert.equal(result.instructions, "use the tools");
  assert.deepEqual(Object.keys(result.capabilities).sort(), ["logging", "prompts", "resources", "tools"]);
});

test("an unknown protocol version is answered with the newest supported one", async () => {
  const { client } = connect();
  const result = await client.initialize("1999-01-01");
  assert.equal(result.protocolVersion, PROTOCOL_VERSIONS[0]);
});

test("requests before initialize are refused, ping is always allowed", async () => {
  const { client } = connect();
  assert.deepEqual(await client.request("ping"), {});
  await assert.rejects(client.request("tools/list"), { code: ErrorCode.InvalidRequest });
});

test("unknown methods return method not found", async () => {
  const { client } = await ready();
  await assert.rejects(client.request("does/not/exist"), { code: ErrorCode.MethodNotFound });
});

test("tools are listed and called with validated arguments", async () => {
  const { client } = await ready((s) => {
    s.tool({
      name: "add",
      description: "add two numbers",
      inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
    }, ({ a, b }) => String(a + b));
  });
  const { tools } = await client.request("tools/list");
  assert.equal(tools[0].name, "add");
  assert.equal(tools[0].inputSchema.required.length, 2);
  const ok = await client.request("tools/call", { name: "add", arguments: { a: 2, b: 3 } });
  assert.deepEqual(ok, { content: [{ type: "text", text: "5" }] });
});

test("invalid arguments become a tool error the model can read", async () => {
  const { client } = await ready((s) => {
    s.tool({ name: "add", inputSchema: { type: "object", properties: { a: { type: "number" } }, required: ["a"] } }, () => "x");
  });
  const r = await client.request("tools/call", { name: "add", arguments: { a: "two" } });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /arguments\.a must be number, got string/);
});

test("a throwing handler becomes a tool error, an unknown tool is a protocol error", async () => {
  const { client } = await ready((s) => s.tool({ name: "boom" }, () => { throw new Error("disk full"); }));
  const r = await client.request("tools/call", { name: "boom" });
  assert.deepEqual(r, { content: [{ type: "text", text: "disk full" }], isError: true });
  await assert.rejects(client.request("tools/call", { name: "nope" }), { code: ErrorCode.InvalidParams });
});

test("structured output is validated against outputSchema", async () => {
  const outputSchema = { type: "object", properties: { celsius: { type: "number" } }, required: ["celsius"] };
  const { client } = await ready((s) => {
    s.tool({ name: "good", outputSchema }, () => ({ celsius: 21.5 }));
    s.tool({ name: "bad", outputSchema }, () => ({ fahrenheit: 70 }));
  });
  const good = await client.request("tools/call", { name: "good" });
  assert.deepEqual(good.structuredContent, { celsius: 21.5 });
  assert.equal(good.content[0].text, '{"celsius":21.5}');
  await assert.rejects(client.request("tools/call", { name: "bad" }), { code: ErrorCode.InternalError });
});

test("results without an output schema are sent as JSON text; full results pass through", async () => {
  const { client } = await ready((s) => {
    s.tool({ name: "plain" }, () => [1, 2]);
    s.tool({ name: "full" }, () => ({ content: [{ type: "text", text: "hi" }], isError: false }));
    s.tool({ name: "none" }, () => undefined);
  });
  assert.equal((await client.request("tools/call", { name: "plain" })).content[0].text, "[1,2]");
  assert.deepEqual(await client.request("tools/call", { name: "full" }), { content: [{ type: "text", text: "hi" }], isError: false });
  assert.deepEqual(await client.request("tools/call", { name: "none" }), { content: [] });
});

test("tools registered after initialize trigger list_changed, and so does removal", async () => {
  const { server, client, notes } = await ready();
  const handle = server.tool({ name: "late" }, () => "ok");
  handle.remove();
  await tick();
  assert.deepEqual(notes.map((n) => n.method), ["notifications/tools/list_changed", "notifications/tools/list_changed"]);
  assert.deepEqual((await client.request("tools/list")).tools, []);
});

test("cancellation aborts the handler and suppresses the response", async () => {
  let aborted = false;
  const { client, server } = await ready((s) => {
    s.tool({ name: "slow" }, (_args, ctx) => new Promise((resolve) => {
      ctx.signal.addEventListener("abort", () => { aborted = true; resolve("late"); });
    }));
  });
  let settled = false;
  client.request("tools/call", { name: "slow" }).then(() => { settled = true; }, () => { settled = true; });
  await tick();
  client.notify("notifications/cancelled", { requestId: client.lastRequestId, reason: "user stopped" });
  await tick(); await tick();
  assert.equal(aborted, true);
  assert.equal(settled, false);
  server.close();
});

test("progress notifications follow the request's progress token and only increase", async () => {
  const { client, notes } = await ready((s) => {
    s.tool({ name: "work" }, (_a, ctx) => {
      ctx.progress(1, 3, "first");
      ctx.progress(1, 3, "repeat is dropped");
      ctx.progress(3, 3);
      return "done";
    });
  });
  await client.request("tools/call", { name: "work" }, { progressToken: "job-1" });
  const progress = notes.filter((n) => n.method === "notifications/progress").map((n) => n.params);
  assert.deepEqual(progress, [
    { progressToken: "job-1", progress: 1, total: 3, message: "first" },
    { progressToken: "job-1", progress: 3, total: 3 },
  ]);
});

test("log messages respect the level the client sets", async () => {
  const { client, notes } = await ready((s) => {
    s.tool({ name: "noisy" }, (_a, ctx) => { ctx.log("debug", "hidden"); ctx.log("error", { disk: "full" }, "storage"); return "ok"; });
  });
  await client.request("logging/setLevel", { level: "warning" });
  await client.request("tools/call", { name: "noisy" });
  const logs = notes.filter((n) => n.method === "notifications/message").map((n) => n.params);
  assert.deepEqual(logs, [{ level: "error", data: { disk: "full" }, logger: "storage" }]);
  await assert.rejects(client.request("logging/setLevel", { level: "loud" }), { code: ErrorCode.InvalidParams });
});

test("resources and templates are listed and read; unknown uris are not found", async () => {
  const { client } = await ready((s) => {
    s.resource({ uri: "config://app", name: "app config", mimeType: "application/json" }, () => '{"debug":false}');
    s.resourceTemplate({ uriTemplate: "notes://{id}", name: "note", mimeType: "text/plain" }, (_uri, { id }) => `note ${id}`);
    s.resource({ uri: "img://logo", name: "logo", mimeType: "image/png" }, () => new Uint8Array([137, 80]));
  });
  assert.equal((await client.request("resources/list")).resources.length, 2);
  assert.equal((await client.request("resources/templates/list")).resourceTemplates[0].uriTemplate, "notes://{id}");
  assert.deepEqual((await client.request("resources/read", { uri: "config://app" })).contents,
    [{ uri: "config://app", mimeType: "application/json", text: '{"debug":false}' }]);
  assert.equal((await client.request("resources/read", { uri: "notes://a%20b" })).contents[0].text, "note a b");
  assert.equal((await client.request("resources/read", { uri: "img://logo" })).contents[0].blob, "iVA=");
  await assert.rejects(client.request("resources/read", { uri: "notes://x/y" }), { code: ErrorCode.ResourceNotFound });
  await assert.rejects(client.request("resources/read", {}), { code: ErrorCode.InvalidParams });
});

test("prompts check required arguments and accept several return shapes", async () => {
  const { client } = await ready((s) => {
    s.prompt({ name: "review", arguments: [{ name: "code", required: true }] }, ({ code }) => `review this:\n${code}`);
    s.prompt({ name: "chat" }, () => [{ role: "assistant", content: { type: "text", text: "hello" } }]);
    s.prompt({ name: "full" }, () => ({ description: "d", messages: [] }));
  });
  const r = await client.request("prompts/get", { name: "review", arguments: { code: "x = 1" } });
  assert.deepEqual(r.messages, [{ role: "user", content: { type: "text", text: "review this:\nx = 1" } }]);
  assert.equal((await client.request("prompts/get", { name: "chat" })).messages[0].role, "assistant");
  assert.deepEqual(await client.request("prompts/get", { name: "full" }), { description: "d", messages: [] });
  await assert.rejects(client.request("prompts/get", { name: "review" }), { code: ErrorCode.InvalidParams, message: /code/ });
  await assert.rejects(client.request("prompts/get", { name: "nope" }), { code: ErrorCode.InvalidParams });
  assert.equal((await client.request("prompts/list")).prompts.length, 3);
});

test("lists are paginated when a page size is set", async () => {
  const { client } = await ready((s) => {
    for (const n of ["a", "b", "c"]) s.tool({ name: n }, () => n);
  }, { pageSize: 2 });
  const first = await client.request("tools/list");
  assert.deepEqual(first.tools.map((t) => t.name), ["a", "b"]);
  const second = await client.request("tools/list", { cursor: first.nextCursor });
  assert.deepEqual(second.tools.map((t) => t.name), ["c"]);
  assert.equal(second.nextCursor, undefined);
  await assert.rejects(client.request("tools/list", { cursor: "!!" }), { code: ErrorCode.InvalidParams });
});

test("registration rejects bad names, duplicates and non object schemas", () => {
  const s = createServer({ name: "t", version: "1" });
  assert.throws(() => s.tool({ name: "has space" }, () => {}), TypeError);
  assert.throws(() => s.tool({ name: "x", inputSchema: { type: "string" } }, () => {}), TypeError);
  assert.throws(() => s.tool({ name: "x" }), TypeError);
  s.tool({ name: "x" }, () => {});
  assert.throws(() => s.tool({ name: "x" }, () => {}), /already registered/);
  assert.throws(() => s.resource({ uri: "a://b" }, () => ""), TypeError);
  assert.throws(() => s.resourceTemplate({ name: "t" }, () => ""), TypeError);
  assert.throws(() => createServer({ name: "only" }), TypeError);
  assert.throws(() => s.log("loud", "x"), RangeError);
});

test("stdio transport frames newline delimited JSON and reports parse errors", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const server = createServer({ name: "stdio", version: "1" });
  server.tool({ name: "echo", inputSchema: { type: "object", properties: { text: { type: "string" } } } }, ({ text }) => text);
  server.connect(stdioTransport({ input, output }));

  const lines = [];
  output.setEncoding("utf8");
  output.on("data", (chunk) => lines.push(...chunk.trim().split("\n").map((l) => JSON.parse(l))));

  const init = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  input.write(init.slice(0, 20));                       // a message split across chunks
  input.write(init.slice(20) + "\r\n");                  // with a CRLF line ending
  input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n\n');
  input.write('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"echo","arguments":{"text":"hi"}}}\n');
  input.write("not json\n");
  input.write('[{"jsonrpc":"2.0","id":3,"method":"ping"}]\n');
  input.write('{"id":4,"method":"ping"}\n');
  input.write('{"jsonrpc":"2.0","id":{"bad":true},"method":"ping"}\n');
  input.write('{"jsonrpc":"2.0","id":9,"result":{}}\n');  // a stray response is ignored
  await tick(); await tick(); await tick();

  // Errors are answered at once; results follow when their handlers finish.
  assert.equal(lines.find((l) => l.id === 1).result.protocolVersion, "2025-06-18");
  assert.deepEqual(lines.find((l) => l.id === 2), { jsonrpc: "2.0", id: 2, result: { content: [{ type: "text", text: "hi" }] } });
  assert.equal(lines.length, 6);
  assert.deepEqual(lines.filter((l) => l.error).map((l) => [l.id, l.error.code]), [
    [null, ErrorCode.ParseError], [null, ErrorCode.InvalidRequest], [4, ErrorCode.InvalidRequest], [null, ErrorCode.InvalidRequest],
  ]);
  input.end();
  await tick();
});

test("closing the connection aborts work in flight and fails pending client requests", async () => {
  let reason;
  const { server, client } = await ready((s) => {
    s.tool({ name: "wait" }, (_a, ctx) => new Promise((resolve) => ctx.signal.addEventListener("abort", () => { reason = ctx.signal.reason.message; resolve(); })));
  });
  const pending = client.request("tools/call", { name: "wait" });
  await tick();
  client.close();
  await assert.rejects(pending, /connection closed/);
  assert.equal(reason, "connection closed");
  assert.throws(() => { server.connect(memoryTransportPair()[0]); server.connect(memoryTransportPair()[0]); }, /already connected/);
});

test("listen serves stdio, guards stdout and closes cleanly", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const original = console.log;
  const server = createServer({ name: "cli", version: "1" });
  server.resource({ uri: "data://x", name: "x" }, () => ({ text: "object form", mimeType: "text/markdown" }));
  server.listen({ input, output });
  try {
    assert.equal(console.log, console.error);
  } finally {
    console.log = original;
  }
  const out = [];
  output.setEncoding("utf8");
  output.on("data", (c) => out.push(...c.trim().split("\n").map((l) => JSON.parse(l))));
  input.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n');
  input.write('{"jsonrpc":"2.0","id":2,"method":"resources/read","params":{"uri":"data://x"}}\n');
  await tick(); await tick();
  assert.deepEqual(out.find((m) => m.id === 2).result.contents, [{ uri: "data://x", text: "object form", mimeType: "text/markdown" }]);
  server.close();
  input.write('{"jsonrpc":"2.0","id":3,"method":"ping"}\n');
  await tick();
  assert.equal(out.some((m) => m.id === 3), false);
});

test("a non Error thrown inside the server is reported as an internal error", async () => {
  const { client } = await ready((s) => {
    s.prompt({ name: "odd" }, () => { throw "plain string"; });
  });
  await assert.rejects(client.request("prompts/get", { name: "odd" }), { code: ErrorCode.InternalError, message: "internal error" });
});
