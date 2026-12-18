import { describe, expect, it } from "vitest";
import { frameRect, frameToVideo } from "./DocumentCapture";

describe("document frame", () => {
  it("fits a card frame inside a portrait phone screen", () => {
    const f = frameRect(390, 844, 85.6 / 54);
    expect(f.w).toBeCloseTo(390 * 0.88);
    expect(f.w / f.h).toBeCloseTo(85.6 / 54);
    expect(f.x).toBeCloseTo((390 - f.w) / 2);
  });

  it("limits an A4 frame by height on a short screen", () => {
    const f = frameRect(800, 400, 210 / 297);
    expect(f.h).toBeCloseTo(400 * 0.62);
    expect(f.w / f.h).toBeCloseTo(210 / 297);
  });

  it("maps the frame to camera pixels under object-fit: cover", () => {
    // 1920x1080 landscape camera on a 390x844 portrait screen: scaled by
    // 844/1080, the sides are cropped off-screen.
    const frame = frameRect(390, 844, 85.6 / 54);
    const r = frameToVideo(frame, 390, 844, 1920, 1080);
    const scale = 844 / 1080;
    expect(r.sw).toBeCloseTo(frame.w / scale);
    expect(r.sh).toBeCloseTo(frame.h / scale);
    expect(r.sx + r.sw / 2).toBeCloseTo(960);   // centred in the video
    expect(r.sy + r.sh / 2).toBeCloseTo(540);
  });

  it("never reads outside the video", () => {
    const r = frameToVideo({ x: -50, y: -50, w: 2000, h: 2000 }, 400, 400, 640, 480);
    expect(r.sx).toBeGreaterThanOrEqual(0);
    expect(r.sy).toBeGreaterThanOrEqual(0);
    expect(r.sx + r.sw).toBeLessThanOrEqual(640);
    expect(r.sy + r.sh).toBeLessThanOrEqual(480);
  });
});
