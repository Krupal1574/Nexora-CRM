"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CrmShell } from "@/components/crm-shell";
import { Modal, useConfirm } from "@/components/ui";
import { useAuth } from "@/lib/crm/auth-context";
import { ROLE_METADATA, USER_ROLES, type UserRole } from "@/lib/crm/roles";
import { useToast } from "@/lib/crm/toast-context";

interface TeamMemberRow {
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

function generateTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$";
  let out = "Nx!";
  for (let i = 0; i < 9; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function formatDateTime(val?: string | null): string {
  if (!val) return "Never signed in";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function permissionPillClass(val: string): string {
  if (val === "Full" || val === "Import & Export" || val === "Admin") return "pill ok";
  if (val === "Edit" || val === "Import Only") return "pill or";
  if (val === "None") return "pill bad";
  return "pill";
}

export default function TeamPage() {
  const { user, isAdmin } = useAuth();
  const { show } = useToast();
  const { confirm, ConfirmDialog } = useConfirm();

  const [members, setMembers] = useState<TeamMemberRow[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string>("");
  const [canManage, setCanManage] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("All");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "suspended">("all");

  // Invite modal state
  const [showInvite, setShowInvite] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    name: "",
    email: "",
    role: "Recruiter" as UserRole,
    password: "",
  });
  const [showInvitePwd, setShowInvitePwd] = useState(false);
  const [inviteSubmitting, setInviteSubmitting] = useState(false);

  // Manage modal state
  const [managing, setManaging] = useState<TeamMemberRow | null>(null);
  const [manageForm, setManageForm] = useState({
    name: "",
    role: "Recruiter" as UserRole,
    isActive: true,
    password: "",
  });
  const [showManagePwd, setShowManagePwd] = useState(false);
  const [manageSubmitting, setManageSubmitting] = useState(false);

  const loadTeam = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/crm/team", { credentials: "include", cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to load team roster.");
      }
      setMembers(data.members || []);
      setCurrentUserId(data.currentUserId || user?.id || "");
      setCanManage(Boolean(data.canManage));
    } catch (err: any) {
      show(err?.message || "Could not load team members.");
    } finally {
      setLoading(false);
    }
  }, [show, user?.id]);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  const effectiveAdmin = canManage || isAdmin;

  const stats = useMemo(() => {
    const active = members.filter((m) => m.isActive).length;
    const admins = members.filter((m) => m.role === "Owner / Admin" && m.isActive).length;
    const suspended = members.filter((m) => !m.isActive).length;
    return { total: members.length, active, admins, suspended };
  }, [members]);

  const roleCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of USER_ROLES) map[r] = 0;
    for (const m of members) {
      map[m.role] = (map[m.role] || 0) + 1;
    }
    return map;
  }, [members]);

  const filtered = useMemo(() => {
    return members.filter((m) => {
      if (roleFilter !== "All" && m.role !== roleFilter) return false;
      if (statusFilter === "active" && !m.isActive) return false;
      if (statusFilter === "suspended" && m.isActive) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          m.name.toLowerCase().includes(q) ||
          m.email.toLowerCase().includes(q) ||
          m.role.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [members, roleFilter, statusFilter, search]);

  const handleInlineRoleChange = async (member: TeamMemberRow, nextRole: UserRole) => {
    if (!effectiveAdmin || member.role === nextRole) return;
    setBusyId(member.id);
    try {
      const res = await fetch(`/api/crm/team/${member.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ role: nextRole }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to update role.");
      }
      setMembers((prev) => prev.map((m) => (m.id === member.id ? data.member : m)));
      show(`Updated ${member.name}'s role to ${nextRole}.`);
    } catch (err: any) {
      show(err?.message || "Could not update role.");
    } finally {
      setBusyId(null);
    }
  };

  const openManage = (member: TeamMemberRow) => {
    setManaging(member);
    setManageForm({
      name: member.name,
      role: member.role,
      isActive: member.isActive,
      password: "",
    });
    setShowManagePwd(false);
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveAdmin) return;
    setInviteSubmitting(true);
    try {
      const res = await fetch("/api/crm/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(inviteForm),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not create member.");
      }
      setMembers((prev) => [...prev, data.member]);
      show(`Added ${data.member.name} (${data.member.email}) as ${data.member.role}.`);
      setShowInvite(false);
      setInviteForm({ name: "", email: "", role: "Recruiter", password: "" });
    } catch (err: any) {
      show(err?.message || "Failed to invite team member.");
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleManageSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managing || !effectiveAdmin) return;
    setManageSubmitting(true);
    try {
      const payload: Record<string, any> = {
        name: manageForm.name,
        role: manageForm.role,
        isActive: manageForm.isActive,
      };
      if (manageForm.password.trim()) {
        payload.password = manageForm.password.trim();
      }

      const res = await fetch(`/api/crm/team/${managing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to update member.");
      }
      setMembers((prev) => prev.map((m) => (m.id === managing.id ? data.member : m)));
      show(`Saved changes for ${data.member.name}.`);
      setManaging(null);
    } catch (err: any) {
      show(err?.message || "Could not save member changes.");
    } finally {
      setManageSubmitting(false);
    }
  };

  const handleDeleteMember = async (member: TeamMemberRow) => {
    const ok = await confirm(
      `Remove ${member.name} (${member.email}) from Nexora CRM? Their session will be revoked immediately.`
    );
    if (!ok) return;

    setManageSubmitting(true);
    try {
      const res = await fetch(`/api/crm/team/${member.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to remove member.");
      }
      setMembers((prev) => prev.filter((m) => m.id !== member.id));
      show(`Removed ${member.name} from workspace.`);
      setManaging(null);
    } catch (err: any) {
      show(err?.message || "Could not remove member.");
    } finally {
      setManageSubmitting(false);
    }
  };

  const copyCredentials = (email: string, password: string) => {
    if (!email || !password) return;
    const text = `Nexora CRM Login\nURL: ${window.location.origin}/login\nEmail: ${email}\nPassword: ${password}`;
    navigator.clipboard?.writeText(text).then(() => {
      show("Copied login credentials to clipboard.");
    }).catch(() => {
      show("Could not access clipboard.");
    });
  };

  return (
    <CrmShell>
      <div className="page-top">
        <div>
          <h1>Team &amp; Roles</h1>
          <p className="page-sub">
            Manage workspace members, corporate role permissions, and account access.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn ghost" type="button" onClick={loadTeam} disabled={loading}>
            ↻ Refresh
          </button>
          {effectiveAdmin && (
            <button
              className="btn"
              type="button"
              onClick={() => {
                setInviteForm({
                  name: "",
                  email: "",
                  role: "Recruiter",
                  password: generateTempPassword(),
                });
                setShowInvitePwd(true);
                setShowInvite(true);
              }}
            >
              + Add Team Member
            </button>
          )}
        </div>
      </div>

      {!effectiveAdmin && !loading && (
        <div
          className="card"
          style={{
            marginBottom: 14,
            borderLeft: "4px solid var(--bl)",
            fontSize: 13,
            color: "var(--mu)",
          }}
        >
          Read-only view: Only <b>Owner / Admin</b> accounts can invite members, change roles, reset passwords, or suspend access.
        </div>
      )}

      {/* KPI Summary */}
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card kpi">
          <span>Total Members</span>
          <b>{stats.total}</b>
        </div>
        <div className="card kpi">
          <span>Active Accounts</span>
          <b>{stats.active}</b>
        </div>
        <div className="card kpi">
          <span>Owner / Admins</span>
          <b>{stats.admins}</b>
        </div>
        <div className="card kpi">
          <span>Suspended</span>
          <b>{stats.suspended}</b>
        </div>
      </div>

      {/* Filters */}
      <div className="tools">
        <input
          placeholder="Search name, @nexorastaffingllp.com email, or role…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ minWidth: 260 }}
        />
        <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="All">All roles ({members.length})</option>
          {USER_ROLES.map((r) => (
            <option key={r} value={r}>
              {r} ({roleCounts[r] || 0})
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
        >
          <option value="all">All statuses</option>
          <option value="active">Active only</option>
          <option value="suspended">Suspended only</option>
        </select>
      </div>

      {/* Members Table */}
      <div className="card tbl">
        {loading ? (
          <div className="empty-state">
            <p>Loading team members from PostgreSQL…</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <span className="big">☷</span>
            <h3>No team members match</h3>
            <p>Try clearing your search or filters.</p>
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>Access Scope</th>
                <th>Status</th>
                <th>Last Login</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((member) => {
                const isSelf = member.id === currentUserId || member.email === user?.email;
                const roleInfo = ROLE_METADATA[member.role] || ROLE_METADATA.Recruiter;
                const isBusy = busyId === member.id;
                return (
                  <tr key={member.id}>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span
                          className="av"
                          style={{
                            margin: 0,
                            background: member.role === "Owner / Admin" ? "var(--or)" : "var(--bl)",
                            color: member.role === "Owner / Admin" ? "var(--on-or)" : "var(--on-bl)",
                          }}
                        >
                          {member.avatarInitials}
                        </span>
                        <div>
                          <div style={{ fontWeight: 700 }}>
                            {member.name}{" "}
                            {isSelf && (
                              <span className="pill or" style={{ fontSize: 10, marginLeft: 4 }}>
                                You
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 12, color: "var(--mu)" }}>{member.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      {effectiveAdmin ? (
                        <select
                          value={member.role}
                          disabled={isBusy || isSelf}
                          onChange={(e) => handleInlineRoleChange(member, e.target.value as UserRole)}
                          style={{ width: "auto", padding: "5px 8px", fontSize: 13 }}
                          title={isSelf ? "You cannot demote your own Admin role" : "Change member role"}
                        >
                          {USER_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className={`pill ${roleInfo.badgeClass}`}>{member.role}</span>
                      )}
                    </td>
                    <td style={{ color: "var(--mu)", fontSize: 13 }}>{roleInfo.accessSummary}</td>
                    <td>
                      {member.isActive ? (
                        <span className="pill ok">Active</span>
                      ) : (
                        <span className="pill bad">Suspended</span>
                      )}
                    </td>
                    <td style={{ fontSize: 12.5, color: "var(--mu)", whiteSpace: "nowrap" }}>
                      {formatDateTime(member.lastLoginAt)}
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {effectiveAdmin ? (
                        <button
                          type="button"
                          className="btn ghost"
                          style={{ padding: "5px 10px", fontSize: 12 }}
                          onClick={() => openManage(member)}
                        >
                          Manage
                        </button>
                      ) : (
                        <span style={{ fontSize: 12, color: "var(--mu)" }}>—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Role Definitions & Permissions Matrix */}
      <div className="card" style={{ marginTop: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
          <div>
            <b>Roles &amp; Permissions Matrix</b>
            <p style={{ color: "var(--mu)", fontSize: 12.5, margin: "4px 0 0" }}>
              Every role change, new account, password reset, or suspension triggers an audit alert to support@nexorastaffingllp.com.
            </p>
          </div>
        </div>

        <div className="grid g3" style={{ marginBottom: 16 }}>
          {USER_ROLES.map((roleKey) => {
            const meta = ROLE_METADATA[roleKey];
            return (
              <div key={roleKey} className="card" style={{ padding: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <b style={{ fontSize: 13.5 }}>{meta.role}</b>
                  <span className={`pill ${meta.badgeClass}`} style={{ fontSize: 11 }}>
                    {roleCounts[roleKey] || 0} member{roleCounts[roleKey] === 1 ? "" : "s"}
                  </span>
                </div>
                <p style={{ color: "var(--mu)", fontSize: 12.5, margin: "6px 0 0", lineHeight: 1.45 }}>
                  {meta.description}
                </p>
              </div>
            );
          })}
        </div>

        <div className="tbl">
          <table>
            <thead>
              <tr>
                <th>Role</th>
                <th>Leads</th>
                <th>Candidates</th>
                <th>Clients &amp; Jobs</th>
                <th>Import / Export</th>
                <th>Team &amp; Security</th>
              </tr>
            </thead>
            <tbody>
              {USER_ROLES.map((roleKey) => {
                const p = ROLE_METADATA[roleKey].permissions;
                return (
                  <tr key={roleKey}>
                    <td style={{ fontWeight: 700 }}>{roleKey}</td>
                    <td><span className={permissionPillClass(p.leads)}>{p.leads}</span></td>
                    <td><span className={permissionPillClass(p.candidates)}>{p.candidates}</span></td>
                    <td><span className={permissionPillClass(p.clientsJobs)}>{p.clientsJobs}</span></td>
                    <td><span className={permissionPillClass(p.importExport)}>{p.importExport}</span></td>
                    <td><span className={permissionPillClass(p.teamSecurity)}>{p.teamSecurity}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invite / Create Member Modal */}
      <Modal
        open={showInvite}
        onClose={() => setShowInvite(false)}
        title="Add Team Member"
        width={480}
      >
        <form onSubmit={handleInviteSubmit}>
          <div style={{ display: "grid", gap: 12 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                Full Name *
              </label>
              <input
                required
                placeholder="e.g. Meera Nair"
                value={inviteForm.name}
                onChange={(e) => setInviteForm({ ...inviteForm, name: e.target.value })}
              />
            </div>

            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                Corporate Email (@nexorastaffingllp.com) *
              </label>
              <input
                type="email"
                required
                placeholder="name@nexorastaffingllp.com"
                value={inviteForm.email}
                onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
              />
            </div>

            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                Workspace Role *
              </label>
              <select
                value={inviteForm.role}
                onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as UserRole })}
              >
                {USER_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r} — {ROLE_METADATA[r].accessSummary}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Temporary Password (min 8 chars) *</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="login-pwd-toggle"
                    onClick={() =>
                      setInviteForm((prev) => ({ ...prev, password: generateTempPassword() }))
                    }
                  >
                    Generate
                  </button>
                  <button
                    type="button"
                    className="login-pwd-toggle"
                    onClick={() => setShowInvitePwd((v) => !v)}
                  >
                    {showInvitePwd ? "Hide" : "Show"}
                  </button>
                </div>
              </div>
              <input
                type={showInvitePwd ? "text" : "password"}
                required
                minLength={8}
                placeholder="At least 8 characters"
                value={inviteForm.password}
                onChange={(e) => setInviteForm({ ...inviteForm, password: e.target.value })}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className="btn ghost"
                disabled={!inviteForm.email || !inviteForm.password}
                onClick={() => copyCredentials(inviteForm.email, inviteForm.password)}
              >
                ⧉ Copy Credentials
              </button>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn ghost" onClick={() => setShowInvite(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn" disabled={inviteSubmitting}>
                  {inviteSubmitting ? "Creating…" : "Create Account"}
                </button>
              </div>
            </div>
          </div>
        </form>
      </Modal>

      {/* Manage Member Modal */}
      <Modal
        open={Boolean(managing)}
        onClose={() => setManaging(null)}
        title={managing ? `Manage ${managing.name}` : "Manage Member"}
        width={480}
      >
        {managing && (
          <form onSubmit={handleManageSubmit}>
            <div style={{ display: "grid", gap: 12 }}>
              <div style={{ fontSize: 12.5, color: "var(--mu)" }}>
                Account: <b>{managing.email}</b>
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                  Display Name *
                </label>
                <input
                  required
                  value={manageForm.name}
                  onChange={(e) => setManageForm({ ...manageForm, name: e.target.value })}
                />
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                  Role
                </label>
                <select
                  value={manageForm.role}
                  disabled={managing.id === currentUserId}
                  onChange={(e) => setManageForm({ ...manageForm, role: e.target.value as UserRole })}
                >
                  {USER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                {managing.id === currentUserId && (
                  <small style={{ color: "var(--mu)", fontSize: 11.5 }}>
                    You cannot demote your own active Owner / Admin account.
                  </small>
                )}
              </div>

              <label className="check-row" style={{ cursor: managing.id === currentUserId ? "not-allowed" : "pointer" }}>
                <input
                  type="checkbox"
                  checked={manageForm.isActive}
                  disabled={managing.id === currentUserId}
                  onChange={(e) => setManageForm({ ...manageForm, isActive: e.target.checked })}
                />
                <span>Account active (uncheck to suspend login immediately)</span>
              </label>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <label style={{ fontSize: 12, fontWeight: 600 }}>
                    Reset Password (leave blank to keep current)
                  </label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      className="login-pwd-toggle"
                      onClick={() =>
                        setManageForm((prev) => ({ ...prev, password: generateTempPassword() }))
                      }
                    >
                      Generate
                    </button>
                    <button
                      type="button"
                      className="login-pwd-toggle"
                      onClick={() => setShowManagePwd((v) => !v)}
                    >
                      {showManagePwd ? "Hide" : "Show"}
                    </button>
                  </div>
                </div>
                <input
                  type={showManagePwd ? "text" : "password"}
                  minLength={8}
                  placeholder="Optional new password (min 8 chars)"
                  value={manageForm.password}
                  onChange={(e) => setManageForm({ ...manageForm, password: e.target.value })}
                />
                {manageForm.password.trim().length >= 8 && (
                  <button
                    type="button"
                    className="login-pwd-toggle"
                    style={{ marginTop: 6 }}
                    onClick={() => copyCredentials(managing.email, manageForm.password.trim())}
                  >
                    ⧉ Copy new login credentials
                  </button>
                )}
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  marginTop: 8,
                  paddingTop: 12,
                  borderTop: "1px solid var(--bd)",
                }}
              >
                {managing.id !== currentUserId ? (
                  <button
                    type="button"
                    className="btn"
                    style={{ background: "var(--bad)", color: "#fff" }}
                    disabled={manageSubmitting}
                    onClick={() => handleDeleteMember(managing)}
                  >
                    Remove Member
                  </button>
                ) : (
                  <span />
                )}
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn ghost" onClick={() => setManaging(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn" disabled={manageSubmitting}>
                    {manageSubmitting ? "Saving…" : "Save Changes"}
                  </button>
                </div>
              </div>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog />
    </CrmShell>
  );
}
