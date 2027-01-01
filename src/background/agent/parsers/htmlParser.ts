import { formatCompressedDomForLLM } from './domFormatter.js';
import {
  detectDocumentKindFromContentType,
  probeRemoteContentType
} from './fileTypeDetector.js';
import type {
  DocumentKind,
  IPageParser,
  PageParseRequest,
  PageParseResult,
  PageParserDeps,
  ParserFormatHint
} from './types.js';

/**
 * Concrete WAI-ARIA Accessibility Tree parser implementation of `IPageParser`.
 * Scans live browser tabs via the injected content script (computing ARIA roles,
 * AccName 1.2 names/descriptions, states, Shadow DOM & same-origin iframe subtrees)
 * while automatically detecting extensionless XML/PDF/binary responses.
 */
export class HtmlDomParser implements IPageParser {
  readonly descriptor = {
    id: 'parser:html-dom',
    name: 'Accessibility Tree Parser',
    supportedKinds: ['html', 'text'],
    description:
      'Extracts WAI-ARIA accessibility tree (roles, accessible names, states, Shadow DOM & same-origin iframes) with #nodeIds, text blocks, and links (excluding <canvas>).'
  };

  canHandle(kind: DocumentKind, hint: ParserFormatHint = 'auto'): boolean {
    return hint === 'html' || kind === 'html' || kind === 'text';
  }

  async parse(req: PageParseRequest, deps: PageParserDeps): Promise<PageParseResult> {
    try {
      const scanOpts: { maxNodes?: number; maxContentChars?: number; includeHtml: boolean } = {
        includeHtml: false
      };
      if (req.maxNodes !== undefined) scanOpts.maxNodes = req.maxNodes;
      if (req.maxContentChars !== undefined) scanOpts.maxContentChars = req.maxContentChars;

      const { graph } = await deps.tabManager.scanTabDomWithArtifacts(req.tabId, scanOpts);
      const formatted = formatCompressedDomForLLM(graph);

      return {
        ok: true,
        kind: 'html',
        parserId: this.descriptor.id,
        parserName: this.descriptor.name,
        url: graph.url || req.url,
        title: graph.title || req.title || req.url,
        simplifiedOutput: formatted,
        domGraph: graph
      };
    } catch (err) {
      const rawErr = err instanceof Error ? err.message : String(err);

      // Extensionless URLs (e.g. /sitemap or /report) may serve XML, PDF, or binary
      // natively inside Chrome/Brave without allowing content-script injection.
      if (/could not be scripted|Receiving end does not exist/i.test(rawErr) && req.url) {
        const probe = await probeRemoteContentType(req.url, req.signal);
        if (probe.contentType) {
          const detected = detectDocumentKindFromContentType(probe.contentType);
          if (detected.kind === 'xml' && deps.resolveParser) {
            const xmlParser = deps.resolveParser('xml');
            if (xmlParser) {
              return xmlParser.parse(req, deps);
            }
          }
          if (detected.kind !== 'html' && detected.kind !== 'unknown') {
            const unsupportedMsg = `Unsupported file type (${detected.label}) at ${req.url}. Suggest a '${detected.kind}_parser' tool via suggest_tool and continue with remaining pages.`;
            return {
              ok: false,
              kind: detected.kind,
              parserId: this.descriptor.id,
              parserName: this.descriptor.name,
              url: req.url,
              title: req.title || req.url,
              simplifiedOutput: unsupportedMsg,
              unsupportedFileType: detected.label,
              error: unsupportedMsg
            };
          }
        }
      }

      return {
        ok: false,
        kind: 'html',
        parserId: this.descriptor.id,
        parserName: this.descriptor.name,
        url: req.url,
        title: req.title || req.url,
        simplifiedOutput: rawErr,
        error: rawErr
      };
    }
  }
}
