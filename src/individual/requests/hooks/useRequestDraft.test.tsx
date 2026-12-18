import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useNavigate } from "react-router-dom";
import { useState } from "react";

const api = vi.hoisted(() => ({
  loadDraft: vi.fn(), saveDraft: vi.fn(), deleteDraft: vi.fn(),
}));
vi.mock("../api/draft", async (orig) => ({ ...(await orig<typeof import("../api/draft")>()), ...api }));

import { useRequestDraft } from "./useRequestDraft";
import { DRAFT_VERSION, parseDraft, type RequestDraft } from "../api/draft";
import { savedAgo } from "../components/DraftPrompts";

const base: RequestDraft = {
  v: DRAFT_VERSION, stage: "questions", productType: "personal_loan", qIndex: 1,
  answers: { __amount: "300000" }, isJoint: false, partnerEmail: "", deadlineDays: 14, namedConsent: false,
  monthlyAmount: 5000, quizStep: 0, quizScores: {}, quizAmount: 300000, bucket: null, selectedTypes: [],
  allocationMode: "client_specified", lineAmounts: {}, multiPurpose: "", multiTermMonths: 24, wantsMonthly: false,
};

function Flow() {
  const [amount, setAmount] = useState("300000");
  const d = useRequestDraft({ ...base, answers: { __amount: amount } }, true);
  const navigate = useNavigate();
  return (
    <div>
      <span data-testid="load">{d.load.status}</span>
      <button onClick={() => setAmount("400000")}>change</button>
      <button onClick={() => navigate("/dashboard")}>away</button>
      {d.leave.open && (
        <div>
          <span>leave?</span>
          <button onClick={d.leave.stay}>stay</button>
          <button onClick={() => void d.leave.saveAndLeave()}>save</button>
          <button onClick={() => void d.leave.deleteAndLeave()}>delete</button>
        </div>
      )}
    </div>
  );
}

function renderFlow() {
  const router = createMemoryRouter(
    [{ path: "/requests/new", element: <Flow /> }, { path: "/dashboard", element: <p>dashboard</p> }],
    { initialEntries: ["/requests/new"] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  api.loadDraft.mockReset().mockResolvedValue(null);
  api.saveDraft.mockReset().mockResolvedValue(true);
  api.deleteDraft.mockReset().mockResolvedValue(undefined);
});

describe("request draft", () => {
  it("saves a moment after a change", async () => {
    renderFlow();
    await waitFor(() => expect(screen.getByTestId("load").textContent).toBe("none"));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled(), { timeout: 2000 });
    act(() => screen.getByText("change").click());
    await waitFor(() => expect(api.saveDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ answers: { __amount: "400000" } })), { timeout: 2000 });
  });

  it("stops leaving; keep going stays on the page", async () => {
    renderFlow();
    act(() => screen.getByText("away").click());
    await screen.findByText("leave?");
    act(() => screen.getByText("stay").click());
    await waitFor(() => expect(screen.queryByText("leave?")).toBeNull());
    expect(screen.queryByText("dashboard")).toBeNull();
  });

  it("save and leave saves, then goes", async () => {
    renderFlow();
    act(() => screen.getByText("away").click());
    await screen.findByText("leave?");
    act(() => screen.getByText("save").click());
    await screen.findByText("dashboard");
    expect(api.saveDraft).toHaveBeenCalled();
    expect(api.deleteDraft).not.toHaveBeenCalled();
  });

  it("does not leave when the save fails", async () => {
    api.saveDraft.mockResolvedValue(false);
    renderFlow();
    act(() => screen.getByText("away").click());
    await screen.findByText("leave?");
    act(() => screen.getByText("save").click());
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalled());
    expect(screen.queryByText("dashboard")).toBeNull();
    expect(screen.getByText("leave?")).toBeTruthy();
  });

  it("delete and leave deletes the draft, then goes", async () => {
    renderFlow();
    act(() => screen.getByText("away").click());
    await screen.findByText("leave?");
    act(() => screen.getByText("delete").click());
    await screen.findByText("dashboard");
    expect(api.deleteDraft).toHaveBeenCalled();
  });

  it("offers a saved draft", async () => {
    api.loadDraft.mockResolvedValue({ draft: base, updatedAt: new Date().toISOString() });
    renderFlow();
    await waitFor(() => expect(screen.getByTestId("load").textContent).toBe("found"));
  });
});

describe("draft shape", () => {
  it("accepts this version only, and never a draft still on the product picker", () => {
    expect(parseDraft(base)).not.toBeNull();
    expect(parseDraft({ ...base, v: 0 })).toBeNull();
    expect(parseDraft({ ...base, stage: "product" })).toBeNull();
    expect(parseDraft(null)).toBeNull();
  });
  it("says how long ago it was saved", () => {
    const now = Date.parse("2026-12-18T12:00:00Z");
    expect(savedAgo("2026-12-18T11:59:50Z", now)).toBe("just now");
    expect(savedAgo("2026-12-18T11:20:00Z", now)).toBe("40 min ago");
    expect(savedAgo("2026-12-18T09:00:00Z", now)).toBe("3 h ago");
    expect(savedAgo("2026-12-17T10:00:00Z", now)).toBe("yesterday");
  });
});
