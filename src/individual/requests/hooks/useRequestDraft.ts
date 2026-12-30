/**
 * @module requests/hooks/useRequestDraft
 * Keeps an unfinished request application safe:
 *  - saves it as a draft a moment after each change (so a crash, a lock or the
 *    app being closed loses nothing),
 *  - stops any in-app navigation away (back button, Android back, bottom nav)
 *    and lets the borrower keep going, save and leave, or delete it,
 *  - asks the browser to confirm a reload or tab close.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { deleteDraft, loadDraft, saveDraft, type RequestDraft, type SavedDraft } from "../api/draft";

const SAVE_DELAY_MS = 800;

export type DraftLoad =
  | { status: "loading" }
  /** Couldn't be read, so there may be one. Nothing may start until this is known: a new one would replace it. */
  | { status: "failed" }
  | { status: "none" }
  | { status: "found"; saved: SavedDraft };

export function useRequestDraft(snapshot: RequestDraft, inProgress: boolean) {
  const [load, setLoad] = useState<DraftLoad>({ status: "loading" });
  const [saveError, setSaveError] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSaved = useRef<string>("");
  const finished = useRef(false);       // submitted or deleted: never save again
  const json = JSON.stringify(snapshot);

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    loadDraft().then((saved) => {
      if (!live) return;
      if (saved) lastSaved.current = JSON.stringify(saved.draft);
      setLoad(saved ? { status: "found", saved } : { status: "none" });
    }, () => { if (live) setLoad({ status: "failed" }); });
    return () => { live = false; };
  }, [attempt]);
  const reload = useCallback(() => { setLoad({ status: "loading" }); setAttempt((n) => n + 1); }, []);

  const save = useCallback(async (): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (finished.current) return true;
    if (json === lastSaved.current) return true;
    const ok = await saveDraft(JSON.parse(json) as RequestDraft);
    if (ok) lastSaved.current = json;
    setSaveError(!ok);
    return ok;
  }, [json]);

  // Autosave, a moment after the last change.
  useEffect(() => {
    if (!inProgress || finished.current || json === lastSaved.current) return;
    timer.current = setTimeout(() => { void save(); }, SAVE_DELAY_MS);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [json, inProgress, save]);

  /** Delete the draft (start over, or the borrower threw it away). */
  const discard = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    lastSaved.current = "";
    await deleteDraft();
    setLoad({ status: "none" });
  }, []);

  /** The request was posted: the draft is done with. */
  const complete = useCallback(async () => {
    finished.current = true;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    await deleteDraft();
  }, []);

  /** After a resume: the restored state is what is saved. */
  const resumed = useCallback(() => setLoad({ status: "none" }), []);

  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    inProgress && !finished.current && currentLocation.pathname !== nextLocation.pathname);

  // Reload or close the tab (browser only; the native app has no such event).
  useEffect(() => {
    if (!inProgress) return;
    const warn = (e: BeforeUnloadEvent) => { void save(); e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [inProgress, save]);

  /** Leave choices for the dialog. */
  const leave = {
    open: blocker.state === "blocked",
    stay: () => { if (blocker.state === "blocked") blocker.reset(); },
    saveAndLeave: async () => {
      if (await save() && blocker.state === "blocked") { finished.current = true; blocker.proceed(); }
    },
    deleteAndLeave: async () => {
      finished.current = true;
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      await deleteDraft();
      if (blocker.state === "blocked") blocker.proceed();
    },
  };

  return { load, reload, saveError, discard, complete, resumed, leave };
}
