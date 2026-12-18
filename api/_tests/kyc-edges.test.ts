// @vitest-environment node
import { describe, expect, it } from "vitest";
import { detectDocument, orderCorners, allow } from "../_kyc/edges";

type P = { x: number; y: number };

/** Deterministic noise so tests don't flake. */
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); }

function inside(q: P[], x: number, y: number) {
  let c = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const a = q[i]!, b = q[j]!;
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** A "photo": textured background, a document quad, dark text lines on it. */
function photo(w: number, h: number, quad: P[], bg: number, doc: number, seed = 7) {
  const r = rng(seed); const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    let v = bg + (r() - 0.5) * 40 + 15 * Math.sin(x / 9);           // wood-ish grain
    if (inside(quad, x, y)) v = doc + (r() - 0.5) * 10 - ((y % 18) < 3 && (x % 40) < 28 ? 90 : 0);
    px[i] = px[i + 1] = px[i + 2] = Math.max(0, Math.min(255, v)); px[i + 3] = 255;
  }
  return px;
}

const close = (got: P[], want: P[], w: number, h: number, tol = 0.035) =>
  got.forEach((g, i) => { expect(Math.abs(g.x - want[i]!.x / w)).toBeLessThan(tol); expect(Math.abs(g.y - want[i]!.y / h)).toBeLessThan(tol); });

describe("document edge detection", () => {
  it("finds a tilted card on a textured table", async () => {
    const q = [{ x: 140, y: 120 }, { x: 520, y: 160 }, { x: 490, y: 390 }, { x: 110, y: 340 }];
    const got = await detectDocument(photo(640, 480, q, 90, 225), 640, 480);
    expect(got).not.toBeNull(); close(got!, q, 640, 480);
  });

  it("finds a light page on a light background (soft edges)", async () => {
    const q = [{ x: 100, y: 60 }, { x: 380, y: 80 }, { x: 370, y: 560 }, { x: 90, y: 540 }];
    const got = await detectDocument(photo(480, 640, q, 170, 235), 480, 640);
    expect(got).not.toBeNull(); close(got!, q, 480, 640);
  });

  it("returns nothing when there is no document", async () => {
    const none = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    expect(await detectDocument(photo(640, 480, none, 110, 110), 640, 480)).toBeNull();
  });

  it("orders corners clockwise from top-left", () => {
    const o = orderCorners([{ x: 9, y: 8 }, { x: 1, y: 1 }, { x: 1, y: 9 }, { x: 9, y: 2 }]);
    expect(o).toEqual([{ x: 1, y: 1 }, { x: 9, y: 2 }, { x: 9, y: 8 }, { x: 1, y: 9 }]);
  });

  it("rate-limits per IP", () => {
    const t = 1_000_000;
    for (let i = 0; i < 20; i++) expect(allow("198.51.100.1", t)).toBe(true);
    expect(allow("198.51.100.1", t)).toBe(false);
    expect(allow("198.51.100.2", t)).toBe(true);
    expect(allow("198.51.100.1", t + 61_000)).toBe(true);
  });
});
