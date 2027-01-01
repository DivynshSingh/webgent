import { canonicalizeUrl } from '../shared/browser.js';
import type {
  CompressedDomGraph,
  DomContentBlock,
  DomLink,
  DomNodeAttrs,
  DomNodeSummary,
  DomViewport
} from '../shared/types.js';
import {
  cleanAxText,
  computeAccessibleDescription,
  computeAccessibleName,
  computeAxRole,
  getAxChildElements,
  isInteractiveAxRole,
  isSemanticAxRole,
  parseExplicitAriaRole
} from './a11yTree.js';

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
  'title',
  'datalist'
]);

const PIXEL_SURFACE_TAGS = new Set(['canvas']);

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
  private vaultProtected = new WeakSet<Element>();
  private lastScanId = '';
  private lastContentBlocks: DomContentBlock[] = [];

  markVaultProtected(el: Element): void {
    this.vaultProtected.add(el);
  }

  isVaultProtected(el: Element): boolean {
    return this.vaultProtected.has(el);
  }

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
    const maxNodes = options.maxNodes ?? 180;
    const maxContentChars = options.maxContentChars ?? 4500;

    this.registry.clear();
    const scanId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    this.lastScanId = scanId;

    const nodes: DomNodeSummary[] = [];
    const links: DomLink[] = [];
    const contentBlocks: DomContentBlock[] = [];
    const seenLinks = new Set<string>();
    const seenBlockTexts = new Set<string>();
    const traversalStats = { shadowRoots: 0, iframes: 0 };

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
      currentSection: string,
      inShadowDom: boolean,
      inIframe: boolean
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

      const explicitRole = parseExplicitAriaRole(el);
      const accName = computeAccessibleName(el, explicitRole);
      const roleInfo = computeAxRole(el, Boolean(accName.name));
      const role = roleInfo.role;

      // Skip decorative SVGs and <input type="hidden">
      if (tag === 'svg') {
        if (role === 'img' && accName.name && nodes.length < maxNodes) {
          const id = nextId++;
          this.registry.set(id, el);
          const interactive = isElementCustomInteractive(el);
          if (interactive) interactiveCount += 1;
          const attrs: DomNodeAttrs = {};
          if (inShadowDom) attrs.inShadowDom = true;
          if (inIframe) attrs.inIframe = true;
          const svgNode: DomNodeSummary = {
            id,
            parentId: keptParentId,
            tag: 'svg',
            role: 'img',
            text: truncateText(accName.name, 90),
            interactive,
            visible: true,
            depth
          };
          if (Object.keys(attrs).length > 0) svgNode.attrs = attrs;
          nodes.push(svgNode);
        }
        return;
      }

      if (tag === 'input' && role === 'none') {
        return;
      }

      let updatedSection = currentSection;
      if (role === 'heading' && accName.name) {
        updatedSection = truncateText(accName.name, 70);
      } else if (role === 'navigation') {
        updatedSection = accName.name || 'Navigation';
      } else if (role === 'main') {
        updatedSection = 'Main';
      } else if (role === 'banner') {
        updatedSection = 'Header';
      } else if (role === 'contentinfo') {
        updatedSection = 'Footer';
      } else if (role === 'region' && accName.name) {
        updatedSection = truncateText(accName.name, 70);
      }

      const directText = getDirectTextOnly(el);
      const interactive =
        isInteractiveAxRole(role) || isElementCustomInteractive(el);

      const isTextLeafElement =
        directText.length > 0 &&
        (role === 'paragraph' ||
          role === 'listitem' ||
          role === 'blockquote' ||
          role === 'code' ||
          role === 'cell' ||
          role === 'columnheader' ||
          role === 'rowheader' ||
          role === 'definition' ||
          role === 'term' ||
          role === 'caption' ||
          role === 'generic' ||
          tag === 'label');

      const shouldKeep =
        !roleInfo.presentationSuppressed &&
        (interactive ||
          isSemanticAxRole(role) ||
          isTextLeafElement ||
          (tag === 'iframe' && Boolean(accName.name)));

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

          const attrs = extractAxAttrs(el, tag, role, roleInfo.level, accName.usedTitleAsName, {
            inShadowDom,
            inIframe,
            vaultProtected: this.isVaultProtected(el)
          });

          const displayLabel = accName.name || directText;
          const summaryNode: DomNodeSummary = {
            id: assignedId,
            parentId: keptParentId,
            tag,
            role,
            text: truncateText(displayLabel, interactive ? 90 : 140),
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

          if (role === 'link' && attrs?.href) {
            const linkKey = `${attrs.href}|${summaryNode.text}`;
            if (!seenLinks.has(linkKey) && links.length < 80) {
              seenLinks.add(linkKey);
              let sameOrigin = false;
              try {
                sameOrigin = new URL(attrs.href).origin === window.location.origin;
              } catch {
                sameOrigin = false;
              }
              const linkEntry: DomLink = {
                nodeId: assignedId,
                text: summaryNode.text || attrs.description || attrs.href,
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

      const prevShadowCount = traversalStats.shadowRoots;
      const prevIframeCount = traversalStats.iframes;
      const children = getAxChildElements(el, traversalStats);
      const childInShadow = inShadowDom || traversalStats.shadowRoots > prevShadowCount;
      const childInIframe = inIframe || traversalStats.iframes > prevIframeCount;

      for (const child of children) {
        walk(child, nextParentId, nextDepth, updatedSection, childInShadow, childInIframe);
      }
    };

    this.lastContentBlocks = [];
    if (rootEl) {
      walk(rootEl, null, 0, document.title || 'Page', false, false);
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
        truncated,
        shadowRootsTraversed: traversalStats.shadowRoots,
        iframesTraversed: traversalStats.iframes,
        axMode: 'wai-aria'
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
  if (el.hasAttribute('hidden') || el.hasAttribute('inert')) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;

  const isFileInput =
    el.tagName.toLowerCase() === 'input' &&
    ((el as HTMLInputElement).type || '').toLowerCase() === 'file';
  if (isFileInput && !(el as HTMLInputElement).disabled) {
    return true;
  }

  const view = el.ownerDocument?.defaultView ?? window;
  const style = view.getComputedStyle(el);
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

function isElementCustomInteractive(el: Element): boolean {
  if ((el as HTMLElement).isContentEditable || el.getAttribute('contenteditable') === 'true') {
    return true;
  }
  if (el.hasAttribute('onclick')) return true;
  const tabindex = el.getAttribute('tabindex');
  if (tabindex !== null && tabindex !== '-1' && !Number.isNaN(Number(tabindex))) {
    return el.hasAttribute('role') || el.tagName.toLowerCase() !== 'div';
  }
  return false;
}

function extractAxAttrs(
  el: Element,
  tag: string,
  role: string,
  level: number | undefined,
  usedTitleAsName: boolean,
  context: { inShadowDom: boolean; inIframe: boolean; vaultProtected: boolean }
): DomNodeAttrs | undefined {
  const attrs: DomNodeAttrs = {};

  if (typeof level === 'number') {
    attrs.level = level;
  }

  if (role === 'link' || tag === 'a' || tag === 'area') {
    const rawHref = el.getAttribute('href');
    if (rawHref && !rawHref.trim().toLowerCase().startsWith('javascript:')) {
      try {
        attrs.href = new URL(
          rawHref,
          el.ownerDocument?.baseURI || window.location.href
        ).toString();
      } catch {
        attrs.href = rawHref;
      }
    }
  }

  const nameAttr = el.getAttribute('name')?.trim();
  if (nameAttr) attrs.name = truncateText(nameAttr, 60);

  const placeholder = el.getAttribute('placeholder')?.trim();
  if (placeholder) attrs.placeholder = truncateText(placeholder, 80);

  const description = computeAccessibleDescription(el, usedTitleAsName);
  if (description) attrs.description = truncateText(description, 120);

  // ARIA states & properties
  const expanded = el.getAttribute('aria-expanded');
  if (expanded === 'true' || expanded === 'false') {
    attrs.expanded = expanded === 'true';
  } else if (tag === 'details') {
    attrs.expanded = Boolean((el as HTMLDetailsElement).open);
  } else if (tag === 'summary') {
    const details = el.closest('details');
    if (details) attrs.expanded = Boolean(details.open);
  }

  const pressed = el.getAttribute('aria-pressed');
  if (pressed === 'true') attrs.pressed = true;
  else if (pressed === 'false') attrs.pressed = false;
  else if (pressed === 'mixed') attrs.pressed = 'mixed';

  const selected = el.getAttribute('aria-selected');
  if (selected === 'true' || selected === 'false') {
    attrs.selected = selected === 'true';
  } else if (tag === 'option') {
    attrs.selected = Boolean((el as HTMLOptionElement).selected);
  }

  const ariaCurrent = el.getAttribute('aria-current')?.trim();
  if (ariaCurrent && ariaCurrent !== 'false') {
    attrs.current = ariaCurrent;
  }

  const ariaInvalid = el.getAttribute('aria-invalid')?.trim();
  if (ariaInvalid && ariaInvalid !== 'false') {
    attrs.invalid = true;
  }

  const ariaRequired = el.getAttribute('aria-required');
  if (ariaRequired === 'true' || el.hasAttribute('required')) {
    attrs.required = true;
  }

  const ariaReadonly = el.getAttribute('aria-readonly');
  if (ariaReadonly === 'true' || el.hasAttribute('readonly')) {
    attrs.readonly = true;
  }

  const ariaDisabled = el.getAttribute('aria-disabled');
  if (
    ariaDisabled === 'true' ||
    (el as HTMLButtonElement).disabled ||
    Boolean(el.closest('fieldset[disabled]'))
  ) {
    attrs.disabled = true;
  }

  const root = el.getRootNode();
  const activeEl =
    root && 'activeElement' in root
      ? (root as Document | ShadowRoot).activeElement
      : el.ownerDocument?.activeElement;
  if (activeEl === el) {
    attrs.focused = true;
  }

  // Checked / value state for native & custom ARIA controls
  const ariaChecked = el.getAttribute('aria-checked');
  if (ariaChecked === 'true') attrs.checked = true;
  else if (ariaChecked === 'false') attrs.checked = false;
  else if (ariaChecked === 'mixed') attrs.checked = 'mixed';

  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    const type =
      tag === 'input'
        ? ((el as HTMLInputElement).type || 'text').toLowerCase()
        : tag;
    if (tag === 'input') attrs.type = type;

    const autocomplete = (el.getAttribute('autocomplete') ?? '').toLowerCase().trim();
    const isSensitive =
      type === 'password' ||
      SENSITIVE_AUTOCOMPLETE.has(autocomplete) ||
      /password|passwd|secret|token/i.test(nameAttr ?? '');

    if (type === 'checkbox' || type === 'radio') {
      attrs.checked = Boolean((el as HTMLInputElement).checked);
    } else if (type === 'file') {
      const files = (el as HTMLInputElement).files;
      if (files && files.length > 0) {
        attrs.value = context.vaultProtected
          ? '[VAULT_FILLED]'
          : truncateText(files[0]!.name, 120);
      }
      attrs.editable = !attrs.disabled;
    } else if (tag === 'select') {
      const sel = el as HTMLSelectElement;
      const selectedOpt = sel.options?.[sel.selectedIndex];
      const val = selectedOpt?.text?.trim() || sel.value;
      if (context.vaultProtected) {
        attrs.value = '[VAULT_FILLED]';
      } else if (val) {
        attrs.value = truncateText(val, 120);
      }
      attrs.editable = !attrs.disabled;
    } else {
      const rawVal = (el as HTMLInputElement | HTMLTextAreaElement).value;
      if (context.vaultProtected) {
        attrs.value = '[VAULT_FILLED]';
      } else if (isSensitive) {
        if (rawVal) attrs.value = '[REDACTED]';
      } else if (rawVal) {
        attrs.value = truncateText(rawVal, 120);
      }
      attrs.editable =
        !attrs.disabled &&
        !attrs.readonly &&
        type !== 'hidden' &&
        type !== 'submit' &&
        type !== 'button' &&
        type !== 'reset';
    }
  } else if (
    (el as HTMLElement).isContentEditable ||
    el.getAttribute('contenteditable') === 'true'
  ) {
    attrs.editable = !attrs.disabled && !attrs.readonly;
    const textVal = cleanWhitespace(el.textContent ?? '');
    if (context.vaultProtected) {
      attrs.value = '[VAULT_FILLED]';
    } else if (textVal) {
      attrs.value = truncateText(textVal, 120);
    }
  }

  const valueText = el.getAttribute('aria-valuetext')?.trim();
  const valueNow = el.getAttribute('aria-valuenow')?.trim();
  if (valueText) {
    attrs.valueText = truncateText(valueText, 80);
  } else if (valueNow) {
    const min = el.getAttribute('aria-valuemin')?.trim();
    const max = el.getAttribute('aria-valuemax')?.trim();
    attrs.valueText =
      min !== undefined && max !== undefined
        ? `${valueNow} (${min}..${max})`
        : valueNow;
  }

  if (context.inShadowDom) attrs.inShadowDom = true;
  if (context.inIframe) attrs.inIframe = true;

  return Object.keys(attrs).length > 0 ? attrs : undefined;
}

function getDirectTextOnly(el: Element): string {
  let text = '';
  for (const child of el.childNodes) {
    if (child.nodeType === 3) {
      text += ` ${child.textContent ?? ''}`;
    }
  }
  const direct = cleanAxText(text);
  if (direct) return direct;

  if (el.children.length === 0 && !el.shadowRoot) {
    return cleanAxText(el.textContent ?? '');
  }
  return '';
}

function hasBlockChildren(el: Element): boolean {
  for (const child of el.children) {
    const t = child.tagName.toLowerCase();
    if (TEXT_BLOCK_TAGS.has(t) || t === 'div' || t === 'section' || t === 'article') {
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
  const tag = live.tagName.toLowerCase();
  if (tag === 'input' && cloned.tagName.toLowerCase() === 'input') {
    const liveInput = live as HTMLInputElement;
    const autocomplete = (live.getAttribute('autocomplete') ?? '').toLowerCase();
    const isSensitive =
      liveInput.type === 'password' ||
      SENSITIVE_AUTOCOMPLETE.has(autocomplete) ||
      /password|passwd|secret|token/i.test(liveInput.name || '');

    if (liveInput.type === 'checkbox' || liveInput.type === 'radio') {
      if (liveInput.checked) cloned.setAttribute('checked', '');
      else cloned.removeAttribute('checked');
    } else if (isSensitive) {
      if (liveInput.value) cloned.setAttribute('value', '[REDACTED]');
    } else if (liveInput.value) {
      cloned.setAttribute('value', liveInput.value);
    }
  } else if (tag === 'textarea' && cloned.tagName.toLowerCase() === 'textarea') {
    cloned.textContent = (live as HTMLTextAreaElement).value;
  }
}
