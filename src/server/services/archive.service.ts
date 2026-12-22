import { countArchivedCases, listArchivedCases } from "@/server/repositories/archive.repository";
import { scoped } from "@/server/repositories/scope";
import type { ListArchiveQuery } from "@/server/validation/archive";
import type { AuthUser } from "./auth.service";
import { toArchivedCaseDto } from "./mappers";

export async function listArchive(user: AuthUser, query: ListArchiveQuery) {
  const scope = scoped(user);
  const [rows, total] = await Promise.all([
    listArchivedCases(scope, { limit: query.pageSize, offset: (query.page - 1) * query.pageSize }),
    countArchivedCases(scope),
  ]);
  return { archived: rows.map(toArchivedCaseDto), total, page: query.page, pageSize: query.pageSize };
}
