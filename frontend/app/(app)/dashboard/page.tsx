"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock3,
  Database,
  FileText,
  Gauge,
  MessageSquare,
  Plus,
  Search,
  Timer,
  Upload,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { FileTypeIcon } from "@/components/documents/file-icon";
import { DocumentStatusBadge } from "@/components/documents/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { formatDate, formatLatency, formatNumber, formatRelative, shortDate } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-context";
import type { DashboardOverview } from "@/types";

function StatCard({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof Database;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card className="transition-colors hover:border-foreground/20">
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
          <Icon className="size-4 shrink-0 text-muted-foreground/60" />
        </div>
        <p className="mt-3 truncate font-display text-[34px] leading-none tracking-[-0.02em] tabular-nums">{value}</p>
        {hint && <p className="mt-2.5 truncate text-[11px] text-muted-foreground">{hint}</p>}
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
        <p key={item.dataKey} className="flex items-center gap-2 py-0.5 text-muted-foreground">
          <span className="size-2 rounded-sm" style={{ background: item.color }} />
          <span className="capitalize">{String(item.name).replace(/_/g, " ")}:</span>
          <span className="font-medium text-popover-foreground">{formatNumber(Number(item.value ?? 0))}</span>
        </p>
      ))}
    </div>
  );
}

function ChartEmpty({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span className="rounded-lg border border-border bg-card/90 px-3 py-1.5 text-xs text-muted-foreground shadow-sm">
        No activity in this period yet
      </span>
    </div>
  );
}

function StepCard({ step, title, text }: { step: number; title: string; text: string }) {
  return (
    <div className="flex gap-4">
      <span className="pt-0.5 font-mono text-[11px] text-primary">{String(step).padStart(2, "0")}</span>
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}

function MiniSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-4">
        <CardTitle className="font-display text-[21px] font-normal leading-none tracking-[-0.01em]">{title}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export default function DashboardPage() {
  const { currentWorkspace, loading: workspaceLoading, error: workspaceError } = useWorkspace();
  const [data, setData] = useState<DashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!currentWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const overview = await apiFetch<DashboardOverview>(`/analytics/overview?workspace_id=${currentWorkspace.id}&days=30`);
      setData(overview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load dashboard data.");
    } finally {
      setLoading(false);
    }
  }, [currentWorkspace]);

  useEffect(() => {
    void load();
  }, [load]);

  if (workspaceLoading || (loading && !data)) return <PageSkeleton />;
  if (workspaceError) return <div className="page-container"><ErrorState message={workspaceError} onRetry={() => void load()} /></div>;
  if (!currentWorkspace) {
    return (
      <div className="page-container">
        <EmptyState icon={Database} title="No workspace yet" description="Create a workspace from the sidebar to start using NexusRAG." />
      </div>
    );
  }
  if (error && !data) return <div className="page-container"><ErrorState message={error} onRetry={() => void load()} /></div>;
  if (!data) return <PageSkeleton />;

  const { totals } = data;
  const isNew = totals.knowledge_bases === 0 && totals.documents === 0 && totals.questions_asked === 0;
  const hasDocActivity = data.document_activity.some((day) => day.uploaded || day.processed || day.failed);
  const hasQueryActivity = data.query_usage.some((day) => day.queries || day.searches);

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="page-container space-y-6">
      <PageHeader
        title="Overview"
        description={`How ${currentWorkspace.name} is using its knowledge. All metrics come from live workspace data.`}
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href="/search">
                <Search className="size-3.5" /> Search
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/chat">
                <MessageSquare className="size-3.5" /> Open chat
              </Link>
            </Button>
          </>
        }
      />

      {isNew && (
        <Card className="overflow-hidden">
          <div className="grid gap-8 p-6 sm:p-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-center">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-primary">Start here</p>
              <h2 className="mt-3 font-display text-[28px] leading-[1.1] tracking-[-0.015em] sm:text-[32px]">Build your first knowledge base</h2>
              <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">
                Upload your documents, let NexusRAG extract and index them, then ask questions and get answers with
                verifiable citations. Nothing is pre-filled — these charts will populate as you work.
              </p>
              <div className="mt-6 flex flex-wrap gap-2">
                <Button asChild>
                  <Link href="/knowledge-bases?new=1">
                    <Plus className="size-4" /> Create knowledge base
                  </Link>
                </Button>
                <Button variant="outline" asChild>
                  <Link href="/documents?upload=1">
                    <Upload className="size-4" /> Upload documents
                  </Link>
                </Button>
              </div>
            </div>
            <div className="space-y-5 border-t border-border pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
              <StepCard step={1} title="Create a knowledge base" text="Group related documents, such as HR policies or engineering handbooks." />
              <StepCard step={2} title="Upload documents" text="PDF, DOCX, PPTX, CSV, TXT and Markdown are extracted, chunked and embedded." />
              <StepCard step={3} title="Ask grounded questions" text="Chat answers cite exact sources. Search lets you explore passages directly." />
            </div>
          </div>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <StatCard icon={Database} label="Knowledge bases" value={formatNumber(totals.knowledge_bases)} hint={`${totals.search_queries} searches run`} />
        <StatCard icon={FileText} label="Documents" value={formatNumber(totals.documents)} hint={totals.pending_documents ? `${totals.pending_documents} pending or processing` : "All uploads in workspace"} />
        <StatCard icon={CheckCircle2} label="Processed" value={formatNumber(totals.processed_documents)} hint={totals.failed_documents ? `${totals.failed_documents} failed` : "Successfully indexed"} />
        <StatCard icon={MessageSquare} label="Questions asked" value={formatNumber(totals.questions_asked)} hint="Chat and API queries" />
        <StatCard icon={Timer} label="Avg retrieval latency" value={formatLatency(totals.avg_retrieval_latency_ms)} hint="Hybrid search stage" />
        <StatCard icon={Gauge} label="Avg response latency" value={formatLatency(totals.avg_response_latency_ms)} hint="Generation stage" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="font-display text-[21px] font-normal leading-none tracking-[-0.01em]">Document processing activity</CardTitle>
                <CardDescription className="pt-1 text-xs">Uploads and processing outcomes over the last 30 days</CardDescription>
              </div>
              <BarChart3 className="size-4 text-muted-foreground" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="relative h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.document_activity} margin={{ top: 10, right: 8, left: -22, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="2 4" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                  <Tooltip content={<ChartTooltip />} cursor={{ stroke: "hsl(var(--border))" }} />
                  <Area type="monotone" dataKey="uploaded" name="Uploaded" stroke="hsl(var(--chart-1))" strokeWidth={1.8} fill="hsl(var(--chart-1))" fillOpacity={0.12} />
                  <Area type="monotone" dataKey="processed" name="Processed" stroke="hsl(var(--chart-3))" strokeWidth={1.8} fill="hsl(var(--chart-3))" fillOpacity={0.08} />
                  <Area type="monotone" dataKey="failed" name="Failed" stroke="hsl(var(--chart-5))" strokeWidth={1.8} fill="transparent" />
                </AreaChart>
              </ResponsiveContainer>
              <ChartEmpty show={!hasDocActivity} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="font-display text-[21px] font-normal leading-none tracking-[-0.01em]">Query usage</CardTitle>
                <CardDescription className="pt-1 text-xs">Questions and semantic searches over the last 30 days</CardDescription>
              </div>
              <MessageSquare className="size-4 text-muted-foreground" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="relative h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.query_usage} margin={{ top: 10, right: 8, left: -22, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="2 4" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                  <Tooltip content={<ChartTooltip />} cursor={{ fill: "hsl(var(--secondary))", opacity: 0.45 }} />
                  <Bar dataKey="queries" name="Questions" fill="hsl(var(--chart-1))" radius={[2, 2, 0, 0]} maxBarSize={16} />
                  <Bar dataKey="searches" name="Searches" fill="hsl(var(--chart-2))" radius={[2, 2, 0, 0]} maxBarSize={16} />
                </BarChart>
              </ResponsiveContainer>
              <ChartEmpty show={!hasQueryActivity} />
            </div>
          </CardContent>
        </Card>
      </div>

      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-[22px] tracking-[-0.01em]">Recent knowledge bases</h2>
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" asChild>
            <Link href="/knowledge-bases">
              View all <ArrowRight className="size-3.5" />
            </Link>
          </Button>
        </div>
        {data.recent_knowledge_bases.length === 0 ? (
          <EmptyState
            icon={Database}
            title="No knowledge bases yet"
            description="Create a knowledge base to organize documents for retrieval and chat."
            className="py-8"
            action={
              <Button size="sm" asChild>
                <Link href="/knowledge-bases?new=1">
                  <Plus className="size-4" /> New knowledge base
                </Link>
              </Button>
            }
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {data.recent_knowledge_bases.map((kb) => (
              <Link
                key={kb.id}
                href={`/knowledge-bases/${kb.id}`}
                className="group flex flex-col rounded-xl border border-border bg-card p-4 shadow-soft transition-colors hover:border-primary/45"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    <Database className="size-3.5 text-primary" /> Knowledge base
                  </span>
                  <ArrowRight className="size-4 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                </div>
                <p className="mt-3 truncate font-display text-[22px] leading-[1.15] tracking-[-0.01em]">{kb.name}</p>
                <p className="mt-1.5 line-clamp-2 min-h-[2rem] text-xs leading-relaxed text-muted-foreground">
                  {kb.description || "No description"}
                </p>
                <p className="mt-4 border-t border-border/70 pt-3 text-[11px] text-muted-foreground">
                  {kb.document_count} document{kb.document_count === 1 ? "" : "s"} · updated {formatRelative(kb.updated_at)}
                </p>
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.25fr_1fr]">
        <MiniSection title="Recently uploaded documents">
          {data.recent_documents.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">No documents uploaded yet.</p>
          ) : (
            <ul className="divide-y divide-border/70">
              {data.recent_documents.map((doc) => (
                <li key={doc.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <FileTypeIcon ext={doc.file_name.split(".").pop() ?? ""} className="size-8" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={doc.file_name}>
                      {doc.file_name}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {doc.kb_name ?? "Knowledge base"} · {formatDate(doc.created_at)}
                    </p>
                  </div>
                  <DocumentStatusBadge status={doc.status} />
                </li>
              ))}
            </ul>
          )}
        </MiniSection>

        <MiniSection title="Recent activity">
          {data.recent_activity.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">Activity will appear here as you use NexusRAG.</p>
          ) : (
            <ol className="relative space-y-3.5 before:absolute before:bottom-1 before:left-[15px] before:top-1 before:w-px before:bg-border">
              {data.recent_activity.slice(0, 7).map((item) => (
                <li key={item.id} className="relative flex gap-3">
                  <span className="z-10 flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground">
                    {item.type === "knowledge_base" ? <Database className="size-3.5" /> : item.type === "document" ? <FileText className="size-3.5" /> : <MessageSquare className="size-3.5" />}
                  </span>
                  <div className="min-w-0 flex-1 pt-0.5">
                    <p className="truncate text-sm font-medium" title={item.title}>
                      {item.title}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Clock3 className="size-3" />
                      {formatRelative(item.created_at)}
                      {item.description ? ` · ${item.description}` : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </MiniSection>
      </div>
    </motion.div>
  );
}
