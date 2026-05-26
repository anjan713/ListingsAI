# PRD: Amazon Listing Optimizer Agent
**Hackathon MVP**
**Target build time:** 2 hours
**Primary goal:** Ship a working autonomous agent that takes an Amazon product URL, finds relevant competitors, filters mismatched products automatically, and generates an improved listing with a transparent before/after comparison and rationale report.

---

## 1. Problem

Amazon sellers waste time manually studying competing listings, identifying relevant competitors, and rewriting their own listing copy. Existing workflows are fragmented and error-prone.

A seller may provide a product URL for a **home door mat**, but generic competitor search can return irrelevant items such as **commercial utility mats**, **anti-fatigue mats**, or **industrial floor mats**. If the system blindly optimizes against those, the final listing becomes worse.

We need an agent that:
1. understands the seller’s actual product,
2. finds top competitor listings,
3. automatically discards irrelevant competitors,
4. refines its own search when results are off-target,
5. produces a better Amazon listing,
6. shows what changed and why.

---

## 2. Product Vision

Build an **autonomous Amazon Listing Optimizer Agent** that does real work on the open web.

The user pastes an Amazon shareable URL.
The system:
- extracts the seller product details,
- derives a structured product profile,
- searches top non-sponsored competitors,
- filters irrelevant competitors,
- retries search if relevance is weak,
- generates an improved listing,
- shows original vs improved copy,
- explains every important change.

This should feel like an **agentic product workflow**, not a static text generator.

---

## 3. MVP Scope for 2 Hours

## In scope
- Input one Amazon product URL
- Extract seller listing details
- Find top 5 competitor results
- Ignore sponsored results if detectable
- Build a structured product profile
- Score competitor relevance
- Auto-discard mismatched competitors
- Retry search once with refined query if needed
- Generate:
  - improved title
  - 5 improved bullets
  - short product description
  - short “why these changes” report
- Show:
  - original listing
  - improved listing
  - before/after diff summary
  - competitor audit log
- Save final report to `cited.md`

## Out of scope
- Full review mining
- Backend keyword fields
- PPC suggestions
- Inventory/pricing forecasting
- Multi-user auth
- Persistent production deployment polish
- Voice flow
- Browser-heavy long-running automations

---

## 4. Success Criteria

The MVP is successful if, in a live demo, it can:

1. Accept a real Amazon URL
2. Extract the seller product correctly
3. Show at least 3 to 5 competitor candidates
4. Automatically reject obviously irrelevant competitors
5. Produce a stronger rewritten listing
6. Show a short explanation of why it changed the copy
7. Stream progress so the user can see the agent thinking and acting
8. Save the final output to `cited.md`

---

## 5. User Story

As an Amazon seller,
I want to paste my current Amazon listing URL,
so that an autonomous agent can analyze my product, find the right competitors, and rewrite my listing more effectively without me manually researching every competitor.

---

## 6. Core User Flow

### Happy path
1. User pastes Amazon shareable URL
2. Backend extracts seller listing data
3. Backend builds normalized product profile
4. Backend searches top competitor results
5. Backend filters out mismatched products
6. Backend keeps collecting until it has enough relevant competitors
7. Backend generates improved listing
8. Frontend shows:
   - original listing
   - improved listing
   - change rationale
   - competitor audit
9. Backend writes final output to `cited.md`

### Autonomous retry path
1. Competitor search returns low-quality or mismatched results
2. Backend identifies mismatch pattern
3. Backend refines query automatically
4. Backend reruns search once
5. Backend proceeds with accepted competitors only

### Failure path
1. URL extraction fails or competitor set remains weak
2. Backend returns partial result with error summary
3. Frontend still shows:
   - extracted seller listing
   - competitor attempts
   - reason for fallback
   - basic improved copy if enough data exists

---

## 7. Why This Can Win

This project maps strongly to the judging criteria:

- **Autonomy:** the agent acts on real web data and refines search without manual babysitting
- **Idea:** real pain point for sellers
- **Technical Implementation:** end-to-end pipeline with scraping, filtering, generation, streaming
- **Tool Use:** clearly uses 3+ sponsor tools
- **Presentation:** easy to demo in 3 minutes with visible before/after transformation

---

## 8. Sponsor Tool Mapping

### 1. TinyFish
Use TinyFish for web work:
- extract seller listing page
- search competitors
- fetch competitor pages
- optional browser fallback if needed

### 2. Redis MCP
Use Redis MCP for:
- run state
- visited competitor tracking
- accepted competitor list
- discarded competitor list
- search refinement state
- streamed event state

### 3. WunderGraph MCP
Use WunderGraph mainly for hackathon/tooling story:
- connect Claude/dev workflow to project platform tooling
- optional API/schema assistance
- sponsor track eligibility

### Optional publish step
Generate final `cited.md` output in repo root as required deliverable.

---

## 9. Functional Requirements

## FR1. URL Intake
System must accept a valid Amazon product URL.

**Input**
- `product_url`

**Output**
- accepted or rejected validation result

---

## FR2. Seller Listing Extraction
System must extract the seller’s listing details from the given URL.

**Fields to extract**
- title
- bullets
- brand
- price if available
- category/breadcrumbs if available
- dimensions/material/use-case clues if available
- short page text summary

---

## FR3. Product Profile Builder
System must normalize extracted data into a structured profile.

**Example fields**
- product_type
- sub_type
- use_case
- audience
- material
- size
- style
- indoor_outdoor
- exclusions

**Example**
- product_type: door mat
- sub_type: decorative front door mat
- use_case: residential entryway
- exclusions: industrial, utility, anti-fatigue

---

## FR4. Competitor Search
System must find up to 5 top competitor candidates related to the product.

**Requirements**
- prefer non-sponsored results if detectable
- store each candidate with:
  - url
  - title
  - short snippet
  - rank
  - extracted mini-profile

---

## FR5. Relevance Filter
System must score whether each competitor is relevant.

**Relevance signals**
- same product family
- same primary use case
- same audience
- same context of use
- similar material or style when important

**Mismatch examples**
- home mat vs industrial mat
- decorative doormat vs utility rubber mat
- bath mat vs entry mat
- pet feeding mat vs door mat

---

## FR6. Autonomous Search Refinement
If relevance is weak, system must retry search once.

**Example**
Initial query:
- `door mat`

Refined query:
- `decorative home front door mat`
- exclude utility/commercial/industrial concepts

---

## FR7. Listing Optimization
System must generate:
- improved title
- 5 improved bullets
- short product description

**Constraints**
- keep output grounded in extracted product facts
- do not invent features
- do not optimize against irrelevant competitors
- prioritize clarity, relevance, and differentiation

---

## FR8. Explainability Report
System must generate a short rationale report.

**Format**
- change made
- why it was made
- evidence source category
  - seller listing
  - accepted competitors
  - filtered mismatch logic

---

## FR9. Before/After Comparison
Frontend must show:
- original title vs improved title
- original bullets vs improved bullets
- concise summary of major changes

---

## FR10. Progress Streaming
Backend must stream visible events to frontend.

**Example events**
- `run.started`
- `listing.extracted`
- `profile.built`
- `competitor.search.started`
- `competitor.found`
- `competitor.accepted`
- `competitor.rejected`
- `search.refined`
- `listing.generated`
- `report.generated`
- `run.completed`
- `run.failed`

---

## FR11. Final Output File
System must write final output to:
- `cited.md`

---

## 10. Non-Functional Requirements

- Must produce a usable result within 1 to 2 minutes
- Must survive partial extraction failures
- Must show progress continuously
- Must keep logic simple enough to finish within hackathon time
- Must avoid heavy infrastructure dependencies

---

## 11. MVP Architecture

## Repo Structure
```text
amazon-listing-optimizer/
  apps/
    frontend/
    backend/
  packages/
    shared/
  cited.md
  README.md

  Frontend
Next.js
simple single-page UI
input field for Amazon URL
run status timeline
original vs improved tabs
competitor audit section

Backend
FastAPI
SSE streaming endpoint
orchestration service
TinyFish integration service
Redis state service
listing generation service
report generation service
Shared package
event names
API schemas
result schemas

12. High-Level Backend Components
analyze_controller
Starts a run and returns run_id
stream_controller
Streams run events via SSE
tinyfish_service
Handles:
seller page extraction
competitor search
competitor page fetch
profile_builder
Builds structured product profile
relevance_filter
Scores competitors and decides accept/reject
query_refiner
Creates one refined retry query when relevance is weak
redis_state_store
Stores:
run state
visited URLs
accepted competitors
rejected competitors
final output
listing_generator
Produces improved listing copy
report_generator
Produces before/after and rationale report
cited_writer
Writes final markdown report to cited.md

13. Redis Data Design
Keys
run:{id}:status
run:{id}:source_url
run:{id}:source_listing
run:{id}:product_profile
run:{id}:visited_urls
run:{id}:accepted_competitors
run:{id}:rejected_competitors
run:{id}:refined_query
run:{id}:events
run:{id}:final_result
Data types
status: string
source_listing: JSON
product_profile: JSON
visited_urls: set
accepted_competitors: list or JSON
rejected_competitors: list or JSON
events: list/stream-style append log
final_result: JSON

14. API Design
POST /api/runs
Start an analysis run
Request
{
  "product_url": "https://www.amazon.com/..."
}
Response
{
  "run_id": "run_123",
  "status": "started"
}
GET /api/runs/{run_id}/events
SSE endpoint for progress
Event example
{
  "event": "competitor.rejected",
  "data": {
    "title": "Commercial Utility Mat",
    "reason": "Mismatch: commercial/industrial use case"
  }
}
GET /api/runs/{run_id}/result
Final structured result
Response
{
  "run_id": "run_123",
  "status": "completed",
  "source_listing": {},
  "accepted_competitors": [],
  "rejected_competitors": [],
  "improved_listing": {
    "title": "",
    "bullets": [],
    "description": ""
  },
  "report": {
    "summary": "",
    "changes": []
  }
}
15. Frontend UI
Section 1: URL Input
Amazon URL input box
Analyze button
Section 2: Live Progress
Vertical timeline of streamed events
Section 3: Competitor Audit
Two columns:
accepted competitors
rejected competitors with reasons
Section 4: Listing Comparison
Tabs:
original
improved
why changed
Section 5: Final Export
show cited.md preview
copy button
16. LLM / Generation Strategy
For MVP simplicity:
use a single generation step after accepted competitors are finalized
pass:
seller listing
product profile
accepted competitor summaries
rejection summary
ask model to output:
improved title
5 bullets
short description
change report
Guardrails:
do not invent features
stay close to seller product facts
do not mention rejected competitor categories
use competitor learnings only when aligned to seller product
17. Core Algorithm
Phase 1: Extract source listing
fetch seller page
extract listing content
build structured profile
Phase 2: Search competitors
derive initial search query
fetch top candidates
Phase 3: Filter candidates
For each candidate:
normalize profile
compare against seller profile
accept or reject
store decision
mark visited
Phase 4: Retry once if needed
If accepted competitor count < 3:
refine query
rerun search
collect additional candidates
Phase 5: Generate final listing
use seller profile + accepted competitors
create improved copy + rationale
Phase 6: Publish output
return result via API
write markdown to cited.md
