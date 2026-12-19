import { describe, expect, it } from "vitest";
import { applyH, homography, isConvexQuad, outputSize, warpQuad } from "./docWarp";

describe("document straightening", () => {
  it("homography maps each corner exactly", () => {
    const from = [{ x: 0, y: 0 }, { x: 99, y: 0 }, { x: 99, y: 49 }, { x: 0, y: 49 }];
    const to = [{ x: 12, y: 8 }, { x: 140, y: 20 }, { x: 130, y: 90 }, { x: 5, y: 70 }];
    const H = homography(from, to);
    from.forEach((p, i) => {
      const q = applyH(H, p);
      expect(q.x).toBeCloseTo(to[i]!.x, 6);
      expect(q.y).toBeCloseTo(to[i]!.y, 6);
    });
  });

  it("output size follows the longer opposite edges and is capped", () => {
    expect(outputSize([{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 320, y: 200 }, { x: 0, y: 190 }]))
      .toEqual({ w: 320, h: 201 });   // right edge: hypot(20, 200) ≈ 201
    const big = outputSize([{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2000 }, { x: 0, y: 2000 }], 2000);
    expect(big).toEqual({ w: 2000, h: 1000 });
  });

  it("warps a tilted square back to a flat one", () => {
    // Source 40×40: white square on black, corners at a slant.
    const W = 40, H = 40, data = new Uint8ClampedArray(W * H * 4);
    const quad = [{ x: 10, y: 6 }, { x: 33, y: 10 }, { x: 30, y: 33 }, { x: 6, y: 30 }];
    const inside = (x: number, y: number) => {
      let c = false;
      for (let i = 0, j = 3; i < 4; j = i++) {
        const a = quad[i]!, b = quad[j]!;
        if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
      }
      return c;
    };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = inside(x, y) ? 255 : 0; const i = (y * W + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
    }
    const out = warpQuad({ data, width: W, height: H }, quad, 20, 20);
    // The interior of the result is all white: the background was cut away.
    let white = 0;
    for (let y = 2; y < 18; y++) for (let x = 2; x < 18; x++) if (out[(y * 20 + x) * 4]! > 200) white++;
    expect(white).toBe(16 * 16);
  });

  it("rejects crossed or folded corners", () => {
    expect(isConvexQuad([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }])).toBe(true);
    expect(isConvexQuad([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 0 }, { x: 0, y: 10 }])).toBe(false);
    expect(isConvexQuad([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 10 }])).toBe(false);
  });
});
