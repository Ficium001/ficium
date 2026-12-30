import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";

const auth = vi.hoisted(() => ({ user: null as { id: string } | null, role: null as string | null, signOut: vi.fn(async () => {}) }));
const native = vi.hoisted(() => ({ on: false }));
const openExternal = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/features/auth/context/AuthContext", () => ({ useAuth: () => ({ ...auth, isLoading: false }) }));
vi.mock("@/shared/platform", () => ({ isNativeApp: () => native.on, openExternal }));

import { ClientOnlyRoute, PublicOnlyRoute } from "./ProtectedRoute";

const Here = () => { const l = useLocation(); return <p>at {l.pathname}{l.search}</p>; };
function open(url: string) {
  const router = createMemoryRouter([
    { path: "/login", element: <PublicOnlyRoute><p>sign in</p></PublicOnlyRoute> },
    { path: "/requests/:id", element: <ClientOnlyRoute><Here /></ClientOnlyRoute> },
    { path: "*", element: <Here /> },
  ], { initialEntries: [url] });
  const app = () => <RouterProvider router={router} />;
  const { rerender } = render(app());
  return { router, again: () => rerender(app()) };
}

beforeEach(() => { Object.assign(auth, { user: null, role: null }); native.on = false; openExternal.mockClear(); auth.signOut.mockClear(); });

describe("signing in", () => {
  it("goes back to the whole address someone came from, tab included", async () => {
    const { router } = open("/requests/r1?tab=bids");
    await screen.findByText("sign in");
    expect(router.state.location.state).toEqual({ from: "/requests/r1?tab=bids" });
    Object.assign(auth, { user: { id: "u1" }, role: "client" });
    await act(() => router.navigate("/login", { state: router.state.location.state }));
    expect(await screen.findByText("at /requests/r1?tab=bids")).toBeInTheDocument();
  });
});

describe("someone from an institution", () => {
  beforeEach(() => { Object.assign(auth, { user: { id: "b1" }, role: "bank" }); });

  it("is sent to the portal from a browser, without a way back into a loop", async () => {
    open("/requests/r1");
    expect(await screen.findByText(/Taking you to the Ficium Portal/)).toBeInTheDocument();
    expect(openExternal).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\//), { replace: true });
  });

  it("can sign out of the phone app, which stays open behind the portal", async () => {
    native.on = true;
    open("/requests/r1");
    expect(await screen.findByText(/This app is for individual clients/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Sign out"));
    await vi.waitFor(() => expect(auth.signOut).toHaveBeenCalled());
  });
});
