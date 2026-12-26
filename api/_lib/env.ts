/**
 * api/_lib/env.ts
 * ─────────────────────────────────────────────────────────────
 * Centralised environment variable access for all API routes.
 * One place to change, one place to audit.
 * Works in both Node.js (Vercel serverless) and Edge runtimes.
 */

function getEnv(key: string): string {
  // Node.js runtime (Vercel serverless / local)
  const nodeVal = (globalThis as any).process?.env?.[key];
  if (nodeVal) return nodeVal;
  // Edge runtime (Vercel Edge Functions)
  const edgeVal = (globalThis as any)[key];
  if (edgeVal) return edgeVal;
  return "";
}

const warnedLegacy = new Set<string>();

/** The production App DB. Its service_role key bypasses every RLS policy on borrower data. */
export const PRODUCTION_SUPABASE_REF = "wixfhjlsjkiwfvqewvmt";

/**
 * The service_role key, except in a Vercel preview pointed at the production database: preview
 * deployments run unreviewed branch code, so they must never hold the key to live borrower data.
 * Returns "" there (callers already treat a missing key as "not configured" and refuse the call).
 * A preview pointed at a separate staging project keeps working.
 */
export function serviceKeyFor(vercelEnv: string, supabaseUrl: string, key: string): string {
  if (!key) return "";
  if (vercelEnv === "preview" && supabaseUrl.includes(`${PRODUCTION_SUPABASE_REF}.supabase.co`)) {
    console.error("[env] refusing SUPABASE_SERVICE_ROLE_KEY: preview deployment pointed at the production DB");
    return "";
  }
  return key;
}

/**
 * TEMPORARY read of a server secret still stored under a VITE_ name in Vercel. Vite inlines only
 * VITE_ variables that browser code references, and CI forbids any such reference in src/, so the
 * value is not in the bundle; the name is still wrong. Rename it in Vercel/Doppler (drop VITE_),
 * then delete this function: every call site already prefers the server name.
 */
function legacyViteName(key: string): string {
  const v = getEnv(key);
  if (v && !warnedLegacy.has(key)) {
    warnedLegacy.add(key);
    console.warn(`[env] ${key} is set: rename it to ${key.replace(/^VITE_/, "")} (server secrets must not use VITE_ names)`);
  }
  return v;
}

const DEFAULT_KYC_REGION = "ap-south-1";
const DEFAULT_FACE_COLLECTION = "ficium-kyc-faces";

/** An AWS region name, or the KYC default. A malformed value fails closed rather than calling a
 *  region nobody chose. */
function awsRegion(key: string): string {
  const v = getEnv(key).trim();
  if (!v) return DEFAULT_KYC_REGION;
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(v)) throw new Error(`${key} is not an AWS region: "${v}"`);
  return v;
}

/** Rekognition collection id (AWS allows [a-zA-Z0-9_.-], 1–255). */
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

function faceCollectionId(): string {
  const v = getEnv("KYC_FACE_COLLECTION_ID").trim();
  if (!v) return DEFAULT_FACE_COLLECTION;
  if (!/^[a-zA-Z0-9_.-]{1,255}$/.test(v)) throw new Error(`KYC_FACE_COLLECTION_ID is invalid: "${v}"`);
  return v;
}

export const Env = {
  anthropicApiKey:    () => getEnv("ANTHROPIC_API_KEY"),
  supabaseUrl:        () => getEnv("VITE_SUPABASE_URL") || getEnv("SUPABASE_URL"),
  /** Public by design (it is in the web page too). What the borrower API uses, with the borrower's own token. */
  supabasePublishableKey: () => getEnv("SUPABASE_PUBLISHABLE_KEY") || getEnv("VITE_SUPABASE_PUBLISHABLE_KEY"),
  supabaseServiceKey: () => serviceKeyFor(
    getEnv("VERCEL_ENV"),
    getEnv("VITE_SUPABASE_URL") || getEnv("SUPABASE_URL"),
    getEnv("SUPABASE_SERVICE_ROLE_KEY"),
  ),
  resendApiKey:       () => getEnv("RESEND_API_KEY"),
  /** Who emails come from. Optional: Ficium <no-reply@ficium.net>, whose domain must be verified with Resend. */
  emailFrom:          () => getEnv("EMAIL_FROM"),
  awsAccessKeyId:     () => getEnv("AWS_ACCESS_KEY_ID")     || legacyViteName("VITE_AWS_ACCESS_KEY_ID"),
  awsSecretAccessKey: () => getEnv("AWS_SECRET_ACCESS_KEY") || legacyViteName("VITE_AWS_SECRET_ACCESS_KEY"),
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

/** Throws at startup if a required var is missing — fail fast, fail loud */
export function requireEnv(...keys: Array<keyof typeof Env>): void {
  const missing = keys.filter((k) => !Env[k]());
  if (missing.length) {
    throw new Error(`Missing required env vars: ${missing.join(", ")}`);
  }
}
