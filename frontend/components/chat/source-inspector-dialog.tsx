"use client";

import { useState } from "react";
import { Download, ExternalLink, FileText, MapPin, Quote } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { downloadApiFile, openSourceFile } from "@/lib/api";
import { errorMessage, formatPercent } from "@/lib/utils";

export interface InspectorSource {
  documentId: string;
  fileName: string;
  pageNumber?: number | null;
  location?: string | null;
  content: string;
  chunkIndex?: number | null;
  score?: number | null;
  index?: number | null;
  excerptOnly?: boolean;
  kbName?: string;
}

export function SourceInspectorDialog({
  source,
  onClose,
}: {
  source: InspectorSource | null;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState<"open" | "download" | null>(null);

  const onOpen = async () => {
    if (!source) return;
    setBusy("open");
    try {
      await openSourceFile(source.documentId, source.fileName);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const onDownload = async () => {
    if (!source) return;
    setBusy("download");
    try {
      await downloadApiFile(`/documents/${source.documentId}/file`, source.fileName);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={source !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        {source && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2.5 pr-6 text-[19px]">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-secondary text-muted-foreground">
                  <FileText className="size-4" />
                </span>
                <span className="min-w-0 truncate">{source.fileName}</span>
              </DialogTitle>
              <DialogDescription asChild>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {source.index !== null && source.index !== undefined && <Badge>Source {source.index}</Badge>}
                  {source.pageNumber !== null && source.pageNumber !== undefined && <Badge variant="secondary">Page {source.pageNumber}</Badge>}
                  {source.location && (
                    <Badge variant="outline" className="gap-1">
                      <MapPin className="size-3" /> {source.location}
                    </Badge>
                  )}
                  {source.chunkIndex !== null && source.chunkIndex !== undefined && (
                    <Badge variant="outline">Chunk #{source.chunkIndex + 1}</Badge>
                  )}
                  {source.score !== null && source.score !== undefined && (
                    <Badge variant="info">Score {formatPercent(source.score, 0)}</Badge>
                  )}
                  {source.kbName && <Badge variant="secondary">{source.kbName}</Badge>}
                </div>
              </DialogDescription>
            </DialogHeader>

            <div className="rounded-xl border border-border bg-secondary/30">
              <div className="flex items-center gap-1.5 border-b border-border px-4 py-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <Quote className="size-3.5" />
                {source.excerptOnly ? "Cited excerpt" : "Retrieved passage"}
              </div>
              <div className="max-h-[42vh] overflow-y-auto whitespace-pre-wrap px-4 py-3 text-sm leading-relaxed">
                {source.content}
              </div>
            </div>

            {source.excerptOnly && (
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                This is the excerpt NexusRAG used for the citation. Open the original document to read the full surrounding context.
              </p>
            )}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={() => onDownload()} disabled={busy !== null}>
                <Download className="size-4" /> {busy === "download" ? "Downloading…" : "Download original"}
              </Button>
              <Button onClick={() => void onOpen()} disabled={busy !== null}>
                <ExternalLink className="size-4" /> {busy === "open" ? "Opening…" : "Open original"}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
