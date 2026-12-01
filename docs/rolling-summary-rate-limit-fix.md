# Rolling Summary & Rate Limit Handling

**Branch:** `feature/rolling-summary`  
**Date:** 2026-12-01  

---

## Problem

Users with low Groq ITPM (Input Tokens Per Minute) limits (7,000–8,000 tokens/min) experienced several compounding failures:

1. **413 errors not detected** — Python 3.11+ `asyncio.TaskGroup` wraps exceptions in `ExceptionGroup`. `str(exc)` returns `"unhandled errors in a TaskGroup"`, hiding the real error type.
2. **Frontend showed no status** — Users saw a silent failure with no indication of whether a retry or compression was happening.
3. **Session busy during retry** — Backend held the session in `running` state while sleeping through 429 backoff (1s + 2s + 4s), blocking new messages.
4. **Infinite tool-recall loop** — Groq's ITPM 429 error messages contain "token" and "limit", which matched a catch-all classifier condition `("token" in t and "limit" in t)`, causing them to be misclassified as 413 (context too large). This triggered compression, which stripped tool call history from context. On retry, the model re-invoked the same tools, hit the rate limit again, and looped.
5. **Compression itself consumed ITPM** — The summary call used tokens in the same minute window as the subsequent retry, exhausting the budget even after successful compression.

---

## Root Cause Analysis

### ExceptionGroup wrapping

```python
# Wrong — only returns "unhandled errors in a TaskGroup"
str(exc)

# Correct — unwrap to leaf exception
def _unwrap_exception(exc):
    if isinstance(exc, ExceptionGroup):
        for sub in exc.exceptions:
            return _unwrap_exception(sub)
    return exc
```

### 429 misclassified as 413

```python
# Bug: matches Groq ITPM error "rate limit: 7000 tokens per minute exceeded"
is_tl = ("token" in t and "limit" in t)  # too broad

# Fix: rate-limit check runs first and is exclusive
is_rl = ("429" in s or "rate limit" in t or "tokens per minute" in t or "itpm" in t)
if not is_rl:
    is_tl = ("413" in s or "context_length_exceeded" in t or ...)
```

### Why tool re-invocation looped

When `run_with()` raises mid-turn, `stream.messages` (which would include completed tool calls) is never returned. The `messages` variable used for compression is the **input** to the turn — before any tool calls. After compression removes old history, the model sees no prior tool call and invokes the tool again, consuming more ITPM budget.

The fix is upstream: 429s now surface to the frontend immediately as `RATE_LIMIT_RETRY:N` instead of triggering compression. The session is released, the frontend auto-retries after a countdown, and the full context (including tool calls) is preserved.

---

## Solution

### 1. ExceptionGroup unwrapping (`manager.py`)

Added `_unwrap_exception()` and `_classify_exc()` helpers that peel `ExceptionGroup` layers before checking error type or message text.

### 2. Correct 429 vs 413 classification (`manager.py`)

Rate-limit detection runs first and is mutually exclusive from context-too-large detection. Added Groq-specific patterns: `"tokens per minute"`, `"itpm"`.

### 3. Frontend retry for 429 (`manager.py` + `chat-panel.tsx`)

Backend raises `RuntimeError("RATE_LIMIT_RETRY:2")` for rate-limit errors. Backend never sleeps — session is released immediately. Frontend detects the sentinel, shows a countdown banner, and auto-retries.

### 4. Rolling summary with multi-round compression (`manager.py`)

Compression schedule `[4, 2, 1]` — three rounds keeping progressively fewer recent messages. If `keep_count=1` and nothing is left to summarize, falls back to system messages + last user message only (no summary attempt).

### 5. ITPM window reset delay (`manager.py`)

After a true 413 compression, a 61-second countdown waits for the per-minute token window to reset before retrying, preventing the summary call and retry from both landing in the same minute window. Countdown is shown to the user via `data-status-update` stream parts.

### 6. Frontend status banner (`chat-panel.tsx`)

`data-status-update` stream parts render as a spinner + message banner below the conversation. Used for:
- Compression progress: `"Conversation is too long — compressing history and retrying…"`
- ITPM reset countdown: `"History compressed — waiting for rate limit to reset (61s)…"`
- Rate limit countdown: `"Rate limit reached — retrying in Ns…"`

---

## Files Changed

| File | Change |
|------|--------|
| `src/myagent/sessions/manager.py` | ExceptionGroup unwrapping, `_classify_exc`, rolling summary, compression schedule `[4,2,1]`, 61s ITPM delay, `on_status` callback |
| `src/myagent/api.py` | Wire `on_status` → `status_update` stream event; catch `SessionBusy` |
| `web/src/app/api/chat/route.ts` | Handle `status_update` backend event → `data-status-update` AI SDK part |
| `web/src/lib/chat-stream.ts` | Add `status_update` to `backendStreamEventSchema` |
| `web/src/components/chat/chat-panel.tsx` | Status banner, `RATE_LIMIT_RETRY` countdown + auto-retry |
| `tests/test_sessions.py` | `RollingSummaryTests`: 3 new tests covering 413, 429, and compression flow |

---

## Test Coverage

```
RollingSummaryTests::test_413_raises_friendly_error           PASSED
RollingSummaryTests::test_rate_limit_retries_with_backoff     PASSED
RollingSummaryTests::test_rolling_summary_compresses_and_retries  PASSED
```

All 17 session tests pass.
