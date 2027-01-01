/** What a run does with a photo whose product needs more enlargement than its Look allows. */
import type { Size } from '@/lib/marketplace/types';
import { smallerLocalMethodCanvas } from './methodLocalFraming';
import type { LocalMethodResult } from './methodLocalRunner';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { GENERAL_IMAGE_METHOD_MARK_LIMITS } from './methodRecipeTypes';
import type { SmallPhotosAnswer } from './methodRunAnswers';
import type { GeneralImageMethodDefinition } from './methodTypes';

/** Marketplaces offer zoom only from 1000 px on the shorter edge, so a release never ships a smaller frame below it. */
export const CATALOGUE_RELEASE_MIN_EDGE = 1000;
/** How far under the Look's share of the frame a product may fall before a smaller frame shows it better. */
const CATALOGUE_SIZE_GAP = 0.04;

export type LocalLook = Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }>;
export type SmallPhotoFraming = 'smaller-frame' | 'limited-enlargement' | 'more-enlargement' | 'keep-size';
/** `framingFallback` names the Look that made the picture when it is not the run's own. */
export type SmallPhotoResult = LocalMethodResult & {
  readonly framingFallback?: { readonly kind: SmallPhotoFraming; readonly method: LocalLook };
};
export interface SmallPhoto {
  readonly source: Size;
  readonly parameters?: Readonly<Record<string, number | boolean | string>>;
  /**
   * Runs a Look over the photo. `margin` is given when it is not the run's own: a program compiled from the run's Look
   * carries that Look's margin, and the runner refuses one whose margin is not the frame's.
   */
  run(look: LocalLook, margin?: number): Promise<LocalMethodResult>;
}

interface SmallProductFit { readonly method: LocalLook; readonly margin?: number; readonly kind: 'limited-enlargement' | 'keep-size' }

const withArtifact = (look: LocalLook, changes: Partial<LocalLook['artifact']>): LocalLook | null => {
  const parsed = parseStoredGeneralImageMethodDefinition({ ...look, artifact: { ...look.artifact, ...changes } });
  return parsed?.schema === 'general-image-method-v6' ? parsed : null;
};

const lookMargin = (method: LocalLook, parameters: SmallPhoto['parameters']): number | null => {
  const frame = method.artifact.helpers.find(helper => helper.op === 'frame-subject');
  if (frame?.op !== 'frame-subject') return null;
  const binding = frame.margin;
  const value = typeof binding === 'number' ? binding
    : parameters?.[binding.parameter] ?? method.parameters.find(parameter => parameter.name === binding.parameter)?.default;
  return typeof value === 'number' ? value : null;
};

/** The product at its own size, never enlarged. Under a tenth of the span the Look gives it, it stays held. */
const nativeFit = (look: LocalLook, canvas: Size): SmallProductFit[] => {
  const fitted = withArtifact(look, { targetProfile: { ...look.artifact.targetProfile, width: canvas.width, height: canvas.height },
    whenTooSmall: 'keep-size', keepSizeMinFill: GENERAL_IMAGE_METHOD_MARK_LIMITS.minKeepSizeMinFill });
  return fitted ? [{ method: fitted, kind: 'keep-size' }] : [];
};

/**
 * The ways to finish a product that needs more enlargement than its Look allows, best first. The Look's own frame with a
 * wider margin is best while the product stays near the Look's share of it. Past that a release prefers a smaller frame of
 * the same shape (never under its minimum), which keeps the product's share, then the full frame at the limit, then native
 * scale; `sameFrame` leaves the smaller frame out. `needs` is recorded to two decimals, so every size errs small and none
 * asks for more than the limit.
 */
function smallProductFits(method: LocalLook, parameters: SmallPhoto['parameters'], { needs, limit }: { needs: number; limit: number }, sameFrame: boolean): SmallProductFit[] {
  const margin = lookMargin(method, parameters);
  if (margin === null) return [];
  const { artifact } = method, { width, height } = artifact.targetProfile;
  const most = needs + 0.005, share = 1 - 2 * margin;
  const enlarged = (canvas: Size): SmallProductFit[] => {
    const needed = most * Math.max(canvas.width / width, canvas.height / height);
    const targetProfile = { ...artifact.targetProfile, ...canvas };
    if (needed <= limit) {
      const fitted = withArtifact(method, { targetProfile });
      return fitted ? [{ method: fitted, kind: 'limited-enlargement' }] : [];
    }
    if (limit <= 1) return [];
    const wider = Math.ceil((1 - share * limit / needed) / 2 * 10_000) / 10_000;
    const fitted = withArtifact(method, { targetProfile,
      helpers: artifact.helpers.map(helper => helper.op === 'frame-subject' ? { ...helper, margin: wider } : helper) });
    return fitted ? [{ method: fitted, margin: wider, kind: 'limited-enlargement' }] : [];
  };
  const full = { width, height };
  const shrink = Math.min(1, Math.max(limit / most, CATALOGUE_RELEASE_MIN_EDGE / Math.min(width, height)));
  const smaller = { width: Math.floor(width * shrink + 1e-6), height: Math.floor(height * shrink + 1e-6) };
  const near = share - share * limit / most <= CATALOGUE_SIZE_GAP;
  if (sameFrame || near || shrink === 1) return [...enlarged(full), ...nativeFit(method, full)];
  return [...enlarged(smaller), ...enlarged(full), ...nativeFit(method, smaller), ...nativeFit(method, full)];
}

/** The enlargement the Look's frame needs, and the most the Look allows. */
async function neededEnlargement(look: LocalLook, held: LocalMethodResult, photo: SmallPhoto): Promise<{ needs: number; limit: number } | null> {
  let { requiredEnlargement: needs, enlargementLimit: limit } = held.receipt;
  if (needs === undefined || limit === undefined) {
    // A keep-size Look does not record what it needed; the same Look without that setting does.
    const { whenTooSmall: _whenTooSmall, keepSizeMinFill: _keepSizeMinFill, ...artifact } = look.artifact;
    ({ requiredEnlargement: needs, enlargementLimit: limit } = (await photo.run({ ...look, artifact })).receipt);
  }
  return needs === undefined || limit === undefined ? null : { needs, limit };
}

/** Size is all that holds the photo. Every check that runs after the framing is still open. */
export const heldForSize = (result: { readonly status: string; readonly receipt: { readonly failures: readonly string[] } }): boolean =>
  result.status === 'needs-check' && result.receipt.failures.length === 1 && result.receipt.failures[0] === 'source-enlargement-required';

/**
 * Applies a person's answer for the run to one photo. Only a photo that the Look itself holds for its size is run again, so
 * an answer never changes a picture the Look makes. Every answer keeps the size the Look asks for.
 */
export async function answerSmallPhoto(answer: SmallPhotosAnswer, look: LocalLook, held: LocalMethodResult, photo: SmallPhoto): Promise<SmallPhotoResult> {
  if (answer === 'ask' || !heldForSize(held)) return held;
  if (answer === 'larger') {
    const method = withArtifact(look, { maxEnlargement: GENERAL_IMAGE_METHOD_MARK_LIMITS.maxEnlargement });
    if (!method) return held;
    const result = await photo.run(method);
    // Still too small: the record then gives the limit the person allowed, not the Look's.
    return heldForSize(result) ? result : { ...result, framingFallback: { kind: 'more-enlargement', method } };
  }
  const size = answer === 'finish' ? await neededEnlargement(look, held, photo) : null;
  const fits = answer === 'keep-size' ? nativeFit(look, look.artifact.targetProfile) : size ? smallProductFits(look, photo.parameters, size, true) : [];
  let refused: SmallPhotoResult | undefined;
  for (const { method, margin, kind } of fits) {
    const result = { ...await photo.run(method, margin), framingFallback: { kind, method } };
    if (result.status === 'checks-passed') return result;
    // Once the product fits, a later check's refusal is the photo's real reason.
    if (!heldForSize(result)) refused ??= result;
  }
  return refused ?? held;
}

/** The most a Look itself lets a product be enlarged. */
export const lookEnlargement = (look: LocalLook): number => look.artifact.maxEnlargement ?? GENERAL_IMAGE_METHOD_MARK_LIMITS.defaultEnlargement;

/** The widest margin a Look may have, and how often a margin is corrected before the product keeps its own size. */
const WIDEST_MARGIN = 0.45, MOST_TRIES = 6;

/**
 * For a run in which nobody answers: a photo held for size alone is enlarged as far as any Look may, and what is still too
 * small keeps the size it can have. A Look set to enlarge less than usual keeps its own limit. Unlike a person's `finish`, the
 * first check that refuses the fitted picture holds the photo: no other size is tried to get past it. `needs` is the
 * enlargement that the Look's own frame asks for.
 *
 * A logo in a corner or a product cut off at an edge makes the room differ from the margin, so the margin is corrected by
 * what each refused try still needed.
 */
export async function standSmallPhoto(look: LocalLook, held: LocalMethodResult, photo: SmallPhoto): Promise<LocalMethodResult & {
  readonly framingFallback?: { readonly kind: SmallPhotoFraming; readonly method: LocalLook; readonly needs: number };
}> {
  if (!heldForSize(held)) return held;
  const { defaultEnlargement: usual, maxEnlargement: most } = GENERAL_IMAGE_METHOD_MARK_LIMITS;
  const limit = lookEnlargement(look) < usual ? lookEnlargement(look) : most;
  // Without keep-size a margin that is not wide enough is refused with a number, and never quietly gives the own size.
  const { whenTooSmall: _whenTooSmall, keepSizeMinFill: _keepSizeMinFill, ...artifact } = look.artifact;
  const method = withArtifact({ ...look, artifact }, { maxEnlargement: limit });
  const margin = lookMargin(look, photo.parameters), size = await neededEnlargement(look, held, photo);
  if (!method || margin === null || !size) return held;
  const { needs } = size;
  if (limit > 1 && needs <= limit) {
    const result = await photo.run(method);
    if (!heldForSize(result)) return { ...result, framingFallback: { kind: 'limited-enlargement', method, needs } };
  }
  let before: { margin: number; needs: number } | undefined, last = { margin, needs };
  for (let tries = 0; limit > 1 && tries < MOST_TRIES && last.margin < WIDEST_MARGIN; tries++) {
    // `needs` has two decimals, so the product stays a hair under the limit and never over it.
    const over = last.needs + 0.005 - limit, slope = before ? (before.needs - last.needs) / (last.margin - before.margin) : 0;
    const wider = slope > 0 ? last.margin + over / slope : (1 - (1 - 2 * last.margin) * limit / (last.needs + 0.005)) / 2;
    const next = Math.min(WIDEST_MARGIN, Math.max(last.margin + 0.0005, Math.ceil(wider * 10_000) / 10_000));
    const fitted = withArtifact(method, { helpers: artifact.helpers.map(helper => helper.op === 'frame-subject' ? { ...helper, margin: next } : helper) });
    if (!fitted) break;
    const result = await photo.run(fitted, next);
    if (!heldForSize(result)) return { ...result, framingFallback: { kind: 'limited-enlargement', method: fitted, needs } };
    const still = result.receipt.requiredEnlargement;
    if (still === undefined) break;
    // The first step starts beside the logo and ends clear of it, so its slope says nothing about the next one.
    before = tries ? last : undefined;
    last = { margin: next, needs: still };
  }
  for (const fit of nativeFit(look, look.artifact.targetProfile)) {
    const result = await photo.run(fit.method);
    if (!heldForSize(result)) return { ...result, framingFallback: { kind: fit.kind, method: fit.method, needs } };
  }
  return held;
}

/** A release finishes every product it can within the Look's limit; size alone never leaves a photo for a person. */
export async function finishSmallReleasePhoto(look: LocalLook, first: LocalMethodResult, photo: SmallPhoto): Promise<SmallPhotoResult> {
  // A picture the Look made at the product's own size may still be enlarged to the limit.
  const tooSmall = (value: LocalMethodResult) => value.status === 'needs-check' ? heldForSize(value) : value.receipt.derived?.marginAdjusted === true;
  if (!tooSmall(first)) return first;
  const { width, height } = look.artifact.targetProfile;
  const canvas = smallerLocalMethodCanvas(look.artifact.targetProfile, photo.source);
  let method = look, held = first;
  if (canvas && Math.min(canvas.width, canvas.height) >= CATALOGUE_RELEASE_MIN_EDGE) {
    const fitted = withArtifact(look, { targetProfile: { ...look.artifact.targetProfile, ...canvas } });
    if (fitted) {
      method = fitted;
      const retry = await photo.run(fitted);
      if (retry.status === 'checks-passed' && !tooSmall(retry)) return { ...retry, framingFallback: { kind: 'smaller-frame', method: fitted } };
      // A later check can reveal a separate problem once the photo fits the frame.
      if (!tooSmall(retry) && first.status === 'needs-check') return retry;
      if (tooSmall(retry)) held = retry;
      else method = look;
    }
  }
  const size = await neededEnlargement(method, held, photo);
  let refused: LocalMethodResult | undefined;
  for (const fit of size ? smallProductFits(method, photo.parameters, size, false) : []) {
    const retry = await photo.run(fit.method, fit.margin);
    if (retry.status === 'checks-passed') return { ...retry, framingFallback: { kind: fit.kind, method: fit.method } };
    // Once the product fits, a later check's refusal is the photo's real reason, and lets the release keep a logo it cannot remove.
    if (!tooSmall(retry)) refused ??= retry;
  }
  const kept = method.artifact.targetProfile;
  return held.status === 'checks-passed'
    ? { ...held, framingFallback: { kind: kept.width === width && kept.height === height ? 'keep-size' : 'smaller-frame', method } } : refused ?? held;
}
