import crypto from "node:crypto";
import type { PoolClient } from "pg";
import { DEFAULT_ORG_ID, ensureCrmSchema, withTransaction } from "@/lib/crm/db";
import { hashPassword } from "@/lib/crm/auth-server";
import { computeInitials } from "@/lib/crm/roles";
import {
  analyzeImportDuplicates,
  DEFAULT_DUPLICATE_OPTIONS,
  normalizeEmail,
  normalizeLinkedin,
  normalizePhone,
  type DedupeComparableRecord,
  type DuplicateMatchOptions,
} from "@/lib/crm/duplicates";
import { matchLeadStage, type NormalizedImportRow } from "@/lib/crm/import-utils";

export type DuplicateStrategy = "skip" | "update" | "allow";

export interface BulkImportInput {
  targetType: "leads" | "candidates";
  rows: NormalizedImportRow[];
  duplicateMode?: DuplicateStrategy;
  matchOptions?: DuplicateMatchOptions;
  sourceName?: string;
  actor?: string;
  actionType?: "Import" | "Google Sheet Sync";
}

export interface BulkImportSummary {
  totalReceived: number;
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
  dbDuplicateCount: number;
  fileDuplicateCount: number;
}

const CHUNK_SIZE = 150;

function deriveTemperature(leadType?: string): string {
  const lower = (leadType || "").toLowerCase();
  if (lower.includes("hot")) return "Hot";
  if (lower.includes("warm")) return "Warm";
  return "New";
}

const TEAM_NAME_ALIASES: Record<string, string> = {
  "zuha serish": "Zuha Sehrish",
};

const IGNORED_TEAM_NAMES = new Set([
  "",
  "support admin",
  "unassigned",
  "other",
  "unknown",
  "spreadsheet import",
]);

function canonicalizeRawTeamName(name?: string): string {
  const cleaned = (name || "").trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  return TEAM_NAME_ALIASES[cleaned.toLowerCase()] || cleaned;
}

function buildUserEmailFromName(name: string): string {
  const parts = name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return `member_${Date.now()}@nexorastaffingllp.com`;
  if (parts.length === 1) return `${parts[0]}@nexorastaffingllp.com`;
  return `${parts[0]}.${parts[parts.length - 1]}@nexorastaffingllp.com`;
}

async function ensureTeamMembersForImport(
  client: PoolClient,
  rows: NormalizedImportRow[]
): Promise<void> {
  const existingUsersRes = await client.query<{ id: string; name: string; email: string }>(
    `SELECT "id", "name", "email" FROM "CrmUser" WHERE "organizationId" = $1`,
    [DEFAULT_ORG_ID]
  );

  const exactNameMap = new Map<string, string>();
  const firstLastInitMap = new Map<string, string>();
  const firstNameMap = new Map<string, string | null>();
  const usedEmails = new Set<string>();

  const registerUser = (name: string, email: string) => {
    usedEmails.add(email.toLowerCase());
    const lower = name.toLowerCase().trim();
    exactNameMap.set(lower, name);
    const parts = lower.replace(/\./g, "").split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      firstLastInitMap.set(`${parts[0]} ${parts[parts.length - 1][0]}`, name);
    }
    if (parts.length >= 1) {
      const first = parts[0];
      firstNameMap.set(first, firstNameMap.has(first) ? null : name);
    }
  };

  for (const u of existingUsersRes.rows) {
    registerUser(u.name, u.email);
  }

  const resolveExistingName = (rawName: string): string | null => {
    const canon = canonicalizeRawTeamName(rawName);
    if (!canon || IGNORED_TEAM_NAMES.has(canon.toLowerCase())) return null;
    const lower = canon.toLowerCase();
    if (exactNameMap.has(lower)) return exactNameMap.get(lower)!;
    const parts = lower.replace(/\./g, "").split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      const key = `${parts[0]} ${parts[parts.length - 1][0]}`;
      if (firstLastInitMap.has(key)) return firstLastInitMap.get(key)!;
    }
    if (parts.length === 1 && firstNameMap.get(parts[0])) {
      return firstNameMap.get(parts[0])!;
    }
    // Also check if an existing single-word user matches our first name
    if (parts.length >= 2 && firstNameMap.get(parts[0])) {
      return firstNameMap.get(parts[0])!;
    }
    return null;
  };

  // Determine roles needed for any missing team members
  const missingRoleMap = new Map<string, "Sales" | "Lead Sourcer">();

  for (const row of rows) {
    const salesCanon = canonicalizeRawTeamName(row.salesPerson);
    if (salesCanon && !IGNORED_TEAM_NAMES.has(salesCanon.toLowerCase())) {
      const matched = resolveExistingName(salesCanon);
      if (matched) {
        row.salesPerson = matched;
      } else {
        row.salesPerson = salesCanon;
        missingRoleMap.set(salesCanon, "Sales");
      }
    }

    const leadCanon = canonicalizeRawTeamName(row.leadPerson);
    if (leadCanon && !IGNORED_TEAM_NAMES.has(leadCanon.toLowerCase())) {
      const matched = resolveExistingName(leadCanon);
      if (matched) {
        row.leadPerson = matched;
      } else {
        row.leadPerson = leadCanon;
        if (!missingRoleMap.has(leadCanon)) {
          missingRoleMap.set(leadCanon, "Lead Sourcer");
        }
      }
    }
  }

  if (missingRoleMap.size === 0) return;

  const defaultPassHash = hashPassword(process.env.CRM_TEAM_PASSWORD || "Nexora@2026");

  for (const [name, role] of missingRoleMap.entries()) {
    let email = buildUserEmailFromName(name);
    if (usedEmails.has(email)) {
      email = email.replace("@", `.${crypto.randomBytes(2).toString("hex")}@`);
    }
    usedEmails.add(email);
    const id = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const initials = computeInitials(name);

    await client.query(
      `
        INSERT INTO "CrmUser" (
          "id", "organizationId", "name", "email", "role", "passwordHash", "avatarInitials", "isActive"
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
        ON CONFLICT ("email") DO NOTHING
      `,
      [id, DEFAULT_ORG_ID, name, email, role, defaultPassHash, initials]
    );
  }
}

async function insertLeadChunk(client: PoolClient, items: NormalizedImportRow[]) {
  if (items.length === 0) return;

  const cols = [
    "id",
    "organizationId",
    "name",
    "company",
    "title",
    "email",
    "phone",
    "linkedin",
    "stage",
    "temperature",
    "source",
    "owner",
    "visaStatus",
    "experience",
    "leadType",
    "leadSource",
    "leadPerson",
    "salesPerson",
    "technology",
    "accountRef",
    "remark",
    "location",
    "date",
    "normalizedEmail",
    "normalizedPhone",
    "normalizedLinkedin",
    "externalId",
    "observers",
    "createdBy",
    "modifiedBy",
    "lastContactAt",
    "extraData",
  ];

  const values: any[] = [];
  const placeholders: string[] = [];

  items.forEach((row) => {
    const id = `lead_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const stage = matchLeadStage(row.stage || "");
    const temp = deriveTemperature(row.leadType);
    const salesPerson = row.salesPerson || "Support Admin";
    const leadSource = row.leadSource || "Spreadsheet Import";
    const normEmail = normalizeEmail(row.email, true) || null;
    const normPhone = normalizePhone(row.phone, true) || null;
    const normLinkedin = normalizeLinkedin(row.linkedin) || null;

    const tuple = [
      id,
      DEFAULT_ORG_ID,
      row.name || "Untitled Lead",
      row.company || row.accountRef || row.technology || "Independent Candidate",
      row.technology || "",
      row.email || "",
      row.phone || "",
      row.linkedin || "",
      stage,
      temp,
      leadSource,
      salesPerson,
      row.visaStatus || "",
      row.experience || "",
      row.leadType || "Cold Lead",
      leadSource,
      row.leadPerson || "Yatri",
      salesPerson,
      row.technology || "",
      row.accountRef || "",
      row.remark || "",
      row.location || "USA",
      row.date || new Date().toISOString().split("T")[0],
      normEmail,
      normPhone,
      normLinkedin,
      row.externalId || "",
      row.observers || "",
      row.createdBy || "",
      row.modifiedBy || "",
      row.lastContactAt || "",
      JSON.stringify(row.extraData || {}),
    ];

    const startIdx = values.length;
    values.push(...tuple);
    const group = tuple.map((_, idx) => `$${startIdx + idx + 1}`).join(", ");
    placeholders.push(`(${group})`);
  });

  const sql = `
    INSERT INTO "CrmLead" (${cols.map((c) => `"${c}"`).join(", ")})
    VALUES ${placeholders.join(", ")}
    ON CONFLICT DO NOTHING
  `;
  await client.query(sql, values);
}

async function updateExistingLead(
  client: PoolClient,
  id: string,
  row: NormalizedImportRow
) {
  const stage = matchLeadStage(row.stage || "");
  const temp = deriveTemperature(row.leadType);
  const normEmail = normalizeEmail(row.email, true) || null;
  const normPhone = normalizePhone(row.phone, true) || null;
  const normLinkedin = normalizeLinkedin(row.linkedin) || null;

  await client.query(
    `
      UPDATE "CrmLead"
      SET
        "name" = COALESCE(NULLIF($3, ''), "name"),
        "company" = COALESCE(NULLIF($4, ''), "company"),
        "title" = COALESCE(NULLIF($5, ''), "title"),
        "email" = COALESCE(NULLIF($6, ''), "email"),
        "phone" = COALESCE(NULLIF($7, ''), "phone"),
        "linkedin" = COALESCE(NULLIF($8, ''), "linkedin"),
        "stage" = COALESCE(NULLIF($9, ''), "stage"),
        "temperature" = COALESCE(NULLIF($10, ''), "temperature"),
        "source" = COALESCE(NULLIF($11, ''), "source"),
        "owner" = COALESCE(NULLIF($12, ''), "owner"),
        "visaStatus" = COALESCE(NULLIF($13, ''), "visaStatus"),
        "experience" = COALESCE(NULLIF($14, ''), "experience"),
        "leadType" = COALESCE(NULLIF($15, ''), "leadType"),
        "leadSource" = COALESCE(NULLIF($11, ''), "leadSource"),
        "leadPerson" = COALESCE(NULLIF($16, ''), "leadPerson"),
        "salesPerson" = COALESCE(NULLIF($12, ''), "salesPerson"),
        "technology" = COALESCE(NULLIF($5, ''), "technology"),
        "accountRef" = COALESCE(NULLIF($17, ''), "accountRef"),
        "remark" = COALESCE(NULLIF($18, ''), "remark"),
        "location" = COALESCE(NULLIF($19, ''), "location"),
        "date" = COALESCE(NULLIF($20, ''), "date"),
        "normalizedEmail" = COALESCE($21, "normalizedEmail"),
        "normalizedPhone" = COALESCE($22, "normalizedPhone"),
        "normalizedLinkedin" = COALESCE($23, "normalizedLinkedin"),
        "externalId" = COALESCE(NULLIF($24, ''), "externalId"),
        "observers" = COALESCE(NULLIF($25, ''), "observers"),
        "createdBy" = COALESCE(NULLIF($26, ''), "createdBy"),
        "modifiedBy" = COALESCE(NULLIF($27, ''), "modifiedBy"),
        "lastContactAt" = COALESCE(NULLIF($28, ''), "lastContactAt"),
        "extraData" = COALESCE("extraData", '{}'::jsonb) || $29::jsonb,
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = $1 AND "organizationId" = $2
    `,
    [
      id,
      DEFAULT_ORG_ID,
      row.name || "",
      row.company || row.accountRef || row.technology || "",
      row.technology || "",
      row.email || "",
      row.phone || "",
      row.linkedin || "",
      stage,
      temp,
      row.leadSource || "",
      row.salesPerson || "",
      row.visaStatus || "",
      row.experience || "",
      row.leadType || "",
      row.leadPerson || "",
      row.accountRef || "",
      row.remark || "",
      row.location || "",
      row.date || "",
      normEmail,
      normPhone,
      normLinkedin,
      row.externalId || "",
      row.observers || "",
      row.createdBy || "",
      row.modifiedBy || "",
      row.lastContactAt || "",
      JSON.stringify(row.extraData || {}),
    ]
  );
}

async function updateExistingLeadChunk(
  client: PoolClient,
  items: { id: string; row: NormalizedImportRow }[]
) {
  if (items.length === 0) return;

  // Deduplicate by target ID (last row wins) so UNNEST updates each row once
  const dedupedMap = new Map<string, { id: string; row: NormalizedImportRow }>();
  for (const item of items) dedupedMap.set(item.id, item);
  const uniqueItems = Array.from(dedupedMap.values());

  const ids: string[] = [];
  const names: string[] = [];
  const companies: string[] = [];
  const techs: string[] = [];
  const emails: string[] = [];
  const phones: string[] = [];
  const linkedins: string[] = [];
  const stages: string[] = [];
  const temps: string[] = [];
  const sources: string[] = [];
  const salesPersons: string[] = [];
  const visas: string[] = [];
  const experiences: string[] = [];
  const leadTypes: string[] = [];
  const leadPersons: string[] = [];
  const accountRefs: string[] = [];
  const remarks: string[] = [];
  const locations: string[] = [];
  const dates: string[] = [];
  const extIds: string[] = [];
  const observersList: string[] = [];
  const createdBys: string[] = [];
  const modifiedBys: string[] = [];
  const lastContacts: string[] = [];
  const extraJsons: string[] = [];

  for (const { id, row } of uniqueItems) {
    ids.push(id);
    names.push(row.name || "");
    companies.push(row.company || row.accountRef || row.technology || "");
    techs.push(row.technology || "");
    emails.push(row.email || "");
    phones.push(row.phone || "");
    linkedins.push(row.linkedin || "");
    stages.push(matchLeadStage(row.stage || ""));
    temps.push(deriveTemperature(row.leadType));
    sources.push(row.leadSource || "");
    salesPersons.push(row.salesPerson || "");
    visas.push(row.visaStatus || "");
    experiences.push(row.experience || "");
    leadTypes.push(row.leadType || "");
    leadPersons.push(row.leadPerson || "");
    accountRefs.push(row.accountRef || "");
    remarks.push(row.remark || "");
    locations.push(row.location || "");
    dates.push(row.date || "");
    extIds.push(row.externalId || "");
    observersList.push(row.observers || "");
    createdBys.push(row.createdBy || "");
    modifiedBys.push(row.modifiedBy || "");
    lastContacts.push(row.lastContactAt || "");
    extraJsons.push(JSON.stringify(row.extraData || {}));
  }

  await client.query(
    `
      UPDATE "CrmLead" AS c
      SET
        "name" = COALESCE(NULLIF(v.name, ''), c."name"),
        "company" = COALESCE(NULLIF(v.company, ''), c."company"),
        "title" = COALESCE(NULLIF(v.tech, ''), c."title"),
        "email" = COALESCE(NULLIF(v.email, ''), c."email"),
        "phone" = COALESCE(NULLIF(v.phone, ''), c."phone"),
        "linkedin" = COALESCE(NULLIF(v.linkedin, ''), c."linkedin"),
        "stage" = COALESCE(NULLIF(v.stage, ''), c."stage"),
        "temperature" = COALESCE(NULLIF(v.temp, ''), c."temperature"),
        "source" = COALESCE(NULLIF(v.source, ''), c."source"),
        "owner" = COALESCE(NULLIF(v.sales_person, ''), c."owner"),
        "visaStatus" = COALESCE(NULLIF(v.visa, ''), c."visaStatus"),
        "experience" = COALESCE(NULLIF(v.exp, ''), c."experience"),
        "leadType" = COALESCE(NULLIF(v.lead_type, ''), c."leadType"),
        "leadSource" = COALESCE(NULLIF(v.source, ''), c."leadSource"),
        "leadPerson" = COALESCE(NULLIF(v.lead_person, ''), c."leadPerson"),
        "salesPerson" = COALESCE(NULLIF(v.sales_person, ''), c."salesPerson"),
        "technology" = COALESCE(NULLIF(v.tech, ''), c."technology"),
        "accountRef" = COALESCE(NULLIF(v.account_ref, ''), c."accountRef"),
        "remark" = COALESCE(NULLIF(v.remark, ''), c."remark"),
        "location" = COALESCE(NULLIF(v.location, ''), c."location"),
        "date" = COALESCE(NULLIF(v.date, ''), c."date"),
        "externalId" = COALESCE(NULLIF(v.ext_id, ''), c."externalId"),
        "observers" = COALESCE(NULLIF(v.observers, ''), c."observers"),
        "createdBy" = COALESCE(NULLIF(v.created_by, ''), c."createdBy"),
        "modifiedBy" = COALESCE(NULLIF(v.modified_by, ''), c."modifiedBy"),
        "lastContactAt" = COALESCE(NULLIF(v.last_contact, ''), c."lastContactAt"),
        "extraData" = COALESCE(c."extraData", '{}'::jsonb) || v.extra_json::jsonb,
        "updatedAt" = CURRENT_TIMESTAMP
      FROM UNNEST(
        $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
        $7::text[], $8::text[], $9::text[], $10::text[], $11::text[],
        $12::text[], $13::text[], $14::text[], $15::text[], $16::text[],
        $17::text[], $18::text[], $19::text[], $20::text[], $21::text[],
        $22::text[], $23::text[], $24::text[], $25::text[], $26::text[]
      ) AS v(
        id, name, company, tech, email,
        phone, linkedin, stage, temp, source,
        sales_person, visa, exp, lead_type, lead_person,
        account_ref, remark, location, date, ext_id,
        observers, created_by, modified_by, last_contact, extra_json
      )
      WHERE c."id" = v.id AND c."organizationId" = $1
    `,
    [
      DEFAULT_ORG_ID,
      ids, names, companies, techs, emails,
      phones, linkedins, stages, temps, sources,
      salesPersons, visas, experiences, leadTypes, leadPersons,
      accountRefs, remarks, locations, dates, extIds,
      observersList, createdBys, modifiedBys, lastContacts, extraJsons,
    ]
  );
}

async function insertCandidateChunk(client: PoolClient, items: NormalizedImportRow[]) {
  if (items.length === 0) return;

  const cols = [
    "id",
    "organizationId",
    "name",
    "role",
    "location",
    "stage",
    "experience",
    "email",
    "phone",
    "profileUrl",
    "source",
    "skills",
    "notes",
  ];

  const values: any[] = [];
  const placeholders: string[] = [];

  items.forEach((row) => {
    const id = `cand_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    const role = row.technology || "Staffing Candidate";
    const skills = JSON.stringify(
      role
        .split(/[,/|]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 6)
    );

    const tuple = [
      id,
      DEFAULT_ORG_ID,
      row.name || "Imported Candidate",
      role,
      row.location || "Remote",
      row.stage && ["New", "Screening", "Interview", "Offer", "Placed"].includes(row.stage)
        ? row.stage
        : "New",
      row.experience || "",
      row.email || "",
      row.phone || "",
      row.linkedin || "",
      row.leadSource || "Spreadsheet Import",
      skills,
      row.remark || "",
    ];

    const startIdx = values.length;
    values.push(...tuple);
    const group = tuple.map((_, idx) => `$${startIdx + idx + 1}`).join(", ");
    placeholders.push(`(${group})`);
  });

  const sql = `
    INSERT INTO "CrmCandidate" (${cols.map((c) => `"${c}"`).join(", ")})
    VALUES ${placeholders.join(", ")}
  `;
  await client.query(sql, values);
}

async function updateExistingCandidate(
  client: PoolClient,
  id: string,
  row: NormalizedImportRow
) {
  await client.query(
    `
      UPDATE "CrmCandidate"
      SET
        "email" = COALESCE(NULLIF("email", ''), $3),
        "phone" = COALESCE(NULLIF("phone", ''), $4),
        "profileUrl" = COALESCE(NULLIF("profileUrl", ''), $5),
        "role" = COALESCE(NULLIF("role", ''), $6),
        "location" = COALESCE(NULLIF("location", ''), $7),
        "experience" = COALESCE(NULLIF("experience", ''), $8),
        "notes" = CASE
          WHEN NULLIF("notes", '') IS NULL THEN $9
          WHEN $9 <> '' AND POSITION($9 IN "notes") = 0 THEN "notes" || ' | ' || $9
          ELSE "notes"
        END,
        "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = $1 AND "organizationId" = $2
    `,
    [
      id,
      DEFAULT_ORG_ID,
      row.email || "",
      row.phone || "",
      row.linkedin || "",
      row.technology || "",
      row.location || "",
      row.experience || "",
      row.remark || "",
    ]
  );
}

export async function recordImportLog(
  client: PoolClient,
  params: {
    actionType: string;
    targetType: string;
    sourceName: string;
    addedCount: number;
    updatedCount: number;
    skippedCount: number;
    actor: string;
    details?: string;
  }
) {
  const id = `implog_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  await client.query(
    `
      INSERT INTO "CrmImportLog" (
        "id", "organizationId", "actionType", "targetType", "sourceName",
        "addedCount", "updatedCount", "skippedCount", "actor", "details"
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    `,
    [
      id,
      DEFAULT_ORG_ID,
      params.actionType,
      params.targetType,
      params.sourceName,
      params.addedCount,
      params.updatedCount,
      params.skippedCount,
      params.actor,
      params.details || "",
    ]
  );
}

export async function executeBulkImport(input: BulkImportInput): Promise<BulkImportSummary> {
  await ensureCrmSchema();

  const targetType = input.targetType;
  const duplicateMode: DuplicateStrategy = input.duplicateMode ?? "skip";
  const matchOptions: DuplicateMatchOptions = input.matchOptions ?? DEFAULT_DUPLICATE_OPTIONS;
  const rows = (input.rows || []).filter((r) => r && r.name && r.name.trim().length > 0);

  return withTransaction(async (client) => {
    // Serialize concurrent imports per organization to prevent race-condition duplicates
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`bulk_import_${DEFAULT_ORG_ID}_${targetType}`]);

    if (targetType === "leads") {
      await ensureTeamMembersForImport(client, rows);
    }

    const existingRes =
      targetType === "leads"
        ? await client.query<DedupeComparableRecord>(
            `SELECT "id", "name", "email", "phone", "linkedin" FROM "CrmLead" WHERE "organizationId" = $1`,
            [DEFAULT_ORG_ID]
          )
        : await client.query<DedupeComparableRecord>(
            `SELECT "id", "name", "email", "phone", "profileUrl" AS "linkedin" FROM "CrmCandidate" WHERE "organizationId" = $1`,
            [DEFAULT_ORG_ID]
          );

    const analysis = analyzeImportDuplicates(rows, existingRes.rows, matchOptions);

    const toInsert: NormalizedImportRow[] = [];
    const toUpdate: { id: string; row: NormalizedImportRow }[] = [];
    let skippedCount = 0;

    for (const item of analysis.items) {
      if (item.status === "new") {
        toInsert.push(item.row);
      } else if (item.status === "db_duplicate") {
        if (duplicateMode === "allow") {
          toInsert.push(item.row);
        } else if (duplicateMode === "update" && item.matchedExistingId) {
          toUpdate.push({ id: item.matchedExistingId, row: item.row });
        } else {
          skippedCount++;
        }
      } else {
        // file_duplicate
        if (duplicateMode === "allow") {
          toInsert.push(item.row);
        } else {
          skippedCount++;
        }
      }
    }

    for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
      const chunk = toInsert.slice(i, i + CHUNK_SIZE);
      if (targetType === "leads") {
        await insertLeadChunk(client, chunk);
      } else {
        await insertCandidateChunk(client, chunk);
      }
    }

    if (targetType === "leads") {
      for (let i = 0; i < toUpdate.length; i += CHUNK_SIZE) {
        await updateExistingLeadChunk(client, toUpdate.slice(i, i + CHUNK_SIZE));
      }
    } else {
      for (const upd of toUpdate) {
        await updateExistingCandidate(client, upd.id, upd.row);
      }
    }

    await recordImportLog(client, {
      actionType: input.actionType || "Import",
      targetType: targetType === "leads" ? "Leads" : "Candidates",
      sourceName: input.sourceName || "Spreadsheet Import",
      addedCount: toInsert.length,
      updatedCount: toUpdate.length,
      skippedCount,
      actor: input.actor || "Support Admin",
      details: `Mode: ${duplicateMode} | DB dups: ${analysis.dbDuplicateCount}, Batch dups: ${analysis.fileDuplicateCount}`,
    });

    return {
      totalReceived: rows.length,
      addedCount: toInsert.length,
      updatedCount: toUpdate.length,
      skippedCount,
      dbDuplicateCount: analysis.dbDuplicateCount,
      fileDuplicateCount: analysis.fileDuplicateCount,
    };
  });
}
