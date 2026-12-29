import { FolderSync } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { pickDirectory, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import type { SafetyCopyFolder } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { countNoun } from '@/lib/shell/copyFormat';
import { takeInitialBringBackFolder, type SafetyCopiesView } from '@/lib/shell/safetyCopiesOpen';
import { whenFragment, whenText } from '@/lib/shell/timeFormat';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { DialogChecklist, DialogDetails, type DialogFact } from '@/ui/primitives/dialogParts';
import { BackupList, BackupProgress } from '@/ui/projects/ProjectBackupParts';
import {
  PROJECT_BACKUP_COPY as BACKUP_COPY, PROJECT_ONLY_BACKUP_OUTSIDE, SHARED_BACKUP_OUTSIDE, notRestoredLines, restoredLines,
} from '@/ui/projects/projectBackupCopy';
import { chooseCopiesFolder, useSafetyCopiesLine } from './SafetyCopies';
import { SAFETY_COPIES_COPY as COPY, foundCopyNote, renewedText, uncopiedText } from './safetyCopiesCopy';
import {
  bringBackCopies, bringBackWorkspace, copyNowForPerson, findCopies, FolderBusyError, keepCopiesIn, problemOf, takeOverCopyChanges, turnOffSafetyCopies, useSafetyCopies,
  type BringBackProgress, type FoundCopy, type FoundWorkspace,
} from './safetyCopiesStore';

const TEXT = 'text-[12px] leading-5 text-secondary';

const failureText = (error: unknown, otherwise: string): string =>
  error instanceof FolderBusyError ? COPY.folderBusy : problemOf(error) === 'silent' ? COPY.silentFolder : otherwise;

export function SafetyCopiesDialog({ view, onClose }: { view: SafetyCopiesView; onClose: () => void }) {
  const [bringing, setBringing] = useState(view === 'bring-back');
  return bringing ? <BringBack onBack={view === 'folder' ? () => setBringing(false) : null} onClose={onClose} />
    : <Folder onBringBack={() => setBringing(true)} onClose={onClose} />;
}

function Folder({ onBringBack, onClose }: { onBringBack: () => void; onClose: () => void }) {
  const { folder, copying, looking, mended, renewed, uncopied } = useSafetyCopies();
  const line = useSafetyCopiesLine();
  const [failed, setFailed] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  const supported = supportsDirectoryPicker();
  const troubleTitle = uncopied.every(photo => photo.copy === 'unread') ? COPY.notChecked : COPY.notCopied;
  const run = (work: () => Promise<void>) => () => { setFailed(false); void work().catch(() => setFailed(true)); };
  return <Dialog icon={FolderSync} initialFocusRef={primary} onOpenChange={open => { if (!open) onClose(); }} open surfaceWidthClass={DIALOG_WIDTH_MD} title={COPY.title}
    footer={<>
      {supported ? <button className={`${DIALOG_CANCEL_BUTTON_CLASS} mr-auto`} onClick={onBringBack} type="button">{COPY.bringBack}</button> : null}
      {(line && folder) || !supported ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={onClose} ref={primary} type="button">{COPY.done}</button> : <>
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.cancel}</button>
        <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={run(chooseCopiesFolder)} ref={primary} type="button">{COPY.chooseFolder}</button>
      </>}
    </>}>
    <div className="space-y-3">
      {line && folder ? <div className="space-y-2 rounded-floating bg-control-fill p-3" data-safety-copies-state="true">
        <div className="flex items-baseline justify-between gap-3 text-[13px] text-primary">
          <span className="shrink-0 text-secondary">{COPY.folder}</span><span className="min-w-0 truncate font-medium">{folder.handle.name}</span>
        </div>
        <p aria-live="polite" className="text-[12px] leading-5 tabular-nums text-primary">{line.text}</p>
        <div className="flex flex-wrap gap-1.5">
          <button aria-disabled={copying !== null || looking || undefined} className={BUTTON_SECONDARY}
            onClick={run(line.action ? line.action.run : copyNowForPerson)} type="button">{line.action?.label ?? COPY.copyNow}</button>
          {line.action?.label === COPY.changeFolder ? null
            : <button className={BUTTON_GHOST} onClick={run(chooseCopiesFolder)} type="button">{COPY.changeFolder}</button>}
          <button className={BUTTON_GHOST} onClick={run(turnOffSafetyCopies)} type="button">{COPY.turnOff}</button>
        </div>
      </div> : <p className="text-[13px] leading-5 text-primary">{line ? line.text : supported ? COPY.intro : COPY.unsupported}</p>}
      {failed ? <p className="text-[12px] leading-5 text-danger" role="alert">{COPY.pickFailed}</p> : null}
      {line && mended ? <p className={TEXT} data-safety-copies-mended="true">{COPY.mended}</p> : null}
      {line && renewed.length > 0 ? <p className={TEXT} data-safety-copies-renewed="true">{renewedText(renewed)}</p> : null}
      {line && uncopied.length > 0 ? <section className="space-y-1.5" data-safety-copies-uncopied="true">
        <h3 className="text-[12px] text-secondary">{troubleTitle}</h3>
        <DialogChecklist facts={uncopied.map((photo): DialogFact => ({ label: uncopiedText(photo), tone: 'warn' }))} label={troubleTitle} />
        {uncopied.some(photo => photo.why === 'unread') ? <p className={TEXT}>{COPY.allowPhotos}</p> : null}
      </section> : null}
      {supported ? <>
        {line ? null : <p className={TEXT}>{COPY.where}</p>}
        <p className={TEXT}>{COPY.holds} {COPY.stays}</p>
        <DialogDetails summary={COPY.outsideSummary}>
          <BackupList lines={SHARED_BACKUP_OUTSIDE} title={BACKUP_COPY.outsideTitle} tone="out" />
        </DialogDetails>
      </> : null}
    </div>
  </Dialog>;
}

type Step =
  | { kind: 'choose'; empty?: string }
  | { kind: 'looking' }
  | { kind: 'list'; handle: FileSystemDirectoryHandle; folder: SafetyCopyFolder; copies: readonly FoundCopy[]; workspace: FoundWorkspace | null }
  | { kind: 'working'; handle: FileSystemDirectoryHandle; progress: BringBackProgress | null; label?: string; abort: AbortController }
  | {
    kind: 'done';
    handle: FileSystemDirectoryHandle;
    projects: number;
    photos: number;
    workspaceRestored: boolean;
    restored: readonly string[];
    notRestored: readonly string[];
    hasBrief: boolean;
    outside: readonly string[];
    trouble: readonly DialogFact[];
  }
  | {
    kind: 'merged';
    handle: FileSystemDirectoryHandle;
    projectName: string;
    summary: string;
    trouble: readonly DialogFact[];
    undone: boolean;
    undo: () => Promise<boolean>;
  };

function BringBack({ onBack, onClose }: { onBack: (() => void) | null; onClose: () => void }) {
  const remembered = useSafetyCopies(state => state.folder);
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [bringWorkspace, setBringWorkspace] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const look = async (handle: FileSystemDirectoryHandle | null) => {
    if (!handle) return;
    setFailed(null);
    setStep({ kind: 'looking' });
    try {
      const found = await findCopies(handle);
      if (!live.current) return;
      const hasWorkspace = found?.workspace !== null && found?.workspace !== undefined;
      if (!found || (found.copies.length === 0 && !hasWorkspace)) { setStep({ kind: 'choose', empty: handle.name }); return; }
      setChosen(new Set(found.copies.filter(entry => entry.state === 'away').map(entry => entry.id)));
      setBringWorkspace(found.workspace?.status === 'ok' && found.workspace.missing.total > 0);
      setStep({ kind: 'list', handle, ...found });
    } catch (error) {
      if (live.current) { setFailed(failureText(error, COPY.pickFailed)); setStep({ kind: 'choose' }); }
    }
  };
  const pick = () => { void pickDirectory().then(look, () => setFailed(COPY.pickFailed)); };
  // Use a folder handed over by Import Folder first, else the folder already in use.
  const start = () => {
    const initial = takeInitialBringBackFolder();
    const handle = initial ?? remembered?.handle;
    void (async () => {
      const readable = handle && (handle.queryPermission === undefined || await handle.queryPermission({ mode: 'read' }) === 'granted');
      if (readable && live.current) await look(handle);
    })().catch(() => undefined);
  };
  useEffect(start, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the window opens

  const bring = async (from: Extract<Step, { kind: 'list' }>) => {
    const abort = new AbortController();
    const copies = from.copies.flatMap(entry => entry.copy && chosen.has(entry.id) ? [entry.copy] : []);
    const wantsWorkspace = bringWorkspace && from.workspace?.status === 'ok';
    if (copies.length === 0 && !wantsWorkspace) return;
    setFailed(null);
    setStep({ kind: 'working', handle: from.handle, progress: null, abort });
    let results: Awaited<ReturnType<typeof bringBackCopies>> = [];
    try {
      if (copies.length > 0) {
        results = await bringBackCopies(from.handle, from.folder, copies, abort.signal, progress => {
          if (live.current) setStep({ kind: 'working', handle: from.handle, progress, abort });
        });
      }
    } catch (error) {
      if (live.current) { setFailed(failureText(error, COPY.bringFailed)); setStep(from); }
      return;
    }
    if (!live.current) return;
    let workspaceResult: Awaited<ReturnType<typeof bringBackWorkspace>> | null = null;
    if (wantsWorkspace && from.workspace?.status === 'ok' && !abort.signal.aborted) {
      try {
        workspaceResult = await bringBackWorkspace(from.workspace.items);
      } catch {
        workspaceResult = {
          restored: { brandKits: 0, brandKitLogos: 0, adjustLooks: 0, textStyles: 0, layerStyles: 0, exportPresets: 0, total: 0 },
          restoredLines: [],
          skipped: ['Brand kits, looks, styles and export presets could not be saved on this device'],
        };
      }
    }
    if (!live.current) return;
    if (results.length === 0 && !workspaceResult) { setStep(from); return; }

    const trouble = results.flatMap(({ name, back }): DialogFact[] => back === null ? [{ label: name, value: COPY.projectFailed, tone: 'warn' }] : [
      ...back.result.skipped.map((photo): DialogFact => ({ label: `${name}: ${photo.title}. ${photo.reason}`, tone: 'warn' })),
    ]);
    const multiProject = results.length > 1;
    const restored: string[] = [];
    const notRestored: string[] = [];
    let hasBrief = false;
    for (const { name, back } of results) {
      if (!back) continue;
      const { details } = back.result;
      if (details.brief) hasBrief = true;
      for (const line of restoredLines(details)) restored.push(multiProject ? `${name}: ${line}` : line);
      for (const line of notRestoredLines(details)) notRestored.push(multiProject ? `${name}: ${line}` : line);
    }
    if (workspaceResult) {
      for (const line of workspaceResult.restoredLines) restored.push(line);
      for (const line of workspaceResult.skipped) notRestored.push(line);
    }
    const outside = from.workspace?.status === 'ok'
      ? SHARED_BACKUP_OUTSIDE
      : [...SHARED_BACKUP_OUTSIDE, ...PROJECT_ONLY_BACKUP_OUTSIDE];

    setStep({
      kind: 'done',
      handle: from.handle,
      trouble,
      projects: results.filter(({ back }) => back !== null).length,
      photos: results.reduce((sum, { back }) => sum + (back?.result.added ?? 0), 0),
      workspaceRestored: (workspaceResult?.restored.total ?? 0) > 0,
      restored,
      notRestored,
      hasBrief,
      outside,
    });
  };

  const takeOver = async (from: Extract<Step, { kind: 'list' }>, found: Extract<FoundCopy, { copy: NonNullable<FoundCopy['copy']> }>) => {
    if (!found.localProjectId || !found.diff) return;
    const abort = new AbortController();
    const targetName = found.localProjectName ?? found.copy.manifest.project.name;
    setFailed(null);
    setStep({
      kind: 'working',
      handle: from.handle,
      progress: { name: targetName, project: 0, projects: 1, done: 0, total: found.diff.edited.length + found.diff.added.length },
      label: COPY.takingOverProgress(targetName, 0, found.diff.edited.length + found.diff.added.length),
      abort,
    });
    try {
      const applied = await takeOverCopyChanges(
        from.handle, from.folder, found.copy, found.localProjectId, found.diff, abort.signal,
        (done, total) => {
          if (live.current) {
            setStep({
              kind: 'working',
              handle: from.handle,
              progress: { name: targetName, project: 0, projects: 1, done, total },
              label: COPY.takingOverProgress(targetName, done, total),
              abort,
            });
          }
        },
      );
      if (!live.current) return;
      if (!applied) { setStep(from); return; }
      const trouble = applied.skipped.map((photo): DialogFact => ({ label: `${photo.title}. ${photo.reason}`, tone: 'warn' }));
      setStep({
        kind: 'merged',
        handle: from.handle,
        projectName: applied.projectName,
        summary: found.diffSummary ?? '',
        trouble,
        undone: false,
        undo: applied.undo,
      });
    } catch (error) {
      if (live.current) { setFailed(failureText(error, COPY.bringFailed)); setStep(from); }
    }
  };

  const canBringList = step.kind === 'list' && (chosen.size > 0 || (bringWorkspace && step.workspace?.status === 'ok'));

  const footer = step.kind === 'working'
    ? <button aria-disabled={step.abort.signal.aborted || undefined} className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => { step.abort.abort(); setStep({ ...step }); }} ref={primary} type="button">{COPY.stop}</button>
    : step.kind === 'done' ? remembered?.on ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={onClose} ref={primary} type="button">{COPY.done}</button> : <>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.notNow}</button>
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => { void keepCopiesIn(step.handle).catch(() => undefined); onClose(); }} ref={primary} type="button">{COPY.keepHereButton}</button>
    </>
    : step.kind === 'merged' ? <>
      <button aria-disabled={step.undone || undefined} className={`${DIALOG_CANCEL_BUTTON_CLASS} mr-auto`} onClick={() => {
        if (step.undone) return;
        void step.undo().then(didUndo => { if (didUndo && live.current) setStep(current => current.kind === 'merged' ? { ...current, undone: true } : current); });
      }} type="button">{COPY.undoChanges}</button>
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={onClose} ref={primary} type="button">{COPY.done}</button>
    </> : <>
      {step.kind === 'list' ? <button className={`${DIALOG_CANCEL_BUTTON_CLASS} mr-auto`} onClick={pick} type="button">{COPY.otherFolder}</button> : null}
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onBack ?? onClose} type="button">{onBack ? COPY.back : COPY.cancel}</button>
      {step.kind === 'list'
        ? <button aria-disabled={!canBringList || undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => { void bring(step); }} ref={primary} type="button">{COPY.bringButton(chosen.size, bringWorkspace && step.workspace?.status === 'ok')}</button>
        : <button aria-disabled={step.kind === 'looking' || undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={pick} ref={primary} type="button">{COPY.chooseFolder}</button>}
    </>;

  return <Dialog dismissable={step.kind !== 'working'} footer={footer} icon={FolderSync} initialFocusRef={primary} open showCloseButton={step.kind !== 'working'}
    onOpenChange={open => { if (!open) onClose(); }} surfaceWidthClass={DIALOG_WIDTH_MD} title={COPY.bringTitle}>
    <div className="space-y-3" data-safety-copies-step={step.kind}>
      {step.kind === 'choose' ? <p className="text-[13px] leading-5 text-primary">{step.empty === undefined ? COPY.chooseCopies : COPY.nothingFound(step.empty)}</p> : null}
      {failed ? <p className="text-[12px] leading-5 text-danger" role="alert">{failed}</p> : null}
      {step.kind === 'looking' ? <p aria-live="polite" className={TEXT}>{COPY.looking}</p> : null}
      {step.kind === 'list' ? <>
        <ul aria-label={COPY.bringTitle} className="max-h-[46vh] divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill px-3">
          {step.workspace ? <li><WorkspaceRow on={bringWorkspace} onToggle={() => setBringWorkspace(before => !before)} workspace={step.workspace} /></li> : null}
          {step.copies.map(found => <li key={found.id}><CopyRow found={found} on={chosen.has(found.id)} onTakeOver={() => {
            if (found.copy) void takeOver(step, found);
          }} onToggle={() => setChosen(before => {
            const next = new Set(before);
            if (!next.delete(found.id)) next.add(found.id);
            return next;
          })} /></li>)}
        </ul>
        <p className={TEXT}>{COPY.beside}</p>
      </> : null}
      {step.kind === 'working' ? <BackupProgress done={step.progress ? step.progress.project + step.progress.done / Math.max(1, step.progress.total) : 0}
        label={COPY.progressLabel} total={step.progress?.projects ?? 1}
        text={step.abort.signal.aborted ? COPY.stopping : step.label ?? (step.progress ? COPY.progress(step.progress.name, step.progress.project, step.progress.projects, step.progress.done, step.progress.total) : COPY.progressLabel)} /> : null}
      {step.kind === 'done' ? <>
        <p className="text-[13px] leading-5 text-primary" role="status">
          {step.projects > 0 ? COPY.broughtBack(step.projects, step.photos) : step.workspaceRestored ? COPY.workspaceBroughtBack : COPY.noneBroughtBack}
        </p>
        <BackupList lines={step.restored} title={BACKUP_COPY.restored} tone="in" />
        {step.hasBrief ? <p className={TEXT}>{BACKUP_COPY.readInstructions}</p> : null}
        <BackupList lines={step.notRestored} title={BACKUP_COPY.notRestored} tone="out" />
        {step.trouble.length > 0 ? <section><h3 className="mb-1.5 text-[12px] text-secondary">{COPY.notAll}</h3><DialogChecklist facts={step.trouble} label={COPY.notAll} /></section> : null}
        <DialogDetails summary={BACKUP_COPY.outsideSummary}>
          <BackupList lines={step.outside} title={BACKUP_COPY.outsideTitle} tone="out" />
        </DialogDetails>
        {remembered?.on ? null : <p className={TEXT}>{COPY.keepHere(step.handle.name)}</p>}
      </> : null}
      {step.kind === 'merged' ? <>
        <p className="text-[13px] leading-5 text-primary" role="status">
          {step.undone ? COPY.undoneChanges(step.projectName) : COPY.tookOver(step.projectName, step.summary)}
        </p>
        {step.trouble.length > 0 ? <section><h3 className="mb-1.5 text-[12px] text-secondary">{COPY.notAll}</h3><DialogChecklist facts={step.trouble} label={COPY.notAll} /></section> : null}
      </> : null}
    </div>
  </Dialog>;
}

function WorkspaceRow({ workspace, on, onToggle }: { workspace: FoundWorkspace; on: boolean; onToggle: () => void }) {
  if (workspace.status !== 'ok') {
    const note = workspace.status === 'newer' ? COPY.workspaceNewer : COPY.workspaceUnreadable;
    return <div className="flex min-h-10 items-center justify-between gap-3 py-2 text-[12px] text-secondary"><span className="truncate">{COPY.workspaceLabel}</span><span className="shrink-0">{note}</span></div>;
  }
  const allHere = workspace.missing.total === 0;
  const description = [...workspace.summaryLines, allHere ? COPY.workspaceAlreadyHere : null].filter(Boolean).join(' · ');
  return <Checkbox checked={on} description={description} disabled={allHere} label={COPY.workspaceLabel} onChange={onToggle} />;
}

function CopyRow({ found, on, onToggle, onTakeOver }: { found: FoundCopy; on: boolean; onToggle: () => void; onTakeOver: () => void }) {
  const note = foundCopyNote(found);
  if (!found.copy) return <div className="flex min-h-10 items-center justify-between gap-3 py-2 text-[12px] text-secondary"><span className="truncate">{COPY.unnamed}</span><span className="shrink-0">{note}</span></div>;
  const { manifest, copiedAt } = found.copy;
  const canTakeOver = found.state === 'here-other' && Boolean(found.localProjectId && found.diff);
  return <div className="flex items-start justify-between gap-2">
    <div className="min-w-0 flex-1">
      <Checkbox checked={on} description={[countNoun(found.photos, 'photo'), `Copied ${whenFragment(whenText(copiedAt))}`, note].filter(Boolean).join(' · ')}
        disabled={found.state === 'here'} label={manifest.project.name} onChange={onToggle} />
    </div>
    {canTakeOver ? <button className={`${BUTTON_SECONDARY} mt-2 shrink-0`} onClick={onTakeOver} type="button">{COPY.takeOverChanges}</button> : null}
  </div>;
}
