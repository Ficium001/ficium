import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Zap, Loader2 } from "lucide-react";
import type { Country, IdDocument } from "@/shared/config/countries";
import { scanWithNativeScanner } from "@/shared/platform/documentScanner";
import { CornerAdjust } from "@/shared/ui/base/CornerAdjust";
import { frameRect, frameToVideo, photoToCanvas } from "@/shared/ui/base/DocumentCapture";
import type { Pt } from "@/shared/lib/docWarp";

// ─────────────────────────────────────────────────────────────────────────────
// ScanIdScreen — step 1 of sign-up, full screen and dark, as designed.
//
//  - App: the phone's own document scanner opens straight away (it finds the
//    card's edges and crops by itself).
//  - Browser: the live camera opens straight away, with a frame shaped like the
//    chosen document. The photo is then cropped to the document (CornerAdjust).
//  - Tabs switch the document (NIC / passport) when the country accepts more
//    than one. "Upload a photo" and "Type my details" are always there.
// ─────────────────────────────────────────────────────────────────────────────

const ASPECT: Record<IdDocument["shape"], number> = { card: 85.6 / 54, page: 125 / 88 };
const INSET: Pt[] = [{ x: 0.06, y: 0.06 }, { x: 0.94, y: 0.06 }, { x: 0.94, y: 0.94 }, { x: 0.06, y: 0.94 }];

type Props = {
  country: Country;
  doc: IdDocument;
  onDoc: (d: IdDocument) => void;
  stepLabel: string;
  reading: boolean;                       // the scan is being read
  message: string | null;                 // a problem from the last attempt
  onFile: (f: File) => void;
  onManual: () => void;
  onBack: () => void;
};

export function ScanIdScreen({ country, doc, onDoc, stepLabel, reading, message, onFile, onManual, onBack }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const [mode, setMode] = useState<"starting" | "camera" | "nocamera">("starting");
  const [view, setView] = useState({ w: 0, h: 0 });
  const [torch, setTorch] = useState<boolean | null>(null);   // null: not supported
  const [adjust, setAdjust] = useState<{ image: HTMLCanvasElement; fallback: Pt[] } | null>(null);

  // Native scanner first (app); else the browser camera.
  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      const native = await scanWithNativeScanner("id-document");
      if (cancelled) return;
      if (native !== "unavailable") {
        if (native) onFile(native);
        setMode("nocamera");          // cancelled or done: show the buttons
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) { setMode("nocamera"); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1440 } },
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        const v = videoRef.current!;
        v.srcObject = stream;
        await v.play();
        const track = stream.getVideoTracks()[0] ?? null;
        trackRef.current = track;
        const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
        if (caps.torch) setTorch(false);
        setMode("camera");
      } catch {
        if (!cancelled) setMode("nocamera");   // refused or no camera
      }
    })();
    return () => { cancelled = true; stream?.getTracks().forEach((t) => t.stop()); };
    // Runs once: switching NIC/passport only changes the frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setView({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The frame sits in the middle band of the screen, under the title.
  const band = { top: 230, h: Math.max(160, view.h - 230 - 210) };
  const f = frameRect(view.w, band.h, ASPECT[doc.shape]);
  const frame = { ...f, y: band.top + f.y };

  const capture = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth; canvas.height = v.videoHeight;
    canvas.getContext("2d")!.drawImage(v, 0, 0);
    const { sx, sy, sw, sh } = frameToVideo(frame, view.w, view.h, v.videoWidth, v.videoHeight);
    const W = v.videoWidth, H = v.videoHeight;
    setAdjust({ image: canvas, fallback: [
      { x: sx / W, y: sy / H }, { x: (sx + sw) / W, y: sy / H },
      { x: (sx + sw) / W, y: (sy + sh) / H }, { x: sx / W, y: (sy + sh) / H },
    ] });
  };

  const toggleTorch = async () => {
    const t = trackRef.current;
    if (!t || torch === null) return;
    try {
      await t.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch { setTorch(null); }
  };

  const round = "w-11 h-11 rounded-full grid place-items-center bg-white/12 text-white";
  const ghost = "flex-1 h-[52px] rounded-pill border-[1.5px] border-white/25 bg-transparent text-white text-[15px] font-semibold";

  return (
    <div className="fixed inset-0 z-[90] bg-night text-white" style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div ref={boxRef} className="absolute inset-0 overflow-hidden">
        <video ref={videoRef} playsInline muted aria-hidden="true"
          className={["absolute inset-0 w-full h-full object-cover", mode === "camera" ? "" : "invisible"].join(" ")} />
        {mode === "camera" && view.w > 0 && (
          <div className="absolute rounded-[20px] border-[3px] border-mint pointer-events-none"
            style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h, boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)" }} />
        )}
      </div>

      <div className="relative h-full flex flex-col">
        <div className="flex items-center justify-between px-5 pt-[18px]">
          <button type="button" onClick={onBack} aria-label="Back" className={round}><ArrowLeft size={22} /></button>
          <span className="text-[13px] font-semibold text-white/75">{stepLabel}</span>
          {torch !== null
            ? <button type="button" onClick={toggleTorch} aria-label={torch ? "Turn off torch" : "Turn on torch"} aria-pressed={torch}
                className={[round, torch ? "bg-white text-night" : ""].join(" ")}><Zap size={20} /></button>
            : <span className="w-11" />}
        </div>

        <div className="px-6 pt-5 text-center">
          {country.ids.length > 1 && (
            <div role="tablist" aria-label="ID document" className="inline-flex bg-white/10 rounded-pill p-1 mb-[18px]">
              {country.ids.map((d) => (
                <button key={d.id} type="button" role="tab" aria-selected={d.id === doc.id} onClick={() => onDoc(d)}
                  className={["h-9 px-4 rounded-pill text-sm font-semibold", d.id === doc.id ? "bg-white text-fg" : "text-white/85"].join(" ")}>
                  {d.label}
                </button>
              ))}
            </div>
          )}
          <h1 className="font-display text-[28px] leading-[1.1] font-bold tracking-display m-0">{doc.title}</h1>
          <p className="text-[15px] text-white/72 mt-2 m-0">It fills in your details. Nothing to type.</p>
        </div>

        <div className="flex-1 flex flex-col items-center justify-end pb-3">
          {reading
            ? <span className="inline-flex items-center gap-2 bg-mint/16 text-mint px-3.5 py-2 rounded-pill text-sm font-semibold"><Loader2 size={16} className="animate-spin" /> Reading your card…</span>
            : message
              ? <span role="alert" className="mx-6 text-center bg-danger-on-night/15 text-danger-on-night px-3.5 py-2 rounded-2xl text-sm font-semibold">{message}</span>
              : mode === "nocamera"
                ? <span className="mx-6 text-center text-sm text-white/72">Camera not available. Upload a photo of your {doc.label} or type your details.</span>
                : null}
        </div>

        <div className="px-6 pb-[34px] flex flex-col items-center gap-[18px]">
          {mode === "camera" && (
            <>
              <p className="m-0 text-[13px] text-white/65 text-center">Fit the {doc.label} in the frame, then tap the button.</p>
              <button type="button" onClick={capture} disabled={reading} aria-label="Take photo"
                className="w-[72px] h-[72px] rounded-full bg-white border-[5px] border-white/40 disabled:opacity-40" />
            </>
          )}
          <div className="flex gap-2.5 w-full">
            <button type="button" className={ghost} onClick={() => pickerRef.current?.click()}>Upload a photo</button>
            <button type="button" className={ghost} onClick={onManual}>Type my details</button>
          </div>
        </div>
      </div>

      <input ref={pickerRef} type="file" accept="image/jpeg,image/png" className="hidden" aria-label="Upload a photo"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          void photoToCanvas(file).then((image) => image ? setAdjust({ image, fallback: INSET }) : onFile(file));
        }} />

      {adjust && (
        <CornerAdjust image={adjust.image} name="id-document" fallback={adjust.fallback}
          onCancel={() => setAdjust(null)}
          onDone={(file) => { setAdjust(null); onFile(file); }} />
      )}
    </div>
  );
}
