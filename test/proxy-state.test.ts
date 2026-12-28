import { Effect } from "effect";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { expect, it } from "vitest";

import { createProxySetup, proxyPaths, requireSetup, upgradeProxySetup } from "../src/proxy/State.ts";
import { isolatedEnvironment } from "./support/Environment.ts";

isolatedEnvironment();

it("replaces an existing setup when generated files are written again", async () => {
  const first = await Effect.runPromise(createProxySetup());
  const original = await readFile(first.paths.config, "utf8");
  const second = await Effect.runPromise(createProxySetup(first.codex!.port));
  expect(second.paths.config).toBe(first.paths.config);
  expect(second.codex?.port).toBe(first.codex?.port);
  expect(await readFile(second.paths.config, "utf8")).not.toBe(original);
});

const legacy = {
  version: 1,
  port: 17419,
  username: "legacy-user",
  password: "legacy-password",
  sessionKey: "legacy-key",
  createdAt: "2026-10-09T00:00:00.000Z",
};

it("preserves the Codex endpoint and certificate when upgrading a stopped daemon", async () => {
  const first = await Effect.runPromise(createProxySetup());
  const previous = { ...legacy, codex: first.config.codex };
  await writeFile(first.paths.config, JSON.stringify(previous));
  const setup = await Effect.runPromise(requireSetup);
  expect(setup.config).toMatchObject({ version: 1, port: legacy.port });
  const updated = await Effect.runPromise(upgradeProxySetup(setup));
  expect(updated.codex?.baseUrl).toBe(first.codex?.baseUrl);
  expect(updated.codex?.tls).toEqual(first.codex?.tls);
  expect(updated.codex?.ca.fingerprint256).toBe(first.codex?.ca.fingerprint256);
  expect(updated.config.password).not.toBe(legacy.password);
  const saved = JSON.parse(await readFile(first.paths.config, "utf8"));
  expect(saved).toEqual({
    version: 2,
    username: updated.config.username,
    password: updated.config.password,
    codex: previous.codex,
  });
  const reloaded = await Effect.runPromise(requireSetup);
  expect((await Effect.runPromise(upgradeProxySetup(reloaded))).config).toEqual(updated.config);
});

it("adds a Codex endpoint to a setup from before Codex support", async () => {
  const paths = proxyPaths();
  await mkdir(paths.directory);
  await writeFile(paths.config, JSON.stringify(legacy));
  const setup = await Effect.runPromise(requireSetup);
  expect(setup.codex).toBeUndefined();
  const updated = await Effect.runPromise(upgradeProxySetup(setup));
  expect(updated.codex?.baseUrl).toMatch(/^https:\/\/127\.0\.0\.1:\d+\/.+/);
  expect((await Effect.runPromise(requireSetup)).codex?.baseUrl).toBe(updated.codex?.baseUrl);
});
