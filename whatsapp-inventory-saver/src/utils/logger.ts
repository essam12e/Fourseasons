/** Structured console logging (local only – nothing leaves the device). */
type Fields = Record<string, unknown>;

export function createLogger(scope: string) {
  const fmt = (level: string, msg: string, fields?: Fields) => [`[WIS:${scope}] ${level} ${msg}`, fields ?? ''];
  return {
    debug: (msg: string, fields?: Fields) => console.debug(...fmt('debug', msg, fields)),
    info: (msg: string, fields?: Fields) => console.info(...fmt('info', msg, fields)),
    warn: (msg: string, fields?: Fields) => console.warn(...fmt('warn', msg, fields)),
    error: (msg: string, fields?: Fields) => console.error(...fmt('error', msg, fields)),
  };
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}
