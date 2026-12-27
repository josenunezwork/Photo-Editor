import { Ban, Check, CircleDot, CircleHelp, Crop, Focus, Images, Lock, MapPin, Save, ScanSearch, Signpost, TriangleAlert, Undo2, X, type LucideIcon } from 'lucide-react';
import { requestProjectRunAutomation } from '@/ui/projects/projectMethodsRequest';
import { ListX } from '@/ui/icons/moreIcons';
import { Sparkles, Trash2 } from '@/ui/icons/startupIcons';
import { Pencil } from '@/ui/icons/toolIcons';
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import {
  RECORDED_STEP_STATUS_COPY,
  RECORDED_STORAGE_COPY,
} from '@/lib/automation/recorded/recordedAutomationCopy';
import { RECORDED_RUN_FROM_SAVE_COPY } from '@/lib/automation/recorded/recordedAutomationCopy';
import { saveRecordedAutomation } from '@/lib/automation/recorded/recordedAutomationStorage';
import { RECORDED_AUTOMATION_LIMITS, type RecordedConstraintV1, type RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { recordedAutomationFileTextV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { OPEN_SETTINGS_EVENT } from '@/ui/dialogs/accounts/settingsEntry';
import { Dialog } from '@/ui/primitives';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { motionStill } from '@/ui/primitives/motion';
import { AskMark } from '@/ui/primitives/AskMark';
import { Select } from '@/ui/primitives/Select';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { StepRailV1 } from '@/ui/projects/recorded-lazy/ProjectRunAutomationPicker';

import type { RecordedRasterV1 } from '@/lib/automation/recorded/recordedAnnotatedImage';
import { TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';
import { BUTTON_CHIP } from '@/ui/primitives/buttonStyles';

import { RecordedAskModelCard } from './RecordedAskModelCard';
import { RecordedAskSetUpContextV1, RecordedSteerAskCard } from './RecordedSteerAskCard';
import { heldBoxStepIdsV1, ignoredSteerRulesV1 } from './recordedHeldBox';

import {
  RECORDED_CHECK_COPY,
  RECORDED_RAIL_COPY,
  RECORDED_SHEET_COPY,
  RECORDED_SHEET_SHORT_COPY,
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
  type RecordedRailStepV1,
  stepBindingChoicesV1,
  withStepBindingV1,
  withoutStepV1,
  type RecordedCheckSuggestionV1,
  RECORDED_ASK_ONE_OPEN_V1,
  recordedDecidedWithinGuideV1,
  recordedGuideConflictV1,
  recordedSentUnmappedPhrasesV1,
  recordedUnmappedChipV1,
  recordedCheckViewV1,
} from './recordedSheetModel';
import { RECORDED_STEER_ASK_COPY } from './recordedSheetModel';

const RECORDED_STEER_SEND_LABEL = RECORDED_STEER_ASK_COPY.sendLabel;

/**
 * The scrim behind the sheet: light, so the edited photo stays readable behind it (a whitened backdrop under the
 * default dark scrim read as a broken edit). Focus trapping and Escape are the Dialog's own and do not change.
 */
export const RECORDED_SHEET_OVERLAY_CLASS_V1 = '!bg-black/15';

// The try loads the compiler and pixel code only when the sheet shows it.
const RecordedTryOnPhotos = retryableSurface(
  async () => ({ default: (await import('./RecordedTryOnPhotos')).RecordedTryOnPhotos }),
  'Try on Photos',
  'inline',
);

const SMALL_BUTTON = 'btn btn-quiet focus-ring mo-press min-h-7 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover';
/** A quiet icon-only button: no frame until hovered or focused. */
const GHOST_ICON = 'btn btn-ghost focus-ring mo-press inline-grid h-7 w-7 shrink-0 place-items-center rounded text-muted hover:bg-button-fill hover:text-primary';
/** A quiet text-and-icon action, used to open an optional model ask. */
const QUIET_ACTION = BUTTON_CHIP;
const FIELD = TEXT_AREA_CLASS.panel;
const CHIP = 'flex h-6 items-center gap-1 rounded-full px-2.5 text-[12px]';
const SECTION_LABEL = 'text-[11px] font-semibold uppercase tracking-wide text-muted';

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
function placeGlyphV1(binding: RecordedStepV1['binding'], kind: RecordedStepV1['kind']): readonly [PlaceGlyphV1, LucideIcon] {
  if (kind === 'crop' || kind === 'canvas') return ['frame', Crop];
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

function StepRow({ step, onBinding, onDelete, suggestion = null, conflict = null, onUse, onIgnore, locked = false, modelDecided = false, held = false }: {
  step: RecordedStepV1;
  /** The guide words the suggestion goes against; it is then marked and never the default. */
  conflict?: string | null;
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
            const [glyph, Icon] = placeGlyphV1(first, step.kind);
            return <Icon aria-hidden="true" className={'h-3.5 w-3.5 shrink-0 ' + (needs ? 'text-warn' : 'text-muted')} data-place-glyph={glyph} />;
          })()}
          <Select
            className={'h-6 min-w-0 max-w-full px-1.5 text-[11px] [&>span]:truncate [&>svg]:shrink-0 ' + (needs ? 'ring-1 ring-inset ring-warn text-primary' : 'text-secondary')}
            describedBy={needs ? statusId : undefined}
            disabled={locked}
            label={'Where: ' + step.say}
            onChange={(next) => onBinding(Number(next))}
            options={choices.map((binding, index) => ({
              label: placeChoiceShortV1(binding, step),
              title: placeChoiceShortV1(binding, step) === placeChoiceLabelV1(binding) ? undefined : placeChoiceLabelV1(binding),
              value: index.toString(),
            }))}
            value="0"
          />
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
        <div className={'col-span-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded px-1.5 py-1 text-[11px] text-secondary ' + (conflict ? 'bg-warn-surface' : 'bg-accent-surface')} data-suggestion={conflict ? 'against-guide' : 'offered'}>
          <Sparkles aria-hidden="true" className="h-3 w-3 shrink-0 text-accent" />
          <span className="min-w-0 flex-1" title={RECORDED_CHECK_COPY.suggests + ' ' + placeChoiceLabelV1(suggestion.binding)}>
            <span aria-hidden="true">{RECORDED_CHECK_COPY.suggestsShort + ' ' + placeChoiceShortV1(suggestion.binding)}</span>
            <span className="sr-only">{RECORDED_CHECK_COPY.suggests + ' ' + placeChoiceLabelV1(suggestion.binding)}</span>
            {suggestion.say ? <span className="text-muted" data-suggestion-say="">{' · “' + suggestion.say + '”'}</span> : null}
          </span>
          {/* Ignore comes first when the place goes against the guide, so the safe answer is the first one reached. */}
          {conflict ? <button aria-label={RECORDED_CHECK_COPY.ignore + ': ' + step.say} className={SMALL_BUTTON} onClick={onIgnore} type="button">{RECORDED_CHECK_COPY.ignore}</button> : null}
          <button aria-label={RECORDED_CHECK_COPY.use + ': ' + step.say} className={SMALL_BUTTON} disabled={locked} onClick={onUse} type="button">{RECORDED_CHECK_COPY.use}</button>
          {conflict ? null : <button aria-label={RECORDED_CHECK_COPY.ignore + ': ' + step.say} className={SMALL_BUTTON} onClick={onIgnore} type="button">{RECORDED_CHECK_COPY.ignore}</button>}
          {conflict ? (
            <p className="flex w-full items-center gap-1 text-warn" data-against-guide="" title={'“' + conflict + '”'}>
              <TriangleAlert aria-hidden="true" className="h-3 w-3 shrink-0" />
              <span>{RECORDED_CHECK_COPY.againstGuide}</span>
              <span className="sr-only">{': “' + conflict + '”'}</span>
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

const RAIL_ICONS: Readonly<Record<RecordedRailKeyV1, LucideIcon>> = { record: CircleDot, guide: Signpost, check: Sparkles, try: Images, save: Save };

/**
 * The sheet's progress as structure: one dot per stage (Record, Guide, Check, Try on, Save), each a button that brings
 * its part of the sheet into view. Drawn by the shared StepRailV1, which the project run uses too.
 */
export function RecordedStepRailV1({ rail, onGo }: { rail: readonly RecordedRailStepV1[]; onGo?: (key: RecordedRailKeyV1) => void }) {
  return <StepRailV1 icons={RAIL_ICONS} label={RECORDED_RAIL_COPY.label} onGo={onGo} stages={rail} />;
}

/** The Automation sheet: plain steps, where each goes, Guide it, Save. Nothing leaves the device unless the person clicks Send on the ask card. */
export function RecordedAutomationSheet({ contexts, documentId, initialSteps, notice = null, onClose, raster = null, unrecorded = [], truncated = false }: {
  contexts: RecordedStepContextsV1;
  documentId: string;
  initialSteps: readonly RecordedStepV1[];
  /** Changes in the recording that kept nothing to repeat; listed greyed so none vanish unsaid. */
  unrecorded?: readonly RecordedUnrecordedV1[];
  /** The recording held more steps than an automation may carry; the rest were left out. */
  truncated?: boolean;
  /** Why the recording ended, when the person did not press Stop. */
  notice?: string | null;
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
  // The guide as last rendered, so a model's answer is read against what the person sees.
  const guideRef = useRef<{ text: string; constraints: readonly RecordedConstraintV1[] }>({ text: '', constraints: [] });
  const [suggestions, setSuggestions] = useState<readonly RecordedCheckSuggestionV1[]>([]);
  const onModelDecided = useCallback((update: (current: readonly RecordedStepV1[]) => RecordedStepV1[]): Readonly<{ decided: number; heldBack: number }> => {
    const before = stepsRef.current;
    // A place that goes against the guide is never applied: that step stays to decide, the place comes back marked.
    const { steps: after, withheld } = recordedDecidedWithinGuideV1(before, update(before), guideRef.current.text, guideRef.current.constraints);
    stepsRef.current = after;
    setSteps(after);
    const decided = modelDecidedStepIdsV1(before, after);
    if (decided.length > 0) setModelDecided((current) => new Set([...current, ...decided]));
    // A step now decided drops any mark left from an earlier answer; a withheld place replaces the old one.
    const ids = new Set([...decided, ...withheld.map((entry) => entry.stepId)]);
    if (ids.size > 0) setSuggestions((current) => [...current.filter((entry) => !ids.has(entry.stepId)), ...withheld]);
    // The card says how many steps the model decided (only those applied) and how many wait, held back.
    return { decided: decided.length, heldBack: withheld.length };
  }, []);
  const [steerText, setSteerText] = useState('');
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const [name, setName] = useState<string>(RECORDED_SHEET_COPY.defaultName);
  const [plainMessage, setPlainMessage] = useState<string | null>(null);
  // A "saved" line holds only while the draft is still the one saved; any change after it clears the line.
  const [savedLine, setSavedLine] = useState<{ text: string; draft: unknown; where?: string } | null>(null);
  // The draft as last saved (to the app or a file); closing with anything else asks first.
  const [savedDraft, setSavedDraft] = useState<unknown>(null);
  // The draft as last saved to the app's own list (not a file): the one "Run on this project" can choose.
  const [appSavedDraft, setAppSavedDraft] = useState<ReturnType<typeof automation> | null>(null);
  const [confirmingClose, setConfirmingClose] = useState(false);
  // The one "Ask a model" action: opens the guide card (for Not understood phrases) and the places card together.
  const [askOpen, setAskOpen] = useState(false);
  // Remounts the ask cards so they list the models again (after "Set up a model…" and a trip to Accounts).
  const [probe, setProbe] = useState(0);
  // idle → armed (Set up a model…, Settings… or Cmd+,) → away (focus went outside the sheet, e.g. into Accounts) →
  // focus back in the sheet lists the models again. Focus moving inside the sheet while armed changes nothing.
  const setUp = useRef<'idle' | 'armed' | 'away'>('idle');
  const sheetRoot = useRef<HTMLDivElement | null>(null);
  const onSetUp = useCallback(() => { setUp.current = 'armed'; }, []);
  useEffect(() => {
    const arm = () => { if (setUp.current === 'idle') setUp.current = 'armed'; };
    const key = (event: KeyboardEvent) => { if (event.key === ',' && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) arm(); };
    const focusIn = (event: FocusEvent) => {
      const root = sheetRoot.current;
      if (setUp.current !== 'armed' || !root || !(event.target instanceof Node)) return;
      const target = event.target;
      // "Away" means focus went to a different surface (Accounts, Settings). It is not away when focus lands inside the sheet,
      // on an ancestor of it (the dialog wrapper that Radix refocuses), on the body, or in a Select popup opened from the sheet.
      if (root.contains(target) || target.contains(root) || target === document.body) return;
      if (target instanceof Element && target.closest('[data-radix-popper-content-wrapper], [role="listbox"]')) return;
      setUp.current = 'away';
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, arm);
    window.addEventListener('keydown', key);
    document.addEventListener('focusin', focusIn);
    return () => {
      window.removeEventListener(OPEN_SETTINGS_EVENT, arm);
      window.removeEventListener('keydown', key);
      document.removeEventListener('focusin', focusIn);
    };
  }, []);
  const reprobeAfterSetUp = () => {
    if (setUp.current !== 'away') return;
    setUp.current = 'idle';
    setProbe((value) => value + 1);
  };
  const dropSuggestion = (stepId: string) => setSuggestions((current) => current.filter((entry) => entry.stepId !== stepId));
  const [identity] = useState(() => ({ id: recordedAutomationIdV1(Date.now(), Math.random()), createdAt: new Date().toISOString() }));
  const [keptRules, setKeptRules] = useState<readonly RecordedKeptModelRuleV1[]>([]);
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
  // The guard reads the guide exactly as the person sees it: removing a rule chip never drops the other words' guard
  // (fails closed; holding back costs one click).
  const guideText = steerText;
  guideRef.current = { text: guideText, constraints: steer.constraints };
  const sentPhrases = useMemo(() => recordedSentUnmappedPhrasesV1(sendLog, steer.unmapped), [sendLog, steer.unmapped]);
  const undecided = needsDecisionCountV1(steps);
  const latestCompile = latestSendOfKindV1(sendLog, 'compile');
  const latestSteer = latestSendOfKindV1(sendLog, 'steer');
  // The places card: shown while a step needs deciding, once "Ask a model" is pressed, or once a decide/check send was
  // pressed, and kept mounted across decide → check so its result line and Sent note stay.
  const asking = steps.length > 0 && (undecided > 0 || askOpen || latestCompile !== null);
  // The guide card: once "Ask a model" is pressed (or a steering send was), while any phrase is Not understood.
  const askingSteer = steer.unmapped.length > 0 && (askOpen || latestSteer !== null);
  // One button opens whatever ask is not open yet; it goes once everything it would open is shown.
  const canOpenAsk = !askOpen && ((steps.length > 0 && !asking) || (steer.unmapped.length > 0 && !askingSteer));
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
  const setSavedMessage = (text: string, saved: unknown, where?: string) => { setPlainMessage(null); setSavedLine({ text, draft: saved, where }); };
  const message = savedLine ? (savedLine.draft === draft ? savedLine.text : null) : plainMessage;

  const save = () => {
    const current = automation();
    const result = saveRecordedAutomation(current);
    const text = RECORDED_STORAGE_COPY[result.status === 'stale' ? 'uncertain' : result.status];
    if (result.status === 'saved') {
      setSavedDraft(current);
      setAppSavedDraft(current);
      setSavedMessage(text, current, RECORDED_SHEET_COPY.savedWhere);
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
  // "Run on this project": only for a recording that started from a project photo, and only once this very draft is saved
  // in the app (a file save leaves nothing in the picker's list).
  // The project modules load only once the draft is saved, so they stay off the sheet's own load path.
  const [linkedProjectId, setLinkedProjectId] = useState<string | null>(null);
  const appSaved = appSavedDraft !== null && appSavedDraft === draft;
  useEffect(() => {
    if (!appSaved) return;
    let live = true;
    void Promise.all([import('@/ui/projects/projectDocumentLinkage'), import('@/state/libraryStore')]).then(([linkage, library]) => {
      const link = linkage.getProjectDocumentLink(documentId);
      const found = link && library.useLibraryStore.getState().projects.some((entry) => entry.id === link.projectId && entry.deletedAt === undefined);
      if (live) setLinkedProjectId(found && link ? link.projectId : null);
    }).catch(() => { if (live) setLinkedProjectId(null); });
    return () => { live = false; };
  }, [appSaved, documentId]);
  // Why no project could run this draft, said beside Save while the step in the way can still be changed. In Try on's
  // chunk, which the sheet loads anyway.
  const [runCheck, setRunCheck] = useState<Readonly<{ refusalOf: typeof import('@/lib/automation/recorded/recordedRunRefusal').recordedRunRefusalV1 }> | null>(null);
  useEffect(() => {
    let live = true;
    void import('@/lib/automation/recorded/recordedRunRefusal').then((run) => { if (live) setRunCheck({ refusalOf: run.recordedRunRefusalV1 }); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const runRefused = useMemo(() => {
    const refusal = steps.length > 0 ? runCheck?.refusalOf(draft) : null;
    return refusal ? RECORDED_SHEET_COPY.cannotRunOnProject + refusal.sentence
      + (refusal.blocker !== 'resizes-canvas' && refusal.step && steps.length > 1 ? RECORDED_SHEET_COPY.deleteToRun : '') : null;
  }, [draft, runCheck, steps.length]);
  const canRun = linkedProjectId !== null && appSaved && runCheck !== null && runRefused === null;
  const runFromSave = () => {
    if (linkedProjectId === null || !canRun) return;
    const automationId = (draft as { id: string }).id;
    onClose();
    void import('@/lib/shell/projectHub').then((hub) => {
      hub.openProjectHub({ section: 'projects', projectId: linkedProjectId, onApplied: () => requestProjectRunAutomation(linkedProjectId, automationId) });
    });
  };
  // The question takes focus on its safe answer, and a second Escape gives that answer too.
  const keepEditing = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { if (confirmingClose) keepEditing.current?.focus(); }, [confirmingClose]);
  const requestClose = () => {
    if (unsaved) setConfirmingClose((asking) => !asking);
    else onClose();
  };
  const blockedReason = recordedSaveBlockedReasonV1(steps.filter((step) => held.has(step.id)));
  const blockedTitle = blockedReason ?? undefined;

  const footer = confirmingClose ? (
    <>
      <p className="mr-auto self-center text-[12px] text-primary" role="alert">{RECORDED_SHEET_COPY.discardQuestion}</p>
      <button className={DIALOG_CANCEL_BUTTON_CLASS + ' whitespace-nowrap'} onClick={() => setConfirmingClose(false)} ref={keepEditing} type="button">{RECORDED_SHEET_COPY.keepEditing}</button>
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={onClose} type="button">{RECORDED_SHEET_COPY.discard}</button>
    </>
  ) : (
    <div className="flex w-full flex-col gap-2">
      {!blockedReason && (message || runRefused) ? <p className="text-[11px] text-secondary" role="status">
        {message ? <span className="block text-primary">{message}</span> : null}
        {/* Where to run it later; beside "Run on this project" that would only repeat the button. */}
        {runRefused !== null ? <span className="block" data-recorded-run-refused="">{runRefused}</span>
          : savedLine?.where && !canRun ? <span className="block">{savedLine.where}</span> : null}
      </p> : null}
      <div className="flex items-center justify-end gap-2">
        {blockedReason ? (
          <div className="mr-auto flex min-w-0 items-center gap-1 self-center text-[11px] text-secondary">
            <Ban aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-danger" />
            <p aria-hidden="true" title={blockedReason}>{recordedSaveBlockedShortV1(steps.filter((step) => held.has(step.id)))}</p>
            <p className="sr-only" data-testid="recorded-save-reason">{blockedReason}</p>
          </div>
        ) : null}
        <button className={DIALOG_CANCEL_BUTTON_CLASS + ' whitespace-nowrap'} disabled={steps.length === 0 || held.size > 0} onClick={saveToFile} title={blockedTitle} type="button">{RECORDED_SHEET_COPY.saveToFile}</button>
        {/* One primary: Save until this draft is saved, then running it. Editing the draft brings Save back. */}
        {canRun ? (
          <button className={DIALOG_SUBMIT_BUTTON_CLASS + ' whitespace-nowrap'} data-recorded-run-on-project="" onClick={runFromSave} title={RECORDED_RUN_FROM_SAVE_COPY.hint} type="button">{RECORDED_RUN_FROM_SAVE_COPY.action}</button>
        ) : (
          <button className={DIALOG_SUBMIT_BUTTON_CLASS + ' whitespace-nowrap'} disabled={steps.length === 0 || held.size > 0} onClick={save} title={blockedTitle} type="button">{RECORDED_SHEET_COPY.save}</button>
        )}
      </div>
    </div>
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
  // The cards remounted under the button that had focus: put focus back on the ask section, never on the page.
  useEffect(() => {
    if (probe === 0) return;
    const root = sheetRoot.current;
    const active = document.activeElement;
    if (root && active && root.contains(active)) return;
    document.getElementById(sectionIds.check)?.querySelector<HTMLElement>('select, button:not([disabled]), h3')?.focus({ preventScroll: true });
  }, [probe, sectionIds.check]);
  const goTo = (key: RecordedRailKeyV1) => {
    const section = document.getElementById(sectionIds[key]);
    if (!section) return;
    section.scrollIntoView?.({ block: 'nearest', behavior: motionStill() ? 'auto' : 'smooth' });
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
      overlayClassName={RECORDED_SHEET_OVERLAY_CLASS_V1}
      surfaceWidthClass="w-[min(520px,calc(100vw-24px))]"
      title={RECORDED_SHEET_COPY.title}
    >
      <RecordedAskSetUpContextV1.Provider value={onSetUp}>
      {/* Focus coming back into the sheet after "Set up a model…" means Accounts closed: list the models again. */}
      <div className="space-y-4" onFocusCapture={reprobeAfterSetUp} ref={sheetRoot}>
        {notice ? <p className="text-[12px] text-secondary" role="status">{notice}</p> : null}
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
            <ol className="divide-y divide-border overflow-hidden rounded-floating bg-control-fill">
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
                      dropSuggestion(step.id);
                      if (choice) setSteps((current) => withStepBindingV1(current, step.id, choice));
                    }}
                    onDelete={() => { touch(step.id); dropSuggestion(step.id); setSteps((current) => withoutStepV1(current, step.id)); }}
                    onIgnore={() => dropSuggestion(step.id)}
                    onUse={() => {
                      const chosen = suggestions.find((entry) => entry.stepId === step.id);
                      touch(step.id);
                      dropSuggestion(step.id);
                      // A withheld decide answer goes in as the model made it (a found object's noun included).
                      const made = chosen?.step;
                      if (made) setSteps((current) => current.map((entry) => (entry.id === step.id ? made : entry)));
                      else if (chosen) setSteps((current) => withStepBindingV1(current, step.id, chosen.binding));
                    }}
                    locked={sending}
                    step={step}
                    suggestion={suggestions.find((entry) => entry.stepId === step.id) ?? null}
                    conflict={(() => {
                      const offered = suggestions.find((entry) => entry.stepId === step.id);
                      return offered ? recordedGuideConflictV1(step, offered.binding, guideText, steer.constraints, steps) : null;
                    })()}
                  />
                );
              })}
            </ol>
          ) : null}
        </section>
        <section className="space-y-1.5" id={sectionIds.guide}>
          <label className="relative block space-y-1">
            <span className="sr-only">{RECORDED_SHEET_COPY.guideLabel}</span>
            <Signpost aria-hidden="true" className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-muted" />
            <textarea
              className={FIELD + ' resize-none pl-7 disabled:cursor-default disabled:text-muted disabled:hover:bg-control-fill'}
              disabled={sending}
              maxLength={RECORDED_AUTOMATION_LIMITS.maxSteerChars}
              onChange={(event) => setSteerText(event.currentTarget.value)}
              placeholder={RECORDED_SHEET_COPY.guidePlaceholder}
              rows={steerText.length > 60 ? 2 : 1}
              value={steerText}
            />
            {sending ? <span className="flex items-center gap-1 text-[11px] text-secondary" title={RECORDED_SHEET_COPY.lockedWhileSending}><Lock aria-hidden="true" className="h-3 w-3" /><span aria-hidden="true">{RECORDED_SHEET_SHORT_COPY.locked}</span><span className="sr-only">{RECORDED_SHEET_COPY.lockedWhileSending}</span></span> : null}
          </label>
          {ruleCount > 0 ? (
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
                <li className={CHIP + ' border-dashed border-warn text-secondary'} data-unmapped={sentPhrases.has(text) ? 'sent' : 'not-sent'} key={'unmapped-' + index.toString()}>
                  {recordedUnmappedChipV1(text, sentPhrases)}
                </li>
              ))}
            </ul>
          ) : null}
          {askingSteer ? (
            <RecordedSteerAskCard
              key={'steer-' + probe.toString()}
              sendLabel={asking && needsDecisionCountV1(recordedCheckViewV1(steps)) > 0 ? RECORDED_STEER_SEND_LABEL : undefined}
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
        {steps.length > 0 || canOpenAsk ? (
          <section className="space-y-1.5" id={sectionIds.check}>
            {canOpenAsk ? (
              <div className="flex items-center">
                <button className={QUIET_ACTION} data-ask-one="" onClick={() => setAskOpen(true)} title={RECORDED_ASK_ONE_OPEN_V1} type="button">
                  <AskMark size={14} />
                  <span aria-hidden="true">{RECORDED_SHEET_SHORT_COPY.askModel}</span>
                  <span className="sr-only">{RECORDED_ASK_ONE_OPEN_V1}</span>
                </button>
              </div>
            ) : null}
            {asking ? (
              <RecordedAskModelCard
                key={'ask-' + probe.toString()}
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
            ) : null}
          </section>
        ) : null}
        {steps.length > 0 ? <section id={sectionIds.try}><Suspense fallback={null}><RecordedTryOnPhotos automation={draft} /></Suspense></section> : null}
      </div>
      </RecordedAskSetUpContextV1.Provider>
    </Dialog>
  );
}
