import { execFile } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

import {
  cleanEnvironment,
  launchdPlist,
  loginShellPath,
  serviceCommands,
  serviceFiles,
  servicePaths,
  systemdUnit,
  utf16,
  windowsTask,
  windowsWrapper,
  type ServiceSpec,
} from "../src/daemon/Service.ts";

const dirty: NodeJS.ProcessEnv = {
  HOME: "/home/dev",
  USER: "dev",
  SHELL: "/bin/zsh",
  LANG: "en_GB.UTF-8",
  PATH: "/session/only/bin:/usr/bin",
  IMPACT_API_KEY: "sk-imp-secret",
  OPENAI_API_KEY: "sk-openai",
  AWS_SECRET_ACCESS_KEY: "aws",
  GITHUB_TOKEN: "ghp",
  SSH_AUTH_SOCK: "/tmp/agent",
};

const posixSpec: ServiceSpec = {
  binary: "/home/dev/.impact/bin/impactd",
  home: "/home/dev",
  environment: cleanEnvironment("/opt/homebrew/bin:/usr/bin:/bin", "linux", dirty),
  consoleLog: "/home/dev/.impactd/logs/impactd.console.log",
};

describe("the clean environment", () => {
  it("keeps only HOME, USER, SHELL, LANG and the given PATH on macOS and Linux", () => {
    expect(posixSpec.environment).toEqual({
      HOME: "/home/dev",
      USER: "dev",
      SHELL: "/bin/zsh",
      LANG: "en_GB.UTF-8",
      PATH: "/opt/homebrew/bin:/usr/bin:/bin",
    });
    expect(cleanEnvironment("/usr/bin", "linux", { HOME: "/h", USER: "u", LANG: "C" }).LANG).toBe("C.UTF-8");
    expect(cleanEnvironment("/usr/bin", "darwin", { HOME: "/h", USER: "u" })).toEqual({
      HOME: "/h",
      USER: "u",
      SHELL: "/bin/sh",
      LANG: "en_US.UTF-8",
      PATH: "/usr/bin",
    });
  });

  it("keeps the system variables Windows programs need, and nothing secret", () => {
    const environment = cleanEnvironment("C:\\Windows\\System32;C:\\Program Files\\Git\\cmd", "win32", {
      SystemRoot: "C:\\Windows",
      USERPROFILE: "C:\\Users\\dev",
      APPDATA: "C:\\Users\\dev\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local",
      USERNAME: "dev",
      TEMP: "C:\\Users\\dev\\AppData\\Local\\Temp",
      IMPACT_API_KEY: "sk-imp-secret",
      GITHUB_TOKEN: "ghp",
    });
    expect(Object.keys(environment).sort()).toEqual(
      ["APPDATA", "LANG", "LOCALAPPDATA", "PATH", "SystemRoot", "TEMP", "USERNAME", "USERPROFILE"].sort(),
    );
    expect(environment.LANG).toBe("C.UTF-8");
  });

  it("reads PATH from the user's login shell, and falls back when it doesn't answer", async () => {
    const directory = await mkdtemp(join(tmpdir(), "impact-shell-test-"));
    try {
      const shell = join(directory, "fake-shell");
      await writeFile(
        shell,
        "#!/bin/sh\necho 'motd noise'\nprintf '__IMPACT_PATH__/from/login/shell:/usr/bin__IMPACT_PATH__'\n",
      );
      await chmod(shell, 0o755);
      expect(await loginShellPath("/fallback", { SHELL: shell })).toBe("/from/login/shell:/usr/bin");
      expect(await loginShellPath("/fallback", { SHELL: join(directory, "missing") })).toBe("/fallback");
      // A real POSIX shell answers with its own PATH.
      expect(await loginShellPath("/fallback", { SHELL: "/bin/sh", PATH: "/usr/bin:/bin", HOME: directory })).not.toBe(
        "",
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("systemd --user unit", () => {
  const unit = systemdUnit(posixSpec);

  it("starts impactd through env -i with exactly the clean variables", () => {
    const exec = unit.split("\n").find((line) => line.startsWith("ExecStart="));
    expect(exec).toBe(
      'ExecStart="/usr/bin/env" "-i" "HOME=/home/dev" "USER=dev" "SHELL=/bin/zsh" "LANG=en_GB.UTF-8" "PATH=/opt/homebrew/bin:/usr/bin:/bin" "/home/dev/.impact/bin/impactd" "run"',
    );
    expect(unit).not.toContain("Environment=");
    expect(unit).not.toContain("sk-imp");
  });

  it("restarts after a crash but not after a stop or a needed login", () => {
    expect(unit).toContain("Restart=on-failure");
    expect(unit).toContain("RestartPreventExitStatus=78");
    expect(unit).toContain("WantedBy=default.target");
  });

  it("escapes specifiers, variables and quotes", () => {
    const tricky = systemdUnit({ ...posixSpec, binary: '/home/d"ev/100%/$HOME/impactd' });
    expect(tricky).toContain('"/home/d\\"ev/100%%/$$HOME/impactd"');
    expect(() => systemdUnit({ ...posixSpec, binary: "/bin/impactd\nExecStartPre=/bin/evil" })).toThrow();
  });

  it("runs the generated command line with nothing but the clean variables", async () => {
    const exec = systemdUnit({ ...posixSpec, binary: "/usr/bin/env" })
      .split("\n")
      .find((line) => line.startsWith("ExecStart="))!
      .slice("ExecStart=".length);
    const argv = [...exec.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1]!);
    // `env -i … /usr/bin/env run` prints the environment, then fails to find `run`; the printout is what counts.
    const result = await promisify(execFile)(argv[0]!, argv.slice(1, -1), { env: { ...process.env, ...dirty } });
    expect(result.stdout.trim().split("\n").sort()).toEqual([
      "HOME=/home/dev",
      "LANG=en_GB.UTF-8",
      "PATH=/opt/homebrew/bin:/usr/bin:/bin",
      "SHELL=/bin/zsh",
      "USER=dev",
    ]);
  });
});

describe("launchd agent", () => {
  it("runs impactd through env -i, keeps it alive after a crash, and escapes XML", () => {
    const plist = launchdPlist({ ...posixSpec, home: "/Users/a&b", binary: "/Users/a&b/.impact/bin/impactd" });
    expect(plist).toContain("<string>com.impact-relay.impactd</string>");
    expect(plist).toContain(
      [
        "    <string>/usr/bin/env</string>",
        "    <string>-i</string>",
        "    <string>HOME=/home/dev</string>",
        "    <string>USER=dev</string>",
        "    <string>SHELL=/bin/zsh</string>",
        "    <string>LANG=en_GB.UTF-8</string>",
        "    <string>PATH=/opt/homebrew/bin:/usr/bin:/bin</string>",
        "    <string>/Users/a&amp;b/.impact/bin/impactd</string>",
        "    <string>run</string>",
      ].join("\n"),
    );
    expect(plist).toContain("<key>SuccessfulExit</key>\n    <false/>");
    expect(plist).toContain("<key>RunAtLoad</key>\n  <true/>");
    expect(plist).not.toContain("EnvironmentVariables");
  });
});

describe("Task Scheduler task (Windows beta)", () => {
  const spec: ServiceSpec = {
    binary: "C:\\Users\\dev\\.impact\\bin\\impactd.exe",
    home: "C:\\Users\\dev",
    environment: { SystemRoot: "C:\\Windows", USERPROFILE: "C:\\Users\\dev", LANG: "C.UTF-8", PATH: "C:\\Tools\\100%" },
    consoleLog: "C:\\Users\\dev\\.impactd\\logs\\impactd.console.log",
  };

  it("clears the logon session's variables and sets only the clean ones", () => {
    const wrapper = windowsWrapper(spec).split("\r\n");
    expect(wrapper).toEqual([
      "@echo off",
      "rem Generated by impact daemon install; impact daemon uninstall removes it.",
      `for /f "delims==" %%V in ('set') do set "%%V="`,
      'set "SystemRoot=C:\\Windows"',
      'set "USERPROFILE=C:\\Users\\dev"',
      'set "LANG=C.UTF-8"',
      'set "PATH=C:\\Tools\\100%%"',
      'cd /d "C:\\Users\\dev"',
      '"C:\\Users\\dev\\.impact\\bin\\impactd.exe" run > "C:\\Users\\dev\\.impactd\\logs\\impactd.console.log" 2>&1',
      "",
    ]);
    expect(() => windowsWrapper({ ...spec, environment: { PATH: 'C:\\"quoted"' } })).toThrow();
  });

  it("starts at logon with no time limit and is written as UTF-16", () => {
    const task = windowsTask(spec, "C:\\Users\\dev\\.impact\\service\\impactd-service.cmd", "PC\\dev");
    expect(task).toContain("<LogonTrigger>\n      <Enabled>true</Enabled>\n      <UserId>PC\\dev</UserId>");
    expect(task).toContain("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>");
    expect(task).toContain("<Command>C:\\Windows\\System32\\cmd.exe</Command>");
    expect(task).toContain('<Arguments>/d /c "C:\\Users\\dev\\.impact\\service\\impactd-service.cmd"</Arguments>');
    expect(task).toContain("<RunLevel>LeastPrivilege</RunLevel>");
    const files = serviceFiles("schtasks", spec, servicePaths("schtasks", "C:\\Users\\dev"), "PC\\dev");
    expect(files.map((file) => file.path.endsWith(".cmd") || file.path.endsWith(".xml"))).toEqual([true, true]);
    expect(utf16("<").subarray(0, 4)).toEqual(Buffer.from([0xff, 0xfe, 0x3c, 0x00]));
  });
});

describe("service manager commands", () => {
  it("registers, starts and removes each kind", () => {
    expect(serviceCommands("launchd", "/Users/dev/Library/LaunchAgents/com.impact-relay.impactd.plist", 501)).toEqual({
      register: [
        ["launchctl", "bootstrap", "gui/501", "/Users/dev/Library/LaunchAgents/com.impact-relay.impactd.plist"],
      ],
      start: [["launchctl", "kickstart", "gui/501/com.impact-relay.impactd"]],
      remove: [["launchctl", "bootout", "gui/501/com.impact-relay.impactd"]],
    });
    expect(serviceCommands("systemd", "/u", 1000).start).toEqual([["systemctl", "--user", "start", "impactd.service"]]);
    expect(serviceCommands("schtasks", "C:\\t.xml", undefined).register).toEqual([
      ["schtasks", "/create", "/tn", "Impact\\impactd", "/xml", "C:\\t.xml", "/f"],
    ]);
  });

  it("puts each unit where its manager looks", () => {
    expect(servicePaths("launchd", "/Users/dev").unit).toBe(
      "/Users/dev/Library/LaunchAgents/com.impact-relay.impactd.plist",
    );
    expect(servicePaths("systemd", "/home/dev", {}).unit).toBe("/home/dev/.config/systemd/user/impactd.service");
    expect(servicePaths("systemd", "/home/dev", { XDG_CONFIG_HOME: "/xdg" }).unit).toBe(
      "/xdg/systemd/user/impactd.service",
    );
  });
});
