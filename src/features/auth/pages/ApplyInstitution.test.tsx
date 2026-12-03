import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";

const submit = vi.fn(async (_input: unknown) => ({ ok: true as const, message: "sent" }));
vi.mock("@/shared/lib/accessRequests", () => ({ submitAccessRequest: (i: unknown) => submit(i) }));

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

async function fill(host: HTMLElement) {
  await type(host, "institutionName", "ZZ Bank");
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
});
