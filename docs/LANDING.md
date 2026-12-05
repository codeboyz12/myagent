# myagent — Technical Overview

> A production-grade LLM agent framework built to explore agentic systems, skill-based reasoning, and real-world resilience patterns. Self-hostable. Zero dependency on managed AI platforms.

---

## What It Is

myagent is a full-stack conversational agent backend built from scratch. The core premise: **the LLM decides what to do at every step** — which tools to invoke, which skills to load, when to query the knowledge base, when to build a user profile. The framework provides the scaffolding, safety layers, and durability guarantees that make that viable in production.

---

## Stack at a Glance

| Layer | Technology |
|---|---|
| API backend | Python 3.12 · FastAPI · Uvicorn |
| Agent runtime | Vercel AI SDK (`ai` Python package) |
| Session storage | SQLite (WAL mode) |
| Secrets storage | SQLite + Fernet symmetric encryption |
| Web UI | Next.js 15 · React 19 · TailwindCSS · shadcn/ui |
| Embedding service | Python FastAPI + HuggingFace models |
| Vector database | Qdrant |
| Web search | SearXNG (private · MCP over stdio) |
| Containerisation | Docker Compose |

Five services. Zero external SaaS dependencies.

```
api             :5000   FastAPI agent backend
web             :3000   Next.js BFF + chat UI
vector-service          HuggingFace embedding + Qdrant retrieval
qdrant          :6333   Vector store
searxng         :8080   Private web search (MCP-integrated)
```

---

## Core Pipeline

Every user message follows a deterministic path through seven stages before the LLM is ever called:

```
POST /sessions/{id}/messages
        │
        ├─ 1. Auth          Bearer token → owner_id (DB or static key)
        ├─ 2. Rate limit    30 messages / 60s / owner
        ├─ 3. Topic guard   Off-topic? Return canned reply, 0 tokens used
        ├─ 4. Normalizer    Thai NFC · zero-width removal · particle strip
        ├─ 5. Inject scan   Heuristic regex → warning prefix if suspicious
        ├─ 6. Build context System + history + tools + persona + MCP
        │
        └─ run_with_retry()
                │
                ├─ Agent loop (AI SDK)
                │       TextDelta → partial_text persisted per chunk
                │       ToolStart / ToolResult → audit event written
                │       SSE events pushed to client in real-time
                │
                ├─ 413 too large → compress history → 61s wait → retry
                ├─ 429 rate limit → surface RATE_LIMIT_RETRY:60 to client
                └─ complete_turn() → save final messages → return response
```

---

## Agent Loop

The inner loop runs inside `run_with_retry()`, which wraps up to 8 attempts with an exception classifier:

```
attempt 0..7:
    try: run_with(model)
    except:
        ├─ tool hallucination      → sleep 0.5s, retry (max 2×)
        ├─ daily quota (TPD)       → surface error, no retry
        ├─ OTPM (output tokens/min)→ surface error immediately, no retry
        ├─ context too large (413) → rolling summary, 61s wait, retry
        ├─ rate limit (429 TPM)    → raise RATE_LIMIT_RETRY:60
        └─ anything else           → unwrap ExceptionGroup, re-raise
```

**ExceptionGroup unwrapping.** The AI SDK's TaskGroup nests exceptions inside `ExceptionGroup`. Without recursive unwrapping, `ProviderRateLimitError` buried three levels deep looks like an unknown error. `_classify_exc()` recurses to the leaf before classifying.

**Fallback model.** If `MYAGENT_FALLBACK_*` env vars are set and the primary model fails *before* producing any output, the full retry loop is re-run against the fallback. A `model_fallback` audit event is recorded.

---

## Rolling Summary

When context exceeds the model's window, the framework compresses rather than truncating:

| Round | Messages kept | Messages summarised |
|---|---|---|
| 1 | Last 4 | All earlier turns |
| 2 | Last 2 | All earlier turns |
| 3 | Last 1 | All earlier turns |
| 4 | — | Error: start new conversation |

The summary is a single system message prepended to the kept messages. After compression the framework waits 61 seconds — the summary call itself consumes ITPM quota; the wait ensures the follow-up lands in a fresh window.

**Persistence fix.** Old messages are never deleted from the database. When compaction runs, superseded messages are marked `archived=1` via an ID-based diff rather than a full DELETE + INSERT. The LLM context loads only `archived=0` rows; the UI loads all user/assistant rows regardless — so the conversation history is always intact for the user.

---

## Tool System

Tools are bound to a per-session `ToolContext` at turn start. Five categories:

### File Tools
Sandboxed to `workspace_root`. Path traversal is rejected before any filesystem access.

| Tool | Description |
|---|---|
| `list_files` | List files and directories inside the workspace sandbox |
| `read_file` | Read lines with offset/limit pagination; result wrapped in `<external-content>` tag |

### Skill Tools

| Tool | Description |
|---|---|
| `list_skills` | Enumerate available skills from library or disk |
| `load_skill` | Load a SKILL.md by name; allowlist-validated before filesystem access |

### Persona Tools
The agent builds a structured user profile across the conversation — goals, interests, priorities, pain points, objections — each with confidence level and supporting evidence.

| Tool | Description |
|---|---|
| `get_persona` / `update_persona` / `delete_persona` | Read, upsert, delete profile fields with deduplication |

### Retrieval Tool
`retrieve_documents(query, top_k=3)` — posts to the vector service, returns ranked excerpts with cosine scores. Results wrapped in `<external-content source="rag-document">` to signal untrusted external data to the model.

### MCP Tools
Dynamically discovered at turn start from configured MCP servers. Namespaced as `mcp_{server_id}_{tool_name}`. Results prefixed with untrusted-data notice.

---

## Skill System

Skills are markdown playbooks the agent loads on demand. The LLM decides which skill is appropriate given the conversation context.

| Skill | Purpose |
|---|---|
| `persona-manager` | Build and maintain a structured user profile with confidence levels and evidence |
| `needs-discovery` | Structured discovery of underlying needs before making any proposal |
| `comparative-persuasion` | Evidence-based comparison against user's known priorities |
| `relevance-persuasion` | Connect a product or idea to the user's explicitly stated goals |
| `objection-handling` | Surface and address concerns constructively |
| `human-chat` | Switch to natural, concise conversational style (rules injected at startup — zero per-turn token cost) |
| `openui-interface` | Generate interactive HTML/CSS/JS views inline when visual output is more useful than text |
| `shoe-sales` | Domain-specific playbook for a sales agent scoped to footwear |
| `ethical-closing` | Help a hesitant user narrow down options and take a low-commitment next step without pressure or fake urgency |
| `evidence-social-proof` | Build grounded confidence using verifiable specifications and documented performance traits |
| `needs-based-cross-sell` | Recommend complementary items only when they directly solve a stated user problem or gap |
| `risk-reversal` | Reduce decision anxiety by clarifying warranties, return terms, sizing guidance, and honest limitations |
| `value-framing` | Frame long-term value and cost-per-use using documented product durability and intended use cases |

Custom skills can be injected via the agent library settings API — disk skills are bypassed entirely when a library is configured.

---

## RAG / Vector Pipeline

```
User uploads file (max 20 MB)
        │
        ▼
POST /vector/documents/upload
        │
        ▼
vector-service
        ├─ Chunk document
        ├─ Embed chunks (HuggingFace, cached in /models)
        └─ Store in Qdrant collection

During a turn:
retrieve_documents(query, top_k=3)
        │
        ▼
POST http://vector-service:8000/retrieve
        │
        └─ Returns ranked results → formatted as numbered list → wrapped in <external-content>
```

---

## MCP Integration

Built-in SearXNG (private, stdio transport) gives the agent live web search and URL reading without routing through any third-party service.

User-added MCP servers connect via HTTP transport with optional encrypted bearer tokens. URL validation rejects private IPs, non-HTTP schemes, and credentials in the URL. Concurrent MCP sessions are capped at 3 via a semaphore; each call times out at 20 seconds.

Results go through `normalize_tool_result()`:
1. Prefer `structuredContent` over raw content blocks
2. Extract sources (URL · title · snippet · publishedAt, max 12)
3. Truncate at 24,000 chars with an excerpt + sources footer
4. Prefix with untrusted-data notice

---

## Security Layers

### Pre-LLM Topic Guard

Narrow-domain agents waste tokens on off-topic messages. The topic guard intercepts them before the API call:

```
user message
     │
     ▼ 0 ms
Layer 1 — Regex hard-block
  Keyword patterns in Thai + English (coding, math, weather, medical, politics, cooking).
  Shoe-context override: cross-topic queries pass through.
     │ pass
     ▼
Greeting bypass — matches Thai/English greetings + sentence-final particles
  → pass immediately (BM25 score = 0 for greetings; blocking them breaks conversation)
     │ not a greeting
     ▼
Topic momentum — if last turn passed and message < 5 tokens
  → pass (short follow-up replies like "ใส่ทั่วไป" don't carry domain signal)
     │ not a short follow-up
     ▼ 1–5 ms
Layer 2 — BM25 relevance score
  PyThaiNLP newmm word segmenter (word-level, not character bigrams).
  Score against 72 on-topic corpus examples. Threshold 3.5. Below → reject.
     │ pass
     ▼
  LLM call proceeds
```

**Economics.** At 20% off-topic message rate: ~20% reduction in input tokens at essentially 0 ms overhead. On/off toggle exposed in the Settings UI, stored per user.

### Prompt Injection Guard

Three-level defence against prompt injection:

| Level | Mechanism | Applied to |
|---|---|---|
| 1 — Structural isolation | Wrap external content in `<external-content source="…">` tags | RAG results, file reads |
| 2 — Input heuristics | 7 regex patterns (instruction_override, system_tag_spoof, jailbreak_persona, reveal_prompt, xml_injection, thai_override …). Match → prepend warning prefix, log WARNING | User messages |
| 3 — Argument allowlist | `^(system/)?[a-zA-Z0-9_-]+$` on skill names before any filesystem access | `load_skill()` |

Level 2 warns rather than blocks — a security researcher asking about jailbreaks is not an attack. The model receives the warning prefix and handles edge cases gracefully.

### Thai Text Normalizer

Thai encodes inefficiently in English-centric BPE tokenisers (cl100k_base: 4.3× more tokens than equivalent English). The normalizer runs a 5-step pipeline on the LLM-bound copy of the user message (the stored copy is unchanged):

```
1. Zero-width char removal   U+200B / U+200C / U+200D / BOM / soft-hyphen
2. Unicode NFC               decomposed combining marks → canonical form
3. Repeated char reduction   มากกกก → มาก · 555555 → 55
4. Particle stripping        ครับ · ค่ะ · คะ · นะ · หน่อย · ซิ · ล่ะ · เถอะ …
5. Whitespace cleanup        runs of spaces → single space
```

Negation guard: particles immediately preceded by ไม่ are preserved — "ไม่นะ" carries meaning. Toggle via `MYAGENT_STRIP_THAI_PARTICLES` env var.

---

## Durability & Resilience

| Failure | Recovery |
|---|---|
| Process dies mid-stream | Partial text recovered from `turns.partial_text` on next request |
| Stale running turn (crash) | PID check on `begin_turn()`; mark interrupted, commit partial text |
| Duplicate message request | Idempotency key → return previous result, no duplicate turn |
| Context too large | Rolling summary → compress → retry (3 rounds) |
| Rate limit (TPM) | Surface `RATE_LIMIT_RETRY:60`; frontend counts down and auto-retries |
| Daily quota (TPD) | Surface error immediately; no pointless retry loop |
| Tool hallucination | 0.5s sleep, retry up to 2× before re-raising |
| Primary model fails | Fallback model (if configured) takes over |
| MCP server down | Skip that server; agent continues without those tools |
| Rolling summary compaction | Old messages archived in DB, not deleted — UI history always intact |

---

## Auth & Encryption

**Tokens:** `urlsafe_b64encode(os.urandom(32))`, stored as `SHA256(token)`. TTL 24 hours. Static API tokens bypass the DB for operator accounts.

**Passwords:** PBKDF2-HMAC-SHA256 · 600,000 iterations · 16-byte random salt · 32-byte hash.

**Secrets at rest:** Provider API keys, OAuth tokens, MCP bearer tokens → Fernet symmetric encryption before storage. Never returned by any API endpoint.

**Rate limits:**

| Action | Limit | Window | Scope |
|---|---|---|---|
| Signup | 5 | 1 hour | per IP |
| Signin | 30 | 15 min | per IP |
| Signin | 10 | 15 min | per email (SHA256-hashed) |
| Messages | 30 | 60 sec | per owner |

---

## Session Store

SQLite in WAL mode. Five tables:

- **sessions** — session metadata and titles
- **messages** — full message history with `archived` flag for compaction
- **turns** — per-turn status machine, partial text, model, timing
- **usage_events** — per-invocation token counts, model identity, duration
- **audit_events** — tool calls, completions, fallbacks (sensitive values redacted before write)

WAL mode enables concurrent readers during writes — important because SSE streaming holds a connection while audit events are flushed per-chunk.

---

## Settings Architecture

All user-configurable state lives in two tables (`user_settings`, `user_secrets`) under a `(owner_id, namespace)` key.

| Namespace | Contents |
|---|---|
| `model_providers` | Provider list, model IDs, reasoning effort, model controls |
| `agent_library` | Custom skills and personas injected into the agent |
| `mcp_servers` | Custom MCP server URLs and encrypted bearer tokens |
| `agent_instruction` | Custom system prompt override |
| `agent_behavior` | Topic guard on/off and other runtime flags |

Provider `/models` responses are cached in-process for 180 seconds per `(base_url, sha256(api_key))` to avoid redundant discovery calls.

**Model Controls.** Per-model UI knobs inject extra parameters (`max_tokens`, `temperature`, etc.) into every request. Two control types: `select` (dropdown from a fixed options list) and `number` (free integer input). Number controls display the current value in the composer footer — clicking navigates to the provider settings dialog for editing.

---

## Numbers

| Metric | Value |
|---|---|
| Context compression rounds | 3 (keep 4 → 2 → 1 messages) |
| Post-compression wait | 61 seconds |
| MCP concurrent sessions | 3 (semaphore) |
| MCP per-call timeout | 20 seconds |
| Max tool result size | 24,000 chars |
| Max file upload | 20 MB |
| Model catalog cache TTL | 180 seconds |
| Auth token TTL | 24 hours |
| Password hash iterations | 600,000 (PBKDF2-HMAC-SHA256) |
| Skills shipped | 13 |
| Topic guard corpus | 72 Thai + English on-topic examples |
| Topic guard BM25 threshold | 3.5 |
| Injection patterns | 7 categories |

---

## What Was Built

A chronological feature log:

| Feature | Description |
|---|---|
| Core agent loop | AI SDK agent with tool dispatch, SSE streaming, audit trail |
| Session store | SQLite turn state machine with idempotency and stale recovery |
| Skill system | On-demand SKILL.md loading with path traversal protection |
| Persona system | Structured user profiling across the conversation |
| RAG pipeline | HuggingFace embedding → Qdrant retrieval → ranked excerpts |
| MCP integration | SearXNG (stdio) + user-configurable HTTP MCP servers |
| Fallback model | Transparent failover to secondary provider |
| Rolling summary | 3-round context compression with 61s rate limit recovery |
| Rate limit fix | TPD vs TPM classification; correct retry behaviour |
| Message archiving | Compacted messages archived in DB; UI history never lost |
| Thai normalizer | 5-step NFC + particle stripping pipeline; env flag; negation guard |
| Injection guard | 3-level defence: XML isolation · heuristic scan · argument allowlist |
| Topic guard | 2-layer pre-LLM filter: regex hard-block + BM25 relevance scoring |
| Topic guard upgrade | PyThaiNLP newmm tokenizer · 72-entry corpus · greeting bypass · topic momentum for short follow-ups |
| OTPM handling | Output-tokens-per-minute errors classified separately — surface immediately, no retry loop |
| Model controls | Per-model parameter knobs (select + number types); number type shows value in footer with deep-link to settings |
| Shoe-sales skill | Domain-specific sales playbook wired to topic guard |
| Persuasion skills (5) | ethical-closing · evidence-social-proof · needs-based-cross-sell · risk-reversal · value-framing |
| Settings UI | Behavior tab with topic guard on/off toggle, persisted per user |

---

*Stack: Python 3.12 · FastAPI · SQLite · Next.js 15 · Qdrant · SearXNG · Docker Compose*
