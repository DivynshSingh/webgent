import { describe, expect, it, vi } from 'vitest';
import type { Runtime } from 'webextension-polyfill';

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      id: 'nphflaimlkampbeiijkakkcicnlmikll',
      getURL: (p: string) => `chrome-extension://nphflaimlkampbeiijkakkcicnlmikll/${p}`,
      onInstalled: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() }
    },
    tabs: {
      query: vi.fn(async () => []),
      onCreated: { addListener: vi.fn() },
      onUpdated: { addListener: vi.fn() },
      onRemoved: { addListener: vi.fn() },
      onActivated: { addListener: vi.fn() }
    },
    action: { onClicked: { addListener: vi.fn() } },
    storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) } }
  }
}));

import { isPrivilegedExtensionSender } from '../src/background/index.js';

describe('isPrivilegedExtensionSender', () => {
  it('allows extension options page even when opened in a browser tab (open_in_tab: true)', () => {
    const sender = {
      id: 'nphflaimlkampbeiijkakkcicnlmikll',
      url: 'chrome-extension://nphflaimlkampbeiijkakkcicnlmikll/src/options/options.html',
      origin: 'chrome-extension://nphflaimlkampbeiijkakkcicnlmikll',
      tab: { id: 42, windowId: 1, index: 0, highlighted: true, active: true, pinned: false, incognito: false }
    } as unknown as Runtime.MessageSender;

    expect(isPrivilegedExtensionSender(sender)).toBe(true);
  });

  it('rejects content scripts running on external web pages', () => {
    const sender = {
      id: 'nphflaimlkampbeiijkakkcicnlmikll',
      url: 'https://example.com/article',
      origin: 'https://example.com',
      tab: { id: 10, windowId: 1, index: 0, highlighted: true, active: true, pinned: false, incognito: false }
    } as unknown as Runtime.MessageSender;

    expect(isPrivilegedExtensionSender(sender)).toBe(false);
  });

  it('rejects senders from a different extension id', () => {
    const sender = {
      id: 'other-extension-id',
      url: 'chrome-extension://other-extension-id/options.html',
      origin: 'chrome-extension://other-extension-id'
    } as unknown as Runtime.MessageSender;

    expect(isPrivilegedExtensionSender(sender)).toBe(false);
  });
});
