# TinyFish in Competitor Analysis

## Overview

During competitor analysis, TinyFish handles two distinct jobs — **discovery** and **extraction**. The LLM (AWS Bedrock) handles the reasoning layer on top.

## 1. Seller Listing Extraction (TinyFish Agent)

Before competitors are even searched, TinyFish Agent scrapes the seller's own Amazon page (`main.py:241-259`):

```python
agent_result = await tinyfish_agent(
    url=product_url,
    goal="Extract the product title, bullet point features (up to 5), brand name, price, product category, and a short description."
)
```

- TinyFish Agent uses browser automation to render the JavaScript-heavy Amazon page
- It intelligently navigates the page and extracts structured JSON with title, bullets, brand, price, category, description
- If Agent fails or returns too little data, **TinyFish Fetch** (`main.py:267-269`) is called as a fallback to grab raw markdown/text, which is then parsed by the LLM

This extracted data becomes the **product profile** that drives the competitor search.

## 2. Competitor Discovery (TinyFish Search)

TinyFish Search (`main.py:383-396`) finds competitors without visiting any Amazon product pages:

```python
query = f"Amazon.com best {profile.product_type} {profile.sub_type} {profile.use_case}"
results = await tinyfish_search(query, num_results=7)
```

The Search API returns **7 results**, each containing:
- `url` — Amazon product page URL
- `title` — Product title from the search index
- `snippet` — Text excerpt describing the product

These three fields are enough to determine relevance. TinyFish Search does the heavy lifting here — it queries the web index and returns structured results in one API call instead of crawling individual pages.

## 3. Auto-Retry with Refined Query

If the LLM accepts fewer than 3 competitors from the first batch (`main.py:787-789`), TinyFish Search is called a second time with a more specific query:

```
First search (broad):
  "Amazon.com best door mat decorative front door mat residential entryway"

Refined search (specific):
  "Amazon.com decorative front door mat residential entryway coir rustic"
```

This adds material and style terms to narrow results to more relevant products.

## What TinyFish Does vs. What the LLM Does

| Step | TinyFish | LLM (Bedrock) |
|------|----------|---------------|
| Scrape seller's listing | TinyFish Agent visits the page, extracts structured data | Parses raw text as fallback |
| Find competitors | TinyFish Search returns 7 candidates with title/URL/snippet | Not involved |
| Score relevance | Not involved | Scores each candidate 0-100, accepts or rejects |
| Retry search | TinyFish Search runs again with refined query | Not involved |
| Generate listing | Not involved | Uses accepted competitors as context for rewriting |

**TinyFish's role is data acquisition** — it visits the seller's page and discovers competitors from the web index. **The LLM's role is reasoning** — it profiles the product, judges relevance, and generates the improved copy.

## Why This Design Works

The key design choice is that TinyFish Search returns enough metadata (title + snippet) to make relevance decisions **without** scraping each competitor's full page. This provides three advantages:

- **Speed**: Visiting 7-14 individual Amazon pages would add minutes to each run. Using search metadata keeps the competitor phase under 10 seconds.
- **Rate limiting**: Amazon aggressively rate-limits automated page visits. Relying on search results avoids triggering blocks.
- **Sufficiency**: Product titles and snippets contain enough information (product type, features, positioning) for relevance scoring and competitive insight extraction.

## TinyFish APIs Used

| API | Endpoint | Purpose | Calls Per Run |
|-----|----------|---------|---------------|
| **Agent API** | `agent.tinyfish.ai/v1/automation/run` | Full browser automation to scrape seller's listing with JS rendering | 1 |
| **Fetch API** | `api.fetch.tinyfish.ai` | Fallback raw page content extraction (markdown/text) | 0-1 |
| **Search API** | `api.search.tinyfish.ai` | Web index search for competitor discovery | 1-2 |
