<div align="center">

# 🤖 myagent

**A personal research project exploring what it takes to build an LLM agent that reasons, retrieves, and persuades — from scratch.**

[![Python](https://img.shields.io/badge/Python-3.12+-3776AB?style=flat&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.165-009688?style=flat&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=flat&logo=next.js&logoColor=white)](https://nextjs.org/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat&logo=docker&logoColor=white)](https://docs.docker.com/compose/)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat)](LICENSE)

</div>

---

## 💡 Why This Exists

This project started from two questions that kept coming up:

**1. How does an agentic system actually work end-to-end?**
Not the wrapper-around-an-API kind — the kind where the model decides what to do next, picks up tools on its own, and handles things going wrong mid-flight. Building `myagent` from the ground up was the only way to really understand the loop: tool calling, skill discovery, session state, error recovery, context compression — all of it.

**2. Can an LLM be taught context-aware persuasion?**
Sales and advisory conversations are nuanced. A good advisor doesn't just answer questions — they discover what the user actually needs, build a mental model of them over time, then surface relevant comparisons or objections at the right moment. The hypothesis here is that this kind of behavior can be encoded as *loadable skills*: Markdown instruction sets the agent finds and applies when the conversation calls for it, rather than baking every behavior into a monolithic prompt.

The result is a full-stack agent framework with a FastAPI backend, Next.js chat UI, RAG document retrieval, private web search, and a skill system designed around the persuasion use case — but general enough to extend to anything.

---

## ✨ What It Can Do

| | Capability |
|---|---|
| 💬 | **Multi-turn conversations** with durable session history — survives restarts, isolates between users |
| 🔧 | **Tool calling loop** — the LLM decides when to search the web, read documents, load skills, or look up persona data |
| 🎯 | **Skill system** — loadable Markdown instruction sets for persuasion, needs discovery, objection handling, and more |
| 🧠 | **Persona memory** — structured user profiles (goals, interests, pain points, objections) built up across turns |
| 📚 | **RAG retrieval** — upload product sheets or reference docs; the agent queries them semantically mid-conversation |
| 🔍 | **Private web search** — SearXNG runs locally; no queries leave to third-party APIs |
| 🖼️ | **OpenUI interfaces** — interactive visual components generated inline when a UI beats a text answer |
| 🇹🇭 | **Thai text normalization** — strips sentence-final particles and fillers, removes zero-width chars, NFC + repeat reduction before the LLM call |
| 🛡️ | **Prompt injection guard** — three-layer defence: XML structural isolation for external content, heuristic scan on user input, tool argument validation |
| 🚫 | **Topic guard** — two-layer pre-LLM filter (regex + BM25) rejects off-topic messages before the API call to save tokens |

---

## 🏗️ Architecture

```
                         Browser / External App
                                  │
                         ┌────────▼────────┐
                         │  🌐 Next.js Web │  :3000
                         │   (chat UI/BFF) │
                         └────────┬────────┘
                                  │ HTTP / SSE
                         ┌────────▼────────┐
                         │  ⚡ FastAPI API  │  :5000
                         │   myagent-api   │
                         └──┬──────────┬───┘
                            │          │
              ┌─────────────▼──┐  ┌────▼──────────────┐
              │ 💾 Session Mgr │  │  🤖 Agent Loop     │
              │  SQLite (WAL)  │  │  Tool + Skill Loop │
              └────────────────┘  └──┬──────────────┬──┘
                                     │              │
                     ┌───────────────▼──┐  ┌────────▼────────────┐
                     │  🔨 Tool Registry│  │  🔗 MCP (SearXNG)   │
                     │  filesystem      │  │  web search + fetch  │
                     │  persona, RAG    │  └─────────────────────┘
                     │  skills          │
                     └───────┬──────────┘
                             │
              ┌──────────────▼──────────────┐
              │  🧬 Vector Service  :8000    │
              │  HuggingFace embeddings      │
              └──────────────┬──────────────┘
                             │
              ┌──────────────▼──────────────┐
              │  🗄️ Qdrant  :6333            │
              │  vector store                │
              └─────────────────────────────┘
```

**Persistent stores:**
- `~/.myagent/sessions.sqlite3` — conversation history, turns, audit events
- `~/.myagent/auth.sqlite3` — accounts, hashed tokens
- `~/.myagent/settings.sqlite3` — per-user model/provider settings (API keys encrypted at rest)
- `qdrant_storage` Docker volume — document embeddings

---

## 🐳 Services

| Service | Stack | Port | Role |
|---|---|---|---|
| `api` | Python / FastAPI | `127.0.0.1:5000` | Agent backend, session management, auth |
| `web` | Next.js 15 / React 19 | `0.0.0.0:3000` | Chat UI with streaming SSE |
| `vector-service` | Python / FastAPI | internal `8000` | Embedding + semantic retrieval |
| `qdrant` | Qdrant v1.15 | `127.0.0.1:6333` | Vector database |
| `searxng` | SearXNG | `127.0.0.1:8080` | Private web search (MCP) |

---

## 🎯 The Skill System

The core design bet: instead of hardcoding every behavior into the system prompt, give the agent a *skill library* it can browse and load on demand. When the user asks for help choosing between products, the agent loads `comparative-persuasion`. When it senses objections, it loads `objection-handling`. Skills are plain Markdown files — easy to write, easy to swap.

| Skill | Purpose |
|---|---|
| 🧑 `persona-manager` | Build and maintain a structured profile of the user — goals, interests, priorities, pain points, and objections — updated incrementally as the conversation reveals more |
| 🔎 `needs-discovery` | Guide structured discovery of a person's underlying needs before proposing anything |
| ⚖️ `comparative-persuasion` | Present fair, evidence-based comparisons between options using criteria relevant to the user's known priorities |
| 🎯 `relevance-persuasion` | Connect a product, service, or idea directly to the user's explicitly stated needs and goals |
| 🛡️ `objection-handling` | Surface and address concerns constructively, without dismissing them |
| 💬 `human-chat` | Switch to a natural, concise conversational style for casual exchanges |
| 🖼️ `openui-interface` | Generate interactive HTML/CSS/JS views inline when a visual component beats a text answer |
| 👟 `shoe-sales` | Narrow-domain shoe sales advisor — discovery, recommendation, objection handling, with built-in scope boundary |

Skills live in `skills/<name>/SKILL.md`. The agent discovers them via `list_skills` and loads them via `load_skill` — no hardcoded routing.

---

## 🔨 Tools

The LLM has access to these tools during every turn:

| Tool | What it does |
|---|---|
| `list_skills` | Browse available skills and their descriptions |
| `load_skill` | Load a skill's full instructions into context |
| `get_persona` / `list_personas` | Retrieve stored persona profiles |
| `update_persona` | Store a newly learned attribute (goal, objection, preference…) with confidence and evidence |
| `delete_persona` | Remove a persona profile |
| `retrieve_documents` | Semantic search over uploaded documents |
| `list_files` / `read_file` | Browse and read files in the session workspace |
| `searxng_web_search` | Live web search via private SearXNG |
| `web_url_read` | Fetch and read a URL |

> Custom MCP servers can be added per-user from the Settings page.

---

## 🛡️ Resilience & Safety

### Provider failures

| Problem | Solution |
|---|---|
| **Context too large (413)** | Auto-compress old turns into a rolling summary and retry — up to 3 rounds (keep 4 → 2 → 1 recent turns), with a 61s ITPM wait between |
| **Rate limit (429 / TPM)** | Surfaced to frontend as `RATE_LIMIT_RETRY:60`; UI counts down and retries automatically |
| **Daily token quota (TPD)** | Detected separately from TPM — surfaces a clear user-facing error with no retry loop |
| **Tool name hallucination** | Model hallucinates invalid tool names from `<type>` syntax in skill content; auto-retry up to 2 times |
| **ExceptionGroup wrapping** | AI SDK wraps errors in `ExceptionGroup` / `TaskGroup`; unwrapped recursively before classifying |

### Prompt injection guard

Three defence layers applied to every turn:

| Layer | What it does |
|---|---|
| **Structural isolation** | RAG results and file reads wrapped in `<external-content>` XML tags — model treats them as data, not instructions |
| **Input heuristics** | User message scanned for injection patterns (`ignore previous instructions`, `[SYSTEM]`, jailbreak personas, Thai-language variants); match prepends a security notice |
| **Tool argument validation** | Skill names validated against an allowlist pattern before filesystem access — blocks path traversal and shell metacharacters |

### Topic guard

Pre-LLM filter for narrow-domain agents (e.g. shoe sales):

| Layer | Latency | What it does |
|---|---|---|
| **Regex hard-block** | ~0 ms | Rejects clearly off-topic domains (coding, math, weather, politics) in Thai and English; shoe-context override prevents false positives |
| **BM25 relevance score** | 1–3 ms | Scores message against ~40 on-topic corpus examples; rejects low-scoring messages |

Off-topic messages return a canned redirect reply without any LLM API call.

### Thai text normalization

User input is normalized before reaching the LLM to reduce token count:

| Step | What it removes |
|---|---|
| Zero-width char removal | U+200B/ZWJ/ZWNJ — invisible chars that fragment BPE subwords |
| Unicode NFC | Decomposed combining marks → canonical form |
| Repeat reduction | มากกกก → มาก, 555555 → 55 |
| Particle stripping | ครับ, ค่ะ, นะ, หน่อย, ซิ — politeness particles with no semantic content |

Toggle off with `MYAGENT_STRIP_THAI_PARTICLES=false` for debugging.

---

## 🚀 Quick Start

```bash
git clone https://github.com/codeboyz12/myagent.git
cd myagent

# Configure environment
cp .env.example .env

# Generate encryption key for stored API keys
uv run python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'
# → paste into .env as MYAGENT_SETTINGS_ENCRYPTION_KEY

# Start everything
docker compose up -d

# Create the first account
curl -s -X POST http://127.0.0.1:5000/auth/signup \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"a-long-unique-passphrase"}'

# Open the UI
open http://localhost:3000
```

```bash
# Check health
docker compose ps
curl http://127.0.0.1:5000/health
```

---

## 🛠️ Manual Setup

**Requirements:** Python 3.12+, [uv](https://docs.astral.sh/uv/), Node.js 18+

```bash
uv sync
cp .env.example .env   # edit MYAGENT_SETTINGS_ENCRYPTION_KEY at minimum

# API
uv run myagent-api     # → http://127.0.0.1:5000

# Web UI
cd web && npm install && npm run dev   # → http://localhost:3000

# CLI
uv run myagent                        # new session
uv run myagent --session <id>         # resume
uv run myagent --list-sessions        # list saved sessions
uv run myagent --audit-session <id>   # inspect tool call log
uv run myagent-clean-db               # clear all session data
```

---

## ⚙️ Environment Variables

### Required

| Variable | Description |
|---|---|
| `MYAGENT_SETTINGS_ENCRYPTION_KEY` | Fernet key for encrypting stored provider API keys. **Back this up — a lost key means unrecoverable API keys.** |

### API Server

| Variable | Default | Description |
|---|---|---|
| `MYAGENT_API_HOST` | `127.0.0.1` | Bind address |
| `MYAGENT_API_PORT` | `5000` | Port |
| `MYAGENT_DATA_DIR` | `~/.myagent` | SQLite and persona storage root |
| `MYAGENT_SIGNUP_ENABLED` | `false` | Allow new account registration |
| `MYAGENT_API_TOKENS` | — | JSON map of static tokens → owner IDs |
| `MYAGENT_SKILLS_DIR` | `./skills` | Skills directory |
| `MYAGENT_ALLOW_PRIVATE_MODEL_ENDPOINTS` | `false` | Allow connections to private/LAN model servers |

### Model Provider

| Variable | Default | Description |
|---|---|---|
| `GROQ_API_KEY` | — | Groq API key (CLI default) |
| `GROQ_BASE_URL` | `https://api.groq.com/openai/v1` | Base URL |
| `GROQ_MODEL` | `auto` | Model ID; `auto` picks the first from `/models` |
| `MYAGENT_FALLBACK_BASE_URL/API_KEY/MODEL` | — | Optional fallback provider |

### Web Search

| Variable | Default | Description |
|---|---|---|
| `SEARXNG_URL` | `http://127.0.0.1:8080` | SearXNG URL |
| `SEARXNG_SECRET` | *(insecure default)* | **Change before exposing publicly** |
| `SEARXNG_TIMEOUT_MS` | `10000` | Search timeout |
| `URL_READ_MAX_CHARS` | `12000` | Max characters from `web_url_read` |

### RAG / Vector

| Variable | Default | Description |
|---|---|---|
| `VECTOR_SERVICE_URL` | `http://localhost:8000` | Vector service URL |
| `QDRANT_URL` | `http://qdrant:6333` | Qdrant URL (inside compose network) |

### Web UI

| Variable | Default | Description |
|---|---|---|
| `MYAGENT_API_URL` | `http://127.0.0.1:5000` | API URL as seen by Next.js BFF |
| `COOKIE_SECURE` | `false` | Set `true` in production behind HTTPS |

---

## 📡 API Endpoints

All routes except `/health`, `/auth/signup`, and `/auth/signin` require `Authorization: Bearer <token>`.

<details>
<summary><strong>Auth</strong></summary>

| Method | Path | |
|---|---|---|
| `POST` | `/auth/signup` | Register (requires `MYAGENT_SIGNUP_ENABLED=true`) |
| `POST` | `/auth/signin` | Sign in, returns token |
| `POST` | `/auth/signout` | Revoke token |

</details>

<details>
<summary><strong>Sessions</strong></summary>

| Method | Path | |
|---|---|---|
| `POST` | `/sessions` | Create session |
| `GET` | `/sessions` | List sessions |
| `DELETE` | `/sessions` | Delete all |
| `GET/PATCH/DELETE` | `/sessions/{id}` | Get, rename, or delete a session |
| `POST` | `/sessions/{id}/messages` | Send message (SSE streaming supported) |
| `GET` | `/sessions/{id}/messages` | Conversation history + tool events |

</details>

<details>
<summary><strong>Settings</strong></summary>

| Method | Path | |
|---|---|---|
| `GET/PUT` | `/settings/model` | Active model selection |
| `GET/POST/PUT/DELETE` | `/settings/providers/...` | Provider CRUD |
| `GET/PUT` | `/settings/agent-instruction` | Custom system prompt |
| `GET/PUT` | `/settings/agent-library` | Skills and personas library |
| `GET/PUT` | `/settings/mcp-servers` | MCP server configuration |

</details>

<details>
<summary><strong>Other</strong></summary>

| Method | Path | |
|---|---|---|
| `POST` | `/vector/documents/upload` | Upload document for RAG (max 20 MB) |
| `GET` | `/usage/analytics` | Daily usage summary |
| `GET` | `/health` | Health check |

</details>

---

## 📈 Development History

The project grew incrementally — each phase added a meaningful capability rather than refactoring for its own sake.

| Phase | What was built |
|---|---|
| 🌱 **Prototype** | LLM adapter, basic tool calling, CLI REPL |
| 🎯 **Skill system** | `list_skills` / `load_skill` tools; Vercel AI SDK integration |
| 💾 **Sessions** | Durable SQLite sessions, bearer auth, owner scoping |
| 🌐 **Web UI** | Next.js chat, model settings UI, plugin integrations |
| 👥 **Accounts & analytics** | Multi-user auth, usage tracking dashboard |
| 🐳 **Docker stack** | Compose with vector-service, Qdrant, SearXNG |
| 📚 **RAG + persuasion skills** | Document upload, `retrieve_documents`, persuasion skill set |
| 🛡️ **Resilience** | Rolling summary, 429/413 handling, ExceptionGroup unwrap, daily quota detection, tool validation retry |
| 🇹🇭 **Thai normalization** | Particle stripping, NFC, repeat reduction, zero-width removal to reduce input tokens |
| 🔒 **Prompt injection guard** | Three-layer defence: XML isolation, heuristic input scan, tool argument validation |
| 🚫 **Topic guard** | Pre-LLM regex + BM25 filter; shoe-sales domain with built-in corpus |

### Notable bug fixes

| Bug | Fix |
|---|---|
| AI SDK wraps errors in `ExceptionGroup` — 429/413 misclassified, infinite retry loop | Unwrap `ExceptionGroup` recursively before classifying errors |
| Groq ITPM errors contain "token + limit" — classified as 413 | Rate-limit check evaluated first, exclusively |
| Rate limit retry fired after 2s — spammed provider | Delay corrected to 60s |
| Daily token quota (TPD) retried like a transient 429 | Detect TPD keywords separately; surface clear error, skip retry |
| Rolling summary consumed tokens in the same ITPM window | Added 61s wait after compression before retrying |
| Model hallucinates invalid tool names from `<type>` syntax in skills | Auto-retry up to 2 times on tool validation failure |
| `LibraryItem` content capped at 20k — broke large built-in skills | Raised limit to 100k |
| Thai `\b` word boundary mismatch — regex patterns failed on Thai Unicode | Removed `\b` from Thai patterns in topic guard and normalizer |

---

## 🔒 Production Notes

> ⚠️ This is a research project — review security considerations before any public deployment.

- Put the API behind a TLS reverse proxy; set `COOKIE_SECURE=true`
- SQLite is single-host only — not suitable for multi-host replicas
- Back up `MYAGENT_SETTINGS_ENCRYPTION_KEY` separately — losing it means stored API keys are unrecoverable
- Keep `MYAGENT_SIGNUP_ENABLED=false` unless you have a verification flow in place
- Change `SEARXNG_SECRET` from the default before exposing the instance
