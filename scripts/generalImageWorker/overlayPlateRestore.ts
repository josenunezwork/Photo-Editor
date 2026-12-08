/**
 * Deterministic post-edit plate restoration for overlay-text removals.
 *
 * Runs unmix_overlay_text(..., mode='plates', base_rgba=<edit result>, clean_white_backdrop=True)
 * directly in the worker sandbox after an image edit on an overlay-text removal mask whenever the
 * overlay is purely translucent with no drop shadow (hasDropShadow == 0) and at least one plate
 * or label area is recovered. Keeps outside-mask pixels bit-exact and records compact telemetry
 * plus recovered plate rectangles for the critic review gate.
 */
import { parseGeneralImageExperimentOutcome } from '@/lib/automation/generalImage/protocol';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageExperimentOutcome,
  type GeneralImageExperimentRequest,
  type GeneralImageInspectionRect,
  type GeneralImagePixels,
} from '@/lib/automation/generalImage/types';
import { isRemovalRequest } from '@/lib/automation/generalImage/removalRequest';
import { generalImageShippedHelperSource, measuredMarkRemovalProgram } from './pythonPreludes';

export const OVERLAY_PLATE_RESTORE_MAX_RECTS = 6;
export const OVERLAY_FLAT_PANEL_MAX_RECTS = 4;
const MAX_MEASUREMENTS = 32;
const MAX_SUMMARY = 4000;

/**
 * Family-regex overlay routing is retired (engine v3, 43cb09942): prompt wording cannot tell overlay lettering from
 * a sticker or a defect, and this predicate also steers planner guidance and the paid mask footprint, so it stays false.
 * Post-edit plate restoration runs on `isOverlayPlateRestoreIntent` plus measured pixel evidence instead.
 */
export function isOverlayTextRemovalTask(_texts: readonly (string | null | undefined)[], _proposedEdits?: readonly string[]): boolean {
  return false;
}

/**
 * The person asked for something to be removed. Intent alone never triggers restoration: the sandbox must also measure
 * the substrate showing through the mark (`overlaySubstrateTransmits`), so a misread prompt does nothing.
 */
export function isOverlayPlateRestoreIntent(texts: readonly (string | null | undefined)[]): boolean {
  return isRemovalRequest(texts.filter((text): text is string => typeof text === 'string').join('. '));
}

/**
 * Pixel evidence for the restore path: reuses the removal entrypoint's `_removal_substrate_transmits`, which is true
 * only for translucent ink whose substrate edges continue inside the mark at one attenuated contrast. An opaque
 * sticker (or a mask drawn loose around one) is false. The program names no shipped helper, so no second prelude is added.
 */
export const OVERLAY_SUBSTRATE_EVIDENCE_PROGRAM = [
  measuredMarkRemovalProgram(false, false),
  'def edit(images, context):',
  "    src = images[context['sourceAssetId']]",
  "    mask = images['mask'][..., 3] > 0",
  '    transmits = False',
  '    if mask.any() and not mask.all() and bool((src[..., 3] == 255).all()):',
  '        transmits = bool(_removal_substrate_transmits(src[..., :3], mask, ndimage.distance_transform_edt(~mask)))',
  "    return {'kind': 'observation', 'summary': 'Measured substrate transmission through the mark.', 'measurements': {'overlaySubstrateTransmits': 1 if transmits else 0}}",
].join('\n');

/** Deterministic worker program that runs plate restoration and flat-panel tonal levelling inside the sandboxed Python toolkit. */
export const OVERLAY_PLATE_RESTORE_PROGRAM = generalImageShippedHelperSource([
  'def edit(images, context):',
  "    src = images[context['sourceAssetId']]",
  "    mask = images['mask'][..., 3] > 0",
  "    base = images['edit_result']",
  "    r = unmix_overlay_text(src, mask, mode='plates', base_rgba=base, edit_mask=mask, clean_white_backdrop=True)",
  "    m = r['measurements']",
  "    rects = r.get('plateRects') or []",
  "    plates_ok = int(m.get('isTranslucent', 0)) == 1 and int(m.get('hasDropShadow', 0)) == 0 and len(rects) > 0",
  "    working = r['pixels'] if plates_ok else base",
  '    pm = np.zeros(mask.shape, dtype=bool)',
  '    for box in rects:',
  '        pm[int(box[1]):int(box[3]), int(box[0]):int(box[2])] = True',
  '    fp = level_flat_panels(working, mask, protect_mask=pm)',
  "    fpm = fp['measurements']",
  "    fp_rects = fp.get('panelRects') or []",
  "    fp_ok = int(fpm.get('flatPanelLeveled', 0)) == 1",
  '    # Keep measurements strictly to compact scalar counts (12 keys <= 32-key wire cap); pack bounded rect lists in summary.',
  '    out_m = {',
  "        'overlayPlateRestoreApplied': 1 if plates_ok else 0,",
  "        'overlayPlateIsTranslucent': int(m.get('isTranslucent', 0)),",
  "        'overlayPlateHasDropShadow': int(m.get('hasDropShadow', 0)),",
  "        'overlayPlateCount': len(rects),",
  "        'overlayPlatePixels': int(m.get('platePixels', 0)),",
  "        'overlayPlateWhiteCleanedPx': int(m.get('whiteBackdropCleanedPx', 0)),",
  "        'overlayPlateChangedPixels': int(m.get('changedPixels', 0)),",
  "        'flatPanelLeveled': 1 if fp_ok else 0,",
  "        'flatPanelCount': int(fpm.get('flatPanelCount', 0)),",
  "        'flatPanelPixels': int(fpm.get('flatPanelPixels', 0)),",
  "        'flatPanelShiftBefore': float(fpm.get('flatPanelShiftBefore', 0.0)),",
  "        'flatPanelShiftAfter': float(fpm.get('flatPanelShiftAfter', 0.0)),",
  '    }',
  `    plate_tag = ';'.join(f'{int(b[0])},{int(b[1])},{int(b[2])},{int(b[3])}' for b in rects[:${OVERLAY_PLATE_RESTORE_MAX_RECTS}])`,
  `    panel_tag = ';'.join(f'{int(b[0])},{int(b[1])},{int(b[2])},{int(b[3])}' for b in fp_rects[:${OVERLAY_FLAT_PANEL_MAX_RECTS}])`,
  "    rect_tag = f' [rects plates={plate_tag} panels={panel_tag}]' if (plate_tag or panel_tag) else ''",
  '    if plates_ok or fp_ok:',
  "        return {'pixels': fp['pixels'], 'summary': f'Restored overlay-text plates and leveled flat panels on device.{rect_tag}', 'measurements': out_m}",
  "    return {'kind': 'observation', 'summary': f'Skipped overlay-text plate composite.{rect_tag}', 'measurements': out_m}",
].join('\n'));

export interface ParsedOverlayPlateMeasurements {
  readonly applied: boolean;
  readonly isTranslucent: boolean;
  readonly hasDropShadow: boolean;
  readonly platesRecovered: number;
  readonly platePixels: number;
  readonly whiteBackdropCleanedPx: number;
  readonly changedPixels: number;
  readonly plateRects: readonly GeneralImageInspectionRect[];
  readonly flatPanelLeveled: boolean;
  readonly flatPanelCount: number;
  readonly flatPanelPixels: number;
  readonly flatPanelShiftBefore: number;
  readonly flatPanelShiftAfter: number;
  readonly flatPanelRects: readonly GeneralImageInspectionRect[];
}

export interface OverlayPlateRestoreReview {
  readonly platesRecovered: number;
  readonly restoreApplied: boolean;
  readonly hasDropShadow: boolean;
  readonly plateRects: readonly GeneralImageInspectionRect[];
  readonly flatPanelRects?: readonly GeneralImageInspectionRect[];
}

export interface PostEditOverlayPlateRestoreOutcome {
  readonly applied: boolean;
  readonly pixels: GeneralImagePixels;
  readonly measurements: Readonly<Record<string, number>>;
  readonly summaryNote: string | null;
  readonly review: OverlayPlateRestoreReview | null;
}

const RESERVED_KEYS: readonly string[] = Object.freeze([
  'overlayPlateRestoreFailed',
  'overlayPlateRestoreApplied',
  'overlayPlateCount',
  'overlayPlatePixels',
  'overlayPlateWhiteCleanedPx',
  'overlayPlateHasDropShadow',
  'overlayPlateChangedPixels',
  'flatPanelLeveled',
  'flatPanelCount',
  'flatPanelPixels',
  'flatPanelShiftBefore',
  'flatPanelShiftAfter',
  'taskRegionsOracle',
  'taskRegionsMismatch',
  'collateralFlagged',
  'collateralGateSkipped',
  'collateralAllowedRegionsOnly',
  'collateral_d_meanshift_max',
  'collateral_a_task_comparea',
  'collateral_c_halo_dL_max',
  'collateral_s_smear',
  'collateral_g_edge_shift',
  'registrationShiftX',
  'registrationShiftY',
  'registrationScale',
]);

const SUMMARY_RECTS_TAG_RE = /\[rects\s+plates=([0-9,;]*)\s+panels=([0-9,;]*)\]/;

function clampBox(
  rawX0: number,
  rawY0: number,
  rawX1: number,
  rawY1: number,
  width: number,
  height: number,
): GeneralImageInspectionRect | null {
  if (
    !Number.isFinite(rawX0)
    || !Number.isFinite(rawY0)
    || !Number.isFinite(rawX1)
    || !Number.isFinite(rawY1)
  ) return null;
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(rawX0)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(rawY0)));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil(rawX1)));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil(rawY1)));
  return x1 > x0 && y1 > y0 ? Object.freeze({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }) : null;
}

function parsePackedRectList(
  rawList: string,
  maxRects: number,
  width: number,
  height: number,
): readonly GeneralImageInspectionRect[] {
  if (!rawList) return Object.freeze([]);
  const rects: GeneralImageInspectionRect[] = [];
  for (const item of rawList.split(';')) {
    if (rects.length >= maxRects) break;
    const parts = item.split(',');
    if (parts.length !== 4) continue;
    const clamped = clampBox(Number(parts[0]), Number(parts[1]), Number(parts[2]), Number(parts[3]), width, height);
    if (clamped) rects.push(clamped);
  }
  return Object.freeze(rects);
}

function parseRectPrefix(
  measurements: Readonly<Record<string, number>>,
  prefix: string,
  maxRects: number,
  width: number,
  height: number,
): readonly GeneralImageInspectionRect[] {
  const rects: GeneralImageInspectionRect[] = [];
  for (let i = 1; i <= maxRects; i += 1) {
    const rawX0 = measurements[`${prefix}${i}X0`];
    const rawY0 = measurements[`${prefix}${i}Y0`];
    const rawX1 = measurements[`${prefix}${i}X1`];
    const rawY1 = measurements[`${prefix}${i}Y1`];
    if (
      typeof rawX0 !== 'number'
      || typeof rawY0 !== 'number'
      || typeof rawX1 !== 'number'
      || typeof rawY1 !== 'number'
    ) continue;
    const clamped = clampBox(rawX0, rawY0, rawX1, rawY1, width, height);
    if (clamped) rects.push(clamped);
  }
  return Object.freeze(rects);
}

/** Extracts typed overlay-plate and flat-panel levelling measurements and clamped source-pixel rectangles from the worker program report. */
export function parseOverlayPlateRestoreMeasurements(
  measurements: Readonly<Record<string, number>>,
  width: number,
  height: number,
  summary?: string,
): ParsedOverlayPlateMeasurements | null {
  if (typeof measurements.overlayPlateRestoreApplied !== 'number') return null;
  const num = (key: string) => {
    const value = measurements[key];
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  };
  const dec = (key: string) => {
    const value = measurements[key];
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value * 100) / 100) : 0;
  };
  const tagMatch = typeof summary === 'string' ? SUMMARY_RECTS_TAG_RE.exec(summary) : null;
  const plateRects = tagMatch
    ? parsePackedRectList(tagMatch[1] ?? '', OVERLAY_PLATE_RESTORE_MAX_RECTS, width, height)
    : parseRectPrefix(measurements, 'overlayPlate', OVERLAY_PLATE_RESTORE_MAX_RECTS, width, height);
  const flatPanelRects = tagMatch
    ? parsePackedRectList(tagMatch[2] ?? '', OVERLAY_FLAT_PANEL_MAX_RECTS, width, height)
    : parseRectPrefix(measurements, 'flatPanel', OVERLAY_FLAT_PANEL_MAX_RECTS, width, height);
  return Object.freeze({
    applied: num('overlayPlateRestoreApplied') === 1,
    isTranslucent: num('overlayPlateIsTranslucent') === 1,
    hasDropShadow: num('overlayPlateHasDropShadow') === 1,
    platesRecovered: Math.max(num('overlayPlateCount'), plateRects.length),
    platePixels: num('overlayPlatePixels'),
    whiteBackdropCleanedPx: num('overlayPlateWhiteCleanedPx'),
    changedPixels: num('overlayPlateChangedPixels'),
    plateRects,
    flatPanelLeveled: num('flatPanelLeveled') === 1,
    flatPanelCount: Math.max(num('flatPanelCount'), flatPanelRects.length),
    flatPanelPixels: num('flatPanelPixels'),
    flatPanelShiftBefore: dec('flatPanelShiftBefore'),
    flatPanelShiftAfter: dec('flatPanelShiftAfter'),
    flatPanelRects,
  });
}

/** Merges overlay-plate measurements into an image-edit result while keeping total keys within the 32-key wire cap. */
export function mergeOverlayPlateMeasurements(
  existing: Readonly<Record<string, number>>,
  plateMetrics: Readonly<Record<string, number>>,
  max = MAX_MEASUREMENTS,
): Record<string, number> {
  const combined: Record<string, number> = { ...existing, ...plateMetrics };
  const entries = Object.entries(combined);
  if (entries.length <= max) return combined;
  const reserved = new Set(RESERVED_KEYS.filter(key => key in combined).slice(0, max));
  let room = max - reserved.size;
  return Object.fromEntries(entries.filter(([key]) => reserved.has(key) || room-- > 0));
}

export function appendOverlayPlateSummary(summary: string, note: string | null): string {
  if (!note) return summary;
  const joined = summary.trim().length > 0 ? `${summary.trim()} ${note}` : note;
  return joined.length <= MAX_SUMMARY ? joined : summary;
}

export interface PostEditOverlayPlateRestoreRunner {
  experiment(request: GeneralImageExperimentRequest, signal: AbortSignal): Promise<GeneralImageExperimentOutcome>;
}

/** What this task's local (pass-1) remove-mark runs measured, tallied per task. Refused runs report nothing and count as neither. */
export interface LocalRemovalEvidence { opaque: number; translucent: number }

/** Tally one successful local remove-mark outcome. Unmix (method 2) or a translucent-ink flag is translucent; fill/LaMa/patch are not. */
export function recordLocalRemovalEvidence(
  evidence: LocalRemovalEvidence | undefined,
  measurements: Readonly<Record<string, number>>,
): LocalRemovalEvidence {
  const next = { opaque: evidence?.opaque ?? 0, translucent: evidence?.translucent ?? 0 };
  const method = measurements.removalMethod;
  if (method === 2 || measurements.translucentInkEvidence === 1) next.translucent += 1;
  else if (method === 1 || method === 3 || method === 4) next.opaque += 1;
  return next;
}

/** True when pass 1 removed at least one mark locally and none of them showed translucent ink: the probe cannot find any. */
export function localRemovalProvesOpaque(evidence: LocalRemovalEvidence | undefined): boolean {
  return evidence !== undefined && evidence.opaque > 0 && evidence.translucent === 0;
}

export interface RunPostEditOverlayPlateRestoreInput {
  /** Pass 1 already showed every local target opaque: skip the sandbox substrate probe. */
  readonly skipSubstrateProbe?: boolean;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly source: GeneralImageAsset;
  readonly editResult: GeneralImagePixels;
  readonly mask: GeneralImagePixels;
  readonly runner: PostEditOverlayPlateRestoreRunner;
  readonly signal: AbortSignal;
  readonly restoreOutside?: (pixels: GeneralImagePixels) => GeneralImagePixels | null;
}

function explicitFailureFallback(
  editResult: GeneralImagePixels,
  reason: string,
  diagnosticCode?: string,
): PostEditOverlayPlateRestoreOutcome {
  const detail = diagnosticCode ? `${reason}: ${diagnosticCode}` : reason;
  process.stderr.write(`overlay-plate-restore: failed (${detail}); falling back to image-edit pixels.\n`);
  return Object.freeze({
    applied: false,
    pixels: editResult,
    measurements: Object.freeze({
      overlayPlateRestoreFailed: 1,
      overlayPlateRestoreApplied: 0,
      flatPanelLeveled: 0,
    }),
    summaryNote: `Worker overlay-plate restore failed (${detail}); fell back to image-edit pixels.`,
    review: null,
  });
}

/** True only when the sandbox measured translucent ink over a visible substrate. Any failure counts as no evidence. */
async function substrateTransmitsThroughMark(input: RunPostEditOverlayPlateRestoreInput): Promise<boolean> {
  const { source, mask } = input;
  try {
    const outcome = parseGeneralImageExperimentOutcome(await input.runner.experiment({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: input.taskId,
      intentEpoch: input.intentEpoch,
      program: OVERLAY_SUBSTRATE_EVIDENCE_PROGRAM,
      assets: [
        { id: 'source', name: source.name, role: 'source', width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 },
        { id: 'mask', name: 'Mask', role: 'mask', width: mask.width, height: mask.height, rgbaBase64: mask.rgbaBase64 },
      ],
    }, input.signal));
    return outcome?.kind === 'observation' && outcome.report.measurements.overlaySubstrateTransmits === 1;
  } catch (error) {
    if (input.signal.aborted) throw error;
    return false;
  }
}

/**
 * Runs deterministic post-edit unmix_overlay_text(mode='plates', clean_white_backdrop=True) inside the worker sandbox.
 * Returns null when the substrate-transmission evidence is absent (or pass 1 already proved the targets opaque), the image exceeds pixel limits or a test stub omits plate telemetry; parse failures,
 * refusals, and execution errors return an explicit fallback with a visible failure note instead of dropping silently.
 */
export async function runPostEditOverlayPlateRestore(
  input: RunPostEditOverlayPlateRestoreInput,
): Promise<PostEditOverlayPlateRestoreOutcome | null> {
  const { source, editResult, mask } = input;
  if (
    source.width < 1 || source.height < 1
    || editResult.width !== source.width || editResult.height !== source.height
    || mask.width !== source.width || mask.height !== source.height
    || source.width * source.height * 3 > GENERAL_IMAGE_LIMITS.maxTotalPixels
  ) {
    return null;
  }
  if (input.skipSubstrateProbe) return null;
  if (!await substrateTransmitsThroughMark(input)) return null;
  const assets: readonly GeneralImageAsset[] = [
    { id: 'source', name: source.name, role: 'source', width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 },
    { id: 'mask', name: 'Mask', role: 'mask', width: mask.width, height: mask.height, rgbaBase64: mask.rgbaBase64 },
    { id: 'edit_result', name: 'Edit result', role: 'reference', width: editResult.width, height: editResult.height, rgbaBase64: editResult.rgbaBase64 },
  ];
  let rawOutcome: unknown;
  try {
    rawOutcome = await input.runner.experiment({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: input.taskId,
      intentEpoch: input.intentEpoch,
      program: OVERLAY_PLATE_RESTORE_PROGRAM,
      assets,
    }, input.signal);
  } catch (error) {
    if (input.signal.aborted) throw error;
    return explicitFailureFallback(editResult, 'execution error');
  }
  const outcome = parseGeneralImageExperimentOutcome(rawOutcome);
  if (!outcome) return explicitFailureFallback(editResult, 'outcome failed to parse');
  if (outcome.kind === 'refused') return explicitFailureFallback(editResult, 'experiment refused', outcome.diagnostic.code);
  const parsed = parseOverlayPlateRestoreMeasurements(outcome.report.measurements, source.width, source.height, outcome.report.summary);
  if (!parsed) return null;

  const hasFlatPanelTelemetry = typeof outcome.report.measurements.flatPanelLeveled === 'number';
  const platesApplied = outcome.kind === 'candidate' && parsed.applied;
  const flatPanelApplied = outcome.kind === 'candidate' && parsed.flatPanelLeveled;
  const telemetry: Record<string, number> = {
    overlayPlateRestoreApplied: platesApplied ? 1 : 0,
    overlayPlateCount: parsed.platesRecovered,
    overlayPlatePixels: parsed.platePixels,
    overlayPlateWhiteCleanedPx: parsed.whiteBackdropCleanedPx,
    overlayPlateHasDropShadow: parsed.hasDropShadow ? 1 : 0,
    overlayPlateChangedPixels: parsed.changedPixels,
    ...(hasFlatPanelTelemetry ? {
      flatPanelLeveled: flatPanelApplied ? 1 : 0,
      flatPanelCount: parsed.flatPanelCount,
      flatPanelPixels: parsed.flatPanelPixels,
      flatPanelShiftBefore: parsed.flatPanelShiftBefore,
      flatPanelShiftAfter: parsed.flatPanelShiftAfter,
    } : {}),
  };

  const review: OverlayPlateRestoreReview | null = (parsed.plateRects.length > 0 || parsed.flatPanelRects.length > 0)
    ? Object.freeze({
        platesRecovered: parsed.platesRecovered,
        restoreApplied: platesApplied,
        hasDropShadow: parsed.hasDropShadow,
        plateRects: parsed.plateRects,
        ...(parsed.flatPanelRects.length > 0 ? { flatPanelRects: parsed.flatPanelRects } : {}),
      })
    : null;

  if (outcome.kind === 'candidate' && (parsed.applied || parsed.flatPanelLeveled)) {
    const locked = input.restoreOutside ? input.restoreOutside(outcome.pixels) : outcome.pixels;
    if (!locked) return explicitFailureFallback(editResult, 'mask lock failed');
    const notes: string[] = [];
    if (platesApplied) {
      notes.push(`Worker overlay-plate restore: composited ${parsed.platesRecovered} plate${parsed.platesRecovered === 1 ? '' : 's'} (${parsed.platePixels} px) and cleaned ${parsed.whiteBackdropCleanedPx} white-backdrop px.`);
    }
    if (flatPanelApplied) {
      notes.push(`Worker flat-panel tonal levelling: leveled ${parsed.flatPanelCount} flat panel${parsed.flatPanelCount === 1 ? '' : 's'} (${parsed.flatPanelPixels} px, mean shift ${parsed.flatPanelShiftBefore.toFixed(2)} to ${parsed.flatPanelShiftAfter.toFixed(2)}).`);
    }
    const summaryNote = notes.length > 0 ? notes.join(' ') : null;
    return Object.freeze({
      applied: true,
      pixels: locked,
      measurements: Object.freeze(telemetry),
      summaryNote,
      review,
    });
  }

  return Object.freeze({
    applied: false,
    pixels: editResult,
    measurements: Object.freeze(telemetry),
    summaryNote: null,
    review,
  });
}
