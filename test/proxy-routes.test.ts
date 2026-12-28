import type { AddressInfo } from "node:net";

import { assert, describe, expect, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { request } from "node:https";
import { join } from "node:path";

import { CLI_VERSION, VERSION_HEADER } from "@/api/Http.ts";
import { codexProxy, route } from "@/clients/codex/Proxy.ts";
import { CODEX_ROUTES } from "@/clients/codex/Routes.ts";
import { loopbackCertificate } from "@/clients/codex/Tls.ts";

const server = join(import.meta.dirname, "../../packages/server/src/v1");
const gateway = join(import.meta.dirname, "../../packages/gateway/src/providers/chatgpt/Native.ts");
const hasServerSources = existsSync(server) && existsSync(gateway);
const ROUTE_FILES = ["Routes.ts", "ReadRoutes.ts", "NativeRoutes.ts", "GeminiRoutes.ts", "ResellerRoutes.ts"];
/** The namespaces Impact's API, the Gemini API's own version and Codex's native protocols live under. */
const API_PATH = /^\/(?:v1|v1beta|backend-api\/codex|api\/codex)\//;

const literals = (source: string, name: string) => {
  const list = new RegExp(`${name}\\s*=\\s*\\[([^\\]]*)\\]`).exec(source)?.[1];
  assert.isDefined(list, `cannot find the ${name} list`);
  return [...list!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
};

/**
 * Every API path the server registers, read from its route modules: plain strings, and templates
 * over the `${prefix}` and `${endpoint}` lists the modules iterate.
 */
const serverRoutes = () => {
  const context = literals(readFileSync(gateway, "utf8"), "CODEX_CONTEXT_ENDPOINTS");
  const routes = new Set<string>();
  for (const file of ROUTE_FILES) {
    const source = readFileSync(join(server, file), "utf8");
    for (const [, path] of source.matchAll(/"(\/[^"\s]*)"/g))
      if (API_PATH.test(path!) && !path!.endsWith("/")) routes.add(path!);
    const prefixes = [...source.matchAll(/\(\[([^\]]*)\] as const\)\.flatMap\(\(prefix\)/g)].flatMap((match) =>
      [...match[1]!.matchAll(/"([^"]+)"/g)].map((prefix) => prefix[1]!),
    );
    for (const [, template] of source.matchAll(/`([^`]*\$\{[^`]*)`/g)) {
      const names = [...template!.matchAll(/\$\{(\w+)\}/g)].map((match) => match[1]!);
      if (!template!.startsWith("/") && !template!.startsWith("${prefix}")) continue;
      const values = (name: string) => {
        if (name === "prefix") return prefixes;
        if (name === "endpoint") return context;
        throw new Error(`${file}: teach this test the values of \${${name}} in ${template}`);
      };
      let expanded = [template!];
      for (const name of new Set(names))
        expanded = expanded.flatMap((path) => values(name).map((value) => path.replaceAll(`\${${name}}`, value)));
      for (const path of expanded) if (API_PATH.test(path)) routes.add(path);
    }
  }
  return [...routes].sort();
};

/** API paths outside the Codex allowlist. A final wildcard covers every path below it. */
const CLOSED_CODEX_ROUTES: Readonly<Record<string, string>> = {
  "/v1/chat/completions": "Codex speaks only the Responses API",
  "/v1/messages": "Codex speaks only the Responses API",
  "/v1/messages/count_tokens": "Codex speaks only the Responses API",
  // One model's read, and its Gemini API calls (`POST /v1/models/{model}:generateContent` and the rest).
  "/v1/models/*": "Codex reads the whole catalog and does not call the Gemini API",
  "/v1/usage": "the CLI reads the balance itself; Codex polls /api/codex/usage",
  "/v1/usage/spend": "spending is shown by impact status",
  "/v1/keys/self/revoke": "a client must never revoke the key it runs on",
  "/v1beta/*": "Codex does not call the Gemini API",
  "/v1/videos/*": "Codex does not call the Videos API",
  "/v1/embeddings": "Codex does not call the Embeddings API",
  "/v1/audio/*": "Codex does not call the Audio API",
  "/v1/alpha/*": "server-side context management is off on Impact",
  "/v1/pricing/new-api": "a public price list for trackers; no client calls it",
  "/v1/dashboard/billing/*": "balance probes of New API and one-api relays; no client calls them",
  "/v1/key": "a reseller's client key reads its own balance; no client calls it",
  "/v1/reseller/*": "a reseller's provisioning API, called with a management key from its own server",
  "/backend-api/codex/alpha/*": "server-side context management is off on Impact",
};

const closedBy = (closed: Readonly<Record<string, string>>, path: string) =>
  Object.keys(closed).find((entry) => (entry.endsWith("/*") ? path.startsWith(entry.slice(0, -1)) : entry === path));
/** A route's path as a client sends it: each parameter segment filled in, a literal `:action` after one kept. */
const sample = (path: string) => path.replace(/\/:\w+/g, "/gpt-6.1-sol");

describe.skipIf(!hasServerSources)("proxy routes against the server", () => {
  // The standalone CLI repository has no sibling server or gateway sources. Vitest still evaluates
  // the suite body while registering skipped tests, so avoid reading those optional files here.
  const routes = hasServerSources ? serverRoutes() : [];

  it("reads the server's routes", () => {
    for (const path of [
      "/v1/responses",
      "/v1/images/edits",
      "/backend-api/codex/images/generations",
      "/v1/models/*",
      "/v1beta/models/*",
    ])
      assert.include(routes, path);
    assert.isTrue(routes.some((path) => path.startsWith("/v1/alpha/")));
  });

  it.each(routes)("Codex forwards %s or closes it on purpose", (path) => {
    const forwarded = route(`/nonce${sample(path)}`, "/nonce") !== undefined;
    const closed = closedBy(CLOSED_CODEX_ROUTES, path);
    assert.isTrue(forwarded !== (closed !== undefined), `${path}: forward it or add it to CLOSED_CODEX_ROUTES`);
  });

  it("forwards and closes only routes the server has", () => {
    for (const path of CODEX_ROUTES) assert.include(routes, path, `${path} is forwarded but not served`);
    for (const entry of Object.keys(CLOSED_CODEX_ROUTES))
      assert.isTrue(
        routes.some((path) => closedBy({ [entry]: "" }, path)),
        `${entry} is closed but not served`,
      );
  });
});

describe("Codex proxy paths", () => {
  it("forwards images under both of Codex's bases, and closes what Codex never calls", () => {
    for (const path of ["/v1/images/generations", "/backend-api/codex/images/edits"])
      assert.deepStrictEqual(route(`/n${path}`, "/n"), { forward: path });
    for (const path of [
      "/v1/videos/generations",
      "/v1/videos/41eb9a5f-cbd4-9f21-8d59-79005f1e61b7/content",
      "/v1/embeddings",
      "/v1/audio/transcriptions",
      "/v1/models/gemini-3.8-flash:generateContent",
    ]) {
      assert.isUndefined(route(`/n${path}`, "/n"), path);
      assert.isDefined(closedBy(CLOSED_CODEX_ROUTES, path), path);
    }
  });
});

const upstream = async () => {
  const seen: IncomingHttpHeaders[] = [];
  const listener = createServer((req, res) => {
    seen.push(req.headers);
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"data":[]}');
  });
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  return {
    seen,
    baseUrl: `http://127.0.0.1:${(listener.address() as AddressInfo).port}`,
    close: () => {
      listener.closeAllConnections();
      listener.close();
    },
  };
};

const connection = (baseUrl: string) => ({ baseUrl, apiKey: Redacted.make("Impact-test-key") });

describe("proxied requests", () => {
  it.live("the Codex proxy names the CLI release beside the client's own user-agent", () =>
    Effect.gen(function* () {
      const impact = yield* Effect.promise(upstream);
      yield* Effect.addFinalizer(() => Effect.sync(impact.close));
      const tls = yield* Effect.promise(() => loopbackCertificate(1));
      const proxy = yield* codexProxy(async () => ({ connection: connection(impact.baseUrl), accountId: "account" }), {
        tls,
      });
      const status = yield* Effect.promise(
        () =>
          new Promise<number>((resolve, reject) => {
            const req = request(
              `${proxy.baseUrl}/v1/images/generations`,
              { method: "POST", ca: tls.ca, headers: { "user-agent": "codex-tui/0.160.0" } },
              (res) => {
                res.resume();
                resolve(res.statusCode!);
              },
            );
            req.on("error", reject);
            req.end("{}");
          }),
      );
      expect(status).toBe(200);
      expect(impact.seen).toHaveLength(1);
      expect(impact.seen[0]![VERSION_HEADER]).toBe(CLI_VERSION);
      expect(impact.seen[0]!["user-agent"]).toBe("codex-tui/0.160.0");
    }).pipe(Effect.scoped),
  );
});
