import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { AskSetTileView } from '@/ui/automation/agentRun/creative/partner/useAskSetController';
import { resultGridOrder, type ResultGridOrder } from './catalogue-flow/resultGridOrder';
import { ASK_SET_GRID_COPY } from './askSetGridCopy';

/**
 * The project page's side of a project Ask result on the grid: the live set Ask publishes, its drafts as grid results,
 * the grid order and the bar's line. It lives with the project screens, not with Ask, so the project page reads it
 * without loading Ask's code; Ask's side (askSetGridResults) maps tiles to results and publishes them here.
 */

export type AskSetGridTile = Pick<AskSetTileView, 'id' | 'ordinal' | 'name' | 'projectRefId' | 'status' | 'afterUrl' | 'checked' | 'skipped'
  | 'isReferenceSource' | 'subjectReview' | 'busyAction' | 'smallerVersionAvailable' | 'noChange' | 'matteConfidence'>;

export interface AskSetGridResult {
  readonly tileId: string;
  readonly refId: string;
  readonly name: string;
  /** The number Ask calls this photo by ("make #2 cooler"); null in a set of one. */
  readonly number: number | null;
  /** The draft to show on the tile; null when the photo has no draft (kept, skipped, still preparing). */
  readonly afterUrl: string | null;
  /** The tile's tick: Keep All keeps it. */
  readonly included: boolean;
  /** The tick can change: a ready draft no work is running on. */
  readonly includable: boolean;
  readonly state: ProjectPhotoResolvedLookState;
}

export interface AskSetGridResults {
  /** Each set photo's result, by project photo id. */
  readonly byRef: ReadonlyMap<string, AskSetGridResult>;
  /** The look states `resultGridOrder` reads: a draft is ready, a kept photo is kept. */
  readonly states: ReadonlyMap<string, ProjectPhotoResolvedLookState>;
  readonly drafts: number;
  readonly kept: number;
  /** The tiles Keep All keeps: the ticked ready drafts. */
  readonly keepAllTileIds: readonly string[];
  /** Every draft a batch Keep could take once ticked: ready, nothing running on it, no smaller version waiting on a choice. */
  readonly keepableTileIds: readonly string[];
}

/** What the bar's one filled button does now. */
export interface AskSetGridKeep {
  readonly label: string;
  readonly meaning: string;
  /** Drafts the press keeps; 0 refuses the button. */
  readonly count: number;
  /** Drafts to tick before the set's own Keep All runs, which keeps only ticked drafts. */
  readonly tickFirst: readonly string[];
}

/**
 * "Keep All" keeps all: with nothing ticked the press ticks every keepable draft and keeps them. Once the person has
 * ticked some, the button keeps those and says how many ("Keep 2"). It used to wait, greyed, for a first tick while
 * its label still said All.
 */
export function askSetGridKeep(results: Pick<AskSetGridResults, 'keepAllTileIds' | 'keepableTileIds'>): AskSetGridKeep {
  const ticked = results.keepAllTileIds.length;
  if (ticked > 0) return { label: ASK_SET_GRID_COPY.keepCount(ticked), meaning: ASK_SET_GRID_COPY.keepAllMeaning(ticked), count: ticked, tickFirst: [] };
  const every = results.keepableTileIds;
  return { label: ASK_SET_GRID_COPY.keepAll, meaning: ASK_SET_GRID_COPY.keepEveryMeaning(every.length), count: every.length, tickFirst: every };
}

/** The grid's order with set drafts on it, by the shared result order: drafts as the grid had them, then everything else. */
export function askSetGridOrder<T>(photos: readonly T[], idOf: (photo: T) => string, tiles: readonly AskSetGridTile[],
  results: AskSetGridResults): ResultGridOrder<T> {
  const ordinal = new Map(tiles.flatMap(tile => tile.projectRefId ? [[tile.projectRefId, tile.ordinal] as const] : []));
  return resultGridOrder({ photos, idOf, states: results.states, runOrdinal: id => ordinal.get(id) });
}

/** The bar's line: "6 drafts · Warmer", or what was kept once no draft is left. */
export function askSetBarLine(results: Pick<AskSetGridResults, 'drafts' | 'kept'>, label: string): string {
  return results.drafts === 0 && results.kept > 0 ? ASK_SET_GRID_COPY.keptLine(results.kept, label) : ASK_SET_GRID_COPY.barLine(results.drafts, label);
}

// ── The bridge between Ask's set controller and the project grid ─────────────

/** The live set as the grid reads it, with the set's own handlers: Keep and Discard mean what they mean in Ask. */
export interface AskSetGridPublication {
  readonly projectId: string;
  readonly label: string;
  readonly tiles: readonly AskSetGridTile[];
  readonly preparing: boolean;
  readonly preparedCount: number;
  readonly keepingAll: boolean;
  readonly keepProgress: { readonly done: number; readonly total: number } | null;
  readonly onToggle: (tileId: string, checked: boolean) => void;
  readonly onKeepAll: () => void;
  readonly onDiscard: () => void;
  readonly onStop: () => void;
}

interface BridgeState {
  readonly hosts: ReadonlyMap<string, number>;
  readonly publication: AskSetGridPublication | null;
  /** The publication's tiles as grid results, mapped on Ask's side when it publishes (the mapping reads Ask's keep rules). */
  readonly results: AskSetGridResults | null;
}

let bridge: BridgeState = { hosts: new Map(), publication: null, results: null };
const listeners = new Set<() => void>();

function setBridge(next: BridgeState) {
  bridge = next;
  for (const listener of [...listeners]) listener();
}

export function subscribeAskSetGrid(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function askSetGridSnapshot(): BridgeState {
  return bridge;
}

/** A project page with its grid on screen; returns the release. Counted, so a remount's overlap never drops the grid. */
export function hostAskSetGrid(projectId: string): () => void {
  const hosts = new Map(bridge.hosts);
  hosts.set(projectId, (hosts.get(projectId) ?? 0) + 1);
  setBridge({ ...bridge, hosts });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = new Map(bridge.hosts);
    const count = (next.get(projectId) ?? 0) - 1;
    if (count > 0) next.set(projectId, count); else next.delete(projectId);
    setBridge({ ...bridge, hosts: next });
  };
}

export function askSetGridHosted(projectId: string | null, state: BridgeState = bridge): boolean {
  return projectId !== null && (state.hosts.get(projectId) ?? 0) > 0;
}

/** Ask publishes its set here, with its grid results, while it is on the grid, and null once it is not. */
export function publishAskSetGridResults(publication: AskSetGridPublication | null, results: AskSetGridResults | null) {
  if (bridge.publication === publication) return;
  setBridge({ ...bridge, publication, results: publication ? results : null });
}

/** The publication for this project, or null. */
export function askSetGridFor(projectId: string, state: BridgeState = bridge): AskSetGridPublication | null {
  return state.publication?.projectId === projectId ? state.publication : null;
}

/** The grid results of the publication for this project, or null. */
export function askSetGridResultsFor(projectId: string, state: BridgeState = bridge): AskSetGridResults | null {
  return askSetGridFor(projectId, state) ? state.results : null;
}
