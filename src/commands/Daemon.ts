import { Console, Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { existsSync, readFileSync, statSync } from "node:fs";
import { open, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { daemonDirectory, installBinary, resolveBinary, type DaemonBinary } from "../daemon/Binary.ts";
import {
  apiArguments,
  installedService,
  installService,
  readStatus,
  removeService,
  runImpactd,
  startDaemon,
  stopDaemon,
  isRunning,
} from "../daemon/Launch.ts";
import { DAEMON_RELEASE } from "../daemon/Release.ts";
import { logPaths, type ServiceKind } from "../daemon/Service.ts";
import { CliError } from "../Errors.ts";
import { Output } from "../ui/Output.ts";

const SERVICE_NAMES: Record<ServiceKind, string> = {
  launchd: "launchd agent",
  systemd: "systemd user unit",
  schtasks: "Task Scheduler task",
};

/** Ends the command with impactd's own exit code; impactd already said why. */
const exitWith = (code: number) =>
  Effect.sync(() => {
    if (code !== 0) process.exitCode = code;
  });

const where = (binary: DaemonBinary) =>
  binary.version === undefined ? `${binary.path} (IMPACT_DAEMON_BIN)` : binary.path;

const install = Command.make(
  "install",
  {
    service: Flag.Boolean("service").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Also start impactd at login (launchd, systemd --user or Task Scheduler) and start it now"),
    ),
  },
  Effect.fn(function* ({ service }) {
    const output = yield* Output;
    yield* output.start("Install impactd");
    const binary: DaemonBinary = process.env.IMPACT_DAEMON_BIN
      ? yield* resolveBinary({ install: false })
      : yield* installBinary().pipe(
          Effect.tap((result) =>
            output.notice(
              result.installed ? "success" : "primary",
              result.installed
                ? `Installed impactd ${result.version}; its SHA-256 matches this CLI's pin.`
                : `impactd ${result.version} is installed.`,
            ),
          ),
        );
    yield* output.rows([["Binary", where(binary)]]);
    if (!service) {
      const registered = (yield* readStatus(binary)).machine !== null;
      return yield* output.line(
        registered
          ? "Next: impact daemon start, or impact daemon install --service to start it at login."
          : "Next: impact daemon login registers this machine.",
      );
    }
    const installed = yield* installService(binary);
    yield* output.notice("success", `Installed the ${SERVICE_NAMES[installed.kind]} and started impactd.`);
    yield* output.rows([
      ["Unit", installed.unit],
      ["PATH", installed.path],
    ]);
    if (installed.kind === "systemd")
      yield* output.line(
        "On a server without a desktop login, run loginctl enable-linger $USER so impactd keeps running after you log out.",
      );
  }),
).pipe(
  Command.withDescription("Download and verify impactd into ~/.impact/bin, optionally as a login service"),
  Command.withShortDescription("Download impactd"),
);

const uninstall = Command.make(
  "uninstall",
  {},
  Effect.fn(function* () {
    const output = yield* Output;
    yield* output.start("Uninstall impactd");
    const binary = yield* resolveBinary({ install: false }).pipe(Effect.option);
    if (binary._tag === "Some") {
      const status = yield* readStatus(binary.value);
      if (isRunning(status)) yield* stopDaemon(binary.value);
      if (status.machine !== null)
        yield* output.line(
          `This machine stays registered as ${status.machine.name}: its credentials stay in ~/.impactd until impact daemon logout, and Settings → Machines on the web revokes it.`,
        );
    }
    const removed = yield* removeService();
    if (removed) yield* output.notice("success", `Removed the ${SERVICE_NAMES[removed.kind]} (${removed.unit}).`);
    if (!process.env.IMPACT_DAEMON_BIN) {
      const directory = daemonDirectory();
      const names = yield* Effect.promise(() => readdir(directory).catch(() => [] as string[]));
      const ours = names.filter((name) => name === "impactd" || name === "impactd.exe" || name.startsWith(".impactd-"));
      yield* Effect.tryPromise({
        try: () => Promise.all(ours.map((name) => rm(join(directory, name), { force: true }))),
        catch: () => new CliError({ message: `Cannot delete impactd from ${directory}.` }),
      });
      yield* output.notice(
        ours.length ? "success" : "primary",
        ours.length ? `Deleted impactd from ${directory}.` : "impactd was not installed.",
      );
    }
  }),
).pipe(
  Command.withDescription("Stop impactd, remove its login service and delete the binary"),
  Command.withShortDescription("Remove impactd"),
);

const start = Command.make(
  "start",
  {},
  Effect.fn(function* () {
    const output = yield* Output;
    yield* output.start("Start impactd");
    const binary = yield* resolveBinary({ install: true });
    const result = yield* startDaemon(binary);
    const version = result.status.version ?? "?";
    if (result.action === "running") yield* output.notice("primary", `impactd ${version} is already running.`);
    else if (result.action === "restarted")
      yield* output.notice("success", `Restarted impactd: ${result.previous ?? "another version"} → ${version}.`);
    else
      yield* output.notice(
        "success",
        result.service
          ? `Started impactd ${version} through its ${SERVICE_NAMES[result.service]}.`
          : `Started impactd ${version} in the background.`,
      );
    yield* output.rows([
      ["State", result.status.state],
      ...(result.status.machine ? [["Machine", result.status.machine.name] as const] : []),
      ["Binary", where(binary)],
      ["Log", logPaths().log],
    ]);
  }),
).pipe(
  Command.withDescription("Start impactd (installing the pinned build first), or restart it at another version"),
  Command.withShortDescription("Start in the background"),
);

const stop = Command.make(
  "stop",
  {},
  Effect.fn(function* () {
    const binary = yield* resolveBinary({ install: false });
    yield* exitWith(yield* runImpactd(binary, ["stop"]));
  }),
).pipe(Command.withDescription("Stop the running impactd"), Command.withShortDescription("Stop"));

const statusCommand = Effect.fn(function* (json: boolean) {
  const output = yield* Output;
  const binary = yield* resolveBinary({ install: false }).pipe(
    Effect.catchTag("CliError", (error) =>
      json
        ? Console.log(JSON.stringify({ state: "not-installed", message: error.message })).pipe(Effect.as(undefined))
        : output.notice("warning", error.message).pipe(Effect.as(undefined)),
    ),
  );
  if (!binary) return;
  if (!json) {
    const service = installedService();
    yield* output.rows([
      ["Binary", where(binary)],
      ["Pinned", DAEMON_RELEASE.version],
      ["Service", service ? SERVICE_NAMES[service] : "None · impact daemon install --service"],
    ]);
  }
  yield* exitWith(yield* runImpactd(binary, json ? ["status", "--json"] : ["status"]));
});

const status = Command.make(
  "status",
  { json: Flag.Boolean("json").pipe(Flag.withDefault(false), Flag.withDescription("Print impactd's report as JSON")) },
  ({ json }) => statusCommand(json),
).pipe(
  Command.withDescription("Show whether impactd runs and as which machine"),
  Command.withShortDescription("Show status"),
);

/** The daemon's own log once it writes one, before that what it printed to the console. */
const logFile = () => {
  const paths = logPaths();
  return existsSync(paths.log) ? paths.log : paths.console;
};

const tail = (text: string, lines: number) => {
  const all = text.split("\n");
  if (all.at(-1) === "") all.pop();
  return all.slice(-lines).join("\n");
};

const logs = Command.make(
  "logs",
  {
    follow: Flag.Boolean("follow").pipe(
      Flag.withAlias("f"),
      Flag.withDefault(false),
      Flag.withDescription("Keep printing new lines"),
    ),
    lines: Flag.Int("lines").pipe(Flag.withAlias("n"), Flag.withDefault(50), Flag.withDescription("Lines to show")),
  },
  Effect.fn(function* ({ follow, lines }) {
    const path = logFile();
    if (!existsSync(path) && !follow) return yield* (yield* Output).line(`No impactd log yet (${path}).`);
    const text = yield* Effect.sync(() => (existsSync(path) ? readFileSync(path, "utf8") : ""));
    if (text) yield* Console.log(tail(text, Math.max(0, lines)));
    if (!follow) return;
    let offset = Buffer.byteLength(text);
    for (;;) {
      yield* Effect.sleep("500 millis");
      const size = yield* Effect.sync(() => (existsSync(path) ? statSync(path).size : 0));
      if (size < offset) offset = 0; // rotated or rewritten by a new start
      if (size === offset) continue;
      const chunk = yield* Effect.promise(async () => {
        const file = await open(path, "r");
        try {
          const buffer = Buffer.alloc(size - offset);
          await file.read(buffer, 0, buffer.length, offset);
          return buffer;
        } finally {
          await file.close();
        }
      });
      offset = size;
      yield* Effect.sync(() => process.stdout.write(chunk));
    }
  }),
).pipe(Command.withDescription("Print impactd's log, ~/.impactd/logs"), Command.withShortDescription("Show the log"));

const login = Command.make(
  "login",
  {
    token: Flag.Boolean("token").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Register with a join token from Settings → Machines instead of the browser"),
    ),
  },
  Effect.fn(function* ({ token }) {
    const binary = yield* resolveBinary({ install: true });
    yield* exitWith(yield* runImpactd(binary, ["login", ...(token ? ["--token"] : []), ...apiArguments()]));
  }),
).pipe(
  Command.withDescription("Register this machine with Impact"),
  Command.withShortDescription("Register this machine"),
);

const logout = Command.make(
  "logout",
  {},
  Effect.fn(function* () {
    const binary = yield* resolveBinary({ install: false });
    yield* exitWith(yield* runImpactd(binary, ["logout"]));
  }),
).pipe(
  Command.withDescription("Stop impactd and delete this machine's credentials"),
  Command.withShortDescription("Delete this machine's credentials"),
);

export const daemon = Command.make("daemon", {}, () => statusCommand(false)).pipe(
  Command.withSubcommands([login, start, stop, status, logs, install, uninstall, logout]),
  Command.withDescription("impactd runs Impact Code's agent on this machine for the web app"),
  Command.withShortDescription("Impact Code daemon on this machine"),
);
