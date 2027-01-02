// =============================================================
// Ficium — New Request Wizard v3
// One question at a time, full-screen step per field
// =============================================================
import { useState, useEffect, useRef, useMemo } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft, ArrowRight, Lock, CheckCircle2,
  Loader2, AlertCircle, CalendarDays, Sparkles, UserCheck,
} from "lucide-react";
import { useProfile } from "../../dashboard/hooks/useDashboard";
import { createRequest, createMultiProductRequest, type ProductType, type AllocationMode } from "../api/requests";
import { createInvitation } from "@/individual/couple/api/couple";
import { Users } from "lucide-react";
import { BottomNav, LoadError } from "../../../shared/ui";
import { cantLoad } from "@/shared/lib/loadState";
import WhoCanSee from "@/individual/requests/banks/WhoCanSee";
import { isTooFew, useBankChoices } from "@/individual/requests/banks/banks";
import NamedBidderConsent from "../components/NamedBidderConsent";
import SharingNotice from "../components/SharingNotice";
import { clientItems, itemWords } from "@/shared/lib/clientInfo";
import { useAppSettings } from "@/shared/settings/appSettings";
import { IncomeStep } from "../income/IncomeStep";
import { WhatBanksSee } from "../income/WhatBanksSee";
import { exampleRate, needsIncome, useIncome, useSeen, type Ask } from "../income/income";
import { FinancingSplit } from "../components/FinancingSplit";
import { splitProblem, type Split } from "../lib/financingSplit";
import {
  currenciesFor, currenciesPaidIn, currencyOf, exchangeNote, inCurrency, limitsIn, moved, movedSplit, payCurrencies, rateOf, type Rates,
} from "../lib/currency";
import { askedTerm, TERM_KEY, termsOffered } from "../lib/askedTerm";
import type { Start } from "../lib/start";
import { AmountField, CurrencySelect } from "../components/AmountField";
import { PaidIn } from "../components/PaidIn";
import { RatesCredit } from "@/shared/components/RatesCredit";
import { formatAmount } from "@/shared/lib/format";
import { LeaveApplicationDialog, ResumeDraftCard } from "../components/DraftPrompts";
import { useRequestDraft } from "../hooks/useRequestDraft";
import { DRAFT_VERSION, type RequestDraft } from "../api/draft";
import { COLORS } from "../catalog/colors";
import type { CatalogProduct, CatalogQuestion } from "../catalog/types";
import { PRODUCT_ICONS } from "../catalog/icons";
import { offered, productForLink, useCatalog } from "../catalog/useCatalog";
import { homeCurrency, locale } from "@/shared/settings/home";

/* ─── Product catalogue ─────────────────────────────────────
   Products, their limits and questions, and the quiz come from the catalogue
   set in the admin site (Setup > Products), with a built-in copy as fallback.
   See requests/catalog. */
type Product = Omit<CatalogProduct, "icon" | "color"> & {
  /** The product type banks receive (several products may share one). */
  type: ProductType;
  icon: React.ElementType; iconName: string;
  color: string; iconBg: string;
};
type Question = CatalogQuestion;
type RiskBucket = string;

function toProduct(p: CatalogProduct): Product {
  const c = COLORS[p.color];
  return { ...p, type: p.productType as ProductType, iconName: p.icon, icon: PRODUCT_ICONS[p.icon], color: c.color, iconBg: c.iconBg };
}

/** The price field's name follows what the money is for. */
function costLabelFor(q: Question, answers: Record<string, string>): string {
  const by = q.costLabels;
  return (by && by.labels[answers[by.key] ?? ""]) || q.costLabel || "Price";
}

/** The question as it applies now: a conditional price split falls back to a plain amount. */
function resolveQuestion(q: Question, answers: Record<string, string>): Question {
  if (q.type === "financing" && q.financeWhen && !q.financeWhen.values.includes(answers[q.financeWhen.key] ?? "")) {
    return { key: "__amount", type: "amount", question: q.fallbackQuestion || "How much do you need?", subtext: "Amount in MUR" };
  }
  return q;
}

/** Answers that still apply: drops a price and contribution left over from a purpose the borrower changed. */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

function activeAnswers(p: Product, answers: Record<string, string>): Record<string, string> {
  const out = { ...answers };
  for (const q of p.questions) {
    if (q.type === "financing" && q.costKey && resolveQuestion(q, answers).type !== "financing") {
      delete out[q.costKey];
      delete out["deposit_amount"];
    }
  }
  return out;
}

/** The price, what is financed and the client's part, once there is a price. */
function splitOf(q: Question, answers: Record<string, string>): Split | null {
  const cost = q.type === "financing" && q.costKey ? answers[q.costKey] : undefined;
  return cost ? { cost: Number(cost), financing: Number(answers["__amount"] || 0), contribution: Number(answers["deposit_amount"] || 0) } : null;
}
const splitAnswers = (q: Question, s: Split): Record<string, string> =>
  ({ [q.costKey!]: String(s.cost), __amount: String(s.financing), deposit_amount: String(s.contribution) });

const isAmount = (q: Question) => q.type === "amount" || q.type === "financing";

/** The same request in another currency: about the same money, inside the limits. */
function inOther(p: Product, answers: Record<string, string>, from: string, to: string, fx?: Rates): Record<string, string> {
  if (from === to) return { ...answers, __currency: to };
  const q = p.questions.map(x => resolveQuestion(x, answers)).find(isAmount);
  const split = q ? splitOf(q, answers) : null;
  if (q && split) return { ...answers, ...splitAnswers(q, movedSplit(split, from, to, p, fx)), __currency: to };
  return { ...answers, __currency: to, ...(answers["__amount"] && { __amount: String(moved(Number(answers["__amount"]), from, to, p, fx)) }) };
}

/** Without an amount: the currency it was in can no longer be chosen, and the number alone would be read as another one. */
function withoutAmount(p: Product, answers: Record<string, string>): Record<string, string> {
  const gone = new Set(["__amount", "__currency", "deposit_amount", ...p.questions.flatMap(q => (q.costKey ? [q.costKey] : []))]);
  return Object.fromEntries(Object.entries(answers).filter(([k]) => !gone.has(k)));
}

/* ─── Helpers ────────────────────────────────────────────── */
function fmtHome(n: number) {
  return `${homeCurrency()} ${new Intl.NumberFormat(locale()).format(n)}`;
}

function buildPurpose(answers: Record<string, string>): string {
  return Object.entries(answers)
    .filter(([k, v]) => v && !k.startsWith("__"))
    .map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`)
    .join(" | ");
}

/* ─── Single question screen ─────────────────────────────── */
function QuestionScreen({
  question: rawQuestion, product, answers, onAnswer, onAdvance, onBack, onSkip,
  questionNum, totalQuestions, currency, currencies, onCurrency, fx, below,
}: {
  question:        Question;
  product:         Product;
  answers:         Record<string, string>;
  onAnswer:        (key: string, value: string) => void;
  onAdvance:       () => void;
  onBack:          () => void;
  onSkip?:         () => void;
  questionNum:     number;
  totalQuestions:  number;
  currency:        string;
  /** Those this client can choose. */
  currencies:      string[];
  onCurrency:      (to: string) => void;
  fx?:             Rates;
  /** Under the amount: the currency of their pay, and what an exchange rate can do. */
  below?:          React.ReactNode;
}) {
  const question = resolveQuestion(rawQuestion, answers);
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const currentVal = answers[question.key] ?? "";
  const [localVal, setLocalVal] = useState(currentVal);

  useEffect(() => {
    setLocalVal(answers[question.key] ?? "");
    setTimeout(() => (inputRef.current as HTMLElement | null)?.focus(), 100);
  }, [question.key, answers]);

  // For amount/term: read from __amount/__term special keys
  const range = limitsIn(product, currency, fx);
  const amountVal = Number(answers["__amount"] || range.defaultAmount);
  const termVal   = Number(answers["__term"]   || product.defaultTerm);

  // Price / financing / own contribution, for asset finance.
  const limits = { minFinancing: range.minAmount, maxFinancing: range.maxAmount };
  const split = splitOf(question, answers);
  const splitError = question.type === "financing" ? splitProblem(split, limits, (n) => formatAmount(n, currency)) : null;
  // A loan's other figures, such as a turnover, are in rupees whatever it is asked in.
  const worded = (t: string) => (needsIncome(product.type) && !isAmount(question) ? t : inCurrency(t, currency));

  // Many short answers, such as lengths of time, are quicker to pick side by side.
  const options = question.key === TERM_KEY ? termsOffered(product, question.options ?? [], answers) : question.options ?? [];
  const grid = options.length >= 6 && options.every(o => o.length <= 10);

  const choicesDone = question.type === "choices" && (question.groups ?? []).every(g => !!answers[g.key]);

  const canContinue = question.type === "financing" ? splitError === null
    : question.type === "choices" ? choicesDone
    : question.required === false
    ? true
    : question.type === "amount" ? amountVal > 0
    : question.type === "term"   ? termVal > 0
    : !!localVal.trim();

  const handleContinue = () => {
    if (question.type === "financing") onAnswer("__currency", currency);
    if (question.type === "financing" || question.type === "choices") { onAdvance(); return; }
    if (question.type === "amount") { onAnswer("__currency", currency); onAnswer("__amount", String(amountVal)); onAdvance(); return; }
    if (question.type === "term")   { onAnswer("__term",   String(termVal));   onAdvance(); return; }
    onAnswer(question.key, localVal);
    onAdvance();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && canContinue && question.type !== "text") handleContinue();
  };

  const pct = Math.round((questionNum / totalQuestions) * 100);
  const namePrivate = !clientItems(useAppSettings()).posted.includes("full_name");

  return (
    <div className="flex flex-col min-h-[60vh]">
      {/* Progress */}
      <div className="mb-8">
        <div className="flex items-center justify-between text-[11px] text-muted mb-2">
          <span>{questionNum} of {totalQuestions}</span>
          <span>{pct}%</span>
        </div>
        <div className="h-1 bg-ink/[0.07] rounded-full overflow-hidden">
          <div className="h-full bg-ficium rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {/* Question */}
      <h2 className="font-display text-[22px] sm:text-[26px] font-bold text-ink mb-2 leading-tight">
        {worded(question.question)}
      </h2>
      {question.subtext && (
        // The catalogue's wording may promise "not your name": true only while the name is not shown on posting.
        <p className="text-[13px] text-muted mb-6">{worded(namePrivate ? question.subtext : question.subtext.replace(/\s*[—,-]\s*not your name/i, ""))}</p>
      )}
      {!question.subtext && <div className="mb-6" />}

      {/* Input */}
      <div className="flex-1">

        {question.type === "amount" && (
          <AmountField value={amountVal} currency={currency} currencies={currencies} min={range.minAmount} max={range.maxAmount}
            onAmount={(n) => { onAnswer("__currency", currency); onAnswer("__amount", String(n)); }}
            onCurrency={onCurrency} />
        )}

        {question.type === "choices" && (
          <div className="space-y-6">
            {question.groups?.map(g => (
              <div key={g.key} role="radiogroup" aria-label={g.label}>
                <div className="text-[13px] font-semibold text-ink mb-2">{g.label}</div>
                <div className="grid grid-cols-2 gap-2">
                  {g.options.map(opt => {
                    const on = answers[g.key] === opt;
                    return (
                      <button key={opt} type="button" role="radio" aria-checked={on}
                        onClick={() => onAnswer(g.key, opt)}
                        className={[
                          "px-4 py-3.5 rounded-2xl border text-[14px] font-medium text-left transition-all",
                          on ? "border-ficium bg-ficium/5 text-ficium font-semibold" : "border-ink/10 bg-white text-ink hover:border-ink/30",
                        ].join(" ")}>
                        {opt}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {question.type === "financing" && question.costKey && (
          <>
            <div className="mb-5 -mt-4">{below}</div>
            {currencies.length > 1 && (
              <div className="mb-5 flex items-center justify-between gap-3">
                <span className="text-[14px] text-ink">Currency</span>
                <CurrencySelect value={currency} currencies={currencies} onChange={onCurrency} />
              </div>
            )}
            <FinancingSplit costLabel={costLabelFor(question, answers)} split={split} limits={limits} currency={currency}
              wanted={Number(answers["__amount"]) || undefined}
              typicalMaxPct={product.typicalMaxFinancedPct}
              onChange={(s) => { for (const [k, v] of Object.entries({ ...splitAnswers(question, s), __currency: currency })) onAnswer(k, v); }} />
            {split && splitError && <p role="alert" className="text-[12px] text-danger-strong mt-3">{splitError}</p>}
          </>
        )}

        {question.type === "amount" && below}

        {/* Term slider */}
        {question.type === "term" && (
          <div className="space-y-4">
            <div className="text-[32px] font-display font-extrabold text-ficium">
              {termVal >= 12
                ? `${Math.floor(termVal / 12)}y${termVal % 12 ? ` ${termVal % 12}m` : ""}`
                : `${termVal} months`}
            </div>
            <input type="range" min={product.minTerm} max={product.maxTerm} step={product.minTerm <= 6 ? 3 : 12} value={termVal}
              onChange={e => onAnswer("__term", e.target.value)} className="w-full" />
            <div className="flex justify-between text-[11px] text-muted">
              <span>{product.minTerm} mo</span><span>{product.maxTerm} mo</span>
            </div>
          </div>
        )}

        {/* Select options as big tap targets */}
        {question.type === "select" && (
          <div className={grid ? "grid grid-cols-3 gap-2" : "space-y-2"}>
            {options.map(opt => (
              <button key={opt} onClick={() => { setLocalVal(opt); onAnswer(question.key, opt); }}
                className={[
                  "w-full rounded-2xl border text-[14px] font-medium transition-all",
                  grid ? "px-1 min-h-14 text-center tabular-nums last:nth-[3n+1]:col-span-3" : "text-left px-5 py-4",
                  localVal === opt
                    ? "border-ficium bg-ficium/5 text-ficium font-semibold"
                    : "border-ink/10 bg-white text-ink hover:border-ink/30",
                ].join(" ")}>
                {opt}
              </button>
            ))}
          </div>
        )}

        {/* Text input */}
        {question.type === "text" && (
          <textarea
            ref={inputRef as React.RefObject<HTMLTextAreaElement>}
            value={localVal}
            onChange={e => setLocalVal(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={question.placeholder}
            rows={3}
            className="w-full bg-surface border border-ink/10 rounded-xl px-4 py-3 text-[15px] text-ink placeholder:text-muted/50 outline-hidden focus:border-ficium focus:ring-2 focus:ring-ficium/10 resize-none transition-all"
          />
        )}

        {/* Number input */}
        {question.type === "number" && (
          <input
            ref={inputRef as React.RefObject<HTMLInputElement>}
            type="number"
            value={localVal}
            onChange={e => setLocalVal(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={question.placeholder}
            className="w-full bg-surface border border-ink/10 rounded-xl px-5 py-4 text-[20px] font-bold text-ink placeholder:text-muted/40 placeholder:font-normal outline-hidden focus:border-ficium focus:ring-2 focus:ring-ficium/10 transition-all"
          />
        )}
      </div>

      {/* Nav */}
      <div className="flex gap-3 mt-8">
        <button onClick={onBack} className="px-5 py-3.5 rounded-2xl border border-ink/10 text-[13px] font-semibold text-muted hover:bg-ink/3 transition-colors">
          Back
        </button>
        {!question.required && onSkip && question.type !== "amount" && question.type !== "term" && question.type !== "financing" && question.type !== "choices" && (
          <button onClick={onSkip} className="px-5 py-3.5 rounded-2xl border border-ink/10 text-[13px] font-semibold text-muted hover:bg-ink/3 transition-colors">
            Skip
          </button>
        )}
        {question.type !== "select" && (
          <button onClick={handleContinue} disabled={!canContinue}
            className="flex-1 flex items-center justify-center gap-2 bg-ficium hover:bg-ficium-deep text-white font-bold py-3.5 rounded-2xl transition-colors text-[14px] disabled:opacity-40 shadow-ficium">
            Continue <ArrowRight size={15} />
          </button>
        )}
      </div>
    </div>
  );
}

/* ─── Main wizard ────────────────────────────────────────── */
/* ─── Draft summary (for the resume card and banners) ─── */
function draftSummary(d: RequestDraft, products: Product[]): string {
  const p = d.productType ? products.find(x => x.code === d.productType) ?? products.find(x => x.type === d.productType) : null;
  if (p) {
    const amt = Number(d.answers["__amount"]);
    return Number.isFinite(amt) && amt > 0 ? `${p.label}, ${formatAmount(amt, d.answers["__currency"])}` : p.label;
  }
  if (d.selectedTypes.length > 1) return `${d.selectedTypes.length} products, ${fmtHome(d.quizAmount)}`;
  return "Finding the right product for you";
}
function withSummary(d: RequestDraft, products: Product[]): RequestDraft { return { ...d, summary: draftSummary(d, products) }; }

export default function NewRequest() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const start = useLocation().state as Start | null;
  const profileQ = useProfile();
  const { data: profile, isLoading: profileLoading } = profileQ;

  // The catalogue: products offered, their questions, the quiz.
  const { catalog, loading: catalogLoading } = useCatalog();
  const PRODUCTS = useMemo(() => offered(catalog).map(toProduct), [catalog]);
  const QUIZ = catalog.quiz;
  const QUIZ_QUESTIONS = QUIZ.questions;
  const byType = (t: string) => PRODUCTS.find(p => p.type === t);
  const byCode = (c: string) => PRODUCTS.find(p => p.code === c);
  const scoreToBucket = (total: number): RiskBucket =>
    (QUIZ.buckets.find(b => b.upToScore === null || total <= b.upToScore) ?? QUIZ.buckets[QUIZ.buckets.length - 1]).key;
  const bucketInfo = (k: RiskBucket) => QUIZ.buckets.find(b => b.key === k);
  /** The product types a quiz result recommends, among those offered. */
  const bucketTypes = (k: RiskBucket): ProductType[] =>
    (bucketInfo(k)?.products ?? []).map(byCode).filter((p): p is Product => !!p).map(p => p.type);

  useEffect(() => {
    if (profileLoading || !profile) return;
    if (profile.kycStatus === "verified") return;   // the database refuses anyone else's request
    const inReview = profile.kycStatus === "pending_review" || profile.kycStatus === "under_review";
    navigate(inReview ? "/onboarding/kyc-pending" : "/onboarding/kyc", { replace: true });
  }, [profile, profileLoading, navigate]);

  const [product,    setProduct]    = useState<Product | null>(null);
  const [qIndex,     setQIndex]     = useState(0);
  const [answers,    setAnswers]    = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [submitted,  setSubmitted]  = useState(false);
  const [stage,      setStage]      = useState<"product" | "quiz_contrib" | "quiz" | "monthly_only" | "recommend" | "allocate" | "questions" | "review">("product");
  const [isJoint,      setIsJoint]      = useState(false);
  const [partnerEmail, setPartnerEmail] = useState("");
  const [inviteNote,   setInviteNote]   = useState<string | null>(null);
  const [postId,       setPostId]       = useState<string>();
  const [deadlineDays, setDeadlineDays] = useState(14);
  const [namedConsent, setNamedConsent] = useState(false);
  const { posted, bid } = clientItems(useAppSettings());
  const anonymous = posted.length === 0;
  // Agreed to for every request and for exactly this list; never remembered in a draft.
  const [agreedTo, setAgreedTo] = useState("");
  const agreed = agreedTo === posted.join();
  const setAgreed = (v: boolean) => setAgreedTo(v ? posted.join() : "");
  const mustAgree = !anonymous && !agreed;

  // Loans, cards and overdrafts: what the client earns comes before the review, and is part of it.
  const credit = stage === "review" && !!product && needsIncome(product.type);
  // A loan in another currency depends on what the client is paid in: what they just said, else their profile.
  const home = homeCurrency();
  const offeredIn = product ? currenciesFor(product, catalog.fx) : [home];
  const payMatters = !!product && (stage === "questions" || stage === "review") && needsIncome(product.type) && offeredIn.length > 1;
  const income = useIncome(credit || payMatters);
  const [changeIncome, setChangeIncome] = useState(false);
  const saidPay = answers["__paid_in"] || income.data?.income_currency;
  const paidIn = saidPay || (payMatters && answers["__currency"]) || home;
  const currencies = product ? currenciesPaidIn(product, catalog.fx, payMatters ? paidIn : home) : [home];
  // An amount kept without its currency (an older draft) is in rupees.
  const askedIn = answers["__currency"] || (answers["__amount"] ? home : undefined);
  const currency = currencyOf(askedIn, currencies, payMatters ? paidIn : home);
  const [notice, setNotice] = useState<string | null>(null);
  const changeCurrency = (to: string, also: Record<string, string> = {}) => {
    if (!product) return;
    setNotice(null);
    setAnswers(prev => ({ ...inOther(product, prev, currency, to, catalog.fx), ...also }));
  };
  // Asked in a currency that can no longer be chosen (another pay, or no rate today): the amount is worked out again, or
  // asked again without a rate. The number alone is never read as another currency.
  const lost = !!product && !catalogLoading && (!payMatters || !!saidPay) && !!askedIn && !currencies.includes(askedIn) ? askedIn : null;
  useEffect(() => {
    if (!lost || !product) return;
    const known = lost === home || !!catalog.fx?.[lost];
    setNotice(known ? `This is now in ${currency}. Check the amount.` : `You can't ask for this in ${lost} today. Enter the amount again.`);
    setAnswers(prev => (known ? inOther(product, prev, lost, currency, catalog.fx) : withoutAmount(product, prev)));
    setQIndex(Math.max(0, product.questions.findIndex(isAmount)));
    setStage("questions");
  }, [lost, product, currency, home, catalog.fx]);
  const exchange = payMatters && product ? exchangeNote(product, currency, paidIn) : null;
  /** In Mauritius the rate is what its banks quote. Elsewhere it is the market's, and its source asks for a link. */
  const marketRate = currency !== home && home !== "MUR";
  const amount = Number(answers["__amount"] || (product ? limitsIn(product, currency, catalog.fx).defaultAmount : 0));
  const ask: Ask = {
    // Held against pay, which is in rupees.
    productType: product?.type ?? "", amount: amount * rateOf(currency, catalog.fx),
    termMonths: product ? askedTerm(product, answers) : 0,
  };
  const askIncome = credit && !!income.data && (changeIncome || !income.data.current || (!!answers["__paid_in"] && answers["__paid_in"] !== income.data.income_currency));
  const seen = useSeen(ask, credit && !!income.data?.current && !askIncome);
  const incomeReady = !credit || !!seen.data;

  // "Not sure what fits?" quiz state
  const [monthlyAmount, setMonthlyAmount] = useState(5_000);
  const [quizStep,    setQuizStep]    = useState(0);
  const [quizScores,  setQuizScores]  = useState<Partial<Record<string, number>>>({});
  const [quizAmount,  setQuizAmount]  = useState(300_000);
  const [bucket,      setBucket]      = useState<RiskBucket | null>(null);

  // Multi-select recommendation + allocation state
  const [selectedTypes,  setSelectedTypes]  = useState<ProductType[]>([]);
  const [showAddPicker,  setShowAddPicker]  = useState(false);
  const [allocationMode, setAllocationMode] = useState<AllocationMode>("client_specified");
  const [lineAmounts,    setLineAmounts]    = useState<Record<string, number>>({});
  const [multiPurpose,   setMultiPurpose]   = useState("");
  const [multiTermMonths,setMultiTermMonths]= useState(24);
  const [wantsMonthly,   setWantsMonthly]   = useState(false);

  // Who may see it. null: as on their own list, which the server applies too.
  const [leftOut, setLeftOut] = useState<string[] | null>(null);
  const banks = useBankChoices(stage === "allocate" ? "mixed_portfolio" : product?.type, stage === "review" || stage === "allocate");
  const tooFewBanks = !!banks.data && isTooFew(banks.data, leftOut);

  // ── Draft: saved as they go; leaving asks keep going / save / delete ──
  const snapshot = useMemo<RequestDraft>(() => withSummary({
    v: DRAFT_VERSION, stage, productType: product?.code ?? null, qIndex, answers, isJoint, partnerEmail,
    deadlineDays, namedConsent, monthlyAmount, quizStep, quizScores: quizScores as Record<string, number>,
    quizAmount, bucket, selectedTypes, allocationMode, lineAmounts, multiPurpose, multiTermMonths, wantsMonthly, leftOut, postId,
  }, PRODUCTS), [PRODUCTS, stage, product, qIndex, answers, isJoint, partnerEmail, deadlineDays, namedConsent, monthlyAmount,
       quizStep, quizScores, quizAmount, bucket, selectedTypes, allocationMode, lineAmounts, multiPurpose,
       multiTermMonths, wantsMonthly, leftOut, postId]);
  const draft = useRequestDraft(snapshot, stage !== "product" && !submitted && !submitting);

  const restoreDraft = (d: RequestDraft) => {
    const p = d.productType ? byCode(d.productType) ?? byType(d.productType) ?? null : null;
    // A product that no longer exists: the draft can't be resumed.
    if ((d.stage === "questions" || d.stage === "review") && !p) { void draft.discard(); return; }
    setProduct(p);
    setQIndex(Math.max(0, Math.min(d.qIndex, p ? Math.max(0, p.questions.length - 1) : 0)));
    setAnswers(d.answers);
    setIsJoint(d.isJoint); setPartnerEmail(d.partnerEmail); setDeadlineDays(d.deadlineDays);
    setNamedConsent(d.namedConsent); setMonthlyAmount(d.monthlyAmount);
    setQuizStep(Math.max(0, Math.min(d.quizStep, QUIZ_QUESTIONS.length - 1)));
    setQuizScores(d.quizScores);
    setQuizAmount(d.quizAmount); setBucket(d.bucket as RiskBucket | null);
    setSelectedTypes(d.selectedTypes as ProductType[]); setAllocationMode(d.allocationMode as AllocationMode);
    setLineAmounts(d.lineAmounts); setMultiPurpose(d.multiPurpose); setMultiTermMonths(d.multiTermMonths);
    setWantsMonthly(d.wantsMonthly); setLeftOut(d.leftOut ?? null); setPostId(d.postId);
    setStage(d.stage as typeof stage);
    draft.resumed();
  };


  // "Continue" from a banner elsewhere in the app: resume straight away.
  const resumeNow = searchParams.get("resume") === "1";
  useEffect(() => {
    if (resumeNow && draft.load.status === "found") restoreDraft(draft.load.saved.draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the draft arrives
  }, [resumeNow, draft.load.status]);

  const toggleProduct = (type: ProductType) => {
    setSelectedTypes(prev => prev.includes(type) ? prev.filter(t => t !== type) : [...prev, type]);
  };

  // Any of the products already wired end-to-end (own catalog/pipeline) are
  // fair game to add manually, not just the ones the quiz recommended.
  const ADDABLE_PRODUCT_TYPES = ([
    "fixed_deposit", "investment_account", "equities", "unit_trust",
    "government_bonds", "offshore_investment", "savings_plan",
  ] as ProductType[]).filter(t => byType(t));

  // Monthly Plan's amount is a recurring monthly figure, not a slice of the
  // lump-sum total - it's excluded from the lump-sum split and from the
  // "lines must sum to the total" check further down.
  const lumpSumTypes = (types: ProductType[]) => types.filter(t => t !== "savings_plan");

  const proceedFromRecommend = () => {
    if (selectedTypes.length === 0) return;
    if (selectedTypes.length === 1) {
      const p = byType(selectedTypes[0]);
      if (p) selectRecommended(p);
      return;
    }
    const lumpSum = lumpSumTypes(selectedTypes);
    const base = lumpSum.length > 0 ? Math.floor(quizAmount / lumpSum.length / 1000) * 1000 : 0;
    const remainder = quizAmount - base * (lumpSum.length - 1);
    const evenSplit = Object.fromEntries(
      lumpSum.map((t, i) => [t, i === lumpSum.length - 1 ? remainder : base])
    );
    if (selectedTypes.includes("savings_plan")) evenSplit["savings_plan"] = monthlyAmount || 5_000;
    setLineAmounts(evenSplit);
    setAllocationMode("client_specified");
    setStage("allocate");
  };

  const lineAmountSum = lumpSumTypes(selectedTypes).reduce((sum, t) => sum + (lineAmounts[t] || 0), 0);
  const allocationValid = allocationMode === "institution_decides" || lineAmountSum === quizAmount;

  const submitMultiProduct = async () => {
    setSubmitting(true); setError(null);
    const decisionDeadline = inDays(deadlineDays);
    const result = await createMultiProductRequest({
      totalAmount:          quizAmount,
      purpose:              multiPurpose,
      preferredTermMonths:  multiTermMonths,
      decisionDeadline,
      allocationMode,
      allocations: selectedTypes.map(t => ({
        productType: t,
        amount: allocationMode === "client_specified" ? (lineAmounts[t] ?? null) : null,
      })),
      namedBidderConsent: namedConsent && bid.length > 0,
      namedBidderFields: bid,
      shareOnPosting: agreed ? posted : [],
      ...(leftOut && { excludedBanks: leftOut }),
    });
    if (!result.ok) { setError(result.error); setSubmitting(false); return; }
    void draft.complete();
    setSubmitted(true);
    setTimeout(() => navigate("/requests"), 2500);
  };

  const startQuiz = () => { setSelectedTypes([]); setShowAddPicker(false); setWantsMonthly(false); setStage("quiz_contrib"); };

  const chooseContrib = (type: "lump_sum" | "monthly" | "both") => {
    setWantsMonthly(type === "both");
    if (type === "monthly") { setStage("monthly_only"); }
    else { setQuizStep(0); setQuizScores({}); setStage("quiz"); } // lump_sum and both share the risk quiz
  };

  // Monthly-only path has exactly one fitting product today (Monthly Plan /
  // savings_plan) — no risk quiz needed, go straight to its own question flow.
  const continueMonthlyOnly = () => {
    const savingsPlan = byType("savings_plan");
    if (!savingsPlan) return;
    setProduct(savingsPlan);
    setAnswers({ __amount: String(monthlyAmount), __term: String(savingsPlan.defaultTerm), contribution_type: "Monthly" });
    setQIndex(0);
    setStage("questions");
  };

  const answerQuiz = (key: string, score: number) => {
    const next = { ...quizScores, [key]: score };
    setQuizScores(next);
    if (quizStep < QUIZ_QUESTIONS.length - 1) {
      setTimeout(() => setQuizStep(s => s + 1), 200);
    } else {
      const total = Object.values(next).reduce<number>((a, b) => a + (b ?? 0), 0);
      setBucket(scoreToBucket(total));
      setSelectedTypes(wantsMonthly ? ["savings_plan"] : []);
      setTimeout(() => setStage("recommend"), 200);
    }
  };

  // From the recommendation screen: jump into that product's own question
  // flow with the quiz amount pre-filled as a starting point (still editable —
  // per-product min/max amounts differ, so it's clamped there, not here).
  const selectRecommended = (p: Product) => {
    setProduct(p);
    setAnswers({ __amount: String(quizAmount), __term: String(p.defaultTerm), contribution_type: "Lump sum" });
    setQIndex(0);
    setStage("questions");
  };

  const questions = product ? product.questions : [];
  const currentQ  = questions[qIndex];

  const draftChecked = draft.load.status === "none";
  useEffect(() => {
    if (!draftChecked) return;
    if (searchParams.get("quiz") === "1" && !catalogLoading && QUIZ.enabled) {
      startQuiz();
      return;
    }
    const urlType = searchParams.get("type");
    if (!urlType || catalogLoading) return;
    const found = productForLink(catalog, urlType);
    const matched = found ? toProduct(found) : null;
    if (matched) {
      setProduct(matched);
      setPostId(start?.postId);
      setAnswers({ __term: String(start?.termMonths ?? matched.defaultTerm), ...(start?.amount && { __amount: String(start.amount), __currency: home }) });
      setQIndex(0);
      setStage("questions");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once the draft and catalogue are known
  }, [searchParams, draftChecked, catalogLoading]);

  const handleBack = () => {
    if (qIndex === 0) { navigate("/dashboard"); }
    else setQIndex(i => i - 1);
  };

  const advanceFromQ = () => {
    if (qIndex < questions.length - 1) setQIndex(i => i + 1);
    else setStage("review");
  };

  const handleSkip = () => {
    if (qIndex < questions.length - 1) setQIndex(i => i + 1);
    else setStage("review");
  };

  const submit = async () => {
    if (!product) return;
    setSubmitting(true); setError(null);
    const partner = isJoint ? partnerEmail.trim() : "";
    if (isJoint && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(partner)) {
      setError("Enter your partner's email address, or switch the joint request off."); setSubmitting(false); return;
    }
    const decisionDeadline = inDays(deadlineDays);
    const result = await createRequest({
      productType:         product.type,
      postId,
      amount,
      currency,
      joint: isJoint,
      purpose:             buildPurpose(activeAnswers(product, answers)),
      preferredTermMonths: askedTerm(product, answers),
      decisionDeadline,
      productAnswers:      Object.fromEntries(
        Object.entries(activeAnswers(product, answers)).filter(([k, v]) => v && !k.startsWith("__"))
      ),
      namedBidderConsent: namedConsent && bid.length > 0,
      namedBidderFields: bid,
      shareOnPosting: agreed ? posted : [],
      ...(leftOut && { excludedBanks: leftOut }),
    });
    if (!result.ok) { setError(result.error); setSubmitting(false); if (credit) void income.refetch(); return; }

    if (partner) {
      const inviteResult = await createInvitation({
        requestId: result.requestId,
        invitedEmail: partner,
      });
      setInviteNote(
        inviteResult.ok
          ? `We emailed ${partner}. Banks see your request once they agree.`
          : `The invitation didn't go out: ${inviteResult.error} Send it again from the request, or go ahead alone.`,
      );
    }

    void draft.complete();
    setSubmitted(true);
    setTimeout(() => navigate("/requests"), 2500);
  };

  if (profileLoading) return (
    <div className="min-h-screen bg-paper flex items-center justify-center">
      <Loader2 size={32} className="text-ficium animate-spin" />
    </div>
  );

  if (submitted) return (
    <div className="min-h-screen bg-paper flex items-center justify-center px-5">
      <div className="text-center">
        <div className="w-20 h-20 rounded-full bg-success-tint grid place-items-center mx-auto mb-6">
          <CheckCircle2 size={40} className="text-success-strong" />
        </div>
        <h2 className="font-display text-3xl font-bold text-ink mb-2">{inviteNote ? "Request saved" : "Request posted!"}</h2>
        <p className="text-muted text-[15px] max-w-xs mx-auto">{inviteNote ?? "Providers are reviewing your request. You'll be notified when offers arrive."}</p>
        <p className="text-muted text-[13px] mt-2">Redirecting to dashboard…</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-paper flex flex-col">
      <div className="absolute top-0 left-0 right-0 h-[160px] overflow-hidden pointer-events-none">
        <div className="absolute inset-0 bg-hero" />
        <div className="absolute bottom-0 left-0 right-0 h-16 bg-linear-to-t from-paper to-transparent" />
      </div>

      <div className="relative z-10 max-w-[680px] mx-auto w-full px-5 pt-6">
        <div className="flex items-center justify-between mb-6">
          <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-[13px] text-white/60 hover:text-white transition-colors no-underline">
            <ArrowLeft size={15} /> Back
          </Link>
          <div className="flex items-center gap-1.5 bg-white/8 border border-white/10 rounded-pill px-3 py-1.5">
            {anonymous ? <Lock size={11} className="text-white/50" /> : <UserCheck size={11} className="text-white/50" />}
            <span className="text-[11px] text-white/50 font-medium">{anonymous ? "Anonymous to providers" : `Providers see your ${posted.length > 2 ? "details" : itemWords(posted)}`}</span>
          </div>
        </div>
        <h1 className="font-display text-[28px] font-extrabold text-white leading-tight mb-8">
          {stage === "product"     ? "New request"
            : stage === "quiz_contrib" ? "Quick questions"
            : stage === "quiz"        ? "Quick questions"
            : stage === "monthly_only" ? "Quick questions"
            : stage === "recommend"   ? "Your recommendation"
            : stage === "allocate"   ? "Split your investment"
            : product?.label ?? "New request"}
        </h1>
      </div>

      <div className="relative z-10 flex-1 max-w-[680px] mx-auto w-full px-5 pb-32">

        {draft.leave.open && (
          <LeaveApplicationDialog saveError={draft.saveError} onStay={draft.leave.stay}
            onSave={draft.leave.saveAndLeave} onDelete={draft.leave.deleteAndLeave} />
        )}

        {stage === "product" && (draft.load.status === "loading" || catalogLoading) && (
          <div className="flex justify-center py-10"><Loader2 size={24} className="text-ficium animate-spin" /></div>
        )}
        {stage === "product" && !catalogLoading && (draft.load.status === "failed" || cantLoad(profileQ)) && (
          <LoadError what="Your application" of={[profileQ, { isLoadingError: draft.load.status === "failed", refetch: draft.reload }]} />
        )}
        {stage === "product" && !catalogLoading && draft.load.status === "found" && (
          <ResumeDraftCard summary={draftSummary(draft.load.saved.draft, PRODUCTS)} updatedAt={draft.load.saved.updatedAt}
            onResume={() => { if (draft.load.status === "found") restoreDraft(draft.load.saved.draft); }}
            onStartOver={draft.discard} />
        )}

        {/* ── Product picker ── */}
        {stage === "product" && !catalogLoading && draft.load.status === "none" && !cantLoad(profileQ) && (
          <div>
            {QUIZ.enabled && <button
              type="button"
              onClick={startQuiz}
              className="w-full flex items-center gap-3 bg-white border border-ficium/20 rounded-2xl px-5 py-4 mb-5 text-left hover:border-ficium/40 hover:shadow-md transition-all group"
            >
              <div className="w-10 h-10 rounded-xl bg-ficium/10 grid place-items-center shrink-0">
                <Sparkles size={18} className="text-ficium" />
              </div>
              <div className="flex-1">
                <div className="font-display text-[14px] font-bold text-ink">Not sure what fits?</div>
                <div className="text-[12px] text-muted">Answer {QUIZ_QUESTIONS.length} quick questions and we'll point you to the right investment options</div>
              </div>
              <ArrowRight size={15} className="text-ficium opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
            </button>}

            <p className="text-[14px] text-muted mb-5">What are you looking for?</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {PRODUCTS.map(p => {
                const Icon = p.icon;
                return (
                  <Link key={p.code} to={`/products/${p.code}`}
                    className="flex items-center gap-4 bg-white border border-ink/6 rounded-2xl p-5 no-underline hover:border-ficium/30 hover:shadow-md transition-all">
                    <span aria-hidden className={`w-10 h-10 rounded-xl grid place-items-center shrink-0 ${p.iconBg}`}>
                      <Icon size={18} className={p.color} />
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block font-display text-[16px] font-bold text-ink mb-1">{p.label}</span>
                      <span className="block text-[12px] text-muted leading-snug">{p.hint}</span>
                    </span>
                    <ArrowRight size={16} aria-hidden className="text-ficium shrink-0" />
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        {/* ── Step 0: how do you want to invest? ── */}
        {stage === "quiz_contrib" && (
          <div>
            <h2 className="font-display text-[22px] sm:text-[26px] font-bold text-ink mb-2 leading-tight">How do you want to invest?</h2>
            <p className="text-[13px] text-muted mb-6">This decides which questions we ask next</p>
            <div className="space-y-2">
              <button onClick={() => chooseContrib("lump_sum")} className="w-full text-left px-5 py-4 rounded-2xl border border-ink/10 bg-white text-ink text-[14px] font-medium hover:border-ficium/30 transition-all">
                A fixed amount, one-time
              </button>
              {byType("savings_plan") && <button onClick={() => chooseContrib("monthly")} className="w-full text-left px-5 py-4 rounded-2xl border border-ink/10 bg-white text-ink text-[14px] font-medium hover:border-ficium/30 transition-all">
                Monthly contributions only
              </button>}
              {byType("savings_plan") && <button onClick={() => chooseContrib("both")} className="w-full text-left px-5 py-4 rounded-2xl border border-ink/10 bg-white text-ink text-[14px] font-medium hover:border-ficium/30 transition-all">
                Both — a lump sum plus monthly top-ups
              </button>}
            </div>
            <button onClick={() => setStage("product")} className="mt-6 text-[13px] font-semibold text-muted hover:text-ink transition-colors">
              ← Back
            </button>
          </div>
        )}

        {/* ── Monthly-only: straight to Monthly Plan, no risk quiz needed ── */}
        {stage === "monthly_only" && (
          <div className="flex flex-col min-h-[60vh]">
            <h2 className="font-display text-[22px] sm:text-[26px] font-bold text-ink mb-2 leading-tight">How much can you set aside monthly?</h2>
            <p className="text-[13px] text-muted mb-6">You can adjust this later</p>
            <div className="flex-1 space-y-4">
              <div className="text-[32px] font-display font-extrabold text-ficium">{fmtHome(monthlyAmount)}<span className="text-[14px] text-muted font-medium">/mo</span></div>
              <input type="range" min={2_000} max={200_000} step={1_000} value={monthlyAmount}
                onChange={e => setMonthlyAmount(Number(e.target.value))} className="w-full" />
              <div className="flex justify-between text-[11px] text-muted">
                <span>{fmtHome(2_000)}</span><span>{fmtHome(200_000)}</span>
              </div>
            </div>
            <div className="flex gap-3 mt-8">
              <button onClick={() => setStage("quiz_contrib")} className="px-5 py-3.5 rounded-2xl border border-ink/10 text-[13px] font-semibold text-muted hover:bg-ink/3 transition-colors">
                Back
              </button>
              <button onClick={continueMonthlyOnly} className="flex-1 flex items-center justify-center gap-2 bg-ficium hover:bg-ficium-deep text-white font-bold py-3.5 rounded-2xl transition-colors text-[14px] shadow-ficium">
                Continue <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}


        {/* ── "Not sure?" quiz ── */}
        {stage === "quiz" && (() => {
          const q = QUIZ_QUESTIONS[quizStep];
          const pct = Math.round(((quizStep + 1) / (QUIZ_QUESTIONS.length + 1)) * 100);
          return (
            <div className="flex flex-col min-h-[60vh]">
              <div className="mb-8">
                <div className="flex items-center justify-between text-[11px] text-muted mb-2">
                  <span>{quizStep + 1} of {QUIZ_QUESTIONS.length + 1}</span>
                  <span>{pct}%</span>
                </div>
                <div className="h-1 bg-ink/[0.07] rounded-full overflow-hidden">
                  <div className="h-full bg-ficium rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
                </div>
              </div>

              {quizStep === 0 && (
                <>
                  <h2 className="font-display text-[22px] sm:text-[26px] font-bold text-ink mb-2 leading-tight">How much are you looking to invest?</h2>
                  <p className="text-[13px] text-muted mb-6">A rough figure is fine — you can adjust it later</p>
                  <div className="flex-1 space-y-4">
                    <div className="text-[32px] font-display font-extrabold text-ficium">{fmtHome(quizAmount)}</div>
                    <input type="range" min={10_000} max={10_000_000} step={10_000} value={quizAmount}
                      onChange={e => setQuizAmount(Number(e.target.value))} className="w-full" />
                    <div className="flex justify-between text-[11px] text-muted">
                      <span>{fmtHome(10_000)}</span><span>{fmtHome(10_000_000)}</span>
                    </div>
                  </div>
                  <div className="flex gap-3 mt-8">
                    <button onClick={() => setStage("quiz_contrib")} className="px-5 py-3.5 rounded-2xl border border-ink/10 text-[13px] font-semibold text-muted hover:bg-ink/3 transition-colors">
                      Back
                    </button>
                    <button onClick={() => setQuizStep(1)} className="flex-1 flex items-center justify-center gap-2 bg-ficium hover:bg-ficium-deep text-white font-bold py-3.5 rounded-2xl transition-colors text-[14px] shadow-ficium">
                      Continue <ArrowRight size={15} />
                    </button>
                  </div>
                </>
              )}

              {quizStep > 0 && q && (
                <>
                  <h2 className="font-display text-[22px] sm:text-[26px] font-bold text-ink mb-2 leading-tight">{q.question}</h2>
                  {q.subtext && <p className="text-[13px] text-muted mb-6">{q.subtext}</p>}
                  <div className="flex-1 space-y-2">
                    {q.options.map(opt => (
                      <button key={opt.label} onClick={() => answerQuiz(q.key, opt.score)}
                        className="w-full text-left px-5 py-4 rounded-2xl border border-ink/10 bg-white text-ink text-[14px] font-medium hover:border-ficium/30 transition-all">
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-3 mt-8">
                    <button onClick={() => setQuizStep(s => s - 1)} className="px-5 py-3.5 rounded-2xl border border-ink/10 text-[13px] font-semibold text-muted hover:bg-ink/3 transition-colors">
                      Back
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })()}

        {/* ── Quiz result: recommended products ── */}
        {stage === "recommend" && bucket && (
          <div>
            <div className="bg-white rounded-2xl border border-ink/6 shadow-xs p-6 mb-5">
              <div className="text-[11px] font-bold text-ficium uppercase tracking-widest mb-1">Your profile</div>
              <div className="font-display text-[22px] font-bold text-ink mb-2">{bucketInfo(bucket)?.label}</div>
              <p className="text-[13px] text-muted leading-relaxed">{bucketInfo(bucket)?.blurb}</p>
            </div>

            <p className="text-[14px] text-muted mb-4">Products that typically suit this profile — select one or more:</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
              {PRODUCTS.filter(p => bucketTypes(bucket).includes(p.type)).map(p => {
                const Icon = p.icon;
                const isSelected = selectedTypes.includes(p.type);
                return (
                  <button key={p.type} onClick={() => toggleProduct(p.type)}
                    className={`bg-white border rounded-2xl p-5 text-left transition-all group ${isSelected ? "border-ficium shadow-md ring-2 ring-ficium/20" : "border-ink/6 hover:border-ficium/30 hover:shadow-md"}`}>
                    <div className="flex items-start justify-between mb-3">
                      <div className={`w-10 h-10 rounded-xl grid place-items-center ${p.iconBg}`}>
                        <Icon size={18} className={p.color} />
                      </div>
                      {isSelected && <CheckCircle2 size={18} className="text-ficium" />}
                    </div>
                    <div className="font-display text-[16px] font-bold text-ink mb-1">{p.label}</div>
                    <div className="text-[12px] text-muted leading-snug">{p.hint}</div>
                  </button>
                );
              })}

              {/* Manually added products, outside the bucket's suggestions */}
              {selectedTypes.filter(t => !bucketTypes(bucket).includes(t)).map(t => {
                const p = byType(t)!;
                const Icon = p.icon;
                return (
                  <button key={p.type} onClick={() => toggleProduct(p.type)}
                    className="bg-white border border-ficium shadow-md ring-2 ring-ficium/20 rounded-2xl p-5 text-left transition-all">
                    <div className="flex items-start justify-between mb-3">
                      <div className={`w-10 h-10 rounded-xl grid place-items-center ${p.iconBg}`}>
                        <Icon size={18} className={p.color} />
                      </div>
                      <CheckCircle2 size={18} className="text-ficium" />
                    </div>
                    <div className="font-display text-[16px] font-bold text-ink mb-1">{p.label}</div>
                    <div className="text-[12px] text-muted leading-snug">Added manually</div>
                  </button>
                );
              })}
            </div>

            {!showAddPicker ? (
              <button onClick={() => setShowAddPicker(true)} className="text-[13px] font-semibold text-ficium hover:text-ficium-deep transition-colors mb-5">
                + Add another product
              </button>
            ) : (
              <div className="bg-white border border-ink/6 rounded-2xl p-4 mb-5">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-[13px] font-semibold text-ink">Add a product</p>
                  <button onClick={() => setShowAddPicker(false)} className="text-[12px] text-muted hover:text-ink">Close</button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {ADDABLE_PRODUCT_TYPES.filter(t => !selectedTypes.includes(t)).map(t => {
                    const p = byType(t)!;
                    return (
                      <button key={t} onClick={() => { toggleProduct(t); setShowAddPicker(false); }}
                        className="px-3.5 py-2 rounded-xl border border-ink/10 text-[13px] font-medium text-ink hover:border-ficium/30 transition-all">
                        {p.label}
                      </button>
                    );
                  })}
                  {ADDABLE_PRODUCT_TYPES.every(t => selectedTypes.includes(t)) && (
                    <p className="text-[12px] text-muted">All available products are already added.</p>
                  )}
                </div>
              </div>
            )}

            <p className="text-[11px] text-muted mb-4">This is informational only, not financial advice — you choose which request to post, and institutions bid on it like any other request.</p>

            <div className="flex gap-3">
              <button onClick={() => setStage("product")} className="text-[13px] font-semibold text-muted hover:text-ink transition-colors">
                ← See all options instead
              </button>
              <div className="flex-1" />
              <button onClick={proceedFromRecommend} disabled={selectedTypes.length === 0}
                className="flex items-center justify-center gap-2 bg-ficium hover:bg-ficium-deep disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold px-6 py-3 rounded-2xl transition-colors text-[14px] shadow-ficium">
                Continue{selectedTypes.length > 1 ? ` with ${selectedTypes.length}` : ""} <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}

        {/* ── Allocation: how the total splits across the selected products ── */}
        {stage === "allocate" && (
          <div>
            <div className="mb-6">
              <p className="text-[13px] text-muted mb-2">{selectedTypes.includes("savings_plan") ? "Lump-sum total (separate from Monthly Plan below)" : "Total amount"}</p>
              <div className="text-[32px] font-display font-extrabold text-ficium mb-2">{fmtHome(quizAmount)}</div>
              <input type="range" min={10_000} max={10_000_000} step={10_000} value={quizAmount}
                onChange={e => setQuizAmount(Number(e.target.value))} className="w-full" />
            </div>

            <div className="flex gap-2 mb-5">
              <button onClick={() => setAllocationMode("client_specified")}
                className={`flex-1 px-4 py-3 rounded-2xl border text-[13px] font-semibold transition-all ${allocationMode === "client_specified" ? "border-ficium bg-ficium/5 text-ficium" : "border-ink/10 text-muted hover:border-ink/20"}`}>
                I'll specify the split
              </button>
              <button onClick={() => setAllocationMode("institution_decides")}
                className={`flex-1 px-4 py-3 rounded-2xl border text-[13px] font-semibold transition-all ${allocationMode === "institution_decides" ? "border-ficium bg-ficium/5 text-ficium" : "border-ink/10 text-muted hover:border-ink/20"}`}>
                Let institutions propose it
              </button>
            </div>

            <div className="space-y-3 mb-5">
              {selectedTypes.map(t => {
                const p = byType(t)!;
                const Icon = p.icon;
                return (
                  <div key={t} className="bg-white border border-ink/6 rounded-2xl p-4 flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-xl grid place-items-center shrink-0 ${p.iconBg}`}>
                      <Icon size={16} className={p.color} />
                    </div>
                    <div className="flex-1 text-[14px] font-semibold text-ink">
                      {p.label}
                      {t === "savings_plan" && <span className="ml-1.5 text-[10px] font-bold text-ficium bg-ficium/10 rounded-full px-2 py-0.5">Monthly</span>}
                    </div>
                    {allocationMode === "client_specified" ? (
                      <div className="flex items-center gap-1">
                        <input type="number" min={0} step={t === "savings_plan" ? 500 : 1000} value={lineAmounts[t] ?? 0}
                          onChange={e => setLineAmounts(prev => ({ ...prev, [t]: Number(e.target.value) }))}
                          className="w-28 text-right px-3 py-2 rounded-xl border border-ink/10 text-[14px] font-semibold text-ink" />
                        {t === "savings_plan" && <span className="text-[12px] text-muted">/mo</span>}
                      </div>
                    ) : (
                      <span className="text-[12px] text-muted">Institution decides</span>
                    )}
                    <button onClick={() => toggleProduct(t)} className="text-muted hover:text-ink text-[12px] font-medium ml-1">✕</button>
                  </div>
                );
              })}
            </div>

            {!showAddPicker ? (
              <button onClick={() => setShowAddPicker(true)} className="text-[13px] font-semibold text-ficium hover:text-ficium-deep transition-colors mb-5">
                + Add another product
              </button>
            ) : (
              <div className="bg-white border border-ink/6 rounded-2xl p-4 mb-5">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-[13px] font-semibold text-ink">Add a product</p>
                  <button onClick={() => setShowAddPicker(false)} className="text-[12px] text-muted hover:text-ink">Close</button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {ADDABLE_PRODUCT_TYPES.filter(t => !selectedTypes.includes(t)).map(t => {
                    const p = byType(t)!;
                    return (
                      <button key={t} onClick={() => { setSelectedTypes(prev => [...prev, t]); setLineAmounts(prev => ({ ...prev, [t]: 0 })); setShowAddPicker(false); }}
                        className="px-3.5 py-2 rounded-xl border border-ink/10 text-[13px] font-medium text-ink hover:border-ficium/30 transition-all">
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {allocationMode === "client_specified" && !allocationValid && (
              <p className="text-[12px] text-warning-strong mb-4">
                {selectedTypes.includes("savings_plan") ? "Lump-sum lines" : "Lines"} add up to {fmtHome(lineAmountSum)} — needs to match the total ({fmtHome(quizAmount)}).
              </p>
            )}

            <div className="mb-4">
              <label className="text-[13px] font-semibold text-ink block mb-2">What's this for? <span className="text-muted font-normal">({posted.includes("full_name") ? "providers see this" : "providers see this, not your name"})</span></label>
              <input type="text" value={multiPurpose} onChange={e => setMultiPurpose(e.target.value)}
                placeholder="e.g. Diversifying savings, retirement planning"
                className="w-full px-4 py-3 rounded-xl border border-ink/10 text-[14px]" />
            </div>

            <div className="mb-6">
              <label className="text-[13px] font-semibold text-ink block mb-2">Preferred term: {multiTermMonths} months</label>
              <input type="range" min={6} max={120} step={6} value={multiTermMonths}
                onChange={e => setMultiTermMonths(Number(e.target.value))} className="w-full" />
            </div>

            {!anonymous && <SharingNotice items={posted} early={bid} agreed={agreed} onChange={setAgreed} className="mb-4" />}
            <NamedBidderConsent items={bid} checked={namedConsent} onChange={setNamedConsent} className="mb-4" />
            <WhoCanSee choices={banks} leftOut={leftOut} onChange={setLeftOut} className="mb-6" />

            {error && (
              <div className="flex items-center gap-2 text-danger-strong text-[13px] mb-4">
                <AlertCircle size={15} /> {error}
              </div>
            )}

            <div className="flex gap-3">
              <button onClick={() => setStage("recommend")} className="px-5 py-3.5 rounded-2xl border border-ink/10 text-[13px] font-semibold text-muted hover:bg-ink/3 transition-colors">
                Back
              </button>
              <button onClick={submitMultiProduct} disabled={!allocationValid || !multiPurpose.trim() || submitting || mustAgree || tooFewBanks || selectedTypes.length < 2}
                className="flex-1 flex items-center justify-center gap-2 bg-ficium hover:bg-ficium-deep disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-3.5 rounded-2xl transition-colors text-[14px] shadow-ficium">
                {submitting ? <Loader2 size={16} className="animate-spin" /> : <>Post request <ArrowRight size={15} /></>}
              </button>
            </div>
          </div>
        )}

        {/* ── Question by question ── */}
        {stage === "questions" && product && currentQ && (
          <QuestionScreen
            question={currentQ}
            product={product}
            answers={answers}
            onAnswer={(key, value) => {
              setAnswers(prev => ({ ...prev, [key]: value }));
              // select auto-advances on tap; all other types wait for Continue button
              if (currentQ.type === "select") {
                if (qIndex < questions.length - 1) setTimeout(() => setQIndex(i => i + 1), 200);
                else setTimeout(() => setStage("review"), 200);
              }
            }}
            onAdvance={advanceFromQ}
            onBack={handleBack}
            onSkip={!currentQ.required ? handleSkip : undefined}
            questionNum={qIndex + 1}
            totalQuestions={questions.length}
            currency={currency}
            currencies={currencies}
            onCurrency={changeCurrency}
            fx={catalog.fx}
            below={<>
              {payMatters && <PaidIn value={paidIn} home={home} currencies={payCurrencies(catalog.fx, paidIn)}
                hint={product.currencyRule === "pay" ? "You borrow in that one." : product.currencyRule === "pay_or_mur" ? "You can borrow in it." : ""}
                onChange={(to) => changeCurrency(offeredIn.includes(to) ? to : home, { __paid_in: to })} />}
              {exchange && <ExchangeNote>{exchange}</ExchangeNote>}
              {marketRate && <RatesCredit className="mt-4" />}
              {notice && <p role="status" className="mt-4 text-[14px] text-warning-strong">{notice}</p>}
            </>}
          />
        )}

        {/* ── Review ── */}
        {credit && !income.data && (income.isError
          ? <div role="alert" className="py-10 text-center text-[14px] text-ink">{income.error.message}{" "}
              <button type="button" onClick={() => void income.refetch()} className="min-h-11 px-2 font-semibold text-ficium">Try again</button></div>
          : <div className="flex justify-center py-10"><Loader2 size={24} className="text-ficium animate-spin" /></div>)}
        {askIncome && product && income.data && (
          <IncomeStep key={String(changeIncome)} saved={income.data} ask={ask} ratePct={exampleRate(product)} fx={catalog.fx}
            paidIn={answers["__paid_in"] || income.data.income_currency} editing={changeIncome}
            onDone={() => { setChangeIncome(false); setAnswers(({ __paid_in: _saved, ...rest }) => rest); }} />
        )}
        {stage === "review" && product && !askIncome && (!credit || income.data) && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-ink/6 shadow-xs overflow-hidden">
              <div className="bg-linear-to-r from-ficium to-ficium-deep px-6 py-5">
                <div className="text-[11px] font-bold text-white/50 uppercase tracking-widest mb-1">Ready to post</div>
                <div className="font-display text-[22px] font-bold text-white">{product.label}</div>
              </div>

              <div className="px-6 py-5 space-y-3">
                <ReviewRow label={isAssetFinance(product, answers) ? "Financing" : "Amount"} value={formatAmount(amount, currency)} />
                {answers["__term"] && !["credit_card", "fixed_deposit", "savings_account"].includes(product.type) && (
                  <ReviewRow label="Term" value={`${answers["__term"]} months`} />
                )}
                {Object.entries(activeAnswers(product, answers))
                  .filter(([k, v]) => v && !k.startsWith("__"))
                  .map(([k, v]) => <ReviewRow key={k} label={reviewLabel(k)} value={reviewValue(k, v, currency)} />)
                }
              </div>

              {credit && (
                <div className="px-6 pb-5">
                  {seen.data ? <WhatBanksSee seen={seen.data} anonymous={anonymous && !namedConsent} onEdit={() => setChangeIncome(true)} />
                    : seen.isError ? <p role="alert" className="text-[14px] text-ink">{seen.error.message}{" "}
                        <button type="button" onClick={() => void seen.refetch()} className="min-h-11 px-2 font-semibold text-ficium">Try again</button></p>
                      : <Loader2 size={20} className="text-ficium animate-spin" />}
                  {exchange && <ExchangeNote>{exchange}</ExchangeNote>}
              {marketRate && <RatesCredit className="mt-4" />}
                </div>
              )}

              <div className="mx-6 mb-5 rounded-xl border border-line overflow-hidden">
                <button
                  type="button"
                  onClick={() => setIsJoint(j => !j)}
                  className="w-full flex items-center gap-3 px-4 py-3.5 bg-white hover:bg-line/20 transition-colors"
                >
                  <div className={["w-9 h-9 rounded-lg grid place-items-center shrink-0", isJoint ? "bg-ficium/10" : "bg-ink/4"].join(" ")}>
                    <Users size={16} className={isJoint ? "text-ficium" : "text-muted"} />
                  </div>
                  <div className="flex-1 text-left">
                    <p className="text-[13px] font-semibold text-ink">Make this a joint request</p>
                    <p className="text-[11px] text-muted mt-0.5">Ask together with your partner, on both incomes</p>
                  </div>
                  <div className={["w-10 h-6 rounded-pill flex items-center px-0.5 transition-colors shrink-0", isJoint ? "bg-ficium justify-end" : "bg-ink/15 justify-start"].join(" ")}>
                    <div className="w-5 h-5 rounded-full bg-white shadow-xs" />
                  </div>
                </button>
                {isJoint && (
                  <div className="px-4 pb-4 pt-1 bg-white">
                    <input
                      type="email"
                      aria-label="Partner's email"
                      value={partnerEmail}
                      onChange={e => setPartnerEmail(e.target.value)}
                      placeholder="partner@email.com"
                      className="w-full bg-surface border border-ink/10 rounded-xl px-4 py-3 text-[14px] text-ink placeholder:text-muted/50 outline-hidden focus:border-ficium transition-colors"
                    />
                    <p className="text-[11px] text-muted mt-2">
                      We email them a link. Banks see the request once they have checked their ID and agreed. You can still go ahead alone.
                    </p>
                  </div>
                )}
              </div>

              {!anonymous && <SharingNotice items={posted} early={bid} agreed={agreed} onChange={setAgreed} className="mx-6 mb-5" />}
              <NamedBidderConsent items={bid} checked={namedConsent} onChange={setNamedConsent} className="mx-6 mb-5" />
              <WhoCanSee choices={banks} leftOut={leftOut} onChange={setLeftOut} className="mx-6 mb-5" />

              <div className="mx-6 mb-5 rounded-xl border border-line overflow-hidden bg-white px-4 py-3.5">
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-9 h-9 rounded-lg bg-ficium/10 grid place-items-center shrink-0">
                    <CalendarDays size={16} className="text-ficium" />
                  </div>
                  <div>
                    <p className="text-[13px] font-semibold text-ink">Bidding window</p>
                    <p className="text-[11px] text-muted mt-0.5">How long should providers have to respond?</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  {[7, 14, 30].map(d => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDeadlineDays(d)}
                      className={[
                        "flex-1 py-2 rounded-lg text-[13px] font-semibold transition-colors",
                        deadlineDays === d
                          ? "bg-ficium text-white shadow-ficium"
                          : "bg-ink/4 text-muted hover:bg-ink/8",
                      ].join(" ")}
                    >
                      {d} days
                    </button>
                  ))}
                </div>
              </div>

              {anonymous && <div className="mx-6 mb-5 flex items-start gap-2.5 bg-ficium/4 border border-ficium/12 rounded-xl px-4 py-3">
                <Lock size={13} className="text-ficium shrink-0 mt-0.5" />
                <p className="text-[12px] text-ink/70 leading-relaxed">
                  {namedConsent && bid.length > 0
                    ? "Providers that bid anonymously see only your request details. Those that show their name get your details once they bid."
                    : "Your identity stays private. Providers see only your request details until you accept an offer."}
                </p>
              </div>}

              {error && (
                <div className="mx-6 mb-5 flex items-center gap-2 bg-danger-soft border border-danger-line rounded-xl px-4 py-3">
                  <AlertCircle size={14} className="text-danger-strong shrink-0" />
                  <p className="text-[13px] text-danger-strong">{error}</p>
                </div>
              )}

              <div className="px-6 pb-6 flex gap-3">
                <button onClick={submit} disabled={submitting || mustAgree || tooFewBanks || !incomeReady}
                  className="flex-1 flex items-center justify-center gap-2 bg-ficium hover:bg-ficium-deep text-white font-bold py-3.5 rounded-2xl transition-colors text-[15px] disabled:opacity-60 shadow-ficium">
                  {submitting ? <><Loader2 size={16} className="animate-spin" /> Posting…</> : <><CheckCircle2 size={16} /> Post request</>}
                </button>
                <button onClick={() => { setStage("questions"); setQIndex(questions.length - 1); }} disabled={submitting}
                  className="px-5 py-3.5 rounded-2xl border border-ink/10 text-[13px] font-semibold text-muted hover:bg-ink/3 transition-colors">
                  Edit
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <BottomNav />
    </div>
  );
}

/* ─── Review helpers ─────────────────────────────────────── */
function isAssetFinance(p: Product, answers: Record<string, string>): boolean {
  return p.questions.some(q => resolveQuestion(q, answers).type === "financing");
}
const REVIEW_LABELS: Record<string, string> = {
  property_value: "Property price", vehicle_value: "Vehicle price", asset_value: "Price", deposit_amount: "Your contribution",
};
const MONEY_KEYS = new Set(["property_value", "vehicle_value", "asset_value", "deposit_amount", "annual_turnover",
  "credit_limit", "target_amount", "monthly_contribution"]);
function reviewLabel(k: string): string { return REVIEW_LABELS[k] ?? k.replace(/_/g, " "); }
/** Asked in rupees, whatever the request is in. */
const HOME_KEYS = new Set(["annual_turnover", "credit_limit"]);
function reviewValue(k: string, v: string, currency: string): string {
  return MONEY_KEYS.has(k) && /^\d+$/.test(v) ? formatAmount(Number(v), HOME_KEYS.has(k) ? homeCurrency() : currency) : v;
}

function ExchangeNote({ children }: { children: string }) {
  return <p className="mt-4 rounded-xl border border-warning-line bg-warning-soft px-4 py-3 text-[14px] text-warning-strong leading-relaxed">{children}</p>;
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 border-b border-ink/5 last:border-0">
      <span className="text-[12px] text-muted font-medium w-32 shrink-0 capitalize">{label}</span>
      <span className="text-[13px] font-semibold text-ink text-right">{value}</span>
    </div>
  );
}
