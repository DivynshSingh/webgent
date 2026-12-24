// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  downloadMock: vi.fn(async () => 42)
}));

vi.mock('webextension-polyfill', () => ({
  default: {
    downloads: {
      download: mocks.downloadMock
    }
  }
}));

import { browserDownloads } from '../src/shared/browser.js';
import {
  completeExportResponse,
  completeExportResponseDetailed,
  serializeJsonToBlob
} from '../src/shared/download.js';

describe('Session archive JSON export & download pipeline', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mocks.downloadMock.mockClear();
    document.body.innerHTML = '';
  });

  it('encodes multi-chunk UTF-8 JSON archives to data URLs and invokes browser.downloads.download', async () => {
    const largeText = 'β-test-line-'.repeat(12000); // > 140 KB (tests chunked base64)
    const ok = await browserDownloads.downloadJson('webgent-sessions.json', {
      schemaVersion: '1.0.0',
      note: largeText
    });

    expect(ok).toBe(true);
    expect(mocks.downloadMock).toHaveBeenCalledTimes(1);
    const call = (mocks.downloadMock.mock.calls[0] as unknown as [
      { url: string; filename: string; saveAs: boolean; conflictAction: string }
    ])[0];
    expect(call.filename).toBe('webgent-sessions.json');
    expect(call.saveAs).toBe(false);
    expect(call.url.startsWith('data:application/json;base64,')).toBe(true);

    // Decode base64 back to verify zero corruption across chunk boundaries
    const b64 = call.url.slice('data:application/json;base64,'.length);
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const decoded = JSON.parse(new TextDecoder().decode(bytes)) as { note: string };
    expect(decoded.note).toBe(largeText);
  });

  it('skips DOM fallback when background downloaded=true and falls back to document.body anchor when downloaded=false', () => {
    expect(
      completeExportResponse({
        ok: true,
        filename: 'webgent.json',
        downloaded: true
      })
    ).toBe(true);

    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:https://extension/mock-1');
    URL.revokeObjectURL = vi.fn();

    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    try {
      const fallbackOk = completeExportResponse({
        ok: true,
        filename: 'fallback.json',
        downloaded: false,
        archive: {
          schemaVersion: '1.0.0',
          exportKind: 'webgent-session-archive',
          exportedAt: new Date().toISOString(),
          sessions: []
        }
      });

      expect(fallbackOk).toBe(true);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      const anchor = document.body.querySelector('a[download="fallback.json"]');
      expect(anchor).not.toBeNull();
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }
  });

  it('rejects >1.2MB payloads from data URL download and streams multi-session archives to valid JSON blobs', async () => {
    const huge = 'x'.repeat(1_300_000);
    const dl = await browserDownloads.downloadJsonDetailed('huge.json', { data: huge });
    expect(dl.ok).toBe(false);
    expect(dl.error).toContain('data URL limit');
    expect(mocks.downloadMock).not.toHaveBeenCalled();

    const multi = {
      schemaVersion: '1.0.0',
      exportKind: 'webgent-session-archive',
      exportedAt: '2026-12-24T00:00:00.000Z',
      sessions: Array.from({ length: 6 }, (_, i) => ({
        session: { sessionId: `ses-${i}`, title: `Session ${i}` },
        rawArtifacts: { [`art-${i}`]: { content: huge.slice(0, 100) } }
      }))
    };

    const blob = serializeJsonToBlob(multi);
    expect(blob.type).toBe('application/json');
    const blobText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
      reader.readAsText(blob);
    });
    const parsed = JSON.parse(blobText) as typeof multi;
    expect(parsed.sessions).toHaveLength(6);
    expect(parsed.sessions[5]?.session.title).toBe('Session 5');

    const failDetail = completeExportResponseDetailed({
      ok: false,
      filename: 'bad.json',
      error: 'Storage unavailable'
    });
    expect(failDetail).toEqual({ ok: false, error: 'Storage unavailable' });
  });
});
