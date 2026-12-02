import { Engine, type EngineBroadcast } from '../../src/background/engine';
import { openDatabase, Repository } from '../../src/storage/database/db';
import { DEFAULT_SETTINGS, type Settings } from '../../src/types';
import { FakeBridge, FakeWhatsApp } from '../fixtures/fake-whatsapp';
import type { MemoryDirectory } from '../fixtures/memory-fs';

let dbCounter = 0;
export const uniqueDb = (prefix = 'it') => `${prefix}-${++dbCounter}-${Math.random().toString(36).slice(2)}`;

export const TEST_SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  concurrency: 2,
  maxAttempts: 4,
  scroll: { minBatch: 1, maxBatch: 3, delayMs: 2, maxRetries: 3 },
};

export interface Harness {
  engine: Engine;
  repo: Repository;
  events: EngineBroadcast[];
  logCodes(): string[];
}

/** Boot an engine on a (possibly existing) database – a "browser start". */
export async function bootEngine(
  dbName: string,
  dir: MemoryDirectory | null,
  settings: Partial<Settings> = {},
  extra: Partial<import('../../src/background/engine').EngineEnv> = {},
): Promise<Harness> {
  const repo = new Repository(await openDatabase(dbName));
  const events: EngineBroadcast[] = [];
  const engine = new Engine({
    repo,
    loadDirectory: async () => dir,
    emit: (m) => events.push(m),
    downloadRetryBaseMs: 1,
    taskRetryBaseMs: 5,
    historyPageSize: 10,
    backupDelayMs: 10,
    livePollMs: 0, // tests drive engine.livePoll() explicitly
    ...extra,
  });
  await engine.boot({ ...TEST_SETTINGS, ...settings });
  return {
    engine,
    repo,
    events,
    logCodes: () => events.filter((e) => e.kind === 'engine.log').map((e) => (e as { entry: { code: string } }).entry.code),
  };
}

/** Simulated browser termination: the engine object is simply dropped. */
export async function shutdown(h: Harness, bridge?: FakeBridge): Promise<void> {
  if (bridge) {
    bridge.alive = false;
    h.engine.detachBridge(bridge);
  }
  h.engine.queue.pause('stopped');
  await h.engine.queue.onIdle();
  h.engine.backup.dispose();
  h.engine.dispose();
  h.repo.db.close();
}

export async function connectWhatsApp(engine: Engine, wa: FakeWhatsApp, activeChatId: string | null): Promise<FakeBridge> {
  const bridge = new FakeBridge(wa, (b, e) => engine.onBridgeEvent(b, e));
  if (!engine.attachBridge(bridge)) throw new Error('bridge rejected');
  await bridge.connect(activeChatId);
  return bridge;
}

export async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs = 8000, label = 'condition'): Promise<void> {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Wait until no task is pending/downloading/writing. */
export async function settle(h: Harness, timeoutMs = 8000): Promise<void> {
  await waitFor(async () => (await h.repo.getActiveTasks()).length === 0 && h.engine.queue.running === 0, timeoutMs, 'queue to settle');
}

export { FakeWhatsApp };
