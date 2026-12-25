import type { DocumentKind } from './types.js';

const XML_EXTS = new Set(['xml', 'rss', 'atom', 'rdf', 'xsd', 'xsl', 'sitemap']);
const HTML_EXTS = new Set([
  'html',
  'htm',
  'xhtml',
  'php',
  'asp',
  'aspx',
  'jsp',
  'cfm'
]);
const TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'log', 'yaml', 'yml']);
const JSON_EXTS = new Set(['json', 'jsonl']);
const PDF_EXTS = new Set(['pdf']);
const BINARY_OR_DATA_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'ico',
  'bmp',
  'mp4',
  'webm',
  'mov',
  'mp3',
  'wav',
  'ogg',
  'zip',
  'tar',
  'gz',
  '7z',
  'rar',
  'csv',
  'tsv',
  'xlsx',
  'xls',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'woff',
  'woff2',
  'ttf',
  'exe',
  'dmg',
  'wasm'
]);

export function detectDocumentKindFromUrl(url: string): {
  kind: DocumentKind;
  label: string;
} {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    const lastSeg = path.split('/').pop() ?? '';
    const dotIdx = lastSeg.lastIndexOf('.');
    const ext = dotIdx > 0 && dotIdx < lastSeg.length - 1 ? lastSeg.slice(dotIdx + 1) : '';

    if (ext) {
      if (XML_EXTS.has(ext)) return { kind: 'xml', label: `.${ext}` };
      if (PDF_EXTS.has(ext)) return { kind: 'pdf', label: '.pdf' };
      if (JSON_EXTS.has(ext)) return { kind: 'json', label: `.${ext}` };
      if (TEXT_EXTS.has(ext)) return { kind: 'text', label: `.${ext}` };
      if (BINARY_OR_DATA_EXTS.has(ext)) return { kind: 'binary', label: `.${ext}` };
      if (HTML_EXTS.has(ext)) return { kind: 'html', label: `.${ext}` };
    }

    if (/\/sitemap(?:[_-].*)?$/i.test(path) || /\/(?:rss|feed|atom)\/?$/i.test(path)) {
      return { kind: 'xml', label: 'feed/sitemap' };
    }
  } catch {
    // Ignore invalid URL parse and treat as html attempt
  }
  return { kind: 'html', label: 'html' };
}

export function detectDocumentKindFromContentType(contentType: string): {
  kind: DocumentKind;
  label: string;
} {
  const mime = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  if (!mime) return { kind: 'unknown', label: 'unknown' };
  if (
    mime.includes('xml') ||
    mime === 'application/rss+xml' ||
    mime === 'application/atom+xml'
  ) {
    return { kind: 'xml', label: mime };
  }
  if (mime === 'text/html' || mime === 'application/xhtml+xml') {
    return { kind: 'html', label: mime };
  }
  if (mime === 'application/pdf') {
    return { kind: 'pdf', label: mime };
  }
  if (mime === 'application/json' || mime.endsWith('+json')) {
    return { kind: 'json', label: mime };
  }
  if (mime.startsWith('text/plain') || mime === 'text/markdown') {
    return { kind: 'text', label: mime };
  }
  return { kind: 'binary', label: mime };
}

export async function probeRemoteContentType(
  url: string,
  signal?: AbortSignal
): Promise<{ contentType: string | null; status?: number }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const forwardAbort = () => controller.abort();
    signal?.addEventListener('abort', forwardAbort, { once: true });

    try {
      const init: RequestInit = { method: 'HEAD', signal: controller.signal };
      const res = await fetch(url, init);
      const contentType = res.headers?.get('content-type') ?? null;
      return { contentType, status: res.status };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forwardAbort);
    }
  } catch {
    return { contentType: null };
  }
}
