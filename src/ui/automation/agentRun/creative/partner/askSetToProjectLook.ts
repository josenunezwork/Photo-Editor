import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Size } from '@/lib/marketplace/types';
import type { HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import {
  HAND_BUILT_MAX_MARGIN,
  HAND_BUILT_MIN_MARGIN,
  handBuiltSizeIssue,
  validHandBuiltBackground,
} from '@/lib/automation/generalImage/methodHandBuiltLimits';

export type AskSetProjectLookSettings = Readonly<HandBuiltMethodSettings & { size: Size }>;

export interface AskSetProjectLookSample {
  readonly photo: LibraryDocumentRef;
  readonly file?: File;
}

export interface AskSetProjectLookOffer {
  readonly project: LibraryProject;
  readonly settings: AskSetProjectLookSettings;
  /** The photos tried by default (three). */
  readonly samples: readonly AskSetProjectLookSample[];
  /** Every photo the person may pick from. Absent means the default samples are the only choice. */
  readonly candidates?: readonly AskSetProjectLookSample[];
  readonly isCurrent: () => boolean;
}

/** Translate only settings the installed Project Look can carry through to the full catalogue. */
export function askSetProjectLookSettings(intent: AskSetCompiledIntent, size: Size): AskSetProjectLookSettings | null {
  const fill = intent.backgroundFill;
  if (!fill?.frameSubject || fill.transparent || fill.preserveBackground || fill.shadow !== 'keep'
    || !validHandBuiltBackground(fill.hex)
    || !Number.isFinite(fill.margin) || fill.margin < HAND_BUILT_MIN_MARGIN || fill.margin > HAND_BUILT_MAX_MARGIN
    || handBuiltSizeIssue(size)
    || (fill.frameSize && !sameSize(fill.frameSize, size))
    || (fill.frameShape === 'square' && size.width !== size.height)
    || intent.subjectFilter === 'portrait'
    || intent.toneMatch !== 'none' || intent.referenceLook || intent.directAdjustmentWords
    || intent.engineStepWords || intent.reusedOperations?.length) return null;

  return {
    name: intent.summaryLabel,
    request: intent.originalText,
    margin: fill.margin,
    background: fill.hex.toLowerCase(),
    shadow: fill.shadow,
    size: { width: size.width, height: size.height },
  };
}

function sameSize(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height;
}

export function sameAskSetProjectLookSettings(a: AskSetProjectLookSettings, b: AskSetProjectLookSettings): boolean {
  return a.margin === b.margin && a.background === b.background && a.shadow === b.shadow && sameSize(a.size, b.size);
}

export const ASK_SET_LOOK_MIN_SAMPLES = 3;
export const ASK_SET_LOOK_MAX_SAMPLES = 5;
export const ASK_SET_LOOK_DEFAULT_SAMPLES = 3;

/** Toggle one photo in the person's pick. Keeps at most five; a sixth is ignored until one is removed. */
export function toggleAskSetLookSample(picked: readonly string[], id: string): readonly string[] {
  if (picked.includes(id)) return picked.filter(other => other !== id);
  return picked.length >= ASK_SET_LOOK_MAX_SAMPLES ? picked : [...picked, id];
}

/** Replace one picked photo with another in the same place. No-op when the swap is not valid. */
export function replaceAskSetLookSample(picked: readonly string[], out: string, replacement: string): readonly string[] {
  if (!picked.includes(out) || picked.includes(replacement)) return picked;
  return picked.map(id => id === out ? replacement : id);
}

/** The picked photos, in candidate order, ignoring ids that are no longer candidates. */
export function pickAskSetLookSamples(
  candidates: readonly AskSetProjectLookSample[],
  picked: readonly string[],
): readonly AskSetProjectLookSample[] {
  return candidates.filter(sample => picked.includes(sample.photo.id));
}

export function askSetProjectLookSamples(
  project: LibraryProject,
  originals: ReadonlyMap<string, AskSetProjectLookSample>,
): readonly AskSetProjectLookSample[] {
  return askSetProjectLookCandidates(project, originals).slice(0, ASK_SET_LOOK_DEFAULT_SAMPLES);
}

export function askSetProjectLookCandidates(
  project: LibraryProject,
  originals: ReadonlyMap<string, AskSetProjectLookSample>,
): readonly AskSetProjectLookSample[] {
  const targets = project.documents.filter(photo => photo.source.kind !== 'placeholder');
  const kept = targets.flatMap(photo => {
    const original = originals.get(photo.id);
    if (!original) return [];
    const source = original.photo.source;
    if (source.kind === 'handle') return [original];
    if (source.kind === 'snapshot' && (photo.source.kind === 'snapshot' && photo.source.tileDocumentId === source.tileDocumentId
      || photo.versions?.some(version => version.tileDocumentId === source.tileDocumentId))) return [original];
    return [];
  });
  return [...kept, ...targets.filter(photo => !originals.has(photo.id)).map(photo => ({ photo }))];
}

export async function askSetToProjectLook(settings: AskSetProjectLookSettings): Promise<GeneralImageMethodVersion> {
  const { handBuiltMethodVersion } = await import('@/ui/projects/project-methods-lazy/projectMethodHandBuilt');
  return handBuiltMethodVersion(settings);
}
