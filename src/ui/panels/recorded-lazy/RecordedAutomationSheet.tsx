import { Ban, Check, CircleDot, CircleHelp, Crop, Focus, Images, ListX, Lock, MapPin, Pencil, Save, ScanSearch, Signpost, Sparkles, Trash2, Undo2, X, type LucideIcon } from 'lucide-react';
import { lazy, Suspense, useCallback, useId, useMemo, useRef, useState } from 'react';

import {
  RECORDED_STEP_STATUS_COPY,
  RECORDED_STORAGE_COPY,
} from '@/lib/automation/recorded/recordedAutomationCopy';
import { saveRecordedAutomation } from '@/lib/automation/recorded/recordedAutomationStorage';
import { RECORDED_AUTOMATION_LIMITS, type RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { recordedAutomationFileTextV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { Dialog } from '@/ui/primitives';
import { AskMark } from '@/ui/primitives/AskMark';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import type { RecordedRasterV1 } from '@/lib/automation/recorded/recordedAnnotatedImage';

import { RecordedAskModelCard } from './RecordedAskModelCard';
import { RecordedSteerAskCard } from './RecordedSteerAskCard';
import { heldBoxStepIdsV1, ignoredSteerRulesV1 } from './recordedHeldBox';

import {
  RECORDED_CHECK_COPY,
  RECORDED_RAIL_COPY,
  RECORDED_SHEET_COPY,
  RECORDED_SHEET_SHORT_COPY,
  RECORDED_STEER_ASK_COPY,
  lastSentOfKindV1,
  withKeptModelRulesV1,
  type RecordedAskSendKindV1,
  type RecordedAskSendSnapshotV1,
  type RecordedSendLogEntryV1,
  type RecordedSendLogStatusV1,
  latestSendOfKindV1,
  type RecordedKeptModelRuleV1,
  modelDecidedStepIdsV1,
  needsDecisionCountV1,
  recordedSheetRowsV1,
  type RecordedUnrecordedV1,
  recordedAutomationFileNameV1,
  recordedAutomationFromDraftV1,
  recordedAutomationIdV1,
  recordedIgnoredChipKeysV1,
  recordedIgnoredKeptRulesV1,
  placeChoiceLabelV1,
  placeChoiceShortV1,
  recordedSteerViewV1,
  recordedSaveBlockedReasonV1,
  recordedSaveBlockedShortV1,
  recordedSheetRailV1,
  type RecordedRailKeyV1,
  type RecordedRailStateV1,
  type RecordedRailStepV1,
  stepBindingChoicesV1,
  withStepBindingV1,
  withoutStepV1,
  type RecordedCheckSuggestionV1,
} from './recordedSheetModel';

// The try loads the compiler and pixel code only when the sheet shows it.
const RecordedTryOnPhotos = lazy(async () => ({ default: (await import('./RecordedTryOnPhotos')).RecordedTryOnPhotos }));

const SMALL_BUTTON = 'focus-ring rounded border border-border bg-input px-2 py-0.5 text-[11px] text-secondary hover:bg-hover hover:text-primary';
/** A quiet icon-only button: no frame until hovered or focused. */
const GHOST_ICON = 'focus-ring inline-grid h-6 w-6 shrink-0 place-items-center rounded text-muted hover:bg-hover hover:text-primary disabled:opacity-40';
/** A quiet text-and-icon action, used to open an optional model ask. */
const QUIET_ACTION = 'focus-ring inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-secondary hover:bg-hover hover:text-primary';
const FIELD = 'focus-ring w-full rounded border border-border bg-input px-2 py-1 text-[12px] text-primary';
const CHIP = 'flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]';
const SECTION_LABEL = 'text-[10px] font-medium uppercase tracking-wide text-muted';

type SaveFilePicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<{
  createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>;
}>;

/**
 * Writes the file and resolves 'written' only once it is on disk; 'cancelled' when the person closes the picker.
 * Without a save picker the browser download gives no word back, so that reports 'unknown' and the draft stays unsaved.
 */
async function saveFile(text: string, fileName: string): Promise<'written' | 'cancelled' | 'unknown'> {
  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (typeof picker === 'function') {
    try {
      const handle = await picker({ suggestedName: fileName, types: [{ description: 'Automation', accept: { 'application/json': ['.json'] } }] });
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      return 'written';
    } catch {
      return 'cancelled';
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return 'unknown';
}

type PlaceGlyphV1 = 'same-spot' | 'part' | 'anchor' | 'frame' | 'fixed';

/** A small picture of where a step lands; the place menu keeps the words. */
function placeGlyphV1(binding: RecordedStepV1['binding']): readonly [PlaceGlyphV1, LucideIcon] {
  switch (binding.kind) {
    case 'relative-box': return binding.of === 'canvas' ? ['same-spot', Focus] : ['part', ScanSearch];
    case 'role': return ['part', ScanSearch];
    case 'anchor': return ['anchor', MapPin];
    case 'frame': return ['frame', Crop];
    default: return ['fixed', Lock];
  }
}

/** A change that kept nothing to repeat: greyed, with a ban glyph; the reason is the tooltip and screen-reader text. */
function UnrecordedRow({ entry }: { entry: RecordedUnrecordedV1 }) {
  return (
    <li className="flex items-center gap-1.5 px-2 py-1.5 text-[12px] text-muted" data-unrecorded="" title={RECORDED_SHEET_COPY.notRecordedWhy}>
      <Ban aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span>{entry.label + ' · ' + RECORDED_SHEET_COPY.notRecorded}</span>
      <span className="sr-only">{RECORDED_SHEET_COPY.notRecordedWhy}</span>
    </li>
  );
}

function StepRow({ step, onBinding, onDelete, suggestion = null, onUse, onIgnore, locked = false, modelDecided = false, held = false }: {
  step: RecordedStepV1;
  /** The engine would not repeat this step as it stands; Save stays off and the footer says why. */
  held?: boolean;
  /** A model's answer chose this step's place and the person has not touched the step since. */
  modelDecided?: boolean;
  /** A send is in flight: the step cannot change while its text is leaving. */
  locked?: boolean;
  /** The step is still at a fixed place, which blocks Save until a part or the whole photo is picked. */
  onBinding: (index: number) => void;
  onDelete: () => void;
  /** A model's suggested place for this step, shown until the person uses or ignores it. */
  suggestion?: RecordedCheckSuggestionV1 | null;
  onUse?: () => void;
  onIgnore?: () => void;
}) {
  const statusId = useId();
  const choices = stepBindingChoicesV1(step);
  const needs = step.status === 'needs-decision';
  return (
    <li className={'group grid grid-cols-[1fr_auto] items-start gap-x-2 gap-y-0.5 px-2 py-1' + (held ? ' bg-danger-surface shadow-[inset_2px_0_0_var(--danger)]' : needs ? ' bg-warn-surface shadow-[inset_2px_0_0_var(--warn)]' : '')} data-held={held ? '' : undefined}>
      <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-1 self-center text-[12px] leading-5 text-primary">
        {held ? <Ban aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-danger" /> : null}
        <span className="min-w-0">{step.say}</span>
        {held ? <span className="sr-only">{RECORDED_SHEET_COPY.heldRow}</span> : null}
      </span>
      {step.status === 'cannot-repeat' ? (
        <p className="col-span-2 row-start-2 flex items-start gap-1 text-[11px] text-secondary" data-step-status="cannot-repeat">
          <Ban aria-hidden="true" className="mt-px h-3 w-3 shrink-0" />
          <span>{RECORDED_STEP_STATUS_COPY['cannot-repeat']}</span>
        </p>
      ) : (
        <div className="col-span-2 row-start-2 flex min-w-0 items-center gap-1.5">
          {(() => {
            const first = choices[0];
            if (!first) return null;
            const [glyph, Icon] = placeGlyphV1(first);
            return <Icon aria-hidden="true" className={'h-3.5 w-3.5 shrink-0 ' + (needs ? 'text-warn' : 'text-muted')} data-place-glyph={glyph} />;
          })()}
          <select
            aria-describedby={needs ? statusId : undefined}
            aria-label={'Where: ' + step.say}
            className={'focus-ring min-w-0 max-w-full truncate rounded border bg-transparent py-0.5 pl-1 pr-5 text-[11px] hover:bg-hover disabled:opacity-50 ' + (needs ? 'border-warn text-primary' : 'border-transparent text-secondary')}
            disabled={locked}
            onChange={(event) => onBinding(Number(event.currentTarget.value))}
            value="0"
          >
            {choices.map((binding, index) => (
              <option key={index} title={placeChoiceShortV1(binding) === placeChoiceLabelV1(binding) ? undefined : placeChoiceLabelV1(binding)} value={index}>{placeChoiceShortV1(binding)}</option>
            ))}
          </select>
          {modelDecided ? (
            <span className="inline-flex shrink-0 items-center text-accent" data-model-decided="" title={RECORDED_SHEET_COPY.modelDecided}>
              <Sparkles aria-hidden="true" className="h-3 w-3" />
              <span className="sr-only">{RECORDED_SHEET_COPY.modelDecided}</span>
            </span>
          ) : null}
          {needs ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-warn" data-step-status="needs-decision" title={RECORDED_STEP_STATUS_COPY['needs-decision']}>
              <CircleHelp aria-hidden="true" className="h-3.5 w-3.5" />
              <span aria-hidden="true">Choose</span>
              <span className="sr-only" id={statusId}>{RECORDED_STEP_STATUS_COPY['needs-decision']}</span>
            </span>
          ) : null}
        </div>
      )}
      <button aria-label={RECORDED_SHEET_COPY.deleteStep + ': ' + step.say} className={GHOST_ICON + ' col-start-2 row-start-1'} disabled={locked} onClick={onDelete} title={locked ? RECORDED_SHEET_COPY.lockedWhileSending : RECORDED_SHEET_COPY.deleteStep + ': ' + step.say} type="button"><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
      {suggestion ? (
        <div className="col-span-2 flex flex-wrap items-center gap-1.5 rounded bg-accent-surface px-1.5 py-1 text-[11px] text-secondary">
          <Sparkles aria-hidden="true" className="h-3 w-3 shrink-0 text-accent" />
          <span className="min-w-0 flex-1">{RECORDED_CHECK_COPY.suggests + ' ' + placeChoiceLabelV1(suggestion.binding)}</span>
          <button aria-label={RECORDED_CHECK_COPY.use + ': ' + step.say} className={SMALL_BUTTON} disabled={locked} onClick={onUse} type="button">{RECORDED_CHECK_COPY.use}</button>
          <button aria-label={RECORDED_CHECK_COPY.ignore + ': ' + step.say} className={SMALL_BUTTON} onClick={onIgnore} type="button">{RECORDED_CHECK_COPY.ignore}</button>
        </div>
      ) : null}
    </li>
  );
}

const RAIL_ICONS: Readonly<Record<RecordedRailKeyV1, LucideIcon>> = { record: CircleDot, guide: Signpost, check: Sparkles, try: Images, save: Save };

const RAIL_DOT: Readonly<Record<RecordedRailStateV1, string>> = {
  done: 'border-accent bg-accent-surface text-accent',
  needs: 'border-warn bg-warn-surface text-warn',
  ready: 'border-accent text-primary',
  optional: 'border-border text-secondary',
  blocked: 'border-dashed border-border text-muted',
};

/**
 * The sheet's progress as structure: one dot per stage (Record, Guide, Check, Try on, Save), each a button that brings
 * its part of the sheet into view. The state and its numbers are the tooltip and the accessible name, never colour alone.
 */
export function RecordedStepRailV1({ rail, onGo }: { rail: readonly RecordedRailStepV1[]; onGo?: (key: RecordedRailKeyV1) => void }) {
  return (
    <ol aria-label={RECORDED_RAIL_COPY.label} className="flex items-start" data-rail="">
      {rail.map((stage, index) => {
        const Icon = RAIL_ICONS[stage.key];
        const name = stage.label + ': ' + stage.detail;
        return (
          <li className="relative flex min-w-0 flex-1 justify-center" data-rail-state={stage.state} key={stage.key}>
            {index > 0 ? <span aria-hidden="true" className={'absolute right-[calc(50%+16px)] top-3 h-px w-[calc(100%-32px)] ' + (stage.state === 'done' && rail[index - 1]?.state === 'done' ? 'bg-accent' : 'bg-border')} /> : null}
            <button
              aria-label={name}
              className="focus-ring group relative flex shrink-0 flex-col items-center gap-0.5 rounded px-1 disabled:cursor-default"
              disabled={onGo === undefined}
              onClick={() => onGo?.(stage.key)}
              title={name}
              type="button"
            >
              <span className={'relative grid h-6 w-6 place-items-center rounded-full border ' + RAIL_DOT[stage.state]}>
                <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                {stage.state === 'done' ? (
                  <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 grid h-2.5 w-2.5 place-items-center rounded-full bg-accent text-[var(--bg-panel)]"><Check className="h-2 w-2" strokeWidth={3} /></span>
                ) : stage.state === 'needs' ? (
                  <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-warn" />
                ) : null}
              </span>
              <span aria-hidden="true" className={'text-[10px] leading-3 ' + (stage.state === 'blocked' ? 'text-muted' : stage.state === 'optional' ? 'text-secondary' : 'text-primary')}>{stage.label}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** The Automation sheet: plain steps, where each goes, Guide it, Save. Nothing leaves the device unless the person clicks Send on the ask card. */
export function RecordedAutomationSheet({ contexts, documentId, initialSteps, onClose, raster = null, unrecorded = [], truncated = false }: {
  contexts: RecordedStepContextsV1;
  documentId: string;
  initialSteps: readonly RecordedStepV1[];
  /** Changes in the recording that kept nothing to repeat; listed greyed so none vanish unsaid. */
  unrecorded?: readonly RecordedUnrecordedV1[];
  /** The recording held more steps than an automation may carry; the rest were left out. */
  truncated?: boolean;
  onClose: () => void;
  /** The recorded photo before its first step, for the optional marked-up picture. */
  raster?: RecordedRasterV1 | null;
}) {
  const [steps, setSteps] = useState(initialSteps);
  // The steps as last rendered, so a model's answer can say which steps it decided.
  const stepsRef = useRef(steps);
  stepsRef.current = steps;
  // Steps a model decided that the person has not touched since; each shows a small glyph.
  const [modelDecided, setModelDecided] = useState<ReadonlySet<string>>(() => new Set());
  const touch = (stepId: string) => setModelDecided((current) => {
    if (!current.has(stepId)) return current;
    const next = new Set(current);
    next.delete(stepId);
    return next;
  });
  const onModelDecided = useCallback((update: (current: readonly RecordedStepV1[]) => RecordedStepV1[]) => {
    const before = stepsRef.current;
    const after = update(before);
    stepsRef.current = after;
    setSteps(after);
    const decided = modelDecidedStepIdsV1(before, after);
    if (decided.length > 0) setModelDecided((current) => new Set([...current, ...decided]));
  }, []);
  const [steerText, setSteerText] = useState('');
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const [name, setName] = useState<string>(RECORDED_SHEET_COPY.defaultName);
  const [plainMessage, setPlainMessage] = useState<string | null>(null);
  // A "saved" line holds only while the draft is still the one saved; any change after it clears the line.
  const [savedLine, setSavedLine] = useState<{ text: string; draft: unknown } | null>(null);
  // The draft as last saved (to the app or a file); closing with anything else asks first.
  const [savedDraft, setSavedDraft] = useState<unknown>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const [checking, setChecking] = useState(false);
  const [suggestions, setSuggestions] = useState<readonly RecordedCheckSuggestionV1[]>([]);
  const dropSuggestion = (stepId: string) => setSuggestions((current) => current.filter((entry) => entry.stepId !== stepId));
  const [identity] = useState(() => ({ id: recordedAutomationIdV1(Date.now(), Math.random()), createdAt: new Date().toISOString() }));
  const [keptRules, setKeptRules] = useState<readonly RecordedKeptModelRuleV1[]>([]);
  const [askingSteer, setAskingSteer] = useState(false);
  // Every press of Send, logged at the press and updated with its outcome, so a card that unmounts and comes back still says what happened.
  const [sendLog, setSendLog] = useState<readonly RecordedSendLogEntryV1[]>([]);
  const nextSendId = useRef(0);
  const [sendingCount, setSendingCount] = useState(0);
  const sending = sendingCount > 0;
  const logSend = useCallback((kind: RecordedAskSendKindV1) => (snapshot: RecordedAskSendSnapshotV1) => {
    nextSendId.current += 1;
    const id = nextSendId.current;
    setSendLog((current) => [...current, { ...snapshot, id, kind, pressedAt: new Date().toISOString(), status: 'sending' }]);
    return (status: RecordedSendLogStatusV1) => setSendLog((current) => current.map((entry) => (entry.id === id ? { ...entry, status } : entry)));
  }, []);
  const onSendingChange = useCallback((on: boolean) => setSendingCount((count) => Math.max(0, count + (on ? 1 : -1))), []);
  const steer = useMemo(() => withKeptModelRulesV1(recordedSteerViewV1(steerText, steps, removed), keptRules), [steerText, steps, removed, keptRules]);
  const undecided = needsDecisionCountV1(steps);
  const latestCompile = latestSendOfKindV1(sendLog, 'compile');
  // One ask card: shown while a step needs deciding, once check is opened, or once a decide/check send was pressed, and
  // kept mounted across decide → check so its result line and Sent note stay.
  const asking = steps.length > 0 && (undecided > 0 || checking || latestCompile !== null);
  const held = useMemo(() => new Set(heldBoxStepIdsV1(steps, steer.constraints)), [steps, steer.constraints]);
  const ignoredRules = useMemo(() => ignoredSteerRulesV1(steps, steer.constraints), [steps, steer.constraints]);
  const idle = useMemo(() => recordedIgnoredChipKeysV1(steer.chips, ignoredRules), [steer.chips, ignoredRules]);
  const idleKept = useMemo(() => recordedIgnoredKeptRulesV1(steer.kept, ignoredRules), [steer.kept, ignoredRules]);
  const draft = useMemo(
    () => recordedAutomationFromDraftV1({ ...identity, name, steerText, constraints: steer.constraints, steps, removed }),
    [identity, name, steerText, steer.constraints, steps, removed],
  );
  const automation = () => draft;
  const setMessage = (text: string) => { setSavedLine(null); setPlainMessage(text); };
  const setSavedMessage = (text: string, saved: unknown) => { setPlainMessage(null); setSavedLine({ text, draft: saved }); };
  const message = savedLine ? (savedLine.draft === draft ? savedLine.text : null) : plainMessage;

  const save = () => {
    const current = automation();
    const result = saveRecordedAutomation(current);
    const text = RECORDED_STORAGE_COPY[result.status === 'stale' ? 'uncertain' : result.status];
    if (result.status === 'saved') {
      setSavedDraft(current);
      setSavedMessage(text + ' ' + RECORDED_SHEET_COPY.savedWhere, current);
    } else {
      setMessage(text);
    }
  };
  const saveToFile = () => {
    const current = automation();
    const text = recordedAutomationFileTextV1(current);
    if (text === null) {
      setMessage(RECORDED_SHEET_COPY.fileRefused);
      return;
    }
    void saveFile(text, recordedAutomationFileNameV1(current.name)).then((outcome) => {
      if (outcome === 'written') {
        setSavedDraft(current);
        setSavedMessage(RECORDED_SHEET_COPY.fileSaved, current);
      } else {
        setMessage(outcome === 'cancelled' ? RECORDED_SHEET_COPY.fileCancelled : RECORDED_SHEET_COPY.fileDownloaded);
      }
    });
  };

  const unsaved = steps.length > 0 && savedDraft !== draft;
  const requestClose = () => {
    if (unsaved) setConfirmingClose(true);
    else onClose();
  };
  const blockedReason = recordedSaveBlockedReasonV1(steps.filter((step) => held.has(step.id)));
  const blockedTitle = blockedReason ?? undefined;

  const footer = confirmingClose ? (
    <>
      <p className="mr-auto self-center text-[12px] text-primary" role="alert">{RECORDED_SHEET_COPY.discardQuestion}</p>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setConfirmingClose(false)} type="button">{RECORDED_SHEET_COPY.keepEditing}</button>
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={onClose} type="button">{RECORDED_SHEET_COPY.discard}</button>
    </>
  ) : (
    <>
      {blockedReason ? (
        <div className="mr-auto flex min-w-0 items-center gap-1 self-center text-[11px] text-secondary">
          <Ban aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-danger" />
          <p aria-hidden="true" title={blockedReason}>{recordedSaveBlockedShortV1(steps.filter((step) => held.has(step.id)))}</p>
          <p className="sr-only" data-testid="recorded-save-reason">{blockedReason}</p>
        </div>
      ) : null}
      {!blockedReason && message ? <p className="mr-auto self-center text-[11px] text-secondary" role="status">{message}</p> : null}
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={requestClose} type="button">{RECORDED_SHEET_COPY.close}</button>
      <button className={DIALOG_CANCEL_BUTTON_CLASS + ' whitespace-nowrap'} disabled={steps.length === 0 || held.size > 0} onClick={saveToFile} title={blockedTitle} type="button">{RECORDED_SHEET_COPY.saveToFile}</button>
      <button className={DIALOG_SUBMIT_BUTTON_CLASS + ' whitespace-nowrap'} disabled={steps.length === 0 || held.size > 0} onClick={save} title={blockedTitle} type="button">{RECORDED_SHEET_COPY.save}</button>
    </>
  );

  const rail = recordedSheetRailV1({
    steps: steps.length,
    undecided,
    held: held.size,
    rules: steer.chips.length + steer.kept.length,
    notUnderstood: steer.unmapped.length,
    checkSent: lastSentOfKindV1(sendLog, 'compile') !== null,
    saved: savedDraft === draft,
  });
  const sectionIds = { record: useId(), guide: useId(), check: useId(), try: useId(), save: useId() } as const;
  const goTo = (key: RecordedRailKeyV1) => {
    const section = document.getElementById(sectionIds[key]);
    if (!section) return;
    section.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    section.querySelector<HTMLElement>('textarea, input, select, button:not([disabled])')?.focus({ preventScroll: true });
  };
  const ruleCount = steer.chips.length + steer.kept.length + steer.unmapped.length + (steer.removedChips?.length ?? 0);

  return (
    <Dialog
      description={RECORDED_SHEET_COPY.description}
      descriptionClassName="sr-only"
      footer={footer}
      onOpenChange={(open) => { if (!open) requestClose(); }}
      open
      surfaceWidthClass="w-[min(520px,calc(100vw-24px))]"
      title={RECORDED_SHEET_COPY.title}
    >
      <div className="space-y-4">
        <div className="space-y-3">
          <label className="flex items-center gap-1.5 rounded border border-transparent px-1 hover:border-border focus-within:border-border" id={sectionIds.save}>
            <Pencil aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="sr-only">{RECORDED_SHEET_COPY.nameLabel}</span>
            <input aria-label={RECORDED_SHEET_COPY.nameLabel} className="focus-ring min-w-0 flex-1 bg-transparent py-1 text-[13px] font-medium text-primary outline-none" maxLength={RECORDED_AUTOMATION_LIMITS.maxNameChars} onChange={(event) => setName(event.currentTarget.value)} value={name} />
          </label>
          <RecordedStepRailV1 onGo={goTo} rail={rail} />
        </div>
        {truncated ? <p className="flex items-center gap-1 text-[11px] text-secondary" data-truncated="" title={RECORDED_SHEET_COPY.truncated}><ListX aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /><span aria-hidden="true">{RECORDED_SHEET_SHORT_COPY.truncated}</span><span className="sr-only">{RECORDED_SHEET_COPY.truncated}</span></p> : null}
        <section aria-label={RECORDED_SHEET_SHORT_COPY.steps} className="space-y-1" id={sectionIds.record}>
          <h3 className={SECTION_LABEL}>{RECORDED_SHEET_SHORT_COPY.steps + (steps.length > 0 ? ' · ' + steps.length.toString() : '')}</h3>
          {steps.length === 0 ? (
            <div className="flex flex-col items-center gap-1 py-3 text-secondary">
              <ListX aria-hidden="true" className="h-6 w-6" data-empty-steps="" />
              <p className="text-[12px]">{initialSteps.length === 0 ? RECORDED_SHEET_COPY.noneRepeatable : RECORDED_SHEET_COPY.noSteps}</p>
            </div>
          ) : null}
          {steps.length > 0 || unrecorded.length > 0 ? (
            <ol className="divide-y divide-border overflow-hidden rounded border border-border">
              {recordedSheetRowsV1(steps, unrecorded).map((row) => {
                if (row.kind === 'unrecorded') return <UnrecordedRow entry={row.entry} key={'unrecorded-' + row.entry.historyIndex.toString()} />;
                const step = row.step;
                return (
                  <StepRow
                    held={held.has(step.id)}
                    key={step.id}
                    modelDecided={modelDecided.has(step.id)}
                    onBinding={(index) => {
                      const choice = stepBindingChoicesV1(step)[index];
                      touch(step.id);
                      if (choice) setSteps((current) => withStepBindingV1(current, step.id, choice));
                    }}
                    onDelete={() => { touch(step.id); dropSuggestion(step.id); setSteps((current) => withoutStepV1(current, step.id)); }}
                    onIgnore={() => dropSuggestion(step.id)}
                    onUse={() => {
                      const chosen = suggestions.find((entry) => entry.stepId === step.id);
                      touch(step.id);
                      dropSuggestion(step.id);
                      if (chosen) setSteps((current) => withStepBindingV1(current, step.id, chosen.binding));
                    }}
                    locked={sending}
                    step={step}
                    suggestion={suggestions.find((entry) => entry.stepId === step.id) ?? null}
                  />
                );
              })}
            </ol>
          ) : null}
        </section>
        <section className="space-y-1.5" id={sectionIds.guide}>
          <label className="relative block space-y-1">
            <span className="sr-only">{RECORDED_SHEET_COPY.guideLabel}</span>
            <Signpost aria-hidden="true" className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-muted" />
            <textarea
              className={FIELD + ' resize-none pl-7 disabled:opacity-50'}
              disabled={sending}
              maxLength={RECORDED_AUTOMATION_LIMITS.maxSteerChars}
              onChange={(event) => setSteerText(event.currentTarget.value)}
              placeholder={RECORDED_SHEET_COPY.guidePlaceholder}
              rows={steerText.length > 60 ? 2 : 1}
              value={steerText}
            />
            {sending ? <span className="flex items-center gap-1 text-[11px] text-secondary" title={RECORDED_SHEET_COPY.lockedWhileSending}><Lock aria-hidden="true" className="h-3 w-3" /><span aria-hidden="true">{RECORDED_SHEET_SHORT_COPY.locked}</span><span className="sr-only">{RECORDED_SHEET_COPY.lockedWhileSending}</span></span> : null}
          </label>
          {ruleCount > 0 || (steer.unmapped.length > 0 && !askingSteer) ? (
            <ul aria-label={RECORDED_SHEET_COPY.guideLabel} className="flex flex-wrap items-center gap-1">
              {steer.chips.map((chip) => (
                <li
                  className={CHIP + ' ' + (idle.has(chip.key) ? 'border-dashed border-border text-secondary' : 'border-accent-muted bg-accent-surface text-primary')}
                  key={chip.key}
                >
                  {idle.has(chip.key) ? null : <Check aria-hidden="true" className="h-3 w-3 shrink-0 text-accent" />}
                  <span>{idle.has(chip.key) ? chip.label + ' · ' + RECORDED_SHEET_COPY.nothingToApply : chip.label}</span>
                  <button
                    aria-label={RECORDED_SHEET_COPY.removeRule + ': ' + chip.label}
                    className="focus-ring rounded-full text-muted hover:text-primary"
                    disabled={sending}
                    onClick={() => setRemoved((current) => new Set([...current, chip.key]))}
                    title={RECORDED_SHEET_COPY.removeRule}
                    type="button"
                  ><X aria-hidden="true" className="h-3 w-3" /></button>
                </li>
              ))}
              {(steer.removedChips ?? []).map((chip) => (
                <li className={CHIP + ' border-border text-secondary'} key={'removed-' + chip.key}>
                  <s aria-label={RECORDED_SHEET_COPY.removedRule + ': ' + chip.label}>{chip.label}</s>
                  <button
                    aria-label={RECORDED_SHEET_COPY.undoRemove + ': ' + chip.label}
                    className="focus-ring inline-flex items-center gap-0.5 rounded-full text-secondary hover:text-primary"
                    disabled={sending}
                    onClick={() => setRemoved((current) => new Set([...current].filter((key) => key !== chip.key)))}
                    type="button"
                  ><Undo2 aria-hidden="true" className="h-3 w-3" />{RECORDED_SHEET_COPY.undoRemove}</button>
                </li>
              ))}
              {steer.kept.map((rule) => (
                <li
                  className={CHIP + ' ' + (idleKept.has(rule.phrase) ? 'border-dashed border-border text-secondary' : 'border-accent-muted bg-accent-surface text-primary')}
                  key={'model-' + rule.phrase}
                >
                  {idleKept.has(rule.phrase) ? null : <Sparkles aria-hidden="true" className="h-3 w-3 shrink-0 text-accent" />}
                  <span>{idleKept.has(rule.phrase) ? rule.label + ' · ' + RECORDED_SHEET_COPY.nothingToApply : rule.label}</span>
                  <button
                    aria-label={RECORDED_SHEET_COPY.removeRule + ': ' + rule.label}
                    className="focus-ring rounded-full text-muted hover:text-primary"
                    disabled={sending}
                    onClick={() => setKeptRules((current) => current.filter((entry) => entry !== rule))}
                    title={RECORDED_SHEET_COPY.removeRule}
                    type="button"
                  ><X aria-hidden="true" className="h-3 w-3" /></button>
                </li>
              ))}
              {steer.unmapped.map((text, index) => (
                <li className={CHIP + ' border-dashed border-warn text-secondary'} key={'unmapped-' + index.toString()}>
                  {'“' + text + '” · ' + RECORDED_SHEET_COPY.notUnderstood}
                </li>
              ))}
              {steer.unmapped.length > 0 && !askingSteer ? (
                <li>
                  <button className={QUIET_ACTION} onClick={() => setAskingSteer(true)} title={RECORDED_STEER_ASK_COPY.open} type="button">
                    <AskMark size={14} />
                    <span aria-hidden="true">{RECORDED_SHEET_SHORT_COPY.askModel}</span>
                    <span className="sr-only">{RECORDED_STEER_ASK_COPY.open}</span>
                  </button>
                </li>
              ) : null}
            </ul>
          ) : null}
          {steer.unmapped.length > 0 && askingSteer ? (
            <RecordedSteerAskCard
              automation={draft}
              documentId={documentId}
              onKeep={(rule) => setKeptRules((current) => [...current.filter((entry) => entry.phrase !== rule.phrase), rule])}
              onSendingChange={onSendingChange}
              onSend={logSend('steer')}
              latest={latestSendOfKindV1(sendLog, 'steer')}
              phrases={steer.unmapped}
              sent={lastSentOfKindV1(sendLog, 'steer')}
            />
          ) : null}
        </section>
        {steps.length > 0 ? (
          <section className="space-y-1.5" id={sectionIds.check}>
            {!asking ? (
              <div className="flex items-center">
                <button className={QUIET_ACTION} onClick={() => setChecking(true)} title={RECORDED_CHECK_COPY.open} type="button">
                  <AskMark size={14} />
                  <span aria-hidden="true">{RECORDED_SHEET_SHORT_COPY.checkWithModel}</span>
                  <span className="sr-only">{RECORDED_CHECK_COPY.open}</span>
                </button>
              </div>
            ) : (
              <RecordedAskModelCard
                automation={draft}
                contexts={contexts}
                documentId={documentId}
                mode={undecided > 0 ? 'decide' : 'check'}
                onDecided={onModelDecided}
                onSendingChange={onSendingChange}
                onSend={logSend('compile')}
                latest={latestCompile}
                onSuggested={setSuggestions}
                raster={raster}
                sent={lastSentOfKindV1(sendLog, 'compile')}
              />
            )}
          </section>
        ) : null}
        {steps.length > 0 ? <section id={sectionIds.try}><Suspense fallback={null}><RecordedTryOnPhotos automation={draft} /></Suspense></section> : null}
      </div>
    </Dialog>
  );
}
