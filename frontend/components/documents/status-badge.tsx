import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { cn, DOCUMENT_STATUS_META } from "@/lib/utils";

export function DocumentStatusBadge({ status, className }: { status: string; className?: string }) {
  const meta = DOCUMENT_STATUS_META[status] ?? {
    label: status,
    className: "border-border bg-secondary text-muted-foreground",
  };
  const Icon = status === "completed" ? CheckCircle2 : status === "failed" ? XCircle : status === "processing" ? Loader2 : Clock;
  return (
    <Badge variant="outline" className={cn("gap-1 whitespace-nowrap border font-medium", meta.className, className)}>
      <Icon className={cn("size-3", status === "processing" && "animate-spin")} />
      {meta.label}
    </Badge>
  );
}
