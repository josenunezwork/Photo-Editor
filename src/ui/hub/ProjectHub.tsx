import {
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';

import { clsx } from 'clsx';
import { FilePlus2, FolderInput, FolderKanban, FolderOpen, History, Sparkles } from 'lucide-react';

import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { Tooltip } from '@/ui/primitives';
import type { DocumentTabSummary } from '@/lib/documentTabs';

import { ContinueStrip } from './ContinueStrip';
import { RecentsSection, type RecentsSectionProps } from './RecentsSection';
import { StartSection, type StartSectionProps } from './StartSection';
import { HUB_SECTION_METAS, type HubSection, initialHubSection, nextHubSection } from './hubModel';

/** lucide icon per nav-rail section — kept in the shell (JSX) so `hubModel` stays React-free. */
const sectionIcons: Record<HubSection, typeof FolderKanban> = {
  projects: FolderKanban,
  recents: History,
  start: Sparkles,
};

// `onJumpToStart` is the Recents empty-state CTA; the hub wires it to its own
// rail navigation, so it is not part of the hub's public prop surface.
export interface ProjectHubProps extends StartSectionProps, Omit<RecentsSectionProps, 'onJumpToStart'> {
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
  const projectCount = useLibraryStore((state) => state.projects.length);
  const hubSection = useLibraryStore((state) => state.hubSection);
  const hubProjectId = useLibraryStore((state) => state.hubProjectId);
  const setHubSection = useLibraryStore((state) => state.setHubSection);
  const selectHubProject = useLibraryStore((state) => state.selectHubProject);
  const setHubOpen = useEditorStore((state) => state.setHubOpen);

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
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="min-w-0 truncate text-[14px] font-semibold text-primary">{activeMeta.label}</h1>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Tooltip content="Open New Document setup" side="bottom">
            <button
              aria-label="Open New Document setup to choose canvas size, DPI, and fill"
              className="focus-ring inline-flex h-7 items-center gap-1.5 rounded border border-border bg-input px-2.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={onOpenNewDocumentSetup}
              type="button"
            >
              <FilePlus2 aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
              New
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
              Open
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
              Import
            </button>
          </Tooltip>
        </div>
      </header>

      {/* Below sm: the rail collapses to a horizontal segmented row (ToggleGroup idiom).
          `overflow-x-auto` lets it scroll rather than push the page at 320px. */}
      <div className="shrink-0 overflow-x-auto border-b border-border bg-panel px-3 py-2 sm:hidden">
        <div
          aria-label="Project Hub sections"
          className="inline-flex overflow-hidden rounded border border-border bg-input"
          onKeyDown={(event) => handleRailKeyDown(event, mobileRailRefs)}
          role="tablist"
        >
          {HUB_SECTION_METAS.map((meta) => {
            const Icon = sectionIcons[meta.section];
            const active = meta.section === hubSection;

            return (
              <button
                aria-label={meta.label}
                aria-selected={active}
                className={clsx(
                  'focus-ring inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-1 border-r border-border px-2.5 text-[12px] transition-colors duration-150 ease-pro last:border-r-0',
                  active ? 'bg-active text-primary' : 'text-secondary hover:bg-hover hover:text-primary',
                )}
                key={meta.section}
                onClick={() => navigate(meta.section)}
                ref={(node) => {
                  mobileRailRefs.current.set(meta.section, node);
                }}
                role="tab"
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
                onOpenSampleTour={props.onOpenSampleTour}
                onPasteImage={props.onPasteImage}
                onToggleMoreStartOptions={props.onToggleMoreStartOptions}
                openMeta={props.openMeta}
                pasteMeta={props.pasteMeta}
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
