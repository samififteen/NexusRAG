import { FileSpreadsheet, FileText, FileType2, Presentation } from "lucide-react";

import { cn } from "@/lib/utils";

const TONES: Record<string, string> = {
  pdf: "border-red-700/20 bg-red-700/8 text-red-800 dark:border-red-400/20 dark:bg-red-400/10 dark:text-red-300",
  docx: "border-sky-700/20 bg-sky-700/8 text-sky-800 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-300",
  pptx: "border-amber-700/20 bg-amber-700/8 text-amber-800 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-300",
  csv: "border-emerald-700/20 bg-emerald-700/8 text-emerald-800 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-300",
  md: "border-primary/25 bg-primary/10 text-primary",
  txt: "border-border bg-secondary text-muted-foreground",
};

export function FileTypeIcon({ ext, className }: { ext: string; className?: string }) {
  const extension = ext.toLowerCase().replace(".", "");
  const tone = TONES[extension] ?? "border-border bg-secondary text-muted-foreground";
  const Icon = extension === "csv" ? FileSpreadsheet : extension === "pptx" ? Presentation : extension === "md" ? FileType2 : FileText;
  return (
    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-md border", tone, className)}>
      <Icon className="size-4" />
    </span>
  );
}
