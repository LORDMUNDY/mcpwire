export type JsonSchema = boolean | {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  enum?: unknown[];
  const?: unknown;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  description?: string;
  [keyword: string]: unknown;
};

export type ObjectSchema = Exclude<JsonSchema, boolean> & { type: "object" };

export type LogLevel = "debug" | "info" | "notice" | "warning" | "error" | "critical" | "alert" | "emergency";

export interface RequestContext {
  /** JSON-RPC id of the request being served. */
  requestId: string | number;
  /** Aborted when the client cancels the request or the connection closes. */
  signal: AbortSignal;
  /** Send a log message to the client, subject to the level it set. */
  log(level: LogLevel, data: unknown, logger?: string): void;
  /** Report progress. Sent only if the client asked for it; must increase. */
  progress(progress: number, total?: number, message?: string): void;
}

export type TextContent = { type: "text"; text: string; annotations?: Record<string, unknown> };
export type ImageContent = { type: "image"; data: string; mimeType: string; annotations?: Record<string, unknown> };
export type AudioContent = { type: "audio"; data: string; mimeType: string; annotations?: Record<string, unknown> };
export type ResourceLinkContent = { type: "resource_link"; uri: string; name: string; mimeType?: string; description?: string };
export type EmbeddedResourceContent = { type: "resource"; resource: ResourceContents };
export type Content = TextContent | ImageContent | AudioContent | ResourceLinkContent | EmbeddedResourceContent;

export interface ToolResult {
  content: Content[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDefinition {
  /** 1 to 128 characters of A-Z, a-z, 0-9, _, - or . */
  name: string;
  title?: string;
  description?: string;
  /** Object schema for the arguments. Defaults to an empty object schema. */
  inputSchema?: ObjectSchema;
  /** When set, returned values are validated and sent as structured content. */
  outputSchema?: ObjectSchema;
  annotations?: ToolAnnotations;
}

export type ToolHandler<A = any> = (args: A, ctx: RequestContext) =>
  string | ToolResult | object | unknown[] | number | boolean | null | undefined |
  Promise<string | ToolResult | object | unknown[] | number | boolean | null | undefined>;

export interface ResourceDefinition {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

export interface ResourceTemplateDefinition {
  /** e.g. "notes://{id}"; each {name} matches one path segment. */
  uriTemplate: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

export type ResourceContents = { uri: string; mimeType?: string } & ({ text: string } | { blob: string });

/** A string becomes text, a Uint8Array becomes a base64 blob, an object is merged into the contents. */
export type ResourceValue = string | Uint8Array | { text: string; mimeType?: string } | { blob: string; mimeType?: string };

export interface PromptArgument {
  name: string;
  description?: string;
  required?: boolean;
}

export interface PromptDefinition {
  name: string;
  title?: string;
  description?: string;
  arguments?: PromptArgument[];
}

export interface PromptMessage {
  role: "user" | "assistant";
  content: Content;
}

export type PromptValue = string | PromptMessage[] | { description?: string; messages: PromptMessage[] };

export interface Registration {
  /** Unregister; notifies the client that the list changed. */
  remove(): void;
}

export interface Transport {
  start(onMessage: (message: unknown) => void, onClose: () => void): void;
  send(message: unknown): void;
  close(): void;
}

export interface ServerInfo {
  name: string;
  version: string;
  title?: string;
  /** Guidance for the model; most clients add it to the system prompt. */
  instructions?: string;
  /** List page size. Unlimited by default. */
  pageSize?: number;
}

export declare const PROTOCOL_VERSIONS: readonly string[];

export declare const ErrorCode: Readonly<{
  ParseError: -32700;
  InvalidRequest: -32600;
  MethodNotFound: -32601;
  InvalidParams: -32602;
  InternalError: -32603;
  ResourceNotFound: -32002;
}>;

export class McpError extends Error {
  constructor(code: number, message: string, data?: unknown);
  readonly code: number;
  readonly data?: unknown;
}

export class McpServer {
  constructor(info: ServerInfo);
  /** Negotiated protocol version, null until initialized. */
  readonly protocolVersion: string | null;
  readonly clientInfo: { name: string; version: string; [key: string]: unknown } | null;
  readonly clientCapabilities: Record<string, unknown> | null;
  tool<A = any>(definition: ToolDefinition, handler: ToolHandler<A>): Registration;
  resource(definition: ResourceDefinition, handler: (uri: string, ctx: RequestContext) => ResourceValue | ResourceValue[] | Promise<ResourceValue | ResourceValue[]>): Registration;
  resourceTemplate(definition: ResourceTemplateDefinition, handler: (uri: string, vars: Record<string, string>, ctx: RequestContext) => ResourceValue | ResourceValue[] | Promise<ResourceValue | ResourceValue[]>): Registration;
  prompt<A extends Record<string, string> = Record<string, string>>(definition: PromptDefinition, handler: (args: A, ctx: RequestContext) => PromptValue | Promise<PromptValue>): Registration;
  log(level: LogLevel, data: unknown, logger?: string): void;
  /** Serve over stdin and stdout. Redirects console.log to stderr unless guardStdout is false. */
  listen(options?: { input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream; guardStdout?: boolean }): this;
  connect(transport: Transport): this;
  close(): void;
}

export function createServer(info: ServerInfo): McpServer;

export function stdioTransport(options?: { input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream }): Transport;

/** Two connected in-memory transports: [client side, server side]. */
export function memoryTransportPair(): [Transport, Transport];

export interface Client {
  request<T = any>(method: string, params?: Record<string, unknown>, options?: { progressToken?: string | number }): Promise<T>;
  notify(method: string, params?: Record<string, unknown>): void;
  onNotification(listener: (message: { method: string; params?: any }) => void): () => void;
  initialize(protocolVersion?: string): Promise<{
    protocolVersion: string;
    capabilities: Record<string, unknown>;
    serverInfo: { name: string; version: string; title?: string };
    instructions?: string;
  }>;
  readonly lastRequestId: number;
  close(): void;
}

export function createClient(transport: Transport, options?: { name?: string; version?: string; timeoutMs?: number }): Client;

/** Validate a value against a JSON Schema subset. Returns problems; empty means valid. */
export function validate(schema: JsonSchema | undefined, value: unknown, path?: string): string[];
