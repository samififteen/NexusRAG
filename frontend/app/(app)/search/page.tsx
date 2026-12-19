"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  FileText,
  Info,
  Layers,
  Search,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";

import { FileTypeIcon } from "@/components/documents/file-icon";
import { SourceInspectorDialog, type InspectorSource } from "@/components/chat/source-inspector-dialog";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox, Popover, PopoverContent, PopoverTrigger, Switch } from "@/components/ui/controls";
import { Input, Skeleton } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiFetch, openSourceFile } from "@/lib/api";
import { errorMessage, formatLatency, formatPercent } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-context";
import type { DocumentItem, KnowledgeBase, SearchResponse, SearchResult } from "@/types";

function HighlightedText({ text, query }: { text: string; query: string }) {
  const terms = useMemo(
    () =>
      Array.from(
        new Set(
          (query.match(/[A-Za-z0-9][A-Za-z0-9_'\-]*/g) ?? [])
            .filter((term) => term.length >= 3)
            .map((term) => term.toLowerCase()),
        ),
      ).sort((a, b) => b.length - a.length),
    [query],
  );
  if (!terms.length) return <>{text}</>;
  const pattern = new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, index) =>
        terms.includes(part.toLowerCase()) ? (
          <mark key={index} className="rounded bg-primary/20 px-0.5 font-medium text-foreground">
            {part}
          </mark>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

function ScoreChip({ label, value, max = 1, display }: { label: string; value: number | null | undefined; max?: number; display?: string }) {
  if (value === null || value === undefined) return null;
  const width = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="w-[92px]">
      <div className="mb-1 flex items-center justify-between text-[10px] text-muted-foreground">
        <span>{label}</span>
        <span className="font-mono text-foreground/80">{display ?? formatPercent(value, 0)}</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-secondary">
        <div className="h-full rounded-full bg-primary/80" style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

function ResultCard({
  result,
  rank,
  query,
  onInspect,
}: {
  result: SearchResult;
  rank: number;
  query: string;
  onInspect: (source: SearchResult) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  const onOpen = async () => {
    try {
      await openSourceFile(result.document_id, result.file_name);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <Card className="overflow-hidden transition-colors hover:border-primary/30">
      <CardContent className="p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-secondary text-xs font-semibold text-muted-foreground">
            {rank}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <FileTypeIcon ext={result.file_name.split(".").pop() ?? ""} className="size-7" />
                  <h3 className="truncate text-sm font-semibold" title={result.file_name}>
                    {result.file_name}
                  </h3>
                  {result.kb_name && <Badge variant="secondary">{result.kb_name}</Badge>}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-0 sm:pl-9">
                  {result.page_number !== null && <Badge variant="outline">Page {result.page_number}</Badge>}
                  {result.source_location && result.page_number === null && <Badge variant="outline">{result.source_location}</Badge>}
                  <Badge variant="outline">Chunk #{result.chunk_index + 1}</Badge>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 sm:justify-end">
                <ScoreChip label="Fused" value={result.score} />
                <ScoreChip label="Vector" value={result.vector_score} />
                {result.keyword_score !== null && (
                  <ScoreChip label="Keyword" value={result.keyword_score} max={Math.max(result.keyword_score, 1)} display={result.keyword_score.toFixed(2)} />
                )}
                {result.rerank_score !== null && <ScoreChip label="Rerank" value={result.score} display={result.rerank_score.toFixed(2)} />}
              </div>
            </div>

            <div className="mt-3 rounded-lg border border-border bg-secondary/30 px-3.5 py-3">
              <p className="text-sm leading-relaxed text-foreground/90">
                <HighlightedText text={expanded ? result.content : result.snippet} query={query} />
              </p>
            </div>

            {result.highlights.length > 0 && !expanded && (
              <div className="mt-2.5 space-y-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Matching passages</p>
                {result.highlights.slice(0, 3).map((passage, index) => (
                  <p key={index} className="border-l-2 border-primary/35 pl-2.5 text-xs leading-relaxed text-muted-foreground">
                    <HighlightedText text={passage} query={query} />
                  </p>
                ))}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-[11px] text-muted-foreground" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
                {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                {expanded ? "Show excerpt" : "Show full passage"}
              </Button>
              <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-[11px] text-muted-foreground" onClick={() => onInspect(result)}>
                <Info className="size-3.5" /> Inspect passage
              </Button>
              <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-[11px] text-muted-foreground" onClick={() => void onOpen()}>
                <ExternalLink className="size-3.5" /> Open original
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function SearchPage() {
  const { currentWorkspace, loading: workspaceLoading } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? null;

  const [kbs, setKbs] = useState<KnowledgeBase[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [selectedKbIds, setSelectedKbIds] = useState<string[]>([]);
  const [documentFilter, setDocumentFilter] = useState("all");
  const [hybrid, setHybrid] = useState(true);
  const [rerank, setRerank] = useState(false);
  const [topK, setTopK] = useState("10");
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [kbPopoverOpen, setKbPopoverOpen] = useState(false);
  const [inspector, setInspector] = useState<InspectorSource | null>(null);

  const autoRunRef = useRef(false);
  const urlQueryRef = useRef<string | null>(null);

  useEffect(() => {
    urlQueryRef.current = new URLSearchParams(window.location.search).get("q");
  }, []);

  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    setMetaLoading(true);
    setMetaError(null);
    setResult(null);
    setSearchError(null);
    setSubmittedQuery("");
    setQuery("");
    setDocumentFilter("all");
    autoRunRef.current = false;
    Promise.all([
      apiFetch<KnowledgeBase[]>(`/knowledge-bases?workspace_id=${workspaceId}`),
      apiFetch<DocumentItem[]>(`/documents?workspace_id=${workspaceId}`),
    ])
      .then(([kbList, docs]) => {
        if (cancelled) return;
        setKbs(kbList);
        setDocuments(docs);
        setSelectedKbIds(kbList.map((kb) => kb.id));
      })
      .catch((error) => {
        if (!cancelled) setMetaError(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setMetaLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  const filteredDocuments = useMemo(
    () => documents.filter((doc) => selectedKbIds.includes(doc.kb_id)),
    [documents, selectedKbIds],
  );

  useEffect(() => {
    if (documentFilter !== "all" && !filteredDocuments.some((doc) => doc.id === documentFilter)) {
      setDocumentFilter("all");
    }
  }, [filteredDocuments, documentFilter]);

  const executeSearch = useCallback(
    async (searchQuery: string, kbIdsOverride?: string[], documentOverride?: string) => {
      if (!workspaceId) return;
      const trimmed = searchQuery.trim();
      if (!trimmed) {
        toast.error("Enter a question or keywords to search for.");
        return;
      }
      const kbIds = kbIdsOverride ?? selectedKbIds;
      if (kbIds.length === 0) {
        toast.error("Select at least one knowledge base to search.");
        setKbPopoverOpen(true);
        return;
      }
      const docFilter = documentOverride ?? documentFilter;
      setSearching(true);
      setSearchError(null);
      setSubmittedQuery(trimmed);
      try {
        const response = await apiFetch<SearchResponse>("/search", {
          method: "POST",
          body: {
            workspace_id: workspaceId,
            query: trimmed,
            kb_ids: kbIds,
            document_ids: docFilter !== "all" ? [docFilter] : [],
            top_k: Number(topK),
            use_hybrid: hybrid,
            rerank,
          },
        });
        setResult(response);
        try {
          window.history.replaceState({}, "", `/search?q=${encodeURIComponent(trimmed)}`);
        } catch {
          // URL update is optional.
        }
      } catch (error) {
        setSearchError(errorMessage(error));
        setResult(null);
      } finally {
        setSearching(false);
      }
    },
    [workspaceId, selectedKbIds, documentFilter, topK, hybrid, rerank],
  );

  /* Run a query passed from the top bar search once workspace data is ready. */
  useEffect(() => {
    if (autoRunRef.current || metaLoading || !workspaceId) return;
    const initialQuery = urlQueryRef.current?.trim();
    if (initialQuery && selectedKbIds.length > 0) {
      autoRunRef.current = true;
      setQuery(initialQuery);
      void executeSearch(initialQuery, selectedKbIds, "all");
    }
  }, [metaLoading, workspaceId, selectedKbIds, executeSearch]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void executeSearch(query);
  };

  const toggleKb = (kbId: string) => {
    setSelectedKbIds((current) => (current.includes(kbId) ? current.filter((id) => id !== kbId) : [...current, kbId]));
  };

  const allSelected = kbs.length > 0 && selectedKbIds.length === kbs.length;
  const kbButtonLabel = allSelected
    ? "All knowledge bases"
    : selectedKbIds.length === 0
      ? "Select knowledge bases"
      : selectedKbIds.length === 1
        ? kbs.find((kb) => kb.id === selectedKbIds[0])?.name ?? "1 knowledge base"
        : `${selectedKbIds.length} knowledge bases`;

  if (workspaceLoading || (metaLoading && !kbs.length && !metaError)) {
    return (
      <div className="page-container space-y-6">
        <div className="h-8 w-44 animate-pulse rounded-lg bg-muted" />
        <div className="h-36 animate-pulse rounded-xl border border-border bg-card" />
        <div className="h-44 animate-pulse rounded-xl border border-border bg-card" />
      </div>
    );
  }
  if (!currentWorkspace) {
    return (
      <div className="page-container">
        <EmptyState icon={Database} title="No workspace yet" description="Create a workspace from the sidebar to start searching." />
      </div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="page-container space-y-6">
      <PageHeader
        title="Semantic Search"
        description="Explore your knowledge base without starting a chat. Hybrid search combines vector similarity with BM25 keyword ranking, and optional reranking refines the top passages."
      />

      {metaError ? (
        <ErrorState message={metaError} />
      ) : kbs.length === 0 ? (
        <EmptyState
          icon={Database}
          title="No knowledge bases to search"
          description="Create a knowledge base and upload a few documents. Semantic search will then find the most relevant passages for any question."
          action={
            <Button asChild>
              <Link href="/knowledge-bases?new=1">New knowledge base</Link>
            </Button>
          }
        />
      ) : (
        <>
          <Card>
            <CardContent className="space-y-4 p-4 sm:p-5">
              <form onSubmit={onSubmit} className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Ask a natural-language question or enter keywords…"
                    className="h-11 pl-10 pr-3 text-sm"
                    maxLength={2000}
                    aria-label="Search query"
                  />
                </div>
                <Button type="submit" size="lg" disabled={searching || !query.trim() || selectedKbIds.length === 0} className="h-11 shrink-0">
                  {searching ? (
                    <>
                      <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> Searching…
                    </>
                  ) : (
                    <>
                      <Search className="size-4" /> Search
                    </>
                  )}
                </Button>
              </form>

              <div className="flex flex-col gap-3 border-t border-border pt-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Popover open={kbPopoverOpen} onOpenChange={setKbPopoverOpen}>
                    <PopoverTrigger asChild>
                      <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
                        <Layers className="size-3.5 shrink-0" />
                        <span className="max-w-[180px] truncate">{kbButtonLabel}</span>
                        <ChevronDown className="size-3.5 opacity-60" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-80 p-0">
                      <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
                        <p className="text-xs font-semibold">Filter by knowledge base</p>
                        <div className="flex items-center gap-2.5 text-[11px]">
                          <button type="button" className="font-medium text-primary hover:underline" onClick={() => setSelectedKbIds(kbs.map((kb) => kb.id))}>
                            Select all
                          </button>
                          <button type="button" className="text-muted-foreground hover:underline" onClick={() => setSelectedKbIds([])}>
                            Clear
                          </button>
                        </div>
                      </div>
                      <div className="max-h-64 overflow-y-auto p-1.5">
                        {kbs.map((kb) => (
                          <label key={kb.id} className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 hover:bg-secondary/60">
                            <Checkbox checked={selectedKbIds.includes(kb.id)} onCheckedChange={() => toggleKb(kb.id)} className="mt-0.5" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium">{kb.name}</span>
                              <span className="block text-[10px] text-muted-foreground">{kb.completed_document_count} processed documents</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </PopoverContent>
                  </Popover>

                  <Select value={documentFilter} onValueChange={setDocumentFilter}>
                    <SelectTrigger className="h-8 w-[190px] text-xs" aria-label="Filter by document">
                      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All documents</SelectItem>
                      {filteredDocuments.map((doc) => (
                        <SelectItem key={doc.id} value={doc.id}>
                          {doc.file_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Select value={topK} onValueChange={setTopK}>
                    <SelectTrigger className="h-8 w-[112px] text-xs" aria-label="Number of results">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["5", "10", "15", "20"].map((value) => (
                        <SelectItem key={value} value={value}>
                          Top {value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs">
                    <Switch checked={hybrid} onCheckedChange={setHybrid} aria-label="Hybrid search" />
                    <span>
                      <span className="font-medium">Hybrid search</span>
                      <span className="ml-1 text-[10px] text-muted-foreground">vector + keyword</span>
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs">
                    <Switch checked={rerank} onCheckedChange={setRerank} aria-label="Cross-encoder reranking" />
                    <span>
                      <span className="font-medium">Rerank</span>
                      <span className="ml-1 text-[10px] text-muted-foreground">cross-encoder</span>
                    </span>
                  </label>
                </div>
              </div>

              {selectedKbIds.length === 0 && (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/8 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  Select at least one knowledge base to run a search.
                </p>
              )}
            </CardContent>
          </Card>

          {searching && (
            <div className="space-y-3">
              {[0, 1, 2].map((item) => (
                <div key={item} className="rounded-xl border border-border bg-card p-5">
                  <div className="flex items-start gap-3">
                    <Skeleton className="size-7 shrink-0" />
                    <div className="flex-1 space-y-3">
                      <Skeleton className="h-4 w-52" />
                      <Skeleton className="h-16 w-full" />
                      <Skeleton className="h-3 w-64" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {!searching && searchError && <ErrorState message={searchError} onRetry={() => void executeSearch(submittedQuery)} />}

          {!searching && !searchError && result && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium text-foreground">
                    {result.results.length} passage{result.results.length === 1 ? "" : "s"}
                  </span>
                  <span>for &ldquo;{result.query}&rdquo;</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <SlidersHorizontal className="size-3" />
                    {result.metadata.strategy === "hybrid" ? "Hybrid retrieval" : "Vector retrieval"}
                  </span>
                  <span>·</span>
                  <span>{formatLatency(result.metadata.retrieval_latency_ms)}</span>
                  {result.metadata.rerank_applied && <Badge variant="info">Reranked</Badge>}
                  {result.metadata.filtered_count > 0 && <span>· {result.metadata.filtered_count} below threshold</span>}
                </div>
                {result.metadata.warnings.length > 0 && (
                  <span className="text-amber-700 dark:text-amber-300">{result.metadata.warnings[0]}</span>
                )}
              </div>

              {result.results.length === 0 ? (
                <EmptyState
                  icon={Search}
                  title="No matching passages"
                  description={`Nothing in the selected knowledge bases scored above the similarity threshold for "${result.query}". Try broader wording, enable hybrid search, select more knowledge bases, or lower the threshold in the backend configuration.`}
                  action={
                    <Button
                      variant="outline"
                      onClick={() => {
                        if (!hybrid) setHybrid(true);
                        void executeSearch(result.query, selectedKbIds, documentFilter);
                      }}
                    >
                      <Sparkles className="size-4" /> Retry with hybrid search
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-3">
                  {result.results.map((item, index) => (
                    <ResultCard
                      key={item.chunk_id}
                      result={item}
                      rank={index + 1}
                      query={result.query}
                      onInspect={(source) =>
                        setInspector({
                          documentId: source.document_id,
                          fileName: source.file_name,
                          pageNumber: source.page_number,
                          location: source.source_location,
                          content: source.content,
                          chunkIndex: source.chunk_index,
                          score: source.score,
                          index: index + 1,
                          kbName: source.kb_name ?? undefined,
                        })
                      }
                    />
                  ))}
                </div>
              )}
            </>
          )}

          {!searching && !searchError && !result && (
            <Card className="border-dashed bg-card/40">
              <CardContent className="flex flex-col items-center px-6 py-12 text-center">
                <span className="mb-4 flex size-11 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground">
                  <Search className="size-[18px]" />
                </span>
                <h3 className="font-display text-[24px] leading-tight tracking-[-0.01em]">Search your documents directly</h3>
                <p className="mt-1.5 max-w-lg text-sm leading-relaxed text-muted-foreground">
                  Enter a question or keywords above. You will see every retrieved passage with its relevance score,
                  highlighted matches and a link to the original document.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-[11px] text-muted-foreground">
                  <span className="rounded-md border border-border bg-card px-2 py-1">Vector similarity</span>
                  <span className="rounded-md border border-border bg-card px-2 py-1">BM25 keywords</span>
                  <span className="rounded-md border border-border bg-card px-2 py-1">Reciprocal rank fusion</span>
                  <span className="rounded-md border border-border bg-card px-2 py-1">Optional cross-encoder rerank</span>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}

      <SourceInspectorDialog source={inspector} onClose={() => setInspector(null)} />
    </motion.div>
  );
}
