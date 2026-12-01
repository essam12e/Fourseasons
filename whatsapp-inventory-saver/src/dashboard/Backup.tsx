import { useRef } from 'react';
import type { EngineState, Settings } from '../types';
import type { UiCommand } from '../background/messages';
import type { BackupInfo } from '../storage/backup';
import { KV_BACKUP_DOWNLOAD, KV_BACKUP_UPLOAD } from '../storage/database/keys';
import { saveSettings } from '../utils/settings';
import { getRepo } from '../hooks/useFolder';
import { Icon, formatTime } from '../components/ui';

type T = (key: string, params?: Record<string, string | number>) => string;
type Run = <R = unknown>(c: UiCommand) => Promise<R>;
type Act = (fn: () => Promise<unknown>) => Promise<void>;

function describe(info: BackupInfo, t: T): string {
  return t('backup.summary', {
    date: new Date(info.createdAt).toLocaleString(),
    files: info.counts.files ?? info.counts.saved,
    messages: info.counts.tasks,
    saved: info.counts.saved,
  });
}

async function restore(run: Run, fromUpload: boolean): Promise<void> {
  const res = await run<{ settings: Settings | null }>({ type: 'backupRestore', fromUpload });
  if (res.settings) await saveSettings(res.settings);
  // The engine restarts on the restored data; reload this page to show it.
  setTimeout(() => location.reload(), 1500);
}

/** Shown after a reinstall when the selected folder contains a backup. */
export function BackupBanner({ state, t, run, act }: { state: EngineState; t: T; run: Run; act: Act }) {
  const info = state.backup?.available;
  if (!info) return null;
  return (
    <div className="banner info backup-banner">
      <span className="grow">
        <b>{t('backup.found')}</b> {describe(info, t)}
      </span>
      <button className="btn primary" onClick={() => act(() => restore(run, false))}>
        <Icon name="refresh" />
        {t('backup.restore')}
      </button>
      <button className="btn" onClick={() => act(() => run({ type: 'backupDismiss' }))}>
        {t('backup.startFresh')}
      </button>
    </div>
  );
}

export function BackupSection({ state, t, run, act }: { state: EngineState; t: T; run: Run; act: Act }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const b = state.backup ?? {};
  const download = async () => {
    const info = await run<BackupInfo>({ type: 'backupDownload' });
    const repo = await getRepo();
    const bytes = await repo.getKv<ArrayBuffer>(KV_BACKUP_DOWNLOAD);
    if (!bytes) return;
    const d = new Date(info.createdAt);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
    a.download = `نسخة احتياطية ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.wisbackup`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    await repo.deleteKv(KV_BACKUP_DOWNLOAD);
  };
  const onUpload = async (file: File | undefined) => {
    if (!file) return;
    if (!confirm(t('backup.confirmRestore'))) return;
    await act(async () => {
      const repo = await getRepo();
      await repo.setKv(KV_BACKUP_UPLOAD, await file.arrayBuffer());
      await restore(run, true);
    });
    if (fileInput.current) fileInput.current.value = '';
  };
  return (
    <div className="field">
      <label>{t('backup.title')}</label>
      <div className="hint">{t('backup.hint')}</div>
      <div className="hint">
        {b.writing ? t('backup.writing') : b.lastAt ? t('backup.last', { time: `${new Date(b.lastAt).toLocaleDateString()} ${formatTime(b.lastAt)}`, size: Math.round((b.lastSize ?? 0) / 1024) }) : t('backup.none')}
        {b.error && <span style={{ color: 'var(--danger)' }}> · {b.error}</span>}
      </div>
      <input ref={fileInput} type="file" accept=".wisbackup,.zip" hidden onChange={(e) => void onUpload(e.target.files?.[0])} />
      <div className="row">
        <button className="btn small primary" disabled={state.folder.status !== 'granted'} onClick={() => act(() => run({ type: 'backupNow' }))}>
          <Icon name="check" />
          {t('backup.now')}
        </button>
        <button className="btn small" onClick={() => act(download)}>
          <Icon name="external" />
          {t('backup.download')}
        </button>
        <button className="btn small" disabled={state.folder.status !== 'granted'} onClick={() => confirm(t('backup.confirmRestore')) && void act(() => restore(run, false))}>
          {t('backup.restoreFolder')}
        </button>
        <button className="btn small" onClick={() => fileInput.current?.click()}>
          {t('backup.restoreFile')}
        </button>
      </div>
    </div>
  );
}
