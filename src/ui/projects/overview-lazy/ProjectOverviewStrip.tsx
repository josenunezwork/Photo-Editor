/**
 * The row over the band: how many photos stand at each stage (each number filters the grid to its photos), how much of
 * the project is delivered, and one quiet button for what happened since the last visit or what blocks delivery. Its
 * height never changes, so nothing here moves the grid. The next step itself is the band's, right under it.
 */
import * as Popover from '@radix-ui/react-popover';
import { ChevronRight, TriangleAlert } from 'lucide-react';
import { Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { BrowserStorageEstimate } from '@/lib/library/storageUsage';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { sinceWords, type Away } from '@/ui/projects/away/since';
import { PROJECT_STAGES, pendingToDeliver, projectProgress, projectStageParts, type ProjectOverview, type ProjectStageSet } from '@/ui/projects/overview/projectOverview';
import { PROJECT_OVERVIEW_COPY, PROJECT_STAGE_LABELS } from '@/ui/projects/overview/projectOverviewCopy';
import { ProjectStageBar } from '@/ui/projects/overview/ProjectStageBar';
import { GHOST, SECONDARY, SECTION_HEADING, TOOLBAR_GHOST } from '@/ui/projects/projectButtonStyles';
import { projectUnsavedPhotoIds } from '@/ui/projects/projectEditorSession';
import { findReplacedPhotos } from '@/ui/projects/replaced-files-lazy/replacedFiles';
import { missingLinkedPhotos, projectHealth, type ProjectHealthIssue } from './projectHealth';
import { PROJECT_OVERVIEW_STRIP_COPY as COPY, projectHealthWords, sinceVisitParts } from './projectOverviewStripCopy';
import { readSinceEvents, sinceVisit, sinceVisitEmpty, type SinceVisit } from './projectSinceVisit';

const ReplacedFilesDialog = lazy(async () => ({ default: (await import('@/ui/projects/replaced-files-lazy/ReplacedFilesDialog')).ReplacedFilesDialog }));

export interface ProjectOverviewStripProps {
  readonly project: LibraryProject;
  readonly overview: ProjectOverview;
  readonly receipt: ProjectExportReceipt | null;
  readonly jobs: readonly AutomationJobRecord[];
  readonly storage: BrowserStorageEstimate | null;
  readonly away: Away | null;
  /** The stage the grid is narrowed to, `added` when nothing narrows it, null when another filter does. */
  readonly shown: ProjectStageSet | 'added' | null;
  readonly onShow: (set: ProjectStageSet | 'added') => void;
  /** Why an export cannot start now; null when it can. */
  readonly exportRefusal: string | null;
  readonly onExportPending: () => void;
  readonly onOpenRun: (jobId: string, opener: HTMLButtonElement) => void;
}

function useSinceVisit(project: LibraryProject, away: Away | null): SinceVisit | null {
  const [read, setRead] = useState<{ readonly away: Away; readonly events: NonNullable<Awaited<ReturnType<typeof readSinceEvents>>> } | null>(null);
  const { id, createdAt } = project;
  useEffect(() => {
    if (!away) return undefined;
    const controller = new AbortController();
    void import('@/lib/automation/project/record/projectRecordHandle')
      .then(({ projectRecord }) => readSinceEvents(projectRecord(), { id, createdAt }, controller.signal))
      .then(events => { if (events && !controller.signal.aborted) setRead({ away, events }); }, () => undefined);
    return () => { controller.abort(); };
  }, [away, createdAt, id]);
  return useMemo(() => {
    if (!away || read?.away !== away) return null;
    const since = sinceVisit(project, read.events, away);
    return sinceVisitEmpty(since) ? null : since;
  }, [away, project, read]);
}

function useMissingLinked(project: LibraryProject): readonly LibraryDocumentRef[] {
  const [missing, setMissing] = useState<readonly LibraryDocumentRef[]>([]);
  // The photos' sources decide the answer; a flag or a rating must not open every linked file again.
  const sources = useMemo(() => project.documents.filter(ref => ref.source.kind === 'handle')
    .map(ref => `${ref.id}:${(ref.revisionAtAdd ?? 0).toString()}`).join('\n'), [project.documents]);
  useEffect(() => {
    if (!sources) { setMissing([]); return undefined; }
    const controller = new AbortController();
    void missingLinkedPhotos(project.documents, controller.signal).then(found => { if (!controller.signal.aborted) setMissing(found); });
    return () => { controller.abort(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `sources` stands for the linked photos.
  }, [project.id, sources]);
  return missing;
}

/** Looks again when the person comes back to the window, since files are replaced outside it, and after an export. */
function useReplacedPhotos({ documents, id }: LibraryProject, receipt: ProjectExportReceipt | null): readonly LibraryDocumentRef[] {
  const [replaced, setReplaced] = useState<readonly LibraryDocumentRef[]>([]);
  const [visits, setVisits] = useState(0);
  useEffect(() => {
    const look = () => setVisits((count) => count + 1);
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, []);
  const linked = useMemo(() => documents.map((ref) => `${ref.id}:${ref.linkedFile?.hash ?? ref.sourceByteHash ?? ''}:${ref.linkedFile?.another?.modified ?? ''}`).join('\n'), [documents]);
  useEffect(() => {
    const controller = new AbortController();
    void findReplacedPhotos(documents, controller.signal).then((found) => {
      if (!controller.signal.aborted) setReplaced((before) => (before.length === 0 && found.length === 0 ? before : found));
    });
    return () => controller.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `linked` stands for the photos' files; a flag or a rating must not open them again.
  }, [id, linked, receipt, visits]);
  return replaced;
}

function useUnsavedPhotos(project: LibraryProject): ReadonlySet<string> {
  const tabs = useDocumentTabsStore(state => state.tabs);
  const activeTabId = useDocumentTabsStore(state => state.activeTabId);
  const live = useEditorStore(state => state.document);
  const dirty = useEditorStore(state => state.dirty);
  return useMemo(() => projectUnsavedPhotoIds(project, tabs, activeTabId, live, dirty), [activeTabId, dirty, live, project, tabs]);
}

function StageButton({ label, meaning, count, pressed, onPress }: {
  readonly label: string; readonly meaning: string; readonly count: number | null; readonly pressed: boolean; readonly onPress: () => void;
}) {
  const shownCount = count === null ? COPY.unknown : count.toLocaleString('en-US');
  return <Tooltip content={meaning} side="bottom">
    <button type="button" className={TOOLBAR_GHOST} aria-label={COPY.stageName(label, shownCount)} aria-pressed={pressed}
      data-project-stage={label.toLowerCase()} {...busyRefusal(!count && !pressed, onPress)}>
      <span className="text-secondary">{label}</span>
      <span className="numeric">{shownCount}</span>
    </button>
  </Tooltip>;
}

export default function ProjectOverviewStrip({ project, overview, receipt, jobs, storage, away, shown, onShow, exportRefusal, onExportPending, onOpenRun }: ProjectOverviewStripProps) {
  const since = useSinceVisit(project, away);
  const unreadable = useMissingLinked(project);
  const replaced = useReplacedPhotos(project, receipt);
  const [asked, setAsked] = useState<readonly LibraryDocumentRef[] | null>(null);
  const unsaved = useUnsavedPhotos(project);
  const issues = projectHealth({ overview, receipt, jobs, storage, unreadable, replaced, unsaved });
  const { ids, looksKnown, deliveryKnown } = overview;
  const progress = projectProgress(overview);
  const known = { chosen: true, edited: looksKnown, checked: looksKnown, delivered: deliveryKnown };
  const showTodo = looksKnown && deliveryKnown && ids.todo.size > 0
    && (ids.edited.size > 0 || ids.checked.size > 0 || ids.delivered.size > 0);
  const sinceText = since && away ? { words: sinceWords(away.since, Date.now()), parts: sinceVisitParts(since) } : null;

  const issueAction = (issue: ProjectHealthIssue): ReactNode => {
    switch (issue.kind) {
      case 'not-here': return <Popover.Close asChild><button type="button" className={SECONDARY} onClick={() => onShow('blocked')}>{COPY.showPhotos}</button></Popover.Close>;
      case 'export-short': return <Popover.Close asChild><button type="button" className={SECONDARY} title={exportRefusal ?? undefined}
        {...busyRefusal(exportRefusal !== null, onExportPending)}>{COPY.exportPending(pendingToDeliver(overview))}</button></Popover.Close>;
      case 'run-failed':
      case 'results-full': return <Popover.Close asChild><button type="button" className={SECONDARY}
        onClick={event => onOpenRun(issue.jobId, event.currentTarget)}>{COPY.openRun}</button></Popover.Close>;
      case 'replaced': return <Popover.Close asChild><button type="button" className={SECONDARY} onClick={() => setAsked(replaced)}>{COPY.sayWhat}</button></Popover.Close>;
      default: return null;
    }
  };

  return <section aria-label={COPY.region} className="mt-2 flex h-9 w-full min-w-0 items-center gap-0.5 text-[12px] text-primary [container-type:inline-size]" data-project-overview="true">
    <StageButton label={COPY.added} meaning={COPY.meaning.added} count={overview.added} pressed={shown === 'added'} onPress={() => onShow('added')} />
    {PROJECT_STAGES.map(stage => <span key={stage} className="inline-flex shrink-0 items-center gap-0.5">
      <ChevronRight aria-hidden="true" className="size-3 text-muted" />
      <StageButton label={PROJECT_STAGE_LABELS[stage]} meaning={COPY.meaning[stage]} count={known[stage] ? ids[stage].size : null}
        pressed={shown === stage} onPress={() => onShow(shown === stage ? 'added' : stage)} />
    </span>)}
    <span className="flex-1" />
    {issues.length > 0 || sinceText ? <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className={`${GHOST} min-w-0 !shrink gap-1.5`} data-project-overview-news={issues.length > 0 ? 'health' : 'since'}>
          {issues.length > 0 ? <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warn" /> : null}
          <span className="truncate">{issues.length > 0 ? COPY.needAttention(issues.length) : COPY.sinceLine(sinceText!.words, sinceText!.parts)}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={4} collisionPadding={12} aria-label={COPY.region}
          className="z-dialog max-h-[var(--radix-popover-content-available-height)] w-[min(420px,calc(100vw-24px))] origin-[var(--radix-popover-content-transform-origin)] overflow-y-auto overscroll-contain rounded-floating border border-hairline bg-elevated p-3 text-[12px] text-primary floating-material shadow-floating data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out"
          data-project-overview-panel="true">
          {issues.length > 0 ? <>
            <h3 className={`mb-1 ${SECTION_HEADING}`}>{COPY.healthHeading}</h3>
            <ul>{issues.map(issue => <li key={issue.kind} className="flex min-h-9 items-center justify-between gap-3" data-project-health={issue.kind}>
              <span className="min-w-0">{projectHealthWords(issue)}</span>{issueAction(issue)}
            </li>)}</ul>
          </> : null}
          {sinceText ? <div className={issues.length > 0 ? 'mt-3' : undefined}>
            <h3 className={`mb-1 ${SECTION_HEADING}`}>{COPY.sinceHeading(sinceText.words)}</h3>
            <ul>{sinceText.parts.map(part => <li key={part} className="min-h-6">{part}</li>)}</ul>
          </div> : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root> : null}
    {asked ? <Suspense fallback={null}><ReplacedFilesDialog project={project} photos={asked} onClose={() => setAsked(null)} /></Suspense> : null}
    {showTodo ? <Tooltip content={COPY.meaning.todo} side="bottom">
      <button type="button" className={TOOLBAR_GHOST} aria-label={COPY.todoName(ids.todo.size)} aria-pressed={shown === 'todo'}
        data-project-stage="todo" onClick={() => onShow(shown === 'todo' ? 'added' : 'todo')}>
        <span className="numeric">{ids.todo.size.toLocaleString('en-US')}</span>
        <span className="text-secondary">{COPY.todo}</span>
      </button>
    </Tooltip> : null}
    {progress ? <span className="ml-2 hidden shrink-0 items-center gap-2 pr-1 [@container(min-width:680px)]:flex" data-project-overview-progress="true">
      <span className="hidden w-24 [@container(min-width:780px)]:block" aria-hidden="true"><ProjectStageBar parts={projectStageParts(ids)} /></span>
      <span className="numeric text-secondary">{PROJECT_OVERVIEW_COPY.progress(progress.done, progress.of)}</span>
    </span> : null}
  </section>;
}
