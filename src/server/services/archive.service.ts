import { listArchivedCases } from "@/server/repositories/archive.repository";
import { scoped } from "@/server/repositories/scope";
import type { AuthUser } from "./auth.service";
import { toArchivedCaseDto } from "./mappers";

export async function listArchive(user: AuthUser) {
  return (await listArchivedCases(scoped(user))).map(toArchivedCaseDto);
}
