import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AppSignup from "@/individual/signup/pages/AppSignup";
import { home, setHome } from "@/shared/settings/home";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MU = home();
const KE = { ...MU, country: "KE", name: "Kenya", currency: "KES", dialCode: "254", idName: "national ID" };
const m = vi.hoisted(() => ({ open: [] as unknown[], sites: [] as { country: string; name: string }[], go: vi.fn(), auto: vi.fn() }));
vi.mock("@/shared/platform/sites", () => ({ currentChoice: "", siteChoices: () => m.sites, goToSite: m.go }));
vi.mock("@/shared/settings/home", async (real) => ({ ...(await real<object>()), openCountries: () => Promise.resolve(m.open) }));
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
async function choose(host: HTMLElement, value: string) {
  const select = host.querySelector("select")!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
beforeEach(() => { m.open = [MU]; m.sites = []; m.go.mockReset(); m.auto.mockReset(); document.body.innerHTML = ""; setHome(MU); });

describe("the country, before the ID photo", () => {
  it("one country: no question, and the camera opens once that is known", async () => {
    const host = await signup();
    expect(host.querySelector("select")).toBeNull();
    expect(m.auto.mock.calls[0]).toEqual([false]);
    expect(m.auto).toHaveBeenLastCalledWith(true);
  });

  it("several here: it is asked first, the camera waits, and the choice is the account's", async () => {
    m.open = [MU, KE];
    const host = await signup();
    expect(m.auto).not.toHaveBeenCalledWith(true);
    expect(host.querySelector("select")!.compareDocumentPosition(host.querySelector("#capture")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.textContent).toContain("Scan your NIC");
    await choose(host, "KE");
    expect(home().currency).toBe("KES");
    expect(m.go).not.toHaveBeenCalled();
  });

  it("one with its own site: goes there", async () => {
    m.sites = [{ country: "", name: "Mauritius" }, { country: "KE", name: "Kenya" }];
    const host = await signup();
    expect([...host.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Mauritius", "Kenya"]);
    await choose(host, "site:KE");
    expect(m.go).toHaveBeenCalledWith("KE");
    expect(home().country).toBe("MU");
  });
});
