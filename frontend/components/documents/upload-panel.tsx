"use client";

import { useRef, useState, type DragEvent } from "react";
import { CloudUpload, FileUp, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiFetch, ApiError } from "@/lib/api";
import { ACCEPTED_FILE_TYPES, cn, errorMessage, formatBytes, MAX_UPLOAD_MB } from "@/lib/utils";
import type { DocumentItem, KnowledgeBase, UploadRejection, UploadResponse } from "@/types";

const ALLOWED = new Set(["pdf", "docx", "pptx", "csv", "txt", "md"]);

export function UploadPanel({
  kbId,
  knowledgeBases,
  onUploaded,
  onCancel,
}: {
  kbId?: string;
  knowledgeBases?: KnowledgeBase[];
  onUploaded: (documents: DocumentItem[]) => void;
  onCancel?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [selectedKb, setSelectedKb] = useState<string>(kbId ?? knowledgeBases?.[0]?.id ?? "");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [rejected, setRejected] = useState<UploadRejection[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);

  const addFiles = (incoming: FileList | File[]) => {
    setLocalError(null);
    const next: File[] = [...files];
    const problems: string[] = [];
    for (const file of Array.from(incoming)) {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      if (!ALLOWED.has(ext)) {
        problems.push(`${file.name}: unsupported file type`);
        continue;
      }
      if (file.size === 0) {
        problems.push(`${file.name}: file is empty`);
        continue;
      }
      if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
        problems.push(`${file.name}: larger than ${MAX_UPLOAD_MB} MB`);
        continue;
      }
      if (next.some((item) => item.name === file.name && item.size === file.size)) continue;
      next.push(file);
    }
    setFiles(next);
    if (problems.length) setLocalError(problems.join(" · "));
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (event.dataTransfer.files?.length) addFiles(event.dataTransfer.files);
  };

  const removeFile = (index: number) => setFiles((current) => current.filter((_, idx) => idx !== index));

  const upload = async () => {
    setLocalError(null);
    setRejected([]);
    const targetKb = kbId || selectedKb;
    if (!targetKb) {
      setLocalError("Select a knowledge base first, or create one before uploading.");
      return;
    }
    if (!files.length) {
      setLocalError("Add at least one file to upload.");
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      for (const file of files) form.append("files", file, file.name);
      const response = await apiFetch<UploadResponse>(`/documents/upload?kb_id=${encodeURIComponent(targetKb)}`, {
        method: "POST",
        body: form,
      });
      setRejected(response.rejected);
      if (response.documents.length) {
        toast.success(
          `${response.documents.length} file${response.documents.length === 1 ? "" : "s"} uploaded. Processing has started.`,
        );
        onUploaded(response.documents);
        setFiles([]);
      }
      if (response.rejected.length && !response.documents.length) {
        toast.error("No files were uploaded. See the reasons below.");
      } else if (response.rejected.length) {
        toast.warning(`${response.rejected.length} file${response.rejected.length === 1 ? "" : "s"} were skipped.`);
      }
    } catch (error) {
      const message = error instanceof ApiError ? error.message : errorMessage(error);
      setLocalError(message);
      toast.error(message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      {!kbId && knowledgeBases && (
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="upload-kb">
            Knowledge base
          </label>
          <Select value={selectedKb} onValueChange={setSelectedKb} disabled={uploading}>
            <SelectTrigger id="upload-kb">
              <SelectValue placeholder="Select a knowledge base" />
            </SelectTrigger>
            <SelectContent>
              {knowledgeBases.map((kb) => (
                <SelectItem key={kb.id} value={kb.id}>
                  {kb.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-6 py-9 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
          dragging ? "border-primary bg-primary/[0.06]" : "border-border bg-secondary/25 hover:border-primary/45 hover:bg-secondary/40",
        )}
      >
        <span className="mb-3 flex size-11 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground">
          <CloudUpload className="size-[18px]" />
        </span>
        <p className="text-sm font-medium">
          <span className="text-primary">Click to browse</span> or drag files here
        </p>
        <p className="mt-1.5 text-xs text-muted-foreground">
          PDF, DOCX, PPTX, CSV, TXT and Markdown · up to {MAX_UPLOAD_MB} MB each
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPTED_FILE_TYPES}
          className="hidden"
          onChange={(event) => {
            if (event.target.files) addFiles(event.target.files);
            event.target.value = "";
          }}
        />
      </div>

      {files.length > 0 && (
        <ul className="space-y-2">
          {files.map((file, index) => (
            <li key={`${file.name}-${file.size}`} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2">
              <FileUp className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{file.name}</span>
                <span className="block text-[11px] text-muted-foreground">{formatBytes(file.size)}</span>
              </span>
              <button
                type="button"
                onClick={() => removeFile(index)}
                disabled={uploading}
                className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive disabled:opacity-50"
                aria-label={`Remove ${file.name}`}
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {localError && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs leading-relaxed text-destructive">
          {localError}
        </p>
      )}

      {rejected.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/8 p-3">
          <p className="mb-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">Skipped files</p>
          <ul className="space-y-1.5">
            {rejected.map((item, index) => (
              <li key={`${item.file_name}-${index}`} className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
                <Trash2 className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  <span className="font-medium">{item.file_name}:</span> {item.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel} disabled={uploading}>
            Cancel
          </Button>
        )}
        <Button type="button" onClick={() => void upload()} disabled={uploading || !files.length || (!kbId && !selectedKb)}>
          {uploading ? (
            <>
              <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              Uploading…
            </>
          ) : (
            <>
              <CloudUpload className="size-4" />
              Upload {files.length ? `${files.length} file${files.length === 1 ? "" : "s"}` : "files"}
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
