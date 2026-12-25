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

/**
 * Replaces lone UTF-16 surrogates (e.g. from naive `.slice()` across emoji pairs)
 * with U+FFFD so `JSON.stringify` never emits invalid surrogates rejected by LLM APIs.
 */
export function sanitizeUnpairedSurrogates(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i]! + input[i + 1]!;
        i += 1;
      } else {
        out += '\uFFFD';
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += '\uFFFD';
    } else {
      out += input[i]!;
    }
  }
  return out;
}

/** Recursively sanitizes strings inside JSON-serializable objects before `JSON.stringify`. */
export function sanitizeJsonValue<T>(value: T): T {
  if (typeof value === 'string') {
    return sanitizeUnpairedSurrogates(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item)) as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[sanitizeUnpairedSurrogates(k)] = sanitizeJsonValue(v);
    }
    return out as T;
  }
  return value;
}

/** Counts whitespace-delimited words across plain strings or serialized JSON values. */
export function countWords(value: unknown): number {
  if (value == null) return 0;
  const text =
    typeof value === 'string'
      ? value
      : (() => {
          try {
            return JSON.stringify(value) ?? '';
          } catch {
            return String(value);
          }
        })();
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}
