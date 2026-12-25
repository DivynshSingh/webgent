import type {
  CompressedDomGraph,
  ParserCapabilityDescriptor
} from '../../../shared/types.js';
import type { StateGraphStore } from '../../graph/stateGraphStore.js';
import type { TabManager } from '../../tabs/tabManager.js';

export type DocumentKind =
  | 'html'
  | 'xml'
  | 'json'
  | 'text'
  | 'pdf'
  | 'binary'
  | 'unknown';

export type ParserFormatHint = 'auto' | 'html' | 'xml';

export interface PageParseRequest {
  tabId: number;
  url: string;
  title?: string;
  format?: ParserFormatHint;
  maxNodes?: number;
  maxContentChars?: number;
  signal?: AbortSignal;
}

export interface PageParserDeps {
  tabManager: TabManager;
  store: StateGraphStore;
  resolveParser?: (kind: DocumentKind) => IPageParser | undefined;
}

export interface PageParseResult {
  ok: boolean;
  kind: DocumentKind;
  parserId: string;
  parserName: string;
  url: string;
  title: string;
  simplifiedOutput: string;
  domGraph?: CompressedDomGraph;
  unsupportedFileType?: string;
  error?: string;
}

/**
 * Segregated parser interface decoupling document-format extraction (HTML DOM,
 * XML/sitemap/RSS feeds, etc.) from agent tools and the Options capability panel.
 */
export interface IPageParser {
  readonly descriptor: ParserCapabilityDescriptor;
  canHandle(kind: DocumentKind, hint?: ParserFormatHint): boolean;
  parse(req: PageParseRequest, deps: PageParserDeps): Promise<PageParseResult>;
}
