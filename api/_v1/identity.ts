/** The identity check: what the form asks for, and the photos it takes. The check itself is /api/kyc. */
import { z } from "zod";
import { endingFor, readLink, uploadLink } from "./files.js";
import { got, operation, Refusal } from "./kernel.js";

export const identity = [
  operation({
    method: "GET", path: "/identity",
    run: async ({ db, me }) => {
      const [requirements, person] = await Promise.all([
        db.rpc("kyc_form_requirements"),
        db.from("clients").select("full_name, date_of_birth").eq("id", me).maybeSingle(),
      ]);
      const p = got(person);
      return { requirements: got(requirements), fullName: p?.full_name ?? null, dateOfBirth: p?.date_of_birth ?? null };
    },
  }),
  operation({
    method: "POST", path: "/identity/files",
    input: z.object({ kind: z.enum(["id", "selfie", "proof_of_address", "permit"]), type: z.string().max(100) }),
    run: async ({ db, me, input }) => {
      const path = `${me}/${input.kind}-${Date.now()}.${endingFor("kyc-documents", input.type)}`;
      return { path, uploadUrl: await uploadLink(db, "kyc-documents", path) };
    },
  }),
  operation({
    method: "POST", path: "/identity/files/links",
    input: z.object({ paths: z.array(z.string().max(300)).min(1).max(4) }),
    run: async ({ db, me, input }) => {
      if (input.paths.some((p) => !p.startsWith(`${me}/`) || p.includes(".."))) throw new Refusal(403, "NOT_ALLOWED", "This isn't your file.");
      const links = await Promise.all(input.paths.map((p) => readLink(db, "kyc-documents", p, 600)));
      return { links };
    },
  }),
];
