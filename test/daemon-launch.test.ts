import type { AddressInfo } from "node:net";

import { Effect } from "effect";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { daemonAsset, installedPath } from "../src/daemon/Binary.ts";
import { startDaemon } from "../src/daemon/Launch.ts";
import { DAEMON_RELEASE } from "../src/daemon/Release.ts";
import { isolatedEnvironment } from "./support/Environment.ts";
import { killFakeDaemon, writeFakeDaemon } from "./support/FakeDaemon.ts";

const entry = resolve("src/main.ts");
const run = promisify(execFile);
const environment = isolatedEnvironment();
let fake = "";

beforeEach(async () => {
  process.env.HOME = environment.directory;
  fake = await writeFakeDaemon(join(environment.directory, "dev", "impactd"), "1.0.0");
});
afterEach(() => killFakeDaemon(environment.directory));

/** The real CLI with the fake impactd; the parent environment carries secrets the daemon must never see. */
const impact = (args: string[]) =>
  run("bun", ["--no-env-file", entry, "daemon", ...args], {
    env: {
      ...process.env,
      HOME: environment.directory,
      IMPACT_DAEMON_BIN: fake,
      IMPACT_API_KEY: "sk-imp-must-not-leak",
      GITHUB_TOKEN: "ghp_must_not_leak",
      IMPACT_DISABLE_UPDATE_CHECK: "1",
      NO_COLOR: "1",
    },
  });

const state = async <A>(name: string) =>
  JSON.parse(await readFile(join(environment.directory, ".impactd", name), "utf8")) as A;

describe("impact daemon", { timeout: 30_000 }, () => {
  it("refuses to start an unregistered machine, then logs in, starts detached with a clean environment and stops", async () => {
    await expect(impact(["start"])).rejects.toMatchObject({
      stderr: expect.stringContaining("This machine is not registered. Run impact daemon login."),
    });

    const login = await impact(["login", "--token"]);
    expect(login.stdout).toContain("registered as test-machine");
    expect(await state("login-args.json")).toEqual(["--token"]);

    const started = await impact(["start"]);
    expect(started.stdout).toContain("Started impactd 1.0.0 in the background.");
    const { pid } = await state<{ pid: number }>("fake.json");
    const env = await state<Record<string, string>>("env.json");
    expect(
      Object.keys(env)
        .filter((name) => !["_", "PWD", "SHLVL", "OLDPWD"].includes(name))
        .sort(),
    ).toEqual(["HOME", "LANG", "PATH", "SHELL", "USER"]);
    expect(env.HOME).toBe(environment.directory);
    expect(JSON.stringify(env)).not.toContain("must-not-leak");
    expect(JSON.stringify(env)).not.toContain("must_not_leak");

    expect((await impact(["start"])).stdout).toContain("impactd 1.0.0 is already running.");
    expect((await state<{ pid: number }>("fake.json")).pid).toBe(pid);

    const status = await impact(["status", "--json"]);
    expect(JSON.parse(status.stdout)).toMatchObject({ state: "online", version: "1.0.0", pid });

    expect((await impact(["stop"])).stdout).toContain("impactd stopped.");
    expect(JSON.parse((await impact(["status", "--json"])).stdout)).toMatchObject({ state: "stopped" });
  });

  it("restarts a running daemon of another version", async () => {
    await impact(["login"]);
    await impact(["start"]);
    const before = await state<{ pid: number; version: string }>("fake.json");
    expect(before.version).toBe("1.0.0");

    await writeFakeDaemon(fake, "2.0.0");
    const restarted = await impact(["start"]);
    expect(restarted.stdout).toContain("Restarted impactd: 1.0.0 → 2.0.0.");
    const after = await state<{ pid: number; version: string }>("fake.json");
    expect(after.version).toBe("2.0.0");
    expect(after.pid).not.toBe(before.pid);
  });

  it("restarts when the running daemon is not the pinned version", async () => {
    await impact(["login"]);
    await impact(["start"]);
    const before = await state<{ pid: number }>("fake.json");
    // The pinned binary (version known from the pin, not asked) is 1.1.0; the running one says 1.0.0.
    const result = await Effect.runPromise(startDaemon({ path: fake, version: "1.1.0" }));
    expect(result).toMatchObject({ action: "restarted", previous: "1.0.0" });
    expect((await state<{ pid: number }>("fake.json")).pid).not.toBe(before.pid);
  });

  it("reports the log and logs out", async () => {
    await impact(["login"]);
    await impact(["start"]);
    expect((await impact(["logs"])).stdout).toContain("fake impactd 1.0.0 is up");
    await impact(["stop"]);
    expect((await impact(["logout"])).stdout).toContain("credentials were deleted");
    expect(JSON.parse((await impact(["status", "--json"])).stdout)).toEqual({ state: "stopped", machine: null });
  });

  it("says when impactd is not installed and no override is set; install fetches the pinned asset", async () => {
    const result = await run("bun", ["--no-env-file", entry, "daemon", "status", "--json"], {
      env: { ...process.env, HOME: environment.directory, IMPACT_DISABLE_UPDATE_CHECK: "1" },
    });
    expect(JSON.parse(result.stdout)).toMatchObject({ state: "not-installed" });

    // A local release host that has nothing: install asks it for the pinned version's asset and installs nothing.
    const requested: string[] = [];
    const server = createServer((request, response) => {
      requested.push(request.url ?? "");
      response.writeHead(404);
      response.end("Not Found");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      await expect(
        run("bun", ["--no-env-file", entry, "daemon", "install"], {
          env: {
            ...process.env,
            HOME: environment.directory,
            IMPACT_DISABLE_UPDATE_CHECK: "1",
            NO_COLOR: "1",
            IMPACT_DAEMON_RELEASES_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases/download`,
          },
        }),
      ).rejects.toMatchObject({ stderr: expect.stringContaining("HTTP 404") });
    } finally {
      server.close();
    }
    expect(requested).toEqual([`/releases/download/v${DAEMON_RELEASE.version}/${daemonAsset()}`]);
    expect(existsSync(installedPath())).toBe(false);
  });
});
