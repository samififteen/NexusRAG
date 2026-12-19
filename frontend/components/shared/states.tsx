"use client";

import type { ComponentType, ReactNode } from "react";
import { AlertCircle, Inbox, RefreshCw } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon | ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/50 px-6 py-14 text-center", className)}>
      <div className="mb-4 flex size-11 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground">
        <Icon className="size-[18px]" />
      </div>
      <h3 className="font-display text-[22px] leading-tight tracking-[-0.01em]">{title}</h3>
      {description && <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">{description}</p>}
      {action && <div className="mt-5 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-xl border border-destructive/25 bg-destructive/5 px-6 py-10 text-center", className)}>
      <AlertCircle className="mb-3 size-5 text-destructive" />
      <p className="font-display text-lg">Something went wrong</p>
      <p className="mt-1 max-w-lg text-[13px] leading-relaxed text-muted-foreground">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          <RefreshCw className="size-3.5" /> Try again
        </Button>
      )}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cn("inline-block size-4 animate-spin rounded-full border-2 border-current border-t-transparent opacity-70", className)} aria-hidden="true" />;
}

export function PageSkeleton() {
  return (
    <div className="page-container space-y-6">
      <div className="space-y-2 border-b border-border pb-5">
        <div className="h-8 w-48 animate-pulse rounded-md bg-muted" />
        <div className="h-4 w-80 animate-pulse rounded bg-muted" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="h-28 animate-pulse rounded-xl border border-border bg-card" />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-xl border border-border bg-card" />
    </div>
  );
}

export function StatusPill({ label, tone = "neutral" }: { label: string; tone?: "neutral" | "success" | "danger" | "info" | "warning" | "primary" }) {
  const tones: Record<string, string> = {
    neutral: "bg-secondary text-muted-foreground",
    success: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    danger: "bg-red-500/10 text-red-700 dark:text-red-300",
    info: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
    warning: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
    primary: "bg-primary/10 text-primary",
  };
  return <span className={cn("inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11px] font-medium", tones[tone])}>{label}</span>;
}
