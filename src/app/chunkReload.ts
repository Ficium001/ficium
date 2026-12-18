/**
 * @module app/chunkReload
 * After a deploy, a tab that is still open asks for page files from the build
 * it started with, and those are gone. Reloading picks up the new build. Allowed
 * once a minute (not once a session, so every deploy gets its reload) and never
 * in a loop.
 */
const KEY = "chunk_reload_at";
const MIN_GAP_MS = 60_000;

export function isChunkError(err: unknown): boolean {
  const e = err as { message?: string; name?: string } | null;
  const m = e?.message ?? "";
  return m.includes("Failed to fetch dynamically imported module")
    || m.includes("Importing a module script failed")
    || m.includes("error loading dynamically imported module")
    || e?.name === "ChunkLoadError";
}

/** Reloads the page unless it already did so in the last minute. True if it reloads. */
export function reloadForNewVersion(now = Date.now()): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (now - last < MIN_GAP_MS) return false;
    sessionStorage.setItem(KEY, String(now));
  } catch {
    return false;   // no storage: never risk a reload loop
  }
  window.location.reload();
  return true;
}
