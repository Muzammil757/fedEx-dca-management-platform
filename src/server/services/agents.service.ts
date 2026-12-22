import { db } from "@/lib/db";
import { isOpenStatus } from "@/lib/workflow/case-workflow";
import { badRequest, conflict, notFound } from "@/server/errors";
import { findOrgAgent, listOrgAgents } from "@/server/repositories/agents.repository";
import {
  findCaseForUpdate,
  updateCaseById,
} from "@/server/repositories/cases.repository";
import { scoped } from "@/server/repositories/scope";
import type { AssignAgentInput } from "@/server/validation/agents";
import type { AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { toScopedCaseDto } from "./case-dto";

// The routes allow DCA managers only (docs/PLAN.md: "Agent assignment").
export async function listAgents(manager: AuthUser) {
  return listOrgAgents(scoped(manager));
}

// A manager gives one of its agency's open cases to one of its own agents,
// or takes it back (agentId null). The case row is locked for the change.
export async function assignAgent(manager: AuthUser, caseId: string, input: AssignAgentInput) {
  const scope = scoped(manager);
  const agent = input.agentId ? await findOrgAgent(scope, input.agentId) : null;
  if (input.agentId && !agent) {
    throw badRequest("Agent not found in your agency");
  }

  return db.transaction(async (tx) => {
    const existing = await findCaseForUpdate(scope, caseId, tx);
    if (!existing) throw notFound("Case not found");
    if (!isOpenStatus(existing.status)) {
      throw conflict(`A ${existing.status} case cannot be assigned`);
    }

    const updated = await updateCaseById(
      scope,
      caseId,
      { assignedAgentId: agent?.id ?? null, updatedAt: new Date() },
      tx
    );

    await recordActivity(
      {
        user: manager,
        enterpriseOrgId: existing.enterpriseOrgId,
        action: "assign_agent",
        entityType: "case",
        entityId: caseId,
        entityName: existing.caseNumber,
        description: agent
          ? `Assigned case ${existing.caseNumber} to agent ${agent.name}`
          : `Took case ${existing.caseNumber} back from its agent`,
        oldValues: { assignedAgentId: existing.assignedAgentId },
        newValues: { assignedAgentId: agent?.id ?? null },
      },
      tx
    );

    return toScopedCaseDto(scope, updated, tx);
  });
}
