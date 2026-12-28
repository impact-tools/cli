import { Effect, Option, Stdio } from "effect";
import { Command, Flag, Prompt } from "effect/cli";

import { version } from "../../package.json";
import { CliError } from "../Errors.ts";
import { proxyStatus, startProxy, stopProxy, type ProxyStatus } from "../proxy/Control.ts";
import { serveProxy } from "../proxy/Daemon.ts";
import { createProxySetup, readProxySetup, requireSetup, upgradeProxySetup, type ProxySetup } from "../proxy/State.ts";
import { Output } from "../ui/Output.ts";

const date = (value: string) => new Date(value).toISOString().slice(0, 10);

const uptime = (since: string) => {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
};

const setupRows = (setup: ProxySetup): ReadonlyArray<readonly [string, string]> => [
  ["Directory", setup.paths.directory],
  ["Codex endpoint", `https://127.0.0.1:${setup.codex!.port}/… (secret path in config.json)`],
  ["Settings", `${setup.paths.config} (owner only)`],
  ["Codex CA", setup.paths.codexCa],
  ["Codex CA SHA-256", setup.codex!.ca.fingerprint256],
  ["Codex certificate", `${setup.paths.codexCertificate} · key ${setup.paths.codexKey} · 127.0.0.1`],
  ["Valid until", date(setup.codex!.certificate.validTo)],
  ["Log", setup.paths.log],
];

const statusRows = (setup: ProxySetup, status: ProxyStatus): ReadonlyArray<readonly [string, string]> => [
  ["State", `Running · PID ${status.pid} · ${uptime(status.startedAt)}`],
  ["Codex endpoint", status.codexPort ? `127.0.0.1:${status.codexPort}` : "Run impact proxy restart to serve Codex"],
  ["Account", status.account?.email ?? (status.login ? "Not loaded yet" : "Not signed in · impact login")],
  ...(status.baseUrl ? [["Endpoint", status.baseUrl] as const] : []),
  ["Version", status.version],
  ["Log", setup.paths.log],
];

/** Offers to start the proxy after setup; never asks without an interactive terminal. */
const offerStart = (setup: ProxySetup) =>
  Effect.gen(function* () {
    const output = yield* Output;
    const stdio = yield* Stdio.Stdio;
    if ((yield* proxyStatus(setup)) !== undefined) return;
    if (!(yield* stdio.stdinIsTerminal) || !process.stdout.isTTY)
      return yield* output.line("Next: impact proxy start, then impact codex");
    const start = yield* Prompt.Confirm({ message: "Start the proxy now?", initial: false }).pipe(
      Effect.catchTag("QuitError", () => Effect.succeed(false)),
    );
    if (!start) return yield* output.line("Start it later with impact proxy start.");
    const { status } = yield* startProxy(setup);
    yield* output.notice("success", "Started in the background.");
    yield* output.rows(statusRows(setup, status));
  });

const versionNotice = (status: ProxyStatus) =>
  Effect.gen(function* () {
    if (status.version !== version)
      yield* (yield* Output).notice(
        "warning",
        `The running proxy is v${status.version}; this CLI is v${version}. Run impact proxy restart.`,
      );
  });

const showStatus = Effect.fn(function* () {
  const output = yield* Output;
  yield* output.start("Impact proxy");
  const setup = yield* readProxySetup;
  if (!setup) return yield* output.notice("warning", "Not set up. Run impact proxy setup.");
  const status = yield* proxyStatus(setup);
  if (!status) {
    yield* output.notice("warning", "Stopped. Start it with impact proxy start.");
    return yield* output.rows([
      ["Codex endpoint", setup.codex ? `127.0.0.1:${setup.codex.port}` : "Added on next start"],
      ["Log", setup.paths.log],
    ]);
  }
  yield* output.rows(statusRows(setup, status));
  yield* versionNotice(status);
});

const setup = Command.make(
  "setup",
  {
    port: Flag.Int("port").pipe(Flag.optional, Flag.withDescription("Codex loopback port (automatic by default)")),
    force: Flag.Boolean("force").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Replace the Codex certificate and proxy settings"),
    ),
  },
  Effect.fn(function* ({ port, force }) {
    const output = yield* Output;
    yield* output.start("Impact proxy setup");
    const requested = Option.getOrUndefined(port);
    if (requested !== undefined && (!Number.isInteger(requested) || requested < 1 || requested > 65_535))
      return yield* new CliError({ message: "Use a proxy port between 1 and 65535." });
    const existing = yield* readProxySetup.pipe(
      Effect.catchTag("CliError", (error) => (force ? Effect.void : Effect.fail(error))),
    );
    if (existing && !force) {
      if (existing.config.version === 1 && (yield* proxyStatus(existing)))
        return yield* output.notice("warning", "Run impact proxy restart to upgrade the running proxy.");
      const setup = yield* upgradeProxySetup(existing);
      yield* output.notice(
        "primary",
        setup === existing ? "Already set up. Use --force to replace the setup." : "Updated the proxy setup.",
      );
      yield* output.rows(setupRows(setup));
      return yield* offerStart(setup);
    }
    if (existing && (yield* proxyStatus(existing)))
      return yield* new CliError({ message: "Stop the proxy before replacing its setup: impact proxy stop." });
    const created = yield* createProxySetup(requested);
    yield* output.notice("success", existing ? "Replaced the proxy setup. Reopen Codex." : "Created the proxy setup.");
    yield* output.rows(setupRows(created));
    yield* output.line("Codex uses this CA through CODEX_CA_CERTIFICATE. System trust is unchanged.");
    yield* offerStart(created);
  }),
).pipe(
  Command.withDescription("Create the Codex proxy certificate and settings"),
  Command.withShortDescription("Create certificates and settings"),
);

const start = Command.make(
  "start",
  {},
  Effect.fn(function* () {
    const output = yield* Output;
    yield* output.start("Start the Impact proxy");
    const setup = yield* requireSetup;
    const { status, started } = yield* startProxy(setup);
    yield* output.notice(started ? "success" : "primary", started ? "Started in the background." : "Already running.");
    yield* output.rows(statusRows(setup, status));
    yield* versionNotice(status);
  }),
).pipe(
  Command.withDescription("Start the proxy in the background"),
  Command.withShortDescription("Start in the background"),
);

const stop = Command.make(
  "stop",
  {},
  Effect.fn(function* () {
    const output = yield* Output;
    yield* output.start("Stop the Impact proxy");
    const setup = yield* requireSetup;
    const stopped = yield* stopProxy(setup);
    yield* output.notice(
      stopped ? "success" : "primary",
      stopped ? `Stopped PID ${stopped.pid}. Codex can reconnect when the proxy starts again.` : "Not running.",
    );
  }),
).pipe(Command.withDescription("Stop the background proxy"), Command.withShortDescription("Stop"));

const restart = Command.make(
  "restart",
  {},
  Effect.fn(function* () {
    const output = yield* Output;
    yield* output.start("Restart the Impact proxy");
    const setup = yield* requireSetup;
    yield* stopProxy(setup);
    const { status } = yield* startProxy(setup);
    yield* output.notice("success", "Restarted. Codex reconnects on its next request.");
    yield* output.rows(statusRows(setup, status));
  }),
).pipe(Command.withDescription("Restart the Codex proxy"), Command.withShortDescription("Restart"));

const status = Command.make("status", {}, showStatus).pipe(
  Command.withDescription("Show whether the proxy runs and what it serves"),
  Command.withShortDescription("Show status"),
);

const run = Command.make("run", {}, serveProxy).pipe(
  Command.withDescription("Run the proxy in the foreground; impact proxy start runs this in the background"),
  Command.withShortDescription("Run in the foreground"),
);

export const proxy = Command.make("proxy", {}, showStatus).pipe(
  Command.withSubcommands([setup, start, stop, restart, status, run]),
  Command.withDescription("Background proxy that connects Codex to Impact"),
  Command.withShortDescription("Background proxy for Codex"),
);
