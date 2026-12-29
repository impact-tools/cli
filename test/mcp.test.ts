import { NodeServices } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { prepareClaude } from "@/clients/claude/Prepare.ts";
import { route } from "@/clients/codex/Proxy.ts";
import { prepareOpenCode } from "@/clients/opencode/Prepare.ts";
import { enabledMcpServers, readMcpSettings, setMcpServers } from "@/config/Mcp.ts";
import { claudeMcpConfig, codexMcpServers, MCP_SERVER_IDS, MCP_SERVERS, mcpSteps, MCP_TOOLS } from "@/setup/Mcp.ts";

import { isolatedEnvironment } from "./support/Environment.ts";
import { connection, impactHttp, key } from "./support/Impact.ts";

const environment = isolatedEnvironment();
const services = Layer.mergeAll(NodeServices.layer, impactHttp());
const Json = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Any));
const run = promisify(execFile);
const impact = (args: string[]) =>
  run("bun", ["--no-env-file", resolve("src/main.ts"), ...args], {
    env: { ...process.env, IMPACT_API_KEY: key, IMPACT_BASE_URL: connection.baseUrl },
  });

describe("MCP settings", () => {
  it.effect("start with nothing on, and turn servers on and off one by one", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* readMcpSettings, { enabled: [], dismissed: [] });
      yield* setMcpServers(["firecrawl", "context7"], true);
      assert.deepStrictEqual((yield* readMcpSettings).enabled, ["context7", "firecrawl"]);
      yield* setMcpServers(["firecrawl"], false);
      assert.deepStrictEqual(yield* enabledMcpServers, ["context7"]);
      const saved = JSON.parse(yield* Effect.promise(() => readFile(join(environment.directory, "mcp.json"), "utf8")));
      assert.deepStrictEqual(saved, { enabled: ["context7"], dismissed: [] });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("read combined search settings as X Search without adding a duplicate", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        writeFile(
          join(environment.directory, "mcp.json"),
          JSON.stringify({ enabled: ["context7"], dismissed: ["search", "x-search"] }),
        ),
      );
      assert.deepStrictEqual(yield* readMcpSettings, { enabled: ["context7"], dismissed: ["x-search"] });
      assert.deepStrictEqual(yield* enabledMcpServers, ["context7"]);
      process.env.IMPACT_MCP = "search,x-search";
      assert.deepStrictEqual(yield* enabledMcpServers, ["x-search"]);
      delete process.env.IMPACT_MCP;
      yield* Effect.promise(() =>
        writeFile(
          join(environment.directory, "mcp.json"),
          JSON.stringify({ enabled: ["search", "firecrawl"], dismissed: [] }),
        ),
      );
      assert.deepStrictEqual(yield* enabledMcpServers, ["firecrawl", "x-search"]);
      yield* setMcpServers(["studio"], true);
      const saved = JSON.parse(yield* Effect.promise(() => readFile(join(environment.directory, "mcp.json"), "utf8")));
      assert.deepStrictEqual(saved.enabled, ["firecrawl", "x-search", "studio"]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("let IMPACT_MCP choose for one launch", () =>
    Effect.gen(function* () {
      yield* setMcpServers(["context7"], true);
      process.env.IMPACT_MCP = "";
      assert.deepStrictEqual(yield* enabledMcpServers, []);
      process.env.IMPACT_MCP = "firecrawl, nonsense";
      assert.deepStrictEqual(yield* enabledMcpServers, ["firecrawl"]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("MCP in launches", () => {
  it.effect("gives Claude the enabled servers with a header helper, never the key", () =>
    Effect.gen(function* () {
      yield* setMcpServers(["context7"], true);
      const prepared = yield* prepareClaude({ executable: "claude", args: ["-p", "x"], connection });
      const index = prepared.args.indexOf("--mcp-config");
      assert.isAbove(index, 0);
      const config = yield* Schema.decodeEffect(Json)(prepared.args[index + 1]!);
      assert.deepStrictEqual(Object.keys(config.mcpServers), ["context7"]);
      assert.strictEqual(config.mcpServers.context7.url, `${connection.baseUrl}/mcp/context7`);
      assert.include(config.mcpServers.context7.headersHelper, "mcp-headers");
      assert.notInclude(prepared.args.join(" "), key);
      assert.deepStrictEqual(prepared.args.slice(-2), ["-p", "x"]);
    }).pipe(Effect.provide(services)),
  );

  it.effect("adds nothing to Claude while every server is off", () =>
    Effect.gen(function* () {
      const prepared = yield* prepareClaude({ executable: "claude", args: [], connection });
      assert.notInclude(prepared.args, "--mcp-config");
    }).pipe(Effect.provide(services)),
  );

  it.effect("merges the servers over OpenCode's own inline MCP settings", () =>
    Effect.gen(function* () {
      yield* setMcpServers(["firecrawl"], true);
      process.env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ mcp: { mine: { type: "local", command: ["x"] } } });
      const prepared = yield* prepareOpenCode({ executable: "opencode", args: [], connection });
      const settings = JSON.parse(prepared.env.OPENCODE_CONFIG_CONTENT!);
      assert.deepStrictEqual(Object.keys(settings.mcp), ["mine", "firecrawl"]);
      assert.deepStrictEqual(settings.mcp.firecrawl, {
        type: "remote",
        url: `${connection.baseUrl}/mcp/firecrawl`,
        oauth: false,
        headers: { Authorization: "Bearer {env:IMPACT_API_KEY}" },
      });
      assert.notInclude(prepared.env.OPENCODE_CONFIG_CONTENT!, key);
    }).pipe(Effect.provide(services)),
  );

  it("points Codex at the proxy, which forwards the MCP paths with the key", () => {
    assert.deepStrictEqual(codexMcpServers(["context7"], "https://127.0.0.1:1/p"), {
      context7: { url: "https://127.0.0.1:1/p/mcp/context7" },
    });
    for (const server of Object.values(MCP_SERVERS)) {
      assert.deepStrictEqual(route(`/p${server.path}`, "/p"), { forward: server.path });
    }
    assert.deepStrictEqual(route("/p/mcp/x-search", "/p"), { forward: "/mcp/x-search" });
    assert.isUndefined(route("/p/mcp/search", "/p"));
    assert.isUndefined(route("/p/mcp/other", "/p"));
  });

  it("builds Claude's config for several servers at one origin", () => {
    assert.deepStrictEqual(
      Object.keys(claudeMcpConfig(["context7", "firecrawl", "x-search"], "https://x", "h").mcpServers),
      ["context7", "firecrawl", "x-search"],
    );
  });
});

describe("manual MCP setup", () => {
  it.each(MCP_TOOLS)("%s gets steps that name every server and parse", (tool) => {
    const steps = mcpSteps(tool, MCP_SERVER_IDS, { models: [], apiKey: key, platform: "unix" });
    const text = JSON.stringify(steps);
    assert.include(text, "/mcp/x-search");
    assert.include(text, "/mcp/firecrawl");
    assert.notInclude(text, "/mcp/search");
    for (const server of Object.values(MCP_SERVERS)) assert.include(text, server.path);
    for (const step of steps) if (step.kind === "code" && step.language === "json") JSON.parse(step.code);
  });
});

describe("impact mcp", () => {
  it("turns servers on, lists them and refuses an unknown one", async () => {
    const enabled = await impact(["mcp", "enable", "context7", "search", "x-search"]);
    assert.include(enabled.stdout, "Context7 and X Search on:");
    assert.include(enabled.stdout, "add them from the next launch");
    const listed = await impact(["mcp", "list"]);
    assert.include(listed.stdout, "context7: on");
    assert.include(listed.stdout, "firecrawl: off");
    assert.include(listed.stdout, "x-search: on");
    assert.notMatch(listed.stdout, /^search:/mu);
    const error = await impact(["mcp", "enable", "nope"]).catch((failure: { stderr: string }) => failure);
    assert.include("stderr" in error ? error.stderr : "", "Unknown MCP server nope.");
    await impact(["mcp", "disable", "context7", "x-search"]);
    assert.include((await impact(["mcp", "list"])).stdout, "context7: off");
    assert.include((await impact(["mcp", "enable", "firecrawl"])).stdout, "add it from the next launch");
    // Six launches of the CLI in one test: under a loaded machine, past the default timeout.
  }, 20_000);
});
