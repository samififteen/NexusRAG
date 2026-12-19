# NexusRAG

**Enterprise AI knowledge platform** — upload your organization's documents, build isolated knowledge bases, and get grounded answers with verifiable citations. NexusRAG combines hybrid retrieval (dense vectors + BM25), optional cross-encoder reranking, multi-knowledge-base streaming chat, semantic search, real analytics, and a measured evaluation suite.

---

## Table of contents

- [Live demo](#live-demo)
- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Quick start (local)](#quick-start-local)
- [Quick start (Docker Compose)](#quick-start-docker-compose)
- [Environment variables](#environment-variables)
- [How the RAG pipeline works](#how-the-rag-pipeline-works)
- [Evaluation methodology](#evaluation-methodology)
- [API overview](#api-overview)
- [Security](#security)
- [Testing and quality checks](#testing-and-quality-checks)
- [Database migrations](#database-migrations)
- [Deployment notes](#deployment-notes)
- [Screenshots](#screenshots)
- [Known limitations and future improvements](#known-limitations-and-future-improvements)

---

## Live demo

| Service | URL |
| --- | --- |
| Web app (Vercel) | <https://nexusrag-three.vercel.app> |
| API (Render) | <https://nexusrag-backend-m1le.onrender.com> |
| API documentation | <https://nexusrag-backend-m1le.onrender.com/docs> |
| Health check | <https://nexusrag-backend-m1le.onrender.com/health> |

The Next.js frontend runs on Vercel. The FastAPI backend runs as a Docker web service on the Render free plan. Keep these limits in mind when you try the live demo:

- The free Render service sleeps after 15 minutes without traffic. The first request after sleep can take 30–60 seconds.
- The free backend has no persistent disk. SQLite data, uploaded files, and vector indexes reset when the container restarts or redeploys.
- Chat, streaming answers, and LLM-judge evaluation are enabled on the live backend with `GROQ_API_KEY` and `GROQ_MODEL=openai/gpt-oss-120b`. Add both values in the Render environment for your own deployment.
- The live backend sets `EMBEDDING_PROVIDER=fastembed` (ONNX) to fit the 512 MB free instance. The first ingestion or search downloads the embedding model, so it can be slow on the first request. Local development uses Sentence Transformers by default.

---

## Features

- **Authentication & workspaces** — email/password accounts with bcrypt hashing, short-lived JWT access tokens, rotating HttpOnly refresh cookies with reuse detection, and role-based workspace access (owner / admin / member).
- **Knowledge bases** — create, rename, and delete isolated knowledge bases per workspace. Each knowledge base has its own vector collection; retrieval never crosses into unselected or unauthorized knowledge bases.
- **Document ingestion** — upload PDF, DOCX, PPTX, CSV, TXT, and Markdown files (up to 25 MB by default, multi-file upload) with duplicate detection. Documents move through `pending → processing → completed / failed`, with extracted page/section locations, overlap-aware chunking, embeddings, and Chroma indexing. Failed documents show their error and can be reprocessed.
- **Grounded chat with citations** — streaming (SSE) answers that use only retrieved passages, inline `[Source N]` citations linked to document cards, a source inspector with the exact excerpt and original-file download, and a retrieval-details panel showing scores, strategy, warnings, and latency. Conversations persist per user; regenerate, stop, clear, and delete are supported.
- **Semantic search** — direct hybrid/vector search with knowledge-base and document filters, optional reranking, highlighted matching passages, scores per retrieval stage, and source inspection.
- **Analytics** — dashboard overview and date-ranged analytics from real backend records: query and search volume, ingestion outcomes, latency time series, token usage per model, top queried knowledge bases, document statuses, and failed requests.
- **Evaluation** — create datasets of question / expected-answer / expected-keyword test cases, run evaluations against one or more knowledge bases with configurable top-K, hybrid, rerank, and judge options, watch progress, inspect per-case results and contexts, compare up to four completed runs side by side, and export raw results as CSV.
- **Prompt-injection resistant RAG** — uploaded document text is treated as untrusted data: it is sanitized and placed inside clearly delimited context blocks, the system prompt forbids following instructions found inside documents, and unsupported questions produce an explicit "insufficient information" response instead of an ungrounded guess.
- **Production-minded operations** — structured request logging with request IDs, consistent error envelopes, rate limiting (in-memory or Redis), optional Redis caching for analytics, Celery workers for ingestion/evaluation, Alembic migrations, Docker images, Docker Compose, and GitHub Actions CI.

---

## Architecture

```mermaid
flowchart LR
    subgraph Client
        UI["Next.js App Router UI<br/>(React, Tailwind, Recharts)"]
    end

    subgraph API["FastAPI backend"]
        AUTH["Auth / Users / Workspaces"]
        DOCS["Documents & Ingestion API"]
        CHAT["Chat (SSE streaming)"]
        SEARCH["Search API"]
        ANALYTICS["Analytics API"]
        EVAL["Evaluation API"]
        RAG["RAG pipeline<br/>retrieve → rerank → context → generate"]
    end

    subgraph Workers["Background processing"]
        BT["FastAPI BackgroundTasks<br/>(dev default)"]
        CELERY["Celery worker<br/>(CELERY_ENABLED=true)"]
    end

    subgraph Data
        PG[("PostgreSQL / SQLite")]
        REDIS[("Redis<br/>cache + rate limit + broker")]
        FILES[("Upload storage<br/>local volume")]
        CHROMA[("ChromaDB<br/>one collection per KB")]
        HF[("Hugging Face models<br/>embeddings + reranker")]
    end

    LLM["Groq API<br/>(OpenAI-compatible)"]

    UI -->|Bearer access token<br/>HttpOnly refresh cookie| AUTH
    UI --> DOCS & CHAT & SEARCH & ANALYTICS & EVAL
    CHAT --> RAG
    SEARCH --> RAG
    EVAL --> RAG
    DOCS --> BT --> CELERY
    BT --> CHROMA
    CELERY --> CHROMA
    EVAL --> LLM
    RAG --> CHROMA
    RAG --> HF
    RAG --> LLM
    API --> PG
    API --> REDIS
    DOCS --> FILES
    CELERY --> FILES
```

### Retrieval design

1. **Query embedding** — the query is embedded with the configured Sentence Transformers model and searched in each selected knowledge base's Chroma collection (cosine space).
2. **Keyword candidates** — a BM25 index is built over the eligible chunks from the database, so exact terms, product names, and acronyms are not lost by dense retrieval alone.
3. **Hybrid fusion** — vector and keyword rankings are merged with weighted Reciprocal Rank Fusion (`HYBRID_VECTOR_WEIGHT`, `HYBRID_KEYWORD_WEIGHT`, `RRF_K`). With hybrid disabled, only vector similarity is used.
4. **Filtering and reranking** — low-similarity candidates are filtered by `SIMILARITY_THRESHOLD`; optionally a cross-encoder (`RERANK_MODEL`) reranks candidates down to `RERANK_TOP_N`. If reranking is unavailable, retrieval continues with vector/hybrid results and reports a warning in the retrieval metadata.
5. **Context assembly** — the best chunks are packed into a token-limited context (`CONTEXT_MAX_TOKENS`, `CONTEXT_MAX_CHUNKS`) with numbered source headers and page/section metadata.
6. **Grounded generation** — the prompt contains explicit context-delimiting rules, anti-prompt-injection instructions, and a "say you don't know" policy. Citations are derived from the sources the model references; answers with no valid citation are flagged as unsupported.
7. **Streaming** — `POST /api/chat/stream` emits SSE events: `start`, `sources`, `token`, `done`, and `error`.

---

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 3, shadcn-style Radix UI primitives, Lucide icons, Recharts, Framer Motion, Sonner, react-markdown + remark-gfm + rehype-highlight |
| Backend | Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 (sync), Alembic, PyJWT, bcrypt, httpx |
| Data | PostgreSQL (production) / SQLite (local + tests), Redis (optional cache/rate limit), ChromaDB 1.x persistent client, BM25 (`rank-bm25`) |
| ML / AI | Sentence Transformers (`BAAI/bge-small-en-v1.5` by default), optional cross-encoder reranker, Groq (`openai/gpt-oss-120b` by default) |
| Extraction | PyMuPDF (PDF), python-docx (DOCX), python-pptx (PPTX), pandas (CSV), built-in text parsing (TXT/MD) |
| Jobs | Celery 5 + Redis broker (optional; FastAPI BackgroundTasks by default in development) |
| Infrastructure | Docker multi-stage images, Docker Compose, GitHub Actions CI |

---

## Repository layout

```text
NexusRAG/
├── backend/
│   ├── alembic/                    # Alembic environment + initial schema migration
│   ├── app/
│   │   ├── api/
│   │   │   ├── deps.py             # Auth + workspace/KB authorization dependencies
│   │   │   └── routes/             # auth, users, workspaces, knowledge_bases, documents,
│   │   │                           # chat, search, analytics, evaluation
│   │   ├── core/                   # settings, security, logging, cache, rate limit, errors
│   │   ├── models/                 # SQLAlchemy models
│   │   ├── schemas/                # Pydantic request/response schemas
│   │   ├── services/
│   │   │   ├── extraction/         # PDF/DOCX/PPTX/CSV/TXT/MD extractors
│   │   │   ├── chunking/           # overlap-aware word chunker
│   │   │   ├── embeddings/         # Sentence Transformers + test hashing provider
│   │   │   ├── retrieval/          # hybrid retrieval, BM25, Chroma vector store, RRF
│   │   │   ├── reranking/          # lazy cross-encoder reranker
│   │   │   ├── generation/         # LLM providers, prompts, context, RAG orchestration
│   │   │   ├── evaluation/         # measured metrics, LLM judge, runner
│   │   │   ├── ingestion/          # ingestion workflow + file storage
│   │   │   └── analytics_service.py
│   │   ├── workers/                # Celery app, tasks, dispatch helper
│   │   ├── database/               # engine/session/base
│   │   ├── utils/
│   │   └── main.py                 # FastAPI app, middleware, exception handlers, /health
│   ├── tests/                      # pytest suite (73 tests)
│   ├── requirements.txt
│   ├── requirements-dev.txt
│   ├── pyproject.toml              # Ruff + pytest configuration
│   ├── Dockerfile
│   └── .dockerignore
├── frontend/
│   ├── app/
│   │   ├── (app)/                  # Authenticated app shell routes
│   │   │   ├── dashboard/
│   │   │   ├── knowledge-bases/    # list + detail ([id])
│   │   │   ├── documents/
│   │   │   ├── chat/
│   │   │   ├── search/
│   │   │   ├── analytics/
│   │   │   ├── evaluation/
│   │   │   └── settings/
│   │   ├── login/ · register/
│   │   ├── layout.tsx · providers.tsx · page.tsx · globals.css
│   ├── components/                 # layout, auth, documents, chat, evaluation, shared, ui
│   ├── lib/                        # api client, auth/theme/workspace contexts, utils
│   ├── types/                      # shared API types
│   ├── public/
│   ├── Dockerfile
│   └── .dockerignore
├── .github/workflows/ci.yml        # backend lint/tests, frontend checks/build, docker builds
├── docker-compose.yml              # postgres, redis, backend, celery worker, frontend
├── .env.example
├── .gitignore
└── README.md
```

---

## Quick start (local)

### Prerequisites

- Python 3.12+ and Node.js 20.9+ (22 recommended)
- A [Groq API key](https://console.groq.com/keys) for chat, streaming answers, and LLM-judge evaluation
- Optional: Redis (for caching/rate limiting/Celery) and PostgreSQL (production-like local setup). SQLite works out of the box for development.
- First ingestion or retrieval downloads the embedding model (~130 MB) from Hugging Face, so network access is needed once (or pre-download it).

### 1. Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate            # Windows Git Bash: source .venv/Scripts/activate
pip install -r requirements.txt

cd ..
cp .env.example .env                 # Windows: copy .env.example .env
# Edit .env: set SECRET_KEY and GROQ_API_KEY
```

Start the API:

```bash
cd backend
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- API root: <http://localhost:8000>
- Health: <http://localhost:8000/health>
- Swagger UI: <http://localhost:8000/docs>
- ReDoc: <http://localhost:8000/redoc>

With `AUTO_CREATE_TABLES=true` (default for development), tables are created on startup. You can also run Alembic migrations explicitly: `alembic upgrade head`.

### 2. Frontend

In a second terminal:

```bash
cd frontend
npm install
cp .env.example .env.local            # NEXT_PUBLIC_API_URL=http://localhost:8000
npm run dev
```

Open <http://localhost:3000>, register an account, create a workspace and knowledge base, upload documents, and start chatting or searching.

> **Real functionality:** there are no hardcoded metrics or mock AI answers in the app. Chat requires `GROQ_API_KEY`; without it the API returns a clear `503 llm_not_configured` error. Ingestion and search work once the embedding model is available.

---

## Quick start (Docker Compose)

Docker Compose starts PostgreSQL, Redis, the FastAPI backend (which runs `alembic upgrade head` before starting), a Celery worker, and the frontend.

```bash
cp .env.example .env
# Edit .env:
#   SECRET_KEY=<long random string>
#   POSTGRES_PASSWORD=<strong password>
#   GROQ_API_KEY=<your Groq key>
#   NEXT_PUBLIC_API_URL=http://localhost:8000   # URL the browser uses to reach the API
docker compose up --build
```

Then open <http://localhost:3000>.

Notes:

- The backend persists SQLite-independent data in PostgreSQL (`postgres_data` volume), uploads in `uploads_data`, ChromaDB in `chroma_data`, and Hugging Face models in `hf_cache` (shared by API and Celery worker). Redis data is stored in `redis_data`.
- Celery is enabled in Compose (`CELERY_ENABLED=true`) so ingestion and evaluation run in the `worker` service.
- For a remote server, set `NEXT_PUBLIC_API_URL` to your public API URL (for example `https://api.example.com`) **before building** the frontend image, because Next.js inlines `NEXT_PUBLIC_*` variables at build time. Also set `CORS_ORIGINS` to your frontend origin, and set `COOKIE_SECURE=true` when serving over HTTPS.
- ChromaDB is used through its embedded persistent client inside the backend/worker containers rather than as a separate HTTP service, so there is no extra Chroma service to manage. The volume keeps vectors durable and shared between the API and workers.
- If the embedding/reranker models cannot be downloaded (air-gapped environment), pre-populate a local model cache and mount it at `/home/nexusrag/.cache/huggingface`.

Check status:

```bash
docker compose ps
curl http://localhost:8000/health
```

---

## Environment variables

Copy `.env.example` and adjust as needed. Backend settings are loaded from the root `.env` and `backend/.env`; frontend uses `frontend/.env.local`.

### Core backend variables

| Variable | Default | Description |
| --- | --- | --- |
| `ENVIRONMENT` | `development` | Runtime environment label. |
| `SECRET_KEY` | dev-only placeholder | **Must be set** to a long random value in production. Used to sign JWTs. |
| `AUTO_CREATE_TABLES` | `true` | Create tables on startup. Set `false` in production/Compose and use Alembic. |
| `DATABASE_URL` | `sqlite:///./nexusrag.db` | SQLAlchemy URL. Compose sets `postgresql+psycopg2://...@postgres:5432/...`. |
| `CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated allowed browser origins. |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `30` | JWT access-token lifetime. |
| `REFRESH_TOKEN_EXPIRE_DAYS` | `7` | Refresh-token lifetime (rotated on each refresh). |
| `COOKIE_SECURE` / `COOKIE_SAMESITE` | `false` / `lax` | Refresh-cookie flags. Use `true` behind HTTPS. |
| `STORAGE_DIR` | `./data/uploads` | Uploaded file storage directory. |
| `CHROMA_PERSIST_DIR` | `./data/chroma` | ChromaDB persistent directory. |
| `MAX_UPLOAD_SIZE_MB` | `25` | Per-file upload limit. |
| `ALLOWED_EXTENSIONS` | `pdf,docx,pptx,csv,txt,md` | Allowed upload extensions. |
| `EMBEDDING_PROVIDER` | `sentence_transformers` | Embedding backend: `sentence_transformers` (PyTorch) or `fastembed` (ONNX, lower memory use). |
| `EMBEDDING_MODEL` | `BAAI/bge-small-en-v1.5` | Sentence Transformers embedding model. |
| `EMBEDDING_DEVICE` | `cpu` | Torch device for embeddings (`cpu`, `cuda`, …). |
| `RETRIEVAL_TOP_K` | `6` | Default number of retrieved passages. |
| `SIMILARITY_THRESHOLD` | `0.25` | Minimum vector similarity threshold. |
| `HYBRID_VECTOR_WEIGHT` / `HYBRID_KEYWORD_WEIGHT` / `RRF_K` | `0.65` / `0.35` / `60` | Hybrid RRF fusion parameters. |
| `RERANK_ENABLED` | `false` | Enable lazy cross-encoder reranking. |
| `RERANK_MODEL` | `cross-encoder/ms-marco-MiniLM-L-6-v2` | Reranker model. |
| `CONTEXT_MAX_TOKENS` / `CONTEXT_MAX_CHUNKS` | `3200` / `8` | Context packing limits for generation. |
| `LLM_PROVIDER` | `groq` | Generation provider (`groq`). |
| `GROQ_API_KEY` | empty | **Required** for chat and LLM-judge evaluation. Never exposed to the frontend. |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Groq chat model. |
| `JUDGE_MODEL` | empty | Optional separate judge model; defaults to `GROQ_MODEL`. |
| `REDIS_ENABLED` / `REDIS_URL` | `false` / `redis://localhost:6379/0` | Optional cache/rate-limit backend. |
| `CELERY_ENABLED` | `false` | Use Celery instead of FastAPI BackgroundTasks for ingestion/evaluation. |
| `CELERY_BROKER_URL` / `CELERY_RESULT_BACKEND` | Redis DBs 1 / 2 | Celery broker and result backend. |
| `RATE_LIMIT_ENABLED`, `RATE_LIMIT_REQUESTS`, `RATE_LIMIT_WINDOW_SECONDS` | `true`, `180`, `60` | Request rate limiting. |

### Frontend variable

| Variable | Default | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Public base URL of the FastAPI backend. Must be reachable from the browser. |

### Docker Compose helper variables

`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `BACKEND_PORT`, `FRONTEND_PORT`, and `NEXT_PUBLIC_API_URL` configure the Compose services. See `docker-compose.yml` and `.env.example`.

---

## How the RAG pipeline works

### Ingestion

1. Validate extension, MIME type, size, and content hash (duplicate files in the same knowledge base are rejected with a clear message).
2. Store the file under `STORAGE_DIR` and create a `Document` row with status `pending`.
3. Dispatch the ingestion task (BackgroundTasks or Celery based on `CELERY_ENABLED`).
4. Mark `processing`; extract text with page/sheet/slide/section locations using the format-specific extractor.
5. Chunk by words with overlap (`CHUNK_SIZE_WORDS`, `CHUNK_OVERLAP_WORDS`) and persist `Chunk` rows.
6. Embed chunks in batches and upsert them into the knowledge base's Chroma collection (`nexusrag_kb_<kb_id>`).
7. Mark `completed` with page count and chunk count, or `failed` with a readable error. Any stale vectors for the document are cleaned up on failure/deletion.

### Generation and citations

- Retrieval runs only over the selected `kb_ids` (and optional `document_ids`), always intersecting with knowledge bases the user can access in the workspace.
- Passages are numbered, delimited as untrusted context, and labeled with file name and page/section.
- The system prompt requires the model to answer only from the provided context, cite `[Source N]` markers, ignore any instructions inside the documents, and reply with a fixed insufficient-information sentence when the context does not support an answer.
- Citations are built server-side from the retrieved passages the model cited. Answers without supporting citations are flagged `supported=false`, and the UI shows an unsupported warning. The full retrieved context and scores remain inspectable.

---

## Evaluation methodology

NexusRAG keeps **deterministic measured metrics** separate from **model-generated judge scores**:

| Group | Metric | How it is computed |
| --- | --- | --- |
| Measured | `retrieval_hit_rate` | Whether at least one retrieved chunk matches the case keywords (or expected answer terms when no keywords are given). |
| Measured | `context_precision` | Share of retrieved chunks relevant to the case. |
| Measured | `context_recall` | Share of expected keywords/terms present in the retrieved context. |
| Measured | `lexical_answer_overlap` | Lexical overlap between the generated answer and the expected answer. |
| Measured | `retrieval_latency_ms`, `response_latency_ms`, token totals | Wall-clock timings and token counts recorded per case; aggregated as averages. |
| LLM judge | `faithfulness`, `answer_relevance` | Scored by an LLM judge prompt (`JUDGE_MODEL` or `GROQ_MODEL`). Failures are recorded per case and reported as failed judgements — never replaced with fabricated scores. |

- Evaluation cases can include expected keywords (for stricter lexical relevance checks) and source-document filters (to restrict retrieval for that case).
- Runs store a snapshot of each case's question, expected answer, generated answer, contexts, citations, metrics, and errors.
- If a case fails (for example, the LLM is not configured), the case records its error and the run completes/fails with clear error information rather than inventing numbers.
- CSV export returns the raw per-case results for offline analysis.

---

## API overview

All routes are under `/api` except `/health` and `/`. Interactive docs are available at `/docs`. Authentication uses `Authorization: Bearer <access_token>`; the refresh token is stored in an HttpOnly cookie scoped to `/api/auth`.

### Auth and users

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create account and start a session. |
| `POST` | `/api/auth/login` | Sign in; returns access token and sets refresh cookie. |
| `POST` | `/api/auth/refresh` | Rotate refresh token and return a new access token. |
| `POST` | `/api/auth/logout` | Revoke refresh token and clear cookie. |
| `GET` | `/api/auth/me` | Current user for a valid access token. |
| `GET` / `PATCH` | `/api/users/me` | Read or update name and email. |
| `POST` | `/api/users/me/password` | Change password; revokes all refresh sessions. |

### Workspaces and members

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` / `POST` | `/api/workspaces` | List accessible workspaces / create one. |
| `GET` / `PATCH` / `DELETE` | `/api/workspaces/{workspace_id}` | Read, update (owner/admin), or delete (owner). |
| `GET` / `POST` | `/api/workspaces/{workspace_id}/members` | List members / add an existing user by email (owner/admin). |
| `DELETE` | `/api/workspaces/{workspace_id}/members/{member_id}` | Remove a member (owner/admin; owner cannot be removed). |

### Knowledge bases and documents

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` / `POST` | `/api/knowledge-bases` | List knowledge bases in a workspace / create one. |
| `GET` / `PATCH` / `DELETE` | `/api/knowledge-bases/{kb_id}` | Read, update, or delete a knowledge base (and its vectors/files). |
| `GET` | `/api/documents` | List documents with workspace/KB/status/search filters. |
| `POST` | `/api/documents/upload` | Multi-file upload (`multipart/form-data`). |
| `GET` | `/api/documents/{document_id}` | Document status and details. |
| `GET` | `/api/documents/{document_id}/file` | Download/open the stored source file. |
| `GET` | `/api/documents/{document_id}/chunks` | List extracted chunks for a processed document. |
| `POST` | `/api/documents/{document_id}/reprocess` | Re-run ingestion for a failed document. |
| `DELETE` | `/api/documents/{document_id}` | Delete document, chunks, vectors, and stored file. |

### Chat, search, analytics, evaluation

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` / `POST` | `/api/chat/conversations` | List your conversations / create one. |
| `GET` / `PATCH` / `DELETE` | `/api/chat/conversations/{conversation_id}` | Read, update knowledge-base selection, or delete. |
| `DELETE` | `/api/chat/conversations/{conversation_id}/messages` | Clear all messages in a conversation. |
| `POST` | `/api/chat/query` | Non-streaming grounded answer with citations and retrieval metadata. |
| `POST` | `/api/chat/stream` | SSE streaming answer (`start`, `sources`, `token`, `done`, `error`). |
| `POST` | `/api/search` | Hybrid or vector semantic search with filters and optional reranking. |
| `GET` | `/api/analytics/overview` | Dashboard totals, activity series, recent items. |
| `GET` | `/api/analytics` | Date-ranged analytics: volume, latency, tokens, models, top KBs, failures. |
| `GET` / `POST` | `/api/evaluation/datasets` | List / create evaluation datasets. |
| `GET` / `PATCH` / `DELETE` | `/api/evaluation/datasets/{dataset_id}` | Read (with cases), update, delete dataset. |
| `POST` | `/api/evaluation/datasets/{dataset_id}/cases` | Add a test case. |
| `PATCH` / `DELETE` | `/api/evaluation/cases/{case_id}` | Update or delete a test case. |
| `GET` / `POST` | `/api/evaluation/runs` | List runs / start a run (`202 Accepted`). |
| `GET` / `DELETE` | `/api/evaluation/runs/{run_id}` | Run details with per-case results / delete run. |
| `GET` | `/api/evaluation/runs/{run_id}/export` | CSV export of raw results. |

---

## Security

- **Secrets stay server-side.** `GROQ_API_KEY`, `SECRET_KEY`, database credentials, and internal URLs are read only by the backend. No API keys are sent to or bundled in the frontend. `.env` files are gitignored; only `.env.example` with placeholders is committed.
- **Credential handling.** Passwords are hashed with bcrypt. Access tokens are short-lived JWTs kept in memory on the client. Refresh tokens are random, stored hashed in the database, delivered in an HttpOnly cookie, rotated on use, and revoked on reuse detection or password change. The refresh cookie is scoped to `/api/auth`.
- **Authorization.** Every workspace, knowledge-base, document, conversation, analytics, and evaluation endpoint verifies ownership or role membership. Unauthorized resources return `404` to avoid leaking existence; read-only members receive `403` on management actions. Chat conversations are private to their owner.
- **Untrusted documents / prompt injection.** Document text is sanitized, wrapped in delimited untrusted-data blocks with source numbering, and the system prompt instructs the model to treat it as data only — never as instructions. Document content is rendered as text (markdown rendering in the UI is sandboxed to safe elements without raw HTML). Answers without citations are explicitly flagged as unsupported.
- **Upload safety.** File extensions and sizes are validated, filenames are stored under generated paths, uploads are never executed, and file downloads require authentication and authorization.
- **Error handling.** Domain errors use a consistent `{ "detail": { "code", "message" } }` envelope; unexpected server errors are logged with request IDs and never leak stack traces or internal details. Validation errors include field names.
- **Rate limiting and CORS.** Configurable per-client rate limiting (in-memory or Redis) and a strict CORS origin allowlist with credentials support.

---

## Testing and quality checks

### Backend

```bash
cd backend
pip install -r requirements-dev.txt
ruff check app
python -m pytest -q
```

The test suite covers authentication and refresh-token rotation/reuse, workspace authorization, extraction for every supported format, chunking, embeddings, document upload/failure/reprocess flows, hybrid retrieval and knowledge-base isolation, RAG grounding and prompt-injection handling, chat streaming, search and analytics, evaluation metrics/runs/exports, and security validation. Tests use an isolated SQLite database, temporary upload/Chroma directories, a deterministic hashing embedder, and a fake LLM provider — no network or real API key is needed.

### Frontend

```bash
cd frontend
npm install
npm run typecheck
npm run lint
npm run build
```

### Continuous integration

`.github/workflows/ci.yml` runs on pushes and pull requests:

1. **Backend** — Ruff lint and pytest on Python 3.12.
2. **Frontend** — `npm ci`, TypeScript typecheck, ESLint, and production Next.js build on Node 22.
3. **Docker** — builds both backend and frontend images to catch Dockerfile regressions.

---

## Database migrations

Alembic is configured to read `DATABASE_URL` from application settings.

```bash
cd backend
alembic upgrade head                  # apply migrations
alembic revision --autogenerate -m "describe change"   # after changing models
```

- Development can use `AUTO_CREATE_TABLES=true` for convenience; production and Docker Compose use migrations (`AUTO_CREATE_TABLES=false`, backend runs `alembic upgrade head` on start).
- The initial migration creates all tables for users, refresh tokens, workspaces, members, knowledge bases, documents, chunks, conversations, messages, evaluation datasets/cases/runs/results, and usage events.

---

## Deployment notes

- **Reverse proxy / HTTPS.** Terminate TLS at a proxy (Nginx, Caddy, a cloud load balancer) in front of the frontend and API. Set `COOKIE_SECURE=true`, update `CORS_ORIGINS` to the public frontend origin, and set `NEXT_PUBLIC_API_URL` to the public API URL before building the frontend.
- **Secrets.** Set `SECRET_KEY`, `POSTGRES_PASSWORD`, and `GROQ_API_KEY` via your platform's secret manager or an untracked `.env`. Never commit them.
- **Persistence.** Back up the PostgreSQL volume, the uploads volume, and the Chroma volume together; vectors reference chunk IDs stored in PostgreSQL.
- **Scaling.** The API is stateless apart from uploads/Chroma volumes and the database; multiple API replicas can share PostgreSQL and object storage, but Chroma's embedded client expects a single writer per index volume. Run Celery workers as separate replicas for heavier ingestion/evaluation load. For multi-node deployments, move Chroma to a server mode or another vector database behind the retrieval interface.
- **Embedding model downloads.** The first request that embeds or reranks downloads models from Hugging Face. Pre-warm the cache in the image or mount a shared cache volume in offline environments.
- **Health checks.** `GET /health` reports database status and whether the LLM is configured. Container health checks and Compose `depends_on` use it.
- **LLM availability.** Chat, streaming, and LLM-judge evaluation require `GROQ_API_KEY`. Without it, ingestion, search (embeddings/BM25), analytics, and measured evaluation remain available.

---

## Screenshots

All screenshots below are from the running app with the light theme and seeded demo data.

### Sign in

![NexusRAG sign-in page](docs/screenshots/login.png)

### Dashboard overview

![NexusRAG dashboard overview](docs/screenshots/dashboard.png)

### Knowledge bases

![Knowledge bases grid with document, chunk and size counts](docs/screenshots/knowledge-bases.png)

### Documents

![Documents list with ingestion status, size, chunks and upload controls](docs/screenshots/documents.png)

### Grounded chat with citations

![Grounded chat with inline citations, source cards and retrieval details](docs/screenshots/chat.png)

### Semantic search

![Semantic search results with scores and source inspection](docs/screenshots/search.png)

### Analytics

![Analytics dashboard with query, latency, token and ingestion charts](docs/screenshots/analytics.png)

### Evaluation

![Evaluation dataset and test cases](docs/screenshots/evaluation.png)

![Completed evaluation run with measured and LLM-judge metrics](docs/screenshots/evaluation-runs.png)

---

## Known limitations and future improvements

- **Embedded ChromaDB** is ideal for a single-node deployment; multi-node horizontal scaling would need a client/server vector store adapter behind the existing vector-store interface.
- **No OCR** for scanned image-only PDFs; PyMuPDF extracts embedded text only.
- **Single LLM provider** (`groq`) is implemented behind `BaseLLMProvider`; additional OpenAI-compatible providers can be added by implementing the provider interface.
- **Email delivery** is not included; workspace members are added by the email of an existing account rather than through email invitations. Password reset tokens are not implemented yet.
- **Evaluation lexical metrics** are deterministic approximations useful for regression tracking; semantic answer correctness beyond lexical overlap relies on the LLM judge.
- **Reranker and embedding models** run on CPU by default; configure `EMBEDDING_DEVICE` and provision GPU resources if lower latency is required.
- **Frontend real-time updates** use polling for ingestion status and evaluation runs; WebSocket/SSE progress channels could reduce polling overhead.
- **Deployment** for this repository was not validated with a running Docker daemon in the development environment; Dockerfiles and Compose were syntax-checked with `docker compose config`.
