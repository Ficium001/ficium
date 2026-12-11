import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";

const submit = vi.fn(async (_input: unknown) => ({ ok: true as const, message: "sent" }));
const regulators = vi.fn(async () => [
  { code: "BOM", name: "Bank of Mauritius", country: "MU" },
  { code: "FSC", name: "Financial Services Commission", country: "MU" },
]);
vi.mock("@/shared/lib/accessRequests", () => ({
  submitAccessRequest: (i: unknown) => submit(i),
  listRegulators: () => regulators(),
}));

import ApplyInstitution from "./ApplyInstitution";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  await act(async () => { createRoot(host).render(<MemoryRouter><ApplyInstitution /></MemoryRouter>); });
  return host;
}

async function type(host: HTMLElement, id: string, value: string) {
  const el = host.querySelector(`#${id}`) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  });
}

async function choose(host: HTMLElement, id: string, value: string) {
  const el = host.querySelector(`#${id}`) as HTMLSelectElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
  await act(async () => { setter.call(el, value); el.dispatchEvent(new Event("change", { bubbles: true })); });
}

async function fill(host: HTMLElement, regulator?: string) {
  await type(host, "institutionName", "ZZ Bank");
  if (regulator !== undefined) await choose(host, "regulator", regulator);
  await choose(host, "institutionType", "commercial_bank");
  await type(host, "contactName", "Ada Lovelace");
  await type(host, "contactEmail", "ada@zzbank.mu");
  const form = host.querySelector("form") as HTMLFormElement;
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise(r => setTimeout(r, 10)); });
}

describe("ApplyInstitution", () => {
  beforeEach(() => submit.mockClear());

  it("asks only for the applicant: Ficium sets up the administrators when the bank is created", async () => {
    const host = await render();
    expect(host.querySelector("#secondAdminName")).toBeNull();
    expect(host.textContent).not.toContain("Second administrator");
    await fill(host);
    expect(submit).toHaveBeenCalledTimes(1);
    const sent = submit.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).toMatchObject({ institution_name: "ZZ Bank", contact_name: "Ada Lovelace", contact_email: "ada@zzbank.mu" });
    expect(sent).not.toHaveProperty("second_admin_email");
    // Straight to the Ficium team: no "confirm your email" step (portal-api db/085).
    expect(host.textContent).toContain("Application sent");
    expect(host.textContent).not.toMatch(/check your email|confirm your application/i);
  });

  it("offers the regulators as a list and sends the chosen code", async () => {
    const host = await render();
    const opts = [...host.querySelectorAll("#regulator option")].map(o => o.textContent);
    expect(opts).toEqual(["Not listed / not sure", "Bank of Mauritius (BOM)", "Financial Services Commission (FSC)"]);
    await fill(host, "FSC");
    expect((submit.mock.calls[0][0] as Record<string, unknown>).regulator).toBe("FSC");
  });

  it("not listed: no regulator is sent", async () => {
    const host = await render();
    await fill(host, "");
    expect(submit.mock.calls[0][0]).not.toHaveProperty("regulator", expect.anything());
  });

  it("if the list can't load, the optional field stays usable as 'not listed'", async () => {
    regulators.mockResolvedValueOnce([]);
    const host = await render();
    const select = host.querySelector("#regulator") as HTMLSelectElement;
    expect(select.disabled).toBe(false);
    expect([...select.options].map(o => o.textContent)).toEqual(["Not listed / not sure"]);
  });
});
