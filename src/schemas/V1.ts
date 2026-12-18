import { Schema } from "effect";

/**
 * The `/v1` documents the CLI reads: the wallet and quota, the model lists in their OpenAI and
 * Anthropic shapes, and Codex's model catalog. The server builds each one against its encoded
 * type; the CLI keeps a byte-for-byte copy of this file and decodes with it.
 */

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

// ---------------------------------------------------------------------------------------------
// GET /v1/usage and /api/codex/usage

/** `name` is the account's display name; servers before it sent only the id and e-mail. */
const UsageAccount = Schema.Struct({ id: Schema.String, email: Schema.String, name: Schema.optional(Schema.String) });

/** Amounts are decimal USD strings. `balance` is what is available now: `total` minus `reserved`. */
const UsageCredits = Schema.Struct({
  has_credits: Schema.Boolean,
  unlimited: Schema.Boolean,
  balance: Schema.String,
  reserved: Schema.String,
  total: Schema.String,
});

/** A key's monthly limit, as Codex reads a usage window. */
const UsageWindow = Schema.Struct({
  used_percent: Schema.Finite,
  limit_window_seconds: Count,
  /** Unix seconds. */
  reset_at: Count,
});

/** The wallet in the shape Codex reads a ChatGPT plan's usage. */
/**
 * The plan credits of the paid period running now, in dollars as decimal strings like `credits`:
 * what the period was granted, has spent and holds for requests in flight, what is left, and when it
 * ends (Unix seconds). Unspent credits end with the period.
 */
export const UsagePlanCredits = Schema.Struct({
  granted: Schema.String,
  spent: Schema.String,
  held: Schema.String,
  remaining: Schema.String,
  ends_at: Schema.Finite,
});

export const V1Usage = Schema.Struct({
  currency: Schema.Literal("USD"),
  account: UsageAccount,
  plan_type: Schema.String,
  credits: UsageCredits,
  /** Null on Free; absent from servers before plan credits. */
  plan_credits: Schema.optional(Schema.NullOr(UsagePlanCredits)),
  rate_limit: Schema.Struct({
    allowed: Schema.Boolean,
    limit_reached: Schema.Boolean,
    primary_window: Schema.NullOr(UsageWindow),
    secondary_window: Schema.Null,
  }),
  rate_limit_name: Schema.String,
  /**
   * What the key can still spend, in dollars: the least of the wallet and what is left of its monthly
   * and lifetime limits, 0 for a key past its expiry, requests in flight not subtracted (Sub2API's balance
   * check reads it). Absent from servers before it.
   */
  remaining: Schema.optional(Schema.Finite),
  /**
   * The wallet's balance in dollars, never below zero and without the key's monthly limit, requests in flight
   * not subtracted. Absent from servers before it.
   */
  balance: Schema.optional(Schema.Finite),
  /** Always true: a key that isn't valid gets 401. Absent from servers before it. */
  isValid: Schema.optional(Schema.Boolean),
});
export type V1Usage = typeof V1Usage.Type;

/**
 * What a status line reads of the usage document: whose wallet and how much is in it. Servers
 * before the account and the wallet total sent only the available balance, so those stay optional.
 */
export const UsageWallet = Schema.Struct({
  currency: V1Usage.fields.currency,
  account: Schema.optional(UsageAccount),
  credits: Schema.Struct({
    balance: UsageCredits.fields.balance,
    reserved: Schema.optional(UsageCredits.fields.reserved),
    total: Schema.optional(UsageCredits.fields.total),
  }),
});
export type UsageWallet = typeof UsageWallet.Type;

// ---------------------------------------------------------------------------------------------
// GET /v1/models

const ModelListPricing = Schema.Struct({
  input: Schema.Finite,
  output: Schema.Finite,
  cached_input: Schema.Finite,
  cache_write: Schema.Finite,
  cache_write_1h: Schema.optional(Schema.Finite),
  long_context: Schema.optional(Schema.Struct({ min_input_tokens: Count, multiplier: Schema.Int })),
  unit: Schema.Literal("usd_per_1m_tokens"),
});

/** A row of the OpenAI-shaped list. `owned_by` is the model's brand; `display_name` is what pickers show. */
const OpenAiModel = Schema.Struct({
  id: Schema.String,
  display_name: Schema.String,
  object: Schema.Literal("model"),
  created: Count,
  owned_by: Schema.String,
  context_length: Count,
  max_output_tokens: Count,
  capabilities: Schema.Array(Schema.String),
  reasoning_efforts: Schema.Array(Schema.String),
  pricing: ModelListPricing,
  /** OpenRouter's fields, for the readers that take its list; servers before them sent none. */
  name: Schema.optional(Schema.String),
  architecture: Schema.optional(
    Schema.Struct({
      input_modalities: Schema.Array(Schema.String),
      output_modalities: Schema.Array(Schema.String),
    }),
  ),
  top_provider: Schema.optional(Schema.Struct({ context_length: Count, max_completion_tokens: Count })),
  /** Prices of one token as exact decimal strings, in `currency` (USD unless the list asked for another). */
  pricing_per_token: Schema.optional(
    Schema.Struct({
      prompt: Schema.String,
      completion: Schema.String,
      input_cache_read: Schema.String,
      input_cache_write: Schema.String,
      currency: Schema.String,
    }),
  ),
});

export const OpenAiModelList = Schema.Struct({ object: Schema.Literal("list"), data: Schema.Array(OpenAiModel) });
export type OpenAiModelList = typeof OpenAiModelList.Type;

/** What a key check reads of the OpenAI-shaped list: the ids it may use. */
export const ModelIdList = Schema.Struct({ data: Schema.Array(Schema.Struct({ id: OpenAiModel.fields.id })) });

const Support = Schema.Struct({ supported: Schema.Boolean });

/** Anthropic's ModelInfo, as Claude Code and Claude Desktop read it. */
export const AnthropicModel = Schema.Struct({
  id: Schema.String,
  display_name: Schema.String,
  description: Schema.String,
  type: Schema.Literal("model"),
  created_at: Schema.String,
  max_input_tokens: Count,
  max_tokens: Count,
  capabilities: Schema.Struct({
    batch: Support,
    citations: Support,
    code_execution: Support,
    context_management: Schema.Struct({
      supported: Schema.Boolean,
      clear_thinking_20251015: Schema.Null,
      clear_tool_uses_20250919: Schema.Null,
      compact_20260112: Schema.Null,
    }),
    effort: Schema.Struct({
      supported: Schema.Boolean,
      low: Support,
      medium: Support,
      high: Support,
      max: Support,
      xhigh: Schema.NullOr(Support),
    }),
    image_input: Support,
    pdf_input: Support,
    structured_outputs: Support,
    thinking: Schema.Struct({
      supported: Schema.Boolean,
      types: Schema.Struct({ adaptive: Support, enabled: Support }),
    }),
  }),
});

export const AnthropicModelList = Schema.Struct({ data: Schema.Array(AnthropicModel) });
export type AnthropicModelList = typeof AnthropicModelList.Type;

// ---------------------------------------------------------------------------------------------
// GET /v1/models?client_version=… and /backend-api/codex/models?client_version=…

const CodexSpeed = {
  default_service_tier: Schema.Null,
  additional_speed_tiers: Schema.Array(Schema.String),
  service_tiers: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, description: Schema.String })),
};

/** The fields Codex's model loader accepts, for a model Impact describes itself. */
export const CodexCatalogModel = Schema.Struct({
  ...CodexSpeed,
  slug: Schema.String,
  display_name: Schema.String,
  description: Schema.String,
  priority: Count,
  visibility: Schema.Literal("list"),
  supported_in_api: Schema.Literal(true),
  shell_type: Schema.Literal("unified_exec"),
  tool_mode: Schema.Literals(["direct", "code_mode_only"]),
  base_instructions: Schema.String,
  context_window: Count,
  max_context_window: Count,
  auto_compact_token_limit: Count,
  effective_context_window_percent: Schema.Literal(95),
  comp_hash: Schema.Null,
  input_modalities: Schema.Array(Schema.Literals(["text", "image", "audio"])),
  supported_reasoning_levels: Schema.Array(Schema.Struct({ effort: Schema.String, description: Schema.String })),
  default_reasoning_level: Schema.optional(Schema.String),
  supports_reasoning_summaries: Schema.Boolean,
  default_reasoning_summary: Schema.Literal("none"),
  support_verbosity: Schema.Literal(true),
  default_verbosity: Schema.Literal("low"),
  apply_patch_tool_type: Schema.Literal("freeform"),
  truncation_policy: Schema.Struct({ mode: Schema.Literal("tokens"), limit: Count }),
  supports_parallel_tool_calls: Schema.Literal(true),
  supports_image_detail_original: Schema.Boolean,
  experimental_supported_tools: Schema.Array(Schema.String),
  node_repl_disabled: Schema.Boolean,
  node_repl_auto_review_required: Schema.Boolean,
  include_apps_usage_instructions: Schema.Boolean,
  include_plugin_usage_instructions: Schema.Boolean,
});

/** ChatGPT's own row for an OpenAI model, kept whole under Impact's id, name and order. */
export const CodexNativeModel = Schema.StructWithRest(
  Schema.Struct({
    ...CodexSpeed,
    slug: Schema.String,
    display_name: Schema.String,
    priority: Count,
    visibility: Schema.Literal("list"),
    supported_in_api: Schema.Literal(true),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

export const CodexModelCatalog = Schema.Struct({
  models: Schema.Array(Schema.Union([CodexCatalogModel, CodexNativeModel])),
});
export type CodexModelCatalog = typeof CodexModelCatalog.Type;

// ---------------------------------------------------------------------------------------------
// GET /v1/dashboard/billing/{subscription,usage,credit_grants}, and the same paths without /v1

/*
 * A key's balance in the shapes of OpenAI's old billing documents, which New API and one-api read as a
 * channel's balance. Every amount is the key's own: what it has for the month (what is left plus what
 * it has spent since its UTC month began), what it has spent, and what is left: the least of the wallet
 * and what the key's monthly and lifetime limits leave, nothing once it has expired. No CLI reads these.
 */

/** The key's month in USD: every limit is what is left plus what the key has spent this month. */
export const BillingSubscription = Schema.Struct({
  object: Schema.Literal("billing_subscription"),
  /** Always true: a client that reads false counts the usage of the last hundred days, not the month's. */
  has_payment_method: Schema.Boolean,
  soft_limit_usd: Schema.Finite,
  hard_limit_usd: Schema.Finite,
  system_hard_limit_usd: Schema.Finite,
  /** When the key stops working, in Unix seconds; 0 for never. */
  access_until: Count,
});
export type BillingSubscription = typeof BillingSubscription.Type;

/** What the key has spent since its UTC month began, in US cents, whatever dates the request names. */
export const BillingUsage = Schema.Struct({
  object: Schema.Literal("list"),
  total_usage: Schema.Finite,
});
export type BillingUsage = typeof BillingUsage.Type;

/**
 * The key's grant in USD: granted (left plus spent), spent and left. What is spent counts from the key's
 * UTC month, or over its whole life for a key with a lifetime limit, whose grant is then that limit while
 * the balance covers it. No grants are listed.
 */
export const CreditGrants = Schema.Struct({
  object: Schema.Literal("credit_summary"),
  total_granted: Schema.Finite,
  total_used: Schema.Finite,
  total_available: Schema.Finite,
  grants: Schema.Struct({ object: Schema.Literal("list"), data: Schema.Array(Schema.Unknown) }),
});
export type CreditGrants = typeof CreditGrants.Type;

// ---------------------------------------------------------------------------------------------
// GET /v1/key

/**
 * The presented key's own limits, in the shape of OpenRouter's `GET /api/v1/key`, for scripts and the key
 * check page. Amounts are USD; nothing of the owner's account is in it.
 */
export const V1Key = Schema.Struct({
  data: Schema.Struct({
    /** The key's name. */
    label: Schema.String,
    /** What the key may spend over its whole life; null for a key without such a limit. */
    limit: Schema.NullOr(Schema.Finite),
    /** What the key has spent over its whole life. */
    usage: Schema.Finite,
    /**
     * What the key can still spend now, with or without a `limit`: the least of the balance it spends from
     * and what its limits leave, never below zero, requests in flight not subtracted.
     */
    limit_remaining: Schema.Finite,
    /** When the key stops working, as an ISO 8601 instant; null for never. */
    expires_at: Schema.NullOr(Schema.String),
    /** The model ids the key may call; null for every model. */
    allowed_models: Schema.NullOr(Schema.Array(Schema.String)),
    /** Whether the key is a client key, issued from someone else's balance. */
    is_client: Schema.Boolean,
  }),
});
export type V1Key = typeof V1Key.Type;
