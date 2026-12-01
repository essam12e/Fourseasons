import { useEffect, useMemo, useRef, useState } from 'react';
import type { EngineState } from '../types';
import type { InvAlert, InvRow } from '../inventory/types';
import type { UiCommand } from '../background/messages';
import { isArabicName } from '../inventory/arabic';
import { KV_INV_DOWNLOAD, KV_INV_IMPORT, KV_INV_UPLOAD_IMAGE } from '../storage/database/keys';
import { getRepo, useFolder } from '../hooks/useFolder';
import { ImageViewer, WebSearchDialog, loadFullImage, requestGooglePermission } from './ProductImage';
import { Badge, Icon, formatTime } from '../components/ui';

type T = (key: string, params?: Record<string, string | number>) => string;
type Run = <R = unknown>(c: UiCommand) => Promise<R>;
type Act = (fn: () => Promise<unknown>) => Promise<void>;

const PAGE = 50;

/** Live rows + alerts from IndexedDB, refreshed whenever the engine's inventory version changes. */
export function useInventoryData(version: number | undefined) {
  const [rows, setRows] = useState<InvRow[]>([]);
  const [alerts, setAlerts] = useState<InvAlert[]>([]);
  useEffect(() => {
    let alive = true;
    void getRepo().then(async (repo) => {
      const [r, a] = await Promise.all([repo.db.getAll('invRows'), repo.db.getAll('invAlerts')]);
      if (!alive) return;
      setRows(r.sort((x, y) => x.excelRow - y.excelRow));
      setAlerts(a.filter((x) => x.status === 'open').sort((x, y) => y.createdAt - x.createdAt));
    });
    return () => {
      alive = false;
    };
  }, [version]);
  return { rows, alerts };
}

const thumbCache = new Map<string, string>();
/**
 * Image viewer + internet name search shared by the table and the alerts.
 * `openSearch` must be called directly from a click (Chrome permission prompt).
 */
function useProductTools(t: T, run: Run, act: Act) {
  const folder = useFolder();
  const [viewer, setViewer] = useState<InvRow | null>(null);
  const [search, setSearch] = useState<{ row: InvRow; image: Blob } | null>(null);
  const startSearch = (row: InvRow, image?: Blob) => {
    const granted = requestGooglePermission(); // inside the click – keeps the user gesture
    void act(async () => {
      if (!(await granted)) throw new Error('web_permission_denied');
      const img = image ?? (await loadFullImage(row, folder.handle));
      if (!img) throw new Error('no_image');
      setViewer(null);
      setSearch({ row, image: img });
    });
  };
  // Add / change a row's picture from the computer (file picker or drag & drop).
  const fileInput = useRef<HTMLInputElement>(null);
  const [imageTarget, setImageTarget] = useState<InvRow | null>(null);
  const setImage = (row: InvRow, file: File | undefined) =>
    act(async () => {
      if (!file) return;
      if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|heic|bmp)$/i.test(file.name)) throw new Error('not_an_image');
      const repo = await getRepo();
      await repo.setKv(KV_INV_UPLOAD_IMAGE, await file.arrayBuffer());
      await run({ type: 'invSetImage', id: row.id! });
      setViewer(null);
    });
  const pickImage = (row: InvRow) => {
    setImageTarget(row);
    fileInput.current?.click();
  };
  const elements = (
    <>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (imageTarget) void setImage(imageTarget, f);
          e.target.value = '';
        }}
      />
      {viewer && (
        <ImageViewer
          row={viewer}
          dir={folder.handle}
          t={t}
          onClose={() => setViewer(null)}
          onWebSearch={(row, img) => startSearch(row, img)}
          onChangeImage={(row) => pickImage(row)}
        />
      )}
      {search && <WebSearchDialog row={search.row} image={search.image} t={t} run={run} onClose={() => setSearch(null)} />}
    </>
  );
  return { openViewer: setViewer, openSearch: startSearch, pickImage, setImage, elements };
}

function Thumb({ imageKey, onClick, title }: { imageKey?: string; onClick?: () => void; title?: string }) {
  const [url, setUrl] = useState<string | null>(imageKey ? thumbCache.get(imageKey) ?? null : null);
  useEffect(() => {
    if (!imageKey || thumbCache.has(imageKey)) return;
    let alive = true;
    void getRepo()
      .then((repo) => repo.db.get('invImages', imageKey))
      .then((img) => {
        if (!img || !alive) return;
        const u = URL.createObjectURL(new Blob([img.bytes], { type: img.mime }));
        thumbCache.set(imageKey, u);
        setUrl(u);
      });
    return () => {
      alive = false;
    };
  }, [imageKey]);
  if (!imageKey) return <div className="thumb empty" />;
  return url ? (
    <button type="button" className="thumb-btn" onClick={onClick} title={title} disabled={!onClick}>
      <img className="thumb" src={url} alt="" loading="lazy" />
    </button>
  ) : (
    <div className="thumb empty" />
  );
}

/** Text/number cell that saves on blur or Enter, only when the value changed. */
function EditCell({
  value,
  onSave,
  kind = 'text',
  arabic,
  t,
  wide,
}: {
  value: string | number | null;
  onSave: (v: string) => Promise<unknown>;
  kind?: 'text' | 'number';
  arabic?: boolean;
  t: T;
  wide?: boolean;
}) {
  const initial = value === null || value === undefined ? '' : String(value);
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  const invalid = arabic && v.trim() !== '' && !isArabicName(v);
  const commit = () => {
    if (v === initial || invalid) return;
    void onSave(v).catch(() => setV(initial));
  };
  return (
    <input
      className={`cell-input ${invalid ? 'invalid' : ''} ${wide ? 'wide' : ''} ${kind === 'number' ? 'qty' : ''}`}
      value={v}
      inputMode={kind === 'number' ? 'decimal' : undefined}
      dir={kind === 'number' || (!arabic && /^[\w\-. ]*$/.test(v)) ? 'ltr' : undefined}
      title={invalid ? t('inv.arabicOnly') : undefined}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setV(initial);
      }}
    />
  );
}

export function InventoryPanel({ state, t, run, act, lang }: { state: EngineState; t: T; run: Run; act: Act; lang: 'ar' | 'en' }) {
  const inv = state.inventory;
  const { rows } = useInventoryData(inv?.version);
  const tools = useProductTools(t, run, act);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'noName' | 'messages' | 'suggested'>('all');
  const [page, setPage] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === 'noName' && r.name) return false;
      if (filter === 'messages' && !r.sources.length) return false;
      if (filter === 'suggested' && r.nameSource !== 'image') return false;
      return !q || r.sku.toLowerCase().includes(q) || r.name.includes(query.trim()) || r.notes.includes(query.trim());
    });
  }, [rows, query, filter]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const current = filtered.slice(page * PAGE, page * PAGE + PAGE);
  useEffect(() => setPage(0), [query, filter]);

  const update = (id: number, patch: Record<string, unknown>) => act(() => run({ type: 'invUpdateRow', id, patch }));
  const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))));

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    await act(async () => {
      const repo = await getRepo();
      await repo.setKv(KV_INV_IMPORT, await file.arrayBuffer());
      await run({ type: 'invImport', fileName: file.name });
    });
    if (fileInput.current) fileInput.current.value = '';
  };
  const download = async () => {
    // Built fresh from the table, so it always contains every addition and edit.
    const info = await run<{ fileName: string; size: number }>({ type: 'invBuildDownload' });
    const repo = await getRepo();
    const bytes = await repo.getKv<ArrayBuffer>(KV_INV_DOWNLOAD);
    if (!bytes) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = info.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  const audit = inv?.audit;
  const exportMsg = inv?.exportError
    ? inv.exportError === 'external'
      ? t('inv.exportError.external')
      : inv.exportError === 'folder'
        ? t('inv.exportError.folder')
        : t('inv.exportError.other', { error: inv.exportError })
    : null;

  return (
    <div className="inventory">
      <input ref={fileInput} type="file" accept=".xlsx" hidden onChange={(e) => void onImport(e.target.files?.[0])} />
      {!inv?.configured ? (
        <div className="banner info">
          <span className="grow">{t('inv.notConfigured')}</span>
          <button className="btn primary" onClick={() => fileInput.current?.click()}>
            <Icon name="folder" />
            {t('inv.import')}
          </button>
          <button className="btn" onClick={() => act(() => run({ type: 'invCreate' }))}>
            {t('inv.create')}
          </button>
        </div>
      ) : (
        <div className="inv-head">
          <dl className="kv">
            <dt>{t('inv.file')}</dt>
            <dd>
              <bdi>{inv.fileName}</bdi>
            </dd>
            <dt>{t('inv.rows')}</dt>
            <dd>
              {inv.rows} {inv.needName > 0 && <Badge tone="warning">{`${t('inv.needName')}: ${inv.needName}`}</Badge>}
            </dd>
            <dt>{t('inv.lastSaved')}</dt>
            <dd>
              <ExcelSyncChip state={state} t={t} />
            </dd>
            <dt>{t('inv.imageSearch')}</dt>
            <dd>
              <Badge tone={inv.imageSearch === 'ready' ? 'success' : inv.imageSearch === 'error' ? 'danger' : 'info'}>
                {t(`inv.imageSearch.${inv.imageSearch}`, { count: inv.catalogSize })}
              </Badge>
            </dd>
          </dl>
          <div className="row" style={{ alignContent: 'flex-start' }}>
            <button className="btn primary" disabled={inv.exporting} onClick={() => act(() => run({ type: 'invExport' }))}>
              <Icon name="check" />
              {t('inv.saveNow')}
            </button>
            <button className="btn" onClick={() => act(download)}>
              <Icon name="external" />
              {t('inv.download')}
            </button>
            <button className="btn" onClick={() => fileInput.current?.click()}>
              {t('inv.importOther')}
            </button>
          </div>
        </div>
      )}
      {exportMsg && <div className="banner warning">{exportMsg}</div>}

      <div className="card audit" style={{ boxShadow: 'none', margin: '12px 0' }}>
        <h2>{t('inv.audit.title')}</h2>
        <p className="hint" style={{ marginTop: 0 }}>
          {t('inv.audit.hint')}
        </p>
        <div className="row">
          {audit?.status === 'running' ? (
            <button className="btn danger" onClick={() => act(() => run({ type: 'auditStop' }))}>
              <Icon name="stop" />
              {t('inv.audit.stop')}
            </button>
          ) : (
            <button className="btn primary" disabled={state.wa.state !== 'connected'} onClick={() => act(() => run({ type: 'auditStart' }))}>
              <Icon name="refresh" />
              {t('inv.audit.start')}
            </button>
          )}
          {audit && (
            <Badge tone={audit.status === 'done' ? 'success' : audit.status === 'error' ? 'danger' : audit.status === 'running' ? 'info' : 'neutral'}>
              {t(`inv.audit.status.${audit.status}`)}
            </Badge>
          )}
          {audit?.chatName && <span className="hint">{audit.chatName}</span>}
          {audit?.status === 'error' && audit.error && <span className="hint">{t(`error.${audit.error}`) !== `error.${audit.error}` ? t(`error.${audit.error}`) : audit.error}</span>}
        </div>
        {audit && audit.status !== 'idle' && (
          <div className="progress" style={{ marginBottom: 0 }}>
            <div>
              <b>{audit.checked}</b>
              <span>{t('inv.audit.checked')}</span>
            </div>
            <div>
              <b>{audit.images}</b>
              <span>{t('inv.audit.images')}</span>
            </div>
            <div>
              <b>{audit.alreadyRecorded}</b>
              <span>{t('inv.audit.ok')}</span>
            </div>
            <div>
              <b>{audit.added}</b>
              <span>{t('inv.audit.added')}</span>
            </div>
            <div>
              <b>{audit.alerts}</b>
              <span>{t('inv.audit.alerts')}</span>
            </div>
          </div>
        )}
      </div>

      <div className="row" style={{ marginBottom: 10 }}>
        <input className="input" style={{ minWidth: 220 }} placeholder={t('inv.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="segmented">
          {(['all', 'noName', 'messages', 'suggested'] as const).map((f) => (
            <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
              {t(`inv.filter.${f}`)}
            </button>
          ))}
        </div>
        <div style={{ flex: 1 }} />
        <button className="btn small primary" onClick={() => act(() => run({ type: 'invAddRow', row: {} }))}>
          + {t('inv.addRow')}
        </button>
      </div>

      {current.length === 0 ? (
        <div className="empty">{t('inv.empty')}</div>
      ) : (
        <>
        <div className="inv-legend">
          <span>
            <i className="l-wa" />
            {t('inv.legend.whatsapp')}
          </span>
          <span>
            <i className="l-manual" />
            {t('inv.legend.manual')}
          </span>
          <span>
            <i className="l-file" />
            {t('inv.legend.file')}
          </span>
          <span>
            <i className="l-noname" />
            {t('inv.legend.noName')}
          </span>
        </div>
        <div className="table-wrap">
          <table className="inv-table">
            <thead>
              <tr>
                <th>{t('inv.col.row')}</th>
                <th>{t('inv.col.image')}</th>
                <th>{t('inv.col.sku')}</th>
                <th>{t('inv.col.name')}</th>
                <th>{t('inv.col.qty')}</th>
                <th>{t('inv.col.unit')}</th>
                <th>{t('inv.col.notes')}</th>
                <th>{t('inv.col.source')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {current.map((r) => (
                <tr key={r.id} className={`${!r.name ? 'needs-name' : ''} src-${r.sources.length ? 'whatsapp' : r.origin}`}>
                  <td className="ltr muted">{r.excelRow}</td>
                  <td>
                    <div
                      className="image-drop"
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.currentTarget.classList.add('over');
                      }}
                      onDragLeave={(e) => e.currentTarget.classList.remove('over')}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.currentTarget.classList.remove('over');
                        void tools.setImage(r, e.dataTransfer.files?.[0]);
                      }}
                      title={t('image.drop')}
                    >
                      {r.imageKey ? (
                        <Thumb imageKey={r.imageKey} onClick={() => tools.openViewer(r)} title={t('viewer.open')} />
                      ) : (
                        <button type="button" className="add-image" onClick={() => tools.pickImage(r)}>
                          ＋ {t('image.short')}
                        </button>
                      )}
                    </div>
                  </td>
                  <td>
                    <EditCell t={t} value={r.sku} onSave={(v) => update(r.id!, { sku: v })} />
                  </td>
                  <td>
                    <div className="name-cell">
                      <EditCell t={t} wide arabic value={r.name} onSave={(v) => update(r.id!, { name: v })} />
                      {r.imageKey && (
                        <button type="button" className="icon-btn" title={t('web.search')} onClick={() => tools.openSearch(r)}>
                          🌐
                        </button>
                      )}
                    </div>
                    {r.nameSource === 'web' && <span className="tag">{t('inv.nameSource.web')}</span>}
                    {r.nameSource === 'image' && <span className="tag">{t('inv.nameSource.image', { score: Math.round((r.nameScore ?? 0) * 100) })}</span>}
                    {r.nameSource === 'family' && <span className="tag">{t('inv.nameSource.family')}</span>}
                    {r.nameSource === 'sku' && r.origin === 'message' && <span className="tag">{t('inv.nameSource.sku')}</span>}
                  </td>
                  <td>
                    <EditCell t={t} kind="number" value={r.qty} onSave={(v) => update(r.id!, { qty: num(v) })} />
                    {r.sources.length > 1 && (
                      <span className="tag qty-breakdown" title={r.sources.map((s) => `«${s.caption}»`).join('\n')}>
                        {r.sources.map((s) => (s.linkedOnly ? `✓${s.qty ?? ''}` : String(s.qty ?? '—'))).join(' + ')}
                      </span>
                    )}
                  </td>
                  <td>
                    <EditCell t={t} value={r.unit} onSave={(v) => update(r.id!, { unit: v })} />
                  </td>
                  <td>
                    <EditCell t={t} value={r.notes} onSave={(v) => update(r.id!, { notes: v })} />
                  </td>
                  <td>
                    {r.sources.length > 0 ? (
                      <Badge tone="info">{t('inv.source.messages', { count: r.sources.length })}</Badge>
                    ) : (
                      <span className="hint">{t(r.origin === 'manual' ? 'inv.source.manual' : 'inv.source.imported')}</span>
                    )}
                  </td>
                  <td>
                    <button
                      className="btn small danger"
                      onClick={() => {
                        if (confirm(t('inv.confirmDelete'))) void act(() => run({ type: 'invDeleteRow', id: r.id! }));
                      }}
                    >
                      {t('inv.delete')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      {pages > 1 && (
        <div className="row" style={{ justifyContent: 'center', marginTop: 10 }}>
          <button className="btn small" disabled={page === 0} onClick={() => setPage(page - 1)}>
            {lang === 'ar' ? '→' : '←'}
          </button>
          <span className="hint">{t('inv.page', { page: page + 1, pages })}</span>
          <button className="btn small" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            {lang === 'ar' ? '←' : '→'}
          </button>
        </div>
      )}
      {tools.elements}
    </div>
  );
}

function AlertItem({ a, rows, t, run, act, tools }: { a: InvAlert; rows: InvRow[]; t: T; run: Run; act: Act; tools: ReturnType<typeof useProductTools> }) {
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const resolve = (action: string) => act(() => run({ type: 'invResolveAlert', id: a.id!, action }));
  const row = rows.find((r) => r.id === a.rowId);
  const note = String(a.params.note ?? '').trim();
  const noteAsName = isArabicName(note) ? note : null;
  const validName = isArabicName(name);
  return (
    <div className="item alert-item">
      <div className="grow">
        <div className="caption">{t(`alert.${a.type}`, a.params)}</div>
        {a.pending?.caption && <div className="meta">«{a.pending.caption}»</div>}
        <div className="meta">{new Date(a.createdAt).toLocaleString()}</div>
        <div className="row" style={{ marginTop: 8 }}>
          {a.type === 'name-not-found' && row && (
            <>
              <input className={`input ${name && !validName ? 'invalid' : ''}`} placeholder={t('inv.col.name')} value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn small primary" disabled={!validName} onClick={() => act(() => run({ type: 'invUpdateRow', id: row.id!, patch: { name } }))}>
                {t('alert.act.save')}
              </button>
              {noteAsName && (
                <button className="btn small" onClick={() => act(() => run({ type: 'invUpdateRow', id: row.id!, patch: { name: noteAsName } }))}>
                  {t('alert.act.useCaption', { text: noteAsName })}
                </button>
              )}
              {row.imageKey && (
                <button className="btn small" onClick={() => tools.openSearch(row)}>
                  🌐 {t('web.search')}
                </button>
              )}
              {name && !validName && <span className="hint" style={{ color: 'var(--danger)' }}>{t('inv.arabicOnly')}</span>}
            </>
          )}
          {(a.type === 'qty-missing' || a.type === 'qty-ambiguous') && row && (
            <>
              <input className="input sku" inputMode="decimal" placeholder={t('inv.col.qty')} value={qty} onChange={(e) => setQty(e.target.value)} />
              <button
                className="btn small primary"
                disabled={!(qty.trim() !== '' && Number(qty) >= 0)}
                onClick={() => act(() => run({ type: 'invUpdateRow', id: row.id!, patch: { qty: Number(qty) } }))}
              >
                {t('alert.act.save')}
              </button>
            </>
          )}
          {a.type === 'name-suggested' && row && (
            <>
              <button className="btn small primary" onClick={() => resolve('confirm')}>
                {t('alert.act.confirm')}
              </button>
              <input className={`input ${name && !validName ? 'invalid' : ''}`} placeholder={t('inv.col.name')} value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn small" disabled={!validName} onClick={() => act(() => run({ type: 'invUpdateRow', id: row.id!, patch: { name } }))}>
                {t('alert.act.save')}
              </button>
            </>
          )}
          {(a.type === 'possible-duplicate' || a.type === 'imported-mismatch') && (
            <button className="btn small primary" onClick={() => resolve('add')}>
              {t('alert.act.add')}
            </button>
          )}
          {a.type === 'imported-mismatch' && (
            <button className="btn small" onClick={() => resolve('link')}>
              {t('alert.act.link')}
            </button>
          )}
          {a.type === 'multiple-rows' &&
            (a.candidates ?? []).map((id) => {
              const c = rows.find((r) => r.id === id);
              return c ? (
                <button key={id} className="btn small" onClick={() => resolve(`row:${id}`)}>
                  {t('alert.act.row', { row: c.excelRow, note: c.notes ? `(${c.notes})` : '' })}
                </button>
              ) : null;
            })}
          {a.type === 'multiple-rows' && (
            <button className="btn small" onClick={() => resolve('new')}>
              {t('alert.act.new')}
            </button>
          )}
          {a.type === 'changed' && a.pending && row && a.pending.sku.trim().toUpperCase() === row.sku.trim().toUpperCase() && (
            <button className="btn small primary" onClick={() => resolve('apply')}>
              {t('alert.act.apply')}
            </button>
          )}
          {a.type === 'external-change' && (
            <>
              <button className="btn small primary" onClick={() => resolve('reimport')}>
                {t('alert.act.reimport')}
              </button>
              <button className="btn small danger" onClick={() => resolve('overwrite')}>
                {t('alert.act.overwrite')}
              </button>
            </>
          )}
          {a.type === 'export-failed' && (
            <button className="btn small primary" onClick={() => act(() => run({ type: 'invExport' }))}>
              {t('alert.act.retry')}
            </button>
          )}
          <button className="btn small" onClick={() => resolve('ignore')}>
            {a.type === 'excel-duplicate-sku' ? t('alert.act.ok') : t('alert.act.ignore')}
          </button>
        </div>
      </div>
      {row && <Thumb imageKey={row.imageKey} onClick={() => tools.openViewer(row)} title={t('viewer.open')} />}
    </div>
  );
}

export function InventoryAlertsPanel({ state, t, run, act }: { state: EngineState; t: T; run: Run; act: Act }) {
  const { rows, alerts } = useInventoryData(state.inventory?.version);
  const tools = useProductTools(t, run, act);
  if (!alerts.length) return <div className="empty">{t('alerts.empty')}</div>;
  return (
    <div className="list">
      {alerts.map((a) => (
        <AlertItem key={a.id} a={a} rows={rows} t={t} run={run} act={act} tools={tools} />
      ))}
      {tools.elements}
    </div>
  );
}

/** Always-visible status of the Excel file in the folder (top of the dashboard). */
export function ExcelStatusBanner({ state, t, run, act }: { state: EngineState; t: T; run: Run; act: Act }) {
  const inv = state.inventory;
  if (!inv?.configured) return null;
  const err = inv.exportError;
  if (err === 'external') {
    return (
      <div className="banner danger">
        <span className="grow">{t('excel.external', { file: inv.fileName })}</span>
        <button className="btn primary" onClick={() => act(() => run({ type: 'invResolveExternal', action: 'reimport' }))}>
          {t('alert.act.reimport')}
        </button>
        <button className="btn" onClick={() => confirm(t('excel.confirmOverwrite')) && void act(() => run({ type: 'invResolveExternal', action: 'overwrite' }))}>
          {t('alert.act.overwrite')}
        </button>
      </div>
    );
  }
  if (err === 'locked') return <div className="banner danger">{t('excel.locked', { file: inv.fileName })}</div>;
  if (err === 'folder') return <div className="banner warning">{t('inv.exportError.folder')}</div>;
  if (err) return <div className="banner danger">{t('inv.exportError.other', { error: err })}</div>;
  return null;
}

/** Small "Excel file is up to date" indicator. */
export function ExcelSyncChip({ state, t }: { state: EngineState; t: T }) {
  const inv = state.inventory;
  if (!inv?.configured) return null;
  if (inv.exporting) return <Badge tone="info">{t('excel.saving')}</Badge>;
  if (inv.exportError) return <Badge tone="danger">{t('excel.notUpdated')}</Badge>;
  if (inv.unsaved) return <Badge tone="info">{t('excel.pending')}</Badge>;
  return <Badge tone="success">{t('excel.upToDate', { time: inv.lastExportAt ? formatTime(inv.lastExportAt) : '—' })}</Badge>;
}
