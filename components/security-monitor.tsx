"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useToast } from "@/lib/crm/toast-context";
import { useAuth } from "@/lib/crm/auth-context";

const COOLDOWN_MS = 15000;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function SecurityMonitor() {
  const pathname = usePathname();
  const { show } = useToast();
  const { user, isAdmin } = useAuth();
  const lastSentRef = useRef<Record<string, number>>({});
  const [shieldActive, setShieldActive] = useState(false);

  const isRestricted = Boolean(user && !isAdmin);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (isRestricted) {
      document.body.classList.add("dlp-protected");
    } else {
      document.body.classList.remove("dlp-protected");
    }
    return () => {
      document.body.classList.remove("dlp-protected");
    };
  }, [isRestricted]);

  useEffect(() => {
    const reportEvent = (
      eventType: "CLIPBOARD_COPY" | "CLIPBOARD_CUT" | "SCREENSHOT_ATTEMPT" | "PRINT_ATTEMPT",
      details: string,
      notifyUser?: string
    ) => {
      const now = Date.now();
      const prev = lastSentRef.current[eventType] || 0;
      if (now - prev < COOLDOWN_MS) return;
      lastSentRef.current[eventType] = now;

      if (notifyUser) {
        show(notifyUser);
      }

      const payload = JSON.stringify({
        eventType,
        pagePath: pathname || "/",
        details,
      });

      if (typeof navigator !== "undefined" && navigator.sendBeacon) {
        const blob = new Blob([payload], { type: "application/json" });
        navigator.sendBeacon("/api/crm/security-events", blob);
      } else {
        fetch("/api/crm/security-events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          keepalive: true,
          body: payload,
        }).catch(() => {});
      }
    };

    const triggerTemporaryShield = () => {
      setShieldActive(true);
      window.setTimeout(() => setShieldActive(false), 1800);
    };

    const handleCopy = (e: ClipboardEvent) => {
      if (isRestricted && !isEditableTarget(e.target)) {
        e.preventDefault();
        window.getSelection()?.removeAllRanges();
        reportEvent(
          "CLIPBOARD_COPY",
          `Blocked copy attempt on ${pathname}`,
          "Security policy: Copying CRM data is disabled and logged."
        );
        return;
      }
      const selection = window.getSelection()?.toString() || "";
      if (!selection.trim()) return;
      const preview = selection.trim().slice(0, 100);
      reportEvent(
        "CLIPBOARD_COPY",
        `Copied ${selection.length} char(s) from ${pathname}: "${preview}${selection.length > 100 ? "…" : ""}"`,
        "Security notice: Copy activity logged & reported to support@nexorastaffingllp.com."
      );
    };

    const handleCut = (e: ClipboardEvent) => {
      if (isRestricted && !isEditableTarget(e.target)) {
        e.preventDefault();
        window.getSelection()?.removeAllRanges();
        reportEvent(
          "CLIPBOARD_CUT",
          `Blocked cut attempt on ${pathname}`,
          "Security policy: Cutting CRM data is disabled and logged."
        );
        return;
      }
      const selection = window.getSelection()?.toString() || "";
      if (!selection.trim()) return;
      reportEvent(
        "CLIPBOARD_CUT",
        `Cut ${selection.length} char(s) from ${pathname}`,
        "Security notice: Clipboard activity logged & reported."
      );
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (isRestricted && !isEditableTarget(e.target)) {
        e.preventDefault();
      }
    };

    const handleDragStart = (e: DragEvent) => {
      if (isRestricted && !isEditableTarget(e.target)) {
        e.preventDefault();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = (e.key || "").toLowerCase();
      // Print / Save PDF (Ctrl+P / Cmd+P)
      if ((e.ctrlKey || e.metaKey) && key === "p") {
        if (isRestricted) e.preventDefault();
        reportEvent(
          "PRINT_ATTEMPT",
          `Print / Save PDF shortcut triggered on ${pathname}`,
          isRestricted
            ? "Security policy: Printing CRM data is disabled and logged."
            : "Security notice: Print attempt logged & reported to support@nexorastaffingllp.com."
        );
      }
      // Save Page (Ctrl+S / Cmd+S) or View Source (Ctrl+U)
      if (isRestricted && (e.ctrlKey || e.metaKey) && (key === "s" || key === "u")) {
        e.preventDefault();
        reportEvent(
          "PRINT_ATTEMPT",
          `Blocked page save/source shortcut (${e.key}) on ${pathname}`,
          "Security policy: Saving or exporting CRM pages is disabled."
        );
      }
      // DevTools shortcuts for non-admin employees
      if (
        isRestricted &&
        (key === "f12" || ((e.ctrlKey || e.metaKey) && e.shiftKey && (key === "i" || key === "j" || key === "c")))
      ) {
        e.preventDefault();
      }
      // Snipping tool / macOS screenshot shortcuts (Win+Shift+S, Cmd+Shift+3/4/5)
      if (
        (e.metaKey && e.shiftKey && (key === "s" || key === "3" || key === "4" || key === "5")) ||
        key === "printscreen"
      ) {
        if (isRestricted) triggerTemporaryShield();
        reportEvent(
          "SCREENSHOT_ATTEMPT",
          `Screenshot shortcut (${e.key}) detected on ${pathname}`,
          "Security notice: Screenshot activity logged & reported to support@nexorastaffingllp.com."
        );
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if ((e.key || "").toLowerCase() === "printscreen") {
        if (isRestricted) triggerTemporaryShield();
        reportEvent(
          "SCREENSHOT_ATTEMPT",
          `PrintScreen key pressed on ${pathname}`,
          "Security notice: Screenshot activity logged & reported to support@nexorastaffingllp.com."
        );
      }
    };

    const handleBeforePrint = () => {
      reportEvent(
        "PRINT_ATTEMPT",
        `Browser print dialog opened on ${pathname}`,
        "Security notice: Print attempt logged & reported to support@nexorastaffingllp.com."
      );
    };

    document.addEventListener("copy", handleCopy);
    document.addEventListener("cut", handleCut);
    document.addEventListener("contextmenu", handleContextMenu);
    document.addEventListener("dragstart", handleDragStart);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("beforeprint", handleBeforePrint);

    return () => {
      document.removeEventListener("copy", handleCopy);
      document.removeEventListener("cut", handleCut);
      document.removeEventListener("contextmenu", handleContextMenu);
      document.removeEventListener("dragstart", handleDragStart);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("beforeprint", handleBeforePrint);
    };
  }, [pathname, show, isRestricted]);

  if (!isRestricted || !user) return null;

  const watermarkText = `${user.email} • ${user.name} • NEXORA CRM`;

  return (
    <>
      <div className="dlp-watermark" aria-hidden="true">
        {Array.from({ length: 18 }).map((_, idx) => (
          <span key={idx}>{watermarkText}</span>
        ))}
      </div>
      {shieldActive && (
        <div className="dlp-blur-shield" aria-hidden="true">
          <div>
            <b>Nexora Security Shield</b>
            <p style={{ margin: "6px 0 0", fontSize: 13 }}>
              Screenshot activity detected and logged for {user.email}.
            </p>
          </div>
        </div>
      )}
      <div className="dlp-print-block" aria-hidden="true">
        Printing or exporting CRM screens is restricted by Nexora Security Policy ({user.email}).
      </div>
    </>
  );
}
