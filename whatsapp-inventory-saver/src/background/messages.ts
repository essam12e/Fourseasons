/** Messages between UI pages (popup/dashboard), the service worker and the engine. */
import type { ChatInfo, EngineState, LogEntry, Settings } from '../types';

export const UI_PORT_NAME = 'wis-ui';

export type UiCommand =
  | { type: 'getState' }
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'stop' }
  | { type: 'folderChanged' }
  | { type: 'verifyFolder' }
  | { type: 'scanStart'; continue: boolean }
  | { type: 'scanPause' }
  | { type: 'scanResume' }
  | { type: 'scanStop' }
  | { type: 'retry'; msgId?: string }
  | { type: 'assignSku'; msgId: string; sku: string; qty?: number | null }
  | { type: 'dismiss'; msgId: string }
  | { type: 'resolveConflict'; msgId: string; action: 'keep' | 'replace' }
  | { type: 'listChats' }
  | { type: 'invImport'; fileName: string }
  | { type: 'invCreate'; fileName?: string }
  | { type: 'invUpdateRow'; id: number; nameSource?: 'manual' | 'web'; patch: { barcode?: string; sku?: string; name?: string; unit?: string; qty?: number | null; notes?: string } }
  | { type: 'invAddRow'; row: { barcode?: string; sku?: string; name?: string; unit?: string; qty?: number | null; notes?: string } }
  | { type: 'invDeleteRow'; id: number }
  | { type: 'invResolveAlert'; id: number; action: string }
  | { type: 'invExport' }
  | { type: 'invResolveExternal'; action: 'reimport' | 'overwrite' }
  | { type: 'invSetImage'; id: number }
  | { type: 'invBuildDownload' }
  | { type: 'auditStart' }
  | { type: 'auditStop' }
  | { type: 'backupNow' }
  | { type: 'backupRestore'; fromUpload: boolean }
  | { type: 'backupDownload' }
  | { type: 'backupDismiss' }
  | { type: 'clearLogs' };

export type RuntimeMessage =
  | { kind: 'sw.ensureEngine' }
  | { kind: 'sw.getSettings' }
  | { kind: 'sw.openDashboard'; hash?: string }
  | { kind: 'settings.changed'; settings: Settings }
  | { kind: 'ui.command'; command: UiCommand };

export type UiResponse<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

export type UiPortMessage = { kind: 'state'; state: EngineState } | { kind: 'log'; entry: LogEntry } | { kind: 'logs'; entries: LogEntry[] };

export type { ChatInfo };
