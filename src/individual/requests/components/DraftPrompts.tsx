/**
 * @module requests/components/DraftPrompts
 * The two prompts around an unfinished request application: leaving it, and
 * coming back to it.
 */
import { useState } from "react";
import { createPortal } from "react-dom";
import { FileClock, Trash2 } from "lucide-react";
import { Button } from "@/shared/ui";

export function LeaveApplicationDialog({ saveError, onStay, onSave, onDelete }: {
  saveError: boolean;
  onStay: () => void;
  onSave: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<null | "save" | "delete">(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const run = (k: "save" | "delete", f: () => Promise<void>) => async () => {
    setBusy(k);
    try { await f(); } finally { setBusy(null); }
  };

  // Rendered on <body>, above the bottom bar, and centred on every screen size.
  return createPortal(
    <div className="fixed inset-0 z-[60] bg-ink/50 flex items-center justify-center p-5" onClick={busy ? undefined : onStay}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="leave-title" aria-describedby="leave-body"
           className="w-full max-w-sm max-h-[calc(100dvh-2.5rem)] overflow-y-auto bg-white rounded-2xl p-5 shadow-xl"
           onClick={(e) => e.stopPropagation()}>
        <h2 id="leave-title" className="font-display text-[18px] font-bold text-ink">Leave your application?</h2>
        {confirmDelete ? (
          <p id="leave-body" className="text-[13px] text-muted mt-1.5">
            Your answers will be deleted and you will start again next time. This can't be undone.
          </p>
        ) : (
          <p id="leave-body" className="text-[13px] text-muted mt-1.5">
            It isn't posted yet. Save it to finish later from <span className="font-semibold text-ink">New request</span>, or delete it.
          </p>
        )}
        {saveError && !confirmDelete && (
          <p role="alert" className="text-[12px] text-danger-strong mt-2">
            We couldn't save it. Check your connection and try again.
          </p>
        )}
        <div className="flex flex-col gap-2 mt-4">
          {confirmDelete ? (
            <>
              <Button onClick={run("delete", onDelete)} disabled={busy !== null} className="bg-danger-strong hover:bg-danger-strong">
                {busy === "delete" ? "Deleting…" : "Yes, delete it"}
              </Button>
              <Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={busy !== null}>Back</Button>
            </>
          ) : (
            <>
              <Button onClick={onStay} disabled={busy !== null} autoFocus>Keep going</Button>
              <Button variant="secondary" onClick={run("save", onSave)} disabled={busy !== null}>
                {busy === "save" ? "Saving…" : "Save and leave"}
              </Button>
              <button type="button" onClick={() => setConfirmDelete(true)} disabled={busy !== null}
                      className="inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold text-danger-strong py-2">
                <Trash2 size={14} /> Delete application
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ResumeDraftCard({ summary, updatedAt, onResume, onStartOver }: {
  summary: string;
  updatedAt: string;
  onResume: () => void;
  onStartOver: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div role="region" aria-labelledby="draft-title" className="bg-white border border-ficium/25 rounded-2xl p-5">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-ficium/10 grid place-items-center shrink-0">
          <FileClock size={18} className="text-ficium" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 id="draft-title" className="font-display text-[15px] font-bold text-ink">You have an unfinished application</h2>
          <p className="text-[13px] text-muted mt-0.5">{summary}</p>
          <p className="text-[12px] text-muted/70 mt-0.5">Saved {savedAgo(updatedAt)}</p>
        </div>
      </div>
      <div className="flex gap-2 mt-4">
        <Button onClick={onResume} disabled={busy} className="flex-1">Continue</Button>
        <Button variant="secondary" disabled={busy} className="flex-1"
                onClick={async () => { setBusy(true); try { await onStartOver(); } finally { setBusy(false); } }}>
          {busy ? "Deleting…" : "Start a new one"}
        </Button>
      </div>
    </div>
  );
}

export function savedAgo(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
