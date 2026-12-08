/**
 * The login service that keeps impactd running: a launchd agent on macOS, a `systemd --user` unit on Linux and a
 * Task Scheduler task on Windows (beta). Each starts `impactd run` with a clean environment: the agent's shells
 * inherit the daemon's, so only `HOME`, `USER`, `SHELL`, `LANG` and the `PATH` of the user's login shell (Windows: its
 * system variables and `PATH`) go in, never the invoking shell's keys and tokens.
 *
 * The unit files are pure functions of a {@link ServiceSpec}, so tests read them without installing anything.
 */
import { spawn } from "node:child_process";
import { homedir, userInfo } from "node:os";
import { basename, join, win32 } from "node:path";

/** The user's home as this process's environment says (what impactd, started with it, uses too). */
export const userHome = (source: NodeJS.ProcessEnv = process.env) =>
  (process.platform === "win32" ? source.USERPROFILE : source.HOME) || homedir();

export type ServiceKind = "launchd" | "systemd" | "schtasks";

export const LAUNCHD_LABEL = "com.impact-relay.impactd";
export const SYSTEMD_UNIT = "impactd.service";
export const TASK_NAME = "Impact\\impactd";

export const serviceKind = (platform: NodeJS.Platform = process.platform): ServiceKind | undefined => {
  if (platform === "darwin") return "launchd";
  if (platform === "linux") return "systemd";
  if (platform === "win32") return "schtasks";
  return undefined;
};

/** Everything a unit says: the binary, the environment it gets and where its output goes. */
export interface ServiceSpec {
  readonly binary: string;
  readonly home: string;
  readonly environment: Readonly<Record<string, string>>;
  /** impactd's own output before its log file exists, and anything it prints when it can't start. */
  readonly consoleLog: string;
}

/** `~/.impactd/logs`: the daemon's log file (`impactd.log`, its own) and the launcher's console log beside it. */
export const logPaths = (home: string = userHome()) => {
  const directory = join(home, ".impactd", "logs");
  return { directory, log: join(directory, "impactd.log"), console: join(directory, "impactd.console.log") };
};

export interface ServicePaths {
  readonly unit: string;
  /** Windows only: the script the task runs. */
  readonly wrapper?: string;
}

/** Where each kind keeps its unit. Task Scheduler keeps the task itself; these files are what it runs. */
export const servicePaths = (
  kind: ServiceKind,
  home: string = userHome(),
  source: NodeJS.ProcessEnv = process.env,
): ServicePaths => {
  if (kind === "launchd") return { unit: join(home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`) };
  if (kind === "systemd")
    return { unit: join(source.XDG_CONFIG_HOME || join(home, ".config"), "systemd", "user", SYSTEMD_UNIT) };
  const directory = join(home, ".impact", "service");
  return { unit: join(directory, "impactd-task.xml"), wrapper: join(directory, "impactd-service.cmd") };
};

const WINDOWS_VARIABLES = [
  "SystemRoot",
  "SystemDrive",
  "windir",
  "ComSpec",
  "PATHEXT",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "USERNAME",
  "USERDOMAIN",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "ProgramW6432",
  "CommonProgramFiles",
] as const;

const utf8Locale = (value: string | undefined, platform: NodeJS.Platform) =>
  value && /utf-?8/i.test(value) ? value : platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8";

/**
 * The whole environment impactd starts with. `path` is the login shell's `PATH` ({@link loginShellPath}) for a
 * service, the current one for a start from this terminal.
 */
export const cleanEnvironment = (
  path: string,
  platform: NodeJS.Platform = process.platform,
  source: NodeJS.ProcessEnv = process.env,
): Record<string, string> => {
  const environment: Record<string, string> = {};
  if (platform === "win32") {
    for (const name of WINDOWS_VARIABLES) {
      const value = source[name];
      if (value) environment[name] = value;
    }
    environment.LANG = "C.UTF-8";
    environment.PATH = path;
    return environment;
  }
  environment.HOME = userHome(source);
  environment.USER = source.USER || source.LOGNAME || userInfo().username;
  environment.SHELL = source.SHELL || "/bin/sh";
  environment.LANG = utf8Locale(source.LANG, platform);
  environment.PATH = path;
  return environment;
};

const PATH_MARK = "__IMPACT_PATH__";

/**
 * The `PATH` a new terminal of the user's login shell gets, so the service finds the same tools (Homebrew, nvm, …)
 * without this terminal's session-only additions. Falls back to `fallback` when the shell doesn't answer in 5 s.
 */
export const loginShellPath = (fallback: string, source: NodeJS.ProcessEnv = process.env) =>
  new Promise<string>((resolvePromise) => {
    if (process.platform === "win32") return resolvePromise(fallback);
    const shell = source.SHELL || "/bin/sh";
    const script =
      basename(shell) === "fish"
        ? `printf '%s%s%s' ${PATH_MARK} (string join : $PATH) ${PATH_MARK}`
        : `printf '%s%s%s' ${PATH_MARK} "$PATH" ${PATH_MARK}`;
    let output = "";
    const child = spawn(shell, ["-ilc", script], { stdio: ["ignore", "pipe", "ignore"], env: source, timeout: 5000 });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
    child.once("error", () => resolvePromise(fallback));
    child.once("close", () => {
      const found = output.split(PATH_MARK)[1];
      resolvePromise(found && !/[\r\n\0]/.test(found) ? found : fallback);
    });
  });

const refuseControl = (value: string) => {
  if (/[\r\n\0]/.test(value)) throw new Error("A path or variable for the impactd service contains a line break.");
  return value;
};

const xml = (value: string) =>
  refuseControl(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

/** `/usr/bin/env -i NAME=value … <binary> run`: the service manager's own environment never reaches impactd. */
const cleanCommand = (spec: ServiceSpec) => [
  "/usr/bin/env",
  "-i",
  ...Object.entries(spec.environment).map(([name, value]) => `${name}=${value}`),
  spec.binary,
  "run",
];

export const launchdPlist = (spec: ServiceSpec) => {
  const strings = (values: readonly string[]) => values.map((value) => `    <string>${xml(value)}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Generated by impact daemon install; impact daemon uninstall removes it. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${strings(cleanCommand(spec))}
  </array>
  <key>WorkingDirectory</key>
  <string>${xml(spec.home)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>StandardOutPath</key>
  <string>${xml(spec.consoleLog)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(spec.consoleLog)}</string>
</dict>
</plist>
`;
};

/** One `ExecStart` word: quoted, with systemd's `%` specifiers and `$` expansion escaped. */
const systemdWord = (value: string) =>
  `"${refuseControl(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("$", "$$$$")}"`;

/**
 * Restarts after a crash but not after `impactd stop` (exit 0) or "log in again" (exit 78). Output goes to the
 * journal (`journalctl --user -u impactd`), which rotates it.
 */
export const systemdUnit = (
  spec: ServiceSpec,
) => `# Generated by impact daemon install; impact daemon uninstall removes it.
[Unit]
Description=Impact daemon (impactd)
Documentation=https://impact-relay.com/docs

[Service]
Type=simple
WorkingDirectory=~
ExecStart=${cleanCommand(spec).map(systemdWord).join(" ")}
Restart=on-failure
RestartSec=10
RestartPreventExitStatus=78
TimeoutStopSec=30
KillMode=mixed

[Install]
WantedBy=default.target
`;

/** A `set "NAME=value"` line: `%` doubled, quotes refused (cmd can't escape them inside `set`). */
const cmdSet = (name: string, value: string) => {
  if (value.includes('"')) throw new Error(`The variable ${name} contains a quote; the impactd service can't pass it.`);
  return `set "${name}=${refuseControl(value).replaceAll("%", "%%")}"`;
};

const cmdPath = (value: string) => `"${refuseControl(value).replaceAll("%", "%%")}"`;

/**
 * What the task runs: clears every variable the logon session has, sets the clean ones, then runs impactd with its
 * output in the console log (rewritten on each start).
 */
export const windowsWrapper = (spec: ServiceSpec) =>
  [
    "@echo off",
    "rem Generated by impact daemon install; impact daemon uninstall removes it.",
    `for /f "delims==" %%V in ('set') do set "%%V="`,
    ...Object.entries(spec.environment).map(([name, value]) => cmdSet(name, value)),
    `cd /d ${cmdPath(spec.home)}`,
    `${cmdPath(spec.binary)} run > ${cmdPath(spec.consoleLog)} 2>&1`,
    "",
  ].join("\r\n");

/** The Task Scheduler task: at this user's logon, no time limit, three restarts a minute apart after a failure. */
export const windowsTask = (spec: ServiceSpec, wrapper: string, user: string) => {
  const cmd = win32.join(spec.environment.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe");
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Impact daemon (impactd). Generated by impact daemon install; impact daemon uninstall removes it.</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${xml(user)}</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${xml(user)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>3</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xml(cmd)}</Command>
      <Arguments>/d /c "${xml(wrapper)}"</Arguments>
      <WorkingDirectory>${xml(spec.home)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
};

/** Task Scheduler reads task XML reliably only as UTF-16 LE with a byte-order mark. */
export const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);

export interface ServiceCommands {
  /** Registers the unit after its file is written (and loads it, so it starts at the next login). */
  readonly register: ReadonlyArray<readonly string[]>;
  readonly start: ReadonlyArray<readonly string[]>;
  /** Unloads and unregisters it, before its files are deleted; failures here are expected when it isn't loaded. */
  readonly remove: ReadonlyArray<readonly string[]>;
}

/** The service manager's command lines for each step. */
export const serviceCommands = (kind: ServiceKind, unit: string, uid: number | undefined): ServiceCommands => {
  if (kind === "launchd") {
    const domain = `gui/${uid ?? 0}`;
    return {
      register: [["launchctl", "bootstrap", domain, unit]],
      start: [["launchctl", "kickstart", `${domain}/${LAUNCHD_LABEL}`]],
      remove: [["launchctl", "bootout", `${domain}/${LAUNCHD_LABEL}`]],
    };
  }
  if (kind === "systemd")
    return {
      register: [
        ["systemctl", "--user", "daemon-reload"],
        ["systemctl", "--user", "enable", SYSTEMD_UNIT],
      ],
      start: [["systemctl", "--user", "start", SYSTEMD_UNIT]],
      remove: [
        ["systemctl", "--user", "disable", SYSTEMD_UNIT],
        ["systemctl", "--user", "daemon-reload"],
      ],
    };
  return {
    register: [["schtasks", "/create", "/tn", TASK_NAME, "/xml", unit, "/f"]],
    start: [["schtasks", "/run", "/tn", TASK_NAME]],
    remove: [
      ["schtasks", "/end", "/tn", TASK_NAME],
      ["schtasks", "/delete", "/tn", TASK_NAME, "/f"],
    ],
  };
};

/** The files to write for `kind`: the unit, and on Windows the wrapper it runs. */
export const serviceFiles = (
  kind: ServiceKind,
  spec: ServiceSpec,
  paths: ServicePaths,
  user: string,
): ReadonlyArray<{ readonly path: string; readonly contents: string | Buffer }> => {
  if (kind === "launchd") return [{ path: paths.unit, contents: launchdPlist(spec) }];
  if (kind === "systemd") return [{ path: paths.unit, contents: systemdUnit(spec) }];
  const wrapper = paths.wrapper ?? join(spec.home, ".impact", "service", "impactd-service.cmd");
  return [
    { path: wrapper, contents: windowsWrapper(spec) },
    { path: paths.unit, contents: utf16(windowsTask(spec, wrapper, user)) },
  ];
};
