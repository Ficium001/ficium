/**
 * api/_lib/env.ts
 * ─────────────────────────────────────────────────────────────
 * Every setting the API reads, in one place. INSTALLATION.md says what each is for.
 */

const getEnv = (key: string): string => process.env[key] ?? "";

const DEFAULT_KYC_REGION = "ap-south-1";
const DEFAULT_FACE_COLLECTION = "ficium-kyc-faces";

/** Set on a country's own site only (docs/COUNTRY_SITES.md). There, nothing that sends data abroad has a default. */
function siteCountry(): string {
  const v = getEnv("SITE_COUNTRY").trim();
  if (v && !/^[A-Z]{2}$/.test(v)) throw new Error(`SITE_COUNTRY must be two capital letters: "${v}"`);
  return v;
}
/** A service outside the country: on for the main site, and on a country's site only when someone said "true". */
const outside = (key: string): boolean => (siteCountry() ? getEnv(key).trim() === "true" : true);

/** An AWS region name, or the KYC default. A malformed value fails closed rather than calling a
 *  region nobody chose. */
function awsRegion(key: string): string {
  const v = getEnv(key).trim();
  if (!v && siteCountry()) throw new Error(`${key} is not set: the site of ${siteCountry()} has no default region`);
  if (!v) return DEFAULT_KYC_REGION;
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(v)) throw new Error(`${key} is not an AWS region: "${v}"`);
  return v;
}

/**
 * Institution portal API base URL (public applications are forwarded there). Set per environment,
 * never defaulted, so production can never send applications to UAT. https only, except Railway
 * private networking (http://<service>.railway.internal[:port]), which is encrypted by Railway.
 */
function portalApiUrl(): string {
  const v = getEnv("PORTAL_API_URL").trim().replace(/\/+$/, "");
  if (!v) return "";
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error(`PORTAL_API_URL is not a URL: "${v}"`);
  }
  const internal = u.protocol === "http:" && u.hostname.endsWith(".railway.internal");
  if ((u.protocol !== "https:" && !internal) || u.username || u.password || u.search || u.hash) {
    throw new Error(`PORTAL_API_URL must be https (or http on *.railway.internal), with no credentials: "${v}"`);
  }
  return v;
}

/** Rekognition collection id (AWS allows [a-zA-Z0-9_.-], 1–255). */
function faceCollectionId(): string {
  const v = getEnv("KYC_FACE_COLLECTION_ID").trim();
  if (!v && siteCountry()) throw new Error("KYC_FACE_COLLECTION_ID is not set");
  if (!v) return DEFAULT_FACE_COLLECTION;
  if (!/^[a-zA-Z0-9_.-]{1,255}$/.test(v)) throw new Error(`KYC_FACE_COLLECTION_ID is invalid: "${v}"`);
  return v;
}

export const Env = {
  siteCountry,
  /** AI outside the country may see clients' messages and documents. Off: no key, so nothing can be sent. */
  aiAllowed:          () => outside("AI_ENABLED"),
  emailAllowed:       () => outside("EMAIL_ENABLED"),
  anthropicApiKey:    () => (outside("AI_ENABLED") ? getEnv("ANTHROPIC_API_KEY") : ""),
  supabaseUrl:        () => getEnv("VITE_SUPABASE_URL") || getEnv("SUPABASE_URL"),
  /** Public by design (it is in the web page too). What the borrower API uses, with the borrower's own token. */
  supabasePublishableKey: () => getEnv("SUPABASE_PUBLISHABLE_KEY") || getEnv("VITE_SUPABASE_PUBLISHABLE_KEY"),
  /** Bypasses the database's row rules: for our own work, never to answer for a client. */
  supabaseServiceKey: () => getEnv("SUPABASE_SERVICE_ROLE_KEY"),
  resendApiKey:       () => getEnv("RESEND_API_KEY"),
  /** Who emails come from. Optional: Ficium <no-reply@ficium.net>, whose domain must be verified with Resend. */
  emailFrom:          () => getEnv("EMAIL_FROM"),
  awsAccessKeyId:     () => getEnv("AWS_ACCESS_KEY_ID"),
  awsSecretAccessKey: () => getEnv("AWS_SECRET_ACCESS_KEY"),
  // KYC on AWS Rekognition, set per environment so UAT and production never share a face collection
  // or a region by accident. Defaults are today's values (UAT). Face Liveness is offered in fewer
  // regions than the rest of Rekognition (not Singapore), hence its own setting.
  kycAwsRegion:        () => awsRegion("KYC_AWS_REGION"),
  kycLivenessRegion:   () => awsRegion("KYC_LIVENESS_REGION"),
  kycFaceCollectionId: () => faceCollectionId(),
  internalApiSecret:  () => getEnv("INTERNAL_API_SECRET"),
  appServiceSecret:   () => getEnv("APP_SERVICE_SECRET"),
  isProduction:       () => getEnv("NODE_ENV") === "production",
  // Base URL for links in emails (e.g. https://app-uat.ficium.net). Optional: see appBaseUrl().
  publicAppUrl:       () => getEnv("PUBLIC_APP_URL"),
  // Native app shell origins allowed to call /api (see _lib/cors.ts). Empty = built-in defaults.
  corsAllowedOrigins: () => getEnv("CORS_ALLOWED_ORIGINS").split(",").map((o) => o.trim()).filter(Boolean),
  // Integration contract v1 (ficium-integration). Comma-separated verify keys allow rotation.
  integrationI2bVerifyKeys: () => getEnv("INTEGRATION_I2B_VERIFY_KEYS").split(",").map((k) => k.trim()).filter(Boolean),
  integrationB2iSigningKey: () => getEnv("INTEGRATION_B2I_SIGNING_KEY"),
  integrationPeerUrl:       () => getEnv("INTEGRATION_PEER_URL"),
  // Banks with their own copy of the bank API (see _lib/integration/banks.ts). Empty: they all share one.
  banksOwnApi:              () => getEnv("BANKS_OWN_API"),
  bankCountries:            () => getEnv("BANK_COUNTRIES"),
  bankApiUrl:               () => getEnv("BANK_API_URL"),
  bankKeyRoots:             () => getEnv("BANK_KEY_ROOT").split(",").map((k) => k.trim()).filter(Boolean),
  // Step 5: the acceptance call. OFF unless "true". Its own key, separate from the event keys.
  integrationAcceptanceEnabled: () => getEnv("INTEGRATION_ACCEPTANCE_ENABLED") === "true",
  integrationAcceptSigningKey:  () => getEnv("INTEGRATION_ACCEPT_SIGNING_KEY"),
  integrationAcceptUrl:         () => getEnv("INTEGRATION_ACCEPT_URL"),
  // Contract 1.6: answering a bank's document request. OFF unless "true". Same key as acceptance
  // (same caller). URL = https://<interface>/integration/v1/deal-documents/uploads
  integrationDocumentsEnabled:  () => getEnv("INTEGRATION_DOCUMENTS_ENABLED") === "true",
  integrationDocumentsUrl:      () => getEnv("INTEGRATION_DOCUMENTS_URL"),
  cronSecret:               () => getEnv("CRON_SECRET"),
  portalApiUrl:             () => portalApiUrl(),
  /**
   * Account closure: years regulated records are kept after an account is closed.
   * Closure is OFF unless this is a whole number of at least 7 (FIAMLA minimum).
   */
  accountClosureRetentionYears: (): number | null => {
    const raw = getEnv("ACCOUNT_CLOSURE_RETENTION_YEARS").trim();
    if (!/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return n >= 7 && n <= 50 ? n : null;
  },
  /** Verify keys for the app admin site's signed sync calls (comma-separated: rotation). */
  adminSyncVerifyKeys:      () => getEnv("ADMIN_SYNC_VERIFY_KEYS").split(",").map((k) => k.trim()).filter(Boolean),
} as const;

/**
 * Settings without which a part of the app quietly does nothing. The server says so when it starts, and /api/keepalive
 * answers 503, which fails the scheduled check. Names only, and only in the log.
 */
const NEEDED = [
  "ANTHROPIC_API_KEY",                          // Fixie, reading documents, the market page
  "APP_SERVICE_SECRET",                         // our database's calls: emails, reading documents, "ends tomorrow" notices
  "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", // identity checks
  "CRON_SECRET",                                // sending to the banks' side
  "PUBLIC_APP_URL",                             // links in emails
  "RESEND_API_KEY",                             // emails
];
const SITE_NEEDED = ["AI_ENABLED", "EMAIL_ENABLED"];  // "true" or "false": somebody has to decide
export function missingSettings(): string[] {
  if (!siteCountry()) return NEEDED.filter((key) => !getEnv(key));
  const off = [...(outside("AI_ENABLED") ? [] : ["ANTHROPIC_API_KEY"]), ...(outside("EMAIL_ENABLED") ? [] : ["RESEND_API_KEY"])];
  return [
    ...NEEDED.filter((key) => !getEnv(key) && !off.includes(key)),
    ...["KYC_AWS_REGION", "KYC_LIVENESS_REGION", "KYC_FACE_COLLECTION_ID"].filter((key) => !getEnv(key)),
    ...SITE_NEEDED.filter((key) => !["true", "false"].includes(getEnv(key).trim())),
  ];
}
