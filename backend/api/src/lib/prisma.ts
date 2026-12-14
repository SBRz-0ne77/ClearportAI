import { PrismaClient, type Prisma } from "@prisma/client";
import { env } from "../config/env.js";

declare global {
  // eslint-disable-next-line no-var
  var __clearportPrisma: PrismaClient | undefined;
}

export function isDatabaseEnabled(): boolean {
  return Boolean(env.DATABASE_URL);
}

export const prisma: PrismaClient =
  globalThis.__clearportPrisma ??
  new PrismaClient({
    log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (env.NODE_ENV !== "production") {
  globalThis.__clearportPrisma = prisma;
}

/**
 * Runs a callback inside a PostgreSQL transaction with `app.current_org_id`
 * set to the tenant UUID so Row-Level Security (RLS) policies isolate rows.
 */
export async function withOrgContext<T>(
  organizationId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_org_id', ${organizationId}, true)`;
    return fn(tx);
  });
}
