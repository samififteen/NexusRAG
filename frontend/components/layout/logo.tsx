import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "relative flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-[0_1px_0_rgba(255,255,255,0.2)_inset]",
        className,
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="square" strokeLinejoin="miter">
        <path d="M6 18V6l12 12V6" />
      </svg>
    </span>
  );
}

export function Logo({ collapsed = false, className }: { collapsed?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark />
      {!collapsed && (
        <div className="leading-none">
          <span className="font-display text-[19px] tracking-[-0.01em]">NexusRAG</span>
          <span className="mt-1 block text-[9px] font-medium uppercase tracking-[0.2em] text-muted-foreground">
            Knowledge platform
          </span>
        </div>
      )}
    </div>
  );
}
