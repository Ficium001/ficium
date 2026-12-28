import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AppSignup from "@/individual/signup/pages/AppSignup";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = vi.hoisted(() => ({ choices: [] as { country: string; name: string }[], go: vi.fn(), auto: vi.fn() }));
vi.mock("@/shared/platform/sites", () => ({ currentChoice: "", siteChoices: () => m.choices, goToSite: m.go }));
vi.mock("@/shared/ui", async (real) => ({
  ...(await real<object>()),
  DocumentCapture: (p: { autoStart?: boolean }) => { m.auto(!!p.autoStart); return <div id="capture" />; },
}));

async function signup() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  await act(async () => { createRoot(host).render(<MemoryRouter><AppSignup /></MemoryRouter>); });
  return host;
}
beforeEach(() => { m.choices = []; m.go.mockReset(); m.auto.mockReset(); document.body.innerHTML = ""; });

describe("the country, before the ID photo", () => {
  it("one site: no question, and the camera opens as before", async () => {
    const host = await signup();
    expect(host.querySelector("select")).toBeNull();
    expect(m.auto).toHaveBeenLastCalledWith(true);
  });

  it("several: it is asked first, and the camera waits", async () => {
    m.choices = [{ country: "", name: "Mauritius" }, { country: "KE", name: "Kenya" }];
    const host = await signup();
    const select = host.querySelector("select")!;
    expect(m.auto).toHaveBeenLastCalledWith(false);
    expect(select.compareDocumentPosition(host.querySelector("#capture")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => { select.value = "KE"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(m.go).toHaveBeenCalledWith("KE");
  });
});
