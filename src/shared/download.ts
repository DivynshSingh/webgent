import type { ExportSessionsResponse } from './messages.js';

export interface ExportResult {
  ok: boolean;
  error?: string;
}

const OBJECT_URL_REVOKE_DELAY_MS = 60_000;

export function buildExportFilename(sessionId?: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return sessionId
    ? `webgent-session-${sessionId.slice(0, 8)}-${stamp}.json`
    : `webgent-sessions-${stamp}.json`;
}

/**
 * Serializes a session archive payload into a `Blob`, streaming multi-session
 * archives as separate `BlobPart` entries to avoid single-string length caps.
 */
export function serializeJsonToBlob(payload: unknown): Blob {
  if (
    payload &&
    typeof payload === 'object' &&
    'sessions' in payload &&
    Array.isArray((payload as { sessions: unknown[] }).sessions) &&
    (payload as { sessions: unknown[] }).sessions.length > 4
  ) {
    const arch = payload as Record<string, unknown> & { sessions: unknown[] };
    const { sessions, ...meta } = arch;
    const parts: BlobPart[] = [];
    const hasMeta = Object.keys(meta).length > 0;
    const header = JSON.stringify(meta, null, 2);
    parts.push(
      header.slice(0, -1).trimEnd(),
      `${hasMeta ? ',' : ''}\n  "sessions": [\n`
    );
    sessions.forEach((s, i) => {
      if (i > 0) parts.push(',\n');
      try {
        parts.push(JSON.stringify(s, null, 2));
      } catch {
        parts.push(JSON.stringify(s));
      }
    });
    parts.push('\n  ]\n}\n');
    return new Blob(parts, { type: 'application/json' });
  }

  try {
    return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  } catch {
    return new Blob([JSON.stringify(payload)], { type: 'application/json' });
  }
}

/**
 * Clicks a temporary `<a download>` element mounted on `document.body` (never inside
 * a closed ShadowRoot) for an object URL.
 */
export function triggerObjectUrlAnchorDownload(
  url: string,
  filename: string,
  revokeAfterDelay = true
): ExportResult {
  try {
    const mountTarget = document.body ?? document.documentElement;
    if (!mountTarget) {
      if (revokeAfterDelay) URL.revokeObjectURL(url);
      return { ok: false, error: 'Document has no mount element' };
    }

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    mountTarget.appendChild(a);
    a.click();

    window.setTimeout(() => {
      a.remove();
      if (revokeAfterDelay) URL.revokeObjectURL(url);
    }, OBJECT_URL_REVOKE_DELAY_MS);
    return { ok: true };
  } catch (err) {
    if (revokeAfterDelay) URL.revokeObjectURL(url);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Triggers a client-side JSON file download via an anchor on `document.body`
 * (never inside a closed ShadowRoot) when background `downloads.download` is
 * unavailable or bypassed.
 */
export function triggerJsonBlobDownloadDetailed(
  filename: string,
  payload: unknown
): ExportResult {
  try {
    const blob = serializeJsonToBlob(payload);
    const url = URL.createObjectURL(blob);
    return triggerObjectUrlAnchorDownload(url, filename, true);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function triggerJsonBlobDownload(filename: string, payload: unknown): boolean {
  return triggerJsonBlobDownloadDetailed(filename, payload).ok;
}

export function completeExportResponseDetailed(
  res: ExportSessionsResponse | null | undefined
): ExportResult {
  if (!res) return { ok: false, error: 'No response from background worker' };
  if (!res.ok) return { ok: false, error: res.error ?? 'Background export failed' };
  if (res.downloaded || res.deferredToOptions) return { ok: true };
  if (!res.archive) return { ok: false, error: res.error ?? 'Missing export archive' };
  return triggerJsonBlobDownloadDetailed(res.filename, res.archive);
}

export function completeExportResponse(res: ExportSessionsResponse | null | undefined): boolean {
  return completeExportResponseDetailed(res).ok;
}
