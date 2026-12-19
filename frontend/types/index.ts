export interface User {
  id: string;
  email: string;
  full_name: string;
  created_at: string;
}

export interface AuthSession {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: User;
}

export interface Workspace {
  id: string;
  name: string;
  description: string | null;
  owner_id: string;
  role: "owner" | "admin" | "member";
  knowledge_base_count: number;
  document_count: number;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceMember {
  id: string;
  workspace_id: string;
  user_id: string;
  role: string;
  email: string | null;
  full_name: string | null;
  created_at: string;
}

export interface KnowledgeBase {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
  document_count: number;
  completed_document_count: number;
  failed_document_count: number;
  processing_document_count: number;
  chunk_count: number;
  total_size_bytes: number;
}

export type DocumentStatus = "pending" | "processing" | "completed" | "failed";

export interface DocumentItem {
  id: string;
  kb_id: string;
  workspace_id: string;
  file_name: string;
  file_ext: string;
  mime_type: string;
  size_bytes: number;
  content_hash: string;
  status: DocumentStatus;
  error_message: string | null;
  page_count: number | null;
  chunk_count: number;
  processing_started_at: string | null;
  processing_completed_at: string | null;
  created_at: string;
  updated_at: string;
  kb_name?: string | null;
}

export interface UploadRejection {
  file_name: string;
  code: string;
  message: string;
}

export interface UploadResponse {
  documents: DocumentItem[];
  rejected: UploadRejection[];
}

export interface RetrievedSource {
  chunk_id: string;
  document_id: string;
  kb_id: string;
  file_name: string;
  content: string;
  page_number: number | null;
  chunk_index: number;
  source_location: string | null;
  score: number;
  vector_score: number | null;
  keyword_score: number | null;
  rerank_score: number | null;
}

export interface RetrievalMeta {
  strategy: string;
  top_k: number;
  retrieved_count: number;
  filtered_count: number;
  similarity_threshold: number;
  rerank_requested: boolean;
  rerank_applied: boolean;
  rerank_model: string | null;
  kb_ids: string[];
  document_ids: string[];
  retrieval_latency_ms: number;
  warnings: string[];
}

export interface RetrievalDetails extends RetrievalMeta {
  sources: RetrievedSource[];
  context_chunks?: number;
  context_tokens?: number;
  dropped_chunks?: number;
}

export interface Citation {
  index: number;
  chunk_id: string;
  document_id: string;
  kb_id: string;
  file_name: string;
  page_number: number | null;
  chunk_index: number;
  source_location: string | null;
  excerpt: string;
  score: number;
  cited: boolean;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  citations: Citation[];
  retrieval_metadata: RetrievalDetails | null;
  model: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  latency_ms: number | null;
  retrieval_latency_ms: number | null;
  supported: boolean | null;
  error: string | null;
  created_at: string;
}

export interface Conversation {
  id: string;
  workspace_id: string;
  user_id: string;
  title: string;
  kb_ids: string[];
  created_at: string;
  updated_at: string;
  message_count: number;
  last_message: string | null;
  messages?: ChatMessage[] | null;
}

export interface SearchResult extends RetrievedSource {
  kb_name: string | null;
  snippet: string;
  highlights: string[];
}

export interface SearchResponse {
  query: string;
  results: SearchResult[];
  metadata: RetrievalMeta;
}

export interface ChatQueryResponse {
  answer: string;
  supported: boolean;
  citations: Citation[];
  sources: RetrievedSource[];
  retrieval_metadata: RetrievalMeta;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  retrieval_latency_ms: number;
  response_latency_ms: number;
}

export interface DashboardTotals {
  knowledge_bases: number;
  documents: number;
  processed_documents: number;
  failed_documents: number;
  pending_documents: number;
  questions_asked: number;
  search_queries: number;
  avg_retrieval_latency_ms: number | null;
  avg_response_latency_ms: number | null;
}

export interface DailyCount {
  date: string;
  uploaded: number;
  processed: number;
  failed: number;
  queries: number;
  searches: number;
  failures: number;
}

export interface ActivityItem {
  id: string;
  type: string;
  title: string;
  description: string | null;
  created_at: string;
}

export interface DashboardOverview {
  totals: DashboardTotals;
  document_activity: DailyCount[];
  query_usage: DailyCount[];
  recent_knowledge_bases: Array<{
    id: string;
    name: string;
    description: string | null;
    document_count: number;
    created_at: string;
    updated_at: string;
  }>;
  recent_documents: Array<{
    id: string;
    file_name: string;
    status: DocumentStatus;
    kb_id: string;
    kb_name: string | null;
    chunk_count: number;
    size_bytes: number;
    created_at: string;
  }>;
  recent_activity: ActivityItem[];
  period_days: number;
}

export interface AnalyticsResponse {
  start_date: string;
  end_date: string;
  totals: DashboardTotals;
  daily: DailyCount[];
  latency: Array<{ date: string; retrieval_latency_ms: number | null; response_latency_ms: number | null }>;
  tokens: Array<{ date: string; prompt_tokens: number; completion_tokens: number; total_tokens: number }>;
  model_usage: Array<{ model: string; requests: number; total_tokens: number }>;
  failed_requests: number;
  failed_by_day: Array<{ date: string; failures: number }>;
  top_knowledge_bases: Array<{ kb_id: string; name: string; queries: number }>;
  ingestion_by_status: Record<string, number>;
}

export interface EvaluationCase {
  id: string;
  dataset_id: string;
  question: string;
  expected_answer: string;
  expected_keywords: string[];
  document_ids: string[];
  created_at: string;
}

export interface EvaluationDataset {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  case_count: number;
  cases?: EvaluationCase[] | null;
}

export interface EvaluationResult {
  id: string;
  run_id: string;
  case_id: string | null;
  question: string;
  expected_answer: string;
  generated_answer: string | null;
  contexts: RetrievedSource[];
  citations: Citation[];
  measured_metrics: Record<string, number | null> | null;
  judge_metrics: Record<string, number | string | null> | null;
  judge_error: string | null;
  retrieval_latency_ms: number | null;
  response_latency_ms: number | null;
  prompt_tokens: number;
  completion_tokens: number;
  error: string | null;
  created_at: string;
}

export interface EvaluationRun {
  id: string;
  workspace_id: string;
  dataset_id: string;
  dataset_name: string | null;
  status: "pending" | "running" | "completed" | "failed";
  config: Record<string, any>;
  measured_metrics: Record<string, number | null> | null;
  judge_metrics: Record<string, number | string | null> | null;
  case_count: number;
  completed_cases: number;
  error: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface EvaluationRunDetail extends EvaluationRun {
  results: EvaluationResult[];
}

export interface HealthStatus {
  status: string;
  database: string;
  llm_provider: string;
  llm_configured: boolean;
  rerank_enabled: boolean;
  celery_enabled: boolean;
  redis_enabled: boolean;
  environment: string;
}
