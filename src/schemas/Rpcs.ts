import { RpcGroup } from "effect/rpc";

import { BillingRpcs } from "./Billing.ts";
import { Authentication } from "./CurrentUser.ts";
import { ErrorBoundary } from "./Errors.ts";

const deviceRpcs = BillingRpcs.filter((rpc) => rpc._tag === "ApiKeysCreate");

export class ImpactRpcs extends RpcGroup.make(...deviceRpcs)
  .middleware(Authentication)
  .middleware(ErrorBoundary) {}
