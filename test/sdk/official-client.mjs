// Interop check: drive examples/notes.js with the official MCP TypeScript SDK client.
// CI installs the SDK just for this check; mcpwire itself has no dependencies.
// usage: npm install --no-save @modelcontextprotocol/sdk && node test/sdk/official-client.mjs
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const server = fileURLToPath(new URL("../../examples/notes.js", import.meta.url));
const client = new Client({ name: "interop-check", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [server] }));

try {
  assert.deepEqual(client.getServerVersion(), { name: "notes", version: "1.0.0" });
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name), ["add_note", "search_notes"]);

  const added = await client.callTool({ name: "add_note", arguments: { id: "milk", text: "buy oat milk" } });
  assert.match(added.content[0].text, /saved note "milk"/);

  const found = await client.callTool({ name: "search_notes", arguments: { query: "oat" } });
  assert.deepEqual(found.structuredContent, { matches: [{ id: "milk", text: "buy oat milk" }] });

  const bad = await client.callTool({ name: "add_note", arguments: { id: "Bad Id", text: "x" } });
  assert.equal(bad.isError, true);

  assert.equal((await client.readResource({ uri: "notes://milk" })).contents[0].text, "buy oat milk");
  assert.deepEqual((await client.listResourceTemplates()).resourceTemplates.map((t) => t.uriTemplate), ["notes://{id}"]);
  assert.match((await client.getPrompt({ name: "summarize_notes", arguments: {} })).messages[0].content.text, /^Summarise/);
  await client.setLoggingLevel("warning");
  await assert.rejects(client.readResource({ uri: "nowhere://x" }), (err) => err.code === -32002);
  console.log("official sdk client: all checks passed");
} finally {
  await client.close();
}
