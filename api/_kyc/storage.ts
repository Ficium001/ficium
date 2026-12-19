/**
 * api/_kyc/storage.ts
 * ─────────────────────────────────────────────────────────────
 * Service-role Supabase Storage calls for KYC: staging the signup-time NIC
 * photo, claiming it into the borrower's folder, and copying KYC documents into
 * the vault. Every call reports failure (false/null) instead of throwing.
 */

import { Env } from "../_lib/env.js";

function creds(): { url: string; key: string } | null {
  const url = Env.supabaseUrl();
  const key = Env.supabaseServiceKey();
  return url && key ? { url, key } : null;
}

async function call(path: string, init: RequestInit): Promise<Response | null> {
  const c = creds();
  if (!c) return null;
  try {
    return await fetch(`${c.url}/storage/v1/${path}`, {
      ...init,
      headers: { apikey: c.key, Authorization: `Bearer ${c.key}`, ...(init.headers ?? {}) },
    });
  } catch (e) {
    console.error("[kyc-storage]", path.split("/")[0], e instanceof Error ? e.message : e);
    return null;
  }
}

const enc = (key: string) => key.split("/").map(encodeURIComponent).join("/");

export async function putObject(bucket: string, key: string, bytes: Buffer, contentType: string): Promise<boolean> {
  const r = await call(`object/${bucket}/${enc(key)}`, {
    method: "POST",
    headers: { "Content-Type": contentType, "x-upsert": "false" },
    body: new Uint8Array(bytes),
  });
  if (r && !r.ok) console.error("[kyc-storage] put failed", r.status, (await r.text()).slice(0, 200));
  return !!r?.ok;
}

/** Copy inside Storage (the bytes never pass through this server). */
export async function copyObject(fromBucket: string, fromKey: string, toBucket: string, toKey: string): Promise<boolean> {
  const r = await call("object/copy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bucketId: fromBucket, sourceKey: fromKey, destinationBucket: toBucket, destinationKey: toKey }),
  });
  if (r && !r.ok) console.error("[kyc-storage] copy failed", r.status, (await r.text()).slice(0, 200));
  return !!r?.ok;
}

export async function removeObjects(bucket: string, keys: string[]): Promise<boolean> {
  if (keys.length === 0) return true;
  const r = await call(`object/${bucket}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: keys }),
  });
  return !!r?.ok;
}

export type ListedObject = { name: string; created_at: string | null };

/** Objects directly under `prefix` (a folder, no trailing slash), oldest first. */
export async function listObjects(bucket: string, prefix: string, search = "", limit = 100): Promise<ListedObject[] | null> {
  const r = await call(`object/list/${bucket}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefix, search, limit, offset: 0, sortBy: { column: "created_at", order: "asc" } }),
  });
  if (!r?.ok) return null;
  const rows = (await r.json()) as { name: string; created_at?: string | null; id?: string | null }[];
  return rows.filter((o) => o.id !== null).map((o) => ({ name: o.name, created_at: o.created_at ?? null }));
}
