import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type RefObject } from 'react';
import { ChevronDown, GitCompareArrows } from 'lucide-react';

import type { OpPreset } from '@/engine/ops/presets';
import { libraryThumbnailDataUrl } from '@/lib/library/libraryDb';
import { undoableNotificationPolicy } from '@/lib/platform/notifications';
import { closeLearnFromPair, useLearnFromPairDialog } from '@/lib/shell/learnFromPairState';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useGiveEditStore } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { undoNotificationAction } from '@/ui/canvas/documentEditNotifications';
import { fileOpenFailure } from '@/ui/canvas/hooks/documentOpenFailure';
import { photoInTab } from '@/ui/dialogs/pasteAdjustments';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { LOOK_WRITE_REASON_COPY } from '@/ui/panels/adjust/saveLookCopy';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_SECONDARY, BUTTON_SELECT } from '@/ui/primitives/buttonStyles';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { Dropdown, type DropdownItem } from '@/ui/primitives/Dropdown';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import type { LearnedPair, PairPicture } from './learnFromPair.worker';
import { LEARN_FROM_PAIR_COPY as COPY, notExplained, stepName, stepValues } from './learnFromPairCopy';
import { layStepsDown, stepsAsCopied } from './layStepsDown';
import { learnPair, readPairFile, readPairProjectPhoto, readPairTab } from './pairPhotos';

const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.tif,.tiff';

type Side = 'before' | 'after';
interface Chosen { readonly name: string; readonly picture: PairPicture; /** The open photo it is, when it is one. */ readonly documentId?: string }
type Sides<T> = Readonly<Record<Side, T | null>>;
const NEITHER = { before: null, after: null } as const;

/** Filter ▸ Color ▸ Learn From a Pair…: a photo before and after its edit, and the steps that lead from one to the other. */
export function LearnFromPairDialog() {
  const open = useLearnFromPairDialog((state) => state.open);
  return <LearnFromPairWindow key={useDialogVisit(open)} open={open} />;
}

function LearnFromPairWindow({ open }: { readonly open: boolean }) {
  const actions = useCanvasActions(), documentId = useEditorStore((state) => state.document?.id);
  const [chosen, setChosen] = useState<Sides<Chosen>>(NEITHER);
  const [reading, setReading] = useState<Sides<true>>(NEITHER);
  const [problems, setProblems] = useState<Sides<string>>(NEITHER);
  const [found, setFound] = useState<LearnedPair | 'failed' | null>(null);
  const [refusal, setRefusal] = useState('');
  const [name, setName] = useState<string>(COPY.lookName);
  const [isSaved, setIsSaved] = useState(false);
  const reads = useRef<Record<Side, AbortController | null>>({ before: null, after: null });
  const useButton = useRef<HTMLButtonElement>(null), afterButton = useRef<HTMLButtonElement>(null);
  const { after, before } = chosen;

  const take = useCallback(async (side: Side, title: string, read: (signal: AbortSignal) => Promise<PairPicture>, openId?: string) => {
    reads.current[side]?.abort();
    const { signal } = reads.current[side] = new AbortController();
    setReading((now) => ({ ...now, [side]: true }));
    setProblems((now) => ({ ...now, [side]: null }));
    try {
      const picture = await read(signal);
      if (!signal.aborted) setChosen((now) => ({ ...now, [side]: { name: title, picture, documentId: openId } }));
    } catch (error) {
      if (!signal.aborted) setProblems((now) => ({ ...now, [side]: fileOpenFailure(error, COPY.unreadable(title), title) }));
    } finally {
      if (!signal.aborted) setReading((now) => ({ ...now, [side]: null }));
    }
  }, []);
  const takeTab = useCallback((side: Side, tabId: string) => {
    const tab = useDocumentTabsStore.getState().tabs.find(({ id }) => id === tabId), document = tab && photoInTab(tab);
    if (tab && document) void take(side, tab.displayTitle ?? tab.title, (signal) => readPairTab(document, actions, signal), document.id);
  }, [actions, take]);

  // The open photo is the before until another one is chosen.
  const started = useRef(takeTab);
  useEffect(() => {
    const held = reads.current, { activeTabId } = useDocumentTabsStore.getState();
    if (open && activeTabId) started.current('before', activeTabId);
    return () => { held.before?.abort(); held.after?.abort(); };
  }, [open]);

  useEffect(() => {
    setFound(null);
    setRefusal('');
    setIsSaved(false);
    if (!before || !after) return;
    const closing = new AbortController();
    learnPair(before.picture, after.picture, closing.signal).then(setFound, () => { if (!closing.signal.aborted) setFound('failed'); });
    return () => closing.abort();
  }, [after, before]);

  const learned = found && found !== 'failed' && found.learned.ok ? found.learned : null, steps = learned?.nodes ?? [];
  const preset = useMemo(() => (learned && learned.nodes.length > 0 ? { id: 'learn-from-pair', label: COPY.lookName, nodes: [...learned.nodes] } : null), [learned]);
  useEffect(() => { if (preset) useButton.current?.focus({ preventScroll: true }); }, [preset]);

  const save = () => {
    if (!preset) return;
    const look: OpPreset = { ...preset, id: createId('preset'), label: name.trim() || COPY.lookName };
    const answer = useEditorStore.getState().saveLookPreset(look);
    setIsSaved(answer.code === 'stored');
    setRefusal(answer.code === 'stored' ? '' : LOOK_WRITE_REASON_COPY[answer.reason]);
  };
  // The photo that is open keeps what it has; only the other photos of its project are asked about.
  const give = documentId && preset ? useGiveEditStore.getState().offerFor(documentId, { documentId, photoName: after?.name ?? '', items: stepsAsCopied(preset.nodes) }) : null;
  const use = () => {
    const refused = preset && layStepsDown(preset.nodes);
    if (refused !== '') { setRefusal(refused ?? ''); return; }
    const { document, documentReplacementEpoch, history } = useEditorStore.getState(), command = history.undoStack.at(-1);
    if (document && command) {
      const undo = undoNotificationAction(document, documentReplacementEpoch, command);
      actions?.showToast(COPY.used, 'success', give ? { ...undo, second: { label: COPY.give(give.photos), run: give.open } } : undo, undefined, undoableNotificationPolicy(document.id, command));
    }
    closeLearnFromPair();
  };
  const finishedIsOpen = after?.documentId !== undefined && after.documentId === documentId;
  const status = reading.before || reading.after ? null
    : found === 'failed' ? COPY.failed
      : found && !found.learned.ok ? COPY.otherPhoto
        : learned && steps.length === 0 ? COPY.noSteps : null;
  const well = (side: Side) => (
    <PhotoWell
      chosen={chosen[side]} isReading={reading[side] === true} onFile={(file) => { void take(side, file.name, (signal) => readPairFile(file, signal)); }}
      onProject={(title, tiles) => { void take(side, title, (signal) => readPairProjectPhoto(tiles, signal)); }} onTab={(tabId) => takeTab(side, tabId)}
      problem={problems[side]} side={side} {...(side === 'after' ? { buttonRef: afterButton } : {})}
    />
  );
  return (
    <Dialog
      footer={<>
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => closeLearnFromPair()} type="button">{COPY.cancel}</button>
        {give ? <button className={BUTTON_SECONDARY} data-learn-from-pair-give="" onClick={() => { closeLearnFromPair(); give.open(); }} type="button">{COPY.give(give.photos)}</button> : null}
        <button className={DIALOG_SUBMIT_BUTTON_CLASS} data-learn-from-pair-use="" disabled={!preset || finishedIsOpen} onClick={use} ref={useButton} title={finishedIsOpen ? COPY.finished : undefined} type="button">{COPY.use}</button>
      </>}
      icon={GitCompareArrows}
      initialFocusRef={afterButton}
      onOpenChange={(next) => { if (!next) closeLearnFromPair(); }}
      open={open}
      returnFocusTarget={() => window.document.getElementById('canvas-workspace')}
      subtitle={COPY.subtitle}
      surfaceWidthClass={DIALOG_WIDTH_XL}
      title={COPY.title}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          {well('before')}
          <section aria-label={COPY.steps} className="min-w-0 space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.steps}</h3>
            <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-floating bg-control-fill px-4 text-center text-[12px] leading-4 text-secondary" data-learn-from-pair-drawn="">
              {found && found !== 'failed' && found.drawn ? <Picture label={COPY.steps} picture={found.drawn} />
                : before && after && !found ? <p className="flex items-center gap-2" role="status"><BusyMark size={14} />{COPY.learning}</p> : COPY.waiting}
            </div>
          </section>
          {well('after')}
        </div>
        {status ? <p className="text-[13px] leading-5 text-primary" data-learn-from-pair-status="" role="status">{status}</p> : null}
        {learned ? <div className="grid grid-cols-3 gap-3">
          <section className="col-span-2 min-w-0 space-y-2">
            {steps.length > 0 ? <>
              <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.found(steps.length)}</h3>
              <ol className="space-y-1.5" data-learn-from-pair-steps="">
                {steps.map((node, index) => <li className="flex min-w-0 gap-3 text-[13px] leading-5" key={index}>
                  <span className="w-36 shrink-0 truncate font-medium text-primary">{stepName(node)}</span>
                  <span className="min-w-0 tabular-nums text-secondary">{stepValues(node)}</span>
                </li>)}
              </ol>
            </> : null}
            {notExplained(learned).length > 0 ? <p className="text-[12px] leading-4 text-secondary" data-learn-from-pair-left="">{notExplained(learned).join(' ')}</p> : null}
          </section>
          {preset ? <section className="min-w-0 space-y-2">
            <label className="block space-y-2">
              <span className={`block ${DIALOG_SECTION_LABEL_CLASS}`}>{COPY.look}</span>
              <input className={TEXT_FIELD_CLASS.dialog} maxLength={80} onChange={(event) => { setName(event.target.value); setIsSaved(false); }} value={name} />
            </label>
            <button className={BUTTON_SECONDARY} data-learn-from-pair-save="" disabled={isSaved} onClick={save} type="button">{isSaved ? COPY.saved : COPY.save}</button>
          </section> : null}
        </div> : null}
        {refusal ? <p className="text-[13px] leading-5 text-primary" role="alert">{refusal}</p> : null}
      </div>
    </Dialog>
  );
}

/** The project's own small picture, read when its row is shown. */
function ProjectPicture({ thumbnail }: { readonly thumbnail: string }) {
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    let isGone = false;
    void libraryThumbnailDataUrl(thumbnail).then((read) => { if (!isGone) setSource(read); }, () => undefined);
    return () => { isGone = true; };
  }, [thumbnail]);
  return source ? <img alt="" className="h-5 w-5 rounded-sm object-cover" src={source} /> : <span className="block h-5 w-5" />;
}

function Picture({ label, picture }: { readonly label: string; readonly picture: PairPicture }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    canvas.current?.getContext('2d')?.putImageData(new ImageData(picture.data, picture.width, picture.height), 0, 0);
  }, [picture]);
  return <canvas aria-label={label} className="absolute inset-0 h-full w-full object-contain" height={picture.height} ref={canvas} role="img" width={picture.width} />;
}

interface PhotoWellProps {
  readonly buttonRef?: RefObject<HTMLButtonElement>;
  readonly chosen: Chosen | null;
  readonly isReading: boolean;
  readonly onFile: (file: File) => void;
  readonly onProject: (title: string, tileDocumentId: string) => void;
  readonly onTab: (tabId: string) => void;
  readonly problem: string | null;
  readonly side: Side;
}

/** One photo of the pair: dropped here, or chosen from the open photos, the project or a file. */
function PhotoWell({ buttonRef, chosen, isReading, onFile, onProject, onTab, problem, side }: PhotoWellProps) {
  const tabs = useDocumentTabsStore((state) => state.tabs), documentId = useEditorStore((state) => state.document?.id);
  const projectId = documentId === undefined ? undefined : useGiveEditStore.getState().placeOf(documentId)?.projectId;
  const photos = useLibraryStore((state) => state.projects.find(({ id }) => id === projectId)?.documents);
  const files = useRef<HTMLInputElement>(null);
  const items = useMemo((): DropdownItem[] => {
    const open = tabs.filter((tab) => photoInTab(tab)).map((tab): DropdownItem => ({
      label: tab.displayTitle ?? tab.title, onSelect: () => onTab(tab.id),
      ...(tab.preview ? { picture: <img alt="" className="h-5 w-5 rounded-sm object-cover" src={tab.preview} /> } : {}),
    }));
    const inProject = (photos ?? []).flatMap(({ source, thumbnail, title }): DropdownItem[] => (source.kind !== 'snapshot' ? [] : [{
      label: title, onSelect: () => onProject(title, source.tileDocumentId),
      ...(thumbnail ? { picture: <ProjectPicture thumbnail={thumbnail} /> } : {}),
    }]));
    return [
      { label: COPY.file, onSelect: () => files.current?.click() },
      ...(inProject.length > 0 ? [{ label: COPY.projectPhotos, children: inProject }] : []),
      ...(open.length > 0 ? [{ label: '-', groupLabel: COPY.openPhotos }, ...open] : []),
    ];
  }, [onProject, onTab, photos, tabs]);
  const drop = {
    onDragOver: (event: DragEvent) => { event.preventDefault(); },
    onDrop: (event: DragEvent) => { event.preventDefault(); event.stopPropagation(); const [file] = event.dataTransfer.files; if (file) onFile(file); },
  };
  return (
    <section aria-label={COPY[side]} className="min-w-0 space-y-2" data-learn-from-pair-well={side} {...drop}>
      <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY[side]}</h3>
      <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-floating bg-control-fill px-4 text-center text-[12px] leading-4 text-secondary shadow-[inset_0_0_0_1px_var(--control-hairline)]">
        {isReading ? <p className="flex items-center gap-2" role="status"><BusyMark size={14} />{COPY.reading}</p>
          : problem ? <p role="alert">{problem}</p>
            : chosen ? <Picture label={COPY[side]} picture={chosen.picture} /> : COPY.drop}
      </div>
      <Dropdown items={items} modal={false} trigger={
        <button className={`${BUTTON_SELECT} w-full`} data-learn-from-pair-choose={side} ref={buttonRef} title={chosen?.name} type="button">
          <span className="truncate">{chosen?.name ?? COPY.choose}</span><ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        </button>
      } />
      <input accept={PHOTO_ACCEPT} aria-label={`${COPY[side]}: ${COPY.choose}`} className="hidden" data-learn-from-pair-file={side}
        onChange={(event) => { const file = event.target.files?.[0]; if (file) onFile(file); event.target.value = ''; }} ref={files} tabIndex={-1} type="file" />
    </section>
  );
}
