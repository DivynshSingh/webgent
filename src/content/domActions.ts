import type { ActionResult, FindMatch } from '../shared/types.js';
import {
  captureSanitizedHtml,
  cleanWhitespace,
  describeElementSelector,
  DomSession,
  truncateText,
  WEBGENT_ROOT_ATTR
} from './domSerializer.js';

export type HighlightHandler = (rects: Array<{ top: number; left: number; width: number; height: number }>) => void;

export function executeScroll(
  session: DomSession,
  params: {
    direction?: 'up' | 'down' | 'top' | 'bottom';
    amount?: number;
    nodeId?: number;
  }
): ActionResult {
  if (typeof params.nodeId === 'number') {
    const target = session.getElement(params.nodeId);
    if (!target) {
      return {
        ok: false,
        message: `Element node #${params.nodeId} is not available or was detached. Re-scan the page first.`
      };
    }
    target.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
    return {
      ok: true,
      message: `Scrolled element #${params.nodeId} into view.`,
      viewport: session.getViewport()
    };
  }

  const direction = params.direction ?? 'down';
  const step = params.amount ?? Math.max(240, Math.round(window.innerHeight * 0.78));
  const docEl = document.documentElement;
  const maxY = Math.max(
    docEl?.scrollHeight ?? 0,
    document.body?.scrollHeight ?? 0
  );

  if (direction === 'top') {
    window.scrollTo({ top: 0, behavior: 'auto' });
  } else if (direction === 'bottom') {
    window.scrollTo({ top: maxY, behavior: 'auto' });
  } else if (direction === 'up') {
    window.scrollBy({ top: -Math.abs(step), behavior: 'auto' });
  } else {
    window.scrollBy({ top: Math.abs(step), behavior: 'auto' });
  }

  const viewport = session.getViewport();
  return {
    ok: true,
    message: `Scrolled ${direction} (${viewport.scrollProgressPct}% of page).`,
    viewport
  };
}

export function executeFindInPage(
  session: DomSession,
  params: {
    query: string;
    highlight?: boolean;
    limit?: number;
  },
  onHighlight?: HighlightHandler
): ActionResult {
  const needle = cleanWhitespace(params.query).toLowerCase();
  if (!needle) {
    return { ok: false, message: 'Search query cannot be empty.' };
  }

  const limit = Math.max(1, Math.min(25, params.limit ?? 10));
  const graph = session.scan();
  const matches: FindMatch[] = [];

  for (const node of graph.nodes) {
    if (matches.length >= limit) break;
    const combined = `${node.text} ${node.attrs?.ariaLabel ?? ''} ${node.attrs?.placeholder ?? ''} ${node.attrs?.href ?? ''}`.toLowerCase();
    if (!combined.includes(needle)) continue;

    const el = session.getElement(node.id);
    if (!el) continue;

    const rect = el.getBoundingClientRect();
    const fullText = cleanWhitespace(el.textContent ?? node.text);
    matches.push({
      nodeId: node.id,
      tag: node.tag,
      text: truncateText(node.text || fullText, 120),
      snippet: buildSnippet(fullText || node.text, needle),
      rect: {
        top: Math.round(rect.top),
        left: Math.round(rect.left),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
    });
  }

  // Also check long content blocks if few structural node hits were found
  if (matches.length < limit) {
    for (const block of graph.contentBlocks) {
      if (matches.length >= limit) break;
      if (!block.text.toLowerCase().includes(needle)) continue;
      if (matches.some((m) => m.nodeId === block.nodeId)) continue;
      const el = session.getElement(block.nodeId);
      const rect = el?.getBoundingClientRect() ?? { top: 0, left: 0, width: 0, height: 0 };
      matches.push({
        nodeId: block.nodeId,
        tag: block.tag,
        text: truncateText(block.text, 120),
        snippet: buildSnippet(block.text, needle),
        rect: {
          top: Math.round(rect.top),
          left: Math.round(rect.left),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        }
      });
    }
  }

  if (matches.length > 0 && params.highlight !== false) {
    const firstEl = session.getElement(matches[0]!.nodeId);
    if (firstEl) {
      firstEl.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
      const updatedRects = matches
        .map((m) => session.getElement(m.nodeId)?.getBoundingClientRect())
        .filter((r): r is DOMRect => Boolean(r && (r.width > 0 || r.height > 0)))
        .map((r) => ({
          top: r.top,
          left: r.left,
          width: r.width,
          height: r.height
        }));
      onHighlight?.(updatedRects);
    }
  } else {
    onHighlight?.([]);
  }

  return {
    ok: true,
    message:
      matches.length > 0
        ? `Found ${matches.length} match(es) for "${params.query}".`
        : `No matches found on this page for "${params.query}".`,
    matches,
    viewport: session.getViewport()
  };
}

export function executeClickElement(
  session: DomSession,
  nodeId: number
): ActionResult {
  const el = session.getElement(nodeId);
  if (!el) {
    return {
      ok: false,
      message: `Cannot click node #${nodeId}: element missing, disconnected, or excluded (<canvas>/overlay).`
    };
  }
  if (el.tagName.toLowerCase() === 'canvas' || el.closest(`[${WEBGENT_ROOT_ATTR}]`)) {
    return {
      ok: false,
      message: `Refused to click node #${nodeId}: pixel surfaces (<canvas>) and agent UI elements are excluded.`
    };
  }

  const prevUrl = window.location.href;
  const targetSelector = describeElementSelector(el);
  const beforeHtml = captureSanitizedHtml(el, 2_000);
  el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });

  if (el instanceof HTMLElement) {
    el.focus({ preventScroll: true });
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    el.click();
  } else {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }

  const newUrl = window.location.href;
  const afterHtml = el.isConnected ? captureSanitizedHtml(el, 2_000) : '';
  return {
    ok: true,
    message: `Clicked <${el.tagName.toLowerCase()}> node #${nodeId}.`,
    urlChanged: newUrl !== prevUrl,
    newUrl,
    targetSelector,
    beforeHtml,
    afterHtml
  };
}

export function executeEditElement(
  session: DomSession,
  params: { nodeId: number; value: string; submit?: boolean }
): ActionResult {
  const el = session.getElement(params.nodeId);
  if (!el) {
    return {
      ok: false,
      message: `Cannot edit node #${params.nodeId}: element missing or detached. Re-scan the page first.`
    };
  }

  const tag = el.tagName.toLowerCase();
  if (tag === 'canvas' || el.closest(`[${WEBGENT_ROOT_ATTR}]`)) {
    return {
      ok: false,
      message: `Refused to edit node #${params.nodeId}: pixel surfaces (<canvas>) and agent UI elements are excluded.`
    };
  }

  const targetSelector = describeElementSelector(el);
  const beforeHtml = captureSanitizedHtml(el, 2_000);

  el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
  if (el instanceof HTMLElement) {
    el.focus({ preventScroll: true });
  }

  if (el instanceof HTMLInputElement) {
    if (el.type === 'file' || el.type === 'button' || el.type === 'submit') {
      return { ok: false, message: `Input type "${el.type}" cannot be edited with text.` };
    }
    if (el.type === 'checkbox' || el.type === 'radio') {
      const checked = params.value === 'true' || params.value === '1' || params.value === 'checked';
      const checkedSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'checked'
      )?.set;
      checkedSetter?.call(el, checked);
      if (!checkedSetter) el.checked = checked;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, params.value);
      if (!setter) el.value = params.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  } else if (el instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    setter?.call(el, params.value);
    if (!setter) el.value = params.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (el instanceof HTMLSelectElement) {
    const matchingOption = Array.from(el.options).find(
      (opt) =>
        opt.value === params.value ||
        opt.text.trim().toLowerCase() === params.value.trim().toLowerCase()
    );
    if (!matchingOption) {
      return {
        ok: false,
        message: `Option "${params.value}" not found in <select> node #${params.nodeId}.`
      };
    }
    el.value = matchingOption.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (el instanceof HTMLElement && el.isContentEditable) {
    el.textContent = params.value;
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: params.value }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    return {
      ok: false,
      message: `Element <${tag}> node #${params.nodeId} is not an editable input, textarea, select, or contenteditable element.`
    };
  }

  if (params.submit) {
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
    );
    el.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
    );
    const form = el.closest('form');
    if (form) {
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      } else {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
    }
  }

  const afterHtml = el.isConnected ? captureSanitizedHtml(el, 2_000) : '';
  return {
    ok: true,
    message: `Edited <${tag}> node #${params.nodeId}${params.submit ? ' and submitted' : ''}.`,
    targetSelector,
    beforeHtml,
    afterHtml
  };
}

export function executeApplyPageStyle(
  session: DomSession,
  params: { css: string; styleId?: string; targetNodeId?: number }
): ActionResult {
  const css = params.css.trim();
  if (!css) {
    return { ok: false, message: 'CSS payload cannot be empty.' };
  }

  if (typeof params.targetNodeId === 'number') {
    const el = session.getElement(params.targetNodeId);
    if (!el || !(el instanceof HTMLElement)) {
      return {
        ok: false,
        message: `Element node #${params.targetNodeId} is missing or not an HTMLElement.`
      };
    }
    const targetSelector = describeElementSelector(el);
    const beforeHtml = captureSanitizedHtml(el, 2_000);
    el.setAttribute('style', `${el.getAttribute('style') ?? ''}; ${css}`.trim());
    const afterHtml = captureSanitizedHtml(el, 2_000);
    return {
      ok: true,
      message: `Applied inline style to ${targetSelector} (#${params.targetNodeId}).`,
      targetSelector,
      beforeHtml,
      afterHtml
    };
  }

  const safeId = (params.styleId || 'theme').replace(/[^a-zA-Z0-9_-]/g, '-');
  const attrName = 'data-webgent-style-id';
  const container = document.head ?? document.documentElement;
  if (!container) {
    return { ok: false, message: 'Document head/root is unavailable.' };
  }

  const existing = document.querySelector(`style[${attrName}="${safeId}"]`);
  const beforeHtml = existing ? captureSanitizedHtml(existing, 2_000) : '';

  const styleEl =
    existing instanceof HTMLStyleElement ? existing : document.createElement('style');
  styleEl.setAttribute(attrName, safeId);
  styleEl.textContent = css;
  if (!styleEl.isConnected) {
    container.appendChild(styleEl);
  }

  const afterHtml = captureSanitizedHtml(styleEl, 2_000);
  return {
    ok: true,
    message: `Applied page style "${safeId}" (${css.length} chars).`,
    targetSelector: `style[${attrName}="${safeId}"]`,
    beforeHtml,
    afterHtml
  };
}

function buildSnippet(text: string, needleLower: string): string {
  const lower = text.toLowerCase();
  const idx = lower.indexOf(needleLower);
  if (idx === -1) return truncateText(text, 140);
  const start = Math.max(0, idx - 45);
  const end = Math.min(text.length, idx + needleLower.length + 75);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end)}${suffix}`;
}
