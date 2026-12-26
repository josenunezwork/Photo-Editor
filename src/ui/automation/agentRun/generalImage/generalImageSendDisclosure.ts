/**
 * What a Start sends beyond what the Send card always names, read from the task input itself.
 *
 * The card asks `extraDataOf` with what it knows while it is open; Start asks it again with the input it is about to
 * send. Anything in the second answer that the person was not shown stops the Start (`notShown`), so a list that was
 * still loading, could not be read, or grew after the card opened can never go along unnamed.
 */
import { plannerReceivesImageMethod } from '@/lib/automation/generalImage/methodRetrieval';
import type { GeneralImageTaskInput } from '@/lib/automation/generalImage/types';

/** Extra data named as a kind on the planner row. */
export type GeneralImageExtraKind = 'looks' | 'earlier-edits';
/** One thing the person must have been shown: a kind, or one approved reference photo. */
export type GeneralImageExtraData = GeneralImageExtraKind | `reference:${string}`;

/** Asks the project's kept edits whether one may be close enough to go to the planner (`mayRecallKeptEdit`). */
export type GeneralImageKeptEditRecall = (request: Readonly<{
  projectId: string | null; goal: string; replayHere: boolean; hasReference: boolean;
}>) => boolean;

type Entry = 'said' | 'device' | 'with looks' | Reader;
type Reader = (input: GeneralImageExtraDataInput, recall: GeneralImageKeptEditRecall | undefined) => readonly GeneralImageExtraData[];
/** The part of a task input that can carry extra data. */
export type GeneralImageExtraDataInput = Pick<GeneralImageTaskInput, 'goal' | 'assets' | 'sharePreviews' | 'programMemoryProjectId' | 'skipProgramMemory'
  | 'selectedMethods' | 'selectedMethodEvidence' | 'approvedImageReferences' | 'areaEdit' | 'canonicalRegionKey'>;

const looks: Reader = input => (input.selectedMethods ?? []).some(method => plannerReceivesImageMethod(method, input.selectedMethodEvidence ?? [])) ? ['looks'] : [];
const references: Reader = input => (input.approvedImageReferences ?? []).map(reference => `reference:${reference.assetId}` as const);
const earlierEdits: Reader = (input, recall) => {
  if (input.skipProgramMemory || !recall) return [];
  const hasReference = input.assets.some(asset => asset.role === 'reference');
  return recall({
    projectId: input.programMemoryProjectId ?? null, goal: input.goal, hasReference,
    // The engine's own rule for a checked recipe (generalImageProgramTask.ts, `canReplayHere`).
    replayHere: input.programMemoryProjectId !== undefined && !input.sharePreviews && !input.areaEdit && !input.canonicalRegionKey
      && !hasReference && !input.assets.some(asset => asset.role === 'mask'),
  }) ? ['earlier-edits'] : [];
};

/**
 * Every field of a task input: `said` when the card always names it, `device` when the engine never sends it, `with looks`
 * when it only ever goes beside a Look, or the reader that says when it is extra. A new field does not compile until it has a line here.
 */
const TASK_INPUT_DATA = {
  goal: 'said', assets: 'said', sharePreviews: 'said', nativeSourceSize: 'said', canonicalRegionKey: 'said', canonicalRegion: 'said',
  areaEdit: 'said', areaOrigin: 'said', removalSeed: 'said', directPicture: 'said',
  maxImageCostMicros: 'device', maxModelCostMicros: 'device', assignmentId: 'device', assignmentAllowanceMicros: 'device',
  assignmentModelAllowanceMicros: 'device', assignmentTotalAllowanceMicros: 'device', candidateCount: 'device', binding: 'device',
  sourceKey: 'device', earlierRequest: 'device', skipProgramMemory: 'device', startedFromMarkedArea: 'device', lastTyped: 'device', requireInitialPlan: 'device',
  selectedMethodLearning: 'with looks', selectedMethodEvidence: 'with looks',
  programMemoryProjectId: earlierEdits, selectedMethods: looks, approvedImageReferences: references,
} satisfies Record<keyof GeneralImageTaskInput, Entry>;

export function extraDataOf(input: GeneralImageExtraDataInput, recall: GeneralImageKeptEditRecall | undefined): readonly GeneralImageExtraData[] {
  return Object.values<Entry>(TASK_INPUT_DATA).flatMap(entry => typeof entry === 'function' ? entry(input, recall) : []);
}

/** What is about to go that the person was not shown. */
export function notShown(going: readonly GeneralImageExtraData[], shown: readonly GeneralImageExtraData[]): readonly GeneralImageExtraData[] {
  return going.filter(entry => !shown.includes(entry));
}

/** The kinds the planner row names, in its order. */
export function extraKinds(data: readonly GeneralImageExtraData[]): readonly GeneralImageExtraKind[] {
  return (['looks', 'earlier-edits'] as const).filter(kind => data.includes(kind));
}
