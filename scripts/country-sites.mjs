/**
 * Checks VITE_COUNTRY_SITES: the countries whose clients' data must stay there, each with its own address, API and
 * sign-in (docs/COUNTRY_SITES.md). Used when the web page's config is written and when the phone app is built, so a
 * wrong address stops there. Public values only.
 */
const FIELDS = ["country", "name", "appUrl", "apiUrl", "supabaseUrl", "supabasePublishableKey", "portalUrl"];
const OPTIONAL = ["apiUrl", "portalUrl"];

function origin(at, value) {
  let u;
  try { u = new URL(value); } catch { throw new Error(`${at} is not a URL`); }
  if (u.protocol !== "https:") throw new Error(`${at} must be https`);
  if (u.username || u.password) throw new Error(`${at} must not contain credentials`);
  return u.origin;
}

/** A Supabase key that may be public, or an error. */
export function publishableKey(name, value) {
  if (/^sb_secret_/.test(value)) throw new Error(`${name} is a Supabase SECRET key; refusing to publish it`);
  if (value.split(".").length === 3) {
    // Legacy JWT key: only the anon role is public.
    let role;
    try {
      role = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8")).role;
    } catch { throw new Error(`${name} is not a valid key`); }
    if (role !== "anon") throw new Error(`${name} has role "${role}"; only the anon key may be published`);
  } else if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error(`${name} is not a Supabase publishable key`);
  }
  return value;
}

export function countrySites(json) {
  if (!json?.trim()) return [];
  let list;
  try { list = JSON.parse(json); } catch { throw new Error("VITE_COUNTRY_SITES is not JSON"); }
  if (!Array.isArray(list)) throw new Error("VITE_COUNTRY_SITES must be a list");
  const sites = list.map((s, i) => {
    const at = `VITE_COUNTRY_SITES[${i}]`;
    if (!s || typeof s !== "object") throw new Error(`${at} is not a site`);
    const unknown = Object.keys(s).filter((k) => !FIELDS.includes(k));
    if (unknown.length) throw new Error(`${at} has unknown fields: ${unknown.join(", ")}`);
    for (const k of FIELDS) if (typeof s[k] !== "string" && !(OPTIONAL.includes(k) && s[k] === undefined)) throw new Error(`${at}.${k} is missing`);
    if (!/^[A-Z]{2}$/.test(s.country)) throw new Error(`${at}.country must be two capital letters`);
    if (!s.name.trim()) throw new Error(`${at}.name is empty`);
    const appUrl = origin(`${at}.appUrl`, s.appUrl);
    return {
      country: s.country,
      name: s.name.trim(),
      appUrl,
      apiUrl: s.apiUrl ? origin(`${at}.apiUrl`, s.apiUrl) : appUrl,
      supabaseUrl: origin(`${at}.supabaseUrl`, s.supabaseUrl),
      supabasePublishableKey: publishableKey(`${at}.supabasePublishableKey`, s.supabasePublishableKey),
      ...(s.portalUrl ? { portalUrl: origin(`${at}.portalUrl`, s.portalUrl) } : {}),
    };
  });
  // Two countries on one server or database would defeat the purpose.
  for (const k of ["country", "appUrl", "apiUrl", "supabaseUrl"]) {
    const seen = sites.map((s) => s[k]);
    if (new Set(seen).size !== seen.length) throw new Error(`VITE_COUNTRY_SITES: two sites have the same ${k}`);
  }
  return sites;
}
