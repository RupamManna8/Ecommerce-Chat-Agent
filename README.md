# Lum Shopping Assistant Server

Lum is LumGrid’s standalone Node.js and Express shopping assistant server. It exposes an authenticated HTTP + SSE API powered by a LangGraph agent workflow, validated commerce tools, hybrid MongoDB/Atlas retrieval, BullMQ background indexing, and AICredits or Google Gemini model providers.

## Architecture

### High-level system overview

```text
+-----------------------------------------------------------------------------------+
|                        Client App (Storefront / API Consumer)                     |
+-----------------------------------------+-----------------------------------------+
                                          | HTTPS + Cookie (token)
                                          v
+-----------------------------------------------------------------------------------+
|                        Express Server (server.js / app.js)                        |
|   - /health               - /api/auth (register, login, logout, me)               |
|   - /api/ai               - CORS (FRONTEND_URL) & Cookie / JSON (32kb)            |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|                         Security & Request Guardrails (api/)                      |
|  config/security.js (Origin/Referer) -> middlewares/isAuth.js (JWT Cookie)        |
|  -> express-rate-limit (45/min) -> api/quota.js (10/day UTC, 50-char cap)         |
|  -> api/deadline.js (10s timeout budget, disconnect abort, SSE stream)            |
|  -> middlewares/isAdmin.js (Admin metrics & run inspection)                       |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|                        LangGraph Agent Core (agent/graph.js)                      |
|                                                                                   |
|   [screen] --- (Greeting / Guardrail Block) ----------------------------+         |
|      |                                                                  |         |
|      +--- (Direct Account / Store Intent) ---+                          |         |
|      |                                       v                          v         |
|      +---> [plan] ----------------------> [tools] -----------------> [respond]    |
|            (LLM / Fallback DAG)    ^     (Parallel Reads /     (Grounded Cards,   |
|               |                    |      Approval Gate)        SSE Events,       |
|               +--- (Follow-up) ----+                            History Save)     |
+------------------------------------+------------------------------------+---------+
                                     |                                    |
         +---------------------------+                                    |
         v                                                                v
+---------------------------------------------+   +---------------------------------+
|         Commerce & Retrieval Layer          |   |      External AI Providers      |
|  - commerce/tools.js (Zod tool registry)    |   |  - AICredits Gateway            |
|  - commerce/commerce.js (Cart, Wishlist,    |   |    (Planner, Wording, Embeds)   |
|    Orders, Budget Optimizer, Compatibility) |   |  - Google Gemini API            |
|  - retrieval/retrieval.js (Keyword + Atlas  |   |    (LLM & Embeddings)           |
|    Vector/Search + RRF + Cohere Rerank)     |   |  - Cohere Rerank API (Optional) |
|  - retrieval/indexing.js (BullMQ Worker)    |   +---------------------------------+
+----------------------+----------------------+
                       |
                       v
+-----------------------------------------------------------------------------------+
|                              Storage & Caching Layer                              |
|  - MongoDB / Atlas: users, products, orders, conversations, agent_runs, messages, |
|    user_preferences, agent_feedback, ai_chat_quotas, tool_logs,                   |
|    product_embeddings, knowledge_documents, knowledge_chunks                      |
|  - Redis (Optional): query/embedding cache & BullMQ product-index queue           |
+-----------------------------------------------------------------------------------+
```

```mermaid
flowchart TD
    Client["Client App (Storefront or API Consumer)"] -->|"HTTPS + Cookie (token)"| Express["Express Server (app.js / server.js)"]

    Express --> AuthRoutes["Auth Routes (/api/auth)"]
    Express --> OriginCheck["Origin Check (config/security.js)"]
    OriginCheck --> AuthMW["JWT Cookie Auth (middlewares/isAuth.js)"]
    AuthMW --> Quota["Rate Limit & Daily Quota (api/quota.js)"]
    Quota --> Deadline["Request Deadline & SSE (api/deadline.js)"]
    Deadline --> AIRoutes["AI Routes (/api/ai)"]
    AIRoutes -->|"Admin Only"| AdminMW["Admin Gate (middlewares/isAdmin.js)"]

    subgraph Agent["LangGraph Agent Core (agent/)"]
        Screen["screen (Guard & Fast Intent)"]
        Plan["plan (Structured Planner)"]
        Tools["tools (Validated Execution)"]
        Respond["respond (Grounded Reply & Wording)"]

        Screen -->|"Greeting or Blocked"| Respond
        Screen -->|"Direct Account or Store Intent"| Tools
        Screen -->|"Needs LLM Plan"| Plan
        Plan -->|"Execute Tools"| Tools
        Plan -->|"Clarify or Unsupported"| Respond
        Tools -->|"Follow-up Needed"| Plan
        Tools -->|"Ready"| Respond
    end

    AIRoutes --> Screen

    subgraph Domain["Commerce and Retrieval"]
        ToolReg["Tool Registry (commerce/tools.js)"]
        Commerce["Cart, Wishlist, Orders, Bundles (commerce/)"]
        Retrieval["Hybrid Search + RRF + Rerank (retrieval/retrieval.js)"]
        Indexer["BullMQ Index Worker (retrieval/indexing.js)"]
    end

    Tools --> ToolReg
    ToolReg --> Commerce
    ToolReg --> Retrieval

    subgraph Providers["External AI Providers"]
        AICredits["AICredits Gateway"]
        Gemini["Google Gemini API"]
        Cohere["Cohere Rerank API (Optional)"]
    end

    Plan --> AICredits
    Plan --> Gemini
    Respond --> AICredits
    Retrieval --> AICredits
    Retrieval --> Gemini
    Retrieval --> Cohere

    subgraph Storage["Data and Caching"]
        Mongo["MongoDB / Atlas"]
        Redis["Redis (Cache & BullMQ)"]
    end

    Commerce --> Mongo
    Retrieval --> Mongo
    Retrieval --> Redis
    Indexer --> Redis
    Indexer --> Mongo
```

### Core layers and directory guide

| Path | Responsibility |
| --- | --- |
| `server.js` | Server bootstrap: loads environment config, connects MongoDB, initializes Mongoose indexes, starts BullMQ indexing, and manages graceful shutdown. |
| `app.js` | Express application factory: trust-proxy setup, CORS for `FRONTEND_URL`, cookie parsing, JSON body limit (`32kb`), `/health`, `/api/auth`, and `/api/ai` mounting. |
| `config.js` | Validates `LLM_PROVIDER`, `EMBEDDING_PROVIDER`, integer bounds, RAG/agent thresholds, and structured JSON telemetry logging. |
| `config/security.js` | Origin extraction (`Origin` / `Referer`) and `FRONTEND_URL` allowlist validation. |
| `middlewares/` | `isAuth.js` (verifies `token` JWT cookie into `req.userId`) and `isAdmin.js` (verifies `users.role === "admin"`). |
| `models/` | Core storefront Mongoose models: `user.js` (`cart`, `wishlist`, `address`, `role`, `aiAppliedOperations`), `products.js`, and `order.js`. |
| `api/` | `routes.js` (chat, SSE streaming, approvals, conversations, preferences, feedback, admin metrics), `auth.js` (register/login/logout/me), `quota.js` (10 UTC daily messages, 50-char limit), and `deadline.js` (10s budget & stage timing). |
| `agent/` | `graph.js` (LangGraph `StateGraph`), `agent.js` (context loading, budget tracking, run persistence), `guard.js` (prompt/scope/foreign-account guards), `account-intent.js` (deterministic fast paths), `planner.js` (structured plan schema & DAG validation), `tool-execution.js` (timeouts, retries, `ToolLog`), and `response.js` (grounded components & optional wording selection). |
| `commerce/` | `tools.js` (Zod-validated tool registry), `commerce.js` (budget optimization, spec compatibility, idempotent `mutateList`, order reads), `alternatives.js` (similar product lookup), `page-directory.js` (store guide), and `currency.js` (USD-to-INR conversion at `93` INR/USD). |
| `memory/` | `models.js` (Mongoose schemas & TTL indexes for conversations, runs, messages, preferences, feedback, quotas, tool logs, embeddings, and knowledge chunks), `preferences.js` (opt-in preference inference), and `account-cache.js` (5-minute per-process account snapshot cache). |
| `providers/` | `providers.js` adapters for AICredits (`chat/completions`, `embeddings`) and Google Gemini (`generateContent`, `embedContent`). |
| `retrieval/` | `retrieval.js` (keyword, Atlas Search, Atlas Vector Search, Reciprocal Rank Fusion, optional Cohere reranking, Redis cache) and `indexing.js` (BullMQ product sync queue & worker). |
| `prompts/` | Editable instructions in [planner.md](prompts/planner.md) and [response.md](prompts/response.md) loaded by `prompts/index.js`. |
| `scripts/` | Index maintenance CLI (`maintenance.js`), evaluation runner (`evaluation.js`, `evaluate-agent.js`), and benchmark dataset (`evaluation-cases.json`). |
| `tests/` | Vitest and Supertest test suite covering workflow, planning, security boundaries, providers, alternatives, and deadlines. |

### Request & LangGraph execution lifecycle

1. **Ingress & Guardrails (`api/routes.js`, `api/deadline.js`, `api/quota.js`)**
   - Rejects requests when `ENABLE_AI !== "true"` (`503`), blocks direct browser document navigation (`403`), enforces `FRONTEND_URL` origin checks (`403`), verifies the signed `token` HTTP-only cookie (`401`), and applies per-user rate limiting (45 req/min; admins exempt on chat endpoints).
   - Creates an `AbortController` tied to the configured `AGENT_TIMEOUT_MS` (default `10000` ms minus a `250` ms transport reserve) and detects client disconnects.
   - Enforces a 50-character message limit, redacts leaked credentials/card numbers before storage, acquires a per-conversation lease lock (`activeRun` / `leaseUntil`), supports idempotent `requestId` replay, and reserves 1 of 10 daily UTC customer chat slots.
2. **LangGraph State Machine (`agent/graph.js`, `agent/agent.js`)**
   - **`screen`**: Runs `guardQuery` (greetings, out-of-scope, or prompt/data-exfiltration checks). Matches deterministic fast paths (`similarProductPlan`, `accountReadPlan`, `storeIntentPlan`) when possible; otherwise loads recent conversation history, preferences, categories, and displayed product snapshots before invoking `plan`.
   - **`plan`**: Calls `llmProvider.plan` with a strict Zod JSON schema (or falls back to deterministic local rules on provider failure). Validates DAG dependencies, tool names, and argument schemas via `validatePlan` and enforces `allowedPlan`.
   - **`tools`**: Executes dependency-ready read tools in parallel (with per-tool timeouts and `ToolLog` recording). Write actions (`add_to_cart`, `add_multiple_to_cart`, `remove_from_cart`, `update_cart_quantity`, `add_to_wishlist`, `remove_from_wishlist`) never execute automatically—they emit a `pending` approval payload (`awaiting_approval`, 5-minute expiry) for explicit user confirmation via `/api/ai/runs/:runId/approve`.
   - **`respond`**: Builds grounded UI components (`products`, `comparison`, `bundle`, `cart`, `wishlist`, `orders`, `addresses`, `account`, `categories`, `guide`, `policies`) strictly from verified tool outputs, optionally picks customer-facing phrasing via `chooseResponse`, commits the run state, emits SSE events (`run.started`, `status.updated`, `tool.started`, `tool.completed`, `message.delta`, `component.created`, `approval.required`, `run.completed`), and persists read history asynchronously after flushing the terminal response.

### Data & security boundaries

- **Authoritative prices & currency**: Product prices in `products` are stored in USD and converted to INR at `93` INR/USD (`commerce/currency.js`). Cart and wishlist snapshots retain USD for storefront compatibility, while assistant responses and Atlas `metadata.price` use INR.
- **Human-in-the-loop writes**: Every cart/wishlist mutation requires `POST /api/ai/runs/:runId/approve` and uses `aiAppliedOperations` plus optimistic `updatedAt` checks in `commerce/commerce.js` to guarantee idempotency and prevent price/stock drift since approval.
- **Account isolation & PII minimization**: Orders (`Orders.forCustomer`) and conversations are strictly scoped to `req.userId`. Saved street addresses are never sent to the LLM (`get_saved_addresses` returns only the count).
- **Data retention**: MongoDB TTL indexes automatically expire `agent_runs` after 90 days, `tool_logs` after 30 days, and `ai_chat_quotas` at UTC midnight.

---

## HTTP API Reference

### Health & Authentication

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Server liveness, AI feature flag, and MongoDB connection state |
| `POST` | `/api/auth/register` | Public | Create user account and set signed HTTP-only `token` cookie |
| `POST` | `/api/auth/login` | Public | Authenticate user and set `token` cookie |
| `POST` | `/api/auth/logout` | Public | Clear session `token` cookie |
| `GET` | `/api/auth/me` | Cookie | Return signed-in user profile and role |

### Shopping Assistant (`/api/ai`)

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/ai/chat` | Customer/Admin | Synchronous chat turn (`conversationId`, `requestId` UUID, `message` <= 50 chars) |
| `POST` | `/api/ai/chat/stream` | Customer/Admin | SSE streaming chat turn (`run.started`, `tool.*`, `message.delta`, `component.created`, `run.completed` / `run.failed`) |
| `GET` | `/api/ai/quota` | Customer/Admin | Daily UTC chat allowance and reset timestamp |
| `GET` | `/api/ai/conversations` | Customer/Admin | Paginated list of active conversations |
| `POST` | `/api/ai/conversations` | Customer/Admin | Create a new conversation |
| `GET` | `/api/ai/conversations/:id/messages` | Customer/Admin | Fetch conversation messages and active pending approvals |
| `DELETE` | `/api/ai/conversations/:id` | Customer/Admin | Archive conversation and delete its messages and runs |
| `GET` | `/api/ai/runs/:runId` | Customer/Admin | Inspect run status, reply, and active pending approval |
| `POST` | `/api/ai/runs/:runId/cancel` | Customer/Admin | Cancel an active running request |
| `POST` | `/api/ai/runs/:runId/approve` | Customer/Admin | Confirm and execute a pending cart/wishlist mutation (supports JSON or SSE) |
| `POST` | `/api/ai/runs/:runId/reject` | Customer/Admin | Decline a pending cart/wishlist mutation |
| `GET` | `/api/ai/preferences` | Customer/Admin | Get explicit and inferred shopping preferences |
| `PATCH` | `/api/ai/preferences` | Customer/Admin | Update explicit preferences or toggle preference inference |
| `DELETE` | `/api/ai/preferences` | Customer/Admin | Clear stored shopping preferences |
| `POST` | `/api/ai/feedback` | Customer/Admin | Submit thumbs up/down (`1` / `-1`) and optional comment on a run |
| `GET` | `/api/ai/admin/metrics` | Admin | Aggregate latency, token usage, cost estimate, tool stats, and feedback |
| `GET` | `/api/ai/admin/runs/:userId/:runId` | Admin | Inspect per-step verification and `ToolLog` timeline for a run |

---

## Local Setup

1. **Prerequisites**: Use Node.js `22.12` or later. Install dependencies:
   ```bash
   npm install
   ```
2. **Environment configuration**: Copy `.env.example` to `.env` and fill in your credentials:
   ```bash
   cp .env.example .env
   ```
   - Set `MONGODB_URI` (or `db_url`), `jwt_secret`, `FRONTEND_URL` (exact allowed origin, e.g. `http://localhost:5173`), and `ENABLE_AI=true`.
   - Set `LLM_PROVIDER=aicredits` and `EMBEDDING_PROVIDER=aicredits` with `AICREDITS_API_KEY`, or switch either to `gemini` with `GEMINI_API_KEY`.
   - Optional: configure `COHERE_API_KEY` + `ENABLE_RERANKING=true` and `REDIS_URL` for caching and BullMQ indexing.
3. **Start the server**:
   ```bash
   npm start
   # or for auto-reload during development:
   npm run dev
   ```
   By default the server listens on `http://localhost:9000` (`PORT=9000`).
4. **Admin access**: Have a database administrator set the trusted user's `users.role` field to `"admin"`. Public registration always creates `"customer"` accounts. Administrators are exempt from the daily chat quota and chat rate limit and can query `/api/ai/admin/metrics`.

## Prompts & Customization

- Edit [prompts/planner.md](prompts/planner.md) to adjust how Lum plans and selects tools.
- Edit [prompts/response.md](prompts/response.md) to adjust how Lum picks between verified response variants.
- Restart the server after editing either prompt file.

## Atlas Search & Redis

Run the index definition generator to print the exact Atlas Search & Vector Search index JSON for your configured `EMBEDDING_DIMENSIONS`:
```bash
npm run ai:index -- definitions
```
- Create `urbanvolt_vector` (or your `MONGODB_VECTOR_INDEX`) as a Vector Search index on both `product_embeddings` and `knowledge_chunks`.
- Create `urbanvolt_search` (or your `MONGODB_SEARCH_INDEX`) as a Search index on `product_embeddings`.
- Backfill live products before setting `ENABLE_ATLAS_SEARCH=true`:
  ```bash
  npm run ai:index -- products
  ```
- If you change `EMBEDDING_MODEL` or `EMBEDDING_DIMENSIONS`, create updated indexes and rerun both `npm run ai:index -- products` and `npm run ai:index -- refresh-policies`.
- When using `REDIS_URL`, configure Redis with `maxmemory-policy=noeviction` for BullMQ reliability. Redis cache failures degrade gracefully to direct MongoDB queries.

## Approved Policy Sources

Supply a JSON array of objects containing `source` (HTTP/HTTPS URL), `title`, `version`, `kind` (`returns`, `refunds`, `shipping`, `payment`, `faq`, `warranty`, `support`), and `text`, then index them against a MongoDB replica set / Atlas cluster:
```bash
npm run ai:index -- policies /path/to/approved-policies.json
```

## Tests & Evaluation

- **Unit & API integration tests** (Vitest + Supertest):
  ```bash
  npm test
  ```
- **Inspect the 100 evaluation cases**:
  ```bash
  npm run ai:evaluate -- --catalog
  ```
- **Retrieval benchmark** (keyword, vector, hybrid, Cohere rerank):
  ```bash
  npm run ai:evaluate -- path/to/relevance-labels.json
  ```
- **Live end-to-end agent benchmark** (requires `AI_EVAL_API_URL` and `AI_EVAL_SESSION_COOKIE`):
  ```bash
  npm run ai:evaluate -- --agent
  ```
  Pass `--save` to persist benchmark reports in the `evaluation_results` collection.

## Deployment Notes

- Serve `/api/ai/chat/stream` behind a reverse proxy configured to forward cookies and disable response buffering for SSE (`X-Accel-Buffering: no` is already emitted by the server).
- Set `NODE_ENV=production` over HTTPS so session cookies use `Secure` and `SameSite=None` when frontend and backend are on separate origins.
- Rate limiting in `api/routes.js` is process-local; enforce gateway-level rate limiting when scaling horizontally across multiple replicas.
