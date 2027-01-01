import { browser } from '../shared/browser.js';
import type { BgToContentMessage } from '../shared/messages.js';
import type { CardPrefs, UiSnapshot } from '../shared/types.js';
import {
  executeApplyPageStyle,
  executeClickElement,
  executeEditElement,
  executeFillFromVault,
  executeFindInPage,
  executeScroll,
  executeUploadFileFromVault
} from './domActions.js';
import { DomSession } from './domSerializer.js';
import { WebgentCardUI } from './uiCard.js';

declare global {
  interface Window {
    __webgentContentInitialized?: boolean;
  }
}

function initContentAgent(): void {
  if (window.__webgentContentInitialized) return;
  window.__webgentContentInitialized = true;

  const session = new DomSession();
  const card = new WebgentCardUI();

  // Keep widget collapsed at bottom-right by default on every new page load.
  const syncInitialState = async () => {
    try {
      const [prefs, snapshot] = await Promise.all([
        browser.runtime.sendMessage({ type: 'GET_CARD_PREFS' }) as Promise<CardPrefs | null>,
        browser.runtime.sendMessage({ type: 'GET_UI_STATE' }) as Promise<UiSnapshot | null>
      ]);
      if (prefs && typeof prefs.width === 'number' && typeof prefs.height === 'number') {
        card.applyStoredSize(prefs.width, prefs.height);
      }
      if (snapshot) card.updateSnapshot(snapshot);
    } catch {
      // Background worker may still be starting up; UI_STATE_SYNC will hydrate once active.
    }
  };

  void syncInitialState();

  browser.runtime.onMessage.addListener((rawMsg: unknown) => {
    const msg = rawMsg as BgToContentMessage;
    if (!msg || typeof msg !== 'object' || !('type' in msg)) return undefined;

    switch (msg.type) {
      case 'PING':
        return Promise.resolve({ ok: true });

      case 'TOGGLE_CARD':
        card.toggleExpanded(msg.expanded);
        return Promise.resolve({ ok: true });

      case 'UI_STATE_SYNC':
        card.updateSnapshot(msg.snapshot);
        return Promise.resolve({ ok: true });

      case 'SCAN_DOM': {
        try {
          const scanOptions: {
            maxNodes?: number;
            maxContentChars?: number;
            includeHtml?: boolean;
          } = {};
          if (typeof msg.maxNodes === 'number') scanOptions.maxNodes = msg.maxNodes;
          if (typeof msg.maxContentChars === 'number') {
            scanOptions.maxContentChars = msg.maxContentChars;
          }
          if (typeof msg.includeHtml === 'boolean') {
            scanOptions.includeHtml = msg.includeHtml;
          }
          const graph = session.scan(scanOptions);
          return Promise.resolve({ ok: true, graph });
        } catch (error) {
          return Promise.resolve({
            ok: false,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      }

      case 'READ_TEXT_CHUNK': {
        const chunk = session.getContentBlocks(msg.offset, msg.limit);
        return Promise.resolve({
          ok: true,
          totalBlocks: chunk.totalBlocks,
          offset: msg.offset,
          blocks: chunk.blocks
        });
      }

      case 'SCROLL_PAGE': {
        const scrollParams: {
          direction?: 'up' | 'down' | 'top' | 'bottom';
          amount?: number;
          nodeId?: number;
        } = {};
        if (msg.direction !== undefined) scrollParams.direction = msg.direction;
        if (msg.amount !== undefined) scrollParams.amount = msg.amount;
        if (msg.nodeId !== undefined) scrollParams.nodeId = msg.nodeId;
        return Promise.resolve(executeScroll(session, scrollParams));
      }

      case 'FIND_IN_PAGE': {
        const findParams: { query: string; highlight?: boolean; limit?: number } = {
          query: msg.query
        };
        if (msg.highlight !== undefined) findParams.highlight = msg.highlight;
        if (msg.limit !== undefined) findParams.limit = msg.limit;
        return Promise.resolve(
          executeFindInPage(session, findParams, (rects) => card.flashHighlights(rects))
        );
      }

      case 'CLICK_ELEMENT':
        return Promise.resolve(executeClickElement(session, msg.nodeId));

      case 'EDIT_ELEMENT': {
        const editParams: { nodeId: number; value: string; submit?: boolean } = {
          nodeId: msg.nodeId,
          value: msg.value
        };
        if (msg.submit !== undefined) editParams.submit = msg.submit;
        return Promise.resolve(executeEditElement(session, editParams));
      }

      case 'FILL_FROM_VAULT': {
        const fillParams: {
          nodeId: number;
          value: string;
          uuid: string;
          submit?: boolean;
        } = {
          nodeId: msg.nodeId,
          value: msg.value,
          uuid: msg.uuid
        };
        if (msg.submit !== undefined) fillParams.submit = msg.submit;
        return Promise.resolve(executeFillFromVault(session, fillParams));
      }

      case 'UPLOAD_FROM_VAULT':
        return Promise.resolve(
          executeUploadFileFromVault(session, {
            nodeId: msg.nodeId,
            fileName: msg.fileName,
            mimeType: msg.mimeType,
            bytesBase64: msg.bytesBase64,
            uuid: msg.uuid
          })
        );

      case 'APPLY_PAGE_STYLE': {
        const styleParams: { css: string; styleId?: string; targetNodeId?: number } = {
          css: msg.css
        };
        if (msg.styleId !== undefined) styleParams.styleId = msg.styleId;
        if (msg.targetNodeId !== undefined) styleParams.targetNodeId = msg.targetNodeId;
        return Promise.resolve(executeApplyPageStyle(session, styleParams));
      }

      default:
        return undefined;
    }
  });
}

initContentAgent();
