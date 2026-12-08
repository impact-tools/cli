/**
 * The impactd binary: where it lives, which release this CLI trusts, and the verified download that installs it.
 *
 * Releases are GitHub Release assets of the public `impact-tools/daemon` repository (`v<version>/impactd-<os>-<arch>`).
 * Nothing is run unless its SHA-256 matches the table in `Release.ts`; `IMPACT_DAEMON_BIN` alone bypasses it, for
 * development and tests.
 */
import { Effect } from "effect";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

import { version as cliVersion } from "../../package.json";
import { loopback } from "../config/Connection.ts";
import { CliError } from "../Errors.ts";
import { withProgress } from "../ui/Progress.ts";
import { DAEMON_RELEASE } from "./Release.ts";
import { userHome } from "./Service.ts";

export interface PinnedRelease {
  readonly version: string;
  /** Asset name (`impactd-linux-x64`) → lowercase hex SHA-256. */
  readonly sha256: Readonly<Record<string, string>>;
}

export const RELEASES_URL = "https://github.com/impact-tools/daemon/releases/download";

/** Larger than any build (155–183 MiB today); a body past it is not ours. */
const MAX_BYTES = 512 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;

const ASSET = /^impactd-(?:linux|darwin|windows)-(?:x64|arm64)(?:\.exe)?$/;
const SUM_LINE = /^([0-9a-fA-F]{64}) [ *](\S+)$/;

/** The asset built for this OS and CPU, named as the daemon's `scripts/build.ts` names it. */
export const daemonAsset = (platform: NodeJS.Platform = process.platform, arch: string = process.arch) => {
  const os = platform === "win32" ? "windows" : platform;
  if ((os !== "linux" && os !== "darwin" && os !== "windows") || (arch !== "x64" && arch !== "arm64")) return undefined;
  return `impactd-${os}-${arch}${os === "windows" ? ".exe" : ""}`;
};

/**
 * The daemon binaries listed in a release's `SHA256SUMS` (`sha256sum` format; other files are left out). A name
 * listed twice with different hashes is an error.
 */
export const parseSha256Sums = (text: string) => {
  const sums: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = SUM_LINE.exec(line.trim());
    if (!match || !ASSET.test(match[2]!)) continue;
    const [, hash, name] = match as unknown as [string, string, string];
    if (sums[name] !== undefined && sums[name] !== hash.toLowerCase())
      throw new Error(`SHA256SUMS lists ${name} twice with different hashes.`);
    sums[name] = hash.toLowerCase();
  }
  return sums;
};

/** `~/.impact/bin`: installed binaries, never the daemon's own state (that is `~/.impactd`). */
export const daemonDirectory = () => join(userHome(), ".impact", "bin");
export const installedPath = (platform: NodeJS.Platform = process.platform) =>
  join(daemonDirectory(), platform === "win32" ? "impactd.exe" : "impactd");

export interface DaemonBinary {
  readonly path: string;
  /** The pinned version; `undefined` for an `IMPACT_DAEMON_BIN` override, whose `impactd info` tells. */
  readonly version: string | undefined;
}

/** The file's SHA-256 in lowercase hex, or `undefined` when there is no file. */
export const sha256File = (path: string) =>
  new Promise<string | undefined>((resolvePromise, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .once("error", (error: NodeJS.ErrnoException) =>
        error.code === "ENOENT" || error.code === "EISDIR" ? resolvePromise(undefined) : reject(error),
      )
      .once("end", () => resolvePromise(hash.digest("hex")));
  });

/** Where releases are downloaded from: GitHub, or `IMPACT_DAEMON_RELEASES_URL` (HTTPS, or HTTP on loopback). */
export const releasesUrl = () => {
  const configured = process.env.IMPACT_DAEMON_RELEASES_URL || RELEASES_URL;
  const url = URL.parse(configured);
  if (!url || !(url.protocol === "https:" || (url.protocol === "http:" && loopback(url.hostname))))
    throw new CliError({ message: "IMPACT_DAEMON_RELEASES_URL must be an HTTPS URL, or HTTP on localhost." });
  return configured.replace(/\/+$/, "");
};

/** The pinned asset for this machine: its name, expected hash and download URL. */
export const pinnedAsset = (release: PinnedRelease, platform = process.platform, arch = process.arch) =>
  Effect.gen(function* () {
    if (Object.keys(release.sha256).length === 0)
      return yield* new CliError({
        message: `This CLI pins no impactd release yet (${release.version}). Update it: npm install --global @impact-relay/cli.`,
      });
    const asset = daemonAsset(platform, arch);
    const sha256 = asset === undefined ? undefined : release.sha256[asset];
    if (asset === undefined || sha256 === undefined)
      return yield* new CliError({ message: `impactd ${release.version} has no build for ${platform}-${arch}.` });
    const base = yield* Effect.try({ try: releasesUrl, catch: (error) => error as CliError });
    return { asset, sha256, url: `${base}/v${release.version}/${asset}` };
  });

/** Whether `~/.impact/bin` holds exactly the pinned build. */
export const installedState = (release: PinnedRelease = DAEMON_RELEASE, platform = process.platform) =>
  Effect.tryPromise({
    try: () => sha256File(installedPath(platform)),
    catch: () => new CliError({ message: `Cannot read ${installedPath(platform)}.` }),
  }).pipe(
    Effect.map((hash): "missing" | "current" | "other" => {
      if (hash === undefined) return "missing";
      const asset = daemonAsset(platform);
      return asset !== undefined && release.sha256[asset] === hash ? "current" : "other";
    }),
  );

const isCliError = (error: unknown): error is CliError => error instanceof CliError;

/**
 * Downloads `url` (following redirects) into a new file beside `target`, checks its SHA-256 and only then renames it
 * over `target`. A mismatch, a short body or any failure leaves `target` untouched and nothing else behind.
 */
export const downloadVerified = async (url: string, expected: string, target: string, label: string) => {
  const directory = resolve(target, "..");
  await mkdir(directory, { recursive: true, mode: 0o755 });
  const temporary = join(directory, `.impactd-${randomUUID()}.download`);
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      headers: { "user-agent": `impact-cli/${cliVersion}` },
    });
  } catch (error) {
    throw new CliError({
      message: `Cannot download ${label}: ${error instanceof Error ? error.message : "no answer"}.`,
    });
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new CliError({ message: `Cannot download ${label}: HTTP ${response.status}.` });
  }
  const hash = createHash("sha256");
  const file = await open(temporary, "wx", 0o700);
  let size = 0;
  try {
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > MAX_BYTES) throw new CliError({ message: `Refused ${label}: larger than any impactd build.` });
        hash.update(chunk);
        await file.write(chunk);
      }
      await file.sync();
    } finally {
      await file.close();
    }
    const actual = hash.digest("hex");
    if (actual !== expected.toLowerCase())
      throw new CliError({
        message: `Refused ${label}: its SHA-256 ${actual} is not the ${expected} this CLI pins. Nothing was installed.`,
      });
    await chmod(temporary, 0o755);
    await replaceFile(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    if (isCliError(error)) throw error;
    throw new CliError({
      message: `Cannot install ${label}: ${error instanceof Error ? error.message : "the download failed"}.`,
    });
  }
};

/** Renames `source` over `target`; Windows can't replace a running executable, so it moves that one aside first. */
const replaceFile = async (source: string, target: string) => {
  try {
    await rename(source, target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) throw error;
    await rename(target, join(resolve(target, ".."), `.impactd-${randomUUID()}.old.exe`));
    await rename(source, target);
  }
};

/** Removes files earlier installs left (failed downloads, Windows binaries moved aside while running). */
const sweepLeftovers = async (directory: string) => {
  const names = await readdir(directory).catch(() => [] as string[]);
  await Promise.all(
    names
      .filter((name) => name.startsWith(".impactd-"))
      .map((name) => rm(join(directory, name), { force: true }).catch(() => {})),
  );
};

/** Downloads, verifies and installs the pinned build into `~/.impact/bin`, unless it is there already. */
export const installBinary = Effect.fn("installBinary")(function* (release: PinnedRelease = DAEMON_RELEASE) {
  const { asset, sha256, url } = yield* pinnedAsset(release);
  const path = installedPath();
  if ((yield* installedState(release)) === "current") return { path, version: release.version, installed: false };
  yield* Effect.promise(() => sweepLeftovers(daemonDirectory()));
  const label = `impactd ${release.version} (${asset})`;
  yield* withProgress(
    `Downloading ${label}…`,
    Effect.tryPromise({
      try: () => downloadVerified(url, sha256, path, label),
      catch: (error) => (isCliError(error) ? error : new CliError({ message: `Cannot install ${label}.` })),
    }),
  );
  return { path, version: release.version, installed: true };
});

/**
 * The binary to run. `IMPACT_DAEMON_BIN` wins as given. Otherwise the installed file must hash to the pinned build:
 * with `install` a missing or different one is downloaded first, without it the command is refused.
 */
export const resolveBinary = Effect.fn("resolveBinary")(function* (options: {
  readonly install: boolean;
  readonly release?: PinnedRelease;
}) {
  const override = process.env.IMPACT_DAEMON_BIN;
  if (override) return { path: resolve(override), version: undefined } satisfies DaemonBinary;
  const release = options.release ?? DAEMON_RELEASE;
  const state = yield* installedState(release);
  if (state === "current") return { path: installedPath(), version: release.version } satisfies DaemonBinary;
  if (!options.install)
    return yield* new CliError({
      message:
        state === "missing"
          ? "impactd is not installed. Run impact daemon install."
          : `The installed impactd is not the ${release.version} this CLI pins. Run impact daemon install.`,
    });
  const installed = yield* installBinary(release);
  return { path: installed.path, version: installed.version } satisfies DaemonBinary;
});
