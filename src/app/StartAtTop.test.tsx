import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StartAtTop } from "./StartAtTop";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("a new page opens at its top", () => {
  const top = vi.fn();
  let router: ReturnType<typeof createMemoryRouter>;
  const go = (to: string | number) => act(async () => { await router.navigate(to as string); });

  beforeEach(async () => {
    vi.stubGlobal("scrollTo", top);
    router = createMemoryRouter([{ element: <StartAtTop />, children: [{ path: "/", element: "home" }, { path: "/b", element: "b" }] }]);
    await act(async () => { createRoot(document.createElement("div")).render(<RouterProvider router={router} />); });
    top.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("for a new page, not for a tab, a link to a part, or going back", async () => {
    await go("/b");
    expect(top).toHaveBeenCalledTimes(1);
    await go("/b?tab=2");
    await go(-2);
    await go("/b#offer");
    expect(top).toHaveBeenCalledTimes(1);
  });
});
