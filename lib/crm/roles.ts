export type UserRole =
  | "Owner / Admin"
  | "Senior Recruiter"
  | "Account Manager"
  | "Lead Sourcer"
  | "Sales"
  | "Recruiter"
  | "Viewer";

export const USER_ROLES: UserRole[] = [
  "Owner / Admin",
  "Senior Recruiter",
  "Account Manager",
  "Lead Sourcer",
  "Sales",
  "Recruiter",
  "Viewer",
];

export interface RoleMetadata {
  role: UserRole;
  accessSummary: string;
  description: string;
  badgeClass: string;
  permissions: {
    leads: "Full" | "Edit" | "View";
    candidates: "Full" | "Edit" | "View";
    clientsJobs: "Full" | "Edit" | "View";
    importExport: "Import & Export" | "Import Only" | "None";
    teamSecurity: "Admin" | "View";
  };
}

export const ROLE_METADATA: Record<UserRole, RoleMetadata> = {
  "Owner / Admin": {
    role: "Owner / Admin",
    accessSummary: "Full access, exports, team & audit",
    description: "Unrestricted workspace control including CSV/Excel exports, team management, and security alerts.",
    badgeClass: "or",
    permissions: {
      leads: "Full",
      candidates: "Full",
      clientsJobs: "Full",
      importExport: "Import & Export",
      teamSecurity: "Admin",
    },
  },
  "Senior Recruiter": {
    role: "Senior Recruiter",
    accessSummary: "Leads, candidates, jobs & pipeline",
    description: "Manages full candidate lifecycle, interview stages, job requisitions, and sourced leads.",
    badgeClass: "ok",
    permissions: {
      leads: "Edit",
      candidates: "Full",
      clientsJobs: "Edit",
      importExport: "Import Only",
      teamSecurity: "View",
    },
  },
  "Account Manager": {
    role: "Account Manager",
    accessSummary: "Clients, jobs, leads & pipeline",
    description: "Owns client relationships, open job mandates, prospect leads, and hiring progress.",
    badgeClass: "",
    permissions: {
      leads: "Edit",
      candidates: "View",
      clientsJobs: "Full",
      importExport: "Import Only",
      teamSecurity: "View",
    },
  },
  "Lead Sourcer": {
    role: "Lead Sourcer",
    accessSummary: "Leads sourcing, sheets & candidates",
    description: "Imports leads from CSV/Excel/Google Sheets, deduplicates profiles, and routes prospects.",
    badgeClass: "",
    permissions: {
      leads: "Full",
      candidates: "Edit",
      clientsJobs: "View",
      importExport: "Import Only",
      teamSecurity: "View",
    },
  },
  Sales: {
    role: "Sales",
    accessSummary: "Assigned leads, pipeline & client deals",
    description: "Works assigned leads, updates pipeline stages, logs follow-ups, and manages client submissions.",
    badgeClass: "ok",
    permissions: {
      leads: "Full",
      candidates: "Edit",
      clientsJobs: "Edit",
      importExport: "Import Only",
      teamSecurity: "View",
    },
  },
  Recruiter: {
    role: "Recruiter",
    accessSummary: "Candidates, pipeline & tasks",
    description: "Screens candidates, updates Kanban stages, adds recruiter notes, and tracks follow-ups.",
    badgeClass: "",
    permissions: {
      leads: "Edit",
      candidates: "Edit",
      clientsJobs: "View",
      importExport: "None",
      teamSecurity: "View",
    },
  },
  Viewer: {
    role: "Viewer",
    accessSummary: "Read-only across CRM",
    description: "Read-only visibility into dashboards, leads, candidates, clients, and open jobs.",
    badgeClass: "soon",
    permissions: {
      leads: "View",
      candidates: "View",
      clientsJobs: "View",
      importExport: "None",
      teamSecurity: "View",
    },
  },
};

export function isValidUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && USER_ROLES.includes(value as UserRole);
}

export type CrmResourceKey = "leads" | "candidates" | "clientsJobs";

export function getRolePermissions(role?: string | null): RoleMetadata["permissions"] {
  if (role && isValidUserRole(role)) {
    return ROLE_METADATA[role].permissions;
  }
  return ROLE_METADATA.Viewer.permissions;
}

export function canEditResource(role: string | null | undefined, resource: CrmResourceKey): boolean {
  const level = getRolePermissions(role)[resource];
  return level === "Full" || level === "Edit";
}

export function canDeleteResource(role: string | null | undefined, resource: CrmResourceKey): boolean {
  const level = getRolePermissions(role)[resource];
  return level === "Full";
}

export function canImportData(role?: string | null): boolean {
  const perm = getRolePermissions(role).importExport;
  return perm === "Import & Export" || perm === "Import Only";
}

export function canExportData(role?: string | null): boolean {
  return getRolePermissions(role).importExport === "Import & Export";
}

export function canManageTeam(role?: string | null): boolean {
  return getRolePermissions(role).teamSecurity === "Admin";
}

export function computeInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "NX";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
