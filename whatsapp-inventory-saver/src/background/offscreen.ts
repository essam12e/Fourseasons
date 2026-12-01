/**
 * Offscreen document: hosts the long-lived Engine. Has IndexedDB, Web Crypto
 * and File System Access, and – unlike the service worker – is not terminated
 * after 30 s of inactivity. Only chrome.runtime is available here.
 */
import { openDatabase, Repository } from '../storage/database/db';
import type { DirectoryHandleLike } from '../storage/filesystem/folder';
import { PortBridge } from '../whatsapp/bridge-client';
import { PORT_NAME, type PortToEngine } from '../whatsapp/protocol';
import { DEFAULT_SETTINGS, type Settings } from '../types';
import { errorMessage } from '../utils/logger';
import { Engine, KV_DIR_HANDLE } from './engine';
import { MediaPipeEmbedder, makeThumbnail } from '../inventory/browser-media';
import { KV_BACKUP_DOWNLOAD, KV_BACKUP_UPLOAD, KV_INV_UPLOAD_IMAGE } from '../storage/database/keys';
import { KV_INV_DOWNLOAD, KV_INV_IMPORT } from '../storage/database/keys';
import { UI_PORT_NAME, type RuntimeMessage, type UiCommand, type UiPortMessage, type UiResponse } from './messages';

const uiPorts = new Set<chrome.runtime.Port>();

function toUi(msg: UiPortMessage): void {
  for (const p of uiPorts) {
    try {
      p.postMessage(msg);
    } catch {
      uiPorts.delete(p);
    }
  }
}

async function getSettings(): Promise<Settings> {
  try {
    const res = (await chrome.runtime.sendMessage({ kind: 'sw.getSettings' } satisfies RuntimeMessage)) as UiResponse<Settings>;
    if (res?.ok && res.data) return res.data;
  } catch {
    /* fall through */
  }
  return DEFAULT_SETTINGS;
}

/**
 * Listeners are registered synchronously at load time (before any await) so no
 * message sent right after the document is created can be lost; every handler
 * waits for the engine to finish booting.
 */
const booted: Promise<{ engine: Engine; repo: Repository }> = (async () => {
  const repo = new Repository(await openDatabase());
  const engine = new Engine({
    repo,
    loadDirectory: async () => (await repo.getKv<DirectoryHandleLike>(KV_DIR_HANDLE)) ?? null,
    emit: (m) => (m.kind === 'engine.state' ? toUi({ kind: 'state', state: m.state }) : toUi({ kind: 'log', entry: m.entry })),
    inventoryEnabled: __INVENTORY__,
    embedder: __INVENTORY__ ? new MediaPipeEmbedder(chrome.runtime.getURL('vendor/mediapipe/wasm'), chrome.runtime.getURL('models/mobilenet_v3_large_embedder.tflite')) : null,
    thumbnail: (bytes) => makeThumbnail(bytes, 320),
    appVersion: __APP_VERSION__, // offscreen documents have no chrome.runtime.getManifest()
  });
  await engine.boot(await getSettings());
  return { engine, repo };
})();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === UI_PORT_NAME) {
    uiPorts.add(port);
    port.onDisconnect.addListener(() => uiPorts.delete(port));
    void booted.then(async ({ engine, repo }) => {
      port.postMessage({ kind: 'state', state: engine.getState() } satisfies UiPortMessage);
      port.postMessage({ kind: 'logs', entries: await repo.recentLogs(200) } satisfies UiPortMessage);
    });
    return;
  }
  if (port.name !== PORT_NAME) return;
  // A WhatsApp tab.
  let bridge: PortBridge | null = null;
  const onFirst = (msg: PortToEngine) => {
    if (msg.t !== 'hello') return;
    port.onMessage.removeListener(onFirst);
    void booted.then(({ engine }) => {
      bridge = new PortBridge(
        port,
        (event) => void engine.onBridgeEvent(bridge!, event),
        () => engine.detachBridge(bridge!),
      );
      if (!engine.attachBridge(bridge)) {
        bridge.send({ t: 'reject', reason: 'duplicate-tab' });
        setTimeout(() => bridge?.disconnect(), 100);
        return;
      }
      bridge.send({ t: 'accepted' });
    });
  };
  port.onMessage.addListener(onFirst);
});

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, _sender, sendResponse) => {
  if (msg?.kind === 'settings.changed') {
    void booted.then(({ engine }) => engine.onSettingsChanged(msg.settings));
    return false;
  }
  if (msg?.kind !== 'ui.command') return false;
  booted
    .then(({ engine, repo }) => handleCommand(engine, repo, msg.command))
    .then(
      (data) => sendResponse({ ok: true, data } satisfies UiResponse),
      (e: unknown) => sendResponse({ ok: false, error: errorMessage(e) } satisfies UiResponse),
    );
  return true;
});

async function handleCommand(engine: Engine, repo: Repository, c: UiCommand): Promise<unknown> {
  switch (c.type) {
    case 'getState':
      return engine.getState();
    case 'start':
      return engine.start();
    case 'pause':
      return engine.pause();
    case 'resume':
      return engine.resume();
    case 'stop':
      return engine.stop();
    case 'folderChanged':
      return engine.folderChanged();
    case 'verifyFolder':
      return engine.verifyFolder();
    case 'scanStart':
      return engine.startHistoricalScan(c.continue);
    case 'scanPause':
      return engine.pauseScan();
    case 'scanResume':
      return engine.resumeScan();
    case 'scanStop':
      return engine.stopScan();
    case 'retry':
      return engine.retry(c.msgId);
    case 'assignSku':
      return engine.assignSku(c.msgId, c.sku, c.qty);
    case 'dismiss':
      return engine.dismiss(c.msgId);
    case 'resolveConflict':
      return engine.resolveConflict(c.msgId, c.action);
    case 'listChats':
      return engine.listChats();
    case 'clearLogs':
      return repo.clearLogs();
    case 'invImport': {
      const bytes = await repo.getKv<ArrayBuffer>(KV_INV_IMPORT);
      if (!bytes) throw new Error('import_missing');
      const res = await engine.inventory.importWorkbook(new Uint8Array(bytes), c.fileName);
      await repo.deleteKv(KV_INV_IMPORT);
      return res;
    }
    case 'invCreate':
      return engine.inventory.createNewWorkbook(c.fileName);
    case 'invUpdateRow':
      return engine.inventory.updateRow(c.id, c.patch, c.nameSource);
    case 'invAddRow':
      return engine.inventory.addRow(c.row);
    case 'invDeleteRow':
      return engine.inventory.deleteRow(c.id);
    case 'invResolveAlert':
      return engine.inventory.resolveAlert(c.id, c.action);
    case 'invExport':
      return engine.inventory.exportNow();
    case 'invResolveExternal':
      return engine.inventory.resolveExternal(c.action);
    case 'invSetImage': {
      const bytes = await repo.getKv<ArrayBuffer>(KV_INV_UPLOAD_IMAGE);
      if (!bytes) throw new Error('no_image');
      await repo.deleteKv(KV_INV_UPLOAD_IMAGE);
      return engine.inventory.setRowImage(c.id, new Uint8Array(bytes));
    }
    case 'invBuildDownload': {
      const { bytes, fileName } = await engine.inventory.buildWorkbook();
      await repo.setKv(KV_INV_DOWNLOAD, bytes.slice().buffer);
      return { fileName, size: bytes.length };
    }
    case 'auditStart':
      return engine.startAudit();
    case 'auditStop':
      return engine.stopAudit();
    case 'backupNow':
      return engine.backup.writeNow(true);
    case 'backupDismiss':
      return engine.backup.dismiss();
    case 'backupDownload': {
      const { bytes, info } = await engine.backup.build();
      await repo.setKv(KV_BACKUP_DOWNLOAD, bytes.slice().buffer);
      return info;
    }
    case 'backupRestore': {
      engine.queue.pause('stopped');
      const upload = c.fromUpload ? await repo.getKv<ArrayBuffer>(KV_BACKUP_UPLOAD) : undefined;
      if (c.fromUpload && !upload) throw new Error('backup_not_found');
      const res = await engine.backup.restore(upload);
      await repo.deleteKv(KV_BACKUP_UPLOAD).catch(() => undefined);
      // Restart the engine on the restored data (the WhatsApp tab and the dashboard reconnect by themselves).
      setTimeout(() => location.reload(), 400);
      return res;
    }
  }
}

