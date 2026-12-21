import { z } from "zod";

const reason = z.string().trim().min(1, "A reason is required").max(1000);

// POST /api/cases/:id/allocate (docs/PLAN.md, "Engine decisions" > Allocation):
//   auto:     the engine picks the best-fit agency (unassigned cases only);
//   override: the admin picks the agency, with a reason;
//   unassign: back to unassigned, with a reason (allocated cases only).
export const allocateBodySchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("auto") }),
  z.object({
    mode: z.literal("override"),
    agencyId: z.uuid("Invalid DCA agency id"),
    reason,
  }),
  z.object({ mode: z.literal("unassign"), reason }),
]);

// POST /api/allocations/batch: every unassigned case, or only these.
export const batchAllocateBodySchema = z.object({
  caseIds: z.array(z.uuid("Invalid case id")).min(1).max(500).optional(),
});

export type AllocateInput = z.output<typeof allocateBodySchema>;
export type BatchAllocateInput = z.output<typeof batchAllocateBodySchema>;
