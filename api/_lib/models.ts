/**
 * The AI models we call, in one place. Each is retired in time, with 60 days' notice by email, and a call to a
 * retired model fails. Dates: https://platform.claude.com/docs/en/about-claude/model-deprecations
 *
 * Fixie's model is an app setting instead (app.fia_model, see appSettings.ts). The market-refresh function
 * (supabase/functions/market-refresh) runs elsewhere and names its own: change it there too.
 */
export const MODELS = {
  /** Reads ID cards and vault documents, and looks for tampering. Not retired before 17 February 2027. */
  documents: "claude-sonnet-4-6",
  /** Short answers about the market. May be retired any time from 15 October 2026. */
  market: "claude-haiku-4-5-20251001",
} as const;
