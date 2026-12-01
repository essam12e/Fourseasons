import { useCallback, useEffect, useMemo, useState } from 'react';
import { getRepo } from '../hooks/useFolder';
import { Icon } from '../components/ui';
import { listImageFiles, type DirectoryHandleLike } from '../storage/filesystem/folder';
import { buildGallery, filterGallery, loadSeen, markAllSeen, markSeen, type GalleryItem } from '../utils/gallery';

type T = (key: string, params?: Record<string, string | number>) => string;

function formatTime(ts: number): string {
  if (!ts) return '';
  const lang = document.documentElement.lang === 'en' ? 'en-GB' : 'ar-EG';
  return new Date(ts).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' });
}

function useFileUrl(dir: DirectoryHandleLike, name: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let current: string | null = null;
    let alive = true;
    void dir
      .getFileHandle(name)
      .then((h) => h.getFile())
      .then((f) => {
        if (!alive) return;
        current = URL.createObjectURL(f);
        setUrl(current);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (current) URL.revokeObjectURL(current);
    };
  }, [dir, name]);
  return url;
}

function Card({ dir, item, t, onOpen }: { dir: DirectoryHandleLike; item: GalleryItem; t: T; onOpen: () => void }) {
  const url = useFileUrl(dir, item.filename);
  return (
    <figure className={item.isNew ? 'is-new' : ''} data-file={item.filename}>
      <button className="thumb" onClick={onOpen} title={t('gallery.open')}>
        {url ? <img loading="lazy" src={url} alt={item.filename} /> : <span className="ph" />}
        {item.isNew && <span className="new-badge">{t('gallery.new')}</span>}
      </button>
      <figcaption>
        <b className="ltr">{item.filename}</b>
        <span className="hint">{formatTime(item.savedAt)}</span>
      </figcaption>
    </figure>
  );
}

function Viewer({ dir, item, t, onClose, onPrev, onNext }: { dir: DirectoryHandleLike; item: GalleryItem; t: T; onClose: () => void; onPrev?: () => void; onNext?: () => void }) {
  const url = useFileUrl(dir, item.filename);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      // RTL: the right arrow goes to the previous picture.
      if (e.key === 'ArrowRight') (document.dir === 'rtl' ? onPrev : onNext)?.();
      if (e.key === 'ArrowLeft') (document.dir === 'rtl' ? onNext : onPrev)?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onPrev, onNext]);
  return (
    <div className="viewer" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="viewer-box" onClick={(e) => e.stopPropagation()}>
        <div className="row viewer-head">
          <b className="ltr">{item.filename}</b>
          {item.isNew && <span className="new-badge static">{t('gallery.new')}</span>}
          <div style={{ flex: 1 }} />
          <button className="btn small" onClick={onClose} aria-label={t('gallery.close')}>
            <Icon name="close" />
          </button>
        </div>
        <div className="viewer-img">
          {onPrev && (
            <button className="nav prev" onClick={onPrev} aria-label={t('gallery.prev')}>
              <Icon name="prev" />
            </button>
          )}
          {url && <img src={url} alt={item.filename} />}
          {onNext && (
            <button className="nav next" onClick={onNext} aria-label={t('gallery.next')}>
              <Icon name="next" />
            </button>
          )}
        </div>
        <dl className="kv">
          <dt>{t('gallery.sku')}</dt>
          <dd className="ltr">{item.sku}</dd>
          <dt>{t('gallery.savedAt')}</dt>
          <dd>{formatTime(item.savedAt)}</dd>
          {item.chatName && (
            <>
              <dt>{t('gallery.chat')}</dt>
              <dd>{item.chatName}</dd>
            </>
          )}
          <dt>{t('gallery.caption')}</dt>
          <dd className="caption">{item.caption || (item.ours ? '—' : t('gallery.notOurs'))}</dd>
          <dt>{t('gallery.size')}</dt>
          <dd className="ltr">{Math.max(1, Math.round(item.size / 1024))} KB</dd>
        </dl>
      </div>
    </div>
  );
}

/** "الصور المحفوظة": every picture in the selected folder, newest first, new ones marked. */
export function GalleryPanel({ t, refreshKey, dir, onNewCount }: { t: T; refreshKey: string; dir: DirectoryHandleLike | null; onNewCount: (n: number) => void }) {
  const [items, setItems] = useState<GalleryItem[] | null>(null);
  const [query, setQuery] = useState('');
  const [onlyNew, setOnlyNew] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [seenTick, setSeenTick] = useState(0);
  const [limit, setLimit] = useState(120);

  useEffect(() => {
    if (!dir) return;
    let alive = true;
    void (async () => {
      const [entries, repo, seen] = await Promise.all([listImageFiles(dir, 20000), getRepo(), loadSeen()]);
      const [records, tasks] = await Promise.all([repo.listFiles(), repo.getTasksByStatus('completed')]);
      if (!alive) return;
      const built = buildGallery(entries, records, tasks, seen);
      setItems(built);
      onNewCount(built.filter((i) => i.isNew).length);
    })().catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, [dir, refreshKey, seenTick, onNewCount]);

  const shown = useMemo(() => (items ? filterGallery(items, query, onlyNew) : []), [items, query, onlyNew]);
  const newCount = items?.filter((i) => i.isNew).length ?? 0;
  const idx = open ? shown.findIndex((i) => i.filename === open) : -1;
  const current = idx >= 0 ? shown[idx]! : null;

  const openItem = useCallback((item: GalleryItem) => {
    setOpen(item.filename);
    if (item.isNew) void markSeen(item.filename); // marked; the badge clears when the viewer closes
  }, []);
  const close = useCallback(() => {
    setOpen(null);
    setSeenTick((n) => n + 1);
  }, []);

  if (!dir) return <div className="empty">{t('folder.permission-required')}</div>;
  if (!items) return <div className="empty">…</div>;

  return (
    <>
      <div className="gallery-tools">
        <div className="search">
          <Icon name="search" />
          <input
            className="input"
            type="search"
            placeholder={t('gallery.searchPlaceholder')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(120);
            }}
          />
        </div>
        <label className="check">
          <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} />
          {t('gallery.onlyNew')} {newCount > 0 && <span className="count">{newCount}</span>}
        </label>
        <button
          className="btn small"
          disabled={newCount === 0}
          onClick={() =>
            void markAllSeen().then(() => {
              setOnlyNew(false);
              setSeenTick((n) => n + 1);
            })
          }
        >
          <Icon name="check" />
          {t('gallery.markSeen')}
        </button>
      </div>
      <p className="hint">
        <b className="ltr">{dir.name}</b> · {t('gallery.count', { count: items.length })}
        {newCount > 0 && <> · {t('gallery.newCount', { count: newCount })}</>}
        {(query || onlyNew) && <> · {t('gallery.results', { count: shown.length })}</>}
      </p>
      {items.length === 0 ? (
        <div className="empty">{t('folder.empty')}</div>
      ) : shown.length === 0 ? (
        <div className="empty">{t('gallery.noResults')}</div>
      ) : (
        <>
          <div className="gallery">
            {shown.slice(0, limit).map((item) => (
              <Card key={item.filename} dir={dir} item={item} t={t} onOpen={() => openItem(item)} />
            ))}
          </div>
          {shown.length > limit && (
            <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
              <button className="btn" onClick={() => setLimit(limit + 240)}>
                {t('gallery.more', { count: shown.length - limit })}
              </button>
            </div>
          )}
        </>
      )}
      {current && (
        <Viewer
          dir={dir}
          item={current}
          t={t}
          onClose={close}
          onPrev={idx > 0 ? () => openItem(shown[idx - 1]!) : undefined}
          onNext={idx < shown.length - 1 ? () => openItem(shown[idx + 1]!) : undefined}
        />
      )}
    </>
  );
}
