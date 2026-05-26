"""
Amazon Listing Optimizer Agent - Backend
FastAPI server with SSE streaming, Redis state, TinyFish scraping, and AWS Bedrock (Claude) generation.
"""

import asyncio
import json
import os
import re
import time
import uuid
from dataclasses import dataclass, field, asdict
from typing import AsyncGenerator

import boto3
import httpx
import redis.asyncio as aioredis
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

load_dotenv()


# --- GraphQL Schema Loader ---
def load_graphql_schema() -> str:
    """Load the GraphQL SDL from schema.graphql."""
    schema_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "schema.graphql")
    if os.path.exists(schema_path):
        with open(schema_path, "r") as f:
            return f.read()
    return ""


GRAPHQL_SDL = load_graphql_schema()


# --- Amazon Rules Loader ---
def load_amazon_rules() -> str:
    """Load all Amazon compliance rules from markdown files."""
    rules_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "amazon", "rules")
    rule_files = [
        "product_title_rules.md",
        "bullet_point_rules.md",
        "product_detail_page_rules.md",
        "claims_and_restrictions.md",
    ]
    sections: list[str] = []
    for filename in rule_files:
        filepath = os.path.join(rules_dir, filename)
        if os.path.exists(filepath):
            with open(filepath, "r") as f:
                sections.append(f.read())
    return "\n\n---\n\n".join(sections) if sections else ""


AMAZON_RULES_TEXT = load_amazon_rules()


# --- Config ---
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
TINYFISH_API_KEY = os.getenv("TINYFISH_API_KEY", "")
BACKEND_PORT = int(os.getenv("BACKEND_PORT", "8000"))

# AWS Bedrock Config
AWS_REGION = os.getenv("AWS_REGION", "us-east-1")
AWS_ACCESS_KEY_ID = os.getenv("AWS_ACCESS_KEY_ID", "")
AWS_SECRET_ACCESS_KEY = os.getenv("AWS_SECRET_ACCESS_KEY", "")
BEDROCK_MODEL_ID = os.getenv("BEDROCK_MODEL_ID", "amazon.nova-pro-v1:0")

# --- App ---
app = FastAPI(title="Amazon Listing Optimizer Agent")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- Redis client ---
redis_client: aioredis.Redis | None = None


async def get_redis() -> aioredis.Redis:
    global redis_client
    if redis_client is None:
        redis_client = aioredis.from_url(REDIS_URL, decode_responses=True)
    return redis_client


# --- Pydantic Models ---
class RunRequest(BaseModel):
    product_url: str


class RunResponse(BaseModel):
    run_id: str
    status: str


# --- Data structures ---
@dataclass
class SourceListing:
    title: str = ""
    bullets: list[str] = field(default_factory=list)
    brand: str = ""
    price: str = ""
    category: str = ""
    description: str = ""
    raw_text: str = ""


@dataclass
class ProductProfile:
    product_type: str = ""
    sub_type: str = ""
    use_case: str = ""
    audience: str = ""
    material: str = ""
    size: str = ""
    style: str = ""
    indoor_outdoor: str = ""
    exclusions: list[str] = field(default_factory=list)


@dataclass
class Competitor:
    url: str = ""
    title: str = ""
    snippet: str = ""
    rank: int = 0
    relevance_score: float = 0.0
    relevance_reason: str = ""
    accepted: bool = False
    mini_profile: dict = field(default_factory=dict)


@dataclass
class ImprovedListing:
    title: str = ""
    bullets: list[str] = field(default_factory=list)
    description: str = ""


@dataclass
class ChangeReport:
    summary: str = ""
    changes: list[dict] = field(default_factory=list)


# --- TinyFish API Clients ---
TINYFISH_FETCH_URL = "https://api.fetch.tinyfish.ai"
TINYFISH_SEARCH_URL = "https://api.search.tinyfish.ai"
TINYFISH_AGENT_URL = "https://agent.tinyfish.ai/v1/automation/run"

TINYFISH_HEADERS: dict[str, str] = {}


def _tf_headers() -> dict[str, str]:
    return {"X-API-Key": TINYFISH_API_KEY, "Content-Type": "application/json"}


async def tinyfish_fetch(urls: list[str], fmt: str = "markdown") -> list[dict]:
    """Fetch page content using TinyFish Fetch API."""
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            TINYFISH_FETCH_URL,
            headers=_tf_headers(),
            json={"urls": urls, "format": fmt},
        )
        resp.raise_for_status()
        data = resp.json()
        return data.get("results", [])


async def tinyfish_search(query: str, num_results: int = 5) -> list[dict]:
    """Search the web using TinyFish Search API."""
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.get(
            TINYFISH_SEARCH_URL,
            headers=_tf_headers(),
            params={"query": query, "num_results": num_results},
        )
        resp.raise_for_status()
        data = resp.json()
        return data.get("results", [])


async def tinyfish_agent(url: str, goal: str) -> dict:
    """Run TinyFish Agent to extract structured data from a page."""
    async with httpx.AsyncClient(timeout=90.0) as client:
        resp = await client.post(
            TINYFISH_AGENT_URL,
            headers=_tf_headers(),
            json={"url": url, "goal": goal},
        )
        resp.raise_for_status()
        return resp.json()


# --- AWS Bedrock Client ---
_bedrock_client = None


def get_bedrock():
    global _bedrock_client
    if _bedrock_client is None:
        client_kwargs = {"service_name": "bedrock-runtime", "region_name": AWS_REGION}
        if AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY:
            client_kwargs["aws_access_key_id"] = AWS_ACCESS_KEY_ID
            client_kwargs["aws_secret_access_key"] = AWS_SECRET_ACCESS_KEY
        _bedrock_client = boto3.client(**client_kwargs)
    return _bedrock_client


async def llm_generate(system_prompt: str, user_prompt: str) -> str:
    """Generate text using AWS Bedrock (Claude) via the Converse API."""
    client = get_bedrock()
    response = await asyncio.to_thread(
        client.converse,
        modelId=BEDROCK_MODEL_ID,
        system=[{"text": system_prompt}],
        messages=[{"role": "user", "content": [{"text": user_prompt}]}],
        inferenceConfig={"maxTokens": 4096, "temperature": 0.7},
    )
    return response["output"]["message"]["content"][0]["text"]


# --- Event emitter ---
async def emit_event(run_id: str, event_type: str, data: dict | str = "") -> None:
    """Store event in Redis and the in-memory event queue."""
    r = await get_redis()
    event = {"event": event_type, "data": data, "timestamp": time.time()}
    await r.rpush(f"run:{run_id}:events", json.dumps(event))
    if run_id in _event_queues:
        await _event_queues[run_id].put(event)


_event_queues: dict[str, asyncio.Queue] = {}


# --- Pipeline Steps ---

async def step_extract_listing(run_id: str, product_url: str) -> SourceListing:
    """Extract seller listing from Amazon URL using TinyFish + Bedrock Claude parsing."""
    await emit_event(run_id, "listing.extracting", {"url": product_url})

    # Try TinyFish Agent first for intelligent extraction
    page_text = ""
    try:
        agent_result = await tinyfish_agent(
            url=product_url,
            goal="Extract the product title, bullet point features (up to 5), brand name, price, product category, and a short description. Return result in json format with keys: title, bullets, brand, price, category, description",
        )
        result_json = agent_result.get("result_json") or agent_result.get("result", "")
        if isinstance(result_json, dict):
            listing = SourceListing(
                title=result_json.get("title", ""),
                bullets=result_json.get("bullets", []),
                brand=result_json.get("brand", ""),
                price=str(result_json.get("price", "")),
                category=result_json.get("category", ""),
                description=result_json.get("description", ""),
                raw_text=json.dumps(result_json)[:2000],
            )
            r = await get_redis()
            await r.set(f"run:{run_id}:source_listing", json.dumps(asdict(listing)), ex=3600)
            await emit_event(run_id, "listing.extracted", {"title": listing.title, "brand": listing.brand})
            return listing
        page_text = str(result_json)
    except Exception:
        pass

    # Fallback: TinyFish Fetch API
    if not page_text or len(page_text) < 50:
        try:
            fetch_results = await tinyfish_fetch([product_url])
            if fetch_results:
                page_text = fetch_results[0].get("text", "")
        except Exception:
            pass

    if not page_text or len(page_text) < 50:
        raise ValueError("Could not extract content from the Amazon URL. Check that the URL is valid.")

    # Parse with Bedrock Claude
    parsed = await llm_generate(
        system_prompt="You are an Amazon listing parser. Extract structured data from the raw page text. Return valid JSON only.",
        user_prompt=f"""Parse this Amazon product page text and extract:
- title: the product title
- bullets: array of bullet point features (up to 5)
- brand: brand name
- price: price if visible
- category: product category/breadcrumbs
- description: short product description

Raw page text:
{page_text[:4000]}

Return ONLY valid JSON with these fields. No markdown, no explanation.""",
    )

    try:
        cleaned = re.sub(r"```json\s*|\s*```", "", parsed).strip()
        data = json.loads(cleaned)
    except json.JSONDecodeError:
        data = {"title": page_text[:200], "bullets": [], "brand": "", "price": "", "category": "", "description": ""}

    listing = SourceListing(
        title=data.get("title", ""),
        bullets=data.get("bullets", []),
        brand=data.get("brand", ""),
        price=data.get("price", ""),
        category=data.get("category", ""),
        description=data.get("description", ""),
        raw_text=page_text[:2000],
    )

    r = await get_redis()
    await r.set(f"run:{run_id}:source_listing", json.dumps(asdict(listing)), ex=3600)

    await emit_event(run_id, "listing.extracted", {"title": listing.title, "brand": listing.brand})
    return listing


async def step_build_profile(run_id: str, listing: SourceListing) -> ProductProfile:
    """Build structured product profile from listing."""
    await emit_event(run_id, "profile.building", {})

    profile_json = await llm_generate(
        system_prompt="You are a product categorization expert. Analyze Amazon product listings and create structured profiles. Return valid JSON only.",
        user_prompt=f"""Create a product profile for this Amazon listing:

Title: {listing.title}
Brand: {listing.brand}
Bullets: {json.dumps(listing.bullets)}
Category: {listing.category}
Description: {listing.description}

Return ONLY valid JSON with these fields:
- product_type: main product category (e.g., "door mat", "phone case")
- sub_type: specific sub-category (e.g., "decorative front door mat")
- use_case: primary use case (e.g., "residential entryway")
- audience: target audience (e.g., "homeowners")
- material: primary material if applicable
- size: size description if applicable
- style: style description (e.g., "modern", "rustic")
- indoor_outdoor: "indoor", "outdoor", or "both"
- exclusions: array of product types that should NOT be considered competitors (e.g., ["industrial mat", "anti-fatigue mat"])

No markdown, no explanation.""",
    )

    try:
        cleaned = re.sub(r"```json\s*|\s*```", "", profile_json).strip()
        data = json.loads(cleaned)
    except json.JSONDecodeError:
        data = {}

    profile = ProductProfile(
        product_type=data.get("product_type", ""),
        sub_type=data.get("sub_type", ""),
        use_case=data.get("use_case", ""),
        audience=data.get("audience", ""),
        material=data.get("material", ""),
        size=data.get("size", ""),
        style=data.get("style", ""),
        indoor_outdoor=data.get("indoor_outdoor", ""),
        exclusions=data.get("exclusions", []),
    )

    r = await get_redis()
    await r.set(f"run:{run_id}:product_profile", json.dumps(asdict(profile)), ex=3600)

    await emit_event(run_id, "profile.built", {"product_type": profile.product_type, "sub_type": profile.sub_type})
    return profile


async def step_search_competitors(
    run_id: str,
    profile: ProductProfile,
    listing: SourceListing,
    refined: bool = False,
) -> list[dict]:
    """Search for competitor products using TinyFish Search API."""
    if refined:
        query = f"Amazon.com {profile.sub_type} {profile.use_case} {profile.material} {profile.style}"
        await emit_event(run_id, "search.refined", {"query": query})
    else:
        query = f"Amazon.com best {profile.product_type} {profile.sub_type} {profile.use_case}"
        await emit_event(run_id, "competitor.search.started", {"query": query})

    results = await tinyfish_search(query, num_results=7)

    candidates = []
    for i, result in enumerate(results):
        candidates.append({
            "url": result.get("url", ""),
            "title": result.get("title", ""),
            "snippet": (result.get("snippet", "") or result.get("text", "") or "")[:300],
            "rank": i + 1,
        })

    await emit_event(run_id, "competitor.search.done", {"count": len(candidates)})
    return candidates


async def step_filter_competitors(
    run_id: str,
    candidates: list[dict],
    profile: ProductProfile,
    listing: SourceListing,
) -> tuple[list[Competitor], list[Competitor]]:
    """Score and filter competitors for relevance using Bedrock Claude."""
    await emit_event(run_id, "competitor.filtering", {"count": len(candidates)})

    if not candidates:
        return [], []

    candidates_text = "\n".join(
        f"{i+1}. Title: {c['title']}\n   URL: {c['url']}\n   Snippet: {c['snippet']}"
        for i, c in enumerate(candidates)
    )

    filter_response = await llm_generate(
        system_prompt="You are a product relevance expert. Score whether competitor products match a seller's product profile. Return valid JSON only.",
        user_prompt=f"""Seller product profile:
- Type: {profile.product_type}
- Sub-type: {profile.sub_type}
- Use case: {profile.use_case}
- Audience: {profile.audience}
- Material: {profile.material}
- Style: {profile.style}
- Exclusions: {json.dumps(profile.exclusions)}

Seller listing title: {listing.title}

Competitor candidates:
{candidates_text}

For each candidate, score relevance 0-100 and decide accept/reject.
A competitor is relevant if it's the SAME type of product for the SAME use case and audience.
Reject if it's a different product category, for commercial/industrial use when seller is residential, etc.

Return ONLY a JSON array like:
[
  {{"index": 1, "score": 85, "accepted": true, "reason": "Same product type and use case"}},
  {{"index": 2, "score": 20, "accepted": false, "reason": "Industrial product, not residential"}}
]

No markdown, no explanation.""",
    )

    try:
        cleaned = re.sub(r"```json\s*|\s*```", "", filter_response).strip()
        scores = json.loads(cleaned)
    except json.JSONDecodeError:
        scores = []

    accepted = []
    rejected = []

    for score_entry in scores:
        idx = score_entry.get("index", 0) - 1
        if idx < 0 or idx >= len(candidates):
            continue

        c = candidates[idx]
        competitor = Competitor(
            url=c["url"],
            title=c["title"],
            snippet=c["snippet"],
            rank=c["rank"],
            relevance_score=score_entry.get("score", 0),
            relevance_reason=score_entry.get("reason", ""),
            accepted=score_entry.get("accepted", False),
        )

        if competitor.accepted:
            accepted.append(competitor)
            await emit_event(run_id, "competitor.accepted", {
                "title": competitor.title,
                "score": competitor.relevance_score,
                "reason": competitor.relevance_reason,
            })
        else:
            rejected.append(competitor)
            await emit_event(run_id, "competitor.rejected", {
                "title": competitor.title,
                "score": competitor.relevance_score,
                "reason": competitor.relevance_reason,
            })

    r = await get_redis()
    await r.set(f"run:{run_id}:accepted_competitors", json.dumps([asdict(c) for c in accepted]), ex=3600)
    await r.set(f"run:{run_id}:rejected_competitors", json.dumps([asdict(c) for c in rejected]), ex=3600)

    return accepted, rejected


async def step_generate_listing(
    run_id: str,
    listing: SourceListing,
    profile: ProductProfile,
    accepted_competitors: list[Competitor],
) -> ImprovedListing:
    """Generate improved listing using Bedrock Claude."""
    await emit_event(run_id, "listing.generating", {})

    competitor_summaries = "\n".join(
        f"- {c.title} (relevance: {c.relevance_score}/100): {c.snippet[:150]}"
        for c in accepted_competitors
    )

    amazon_rules_context = ""
    if AMAZON_RULES_TEXT:
        amazon_rules_context = f"""

AMAZON SELLER CENTRAL COMPLIANCE RULES (YOU MUST FOLLOW THESE):
{AMAZON_RULES_TEXT[:6000]}
"""

    response = await llm_generate(
        system_prompt=f"""You are an expert Amazon listing copywriter. You create compelling, accurate, and SEO-optimized Amazon product listings that are FULLY COMPLIANT with Amazon Seller Central rules.

CORE RULES:
- Do NOT invent features not present in the original listing
- Stay grounded in the actual product facts
- Learn from competitors but don't copy them
- Prioritize clarity, relevance, and differentiation
- Use natural language that appeals to the target audience

TITLE COMPLIANCE:
- Title must be UNDER 200 characters (including spaces), 80 chars recommended for mobile
- Use title case capitalization (capitalize first letter of each word, lowercase prepositions/conjunctions/articles)
- Do NOT use ALL CAPS for emphasis
- Do NOT use prohibited characters: !, $, ?, _, {{, }}, ^, ~
- Do NOT repeat any word more than twice
- No promotional language, pricing, or subjective claims
- Numbers as numerals, measurements spelled out
- Follow format: [Brand] + [Key Features] + [Product Type]

BULLET POINT COMPLIANCE:
- Exactly 5 bullet points, each 10-255 characters
- Begin each with a capital letter, NO end punctuation (no periods)
- Use semicolons to separate phrases within a bullet
- Start each bullet with a header keyword followed by ":"
- No special characters (TM, R, copyright symbols) or emojis
- No prohibited phrases: "eco-friendly", "anti-microbial", "anti-bacterial", "Made from Bamboo"
- No guarantee language: "full refund", "satisfaction guaranteed", "money-back guarantee"
- No company info, URLs, or contact details
- Each bullet must contain UNIQUE information (no repetition across bullets)
- Do NOT compare to competitor brands
- Do NOT make unsubstantiated claims about awards or accolades

DESCRIPTION COMPLIANCE:
- Clear, grammatically correct language
- No HTML markup
- Do NOT repeat bullet point content verbatim
- No seller-specific info (shipping, returns)
- No contact information or external links
- No promotional content or testimonials
{amazon_rules_context}
Return valid JSON only.""",
        user_prompt=f"""Original listing:
Title: {listing.title}
Bullets: {json.dumps(listing.bullets)}
Brand: {listing.brand}
Description: {listing.description}

Product profile:
Type: {profile.product_type}
Sub-type: {profile.sub_type}
Use case: {profile.use_case}
Audience: {profile.audience}
Material: {profile.material}
Style: {profile.style}

Accepted competitors for reference:
{competitor_summaries if competitor_summaries else "No strong competitors found - optimize based on product profile alone."}

Generate an improved Amazon listing that is FULLY COMPLIANT with Amazon Seller Central rules.
The title MUST be under 200 characters. Each bullet MUST be 10-255 characters with a header and colon.
Return ONLY valid JSON:
{{
  "title": "improved product title (MUST be under 200 chars, title case, no prohibited chars)",
  "bullets": ["Header: bullet content no period", "Header: bullet content no period", "Header: bullet content no period", "Header: bullet content no period", "Header: bullet content no period"],
  "description": "improved short product description (2-3 sentences, no HTML, no seller info)"
}}

No markdown, no explanation.""",
    )

    try:
        cleaned = re.sub(r"```json\s*|\s*```", "", response).strip()
        data = json.loads(cleaned)
    except json.JSONDecodeError:
        data = {"title": listing.title, "bullets": listing.bullets, "description": listing.description}

    improved = ImprovedListing(
        title=data.get("title", ""),
        bullets=data.get("bullets", []),
        description=data.get("description", ""),
    )

    await emit_event(run_id, "listing.generated", {"title": improved.title})
    return improved


async def step_generate_report(
    run_id: str,
    listing: SourceListing,
    improved: ImprovedListing,
    accepted_competitors: list[Competitor],
    rejected_competitors: list[Competitor],
) -> ChangeReport:
    """Generate rationale report explaining changes."""
    await emit_event(run_id, "report.generating", {})

    response = await llm_generate(
        system_prompt="You are a listing optimization analyst. Explain what changed and why in a clear, concise format. Return valid JSON only.",
        user_prompt=f"""Original title: {listing.title}
Improved title: {improved.title}

Original bullets: {json.dumps(listing.bullets)}
Improved bullets: {json.dumps(improved.bullets)}

Original description: {listing.description}
Improved description: {improved.description}

Accepted competitors used: {len(accepted_competitors)}
Rejected competitors: {len(rejected_competitors)}

Generate a change report. Return ONLY valid JSON:
{{
  "summary": "2-3 sentence overall summary of changes",
  "changes": [
    {{
      "element": "title|bullet_1|bullet_2|...|description",
      "change": "what was changed",
      "reason": "why it was changed",
      "evidence": "seller_listing|accepted_competitors|product_profile"
    }}
  ]
}}

No markdown, no explanation.""",
    )

    try:
        cleaned = re.sub(r"```json\s*|\s*```", "", response).strip()
        data = json.loads(cleaned)
    except json.JSONDecodeError:
        data = {"summary": "Listing optimized based on competitor analysis.", "changes": []}

    report = ChangeReport(
        summary=data.get("summary", ""),
        changes=data.get("changes", []),
    )

    await emit_event(run_id, "report.generated", {"summary": report.summary})
    return report


def write_cited_md(
    run_id: str,
    listing: SourceListing,
    profile: ProductProfile,
    improved: ImprovedListing,
    report: ChangeReport,
    accepted: list[Competitor],
    rejected: list[Competitor],
) -> str:
    """Write the final cited.md output file."""
    lines = [
        "# Amazon Listing Optimization Report",
        f"\n**Run ID:** {run_id}",
        f"**Generated:** {time.strftime('%Y-%m-%d %H:%M:%S')}",
        "",
        "---",
        "",
        "## Original Listing",
        f"\n**Title:** {listing.title}",
        f"\n**Brand:** {listing.brand}",
        f"\n**Price:** {listing.price}",
        f"\n**Category:** {listing.category}",
        "\n**Bullets:**",
    ]
    for b in listing.bullets:
        lines.append(f"- {b}")

    if listing.description:
        lines.append(f"\n**Description:** {listing.description}")

    lines.extend([
        "",
        "---",
        "",
        "## Product Profile",
        f"\n- **Type:** {profile.product_type}",
        f"- **Sub-type:** {profile.sub_type}",
        f"- **Use case:** {profile.use_case}",
        f"- **Audience:** {profile.audience}",
        f"- **Material:** {profile.material}",
        f"- **Style:** {profile.style}",
        f"- **Indoor/Outdoor:** {profile.indoor_outdoor}",
        f"- **Exclusions:** {', '.join(profile.exclusions)}",
        "",
        "---",
        "",
        "## Improved Listing",
        f"\n**Title:** {improved.title}",
        "\n**Bullets:**",
    ])
    for b in improved.bullets:
        lines.append(f"- {b}")

    lines.append(f"\n**Description:** {improved.description}")

    lines.extend([
        "",
        "---",
        "",
        "## Why These Changes",
        f"\n{report.summary}",
        "\n### Detailed Changes",
    ])
    for change in report.changes:
        lines.append(f"\n**{change.get('element', 'unknown')}**")
        lines.append(f"- Change: {change.get('change', '')}")
        lines.append(f"- Reason: {change.get('reason', '')}")
        lines.append(f"- Evidence: {change.get('evidence', '')}")

    lines.extend([
        "",
        "---",
        "",
        "## Competitor Audit",
        f"\n### Accepted ({len(accepted)})",
    ])
    for c in accepted:
        lines.append(f"\n- **{c.title}** (score: {c.relevance_score}/100)")
        lines.append(f"  - URL: {c.url}")
        lines.append(f"  - Reason: {c.relevance_reason}")

    lines.append(f"\n### Rejected ({len(rejected)})")
    for c in rejected:
        lines.append(f"\n- **{c.title}** (score: {c.relevance_score}/100)")
        lines.append(f"  - URL: {c.url}")
        lines.append(f"  - Reason: {c.relevance_reason}")

    content = "\n".join(lines)

    cited_path = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "cited.md")
    with open(cited_path, "w") as f:
        f.write(content)

    return content


# --- Main Pipeline ---

async def run_pipeline(run_id: str, product_url: str) -> None:
    """Execute the full optimization pipeline."""
    r = await get_redis()
    try:
        await r.set(f"run:{run_id}:status", "running", ex=3600)
        await r.set(f"run:{run_id}:source_url", product_url, ex=3600)
        await emit_event(run_id, "run.started", {"url": product_url})

        # Phase 1: Extract listing via TinyFish
        listing = await step_extract_listing(run_id, product_url)

        # Phase 2: Build profile via Bedrock Claude
        profile = await step_build_profile(run_id, listing)

        # Phase 3: Search competitors via TinyFish
        candidates = await step_search_competitors(run_id, profile, listing)

        # Phase 4: Filter competitors via Bedrock Claude
        accepted, rejected = await step_filter_competitors(run_id, candidates, profile, listing)

        # Phase 5: Retry if needed
        if len(accepted) < 3:
            await emit_event(run_id, "search.retrying", {"accepted_count": len(accepted), "reason": "Not enough relevant competitors"})
            more_candidates = await step_search_competitors(run_id, profile, listing, refined=True)
            more_accepted, more_rejected = await step_filter_competitors(run_id, more_candidates, profile, listing)
            existing_urls = {c.url for c in accepted}
            for c in more_accepted:
                if c.url not in existing_urls:
                    accepted.append(c)
                    existing_urls.add(c.url)
            rejected.extend(more_rejected)

        # Phase 6: Generate improved listing via Bedrock Claude
        improved = await step_generate_listing(run_id, listing, profile, accepted)

        # Phase 7: Generate report via Bedrock Claude
        report = await step_generate_report(run_id, listing, improved, accepted, rejected)

        # Phase 8: Write cited.md
        await emit_event(run_id, "cited.writing", {})
        cited_content = write_cited_md(run_id, listing, profile, improved, report, accepted, rejected)

        # Store final result in Redis
        final_result = {
            "run_id": run_id,
            "status": "completed",
            "source_listing": asdict(listing),
            "product_profile": asdict(profile),
            "accepted_competitors": [asdict(c) for c in accepted],
            "rejected_competitors": [asdict(c) for c in rejected],
            "improved_listing": asdict(improved),
            "report": asdict(report),
            "cited_md": cited_content,
        }
        await r.set(f"run:{run_id}:final_result", json.dumps(final_result), ex=3600)
        await r.set(f"run:{run_id}:status", "completed", ex=3600)
        await emit_event(run_id, "run.completed", {"run_id": run_id})

    except Exception as e:
        await r.set(f"run:{run_id}:status", "failed", ex=3600)
        await emit_event(run_id, "run.failed", {"error": str(e)})


# --- API Endpoints ---

@app.post("/api/runs", response_model=RunResponse)
async def create_run(req: RunRequest) -> RunResponse:
    """Start a new optimization run."""
    url = req.product_url.strip()
    if not url or "amazon" not in url.lower():
        raise HTTPException(status_code=400, detail="Please provide a valid Amazon product URL")

    run_id = f"run_{uuid.uuid4().hex[:12]}"
    _event_queues[run_id] = asyncio.Queue()
    asyncio.create_task(run_pipeline(run_id, url))
    return RunResponse(run_id=run_id, status="started")


@app.get("/api/runs/{run_id}/events")
async def stream_events(run_id: str) -> StreamingResponse:
    """Stream run events via SSE."""

    async def event_generator() -> AsyncGenerator[str, None]:
        queue = _event_queues.get(run_id)
        if queue is None:
            yield f"data: {json.dumps({'event': 'error', 'data': 'Run not found'})}\n\n"
            return

        while True:
            try:
                event = await asyncio.wait_for(queue.get(), timeout=120.0)
                yield f"data: {json.dumps(event)}\n\n"
                if event.get("event") in ("run.completed", "run.failed"):
                    break
            except asyncio.TimeoutError:
                yield f"data: {json.dumps({'event': 'heartbeat', 'data': ''})}\n\n"

        _event_queues.pop(run_id, None)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )


@app.get("/api/runs/{run_id}/result")
async def get_result(run_id: str) -> dict:
    """Get final result for a run."""
    r = await get_redis()
    result_raw = await r.get(f"run:{run_id}:final_result")
    if not result_raw:
        status = await r.get(f"run:{run_id}:status")
        if status:
            return {"run_id": run_id, "status": status}
        raise HTTPException(status_code=404, detail="Run not found")
    return json.loads(result_raw)


@app.get("/api/health")
async def health() -> dict:
    return {"status": "ok", "service": "amazon-listing-optimizer"}


# --- GraphQL Endpoint (Cosmo-compatible) ---

class GraphQLRequest(BaseModel):
    query: str
    variables: dict | None = None
    operation_name: str | None = None


async def resolve_health() -> dict:
    return {"status": "ok", "service": "amazon-listing-optimizer"}


async def resolve_run(run_id: str) -> dict | None:
    r = await get_redis()
    result_raw = await r.get(f"run:{run_id}:final_result")
    if result_raw:
        data = json.loads(result_raw)
        return {
            "runId": data["run_id"],
            "status": data["status"],
            "sourceListing": data.get("source_listing"),
            "improvedListing": data.get("improved_listing"),
            "acceptedCompetitors": [
                {**c, "relevanceScore": c.get("relevance_score", 0), "relevanceReason": c.get("relevance_reason", "")}
                for c in data.get("accepted_competitors", [])
            ],
            "rejectedCompetitors": [
                {**c, "relevanceScore": c.get("relevance_score", 0), "relevanceReason": c.get("relevance_reason", "")}
                for c in data.get("rejected_competitors", [])
            ],
            "report": data.get("report"),
            "citedMd": data.get("cited_md"),
        }
    status = await r.get(f"run:{run_id}:status")
    if status:
        return {"runId": run_id, "status": status, "sourceListing": None, "improvedListing": None,
                "acceptedCompetitors": [], "rejectedCompetitors": [], "report": None, "citedMd": None}
    return None


async def resolve_start_run(product_url: str) -> dict:
    url = product_url.strip()
    if not url or "amazon" not in url.lower():
        raise ValueError("Please provide a valid Amazon product URL")
    run_id = f"run_{uuid.uuid4().hex[:12]}"
    _event_queues[run_id] = asyncio.Queue()
    asyncio.create_task(run_pipeline(run_id, url))
    return {"runId": run_id, "status": "started"}


def _extract_field_arg(query: str, field_name: str, arg_name: str) -> str | None:
    """Extract a string argument value from a simple GraphQL query."""
    pattern = rf'{field_name}\s*\(\s*{arg_name}\s*:\s*"([^"]+)"'
    match = re.search(pattern, query)
    return match.group(1) if match else None


def _extract_input_arg(query: str, variables: dict | None) -> str | None:
    """Extract productUrl from startRun input, supporting both inline and variable."""
    if variables and "input" in variables:
        return variables["input"].get("productUrl")
    pattern = r'productUrl\s*:\s*"([^"]+)"'
    match = re.search(pattern, query)
    return match.group(1) if match else None


async def execute_graphql(query: str, variables: dict | None = None) -> dict:
    """Simple GraphQL executor that maps queries to resolvers."""
    query_stripped = query.strip()

    # Introspection: return schema SDL
    if "__schema" in query_stripped or "__type" in query_stripped:
        return {"data": {"__schema": {"sdl": GRAPHQL_SDL}}}

    # Mutation: startRun
    if "startRun" in query_stripped:
        product_url = _extract_input_arg(query_stripped, variables)
        if not product_url:
            return {"errors": [{"message": "Missing productUrl in startRun input"}]}
        try:
            result = await resolve_start_run(product_url)
            return {"data": {"startRun": result}}
        except ValueError as e:
            return {"errors": [{"message": str(e)}]}

    # Query: run(runId: ...)
    if "run(" in query_stripped or "run (" in query_stripped:
        run_id = _extract_field_arg(query_stripped, "run", "runId")
        if not run_id and variables:
            run_id = variables.get("runId")
        if not run_id:
            return {"errors": [{"message": "Missing runId argument"}]}
        result = await resolve_run(run_id)
        if result is None:
            return {"data": {"run": None}}
        return {"data": {"run": result}}

    # Query: health
    if "health" in query_stripped:
        result = await resolve_health()
        return {"data": {"health": result}}

    return {"errors": [{"message": "Unsupported query"}]}


@app.post("/api/graphql")
async def graphql_endpoint(req: GraphQLRequest) -> dict:
    """GraphQL endpoint compatible with WunderGraph Cosmo federation."""
    return await execute_graphql(req.query, req.variables)


@app.get("/api/graphql/schema")
async def graphql_schema() -> dict:
    """Serve the GraphQL SDL for Cosmo schema registry."""
    return {"sdl": GRAPHQL_SDL, "service": "listingai"}


# --- Main ---
if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=BACKEND_PORT, reload=True)
