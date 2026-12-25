import { canonicalizeUrl } from '../../../shared/browser.js';
import { sanitizeUnpairedSurrogates } from '../../../shared/time.js';
import type {
  CompressedDomGraph,
  DomContentBlock,
  DomLink,
  DomNodeSummary
} from '../../../shared/types.js';
import type {
  DocumentKind,
  IPageParser,
  PageParseRequest,
  PageParseResult,
  PageParserDeps,
  ParserFormatHint
} from './types.js';

interface ParsedXmlNode {
  id: number;
  parentId: number | null;
  tag: string;
  attrs: Record<string, string>;
  text: string;
  depth: number;
}

const MAX_XML_NODES = 160;
const MAX_XML_TEXT_CHARS = 240;

/**
 * Concrete XML/Sitemap/RSS parser implementation of `IPageParser`.
 * Fetches and compresses `.xml` / `application/xml` documents into `#nodeId` trees
 * without injecting content scripts (preventing "Receiving end does not exist" crashes
 * on Chrome/Brave native XML viewers).
 */
export class XmlParser implements IPageParser {
  readonly descriptor = {
    id: 'parser:xml',
    name: 'XML / Sitemap Parser',
    supportedKinds: ['xml'],
    description:
      'Parses .xml, sitemap, and RSS/Atom feeds directly into structured links and node IDs.'
  };

  canHandle(kind: DocumentKind, hint: ParserFormatHint = 'auto'): boolean {
    return hint === 'xml' || kind === 'xml';
  }

  async parse(req: PageParseRequest, deps: PageParserDeps): Promise<PageParseResult> {
    try {
      const fetchInit: RequestInit = { method: 'GET' };
      if (req.signal) fetchInit.signal = req.signal;
      const res = await fetch(req.url, fetchInit);
      if (!res.ok) {
        const msg = `XML fetch failed (HTTP ${res.status}) for ${req.url}.`;
        return {
          ok: false,
          kind: 'xml',
          parserId: this.descriptor.id,
          parserName: this.descriptor.name,
          url: req.url,
          title: req.title || req.url,
          simplifiedOutput: msg,
          unsupportedFileType: `xml (HTTP ${res.status})`,
          error: msg
        };
      }

      const rawXml = await res.text();
      if (!rawXml.trim().startsWith('<')) {
        const msg = `Resource at ${req.url} is not valid XML content.`;
        return {
          ok: false,
          kind: 'xml',
          parserId: this.descriptor.id,
          parserName: this.descriptor.name,
          url: req.url,
          title: req.title || req.url,
          simplifiedOutput: msg,
          unsupportedFileType: 'non-xml payload',
          error: msg
        };
      }

      const { graph, formatted } = buildGraphFromXml(
        req.url,
        req.title,
        rawXml,
        req.maxNodes ?? MAX_XML_NODES
      );
      await deps.store.setTabDomSubgraph(req.tabId, graph).catch(() => undefined);

      return {
        ok: true,
        kind: 'xml',
        parserId: this.descriptor.id,
        parserName: this.descriptor.name,
        url: req.url,
        title: graph.title,
        simplifiedOutput: formatted,
        domGraph: graph
      };
    } catch (err) {
      const msg = `XML parsing blocked/failed for ${req.url}: ${
        err instanceof Error ? err.message : String(err)
      }`;
      return {
        ok: false,
        kind: 'xml',
        parserId: this.descriptor.id,
        parserName: this.descriptor.name,
        url: req.url,
        title: req.title || req.url,
        simplifiedOutput: msg,
        unsupportedFileType: 'xml (fetch error)',
        error: msg
      };
    }
  }
}

export function buildGraphFromXml(
  url: string,
  titleHint: string | undefined,
  rawXml: string,
  maxNodes = MAX_XML_NODES
): { graph: CompressedDomGraph; formatted: string } {
  const withoutDecl = rawXml
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const stack: ParsedXmlNode[] = [];
  const allNodes: ParsedXmlNode[] = [];
  let totalElementsScanned = 0;

  const tokenRe = /<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z0-9_:\-.]+)([^>]*)>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(withoutDecl)) !== null) {
    if (match[1] !== undefined) {
      // CDATA section
      const top = stack[stack.length - 1];
      if (top && top.text.length < MAX_XML_TEXT_CHARS) {
        top.text = appendTrimmed(top.text, match[1]);
      }
      continue;
    }

    if (match[5] !== undefined) {
      const textChunk = decodeXmlEntities(match[5]).replace(/\s+/g, ' ').trim();
      if (textChunk) {
        const top = stack[stack.length - 1];
        if (top && top.text.length < MAX_XML_TEXT_CHARS) {
          top.text = appendTrimmed(top.text, textChunk);
        }
      }
      continue;
    }

    const isClosing = match[2] === '/';
    const tag = (match[3] ?? '').toLowerCase();
    const rawAttrStr = match[4] ?? '';
    const selfClosing = rawAttrStr.trim().endsWith('/');

    if (isClosing) {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i]!.tag === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    totalElementsScanned += 1;
    if (allNodes.length < maxNodes) {
      const parent = stack[stack.length - 1] ?? null;
      const node: ParsedXmlNode = {
        id: allNodes.length + 1,
        parentId: parent ? parent.id : null,
        tag,
        attrs: parseXmlAttrs(rawAttrStr),
        text: '',
        depth: stack.length
      };
      allNodes.push(node);
      if (!selfClosing) {
        stack.push(node);
      }
    } else if (!selfClosing) {
      stack.push({
        id: -1,
        parentId: null,
        tag,
        attrs: {},
        text: '',
        depth: stack.length
      });
    }
  }

  const origin = (() => {
    try {
      return new URL(url).origin;
    } catch {
      return '';
    }
  })();

  const links: DomLink[] = [];
  const seenUrls = new Set<string>();
  const contentBlocks: DomContentBlock[] = [];
  const domNodes: DomNodeSummary[] = [];
  let titleFromXml = '';

  for (const n of allNodes) {
    const hrefCandidate =
      n.attrs.href ||
      (n.tag === 'loc' || n.tag === 'link' || n.tag === 'url'
        ? n.text
        : /^https?:\/\//i.test(n.text)
          ? n.text
          : '');

    const isHttpLink = /^https?:\/\//i.test(hrefCandidate);
    if (isHttpLink && !seenUrls.has(hrefCandidate)) {
      seenUrls.add(hrefCandidate);
      let sameOrigin = false;
      try {
        sameOrigin = new URL(hrefCandidate).origin === origin;
      } catch {
        sameOrigin = false;
      }
      links.push({
        nodeId: n.id,
        text: n.attrs.title || n.tag,
        href: hrefCandidate,
        sameOrigin,
        section: 'xml'
      });
    }

    if (n.tag === 'title' && n.text && !titleFromXml) {
      titleFromXml = n.text;
    }

    if (n.text) {
      contentBlocks.push({
        nodeId: n.id,
        tag: n.tag,
        section: 'xml',
        text: n.text
      });
    }

    const attrs = isHttpLink ? { href: hrefCandidate } : undefined;
    domNodes.push({
      id: n.id,
      parentId: n.parentId,
      tag: n.tag,
      role: 'xml-node',
      text: n.text,
      ...(attrs ? { attrs } : {}),
      interactive: isHttpLink,
      visible: true,
      depth: n.depth
    });
  }

  const resolvedTitle =
    titleFromXml || titleHint || `${url.split('/').pop() || 'document.xml'} (XML)`;
  const canonical = canonicalizeUrl(url);
  const truncated = totalElementsScanned > allNodes.length;

  const graph: CompressedDomGraph = {
    scanId: `xml-${Date.now()}`,
    url,
    canonicalUrl: canonical,
    title: resolvedTitle,
    capturedAt: Date.now(),
    viewport: {
      width: 0,
      height: 0,
      scrollX: 0,
      scrollY: 0,
      scrollWidth: 0,
      scrollHeight: 0,
      scrollProgressPct: 100
    },
    stats: {
      totalElementsScanned,
      keptNodes: domNodes.length,
      excludedCanvasCount: 0,
      interactiveCount: links.length,
      linkCount: links.length,
      truncated
    },
    nodes: domNodes,
    links,
    contentBlocks
  };

  const lines: string[] = [
    `PAGE: ${sanitizeUnpairedSurrogates(resolvedTitle)}`,
    `URL: ${url}`,
    `FORMAT: xml (parsed=${domNodes.length}/${totalElementsScanned} nodes, links=${links.length}${truncated ? ', truncated' : ''})`,
    'XML_TREE:'
  ];

  for (const node of domNodes) {
    const indent = '  '.repeat(Math.min(5, node.depth));
    const attrStr = node.attrs?.href ? ` {href="${node.attrs.href}"}` : '';
    const txtStr = node.text ? ` "${sanitizeUnpairedSurrogates(node.text)}"` : '';
    lines.push(`${indent}#${node.id} <${node.tag}>${txtStr}${attrStr}`);
  }

  return { graph, formatted: lines.join('\n') };
}

function appendTrimmed(existing: string, addition: string): string {
  const clean = decodeXmlEntities(addition).replace(/\s+/g, ' ').trim();
  if (!clean) return existing;
  const joined = existing ? `${existing} ${clean}` : clean;
  return sanitizeUnpairedSurrogates(joined).slice(0, MAX_XML_TEXT_CHARS);
}

function parseXmlAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z0-9_:\-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(raw)) !== null) {
    const val = decodeXmlEntities(m[2] ?? m[3] ?? '');
    if (m[1]) attrs[m[1].toLowerCase()] = val;
  }
  return attrs;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}
