import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { AskSetTileView } from '@/ui/automation/agentRun/creative/partner/useAskSetController';
import { resultGridOrder, type ResultGridOrder } from './catalogue-flow/resultGridOrder';
import { ASK_SET_GRID_COPY } from './askSetGridCopy';
import type { NeedYouReasonKind } from './catalogue-flow/needYouCopy';

/**
 * The project page's side of a project Ask result on the grid: the live set Ask publishes, its drafts as grid results,
 * the grid order and the bar's line. It lives with the project screens, not with Ask, so the project page reads it
 * without loading Ask's code; Ask's side (askSetGridResults) maps tiles to results and publishes them here.
 */

export type AskSetGridTile = Pick<AskSetTileView, 'id' | 'ordinal' | 'name' | 'projectRefId' | 'status' | 'afterUrl' | 'checked' | 'skipped'
  | 'isReferenceSource' | 'subjectReview' | 'doubtReason' | 'pointRepairable' | 'busyAction' | 'smallerVersionAvailable' | 'noChange' | 'matteConfidence' | 'cropPlacement' | 'noLine' | 'prepRetry' | 'note' | 'keepNote'>;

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
  /** Why a photo of the set shows no draft, for the tile's caption; null when it has one or is still being drafted. */
  readonly note: 'unchanged' | 'no-line' | 'skipped' | 'reference' | 'failed' | 'making' | null;
  /** Why the person should look at this photo, whether it has a draft or not; absent when nothing is in doubt. */
  readonly doubt?: NeedYouReasonKind | null;
  /** That reason in a few words, or that the person set the draft aside. The page takes the word from here: the list of words loads with Ask's set. */
  readonly why?: string;
  /** What a chip calls all photos of this doubt, where `why` is about this one alone. */
  readonly whyGroup?: string;
  /** A good draft the person took out of Keep. */
  readonly setAside?: boolean;
  /** A click on the product, in Ask's 100% view, can settle that doubt. */
  readonly canPoint?: boolean;
  /** Why Keep left this photo unkept: short caption on the tile, full sentence on hover and to screen readers. */
  readonly keepNote?: { readonly short: string; readonly full: string } | null;
  /** Where the draft's crop sits; null when it has no crop. */
  readonly crop?: 'product' | 'product-cut' | 'center' | null;
  readonly state: ProjectPhotoResolvedLookState;
}

export interface AskSetGridResults {
  /** Each set photo's result, by project photo id. */
  readonly byRef: ReadonlyMap<string, AskSetGridResult>;
  /** The look states `resultGridOrder` reads: a draft is ready, a kept photo is kept. */
  readonly states: ReadonlyMap<string, ProjectPhotoResolvedLookState>;
  readonly drafts: number;
  readonly kept: number;
  /** Photos in doubt that the person has not ticked: the one number behind "19 to check". */
  readonly toCheck: number;
  /** Drafts without a doubt, and those the person ticked in spite of one. */
  readonly good: number;
  /** The tiles Keep All keeps: the ticked ready drafts. */
  readonly keepAllTileIds: readonly string[];
  /** Every draft a batch Keep could take once ticked: ready, not in doubt, nothing running on it, no smaller version waiting on a choice. */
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

/**
 * The grid's order with set drafts on it, by the shared result order: the photos in doubt first, then the set's other
 * photos as the grid had them, then everything else. A photo the set left alone keeps its place among the drafts, so #1,
 * #2, #3 read in order and a skip never moves a tile. While the set is still being drafted nothing moves: the photos in
 * doubt come to the front once, when it is done.
 */
export function askSetGridOrder<T>(photos: readonly T[], idOf: (photo: T) => string, tiles: readonly AskSetGridTile[],
  results: AskSetGridResults, working = false): ResultGridOrder<T> {
  const ordinal = new Map(tiles.flatMap(tile => tile.projectRefId ? [[tile.projectRefId, tile.ordinal] as const] : []));
  const states = new Map(results.states);
  for (const [id, result] of results.byRef) if (result.doubt || (result.note && results.drafts > 0)) states.set(id, 'ready');
  const order = resultGridOrder({ photos, idOf, states, runOrdinal: id => ordinal.get(id) });
  const doubtful = (photo: T) => Boolean(results.byRef.get(idOf(photo))?.doubt);
  if (working || !order.ready.some(doubtful)) return order;
  const ready = [...order.ready.filter(doubtful), ...order.ready.filter(photo => !doubtful(photo))];
  return { ...order, ready, order: [...order.pinned, ...ready, ...order.rest] };
}

/** The bar's line: "6 drafts · Warmer", with photos in doubt "281 ready · 19 to check", or what was kept once no draft is left. */
export function askSetBarLine(results: Pick<AskSetGridResults, 'drafts' | 'kept'> & Partial<Pick<AskSetGridResults, 'toCheck' | 'good'>>, label: string, hidden = 0): string {
  if (results.toCheck) return [ASK_SET_GRID_COPY.checkLine(results.good ?? 0, results.toCheck, results.kept), ...(hidden > 0 ? [ASK_SET_GRID_COPY.hiddenDrafts(hidden)] : [])].join(' · ');
  if (results.drafts === 0 && results.kept > 0) return ASK_SET_GRID_COPY.keptLine(results.kept, label);
  return [ASK_SET_GRID_COPY.barLine(results.drafts, label), ...(hidden > 0 ? [ASK_SET_GRID_COPY.hiddenDrafts(hidden)] : [])].join(' · ');
}

/** How many ready drafts are on photos the grid is not showing. */
export function askSetHiddenDrafts(results: Pick<AskSetGridResults, 'byRef'>, shownIds: readonly string[]): number {
  const shown = new Set(shownIds);
  return [...results.byRef.values()].filter(result => result.state === 'ready' && !shown.has(result.refId)).length;
}

/**
 * A set photo's caption: its state with the number Ask calls it by, then where its crop sits; with no draft, why. A set
 * of one has no number, and says only what its plain state word would not. A frame that cuts the product says so in
 * place of the state, because a narrow tile shows only the caption's start.
 */
export function askSetTileWord(result: Pick<AskSetGridResult, 'number' | 'note' | 'crop' | 'keepNote' | 'doubt' | 'why'>, stateWord: string | null): string | undefined {
  if (result.keepNote) return [result.keepNote.short, result.number === null ? null : `#${result.number}`].filter(Boolean).join(' · ');
  const number = result.number === null ? null : `#${result.number}`;
  if (result.doubt) return [result.why, number].filter(Boolean).join(' · ');
  if (stateWord && result.crop === 'product-cut') return [ASK_SET_GRID_COPY.cropNote['product-cut'], number].filter(Boolean).join(' · ');
  const crop = result.crop ? ASK_SET_GRID_COPY.cropNote[result.crop] : null;
  const word = stateWord ?? (result.note && ASK_SET_GRID_COPY.tileNote[result.note]);
  if (!word || result.number === null && !crop && result.note !== 'failed' && result.note !== 'no-line') return undefined;
  return [word, number, stateWord ? crop : null].filter(Boolean).join(' · ');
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
  readonly undoingAll?: boolean;
  readonly undoProgress?: { readonly done: number; readonly total: number } | null;
  readonly undoAllCount?: number;
  readonly onToggle: (tileId: string, checked: boolean) => void;
  readonly onKeepAll: () => void;
  readonly onUndoAll?: () => void;
  readonly onDiscard: () => void;
  readonly onStop: () => void;
  /** Opens Ask's 100% view of a photo, where a click can show the product. */
  readonly onInspect?: (tileId: string) => void;
  /** Shows the set in Ask's own review, one photo under the other, with everything it offers. */
  readonly onReview?: () => void;
  /** Try Again on a photo this device could not draft, or that Stop came before. */
  readonly onRetry?: (tileId: string) => void;
}

interface BridgeState {
  readonly hosts: ReadonlyMap<string, number>;
  readonly publication: AskSetGridPublication | null;
  /** The project a set of Ask's is open on, on the grid or still in Ask (its first three photos). */
  readonly live: string | null;
  /** The publication's tiles as grid results, mapped on Ask's side when it publishes (the mapping reads Ask's keep rules). */
  readonly results: AskSetGridResults | null;
  /** The photos each project's grid shows now, in its order, by project id. */
  readonly shown: ReadonlyMap<string, readonly string[]>;
}

let bridge: BridgeState = { hosts: new Map(), publication: null, live: null, results: null, shown: new Map() };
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

/** The project page says which photos its grid shows, in order, or null as it leaves. */
export function publishShownGridPhotos(projectId: string, ids: readonly string[] | null) {
  const previous = bridge.shown.get(projectId);
  if (ids ? previous?.length === ids.length && previous.every((id, index) => id === ids[index]) : previous === undefined) return;
  const shown = new Map(bridge.shown);
  if (ids) shown.set(projectId, ids); else shown.delete(projectId);
  setBridge({ ...bridge, shown });
}

/** The photos this project's grid shows, in its order, or null with no grid on screen. */
export function shownGridPhotos(projectId: string, state: BridgeState = bridge): readonly string[] | null {
  return state.shown.get(projectId) ?? null;
}

/**
 * Photos in the order the person sees them, so "the first one" and "#2" are the first and second on the grid; photos a
 * filter hides follow in the order given.
 */
export function inShownGridOrder<T extends { readonly id: string }>(photos: readonly T[], shown: readonly string[] | null): readonly T[] {
  if (!shown) return photos;
  const place = new Map(shown.map((id, index) => [id, index]));
  return photos.map((photo, index) => ({ photo, index })).sort((a, b) =>
    (place.get(a.photo.id) ?? shown.length + a.index) - (place.get(b.photo.id) ?? shown.length + b.index)).map(item => item.photo);
}

export function publishAskSetLive(projectId: string | null) {
  if (bridge.live !== projectId) setBridge({ ...bridge, live: projectId });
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
