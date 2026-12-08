/**
 * Runs impactd: its own commands (`login`, `logout`, `status`, `stop`, `info`) with the terminal or with captured
 * output, `impactd run` detached or through the login service, and the restart when the running daemon is another
 * version than the binary this CLI resolved. Every child gets a clean environment ({@link cleanEnvironment}).
 */
import { Effect, Schema } from "effect";
import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, open, rm, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname } from "node:path";

import type { DaemonBinary } from "./Binary.ts";

import { CliError } from "../Errors.ts";
import {
  cleanEnvironment,
  loginShellPath,
  logPaths,
  serviceCommands,
  serviceFiles,
  serviceKind,
  servicePaths,
  userHome,
  type ServiceKind,
  type ServiceSpec,
} from "./Service.ts";

/** impactd's exit code for "this machine needs `impact daemon login`". */
export const EXIT_LOGIN_REQUIRED = 78;

const StatusReport = Schema.Struct({
  state: Schema.String,
  version: Schema.optional(Schema.String),
  pid: Schema.optional(Schema.Number),
  machine: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
});
export type StatusReport = typeof StatusReport.Type;
const decodeStatus = Schema.decodeUnknownOption(Schema.fromJsonString(StatusReport));

const Info = Schema.Struct({ impactd: Schema.String });
const decodeInfo = Schema.decodeUnknownOption(Schema.fromJsonString(Info));

export const isRunning = (status: StatusReport) => status.state !== "stopped";

/** The clean environment with this terminal's `PATH`; `TERM` too when impactd talks to the terminal. */
export const childEnvironment = (interactive = false) => {
  const environment = cleanEnvironment(process.env.PATH ?? "");
  if (interactive && process.env.TERM) environment.TERM = process.env.TERM;
  return environment;
};

/** `--api` for `impactd login` when this CLI talks to another Impact than the default (development). */
export const apiArguments = () => (process.env.IMPACT_BASE_URL ? ["--api", process.env.IMPACT_BASE_URL] : []);

const failure = (binary: DaemonBinary, error: unknown) =>
  new CliError({
    message: `Cannot run ${binary.path}: ${(error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : "it failed")}.`,
  });

/** Runs `impactd <args>` on this terminal and answers its exit code. */
export const runImpactd = (binary: DaemonBinary, args: readonly string[]) =>
  Effect.callback<number, CliError>((resume) => {
    const child = spawn(binary.path, args, { stdio: "inherit", env: childEnvironment(true), cwd: userHome() });
    child.once("error", (error) => resume(Effect.fail(failure(binary, error))));
    child.once("exit", (code, signal) => resume(Effect.succeed(code ?? (signal ? 1 : 0))));
  });

/** Runs `impactd <args>` and collects what it prints. */
export const captureImpactd = (binary: DaemonBinary, args: readonly string[], timeout = 15_000) =>
  Effect.callback<{ readonly code: number; readonly stdout: string; readonly stderr: string }, CliError>((resume) => {
    execFile(
      binary.path,
      args,
      { env: childEnvironment(), cwd: userHome(), timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") return resume(Effect.fail(failure(binary, error)));
        resume(Effect.succeed({ code: typeof error?.code === "number" ? error.code : 0, stdout, stderr }));
      },
    );
  });

const lastLine = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);

/** The binary's version: the pinned one, or what an `IMPACT_DAEMON_BIN` build reports. */
export const binaryVersion = Effect.fn("binaryVersion")(function* (binary: DaemonBinary) {
  if (binary.version !== undefined) return binary.version;
  const { stdout } = yield* captureImpactd(binary, ["info"]);
  const info = decodeInfo(stdout.trim());
  if (info._tag === "None") return yield* new CliError({ message: `${binary.path} info did not report a version.` });
  return info.value.impactd;
});

/** `impactd status --json`: the running daemon's report, or `state: "stopped"` with the registered machine. */
export const readStatus = Effect.fn("readStatus")(function* (binary: DaemonBinary) {
  const { code, stdout, stderr } = yield* captureImpactd(binary, ["status", "--json"]);
  const status = code === 0 ? decodeStatus(stdout.trim()) : undefined;
  if (status?._tag !== "Some")
    return yield* new CliError({
      message: `impactd did not report its status${lastLine(stderr) ? `: ${lastLine(stderr)}` : "."}`,
    });
  return status.value;
});

/** `impactd stop` through the control socket; it waits until the daemon is gone. */
export const stopDaemon = Effect.fn("stopDaemon")(function* (binary: DaemonBinary) {
  const { code, stderr } = yield* captureImpactd(binary, ["stop"], 45_000);
  if (code !== 0)
    return yield* new CliError({ message: `impactd did not stop${lastLine(stderr) ? `: ${lastLine(stderr)}` : "."}` });
  const status = yield* readStatus(binary);
  if (isRunning(status)) return yield* new CliError({ message: "impactd is still stopping. Try again in a moment." });
});

const readLastLine = (path: string) => {
  try {
    return lastLine(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
};

/** Polls the status until impactd runs, the detached child exits, or 30 s pass. */
const waitUntilRunning = (binary: DaemonBinary, exited: () => number | null | undefined) =>
  Effect.gen(function* () {
    for (let waited = 0; waited < 30_000; waited += 250) {
      const status = yield* readStatus(binary).pipe(Effect.orElseSucceed(() => undefined));
      if (status && isRunning(status)) return status;
      const code = exited();
      if (code === EXIT_LOGIN_REQUIRED)
        return yield* new CliError({ message: "This machine is not registered. Run impact daemon login." });
      if (code !== undefined) break;
      yield* Effect.sleep("250 millis");
    }
    const log = logPaths().console;
    return yield* new CliError({
      message: `impactd did not start: ${readLastLine(log) ?? "no output"}. Log: ${log}`,
    });
  });

/** `impactd run` in the background, detached from this terminal, its output in the console log. */
const startDetached = (binary: DaemonBinary) =>
  Effect.gen(function* () {
    const { directory, console: log } = logPaths();
    const exit = yield* Effect.tryPromise({
      try: async () => {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const file = await open(log, "w", 0o600);
        const state: { code: number | null | undefined } = { code: undefined };
        try {
          const child = spawn(binary.path, ["run"], {
            cwd: userHome(),
            detached: true,
            stdio: ["ignore", file.fd, file.fd],
            env: childEnvironment(),
            windowsHide: true,
          });
          child.once("error", () => (state.code = null));
          child.once("exit", (code) => (state.code = code));
          child.unref();
        } finally {
          await file.close();
        }
        return state;
      },
      catch: (error) => failure(binary, error),
    });
    return yield* waitUntilRunning(binary, () => exit.code);
  });

const execute = (argv: readonly string[]) =>
  new Promise<{ readonly ok: boolean; readonly message: string }>((resolvePromise) => {
    execFile(argv[0]!, argv.slice(1), { timeout: 30_000, windowsHide: true }, (error, stdout, stderr) =>
      resolvePromise({ ok: !error, message: lastLine(`${stdout}\n${stderr}`) ?? error?.message ?? "" }),
    );
  });

/** Runs each step in turn, ignoring failures (unloading what may not be loaded). */
const executeAll = (steps: ReadonlyArray<readonly string[]>) =>
  Effect.promise(async () => {
    for (const step of steps) await execute(step);
  });

const runSteps = (steps: ReadonlyArray<readonly string[]>, what: string) =>
  Effect.promise(async () => {
    for (const step of steps) {
      const { ok, message } = await execute(step);
      if (!ok) return `${step.join(" ")}: ${message || "failed"}`;
    }
    return undefined;
  }).pipe(
    Effect.flatMap((problem) =>
      problem === undefined ? Effect.void : Effect.fail(new CliError({ message: `Cannot ${what} (${problem}).` })),
    ),
  );

const uid = () => (process.getuid ? process.getuid() : undefined);

/** The login service installed on this machine, if any. */
export const installedService = (): ServiceKind | undefined => {
  const kind = serviceKind();
  return kind && existsSync(servicePaths(kind).unit) ? kind : undefined;
};

const startService = (kind: ServiceKind, binary: DaemonBinary) =>
  runSteps(serviceCommands(kind, servicePaths(kind).unit, uid()).start, "start the impactd service").pipe(
    Effect.andThen(waitUntilRunning(binary, () => undefined)),
  );

export type StartResult =
  | { readonly action: "running"; readonly status: StatusReport }
  | { readonly action: "started"; readonly status: StatusReport; readonly service: ServiceKind | undefined }
  | { readonly action: "restarted"; readonly status: StatusReport; readonly previous: string | undefined };

/**
 * Makes impactd run as `binary`: already running at its version → nothing; another version → `impactd stop`, then a
 * new start; stopped → started through the login service when one is installed, detached otherwise.
 */
export const startDaemon = Effect.fn("startDaemon")(function* (binary: DaemonBinary) {
  const expected = yield* binaryVersion(binary);
  const current = yield* readStatus(binary);
  if (isRunning(current) && current.version === expected) return { action: "running", status: current } as StartResult;
  if (!isRunning(current) && current.machine === null)
    return yield* new CliError({ message: "This machine is not registered. Run impact daemon login." });
  if (isRunning(current)) yield* stopDaemon(binary);
  const service = installedService();
  const status = service ? yield* startService(service, binary) : yield* startDetached(binary);
  return (
    isRunning(current)
      ? { action: "restarted", status, previous: current.version }
      : { action: "started", status, service }
  ) as StartResult;
});

/** The unit's contents for this machine, with the login shell's `PATH` captured now. */
export const serviceSpec = Effect.fn("serviceSpec")(function* (binary: DaemonBinary) {
  const path = yield* Effect.promise(() => loginShellPath(process.env.PATH ?? ""));
  return {
    binary: binary.path,
    home: userHome(),
    environment: cleanEnvironment(path),
    consoleLog: logPaths().console,
  } satisfies ServiceSpec;
});

const windowsUser = () =>
  process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${userInfo().username}` : userInfo().username;

/**
 * Installs the login service for `binary` and starts impactd through it. A daemon started from a terminal is
 * stopped first: two instances can't run at once.
 */
export const installService = Effect.fn("installService")(function* (binary: DaemonBinary) {
  const kind = serviceKind();
  if (!kind) return yield* new CliError({ message: `impactd has no login service on ${process.platform}.` });
  const current = yield* readStatus(binary);
  if (!isRunning(current) && current.machine === null)
    return yield* new CliError({ message: "Register this machine first: impact daemon login." });
  const spec = yield* serviceSpec(binary);
  const paths = servicePaths(kind);
  const commands = serviceCommands(kind, paths.unit, uid());
  if (isRunning(current)) yield* stopDaemon(binary);
  if (existsSync(paths.unit)) yield* executeAll(commands.remove);
  yield* Effect.tryPromise({
    try: async () => {
      for (const file of serviceFiles(kind, spec, paths, windowsUser())) {
        await mkdir(dirname(file.path), { recursive: true, mode: 0o700 });
        await writeFile(file.path, file.contents, { mode: 0o600 });
      }
      await mkdir(logPaths().directory, { recursive: true, mode: 0o700 });
    },
    catch: (error) =>
      new CliError({ message: `Cannot write the impactd service: ${error instanceof Error ? error.message : error}.` }),
  });
  yield* runSteps(commands.register, "register the impactd service").pipe(
    Effect.tapError(() => removeServiceFiles(kind)),
  );
  // launchd starts a bootstrapped agent at once (RunAtLoad); the others start it now.
  const status =
    kind === "launchd" ? yield* waitUntilRunning(binary, () => undefined) : yield* startService(kind, binary);
  return { kind, unit: paths.unit, status, path: spec.environment.PATH ?? "" };
});

const removeServiceFiles = (kind: ServiceKind) =>
  Effect.promise(async () => {
    const paths = servicePaths(kind);
    await rm(paths.unit, { force: true });
    if (paths.wrapper) await rm(paths.wrapper, { force: true });
  });

/** Unloads and deletes the login service; answers what was removed. */
export const removeService = Effect.fn("removeService")(function* () {
  const kind = installedService();
  if (!kind) return undefined;
  const paths = servicePaths(kind);
  yield* executeAll(serviceCommands(kind, paths.unit, uid()).remove);
  yield* removeServiceFiles(kind);
  return { kind, unit: paths.unit };
});
