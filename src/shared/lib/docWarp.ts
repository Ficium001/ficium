/**
 * @module shared/lib/docWarp
 * Straighten a photographed document: map the four corners the borrower
 * confirmed onto a flat rectangle (a perspective warp), at full resolution,
 * on the device. Pure functions, no DOM, so they are unit-tested.
 */

export type Pt = { x: number; y: number };

/** Output size: the longer of each pair of opposite edges, capped on the long side. */
export function outputSize(c: Pt[], maxSide = 2000): { w: number; h: number } {
  const d = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  let w = Math.max(d(c[0]!, c[1]!), d(c[3]!, c[2]!));
  let h = Math.max(d(c[0]!, c[3]!), d(c[1]!, c[2]!));
  const k = Math.min(1, maxSide / Math.max(w, h));
  w = Math.max(1, Math.round(w * k));
  h = Math.max(1, Math.round(h * k));
  return { w, h };
}

/** Solve an 8×8 linear system (Gaussian elimination with partial pivoting). */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r]![i]!) > Math.abs(a[p]![i]!)) p = r;
    [a[i], a[p]] = [a[p]!, a[i]!];
    [b[i], b[p]] = [b[p]!, b[i]!];
    const piv = a[i]![i]!;
    if (Math.abs(piv) < 1e-12) throw new Error("degenerate corners");
    for (let r = i + 1; r < n; r++) {
      const f = a[r]![i]! / piv;
      for (let c = i; c < n; c++) a[r]![c]! -= f * a[i]![c]!;
      b[r]! -= f * b[i]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i]!;
    for (let c = i + 1; c < n; c++) s -= a[i]![c]! * x[c]!;
    x[i] = s / a[i]![i]!;
  }
  return x;
}

/**
 * Homography H (row-major, h33 = 1) taking each `from` point to the matching
 * `to` point.
 */
export function homography(from: Pt[], to: Pt[]): number[] {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]!;
    const { x: u, y: v } = to[i]!;
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  return [...solve(a, b), 1];
}

export function applyH(h: number[], p: Pt): Pt {
  const w = h[6]! * p.x + h[7]! * p.y + h[8]!;
  return { x: (h[0]! * p.x + h[1]! * p.y + h[2]!) / w, y: (h[3]! * p.x + h[4]! * p.y + h[5]!) / w };
}

/**
 * Warp the quad `corners` (pixels in `src`, clockwise from top-left) to a
 * flat w×h image. Bilinear sampling; pixels outside the source are white.
 */
export function warpQuad(
  src: { data: Uint8ClampedArray; width: number; height: number },
  corners: Pt[],
  w: number, h: number,
): Uint8ClampedArray<ArrayBuffer> {
  // Map output → source (inverse), so every output pixel is filled once.
  const H = homography([{ x: 0, y: 0 }, { x: w - 1, y: 0 }, { x: w - 1, y: h - 1 }, { x: 0, y: h - 1 }], corners);
  const out = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  const { data, width: sw, height: sh } = src;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = H[6]! * x + H[7]! * y + H[8]!;
      const fx = (H[0]! * x + H[1]! * y + H[2]!) / d;
      const fy = (H[3]! * x + H[4]! * y + H[5]!) / d;
      const o = (y * w + x) * 4;
      if (fx < 0 || fy < 0 || fx > sw - 1 || fy > sh - 1) {
        out[o] = out[o + 1] = out[o + 2] = 255; out[o + 3] = 255;
        continue;
      }
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const x1 = Math.min(x0 + 1, sw - 1), y1 = Math.min(y0 + 1, sh - 1);
      const ax = fx - x0, ay = fy - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      for (let k = 0; k < 3; k++) {
        const top = data[i00 + k]! * (1 - ax) + data[i10 + k]! * ax;
        const bot = data[i01 + k]! * (1 - ax) + data[i11 + k]! * ax;
        out[o + k] = top * (1 - ay) + bot * ay;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}

/** True if the four points form a convex quad (no crossed or folded corners). */
export function isConvexQuad(c: Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = c[i]!, b = c[(i + 1) % 4]!, d = c[(i + 2) % 4]!;
    const z = (b.x - a.x) * (d.y - b.y) - (b.y - a.y) * (d.x - b.x);
    if (Math.abs(z) < 1e-9) return false;
    const s = Math.sign(z);
    if (sign === 0) sign = s; else if (s !== sign) return false;
  }
  return true;
}
