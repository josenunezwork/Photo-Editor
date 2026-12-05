import { useEffect, useId, useRef, useState } from 'react';
import type { SavedCapability } from '@/lib/automation/generalImage/capability/capabilityProof';
import {
  BRAND_MARK_RULES,
  buildApprovedMarginTextSetting,
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { setMethodCapabilityBindingEnabled } from '@/lib/automation/generalImage/methodRecipeProtocol';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { Size } from '@/lib/marketplace/types';
import { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import { ProjectMethodCapabilitySteps } from './ProjectMethodCapabilitySteps';
import { ProjectMethodEngineCard, useProjectMethodAuthoringConnection, type ProjectMethodEngineCardProps } from './ProjectMethodEngineCard';
import { ProjectMethodLogoControl } from './ProjectMethodLogoControl';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_MAX_EDGE, HAND_BUILT_MAX_ENLARGEMENT_DEFAULT, HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN, HAND_BUILT_SIZES, HAND_BUILT_WHEN_TOO_SMALL_DEFAULT, handBuiltSizeIssue, validHandBuiltBackground, validHandBuiltEdge,
  type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { muchSmallerProjectMethodPhotos, representativeProjectMethodSize, sameProjectMethodSize, smallerProjectMethodPhotos } from './projectMethodSizing';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY, SECTION } from './projectMethodsStyles';

interface Props extends Omit<ProjectMethodEngineCardProps, 'engine' | 'request' | 'onUseOnDevice'> {
  readonly settings: HandBuiltMethodSettings;
  readonly engineBusy: boolean;
  readonly blockedReason: string | null;
  readonly onSettingsChange: (settings: HandBuiltMethodSettings) => void;
  readonly onTry: () => void;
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

const INPUT = 'focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary';
const SIZE_PRESETS = Object.entries(HAND_BUILT_SIZES);

export function ProjectMethodRequest({ settings, engineBusy, blockedReason, onSettingsChange, onTry, onUseOnDevice, onReturnToResults, localOnly, showLogoSettings, photoSize, exactPhotoSize, measuredMargin, measuringMargin, sampleCheckStatus, sizeScope, onUsePhotoSize, onLogosEdited, markSet, markScopeLabel, firstSample, capabilityProofs, capabilityUpdatedAt, lookVersion, proofSampleCount, ...engineProps }: Props) {
  const engine = useProjectMethodAuthoringConnection(!localOnly);
  const canWrite = !localOnly && engine.client !== null && engine.canReserve;
  const blockedReasonId = useId();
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
  const removeApprovedMarginMark = (sha256: string) => {
    const remaining = approvedMarginMarks.filter(mark => mark.sha256 !== sha256);
    if (remaining.length === 0) {
      onSettingsChange({ ...settings, marginText: 'check' });
      return;
    }
    void buildApprovedMarginTextSetting(remaining)
      .then(next => onSettingsChange({ ...settings, marginText: next }))
      .catch(() => undefined);
  };
  const toggleBoundCapability = (capabilityId: string, enabled: boolean) => {
    const target = boundCapabilities.find(cap => cap.capabilityId === capabilityId);
    if (!target) return;
    void setMethodCapabilityBindingEnabled(target, enabled)
      .then(updated => {
        onSettingsChange({
          ...settings,
          capabilities: boundCapabilities.map(cap => (cap.capabilityId === capabilityId ? updated : cap)),
        });
      })
      .catch(() => undefined);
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
  const marginSlider = useRef<HTMLInputElement>(null);
  const settingsTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (showLogoSettings) settingsTitle.current?.focus();
  }, [showLogoSettings]);
  const useOnDevice = () => {
    if (onDeviceDetails.current) onDeviceDetails.current.open = true;
    marginSlider.current?.focus();
    onUseOnDevice();
  };
  const engineCard = __AGENTIC_PROVIDERS__ && !localOnly ? <ProjectMethodEngineCard {...engineProps} engine={engine} key="engine" onUseOnDevice={useOnDevice} request={settings.request} /> : null;
  const tryAction = <div className="flex flex-wrap items-center gap-2">
    <button aria-describedby={tryDescription} className={`${PRIMARY} w-fit`}
      disabled={engineBusy || tryDescription !== undefined} onClick={onTry} type="button">{COPY.tryOnSamples}</button>
    {blockedReason ? <p className="text-[12px] text-secondary" id={blockedReasonId}>{blockedReason}</p> : null}
  </div>;
  const handForm = <div className="grid gap-3" data-project-method-hand-choice="true">
    <fieldset className="grid gap-3" disabled={engineBusy}>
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
      <div className="grid gap-2 text-[12px] text-primary">
        <div className="flex flex-wrap items-start gap-x-8 gap-y-2">
          <label className="grid w-fit gap-1">{COPY.resultSizeLabel}
            <select aria-describedby={sizeNoticeIds} className={`${INPUT} max-w-full`} onChange={event => {
              const choice = event.currentTarget.value;
              const selection = SIZE_PRESETS.find(([id]) => id === choice);
              setEditingCustomSize(choice === 'custom');
              if (choice === 'photos') onUsePhotoSize?.();
              else if (selection) onSettingsChange({ ...settings, size: selection[1] });
            }} value={selectedSize}>
              {photoSize && photoSizeLabel ? <option value="photos">{photoSizeLabel}</option> : null}
              {sizeOptions.map(([id, { width, height }]) => <option key={id} value={id}>
                {width === height ? COPY.squareSize(width) : COPY.portraitSize(width, height)}
              </option>)}
              <option value="custom">{COPY.customSize}</option>
            </select>
          </label>
          {showTooSmallChoice ? (
            <fieldset className="grid gap-1 text-[12px] text-primary" data-project-method-when-too-small="true">
              <legend className="mb-1">{COPY.whenTooSmallTitle}</legend>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {([
                  ['needs-check', COPY.whenTooSmallAsk],
                  ['keep-size', COPY.whenTooSmallKeepSize],
                ] as const).map(([value, label]) => (
                  <label className="flex items-center gap-1.5" key={value}>
                    <input
                      checked={whenTooSmall === value}
                      className="focus-ring accent-accent"
                      name="project-method-when-too-small"
                      onChange={() => onSettingsChange({ ...settings, whenTooSmall: value })}
                      type="radio"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
        </div>
        {!sizeIssue ? (
          <details className="w-fit text-[11px] text-secondary" data-project-method-enlargement="true">
            <summary className="focus-ring flex w-fit cursor-pointer list-none items-baseline gap-2 rounded [&::-webkit-details-marker]:hidden">
              <span>{COPY.enlargementSummary(COPY.enlargementValue(maxEnlargement))}</span>
              <span className="underline underline-offset-2 hover:text-primary">{COPY.enlargementAdjust}</span>
            </summary>
            <div className="mt-1.5 flex items-center gap-2 text-[12px] text-primary">
              <label className="flex items-center gap-2">
                <span>{COPY.enlargementSliderLabel}</span>
                <input
                  aria-valuetext={COPY.enlargementValue(maxEnlargement)}
                  className="focus-ring accent-accent"
                  max={GENERAL_IMAGE_METHOD_MARK_LIMITS.maxEnlargement}
                  min={GENERAL_IMAGE_METHOD_MARK_LIMITS.minEnlargement}
                  onChange={event => onSettingsChange({ ...settings, maxEnlargement: Math.round(Number(event.currentTarget.value) * 100) / 100 })}
                  step={0.05}
                  type="range"
                  value={maxEnlargement}
                />
                <span aria-hidden="true" className="tabular-nums text-secondary">{COPY.enlargementValue(maxEnlargement)}</span>
              </label>
            </div>
          </details>
        ) : null}
        {!sizeIssue && smallerCount ? <p className="text-[11px] text-secondary" id={largerSizeId} role="status">{COPY.largerSizeWarning(smallerCount)}</p> : null}
        {!sizeIssue && shrunkPhotos.length && shrunkOrigin ? <p className="text-[11px] text-secondary" id={smallerResultId} role="status">
          {COPY.smallerThanOriginalPhotos(shrunkPhotos.length, shrunkOrigin.width, shrunkOrigin.height, size.width, size.height)}
        </p> : null}
        {selectedSize === 'custom' ? <>
          <div className="flex flex-wrap gap-3">
            {([['width', COPY.sizeWidth], ['height', COPY.sizeHeight]] as const).map(([axis, label]) => <label className="grid gap-1" key={axis}>{label}
              <input aria-describedby={sizeError ? `${sizeHelpId} ${sizeErrorId}` : sizeHelpId}
                aria-invalid={!validHandBuiltEdge(size[axis]) || sizeIssue === 'area'}
                className={`${INPUT} w-24 tabular-nums`} max={HAND_BUILT_MAX_EDGE} min={1} step={1} type="number"
                onChange={event => onSettingsChange({ ...settings, size: { ...size, [axis]: event.currentTarget.valueAsNumber } })}
                value={Number.isNaN(size[axis]) ? '' : size[axis]} />
            </label>)}
          </div>
          <p className="text-[11px] text-secondary" id={sizeHelpId}>{COPY.sizeRange(HAND_BUILT_MAX_EDGE)}</p>
          {sizeError ? <p className="text-secondary" id={sizeErrorId} role="status">{sizeError}</p> : null}
        </> : null}
      </div>
      <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
        <div className="grid w-56 gap-1">
          <label className="grid gap-1 text-[12px] text-primary">
            <span>{COPY.margin} <span aria-hidden="true" className="ml-1 tabular-nums text-secondary">{COPY.marginValue(marginPercent(settings.margin))}</span></span>
            <input aria-describedby={measuringMargin && sampleCheckStatus ? marginMeasuringId : undefined} className="focus-ring accent-accent" max={HAND_BUILT_MAX_MARGIN * 100} min={HAND_BUILT_MIN_MARGIN * 100}
              onChange={event => onSettingsChange({ ...settings, margin: Number(event.currentTarget.value) / 100 })}
              ref={marginSlider} step="any" type="range" value={marginPercent(settings.margin)} />
          </label>
        </div>
        <fieldset aria-describedby={backgroundConflictsWithBrief ? backgroundBriefId : undefined} className="grid min-w-0 gap-1.5 text-[12px] text-primary"><legend className="mb-1">{COPY.background}</legend>
          <div className="flex flex-wrap items-center gap-3">
            {([['#ffffff', COPY.white], ['#f2f2f2', COPY.lightGrey]] as const).map(([value, label]) => <label className="flex items-center gap-1" key={value}>
              <input checked={settings.background.toLowerCase() === value} className="focus-ring accent-accent" name="project-method-background" onChange={() => onSettingsChange({ ...settings, background: value })} type="radio" />{label}
            </label>)}
            <div className="flex items-center gap-1.5">
              <input aria-label={COPY.pickBackground} className="focus-ring h-8 w-8 cursor-pointer rounded border border-border bg-input"
                onChange={event => onSettingsChange({ ...settings, background: event.currentTarget.value })} type="color"
                value={backgroundValid ? settings.background.toLowerCase() : HAND_BUILT_DEFAULTS.background} />
              <input aria-describedby={backgroundValid ? undefined : backgroundErrorId} aria-invalid={!backgroundValid} aria-label={COPY.backgroundHex}
                className={`${INPUT} w-24 font-mono`} maxLength={7} onChange={event => onSettingsChange({ ...settings, background: event.currentTarget.value })}
                spellCheck={false} type="text" value={settings.background} />
            </div>
          </div>
          {backgroundConflictsWithBrief ? <p className="text-[11px] text-secondary" id={backgroundBriefId}>{COPY.whiteBackgroundBrief}</p> : null}
        </fieldset>
        <fieldset className="flex flex-wrap items-center gap-3 text-[12px] text-primary"><legend className="mb-1">{COPY.shadow}</legend>
          {([['keep', COPY.keepShadow], ['remove', COPY.removeShadow], ['add', COPY.addShadow]] as const).map(([value, label]) => <label className="flex items-center gap-1" key={value}>
            <input checked={settings.shadow === value} className="focus-ring accent-accent" name="project-method-shadow" onChange={() => onSettingsChange({ ...settings, shadow: value })} type="radio" />{label}
          </label>)}
        </fieldset>
      </div>
      {referencePhotos.length || savedReferenceId ? (
        <div className="grid gap-1 text-[12px] text-primary">
          <label className="grid w-fit max-w-full gap-1">
            {COPY.referenceToneLabel}
            <select aria-describedby={referenceNotice ? referenceStatusId : undefined}
              aria-invalid={referenceStatus?.state === 'unavailable' || undefined}
              className={`${INPUT} max-w-full`}
              onChange={event => void selectReference(event.currentTarget.value)} value={referenceChoice}>
              <option value="">{COPY.referenceToneNone}</option>
              {savedReferenceId && !referencePhotos.some(photo => photo.id === savedReferenceId)
                ? <option value={savedReferenceId}>{COPY.referenceToneSaved}</option> : null}
              {referencePhotos.map(photo => <option key={photo.id} value={photo.id}>{photo.title}</option>)}
            </select>
          </label>
          {referenceNotice ? <p className="text-[11px] text-secondary" id={referenceStatusId} role="status">{referenceNotice}</p> : null}
        </div>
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
      <div className="grid gap-1">
        <label className="flex w-fit items-center gap-1.5 text-[12px] text-primary">
          <input aria-describedby={anchorHelpId} checked={settings.anchorClipped === true} className="focus-ring accent-accent"
            onChange={event => onSettingsChange({ ...settings, anchorClipped: event.currentTarget.checked })} type="checkbox" />
          {COPY.anchorClipped}
        </label>
        <p className="text-[11px] text-secondary" id={anchorHelpId}>{COPY.anchorClippedHelp}
          {__AGENTIC_PROVIDERS__ && !localOnly ? ` ${COPY.anchorClippedEngineHelp}` : ''}</p>
      </div>
    </fieldset>
    <div className="text-[12px] text-secondary" role="status">
      {!backgroundValid ? <p id={backgroundErrorId}>{COPY.backgroundInvalid}</p> : null}
      {!sizeIssue && backgroundValid ? <p>{projectMethodSettingsSummary(settings)}{measuredMargin ? ` ${COPY.measuredMargin}` : ''}</p> : null}
    </div>
  </div>;
  return <section aria-labelledby="project-methods-request" className={SECTION}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="focus-ring rounded text-sm font-semibold text-primary" data-project-method-step-heading id="project-methods-request" ref={settingsTitle} tabIndex={-1}>{showLogoSettings ? COPY.handTitle : COPY.requestTitle}</h3>
      {!canWrite ? tryAction : null}
    </div>
    {sampleCheckStatus ? <p className="text-[12px] text-secondary" data-project-method-sample-readiness="true" id={marginMeasuringId} role="status">{sampleCheckStatus}</p> : null}
    {canWrite ? [
      <div className="grid gap-3" key="description">
        <label className="grid gap-1 text-[12px] text-primary">{COPY.requestLabel}
          <textarea className="focus-ring min-h-16 rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary" maxLength={500} disabled={engineBusy}
            onChange={event => onSettingsChange({ ...settings, request: event.currentTarget.value })} value={settings.request} />
        </label>
      </div>,
      engineCard,
      <details className="border-t border-border pt-3" key="secondary" ref={onDeviceDetails}>
        <summary className="focus-ring w-fit cursor-pointer text-[12px] text-primary">{COPY.handTitle}</summary>
        <div className="grid gap-3 pt-3">{tryAction}{handForm}</div>
      </details>,
    ] : [<div key="local">{handForm}</div>, engineCard]}
    {!__AGENTIC_PROVIDERS__ ? <p className="text-[11px] text-secondary">{COPY.engineAbsent}</p> : null}
    {onReturnToResults ? <button className={`${BUTTON} w-fit`} disabled={engineBusy} onClick={onReturnToResults} type="button">{COPY.engineReturnToSamples}</button> : null}
  </section>;
}
