/**
 * @module vault/hooks/useVault
 * The vault's state. Pages only render it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listVaultDocuments,
  listVaultProperties,
  uploadVaultDocument,
  deleteVaultDocument,
  getExtractionStatus,
  getVaultDocumentUrl,
  syncKycDocumentsToVault,
  type VaultDocument,
  type VaultProperty,
  type VaultDocType,
  type ExtractStatus,
} from "../api/vault";

export type { VaultDocument, VaultProperty, VaultDocType };

export type UploadState =
  | { phase: "idle" }
  | { phase: "uploading"; fileName: string; progress: number }
  | { phase: "processing"; documentId: string; fileName: string }
  /** `status` other than attested, failed or manual_review: still being read when we stopped asking. */
  | { phase: "done";       documentId: string; status: ExtractStatus }
  | { phase: "error";      message: string };

const POLL_INTERVAL_MS = 3_000;
const POLL_MAX_ATTEMPTS = 20; // a minute
const FINISHED: ExtractStatus[] = ["attested", "failed", "manual_review"];

const VAULT = ["vault"] as const;
const documentsQuery = queryOptions({ queryKey: [...VAULT, "documents"], queryFn: listVaultDocuments, staleTime: 60_000 });
const propertiesQuery = queryOptions({ queryKey: [...VAULT, "properties"], queryFn: listVaultProperties, staleTime: 60_000 });

/** The documents in the vault, for any screen: they are fetched once and shared. */
export function useVaultDocuments() {
  const cache = useQueryClient();
  useEffect(() => {
    // Borrowers verified before vault filing existed: file their KYC copies, then show them.
    void syncKycDocumentsToVault().then((filed) => { if (filed > 0) void cache.invalidateQueries({ queryKey: VAULT }); });
  }, [cache]);
  return useQuery(documentsQuery);
}

export function useVault() {
  const cache = useQueryClient();
  const documents = useVaultDocuments();
  const properties = useQuery(propertiesQuery);
  const [uploadState, setUploadState] = useState<UploadState>({ phase: "idle" });
  /** Counts up when a new upload starts or the page is left: what was being followed before is dropped. */
  const current = useRef(0);
  useEffect(() => () => { current.current++; }, []);

  const refresh = useCallback(() => cache.invalidateQueries({ queryKey: VAULT }), [cache]);

  /** Follows how reading the document goes, for up to a minute. Each question waits for the last answer. */
  const follow = useCallback(async (documentId: string) => {
    const mine = current.current;
    let status: ExtractStatus = "processing";
    for (let i = 0; i < POLL_MAX_ATTEMPTS && !FINISHED.includes(status); i++) {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      if (current.current !== mine) return;
      status = (await getExtractionStatus(documentId)) ?? status;
      if (current.current !== mine) return;
    }
    setUploadState({ phase: "done", documentId, status });
    await refresh();
  }, [refresh]);

  const upload = useCallback(async (file: File, docType: VaultDocType) => {
    const mine = ++current.current;
    setUploadState({ phase: "uploading", fileName: file.name, progress: 0 });

    // The upload reports no progress of its own, so the bar only shows that something is happening.
    const progress = setInterval(() => {
      setUploadState((s) => (s.phase === "uploading" ? { ...s, progress: Math.min(s.progress + 20, 90) } : s));
    }, 150);
    const result = await uploadVaultDocument(file, docType);
    clearInterval(progress);
    if (current.current !== mine) return;

    if (!result.ok) { setUploadState({ phase: "error", message: result.error }); return; }
    setUploadState({ phase: "processing", documentId: result.document.id, fileName: file.name });
    void refresh();
    void follow(result.document.id);
  }, [refresh, follow]);

  /** False when it couldn't be removed. */
  const remove = useCallback(async (documentId: string): Promise<boolean> => {
    const removed = await deleteVaultDocument(documentId);
    if (removed) await refresh();
    return removed;
  }, [refresh]);

  const dismissUpload = useCallback(() => setUploadState({ phase: "idle" }), []);

  return { documents, properties, uploadState, upload, remove, view: getVaultDocumentUrl, dismissUpload };
}
