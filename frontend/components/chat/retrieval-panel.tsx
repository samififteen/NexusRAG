"use client";

import { AlertTriangle, FileText, SlidersHorizontal } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { InspectorSource } from "@/components/chat/source-inspector-dialog";
import { formatLatency, formatNumber, formatPercent } from "@/lib/utils";
import type { RetrievalDetails, RetrievedSource } from "@/types";

function ScoreBar({ label, value, max = 1, display }: { label: string; value: number | null | undefined; max?: number; display?: string }) {
  if (value === null || value === undefined) return null;
  const percent = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="min-w-[74px]">
      <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <span>{label}</span>
        <span className="font-mono text-foreground/80">{display ?? formatPercent(value, 0)}</span>
      </div>
      <div className="h-1 w-full overflow-hidden rounded-[2px] bg-secondary">
        <div className="h-full rounded-[2px] bg-primary" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function RetrievalPanel({
  details,
  onInspect,
}: {
  details: RetrievalDetails;
  onInspect: (source: RetrievedSource) => void;
}) {
  const sources = details.sources ?? [];
  const statItems: Array<[string, string]> = [
    ["Strategy", details.strategy === "hybrid" ? "Hybrid (vector + BM25)" : "Vector only"],
    ["Top K", String(details.top_k)],
    ["Retrieved", `${details.retrieved_count} chunk${details.retrieved_count === 1 ? "" : "s"}`],
    ["Filtered", String(details.filtered_count)],
    ["Min similarity", formatPercent(details.similarity_threshold, 0)],
    ["Retrieval latency", formatLatency(details.retrieval_latency_ms)],
    ["Reranked", details.rerank_applied ? `Yes · ${details.rerank_model ?? "cross-encoder"}` : details.rerank_requested ? "Requested, not applied" : "No"],
  ];
  if (details.context_chunks !== undefined) statItems.push(["In prompt", `${details.context_chunks} chunk${details.context_chunks === 1 ? "" : "s"}`]);
  if (details.context_tokens !== undefined) statItems.push(["Context tokens", `~${formatNumber(details.context_tokens)}`]);

  return (
    <div className="rounded-xl border border-border bg-secondary/25 p-4">
      <div className="mb-3 flex items-center gap-2 text-xs font-semibold">
        <SlidersHorizontal className="size-3.5 text-primary" />
        Retrieval details
      </div>

      <dl className="grid gap-x-5 gap-y-2 text-[11px] sm:grid-cols-2 lg:grid-cols-3">
        {statItems.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 border-b border-border/60 py-1">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium text-foreground/90">{value}</dd>
          </div>
        ))}
      </dl>

      {details.warnings?.length > 0 && (
        <div className="mt-3 space-y-1">
          {details.warnings.map((warning, index) => (
            <p key={index} className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {warning}
            </p>
          ))}
        </div>
      )}

      {sources.length === 0 ? (
        <p className="mt-4 text-xs text-muted-foreground">No chunks were retrieved for this answer.</p>
      ) : (
        <div className="mt-4 space-y-2">
          <p className="text-[11px] font-medium text-muted-foreground">Retrieved chunks (highest relevance first)</p>
          {sources.map((source, index) => (
            <button
              key={source.chunk_id}
              type="button"
              onClick={() => onInspect(source)}
              className="flex w-full flex-col gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-card/80"
            >
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[4px] border border-border bg-card font-mono text-[10px] text-muted-foreground">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate text-xs font-medium">{source.file_name}</span>
                    {source.page_number !== null && <Badge variant="secondary" className="text-[10px]">Page {source.page_number}</Badge>}
                    {source.source_location && source.page_number === null && (
                      <Badge variant="secondary" className="text-[10px]">{source.source_location}</Badge>
                    )}
                    <Badge variant="outline" className="text-[10px]">Chunk #{source.chunk_index + 1}</Badge>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">{source.content}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pl-7">
                <ScoreBar label="Fused" value={source.score} />
                <ScoreBar label="Vector" value={source.vector_score} />
                {source.keyword_score !== null && (
                  <ScoreBar label="Keyword" value={source.keyword_score} max={Math.max(source.keyword_score, 1)} display={source.keyword_score.toFixed(2)} />
                )}
                {source.rerank_score !== null && (
                  <ScoreBar label="Rerank" value={source.score} display={source.rerank_score.toFixed(2)} />
                )}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function inspectorFromSource(source: RetrievedSource, index?: number, kbName?: string): InspectorSource {
  return {
    documentId: source.document_id,
    fileName: source.file_name,
    pageNumber: source.page_number,
    location: source.source_location,
    content: source.content,
    chunkIndex: source.chunk_index,
    score: source.score,
    index,
    kbName,
  };
}
