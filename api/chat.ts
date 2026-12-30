/**
 * api/chat.ts
 * POST /api/chat                          → AI Financial Coach (advisor)
 * POST /api/chat?action=journey-calculate → Journey affordability calculator
 *
 * Merged to stay within Vercel Hobby plan 12-function limit.
 * Routes via ?action= query param.
 */
import Anthropic              from "@anthropic-ai/sdk";
import { Env }                from "./_lib/env.js";
import { IntelligenceService } from "./_lib/intelligence-service.js";
import { Response }           from "./_lib/response.js";
import { bearerToken, requireUser, sendAuthError } from "./_lib/auth.js";
import { consumeAiQuota, quotaRefusal } from "./_lib/ai-quota.js";
import { ASSISTANT_NAME } from "../src/shared/lib/assistantName.js";
import { appSettings, assistantModel } from "./_lib/appSettings.js";

type AiParams = { model: string; maxTokens: number };
import { borrowerDb } from "./_v1/kernel.js";
import { homeOf } from "./_v1/home.js";
import { handleCors }                 from "./_lib/cors.js";
import { traffic } from "./_lib/api-traffic.js";
import { LOAN_RULE, LOAN_TOOL, runLoanTool } from "./_lib/loan-calculator.js";

export const config = { runtime: "nodejs" };

type ChatMessage = { role: "user" | "assistant"; content: string };
type ChatBody = {
  messages?:   ChatMessage[];
  userId?:     string;
  journeyCtx?: string;
};
type JourneyBody = {
  userId:  string;
  type:    string;
  answers: Record<string, unknown>;
};

// ── Shared: the caller's own profile, and the currency of their figures ──
// Asked as the caller, through the one door the database leaves open to this API (_v1/kernel.ts): row security
// returns only their own row.
async function fetchProfile(accessToken: string): Promise<Record<string, unknown> | null> {
  if (!accessToken) return null;
  try {
    const db = borrowerDb(accessToken);
    const [profile, home] = await Promise.all([db.from("client_profile_view").select("*").limit(1).maybeSingle(), homeOf(db)]);
    if (profile.error) throw new Error(profile.error.message);
    return profile.data ? { ...(profile.data as Record<string, unknown>), home_currency: home.currency } : null;
  } catch (e) {
    console.error(JSON.stringify({ level: "error", msg: "advisor_without_profile", error: (e as Error).message.slice(0, 200) }));
    return null;
  }
}

function fmtProfile(p: Record<string, unknown>): string {
  const fmt = (n: unknown) => n ? `${p.home_currency} ${Number(n).toLocaleString()}` : "not provided";
  return [
    `Name: ${p.full_name ?? "Unknown"}`,
    `Employment: ${p.employment_status ?? "not provided"}`,
    `Monthly income: ${p.income_amount ? `${p.income_currency} ${Number(p.income_amount).toLocaleString()} (about ${fmt(p.monthly_income)})` : fmt(p.monthly_income)}`,
    `Monthly expenses: ${fmt(p.monthly_expenses)}`,
    `Monthly loan payments: ${fmt(p.monthly_loan_payments)}`,
    `Monthly savings: ${fmt(p.monthly_savings)}`,
    `Total assets: ${fmt(p.total_assets)} (cash: ${fmt(p.cash_savings)}, deposits: ${fmt(p.fixed_deposits)}, investments: ${fmt(p.investments_value)}, property: ${fmt(p.property_value)})`,
    `Total liabilities: ${fmt(p.total_liabilities)} (mortgage: ${fmt(p.mortgage_balance)}, personal loans: ${fmt(p.personal_loan_balance)}, credit cards: ${fmt(p.credit_card_balance)})`,
    `Net worth: ${fmt(p.net_worth ?? p.total_net_worth)}`,
    `Debt-to-income ratio: ${p.debt_to_income_ratio != null ? `${p.debt_to_income_ratio}%` : "not calculated"}`,
    `Health score: ${p.health_score != null ? `${p.health_score}/100` : "not calculated"}`,
    `Bank readiness: ${p.affordability_score != null ? `${p.affordability_score}%` : "not calculated"}`,
    `KYC: ${p.kyc_status ?? "pending"} | Existing loans: ${p.has_existing_loans ? "Yes" : "No"}`,
  ].join("\n");
}

// Same rule as the offers screens (src/individual/requests/bids/lib/bidFacts.ts): facts, never a pick.
const NO_RECOMMENDATION = `
=== OFFERS: THE CLIENT CHOOSES ===
Never recommend an offer or a bank, and never call one the best, even when asked directly. When the \
client asks which offer to take, set out the facts side by side (rate, monthly payment, total interest, \
term, conditions, and what is missing, such as fees), ask what matters most to them, and leave the \
decision with them.`;

/** Rounds of calculator calls in one reply; each round can hold several. */
const MAX_CALCULATIONS = 3;

// ── Route 1: AI Coach ─────────────────────────────────────────
async function handleChat(body: ChatBody, apiKey: string, accessToken: string, res: any, ai: AiParams): Promise<void> {
  if (!body?.messages?.length) {
    return Response.error(res, "messages array required", 400, "INVALID_BODY");
  }

  // Cap to the recent window BEFORE the size check: persisted history can be
  // long, and only the last 20 messages are ever sent to the model.
  const messages = body.messages.slice(-20).map((m) => ({
    role:    (m.role === "assistant" ? "assistant" : "user") as "assistant" | "user",
    content: String(m.content ?? "").slice(0, 4_000),
  }));

  const totalChars = messages.reduce((s, m) => s + m.content.length, 0);
  if (totalChars > 20_000) return Response.error(res, "Conversation too large", 413, "PAYLOAD_TOO_LARGE");

  // Build system prompt
  const parts: string[] = [`\
You are ${ASSISTANT_NAME}, the Ficium AI — an intelligent personal financial coach for clients in Mauritius \
using the Ficium reverse-banking marketplace, where banks compete with bids for each \
client's financial request. You help users understand their finances, plan goals, compare \
products, and improve their eligibility. Be specific — use their real numbers. \
Keep responses under 200 words unless asked for detail. Tone: warm, direct, practical. \
Your reply is read on a phone: use short paragraphs, **bold** for key figures and simple bullet lists. \
No tables, headings, divider lines or emoji.`, NO_RECOMMENDATION];

  try {
    const mkt = await IntelligenceService.getSummary();
    if (mkt) parts.push(`\n${mkt}`);
  } catch { /* degrade */ }

  if (body.userId) {
    const p = await fetchProfile(accessToken);
    if (p) parts.push(`\n=== USER FINANCIAL PROFILE ===\n${fmtProfile(p)}\n=== END ===\nUse these exact numbers. Be personal and specific.`);
  }

  if (body.journeyCtx) parts.push(`\n=== JOURNEY CONTEXT ===\n${body.journeyCtx}\n=== END ===`);

  const anthropic  = new Anthropic({ apiKey, fetch: traffic.fetch("ai.advisor_out") });
  parts.push(LOAN_RULE);
  const turns: Anthropic.MessageParam[] = [...messages];
  const usage = { input_tokens: 0, output_tokens: 0 };
  let reply = "";
  for (let round = 0; round <= MAX_CALCULATIONS; round++) {
    const completion = await anthropic.messages.create({
      model: ai.model, max_tokens: ai.maxTokens,
      system: parts.join("\n"), messages: turns, tools: [LOAN_TOOL],
      // The last round must answer: one question never costs more than this many calls.
      ...(round === MAX_CALCULATIONS && { tool_choice: { type: "none" as const } }),
    });
    usage.input_tokens  += completion.usage.input_tokens;
    usage.output_tokens += completion.usage.output_tokens;
    if (completion.stop_reason !== "tool_use") {
      reply = completion.content.map((c) => c.type === "text" ? c.text : "").join("").trim();
      break;
    }
    turns.push({ role: "assistant", content: completion.content });
    turns.push({
      role: "user",
      content: completion.content.flatMap((c) => {
        if (c.type !== "tool_use") return [];
        const out = c.name === LOAN_TOOL.name ? runLoanTool(c.input) : { text: "Unknown tool.", isError: true };
        return [{ type: "tool_result" as const, tool_use_id: c.id, content: out.text, is_error: out.isError }];
      }),
    });
  }
  if (!reply) throw new Error("empty reply");   // the client says "try again" and does not count the message
  // Flat shape — client reads data.reply / data.usage directly (not nested under data.data)
  res.status(200).json({ reply, usage });
}

// ── Route 2: Journey affordability calculator ─────────────────
async function handleJourneyCalculate(body: JourneyBody, apiKey: string, accessToken: string, res: any, ai: AiParams): Promise<void> {
  const { userId, type, answers } = body;
  if (!userId || !type || !answers) return Response.error(res, "userId, type, answers required", 400, "INVALID_BODY");

  const p = await fetchProfile(accessToken);
  const profileCtx = p ? fmtProfile(p) : "Profile: not available.";

  const prompt = `You are a Mauritius financial analyst. Calculate precise affordability metrics.

User profile: ${profileCtx}

Journey type: ${type}
User answers: ${JSON.stringify(answers)}

Mauritius context: Mortgage 4.5-7% APR 25yr max 80% LTV. Vehicle 7-10% APR 7yr. Personal 8-14% APR 7yr.
Banks prefer DTI < 40%. Monthly repayments should not exceed 40% of net income.
Deposit typically 10-20% for mortgage/vehicle.

Return ONLY valid JSON (no markdown):
{"affordability":<0-100>,"eligibility":<0-100>,"monthlyRepayment":<number|null>,"depositGap":<number|null>,"fundingGap":<number|null>,"projectedValue":<number|null>,"summary":"<one sentence with real numbers>","actionPlan":["<step 1>","<step 2>","<step 3>"],"warnings":[]}`;

  const anthropic  = new Anthropic({ apiKey, fetch: traffic.fetch("ai.advisor_out") });
  const completion = await anthropic.messages.create({
    model: ai.model, max_tokens: 600,   // a fixed JSON shape: never needs more
    messages: [{ role: "user", content: prompt }],
  });

  const text  = completion.content.map((c) => c.type === "text" ? c.text : "").join("").trim();
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return Response.error(res, "Invalid AI response", 500, "AI_PARSE_ERROR");

  return Response.ok(res, JSON.parse(match[0]));
}

// ── Main handler ──────────────────────────────────────────────
export default async function handler(req: any, res: any): Promise<void> {
  if (handleCors(req, res)) return;
  if (req.method !== "POST") return Response.methodNotAllowed(res, ["POST"]);

  let authed;
  try { authed = await requireUser(req); }
  catch (e) { if (sendAuthError(res, e)) return; throw e; }

  // Never trust a client-supplied userId: the profile lookup below runs with
  // the service key, so it must be bound to the verified caller.
  const sent = (req.body as Record<string, unknown> | undefined) ?? {};
  // What comes with the messages goes to the model too, and is paid for.
  if (JSON.stringify([sent.journeyCtx ?? null, sent.answers ?? null]).length > 8_000) return Response.error(res, "Conversation too large", 413, "PAYLOAD_TOO_LARGE");
  const body = { ...sent, userId: authed.id };
  const accessToken = bearerToken(req) ?? "";

  const apiKey = Env.anthropicApiKey();
  if (!apiKey) return Response.error(res, "AI service not configured", 503, "NO_API_KEY");

  // Switched off in the app admin site: no AI call, no metering.
  const settings = await appSettings();
  if (!settings["app.fia_enabled"]) return Response.error(res, `${ASSISTANT_NAME} is switched off for now.`, 403, "ASSISTANT_DISABLED");

  // Count before calling Claude; refuse when today's cap is reached or the counter is down.
  const quota = await consumeAiQuota(authed.id, "chat", fetch, settings["app.ai_chat_daily_limit"]);
  if (!quota.allowed) { const q = quotaRefusal(quota); return Response.error(res, q.message, q.status, q.code); }

  const action = (req.query?.action as string) ?? "";
  // Model and reply length: app settings app.fia_model / app.fia_max_tokens.
  const ai: AiParams = { model: assistantModel(settings["app.fia_model"]), maxTokens: settings["app.fia_max_tokens"] };

  try {
    if (action === "journey-calculate") {
      return await handleJourneyCalculate(body as JourneyBody, apiKey, accessToken, res, ai);
    }
    return await handleChat(body as ChatBody, apiKey, accessToken, res, ai);
  } catch (e: unknown) {
    console.error("[chat] AI call failed:", e instanceof Error ? e.message : e);
    return Response.error(res, "AI temporarily unavailable. Try again shortly.", 503, "AI_ERROR");
  }
}
