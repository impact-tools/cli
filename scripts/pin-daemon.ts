/**
 * Pins an impactd release: reads its SHA256SUMS and rewrites `src/daemon/Release.ts` with the version and the hash
 * of every daemon binary it lists. Review the diff before committing; the CLI trusts nothing else.
 *
 *   bun run daemon:pin 0.1.0                       from https://github.com/impact-tools/daemon/releases/download/v0.1.0/SHA256SUMS
 *   bun run daemon:pin 0.1.0 --sums ./SHA256SUMS   from a local copy
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { parseSha256Sums, RELEASES_URL } from "../src/daemon/Binary.ts";

const [version, flag, sumsPath] = process.argv.slice(2);
if (
  !version ||
  !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) ||
  (flag !== undefined && (flag !== "--sums" || !sumsPath))
) {
  console.error("Usage: bun run daemon:pin <version> [--sums <SHA256SUMS file>]");
  process.exit(2);
}

const source = sumsPath ? `${sumsPath}` : `${RELEASES_URL}/v${version}/SHA256SUMS`;
const text = sumsPath
  ? await readFile(sumsPath, "utf8")
  : await fetch(source, { redirect: "follow" }).then(async (response) => {
      if (!response.ok) throw new Error(`${source}: HTTP ${response.status}`);
      return response.text();
    });
const sums = parseSha256Sums(text);
const names = Object.keys(sums).sort();
if (names.length === 0) throw new Error(`${source} lists no impactd binaries.`);

const target = fileURLToPath(new URL("../src/daemon/Release.ts", import.meta.url));
const current = await readFile(target, "utf8");
const header = current.slice(0, current.indexOf("export const DAEMON_RELEASE"));
const table = names.map((name) => `    ${JSON.stringify(name)}: ${JSON.stringify(sums[name])},`).join("\n");
await writeFile(
  target,
  `${header}export const DAEMON_RELEASE: PinnedRelease = {\n  version: ${JSON.stringify(version)},\n  sha256: {\n${table}\n  },\n};\n`,
);
console.log(`Pinned impactd ${version} (${names.join(", ")}) in src/daemon/Release.ts from ${source}.`);
