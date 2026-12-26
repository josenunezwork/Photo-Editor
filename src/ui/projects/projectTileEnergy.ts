import type { EnergyTints } from '@/ui/primitives/energy';
import { energyTints } from '@/ui/primitives/energyTints';

/**
 * Energy on a project tile while a Look run makes that photo (docs/adr/0238-draft-adr-energy-outside-ask-look-runs-keep-samples-being.md). The light falls on
 * the page around the tile, so its tones are judged against the page, not against the photo.
 */

/** Rough luminance of the page behind the grid in each appearance; the 3:1 step search only needs the side. */
export const PROJECT_TILE_PAGE_LUMINANCE = { light: 0.9, dark: 0.015 } as const;

const GRID = 12;

/** The tones for one tile from its thumbnail's pixels, or null (theme tones) when the picture cannot be read. */
export function projectTileEnergyTints(image: HTMLImageElement | null, light: boolean): EnergyTints | null {
  if (!image || !image.complete || image.naturalWidth === 0 || typeof OffscreenCanvas === 'undefined') return null;
  try {
    // Never a <canvas> of the page: on a Mac the first one made for reading can stop the window for seconds.
    const context = new OffscreenCanvas(GRID, GRID).getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, GRID, GRID);
    return projectTileTintsFromPixels(context.getImageData(0, 0, GRID, GRID).data, light);
  } catch {
    // A picture the page may not read (another origin) keeps the theme's tones.
    return null;
  }
}

export function projectTileTintsFromPixels(rgba: ArrayLike<number>, light: boolean): EnergyTints | null {
  return energyTints(rgba, { backdrop: light ? PROJECT_TILE_PAGE_LUMINANCE.light : PROJECT_TILE_PAGE_LUMINANCE.dark });
}
