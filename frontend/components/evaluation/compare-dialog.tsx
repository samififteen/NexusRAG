"use client";

import { Bar, BarChart, CartesianGrid, Legend as RechartsLegend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatLatency, formatPercent } from "@/lib/utils";
import type { EvaluationRunDetail } from "@/types";

const COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

interface MetricRow {
  label: string;
  group: "Measured" | "LLM judge";
  pick: (run: EvaluationRunDetail) => number | null;
  format: (value: number | null) => string;
  higherIsBetter?: boolean;
}

const METRICS: MetricRow[] = [
  { label: "Retrieval hit rate", group: "Measured", pick: (run) => num(run.measured_metrics?.retrieval_hit_rate), format: (value) => formatPercent(value), higherIsBetter: true },
  { label: "Context precision", group: "Measured", pick: (run) => num(run.measured_metrics?.context_precision), format: (value) => formatPercent(value), higherIsBetter: true },
  { label: "Context recall", group: "Measured", pick: (run) => num(run.measured_metrics?.context_recall), format: (value) => formatPercent(value), higherIsBetter: true },
  { label: "Lexical answer overlap", group: "Measured", pick: (run) => num(run.measured_metrics?.lexical_answer_overlap), format: (value) => formatPercent(value), higherIsBetter: true },
  { label: "Avg retrieval latency", group: "Measured", pick: (run) => num(run.measured_metrics?.retrieval_latency_ms), format: (value) => formatLatency(value), higherIsBetter: false },
  { label: "Avg response latency", group: "Measured", pick: (run) => num(run.measured_metrics?.response_latency_ms), format: (value) => formatLatency(value), higherIsBetter: false },
  { label: "Faithfulness", group: "LLM judge", pick: (run) => num(run.judge_metrics?.faithfulness), format: (value) => formatPercent(value, 1), higherIsBetter: true },
  { label: "Answer relevance", group: "LLM judge", pick: (run) => num(run.judge_metrics?.answer_relevance), format: (value) => formatPercent(value, 1), higherIsBetter: true },
];

const CHART_METRICS: Array<{ label: string; key: string; pick: (run: EvaluationRunDetail) => number | null; group: "Measured" | "LLM judge" }> = [
  { label: "Hit rate", key: "hit", pick: (run) => num(run.measured_metrics?.retrieval_hit_rate), group: "Measured" },
  { label: "Context recall", key: "recall", pick: (run) => num(run.measured_metrics?.context_recall), group: "Measured" },
  { label: "Context precision", key: "precision", pick: (run) => num(run.measured_metrics?.context_precision), group: "Measured" },
  { label: "Faithfulness", key: "faithfulness", pick: (run) => num(run.judge_metrics?.faithfulness), group: "LLM judge" },
  { label: "Answer relevance", key: "relevance", pick: (run) => num(run.judge_metrics?.answer_relevance), group: "LLM judge" },
];

export function CompareDialog({
  open,
  onOpenChange,
  runs,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  runs: EvaluationRunDetail[];
}) {
  const chartData = CHART_METRICS.map((metric) => {
    const row: Record<string, string | number | null> = { metric: metric.label };
    runs.forEach((run, index) => {
      const value = metric.pick(run);
      row[`Run ${index + 1}`] = value === null ? null : Math.round(value * 1000) / 10;
    });
    return row;
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>Compare evaluation runs</DialogTitle>
          <DialogDescription>
            Compare retrieval configuration and metrics side by side. Measured metrics and model-generated judge scores are kept separate.
          </DialogDescription>
        </DialogHeader>

        {runs.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Select at least two completed runs to compare.</p>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap gap-2">
              {runs.map((run, index) => (
                <div key={run.id} className="flex items-center gap-2 rounded-lg border border-border bg-secondary/30 px-3 py-2 text-xs">
                  <span className="size-2.5 rounded-sm" style={{ background: COLORS[index % COLORS.length] }} />
                  <span className="font-medium">Run {index + 1}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">{run.id.slice(0, 8)}</span>
                  <span className="text-muted-foreground">· {run.dataset_name}</span>
                  <Badge variant="outline" className="text-[10px]">
                    top {run.config?.top_k}, {run.config?.use_hybrid === false ? "vector" : "hybrid"}, rerank {run.config?.rerank ? "on" : "off"}, judge {run.config?.llm_judge === false ? "off" : "on"}
                  </Badge>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[620px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-secondary/40 text-[11px] uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">Metric</th>
                    <th className="px-4 py-2.5 font-medium">Source</th>
                    {runs.map((run, index) => (
                      <th key={run.id} className="px-4 py-2.5 font-medium">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="size-2 rounded-sm" style={{ background: COLORS[index % COLORS.length] }} />
                          Run {index + 1}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {METRICS.map((metric) => {
                    const values = runs.map((run) => metric.pick(run));
                    const valid = values.filter((value): value is number => value !== null);
                    const best = valid.length > 1 ? (metric.higherIsBetter === false ? Math.min(...valid) : Math.max(...valid)) : null;
                    return (
                      <tr key={metric.label} className="border-b border-border/70 last:border-0">
                        <td className="px-4 py-2.5 font-medium">{metric.label}</td>
                        <td className="px-4 py-2.5">
                          <Badge variant={metric.group === "Measured" ? "secondary" : "default"} className="text-[10px]">
                            {metric.group === "Measured" ? "Measured" : "Model-generated"}
                          </Badge>
                        </td>
                        {values.map((value, index) => (
                          <td key={index} className="px-4 py-2.5">
                            <span className={value !== null && best !== null && value === best ? "font-semibold text-emerald-700 dark:text-emerald-300" : ""}>
                              {metric.format(value)}
                            </span>
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold">Headline metrics (%)</p>
              <div className="h-[260px] w-full rounded-xl border border-border bg-card p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                    <XAxis dataKey="metric" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                    <Tooltip
                      cursor={{ fill: "hsl(var(--secondary))", opacity: 0.4 }}
                      contentStyle={{ background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 10, fontSize: 12, color: "hsl(var(--popover-foreground))" }}
                    />
                    <RechartsLegend wrapperStyle={{ fontSize: 11 }} />
                    {runs.map((run, index) => (
                      <Bar key={run.id} dataKey={`Run ${index + 1}`} fill={COLORS[index % COLORS.length]} radius={[4, 4, 0, 0]} maxBarSize={26} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Faithfulness and answer relevance are model-generated judge scores. Hit rate, context recall and context precision are deterministic measured metrics.
              </p>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
