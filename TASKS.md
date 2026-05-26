# Amazon Listing Optimizer Agent - MVP Task Breakdown

**Target:** Working MVP in 2 hours
**Stack:** FastAPI (backend) + Next.js (frontend) + Redis MCP + Exa Search + WunderGraph/Cosmo MCP

---

## Phase 0: Project Setup (15 min)

- [ ] **T0.1** Setup backend: FastAPI with SSE, CORS, env config
- [ ] **T0.2** Setup frontend: Next.js app with Tailwind CSS
- [ ] **T0.3** Verify Redis MCP connectivity
- [ ] **T0.4** Verify Exa MCP connectivity
- [ ] **T0.5** Define shared types/schemas (Pydantic models for backend, TS types for frontend)

---

## Phase 1: Seller Listing Extraction (20 min)

- [ ] **T1.1** URL validation endpoint (`POST /api/runs`) - accept Amazon URLs, generate run_id
- [ ] **T1.2** Seller page fetcher - use Exa `web_fetch` to grab Amazon product page
- [ ] **T1.3** Listing parser - extract title, bullets, brand, price, category from fetched HTML/text
- [ ] **T1.4** Product profile builder - normalize extracted data into structured profile (product_type, use_case, audience, material, exclusions)
- [ ] **T1.5** Store source listing + profile in Redis

---

## Phase 2: Competitor Discovery & Filtering (25 min)

- [ ] **T2.1** Competitor search - use Exa `web_search` to find top 5 competing Amazon listings
- [ ] **T2.2** Competitor page fetcher - fetch each competitor page via Exa
- [ ] **T2.3** Competitor profile builder - extract mini-profile for each competitor
- [ ] **T2.4** Relevance scorer - compare competitor profile vs seller profile (product family, use case, audience, material)
- [ ] **T2.5** Auto-discard irrelevant competitors (score < threshold)
- [ ] **T2.6** Query refinement - if <3 accepted competitors, refine search query and retry once
- [ ] **T2.7** Store accepted/rejected competitors in Redis

---

## Phase 3: Listing Optimization & Report (20 min)

- [ ] **T3.1** Listing generator - use Claude API to produce improved title, 5 bullets, description
- [ ] **T3.2** Rationale report generator - explain each change with evidence source
- [ ] **T3.3** Before/after diff builder - structured comparison of original vs improved
- [ ] **T3.4** Write final output to `cited.md`
- [ ] **T3.5** Store final result in Redis

---

## Phase 4: SSE Streaming & API (15 min)

- [ ] **T4.1** SSE endpoint (`GET /api/runs/{run_id}/events`) - stream progress events
- [ ] **T4.2** Result endpoint (`GET /api/runs/{run_id}/result`) - return final structured result
- [ ] **T4.3** Event emitter - emit events at each pipeline stage (listing.extracted, competitor.found, etc.)
- [ ] **T4.4** Redis event log - append events to `run:{id}:events`

---

## Phase 5: Frontend UI (20 min)

- [ ] **T5.1** URL input section - input field + Analyze button
- [ ] **T5.2** Live progress timeline - consume SSE, show vertical event timeline
- [ ] **T5.3** Competitor audit section - two columns (accepted / rejected with reasons)
- [ ] **T5.4** Listing comparison - tabs for Original / Improved / Why Changed
- [ ] **T5.5** Final export section - show cited.md preview + copy button

---

## Phase 6: Integration & Polish (5 min)

- [ ] **T6.1** End-to-end test with a real Amazon URL
- [ ] **T6.2** Error handling for partial failures
- [ ] **T6.3** WunderGraph/Cosmo MCP integration touch (sponsor track eligibility)

---

## MCP Server Usage Map

| MCP Server | Usage |
|---|---|
| **Redis MCP** | Run state, visited URLs, accepted/rejected competitors, events log, final result |
| **Exa Search** | Fetch seller page, search competitors, fetch competitor pages |
| **Cosmo/WunderGraph** | Schema/API tooling, sponsor track eligibility |

---

## Key Architecture Decisions

1. **Single orchestration function** - one async pipeline function that runs all phases sequentially, emitting SSE events
2. **Redis as sole state store** - no database needed, all state via Redis MCP keys
3. **Claude API for generation** - single prompt with seller profile + accepted competitors -> improved listing + rationale
4. **Exa for all web work** - replaces TinyFish for page fetching and competitor search
5. **SSE for real-time updates** - lightweight streaming without WebSocket complexity
