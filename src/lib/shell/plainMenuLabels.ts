import { samSelectionEntryCopy } from '@/lib/selection/samSelectionEntryCopy';
import { DENOISE_FILTER_COPY } from '@/lib/wholeLayerFilterCopy';

/**
 * Registered menu label → the plainer words the menu row shows. The registered title and id never change (saved
 * recipes, pins, Ask, automation); MenuBar prints the plain words in the menu and Search Commands prints them on its
 * rows (`COMMAND_PALETTE_DISPLAY_TITLES`), keeping the registered words as a search keyword.
 */
export const PLAIN_MENU_LABEL_WORDS: Readonly<Record<string, string>> = {
  // Start's own name for the same action; the dialog, tab strip and shortcut list say it too.
  'New…': 'New Canvas…',
  'New Collage from Photos…': 'Photo Collage…',
  'Join into a Panorama…': 'Join Panorama…',
  'Export Moving Picture…': 'Moving Picture…',
  'Make Marketplace-Ready Images…': 'Marketplace Images…',
  'Export OpenRaster (.ora)…': 'OpenRaster (.ora)…',
  'Export OpenRaster — Flattened (.ora)…': 'OpenRaster Flat (.ora)…',
  'Export Photoshop (.psd)…': 'Photoshop (.psd)…',
  'Export SVG (.svg)…': 'SVG (.svg)…',
  'Adaptive Equalize (CLAHE)…': 'Local Contrast…',
  [DENOISE_FILTER_COPY.title + '…']: 'Denoise…',
  'Retinex (MSRCR)…': 'Even Out Light…',
  'Edge-Preserving Smooth (Anisotropic)…': 'Smooth, Keep Edges…',
  'Total Variation Denoise…': 'Smooth Noise…',
  'Ink Sketch (XDoG)…': 'Ink Sketch…',
  'Stipple (Weighted Voronoi)…': 'Dots by Pen…',
  'Painterly (Anisotropic Kuwahara)…': 'Brush Painting…',
  'CMYK Halftone…': 'Color Halftone…',
  'Crosshatch Sketch…': 'Crosshatch…',
  'Canny Edges…': 'Sharp Outlines…',
  'Match Color to Layer Below': 'Match Layer Below',
  'Scanlines (CRT)': 'CRT Scanlines',
  'Color Temperature': 'White Balance',
  'Copy Editor Handoff Pack': 'Copy Full Editor Report',
  'Copy Automation Recipe Pack': 'Copy Recipes',
  'Copy LLM Automation Prompt': 'Copy AI Prompt',
  'Download Automation Recipe Pack': 'Download Recipes',
  'Transform Again on a Copy': 'Transform Copy Again',
  'Copy Saved Palette CSS Tokens': 'Copy Palette CSS',
  'Sort Saved Palette by Hue': 'Sort Palette by Hue',
  'Copy Recent Colors CSS Tokens': 'Copy Recent CSS',
  'Save Recent Colors to Palette': 'Save Recent to Palette',
  'Send Last Pick to Opposite Swatch': 'Swap Picked Color',
  'Inspect Pixel Provenance': 'Inspect Pixel History',
  'Copy Layer Position HTML and CSS': 'Copy Layer HTML & CSS',
  'Copy Text HTML and CSS': 'Copy Text HTML & CSS',
  'Merge Selected as HDR (Exposure Fusion)': 'Merge as HDR',
  'Focus Stack Selected Layers': 'Focus Stack Layers',
  'Duplicate Layer With Options…': 'Duplicate With Options…',
  'Add Layer Bounds to Selection': 'Add Layer Bounds',
  'Subtract Layer Bounds from Selection': 'Subtract Layer Bounds',
  'Intersect Layer Bounds with Selection': 'Intersect Layer Bounds',
  // Layer ▸ Transform has the same four for one layer.
  'Flip Horizontal': 'Flip Image Horizontal',
  'Flip Vertical': 'Flip Image Vertical',
  'Rotate 90° CW': 'Rotate Image 90° Right',
  'Rotate 90° CCW': 'Rotate Image 90° Left',
  'Rotate 180°': 'Rotate Image 180°',
  'Rotate Layer 90° CCW': 'Rotate Layer 90° Left',
  'Rotate Layer 90° CW': 'Rotate Layer 90° Right',
  'Median Filter…': 'Median…',
  'Quantize Colors…': 'Fewer Colors…',
  'Dither (Floyd–Steinberg)…': 'Dither Colors…',
  'Superpixel Mosaic…': 'Tile Mosaic…',
  // Keeps the "Try Sample:" prefix, which Essentials reads to move the sample rows to the palette.
  'Try Sample: Handoff': 'Try Sample: Text as Code',
  // The bar button reads "Search Commands"; the checked row is a noun like the rest of the checked rows.
  'Command Palette…': 'Search Commands…',
  // The tab bar, Start screen and manual all call this screen Projects.
  'Project Hub': 'Projects',
  'Toggle Quick Mask': 'Quick Mask',
  // It opens Select ▸ Feather…, from the Masks submenu.
  'Select and Mask…': 'Feather Selection…',
  // What the row does, not the model that does it.
  [samSelectionEntryCopy.menu]: 'Select Object…',
  // Layer ▸ Labels and Layer ▸ New Adjustment Layer: the submenu already says what the row is.
  'Label: None': 'None',
  'Label: Red': 'Red',
  'Label: Orange': 'Orange',
  'Label: Yellow': 'Yellow',
  'Label: Green': 'Green',
  'Label: Blue': 'Blue',
  'Label: Purple': 'Purple',
  'Label: Gray': 'Gray',
  'New Curves Adjustment Layer': 'Curves Adjustment',
  'New Levels Adjustment Layer': 'Levels Adjustment',
  'New Exposure Adjustment Layer': 'Exposure Adjustment',
  'New Hue-Saturation Adjustment Layer': 'Hue-Saturation Adjustment',
  'New White Balance Adjustment Layer': 'White Balance Adjustment',
};

/**
 * Plain words that only read right inside their submenu ("Red" under Layer ▸ Labels, "OpenRaster (.ora)" under
 * Export Layered & PNG). A flat search list keeps the registered title for these.
 */
export function plainMenuWordsNeedSubmenu(registeredLabel: string): boolean {
  return registeredLabel.startsWith('Label: ')
    || /^New .+ Adjustment Layer$/u.test(registeredLabel)
    || registeredLabel.startsWith('Export OpenRaster')
    || registeredLabel === 'Export Photoshop (.psd)…'
    || registeredLabel === 'Export SVG (.svg)…';
}
