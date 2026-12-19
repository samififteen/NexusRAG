"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Database, FileText, Pencil, Plus, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";

import { DocumentTable } from "@/components/documents/document-table";
import { UploadPanel } from "@/components/documents/upload-panel";
import { PageHeader } from "@/components/layout/page-header";
import { ConfirmDialog } from "@/components/shared/dialogs";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Skeleton, Textarea } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { errorMessage, formatBytes, formatDate } from "@/lib/utils";
import type { DocumentItem, KnowledgeBase, Workspace } from "@/types";

export default function KnowledgeBaseDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const kbId = params.id;
  const [kb, setKb] = useState<KnowledgeBase | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [role, setRole] = useState<string>("member");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const loadedOnce = useRef(false);

  const load = useCallback(
    async (silent = false) => {
      if (!kbId) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [kbData, docs] = await Promise.all([
          apiFetch<KnowledgeBase>(`/knowledge-bases/${kbId}`),
          apiFetch<DocumentItem[]>(`/documents?kb_id=${encodeURIComponent(kbId)}`),
        ]);
        const workspace = await apiFetch<Workspace>(`/workspaces/${encodeURIComponent(kbData.workspace_id)}`).catch(() => null);
        setKb(kbData);
        setDocuments(docs);
        if (workspace) setRole(workspace.role);
        setError(null);
        loadedOnce.current = true;
      } catch (err) {
        if (!silent || !loadedOnce.current) setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [kbId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const hasActive = useMemo(() => documents.some((doc) => doc.status === "pending" || doc.status === "processing"), [documents]);

  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      void load(true);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasActive, load]);

  const filteredDocs = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return documents;
    return documents.filter((doc) => doc.file_name.toLowerCase().includes(term));
  }, [documents, query]);

  const openEdit = () => {
    if (!kb) return;
    setName(kb.name);
    setDescription(kb.description ?? "");
    setFormError(null);
    setEditOpen(true);
  };

  const saveEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!kb || !name.trim()) return;
    setSaving(true);
    setFormError(null);
    try {
      await apiFetch<KnowledgeBase>(`/knowledge-bases/${kb.id}`, {
        method: "PATCH",
        body: { name: name.trim(), description: description.trim() || null },
      });
      toast.success("Knowledge base updated");
      setEditOpen(false);
      await load(true);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const deleteKb = async () => {
    if (!kb) return;
    try {
      await apiFetch(`/knowledge-bases/${kb.id}`, { method: "DELETE" });
      toast.success(`Deleted "${kb.name}"`);
      router.push("/knowledge-bases");
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  if (loading && !kb) return <PageSkeleton />;
  if (error && !kb) {
    return (
      <div className="page-container space-y-4">
        <Button variant="ghost" size="sm" asChild>
          <Link href="/knowledge-bases">
            <ArrowLeft className="size-4" /> Back to knowledge bases
          </Link>
        </Button>
        <ErrorState message={error} onRetry={() => void load()} />
      </div>
    );
  }
  if (!kb) return null;

  const canManage = role === "owner" || role === "admin";

  return (
    <div className="page-container space-y-6">
      <Link href="/knowledge-bases" className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Knowledge bases
      </Link>

      <PageHeader
        title={kb.name}
        description={kb.description || "No description provided."}
        actions={
          <>
            {canManage && (
              <Button variant="outline" size="sm" onClick={openEdit}>
                <Pencil className="size-3.5" /> Edit
              </Button>
            )}
            {canManage && (
              <Button variant="ghost" size="icon-sm" onClick={() => setDeleteOpen(true)} aria-label="Delete knowledge base" className="text-muted-foreground hover:text-destructive">
                <Trash2 className="size-4" />
              </Button>
            )}
            <Button size="sm" onClick={() => setUploadOpen(true)}>
              <Upload className="size-3.5" /> Upload documents
            </Button>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Documents", value: String(kb.document_count), icon: Database },
          { label: "Processed", value: String(kb.completed_document_count), icon: FileText },
          { label: "Indexed chunks", value: String(kb.chunk_count), icon: RefreshCw },
          { label: "Stored size", value: formatBytes(kb.total_size_bytes), icon: Upload },
        ].map((item) => (
          <Card key={item.label}>
            <CardContent className="p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">{item.label}</p>
                <item.icon className="size-4 shrink-0 text-muted-foreground/60" />
              </div>
              <p className="mt-3 font-display text-[28px] leading-none tracking-[-0.02em] tabular-nums">{item.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="flex-col gap-3 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2.5 font-display text-[23px] font-normal leading-none tracking-[-0.01em]">
              Documents
              <Badge variant="secondary">{documents.length}</Badge>
            </CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              {hasActive ? "Processing in progress — status updates automatically." : `Created ${formatDate(kb.created_at)}`}
              {kb.failed_document_count > 0 ? ` · ${kb.failed_document_count} failed` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative w-full sm:w-60">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search documents…" className="h-8 pl-8 text-xs" aria-label="Search documents in this knowledge base" />
            </div>
            <Button variant="outline" size="icon-sm" onClick={() => void load(true)} disabled={refreshing} aria-label="Refresh documents">
              <RefreshCw className={refreshing ? "size-3.5 animate-spin" : "size-3.5"} />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {loading && !documents.length ? (
            <div className="space-y-3 px-5 pb-5">
              {[0, 1, 2].map((item) => (
                <Skeleton key={item} className="h-12 w-full" />
              ))}
            </div>
          ) : documents.length === 0 ? (
            <div className="px-5 pb-5">
              <EmptyState
                icon={FileText}
                title="No documents yet"
                description="Upload PDFs, Word files, slides, spreadsheets, text or Markdown. NexusRAG extracts the text, chunks it and adds it to this knowledge base's private vector index."
                action={
                  <Button onClick={() => setUploadOpen(true)}>
                    <Plus className="size-4" /> Upload documents
                  </Button>
                }
              />
            </div>
          ) : filteredDocs.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-muted-foreground">No documents match &ldquo;{query}&rdquo;.</p>
          ) : (
            <DocumentTable documents={filteredDocs} onChanged={() => void load(true)} />
          )}
        </CardContent>
      </Card>

      <Dialog open={uploadOpen} onOpenChange={(open) => !open && setUploadOpen(false)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Upload documents</DialogTitle>
            <DialogDescription>
              Files are stored privately and processed in the background. Duplicate files are detected by content hash.
            </DialogDescription>
          </DialogHeader>
          <UploadPanel
            kbId={kb.id}
            onCancel={() => setUploadOpen(false)}
            onUploaded={() => {
              setUploadOpen(false);
              void load(true);
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={editOpen} onOpenChange={(open) => !saving && setEditOpen(open)}>
        <DialogContent>
          <form onSubmit={saveEdit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Edit knowledge base</DialogTitle>
              <DialogDescription>Update the name or description. Documents and embeddings stay unchanged.</DialogDescription>
            </DialogHeader>
            {formError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">{formError}</p>}
            <div className="grid gap-2">
              <Label htmlFor="edit-kb-name">Name</Label>
              <Input id="edit-kb-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required autoFocus />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-kb-description">Description (optional)</Label>
              <Textarea id="edit-kb-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)} disabled={saving}>Cancel</Button>
              <Button type="submit" disabled={saving || !name.trim()}>{saving ? "Saving…" : "Save changes"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete knowledge base?"
        description={`"${kb.name}", its ${kb.document_count} document(s), stored files and vector embeddings will be permanently removed.`}
        confirmLabel="Delete knowledge base"
        onConfirm={deleteKb}
      />
    </div>
  );
}
