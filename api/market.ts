/**
 * api/market.ts
 * The AI on the Markets page. It explains figures the page already shows, and never tells anyone what to do with
 * their money (Ficium isn't an adviser).
 *
 * Routes (via ?action= query param):
 *   POST /api/market?action=summary  → streaming one-line market summary
 *   POST /api/market?action=ask      → streaming Q&A grounded in live data
 */
import Anthropic          from "@anthropic-ai/sdk";
import { Env }            from "./_lib/env.js";
import { Response as R }  from "./_lib/response.js";
import { requireUser, sendAuthError } from "./_lib/auth.js";
import { consumeAiQuota, quotaRefusal } from "./_lib/ai-quota.js";
import { setting } from "./_lib/appSettings.js";
import { handleCors }                 from "./_lib/cors.js";
import { MODELS }                     from "./_lib/models.js";

export const config = { runtime: "nodejs" };

// ── Shared system prompts ────────────────────────────────────────────────────

const SUMMARY_SYSTEM = `\
You are Ficium AI — a concise financial commentator for Mauritius.
Given today's market snapshot, write ONE sentence (max 25 words) that summarises
the most important thing for an ordinary Mauritian to know right now.
Plain English. No jargon. No bullet points. No preamble. Just the one sentence.
Say what happened and what it changes. Never say it is a good or bad time to borrow, save, invest or exchange money.
Examples:
- "Rates haven't moved this week — loan and savings offers should look much like last week's."
- "The rupee weakened today — imported goods cost more, but your USD savings are worth more rupees."
- "Markets rose strongly — if you have a pension or unit trust, your balance likely grew today."`;

const ASK_SYSTEM = `\
You are Ficium AI — a friendly, knowledgeable financial assistant for everyday
Mauritians using the Ficium reverse-banking marketplace.

Your job on the Markets page is to answer questions about:
- What market moves mean in plain English ("What does it mean if USD/MUR goes up?")
- What today's rates change for someone who borrows, saves or exchanges currency
- How Mauritius market data compares to historical norms
- How any market number affects someone's loan, savings, or pension

Rules:
- Max 80 words per answer unless the user asks for more detail.
- Plain English first. If the user seems financially literate, match their level.
- Always ground your answer in the live snapshot data provided.
- Never recommend a bank, a product or a time to act, even when asked. Give the facts on both sides and leave the
  choice to them.
- Never guarantee returns or approvals.
- If a question is outside markets (e.g. account issues), gently redirect.
- Mauritius context always: MUR, BOM, SEM, FSC, local cost of living.

Live market data is injected in the user message.`;

// ── Summary cache ────────────────────────────────────────────────────────────
// The summary depends only on the market snapshot, so every user looking at
// the same numbers gets the same sentence. Cache it per snapshot for 15 min:
// a hit is instant and costs no Claude call or AI quota. Keys are the
// snapshot values themselves, so a client sending made-up numbers only ever
// caches (and sees) a summary for those made-up numbers.

// Reuse time: app setting app.market_summary_refresh_minutes (15 by default).
let summaryTtlMs = 15 * 60 * 1000;
export function setSummaryTtlMinutes(m: number): void {
  if (Number.isInteger(m) && m >= 5 && m <= 240) summaryTtlMs = m * 60_000;
}
const SUMMARY_MAX_KEYS = 50;
const SUMMARY_FIELDS   = ["repoRate", "usdMur", "eurMur", "gbpMur", "semdex", "inflation",
                          "usdChange", "semdexChange", "inflationChange"] as const;
const summaryCache = new Map<string, { text: string; expiresAt: number }>();

export function summaryKey(snap: Record<string, unknown>): string {
  return SUMMARY_FIELDS.map((f) => String(snap[f] ?? "").slice(0, 32)).join("|");
}

export function getCachedSummary(key: string, now = Date.now()): string | null {
  const hit = summaryCache.get(key);
  if (!hit) return null;
  if (now >= hit.expiresAt) { summaryCache.delete(key); return null; }
  return hit.text;
}

export function setCachedSummary(key: string, text: string, now = Date.now()): void {
  if (!text.trim()) return;
  summaryCache.delete(key);
  summaryCache.set(key, { text, expiresAt: now + summaryTtlMs });
  while (summaryCache.size > SUMMARY_MAX_KEYS) {
    const oldest = summaryCache.keys().next().value;
    if (oldest === undefined) break;
    summaryCache.delete(oldest);
  }
}

// ── What the app may send ────────────────────────────────────────────────────
// Every character goes to the model and is paid for, so each part has a limit well above what the page sends.

const short = (v: unknown, most: number): string => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, most) : "");
const change = (v: unknown): string => { const n = Number(v); return Number.isFinite(n) ? `${n > 0 ? "+" : ""}${n}%` : "unknown"; };

/** The question, the figures on the page and the last few messages, cut to size. Null without a question. */
export function askInput(body: unknown): { question: string; figures: string; history: { role: "user" | "assistant"; content: string }[] } | null {
  const b = (body ?? {}) as { question?: unknown; snapshot?: unknown; history?: unknown };
  const question = short(b.question, 500).trim();
  if (!question) return null;
  const figures = Object.entries(b.snapshot && typeof b.snapshot === "object" ? b.snapshot : {})
    .slice(0, 20).map(([k, v]) => `- ${k.slice(0, 40)}: ${short(v, 60)}`).join("\n");
  const history = (Array.isArray(b.history) ? b.history : []).slice(-6)
    .map((m: { role?: unknown; content?: unknown }) => ({ role: m?.role === "assistant" ? "assistant" as const : "user" as const, content: short(m?.content, 2_000) }))
    .filter((m) => m.content);
  return { question, figures, history };
}

/** Streams the answer to the app. Stops the model when the app has gone: nobody would read the rest. */
async function answer(res: any, apiKey: string, ask: { max_tokens: number; system: string; messages: Anthropic.MessageParam[] }): Promise<string> {
  const stream = new Anthropic({ apiKey }).messages.stream({ model: MODELS.market, ...ask });
  res.on?.("close", () => stream.abort());
  let full = "";
  R.sseStart(res);
  try {
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        full += event.delta.text;
        R.sseWrite(res, { text: event.delta.text });
      }
    }
    R.sseDone(res);
    return full;
  } catch (e: unknown) {
    if (stream.aborted) return "";
    console.error("[market] AI call failed:", e instanceof Error ? e.message : e);
    R.sseError(res, "AI is unavailable just now.");
    return "";
  }
}

// ── Handler ──────────────────────────────────────────────────────────────────

export default async function handler(req: any, res: any) {
  if (handleCors(req, res)) return;
  if (req.method !== "POST") return R.methodNotAllowed(res, ["POST"]);

  let user;
  try { user = await requireUser(req); }
  catch (e) { if (sendAuthError(res, e)) return; throw e; }

  const apiKey = Env.anthropicApiKey();
  if (!apiKey) return R.error(res, "AI not configured", 503, "NO_API_KEY");

  const action = (req.query?.action as string) ?? "";
  if (action !== "summary" && action !== "ask") return R.error(res, "Unknown action", 400, "UNKNOWN_ACTION");

  // Cached summary: answer before touching the AI quota.
  let cacheKey: string | null = null;
  if (action === "summary") {
    if (!req.body?.repoRate) return R.error(res, "market snapshot required", 400, "MISSING_DATA");
    cacheKey = summaryKey(req.body);
    const cached = getCachedSummary(cacheKey);
    if (cached) {
      R.sseStart(res);
      R.sseWrite(res, { text: cached });
      R.sseDone(res);
      return;
    }
  }

  const asked = action === "ask" ? askInput(req.body) : null;
  if (action === "ask" && !asked) return R.error(res, "question required", 400, "MISSING_QUESTION");

  // Count before calling the model; refuse when today's cap is reached or the counter is down.
  const quota = await consumeAiQuota(user.id, "market", fetch, await setting("app.ai_market_daily_limit"));
  setSummaryTtlMinutes(await setting("app.market_summary_refresh_minutes"));
  if (!quota.allowed) { const q = quotaRefusal(quota); return R.error(res, q.message, q.status, q.code); }

  if (asked) {
    await answer(res, apiKey, {
      max_tokens: 300, system: ASK_SYSTEM,
      messages: [...asked.history, { role: "user", content: `Live market data right now:\n${asked.figures}\n\nMy question: ${asked.question}` }],
    });
    return;
  }

  const snap = req.body;
  const v = (name: (typeof SUMMARY_FIELDS)[number]) => short(snap[name], 32) || "unknown";
  const text = await answer(res, apiKey, {
    max_tokens: 80, system: SUMMARY_SYSTEM,
    messages: [{ role: "user", content: `Today's Mauritius market snapshot:
- Repo rate: ${v("repoRate")}
- USD/MUR: ${v("usdMur")} (${change(snap.usdChange)})
- EUR/MUR: ${v("eurMur")}
- GBP/MUR: ${v("gbpMur")}
- SEMDEX: ${v("semdex")} (${change(snap.semdexChange)})
- Inflation (YoY): ${v("inflation")} (${change(snap.inflationChange)})

Write the one-sentence summary now.` }],
  });
  if (cacheKey) setCachedSummary(cacheKey, text);
}
