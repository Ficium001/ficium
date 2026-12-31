import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const count = vi.hoisted(() => vi.fn());
vi.mock("../lib/count", () => ({ count }));
import { OfferVideo } from "./OfferVideo";

let show: (on: boolean) => void, play: ReturnType<typeof vi.spyOn>, pause: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  count.mockReset();
  vi.stubGlobal("IntersectionObserver", class { constructor(f: (e: object[]) => void) { show = (on) => act(() => f([{ intersectionRatio: on ? 1 : 0, intersectionRect: { height: 0 } }])); } observe() {} disconnect() {} });
  play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(); pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const draw = () => render(<OfferVideo post="a" src="https://media.ficium.net/offers/x.mp4" about="A red car" inList />).container.querySelector("video")!;

it("plays without sound while it is on the screen, and stops when it leaves", () => {
  const video = draw();
  expect(play).not.toHaveBeenCalled();
  show(true);
  expect([play.mock.calls.length, video.muted, video.controls]).toEqual([1, true, false]);
  pause.mockClear(); show(false);
  expect(pause).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Turn the sound on" }));
  expect(video.muted).toBe(false);
});

it("waits for the button where the phone asks for less movement", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  draw(); show(true);
  expect(play).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Play the video" }));
  expect(play).toHaveBeenCalledTimes(1);
});

it("counts three seconds and the end once, however often it goes round", () => {
  const video = draw();
  Object.defineProperty(video, "duration", { value: 20 });
  for (const at of [1, 3.2, 10, 19.5, 1, 3.5, 19.5]) { video.currentTime = at; fireEvent.timeUpdate(video); }
  expect(count.mock.calls).toEqual([["a", "played"], ["a", "finished"]]);
});
