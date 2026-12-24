import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { downloadBlob } from '@/lib/export/exportFormats';
import { useEffect, useRef, useState } from 'react';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { AskProjectExportRequest } from '@/lib/command/askProjectExport';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useProjectBatchExportWorkflow } from '@/ui/projects/useProjectBatchExportWorkflow';
import { ProjectBatchExportStatus } from '@/ui/projects/ProjectBatchExportStatus';
import { useLibraryStore } from '@/state/libraryStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import { projectDocumentHasEdits } from '@/ui/projects/projectEditExport';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { resultDragProps } from '@/lib/platform/desktopDragOut';
import { ASK_PROJECT_COPY as COPY } from './askProjectCopy';
import { askProjectExportFile } from './askProjectExportFile';
import { RadioGroup } from '@/ui/primitives/RadioGroup';

export interface AskProjectExportPlan {
  readonly id: number;
  readonly project: LibraryProject;
  readonly request: AskProjectExportRequest;
  readonly photos: readonly LibraryDocumentRef[];
}
/** Ask's reply when an export settles: a stop or a photo that failed is said plainly, never as a clean export. */
function exportReply(termination: 'completed' | 'stopped', succeeded: number, failed: number, total: number): string {
  if (termination === 'stopped') return COPY.stopped(succeeded, total);
  return failed > 0 ? COPY.exportedWithIssues(succeeded, failed) : COPY.exported(succeeded);
}
export function AskProjectExport({ plan, actions, active, onReply }: Readonly<{
  plan: AskProjectExportPlan; actions: CanvasActions; active: boolean; onReply: (text: string, ids: readonly string[]) => void;
}>) {
  const workflow = useProjectBatchExportWorkflow('ask', plan.project.id);
  const [choice, setChoice] = useState<'edited' | 'originals' | null>(null);
  const [failed, setFailed] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [files, setFiles] = useState<readonly { file: File; name: string }[]>([]);
  const lifetime = useRef(false);
  const foreground = useRef(active); foreground.current = active;
  const busy = useRef(false);
  const section = useRef<HTMLElement>(null);
  /** Set by a click on Export: once the run shows its Stop button, focus moves there (Export unmounts under focus). */
  const focusStop = useRef(false);
  const hasBoth = plan.photos.some(ref => {
    const tabs = useDocumentTabsStore.getState();
    return projectDocumentHasEdits(ref, projectEditorSession(plan.project.id, ref.id, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document));
  });
  useEffect(() => { lifetime.current = true; return () => { lifetime.current = false; }; }, []);
  const run = async () => {
    if (busy.current || hasBoth && !choice) return;
    busy.current = true; setFailed(false); setFiles([]); setRevealed(false);
    const exported: { file: File; name: string }[] = [];
    const photoOf = new WeakMap<File, string>();
    const exportedIds = new Set<string>();
    const current = () => lifetime.current && foreground.current && useLibraryStore.getState().projects.some(project => project.id === plan.project.id && project.createdAt === plan.project.createdAt);
    try {
      const result = await workflow.run(plan.project, plan.request.scope, plan.photos, {
        extension: '.jpg',
        resolveFile: async ref => {
          const file = await askProjectExportFile(plan.project.id, ref, choice ?? 'edited', plan.request.preset, actions);
          if (file) photoOf.set(file, ref.id);
          return file;
        },
        download: (file, name) => {
          downloadBlob(file, name);
          exported.push({ file, name });
          const photoId = photoOf.get(file);
          if (photoId !== undefined) exportedIds.add(photoId);
        },
      }, { current });
      if (!lifetime.current) return;
      setFiles(exported);
      if (!result) setFailed(true);
      if (result) onReply(exportReply(result.termination, result.summary.succeeded, result.summary.failed.length, plan.photos.length), plan.photos.filter(ref => exportedIds.has(ref.id)).map(ref => ref.id));
    } catch { if (lifetime.current) setFailed(true); }
    finally { busy.current = false; }
  };
  const running = workflow.view?.phase === 'running' || workflow.view?.phase === 'stopping';
  const done = workflow.view?.phase === 'completed' && workflow.view.failed === 0;
  useEffect(() => {
    if (!running || !focusStop.current) return;
    focusStop.current = false;
    const frame = requestAnimationFrame(() => { focusUnlessTyping(section.current?.querySelector<HTMLButtonElement>('section button'), {}); });
    return () => { cancelAnimationFrame(frame); };
  }, [running]);
  return <section aria-label={COPY.exportTitle} data-ask-project-export="true" ref={section} className="grid gap-2 rounded bg-panel-raised p-3 text-[12px]">
    <p>{COPY.plan(plan.photos.length, plan.request.preset)}</p>
    {hasBoth && !workflow.view ? <RadioGroup label={COPY.choice} name={`ask-export-${plan.id}`} rowClassName="min-h-8" value={choice ?? ''}
      options={(['edited', 'originals'] as const).map(value => ({ value, label: COPY[value] }))} onValueChange={value => setChoice(value as 'edited' | 'originals')} /> : null}
    {!workflow.view || failed || !running && !done ? <button type="button" className={`${ASK_PRIMARY_CLASS} w-fit`} disabled={!plan.photos.length || hasBoth && !choice} onClick={() => { focusStop.current = true; void run(); }}>{workflow.view && !running ? COPY.exportAgain : COPY.export}</button> : null}
    {!done ? <ProjectBatchExportStatus compact view={workflow.view} onStop={workflow.stop} /> : <p role="status" className="font-medium">{COPY.exported(workflow.view?.requested ?? 0)}</p>}
    {failed ? <p role="alert">{COPY.exportFailed}</p> : null}
    {!running && files.length ? <><button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => setRevealed(value => !value)} aria-expanded={revealed}>{COPY.reveal}</button>
      {revealed ? <div className="max-h-40 space-y-1 overflow-y-auto pb-1"><p>{COPY.revealMeaning}</p>{files.map(({ file, name }) => <button key={name} type="button" {...resultDragProps(file, name)} className="focus-ring block min-h-8 w-full truncate rounded px-2 text-left underline transition-colors duration-150 ease-pro hover:bg-button-fill" aria-label={`${COPY.downloadAgain}: ${name}`} onClick={() => { downloadBlob(file, name); }}>{name}</button>)}</div> : null}
    </> : null}
  </section>;
}
