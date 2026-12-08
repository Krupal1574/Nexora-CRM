"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { CrmShell } from "@/components/crm-shell";
import { GoogleAccountConnect } from "@/components/google-account-connect";
import { Modal, useConfirm } from "@/components/ui";
import { useAuth } from "@/lib/crm/auth-context";
import { useToast } from "@/lib/crm/toast-context";
import {
  parseKpiCsv,
  parseKpiWorkbookBuffer,
  type BdeKpiRowInput,
  type SalesKpiRowInput,
} from "@/lib/crm/platform/sheet-parser";
import type {
  BdeDashboardSummary,
  BdeKpiRecord,
  SalesDashboardSummary,
  SalesKpiRecord,
} from "@/lib/crm/platform/kpi-service";

type KpiTab = "sales" | "bde" | "sync";

interface KpiSheetSource {
  id: string;
  name: string;
  sheetUrl: string;
  sheetName: string;
  targetType: "sales_kpi" | "bde_kpi";
  lastSyncedAt?: string | null;
  lastSyncCount?: number | null;
  lastSyncSummary?: string | null;
}

function fmtUsd(val: number): string {
  return `$${Math.round(Number(val) || 0).toLocaleString()}`;
}

export default function KpiReportsPage() {
  const { isAdmin } = useAuth();
  const { show } = useToast();
  const { confirm, ConfirmDialog } = useConfirm();

  const [tab, setTab] = useState<KpiTab>("sales");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("google") || sp.get("googleError") || sp.get("tab") === "sync") {
      setTab("sync");
    }
  }, []);
  const [loading, setLoading] = useState(true);

  const [salesRows, setSalesRows] = useState<SalesKpiRecord[]>([]);
  const [bdeRows, setBdeRows] = useState<BdeKpiRecord[]>([]);
  const [salesSummary, setSalesSummary] = useState<SalesDashboardSummary | null>(null);
  const [bdeSummary, setBdeSummary] = useState<BdeDashboardSummary | null>(null);
  const [sheetSources, setSheetSources] = useState<KpiSheetSource[]>([]);

  // Filters
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [personFilter, setPersonFilter] = useState("All");

  // Add/Edit Sales modal
  const [showSalesModal, setShowSalesModal] = useState(false);
  const [salesForm, setSalesForm] = useState<SalesKpiRowInput>({
    reportDate: new Date().toISOString().slice(0, 10),
    salesPerson: "Mihir",
    newLeads: 0,
    newCalls: 0,
    followUps: 0,
    vm: 0,
    connect: 0,
    callDurationMin: 0,
    pipeline: 0,
    closings: 0,
    targetAmount: 2000,
    amountReceived: 0,
    pendingTarget: 2000,
    remarks: "",
  });

  // Add/Edit BDE modal
  const [showBdeModal, setShowBdeModal] = useState(false);
  const [bdeForm, setBdeForm] = useState<BdeKpiRowInput>({
    reportDate: new Date().toISOString().slice(0, 10),
    leadPerson: "Yatri",
    newLeads: 0,
    hotLeads: 0,
    coldLeads: 0,
    totalLeads: 0,
    target: 4,
    pendingTarget: 4,
    completeTarget: 0,
    remarks: "",
  });

  // Google Sheets Sync state
  const [sheetUrl, setSheetUrl] = useState("");
  const [sheetName, setSheetName] = useState("Daily Report");
  const [sheetAlias, setSheetAlias] = useState("");
  const [sheetTarget, setSheetTarget] = useState<"sales_kpi" | "bde_kpi">("sales_kpi");
  const [syncing, setSyncing] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  // Workbook upload state
  const fileRef = useRef<HTMLInputElement>(null);
  const [importingFile, setImportingFile] = useState(false);

  const loadKpiData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);
      if (personFilter !== "All") params.set("person", personFilter);

      const res = await fetch(`/api/crm/kpi?${params.toString()}`, {
        credentials: "include",
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to load KPI data.");

      setSalesRows(data.salesRows || []);
      setBdeRows(data.bdeRows || []);
      setSalesSummary(data.salesSummary || null);
      setBdeSummary(data.bdeSummary || null);
      setSheetSources(data.sheetSources || []);
    } catch (err: any) {
      show(err?.message || "Could not load KPI reports.");
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, personFilter, show]);

  useEffect(() => {
    void loadKpiData();
  }, [loadKpiData]);

  const peopleOptions = useMemo(() => {
    const names = new Set<string>();
    if (tab === "sales") {
      salesRows.forEach((r) => r.salesPerson && names.add(r.salesPerson));
    } else if (tab === "bde") {
      bdeRows.forEach((r) => r.leadPerson && names.add(r.leadPerson));
    }
    return Array.from(names).sort();
  }, [tab, salesRows, bdeRows]);

  // Per-person aggregation for Sales Dashboard
  const salesByPerson = useMemo(() => {
    const map = new Map<
      string,
      { name: string; calls: number; connect: number; pipeline: number; closings: number; target: number; received: number; pending: number }
    >();
    for (const r of salesRows) {
      const prev = map.get(r.salesPerson) || {
        name: r.salesPerson,
        calls: 0,
        connect: 0,
        pipeline: 0,
        closings: 0,
        target: 0,
        received: 0,
        pending: 0,
      };
      prev.calls += Number(r.newCalls) || 0;
      prev.connect += Number(r.connect) || 0;
      prev.pipeline += Number(r.pipeline) || 0;
      prev.closings += Number(r.closings) || 0;
      prev.target += Number(r.targetAmount) || 0;
      prev.received += Number(r.amountReceived) || 0;
      prev.pending += Number(r.pendingTarget) || 0;
      map.set(r.salesPerson, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.received - a.received || b.calls - a.calls);
  }, [salesRows]);

  // Per-person aggregation for BDE Dashboard
  const bdeByPerson = useMemo(() => {
    const map = new Map<
      string,
      { name: string; newLeads: number; hot: number; cold: number; total: number; target: number; pending: number; complete: number }
    >();
    for (const r of bdeRows) {
      const prev = map.get(r.leadPerson) || {
        name: r.leadPerson,
        newLeads: 0,
        hot: 0,
        cold: 0,
        total: 0,
        target: 0,
        pending: 0,
        complete: 0,
      };
      prev.newLeads += Number(r.newLeads) || 0;
      prev.hot += Number(r.hotLeads) || 0;
      prev.cold += Number(r.coldLeads) || 0;
      prev.total += Number(r.totalLeads) || 0;
      prev.target += Number(r.target) || 0;
      prev.pending += Number(r.pendingTarget) || 0;
      prev.complete += Number(r.completeTarget) || 0;
      map.set(r.leadPerson, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [bdeRows]);

  const handleSaveSalesRow = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch("/api/crm/kpi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "upsert_sales", row: salesForm }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to save Sales KPI row.");
      show(`Saved Sales Daily Report for ${salesForm.salesPerson} (${salesForm.reportDate}).`);
      setShowSalesModal(false);
      await loadKpiData();
    } catch (err: any) {
      show(err?.message || "Failed to save Sales KPI row.");
    }
  };

  const handleSaveBdeRow = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch("/api/crm/kpi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "upsert_bde", row: bdeForm }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to save BDE KPI row.");
      show(`Saved BDE Report for ${bdeForm.leadPerson} (${bdeForm.reportDate}).`);
      setShowBdeModal(false);
      await loadKpiData();
    } catch (err: any) {
      show(err?.message || "Failed to save BDE KPI row.");
    }
  };

  const handleDeleteRow = async (type: "sales" | "bde", id: string, label: string) => {
    const ok = await confirm(`Delete KPI entry "${label}"?`);
    if (!ok) return;
    try {
      const res = await fetch(`/api/crm/kpi?type=${type}&id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Delete failed.");
      show("KPI entry deleted.");
      await loadKpiData();
    } catch (err: any) {
      show(err?.message || "Failed to delete entry.");
    }
  };

  const handleSyncGoogleSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sheetUrl.trim()) {
      show("Please paste a Google Sheets URL.");
      return;
    }
    setSyncing(true);
    try {
      const res = await fetch("/api/crm/kpi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "sync_sheet",
          sheetUrl,
          sheetName,
          name: sheetAlias,
          targetType: sheetTarget,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Google Sheet KPI sync failed.");
      show(`Synced ${data.upsertedCount} KPI row(s) from Google Sheets.`);
      setSheetAlias("");
      await loadKpiData();
      setTab(sheetTarget === "bde_kpi" ? "bde" : "sales");
    } catch (err: any) {
      show(err?.message || "Google Sheet KPI sync failed.");
    } finally {
      setSyncing(false);
    }
  };

  const handleResyncSaved = async (src: KpiSheetSource) => {
    setSyncingId(src.id);
    try {
      const res = await fetch("/api/crm/kpi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "sync_sheet", sourceId: src.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Re-sync failed.");
      show(`Re-synced ${data.upsertedCount} row(s) from "${src.name}".`);
      await loadKpiData();
    } catch (err: any) {
      show(err?.message || "Re-sync failed.");
    } finally {
      setSyncingId(null);
    }
  };

  const handleRemoveSavedSheet = async (src: KpiSheetSource) => {
    const ok = await confirm(`Disconnect Google Sheet "${src.name}"?`);
    if (!ok) return;
    try {
      await fetch(`/api/crm/google-sheets?id=${encodeURIComponent(src.id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      show(`Disconnected "${src.name}".`);
      await loadKpiData();
    } catch {
      show("Failed to disconnect sheet.");
    }
  };

  const handleWorkbookUpload = async (file: File | null) => {
    if (!file) return;
    setImportingFile(true);
    try {
      const lower = file.name.toLowerCase();
      let payloadSales: SalesKpiRowInput[] = [];
      let payloadBde: BdeKpiRowInput[] = [];

      if (/\.(xlsx|xls|xlsm|xlsb|ods)$/i.test(lower)) {
        const buf = await file.arrayBuffer();
        const parsed = parseKpiWorkbookBuffer(buf);
        payloadSales = parsed.salesRows;
        payloadBde = parsed.bdeRows;
      } else {
        const text = await file.text();
        const parsed = parseKpiCsv(text, tab === "bde" ? "bde_kpi" : "sales_kpi");
        payloadSales = parsed.salesRows;
        payloadBde = parsed.bdeRows;
      }

      if (payloadSales.length === 0 && payloadBde.length === 0) {
        throw new Error("Could not find valid Sales (Daily Report) or BDE KPI rows in that file.");
      }

      const res = await fetch("/api/crm/kpi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "bulk_import",
          salesRows: payloadSales,
          bdeRows: payloadBde,
          sourceName: file.name,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Import failed.");
      show(
        `Imported ${data.salesUpserted || 0} Sales row(s) & ${data.bdeUpserted || 0} BDE row(s) from ${file.name}.`
      );
      await loadKpiData();
    } catch (err: any) {
      show(err?.message || "Failed to import KPI workbook.");
    } finally {
      setImportingFile(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handleExportWorkbook = () => {
    if (!isAdmin) {
      show("Workbook export is restricted to Owner / Admin users.");
      return;
    }

    const wb = XLSX.utils.book_new();

    const sSum = salesSummary || {
      totalLeads: 0,
      totalNewCalls: 0,
      totalFollowUps: 0,
      totalVm: 0,
      totalConnect: 0,
      totalPipeline: 0,
      totalClosings: 0,
      targetAmount: 0,
      amountReceived: 0,
      pendingTarget: 0,
    };

    const salesDashSheet = XLSX.utils.aoa_to_sheet([
      ["Sales Reporting Dashboard", "", "", ""],
      ["Live KPIs pulled from Nexora CRM Daily Report", "", "", ""],
      [],
      ["Total Leads", sSum.totalLeads, "Total New Calls", sSum.totalNewCalls],
      ["Total Follow-ups", sSum.totalFollowUps, "Total VM", sSum.totalVm],
      ["Total Connect", sSum.totalConnect, "Total Pipeline", sSum.totalPipeline],
      ["Total Closings", sSum.totalClosings, "Target Amount ($)", sSum.targetAmount],
      ["Amount Received ($)", sSum.amountReceived, "Pending Target ($)", sSum.pendingTarget],
    ]);
    XLSX.utils.book_append_sheet(wb, salesDashSheet, "Dashboard");

    const dailyReportSheet = XLSX.utils.json_to_sheet(
      salesRows.map((r) => ({
        Date: r.reportDate,
        "Sales Person": r.salesPerson,
        "New Leads": r.newLeads,
        "New Calls": r.newCalls,
        "Follow-ups": r.followUps,
        VM: r.vm,
        Connect: r.connect,
        "Call Duration (Min)": r.callDurationMin,
        Pipeline: r.pipeline,
        Closings: r.closings,
        "Target Amount ($)": r.targetAmount,
        "Amount Received ($)": r.amountReceived,
        "Pending Target ($)": r.pendingTarget,
        Remarks: r.remarks,
      }))
    );
    XLSX.utils.book_append_sheet(wb, dailyReportSheet, "Daily Report");

    const bSum = bdeSummary || {
      totalLeads: 0,
      newLeads: 0,
      hotLeads: 0,
      coldLeads: 0,
      target: 0,
      pendingTarget: 0,
      completeTarget: 0,
    };

    const bdeDashSheet = XLSX.utils.aoa_to_sheet([
      ["BDE Reporting Dashboard", "", "", ""],
      ["Live KPIs pulled from Nexora CRM BDE Sheet", "", "", ""],
      [],
      ["Total Leads", bSum.totalLeads, "Target", bSum.target],
      ["New Leads", bSum.newLeads, "Pending Target", bSum.pendingTarget],
      ["Total Hot Leads", bSum.hotLeads, "Complete Target", bSum.completeTarget],
      ["Total Cold Leads", bSum.coldLeads, "", ""],
    ]);
    XLSX.utils.book_append_sheet(wb, bdeDashSheet, "BDE Dashboard");

    const bdeSheet = XLSX.utils.json_to_sheet(
      bdeRows.map((r) => ({
        Date: r.reportDate,
        "Lead Person Name": r.leadPerson,
        "New Leads": r.newLeads,
        "Hot Leads": r.hotLeads,
        "Cold Leads": r.coldLeads,
        "Total Leads": r.totalLeads,
        Target: r.target,
        "Pending Target": r.pendingTarget,
        "Complete Target": r.completeTarget,
        Remarks: r.remarks,
      }))
    );
    XLSX.utils.book_append_sheet(wb, bdeSheet, "BDE");

    const filename = `nexora-kpi-report-${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, filename);
    show(`Exported ${filename}`);

    fetch("/api/crm/import-logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        actionType: "Export",
        targetType: "KPI Report",
        sourceName: filename,
        addedCount: salesRows.length + bdeRows.length,
        pagePath: "/kpi",
        details: `Exported KPI workbook (${salesRows.length} Sales + ${bdeRows.length} BDE rows)`,
      }),
    }).catch(() => {});
  };

  const maxRevenueBar = Math.max(
    salesSummary?.targetAmount || 0,
    salesSummary?.amountReceived || 0,
    salesSummary?.pendingTarget || 0,
    1
  );

  return (
    <CrmShell>
      <div className="page-top">
        <div>
          <h1>KPI Dashboards &amp; Daily Data Sheets</h1>
          <p className="page-sub">
            Live Sales &amp; BDE performance dashboards synced via Google Sheets or Excel workbooks.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            style={{ display: "none" }}
            onChange={(e) => void handleWorkbookUpload(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            className="btn ghost"
            onClick={() => fileRef.current?.click()}
            disabled={importingFile}
          >
            {importingFile ? "Importing…" : "⬆ Upload KPI Excel"}
          </button>
          {isAdmin && (
            <button type="button" className="btn ghost" onClick={handleExportWorkbook}>
              ⬇ Export .xlsx
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (tab === "bde") setShowBdeModal(true);
              else setShowSalesModal(true);
            }}
          >
            + Add Daily Entry
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="tabs">
        <button
          type="button"
          className={`tab-btn ${tab === "sales" ? "active" : ""}`}
          onClick={() => {
            setPersonFilter("All");
            setTab("sales");
          }}
        >
          Sales Reporting ({salesRows.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === "bde" ? "active" : ""}`}
          onClick={() => {
            setPersonFilter("All");
            setTab("bde");
          }}
        >
          BDE Reporting ({bdeRows.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === "sync" ? "active" : ""}`}
          onClick={() => setTab("sync")}
        >
          Google Sheets Sync ({sheetSources.length})
        </button>
      </div>

      {/* Date & Person Filters for Dashboard Tabs */}
      {tab !== "sync" && (
        <div className="tools">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12, color: "var(--mu)" }}>From</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              style={{ width: "auto" }}
            />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12, color: "var(--mu)" }}>To</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              style={{ width: "auto" }}
            />
          </div>
          <select value={personFilter} onChange={(e) => setPersonFilter(e.target.value)}>
            <option value="All">All team members</option>
            {peopleOptions.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          {(fromDate || toDate || personFilter !== "All") && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setFromDate("");
                setToDate("");
                setPersonFilter("All");
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {/* TAB 1: SALES REPORTING DASHBOARD + DAILY REPORT SHEET */}
      {tab === "sales" && (
        <>
          <div className="grid g4" style={{ marginBottom: 14 }}>
            <div className="card kpi">
              <span>Total Leads</span>
              <b>{salesSummary?.totalLeads ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Total New Calls</span>
              <b>{salesSummary?.totalNewCalls ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Total Follow-ups</span>
              <b>{salesSummary?.totalFollowUps ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Total VM</span>
              <b>{salesSummary?.totalVm ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Total Connect</span>
              <b>{salesSummary?.totalConnect ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Total Pipeline</span>
              <b>{salesSummary?.totalPipeline ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Total Closings</span>
              <b>{salesSummary?.totalClosings ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Target Amount</span>
              <b>{fmtUsd(salesSummary?.targetAmount ?? 0)}</b>
            </div>
            <div className="card kpi">
              <span>Amount Received</span>
              <b style={{ color: "var(--ok)" }}>{fmtUsd(salesSummary?.amountReceived ?? 0)}</b>
            </div>
            <div className="card kpi">
              <span>Pending Target</span>
              <b style={{ color: "var(--or)" }}>{fmtUsd(salesSummary?.pendingTarget ?? 0)}</b>
            </div>
          </div>

          {/* Target vs Received vs Pending + Rep Breakdown */}
          <div className="grid g2" style={{ marginBottom: 16 }}>
            <div className="card">
              <b>Target vs Received vs Pending ($)</b>
              <div style={{ display: "grid", gap: 12, marginTop: 14 }}>
                {[
                  {
                    label: "Target Amount",
                    val: salesSummary?.targetAmount ?? 0,
                    color: "var(--navy2)",
                  },
                  {
                    label: "Amount Received",
                    val: salesSummary?.amountReceived ?? 0,
                    color: "var(--ok)",
                  },
                  {
                    label: "Pending Target",
                    val: salesSummary?.pendingTarget ?? 0,
                    color: "var(--or)",
                  },
                ].map((bar) => {
                  const pct = Math.round((bar.val / maxRevenueBar) * 100);
                  return (
                    <div key={bar.label}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                        <span>{bar.label}</span>
                        <b>{fmtUsd(bar.val)}</b>
                      </div>
                      <div className="bar" style={{ height: 10 }}>
                        <span
                          style={{
                            display: "block",
                            height: "100%",
                            width: `${Math.max(bar.val > 0 ? pct : 0, bar.val > 0 ? 4 : 0)}%`,
                            background: bar.color,
                            borderRadius: 99,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="card">
              <b>Sales Person Performance</b>
              {salesByPerson.length === 0 ? (
                <p style={{ color: "var(--mu)", fontSize: 13, marginTop: 12 }}>
                  No Sales Daily Report entries yet.
                </p>
              ) : (
                <div style={{ marginTop: 8 }}>
                  {salesByPerson.map((p) => (
                    <div className="row" key={p.name}>
                      <div>
                        <b>{p.name}</b>
                        <div style={{ fontSize: 12, color: "var(--mu)" }}>
                          {p.calls} calls · {p.connect} connect · {p.pipeline} pipeline · {p.closings} closed
                        </div>
                      </div>
                      <div style={{ textAlign: "right", fontSize: 12.5 }}>
                        <div><b>{fmtUsd(p.received)}</b> / {fmtUsd(p.target)}</div>
                        <div style={{ color: "var(--mu)" }}>Pending {fmtUsd(p.pending)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Daily Report Sheet Table */}
          <div className="table-card">
            <div style={{ padding: "14px 16px", borderBottom: "1px solid var(--bd)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <b>Daily Report Data Sheet</b>
              <span style={{ fontSize: 12, color: "var(--mu)" }}>{salesRows.length} record(s)</span>
            </div>
            {loading ? (
              <div className="empty-state"><p>Loading Sales KPI sheet…</p></div>
            ) : salesRows.length === 0 ? (
              <div className="empty-state">
                <span className="big">▥</span>
                <h3>No Daily Report rows yet</h3>
                <p>Add an entry manually, upload your KPI Excel workbook, or sync from Google Sheets.</p>
              </div>
            ) : (
              <div className="table-scroll-wrapper">
                <table className="leads-pro-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Sales Person</th>
                      <th>New Leads</th>
                      <th>New Calls</th>
                      <th>Follow-ups</th>
                      <th>VM</th>
                      <th>Connect</th>
                      <th>Duration (Min)</th>
                      <th>Pipeline</th>
                      <th>Closings</th>
                      <th>Target ($)</th>
                      <th>Received ($)</th>
                      <th>Pending ($)</th>
                      <th>Remarks</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {salesRows.map((r) => (
                      <tr key={r.id}>
                        <td style={{ whiteSpace: "nowrap" }}>{r.reportDate}</td>
                        <td><b>{r.salesPerson}</b></td>
                        <td>{r.newLeads}</td>
                        <td>{r.newCalls}</td>
                        <td>{r.followUps}</td>
                        <td>{r.vm}</td>
                        <td>{r.connect}</td>
                        <td>{r.callDurationMin}</td>
                        <td>{r.pipeline}</td>
                        <td>{r.closings}</td>
                        <td>{fmtUsd(r.targetAmount)}</td>
                        <td style={{ color: "var(--ok)", fontWeight: 600 }}>{fmtUsd(r.amountReceived)}</td>
                        <td style={{ color: "var(--or)", fontWeight: 600 }}>{fmtUsd(r.pendingTarget)}</td>
                        <td style={{ maxWidth: 260, whiteSpace: "normal", fontSize: 12, color: "var(--mu)" }}>
                          {r.remarks || "—"}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "4px 8px", fontSize: 12, marginRight: 4 }}
                            onClick={() => {
                              setSalesForm({
                                reportDate: r.reportDate,
                                salesPerson: r.salesPerson,
                                newLeads: r.newLeads,
                                newCalls: r.newCalls,
                                followUps: r.followUps,
                                vm: r.vm,
                                connect: r.connect,
                                callDurationMin: r.callDurationMin,
                                pipeline: r.pipeline,
                                closings: r.closings,
                                targetAmount: r.targetAmount,
                                amountReceived: r.amountReceived,
                                pendingTarget: r.pendingTarget,
                                remarks: r.remarks,
                              });
                              setShowSalesModal(true);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "4px 8px", fontSize: 12, color: "var(--bad)" }}
                            onClick={() => handleDeleteRow("sales", r.id, `${r.salesPerson} (${r.reportDate})`)}
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* TAB 2: BDE REPORTING DASHBOARD + BDE DATA SHEET */}
      {tab === "bde" && (
        <>
          <div className="grid g4" style={{ marginBottom: 14 }}>
            <div className="card kpi">
              <span>Total Leads</span>
              <b>{bdeSummary?.totalLeads ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>New Leads</span>
              <b>{bdeSummary?.newLeads ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Total Hot Leads</span>
              <b style={{ color: "var(--or)" }}>{bdeSummary?.hotLeads ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Total Cold Leads</span>
              <b>{bdeSummary?.coldLeads ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Target</span>
              <b>{bdeSummary?.target ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Pending Target</span>
              <b style={{ color: "var(--bad)" }}>{bdeSummary?.pendingTarget ?? 0}</b>
            </div>
            <div className="card kpi">
              <span>Complete Target</span>
              <b style={{ color: "var(--ok)" }}>{bdeSummary?.completeTarget ?? 0}</b>
            </div>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <b>BDE Department Performance Breakdown</b>
            {bdeByPerson.length === 0 ? (
              <p style={{ color: "var(--mu)", fontSize: 13, marginTop: 10 }}>
                No BDE Daily Report rows yet.
              </p>
            ) : (
              <div style={{ marginTop: 10 }}>
                {bdeByPerson.map((p) => {
                  const pct = p.target > 0 ? Math.min(100, Math.round((p.complete / p.target) * 100)) : 0;
                  return (
                    <div className="row" key={p.name}>
                      <div style={{ flex: 1 }}>
                        <b>{p.name}</b>
                        <div style={{ fontSize: 12, color: "var(--mu)" }}>
                          New: {p.newLeads} · Hot: {p.hot} · Cold: {p.cold} · Total Leads: {p.total}
                        </div>
                      </div>
                      <div style={{ width: 220 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 3 }}>
                          <span>Complete: <b>{p.complete}</b> / {p.target}</span>
                          <span>{pct}%</span>
                        </div>
                        <div className="bar">
                          <span className="bar-fill" style={{ width: `${pct}%`, background: "var(--ok)" }} />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="table-card">
            <div style={{ padding: "14px 16px", borderBottom: "1px solid var(--bd)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <b>BDE Department Daily Report Sheet</b>
              <span style={{ fontSize: 12, color: "var(--mu)" }}>{bdeRows.length} record(s)</span>
            </div>
            {loading ? (
              <div className="empty-state"><p>Loading BDE KPI sheet…</p></div>
            ) : bdeRows.length === 0 ? (
              <div className="empty-state">
                <span className="big">▥</span>
                <h3>No BDE Daily Report rows yet</h3>
                <p>Add a BDE entry, upload your workbook, or connect your Google Sheet BDE tab.</p>
              </div>
            ) : (
              <div className="tbl">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Lead Person Name</th>
                      <th>New Leads</th>
                      <th>Hot Leads</th>
                      <th>Cold Leads</th>
                      <th>Total Leads</th>
                      <th>Target</th>
                      <th>Pending Target</th>
                      <th>Complete Target</th>
                      <th>Remarks</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bdeRows.map((r) => (
                      <tr key={r.id}>
                        <td style={{ whiteSpace: "nowrap" }}>{r.reportDate}</td>
                        <td><b>{r.leadPerson}</b></td>
                        <td>{r.newLeads}</td>
                        <td><span className="pill or">{r.hotLeads}</span></td>
                        <td>{r.coldLeads}</td>
                        <td><b>{r.totalLeads}</b></td>
                        <td>{r.target}</td>
                        <td style={{ color: "var(--bad)", fontWeight: 600 }}>{r.pendingTarget}</td>
                        <td style={{ color: "var(--ok)", fontWeight: 600 }}>{r.completeTarget}</td>
                        <td style={{ maxWidth: 220, fontSize: 12, color: "var(--mu)" }}>{r.remarks || "—"}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "4px 8px", fontSize: 12, marginRight: 4 }}
                            onClick={() => {
                              setBdeForm({
                                reportDate: r.reportDate,
                                leadPerson: r.leadPerson,
                                newLeads: r.newLeads,
                                hotLeads: r.hotLeads,
                                coldLeads: r.coldLeads,
                                totalLeads: r.totalLeads,
                                target: r.target,
                                pendingTarget: r.pendingTarget,
                                completeTarget: r.completeTarget,
                                remarks: r.remarks,
                              });
                              setShowBdeModal(true);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "4px 8px", fontSize: 12, color: "var(--bad)" }}
                            onClick={() => handleDeleteRow("bde", r.id, `${r.leadPerson} (${r.reportDate})`)}
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* TAB 3: GOOGLE SHEETS KPI SYNC */}
      {tab === "sync" && (
        <div style={{ display: "grid", gap: 14 }}>
          <GoogleAccountConnect
            returnTo="/kpi"
            onSelectSheet={(sel) => {
              setSheetUrl(sel.url);
              if (!sheetAlias) setSheetAlias(sel.title);
              if (sel.tabName) setSheetName(sel.tabName);
            }}
          />
          <div className="grid g2">
          <form className="card" onSubmit={handleSyncGoogleSheet}>
            <b>Connect &amp; Sync KPI Google Sheet</b>
            <p style={{ color: "var(--mu)", fontSize: 12.5, margin: "6px 0 12px" }}>
              Share your Google Sheet as <b>Anyone with the link (Viewer)</b>, choose the KPI sheet type and tab name (<code>Daily Report</code> or <code>BDE</code>), and sync live.
            </p>

            <div style={{ display: "grid", gap: 10 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                  KPI Sheet Type
                </label>
                <select
                  value={sheetTarget}
                  onChange={(e) => {
                    const next = e.target.value as "sales_kpi" | "bde_kpi";
                    setSheetTarget(next);
                    setSheetName(next === "sales_kpi" ? "Daily Report" : "BDE");
                  }}
                >
                  <option value="sales_kpi">Sales Daily Report (Daily Report)</option>
                  <option value="bde_kpi">BDE Department Report (BDE)</option>
                </select>
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                  Google Sheets URL or Spreadsheet ID *
                </label>
                <input
                  required
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  value={sheetUrl}
                  onChange={(e) => setSheetUrl(e.target.value)}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                    Tab / Sheet Name
                  </label>
                  <input
                    placeholder="Daily Report or BDE"
                    value={sheetName}
                    onChange={(e) => setSheetName(e.target.value)}
                  />
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                    Connection Label (optional)
                  </label>
                  <input
                    placeholder="e.g. Q4 Sales KPI Sheet"
                    value={sheetAlias}
                    onChange={(e) => setSheetAlias(e.target.value)}
                  />
                </div>
              </div>

              <button type="submit" className="btn" disabled={syncing}>
                {syncing ? "Syncing from Google Sheets…" : "⇅ Connect & Sync KPI Sheet"}
              </button>
            </div>
          </form>

          <div className="card">
            <b>Saved KPI Google Sheet Connections</b>
            <p style={{ color: "var(--mu)", fontSize: 12.5, margin: "6px 0 12px" }}>
              Re-sync anytime without creating duplicate rows (upserts by Date + Person).
            </p>
            {sheetSources.length === 0 ? (
              <div className="empty-state" style={{ padding: "24px 12px" }}>
                <p>No KPI Google Sheets connected yet.</p>
              </div>
            ) : (
              <div>
                {sheetSources.map((src) => (
                  <div className="row" key={src.id} style={{ alignItems: "flex-start" }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <b>{src.name}</b>
                      <div style={{ fontSize: 12, color: "var(--mu)", marginTop: 2 }}>
                        <span className="pill" style={{ fontSize: 10, marginRight: 6 }}>
                          {src.targetType === "bde_kpi" ? "BDE Report" : "Sales Report"}
                        </span>
                        Tab: <code>{src.sheetName || "Default"}</code>
                      </div>
                      {src.lastSyncSummary && (
                        <div style={{ fontSize: 11.5, color: "var(--mu)", marginTop: 4 }}>
                          {src.lastSyncSummary}
                          {src.lastSyncedAt ? ` · ${new Date(src.lastSyncedAt).toLocaleString()}` : ""}
                        </div>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button
                        type="button"
                        className="btn ghost"
                        style={{ padding: "5px 10px", fontSize: 12 }}
                        disabled={syncingId === src.id}
                        onClick={() => handleResyncSaved(src)}
                      >
                        {syncingId === src.id ? "Syncing…" : "↻ Sync Now"}
                      </button>
                      <button
                        type="button"
                        className="btn ghost"
                        style={{ padding: "5px 8px", fontSize: 12, color: "var(--bad)" }}
                        onClick={() => handleRemoveSavedSheet(src)}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        </div>
      )}

      {/* Add/Edit Sales KPI Modal */}
      <Modal
        open={showSalesModal}
        onClose={() => setShowSalesModal(false)}
        title="Sales Daily Report Entry"
        width={580}
      >
        <form onSubmit={handleSaveSalesRow}>
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Date *</label>
                <input
                  type="date"
                  required
                  value={salesForm.reportDate}
                  onChange={(e) => setSalesForm({ ...salesForm, reportDate: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Sales Person *</label>
                <input
                  required
                  value={salesForm.salesPerson}
                  onChange={(e) => setSalesForm({ ...salesForm, salesPerson: e.target.value })}
                />
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>New Leads</label>
                <input type="number" value={salesForm.newLeads} onChange={(e) => setSalesForm({ ...salesForm, newLeads: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>New Calls</label>
                <input type="number" value={salesForm.newCalls} onChange={(e) => setSalesForm({ ...salesForm, newCalls: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Follow-ups</label>
                <input type="number" value={salesForm.followUps} onChange={(e) => setSalesForm({ ...salesForm, followUps: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>VM</label>
                <input type="number" value={salesForm.vm} onChange={(e) => setSalesForm({ ...salesForm, vm: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Connect</label>
                <input type="number" value={salesForm.connect} onChange={(e) => setSalesForm({ ...salesForm, connect: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Duration (Min)</label>
                <input type="number" value={salesForm.callDurationMin} onChange={(e) => setSalesForm({ ...salesForm, callDurationMin: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Pipeline</label>
                <input type="number" value={salesForm.pipeline} onChange={(e) => setSalesForm({ ...salesForm, pipeline: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Closings</label>
                <input type="number" value={salesForm.closings} onChange={(e) => setSalesForm({ ...salesForm, closings: Number(e.target.value) })} />
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Target Amount ($)</label>
                <input
                  type="number"
                  value={salesForm.targetAmount}
                  onChange={(e) => setSalesForm({ ...salesForm, targetAmount: Number(e.target.value) })}
                />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Amount Received ($)</label>
                <input
                  type="number"
                  value={salesForm.amountReceived}
                  onChange={(e) => setSalesForm({ ...salesForm, amountReceived: Number(e.target.value) })}
                />
              </div>
            </div>

            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Remarks</label>
              <textarea
                rows={2}
                value={salesForm.remarks}
                onChange={(e) => setSalesForm({ ...salesForm, remarks: e.target.value })}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn ghost" onClick={() => setShowSalesModal(false)}>Cancel</button>
              <button type="submit" className="btn">Save Daily Report</button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Add/Edit BDE KPI Modal */}
      <Modal
        open={showBdeModal}
        onClose={() => setShowBdeModal(false)}
        title="BDE Daily Report Entry"
        width={540}
      >
        <form onSubmit={handleSaveBdeRow}>
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Date *</label>
                <input
                  type="date"
                  required
                  value={bdeForm.reportDate}
                  onChange={(e) => setBdeForm({ ...bdeForm, reportDate: e.target.value })}
                />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Lead Person Name *</label>
                <input
                  required
                  value={bdeForm.leadPerson}
                  onChange={(e) => setBdeForm({ ...bdeForm, leadPerson: e.target.value })}
                />
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>New Leads</label>
                <input type="number" value={bdeForm.newLeads} onChange={(e) => setBdeForm({ ...bdeForm, newLeads: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Hot Leads</label>
                <input type="number" value={bdeForm.hotLeads} onChange={(e) => setBdeForm({ ...bdeForm, hotLeads: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Cold Leads</label>
                <input type="number" value={bdeForm.coldLeads} onChange={(e) => setBdeForm({ ...bdeForm, coldLeads: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Target</label>
                <input type="number" value={bdeForm.target} onChange={(e) => setBdeForm({ ...bdeForm, target: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Complete Target</label>
                <input type="number" value={bdeForm.completeTarget} onChange={(e) => setBdeForm({ ...bdeForm, completeTarget: Number(e.target.value) })} />
              </div>
              <div>
                <label style={{ fontSize: 11, color: "var(--mu)" }}>Total Leads (auto if 0)</label>
                <input type="number" value={bdeForm.totalLeads} onChange={(e) => setBdeForm({ ...bdeForm, totalLeads: Number(e.target.value) })} />
              </div>
            </div>

            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Remarks</label>
              <textarea
                rows={2}
                value={bdeForm.remarks}
                onChange={(e) => setBdeForm({ ...bdeForm, remarks: e.target.value })}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn ghost" onClick={() => setShowBdeModal(false)}>Cancel</button>
              <button type="submit" className="btn">Save BDE Entry</button>
            </div>
          </div>
        </form>
      </Modal>

      <ConfirmDialog />
    </CrmShell>
  );
}
