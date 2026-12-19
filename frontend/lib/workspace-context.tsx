"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { apiFetch } from "@/lib/api";
import type { Workspace } from "@/types";

interface WorkspaceContextValue {
  workspaces: Workspace[];
  currentWorkspace: Workspace | null;
  loading: boolean;
  error: string | null;
  selectWorkspace: (workspaceId: string) => void;
  refreshWorkspaces: () => Promise<void>;
  createWorkspace: (name: string, description?: string) => Promise<Workspace>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);
const STORAGE_KEY = "nexus-workspace-id";

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (preferredId?: string | null) => {
    try {
      setError(null);
      const list = await apiFetch<Workspace[]>("/workspaces");
      setWorkspaces(list);
      let saved = preferredId;
      if (!saved) {
        try {
          saved = window.localStorage.getItem(STORAGE_KEY);
        } catch {
          saved = null;
        }
      }
      const selected = list.find((item) => item.id === saved) ?? list[0] ?? null;
      setCurrentId(selected?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load workspaces.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selectWorkspace = useCallback((workspaceId: string) => {
    setCurrentId(workspaceId);
    try {
      window.localStorage.setItem(STORAGE_KEY, workspaceId);
    } catch {
      // ignore storage failures
    }
  }, []);

  const refreshWorkspaces = useCallback(async () => {
    await load(currentId);
  }, [load, currentId]);

  const createWorkspace = useCallback(
    async (name: string, description?: string) => {
      const workspace = await apiFetch<Workspace>("/workspaces", {
        method: "POST",
        body: { name, description: description || null },
      });
      await load(workspace.id);
      return workspace;
    },
    [load],
  );

  const currentWorkspace = workspaces.find((item) => item.id === currentId) ?? null;

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      workspaces,
      currentWorkspace,
      loading,
      error,
      selectWorkspace,
      refreshWorkspaces,
      createWorkspace,
    }),
    [workspaces, currentWorkspace, loading, error, selectWorkspace, refreshWorkspaces, createWorkspace],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return context;
}
