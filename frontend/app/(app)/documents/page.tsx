"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { Database, FileText, Plus, RefreshCw, Search, Upload } from "lucide-react";

import { DocumentTable } from "@/components/documents/document-table";
import { UploadPanel } from "@/components/documents/upload-panel";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Skeleton } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-context";
import type { DocumentItem, KnowledgeBase } from "@/types";

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "completed", label: "Completed" },
  { value: "processing", label: "Processing" },
  { value: "pending", label: "Pending" },
  { value: "failed", label: "Failed" },
];

export default function DocumentsPage() {
  const { currentWorkspace, loading: workspaceLoading } = useWorkspace();
  const [kbs, setKbs] = useState<KnowledgeBase[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kbFilter, setKbFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(
    async (silent = false) => {
      if (!currentWorkspace) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const params = new URLSearchParams({ workspace_id: currentWorkspace.id });
        if (kbFilter !== "all") params.set("kb_id", kbFilter);
        if (statusFilter !== "all") params.set("status", statusFilter);
        if (search) params.set("q", search);
        const [kbList, docs] = await Promise.all([
          apiFetch<KnowledgeBase[]>(`/knowledge-bases?workspace_id=${currentWorkspace.id}`),
          apiFetch<DocumentItem[]>(`/documents?${params.toString()}`),
        ]);
        if (kbFilter !== "all" && !kbList.some((kb) => kb.id === kbFilter)) setKbFilter("all");
        setKbs(kbList);
        setDocuments(docs);
        setError(null);
        setHasLoaded(true);
      } catch (err) {
        if (!silent) setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [currentWorkspace, kbFilter, statusFilter, search],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("upload") === "1") {
      setUploadOpen(true);
      window.history.replaceState({}, "", "/documents");
    }
  }, []);

  const hasActive = useMemo(() => documents.some((doc) => doc.status === "pending" || doc.status === "processing"), [documents]);

  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => void load(true), 2000);
    return () => window.clearInterval(timer);
  }, [hasActive, load]);

  const activeFilterCount = (kbFilter !== "all" ? 1 : 0) + (statusFilter !== "all" ? 1 : 0) + (search ? 1 : 0);

  if (workspaceLoading || (loading && !hasLoaded)) return <PageSkeleton />;
  if (!currentWorkspace) {
    return (
      <div className="page-container">
        <EmptyState icon={Database} title="No workspace yet" description="Create a workspace from the sidebar to start uploading documents." />
      </div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="page-container space-y-6">
      <PageHeader
        title="Documents"
        description={`Every uploaded file in ${currentWorkspace.name}, with extraction and indexing status.`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={refreshing}>
              <RefreshCw className={refreshing ? "size-3.5 animate-spin" : "size-3.5"} /> Refresh
            </Button>
            <Button size="sm" onClick={() => setUploadOpen(true)}>
              <Upload className="size-3.5" /> Upload documents
            </Button>
          </>
        }
      />

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : kbs.length === 0 ? (
        <EmptyState
          icon={Database}
          title="Create a knowledge base first"
          description="Documents live inside knowledge bases. Create one to organize related files and isolate their retrieval."
          action={
            <Button asChild>
              <Link href="/knowledge-bases?new=1">
                <Plus className="size-4" /> New knowledge base
              </Link>
            </Button>
          }
        />
      ) : (
        <>
          <Card>
            <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search by file name…"
                  className="pl-9"
                  aria-label="Search documents by file name"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:w-[380px]">
                <Select value={kbFilter} onValueChange={setKbFilter}>
                  <SelectTrigger aria-label="Filter by knowledge base">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All knowledge bases</SelectItem>
                    {kbs.map((kb) => (
                      <SelectItem key={kb.id} value={kb.id}>
                        {kb.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger aria-label="Filter by status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {documents.length} document{documents.length === 1 ? "" : "s"}
              {activeFilterCount > 0 ? " match the current filters" : ""}
              {hasActive ? " · processing updates automatically" : ""}
            </span>
            {activeFilterCount > 0 && (
              <button
                type="button"
                className="font-medium text-primary hover:underline"
                onClick={() => {
                  setKbFilter("all");
                  setStatusFilter("all");
                  setSearchInput("");
                  setSearch("");
                }}
              >
                Clear filters
              </button>
            )}
          </div>

          <Card className="overflow-hidden">
            {loading && !refreshing ? (
              <div className="space-y-3 p-5">
                {[0, 1, 2, 3].map((item) => (
                  <Skeleton key={item} className="h-12 w-full" />
                ))}
              </div>
            ) : documents.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={FileText}
                  title={activeFilterCount > 0 ? "No documents match these filters" : "No documents yet"}
                  description={
                    activeFilterCount > 0
                      ? "Try a different search term, knowledge base or status."
                      : "Upload PDF, DOCX, PPTX, CSV, TXT or Markdown files. They are extracted, chunked and embedded for retrieval."
                  }
                  action={
                    activeFilterCount > 0 ? (
                      <Button
                        variant="outline"
                        onClick={() => {
                          setKbFilter("all");
                          setStatusFilter("all");
                          setSearchInput("");
                          setSearch("");
                        }}
                      >
                        Clear filters
                      </Button>
                    ) : (
                      <Button onClick={() => setUploadOpen(true)}>
                        <Upload className="size-4" /> Upload documents
                      </Button>
                    )
                  }
                />
              </div>
            ) : (
              <DocumentTable documents={documents} showKb onChanged={() => void load(true)} />
            )}
          </Card>
        </>
      )}

      <Dialog open={uploadOpen} onOpenChange={(open) => !open && setUploadOpen(false)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Upload documents</DialogTitle>
            <DialogDescription>
              Choose a knowledge base, then add one or more files. Processing runs in the background and the list updates automatically.
            </DialogDescription>
          </DialogHeader>
          {kbs.length === 0 ? (
            <EmptyState
              icon={Database}
              title="No knowledge base available"
              description="Create a knowledge base before uploading documents."
              action={
                <Button asChild onClick={() => setUploadOpen(false)}>
                  <Link href="/knowledge-bases?new=1">New knowledge base</Link>
                </Button>
              }
            />
          ) : (
            <UploadPanel
              knowledgeBases={kbs}
              onCancel={() => setUploadOpen(false)}
              onUploaded={() => {
                setUploadOpen(false);
                void load(true);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}
