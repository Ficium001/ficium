/**
 * api/_lib/appSettings.ts
 * ─────────────────────────────────────────────────────────────
 * Settings an admin changes in the app admin site (admin DB config.setting →
 * synced to admin.platform_config → public.app_settings_server()).
 *
 * Cached for a minute per server instance, so a change takes effect within a
 * minute without a deploy. If the settings can't be read, the defaults below
 * apply: they are the values the code used before these became settings, so
 * an outage never loosens anything.
 */

import { supabaseRpc } from "../_kyc/db.js";

export const SETTING_DEFAULTS = {
  "app.fia_enabled": true,
  "app.fia_free_messages": 3,
  "app.ai_chat_daily_limit": 60,
  "app.ai_market_daily_limit": 120,
  "security.app_idle_lock_minutes": 15,
  "security.app_background_grace_seconds": 60,
  "security.password_min_length": 10,
  "kyc.review_risk_score": 30,
  "kyc.spoof_reject_score": 40,
  "kyc.id_confidence_min": 70,
  "kyc.scan_limit_anon_per_hour": 10,
  "kyc.scan_limit_user_per_hour": 30,
  "kyc.signup_photo_retention_hours": 72,
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
type Values = { -readonly [K in SettingKey]: (typeof SETTING_DEFAULTS)[K] extends boolean ? boolean : number };

const TTL_MS = 60_000;
let cache: { at: number; values: Values } | null = null;
let inflight: Promise<Values> | null = null;

/** Merge what the DB returned over the defaults, keeping only well-typed values. */
export function mergeSettings(raw: unknown): Values {
  const out = { ...SETTING_DEFAULTS } as Values;
  if (!raw || typeof raw !== "object") return out;
  for (const key of Object.keys(SETTING_DEFAULTS) as SettingKey[]) {
    const v = (raw as Record<string, unknown>)[key];
    if (typeof v === typeof SETTING_DEFAULTS[key] && (typeof v !== "number" || Number.isFinite(v))) {
      (out as Record<string, unknown>)[key] = v;
    }
  }
  return out;
}

async function load(): Promise<Values> {
  const r = await supabaseRpc<Record<string, unknown>>("app_settings_server", {});
  if (!r.ok) {
    console.warn("[app-settings] using defaults: settings unavailable");
    return { ...SETTING_DEFAULTS } as Values;
  }
  return mergeSettings(r.data);
}

export async function appSettings(now = Date.now()): Promise<Values> {
  if (cache && now - cache.at < TTL_MS) return cache.values;
  inflight ??= load().finally(() => { inflight = null; });
  const values = await inflight;
  cache = { at: now, values };
  return values;
}

export async function setting<K extends SettingKey>(key: K): Promise<Values[K]> {
  return (await appSettings())[key];
}

/** Tests only. */
export function _resetSettingsCache(): void { cache = null; inflight = null; }
