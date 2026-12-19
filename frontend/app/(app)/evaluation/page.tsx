"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  Beaker,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  FlaskConical,
  GitCompareArrows,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { CompareDialog } from "@/components/evaluation/compare-dialog";
import { RunDetailDialog } from "@/components/evaluation/run-detail-dialog";
import { PageHeader } from "@/components/layout/page-header";
import { ConfirmDialog } from "@/components/shared/dialogs";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox, Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Skeleton, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiFetch, downloadApiFile } from "@/lib/api";
import { cn, errorMessage, formatDate, formatPercent, truncateText } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-context";
import type {
  DocumentItem,
  EvaluationCase,
  EvaluationDataset,
  EvaluationRun,
  EvaluationRunDetail,
  KnowledgeBase,
} from "@/types";

function RunStatusBadge({ status }: { status: string }) {
  const meta: Record<string, { label: string; className: string }> = {
    pending: { label: "Pending", className: "border-slate-500/30 bg-slate-500/10 text-slate-500 dark:text-slate-300" },
    running: { label: "Running", className: "border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-300" },
    completed: { label: "Completed", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
    failed: { label: "Failed", className: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300" },
  };
  const style = meta[status] ?? { label: status, className: "border-border bg-secondary text-muted-foreground" };
  return (
    <Badge variant="outline" className={cn("gap-1 whitespace-nowrap font-medium", style.className)}>
      {(status === "pending" || status === "running") && <span className="size-2.5 animate-spin rounded-full border border-current border-t-transparent" />}
      {status === "completed" && <CheckCircle2 className="size-3" />}
      {style.label}
    </Badge>
  );
}

function rate(value: number | string | null | undefined): string {
  return typeof value === "number" ? formatPercent(value) : "—";
}

export default function EvaluationPage() {
  const { currentWorkspace, loading: workspaceLoading } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? null;

  const [initialLoading, setInitialLoading] = useState(true);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [kbs, setKbs] = useState<KnowledgeBase[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [datasets, setDatasets] = useState<EvaluationDataset[]>([]);
  const [runs, setRuns] = useState<EvaluationRun[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);

  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [datasetDetail, setDatasetDetail] = useState<EvaluationDataset | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [datasetDialogOpen, setDatasetDialogOpen] = useState(false);
  const [editingDataset, setEditingDataset] = useState<EvaluationDataset | null>(null);
  const [datasetName, setDatasetName] = useState("");
  const [datasetDescription, setDatasetDescription] = useState("");
  const [datasetFormError, setDatasetFormError] = useState<string | null>(null);
  const [savingDataset, setSavingDataset] = useState(false);
  const [deleteDatasetTarget, setDeleteDatasetTarget] = useState<EvaluationDataset | null>(null);

  const [caseDialogOpen, setCaseDialogOpen] = useState(false);
  const [editingCase, setEditingCase] = useState<EvaluationCase | null>(null);
  const [caseQuestion, setCaseQuestion] = useState("");
  const [caseExpected, setCaseExpected] = useState("");
  const [caseKeywords, setCaseKeywords] = useState("");
  const [caseDocIds, setCaseDocIds] = useState<string[]>([]);
  const [caseFormError, setCaseFormError] = useState<string | null>(null);
  const [savingCase, setSavingCase] = useState(false);
  const [deleteCaseTarget, setDeleteCaseTarget] = useState<EvaluationCase | null>(null);

  const [runKbIds, setRunKbIds] = useState<string[]>([]);
  const [runTopK, setRunTopK] = useState("6");
  const [runHybrid, setRunHybrid] = useState(true);
  const [runRerank, setRunRerank] = useState(false);
  const [runJudge, setRunJudge] = useState(true);
  const [startingRun, setStartingRun] = useState(false);

  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareRuns, setCompareRuns] = useState<EvaluationRunDetail[]>([]);
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [viewingRunId, setViewingRunId] = useState<string | null>(null);
  const [detailRun, setDetailRun] = useState<EvaluationRunDetail | null>(null);
  const [deleteRunTarget, setDeleteRunTarget] = useState<EvaluationRun | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);

  const refreshRuns = useCallback(
    async (silent = false) => {
      if (!workspaceId) return;
      if (!silent) setRunsLoading(true);
      try {
        const list = await apiFetch<EvaluationRun[]>(`/evaluation/runs?workspace_id=${workspaceId}`);
        setRuns(list);
      } catch (error) {
        if (!silent) toast.error(errorMessage(error));
      } finally {
        if (!silent) setRunsLoading(false);
      }
    },
    [workspaceId],
  );

  const refreshDatasets = useCallback(
    async (preferredId?: string | null) => {
      if (!workspaceId) return [] as EvaluationDataset[];
      const list = await apiFetch<EvaluationDataset[]>(`/evaluation/datasets?workspace_id=${workspaceId}`);
      setDatasets(list);
      setSelectedDatasetId((current) => {
        const target = preferredId !== undefined ? preferredId : current;
        return target && list.some((dataset) => dataset.id === target) ? target : list[0]?.id ?? null;
      });
      return list;
    },
    [workspaceId],
  );

  const loadDatasetDetail = useCallback(async (datasetId: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const detail = await apiFetch<EvaluationDataset>(`/evaluation/datasets/${datasetId}`);
      setDatasetDetail(detail);
    } catch (error) {
      setDetailError(errorMessage(error));
      setDatasetDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  /* Workspace change: load everything fresh. */
  useEffect(() => {
    if (!workspaceId) return;
    let cancelled = false;
    setInitialLoading(true);
    setInitialError(null);
    setKbs([]);
    setDocuments([]);
    setDatasets([]);
    setRuns([]);
    setSelectedDatasetId(null);
    setDatasetDetail(null);
    setCompareIds([]);
    setCompareRuns([]);
    setDetailRun(null);
    setRunKbIds([]);
    Promise.all([
      apiFetch<KnowledgeBase[]>(`/knowledge-bases?workspace_id=${workspaceId}`),
      apiFetch<DocumentItem[]>(`/documents?workspace_id=${workspaceId}`),
      apiFetch<EvaluationDataset[]>(`/evaluation/datasets?workspace_id=${workspaceId}`),
      apiFetch<EvaluationRun[]>(`/evaluation/runs?workspace_id=${workspaceId}`),
    ])
      .then(([kbList, docs, datasetList, runList]) => {
        if (cancelled) return;
        setKbs(kbList);
        setDocuments(docs);
        setDatasets(datasetList);
        setSelectedDatasetId(datasetList[0]?.id ?? null);
        setRunKbIds(kbList.filter((kb) => kb.completed_document_count > 0).map((kb) => kb.id).length ? kbList.filter((kb) => kb.completed_document_count > 0).map((kb) => kb.id) : kbList.map((kb) => kb.id));
        setRuns(runList);
      })
      .catch((error) => {
        if (!cancelled) setInitialError(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setInitialLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
    if (!selectedDatasetId) {
      setDatasetDetail(null);
      return;
    }
    void loadDatasetDetail(selectedDatasetId);
  }, [selectedDatasetId, loadDatasetDetail]);

  const hasActiveRuns = useMemo(() => runs.some((run) => run.status === "pending" || run.status === "running"), [runs]);
  useEffect(() => {
    if (!hasActiveRuns) return;
    const timer = window.setInterval(() => void refreshRuns(true), 1800);
    return () => window.clearInterval(timer);
  }, [hasActiveRuns, refreshRuns]);

  useEffect(() => {
    setCompareIds((current) => current.filter((id) => runs.some((run) => run.id === id && run.status === "completed")));
  }, [runs]);

  const documentNames = useMemo(() => Object.fromEntries(documents.map((doc) => [doc.id, doc.file_name])), [documents]);
  const kbNames = useMemo(() => Object.fromEntries(kbs.map((kb) => [kb.id, kb.name])), [kbs]);

  /* ------------------------------ Dataset actions ------------------------------ */
  const openCreateDataset = () => {
    setEditingDataset(null);
    setDatasetName("");
    setDatasetDescription("");
    setDatasetFormError(null);
    setDatasetDialogOpen(true);
  };

  const openEditDataset = (dataset: EvaluationDataset) => {
    setEditingDataset(dataset);
    setDatasetName(dataset.name);
    setDatasetDescription(dataset.description ?? "");
    setDatasetFormError(null);
    setDatasetDialogOpen(true);
  };

  const saveDataset = async (event: FormEvent) => {
    event.preventDefault();
    if (!workspaceId || !datasetName.trim()) {
      setDatasetFormError("Enter a dataset name.");
      return;
    }
    setSavingDataset(true);
    setDatasetFormError(null);
    try {
      if (editingDataset) {
        await apiFetch<EvaluationDataset>(`/evaluation/datasets/${editingDataset.id}`, {
          method: "PATCH",
          body: { name: datasetName.trim(), description: datasetDescription.trim() || null },
        });
        toast.success("Dataset updated");
        await refreshDatasets(editingDataset.id);
        if (selectedDatasetId === editingDataset.id) await loadDatasetDetail(editingDataset.id);
      } else {
        const created = await apiFetch<EvaluationDataset>("/evaluation/datasets", {
          method: "POST",
          body: { workspace_id: workspaceId, name: datasetName.trim(), description: datasetDescription.trim() || null },
        });
        toast.success("Dataset created");
        await refreshDatasets(created.id);
      }
      setDatasetDialogOpen(false);
    } catch (error) {
      setDatasetFormError(errorMessage(error));
    } finally {
      setSavingDataset(false);
    }
  };

  const deleteDataset = async () => {
    if (!deleteDatasetTarget) return;
    try {
      await apiFetch(`/evaluation/datasets/${deleteDatasetTarget.id}`, { method: "DELETE" });
      toast.success("Dataset deleted");
      setDatasetDetail(null);
      await refreshDatasets(null);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  /* ------------------------------- Case actions ------------------------------- */
  const openCreateCase = () => {
    setEditingCase(null);
    setCaseQuestion("");
    setCaseExpected("");
    setCaseKeywords("");
    setCaseDocIds([]);
    setCaseFormError(null);
    setCaseDialogOpen(true);
  };

  const openEditCase = (item: EvaluationCase) => {
    setEditingCase(item);
    setCaseQuestion(item.question);
    setCaseExpected(item.expected_answer);
    setCaseKeywords((item.expected_keywords ?? []).join(", "));
    setCaseDocIds(item.document_ids ?? []);
    setCaseFormError(null);
    setCaseDialogOpen(true);
  };

  const toggleCaseDoc = (docId: string) => {
    setCaseDocIds((current) => (current.includes(docId) ? current.filter((id) => id !== docId) : [...current, docId]));
  };

  const saveCase = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedDatasetId) return;
    if (!caseQuestion.trim() || !caseExpected.trim()) {
      setCaseFormError("Question and expected answer are both required.");
      return;
    }
    setSavingCase(true);
    setCaseFormError(null);
    const keywords = caseKeywords
      .split(",")
      .map((keyword) => keyword.trim())
      .filter(Boolean);
    const body = {
      question: caseQuestion.trim(),
      expected_answer: caseExpected.trim(),
      expected_keywords: keywords,
      document_ids: caseDocIds,
    };
    try {
      if (editingCase) {
        await apiFetch(`/evaluation/cases/${editingCase.id}`, { method: "PATCH", body });
        toast.success("Test case updated");
      } else {
        await apiFetch(`/evaluation/datasets/${selectedDatasetId}/cases`, { method: "POST", body });
        toast.success("Test case added");
      }
      setCaseDialogOpen(false);
      await Promise.all([loadDatasetDetail(selectedDatasetId), refreshDatasets(selectedDatasetId)]);
    } catch (error) {
      setCaseFormError(errorMessage(error));
    } finally {
      setSavingCase(false);
    }
  };

  const deleteCase = async () => {
    if (!deleteCaseTarget || !selectedDatasetId) return;
    try {
      await apiFetch(`/evaluation/cases/${deleteCaseTarget.id}`, { method: "DELETE" });
      toast.success("Test case deleted");
      await Promise.all([loadDatasetDetail(selectedDatasetId), refreshDatasets(selectedDatasetId)]);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  /* -------------------------------- Run actions ------------------------------- */
  const toggleRunKb = (kbId: string) => {
    setRunKbIds((current) => (current.includes(kbId) ? current.filter((id) => id !== kbId) : [...current, kbId]));
  };

  const startRun = async () => {
    if (!workspaceId || !selectedDatasetId) return;
    if (!datasetDetail || datasetDetail.case_count === 0) {
      toast.error("Add at least one test case before running an evaluation.");
      return;
    }
    if (runKbIds.length === 0) {
      toast.error("Select at least one knowledge base for the evaluation.");
      return;
    }
    setStartingRun(true);
    try {
      const run = await apiFetch<EvaluationRun>("/evaluation/runs", {
        method: "POST",
        body: {
          workspace_id: workspaceId,
          dataset_id: selectedDatasetId,
          kb_ids: runKbIds,
          top_k: Number(runTopK),
          use_hybrid: runHybrid,
          rerank: runRerank,
          llm_judge: runJudge,
        },
      });
      setRuns((current) => [run, ...current.filter((item) => item.id !== run.id)]);
      toast.success("Evaluation run queued. Results update automatically.");
      await refreshRuns(true);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setStartingRun(false);
    }
  };

  const viewRun = async (runId: string) => {
    setViewingRunId(runId);
    try {
      const detail = await apiFetch<EvaluationRunDetail>(`/evaluation/runs/${runId}`);
      setDetailRun(detail);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setViewingRunId(null);
    }
  };

  const deleteRun = async () => {
    if (!deleteRunTarget) return;
    try {
      await apiFetch(`/evaluation/runs/${deleteRunTarget.id}`, { method: "DELETE" });
      toast.success("Evaluation run deleted");
      setCompareIds((current) => current.filter((id) => id !== deleteRunTarget.id));
      await refreshRuns();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const exportRun = async (run: EvaluationRun) => {
    setExportingId(run.id);
    try {
      await downloadApiFile(`/evaluation/runs/${run.id}/export`, `nexusrag-evaluation-${run.id.slice(0, 8)}.csv`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setExportingId(null);
    }
  };

  const toggleCompare = (run: EvaluationRun) => {
    if (run.status !== "completed") return;
    setCompareIds((current) => {
      if (current.includes(run.id)) return current.filter((id) => id !== run.id);
      if (current.length >= 4) {
        toast.message("You can compare up to four runs at once.");
        return current;
      }
      return [...current, run.id];
    });
  };

  const openCompare = async () => {
    if (compareIds.length < 2) {
      toast.error("Select at least two completed runs to compare.");
      return;
    }
    setLoadingCompare(true);
    try {
      const details = await Promise.all(compareIds.map((id) => apiFetch<EvaluationRunDetail>(`/evaluation/runs/${id}`)));
      setCompareRuns(details);
      setCompareOpen(true);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoadingCompare(false);
    }
  };

  if (workspaceLoading || initialLoading) return <PageSkeleton />;
  if (!currentWorkspace) {
    return (
      <div className="page-container">
        <EmptyState icon={FlaskConical} title="No workspace yet" description="Create a workspace from the sidebar to evaluate your RAG pipeline." />
      </div>
    );
  }
  if (initialError) {
    return (
      <div className="page-container space-y-4">
        <PageHeader title="Evaluation" description="Measure retrieval quality, answer grounding and latency against your own test sets." />
        <ErrorState message={initialError} onRetry={() => window.location.reload()} />
      </div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="page-container space-y-6">
      <PageHeader
        title="Evaluation"
        description="Build test datasets of question and expected-answer pairs, run automated evaluations, compare configurations and export the raw results."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void refreshRuns(true)} disabled={runsLoading}>
              <RefreshCw className={runsLoading ? "size-3.5 animate-spin" : "size-3.5"} /> Refresh runs
            </Button>
            <Button size="sm" onClick={openCreateDataset}>
              <Plus className="size-4" /> New dataset
            </Button>
          </>
        }
      />

      {datasets.length === 0 ? (
        <EmptyState
          icon={FlaskConical}
          title="No evaluation datasets yet"
          description="Create a dataset, add test cases with expected answers and keywords, then run an evaluation against one or more knowledge bases. NexusRAG reports deterministic measured metrics separately from optional LLM-judge scores."
          action={
            <Button onClick={openCreateDataset}>
              <Plus className="size-4" /> Create your first dataset
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[290px_minmax(0,1fr)]">
          <Card className="h-fit">
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
              <div>
                <CardTitle className="text-sm">Datasets</CardTitle>
                <CardDescription className="text-xs">{datasets.length} test set{datasets.length === 1 ? "" : "s"}</CardDescription>
              </div>
              <Button variant="outline" size="icon-sm" onClick={openCreateDataset} aria-label="New dataset">
                <Plus className="size-4" />
              </Button>
            </CardHeader>
            <CardContent className="space-y-1.5 px-3 pb-3">
              {datasets.map((dataset) => {
                const active = dataset.id === selectedDatasetId;
                return (
                  <button
                    key={dataset.id}
                    type="button"
                    onClick={() => setSelectedDatasetId(dataset.id)}
                    className={cn(
                      "block w-full rounded-lg border px-3 py-2.5 text-left transition-colors",
                      active ? "border-primary/30 bg-primary/8" : "border-transparent hover:bg-secondary/60",
                    )}
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="truncate text-sm font-medium">{dataset.name}</span>
                      <Badge variant={active ? "default" : "secondary"} className="shrink-0 text-[10px]">
                        {dataset.case_count} case{dataset.case_count === 1 ? "" : "s"}
                      </Badge>
                    </span>
                    {dataset.description && <span className="mt-1 line-clamp-2 block text-[11px] leading-relaxed text-muted-foreground">{dataset.description}</span>}
                    <span className="mt-1.5 block text-[10px] text-muted-foreground/75">Updated {formatDate(dataset.updated_at)}</span>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          <div className="min-w-0 space-y-4">
            {detailLoading && !datasetDetail ? (
              <Card>
                <CardContent className="space-y-3 p-5">
                  <Skeleton className="h-6 w-48" />
                  <Skeleton className="h-4 w-80" />
                  <Skeleton className="h-24 w-full" />
                </CardContent>
              </Card>
            ) : detailError ? (
              <ErrorState message={detailError} onRetry={() => selectedDatasetId && void loadDatasetDetail(selectedDatasetId)} />
            ) : datasetDetail ? (
              <>
                <Card>
                  <CardHeader className="flex-col gap-3 pb-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <CardTitle className="text-base">{datasetDetail.name}</CardTitle>
                      <CardDescription className="mt-1">{datasetDetail.description || "No description provided."}</CardDescription>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Badge variant="secondary">{datasetDetail.case_count} test case{datasetDetail.case_count === 1 ? "" : "s"}</Badge>
                        <span>Created {formatDate(datasetDetail.created_at)}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button variant="outline" size="sm" onClick={() => openEditDataset(datasetDetail)}>
                        <Pencil className="size-3.5" /> Edit
                      </Button>
                      <Button variant="ghost" size="icon-sm" onClick={() => setDeleteDatasetTarget(datasetDetail)} aria-label="Delete dataset" className="text-muted-foreground hover:text-destructive">
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">Test cases</h3>
                      <Button size="sm" variant="outline" onClick={openCreateCase}>
                        <Plus className="size-3.5" /> Add case
                      </Button>
                    </div>
                    {!datasetDetail.cases || datasetDetail.cases.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
                        <Beaker className="mx-auto mb-2 size-5 text-muted-foreground" />
                        <p className="text-sm font-medium">No test cases yet</p>
                        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
                          Add a question, the expected answer and optional expected keywords. Keywords improve the deterministic context precision and retrieval hit rate checks.
                        </p>
                        <Button size="sm" className="mt-4" onClick={openCreateCase}>
                          <Plus className="size-3.5" /> Add first case
                        </Button>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {datasetDetail.cases.map((item, index) => (
                          <div key={item.id} className="rounded-xl border border-border bg-card p-3.5">
                            <div className="flex items-start gap-3">
                              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-secondary text-[11px] font-semibold text-muted-foreground">
                                {index + 1}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium">{item.question}</p>
                                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                  <span className="font-medium text-foreground/80">Expected:</span> {item.expected_answer}
                                </p>
                                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                  {(item.expected_keywords ?? []).map((keyword) => (
                                    <Badge key={keyword} variant="secondary" className="text-[10px]">
                                      {keyword}
                                    </Badge>
                                  ))}
                                  {(item.document_ids ?? []).map((docId) => (
                                    <Badge key={docId} variant="outline" className="gap-1 text-[10px]">
                                      <FileText className="size-2.5" /> {truncateText(documentNames[docId] ?? "Document", 30)}
                                    </Badge>
                                  ))}
                                  {(item.expected_keywords ?? []).length === 0 && (item.document_ids ?? []).length === 0 && (
                                    <span className="text-[10px] text-muted-foreground/70">No keywords or source documents specified</span>
                                  )}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-0.5">
                                <Button variant="ghost" size="icon-sm" onClick={() => openEditCase(item)} aria-label={`Edit case: ${item.question}`}>
                                  <Pencil className="size-3.5" />
                                </Button>
                                <Button variant="ghost" size="icon-sm" onClick={() => setDeleteCaseTarget(item)} aria-label={`Delete case: ${item.question}`} className="text-muted-foreground hover:text-destructive">
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <Play className="size-4 text-primary" /> Run configuration
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Runs retrieval and grounded generation for every case in &ldquo;{datasetDetail.name}&rdquo;, then stores measured metrics and optional LLM-judge scores.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {kbs.length === 0 ? (
                      <div className="rounded-lg border border-border bg-secondary/30 px-4 py-4 text-xs text-muted-foreground">
                        You need a knowledge base with processed documents before running an evaluation.{" "}
                        <Link href="/knowledge-bases?new=1" className="font-medium text-primary hover:underline">
                          Create one
                        </Link>
                        .
                      </div>
                    ) : (
                      <>
                        <div>
                          <p className="mb-2 text-xs font-medium">Knowledge bases to evaluate</p>
                          <div className="grid max-h-40 gap-1 overflow-y-auto rounded-lg border border-border bg-secondary/20 p-2 sm:grid-cols-2">
                            {kbs.map((kb) => (
                              <label key={kb.id} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-secondary/60">
                                <Checkbox checked={runKbIds.includes(kb.id)} onCheckedChange={() => toggleRunKb(kb.id)} className="mt-0.5" />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate font-medium">{kb.name}</span>
                                  <span className="block text-[10px] text-muted-foreground">{kb.completed_document_count} processed documents</span>
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
                          <div className="space-y-1.5">
                            <Label htmlFor="eval-top-k" className="text-xs">Top K retrieval</Label>
                            <Select value={runTopK} onValueChange={setRunTopK}>
                              <SelectTrigger id="eval-top-k" className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {["3", "5", "6", "8", "10", "15"].map((value) => (
                                  <SelectItem key={value} value={value}>
                                    Top {value}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:pt-5">
                            <label className="flex cursor-pointer items-center gap-2 text-xs">
                              <Switch checked={runHybrid} onCheckedChange={setRunHybrid} aria-label="Hybrid retrieval" />
                              <span className="font-medium">Hybrid retrieval</span>
                            </label>
                            <label className="flex cursor-pointer items-center gap-2 text-xs">
                              <Switch checked={runRerank} onCheckedChange={setRunRerank} aria-label="Cross-encoder reranking" />
                              <span className="font-medium">Cross-encoder rerank</span>
                            </label>
                            <label className="flex cursor-pointer items-center gap-2 text-xs">
                              <Switch checked={runJudge} onCheckedChange={setRunJudge} aria-label="LLM judge" />
                              <span className="font-medium">LLM judge</span>
                            </label>
                          </div>
                        </div>

                        <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
                          <p className="max-w-xl text-[11px] leading-relaxed text-muted-foreground">
                            {runJudge
                              ? "The LLM judge scores faithfulness and answer relevance. Those scores are model-generated and reported separately from deterministic measured metrics."
                              : "LLM judge is disabled. Only deterministic measured metrics and latency will be recorded."}
                          </p>
                          <Button
                            onClick={() => void startRun()}
                            disabled={startingRun || datasetDetail.case_count === 0 || runKbIds.length === 0}
                            className="shrink-0"
                          >
                            {startingRun ? (
                              <>
                                <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> Starting…
                              </>
                            ) : (
                              <>
                                <Play className="size-4" /> Run evaluation
                              </>
                            )}
                          </Button>
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>
              </>
            ) : null}
          </div>
        </div>
      )}

      <Card>
        <CardHeader className="flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-sm">Evaluation runs</CardTitle>
            <CardDescription className="text-xs">
              {hasActiveRuns ? "A run is in progress — status and metrics update automatically." : "Select two or more completed runs to compare them side by side."}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {compareIds.length > 0 && (
              <button type="button" className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setCompareIds([])}>
                <X className="size-3" /> Clear selection ({compareIds.length})
              </button>
            )}
            <Button variant="outline" size="sm" onClick={() => void openCompare()} disabled={compareIds.length < 2 || loadingCompare}>
              {loadingCompare ? <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <GitCompareArrows className="size-3.5" />}
              Compare selected ({compareIds.length})
            </Button>
          </div>
        </CardHeader>
        <CardContent className={runs.length > 0 ? "px-0 pb-0" : undefined}>
          {runs.length === 0 ? (
            <EmptyState
              icon={Beaker}
              title="No evaluation runs yet"
              description="Add test cases to a dataset, choose your knowledge bases above and run an evaluation. Results, latency and token usage will appear here."
              className="py-10"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead>
                  <tr className="border-y border-border text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    <th className="w-10 px-4 py-2.5">
                      <span className="sr-only">Select for comparison</span>
                    </th>
                    <th className="px-3 py-2.5 font-medium">Run</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 font-medium">Cases</th>
                    <th className="px-3 py-2.5 font-medium">Hit rate</th>
                    <th className="px-3 py-2.5 font-medium">Context recall</th>
                    <th className="px-3 py-2.5 font-medium">Context precision</th>
                    <th className="px-3 py-2.5 font-medium">Faithfulness <span className="normal-case text-muted-foreground/70">(judge)</span></th>
                    <th className="px-3 py-2.5 font-medium">Created</th>
                    <th className="px-3 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((run) => {
                    const completed = run.status === "completed";
                    const checked = compareIds.includes(run.id);
                    return (
                      <tr key={run.id} className="border-b border-border/70 align-middle transition-colors last:border-0 hover:bg-secondary/25">
                        <td className="px-4 py-3">
                          <Checkbox
                            checked={checked}
                            disabled={!completed}
                            onCheckedChange={() => toggleCompare(run)}
                            aria-label={`Select run ${run.id.slice(0, 8)} for comparison`}
                          />
                        </td>
                        <td className="px-3 py-3">
                          <button type="button" onClick={() => void viewRun(run.id)} className="text-left hover:underline" disabled={viewingRunId === run.id}>
                            <span className="block font-mono text-xs font-medium">{run.id.slice(0, 8)}</span>
                            <span className="block text-[11px] text-muted-foreground">{run.dataset_name ?? "Dataset"} · top {run.config?.top_k ?? "—"}</span>
                          </button>
                        </td>
                        <td className="px-3 py-3"><RunStatusBadge status={run.status} /></td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">
                          {run.completed_cases}/{run.case_count}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs font-medium">{completed ? rate(run.measured_metrics?.retrieval_hit_rate) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs">{completed ? rate(run.measured_metrics?.context_recall) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs">{completed ? rate(run.measured_metrics?.context_precision) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs">
                          {completed ? (
                            typeof run.judge_metrics?.faithfulness === "number" ? (
                              <span>{rate(run.judge_metrics.faithfulness)} <span className="text-[10px] text-muted-foreground">judge</span></span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">{formatDate(run.created_at, true)}</td>
                        <td className="px-3 py-3">
                          <div className="flex items-center justify-end gap-0.5">
                            <Button variant="ghost" size="icon-sm" onClick={() => void viewRun(run.id)} disabled={viewingRunId === run.id} aria-label="View run details" title="View details">
                              {viewingRunId === run.id ? <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Eye className="size-3.5" />}
                            </Button>
                            <Button variant="ghost" size="icon-sm" onClick={() => void exportRun(run)} disabled={exportingId === run.id || !completed} aria-label="Export run as CSV" title="Export CSV">
                              {exportingId === run.id ? <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Download className="size-3.5" />}
                            </Button>
                            <Button variant="ghost" size="icon-sm" onClick={() => setDeleteRunTarget(run)} aria-label="Delete run" title="Delete run" className="text-muted-foreground hover:text-destructive">
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {runs.some((run) => run.status === "failed" && run.error) && (
            <div className="border-t border-border px-4 py-3 text-[11px] text-muted-foreground">
              Failed runs include an error message in the run details.
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex items-start gap-2 rounded-xl border border-border bg-secondary/25 px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
        <FlaskConical className="mt-0.5 size-3.5 shrink-0 text-primary" />
        <p>
          <span className="font-medium text-foreground/80">How metrics are computed:</span> context precision, context recall, retrieval hit rate and lexical answer overlap are
          deterministic lexical checks against the expected answer and keywords. Faithfulness and answer relevance are generated by an LLM judge. Response and retrieval latency are
          measured wall-clock timings. Nothing is estimated when a case fails — failed cases are reported as errors.
        </p>
      </div>

      {/* Dataset dialog */}
      <Dialog open={datasetDialogOpen} onOpenChange={(open) => !savingDataset && setDatasetDialogOpen(open)}>
        <DialogContent>
          <form onSubmit={saveDataset} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{editingDataset ? "Edit dataset" : "New evaluation dataset"}</DialogTitle>
              <DialogDescription>Group related test cases so you can compare retrieval and generation configurations over time.</DialogDescription>
            </DialogHeader>
            {datasetFormError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">{datasetFormError}</p>}
            <div className="grid gap-2">
              <Label htmlFor="dataset-name">Name</Label>
              <Input id="dataset-name" value={datasetName} onChange={(event) => setDatasetName(event.target.value)} placeholder="e.g. HR policy regression set" maxLength={120} autoFocus required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="dataset-description">Description (optional)</Label>
              <Textarea id="dataset-description" value={datasetDescription} onChange={(event) => setDatasetDescription(event.target.value)} placeholder="What does this dataset measure?" maxLength={1000} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDatasetDialogOpen(false)} disabled={savingDataset}>Cancel</Button>
              <Button type="submit" disabled={savingDataset || !datasetName.trim()}>{savingDataset ? "Saving…" : editingDataset ? "Save changes" : "Create dataset"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Case dialog */}
      <Dialog open={caseDialogOpen} onOpenChange={(open) => !savingCase && setCaseDialogOpen(open)}>
        <DialogContent className="max-w-2xl">
          <form onSubmit={saveCase} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{editingCase ? "Edit test case" : "Add test case"}</DialogTitle>
              <DialogDescription>
                The expected answer is used for lexical recall and overlap checks. Expected keywords (optional) make precision and hit-rate checks stricter.
              </DialogDescription>
            </DialogHeader>
            {caseFormError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">{caseFormError}</p>}
            <div className="grid gap-2">
              <Label htmlFor="case-question">Question</Label>
              <Textarea id="case-question" value={caseQuestion} onChange={(event) => setCaseQuestion(event.target.value)} placeholder="How many days can employees work remotely?" maxLength={2000} rows={2} required autoFocus />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="case-expected">Expected answer</Label>
              <Textarea id="case-expected" value={caseExpected} onChange={(event) => setCaseExpected(event.target.value)} placeholder="Employees may work remotely three days per week." maxLength={4000} rows={3} required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="case-keywords">Expected keywords (optional, comma-separated)</Label>
              <Input id="case-keywords" value={caseKeywords} onChange={(event) => setCaseKeywords(event.target.value)} placeholder="three days, remote work" />
              <p className="text-[11px] text-muted-foreground">A retrieved chunk counts as relevant when it contains one of these phrases (case-insensitive).</p>
            </div>
            <div className="grid gap-2">
              <Label>Source document filter (optional)</Label>
              {documents.length === 0 ? (
                <p className="rounded-lg border border-border bg-secondary/30 px-3 py-2 text-xs text-muted-foreground">No documents in this workspace yet.</p>
              ) : (
                <div className="grid max-h-36 gap-1 overflow-y-auto rounded-lg border border-border bg-secondary/20 p-2 sm:grid-cols-2">
                  {documents.map((doc) => (
                    <label key={doc.id} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-secondary/60">
                      <Checkbox checked={caseDocIds.includes(doc.id)} onCheckedChange={() => toggleCaseDoc(doc.id)} className="mt-0.5" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium" title={doc.file_name}>{doc.file_name}</span>
                        <span className="block truncate text-[10px] text-muted-foreground">{doc.kb_name ?? kbNames[doc.kb_id] ?? "Knowledge base"}</span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">Limits retrieval for this case to the selected documents. Leave empty to search all documents in the selected knowledge bases.</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCaseDialogOpen(false)} disabled={savingCase}>Cancel</Button>
              <Button type="submit" disabled={savingCase || !caseQuestion.trim() || !caseExpected.trim()}>{savingCase ? "Saving…" : editingCase ? "Save case" : "Add test case"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteDatasetTarget !== null}
        onOpenChange={(open) => !open && setDeleteDatasetTarget(null)}
        title="Delete evaluation dataset?"
        description={deleteDatasetTarget ? `"${deleteDatasetTarget.name}", its test cases and all of its evaluation runs and results will be permanently deleted.` : ""}
        confirmLabel="Delete dataset"
        onConfirm={deleteDataset}
      />
      <ConfirmDialog
        open={deleteCaseTarget !== null}
        onOpenChange={(open) => !open && setDeleteCaseTarget(null)}
        title="Delete test case?"
        description={deleteCaseTarget ? `"${deleteCaseTarget.question}" will be removed from the dataset. Existing run results keep their own snapshot of the question.` : ""}
        confirmLabel="Delete case"
        onConfirm={deleteCase}
      />
      <ConfirmDialog
        open={deleteRunTarget !== null}
        onOpenChange={(open) => !open && setDeleteRunTarget(null)}
        title="Delete evaluation run?"
        description={deleteRunTarget ? `Run ${deleteRunTarget.id.slice(0, 8)} and all of its per-case results and metrics will be permanently deleted.` : ""}
        confirmLabel="Delete run"
        onConfirm={deleteRun}
      />

      <RunDetailDialog run={detailRun} onClose={() => setDetailRun(null)} />
      <CompareDialog open={compareOpen} onOpenChange={setCompareOpen} runs={compareRuns} />
    </motion.div>
  );
}
