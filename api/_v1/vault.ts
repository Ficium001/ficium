/** The borrower's document vault. Every upload and every view is written to the access log here, not by the app. */
import { z } from "zod";
import { endingFor, readLink, uploadLink } from "./files.js";
import { got, operation, Refusal, type Db } from "./kernel.js";

const DOCUMENT = "id, doc_type, file_name, file_size_bytes, extract_status, confidence, doc_date, expires_at, created_at, attested_at, source, locked, unlocked_until";

/** `locked` as the app needs it: can this borrower change it now? Ficium can open a sent one for a few days. */
const shown = <T extends { locked: boolean; unlocked_until: string | null }>(d: T): T =>
  d.locked && d.unlocked_until && Date.parse(d.unlocked_until) > Date.now() ? { ...d, locked: false } : { ...d, unlocked_until: null };
const FIVE_YEARS_MS = 5 * 365.25 * 24 * 3600 * 1000;
const LINK_S = 15 * 60;

/** A gap in the access log is reported, and never keeps borrowers from their own documents. */
async function logAccess(db: Db, me: string, documentId: string, action: "upload" | "view"): Promise<void> {
  const { error } = await db.from("client_vault_access_log").insert({ document_id: documentId, client_id: me, action, actor_id: me });
  if (error) console.error(JSON.stringify({ level: "error", msg: "vault_access_not_logged", action, documentId, code: error.code }));
}

export const vault = [
  operation({
    method: "GET", path: "/vault/documents",
    run: async ({ db }) => got(await db.from("client_vault_document").select(DOCUMENT).is("deleted_at", null).order("created_at", { ascending: false })).map(shown),
  }),
  operation({
    method: "GET", path: "/vault/properties",
    run: async ({ db }) => got(await db.from("client_vault_property")
      .select("id, address, property_type, land_area_sqm, market_value, valuation_date, is_mortgaged, verified").order("created_at", { ascending: false })),
  }),
  operation({
    method: "GET", path: "/vault/documents/:id",
    run: async ({ db, params }) => {
      const d = got(await db.from("client_vault_document").select(DOCUMENT).eq("id", params.id).maybeSingle());
      return d && shown(d);
    },
  }),

  // Adding a document: 1. its record and a place for the file, 2. the app sends the file there, 3. "uploaded" (or DELETE when that failed).
  operation({
    method: "POST", path: "/vault/documents",
    input: z.object({
      docType: z.string().regex(/^[a-z_]{2,40}$/), fileName: z.string().min(1).max(255), type: z.string().max(100),
      size: z.number().int().positive().max(100 * 1024 * 1024),
    }),
    run: async ({ db, me, input }) => {
      const path = `${me}/${input.docType}/${Date.now()}.${endingFor("documents", input.type)}`;
      const document = got(await db.from("client_vault_document").insert({
        client_id: me, doc_type: input.docType, storage_path: path, file_name: input.fileName, file_size_bytes: input.size,
        mime_type: input.type, retain_until: new Date(Date.now() + FIVE_YEARS_MS).toISOString().slice(0, 10),
      }).select(DOCUMENT).single());
      try {
        return { document, uploadUrl: await uploadLink(db, "documents", path) };
      } catch (e) {
        await db.from("client_vault_document").delete().eq("id", document.id); // no file will ever come
        throw e;
      }
    },
  }),
  operation({
    method: "POST", path: "/vault/documents/:id/uploaded",
    run: ({ db, me, params }) => logAccess(db, me, params.id, "upload"),
  }),
  operation({
    method: "DELETE", path: "/vault/documents/:id",
    input: z.object({ neverUploaded: z.literal("true").optional() }),
    run: async ({ db, params, input }) => {
      // A record whose file never arrived goes for good. Anything else is hidden and kept as long as the law asks.
      const gone = got(input.neverUploaded
        ? await db.from("client_vault_document").delete().eq("id", params.id).select("id")
        : await db.from("client_vault_document").update({ deleted_at: new Date().toISOString() }).eq("id", params.id).select("id"));
      // Row rules hide a locked one from changes: nothing happened, so say so.
      if (gone.length === 0) throw new Refusal(409, "LOCKED", "This document can't be removed. If you sent it by mistake, ask us from Help.");
    },
  }),
  operation({
    method: "GET", path: "/vault/documents/:id/link",
    run: async ({ db, me, params }) => {
      const document = got(await db.from("client_vault_document").select("storage_path").eq("id", params.id).maybeSingle());
      if (!document) throw new Refusal(404, "NOT_FOUND", "We couldn't find this document.");
      const url = await readLink(db, "documents", document.storage_path, LINK_S);
      await logAccess(db, me, params.id, "view");
      return { url };
    },
  }),
];
