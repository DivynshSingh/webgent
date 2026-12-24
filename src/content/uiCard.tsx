import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { RecoilRoot } from 'recoil';
import type { UiSnapshot } from '../shared/types.js';
import { WEBGENT_ROOT_ATTR } from './domSerializer.js';
import type { HighlightRect } from './ui/state.js';
import { UI_STYLES } from './ui/styles.js';
import {
  WebgentApp,
  type WebgentBridge,
  type WebgentBridgeCommand,
  type WebgentBridgeListener
} from './ui/WebgentApp.js';

export class WebgentCardUI {
  private host: HTMLDivElement;
  private shadow: ShadowRoot;
  private shadowRootRef: { current: ShadowRoot | null };
  private mountEl: HTMLDivElement;
  private reactRoot: Root;
  private listeners = new Set<WebgentBridgeListener>();

  constructor() {
    this.host = document.createElement('div');
    this.host.setAttribute(WEBGENT_ROOT_ATTR, 'true');
    this.shadow = this.host.attachShadow({ mode: 'closed' });
    this.shadowRootRef = { current: this.shadow };

    const styleEl = document.createElement('style');
    styleEl.textContent = UI_STYLES;
    this.shadow.appendChild(styleEl);

    this.mountEl = document.createElement('div');
    this.shadow.appendChild(this.mountEl);

    const parent = document.documentElement ?? document.body;
    if (parent && !this.host.isConnected) {
      parent.appendChild(this.host);
    }

    const bridge: WebgentBridge = {
      subscribe: (listener) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      }
    };

    this.reactRoot = createRoot(this.mountEl);
    flushSync(() => {
      this.reactRoot.render(
        <RecoilRoot>
          <WebgentApp
            shadowRootRef={this.shadowRootRef}
            hostEl={this.host}
            bridge={bridge}
          />
        </RecoilRoot>
      );
    });
  }

  private emit(cmd: WebgentBridgeCommand): void {
    flushSync(() => {
      for (const listener of this.listeners) {
        listener(cmd);
      }
    });
  }

  applyStoredSize(width: number, height: number): void {
    this.emit({ type: 'storedSize', width, height });
  }

  setExpanded(expanded: boolean, focusInput = true): void {
    this.emit({ type: 'setExpanded', expanded, focusInput });
  }

  toggleExpanded(force?: boolean): void {
    this.emit({
      type: 'toggleExpanded',
      ...(force !== undefined ? { force } : {})
    });
  }

  updateSnapshot(snapshot: UiSnapshot): void {
    this.emit({ type: 'snapshot', snapshot });
  }

  flashHighlights(rects: HighlightRect[]): void {
    this.emit({ type: 'highlights', rects });
  }

  destroy(): void {
    this.reactRoot.unmount();
    this.listeners.clear();
    this.host.remove();
  }
}
