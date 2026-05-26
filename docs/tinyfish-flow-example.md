# TinyFish Flow — Detailed Example with Tech Flow

## Overview

This document walks through the complete TinyFish usage in a real optimization run, showing every API call, every retry point, and the exact data flowing between services.

---

## Example Run: Decorative Front Door Welcome Mat

**Input URL:** `https://www.amazon.com/dp/B09XYZ1234`

---

### Phase 1: Seller Listing Extraction

**TinyFish Agent** (1st agent call) visits the seller's Amazon page:

```
Request:
  POST agent.tinyfish.ai/v1/automation/run
  {
    "url": "https://www.amazon.com/dp/B09XYZ1234",
    "goal": "Extract the product title, bullet point features (up to 5),
             brand name, price, product category, and a short description.
             Return result in json format."
  }

Response (success case):
  {
    "result_json": {
      "title": "ACME Decorative Front Door Mat, 30x18 Inch Natural Coir Welcome Mat",
      "bullets": [
        "Made from 100% natural coir fiber",
        "Non-slip PVC backing keeps mat in place",
        "Weather resistant for outdoor use",
        "Easy to clean - just shake or hose off",
        "Measures 30 x 18 inches"
      ],
      "brand": "ACME",
      "price": "$24.99",
      "category": "Patio, Lawn & Garden > Outdoor Decor > Doormats",
      "description": "Welcome guests with this charming decorative doormat..."
    }
  }
```

**What happens:** TinyFish Agent renders the JavaScript-heavy Amazon page in a headless browser, navigates the DOM, and extracts structured product data. This is the **only page physically visited** in the entire run.

**If Agent fails** (returns too little data or unstructured text):

```
Fallback: TinyFish Fetch (2nd agent call, conditional)
  POST api.fetch.tinyfish.ai
  {
    "urls": ["https://www.amazon.com/dp/B09XYZ1234"],
    "format": "markdown"
  }

Response:
  {
    "results": [{
      "text": "# ACME Decorative Front Door Mat...\n- Made from 100% natural coir..."
    }]
  }
```

The raw markdown is then sent to the LLM (Bedrock) for structured parsing. This is the **only fallback** in the extraction phase — there is no third attempt.

---

### Phase 2: Product Profiling (LLM only, no TinyFish)

Bedrock takes the extracted listing and builds a profile. No TinyFish involvement.

```
Profile output:
  {
    "product_type": "door mat",
    "sub_type": "decorative front door mat",
    "use_case": "residential entryway",
    "audience": "homeowners",
    "material": "coir",
    "style": "rustic",
    "indoor_outdoor": "outdoor",
    "exclusions": ["industrial mat", "anti-fatigue mat", "car mat", "bath mat"]
  }
```

---

### Phase 3: Competitor Discovery

**TinyFish Search** (2nd or 3rd agent call) queries the web index:

```
Request:
  GET api.search.tinyfish.ai
  ?query=Amazon.com best door mat decorative front door mat residential entryway
  &num_results=7

Response (7 candidates):
  {
    "results": [
      {"url": "amazon.com/dp/B08ABC...", "title": "Barnyard Designs Welcome Mat, Coir Doormat...",
       "snippet": "Natural coir fiber welcome mat for front door..."},
      {"url": "amazon.com/dp/B07DEF...", "title": "Rubber-Cal Traditional Welcome Mat...",
       "snippet": "Classic coir welcome doormat for outdoor use..."},
      {"url": "amazon.com/dp/B09GHI...", "title": "Heavy Duty Industrial Floor Mat...",
       "snippet": "Commercial grade anti-fatigue standing mat..."},
      {"url": "amazon.com/dp/B06JKL...", "title": "Gorilla Grip Weatherproof Doormat...",
       "snippet": "All-season outdoor door mat with drainage..."},
      {"url": "amazon.com/dp/B08MNO...", "title": "iPhone 15 Pro Silicone Case...",
       "snippet": "Protective phone case with MagSafe..."},
      {"url": "amazon.com/dp/B07PQR...", "title": "Entryways Victoria Handwoven Coir Mat...",
       "snippet": "Artisan handwoven coconut fiber doormat..."},
      {"url": "amazon.com/dp/B09STU...", "title": "Car Floor Mats All-Weather Set...",
       "snippet": "Universal fit rubber car floor mats..."}
    ]
  }
```

**No competitor pages are visited.** TinyFish Search returns title, URL, and snippet from the web index only.

---

### Phase 4: Competitor Filtering (LLM only, no TinyFish)

Bedrock scores all 7 candidates against the seller's product profile:

```
LLM Scoring Results:
  #1 Barnyard Designs Welcome Mat     → Score: 88  → ACCEPTED  (same product type and use case)
  #2 Rubber-Cal Traditional Welcome   → Score: 82  → ACCEPTED  (classic coir doormat, same audience)
  #3 Heavy Duty Industrial Floor Mat  → Score: 15  → REJECTED  (industrial/commercial, in exclusions)
  #4 Gorilla Grip Weatherproof        → Score: 75  → ACCEPTED  (outdoor doormat, same use case)
  #5 iPhone 15 Pro Silicone Case      → Score: 0   → REJECTED  (completely unrelated product)
  #6 Entryways Victoria Handwoven     → Score: 90  → ACCEPTED  (handwoven coir doormat, exact match)
  #7 Car Floor Mats All-Weather       → Score: 5   → REJECTED  (car mat, in exclusions)

Result: 4 accepted, 3 rejected
```

---

### Phase 4.5: Auto-Retry Check

The pipeline checks: **are there at least 3 accepted competitors?**

```python
if len(accepted) < 3:
    # Retry with refined search
    more_candidates = await step_search_competitors(run_id, profile, listing, refined=True)
```

In this example, **4 were accepted (>= 3), so no retry happens.** The pipeline moves on.

**If only 1-2 had been accepted**, TinyFish Search would be called again:

```
Refined query (not triggered in this example):
  "Amazon.com decorative front door mat residential entryway coir rustic"

This would return 7 more candidates, scored separately.
Duplicates (same URL) are deduplicated against the first batch.
```

**There is exactly 1 retry maximum.** The pipeline does not retry a third time even if the refined search also yields too few.

---

### Phases 5-6: Generate + Report (LLM only, no TinyFish)

Bedrock generates the improved listing and rationale report using the 4 accepted competitors as context. TinyFish is not involved in these phases.

---

## Complete Tech Flow Diagram

```
┌──────────────────────────────────────────────────────────────────┐
│                        PIPELINE START                            │
│                  Input: Amazon product URL                        │
└──────────────────────┬───────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────────────┐
│  PHASE 1: EXTRACT                                                │
│                                                                  │
│  ┌─────────────────┐    success    ┌──────────────────────────┐  │
│  │ TinyFish Agent  │─────────────▶│ Structured JSON returned  │  │
│  │ (Agent Call #1) │              │ → Save to Redis            │  │
│  └────────┬────────┘              └──────────────────────────┘  │
│           │ failure                                              │
│           ▼                                                      │
│  ┌─────────────────┐    raw text   ┌──────────────────────────┐  │
│  │ TinyFish Fetch  │─────────────▶│ Bedrock LLM parses text   │  │
│  │ (Agent Call #2) │              │ → Save to Redis            │  │
│  └─────────────────┘              └──────────────────────────┘  │
└──────────────────────┬───────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────────────┐
│  PHASE 2: PROFILE                                                │
│  Bedrock LLM Call #1 — Build product profile                     │
│  → Save to Redis                                                 │
└──────────────────────┬───────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────────────┐
│  PHASE 3: SEARCH                                                 │
│                                                                  │
│  ┌──────────────────┐                                            │
│  │ TinyFish Search  │──▶ Returns 7 candidates (title/URL/snippet)│
│  │ (Agent Call #2-3)│    No pages visited                        │
│  └──────────────────┘                                            │
└──────────────────────┬───────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────────────┐
│  PHASE 4: FILTER                                                 │
│  Bedrock LLM Call #2 — Score 7 candidates, accept/reject each   │
│  → Save accepted + rejected to Redis                             │
│                                                                  │
│  ┌─────────────────────────────────────────────┐                 │
│  │ If accepted < 3:                            │                 │
│  │   TinyFish Search (refined query) → 7 more  │                 │
│  │   Bedrock LLM Call #3 — Score new batch     │                 │
│  │   Deduplicate against first batch            │                 │
│  │   (MAX 1 RETRY — no third attempt)          │                 │
│  └─────────────────────────────────────────────┘                 │
└──────────────────────┬───────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────────────┐
│  PHASE 5: GENERATE                                               │
│  Bedrock LLM Call #3-4 — Produce improved title, bullets, desc   │
└──────────────────────┬───────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────────────┐
│  PHASE 6: REPORT                                                 │
│  Bedrock LLM Call #4-5 — Change-by-change rationale             │
│  → Save final result to Redis, write cited.md                    │
└──────────────────────────────────────────────────────────────────┘
```

## Agent & Retry Count Summary

| Metric | Standard Run (no retry) | With Retry |
|--------|------------------------|------------|
| **TinyFish Agent calls** | 1 | 1 |
| **TinyFish Fetch calls** | 0 (only on Agent failure) | 0-1 |
| **TinyFish Search calls** | 1 | 2 |
| **Bedrock LLM calls** | 4 | 5-6 |
| **Total AI invocations** | **5-6** | **7-9** |
| **Pages physically visited** | **1** (seller only) | **1** (seller only) |
| **Competitor pages visited** | **0** | **0** |
| **Search retries** | 0 | 1 (max) |
| **Extract retries** | 0-1 (Fetch fallback) | 0-1 |
| **Total retries possible** | **Max 2** (1 extract + 1 search) | — |

## Retry Points

The entire pipeline has exactly **2 retry points**:

| Retry Point | Trigger | What Happens | Max Retries |
|-------------|---------|-------------|-------------|
| **Extract fallback** | TinyFish Agent returns insufficient data | TinyFish Fetch grabs raw text, LLM parses it | 1 |
| **Search refinement** | Fewer than 3 competitors accepted | TinyFish Search runs again with more specific query terms (material, style) | 1 |

Neither retry point fires more than once. If the fallback/refinement also fails, the pipeline continues with whatever data it has.
