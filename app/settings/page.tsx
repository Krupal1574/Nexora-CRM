"use client";
import { useEffect, useState } from "react";
import { CrmShell } from "@/components/crm-shell";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { useTheme } from "@/lib/crm/theme-context";
import { SoonButton } from "@/lib/crm/toast-context";

interface CrmStatusInfo {
  connected: boolean;
  provider?: string;
  counts?: {
    leads: number;
    candidates: number;
    clients: number;
    jobs: number;
    tasks: number;
    sheetSources: number;
  };
}

export default function SettingsPage() {
  const [status, setStatus] = useState<CrmStatusInfo | null>(null);
  const { theme, resolvedTheme } = useTheme();

  useEffect(() => {
    fetch("/api/crm/status")
      .then((r) => r.json())
      .then((d) => setStatus(d))
      .catch(() => setStatus({ connected: false }));
  }, []);

  return (
    <CrmShell>
      <div className="page-top">
        <div>
          <h1>Settings</h1>
          <p className="page-sub">Workspace preferences.</p>
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <b>Workspace</b>
          <p style={{ color: "var(--mu)", fontSize: 13, margin: "6px 0 10px" }}>Organisation and region settings</p>
          <input defaultValue="Nexora Recruitment" style={{ marginBottom: 8 }} />
          <select defaultValue="Asia/Kolkata (IST)" style={{ marginBottom: 12 }}>
            <option>Asia/Kolkata (IST)</option>
            <option>UTC</option>
            <option>America/New_York (EST)</option>
          </select>
          <SoonButton label="Save" />
        </div>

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

        <div className="card">
          <b>Integrations</b>
          <div className="row">
            <span>Database ({status?.provider || "PostgreSQL"})</span>
            {status === null ? (
              <span className="pill">Checking…</span>
            ) : status.connected ? (
              <span className="pill ok">
                Connected{status.counts ? ` (${status.counts.leads} leads)` : ""}
              </span>
            ) : (
              <span className="pill bad">Not connected</span>
            )}
          </div>
          <div className="row">
            <span>Google Sheets Sync</span>
            <span className="pill ok">Enabled</span>
          </div>
          <div className="row"><span>Email sync</span><span className="pill soon">Coming soon</span></div>
          <div className="row"><span>Calendar</span><span className="pill soon">Coming soon</span></div>
          <div className="row"><span>Resume parsing</span><span className="pill soon">Coming soon</span></div>
        </div>

        <div className="card ro">
          <b>Billing</b>
          <p style={{ color: "var(--mu)" }}>Plans and invoices <span className="pill soon">Soon</span></p>
        </div>
      </div>
    </CrmShell>
  );
}
