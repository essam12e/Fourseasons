/** Well-known keys in the IndexedDB `kv` store. */
export const KV_DIR_HANDLE = 'dirHandle';
export const KV_MONITORING = 'monitoring';
/** Set once monitoring was switched on automatically (v2.1: saving starts without pressing Start). */
export const KV_AUTOSTART = 'monitoring.autostart';
export const KV_SCAN_JOB = 'scanJob';
export const KV_BACKUP_UPLOAD = 'backup.upload';
export const KV_BACKUP_DOWNLOAD = 'backup.download';

/** kv keys of the removed inventory/Excel feature – deleted on upgrade. */
export const LEGACY_KV_KEYS = ['inv.meta', 'inv.base', 'inv.original', 'inv.importBytes', 'inv.download', 'inv.uploadImage', 'inv.webSearchImage'];
