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

function safeScrollIntoView(el: Element): void {
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
  }
}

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
    safeScrollIntoView(target);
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
    const combined = `${node.role} ${node.text} ${node.attrs?.description ?? ''} ${node.attrs?.ariaLabel ?? ''} ${node.attrs?.placeholder ?? ''} ${node.attrs?.value ?? ''} ${node.attrs?.href ?? ''}`.toLowerCase();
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
      safeScrollIntoView(firstEl);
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
  safeScrollIntoView(el);

  const win = el.ownerDocument?.defaultView ?? window;
  const HtmlElCtor = win.HTMLElement ?? HTMLElement;
  if (el instanceof HtmlElCtor) {
    el.focus({ preventScroll: true });
    el.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    el.click();
  } else {
    el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  }

  const newUrl = window.location.href;
  const afterHtml = el.isConnected ? captureSanitizedHtml(el, 2_000) : '';
  const stateHints: string[] = [];
  if (el.isConnected) {
    const exp = el.getAttribute('aria-expanded');
    const chk = el.getAttribute('aria-checked');
    const sel = el.getAttribute('aria-selected');
    if (exp) stateHints.push(`expanded=${exp}`);
    if (chk) stateHints.push(`checked=${chk}`);
    if (sel) stateHints.push(`selected=${sel}`);
  }
  const stateNote = stateHints.length > 0 ? ` (${stateHints.join(', ')})` : '';
  return {
    ok: true,
    message: `Clicked <${el.tagName.toLowerCase()}> node #${nodeId}${stateNote}.`,
    urlChanged: newUrl !== prevUrl,
    newUrl,
    targetSelector,
    beforeHtml,
    afterHtml
  };
}

function resolveTargetEditableElement(el: Element): Element {
  if (el.tagName.toLowerCase() === 'label') {
    const control = (el as HTMLLabelElement).control;
    if (control) return control;
  }
  return el;
}

export function executeEditElement(
  session: DomSession,
  params: { nodeId: number; value: string; submit?: boolean }
): ActionResult {
  const initialEl = session.getElement(params.nodeId);
  if (!initialEl) {
    return {
      ok: false,
      message: `Cannot edit node #${params.nodeId}: element missing or detached. Re-scan the page first.`
    };
  }

  const el = resolveTargetEditableElement(initialEl);
  const tag = el.tagName.toLowerCase();
  if (tag === 'canvas' || el.closest(`[${WEBGENT_ROOT_ATTR}]`)) {
    return {
      ok: false,
      message: `Refused to edit node #${params.nodeId}: pixel surfaces (<canvas>) and agent UI elements are excluded.`
    };
  }

  const targetSelector = describeElementSelector(el);
  const beforeHtml = captureSanitizedHtml(el, 2_000);

  const win = el.ownerDocument?.defaultView ?? window;
  const HtmlElCtor = win.HTMLElement ?? HTMLElement;
  safeScrollIntoView(el);
  if (el instanceof HtmlElCtor) {
    el.focus({ preventScroll: true });
  }

  if (tag === 'input') {
    const input = el as HTMLInputElement;
    const InputCtor = win.HTMLInputElement ?? HTMLInputElement;
    if (input.type === 'file' || input.type === 'button' || input.type === 'submit') {
      return { ok: false, message: `Input type "${input.type}" cannot be edited with text.` };
    }
    if (input.type === 'checkbox' || input.type === 'radio') {
      const checked = params.value === 'true' || params.value === '1' || params.value === 'checked';
      const checkedSetter = Object.getOwnPropertyDescriptor(
        InputCtor.prototype,
        'checked'
      )?.set;
      checkedSetter?.call(input, checked);
      if (!checkedSetter) input.checked = checked;
      input.dispatchEvent(new win.Event('input', { bubbles: true }));
      input.dispatchEvent(new win.Event('change', { bubbles: true }));
    } else {
      const setter = Object.getOwnPropertyDescriptor(
        InputCtor.prototype,
        'value'
      )?.set;
      setter?.call(input, params.value);
      if (!setter) input.value = params.value;
      input.dispatchEvent(new win.Event('input', { bubbles: true }));
      input.dispatchEvent(new win.Event('change', { bubbles: true }));
    }
  } else if (tag === 'textarea') {
    const textarea = el as HTMLTextAreaElement;
    const win = el.ownerDocument?.defaultView ?? window;
    const TextAreaCtor = win.HTMLTextAreaElement ?? HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(
      TextAreaCtor.prototype,
      'value'
    )?.set;
    setter?.call(textarea, params.value);
    if (!setter) textarea.value = params.value;
    textarea.dispatchEvent(new win.Event('input', { bubbles: true }));
    textarea.dispatchEvent(new win.Event('change', { bubbles: true }));
  } else if (tag === 'select') {
    const select = el as HTMLSelectElement;
    const win = el.ownerDocument?.defaultView ?? window;
    const matchingOption = Array.from(select.options).find(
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
    select.value = matchingOption.value;
    select.dispatchEvent(new win.Event('input', { bubbles: true }));
    select.dispatchEvent(new win.Event('change', { bubbles: true }));
  } else if (
    (el as HTMLElement).isContentEditable ||
    el.getAttribute('contenteditable') === 'true'
  ) {
    const win = el.ownerDocument?.defaultView ?? window;
    el.textContent = params.value;
    el.dispatchEvent(new win.InputEvent('input', { bubbles: true, data: params.value }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  } else {
    return {
      ok: false,
      message: `Element <${tag}> node #${params.nodeId} is not an editable input, textarea, select, or contenteditable element.`
    };
  }

  if (params.submit) {
    const win = el.ownerDocument?.defaultView ?? window;
    el.dispatchEvent(
      new win.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
    );
    el.dispatchEvent(
      new win.KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
    );
    const form = el.closest('form');
    if (form) {
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      } else {
        form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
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

export function executeFillFromVault(
  session: DomSession,
  params: { nodeId: number; value: string; uuid: string; submit?: boolean }
): ActionResult {
  const el = session.getElement(params.nodeId);
  if (!el) {
    return {
      ok: false,
      message: `Cannot fill node #${params.nodeId} from vault entry [${params.uuid}]: element missing or detached.`
    };
  }

  const editParams: { nodeId: number; value: string; submit?: boolean } = {
    nodeId: params.nodeId,
    value: params.value
  };
  if (params.submit !== undefined) editParams.submit = params.submit;

  const res = executeEditElement(session, editParams);
  if (!res.ok) {
    const safeReason = res.message.includes('Option ')
      ? `Matching option not found in <select> node #${params.nodeId}.`
      : res.message;
    return {
      ok: false,
      message: `Failed filling #${params.nodeId} from vault entry [${params.uuid}]: ${safeReason}`
    };
  }

  const targetEl = resolveTargetEditableElement(el);
  session.markVaultProtected(targetEl);
  const tag = targetEl.tagName.toLowerCase();
  const out: ActionResult = {
    ok: true,
    message: `Filled <${tag}> node #${params.nodeId} from vault entry [${params.uuid}]${params.submit ? ' and submitted' : ''} (value hidden).`
  };
  if (res.targetSelector) out.targetSelector = res.targetSelector;
  return out;
}

export function executeUploadFileFromVault(
  session: DomSession,
  params: {
    nodeId: number;
    fileName: string;
    mimeType: string;
    bytesBase64: string;
    uuid: string;
  }
): ActionResult {
  const el = session.getElement(params.nodeId);
  if (!el) {
    return {
      ok: false,
      message: `Cannot upload to node #${params.nodeId}: element missing or detached.`
    };
  }

  const fileInput = resolveTargetFileInput(el);
  if (!fileInput) {
    return {
      ok: false,
      message: `Node #${params.nodeId} (<${el.tagName.toLowerCase()}>) is not a file upload input and has no unambiguous <input type="file"> nearby.`
    };
  }
  if (fileInput.disabled) {
    return {
      ok: false,
      message: `Target file input for node #${params.nodeId} is disabled.`
    };
  }

  const win = fileInput.ownerDocument?.defaultView ?? window;
  const DataTransferCtor = win.DataTransfer ?? globalThis.DataTransfer;
  const FileCtor = win.File ?? globalThis.File;
  if (typeof DataTransferCtor !== 'function' || typeof FileCtor !== 'function') {
    return {
      ok: false,
      message: 'Browser environment does not support programmatic DataTransfer file attachment.'
    };
  }

  const bytes = decodeBase64ToBytes(params.bytesBase64);
  const file = new FileCtor([bytes], params.fileName, { type: params.mimeType });
  const dt = new DataTransferCtor();
  dt.items.add(file);
  fileInput.files = dt.files;

  fileInput.dispatchEvent(new win.Event('input', { bubbles: true }));
  fileInput.dispatchEvent(new win.Event('change', { bubbles: true }));
  session.markVaultProtected(fileInput);

  return {
    ok: true,
    message: `Uploaded "${params.fileName}" to file field #${params.nodeId} from vault entry [${params.uuid}].`,
    targetSelector: describeElementSelector(fileInput)
  };
}

function resolveTargetFileInput(el: Element): HTMLInputElement | null {
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' && ((el as HTMLInputElement).type || '').toLowerCase() === 'file') {
    return el as HTMLInputElement;
  }

  if (tag === 'label') {
    const control = (el as HTMLLabelElement).control;
    if (
      control &&
      control.tagName.toLowerCase() === 'input' &&
      ((control as HTMLInputElement).type || '').toLowerCase() === 'file'
    ) {
      return control as HTMLInputElement;
    }
  }

  const nested = Array.from(el.querySelectorAll('input[type="file"]'));
  if (nested.length === 1) {
    return nested[0] as HTMLInputElement;
  }

  const parent = el.parentElement;
  if (parent) {
    const siblings = Array.from(parent.querySelectorAll('input[type="file"]'));
    if (siblings.length === 1) {
      return siblings[0] as HTMLInputElement;
    }
  }

  return null;
}

function decodeBase64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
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
    const win = el?.ownerDocument?.defaultView ?? window;
    if (!el || !(el instanceof (win.HTMLElement ?? HTMLElement))) {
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
