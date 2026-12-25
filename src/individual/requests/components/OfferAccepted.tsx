/**
 * @module requests/components/OfferAccepted
 * Shown once a bank has confirmed the client's acceptance: who the bank is and how to reach it.
 * `reveal` is null when the bank's details couldn't be read; the acceptance still stands.
 */
import { CheckCircle, Mail, Phone, User } from "lucide-react";
import type { Phase2Reveal } from "@/individual/requests/api/requests";
import { day } from "@/individual/requests/accepted/day";
import type { BidKind } from "@/individual/requests/bids/lib/bidFacts";

type Props = { bankName: string; reveal: Phase2Reveal | null; kind: BidKind;
  /** When the bank must say yes or no; null when it gives no answer through Ficium. */
  answerBy?: string | null; onClose: () => void };

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export default function OfferAccepted({ bankName, reveal, kind, answerBy, onClose }: Props) {
  const borrowing = kind === "loan" || kind === "credit_line";
  const days = reveal?.contact_within_business_days;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="offer-accepted-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 backdrop-blur-xs p-4">
      <div className="w-full max-w-md bg-white rounded-hero shadow-2xl max-h-full overflow-y-auto">

        {/* Header */}
        <div className="relative px-6 pt-8 pb-6 text-center"
          style={{ background: "linear-gradient(135deg, var(--color-night-2) 0%, var(--color-brand-1) 60%, var(--color-brand-3) 100%)" }}>
          <div className="w-14 h-14 rounded-2xl bg-white/20 grid place-items-center mx-auto mb-4">
            <CheckCircle size={28} className="text-white" />
          </div>
          <h2 id="offer-accepted-title" className="font-display text-[22px] font-extrabold text-white leading-tight">
            Offer accepted
          </h2>
          <p className="text-[13px] text-white/70 mt-1.5">
            Your identity has been securely shared with {bankName}
          </p>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">

          {/* Institution */}
          <div className="bg-paper rounded-2xl px-4 py-4">
            <div className="text-[10px] font-bold text-muted uppercase tracking-widest mb-2">
              {answerBy ? "Checking your file" : borrowing ? "Your new lender" : "Your new provider"}
            </div>
            <div className="font-display text-[18px] font-bold text-ink">
              {upperFirst(bankName)}
            </div>
            {reveal?.legal_name && reveal.legal_name !== bankName && (
              <div className="text-[12px] text-muted mt-0.5">{reveal.legal_name}</div>
            )}
          </div>

          {/* Contact details */}
          {reveal && (reveal.contact_person || reveal.contact_email || reveal.contact_phone) && (
            <div className="bg-paper rounded-2xl px-4 py-4 space-y-3">
              <div className="text-[10px] font-bold text-muted uppercase tracking-widest">
                Your relationship contact
              </div>
              {reveal.contact_person && (
                <div className="flex items-center gap-3">
                  <User size={14} className="text-ficium shrink-0" />
                  <span className="text-[14px] font-semibold text-ink">{reveal.contact_person}</span>
                </div>
              )}
              {reveal.contact_email && (
                <a href={`mailto:${reveal.contact_email}`}
                  className="flex items-center gap-3 group">
                  <Mail size={14} className="text-ficium shrink-0" />
                  <span className="text-[13px] text-ficium group-hover:underline">{reveal.contact_email}</span>
                </a>
              )}
              {reveal.contact_phone && (
                <a href={`tel:${reveal.contact_phone}`}
                  className="flex items-center gap-3 group">
                  <Phone size={14} className="text-ficium shrink-0" />
                  <span className="text-[13px] text-ficium group-hover:underline">{reveal.contact_phone}</span>
                </a>
              )}
            </div>
          )}

          {/* What happens next */}
          <div className="bg-ficium/4 border border-ficium/10 rounded-2xl px-4 py-3">
            <div className="text-[12px] text-ink/70 leading-relaxed">
              {answerBy && <>It can still say no. Its answer is due by <strong className="text-ink">{day(answerBy)}</strong>. After a yes, </>}
              <strong className="text-ink">{upperFirst(bankName)}</strong> will contact
              you {days ? <>within <strong className="text-ink">{days} business day{days === 1 ? "" : "s"}</strong> </> : null}to begin
              {borrowing ? " the loan processing" : " the next steps"}. Please have your documents ready.
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-full py-4 rounded-2xl text-[15px] font-bold text-white transition-opacity hover:opacity-90"
            style={{ background: "linear-gradient(135deg,var(--color-brand-1),var(--color-brand-3))" }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
