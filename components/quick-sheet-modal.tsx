"use client";

import { useState } from "react";
import { Modal } from "@/components/ui";
import { useLeadStore, LEAD_STAGES, type LeadStage } from "@/lib/crm/lead-store";
import { useToast } from "@/lib/crm/toast-context";
import { DEFAULT_DUPLICATE_OPTIONS } from "@/lib/crm/duplicates";
import type { NormalizedImportRow } from "@/lib/crm/import-utils";

interface SheetRowDraft {
  name: string;
  phone: string;
  email: string;
  linkedin: string;
  technology: string;
  visaStatus: string;
  experience: string;
  location: string;
  leadSource: string;
  leadType: string;
  stage: LeadStage;
  remark: string;
}

const SHEET_COLS: (keyof SheetRowDraft)[] = [
  "name",
  "phone",
  "email",
  "linkedin",
  "technology",
  "visaStatus",
  "experience",
  "location",
  "leadSource",
  "leadType",
  "stage",
  "remark",
];

function makeEmptyRow(): SheetRowDraft {
  return {
    name: "",
    phone: "",
    email: "",
    linkedin: "",
    technology: "",
    visaStatus: "H1B",
    experience: "",
    location: "USA",
    leadSource: "Linkedin Resume",
    leadType: "Cold Lead",
    stage: "New Lead",
    remark: "",
  };
}

export function QuickSheetModal({
  open,
  onClose,
  isAdmin,
  userName,
  salesPersonOptions,
  leadPersonOptions,
}: {
  open: boolean;
  onClose: () => void;
  isAdmin: boolean;
  userName: string;
  salesPersonOptions: string[];
  leadPersonOptions: string[];
}) {
  const store = useLeadStore();
  const { show } = useToast();
  const [rows, setRows] = useState<SheetRowDraft[]>(() => Array.from({ length: 5 }, makeEmptyRow));
  const [defaultSales, setDefaultSales] = useState<string>("Unassigned");
  const [defaultSourcer, setDefaultSourcer] = useState<string>(userName || "Yatri");
  const [saving, setSaving] = useState(false);

  const updateCell = (rowIdx: number, col: keyof SheetRowDraft, value: string) => {
    setRows((prev) =>
      prev.map((r, idx) => (idx === rowIdx ? { ...r, [col]: value } : r))
    );
  };

  const handlePaste = (e: React.ClipboardEvent, startRowIdx: number, startColIdx: number) => {
    const text = e.clipboardData.getData("text/plain");
    if (!text || (!text.includes("\t") && !text.includes("\n"))) return;
    e.preventDefault();

    const pastedLines = text
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n")
      .filter((line) => line.trim().length > 0);

    if (pastedLines.length === 0) return;

    setRows((prev) => {
      const next = [...prev];
      while (next.length < startRowIdx + pastedLines.length) {
        next.push(makeEmptyRow());
      }
      pastedLines.forEach((line, rOffset) => {
        const cells = line.split("\t");
        const targetRow = { ...next[startRowIdx + rOffset] };
        cells.forEach((cellVal, cOffset) => {
          const colKey = SHEET_COLS[startColIdx + cOffset];
          if (colKey) {
            (targetRow as any)[colKey] = cellVal.trim();
          }
        });
        next[startRowIdx + rOffset] = targetRow;
      });
      return next;
    });
    show(`Pasted ${pastedLines.length} row(s) from clipboard.`);
  };

  const handleSave = async () => {
    const validRows = rows.filter((r) => r.name.trim().length > 0);
    if (validRows.length === 0) {
      show("Enter at least one lead name in the sheet.");
      return;
    }

    setSaving(true);
    try {
      const today = new Date().toISOString().split("T")[0];
      const normalized: NormalizedImportRow[] = validRows.map((r, idx) => ({
        rowIndex: idx + 1,
        name: r.name.trim(),
        date: today,
        location: r.location.trim() || "USA",
        phone: r.phone.trim(),
        email: r.email.trim(),
        linkedin: r.linkedin.trim(),
        visaStatus: r.visaStatus.trim(),
        experience: r.experience.trim(),
        leadType: r.leadType.trim() || "Cold Lead",
        leadSource: r.leadSource.trim() || "Manual Sheet Entry",
        leadPerson: isAdmin ? defaultSourcer : userName || "Team",
        salesPerson: isAdmin ? (defaultSales === "Unassigned" ? "Support Admin" : defaultSales) : "Unassigned",
        technology: r.technology.trim(),
        accountRef: "",
        remark: r.remark.trim(),
        stage: LEAD_STAGES.includes(r.stage) ? r.stage : "New Lead",
        company: r.technology.trim() || "Independent Candidate",
      }));

      const summary = await store.bulkImportLeads({
        rows: normalized,
        duplicateMode: "skip",
        matchOptions: DEFAULT_DUPLICATE_OPTIONS,
        sourceName: "Quick Sheet Entry",
        actor: userName || "Team",
      });

      show(
        `Saved ${summary.addedCount} lead(s)${summary.skippedCount ? ` (${summary.skippedCount} duplicate skipped)` : ""}.`
      );
      setRows(Array.from({ length: 5 }, makeEmptyRow));
      onClose();
    } catch (err: any) {
      show(err?.message || "Failed to save sheet leads.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="⊞ Quick Sheet Entry (Excel / Google Sheets Mode)">
      <div style={{ display: "grid", gap: 12 }}>
        <p style={{ margin: 0, fontSize: 12.5, color: "var(--mu)" }}>
          Type directly like Excel/Google Sheets or <b>paste multi-row cells (Ctrl+V)</b> from a spreadsheet.
          {!isAdmin && " Leads you add are tagged with you as Sourcer for Admin assignment."}
        </p>

        {isAdmin && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                Assign Sourcer (Admin Only)
              </label>
              <select value={defaultSourcer} onChange={(e) => setDefaultSourcer(e.target.value)}>
                {leadPersonOptions.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 4 }}>
                Assign Sales Owner (Admin Only)
              </label>
              <select value={defaultSales} onChange={(e) => setDefaultSales(e.target.value)}>
                <option value="Unassigned">Unassigned</option>
                {salesPersonOptions.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div style={{ overflowX: "auto", maxHeight: "50vh", border: "1px solid var(--bd)", borderRadius: 10 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr style={{ background: "var(--bg)", textAlign: "left" }}>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)" }}>#</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 140 }}>Name *</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 120 }}>Phone</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 160 }}>Email</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 150 }}>LinkedIn</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 130 }}>Technology</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 90 }}>Visa</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 80 }}>Exp</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 100 }}>Location</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 120 }}>Source</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 100 }}>Type</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 120 }}>Stage</th>
                <th style={{ padding: "8px 6px", borderBottom: "1px solid var(--bd)", minWidth: 160 }}>Remark</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={rIdx} style={{ borderBottom: "1px solid var(--bd)" }}>
                  <td style={{ padding: "4px 6px", color: "var(--mu)" }}>{rIdx + 1}</td>
                  {SHEET_COLS.map((col, cIdx) => (
                    <td key={col} style={{ padding: 3 }}>
                      <input
                        value={r[col]}
                        onChange={(e) => updateCell(rIdx, col, e.target.value)}
                        onPaste={(e) => handlePaste(e, rIdx, cIdx)}
                        placeholder={col === "name" ? "Candidate name" : ""}
                        style={{ padding: "5px 7px", fontSize: 12, minWidth: "100%" }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setRows((prev) => [...prev, ...Array.from({ length: 5 }, makeEmptyRow)])}
            >
              + Add 5 Rows
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setRows(Array.from({ length: 5 }, makeEmptyRow))}
            >
              Clear Grid
            </button>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn" onClick={handleSave} disabled={saving}>
              {saving ? "Saving…" : `Save ${rows.filter((r) => r.name.trim()).length} Lead(s) to CRM`}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
