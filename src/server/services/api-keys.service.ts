import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import type { ApiKey } from "@/lib/db/schema";
import { conflict, notFound, unauthorized } from "@/server/errors";
import {
  countActiveApiKeys,
  findActiveApiKeyByHash,
  findApiKeyForUpdate,
  insertApiKey,
  listApiKeys,
  revokeApiKeyById,
  touchApiKey,
} from "@/server/repositories/api-keys.repository";
import { scoped } from "@/server/repositories/scope";
import type { CreateApiKeyInput } from "@/server/validation/api-keys";
import { toAuthUser, type AuthUser } from "./auth.service";
import { recordActivity } from "./audit.service";
import { toPersonRef } from "./mappers";

// Keys are "riq_" + 32 random bytes (base64url). Only the SHA-256 hash is
// stored; the full key is returned once, when it is created.
const KEY_PREFIX = "riq_";
const PREFIX_LENGTH = 12; // "riq_" + 8 characters, shown in the list
const MAX_ACTIVE_KEYS = 10;

export const hashApiKey = (key: string) => createHash("sha256").update(key).digest("hex");

function generateApiKey(): string {
  return KEY_PREFIX + randomBytes(32).toString("base64url");
}

export function toApiKeyDto(
  k: ApiKey & { createdByUser?: Parameters<typeof toPersonRef>[0] }
) {
  return {
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    createdBy: toPersonRef(k.createdByUser),
    createdAt: (k.createdAt ?? new Date()).toISOString(),
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    revokedAt: k.revokedAt?.toISOString() ?? null,
  };
}

export async function listEnterpriseApiKeys(admin: AuthUser) {
  return (await listApiKeys(scoped(admin))).map(toApiKeyDto);
}

// ============================================
// CREATE (admin): returns the key itself once, with its list entry.
// ============================================
export async function createApiKey(admin: AuthUser, input: CreateApiKeyInput) {
  const scope = scoped(admin);
  const key = generateApiKey();
  const created = await db.transaction(async (tx) => {
    if ((await countActiveApiKeys(scope, tx)) >= MAX_ACTIVE_KEYS) {
      throw conflict(`An enterprise can hold at most ${MAX_ACTIVE_KEYS} active API keys. Revoke one first.`);
    }
    const row = await insertApiKey(
      {
        enterpriseOrgId: admin.orgId,
        name: input.name,
        prefix: key.slice(0, PREFIX_LENGTH),
        keyHash: hashApiKey(key),
        createdBy: admin.id,
      },
      tx
    );
    await recordActivity(
      {
        user: admin,
        action: "create",
        entityType: "api_key",
        entityId: row.id,
        entityName: row.name,
        description: `Created API key "${row.name}" (${row.prefix}…)`,
        newValues: { name: row.name, prefix: row.prefix },
      },
      tx
    );
    return row;
  });
  return { key, apiKey: toApiKeyDto({ ...created, createdByUser: admin }) };
}

// ============================================
// REVOKE (admin): the key stops working at once. Revoking twice is a 409.
// ============================================
export async function revokeApiKey(admin: AuthUser, id: string) {
  const scope = scoped(admin);
  const revoked = await db.transaction(async (tx) => {
    const existing = await findApiKeyForUpdate(scope, id, tx);
    if (!existing) throw notFound("API key not found");
    if (existing.revokedAt) throw conflict("This API key is already revoked");
    const row = await revokeApiKeyById(scope, id, admin.id, tx);
    await recordActivity(
      {
        user: admin,
        action: "revoke",
        entityType: "api_key",
        entityId: row.id,
        entityName: row.name,
        description: `Revoked API key "${row.name}" (${row.prefix}…)`,
        oldValues: { revokedAt: null },
        newValues: { revokedAt: row.revokedAt },
      },
      tx
    );
    return row;
  });
  return toApiKeyDto(revoked);
}

// ============================================
// AUTHENTICATE (ingestion API): "Authorization: Bearer <key>". The key acts
// for the admin who created it, who must still be an active admin of the
// key's enterprise. Any failure is the same 401.
// ============================================
export type ApiKeyActor = { key: ApiKey; actor: AuthUser };

export async function authenticateApiKey(authorization: string | null): Promise<ApiKeyActor> {
  const invalid = unauthorized("A valid API key is required: send Authorization: Bearer <key>");
  const match = authorization?.match(/^Bearer\s+(\S+)$/i);
  if (!match || !match[1].startsWith(KEY_PREFIX)) throw invalid;

  const found = await findActiveApiKeyByHash(hashApiKey(match[1]));
  const creator = found?.createdByUser;
  if (
    !found ||
    !creator?.isActive ||
    creator.role !== "enterprise_admin" ||
    creator.orgId !== found.enterpriseOrgId
  ) {
    throw invalid;
  }
  const { createdByUser: _creator, ...key } = found;
  const actor = toAuthUser(creator);
  await touchApiKey(scoped(actor), key.id, new Date());
  return { key, actor };
}
