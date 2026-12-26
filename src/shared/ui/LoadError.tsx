/**
 * What a screen shows when its data couldn't be loaded. Never show an empty state instead: "No requests yet"
 * reads as lost data to someone who has two.
 *
 *   <LoadError what="Your requests" of={[requests]} />
 *
 * Shows nothing while every query in `of` has data or is still loading. "Try again" loads the ones that failed.
 */
import { cantLoad, type Loading } from "@/shared/lib/loadState";

export function LoadError({ what, of, className = "" }: { what: string; of: Loading[]; className?: string }) {
  const failed = of.filter(cantLoad);
  if (failed.length === 0) return null;
  return (
    <div role="alert" className={`bg-white border border-line rounded-2xl p-5 text-center ${className}`}>
      <p className="text-[14px] font-semibold text-ink">{what} couldn’t load.</p>
      <p className="text-[13px] text-muted mt-1">Check your connection and try again.</p>
      <button type="button" onClick={() => failed.forEach((q) => void q.refetch())}
        className="mt-3 min-h-11 px-4 rounded-xl border border-line text-[14px] font-semibold text-ink">
        Try again
      </button>
    </div>
  );
}
