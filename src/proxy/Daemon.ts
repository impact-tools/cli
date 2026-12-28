import type { HttpClient } from "effect/http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { Console, Effect, type FileSystem } from "effect";
import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";

import type { Connection } from "../config/Connection.ts";

import { version } from "../../package.json";
import { fetchUsage } from "../api/Usage.ts";
import { loginId } from "../auth/Identity.ts";
import { codexProxy, UpstreamError } from "../clients/codex/Proxy.ts";
import { configFile, daemonConnection } from "../config/Credentials.ts";
import { CliError } from "../Errors.ts";
import { controlAuthorization, proxyStatus, SHUTDOWN_PATH, STATUS_PATH, type ProxyStatus } from "./Control.ts";
import { requireSetup, upgradeProxySetup } from "./State.ts";

const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", connection: "close" });
  response.end(JSON.stringify(body));
};

/** Codex and the CLI's authenticated control routes share one loopback HTTPS listener. */
export const serveProxy = Effect.fn("serveProxy")(function* () {
  const existing = yield* requireSetup;
  if (existing.config.version === 1 && (yield* proxyStatus(existing)))
    return yield* new CliError({ message: "The previous proxy is still running. Run impact proxy restart." });
  const setup = yield* upgradeProxySetup(existing);
  const codex = setup.codex!;
  let shutdown!: () => void;
  const stopped = new Promise<void>((resolve) => {
    shutdown = resolve;
  });
  const run = Effect.runPromiseWith(yield* Effect.context<FileSystem.FileSystem | HttpClient.HttpClient>());
  const credentialState = { bootstrap: !existsSync(configFile()) };
  const login = () => run(daemonConnection(credentialState));

  // Read the saved login on every request. Only the identity for that login is cached.
  type Account = NonNullable<ProxyStatus["account"]>;
  let cached: { login: string; account: Promise<Account> } | undefined;
  const identity = (connection: Connection) => {
    const id = loginId(connection);
    if (cached?.login === id) return cached.account;
    const account = run(fetchUsage(connection, "20 seconds")).then((usage) => {
      if (!usage.account) throw new Error("Missing Impact account.");
      return usage.account;
    });
    cached = { login: id, account };
    account.catch(() => {
      if (cached?.account === account) cached = undefined;
    });
    return account;
  };

  const startedAt = new Date().toISOString();
  const status = async (): Promise<ProxyStatus> => {
    const base = { pid: process.pid, version, startedAt, port: codex.port };
    const connection = await login().catch(() => undefined);
    if (!connection) return base;
    const account = await Promise.race([
      identity(connection).catch(() => undefined),
      new Promise<undefined>((resolve) => setTimeout(resolve, 2000).unref()),
    ]);
    return { ...base, login: loginId(connection), baseUrl: connection.baseUrl, account };
  };

  const credential = Buffer.from(controlAuthorization(setup.config));
  const control = (request: IncomingMessage, response: ServerResponse) => {
    const path = request.url?.split("?")[0];
    if (path !== STATUS_PATH && path !== SHUTDOWN_PATH) return false;
    request.resume();
    const candidate = Buffer.from(request.headers["proxy-authorization"] ?? "");
    if (candidate.length !== credential.length || !timingSafeEqual(candidate, credential)) {
      response.writeHead(407, { connection: "close", "proxy-authenticate": 'Basic realm="Impact"' }).end();
    } else if (path === SHUTDOWN_PATH && request.method === "POST") {
      json(response, 202, { ok: true });
      setImmediate(shutdown);
    } else if (path === STATUS_PATH && request.method === "GET") {
      status().then(
        (body) => json(response, 200, body),
        () => json(response, 503, { error: "Cannot read the proxy status." }),
      );
    } else response.writeHead(405).end();
    return true;
  };

  yield* codexProxy(
    async () => {
      const connection = await login().catch(() => {
        throw new UpstreamError(401, "Sign in with impact login.");
      });
      const account = await identity(connection).catch(() => {
        throw new UpstreamError(502, "Cannot read the Impact account.");
      });
      return { connection, accountId: account.id };
    },
    { tls: codex.tls, port: codex.port, prefix: codex.prefix, control },
  );
  yield* Console.log(`${startedAt} Impact proxy ${version} for Codex on 127.0.0.1:${codex.port}`);
  return yield* Effect.promise(() => stopped);
}, Effect.scoped);
