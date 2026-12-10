"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLeadStore } from "@/lib/crm/lead-store";
import { useCandidateStore } from "@/lib/crm/candidate-store";
import { useJobStore } from "@/lib/crm/job-store";
import { useAuth } from "@/lib/crm/auth-context";

interface PaletteItem {
  id: string;
  group: "Quick Actions" | "Leads" | "Candidates" | "Jobs";
  title: string;
  subtitle: string;
  badge?: string;
  href: string;
}

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { leads } = useLeadStore();
  const { candidates } = useCandidateStore();
  const { jobs } = useJobStore();
  const { user, isAdmin, canImport } = useAuth();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();

    const quickActions: PaletteItem[] = [
      { id: "nav-dash", group: "Quick Actions", title: "Dashboard", subtitle: "Overview & live pipeline metrics", href: "/" },
      { id: "nav-leads", group: "Quick Actions", title: "Leads Database", subtitle: "Filter, bulk assign & manage leads", href: "/leads" },
      { id: "nav-kpi", group: "Quick Actions", title: "KPI & Sales Reports", subtitle: "Daily & monthly performance sheets", href: "/kpi" },
      { id: "nav-pipe", group: "Quick Actions", title: "Pipeline Board", subtitle: "Visual Kanban stages", href: "/pipeline" },
      { id: "nav-cand", group: "Quick Actions", title: "Candidates Pool", subtitle: "Talent profiles & placements", href: "/candidates" },
      { id: "nav-tasks", group: "Quick Actions", title: "Tasks & Follow-ups", subtitle: "Pending reminders & calls", href: "/tasks" },
      ...(canImport
        ? [{ id: "nav-import", group: "Quick Actions" as const, title: "Import / Google Sheets Sync", subtitle: "Upload Excel/CSV or sync connected sheets", href: "/import" }]
        : []),
    ];

    const filteredActions = q
      ? quickActions.filter((a) => `${a.title} ${a.subtitle}`.toLowerCase().includes(q))
      : quickActions.slice(0, 5);

    const visibleLeads = isAdmin
      ? leads
      : user?.name
        ? leads.filter((l) => {
            const first = user.name.split(" ")[0]?.toLowerCase() || "";
            const owners = `${l.salesPerson || ""} ${l.owner || ""} ${l.leadPerson || ""}`.toLowerCase();
            return owners.includes(user.name.toLowerCase()) || (first.length >= 3 && owners.includes(first));
          })
        : [];

    const leadMatches: PaletteItem[] = (q
      ? visibleLeads.filter(
          (l) =>
            l.name.toLowerCase().includes(q) ||
            (l.email && l.email.toLowerCase().includes(q)) ||
            (l.phone && l.phone.toLowerCase().includes(q)) ||
            (l.technology && l.technology.toLowerCase().includes(q)) ||
            (l.salesPerson && l.salesPerson.toLowerCase().includes(q))
        )
      : visibleLeads
    )
      .slice(0, 6)
      .map((l) => ({
        id: `lead-${l.id}`,
        group: "Leads",
        title: l.name,
        subtitle: [l.technology, l.salesPerson ? `Owner: ${l.salesPerson}` : "", l.email || l.phone]
          .filter(Boolean)
          .join(" • "),
        badge: l.stage,
        href: `/leads/${l.id}`,
      }));

    const candMatches: PaletteItem[] = (q
      ? candidates.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            (c.role && c.role.toLowerCase().includes(q)) ||
            (c.email && c.email.toLowerCase().includes(q))
        )
      : candidates
    )
      .slice(0, 4)
      .map((c) => ({
        id: `cand-${c.id}`,
        group: "Candidates",
        title: c.name,
        subtitle: [c.role, c.location, c.email].filter(Boolean).join(" • "),
        badge: c.stage,
        href: `/candidates/${c.id}`,
      }));

    const jobMatches: PaletteItem[] = (q
      ? jobs.filter(
          (j) =>
            j.title.toLowerCase().includes(q) ||
            (j.client && j.client.toLowerCase().includes(q)) ||
            (j.location && j.location.toLowerCase().includes(q))
        )
      : jobs
    )
      .slice(0, 3)
      .map((j) => ({
        id: `job-${j.id}`,
        group: "Jobs",
        title: j.title,
        subtitle: [j.client, j.location].filter(Boolean).join(" • "),
        badge: j.status,
        href: "/jobs",
      }));

    return [...filteredActions, ...leadMatches, ...candMatches, ...jobMatches];
  }, [query, leads, candidates, jobs, canImport, isAdmin, user?.name]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const selectItem = (item: PaletteItem) => {
    onClose();
    router.push(item.href);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
    } else if (e.key === "Enter" && items[activeIndex]) {
      e.preventDefault();
      selectItem(items[activeIndex]);
    }
  };

  return (
    <div className="cmdk-backdrop" onClick={onClose}>
      <div className="cmdk-modal" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="cmdk-input-row">
          <span style={{ opacity: 0.7, fontSize: 16 }}>⌘</span>
          <input
            ref={inputRef}
            className="cmdk-input"
            placeholder="Jump to lead, candidate, job, or page…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className="cmdk-kbd">ESC</kbd>
        </div>

        <div className="cmdk-list">
          {items.length === 0 ? (
            <div style={{ padding: 28, textAlign: "center", color: "var(--mu)" }}>
              No matches for &ldquo;{query}&rdquo;
            </div>
          ) : (
            items.map((item, idx) => {
              const showGroupHeader = idx === 0 || items[idx - 1].group !== item.group;
              return (
                <div key={item.id}>
                  {showGroupHeader && <div className="cmdk-group">{item.group}</div>}
                  <button
                    type="button"
                    className={`cmdk-item ${idx === activeIndex ? "active" : ""}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => selectItem(item)}
                  >
                    <div style={{ minWidth: 0, textAlign: "left" }}>
                      <div className="cmdk-title">{item.title}</div>
                      {item.subtitle && <div className="cmdk-sub">{item.subtitle}</div>}
                    </div>
                    {item.badge && <span className="pill">{item.badge}</span>}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="cmdk-footer">
          <span>↑↓ Navigate</span>
          <span>↵ Open</span>
          <span>⌘K Toggle</span>
        </div>
      </div>
    </div>
  );
}
