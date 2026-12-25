import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
const sendFile = vi.hoisted(() => vi.fn());
vi.mock("@/shared/lib/api", () => ({ api, sendFile }));

import { uploadVaultDocument } from "./vault";

const file = new File(["x"], "march.pdf", { type: "application/pdf" });
const added = { document: { id: "d1", file_name: "march.pdf" }, uploadUrl: "https://storage.example/here" };

describe("uploadVaultDocument", () => {
  beforeEach(() => {
    api.post.mockReset().mockResolvedValue({ data: added, error: null });
    api.delete.mockReset().mockResolvedValue({ data: null, error: null });
    sendFile.mockReset().mockResolvedValue(true);
  });

  it("asks for a place, sends the file there, and says it arrived", async () => {
    expect(await uploadVaultDocument(file, "payslip")).toEqual({ ok: true, document: added.document });
    expect(api.post.mock.calls).toEqual([
      ["/vault/documents", { docType: "payslip", fileName: "march.pdf", type: "application/pdf", size: 1 }],
      ["/vault/documents/d1/uploaded"],
    ]);
    expect(sendFile).toHaveBeenCalledWith("https://storage.example/here", file);
  });

  it("takes the record away again when the file doesn't arrive", async () => {
    sendFile.mockResolvedValue(false);
    expect(await uploadVaultDocument(file, "payslip")).toMatchObject({ ok: false });
    expect(api.delete).toHaveBeenCalledWith("/vault/documents/d1?neverUploaded=true");
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it("passes on why a file was refused, and sends nothing", async () => {
    api.post.mockResolvedValue({ data: null, error: { message: "Use a PDF.", code: "FILE_TYPE" } });
    expect(await uploadVaultDocument(file, "payslip")).toEqual({ ok: false, error: "Use a PDF." });
    expect(sendFile).not.toHaveBeenCalled();
  });
});
