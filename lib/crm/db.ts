import { Pool, type PoolClient } from "pg";

// Prevent multiple pool instances during hot-reloading in development
const globalForDb = globalThis as unknown as {
  crmDbPool: Pool | undefined;
  crmSchemaPromise: Promise<void> | undefined;
};

function getConnectionString(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error("Missing required environment variable: DATABASE_URL");
  }
  return url;
}

export const pool =
  globalForDb.crmDbPool ??
  new Pool({
    connectionString: getConnectionString(),
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 8000,
    ssl: {
      rejectUnauthorized: false,
    },
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.crmDbPool = pool;
}

export const DEFAULT_ORG_ID = process.env.CRM_DEFAULT_ORG_ID || "org_nexora_default";

export async function query<T = any>(text: string, params?: any[]): Promise<T[]> {
  const client = await pool.connect();
  try {
    const res = await client.query(text, params);
    return res.rows as T[];
  } finally {
    client.release();
  }
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Idempotently ensures auxiliary CRM tables (Google Sheet connections, import/sync logs)
 * and lookup indexes exist in PostgreSQL. Safe to call across requests.
 */
export async function ensureCrmSchema(): Promise<void> {
  if (!globalForDb.crmSchemaPromise) {
    globalForDb.crmSchemaPromise = (async () => {
      const client = await pool.connect();
      try {
        await client.query(`
          CREATE TABLE IF NOT EXISTS "CrmSheetSource" (
            "id" TEXT PRIMARY KEY,
            "organizationId" TEXT NOT NULL,
            "name" TEXT NOT NULL,
            "sheetUrl" TEXT NOT NULL,
            "spreadsheetId" TEXT NOT NULL,
            "gid" TEXT DEFAULT '0',
            "sheetName" TEXT DEFAULT '',
            "targetType" TEXT NOT NULL DEFAULT 'leads',
            "duplicateMode" TEXT NOT NULL DEFAULT 'skip',
            "lastSyncedAt" TIMESTAMP(3),
            "lastSyncCount" INTEGER NOT NULL DEFAULT 0,
            "lastSyncStatus" TEXT NOT NULL DEFAULT 'ready',
            "lastSyncSummary" TEXT NOT NULL DEFAULT '',
            "createdBy" TEXT NOT NULL DEFAULT 'Support Admin',
            "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS "CrmImportLog" (
            "id" TEXT PRIMARY KEY,
            "organizationId" TEXT NOT NULL,
            "actionType" TEXT NOT NULL,
            "targetType" TEXT NOT NULL,
            "sourceName" TEXT NOT NULL,
            "addedCount" INTEGER NOT NULL DEFAULT 0,
            "updatedCount" INTEGER NOT NULL DEFAULT 0,
            "skippedCount" INTEGER NOT NULL DEFAULT 0,
            "actor" TEXT NOT NULL DEFAULT 'Support Admin',
            "details" TEXT NOT NULL DEFAULT '',
            "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS "CrmUser" (
            "id" TEXT PRIMARY KEY,
            "organizationId" TEXT NOT NULL,
            "name" TEXT NOT NULL,
            "email" TEXT NOT NULL UNIQUE,
            "role" TEXT NOT NULL DEFAULT 'Recruiter',
            "avatarInitials" TEXT NOT NULL DEFAULT 'NX',
            "passwordHash" TEXT NOT NULL,
            "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
            "lastLoginAt" TIMESTAMP(3),
            "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS "CrmSecurityEvent" (
            "id" TEXT PRIMARY KEY,
            "organizationId" TEXT NOT NULL,
            "eventType" TEXT NOT NULL,
            "severity" TEXT NOT NULL DEFAULT 'info',
            "actorEmail" TEXT NOT NULL DEFAULT '',
            "actorName" TEXT NOT NULL DEFAULT '',
            "pagePath" TEXT NOT NULL DEFAULT '',
            "ipAddress" TEXT NOT NULL DEFAULT '',
            "userAgent" TEXT NOT NULL DEFAULT '',
            "details" TEXT NOT NULL DEFAULT '',
            "emailSent" BOOLEAN NOT NULL DEFAULT FALSE,
            "emailStatus" TEXT NOT NULL DEFAULT 'pending',
            "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS "CrmWorkspaceSetting" (
            "organizationId" TEXT PRIMARY KEY,
            "workspaceName" TEXT NOT NULL DEFAULT 'Nexora Recruitment',
            "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata (IST)',
            "alertEmail" TEXT NOT NULL DEFAULT 'support@nexorastaffingllp.com',
            "emailNotificationsEnabled" BOOLEAN NOT NULL DEFAULT TRUE,
            "calendarSyncEnabled" BOOLEAN NOT NULL DEFAULT TRUE,
            "resumeParserEnabled" BOOLEAN NOT NULL DEFAULT TRUE,
            "updatedBy" TEXT NOT NULL DEFAULT 'Support Admin',
            "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS "CrmSalesKpi" (
            "id" TEXT PRIMARY KEY,
            "organizationId" TEXT NOT NULL,
            "reportDate" TEXT NOT NULL,
            "salesPerson" TEXT NOT NULL,
            "newLeads" INTEGER NOT NULL DEFAULT 0,
            "newCalls" INTEGER NOT NULL DEFAULT 0,
            "followUps" INTEGER NOT NULL DEFAULT 0,
            "vm" INTEGER NOT NULL DEFAULT 0,
            "connect" INTEGER NOT NULL DEFAULT 0,
            "callDurationMin" DOUBLE PRECISION NOT NULL DEFAULT 0,
            "pipeline" INTEGER NOT NULL DEFAULT 0,
            "closings" INTEGER NOT NULL DEFAULT 0,
            "targetAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
            "amountReceived" DOUBLE PRECISION NOT NULL DEFAULT 0,
            "pendingTarget" DOUBLE PRECISION NOT NULL DEFAULT 0,
            "remarks" TEXT NOT NULL DEFAULT '',
            "sourceName" TEXT NOT NULL DEFAULT 'Manual',
            "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE ("organizationId", "reportDate", "salesPerson")
          );

          CREATE TABLE IF NOT EXISTS "CrmBdeKpi" (
            "id" TEXT PRIMARY KEY,
            "organizationId" TEXT NOT NULL,
            "reportDate" TEXT NOT NULL,
            "leadPerson" TEXT NOT NULL,
            "newLeads" INTEGER NOT NULL DEFAULT 0,
            "hotLeads" INTEGER NOT NULL DEFAULT 0,
            "coldLeads" INTEGER NOT NULL DEFAULT 0,
            "totalLeads" INTEGER NOT NULL DEFAULT 0,
            "target" INTEGER NOT NULL DEFAULT 0,
            "pendingTarget" INTEGER NOT NULL DEFAULT 0,
            "completeTarget" INTEGER NOT NULL DEFAULT 0,
            "remarks" TEXT NOT NULL DEFAULT '',
            "sourceName" TEXT NOT NULL DEFAULT 'Manual',
            "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE ("organizationId", "reportDate", "leadPerson")
          );

          CREATE INDEX IF NOT EXISTS "CrmSalesKpi_org_date_idx"
            ON "CrmSalesKpi" ("organizationId", "reportDate" DESC);
          CREATE INDEX IF NOT EXISTS "CrmBdeKpi_org_date_idx"
            ON "CrmBdeKpi" ("organizationId", "reportDate" DESC);

          CREATE TABLE IF NOT EXISTS "CrmOAuthConnection" (
            "id" TEXT PRIMARY KEY,
            "organizationId" TEXT NOT NULL,
            "provider" TEXT NOT NULL,
            "accountEmail" TEXT NOT NULL DEFAULT '',
            "accountName" TEXT NOT NULL DEFAULT '',
            "accessTokenEnc" TEXT NOT NULL,
            "refreshTokenEnc" TEXT NOT NULL DEFAULT '',
            "scope" TEXT NOT NULL DEFAULT '',
            "expiresAt" TIMESTAMP(3),
            "connectedBy" TEXT NOT NULL DEFAULT '',
            "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE ("organizationId", "provider")
          );

          CREATE INDEX IF NOT EXISTS "CrmLead_org_created_idx"
            ON "CrmLead" ("organizationId", "createdAt" DESC);
          ALTER TABLE "CrmLead" ADD COLUMN IF NOT EXISTS "normalizedEmail" TEXT;
          ALTER TABLE "CrmLead" ADD COLUMN IF NOT EXISTS "normalizedPhone" TEXT;
          ALTER TABLE "CrmLead" ADD COLUMN IF NOT EXISTS "normalizedLinkedin" TEXT;
          ALTER TABLE "CrmLead" ADD COLUMN IF NOT EXISTS "externalId" TEXT;
          ALTER TABLE "CrmLead" ADD COLUMN IF NOT EXISTS "observers" TEXT;
          ALTER TABLE "CrmLead" ADD COLUMN IF NOT EXISTS "createdBy" TEXT;
          ALTER TABLE "CrmLead" ADD COLUMN IF NOT EXISTS "modifiedBy" TEXT;
          ALTER TABLE "CrmLead" ADD COLUMN IF NOT EXISTS "lastContactAt" TEXT;
          ALTER TABLE "CrmLead" ADD COLUMN IF NOT EXISTS "extraData" JSONB DEFAULT '{}'::jsonb;
          CREATE UNIQUE INDEX IF NOT EXISTS "CrmLead_org_norm_email_uq"
            ON "CrmLead" ("organizationId", "normalizedEmail")
            WHERE "normalizedEmail" IS NOT NULL AND "normalizedEmail" <> '';
          CREATE UNIQUE INDEX IF NOT EXISTS "CrmLead_org_norm_phone_uq"
            ON "CrmLead" ("organizationId", "normalizedPhone")
            WHERE "normalizedPhone" IS NOT NULL AND "normalizedPhone" <> '';
          CREATE UNIQUE INDEX IF NOT EXISTS "CrmLead_org_norm_linkedin_uq"
            ON "CrmLead" ("organizationId", "normalizedLinkedin")
            WHERE "normalizedLinkedin" IS NOT NULL AND "normalizedLinkedin" <> '';
          CREATE INDEX IF NOT EXISTS "CrmNote_org_record_idx"
            ON "CrmNote" ("organizationId", "recordType", "recordId");
          CREATE INDEX IF NOT EXISTS "CrmSheetSource_org_idx"
            ON "CrmSheetSource" ("organizationId", "updatedAt" DESC);
          CREATE INDEX IF NOT EXISTS "CrmImportLog_org_idx"
            ON "CrmImportLog" ("organizationId", "createdAt" DESC);
          CREATE INDEX IF NOT EXISTS "CrmSecurityEvent_org_idx"
            ON "CrmSecurityEvent" ("organizationId", "createdAt" DESC);
        `);
      } catch (err) {
        globalForDb.crmSchemaPromise = undefined;
        throw err;
      } finally {
        client.release();
      }
    })();
  }
  return globalForDb.crmSchemaPromise;
}
