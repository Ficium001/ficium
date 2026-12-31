import { afterEach, beforeEach, expect, it, vi } from "vitest";
const post = vi.hoisted(() => vi.fn(async (_path: string, _body: { events: unknown[] }) => ({ data: null, error: null })));
vi.mock("@/shared/lib/api", () => ({ api: { post } }));
import { count, sendCounts } from "./count";

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); post.mockClear(); });
afterEach(() => { sendCounts(); vi.useRealTimers(); });
const sent = () => post.mock.calls.flatMap(([, b]) => b.events);

it("sends what happened a few at a time, one look once, and says when it is the first on this phone", () => {
  count("a", "viewed"); count("a", "viewed"); count("a", "opened"); count("b", "viewed");
  expect(post).not.toHaveBeenCalled();
  vi.advanceTimersByTime(3_000);
  expect(post.mock.calls.map(([path]) => path)).toEqual(["/offer-posts/counts"]);
  expect(sent()).toEqual([{ post: "a", what: "viewed", first: true }, { post: "a", what: "opened" }, { post: "b", what: "viewed", first: true }]);
  vi.advanceTimersByTime(31 * 60_000);
  count("a", "viewed"); vi.advanceTimersByTime(3_000);
  expect(sent().at(-1)).toEqual({ post: "a", what: "viewed" });
});

it("sends at once when the app goes to the background, in lists the server takes", () => {
  for (let i = 0; i < 130; i++) count("c", "shared");
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(post.mock.calls.map(([, b]) => b.events.length)).toEqual([100, 30]);
});
