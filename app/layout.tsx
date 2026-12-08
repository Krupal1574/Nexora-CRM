import type { Metadata } from "next";
import { CrmProviders } from "@/components/crm-providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nexora CRM",
  description: "Nexora CRM — People, Talent, Growth.",
  icons: {
    icon: [
      { url: "/images/favicon.png", type: "image/png" },
      { url: "/images/favicon.webp", type: "image/webp" },
      { url: "/favicon.ico" },
    ],
    shortcut: "/images/favicon.png",
    apple: "/images/favicon.png",
  },
};

const THEME_INIT_SCRIPT = `
(function(){
  try {
    var pref = localStorage.getItem('nexora-crm-theme') || 'system';
    var darkQuery = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var resolved = pref === 'system' ? (darkQuery ? 'dark' : 'light') : pref;
    var root = document.documentElement;
    if (pref === 'light' || pref === 'dark') {
      root.dataset.theme = pref;
    } else {
      delete root.dataset.theme;
    }
    root.style.colorScheme = resolved;
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <CrmProviders>{children}</CrmProviders>
      </body>
    </html>
  );
}
