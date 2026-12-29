import { FolderSync } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { pickDirectory, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { ownThingsLines, whatStays } from '@/lib/library/safetyCopies/ownThings';
import type { OwnThings } from '@/lib/library/safetyCopies/ownThingsFolder';
import type { SafetyCopyFolder } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { countNoun } from '@/lib/shell/copyFormat';
import { whenFragment, whenText } from '@/lib/shell/timeFormat';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { DialogChecklist, type DialogFact } from '@/ui/primitives/dialogParts';
import { BackupProgress } from '@/ui/projects/ProjectBackupParts';
import { takeInitialBringBackFolder, type SafetyCopiesView } from '@/lib/shell/safetyCopiesOpen';
import type { FoundProjects, OwnThingsBack } from './ownThingsHere';
import { chooseCopiesFolder, useSafetyCopiesLine } from './SafetyCopies';
import { SAFETY_COPIES_COPY as COPY, foundCopyNote, renewedText, uncopiedText } from './safetyCopiesCopy';
import {
  bringBackCopies, copyNowForPerson, findCopies, FolderBusyError, keepCopiesIn, problemOf, turnOffSafetyCopies, useSafetyCopies, type BringBackProgress, type FoundCopy,
} from './safetyCopiesStore';

const TEXT = 'text-[12px] leading-5 text-secondary';

/** What does not go along, and why: the same list on both computers. */
function WhatStays({ title }: { title: string }) {
  return <details className={TEXT} data-safety-copies-stays="true">
    <summary className="focus-ring cursor-pointer rounded-inner hover:text-primary">{title}</summary>
    <ul className="mt-1.5 max-h-[24vh] space-y-1.5 overflow-y-auto">
      <li>{COPY.staysVersions}</li>
      {whatStays().map(({ why, what }) => <li key={why}><span className="text-primary">{what.charAt(0).toUpperCase() + what.slice(1)}.</span> {why}</li>)}
    </ul>
  </details>;
}

const failureText = (error: unknown, otherwise: string): string =>
  error instanceof FolderBusyError ? COPY.folderBusy : problemOf(error) === 'silent' ? COPY.silentFolder : otherwise;

export function SafetyCopiesDialog({ view, onClose }: { view: SafetyCopiesView; onClose: () => void }) {
  const [bringing, setBringing] = useState(view === 'bring-back');
  return bringing ? <BringBack onBack={view === 'folder' ? () => setBringing(false) : null} onClose={onClose} />
    : <Folder onBringBack={() => setBringing(true)} onClose={onClose} />;
}

function Folder({ onBringBack, onClose }: { onBringBack: () => void; onClose: () => void }) {
  const { folder, copying, looking, mended, renewed, uncopied, own } = useSafetyCopies();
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
        {line && own ? <section className="space-y-1.5" data-safety-copies-own="true">
          <h3 className="text-[12px] text-secondary">{COPY.ownTitle}</h3>
          <p className="text-[12px] leading-5 text-primary">{own.lines.length > 0 ? `${own.lines.join('. ')}.` : `${COPY.ownNone}.`}</p>
          {own.leftOut.length > 0 ? <DialogChecklist facts={own.leftOut.map((label): DialogFact => ({ label, tone: 'warn' }))} label={COPY.notCopied} /> : null}
        </section> : null}
        <p className={TEXT}>{COPY.holds} {COPY.stays}</p>
        <WhatStays title={COPY.staysTitle} />
      </> : null}
    </div>
  </Dialog>;
}

type Step = { kind: 'choose'; empty?: string } | { kind: 'looking' }
  | { kind: 'list'; handle: FileSystemDirectoryHandle; folder: SafetyCopyFolder; copies: readonly FoundCopy[]; own: readonly OwnThings[]; ownUnread: number; found: FoundProjects; ownUpdates: readonly string[] }
  | { kind: 'working'; handle: FileSystemDirectoryHandle; progress: BringBackProgress | null; abort: AbortController }
  | { kind: 'done'; handle: FileSystemDirectoryHandle; projects: number; photos: number; trouble: readonly DialogFact[]; updated: readonly string[]; wentOn: readonly string[]; own: OwnThingsBack | null };

function BringBack({ onBack, onClose }: { onBack: (() => void) | null; onClose: () => void }) {
  const remembered = useSafetyCopies(state => state.folder);
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [withOwn, setWithOwn] = useState(true);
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
      if (!found || (found.copies.length === 0 && found.own.length === 0)) { setStep({ kind: 'choose', empty: handle.name }); return; }
      setChosen(new Set(found.copies.filter(entry => entry.state === 'away' || entry.state === 'half' || (entry.state === 'newer' && entry.copy !== null)).map(entry => entry.id)));
      setWithOwn(found.own.length > 0);
      setStep({ kind: 'list', handle, ...found });
    } catch (error) {
      if (live.current) { setFailed(failureText(error, COPY.pickFailed)); setStep({ kind: 'choose' }); }
    }
  };
  const pick = () => { void pickDirectory().then(look, () => setFailed(COPY.pickFailed)); };
  // The folder in use needs no second choice while the browser still lets the app read it.
  const start = () => {
    // Import Folder may have been given a safety copies folder: that one is looked at.
    const given = takeInitialBringBackFolder();
    if (given) { void look(given); return; }
    const handle = remembered?.handle;
    void (async () => {
      const readable = handle && (handle.queryPermission === undefined || await handle.queryPermission({ mode: 'read' }) === 'granted');
      if (readable && live.current) await look(handle);
    })().catch(() => undefined);
  };
  useEffect(start, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the window opens

  const bring = async (from: Extract<Step, { kind: 'list' }>) => {
    const abort = new AbortController();
    const copies = from.copies.flatMap(entry => entry.copy && chosen.has(entry.id) ? [{ copy: entry.copy, updates: entry.updates }] : []);
    const own = withOwn ? from.own : [];
    if (copies.length === 0 && own.length === 0) return;
    setFailed(null);
    setStep({ kind: 'working', handle: from.handle, progress: null, abort });
    let results: Awaited<ReturnType<typeof bringBackCopies>>;
    try {
      results = await bringBackCopies(from.handle, from.folder, copies, own, from.found, abort.signal, progress => {
        if (live.current) setStep({ kind: 'working', handle: from.handle, progress, abort });
      });
    } catch (error) {
      if (live.current) { setFailed(failureText(error, COPY.bringFailed)); setStep(from); }
      return;
    }
    if (!live.current) return;
    if (results.projects.length === 0 && !results.own) { setStep(from); return; }
    const trouble = results.projects.flatMap(({ name, back, beside, unchanged, updated }): DialogFact[] => back === null ? [{ label: name, value: COPY.projectFailed, tone: 'warn' }] : [
      ...(beside ? [{ label: name, value: COPY.broughtBeside, tone: 'warn' as const }] : []),
      ...(unchanged ? [{ label: name, value: COPY.unchanged, tone: 'warn' as const }] : []),
      ...(updated?.onlyHere ?? []).map((title): DialogFact => ({ label: `${name}: ${title} ${COPY.onlyHere}`, tone: 'warn' })),
      ...back.result.skipped.map((photo): DialogFact => ({ label: `${name}: ${photo.title}. ${photo.reason}`, tone: 'warn' })),
    ]);
    const added = results.projects.filter(({ back, updated, unchanged }) => back !== null && !updated && !unchanged);
    setStep({ kind: 'done', handle: from.handle, trouble, own: results.own,
      projects: added.length, photos: added.reduce((sum, { back }) => sum + (back?.result.added ?? 0), 0),
      updated: results.projects.flatMap(({ updated }) => updated ? [updated.name] : []), wentOn: results.projects.flatMap(({ wentOn }) => wentOn === null ? [] : [wentOn]) });
  };

  const listed = step.kind === 'list' ? step.copies.filter(found => found.state !== 'here') : [];
  const isEarlier = ({ state }: FoundCopy) => state === 'older' || state === 'earlier';
  const isUpdate = (found: FoundCopy) => found.copy !== null && found.updates !== undefined;
  const [shown, updates, earlier] = [listed.filter(found => !isEarlier(found) && !isUpdate(found)), listed.filter(isUpdate), listed.filter(isEarlier)];
  const toggle = (id: string) => setChosen(before => {
    const next = new Set(before);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const footer = step.kind === 'working'
    ? <button aria-disabled={step.abort.signal.aborted || undefined} className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => { step.abort.abort(); setStep({ ...step }); }} ref={primary} type="button">{COPY.stop}</button>
    : step.kind === 'done' ? remembered?.on ? <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={onClose} ref={primary} type="button">{COPY.done}</button> : <>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.notNow}</button>
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => { void keepCopiesIn(step.handle).catch(() => undefined); onClose(); }} ref={primary} type="button">{COPY.keepHereButton}</button>
    </> : <>
      {step.kind === 'list' ? <button className={`${DIALOG_CANCEL_BUTTON_CLASS} mr-auto`} onClick={pick} type="button">{COPY.otherFolder}</button> : null}
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onBack ?? onClose} type="button">{onBack ? COPY.back : COPY.cancel}</button>
      {step.kind === 'list'
        ? <button aria-disabled={(chosen.size === 0 && !(withOwn && step.own.length > 0)) || undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => { void bring(step); }} ref={primary} type="button">{COPY.bringButton(chosen.size)}</button>
        : <button aria-disabled={step.kind === 'looking' || undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={pick} ref={primary} type="button">{COPY.chooseFolder}</button>}
    </>;

  return <Dialog dismissable={step.kind !== 'working'} footer={footer} icon={FolderSync} initialFocusRef={primary} open showCloseButton={step.kind !== 'working'}
    onOpenChange={open => { if (!open) onClose(); }} surfaceWidthClass={DIALOG_WIDTH_MD} title={COPY.bringTitle}>
    <div className="space-y-3" data-safety-copies-step={step.kind}>
      {step.kind === 'choose' ? <p className="text-[13px] leading-5 text-primary">{step.empty === undefined ? COPY.chooseCopies : COPY.nothingFound(step.empty)}</p> : null}
      {failed ? <p className="text-[12px] leading-5 text-danger" role="alert">{failed}</p> : null}
      {step.kind === 'looking' ? <p aria-live="polite" className={TEXT}>{COPY.looking}</p> : null}
      {step.kind === 'list' ? <>
        {shown.length > 0 ? <section className="space-y-1.5">
          {updates.length > 0 ? <h3 className="text-[12px] text-secondary">{COPY.newTitle}</h3> : null}
          <CopyList chosen={chosen} copies={shown} label={COPY.newTitle} onToggle={toggle} />
        </section> : null}
        {updates.length > 0 ? <section className="space-y-1.5" data-safety-copies-updates="true">
          <h3 className="text-[12px] text-secondary">{COPY.updatesTitle}</h3>
          <CopyList chosen={chosen} copies={updates} label={COPY.updatesTitle} onToggle={toggle} />
        </section> : null}
        {step.copies.some(found => found.state === 'here') ? <p className={TEXT} data-safety-copies-same="true">{COPY.same(new Set(step.copies.flatMap(found => found.state === 'here' ? [found.copy.manifest.project.name] : [])).size)}</p> : null}
        {earlier.length > 0 ? <details className={TEXT} data-safety-copies-earlier="true">
          <summary className="focus-ring cursor-pointer rounded-inner hover:text-primary">{COPY.earlier(earlier.length)}</summary>
          <div className="mt-1.5"><CopyList chosen={chosen} copies={earlier} label={COPY.earlier(earlier.length)} onToggle={toggle} /></div>
        </details> : null}
        {step.own.length > 0 ? <div className="rounded-floating bg-control-fill px-3" data-safety-copies-own="true">
          <Checkbox checked={withOwn} description={ownText(step.own)} label={COPY.own} onChange={() => setWithOwn(on => !on)} />
          {withOwn && step.ownUpdates.length > 0 ? <p className="pb-2 text-[12px] leading-5 text-primary" data-safety-copies-own-updates="true">{COPY.updatesTitle}: {step.ownUpdates.join('. ')}.</p> : null}
        </div> : null}
        {step.ownUnread > 0 ? <p className={TEXT}>{COPY.ownUnread}</p> : null}
        {shown.length > 0 ? <p className={TEXT}>{COPY.beside}</p> : null}
        {updates.length > 0 ? <p className={TEXT}>{COPY.updates}</p> : null}
        <WhatStays title={COPY.staysThere} />
      </> : null}
      {step.kind === 'working' ? <BackupProgress done={step.progress ? step.progress.project + step.progress.done / Math.max(1, step.progress.total) : 0}
        label={COPY.progressLabel} total={step.progress?.projects ?? 1}
        text={step.abort.signal.aborted ? COPY.stopping : step.progress ? COPY.progress(step.progress.name, step.progress.project, step.progress.projects, step.progress.done, step.progress.total) : COPY.progressLabel} /> : null}
      {step.kind === 'done' ? <>
        <p className="text-[13px] leading-5 text-primary" role="status">{[step.projects > 0 ? COPY.broughtBack(step.projects, step.photos) : step.updated.length > 0 ? '' : step.own ? COPY.ownOnly : COPY.noneBroughtBack,
          step.wentOn.length > 0 ? COPY.wentOn(step.wentOn) : '', step.updated.length > 0 ? COPY.updated(step.updated) : ''].filter(Boolean).join(' ')}</p>
        {step.trouble.length > 0 ? <section><h3 className="mb-1.5 text-[12px] text-secondary">{COPY.notAll}</h3><DialogChecklist facts={step.trouble} label={COPY.notAll} /></section> : null}
        {step.own && (step.own.came.length > 0 || step.own.updated.length + step.own.stayed.length === 0) ? <section data-safety-copies-own="true"><h3 className="mb-1.5 text-[12px] text-secondary">{COPY.ownCame}</h3>
          {step.own.came.length > 0 ? <DialogChecklist facts={step.own.came.map((label): DialogFact => ({ label, tone: 'success' }))} label={COPY.ownCame} /> : step.own.updated.length + step.own.stayed.length === 0 ? <p className={TEXT}>{COPY.ownSame}</p> : null}
        </section> : null}
        {step.own?.updated.length ? <section><h3 className="mb-1.5 text-[12px] text-secondary">{COPY.ownUpdated}</h3><DialogChecklist facts={step.own.updated.map((label): DialogFact => ({ label, tone: 'success' }))} label={COPY.ownUpdated} /></section> : null}
        {step.own?.stayed.length ? <section><h3 className="mb-1.5 text-[12px] text-secondary">{COPY.ownStayed}</h3><DialogChecklist facts={step.own.stayed.map((label): DialogFact => ({ label, tone: 'warn' }))} label={COPY.ownStayed} /></section> : null}
        <WhatStays title={COPY.staysThere} />
        {remembered?.on ? null : <p className={TEXT}>{COPY.keepHere(step.handle.name)}</p>}
      </> : null}
    </div>
  </Dialog>;
}

const ownText = (own: readonly OwnThings[]): string => {
  const lines = [...new Set(own.flatMap(ownThingsLines))];
  return lines.length > 0 ? lines.join(' · ') : COPY.ownNone;
};

function CopyList({ copies, chosen, label, onToggle }: { copies: readonly FoundCopy[]; chosen: ReadonlySet<string>; label: string; onToggle: (id: string) => void }) {
  return <ul aria-label={label} className="max-h-[34vh] divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill px-3">
    {copies.map(found => <li key={found.id}><CopyRow found={found} on={chosen.has(found.id)} onToggle={() => onToggle(found.id)} /></li>)}
  </ul>;
}

function CopyRow({ found, on, onToggle }: { found: FoundCopy; on: boolean; onToggle: () => void }) {
  const note = foundCopyNote(found);
  if (!found.copy) return <div className="flex min-h-10 items-center justify-between gap-3 py-2 text-[12px] text-secondary"><span className="truncate">{COPY.unnamed}</span><span className="shrink-0">{note}</span></div>;
  const { manifest, copiedAt } = found.copy;
  return <Checkbox checked={on} description={[countNoun(found.photos, 'photo'), `Copied ${whenFragment(whenText(copiedAt))}`, note].filter(Boolean).join(' · ')}
    label={manifest.project.name} onChange={onToggle} />;
}
