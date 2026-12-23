// A case row as the API returns it, with the SLA computed from the
// enterprise's real policies (read with the caller's scope).
import type { Scope } from "@/server/repositories/scope";
import type { Executor } from "@/server/repositories/types";
import { toCaseDto } from "./mappers";
import { loadPolicyLookup } from "./sla-context";

type CaseInput = Parameters<typeof toCaseDto>[0];

export async function toScopedCaseDto(scope: Scope, row: CaseInput, executor?: Executor) {
  return toCaseDto(row, await loadPolicyLookup(scope, [row], executor));
}
