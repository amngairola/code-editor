# Collabb AI Architecture & Performance Guide

This document describes the **actual implemented architecture** of Collabb's AI coding assistant across the React frontend (`clint/`) and Node.js/Express backend (`server/`).

---

## A. Overall AI Architecture

| Layer | File(s) | Responsibility |
|---|---|---|
| **Editor Integration** | `clint/src/pages/EditorPage.jsx` | Renders top-right `AI` toggle button (hidden by default) and passes `codeRef`, `editorInstanceRef`, `language`, and `roomId` to `AIPanel`. |
| **AI Assistant UI** | `clint/src/services/AIPanel.jsx` | Docked right-side panel with header, New Chat, shadcn/ui Radix `Select` model selector, verification/cache `DropdownMenu`, 6 quick actions, Full Solution form, conversation list, and multiline composer. |
| **Markdown & Code UI** | `clint/src/services/AIResponseCard.jsx` | Renders streamed Markdown via `react-markdown` and syntax-highlighted code blocks via `react-syntax-highlighter` (`vscDarkPlus`) with per-block Copy buttons. |
| **Server Status UI** | `clint/src/components/ServerStatusBanner.jsx` | Non-blocking top banner driven by `/api/health` polling with exponential backoff (`2s -> 4s -> 8s -> 16s -> 30s`). |
| **State Management** | `clint/src/context/AIContext.jsx` | Split React Context + `useReducer` managing `isOpen`, selected task/model, verification mode, conversation messages, SSE streaming state, `AbortController` cancellation, cooldown timers, and server health state. |
| **Client Cache** | `clint/src/utils/aiCache.js` | Session-scoped in-memory LRU+TTL cache (`10 min` TTL, `40` max entries) and in-flight request deduplication `Map`. |
| **Frontend API Client** | `clint/src/services/aiService.js` | `checkHealth()`, `getModels()`, and `streamAssist()` (handles JSON `OUT_OF_SCOPE` responses, HTTP `429` `Retry-After`, connectivity detection, and SSE frame parsing). |
| **API Routes** | `server/Route/aiRoutes.js`, `server/Route/runRoutes.js`, `server/server.js` | Exposes `GET /api/health`, `GET /api/ai/models`, `POST /api/ai/assist`, plus legacy `/api/bugs`, `/api/hints`, `/api/optimize`, `/api/explain`, `/api/complexity`, and `/api/run`. |
| **AI Controller** | `server/controllers/aiController.js` | Validates request size/fields, enforces two-tier sliding-window rate limits, invokes `validateCodingScope`, tracks duplicate in-flight requests, coordinates Tavily, streams SSE events, runs optional verification, and records stage timings. |
| **Scope Validator** | `server/services/scopeValidator.js` | Fast deterministic classifier (`< 1ms`) rejecting non-coding topics and prompt-injection overrides before any provider or Tavily call. |
| **Task & Model Router** | `server/services/taskRouter.js`, `server/config/models.js` | Centralized model catalog, per-task Auto defaults (`TASK_DEFAULT_MODELS`), complexity classifier, fallback chain, and verification model selector. |
| **Prompt Builder** | `server/services/promptBuilder.js` | Task-specific system/user prompts wrapped with `CODING_ONLY_SYSTEM_GUARD` and `<untrusted_*>` delimiters. |
| **Provider Adapter** | `server/services/aiProvider.js` | Native `fetch` SSE streaming & completion adapters for Groq, Gemini, and Hugging Face Router with `AbortSignal` timeouts and client-disconnect cancellation. |
| **Web Search Tool** | `server/services/tavilyService.js` | Conditional Tavily API client (`https://api.tavily.com/search`, `8s` timeout) fetching up to 4 trimmed documentation snippets + source URLs. |

---

## B. Complete Request Lifecycle

1. **User opens AI panel** (`isOpen` toggles `false -> true` via top-right `AI` button in `EditorPage.jsx`). `AIPanel` fetches `GET /api/ai/models` once if not already loaded.
2. **User triggers a quick action or enters a prompt** in the composer (`syntax`, `bugs`, `explain`, `complexity`, `optimize`, `solution`, or `chat`).
3. **Frontend collects minimal editor context** (`AIPanel.jsx` -> `getEditorContext()`):
   - Reads Monaco's active selection (`editor.getSelection()` / `getValueInRange()`).
   - Sends `selectedCode` when text is highlighted; otherwise falls back to `editor.getValue()` (`codeRef.current`).
4. **Frontend guards, deduplicates, and checks cache** (`AIContext.jsx` + `aiCache.js`):
   - Blocks sending if `serverStatus` is not ready (`waking` / `reconnecting` / `failed`), or if a request cooldown is active.
   - Computes deterministic cache key (`roomId`, `task`, `prompt`, `selectedCode`/`code`, `language`, `selectedModel`, `resolvedModel`, `problem`, `constraints`, `enableVerification`).
   - Deduplicates simultaneous identical in-flight requests via `inFlightKeys`.
   - Returns immediately on cache hit (`Cached` badge, `0` backend calls) unless `bypassCache: true` (via the **Regenerate** button).
5. **Backend receives `POST /api/ai/assist`** (`aiController.js`):
   - Validates `task`, checks two-tier IP/user rate limits (`25/min` standard, `8/min` expensive `solution`/verification), checks `MAX_PAYLOAD_CHARS` (`35,000`), and verifies required fields (e.g., `problem` required for `solution`).
6. **Backend runs deterministic scope validation** (`scopeValidator.js` — **mandatory**):
   - Evaluates prompt-injection patterns, explicit out-of-scope patterns, coding/CS/SWE signals, and editor context.
   - **If rejected (`allowed: false`):** Immediately returns HTTP `200` JSON `{ allowed: false, reason: "OUT_OF_SCOPE", message, timings }`. **No AI provider or Tavily call is made.** Frontend renders the message as a normal assistant message and does not cache it.
7. **Duplicate in-flight guard & task/model routing** (`taskRouter.js` — **mandatory**):
   - Rejects identical concurrent requests (`409`).
   - Resolves primary model (manual override or task-based Auto default), fallback model, and whether verification applies.
8. **SSE stream starts** (`Content-Type: text/event-stream`):
   - Emits `event: status` (`"Understanding your request..."`, `"Analyzing your code..."` when code is present).
9. **Optional Tavily search** (`tavilyService.js` — **optional**):
   - Only triggered when `shouldSearchWithTavily()` matches documentation/version/API lookup intent on `syntax`, `chat`, or `bugs`.
   - Emits `event: status` (`"Searching documentation..."`) and fetches up to 4 results (`8s` timeout). Skipped completely (`0ms`) for local code explanation, complexity, optimization, and standard syntax/CS questions.
10. **Primary model streams response** (`aiProvider.js` — **mandatory**):
    - Emits `event: meta` (provider, model, tier, sources) and `event: status` (`"Generating your answer..."`).
    - Streams provider SSE tokens immediately to the client as `event: chunk`.
    - In `auto` mode, if the primary provider fails before streaming output, automatically retries once with `fallbackModel`.
11. **Optional second-model verification** (`aiController.js` — **optional**):
    - Runs only when `enableVerification === "auto"` on `solution`, or when user selects `Verify: On` on complex tasks (`solution`, complex `bugs`/`optimize`).
    - Emits `event: status` (`"Checking edge cases & verifying..."`), calls `verifierModel` non-streaming with a `15s` timeout, and emits `event: verification`. Failures/timeouts degrade gracefully without failing the main response.
12. **Completion & caching**:
    - Backend emits `event: done` with `elapsedMs` and `timings`, and logs a sanitized `[AI Timing]` summary.
    - Frontend caches complete, non-error, non-cancelled responses in `aiCache.js` and starts a short post-request cooldown (`1.5s` standard, `3s` for `solution`).

---

## C. Model Routing (`server/config/models.js` & `server/services/taskRouter.js`)

### Configured Providers & Models

| Tier | Model ID | Provider | Model Name | Context Window | Notes |
|---|---|---|---|---|---|
| **Small** | `groq:openai/gpt-oss-20b` | Groq | `openai/gpt-oss-20b` | 131,072 | Active (`reasoningEffort: "low"`) |
| **Small** | `gemini:gemini-3.5-flash-lite` | Gemini | `gemini-3.5-flash-lite` | 1,048,576 | Active |
| **Small** | `gemini:gemini-2.5-flash` | Gemini | `gemini-2.5-flash` | 1,048,576 | Active |
| **Large** | `groq:openai/gpt-oss-120b` | Groq | `openai/gpt-oss-120b` | 131,072 | Active (`reasoningEffort: "medium"`) |
| **Large** | `groq:qwen/qwen3.8-27b` | Groq | `qwen/qwen3.8-27b` | 131,072 | Active (also primary verifier) |
| **Large** | `huggingface:Qwen/Qwen2.5-Coder-32B-Instruct` | Hugging Face | `Qwen/Qwen2.5-Coder-32B-Instruct` | 32,768 | Adapter implemented; `enabled: false` because current `.env` `HUGGINGFACEHUB_API_TOKEN` returned `401` (expired) |

### Task-to-Default Model Mapping (`Auto` Mode)

| Task | Complexity Rule | Default Model | Why |
|---|---|---|---|
| `syntax` | Always `simple` | `groq:openai/gpt-oss-20b` | Low-latency syntax lookups |
| `explain` | Always `simple` | `gemini:gemini-2.5-flash` | Fast, clear step-by-step explanations |
| `complexity` | Always `simple` | `gemini:gemini-3.5-flash-lite` | Lightweight Big-O analysis |
| `bugs` (basic) | `<= 60` lines & no complex keywords | `groq:openai/gpt-oss-20b` | Fast single-model bug detection |
| `bugs` (complex) | `> 60` lines or concurrency/security keywords | `groq:openai/gpt-oss-120b` | Deeper multi-condition reasoning |
| `optimize` (simple) | `<= 35` lines & no complex algo keywords | `groq:openai/gpt-oss-20b` | Quick refactoring hints |
| `optimize` (complex) | `> 35` lines or algorithmic keywords | `groq:openai/gpt-oss-120b` | Algorithmic/DS optimization |
| `solution` | Always `complex` | `groq:openai/gpt-oss-120b` | High-accuracy DSA implementation |
| `chat` (simple) | Short Q&A / CS theory | `groq:openai/gpt-oss-20b` | Instant conceptual answers |
| `chat` (complex) | Long prompt/code or DSA/architecture keywords | `groq:openai/gpt-oss-120b` | Deep system/algorithm reasoning |
| Verification | `solution` (in Auto) or complex tasks (`Verify: On`) | `groq:qwen/qwen3.8-27b` | Distinct second-opinion reviewer |

Manual selections (`selectedModel !== "auto"`) are validated against enabled models and respected across task switches without silent overrides.

---

## D. Tavily Tool Calling (`server/services/tavilyService.js`)

- **Trigger logic (`shouldSearchWithTavily`)**:
  - Skipped (`false`) for `explain`, `complexity`, and `optimize`.
  - For `syntax`, `chat`, and `bugs`, triggered **only** when `SEARCH_INTENT_REGEX` matches up-to-date APIs/versions/docs keywords (e.g., `latest`, `2025`, `2026`, `docs`, `documentation`, `changelog`, `deprecated`, `react 19`, `vite 7`, `tailwind v4`, `express 5`, `gemini api`, `groq api`, `tavily`, etc.).
- **Execution**: Sends `POST https://api.tavily.com/search` (`search_depth: "basic"`, `max_results: 4`, `8s` timeout).
- **Context & Sources**: Snippets are truncated to 450 chars each, wrapped inside `<untrusted_web_context>` tags for the primary model, and returned to the frontend as clickable source links in `event: meta`. Failures/timeouts log a warning and degrade gracefully without blocking generation.

---

## E. Multi-Model Verification

- **When triggered**: `route.shouldVerify` is `true` for `solution` when `enableVerification === "auto"`, or for `solution`/`bugs`/`optimize` (complex) when `enableVerification === true`. Simple questions (`syntax`, `explain`, `complexity`, basic `chat`) always use a **single model**.
- **How it works**: After the primary model finishes streaming `fullAnswer`, the backend switches status to `"Checking edge cases & verifying..."` and sends `buildVerificationPrompt()` (using `CODING_ONLY_SYSTEM_GUARD`) to `verifierModel` (`groq:qwen/qwen3.8-27b`, or `groq:openai/gpt-oss-120b` if the primary was Qwen 3.8).
- **Checks performed**: Logical/off-by-one errors, unhandled edge cases, Big-O accuracy, and invented APIs.
- **Failure/timeout handling**: Bounded by a `15s` timeout (`AbortSignal.timeout(15000)`). If verification fails or times out, the main streamed answer remains intact and a fallback notice is emitted in `event: verification`.

---

## F. Streaming Architecture

- **Transport**: HTTP `POST /api/ai/assist` returning `text/event-stream; charset=utf-8` (SSE) consumed via `fetch()` + `ReadableStream` (`response.body.getReader()`) in `clint/src/services/aiService.js`.
- **Event Types**:
  - `status`: Real stage updates (`routing`, `analyzing`, `searching`, `generating`, `verifying`).
  - `meta`: Selected provider, model, tier, complexity, and Tavily sources.
  - `chunk`: Incremental text deltas emitted immediately as Groq/Gemini/HF SSE lines arrive.
  - `verification`: Second-model review result.
  - `done`: Final `elapsedMs`, server `timings`, and `verification`.
  - `error`: Recoverable or rate-limit errors.
- **Cancellation**: Frontend `cancelGeneration()` calls `AbortController.abort()` on the active `fetch`, closing the HTTP stream. On the backend, `res.on("close")` detects premature client disconnect and aborts upstream provider/Tavily `fetch` requests immediately.
- **Caching on completion**: Only when `onDone` completes with non-empty text and no error/abort is the response written to `aiCache.js`.

---

## G. Why AI Responses Are Fast (Measured Performance)

| Optimization | How it improves speed | Implemented? | Source |
|---|---|---|---|
| **Small model routing** | Routes `syntax`, `explain`, `complexity`, basic `bugs`, and simple `chat` to low-latency models (`openai/gpt-oss-20b` with `reasoningEffort: "low"`, `gemini-2.5-flash`, `gemini-3.5-flash-lite`) | Yes | `server/config/models.js`, `server/services/taskRouter.js` |
| **Groq LPU inference** | Groq-hosted models (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`) run on high-throughput inference hardware | Yes | `server/services/aiProvider.js` |
| **SSE Streaming** | Tokens appear in the UI as soon as the first delta arrives (TTFT) instead of waiting for full completion | Yes | `server/controllers/aiController.js`, `clint/src/services/aiService.js` |
| **Frontend caching** | Identical repeated requests return in `0ms` from `aiCache.js` with zero network/provider calls | Yes | `clint/src/utils/aiCache.js`, `clint/src/context/AIContext.jsx` |
| **Request deduplication** | Prevents duplicate simultaneous calls via `inFlightKeys` (frontend) and `inFlightRequests` (backend) | Yes | `clint/src/utils/aiCache.js`, `server/controllers/aiController.js` |
| **Conditional Tavily** | Skips web search (`0ms`) for local code analysis and standard syntax/CS theory | Yes | `server/services/tavilyService.js` |
| **Selective verification** | Skips second-model calls (`0ms`) for all simple tasks; only verifies `solution` / opted-in complex runs | Yes | `server/services/taskRouter.js` |
| **Context reduction** | Sends only `selectedCode` when highlighted (instead of full file) and caps code at 18,000 chars / history at 8 turns | Yes | `clint/src/services/AIPanel.jsx`, `server/services/promptBuilder.js` |
| **Deterministic scope check** | Rejects out-of-scope and prompt-injection queries in `< 1ms` without invoking an LLM classifier | Yes | `server/services/scopeValidator.js` |

### Observed Local Timing Measurements (`[AI Timing]`)

Measured locally on `http://localhost:3000` (`server/controllers/aiController.js`):

| Scenario | Model | Scope Check | Routing | Tavily | TTFT | Primary Gen | Verify | Total |
|---|---|---|---|---|---|---|---|---|
| Out-of-scope rejection | None (blocked) | `0.02–0.20 ms` | — | `0 ms` | — | `0 ms` | `0 ms` | `6–18 ms` (client RTT) |
| CS theory (`CAP theorem`) | `groq:openai/gpt-oss-20b` | `< 1 ms` | `< 1 ms` | `0 ms` | `307 ms` | — | `0 ms` | `352 ms` |
| Syntax (`Python dict comp`) | `groq:openai/gpt-oss-20b` | `0.03 ms` | `0.28 ms` | `0 ms` | `788 ms` | `869 ms` | `0 ms` | `870 ms` |
| Explain (`JS snippet`) | `gemini:gemini-2.5-flash` | `0.10 ms` | `0.58 ms` | `0 ms` | `1135 ms` | `1351 ms` | `0 ms` | `1355 ms` |
| Complexity (`Python fib`) | `gemini:gemini-3.5-flash-lite` | `0.20 ms` | `0.46 ms` | `0 ms` | `739 ms` | `899 ms` | `0 ms` | `901 ms` |
| Tavily-assisted (`React 19`) | `groq:openai/gpt-oss-20b` | `0.02 ms` | `0.18 ms` | `1762 ms` | `627 ms` | `1115 ms` | `0 ms` | `2878 ms` |
| Full Solution + Verification | `groq:openai/gpt-oss-120b` + `qwen3.8-27b` | `0.04 ms` | `0.31 ms` | `0 ms` | `614 ms` | `2150 ms` | `700 ms` | `2851 ms` |

### Local vs. Deployed Performance Differences

Local development (`localhost`) eliminates internet hop latency between browser and Express, runs on an already-warm Node.js process, and experiences zero cold starts. In production deployments (e.g., Vercel frontend + Render backend):
- **Cold starts**: Free/sleeping backend instances may take several seconds to boot; Collabb handles this transparently with `GET /api/health` and exponential backoff in `ServerStatusBanner.jsx`.
- **Network RTT & TLS**: Browser-to-backend SSE setup adds geographic RTT (`50–250ms+`).
- **Provider load & rate limits**: Free-tier provider queues (such as Gemini `503` high-demand spikes or `429` RPM/TPM limits) can increase TTFT and trigger automatic fallback routing.
