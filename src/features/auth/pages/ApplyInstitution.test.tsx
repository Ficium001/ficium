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

async function fill(host: HTMLElement, secondEmail: string) {
  await type(host, "institutionName", "ZZ Bank");
  await choose(host, "institutionType", "commercial_bank");
  await type(host, "contactName", "Ada Lovelace");
  await type(host, "contactEmail", "ada@zzbank.mu");
  await type(host, "secondAdminName", "Grace Hopper");
  await type(host, "secondAdminEmail", secondEmail);
  const form = host.querySelector("form") as HTMLFormElement;
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise(r => setTimeout(r, 10)); });
}

describe("ApplyInstitution: two administrators", () => {
  beforeEach(() => submit.mockClear());

  it("asks for a second administrator and sends both", async () => {
    const host = await render();
    expect(host.querySelector("#secondAdminName")).not.toBeNull();
    await fill(host, "Grace@ZZBank.mu");
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][0]).toMatchObject({
      contact_email: "ada@zzbank.mu", second_admin_name: "Grace Hopper", second_admin_email: "grace@zzbank.mu",
    });
    // Straight to the Ficium team: no "confirm your email" step any more (portal-api db/085).
    expect(host.textContent).toContain("Application sent");
    expect(host.textContent).not.toMatch(/check your email|confirm your application/i);
  });

  it("refuses the same person twice and sends nothing", async () => {
    const host = await render();
    await fill(host, "ADA@zzbank.mu");
    expect(submit).not.toHaveBeenCalled();
    expect(host.textContent).toContain("must be a different person");
  });
});
