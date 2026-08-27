import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { toast } from 'sonner';
import { engineSrc, instantiate } from '../runtime/engine';
import {
  configs,
  dismissHints,
  reportCompileRevert,
  reportRuntimeError,
  runtime,
  useStudio,
} from '../state/store';
import type { Effect, ShaderId } from '../shaders/types';

/** The surface lineup: the same engine live in four frames at once — tile,
 *  story, feed, hero (or watch, phone, tablet, desktop for hardware) — every
 *  instance reading the one shared config by reference, so a slider moves all
 *  four. One rAF loop, a pointer per frame. The hero carries `id="c"` so PNG,
 *  MP4 and the export keep talking to a main canvas. */

export const LINEUPS = ['single', 'bare', 'placement', 'spec', 'hardware'] as const;

interface Frame {
  id: string;
  ratio: string;
  out: string;
  w: number;
  h: number;
  sr: number;
  copy?: boolean;
  pad?: number;
  r?: number;
}
const SLOTS: Frame[] = [
  { id: 'tile', ratio: '1:1', out: '1080 × 1080', w: 88, h: 88, sr: 20 },
  { id: 'story', ratio: '9:16', out: '1080 × 1920', w: 170, h: 302, sr: 14 },
  { id: 'feed', ratio: '4:5', out: '1080 × 1350', w: 224, h: 280, sr: 14 },
  { id: 'hero', ratio: '16:9', out: '1920 × 1080', w: 440, h: 248, sr: 14, copy: true },
];
const DEVICES: Frame[] = [
  { id: 'watch', ratio: '1:1', out: '', w: 76, h: 76, pad: 6, r: 24, sr: 18 },
  { id: 'phone', ratio: '9:19.5', out: '', w: 150, h: 322, pad: 8, r: 28, sr: 20 },
  { id: 'tablet', ratio: '3:4', out: '', w: 232, h: 304, pad: 10, r: 18, sr: 8 },
  { id: 'desktop', ratio: '16:10', out: '', w: 440, h: 278, pad: 10, r: 12, sr: 4, copy: true },
];

function framesFor(set: number): Frame[] {
  if (set === 4) return DEVICES;
  if (set === 3) return SLOTS.map((f) => ({ ...f, sr: 0 }));
  return SLOTS;
}

/** relative luminance of a #rrggbb, for picking legible chrome over the ground */
function lum(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

export default function Lineup({ id, set }: { id: ShaderId; set: number }) {
  const frames = framesFor(set);
  const setId = LINEUPS[set] || 'bare';
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const overlay = useStudio((s) => s.overlay);
  const [k, setK] = useState(1);

  /* fit the row to the stage width — the same k the artifact used */
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const need = frames.reduce((a, F) => a + F.w + (F.pad || 0) * 2 + 24, 0) + 34 * 3;
    const fit = () => setK(Math.min(1.4, Math.max(0.4, (el.clientWidth - 48) / need)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set]);

  /* engines: one instance per frame, all reading the same config by reference */
  useEffect(() => {
    const C = configs[id];
    const canvases = canvasRefs.current.slice(0, frames.length).filter(Boolean) as HTMLCanvasElement[];
    if (canvases.length !== frames.length) return;
    runtime.broken = false;
    const overrides = useStudio.getState().codeOverrides;
    let src = engineSrc(id, overrides);
    const effects: Effect[] = [];
    const mice: [number, number][] = [];
    const cleanups: (() => void)[] = [];
    for (const canvas of canvases) {
      let effect: Effect;
      try {
        effect = instantiate(src, canvas, C);
      } catch (err) {
        if (overrides[id]) {
          reportCompileRevert(id, String((err as Error).message || err));
          src = engineSrc(id, {});
          effect = instantiate(src, canvas, C);
        } else {
          throw err;
        }
      }
      effects.push(effect);
      const mouse: [number, number] = [99, 99];
      mice.push(mouse);
      const onMove = (ev: PointerEvent) => {
        const r = canvas.getBoundingClientRect();
        mouse[0] = ((ev.clientX - r.left) / r.width - 0.5) * 2;
        mouse[1] = (0.5 - (ev.clientY - r.top) / r.height) * 2;
      };
      const onLeave = () => {
        mouse[0] = 99;
        mouse[1] = 99;
      };
      canvas.addEventListener('pointerdown', dismissHints, { once: true });
      canvas.addEventListener('pointermove', onMove);
      canvas.addEventListener('pointerleave', onLeave);
      cleanups.push(() => {
        canvas.removeEventListener('pointermove', onMove);
        canvas.removeEventListener('pointerleave', onLeave);
      });
    }
    // the studio talks to one effect (rebuild on control change): fan out to every frame
    runtime.effect = {
      frame() {},
      rebuild: () => effects.forEach((e) => e.rebuild?.()),
      dispose: () => effects.forEach((e) => e.dispose?.()),
    };
    const hero = canvases[canvases.length - 1];

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, Number(C.dprCap) || 2);
      for (const cv of canvases) {
        const w = Math.round(cv.clientWidth * dpr);
        const h = Math.round(cv.clientHeight * dpr);
        if (cv.width !== w || cv.height !== h) {
          cv.width = w;
          cv.height = h;
        }
      }
    };

    let raf = 0;
    let last = performance.now();
    let ema = 16.7;
    let lastFpsPush = 0;
    const loop = (now: number) => {
      resize();
      const dt = Math.min(Math.max((now - last) / 1000, 0.001), 0.05);
      last = now;
      if (!runtime.broken) {
        try {
          effects.forEach((e, i) => e.frame(C.paused ? 0 : dt, mice[i]));
        } catch (err) {
          runtime.broken = true;
          reportRuntimeError(String((err as Error).message || err));
        }
      }
      if (runtime.pngRequest) {
        runtime.pngRequest = false;
        hero.toBlob((blob) => {
          if (!blob) return;
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `${id}.png`;
          a.click();
          URL.revokeObjectURL(a.href);
          toast('png saved ✓');
        }, 'image/png');
      }
      ema = ema * 0.95 + dt * 1000 * 0.05;
      if (now - lastFpsPush > 500) {
        lastFpsPush = now;
        useStudio.setState({ fps: Math.round(1000 / ema), ms: Math.round(ema * 100) / 100 });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      cleanups.forEach((f) => f());
      runtime.effect = null;
      effects.forEach((e) => e.dispose?.());
      // release contexts on a real unmount only (see ShaderCanvas)
      for (const cv of canvases) {
        const release = () =>
          cv.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
        if (!cv.isConnected) release();
        else
          queueMicrotask(() => {
            if (!cv.isConnected) release();
          });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, set]);

  const C = configs[id];
  const bg = typeof C.bg === 'string' ? C.bg : '#ffffff';
  const fg = lum(bg) < 0.45 ? '#e8e4da' : '#111111';

  const screen = (F: Frame, i: number, extra?: ReactNode) => (
    <div
      className="lu-screen"
      style={{ '--w': F.w, '--h': F.h, '--sr': `${F.sr}px`, background: bg } as CSSProperties}
      role="img"
      aria-label={`${F.id} frame, ${F.ratio}`}
    >
      <canvas
        ref={(el) => {
          canvasRefs.current[i] = el;
        }}
        id={F.copy ? 'c' : undefined}
        data-copy={F.copy && overlay.on ? '1' : undefined}
      />
      {F.copy && overlay.on && (
        <div className="lu-copy">
          <h2>{overlay.title}</h2>
          <span className="lu-cta">{overlay.btn}</span>
        </div>
      )}
      {extra}
    </div>
  );

  const frame = (F: Frame, i: number): ReactNode => {
    if (setId === 'spec')
      return (
        <div className="lu-slot">
          <i className="tl" />
          <i className="tr" />
          <i className="bl" />
          <i className="br" />
          {screen(F, i)}
        </div>
      );
    if (setId === 'hardware')
      return (
        <div className="lu-bezel" style={{ '--pad': `${F.pad}px`, '--r': `${F.r}px` } as CSSProperties}>
          {F.id === 'watch' && (
            <>
              <i className="lu-nub top" />
              <i className="lu-nub bot" />
            </>
          )}
          {screen(F, i)}
          {F.id === 'desktop' && <i className="lu-stand" />}
        </div>
      );
    if (setId === 'placement') {
      if (F.id === 'tile')
        return (
          <>
            {screen(F, i)}
            <div className="lu-applabel">Pal</div>
          </>
        );
      if (F.id === 'story')
        return screen(
          F,
          i,
          <>
            <div className="lu-storyui">
              <div className="lu-bars">
                <i />
                <i />
                <i />
              </div>
              <div className="lu-who">
                <i />
                viggle <span>· 2h</span>
              </div>
            </div>
            <div className="lu-storyfoot">Send message</div>
          </>,
        );
      if (F.id === 'feed')
        return (
          <div className="lu-card" style={{ '--w': F.w } as CSSProperties}>
            {screen(F, i)}
            <div className="lu-cardbody">
              <div className="lu-row">
                <div>
                  <div className="lu-name">Pal tee</div>
                  <div className="lu-sub">Lime · unisex</div>
                </div>
                <div className="lu-price">$32</div>
              </div>
              <div className="lu-buy">Add to bag</div>
            </div>
          </div>
        );
      return (
        <div className="lu-site" style={{ '--w': F.w } as CSSProperties}>
          <div className="lu-nav">
            <b>VIGGLE</b>
            <div className="lu-links">
              <span>Shop</span>
              <span>Pal</span>
              <span>Drops</span>
            </div>
            <span className="lu-bag">Bag (1)</span>
          </div>
          {screen(F, i)}
        </div>
      );
    }
    return screen(F, i);
  };

  return (
    <div
      id="lineup"
      ref={rootRef}
      className={`lu-${setId}`}
      style={{ '--k': k, '--fg': fg, '--bg': bg } as CSSProperties}
    >
      <div className="lu-row">
        {frames.map((F, i) => (
          <div key={F.id} className={`lu-frame lu-${F.id}`}>
            {frame(F, i)}
            <div className="lu-caption">
              <b>{F.id}</b> · {F.ratio} ·{' '}
              {setId === 'spec' ? F.out : `${Math.round(F.w * k)}×${Math.round(F.h * k)}`}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
