import { afterEach, describe, expect, it, vi } from "vitest";
import { pathOf, safeMedia, share } from "./offers";
import type { OfferPost } from "../types";

const car: OfferPost = { id: "7b1d9f5e-0000-4000-8000-000000000001", category: "vehicle", product: "leasing", title: "A car", text: "Say which car." };
afterEach(() => vi.unstubAllGlobals());

describe("offers", () => {
  it("shows pictures and videos from Ficium's own media host only", () => {
    expect(safeMedia("https://media-uat.ficium.net/offers/x.webp")).toBe("https://media-uat.ficium.net/offers/x.webp");
    for (const url of [undefined, "http://media.ficium.net/offers/x.png", "https://media.ficium.net.evil.com/offers/x.png", "https://media.ficium.net/other/x.png", "https://evil.example.com/offers/x.png"]) {
      expect(safeMedia(url), url).toBeUndefined();
    }
  });

  it("shares the page of the offer, and says how: nothing when they closed the sheet", async () => {
    const writeText = vi.fn(async (_: string) => undefined), sheet = vi.fn(async (_: object) => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await share(car)).toBe("copied");
    expect(writeText.mock.calls[0]![0].endsWith(pathOf(car))).toBe(true);
    expect(pathOf(car)).toBe("/products/leasing?offer=7b1d9f5e-0000-4000-8000-000000000001");
    vi.stubGlobal("navigator", { share: sheet });
    expect(await share(car)).toBe("sheet");
    vi.stubGlobal("navigator", { share: async () => { throw new Error("AbortError"); } });
    expect(await share(car)).toBeNull();
  });
});
