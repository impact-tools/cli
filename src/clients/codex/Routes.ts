import { MCP_SERVER_IDS, MCP_SERVERS } from "@/setup/Mcp.ts";

/**
 * Every Impact route Codex calls, under both of its bases: the provider's `/v1` and the ChatGPT
 * backend's `/backend-api/codex`. The proxy forwards exactly these paths.
 */
const NATIVE = ["models", "responses", "responses/compact", "images/generations", "images/edits"] as const;

export const CODEX_ROUTES: readonly string[] = [
  ...["/v1", "/backend-api/codex"].flatMap((base) => NATIVE.map((path) => `${base}/${path}`)),
  "/api/codex/usage",
];

/** Impact's MCP servers (`impact mcp enable`), which Codex reaches through the proxy so it never holds the key. */
const CODEX_MCP_ROUTES: readonly string[] = MCP_SERVER_IDS.map((server) => MCP_SERVERS[server].path);

const forwarded = new Set([...CODEX_ROUTES, ...CODEX_MCP_ROUTES]);

/** `path` without its query. */
const pathname = (path: string) => path.split("?", 1)[0] ?? path;

/** Whether the proxy forwards `path` (query included) to Impact. */
export const isCodexRoute = (path: string) => forwarded.has(pathname(path));
