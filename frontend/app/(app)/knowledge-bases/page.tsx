"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight, Database, FileText, MoreHorizontal, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/layout/page-header";
import { ConfirmDialog } from "@/components/shared/dialogs";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input, Label, Textarea } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { errorMessage, formatBytes, formatDate } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-context";
import type { KnowledgeBase } from "@/types";

export default function KnowledgeBasesPage() {
  const { currentWorkspace, loading: workspaceLoading } = useWorkspace();
  const [items, setItems] = useState<KnowledgeBase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<KnowledgeBase | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeBase | null>(null);

  const load = useCallback(async () => {
    if (!currentWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const list = await apiFetch<KnowledgeBase[]>(`/knowledge-bases?workspace_id=${currentWorkspace.id}`);
      setItems(list);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [currentWorkspace]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (loading) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "1") {
      setEditing(null);
      setName("");
      setDescription("");
      setFormError(null);
      setDialogOpen(true);
      window.history.replaceState({}, "", "/knowledge-bases");
    }
  }, [loading]);

  const openCreate = () => {
    setEditing(null);
    setName("");
    setDescription("");
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (kb: KnowledgeBase) => {
    setEditing(kb);
    setName(kb.name);
    setDescription(kb.description ?? "");
    setFormError(null);
    setDialogOpen(true);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!currentWorkspace || !name.trim()) {
      setFormError("Enter a name for the knowledge base.");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await apiFetch<KnowledgeBase>(`/knowledge-bases/${editing.id}`, {
          method: "PATCH",
          body: { name: name.trim(), description: description.trim() || null },
        });
        toast.success("Knowledge base updated");
      } else {
        await apiFetch<KnowledgeBase>("/knowledge-bases", {
          method: "POST",
          body: { workspace_id: currentWorkspace.id, name: name.trim(), description: description.trim() || null },
        });
        toast.success("Knowledge base created");
      }
      setDialogOpen(false);
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/knowledge-bases/${deleteTarget.id}`, { method: "DELETE" });
      toast.success(`Deleted "${deleteTarget.name}"`);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  if (workspaceLoading || (loading && !items.length && !error)) return <PageSkeleton />;
  if (!currentWorkspace) {
    return (
      <div className="page-container">
        <EmptyState icon={Database} title="No workspace yet" description="Create a workspace from the sidebar to start organizing knowledge." />
      </div>
    );
  }

  const canManage = currentWorkspace.role === "owner" || currentWorkspace.role === "admin";
  const filtered = items.filter((kb) => {
    const term = query.trim().toLowerCase();
    if (!term) return true;
    return kb.name.toLowerCase().includes(term) || (kb.description ?? "").toLowerCase().includes(term);
  });

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="page-container space-y-6">
      <PageHeader
        title="Knowledge Bases"
        description="Focused collections of documents with isolated retrieval, permissions and vector storage."
        actions={
          <Button onClick={openCreate}>
            <Plus className="size-4" /> New knowledge base
          </Button>
        }
      />

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter knowledge bases…"
          className="pl-9"
          aria-label="Filter knowledge bases"
        />
      </div>

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : loading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((item) => (
            <div key={item} className="h-52 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Database}
          title="No knowledge bases yet"
          description="Create your first knowledge base, then upload documents to make them searchable and ready for AI chat."
          action={
            <Button onClick={openCreate}>
              <Plus className="size-4" /> Create knowledge base
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState icon={Search} title="No matches" description={`No knowledge base matches "${query}". Try another search.`} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((kb, index) => (
            <motion.div
              key={kb.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: Math.min(index * 0.03, 0.2) }}
            >
              <Card className="group relative h-full transition-colors hover:border-primary/35">
                <CardContent className="flex h-full flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="flex size-9 items-center justify-center rounded-lg border border-border bg-secondary/60 text-foreground">
                      <Database className="size-4 text-primary" />
                    </span>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${kb.name}`}>
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => openEdit(kb)}>
                          <Pencil className="size-4" /> Edit
                        </DropdownMenuItem>
                        {canManage && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => setDeleteTarget(kb)} className="text-destructive focus:text-destructive">
                              <Trash2 className="size-4" /> Delete
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  <Link href={`/knowledge-bases/${kb.id}`} className="mt-3 block flex-1 focus-visible:outline-none">
                    <h3 className="truncate font-display text-[23px] leading-[1.15] tracking-[-0.01em] group-hover:text-primary">{kb.name}</h3>
                    <p className="mt-1.5 line-clamp-2 min-h-[2.5rem] text-sm leading-relaxed text-muted-foreground">
                      {kb.description || "No description provided."}
                    </p>
                  </Link>

                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-border bg-secondary/25 p-3 text-center">
                    <div>
                      <p className="font-display text-[21px] leading-none tabular-nums">{kb.document_count}</p>
                      <p className="mt-1.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Documents</p>
                    </div>
                    <div className="border-x border-border">
                      <p className="font-display text-[21px] leading-none tabular-nums">{kb.chunk_count}</p>
                      <p className="mt-1.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Chunks</p>
                    </div>
                    <div>
                      <p className="font-display text-[21px] leading-none tabular-nums">{formatBytes(kb.total_size_bytes)}</p>
                      <p className="mt-1.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Size</p>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <FileText className="size-3.5" />
                      {kb.completed_document_count} processed
                      {kb.failed_document_count > 0 && <span className="text-red-600 dark:text-red-300"> · {kb.failed_document_count} failed</span>}
                      {kb.processing_document_count > 0 && <span className="text-sky-600 dark:text-sky-300"> · {kb.processing_document_count} in queue</span>}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground/80">
                    <span>Created {formatDate(kb.created_at)}</span>
                    <Link href={`/knowledge-bases/${kb.id}`} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                      Open <ArrowRight className="size-3.5" />
                    </Link>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={(open) => !saving && setDialogOpen(open)}>
        <DialogContent>
          <form onSubmit={onSubmit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{editing ? "Edit knowledge base" : "New knowledge base"}</DialogTitle>
              <DialogDescription>
                {editing
                  ? "Update the name or description. Documents and embeddings stay unchanged."
                  : "Give this collection a clear name. You can upload documents right after creating it."}
              </DialogDescription>
            </DialogHeader>
            {formError && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {formError}
              </p>
            )}
            <div className="grid gap-2">
              <Label htmlFor="kb-name">Name</Label>
              <Input id="kb-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. HR Policies" maxLength={120} autoFocus required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="kb-description">Description (optional)</Label>
              <Textarea
                id="kb-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What documents belong here and who should use them?"
                maxLength={1000}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !name.trim()}>
                {saving ? "Saving…" : editing ? "Save changes" : "Create knowledge base"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete knowledge base?"
        description={
          deleteTarget
            ? `"${deleteTarget.name}", its ${deleteTarget.document_count} document(s), stored files and vector embeddings will be permanently removed. Conversations that referenced it will need another knowledge base.`
            : ""
        }
        confirmLabel="Delete knowledge base"
        onConfirm={onDelete}
      />
    </motion.div>
  );
}
