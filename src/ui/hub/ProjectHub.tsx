import { countText } from '@/lib/shell/copyFormat';
import { rememberAskTriageProject } from '@/lib/library/askProjectTriageContext';
import { cancelProjectCreationRequest, requestProjectCreation } from '@/ui/projects/projectCreationRequest';
import { ProjectsLoading } from './ProjectsLoading';
import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';

import { clsx } from 'clsx';
import { Compass, FolderKanban, History, Search, X } from 'lucide-react';

import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { AskMark } from '@/ui/primitives/AskMark';
import { canImportFolderAsProject, publishHubFileMenuCommands } from './hubFileMenuCommands';
import { FindFieldKeyCap, focusFindField, isFindFieldKey } from '@/ui/projects/findField';
import { ProjectCleanupNotice } from '@/ui/projects/ProjectCleanupNotice';
import { getProjectDocumentLink, useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { readProjectGridScrollTop, writeProjectGridScrollTop } from '@/ui/projects/projectGridScrollState';
import type { RecentFileEntry } from '@/lib/recent/recentFiles';
import { getHiddenRecentWorkSnapshot, isRecentWorkHidden, subscribeHiddenRecentWork } from '@/lib/recent/hiddenRecentWork';
import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { HUB_SEARCH_PAGE_SIZE, hubSearchResultGroup, hubSearchResultId, searchLibraryPage, type HubSearchKind, type HubSearchRecent, type HubSearchResult } from '@/lib/library/hubSearch';
import { isPhotoSavedAlone } from '@/lib/library/photoSavedAlone';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { askSetKeepFocusOwed } from '@/ui/projects/askSetKeepFocus';
import { openAskEntry, openHubProjectAskEntry } from '@/lib/shell/askEntryRouting';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { isAutomationWorkspaceTarget } from '@/lib/shell/keymap';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { forgetUnsentWords, waitingUnsentWords } from '@/lib/shell/unsentAskWords';

import { ContinueStrip } from './ContinueStrip';
import { OpenDocumentsButton } from '@/ui/layout/OpenDocumentsButton';
import { RECOVERY_RAIL_LABEL, RECOVERY_STARTUP_NOTICE_COPY } from '@/ui/canvas/recoverySessionCopy';
import type { RecoveryStartupNoticeView } from '@/ui/canvas/hooks/useRecoveryReview';
import { useWaitingRecovery } from '@/ui/canvas/hooks/useRecoveryCheckpointsWaiting';
import { PROJECT_HUB_SEARCH_COPY } from './projectHubSearchCopy';
import { peelProjectDetailEscape } from '@/ui/projects/projectDetailEscape';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { useStartRecentProjects } from './startRecentProjects';
import { focusHubCards } from './hubCardKeys';
import { isSampleProject } from './hubSampleExisting';
import { projectPhotoWork, recentUnderName, recentWork, type RecentWork } from '@/ui/dialogs/recent/recentWork';
import { provideRecentWorkHubParts } from '@/ui/dialogs/recent/recentWorkHubParts';
import { recentWorkFace } from '@/ui/dialogs/recent/recentWorkFace';
import { RecentsSection, START_CARD_GRID, StartRecentRow, type RecentsSectionProps } from './RecentsSection';
import { onEditedPhotosFound } from '@/lib/library/editedPhotosFound';
import { deviceNeverHadLibrary } from '@/lib/library/firstRunDevice';
import { HubSearchRow } from './HubSearchRow';
import { isSamplePhotoName } from './samplePhoto';
import { useOpenRecentWork } from '@/ui/dialogs/recent/useOpenRecentWork';
import { StartSection, type StartSectionProps } from './StartSection';
import { HubDropOverlay } from './HubDropOverlay';
import { useOpeningWait } from '@/ui/primitives/useOpeningWait';
import { HubOpeningPhoto } from './HubOpeningPhoto';
import { useHubOpeningPhoto } from './hubOpeningPhotoStore';
import { noteLibraryHydrated } from './hubFirstRun';
import { HubProjectsCountContext } from './hubProjectsCountContext';
import { PROJECT_HUB_COPY } from './projectHubCopy';
import { START_SECTION_COPY } from './startSectionCopy';
import { guardExportDeparture } from '@/ui/projects/exportDepartureGuard';
import {
  HUB_SECTION_METAS,
  type HubSection,
  initialHubSection,
  nextHubSection,
  showHubSearch,
  projectPageContinueTabs,
} from './hubModel';
import { GHOST, ICON_GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { hubActivitySeatRef } from './hubActivitySeat';
import { BUTTON_ASK_ENTRY, BUTTON_FILL, BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { hasLiveGroupEngineRun, reopenAskForHubGroupRun, useGroupEngineSending } from '@/ui/projects/group-engine/groupEngineBoard';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { Spot } from '@/ui/primitives/Spot';

provideRecentWorkHubParts({ loadOpener: () => import('./openRecentWork'), loadStoredPicture: () => import('./StoredPicture') });

type FolderPicker = typeof import('./pickFolderAsProject');
/** Fetched as the hub opens. Once here it is called directly, so the browser's folder picker opens within the click. */
let folderPicker: FolderPicker | null = null;
const StartProjectRow = retryableSurface(async () => ({ default: (await import('./StartProjectRow')).StartProjectRow }), 'Recent projects', 'inline');
/** Holds the row's own height while its code loads, so nothing under it moves. */
const START_PROJECT_ROW_SEAT = <div aria-hidden="true">
  <div className="mb-3 h-4" />
  <div className={START_CARD_GRID}><div><div className="aspect-[4/3] rounded-floating bg-panel" /><div className="h-[52px]" /></div></div>
</div>;
const loadFolderPicker = async (): Promise<FolderPicker> => (folderPicker ??= await import('./pickFolderAsProject'));

/** lucide icon per nav-rail section — kept in the shell (JSX) so `hubModel` stays React-free. */
const sectionIcons: readonly (typeof FolderKanban)[] = [
  FolderKanban,
  History,
  Compass,
];

/** Ties the refused Ask button to the sr-only sentence naming what is blocking it. */
const ASK_ENTRY_BUSY_DESCRIPTION_ID = 'project-hub-ask-busy';

const WAITING_WISH_COPY = {
  region: 'Words for Ask from last time', says: (words: readonly string[]) => `You had written ${words.map(one => `“${one}”`).join(' and ')}. Nothing of it was kept when the app closed.`, open: 'Back to Ask', forget: 'Forget these words',
} as const;

/** DOM id of the search results listbox — referenced by the combobox's `aria-controls`. */
const HUB_SEARCH_LIST_ID = 'hub-search-results';

function clampSearchResultIndex(index: number, resultCount: number): number {
  return resultCount === 0 ? 0 : Math.max(0, Math.min(index, resultCount - 1));
}

// Start's project count and Projects destination belong to hub navigation; Recents shares Start's photo picker.
export interface ProjectHubProps
  extends Omit<StartSectionProps, 'onOpenProjects' | 'onImportFolderAsProject' | 'onSampleProject' | 'recent'>,
    Omit<RecentsSectionProps, 'onOpenFilePicker' | 'onOpenProjects' | 'works' | 'onRestoreUnsaved' | 'onShowTab'> {
  /** Recent-file entries, newest first (cap enforced by the caller). */
  recentPreview: RecentFileEntry[];
  /**
   * The Projects pane content, injected by the caller. Kept a slot (rather than
   * importing the Projects section directly) so this shell compiles standalone in
   * imp8-02; imp8-03 feeds the real lazy Projects section.
   */
  projectsSlot: ReactNode;
  /** Open document tabs, projected into the Continue-editing strip. */
  continueTabs: readonly DocumentTabSummary[];
  /** Report whether the requested tab became active before leaving the hub. */
  onActivateTab: (tabId: string) => Promise<boolean>;
  /** Exact active tab identity for the Continue-strip Current cue. */
  activeTabId?: string | null;
  documentTabsBusy?: boolean;
  onReviewRecovery?: () => void;
  /**
   * Whether the recovery review dialog is open. Its own list replaces the hub's Review Recovery
   * Checkpoints button while it is up; the button returns on close if checkpoints still wait.
   */
  recoveryReviewOpen?: boolean;
  /**
   * The startup notice for unsaved work from an earlier session: one line with Restore (Review after
   * a failed read) and Dismiss, in place of the Review Recovery Checkpoints button while it shows.
   * It never takes focus; its line is a polite status announced when it arrives.
   */
  recoveryNotice?: RecoveryStartupNoticeView | null;
  /** Whether a live document is open — gates the Esc "return to editor" branch. */
  hasLiveDocument: boolean;
}

export { RECOVERY_REREAD_DELAYS_MS, useRecoveryCheckpointsWaiting } from '@/ui/canvas/hooks/useRecoveryCheckpointsWaiting';


/**
 * Splits a startup recovery notice into its lead sentence (primary ink) and any
 * follow-up sentences (secondary ink). Curly quotes are tracked so a document
 * title containing ". " (for example, “Dr. Smith”) never splits mid-name.
 */
function splitRecoveryNoticeMessage(message: string): { primary: string; secondary: string } {
  let quoteDepth = 0;
  for (let index = 0; index < message.length - 2; index += 1) {
    const ch = message[index];
    if (ch === '“') {
      quoteDepth += 1;
    } else if (ch === '”') {
      quoteDepth = Math.max(0, quoteDepth - 1);
    } else if (quoteDepth === 0 && ch === '.' && message[index + 1] === ' ' && message.slice(index + 1).trim().length > 0) {
      return {
        primary: message.slice(0, index + 1),
        secondary: message.slice(index + 1),
      };
    }
  }
  return { primary: message, secondary: '' };
}

/**
 * The startup recovery notice. The status line is always mounted (empty when there is nothing to
 * tell) so its arrival is announced once, politely; nothing here moves focus. Matches the project
 * page status band surface, radius and height so only the leading icon carries the warning tone.
 */
function RecoveryStartupNotice({ notice }: { notice: RecoveryStartupNoticeView | null }) {
  const text = notice ? splitRecoveryNoticeMessage(notice.message) : null;
  return (
    <div aria-label={notice ? RECOVERY_STARTUP_NOTICE_COPY.region : undefined}
      className={notice ? 'mx-3 mt-2 flex min-h-9 min-w-0 items-center gap-2 rounded-panel bg-panel py-1.5 pl-3 pr-1 text-[13px] text-primary' : 'contents'}
      data-recovery-startup-notice={notice ? notice.kind : undefined} role={notice ? 'region' : undefined}>
      {notice ? <History aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} /> : null}
      <p aria-live="polite" className={notice ? 'min-w-0 flex-1 text-[13px] text-primary' : 'sr-only'} role="status" title={notice?.message}>
        {text ? <span className="line-clamp-2">{text.primary}{text.secondary ? <span className="text-secondary">{text.secondary}</span> : null}</span> : ''}
        {notice?.lost ? <span className="block text-[12px] text-secondary" data-recovery-lost="true">{notice.lost}</span> : null}
      </p>
      {notice ? (
        <span className="flex shrink-0 items-center gap-1">
          <button aria-disabled={notice.busy} className={SECONDARY}
            onClick={() => { if (!notice.busy) notice.onRestore(); }} type="button">{notice.actionLabel}</button>
          {notice.onReview ? (
            <button aria-disabled={notice.busy} className={GHOST}
              onClick={() => { if (!notice.busy) notice.onReview?.(); }} type="button">{RECOVERY_STARTUP_NOTICE_COPY.reviewCopy}</button>
          ) : null}
          <Tooltip content={RECOVERY_STARTUP_NOTICE_COPY.dismissHint} side="bottom">
            <button aria-disabled={notice.busy} aria-label={RECOVERY_STARTUP_NOTICE_COPY.dismiss} className={ICON_GHOST}
              onClick={() => { if (!notice.busy) notice.onDismiss(); }} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
          </Tooltip>
        </span>
      ) : null}
    </div>
  );
}

/** Words for Ask that were lost sight of when the app ended. */
function WaitingWish({ onOpen }: { readonly onOpen: () => void }) {
  const isOn = useProgramBoxWindow(state => state.on), [words, setWords] = useState(waitingUnsentWords);
  if (!isOn || words.length === 0) return null;
  return (
    <div aria-label={WAITING_WISH_COPY.region} className="mx-3 mt-2 flex min-h-9 min-w-0 items-center gap-2 rounded-panel bg-panel py-1.5 pl-3 pr-1 text-[13px] text-primary" data-waiting-wish="true" role="region">
      <span className="shrink-0"><AskMark size={14} /></span>
      <p className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]" role="status">{WAITING_WISH_COPY.says(words)}</p>
      <button className={SECONDARY} onClick={() => { setWords([]); onOpen(); }} type="button">{WAITING_WISH_COPY.open}</button>
      <button aria-label={WAITING_WISH_COPY.forget} className={ICON_GHOST} onClick={() => { forgetUnsentWords(); setWords([]); }} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
    </div>
  );
}

/**
 * Project Hub fills the stage beside the always-mounted `#canvas-workspace`.
 * Keeping the two sections separate lets the Hub take focus without
 * unmounting the WebGL canvas or drafts. The Continue editing strip returns
 * people to a live document tab from any Hub section.
 *
 * The open/closed flag lives on {@link useEditorStore} (`hubOpen`); this component
 * only renders when the hub is open. The active section + detail selection live on
 * {@link useLibraryStore} (`hubSection`/`hubProjectId`).
 */
export function ProjectHub(props: ProjectHubProps) {
  const {
    projectsSlot,
    continueTabs,
    onActivateTab,
    hasLiveDocument,
    onOpenNewDocumentSetup,
    onOpenFilePicker,
    onImportFolder,
  } = props;

  const actions = useOptionalCanvasActions();
  const openingPhoto = useHubOpeningPhoto();
  const openingWaitShown = useOpeningWait() !== null;
  const hydrated = useLibraryStore((state) => state.hydrated);
  const hydrationStatus = useLibraryStore((state) => state.hydrationStatus);
  const hubAdaptiveLandingPending = useLibraryStore((state) => state.hubAdaptiveLandingPending);
  const allProjects = useLibraryStore((state) => state.projects);
  const remoteProjects = useLibraryStore((state) => state.remoteProjects);
  const searchableProjects = useMemo(() => allProjects.filter(project => project.deletedAt === undefined), [allProjects]);
  const photoCounts = useMemo(() => new Map(searchableProjects.map(project => [project.id, project.documents.length])), [searchableProjects]);
  const projects = useMemo(() => searchableProjects.filter(project => project.archivedAt === undefined), [searchableProjects]);
  const projectCount = projects.length;
  // Arms the one first-run hint on a device that starts with no projects at all.
  useEffect(() => { if (hydrated && hydrationStatus !== 'error') noteLibraryHydrated(allProjects.length); }, [allProjects.length, hydrated, hydrationStatus]);
  useEffect(() => { void loadFolderPicker().catch(() => undefined); }, []);
  const hubSection = useLibraryStore((state) => state.hubSection);
  const hubProjectId = useLibraryStore((state) => state.hubProjectId);
  useEffect(() => { if (hubSection !== 'projects') cancelProjectCreationRequest(); }, [hubSection]);
  // Before the library has been read, a new device is shown the page it will land on, not Projects for a moment first.
  const [newDevice] = useState(deviceNeverHadLibrary);
  const shownSection: HubSection = newDevice && hubAdaptiveLandingPending && !hydrated && hydrationStatus !== 'error' && hubProjectId === null
    ? 'start' : hubSection;
  const { selectHubProject, setHubSearchHit, setHubSection } =
    useLibraryStore.getState();
  const setHubOpen = useEditorStore.getState().setHubOpen;
  const legacyRunActive = useAgentWorkspaceStore(state => state.liveRunGuard);
  // Ask borrows the editor for each photo it keeps: nobody opened one, and the grid's bar already tells how far it is.
  const keepingPhotos = useAgentWorkspaceStore(state => state.hubKeepCount > 0);

  const openProjectName = hubSection === 'projects' ? projects.find(project => project.id === hubProjectId)?.name : undefined;
  const inProjectDetail = openProjectName !== undefined;
  const [reportedProjectsCount, setReportedProjectsCount] = useState<string | null | undefined>(undefined);
  const showProjectsHeaderTitle = shownSection === 'projects' && !inProjectDetail;
  const fallbackProjectsCount = !hubAdaptiveLandingPending
    && !(hydrationStatus === 'loading' && !hydrated)
    && hydrationStatus !== 'error'
    && (projects.length > 0 || remoteProjects.length > 0)
    ? PROJECT_HUB_COPY.projectCountLabel(projects.length, projects.length, remoteProjects.length)
    : null;
  const projectsCountLabel = showProjectsHeaderTitle
    ? (reportedProjectsCount !== undefined ? reportedProjectsCount : fallbackProjectsCount)
    : null;
  const searchVisible = showHubSearch(searchableProjects.length, props.recentPreview.length);
  const { waiting: recoverable, copies: recoveryCopies } = useWaitingRecovery(props.onReviewRecovery !== undefined, props.continueTabs);
  const liveDocumentId = useEditorStore((state) => state.document?.id ?? null);
  const tabSessions = useDocumentTabsStore((state) => state.tabs);
  const projectLinkEpoch = useProjectDocumentLinkStore((state) => state.epoch);
  const visibleContinueTabs = useMemo(() => {
    void projectLinkEpoch;
    if (!inProjectDetail) return continueTabs;
    return projectPageContinueTabs(continueTabs.filter((tab) => {
      const docId = tab.id === (props.activeTabId ?? null)
        ? liveDocumentId
        : tabSessions.find((entry) => entry.id === tab.id)?.session?.document?.id ?? null;
      return docId !== null && getProjectDocumentLink(docId)?.projectId === hubProjectId;
    }));
  }, [continueTabs, hubProjectId, inProjectDetail, liveDocumentId, projectLinkEpoch, props.activeTabId, tabSessions]);

  // Hub-wide search. `query` drives a pure re-scan of the in-memory project
  // corpus on every keystroke (searchLibrary builds no index — the AdjustPanel
  // adjustmentSearch/filterOpCategories idiom). `activeIndex` is the roving
  // selection over the *display-ordered* flat result list (projects then
  // documents), surfaced via aria-activedescendant.
  const [query, setQuery] = useState('');
  const [searchKind, setSearchKind] = useState<HubSearchKind | 'all'>('all');
  const [searchResultLimit, setSearchResultLimit] = useState(HUB_SEARCH_PAGE_SIZE);
  const [activeIndex, setActiveIndex] = useState(0);
  // Right goes to the active row's second choice, the state its photo was made from; Left comes back.
  const [secondChoiceActive, setSecondChoiceActive] = useState(false);
  const [searchPopoverOpen, setSearchPopoverOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchComposingRef = useRef(false);
  const mobileSearchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const restoreMobileSearchFocus = useRef(false);
  const searchListRef = useRef<HTMLDivElement | null>(null);
  const searchHitTimerRef = useRef<number | null>(null);
  const continueRequestRef = useRef(0);
  const hubRootRef = useRef<HTMLElement | null>(null);

  // Preserve project grid scroll position when leaving the Hub for the Editor
  // (or switching projects) and restore it synchronously on return.
  useLayoutEffect(() => {
    if (hubSection !== 'projects' || hubProjectId === null) return;
    const escapedProjectId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(hubProjectId)
      : hubProjectId.replace(/["\\]/g, '\\$&');
    const findDetailPane = () => hubRootRef.current?.querySelector<HTMLElement>(`[data-project-detail="${escapedProjectId}"]`) ?? null;
    const savedScroll = readProjectGridScrollTop(hubProjectId);
    const pane = findDetailPane();
    if (pane && savedScroll > 0) pane.scrollTop = savedScroll;
    return () => {
      const departing = findDetailPane();
      if (departing && departing.dataset.projectScrollPending !== 'true' && Number.isFinite(departing.scrollTop)) {
        writeProjectGridScrollTop(hubProjectId, departing.scrollTop);
      }
    };
  }, [hubProjectId, hubSection]);

  useEffect(() => {
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (previous.hubOpen && !state.hubOpen) {
        continueRequestRef.current += 1;
      }
    });

    return () => {
      continueRequestRef.current += 1;
      unsubscribe();
    };
  }, []);

  useLayoutEffect(() => {
    if (mobileSearchOpen) {
      searchInputRef.current?.focus({ preventScroll: true });
    } else if (restoreMobileSearchFocus.current) {
      restoreMobileSearchFocus.current = false;
      mobileSearchTriggerRef.current?.focus({ preventScroll: true });
    }
  }, [mobileSearchOpen]);

  const trimmedQuery = query.trim();
  const hiddenRecentWork = useSyncExternalStore(subscribeHiddenRecentWork, getHiddenRecentWorkSnapshot);
  const recentWorks = useMemo(() => recentWork(props.recentPreview, allProjects, recoveryCopies, continueTabs, hiddenRecentWork),
    [allProjects, continueTabs, hiddenRecentWork, props.recentPreview, recoveryCopies]);
  // A project has its own rows in these results.
  const searchableRecents = useMemo(() => recentWorks.flatMap((work): HubSearchRecent[] => work.kind === 'project' ? [] : [{
    id: work.id, name: work.name, at: work.at, kind: work.kind === 'file' ? work.entry.kind : 'image',
    ...(work.under ? { underName: recentUnderName(work.under) } : {}),
    ...(work.kind === 'photo' ? { photo: { projectId: work.project.id, refId: work.ref.id } } : work.kind === 'unsaved' && work.photo ? { photo: work.photo } : {}),
  }]), [recentWorks]);
  // What a row opens: the newest state of the photo, as its Recents card does. Null where the row leads to a project page.
  const workOf = (result: HubSearchResult): RecentWork | null => {
    if (result.kind === 'project') return null;
    if (result.kind === 'recent') return recentWorks.find(work => work.id === result.recentId) ?? null;
    const recent = searchableRecents.find(({ photo }) => photo?.projectId === result.projectId && photo.refId === result.refId);
    if (recent) return recentWorks.find(work => work.id === recent.id) ?? null;
    const project = searchableProjects.find(item => item.id === result.projectId);
    const ref = project?.documents.find(item => item.id === result.refId);
    // A photo whose pixels are on another device cannot open here; its project page says so.
    return project && ref && ref.source.kind !== 'placeholder' ? projectPhotoWork(project, ref) : null;
  };
  // Group for display (Projects, Photos, Recent, then notes-only projects) but keep one flat, display-ordered
  // list so the roving index and the rendered rows share a coordinate space.
  // `matchTotal` is the uncapped count from the same scan; the rendered page can
  // grow without changing the search scan or its stable result ordering.
  const searchPage = useMemo(() => searchLibraryPage(
      searchableProjects,
      query,
      searchableRecents,
      searchKind,
      searchResultLimit,
    ), [searchableProjects, searchableRecents, query, searchKind, searchResultLimit]);
  const { total: matchTotal, kindTotals } = searchPage;
  const projectResults = useMemo(() => searchPage.results.filter((result) => hubSearchResultGroup(result) === 'project'), [searchPage]);
  const notesResults = useMemo(() => searchPage.results.filter((result) => hubSearchResultGroup(result) === 'notes'), [searchPage]);
  const documentResults = useMemo(() => searchPage.results.filter((result) => hubSearchResultGroup(result) === 'document'), [searchPage]);
  const recentResults = useMemo(() => searchPage.results.filter((result) => hubSearchResultGroup(result) === 'recent'), [searchPage]);
  const orderedResults = useMemo(
    () => [...projectResults, ...documentResults, ...recentResults, ...notesResults],
    [projectResults, documentResults, recentResults, notesResults],
  );
  const orderedResultIds = useMemo(() => orderedResults.map(hubSearchResultId), [orderedResults]);
  const orderedResultIdentity = orderedResultIds.join('|');
  const orderedResultCount = orderedResults.length;
  const previousSearchResultIdsRef = useRef<readonly string[]>([]);
  // State updates from a store render after the current event. Keep every
  // lookup/ARIA coordinate valid in that render, then reconcile state below.
  const activeResultIndex = clampSearchResultIndex(activeIndex, orderedResultCount);
  const allMatchTotal = kindTotals.project + kindTotals.document + kindTotals.recent + kindTotals.notes;
  const searchActive = searchPopoverOpen && !!trimmedQuery;
  // A kind chip filtered out every match while other kinds still hold some:
  // say so and offer the rest, rather than the false "No matches".
  const kindHidesMatches = searchKind !== 'all' && !orderedResultCount && allMatchTotal > 0;
  const emptySentence = searchKind !== 'all' && kindHidesMatches
    ? PROJECT_HUB_SEARCH_COPY.kindNoMatches(searchKind, trimmedQuery)
    : PROJECT_HUB_SEARCH_COPY.noMatches(trimmedQuery);

  // Clamp/reset the roving selection whenever the result set changes so the
  // highlight never points past the list (or lingers on a stale row).
  useEffect(() => {
    setActiveIndex(0);
  }, [trimmedQuery, searchKind]);
  useEffect(() => { setSecondChoiceActive(false); }, [activeIndex, orderedResultIdentity, trimmedQuery]);

  useEffect(() => {
    setActiveIndex((index) => clampSearchResultIndex(index, orderedResultCount));
  }, [orderedResultCount, orderedResultIdentity]);

  useEffect(() => {
    if (!trimmedQuery) {
      setSearchKind('all');
    }
  }, [trimmedQuery]);

  // The list is `max-h-[60vh] overflow-y-auto` and holds up to twenty rows, so
  // arrowing past the fold used to walk the highlight out of sight and leave the
  // user pressing Enter on a destination they could not see. This is the
  // command-palette idiom (`CommandPalette.tsx`) the header search copied the
  // highlighting from without the one line that makes it usable. The optional
  // call is required, not stylistic: jsdom implements no `scrollIntoView`, and
  // hub tests this lane does not own fire ArrowDown on this control.
  useEffect(() => {
    const previousIds = previousSearchResultIdsRef.current;
    const appendedPage = previousIds.length > 0
      && orderedResultIds.length > previousIds.length
      && previousIds.every((id, index) => orderedResultIds[index] === id);
    previousSearchResultIdsRef.current = orderedResultIds;
    if (!appendedPage) {
      searchListRef.current
        ?.querySelector<HTMLElement>('[data-active="true"]')
        ?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [activeResultIndex, orderedResultIds, trimmedQuery]);

  // Clear any pending flash timer on unmount so it can't fire into a torn-down store.
  useEffect(
    () => () => window.clearTimeout(searchHitTimerRef.current ?? undefined),
    [],
  );

  // A photo opens, as from Recents. A project lands on its detail view, and so does a photo that cannot open here, with
  // its tile flashed via the ephemeral store field (data-doc-search-hit). Each dismisses the dropdown.
  const activateSearchResult = (result: HubSearchResult, second = false) => {
    const work = workOf(result);
    if (work) {
      guardExportDeparture(() => {
        const under = work.kind === 'project' ? undefined : work.under;
        if (second && under) recentOpener.openUnder(under);
        else recentOpener.openWork(work);
        setQuery('');
        setSearchKind('all');
        setSearchPopoverOpen(false);
        setMobileSearchOpen(false);
        searchInputRef.current?.blur();
      });
      return;
    }
    if (result.kind === 'recent') return;
    // "Keep exporting" leaves the search as it was: query, results and focus stay on the field.
    guardExportDeparture(() => {
      setHubSection('projects');
      selectHubProject(result.projectId);
      // The highlight belongs to the open the person confirmed, never to a question still pending.
      if (result.kind === 'document' && result.refId) {
        setHubSearchHit(result.refId);
        window.clearTimeout(searchHitTimerRef.current ?? undefined);
        searchHitTimerRef.current = window.setTimeout(() => {
          useLibraryStore.getState().setHubSearchHit(null);
          searchHitTimerRef.current = null;
        }, 1_600);
      }
      setQuery('');
      setSearchKind('all');
      setSearchPopoverOpen(false);
      setMobileSearchOpen(false);
      searchInputRef.current?.blur();
      if (result.kind === 'project' && result.archived) {
        if (result.projectId === hubProjectId) hubRootRef.current?.querySelector<HTMLElement>('[data-project-archive-search-hit]')?.focus();
        return;
      }

      // Selecting a result for the detail that is already mounted does not change
      // `project.id`, so ProjectDetail's mount/focus effect cannot re-run. Move
      // focus into the destination after either kind of navigation.
      let remainingFrames = 2;
      const focusResultDetail = () => {
        const escapedProjectId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(result.projectId)
          : result.projectId.replace(/["\\]/g, '\\$&');
        const back = document.querySelector<HTMLButtonElement>(
          `[data-project-detail="${escapedProjectId}"] [data-project-detail-back]`,
        );
        if (back) {
          // The grouped grid can finish its search reveal before this frame. Keep that destination's focus.
          const focused = document.activeElement;
          if (result.kind === 'document'
            && focused?.getAttribute('data-project-photo-target') === result.refId
            && focused.closest('[data-project-families-grid]')
            && focused.closest('[data-project-detail]') === back.closest('[data-project-detail]')) return;
          back.focus({ preventScroll: true });
          return;
        }
        remainingFrames -= 1;
        if (remainingFrames) {
          window.requestAnimationFrame(focusResultDetail);
        }
      };
      window.requestAnimationFrame(focusResultDetail);
    });
  };

  // Search-field keys are owned here (and sealed with stopPropagation) so they
  // never reach the hub's global Esc handler: Arrow roving, Enter to activate,
  // Esc clears the query before leaving the search field.
  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (
      event.nativeEvent.isComposing ||
      searchComposingRef.current ||
      event.nativeEvent.keyCode === 229
    ) {
      if (event.key === 'Escape') event.stopPropagation();
      return;
    }
    const direction =
      event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (direction) {
      if (!searchActive || !orderedResults.length) {
        return;
      }
      event.preventDefault();
      setActiveIndex((index) =>
        clampSearchResultIndex(index + direction, orderedResults.length),
      );
      return;
    }
    const field = event.currentTarget;
    if (searchActive && ((event.key === 'ArrowRight' && !secondChoiceActive && field.selectionStart === query.length && activeHasSecond)
      || (event.key === 'ArrowLeft' && secondChoiceActive))) {
      event.preventDefault();
      setSecondChoiceActive(event.key === 'ArrowRight');
      return;
    }
    if (event.key === 'Enter') {
      const target = searchActive ? orderedResults[activeResultIndex] : undefined;
      if (target) {
        event.preventDefault();
        activateSearchResult(target, secondChoiceActive);
      }
      return;
    }
    if (event.key === 'Escape') {
      // Own Esc here so it never fights the hub's global "back / return to editor"
      // handler: first Esc clears the query; second Esc exits the search field.
      event.stopPropagation();
      event.preventDefault();
      if (query) {
        setQuery('');
        setSearchPopoverOpen(false);
        return;
      }
      setSearchPopoverOpen(false);
      restoreMobileSearchFocus.current = mobileSearchOpen;
      setMobileSearchOpen(false);
      searchInputRef.current?.blur();
    }
  };

  const activeResult = orderedResults[activeResultIndex];
  const activeWork = searchActive && activeResult ? workOf(activeResult) : null;
  const activeHasSecond = activeWork !== null && activeWork.kind !== 'project' && activeWork.under !== undefined;

  const renderSearchRow = (result: HubSearchResult): ReactNode => {
    const index = orderedResults.indexOf(result);
    const work = workOf(result);
    return (
      <HubSearchRow
        active={index === activeResultIndex}
        cover={result.kind === 'recent' ? undefined : searchableProjects.find(project => project.id === result.projectId)?.documents
          .find(ref => (result.kind === 'document' ? ref.id === result.refId : ref.thumbnail))?.thumbnail}
        face={work ? recentWorkFace(work, props.recentAssets, allProjects) : null}
        id={`${HUB_SEARCH_LIST_ID}-option-${index}`}
        isRecent={work !== null && recentWorks.includes(work)}
        key={hubSearchResultId(result)}
        onActivate={(second) => { activateSearchResult(result, second); }}
        onPoint={() => { setActiveIndex(index); }}
        photoCount={result.kind === 'project' ? photoCounts.get(result.projectId) ?? 0 : 0}
        result={result}
        secondActive={secondChoiceActive && index === activeResultIndex}
        under={work && work.kind !== 'project' ? work.under : undefined}
      />
    );
  };

  // Adaptive landing consumes store state rather than component refs: an explicit
  // destination still wins if this shell remounts before or after hydration.
  const desktopRailRefs = useRef<
    Map<HubSection, HTMLButtonElement | null>
  >(new Map());
  const mobileRailRefs = useRef<
    Map<HubSection, HTMLButtonElement | null>
  >(new Map());
  useEffect(() => {
    if (hydrated && hubAdaptiveLandingPending) {
      const section = initialHubSection(projectCount);
      const railHadFocus = [desktopRailRefs, mobileRailRefs].some((refs) =>
        [...refs.current.values()].includes(
          document.activeElement as HTMLButtonElement,
        ),
      );
      setHubSection(section);
      if (railHadFocus) {
        const refs = window.innerWidth >= 640 ? desktopRailRefs : mobileRailRefs;
        refs.current.get(section)?.focus();
      }
    }
  }, [hubAdaptiveLandingPending, hydrated, projectCount, setHubSection]);

  // Any move to another Hub view (a project card, the rail, Back) closes the results popover,
  // which would otherwise stay over the new view's header.
  const searchNavigationRef = useRef({ hubProjectId, hubSection });
  useEffect(() => {
    const previous = searchNavigationRef.current;
    if (previous.hubProjectId === hubProjectId && previous.hubSection === hubSection) return;
    searchNavigationRef.current = { hubProjectId, hubSection };
    setQuery('');
    setSearchPopoverOpen(false);
    setMobileSearchOpen(false);
  }, [hubProjectId, hubSection]);

  // Clicking outside the search field and results popover dismisses the dropdown
  // while keeping the typed query so clicking back into the field reopens it.
  useEffect(() => {
    if (!searchActive) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && searchContainerRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('[role="dialog"], [role="alertdialog"]') && !hubRootRef.current?.contains(target)) return;
      setSearchPopoverOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [searchActive]);

  // While the results popover is open, Escape closes it before any other Hub layer
  // (photo selection, Back) sees the key. Capture phase so it runs first.
  useEffect(() => {
    if (!searchActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229 || searchComposingRef.current) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[role="dialog"], [role="alertdialog"]') && !hubRootRef.current?.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      setQuery('');
      setSearchPopoverOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [searchActive]);

  // `/` goes to the page's own search field (a project's photos, a long Archived list), else to the Hub's.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // With nothing focused, Down or Right goes straight to the pictures on Start and Recents.
      if ((event.key === 'ArrowDown' || event.key === 'ArrowRight') && !event.defaultPrevented && document.activeElement === document.body
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && focusHubCards(hubRootRef.current)) {
        event.preventDefault();
        return;
      }
      if (!isFindFieldKey(event)) return;
      if (focusFindField(hubRootRef.current, searchInputRef.current)) event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Escape dismisses project controls before navigating up from the current Hub view.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      // Radix dialogs above the Hub can consume Escape even when they require an explicit Cancel.
      if (event.defaultPrevented || isAutomationWorkspaceTarget(event.target) || document.querySelector('[data-ask-set-review]')) {
        return;
      }
      // The project page shows only on Projects; elsewhere the kept selection is hidden, so Escape closes the Hub.
      const library = useLibraryStore.getState();
      if (library.hubSection === 'projects' && library.hubProjectId !== null) {
        if (peelProjectDetailEscape()) {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        guardExportDeparture(() => {
          useAgentWorkspaceStore.getState().retireHubProjectAsk();
          selectHubProject(null);
        });
        return;
      }
      if (hasLiveDocument) {
        event.preventDefault();
        useAgentWorkspaceStore.getState().retireHubProjectAsk();
        setHubOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasLiveDocument, selectHubProject, setHubOpen]);

  // Keep editor-to-Hub entry focus while preserving connected Hub and external controls.
  useEffect(() => {
    // A page that has just loaded has no focus to hand over, and taking it would ring the rail before any key.
    if (navigator.userActivation?.hasBeenActive === false) return;
    // Keeping a set opens and closes the hub once per photo; the drafts bar takes the focus back, not the rail.
    if (askSetKeepFocusOwed()) return;
    // Read the section the hub opened on directly (not via a dep) so this stays a
    // mount-only effect — refocusing on later section changes would steal focus
    // from a pane the user is working in.
    const { hubSection: section, hubProjectId: projectId } = useLibraryStore.getState();
    const refs = window.innerWidth >= 640 ? desktopRailRefs : mobileRailRefs;
    const rail = refs.current.get(section);
    if (!rail?.isConnected || rail.closest('[inert]')) return;
    const document = rail.ownerDocument;
    const active = document.activeElement;
    const focusIsUnclaimed = !active || !active.isConnected || active === document.body || active === document.documentElement;
    const chrome = rail.closest('.app-chrome');
    const sameChromeOpener = active instanceof Element
      && chrome !== null
      && active.closest('.app-chrome') === chrome
      && !active.closest('#project-hub, [role="dialog"], [role="alertdialog"]');
    if (!focusIsUnclaimed && !sameChromeOpener) return;
    if (section === 'projects' && projectId !== null) {
      const liveDocId = useEditorStore.getState().document?.id ?? null;
      const link = liveDocId ? getProjectDocumentLink(liveDocId) : null;
      const refId = link?.projectId === projectId ? link.refId : null;
      const escapedRefId = refId
        ? (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(refId) : refId.replace(/["\\]/g, '\\$&'))
        : null;
      const tryFocusTile = (): boolean => {
        const root = hubRootRef.current;
        if (!root) return false;
        const pane = root.querySelector<HTMLElement>('[data-project-detail]');
        if (!pane || pane.dataset.projectScrollPending === 'true') return false;
        const tile = (escapedRefId ? root.querySelector<HTMLElement>(`[data-project-photo-target="${escapedRefId}"]`) : null)
          ?? root.querySelector<HTMLElement>('[data-project-photo-target][tabindex="0"]');
        if (!tile?.isConnected || tile.closest('[inert]')) return false;
        tile.focus({ preventScroll: true });
        return true;
      };
      if (tryFocusTile()) return;
      const root = hubRootRef.current;
      if (!root) { rail.focus(); return; }
      let done = false;
      const finish = (fallback: boolean) => {
        if (done) return;
        done = true;
        observer.disconnect();
        window.clearTimeout(timer);
        if (fallback && rail.isConnected && !rail.closest('[inert]')) {
          const cur = document.activeElement;
          if (!cur || cur === document.body || cur === document.documentElement || cur === active) rail.focus();
        }
      };
      const check = () => {
        const cur = document.activeElement;
        if (cur && cur !== document.body && cur !== document.documentElement && cur !== rail && cur !== active) {
          finish(false);
          return;
        }
        if (tryFocusTile()) finish(false);
      };
      const observer = new MutationObserver(check);
      observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-project-scroll-pending', 'tabindex'] });
      const timer = window.setTimeout(() => finish(!tryFocusTile()), 600);
      return () => { done = true; observer.disconnect(); window.clearTimeout(timer); };
    }
    rail.focus();
  }, []);

  // Focus left on another rail item follows the page, so its ring never marks a page that is not shown:
  // WebKit does not focus a clicked button, and other routes (Start's links, adaptive landing) change the page too.
  useEffect(() => {
    for (const refs of [desktopRailRefs, mobileRailRefs]) {
      const held = [...refs.current.entries()].find(([, node]) => node !== null && node === node.ownerDocument.activeElement);
      if (!held) continue;
      if (held[0] !== hubSection) refs.current.get(hubSection)?.focus({ preventScroll: true });
      return;
    }
  }, [hubSection]);

  const navigate = (section: HubSection) => {
    guardExportDeparture(() => setHubSection(section));
  };

  // Choosing Projects again from a project page goes up to all projects, as Back and Escape do;
  // setHubSection alone keeps hubProjectId, so the click would otherwise do nothing.
  const chooseRailSection = (section: HubSection) => {
    if (section === 'projects' && hubSection === 'projects' && hubProjectId !== null) {
      guardExportDeparture(() => {
        useAgentWorkspaceStore.getState().retireHubProjectAsk();
        selectHubProject(null);
      });
      return;
    }
    navigate(section);
  };

  const importFolderAsProject = () => {
    if (!actions) return;
    const pick = ({ pickFolderAsProject }: FolderPicker) => void pickFolderAsProject({
      showToast: actions.showToast,
      openFileList: actions.openFileList,
      beforeRequest: () => {
        selectHubProject(null);
        navigate('projects');
      },
    });
    if (folderPicker) pick(folderPicker);
    else void loadFolderPicker().then(pick, () => { actions.showToast(PROJECT_HUB_COPY.importFolderFailed, 'error'); });
  };

  const startNewProject = () => { requestProjectCreation(); navigate('projects'); };

  // Trying the sample photo leaves someone new: Start keeps offering the sample project until a file of their own is recent.
  const ownRecents = useMemo(() => recentWork(props.recentPreview.filter(entry => !isSamplePhotoName(entry.name)), allProjects.filter(project => !isSampleProject(project)), recoveryCopies, continueTabs, hiddenRecentWork)
    .filter(work => work.kind !== 'project' && !isSamplePhotoName(work.name)), [allProjects, continueTabs, hiddenRecentWork, props.recentPreview, recoveryCopies]);
  // The link goes with the page it is on, so focus moves to the rail item for the page that replaces it.
  const showAllRecents = () => {
    navigate('recents');
    // An export still running may ask first; the link then stays, and so does focus.
    if (useLibraryStore.getState().hubSection === 'recents') desktopRailRefs.current.get('recents')?.focus({ preventScroll: true });
  };

  const recentProjects = useStartRecentProjects();
  const ownProjects = useMemo(() => recentProjects.filter((project) => {
    if (!isPhotoSavedAlone(project)) return true;
    const onlyDoc = project.documents[0];
    if (onlyDoc && isRecentWorkHidden(hiddenRecentWork, `photo:${project.id}:${onlyDoc.id}`, projectPhotoWork(project, onlyDoc).at)) return false;
    return !ownRecents.some(work => (work.kind === 'photo' ? work.project.id : work.kind === 'unsaved' ? work.photo?.projectId : null) === project.id);
  }), [hiddenRecentWork, ownRecents, recentProjects]);
  const showAllProjects = () => {
    selectHubProject(null);
    navigate('projects');
    if (useLibraryStore.getState().hubSection === 'projects') desktopRailRefs.current.get('projects')?.focus({ preventScroll: true });
  };

  // File's hub rows call these exact handlers through the latest render's closures.
  const hubFileMenuHandlers = useRef({ startNewProject, importFolderAsProject });
  hubFileMenuHandlers.current = { startNewProject, importFolderAsProject };
  useEffect(() => publishHubFileMenuCommands({
    newProject: () => hubFileMenuHandlers.current.startNewProject(),
    importFolder: canImportFolderAsProject() ? () => hubFileMenuHandlers.current.importFolderAsProject() : null,
  }), []);

  // Arrow/Home/End roving within a rail: move the active section and carry DOM
  // focus with it (ARIA-standard for a single-select nav/tablist).
  const handleRailKeyDown = (
    event: ReactKeyboardEvent<HTMLElement>,
    refs: typeof mobileRailRefs,
  ) => {
    const next = nextHubSection(shownSection, event.key);
    if (!next) {
      return;
    }
    event.preventDefault();
    navigate(next);
    refs.current.get(next)?.focus();
  };

  const renderRailItems = (
    compact: boolean,
    refs: typeof mobileRailRefs,
  ) =>
    HUB_SECTION_METAS.map((meta, index) => {
      const Icon = sectionIcons[index]!;
      const active = meta.section === shownSection;
      return (
        <button
          aria-current={active ? 'page' : undefined}
          aria-label={compact ? meta.label : undefined}
          className={clsx(
            compact
              ? BUTTON_SEGMENT + ' shrink-0'
              : 'focus-ring flex min-h-7 items-center gap-2.5 rounded px-3 py-1 text-left text-[13px] transition-colors duration-150 ease-pro',
            !compact && (active ? 'bg-accent-surface font-medium text-primary' : 'text-secondary hover:bg-hover hover:text-primary'),
          )}
          data-hub-nav={compact ? undefined : meta.section}
          data-hub-section-focus={meta.section}
          key={meta.section}
          onClick={() => chooseRailSection(meta.section)}
          ref={(node) => {
            refs.current.set(meta.section, node);
          }}
          tabIndex={active ? 0 : -1}
          type="button"
        >
          <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
          {meta.label}
        </button>
      );
    });

  // A refused switch leaves the requested card and its retry path in the hub.
  const handleContinue = async (tabId: string, isCurrentRequest?: () => boolean) => {
    const request = ++continueRequestRef.current;
    try {
      const activated = await onActivateTab(tabId);
      if (
        activated && request === continueRequestRef.current &&
        useEditorStore.getState().hubOpen && (isCurrentRequest?.() ?? true)
      ) {
        setHubOpen(false);
        return true;
      }
    } catch {
      // A rejected activation has no confirmed target; keep its card available for retry.
    }
    return false;
  };
  const showToast = actions?.showToast;
  // An import that left out a photo because it is here with edits says so, with the way to add it all the same.
  useEffect(() => showToast && onEditedPhotosFound((found) => {
    void import('./offerEditedPhotoCopies').then(({ offerEditedPhotoCopies }) => { offerEditedPhotoCopies(found, showToast); }, () => undefined);
  }), [showToast]);
  const showTab = (tabId: string) => { void handleContinue(tabId); };
  const restoreUnsaved = props.recoveryNotice?.onRestore ?? props.onReviewRecovery;
  const recentOpener = useOpenRecentWork({ recentAssets: props.recentAssets, onOpenRecent: props.onOpenRecent, onRestoreUnsaved: restoreUnsaved, onShowTab: showTab });

  const activeMeta =
    HUB_SECTION_METAS.find((meta) => meta.section === shownSection) ??
    HUB_SECTION_METAS[0];
  const askEntryClass = clsx(BUTTON_ASK_ENTRY, '[@media(pointer:coarse)]:h-11', mobileSearchOpen && 'max-sm:hidden');
  const groupEngineSending = useGroupEngineSending();
  // A brand-new library (no project, no recent, no open photo) already shows "Drop product photos
  // here"; a header Ask asking for a photo there would be a second front door, so it
  // waits for the first photo. A live legacy run (its refusal) or a sending group run (its reopen)
  // keeps the button, because hiding it would strand that run.
  // The editor keeps an empty tab when nothing is open; it is not an open photo.
  const hasOpenDocument = props.continueTabs.some(tab => tab.kind === 'document');
  const showHeaderAsk = searchVisible || hasLiveDocument || hasOpenDocument
    || legacyRunActive || groupEngineSending;
  const askProjectId = inProjectDetail ? hubProjectId : null;
  const askDestination = askProjectId !== null
    ? ASK_ENTRY_COPY.hubProjectDestination
    : hasLiveDocument || hasOpenDocument
      ? ASK_ENTRY_COPY.hubDestination
      : ASK_ENTRY_COPY.hubEmptyDestination;
  const openHubAsk = () => {
    const library = useLibraryStore.getState();
    const currentProjectId = library.hubSection === 'projects'
      && library.projects.some(
        (project) => project.id === library.hubProjectId && project.archivedAt === undefined && project.deletedAt === undefined,
      )
      ? library.hubProjectId
      : null;
    // A control from the previous route must not open Ask in the wrong workspace.
    if (currentProjectId !== askProjectId) return;
    if (askProjectId !== null) {
      openHubProjectAskEntry(__AGENT_RUNS__, askProjectId);
      return;
    }
    if (hasLiveGroupEngineRun() && reopenAskForHubGroupRun()) return;
    if (openAskEntry(__AGENT_RUNS__)) {
      useAgentWorkspaceStore.setState({ projectScopeId: null });
      rememberAskTriageProject(null, useEditorStore.getState().document?.id ?? null);
      useEditorStore.getState().leaveHubForAsk();
    }
  };

  return (
    <section
      aria-label="Projects"
      aria-busy={(props.documentTabsBusy ?? false) || openingPhoto !== null}
      className="cq-inline absolute inset-0 z-page flex flex-col bg-app"
      id="project-hub"
      ref={hubRootRef}
      tabIndex={-1}
      onDragEnter={warmEditorEntry}
    >
      <HubDropOverlay enabled={!inProjectDetail && !props.documentTabsBusy && openingPhoto === null} converts={shownSection !== 'projects'} />
      {/* A photo the browser can draw is shown where the editor will put it; any other open keeps the status line. */}
      {openingPhoto ? <HubOpeningPhoto key={openingPhoto.url} photo={openingPhoto} /> : props.documentTabsBusy && !openingWaitShown && !(keepingPhotos && shownSection === 'projects') ? <div className="wait-quiet pointer-events-none absolute inset-0 z-cover grid place-items-center bg-[color-mix(in_srgb,var(--bg-app)_84%,transparent)] backdrop-blur-[2px]" data-hub-opening="true">
        <p role="status" className="rounded-floating border border-hairline bg-elevated px-4 py-3 text-[13px] text-primary shadow-floating">{START_SECTION_COPY.openingPhoto}</p>
      </div> : null}
      <header className="flex h-12 shrink-0 items-center gap-2 bg-app px-2 sm:pl-2 sm:pr-4" data-hub-header>
        {/* Ask leads the bar so its left edge and height match the section nav below it (nav: p-2, min-h-7);
            the title follows. The title truncates on compact headers and yields its row to the
            expanded phone search field, preventing horizontal overflow at 320px. */}
        {/* Two explicit branches, not one button with `disabled={legacyRunActive}`:
            a disabled native button fires no pointer events and takes no focus,
            so a Tooltip wrapped around it would open for nobody. The refusal
            keeps the native `title` AND rides an sr-only description; the live
            button drops `title` for the Tooltip primitive this header already
            uses, and says where the click goes. */}
        {__AGENT_RUNS__ && showHeaderAsk ? (legacyRunActive ? (
          <>
            <button type="button" aria-describedby={ASK_ENTRY_BUSY_DESCRIPTION_ID} aria-label={ASK_ENTRY_COPY.open} data-hub-open-ask
              className={askEntryClass}
              disabled title={ASK_ENTRY_COPY.legacyBusy}
              onClick={openHubAsk}><AskMark size={14} />{ASK_ENTRY_COPY.label}</button>
            <p className="sr-only" id={ASK_ENTRY_BUSY_DESCRIPTION_ID}>{ASK_ENTRY_COPY.legacyBusy}</p>
          </>
        ) : (
          <Tooltip
            content={(
              <span className="block max-w-[230px]">
                {askProjectId !== null
                  ? <span className="block font-medium">{askDestination}</span>
                  : <>
                    <span className="block font-medium">{ASK_ENTRY_COPY.description}</span>
                    <span className="mt-1 block leading-4 text-secondary">{askDestination}</span>
                  </>}
              </span>
            )}
            side="bottom"
          >
            <button type="button" aria-label={ASK_ENTRY_COPY.open} data-hub-open-ask
              className={askEntryClass}
              onFocus={warmEditorEntry}
              onPointerDown={warmEditorEntry}
              onPointerEnter={warmEditorEntry}
              onClick={openHubAsk}><AskMark size={14} live={groupEngineSending ? { working: true } : undefined} />{ASK_ENTRY_COPY.label}</button>
          </Tooltip>
        )) : null}

        {/* Every top-level hub section shows its h1 here; inside an open project (`inProjectDetail`)
            ProjectDetail shows the title as a text field, so this heading is sr-only there and carries the
            project's name: it is the page's only heading that says which project this is. */}
        <h1 className={clsx('min-w-[2.5rem] sm:shrink-0 truncate text-[15px] font-semibold text-primary', !projectsCountLabel && 'sm:w-20', inProjectDetail && 'sr-only', mobileSearchOpen && 'max-sm:hidden')}>
          {openProjectName ?? activeMeta.label}
        </h1>
        {/* The short count is for the eye; a screen reader hears the full words beside it. */}
        {projectsCountLabel ? (
          <>
            <span
              aria-hidden="true"
              className={clsx('numeric shrink-0 whitespace-nowrap text-[11px] text-secondary', mobileSearchOpen && 'max-sm:hidden')}
              data-project-count
            >
              {projectsCountLabel}
            </span>
            <span className="sr-only">{PROJECT_HUB_COPY.projectCountSpoken(projectsCountLabel)}</span>
          </>
        ) : null}

        {/* Hub-wide search — gated on the library having content to search (empty
            profiles show no search affordance). Below sm it collapses to an
            expanding icon field (matching the mobile segmented-row collapse); the
            field pops in when the icon is tapped and the dropdown anchors to it. */}
        {searchVisible ? (
        <div
          className={clsx('relative ml-auto flex shrink-0 items-center', mobileSearchOpen && 'max-sm:flex-1')}
          ref={searchContainerRef}
        >
          <button
            ref={mobileSearchTriggerRef}
            aria-expanded={mobileSearchOpen}
            aria-label={PROJECT_HUB_SEARCH_COPY.ariaLabel}
            className={clsx(
              'btn btn-quiet focus-ring mo-press inline-flex h-10 w-10 items-center justify-center rounded bg-button-fill text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover sm:hidden',
              mobileSearchOpen && 'hidden',
            )}
            onClick={() => {
              setMobileSearchOpen(true);
            }}
            type="button"
          >
            <Search aria-hidden="true" className="h-4 w-4" />
          </button>

          <div className={clsx('relative items-center', mobileSearchOpen ? 'flex' : 'hidden', 'sm:flex')}>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-muted"
            />
            <input
              aria-activedescendant={
                searchActive && orderedResults[activeResultIndex]
                  ? `${HUB_SEARCH_LIST_ID}-option-${activeResultIndex}${secondChoiceActive ? '-second' : ''}`
                  : undefined
              }
              aria-autocomplete="list"
              aria-controls={HUB_SEARCH_LIST_ID}
              aria-expanded={searchActive}
              aria-label={PROJECT_HUB_SEARCH_COPY.ariaLabel}
              aria-keyshortcuts={inProjectDetail ? undefined : '/'}
              autoComplete="off"
              className={FIELD_CLASS.panel + ' w-[10.5rem] pl-7 pr-7 placeholder-shown:pr-2 focus:bg-control-fill-hover max-sm:w-[calc(100vw-1rem)] sm:w-[17.5rem] [@media(pointer:coarse)]:pr-12'}
              data-hub-search
              onChange={(event) => {
                setSearchResultLimit(HUB_SEARCH_PAGE_SIZE);
                setQuery(event.target.value);
                setSearchPopoverOpen(true);
              }}
              onClick={() => {
                setSearchPopoverOpen(true);
              }}
              onFocus={() => {
                setSearchPopoverOpen(true);
              }}
              onCompositionStart={() => {
                searchComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                searchComposingRef.current = false;
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder={PROJECT_HUB_SEARCH_COPY.placeholder}
              ref={searchInputRef}
              role="combobox"
              type="text"
              value={query}
            />
            {query ? (
              <button
                aria-label={PROJECT_HUB_SEARCH_COPY.clearLabel}
                className="focus-ring absolute right-1 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted hover:text-primary [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus({ preventScroll: true });
                }}
                type="button"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            ) : inProjectDetail ? null : <FindFieldKeyCap className="[body:has([data-projects-find])_&]:hidden" />}

            {searchActive ? (
              /* The positioned surface is a plain wrapper so the overflow row can
                 be a sibling of the listbox: a non-`option` child of
                 `role="listbox"` is an ARIA violation, and a row inside the list
                 would corrupt the `orderedResults.indexOf(result)` coordinate
                 space that `aria-activedescendant` and `activeIndex` share.
                 `data-hub-search-results` stays on the listbox — two e2e specs
                 scope assertions to it. */
              <div className="absolute right-0 top-full z-cover mt-1 w-[min(26rem,calc(100vw-2rem))] rounded-floating border border-hairline bg-elevated text-primary shadow-floating">
                {/* The chips earn their row only when they can reach something hidden:
                    more matches than shown, or a narrowed kind to step back from.
                    Empty kinds drop out (the active one stays) so one line holds them. */}
                {allMatchTotal > orderedResultCount || searchKind !== 'all' ? (
                <div aria-label={PROJECT_HUB_SEARCH_COPY.kindLabel} className="flex flex-nowrap gap-1 max-sm:overflow-x-auto border-b border-border px-2 py-1.5" role="group">
                  {([
                    ['all', PROJECT_HUB_SEARCH_COPY.kindAll, allMatchTotal],
                    ['project', PROJECT_HUB_SEARCH_COPY.kindProject, kindTotals.project],
                    ['document', PROJECT_HUB_SEARCH_COPY.kindDocument, kindTotals.document],
                    ['recent', PROJECT_HUB_SEARCH_COPY.kindRecent, kindTotals.recent],
                    ['notes', PROJECT_HUB_SEARCH_COPY.kindNotes, kindTotals.notes],
                  ] as const).filter(([kind, , total]) => total > 0 || searchKind === kind).map(([kind, label, total]) => (
                    <button
                      aria-pressed={searchKind === kind}
                      className={clsx(
                        'btn btn-ghost focus-ring mo-press h-6 min-w-11 shrink-0 whitespace-nowrap rounded-full px-2 text-[12px] font-medium [@media(pointer:coarse)]:min-h-11 transition-colors duration-150 ease-pro',
                        searchKind === kind ? 'bg-accent-surface-strong text-primary' : 'text-secondary hover:bg-button-fill hover:text-primary',
                      )}
                      data-hub-search-kind={kind}
                      key={kind}
                      onMouseDown={(event) => {
                        event.preventDefault();
                      }}
                      onClick={() => {
                        setSearchKind(kind);
                        setSearchResultLimit(HUB_SEARCH_PAGE_SIZE);
                        setActiveIndex(0);
                        searchInputRef.current?.focus({ preventScroll: true });
                      }}
                      type="button"
                    >
                      {label} <span className="numeric text-secondary">{countText(total)}</span>
                    </button>
                  ))}
                </div>
                ) : null}
                <div
                  aria-label="Search results"
                  className="max-h-[60vh] overflow-y-auto py-1"
                  data-hub-search-results
                  id={HUB_SEARCH_LIST_ID}
                  ref={searchListRef}
                  role="listbox"
                >
                  {!orderedResults.length ? (
                    <div className="flex flex-col items-center gap-3 p-6 text-center text-[12px] text-secondary" data-hub-search-empty>
                      <Spot name="searchMiss" size={72} />
                      <p>{emptySentence}</p>
                    </div>
                  ) : (
                    <>
                      {projectResults.length ? (
                        <div aria-label={PROJECT_HUB_SEARCH_COPY.projectsGroup} role="group">
                          <div className={`px-3 pb-1 pt-1.5 ${DIALOG_SECTION_LABEL_CLASS}`}>
                            {PROJECT_HUB_SEARCH_COPY.projectsGroup}
                          </div>
                          {projectResults.map(renderSearchRow)}
                        </div>
                      ) : null}
                      {documentResults.length ? (
                        <div aria-label={PROJECT_HUB_SEARCH_COPY.documentsGroup} role="group">
                          <div className={`px-3 pb-1 pt-1.5 ${DIALOG_SECTION_LABEL_CLASS}`}>
                            {PROJECT_HUB_SEARCH_COPY.documentsGroup}
                          </div>
                          {documentResults.map(renderSearchRow)}
                        </div>
                      ) : null}
                      {recentResults.length ? (
                        <div aria-label={PROJECT_HUB_SEARCH_COPY.recentsGroup} role="group">
                          <div className={`px-3 pb-1 pt-1.5 ${DIALOG_SECTION_LABEL_CLASS}`}>
                            {PROJECT_HUB_SEARCH_COPY.recentsGroup}
                          </div>
                          {recentResults.map(renderSearchRow)}
                        </div>
                      ) : null}
                      {notesResults.length ? (
                        <div aria-label={PROJECT_HUB_SEARCH_COPY.notesGroup} role="group">
                          <div className={`px-3 pb-1 pt-1.5 ${DIALOG_SECTION_LABEL_CLASS}`}>
                            {PROJECT_HUB_SEARCH_COPY.notesGroup}
                          </div>
                          {notesResults.map(renderSearchRow)}
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
                {matchTotal > orderedResults.length ? (
                  <div className="flex items-center justify-between gap-2 border-t border-border py-1 pl-3 pr-1">
                    <p className="numeric min-w-0 truncate text-[11px] text-secondary" data-hub-search-overflow
                      title={PROJECT_HUB_SEARCH_COPY.truncated(orderedResults.length, matchTotal, trimmedQuery)}>
                      {PROJECT_HUB_SEARCH_COPY.truncated(orderedResults.length, matchTotal, trimmedQuery)}
                    </p>
                    <button
                      aria-controls={HUB_SEARCH_LIST_ID}
                      className="btn btn-ghost focus-ring mo-press min-h-7 min-w-11 shrink-0 rounded px-2 text-[12px] font-medium text-primary hover:bg-button-fill [@media(pointer:coarse)]:min-h-11"
                      data-hub-search-more
                      onClick={() => {
                        setSearchResultLimit((limit) => limit + HUB_SEARCH_PAGE_SIZE);
                        searchInputRef.current?.focus({ preventScroll: true });
                      }}
                      type="button"
                    >
                      {PROJECT_HUB_SEARCH_COPY.showMore(
                        Math.min(HUB_SEARCH_PAGE_SIZE, matchTotal - orderedResults.length),
                      )}
                    </button>
                  </div>
                ) : null}
                {kindHidesMatches ? (
                  <div className="border-t border-border p-1">
                    <button
                      aria-controls={HUB_SEARCH_LIST_ID}
                      className="btn btn-ghost focus-ring mo-press min-h-7 min-w-11 rounded px-2 text-[12px] font-medium text-primary hover:bg-button-fill [@media(pointer:coarse)]:min-h-11"
                      data-hub-search-show-all
                      onClick={() => {
                        setSearchKind('all');
                        setSearchResultLimit(HUB_SEARCH_PAGE_SIZE);
                        setActiveIndex(0);
                        searchInputRef.current?.focus({ preventScroll: true });
                      }}
                      type="button"
                    >
                      {PROJECT_HUB_SEARCH_COPY.showAll(allMatchTotal)}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            <span aria-live="polite" className="sr-only" data-hub-search-announcement>
              {searchActive
                ? !orderedResults.length
                  ? emptySentence
                  : matchTotal > orderedResults.length
                    ? PROJECT_HUB_SEARCH_COPY.truncated(orderedResults.length, matchTotal, trimmedQuery)
                    : PROJECT_HUB_SEARCH_COPY.resultCount(orderedResults.length, trimmedQuery)
                : ''}
            </span>
          </div>
        </div>
        ) : null}

        {/* Finding an open document sits beside the search it complements, not in a row of its own. */}
        <div className={clsx('flex shrink-0 items-center', !searchVisible && 'ml-auto', mobileSearchOpen && 'max-sm:hidden')}>
          <OpenDocumentsButton activeTabId={props.activeTabId ?? null} busy={props.documentTabsBusy ?? false}
            onActivate={handleContinue} onReviewRecovery={props.onReviewRecovery} showTrigger={hasOpenDocument || recoverable} tabs={continueTabs} />
        </div>

      </header>

      <div className={clsx('shrink-0 overflow-x-auto border-b border-border bg-panel px-3 py-2',
        askProjectId === null ? 'sm:hidden' : 'project-detail-compact-nav')}>
        <div
          aria-label="Projects sections"
          className={SEGMENT_TRACK}
          onKeyDown={(event) => handleRailKeyDown(event, mobileRailRefs)}
          role="navigation"
        >
          {renderRailItems(true, mobileRailRefs)}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className={clsx('w-[168px] shrink-0 flex-col bg-app',
          askProjectId === null ? 'hidden sm:flex' : 'project-detail-side-nav')}>
          <nav
            aria-label="Projects sections"
            className="flex flex-col gap-1 p-2"
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' && shownSection !== 'projects' && focusHubCards(hubRootRef.current)) event.preventDefault();
              else handleRailKeyDown(event, desktopRailRefs);
            }}
          >
            {renderRailItems(false, desktopRailRefs)}
          </nav>
          {/* Outside the nav on purpose: the rail's arrow keys rove its sections only; this is one more Tab stop after them. */}
          <div className="mt-auto flex min-w-0 flex-col">
          {props.onReviewRecovery && recoverable && !props.recoveryReviewOpen && !props.recoveryNotice ? (
            <button className={clsx('btn focus-ring mo-press mx-2 mb-2 flex min-h-7 shrink-0 items-center gap-2.5 whitespace-nowrap rounded border px-3 text-left text-[12px] font-medium transition-colors duration-150 ease-pro', BUTTON_FILL.ghost)}
              onClick={props.onReviewRecovery} type="button">
              <History aria-hidden="true" className="h-4 w-4 shrink-0" />
              {RECOVERY_RAIL_LABEL}
            </button>
          ) : null}
          <div data-hub-activity-seat="true" ref={hubActivitySeatRef} />
          </div>
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <RecoveryStartupNotice notice={props.recoveryNotice ?? null} />
          <WaitingWish onOpen={openHubAsk} />
          {/* Keyed: going to another project page or back is the person's move, and its strip is there at once. */}
          <ContinueStrip key={inProjectDetail ? hubProjectId : null} activeTabId={props.activeTabId ?? null} onContinue={handleContinue} tabs={visibleContinueTabs} />
          <ProjectCleanupNotice className="mx-4 mt-2" />

          {shownSection === 'projects' ? (
            <HubProjectsCountContext.Provider value={setReportedProjectsCount}>
              <div className="flex min-h-0 flex-1 flex-col animate-fade-in" data-hub-section={hubSection}>
                {hubAdaptiveLandingPending && hydrationStatus !== 'error' ? <ProjectsLoading /> : projectsSlot}
              </div>
            </HubProjectsCountContext.Provider>
          ) : shownSection === 'recents' ? (
            <div className="flex min-h-0 flex-1 flex-col animate-fade-in" data-hub-section="recents">
              <RecentsSection
                onOpenFilePicker={props.onOpenFilePicker}
                onOpenProjects={() => { selectHubProject(null); navigate('projects'); }}
                onOpenRecent={props.onOpenRecent}
                recentAssets={props.recentAssets}
                onRestoreUnsaved={restoreUnsaved}
                onShowTab={showTab}
                works={recentWorks}
              />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col animate-fade-in" data-hub-section="start">
              <StartSection
                newMeta={props.newMeta}
                onCreateNewDocument={props.onCreateNewDocument}
                onCreateSample={props.onCreateSample}
                onImportFolder={onImportFolder}
                onImportFolderAsProject={importFolderAsProject}
                onOpenFilePicker={onOpenFilePicker}
                onOpenNewDocumentSetup={onOpenNewDocumentSetup}
                onOpenProjects={startNewProject}
                onSampleProject={() => { selectHubProject(null); navigate('projects'); }}
                onOpenSampleTour={props.onOpenSampleTour}
                onPasteImage={props.onPasteImage}
                openMeta={props.openMeta}
                pasteMeta={props.pasteMeta}
                quickCanvasRequest={props.quickCanvasRequest}
                recent={ownRecents.length > 0 || ownProjects.length > 0 ? <>
                  {ownRecents.length > 0 ? <StartRecentRow count={ownProjects.length > 0 ? 4 : 8} works={ownRecents} onOpenRecent={props.onOpenRecent} onRestoreUnsaved={restoreUnsaved} onShowTab={showTab} onShowAll={showAllRecents} recentAssets={props.recentAssets} /> : null}
                  {ownProjects.length > 0 ? <Suspense fallback={START_PROJECT_ROW_SEAT}><StartProjectRow onShowAll={showAllProjects} projects={ownProjects} /></Suspense> : null}
                </> : undefined}
                sampleMeta={props.sampleMeta}
                sampleTourItems={props.sampleTourItems}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
