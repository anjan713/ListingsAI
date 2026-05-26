# WunderGraph Cosmo Integration

## Overview

ListingAI uses WunderGraph Cosmo as the GraphQL schema layer and federation gateway for the backend API. Cosmo provides schema validation, a federated router, and a standardized GraphQL contract between the frontend and backend.

## What Cosmo Does in This Project

### 1. GraphQL Schema Definition & Validation

The backend defines its entire API contract in `apps/backend/schema.graphql` using standard GraphQL SDL. This schema was validated during development using Cosmo MCP's `verify_query_against_in_memory_schema` tool, which checks that queries, mutations, and subscriptions are syntactically and semantically correct against the schema before any code is deployed.

**Why this matters:** Without schema validation, a typo in a field name or a mismatched type between frontend and backend would only surface at runtime. Cosmo catches these at development time, preventing broken API calls from ever reaching production.

**Validated operations:**
- `query { health { status service } }` — Service health check
- `mutation { startRun(input: { productUrl: "..." }) { runId status } }` — Kick off an optimization run
- `subscription { runEvents(runId: "...") { event data timestamp } }` — Stream real-time progress events

### 2. Federated Gateway Configuration

The `apps/backend/cosmo-router.yaml` configures a Cosmo router that acts as the GraphQL gateway. This config was validated using Cosmo MCP's `verify_router_config` tool to ensure correctness before deployment.

**What the router provides:**

| Feature | Configuration | Benefit |
|---------|--------------|---------|
| CORS | Origins for localhost:3000, 3001 | Frontend can call the GraphQL endpoint without cross-origin errors |
| Traffic Shaping | 60s timeout, 3 retries at 500ms intervals | Resilient to slow Amazon scrapes and LLM generation times |
| Telemetry | Prometheus metrics at /metrics | Observable API performance without custom instrumentation |
| Subgraph Routing | Routes to localhost:8000/api/graphql | Single gateway entry point that delegates to the backend service |

### 3. GraphQL API Endpoint

The backend exposes two Cosmo-compatible endpoints:

- **`POST /api/graphql`** — Accepts standard GraphQL queries and resolves them against the same business logic as the REST endpoints. Supports inline arguments, variables, and introspection.
- **`GET /api/graphql/schema`** — Serves the raw SDL for Cosmo's schema registry, enabling automatic schema syncing in a federated setup.

This means the API is consumable by:
- The existing Next.js frontend (via REST or GraphQL)
- Any GraphQL client (Apollo, urql, Relay)
- Cosmo's federation mesh (for composing with other services)

## How It Fits in the Architecture

```
┌─────────────────┐
│   Next.js 16    │
│   Frontend      │
└────────┬────────┘
         │ SSE + REST + GraphQL
         ▼
┌─────────────────┐      ┌──────────────────┐
│  Cosmo Router   │─────▶│  FastAPI Backend  │
│  (Gateway)      │      │  /api/graphql     │
└─────────────────┘      │  /api/runs        │
                         │  /api/health      │
                         └──────┬───────────┘
                                │
                    ┌───────────┼───────────┐
                    ▼           ▼           ▼
              ┌──────────┐ ┌────────┐ ┌──────────┐
              │ TinyFish │ │ Redis  │ │ Bedrock  │
              │ Scraping │ │ State  │ │ LLM      │
              └──────────┘ └────────┘ └──────────┘
```

## Concrete Benefits

### Schema-First Development
The GraphQL SDL in `schema.graphql` serves as a single source of truth for the API contract. Both frontend and backend developers can reference the same schema to understand available operations, required arguments, and return types without reading implementation code.

### Type Safety Across the Stack
Every field in the API is typed: `Run.acceptedCompetitors` returns `[Competitor!]!`, `Competitor.relevanceScore` is `Float!`, `ChangeEntry.evidence` is `String!`. This eliminates an entire class of bugs where the frontend expects a number but receives a string, or assumes a field exists when it might be null.

### Federation-Ready
The Cosmo router config means ListingAI can be composed into a larger federated graph. If additional services are built later (e.g., a pricing optimizer, a keyword research tool), they can register their own subgraph schemas and Cosmo will merge them into a single unified API. No code changes needed in the existing backend.

### Development-Time Validation
Using Cosmo MCP during development means schema errors are caught immediately in the IDE, not after deployment. The `verify_query_against_in_memory_schema` tool validates every query the frontend will make before a single HTTP request is sent.

### Observable by Default
The router config includes Prometheus telemetry out of the box. API latency, error rates, and throughput are available at `/metrics` without writing any custom monitoring code.

## Files

| File | Purpose |
|------|---------|
| `apps/backend/schema.graphql` | GraphQL SDL defining the full API contract |
| `apps/backend/cosmo-router.yaml` | Cosmo federation router configuration |
| `apps/backend/main.py` | GraphQL endpoint implementation (`/api/graphql`, `/api/graphql/schema`) |
