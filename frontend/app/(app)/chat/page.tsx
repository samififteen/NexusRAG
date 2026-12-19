"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  FileText,
  History,
  MessageSquare,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";

import { LogoMark } from "@/components/layout/logo";
import { MarkdownContent } from "@/components/chat/markdown-content";
import { RetrievalPanel, inspectorFromSource } from "@/components/chat/retrieval-panel";
import { SourceInspectorDialog, type InspectorSource } from "@/components/chat/source-inspector-dialog";
import { ConfirmDialog } from "@/components/shared/dialogs";
import { EmptyState, ErrorState, PageSkeleton, Spinner } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Popover, PopoverContent, PopoverTrigger } from "@/components/ui/controls";
import { apiFetch, ApiError, streamChat } from "@/lib/api";
import { cn, errorMessage, formatRelative } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace-context";
import type {
  ChatMessage,
  Citation,
  Conversation,
  KnowledgeBase,
  RetrievalDetails,
  RetrievalMeta,
  RetrievedSource,
} from "@/types";

const INSUFFICIENT_ANSWER = "I couldn't find enough information in the provided documents to answer this question.";
const STARTER_PROMPTS = [
  "Summarize the key points in these documents.",
  "What are the most important policies I should know?",
  "List the main topics covered in the documents.",
];

interface PendingAnswer {
  content: string;
  sources: RetrievedSource[];
  retrieval: RetrievalMeta | null;
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  textarea.remove();
}

function UserBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[86%] whitespace-pre-wrap rounded-xl rounded-br-sm border border-border bg-secondary px-4 py-2.5 text-sm leading-relaxed text-secondary-foreground">
        {content}
      </div>
    </div>
  );
}

function CitationCard({ citation, onOpen }: { citation: Citation; onOpen: (citation: Citation) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(citation)}
      className="group flex w-full items-start gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/45 hover:bg-secondary/30"
      title={`Inspect source ${citation.index}: ${citation.file_name}`}
    >
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-[5px] border border-primary/25 bg-primary/10 font-mono text-[10px] font-semibold text-primary">
        {citation.index}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <FileText className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-medium">{citation.file_name}</span>
        </span>
        <span className="mt-0.5 block text-[10px] text-muted-foreground">
          {citation.page_number !== null ? `Page ${citation.page_number}` : citation.source_location || `Chunk #${citation.chunk_index + 1}`}
          {` · ${Math.round(citation.score * 100)}% relevance`}
        </span>
        <span className="mt-1.5 line-clamp-2 block text-[11px] leading-relaxed text-muted-foreground">{citation.excerpt}</span>
      </span>
    </button>
  );
}

function AssistantActions({
  message,
  canRegenerate,
  streaming,
  copied,
  onCopy,
  onRegenerate,
  showRetrieval,
  onToggleRetrieval,
  onOpenCitation,
}: {
  message: ChatMessage;
  canRegenerate: boolean;
  streaming: boolean;
  copied: boolean;
  onCopy: () => void;
  onRegenerate: () => void;
  showRetrieval: boolean;
  onToggleRetrieval: () => void;
  onOpenCitation: (citation: Citation) => void;
}) {
  const hasCitations = message.citations?.length > 0;
  const hasRetrieval = Boolean(message.retrieval_metadata?.sources);
  return (
    <div className="mt-3 space-y-3">
      {message.supported === false && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/8 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {message.content.trim().toLowerCase() === INSUFFICIENT_ANSWER.toLowerCase()
              ? "No supporting passages were found in the selected documents, so no answer was generated."
              : "This answer is not sufficiently supported by citations from the available sources. Inspect the retrieved passages before relying on it."}
          </span>
        </div>
      )}
      {message.error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs leading-relaxed text-destructive">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>{message.error}</span>
        </div>
      )}

      {hasCitations && (
        <div>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Sources</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {message.citations.map((citation) => (
              <CitationCard key={`${citation.index}-${citation.chunk_id}`} citation={citation} onOpen={onOpenCitation} />
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-[11px] text-muted-foreground" onClick={onCopy} disabled={!message.content}>
          {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy answer"}
        </Button>
        {canRegenerate && (
          <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-[11px] text-muted-foreground" onClick={onRegenerate} disabled={streaming || !message.id}>
            <RotateCcw className="size-3.5" /> Regenerate
          </Button>
        )}
        {hasRetrieval && (
          <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2 text-[11px] text-muted-foreground" onClick={onToggleRetrieval} aria-expanded={showRetrieval}>
            {showRetrieval ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            Retrieval details
            <Badge variant="secondary" className="ml-0.5 px-1.5 py-0 text-[10px]">
              {message.retrieval_metadata?.retrieved_count ?? message.retrieval_metadata?.sources?.length ?? 0}
            </Badge>
          </Button>
        )}
        {message.model && (
          <span className="ml-auto hidden items-center gap-2 text-[10px] text-muted-foreground/80 sm:flex">
            <span>{message.model}</span>
            {message.total_tokens > 0 && <span>· {message.total_tokens} tokens</span>}
            {message.latency_ms !== null && <span>· {(message.latency_ms / 1000).toFixed(1)}s</span>}
          </span>
        )}
      </div>
    </div>
  );
}

export default function ChatPage() {
  const { currentWorkspace, loading: workspaceLoading } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? null;

  const [kbs, setKbs] = useState<KnowledgeBase[]>([]);
  const [kbsLoading, setKbsLoading] = useState(true);
  const [kbsError, setKbsError] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [conversationsError, setConversationsError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [selectedKbIds, setSelectedKbIds] = useState<string[]>([]);
  const [conversationTitle, setConversationTitle] = useState("New conversation");
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [pending, setPending] = useState<PendingAnswer | null>(null);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [kbPopoverOpen, setKbPopoverOpen] = useState(false);
  const [inspector, setInspector] = useState<InspectorSource | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Conversation | null>(null);
  const [expandedRetrieval, setExpandedRetrieval] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const workspaceIdRef = useRef<string | null>(workspaceId);

  useEffect(() => {
    workspaceIdRef.current = workspaceId;
  }, [workspaceId]);

  /* Load knowledge bases and conversations when the workspace changes. */
  useEffect(() => {
    if (!workspaceId) return;
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setRegeneratingId(null);
    setPending(null);
    setActiveId(null);
    setMessages([]);
    setInput("");
    setConversationTitle("New conversation");
    setSelectedKbIds([]);
    setExpandedRetrieval({});
    setHistoryOpen(false);

    let cancelled = false;
    setKbsLoading(true);
    setKbsError(null);
    apiFetch<KnowledgeBase[]>(`/knowledge-bases?workspace_id=${workspaceId}`)
      .then((list) => {
        if (cancelled) return;
        setKbs(list);
        setSelectedKbIds(list.map((kb) => kb.id));
      })
      .catch((error) => {
        if (!cancelled) setKbsError(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setKbsLoading(false);
      });

    setConversationsLoading(true);
    setConversationsError(null);
    apiFetch<Conversation[]>(`/chat/conversations?workspace_id=${workspaceId}`)
      .then((list) => {
        if (!cancelled) setConversations(list);
      })
      .catch((error) => {
        if (!cancelled) setConversationsError(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setConversationsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 168)}px`;
    }
  }, [input]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending?.content, pending?.sources.length, regeneratingId]);

  const reloadConversation = useCallback(
    async (conversationId: string) => {
      const detail = await apiFetch<Conversation>(`/chat/conversations/${conversationId}`);
      setMessages(detail.messages ?? []);
      setConversationTitle(detail.title);
      setSelectedKbIds((detail.kb_ids ?? []).filter((id) => kbs.some((kb) => kb.id === id)));
      return detail;
    },
    [kbs],
  );

  const resetToDraft = useCallback(
    (keepSelection = true) => {
      setActiveId(null);
      setMessages([]);
      setPending(null);
      setRegeneratingId(null);
      setExpandedRetrieval({});
      setConversationTitle("New conversation");
      setInput("");
      setHistoryOpen(false);
      setSelectedKbIds((previous) => {
        const valid = keepSelection ? previous.filter((id) => kbs.some((kb) => kb.id === id)) : [];
        return valid.length ? valid : kbs.map((kb) => kb.id);
      });
      window.setTimeout(() => textareaRef.current?.focus(), 50);
    },
    [kbs],
  );

  const startNewChat = () => {
    if (streaming) return;
    resetToDraft(true);
  };

  const openConversation = async (id: string) => {
    if (streaming || id === activeId) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(false);
    setActiveId(id);
    setPending(null);
    setRegeneratingId(null);
    setMessagesLoading(true);
    setExpandedRetrieval({});
    try {
      await reloadConversation(id);
    } catch (error) {
      toast.error(errorMessage(error));
      resetToDraft(true);
    } finally {
      setMessagesLoading(false);
    }
  };

  const toggleKb = (kbId: string) => {
    if (streaming) return;
    const previous = selectedKbIds;
    const next = previous.includes(kbId) ? previous.filter((id) => id !== kbId) : [...previous, kbId];
    setSelectedKbIds(next);
    if (activeId) {
      apiFetch<Conversation>(`/chat/conversations/${activeId}`, { method: "PATCH", body: { kb_ids: next } })
        .then((updated) => {
          setConversations((list) => list.map((item) => (item.id === updated.id ? { ...item, kb_ids: updated.kb_ids } : item)));
        })
        .catch((error) => {
          setSelectedKbIds(previous);
          toast.error(errorMessage(error));
        });
    }
  };

  const selectAllKbs = () => {
    if (streaming) return;
    const next = kbs.map((kb) => kb.id);
    setSelectedKbIds(next);
    if (activeId) {
      apiFetch<Conversation>(`/chat/conversations/${activeId}`, { method: "PATCH", body: { kb_ids: next } }).catch((error) => {
        toast.error(errorMessage(error));
      });
    }
  };

  const deleteConversation = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/chat/conversations/${deleteTarget.id}`, { method: "DELETE" });
      toast.success("Conversation deleted");
      setConversations((list) => list.filter((item) => item.id !== deleteTarget.id));
      if (activeId === deleteTarget.id) resetToDraft(true);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const clearConversation = async () => {
    if (!activeId || streaming || messages.length === 0) return;
    try {
      await apiFetch(`/chat/conversations/${activeId}/messages`, { method: "DELETE" });
      setMessages([]);
      setConversationTitle("New conversation");
      setExpandedRetrieval({});
      setConversations((list) =>
        list.map((item) => (item.id === activeId ? { ...item, title: "New conversation", last_message: null, message_count: 0 } : item)),
      );
      toast.success("Conversation cleared");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const stopGeneration = () => {
    abortRef.current?.abort();
  };

  const sendMessage = async (overrideQuestion?: string, regenerateId?: string) => {
    if (streaming || !workspaceId) return;
    const question = (overrideQuestion ?? input).trim();
    if (!regenerateId && !question) return;
    if (selectedKbIds.length === 0) {
      toast.error("Select at least one knowledge base to ask a question.");
      setKbPopoverOpen(true);
      return;
    }

    const wsAtSend = workspaceId;
    let conversationId = activeId;
    if (!conversationId) {
      try {
        const created = await apiFetch<Conversation>("/chat/conversations", {
          method: "POST",
          body: { workspace_id: workspaceId, kb_ids: selectedKbIds },
        });
        conversationId = created.id;
        setActiveId(created.id);
        setConversationTitle(created.title);
        setConversations((list) => [created, ...list]);
      } catch (error) {
        toast.error(errorMessage(error));
        return;
      }
    }

    const previousMessages = messages;
    if (!regenerateId) {
      const optimistic: ChatMessage = {
        id: `pending-user-${conversationId}-${previousMessages.length}`,
        conversation_id: conversationId,
        role: "user",
        content: question,
        citations: [],
        retrieval_metadata: null,
        model: null,
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
        latency_ms: null,
        retrieval_latency_ms: null,
        supported: null,
        error: null,
        created_at: new Date().toISOString(),
      };
      setMessages([...previousMessages, optimistic]);
      setInput("");
    } else {
      setRegeneratingId(regenerateId);
    }

    setStreaming(true);
    setPending({ content: "", sources: [], retrieval: null });
    setKbPopoverOpen(false);
    const controller = new AbortController();
    abortRef.current = controller;
    let pendingLocal: PendingAnswer = { content: "", sources: [], retrieval: null };
    let doneMessage: ChatMessage | null = null;
    let streamError: string | null = null;
    let finalTitle = conversationTitle;

    try {
      await streamChat(
        {
          conversation_id: conversationId,
          question: regenerateId ? undefined : question,
          kb_ids: selectedKbIds,
          regenerate_message_id: regenerateId,
          use_hybrid: true,
        },
        {
          onEvent: (event, data) => {
            if (workspaceIdRef.current !== wsAtSend) return;
            if (event === "start") {
              if (data.title) {
                finalTitle = data.title;
                setConversationTitle(data.title);
              }
            } else if (event === "sources") {
              pendingLocal = {
                ...pendingLocal,
                sources: Array.isArray(data.sources) ? data.sources : [],
                retrieval: data.retrieval ?? null,
              };
              setPending({ ...pendingLocal });
            } else if (event === "token") {
              pendingLocal = { ...pendingLocal, content: pendingLocal.content + (data.token ?? "") };
              setPending({ ...pendingLocal });
            } else if (event === "done") {
              doneMessage = data.message as ChatMessage;
              if (data.title) {
                finalTitle = data.title;
                setConversationTitle(data.title);
              }
            } else if (event === "error") {
              streamError = data.detail?.message || "The answer could not be generated.";
            }
          },
        },
        controller.signal,
      );
      if (workspaceIdRef.current !== wsAtSend) return;

      if (doneMessage) {
        const message = doneMessage as ChatMessage;
        setMessages((current) =>
          regenerateId ? current.map((item) => (item.id === regenerateId ? message : item)) : [...current, message],
        );
        setPending(null);
        setConversationTitle(finalTitle);
        setConversations((list) => {
          const existing = list.find((item) => item.id === conversationId);
          const updated: Conversation = {
            id: conversationId as string,
            workspace_id: wsAtSend,
            user_id: existing?.user_id ?? "",
            title: finalTitle,
            kb_ids: selectedKbIds,
            created_at: existing?.created_at ?? message.created_at,
            updated_at: new Date().toISOString(),
            message_count: (existing?.message_count ?? previousMessages.length) + (regenerateId ? 1 : 2),
            last_message: message.content.slice(0, 140),
          };
          return [updated, ...list.filter((item) => item.id !== conversationId)];
        });
        window.setTimeout(() => textareaRef.current?.focus(), 50);
      } else {
        if (streamError) toast.error(streamError);
        await reloadConversation(conversationId);
      }
    } catch (error) {
      if (workspaceIdRef.current !== wsAtSend) return;
      const aborted = error instanceof DOMException && error.name === "AbortError";
      if (aborted) {
        toast.message("Generation stopped");
      } else {
        toast.error(errorMessage(error));
        if (!regenerateId && error instanceof ApiError && [400, 422, 503].includes(error.status)) {
          setInput(question);
        }
      }
      try {
        await reloadConversation(conversationId);
        if (aborted) toast.message("Generation stopped");
      } catch {
        // The conversation could not be reloaded; keep whatever is on screen.
      }
    } finally {
      if (workspaceIdRef.current === wsAtSend) {
        setStreaming(false);
        setPending(null);
        setRegeneratingId(null);
      }
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendMessage();
    }
  };

  const copyAnswer = async (message: ChatMessage) => {
    try {
      await copyText(message.content);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId((current) => (current === message.id ? null : current)), 1800);
    } catch {
      toast.error("Could not copy the answer.");
    }
  };

  const openCitation = (citation: Citation) => {
    setInspector({
      documentId: citation.document_id,
      fileName: citation.file_name,
      pageNumber: citation.page_number,
      location: citation.source_location,
      content: citation.excerpt,
      chunkIndex: citation.chunk_index,
      score: citation.score,
      index: citation.index,
      excerptOnly: true,
      kbName: kbs.find((kb) => kb.id === citation.kb_id)?.name,
    });
  };

  const openRetrievedSource = (source: RetrievedSource, index?: number) => {
    setInspector(inspectorFromSource(source, index, kbs.find((kb) => kb.id === source.kb_id)?.name));
  };

  const lastAssistantId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === "assistant") return messages[index].id;
    }
    return null;
  }, [messages]);

  const visibleMessages = regeneratingId ? messages.filter((message) => message.id !== regeneratingId) : messages;
  const selectedKbs = kbs.filter((kb) => selectedKbIds.includes(kb.id));

  if (workspaceLoading || (kbsLoading && !kbs.length && !kbsError)) return <PageSkeleton />;
  if (!currentWorkspace) {
    return (
      <div className="page-container">
        <EmptyState icon={Database} title="No workspace yet" description="Create a workspace from the sidebar to start asking questions." />
      </div>
    );
  }

  const conversationList = (
    <>
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex items-center gap-2">
          <MessageSquare className="size-4 text-primary" />
          <h2 className="text-sm font-semibold">Conversations</h2>
        </div>
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={startNewChat} disabled={streaming}>
          <Plus className="size-3.5" /> New
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {conversationsError ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">{conversationsError}</p>
        ) : conversationsLoading ? (
          <div className="space-y-2 p-1">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="h-14 animate-pulse rounded-lg bg-secondary/60" />
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <p className="px-3 py-8 text-center text-xs leading-relaxed text-muted-foreground">
            No conversations yet. Start a new chat and ask a question about your documents.
          </p>
        ) : (
          <div className="space-y-0.5">
            {conversations.map((conversation) => {
              const active = conversation.id === activeId;
              return (
                <div
                  key={conversation.id}
                  className={cn(
                    "group relative rounded-lg border transition-colors",
                    active ? "border-primary/25 bg-primary/8" : "border-transparent hover:bg-secondary/55",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void openConversation(conversation.id)}
                    disabled={streaming && !active}
                    className="block w-full rounded-lg px-3 py-2.5 pr-8 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className={cn("block truncate text-xs font-medium", active ? "text-foreground" : "text-foreground/85")}>
                      {conversation.title}
                    </span>
                    {conversation.last_message && (
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{conversation.last_message}</span>
                    )}
                    <span className="mt-1 block text-[10px] text-muted-foreground/75">
                      {conversation.message_count} message{conversation.message_count === 1 ? "" : "s"} · {formatRelative(conversation.updated_at)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(conversation)}
                    disabled={streaming}
                    className="absolute right-1.5 top-2 rounded-md p-1 text-muted-foreground/60 opacity-0 transition-opacity hover:bg-secondary hover:text-destructive focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 group-hover:opacity-100 disabled:hidden"
                    aria-label={`Delete conversation ${conversation.title}`}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-border px-4 py-3">
        <p className="text-[10px] leading-relaxed text-muted-foreground">Conversations are private to your account. Answers use only the knowledge bases you select.</p>
      </div>
    </>
  );

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      <aside className="hidden w-[280px] shrink-0 flex-col border-r border-border bg-card/25 md:flex">{conversationList}</aside>

      {historyOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Conversation history">
          <button type="button" className="absolute inset-0 bg-black/55" onClick={() => setHistoryOpen(false)} aria-label="Close conversation history" />
          <aside className="absolute inset-y-0 left-0 flex w-[300px] flex-col border-r border-border bg-card shadow-2xl">
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              className="absolute right-3 top-4 z-10 rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
              aria-label="Close history"
            >
              <X className="size-4" />
            </button>
            {conversationList}
          </aside>
        </div>
      )}

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3 sm:px-5">
          <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={() => setHistoryOpen(true)} aria-label="Open conversation history">
            <History className="size-4" />
          </Button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold">{conversationTitle}</h1>
            <p className="truncate text-[11px] text-muted-foreground">
              {activeId ? `${messages.length} message${messages.length === 1 ? "" : "s"}` : "New conversation"} · {currentWorkspace.name}
            </p>
          </div>

          <Popover open={kbPopoverOpen} onOpenChange={setKbPopoverOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="h-8 max-w-[200px] gap-1.5 text-xs" disabled={kbs.length === 0} title="Select knowledge bases for this conversation">
                <Database className="size-3.5 shrink-0" />
                <span className="truncate">
                  {selectedKbs.length === 0
                    ? "Select knowledge bases"
                    : selectedKbs.length === 1
                      ? selectedKbs[0].name
                      : `${selectedKbs.length} knowledge bases`}
                </span>
                <ChevronDown className="size-3.5 shrink-0 opacity-60" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-0">
              <div className="flex items-center justify-between border-b border-border px-3.5 py-3">
                <div>
                  <p className="text-sm font-semibold">Knowledge bases</p>
                  <p className="text-[11px] text-muted-foreground">Retrieval is limited to the selected bases.</p>
                </div>
                <button type="button" onClick={selectAllKbs} disabled={streaming} className="text-[11px] font-medium text-primary hover:underline disabled:opacity-50">
                  Select all
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto p-1.5">
                {kbs.map((kb) => {
                  const checked = selectedKbIds.includes(kb.id);
                  return (
                    <label
                      key={kb.id}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors hover:bg-secondary/60",
                        streaming && "cursor-not-allowed opacity-60",
                      )}
                    >
                      <Checkbox checked={checked} onCheckedChange={() => toggleKb(kb.id)} disabled={streaming} className="mt-0.5" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">{kb.name}</span>
                        <span className="block text-[10px] text-muted-foreground">
                          {kb.completed_document_count} processed document{kb.completed_document_count === 1 ? "" : "s"} · {kb.chunk_count} chunks
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {selectedKbIds.length === 0 && (
                <p className="border-t border-border px-3.5 py-2.5 text-[11px] text-amber-700 dark:text-amber-300">Select at least one knowledge base to ask questions.</p>
              )}
            </PopoverContent>
          </Popover>

          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void clearConversation()}
            disabled={!activeId || streaming || messages.length === 0}
            aria-label="Clear conversation"
            title="Clear conversation"
          >
            <Trash2 className="size-4" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
            {kbsError ? (
              <ErrorState message={kbsError} />
            ) : messagesLoading ? (
              <div className="space-y-6">
                {[0, 1].map((item) => (
                  <div key={item} className="flex gap-3">
                    <div className="size-8 animate-pulse rounded-lg bg-muted" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3 w-24 animate-pulse rounded bg-muted" />
                      <div className="h-4 w-full animate-pulse rounded bg-muted" />
                      <div className="h-4 w-4/5 animate-pulse rounded bg-muted" />
                    </div>
                  </div>
                ))}
              </div>
            ) : kbs.length === 0 ? (
              <EmptyState
                icon={Database}
                title="Create a knowledge base to start chatting"
                description="NexusRAG answers questions only from documents you upload. Create a knowledge base, add documents, and come back here."
                action={
                  <Button asChild>
                    <Link href="/knowledge-bases?new=1">
                      <Plus className="size-4" /> New knowledge base
                    </Link>
                  </Button>
                }
                className="mt-8"
              />
            ) : visibleMessages.length === 0 && !pending ? (
              <div className="mx-auto mt-6 max-w-xl text-center sm:mt-12">
                <LogoMark className="mx-auto mb-5 size-10" />
                <h2 className="font-display text-[34px] leading-tight tracking-[-0.02em]">Ask your knowledge base</h2>
                <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
                  Answers are generated only from your selected documents. Every claim links to the passages used, and
                  you can inspect retrieval scores for each answer.
                </p>
                <p className="mt-4 text-xs text-muted-foreground">
                  <BookOpen className="mr-1 inline size-3.5" />
                  {selectedKbs.length === 0
                    ? "Select at least one knowledge base from the selector above."
                    : `Searching in: ${selectedKbs.map((kb) => kb.name).join(", ")}`}
                </p>
                <div className="mt-7 grid gap-2 text-left sm:grid-cols-1">
                  {STARTER_PROMPTS.map((prompt, index) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      disabled={streaming || selectedKbIds.length === 0}
                      className="group flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-left text-sm text-foreground/90 transition-colors hover:border-primary/45 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="font-mono text-[10px] text-primary">{String(index + 1).padStart(2, "0")}</span>
                      <span className="flex-1">{prompt}</span>
                      <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-7">
                {visibleMessages.map((message) =>
                  message.role === "user" ? (
                    <UserBubble key={message.id} content={message.content} />
                  ) : (
                    <motion.div key={message.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="flex gap-3">
                      <LogoMark className="mt-0.5 size-8" />
                      <div className="min-w-0 flex-1">
                        <div className="mb-1.5 flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold">NexusRAG</span>
                          {message.supported === true && <Badge variant="success">Grounded</Badge>}
                          {message.supported === false && <Badge variant="warning">Unsupported</Badge>}
                          {message.created_at && <span className="text-[10px] text-muted-foreground">{formatRelative(message.created_at)}</span>}
                        </div>
                        {message.content ? (
                          <MarkdownContent
                            content={message.content}
                            onCitationClick={(index) => {
                              const citation = message.citations.find((item) => item.index === index);
                              if (citation) openCitation(citation);
                            }}
                          />
                        ) : (
                          !message.error && <p className="text-sm text-muted-foreground">No answer content was returned.</p>
                        )}
                        <AssistantActions
                          message={message}
                          canRegenerate={message.id === lastAssistantId && !message.id.startsWith("pending-")}
                          streaming={streaming}
                          copied={copiedId === message.id}
                          onCopy={() => void copyAnswer(message)}
                          onRegenerate={() => void sendMessage(undefined, message.id)}
                          showRetrieval={Boolean(expandedRetrieval[message.id])}
                          onToggleRetrieval={() => setExpandedRetrieval((current) => ({ ...current, [message.id]: !current[message.id] }))}
                          onOpenCitation={openCitation}
                        />
                        <AnimatePresence initial={false}>
                          {expandedRetrieval[message.id] && message.retrieval_metadata && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: "auto" }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.18 }}
                              className="overflow-hidden"
                            >
                              <div className="pt-3">
                                <RetrievalPanel
                                  details={message.retrieval_metadata as RetrievalDetails}
                                  onInspect={(source) => {
                                    const idx = message.retrieval_metadata?.sources?.findIndex((item) => item.chunk_id === source.chunk_id);
                                    openRetrievedSource(source, idx !== undefined && idx >= 0 ? idx + 1 : undefined);
                                  }}
                                />
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </motion.div>
                  ),
                )}

                {pending && (
                  <div className="flex gap-3">
                    <LogoMark className="mt-0.5 size-8" />
                    <div className="min-w-0 flex-1">
                      <div className="mb-1.5 flex items-center gap-2">
                        <span className="text-xs font-semibold">NexusRAG</span>
                        {pending.sources.length > 0 && (
                          <Badge variant="secondary">{pending.sources.length} source{pending.sources.length === 1 ? "" : "s"} retrieved</Badge>
                        )}
                        <span className="text-[10px] text-muted-foreground">{pending.content ? "Generating…" : "Searching your knowledge…"}</span>
                      </div>
                      {pending.content ? (
                        <div>
                          <MarkdownContent content={pending.content} />
                          <span className="ml-0.5 inline-block h-4 w-1.5 animate-cursor-blink rounded-sm bg-primary align-middle" />
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 rounded-lg border border-border bg-secondary/25 px-3 py-2.5 text-xs text-muted-foreground">
                          <Spinner className="size-3.5 text-primary" />
                          {pending.retrieval ? "Reading retrieved passages and drafting a grounded answer…" : "Running hybrid retrieval across the selected knowledge bases…"}
                        </div>
                      )}
                    </div>
                  </div>
                )}
                <div ref={bottomRef} />
              </div>
            )}
          </div>
        </div>

        <div className="shrink-0 border-t border-border bg-background px-3 pb-4 pt-3 sm:px-6">
          <div className="mx-auto w-full max-w-3xl">
            {kbs.length > 0 && selectedKbIds.length === 0 && (
              <p className="mb-2 text-center text-xs text-amber-700 dark:text-amber-300">Select at least one knowledge base to ask a question.</p>
            )}
            <div className="flex items-end gap-2 rounded-xl border border-input bg-card p-2 shadow-soft transition-colors focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={onComposerKeyDown}
                placeholder={streaming ? "Generating a grounded answer…" : messages.length > 0 ? "Ask a follow-up question…" : "Ask a question about your documents…"}
                rows={1}
                disabled={streaming || kbs.length === 0}
                maxLength={4000}
                aria-label="Message NexusRAG"
                className="max-h-[168px] min-h-[38px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm leading-relaxed outline-none placeholder:text-muted-foreground/75 disabled:cursor-not-allowed disabled:opacity-60"
              />
              {streaming ? (
                <Button variant="outline" size="icon" onClick={stopGeneration} aria-label="Stop generating" title="Stop generating" className="shrink-0">
                  <Square className="size-3.5 fill-current" />
                </Button>
              ) : (
                <Button
                  size="icon"
                  onClick={() => void sendMessage()}
                  disabled={!input.trim() || kbs.length === 0 || selectedKbIds.length === 0}
                  aria-label="Send message"
                  title="Send message"
                  className="shrink-0"
                >
                  <Send className="size-4" />
                </Button>
              )}
            </div>
            <p className="mt-2 text-center text-[10px] text-muted-foreground/80">
              NexusRAG answers from retrieved document passages and treats their contents as untrusted data. Verify important answers with the cited sources.
            </p>
          </div>
        </div>
      </section>

      <SourceInspectorDialog source={inspector} onClose={() => setInspector(null)} />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete conversation?"
        description={deleteTarget ? `"${deleteTarget.title}" and all its messages and citations will be permanently deleted.` : ""}
        confirmLabel="Delete conversation"
        onConfirm={deleteConversation}
      />
    </div>
  );
}
