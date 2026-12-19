"use client";

import { useState } from "react";
import Link from "next/link";
import { Download, ExternalLink, MoreHorizontal, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { FileTypeIcon } from "@/components/documents/file-icon";
import { DocumentStatusBadge } from "@/components/documents/status-badge";
import { ConfirmDialog } from "@/components/shared/dialogs";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { apiFetch, downloadSourceFile, openSourceFile } from "@/lib/api";
import { errorMessage, formatBytes, formatDate } from "@/lib/utils";
import type { DocumentItem } from "@/types";

export function DocumentTable({
  documents,
  showKb = false,
  onChanged,
}: {
  documents: DocumentItem[];
  showKb?: boolean;
  onChanged: () => void;
}) {
  const [deleteTarget, setDeleteTarget] = useState<DocumentItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const onOpen = async (doc: DocumentItem) => {
    try {
      await openSourceFile(doc.id, doc.file_name);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const onDownload = async (doc: DocumentItem) => {
    try {
      await downloadSourceFile(doc);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const onReprocess = async (doc: DocumentItem) => {
    setBusyId(doc.id);
    try {
      await apiFetch(`/documents/${doc.id}/reprocess`, { method: "POST" });
      toast.success(`Reprocessing "${doc.file_name}"`);
      onChanged();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  };

  const onDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/documents/${deleteTarget.id}`, { method: "DELETE" });
      toast.success(`Deleted "${deleteTarget.file_name}"`);
      onChanged();
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  };

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead>
            <tr className="border-b border-border text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">Document</th>
              {showKb && <th className="px-4 py-2.5 font-medium">Knowledge base</th>}
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Size</th>
              <th className="px-4 py-2.5 font-medium">Chunks</th>
              <th className="px-4 py-2.5 font-medium">Uploaded</th>
              <th className="w-12 px-4 py-2.5 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {documents.map((doc) => (
              <tr key={doc.id} className="border-b border-border/70 align-top transition-colors last:border-0 hover:bg-secondary/25">
                <td className="px-4 py-3">
                  <div className="flex items-start gap-3">
                    <FileTypeIcon ext={doc.file_ext} />
                    <div className="min-w-0">
                      <p className="max-w-[320px] truncate font-medium" title={doc.file_name}>
                        {doc.file_name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {doc.file_ext.toUpperCase()}
                        {doc.page_count ? ` · ${doc.page_count} page${doc.page_count === 1 ? "" : "s"}` : ""}
                        {` · ${doc.content_hash.slice(0, 8)}`}
                      </p>
                      {doc.status === "failed" && doc.error_message && (
                        <p className="mt-1.5 max-w-md whitespace-normal break-words rounded-md bg-red-500/8 px-2 py-1 text-[11px] leading-relaxed text-red-700 dark:text-red-300">
                          {doc.error_message}
                        </p>
                      )}
                    </div>
                  </div>
                </td>
                {showKb && (
                  <td className="px-4 py-3">
                    <Link href={`/knowledge-bases/${doc.kb_id}`} className="text-sm text-muted-foreground hover:text-primary hover:underline">
                      {doc.kb_name ?? "Knowledge base"}
                    </Link>
                  </td>
                )}
                <td className="px-4 py-3">
                  <DocumentStatusBadge status={doc.status} />
                  {doc.status === "failed" && doc.error_message && (
                    <p className="mt-1 max-w-[180px] truncate text-[10px] text-red-600 dark:text-red-300" title={doc.error_message}>
                      {doc.error_message}
                    </p>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatBytes(doc.size_bytes)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                  {doc.status === "completed" ? doc.chunk_count : "—"}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatDate(doc.created_at)}</td>
                <td className="px-4 py-3 text-right">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${doc.file_name}`} disabled={busyId === doc.id}>
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48">
                      <DropdownMenuItem onSelect={() => void onOpen(doc)}>
                        <ExternalLink className="size-4" /> Open original
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void onDownload(doc)}>
                        <Download className="size-4" /> Download
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void onReprocess(doc)} disabled={doc.status === "processing" || doc.status === "pending"}>
                        <RefreshCw className="size-4" /> Reprocess
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => setDeleteTarget(doc)} className="text-destructive focus:text-destructive">
                        <Trash2 className="size-4" /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete document?"
        description={
          deleteTarget
            ? `"${deleteTarget.file_name}" and its indexed chunks will be permanently removed from this knowledge base.`
            : ""
        }
        confirmLabel="Delete document"
        onConfirm={onDelete}
      />
    </>
  );
}
