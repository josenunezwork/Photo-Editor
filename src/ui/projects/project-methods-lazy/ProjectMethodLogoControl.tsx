import { fitBrandMarkToSlot, prepareBrandMark } from '@/lib/automation/generalImage/logoPlacement';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  type BrandMarkSet,
  type GeneralImageMethodLogoCorner,
  type GeneralImageMethodLogos,
  type GeneralImageMethodReplacementMark,
  type GeneralImageMethodWhenTooSmall,
} from '@/lib/automation/generalImage/methodBrandMarks';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { Size } from '@/lib/marketplace/types';
import { dimensionText } from '@/lib/shell/copyFormat';
import {
  decodeReplacementLogoFile,
  decodeReplacementMarkRgba,
  loadSampleFramePreviewSource,
  logoFramePreviewKey,
  readReplacementMarkInsets,
  renderReplacementLogoFramePreview,
  replacementMarkPlacementIssue,
  sampleFramePreviewSourceKey,
  withReplacementMarkInset,
  type SampleFramePreviewSource,
} from './projectMethodBrandMarkUi';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON } from './projectMethodsStyles';
import { RgbaView, type RgbaPixels } from './RgbaView';

const INPUT = 'focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary';
const CORNERS: readonly GeneralImageMethodLogoCorner[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];

function roundPercent(fraction: number): number {
  return Math.round(fraction * 1000) / 10;
}

export function ProjectMethodDetectedMarks({
  markSet,
  scopeLabel,
  forecast,
}: {
  readonly markSet: BrandMarkSet;
  readonly scopeLabel?: string;
  readonly forecast?: 'match' | 'removal';
}) {
  if (!markSet.templates.length) return null;
  const countText = forecast === 'removal' ? COPY.detectedLogoMayRemove
    : forecast === 'match' ? COPY.detectedLogoMayMatch : COPY.detectedLogoCount;
  return (
    <div className="grid gap-1.5 text-[12px] text-secondary">
      {forecast && markSet.templates.length > 1
        ? <p>{forecast === 'removal' ? COPY.detectedLogoMatchOverlap : COPY.detectedLogoMultipleMatches}</p> : null}
      <ul className="grid gap-1.5 sm:grid-cols-2" data-project-method-brand-marks="found">
        {markSet.templates.map(template => (
          <li
            className="flex flex-wrap items-center gap-2"
            data-project-method-brand-mark-template={template.id}
            key={template.id}
          >
            <span className="inline-flex h-5 shrink-0 items-center overflow-hidden rounded-sm border border-border bg-white px-1">
              <RgbaView
                className="max-h-4 max-w-[80px] object-contain"
                label={COPY.detectedLogoAlt(COPY.logoCornersLower[template.corner])}
                pixels={template.sample}
              />
            </span>
            <span className="tabular-nums">{countText(template.members, scopeLabel)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface ProjectMethodLogoControlProps {
  readonly logos: GeneralImageMethodLogos | undefined;
  readonly targetSize: Size;
  readonly backgroundHex: string;
  readonly margin: number;
  readonly maxEnlargement?: number;
  readonly whenTooSmall?: GeneralImageMethodWhenTooSmall;
  readonly disabled: boolean;
  readonly markSet?: BrandMarkSet | null;
  readonly markScopeLabel?: string;
  readonly tooFewPhotos?: boolean;
  readonly firstSample?: LibraryDocumentRef;
  readonly replaceOpen: boolean;
  readonly onReplaceOpenChange: (open: boolean) => void;
  readonly onChange: (next: GeneralImageMethodLogos) => void;
  readonly onErrorIdChange?: (errorId: string | undefined) => void;
}

export function ProjectMethodLogoControl({
  logos,
  targetSize,
  backgroundHex,
  margin,
  maxEnlargement,
  whenTooSmall,
  disabled,
  markSet,
  markScopeLabel,
  tooFewPhotos = false,
  firstSample,
  replaceOpen,
  onReplaceOpenChange,
  onChange,
  onErrorIdChange,
}: ProjectMethodLogoControlProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const tooFewNoteId = useId();
  const [savedMark, setSavedMark] = useState<GeneralImageMethodReplacementMark | null>(
    logos?.policy === 'replace' ? logos.mark : null,
  );
  const [decoded, setDecoded] = useState<{ readonly sha256: string; readonly pngBase64: string; readonly pixels: RgbaPixels } | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [samplePreview, setSamplePreview] = useState<{
    readonly key: string;
    readonly source: SampleFramePreviewSource | null;
  } | null>(null);

  const activeMark = logos?.policy === 'replace' ? logos.mark : null;
  const effectivePolicy: 'keep' | 'remove' | 'replace' = replaceOpen || logos?.policy === 'replace'
    ? 'replace'
    : logos?.policy ?? 'keep';
  const effectivePolicyRef = useRef(effectivePolicy);
  effectivePolicyRef.current = effectivePolicy;
  const filePickGenerationRef = useRef(0);

  useEffect(() => {
    if (effectivePolicy !== 'replace') {
      filePickGenerationRef.current += 1;
    }
  }, [effectivePolicy]);

  useEffect(() => () => {
    filePickGenerationRef.current += 1;
  }, []);

  useEffect(() => {
    if (activeMark) setSavedMark(activeMark);
  }, [activeMark]);

  // Decode embedded replacement PNG bytes when editing or importing a look that already carries a logo.
  useEffect(() => {
    if (!activeMark) return;
    if (decoded?.sha256 === activeMark.sha256 && decoded.pngBase64 === activeMark.pngBase64) return;
    let active = true;
    void decodeReplacementMarkRgba(activeMark).then(pixels => {
      if (active && pixels) setDecoded({ sha256: activeMark.sha256, pngBase64: activeMark.pngBase64, pixels });
    });
    return () => { active = false; };
  }, [activeMark, decoded?.pngBase64, decoded?.sha256]);

  const sampleKey = sampleFramePreviewSourceKey(firstSample, markSet);
  useEffect(() => {
    if (effectivePolicy !== 'replace' || !firstSample) return;
    if (samplePreview?.key === sampleKey) return;
    const controller = new AbortController();
    void loadSampleFramePreviewSource(firstSample, markSet, controller.signal)
      .then(source => {
        if (!controller.signal.aborted) setSamplePreview({ key: sampleKey, source });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSamplePreview({ key: sampleKey, source: null });
      });
    return () => controller.abort();
  }, [effectivePolicy, firstSample, markSet, sampleKey, samplePreview?.key]);

  const rawLogo = activeMark && decoded?.sha256 === activeMark.sha256 && decoded.pngBase64 === activeMark.pngBase64
    ? decoded.pixels : null;
  const prepared = useMemo(() => activeMark?.placement && rawLogo
    ? prepareBrandMark({ ...rawLogo, data: rawLogo.rgba }) : null, [activeMark?.placement, rawLogo]);
  const logoPixels = prepared ? { width: prepared.width, height: prepared.height, rgba: prepared.data } : rawLogo;
  const placementIssue = activeMark ? replacementMarkPlacementIssue({
    ...activeMark, ...(prepared ? { width: prepared.width, height: prepared.height } : {}),
  }, targetSize) : null;
  const placementError = placementIssue === 'too-tall' ? COPY.logoTooTallError
    : placementIssue === 'out-of-bounds' ? COPY.logoOutOfBoundsError
      : null;
  const missingLogoError = effectivePolicy === 'replace' && !activeMark ? COPY.logoMissingError : null;
  const blockingError = fileError ?? placementError ?? missingLogoError;

  useEffect(() => {
    onErrorIdChange?.(blockingError ? errorId : undefined);
  }, [blockingError, errorId, onErrorIdChange]);

  const loadedSample = samplePreview?.key === sampleKey ? samplePreview.source : null;
  const original = loadedSample?.originalMark?.detected;
  const sampleLogoAspectMismatch = activeMark?.placement === 'surface-quad' && prepared && original
    && fitBrandMarkToSlot(prepared, original.corners).kind === 'aspect-mismatch';
  const framePreviewKey = activeMark ? logoFramePreviewKey({
    target: targetSize,
    backgroundHex,
    margin,
    maxEnlargement,
    whenTooSmall,
    mark: activeMark,
    sample: firstSample,
    markSet,
    hasLoadedSample: loadedSample !== null,
  }) : '';
  const framePreview = useMemo(() => {
    if (!activeMark || !rawLogo || !framePreviewKey || sampleLogoAspectMismatch
      || activeMark.placement === 'surface-quad' && !loadedSample?.originalMark) return null;
    return renderReplacementLogoFramePreview({
      target: targetSize,
      backgroundHex,
      margin,
      maxEnlargement,
      whenTooSmall,
      mark: activeMark,
      logoPixels: rawLogo,
      sample: loadedSample,
    });
  }, [activeMark, backgroundHex, framePreviewKey, loadedSample, rawLogo, margin, maxEnlargement, sampleLogoAspectMismatch, targetSize, whenTooSmall]);
  const previewCaption = firstSample?.title ?? COPY.logoPreviewTitle;

  const openFilePicker = () => {
    if (!fileInputRef.current) return;
    fileInputRef.current.value = '';
    fileInputRef.current.click();
  };

  const handleFilePicked = async (file: File | undefined) => {
    if (!file) return;
    const generation = ++filePickGenerationRef.current;
    setFileError(null);
    const current = activeMark ?? savedMark;
    const currentInsets = current ? readReplacementMarkInsets(current) : null;
    const result = await decodeReplacementLogoFile(file, {
      corner: current?.corner ?? 'bottom-right',
      placement: current?.placement ?? 'canvas-anchor',
      inset: currentInsets?.insetX ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultInsetFraction,
      insetX: currentInsets?.insetX,
      insetY: currentInsets?.insetY,
      targetSize,
    });
    // Drop stale completions if the person switched to Keep/Remove, picked another file, or closed the panel.
    if (generation !== filePickGenerationRef.current || effectivePolicyRef.current !== 'replace') return;
    if (!result.ok) {
      setFileError(result.message);
      return;
    }
    setFileName(file.name);
    setDecoded({ sha256: result.mark.sha256, pngBase64: result.mark.pngBase64, pixels: result.pixels });
    setSavedMark(result.mark);
    onReplaceOpenChange(true);
    onChange({ policy: 'replace', mark: result.mark });
  };

  const selectPolicy = (policy: 'keep' | 'remove' | 'replace', openPicker = false) => {
    setFileError(null);
    effectivePolicyRef.current = policy;
    if (policy === 'replace') {
      onReplaceOpenChange(true);
      if (savedMark) {
        onChange({ policy: 'replace', mark: savedMark });
      } else if (openPicker) {
        openFilePicker();
      }
      return;
    }
    filePickGenerationRef.current += 1;
    onReplaceOpenChange(false);
    onChange({ policy });
  };

  const matchOriginal = activeMark?.placement === 'surface-quad';
  const insets = activeMark ? readReplacementMarkInsets(activeMark) : null;
  const insetPercent = insets ? roundPercent(insets.insetX) : roundPercent(GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultInsetFraction);
  const insetPixels = Math.round(Math.min(targetSize.width, targetSize.height) * (insets?.insetX ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultInsetFraction));
  const widthPercent = activeMark ? roundPercent(activeMark.size) : roundPercent(GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultSizeFraction);

  return (
    <fieldset className="grid gap-2 rounded border border-border bg-panel-raised p-2.5 text-[12px] text-primary" data-project-method-logo-control="true">
      <legend className="px-1 font-medium text-primary">{COPY.logoSectionTitle}</legend>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <label className="flex items-center gap-1.5">
          <input
            checked={effectivePolicy === 'keep'}
            className="focus-ring accent-accent"
            disabled={disabled}
            name="project-method-logos"
            onChange={() => selectPolicy('keep')}
            type="radio"
          />
          {COPY.logoKeep}
        </label>
        <label className="flex items-center gap-1.5">
          <input
            aria-describedby={tooFewPhotos ? tooFewNoteId : undefined}
            checked={effectivePolicy === 'remove'}
            className="focus-ring accent-accent"
            disabled={disabled}
            name="project-method-logos"
            onChange={() => selectPolicy('remove')}
            type="radio"
          />
          {COPY.logoRemove}
        </label>
        <label className="flex items-center gap-1.5">
          <input
            aria-describedby={tooFewPhotos ? tooFewNoteId : undefined}
            checked={effectivePolicy === 'replace'}
            className="focus-ring accent-accent"
            disabled={disabled}
            name="project-method-logos"
            onChange={() => selectPolicy('replace')}
            onClick={event => {
              if (event.detail > 0 && !activeMark && !savedMark) openFilePicker();
            }}
            type="radio"
          />
          {COPY.logoReplace}
        </label>
      </div>
      {tooFewPhotos ? (
        <p className="text-[11px] text-secondary" data-project-method-logo-too-few="true" id={tooFewNoteId}>
          {COPY.reviewNoSharedLogoLearned}
        </p>
      ) : null}

      <input
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        data-project-method-logo-file-input="true"
        disabled={disabled}
        onChange={event => void handleFilePicked(event.currentTarget.files?.[0])}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />

      {effectivePolicy === 'replace' ? (
        <div className="grid gap-2.5 border-t border-border pt-2.5" data-project-method-logo-replace="true">
          <div className="flex flex-wrap items-center gap-2.5">
            <button className={BUTTON} disabled={disabled} onClick={openFilePicker} type="button">
              {activeMark ? COPY.logoChangeFile : COPY.logoChooseFile}
            </button>
            {activeMark ? (
              <span className="text-[11px] text-secondary tabular-nums">
                {fileName ? `${fileName} · ` : ''}{dimensionText(activeMark.width, activeMark.height)}
              </span>
            ) : null}
            <span className="text-[11px] text-secondary">{COPY.logoSavedWithLook}</span>
          </div>

          {fileError ? (
            <p className="text-[11px] text-primary" data-project-method-logo-error="true" id={errorId} role="status">
              {fileError}
            </p>
          ) : null}

          {activeMark ? (
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
              <div className="grid content-start gap-2.5">
                {logoPixels ? (
                  <div className="flex flex-wrap items-center gap-2" data-project-method-logo-swatches="true">
                    <figure className="grid gap-0.5">
                      <span className="flex h-11 min-w-[112px] items-center justify-center rounded border border-border bg-white p-1.5">
                        <RgbaView className="max-h-8 max-w-[136px] object-contain" label={COPY.logoSwatchAlt('white')} pixels={logoPixels} />
                      </span>
                      <figcaption className="text-[10px] text-secondary">{COPY.logoWhiteSwatch}</figcaption>
                    </figure>
                    <figure className="grid gap-0.5">
                      <span className="flex h-11 min-w-[112px] items-center justify-center rounded border border-border bg-black/90 p-1.5">
                        <RgbaView className="max-h-8 max-w-[136px] object-contain" label={COPY.logoSwatchAlt('dark')} pixels={logoPixels} />
                      </span>
                      <figcaption className="text-[10px] text-secondary">{COPY.logoDarkSwatch}</figcaption>
                    </figure>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-start gap-x-5 gap-y-2">
                  <label className="grid gap-1 text-[12px] text-primary">
                    {COPY.logoCornerLabel}
                    <select
                      className={INPUT}
                      disabled={disabled}
                      onChange={event => {
                        const choice = event.currentTarget.value;
                        const mark = choice === 'surface-quad'
                          ? { ...activeMark, placement: 'surface-quad' as const }
                          : { ...activeMark, corner: choice as GeneralImageMethodLogoCorner,
                            ...(matchOriginal ? { placement: 'canvas-anchor' as const } : {}) };
                        onChange({ policy: 'replace', mark });
                      }}
                      value={matchOriginal ? 'surface-quad' : activeMark.corner}
                    >
                      <option value="surface-quad">{COPY.logoMatchOriginal}</option>
                      {CORNERS.map(corner => (
                        <option key={corner} value={corner}>{COPY.logoCorners[corner]}</option>
                      ))}
                    </select>
                  </label>

                  <label className="grid w-44 gap-1 text-[12px] text-primary">
                    <span>
                      {COPY.logoWidthLabel}{' '}
                      <span aria-hidden="true" className="tabular-nums text-secondary">{widthPercent}%</span>
                    </span>
                    <input
                      aria-valuetext={COPY.logoWidthValue(widthPercent, activeMark.placement === 'canvas-anchor')}
                      className="focus-ring accent-accent"
                      disabled={disabled || matchOriginal}
                      max={GENERAL_IMAGE_METHOD_MARK_LIMITS.maxSizeFraction * 100}
                      min={GENERAL_IMAGE_METHOD_MARK_LIMITS.minSizeFraction * 100}
                      onChange={event => onChange({
                        policy: 'replace',
                        mark: { ...activeMark, size: Math.round(Number(event.currentTarget.value) * 10) / 1000 },
                      })}
                      step={1}
                      type="range"
                      value={widthPercent}
                    />
                  </label>

                  <label className="grid w-52 gap-1 text-[12px] text-primary">
                    <span className="whitespace-nowrap">
                      {COPY.logoInsetLabel}{' '}
                      <span aria-hidden="true" className="tabular-nums text-secondary">{COPY.logoInsetValue(insetPercent, insetPixels)}</span>
                    </span>
                    <input
                      aria-valuetext={COPY.logoInsetValue(insetPercent, insetPixels)}
                      className="focus-ring accent-accent"
                      disabled={disabled || matchOriginal}
                      max={GENERAL_IMAGE_METHOD_MARK_LIMITS.maxInsetFraction * 100}
                      min={0}
                      onChange={event => onChange({
                        policy: 'replace',
                        mark: withReplacementMarkInset(activeMark, Number(event.currentTarget.value) / 100),
                      })}
                      step={0.5}
                      type="range"
                      value={insetPercent}
                    />
                  </label>
                </div>

                {placementError ? (
                  <p className="text-[11px] text-primary" id={!fileError ? errorId : undefined} role="status">
                    {placementError}
                  </p>
                ) : null}
                {sampleLogoAspectMismatch ? (
                  <p className="text-[11px] text-primary" role="status">{COPY.logoAspectMismatch}</p>
                ) : null}
              </div>

              {framePreview ? (
                <figure className="grid content-start justify-items-start gap-1" data-project-method-logo-preview="true">
                  <div className="flex h-[222px] w-[222px] items-center justify-center overflow-hidden rounded border border-border bg-input">
                    <RgbaView
                      actual
                      className="block"
                      label={matchOriginal ? COPY.logoSurfacePreviewAlt(previewCaption)
                        : COPY.logoPreviewAlt(previewCaption, COPY.logoCornersLower[activeMark.corner])}
                      pixels={framePreview}
                    />
                  </div>
                  <figcaption className="max-w-[222px] truncate text-[11px] text-secondary" title={previewCaption}>
                    {previewCaption}
                  </figcaption>
                </figure>
              ) : null}
            </div>
          ) : !fileError ? (
            <p className="text-[11px] text-secondary" id={errorId} role="status">{COPY.logoMissingError}</p>
          ) : null}
        </div>
      ) : null}
      {markSet?.templates.length ? (
        <ProjectMethodDetectedMarks
          markSet={markSet}
          forecast={effectivePolicy === 'remove' || effectivePolicy === 'replace' ? 'removal' : undefined}
          scopeLabel={markScopeLabel}
        />
      ) : null}
    </fieldset>
  );
}
