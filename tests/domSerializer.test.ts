import { JSDOM } from 'jsdom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('webextension-polyfill', () => ({
  default: {
    runtime: { sendMessage: vi.fn(), onMessage: { addListener: vi.fn() } },
    storage: { local: { get: vi.fn(), set: vi.fn() } }
  }
}));

import {
  executeApplyPageStyle,
  executeClickElement,
  executeEditElement,
  executeFindInPage
} from '../src/content/domActions.js';
import { DomSession, WEBGENT_ROOT_ATTR } from '../src/content/domSerializer.js';

function setupDom(html: string, url = 'https://example.com/eng'): JSDOM {
  const dom = new JSDOM(html, { url });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    HTMLStyleElement: dom.window.HTMLStyleElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    Event: dom.window.Event,
    InputEvent: dom.window.InputEvent
  });
  // jsdom does not implement scrollIntoView
  dom.window.Element.prototype.scrollIntoView = vi.fn();
  return dom;
}

describe('DomSession & DOM actions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('compresses DOM, excludes <canvas> and Webgent UI root, and redacts passwords', () => {
    setupDom(`
      <html>
        <head><title>Engineering Blog Index</title></head>
        <body>
          <div ${WEBGENT_ROOT_ATTR}="true">
            <button>Internal Webgent Button</button>
            <textarea>Secret prompt</textarea>
          </div>
          <header>
            <h1>Acme Engineering</h1>
          </header>
          <main>
            <div class="wrapper-1"><div class="wrapper-2">
              <article>
                <h2>Distributed Cache Architecture</h2>
                <p>How we scaled our edge cache to 10M RPS with consistent hashing.</p>
                <a href="/eng/distributed-cache">Read Distributed Cache post</a>
              </article>
              <canvas id="chart" width="400" height="200">fallback</canvas>
              <form>
                <input type="text" name="email" placeholder="Work email" value="dev@acme.com" />
                <input type="password" name="pass" value="supersecret123" />
                <button type="submit">Subscribe</button>
              </form>
            </div></div>
          </main>
        </body>
      </html>
    `);

    const session = new DomSession();
    const graph = session.scan();

    expect(graph.title).toBe('Engineering Blog Index');
    expect(graph.rawHtml).toBeUndefined();
    expect(graph.stats.excludedCanvasCount).toBe(1);
    expect(graph.nodes.some((n) => n.tag === 'canvas')).toBe(false);
    expect(graph.nodes.some((n) => n.text.includes('Internal Webgent Button'))).toBe(false);
    expect(graph.nodes.some((n) => n.tag === 'div' && n.text === '')).toBe(false);

    expect(graph.links).toHaveLength(1);
    expect(graph.links[0]?.href).toBe('https://example.com/eng/distributed-cache');
    expect(graph.links[0]?.sameOrigin).toBe(true);

    const passwordNode = graph.nodes.find((n) => n.attrs?.type === 'password');
    expect(passwordNode?.attrs?.value).toBe('[REDACTED]');

    const emailNode = graph.nodes.find((n) => n.attrs?.name === 'email');
    expect(emailNode?.attrs?.value).toBe('dev@acme.com');
  });

  it('finds text in page, edits inputs, and refuses manipulating canvas nodes', () => {
    setupDom(`
      <html>
        <body>
          <main>
            <h1>Search Articles</h1>
            <input id="search" type="text" placeholder="Filter posts" />
            <button id="go">Go</button>
            <p>Scaling WebSockets with Rust and Tokio.</p>
            <canvas id="surface"></canvas>
          </main>
        </body>
      </html>
    `);

    const session = new DomSession();
    const graph = session.scan();

    const findRes = executeFindInPage(session, { query: 'Tokio', highlight: false });
    expect(findRes.ok).toBe(true);
    expect(findRes.matches?.length).toBeGreaterThan(0);
    expect(findRes.matches?.[0]?.snippet).toContain('Tokio');

    const inputNode = graph.nodes.find((n) => n.tag === 'input');
    expect(inputNode).toBeDefined();

    const editRes = executeEditElement(session, {
      nodeId: inputNode!.id,
      value: 'consistent hashing',
      submit: false
    });
    expect(editRes.ok).toBe(true);
    expect((document.getElementById('search') as HTMLInputElement).value).toBe(
      'consistent hashing'
    );

    const btnNode = graph.nodes.find((n) => n.tag === 'button');
    let clicked = false;
    document.getElementById('go')?.addEventListener('click', () => {
      clicked = true;
    });
    const clickRes = executeClickElement(session, btnNode!.id);
    expect(clickRes.ok).toBe(true);
    expect(clicked).toBe(true);
    expect(editRes.beforeHtml).toContain('<input');
    expect(editRes.afterHtml).toContain('value="consistent hashing"');

    const styleRes = executeApplyPageStyle(session, {
      css: 'body { background: #111; color: #eee; }',
      styleId: 'dark-theme'
    });
    expect(styleRes.ok).toBe(true);
    expect(styleRes.beforeHtml).not.toContain('data-webgent-style-id="dark-theme"');
    expect(styleRes.afterHtml).toContain('data-webgent-style-id="dark-theme"');
    expect(styleRes.afterHtml).toContain('background: #111');
  });
});
