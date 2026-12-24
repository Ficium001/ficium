import { describe, expect, it } from "vitest";
import { mergeAppSettings } from "@/shared/settings/appSettings";
import { clientItems, itemWords, otherItems } from "./clientInfo";

describe("what providers may see", () => {
  it("shares nothing on posting until an admin says so", () => {
    expect(clientItems(mergeAppSettings(null))).toEqual({
      posted: [], bid: ["full_name", "phone", "email", "address", "date_of_birth", "document_number"] });
  });
  it("follows each item, and treats an unknown stage as never early", () => {
    const s = mergeAppSettings({ "client_info.full_name": "posted", "client_info.phone": "always", "client_info.email": "accepted" });
    expect(clientItems(s)).toEqual({ posted: ["full_name"], bid: ["address", "date_of_birth", "document_number"] });
  });
  it("names the items in plain words", () => {
    expect(itemWords([])).toBe("");
    expect(itemWords(["document_number", "full_name"])).toBe("name and ID number");
    expect(itemWords(otherItems(["full_name", "date_of_birth", "address"]), "or")).toBe("phone, email or ID number");
  });
});
