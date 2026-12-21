import { z } from "zod";

// null takes the case away from its agent (back to the manager only).
export const assignAgentBodySchema = z.object({
  agentId: z.uuid("Invalid agent id").nullable(),
});

export type AssignAgentInput = z.output<typeof assignAgentBodySchema>;
