import { useEffect, useId, useRef, useState, type CSSProperties, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { SavedCapability } from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  BRAND_MARK_RULES,
  buildApprovedMarginTextSetting,
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { setMethodCapabilityBindingEnabled } from '@/lib/automation/generalImage/methodRecipeProtocol';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { parseCssColorInput } from '@/lib/color/color';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { Size } from '@/lib/marketplace/types';
import { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import { ProjectMethodCapabilitySteps } from './ProjectMethodCapabilitySteps';
import { ProjectMethodEngineCard, useProjectMethodAuthoringConnection, type ProjectMethodEngineCardProps } from './ProjectMethodEngineCard';
import { reviseHandBuiltLook } from './handBuiltLookWords';
import { HAND_BUILT_LOOK_WORDS_COPY } from './handBuiltLookWordsCopy';
import { MethodValueGlyph, ProjectMethodLogoControl } from './ProjectMethodLogoControl';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_MAX_EDGE, HAND_BUILT_MAX_ENLARGEMENT_DEFAULT, HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN, HAND_BUILT_SIZES, HAND_BUILT_WHEN_TOO_SMALL_DEFAULT, handBuiltSizeIssue, validHandBuiltBackground, validHandBuiltEdge,
  type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { muchSmallerProjectMethodPhotos, representativeProjectMethodSize, sameProjectMethodSize, smallerProjectMethodPhotos } from './projectMethodSizing';
import { PROJECT_METHOD_EDIT_COPY as EDIT_COPY } from './projectMethodEditCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY } from './projectMethodsStyles';
import { ChevronDown } from 'lucide-react';
import { ENERGY_REST, energyView } from '@/ui/primitives/energy';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';
import { NumberInput } from '@/ui/primitives/NumberInput';
import { Select } from '@/ui/primitives/Select';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { FormRow, FormSection } from './ProjectMethodFormRows';

/**
 * Per project, the look typed words were last read against and the look they made. Kept outside the component so a
 * trip to the sample check and Back does not lose it. Request and name are left out: the words live in the request.
 */
const typedWordsApplied = new Map<string, { readonly from: HandBuiltMethodSettings; readonly made: string }>();
/** The parts of the look that differ between two settings, in the words a person uses for them. */
function undoneParts(now: HandBuiltMethodSettings, before: HandBuiltMethodSettings): string[] {
  return [
    now.background.toLowerCase() !== before.background.toLowerCase() ? 'background' : '',
    now.size?.width !== before.size?.width || now.size?.height !== before.size?.height ? 'size' : '',
    Math.abs(now.margin - before.margin) >= 0.0005 ? 'room' : '',
    now.shadow !== before.shadow ? 'shadow' : '',
    (now.logos?.policy ?? 'keep') !== (before.logos?.policy ?? 'keep') ? 'corner logos' : '',
  ].filter(Boolean);
}

function lookKey(settings: HandBuiltMethodSettings): string {
  const { request: _request, name: _name, ...look } = settings;
  return JSON.stringify(look, (_key, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
}

interface Props extends Omit<ProjectMethodEngineCardProps, 'engine' | 'request' | 'onUseOnDevice' | 'actionHost'> {
  readonly settings: HandBuiltMethodSettings;
  readonly engineBusy: boolean;
  readonly startingTrial?: boolean;
  readonly waitingForLogos?: boolean;
  readonly blockedReason: string | null;
  readonly onSettingsChange: (settings: HandBuiltMethodSettings) => void;
  readonly onTry: () => void;
  /** The dialog footer's slot: the one primary and the sample-check status live there, not in the form. */
  readonly footerHost?: HTMLElement | null;
  readonly onUseOnDevice: () => void;
  readonly onReturnToResults?: () => void;
  readonly localOnly?: boolean;
  readonly showLogoSettings?: boolean;
  readonly photoSize?: Size;
  readonly exactPhotoSize?: boolean;
  readonly measuredMargin?: boolean;
  readonly measuringMargin?: boolean;
  readonly sampleCheckStatus?: string;
  readonly sizeScope?: readonly Size[];
  readonly onUsePhotoSize?: () => void;
  readonly onLogosEdited?: () => void;
  readonly markSet?: BrandMarkSet | null;
  readonly markScopeLabel?: string;
  readonly firstSample?: LibraryDocumentRef;
  readonly capabilityProofs?: Readonly<Record<string, SavedCapability>>;
  readonly capabilityUpdatedAt?: Readonly<Record<string, number>>;
  readonly lookVersion?: number;
  readonly proofSampleCount?: number;
}

function marginPercent(margin: number) {
  return Math.round(margin * 1000) / 10;
}

function backgroundName(background: string): string {
  if (background.toLowerCase() === '#ffffff') return COPY.white;
  if (background.toLowerCase() === '#f2f2f2') return COPY.lightGrey;
  return background.toUpperCase();
}

function logoPolicySummary(logos: HandBuiltMethodSettings['logos']): string | null {
  if (!logos || logos.policy === 'keep') return null;
  if (logos.policy === 'remove') return COPY.logoSummaryRemoved;
  if (logos.mark.placement === 'surface-quad') return COPY.logoSummaryMatched;
  return COPY.logoSummaryReplaced(COPY.logoCornersLower[logos.mark.corner]);
}

function marginTextSummary(marginText: HandBuiltMethodSettings['marginText']): string | null {
  if (typeof marginText !== 'object' || marginText.marks.length === 0) return null;
  return COPY.marginTextSummaryApproved(marginText.marks.length);
}

export function projectMethodSettingsSummary(settings: HandBuiltMethodSettings): string {
  const { width, height } = settings.size ?? HAND_BUILT_DEFAULTS.size;
  return COPY.handSummary(
    backgroundName(settings.background),
    marginPercent(settings.margin),
    settings.shadow,
    settings.anchorClipped === true,
    width,
    height,
    logoPolicySummary(settings.logos),
    marginTextSummary(settings.marginText),
    settings.referenceTone !== undefined,
  );
}

export function projectMethodSettingsName(settings: HandBuiltMethodSettings): string {
  const { width, height } = settings.size ?? HAND_BUILT_DEFAULTS.size;
  return COPY.handName(backgroundName(settings.background), marginPercent(settings.margin), width, height);
}

/**
 * Prepares a saved look's settings for Edit Look: clears an app-generated name so it follows changed settings, while
 * keeping any name the person typed.
 */
export function editableLookSettings(
  previous: HandBuiltMethodSettings,
  savedMargin: unknown,
  fromTeach: boolean,
): HandBuiltMethodSettings {
  const withSavedMargin = typeof savedMargin === 'number' ? { ...previous, margin: savedMargin } : previous;
  const trimmedName = previous.name.trim();
  const isAppGenerated = trimmedName === projectMethodSettingsName(previous)
    || trimmedName === projectMethodSettingsName(withSavedMargin);
  const nextSettings = fromTeach ? withSavedMargin : previous;
  return isAppGenerated ? { ...nextSettings, name: '' } : nextSettings;
}

const INPUT = FIELD_CLASS.panel;
/** The send button's accessible name; it applies the typed description and tries the samples with it. */
const REQUEST_SEND_LABEL = 'Apply description';
const REQUEST_LAUNCH_MS = MOTION_MS.enter;
/** The spark at the arrow's tip: Ask's four-point spark, drawn at half size on the 16-unit grid. */
const REQUEST_SPARK_PATH = 'M8 2.25Q8.9 7.1 13.75 8Q8.9 8.9 8 13.75Q7.1 8.9 2.25 8Q7.1 7.1 8 2.25Z';

function RequestSendGlyph({ glyphRef }: { readonly glyphRef: Ref<SVGSVGElement> }) {
  return <svg aria-hidden="true" data-project-method-request-send-glyph="true" fill="none" height="16" ref={glyphRef} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" viewBox="0 0 16 16" width="16">
    <path d="M7 14V5.5" />
    <path d="M3.5 8.5 7 5l3.5 3.5" />
    <path d={REQUEST_SPARK_PATH} fill="currentColor" transform="translate(12.5 3.5) scale(0.5) translate(-8 -8)" />
  </svg>;
}

/** The launch right after a direct send: the arrow travels up and fades, then returns. Nothing moves under reduced motion. */
export function launchRequestSendGlyph(glyph: SVGSVGElement | null): boolean {
  let still = false;
  try { still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { still = false; }
  if (!glyph || typeof glyph.animate !== 'function' || still) return false;
  glyph.animate([
    { transform: 'translateY(0)', opacity: 1 },
    { transform: 'translateY(-8px)', opacity: 0, offset: 0.6 },
    { transform: 'translateY(4px)', opacity: 0, offset: 0.61 },
    { transform: 'translateY(0)', opacity: 1 },
  ], { duration: REQUEST_LAUNCH_MS, easing: MOTION_EASE.out });
  return true;
}

const NO_REFERENCE = '__none__';
const SIZE_PRESETS = Object.entries(HAND_BUILT_SIZES);

export function ProjectMethodRequest({ settings, engineBusy, startingTrial = false, waitingForLogos = false, blockedReason, onSettingsChange, onTry, footerHost, onUseOnDevice, onReturnToResults, localOnly, showLogoSettings, photoSize, exactPhotoSize, measuredMargin, measuringMargin, sampleCheckStatus, sizeScope, onUsePhotoSize, onLogosEdited, markSet, markScopeLabel, firstSample, capabilityProofs, capabilityUpdatedAt, lookVersion, proofSampleCount, ...engineProps }: Props) {
  const engine = useProjectMethodAuthoringConnection(!localOnly);
  const canWrite = !localOnly && engine.client !== null && engine.canReserve;
  const blockedReasonId = useId();
  const requestFieldId = useId();
  const sendGlyph = useRef<SVGSVGElement>(null);
  const anchorHelpId = useId();
  const sizeHelpId = useId();
  const sizeErrorId = useId();
  const largerSizeId = useId();
  const smallerResultId = useId();
  const marginMeasuringId = useId();
  const backgroundErrorId = useId();
  const backgroundBriefId = useId();
  const referenceStatusId = useId();
  const [referenceStatus, setReferenceStatus] = useState<{ photoId: string; state: 'reading' | 'unavailable' } | null>(null);
  const referenceRequest = useRef(0);
  useEffect(() => () => { referenceRequest.current++; }, []);
  const latestSettings = useRef({ settings, onSettingsChange });
  latestSettings.current = { settings, onSettingsChange };
  const { project, readSource } = engineProps;
  const referencePhotos = projectMethodPhotos(project);
  const savedReferenceId = settings.referenceTone?.tone.photoId;
  const referenceChoice = referenceStatus?.photoId ?? savedReferenceId ?? '';
  const referenceNotice = referenceStatus
    ? referenceStatus.state === 'reading' ? COPY.referenceToneReading : COPY.referenceToneUnavailable
    : settings.referenceTone?.tone.linearRgb === null ? COPY.referenceToneExposureOnly : null;
  const selectReference = async (photoId: string) => {
    const request = ++referenceRequest.current;
    if (!photoId) {
      setReferenceStatus(null);
      onSettingsChange({ ...settings, referenceTone: undefined });
      return;
    }
    setReferenceStatus({ photoId, state: 'reading' });
    try {
      const [{ measureLocalProjectReferenceTone }, source] = await Promise.all([
        import('@/lib/automation/generalImage/methodLocalRunner'),
        readSource(project, photoId),
      ]);
      if (request !== referenceRequest.current) return;
      const referenceTone = await measureLocalProjectReferenceTone(photoId, source, markSet);
      if (request !== referenceRequest.current) return;
      if (referenceTone) {
        const latest = latestSettings.current;
        latest.onSettingsChange({ ...latest.settings, referenceTone });
        setReferenceStatus(null);
        return;
      }
    } catch {
      if (request !== referenceRequest.current) return;
    }
    setReferenceStatus({ photoId, state: 'unavailable' });
  };
  const [editingCustomSize, setEditingCustomSize] = useState(false);
  const hasDetectedMark = (markSet?.templates.length ?? 0) > 0;
  const hasExplicitLogoPolicy = settings.logos !== undefined && settings.logos.policy !== 'keep';
  const scopePhotoCount = sizeScope !== undefined
    ? sizeScope.length
    : markSet && markSet.photos > 0
      ? (markSet.distinctPhotos ?? markSet.photos)
      : engineProps.project.documents.length > 0
        ? engineProps.project.documents.length
        : undefined;
  const tooFewPhotosForLogos = (scopePhotoCount !== undefined && scopePhotoCount < BRAND_MARK_RULES.minimumWitnesses)
    || (markSet !== null && markSet !== undefined && markSet.photos > 0 && (markSet.distinctPhotos ?? markSet.photos) < BRAND_MARK_RULES.minimumWitnesses);
  const [logoSectionOpened, setLogoSectionOpened] = useState(hasExplicitLogoPolicy);
  const [replaceOpen, setReplaceOpen] = useState(settings.logos?.policy === 'replace');
  const [logoErrorId, setLogoErrorId] = useState<string | undefined>(undefined);
  const showLogoControl = showLogoSettings || hasDetectedMark || hasExplicitLogoPolicy || logoSectionOpened;
  useEffect(() => {
    if (hasExplicitLogoPolicy) setLogoSectionOpened(true);
  }, [hasExplicitLogoPolicy]);
  useEffect(() => {
    if (!showLogoControl) setLogoErrorId(undefined);
  }, [showLogoControl]);
  const size = settings.size ?? HAND_BUILT_DEFAULTS.size;
  const maxEnlargement = settings.maxEnlargement ?? HAND_BUILT_MAX_ENLARGEMENT_DEFAULT;
  const whenTooSmall = settings.whenTooSmall ?? HAND_BUILT_WHEN_TOO_SMALL_DEFAULT;
  const approvedMarginMarks = typeof settings.marginText === 'object' ? settings.marginText.marks : [];
  const boundCapabilities = settings.capabilities ?? [];
  const [actionError, setActionError] = useState<{ readonly text: string; readonly lookVersion: number | undefined } | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const failAction = (text: string) => {
    if (mounted.current) setActionError({ text, lookVersion });
  };
  const removeApprovedMarginMark = (sha256: string) => {
    const remaining = approvedMarginMarks.filter(mark => mark.sha256 !== sha256);
    if (remaining.length === 0) {
      setActionError(null);
      onSettingsChange({ ...settings, marginText: 'check' });
      return;
    }
    void buildApprovedMarginTextSetting(remaining)
      .then(next => {
        const latest = latestSettings.current;
        setActionError(null);
        latest.onSettingsChange({ ...latest.settings, marginText: next });
      })
      .catch(() => failAction(EDIT_COPY.marginMarkNotRemoved));
  };
  const toggleBoundCapability = (capabilityId: string, enabled: boolean) => {
    const target = boundCapabilities.find(cap => cap.capabilityId === capabilityId);
    if (!target) return;
    void setMethodCapabilityBindingEnabled(target, enabled)
      .then(updated => {
        const latest = latestSettings.current;
        setActionError(null);
        latest.onSettingsChange({
          ...latest.settings,
          capabilities: (latest.settings.capabilities ?? []).map(cap => (cap.capabilityId === capabilityId ? updated : cap)),
        });
      })
      .catch(() => failAction(EDIT_COPY.stepNotChanged));
  };
  const removeBoundCapability = (capabilityId: string) => {
    const remaining = boundCapabilities.filter(cap => cap.capabilityId !== capabilityId);
    onSettingsChange({
      ...settings,
      capabilities: remaining.length > 0 ? remaining : undefined,
    });
  };
  const preset = SIZE_PRESETS.find(([, value]) => value.width === size.width && value.height === size.height);
  // Choosing an alias for the automatic size resolves back to "photos", so arrows could keep landing on the alias.
  const sizeOptions = photoSize ? SIZE_PRESETS.filter(([, value]) => !sameProjectMethodSize(photoSize, value)) : SIZE_PRESETS;
  const selectedSize = editingCustomSize ? 'custom' : photoSize && sameProjectMethodSize(photoSize, size) ? 'photos' : preset?.[0] ?? 'custom';
  const photoSizeLabel = photoSize
    ? (exactPhotoSize
      ? COPY.sameAsPhotos
      : sizeScope?.some(photo => sameProjectMethodSize(photo, photoSize))
        ? COPY.mostPhotosSize
        : COPY.fittedToPhotos)(photoSize.width, photoSize.height)
    : null;
  const smallerCount = sizeScope ? smallerProjectMethodPhotos(sizeScope, size).length : 0;
  const showTooSmallChoice = !handBuiltSizeIssue(size) && (smallerCount > 0 || settings.whenTooSmall === 'keep-size');
  const shrunkPhotos = sizeScope ? muchSmallerProjectMethodPhotos(sizeScope, size) : [];
  const shrunkOrigin = representativeProjectMethodSize(shrunkPhotos);
  const sizeIssue = handBuiltSizeIssue(size);
  const sizeNoticeIds = [!sizeIssue && smallerCount ? largerSizeId : null, !sizeIssue && shrunkPhotos.length && shrunkOrigin ? smallerResultId : null].filter(Boolean).join(' ') || undefined;
  const backgroundValid = validHandBuiltBackground(settings.background);
  const backgroundConflictsWithBrief = backgroundValid && settings.background.toLowerCase() !== HAND_BUILT_DEFAULTS.background
    && mapProjectBriefRules(engineProps.project.brief).protectWhiteBackground;
  const sizeError = sizeIssue === 'edge' ? COPY.sizeInvalid : sizeIssue === 'area' ? COPY.sizeArea : null;
  const tryDescription = blockedReason ? blockedReasonId : sizeError ? sizeErrorId : !backgroundValid ? backgroundErrorId : referenceStatus ? referenceStatusId : showLogoControl ? logoErrorId : undefined;
  const onDeviceDetails = useRef<HTMLDetailsElement>(null);
  const marginSlider = useRef<HTMLDivElement>(null);
  const settingsTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (showLogoSettings) settingsTitle.current?.focus();
  }, [showLogoSettings]);
  const useOnDevice = () => {
    if (onDeviceDetails.current) onDeviceDetails.current.open = true;
    marginSlider.current?.focus();
    onUseOnDevice();
  };
  // The suggested description is a placeholder, never text the look is built from or the engine is sent.
  const typedRequest = settings.request === COPY.requestDefault || settings.request === COPY.requestDefaultBefore || settings.request === COPY.requestPlaceholder ? '' : settings.request;
  // Only words typed here are read: a saved look's stored description is not a request to change it.
  const [typedHere, setTypedHere] = useState(false);
  const typedWords = typedHere ? typedRequest.trim() : '';
  // The typed words as last read on this device, and the line that repeats them back.
  const [readBack, setReadBack] = useState<{ readonly words: string; readonly line: string; /** Words it did not follow are named first: only the next press makes the rest. */ readonly waits?: true } | null>(null);
  // Settings the typed words replaced: once the new ones arrive, the samples are tried with them.
  const [tryAfter, setTryAfter] = useState<HandBuiltMethodSettings | null>(null);
  useEffect(() => {
    if (!tryAfter || settings === tryAfter) return;
    setTryAfter(null);
    onTry();
  }, [tryAfter, settings, onTry]);
  const applyWords = (next: HandBuiltMethodSettings, from: HandBuiltMethodSettings) => {
    // A typed logo choice is the person's own, like choosing it in Corner Logos: the automatic one no longer overrides it.
    if ((next.logos?.policy ?? 'keep') !== (settings.logos?.policy ?? 'keep')) {
      onLogosEdited?.();
      if (next.logos?.policy !== 'replace') setReplaceOpen(false);
    }
    typedWordsApplied.set(project.id, { from, made: lookKey(next) });
    setTryAfter(settings);
    onSettingsChange({ ...next, request: settings.request });
  };
  const tryWithWords = () => {
    if (localOnly || !typedWords || (readBack?.words === typedWords && !readBack.waits)) { onTry(); return; }
    // The description holds the whole look: when the look is still what earlier words made of it, the edited words are
    // read against the look before them, so "a bit more room" is one step however often the sentence is edited.
    const applied = typedWordsApplied.get(project.id);
    const from = applied && applied.made === lookKey(settings) ? { ...applied.from, request: settings.request } : settings;
    const revision = reviseHandBuiltLook({ words: typedWords, settings: from, photoSize });
    if (revision.kind === 'change') {
      if (revision.notFollowed !== null && readBack?.words !== typedWords) {
        setReadBack({ words: typedWords, waits: true, line: HAND_BUILT_LOOK_WORDS_COPY.halfFollowed(revision.notFollowed, revision.understood.toLowerCase(), COPY.tryOnSamples) });
        return;
      }
      setReadBack({ words: typedWords, line: revision.notes.length ? `${revision.understood}. ${revision.notes.join(' ')}` : revision.understood });
      applyWords(revision.settings, from);
      if (revision.followsPhotos) onUsePhotoSize?.();
      return;
    }
    if (revision.kind === 'undo') { onTry(); return; }
    const undone = from === settings ? [] : undoneParts(settings, from);
    // Words dropped from the description put back what they had changed: say which part, never do it quietly.
    setReadBack({ words: typedWords, line: undone.length ? `Put back the ${undone.join(', ')} the earlier words changed.` : revision.reply });
    // Nothing to change tries the look as it is; words it could not use wait for an edit, or a second click to try anyway.
    if (revision.reply !== HAND_BUILT_LOOK_WORDS_COPY.nothingChanged) return;
    if (from === settings) onTry();
    // The edited words ask for nothing beyond the look before the earlier words: that look is the one tried.
    else applyWords(from, from);
  };
  const [engineActionHost, setEngineActionHost] = useState<HTMLElement | null>(null);
  const inFooter = Boolean(footerHost);
  const engineCard = __AGENTIC_PROVIDERS__ && !localOnly ? <ProjectMethodEngineCard {...engineProps} actionHost={inFooter && canWrite ? engineActionHost : null}
    engine={engine} key="engine" onUseOnDevice={useOnDevice} request={typedRequest} /> : null;
  // One main button per state: when the engine can write the look, its action is the primary and trying the on-device
  // settings is a plain button beside them.
  const tryButton = <button aria-describedby={tryDescription} className={`${canWrite ? BUTTON : PRIMARY} w-fit`}
    disabled={engineBusy || startingTrial || tryDescription !== undefined} onClick={tryWithWords} type="button">
    {waitingForLogos ? COPY.checkingLogosBeforeTry : COPY.tryOnSamples}
  </button>;
  const blockedNote = blockedReason ? <p className="text-[12px] text-secondary" id={blockedReasonId}>{blockedReason}</p> : null;
  // In the dialog the one primary sits in the pinned footer, with the sample-check status on its left; alone, it stays in the form.
  const tryAction = inFooter && !canWrite ? null : <div className="flex flex-wrap items-center gap-2">{tryButton}{inFooter ? null : blockedNote}</div>;
  const statusLine = sampleCheckStatus ? <p className="text-[11px] tabular-nums text-secondary" data-project-method-sample-readiness="true" id={marginMeasuringId} role="status">{sampleCheckStatus}</p> : null;
  const footerPortal = footerHost ? createPortal(<div className="flex w-full flex-wrap items-center justify-between gap-3" data-project-method-request-footer="true">
    <div className="grid min-w-0 gap-0.5">{statusLine}{blockedNote}</div>
    {canWrite && engineCard ? <div className="flex flex-wrap gap-2" data-project-method-engine-action="true" ref={setEngineActionHost} /> : tryButton}
  </div>, footerHost) : null;
  const description = localOnly ? null : <div className="grid gap-1" key="description">
    <label className="text-[12px] text-primary" htmlFor={requestFieldId}>{COPY.requestLabel}</label>
    {/* One raised surface holds the field and its send. Focus lights the surface with the shared field ring, not the bare field; while the
        request is worked on the surface's border carries the energy edge (not Ask's own work, so ask is false). */}
    <div className="focus-ring-within relative grid rounded-panel bg-control-fill transition-shadow duration-150 ease-pro hover:bg-control-fill-hover motion-reduce:transition-none"
      data-project-method-request-surface="true" data-project-method-request-working={engineBusy ? 'true' : undefined}>
      <EnergyEdge view={engineBusy ? energyView('working') : ENERGY_REST} shape="frame" size="small" ask={false}
        style={{ '--energy-reach': '3px' } as CSSProperties}
        className="[&_[data-energy-ring=core]]:![--energy-ring-out:1px] [&_[data-energy-ring=core]]:![--energy-ring-width:2px] [&_[data-energy-ring=core]]:rounded-[calc(var(--radius-panel)+1px)] [&_[data-energy-ring=bloom]]:![--energy-ring-out:4px] [&_[data-energy-ring=bloom]]:![--energy-ring-width:3px] [&_[data-energy-ring=bloom]]:rounded-[calc(var(--radius-panel)+4px)]" />
      <textarea className="min-h-16 resize-none rounded-panel bg-transparent px-2 pb-9 pt-1.5 text-[12px] text-primary outline-none placeholder:text-muted disabled:cursor-default disabled:text-muted" id={requestFieldId} maxLength={500} disabled={engineBusy}
        onChange={event => { setTypedHere(true); onSettingsChange({ ...settings, request: event.currentTarget.value }); }} placeholder={COPY.requestPlaceholder} value={typedRequest} />
      <Tooltip content={REQUEST_SEND_LABEL} side="top">
        <button aria-label={REQUEST_SEND_LABEL} className="focus-ring ask-focus-ring absolute bottom-1.5 right-1.5 inline-flex h-7 w-7 items-center justify-center rounded-full bg-transparent text-muted transition-[background-color,color] duration-150 ease-pro enabled:bg-ask-action enabled:text-on-ask-action enabled:hover:bg-ask-action-hover disabled:cursor-default motion-reduce:transition-none"
          data-project-method-request-send="true" disabled={engineBusy || startingTrial || tryDescription !== undefined || !typedWords}
          onClick={() => { launchRequestSendGlyph(sendGlyph.current); tryWithWords(); }} type="button">
          <RequestSendGlyph glyphRef={sendGlyph} />
        </button>
      </Tooltip>
    </div>
    {readBack && readBack.words === typedWords
      ? <p className="text-[11px] text-secondary" data-project-method-request-understood="true" role="status">{readBack.line}</p> : null}
  </div>;
  const sizeChoices = [
    ...(photoSize && photoSizeLabel ? [{ value: 'photos', label: photoSizeLabel }] : []),
    ...sizeOptions.map(([id, { width, height }]) => ({ value: id, label: width === height ? COPY.squareSize(width) : COPY.portraitSize(width, height) })),
    { value: 'custom', label: COPY.customSize },
  ];
  const [enlargementOpen, setEnlargementOpen] = useState(false);
  const handForm = <div className="grid gap-6" data-project-method-hand-choice="true">
    <fieldset className="m-0 grid min-w-0 gap-6 border-0 p-0" disabled={engineBusy}>
      {showLogoControl ? (
        <ProjectMethodLogoControl
          backgroundHex={backgroundValid ? settings.background : HAND_BUILT_DEFAULTS.background}
          disabled={engineBusy}
          firstSample={firstSample}
          logos={settings.logos}
          margin={settings.margin}
          markScopeLabel={markScopeLabel}
          markSet={markSet}
          maxEnlargement={maxEnlargement}
          onChange={logos => {
            setLogoSectionOpened(true);
            onLogosEdited?.();
            onSettingsChange({ ...settings, logos });
          }}
          onErrorIdChange={setLogoErrorId}
          onReplaceOpenChange={setReplaceOpen}
          replaceOpen={replaceOpen}
          targetSize={sizeIssue ? HAND_BUILT_DEFAULTS.size : size}
          tooFewPhotos={tooFewPhotosForLogos}
          whenTooSmall={whenTooSmall}
        />
      ) : null}
      <FormSection title={COPY.sectionSizeAndMargin}>
        <FormRow label={COPY.resultSizeLabel}>
          <div aria-describedby={sizeNoticeIds} className="w-fit max-w-full" role="group" aria-label={COPY.resultSizeLabel}>
            <Select className="w-72 max-w-full" disabled={engineBusy} label={COPY.resultSizeLabel} onChange={choice => {
              const selection = SIZE_PRESETS.find(([id]) => id === choice);
              setEditingCustomSize(choice === 'custom');
              if (choice === 'photos') onUsePhotoSize?.();
              else if (selection) onSettingsChange({ ...settings, size: selection[1] });
            }} options={sizeChoices} value={selectedSize} />
          </div>
          {!sizeIssue && smallerCount ? <p className="text-[11px] text-secondary" id={largerSizeId} role="status">{COPY.largerSizeWarning(smallerCount)}</p> : null}
          {!sizeIssue && shrunkPhotos.length && shrunkOrigin ? <p className="text-[11px] text-secondary" id={smallerResultId} role="status">
            {COPY.smallerThanOriginalPhotos(shrunkPhotos.length, shrunkOrigin.width, shrunkOrigin.height, size.width, size.height)}
          </p> : null}
        </FormRow>
        {selectedSize === 'custom' ? <FormRow label={COPY.customSize}>
          <div className="flex flex-wrap items-center gap-3">
            {([['width', COPY.sizeWidth], ['height', COPY.sizeHeight]] as const).map(([axis, label]) => (
              <div className="w-40" key={axis}>
                <NumberInput
                  aria-describedby={sizeError ? `${sizeHelpId} ${sizeErrorId}` : sizeHelpId}
                  aria-invalid={!validHandBuiltEdge(size[axis]) || sizeIssue === 'area'}
                  disabled={engineBusy}
                  label={label}
                  max={HAND_BUILT_MAX_EDGE}
                  min={1}
                  onChange={event => onSettingsChange({ ...settings, size: { ...size, [axis]: event.currentTarget.valueAsNumber } })}
                  step={1}
                  value={Number.isNaN(size[axis]) ? '' : size[axis]}
                />
              </div>
            ))}
          </div>
          <p className="text-[11px] text-secondary" id={sizeHelpId}>{COPY.sizeRange(HAND_BUILT_MAX_EDGE)}</p>
          {sizeError ? <p className="text-[11px] text-secondary" id={sizeErrorId} role="status">{sizeError}</p> : null}
        </FormRow> : null}
        {showTooSmallChoice ? (
          <FormRow data-project-method-when-too-small="true" label={COPY.whenTooSmallTitle}>
            <div className="w-fit max-w-full">
              <ToggleGroup
                items={[{ value: 'needs-check', label: COPY.whenTooSmallAsk }, { value: 'keep-size', label: COPY.whenTooSmallKeepSize }]}
                label={COPY.whenTooSmallTitle}
                onValueChange={value => { if (value === 'needs-check' || value === 'keep-size') onSettingsChange({ ...settings, whenTooSmall: value }); }}
                value={whenTooSmall}
              />
            </div>
          </FormRow>
        ) : null}
        {!sizeIssue ? (
          <FormRow data-project-method-enlargement="true" label={COPY.enlargementRowLabel}>
            <div className="flex min-h-7 flex-wrap items-center gap-x-2 text-[11px] text-secondary">
              <span>{COPY.enlargementSummary(COPY.enlargementValue(maxEnlargement))}</span>
              <button aria-expanded={enlargementOpen} className="focus-ring inline-flex items-center gap-0.5 rounded text-secondary transition-colors duration-150 ease-pro hover:text-primary"
                onClick={() => setEnlargementOpen(open => !open)} type="button">
                {COPY.enlargementAdjust}
                <ChevronDown aria-hidden="true" className={`h-3 w-3 transition-transform duration-150 ease-pro ${enlargementOpen ? 'rotate-180' : ''}`} />
              </button>
            </div>
            {enlargementOpen ? (
              <div className="flex items-center gap-3 text-[11px] text-secondary">
                <MethodValueGlyph
                  disabled={engineBusy}
                  kind="scale"
                  label={COPY.enlargementSliderLabel}
                  valueText={COPY.enlargementValue(maxEnlargement)}
                  max={GENERAL_IMAGE_METHOD_MARK_LIMITS.maxEnlargement}
                  min={GENERAL_IMAGE_METHOD_MARK_LIMITS.minEnlargement}
                  onChange={value => onSettingsChange({ ...settings, maxEnlargement: Math.round(value * 100) / 100 })}
                  step={0.05}
                  value={maxEnlargement}
                />
                <span aria-hidden="true" className="tabular-nums">{COPY.enlargementValue(maxEnlargement)}</span>
              </div>
            ) : null}
          </FormRow>
        ) : null}
        <FormRow label={COPY.margin}>
          <div className="flex items-center gap-3">
            <MethodValueGlyph
              disabled={engineBusy}
              kind="margin"
              label={COPY.margin}
              describedBy={measuringMargin && sampleCheckStatus ? marginMeasuringId : undefined}
              thumbRef={marginSlider}
              valueText={COPY.marginValue(marginPercent(settings.margin))}
              max={HAND_BUILT_MAX_MARGIN * 100}
              min={HAND_BUILT_MIN_MARGIN * 100}
              onChange={value => onSettingsChange({ ...settings, margin: Math.round(value * 10) / 1000 })}
              step={0.5}
              value={marginPercent(settings.margin)}
            />
            <span aria-hidden="true" className="text-[11px] tabular-nums text-secondary">{COPY.marginValue(marginPercent(settings.margin))}</span>
          </div>
        </FormRow>
      </FormSection>
      <FormSection title={COPY.sectionBackgroundAndShadow}>
        <FormRow label={COPY.background}>
          <div aria-describedby={backgroundConflictsWithBrief ? backgroundBriefId : undefined} aria-label={COPY.background} className="grid min-w-0 gap-1.5" role="group">
            <div className="flex flex-wrap items-center gap-3">
              <ToggleGroup
                items={[{ value: '#ffffff', label: COPY.white }, { value: '#f2f2f2', label: COPY.lightGrey }]}
                label={COPY.backgroundTone}
                onValueChange={value => onSettingsChange({ ...settings, background: value })}
                value={settings.background.toLowerCase()}
              />
              <div className="flex items-center gap-2">
                <ColorSwatch hideLabel label={COPY.pickBackground}
                  onChange={value => onSettingsChange({ ...settings, background: value })}
                  value={backgroundValid ? settings.background.toLowerCase() : HAND_BUILT_DEFAULTS.background} />
                <input aria-describedby={backgroundValid ? undefined : backgroundErrorId} aria-invalid={!backgroundValid} aria-label={COPY.backgroundHex}
                  className={`${INPUT} w-24 font-mono`} maxLength={64}
                  onBlur={() => {
                    const parsed = parseCssColorInput(settings.background);
                    if (parsed && parsed !== settings.background) onSettingsChange({ ...settings, background: parsed });
                  }}
                  onChange={event => onSettingsChange({ ...settings, background: event.currentTarget.value })}
                  onKeyDown={event => {
                    if (event.key !== 'Enter') return;
                    const parsed = parseCssColorInput(settings.background);
                    if (parsed && parsed !== settings.background) {
                      event.preventDefault();
                      onSettingsChange({ ...settings, background: parsed });
                    }
                  }}
                  onPaste={event => {
                    const parsed = parseCssColorInput(event.clipboardData.getData('text'));
                    if (!parsed) return;
                    event.preventDefault();
                    onSettingsChange({ ...settings, background: parsed });
                  }}
                  spellCheck={false} type="text" value={settings.background} />
              </div>
            </div>
            {backgroundConflictsWithBrief ? <p className="text-[11px] text-secondary" id={backgroundBriefId}>{COPY.whiteBackgroundBrief}</p> : null}
          </div>
        </FormRow>
        <FormRow label={COPY.shadow}>
          <div className="w-fit">
            <ToggleGroup
              items={[{ value: 'keep', label: COPY.keepShadow }, { value: 'remove', label: COPY.removeShadow }, { value: 'add', label: COPY.addShadow }]}
              label={COPY.shadow}
              onValueChange={value => { if (value === 'keep' || value === 'remove' || value === 'add') onSettingsChange({ ...settings, shadow: value }); }}
              value={settings.shadow}
            />
          </div>
        </FormRow>
        <FormRow label={COPY.edgesRowLabel}>
          <Checkbox aria-describedby={anchorHelpId} checked={settings.anchorClipped === true} label={COPY.anchorClipped}
            onChange={event => onSettingsChange({ ...settings, anchorClipped: event.currentTarget.checked })} />
          <p className="text-[11px] text-secondary" id={anchorHelpId}>{COPY.anchorClippedHelp}
            {__AGENTIC_PROVIDERS__ && !localOnly ? ` ${COPY.anchorClippedEngineHelp}` : ''}</p>
        </FormRow>
      </FormSection>
      {referencePhotos.length || savedReferenceId ? (
        <FormSection title={COPY.sectionLighting}>
          <FormRow label={COPY.referenceToneLabel}>
            <Select
              className="w-72 max-w-full"
              disabled={engineBusy}
              label={COPY.referenceToneLabel}
              onChange={choice => void selectReference(choice === NO_REFERENCE ? '' : choice)}
              options={[
                { value: NO_REFERENCE, label: COPY.referenceToneNone },
                ...(savedReferenceId && !referencePhotos.some(photo => photo.id === savedReferenceId) ? [{ value: savedReferenceId, label: COPY.referenceToneSaved }] : []),
                ...referencePhotos.map(photo => ({ value: photo.id, label: photo.title })),
              ]}
              value={referenceChoice || NO_REFERENCE}
            />
            {referenceNotice ? <p aria-invalid={referenceStatus?.state === 'unavailable' || undefined} className="text-[11px] text-secondary" id={referenceStatusId} role="status">{referenceNotice}</p> : null}
          </FormRow>
        </FormSection>
      ) : null}
      {boundCapabilities.length > 0 || approvedMarginMarks.length > 0 ? (
        <ProjectMethodCapabilitySteps
          approvedMarginMarks={approvedMarginMarks}
          busyKey={engineBusy ? 'all' : null}
          capabilities={boundCapabilities}
          capabilityProofs={capabilityProofs}
          capabilityUpdatedAt={capabilityUpdatedAt}
          lookVersion={lookVersion}
          marginMarksScope="request"
          onRemoveCapability={removeBoundCapability}
          onRemoveMarginMark={removeApprovedMarginMark}
          onToggleCapability={toggleBoundCapability}
          proofSampleCount={proofSampleCount}
        />
      ) : null}
    </fieldset>
    {/* `bottom-0` stops above the dialog body's 16px padding; the strip under the bar hides settings that would scroll
        out below it. */}
    <div className="sticky bottom-0 grid gap-3 rounded bg-panel-raised p-3 after:absolute after:inset-x-0 after:top-full after:h-4 after:bg-elevated" data-project-method-look-summary="true">
      <div className="text-[12px] text-secondary" role="status">
        {!backgroundValid ? <p id={backgroundErrorId}>{COPY.backgroundInvalid}</p> : null}
        {actionError && actionError.lookVersion === lookVersion ? <p aria-invalid="true" data-project-method-setup-error="true">{actionError.text}</p> : null}
        {!sizeIssue && backgroundValid ? <p><span className="font-medium text-primary">{COPY.thisLook}</span> {projectMethodSettingsSummary(settings)}{measuredMargin ? ` ${COPY.measuredMargin}` : ''}</p> : null}
      </div>
      {!canWrite && !inFooter ? <div className="flex justify-end">{tryAction}</div> : null}
    </div>
  </div>;
  return <section aria-labelledby="project-methods-request" className="grid min-w-0 gap-6">
    <h3 className={footerHost ? 'focus-ring sr-only' : 'focus-ring rounded text-[15px] font-semibold leading-5 text-primary'} data-project-method-step-heading id="project-methods-request" ref={settingsTitle} tabIndex={-1}>{showLogoSettings ? COPY.handTitle : COPY.requestTitle}</h3>
    {inFooter ? null : sampleCheckStatus ? <p className="text-[12px] text-secondary" data-project-method-sample-readiness="true" id={marginMeasuringId} role="status">{sampleCheckStatus}</p> : null}
    {footerPortal}
    {canWrite ? [
      description,
      engineCard,
      <details className="border-t border-border pt-3" key="secondary" ref={onDeviceDetails}>
        <summary className="focus-ring w-fit cursor-pointer text-[12px] text-primary">{COPY.handTitle}</summary>
        <div className="grid gap-3 pt-3">{tryAction}{handForm}</div>
      </details>,
    ] : [description, <div key="local">{handForm}</div>, engineCard]}
    {onReturnToResults ? <button className={`${BUTTON} w-fit`} disabled={engineBusy} onClick={onReturnToResults} type="button">{COPY.engineReturnToSamples}</button> : null}
  </section>;
}
