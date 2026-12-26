import { beforeEach, describe, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({
  on: {} as Record<string, (e: never) => void>,
  launch: undefined as { url: string } | undefined,
  minimizeApp: vi.fn(async () => {}),
}));
vi.mock("./runtime", () => ({ isNativeApp: () => true }));
vi.mock("@capacitor/app", () => ({ App: {
  addListener: async (name: string, listener: (e: never) => void) => { app.on[name] = listener; },
  getLaunchUrl: async () => app.launch,
  minimizeApp: app.minimizeApp,
} }));
const handleDeepLink = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./deepLinks", () => ({ handleDeepLink }));

import { bootstrapNative } from "./bootstrap";

const router = { navigate: vi.fn() };
const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
const press = (canGoBack: boolean) => app.on.backButton({ canGoBack } as never);

beforeEach(async () => {
  app.on = {}; app.launch = undefined;
  [app.minimizeApp, handleDeepLink, back].forEach((f) => f.mockClear());
  window.history.replaceState(null, "", "/requests");
});

describe("Android's back button", () => {
  it("goes back inside the app, and leaves it from Home or when there is nothing behind", async () => {
    await bootstrapNative(router);
    press(true);
    expect(back).toHaveBeenCalledTimes(1);
    window.history.replaceState(null, "", "/dashboard");
    press(true);
    press(false);
    expect(back).toHaveBeenCalledTimes(1);
    expect(app.minimizeApp).toHaveBeenCalledTimes(2);
  });

  it("works while the link that started the app is still being opened", async () => {
    app.launch = { url: "https://app.ficium.net/auth/reset-password#x" };
    handleDeepLink.mockReturnValueOnce(new Promise(() => {})); // never finishes
    await bootstrapNative(router);
    press(false);
    expect(app.minimizeApp).toHaveBeenCalledTimes(1);
  });
});

it("opens a link once when the phone reports it twice, and again when it is tapped again", async () => {
  vi.useFakeTimers();
  try {
    const url = "https://app.ficium.net/requests/r1?tab=bids";
    app.launch = { url };
    await bootstrapNative(router);
    app.on.appUrlOpen({ url } as never);
    expect(handleDeepLink).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    app.on.appUrlOpen({ url } as never);
    expect(handleDeepLink).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});
