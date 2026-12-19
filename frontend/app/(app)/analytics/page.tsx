"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  BarChart3,
  Coins,
  FileText,
  Gauge,
  MessageSquare,
  RefreshCw,
  Timer,
  TriangleAlert,
} from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { errorMessage, formatLatency, formatNumber, shortDate } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-context";
import type { AnalyticsResponse } from "@/types";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const PRESETS = [
  { id: "7d", label: "7 days", days: 7 },
  { id: "30d", label: "30 days", days: 30 },
  { id: "90d", label: "90 days", days: 90 },
] as const;

function utcDate(daysBack: number): string {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  date.setUTCDate(date.getUTCDate() - daysBack);
  return date.toISOString().slice(0, 10);
}

function KpiCard({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof Activity;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">{label}</p>
          <Icon className="size-4 shrink-0 text-muted-foreground/60" />
        </div>
        <p className="mt-3 truncate font-display text-[28px] leading-none tracking-[-0.02em] tabular-nums">{value}</p>
        {hint && <p className="mt-2 truncate text-[11px] text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
      <p className="mb-1 font-medium text-popover-foreground">{typeof label === "string" ? shortDate(label) : label}</p>
      {payload.map((item: any) => (
        <p key={`${item.dataKey}-${item.name}`} className="flex items-center gap-2 py-0.5 text-muted-foreground">
          <span className="size-2 rounded-sm" style={{ background: item.color || item.stroke }} />
          <span>{item.name}:</span>
          <span className="font-medium text-popover-foreground">
            {formatNumber(typeof item.value === "number" ? Math.round(item.value * 100) / 100 : Number(item.value ?? 0))}
            {String(item.name).toLowerCase().includes("latency") ? " ms" : ""}
          </span>
        </p>
      ))}
    </div>
  );
}

function Legend({ items }: { items: Array<{ label: string; color: string }> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-sm" style={{ background: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

function ChartShell({
  title,
  description,
  legend,
  empty,
  children,
  className,
}: {
  title: string;
  description: string;
  legend?: Array<{ label: string; color: string }>;
  empty?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader className="flex-col gap-2 pb-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle className="font-display text-[21px] font-normal leading-none tracking-[-0.01em]">{title}</CardTitle>
          <CardDescription className="text-xs">{description}</CardDescription>
        </div>
        {legend && <Legend items={legend} />}
      </CardHeader>
      <CardContent>
        <div className="relative">
          {children}
          {empty && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="rounded-lg border border-border bg-card/90 px-3 py-1.5 text-xs text-muted-foreground shadow-sm">No activity in this period</span>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default function AnalyticsPage() {
  const { currentWorkspace, loading: workspaceLoading } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? null;

  const [preset, setPreset] = useState<string>("30d");
  const [startDate, setStartDate] = useState(() => utcDate(29));
  const [endDate, setEndDate] = useState(() => utcDate(0));
  const [draftStart, setDraftStart] = useState(() => utcDate(29));
  const [draftEnd, setDraftEnd] = useState(() => utcDate(0));
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const applyPreset = (id: string, days: number) => {
    const end = utcDate(0);
    const start = utcDate(days - 1);
    setPreset(id);
    setStartDate(start);
    setEndDate(end);
    setDraftStart(start);
    setDraftEnd(end);
  };

  const applyCustom = () => {
    if (!draftStart || !draftEnd) {
      setError("Choose both a start date and an end date.");
      return;
    }
    if (draftStart > draftEnd) {
      setError("The start date must be on or before the end date.");
      return;
    }
    setError(null);
    setPreset("custom");
    setStartDate(draftStart);
    setEndDate(draftEnd);
  };

  const load = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch<AnalyticsResponse>(
        `/analytics?workspace_id=${workspaceId}&start_date=${startDate}&end_date=${endDate}`,
      );
      setData(response);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, startDate, endDate]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setData(null);
  }, [workspaceId]);

  const hasAnyActivity = useMemo(() => {
    if (!data) return false;
    return data.daily.some((day) => day.queries || day.searches || day.uploaded || day.processed || day.failed);
  }, [data]);

  if (workspaceLoading) return <PageSkeleton />;
  if (!currentWorkspace) {
    return (
      <div className="page-container">
        <EmptyState icon={BarChart3} title="No workspace yet" description="Create a workspace from the sidebar to view analytics." />
      </div>
    );
  }
  if (loading && !data) return <PageSkeleton />;
  if (error && !data) {
    return (
      <div className="page-container space-y-4">
        <PageHeader title="Analytics" description="Usage, latency, token and ingestion metrics from real workspace requests." />
        <ErrorState message={error} onRetry={() => void load()} />
      </div>
    );
  }
  if (!data) return <PageSkeleton />;

  const { totals } = data;
  const totalTokens = data.tokens.reduce((sum, point) => sum + point.total_tokens, 0);
  const maxModelRequests = Math.max(1, ...data.model_usage.map((model) => model.requests));
  const latencyData = data.latency.map((point) => ({
    ...point,
    retrieval_latency_ms: point.retrieval_latency_ms === null ? null : Math.round(point.retrieval_latency_ms),
    response_latency_ms: point.response_latency_ms === null ? null : Math.round(point.response_latency_ms),
  }));

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="page-container space-y-6">
      <PageHeader
        title="Analytics"
        description={`Query volume, ingestion, latency, token usage and failures for ${currentWorkspace.name}. Every number is aggregated from backend records.`}
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} /> Refresh
          </Button>
        }
      />

      <Card>
        <CardContent className="flex flex-col gap-4 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-medium text-muted-foreground">Range</span>
            {PRESETS.map((item) => (
              <Button
                key={item.id}
                type="button"
                variant={preset === item.id ? "default" : "outline"}
                size="sm"
                className="h-8 text-xs"
                onClick={() => applyPreset(item.id, item.days)}
              >
                {item.label}
              </Button>
            ))}
          </div>
          <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-end">
            <div className="grid flex-1 gap-1.5 sm:max-w-[190px]">
              <Label htmlFor="start-date" className="text-xs text-muted-foreground">Start date</Label>
              <Input id="start-date" type="date" value={draftStart} max={draftEnd || undefined} onChange={(event) => setDraftStart(event.target.value)} />
            </div>
            <div className="grid flex-1 gap-1.5 sm:max-w-[190px]">
              <Label htmlFor="end-date" className="text-xs text-muted-foreground">End date</Label>
              <Input id="end-date" type="date" value={draftEnd} min={draftStart || undefined} onChange={(event) => setDraftEnd(event.target.value)} />
            </div>
            <Button type="button" variant="secondary" size="sm" className="h-9 sm:w-fit" onClick={applyCustom}>
              Apply custom range
            </Button>
            <p className="text-[11px] text-muted-foreground sm:ml-auto">
              Showing {data.start_date} → {data.end_date}
              {preset === "custom" ? " (custom)" : ""}
            </p>
          </div>
        </CardContent>
      </Card>

      {error && <ErrorState message={error} onRetry={() => void load()} />}

      {!hasAnyActivity && !loading && (
        <div className="flex items-start gap-2.5 rounded-xl border border-border bg-secondary/30 px-4 py-3 text-xs text-muted-foreground">
          <Activity className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>
            There are no queries, searches or document ingestions in this date range. Choose a wider range or start
            uploading documents and asking questions.
          </span>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <KpiCard icon={MessageSquare} label="Questions asked" value={formatNumber(totals.questions_asked)} hint={`${totals.search_queries} semantic searches`} />
        <KpiCard icon={FileText} label="Documents ingested" value={formatNumber(totals.documents)} hint={`${totals.processed_documents} completed`} />
        <KpiCard icon={Timer} label="Avg retrieval latency" value={formatLatency(totals.avg_retrieval_latency_ms)} hint="Retrieval across all queries" />
        <KpiCard icon={Gauge} label="Avg response latency" value={formatLatency(totals.avg_response_latency_ms)} hint="Generation across chat and API" />
        <KpiCard icon={Coins} label="Token consumption" value={formatNumber(totalTokens)} hint="Measured or estimated usage" />
        <KpiCard icon={TriangleAlert} label="Failed requests" value={formatNumber(data.failed_requests)} hint={`${data.model_usage.length} model${data.model_usage.length === 1 ? "" : "s"} used`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartShell
          title="Query volume"
          description="Daily questions and semantic searches in the selected range"
          legend={[
            { label: "Questions", color: "hsl(var(--chart-1))" },
            { label: "Searches", color: "hsl(var(--chart-2))" },
          ]}
          empty={!data.daily.some((day) => day.queries || day.searches)}
        >
          <div className="h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.daily} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} minTickGap={28} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                <Tooltip content={<ChartTooltip />} cursor={{ fill: "hsl(var(--secondary))", opacity: 0.45 }} />
                <Bar dataKey="queries" name="Questions" fill="hsl(var(--chart-1))" radius={[2, 2, 0, 0]} maxBarSize={18} />
                <Bar dataKey="searches" name="Searches" fill="hsl(var(--chart-2))" radius={[2, 2, 0, 0]} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartShell>

        <ChartShell
          title="Document ingestion"
          description="Uploads and processing outcomes per day"
          legend={[
            { label: "Uploaded", color: "hsl(var(--chart-1))" },
            { label: "Processed", color: "hsl(var(--chart-3))" },
            { label: "Failed", color: "hsl(var(--chart-5))" },
          ]}
          empty={!data.daily.some((day) => day.uploaded || day.processed || day.failed)}
        >
          <div className="h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.daily} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} minTickGap={28} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                <Tooltip content={<ChartTooltip />} cursor={{ stroke: "hsl(var(--border))" }} />
                <Area type="monotone" dataKey="uploaded" name="Uploaded" stroke="hsl(var(--chart-1))" strokeWidth={2} fill="hsl(var(--chart-1))" fillOpacity={0.12} />
                <Area type="monotone" dataKey="processed" name="Processed" stroke="hsl(var(--chart-3))" strokeWidth={2} fill="hsl(var(--chart-3))" fillOpacity={0.1} />
                <Area type="monotone" dataKey="failed" name="Failed" stroke="hsl(var(--chart-5))" strokeWidth={2} fill="transparent" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </ChartShell>

        <ChartShell
          title="Latency over time"
          description="Daily average retrieval and response latency (milliseconds)"
          legend={[
            { label: "Retrieval", color: "hsl(var(--chart-2))" },
            { label: "Response", color: "hsl(var(--chart-1))" },
          ]}
          empty={!data.latency.some((point) => point.retrieval_latency_ms !== null || point.response_latency_ms !== null)}
        >
          <div className="h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={latencyData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} minTickGap={28} />
                <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} tickFormatter={(value) => `${value}ms`} />
                <Tooltip content={<ChartTooltip />} />
                <Line type="monotone" dataKey="retrieval_latency_ms" name="Retrieval latency" stroke="hsl(var(--chart-2))" strokeWidth={2} dot={{ r: 2.5 }} connectNulls={false} />
                <Line type="monotone" dataKey="response_latency_ms" name="Response latency" stroke="hsl(var(--chart-1))" strokeWidth={2} dot={{ r: 2.5 }} connectNulls={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartShell>

        <ChartShell
          title="Token consumption"
          description="Prompt and completion tokens per day, stacked"
          legend={[
            { label: "Prompt tokens", color: "hsl(var(--chart-1))" },
            { label: "Completion tokens", color: "hsl(var(--chart-3))" },
          ]}
          empty={!data.tokens.some((point) => point.total_tokens > 0)}
        >
          <div className="h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.tokens} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} minTickGap={28} />
                <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                <Tooltip content={<ChartTooltip />} />
                <Area type="monotone" dataKey="prompt_tokens" name="Prompt tokens" stackId="1" stroke="hsl(var(--chart-1))" strokeWidth={2} fill="hsl(var(--chart-1))" fillOpacity={0.16} />
                <Area type="monotone" dataKey="completion_tokens" name="Completion tokens" stackId="1" stroke="hsl(var(--chart-3))" strokeWidth={2} fill="hsl(var(--chart-3))" fillOpacity={0.16} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </ChartShell>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Most frequently queried knowledge bases</CardTitle>
            <CardDescription className="text-xs">Questions and searches that referenced each knowledge base</CardDescription>
          </CardHeader>
          <CardContent>
            {data.top_knowledge_bases.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">No knowledge base has been queried in this range yet.</p>
            ) : (
              <div style={{ height: Math.max(160, data.top_knowledge_bases.length * 44 + 10) }} className="w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.top_knowledge_bases} layout="vertical" margin={{ top: 0, right: 24, left: 4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                    <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 11, fill: "hsl(var(--foreground))" }} tickLine={false} axisLine={false} />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: "hsl(var(--secondary))", opacity: 0.4 }} />
                    <Bar dataKey="queries" name="Queries" fill="hsl(var(--chart-1))" radius={[0, 2, 2, 0]} barSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Model usage</CardTitle>
            <CardDescription className="text-xs">Requests and tokens handled by each generation model</CardDescription>
          </CardHeader>
          <CardContent>
            {data.model_usage.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">No model calls were recorded in this date range.</p>
            ) : (
              <div className="space-y-4">
                {data.model_usage.map((model) => (
                  <div key={model.model}>
                    <div className="mb-1.5 flex items-baseline justify-between gap-3">
                      <span className="truncate font-mono text-xs font-medium">{model.model}</span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {model.requests} request{model.requests === 1 ? "" : "s"} · {formatNumber(model.total_tokens)} tokens
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-secondary">
                      <div className="h-full rounded-full bg-primary/80" style={{ width: `${Math.max(4, (model.requests / maxModelRequests) * 100)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-6 border-t border-border pt-4">
              <p className="mb-2 text-xs font-medium">Document statuses ingested in range</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(["completed", "failed", "processing", "pending"] as const).map((status) => (
                  <div key={status} className="rounded-lg border border-border bg-secondary/30 px-3 py-2">
                    <p className="text-[10px] capitalize text-muted-foreground">{status}</p>
                    <p className="text-base font-semibold">{data.ingestion_by_status[status] ?? 0}</p>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <ChartShell
        title="Failed requests"
        description="Failed chat, API and search requests per day"
        empty={!data.failed_by_day.some((point) => point.failures > 0)}
      >
        <div className="h-[160px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.failed_by_day} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
              <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} minTickGap={28} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
              <Tooltip content={<ChartTooltip />} cursor={{ fill: "hsl(var(--secondary))", opacity: 0.4 }} />
              <Bar dataKey="failures" name="Failed requests" fill="hsl(var(--chart-5))" radius={[2, 2, 0, 0]} maxBarSize={20} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </ChartShell>
    </motion.div>
  );
}
