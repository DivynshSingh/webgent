// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RecoilRoot } from 'recoil';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  storageGetMock: vi.fn(async () => ({} as Record<string, unknown>)),
  storageSetMock: vi.fn(async () => undefined),
  downloadMock: vi.fn(async () => 77),
  sendMessageMock: vi.fn(async (msg: { type: string }) => {
    if (msg.type === 'GET_SETTINGS') {
      return {
        provider: 'subq-savant',
        invokeUrl: 'https://api.subq.ai/v1/chat/completions',
        model: 'subq-savant-1.5',
        apiKey: 'subq-test',
        maxSteps: 8,
        maxCrawlPages: 10,
        temperature: 1,
        topP: 1,
        maxTokens: 2048,
        stream: true,
        reasoningEffort: 'high',
        hoverExpand: false,
        crtSize: 72,
        showSteps: true
      };
    }
    if (msg.type === 'GET_SESSIONS_LIST') {
      const now = Date.now();
      return {
        ok: true,
        activeSessionId: 'ses-1',
        sessions: [
          {
            schemaVersion: '1.0.0',
            sessionId: 'ses-1',
            title: 'Alpha Crawl',
            createdAt: now,
            updatedAt: now,
            messageCount: 1,
            pageContextCount: 2,
            traceCount: 3
          },
          {
            schemaVersion: '1.0.0',
            sessionId: 'ses-2',
            title: 'Private Audit',
            createdAt: now,
            updatedAt: now,
            messageCount: 0,
            pageContextCount: 1,
            traceCount: 1
          }
        ]
      };
    }
    if (msg.type === 'GET_GRAPH_SUMMARY') {
      return {
        ok: true,
        graph: {
          version: 1,
          activeTabId: null,
          tabs: {},
          knowledgeByUrl: {
            'https://example.com': {
              url: 'https://example.com',
              canonicalUrl: 'https://example.com',
              title: 'Example Page',
              summary: 'Summary note',
              keyFacts: ['Fact A'],
              sections: [],
              tags: [],
              rawExcerpt: '',
              sourceTabId: null,
              parentUrl: null,
              capturedAt: Date.now(),
              updatedAt: Date.now()
            }
          },
          edges: [],
          agentTabGroup: { groupId: null, windowId: null, managedTabIds: [] },
          sharedTabIds: [],
          openTabCount: 2,
          updatedAt: Date.now()
        }
      };
    }
    if (msg.type === 'GET_CAPABILITIES') {
      return {
        ok: true,
        toolFamilies: [
          {
            id: 'family:parsers',
            name: 'Document Parsers & Search',
            description: 'Polymorphic parsing',
            tools: [{ name: 'scan_page', description: 'HTML/XML scan' }]
          }
        ],
        parsers: [
          {
            id: 'parser:xml',
            name: 'XML / Sitemap Parser',
            supportedKinds: ['xml'],
            description: 'Parses .xml feeds'
          }
        ],
        skills: [],
        suggestions: [
          {
            schemaVersion: '1.0.0',
            id: 'sug-calc',
            name: 'calculator',
            category: 'math',
            reason: 'Compute weighted shares cleanly',
            sampleUseCase: 'Sum percentages',
            status: 'suggested',
            requestCount: 1,
            createdAt: Date.now(),
            updatedAt: Date.now()
          }
        ]
      };
    }
    if (msg.type === 'RESPOND_TOOL_SUGGESTION') {
      return { ok: true, suggestions: [] };
    }
    if (msg.type === 'GET_VAULT_ENTRIES') {
      return {
        ok: true,
        fileSchemeAllowed: false,
        entries: [
          {
            uuid: 'v-name-1',
            label: 'Full Name',
            desc: 'Users full legal name',
            tags: ['name', 'identity'],
            kind: 'text',
            createdAt: Date.now(),
            updatedAt: Date.now()
          }
        ]
      };
    }
    if (msg.type === 'SAVE_VAULT_TEXT_ENTRY') {
      return {
        ok: true,
        entry: {
          uuid: 'v-age-2',
          label: 'Age',
          desc: 'Users age',
          tags: ['age'],
          kind: 'text',
          createdAt: Date.now(),
          updatedAt: Date.now()
        }
      };
    }
    if (msg.type === 'REVEAL_VAULT_ENTRY') {
      return { ok: true, revealed: { uuid: 'v-name-1', value: 'Alice Secret' } };
    }
    return { ok: true };
  })
}));

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: {
      sendMessage: mocks.sendMessageMock
    },
    storage: {
      local: {
        get: mocks.storageGetMock,
        set: mocks.storageSetMock
      }
    },
    downloads: {
      download: mocks.downloadMock
    }
  }
}));

import { OptionsApp } from '../src/options/OptionsApp.js';

function setInputValue(input: HTMLInputElement, value: string): void {
  const proto = window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

describe('OptionsApp React + Recoil Deck', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
    container = document.getElementById('root') as HTMLDivElement;
    mocks.sendMessageMock.mockClear();
    mocks.storageGetMock.mockClear();
    mocks.storageGetMock.mockResolvedValue({});
    mocks.downloadMock.mockClear();
    mocks.downloadMock.mockResolvedValue(77);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    document.body.innerHTML = '';
  });

  it('hydrates settings, filters and renames sessions, and displays memory nodes via Recoil', async () => {
    await act(async () => {
      root = createRoot(container!);
      root.render(
        <RecoilRoot>
          <OptionsApp />
        </RecoilRoot>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container!.textContent).toContain('Alpha Crawl');
    expect(container!.textContent).toContain('Private Audit');
    expect(container!.textContent).toContain('TABS 0  ·  NODES 1  ·  EDGES 0');

    // Filter sessions via Recoil selector
    const searchInput = container!.querySelector('.k-search') as HTMLInputElement;
    act(() => {
      setInputValue(searchInput, 'private');
    });
    expect(container!.textContent).not.toContain('Alpha Crawl');
    expect(container!.textContent).toContain('Private Audit');

    // Inline rename sends RENAME_SESSION_OPT
    const renameBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent === 'Rename'
    ) as HTMLButtonElement;
    act(() => {
      renameBtn.click();
    });
    const inlineInput = container!.querySelector('.k-inline-input') as HTMLInputElement;
    expect(inlineInput).toBeTruthy();
    act(() => {
      setInputValue(inlineInput, 'Security Audit');
    });
    await act(async () => {
      inlineInput.dispatchEvent(
        new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
      await Promise.resolve();
    });

    expect(mocks.sendMessageMock).toHaveBeenCalledWith({
      type: 'RENAME_SESSION_OPT',
      sessionId: 'ses-2',
      title: 'Security Audit'
    });

    // Provider dropdown renders all providers and swaps endpoint/model on selection
    const providerSelect = container!.querySelector(
      'select[data-field="provider"]'
    ) as HTMLSelectElement;
    const endpointInput = container!.querySelector(
      'input[data-field="invokeUrl"]'
    ) as HTMLInputElement;
    const modelInput = container!.querySelector(
      'input[data-field="model"]'
    ) as HTMLInputElement;

    expect(providerSelect).toBeTruthy();
    expect(Array.from(providerSelect.options).map((o) => o.value)).toEqual([
      'subq-savant',
      'nvidia-nim'
    ]);
    expect(providerSelect.value).toBe('subq-savant');
    expect(modelInput.value).toBe('subq-savant-1.5');

    const setSelectValue = (select: HTMLSelectElement, val: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLSelectElement.prototype,
        'value'
      )?.set;
      setter?.call(select, val);
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    };

    act(() => {
      setSelectValue(providerSelect, 'nvidia-nim');
    });
    expect(endpointInput.value).toBe(
      'https://integrate.api.nvidia.com/v1/chat/completions'
    );
    expect(modelInput.value).toBe('thinkingmachines/inkling-2-mini');

    // Switching back restores previous SubQ settings cleanly
    act(() => {
      setSelectValue(providerSelect, 'subq-savant');
    });
    expect(endpointInput.value).toBe('https://api.subq.ai/v1/chat/completions');
    expect(modelInput.value).toBe('subq-savant-1.5');
  });

  it('exports directly via extension Blob URL from storage.local and surfaces detailed errors on failure', async () => {
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:chrome-extension://ext/export-1');
    URL.revokeObjectURL = vi.fn();

    try {
      const now = Date.now();
      mocks.storageGetMock.mockImplementation(async (keys?: unknown) => {
        const keyStr = typeof keys === 'string' ? keys : '';
        if (keyStr === 'webgent_sessions_index_v1') {
          return {
            webgent_sessions_index_v1: {
              schemaVersion: '1.0.0',
              activeSessionId: 'ses-1',
              sessions: [
                {
                  schemaVersion: '1.0.0',
                  sessionId: 'ses-1',
                  title: 'Alpha Crawl',
                  createdAt: now,
                  updatedAt: now,
                  messageCount: 0,
                  pageContextCount: 0,
                  traceCount: 0
                }
              ]
            }
          };
        }
        if (keyStr === 'webgent_session_ses-1') {
          return {
            'webgent_session_ses-1': {
              schemaVersion: '1.0.0',
              sessionId: 'ses-1',
              title: 'Alpha Crawl',
              createdAt: now,
              updatedAt: now,
              sharedTabIds: [],
              messages: [],
              planTree: [],
              pageContexts: [],
              traceLog: []
            }
          };
        }
        return {};
      });

      await act(async () => {
        root = createRoot(container!);
        root.render(
          <RecoilRoot>
            <OptionsApp />
          </RecoilRoot>
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      const exportBtn = Array.from(container!.querySelectorAll('button')).find(
        (b) => b.textContent === 'Export'
      ) as HTMLButtonElement;
      expect(exportBtn).toBeTruthy();

      await act(async () => {
        exportBtn.click();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mocks.sendMessageMock).toHaveBeenCalledWith({
        type: 'FLUSH_SESSIONS_OPT'
      });
      expect(mocks.downloadMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'blob:chrome-extension://ext/export-1',
          saveAs: false
        })
      );
      expect(container!.textContent).toContain('EXPORTED');

      // Now simulate no stored index and a failing RPC export response -> shows detailed ERR reason
      mocks.storageGetMock.mockResolvedValue({});
      const origImpl = mocks.sendMessageMock.getMockImplementation();
      mocks.sendMessageMock.mockImplementation(async (msg: { type: string }) => {
        if (msg.type === 'EXPORT_SESSIONS_OPT') {
          return { ok: false, filename: 'fail.json', error: 'Disk full' };
        }
        return origImpl ? origImpl(msg) : { ok: true };
      });

      await act(async () => {
        exportBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(container!.textContent).toContain('ERR: Disk full');
      if (origImpl) mocks.sendMessageMock.mockImplementation(origImpl);
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }
  });

  it('renders Capabilities & Suggested Tools column tab and handles suggestion approvals', async () => {
    await act(async () => {
      root = createRoot(container!);
      root.render(
        <RecoilRoot>
          <OptionsApp />
        </RecoilRoot>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const capTabBtn = Array.from(container!.querySelectorAll('button.nav-tab')).find((b) =>
      b.textContent?.includes('Capabilities')
    ) as HTMLButtonElement;
    expect(capTabBtn).toBeTruthy();
    expect(capTabBtn.textContent).toContain('(1 suggested)');

    act(() => {
      capTabBtn.click();
    });

    expect(container!.textContent).toContain('Document Parsers & Search');
    expect(container!.textContent).toContain('XML / Sitemap Parser');
    expect(container!.textContent).toContain('calculator');
    expect(container!.textContent).toContain('Compute weighted shares cleanly');

    const approveBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent === 'Approve'
    ) as HTMLButtonElement;
    expect(approveBtn).toBeTruthy();

    await act(async () => {
      approveBtn.click();
      await Promise.resolve();
    });

    expect(mocks.sendMessageMock).toHaveBeenCalledWith({
      type: 'RESPOND_TOOL_SUGGESTION',
      suggestionId: 'sug-calc',
      action: 'approve'
    });
  });

  it('renders Data Vault tab, adds personal entries without displaying raw values until revealed', async () => {
    await act(async () => {
      root = createRoot(container!);
      root.render(
        <RecoilRoot>
          <OptionsApp />
        </RecoilRoot>
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const vaultTabBtn = Array.from(container!.querySelectorAll('button.nav-tab')).find((b) =>
      b.textContent?.includes('Vault')
    ) as HTMLButtonElement;
    expect(vaultTabBtn).toBeTruthy();
    expect(vaultTabBtn.textContent).toContain('(1)');

    act(() => {
      vaultTabBtn.click();
    });

    expect(container!.textContent).toContain('Full Name');
    expect(container!.textContent).toContain('v-name-1');
    expect(container!.textContent).not.toContain('Alice Secret');

    const revealBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent === 'Reveal'
    ) as HTMLButtonElement;
    await act(async () => {
      revealBtn.click();
      await Promise.resolve();
    });
    expect(container!.textContent).toContain('Alice Secret');

    const labelInput = container!.querySelector('input[data-vault-field="label"]') as HTMLInputElement;
    const descInput = container!.querySelector('input[data-vault-field="desc"]') as HTMLInputElement;
    const tagsInput = container!.querySelector('input[data-vault-field="tags"]') as HTMLInputElement;
    const valueInput = container!.querySelector('input[data-vault-field="value"]') as HTMLInputElement;

    act(() => {
      setInputValue(labelInput, 'Age');
      setInputValue(descInput, 'Users age in years');
      setInputValue(tagsInput, 'age, personal');
      setInputValue(valueInput, '29');
    });

    const form = labelInput.closest('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.sendMessageMock).toHaveBeenCalledWith({
      type: 'SAVE_VAULT_TEXT_ENTRY',
      label: 'Age',
      desc: 'Users age in years',
      tags: ['age', 'personal'],
      value: '29'
    });
  });
});
