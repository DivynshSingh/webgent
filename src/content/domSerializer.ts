import { canonicalizeUrl } from '../shared/browser.js';
import type {
  CompressedDomGraph,
  DomContentBlock,
  DomLink,
  DomNodeAttrs,
  DomNodeSummary,
  DomViewport
} from '../shared/types.js';

export const WEBGENT_ROOT_ATTR = 'data-webgent-root';

const SKIP_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'meta',
  'link',
  'head',
  'base',
  'title'
]);

const PIXEL_SURFACE_TAGS = new Set(['canvas']);

const SEMANTIC_LANDMARK_TAGS = new Set([
  'main',
  'article',
  'nav',
  'header',
  'footer',
  'aside',
  'form',
  'dialog',
  'table',
  'ul',
  'ol',
  'blockquote',
  'pre'
]);

const SEMANTIC_ARIA_ROLES = new Set([
  'main',
  'navigation',
  'banner',
  'contentinfo',
  'complementary',
  'form',
  'dialog',
  'table',
  'list',
  'article',
  'search'
]);

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const TEXT_BLOCK_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'li',
  'blockquote',
  'pre',
  'td',
  'th',
  'dt',
  'dd',
  'figcaption',
  'summary'
]);

const INTERACTIVE_TAGS = new Set([
  'a',
  'button',
  'input',
  'textarea',
  'select',
  'option',
  'details',
  'summary'
]);

const SENSITIVE_AUTOCOMPLETE = new Set([
  'cc-name',
  'cc-number',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year',
  'cc-csc',
  'current-password',
  'new-password'
]);

export interface SerializeOptions {
  maxNodes?: number;
  maxContentChars?: number;
  includeHtml?: boolean;
}

export class DomSession {
  private registry = new Map<number, Element>();
  private lastScanId = '';
  private lastContentBlocks: DomContentBlock[] = [];

  getElement(nodeId: number): Element | null {
    const el = this.registry.get(nodeId);
    if (!el || !el.isConnected) return null;
    if (el.tagName.toLowerCase() === 'canvas') return null;
    if (el.closest(`[${WEBGENT_ROOT_ATTR}]`)) return null;
    return el;
  }

  getScanId(): string {
    return this.lastScanId;
  }

  getContentBlocks(offset = 0, limit = 30): {
    totalBlocks: number;
    blocks: DomContentBlock[];
  } {
    const safeOffset = Math.max(0, offset);
    const safeLimit = Math.max(1, Math.min(100, limit));
    return {
      totalBlocks: this.lastContentBlocks.length,
      blocks: this.lastContentBlocks.slice(safeOffset, safeOffset + safeLimit)
    };
  }

  getViewport(): DomViewport {
    const docEl = document.documentElement;
    const body = document.body;
    const width = window.innerWidth || docEl?.clientWidth || 0;
    const height = window.innerHeight || docEl?.clientHeight || 0;
    const scrollX = Math.round(window.scrollX || docEl?.scrollLeft || 0);
    const scrollY = Math.round(window.scrollY || docEl?.scrollTop || 0);
    const scrollWidth = Math.max(docEl?.scrollWidth ?? 0, body?.scrollWidth ?? 0, width);
    const scrollHeight = Math.max(docEl?.scrollHeight ?? 0, body?.scrollHeight ?? 0, height);
    const maxScroll = Math.max(1, scrollHeight - height);
    const scrollProgressPct =
      scrollHeight <= height
        ? 100
        : Math.min(100, Math.max(0, Math.round((scrollY / maxScroll) * 100)));

    return {
      width,
      height,
      scrollX,
      scrollY,
      scrollWidth,
      scrollHeight,
      scrollProgressPct
    };
  }

  scan(options: SerializeOptions = {}): CompressedDomGraph {
    const maxNodes = options.maxNodes ?? 150;
    const maxContentChars = options.maxContentChars ?? 4000;

    this.registry.clear();
    const scanId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    this.lastScanId = scanId;

    const nodes: DomNodeSummary[] = [];
    const links: DomLink[] = [];
    const contentBlocks: DomContentBlock[] = [];
    const seenLinks = new Set<string>();
    const seenBlockTexts = new Set<string>();

    let nextId = 1;
    let totalElementsScanned = 0;
    let excludedCanvasCount = 0;
    let interactiveCount = 0;
    let truncated = false;
    let totalContentChars = 0;

    const rootEl = document.body ?? document.documentElement;
    const hasLayout = detectLayoutEngine();

    const walk = (
      el: Element,
      keptParentId: number | null,
      depth: number,
      currentSection: string
    ): void => {
      if (el.hasAttribute(WEBGENT_ROOT_ATTR)) return;

      const tag = el.tagName.toLowerCase();
      if (SKIP_TAGS.has(tag)) return;

      if (PIXEL_SURFACE_TAGS.has(tag)) {
        excludedCanvasCount += 1;
        return;
      }

      totalElementsScanned += 1;

      const visible = isElementVisible(el, hasLayout);
      if (!visible) return;

      // Skip deep SVG vector paths; keep only if the SVG itself is interactive/labeled.
      if (tag === 'svg') {
        const label =
          el.getAttribute('aria-label')?.trim() ??
          el.getAttribute('title')?.trim() ??
          '';
        const role = el.getAttribute('role')?.toLowerCase() ?? '';
        const interactive = role === 'button' || role === 'link' || el.hasAttribute('tabindex');
        if (interactive && label && nodes.length < maxNodes) {
          const id = nextId++;
          this.registry.set(id, el);
          interactiveCount += 1;
          nodes.push({
            id,
            parentId: keptParentId,
            tag: 'svg',
            role: role || 'img',
            text: truncateText(label, 80),
            attrs: { ariaLabel: truncateText(label, 60) },
            interactive: true,
            visible: true,
            depth
          });
        }
        return;
      }

      const interactive = isInteractiveElement(el, tag);
      const explicitRole = el.getAttribute('role')?.toLowerCase() ?? '';
      const isLandmark =
        SEMANTIC_LANDMARK_TAGS.has(tag) || SEMANTIC_ARIA_ROLES.has(explicitRole);
      const isHeading = HEADING_TAGS.has(tag);
      const directText = getDirectOrCompactText(el, tag);

      let updatedSection = currentSection;
      if (isHeading && directText) {
        updatedSection = truncateText(directText, 70);
      } else if (tag === 'nav') {
        updatedSection = el.getAttribute('aria-label')?.trim() || 'Navigation';
      } else if (tag === 'main') {
        updatedSection = 'Main';
      } else if (tag === 'header') {
        updatedSection = 'Header';
      } else if (tag === 'footer') {
        updatedSection = 'Footer';
      }

      // Decide first whether this node earns a slot in the simplified DOM tree
      const shouldKeep =
        interactive ||
        isHeading ||
        isLandmark ||
        (directText.length > 0 &&
          (tag === 'p' ||
            tag === 'li' ||
            tag === 'label' ||
            tag === 'span' ||
            tag === 'div' ||
            tag === 'td' ||
            tag === 'th' ||
            tag === 'dt' ||
            tag === 'dd'));

      let assignedId: number | null = null;
      let nextParentId = keptParentId;
      let nextDepth = depth;

      if (shouldKeep) {
        if (nodes.length >= maxNodes) {
          truncated = true;
        } else {
          assignedId = nextId++;
          this.registry.set(assignedId, el);
          if (interactive) interactiveCount += 1;

          const attrs = extractAttrs(el, tag);
          const role = explicitRole || inferRole(tag, attrs);
          const summaryNode: DomNodeSummary = {
            id: assignedId,
            parentId: keptParentId,
            tag,
            role,
            text: truncateText(directText, interactive ? 80 : 120),
            interactive,
            visible: true,
            depth
          };
          if (attrs && Object.keys(attrs).length > 0) {
            summaryNode.attrs = attrs;
          }
          nodes.push(summaryNode);
          nextParentId = assignedId;
          nextDepth = depth + 1;

          if (tag === 'a' && attrs?.href) {
            const linkKey = `${attrs.href}|${summaryNode.text}`;
            if (!seenLinks.has(linkKey) && links.length < 60) {
              seenLinks.add(linkKey);
              let sameOrigin = false;
              try {
                sameOrigin = new URL(attrs.href).origin === window.location.origin;
              } catch {
                sameOrigin = false;
              }
              const linkEntry: DomLink = {
                nodeId: assignedId,
                text: summaryNode.text || attrs.ariaLabel || attrs.href,
                href: attrs.href,
                sameOrigin
              };
              if (updatedSection) {
                linkEntry.section = updatedSection;
              }
              links.push(linkEntry);
            }
          }
        }
      }

      // Extract clean readable blocks (reusing assignedId when element is also in nodes)
      if (
        TEXT_BLOCK_TAGS.has(tag) ||
        (tag === 'div' && directText.length >= 40 && !hasBlockChildren(el))
      ) {
        const blockText = cleanWhitespace(el.textContent ?? '');
        if (
          blockText.length >= 2 &&
          !seenBlockTexts.has(blockText) &&
          !isInsideNavOnlyNoise(el, blockText)
        ) {
          seenBlockTexts.add(blockText);
          const blockId = assignedId ?? nextId++;
          if (assignedId === null) {
            this.registry.set(blockId, el);
          }
          const clampedBlock = truncateText(blockText, 400);
          const fullBlock: DomContentBlock = {
            nodeId: blockId,
            tag,
            section: updatedSection || 'Page',
            text: clampedBlock
          };
          this.lastContentBlocks.push(fullBlock);
          if (totalContentChars < maxContentChars) {
            contentBlocks.push(fullBlock);
            totalContentChars += clampedBlock.length;
          }
        }
      }

      for (const child of el.children) {
        walk(child, nextParentId, nextDepth, updatedSection);
      }
    };

    this.lastContentBlocks = [];
    if (rootEl) {
      walk(rootEl, null, 0, document.title || 'Page');
    }

    const url = window.location.href;
    return {
      scanId,
      url,
      canonicalUrl: canonicalizeUrl(url),
      title: document.title || '',
      capturedAt: Date.now(),
      viewport: this.getViewport(),
      stats: {
        totalElementsScanned,
        keptNodes: nodes.length,
        excludedCanvasCount,
        interactiveCount,
        linkCount: links.length,
        truncated
      },
      nodes,
      links,
      contentBlocks
    };
  }
}

function detectLayoutEngine(): boolean {
  const body = document.body;
  if (!body || typeof body.getBoundingClientRect !== 'function') return false;
  const rect = body.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0 || body.getClientRects().length > 0;
}

function isElementVisible(el: Element, hasLayout: boolean): boolean {
  if (el.hasAttribute('hidden')) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;

  const style = window.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.opacity === '0'
  ) {
    return false;
  }

  if (hasLayout && style.display !== 'contents') {
    const rects = el.getClientRects();
    if (rects.length === 0) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
    }
  }

  return true;
}

function isInteractiveElement(el: Element, tag: string): boolean {
  if (INTERACTIVE_TAGS.has(tag)) {
    if (tag === 'a') return el.hasAttribute('href');
    return true;
  }
  const role = el.getAttribute('role')?.toLowerCase() ?? '';
  if (
    role === 'button' ||
    role === 'link' ||
    role === 'textbox' ||
    role === 'checkbox' ||
    role === 'radio' ||
    role === 'switch' ||
    role === 'tab' ||
    role === 'menuitem' ||
    role === 'combobox' ||
    role === 'searchbox'
  ) {
    return true;
  }
  if (el.getAttribute('contenteditable') === 'true' || (el as HTMLElement).isContentEditable) {
    return true;
  }
  const tabindex = el.getAttribute('tabindex');
  if (tabindex !== null && tabindex !== '-1') return true;
  if (el.hasAttribute('onclick')) return true;
  return false;
}

function inferRole(tag: string, attrs?: DomNodeAttrs): string {
  if (attrs?.editable) return 'textbox';
  if (tag === 'a') return 'link';
  if (tag === 'input') return attrs?.type ? `input:${attrs.type}` : 'input';
  if (HEADING_TAGS.has(tag)) return 'heading';
  return tag;
}

function extractAttrs(el: Element, tag: string): DomNodeAttrs | undefined {
  const attrs: DomNodeAttrs = {};

  if (tag === 'a') {
    const rawHref = el.getAttribute('href');
    if (rawHref && !rawHref.trim().toLowerCase().startsWith('javascript:')) {
      try {
        attrs.href = new URL(rawHref, window.location.href).toString();
      } catch {
        attrs.href = rawHref;
      }
    }
  }

  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) attrs.ariaLabel = truncateText(ariaLabel, 100);

  const name = el.getAttribute('name')?.trim();
  if (name) attrs.name = truncateText(name, 60);

  const placeholder = el.getAttribute('placeholder')?.trim();
  if (placeholder) attrs.placeholder = truncateText(placeholder, 80);

  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    const input = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    const type = tag === 'input' ? ((input as HTMLInputElement).type || 'text').toLowerCase() : tag;
    if (tag === 'input') attrs.type = type;

    if ((input as HTMLInputElement).disabled) attrs.disabled = true;

    const autocomplete = (el.getAttribute('autocomplete') ?? '').toLowerCase().trim();
    const isSensitive =
      type === 'password' ||
      SENSITIVE_AUTOCOMPLETE.has(autocomplete) ||
      /password|passwd|secret|token/i.test(name ?? '');

    if (type === 'checkbox' || type === 'radio') {
      attrs.checked = Boolean((input as HTMLInputElement).checked);
    } else if (isSensitive) {
      if (input.value) attrs.value = '[REDACTED]';
    } else if (input.value) {
      attrs.value = truncateText(input.value, 120);
    }
    attrs.editable = !attrs.disabled && type !== 'hidden' && type !== 'submit' && type !== 'button';
  } else if (
    el.getAttribute('contenteditable') === 'true' ||
    (el as HTMLElement).isContentEditable
  ) {
    attrs.editable = true;
  }

  return Object.keys(attrs).length > 0 ? attrs : undefined;
}

function getDirectOrCompactText(el: Element, tag: string): string {
  if (HEADING_TAGS.has(tag) || tag === 'button' || tag === 'a' || tag === 'label' || tag === 'summary') {
    const label = cleanWhitespace(el.textContent ?? '');
    if (label) return label;
    return cleanWhitespace(
      el.getAttribute('aria-label') ?? el.getAttribute('title') ?? ''
    );
  }

  let text = '';
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += ` ${child.textContent ?? ''}`;
    }
  }
  const direct = cleanWhitespace(text);
  if (direct) return direct;

  if (el.children.length === 0) {
    return cleanWhitespace(el.textContent ?? '');
  }
  return '';
}

function hasBlockChildren(el: Element): boolean {
  for (const child of el.children) {
    const t = child.tagName.toLowerCase();
    if (TEXT_BLOCK_TAGS.has(t) || SEMANTIC_LANDMARK_TAGS.has(t) || t === 'div') {
      return true;
    }
  }
  return false;
}

function isInsideNavOnlyNoise(el: Element, text: string): boolean {
  return Boolean(el.closest('nav')) && text.length < 35;
}

export function cleanWhitespace(str: string): string {
  return str.replace(/\s+/g, ' ').trim();
}

export function truncateText(str: string, maxLen: number): string {
  if (str.length <= maxLen) return str;
  return `${str.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function describeElementSelector(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const classes =
    typeof el.className === 'string' && el.className.trim()
      ? `.${el.className.trim().split(/\s+/).slice(0, 3).join('.')}`
      : '';
  return `${tag}${id}${classes}`;
}

export function captureSanitizedHtml(el: Element, maxChars = 64_000): string {
  const clone = el.cloneNode(true) as Element;

  if (clone.hasAttribute(WEBGENT_ROOT_ATTR)) {
    return '';
  }
  clone.querySelectorAll(`[${WEBGENT_ROOT_ATTR}]`).forEach((node) => node.remove());
  clone.querySelectorAll('script').forEach((script) => {
    script.textContent = '';
  });

  // Sync live input values cleanly onto cloned HTML while redacting sensitive values
  const liveInputs = el.querySelectorAll('input, textarea, select');
  const clonedInputs = clone.querySelectorAll('input, textarea, select');
  for (let i = 0; i < liveInputs.length && i < clonedInputs.length; i += 1) {
    syncInputStateToClone(liveInputs[i]!, clonedInputs[i]!);
  }
  syncInputStateToClone(el, clone);

  const html = clone.outerHTML;
  if (html.length <= maxChars) return html;
  return `${html.slice(0, maxChars)}\n<!-- truncated (${html.length} chars total) -->`;
}

function syncInputStateToClone(live: Element, cloned: Element): void {
  if (live instanceof HTMLInputElement && cloned instanceof HTMLInputElement) {
    const autocomplete = (live.getAttribute('autocomplete') ?? '').toLowerCase();
    const isSensitive =
      live.type === 'password' ||
      SENSITIVE_AUTOCOMPLETE.has(autocomplete) ||
      /password|passwd|secret|token/i.test(live.name || '');

    if (live.type === 'checkbox' || live.type === 'radio') {
      if (live.checked) cloned.setAttribute('checked', '');
      else cloned.removeAttribute('checked');
    } else if (isSensitive) {
      if (live.value) cloned.setAttribute('value', '[REDACTED]');
    } else if (live.value) {
      cloned.setAttribute('value', live.value);
    }
  } else if (live instanceof HTMLTextAreaElement && cloned instanceof HTMLTextAreaElement) {
    cloned.textContent = live.value;
  }
}
