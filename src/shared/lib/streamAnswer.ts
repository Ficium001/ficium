/** Reads an AI answer from our server as it is written. */
import { apiFetch } from "./apiClient";

const LONGEST_ANSWER_MS = 60_000;

type StreamCallbacks = {
  onToken: (token: string) => void;
  onDone:  (fullText: string) => void;
  onError: (err: string) => void;
};

/**
 * The endpoint sends SSE: `data: {"text":"..."}` pieces, then `data: [DONE]`.
 * After `signal` aborts, nothing more is called: whoever asked has left.
 */
export async function streamAnswer(
  endpoint: string,
  body: Record<string, unknown>,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  let full = "";
  // Stops when the caller leaves, or after a minute. (AbortSignal.any would do it, but needs iOS 17.4.)
  const stop = new AbortController();
  const abort = () => stop.abort();
  signal?.addEventListener("abort", abort);
  const timer = setTimeout(abort, LONGEST_ANSWER_MS);
  try {
    const res = await apiFetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: stop.signal,
    });

    if (!res.ok || !res.body) {
      callbacks.onError(`Request failed: ${res.status}`);
      return;
    }

    const reader  = res.body.getReader();
    const decoder = new TextDecoder();
    let   buffer  = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const payload = line.slice(6).trim();
        if (payload === "[DONE]") { callbacks.onDone(full); return; }
        try {
          const parsed = JSON.parse(payload);
          if (parsed.error) { callbacks.onError(parsed.error); return; }
          if (parsed.text)  { full += parsed.text; callbacks.onToken(parsed.text); }
        } catch { /* ignore malformed */ }
      }
    }
    callbacks.onDone(full);
  } catch (e: unknown) {
    if (!signal?.aborted) callbacks.onError(e instanceof Error ? e.message : "Network error");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

