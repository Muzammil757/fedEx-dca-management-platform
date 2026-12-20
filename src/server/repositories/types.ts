import type { db } from "@/lib/db";

// A query runner: the shared client or an open transaction.
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Executor = typeof db | Tx;
