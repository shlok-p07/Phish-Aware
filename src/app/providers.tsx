"use client";

import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider, useTheme } from "next-themes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/toaster";
import { AccessibilityProvider } from "@/hooks/use-accessibility";

/**
 * Mobile browser chrome colour, kept on the theme actually showing.
 *
 * layout.tsx ships the dark value, matching the default theme. It used to pick
 * by prefers-color-scheme, which stopped being right once the default became
 * dark regardless of OS: a phone in light mode would draw a pale address bar
 * over a dark page. These must track --background in globals.css.
 */
const THEME_COLOR = { light: "#f9fafb", dark: "#0f121a" } as const;

function ThemeColorSync() {
  const { resolvedTheme } = useTheme();
  useEffect(() => {
    if (resolvedTheme !== "light" && resolvedTheme !== "dark") return;
    document
      .querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
      .forEach((meta) => meta.setAttribute("content", THEME_COLOR[resolvedTheme]));
  }, [resolvedTheme]);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Defaults are staleTime: 0 and refetchOnWindowFocus: true, which
            // together mean every query refetches every time a component
            // remounts or the tab regains focus -- across a debugging
            // session (alt-tabbing to devtools, re-focusing the window
            // repeatedly) that adds up to hundreds of redundant requests for
            // data that rarely changes mid-session. Mutations already
            // explicitly invalidateQueries() on success everywhere in this
            // app, so correctness after an action doesn't depend on
            // automatic refetch-on-focus.
            staleTime: 30_000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    // Dark until someone chooses otherwise, on every device, rather than
    // following the OS. An explicit pick in Settings (including "System") is
    // stored by next-themes and still wins; this only decides the first visit.
    <ThemeProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem
      disableTransitionOnChange
    >
      <ThemeColorSync />
      <AccessibilityProvider>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            {children}
            <Toaster />
          </TooltipProvider>
        </QueryClientProvider>
      </AccessibilityProvider>
    </ThemeProvider>
  );
}
