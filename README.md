```text
mcpwire

model context protocol server toolkit for node. tools,
resources, prompts, schema validation, progress and
cancellation over stdio. zero dependencies. node 22+.

> the problem
  an mcp server is a json-rpc service with a handshake,
  version negotiation, schemas, cancellation and strict stdio
  framing.
  getting one detail wrong, such as a stray console.log on
  stdout, breaks the connection with no useful error.

> what it does
  - initialize handshake with protocol version negotiation
    (2025-06-18, 2025-03-26, 2024-11-05)
  - tools with json schema input validation; bad arguments
    return a tool error the model can read and correct
  - structured output, validated against outputSchema
  - resources, uri templates and prompts
  - cancellation through an AbortSignal per request
  - progress notifications and client controlled log levels
  - list_changed notifications when tools come and go
  - cursor pagination for long lists
  - console.log redirected to stderr so stdout stays clean
  - in-memory transport and a small client for testing

> install
  npm install github:LORDMUNDY/mcpwire

> test
  npm test            27 tests, node:test, no dependencies
  npm run coverage    100% of lines, 95% gate in ci
  npm run interop     checked against the official mcp sdk

> types
  typescript types included: src/index.d.ts
```

```text
> usage
```

```js
import { createServer } from "mcpwire";

const server = createServer({ name: "weather", version: "1.0.0" });

server.tool({
  name: "forecast",
  description: "Forecast for a city",
  inputSchema: {
    type: "object",
    properties: { city: { type: "string", minLength: 1 } },
    required: ["city"],
  },
  outputSchema: {
    type: "object",
    properties: { city: { type: "string" }, celsius: { type: "number" } },
    required: ["city", "celsius"],
  },
}, async ({ city }, { signal, progress }) => {
  progress(1, 2, "looking up");
  const celsius = await lookUp(city, { signal }); // your code
  return { city, celsius };                       // sent as structured content
});

server.listen(); // stdio
```

```text
> connect it
  claude code
    claude mcp add weather -- node /path/to/server.js

  claude desktop, in claude_desktop_config.json
    "mcpServers": {
      "weather": {
        "command": "node",
        "args": ["/path/to/server.js"]
      }
    }

> return values
  string               one text block
  object or array      json text; structured content when the
                       tool has an outputSchema
  { content, ... }     sent as is
  throw                tool error with the message (isError)

> api
  createServer({ name, version, title?, instructions?,
                 pageSize? })
  server.tool(definition, handler)            -> { remove() }
  server.resource(definition, handler)        -> { remove() }
  server.resourceTemplate(definition, handler)
  server.prompt(definition, handler)
  server.log(level, data, logger?)
  server.listen() · server.connect(transport)
  server.close()

  handler context
  signal              aborted on cancel or disconnect
  progress(n, total?, message?)
  log(level, data, logger?)
  requestId

  testing
  memoryTransportPair()       two linked in-memory transports
  createClient(transport)     initialize, request, notify,
                              onNotification
  validate(schema, value)     the schema validator on its own

> examples
  examples/notes.js     tools, template, prompt, progress
  examples/feed.js      any websocket feed as mcp tools
  examples/inspect.js   list what a stdio server offers

  npm run example
  server    notes 1.0.0, protocol 2025-06-18
  tool      add_note: Save a note under a short id. ...
  tool      search_notes: Find notes containing a word. ...
  resource  notes://index
  template  notes://{id}
  prompt    summarize_notes

> design notes
  - errors the model can fix are tool results, not protocol
    errors. a wrong argument comes back as isError text, so
    the model sees the message and retries correctly.
  - a cancelled request sends no response, as the spec asks;
    the handler's AbortSignal fires so the work stops too.
  - stdout belongs to the protocol. listen() moves console.log
    to stderr, because one stray line corrupts the stream.
  - schemas are checked by a small built-in validator covering
    what tool schemas use, so there is nothing to install.

> privacy
  no telemetry and no network access of its own. it reads
  stdin, writes stdout and runs only the handlers you
  register.

mit license
```

```text
> files
  src/server.js       protocol, registry, dispatch
  src/transport.js    stdio framing, in-memory pair
  src/client.js       minimal client for tests and tools
  src/schema.js       json schema subset validator
  src/index.d.ts      typescript types
  test/               27 tests, type check, sdk interop check
```

<p><a href="https://github.com/LORDMUNDY/mcpwire/actions/workflows/ci.yml"><img src="https://github.com/LORDMUNDY/mcpwire/actions/workflows/ci.yml/badge.svg" alt="ci"></a> <a href="https://github.com/LORDMUNDY/mcpwire/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-mit-00e5ff?style=flat-square&labelColor=1c1c1c&color=00e5ff" alt="license: mit"></a> <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D22-00e5ff?style=flat-square&labelColor=1c1c1c&color=00e5ff&logo=nodedotjs&logoColor=00e5ff" alt="node: >=22"></a> <a href="https://github.com/LORDMUNDY/mcpwire/blob/main/package.json"><img src="https://img.shields.io/badge/dependencies-0-00e5ff?style=flat-square&labelColor=1c1c1c&color=00e5ff" alt="dependencies: 0"></a> <a href="https://modelcontextprotocol.io"><img src="https://img.shields.io/badge/mcp-2025--06--18-00e5ff?style=flat-square&labelColor=1c1c1c&color=00e5ff" alt="mcp: 2025-06-18"></a> <a href="https://github.com/LORDMUNDY/mcpwire/tree/main/test"><img src="https://img.shields.io/badge/tests-27%20passing-00e5ff?style=flat-square&labelColor=1c1c1c&color=00e5ff" alt="tests: 27 passing"></a> <a href="https://github.com/LORDMUNDY/mcpwire/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/coverage-100%25-00e5ff?style=flat-square&labelColor=1c1c1c&color=00e5ff" alt="coverage: 100%"></a> <a href="https://github.com/LORDMUNDY/mcpwire/blob/main/src/index.d.ts"><img src="https://img.shields.io/badge/types-included-00e5ff?style=flat-square&labelColor=1c1c1c&color=00e5ff&logo=typescript&logoColor=00e5ff" alt="types: included"></a> <a href="https://github.com/LORDMUNDY/mcpwire/actions/workflows/codeql.yml"><img src="https://github.com/LORDMUNDY/mcpwire/actions/workflows/codeql.yml/badge.svg" alt="codeql"></a> <a href="https://github.com/LORDMUNDY/mcpwire/releases/latest"><img src="https://img.shields.io/badge/release-v1.0.0-00e5ff?style=flat-square&labelColor=1c1c1c&color=00e5ff" alt="release: v1.0.0"></a></p>

<p><a href="https://github.com/LORDMUNDY"><img src="https://avatars.githubusercontent.com/u/370743645?v=4&s=40" width="20" height="20" alt="LORDMUNDY"></a><a href="https://github.com/LORDMUNDY"><img src="https://img.shields.io/badge/built%20by-LORDMUNDY-00e5ff?style=flat-square&labelColor=1c1c1c&color=00e5ff" height="20" alt="built by LORDMUNDY"></a></p>
