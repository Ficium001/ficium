import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { OfferMedia } from "./OfferMedia";

const url = (n: string) => `https://media.ficium.net/offers/${n}`;
const post = { id: "a", category: "vehicle", product: "leasing", title: "A car", text: "Ask for it", image: url("1.webp"), alt: "A red car" };
const draw = (x: object, to?: string) => render(<MemoryRouter><OfferMedia post={{ ...post, ...x }} to={to} /></MemoryRouter>).container;
const many = Array.from({ length: 9 }, (_, i) => ({ image: url(`${i + 2}.webp`), ...(i === 0 && { alt: "The seats" }) }));

it("one photo has nothing to swipe", () => {
  const c = draw({});
  expect([c.querySelectorAll("img").length, c.textContent, c.querySelector("[aria-roledescription]")]).toEqual([1, "", null]);
});

it("swipes through any number, says where you are, and a tap on each opens the offer", () => {
  const c = draw({ more: [...many, { image: "https://evil.example/offers/x.webp" }] }, "/products/leasing?offer=a");
  expect([...c.querySelectorAll("img")].map((i) => i.alt).slice(0, 3)).toEqual(["A red car", "The seats", "Photo 3"]);
  expect(c.querySelectorAll('a[href="/products/leasing?offer=a"]')).toHaveLength(10);   // not the one from another site
  expect(c.textContent).toBe("1/10");
  expect(screen.queryByRole("button", { name: "Previous photo" })).toBeNull();
  const rail = c.querySelector('[tabindex="0"]') as HTMLElement;
  Object.defineProperty(rail, "clientWidth", { value: 300 });
  rail.scrollTo = vi.fn() as never;
  fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
  expect(rail.scrollTo).toHaveBeenCalledWith({ left: 300, behavior: "smooth" });
  rail.scrollLeft = 2700; fireEvent.scroll(rail);
  expect(c.textContent).toBe("10/10");
  expect(screen.queryByRole("button", { name: "Next photo" })).toBeNull();
});

it("a video goes first", () => {
  const c = draw({ video: url("v.mp4"), more: many.slice(0, 2) });
  expect([c.querySelector('[aria-label="1 of 3"] video') !== null, c.querySelectorAll("img").length]).toEqual([true, 2]);
});
