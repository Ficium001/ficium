import { Link } from "react-router-dom";
import {
  UserPlus, FileText, Building2, Trophy, ArrowRight,
  Shield, Zap, Globe, CheckCircle2, ChevronRight,
  Sparkles, HandCoins, Users,
} from "lucide-react";

/* ── NAV (reuse your existing Navbar or inline a simple one) ── */

export default function HowItWorks() {
  return (
    <div className="min-h-screen bg-[var(--color-cream)] text-ink">

      {/* ══════════════════════════════════════
          HERO
      ══════════════════════════════════════ */}
      <section className="relative overflow-hidden">
        {/* Dark gradient bg */}
        <div className="absolute inset-0 bg-hero" />
        <div className="absolute inset-0" style={{
          background: "radial-gradient(ellipse at 20% 50%, color-mix(in srgb, var(--color-primary) 50%, transparent) 0%, transparent 55%), radial-gradient(ellipse at 85% 30%, color-mix(in srgb, var(--color-gold) 20%, transparent) 0%, transparent 50%)"
        }} />
        <div className="absolute top-20 -left-20 w-80 h-80 rounded-full bg-ficium/15 blur-[100px] animate-pulse" />
        <div className="absolute bottom-0 left-0 right-0 h-32 bg-linear-to-t from-[var(--color-cream)] to-transparent" />

        <div className="relative z-10 mx-auto max-w-[1100px] px-5 sm:px-8 pt-24 pb-36 text-center">
          <div className="inline-flex items-center gap-2 bg-white/10 backdrop-blur-xs border border-white/15 text-white/80 px-4 py-2 rounded-pill text-[13px] font-semibold mb-6">
            <Sparkles size={13} className="text-warning-line" />
            The reverse-banking marketplace
          </div>
          <h1 className="font-display text-5xl sm:text-6xl lg:text-7xl font-bold text-white leading-[1.05] mb-6">
            You post once.<br />
            <span className="text-transparent bg-clip-text bg-linear-to-r from-primary-line to-warning-line">
              Banks compete.
            </span>
          </h1>
          <p className="text-white/55 text-[18px] sm:text-[20px] leading-relaxed max-w-[580px] mx-auto mb-10">
            Ficium flips the script on banking. Instead of you begging banks for a loan, they bid against each other to win your business.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link to="/register" className="inline-flex items-center gap-2 bg-ficium text-white px-7 py-4 rounded-pill text-[15px] font-bold no-underline shadow-ficium hover:-translate-y-0.5 transition-transform">
              Get started free <ArrowRight size={16} />
            </Link>
            <Link to="/register/institution" className="inline-flex items-center gap-2 bg-white/10 backdrop-blur-xs border border-white/20 text-white px-7 py-4 rounded-pill text-[15px] font-semibold no-underline hover:bg-white/15 transition-colors">
              I'm a bank <ChevronRight size={16} />
            </Link>
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════
          WHAT YOU CAN COUNT ON
          True by how the product works, never a statistic (scripts/check-claims.mjs).
      ══════════════════════════════════════ */}
      <section className="relative z-10 -mt-8 mx-auto max-w-[1100px] px-5 sm:px-8 mb-20">
        <div className="bg-white rounded-[24px] shadow-xl border border-ink/6 grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-ink/6">
          {[
            { value: "Free", label: "For clients, always", icon: HandCoins },
            { value: "One request", label: "Seen by every provider of that product", icon: FileText },
            { value: "Private", label: "Your contact details, until you choose", icon: Shield },
            { value: "Your choice", label: "Accept one offer, or none", icon: CheckCircle2 },
          ].map((s) => (
            <div key={s.label} className="flex flex-col items-center justify-center py-6 px-4 text-center gap-1">
              <s.icon size={18} className="text-ficium mb-1" />
              <div className="font-display text-[20px] sm:text-[24px] font-extrabold text-ink leading-tight">{s.value}</div>
              <div className="text-[12px] text-muted font-medium">{s.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* ══════════════════════════════════════
          HOW IT WORKS — INDIVIDUAL
      ══════════════════════════════════════ */}
      <section className="mx-auto max-w-[1100px] px-5 sm:px-8 mb-24">
        <div className="text-center mb-14">
          <div className="text-[12px] font-bold text-ficium uppercase tracking-widest mb-2">For individuals</div>
          <h2 className="font-display text-4xl sm:text-5xl font-bold leading-tight">
            From request to offer<br /><span className="text-ficium">in 4 steps</span>
          </h2>
          <p className="text-[16px] text-muted mt-3 max-w-[500px] mx-auto">
            No more visiting branch after branch. One profile, one request, and providers answer with their offers.
          </p>
        </div>

        {/* Steps */}
        <div className="relative">
          {/* Connector line — desktop only */}
          <div className="hidden lg:block absolute top-[52px] left-[12.5%] right-[12.5%] h-px bg-linear-to-r from-transparent via-ficium/30 to-transparent" />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {INDIVIDUAL_STEPS.map((step, i) => (
              <StepCard key={step.title} step={step} index={i} />
            ))}
          </div>
        </div>

        <div className="text-center mt-10">
          <Link to="/register" className="inline-flex items-center gap-2 bg-ficium text-white px-8 py-4 rounded-pill text-[15px] font-bold no-underline shadow-ficium hover:-translate-y-0.5 transition-transform">
            Start your free profile <ArrowRight size={16} />
          </Link>
        </div>
      </section>

      {/* ══════════════════════════════════════
          VISUAL DIVIDER — "The old way vs Ficium"
      ══════════════════════════════════════ */}
      <section className="bg-hero py-20 px-5 sm:px-8 mb-24 overflow-hidden relative">
        <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse at 70% 50%, color-mix(in srgb, var(--color-primary) 30%, transparent) 0%, transparent 60%)" }} />
        <div className="relative z-10 mx-auto max-w-[1100px]">
          <div className="text-center mb-12">
            <h2 className="font-display text-4xl sm:text-5xl font-bold text-white leading-tight">
              The old way vs <span className="text-transparent bg-clip-text bg-linear-to-r from-primary-line to-warning-line">Ficium</span>
            </h2>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Old way */}
            <div className="rounded-[22px] bg-white/5 border border-white/10 p-6 sm:p-8">
              <div className="text-[12px] font-bold uppercase tracking-widest text-danger-bright mb-5">❌ The old way</div>
              <div className="flex flex-col gap-4">
                {OLD_WAY.map((item) => (
                  <div key={item} className="flex items-start gap-3">
                    <div className="w-5 h-5 rounded-full bg-danger-bright/20 grid place-items-center shrink-0 mt-0.5">
                      <div className="w-1.5 h-1.5 rounded-full bg-danger-bright" />
                    </div>
                    <span className="text-[15px] text-white/60 leading-snug">{item}</span>
                  </div>
                ))}
              </div>
            </div>
            {/* Ficium way */}
            <div className="rounded-[22px] bg-ficium/20 border border-ficium/30 p-6 sm:p-8">
              <div className="text-[12px] font-bold uppercase tracking-widest text-success-bright mb-5">✓ With Ficium</div>
              <div className="flex flex-col gap-4">
                {FICIUM_WAY.map((item) => (
                  <div key={item} className="flex items-start gap-3">
                    <CheckCircle2 size={18} className="text-success-bright shrink-0 mt-0.5" />
                    <span className="text-[15px] text-white/85 font-medium leading-snug">{item}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════
          HOW IT WORKS — INSTITUTION
      ══════════════════════════════════════ */}
      <section className="mx-auto max-w-[1100px] px-5 sm:px-8 mb-24">
        <div className="text-center mb-14">
          <div className="text-[12px] font-bold text-info-strong uppercase tracking-widest mb-2">For financial institutions</div>
          <h2 className="font-display text-4xl sm:text-5xl font-bold leading-tight">
            Clients who are looking.<br /><span className="text-info-strong">Bid. Win.</span>
          </h2>
          <p className="text-[16px] text-muted mt-3 max-w-[500px] mx-auto">
            Every client proves their identity before their request reaches you.
          </p>
        </div>

        <div className="relative">
          <div className="hidden lg:block absolute top-[52px] left-[12.5%] right-[12.5%] h-px bg-linear-to-r from-transparent via-info-bright/30 to-transparent" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {INSTITUTION_STEPS.map((step, i) => (
              <StepCard key={step.title} step={step} index={i} accent="blue" />
            ))}
          </div>
        </div>

        <div className="text-center mt-10">
          <Link to="/register/institution" className="inline-flex items-center gap-2 bg-info text-white px-8 py-4 rounded-pill text-[15px] font-bold no-underline hover:-translate-y-0.5 transition-transform shadow-lg shadow-info/25">
            Join as an institution <ArrowRight size={16} />
          </Link>
        </div>
      </section>

      {/* ══════════════════════════════════════
          TRUST & SECURITY
      ══════════════════════════════════════ */}
      <section className="bg-white border-y border-ink/6 py-20 px-5 sm:px-8 mb-24">
        <div className="mx-auto max-w-[1100px]">
          <div className="text-center mb-12">
            <div className="text-[12px] font-bold text-ficium uppercase tracking-widest mb-2">Security & compliance</div>
            <h2 className="font-display text-4xl sm:text-5xl font-bold">
              Built on <span className="text-ficium">trust</span>
            </h2>
            <p className="text-[16px] text-muted mt-3 max-w-[500px] mx-auto">
              What we do with your data, and who gets to see it.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {TRUST_ITEMS.map((item) => (
              <div key={item.title} className="rounded-2xl border border-ink/6 p-6 hover:shadow-md transition-all hover:-translate-y-0.5">
                <div className={["w-11 h-11 rounded-xl grid place-items-center mb-4", item.iconBg].join(" ")}>
                  <item.icon size={20} className={item.iconColor} />
                </div>
                <div className="font-display text-[18px] font-bold mb-2">{item.title}</div>
                <p className="text-[14px] text-muted leading-relaxed">{item.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ══════════════════════════════════════
          FAQ
      ══════════════════════════════════════ */}
      <section className="mx-auto max-w-[800px] px-5 sm:px-8 mb-24">
        <div className="text-center mb-12">
          <div className="text-[12px] font-bold text-ficium uppercase tracking-widest mb-2">FAQ</div>
          <h2 className="font-display text-4xl sm:text-5xl font-bold">Common questions</h2>
        </div>
        <div className="flex flex-col gap-3">
          {FAQS.map((faq) => (
            <FAQItem key={faq.q} q={faq.q} a={faq.a} />
          ))}
        </div>
      </section>

      {/* ══════════════════════════════════════
          CTA
      ══════════════════════════════════════ */}
      <section className="relative overflow-hidden mb-0">
        <div className="absolute inset-0 bg-hero" />
        <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse at 50% 60%, color-mix(in srgb, var(--color-primary) 40%, transparent) 0%, transparent 60%)" }} />
        <div className="relative z-10 mx-auto max-w-[700px] px-5 sm:px-8 py-24 text-center">
          <h2 className="font-display text-5xl sm:text-6xl font-bold text-white leading-tight mb-5">
            Ready to let banks<br />
            <span className="text-transparent bg-clip-text bg-linear-to-r from-primary-line to-warning-line">fight for you?</span>
          </h2>
          <p className="text-[17px] text-white/50 mb-10 leading-relaxed">
            Free to join. No hidden fees. Your data is never sold.
          </p>
          <Link to="/register" className="inline-flex items-center gap-2 bg-white text-ficium px-8 py-4 rounded-pill text-[16px] font-bold no-underline hover:-translate-y-0.5 transition-transform shadow-2xl">
            Create free account <ArrowRight size={16} />
          </Link>
        </div>
      </section>

    </div>
  );
}

/* ============================================================
   STEP CARD
   ============================================================ */
function StepCard({ step, index, accent = "ficium" }: {
  step: typeof INDIVIDUAL_STEPS[0];
  index: number;
  accent?: "ficium" | "blue";
}) {
  const accentColor = accent === "blue" ? "bg-info" : "bg-ficium";
  const accentLight = accent === "blue" ? "bg-info-soft text-info-strong" : "bg-ficium/10 text-ficium";
  const Icon = step.icon;
  return (
    <div className="bg-white rounded-[22px] border border-ink/6 p-6 flex flex-col gap-4 hover:shadow-lg hover:-translate-y-1 transition-all duration-300">
      {/* Number + icon */}
      <div className="flex items-center justify-between">
        <div className={["w-10 h-10 rounded-xl grid place-items-center", accentLight].join(" ")}>
          <Icon size={19} />
        </div>
        <div className={["w-8 h-8 rounded-full grid place-items-center text-white text-[13px] font-bold", accentColor].join(" ")}>
          {index + 1}
        </div>
      </div>
      <div>
        <div className="font-display text-[18px] font-bold mb-1.5">{step.title}</div>
        <p className="text-[14px] text-muted leading-relaxed">{step.description}</p>
      </div>
      {step.detail && (
        <div className="mt-auto pt-3 border-t border-ink/6">
          <span className="text-[12px] font-semibold text-ficium">{step.detail}</span>
        </div>
      )}
    </div>
  );
}

/* ============================================================
   FAQ ITEM
   ============================================================ */
function FAQItem({ q, a }: { q: string; a: string }) {
  return (
    <details className="group bg-white rounded-2xl border border-ink/6 overflow-hidden">
      <summary className="flex items-center justify-between gap-4 px-6 py-5 cursor-pointer list-none">
        <span className="font-display text-[16px] font-bold">{q}</span>
        <ChevronRight size={16} className="text-muted shrink-0 group-open:rotate-90 transition-transform" />
      </summary>
      <div className="px-6 pb-5 text-[14px] text-muted leading-relaxed border-t border-ink/4">
        <div className="pt-4">{a}</div>
      </div>
    </details>
  );
}

/* ============================================================
   DATA
   ============================================================ */
const INDIVIDUAL_STEPS = [
  {
    icon: UserPlus,
    title: "Create your profile",
    description: "Sign up and verify your identity once. Your documents are stored securely.",
    detail: "Free",
  },
  {
    icon: FileText,
    title: "Post your request",
    description: "Tell us what you need: a loan, a deposit or an investment. Set your preferred terms.",
    detail: "No commitment",
  },
  {
    icon: Building2,
    title: "Providers make offers",
    description: "Every provider on Ficium that offers the product can see your request and answer it.",
    detail: "You see each offer as it arrives",
  },
  {
    icon: Trophy,
    title: "You choose",
    description: "Compare the offers side by side and accept one, or none. The provider then does its own checks before you sign with it.",
    detail: "The decision is yours",
  },
];

const INSTITUTION_STEPS = [
  {
    icon: UserPlus,
    title: "Apply to join",
    description: "We review your application, sign a contract and set up your administrators with you.",
    detail: "Access by agreement",
  },
  {
    icon: Users,
    title: "See the requests",
    description: "Browse requests for your products, each from a client whose identity is verified.",
    detail: "Only your products",
  },
  {
    icon: Zap,
    title: "Make your offer",
    description: "Send your rate, term and conditions, by hand, by your own rules or through the API.",
    detail: "Your terms",
  },
  {
    icon: Trophy,
    title: "Win the client",
    description: "When a client accepts, you receive their contact details and start your own process.",
    detail: "Direct contact",
  },
];

const OLD_WAY = [
  "Visit branch after branch",
  "Fill the same forms over and over",
  "Chase each bank for an answer",
  "Accept whatever rate they offer",
  "No visibility into competing offers",
  "Banks hold all the power",
];

const FICIUM_WAY = [
  "One profile, built once",
  "One request, posted once",
  "Offers come to you",
  "Providers compete for your request",
  "Every offer side by side",
  "You choose one, or walk away",
];

const TRUST_ITEMS = [
  {
    icon: Shield,
    iconBg: "bg-ficium/10",
    iconColor: "text-ficium",
    title: "Encrypted",
    description: "Your data is encrypted in transit and at rest. Other clients cannot see it.",
  },
  {
    icon: CheckCircle2,
    iconBg: "bg-success-soft",
    iconColor: "text-success-strong",
    title: "Verified clients",
    description: "Everyone proves their identity before a request of theirs reaches a provider.",
  },
  {
    icon: Globe,
    iconBg: "bg-warning-soft",
    iconColor: "text-warning-strong",
    title: "Data never sold",
    description: "We use your data to connect you with providers on Ficium. We do not sell it.",
  },
  {
    icon: Zap,
    iconBg: "bg-primary-soft",
    iconColor: "text-brand-cta-2",
    title: "Offers as they arrive",
    description: "Each offer appears in the app when a provider sends it, with its rate, cost and conditions.",
  },
  {
    icon: Users,
    iconBg: "bg-info-soft",
    iconColor: "text-info-strong",
    title: "Providers by agreement",
    description: "A provider can only join after we review its application and licence and sign a contract with it.",
  },
  {
    icon: HandCoins,
    iconBg: "bg-danger-soft",
    iconColor: "text-danger-strong",
    title: "Free for clients",
    description: "You pay Ficium nothing. We earn from the providers, never from you.",
  },
];

const FAQS = [
  {
    q: "Is Ficium free to use?",
    a: "Yes. You pay nothing to create a profile, post a request or accept an offer. Ficium charges the providers, not you.",
  },
  {
    q: "How many offers will I get?",
    a: "It depends on what you ask for and which providers offer it on Ficium at the time. Every one of them can see your request, but we can't promise a number of offers, or that you will get one.",
  },
  {
    q: "Is my financial information safe?",
    a: "Your data is encrypted in transit and at rest. Providers see what they need to make an offer. Your contact details stay hidden until you accept an offer, unless you choose to share them earlier. The Privacy Notice lists the companies that process data for us.",
  },
  {
    q: "Do I have to accept an offer?",
    a: "No. If no offer suits you, let the request end or close it yourself.",
  },
  {
    q: "Is it final once I accept?",
    a: "Not yet. The provider still does its own checks and can say no. If it goes ahead, you sign with the provider, not with Ficium.",
  },
  {
    q: "How is my identity checked?",
    a: "You scan your identity card or passport and take a selfie in the app. Most checks are automatic. If something needs a closer look, our team reviews it, and the app tells you the result.",
  },
  {
    q: "What can I ask for?",
    a: "Personal, home and vehicle loans, credit cards, overdrafts, fixed deposits, savings plans and investments.",
  },
  {
    q: "I'm a bank. How do I join?",
    a: "Apply as a Financial Institution. Access is by agreement: we review your application, sign a contract, then invite your administrator to set up your team and complete compliance onboarding. Questions: info@ficium.net.",
  },
];
