import { Ban, CircleHelp, Crop, Focus, ListX, Lock, MapPin, ScanSearch, Sparkles, Trash2, type LucideIcon } from 'lucide-react';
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
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import type { RecordedRasterV1 } from '@/lib/automation/recorded/recordedAnnotatedImage';

import { RecordedAskModelCard } from './RecordedAskModelCard';
import { RecordedSteerAskCard } from './RecordedSteerAskCard';
import { heldBoxStepIdsV1, ignoredSteerRulesV1 } from './recordedHeldBox';

import {
  RECORDED_CHECK_COPY,
  RECORDED_SHEET_COPY,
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
  recordedSteerViewV1,
  recordedSaveBlockedReasonV1,
  stepBindingChoicesV1,
  withStepBindingV1,
  withoutStepV1,
  type RecordedCheckSuggestionV1,
} from './recordedSheetModel';

// The try loads the compiler and pixel code only when the sheet shows it.
const RecordedTryOnPhotos = lazy(async () => ({ default: (await import('./RecordedTryOnPhotos')).RecordedTryOnPhotos }));

const SMALL_BUTTON = 'focus-ring rounded border border-border bg-input px-2 py-0.5 text-[11px] text-secondary hover:bg-hover hover:text-primary';
const FIELD = 'focus-ring w-full rounded border border-border bg-input px-2 py-1 text-[12px] text-primary';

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
    <li className="flex items-start gap-1 rounded border border-dashed border-border p-2 text-[12px] text-secondary opacity-70" data-unrecorded="" title={RECORDED_SHEET_COPY.notRecordedWhy}>
      <Ban aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
      <span>{entry.label + ' · ' + RECORDED_SHEET_COPY.notRecorded}</span>
      <span className="sr-only">{RECORDED_SHEET_COPY.notRecordedWhy}</span>
    </li>
  );
}

function StepRow({ step, onBinding, onDelete, suggestion = null, onUse, onIgnore, locked = false, modelDecided = false }: {
  step: RecordedStepV1;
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
  return (
    <li className="space-y-1 rounded border border-border p-2">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[12px] text-primary">{step.say}</span>
      </div>
      {step.status === 'cannot-repeat' ? (
        <p className="flex items-start gap-1 text-[11px] text-secondary" data-step-status="cannot-repeat">
          <Ban aria-hidden="true" className="mt-px h-3 w-3 shrink-0" />
          <span>{RECORDED_STEP_STATUS_COPY['cannot-repeat']}</span>
        </p>
      ) : (
        <div className="flex items-center gap-2">
          {(() => {
            const first = choices[0];
            if (!first) return null;
            const [glyph, Icon] = placeGlyphV1(first);
            return <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" data-place-glyph={glyph} />;
          })()}
          {modelDecided ? (
            <span className="inline-flex shrink-0 items-center text-secondary" data-model-decided="" title={RECORDED_SHEET_COPY.modelDecided}>
              <Sparkles aria-hidden="true" className="h-3 w-3" />
              <span className="sr-only">{RECORDED_SHEET_COPY.modelDecided}</span>
            </span>
          ) : null}
          <select
            aria-describedby={step.status === 'needs-decision' ? statusId : undefined}
            aria-label={'Where: ' + step.say}
            className="focus-ring rounded-full border border-border bg-input px-2 py-0.5 text-[11px] text-primary disabled:opacity-50"
            disabled={locked}
            onChange={(event) => onBinding(Number(event.currentTarget.value))}
            value="0"
          >
            {choices.map((binding, index) => (
              <option key={index} value={index}>{placeChoiceLabelV1(binding)}</option>
            ))}
          </select>
          {step.status === 'needs-decision' ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary" data-step-status="needs-decision" title={RECORDED_STEP_STATUS_COPY['needs-decision']}>
              <CircleHelp aria-hidden="true" className="h-3.5 w-3.5" />
              <span aria-hidden="true">Choose</span>
              <span className="sr-only" id={statusId}>{RECORDED_STEP_STATUS_COPY['needs-decision']}</span>
            </span>
          ) : null}
        </div>
      )}
      <button aria-label={RECORDED_SHEET_COPY.deleteStep + ': ' + step.say} className={SMALL_BUTTON} disabled={locked} onClick={onDelete} title={locked ? RECORDED_SHEET_COPY.lockedWhileSending : RECORDED_SHEET_COPY.deleteStep + ': ' + step.say} type="button"><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
      {suggestion ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-secondary">
          <span>{RECORDED_CHECK_COPY.suggests + ' ' + placeChoiceLabelV1(suggestion.binding)}</span>
          <button aria-label={RECORDED_CHECK_COPY.use + ': ' + step.say} className={SMALL_BUTTON} disabled={locked} onClick={onUse} type="button">{RECORDED_CHECK_COPY.use}</button>
          <button aria-label={RECORDED_CHECK_COPY.ignore + ': ' + step.say} className={SMALL_BUTTON} onClick={onIgnore} type="button">{RECORDED_CHECK_COPY.ignore}</button>
        </div>
      ) : null}
    </li>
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
      {blockedReason ? <p className="mr-auto self-center text-[11px] text-secondary" data-testid="recorded-save-reason">{blockedReason}</p> : null}
      {!blockedReason && message ? <p className="mr-auto self-center text-[11px] text-secondary" role="status">{message}</p> : null}
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={requestClose} type="button">{RECORDED_SHEET_COPY.close}</button>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={steps.length === 0 || held.size > 0} onClick={saveToFile} title={blockedTitle} type="button">{RECORDED_SHEET_COPY.saveToFile}</button>
      <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={steps.length === 0 || held.size > 0} onClick={save} title={blockedTitle} type="button">{RECORDED_SHEET_COPY.save}</button>
    </>
  );

  return (
    <Dialog description={RECORDED_SHEET_COPY.description} footer={footer} onOpenChange={(open) => { if (!open) requestClose(); }} open title={RECORDED_SHEET_COPY.title}>
      <div className="space-y-3" data-testid="drive-automation-sheet">
        {truncated ? <p className="text-[11px] text-secondary" data-truncated="">{RECORDED_SHEET_COPY.truncated}</p> : null}
        {steps.length === 0 ? (
          <div className="flex flex-col items-center gap-1 py-3 text-secondary">
            <ListX aria-hidden="true" className="h-6 w-6" data-empty-steps="" />
            <p className="text-[12px]">{initialSteps.length === 0 ? RECORDED_SHEET_COPY.noneRepeatable : RECORDED_SHEET_COPY.noSteps}</p>
          </div>
        ) : null}
        {steps.length > 0 || unrecorded.length > 0 ? (
          <ol className="space-y-2">
            {recordedSheetRowsV1(steps, unrecorded).map((row) => {
              if (row.kind === 'unrecorded') return <UnrecordedRow entry={row.entry} key={'unrecorded-' + row.entry.historyIndex.toString()} />;
              const step = row.step;
              return (
                <StepRow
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
        <label className="block space-y-1">
          <span className="text-[12px] text-primary">{RECORDED_SHEET_COPY.guideLabel}</span>
          <textarea
            className={FIELD + ' disabled:opacity-50'}
            disabled={sending}
            maxLength={RECORDED_AUTOMATION_LIMITS.maxSteerChars}
            onChange={(event) => setSteerText(event.currentTarget.value)}
            placeholder={RECORDED_SHEET_COPY.guidePlaceholder}
            rows={2}
            value={steerText}
          />
          {sending ? <span className="block text-[11px] text-secondary">{RECORDED_SHEET_COPY.lockedWhileSending}</span> : null}
        </label>
        {steer.chips.length > 0 || steer.kept.length > 0 || steer.unmapped.length > 0 || (steer.removedChips?.length ?? 0) > 0 ? (
          <ul aria-label={RECORDED_SHEET_COPY.guideLabel} className="flex flex-wrap gap-1">
            {steer.chips.map((chip) => (
              <li
                className={'flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ' + (idle.has(chip.key) ? 'border-dashed border-border text-secondary' : 'border-border bg-input text-primary')}
                key={chip.key}
              >
                <span>{idle.has(chip.key) ? chip.label + ' · ' + RECORDED_SHEET_COPY.nothingToApply : chip.label}</span>
                <button
                  aria-label={RECORDED_SHEET_COPY.removeRule + ': ' + chip.label}
                  className="focus-ring text-secondary hover:text-primary"
                  disabled={sending}
                  onClick={() => setRemoved((current) => new Set([...current, chip.key]))}
                  type="button"
                >×</button>
              </li>
            ))}
            {(steer.removedChips ?? []).map((chip) => (
              <li className="flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-secondary" key={'removed-' + chip.key}>
                <s aria-label={RECORDED_SHEET_COPY.removedRule + ': ' + chip.label}>{chip.label}</s>
                <button
                  aria-label={RECORDED_SHEET_COPY.undoRemove + ': ' + chip.label}
                  className="focus-ring text-secondary underline hover:text-primary"
                  disabled={sending}
                  onClick={() => setRemoved((current) => new Set([...current].filter((key) => key !== chip.key)))}
                  type="button"
                >{RECORDED_SHEET_COPY.undoRemove}</button>
              </li>
            ))}
            {steer.kept.map((rule) => (
              <li
                className={'flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ' + (idleKept.has(rule.phrase) ? 'border-dashed border-border text-secondary' : 'border-border bg-input text-primary')}
                key={'model-' + rule.phrase}
              >
                <span>{idleKept.has(rule.phrase) ? rule.label + ' · ' + RECORDED_SHEET_COPY.nothingToApply : rule.label}</span>
                <button
                  aria-label={RECORDED_SHEET_COPY.removeRule + ': ' + rule.label}
                  className="focus-ring text-secondary hover:text-primary"
                  disabled={sending}
                  onClick={() => setKeptRules((current) => current.filter((entry) => entry !== rule))}
                  type="button"
                >×</button>
              </li>
            ))}
            {steer.unmapped.map((text, index) => (
              <li className="rounded-full border border-dashed border-border px-2 py-0.5 text-[11px] text-secondary" key={'unmapped-' + index.toString()}>
                {'“' + text + '” · ' + RECORDED_SHEET_COPY.notUnderstood}
              </li>
            ))}
          </ul>
        ) : null}
        {steer.unmapped.length > 0 && !askingSteer ? (
          <button className="focus-ring text-[11px] text-secondary underline hover:text-primary" onClick={() => setAskingSteer(true)} type="button">{RECORDED_STEER_ASK_COPY.open}</button>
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
        {steps.length > 0 && !asking ? (
          <button className="focus-ring text-[11px] text-secondary underline hover:text-primary" onClick={() => setChecking(true)} type="button">{RECORDED_CHECK_COPY.open}</button>
        ) : null}
        {asking ? (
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
        ) : null}
        {steps.length > 0 ? <Suspense fallback={null}><RecordedTryOnPhotos automation={draft} /></Suspense> : null}
        <label className="block space-y-1">
          <span className="text-[12px] text-primary">{RECORDED_SHEET_COPY.nameLabel}</span>
          <input aria-label={RECORDED_SHEET_COPY.nameLabel} className={FIELD} maxLength={RECORDED_AUTOMATION_LIMITS.maxNameChars} onChange={(event) => setName(event.currentTarget.value)} value={name} />
        </label>
      </div>
    </Dialog>
  );
}
