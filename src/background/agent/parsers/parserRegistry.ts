import type { ParserCapabilityDescriptor } from '../../../shared/types.js';
import { detectDocumentKindFromUrl } from './fileTypeDetector.js';
import { HtmlDomParser } from './htmlParser.js';
import type {
  DocumentKind,
  IPageParser,
  PageParseRequest,
  PageParseResult,
  PageParserDeps
} from './types.js';
import { XmlParser } from './xmlParser.js';

export type {
  DocumentKind,
  IPageParser,
  PageParseRequest,
  PageParseResult,
  PageParserDeps,
  ParserFormatHint
} from './types.js';
export { detectDocumentKindFromUrl } from './fileTypeDetector.js';
export { formatCompressedDomForLLM } from './domFormatter.js';

/**
 * Polymorphic facade dispatching document parsing requests across registered
 * `IPageParser` implementations and gracefully reporting unsupported file types
 * before content-script injection can crash.
 */
export class PageParserRegistry {
  private readonly parsers: IPageParser[];

  constructor(parsers?: IPageParser[]) {
    this.parsers = parsers ?? [new XmlParser(), new HtmlDomParser()];
  }

  getCapabilities(): ParserCapabilityDescriptor[] {
    return this.parsers.map((p) => p.descriptor);
  }

  resolve(kind: DocumentKind, formatHint: PageParseRequest['format'] = 'auto'): IPageParser | undefined {
    if (formatHint && formatHint !== 'auto') {
      const forced = this.parsers.find((p) => p.canHandle(kind, formatHint));
      if (forced) return forced;
    }
    return this.parsers.find((p) => p.canHandle(kind, 'auto'));
  }

  async parsePage(
    req: PageParseRequest,
    deps: Omit<PageParserDeps, 'resolveParser'>
  ): Promise<PageParseResult> {
    const detected = detectDocumentKindFromUrl(req.url);
    const effectiveHint = req.format ?? 'auto';
    const effectiveKind =
      effectiveHint === 'xml' ? 'xml' : effectiveHint === 'html' ? 'html' : detected.kind;

    const parser = this.resolve(effectiveKind, effectiveHint);
    if (!parser) {
      const suggestionHint =
        effectiveKind === 'pdf'
          ? 'pdf_parser'
          : effectiveKind === 'json'
            ? 'json_parser'
            : `${effectiveKind}_parser`;
      const msg = `Unsupported file type (${detected.label}) at ${req.url}. Do not retry script injection on this file; call suggest_tool with "${suggestionHint}" if a parser is needed and continue or summarize remaining sources.`;
      return {
        ok: false,
        kind: effectiveKind,
        parserId: 'parser:unsupported',
        parserName: 'Pre-flight Type Guard',
        url: req.url,
        title: req.title || req.url,
        simplifiedOutput: msg,
        unsupportedFileType: detected.label,
        error: msg
      };
    }

    return parser.parse(req, {
      ...deps,
      resolveParser: (kind) => this.resolve(kind)
    });
  }
}

export const defaultParserRegistry = new PageParserRegistry();
