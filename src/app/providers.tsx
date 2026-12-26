"use client";

import { ThemeProvider } from "next-themes";

import { NetworkStatus } from "@/components/network-status";
import { Toaster } from "@/components/ui/toaster";
import { AuthProvider } from "@/hooks/use-auth";

export function AppProviders({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AuthProvider>
      <ThemeProvider
        attribute="class"
        defaultTheme="system"
        enableSystem
        disableTransitionOnChange
      >
        {children}
        <NetworkStatus />
        <Toaster />
      </ThemeProvider>
    </AuthProvider>
  );
}
