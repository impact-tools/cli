import type { AddressInfo } from "node:net";

import { Effect } from "effect";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  daemonAsset,
  installBinary,
  installedPath,
  installedState,
  parseSha256Sums,
  pinnedAsset,
  resolveBinary,
  type PinnedRelease,
} from "../src/daemon/Binary.ts";
import { DAEMON_RELEASE } from "../src/daemon/Release.ts";
import { isolatedEnvironment } from "./support/Environment.ts";

const environment = isolatedEnvironment();
const asset = daemonAsset()!;
const body = Buffer.from("#!/bin/sh\necho fake impactd\n");
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

let server: Server;
let requests: string[];

beforeEach(async () => {
  process.env.HOME = environment.directory;
  process.env.USERPROFILE = environment.directory;
  requests = [];
  // GitHub answers a release download with a redirect to its storage host; this server does the same.
  server = createServer((request, response) => {
    requests.push(request.url ?? "");
    if (request.url === `/releases/download/v1.2.3/${asset}`) {
      response.writeHead(302, { location: `/storage/${asset}?signature=x` });
      return response.end();
    }
    if (request.url?.startsWith(`/storage/${asset}`)) {
      response.writeHead(200, { "content-type": "application/octet-stream" });
      return response.end(body);
    }
    response.writeHead(404);
    response.end("Not Found");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  process.env.IMPACT_DAEMON_RELEASES_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases/download`;
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

const release = (hash = sha256(body)): PinnedRelease => ({ version: "1.2.3", sha256: { [asset]: hash } });
/** The message a failing effect fails with. */
const failure = <A, E extends { readonly message: string }>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.flip(effect)).then((error) => error.message);

describe("impactd releases", () => {
  it("names assets as the daemon's build does", () => {
    expect(daemonAsset("linux", "x64")).toBe("impactd-linux-x64");
    expect(daemonAsset("linux", "arm64")).toBe("impactd-linux-arm64");
    expect(daemonAsset("darwin", "arm64")).toBe("impactd-darwin-arm64");
    expect(daemonAsset("win32", "x64")).toBe("impactd-windows-x64.exe");
    expect(daemonAsset("freebsd", "x64")).toBeUndefined();
    expect(daemonAsset("linux", "ia32")).toBeUndefined();
  });

  it("reads the daemon binaries out of SHA256SUMS", () => {
    const a = "a".repeat(64);
    const b = "B".repeat(64);
    expect(
      parseSha256Sums(`${a}  impactd-linux-x64\n${b} *impactd-windows-x64.exe\r\n${a}  NOTICE\nnot a line\n`),
    ).toEqual({ "impactd-linux-x64": a, "impactd-windows-x64.exe": b.toLowerCase() });
    expect(() => parseSha256Sums(`${a}  impactd-linux-x64\n${"c".repeat(64)}  impactd-linux-x64\n`)).toThrow();
  });

  it("pins a released impactd: one SHA-256 for every OS and CPU it is installed on", () => {
    expect(DAEMON_RELEASE.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(Object.keys(DAEMON_RELEASE.sha256).sort()).toEqual(
      [
        daemonAsset("darwin", "arm64"),
        daemonAsset("darwin", "x64"),
        daemonAsset("linux", "arm64"),
        daemonAsset("linux", "x64"),
        daemonAsset("win32", "x64"),
      ].sort(),
    );
    for (const hash of Object.values(DAEMON_RELEASE.sha256)) expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("install says so when a CLI pins no release, or none for this machine", async () => {
    expect(await failure(installBinary({ version: "0.0.0-unreleased", sha256: {} }))).toContain(
      "pins no impactd release yet",
    );
    expect(await failure(pinnedAsset(DAEMON_RELEASE, "win32", "arm64"))).toContain("has no build for win32-arm64");
  });
});

describe("impact daemon install", () => {
  it("downloads through the redirect, verifies and installs atomically, then reuses the verified file", async () => {
    const installed = await Effect.runPromise(installBinary(release()));
    expect(installed).toEqual({ path: installedPath(), version: "1.2.3", installed: true });
    expect(installedPath()).toBe(join(environment.directory, ".impact", "bin", "impactd"));
    expect(await readFile(installedPath())).toEqual(body);
    expect((await stat(installedPath())).mode & 0o111).not.toBe(0);
    expect(await readdir(join(environment.directory, ".impact", "bin"))).toEqual(["impactd"]);
    expect(await Effect.runPromise(installedState(release()))).toBe("current");

    requests = [];
    expect((await Effect.runPromise(installBinary(release()))).installed).toBe(false);
    expect(requests).toEqual([]);
  });

  it("refuses a download whose SHA-256 differs from the pin and keeps nothing", async () => {
    const exit = await failure(installBinary(release("0".repeat(64))));
    expect(exit).toContain("is not the 0000");
    expect(exit).toContain("Nothing was installed");
    expect(await readdir(join(environment.directory, ".impact", "bin"))).toEqual([]);
  });

  it("keeps the previous binary when a replacement fails verification", async () => {
    await Effect.runPromise(installBinary(release()));
    const next: PinnedRelease = { version: "1.2.3", sha256: { [asset]: "f".repeat(64) } };
    await failure(installBinary(next));
    expect(await readFile(installedPath())).toEqual(body);
  });

  it("reports a missing asset", async () => {
    const exit = await failure(installBinary({ version: "9.9.9", sha256: { [asset]: sha256(body) } }));
    expect(exit).toContain("HTTP 404");
  });

  it("refuses a release URL over plain HTTP to another host", async () => {
    process.env.IMPACT_DAEMON_RELEASES_URL = "http://example.com/releases";
    expect(await failure(installBinary(release()))).toContain("HTTPS");
  });
});

describe("resolving the binary to run", () => {
  it("never runs an installed file that is not the pinned build", async () => {
    await mkdir(join(environment.directory, ".impact", "bin"), { recursive: true });
    await writeFile(installedPath(), "tampered");
    const exit = await failure(resolveBinary({ install: false, release: release() }));
    expect(exit).toContain("not the 1.2.3 this CLI pins");
    const missing = await failure(resolveBinary({ install: false, release: { version: "1.2.3", sha256: {} } }));
    expect(missing).toContain("not the 1.2.3");
  });

  it("replaces a different installed file when allowed to install", async () => {
    await mkdir(join(environment.directory, ".impact", "bin"), { recursive: true });
    await writeFile(installedPath(), "old build");
    const binary = await Effect.runPromise(resolveBinary({ install: true, release: release() }));
    expect(binary).toEqual({ path: installedPath(), version: "1.2.3" });
    expect(await readFile(installedPath())).toEqual(body);
  });

  it("takes IMPACT_DAEMON_BIN as given, without downloading or hashing", async () => {
    process.env.IMPACT_DAEMON_BIN = join(environment.directory, "dev", "impactd");
    const binary = await Effect.runPromise(resolveBinary({ install: true, release: release() }));
    expect(binary).toEqual({ path: join(environment.directory, "dev", "impactd"), version: undefined });
    expect(requests).toEqual([]);
  });
});
