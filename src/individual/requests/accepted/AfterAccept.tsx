/**
 * @module requests/accepted/AfterAccept
 * From "I accept" to "the money arrived": the bank checks the file and says yes or no by a date.
 * Until it does, the client's other offers wait and the client can change their mind.
 */
import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Check } from "lucide-react";
import { Button, Card } from "@/shared/ui";
import type { Acceptance, AfterAcceptOutcome, Bid, RequestDetail } from "@/individual/requests/api/requests";
import { bidKind, bidRows, canStillAccept } from "@/individual/requests/bids/lib/bidFacts";
import { useAfterAccept } from "@/individual/requests/hooks/useRequests";
import { day } from "./day";

const REASONS: Record<string, string> = {
  repayments_too_high: "repayments too high for the income",
  information_unconfirmed: "it couldn't confirm the information",
  repayment_history: "repayment history",
  client_unreachable: "it couldn't reach you",
};

const H = ({ children }: { children: ReactNode }) => (
  <h2 className="font-display text-[24px] font-bold text-ink leading-tight">{children}</h2>
);
const quiet = "w-full min-h-11 text-[14px] font-semibold";

/** The bank said no: why, and what is left. Sits above the offers, which can be accepted again. */
export function RefusedNotice({ acceptance, left }: { acceptance: Acceptance; left: number }) {
  return (
    <div className="mb-5">
      <H>{acceptance.bid.institutionName} can't go ahead this time</H>
      <p className="text-[14px] text-muted mt-1.5 leading-relaxed">
        Its reason: <strong className="text-ink">{REASONS[acceptance.reason ?? ""] ?? "another reason"}</strong>. It no longer sees your details here.
        {left > 0 ? ` Each bank has its own rules, so ${left === 1 ? "the offer you still have" : "the offers you still have"} can end differently.` : ""}
      </p>
    </div>
  );
}

function Steps({ now, dueAt }: { now: number; dueAt: string }) {
  const steps = ["You accepted", `The bank answers by ${day(dueAt)}`, "You sign with the bank"];
  return (
    <ol className="space-y-3">
      {steps.map((label, i) => (
        <li key={label} aria-current={i === now ? "step" : undefined} className="flex items-center gap-3">
          <span aria-hidden className={["w-6 h-6 rounded-full grid place-items-center shrink-0 border-2",
            i < now ? "bg-success-strong border-success-strong text-white" : i === now ? "border-ficium" : "border-ink/15"].join(" ")}>
            {i < now && <Check size={14} strokeWidth={3} />}
            {i === now && <span className="w-2 h-2 rounded-full bg-ficium" />}
          </span>
          <span className={i <= now ? "text-[14px] font-semibold text-ink" : "text-[14px] text-muted"}>{label}</span>
        </li>
      ))}
    </ol>
  );
}

/** Asks once more before something the client can't take back. */
function Sure({ label, question, yes, busy, onYes }: { label: string; question: string; yes: string; busy: boolean; onYes: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className={`${quiet} text-danger-strong`} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div role="group" aria-label={label} className="rounded-2xl border border-ink/12 p-4">
      <p className="text-[14px] text-ink leading-relaxed mb-3">{question}</p>
      <div className="flex flex-col gap-2">
        <Button onClick={onYes} disabled={busy}>{busy ? "One moment…" : yes}</Button>
        <Button variant="secondary" onClick={() => setAsking(false)} disabled={busy}>Go back</Button>
      </div>
    </div>
  );
}

function MoneyQuestion({ acceptance, busy, say }: {
  acceptance: Acceptance; busy: boolean; say: (outcome: AfterAcceptOutcome, amount?: number) => void;
}) {
  const [different, setDifferent] = useState(false);
  const [typed, setTyped] = useState("");
  const amount = Number(typed.replace(/[^\d.]/g, ""));
  const choice = "w-full min-h-14 px-4 rounded-2xl border border-ink/10 bg-white text-left text-[15px] font-semibold text-ink disabled:opacity-50";
  return (
    <div className="space-y-4">
      <div>
        <H>Did the money arrive?</H>
        <p className="text-[14px] text-muted mt-1.5 leading-relaxed">
          {acceptance.money === "not_yet" ? `We told ${acceptance.bid.institutionName} it hasn't arrived. Tell us when it does.`
            : acceptance.money === "different" ? `We told ${acceptance.bid.institutionName} about the difference. Tell us when it is put right.`
              : `We ask so we know ${acceptance.bid.institutionName} kept its word.`}
        </p>
      </div>
      <div className="space-y-2">
        <button type="button" className={choice} disabled={busy} onClick={() => say("money_arrived")}>Yes, all of it</button>
        {acceptance.money !== "not_yet" && <button type="button" className={choice} disabled={busy} onClick={() => say("money_not_yet")}>Not yet</button>}
        {!different ? (
          <button type="button" className={choice} disabled={busy} onClick={() => setDifferent(true)}>A different amount</button>
        ) : (
          <form className="rounded-2xl border border-ink/10 bg-white p-4" onSubmit={(e) => { e.preventDefault(); if (amount > 0) say("money_different", amount); }}>
            <label htmlFor="got" className="block text-[13px] font-semibold text-ink mb-1.5">How much did you receive?</label>
            <input id="got" inputMode="decimal" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)}
              className="w-full h-12 px-4 rounded-xl border border-ink/15 text-[16px] mb-3" />
            <Button type="submit" fullWidth disabled={busy || !(amount > 0)}>Tell the bank</Button>
          </form>
        )}
      </div>
    </div>
  );
}

export function AfterAccept({ request, acceptance, held }: {
  request: RequestDetail;
  acceptance: Acceptance;
  /** The client's other offers. */
  held: Bid[];
}) {
  const [, setParams] = useSearchParams();
  const { mutate, isPending, data, isError } = useAfterAccept(request.id);
  const [opened] = useState(() => Date.now());
  const { bid, dueAt, answer, contactDays } = acceptance;
  const bank = bid.institutionName;
  const kind = bidKind(request.productType);
  const waiting = held.filter((b) => canStillAccept(b));
  const say = (outcome: AfterAcceptOutcome, amount?: number) => mutate({ outcome, amount });
  const error = isError ? "That didn't work. Check your connection and try again." : data && !data.ok ? data.error : null;
  const rows = bidRows([bid], kind, { amount: request.amount, termMonths: request.preferredTermMonths })
    .filter((r) => r.key !== "accept" && !r.cells[0].blank && r.cells[0].main);

  const message = <Button variant="secondary" onClick={() => setParams({ tab: "chat" }, { replace: true })}>Message {bank}</Button>;

  let body: ReactNode;
  if (answer === "confirmed" && acceptance.money === "arrived") {
    body = <div><H>All done</H><p className="text-[14px] text-muted mt-1.5">You told us the money from {bank} arrived.</p></div>;
  } else if (answer === "confirmed") {
    body = (
      <>
        {acceptance.askMoney && dueAt ? <MoneyQuestion acceptance={acceptance} busy={isPending} say={say} /> : (
          <div>
            <H>{bank} said yes</H>
            <p className="text-[14px] text-muted mt-1.5">
              It will contact you{contactDays ? ` within ${contactDays} business day${contactDays === 1 ? "" : "s"}` : ""} to arrange the signing.
            </p>
          </div>
        )}
        <Card>
          <h3 className="text-[16px] font-bold text-ink mb-1">Check this before you sign</h3>
          <dl className="divide-y divide-ink/6">
            {rows.map((r) => (
              <div key={r.key} className="flex items-baseline justify-between gap-4 py-2">
                <dt className="text-[13px] text-muted">{r.label}</dt>
                <dd className="text-[14px] font-semibold text-ink text-right tabular-nums">{r.cells[0].main}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[13px] text-muted mt-2 leading-relaxed">If the contract says anything else, don't sign it. Ask the bank first.</p>
        </Card>
        <div className="flex flex-col gap-2">
          {message}
          {dueAt && <Sure label="I didn't sign" busy={isPending} yes="I didn't sign" onYes={() => say("not_signed")}
            question={`${bank} will no longer see your details here, and your request opens again.`} />}
        </div>
      </>
    );
  } else {
    const late = !!dueAt && Date.parse(dueAt) < opened;
    body = (
      <>
        <div>
          <H>{late ? `${bank} hasn't answered yet` : `${bank} is checking your file`}</H>
          <p className="text-[14px] text-muted mt-1.5 leading-relaxed">
            {!dueAt ? "It will contact you about the next step."
              : late ? <>Its answer was due by {day(dueAt)}. You can wait, or change your mind{waiting.length ? " and take another offer" : ""}.</>
                : <>Its answer is due by <strong className="text-ink">{day(dueAt)}</strong>. It can still say no. We tell you as soon as it answers.</>}
          </p>
        </div>
        {dueAt && <Card><Steps now={1} dueAt={dueAt} /></Card>}
        {waiting.length > 0 && (
          <div>
            <h3 className="text-[16px] font-bold text-ink mb-2">On hold for you</h3>
            <ul className="space-y-2">
              {waiting.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 rounded-2xl border border-ink/8 bg-white px-4 py-3">
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold text-ink">{b.institutionName}</span>
                    <span className="block text-[13px] text-muted tabular-nums">{bidRows([b], kind, { amount: request.amount, termMonths: request.preferredTermMonths })[0]?.cells[0].main}</span>
                  </span>
                  {b.acceptBy && <span className="text-[13px] text-muted text-right shrink-0">Until <strong className="block text-ink">{day(b.acceptBy)}</strong></span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex flex-col gap-2">
          {message}
          {dueAt && <Sure label="I changed my mind" busy={isPending} yes="Leave this offer" onYes={() => say("withdrawn")}
            question={`${bank} will no longer see your details here, and you can't take this offer again.${waiting.length ? " Your other offers stay open." : ""}`} />}
        </div>
      </>
    );
  }

  return (
    <div className="space-y-5">
      {body}
      {error && <p role="alert" className="text-[13px] text-danger-strong">{error}</p>}
    </div>
  );
}
