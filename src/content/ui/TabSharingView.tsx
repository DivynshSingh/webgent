import type { RefObject } from 'react';
import { memo, useMemo } from 'react';
import { useRecoilState, useRecoilValue } from 'recoil';
import type { SharedTabEntry } from '../../shared/types.js';
import { useWebgentActions } from './actions.js';
import {
  collapsedGroupKeysAtom,
  mainViewAtom,
  pendingSyncTabIdsAtom,
  supportsTabGroupsAtom,
  tabSearchQueryAtom,
  tabSharingPartitionedSelector
} from './state.js';
import { stopHostKeyPropagation, TAB_GROUP_COLOR_MAP } from './styles.js';

interface TabRowProps {
  tab: SharedTabEntry;
  isMuted: boolean;
  isSyncing: boolean;
  onToggle: (tab: SharedTabEntry) => void;
}

const TabRow = memo(function TabRow({ tab, isMuted, isSyncing, onToggle }: TabRowProps) {
  return (
    <div
      data-tab-id={tab.tabId}
      className={`wg-tab-item${isMuted ? ' muted' : ''}${
        isSyncing ? ` syncing${isMuted ? ' is-muted' : ''}` : ''
      }`}
    >
      <div className="wg-tab-info">
        <div className="wg-tab-title">
          {tab.active ? '▶ ' : ''}
          {tab.title}
        </div>
        <div className="wg-tab-url">{tab.url || `tab://${tab.tabId}`}</div>
      </div>

      <span
        className={`wg-share-toggle-wrap${
          isSyncing ? ` syncing${isMuted ? ' is-muted' : ''}` : ''
        }`}
      >
        <button
          type="button"
          className={`wg-share-toggle${isMuted ? ' muted' : ''}${
            isSyncing ? ' syncing' : ''
          }`}
          aria-busy={isSyncing ? 'true' : undefined}
          onClick={() => onToggle(tab)}
        >
          {tab.shared ? 'Shared' : 'Muted'}
        </button>
      </span>
    </div>
  );
});

type SectionSlot =
  | { kind: 'single'; tab: SharedTabEntry }
  | {
      kind: 'group';
      groupId: number;
      groupTitle: string;
      groupColor?: string;
      tabs: SharedTabEntry[];
    };

function partitionByGroup(list: SharedTabEntry[], supportsTabGroups: boolean): SectionSlot[] {
  if (!supportsTabGroups) {
    return list.map((tab) => ({ kind: 'single', tab }));
  }
  const slots: SectionSlot[] = [];
  const groupById = new Map<number, Extract<SectionSlot, { kind: 'group' }>>();
  for (const tab of list) {
    if (typeof tab.groupId === 'number' && tab.groupId >= 0) {
      let slot = groupById.get(tab.groupId);
      if (!slot) {
        slot = {
          kind: 'group',
          groupId: tab.groupId,
          groupTitle: tab.groupTitle || `Group #${tab.groupId}`,
          tabs: []
        };
        if (tab.groupColor) {
          slot.groupColor = tab.groupColor;
        }
        groupById.set(tab.groupId, slot);
        slots.push(slot);
      }
      slot.tabs.push(tab);
    } else {
      slots.push({ kind: 'single', tab });
    }
  }
  return slots;
}

interface TabSectionProps {
  titleText: string;
  list: SharedTabEntry[];
  totalCount: number;
  isMuted: boolean;
  query: string;
  supportsTabGroups: boolean;
  pendingIds: Set<number>;
  collapsedKeys: Set<string>;
  onToggleGroup: (key: string) => void;
  onToggleTab: (tab: SharedTabEntry) => void;
}

const TabSection = memo(function TabSection({
  titleText,
  list,
  totalCount,
  isMuted,
  query,
  supportsTabGroups,
  pendingIds,
  collapsedKeys,
  onToggleGroup,
  onToggleTab
}: TabSectionProps) {
  const slots = useMemo(
    () => partitionByGroup(list, supportsTabGroups),
    [list, supportsTabGroups]
  );

  return (
    <div>
      <div className="wg-tab-sec-title">
        {query ? `${titleText} (${list.length}/${totalCount})` : `${titleText} (${list.length})`}
      </div>

      {list.length === 0 ? (
        <div style={{ color: '#6c727c', fontSize: '10.5px' }}>
          {query && totalCount > 0 ? 'No match.' : 'None.'}
        </div>
      ) : (
        slots.map((slot) => {
          if (slot.kind === 'single') {
            return (
              <TabRow
                key={slot.tab.tabId}
                tab={slot.tab}
                isMuted={isMuted}
                isSyncing={pendingIds.has(slot.tab.tabId)}
                onToggle={onToggleTab}
              />
            );
          }

          const groupKey = `${isMuted ? 'muted' : 'shared'}:${slot.groupId}`;
          const isCollapsed = !query && collapsedKeys.has(groupKey);
          const dotColor = slot.groupColor
            ? TAB_GROUP_COLOR_MAP[slot.groupColor]
            : undefined;

          return (
            <div key={groupKey} data-group-id={slot.groupId} className="wg-tab-group">
              <button
                type="button"
                className="wg-tab-group-head"
                aria-expanded={String(!isCollapsed) as 'true' | 'false'}
                onClick={() => onToggleGroup(groupKey)}
              >
                <span>{isCollapsed ? '▸' : '▾'}</span>
                <span
                  className="wg-tab-group-dot"
                  style={dotColor ? { background: dotColor } : undefined}
                />
                <span className="wg-tab-group-name">{slot.groupTitle}</span>
                <span className="wg-tab-group-count">{slot.tabs.length}</span>
              </button>

              <div className={`wg-tab-group-body${isCollapsed ? ' hidden' : ''}`}>
                {slot.tabs.map((tab) => (
                  <TabRow
                    key={tab.tabId}
                    tab={tab}
                    isMuted={isMuted}
                    isSyncing={pendingIds.has(tab.tabId)}
                    onToggle={onToggleTab}
                  />
                ))}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
});

interface TabSharingViewProps {
  shadowRootRef: RefObject<ShadowRoot | null>;
}

export const TabSharingView = memo(function TabSharingView({
  shadowRootRef
}: TabSharingViewProps) {
  const [mainView, setMainView] = useRecoilState(mainViewAtom);
  const [tabSearchQuery, setTabSearchQuery] = useRecoilState(tabSearchQueryAtom);
  const supportsTabGroups = useRecoilValue(supportsTabGroupsAtom);
  const pendingIdsList = useRecoilValue(pendingSyncTabIdsAtom);
  const collapsedKeysList = useRecoilValue(collapsedGroupKeysAtom);
  const partitioned = useRecoilValue(tabSharingPartitionedSelector);
  const actions = useWebgentActions(shadowRootRef);

  const pendingIds = useMemo(() => new Set(pendingIdsList), [pendingIdsList]);
  const collapsedKeys = useMemo(() => new Set(collapsedKeysList), [collapsedKeysList]);

  return (
    <div className={`wg-tab-view${mainView === 'tab-sharing' ? '' : ' hidden'}`}>
      <div className="wg-tab-bar">
        <button
          type="button"
          className="wg-mini-btn"
          onClick={() => setMainView('chat')}
        >
          ← Chat
        </button>
        <span
          style={{
            fontSize: '10.5px',
            letterSpacing: '0.08em',
            color: '#d4d7dc'
          }}
        >
          TAB SHARING
        </span>
        <div className="wg-ses-btns">
          <button
            type="button"
            className="wg-mini-btn"
            onClick={() => void actions.handleBulkTabSharing(true)}
          >
            Share All
          </button>
          <button
            type="button"
            className="wg-mini-btn"
            onClick={() => void actions.handleBulkTabSharing(false)}
          >
            Mute All
          </button>
        </div>
      </div>

      <div className="wg-tab-search-wrap">
        <input
          type="search"
          className="wg-mini-search wg-tab-search"
          placeholder="Search tabs or groups..."
          value={tabSearchQuery}
          onChange={(e) => setTabSearchQuery(e.target.value)}
          onKeyDown={stopHostKeyPropagation}
          onKeyUp={stopHostKeyPropagation}
          onKeyPress={stopHostKeyPropagation}
        />
      </div>

      <div className="wg-tab-list">
        <TabSection
          titleText="Shared with agent"
          list={partitioned.shared}
          totalCount={partitioned.totalShared}
          isMuted={false}
          query={partitioned.query}
          supportsTabGroups={supportsTabGroups}
          pendingIds={pendingIds}
          collapsedKeys={collapsedKeys}
          onToggleGroup={actions.toggleGroupCollapsed}
          onToggleTab={actions.toggleTabSharingOptimistic}
        />
        <TabSection
          titleText="Not shared"
          list={partitioned.muted}
          totalCount={partitioned.totalMuted}
          isMuted={true}
          query={partitioned.query}
          supportsTabGroups={supportsTabGroups}
          pendingIds={pendingIds}
          collapsedKeys={collapsedKeys}
          onToggleGroup={actions.toggleGroupCollapsed}
          onToggleTab={actions.toggleTabSharingOptimistic}
        />
      </div>
    </div>
  );
});
