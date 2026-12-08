import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  ensureDefaultUsers,
  getVerifiedActiveSession,
  hashPassword,
  isDeactivatedEmail,
  isValidCorporateEmail,
} from "@/lib/crm/auth-server";
import { DEFAULT_ORG_ID, query } from "@/lib/crm/db";
import { sendSecurityAlert } from "@/lib/crm/mailer";
import { computeInitials, isValidUserRole, type UserRole } from "@/lib/crm/roles";

export const dynamic = "force-dynamic";

export interface TeamUserDto {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatarInitials: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function GET(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    await ensureDefaultUsers();
    const members = await query<TeamUserDto>(
      `SELECT "id", "name", "email", "role", "avatarInitials", "isActive",
              "lastLoginAt", "createdAt", "updatedAt"
       FROM "CrmUser"
       WHERE "organizationId" = $1
       ORDER BY
         CASE WHEN "role" = 'Owner / Admin' THEN 0 ELSE 1 END,
         "isActive" DESC,
         "createdAt" ASC`,
      [DEFAULT_ORG_ID]
    );

    return NextResponse.json({
      success: true,
      members,
      currentUserId: session.id,
      canManage: session.role === "Owner / Admin",
    });
  } catch (err: any) {
    console.error("GET /api/crm/team error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load team members." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if (session.role !== "Owner / Admin") {
      return NextResponse.json(
        { success: false, error: "Only Owner / Admin users can invite or create team members." },
        { status: 403 }
      );
    }

    await ensureDefaultUsers();
    const body = await req.json();
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const roleRaw = body.role ?? "Recruiter";
    const password = String(body.password || "");

    if (!name) {
      return NextResponse.json({ success: false, error: "Member name is required." }, { status: 400 });
    }
    if (!email || !email.includes("@")) {
      return NextResponse.json({ success: false, error: "A valid corporate email is required." }, { status: 400 });
    }
    if (!isValidCorporateEmail(email)) {
      return NextResponse.json(
        { success: false, error: "Only @nexorastaffingllp.com corporate emails are allowed." },
        { status: 400 }
      );
    }
    if (isDeactivatedEmail(email)) {
      return NextResponse.json(
        { success: false, error: "This email address is permanently deactivated." },
        { status: 403 }
      );
    }
    if (!isValidUserRole(roleRaw)) {
      return NextResponse.json({ success: false, error: "Invalid role specified." }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json(
        { success: false, error: "Password must be at least 8 characters long." },
        { status: 400 }
      );
    }

    const existing = await query<{ id: string }>(
      `SELECT "id" FROM "CrmUser" WHERE LOWER("email") = $1 LIMIT 1`,
      [email]
    );
    if (existing.length > 0) {
      return NextResponse.json(
        { success: false, error: `A team account for ${email} already exists.` },
        { status: 409 }
      );
    }

    const id = `u-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const avatarInitials = computeInitials(name);
    const passwordHash = hashPassword(password);

    const inserted = await query<TeamUserDto>(
      `INSERT INTO "CrmUser" (
         "id", "organizationId", "name", "email", "role", "avatarInitials", "passwordHash", "isActive"
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
       RETURNING "id", "name", "email", "role", "avatarInitials", "isActive", "lastLoginAt", "createdAt", "updatedAt"`,
      [id, DEFAULT_ORG_ID, name, email, roleRaw, avatarInitials, passwordHash]
    );

    await sendSecurityAlert({
      eventType: "TEAM_MEMBER_ADDED",
      severity: roleRaw === "Owner / Admin" ? "high" : "warning",
      actorEmail: session.email,
      actorName: session.name,
      pagePath: "/team",
      ipAddress: req.headers.get("x-forwarded-for") || "",
      userAgent: req.headers.get("user-agent") || "",
      details: `Added team member ${name} (${email}) with role "${roleRaw}".`,
    });

    return NextResponse.json({ success: true, member: inserted[0] }, { status: 201 });
  } catch (err: any) {
    console.error("POST /api/crm/team error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to add team member." },
      { status: 500 }
    );
  }
}
