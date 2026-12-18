/**
 * @module requests/components/DraftBanner
 * "You have an unfinished application", on Home and Requests, so a draft saved
 * with "Save and leave" is easy to find again.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowRight, FileClock } from "lucide-react";
import { loadDraft } from "../api/draft";
import { savedAgo } from "./DraftPrompts";

export function DraftBanner({ className = "" }: { className?: string }) {
  const { data } = useQuery({ queryKey: ["request-draft"], queryFn: loadDraft, staleTime: 0 });
  if (!data) return null;
  return (
    <Link to="/requests/new?resume=1"
          className={`flex items-center gap-3 bg-white border border-ficium/25 rounded-2xl px-4 py-3.5 no-underline hover:border-ficium/50 hover:shadow-md transition-all ${className}`}>
      <div className="w-10 h-10 rounded-xl bg-ficium/10 grid place-items-center shrink-0">
        <FileClock size={18} className="text-ficium" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="font-display text-[14px] font-bold text-ink">Unfinished application</div>
        <div className="text-[12px] text-muted truncate">
          {data.draft.summary ?? "Your request"} · saved {savedAgo(data.updatedAt)}
        </div>
      </div>
      <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-ficium shrink-0">
        Continue <ArrowRight size={14} />
      </span>
    </Link>
  );
}
