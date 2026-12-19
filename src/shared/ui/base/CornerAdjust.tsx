import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { detectDocumentCorners } from "@/shared/lib/kycScan";
import { isConvexQuad, outputSize, warpQuad, type Pt } from "@/shared/lib/docWarp";

/**
 * Browser document crop: the server finds the document's corners, the
 * borrower nudges them if needed, and the page is straightened here at full
 * resolution. The app shell uses the phone's own scanner instead.
 *
 * `fallback` (fractions) is where the corners start if nothing was found,
 * e.g. the camera's guide frame.
 */
export function CornerAdjust({ image, name, fallback, onDone, onCancel }: {
  image: HTMLCanvasElement;            // the full-resolution photo
  name: string;
  fallback: Pt[];
  onDone: (f: File) => void;
  onCancel: () => void;
}) {
  const [corners, setCorners] = useState<Pt[] | null>(null);   // fractions of the photo
  const [detecting, setDetecting] = useState(true);
  const [saving, setSaving] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const dragging = useRef<number | null>(null);
  const fallbackRef = useRef(fallback);
  const preview = useMemo(() => image.toDataURL("image/jpeg", 0.85), [image]);

  // Ask the server for the corners, sending a small copy of the photo.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const found = await detectDocumentCorners(smallJpegB64(image, 1000));
      if (cancelled) return;
      setCorners(found ?? fallbackRef.current);
      setDetecting(false);
    })();
    return () => { cancelled = true; };
  }, [image]);

  // Fit the photo inside the screen.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const fit = () => {
      const k = Math.min(el.clientWidth / image.width, el.clientHeight / image.height);
      setBox({ w: image.width * k, h: image.height * k });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [image]);

  const toPx = (p: Pt) => ({ x: p.x * box.w, y: p.y * box.h });
  const valid = !!corners && isConvexQuad(corners);

  const move = (e: React.PointerEvent) => {
    const i = dragging.current;
    if (i === null || !corners || !boxRef.current) return;
    const stage = boxRef.current.querySelector("[data-stage]")!.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - stage.left) / stage.width));
    const y = Math.min(1, Math.max(0, (e.clientY - stage.top) / stage.height));
    setCorners(corners.map((c, k) => (k === i ? { x, y } : c)));
  };

  const confirm = () => {
    if (!corners || !valid) return;
    setSaving(true);
    // Let the spinner paint before the (synchronous) warp.
    requestAnimationFrame(() => {
      const px = corners.map((c) => ({ x: c.x * image.width, y: c.y * image.height }));
      const { w, h } = outputSize(px);
      const src = image.getContext("2d")!.getImageData(0, 0, image.width, image.height);
      const out = warpQuad(src, px, w, h);
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d")!.putImageData(new ImageData(out, w, h), 0, 0);
      canvas.toBlob((b) => {
        setSaving(false);
        if (b) onDone(new File([b], `${name}.jpg`, { type: "image/jpeg" }));
      }, "image/jpeg", 0.92);
    });
  };

  return (
    <div className="fixed inset-0 z-[110] bg-black text-white flex flex-col" role="dialog" aria-modal="true" aria-label="Adjust document corners">
      <div className="flex items-start justify-between p-4" style={{ paddingTop: "max(1rem, env(safe-area-inset-top))" }}>
        <p className="text-sm font-medium max-w-[80%]">
          {detecting ? "Finding your document…" : "Drag the corners onto the document's corners"}
        </p>
        <button type="button" onClick={onCancel} aria-label="Retake" className="p-2 -m-2"><X size={22} /></button>
      </div>

      <div ref={boxRef} className="flex-1 min-h-0 grid place-items-center px-4"
        onPointerMove={move} onPointerUp={() => { dragging.current = null; }} onPointerCancel={() => { dragging.current = null; }}>
        <div data-stage className="relative touch-none select-none" style={{ width: box.w, height: box.h }}>
          <img src={preview} alt="" className="absolute inset-0 w-full h-full" draggable={false} />
          {corners && box.w > 0 && (
            <svg className="absolute inset-0 w-full h-full overflow-visible" viewBox={`0 0 ${box.w} ${box.h}`}>
              <polygon points={corners.map((c) => { const p = toPx(c); return `${p.x},${p.y}`; }).join(" ")}
                fill="color-mix(in srgb, var(--color-brand-2) 18%, transparent)" stroke={valid ? "var(--color-brand-2)" : "var(--color-danger-bright)"} strokeWidth={2} />
              {corners.map((c, i) => {
                const p = toPx(c);
                return (
                  <circle key={i} cx={p.x} cy={p.y} r={14} fill="white" strokeWidth={3}
                    style={{ cursor: "grab", stroke: "var(--color-brand-2)" }}
                    onPointerDown={(e) => { dragging.current = i; (e.target as Element).setPointerCapture?.(e.pointerId); }} />
                );
              })}
            </svg>
          )}
          {detecting && <div className="absolute inset-0 grid place-items-center bg-black/30"><Loader2 className="animate-spin" /></div>}
        </div>
      </div>

      <div className="p-4 flex gap-3" style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
        <button type="button" onClick={onCancel} className="flex-1 h-12 rounded-xl border border-white/30">Retake</button>
        <button type="button" onClick={confirm} disabled={!valid || detecting || saving}
          className="flex-1 h-12 rounded-xl bg-white text-ink font-semibold disabled:opacity-40">
          {saving ? "Saving…" : "Use this"}
        </button>
      </div>
    </div>
  );
}

/** A small JPEG of the photo, as base64 without the data: prefix. */
function smallJpegB64(src: HTMLCanvasElement, maxSide: number): string {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = document.createElement("canvas");
  c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.8).split(",")[1] ?? "";
}
