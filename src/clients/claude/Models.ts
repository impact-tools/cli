import { Effect, Option, Schema } from "effect";

import type { Connection } from "../../config/Connection.ts";

import { getJson } from "../../api/Http.ts";
import { CliError } from "../../Errors.ts";
import { claudeAliases } from "../../schemas/ModelVocabulary.ts";
import * as Setup from "../../setup/Claude.ts";

const Catalog = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      display_name: Schema.optional(Schema.String),
      description: Schema.optional(Schema.String),
      max_input_tokens: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
      max_tokens: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    }),
  ),
});
type Model = (typeof Catalog.Type.data)[number];

const CompactWindow = Schema.Union([
  Schema.Int.check(Schema.isBetween({ minimum: 100_000, maximum: 1_000_000 })),
  Schema.Literal("auto"),
]);
const CompactSettings = Schema.Struct({
  autoCompactWindow: Schema.optional(CompactWindow),
  modelSettings: Schema.optional(
    Schema.Record(Schema.String, Schema.Struct({ autoCompactWindow: Schema.optional(CompactWindow) })),
  ),
});

/**
 * The listed model a `--model` or settings value names. The list doesn't say which models are pinned
 * to a dated snapshot, so a `-YYYYMMDD` suffix on any Claude model's name selects the model itself.
 * A listed id is taken as it is first: `preset/<slug>` is the one listed id with a slash, and its row
 * carries the preset's own window. Any other id with a slash names no model.
 */
export function selectedModel(models: readonly Model[], id: string | undefined): Model | undefined {
  if (id === undefined) return undefined;
  const listed = models.find((model) => model.id === id);
  if (listed !== undefined || id.includes("/")) return listed;
  const named = (name: string) =>
    models.find(
      (model) =>
        model.id === name || claudeAliases({ id: model.id, contextTokens: model.max_input_tokens ?? 0 }).includes(name),
    );
  const lowered = id.toLowerCase();
  return named(lowered) ?? named(lowered.replace(/-\d{8}(?=\[1m\]$|$)/, ""));
}

/** A listed model in the setup generator's terms, which share the launch's windows and `/model` menu. */
const setupModel = (model: Model) => ({
  id: model.id,
  name: model.display_name ?? model.id,
  description: model.description,
  contextTokens: model.max_input_tokens ?? 0,
});

const ownWindow = (model: Model) => Setup.compactWindow(setupModel(model));

/** Compaction windows for non-Claude models that Claude Code does not know, unless the user chose a fitting one. */
export function modelWindows(models: readonly Model[], settings: Record<string, unknown>) {
  const saved: typeof CompactSettings.Type = Option.getOrElse(
    Schema.decodeOption(CompactSettings)(settings),
    () => ({}),
  );
  return Object.fromEntries(
    models.flatMap((model) => {
      const maximum = ownWindow(model);
      if (maximum === undefined) return [];
      const selected = saved.modelSettings?.[model.id]?.autoCompactWindow ?? saved.autoCompactWindow;
      if (selected === "auto" || (typeof selected === "number" && selected <= maximum)) return [];
      return [[model.id, { autoCompactWindow: maximum }]];
    }),
  );
}

/** `CLAUDE_CODE_MAX_CONTEXT_TOKENS` for the launch; see {@link Setup.unknownModelContext}. */
export const unknownModelContext = (models: readonly Model[], selected: Model | undefined) =>
  Setup.unknownModelContext(models.map(setupModel), selected && setupModel(selected));

export const claudeModels = Effect.fn("claudeModels")(function* (connection: Connection) {
  const catalog = yield* getJson(connection, "/v1/models", Catalog, {
    headers: { "anthropic-version": "2023-06-01" },
    invalid: "Impact returned an invalid Claude model catalog.",
  });
  if (catalog.data.length === 0) return yield* new CliError({ message: "Impact has no enabled models." });
  return {
    models: catalog.data,
    modelPicker: Setup.claudeModelPicker(catalog.data.map(setupModel)),
  };
});
