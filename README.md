# myagent

A modular, extensible LLM Agent framework built with Python. `myagent` provides a FastAPI backend, a Next.js chat interface, durable multi-user sessions, skill-based capability extension, RAG document retrieval, and a local CLI — all backed by an OpenAI-compatible model provider of your choice.

---

## Table of Contents

- [Architecture](#architecture)
- [Services](#services)
- [Features](#features)
- [Skills](#skills)
- [Tools](#tools)
- [API Endpoints](#api-endpoints)
- [Quick Start (Docker Compose)](#quick-start-docker-compose)
- [Manual Setup](#manual-setup)
- [Environment Variables](#environment-variables)
- [Development History](#development-history)
- [Design Principles](#design-principles)

---

## Architecture

```
                         Browser / External App
                                  |
                         ┌────────▼────────┐
                         │   Next.js Web   │  :3000
                         │   (web/)        │
                         └────────┬────────┘
                                  │ HTTP
                         ┌────────▼────────┐
                         │  FastAPI (api)  │  :5000
                         │  myagent-api    │
                         └──┬──────────┬───┘
                            │          │
              ┌─────────────▼──┐  ┌────▼──────────────┐
              │  Session Mgr   │  │  Agent (AI SDK)    │
              │  SQLite        │  │  Tool + Skill Loop │
              └────────────────┘  └──┬──────────────┬──┘
                                     │              │
                     ┌───────────────▼──┐  ┌────────▼────────────┐
                     │  Tool Registry   │  │  MCP Servers         │
                     │  (filesystem,    │  │  (SearXNG web search)│
                     │   persona, RAG,  │  └─────────────────────┘
                     │   skills)        │
                     └───────┬──────────┘
                             │
              ┌──────────────▼──────────────┐
              │  Vector Service  :8000       │
              │  (HuggingFace embeddings)   │
              └──────────────┬──────────────┘
                             │
              ┌──────────────▼──────────────┐
              │  Qdrant  :6333               │
              │  (vector store)              │
              └─────────────────────────────┘

              ┌──────────────────────────────┐
              │  SearXNG  :8080              │
              │  (private web search)        │
              └──────────────────────────────┘
```

**Data stores:**
- `~/.myagent/sessions.sqlite3` — session history, turns, audit events
- `~/.myagent/auth.sqlite3` — accounts, hashed tokens
- `~/.myagent/settings.sqlite3` — per-user model/provider settings (API keys encrypted)
- `qdrant_storage` Docker volume — document embeddings

---

## Services

| Service | Image / Build | Default Port | Purpose |
|---|---|---|---|
| `api` | `./` (Python) | `127.0.0.1:5000` | FastAPI agent backend |
| `web` | `./web` (Next.js) | `0.0.0.0:3000` | Chat UI (BFF pattern) |
| `vector-service` | `./services/vector-service` | internal `8000` | Embedding + retrieval service |
| `qdrant` | `qdrant/qdrant:v1.15.1` | `127.0.0.1:6333` | Vector database |
| `searxng` | `searxng/searxng:2026.11.9` | `127.0.0.1:8080` | Private web search (MCP) |

---

## Features

### Agent & Skill System
- **Iterative tool-calling agent loop** — the LLM decides which tools and skills to invoke on each turn.
- **Skill discovery and loading** — the agent calls `list_skills` and `load_skill` to fetch Markdown instruction sets at runtime; skills are only loaded when relevant.
- **Multi-skill orchestration** — multiple skills can be active within a single conversation turn.
- **System/built-in skills** — Codex-compatible skills from `$CODEX_HOME/skills/.system` are auto-discovered with the `system/` prefix (e.g. `system/imagegen`).
- **OpenUI skill** — the agent generates interactive HTML views when appropriate and loads the `openui-interface` built-in skill automatically.

### Session Management
- **Durable multi-user sessions** stored in SQLite (WAL mode); history survives service restarts.
- **Owner-scoped isolation** — each user's sessions, workspaces, and personas are stored under a SHA-256-derived path.
- **Session-scoped workspaces** — optional `--session-scoped-context` mode places each session's files in an isolated subdirectory.
- **Idempotent message requests** — send `Idempotency-Key` header to safely retry completed requests.
- **Concurrent request protection** — a second request to a busy session returns `409`.
- **Turn audit log** — every tool call, result, sources, and images are recorded per turn; accessible via `GET /sessions/{id}/messages` and CLI `--audit-session`.
- **Response regeneration** — clients can request the last assistant turn be regenerated.

### Authentication
- **Database-issued bearer tokens** — `POST /auth/signup` and `POST /auth/signin` issue 24-hour tokens stored hashed in SQLite.
- **Signup rate limiting** — 5 attempts/IP/hour; signin limited by both IP (30/15 min) and normalized email (10/15 min).
- **Operator static tokens** — `MYAGENT_API_TOKENS` JSON map for pre-issued tokens that bypass the database.
- **Signup gating** — `MYAGENT_SIGNUP_ENABLED=true` required to open registration; off by default.

### Model Provider Settings
- **Per-user OpenAI-compatible providers** — users add, edit, enable/disable, and select their own endpoints from the Settings page.
- **Encrypted API key storage** — provider keys are encrypted with `MYAGENT_SETTINGS_ENCRYPTION_KEY` (Fernet); never returned by the API.
- **Model catalog caching** — provider model lists are cached for 3 minutes; display aliases supported.
- **Reasoning effort control** — configurable per-provider as `default`, `low`, `medium`, or `high`.
- **Model controls** — per-model provider-specific parameter overrides (e.g. `temperature`, custom parameters).
- **Model fallback** — `MYAGENT_FALLBACK_*` vars configure a secondary model used when the primary fails before producing output.
- **ChatGPT plan OAuth** — users can connect their ChatGPT subscription via OAuth for plan-based usage.
- **Private endpoint support** — `MYAGENT_ALLOW_PRIVATE_MODEL_ENDPOINTS=true` permits connections to LAN/localhost model servers.

### RAG (Retrieval-Augmented Generation)
- **Document upload API** — `POST /vector/documents/upload` accepts files up to 20 MB; chunked and embedded by the vector service.
- **Semantic retrieval tool** — the agent calls `retrieve_documents(query, top_k, score_threshold)` during turns.
- **Vector service** — standalone FastAPI microservice (`services/vector-service`) handles HuggingFace embedding and Qdrant queries.
- **Source citations** — web search results include URL+title citations stored in the audit log and surfaced in the UI.

### Web Search (SearXNG)
- **Private SearXNG instance** — runs in Docker, accessible only on localhost.
- **MCP-based integration** — the agent uses `searxng_web_search` and `web_url_read` tools provided by the `mcp-searxng` MCP server.
- **Image search** — categories including `images` extract image results surfaced in the UI.
- **Availability signalling** — when SearXNG is configured but unavailable, the agent is instructed not to present unverifiable information as fact.

### Resilience & Error Handling
- **Rolling summary / context compression** — when a model returns a context-too-large (413) error, the agent automatically compresses older conversation turns into a summary system message and retries (up to 3 compression rounds: keep 4 → 2 → 1 recent turns).
- **Rate limit handling** — 429 errors surface a `RATE_LIMIT_RETRY:60` sentinel to the frontend; daily token-quota errors surface a human-readable message without retrying.
- **Tool validation retry** — when the model hallucinates an invalid tool name (common with `<type>` syntax in loaded skill content), the agent retries up to 2 times.
- **ExceptionGroup unwrapping** — `BaseException` / `ExceptionGroup` from the AI SDK's `TaskGroup` are unwrapped before classifying errors, preventing 429/413 misclassification.
- **Partial text persistence** — streamed text chunks are appended to storage as they arrive; partial output survives interruption.

### Usage Analytics
- **Per-turn usage tracking** — model ID, invocation index, duration (ms), and status (`running`, `success`, `error`, `cancelled`) recorded per request.
- **Analytics endpoint** — `GET /usage/analytics` returns aggregated daily usage data.

### Local CLI
- **Interactive terminal chat** — `uv run myagent` starts a REPL session.
- **Session resume** — `--session <id>` reopens a previous conversation.
- **Session listing** — `--list-sessions` shows all saved sessions.
- **Audit view** — `--audit-session <id>` shows tool calls and results.
- **Database cleanup** — `uv run myagent-clean-db` clears all session data (with confirmation).

---

## Skills

Skills are Markdown instruction files in `skills/<name>/SKILL.md`. The LLM discovers and loads them at runtime using the `list_skills` / `load_skill` tools.

| Skill | Description |
|---|---|
| `persona-manager` | Understand and maintain structured persona information (goals, interests, priorities, preferences, pain points, objections) for conversation partners. |
| `comparative-persuasion` | Present fair, evidence-based comparisons between similar products or alternatives using relevant criteria. |
| `relevance-persuasion` | Explain how a product, service, or idea relates to a person's explicitly stated needs and goals. |
| `human-chat` | Conversational short-reply style for casual multi-turn chat; keeps responses concise and natural. |
| `needs-discovery` | Guide structured discovery of a person's underlying needs and priorities. |
| `objection-handling` | Address concerns or objections about a product, service, or idea constructively. |
| `openui-interface` | Generate interactive HTML/CSS/JS views inline in the chat when a visual response is more useful than text. |

---

## Tools

The agent's tool registry exposes these tools to the LLM:

| Tool | Description |
|---|---|
| `list_files` | List files and folders inside the session workspace |
| `read_file` | Read lines from a file in the allowed workspace |
| `list_skills` | Discover available skills and their descriptions |
| `load_skill` | Load a skill's Markdown instructions (with a user-facing reason) |
| `retrieve_documents` | Semantic search over the vector store (`query`, `top_k`, `score_threshold`) |
| `get_persona` | Retrieve a persona profile by ID |
| `list_personas` | List persona profile IDs available in this session |
| `update_persona` | Store an explicitly shared persona attribute (`goals`, `interests`, `priorities`, `preferences`, `pain_points`, `objections`) with confidence and evidence |
| `delete_persona` | Delete a persona profile |
| `searxng_web_search` | Live web search via MCP SearXNG (when configured) |
| `web_url_read` | Fetch and read a web URL via MCP SearXNG |

MCP tools are appended automatically when MCP servers are configured by the user.

---

## API Endpoints

All session and settings routes require `Authorization: Bearer <token>`. Health, signup, and signin are public.

### Authentication

| Method | Path | Description |
|---|---|---|
| `POST` | `/auth/signup` | Register an account; returns a bearer token (`MYAGENT_SIGNUP_ENABLED=true` required) |
| `POST` | `/auth/signin` | Verify credentials; returns a bearer token |
| `POST` | `/auth/signout` | Revoke the current token |

### Sessions

| Method | Path | Description |
|---|---|---|
| `POST` | `/sessions` | Create a new session |
| `GET` | `/sessions` | List the owner's sessions |
| `DELETE` | `/sessions` | Delete all sessions for the owner |
| `GET` | `/sessions/{session_id}` | Get session status |
| `PATCH` | `/sessions/{session_id}` | Rename a session |
| `DELETE` | `/sessions/{session_id}` | Delete session and its history |
| `POST` | `/sessions/{session_id}/messages` | Send a message and receive the agent's response |
| `GET` | `/sessions/{session_id}/messages` | Read conversation history with tool events |

### Model & Provider Settings

| Method | Path | Description |
|---|---|---|
| `GET` | `/settings/model` | Get the active model selection |
| `PUT` | `/settings/model` | Save model settings |
| `PATCH` | `/settings/model/selection` | Switch the active model |
| `PATCH` | `/settings/model/controls` | Update model-specific controls |
| `POST` | `/settings/model/discover` | Fetch model catalog from a provider endpoint |
| `GET` | `/models` | List available models for the active provider |
| `GET` | `/settings/providers` | List configured providers |
| `POST` | `/settings/providers` | Add a new provider |
| `PUT` | `/settings/providers/{provider_id}` | Update a provider |
| `PATCH` | `/settings/providers/active` | Set the active provider |
| `PATCH` | `/settings/providers/{provider_id}/enabled` | Enable or disable a provider |
| `DELETE` | `/settings/providers/{provider_id}` | Remove a provider |

### Agent Settings

| Method | Path | Description |
|---|---|---|
| `GET` | `/settings/agent-instruction` | Get the custom system prompt |
| `PUT` | `/settings/agent-instruction` | Update the custom system prompt |
| `GET` | `/settings/agent-library` | Get the agent library (skills, personas) |
| `PUT` | `/settings/agent-library` | Update the agent library |
| `GET` | `/settings/mcp-servers` | List configured MCP servers |
| `PUT` | `/settings/mcp-servers` | Update MCP server configuration |
| `POST` | `/settings/mcp-servers/check` | Check MCP server connectivity |
| `GET` | `/settings/chatgpt-plan` | Get ChatGPT plan connection status |
| `POST` | `/settings/chatgpt-plan/authorize` | Initiate ChatGPT OAuth flow |
| `GET` | `/auth/chatgpt/callback` | OAuth callback for ChatGPT plan |

### RAG & Documents

| Method | Path | Description |
|---|---|---|
| `POST` | `/vector/documents/upload` | Upload a document (max 20 MB) for embedding |

### Other

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Service health check |
| `GET` | `/usage/analytics` | Usage analytics summary |

---

## Quick Start (Docker Compose)

```bash
git clone https://github.com/codeboyz12/myagent.git
cd myagent

# Copy and configure environment
cp .env.example .env
# Edit .env — at minimum set MYAGENT_SETTINGS_ENCRYPTION_KEY (see below)

# Generate an encryption key
uv run python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'

# Start all services
docker compose up -d

# Create the first account (signup is enabled by default in compose.yaml)
curl -s -X POST http://127.0.0.1:5000/auth/signup \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"a-long-unique-passphrase"}'

# Open the web UI
open http://localhost:3000
```

The compose stack sets `MYAGENT_SIGNUP_ENABLED=true` automatically. After creating your account, you can disable signup again by editing `compose.yaml` or setting the env var to `false`.

### Service health

```bash
docker compose ps
curl http://127.0.0.1:5000/health
```

### Logs

```bash
docker compose logs -f api
docker compose logs -f vector-service
```

---

## Manual Setup

### Requirements

- Python 3.12+ and [uv](https://docs.astral.sh/uv/)
- Node.js 18+ (for the web UI)
- An OpenAI-compatible LLM provider (Groq, OpenAI, Ollama, etc.)

### Install

```bash
git clone https://github.com/codeboyz12/myagent.git
cd myagent
uv sync
cp .env.example .env
# Edit .env
```

### Run the API

```bash
uv run myagent-api
# listens on http://127.0.0.1:5000
```

### Run the web UI

```bash
cd web
npm install
cp .env.example .env.local
# Set MYAGENT_API_URL=http://127.0.0.1:5000 in web/.env.local if needed
npm run dev
# open http://localhost:3000
```

### Run the CLI

```bash
uv run myagent                        # new session
uv run myagent --session <id>         # resume session
uv run myagent --list-sessions        # list saved sessions
uv run myagent --audit-session <id>   # inspect tool call log
uv run myagent-clean-db               # clear all session data
```

### Live session test (optional)

```bash
MYAGENT_RUN_LIVE_SESSION_TEST=1 uv run python -m unittest tests.test_live_session_history -v
```

---

## Environment Variables

### Required

| Variable | Description |
|---|---|
| `MYAGENT_SETTINGS_ENCRYPTION_KEY` | Fernet key for encrypting stored provider API keys. Generate with `uv run python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'`. **Back this up — lost key = unrecoverable API keys.** |

### API Server

| Variable | Default | Description |
|---|---|---|
| `MYAGENT_API_HOST` | `127.0.0.1` | Bind address for the FastAPI server |
| `MYAGENT_API_PORT` | `5000` | Port for the FastAPI server |
| `MYAGENT_DATA_DIR` | `~/.myagent` | Directory for SQLite databases and persona data |
| `MYAGENT_API_WORKSPACE_ROOT` | `~/.myagent/workspaces` | Root for per-session file workspaces |
| `MYAGENT_SIGNUP_ENABLED` | `false` | Set `true` to allow new account registration |
| `MYAGENT_API_TOKENS` | — | JSON map of static bearer tokens to owner IDs, e.g. `{"token123":"alice"}` |
| `MYAGENT_SKILLS_DIR` | `./skills` | Path to the skills directory |
| `MYAGENT_ALLOW_PRIVATE_MODEL_ENDPOINTS` | `false` | Allow users to connect to private/local model endpoints |

### Model Provider (CLI / local defaults)

| Variable | Default | Description |
|---|---|---|
| `GROQ_API_KEY` | — | Groq API key (CLI default provider) |
| `GROQ_BASE_URL` | `https://api.groq.com/openai/v1` | Base URL for the CLI's default provider |
| `GROQ_MODEL` | `auto` | Model ID; `auto` selects the first model from `/models` |
| `GROQ_MODEL_ALIASES` | — | JSON map of model ID → display label |
| `MYAGENT_FALLBACK_BASE_URL` | — | Fallback provider base URL |
| `MYAGENT_FALLBACK_API_KEY` | — | Fallback provider API key |
| `MYAGENT_FALLBACK_MODEL` | — | Fallback model ID |

### Session & Workspace (CLI)

| Variable | Default | Description |
|---|---|---|
| `MYAGENT_OWNER_ID` | `local-user` | Owner ID for local CLI sessions |
| `MYAGENT_WORKSPACE` | `.` | Allowed directory for file tool access |

### Web Search (SearXNG)

| Variable | Default | Description |
|---|---|---|
| `SEARXNG_URL` | `http://127.0.0.1:8080` | SearXNG instance URL |
| `SEARXNG_PORT` | `8080` | Compose port mapping for SearXNG |
| `SEARXNG_SECRET` | `myagent-local-development-only` | SearXNG secret key (**change in production**) |
| `SEARXNG_LITE_TOOLS` | `false` | Enable lite tool mode |
| `SEARXNG_TIMEOUT_MS` | `10000` | Search request timeout (ms) |
| `FETCH_TIMEOUT_MS` | `10000` | URL fetch timeout (ms) |
| `URL_READ_MAX_CHARS` | `12000` | Maximum characters returned by `web_url_read` |

### RAG / Vector Service

| Variable | Default | Description |
|---|---|---|
| `VECTOR_SERVICE_URL` | `http://localhost:8000` | URL of the vector embedding/retrieval service |
| `QDRANT_URL` | `http://qdrant:6333` | Qdrant URL (used by vector-service) |
| `HF_HOME` | `/models` | HuggingFace model cache directory (in container) |

### Web UI

| Variable | Default | Description |
|---|---|---|
| `MYAGENT_API_URL` | `http://127.0.0.1:5000` | API URL as seen by the Next.js backend |
| `COOKIE_SECURE` | `false` | Set `true` in production behind HTTPS |

---

## Development History

### Milestones (from git log)

| Phase | Key Commits | Description |
|---|---|---|
| **Prototype** | `7973545`, `b5012b3` | Initial boilerplate: LLM adapter, agent loop, tool calling |
| **Skill System** | `b1a7575`, `a614646` | Skill loading tools; Vercel AI SDK integration |
| **uv / src layout** | `5ed07f7` | Adopted uv package manager and `src/` layout |
| **Session Management** | `302b08b` | Durable sessions with SQLite; bearer auth; owner scoping |
| **Web UI** | `ea53594`, `cbc9ba7`, `5c09009` | Next.js chat interface; personal model settings; plugin integrations |
| **Accounts & Analytics** | `550c6d9` | Durable accounts; usage analytics dashboard |
| **Vector Service & Docker** | `cc12644`, `83c1a09`, `f1b53b2` | Standalone vector-service; full Docker Compose stack; SearXNG |
| **RAG + Persuasion Skills** | `5d14ba1`, `748c9ea`, `997e833` | Document upload pipeline; `retrieve_documents` tool; persuasion skills; architecture docs |
| **Rolling Summary** | `bce4f1e`, `33306f1` | Context-too-large triggers multi-round history compression with 61 s ITPM wait |
| **Rate Limit Fixes** | `3cc1d8e`, `63fe3bc`, `8fde291` | Fixed ExceptionGroup unwrapping; moved retry to frontend; fixed 429/413 misclassification |
| **human-chat skill** | `f5b7bc9`, `7d8a5d5` | Casual conversational reply style; rules moved to system prompt |
| **Bug fixes (recent)** | `dbf1c32`, `d7f1a4a`, `a36768f`, `0f1e78a` | Rate limit retry delay 2 s → 60 s; daily quota not retried; tool validation hallucination retry; library item content limit 20 k → 100 k |

### Notable Bug Fixes

| Fix | Commit | Details |
|---|---|---|
| ExceptionGroup unwrap | `3cc1d8e` | AI SDK wraps errors in `ExceptionGroup` / `TaskGroup`; unwrapping required before classifying 429 vs 413, otherwise errors looped infinitely |
| 429/413 misclassification | `8fde291` | Groq ITPM errors contain "token" + "limit" but are HTTP 429 not 413; ordering checks fixed |
| Daily limit vs rate limit | `d7f1a4a` | Daily token quota (TPD) errors were retried as transient rate limits; now surfaces a user-readable message immediately |
| Rate limit retry delay | `dbf1c32` | Retry delay was 2 s (ineffective); corrected to 60 s to let the provider window reset |
| Rolling summary ITPM | `33306f1` | The summary call itself consumes tokens; a 61 s pause before the retry ensures a fresh ITPM window |
| Tool validation loop | `a36768f` | Model hallucinated invalid tool names from `<type>` syntax in skill Markdown; up to 2 auto-retries added |
| Skills path (pip install) | `847f2e4` | Skills directory resolved incorrectly when the package was installed via pip rather than from source |
| async `retrieve_documents` | `bb41b86` | Fixed broken async call path for vector retrieval |
| `@base-ui/react` Dialog | `847f2e4` | Replaced broken Dialog component with `createPortal`; fixed `crypto.randomUUID` in HTTP context |
| Library content limit | `0f1e78a` | `LibraryItem` content truncated at 20 k characters, breaking large built-in skills; raised to 100 k |

---

## Production Deployment Notes

- **TLS** — Put the API behind a TLS-terminating reverse proxy. Set `COOKIE_SECURE=true` in the web service.
- **SQLite** — The SQLite stores are single-host only. Not suitable for shared network filesystems or multi-host replicas. Back up with a SQLite-consistent method (e.g. `sqlite3 db.sqlite3 ".backup backup.sqlite3"`).
- **Encryption key** — Back up `MYAGENT_SETTINGS_ENCRYPTION_KEY` separately. If lost, all saved provider API keys are unrecoverable.
- **Signup** — Keep `MYAGENT_SIGNUP_ENABLED=false` in production unless an external email verification flow is in place. Signup reveals whether an email is already registered.
- **SearXNG secret** — Change `SEARXNG_SECRET` from the default before exposing the instance.
- **Private endpoints** — `MYAGENT_ALLOW_PRIVATE_MODEL_ENDPOINTS=true` lets authenticated users route the API server to private network addresses. Enable only in trusted deployments.

---

## Design Principles

**LLM-driven decision making** — The LLM determines which tools and skills are relevant rather than relying on hardcoded rules.

**Modularity** — Tools, skills, model adapters, the session manager, and the API layer have clear boundaries and can be extended independently.

**Progressive Disclosure** — Skill instructions are loaded only when relevant; the agent discovers skills lazily via `list_skills` / `load_skill`.

**Transparency and Accuracy** — Persona information and product comparisons are grounded in explicitly shared evidence. The agent communicates uncertainty and respects user autonomy.

**Observability** — Structured logs and a per-turn audit trail cover agent execution, tool calls, skill selection, model fallback, and session lifecycle events.
