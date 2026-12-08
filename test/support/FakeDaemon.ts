import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * A stand-in for impactd as a Node script that reports `version`. It keeps its state in `$HOME/.impactd`:
 * `machine.json` after `login`, `fake.json` while `run` lives, and `env.json` with the environment `run` got.
 */
export const fakeDaemonSource = (version: string) => `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const version = ${JSON.stringify(version)};
const dir = path.join(process.env.HOME, ".impactd");
const machineFile = path.join(dir, "machine.json");
const stateFile = path.join(dir, "fake.json");
const [command, ...args] = process.argv.slice(2);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const running = () => {
  try { const state = JSON.parse(fs.readFileSync(stateFile, "utf8")); return alive(state.pid) ? state : undefined; }
  catch { return undefined; }
};
const machine = () => fs.existsSync(machineFile) ? JSON.parse(fs.readFileSync(machineFile, "utf8")) : null;
fs.mkdirSync(dir, { recursive: true });
if (command === "info") console.log(JSON.stringify({ impactd: version, engine: { name: "fake" } }));
else if (command === "status") {
  const state = running();
  const report = state
    ? { pid: state.pid, version: state.version, state: "online", machine: machine(), connections: 0 }
    : { state: "stopped", machine: machine() };
  console.log(args.includes("--json") ? JSON.stringify(report) : "impactd " + report.state);
} else if (command === "stop") {
  const state = running();
  if (!state) { console.log("impactd is not running."); process.exit(0); }
  process.kill(state.pid, "SIGTERM");
  const until = Date.now() + 5000;
  const wait = () => alive(state.pid) && Date.now() < until ? setTimeout(wait, 50) : console.log("impactd stopped.");
  wait();
} else if (command === "run") {
  if (!machine()) { console.error("this machine is not registered"); process.exit(78); }
  if (running()) { console.error("another impactd runs"); process.exit(1); }
  fs.writeFileSync(path.join(dir, "env.json"), JSON.stringify(process.env));
  fs.writeFileSync(stateFile, JSON.stringify({ pid: process.pid, version }));
  console.error("fake impactd " + version + " is up");
  process.on("SIGTERM", () => { fs.rmSync(stateFile, { force: true }); process.exit(0); });
  setInterval(() => {}, 1 << 30);
} else if (command === "login") {
  fs.writeFileSync(machineFile, JSON.stringify({ id: "mch_1", name: "test-machine" }));
  fs.writeFileSync(path.join(dir, "login-args.json"), JSON.stringify(args));
  console.log("This machine is registered as test-machine (mch_1).");
} else if (command === "logout") {
  fs.rmSync(machineFile, { force: true });
  console.log("This machine's credentials were deleted.");
} else { console.error("unknown command " + command); process.exit(2); }
`;

export const writeFakeDaemon = async (path: string, version: string) => {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, fakeDaemonSource(version));
  await chmod(path, 0o755);
  return path;
};

/** Stops a fake daemon still running under `home`, so no test leaves a process behind. */
export const killFakeDaemon = async (home: string) => {
  try {
    const { pid } = JSON.parse(await readFile(join(home, ".impactd", "fake.json"), "utf8")) as { pid: number };
    process.kill(pid, "SIGTERM");
  } catch {
    /* Not running. */
  }
};
