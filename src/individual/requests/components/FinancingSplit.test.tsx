import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { FinancingSplit } from "./FinancingSplit";
import type { Split } from "../lib/financingSplit";

function Host({ wanted }: { wanted?: number }) {
  const [s, setS] = useState<Split | null>(null);
  return <FinancingSplit wanted={wanted} costLabel="Vehicle price" currency="MUR" split={s} limits={{ minFinancing: 100_000, maxFinancing: 5_000_000 }} onChange={setS} />;
}
const val = (label: string) => (screen.getByLabelText(label, { selector: "input[type=text]" }) as HTMLInputElement).value;

describe("FinancingSplit", () => {
  it("asks for the price first, then keeps the three balanced", () => {
    render(<Host />);
    expect(screen.queryByLabelText("Financing you want", { selector: "input[type=text]" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Vehicle price"), { target: { value: "1000000" } });
    expect(val("Financing you want")).toBe("1,000,000");
    expect(val("Your own contribution")).toBe("0");

    fireEvent.click(screen.getByRole("button", { name: "20%" }));
    expect(val("Financing you want")).toBe("800,000");
    expect(val("Your own contribution")).toBe("200,000");

    const fin = screen.getByLabelText("Financing you want", { selector: "input[type=text]" });
    fireEvent.change(fin, { target: { value: "900,000" } });
    fireEvent.blur(fin);
    expect(val("Your own contribution")).toBe("100,000");
  });

  it("keeps what they want to borrow while they type the price, until they change it", () => {
    render(<Host wanted={800_000} />);
    expect(screen.getByText("You want to borrow MUR 800,000. You can change it next.")).toBeTruthy();
    const price = screen.getByLabelText("Vehicle price");
    for (const value of ["1", "10", "100", "1000000"]) fireEvent.change(price, { target: { value } });
    expect([val("Financing you want"), val("Your own contribution")]).toEqual(["800,000", "200,000"]);
    fireEvent.change(price, { target: { value: "500000" } });
    expect([val("Financing you want"), val("Your own contribution")]).toEqual(["500,000", "0"]);
    fireEvent.click(screen.getByRole("button", { name: "20%" }));
    fireEvent.change(price, { target: { value: "1000000" } });
    expect(val("Your own contribution")).toBe("100,000");
  });
});
