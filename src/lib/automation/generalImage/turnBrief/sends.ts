/** The builder's own account of a request: each field and picture in it, and what that says about the person or the photo. */
import type { GeneralImageLayerProgramMode, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { GeneralImagePreview } from '@/lib/automation/generalImage/types';

export type TurnBriefSubject =
  | 'your-words'
  | 'photo-size'
  /** Names, places, colours and measurements of what is in the photo. */
  | 'photo-contents'
  /** Whether the person marked an area. */
  | 'marked-area'
  /** Whether a reference is attached; its picture is `reference`. */
  | 'reference-attached'
  | 'photo' | 'draft' | 'reference'
  | 'saved-looks'
  | 'earlier-edits'
  /** The steps, settings and findings of the edit under way. */
  | 'edit-steps';

export interface TurnBriefItem {
  readonly place: 'instructions' | 'metadata' | 'previews' | 'schema' | 'declarations';
  /** The metadata field (`scene.parts` for one inside the scene) or the picture's asset id. */
  readonly name: string;
  /** Empty for the engine's own fixed text and menus. */
  readonly tells: readonly TurnBriefSubject[];
}

const NOTHING: readonly TurnBriefSubject[] = [];
/** What the critic's sentences can say (`buildReviewPromptPayload`): step sentences, quoted parts, measurements and places. */
const REVIEW_WORDS_TELL: readonly TurnBriefSubject[] = ['your-words', 'edit-steps', 'photo-contents'];

/** `scene` is absent because its fields are listed one by one. */
const FIELD_TELLS = {
  mode: NOTHING, goal: ['your-words'], directions: ['your-words'], feedback: ['your-words'], steer: ['your-words'],
  operations: NOTHING, adjustParams: NOTHING,
  refusedRungs: ['edit-steps'], currentProgram: ['edit-steps'], allowedLayerIds: ['edit-steps'],
  repair: ['edit-steps', 'photo-contents'], deltaReview: ['edit-steps', 'photo-contents'],
  point: ['photo-contents'], groundingQuestions: ['your-words', 'photo-contents'],
  startingProgram: ['earlier-edits'], startingProgramInfo: ['earlier-edits'],
} satisfies Readonly<Record<string, readonly TurnBriefSubject[]>>;

const SCENE_TELLS: Readonly<Record<keyof LayerProgramWireScene, readonly TurnBriefSubject[]>> = {
  native: ['photo-size'], working: ['photo-size'],
  backdrop: ['photo-contents'], subject: ['photo-contents'], tilt: ['photo-contents'], corners: ['photo-contents'],
  parts: ['photo-contents'], compressionArtefacts: ['photo-contents'],
  perspective: ['your-words'], perspectiveCompound: ['your-words'],
  hasUserMask: ['marked-area'],
  logoReference: ['reference-attached'], toneReference: ['reference-attached'],
  qualifiedMethods: ['saved-looks'],
  upscale: NOTHING, markRemoval: NOTHING, localSkills: NOTHING, localSkillSegmentation: NOTHING, semanticSegmentation: NOTHING,
  inpaintDonorAvailable: NOTHING, inpaintLamaAvailable: NOTHING, generativeEditAvailable: NOTHING,
};

const PICTURE_TELLS: Readonly<Record<GeneralImagePreview['role'], readonly TurnBriefSubject[]>> = {
  source: ['photo'], reference: ['reference'], region: ['photo', 'marked-area'],
  // A close-up of the draft often holds the original beside it, under the draft's role.
  candidate: ['photo', 'draft'], diagnostic: ['photo', 'draft'], 'diagnostic-output': ['photo', 'draft'], 'diagnostic-map': ['photo', 'draft'],
};

type ListedFields = { readonly [Field in keyof typeof FIELD_TELLS]?: unknown } & { readonly scene?: LayerProgramWireScene };
type FieldOf<T> = T extends unknown ? keyof T : never;

/**
 * `fields` is the turn's metadata object itself, so the list cannot name a field that is not sent or miss one that is.
 * A field that `FIELD_TELLS` does not name is typed `never` here: adding one to the builder does not compile until it says
 * what the field tells.
 */
export function listTurnBriefItems<T extends ListedFields>(
  mode: GeneralImageLayerProgramMode,
  fields: T & { readonly [Unlisted in Exclude<FieldOf<T>, keyof ListedFields>]: never },
  previews: readonly GeneralImagePreview[],
  declarations: boolean,
): readonly TurnBriefItem[] {
  return [
    { place: 'instructions', name: 'instructions', tells: mode === 'review' ? REVIEW_WORDS_TELL : NOTHING },
    ...(Object.keys(fields) as (keyof ListedFields)[]).flatMap((name): readonly TurnBriefItem[] => name === 'scene'
      ? (Object.keys(fields.scene!) as (keyof LayerProgramWireScene)[]).map(key => ({ place: 'metadata', name: `scene.${key}`, tells: SCENE_TELLS[key] }))
      : [{ place: 'metadata', name, tells: FIELD_TELLS[name] }]),
    ...previews.map((preview): TurnBriefItem => ({ place: 'previews', name: preview.assetId, tells: PICTURE_TELLS[preview.role] })),
    { place: 'schema', name: 'schema', tells: ['edit-steps'] },
    ...(declarations ? [{ place: 'declarations', name: 'declarations', tells: NOTHING } as const] : []),
  ];
}
