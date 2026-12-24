import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/shared/settings/appSettings", () => ({ useAppSettings: () => ({ "app.fia_free_messages": 3 }) }));
import { Composer } from "./Composer";

const props = { value: "", onChange: vi.fn(), onSubmit: vi.fn(), onChip: vi.fn(), thinking: false };

describe("Composer once the month's messages are used", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("says when they start again, across a year end, and sells nothing", () => {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 0));
    render(<Composer {...props} exhausted remaining={0} />);
    expect(screen.getByText("3 messages used this month")).toBeInTheDocument();
    expect(screen.getByText(/again from 1 January/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.body.textContent).not.toMatch(/upgrade|premium|MUR/i);
  });
});
