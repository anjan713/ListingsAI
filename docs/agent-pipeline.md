# Agent Pipeline & Competitor Analysis

## Agents Used in the Project

ListingAI uses **3 external AI agents** and **4 LLM reasoning calls** across its 6-phase pipeline. Each agent or LLM call has a specific role.

### External Agents (API Services)

| # | Agent | Service | Role |
|---|-------|---------|------|
| 1 | **TinyFish Agent** | TinyFish Agent API | Intelligently scrapes the seller's Amazon listing page, navigating JavaScript-rendered content and extracting structured product data |
| 2 | **TinyFish Fetch** | TinyFish Fetch API | Fallback scraper — fetches raw page content if the Agent extraction fails or returns insufficient data |
| 3 | **TinyFish Search** | TinyFish Search API | Discovers competitor products by searching Amazon with product-profile-based queries |

### LLM Reasoning Calls (AWS Bedrock)

| # | LLM Call | Pipeline Phase | Purpose |
|---|----------|---------------|---------|
| 1 | **Listing Parser** | Phase 1 (Extract) | Parses raw page text into structured fields (title, bullets, brand, price, category, description) when TinyFish Agent returns unstructured text |
| 2 | **Product Profiler** | Phase 2 (Profile) | Normalizes the listing into a structured profile with product type, use case, audience, material, style, and exclusion categories |
| 3 | **Relevance Scorer** | Phase 4 (Filter) | Scores each competitor candidate 0-100 for relevance and decides accept/reject based on product family, use case, and audience match |
| 4 | **Listing Generator** | Phase 5 (Generate) | Produces the improved title, 5 bullet points, and description grounded in seller facts and accepted competitor insights |
| 5 | **Report Writer** | Phase 6 (Report) | Generates a change-by-change rationale explaining what changed, why, and what evidence supported each decision |

**Total per run: up to 3 external agent calls + up to 5 LLM calls = up to 8 AI invocations.**

> Note: LLM Call #1 (Listing Parser) only fires if TinyFish Agent returns unstructured text rather than clean JSON, so most runs use 7 AI invocations.

## Competitor Analysis Breakdown

### How Many Competitors Are Discovered

The competitor search phase uses TinyFish Search to find competitor products on Amazon.

| Scenario | Competitors Searched | Search Calls |
|----------|---------------------|-------------|
| **Standard run** (3+ accepted on first pass) | **7 candidates** | 1 search call |
| **Refined run** (fewer than 3 accepted on first pass) | **Up to 14 candidates** (7 + 7) | 2 search calls |

The pipeline automatically retries with a refined, more specific query if the first pass yields fewer than 3 accepted competitors:

```
First search:  "Amazon.com best {product_type} {sub_type} {use_case}"
Refined search: "Amazon.com {sub_type} {use_case} {material} {style}"
```

### How Many Competitor Listings Are Visited

| What | Pages Visited | Method |
|------|--------------|--------|
| **Seller's own listing** | **1 page** | TinyFish Agent (full page scrape with JS rendering) |
| **Competitor listings** | **0 pages** | Competitors are discovered via TinyFish Search API results (title + snippet), NOT by visiting each competitor's Amazon page |

**Key distinction:** The competitor analysis does **not** visit individual competitor product pages. Instead, it uses the search result metadata (title, URL, snippet) returned by TinyFish Search. This is a deliberate design choice:

- **Speed**: Visiting 7-14 individual Amazon pages would add minutes to each run. Using search metadata keeps the competitor phase under 10 seconds.
- **Rate limiting**: Amazon aggressively rate-limits automated page visits. Relying on search results avoids triggering blocks.
- **Sufficiency**: Product titles and snippets contain enough information (product type, features, positioning) for relevance scoring and competitive insight extraction.

### Competitor Filtering

Each competitor candidate goes through LLM-based relevance scoring:

| Step | What Happens | Agent Used |
|------|-------------|-----------|
| Receive candidates | 7 search results with title, URL, snippet | TinyFish Search |
| Score relevance | Each candidate scored 0-100 against the seller's product profile | AWS Bedrock LLM |
| Accept/Reject | Candidates matching same product family, use case, and audience are accepted | AWS Bedrock LLM |
| Auto-retry | If fewer than 3 accepted, refined search runs and new candidates are scored | TinyFish Search + AWS Bedrock LLM |

**Per-candidate scoring criteria:**
- Same product type and sub-type
- Same use case (e.g., residential vs. commercial)
- Same target audience (e.g., homeowners vs. businesses)
- Same context (e.g., indoor vs. outdoor)
- Not in exclusion list (e.g., industrial mats excluded for decorative mat seller)

### Example Flow

For a seller listing "Decorative Front Door Welcome Mat":

```
Phase 1: TinyFish Agent visits seller's Amazon page          → 1 page visited
Phase 2: Bedrock profiles the product                        → 0 pages visited
Phase 3: TinyFish Search finds 7 competitor candidates       → 0 pages visited (search API only)
Phase 4: Bedrock scores all 7 candidates
         → 4 accepted (decorative door mats, score 70-90)
         → 3 rejected (anti-fatigue mat, utility mat, car mat)
Phase 5: Bedrock generates improved listing using 4 accepted → 0 pages visited
Phase 6: Bedrock writes rationale report                     → 0 pages visited
```

**Total pages visited: 1** (seller's listing only)
**Total competitors discovered: 7**
**Total competitors accepted: 4**
**Total competitors rejected: 3**
**Total AI agent/LLM calls: 7**

## Summary Table

| Metric | Standard Run | Refined Run (retry) |
|--------|-------------|-------------------|
| Pages physically visited | 1 (seller only) | 1 (seller only) |
| Competitor candidates discovered | 7 | Up to 14 |
| Competitors accepted | 3-7 | 3-14 |
| Competitors rejected | 0-4 | 0-11 |
| TinyFish Agent calls | 1 | 1 |
| TinyFish Fetch calls | 0-1 (fallback) | 0-1 (fallback) |
| TinyFish Search calls | 1 | 2 |
| Bedrock LLM calls | 4-5 | 5-6 |
| **Total AI invocations** | **6-8** | **7-9** |
