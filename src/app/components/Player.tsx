import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import type { ExportAspect, KeepRange } from '../../types.ts';
import { formatTime, mediaToOutputTime, nextKeptTime, outputDuration, rangeIndexAt } from '../../lib/timeline.ts';
import { Pause, Play, Waves } from '../icons.tsx';
import { useTime, type TimeStore } from '../timeStore.ts';

export interface PlayerHandle {
  seek(t: number): void;
  toggle(): void;
  play(): void;
  pause(): void;
  isPlaying(): boolean;
}

interface Props {
  src: string;
  hasVideo: boolean;
  videoSize: { width: number; height: number } | null;
  duration: number;
  ranges: KeepRange[];
  peaks: number[] | null;
  aspect: ExportAspect;
  time: TimeStore;
  overlay?: ReactNode;
  onPlayingChange?(playing: boolean): void;
}

/**
 * Plays the source file but skips every cut in real time (requestAnimationFrame), so what you hear
 * is the edited result. Times shown are output (edited) time.
 */
export const Player = forwardRef<PlayerHandle, Props>(function Player(
  { src, hasVideo, videoSize, duration, ranges, peaks, aspect, time, overlay, onPlayingChange },
  ref,
) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const rangesRef = useRef(ranges);
  rangesRef.current = ranges;

  // Skip loop: while playing, jump over cuts and stop after the last kept range.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const v = video.current;
      if (!v) return;
      const t = v.currentTime;
      const rs = rangesRef.current;
      const jump = nextKeptTime(t, rs);
      if (jump !== null && jump > t) {
        v.currentTime = jump;
      } else if (rs.length && t >= rs[rs.length - 1].end - 0.005) {
        v.pause();
      } else if (!rs.length) {
        v.pause();
      }
      time.set(v.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, time]);

  const play = useCallback(() => {
    const v = video.current;
    if (!v) return;
    const rs = rangesRef.current;
    if (!rs.length) return;
    // starting inside a cut or after the end: move to the next kept audio (or wrap to the start)
    if (v.currentTime >= rs[rs.length - 1].end - 0.02) v.currentTime = rs[0].start;
    else if (rangeIndexAt(v.currentTime, rs) < 0) v.currentTime = nextKeptTime(v.currentTime, rs) ?? rs[0].start;
    void v.play();
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      seek(t) {
        const v = video.current;
        if (!v) return;
        v.currentTime = Math.max(0, Math.min(t, duration));
        time.set(v.currentTime);
      },
      play,
      pause: () => video.current?.pause(),
      toggle() {
        const v = video.current;
        if (!v) return;
        if (v.paused) play();
        else v.pause();
      },
      isPlaying: () => !!video.current && !video.current.paused,
    }),
    [duration, play, time],
  );

  const setP = (p: boolean) => {
    setPlaying(p);
    onPlayingChange?.(p);
  };

  const ratio = videoSize && hasVideo ? videoSize.width / videoSize.height : 16 / 9;

  return (
    <div className="player">
      <div className="player-frame">
      <div className="stage" style={{ aspectRatio: String(ratio), height: `min(46vh, ${(100 / ratio).toFixed(3)}cqw)` }}>
        <video
          ref={video}
          src={src}
          preload="auto"
          playsInline
          onPlay={() => setP(true)}
          onPause={() => setP(false)}
          onEnded={() => setP(false)}
          onSeeked={(e) => time.set(e.currentTarget.currentTime)}
          onClick={() => (video.current?.paused ? play() : video.current?.pause())}
          style={{ display: hasVideo ? 'block' : 'none' }}
        />
        {!hasVideo && (
          <div className="audio-only">
            <Waves width={28} height={28} />
            Audio only
          </div>
        )}
        {hasVideo && videoSize && <CropGuide aspect={aspect} size={videoSize} />}
        {overlay}
      </div>
      </div>
      <Transport playing={playing} onToggle={() => (playing ? video.current?.pause() : play())} time={time} ranges={ranges} />
      <CutMap
        duration={duration}
        ranges={ranges}
        peaks={peaks}
        time={time}
        onSeek={(t) => {
          const v = video.current;
          if (v) v.currentTime = t;
          time.set(t);
        }}
      />
    </div>
  );
});

function Transport({ playing, onToggle, time, ranges }: { playing: boolean; onToggle(): void; time: TimeStore; ranges: KeepRange[] }) {
  const t = useTime(time);
  const total = outputDuration(ranges);
  const out = mediaToOutputTime(t, ranges);
  // inside a cut: show the time of the next kept frame
  let shown = out;
  if (shown === null) {
    let acc = 0;
    for (const r of ranges) {
      if (r.start > t) break;
      acc += r.end - r.start;
    }
    shown = acc;
  }
  return (
    <div className="transport">
      <button className="play" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)">
        {playing ? <Pause /> : <Play />}
      </button>
      <div className="time num">
        <strong>{formatTime(shown, true)}</strong> / {formatTime(total, true)}
      </div>
    </div>
  );
}

function CropGuide({ aspect, size }: { aspect: ExportAspect; size: { width: number; height: number } }) {
  if (aspect === 'source') return null;
  const target = aspect === '9:16' ? 9 / 16 : aspect === '1:1' ? 1 : 16 / 9;
  const src = size.width / size.height;
  if (Math.abs(src - target) < 0.01) return null;
  if (src > target) {
    const keep = target / src; // fraction of width kept
    const side = ((1 - keep) / 2) * 100;
    return (
      <div className="crop-guide">
        <div className="mask" style={{ left: 0, width: `${side}%` }} />
        <div className="mask" style={{ right: 0, width: `${side}%` }} />
      </div>
    );
  }
  const keep = src / target;
  const band = ((1 - keep) / 2) * 100;
  return (
    <div className="crop-guide">
      <div className="mask h" style={{ top: 0, height: `${band}%` }} />
      <div className="mask h" style={{ bottom: 0, height: `${band}%` }} />
    </div>
  );
}

/** Whole-file overview: waveform, cut regions in the accent, playhead. Click to seek. */
function CutMap({ duration, ranges, peaks, time, onSeek }: { duration: number; ranges: KeepRange[]; peaks: number[] | null; time: TimeStore; onSeek(t: number): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const t = useTime(time);

  useEffect(() => {
    const c = canvas.current;
    if (!c || duration <= 0) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = c.clientHeight;
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      const g = c.getContext('2d');
      if (!g) return;
      g.scale(dpr, dpr);
      g.clearRect(0, 0, w, h);
      const x = (s: number) => (s / duration) * w;
      // cut regions
      g.fillStyle = 'rgba(255, 90, 71, 0.16)';
      let prev = 0;
      for (const r of [...ranges, { start: duration, end: duration }]) {
        if (r.start > prev) g.fillRect(x(prev), 0, Math.max(1, x(r.start) - x(prev)), h);
        prev = r.end;
      }
      // waveform (or a flat line while peaks load)
      const mid = h / 2;
      const n = peaks?.length ?? 0;
      const bars = Math.floor(w / 2);
      for (let b = 0; b < bars; b++) {
        const tt = ((b + 0.5) / bars) * duration;
        const kept = rangeIndexAt(tt, ranges) >= 0;
        const p = n ? peaks![Math.min(n - 1, Math.floor((b / bars) * n))] : 0.08;
        const amp = Math.max(1, p * (h / 2 - 4));
        g.fillStyle = kept ? 'rgba(237, 237, 239, 0.55)' : 'rgba(255, 90, 71, 0.55)';
        g.fillRect(b * 2, mid - amp, 1.2, amp * 2);
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [duration, ranges, peaks]);

  return (
    <div
      className="cutmap"
      onMouseDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSeek(((e.clientX - r.left) / r.width) * duration);
      }}
      role="slider"
      aria-label="Timeline"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(t)}
    >
      <canvas ref={canvas} />
      <div className="head" style={{ left: `${duration ? (t / duration) * 100 : 0}%` }} />
    </div>
  );
}
