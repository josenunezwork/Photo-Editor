import type { WorkingSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';

export interface AskReplacementCutoutInput {
  readonly working: WorkingSubjectCutout | null;
  readonly workingPixels: Readonly<{ width: number; height: number; data: Uint8Array }>;
  readonly hasFace: boolean;
  readonly finderUnavailable: boolean;
  readonly signal: AbortSignal;
}

export interface AskReplacementCutoutOutput {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
  readonly roughRim: boolean;
}

/**
 * Finishes Ask's subject cutout using the same edge fitting and subject-finish pass as Select Subject,
 * then chooses between the finder outline and the classical plain-wall outline by measuring both.
 * When the subject finder is unavailable (and not waiting on an offline first load), falls back to the
 * classical plain-wall outline with `roughRim: true`.
 */
export async function finishAskReplacementCutout(
  input: AskReplacementCutoutInput,
): Promise<AskReplacementCutoutOutput | null> {
  const { working, workingPixels, hasFace, finderUnavailable, signal } = input;
  if (signal.aborted) return null;
  if (finderUnavailable) {
    const { readLocalPhotoFrameFacts, localFrameProductMatte } = await import('@/lib/automation/generalImage/localFrameRunner');
    const facts = readLocalPhotoFrameFacts(workingPixels);
    if (!facts || signal.aborted) return null;
    return {
      width: workingPixels.width,
      height: workingPixels.height,
      alpha: localFrameProductMatte(facts, workingPixels),
      roughRim: true,
    };
  }
  if (working && Math.min(workingPixels.width, workingPixels.height) < 64) {
    return { width: working.width, height: working.height, alpha: working.alpha, roughRim: false };
  }
  const [
    { fitHardCutoutEdge, hasHardOutline },
    { finishFoundSubject },
    { chooseCutoutOutline },
    { readLocalPhotoFrameFacts, localFrameProductMatte },
  ] = await Promise.all([
    import('@/lib/selection/hardCutoutEdge'),
    import('@/lib/selection/subjectFinish'),
    import('@/lib/automation/agent/creativePartner/regions/cutoutOutlineChoice'),
    import('@/lib/automation/generalImage/localFrameRunner'),
  ]);
  if (signal.aborted) return null;
  const { width, height, data } = workingPixels;
  const rawAlpha = working?.alpha ?? null;
  const fitted = rawAlpha && hasHardOutline(rawAlpha, width, height) ? fitHardCutoutEdge(rawAlpha, workingPixels) : rawAlpha;
  const finished = await finishFoundSubject(
    fitted ? { alpha: fitted, unsure: false, byContrast: working?.byContrast, person: hasFace } : null,
    width,
    height,
    {
      preview: async () => workingPixels,
      full: async () => workingPixels,
      refine: async (seed, grid) => {
        const { refineFullSubjectCutout } = await import('@/lib/automation/agent/creativePartner/regions/subjectCutoutFull');
        return refineFullSubjectCutout(width, height, data.slice(), seed.slice(), grid, signal);
      },
    },
  );
  if (signal.aborted || !finished) return null;
  const facts = hasFace || working?.guidedByRegion ? null : readLocalPhotoFrameFacts(workingPixels);
  const wallAlpha = facts ? localFrameProductMatte(facts, workingPixels) : null;
  const chosen = chooseCutoutOutline({
    width,
    height,
    rgba: data,
    finderAlpha: finished.alpha,
    rawFinderAlpha: rawAlpha,
    wallAlpha,
    wallIsGlass: facts?.refractiveTrimap === true,
    hasFace,
    guidedByRegion: working?.guidedByRegion === true,
  });
  return { width, height, alpha: chosen.alpha, roughRim: false };
}
