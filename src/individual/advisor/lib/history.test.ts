import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../types";
import { byDay, context } from "./history";

describe("the history by day", () => {
  const now = new Date(2026, 11, 30, 0, 20); // just after midnight
  const chat = (id: string, ...at: [number, number, number, number]) => ({ id, title: id, lastAt: new Date(...at).toISOString() });

  it("goes by the calendar, not by hours, and names a month once it is over 30 days", () => {
    const groups = byDay([
      chat("a", 2026, 11, 30, 0), chat("b", 2026, 11, 29, 23), chat("c", 2026, 11, 29, 1), chat("d", 2026, 11, 28, 23), chat("e", 2026, 11, 24, 9),
      chat("f", 2026, 11, 23, 9), chat("g", 2026, 11, 1, 9), chat("h", 2026, 10, 30, 9), chat("i", 2026, 10, 2, 9), chat("j", 2025, 10, 2, 9),
    ], now);
    expect(groups.map((g) => [g.heading, g.chats.map((c) => c.id).join("")])).toEqual([
      ["Today", "a"], ["Yesterday", "bc"], ["Last 7 days", "de"], ["Last 30 days", "fg"], ["November 2026", "hi"], ["November 2025", "j"],
    ]);
  });

  it("puts a chat from a clock that runs ahead under today", () => {
    expect(byDay([chat("a", 2026, 11, 31, 9)], now)[0].heading).toBe("Today");
  });
});

describe("what goes along with a question", () => {
  const said = (n: number, length: number): ChatMessage[] =>
    Array.from({ length: n }, (_, i) => ({ id: `${i}`, role: i % 2 ? "ai" : "user", text: `${i}`.padEnd(length, "x"), at: i }));

  it("is the end of the conversation, in order", () => {
    const sent = context(said(31, 10));
    expect(sent).toHaveLength(20);
    expect(sent[0]).toEqual({ role: "assistant", content: "11xxxxxxxx" });
    expect(sent.at(-1)).toEqual({ role: "user", content: "30xxxxxxxx" });
  });

  it("is never more than the server takes, or a long chat could never go on", () => {
    const sent = context(said(21, 9_000));
    expect(sent.every((m) => m.content.length === 4_000)).toBe(true);
    expect(sent.reduce((n, m) => n + m.content.length, 0)).toBe(20_000);
    expect(sent.at(-1)!.content).toMatch(/^20x/);
  });
});
