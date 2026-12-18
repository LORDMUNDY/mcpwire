#!/usr/bin/env node
// A small notes server: tools, a resource template, a prompt, progress and logging.
// Claude Code:  claude mcp add notes -- node /absolute/path/to/examples/notes.js
import { createServer } from "../src/index.js";

const notes = new Map([["welcome", "notes are kept in memory while the server runs"]]);

const server = createServer({
  name: "notes",
  version: "1.0.0",
  instructions: "keeps short text notes. use add_note to save, search_notes to find.",
});

server.tool({
  name: "add_note",
  title: "Add note",
  description: "Save a note under a short id. Overwrites an existing note with the same id.",
  inputSchema: {
    type: "object",
    properties: {
      id: { type: "string", pattern: "^[a-z0-9-]{1,40}$", description: "lowercase id, e.g. groceries" },
      text: { type: "string", minLength: 1, maxLength: 2000 },
    },
    required: ["id", "text"],
    additionalProperties: false,
  },
  annotations: { idempotentHint: true },
}, ({ id, text }, ctx) => {
  notes.set(id, text);
  ctx.log("info", `saved ${id}`);
  return `saved note "${id}" (${notes.size} notes)`;
});

server.tool({
  name: "search_notes",
  title: "Search notes",
  description: "Find notes containing a word. Returns ids and the matching text.",
  inputSchema: {
    type: "object",
    properties: { query: { type: "string", minLength: 1 } },
    required: ["query"],
  },
  outputSchema: {
    type: "object",
    properties: {
      matches: { type: "array", items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" } }, required: ["id", "text"] } },
    },
    required: ["matches"],
  },
  annotations: { readOnlyHint: true },
}, async ({ query }, ctx) => {
  const all = [...notes];
  const matches = [];
  for (const [i, [id, text]] of all.entries()) {
    ctx.progress(i + 1, all.length);
    if (text.toLowerCase().includes(query.toLowerCase())) matches.push({ id, text });
  }
  return { matches };
});

server.resourceTemplate({
  uriTemplate: "notes://{id}",
  name: "note",
  description: "One note by id",
  mimeType: "text/plain",
}, (uri, { id }) => {
  if (!notes.has(id)) throw new Error(`no note ${id}`);
  return notes.get(id);
});

server.resource({ uri: "notes://index", name: "index", description: "All note ids", mimeType: "text/plain" }, () => [...notes.keys()].join("\n"));

server.prompt({
  name: "summarize_notes",
  description: "Ask the model to summarise every note",
  arguments: [{ name: "style", description: "e.g. bullet points", required: false }],
}, ({ style = "short bullet points" }) =>
  `Summarise these notes as ${style}:\n\n${[...notes].map(([id, t]) => `${id}: ${t}`).join("\n")}`);

server.listen();
