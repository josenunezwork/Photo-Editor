import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, ScanSearch, TriangleAlert } from 'lucide-react';

import type { SetMatchTrait } from '@/lib/automation/agent/creativePartner/setMatchWords';
import { loadBrandKitColors, type BrandKitColor } from '@/lib/library/brandKitColors';
import {
  DEFAULT_CONSISTENCY_SETTINGS, readConsistencySettings, writeConsistencySettings, type ConsistencySettings,
} from '@/lib/library/projectConsistencyStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { openHubAskEntry } from '@/lib/shell/askEntryRouting';
import { cancelAskSetFix, requestAskSetFix, type AskSetFixRequest } from '@/lib/shell/askSetFixRequest';
import { Dialog, Select, ToggleGroup } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogEmptyState } from '@/ui/primitives/dialogParts';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { SpokenProgress } from '@/ui/projects/ProgressStatus';
import { GHOST, TINTED } from '@/ui/projects/projectButtonStyles';
import { CONSISTENCY_COPY as COPY } from './consistencyCopy';
import { consistencyReport, type ConsistencyGroup, type ConsistencyKind, type ConsistencyNormals, type ConsistencyPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyFindings';
import { consistencyFix } from '@/lib/automation/agent/creativePartner/photoSet/consistencyFixes';
import { matchSet } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMatch';
import { matchNote } from './matchProject';
import { SET_MATCH_COPY } from './setMatchCopy';
import { consistencyCheckState, startConsistencyCheck, stopConsistencyCheck, subscribeConsistencyCheck } from './consistencySession';

const THUMBS = 9;
const EVERY_TRAIT: ReadonlySet<SetMatchTrait> = new Set(['light', 'background', 'size']);
/** The whole project's match before the last fix pressed here, so the next look can say what it did. This session only. */
const scoreBeforeFix = new Map<string, number>();

function Thumb({ photo, onShow }: { readonly photo: LibraryDocumentRef; readonly onShow: () => void }) {
  return <button type="button" onClick={onShow} aria-label={COPY.showOne(photo.title)} title={photo.title}
    className="focus-ring h-[72px] w-[72px] shrink-0 overflow-hidden rounded bg-inset transition-opacity duration-150 ease-pro hover:opacity-80">
    <LibraryThumbnailImage value={photo.thumbnail} className="h-full w-full object-contain"
      fallback={<span className="flex h-full items-center justify-center text-[11px] text-secondary">{COPY.noPreview}</span>} />
  </button>;
}

function Trait({ label, value, detail, swatch }: { readonly label: string; readonly value: string; readonly detail?: string; readonly swatch?: string }) {
  return <div className="min-w-0 rounded-floating bg-control-fill px-3 py-2">
    <dt className="text-[11px] text-secondary">{label}</dt>
    <dd className="mt-0.5 flex items-center gap-1.5 text-[13px] font-medium text-primary">
      {swatch ? <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-hairline" style={{ backgroundColor: swatch }} /> : null}
      <span className="truncate">{value}</span>
      {detail ? <span className="truncate text-[11px] font-normal tabular-nums text-muted">{detail}</span> : null}
    </dd>
  </div>;
}

function Traits({ normals }: { readonly normals: ConsistencyNormals }) {
  const { backdrop, backdropKind, light, fill, center, aspect, size } = normals;
  const rgb = backdrop?.map(Math.round) as [number, number, number] | undefined;
  return <dl className="grid grid-cols-5 gap-2" data-consistency-traits>
    <Trait label={COPY.traits.background} swatch={rgb && `rgb(${rgb.join(' ')})`}
      value={backdropKind === 'scene' ? COPY.scene : backdropKind === 'cutout' ? COPY.cutout : rgb ? COPY.toneName(...rgb) : COPY.mixed} />
    <Trait label={COPY.traits.light} value={light === null ? COPY.mixed : COPY.light(light)} />
    <Trait label={COPY.traits.size} value={fill === null ? COPY.mixed : COPY.fill(fill)} />
    <Trait label={COPY.traits.place} value={center ? COPY.placed(center.x, center.y) : COPY.mixed} />
    <Trait label={COPY.traits.shape} value={aspect === null ? COPY.mixed : COPY.shape(aspect)} detail={size ? COPY.pixels(size.width, size.height) : undefined} />
  </dl>;
}

export interface ConsistencyDialogProps {
  readonly project: LibraryProject;
  /** Photos selected in the grid when the check opened; two or more offer a check of just those. */
  readonly selectedIds: readonly string[];
  /** Why no fix can start now: work on the project, or drafts still waiting on the grid. */
  readonly fixBlocked: 'busy' | 'drafts' | null;
  readonly askAvailable: boolean;
  readonly onClose: () => void;
  readonly onShow: (ids: readonly string[]) => void;
}

export function ConsistencyDialog({ project, selectedIds, fixBlocked, askAvailable, onClose, onShow }: ConsistencyDialogProps) {
  const canSelect = selectedIds.length > 1 && selectedIds.length < project.documents.length;
  const [selectedOnly, setSelectedOnly] = useState(canSelect);
  const [settings, setSettings] = useState<ConsistencySettings | null>(null);
  const [brandColors, setBrandColors] = useState<readonly BrandKitColor[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  /** False when the stored choices could not be read: writing now would replace them with these alone. */
  const settingsRead = useRef(false);
  const check = useSyncExternalStore(subscribeConsistencyCheck, consistencyCheckState);
  const { id: projectId, createdAt } = project;

  useEffect(() => {
    let open = true;
    void readConsistencySettings({ id: projectId, createdAt }).then(value => {
      if (open) { settingsRead.current = true; setSettings(value); }
    }, () => { if (open) { settingsRead.current = false; setSettings(DEFAULT_CONSISTENCY_SETTINGS); } });
    void loadBrandKitColors().then(colors => { if (open) setBrandColors(colors); });
    return () => { open = false; };
  }, [projectId, createdAt]);
  useEffect(() => { startConsistencyCheck(project, selectedOnly ? new Set(selectedIds) : null); }, [project, selectedIds, selectedOnly]);

  const byId = useMemo(() => new Map(project.documents.map(ref => [ref.id, ref])), [project.documents]);
  const measured = useMemo(() => new Map(check.photos.map(photo => [photo.refId, photo])), [check.photos]);
  const current = settings ?? DEFAULT_CONSISTENCY_SETTINGS;
  // A chosen photo that left the project, or is outside the selection being checked, leaves nothing to match.
  const target = current.target.kind === 'photo' && check.phase === 'done' && !measured.has(current.target.refId) ? DEFAULT_CONSISTENCY_SETTINGS.target : current.target;
  const report = useMemo(() => consistencyReport(check.photos, { ...current, target }), [check.photos, current, target]);
  const { backdropKind, backdrop, light } = report.normals, noSharedLook = target.kind === 'set' && report.score !== null && (backdropKind === null || backdropKind === 'plain') && !backdrop && light === null;
  const running = check.phase === 'running' || check.phase === 'idle' || settings === null;
  const failed = check.phase === 'failed';
  const openGroups = report.groups.filter(group => group.refIds.length > 0);
  const left = report.groups.filter(group => group.leftAlone.length > 0);
  const before = scoreBeforeFix.get(projectId);

  const blocked = fixBlocked === 'drafts' ? COPY.draftsOpen : fixBlocked === 'busy' ? COPY.busy : null;

  const save = (next: ConsistencySettings) => {
    setSettings(next);
    setNote(null);
    // The score now moves for another reason than the fix.
    scoreBeforeFix.delete(projectId);
    if (!settingsRead.current) { setNote(COPY.settingsFailed); return; }
    void writeConsistencySettings(project, next).catch(() => setNote(COPY.settingsFailed));
  };
  const leave = (kind: ConsistencyKind, refIds: readonly string[], alone: boolean) => {
    const ids = new Set(current.leftAlone.get(kind));
    for (const id of refIds) if (alone) ids.add(id); else ids.delete(id);
    save({ ...current, leftAlone: new Map(current.leftAlone).set(kind, ids) });
    top.current?.focus();
  };
  const fixFor = (group: ConsistencyGroup) => askAvailable ? consistencyFix(group.kind,
    group.refIds.flatMap((id): ConsistencyPhoto[] => { const photo = measured.get(id); return photo ? [photo] : []; }), report.normals, COPY.words(group.kind)) : null;
  /** Every fix the set needs, as one draft; photos the person said are fine stay as they are. */
  const everything = useMemo(() => {
    if (running || !askAvailable || !openGroups.length) return null;
    const fine = new Set([...current.leftAlone.values()].flatMap(ids => [...ids]));
    const match = matchSet(check.photos.filter(photo => !fine.has(photo.refId) || (target.kind === 'photo' && target.refId === photo.refId)), target, EVERY_TRAIT, SET_MATCH_COPY.label, SET_MATCH_COPY.label);
    return 'none' in match ? null : match;
  }, [running, askAvailable, openGroups.length, current.leftAlone, check.photos, target]);
  const everythingNote = everything ? matchNote(project, everything) : '';
  const startFix = (fix: Pick<AskSetFixRequest, 'refIds' | 'intent' | 'note'> | null) => {
    if (!fix || fixBlocked) return;
    if (!requestAskSetFix({ projectId, refIds: fix.refIds, intent: fix.intent, ...(fix.note ? { note: fix.note } : {}) }) || !openHubAskEntry(askAvailable, projectId)) {
      cancelAskSetFix();
      setNote(COPY.noFixStarted);
      return;
    }
    if (!selectedOnly && report.score !== null) scoreBeforeFix.set(projectId, report.score);
    onClose();
  };

  const targetValue = target.kind === 'photo' ? 'chosen' : target.kind === 'color' ? target.hex : 'set';
  const targetOptions = [
    { value: 'set', label: COPY.targetSet },
    ...(target.kind === 'photo' ? [{ value: 'chosen', label: COPY.targetPhotoChosen(byId.get(target.refId)?.title ?? '') }] : []),
    { value: 'photo', label: COPY.targetPhoto },
    ...(target.kind === 'color' && !brandColors.some(color => color.hex.toLowerCase() === target.hex) ? [{ value: target.hex, label: target.hex }] : []),
    ...brandColors.map(color => ({ value: color.hex.toLowerCase(), label: COPY.targetColor(color.kit, color.hex) })),
  ];

  return <Dialog open icon={ScanSearch} title={COPY.title} subtitle={COPY.subtitle(project.name.trim(), project.documents.length)}
    onOpenChange={open => { if (!open) onClose(); }} initialFocusRef={top}
    surfaceWidthClass="w-[min(920px,calc(100vw-2rem))]" surfaceClassName="max-h-[min(800px,calc(100vh-64px))]"
    footer={<div className="flex w-full items-center justify-between gap-4">
      {openGroups.length && !choosing ? blocked ? <p className="min-w-0 text-[12px] text-secondary">{blocked}</p> : <div className="min-w-0 grid gap-0.5 text-[12px]">
        {everythingNote ? <p className="text-primary">{everythingNote}</p> : null}
        <p className="text-secondary">{[everything ? SET_MATCH_COPY.changes(EVERY_TRAIT) : '', COPY.fixNote].filter(Boolean).join(' ')}</p>
      </div> : <span />}
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose}>{COPY.close}</button>
        {everything && !choosing ? <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={blocked !== null} title={blocked ?? undefined}
          data-consistency-match="true" onClick={() => startFix({ ...everything, note: everythingNote })}>{SET_MATCH_COPY.button(everything.refIds.length)}</button> : null}
      </div>
    </div>}>
    <div className="grid gap-4 outline-none" ref={top} tabIndex={-1} data-consistency-check={check.phase}>
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0 flex-1">
          {failed ? <div className="flex items-center gap-3 rounded-floating bg-warn-surface px-3 py-2">
            <TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0 text-warn" />
            <p role="alert" className="flex-1 text-[13px] text-primary">{COPY.failed}</p>
            <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS}
              onClick={() => startConsistencyCheck(project, selectedOnly ? new Set(selectedIds) : null, true)}>{COPY.tryAgain}</button>
          </div> : running ? <div className="grid gap-2" data-consistency-progress>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[15px] font-semibold tabular-nums text-primary">{COPY.measuring(check.done, check.total)}</p>
              <button type="button" className={GHOST} data-consistency-stop="true" onClick={() => { stopConsistencyCheck(); onClose(); }}>{COPY.stop}</button>
            </div>
            <SpokenProgress phase="checking" text={COPY.measuring(check.done, check.total)} done={check.done} total={check.total} />
            <PhotoArches done={check.done} total={check.total} />
            <p className="text-[12px] text-secondary">{COPY.measuringNote}</p>
          </div> : report.score === null ? <p className="text-[13px] text-secondary">{COPY.tooFew}</p> : <div role="status" data-consistency-score={report.score}>
            <p className="text-[22px] font-semibold leading-7 tabular-nums text-primary">{noSharedLook ? COPY.noSharedLook : report.score === 100 ? COPY.allMatch : COPY.score(report.score)}</p>
            <p className="mt-0.5 text-[13px] text-secondary">{noSharedLook ? COPY.noSharedLookHint : COPY.explain(report.matching, report.checked, target.kind)}
              {!noSharedLook && !selectedOnly && before !== undefined && before !== report.score ? ' ' + COPY.before(before) : ''}</p>
          </div>}
          {!running && check.unreadable > 0 ? <p className="mt-1 text-[12px] text-secondary">{COPY.unreadable(check.unreadable)}</p> : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          {canSelect ? <ToggleGroup label={COPY.scope} value={selectedOnly ? 'selected' : 'all'} onValueChange={next => setSelectedOnly(next === 'selected')}
            items={[{ value: 'selected', label: COPY.scopeSelected(selectedIds.length) }, { value: 'all', label: COPY.scopeAll }]} /> : null}
          <div className="flex items-center gap-2 text-[12px] text-secondary"><span aria-hidden="true">{COPY.target}</span>
            <Select className="w-60" label={COPY.target} value={targetValue} options={targetOptions} disabled={settings === null}
              onChange={next => {
                if (next === 'photo') { setChoosing(true); return; }
                setChoosing(false);
                if (next !== 'chosen') save({ ...current, target: next === 'set' ? { kind: 'set' } : { kind: 'color', hex: next } });
              }} />
          </div>
        </div>
      </div>
      {note ? <p role="alert" className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] text-primary">{note}</p> : null}

      {choosing ? <section aria-label={COPY.choosePhoto} className="grid gap-3">
        <div className="flex items-center justify-between"><h3 className="text-[13px] font-semibold text-primary">{COPY.choosePhoto}</h3>
          <button type="button" className={GHOST} onClick={() => setChoosing(false)}>{COPY.cancelChoose}</button></div>
        <ul className="grid grid-cols-8 gap-2" data-consistency-choose>
          {check.photos.map(({ refId }) => { const photo = byId.get(refId); return photo ? <li key={refId}>
            <button type="button" aria-label={COPY.matchPhoto(photo.title)} title={photo.title}
              onClick={() => { setChoosing(false); save({ ...current, target: { kind: 'photo', refId } }); top.current?.focus(); }}
              className="focus-ring block aspect-square w-full overflow-hidden rounded bg-inset transition-opacity duration-150 ease-pro hover:opacity-80">
              <LibraryThumbnailImage value={photo.thumbnail} className="h-full w-full object-contain" fallback={null} />
            </button></li> : null; })}
        </ul>
      </section> : <>
        {report.score !== null && check.photos.length ? <section aria-label={COPY.normalHeading(target.kind)} className="grid gap-2">
          <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.normalHeading(target.kind)}</h3>
          <Traits normals={report.normals} />
        </section> : null}
        {!running && report.score !== null && !noSharedLook && !openGroups.length ? <DialogEmptyState icon={Check} message={COPY.allMatch} /> : null}
        {openGroups.length ? <ul className="divide-y divide-hairline border-t border-hairline">
          {openGroups.map(group => {
            const { kind, refIds } = group, title = COPY.groupTitle(kind, refIds.length, target.kind), fix = running ? null : fixFor(group);
            return <li key={kind} className="grid gap-2.5 py-3.5" data-consistency-group={kind}>
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-[13px] font-semibold text-primary">{title}</h3>
                  {running ? null : <p className="mt-0.5 text-[12px] text-secondary">
                    {fix ? [COPY.hint(kind), fix.cannot ? COPY.partFix(fix.cannot) : '', fix.later ? COPY.later(fix.refIds.length) : ''].filter(Boolean).join(' ') : COPY.advice(kind)}
                  </p>}
                </div>
                {running ? null : <div className="flex shrink-0 items-center gap-1.5">
                  <button type="button" className={GHOST} aria-label={COPY.leaveName(title)} onClick={() => leave(kind, refIds, true)}>{COPY.leave}</button>
                  <button type="button" className={fix ? GHOST : TINTED} onClick={() => onShow(refIds)}>{COPY.show}</button>
                  {fix ? <button type="button" className={TINTED} disabled={blocked !== null} title={blocked ?? undefined} data-consistency-fix={kind} onClick={() => startFix(fix)}>{COPY.fix(fix.refIds.length)}</button> : null}
                </div>}
              </div>
              <div className="flex gap-2">
                {refIds.slice(0, refIds.length > THUMBS + 1 ? THUMBS : THUMBS + 1).map(id => { const photo = byId.get(id); return photo ? <Thumb key={id} photo={photo} onShow={() => onShow([id])} /> : null; })}
                {refIds.length > THUMBS + 1 ? <span className="flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded bg-control-fill text-[13px] font-medium tabular-nums text-secondary">{COPY.more(refIds.length - THUMBS)}</span> : null}
              </div>
            </li>;
          })}
        </ul> : null}
        {!running && left.length ? <DialogDetails summary={COPY.leftHeading(new Set(left.flatMap(group => group.leftAlone)).size)}>
          <ul className="grid gap-1">{left.map(({ kind, leftAlone }) => <li key={kind} className="flex items-center justify-between gap-4 text-[12px] text-secondary" data-consistency-left={kind}>
            <span>{COPY.groupTitle(kind, leftAlone.length, target.kind)}</span>
            <button type="button" className={GHOST} onClick={() => leave(kind, leftAlone, false)}>{COPY.undoLeave}</button>
          </li>)}</ul>
        </DialogDetails> : null}
      </>}
    </div>
  </Dialog>;
}
