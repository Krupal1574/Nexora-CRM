"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { CrmShell } from "@/components/crm-shell";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { ResumeParserModal } from "@/components/resume-parser-modal";
import { useTheme } from "@/lib/crm/theme-context";
import { useAuth } from "@/lib/crm/auth-context";
import { useToast } from "@/lib/crm/toast-context";

interface CrmStatusInfo {
  connected: boolean;
  provider?: string;
  counts?: {
    leads: number;
    candidates: number;
    clients: number;
    jobs: number;
    tasks: number;
    sheet_sources?: number;
    emails_sent?: number;
  };
  integrations?: {
    database: { enabled: boolean; provider: string };
    googleSheets: { enabled: boolean; savedSources: number; hasApiKey: boolean };
    email: { enabled: boolean; provider: string; recipientCount: number; sentCount: number };
    calendar: { enabled: boolean; provider: string; scheduledTasks: number };
    resumeParsing: { enabled: boolean; provider: string };
  };
}

interface WorkspaceSettings {
  workspaceName: string;
  timezone: string;
  alertEmail: string;
  emailNotificationsEnabled: boolean;
  calendarSyncEnabled: boolean;
  resumeParserEnabled: boolean;
}

export default function SettingsPage() {
  const [status, setStatus] = useState<CrmStatusInfo | null>(null);
  const [settings, setSettings] = useState<WorkspaceSettings>({
    workspaceName: "Nexora Recruitment",
    timezone: "Asia/Kolkata (IST)",
    alertEmail: "support@nexorastaffingllp.com",
    emailNotificationsEnabled: true,
    calendarSyncEnabled: true,
    resumeParserEnabled: true,
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [showResumeParser, setShowResumeParser] = useState(false);

  const { theme, resolvedTheme } = useTheme();
  const { isAdmin } = useAuth();
  const { show } = useToast();

  useEffect(() => {
    fetch("/api/crm/status", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setStatus(d))
      .catch(() => setStatus({ connected: false }));

    fetch("/api/crm/settings", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.settings) {
          setSettings({
            workspaceName: d.settings.workspaceName || "Nexora Recruitment",
            timezone: d.settings.timezone || "Asia/Kolkata (IST)",
            alertEmail: d.settings.alertEmail || "support@nexorastaffingllp.com",
            emailNotificationsEnabled: d.settings.emailNotificationsEnabled !== false,
            calendarSyncEnabled: d.settings.calendarSyncEnabled !== false,
            resumeParserEnabled: d.settings.resumeParserEnabled !== false,
          });
        }
      })
      .catch(() => {});
  }, []);

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      show("Only Owner / Admin users can save workspace settings.");
      return;
    }
    setSavingSettings(true);
    try {
      const res = await fetch("/api/crm/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Save failed");
      show("Workspace settings saved to PostgreSQL.");
    } catch (err: any) {
      show(err?.message || "Failed to save workspace settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestEmail = async () => {
    setTestingEmail(true);
    try {
      const res = await fetch("/api/crm/integrations/email-test", {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json();
      if (data.emailSent) {
        show(`Test email dispatched to ${data.recipients?.join(", ") || "support@nexorastaffingllp.com"}.`);
      } else {
        show(`Email not sent: ${data.emailStatus || data.error || "Check mail config."}`);
      }
    } catch {
      show("Failed to run email delivery test.");
    } finally {
      setTestingEmail(false);
    }
  };

  const handleDownloadCalendar = () => {
    window.location.href = "/api/crm/integrations/calendar";
    show("Downloading Nexora CRM Calendar (.ics)...");
  };

  const integrations = status?.integrations;

  return (
    <CrmShell>
      <div className="page-top">
        <div>
          <h1>Settings &amp; Integrations</h1>
          <p className="page-sub">Workspace configuration, connected services, and recruiter utilities.</p>
        </div>
      </div>

      <div className="grid g2">
        {/* Workspace Preferences */}
        <form className="card" onSubmit={handleSaveWorkspace}>
          <b>Workspace</b>
          <p style={{ color: "var(--mu)", fontSize: 13, margin: "6px 0 10px" }}>
            Organisation, timezone, and security alert settings
          </p>
          <label style={{ fontSize: 12, color: "var(--mu)", display: "block", marginBottom: 4 }}>
            Workspace Name
          </label>
          <input
            value={settings.workspaceName}
            disabled={!isAdmin}
            onChange={(e) => setSettings({ ...settings, workspaceName: e.target.value })}
            style={{ marginBottom: 10 }}
          />
          <label style={{ fontSize: 12, color: "var(--mu)", display: "block", marginBottom: 4 }}>
            Primary Timezone
          </label>
          <select
            value={settings.timezone}
            disabled={!isAdmin}
            onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
            style={{ marginBottom: 10 }}
          >
            <option>Asia/Kolkata (IST)</option>
            <option>UTC</option>
            <option>America/New_York (EST)</option>
            <option>America/Chicago (CST)</option>
            <option>America/Los_Angeles (PST)</option>
          </select>
          <label style={{ fontSize: 12, color: "var(--mu)", display: "block", marginBottom: 4 }}>
            Primary Security Alert Email
          </label>
          <input
            value={settings.alertEmail}
            disabled={!isAdmin}
            onChange={(e) => setSettings({ ...settings, alertEmail: e.target.value })}
            style={{ marginBottom: 12 }}
          />
          <button className="btn" type="submit" disabled={!isAdmin || savingSettings}>
            {savingSettings ? "Saving…" : isAdmin ? "Save Workspace" : "Admin Only"}
          </button>
        </form>

        {/* Appearance */}
        <div className="card">
          <b>Appearance</b>
          <p style={{ color: "var(--mu)", fontSize: 13, margin: "6px 0 12px" }}>
            Choose Light, Dark, or follow your System default ({theme === "system" ? `currently ${resolvedTheme}` : `${theme} active`}).
          </p>
          <div className="row" style={{ borderBottom: 0, padding: "4px 0" }}>
            <span>Color theme</span>
            <ThemeSwitcher />
          </div>
        </div>

        {/* Live Integrations */}
        <div className="card" style={{ gridColumn: "1 / -1" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <div>
              <b>Connected Integrations</b>
              <p style={{ color: "var(--mu)", fontSize: 12.5, margin: "4px 0 0" }}>
                Live database, spreadsheet sync, Resend mail transport, calendar feeds, and AI resume parsing.
              </p>
            </div>
          </div>

          <div className="row">
            <div>
              <b>Database ({status?.provider || "PostgreSQL (Neon)"})</b>
              <div style={{ fontSize: 12, color: "var(--mu)" }}>
                Primary store for leads, candidates, clients, jobs, users, and security audit events
              </div>
            </div>
            {status === null ? (
              <span className="pill">Checking…</span>
            ) : status.connected ? (
              <span className="pill ok">
                Connected{status.counts ? ` (${status.counts.leads.toLocaleString()} leads)` : ""}
              </span>
            ) : (
              <span className="pill bad">Not connected</span>
            )}
          </div>

          <div className="row">
            <div>
              <b>Google Sheets Sync</b>
              <div style={{ fontSize: 12, color: "var(--mu)" }}>
                Direct live CSV/tab fetch, column auto-mapping, and deduplication
                {integrations?.googleSheets ? ` · ${integrations.googleSheets.savedSources} saved source(s)` : ""}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="pill ok">Enabled</span>
              <Link href="/import" className="btn ghost" style={{ padding: "5px 10px", fontSize: 12 }}>
                Open Sync →
              </Link>
            </div>
          </div>

          <div className="row">
            <div>
              <b>Email Sync &amp; Security Alerts ({integrations?.email?.provider || "Resend API"})</b>
              <div style={{ fontSize: 12, color: "var(--mu)" }}>
                Dispatches import, export, copy, screenshot, and team audit emails
                {integrations?.email
                  ? ` · ${integrations.email.recipientCount} recipient(s) · ${integrations.email.sentCount} sent`
                  : ""}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {integrations?.email?.enabled ? (
                <span className="pill ok">Enabled</span>
              ) : (
                <span className="pill bad">Not configured</span>
              )}
              {isAdmin && (
                <button
                  type="button"
                  className="btn ghost"
                  style={{ padding: "5px 10px", fontSize: 12 }}
                  onClick={handleTestEmail}
                  disabled={testingEmail}
                >
                  {testingEmail ? "Sending…" : "Send Test Email"}
                </button>
              )}
            </div>
          </div>

          <div className="row">
            <div>
              <b>Calendar &amp; Interview Sync ({integrations?.calendar?.provider || "iCalendar .ics"})</b>
              <div style={{ fontSize: 12, color: "var(--mu)" }}>
                Export scheduled interviews, calls, and tasks to Google Calendar, Outlook, or Apple Calendar
                {integrations?.calendar ? ` · ${integrations.calendar.scheduledTasks} task(s)` : ""}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="pill ok">Enabled</span>
              <button
                type="button"
                className="btn ghost"
                style={{ padding: "5px 10px", fontSize: 12 }}
                onClick={handleDownloadCalendar}
              >
                ⬇ Export .ics
              </button>
              <Link href="/tasks" className="btn ghost" style={{ padding: "5px 10px", fontSize: 12 }}>
                Tasks →
              </Link>
            </div>
          </div>

          <div className="row">
            <div>
              <b>Resume Parsing ({integrations?.resumeParsing?.provider || "Gemini AI + Regex"})</b>
              <div style={{ fontSize: 12, color: "var(--mu)" }}>
                Extract candidate contact details, visa status, experience, and skills from PDF or text resumes
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className={`pill ${integrations?.resumeParsing?.enabled ? "ok" : "or"}`}>
                {integrations?.resumeParsing?.enabled ? "Enabled (AI)" : "Regex Active"}
              </span>
              <button
                type="button"
                className="btn"
                style={{ padding: "5px 10px", fontSize: 12 }}
                onClick={() => setShowResumeParser(true)}
              >
                ✦ Parse Resume
              </button>
            </div>
          </div>
        </div>
      </div>

      <ResumeParserModal open={showResumeParser} onClose={() => setShowResumeParser(false)} />
    </CrmShell>
  );
}
