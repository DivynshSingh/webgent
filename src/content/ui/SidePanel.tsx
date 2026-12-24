import type { RefObject } from 'react';
import { memo, useEffect, useRef, useState } from 'react';
import { useRecoilState, useRecoilValue } from 'recoil';
import { sendToBg, useWebgentActions } from './actions.js';
import {
  editingSessionIdAtom,
  filteredSessionsSelector,
  mainViewAtom,
  sessionSearchQueryAtom,
  sidePanelOpenAtom
} from './state.js';
import { stopHostKeyPropagation } from './styles.js';

interface RenameInputProps {
  initialTitle: string;
  onCommit: (nextTitle: string) => void;
  onCancel: () => void;
}

function SessionRenameInput({ initialTitle, onCommit, onCancel }: RenameInputProps) {
  const [value, setValue] = useState(initialTitle);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const committedRef = useRef(false);

  useEffect(() => {
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, []);

  const finalize = (save: boolean) => {
    if (committedRef.current) return;
    committedRef.current = true;
    if (save) {
      onCommit(value);
    } else {
      onCancel();
    }
  };

  return (
    <input
      ref={inputRef}
      type="text"
      className="wg-ses-title-input"
      aria-label="Session name"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        stopHostKeyPropagation(e);
        if (e.key === 'Enter') {
          e.preventDefault();
          finalize(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finalize(false);
        }
      }}
      onKeyUp={stopHostKeyPropagation}
      onKeyPress={stopHostKeyPropagation}
      onBlur={() => finalize(true)}
    />
  );
}

interface SidePanelProps {
  shadowRootRef: RefObject<ShadowRoot | null>;
}

export const SidePanel = memo(function SidePanel({ shadowRootRef }: SidePanelProps) {
  const [sidePanelOpen, setSidePanelOpen] = useRecoilState(sidePanelOpenAtom);
  const [mainView, setMainView] = useRecoilState(mainViewAtom);
  const [searchQuery, setSearchQuery] = useRecoilState(sessionSearchQueryAtom);
  const [editingSessionId, setEditingSessionId] = useRecoilState(editingSessionIdAtom);
  const { sessions, totalCount, activeSessionId } = useRecoilValue(
    filteredSessionsSelector
  );
  const actions = useWebgentActions(shadowRootRef);

  const openTabSharing = () => {
    setMainView('tab-sharing');
    setSidePanelOpen(false);
    void actions.loadTabSharing();
  };

  return (
    <>
      <div
        className={`wg-side-backdrop${sidePanelOpen ? '' : ' hidden'}`}
        onClick={() => setSidePanelOpen(false)}
      />
      <aside className={`wg-side-panel${sidePanelOpen ? '' : ' hidden'}`}>
        <div className="wg-side-head">
          <span>Sessions</span>
          <div className="wg-ses-btns">
            <button
              type="button"
              className="wg-mini-btn"
              onClick={() => void actions.createNewSession(true)}
            >
              + New
            </button>
            <button
              type="button"
              className="wg-mini-btn"
              title="Export all sessions JSON"
              onClick={() => void actions.exportSession(undefined)}
            >
              All
            </button>
          </div>
        </div>

        <div className="wg-side-search-wrap">
          <input
            type="search"
            className="wg-mini-search wg-side-search"
            placeholder="Search sessions..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={stopHostKeyPropagation}
            onKeyUp={stopHostKeyPropagation}
            onKeyPress={stopHostKeyPropagation}
          />
        </div>

        <div className="wg-side-sessions">
          {sessions.length === 0 ? (
            <div style={{ color: '#7c828c', fontSize: '10.5px' }}>
              {totalCount === 0 ? 'Empty.' : 'No match.'}
            </div>
          ) : (
            sessions.map((s) => {
              const isActive = s.sessionId === activeSessionId;
              const isEditing = editingSessionId === s.sessionId;
              return (
                <div key={s.sessionId} className="wg-ses-row">
                  <div
                    className="wg-ses-meta"
                    onClick={() => {
                      if (isEditing) return;
                      void actions.switchSession(s.sessionId);
                    }}
                  >
                    {isEditing ? (
                      <SessionRenameInput
                        initialTitle={s.title}
                        onCommit={(nextTitle) =>
                          actions.renameSession(s.sessionId, nextTitle, s.title)
                        }
                        onCancel={() => setEditingSessionId(null)}
                      />
                    ) : (
                      <div className="wg-ses-title">
                        {isActive ? '▶ ' : ''}
                        {s.title}
                      </div>
                    )}
                    <div className="wg-ses-sub">
                      {s.messageCount} msgs · {s.traceCount} trace
                    </div>
                  </div>

                  <div className="wg-ses-btns">
                    <button
                      type="button"
                      className="wg-mini-btn wg-ses-rename-btn"
                      title="Rename"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingSessionId(s.sessionId);
                      }}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="wg-mini-btn"
                      title="Export JSON"
                      onClick={(e) => {
                        e.stopPropagation();
                        void actions.exportSession(s.sessionId);
                      }}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="wg-mini-btn"
                      title="Delete"
                      onClick={(e) => {
                        e.stopPropagation();
                        void actions.deleteSession(s.sessionId);
                      }}
                    >
                      ×
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="wg-side-footer">
          <button
            type="button"
            className={`wg-side-nav-btn${mainView === 'chat' ? ' active' : ''}`}
            onClick={() => {
              setMainView('chat');
              setSidePanelOpen(false);
            }}
          >
            Chat
          </button>
          <button
            type="button"
            className={`wg-side-nav-btn${mainView === 'tab-sharing' ? ' active' : ''}`}
            onClick={openTabSharing}
          >
            Settings
          </button>
          <button
            type="button"
            className="wg-side-nav-btn"
            onClick={() => void sendToBg({ type: 'OPEN_OPTIONS' })}
          >
            Deck ↗
          </button>
        </div>
      </aside>
    </>
  );
});
