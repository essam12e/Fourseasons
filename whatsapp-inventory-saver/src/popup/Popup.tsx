import { useEffect, useState } from 'react';
import { useEngine } from '../hooks/useEngine';
import { useSettings } from '../hooks/useSettings';
import { Badge, Icon, LogList, Logo, Stat, folderTone, monitoringTone, waTone } from '../components/ui';
import type { RuntimeMessage } from '../background/messages';
import { getRepo } from '../hooks/useFolder';
import { countNew, loadSeen } from '../utils/gallery';

export function Popup() {
  const { t } = useSettings();
  const { state, logs, run } = useEngine();
  const [busy, setBusy] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const saved = state?.stats.saved ?? 0;
  useEffect(() => {
    void Promise.all([getRepo().then((r) => r.listFiles()), loadSeen()])
      .then(([files, seen]) => setNewCount(countNew(files, seen)))
      .catch(() => undefined);
  }, [saved]);
  const openDashboard = () => {
    void chrome.runtime.sendMessage({ kind: 'sw.openDashboard' } satisfies RuntimeMessage);
    window.close();
  };
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="popup">
      <header className="header">
        <Logo />
        <h1>{t('appName')}</h1>
      </header>
      {!state ? (
        <div className="empty">…</div>
      ) : (
        <>
          <dl className="kv" style={{ marginBottom: 12 }}>
            <dt>{t('status.monitoring')}</dt>
            <dd>
              <Badge tone={monitoringTone(state.monitoring)}>{t(`monitoring.${state.monitoring}`)}</Badge>
            </dd>
            <dt>{t('status.whatsapp')}</dt>
            <dd>
              <Badge tone={waTone(state.wa.state)}>{t(`wa.${state.wa.state}`)}</Badge>
            </dd>
            <dt>{t('status.folder')}</dt>
            <dd>
              <Badge tone={folderTone(state.folder.status)}>{state.folder.name ?? t(`folder.${state.folder.status}`)}</Badge>
            </dd>
            <dt>{t('status.chat')}</dt>
            <dd>{state.wa.activeChat?.name ?? t('status.none')}</dd>
          </dl>
          <div className="stats" style={{ marginBottom: 12 }}>
            <Stat label={t('stats.saved')} value={state.stats.saved} tone="success" />
            <Stat label={t('stats.duplicates')} value={state.stats.duplicates} />
            <Stat label={t('stats.missingSku')} value={state.stats.missingSku} tone={state.stats.missingSku ? 'warning' : undefined} />
          </div>
          {newCount > 0 && (
            <div className="banner new-images">
              <span className="grow">
                <span className="new-badge static">{t('gallery.new')}</span> {t('popup.newImages', { count: newCount })}
              </span>
              <button className="btn small primary" onClick={openDashboard}>
                {t('popup.viewImages')}
              </button>
            </div>
          )}
          {state.folder.status !== 'granted' && (
            <div className="banner warning">
              <span className="grow">
                {state.folder.status === 'permission-required' ? t('banner.folderPermission') : t('banner.folderMissing')}
              </span>
            </div>
          )}
          <div className="row">
            {state.monitoring === 'stopped' && (
              <button className="btn primary" disabled={busy} onClick={() => act(() => run({ type: 'start' }))}>
                <Icon name="play" />
                {t('btn.start')}
              </button>
            )}
            {state.monitoring === 'running' && (
              <button className="btn" disabled={busy} onClick={() => act(() => run({ type: 'pause' }))}>
                <Icon name="pause" />
                {t('btn.pause')}
              </button>
            )}
            {state.monitoring === 'paused' && (
              <button className="btn primary" disabled={busy} onClick={() => act(() => run({ type: 'resume' }))}>
                <Icon name="play" />
                {t('btn.resume')}
              </button>
            )}
            <button className="btn danger" disabled={busy || state.monitoring === 'stopped'} onClick={() => act(() => run({ type: 'stop' }))}>
              <Icon name="stop" />
              {t('btn.stop')}
            </button>
          </div>
          <div className="row">
            <button className="btn primary" onClick={openDashboard}>
              {t('openDashboard')}
            </button>
            {state.wa.state === 'no-tab' && (
              <button className="btn" onClick={() => void chrome.tabs.create({ url: 'https://web.whatsapp.com/' })}>
                {t('openWhatsApp')}
              </button>
            )}
          </div>
          <div className="divider" />
          <LogList logs={logs} t={t} limit={6} />
        </>
      )}
    </div>
  );
}
