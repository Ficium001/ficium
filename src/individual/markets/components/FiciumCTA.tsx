import { Link } from "react-router-dom";
import { TrendingUp } from "lucide-react";

/** The banner at the bottom of Markets. Fixed text, so it never says anything about today's rates. */

export function FiciumCTA() {
  return (
    <div className="rounded-2xl overflow-hidden bg-hero">
      <div className="p-5">
        <div className="text-[10px] font-bold text-white/40 uppercase tracking-widest mb-2">
          Ficium Tip
        </div>
        <p className="text-[15px] font-semibold text-white leading-snug mb-4">
          Say what you need once. Banks answer with their offers, and you compare them side by side.
        </p>
        <Link
          to="/requests/new"
          className="inline-flex items-center gap-2 bg-ficium text-white text-[13px] font-bold px-5 py-2.5 rounded-xl no-underline hover:opacity-90 transition-opacity"
        >
          Post a Request
          <TrendingUp size={14} />
        </Link>
      </div>
    </div>
  );
}
