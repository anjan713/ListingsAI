"use client";

import { useState, useRef, useCallback, useMemo, useEffect } from "react";

// --- Types ---
interface RunEvent {
  event: string;
  data: Record<string, unknown> | string;
  timestamp: number;
}

interface SourceListing {
  title: string;
  bullets: string[];
  brand: string;
  price: string;
  category: string;
  description: string;
}

interface Competitor {
  url: string;
  title: string;
  snippet: string;
  rank: number;
  relevance_score: number;
  relevance_reason: string;
  accepted: boolean;
}

interface ImprovedListing {
  title: string;
  bullets: string[];
  description: string;
}

interface ChangeEntry {
  element: string;
  change: string;
  reason: string;
  evidence: string;
}

interface ChangeReport {
  summary: string;
  changes: ChangeEntry[];
}

interface RunResult {
  run_id: string;
  status: string;
  source_listing: SourceListing;
  improved_listing: ImprovedListing;
  accepted_competitors: Competitor[];
  rejected_competitors: Competitor[];
  report: ChangeReport;
  cited_md: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

// --- Pipeline stages for progress ---
interface PipelineStage {
  id: string;
  label: string;
  description: string;
  events: string[];
}

const PIPELINE_STAGES: PipelineStage[] = [
  {
    id: "extract",
    label: "Extract Listing",
    description: "Fetching seller product page",
    events: ["listing.extracting", "listing.extracted"],
  },
  {
    id: "profile",
    label: "Build Profile",
    description: "Normalizing product attributes",
    events: ["profile.building", "profile.built"],
  },
  {
    id: "search",
    label: "Find Competitors",
    description: "Searching top competitor results",
    events: [
      "competitor.search.started",
      "competitor.search.done",
      "search.retrying",
      "search.refined",
    ],
  },
  {
    id: "filter",
    label: "Filter & Score",
    description: "Scoring relevance, filtering mismatches",
    events: [
      "competitor.filtering",
      "competitor.accepted",
      "competitor.rejected",
    ],
  },
  {
    id: "generate",
    label: "Optimize Listing",
    description: "Generating improved copy",
    events: ["listing.generating", "listing.generated"],
  },
  {
    id: "report",
    label: "Generate Report",
    description: "Building change rationale",
    events: [
      "report.generating",
      "report.generated",
      "cited.writing",
      "run.completed",
    ],
  },
];

function getEventData(evt: RunEvent, key: string): string {
  if (typeof evt.data === "object" && evt.data !== null) {
    return String((evt.data as Record<string, unknown>)[key] || "");
  }
  return "";
}

// --- Event label mapping ---
const EVENT_LABELS: Record<string, string> = {
  "run.started": "Starting analysis...",
  "listing.extracting": "Extracting seller listing...",
  "listing.extracted": "Seller listing extracted",
  "profile.building": "Building product profile...",
  "profile.built": "Product profile ready",
  "competitor.search.started": "Searching for competitors...",
  "competitor.search.done": "Competitor search complete",
  "competitor.filtering": "Filtering competitors...",
  "competitor.accepted": "Competitor accepted",
  "competitor.rejected": "Competitor rejected",
  "search.retrying": "Refining search...",
  "search.refined": "Running refined search...",
  "listing.generating": "Generating improved listing...",
  "listing.generated": "Improved listing ready",
  "report.generating": "Generating change report...",
  "report.generated": "Change report ready",
  "cited.writing": "Writing cited.md...",
  "run.completed": "Analysis complete!",
  "run.failed": "Analysis failed",
};

// --- Step Progress Component ---
function StepProgress({
  events,
  isRunning,
}: {
  events: RunEvent[];
  isRunning: boolean;
}) {
  const seenEvents = useMemo(() => {
    const s = new Set<string>();
    for (const e of events) s.add(e.event);
    return s;
  }, [events]);

  const getStageStatus = useCallback(
    (stage: PipelineStage): "pending" | "active" | "done" => {
      const stageCompleteEvents = stage.events.filter(
        (e) =>
          e.endsWith(".extracted") ||
          e.endsWith(".built") ||
          e.endsWith(".done") ||
          e.endsWith(".generated") ||
          e === "run.completed"
      );
      const hasComplete = stageCompleteEvents.some((e) => seenEvents.has(e));
      if (hasComplete) return "done";

      const hasAny = stage.events.some((e) => seenEvents.has(e));
      if (hasAny) return "active";

      return "pending";
    },
    [seenEvents]
  );

  const isFailed = seenEvents.has("run.failed");
  const doneCount = PIPELINE_STAGES.filter(
    (s) => getStageStatus(s) === "done"
  ).length;

  return (
    <div className="space-y-3">
      {/* Overall progress bar */}
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Agent Progress
        </span>
        <span className="text-xs text-slate-400">
          {doneCount}/{PIPELINE_STAGES.length} steps
        </span>
      </div>
      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-700 ease-out ${isFailed ? "bg-red-500" : "bg-blue-500"}`}
          style={{
            width: `${(doneCount / PIPELINE_STAGES.length) * 100}%`,
          }}
        />
      </div>

      {/* Step list */}
      <div className="space-y-1 mt-4">
        {PIPELINE_STAGES.map((stage) => {
          const status = isFailed ? "pending" : getStageStatus(stage);
          return (
            <div
              key={stage.id}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${status === "active"
                  ? "bg-blue-50"
                  : status === "done"
                    ? "bg-white"
                    : ""
                }`}
            >
              {/* Status icon */}
              <div className="shrink-0">
                {status === "done" ? (
                  <div className="w-6 h-6 rounded-full bg-emerald-500 flex items-center justify-center">
                    <svg
                      className="w-3.5 h-3.5 text-white"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={3}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                  </div>
                ) : status === "active" ? (
                  <div className="w-6 h-6 rounded-full bg-blue-500 flex items-center justify-center">
                    <div className="w-2 h-2 rounded-full bg-white animate-pulse" />
                  </div>
                ) : (
                  <div className="w-6 h-6 rounded-full border-2 border-slate-200 bg-white" />
                )}
              </div>

              {/* Label */}
              <div className="flex-1 min-w-0">
                <p
                  className={`text-sm font-medium ${status === "done"
                      ? "text-slate-900"
                      : status === "active"
                        ? "text-blue-700"
                        : "text-slate-400"
                    }`}
                >
                  {stage.label}
                </p>
              </div>

              {/* Status text */}
              <span
                className={`text-xs shrink-0 ${status === "done"
                    ? "text-emerald-600 font-medium"
                    : status === "active"
                      ? "text-blue-500"
                      : "text-slate-300"
                  }`}
              >
                {status === "done"
                  ? "Complete"
                  : status === "active"
                    ? "Running..."
                    : "Pending"}
              </span>
            </div>
          );
        })}
      </div>

      {/* Live event feed */}
      {isRunning && (
        <div className="mt-3 border-t border-slate-100 pt-3">
          <LiveEventFeed events={events} />
        </div>
      )}
    </div>
  );
}

// --- Live Event Feed ---
function LiveEventFeed({ events }: { events: RunEvent[] }) {
  const feedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [events]);

  const recentEvents = events.slice(-8);

  return (
    <div ref={feedRef} className="max-h-32 overflow-y-auto space-y-0.5">
      {recentEvents.map((evt, i) => {
        const isComplete = evt.event === "run.completed";
        const isError = evt.event === "run.failed";
        const label = EVENT_LABELS[evt.event] || evt.event;
        const detail =
          getEventData(evt, "title") ||
          getEventData(evt, "query") ||
          getEventData(evt, "summary") ||
          "";

        return (
          <div
            key={i}
            className={`flex items-center gap-2 py-1 px-2 rounded text-xs ${isComplete
                ? "text-emerald-600 font-medium"
                : isError
                  ? "text-red-600 font-medium"
                  : "text-slate-400"
              }`}
          >
            <span className="w-1 h-1 rounded-full bg-current shrink-0" />
            <span>{label}</span>
            {detail && (
              <span className="opacity-60 truncate">
                - {String(detail).substring(0, 50)}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

// --- Listing Card Component ---
function ListingCard({
  listing,
  variant,
}: {
  listing: {
    title: string;
    bullets: string[];
    brand?: string;
    price?: string;
    description?: string;
  };
  variant: "original" | "optimized";
}) {
  const isOptimized = variant === "optimized";

  return (
    <div
      className={`rounded-lg border bg-white overflow-hidden ${isOptimized
          ? "border-emerald-200 shadow-sm"
          : "border-slate-200 shadow-sm"
        }`}
    >
      {/* Card header */}
      <div
        className={`px-5 py-3 border-b flex items-center justify-between ${isOptimized
            ? "bg-emerald-50 border-emerald-100"
            : "bg-slate-50 border-slate-100"
          }`}
      >
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded ${isOptimized
                ? "bg-emerald-100 text-emerald-700"
                : "bg-slate-200 text-slate-600"
              }`}
          >
            {isOptimized ? (
              <>
                <svg
                  className="w-3 h-3"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z"
                  />
                </svg>
                Optimized
              </>
            ) : (
              "Original"
            )}
          </span>
        </div>
        {listing.price && (
          <span className="text-lg font-semibold text-slate-900">
            {listing.price.startsWith("$")
              ? listing.price
              : `$${listing.price}`}
          </span>
        )}
      </div>

      {/* Card body */}
      <div className="p-5 space-y-4">
        {/* Title */}
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
            Title
          </p>
          <h3 className="text-base font-medium text-slate-900 leading-snug">
            {listing.title || "Product Title"}
          </h3>
        </div>

        {/* Brand */}
        {listing.brand && (
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
              Brand
            </p>
            <p className="text-sm text-blue-600">{listing.brand}</p>
          </div>
        )}

        {/* Bullets */}
        {listing.bullets.length > 0 && (
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
              Bullet Points
            </p>
            <ul className="space-y-2">
              {listing.bullets.map((b, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  {isOptimized ? (
                    <svg
                      className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2.5}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                  ) : (
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-slate-300 shrink-0" />
                  )}
                  <span className="text-slate-700 leading-relaxed">{b}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Description */}
        {listing.description && (
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">
              Description
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              {listing.description}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// --- Competitor Card Component ---
function CompetitorCard({
  competitor,
  variant,
}: {
  competitor: Competitor;
  variant: "accepted" | "rejected";
}) {
  const isAccepted = variant === "accepted";

  return (
    <div
      className={`rounded-lg border bg-white p-4 ${isAccepted
          ? "border-l-4 border-l-emerald-500 border-t-slate-200 border-r-slate-200 border-b-slate-200"
          : "border-l-4 border-l-amber-400 border-t-slate-200 border-r-slate-200 border-b-slate-200"
        }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-slate-900 leading-snug mb-1">
            {competitor.title}
          </p>
          <p className="text-xs text-slate-500 mb-3">
            {competitor.relevance_reason}
          </p>

          {/* Relevance score bar */}
          <div className="flex items-center gap-2">
            <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${isAccepted ? "bg-emerald-500" : "bg-amber-400"
                  }`}
                style={{ width: `${competitor.relevance_score}%` }}
              />
            </div>
            <span
              className={`text-xs font-semibold tabular-nums ${isAccepted ? "text-emerald-600" : "text-amber-600"
                }`}
            >
              {competitor.relevance_score}
            </span>
          </div>
        </div>

        {/* Badge */}
        <span
          className={`shrink-0 inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-full ${isAccepted
              ? "bg-emerald-50 text-emerald-700"
              : "bg-amber-50 text-amber-700"
            }`}
        >
          {isAccepted ? (
            <svg
              className="w-3 h-3"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={3}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M5 13l4 4L19 7"
              />
            </svg>
          ) : (
            <svg
              className="w-3 h-3"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={3}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          )}
          {isAccepted ? "Match" : "Filtered"}
        </span>
      </div>

      {competitor.url && (
        <a
          href={competitor.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 mt-3 text-xs text-blue-500 hover:text-blue-700 transition-colors"
        >
          <svg
            className="w-3 h-3"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
            />
          </svg>
          View on Amazon
        </a>
      )}
    </div>
  );
}

type SectionId =
  | "comparison"
  | "changes"
  | "competitors"
  | "export";

export default function Home() {
  const [url, setUrl] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [result, setResult] = useState<RunResult | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>("comparison");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const eventSourceRef = useRef<EventSource | null>(null);

  const fetchResult = useCallback(async (runId: string) => {
    try {
      const resp = await fetch(`${API_BASE}/api/runs/${runId}/result`);
      if (resp.ok) {
        const data: RunResult = await resp.json();
        setResult(data);
      }
    } catch {
      // result fetch failed silently
    } finally {
      setIsRunning(false);
    }
  }, []);

  const startAnalysis = useCallback(async () => {
    if (!url.trim()) return;

    setIsRunning(true);
    setEvents([]);
    setResult(null);
    setError("");
    setActiveSection("comparison");
    setCopied(false);

    try {
      const resp = await fetch(`${API_BASE}/api/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product_url: url }),
      });

      if (!resp.ok) {
        const errData = await resp
          .json()
          .catch(() => ({ detail: "Request failed" }));
        throw new Error(errData.detail || "Failed to start analysis");
      }

      const { run_id } = await resp.json();

      const eventSource = new EventSource(
        `${API_BASE}/api/runs/${run_id}/events`
      );
      eventSourceRef.current = eventSource;

      eventSource.onmessage = (msg) => {
        try {
          const event: RunEvent = JSON.parse(msg.data);
          if (event.event === "heartbeat") return;

          setEvents((prev) => [...prev, event]);

          if (event.event === "run.completed") {
            eventSource.close();
            fetchResult(run_id);
          } else if (event.event === "run.failed") {
            eventSource.close();
            setIsRunning(false);
            const errMsg =
              typeof event.data === "object" && event.data !== null
                ? String(
                  (event.data as Record<string, unknown>).error ||
                  "Unknown error"
                )
                : String(event.data);
            setError(errMsg);
          }
        } catch {
          // ignore parse errors
        }
      };

      eventSource.onerror = () => {
        eventSource.close();
        setIsRunning(false);
      };
    } catch (err: unknown) {
      setIsRunning(false);
      setError(err instanceof Error ? err.message : "Unknown error");
    }
  }, [url, fetchResult]);

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const sections: { id: SectionId; label: string }[] = [
    { id: "comparison", label: "Comparison" },
    { id: "changes", label: "Changes" },
    { id: "competitors", label: "Competitors" },
    { id: "export", label: "Export" },
  ];

  return (
    <div className="min-h-screen bg-[#f7f9fb]">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 bg-blue-600 rounded-lg flex items-center justify-center">
              <svg
                className="w-4 h-4 text-white"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2.5}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M13 10V3L4 14h7v7l9-11h-7z"
                />
              </svg>
            </div>
            <span className="text-base font-semibold text-slate-900 tracking-tight">
              ListingAI
            </span>
          </div>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-400 bg-slate-50 px-2.5 py-1 rounded-full border border-slate-100">
            <svg
              className="w-3 h-3"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z"
              />
            </svg>
            Powered by AI
          </span>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-10 space-y-8">
        {/* Hero / Input Section */}
        <section className="text-center max-w-2xl mx-auto">
          <h1 className="text-3xl font-semibold text-slate-900 tracking-tight mb-3">
            Optimize Your Amazon Listing
          </h1>
          <p className="text-slate-500 mb-8 text-sm leading-relaxed">
            Our AI agent analyzes competitors, identifies improvements, and
            generates optimized copy automatically.
          </p>
          <div className="flex gap-3">
            <div className="flex-1 relative">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">
                <svg
                  className="w-4 h-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244"
                  />
                </svg>
              </div>
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="Paste your Amazon product URL..."
                className="w-full pl-10 pr-4 py-3 border border-slate-200 rounded-lg bg-white text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm shadow-sm"
                disabled={isRunning}
                onKeyDown={(e) => {
                  if (e.key === "Enter") startAnalysis();
                }}
              />
            </div>
            <button
              onClick={startAnalysis}
              disabled={isRunning || !url.trim()}
              className="px-6 py-3 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm text-sm whitespace-nowrap flex items-center gap-2"
            >
              {isRunning ? (
                <>
                  <svg
                    className="w-4 h-4 animate-spin"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    />
                  </svg>
                  Analyzing...
                </>
              ) : (
                <>
                  <svg
                    className="w-4 h-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M13 10V3L4 14h7v7l9-11h-7z"
                    />
                  </svg>
                  Start Analysis
                </>
              )}
            </button>
          </div>
          {error && (
            <div className="mt-4 flex items-center justify-center gap-2 text-red-600 text-sm bg-red-50 rounded-lg px-4 py-2.5 border border-red-100">
              <svg
                className="w-4 h-4 shrink-0"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
                />
              </svg>
              {error}
            </div>
          )}
        </section>

        {/* Feature Cards - shown only in empty state */}
        {!isRunning && events.length === 0 && !result && (
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-3xl mx-auto">
            <div className="bg-white rounded-lg border border-slate-200 p-5 shadow-sm">
              <div className="w-9 h-9 bg-blue-50 rounded-lg flex items-center justify-center mb-3">
                <svg
                  className="w-5 h-5 text-blue-600"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M7.5 3.75H6A2.25 2.25 0 003.75 6v1.5M16.5 3.75H18A2.25 2.25 0 0120.25 6v1.5m0 9V18A2.25 2.25 0 0118 20.25h-1.5m-9 0H6A2.25 2.25 0 013.75 18v-1.5M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                </svg>
              </div>
              <h3 className="text-sm font-semibold text-slate-900 mb-1">
                Smart Competitor Analysis
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                Finds and filters the most relevant competitors automatically
              </p>
            </div>
            <div className="bg-white rounded-lg border border-slate-200 p-5 shadow-sm">
              <div className="w-9 h-9 bg-teal-50 rounded-lg flex items-center justify-center mb-3">
                <svg
                  className="w-5 h-5 text-teal-600"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z"
                  />
                </svg>
              </div>
              <h3 className="text-sm font-semibold text-slate-900 mb-1">
                AI-Powered Copywriting
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                Generates optimized titles, bullets, and descriptions
              </p>
            </div>
            <div className="bg-white rounded-lg border border-slate-200 p-5 shadow-sm">
              <div className="w-9 h-9 bg-indigo-50 rounded-lg flex items-center justify-center mb-3">
                <svg
                  className="w-5 h-5 text-indigo-600"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"
                  />
                </svg>
              </div>
              <h3 className="text-sm font-semibold text-slate-900 mb-1">
                Transparent Rationale
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                Shows exactly what changed and why with evidence
              </p>
            </div>
          </section>
        )}

        {/* Progress Section */}
        {events.length > 0 && !result && (
          <section className="bg-white rounded-lg border border-slate-200 shadow-sm p-6 max-w-2xl mx-auto">
            <StepProgress events={events} isRunning={isRunning} />
          </section>
        )}

        {/* Results Section */}
        {result && (
          <>
            {/* Summary stats bar */}
            <section className="bg-white rounded-lg border border-slate-200 shadow-sm p-4">
              <div className="flex flex-wrap items-center gap-4 justify-center">
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-full">
                  <svg
                    className="w-4 h-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2.5}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                  Analysis Complete
                </span>
                <div className="flex items-center gap-4 text-sm text-slate-500">
                  <span>
                    <strong className="text-slate-900">
                      {result.accepted_competitors.length +
                        result.rejected_competitors.length}
                    </strong>{" "}
                    Competitors Analyzed
                  </span>
                  <span className="text-slate-200">|</span>
                  <span>
                    <strong className="text-emerald-600">
                      {result.accepted_competitors.length}
                    </strong>{" "}
                    Accepted
                  </span>
                  <span className="text-slate-200">|</span>
                  <span>
                    <strong className="text-amber-600">
                      {result.rejected_competitors.length}
                    </strong>{" "}
                    Rejected
                  </span>
                  <span className="text-slate-200">|</span>
                  <span>
                    <strong className="text-blue-600">
                      {result.report.changes.length}
                    </strong>{" "}
                    Changes Made
                  </span>
                </div>
              </div>
            </section>

            {/* Section tabs */}
            <div className="flex gap-1 bg-white border border-slate-200 rounded-lg p-1 shadow-sm max-w-lg mx-auto">
              {sections.map((section) => (
                <button
                  key={section.id}
                  onClick={() => setActiveSection(section.id)}
                  className={`flex-1 px-3 py-2 text-sm font-medium rounded-md transition-colors ${activeSection === section.id
                      ? "bg-blue-600 text-white shadow-sm"
                      : "text-slate-500 hover:text-slate-700 hover:bg-slate-50"
                    }`}
                >
                  {section.label}
                </button>
              ))}
            </div>

            {/* Comparison: Side-by-side */}
            {activeSection === "comparison" && (
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <ListingCard
                  listing={result.source_listing}
                  variant="original"
                />
                <ListingCard
                  listing={{
                    ...result.improved_listing,
                    brand: result.source_listing.brand,
                    price: result.source_listing.price,
                  }}
                  variant="optimized"
                />
              </section>
            )}

            {/* Changes & Rationale */}
            {activeSection === "changes" && result.report && (
              <section className="space-y-5">
                {/* AI Summary */}
                <div className="bg-white rounded-lg border-l-4 border-l-teal-400 border border-slate-200 shadow-sm p-5">
                  <div className="flex items-center gap-2 mb-2">
                    <svg
                      className="w-4 h-4 text-teal-500"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z"
                      />
                    </svg>
                    <h3 className="text-sm font-semibold text-slate-900">
                      AI Summary
                    </h3>
                  </div>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {result.report.summary}
                  </p>
                </div>

                {/* Change cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {result.report.changes.map((change, i) => (
                    <div
                      key={i}
                      className="bg-white rounded-lg border border-slate-200 shadow-sm p-5"
                    >
                      <div className="flex items-center gap-2 mb-3">
                        <span className="text-xs font-bold uppercase tracking-wider bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                          {change.element}
                        </span>
                        <span className="text-xs text-slate-400 bg-slate-50 px-2 py-0.5 rounded">
                          {change.evidence}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-slate-900 mb-1">
                        {change.change}
                      </p>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        {change.reason}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Competitors */}
            {activeSection === "competitors" && (
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Accepted */}
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-600 mb-3">
                    Accepted ({result.accepted_competitors.length})
                  </h3>
                  <div className="space-y-3">
                    {result.accepted_competitors.map((c, i) => (
                      <CompetitorCard
                        key={i}
                        competitor={c}
                        variant="accepted"
                      />
                    ))}
                    {result.accepted_competitors.length === 0 && (
                      <p className="text-sm text-slate-400 italic">
                        No competitors accepted
                      </p>
                    )}
                  </div>
                </div>

                {/* Rejected */}
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-600 mb-3">
                    Rejected ({result.rejected_competitors.length})
                  </h3>
                  <div className="space-y-3">
                    {result.rejected_competitors.map((c, i) => (
                      <CompetitorCard
                        key={i}
                        competitor={c}
                        variant="rejected"
                      />
                    ))}
                    {result.rejected_competitors.length === 0 && (
                      <p className="text-sm text-slate-400 italic">
                        No competitors rejected
                      </p>
                    )}
                  </div>
                </div>
              </section>
            )}

            {/* Export */}
            {activeSection === "export" && result.cited_md && (
              <section className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
                <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100 bg-slate-50">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-700">
                      cited.md
                    </h3>
                    <p className="text-xs text-slate-400">
                      Full optimization report
                    </p>
                  </div>
                  <button
                    onClick={() => copyToClipboard(result.cited_md)}
                    className="flex items-center gap-2 px-3 py-1.5 text-xs bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-slate-600 transition-colors font-medium"
                  >
                    {copied ? (
                      <>
                        <svg
                          className="w-3.5 h-3.5 text-emerald-500"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth={2.5}
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M5 13l4 4L19 7"
                          />
                        </svg>
                        Copied!
                      </>
                    ) : (
                      <>
                        <svg
                          className="w-3.5 h-3.5"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth={1.5}
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M15.666 3.888A2.25 2.25 0 0013.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 01-.75.75H9.75a.75.75 0 01-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 01-2.25 2.25H6.75A2.25 2.25 0 014.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 011.927-.184"
                          />
                        </svg>
                        Copy to clipboard
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-5 text-xs text-slate-600 overflow-auto max-h-96 whitespace-pre-wrap font-mono leading-relaxed">
                  {result.cited_md}
                </pre>
              </section>
            )}
          </>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 mt-16 py-5 text-center text-xs text-slate-400">
        Built with TinyFish, bedrock, cosmo &amp; Redis
      </footer>
    </div>
  );
}
