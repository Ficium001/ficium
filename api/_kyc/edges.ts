/**
 * api/_kyc/edges.ts
 * ─────────────────────────────────────────────────────────────
 * ?action=detect-edges — find the four corners of a document (ID card, bill,
 * permit) in a photo, so the browser can crop and straighten it. The app
 * shell uses the phone's own scanner instead; this serves the browser.
 *
 * In:  { imageB64 } — a JPEG the browser has already shrunk (≤ ~1000 px).
 * Out: { found, corners } — four points as fractions of width/height,
 *      clockwise from top-left. The browser shows them for the borrower to
 *      adjust and does the perspective warp itself at full resolution.
 *
 * Nothing is stored or logged: the image is only read in memory. OpenCV runs
 * as WebAssembly (no native build), loaded once on first use.
 *
 * Open before sign-in (signup scan), so it is size-capped and rate-limited
 * per IP. It costs only CPU on our server: no storage, no paid API.
 */

import { createRequire } from "node:module";
import jpeg from "jpeg-js";

export type Point = { x: number; y: number };
export type EdgesResult = { found: boolean; corners: Point[] | null };

const MAX_B64 = 1_500_000;          // ~1.1 MB of JPEG
const MAX_PIXELS = 1600 * 1600;
const WORK_SIZE = 640;              // detection resolution (long side)
const MIN_AREA = 0.12;              // a document fills at least 12% of the photo

/* ── OpenCV (wasm), loaded once ─────────────────────────────── */

// The Emscripten module is a "thenable" that resolves to itself: awaiting or
// returning it from an async function loops forever. So it is never awaited;
// we wait for its runtime and hand it back wrapped.
 
let cvReady: Promise<{ cv: any }> | null = null;
// Returns { cv }, never cv itself: an async function's return value is awaited too.
 
async function loadCv(): Promise<{ cv: any }> {
  cvReady ??= (async () => {
    // Plain require (listed in knip ignoreDependencies, which cannot see it): the package is CommonJS (Emscripten), and loading it
    // through ESM interop or a bundler's transform breaks its start-up.
     
    const cv: any = createRequire(import.meta.url)("@techstark/opencv-js");
    if (!cv) throw new Error("OpenCV module not found");
    if (!cv.Mat) {
      await new Promise<void>((resolve, reject) => {
        const started = Date.now();
        cv.onRuntimeInitialized = () => resolve();
        const poll = setInterval(() => {   // in case it initialised before we hooked in
          if (cv.Mat) { clearInterval(poll); resolve(); }
          else if (Date.now() - started > 15_000) { clearInterval(poll); reject(new Error("OpenCV did not start")); }
        }, 25);
      });
    }
    return { cv };
  })();
  try {
    return await cvReady;
  } catch (e) {
    cvReady = null;   // let the next request try again
    throw e;
  }
}

/* ── geometry ───────────────────────────────────────────────── */

/** Clockwise from top-left: TL has the smallest x+y, BR the largest, TR the smallest y−x… */
export function orderCorners(pts: Point[]): Point[] {
  const bySum = [...pts].sort((a, b) => a.x + a.y - (b.x + b.y));
  const byDiff = [...pts].sort((a, b) => a.y - a.x - (b.y - b.x));
  return [bySum[0]!, byDiff[0]!, bySum[3]!, byDiff[3]!];
}

function polygonArea(p: Point[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length;
    a += p[i]!.x * p[j]!.y - p[j]!.x * p[i]!.y;
  }
  return Math.abs(a) / 2;
}

/* ── detection ──────────────────────────────────────────────── */

/** Corners of the largest plausible document in an RGBA image, or null. */
export async function detectDocument(rgba: Uint8Array, width: number, height: number): Promise<Point[] | null> {
  const { cv } = await loadCv();
  const mats: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(m: T) => { mats.push(m); return m; };
  try {
    const src = keep(cv.matFromImageData({ data: rgba, width, height }));
    const scale = Math.min(1, WORK_SIZE / Math.max(width, height));
    const small = keep(new cv.Mat());
    cv.resize(src, small, new cv.Size(Math.round(width * scale), Math.round(height * scale)), 0, 0, cv.INTER_AREA);
    const gray = keep(new cv.Mat());
    cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);

    const total = small.cols * small.rows;
    const kernel = keep(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)));
    let best: Point[] | null = null;
    let bestArea = 0;

    // Two edge maps: strong edges (most photos) and softer ones (a light card on a light table).
    for (const [lo, hi] of [[50, 150], [20, 60]] as const) {
      const edges = keep(new cv.Mat());
      cv.Canny(gray, edges, lo, hi);
      cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, kernel);   // join broken borders
      const contours = keep(new cv.MatVector());
      const hierarchy = keep(new cv.Mat());
      cv.findContours(edges, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

      for (let i = 0; i < contours.size(); i++) {
        const c = contours.get(i);
        try {
          const area = cv.contourArea(c);
          if (area < MIN_AREA * total || area <= bestArea) continue;
          const peri = cv.arcLength(c, true);
          const approx = new cv.Mat();
          try {
            cv.approxPolyDP(c, approx, 0.02 * peri, true);
            let quad: Point[] | null = null;
            if (approx.rows === 4 && cv.isContourConvex(approx)) {
              quad = [];
              for (let k = 0; k < 4; k++) quad.push({ x: approx.data32S[k * 2], y: approx.data32S[k * 2 + 1] });
            } else {
              // Rounded card corners or a thumb on the edge: fall back to the
              // tightest rotated rectangle, if it hugs the contour well.
              const rect = cv.minAreaRect(c);
              const rectArea = rect.size.width * rect.size.height;
              if (rectArea > 0 && area / rectArea > 0.85) {
                quad = cv.RotatedRect.points(rect).map((p: Point) => ({ x: p.x, y: p.y }));
              }
            }
            if (quad && polygonArea(quad) >= MIN_AREA * total) {
              best = quad;
              bestArea = area;
            }
          } finally {
            approx.delete();
          }
        } finally {
          c.delete();
        }
      }
      if (best) break;   // strong edges found it: don't let soft edges override
    }

    if (!best) return null;
    return orderCorners(best).map((p) => ({
      x: Math.min(1, Math.max(0, p.x / small.cols)),
      y: Math.min(1, Math.max(0, p.y / small.rows)),
    }));
  } finally {
    for (const m of mats) m.delete();
  }
}

/* ── rate limit (per replica, per IP; CPU only, so in memory is enough) ─ */

const WINDOW_MS = 60_000;
const PER_WINDOW = 20;
const hits = new Map<string, { n: number; t: number }>();

export function allow(ip: string, now = Date.now()): boolean {
  const h = hits.get(ip);
  if (!h || now - h.t > WINDOW_MS) {
    if (hits.size > 10_000) hits.clear();   // bound memory under a flood
    hits.set(ip, { n: 1, t: now });
    return true;
  }
  h.n += 1;
  return h.n <= PER_WINDOW;
}

function clientIp(req: any): string {
  const fwd = String(req.headers?.["x-forwarded-for"] ?? "");
  return fwd.split(",")[0]!.trim() || "unknown";
}

/* ── handler ────────────────────────────────────────────────── */

export async function edgesHandler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!allow(clientIp(req))) return res.status(429).json({ error: "Too many requests" });

  const b64 = req.body?.imageB64;
  if (typeof b64 !== "string" || b64.length === 0 || b64.length > MAX_B64) {
    return res.status(400).json({ error: "imageB64 (JPEG, ≤ 1 MB) required" });
  }
  try {
    const buf = Buffer.from(b64, "base64");
    if (buf[0] !== 0xff || buf[1] !== 0xd8) return res.status(400).json({ error: "JPEG required" });
    const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 64 });
    const corners = await detectDocument(img.data, img.width, img.height);
    const out: EdgesResult = { found: !!corners, corners };
    return res.status(200).json(out);
  } catch (e) {
    // A bad image is not an error worth surfacing: the borrower adjusts by hand.
    console.warn("[kyc-edges]", e instanceof Error ? e.message.slice(0, 120) : "failed");
    return res.status(200).json({ found: false, corners: null } satisfies EdgesResult);
  }
}
