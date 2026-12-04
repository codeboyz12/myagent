# Image Generation Prompt — myagent Architecture Diagram

## Prompt

A clean professional software architecture diagram in minimal flat design style. White background. Dark navy (#0F172A) text. Thin 1px borders. No drop shadows. No gradients. Portrait orientation, aspect ratio 3:4.

Title "myagent" top-left, 18px bold dark navy. Subtitle "System Architecture" in 11px slate gray (#64748B) below title.

---

### Layer 1 — User Interface
**Box label:** `Browser`
**Fill:** #EFF6FF · Border: #BFDBFE
**Tech stack line (10px slate):** `Next.js 15 · React 19 · TailwindCSS · shadcn/ui · @base-ui/react`
**Responsibility chips (inline, pill shape):**
`Render chat UI` · `Stream LLM responses` · `Settings forms` · `Usage analytics` · `Auth pages`

---

### Layer 2 — Frontend Server (BFF)
**Box label:** `Next.js BFF :3000`
**Fill:** #EEF2FF · Border: #C7D2FE
**Tech stack line:** `Next.js App Router · Standalone output · Server Actions · HttpOnly Cookie`
**Responsibility chips:**
`Proxy all API calls` · `Inject Bearer token` · `Manage auth cookie` · `Same-origin enforcement` · `SSE relay`
**Small note below chips (italic 10px):** 20 route handlers under /app/api/

---

### Layer 3 — Backend API
**Box label:** `FastAPI API :5000`
**Fill:** #F5F3FF · Border: #DDD6FE
**Tech stack line:** `Python 3.12 · FastAPI · Uvicorn · Vercel AI SDK · httpx · SQLite`
**Responsibility chips (2 rows):**
Row 1: `Auth & signup` · `Session lifecycle` · `Rate limiting` · `Usage analytics`
Row 2: `Provider config` · `Settings (encrypted)` · `Agent instruction` · `MCP orchestration`
**Sub-box inside (dashed border #DDD6FE):** labeled `SessionManager.run_turn()`
  - inner text 10px: `Build ToolContext → Load skills → Call AI SDK Agent → Stream events → Persist turn`

---

### Layer 4 — Agent Tools (horizontal row, 3 boxes)
**Box A — Tool Registry**
Label: `Tool Registry`
Fill: #F0FDF4 · Border: #BBF7D0
Tech: `9 async tools`
Chips: `list_files` · `read_file` · `list_skills` · `load_skill` · `retrieve_documents` · `get/update/delete persona`

**Box B — Skills**
Label: `Skills /app/skills`
Fill: #F0FDF4 · Border: #BBF7D0
Tech: `SKILL.md files · MYAGENT_SKILLS_DIR`
Chips: `persona-manager` · `comparative-persuasion` · `relevance-persuasion`
Note: `Loaded on-demand by agent`

**Box C — MCP Servers**
Label: `MCP Tools`
Fill: #F0FDF4 · Border: #BBF7D0
Tech: `MCP protocol · stdio transport`
Chips: `searxng_web_search` · `web_url_read` · `custom servers`

---

### Layer 5 — External Services (horizontal row, 2 boxes)
**Box A — Vector Service**
Label: `Vector Service :8000`
Fill: #ECFDF5 · Border: #A7F3D0
Tech: `FastAPI · sentence-transformers · Qdrant client`
Chips: `POST /retrieve` · `Embed query (384-dim)` · `Seed documents` · `multilingual-e5-small`

**Box B — LLM Provider**
Label: `LLM Provider`
Fill: #FFFBEB · Border: #FDE68A
Tech: `OpenAI-compatible API · Bearer token`
Chips: `Groq` · `Ollama` · `OpenRouter` · `OpenAI` · `ChatGPT Plan (OAuth)`
Note: `Configured per-user in settings`

---

### Layer 6 — Storage (bottom row, 3 boxes)
**Box A — Qdrant**
Label: `Qdrant :6333`
Fill: #FFF1F2 · Border: #FECDD3
Tech: `qdrant/qdrant:v1.15.1 · Docker volume`
Chips: `collection: documents` · `384-dim cosine` · `payload: text, metadata`

**Box B — SQLite (Auth + Sessions)**
Label: `SQLite · auth.sqlite3`
Fill: #FFF1F2 · Border: #FECDD3
Tech: `~/.myagent/ · Docker volume agent_data`
Chips: `users` · `tokens` · `sessions` · `messages` · `turn audit`

**Box C — SQLite (Settings)**
Label: `SQLite · settings`
Fill: #FFF1F2 · Border: #FECDD3
Tech: `Fernet encryption · per owner_id`
Chips: `model-providers` · `agent_library` · `mcp_servers` · `agent_instruction` · `chatgpt-plan`

---

### Connectors (all arrows #CBD5E1, 1.5px stroke)

| From | To | Label | Style |
|------|----|-------|-------|
| Browser | Next.js BFF | `HTTP · HttpOnly cookie` | solid |
| Next.js BFF | FastAPI | `Bearer token · REST / SSE` | solid |
| FastAPI | Tool Registry | `ToolContext injection` | solid |
| FastAPI | LLM Provider | `OpenAI-compat · streaming` | solid |
| Tool Registry | Vector Service | `httpx async · POST /retrieve` | solid |
| Tool Registry | MCP Servers | `stdio transport` | dashed |
| Tool Registry | Skills | `load SKILL.md` | dashed |
| Vector Service | Qdrant | `gRPC / REST · upsert / search` | solid |
| FastAPI | SQLite auth | `read/write sessions & turns` | solid |
| FastAPI | SQLite settings | `encrypted read/write` | solid |

---

### Typography & Spacing
- Font: Inter
- Box title: 13px SemiBold #0F172A
- Tech stack line: 10px Regular #64748B italic
- Chips: 10px Medium #334155, pill bg #F1F5F9, border #E2E8F0, radius 999px, padding 2px 8px
- Section label (layer name): 9px uppercase tracking-widest #94A3B8, above each row
- Arrow label: 9px Regular #94A3B8
- Grid: 8px base unit · Corner radius: 12px boxes, 6px chips · Padding: 48px outer

---

## Figma / Excalidraw Recreation Notes

**Color Palette**
| Layer | Fill | Border |
|-------|------|--------|
| Browser | #EFF6FF | #BFDBFE |
| Next.js BFF | #EEF2FF | #C7D2FE |
| FastAPI | #F5F3FF | #DDD6FE |
| Tools / Skills / MCP | #F0FDF4 | #BBF7D0 |
| Vector / LLM | #ECFDF5 / #FFFBEB | #A7F3D0 / #FDE68A |
| Storage | #FFF1F2 | #FECDD3 |

**Component Sizes (8px grid)**
- Full-width box height: 80–96px
- Half-width box height: 88–104px
- Third-width box height: 96–112px
- SessionManager sub-box: 32px height, dashed border inside Layer 3
- Chip height: 20px · min-width: 80px

**Arrow spec**
- Solid: stroke 1.5px #CBD5E1
- Dashed: stroke 1.5px #CBD5E1 dasharray 6,4
- Arrowhead: 6px filled triangle
