"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "nexora-crm-theme";

interface ThemeContextValue {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setTheme: (next: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "system",
  resolvedTheme: "light",
  setTheme: () => {},
});

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function isValidTheme(val: string | null): val is ThemePreference {
  return val === "light" || val === "dark" || val === "system";
}

function applyThemeToDom(pref: ThemePreference): ResolvedTheme {
  const resolved: ResolvedTheme = pref === "system" ? getSystemTheme() : pref;
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (pref === "system") {
      delete root.dataset.theme;
    } else {
      root.dataset.theme = pref;
    }
    root.style.colorScheme = resolved;
  }
  return resolved;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>("system");
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>("light");

  // Initialize from localStorage on mount
  useEffect(() => {
    let initial: ThemePreference = "system";
    try {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (isValidTheme(stored)) {
        initial = stored;
      }
    } catch {
      // ignore storage errors
    }
    setThemeState(initial);
    setResolvedTheme(applyThemeToDom(initial));
  }, []);

  // Listen to OS color-scheme changes (when in "system" mode) and cross-tab storage sync
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleMediaChange = () => {
      if (theme === "system") {
        setResolvedTheme(applyThemeToDom("system"));
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        const next: ThemePreference = isValidTheme(e.newValue) ? e.newValue : "system";
        setThemeState(next);
        setResolvedTheme(applyThemeToDom(next));
      }
    };

    media.addEventListener("change", handleMediaChange);
    window.addEventListener("storage", handleStorage);
    return () => {
      media.removeEventListener("change", handleMediaChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, [theme]);

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    setResolvedTheme(applyThemeToDom(next));
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
