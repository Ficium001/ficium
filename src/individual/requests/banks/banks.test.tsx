import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn() }));
vi.mock("@/shared/lib/api", async (o) => ({ ...(await o<object>()), api }));
vi.mock("@/shared/ui", async (o) => ({ ...(await o<object>()), PageShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
import WhoCanSee from "./WhoCanSee";
import LeftOutBanks from "./LeftOutBanks";
import YourBanks from "@/individual/account/pages/YourBanks";
import { isTooFew, useBankChoices, type BankChoices } from "./banks";

const four = (over: Partial<BankChoices> = {}, out: string[] = []): BankChoices => ({
  on: true, min_left: 3, banks: ["Blue Bay Bank", "Harbour Bank", "Lagoon Credit", "Reef Finance"].map((name) => ({ id: name, name, left_out: out.includes(name) })), ...over,
});
const show = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
/** What the page would send. */
const chosen = () => JSON.parse(screen.getByTestId("chosen").textContent) as string[] | null;
function Review() {
  const [out, setOut] = useState<string[] | null>(null);
  const c = useBankChoices("mortgage");
  return <><p data-testid="chosen">{JSON.stringify(out)}</p><p>loaded {String(c.isSuccess || c.isError)}</p><WhoCanSee choices={c} leftOut={out} onChange={setOut} /></>;
}
const review = async (c: BankChoices | null) => {
  api.get.mockResolvedValue(c ? { data: c, error: null } : { data: null, error: { message: "Offline", code: "OFFLINE" } });
  show(<Review />);
  await screen.findByText("loaded true");
};
const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
beforeEach(() => { api.get.mockReset(); api.patch.mockReset(); api.post.mockReset(); });

describe("who can see this request, before posting", () => {
  it("says nothing while it is off, or too few banks offer it", async () => {
    await review(four({ on: false }));
    expect(screen.queryByText("Who can see this request")).toBeNull();
  });
  it("says nothing with three banks when three must be left", async () => {
    await review({ ...four(), banks: four().banks.slice(0, 3) });
    expect(screen.queryByText("Who can see this request")).toBeNull();
  });
  it("leaves one out, and stops at the least there must be", async () => {
    await review(four());
    expect(screen.getByText("All 4 banks that offer this")).toBeTruthy();
    expect(chosen()).toBeNull();            // nothing said: the server uses their list
    fireEvent.click(screen.getByText("Change"));
    fireEvent.click(box("Reef Finance"));
    expect(chosen()).toEqual(["Reef Finance"]);
    expect(screen.getByText("3 of 4 banks. Not Reef Finance.")).toBeTruthy();
    expect(box("Harbour Bank").disabled).toBe(true);
    expect(box("Reef Finance").disabled).toBe(false);
    fireEvent.click(box("Reef Finance"));
    expect(chosen()).toEqual([]);           // said: everybody, whatever the list says
  });
  it("starts from their list, and asks for one back when it leaves too few", async () => {
    const c = four({}, ["Blue Bay Bank", "Reef Finance"]);
    await review(c);
    expect(isTooFew(c, null)).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("At least 3 banks must be able to see it. Let one back in.");
    fireEvent.click(box("Blue Bay Bank"));
    expect(chosen()).toEqual(["Reef Finance"]);
    expect(isTooFew(c, chosen())).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("with one to be left, leaves out all but one, and never the last", async () => {
    await review(four({ min_left: 1 }));
    fireEvent.click(screen.getByText("Change"));
    for (const b of ["Reef Finance", "Lagoon Credit", "Blue Bay Bank"]) fireEvent.click(box(b));
    expect(chosen()?.toSorted()).toEqual(["Blue Bay Bank", "Lagoon Credit", "Reef Finance"]);
    expect(screen.getByText("1 of 4 banks. Not Blue Bay Bank, Lagoon Credit and Reef Finance.")).toBeTruthy();
    expect(screen.getByText("At least one bank must be able to see it.")).toBeTruthy();
    expect(box("Harbour Bank").disabled).toBe(true);
  });
  it("says so when their list leaves nobody", async () => {
    await review(four({ min_left: 1 }, four().banks.map((b) => b.id)));
    expect(screen.getByText("No bank")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("At least one bank must be able to see it. Let one back in.");
  });
  it("names the only bank there is when it is left out", async () => {
    await review({ on: true, min_left: 1, banks: [{ id: "r", name: "Reef Finance", left_out: true }] });
    expect(screen.getByRole("alert").textContent).toContain("Only Reef Finance offers this");
  });
  it("switched off, a list already made can only get shorter", async () => {
    await review(four({ on: false }, ["Reef Finance"]));
    fireEvent.click(screen.getByText("Change"));
    expect(box("Harbour Bank").disabled).toBe(true);
    expect(box("Reef Finance").disabled).toBe(false);
  });
  it("when the banks can't be loaded, says that their list still counts", async () => {
    await review(null);
    expect(screen.getByRole("alert").textContent).toContain("Banks on your own list still won't.");
  });
});

describe("their own list", () => {
  it("saves the whole list and shows what the server kept", async () => {
    api.get.mockResolvedValue({ data: four({}, ["Reef Finance"]), error: null });
    api.patch.mockResolvedValue({ data: four({}, ["Harbour Bank", "Reef Finance"]), error: null });
    show(<YourBanks />);
    await waitFor(() => expect(box("Harbour Bank").checked).toBe(true));
    fireEvent.click(box("Harbour Bank"));
    await waitFor(() => expect(box("Harbour Bank").checked).toBe(false));
    expect(api.patch).toHaveBeenCalledExactlyOnceWith("/bank-choices", { leftOut: ["Reef Finance", "Harbour Bank"] });
  });
  it("says so when it was not saved", async () => {
    api.get.mockResolvedValue({ data: four(), error: null });
    api.patch.mockResolvedValue({ data: null, error: { message: "We couldn't reach Ficium.", code: "OFFLINE" } });
    show(<YourBanks />);
    await waitFor(() => box("Harbour Bank"));
    fireEvent.click(box("Harbour Bank"));
    expect((await screen.findByRole("alert")).textContent).toContain("couldn't reach");
    expect(box("Harbour Bank").checked).toBe(true);
  });
});

describe("letting a bank in afterwards", () => {
  it("asks first, because there is no way back", async () => {
    api.post.mockResolvedValue({ data: { can_let_in: true, left_out: [] }, error: null });
    show(<LeftOutBanks requestId="r1" banks={{ can_let_in: true, left_out: [{ id: "b1", name: "Reef Finance" }] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Let Reef Finance see it" }));
    expect(api.post).not.toHaveBeenCalled();
    expect(screen.getByText(/You can't take this back/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Let it see" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledExactlyOnceWith("/requests/r1/banks/b1"));
  });
  it("closed: only says who", () => {
    show(<LeftOutBanks requestId="r1" banks={{ can_let_in: false, left_out: [{ id: "b1", name: "Reef Finance" }] }} />);
    expect(screen.getByText("Reef Finance")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
