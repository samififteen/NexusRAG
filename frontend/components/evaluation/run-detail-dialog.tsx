"use client";

import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn, formatDate, formatLatency, formatNumber, formatPercent } from "@/lib/utils";
import type { EvaluationRunDetail } from "@/types";

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; className: string }> = {
    pending: { label: "Pending", className: "border-slate-500/30 bg-slate-500/10 text-slate-500 dark:text-slate-300" },
    running: { label: "Running", className: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-300" },
    completed: { label: "Completed", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
    failed: { label: "Failed", className: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300" },
  };
  const meta = map[status] ?? { label: status, className: "border-border bg-secondary text-muted-foreground" };
  return <Badge variant="outline" className={cn("font-medium", meta.className)}>{meta.label}</Badge>;
}

function MetricTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.11em] text-muted-foreground">{label}</p>
      <p className="mt-1.5 font-display text-[23px] leading-none tracking-[-0.01em] tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function RunDetailDialog({ run, onClose }: { run: EvaluationRunDetail | null; onClose: () => void }) {
  const measured = run?.measured_metrics ?? {};
  const judge = run?.judge_metrics ?? {};
  const hasJudgeScores = numeric(judge.faithfulness) !== null || numeric(judge.answer_relevance) !== null;

  return (
    <Dialog open={run !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-4xl">
        {run && (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2 pr-6">
                <span>Evaluation run</span>
                <span className="font-mono text-xs font-normal text-muted-foreground">{run.id.slice(0, 8)}</span>
                <StatusBadge status={run.status} />
              </DialogTitle>
              <DialogDescription>
                {run.dataset_name ?? "Dataset"} · {run.completed_cases}/{run.case_count} cases · created {formatDate(run.created_at, true)}
                {run.completed_at ? ` · finished ${formatDate(run.completed_at, true)}` : ""}
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-wrap gap-1.5">
              <Badge variant="secondary">Top K {run.config?.top_k ?? "—"}</Badge>
              <Badge variant="secondary">{run.config?.use_hybrid === false ? "Vector only" : "Hybrid retrieval"}</Badge>
              <Badge variant="secondary">Rerank: {run.config?.rerank ? "on" : "off"}</Badge>
              <Badge variant="secondary">LLM judge: {run.config?.llm_judge === false ? "disabled" : "enabled"}</Badge>
              {run.config?.generation_model && <Badge variant="outline">Model: {run.config.generation_model}</Badge>}
            </div>

            {run.error && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/8 px-3.5 py-2.5 text-xs leading-relaxed text-destructive">
                {run.error}
              </div>
            )}

            {run.status === "completed" || run.status === "failed" ? (
              <>
                <div className="grid gap-3 lg:grid-cols-2">
                  <div className="rounded-xl border border-border bg-secondary/25 p-4">
                    <div className="mb-3">
                      <p className="text-xs font-semibold">Measured metrics</p>
                      <p className="text-[11px] text-muted-foreground">
                        Deterministic checks computed from expected answers, expected keywords, retrieved passages and timings. No model judgement.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      <MetricTile label="Retrieval hit rate" value={formatPercent(numeric(measured.retrieval_hit_rate))} />
                      <MetricTile label="Context precision" value={formatPercent(numeric(measured.context_precision))} />
                      <MetricTile label="Context recall" value={formatPercent(numeric(measured.context_recall))} />
                      <MetricTile label="Lexical answer overlap" value={formatPercent(numeric(measured.lexical_answer_overlap))} />
                      <MetricTile label="Avg retrieval latency" value={formatLatency(numeric(measured.retrieval_latency_ms))} />
                      <MetricTile label="Avg response latency" value={formatLatency(numeric(measured.response_latency_ms))} />
                    </div>
                  </div>

                  <div className="rounded-xl border border-border bg-secondary/25 p-4">
                    <div className="mb-3">
                      <p className="text-xs font-semibold">LLM judge scores</p>
                      <p className="text-[11px] text-muted-foreground">
                        Model-generated scores (not deterministic measurements). Failed judgements stay empty rather than being estimated.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <MetricTile label="Faithfulness (judge)" value={hasJudgeScores ? formatPercent(numeric(judge.faithfulness), 1) : "—"} hint={judge.judge_model ? `Judge: ${judge.judge_model}` : undefined} />
                      <MetricTile label="Answer relevance (judge)" value={hasJudgeScores ? formatPercent(numeric(judge.answer_relevance), 1) : "—"} />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                      <span>Scored cases: {numeric(judge.judge_scored_cases) ?? 0}</span>
                      <span>Failed judgements: {numeric(judge.judge_failed_cases) ?? 0}</span>
                      <span>Total tokens: {formatNumber(numeric(measured.total_tokens))}</span>
                    </div>
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-sm font-semibold">Per-case results</p>
                  {run.results.length === 0 ? (
                    <p className="rounded-lg border border-border px-4 py-6 text-center text-xs text-muted-foreground">No per-case results were recorded.</p>
                  ) : (
                    <div className="space-y-3">
                      {run.results.map((result, index) => {
                        const rm = result.measured_metrics ?? {};
                        const jm = result.judge_metrics ?? {};
                        return (
                          <div key={result.id} className="rounded-xl border border-border bg-card p-4">
                            <div className="flex items-start gap-3">
                              <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-secondary text-[11px] font-semibold text-muted-foreground">
                                {index + 1}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium">{result.question}</p>
                                {result.error ? (
                                  <p className="mt-2 rounded-md border border-destructive/25 bg-destructive/8 px-2.5 py-2 text-xs text-destructive">
                                    Case failed: {result.error}
                                  </p>
                                ) : (
                                  <>
                                    <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                                      <div className="rounded-lg bg-emerald-500/6 p-2.5">
                                        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Generated answer</p>
                                        <p className="whitespace-pre-wrap leading-relaxed text-foreground/90">{result.generated_answer || "—"}</p>
                                      </div>
                                      <div className="rounded-lg bg-secondary/50 p-2.5">
                                        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Expected answer</p>
                                        <p className="whitespace-pre-wrap leading-relaxed text-muted-foreground">{result.expected_answer}</p>
                                      </div>
                                    </div>
                                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                                      <Badge variant="outline">Hit {formatPercent(numeric(rm.retrieval_hit_rate))}</Badge>
                                      <Badge variant="outline">Precision {formatPercent(numeric(rm.context_precision))}</Badge>
                                      <Badge variant="outline">Recall {formatPercent(numeric(rm.context_recall))}</Badge>
                                      <Badge variant="outline">Overlap {formatPercent(numeric(rm.lexical_answer_overlap))}</Badge>
                                      <Badge variant="outline">Retrieval {formatLatency(result.retrieval_latency_ms)}</Badge>
                                      <Badge variant="outline">Response {formatLatency(result.response_latency_ms)}</Badge>
                                      <Badge variant="default">Judge faithfulness {jm.faithfulness !== null && jm.faithfulness !== undefined ? formatPercent(numeric(jm.faithfulness), 1) : "—"}</Badge>
                                      <Badge variant="default">Judge relevance {jm.answer_relevance !== null && jm.answer_relevance !== undefined ? formatPercent(numeric(jm.answer_relevance), 1) : "—"}</Badge>
                                    </div>
                                    {result.judge_error && (
                                      <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">Judge error: {result.judge_error}</p>
                                    )}
                                    {result.contexts.length > 0 && (
                                      <details className="group mt-2.5 rounded-lg border border-border bg-secondary/20">
                                        <summary className="cursor-pointer select-none px-3 py-2 text-[11px] font-medium text-muted-foreground hover:text-foreground">
                                          Retrieved contexts ({result.contexts.length}) · citations ({result.citations.length})
                                        </summary>
                                        <div className="space-y-2 border-t border-border p-3">
                                          {result.contexts.map((context, contextIndex) => (
                                            <div key={context.chunk_id} className="rounded-md border border-border bg-card p-2.5 text-[11px]">
                                              <p className="mb-1 flex flex-wrap items-center gap-1.5 font-medium">
                                                <span className="text-muted-foreground">#{contextIndex + 1}</span>
                                                {context.file_name}
                                                {context.page_number !== null && <Badge variant="secondary">Page {context.page_number}</Badge>}
                                                <Badge variant="outline">score {formatPercent(context.score)}</Badge>
                                              </p>
                                              <p className="leading-relaxed text-muted-foreground">{context.content}</p>
                                            </div>
                                          ))}
                                        </div>
                                      </details>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-secondary/30 px-4 py-8 text-sm text-muted-foreground">
                <span className="size-4 animate-spin rounded-full border-2 border-border border-t-primary" />
                {run.status === "pending" ? "This run is queued. Results will appear when it starts." : "This run is in progress. Close this panel and refresh in a moment."}
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
