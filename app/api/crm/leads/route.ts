import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_ORG_ID, ensureCrmSchema, query } from "@/lib/crm/db";
import { getVerifiedActiveSession, requireRolePermission } from "@/lib/crm/auth-server";
import { canDeleteResource, canEditResource } from "@/lib/crm/roles";
import { checkRateLimit } from "@/lib/crm/rate-limit";
import { normalizeEmail, normalizeLinkedin, normalizePhone } from "@/lib/crm/duplicates";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await getVerifiedActiveSession(req);
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const stage = searchParams.get("stage");
    const search = searchParams.get("search");
    const limitParam = searchParams.get("limit");
    const offsetParam = searchParams.get("offset");
    const limit = limitParam ? Math.min(Math.max(1, Number(limitParam) || 5000), 10000) : null;
    const offset = offsetParam ? Math.max(0, Number(offsetParam) || 0) : 0;

    let whereSql = `WHERE "organizationId" = $1`;
    const params: any[] = [DEFAULT_ORG_ID];

    if (session.role !== "Owner / Admin") {
      const rate = checkRateLimit(`leads_read:${session.id}`, 60, 60 * 1000);
      if (!rate.allowed) {
        return NextResponse.json(
          { success: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
          { status: 429 }
        );
      }

      const fullName = (session.name || "").trim().toLowerCase();
      const firstName = fullName.replace(/\./g, "").split(/\s+/)[0] || "";
      if (!fullName) {
        return NextResponse.json({ success: true, leads: [], total: 0, hasMore: false });
      }
      params.push(fullName);
      const exactIdx = params.length;
      if (firstName.length >= 3) {
        params.push(`${firstName} %`);
        const prefixIdx = params.length;
        params.push(firstName);
        const firstIdx = params.length;
        whereSql += ` AND (
          LOWER(TRIM(COALESCE("salesPerson", ''))) = $${exactIdx}
          OR LOWER(TRIM(COALESCE("owner", ''))) = $${exactIdx}
          OR LOWER(TRIM(COALESCE("leadPerson", ''))) = $${exactIdx}
          OR LOWER(TRIM(COALESCE("salesPerson", ''))) LIKE $${prefixIdx}
          OR LOWER(TRIM(COALESCE("owner", ''))) LIKE $${prefixIdx}
          OR LOWER(TRIM(COALESCE("leadPerson", ''))) LIKE $${prefixIdx}
          OR LOWER(TRIM(COALESCE("salesPerson", ''))) = $${firstIdx}
          OR LOWER(TRIM(COALESCE("owner", ''))) = $${firstIdx}
          OR LOWER(TRIM(COALESCE("leadPerson", ''))) = $${firstIdx}
        )`;
      } else {
        whereSql += ` AND (
          LOWER(TRIM(COALESCE("salesPerson", ''))) = $${exactIdx}
          OR LOWER(TRIM(COALESCE("owner", ''))) = $${exactIdx}
          OR LOWER(TRIM(COALESCE("leadPerson", ''))) = $${exactIdx}
        )`;
      }
    }

    if (stage && stage !== "all") {
      params.push(stage);
      whereSql += ` AND "stage" = $${params.length}`;
    }

    if (search) {
      params.push(`%${search}%`);
      whereSql += ` AND ("name" ILIKE $${params.length} OR "company" ILIKE $${params.length} OR "email" ILIKE $${params.length} OR "phone" ILIKE $${params.length} OR "technology" ILIKE $${params.length})`;
    }

    let sql = `SELECT * FROM "CrmLead" ${whereSql} ORDER BY "createdAt" DESC`;
    const queryParams = [...params];
    if (limit !== null) {
      queryParams.push(limit, offset);
      sql += ` LIMIT $${queryParams.length - 1} OFFSET $${queryParams.length}`;
    }

    const [leads, countRows] = await Promise.all([
      query(sql, queryParams),
      limit !== null
        ? query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM "CrmLead" ${whereSql}`, params)
        : Promise.resolve([]),
    ]);

    const leadIds = leads.map((l: any) => l.id).filter(Boolean);
    const noteRows =
      leadIds.length > 0
        ? await query<{ id: string; recordId: string; content: string; author: string; createdAt: string }>(
            `SELECT "id", "recordId", "content", "author", "createdAt"
             FROM "CrmNote"
             WHERE "organizationId" = $1 AND "recordType" = 'lead' AND "recordId" = ANY($2::text[])
             ORDER BY "createdAt" DESC`,
            [DEFAULT_ORG_ID, leadIds]
          ).catch(() => [])
        : [];

    const notesByLead = new Map<string, { id: string; text: string; author: string; createdAt: string }[]>();
    for (const n of noteRows) {
      if (!notesByLead.has(n.recordId)) notesByLead.set(n.recordId, []);
      notesByLead.get(n.recordId)!.push({
        id: n.id,
        text: n.content,
        author: n.author,
        createdAt: n.createdAt,
      });
    }

    const enriched = leads.map((l: any) => ({
      ...l,
      dbNotes: notesByLead.get(l.id) || [],
    }));

    const total = limit !== null ? (countRows[0]?.total ?? enriched.length) : enriched.length;
    const hasMore = limit !== null ? offset + enriched.length < total : false;

    return NextResponse.json({
      success: true,
      leads: enriched,
      total,
      hasMore,
    });
  } catch (err: any) {
    console.error("GET /api/crm/leads error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireRolePermission(
      req,
      (role) => canEditResource(role, "leads"),
      "Your role is read-only for leads."
    );
    if (auth.response) return auth.response;

    await ensureCrmSchema();
    const body = await req.json();
    const id = body.id || `lead_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const normEmail = normalizeEmail(body.email, true) || null;
    const normPhone = normalizePhone(body.phone, true) || null;
    const normLinkedin = normalizeLinkedin(body.linkedin) || null;

    if (normEmail || normPhone || normLinkedin) {
      const dupCheck = await query<{ id: string; name: string }>(
        `SELECT "id", "name" FROM "CrmLead"
         WHERE "organizationId" = $1
           AND (
             ($2::text IS NOT NULL AND "normalizedEmail" = $2)
             OR ($3::text IS NOT NULL AND "normalizedPhone" = $3)
             OR ($4::text IS NOT NULL AND "normalizedLinkedin" = $4)
           )
         LIMIT 1`,
        [DEFAULT_ORG_ID, normEmail, normPhone, normLinkedin]
      );
      if (dupCheck.length > 0 && !body.id) {
        return NextResponse.json(
          {
            success: false,
            error: `Duplicate lead detected: matches existing "${dupCheck[0].name}".`,
            existingLeadId: dupCheck[0].id,
          },
          { status: 409 }
        );
      }
    }

    const sql = `
      INSERT INTO "CrmLead" (
        "id", "organizationId", "name", "company", "title", "email", "phone", "linkedin",
        "stage", "temperature", "source", "owner", "value", "visaStatus", "experience",
        "leadType", "leadSource", "leadPerson", "salesPerson", "technology",
        "accountRef", "remark", "location", "date",
        "normalizedEmail", "normalizedPhone", "normalizedLinkedin"
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27
      )
      ON CONFLICT ("id") DO UPDATE SET
        "name" = EXCLUDED."name",
        "company" = EXCLUDED."company",
        "email" = EXCLUDED."email",
        "phone" = EXCLUDED."phone",
        "linkedin" = EXCLUDED."linkedin",
        "stage" = EXCLUDED."stage",
        "normalizedEmail" = EXCLUDED."normalizedEmail",
        "normalizedPhone" = EXCLUDED."normalizedPhone",
        "normalizedLinkedin" = EXCLUDED."normalizedLinkedin",
        "updatedAt" = CURRENT_TIMESTAMP
      RETURNING *
    `;

    const params = [
      id,
      DEFAULT_ORG_ID,
      body.name || "Untitled Lead",
      body.company || "",
      body.title || body.technology || "",
      body.email || "",
      body.phone || "",
      body.linkedin || "",
      body.stage || "New Lead",
      body.temperature || "New",
      body.source || body.leadSource || "Website",
      body.owner || body.salesPerson || "Support Admin",
      body.value || "₹5.0L",
      body.visaStatus || "",
      body.experience || "",
      body.leadType || "Warm Lead",
      body.leadSource || body.source || "",
      body.leadPerson || "Yatri",
      body.salesPerson || body.owner || "Support Admin",
      body.technology || "",
      body.accountRef || "",
      body.remark || "",
      body.location || "USA",
      body.date || new Date().toISOString().split("T")[0],
      normEmail,
      normPhone,
      normLinkedin,
    ];

    const result = await query(sql, params);
    return NextResponse.json({ success: true, lead: result[0] }, { status: 201 });
  } catch (err: any) {
    console.error("POST /api/crm/leads error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireRolePermission(
      req,
      (role) => canDeleteResource(role, "leads"),
      "Your role does not have permission to delete leads."
    );
    if (auth.response) return auth.response;

    await ensureCrmSchema();
    const body = await req.json().catch(() => ({}));
    const rawIds: unknown = body?.ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return NextResponse.json(
        { success: false, error: "ids array is required for bulk delete" },
        { status: 400 }
      );
    }

    const ids = Array.from(
      new Set(rawIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))
    );
    if (ids.length === 0) {
      return NextResponse.json({ success: false, error: "No valid lead IDs provided" }, { status: 400 });
    }

    let deletedCount = 0;
    const CHUNK = 5000;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const slice = ids.slice(i, i + CHUNK);
      await query(
        `DELETE FROM "CrmNote" WHERE "organizationId" = $1 AND "recordType" = 'lead' AND "recordId" = ANY($2::text[])`,
        [DEFAULT_ORG_ID, slice]
      ).catch(() => {});
      const res = await query<{ id: string }>(
        `DELETE FROM "CrmLead" WHERE "organizationId" = $1 AND "id" = ANY($2::text[]) RETURNING "id"`,
        [DEFAULT_ORG_ID, slice]
      );
      deletedCount += res.length;
    }

    return NextResponse.json({ success: true, deletedCount });
  } catch (err: any) {
    console.error("DELETE /api/crm/leads error:", err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
