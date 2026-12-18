import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { scanWithNativeScanner } from "@/shared/platform/documentScanner";

/**
 * Capture a document (ID card, proof of address, permit) cropped to the
 * document, not the table it lies on.
 *
 *  - App (iOS/Android): the phone's own document scanner — edge detection,
 *    perspective correction, crop (see shared/platform/documentScanner).
 *  - Browser: a live camera with a document-shaped frame; the photo is cropped
 *    to the frame at full camera resolution.
 *  - Either way, "Upload a file instead" keeps the plain picker (gallery, PDF),
 *    and it is the fallback when there is no camera or permission is refused.
 */

type DocumentShape = "card" | "page";

/** ID-1 card (85.6 × 54 mm) and A4 page (210 × 297 mm), width / height. */
const ASPECT: Record<DocumentShape, number> = { card: 85.6 / 54, page: 210 / 297 };

type Props = {
  icon: ReactNode;
  title: string;
  hint: string;
  file: File | null;
  onFile: (f: File | null) => void;
  inputId: string;
  shape: DocumentShape;
  accept?: string;
};

function humanFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DocumentCapture({ icon, title, hint, file, onFile, inputId, shape, accept = "image/jpeg,image/png" }: Props) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const pickerRef = useRef<HTMLInputElement>(null);

  const start = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const scanned = await scanWithNativeScanner(inputId);
      if (scanned === "unavailable") {
        if (canUseCamera()) setCameraOpen(true);
        else pickerRef.current?.click();
      } else if (scanned) {
        onFile(scanned);
      }
    } finally {
      setBusy(false);
    }
  }, [busy, inputId, onFile]);

  return (
    <>
      <div className={[
        "rounded-xl border-[1.5px] border-dashed transition-colors px-4 py-5",
        file ? "bg-mint/15 border-mint" : "bg-surface border-ink/15",
      ].join(" ")}>
        <button type="button" onClick={start} disabled={busy}
          className="w-full text-left flex items-start gap-3 disabled:opacity-60">
          <div className={["w-10 h-10 rounded-xl grid place-items-center shrink-0", file ? "bg-mint text-ink" : "bg-ficium/10 text-ficium"].join(" ")}>
            {icon}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold text-ink">{title}</div>
            <div className="text-xs text-muted mt-0.5">{hint}</div>
            {file && <div className="mt-2 text-xs font-medium text-ink/80">✓ Captured ({humanFileSize(file.size)}) · tap to retake</div>}
          </div>
        </button>
        <label htmlFor={inputId} className="mt-3 ml-[52px] inline-block text-xs text-ficium underline cursor-pointer">
          Upload a file instead
        </label>
        <input id={inputId} ref={pickerRef} type="file" accept={accept} className="hidden"
          onChange={(e) => { onFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
      </div>
      {cameraOpen && (
        <CameraFrame shape={shape} name={inputId}
          onCancel={() => setCameraOpen(false)}
          onCapture={(f) => { setCameraOpen(false); onFile(f); }}
          onUnavailable={() => { setCameraOpen(false); pickerRef.current?.click(); }} />
      )}
    </>
  );
}

function canUseCamera(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

/** Where the frame sits on screen, as a fraction of the viewport. */
export function frameRect(viewW: number, viewH: number, aspect: number) {
  let w = Math.min(viewW * 0.88, 560);
  let h = w / aspect;
  const maxH = viewH * 0.62;
  if (h > maxH) { h = maxH; w = h * aspect; }
  return { x: (viewW - w) / 2, y: (viewH - h) / 2, w, h };
}

/**
 * Map the on-screen frame to the camera's own pixels. The video fills the
 * screen with object-fit: cover, so it is scaled by the larger ratio and
 * centred; undo both.
 */
export function frameToVideo(
  frame: { x: number; y: number; w: number; h: number },
  viewW: number, viewH: number, videoW: number, videoH: number,
) {
  const scale = Math.max(viewW / videoW, viewH / videoH);
  const offX = (videoW * scale - viewW) / 2;
  const offY = (videoH * scale - viewH) / 2;
  const sx = Math.max(0, (frame.x + offX) / scale);
  const sy = Math.max(0, (frame.y + offY) / scale);
  return {
    sx, sy,
    sw: Math.min(videoW - sx, frame.w / scale),
    sh: Math.min(videoH - sy, frame.h / scale),
  };
}

function CameraFrame({ shape, name, onCapture, onCancel, onUnavailable }: {
  shape: DocumentShape; name: string;
  onCapture: (f: File) => void; onCancel: () => void; onUnavailable: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState({ w: 0, h: 0 });
  // Latest callback without restarting the camera on every parent render.
  const unavailableRef = useRef(onUnavailable);
  useEffect(() => { unavailableRef.current = onUnavailable; }, [onUnavailable]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1440 } },
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        const v = videoRef.current!;
        v.srcObject = stream;
        await v.play();
        setReady(true);
      } catch {
        if (!cancelled) unavailableRef.current();   // no camera or permission refused
      }
    })();
    return () => { cancelled = true; stream?.getTracks().forEach((t) => t.stop()); };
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

  const frame = frameRect(view.w, view.h, ASPECT[shape]);

  const capture = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const { sx, sy, sw, sh } = frameToVideo(frame, view.w, view.h, v.videoWidth, v.videoHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw);
    canvas.height = Math.round(sh);
    canvas.getContext("2d")!.drawImage(v, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((b) => { if (b) onCapture(new File([b], `${name}.jpg`, { type: "image/jpeg" })); }, "image/jpeg", 0.92);
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black" role="dialog" aria-modal="true" aria-label="Scan document">
      <div ref={boxRef} className="absolute inset-0 overflow-hidden">
        <video ref={videoRef} playsInline muted className="absolute inset-0 w-full h-full object-cover" />
        {view.w > 0 && (
          <div className="absolute rounded-xl border-2 border-white pointer-events-none"
            style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h, boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)" }} />
        )}
      </div>
      <div className="absolute top-0 inset-x-0 p-4 flex items-start justify-between text-white">
        <p className="text-sm font-medium max-w-[80%]" style={{ paddingTop: "env(safe-area-inset-top)" }}>
          {shape === "card" ? "Fit the front of your card inside the frame" : "Fit the whole page inside the frame"}
        </p>
        <button type="button" onClick={onCancel} aria-label="Close camera" className="p-2 -m-2"
          style={{ marginTop: "env(safe-area-inset-top)" }}>
          <X size={22} />
        </button>
      </div>
      <div className="absolute bottom-0 inset-x-0 pb-8 flex justify-center" style={{ paddingBottom: "max(2rem, env(safe-area-inset-bottom))" }}>
        <button type="button" onClick={capture} disabled={!ready} aria-label="Take photo"
          className="w-[72px] h-[72px] rounded-full bg-white border-[5px] border-white/40 disabled:opacity-40" />
      </div>
    </div>
  );
}
