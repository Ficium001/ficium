/**
 * The phone app's lock, with the real sign-in library: only the phone's storage, the network and the
 * Face ID / fingerprint sheet are stand-ins.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

const phone = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  storageWorks: true,
  online: true,
  secure: true,
  owner: vi.fn<() => Promise<void>>(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
}));
vi.mock("@capacitor/app", () => ({
  App: { addListener: async () => ({ remove: async () => {} }), getInfo: async () => ({ version: "1.0.0", build: "1" }) },
}));
vi.mock("@aparajita/capacitor-biometric-auth", () => ({
  BiometricAuth: {
    checkBiometry: async () => ({ isAvailable: phone.secure, deviceIsSecure: phone.secure }),
    authenticate: phone.owner,
  },
}));
vi.mock("@aparajita/capacitor-secure-storage", () => ({
  KeychainAccess: { whenUnlockedThisDeviceOnly: 1 },
  SecureStorage: {
    setKeyPrefix: async () => {}, setSynchronize: async () => {}, setDefaultKeychainAccess: async () => {},
    get: async (key: string) => {
      if (!phone.storageWorks) throw new Error("keystore unavailable");
      return phone.stored.get(key) ?? null;
    },
    set: async (key: string, value: string) => { phone.stored.set(key, value); },
    remove: async (key: string) => phone.stored.delete(key),
  },
}));

const part = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const user = { id: "u1", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
function session(secondsLeft: number) {
  const exp = Math.floor(Date.now() / 1000) + secondsLeft;
  return {
    access_token: `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: "u1", exp, role: "authenticated" })}.sig`,
    refresh_token: "r1", expires_at: exp, expires_in: secondsLeft, token_type: "bearer", user,
  };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function wait(ms: number) {
  for (let left = ms; left > 0; left -= 5_000) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(left, 5_000)); });
  }
}

let auth: typeof import("@/shared/lib/auth");
let library: typeof import("@/shared/lib/supabase");

async function openApp() {
  const { AuthProvider } = await import("@/features/auth/context/AuthContext");
  const { AppLockGate } = await import("./AppLockGate");
  auth = await import("@/shared/lib/auth");
  library = await import("@/shared/lib/supabase");
  render(<AuthProvider><AppLockGate><p>inside</p></AppLockGate></AuthProvider>);
  await wait(100);
}

const isLocked = () => screen.queryByRole("dialog") !== null;
const signedIn = async () => (await library.supabase.auth.getSession()).data.session !== null;
const save = (secondsLeft: number) => phone.stored.set("ficium-auth", JSON.stringify(session(secondsLeft)));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  phone.stored.clear();
  Object.assign(phone, { storageWorks: true, online: true, secure: true });
  phone.owner.mockReset().mockRejectedValue(new Error("dismissed"));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (!phone.online) throw new TypeError("Failed to fetch");
    if (String(url).includes("/auth/v1/token")) return json(session(3600));
    if (String(url).includes("/auth/v1/logout")) return new Response(null, { status: 204 });
    return json({ ok: true, data: { role: "client" } });
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AppLockGate", () => {
  it("opens a saved session only for the phone's owner", async () => {
    save(3600);
    await openApp();
    expect(isLocked()).toBe(true);
    expect(phone.owner).toHaveBeenCalledTimes(1);

    phone.owner.mockResolvedValue(undefined);
    await act(async () => { screen.getByText("Unlock").click(); });
    await wait(100);
    expect(isLocked()).toBe(false);
  });

  it("offers to unlock at once without a connection, and stays locked when it comes back", async () => {
    save(-3600);
    phone.online = false;
    await openApp();
    expect(isLocked()).toBe(true);
    expect(screen.getByText("Unlock")).toBeInTheDocument();

    await wait(60_000);
    expect(isLocked()).toBe(true);

    phone.online = true;
    await wait(120_000);
    expect(await signedIn()).toBe(true);
    expect(isLocked()).toBe(true);
  });

  it("does not ask someone who has just entered their password", async () => {
    await openApp();
    expect(isLocked()).toBe(false);

    await act(async () => { await auth.signIn("a@b.mu", "correct horse"); });
    await wait(100);
    expect(await signedIn()).toBe(true);
    expect(isLocked()).toBe(false);
    expect(phone.owner).not.toHaveBeenCalled();
  });

  it("locks a session that appears by itself while nobody was signed in", async () => {
    await openApp();
    save(-60);
    await wait(90_000);
    expect(await signedIn()).toBe(true);
    expect(isLocked()).toBe(true);
  });

  it("asks for a password, instead of hanging, when the phone's storage can't be read", async () => {
    save(3600);
    phone.storageWorks = false;
    await openApp();
    expect(isLocked()).toBe(false);
    expect(screen.getByText("inside")).toBeInTheDocument();
  });

  it("signs out without a connection", async () => {
    save(-3600);
    phone.online = false;
    await openApp();
    await act(async () => { screen.getByText("Sign out").click(); });
    await wait(6_000);
    expect(isLocked()).toBe(false);
    expect(phone.stored.has("ficium-auth")).toBe(false);
  });

  it("signs out on a phone with no screen lock, connection or not", async () => {
    save(3600);
    phone.secure = false;
    phone.online = false;
    await openApp();
    await wait(6_000);
    expect(phone.stored.has("ficium-auth")).toBe(false);
    expect(isLocked()).toBe(false);
  });
});
