/**
 * An offer's video. In the list it plays without sound while it is on the screen, unless the phone asks for less movement or
 * less data; it can always be stopped. On its own page it has the phone's own controls and starts when asked.
 */
import { useEffect, useRef, useState } from "react";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { count } from "../lib/count";
import { useInView } from "../hooks/useInView";

const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
const round = "relative z-10 w-11 h-11 grid place-items-center rounded-full bg-ink/70 text-white";

export function OfferVideo({ post, src, poster, about, inList }: { post: string; src: string; poster?: string; about: string; inList?: true }) {
  const box = useRef<HTMLDivElement>(null), video = useRef<HTMLVideoElement>(null), counted = useRef({ played: false, finished: false });
  const inView = useInView(box);
  const [wanted, setWanted] = useState(() => !calm());
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    if (!inList || !video.current) return;
    // A phone saving its battery refuses to start one: then it waits for the button.
    if (inView && wanted) video.current.play()?.catch(() => setWanted(false)); else video.current.pause();
  }, [inList, inView, wanted]);

  const watch = () => {
    const { currentTime: at, duration } = video.current!;
    if (!counted.current.played && (at >= 3 || at >= duration * 0.95)) { counted.current.played = true; count(post, "played"); }
    if (!counted.current.finished && at >= duration * 0.95) { counted.current.finished = true; count(post, "finished"); }
  };
  const shared = { ref: video, src, poster, "aria-label": about, playsInline: true, onTimeUpdate: watch };

  if (!inList) return <video {...shared} controls preload="metadata" className="w-full aspect-square object-contain rounded-2xl bg-ink" />;
  return (
    <div ref={box} className="relative">
      <video {...shared} muted={muted} loop preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} className="w-full aspect-square object-cover bg-surface" />
      <div className="absolute right-3 bottom-3 flex gap-2">
        <button type="button" className={round} aria-label={playing ? "Stop the video" : "Play the video"} onClick={() => setWanted(!playing)}>{playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}</button>
        <button type="button" className={round} aria-label={muted ? "Turn the sound on" : "Turn the sound off"} onClick={() => setMuted(!muted)}>{muted ? <VolumeX size={18} aria-hidden /> : <Volume2 size={18} aria-hidden />}</button>
      </div>
    </div>
  );
}
