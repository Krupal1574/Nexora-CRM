"use client";

import Link from "next/link";
import { CrmShell } from "@/components/crm-shell";
import { useLeadStore, LEAD_STAGES } from "@/lib/crm/lead-store";
import { useCandidateStore } from "@/lib/crm/candidate-store";
import { useJobStore } from "@/lib/crm/job-store";
import { useTaskStore } from "@/lib/crm/task-store";
import { useToast } from "@/lib/crm/toast-context";
import { useAuth } from "@/lib/crm/auth-context";
import { doesLeadMatchUser } from "@/lib/crm/roles";
import { getInitials, getPillClass } from "@/lib/crm/sample-data";

export default function DashboardPage() {
  const { leads, isSyncing, dbConnected } = useLeadStore();
  const { candidates } = useCandidateStore();
  const { jobs } = useJobStore();
  const { tasks, toggleTask } = useTaskStore();
  const { show } = useToast();
  const { user, isAdmin, canEditLeads, canEditCandidates } = useAuth();
  const firstName = user?.name?.split(" ")[0] || "Team";

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const visibleLeads = isAdmin
    ? leads
    : user?.name
      ? leads.filter((l) => doesLeadMatchUser(l, user.name))
      : [];

  const activeLeads = visibleLeads.filter((l) => l.stage !== "Not Interested").length;
  const hotWarmLeads = visibleLeads.filter((l) => l.temperature === "Hot" || l.temperature === "Warm").length;
  const myAssignedLeads = user?.name ? leads.filter((l) => doesLeadMatchUser(l, user.name)).length : 0;
  const talentPool = candidates.length;
  const openJobs = jobs.filter((j) => j.status === "Open").length;
  const enrolledCount = visibleLeads.filter((l) => l.stage === "Enrolled").length + candidates.filter((c) => c.stage === "Placed").length;

  const kpis = [
    {
      label: isAdmin ? "Active leads" : "My active leads",
      value: activeLeads.toLocaleString(),
      change: `${myAssignedLeads.toLocaleString()} assigned to you`,
      href: "/leads",
    },
    {
      label: "Hot & Warm leads",
      value: hotWarmLeads.toLocaleString(),
      change: `${visibleLeads.length.toLocaleString()} total in scope`,
      href: "/leads",
    },
    {
      label: "Open job mandates",
      value: openJobs.toLocaleString(),
      change: `${talentPool.toLocaleString()} candidates in DB`,
      href: "/jobs",
    },
    {
      label: "Enrolled / Placed",
      value: enrolledCount.toLocaleString(),
      change: `${visibleLeads.filter((l) => l.stage === "Qualified").length.toLocaleString()} qualified`,
      href: "/pipeline",
    },
  ];

  // Top live lead stages by real count
  const stageStats = LEAD_STAGES.map((stage) => ({
    stage,
    count: visibleLeads.filter((l) => l.stage === stage).length,
  }))
    .filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 7);

  // Real-time owner breakdown (for Admin) or lead temperature breakdown (for Sales/Sourcer)
  const ownerStats = (() => {
    if (isAdmin) {
      const counts = new Map<string, number>();
      for (const l of visibleLeads) {
        const owner = l.salesPerson || l.owner || "Unassigned";
        counts.set(owner, (counts.get(owner) || 0) + 1);
      }
      return Array.from(counts.entries())
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);
    }
    const temps = ["Hot", "Warm", "New"];
    return temps.map((t) => ({
      label: `${t} Leads`,
      count: visibleLeads.filter((l) => l.temperature === t).length,
    }));
  })();

  const myLeadIds = new Set(visibleLeads.map((l) => l.id));
  const pendingTasks = tasks.filter((t) => {
    if (t.done) return false;
    if (isAdmin) return true;
    const assignee = (t.assignedTo || "").toLowerCase();
    const myFirst = firstName.toLowerCase();
    const matchesUser =
      (user?.name && assignee.includes(user.name.toLowerCase())) ||
      (myFirst.length >= 3 && assignee.includes(myFirst));
    return matchesUser || (t.relatedTo?.type === "lead" && myLeadIds.has(t.relatedTo.id));
  });

  return (
    <CrmShell>
      <div className="page-top">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h1 style={{ margin: 0 }}>{greeting}, {firstName} 👋</h1>
            <span className={`pill ${dbConnected ? "ok" : ""}`} style={{ fontSize: 11.5 }}>
              {isSyncing ? "● Syncing…" : dbConnected ? "● Live PostgreSQL" : "● Local"}
            </span>
          </div>
          <p className="page-sub">Here’s what’s happening across Nexora recruitment today. Press <b>⌘K</b> anytime to jump.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link href="/kpi" className="btn navy" style={{ textDecoration: "none" }}>▥ KPI Reports</Link>
          {canEditLeads && <Link href="/leads" className="btn">+ New lead</Link>}
          {canEditCandidates && <Link href="/candidates" className="btn ghost">+ Add talent</Link>}
        </div>
      </div>

      {/* Brand Banner */}
      <div
        className="card"
        style={{
          padding: 0,
          overflow: "hidden",
          marginBottom: 18,
          background: "#f7f9fc",
        }}
      >
        <img
          src="/images/nexora-banner.png"
          alt="Nexora Staffing LLP — People Talent Growth"
          style={{
            width: "100%",
            maxHeight: 190,
            objectFit: "contain",
            objectPosition: "center",
            display: "block",
          }}
        />
      </div>

      {/* KPI Cards */}
      <div className="grid g4" style={{ marginBottom: 18 }}>
        {kpis.map((kpi) => (
          <Link
            key={kpi.label}
            href={kpi.href}
            className="card kpi"
            style={{ textDecoration: "none", color: "inherit", cursor: "pointer" }}
          >
            <span>{kpi.label}</span>
            <b>{kpi.value}</b>
            <span className="up">▲ {kpi.change}</span>
          </Link>
        ))}
      </div>

      {/* Main Grid: Pipeline Snapshot & Tasks */}
      <div className="grid g2" style={{ marginBottom: 18 }}>
        {/* Lead Pipeline Snapshot (Real-Time) */}
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <b>Lead Pipeline Snapshot ({visibleLeads.length.toLocaleString()})</b>
            <Link href="/pipeline" style={{ color: "var(--link)", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>
              View Kanban board →
            </Link>
          </div>
          {stageStats.length === 0 ? (
            <div className="empty" style={{ padding: "24px 0" }}>
              <p style={{ color: "var(--mu)", margin: 0 }}>No leads in scope yet.</p>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {stageStats.map(({ stage, count }) => {
                const maxCount = Math.max(visibleLeads.length, 1);
                const pct = Math.round((count / maxCount) * 100);
                return (
                  <div className="row" key={stage} style={{ padding: "8px 0" }}>
                    <span style={{ width: 115, fontWeight: 500 }}>{stage}</span>
                    <div className="bar" style={{ flex: 1, margin: "0 12px" }}>
                      <i style={{ width: `${Math.max(pct, 4)}%` }} />
                    </div>
                    <b style={{ minWidth: 44, textAlign: "right" }}>{count.toLocaleString()}</b>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Tasks & Follow-ups */}
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <b>Today&apos;s Follow-ups &amp; Tasks</b>
            <Link href="/tasks" style={{ color: "var(--link)", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>
              All tasks ({pendingTasks.length}) →
            </Link>
          </div>
          {pendingTasks.length === 0 ? (
            <div className="empty" style={{ padding: "24px 0" }}>
              <big>🎉</big>
              <h3>All clear!</h3>
              <p>No pending follow-ups for today.</p>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 6 }}>
              {pendingTasks.slice(0, 5).map((t) => (
                <label key={t.id} className="row sw" style={{ padding: "8px 0", cursor: "pointer" }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={t.done}
                      onChange={() => {
                        toggleTask(t.id);
                        show(`Task marked as ${t.done ? "pending" : "completed"}.`);
                      }}
                    />
                    {t.text}
                  </span>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span className={`pill ${t.priority === "High" ? "bad" : "or"}`}>{t.priority}</span>
                    <span className="pill">{t.due}</span>
                  </div>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Second Row: Recent Leads & Placements Trend */}
      <div className="grid g2">
        {/* Recent Prospect Leads (Real-Time) */}
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <b>Recent Prospect Leads</b>
            <Link href="/leads" style={{ color: "var(--link)", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>
              Manage leads →
            </Link>
          </div>
          {visibleLeads.length === 0 ? (
            <div className="empty" style={{ padding: "24px 0" }}>
              <p style={{ color: "var(--mu)", margin: 0 }}>No assigned leads yet.</p>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 6 }}>
              {visibleLeads.slice(0, 5).map((l) => (
                <div key={l.id} className="row" style={{ padding: "8px 0" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span className="av">{getInitials(l.name)}</span>
                    <div>
                      <Link href={`/leads/${l.id}`} style={{ fontWeight: 600, color: "inherit", textDecoration: "none" }}>
                        {l.name}
                      </Link>
                      <div style={{ color: "var(--mu)", fontSize: 12 }}>
                        {l.technology || l.company} · {l.salesPerson || l.owner}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span className={`pill ${getPillClass(l.temperature)}`}>{l.temperature}</span>
                    <span className={`pill ${getPillClass(l.stage)}`}>{l.stage}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Real-Time Sales / Lead Temperature Distribution */}
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <b>{isAdmin ? "Leads by Sales Owner" : "My Leads by Temperature"}</b>
            <Link href="/kpi" style={{ color: "var(--link)", fontSize: 13, fontWeight: 600, textDecoration: "none" }}>
              KPI Reports →
            </Link>
          </div>
          {ownerStats.length === 0 ? (
            <div className="empty" style={{ padding: "24px 0" }}>
              <p style={{ color: "var(--mu)", margin: 0 }}>No lead data available.</p>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {ownerStats.map(({ label, count }) => {
                const maxCount = Math.max(visibleLeads.length, 1);
                const pct = Math.round((count / maxCount) * 100);
                return (
                  <div className="row" key={label} style={{ padding: "8px 0" }}>
                    <span style={{ width: 120, fontWeight: 600 }}>{label}</span>
                    <div className="bar" style={{ flex: 1, margin: "0 12px" }}>
                      <i style={{ width: `${Math.max(pct, 4)}%` }} />
                    </div>
                    <b style={{ minWidth: 50, textAlign: "right" }}>{count.toLocaleString()}</b>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </CrmShell>
  );
}
