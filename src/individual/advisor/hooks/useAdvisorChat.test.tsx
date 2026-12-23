/** Fixie never states a figure she did not work out, and is never told that she did. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ askAdvisor: vi.fn(), loadHistory: vi.fn(), saveExchange: vi.fn(), clearHistory: vi.fn() }));
vi.mock("../api/advisor", () => ({ askAdvisor: api.askAdvisor }));
vi.mock("../api/history", () => ({ loadHistory: api.loadHistory, saveExchange: api.saveExchange, clearHistory: api.clearHistory }));
vi.mock("@/shared/settings/appSettings", () => ({ useAppSettings: () => ({ "app.fia_free_messages": 3 }) }));
import { AdvisorHero } from "../components";
import { QUICK_ASKS, QUICK_CHIPS } from "../config/prompts";
import { useAdvisorChat } from "./useAdvisorChat";

beforeEach(() => {
  localStorage.clear();
  Object.values(api).forEach((f) => f.mockReset());
  api.loadHistory.mockResolvedValue([]);
});

describe("Fixie before she is asked anything", () => {
  it("shows no figure and claims no review", () => {
    const { result } = renderHook(() => useAdvisorChat("Sam", "u1"));
    render(<AdvisorHero firstName="Sam" />);
    const shown = [result.current.messages.map((m) => m.text).join(" "), document.body.textContent, ...QUICK_CHIPS, ...QUICK_ASKS.map((q) => q.label)].join(" ");
    expect(shown).not.toMatch(/\d|MUR|%/);
    expect(shown).not.toMatch(/looked across|gone over|reviewed your|watching/i);
    expect(shown).toContain("I can't see your bank accounts");
    expect(screen.getByText(/Good (morning|afternoon|evening), Sam/)).toBeTruthy();
  });
});

describe("what the model is sent", () => {
  it("is the conversation only, never our opening message", async () => {
    api.askAdvisor.mockResolvedValue("Reply");
    const { result } = renderHook(() => useAdvisorChat("Sam", "u1"));
    act(() => result.current.send("How much could I borrow?"));
    await waitFor(() => expect(result.current.messages.at(-1)?.text).toBe("Reply"));
    expect(api.askAdvisor).toHaveBeenCalledWith([{ role: "user", content: "How much could I borrow?" }], "u1");

    act(() => result.current.send("And over ten years?"));
    await waitFor(() => expect(api.askAdvisor).toHaveBeenCalledTimes(2));
    expect(api.askAdvisor.mock.calls[1]?.[0]).toEqual([
      { role: "user", content: "How much could I borrow?" }, { role: "assistant", content: "Reply" }, { role: "user", content: "And over ten years?" },
    ]);
  });
});
