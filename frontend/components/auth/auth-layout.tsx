import type { ReactNode } from "react";

import { Logo } from "@/components/layout/logo";

const NOTES = [
  {
    n: "01",
    title: "Hybrid retrieval",
    text: "Vector search and BM25 keyword ranking work together, with optional cross-encoder reranking.",
  },
  {
    n: "02",
    title: "Answers you can verify",
    text: "Every grounded answer links to the exact document, page and passage used to produce it.",
  },
  {
    n: "03",
    title: "Private by design",
    text: "Workspace-level access, hashed credentials and prompt-injection resistant document handling.",
  },
];

const SOURCES = [
  { index: "1", name: "remote-work-policy.pdf", location: "Page 4 · section 2.1", score: "0.91" },
  { index: "2", name: "employee-handbook.docx", location: "Page 11 · section 4", score: "0.84" },
];

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col px-6 py-7 sm:px-10 lg:px-16">
        <Logo />
        <div className="mx-auto flex w-full max-w-[380px] flex-1 flex-col justify-center py-10">
          <p className="mb-5 text-[10px] font-semibold uppercase tracking-[0.2em] text-primary">Document intelligence workspace</p>
          <h1 className="font-display text-[38px] leading-[1.05] tracking-[-0.02em] sm:text-[44px]">{title}</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{subtitle}</p>
          <div className="mt-8">{children}</div>
          <div className="mt-7 border-t border-border pt-5 text-[13px] text-muted-foreground">{footer}</div>
        </div>
        <p className="text-[11px] text-muted-foreground/70">NexusRAG · Answers grounded in your own sources</p>
      </div>

      <div className="relative hidden overflow-hidden border-l border-border bg-[hsl(34_12%_8%)] text-[hsl(40_22%_90%)] lg:flex lg:flex-col lg:justify-between">
        <div className="ledger-lines pointer-events-none absolute inset-0" />

        <div className="relative px-12 pt-12 xl:px-16">
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[hsl(36_8%_58%)]">Notes on grounded answers</p>
          <h2 className="mt-5 max-w-[520px] font-display text-[40px] leading-[1.08] tracking-[-0.02em] xl:text-[46px]">
            Every answer should show its work.
          </h2>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-[hsl(38_10%_66%)]">
            Upload policies, handbooks and reports. NexusRAG reads them, finds the right passages and cites where each
            point came from.
          </p>
        </div>

        <div className="relative mx-12 my-10 max-w-[560px] xl:mx-16">
          <div className="absolute inset-0 translate-x-2 translate-y-2 rounded-[10px] border border-white/10 bg-white/[0.03]" aria-hidden="true" />
          <div className="relative rounded-[10px] bg-[hsl(42_36%_96%)] p-7 text-[hsl(32_12%_14%)] shadow-[0_28px_70px_-32px_rgba(0,0,0,0.8)]">
            <div className="flex items-center justify-between gap-4 border-b border-[hsl(36_14%_82%)] pb-3">
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[hsl(34_8%_42%)]">Answer · cited</span>
              <span className="text-[11px] text-[hsl(34_8%_42%)]">Policy handbook · p. 4</span>
            </div>

            <p className="mt-5 font-display text-[22px] leading-snug">How many days can employees work remotely?</p>
            <p className="mt-3 text-[15px] leading-[1.75]">
              Employees may work remotely up to{" "}
              <span className="border-b-2 border-[hsl(14_68%_43%)] bg-[hsl(14_68%_43%)]/10 px-0.5 font-medium">three days per week</span> with
              manager approval. <span className="citation-link">[1]</span>
            </p>

            <div className="mt-6 border-t border-[hsl(36_14%_82%)] pt-4">
              <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-[hsl(34_8%_42%)]">Cited sources</p>
              {SOURCES.map((source) => (
                <div key={source.index} className="flex items-center gap-3 border-t border-[hsl(36_14%_86%)] py-2.5 first:border-t-0">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-[4px] border border-[hsl(36_14%_78%)] font-mono text-[10px]">
                    {source.index}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{source.name}</span>
                    <span className="block text-[11px] text-[hsl(34_8%_42%)]">{source.location}</span>
                  </span>
                  <span className="font-mono text-[11px] text-[hsl(14_68%_38%)]">{source.score}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="relative mx-12 mb-12 grid gap-6 border-t border-white/10 pt-6 sm:grid-cols-3 xl:mx-16">
          {NOTES.map((note) => (
            <div key={note.n}>
              <span className="font-mono text-[10px] text-[hsl(20_76%_62%)]">{note.n}</span>
              <p className="mt-1.5 text-xs font-medium text-[hsl(40_22%_90%)]">{note.title}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-[hsl(38_10%_58%)]">{note.text}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
