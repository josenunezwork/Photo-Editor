import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { methodSampleSelectionView } from '@/lib/automation/generalImage/methodSampleSelection';
import type { LibraryProject } from '@/lib/library/types';
import { consumeProjectMethodRunStart, projectMethodRunStart, readSavedProjectMethods, subscribeProjectMethodRunStarts }
  from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { handBuiltSettingsOf, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { handBuiltLookSuggestions, reviseHandBuiltLook, type HandBuiltLookRevision } from '@/ui/projects/project-methods-lazy/handBuiltLookWords';
import { PROJECT_METHODS_COPY as METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { rememberClosedProjectMethodRun } from '@/ui/projects/projectMethodsRequest';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { nextProposalStep, type ProposalStep } from './catalogueLookProposalSteps';
import type { LookChip } from './catalogueLookChips';
import { useCatalogueLookChips } from './useCatalogueLookChips';
import { savedLookRunTarget, useProjectLookApply } from './useProjectLookApply';
import { NEW_LOOK_SETTINGS, readSource, useProjectLookAuthoring, type ProjectLookProposalHandoff, type ProjectLookSaved } from './useProjectLookAuthoring';

type ProposalView = 'samples' | 'request' | 'proof';
/** Settings the Looks dialog hands back as it closes; `marginSetByPerson` is false when its margin is its own automatic one. */
export interface LookSettingsHandBack extends HandBuiltMethodSettings {
  readonly marginSetByPerson?: boolean;
}
/** `available` is decided once per mount: a project with any saved look gets no suggestion. */
type Availability = 'checking' | 'available' | 'unavailable';
/** A started automatic step waits for its trial to begin ('start') and then to finish ('finish'). */
type Awaiting = 'start' | 'finish' | null;

/** Every photo of the project: the dialog's whole-project Apply scope, which hands the person back to the grid. */
export function proposalRunIds(projectPhotoIds: readonly string[]): readonly string[] {
  return projectPhotoIds;
}

export interface CatalogueLookProposalHost {
  readonly project: LibraryProject;
  /** Called once the run is submitted; the page's band and tiles take over. */
  readonly onStarted: (jobId: string) => void;
  /** Whether a suggestion applies to this project (it has no saved look); reported once per mount. */
  readonly onAvailability?: (available: boolean) => void;
}

/** How long the line that names a replaced sample stays. */
const NOTE_MS = 3000;

/**
 * Drives the Make These Consistent authoring hook with no dialog mounted: picks the suggested samples, tries the
 * default look on them on this device and repairs what the dialog would offer to repair, then, on the person's
 * click, accepts the samples, saves the look and starts it on every photo through the dialog's own Apply.
 * Unmounting cancels whatever is still being tried; nothing is saved or run before the click.
 */
export function useCatalogueLookProposal({ project, onStarted, onAvailability }: CatalogueLookProposalHost) {
  const [availability, setAvailability] = useState<Availability>('checking');
  const [view, setView] = useState<ProposalView>('samples');
  const [message, setMessage] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [awaiting, setAwaiting] = useState<Awaiting>(null);
  const [sizingFixesUsed, setSizingFixesUsed] = useState(0);
  const [substitutesUsed, setSubstitutesUsed] = useState(0);
  const [committing, setCommitting] = useState(false);
  const saveStarted = useRef(false);
  const lookSaved = useRef(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const hostCallbacks = useRef({ onStarted, onAvailability });
  hostCallbacks.current = { onStarted, onAvailability };

  useEffect(() => {
    let current = true;
    void readSavedProjectMethods(project.id).then(result => {
      if (!current) return;
      const available = Boolean(result && result.methods.length === 0 && !result.unavailableCount);
      setAvailability(available ? 'available' : 'unavailable');
      hostCallbacks.current.onAvailability?.(available);
    }, () => {
      if (!current) return;
      setAvailability('unavailable');
      hostCallbacks.current.onAvailability?.(false);
    });
    return () => { current = false; };
  }, [project.id]);

  // A replaced sample's line says why for a few seconds, then gives the status line back.
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(current => current === note ? null : current), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);

  const { setRunTarget, applyLook } = useProjectLookApply({ project, live, setMessage });
  const start = useSyncExternalStore(subscribeProjectMethodRunStarts, () => projectMethodRunStart(project.id));
  const startRun = async (saved: ProjectLookSaved, projectPhotoIds: readonly string[]) => {
    const target = savedLookRunTarget(saved);
    setRunTarget(target);
    // The same call the dialog's Apply makes for its whole-project scope: not a fixed scope, not uncovered photos.
    const outcome = await applyLook(target, proposalRunIds(projectPhotoIds), { fixedScope: false, applyingUncoveredPhotos: false });
    if (!outcome) { if (live.current) setCommitting(false); return; }
    consumeProjectMethodRunStart(project.id, outcome);
    if (outcome.state === 'submitted') {
      // The run carries on if this page has gone; the band and Review find it the way they find a dialog's run.
      rememberClosedProjectMethodRun(project.id, outcome.jobId);
      hostCallbacks.current.onStarted(outcome.jobId);
      return;
    }
    if (live.current) {
      setMessage(outcome.state === 'stopped' ? METHODS_COPY.runIntakeStopped : METHODS_COPY.runFailed);
      setCommitting(false);
    }
  };
  const projectPhotoIdsRef = useRef<readonly string[]>([]);
  const authoring = useProjectLookAuthoring({
    project, selectedIds: [], view: availability === 'available' ? view : 'idle', setView, setMessage,
    rereadSaved: async () => readSavedProjectMethods(project.id),
    onLookSaved: saved => { lookSaved.current = true; void startRun(saved, projectPhotoIdsRef.current); },
  });
  projectPhotoIdsRef.current = authoring.projectPhotoIds;
  const { version, trials, samples, previousTrials, trialProgress, failedSuggestedTrials, substituteId, checkedSubstitute, sizingFix } = authoring;

  const passedCount = trials.filter(trial => samples.includes(trial.refId) && !previousTrials.includes(trial.refId)
    && trial.trial?.result.status === 'checks-passed').length;
  const pickerOptions = authoring.assessedOptions ?? [];
  // The dialog's Continue: the same selection check over the same assessed options.
  const canTry = pickerOptions.length > 0 && methodSampleSelectionView(pickerOptions, samples).canTry;
  const chips = useCatalogueLookChips(authoring);
  const step: ProposalStep = availability !== 'available' ? { kind: 'wait' } : nextProposalStep({
    view,
    choosingSizeGroup: authoring.choosingSizeGroup,
    canTry,
    samplesChecked: authoring.allChosenChecked,
    brandMarksReady: authoring.brandMarksReady,
    // With no usable sample at all the dialog's own flag never fires (it needs a checked sample), so the panel
    // would say "Choosing…" for good; once every photo has been read and none qualified, say so.
    tooFewPassed: authoring.tooFewPassed
      || (samples.length === 0 && authoring.currentInventory?.pending.length === 0 && authoring.brandMarksReady),
    tried,
    trying: trialProgress !== null || awaiting !== null || chips.busy,
    sampleCount: samples.length,
    trialCount: trials.filter(trial => samples.includes(trial.refId)).length,
    previousCount: previousTrials.filter(id => samples.includes(id)).length,
    passedCount,
    sizingFix: Boolean(sizingFix),
    failedRefId: failedSuggestedTrials[0]?.refId ?? null,
    substituteId: checkedSubstitute ?? null,
    substituteChecking: Boolean(substituteId && !checkedSubstitute),
    sizingFixesUsed,
    substitutesUsed,
    adjusted: chips.adjusted,
    stale: !chips.fresh,
  });

  // A started step is finished when its trial has begun and ended; a step that never begins ends on its message.
  useEffect(() => {
    if (awaiting === 'start' && trialProgress !== null) setAwaiting('finish');
    else if (awaiting === 'finish' && trialProgress === null) setAwaiting(null);
    else if (awaiting === 'start' && message) setAwaiting(null);
  }, [awaiting, trialProgress, message]);

  const stepKey = step.kind === 'substitute' ? `${step.kind}:${step.refId}:${step.replacementId}` : step.kind;
  const latest = useRef({ authoring, step });
  latest.current = { authoring, step };
  useEffect(() => {
    if (committing) return;
    const { authoring: a, step: s } = latest.current;
    switch (s.kind) {
      case 'choose-size': a.chooseOneSizeForAll(); return;
      case 'try':
        setTried(true); setAwaiting('start');
        a.pinSamples();
        void a.tryOnSamples();
        return;
      case 'sizing-fix':
        if (!a.sizingFix) return;
        setSizingFixesUsed(used => used + 1); setAwaiting('start'); setNote(null);
        a.retryWithSizingFix(a.sizingFix);
        return;
      case 'try-remaining':
        if (!a.version) return;
        setAwaiting('start');
        void a.tryVersion(a.version, a.samples, readSource, a.engineSpend, a.trials.filter(t => !a.previousTrials.includes(t.refId)), []);
        return;
      case 'substitute':
        setSubstitutesUsed(used => used + 1); setAwaiting('start');
        setNote(COPY.replacing(a.sampleTitle(s.refId), a.sampleTitle(s.replacementId)));
        a.trySubstitute(s.refId, s.replacementId);
        return;
      default: return;
    }
  }, [stepKey, committing]);

  // After Use This Look accepted the samples, the proof arrives; save it once, which hands the look to the run.
  // Save is never repeated after it succeeded: the authoring state still holds the proof, and a second Save would
  // store a second version of the same look.
  const { allAccepted, proof, saving, save } = authoring;
  useEffect(() => {
    if (!committing || !allAccepted || !proof || saving || saveStarted.current) return;
    saveStarted.current = true;
    void save().finally(() => {
      // A refused save leaves its message; the person can press the button again.
      if (live.current && !lookSaved.current) { saveStarted.current = false; setCommitting(false); }
    });
  }, [committing, allAccepted, proof, saving, save]);

  const ready = step.kind === 'ready' && !committing;
  // Chips work once the first try has settled (or on a change of their own); never while the look is being saved.
  const canAdjust = !committing && Boolean(version) && samples.length > 0
    && (step.kind === 'ready' || step.kind === 'stuck' || chips.busy);
  const adjust = (chip: LookChip) => canAdjust && chips.choose(chip);
  const undoChange = () => { if (canAdjust) chips.undo(); };
  /**
   * A typed change: read on this device into whole settings, then made through the chips' own path (one change, one
   * try of the same samples, one Undo Change step). Null while the look cannot be changed; the reply says what happened.
   */
  const reviseByWords = (words: string): HandBuiltLookRevision | null => {
    if (!canAdjust) return null;
    const result = reviseHandBuiltLook({ words, settings: authoring.settings, photoSize: authoring.photoDefaults.size });
    if (result.kind === 'undo') {
      if (chips.canUndo) { chips.undo(); return result; }
      return { kind: 'refusal', reply: COPY.nothingToUndo, suggestions: handBuiltLookSuggestions(authoring.settings) };
    }
    if (result.kind === 'change') chips.revise(result.settings, result.followsPhotos);
    return result;
  };
  // Settings changed in the dialog and left unsaved: only the four the chips show are taken, so the dialog's own
  // derived choices (logos, tone) never start a try on their own. The margin is taken only when the person set it there;
  // the dialog's automatic margin is measured on its own samples and would move the card's look unasked.
  const adoptSettings = (next: LookSettingsHandBack) => {
    if (committing || !version) return;
    chips.adopt({ ...authoring.settings, size: next.size ?? authoring.settings.size,
      margin: next.marginSetByPerson ? next.margin : authoring.settings.margin, background: next.background, shadow: next.shadow });
  };
  const applyToAll = async () => {
    if (!ready) return;
    setCommitting(true);
    saveStarted.current = false;
    lookSaved.current = false;
    await authoring.acceptSamples(authoring.remaining);
  };
  // A refused accept (or a proof that cannot be made) says why and gives the button back.
  useEffect(() => {
    if (committing && !saveStarted.current && message === METHODS_COPY.saveRefused) setCommitting(false);
  }, [committing, message]);

  const handoff = useMemo((): ProjectLookProposalHandoff => {
    // After a chip change the settings shown are the look, even before their try has finished.
    const tried = version && !chips.adjusted ? handBuiltSettingsOf(version) : null;
    return {
      sizeChoice: authoring.sizeChoice,
      samples: authoring.samples,
      settings: { ...(tried ?? authoring.settings), name: '', request: NEW_LOOK_SETTINGS.request },
    };
  }, [version, chips.adjusted, authoring.sizeChoice, authoring.samples, authoring.settings]);

  return {
    availability,
    authoring,
    step,
    note,
    message,
    ready,
    committing,
    starting: start?.state === 'reading' ? start : null,
    runCount: authoring.projectPhotoIds.length,
    applyToAll,
    handoff,
    chips,
    canAdjust,
    adjust,
    undoChange,
    reviseByWords,
    adoptSettings,
  };
}

