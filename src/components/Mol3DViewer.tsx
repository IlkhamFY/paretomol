import { useEffect, useRef, useState, useCallback } from 'react';
import { Pause, Play, Layers } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { isStrictOfflineMode } from '../utils/privacy';
import type { Mol3DNamespace, Mol3DViewerHandle } from '../utils/rdkitTypes';
import { fetchConformer, peekConformer } from '../utils/conformerCache';
import { waitFor3Dmol } from '../utils/cdnReady';

type StyleMode = 'ballstick' | 'stick' | 'sphere';

const STYLE_CYCLE: StyleMode[] = ['ballstick', 'stick', 'sphere'];
const STYLE_LABELS: Record<StyleMode, string> = {
  ballstick: 'Ball & stick',
  stick: 'Sticks',
  sphere: 'Space-filling',
};

interface Mol3DViewerProps {
  smiles: string;
  height?: number;
  className?: string;
  frameless?: boolean;
  hideControls?: boolean;
  initialStyle?: StyleMode;
}

function applyMolStyle(viewer: Mol3DViewerHandle, mode: StyleMode) {
  if (mode === 'stick') {
    viewer.setStyle({}, { stick: { radius: 0.16, colorscheme: 'Jmol' } });
    return;
  }
  if (mode === 'sphere') {
    viewer.setStyle({}, { sphere: { scale: 0.85, colorscheme: 'Jmol' } });
    return;
  }
  viewer.setStyle({}, {
    stick: { radius: 0.12, colorscheme: 'Jmol' },
    sphere: { scale: 0.25, colorscheme: 'Jmol' },
  });
}

/**
 * Automatically fetches a 3D conformer from PubChem PUG REST and renders it
 * with 3Dmol.js. Only pauses for a manual click when Strict Offline Mode is on.
 */
export default function Mol3DViewer({
  smiles,
  height = 136,
  className = '',
  frameless = false,
  hideControls = false,
  initialStyle = 'ballstick',
}: Mol3DViewerProps) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Mol3DViewerHandle | null>(null);
  const [manualOverrideSmiles, setManualOverrideSmiles] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [is3D, setIs3D] = useState(true);
  const [spinning, setSpinning] = useState(true);
  const spinningRef = useRef(true);
  const [styleMode, setStyleMode] = useState<StyleMode>(initialStyle);
  const styleModeRef = useRef<StyleMode>(initialStyle);

  const allowFetch = !isStrictOfflineMode() || manualOverrideSmiles === smiles;

  useEffect(() => {
    styleModeRef.current = styleMode;
  }, [styleMode]);

  useEffect(() => {
    spinningRef.current = spinning;
  }, [spinning]);

  const handleManualFetch = useCallback(() => {
    setManualOverrideSmiles(smiles);
  }, [smiles]);

  const toggleSpin = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setSpinning((prev) => {
      const next = !prev;
      spinningRef.current = next;
      try {
        viewerRef.current?.spin(next ? 'y' : false, next ? 1 : 0);
      } catch { /* viewer disposed */ }
      return next;
    });
  }, []);

  const cycleStyle = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setStyleMode((prev) => {
      const next = STYLE_CYCLE[(STYLE_CYCLE.indexOf(prev) + 1) % STYLE_CYCLE.length];
      try {
        if (viewerRef.current) {
          applyMolStyle(viewerRef.current, next);
          viewerRef.current.render();
        }
      } catch { /* viewer disposed */ }
      return next;
    });
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    return () => {
      if (viewerRef.current) {
        try { viewerRef.current.clear(); } catch { /* viewer already disposed */ }
        viewerRef.current = null;
      }
      if (el) el.innerHTML = '';
    };
  }, [frameless]);

  useEffect(() => {
    if (!containerRef.current || !smiles || !allowFetch) return;

    let cancelled = false;

    function render(sdfData: string, mol3d: Mol3DNamespace) {
      if (!containerRef.current) return;

      try {
        const bgVar = frameless ? '--bg' : '--bg-deep';
        const bgColor = getComputedStyle(document.documentElement).getPropertyValue(bgVar).trim();
        let viewer = viewerRef.current;
        if (viewer) {
          viewer.clear();
          viewer.setBackgroundColor(bgColor, frameless ? 0 : 1);
        } else {
          containerRef.current.innerHTML = '';
          viewer = mol3d.createViewer(containerRef.current, {
            backgroundColor: bgColor,
            backgroundAlpha: frameless ? 0 : 1,
            antialias: true,
          });
          viewerRef.current = viewer;
        }
        viewer.addModel(sdfData, 'sdf');
        applyMolStyle(viewer, styleModeRef.current);
        viewer.zoomTo();
        viewer.spin('y', 1);
        viewer.render();

        setSpinning(true);
        setStatus('ready');
      } catch {
        setStatus('error');
        setErrorMsg('Render failed');
      }
    }

    async function load() {
      const cached = peekConformer(smiles);
      await Promise.resolve();
      if (cancelled) return;
      setErrorMsg('');
      if (!cached) setStatus('loading');

      let mol3d: Mol3DNamespace;
      try {
        mol3d = window.$3Dmol ?? (await waitFor3Dmol());
      } catch {
        if (cancelled) return;
        setStatus('error');
        setErrorMsg('3Dmol not loaded');
        return;
      }
      if (cancelled) return;

      const conformer = cached ?? (await fetchConformer(smiles));
      if (cancelled) return;
      if (!conformer) {
        setStatus('error');
        setErrorMsg('3D conformer unavailable');
        return;
      }
      setIs3D(conformer.is3D);
      render(conformer.sdf, mol3d);
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [smiles, allowFetch, frameless]);

  useEffect(() => {
    if (!viewerRef.current) return;
    const bgVar = frameless ? '--bg' : '--bg-deep';
    const bg = getComputedStyle(document.documentElement).getPropertyValue(bgVar).trim();
    try {
      viewerRef.current.setBackgroundColor(bg, frameless ? 0 : 1);
      viewerRef.current.render();
    } catch { /* viewer already disposed */ }
  }, [theme, frameless]);

  useEffect(() => {
    if (!viewerRef.current) return;
    const obs = new ResizeObserver(() => {
      try { viewerRef.current?.resize(); viewerRef.current?.render(); } catch { /* viewer already disposed */ }
    });
    if (containerRef.current) obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, [status]);

  useEffect(() => {
    if (!viewerRef.current || status !== 'ready') return;
    let inViewport = true;

    const syncSpin = () => {
      const shouldSpin = spinningRef.current && inViewport && !document.hidden;
      try {
        viewerRef.current?.spin(shouldSpin ? 'y' : false, shouldSpin ? 1 : 0);
      } catch { /* viewer already disposed */ }
    };

    const obs = new IntersectionObserver((entries) => {
      inViewport = entries.some((entry) => entry.isIntersecting);
      syncSpin();
    });
    if (containerRef.current) obs.observe(containerRef.current);
    document.addEventListener('visibilitychange', syncSpin);

    return () => {
      obs.disconnect();
      document.removeEventListener('visibilitychange', syncSpin);
    };
  }, [status]);

  const nextStyle = STYLE_CYCLE[(STYLE_CYCLE.indexOf(styleMode) + 1) % STYLE_CYCLE.length];

  if (!allowFetch) {
    return (
      <div className={`flex items-center justify-between gap-2 px-3 h-10 rounded-lg border border-[var(--border-5)] bg-[var(--bg-deep)] ${className}`}>
        <span className="text-[10px] text-[var(--text2)]">Strict offline mode active</span>
        <button
          type="button"
          onClick={handleManualFetch}
          className="h-6 px-2.5 text-[10px] font-medium rounded-md border border-[var(--border-10)] bg-[var(--surface2)] text-[var(--text)] hover:border-[var(--accent)] transition-colors whitespace-nowrap"
        >
          Load 3D
        </button>
      </div>
    );
  }

  return (
    <div
      className={`group relative overflow-hidden ${
        frameless
          ? 'bg-transparent'
          : 'rounded-lg border border-[var(--border-5)] bg-[var(--bg-deep)]'
      } ${className}`}
      style={{ height }}
    >
      {status === 'loading' && !frameless && (
        <div className={`absolute inset-0 flex items-center justify-center z-10 ${frameless ? 'bg-transparent' : 'skeleton-shimmer'}`}>
          <div className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--surface)]/80 backdrop-blur-sm border border-[var(--border-5)]">
            <div className="w-3 h-3 border-[1.5px] border-[var(--accent)]/30 border-t-[var(--accent)] rounded-full animate-spin" />
            <span className="text-[10px] text-[var(--text2)]">Loading 3D…</span>
          </div>
        </div>
      )}
      {status === 'error' && !frameless && (
        <div className={`absolute inset-0 flex items-center justify-center z-10 ${frameless ? 'bg-transparent' : 'bg-[var(--bg-deep)]'}`}>
          <span className="text-[10px] text-[var(--text2)]">{errorMsg || '3D unavailable'}</span>
        </div>
      )}
      <div
        ref={containerRef}
        className={`w-full h-full transition-opacity ${frameless ? 'duration-700 ease-out' : 'duration-300'} ${status === 'ready' ? 'opacity-100' : 'opacity-0'}`}
        style={{ position: 'relative' }}
      />
      {status === 'ready' && !hideControls && (
        <>
          {!frameless && (
            <span className="absolute bottom-1.5 left-2 text-[9px] font-medium tracking-wide uppercase text-[var(--text2)]/70 pointer-events-none">
              {is3D ? '3D' : '2D'}
            </span>
          )}
          <div className="absolute bottom-1.5 right-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150">
            <button
              type="button"
              onClick={cycleStyle}
              title={`Style: ${STYLE_LABELS[styleMode]} — switch to ${STYLE_LABELS[nextStyle]}`}
              aria-label={`Switch 3D style to ${STYLE_LABELS[nextStyle]}`}
              className="w-6 h-6 inline-flex items-center justify-center rounded-md bg-[var(--surface)]/85 backdrop-blur-sm border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
            >
              <Layers size={11} />
            </button>
            <button
              type="button"
              onClick={toggleSpin}
              title={spinning ? 'Pause rotation' : 'Resume rotation'}
              aria-label={spinning ? 'Pause rotation' : 'Resume rotation'}
              className="w-6 h-6 inline-flex items-center justify-center rounded-md bg-[var(--surface)]/85 backdrop-blur-sm border border-[var(--border-10)] text-[var(--text2)] hover:text-[var(--text-heading)] transition-colors"
            >
              {spinning ? <Pause size={11} /> : <Play size={11} />}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
