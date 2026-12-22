import type { MarqueeBox } from './useProjectGridMarquee';

/**
 * Where on the project page a photo's tile was when a person acted on it. In By Product a photo that needs the person
 * is drawn twice, in the need-you row and in its product group, so a photo id alone does not name one tile: focus that
 * returns by id finds whichever copy comes first in the page. A spot names the copy, and who stood next to it.
 */
export interface ProjectTileSpot {
  readonly id: string;
  /** Index into `REGIONS`; the plain need-you row and the grouped one that replaces it are one region. */
  readonly region: number;
  /** Where focus goes once this tile is gone: the next tiles of its group, then those before it, then the region's. */
  readonly neighbours: readonly string[];
}

/** What the product groups offer the page. Their rows are windowed, so a photo may have no tile until they reveal it. */
export interface ProductFamilyFocusPort {
  /** Scrolls to a photo's tile in its product group and focuses it; false when no group holds the photo. */
  focusPhoto: (id: string, block?: ScrollLogicalPosition) => boolean;
  /** Photo ids by group, in the order shown. */
  groups: () => readonly (readonly string[])[];
  /** Photos whose tile a selection box touches, mounted or not. */
  photosInBox: (box: MarqueeBox) => readonly string[];
}

const REGIONS = [
  '[data-need-you-row], [data-project-result-pinned]', '[data-first-row-tiles]', '[data-project-families-grid]', '[data-project-doc-grid]',
] as const;
const FLAT_GRID = 3;
const GROUPS = '[data-need-you-group], [data-need-you-set-aside], [data-product-family-row], [data-product-family-loose]';
const TILE = '[data-project-doc-tile]';
const TARGET = '[data-project-photo-target]';
const TAB_STOP = `${TARGET}[tabindex="0"]`;
const BAND = '[data-catalogue-band]';
const BACK = '[data-project-detail-back]';

const around = <T,>(list: readonly T[], index: number): T[] => [...list.slice(index + 1), ...list.slice(0, index).reverse()];

/** The spot of the tile holding `node`, or null when it is in no tile. */
export function projectTileSpot(node: Element | null): ProjectTileSpot | null {
  const tile = node?.closest<HTMLElement>(TILE);
  const id = tile?.dataset.projectDocTile;
  if (!tile || !id) return null;
  const region = REGIONS.findIndex(selector => tile.closest(selector));
  const host = region < 0 ? null : tile.closest(REGIONS[region]!);
  if (!host) return null;
  const tiles = [...host.querySelectorAll<HTMLElement>(TILE)];
  const group = tile.closest(GROUPS);
  const mates = group ? tiles.filter(other => other.closest(GROUPS) === group) : tiles;
  const ids = [...around(mates, mates.indexOf(tile)), ...around(tiles, tiles.indexOf(tile))].map(other => other.dataset.projectDocTile ?? '');
  return { id, region, neighbours: [...new Set(ids)].filter(other => other && other !== id) };
}

const lastSpots = new WeakMap<Element, { readonly spot: ProjectTileSpot; readonly current: boolean }>();
/** Keeps the tile the person last touched on this page. Using a control in no tile leaves it behind, but still known by its photo. */
export function rememberProjectTileSpot(page: Element, node: Element | null): void {
  const spot = projectTileSpot(node) ?? lastSpots.get(page)?.spot;
  if (spot) lastSpots.set(page, { spot, current: node?.closest(TILE) != null });
}
/** The tile the person is on; given a photo's id, the tile they last touched if it was that photo's. */
export function lastProjectTileSpot(page: Element | null, id?: string): ProjectTileSpot | null {
  const last = page ? lastSpots.get(page) : undefined;
  return last && (id === undefined ? last.current : last.spot.id === id) ? last.spot : null;
}
export const projectTileSpotInFlatGrid = (spot: ProjectTileSpot): boolean => spot.region === FLAT_GRID;

const usable = (node: HTMLElement): boolean => !node.matches(':disabled') && node.closest('[hidden], [inert]') === null;

/** A photo's own button, in one region, or wherever it is first drawn. */
export function projectTileTarget(page: Element, id: string, region?: number): HTMLButtonElement | null {
  const hosts = region === undefined ? [page] : [...page.querySelectorAll(REGIONS[region]!)];
  for (const host of hosts) {
    for (const target of host.querySelectorAll<HTMLButtonElement>(TARGET)) {
      if (target.dataset.projectPhotoTarget === id && usable(target)) return target;
    }
  }
  return null;
}
/** The nearest tile that stood beside the spot and is still there. */
export function projectSpotNeighbour(page: Element, spot: ProjectTileSpot): HTMLButtonElement | null {
  for (const id of spot.neighbours) {
    const target = projectTileTarget(page, id, spot.region);
    if (target) return target;
  }
  return null;
}
/** The spot's own tile, or the one beside it once it is gone. */
export function projectSpotLanding(page: Element, spot: ProjectTileSpot): HTMLButtonElement | null {
  return projectTileTarget(page, spot.id, spot.region) ?? projectSpotNeighbour(page, spot);
}

/** For a photo that left while its tiles were out of reach: the nearest one of its group still shown, else the nearest of all. */
export function nearestShownPhoto(groups: readonly (readonly string[])[], id: string, shown: (id: string) => boolean): string | null {
  const group = groups.find(ids => ids.includes(id));
  if (!group) return null;
  const all = groups.flat();
  return [...around(group, group.indexOf(id)), ...around(all, all.indexOf(id))].find(other => other !== id && shown(other)) ?? null;
}

/** Nobody holds focus: it is on `<body>`, or on the workspace behind the page, where a dialog leaves it when its opener is gone. */
export function projectFocusUnclaimed(page: Element | null): boolean {
  const active = document.activeElement;
  return !active || active === document.body || active === document.documentElement || !active.isConnected
    || (page !== null && isWorkspaceBehind(page, active));
}
export const isWorkspaceBehind = (page: Element, node: Element): boolean => node.id === 'canvas-workspace' && node.contains(page);

/** The page's own landing places, for when no tile is left to return to. */
export function projectPageLanding(page: Element): HTMLElement | null {
  return page.querySelector<HTMLElement>(TAB_STOP) ?? page.querySelector<HTMLElement>(BAND) ?? page.querySelector<HTMLElement>(BACK);
}
