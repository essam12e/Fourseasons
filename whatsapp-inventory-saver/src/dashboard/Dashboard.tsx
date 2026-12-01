import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChatInfo, ConflictRecord, ImageTask, Settings } from '../types';
import { useEngine } from '../hooks/useEngine';
import { useSettings } from '../hooks/useSettings';
import { getRepo, useFolder } from '../hooks/useFolder';
import { Badge, Icon, LogList, Logo, StatsGrid, folderTone, formatTime, monitoringTone, waTone } from '../components/ui';
import { listImageFiles, tryGetFile, type DirectoryHandleLike, type FolderEntry } from '../storage/filesystem/folder';
import { extractSku } from '../engines/sku-parser';
import { extractQuantity } from '../inventory/caption';
import { ExcelStatusBanner, InventoryAlertsPanel, InventoryPanel } from './Inventory';
import { BackupBanner, BackupSection } from './Backup';

type Tab = 'activity' | 'inventory' | 'invAlerts' | 'review' | 'conflicts' | 'failed' | 'folder' | 'settings';
type T = (key: string, params?: Record<string, string | number>) => string;

export function Dashboard() {
  const { settings, update, t } = useSettings();
  const { state, logs, setLogs, run } = useEngine();
  const folder = useFolder();
  const [tab, setTab] = useState<Tab>('activity');
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(id);
  }, [toast]);

  const act = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await fn();
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return; // picker cancelled
        const msg = e instanceof Error ? e.message : String(e);
        const key = msg.startsWith('error.') ? msg : `error.${msg}`;
        const translated = t(key);
        setToast(translated !== key ? translated : t('error.generic', { error: msg }));
      } finally {
        setBusy(false);
      }
    },
    [t],
  );

  if (!state) {
    return (
      <div className="app">
        <div className="header">
          <Logo />
          <h1>{t('appName')}</h1>
        </div>
        <div className="empty">…</div>
      </div>
    );
  }

  const m = state.monitoring;
  const wa = state.wa;
  const fs = state.folder;
  const scan = state.scan;
  const statsKey = JSON.stringify(state.stats);

  return (
    <div className="app">
      <header className="header">
        <Logo />
        <div>
          <h1>{t('appName')}</h1>
          <div className="sub">{t('tagline')}</div>
        </div>
        <div className="spacer" />
        <button className="btn" onClick={() => void update({ language: settings.language === 'ar' ? 'en' : 'ar' })}>
          {t('language')}
        </button>
      </header>

      <BackupBanner state={state} t={t} run={run} act={act} />
      {__INVENTORY__ && <ExcelStatusBanner state={state} t={t} run={run} act={act} />}
      {fs.status === 'permission-required' && (
        <div className="banner warning">
          <span className="grow">{t('banner.folderPermission')}</span>
          <button className="btn primary" disabled={busy} onClick={() => act(folder.reconnect)}>
            <Icon name="key" />
            {t('btn.reconnectFolder')}
          </button>
        </div>
      )}
      {fs.status === 'not-selected' && (
        <div className="banner info">
          <span className="grow">{t('banner.folderMissing')}</span>
          <button className="btn primary" disabled={busy} onClick={() => act(folder.pick)}>
            <Icon name="folder" />
            {t('btn.selectFolder')}
          </button>
        </div>
      )}
      {fs.status === 'inaccessible' && (
        <div className="banner danger">
          <span className="grow">{t('banner.folderInaccessible')}</span>
          <button className="btn" disabled={busy} onClick={() => act(folder.pick)}>
            {t('btn.changeFolder')}
          </button>
        </div>
      )}
      {(wa.state === 'no-tab' || wa.state === 'qr') && (
        <div className="banner info">
          <span className="grow">{t('banner.noWhatsApp')}</span>
          <button className="btn" onClick={() => void chrome.tabs.create({ url: 'https://web.whatsapp.com/' })}>
            <Icon name="external" />
            {t('openWhatsApp')}
          </button>
        </div>
      )}
      {wa.duplicateTab && <div className="banner warning">{t('banner.duplicateTab')}</div>}
      {wa.adapter === 'dom' && <div className="banner warning">{t('banner.domFallback')}</div>}

      <div className="grid cols-2">
        <section className="card">
          <h2>{t('section.status')}</h2>
          <dl className="kv">
            <dt>{t('status.monitoring')}</dt>
            <dd>
              <Badge tone={monitoringTone(m)}>{t(`monitoring.${m}`)}</Badge>
            </dd>
            <dt>{t('status.whatsapp')}</dt>
            <dd>
              <Badge tone={waTone(wa.state)}>{t(`wa.${wa.state}`)}</Badge>{' '}
              {wa.adapter !== 'none' && <span className="hint">{t(`adapter.${wa.adapter}`)}</span>}
            </dd>
            <dt>{t('status.folder')}</dt>
            <dd>
              <Badge tone={folderTone(fs.status)}>{fs.name ?? t(`folder.${fs.status}`)}</Badge>{' '}
              {fs.name && fs.status !== 'granted' && <span className="hint">{t(`folder.${fs.status}`)}</span>}
            </dd>
            <dt>{t('status.chat')}</dt>
            <dd>
              {settings.mode === 'selected'
                ? settings.selectedChats.map((c) => c.name).join('، ') || t('status.none')
                : wa.activeChat?.name ?? t('status.none')}
            </dd>
            <dt>{t('status.lastProcessed')}</dt>
            <dd>
              {state.lastProcessed ? (
                <span>
                  <span className="ltr">{state.lastProcessed.filename}</span> · {formatTime(state.lastProcessed.ts)}
                </span>
              ) : (
                t('status.none')
              )}
            </dd>
            <dt>{t('status.queue')}</dt>
            <dd>{state.stats.pending}</dd>
          </dl>
        </section>

        <section className="card">
          <h2>{t('section.controls')}</h2>
          <div className="row">
            {m === 'stopped' && (
              <button className="btn primary" disabled={busy} onClick={() => act(() => run({ type: 'start' }))}>
                <Icon name="play" />
                {t('btn.start')}
              </button>
            )}
            {m === 'running' && (
              <button className="btn" disabled={busy} onClick={() => act(() => run({ type: 'pause' }))}>
                <Icon name="pause" />
                {t('btn.pause')}
              </button>
            )}
            {m === 'paused' && (
              <button className="btn primary" disabled={busy} onClick={() => act(() => run({ type: 'resume' }))}>
                <Icon name="play" />
                {t('btn.resume')}
              </button>
            )}
            <button className="btn danger" disabled={busy || m === 'stopped'} onClick={() => act(() => run({ type: 'stop' }))}>
              <Icon name="stop" />
              {t('btn.stop')}
            </button>
          </div>
          <div className="divider" />
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => act(folder.pick)}>
              <Icon name="folder" />
              {fs.status === 'not-selected' ? t('btn.selectFolder') : t('btn.changeFolder')}
            </button>
            <button className="btn" disabled={busy || fs.status === 'not-selected'} onClick={() => act(() => run({ type: 'verifyFolder' }))}>
              <Icon name="check" />
              {t('btn.verifyFolder')}
            </button>
            {fs.status === 'permission-required' && (
              <button className="btn" disabled={busy} onClick={() => act(folder.reconnect)}>
                <Icon name="key" />
                {t('btn.reconnectFolder')}
              </button>
            )}
            <button className="btn" disabled={fs.status === 'not-selected'} onClick={() => setTab('folder')}>
              <Icon name="external" />
              {t('btn.openFolder')}
            </button>
          </div>
        </section>
      </div>

      <section style={{ margin: '16px 0' }}>
        <StatsGrid state={state} t={t} />
      </section>

      <section className="card" style={{ marginBottom: 16 }}>
        <h2>{t('section.scan')}</h2>
        <div className="row">
          <Badge tone={scan.status === 'running' ? 'info' : scan.status === 'done' ? 'success' : scan.status === 'error' ? 'danger' : 'neutral'}>
            {t(`scan.status.${scan.status}`)}
          </Badge>
          {scan.chatName && <span className="hint">{scan.chatName}</span>}
          <div style={{ flex: 1 }} />
          {scan.status !== 'running' && (
            <>
              <button className="btn primary" disabled={busy || wa.state !== 'connected'} onClick={() => act(() => run({ type: 'scanStart', continue: false }))}>
                <Icon name="history" />
                {t('btn.startScan')}
              </button>
              <button className="btn" disabled={busy || wa.state !== 'connected'} onClick={() => act(() => run({ type: 'scanStart', continue: true }))}>
                {t('btn.continueScan')}
              </button>
            </>
          )}
          {scan.status === 'running' && (
            <button className="btn" onClick={() => act(() => run({ type: 'scanPause' }))}>
              <Icon name="pause" />
              {t('btn.pauseScan')}
            </button>
          )}
          {scan.status === 'paused' && (
            <button className="btn primary" onClick={() => act(() => run({ type: 'scanResume' }))}>
              <Icon name="play" />
              {t('btn.resumeScan')}
            </button>
          )}
          {(scan.status === 'running' || scan.status === 'paused') && (
            <button className="btn danger" onClick={() => act(() => run({ type: 'scanStop' }))}>
              <Icon name="stop" />
              {t('btn.stopScan')}
            </button>
          )}
        </div>
        <div className="progress">
          <div>
            <b>{scan.stats.messagesScanned}</b>
            <span>{t('scan.messagesScanned')}</span>
          </div>
          <div>
            <b>{scan.stats.imagesDiscovered}</b>
            <span>{t('scan.imagesDiscovered')}</span>
          </div>
          <div>
            <b>{scan.stats.imagesQueued}</b>
            <span>{t('scan.imagesQueued')}</span>
          </div>
          <div>
            <b>{scan.stats.messagesSkipped}</b>
            <span>{t('scan.messagesSkipped')}</span>
          </div>
          <div>
            <b>{scan.stats.needsReview}</b>
            <span>{t('scan.needsReview')}</span>
          </div>
        </div>
        <div className="hint">
          {t('scan.position')}:{' '}
          {scan.position?.ts ? new Date(scan.position.ts * 1000).toLocaleString(settings.language === 'ar' ? 'ar-EG' : 'en-GB') : t('status.none')}
          {' · '}
          {t('scan.hint')}
        </div>
      </section>

      <section className="card">
        <nav className="tabs">
          {(
            [
              ['activity', 0],
              ...((__INVENTORY__
                ? [
                    ['inventory', state.inventory?.needName ?? 0],
                    ['invAlerts', state.inventory?.openAlerts ?? 0],
                  ]
                : []) as [Tab, number][]),
              ['review', state.stats.missingSku],
              ['conflicts', state.stats.conflicts],
              ['failed', state.stats.failed],
              ['folder', 0],
              ['settings', 0],
            ] as [Tab, number][]
          ).map(([id, count]) => (
            <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              {t(`tab.${id}`)}
              {count > 0 && <span className="count">{count}</span>}
            </button>
          ))}
        </nav>
        {tab === 'activity' && (
          <>
            <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 8 }}>
              <button
                className="btn small"
                onClick={() =>
                  act(async () => {
                    await run({ type: 'clearLogs' });
                    setLogs([]);
                  })
                }
              >
                {t('btn.clearLog')}
              </button>
            </div>
            <LogList logs={logs} t={t} />
          </>
        )}
        {__INVENTORY__ && tab === 'inventory' && <InventoryPanel state={state} t={t} run={run} act={act} lang={settings.language} />}
        {__INVENTORY__ && tab === 'invAlerts' && <InventoryAlertsPanel state={state} t={t} run={run} act={act} />}
        {tab === 'review' && <ReviewPanel t={t} refreshKey={statsKey} act={act} run={run} />}
        {tab === 'conflicts' && <ConflictsPanel t={t} refreshKey={statsKey} act={act} run={run} dir={folder.handle} />}
        {tab === 'failed' && <FailedPanel t={t} refreshKey={statsKey} act={act} run={run} />}
        {tab === 'folder' && <FolderPanel t={t} refreshKey={statsKey} dir={fs.status === 'granted' ? folder.handle : null} />}
        {tab === 'settings' && (
          <>
            <SettingsPanel t={t} settings={settings} update={update} act={act} run={run} connected={wa.state === 'connected'} />
            <div className="divider" />
            <div className="form">
              <BackupSection state={state} t={t} run={run} act={act} />
            </div>
          </>
        )}
      </section>

      <p className="hint" style={{ textAlign: 'center', marginTop: 16 }}>
        {t(__INVENTORY__ ? 'settings.privacy' : 'settings.privacy.basic')}
      </p>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

type Run = <R = unknown>(c: import('../background/messages').UiCommand) => Promise<R>;
type Act = (fn: () => Promise<unknown>) => Promise<void>;

function useTasks(statuses: ImageTask['status'][], refreshKey: string) {
  const [tasks, setTasks] = useState<ImageTask[]>([]);
  const key = statuses.join(',');
  useEffect(() => {
    let alive = true;
    void getRepo()
      .then((r) => r.listTasks(key.split(',') as ImageTask['status'][], 300))
      .then((list) => alive && setTasks(list));
    return () => {
      alive = false;
    };
  }, [key, refreshKey]);
  return tasks;
}

function TaskMeta({ task }: { task: ImageTask }) {
  return (
    <div className="meta">
      {task.chatName ?? task.chatId} · {task.timestamp ? new Date(task.timestamp * 1000).toLocaleString() : ''}
    </div>
  );
}

function ReviewPanel({ t, refreshKey, act, run }: { t: T; refreshKey: string; act: Act; run: Run }) {
  const tasks = useTasks(['review'], refreshKey);
  const [skus, setSkus] = useState<Record<string, string>>({});
  const [qtys, setQtys] = useState<Record<string, string>>({});
  if (!tasks.length) return <div className="empty">{t('review.empty')}</div>;
  return (
    <div className="list">
      {tasks.map((task) => {
        const value = skus[task.msgId] ?? task.sku ?? '';
        const captionHasQty = extractQuantity(task.caption).ok;
        const qtyText = (qtys[task.msgId] ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
        const qtyValid = captionHasQty ? qtyText === '' || Number(qtyText) >= 0 : qtyText.trim() !== '' && Number(qtyText) >= 0;
        const valid = extractSku(`SKU ${value}`).ok && qtyValid;
        return (
          <div className="item" key={task.msgId}>
            <div className="grow">
              <div className="caption">{task.caption || t('review.noCaption')}</div>
              <div className="meta">{t(`review.reason.${task.skuFailure ?? 'not_found'}`)}</div>
              <TaskMeta task={task} />
            </div>
            <input
              className="input sku"
              inputMode="numeric"
              placeholder={t('review.skuPlaceholder')}
              value={value}
              onChange={(e) => setSkus({ ...skus, [task.msgId]: e.target.value })}
            />
            {!captionHasQty && (
              <input
                className="input sku"
                inputMode="decimal"
                placeholder={t('review.qtyPlaceholder')}
                value={qtys[task.msgId] ?? ''}
                onChange={(e) => setQtys({ ...qtys, [task.msgId]: e.target.value })}
              />
            )}
            <button
              className="btn small primary"
              disabled={!valid}
              onClick={() => act(() => run({ type: 'assignSku', msgId: task.msgId, sku: value, qty: qtyText.trim() === '' ? null : Number(qtyText) }))}
            >
              {t('btn.assign')}
            </button>
            <button className="btn small" onClick={() => act(() => run({ type: 'dismiss', msgId: task.msgId }))}>
              {t('btn.dismiss')}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function FailedPanel({ t, refreshKey, act, run }: { t: T; refreshKey: string; act: Act; run: Run }) {
  const tasks = useTasks(['failed'], refreshKey);
  if (!tasks.length) return <div className="empty">{t('failed.empty')}</div>;
  return (
    <>
      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 10 }}>
        <button className="btn small primary" onClick={() => act(() => run({ type: 'retry' }))}>
          <Icon name="refresh" />
          {t('btn.retryAll')}
        </button>
      </div>
      <div className="list">
        {tasks.map((task) => (
          <div className="item" key={task.msgId}>
            <div className="grow">
              <div className="caption">
                <span className="ltr">{task.sku}</span> — {task.lastError}
              </div>
              <TaskMeta task={task} />
            </div>
            <button className="btn small" onClick={() => act(() => run({ type: 'retry', msgId: task.msgId }))}>
              {t('btn.retry')}
            </button>
            <button className="btn small" onClick={() => act(() => run({ type: 'dismiss', msgId: task.msgId }))}>
              {t('btn.dismiss')}
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

function useObjectUrl(make: () => Promise<Blob | null>, deps: unknown[]): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let current: string | null = null;
    let alive = true;
    void make()
      .then((b) => {
        if (!alive || !b) return;
        current = URL.createObjectURL(b);
        setUrl(current);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (current) URL.revokeObjectURL(current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return url;
}

function ConflictItem({ c, t, act, run, dir }: { c: ConflictRecord; t: T; act: Act; run: Run; dir: DirectoryHandleLike | null }) {
  const existingUrl = useObjectUrl(async () => {
    if (!dir) return null;
    const fh = await tryGetFile(dir, c.existingFilename);
    return fh ? fh.getFile() : null;
  }, [dir, c.existingFilename]);
  const newUrl = useObjectUrl(async () => new Blob([c.bytes], { type: c.newMime }), [c.msgId]);
  return (
    <div className="card" style={{ boxShadow: 'none' }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <b className="ltr">SKU {c.sku}</b>
      </div>
      <div className="compare">
        <figure>
          {existingUrl && <img src={existingUrl} alt="" />}
          <figcaption>
            {t('conflicts.existing')} · <span className="ltr">{c.existingFilename}</span>
          </figcaption>
        </figure>
        <figure>
          {newUrl && <img src={newUrl} alt="" />}
          <figcaption>
            {t('conflicts.new')} · <span className="ltr">{Math.round(c.newSize / 1024)} KB</span>
          </figcaption>
        </figure>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => act(() => run({ type: 'resolveConflict', msgId: c.msgId, action: 'keep' }))}>
          {t('btn.keepExisting')}
        </button>
        <button className="btn primary" onClick={() => act(() => run({ type: 'resolveConflict', msgId: c.msgId, action: 'replace' }))}>
          {t('btn.replace')}
        </button>
      </div>
    </div>
  );
}

function ConflictsPanel({ t, refreshKey, act, run, dir }: { t: T; refreshKey: string; act: Act; run: Run; dir: DirectoryHandleLike | null }) {
  const [list, setList] = useState<ConflictRecord[]>([]);
  useEffect(() => {
    void getRepo()
      .then((r) => r.listConflicts())
      .then(setList);
  }, [refreshKey]);
  if (!list.length) return <div className="empty">{t('conflicts.empty')}</div>;
  return (
    <div className="list">
      {list.map((c) => (
        <ConflictItem key={c.msgId} c={c} t={t} act={act} run={run} dir={dir} />
      ))}
    </div>
  );
}

function Thumb({ dir, name }: { dir: DirectoryHandleLike; name: string }) {
  const url = useObjectUrl(async () => (await dir.getFileHandle(name)).getFile(), [dir, name]);
  return <img loading="lazy" src={url ?? undefined} alt={name} />;
}

function FolderPanel({ t, refreshKey, dir }: { t: T; refreshKey: string; dir: DirectoryHandleLike | null }) {
  const [files, setFiles] = useState<FolderEntry[] | null>(null);
  useEffect(() => {
    if (!dir) return;
    void listImageFiles(dir)
      .then(setFiles)
      .catch(() => setFiles([]));
  }, [dir, refreshKey]);
  if (!dir) return <div className="empty">{t('folder.permission-required')}</div>;
  if (!files) return <div className="empty">…</div>;
  if (!files.length) return <div className="empty">{t('folder.empty')}</div>;
  return (
    <>
      <p className="hint">
        <b className="ltr">{dir.name}</b> · {t('folder.count', { count: files.length })} · {t('folder.notice')}
      </p>
      <div className="gallery">
        {files.slice(0, 400).map((f) => (
          <figure key={f.name}>
            <Thumb dir={dir} name={f.name} />
            <figcaption>{f.name}</figcaption>
          </figure>
        ))}
      </div>
    </>
  );
}

function SettingsPanel({
  t,
  settings,
  update,
  act,
  run,
  connected,
}: {
  t: T;
  settings: Settings;
  update: (p: Partial<Settings>) => Promise<void>;
  act: Act;
  run: Run;
  connected: boolean;
}) {
  const [chats, setChats] = useState<ChatInfo[]>([]);
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const merged = [...settings.selectedChats.filter((s) => !chats.some((c) => c.id === s.id)), ...chats];
    return q ? merged.filter((c) => c.name.toLowerCase().includes(q) || c.id.includes(q)) : merged;
  }, [chats, query, settings.selectedChats]);
  const selected = new Set(settings.selectedChats.map((c) => c.id));
  const toggle = (chat: ChatInfo) => {
    const next = selected.has(chat.id) ? settings.selectedChats.filter((c) => c.id !== chat.id) : [...settings.selectedChats, chat];
    void update({ selectedChats: next });
  };
  const num = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Number(v) || min));

  return (
    <div className="form">
      <div className="field">
        <label>{t('settings.mode')}</label>
        <div className="segmented">
          {(['active', 'selected'] as const).map((mode) => (
            <button key={mode} className={settings.mode === mode ? 'active' : ''} onClick={() => void update({ mode })}>
              {t(`settings.mode.${mode}`)}
            </button>
          ))}
        </div>
      </div>
      {settings.mode === 'selected' && (
        <div className="field">
          <label>{t('settings.chats')}</label>
          <div className="hint">{t('settings.chatsHint')}</div>
          <div className="row">
            <button className="btn small" disabled={!connected} onClick={() => act(async () => setChats(await run<ChatInfo[]>({ type: 'listChats' })))}>
              {t('btn.loadChats')}
            </button>
            <input className="input" placeholder={t('settings.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {filtered.length > 0 && (
            <div className="chatlist">
              {filtered.map((c) => (
                <label key={c.id}>
                  <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c)} />
                  <span>{c.name}</span>
                  <span className="hint ltr">{c.isGroup ? 'group' : c.id.split('@')[0]}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={settings.includeOwnMessages} onChange={(e) => void update({ includeOwnMessages: e.target.checked })} />
        {t('settings.includeOwn')}
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.acceptBareNumberCaption} onChange={(e) => void update({ acceptBareNumberCaption: e.target.checked })} />
        {t('settings.bareNumber')}
      </label>
      <div className="row">
        <div className="field">
          <label>{t('settings.concurrency')}</label>
          <input className="input" type="number" min={1} max={4} value={settings.concurrency} onChange={(e) => void update({ concurrency: num(e.target.value, 1, 4) })} />
        </div>
        <div className="field">
          <label>{t('settings.maxAttempts')}</label>
          <input className="input" type="number" min={1} max={20} value={settings.maxAttempts} onChange={(e) => void update({ maxAttempts: num(e.target.value, 1, 20) })} />
        </div>
      </div>
      <div className="field">
        <label>{t('settings.scroll')}</label>
        <div className="row">
          <div className="field">
            <span className="hint">{t('settings.scroll.delay')}</span>
            <input
              className="input"
              type="number"
              min={200}
              max={10000}
              step={100}
              value={settings.scroll.delayMs}
              onChange={(e) => void update({ scroll: { ...settings.scroll, delayMs: num(e.target.value, 200, 10000) } })}
            />
          </div>
          <div className="field">
            <span className="hint">{t('settings.scroll.maxBatch')}</span>
            <input
              className="input"
              type="number"
              min={1}
              max={20}
              value={settings.scroll.maxBatch}
              onChange={(e) => void update({ scroll: { ...settings.scroll, maxBatch: num(e.target.value, 1, 20) } })}
            />
          </div>
          <div className="field">
            <span className="hint">{t('settings.scroll.maxRetries')}</span>
            <input
              className="input"
              type="number"
              min={1}
              max={30}
              value={settings.scroll.maxRetries}
              onChange={(e) => void update({ scroll: { ...settings.scroll, maxRetries: num(e.target.value, 1, 30) } })}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
