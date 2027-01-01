import { JSDOM } from 'jsdom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: { sendMessage: vi.fn(), onMessage: { addListener: vi.fn() } },
    storage: { local: { get: vi.fn(), set: vi.fn() } }
  }
}));

import { formatCompressedDomForLLM } from '../src/background/agent/parsers/domFormatter.js';
import { executeClickElement, executeEditElement } from '../src/content/domActions.js';
import { DomSession } from '../src/content/domSerializer.js';

function setupDom(html: string, url = 'https://example.com/app'): JSDOM {
  const dom = new JSDOM(html, { url });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    Event: dom.window.Event,
    InputEvent: dom.window.InputEvent
  });
  dom.window.Element.prototype.scrollIntoView = vi.fn();
  return dom;
}

describe('WAI-ARIA Accessibility Tree (AccName, roles, states, Shadow DOM & iframes)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('computes ARIA roles, AccName 1.2 precedence, descriptions, and states', () => {
    setupDom(`
      <html>
        <head><title>Dashboard</title></head>
        <body>
          <header>
            <nav aria-label="Main Navigation">
              <a href="/home" aria-current="page">Home</a>
              <a href="/docs">Docs</a>
            </nav>
          </header>
          <main>
            <h1>System Overview</h1>
            <article>
              <header><h2>Nested Header Is Generic</h2></header>
              <section aria-label="Filters">
                <span id="hidden-lbl" style="display:none">Filter Query</span>
                <span id="filter-help">Type keywords to filter rows</span>
                <input
                  id="q"
                  type="search"
                  aria-labelledby="hidden-lbl"
                  aria-describedby="filter-help"
                  placeholder="ignored placeholder"
                  required
                />
                <label for="env-sel">Environment</label>
                <select id="env-sel">
                  <option value="prod" selected>Production</option>
                  <option value="stg">Staging</option>
                </select>
                <div role="switch" aria-checked="true" tabindex="0">Live Updates</div>
                <button aria-expanded="false">More Options</button>
              </section>
              <img src="/logo.png" alt="" />
              <div role="presentation"><span>Presented Text</span></div>
              <div role="presentation" tabindex="0" aria-label="Focusable Override">Click</div>
              <div role="slider" aria-label="Volume" aria-valuemin="0" aria-valuemax="100" aria-valuenow="75"></div>
            </article>
          </main>
        </body>
      </html>
    `);

    const session = new DomSession();
    const graph = session.scan();
    const formatted = formatCompressedDomForLLM(graph);

    expect(graph.stats.axMode).toBe('wai-aria');
    expect(formatted).toContain('AX_TREE:');

    // Top-level header is banner; header inside article is generic (not duplicated as banner)
    expect(graph.nodes.filter((n) => n.role === 'banner')).toHaveLength(1);
    expect(graph.nodes.find((n) => n.role === 'navigation')?.text).toBe('Main Navigation');
    expect(graph.nodes.find((n) => n.attrs?.current === 'page')?.text).toBe('Home');

    const h1 = graph.nodes.find((n) => n.role === 'heading' && n.attrs?.level === 1);
    expect(h1?.text).toBe('System Overview');

    const region = graph.nodes.find((n) => n.role === 'region');
    expect(region?.text).toBe('Filters');

    // aria-labelledby resolves hidden label & aria-describedby populates description
    const searchbox = graph.nodes.find((n) => n.role === 'searchbox');
    expect(searchbox?.text).toBe('Filter Query');
    expect(searchbox?.attrs?.description).toBe('Type keywords to filter rows');
    expect(searchbox?.attrs?.required).toBe(true);

    const combobox = graph.nodes.find((n) => n.role === 'combobox');
    expect(combobox?.text).toBe('Environment');
    expect(combobox?.attrs?.value).toBe('Production');

    const sw = graph.nodes.find((n) => n.role === 'switch');
    expect(sw?.text).toBe('Live Updates');
    expect(sw?.attrs?.checked).toBe(true);
    expect(sw?.interactive).toBe(true);

    const btn = graph.nodes.find((n) => n.role === 'button');
    expect(btn?.attrs?.expanded).toBe(false);

    // Decorative img alt="" suppressed, presentation on focusable overridden, slider valueText kept
    expect(graph.nodes.some((n) => n.role === 'img')).toBe(false);
    expect(graph.nodes.some((n) => n.text === 'Presented Text')).toBe(true);
    expect(graph.nodes.find((n) => n.text === 'Focusable Override')?.interactive).toBe(true);
    expect(graph.nodes.find((n) => n.role === 'slider')?.attrs?.valueText).toBe('75 (0..100)');
  });

  it('traverses open Shadow DOM and <slot> and executes actions on shadow nodes', () => {
    const dom = setupDom(`
      <html>
        <body>
          <main>
            <x-card>
              <span slot="title">Shadow Article Title</span>
            </x-card>
          </main>
        </body>
      </html>
    `);

    const host = dom.window.document.querySelector('x-card')!;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <article>
        <h2><slot name="title"></slot></h2>
        <button id="shadow-btn" aria-expanded="false">Expand Card</button>
      </article>
    `;

    let shadowClicked = false;
    const shadowBtn = shadow.getElementById('shadow-btn')!;
    shadowBtn.addEventListener('click', () => {
      shadowClicked = true;
      shadowBtn.setAttribute('aria-expanded', 'true');
    });

    const session = new DomSession();
    const graph = session.scan();

    expect(graph.stats.shadowRootsTraversed).toBe(1);
    const titleHeading = graph.nodes.find((n) => n.role === 'heading');
    expect(titleHeading?.text).toBe('Shadow Article Title');
    expect(titleHeading?.attrs?.inShadowDom).toBe(true);

    const btnNode = graph.nodes.find((n) => n.role === 'button' && n.text === 'Expand Card');
    expect(btnNode).toBeDefined();
    expect(btnNode?.attrs?.inShadowDom).toBe(true);

    const clickRes = executeClickElement(session, btnNode!.id);
    expect(clickRes.ok).toBe(true);
    expect(shadowClicked).toBe(true);
    expect(clickRes.message).toContain('expanded=true');

    const formatted = formatCompressedDomForLLM(graph);
    expect(formatted).toContain('shadow');
  });

  it('traverses same-origin iframes and edits controls cross-realm', () => {
    const dom = setupDom(`
      <html>
        <body>
          <main>
            <iframe id="embed" title="Embedded Form"></iframe>
          </main>
        </body>
      </html>
    `);

    const iframe = dom.window.document.getElementById('embed') as HTMLIFrameElement;
    // Populate same-origin iframe document in jsdom
    const iframeDoc = iframe.contentDocument!;
    iframeDoc.open();
    iframeDoc.write(`
      <html>
        <body>
          <label for="frame-input">Coupon Code</label>
          <input id="frame-input" type="text" />
        </body>
      </html>
    `);
    iframeDoc.close();

    const session = new DomSession();
    const graph = session.scan();

    expect(graph.stats.iframesTraversed).toBe(1);
    const frameInput = graph.nodes.find(
      (n) => n.role === 'textbox' && n.text === 'Coupon Code'
    );
    expect(frameInput).toBeDefined();
    expect(frameInput?.attrs?.inIframe).toBe(true);

    const editRes = executeEditElement(session, {
      nodeId: frameInput!.id,
      value: 'SAVE20'
    });
    expect(editRes.ok).toBe(true);
    expect(
      (iframeDoc.getElementById('frame-input') as HTMLInputElement).value
    ).toBe('SAVE20');
  });
});
