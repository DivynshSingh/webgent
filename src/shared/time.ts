export interface TimeSpan {
  startedAt: string;
  endedAt: string;
  durationMs: number;
}

/** Formats a Unix epoch timestamp into local 24-hour `HH:MM:SS`. */
export function formatTimeHms(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/** Builds a wall-clock `HH:MM:SS` start/end span and elapsed millisecond duration. */
export function buildTimeSpan(startMs: number, endMs = Date.now()): TimeSpan {
  return {
    startedAt: formatTimeHms(startMs),
    endedAt: formatTimeHms(endMs),
    durationMs: Math.max(0, endMs - startMs)
  };
}
