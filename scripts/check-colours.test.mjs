// @vitest-environment node
import { describe, expect, it } from "vitest";
import { findHardCodedColours } from "./check-colours.mjs";

describe("check-colours", () => {
  it("accepts tokens and white/black overlays", () => {
    expect(findHardCodedColours(`<div className="bg-danger-soft text-fg-muted bg-white/10" style={{ color: "var(--color-primary)", background: "rgba(255,255,255,0.1)" }} />`)).toEqual([]);
  });
  it.each([
    [`color: "#2A1FE6"`, "hex colour"],
    [`color: "#fff"`, "hex colour"],
    [`boxShadow: "0 0 0 2px rgba(42,31,230,0.2)"`, "rgb() colour"],
    [`className="text-red-600"`, "Tailwind palette class"],
    [`className="hover:bg-emerald-50"`, "Tailwind palette class"],
  ])("refuses %s", (src, why) => {
    expect(findHardCodedColours(src)[0]?.why).toBe(why);
  });
  it("ignores comments and in-page anchors", () => {
    expect(findHardCodedColours(`// was #2A1FE6\nconst id = "#section-2";`)).toEqual([]);
  });
});
