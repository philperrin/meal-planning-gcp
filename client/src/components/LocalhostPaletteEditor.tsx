import { useEffect, useState } from 'react';
import { Palette, X } from 'lucide-react';

const STORAGE_KEY = 'mhdv_palette_inspector_overrides_v1';

const TOKENS = [
  { key: '--mhdv-brand', defaultVal: '#16445c' },
  { key: '--mhdv-brand-hover', defaultVal: '#0e2e3f' },
  { key: '--mhdv-accent', defaultVal: '#c97b2b' },
  { key: '--mhdv-bg', defaultVal: '#f6f8f9' },
  { key: '--mhdv-surface', defaultVal: '#ffffff' },
  { key: '--mhdv-sidebar-bg', defaultVal: '#0d2533' },
  { key: '--mhdv-sidebar-active', defaultVal: '#1e5b7a' },
] as const;

const PRESETS: Record<string, Record<string, string>> = {
  'MHDV Brand Teal': {
    '--mhdv-brand': '#16445c',
    '--mhdv-brand-hover': '#0e2e3f',
    '--mhdv-accent': '#c97b2b',
    '--mhdv-bg': '#f6f8f9',
    '--mhdv-surface': '#ffffff',
    '--mhdv-sidebar-bg': '#0d2533',
    '--mhdv-sidebar-active': '#1e5b7a',
  },
  'Mile High Slate': {
    '--mhdv-brand': '#1e3a5f',
    '--mhdv-brand-hover': '#152a45',
    '--mhdv-accent': '#d97706',
    '--mhdv-bg': '#f8fafc',
    '--mhdv-surface': '#ffffff',
    '--mhdv-sidebar-bg': '#0f172a',
    '--mhdv-sidebar-active': '#1e40af',
  },
  'Alpine Pine': {
    '--mhdv-brand': '#1b4d3e',
    '--mhdv-brand-hover': '#13382d',
    '--mhdv-accent': '#c97b2b',
    '--mhdv-bg': '#f5f8f7',
    '--mhdv-surface': '#ffffff',
    '--mhdv-sidebar-bg': '#0c261f',
    '--mhdv-sidebar-active': '#256b56',
  },
  'Warm Editorial': {
    '--mhdv-brand': '#4a3728',
    '--mhdv-brand-hover': '#36271c',
    '--mhdv-accent': '#b45309',
    '--mhdv-bg': '#faf8f5',
    '--mhdv-surface': '#ffffff',
    '--mhdv-sidebar-bg': '#231a13',
    '--mhdv-sidebar-active': '#6b4f3a',
  },
  'Midnight Slate': {
    '--mhdv-brand': '#334155',
    '--mhdv-brand-hover': '#1e293b',
    '--mhdv-accent': '#d97706',
    '--mhdv-bg': '#f1f5f9',
    '--mhdv-surface': '#ffffff',
    '--mhdv-sidebar-bg': '#0f172a',
    '--mhdv-sidebar-active': '#475569',
  },
};

export function LocalhostPaletteEditor({ appEnv }: { appEnv?: string }) {
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const isLocalHost = host === 'localhost' || host === '127.0.0.1';
  const allowed = appEnv !== 'production' && (appEnv === 'dev' || isLocalHost);

  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? { ...PRESETS['MHDV Brand Teal'], ...JSON.parse(raw) } : { ...PRESETS['MHDV Brand Teal'] };
    } catch {
      return { ...PRESETS['MHDV Brand Teal'] };
    }
  });

  useEffect(() => {
    if (!allowed) return;
    const root = document.documentElement;
    for (const t of TOKENS) {
      root.style.setProperty(t.key, values[t.key] || t.defaultVal);
    }
  }, [allowed, values]);

  if (!allowed) return null;

  const updateToken = (key: string, val: string) => {
    setValues((prev) => {
      const next = { ...prev, [key]: val };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const applyPreset = (name: string) => {
    const next = { ...PRESETS[name] };
    setValues(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {}
  };

  const reset = () => {
    const next = { ...PRESETS['MHDV Brand Teal'] };
    setValues(next);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
  };

  const copyCss = () => {
    const css = `:root {\n${TOKENS.map((t) => `  ${t.key}: ${values[t.key] || t.defaultVal};`).join('\n')}\n}`;
    void navigator.clipboard?.writeText(css);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="fixed right-5 bottom-5 z-40 inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold text-white shadow-lg"
        style={{ backgroundColor: 'var(--mhdv-sidebar-bg)', border: '1px solid var(--mhdv-sidebar-border)' }}
      >
        <Palette className="h-3.5 w-3.5" />
        Palette Inspector
      </button>

      {open && (
        <div
          className="fixed right-5 bottom-16 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-xl p-4 shadow-2xl"
          style={{ backgroundColor: 'var(--mhdv-surface)', border: '1px solid var(--mhdv-border-strong)' }}
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-bold">MHDV Palette Inspector (Dev)</span>
            <button type="button" onClick={() => setOpen(false)} className="rounded p-1 hover:bg-slate-100">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {Object.keys(PRESETS).map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => applyPreset(name)}
                className="rounded-md px-2 py-1 text-[11px] font-semibold"
                style={{ backgroundColor: 'var(--mhdv-surface-muted)', border: '1px solid var(--mhdv-border)' }}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="space-y-2">
            {TOKENS.map((t) => (
              <div key={t.key} className="flex items-center justify-between gap-2 text-xs">
                <span className="font-mono text-[11px]" style={{ color: 'var(--mhdv-text-secondary)' }}>
                  {t.key}
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={values[t.key] || t.defaultVal}
                    onChange={(e) => updateToken(t.key, e.target.value)}
                    className="h-6 w-7 cursor-pointer rounded border"
                  />
                  <input
                    type="text"
                    value={values[t.key] || t.defaultVal}
                    onChange={(e) => {
                      if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) updateToken(t.key, e.target.value);
                    }}
                    className="w-20 rounded border px-1.5 py-0.5 font-mono text-[11px]"
                    style={{ borderColor: 'var(--mhdv-border)' }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={reset} className="mhdv-btn-secondary flex-1 py-1.5 text-xs font-semibold">
              Reset
            </button>
            <button type="button" onClick={copyCss} className="mhdv-btn-primary flex-1 py-1.5 text-xs font-semibold">
              Copy :root CSS
            </button>
          </div>
        </div>
      )}
    </>
  );
}
