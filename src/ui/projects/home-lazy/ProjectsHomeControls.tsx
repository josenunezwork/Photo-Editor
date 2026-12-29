import { Suspense, useEffect, useRef, useState } from 'react';
import { LayoutGrid, List, ListChecks, Search } from 'lucide-react';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectsView } from '@/lib/library/projectsHomePrefs';
import { UNDOABLE_NOTIFICATION_DELAY_MS } from '@/lib/platform/notifications';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { recordNewest } from '@/state/projectUndoStack';
import { takeBackInLibrary } from '@/ui/projects/ProjectLifecycleArea';
import { useLibraryStore } from '@/state/libraryStore';
import { isProjectShopReadyRunning, SHOP_READY_RUNNING_REFUSAL } from '@/ui/projects/shop-ready-lazy/shopReadyRunState';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { Tooltip } from '@/ui/primitives';
import { DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { FindFieldKeyCap, PAGE_FIND_FIELD } from '@/ui/projects/findField';
import { GHOST, ICON_GHOST, PRIMARY, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { HOME_COPY as COPY } from './homeCopy';

const ProjectsDestinationsDialog = retryableSurface(
  async () => ({ default: (await import('@/ui/projects/destinations/window/ProjectsDestinationsDialog')).ProjectsDestinationsDialog }),
  'Export to Destinations', 'dialog', { widthClass: DIALOG_WIDTH_XL, rows: 6 },
);

/** Find by name, tiles or list, and choosing several: the row a long list earns. `find` is null while the list is short. */
export function ProjectsHomeControls({ find, onFind, view, onView, onSelect }: {
  readonly find: string | null; readonly onFind: (text: string) => void;
  readonly view: ProjectsView; readonly onView: (view: ProjectsView) => void; readonly onSelect: () => void;
}) {
  return <div className="flex min-w-0 items-center gap-2" data-projects-home-controls="true">
    {find === null ? null : <label className="relative w-[200px]">
      <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
      <input {...PAGE_FIND_FIELD} aria-keyshortcuts="/" aria-label={COPY.find} autoComplete="off" className={TEXT_FIELD_CLASS.panel + ' peer pl-8 pr-2 placeholder-shown:pr-7'}
        data-projects-find="true" onChange={event => onFind(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key !== 'Escape') return;
          event.stopPropagation();
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (find) onFind(''); else event.currentTarget.blur();
        }}
        placeholder={COPY.findPlaceholder} type="text" value={find} />
      {find ? null : <FindFieldKeyCap />}
    </label>}
    <ToggleGroup items={[
      { value: 'tiles', label: COPY.tiles, icon: <LayoutGrid aria-hidden="true" className="h-3.5 w-3.5" />, iconOnly: true },
      { value: 'list', label: COPY.list, icon: <List aria-hidden="true" className="h-3.5 w-3.5" />, iconOnly: true },
    ]} label={COPY.viewLabel} onValueChange={next => { if (next === 'tiles' || next === 'list') onView(next); }} value={view} />
    <Tooltip content={COPY.select} side="bottom"><button aria-label={COPY.select} className={ICON_GHOST} data-projects-select="true" onClick={onSelect} type="button">
      <ListChecks aria-hidden="true" className="h-4 w-4" /></button></Tooltip>
  </div>;
}

/** Takes the header's place while several projects are being chosen. Archiving is the store's own, one project at a time. */
export function ProjectSelectBar({ selected, shownIds, isBusy, actions, onSelected, onDone }: {
  readonly selected: ReadonlySet<string>;
  readonly shownIds: readonly string[];
  /** A project still adding photos is left in place, as its own menu does. */
  readonly isBusy: (id: string) => boolean;
  readonly actions: CanvasActions | null;
  readonly onSelected: (ids: ReadonlySet<string>) => void;
  readonly onDone: () => void;
}) {
  const [progress, setProgress] = useState<{ readonly done: number; readonly total: number } | null>(null);
  const [exportRequest, setExportRequest] = useState<{ readonly projects: readonly LibraryProject[]; readonly busyIds: ReadonlySet<string> } | null>(null);
  const running = useRef(false);
  const chosen = shownIds.filter(id => selected.has(id));
  const all = chosen.length > 0 && chosen.length === shownIds.length;
  const openExport = (opener: HTMLButtonElement) => {
    if (progress !== null || chosen.length === 0) return;
    rememberDialogOpener(opener);
    const byId = new Map(useLibraryStore.getState().projects.map(project => [project.id, project]));
    const selectedProjects = chosen.flatMap(id => {
      const project = byId.get(id);
      return project ? [project] : [];
    });
    const busyIds = new Set(chosen.filter(id => isBusy(id) || isProjectShopReadyRunning(id)));
    setExportRequest({ projects: selectedProjects, busyIds });
  };
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || running.current) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
      event.preventDefault(); event.stopPropagation(); done.current();
    };
    document.addEventListener('keydown', keydown, true);
    return () => document.removeEventListener('keydown', keydown, true);
  }, []);

  const archive = async () => {
    if (running.current || chosen.length === 0) return;
    running.current = true;
    const library = useLibraryStore.getState();
    const shopReady = chosen.filter(id => isProjectShopReadyRunning(id));
    const busyIds = chosen.filter(id => !isProjectShopReadyRunning(id) && isBusy(id));
    const ready = chosen.filter(id => !isProjectShopReadyRunning(id) && !isBusy(id));
    const archived: string[] = [];
    const steps: ProjectChange[] = [];
    let failed = 0;
    for (const [index, id] of ready.entries()) {
      setProgress({ done: index, total: ready.length });
      try {
        const written = await library.archiveProject(id, true);
        if (written?.status === 'changed') {
          archived.push(id);
          steps.push({ projectId: id, createdAt: written.project.createdAt, field: 'archivedAt', changes: [{ id, before: null, after: written.project.archivedAt ?? null }] });
        }
      } catch { failed += 1; }
      // One Undo for the whole set, below, in place of the bar for the last project alone.
      library.clearLifecycleUndo();
    }
    const together = steps[0] ? recordNewest(oneArchiveStep(steps[0], steps)) : null;
    running.current = false;
    setProgress(null);
    const busy = busyIds.length;
    const text = [
      failed > 0 ? COPY.archivedSome(archived.length, failed) : archived.length > 0 ? COPY.archived(archived.length) : null,
      busy > 0 ? COPY.busyLeft(busy) : null,
      shopReady.length > 0 ? SHOP_READY_RUNNING_REFUSAL : null,
    ].filter(Boolean).join(' ');
    const key = 'projects-archived';
    const tone = failed > 0 ? 'error' : archived.length > 0 ? 'success' : 'info';
    if (text) actions?.showToast(text, tone, !together ? undefined : { label: COPY.undo, run: () => void takeBackInLibrary(together).then(message => { if (message) actions.showToast(message, 'success'); }, () => actions.showToast(COPY.undoFailed, 'error')) }, undefined,
      { subject: { kind: 'application', key }, replaceKey: key, ending: { kind: 'timed', delayMs: UNDOABLE_NOTIFICATION_DELAY_MS } });
    if (failed > 0 || busy > 0 || shopReady.length > 0) onSelected(new Set(chosen.filter(id => !archived.includes(id)))); else onDone();
  };

  return <>
    <header className="flex min-h-11 shrink-0 items-center gap-2 px-4 py-2" data-project-select-bar="true">
      <p aria-live="polite" className="numeric mr-2 text-[13px] font-medium text-primary">{progress ? COPY.archiving(progress.done, progress.total) : COPY.selected(chosen.length)}</p>
      <button className={GHOST} disabled={progress !== null} onClick={() => onSelected(all ? new Set() : new Set(shownIds))} type="button">{all ? COPY.selectNone : COPY.selectAll}</button>
      <span className="flex-1" />
      <button className={GHOST} data-project-select-done="true" disabled={progress !== null} onClick={onDone} type="button">{COPY.done}</button>
      <button className={SECONDARY} data-project-select-export="true" disabled={progress !== null || chosen.length === 0}
        onClick={event => openExport(event.currentTarget)} type="button">{COPY.exportToDestinations}</button>
      <button className={PRIMARY} data-project-select-archive="true" disabled={progress !== null || chosen.length === 0} onClick={() => void archive()} type="button">{COPY.archive}</button>
    </header>
    {exportRequest ? (
      <Suspense fallback={null}>
        <ProjectsDestinationsDialog busyIds={exportRequest.busyIds} onClose={() => setExportRequest(null)} projects={exportRequest.projects} />
      </Suspense>
    ) : null}
  </>;
}

/** The whole set as one step, for ⌘Z and the notice alike. It brings back only what this set archived, while it is still archived. */
function oneArchiveStep(first: ProjectChange, steps: readonly ProjectChange[]): ProjectChange {
  return { ...first, kept: {
    name: 'Archive Projects',
    undo: async () => {
      let back = 0;
      for (const step of steps) back += (await useLibraryStore.getState().undoProjectChange(step)).restored;
      return { status: 'done', restored: back, changedSince: steps.length - back, missing: 0, said: COPY.undone(back) };
    },
    redo: () => null,
  } };
}
