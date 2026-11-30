/**
 * Persistent Resume Engine
 * ------------------------
 *  - computes the per-chat checkpoint: it NEVER moves past a message whose
 *    task is still pending/downloading/writing;
 *  - reconciles tasks interrupted by a crash, reload or browser termination;
 *  - decides from which point a chat must be caught up after a restart.
 */
import type { ChatCheckpoint, ImageTask } from '../../types';
import { ACTIVE_STATUSES, EMPTY_SCAN_STATS } from '../../types';
import type { Repository } from '../../storage/database/db';
import { readFileHash, type DirectoryHandleLike } from '../../storage/filesystem/folder';

export function compareMsg(a: { timestamp: number; order?: number }, b: { timestamp: number; order?: number }): number {
  return a.timestamp - b.timestamp || (a.order ?? 0) - (b.order ?? 0);
}

export function newCheckpoint(chatId: string, monitorSince: number, chatName?: string): ChatCheckpoint {
  return {
    chatId,
    chatName,
    monitorSince,
    scanDirection: 'backward',
    scanStatus: 'idle',
    scanStats: { ...EMPTY_SCAN_STATS },
    updatedAt: Date.now(),
  };
}

/**
 * Pure checkpoint rule.
 * `tasks` are the forward (live / catch-up) tasks of one chat.
 * Returns the new {msgId, ts} or null when the checkpoint must not move.
 */
export function computeCheckpoint(
  tasks: Pick<ImageTask, 'msgId' | 'timestamp' | 'order' | 'status'>[],
  current: { msgId?: string; ts?: number },
  highWater: { msgId?: string; ts?: number },
): { msgId: string; ts: number } | null {
  const sorted = [...tasks].sort(compareMsg);
  const firstUnsettled = sorted.find((t) => ACTIVE_STATUSES.includes(t.status));
  let candidate: { msgId: string; ts: number } | null = null;
  if (!firstUnsettled) {
    if (highWater.msgId && highWater.ts !== undefined) candidate = { msgId: highWater.msgId, ts: highWater.ts };
  } else {
    const before = sorted.filter((t) => compareMsg(t, firstUnsettled) < 0 && !ACTIVE_STATUSES.includes(t.status));
    const last = before[before.length - 1];
    if (last) candidate = { msgId: last.msgId, ts: last.timestamp };
  }
  if (!candidate) return null;
  if (current.ts !== undefined && candidate.ts < current.ts) return null; // never move backwards
  if (candidate.msgId === current.msgId) return null;
  return candidate;
}

export async function advanceCheckpoint(repo: Repository, chatId: string): Promise<ChatCheckpoint | null> {
  const cp = await repo.getCheckpoint(chatId);
  if (!cp) return null;
  const tasks = (await repo.getTasksForChat(chatId)).filter((t) => t.origin !== 'history');
  const next = computeCheckpoint(
    tasks,
    { msgId: cp.lastProcessedMsgId, ts: cp.lastProcessedTs },
    { msgId: cp.highWaterMsgId, ts: cp.highWaterTs },
  );
  if (!next) return cp;
  return repo.updateCheckpoint(
    chatId,
    () => cp,
    () => ({ lastProcessedMsgId: next.msgId, lastProcessedTs: next.ts }),
  );
}

/** Record that a message (of any type) was observed and durably handled. */
export async function recordObserved(repo: Repository, chatId: string, chatName: string | undefined, msg: { id: string; timestamp: number }): Promise<void> {
  await repo.updateCheckpoint(
    chatId,
    () => newCheckpoint(chatId, msg.timestamp, chatName),
    (c) =>
      c.highWaterTs === undefined || msg.timestamp >= c.highWaterTs
        ? { highWaterMsgId: msg.id, highWaterTs: msg.timestamp, chatName: chatName ?? c.chatName }
        : {},
  );
}

export interface ReconcileReport {
  resetToPending: number;
  confirmedWritten: number;
}

/**
 * After a restart: any task caught mid-download goes back to pending; any task
 * caught mid-write is confirmed against the disk (Chrome writes through a swap
 * file, so the target either holds the complete verified bytes or nothing).
 */
export async function reconcileInterrupted(repo: Repository, dir: DirectoryHandleLike | null): Promise<ReconcileReport> {
  const report: ReconcileReport = { resetToPending: 0, confirmedWritten: 0 };
  for (const task of await repo.getTasksByStatus('downloading')) {
    await repo.updateTask(task.msgId, { status: 'pending' });
    report.resetToPending++;
  }
  for (const task of await repo.getTasksByStatus('writing')) {
    let confirmed = false;
    if (dir && task.filename && task.hash) {
      try {
        const onDisk = await readFileHash(dir, task.filename);
        if (onDisk && onDisk.hash === task.hash) {
          await repo.commitWrite(
            task.msgId,
            {
              filename: task.filename,
              sku: task.sku!,
              hash: task.hash,
              size: onDisk.size,
              mime: task.mimetype ?? 'image/jpeg',
              msgId: task.msgId,
              chatId: task.chatId,
              savedAt: Date.now(),
              source: 'written',
            },
            { status: 'completed', size: onDisk.size },
          );
          confirmed = true;
          report.confirmedWritten++;
        }
      } catch {
        /* folder not accessible – leave it pending, it will be re-checked */
      }
    }
    if (!confirmed) {
      await repo.updateTask(task.msgId, { status: 'pending' });
      report.resetToPending++;
    }
  }
  return report;
}
