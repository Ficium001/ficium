import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/shared/settings/appSettings", () => ({ useAppSettings: () => ({ "app.fia_free_messages": 3 }) }));
import { Composer } from "./Composer";

describe("Composer once the month's messages are used", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("says when they start again, across a year end, and sells nothing", () => {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 0));
    render(<Composer onSend={vi.fn()} ready remaining={0} />);
    expect(screen.getByText("3 messages used this month")).toBeInTheDocument();
    expect(screen.getByText(/again from 1 January/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.body.textContent).not.toMatch(/upgrade|premium|MUR/i);
  });
});

describe("Composer", () => {
  it("sends with Enter, starts a line with Shift+Enter, and keeps what was typed while an answer is on its way", () => {
    const onSend = vi.fn();
    const { rerender } = render(<Composer onSend={onSend} ready={false} remaining={2} />);
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "And a car?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box).toHaveValue("And a car?");

    rerender(<Composer onSend={onSend} ready remaining={2} />);
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledExactlyOnceWith("And a car?");
    expect(box).toHaveValue("");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
