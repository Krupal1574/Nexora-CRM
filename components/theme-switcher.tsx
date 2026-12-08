"use client";

import { useTheme, type ThemePreference } from "@/lib/crm/theme-context";

const OPTIONS: { value: ThemePreference; label: string; icon: string; title: string }[] = [
  { value: "light", label: "Light", icon: "☀", title: "Use Light theme" },
  { value: "dark", label: "Dark", icon: "☾", title: "Use Dark theme" },
  { value: "system", label: "System", icon: "◐", title: "Match system default appearance" },
];

export function ThemeSwitcher({ compact = false }: { compact?: boolean }) {
  const { theme, resolvedTheme, setTheme } = useTheme();

  return (
    <div
      className={`theme-switcher ${compact ? "compact" : ""}`}
      role="group"
      aria-label="Color theme"
    >
      {OPTIONS.map((opt) => {
        const active = theme === opt.value;
        const subtitle =
          opt.value === "system"
            ? `${opt.title} (currently ${resolvedTheme})`
            : opt.title;
        return (
          <button
            key={opt.value}
            type="button"
            className={`theme-switcher-btn ${active ? "active" : ""}`}
            onClick={() => setTheme(opt.value)}
            aria-pressed={active}
            title={subtitle}
          >
            <span aria-hidden="true">{opt.icon}</span>
            <span className="theme-switcher-label">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
