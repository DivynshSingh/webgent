import { WEBGENT_ROOT_ATTR } from './domSerializer.js';

const VALID_ARIA_ROLES = new Set([
  'alert',
  'alertdialog',
  'application',
  'article',
  'banner',
  'blockquote',
  'button',
  'caption',
  'cell',
  'checkbox',
  'code',
  'columnheader',
  'combobox',
  'complementary',
  'contentinfo',
  'definition',
  'deletion',
  'dialog',
  'directory',
  'document',
  'emphasis',
  'feed',
  'figure',
  'form',
  'generic',
  'grid',
  'gridcell',
  'group',
  'heading',
  'img',
  'insertion',
  'link',
  'list',
  'listbox',
  'listitem',
  'log',
  'main',
  'marquee',
  'math',
  'menu',
  'menubar',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'meter',
  'navigation',
  'none',
  'note',
  'option',
  'paragraph',
  'presentation',
  'progressbar',
  'radio',
  'radiogroup',
  'region',
  'row',
  'rowgroup',
  'rowheader',
  'scrollbar',
  'search',
  'searchbox',
  'separator',
  'slider',
  'spinbutton',
  'status',
  'strong',
  'subscript',
  'superscript',
  'switch',
  'tab',
  'table',
  'tablist',
  'tabpanel',
  'term',
  'textbox',
  'time',
  'timer',
  'toolbar',
  'tooltip',
  'tree',
  'treegrid',
  'treeitem'
]);

const INTERACTIVE_AX_ROLES = new Set([
  'button',
  'checkbox',
  'combobox',
  'gridcell',
  'link',
  'listbox',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'scrollbar',
  'searchbox',
  'slider',
  'spinbutton',
  'switch',
  'tab',
  'textbox',
  'treeitem'
]);

const LANDMARK_OR_STRUCTURE_AX_ROLES = new Set([
  'alert',
  'alertdialog',
  'application',
  'article',
  'banner',
  'blockquote',
  'caption',
  'cell',
  'columnheader',
  'complementary',
  'contentinfo',
  'definition',
  'dialog',
  'feed',
  'figure',
  'form',
  'grid',
  'group',
  'heading',
  'img',
  'list',
  'listitem',
  'log',
  'main',
  'math',
  'menu',
  'menubar',
  'meter',
  'navigation',
  'note',
  'progressbar',
  'radiogroup',
  'region',
  'row',
  'rowheader',
  'search',
  'separator',
  'status',
  'table',
  'tablist',
  'tabpanel',
  'term',
  'timer',
  'toolbar',
  'tooltip',
  'tree',
  'treegrid'
]);

const NAME_FROM_CONTENT_ROLES = new Set([
  'button',
  'cell',
  'checkbox',
  'columnheader',
  'gridcell',
  'heading',
  'link',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'radio',
  'rowheader',
  'switch',
  'tab',
  'tooltip',
  'treeitem'
]);

const GLOBAL_ARIA_ATTRS = [
  'aria-label',
  'aria-labelledby',
  'aria-describedby',
  'aria-details',
  'aria-errormessage',
  'aria-live',
  'aria-atomic',
  'aria-busy',
  'aria-controls',
  'aria-current',
  'aria-flowto',
  'aria-haspopup',
  'aria-keyshortcuts',
  'aria-owns',
  'aria-roledescription'
];

const SECTIONING_ANCESTOR_TAGS = new Set(['article', 'aside', 'main', 'nav', 'section']);

export function cleanAxText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function isInteractiveAxRole(role: string): boolean {
  return INTERACTIVE_AX_ROLES.has(role);
}

export function isSemanticAxRole(role: string): boolean {
  return INTERACTIVE_AX_ROLES.has(role) || LANDMARK_OR_STRUCTURE_AX_ROLES.has(role);
}

export function parseExplicitAriaRole(el: Element): string | null {
  const raw = el.getAttribute('role');
  if (!raw) return null;
  for (const token of raw.toLowerCase().split(/\s+/)) {
    if (VALID_ARIA_ROLES.has(token)) {
      return token;
    }
  }
  return null;
}

function hasGlobalAriaAttributes(el: Element): boolean {
  return GLOBAL_ARIA_ATTRS.some((attr) => {
    const val = el.getAttribute(attr);
    return val !== null && val.trim().length > 0;
  });
}

function isFocusableElement(el: Element): boolean {
  const tabindex = el.getAttribute('tabindex');
  if (tabindex !== null && !Number.isNaN(Number(tabindex)) && Number(tabindex) >= 0) {
    return true;
  }
  const tag = el.tagName.toLowerCase();
  if (tag === 'a' || tag === 'area') return el.hasAttribute('href');
  if (
    tag === 'button' ||
    tag === 'input' ||
    tag === 'select' ||
    tag === 'textarea' ||
    tag === 'summary'
  ) {
    return !(el as HTMLButtonElement).disabled;
  }
  return (el as HTMLElement).isContentEditable || el.getAttribute('contenteditable') === 'true';
}

function isInsideSectioningContent(el: Element): boolean {
  let cur: Element | null = el.parentElement;
  while (cur) {
    const tag = cur.tagName.toLowerCase();
    if (SECTIONING_ANCESTOR_TAGS.has(tag)) return true;
    cur = cur.parentElement;
  }
  return false;
}

export function computeAxRole(
  el: Element,
  hasAccessibleName: boolean
): { role: string; level?: number; presentationSuppressed?: boolean } {
  const explicit = parseExplicitAriaRole(el);
  const tag = el.tagName.toLowerCase();

  if (explicit === 'presentation' || explicit === 'none') {
    // Per WAI-ARIA 1.2 presentation conflict resolution: focusable or global ARIA attrs override presentation/none
    if (!isFocusableElement(el) && !hasGlobalAriaAttributes(el)) {
      return { role: 'none', presentationSuppressed: true };
    }
  } else if (explicit) {
    const levelAttr = el.getAttribute('aria-level');
    const parsedLevel = levelAttr ? Number.parseInt(levelAttr, 10) : NaN;
    if (explicit === 'heading') {
      const tagLevel = /^h([1-6])$/.test(tag) ? Number(tag[1]) : undefined;
      const level = Number.isFinite(parsedLevel) && parsedLevel > 0 ? parsedLevel : tagLevel;
      return level !== undefined ? { role: explicit, level } : { role: explicit };
    }
    return Number.isFinite(parsedLevel) && parsedLevel > 0
      ? { role: explicit, level: parsedLevel }
      : { role: explicit };
  }

  switch (tag) {
    case 'a':
    case 'area':
      return { role: el.hasAttribute('href') ? 'link' : 'generic' };
    case 'article':
      return { role: 'article' };
    case 'aside':
      return { role: 'complementary' };
    case 'blockquote':
      return { role: 'blockquote' };
    case 'button':
    case 'summary':
      return { role: 'button' };
    case 'dd':
      return { role: 'definition' };
    case 'details':
      return { role: 'group' };
    case 'dialog':
      return { role: 'dialog' };
    case 'dt':
      return { role: 'term' };
    case 'fieldset':
      return { role: 'group' };
    case 'figcaption':
      return { role: 'caption' };
    case 'figure':
      return { role: 'figure' };
    case 'footer':
      return { role: isInsideSectioningContent(el) ? 'generic' : 'contentinfo' };
    case 'form':
      return { role: hasAccessibleName ? 'form' : 'generic' };
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return { role: 'heading', level: Number(tag[1]) };
    case 'header':
      return { role: isInsideSectioningContent(el) ? 'generic' : 'banner' };
    case 'hr':
      return { role: 'separator' };
    case 'img': {
      const alt = el.getAttribute('alt');
      if (alt === '' && !hasGlobalAriaAttributes(el) && !el.getAttribute('title')?.trim()) {
        return { role: 'none', presentationSuppressed: true };
      }
      return { role: 'img' };
    }
    case 'input': {
      const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
      if (type === 'hidden') return { role: 'none', presentationSuppressed: true };
      if (type === 'button' || type === 'submit' || type === 'reset' || type === 'image') {
        return { role: 'button' };
      }
      if (type === 'checkbox') return { role: 'checkbox' };
      if (type === 'radio') return { role: 'radio' };
      if (type === 'range') return { role: 'slider' };
      if (type === 'number') return { role: 'spinbutton' };
      if (type === 'search') return { role: 'searchbox' };
      return { role: el.hasAttribute('list') ? 'combobox' : 'textbox' };
    }
    case 'li':
      return { role: 'listitem' };
    case 'main':
      return { role: 'main' };
    case 'menu':
    case 'ol':
    case 'ul':
      return { role: 'list' };
    case 'meter':
      return { role: 'meter' };
    case 'nav':
      return { role: 'navigation' };
    case 'optgroup':
      return { role: 'group' };
    case 'option':
      return { role: 'option' };
    case 'output':
      return { role: 'status' };
    case 'p':
      return { role: 'paragraph' };
    case 'pre':
      return { role: 'code' };
    case 'progress':
      return { role: 'progressbar' };
    case 'search':
      return { role: 'search' };
    case 'section':
      return { role: hasAccessibleName ? 'region' : 'generic' };
    case 'select': {
      const sel = el as HTMLSelectElement;
      return { role: sel.multiple || sel.size > 1 ? 'listbox' : 'combobox' };
    }
    case 'svg': {
      const interactive = isFocusableElement(el) || el.hasAttribute('onclick');
      return { role: hasAccessibleName || interactive ? 'img' : 'none' };
    }
    case 'table':
      return { role: 'table' };
    case 'tbody':
    case 'thead':
    case 'tfoot':
      return { role: 'rowgroup' };
    case 'td':
      return { role: 'cell' };
    case 'textarea':
      return { role: 'textbox' };
    case 'th': {
      const scope = (el.getAttribute('scope') ?? '').toLowerCase();
      return { role: scope === 'row' || scope === 'rowgroup' ? 'rowheader' : 'columnheader' };
    }
    case 'tr':
      return { role: 'row' };
    default: {
      if (
        (el as HTMLElement).isContentEditable ||
        el.getAttribute('contenteditable') === 'true'
      ) {
        return { role: 'textbox' };
      }
      return { role: 'generic' };
    }
  }
}

export function getAxChildElements(
  el: Element,
  stats?: { shadowRoots?: number; iframes?: number }
): Element[] {
  const tag = el.tagName.toLowerCase();

  if (tag === 'slot' && 'assignedElements' in el) {
    try {
      const assigned = (el as HTMLSlotElement).assignedElements({ flatten: true });
      if (assigned.length > 0) return assigned;
    } catch {
      // Fall back to slot fallback children
    }
  }

  if (el.shadowRoot) {
    if (stats) stats.shadowRoots = (stats.shadowRoots ?? 0) + 1;
    return Array.from(el.shadowRoot.children);
  }

  if (tag === 'iframe') {
    try {
      const doc = (el as HTMLIFrameElement).contentDocument;
      const body = doc?.body ?? doc?.documentElement;
      if (body) {
        if (stats) stats.iframes = (stats.iframes ?? 0) + 1;
        return [body];
      }
    } catch {
      // Cross-origin iframe: inaccessible from content script
    }
    return [];
  }

  return Array.from(el.children);
}

function lookupElementById(contextEl: Element, id: string): Element | null {
  if (!id) return null;
  const root = contextEl.getRootNode();
  if (root && 'getElementById' in root && typeof (root as Document).getElementById === 'function') {
    const found = (root as Document | ShadowRoot).getElementById(id);
    if (found) return found;
  }
  return contextEl.ownerDocument?.getElementById(id) ?? null;
}

function findAssociatedLabelText(
  el: Element,
  visited: Set<Element>
): string {
  const id = el.id;
  const chunks: string[] = [];

  if (id) {
    const root = el.getRootNode();
    const scope: ParentNode | null =
      root && 'querySelectorAll' in root ? (root as ParentNode) : el.ownerDocument;
    if (scope) {
      for (const lbl of scope.querySelectorAll('label[for]')) {
        if (lbl.getAttribute('for') === id && !visited.has(lbl)) {
          const text = collectAccNameTextFromSubtree(lbl, visited, true);
          if (text) chunks.push(text);
        }
      }
    }
  }

  const wrappingLabel = el.closest('label');
  if (wrappingLabel && !visited.has(wrappingLabel)) {
    const text = collectAccNameTextFromSubtree(wrappingLabel, visited, true, el);
    if (text) chunks.push(text);
  }

  return cleanAxText(chunks.join(' '));
}

function isHiddenForAccName(el: Element): boolean {
  if (el.hasAttribute(WEBGENT_ROOT_ATTR)) return true;
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
  const view = el.ownerDocument?.defaultView ?? window;
  try {
    const style = view.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
  } catch {
    // Ignore computed style errors on detached elements
  }
  return false;
}

function collectAccNameTextFromSubtree(
  el: Element,
  visited: Set<Element>,
  includeHiddenSelf: boolean,
  skipControl?: Element
): string {
  if (visited.has(el) || el === skipControl) return '';
  if (!includeHiddenSelf && isHiddenForAccName(el)) return '';

  visited.add(el);
  const tag = el.tagName.toLowerCase();
  if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') {
    return '';
  }

  // Embedded form control inside a <label> contributes its current value/label per AccName step 2C
  if (skipControl && (tag === 'input' || tag === 'select' || tag === 'textarea')) {
    return '';
  }

  if (tag === 'img' || tag === 'area') {
    return cleanAxText(
      el.getAttribute('aria-label') ?? el.getAttribute('alt') ?? el.getAttribute('title') ?? ''
    );
  }

  if (tag === 'svg') {
    const explicit = el.getAttribute('aria-label')?.trim();
    if (explicit) return cleanAxText(explicit);
    const titleChild = Array.from(el.children).find(
      (c) => c.tagName.toLowerCase() === 'title'
    );
    return cleanAxText(titleChild?.textContent ?? el.getAttribute('title') ?? '');
  }

  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel && el !== skipControl) {
    return cleanAxText(ariaLabel);
  }

  const parts: string[] = [];
  if (el.shadowRoot) {
    for (const child of el.shadowRoot.childNodes) {
      if (child.nodeType === 3) {
        const txt = cleanAxText(child.textContent ?? '');
        if (txt) parts.push(txt);
      } else if (child.nodeType === 1) {
        const txt = collectAccNameTextFromSubtree(child as Element, visited, false, skipControl);
        if (txt) parts.push(txt);
      }
    }
    return cleanAxText(parts.join(' '));
  }

  if (tag === 'slot' && 'assignedNodes' in el) {
    try {
      const assigned = (el as HTMLSlotElement).assignedNodes({ flatten: true });
      if (assigned.length > 0) {
        for (const node of assigned) {
          if (node.nodeType === 3) {
            const txt = cleanAxText(node.textContent ?? '');
            if (txt) parts.push(txt);
          } else if (node.nodeType === 1) {
            const txt = collectAccNameTextFromSubtree(
              node as Element,
              visited,
              false,
              skipControl
            );
            if (txt) parts.push(txt);
          }
        }
        return cleanAxText(parts.join(' '));
      }
    } catch {
      // Fallback to slot children
    }
  }

  for (const child of el.childNodes) {
    if (child.nodeType === 3) {
      const txt = cleanAxText(child.textContent ?? '');
      if (txt) parts.push(txt);
    } else if (child.nodeType === 1) {
      const txt = collectAccNameTextFromSubtree(
        child as Element,
        visited,
        false,
        skipControl
      );
      if (txt) parts.push(txt);
    }
  }
  return cleanAxText(parts.join(' '));
}

export interface AccessibleNameResult {
  name: string;
  usedTitleAsName: boolean;
}

export function computeAccessibleName(
  el: Element,
  explicitRole?: string | null
): AccessibleNameResult {
  const visited = new Set<Element>();

  // 1. aria-labelledby (IDREF list, even targeting hidden elements)
  const labelledBy = el.getAttribute('aria-labelledby')?.trim();
  if (labelledBy) {
    const labelChunks: string[] = [];
    for (const refId of labelledBy.split(/\s+/)) {
      const refEl = lookupElementById(el, refId);
      if (refEl) {
        const refText = collectAccNameTextFromSubtree(refEl, visited, true);
        if (refText) labelChunks.push(refText);
      }
    }
    const combined = cleanAxText(labelChunks.join(' '));
    if (combined) return { name: combined, usedTitleAsName: false };
  }

  // 2. aria-label
  const ariaLabel = cleanAxText(el.getAttribute('aria-label') ?? '');
  if (ariaLabel) {
    return { name: ariaLabel, usedTitleAsName: false };
  }

  const tag = el.tagName.toLowerCase();

  // 3. Host-language native labeling
  if (tag === 'input') {
    const input = el as HTMLInputElement;
    const type = (input.type || 'text').toLowerCase();
    const labelText = findAssociatedLabelText(el, visited);
    if (labelText) return { name: labelText, usedTitleAsName: false };

    if (type === 'submit' || type === 'reset' || type === 'button') {
      const btnVal = cleanAxText(el.getAttribute('value') ?? '');
      if (btnVal) return { name: btnVal, usedTitleAsName: false };
      if (type === 'submit') return { name: 'Submit', usedTitleAsName: false };
      if (type === 'reset') return { name: 'Reset', usedTitleAsName: false };
    }
    if (type === 'image') {
      const alt = cleanAxText(el.getAttribute('alt') ?? '');
      if (alt) return { name: alt, usedTitleAsName: false };
      const title = cleanAxText(el.getAttribute('title') ?? '');
      if (title) return { name: title, usedTitleAsName: true };
      return { name: 'Submit', usedTitleAsName: false };
    }
    const title = cleanAxText(el.getAttribute('title') ?? '');
    if (title) return { name: title, usedTitleAsName: true };
    const placeholder = cleanAxText(el.getAttribute('placeholder') ?? '');
    if (placeholder) return { name: placeholder, usedTitleAsName: false };
    return { name: '', usedTitleAsName: false };
  }

  if (tag === 'textarea' || tag === 'select' || tag === 'meter' || tag === 'progress' || tag === 'output') {
    const labelText = findAssociatedLabelText(el, visited);
    if (labelText) return { name: labelText, usedTitleAsName: false };
    const title = cleanAxText(el.getAttribute('title') ?? '');
    if (title) return { name: title, usedTitleAsName: true };
    const placeholder = cleanAxText(el.getAttribute('placeholder') ?? '');
    if (placeholder) return { name: placeholder, usedTitleAsName: false };
    return { name: '', usedTitleAsName: false };
  }

  if (tag === 'img' || tag === 'area') {
    const alt = cleanAxText(el.getAttribute('alt') ?? '');
    if (alt) return { name: alt, usedTitleAsName: false };
    const title = cleanAxText(el.getAttribute('title') ?? '');
    if (title) return { name: title, usedTitleAsName: true };
    return { name: '', usedTitleAsName: false };
  }

  if (tag === 'svg') {
    const titleChild = Array.from(el.children).find(
      (c) => c.tagName.toLowerCase() === 'title'
    );
    const svgTitle = cleanAxText(titleChild?.textContent ?? '');
    if (svgTitle) return { name: svgTitle, usedTitleAsName: false };
    const title = cleanAxText(el.getAttribute('title') ?? '');
    return { name: title, usedTitleAsName: Boolean(title) };
  }

  if (tag === 'fieldset') {
    const legend = Array.from(el.children).find(
      (c) => c.tagName.toLowerCase() === 'legend'
    );
    if (legend) {
      const txt = collectAccNameTextFromSubtree(legend, visited, false);
      if (txt) return { name: txt, usedTitleAsName: false };
    }
  }

  if (tag === 'table') {
    const caption = Array.from(el.children).find(
      (c) => c.tagName.toLowerCase() === 'caption'
    );
    if (caption) {
      const txt = collectAccNameTextFromSubtree(caption, visited, false);
      if (txt) return { name: txt, usedTitleAsName: false };
    }
  }

  if (tag === 'figure') {
    const figcaption = Array.from(el.children).find(
      (c) => c.tagName.toLowerCase() === 'figcaption'
    );
    if (figcaption) {
      const txt = collectAccNameTextFromSubtree(figcaption, visited, false);
      if (txt) return { name: txt, usedTitleAsName: false };
    }
  }

  if (tag === 'iframe') {
    const title = cleanAxText(el.getAttribute('title') ?? '');
    return { name: title, usedTitleAsName: Boolean(title) };
  }

  const role = explicitRole ?? parseExplicitAriaRole(el) ?? computeAxRole(el, false).role;
  if (NAME_FROM_CONTENT_ROLES.has(role) || tag === 'label' || tag === 'summary') {
    const contentName = collectAccNameTextFromSubtree(el, visited, false);
    if (contentName) return { name: contentName, usedTitleAsName: false };
  }

  // 4. title attribute fallback
  const titleFallback = cleanAxText(el.getAttribute('title') ?? '');
  if (titleFallback) {
    return { name: titleFallback, usedTitleAsName: true };
  }

  return { name: '', usedTitleAsName: false };
}

export function computeAccessibleDescription(
  el: Element,
  usedTitleAsName: boolean
): string {
  const describedBy = el.getAttribute('aria-describedby')?.trim();
  if (describedBy) {
    const visited = new Set<Element>();
    const chunks: string[] = [];
    for (const refId of describedBy.split(/\s+/)) {
      const refEl = lookupElementById(el, refId);
      if (refEl) {
        const txt = collectAccNameTextFromSubtree(refEl, visited, true);
        if (txt) chunks.push(txt);
      }
    }
    const combined = cleanAxText(chunks.join(' '));
    if (combined) return combined;
  }

  if (!usedTitleAsName) {
    const title = cleanAxText(el.getAttribute('title') ?? '');
    if (title) return title;
  }

  return '';
}
