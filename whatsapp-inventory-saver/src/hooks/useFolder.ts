import { useCallback, useEffect, useState } from 'react';
import { openDatabase, Repository } from '../storage/database/db';
import { requestFolderPermission, type DirectoryHandleLike } from '../storage/filesystem/folder';
import { KV_DIR_HANDLE } from '../storage/database/keys';
import { sendCommand } from './useEngine';

let repoPromise: Promise<Repository> | null = null;
export function getRepo(): Promise<Repository> {
  repoPromise ??= openDatabase().then((db) => new Repository(db));
  return repoPromise;
}

type Picker = (options?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<DirectoryHandleLike>;

/** Folder selection must happen in a visible page with a user gesture. */
export function useFolder() {
  const [handle, setHandle] = useState<DirectoryHandleLike | null>(null);

  const reload = useCallback(async () => {
    const repo = await getRepo();
    setHandle((await repo.getKv<DirectoryHandleLike>(KV_DIR_HANDLE)) ?? null);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const pick = useCallback(async () => {
    const picker = (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;
    if (!picker) throw new Error('error.pickerUnsupported');
    const dir = await picker({ id: 'wis-inventory', mode: 'readwrite', startIn: 'pictures' });
    const granted = await requestFolderPermission(dir);
    const repo = await getRepo();
    await repo.setKv(KV_DIR_HANDLE, dir);
    setHandle(dir);
    await sendCommand({ type: 'folderChanged' });
    return granted;
  }, []);

  const reconnect = useCallback(async () => {
    const repo = await getRepo();
    const dir = await repo.getKv<DirectoryHandleLike>(KV_DIR_HANDLE);
    if (!dir) return pick();
    const granted = await requestFolderPermission(dir);
    await sendCommand({ type: 'folderChanged' });
    return granted;
  }, [pick]);

  return { handle, pick, reconnect, reload };
}
