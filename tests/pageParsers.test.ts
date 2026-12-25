import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    storage: {
      local: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => undefined)
      }
    }
  }
}));

import {
  detectDocumentKindFromUrl,
  PageParserRegistry
} from '../src/background/agent/parsers/parserRegistry.js';
import { StateGraphStore } from '../src/background/graph/stateGraphStore.js';
import type { TabManager } from '../src/background/tabs/tabManager.js';

describe('Polymorphic IPageParser Registry (HTML DOM + XML + unsupported pre-flight)', () => {
  const origFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it('detects document kinds cleanly from URL extensions and paths', () => {
    expect(detectDocumentKindFromUrl('https://www.wealthrank.in/sitemap.xml').kind).toBe('xml');
    expect(detectDocumentKindFromUrl('https://example.com/rss/feed.atom').kind).toBe('xml');
    expect(detectDocumentKindFromUrl('https://example.com/annual.pdf').kind).toBe('pdf');
    expect(detectDocumentKindFromUrl('https://example.com/photo.png').kind).toBe('binary');
    expect(detectDocumentKindFromUrl('https://www.wealthrank.in/country/india').kind).toBe('html');
  });

  it('parses .xml sitemaps via XmlParser without invoking DOM content-script injection', async () => {
    const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://www.wealthrank.in/country/india</loc><priority>0.9</priority></url>
  <url><loc>https://www.wealthrank.in/industries</loc><priority>0.8</priority></url>
</urlset>`;

    globalThis.fetch = vi.fn(
      async () => new Response(sitemapXml, { status: 200, headers: { 'Content-Type': 'application/xml' } })
    ) as unknown as typeof fetch;

    const scanMock = vi.fn();
    const fakeTabManager = { scanTabDomWithArtifacts: scanMock } as unknown as TabManager;
    const store = new StateGraphStore();
    const registry = new PageParserRegistry();

    const result = await registry.parsePage(
      { tabId: 42, url: 'https://www.wealthrank.in/sitemap.xml' },
      { tabManager: fakeTabManager, store }
    );

    expect(scanMock).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.kind).toBe('xml');
    expect(result.parserId).toBe('parser:xml');
    expect(result.simplifiedOutput).toContain('FORMAT: xml');
    expect(result.simplifiedOutput).toContain('https://www.wealthrank.in/industries');
    expect(result.domGraph?.links.map((l) => l.href)).toEqual([
      'https://www.wealthrank.in/country/india',
      'https://www.wealthrank.in/industries'
    ]);
  });

  it('falls back via HEAD Content-Type to XmlParser when an extensionless URL cannot be scripted', async () => {
    const rssXml = `<rss><channel><title>Eng Feed</title><item><link>https://acme.dev/post-1</link></item></channel></rss>`;
    globalThis.fetch = vi.fn(async (_url, init) => {
      if ((init?.method ?? 'GET') === 'HEAD') {
        return new Response(null, { status: 200, headers: { 'Content-Type': 'application/rss+xml' } });
      }
      return new Response(rssXml, { status: 200, headers: { 'Content-Type': 'application/xml' } });
    }) as unknown as typeof fetch;

    const fakeTabManager = {
      scanTabDomWithArtifacts: vi.fn(async () => {
        throw new Error(
          'Tab #9 (https://acme.dev/custom-feed) could not be scripted (Could not establish connection. Receiving end does not exist.).'
        );
      })
    } as unknown as TabManager;

    const store = new StateGraphStore();
    const registry = new PageParserRegistry();

    const result = await registry.parsePage(
      { tabId: 9, url: 'https://acme.dev/custom-feed' },
      { tabManager: fakeTabManager, store }
    );

    expect(result.ok).toBe(true);
    expect(result.kind).toBe('xml');
    expect(result.simplifiedOutput).toContain('Eng Feed');
    expect(result.domGraph?.links[0]?.href).toBe('https://acme.dev/post-1');
  });

  it('rejects unsupported .pdf/.binary files upfront without crashing or scripting', async () => {
    const scanMock = vi.fn();
    const fakeTabManager = { scanTabDomWithArtifacts: scanMock } as unknown as TabManager;
    const store = new StateGraphStore();
    const registry = new PageParserRegistry();

    const result = await registry.parsePage(
      { tabId: 12, url: 'https://example.com/financials.pdf' },
      { tabManager: fakeTabManager, store }
    );

    expect(scanMock).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    expect(result.kind).toBe('pdf');
    expect(result.unsupportedFileType).toBe('.pdf');
    expect(result.simplifiedOutput).toContain('suggest_tool');
    expect(result.simplifiedOutput).toContain('pdf_parser');
  });
});
