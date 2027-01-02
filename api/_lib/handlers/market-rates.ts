/**
 * Today's market rate of every currency against the dollar, for countries where no bank quotes reach us.
 * Called by the database (integration.trigger_market_rates) until it has the day's figures. Nothing about a client is
 * sent: one plain request with no key. The source asks for a link where its rates show: components/RatesCredit.tsx.
 */
import { getServiceDb } from "../db.js";

const SOURCE = "https://open.er-api.com/v6/latest/USD";
const DAY = 86_400_000;

type Answer = { result?: unknown; base_code?: unknown; time_last_update_unix?: unknown; rates?: unknown };

/** The rates and their date, or why the answer can't be used. */
export function read(a: Answer, now = Date.now()): { rates: Record<string, number>; at: string } | string {
  if (a?.result !== "success" || a.base_code !== "USD" || !a.rates || typeof a.rates !== "object") return "not a list of rates for one dollar";
  const at = Number(a.time_last_update_unix) * 1000;
  if (!(at > now - 5 * DAY && at < now + DAY / 24)) return "not today's rates";
  const rates = Object.fromEntries(Object.entries(a.rates).filter(([k, v]) => /^[A-Z]{3}$/.test(k) && typeof v === "number" && Number.isFinite(v) && v > 0));
  if (rates.USD !== 1 || Object.keys(rates).length < 100) return "too few currencies";
  return { rates, at: new Date(at).toISOString() };
}

export async function handle(_body: unknown, res: any): Promise<void> {
  const failed = (why: string) => {
    console.error(JSON.stringify({ level: "error", msg: "market_rates_not_read", why }));
    return res.status(502).json({ ok: false, error: why });   // yesterday's stay, for a week at most; asked again in an hour
  };
  let answer: Answer;
  try {
    const r = await fetch(SOURCE, { signal: AbortSignal.timeout(10_000), redirect: "error" });
    if (!r.ok) return failed(`the source answered ${r.status}`);
    answer = await r.json() as Answer;
  } catch (e) { return failed(e instanceof Error ? e.name : "no answer"); }
  const got = read(answer);
  if (typeof got === "string") return failed(got);
  const { data, error } = await (getServiceDb() as any).rpc("save_market_rates", { p_rates: got.rates, p_quoted_at: got.at });
  if (error) throw new Error(`save_market_rates: ${error.message}`);
  const doubted = (data ?? []) as string[];
  if (doubted.length) console.warn(JSON.stringify({ level: "warn", msg: "market_rates_in_doubt", currencies: doubted }));
  return res.status(200).json({ ok: true, currencies: Object.keys(got.rates).length, doubted });
}
