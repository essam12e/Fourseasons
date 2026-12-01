import type { ReactNode } from 'react';
import type { EngineState, LogEntry } from '../types';

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';
type T = (key: string, params?: Record<string, string | number>) => string;

export function Logo({ className = 'logo' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="#0f7a5c" />
      <path d="M16 24 32 16l16 8v18L32 50 16 42z" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinejoin="round" />
      <path d="M16 24l16 8 16-8M32 32v18" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinejoin="round" />
      <circle cx="47" cy="47" r="10" fill="#25d366" stroke="#fff" strokeWidth="3" />
      <path d="m42.5 47 3 3 6-6" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const paths: Record<string, string> = {
  play: 'M7 4v16l13-8z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  stop: 'M6 6h12v12H6z',
  folder: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  check: 'M5 12l5 5L20 7',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3',
  key: 'M15 7a4 4 0 1 1-3.5 6L4 20v-3h3v-3h3l1.5-1.5A4 4 0 0 1 15 7z',
  refresh: 'M20 11A8 8 0 0 0 6.3 6.3L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 13.7 4.7L20 15.5M20 20v-4.5h-4.5',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4',
  close: 'M6 6l12 12M18 6L6 18',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function Stat({ label, value, tone }: { label: string; value: number; tone?: Tone }) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <div className="value">{value.toLocaleString('en-US')}</div>
      <div className="label">{label}</div>
    </div>
  );
}

export function monitoringTone(m: EngineState['monitoring']): Tone {
  return m === 'running' ? 'success' : m === 'paused' ? 'warning' : 'neutral';
}
export function waTone(s: EngineState['wa']['state']): Tone {
  return s === 'connected' ? 'success' : s === 'loading' ? 'info' : s === 'qr' ? 'warning' : 'danger';
}
export function folderTone(s: EngineState['folder']['status']): Tone {
  return s === 'granted' ? 'success' : s === 'permission-required' || s === 'not-selected' ? 'warning' : 'danger';
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Show "افتح المحادثة…" instead of a raw code like no_visible_message. */
function translateErrorParam(params: Record<string, string | number> | undefined, t: T) {
  if (!params || typeof params.error !== 'string') return params;
  const key = `error.${params.error}`;
  const text = t(key);
  return text === key ? params : { ...params, error: text };
}

export function LogList({ logs, t, limit = 300 }: { logs: LogEntry[]; t: T; limit?: number }) {
  if (!logs.length) return <div className="empty">{t('log.empty')}</div>;
  return (
    <ul className="log">
      {logs.slice(0, limit).map((e, i) => (
        <li key={e.id ?? `${e.ts}-${i}`} className={e.level}>
          <span className="dot" />
          <time>{formatTime(e.ts)}</time>
          <span>—</span>
          <span className="msg">{t(e.code, translateErrorParam(e.params, t))}</span>
        </li>
      ))}
    </ul>
  );
}

export function StatsGrid({ state, t }: { state: EngineState; t: T }) {
  const s = state.stats;
  return (
    <div className="stats">
      <Stat label={t('stats.discovered')} value={s.discovered} />
      <Stat label={t('stats.saved')} value={s.saved} tone="success" />
      <Stat label={t('stats.duplicates')} value={s.duplicates} />
      <Stat label={t('stats.failed')} value={s.failed} tone={s.failed ? 'danger' : undefined} />
      <Stat label={t('stats.missingSku')} value={s.missingSku} tone={s.missingSku ? 'warning' : undefined} />
      <Stat label={t('stats.conflicts')} value={s.conflicts} tone={s.conflicts ? 'warning' : undefined} />
    </div>
  );
}
