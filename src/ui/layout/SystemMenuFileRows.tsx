import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { answerKeepEdits } from '@/lib/platform/keepUnsavedEdits';
import { canOpenFileAgain, keepFilesToOpenAgain } from '@/lib/platform/openedFilesAgain';
import { getHiddenRecentWorkSnapshot, subscribeHiddenRecentWork } from '@/lib/recent/hiddenRecentWork';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useWaitingRecovery } from '@/ui/canvas/hooks/useRecoveryCheckpointsWaiting';
import { recentWork, type RecentWork } from '@/ui/dialogs/recent/recentWork';
import { RECENT_WORK_COPY } from '@/ui/dialogs/recent/recentWorkCopy';
import { useOpenRecentWork } from '@/ui/dialogs/recent/useOpenRecentWork';
import { shareFinishedPhoto } from './shareFinishedPhoto';
import { OPEN_RECENT_FOLDER, systemFileRows, type SystemFileRow } from './systemFileRows';

const MOST_RECENT = 10;
const NO_TABS = [] as const;

/** The bridge takes no names in an id. The id follows the work, so a menu left open never opens the row that took its place. */
function rowIdOf(work: RecentWork): string {
  let hash = 0xcbf29ce484222325n;
  for (const character of work.id) hash = BigInt.asUintN(64, (hash ^ BigInt(character.codePointAt(0)!)) * 0x100000001b3n);
  return `editor.recent.${hash.toString(16)}`;
}

/** The name; what tells two of the same name apart; and that a row is work never saved. */
function rowLabelOf(work: RecentWork, works: readonly RecentWork[]): string {
  if (work.kind === 'unsaved') return `${work.name} — ${RECENT_WORK_COPY.unsaved}`;
  const twins = works.filter(other => other.name === work.name).length > 1;
  return twins && work.kind === 'photo' ? `${work.name} — ${work.project.name}` : work.name;
}

/** Keeps the Mac's File menu and Dock menu showing the same recent work as Recents, and offers Share and Show in Finder. */
export function SystemMenuFileRows() {
  const actions = useCanvasActions();
  const entries = useEditorStore(state => state.recentFiles);
  const hasPhoto = useEditorStore(state => state.document !== null);
  const projects = useLibraryStore(state => state.projects);
  const recentAssets = useLibraryStore(state => state.recentAssets);
  const libraryRead = useLibraryStore(state => state.hydrationStatus !== 'loading');
  const hydrateLibrary = useLibraryStore(state => state.hydrateLibrary);
  const activeTabId = useDocumentTabsStore(state => state.activeTabId);
  const tabs = actions?.documentTabs ?? NO_TABS;
  const { copies } = useWaitingRecovery(actions?.reviewRecoveryCheckpoints !== undefined, tabs);
  // Counted up when the app has answered which files it can find again.
  const [answers, setAnswers] = useState(0);

  useEffect(() => { if (!useLibraryStore.getState().hydrated) void hydrateLibrary(); }, [hydrateLibrary]);
  useEffect(() => { void keepFilesToOpenAgain(entries.map(({ name }) => name)).then(() => setAnswers(count => count + 1), () => undefined); }, [entries]);

  const { openWork } = useOpenRecentWork({
    recentAssets,
    onOpenRecent: (entry) => { void actions?.openRecentEntry?.(entry); },
    onRestoreUnsaved: actions?.reviewRecoveryCheckpoints,
    onShowTab: (tabId) => {
      void actions?.switchDocumentTab(tabId).then(() => {
        if (useDocumentTabsStore.getState().activeTabId === tabId) useEditorStore.getState().setHubOpen(false);
      });
    },
  });
  const latest = useRef({ actions, openWork });
  latest.current = { actions, openWork };

  // Until the projects are read the list would show originals that their saved work is about to replace.
  const hiddenRecentWork = useSyncExternalStore(subscribeHiddenRecentWork, getHiddenRecentWorkSnapshot);
  const works = useMemo(() => (libraryRead ? recentWork(entries, projects, copies, tabs, hiddenRecentWork).slice(0, MOST_RECENT) : []), [copies, entries, hiddenRecentWork, libraryRead, projects, tabs]);
  const fileName = tabs.find(tab => tab.id === activeTabId)?.origin?.name;

  useEffect(() => {
    const found = hasPhoto && fileName !== undefined && canOpenFileAgain(fileName) ? fileName : null;
    systemFileRows.publish([
      ...works.map((work): SystemFileRow => ({
        id: rowIdOf(work), label: rowLabelOf(work, works), enabled: true, folder: OPEN_RECENT_FOLDER, run: () => latest.current.openWork(work),
      })),
      { id: 'editor.person.file.share', label: 'Share…', enabled: hasPhoto, needsFullPhoto: true,
        run: () => { if (latest.current.actions) void shareFinishedPhoto(latest.current.actions); } },
      { id: 'editor.person.file.show-in-finder', label: 'Show in Finder', enabled: found !== null,
        run: () => { if (found !== null) void getPlatformHost().files?.reveal({ name: found }); } },
    ]);
  }, [answers, fileName, hasPhoto, works]);
  useEffect(() => () => systemFileRows.publish([]), []);
  // With no canvas to ask, an edit may be in hand.
  useEffect(() => answerKeepEdits(() => latest.current.actions?.smallPhotoSource?.()?.isBusy() ?? true), []);
  return null;
}
