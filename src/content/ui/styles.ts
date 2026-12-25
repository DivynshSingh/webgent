import type { KeyboardEvent } from 'react';
import type { CardPrefs } from '../../shared/types.js';
import { CRT_TV_STYLES } from '../crtTv.js';

export const DEFAULT_CARD_PREFS: CardPrefs = {
  expanded: false,
  x: null,
  y: null,
  width: 396,
  height: 520
};

export const MIN_CARD_W = 310;
export const MIN_CARD_H = 360;

export const EMPTY_CUES = [
  'Drop a command into the feed.',
  'Tape is rolling. State your cue.',
  'Static cleared. Ready for next cue.',
  'Point the beam at this page.',
  'Scan, follow links, keep the signal.',
  'Signal locked. Feed the next prompt.',
  'Quiet phosphor. Waiting on your cue.',
  'Empty channel. Ask what lives here.'
] as const;

export const TAB_GROUP_COLOR_MAP: Record<string, string> = {
  grey: '#8d95a2',
  blue: '#6da3d8',
  red: '#cf7478',
  yellow: '#d2b464',
  green: '#78b88e',
  pink: '#c982ab',
  purple: '#9d87cf',
  cyan: '#6db8c4',
  orange: '#cf9163'
};

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function pickEmptyCue(exclude?: string): string {
  const pool = EMPTY_CUES.filter((c) => c !== exclude);
  const idx = Math.floor(Math.random() * pool.length);
  return pool[idx] ?? EMPTY_CUES[0];
}

export function isEditableTarget(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if ((el as HTMLElement).isContentEditable) return true;
  const shadow = (el as HTMLElement).shadowRoot;
  if (shadow?.activeElement) return isEditableTarget(shadow.activeElement);
  return false;
}

export function stopHostKeyPropagation(e: KeyboardEvent<HTMLElement>): void {
  e.stopPropagation();
  e.nativeEvent.stopPropagation();
}

export const UI_STYLES = `
:host {
  all: initial;
  font-family: "IBM Plex Mono", "JetBrains Mono", "SFMono-Regular", Consolas, ui-monospace, monospace;
  color: #d4d7dc;
  font-size: 12px;
  line-height: 1.5;
}

* {
  box-sizing: border-box;
}

.wg-highlights {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483645;
}

.wg-hl-box {
  position: fixed;
  border: 1px solid #d4d7dc;
  background: rgba(212, 215, 220, 0.12);
  border-radius: 2px;
  box-shadow: 0 0 0 1px rgba(11, 12, 14, 0.8);
  transition: opacity 0.2s ease;
}

.wg-anchor {
  position: fixed;
  z-index: 2147483647;
  user-select: none;
}

@keyframes wg-rec {
  0% { opacity: 1; }
  50% { opacity: 0.25; }
  100% { opacity: 1; }
}

${CRT_TV_STYLES}

/* Expanded CRT monitor chassis */
.wg-card {
  position: relative;
  width: 396px;
  max-width: calc(100vw - 20px);
  height: 520px;
  max-height: calc(100vh - 20px);
  display: flex;
  flex-direction: column;
  border-radius: 5px;
  background: radial-gradient(ellipse at 50% 35%, #181a1e 0%, #101114 100%);
  border: 1px solid #2e3239;
  box-shadow:
    inset 0 0 28px rgba(0, 0, 0, 0.65),
    inset 0 1px 0 rgba(255, 255, 255, 0.05),
    0 24px 60px rgba(0, 0, 0, 0.75);
  overflow: hidden;
  transition: border-color 0.15s ease;
}

.wg-card:hover {
  border-color: #464b54;
}

/* Subtle CRT scanline + phosphor grid overlay */
.wg-card::after {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: repeating-linear-gradient(
    0deg,
    rgba(255, 255, 255, 0.018) 0px,
    rgba(255, 255, 255, 0.018) 1px,
    transparent 1px,
    transparent 3px
  );
  z-index: 8;
}

/* Resize edges & corners */
.wg-rz {
  position: absolute;
  z-index: 10;
}

.wg-rz-n { top: 0; left: 10px; right: 10px; height: 5px; cursor: ns-resize; }
.wg-rz-s { bottom: 0; left: 10px; right: 10px; height: 5px; cursor: ns-resize; }
.wg-rz-w { left: 0; top: 10px; bottom: 10px; width: 5px; cursor: ew-resize; }
.wg-rz-e { right: 0; top: 10px; bottom: 10px; width: 5px; cursor: ew-resize; }

.wg-rz-nw { top: 0; left: 0; width: 11px; height: 11px; cursor: nwse-resize; }
.wg-rz-ne { top: 0; right: 0; width: 11px; height: 11px; cursor: nesw-resize; }
.wg-rz-sw { bottom: 0; left: 0; width: 11px; height: 11px; cursor: nesw-resize; }
.wg-rz-se { bottom: 0; right: 0; width: 11px; height: 11px; cursor: nwse-resize; }

.wg-rz-nw::after {
  content: "";
  position: absolute;
  top: 3px;
  left: 3px;
  width: 6px;
  height: 6px;
  border-top: 1.5px solid #525761;
  border-left: 1.5px solid #525761;
}

.wg-rz-se::after {
  content: "";
  position: absolute;
  bottom: 3px;
  right: 3px;
  width: 6px;
  height: 6px;
  border-bottom: 1.5px solid #525761;
  border-right: 1.5px solid #525761;
}

.wg-header {
  position: relative;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  background: #16181c;
  border-bottom: 1px solid #272a30;
  cursor: grab;
  flex-shrink: 0;
}

.wg-header.dragging {
  cursor: grabbing;
}

.wg-brand {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.wg-title {
  font-weight: 700;
  font-size: 11px;
  color: #eceef1;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.wg-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 3px;
  background: #1f2227;
  border: 1px solid #32363e;
  color: #9ba1ab;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 120px;
}

.wg-badge.warn {
  border-color: #6b5633;
  color: #d4a359;
  cursor: pointer;
}

.wg-header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.wg-icon-btn {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: #8b919a;
  width: 24px;
  height: 24px;
  border-radius: 3px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-family: inherit;
  font-size: 12px;
  transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}

.wg-icon-btn:hover,
.wg-icon-btn.active {
  background: #22252a;
  border-color: #343841;
  color: #eceef1;
}

/* Main shell holding side panel + main pane */
.wg-body-shell {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.wg-main-pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.wg-side-backdrop {
  position: absolute;
  inset: 0;
  z-index: 5;
  background: rgba(5, 6, 8, 0.52);
}

.wg-side-backdrop.hidden {
  display: none;
}

.wg-side-panel {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 224px;
  max-width: 82%;
  z-index: 6;
  background: #101114;
  border-right: 1px solid #2e3239;
  box-shadow: 8px 0 24px rgba(0, 0, 0, 0.65);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.wg-side-panel.hidden {
  display: none;
}

.wg-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-bottom: 1px solid #22252b;
  background: #14161a;
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #8b919a;
  flex-shrink: 0;
}

.wg-side-sessions {
  flex: 1;
  overflow-y: auto;
  padding: 6px 10px;
  scrollbar-width: thin;
  scrollbar-color: #2c3037 transparent;
}

.wg-side-footer {
  padding: 8px 10px;
  border-top: 1px solid #22252b;
  background: #14161a;
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex-shrink: 0;
}

.wg-side-nav-btn {
  appearance: none;
  width: 100%;
  text-align: left;
  border: 1px solid #2b2f36;
  background: #181a1f;
  color: #d4d7dc;
  border-radius: 3px;
  padding: 6px 8px;
  font-family: inherit;
  font-size: 10.5px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wg-side-nav-btn:hover,
.wg-side-nav-btn.active {
  border-color: #5b616c;
  background: #22252b;
  color: #ffffff;
}

.wg-status-strip {
  position: relative;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 11px;
  background: #121316;
  border-bottom: 1px solid #22252b;
  font-size: 10.5px;
  color: #7c828c;
  letter-spacing: 0.04em;
  flex-shrink: 0;
}

.wg-status-text {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-transform: uppercase;
}

@keyframes wg-spin {
  to {
    transform: rotate(360deg);
  }
}

.wg-spinner {
  width: 9px;
  height: 9px;
  border: 1.5px solid rgba(132, 204, 158, 0.25);
  border-top-color: #84cc9e;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
  animation: wg-spin 0.75s linear infinite;
}

.wg-tab-share-pill {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: 3px;
  padding: 1px 6px;
  font-family: inherit;
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  cursor: pointer;
  white-space: nowrap;
}

.wg-tab-share-pill.muted {
  border: 1px solid #6b3b3f;
  background: #221416;
  color: #d89297;
}

.wg-tab-share-pill.shared {
  border: 1px solid #385744;
  background: #14221a;
  color: #84cc9e;
}

.wg-tab-share-pill:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.wg-tab-share-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex-shrink: 0;
}

.wg-knowledge-btn {
  appearance: none;
  border: 1px solid #2c3037;
  background: #181a1e;
  color: #a1a7b0;
  border-radius: 3px;
  padding: 1px 6px;
  font-family: inherit;
  font-size: 10px;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.wg-knowledge-btn:hover,
.wg-knowledge-btn.active {
  border-color: #636975;
  color: #eceef1;
  background: #23262d;
}

.wg-strip-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.wg-msg-prov {
  margin-top: 5px;
  padding-top: 4px;
  border-top: 1px solid #23262c;
  font-family: "IBM Plex Mono", "JetBrains Mono", "SFMono-Regular", ui-monospace, monospace;
  font-size: 9.5px;
  color: #6c727c;
  letter-spacing: 0.02em;
}

.wg-plan-row {
  padding: 3px 0;
  color: #c7ccd4;
  font-size: 11px;
}

.wg-plan-row.done {
  color: #8b919a;
}

.wg-plan-row.active {
  color: #eceef1;
}

.wg-ses-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 0;
  border-bottom: 1px solid #202329;
}

.wg-ses-row:last-child {
  border-bottom: none;
}

.wg-ses-meta {
  min-width: 0;
  flex: 1;
  cursor: pointer;
}

.wg-ses-title {
  color: #eceef1;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wg-ses-sub {
  color: #7c828c;
  font-size: 9.5px;
}

.wg-ses-btns {
  display: flex;
  gap: 3px;
  flex-shrink: 0;
}

.wg-mini-btn {
  appearance: none;
  border: 1px solid #2c3038;
  background: #1a1c21;
  color: #c7ccd4;
  border-radius: 2px;
  padding: 2px 5px;
  font-family: inherit;
  font-size: 9.5px;
  text-transform: uppercase;
  cursor: pointer;
}

.wg-mini-btn:hover {
  border-color: #636975;
  color: #ffffff;
}

.wg-knowledge-drawer {
  position: relative;
  z-index: 3;
  padding: 8px 11px;
  background: #0d0e11;
  border-bottom: 1px solid #272a30;
  max-height: 156px;
  overflow-y: auto;
  font-size: 11px;
  flex-shrink: 0;
}

.wg-knowledge-drawer.hidden {
  display: none;
}

.wg-live-steps {
  position: relative;
  z-index: 3;
  padding: 6px 11px;
  background: #101215;
  border-top: 1px solid #22252b;
  max-height: 112px;
  overflow-y: auto;
  font-size: 10.5px;
  flex-shrink: 0;
}

.wg-live-steps.hidden {
  display: none;
}

.wg-step-line {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 1.5px 0;
  color: #9ba1ab;
  font-family: "IBM Plex Mono", "JetBrains Mono", "SFMono-Regular", ui-monospace, monospace;
  font-size: 10px;
}

.wg-step-line.failed {
  color: #c98a8e;
}

.wg-step-line.running {
  color: #84cc9e;
}

.wg-steps-box {
  margin-bottom: 6px;
  border: 1px solid #262930;
  background: #111317;
  border-radius: 3px;
  padding: 4px 7px;
}

.wg-steps-toggle {
  appearance: none;
  border: none;
  background: transparent;
  padding: 0;
  color: #8b919a;
  font-family: "IBM Plex Mono", "JetBrains Mono", "SFMono-Regular", ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.wg-steps-toggle:hover {
  color: #eceef1;
}

.wg-steps-list {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid #202329;
}

.wg-steps-list.hidden {
  display: none;
}

.wg-agent-tip {
  margin-top: 7px;
  padding: 7px 9px;
  border: 1px dashed #4a4f59;
  border-radius: 3px;
  background: #191a1f;
  font-family: "IBM Plex Mono", "JetBrains Mono", "SFMono-Regular", ui-monospace, monospace;
  font-size: 10.5px;
  color: #c7ccd4;
}

.wg-tip-head {
  font-size: 9.5px;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: #d4a359;
  margin-bottom: 3px;
}

.wg-tip-chain {
  color: #7c828c;
  font-size: 9.5px;
  margin: 3px 0 6px;
}

.wg-tip-actions {
  display: flex;
  gap: 6px;
  align-items: center;
}

.wg-messages {
  position: relative;
  z-index: 1;
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  user-select: text;
  scrollbar-width: thin;
  scrollbar-color: #2c3037 transparent;
}

.wg-empty {
  margin: auto 0;
  text-align: center;
  color: #7b818b;
  font-size: 12px;
  letter-spacing: 0.02em;
  padding: 0 18px;
}

.wg-msg {
  padding: 8px 10px;
  border-radius: 4px;
  word-break: break-word;
  white-space: pre-wrap;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  font-size: 12.5px;
  line-height: 1.5;
}

.wg-msg.user {
  align-self: flex-end;
  max-width: 86%;
  background: #25282e;
  border: 1px solid #393e47;
  color: #f1f3f5;
}

.wg-msg.assistant {
  align-self: flex-start;
  max-width: 96%;
  background: #16181c;
  border: 1px solid #282c33;
  color: #d7dade;
  white-space: normal;
}

.wg-md > :first-child {
  margin-top: 0;
}

.wg-md > :last-child {
  margin-bottom: 0;
}

.wg-md p {
  margin: 0 0 6px;
}

.wg-md h1,
.wg-md h2,
.wg-md h3,
.wg-md h4 {
  margin: 8px 0 4px;
  font-size: 12.5px;
  font-weight: 700;
  color: #eef1f5;
  letter-spacing: 0.01em;
}

.wg-md h1 {
  font-size: 13.5px;
}

.wg-md ul,
.wg-md ol {
  margin: 4px 0 6px;
  padding-left: 18px;
}

.wg-md li {
  margin: 2px 0;
}

.wg-md code {
  font-family: "IBM Plex Mono", "JetBrains Mono", "SFMono-Regular", ui-monospace, monospace;
  font-size: 11px;
  padding: 1px 4px;
  border-radius: 2px;
  background: #0d0e11;
  border: 1px solid #272b32;
  color: #e4e7ec;
}

.wg-md pre {
  margin: 6px 0;
  padding: 7px 9px;
  border-radius: 3px;
  background: #0d0e11;
  border: 1px solid #272b32;
  overflow-x: auto;
}

.wg-md pre code {
  border: none;
  padding: 0;
  background: transparent;
}

.wg-md blockquote {
  margin: 6px 0;
  padding: 2px 8px;
  border-left: 2px solid #484d57;
  color: #9ba1ab;
}

.wg-md a {
  color: #84cc9e;
  text-decoration: underline;
  word-break: break-all;
}

.wg-md table {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  border-collapse: collapse;
  margin: 6px 0;
  font-size: 11.5px;
}

.wg-md th,
.wg-md td {
  border: 1px solid #2e3239;
  padding: 4px 7px;
  text-align: left;
  vertical-align: top;
}

.wg-md th {
  background: #1f2228;
  color: #eef1f5;
  font-weight: 600;
}

.wg-md tr:nth-child(even) td {
  background: rgba(255, 255, 255, 0.02);
}

.wg-msg.status {
  align-self: flex-start;
  max-width: 96%;
  background: transparent;
  border-left: 2px solid #484d57;
  border-radius: 0;
  color: #8c929c;
  font-family: "IBM Plex Mono", "JetBrains Mono", "SFMono-Regular", ui-monospace, monospace;
  font-size: 10.5px;
  padding: 2px 8px;
}

.wg-msg.error {
  align-self: flex-start;
  max-width: 96%;
  background: #1d1516;
  border: 1px solid #523033;
  color: #d8a5a8;
}

.wg-composer {
  position: relative;
  z-index: 3;
  padding: 9px 11px;
  border-top: 1px solid #272a30;
  background: #131518;
  display: flex;
  align-items: flex-end;
  gap: 8px;
  flex-shrink: 0;
}

.wg-input {
  flex: 1;
  min-height: 36px;
  max-height: 104px;
  resize: none;
  border-radius: 3px;
  border: 1px solid #2c3038;
  background: #0d0e11;
  color: #eceef1;
  padding: 7px 9px;
  font-family: inherit;
  font-size: 12px;
  line-height: 1.4;
  outline: none;
}

.wg-input::placeholder {
  color: #5a606a;
}

.wg-input:focus {
  border-color: #636975;
}

.wg-btn {
  appearance: none;
  height: 36px;
  border: 1px solid #353942;
  background: #202328;
  color: #eceef1;
  border-radius: 3px;
  padding: 0 12px;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  cursor: pointer;
  flex-shrink: 0;
}

.wg-btn:hover {
  background: #2a2e35;
  border-color: #565c66;
}

.wg-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.wg-btn.danger {
  border-color: #5e383b;
  background: #2b1a1c;
  color: #dfb2b5;
}

.wg-k-item {
  padding: 6px 0;
  border-bottom: 1px solid #22252b;
}

.wg-k-item:last-child {
  border-bottom: none;
}

.wg-k-title {
  color: #e5e7eb;
  font-weight: 600;
}

.wg-k-meta {
  color: #7c828c;
  font-size: 10px;
  word-break: break-all;
}

.wg-k-summary {
  color: #a9afb8;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
  margin-top: 3px;
}

/* In-card Settings: Tab Sharing Page */
.wg-tab-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.wg-tab-view.hidden,
.wg-chat-view.hidden {
  display: none;
}

.wg-chat-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.wg-tab-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 11px;
  background: #121316;
  border-bottom: 1px solid #22252b;
  flex-shrink: 0;
}

.wg-tab-list {
  flex: 1;
  overflow-y: auto;
  padding: 10px 11px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  scrollbar-width: thin;
  scrollbar-color: #2c3037 transparent;
}

.wg-tab-sec-title {
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #8b919a;
  margin-bottom: 6px;
}

.wg-tab-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  margin-bottom: 5px;
  border-radius: 3px;
  background: #15171b;
  border: 1px solid #262930;
}

.wg-tab-item.muted {
  background: #101114;
  border-color: #22242a;
  opacity: 0.85;
}

.wg-tab-info {
  min-width: 0;
  flex: 1;
}

.wg-tab-title {
  color: #e5e7eb;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wg-tab-url {
  color: #6f757f;
  font-size: 9.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wg-share-toggle-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  padding: 1.5px;
  flex-shrink: 0;
}

.wg-share-toggle-wrap.syncing {
  overflow: hidden;
  box-shadow: 0 0 8px rgba(132, 204, 158, 0.38);
}

.wg-share-toggle-wrap.syncing.is-muted {
  box-shadow: 0 0 8px rgba(201, 138, 142, 0.38);
}

.wg-share-toggle-wrap.syncing::before {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 120px;
  height: 120px;
  margin-top: -60px;
  margin-left: -60px;
  background: conic-gradient(
    from 0deg,
    transparent 0deg 210deg,
    rgba(132, 204, 158, 0.92) 305deg,
    rgba(220, 255, 232, 0.98) 350deg,
    transparent 360deg
  );
  animation: wg-clockwise-glow 0.9s linear infinite;
  pointer-events: none;
}

.wg-share-toggle-wrap.syncing.is-muted::before {
  background: conic-gradient(
    from 0deg,
    transparent 0deg 210deg,
    rgba(201, 138, 142, 0.92) 305deg,
    rgba(255, 218, 222, 0.98) 350deg,
    transparent 360deg
  );
}

.wg-share-toggle-wrap > .wg-share-toggle {
  position: relative;
  z-index: 1;
}

@keyframes wg-clockwise-glow {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.wg-share-toggle {
  appearance: none;
  border: 1px solid #3c424c;
  background: #1f2329;
  color: #84cc9e;
  border-radius: 3px;
  padding: 3px 7px;
  font-family: inherit;
  font-size: 9.5px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  cursor: pointer;
  flex-shrink: 0;
}

.wg-share-toggle.muted {
  border-color: #4b3336;
  background: #1c1415;
  color: #c98a8e;
}

.wg-tab-item.syncing {
  border-color: rgba(132, 204, 158, 0.45);
}

.wg-tab-item.syncing.is-muted {
  border-color: rgba(201, 138, 142, 0.45);
}

.wg-mini-search {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #2b2f36;
  background: #121418;
  color: #dcdfe5;
  border-radius: 4px;
  padding: 5px 8px;
  font-family: inherit;
  font-size: 10.5px;
  outline: none;
}

.wg-mini-search:focus {
  border-color: #545b66;
}

.wg-mini-search::placeholder {
  color: #6b727d;
}

.wg-side-search-wrap {
  padding: 6px 8px 4px;
  border-bottom: 1px solid #23262c;
}

.wg-ses-title-input {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #545b66;
  background: #101215;
  color: #eef1f5;
  border-radius: 3px;
  padding: 2px 5px;
  font-family: inherit;
  font-size: 11px;
  outline: none;
}

.wg-tab-search-wrap {
  padding: 8px 12px 0;
}

.wg-tab-group {
  border: 1px solid #272b32;
  border-radius: 4px;
  background: #16181c;
  overflow: hidden;
}

.wg-tab-group-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 9px;
  border: none;
  background: #1b1e23;
  color: #d6dae2;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}

.wg-tab-group-head:hover {
  background: #21252c;
}

.wg-tab-group-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #7c8491;
  flex-shrink: 0;
}

.wg-tab-group-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wg-tab-group-count {
  margin-left: auto;
  color: #828995;
  font-weight: 500;
  font-size: 10px;
  flex-shrink: 0;
}

.wg-tab-group-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 6px 8px 8px;
}

.wg-tab-group-body.hidden {
  display: none;
}

@keyframes wg-dot-wave {
  0%, 80%, 100% {
    transform: translateY(0);
    opacity: 0.35;
  }
  40% {
    transform: translateY(-3px);
    opacity: 1;
  }
}

.wg-waiting-msg {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  color: #84cc9e;
  border-color: #2f3b35;
}

.wg-loader-wave {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.wg-loader-wave > span {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #84cc9e;
  box-shadow: 0 0 6px rgba(132, 204, 158, 0.55);
  animation: wg-dot-wave 1.1s ease-in-out infinite;
}

.wg-loader-wave > span:nth-child(2) {
  animation-delay: 0.16s;
}

.wg-loader-wave > span:nth-child(3) {
  animation-delay: 0.32s;
}

.wg-waiting-label {
  font-size: 10.5px;
  letter-spacing: 0.08em;
  color: #8c969f;
}
`;
