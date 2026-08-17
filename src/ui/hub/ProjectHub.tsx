import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';

import { clsx } from 'clsx';
import { FilePlus2, FolderInput, FolderKanban, FolderOpen, History, Search, Sparkles, X } from 'lucide-react';

import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { Tooltip } from '@/ui/primitives';
import type { DocumentTabSummary } from '@/lib/documentTabs';
import type { MatchRange } from '@/lib/commandPaletteCore';
import { searchLibrary, type HubSearchResult } from '@/lib/library/hubSearch';

import { ContinueStrip } from './ContinueStrip';
import { RecentsSection, type RecentsSectionProps } from './RecentsSection';
import { StartSection, type StartSectionProps } from './StartSection';
import {
  HUB_SECTION_METAS,
  type HubSection,
  initialHubSection,
  nextHubSection,
  showHubQuickActions,
  showHubSearch,
} from './hubModel';

/** lucide icon per nav-rail section — kept in the shell (JSX) so `hubModel` stays React-free. */
const sectionIcons: Record<HubSection, typeof FolderKanban> = {
  projects: FolderKanban,
  recents: History,
  start: Sparkles,
};

/** DOM id of the search results listbox — referenced by the combobox's `aria-controls`. */
const HUB_SEARCH_LIST_ID = 'hub-search-results';

/** How long a jumped-to document tile stays flashed before the highlight clears (ms). */
const SEARCH_HIT_FLASH_MS = 1_600;

/**
 * Render `text` with the fuzzy-match `ranges` wrapped in accent `<mark>`s.
 * Replicates the command-palette `highlightTitle` idiom so hub-search results
 * highlight identically (CommandPalette.tsx:49-57).
 */
function highlightRanges(text: string, ranges: readonly MatchRange[]): ReactNode {
  if (ranges.length === 0) {
    return text;
  }

  const segments: Array<{ text: string; match: boolean }> = [];
  let cursor = 0;

  for (const [start, end] of ranges) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), match: false });
    }
    segments.push({ text: text.slice(start, end), match: true });
    cursor = end;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), match: false });
  }

  return segments.map((segment, index) => (
    <Fragment key={index}>
      {segment.match ? (
        <mark className="bg-transparent font-semibold text-accent-hover">{segment.text}</mark>
      ) : (
        segment.text
      )}
    </Fragment>
  ));
}

// `onJumpToStart` is the Recents empty-state CTA and `onOpenProjects` is Start's
// empty-library CTA; the hub wires both to its own rail navigation, and it feeds
// `projectCount` from the library store, so none are part of the public prop
// surface.
export interface ProjectHubProps
  extends Omit<StartSectionProps, 'onOpenProjects' | 'projectCount'>,
    Omit<RecentsSectionProps, 'onJumpToStart'> {
  /**
   * The Projects pane content, injected by the caller. Kept a slot (rather than
   * importing the Projects section directly) so this shell compiles standalone in
   * imp8-02; imp8-03 feeds the real lazy Projects section.
   */
  projectsSlot: ReactNode;
  /** Open document tabs, projected into the Continue-editing strip. */
  continueTabs: readonly DocumentTabSummary[];
  /** Activate a tab (the shell also leaves the hub afterwards). */
  onActivateTab: (tabId: string) => void;
  /** Whether a live document is open — gates the Esc "return to editor" branch. */
  hasLiveDocument: boolean;
}

/**
 * `ProjectHub` — the IMP8 PM-first landing surface. A route-free, full-bleed
 * layer rendered as a sibling of the WebGL canvas inside the always-mounted
 * `#canvas-workspace` section (so the GL branch never unmounts). It inverts the
 * app: you land here and *leave* to edit. Three nav-rail sections — Projects,
 * Recents, Start — plus a Continue-editing strip above the active pane whenever a
 * document tab is live.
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

  const hydrated = useLibraryStore((state) => state.hydrated);
  const projects = useLibraryStore((state) => state.projects);
  const projectCount = projects.length;
  const hubSection = useLibraryStore((state) => state.hubSection);
  const hubProjectId = useLibraryStore((state) => state.hubProjectId);
  const setHubSection = useLibraryStore((state) => state.setHubSection);
  const selectHubProject = useLibraryStore((state) => state.selectHubProject);
  const setHubSearchHit = useLibraryStore((state) => state.setHubSearchHit);
  const setHubOpen = useEditorStore((state) => state.setHubOpen);

  // Header dedup + gating (IMP10): the quick actions duplicate Start's tiles, and
  // the search surface is pointless against a provably-empty corpus. Both are pure
  // predicates (hubModel) so the boot-gating rules are unit-tested, not eyeballed.
  const quickActionsVisible = showHubQuickActions(hubSection);
  const searchVisible = showHubSearch(projectCount, props.recentPreview.length);

  // Hub-wide search. `query` drives a pure re-scan of the in-memory project
  // corpus on every keystroke (searchLibrary builds no index — the PropertiesPanel
  // opSearch idiom, PropertiesPanel.tsx:284-313). `activeIndex` is the roving
  // selection over the *display-ordered* flat result list (projects then
  // documents), surfaced via aria-activedescendant.
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchHitTimerRef = useRef<number | null>(null);

  const trimmedQuery = query.trim();
  const searchResults = useMemo(() => searchLibrary(projects, query), [projects, query]);
  // Group for display (Projects above Documents) but keep one flat, display-ordered
  // list so the roving index and the rendered rows share a coordinate space.
  const projectResults = useMemo(
    () => searchResults.filter((result) => result.kind === 'project'),
    [searchResults],
  );
  const documentResults = useMemo(
    () => searchResults.filter((result) => result.kind === 'document'),
    [searchResults],
  );
  const orderedResults = useMemo(
    () => [...projectResults, ...documentResults],
    [projectResults, documentResults],
  );
  const searchActive = trimmedQuery.length > 0;

  // Clamp/reset the roving selection whenever the result set changes so the
  // highlight never points past the list (or lingers on a stale row).
  useEffect(() => {
    setActiveIndex(0);
  }, [trimmedQuery]);

  // Clear any pending flash timer on unmount so it can't fire into a torn-down store.
  useEffect(
    () => () => {
      if (searchHitTimerRef.current !== null) {
        window.clearTimeout(searchHitTimerRef.current);
      }
    },
    [],
  );

  // Jump to a result: projects land on their detail view; documents additionally
  // flash the target tile via the ephemeral store field (data-doc-search-hit),
  // cleared after a beat so the highlight is momentary. Both dismiss the dropdown.
  const activateSearchResult = (result: HubSearchResult) => {
    setHubSection('projects');
    selectHubProject(result.projectId);
    if (result.kind === 'document' && result.refId) {
      setHubSearchHit(result.refId);
      if (searchHitTimerRef.current !== null) {
        window.clearTimeout(searchHitTimerRef.current);
      }
      searchHitTimerRef.current = window.setTimeout(() => {
        useLibraryStore.getState().setHubSearchHit(null);
        searchHitTimerRef.current = null;
      }, SEARCH_HIT_FLASH_MS);
    }
    userNavigatedRef.current = true;
    setQuery('');
    setMobileSearchOpen(false);
    searchInputRef.current?.blur();

    // Selecting a result for the detail that is already mounted does not change
    // `project.id`, so ProjectDetail's mount/focus effect cannot re-run. Focus the
    // labelled title after React commits either the existing or newly selected
    // detail so every search activation announces the destination consistently.
    let remainingFrames = 2;
    const focusResultTitle = () => {
      const detail = Array.from(window.document.querySelectorAll<HTMLElement>('[data-project-detail]'))
        .find((element) => element.dataset.projectDetail === result.projectId);
      const title = detail?.querySelector<HTMLInputElement>('[data-project-detail-title]');
      if (title) {
        title.focus({ preventScroll: true });
        return;
      }
      remainingFrames -= 1;
      if (remainingFrames > 0) {
        window.requestAnimationFrame(focusResultTitle);
      }
    };
    window.requestAnimationFrame(focusResultTitle);
  };

  // Search-field keys are owned here (and sealed with stopPropagation) so they
  // never reach the hub's global Esc handler: Arrow roving, Enter to activate,
  // Esc to clear-then-blur.
  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      if (orderedResults.length === 0) {
        return;
      }
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, orderedResults.length - 1));
      return;
    }
    if (event.key === 'ArrowUp') {
      if (orderedResults.length === 0) {
        return;
      }
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
      return;
    }
    if (event.key === 'Enter') {
      const target = orderedResults[activeIndex];
      if (target) {
        event.preventDefault();
        activateSearchResult(target);
      }
      return;
    }
    if (event.key === 'Escape') {
      // Own Esc here so it never fights the hub's global "back / return to editor"
      // handler: first Esc clears the query (keeping focus), second Esc blurs.
      event.stopPropagation();
      if (query.length > 0) {
        event.preventDefault();
        setQuery('');
        return;
      }
      setMobileSearchOpen(false);
      searchInputRef.current?.blur();
    }
  };

  const activeDescendantId = orderedResults[activeIndex]
    ? `${HUB_SEARCH_LIST_ID}-option-${activeIndex}`
    : undefined;

  // One listbox option. `onMouseDown` (not `onClick`) with `preventDefault`
  // activates without first blurring the input — the blur would tear the dropdown
  // down before the click resolved.
  const renderSearchRow = (result: HubSearchResult): ReactNode => {
    const index = orderedResults.indexOf(result);
    const active = index === activeIndex;

    return (
      <div
        aria-selected={active}
        className={clsx(
          'cursor-pointer px-3 py-1.5',
          active ? 'bg-active text-primary' : 'text-secondary hover:bg-hover hover:text-primary',
        )}
        data-hub-search-result
        id={`${HUB_SEARCH_LIST_ID}-option-${index}`}
        key={`${result.kind}-${result.projectId}-${result.refId ?? ''}`}
        onMouseDown={(event) => {
          if (event.button !== 0) {
            return;
          }
          event.preventDefault();
          activateSearchResult(result);
        }}
        onMouseEnter={() => setActiveIndex(index)}
        role="option"
      >
        <span className="block min-w-0 truncate text-[13px]">{highlightRanges(result.title, result.titleRanges)}</span>
        {result.kind === 'document' && result.projectName ? (
          <span className="block min-w-0 truncate text-[11px] text-muted">in {result.projectName}</span>
        ) : null}
        {result.snippet ? (
          <span className="block min-w-0 truncate text-[11px] text-muted">
            {highlightRanges(result.snippet, result.snippetRanges ?? [])}
          </span>
        ) : null}
      </div>
    );
  };

  // Adaptive landing: pick the initial section exactly once, when the library
  // cache first hydrates and only if the user hasn't navigated the rail yet. A
  // ref (not state) because this must not re-run on later project-count changes.
  const userNavigatedRef = useRef(false);
  const adaptiveAppliedRef = useRef(false);
  useEffect(() => {
    if (hydrated && !adaptiveAppliedRef.current && !userNavigatedRef.current) {
      adaptiveAppliedRef.current = true;
      setHubSection(initialHubSection(projectCount));
    }
  }, [hydrated, projectCount, setHubSection]);

  // Esc: detail open → back to the grid; else a live document exists → return to
  // the editor; else no-op (a fresh boot with no document stays on the hub).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      // Yield to anything that already consumed this Esc — a Radix dialog layered
      // above the hub (e.g. Delete Project) calls preventDefault to close itself;
      // without this guard the same keystroke would also pop detail→grid (IMP10).
      if (event.defaultPrevented) {
        return;
      }
      if (hubProjectId !== null) {
        event.preventDefault();
        selectHubProject(null);
        return;
      }
      if (hasLiveDocument) {
        event.preventDefault();
        setHubOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hubProjectId, hasLiveDocument, selectHubProject, setHubOpen]);

  // Roving-tabindex plumbing: each rail button registers itself so the keyboard
  // handler can move DOM focus, and so the hub can focus the active item on open.
  // The two rail renderings (sm+ vertical nav, below-`sm` segmented row) keep
  // separate maps because both live in the DOM at once (CSS toggles visibility).
  const desktopRailRefs = useRef<Map<HubSection, HTMLButtonElement | null>>(new Map());
  const mobileRailRefs = useRef<Map<HubSection, HTMLButtonElement | null>>(new Map());

  // Hydration can adapt the landing section from the default Projects rail to
  // Start for an empty profile. If the default rail item already held focus,
  // carry it to the newly active item so a tab stop never points at an inactive
  // section.
  useEffect(() => {
    const activeElement = window.document.activeElement;
    const railItems = [
      ...desktopRailRefs.current.values(),
      ...mobileRailRefs.current.values(),
    ].filter((item): item is HTMLButtonElement => item !== null);
    if (!railItems.some((item) => item === activeElement)) {
      return;
    }
    const prefersDesktopRail =
      typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 640px)').matches;
    (prefersDesktopRail ? desktopRailRefs : mobileRailRefs).current.get(hubSection)?.focus();
  }, [hubSection]);

  // First focus lands on the active rail item whenever the hub opens (this
  // component mounts fresh each time `hubOpen` flips true). Focus the rail that is
  // actually on-screen at the current width so focus never lands on a hidden node.
  useEffect(() => {
    const prefersDesktopRail =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 640px)').matches
        : true;
    const refs = prefersDesktopRail ? desktopRailRefs : mobileRailRefs;
    // Read the section the hub opened on directly (not via a dep) so this stays a
    // mount-only effect — refocusing on later section changes would steal focus
    // from a pane the user is working in.
    refs.current.get(useLibraryStore.getState().hubSection)?.focus();
  }, []);

  const navigate = (section: HubSection) => {
    userNavigatedRef.current = true;
    setHubSection(section);
  };

  // Arrow/Home/End roving within a rail: move the active section and carry DOM
  // focus with it (ARIA-standard for a single-select nav/tablist).
  const handleRailKeyDown = (
    event: ReactKeyboardEvent<HTMLElement>,
    refs: MutableRefObject<Map<HubSection, HTMLButtonElement | null>>,
  ) => {
    const next = nextHubSection(hubSection, event.key);
    if (next === null) {
      return;
    }
    event.preventDefault();
    navigate(next);
    refs.current.get(next)?.focus();
  };

  // Continue-strip cards jump back into the editor: activate the tab, then leave
  // the hub (setHubOpen(false) is safe now that the tab's document is live).
  const handleContinue = (tabId: string) => {
    onActivateTab(tabId);
    setHubOpen(false);
  };

  const activeMeta = HUB_SECTION_METAS.find((meta) => meta.section === hubSection) ?? HUB_SECTION_METAS[0];

  return (
    <section
      aria-label="Project Hub"
      className="absolute inset-0 z-30 flex flex-col bg-app"
      id="project-hub"
      // The hub overlays the canvas section, whose pointer handlers run whenever
      // a document is live; without this, real pointerdowns inside the hub reach
      // the canvas pointer-capture path and swallow button clicks.
      onPointerDown={(event) => event.stopPropagation()}
    >
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-panel px-2 sm:px-4">
        {/* The title truncates on compact headers and yields its row to the
            expanded phone search field, preventing horizontal overflow at 320px. */}
        <h1 className={clsx('min-w-[2.5rem] truncate text-[14px] font-semibold text-primary', mobileSearchOpen && 'max-sm:hidden')}>
          {activeMeta.label}
        </h1>

        {/* Hub-wide search — gated on the library having content to search (empty
            profiles show no search affordance). Below sm it collapses to an
            expanding icon field (matching the mobile segmented-row collapse); the
            field pops in when the icon is tapped and the dropdown anchors to it. */}
        {searchVisible ? (
        <div className={clsx('relative ml-auto flex shrink-0 items-center', mobileSearchOpen && 'max-sm:flex-1')}>
          <button
            aria-expanded={mobileSearchOpen}
            aria-label="Search projects and documents"
            className={clsx(
              'focus-ring inline-flex h-10 w-10 items-center justify-center rounded border border-border bg-input text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary sm:hidden',
              mobileSearchOpen && 'hidden',
            )}
            onClick={() => {
              setMobileSearchOpen(true);
              window.requestAnimationFrame(() => searchInputRef.current?.focus());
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
              aria-activedescendant={activeDescendantId}
              aria-autocomplete="list"
              aria-controls={HUB_SEARCH_LIST_ID}
              aria-expanded={searchActive}
              aria-label="Search projects and documents"
              autoComplete="off"
              className="focus-ring h-7 w-[168px] rounded border border-border bg-input pl-7 pr-7 text-[12px] text-primary placeholder:text-muted max-sm:w-[calc(100vw-1rem)] sm:w-[200px]"
              data-hub-search
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search projects…"
              ref={searchInputRef}
              role="combobox"
              type="search"
              value={query}
            />
            {query.length > 0 ? (
              <button
                aria-label="Clear search"
                className="focus-ring absolute right-1.5 inline-flex h-4 w-4 items-center justify-center rounded text-muted hover:text-primary"
                onMouseDown={(event) => {
                  event.preventDefault();
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                type="button"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </button>
            ) : null}

            {searchActive ? (
              <div
                aria-label="Search results"
                className="absolute right-0 top-full z-40 mt-1 max-h-[60vh] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border bg-panel-raised py-1 text-primary shadow-xl shadow-black/40"
                data-hub-search-results
                id={HUB_SEARCH_LIST_ID}
                role="listbox"
              >
                {orderedResults.length === 0 ? (
                  <div className="px-3 py-2 text-[12px] text-secondary" data-hub-search-empty>
                    No matches for &ldquo;{trimmedQuery}&rdquo;
                  </div>
                ) : (
                  <>
                    {projectResults.length > 0 ? (
                      <div aria-label="Projects" role="group">
                        <div className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-secondary">
                          Projects
                        </div>
                        {projectResults.map(renderSearchRow)}
                      </div>
                    ) : null}
                    {documentResults.length > 0 ? (
                      <div aria-label="Documents" role="group">
                        <div className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-secondary">
                          Documents
                        </div>
                        {documentResults.map(renderSearchRow)}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
            <span aria-live="polite" className="sr-only" data-hub-search-announcement>
              {searchActive
                ? orderedResults.length === 0
                  ? `No matches for “${trimmedQuery}”`
                  : `${orderedResults.length.toString()} search ${orderedResults.length === 1 ? 'result' : 'results'} for “${trimmedQuery}”`
                : ''}
            </span>
          </div>
        </div>
        ) : null}

        {/* Header quick actions — hidden on Start, whose tiles already carry these
            three actions (IMP10 dedup). `ml-auto` when the search field is absent
            keeps them right-aligned in the header. */}
        {quickActionsVisible ? (
        <div className={clsx('flex shrink-0 items-center gap-1.5', !searchVisible && 'ml-auto', mobileSearchOpen && 'max-sm:hidden')}>
          <Tooltip content="Open New Document setup" side="bottom">
            <button
              aria-label="Open New Document setup to choose canvas size, DPI, and fill"
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={onOpenNewDocumentSetup}
              type="button"
            >
              <FilePlus2 aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
              <span className="max-[479px]:sr-only">New</span>
            </button>
          </Tooltip>
          <Tooltip content="Open an image or GIMPshop project from disk" side="bottom">
            <button
              aria-label="Open image"
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={onOpenFilePicker}
              type="button"
            >
              <FolderOpen aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
              <span className="max-[479px]:sr-only">Open</span>
            </button>
          </Tooltip>
          <Tooltip content="Open every supported image in a folder as its own tab" side="bottom">
            <button
              aria-label="Import folder"
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={onImportFolder}
              type="button"
            >
              <FolderInput aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
              <span className="max-[479px]:sr-only">Import</span>
            </button>
          </Tooltip>
        </div>
        ) : null}
      </header>

      {/* Below sm: the rail collapses to a horizontal segmented row (ToggleGroup idiom).
          `overflow-x-auto` lets it scroll rather than push the page at 320px. */}
      <div className="shrink-0 overflow-x-auto border-b border-border bg-panel px-3 py-2 sm:hidden">
        <div
          aria-label="Project Hub sections"
          className="inline-flex overflow-hidden rounded border border-border bg-input"
          onKeyDown={(event) => handleRailKeyDown(event, mobileRailRefs)}
        >
          {HUB_SECTION_METAS.map((meta) => {
            const Icon = sectionIcons[meta.section];
            const active = meta.section === hubSection;

            return (
              <button
                aria-current={active ? 'page' : undefined}
                aria-label={meta.label}
                className={clsx(
                  'focus-ring inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-1 border-r border-border px-2.5 text-[12px] transition-colors duration-150 ease-pro last:border-r-0',
                  active ? 'bg-active text-primary' : 'text-secondary hover:bg-hover hover:text-primary',
                )}
                key={meta.section}
                onClick={() => navigate(meta.section)}
                ref={(node) => {
                  mobileRailRefs.current.set(meta.section, node);
                }}
                tabIndex={active ? 0 : -1}
                type="button"
              >
                <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                {meta.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* sm+: the persistent left nav rail. Carries the stable `data-hub-nav` contract. */}
        <nav
          aria-label="Project Hub sections"
          className="hidden w-[200px] shrink-0 flex-col gap-0.5 border-r border-border bg-panel p-2 sm:flex"
          onKeyDown={(event) => handleRailKeyDown(event, desktopRailRefs)}
        >
          {HUB_SECTION_METAS.map((meta) => {
            const Icon = sectionIcons[meta.section];
            const active = meta.section === hubSection;

            return (
              <button
                aria-current={active ? 'page' : undefined}
                className={clsx(
                  'focus-ring flex items-center gap-2.5 rounded px-3 py-2 text-left text-[13px] transition-colors duration-150 ease-pro',
                  active
                    ? 'bg-active font-medium text-primary'
                    : 'text-secondary hover:bg-hover hover:text-primary',
                )}
                data-hub-nav={meta.section}
                key={meta.section}
                onClick={() => navigate(meta.section)}
                ref={(node) => {
                  desktopRailRefs.current.set(meta.section, node);
                }}
                tabIndex={active ? 0 : -1}
                type="button"
              >
                <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                {meta.label}
              </button>
            );
          })}
        </nav>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ContinueStrip onContinue={handleContinue} tabs={continueTabs} />

          {hubSection === 'projects' ? (
            <div className="flex min-h-0 flex-1 flex-col animate-slide-up-fade" data-hub-section="projects">
              {projectsSlot}
            </div>
          ) : hubSection === 'recents' ? (
            <div className="flex min-h-0 flex-1 flex-col animate-slide-up-fade" data-hub-section="recents">
              <RecentsSection
                onJumpToStart={() => navigate('start')}
                onOpenFilePicker={onOpenFilePicker}
                onOpenRecent={props.onOpenRecent}
                recentAssets={props.recentAssets}
                recentPreview={props.recentPreview}
              />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col animate-slide-up-fade" data-hub-section="start">
              <StartSection
                experienceMode={props.experienceMode}
                newMeta={props.newMeta}
                onCreateNewDocument={props.onCreateNewDocument}
                onCreateSample={props.onCreateSample}
                onImportFolder={onImportFolder}
                onOpenFilePicker={onOpenFilePicker}
                onOpenNewDocumentSetup={onOpenNewDocumentSetup}
                onOpenProjects={() => navigate('projects')}
                onOpenSampleTour={props.onOpenSampleTour}
                onPasteImage={props.onPasteImage}
                onToggleMoreStartOptions={props.onToggleMoreStartOptions}
                openMeta={props.openMeta}
                pasteMeta={props.pasteMeta}
                projectCount={projectCount}
                quickCanvasRequest={props.quickCanvasRequest}
                sampleMeta={props.sampleMeta}
                sampleTourItems={props.sampleTourItems}
                showMoreStartOptions={props.showMoreStartOptions}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
