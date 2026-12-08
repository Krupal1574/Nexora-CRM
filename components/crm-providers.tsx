"use client";

import type { ReactNode } from "react";
import { AuthProvider } from "@/lib/crm/auth-context";
import { AuthGuard } from "@/components/auth-guard";
import { ThemeProvider } from "@/lib/crm/theme-context";
import { ToastProvider } from "@/lib/crm/toast-context";
import { LeadStoreProvider } from "@/lib/crm/lead-store";
import { CandidateStoreProvider } from "@/lib/crm/candidate-store";
import { ClientStoreProvider } from "@/lib/crm/client-store";
import { JobStoreProvider } from "@/lib/crm/job-store";
import { TaskStoreProvider } from "@/lib/crm/task-store";

export function CrmProviders({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AuthGuard>
          <ToastProvider>
            <LeadStoreProvider>
              <CandidateStoreProvider>
                <ClientStoreProvider>
                  <JobStoreProvider>
                    <TaskStoreProvider>
                      {children}
                    </TaskStoreProvider>
                  </JobStoreProvider>
                </ClientStoreProvider>
              </CandidateStoreProvider>
            </LeadStoreProvider>
          </ToastProvider>
        </AuthGuard>
      </AuthProvider>
    </ThemeProvider>
  );
}
