import { useCallback, useEffect, useRef, useState } from 'react';
import type { EngineState, LogEntry } from '../types';
import { UI_PORT_NAME, type RuntimeMessage, type UiCommand, type UiPortMessage, type UiResponse } from '../background/messages';

export async function sendCommand<T = unknown>(command: UiCommand): Promise<T> {
  await chrome.runtime.sendMessage({ kind: 'sw.ensureEngine' } satisfies RuntimeMessage);
  const res = (await chrome.runtime.sendMessage({ kind: 'ui.command', command } satisfies RuntimeMessage)) as UiResponse<T> | undefined;
  if (!res) throw new Error('engine_unavailable');
  if (!res.ok) throw new Error(res.error);
  return res.data as T;
}

/** Live engine state + activity log over a long-lived port to the offscreen engine. */
export function useEngine() {
  const [state, setState] = useState<EngineState | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const portRef = useRef<chrome.runtime.Port | null>(null);

  useEffect(() => {
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const connect = async () => {
      try {
        await chrome.runtime.sendMessage({ kind: 'sw.ensureEngine' } satisfies RuntimeMessage);
      } catch {
        /* retry below */
      }
      if (cancelled) return;
      const port = chrome.runtime.connect({ name: UI_PORT_NAME });
      portRef.current = port;
      port.onMessage.addListener((m: UiPortMessage) => {
        if (m.kind === 'state') setState(m.state);
        else if (m.kind === 'logs') setLogs(m.entries);
        else if (m.kind === 'log') setLogs((prev) => [m.entry, ...prev].slice(0, 300));
      });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        portRef.current = null;
        if (!cancelled) retry = setTimeout(connect, 1000);
      });
    };
    void connect();
    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
      portRef.current?.disconnect();
    };
  }, []);

  const run = useCallback(async <T,>(command: UiCommand): Promise<T> => sendCommand<T>(command), []);
  return { state, logs, setLogs, run };
}
