import { DEFECT_CLASSES, notCheckedOf, type DefectClass, type ResultEvidenceV1 } from '@/lib/automation/project/record';
import { RUN_DETAILS_COPY as COPY } from './runDetailsCopy';

/** What the page knows about its newest run: the same counts the band shows, and the run's stored result rows. */
export interface RunDetailsInput {
  readonly photos: number;
  /** Ready results. While they are still being measured at full size this is every ready draft. */
  readonly ready: number;
  /** Ready drafts that have passed at full size, or null when no full-size pass is counting. */
  readonly measured: number | null;
  readonly needYou: number;
  /** Results the person set aside, counted on their own as the band counts them (not in `needYou`). */
  readonly setAside?: number;
  /** The run's photos by what the person decided, each counted as the band counts it (`photoDecided`). */
  readonly kept: number;
  readonly originals: number;
  readonly leftOut: number;
  readonly leftAlone: number;
  /** How many results the run made: the number of results its rows must cover before anything is said about them. */
  readonly results: number;
  /** The run's stored rows, a draft row and a full-size row at most for each result. */
  readonly evidence: readonly ResultEvidenceV1[];
}

export type RunCountPart = 'photos' | 'ready' | 'drafts' | 'measured' | 'needYou' | 'setAside' | 'kept' | 'originals' | 'leftOut' | 'leftAlone';

export interface RunDetailsModel {
  /** The counts line's parts in order; a part of 0 is left out. */
  readonly parts: readonly { readonly part: RunCountPart; readonly count: number }[];
  /** The parts in words, joined. */
  readonly line: string;
  /** Ready, need you, set aside, kept, originals, left out and left alone sum to the photos. False means the page handed counts that disagree. */
  readonly addsUp: boolean;
  /** Every result has a stored row and every row says the device made it. Never assumed from missing rows. */
  readonly madeHere: boolean;
  /** What no measurement on these results looked for, the three named in the short form first. */
  readonly notLookedAfter: readonly DefectClass[];
}

/** The three named before "and N more". */
const NAMED_FIRST: readonly DefectClass[] = ['product-part-missing', 'text-damaged', 'tone-shifted'];
const SHOWN_ORDER: readonly DefectClass[] = [...NAMED_FIRST, ...DEFECT_CLASSES.filter(defect => !NAMED_FIRST.includes(defect))];

export function runDetailsModel(input: RunDetailsInput): RunDetailsModel {
  const { photos, ready, measured, needYou, setAside = 0, kept, originals, leftOut, leftAlone, results, evidence } = input;
  const measuring = measured !== null && measured < ready;
  const counted: readonly (readonly [RunCountPart, number])[] = [
    ['photos', photos],
    ...(measuring ? [['drafts', ready], ['measured', measured]] as const : [['ready', ready]] as const),
    ['needYou', needYou], ['setAside', setAside], ['kept', kept], ['originals', originals], ['leftOut', leftOut], ['leftAlone', leftAlone],
  ];
  const parts = counted.filter(([, count]) => count > 0).map(([part, count]) => ({ part, count }));
  const rowsFor = new Set(evidence.map(row => row.resultId));
  // A class is looked after only when every row's measurements looked for it; with no rows, nothing is.
  const missed = new Set(evidence.length > 0 ? evidence.flatMap(row => row.notChecked) : notCheckedOf([]));
  return {
    parts,
    line: parts.map(({ part, count }) => COPY[part](count)).join(' · '),
    addsUp: ready + needYou + setAside + kept + originals + leftOut + leftAlone === photos,
    madeHere: results > 0 && rowsFor.size === results && evidence.every(row => row.madeBy === 'device'),
    notLookedAfter: SHOWN_ORDER.filter(defect => missed.has(defect)),
  };
}
