import { fitBrandMarkToSlot, prepareBrandMark } from '@/lib/automation/generalImage/logoPlacement';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react';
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
import { FormRow } from './ProjectMethodFormRows';
import { Select } from '@/ui/primitives/Select';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { MOTION_EASE } from '@/ui/primitives/motion';
import { RgbaView, type RgbaPixels } from './RgbaView';

const CORNERS: readonly GeneralImageMethodLogoCorner[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];

function roundPercent(fraction: number): number {
  return Math.round(fraction * 1000) / 10;
}

export type MethodGlyphKind = 'margin' | 'size' | 'inset' | 'scale';

const GLYPH_FRAME = { x: 4, y: 4, w: 56, h: 40 } as const;
const GLYPH_SCALE_UNIT = 14;

function glyphReducedMotion(): boolean {
  try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
}

/**
 * One project-method number as a picture you drag: a photo frame with the margin, the logo block or the enlargement
 * drawn to scale and a handle on the edge that moves. It is the control itself (role=slider with the label as its
 * name, the same step, Page/Home/End keys and live onChange as the plain slider it replaced); the drawing is aria-hidden.
 */
export function MethodValueGlyph({ kind, label, value, min, max, step, valueText, describedBy, disabled = false, thumbRef, onChange }: {
  readonly kind: MethodGlyphKind;
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly valueText?: string;
  readonly describedBy?: string;
  readonly disabled?: boolean;
  readonly thumbRef?: Ref<HTMLDivElement>;
  readonly onChange: (value: number) => void;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [active, setActive] = useState(false);
  const { x, y, w, h } = GLYPH_FRAME;
  const snap = (raw: number) => Math.min(max, Math.max(min, Math.round((raw - min) / step) * step + min));
  const point = (event: { clientX: number; clientY: number }) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return null;
    return { px: (event.clientX - box.left) / box.width * 64, py: (event.clientY - box.top) / box.height * 48 };
  };
  const read = (event: { clientX: number; clientY: number }): number | null => {
    const at = point(event);
    if (!at) return null;
    if (kind === 'margin') return snap((at.px - x) / w * 100);
    if (kind === 'size') return snap((x + w - 3 - at.px) / w * 100);
    if (kind === 'inset') return snap((x + w - at.px) / w * 100);
    return snap(((at.px - 6) / GLYPH_SCALE_UNIT + (42 - at.py) / GLYPH_SCALE_UNIT) / 2);
  };
  const move = (event: { clientX: number; clientY: number }) => {
    const next = read(event);
    if (next !== null && next !== value) onChange(next);
  };
  const set = (raw: number) => { const next = snap(raw); if (next !== value) onChange(next); };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || event.metaKey || event.ctrlKey || event.altKey) return;
    const big = step * 10;
    const delta: Record<string, number> = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: big, PageDown: -big };
    if (event.key === 'Home') set(min);
    else if (event.key === 'End') set(max);
    else if (event.key in delta) set(value + delta[event.key]);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const fraction = max > min ? (value - min) / (max - min) : 0;
  let body;
  let handle: { cx: number; cy: number };
  if (kind === 'margin') {
    const mx = (value / 100) * w;
    const my = (value / 100) * h;
    body = <rect height={Math.max(2, h - 2 * my)} rx="1" strokeDasharray="2 2" width={Math.max(2, w - 2 * mx)} x={x + mx} y={y + my} />;
    handle = { cx: x + mx, cy: y + my };
  } else if (kind === 'size') {
    const bw = (value / 100) * w;
    const bh = Math.max(3, bw * 0.3);
    body = <rect className="fill-current opacity-30" height={bh} rx="1" width={bw} x={x + w - 3 - bw} y={y + h - 3 - bh} />;
    handle = { cx: x + w - 3 - bw, cy: y + h - 3 - bh };
  } else if (kind === 'inset') {
    const off = (value / 100) * w;
    body = <rect className="fill-current opacity-30" height="5" rx="1" width="14" x={x + w - off - 14} y={y + h - (value / 100) * h - 5} />;
    handle = { cx: x + w - off, cy: y + h - (value / 100) * h };
  } else {
    const side = GLYPH_SCALE_UNIT * value;
    body = (
      <>
        <rect className="fill-current opacity-30" height={GLYPH_SCALE_UNIT} stroke="none" width={GLYPH_SCALE_UNIT} x="6" y={42 - GLYPH_SCALE_UNIT} />
        <rect height={side} rx="1" strokeDasharray="2 2" width={side} x="6" y={42 - side} />
      </>
    );
    handle = { cx: 6 + side, cy: 42 - side };
  }
  const instant = glyphReducedMotion();
  const ease = instant ? undefined : MOTION_EASE.out;
  return (
    <div
      aria-describedby={describedBy}
      aria-disabled={disabled || undefined}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemax={max}
      aria-valuemin={min}
      aria-valuenow={value}
      aria-valuetext={valueText}
      className={`focus-ring group h-12 w-16 shrink-0 touch-none rounded text-secondary ${disabled ? 'opacity-dim' : 'cursor-pointer'}`}
      data-project-method-glyph={kind}
      data-project-method-glyph-fraction={fraction.toFixed(3)}
      onKeyDown={onKeyDown}
      onPointerCancel={() => setActive(false)}
      onPointerDown={event => {
        if (disabled) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setActive(true);
        move(event);
      }}
      onPointerMove={event => { if (active && !disabled) move(event); }}
      onPointerUp={event => { event.currentTarget.releasePointerCapture?.(event.pointerId); setActive(false); }}
      ref={thumbRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
    >
      <svg aria-hidden="true" className="block h-12 w-16" fill="none" ref={ref} stroke="currentColor" strokeWidth="1.5" viewBox="0 0 64 48">
        <rect height={h} rx="2" style={{ vectorEffect: 'non-scaling-stroke' }} width={w} x={x} y={y} />
        <g className="text-accent" stroke="currentColor" style={{ vectorEffect: 'non-scaling-stroke' }}>{body}</g>
        <circle
          className={`fill-current text-accent opacity-0 ${disabled ? '' : 'group-hover:opacity-25 group-focus-visible:opacity-25'}`}
          cx={handle.cx}
          cy={handle.cy}
          r="6"
          stroke="none"
          style={{ transition: ease ? `opacity var(--motion-fast) ${ease}` : undefined }}
        />
        <circle
          className="fill-current text-accent"
          cx={handle.cx}
          cy={handle.cy}
          r={active ? 3.5 : 2.5}
          stroke="none"
          style={{ transition: ease ? `r var(--motion-fast) ${ease}` : undefined }}
        />
      </svg>
    </div>
  );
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

  const policyItems = [
    { value: 'keep', label: COPY.logoKeep },
    { value: 'remove', label: COPY.logoRemove, describedBy: tooFewPhotos ? tooFewNoteId : undefined },
    { value: 'replace', label: COPY.logoReplace, describedBy: tooFewPhotos ? tooFewNoteId : undefined },
  ];
  const titleId = useId();
  const cornerOptions = [
    { value: 'surface-quad', label: COPY.logoMatchOriginal },
    ...CORNERS.map(corner => ({ value: corner, label: COPY.logoCorners[corner] })),
  ];

  return (
    <div aria-labelledby={titleId} className="grid gap-3 text-[12px] text-primary" data-project-method-logo-control="true" role="group">
      <h4 className="text-[13px] font-semibold text-primary" id={titleId}>{COPY.logoSectionTitle}</h4>
      <FormRow label={COPY.logoExistingLabel}>
        <div className={disabled ? 'w-fit opacity-dim' : 'w-fit'}>
          <ToggleGroup
            items={policyItems}
            label={COPY.logoExistingLabel}
            onValueChange={value => {
              if (value === 'keep' || value === 'remove' || value === 'replace') selectPolicy(value, true);
            }}
            value={effectivePolicy}
          />
        </div>
        {tooFewPhotos ? (
          <p className="text-[11px] text-secondary" data-project-method-logo-too-few="true" id={tooFewNoteId}>
            {COPY.reviewNoSharedLogoLearned}
          </p>
        ) : null}
      </FormRow>

      <input
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        data-project-method-logo-file-input="true"
        disabled={disabled}
        onChange={event => void handleFilePicked(event.currentTarget.files?.[0])}
        ref={fileInputRef}
        tabIndex={-1}
        type="file"
      />

      {effectivePolicy === 'replace' ? (
        <div className="grid gap-3" data-project-method-logo-replace="true">
          <FormRow label={COPY.logoFileLabel}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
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
          </FormRow>

          {fileError ? (
            <p className="text-[11px] text-primary" data-project-method-logo-error="true" id={errorId} role="status">
              {fileError}
            </p>
          ) : null}

          {activeMark ? (
            <>
              {logoPixels ? (
                <FormRow label={COPY.logoSwatchesLabel}>
                  <div className="flex flex-wrap items-center gap-2" data-project-method-logo-swatches="true">
                    <figure className="grid gap-0.5">
                      <span className="flex h-11 min-w-[112px] items-center justify-center rounded bg-white p-1.5">
                        <RgbaView className="max-h-8 max-w-[136px] object-contain" label={COPY.logoSwatchAlt('white')} pixels={logoPixels} />
                      </span>
                      <figcaption className="text-[11px] text-secondary">{COPY.logoWhiteSwatch}</figcaption>
                    </figure>
                    <figure className="grid gap-0.5">
                      <span className="flex h-11 min-w-[112px] items-center justify-center rounded bg-black/90 p-1.5">
                        <RgbaView className="max-h-8 max-w-[136px] object-contain" label={COPY.logoSwatchAlt('dark')} pixels={logoPixels} />
                      </span>
                      <figcaption className="text-[11px] text-secondary">{COPY.logoDarkSwatch}</figcaption>
                    </figure>
                  </div>
                </FormRow>
              ) : null}

              <FormRow label={COPY.logoCornerLabel}>
                <Select
                  className="w-56"
                  disabled={disabled}
                  label={COPY.logoCornerLabel}
                  onChange={choice => {
                    const mark = choice === 'surface-quad'
                      ? { ...activeMark, placement: 'surface-quad' as const }
                      : { ...activeMark, corner: choice as GeneralImageMethodLogoCorner,
                        ...(matchOriginal ? { placement: 'canvas-anchor' as const } : {}) };
                    onChange({ policy: 'replace', mark });
                  }}
                  options={cornerOptions}
                  value={matchOriginal ? 'surface-quad' : activeMark.corner}
                />
              </FormRow>

              <FormRow label={COPY.logoWidthLabel}>
                <div className="flex items-center gap-3">
                  <MethodValueGlyph
                    disabled={disabled || matchOriginal}
                    kind="size"
                    label={COPY.logoWidthLabel}
                    valueText={COPY.logoWidthValue(widthPercent, activeMark.placement === 'canvas-anchor')}
                    max={GENERAL_IMAGE_METHOD_MARK_LIMITS.maxSizeFraction * 100}
                    min={GENERAL_IMAGE_METHOD_MARK_LIMITS.minSizeFraction * 100}
                    onChange={value => onChange({ policy: 'replace', mark: { ...activeMark, size: Math.round(value * 10) / 1000 } })}
                    step={1}
                    value={widthPercent}
                  />
                  <span aria-hidden="true" className="text-[11px] tabular-nums text-secondary">{widthPercent}%</span>
                </div>
              </FormRow>

              <FormRow label={COPY.logoInsetLabel}>
                <div className="flex items-center gap-3">
                  <MethodValueGlyph
                    disabled={disabled || matchOriginal}
                    kind="inset"
                    label={COPY.logoInsetLabel}
                    valueText={COPY.logoInsetValue(insetPercent, insetPixels)}
                    max={GENERAL_IMAGE_METHOD_MARK_LIMITS.maxInsetFraction * 100}
                    min={0}
                    onChange={value => onChange({ policy: 'replace', mark: withReplacementMarkInset(activeMark, value / 100) })}
                    step={0.5}
                    value={insetPercent}
                  />
                  <span aria-hidden="true" className="whitespace-nowrap text-[11px] tabular-nums text-secondary">{COPY.logoInsetValue(insetPercent, insetPixels)}</span>
                </div>
              </FormRow>

              {placementError ? (
                <p className="text-[11px] text-primary" id={!fileError ? errorId : undefined} role="status">
                  {placementError}
                </p>
              ) : null}
              {sampleLogoAspectMismatch ? (
                <p className="text-[11px] text-primary" role="status">{COPY.logoAspectMismatch}</p>
              ) : null}

              {framePreview ? (
                <FormRow label={COPY.logoPreviewLabel}>
                  <figure className="grid content-start justify-items-start gap-1" data-project-method-logo-preview="true">
                    <div className="flex h-[222px] w-[222px] items-center justify-center overflow-hidden rounded bg-input">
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
                </FormRow>
              ) : null}
            </>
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
    </div>
  );
}
