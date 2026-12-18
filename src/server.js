import { validate } from "./schema.js";
import { stdioTransport } from "./transport.js";

/** Protocol versions this server speaks, newest first. */
export const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

export const ErrorCode = Object.freeze({
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  ResourceNotFound: -32002,
});

const LOG_LEVELS = ["debug", "info", "notice", "warning", "error", "critical", "alert", "emergency"];
const NAME = /^[A-Za-z0-9_.-]{1,128}$/;

export class McpError extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = "McpError";
    this.code = code;
    this.data = data;
  }
}

/**
 * Create an MCP server.
 * @param {object} info
 * @param {string} info.name
 * @param {string} info.version
 * @param {string} [info.title]
 * @param {string} [info.instructions]  shown to the model by most clients
 * @param {number} [info.pageSize]      list page size; unlimited by default
 */
export function createServer(info) {
  if (!info?.name || !info?.version) throw new TypeError("createServer needs { name, version }");
  return new McpServer(info);
}

export class McpServer {
  #info;
  #tools = new Map();
  #resources = new Map();
  #templates = new Map();
  #prompts = new Map();
  #inflight = new Map();
  #transport = null;
  #initialized = false;
  #logLevel = "info";
  #pageSize;

  constructor(info) {
    this.#info = info;
    this.#pageSize = info.pageSize ?? Infinity;
    this.protocolVersion = null;
    this.clientInfo = null;
    this.clientCapabilities = null;
  }

  /**
   * Register a tool. The handler receives validated arguments and a context.
   * Return a string, a value (sent as structured content when outputSchema is set),
   * or a full { content, structuredContent, isError } result.
   */
  tool(def, handler) {
    checkName(def?.name, "tool");
    if (typeof handler !== "function") throw new TypeError(`tool ${def.name}: handler must be a function`);
    const spec = { inputSchema: { type: "object", properties: {} }, ...def };
    if (spec.inputSchema?.type !== "object") throw new TypeError(`tool ${def.name}: inputSchema must be an object schema`);
    return this.#register(this.#tools, "tools", def.name, { spec, handler });
  }

  /** Register a fixed resource, identified by its URI. */
  resource(def, handler) {
    if (!def?.uri || !def?.name) throw new TypeError("resource needs { uri, name }");
    return this.#register(this.#resources, "resources", def.uri, { spec: def, handler });
  }

  /** Register a resource template, e.g. { uriTemplate: "notes://{id}" }. */
  resourceTemplate(def, handler) {
    if (!def?.uriTemplate || !def?.name) throw new TypeError("resourceTemplate needs { uriTemplate, name }");
    const names = [];
    const source = def.uriTemplate.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{(\w+)\}/g, (_, n) => { names.push(n); return "([^/]+)"; });
    const match = (uri) => {
      const m = new RegExp(`^${source}$`).exec(uri);
      return m && Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
    };
    return this.#register(this.#templates, "resources", def.uriTemplate, { spec: def, handler, match });
  }

  /** Register a prompt. The handler returns a string, a message list, or { description, messages }. */
  prompt(def, handler) {
    checkName(def?.name, "prompt");
    return this.#register(this.#prompts, "prompts", def.name, { spec: { arguments: [], ...def }, handler });
  }

  /** Send a log message to the client, subject to the level it set. */
  log(level, data, logger) {
    if (!LOG_LEVELS.includes(level)) throw new RangeError(`unknown log level ${level}`);
    if (LOG_LEVELS.indexOf(level) < LOG_LEVELS.indexOf(this.#logLevel)) return;
    this.#notify("notifications/message", { level, data, ...(logger ? { logger } : {}) });
  }

  /** Serve over stdin and stdout. console.log is redirected to stderr so it cannot corrupt the stream. */
  listen(options = {}) {
    if (options.guardStdout !== false) console.log = console.error;
    return this.connect(stdioTransport(options));
  }

  /** Serve over any transport: { start(onMessage, onClose), send(message), close() }. */
  connect(transport) {
    if (this.#transport) throw new Error("server is already connected");
    this.#transport = transport;
    transport.start((message) => this.#receive(message), () => this.#closed());
    return this;
  }

  close() {
    this.#transport?.close();
    this.#closed();
  }

  #closed() {
    for (const controller of this.#inflight.values()) controller.abort(new Error("connection closed"));
    this.#inflight.clear();
    this.#transport = null;
    this.#initialized = false;
  }

  #register(map, kind, key, entry) {
    if (map.has(key)) throw new Error(`${kind}: ${key} is already registered`);
    map.set(key, entry);
    this.#listChanged(kind);
    return { remove: () => { if (map.delete(key)) this.#listChanged(kind); } };
  }

  #listChanged(kind) {
    if (this.#initialized) this.#notify(`notifications/${kind}/list_changed`);
  }

  #send(message) {
    this.#transport?.send(message);
  }

  #notify(method, params) {
    this.#send(params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params });
  }

  #reply(id, result) {
    this.#send({ jsonrpc: "2.0", id, result });
  }

  #fail(id, code, message, data) {
    this.#send({ jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } });
  }

  async #receive(message) {
    if (message instanceof SyntaxError) return this.#fail(null, ErrorCode.ParseError, "parse error");
    if (Array.isArray(message)) return this.#fail(null, ErrorCode.InvalidRequest, "batch requests are not supported");
    if (message === null || typeof message !== "object" || message.jsonrpc !== "2.0") {
      return this.#fail(message?.id ?? null, ErrorCode.InvalidRequest, "invalid request");
    }
    const { id, method, params } = message;
    if (method === undefined) return; // a response; this server sends no requests
    if (id === undefined) return this.#notification(method, params);
    if (typeof id !== "string" && typeof id !== "number") return this.#fail(null, ErrorCode.InvalidRequest, "id must be a string or number");

    const controller = new AbortController();
    this.#inflight.set(id, controller);
    try {
      const result = await this.#request(method, params ?? {}, id, controller.signal);
      if (!controller.signal.aborted) this.#reply(id, result);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof McpError) this.#fail(id, err.code, err.message, err.data);
      else this.#fail(id, ErrorCode.InternalError, err?.message ?? "internal error");
    } finally {
      this.#inflight.delete(id);
    }
  }

  #notification(method, params) {
    if (method === "notifications/initialized") this.#initialized = true;
    else if (method === "notifications/cancelled") this.#inflight.get(params?.requestId)?.abort(new Error(params?.reason ?? "cancelled"));
  }

  async #request(method, params, id, signal) {
    if (method === "initialize") return this.#initialize(params);
    if (method === "ping") return {};
    if (!this.protocolVersion) throw new McpError(ErrorCode.InvalidRequest, "server not initialized");

    const ctx = this.#context(params, id, signal);
    switch (method) {
      case "tools/list": return this.#page("tools", [...this.#tools.values()].map((t) => t.spec), params.cursor);
      case "tools/call": return this.#callTool(params, ctx);
      case "resources/list": return this.#page("resources", [...this.#resources.values()].map((r) => r.spec), params.cursor);
      case "resources/templates/list": return this.#page("resourceTemplates", [...this.#templates.values()].map((r) => r.spec), params.cursor);
      case "resources/read": return this.#readResource(params, ctx);
      case "prompts/list": return this.#page("prompts", [...this.#prompts.values()].map((p) => p.spec), params.cursor);
      case "prompts/get": return this.#getPrompt(params, ctx);
      case "logging/setLevel": return this.#setLevel(params);
      default: throw new McpError(ErrorCode.MethodNotFound, `method not found: ${method}`);
    }
  }

  #initialize(params) {
    const requested = params.protocolVersion;
    this.protocolVersion = PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0];
    this.clientInfo = params.clientInfo ?? null;
    this.clientCapabilities = params.capabilities ?? {};
    const { name, version, title, instructions } = this.#info;
    return {
      protocolVersion: this.protocolVersion,
      capabilities: {
        tools: { listChanged: true },
        resources: { listChanged: true },
        prompts: { listChanged: true },
        logging: {},
      },
      serverInfo: { name, version, ...(title ? { title } : {}) },
      ...(instructions ? { instructions } : {}),
    };
  }

  #context(params, id, signal) {
    const token = params?._meta?.progressToken;
    let last = -Infinity;
    return {
      requestId: id,
      signal,
      log: (level, data, logger) => this.log(level, data, logger),
      progress: (progress, total, message) => {
        if (token === undefined || signal.aborted || !(progress > last)) return;
        last = progress;
        this.#notify("notifications/progress", {
          progressToken: token, progress,
          ...(total !== undefined ? { total } : {}),
          ...(message !== undefined ? { message } : {}),
        });
      },
    };
  }

  #page(key, items, cursor) {
    let start = 0;
    if (cursor !== undefined) {
      start = Number.parseInt(Buffer.from(String(cursor), "base64url").toString(), 10);
      if (!Number.isInteger(start) || start < 0 || start > items.length) throw new McpError(ErrorCode.InvalidParams, "invalid cursor");
    }
    const end = Math.min(items.length, start + this.#pageSize);
    const result = { [key]: items.slice(start, end) };
    if (end < items.length) result.nextCursor = Buffer.from(String(end)).toString("base64url");
    return result;
  }

  async #callTool({ name, arguments: args = {} }, ctx) {
    const tool = this.#tools.get(name);
    if (!tool) throw new McpError(ErrorCode.InvalidParams, `unknown tool: ${name}`);
    // Bad arguments are reported as a tool error, so the model can read it and correct the call.
    const problems = validate(tool.spec.inputSchema, args);
    if (problems.length) return toolError(`invalid arguments: ${problems.join("; ")}`);

    let value;
    try {
      value = await tool.handler(args, ctx);
    } catch (err) {
      return toolError(err?.message ?? String(err));
    }
    return toolResult(value, tool.spec, name);
  }

  async #readResource({ uri }, ctx) {
    if (typeof uri !== "string") throw new McpError(ErrorCode.InvalidParams, "uri is required");
    const fixed = this.#resources.get(uri);
    if (fixed) return { contents: toContents(await fixed.handler(uri, ctx), uri, fixed.spec.mimeType) };
    for (const t of this.#templates.values()) {
      const vars = t.match(uri);
      if (vars) return { contents: toContents(await t.handler(uri, vars, ctx), uri, t.spec.mimeType) };
    }
    throw new McpError(ErrorCode.ResourceNotFound, "resource not found", { uri });
  }

  async #getPrompt({ name, arguments: args = {} }, ctx) {
    const prompt = this.#prompts.get(name);
    if (!prompt) throw new McpError(ErrorCode.InvalidParams, `unknown prompt: ${name}`);
    const missing = prompt.spec.arguments.filter((a) => a.required && args[a.name] === undefined).map((a) => a.name);
    if (missing.length) throw new McpError(ErrorCode.InvalidParams, `missing required arguments: ${missing.join(", ")}`);
    const value = await prompt.handler(args, ctx);
    if (typeof value === "string") return { messages: [{ role: "user", content: { type: "text", text: value } }] };
    if (Array.isArray(value)) return { messages: value };
    return value;
  }

  #setLevel({ level }) {
    if (!LOG_LEVELS.includes(level)) throw new McpError(ErrorCode.InvalidParams, `unknown log level: ${level}`);
    this.#logLevel = level;
    return {};
  }
}

function checkName(name, kind) {
  if (typeof name !== "string" || !NAME.test(name)) {
    throw new TypeError(`${kind} name must be 1 to 128 characters of A-Z, a-z, 0-9, _, - or .`);
  }
}

function toolError(text) {
  return { content: [{ type: "text", text }], isError: true };
}

function toolResult(value, spec, name) {
  if (value === undefined) return { content: [] };
  if (typeof value === "string") return { content: [{ type: "text", text: value }] };
  if (value && typeof value === "object" && Array.isArray(value.content)) return value;
  if (spec.outputSchema) {
    const problems = validate(spec.outputSchema, value, "result");
    if (problems.length) throw new McpError(ErrorCode.InternalError, `tool ${name} returned invalid output: ${problems.join("; ")}`);
    return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
  }
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function toContents(value, uri, mimeType) {
  const list = Array.isArray(value) ? value : [value];
  return list.map((item) => {
    const base = { uri, ...(mimeType ? { mimeType } : {}) };
    if (typeof item === "string") return { ...base, text: item };
    if (item instanceof Uint8Array) return { ...base, blob: Buffer.from(item).toString("base64") };
    return { ...base, ...item };
  });
}
