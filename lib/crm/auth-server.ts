import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { DEFAULT_ORG_ID, ensureCrmSchema, query } from "@/lib/crm/db";
import type { UserRole } from "@/lib/crm/roles";

export type { UserRole };

export const SESSION_COOKIE_NAME = "nexora_session";
export const ALLOWED_DOMAINS = ["@nexorastaffingllp.com", "@nexorastafingllp.com"];

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatarInitials: string;
  exp: number;
}

function getAuthSecret(): string {
  const secret = process.env.NEXTAUTH_SECRET || process.env.CRM_AUTH_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("Missing required environment variable: NEXTAUTH_SECRET or CRM_AUTH_SECRET");
  }
  return "nexora-crm-local-dev-secret";
}

export function isValidCorporateEmail(email: string): boolean {
  const lower = email.trim().toLowerCase();
  return ALLOWED_DOMAINS.some((domain) => lower.endsWith(domain));
}

export function isDeactivatedEmail(email: string): boolean {
  const lower = email.trim().toLowerCase();
  return lower === "krupal@nexorastaffingllp.com" || lower === "krupal@nexorastafingllp.com";
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

export function signSessionToken(
  user: Omit<SessionUser, "exp">,
  ttlSeconds = 60 * 60 * 24 * 7
): string {
  const payload: SessionUser = {
    ...user,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const sig = crypto
    .createHmac("sha256", getAuthSecret())
    .update(encodedPayload)
    .digest("base64url");
  return `${encodedPayload}.${sig}`;
}

export function verifySessionToken(token?: string | null): SessionUser | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  try {
    const expectedSig = crypto
      .createHmac("sha256", getAuthSecret())
      .update(encodedPayload)
      .digest("base64url");

    const a = Buffer.from(providedSig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const parsed = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as SessionUser;
    if (!parsed || !parsed.email || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    if (isDeactivatedEmail(parsed.email)) return null;
    return parsed;
  } catch {
    return null;
  }
}

let seededPromise: Promise<void> | null = null;

export async function ensureDefaultUsers(): Promise<void> {
  await ensureCrmSchema();
  if (!seededPromise) {
    seededPromise = (async () => {
      const existing = await query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM "CrmUser" WHERE "organizationId" = $1`,
        [DEFAULT_ORG_ID]
      );
      const userCount = existing[0]?.count ?? 0;

      const adminPassword = process.env.CRM_ADMIN_PASSWORD || process.env.ADMIN_PASSWORD;
      const teamPassword = process.env.CRM_TEAM_PASSWORD;

      // Only force-sync seed passwords from env when explicitly requested
      // so password resets and role updates made via Team & Roles persist.
      if (userCount > 0) {
        if (process.env.CRM_SYNC_ENV_PASSWORDS === "true") {
          if (adminPassword) {
            await query(
              `UPDATE "CrmUser" SET "passwordHash" = $1, "isActive" = TRUE, "updatedAt" = CURRENT_TIMESTAMP WHERE LOWER("email") = ANY($2::text[])`,
              [hashPassword(adminPassword), ["support@nexorastaffingllp.com", "connect@nexorastaffingllp.com"]]
            );
          }
          if (teamPassword) {
            await query(
              `UPDATE "CrmUser" SET "passwordHash" = $1, "updatedAt" = CURRENT_TIMESTAMP WHERE LOWER("email") = ANY($2::text[])`,
              [hashPassword(teamPassword), ["yatri@nexorastaffingllp.com", "priya@nexorastaffingllp.com", "rahul@nexorastaffingllp.com"]]
            );
          }
        }
        return;
      }

      const initialAdminPassword = adminPassword || "Krupal@2921";
      const initialTeamPassword = teamPassword || "Nexora@2026";

      const seedAccounts = [
        {
          id: "u-support-admin",
          name: "Support Admin",
          email: "support@nexorastaffingllp.com",
          role: "Owner / Admin",
          avatarInitials: "SA",
          passwordHash: hashPassword(initialAdminPassword),
        },
        {
          id: "u-connect-admin",
          name: "Connect Admin",
          email: "connect@nexorastaffingllp.com",
          role: "Owner / Admin",
          avatarInitials: "CA",
          passwordHash: hashPassword(initialAdminPassword),
        },
        {
          id: "u-yatri",
          name: "Yatri",
          email: "yatri@nexorastaffingllp.com",
          role: "Lead Sourcer",
          avatarInitials: "YS",
          passwordHash: hashPassword(initialTeamPassword),
        },
        {
          id: "u-priya",
          name: "Priya S.",
          email: "priya@nexorastaffingllp.com",
          role: "Senior Recruiter",
          avatarInitials: "PS",
          passwordHash: hashPassword(initialTeamPassword),
        },
        {
          id: "u-rahul",
          name: "Rahul K.",
          email: "rahul@nexorastaffingllp.com",
          role: "Account Manager",
          avatarInitials: "RK",
          passwordHash: hashPassword(initialTeamPassword),
        },
      ];

      for (const acc of seedAccounts) {
        await query(
          `
            INSERT INTO "CrmUser" ("id", "organizationId", "name", "email", "role", "avatarInitials", "passwordHash", "isActive")
            VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
            ON CONFLICT ("email") DO NOTHING
          `,
          [acc.id, DEFAULT_ORG_ID, acc.name, acc.email, acc.role, acc.avatarInitials, acc.passwordHash]
        );
      }
    })().catch((err) => {
      seededPromise = null;
      throw err;
    });
  }
  return seededPromise;
}

export function getSessionFromRequest(req: NextRequest): SessionUser | null {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export async function getVerifiedActiveSession(req: NextRequest): Promise<SessionUser | null> {
  const session = getSessionFromRequest(req);
  if (!session) return null;

  await ensureDefaultUsers();
  const rows = await query<{
    id: string;
    name: string;
    email: string;
    role: UserRole;
    avatarInitials: string;
    isActive: boolean;
  }>(
    `SELECT "id", "name", "email", "role", "avatarInitials", "isActive"
     FROM "CrmUser"
     WHERE "id" = $1 AND "organizationId" = $2
     LIMIT 1`,
    [session.id, DEFAULT_ORG_ID]
  );

  const dbUser = rows[0];
  if (!dbUser || !dbUser.isActive || isDeactivatedEmail(dbUser.email)) {
    return null;
  }

  return {
    ...session,
    name: dbUser.name,
    email: dbUser.email,
    role: dbUser.role,
    avatarInitials: dbUser.avatarInitials,
  };
}

export async function getCurrentSession(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export async function requireRolePermission(
  req: NextRequest,
  check: (role: UserRole) => boolean,
  deniedMessage = "Forbidden: your role does not have permission for this action."
): Promise<{ session: SessionUser; response?: never } | { session?: never; response: NextResponse }> {
  const session = await getVerifiedActiveSession(req);
  if (!session) {
    return {
      response: NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 }),
    };
  }
  if (!check(session.role)) {
    return {
      response: NextResponse.json({ success: false, error: deniedMessage }, { status: 403 }),
    };
  }
  return { session };
}
