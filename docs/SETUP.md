# Amazon Listing Optimizer Agent - Local Setup & API Reference

## Prerequisites

- Python 3.14+
- Node.js 18+
- Redis server running on `localhost:6379`
- [uv](https://docs.astral.sh/uv/) (Python package manager)

## Environment Variables

Create `apps/backend/.env` with the following keys:

```
REDIS_URL=redis://localhost:6379/0
BACKEND_PORT=8000
TINYFISH_API_KEY=<your-tinyfish-api-key>
OPEN_AI_API_KEY=<your-openai-api-key>
```

Get your API keys from:
- TinyFish: https://agent.tinyfish.ai/api-keys
- OpenAI: https://platform.openai.com/api-keys

---

## Running Locally

### 1. Start Redis

```bash
redis-server
```

Verify it's running:

```bash
redis-cli ping
# Should return: PONG
```

### 2. Start the Backend

```bash
cd apps/backend
uv sync                # install dependencies
.venv/bin/python -m uvicorn main:app --host 0.0.0.0 --port 8000
```

Verify:

```bash
curl http://localhost:8000/api/health
# {"status":"ok","service":"amazon-listing-optimizer"}
```

### 3. Start the Frontend

```bash
cd apps/frontend
npm install            # first time only
npm run dev -- -p 3000
```

Open http://localhost:3000 in your browser.

---

## API Endpoints

Base URL: `http://localhost:8000`

### `GET /api/health`

Health check endpoint.

**Response:**

```json
{
  "status": "ok",
  "service": "amazon-listing-optimizer"
}
```

---

### `POST /api/runs`

Start a new listing optimization run.

**Request:**

```bash
curl -X POST http://localhost:8000/api/runs \
  -H "Content-Type: application/json" \
  -d '{"product_url": "https://www.amazon.com/dp/B08P5M26YK"}'
```

**Request body:**

| Field         | Type   | Required | Description              |
|---------------|--------|----------|--------------------------|
| `product_url` | string | yes      | Amazon product URL       |

**Response:**

```json
{
  "run_id": "run_870b425890f8",
  "status": "started"
}
```

**Errors:**

| Status | Detail                                      |
|--------|---------------------------------------------|
| 400    | Please provide a valid Amazon product URL    |

---

### `GET /api/runs/{run_id}/events`

Stream real-time progress events via Server-Sent Events (SSE).

**Request:**

```bash
curl -N http://localhost:8000/api/runs/run_870b425890f8/events
```

**Response:** SSE stream. Each message is a JSON object:

```
data: {"event": "run.started", "data": {"url": "..."}, "timestamp": 1714000000.0}
data: {"event": "listing.extracted", "data": {"title": "...", "brand": "..."}, "timestamp": ...}
data: {"event": "competitor.accepted", "data": {"title": "...", "score": 85, "reason": "..."}, "timestamp": ...}
data: {"event": "run.completed", "data": {"run_id": "run_870b425890f8"}, "timestamp": ...}
```

**Event types:**

| Event                      | Description                                  |
|----------------------------|----------------------------------------------|
| `run.started`              | Pipeline started                             |
| `listing.extracting`       | Fetching seller listing via TinyFish         |
| `listing.extracted`        | Seller listing parsed                        |
| `profile.building`         | Building product profile via OpenAI          |
| `profile.built`            | Product profile ready                        |
| `competitor.search.started`| Searching competitors via TinyFish Search    |
| `competitor.search.done`   | Search returned candidates                   |
| `competitor.filtering`     | Scoring relevance via OpenAI                 |
| `competitor.accepted`      | Competitor passed relevance filter           |
| `competitor.rejected`      | Competitor failed relevance filter           |
| `search.retrying`          | Not enough matches, refining query           |
| `search.refined`           | Running refined search                       |
| `listing.generating`       | Generating improved listing via OpenAI       |
| `listing.generated`        | Improved listing ready                       |
| `report.generating`        | Generating change rationale via OpenAI       |
| `report.generated`         | Change report ready                          |
| `cited.writing`            | Writing cited.md to disk                     |
| `run.completed`            | Pipeline finished successfully               |
| `run.failed`               | Pipeline failed (check `data.error`)         |
| `heartbeat`                | Keep-alive ping (every 120s)                 |

The stream closes after `run.completed` or `run.failed`.

---

### `GET /api/runs/{run_id}/result`

Get the final structured result after a run completes.

**Request:**

```bash
curl http://localhost:8000/api/runs/run_870b425890f8/result
```

**Response (completed):**

```json
{
  "run_id": "run_870b425890f8",
  "status": "completed",
  "source_listing": {
    "title": "Original Product Title",
    "bullets": ["feature 1", "feature 2"],
    "brand": "BrandName",
    "price": "$29.99",
    "category": "Home & Kitchen",
    "description": "Short product description",
    "raw_text": "..."
  },
  "product_profile": {
    "product_type": "door mat",
    "sub_type": "decorative front door mat",
    "use_case": "residential entryway",
    "audience": "homeowners",
    "material": "coir",
    "size": "18x30 inches",
    "style": "modern",
    "indoor_outdoor": "outdoor",
    "exclusions": ["industrial mat", "anti-fatigue mat"]
  },
  "accepted_competitors": [
    {
      "url": "https://www.amazon.com/...",
      "title": "Competitor Product",
      "snippet": "...",
      "rank": 1,
      "relevance_score": 85,
      "relevance_reason": "Same product type and use case",
      "accepted": true
    }
  ],
  "rejected_competitors": [
    {
      "url": "https://www.amazon.com/...",
      "title": "Rejected Product",
      "snippet": "...",
      "rank": 2,
      "relevance_score": 20,
      "relevance_reason": "Industrial product, not residential",
      "accepted": false
    }
  ],
  "improved_listing": {
    "title": "Improved Product Title - SEO Optimized",
    "bullets": ["improved bullet 1", "improved bullet 2", "..."],
    "description": "Improved product description."
  },
  "report": {
    "summary": "Title enhanced for clarity and SEO...",
    "changes": [
      {
        "element": "title",
        "change": "Added key product attributes",
        "reason": "Improve search visibility",
        "evidence": "accepted_competitors"
      }
    ]
  },
  "cited_md": "# Amazon Listing Optimization Report\n..."
}
```

**Response (still running):**

```json
{
  "run_id": "run_870b425890f8",
  "status": "running"
}
```

**Errors:**

| Status | Detail        |
|--------|---------------|
| 404    | Run not found |

---

## Architecture

```
User Browser (localhost:3000)
    |
    |  POST /api/runs          --> starts pipeline
    |  GET  /api/runs/{id}/events --> SSE stream
    |  GET  /api/runs/{id}/result --> final JSON
    |
FastAPI Backend (localhost:8000)
    |
    |-- TinyFish Agent API    --> extract seller listing
    |-- TinyFish Fetch API    --> fallback page content
    |-- TinyFish Search API   --> find competitor products
    |-- OpenAI (gpt-4o-mini)  --> profile, filter, generate, report
    |-- Redis (localhost:6379) --> run state, events, results
    |
    |--> writes cited.md to repo root
```

## Pipeline Flow

1. **Extract** - TinyFish Agent scrapes the Amazon listing
2. **Profile** - OpenAI builds a structured product profile
3. **Search** - TinyFish Search finds competitor candidates
4. **Filter** - OpenAI scores and accepts/rejects competitors
5. **Retry** - If <3 accepted, refines query and searches again
6. **Generate** - OpenAI produces improved title, bullets, description
7. **Report** - OpenAI explains what changed and why
8. **Publish** - Writes `cited.md` and stores result in Redis

---

## Redis Keys

All keys expire after 3600 seconds (1 hour).

| Key Pattern                       | Type   | Description                |
|-----------------------------------|--------|----------------------------|
| `run:{id}:status`                 | string | `running`, `completed`, `failed` |
| `run:{id}:source_url`            | string | Original Amazon URL         |
| `run:{id}:source_listing`        | JSON   | Extracted listing data      |
| `run:{id}:product_profile`       | JSON   | Structured product profile  |
| `run:{id}:accepted_competitors`  | JSON   | Accepted competitor array   |
| `run:{id}:rejected_competitors`  | JSON   | Rejected competitor array   |
| `run:{id}:events`                | list   | Append-only event log       |
| `run:{id}:final_result`          | JSON   | Complete result payload     |

---

## Troubleshooting

| Problem                          | Fix                                           |
|----------------------------------|-----------------------------------------------|
| Backend won't start              | Check `.env` has valid API keys               |
| `redis.ConnectionError`          | Ensure Redis is running: `redis-server`       |
| TinyFish 401 errors              | Verify `TINYFISH_API_KEY` in `.env`           |
| OpenAI 401 errors                | Verify `OPEN_AI_API_KEY` in `.env`            |
| Empty original listing           | Some Amazon pages block scraping; try a different product URL |
| Frontend can't connect           | Backend must be on port 8000 (CORS configured for `*`) |
| SSE not streaming                | Check browser dev tools Network tab for the `/events` request |
