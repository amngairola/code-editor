# Collabb — Real-Time Collaborative Code Editor & AI Coding Assistant

Collabb is a real-time collaborative code editor built with React, Monaco Editor, Socket.io, and Node.js/Express. Multiple users can join shared coding rooms to write, synchronize, and execute code together while using an integrated, strictly coding-focused AI assistant for syntax help, bug detection, code explanations, complexity analysis, optimization hints, and full DSA solutions.

---

## Key Features

- **Real-Time Multi-User Collaboration**: Instant delta-based Monaco Editor synchronization (`code-delta`), shared output console (`output-change`), live collaborator lists, and typing indicators over Socket.io rooms.
- **Multi-Language Workspace**: Supports JavaScript, Python, and Java with syntax highlighting, resizable sidebar, and code execution via `/api/run`.
- **Coding-Only AI Assistant**: Docked dark-themed AI panel (hidden by default via a top-right `AI` toggle) restricted strictly to programming, computer science, and software engineering topics.
- **Six Specialized AI Modes**: Syntax Assistant, Bug Detection (with line numbers), Code Explanation, Complexity Analysis, Optimization Hints, and dedicated Full Problem Solution mode.
- **Smart Task Routing & Multi-Provider Support**: Automatic small/large model selection across Groq and Gemini (with Hugging Face Router adapter ready), plus manual model switching and optional second-model verification.
- **Conditional Web Search**: Optional Tavily integration for up-to-date frameworks, libraries, and documentation.
- **Fast, Reliable UX**: SSE token streaming, live execution stage indicators, request cancellation (`Stop`), session-scoped frontend caching, request deduplication, frontend/backend rate limiting, and automatic server wake-up with exponential backoff.

---

## Tech Stack

- **Frontend**: React 19, Vite 7, React Router DOM 7, Tailwind CSS v4, React Context + `useReducer`, Monaco Editor (`@monaco-editor/react`), shadcn/ui (`@radix-ui/react-select`, `@radix-ui/react-tooltip`, `@radix-ui/react-dropdown-menu`, `class-variance-authority`, `clsx`, `tailwind-merge`), Framer Motion, Lucide React, React Markdown, React Syntax Highlighter, React Toastify.
- **Backend**: Node.js (v22+), Express 5, `dotenv`, `cors`.
- **Database**: None (room state, active socket mappings, and rate-limit buckets are stored in memory on the server).
- **Real-Time Communication**: Socket.io (`socket.io` / `socket.io-client`).
- **AI Providers**: Groq (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`), Google Gemini (`gemini-2.5-flash`, `gemini-3.5-flash-lite`), Hugging Face Router adapter (`router.huggingface.co/v1`, disabled by default until a valid token is provided).
- **Search Integration**: Tavily Search API (`https://api.tavily.com/search`).
- **Caching**: Privacy-scoped frontend in-memory LRU + TTL cache (`clint/src/utils/aiCache.js`).
- **Deployment & Infrastructure**: Frontend configured for Vite/Vercel (`clint/`), Backend configured for Node/Render (`server/`).

---

## System Architecture

Collabb separates real-time editing from AI assistance:
- **Collaboration Channel**: `CodeEditor.jsx` captures Monaco model changes and broadcasts operational deltas (`code-delta`), typing events, and console outputs through `SocketContext.jsx` to `server/server.js`.
- **AI Channel**: `AIPanel.jsx` reads either the active Monaco selection or full editor code, manages state and caching through `AIContext.jsx`, checks backend readiness via `GET /api/health`, and streams responses over SSE from `POST /api/ai/assist`. Before any LLM or Tavily call runs, `scopeValidator.js` ensures the request is strictly coding-related.

---

## High-Level Design (HLD)

```mermaid
flowchart TD
    U[User] --> FE[React Frontend]

    FE --> ED[Monaco Editor]
    FE --> AI[AI Assistant Panel]
    FE --> HEALTH[Health Monitor and Backoff]

    ED <-->|Socket.io Events| RT[Socket.io Server]
    RT --> MEM[(In-Memory Room State)]

    HEALTH -->|GET /api/health| BE[Express Backend]

    AI --> CACHE[Frontend Cache and Dedupe]
    CACHE -->|POST /api/ai/assist| API[AI Controller and Rate Limiter]

    API --> SCOPE[Coding Scope Validator]
    SCOPE -->|Out of Scope| AI
    SCOPE -->|Valid Coding Query| ROUTER[Task and Complexity Router]

    ROUTER -->|Docs Needed| TAVILY[Tavily Search]
    ROUTER --> MODEL[Provider Adapter]
    TAVILY --> MODEL

    MODEL --> GROQ[Groq]
    MODEL --> GEMINI[Gemini]
    MODEL --> HF[Hugging Face Router]

    GROQ --> STREAM[SSE Streaming]
    GEMINI --> STREAM
    HF --> STREAM

    STREAM -->|Optional Complex Check| VERIFY[Verification Model]
    VERIFY --> STREAM
    STREAM --> AI
```

---

## AI Request Flow

```mermaid
sequenceDiagram
    actor User
    participant UI as AIPanel + AIContext
    participant Cache as Frontend Cache
    participant API as Express AI Controller
    participant Scope as Scope Validator
    participant Router as Task Router
    participant Tavily as Tavily Search
    participant Model as Primary AI Provider
    participant Verifier as Verification Model

    User->>UI: Click quick action or send message
    UI->>Cache: Check cache key & in-flight map
    alt Cache hit
        Cache-->>UI: Return cached response (0ms)
    else Cache miss
        UI->>API: POST /api/ai/assist
        API->>API: Rate limit & payload validation
        API->>Scope: Validate coding/SWE scope
        alt Out of scope / injection
            Scope-->>UI: JSON { allowed: false, reason: OUT_OF_SCOPE }
            UI-->>User: Display polite coding-only notice
        else Coding related
            Scope->>Router: Classify complexity & select model
            opt Up-to-date docs/API needed
                Router->>Tavily: Fetch up to 4 search snippets
                Tavily-->>Router: Web context + source URLs
            end
            Router->>Model: Stream completion (SSE)
            Model-->>UI: Stream event: chunk tokens
            opt Complex solution or Verify On
                API->>Verifier: Review correctness & edge cases
                Verifier-->>UI: Emit event: verification
            end
            API-->>UI: Emit event: done + timings
            UI->>Cache: Store completed response (10m TTL)
        end
    end
```

---

## Project Folder Structure

```text
collab_parent/
├── README.md
├── docs/
│   └── AI_ARCHITECTURE.md            # Detailed AI internals, routing & timing benchmarks
├── clint/                            # React + Vite frontend
│   ├── package.json
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx                   # Routes, TooltipProvider, health monitor bootstrap
│       ├── socket.js                 # Socket.io client initialization
│       ├── context/
│       │   ├── SocketContext.jsx     # Shared Socket.io React context
│       │   └── AIContext.jsx         # Split React Context + useReducer AI, cache & health state
│       ├── pages/
│       │   ├── Home.jsx              # Room creation & join screen
│       │   └── EditorPage.jsx        # Workspace layout, toolbar, Run Code & AI toggle
│       ├── components/
│       │   ├── CodeEditor.jsx        # Monaco Editor + real-time delta sync
│       │   ├── OutputConsole.jsx     # Shared execution console
│       │   ├── ServerStatusBanner.jsx# Wake-up / backoff status notification
│       │   ├── ParentComponents/     # Resizable sidebar, collaborator list, language picker
│       │   └── ui/                   # shadcn/ui components (button, badge, select, etc.)
│       ├── services/
│       │   ├── AIPanel.jsx           # AI assistant drawer UI & composer
│       │   ├── AIResponseCard.jsx    # Markdown + syntax-highlighted response renderer
│       │   └── aiService.js          # Health check, model list, SSE client
│       └── utils/
│           └── aiCache.js            # Session-scoped LRU+TTL response cache & deduplication
└── server/                           # Node.js + Express + Socket.io backend
    ├── package.json
    ├── server.js                     # Express app, /api/health, route mounts & Socket.io server
    ├── config/
    │   ├── gemini.js                 # Legacy Gemini SDK config for /api/run & legacy routes
    │   └── models.js                 # Centralized provider & model catalog + task defaults
    ├── Route/
    │   ├── aiRoutes.js               # GET /api/ai/models, POST /api/ai/assist
    │   └── runRoutes.js              # POST /api/run and legacy /api/* analysis routes
    ├── controllers/
    │   ├── aiController.js           # Rate limits, scope check, SSE streaming, timings
    │   └── geminiController.js       # /api/run code execution & legacy analysis handlers
    └── services/
        ├── scopeValidator.js         # Deterministic coding-only & injection validator
        ├── taskRouter.js             # Task complexity classification & model/verifier selection
        ├── promptBuilder.js          # Coding-only system prompts & untrusted input delimiters
        ├── aiProvider.js             # Groq, Gemini, and Hugging Face SSE/completion adapters
        └── tavilyService.js          # Conditional Tavily web search tool
```

---

## Installation and Local Setup

### Prerequisites
- **Node.js** v18 or later (tested on Node.js v22.17.0)
- **npm**

### 1. Clone the repository
```bash
git clone https://github.com/amngairola/code-editor.git
cd code-editor
```

### 2. Install backend dependencies
```bash
cd server
npm install
```

### 3. Install frontend dependencies
```bash
cd ../clint
npm install
```

### 4. Configure environment variables
Create `server/.env` and `clint/.env` using the variables listed below.

### 5. Start the backend server
```bash
cd server
npm start
```
The server starts with `nodemon server.js` on `http://localhost:3000` (or the configured `PORT`).

### 6. Start the frontend dev server
In a second terminal:
```bash
cd clint
npm run dev
```
Open `http://localhost:5173` in your browser.

---

## Environment Variables

### Backend (`server/.env`)

| Variable | Required | Description | Example Placeholder |
|---|---|---|---|
| `PORT` | Optional | Express & Socket.io listening port (defaults to `3000`) | `3000` |
| `REACT_APP_FRONTEND_URL` | Required | Allowed frontend origin for Socket.io CORS | `http://localhost:5173` |
| `GROQ_API_KEY` | Required (for Groq models) | API key for Groq (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`) | `gsk_your_groq_api_key` |
| `GEMINI_API_KEY` | Required (for Gemini & `/api/run`) | Google Gemini API key (`gemini-2.5-flash`, `gemini-3.5-flash-lite`) | `AIza_your_gemini_api_key` |
| `HUGGINGFACEHUB_API_TOKEN` | Optional | Hugging Face Router token (enable HF models in `server/config/models.js` when active) | `hf_your_huggingface_token` |
| `TAVILY_KEY` | Optional | Tavily Search API key for documentation/API lookups | `tvly-your_tavily_api_key` |

*(No database or Redis environment variables are used in the current codebase.)*

### Frontend (`clint/.env`)

| Variable | Required | Description | Example Placeholder |
|---|---|---|---|
| `VITE_REACT_APP_BACKEND_URL` | Required | Base URL of the Collabb backend server | `http://localhost:3000` |

---

## AI Features

1. **Syntax Assistant (`syntax`)**: Answers language syntax questions with concise explanations and runnable snippets.
2. **Bug Detection (`bugs`)**: Analyzes selected or full editor code with line numbers, severity tags, and minimal fixes.
3. **Code Explanation (`explain`)**: Breaks down code into a short summary and numbered steps.
4. **Complexity Analysis (`complexity`)**: Explains worst/average time and auxiliary space Big-O complexity.
5. **Optimization Hints (`optimize`)**: Identifies bottlenecks and gives actionable algorithmic/data-structure hints before revealing an optimized approach.
6. **Full Problem Solution (`solution`)**: Dedicated problem-statement + constraints form producing structured Approach, Algorithm, Code, Time/Space Complexity, and Edge Cases.

- **Small & Large Model Routing**: Simple tasks default to fast small models (`groq:openai/gpt-oss-20b`, `gemini:gemini-2.5-flash`, `gemini:gemini-3.5-flash-lite`); complex debugging, optimization, and DSA solutions default to large reasoning models (`groq:openai/gpt-oss-120b`, `groq:qwen/qwen3.8-27b`).
- **Manual Model Selection**: Users can switch models manually via the dropdown; selections persist across task changes in the session.
- **Tavily Search**: Runs conditionally only when questions reference updated APIs, library versions, or documentation.
- **Optional Verification**: Complex solutions (`Verify: Auto`) or opted-in complex tasks (`Verify: On`) run a second-model correctness/edge-case check.
- **Coding-Only Restrictions**: Non-coding requests (politics, general trivia, owner/identity questions, jokes) are rejected before hitting AI providers.

---

## Security & Reliability

- **Coding-Only Scope Validation**: `server/services/scopeValidator.js` blocks out-of-scope topics and prompt-injection overrides on `/api/ai/assist` and legacy `/api/*` analysis routes before any provider or Tavily call.
- **Prompt Injection Safeguards**: `server/services/promptBuilder.js` enforces `CODING_ONLY_SYSTEM_GUARD` across all providers and wraps user code, problems, queries, and web snippets in `<untrusted_*>` delimiters.
- **API Key Protection**: All provider and Tavily credentials stay exclusively in `server/.env`; `/api/ai/models` exposes only model metadata.
- **Backend Rate Limiting**: Two-tier sliding-window limits in `aiController.js` (`25 req/min` standard, `8 req/min` for Full Solution/Verification) returning HTTP `429` with `Retry-After`.
- **Frontend Request Protection & Caching**: `AIContext.jsx` and `aiCache.js` prevent rapid duplicate clicks, apply short post-request cooldowns, deduplicate identical in-flight requests, and cache completed responses per tab session + room (`10 min` TTL, max `40` entries).
- **Server Health & Exponential Backoff**: `App.jsx` checks `GET /api/health` on load; if sleeping/unreachable, `ServerStatusBanner.jsx` displays live status and retries at `2s`, `4s`, `8s`, `16s`, `30s` (capped at `30s` with jitter) while keeping the Monaco editor usable.

---

## Running Tests & Scripts

From `clint/`:
```bash
npm run dev      # Start Vite dev server (http://localhost:5173)
npm run build    # Production bundle build (dist/)
npm run lint     # Run ESLint across clint/
npm run preview  # Preview production build
```

From `server/`:
```bash
npm start        # Start backend with nodemon (server.js)
```
*(Note: `server/package.json` `"test"` script is currently a placeholder exiting with code `1`; end-to-end API, scope, caching, and Socket.io verification scripts can be run with Node v22 against the running server.)*

---

## Deployment

- **Frontend (Vercel)**: Deploy `clint/` with build command `npm run build`, output directory `dist`, and environment variable `VITE_REACT_APP_BACKEND_URL` pointing to your deployed backend URL.
- **Backend (Render / Node Host)**: Deploy `server/` with start command `npm start` (or `node server.js`) and set `PORT`, `REACT_APP_FRONTEND_URL` (your deployed Vercel URL), `GROQ_API_KEY`, `GEMINI_API_KEY`, and optionally `TAVILY_KEY` and `HUGGINGFACEHUB_API_TOKEN`. On platforms with cold starts, Collabb's `/api/health` exponential backoff banner automatically wakes and reconnects the backend without reloading the editor.

---

## Additional Documentation

- [AI Architecture, Routing & Performance Guide](docs/AI_ARCHITECTURE.md)
