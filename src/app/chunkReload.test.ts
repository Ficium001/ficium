import { describe, it, expect, vi, beforeEach } from "vitest";
import { isChunkError, reloadForNewVersion } from "./chunkReload";

const reload = vi.fn();
beforeEach(() => {
  sessionStorage.clear();
  reload.mockReset();
  Object.defineProperty(window, "location", { value: { ...window.location, reload }, writable: true });
});

describe("reload for a new build", () => {
  it("recognises a missing page file", () => {
    expect(isChunkError(new TypeError("Failed to fetch dynamically imported module: /assets/NewRequest-abc.js"))).toBe(true);
    expect(isChunkError(new Error("Cannot read properties of undefined"))).toBe(false);
  });
  it("reloads once a minute at most, so every deploy gets its reload but never a loop", () => {
    expect(reloadForNewVersion(1_000_000)).toBe(true);
    expect(reloadForNewVersion(1_030_000)).toBe(false);
    expect(reloadForNewVersion(1_070_000)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
