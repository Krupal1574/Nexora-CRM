import { NextRequest, NextResponse } from "next/server";
import {
  ensureDefaultUsers,
  getVerifiedActiveSession,
  hashPassword,
} from "@/lib/crm/auth-server";
import { DEFAULT_ORG_ID, query } from "@/lib/crm/db";
import { sendSecurityAlert } from "@/lib/crm/mailer";
import { computeInitials, isValidUserRole, type UserRole } from "@/lib/crm/roles";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if (session.role !== "Owner / Admin") {
      return NextResponse.json(
        { success: false, error: "Only Owner / Admin users can modify team members or roles." },
        { status: 403 }
      );
    }

    await ensureDefaultUsers();
    const { id } = await params;
    const body = await req.json();

    const rows = await query<{
      id: string;
      name: string;
      email: string;
      role: UserRole;
      isActive: boolean;
    }>(
      `SELECT "id", "name", "email", "role", "isActive"
       FROM "CrmUser"
       WHERE "id" = $1 AND "organizationId" = $2
       LIMIT 1`,
      [id, DEFAULT_ORG_ID]
    );

    const target = rows[0];
    if (!target) {
      return NextResponse.json({ success: false, error: "Team member not found." }, { status: 404 });
    }

    const nextName = body.name !== undefined ? String(body.name).trim() : target.name;
    if (!nextName) {
      return NextResponse.json({ success: false, error: "Member name cannot be empty." }, { status: 400 });
    }

    const nextRole = body.role !== undefined ? body.role : target.role;
    if (!isValidUserRole(nextRole)) {
      return NextResponse.json({ success: false, error: "Invalid role specified." }, { status: 400 });
    }

    const nextActive = body.isActive !== undefined ? Boolean(body.isActive) : target.isActive;

    // Self-protection checks
    if (target.id === session.id) {
      if (nextRole !== "Owner / Admin") {
        return NextResponse.json(
          { success: false, error: "You cannot demote your own Owner / Admin role." },
          { status: 400 }
        );
      }
      if (!nextActive) {
        return NextResponse.json(
          { success: false, error: "You cannot suspend your own account." },
          { status: 400 }
        );
      }
    }

    // Ensure at least one active Owner / Admin remains
    const removingAdminPrivilege =
      target.role === "Owner / Admin" && target.isActive && (nextRole !== "Owner / Admin" || !nextActive);
    if (removingAdminPrivilege) {
      const adminCountRows = await query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM "CrmUser"
         WHERE "organizationId" = $1 AND "role" = 'Owner / Admin' AND "isActive" = TRUE AND "id" <> $2`,
        [DEFAULT_ORG_ID, target.id]
      );
      if ((adminCountRows[0]?.count ?? 0) === 0) {
        return NextResponse.json(
          { success: false, error: "At least one active Owner / Admin account must remain." },
          { status: 400 }
        );
      }
    }

    const updates: string[] = [
      `"name" = $1`,
      `"avatarInitials" = $2`,
      `"role" = $3`,
      `"isActive" = $4`,
      `"updatedAt" = CURRENT_TIMESTAMP`,
    ];
    const values: any[] = [nextName, computeInitials(nextName), nextRole, nextActive];

    let passwordReset = false;
    if (body.password !== undefined && String(body.password).length > 0) {
      const newPassword = String(body.password);
      if (newPassword.length < 8) {
        return NextResponse.json(
          { success: false, error: "New password must be at least 8 characters long." },
          { status: 400 }
        );
      }
      values.push(hashPassword(newPassword));
      updates.push(`"passwordHash" = $${values.length}`);
      passwordReset = true;
    }

    values.push(id, DEFAULT_ORG_ID);
    const updated = await query(
      `UPDATE "CrmUser"
       SET ${updates.join(", ")}
       WHERE "id" = $${values.length - 1} AND "organizationId" = $${values.length}
       RETURNING "id", "name", "email", "role", "avatarInitials", "isActive", "lastLoginAt", "createdAt", "updatedAt"`,
      values
    );

    const changes: string[] = [];
    if (nextName !== target.name) changes.push(`name: "${target.name}" → "${nextName}"`);
    if (nextRole !== target.role) changes.push(`role: "${target.role}" → "${nextRole}"`);
    if (nextActive !== target.isActive) changes.push(`status: ${nextActive ? "Active" : "Suspended"}`);
    if (passwordReset) changes.push("password reset");

    if (changes.length > 0) {
      await sendSecurityAlert({
        eventType: "TEAM_ROLE_UPDATED",
        severity: nextRole === "Owner / Admin" || !nextActive || passwordReset ? "high" : "warning",
        actorEmail: session.email,
        actorName: session.name,
        pagePath: "/team",
        ipAddress: req.headers.get("x-forwarded-for") || "",
        userAgent: req.headers.get("user-agent") || "",
        details: `Updated ${target.email} (${changes.join(", ")}).`,
      });
    }

    return NextResponse.json({ success: true, member: updated[0] });
  } catch (err: any) {
    console.error("PATCH /api/crm/team/[id] error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update team member." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if (session.role !== "Owner / Admin") {
      return NextResponse.json(
        { success: false, error: "Only Owner / Admin users can remove team members." },
        { status: 403 }
      );
    }

    await ensureDefaultUsers();
    const { id } = await params;

    if (id === session.id) {
      return NextResponse.json(
        { success: false, error: "You cannot delete your own active session account." },
        { status: 400 }
      );
    }

    const rows = await query<{
      id: string;
      name: string;
      email: string;
      role: UserRole;
      isActive: boolean;
    }>(
      `SELECT "id", "name", "email", "role", "isActive"
       FROM "CrmUser"
       WHERE "id" = $1 AND "organizationId" = $2
       LIMIT 1`,
      [id, DEFAULT_ORG_ID]
    );

    const target = rows[0];
    if (!target) {
      return NextResponse.json({ success: false, error: "Team member not found." }, { status: 404 });
    }

    if (target.role === "Owner / Admin" && target.isActive) {
      const otherAdmins = await query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM "CrmUser"
         WHERE "organizationId" = $1 AND "role" = 'Owner / Admin' AND "isActive" = TRUE AND "id" <> $2`,
        [DEFAULT_ORG_ID, target.id]
      );
      if ((otherAdmins[0]?.count ?? 0) === 0) {
        return NextResponse.json(
          { success: false, error: "Cannot remove the last active Owner / Admin account." },
          { status: 400 }
        );
      }
    }

    await query(
      `DELETE FROM "CrmUser" WHERE "id" = $1 AND "organizationId" = $2`,
      [id, DEFAULT_ORG_ID]
    );

    await sendSecurityAlert({
      eventType: "TEAM_MEMBER_REMOVED",
      severity: "high",
      actorEmail: session.email,
      actorName: session.name,
      pagePath: "/team",
      ipAddress: req.headers.get("x-forwarded-for") || "",
      userAgent: req.headers.get("user-agent") || "",
      details: `Removed team member ${target.name} (${target.email}, role: ${target.role}).`,
    });

    return NextResponse.json({ success: true, deletedId: id });
  } catch (err: any) {
    console.error("DELETE /api/crm/team/[id] error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to remove team member." },
      { status: 500 }
    );
  }
}
