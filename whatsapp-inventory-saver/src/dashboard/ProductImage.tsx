import { useEffect, useState } from 'react';
import JSZip from 'jszip';
import type { InvRow } from '../inventory/types';
import type { UiCommand } from '../background/messages';
import type { DirectoryHandleLike } from '../storage/filesystem/folder';
import { tryGetFile } from '../storage/filesystem/folder';
import { KV_INV_BASE, KV_INV_ORIGINAL } from '../storage/database/keys';
import { isArabicName } from '../inventory/arabic';
import { getRepo } from '../hooks/useFolder';
import { GOOGLE_ORIGINS, searchProductOnWeb, showResultsTab, type WebSearchResult } from './web-search';

type T = (key: string, params?: Record<string, string | number>) => string;
type Run = <R = unknown>(c: UiCommand) => Promise<R>;

/**
 * Best available picture of a row, in full quality:
 *  1. the original saved in the folder (rows from WhatsApp);
 *  2. the original embedded in the Excel file (imported rows);
 *  3. the stored thumbnail.
 */
export async function loadFullImage(row: InvRow, dir: DirectoryHandleLike | null): Promise<Blob | null> {
  // Always the SAME picture as the row's thumbnail (imageKey), in full quality.
  const repo = await getRepo();
  const thumb = async () => {
    const img = row.imageKey ? await repo.db.get('invImages', row.imageKey) : undefined;
    return img ? new Blob([img.bytes], { type: img.mime }) : null;
  };
  // 1) picture added in the tool
  if (row.fullImageKey) {
    const full = await repo.db.get('invImages', row.fullImageKey);
    if (full) return new Blob([full.bytes], { type: full.mime });
  }
  const key = row.imageKey ?? '';
  // 2) picture embedded in the user's Excel file
  if (key.startsWith('x:')) {
    const mediaPath = key.split(':').slice(2).join(':');
    const original = (await repo.getKv<ArrayBuffer>(KV_INV_ORIGINAL)) ?? (await repo.getKv<ArrayBuffer>(KV_INV_BASE));
    if (original && mediaPath) {
      const f = (await JSZip.loadAsync(original)).file(mediaPath);
      if (f) {
        const ext = mediaPath.split('.').pop()?.toLowerCase();
        return new Blob([await f.async('arraybuffer')], { type: ext === 'png' ? 'image/png' : 'image/jpeg' });
      }
    }
    return thumb();
  }
  // 3) picture of the WhatsApp message the row was created from
  if (key.startsWith('m:')) {
    const msgId = key.slice(2);
    const conflict = await repo.getConflict(msgId);
    if (conflict) return new Blob([conflict.bytes], { type: conflict.newMime });
    const task = await repo.getTask(msgId);
    if (dir && task?.filename) {
      try {
        const fh = await tryGetFile(dir, task.filename);
        if (fh) {
          const file = await fh.getFile();
          // Only if the file still holds that message's picture (same hash).
          const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), (b) => b.toString(16).padStart(2, '0')).join('');
          if (!task.hash || task.hash === hash) return file;
        }
      } catch {
        /* folder permission missing – fall back to the thumbnail */
      }
    }
  }
  return thumb();
}

function useBlobUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return setUrl(null);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

function useEsc(onClose: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
}

/** Enlarged product picture. */
export function ImageViewer({
  row,
  dir,
  t,
  onClose,
  onWebSearch,
  onChangeImage,
}: {
  row: InvRow;
  dir: DirectoryHandleLike | null;
  t: T;
  onClose: () => void;
  onWebSearch: (row: InvRow, image: Blob) => void;
  onChangeImage: (row: InvRow) => void;
}) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(true);
  const url = useBlobUrl(blob);
  useEsc(onClose);
  useEffect(() => {
    let alive = true;
    void loadFullImage(row, dir)
      .then((b) => alive && setBlob(b))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [row, dir]);
  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal viewer" onClick={(e) => e.stopPropagation()}>
        <div className="viewer-img">{url ? <img src={url} alt={row.name || row.sku} /> : <div className="empty">{loading ? '…' : t('viewer.noImage')}</div>}</div>
        <div className="viewer-bar">
          <div className="grow">
            <div className="viewer-sku">
              <bdi>{row.sku}</bdi>
            </div>
            <div className="viewer-name">{row.name || t('viewer.noName')}</div>
          </div>
          <button className="btn primary" disabled={!blob} onClick={() => blob && onWebSearch(row, blob)}>
            🌐 {t('web.search')}
          </button>
          <button className="btn" onClick={() => onChangeImage(row)}>
            🖼️ {blob ? t('image.change') : t('image.add')}
          </button>
          <button className="btn" onClick={onClose}>
            {t('viewer.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

type SearchState =
  | { phase: 'permission' | 'uploading' | 'reading' }
  | { phase: 'done'; result: WebSearchResult }
  | { phase: 'error'; error: string };

/** Internet search for a product name; the chosen Arabic name is saved to the row. */
export function WebSearchDialog({ row, image, t, run, onClose }: { row: InvRow; image: Blob; t: T; run: Run; onClose: () => void }) {
  const [state, setState] = useState<SearchState>({ phase: 'permission' });
  const [custom, setCustom] = useState('');
  const [saving, setSaving] = useState(false);
  const url = useBlobUrl(image);
  useEsc(onClose);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const ok = await chrome.permissions.contains({ origins: GOOGLE_ORIGINS });
        if (!ok) throw new Error('permission_denied');
        const result = await searchProductOnWeb(image, (s) => alive && setState({ phase: s }));
        if (alive) setState({ phase: 'done', result });
      } catch (e) {
        if (alive) setState({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [image]);

  const save = async (name: string) => {
    setSaving(true);
    try {
      await run({ type: 'invUpdateRow', id: row.id!, patch: { name }, nameSource: 'web' });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal search" onClick={(e) => e.stopPropagation()}>
        <div className="search-head">
          {url && <img className="thumb" src={url} alt="" />}
          <div className="grow">
            <b>{t('web.title')}</b>
            <div className="hint">
              <bdi>{row.sku}</bdi> · {t('web.privacy')}
            </div>
          </div>
          <button className="btn small" onClick={onClose}>
            {t('viewer.close')}
          </button>
        </div>

        {(state.phase === 'permission' || state.phase === 'uploading' || state.phase === 'reading') && (
          <div className="search-status">
            <span className="spinner" /> {t(`web.status.${state.phase}`)}
          </div>
        )}
        {state.phase === 'error' && <div className="banner danger">{t(`web.error.${state.error}`) !== `web.error.${state.error}` ? t(`web.error.${state.error}`) : t('web.error.generic', { error: state.error })}</div>}

        {state.phase === 'done' && (
          <>
            {state.result.arabic.length > 0 ? (
              <>
                <div className="hint">{t('web.pick')}</div>
                <div className="candidates">
                  {state.result.arabic.map((n) => (
                    <button key={n} className="btn candidate" disabled={saving} onClick={() => void save(n)}>
                      {n}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="banner warning">{state.result.shownToUser ? t('web.nothingShown') : t('web.noArabic')}</div>
            )}
            {state.result.other.length > 0 && (
              <>
                <div className="hint">{t('web.otherLang')}</div>
                <div className="candidates">
                  {state.result.other.map((n) => (
                    <button key={n} className="btn small" onClick={() => setCustom(n)}>
                      <bdi>{n}</bdi>
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn small" onClick={() => void showResultsTab(state.result.tabId)}>
                {t('web.showPage')}
              </button>
            </div>
          </>
        )}

        <div className="row" style={{ marginTop: 14 }}>
          <input
            className={`input grow-input ${custom && !isArabicName(custom) ? 'invalid' : ''}`}
            placeholder={t('web.custom')}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
          <button className="btn primary" disabled={!isArabicName(custom) || saving} onClick={() => void save(custom.trim())}>
            {t('alert.act.save')}
          </button>
        </div>
        {custom && !isArabicName(custom) && <div className="hint" style={{ color: 'var(--danger)' }}>{t('inv.arabicOnly')}</div>}
      </div>
    </div>
  );
}

/** Must be called directly inside the click handler (Chrome requires a user gesture). */
export function requestGooglePermission(): Promise<boolean> {
  return chrome.permissions.request({ origins: GOOGLE_ORIGINS });
}
