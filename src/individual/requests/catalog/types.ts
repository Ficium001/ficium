/**
 * @module requests/catalog/types
 * The product catalogue: every product a borrower can ask for, its limits, the
 * questions it asks and the "Not sure what fits?" quiz. Edited in the admin site
 * (Setup > Products) and read by the app; DEFAULT_CATALOG is the built-in copy
 * used when the admin one can't be read.
 *
 * What an admin can't change, because banks, the bank portal and scoring read
 * them: a product's productType, and the field names (keys) of its questions.
 * They can add new questions with new keys freely; a new key reaches banks as one
 * more line in the request.
 */
import { z } from "zod";
import { COLORS } from "./colors";

const PRODUCT_TYPES = [
  "personal_loan", "sme_loan", "mortgage", "fixed_deposit", "investment_account", "business_loan",
  "credit_card", "leasing", "overdraft", "equities", "unit_trust", "savings_plan", "government_bonds",
  "offshore_investment", "savings_account", "business_account",
] as const;

type ColorName = keyof typeof COLORS;

const ICON_NAMES = [
  "HandCoins", "Building2", "Home", "PiggyBank", "LineChart", "Briefcase", "CreditCard", "Car", "Banknote",
  "TrendingUp", "Layers", "CalendarDays", "Landmark", "Globe", "Wallet", "GraduationCap", "Plane", "Store",
] as const;
export type IconName = (typeof ICON_NAMES)[number];

const QUESTION_TYPES = ["amount", "term", "select", "text", "number", "financing", "choices"] as const;

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "lowercase letters, digits and _");
/** __amount and __term carry the request's amount and term; __what names a page of choices. */
const anyKey = z.union([key, z.enum(["__amount", "__term", "__what"])]);
const text = (max: number) => z.string().trim().min(1).max(max);
const option = text(80);

const questionSchema = z.object({
  key:         anyKey,
  question:    text(200),
  subtext:     z.string().max(300).optional(),
  type:        z.enum(QUESTION_TYPES),
  options:     z.array(option).min(2).max(20).optional(),
  placeholder: z.string().max(80).optional(),
  required:    z.boolean().optional(),
  // financing: price / financing / own contribution on one step
  costKey:     key.optional(),
  costLabel:   z.string().max(60).optional(),
  /** The price's name, by another answer (e.g. purpose Refinance -> "Current property value"). */
  costLabels:  z.object({ key, labels: z.record(option, z.string().max(60)) }).optional(),
  /** Use the split only for these answers; otherwise a plain amount. */
  financeWhen: z.object({ key, values: z.array(option).min(1) }).optional(),
  fallbackQuestion: z.string().max(200).optional(),
  // choices: several pick-one questions on one page
  groups:      z.array(z.object({ key, label: text(80), options: z.array(option).min(2).max(12) })).min(1).max(4).optional(),
});

/** What a client reads before asking (/products/<code>). Never a rate or a return: only a bank's offer has one. */
const line = text(200);
const infoSchema = z.object({
  about:     text(400),
  who:       z.array(line).min(1).max(6),
  rules:     z.array(line).min(1).max(8),
  /** Papers to have ready: what banks ask for on Ficium (portal-api, standard deal stages). */
  papers:    z.array(text(120)).min(1).max(10),
  watch:     z.array(line).min(1).max(8),
  /** Where the rules come from, e.g. "Bank of Mauritius", and the day somebody last checked them. Shown to the client. */
  source:    z.string().max(80).optional(),
  checkedOn: z.iso.date(),
});

const productSchema = z.object({
  code:          z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/),
  productType:   z.enum(PRODUCT_TYPES),
  active:        z.boolean(),
  /** Has a tile on Home. */
  home:          z.boolean().optional(),
  label:         text(40),
  hint:          z.string().max(160),
  icon:          z.enum(ICON_NAMES),
  color:         z.enum(Object.keys(COLORS) as [ColorName, ...ColorName[]]),
  minAmount:     z.number().int().min(0),
  maxAmount:     z.number().int().positive().max(10_000_000_000),
  defaultAmount: z.number().int().min(0),
  /** Currencies it can be asked in; the limits stay in rupees. Rupees only when absent. */
  currencies:    z.array(z.string().regex(/^[A-Z]{3}$/)).min(1).max(10).optional(),
  /** Which of them a client can choose: the one they are paid in, that one or rupees, or any (also when absent).
   *  The database holds to it (loan_currency). */
  currencyRule:  z.enum(["pay", "pay_or_mur", "any"]).optional(),
  /** Said when the loan is not in the currency of the client's pay; the app has its own words when there is none. */
  currencyNote:  z.string().trim().min(1).max(240).optional(),
  minTerm:       z.number().int().min(1),
  maxTerm:       z.number().int().max(600),
  defaultTerm:   z.number().int().min(1),
  /** Above this share financed, the price step suggests a bigger contribution. */
  typicalMaxFinancedPct: z.number().int().min(1).max(100).default(80),
  /** Yearly rate used only to show what a loan might cost each month. The database uses the same one, or 9 when none is set. */
  exampleRatePct: z.number().min(0.1).max(60).optional(),
  /** The most of a client's pay their loans may take, this one included. Not held against the pay when there is none. */
  maxPaySharePct: z.number().int().min(10).max(100).optional(),
  /** Words that open this product from a link, e.g. /requests/new?type=vehicle. */
  aliases:       z.array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)).max(10).default([]),
  /** The admin site wants one before a product is switched on. Optional here, so an older copy still opens. */
  info:          infoSchema.optional(),
  questions:     z.array(questionSchema).max(30),
});

const quizSchema = z.object({
  enabled:   z.boolean(),
  questions: z.array(z.object({
    key: key, question: text(200), subtext: z.string().max(300).optional(),
    options: z.array(z.object({ label: option, score: z.number().int().min(0).max(10) })).min(2).max(6),
  })).min(1).max(8),
  /** Lowest first. A total score up to upToScore lands in that bucket; the last one takes the rest. */
  buckets: z.array(z.object({
    key, label: text(60), blurb: z.string().max(300),
    upToScore: z.number().int().nullable(),
    products: z.array(z.string()).min(1).max(6),
  })).min(1).max(6),
});

const catalogSchema = z.object({
  version:  z.literal(1),
  products: z.array(productSchema).max(60),
  quiz:     quizSchema,
  /** Rupees for one unit of each currency, today. Added by the database, not part of what staff edit. */
  fx:       z.record(z.string(), z.number().positive()).optional(),
});

export type Catalog = z.infer<typeof catalogSchema>;
export type CatalogProduct = z.infer<typeof productSchema>;
export type CatalogQuestion = z.infer<typeof questionSchema>;



/** Rules a schema can't express. Each problem is one plain sentence; none means valid. */
export function catalogProblems(c: Catalog): string[] {
  const out: string[] = [];
  const codes = new Set<string>();
  const aliases = new Set<string>();
  for (const p of c.products) {
    const at = `${p.label} (${p.code})`;
    if (codes.has(p.code)) out.push(`${at}: the code is used twice.`);
    codes.add(p.code);
    if (p.minAmount > p.maxAmount) out.push(`${at}: the minimum amount is above the maximum.`);
    if (p.defaultAmount < p.minAmount || p.defaultAmount > p.maxAmount) out.push(`${at}: the default amount is outside the limits.`);
    if (p.minTerm > p.maxTerm) out.push(`${at}: the shortest term is above the longest.`);
    if (p.defaultTerm < p.minTerm || p.defaultTerm > p.maxTerm) out.push(`${at}: the default term is outside the limits.`);
    for (const a of p.aliases) {
      if (aliases.has(a)) out.push(`${at}: the link word "${a}" is used by another product.`);
      aliases.add(a);
    }
    const keys = new Set<string>();
    const answerKeys = (q: CatalogQuestion) => q.type === "choices" ? (q.groups ?? []).map(g => g.key)
      : q.type === "financing" ? [q.key, q.costKey ?? "", "deposit_amount"] : [q.key];
    for (const [i, q] of p.questions.entries()) {
      const qa = `${at}, question ${i + 1}`;
      for (const k of answerKeys(q)) {
        if (k && keys.has(k)) out.push(`${qa}: the field "${k}" is asked twice.`);
        keys.add(k);
      }
      if (q.type === "select" && !q.options?.length) out.push(`${qa}: a pick-one question needs options.`);
      if (q.type === "choices" && !q.groups?.length) out.push(`${qa}: a page of choices needs at least one group.`);
      if (q.type === "financing" && !q.costKey) out.push(`${qa}: the price step needs a field for the price.`);
      if ((q.type === "amount" || q.type === "financing") && q.key !== "__amount") out.push(`${qa}: the amount must use the field __amount.`);
      if (q.type === "term" && q.key !== "__term") out.push(`${qa}: the term must use the field __term.`);
      if (q.type !== "amount" && q.type !== "financing" && q.key === "__amount") out.push(`${qa}: __amount is only for the amount.`);
    }
  }
  if (c.products.filter(p => p.active).length === 0) out.push("At least one product must be offered.");
  const buckets = c.quiz.buckets;
  buckets.forEach((b, i) => {
    const last = i === buckets.length - 1;
    if (!last && b.upToScore === null) out.push(`Quiz result "${b.label}": only the last result can take every remaining score.`);
    if (i > 0 && b.upToScore !== null && buckets[i - 1].upToScore !== null && b.upToScore <= buckets[i - 1].upToScore!)
      out.push(`Quiz result "${b.label}": scores must go up from one result to the next.`);
    for (const code of b.products) if (!codes.has(code)) out.push(`Quiz result "${b.label}": unknown product "${code}".`);
  });
  if (buckets.length && buckets[buckets.length - 1].upToScore !== null) out.push("The last quiz result must take every remaining score.");
  return out;
}

/**
 * Reads a catalogue from the server. Returns null if it isn't a valid catalogue,
 * so the caller falls back to the built-in one rather than show a broken form.
 */
export function parseCatalog(raw: unknown): Catalog | null {
  const r = catalogSchema.safeParse(raw);
  if (!r.success) return null;
  return catalogProblems(r.data).length === 0 ? r.data : null;
}
