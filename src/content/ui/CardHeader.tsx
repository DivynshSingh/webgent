import type { PointerEvent, RefObject } from 'react';
import { memo } from 'react';
import { useRecoilState, useRecoilValue } from 'recoil';
import { agentApi, useWebgentActions } from './actions.js';
import { headerStatusSelector, sidePanelOpenAtom } from './state.js';

interface CardHeaderProps {
  shadowRootRef: RefObject<ShadowRoot | null>;
  isDragging?: boolean;
  onStartHeaderDrag: (e: PointerEvent<HTMLDivElement>) => void;
  onCollapse: () => void;
}

export const CardHeader = memo(function CardHeader({
  shadowRootRef,
  isDragging = false,
  onStartHeaderDrag,
  onCollapse
}: CardHeaderProps) {
  const [sidePanelOpen, setSidePanelOpen] = useRecoilState(sidePanelOpenAtom);
  const status = useRecoilValue(headerStatusSelector);
  const actions = useWebgentActions(shadowRootRef);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, .wg-badge, .wg-rz')) return;
    onStartHeaderDrag(e);
  };

  return (
    <div
      className={`wg-header${isDragging ? ' dragging' : ''}`}
      onPointerDown={handlePointerDown}
    >
      <div className="wg-brand">
        <button
          type="button"
          className={`wg-icon-btn${sidePanelOpen ? ' active' : ''}`}
          title="Menu"
          onClick={(e) => {
            e.stopPropagation();
            setSidePanelOpen((prev) => !prev);
          }}
        >
          ☰
        </button>
        <span className="wg-title">Webgent</span>
        <span
          className={`wg-badge${status.configured ? '' : ' warn'}`}
          title={status.modelTitle}
          onClick={(e) => {
            e.stopPropagation();
            if (!status.configured) {
              void agentApi.openOptions();
            }
          }}
        >
          {status.modelLabel}
        </span>
      </div>

      <div className="wg-header-actions">
        <button
          type="button"
          className="wg-icon-btn"
          title="New session"
          onClick={(e) => {
            e.stopPropagation();
            void actions.createNewSession(false);
          }}
        >
          +
        </button>
        <button
          type="button"
          className="wg-icon-btn"
          title="Export JSON"
          onClick={(e) => {
            e.stopPropagation();
            void actions.exportSession(status.activeSessionId);
          }}
        >
          ↓
        </button>
        <button
          type="button"
          className="wg-icon-btn"
          title="Clear"
          onClick={(e) => {
            e.stopPropagation();
            void actions.clearChat();
          }}
        >
          ↺
        </button>
        <button
          type="button"
          className="wg-icon-btn"
          title="Collapse"
          onClick={(e) => {
            e.stopPropagation();
            onCollapse();
          }}
        >
          −
        </button>
      </div>
    </div>
  );
});
