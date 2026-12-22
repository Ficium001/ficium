/**
 * @module shared/settings/appSettings
 * The few app settings the borrower app shows or enforces on screen, set in
 * the app admin site (public.app_settings()). Read once per launch and kept
 * for 10 minutes; the defaults are the values the app used before these were
 * settings, so if they can't be read nothing gets looser.
 *
 * The server enforces its own copies (api/_lib/appSettings.ts); these only
 * shape the screen.
 */
import { useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/shared/lib/supabase";

export const APP_SETTING_DEFAULTS = {
  "app.fia_enabled": true,
  "app.fia_free_messages": 3,
  "security.app_idle_lock_minutes": 15,
  "security.app_background_grace_seconds": 60,
  "security.password_min_length": 10,
  // Upload limits, in MB. The storage buckets enforce the same numbers.
  "kyc.upload_max_mb": 5,
  "app.vault_upload_max_mb": 10,
  // When providers see each identifying item: "accepted", "bid" or "posted" (shared/lib/clientInfo.ts).
  "client_info.full_name": "bid",
  "client_info.phone": "bid",
  "client_info.email": "bid",
  "client_info.address": "bid",
  "client_info.date_of_birth": "bid",
  "client_info.document_number": "bid",
  "kyc.countries": [
    "Mauritius", "Réunion", "Madagascar", "Seychelles", "Comoros",
    "India", "South Africa", "France", "United Kingdom",
    "United States", "Canada", "China", "Other",
  ] as string[],
};

export type AppSettings = typeof APP_SETTING_DEFAULTS;

/** Merge what the server returned over the defaults, keeping only well-typed values. */
export function mergeAppSettings(raw: unknown): AppSettings {
  const out: AppSettings = { ...APP_SETTING_DEFAULTS, "kyc.countries": [...APP_SETTING_DEFAULTS["kyc.countries"]] };
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  for (const key of Object.keys(APP_SETTING_DEFAULTS) as (keyof AppSettings)[]) {
    const v = r[key];
    const d = APP_SETTING_DEFAULTS[key];
    if (Array.isArray(d)) {
      if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && x.length > 0 && x.length <= 80)) {
        (out as Record<string, unknown>)[key] = v;
      }
    } else if (typeof v === typeof d && (typeof v !== "number" || Number.isFinite(v))) {
      (out as Record<string, unknown>)[key] = v;
    }
  }
  return out;
}

let current: AppSettings = APP_SETTING_DEFAULTS;
let pending: Promise<AppSettings> | null = null;
const listeners = new Set<() => void>();

/** Read once, then again at most every 10 minutes. Never throws. */
export function fetchAppSettings(): Promise<AppSettings> {
  pending ??= (async () => {
    try {
      const { data, error } = await supabase.rpc("app_settings");
      current = mergeAppSettings(error ? null : data);
    } catch {
      current = mergeAppSettings(null);
    } finally {
      setTimeout(() => { pending = null; }, 10 * 60_000);
    }
    listeners.forEach((l) => l());
    return current;
  })();
  return pending;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The settings as last read, for code outside React. */
export function appSettingsNow(): AppSettings { return current; }

/** null if the file fits, else a sentence saying the limit. */
export function tooBig(file: { size: number }, maxMb: number): string | null {
  return file.size > maxMb * 1024 * 1024 ? `Files must be ${maxMb} MB or less.` : null;
}

/** The current settings; the defaults until the first read finishes. */
export function useAppSettings(): AppSettings {
  const value = useSyncExternalStore(subscribe, () => current, () => current);
  useEffect(() => { void fetchAppSettings(); }, []);
  return value;
}
