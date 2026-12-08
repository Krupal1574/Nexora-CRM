"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/lib/crm/toast-context";

interface GoogleStatus {
  connected: boolean;
  configured: boolean;
  accountEmail: string;
  accountName: string;
}

interface DriveSpreadsheet {
  id: string;
  name: string;
  webViewLink: string;
  modifiedTime: string;
}

interface SheetTab {
  title: string;
  gid: string;
}

export function GoogleAccountConnect({
  returnTo,
  onSelectSheet,
}: {
  returnTo: string;
  onSelectSheet: (selection: { url: string; title: string; tabName?: string }) => void;
}) {
  const { show } = useToast();
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [files, setFiles] = useState<DriveSpreadsheet[]>([]);
  const [selectedFileId, setSelectedFileId] = useState("");
  const [tabs, setTabs] = useState<SheetTab[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [loadingTabs, setLoadingTabs] = useState(false);

  const loadStatusAndFiles = useCallback(async () => {
    setLoadingFiles(true);
    try {
      const res = await fetch("/api/crm/integrations/google/sheets?list=files", {
        credentials: "include",
        cache: "no-store",
      });
      const data = await res.json();
      if (data.success && data.status) {
        setStatus(data.status);
        setFiles(Array.isArray(data.files) ? data.files : []);
      }
    } catch {
      // ignore transient errors
    } finally {
      setLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    void loadStatusAndFiles();
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const googleState = params.get("google");
      const googleErr = params.get("googleError");
      if (googleState === "connected") {
        show("Google Account connected with read-only Sheets consent.");
      } else if (googleErr) {
        show(googleErr);
      }
    }
  }, [loadStatusAndFiles, show]);

  const handleSelectFile = async (fileId: string) => {
    setSelectedFileId(fileId);
    setTabs([]);
    if (!fileId) return;

    const file = files.find((f) => f.id === fileId);
    if (!file) return;

    setLoadingTabs(true);
    try {
      const res = await fetch(
        `/api/crm/integrations/google/sheets?spreadsheetId=${encodeURIComponent(fileId)}`,
        { credentials: "include", cache: "no-store" }
      );
      const data = await res.json();
      const loadedTabs: SheetTab[] = Array.isArray(data.tabs) ? data.tabs : [];
      setTabs(loadedTabs);
      onSelectSheet({
        url: file.webViewLink || `https://docs.google.com/spreadsheets/d/${file.id}/edit`,
        title: file.name,
        tabName: loadedTabs[0]?.title || "",
      });
    } catch {
      onSelectSheet({
        url: file.webViewLink || `https://docs.google.com/spreadsheets/d/${file.id}/edit`,
        title: file.name,
      });
    } finally {
      setLoadingTabs(false);
    }
  };

  const handleDisconnect = async () => {
    try {
      const res = await fetch("/api/crm/integrations/google/sheets", {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json();
      if (data.success) {
        setStatus((prev) => (prev ? { ...prev, connected: false, accountEmail: "", accountName: "" } : null));
        setFiles([]);
        setTabs([]);
        setSelectedFileId("");
        show("Disconnected Google Account.");
      }
    } catch {
      show("Could not disconnect Google Account.");
    }
  };

  return (
    <div
      className="card"
      style={{
        borderLeft: `4px solid ${status?.connected ? "var(--ok)" : "var(--bl)"}`,
        marginBottom: 14,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <b>Google Account Consent &amp; Drive Picker</b>
            {status?.connected ? (
              <span className="pill ok" style={{ fontSize: 11 }}>
                Connected · {status.accountEmail || status.accountName}
              </span>
            ) : (
              <span className="pill" style={{ fontSize: 11 }}>
                Not connected
              </span>
            )}
          </div>
          <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--mu)" }}>
            {status?.connected
              ? "Private & shared spreadsheets from your Google Drive can be selected and copied into Nexora CRM."
              : "Connect your Google account with read-only Sheets consent to fetch private spreadsheets directly without making them public."}
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {status?.connected ? (
            <>
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: 12, padding: "6px 10px" }}
                onClick={loadStatusAndFiles}
                disabled={loadingFiles}
              >
                {loadingFiles ? "Refreshing…" : "↻ Refresh Drive"}
              </button>
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: 12, padding: "6px 10px", color: "var(--bad)" }}
                onClick={handleDisconnect}
              >
                Disconnect
              </button>
            </>
          ) : (
            <a
              href={`/api/crm/integrations/google/connect?returnTo=${encodeURIComponent(returnTo)}`}
              className="btn"
              style={{ textDecoration: "none", fontSize: 13 }}
            >
              Connect Google Account →
            </a>
          )}
        </div>
      </div>

      {status?.connected && (
        <div className="grid g2" style={{ gap: 10, marginTop: 12 }}>
          <div>
            <label style={{ fontSize: 11.5, color: "var(--mu)", display: "block", marginBottom: 4 }}>
              Pick Spreadsheet from Google Drive ({files.length} found)
            </label>
            <select
              value={selectedFileId}
              onChange={(e) => void handleSelectFile(e.target.value)}
              disabled={loadingFiles}
            >
              <option value="">— Select a Google Spreadsheet —</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ fontSize: 11.5, color: "var(--mu)", display: "block", marginBottom: 4 }}>
              {loadingTabs ? "Loading sheet tabs…" : `Select Sheet Tab (${tabs.length})`}
            </label>
            <select
              disabled={!selectedFileId || loadingTabs || tabs.length === 0}
              onChange={(e) => {
                const file = files.find((f) => f.id === selectedFileId);
                if (file) {
                  onSelectSheet({
                    url: file.webViewLink || `https://docs.google.com/spreadsheets/d/${file.id}/edit`,
                    title: file.name,
                    tabName: e.target.value,
                  });
                }
              }}
            >
              {tabs.length === 0 ? (
                <option value="">Select a spreadsheet first</option>
              ) : (
                tabs.map((t) => (
                  <option key={t.gid} value={t.title}>
                    {t.title}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}
