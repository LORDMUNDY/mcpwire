// Drive a server over stdio with the built-in client and print what it offers.
// usage: node examples/inspect.js node examples/notes.js
import { spawn } from "node:child_process";
import { createClient, stdioTransport } from "../src/index.js";

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  console.error("usage: node examples/inspect.js <command> [args...]");
  process.exit(1);
}

const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "inherit"] });
const client = createClient(stdioTransport({ input: child.stdout, output: child.stdin }));

const info = await client.initialize();
console.log(`server    ${info.serverInfo.name} ${info.serverInfo.version}, protocol ${info.protocolVersion}`);
for (const t of (await client.request("tools/list")).tools) console.log(`tool      ${t.name}: ${t.description ?? ""}`);
for (const r of (await client.request("resources/list")).resources) console.log(`resource  ${r.uri}`);
for (const r of (await client.request("resources/templates/list")).resourceTemplates) console.log(`template  ${r.uriTemplate}`);
for (const p of (await client.request("prompts/list")).prompts) console.log(`prompt    ${p.name}`);
child.kill();
