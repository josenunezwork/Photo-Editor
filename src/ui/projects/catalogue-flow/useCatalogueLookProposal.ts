import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { planLocalMethodLayout } from '@/lib/automation/generalImage/methodLocalFraming';
import { methodSampleSelectionView } from '@/lib/automation/generalImage/methodSampleSelection';
import type { ProjectMethodSubjectFraming } from '@/lib/library/projectPhotoPrepSubject';
import type { Size } from '@/lib/marketplace/types';
import type { LibraryProject } from '@/lib/library/types';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { dimensionText } from '@/lib/shell/copyFormat';
import { usePlainPhotoCheck } from '@/ui/projects/away/usePlainPhotoCheck';
import { hasOwnEdit } from '@/ui/projects/overview/projectOverview';
import { documentContentVersionKey } from '@/ui/projects/project-methods-lazy/projectMethodBrandMarks';
import { consumeProjectMethodRunStart, projectMethodRunStart, readSavedProjectMethods, subscribeProjectMethodRunStarts }
  from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_ENLARGEMENT_STEPS, HAND_BUILT_MAX_MARGIN, HAND_BUILT_SIZES, handBuiltSettingsOf, type HandBuiltMethodSettings }
  from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { projectMethodFits, sameProjectMethodSize } from '@/ui/projects/project-methods-lazy/projectMethodSizing';
import { handBuiltLookSuggestions, reviseHandBuiltLook, type HandBuiltLookRevision } from '@/ui/projects/project-methods-lazy/handBuiltLookWords';
import { HAND_BUILT_LOOK_WORDS_COPY } from '@/ui/projects/project-methods-lazy/handBuiltLookWordsCopy';
import { PROJECT_METHODS_COPY as METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { rememberClosedProjectMethodRun } from '@/ui/projects/projectMethodsRequest';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { keepableSizeSuggestionNote, largestKeepableProjectMethodSize, unkeepableSizeMessage, type ProjectMethodKeepPhoto } from './keepableLookSize';
import { nextProposalStep, PROPOSAL_MAX_SIZING_FIXES, type ProposalStep } from './catalogueLookProposalSteps';
import type { LookChip, LookSizeChoice } from './catalogueLookChips';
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

/**
 * Every photo of the project the person did not leave alone: the dialog's whole-project Apply scope, which hands the
 * person back to the grid. With no left-alone set, every photo.
 */
export function proposalRunIds(projectPhotoIds: readonly string[], leftAlone?: ReadonlySet<string>): readonly string[] {
  return leftAlone?.size ? projectPhotoIds.filter(id => !leftAlone.has(id)) : projectPhotoIds;
}

/**
 * Said when every photo is left alone and the button is pressed. Placeholder words: `ps-m3-ui` owns this sentence and
 * moves it into `catalogueLookProposalCopy.ts`.
 */
export const ALL_PHOTOS_LEFT_ALONE = 'Every photo is left alone. Use the Look on These Too brings some back.';

export interface CatalogueLookProposalHost {
  readonly project: LibraryProject;
  /** Called once the run is submitted; the page's band and tiles take over. */
  readonly onStarted: (jobId: string) => void;
  /** Whether a suggestion applies to this project (no saved look, and not every photo already edited). */
  readonly onAvailability?: (available: boolean) => void;
  /**
   * Whether the look is being tried on its samples on this device right now; false again when the try settles, fails
   * or the suggestion unmounts. The page pauses its own background photo prep meanwhile, so the two do not share cores.
   */
  readonly onTrying?: (trying: boolean) => void;
  /** Photos the person left out of this look from the grid; the run, the button's count and every later run skip them. */
  readonly leftAloneIds?: ReadonlySet<string>;
  /**
   * The on-device object model is here, coming, or its download is allowed by the person. Until then the suggestion
   * neither fetches the model early nor tries itself on the samples, unless every photo answers without the model; else
   * the page's line asks. Absent reads as true.
   */
  readonly modelReady?: boolean;
  /** Called once the run is submitted, with the saved look's id, so a choice made before the look existed is recorded. */
  readonly onLookUsed?: (lookMethodId: string) => void;
  /** The card is hidden behind the Looks dialog, which may ask and run for itself: an answered question starts nothing here. */
  readonly suspended?: boolean;
  /** Ask is working on this project's photos: the suggestion tries nothing meanwhile, and a try that had not ended begins again after. */
  readonly resting?: boolean;
}

/** How long the line that names a replaced sample stays. */
const NOTE_MS = 3000;

/**
 * Fill More's enlargement: the largest step the dialog's "Maximum enlargement" offers. The look already allows the
 * default step (1.25x) and the samples were refused at it, so the default would change nothing.
 */
export const FILL_MORE_ENLARGEMENT = Math.max(...HAND_BUILT_ENLARGEMENT_STEPS);
/** Fill More looks for the smallest margin that fits in steps this fine (the dialog's slider shows 0.5%). */
const FILL_MORE_MARGIN_STEP = 0.005;

/** The automatic sizing fix widened the margin: from what, to what, and the products that needed it. */
interface MarginWidening {
  readonly from: number;
  readonly to: number;
  readonly size: Size;
  readonly framings: readonly ProjectMethodSubjectFraming[];
}

/** Why the look's margin is wider than it started, and the two ways back to a fuller frame the person can choose. */
export interface MarginWhy {
  /** The widened margin, as the look line shows it (percent, one decimal). */
  readonly percent: number;
  /** Null on a look the person already changed: the reason stays, nothing is offered over their choice. */
  readonly fillMore: (() => void) | null;
  readonly smallerSize: { readonly choice: LookSizeChoice; readonly size: Size; readonly choose: () => void } | null;
}

const fitsWithin = (framing: ProjectMethodSubjectFraming, size: Size, margin: number, enlargement: number) => {
  const layout = planLocalMethodLayout(framing.bounds, framing.sourceSize, size, margin, framing.clipped);
  return layout !== null && layout.scale <= enlargement + 1e-6;
};

/** The original margin when every widened-for product fits Fill More's enlargement there, else the smallest that does. */
export function fillMoreMargin(widening: MarginWidening): number | null {
  for (let margin = widening.from; margin < widening.to - 1e-9; margin = Math.round((margin + FILL_MORE_MARGIN_STEP) * 1000) / 1000) {
    if (widening.framings.every(framing => fitsWithin(framing, widening.size, margin, FILL_MORE_ENLARGEMENT))) return margin;
  }
  return null;
}

/**
 * The largest size chip of the look's shape, no bigger than its size, on which every widened-for product fits at the original
 * margin: at its own size, or enlarged by no more than `enlargement`.
 */
export function smallerSizeChoice(widening: MarginWidening, choices: readonly LookSizeChoice[], enlargement?: number): { readonly choice: LookSizeChoice; readonly size: Size } | null {
  let best = null as { readonly choice: LookSizeChoice; readonly size: Size } | null;
  for (const choice of choices) {
    if (choice === 'photos') continue;
    const size = HAND_BUILT_SIZES[choice];
    if (size.width > widening.size.width || size.height > widening.size.height || sameProjectMethodSize(size, widening.size)) continue;
    // Same shape only: a smaller size should not also turn square photos into portrait ones.
    if (Math.abs(size.width / size.height - widening.size.width / widening.size.height) > 0.01) continue;
    if (!widening.framings.every(framing => enlargement === undefined ? projectMethodFits(framing, size, widening.from)
      : fitsWithin(framing, size, widening.from, enlargement))) continue;
    if (!best || size.width * size.height > best.size.width * best.size.height) best = { choice, size };
  }
  return best;
}

/** Suggestion chip string for a keepable size, understood verbatim by `reviseHandBuiltLook`. */
function keepableSizeSuggestionText(size: Size): string {
  return size.width === size.height ? `${size.width} px square` : dimensionText(size.width, size.height);
}

/** Reads an explicit pixel size from typed words so even sizes above `handBuiltSizeIssue` keep their aspect ratio. */
function requestedTypedSize(words: string, fallback: Size): Size {
  const normalized = words.toLowerCase().replace(/×/g, 'x').replace(/(\d+(?:\.\d+)?)k\b/g, (_, n: string) => String(Math.round(Number(n) * 1000)));
  const pair = /\b(\d{1,7})\s*(?:px\s*)?(?:x|by|\*)\s*(\d{1,7})\b/.exec(normalized);
  if (pair) {
    const width = Number(pair[1]), height = Number(pair[2]);
    if (Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0) return { width, height };
  }
  const square = /\bsquare\s+(?:at\s+|of\s+)?(\d{1,7})\b|\b(\d{1,7})\s*(?:px\s*)?square\b/.exec(normalized);
  const edge = Number(square?.[1] ?? square?.[2]);
  if (Number.isSafeInteger(edge) && edge > 0) return { width: edge, height: edge };
  return fallback;
}

/**
 * Drives the Make These Consistent authoring hook with no dialog mounted: picks the suggested samples, tries the
 * default look on them on this device and repairs what the dialog would offer to repair, then, on the person's
 * click, accepts the samples, saves the look and starts it on every photo through the dialog's own Apply.
 * Unmounting cancels whatever is still being tried; nothing is saved or run before the click.
 */
export function useCatalogueLookProposal({ project, onStarted, onAvailability, onTrying, leftAloneIds, onLookUsed, modelReady = true, suspended = false, resting = false }: CatalogueLookProposalHost) {
  const [savedAvailability, setSavedAvailability] = useState<Availability>('checking');
  const [view, setView] = useState<ProposalView>('samples');
  const [message, setMessage] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [awaiting, setAwaiting] = useState<Awaiting>(null);
  const [sizingFixesUsed, setSizingFixesUsed] = useState(0);
  const [substitutesUsed, setSubstitutesUsed] = useState(0);
  const [committing, setCommitting] = useState(false);
  const [widening, setWidening] = useState<MarginWidening | null>(null);
  const [suggestedSizeCap, setSuggestedSizeCap] = useState<Size | null>(null);
  const [keepSizeRefusal, setKeepSizeRefusal] = useState<string | null>(null);
  const saveStarted = useRef(false);
  const lookSaved = useRef(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const hostCallbacks = useRef({ onStarted, onAvailability, onTrying, onLookUsed, leftAloneIds });
  hostCallbacks.current = { onStarted, onAvailability, onTrying, onLookUsed, leftAloneIds };
  useEffect(() => () => hostCallbacks.current.onTrying?.(false), []);

  useEffect(() => {
    let current = true;
    void readSavedProjectMethods(project.id).then(result => {
      if (!current) return;
      const available = Boolean(result && result.methods.length === 0 && !result.unavailableCount && !result.unreadableMethodIds);
      setSavedAvailability(available ? 'available' : 'unavailable');
    }, () => {
      if (!current) return;
      setSavedAvailability('unavailable');
    });
    return () => { current = false; };
  }, [project.id]);

  // A replaced sample's line says why for a few seconds, then gives the status line back.
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(current => current === note ? null : current), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);

  const { setRunTarget, applyLook, asksForModel, dismissModelAsk, applyWithoutModel, appliesWithoutModel } = useProjectLookApply({ project, live, setMessage });
  const start = useSyncExternalStore(subscribeProjectMethodRunStarts, () => projectMethodRunStart(project.id));
  /** The look the last run was started with, and the one the card showed then: what goes on once the model question is answered. */
  const askedRun = useRef<{ readonly saved: ProjectLookSaved; readonly shown: unknown } | null>(null);
  const startRun = async (saved: ProjectLookSaved, projectPhotoIds: readonly string[]) => {
    askedRun.current = { saved, shown: shownVersion.current };
    const target = savedLookRunTarget(saved);
    setRunTarget(target);
    // Read at the moment of the run, so a photo left alone while the look was being saved is still skipped.
    const runIds = proposalRunIds(projectPhotoIds, hostCallbacks.current.leftAloneIds);
    if (!runIds.length) {
      if (live.current) { setMessage(ALL_PHOTOS_LEFT_ALONE); setCommitting(false); }
      return;
    }
    // The same call the dialog's Apply makes for its whole-project scope: not a fixed scope, not uncovered photos.
    const outcome = await applyLook(target, runIds, { fixedScope: false, applyingUncoveredPhotos: false });
    if (!outcome) { if (live.current) setCommitting(false); return; }
    consumeProjectMethodRunStart(project.id, outcome);
    if (outcome.state === 'submitted') {
      // The run carries on if this page has gone; the band and Review find it the way they find a dialog's run.
      rememberClosedProjectMethodRun(project.id, outcome.jobId);
      hostCallbacks.current.onLookUsed?.(target.version.methodId);
      hostCallbacks.current.onStarted(outcome.jobId);
      return;
    }
    if (live.current) {
      setMessage(outcome.state === 'stopped' ? METHODS_COPY.runIntakeStopped : METHODS_COPY.runFailed);
      setCommitting(false);
    }
  };
  const photos = useMemo(() => projectMethodPhotos(project), [project]);
  const keepPhotos = useMemo<readonly ProjectMethodKeepPhoto[]>(() => {
    const active = leftAloneIds?.size ? photos.filter(ref => !leftAloneIds.has(ref.id)) : photos;
    const list = active.length ? active : photos;
    return list.filter(ref => ref.width > 0 && ref.height > 0).map(ref => ({
      width: ref.width,
      height: ref.height,
      layerCount: ref.layerCount,
      ...(ref.storageBytes !== undefined ? { storageBytes: ref.storageBytes } : {}),
    }));
  }, [photos, leftAloneIds]);
  const editedIds = useMemo(() => new Set(photos.filter(hasOwnEdit).map(ref => ref.id)), [photos]);
  // When every non-rejected photo is already edited, the strip does not come by itself; Looks… in the header still opens.
  const allPhotosEdited = useMemo(() => {
    const chosen = photos.filter(ref => ref.flag !== 'reject');
    return chosen.length > 0 && chosen.every(ref => editedIds.has(ref.id));
  }, [photos, editedIds]);
  const availability: Availability = allPhotosEdited ? 'unavailable' : savedAvailability;
  const lastReportedAvailability = useRef<{ readonly projectId: string; readonly available: boolean } | null>(null);
  useEffect(() => {
    if (availability === 'checking') return;
    const available = availability === 'available';
    if (lastReportedAvailability.current?.projectId === project.id && lastReportedAvailability.current.available === available) return;
    lastReportedAvailability.current = { projectId: project.id, available };
    hostCallbacks.current.onAvailability?.(available);
  }, [availability, project.id]);
  const photoIds = useMemo(() => photos.map(ref => ref.id), [photos]);
  const photosKey = useMemo(() => JSON.stringify([project.id, project.createdAt, project.documents.map(documentContentVersionKey)]),
    [project.id, project.createdAt, project.documents]);
  const plainPhotos = usePlainPhotoCheck(project, photoIds, photosKey, availability === 'available' && !modelReady);
  /** The look may be tried and used: the model is here or allowed, or no photo here can ask for it. */
  const mayRun = modelReady || plainPhotos === 'plain';
  const projectPhotoIdsRef = useRef<readonly string[]>([]);
  const shownVersion = useRef<unknown>(null);
  const authoring = useProjectLookAuthoring({
    project, selectedIds: [], view: availability === 'available' && mayRun ? view : 'idle', setView, setMessage, fetchObjectModelEarly: availability === 'available' && modelReady,
    rereadSaved: async () => readSavedProjectMethods(project.id),
    onLookSaved: saved => { lookSaved.current = true; void startRun(saved, projectPhotoIdsRef.current); },
  });
  projectPhotoIdsRef.current = authoring.projectPhotoIds;
  const { version, trials, samples, previousTrials, trialProgress, failedSuggestedTrials, substituteId, checkedSubstitute, sizingFix } = authoring;
  shownVersion.current = version;

  const passedCount = trials.filter(trial => samples.includes(trial.refId) && !previousTrials.includes(trial.refId)
    && trial.trial?.result.status === 'checks-passed').length;
  const pickerOptions = authoring.assessedOptions ?? [];
  // The dialog's Continue: the same selection check over the same assessed options.
  const canTry = pickerOptions.length > 0 && methodSampleSelectionView(pickerOptions, samples).canTry;
  const chips = useCatalogueLookChips(authoring);
  const authoringRef = useRef(authoring);
  authoringRef.current = authoring;
  // Transitioning to all-edited hides the strip; stop any sample trial still running in the background.
  useEffect(() => {
    if (!allPhotosEdited) return;
    authoringRef.current.cancelPendingTrial?.();
    setAwaiting(null);
  }, [allPhotosEdited]);
  // Ask's photos come first: a suggestion still being tried stops, and begins again once Ask's set is gone.
  const tryRunning = useRef(false);
  tryRunning.current = trialProgress !== null || awaiting !== null;
  useEffect(() => {
    if (!resting || !tryRunning.current || chips.adjusted || committing) return;
    authoringRef.current.cancelPendingTrial?.();
    setAwaiting(null);
    setTried(false);
  }, [resting, chips.adjusted, committing]);
  // If an unadjusted suggestion had already picked samples and Make Shop-Ready edited one of them (or Undo All
  // restored previously skipped photos), reset authoring state and re-pick fresh samples instead of keeping stale pixels.
  const editedKey = useMemo(() => [...editedIds].sort().join('\n'), [editedIds]);
  const prevEdited = useRef({ key: editedKey, count: editedIds.size });
  useEffect(() => {
    const previous = prevEdited.current;
    if (previous.key === editedKey) return;
    prevEdited.current = { key: editedKey, count: editedIds.size };
    if (chips.adjusted || committing || allPhotosEdited) return;
    if (!tried) {
      if (authoring.sizeChoice) { authoring.setSizeChoice?.(null); authoring.setInventory?.(null); }
      return;
    }
    const shownSampleEdited = samples.some(id => editedIds.has(id));
    const editsUndone = editedIds.size < previous.count;
    if (shownSampleEdited || editsUndone) {
      authoring.cancelPendingTrial?.();
      authoring.setInventory?.(null);
      authoring.setSizeChoice?.(null);
      authoring.setManualSamples?.(null);
      if (authoring.handSettingsEdited) authoring.handSettingsEdited.current = false;
      authoring.setMarginEdited?.(false);
      authoring.setLogosEdited?.(false);
      authoring.setSettings?.(NEW_LOOK_SETTINGS);
      authoring.setVersion?.(null);
      authoring.resetProof?.();
      setTried(false); setAwaiting(null); setSizingFixesUsed(0); setSubstitutesUsed(0); setWidening(null); setNote(null); setSuggestedSizeCap(null); setKeepSizeRefusal(null); setView('samples');
    }
  }, [editedKey, editedIds, tried, chips.adjusted, committing, allPhotosEdited, samples, authoring]);
  const trying = availability === 'available' && (trialProgress !== null || awaiting !== null || chips.busy);
  // Pause page idle prep only while brand-mark learning or sample subject checks are actually running. A card waiting on
  // the person (choosing a size group) runs neither, and must not hold idle prep off for as long as it is on screen.
  const setupBusy = availability === 'available' && (mayRun
    ? Boolean(authoring.brandMarksLearning)
      || (!authoring.choosingSizeGroup && authoring.brandMarksReady && samples.length > 0 && !authoring.allChosenChecked)
      || Boolean(substituteId && !checkedSubstitute)
    : plainPhotos === 'checking');
  /** A photo can read as plain and still wait for the model: its quick outline keeps old background. Three good samples need no question. */
  const samplesNeedModel = !trying && passedCount < 3 && authoring.trialNeed.photos > 0;
  const prepCompeting = trying || setupBusy;
  useEffect(() => { hostCallbacks.current.onTrying?.(prepCompeting); }, [prepCompeting]);
  const step: ProposalStep = availability !== 'available' || resting ? { kind: 'wait' } : nextProposalStep({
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
    trying,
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
    ...(samplesNeedModel ? { missedModel: modelReady ? 'here' as const : 'asking' as const } : {}),
  });

  // A started step is finished when its trial has begun and ended; a step that never begins ends on its message.
  useEffect(() => {
    if (awaiting === 'start' && trialProgress !== null) setAwaiting('finish');
    else if (awaiting === 'finish' && trialProgress === null) setAwaiting(null);
    else if (awaiting === 'start' && message) setAwaiting(null);
  }, [awaiting, trialProgress, message]);

  const stepKey = step.kind === 'substitute' ? `${step.kind}:${step.refId}:${step.replacementId}` : step.kind;
  const latest = useRef({ authoring, step, keepPhotos });
  latest.current = { authoring, step, keepPhotos };
  useEffect(() => {
    if (committing) return;
    const { authoring: a, step: s, keepPhotos: setPhotos } = latest.current;
    switch (s.kind) {
      case 'choose-size': a.chooseOneSizeForAll(); return;
      case 'try': {
        const desiredSize = a.settings?.size ?? HAND_BUILT_DEFAULTS.size;
        const keepFit = setPhotos.length > 0
          ? largestKeepableProjectMethodSize(desiredSize, setPhotos, {
            shadow: a.settings?.shadow ?? HAND_BUILT_DEFAULTS.shadow,
          })
          : null;
        setTried(true);
        setKeepSizeRefusal(null);
        a.pinSamples();
        if (keepFit?.capped) {
          if (keepFit.size) {
            setSuggestedSizeCap(keepFit.size);
            setAwaiting('start');
            void a.tryOnSamples({ ...a.settings, size: keepFit.size });
          } else {
            setSuggestedSizeCap(null);
            setKeepSizeRefusal(unkeepableSizeMessage(desiredSize, null));
          }
          return;
        }
        setSuggestedSizeCap(null);
        setAwaiting('start');
        void a.tryOnSamples();
        return;
      }
      case 'sizing-fix':
        if (!a.sizingFix) return;
        setSizingFixesUsed(used => used + 1); setAwaiting('start'); setNote(null);
        {
          // A wider margin is remembered with the products that needed it, so the line can say why once the try ends.
          const before = a.version ? handBuiltSettingsOf(a.version) : null;
          const framings = a.trials.filter(t => !a.previousTrials.includes(t.refId)).flatMap(t => t.enlargementFraming ?? []);
          setWidening(a.sizingFix.margin !== undefined && before ? { from: before.margin, to: a.sizingFix.margin,
            size: before.size ?? HAND_BUILT_DEFAULTS.size, framings } : null);
        }
        a.retryWithSizingFix(a.sizingFix);
        return;
      case 'try-with-model':
        setAwaiting('start');
        a.tryWithModel();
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

  const activeSettings = chips.adjusted ? authoring.settings : (version ? handBuiltSettingsOf(version) : null) ?? authoring.settings;
  const activeSize = activeSettings?.size ?? HAND_BUILT_DEFAULTS.size;
  const { width: activeWidth, height: activeHeight } = activeSize;
  const activeShadow = activeSettings?.shadow ?? HAND_BUILT_DEFAULTS.shadow;
  const hasActiveLook = tried || Boolean(version);
  const currentKeepFit = useMemo(() => (
    hasActiveLook && keepPhotos.length > 0
      ? largestKeepableProjectMethodSize({ width: activeWidth, height: activeHeight }, keepPhotos, { shadow: activeShadow })
      : null
  ), [hasActiveLook, keepPhotos, activeWidth, activeHeight, activeShadow]);
  const checkKeepableChoice = (nextSize: Size, nextShadow: HandBuiltMethodSettings['shadow'] | undefined) => {
    if (!keepPhotos.length) return null;
    const fit = largestKeepableProjectMethodSize(nextSize, keepPhotos, {
      shadow: nextShadow ?? HAND_BUILT_DEFAULTS.shadow,
    });
    return fit.capped ? fit : null;
  };
  const guardedChips = useMemo(() => ({
    ...chips,
    revise: (next: HandBuiltMethodSettings, followsPhotos: boolean) => {
      const nextSize = next.size ?? HAND_BUILT_DEFAULTS.size;
      const capped = checkKeepableChoice(nextSize, next.shadow);
      if (capped) {
        setKeepSizeRefusal(unkeepableSizeMessage(nextSize, capped.size));
        return false;
      }
      setKeepSizeRefusal(null);
      return chips.revise(next, followsPhotos);
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- checkKeepableChoice closes over keepPhotos.
  }), [chips, keepPhotos]);

  // Without the model the authoring view is idle: a press would save nothing and never end.
  // A look whose size cannot be kept on this device is never offered as ready.
  const ready = step.kind === 'ready' && !committing && mayRun && !currentKeepFit?.capped;
  // Chips work once the first try has settled (or on a change of their own); never while the look is being saved.
  const canAdjust = !committing && mayRun && Boolean(version) && samples.length > 0
    && (step.kind === 'ready' || step.kind === 'stuck' || chips.busy);
  const adjust = (chip: LookChip) => {
    if (!canAdjust) return false;
    if (chip.kind === 'size') {
      const nextSize = chip.value === 'photos' ? (authoring.photoDefaults?.size ?? HAND_BUILT_DEFAULTS.size) : HAND_BUILT_SIZES[chip.value];
      const capped = checkKeepableChoice(nextSize, authoring.settings.shadow);
      if (capped) { setKeepSizeRefusal(unkeepableSizeMessage(nextSize, capped.size)); return false; }
    } else if (chip.kind === 'shadow' && chip.on) {
      const nextSize = authoring.settings.size ?? HAND_BUILT_DEFAULTS.size;
      const capped = checkKeepableChoice(nextSize, 'add');
      if (capped) { setKeepSizeRefusal(unkeepableSizeMessage(nextSize, capped.size)); return false; }
    }
    setKeepSizeRefusal(null);
    return chips.choose(chip);
  };
  const undoChange = () => { if (canAdjust) { setKeepSizeRefusal(null); chips.undo(); } };
  /**
   * A typed change: read on this device into whole settings, then made through the chips' own path (one change, one
   * try of the same samples, one Undo Change step). Null while the look cannot be changed; the reply says what happened.
   */
  const reviseByWords = (words: string): HandBuiltLookRevision | null => {
    if (!canAdjust) return null;
    const result = reviseHandBuiltLook({ words, settings: authoring.settings, photoSize: authoring.photoDefaults?.size });
    if (result.kind === 'undo') {
      if (chips.canUndo) { setKeepSizeRefusal(null); chips.undo(); return result; }
      return { kind: 'refusal', reply: COPY.nothingToUndo, suggestions: handBuiltLookSuggestions(authoring.settings) };
    }
    // Words that were only half understood change nothing here: they belong to Ask, whole.
    if (result.kind === 'change' && result.notFollowed !== null) return { kind: 'refusal', reply: HAND_BUILT_LOOK_WORDS_COPY.notUnderstood(result.notFollowed), suggestions: handBuiltLookSuggestions(authoring.settings) };
    if (result.kind === 'change') {
      const nextSize = result.settings.size ?? HAND_BUILT_DEFAULTS.size;
      const capped = checkKeepableChoice(nextSize, result.settings.shadow);
      if (capped) {
        const reply = unkeepableSizeMessage(nextSize, capped.size);
        setKeepSizeRefusal(reply);
        const suggestions = [
          ...(capped.size ? [keepableSizeSuggestionText(capped.size)] : []),
          ...handBuiltLookSuggestions(authoring.settings),
        ].slice(0, 3);
        return { kind: 'refusal', reply, suggestions };
      }
      setKeepSizeRefusal(null);
      chips.revise(result.settings, result.followsPhotos);
      return result;
    }
    if (result.kind === 'refusal' && keepPhotos.length > 0 && /too large/i.test(result.reply)) {
      const wanted = requestedTypedSize(words, activeSize);
      const fit = largestKeepableProjectMethodSize(wanted, keepPhotos, {
        shadow: authoring.settings.shadow,
        });
      if (fit.capped) {
        const reply = unkeepableSizeMessage(wanted, fit.size);
        setKeepSizeRefusal(reply);
        const suggestions = [
          ...(fit.size ? [keepableSizeSuggestionText(fit.size)] : []),
          ...result.suggestions,
        ].slice(0, 3);
        return { kind: 'refusal', reply, suggestions };
      }
    }
    return result;
  };
  // Settings changed in the dialog and left unsaved: only the four the chips show are taken, so the dialog's own
  // derived choices (logos, tone) never start a try on their own. The margin is taken only when the person set it there;
  // the dialog's automatic margin is measured on its own samples and would move the card's look unasked.
  const adoptSettings = (next: LookSettingsHandBack) => {
    if (committing || !version) return;
    const nextSize = next.size ?? authoring.settings.size ?? HAND_BUILT_DEFAULTS.size;
    const capped = checkKeepableChoice(nextSize, next.shadow);
    if (capped) { setKeepSizeRefusal(unkeepableSizeMessage(nextSize, capped.size)); return; }
    setKeepSizeRefusal(null);
    chips.adopt({ ...authoring.settings, size: next.size ?? authoring.settings.size,
      margin: next.marginSetByPerson ? next.margin : authoring.settings.margin, background: next.background, shadow: next.shadow });
  };
  const runCount = proposalRunIds(authoring.projectPhotoIds, leftAloneIds).length;
  // The button's words at the press, kept while the look is saved and the run starts: the photos left alone are read
  // again as the run starts, and the button must not rename itself ("on 5" to "on All 6") meanwhile.
  const [pressed, setPressed] = useState<{ readonly run: number; readonly total: number } | null>(null);
  const startingNow = start?.state === 'reading';
  useEffect(() => { if (!committing && !startingNow) setPressed(null); }, [committing, startingNow]);
  const applyToAll = async () => {
    if (!ready) return;
    // Nothing is saved for a run that would take no photo.
    if (!runCount) { setMessage(ALL_PHOTOS_LEFT_ALONE); return; }
    setPressed({ run: runCount, total: authoring.projectPhotoIds.length });
    setCommitting(true);
    saveStarted.current = false;
    lookSaved.current = false;
    await authoring.acceptSamples(authoring.remaining);
  };
  /** The model question was answered: the run the person already asked for goes on, unless they changed the look since or the card is hidden. */
  const goOnAfterModelAsk = (withoutModel: boolean) => {
    if (withoutModel) applyWithoutModel(); else dismissModelAsk();
    const asked = askedRun.current;
    if (suspended || !asked || !ready || asked.shown !== version) return;
    setPressed({ run: runCount, total: authoring.projectPhotoIds.length });
    setCommitting(true);
    void startRun(asked.saved, projectPhotoIdsRef.current);
  };
  // A refused accept (or a proof that cannot be made) says why and gives the button back.
  useEffect(() => {
    if (committing && !saveStarted.current && message === METHODS_COPY.saveRefused) setCommitting(false);
  }, [committing, message]);

  // The reason stays while the look still has the widened margin and nothing is being tried.
  const lookMargin = chips.adjusted ? authoring.settings.margin : version ? handBuiltSettingsOf(version)?.margin : undefined;
  const marginWhy = ((): MarginWhy | null => {
    // A size chosen here that no allowed margin fits: the same two ways on, or the card would only say that nothing came out.
    const refused = trials.filter(trial => !previousTrials.includes(trial.refId)).flatMap(trial => trial.enlargementFraming ?? []);
    if (chips.adjusted && chips.fresh && canAdjust && step.kind === 'stuck' && refused.length) {
      const { settings } = authoring, size = settings.size ?? HAND_BUILT_DEFAULTS.size;
      const tooLarge = { from: settings.margin, to: HAND_BUILT_MAX_MARGIN, size, framings: refused };
      const margin = settings.maxEnlargement === FILL_MORE_ENLARGEMENT ? null : fillMoreMargin(tooLarge);
      const smaller = smallerSizeChoice(tooLarge, chips.view.sizes, settings.maxEnlargement ?? HAND_BUILT_DEFAULTS.maxEnlargement);
      return margin === null && !smaller ? null : {
        percent: Math.round(settings.margin * 1000) / 10,
        fillMore: margin === null ? null : () => { chips.revise({ ...settings, maxEnlargement: FILL_MORE_ENLARGEMENT, margin }, chips.view.size === 'photos'); },
        smallerSize: smaller && { ...smaller, choose: () => { chips.revise({ ...settings, size: smaller.size }, false); } },
      };
    }
    if (!widening || step.kind === 'sizing-fix' || awaiting !== null || trialProgress !== null || chips.busy || committing) return null;
    if (lookMargin === undefined || Math.abs(lookMargin - widening.to) > 1e-6) return null;
    const percent = Math.round(widening.to * 1000) / 10;
    if (chips.adjusted) return { percent, fillMore: null, smallerSize: null };
    const followsPhotos = chips.view.size === 'photos';
    const margin = fillMoreMargin(widening);
    const smaller = smallerSizeChoice(widening, chips.view.sizes);
    return {
      percent,
      fillMore: margin === null ? null : () => {
        if (canAdjust) chips.revise({ ...authoring.settings, maxEnlargement: FILL_MORE_ENLARGEMENT, margin }, followsPhotos);
      },
      smallerSize: smaller && { ...smaller, choose: () => {
        if (canAdjust) chips.revise({ ...authoring.settings, size: smaller.size, margin: widening.from }, false);
      } },
    };
  })();

  const handoff = useMemo((): ProjectLookProposalHandoff => {
    // After a chip change the settings shown are the look, even before their try has finished.
    const tried = version && !chips.adjusted ? handBuiltSettingsOf(version) : null;
    return {
      sizeChoice: authoring.sizeChoice,
      samples: authoring.samples,
      settings: { ...(tried ?? authoring.settings), name: '', request: NEW_LOOK_SETTINGS.request },
    };
  }, [version, chips.adjusted, authoring.sizeChoice, authoring.samples, authoring.settings]);

  const keepSizeNote = currentKeepFit?.capped
    ? unkeepableSizeMessage(activeSize, currentKeepFit.size)
    : keepSizeRefusal
      ?? (suggestedSizeCap && (tried || version) && sameProjectMethodSize(activeSize, suggestedSizeCap)
        ? keepableSizeSuggestionNote(suggestedSizeCap)
        : null);
  const displayMessage = [message, keepSizeNote].filter(Boolean).join(' ') || null;

  return {
    availability,
    authoring,
    step,
    note,
    message: displayMessage,
    keepSizeNote,
    suggestedSizeCap,
    /** The look cannot run here without the model, and it is not here: the page's question stands in the button's place. */
    waitsForModel: !modelReady && (plainPhotos === 'needs' || samplesNeedModel),
    asksForModel,
    goOnAfterModelAsk,
    appliesWithoutModel,
    ready,
    committing,
    starting: start?.state === 'reading' ? start : null,
    runCount,
    /** The automatic sizing fix is still to come: a sample refused for enlarging its product is retried, not a result. */
    sizingFixAhead: !chips.adjusted && Boolean(authoring.sizingFix) && sizingFixesUsed < PROPOSAL_MAX_SIZING_FIXES,
    /** Set from the press of Use This Look until the run has started (or the press was refused): the counts it named. */
    pressed,
    applyToAll,
    handoff,
    chips: guardedChips,
    canAdjust,
    adjust,
    undoChange,
    reviseByWords,
    adoptSettings,
    marginWhy,
  };
}

