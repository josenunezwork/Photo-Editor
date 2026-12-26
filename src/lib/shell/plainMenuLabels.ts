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
  'Adaptive Equalize (CLAHE)…': 'Local Contrast…',
  [DENOISE_FILTER_COPY.title + '…']: 'Denoise…',
  'Retinex (MSRCR)…': 'Even Out Lighting…',
  'Edge-Preserving Smooth (Anisotropic)…': 'Edge-Preserving Smooth…',
  'Total Variation Denoise…': 'Flatten Noise…',
  'Ink Sketch (XDoG)…': 'Ink Sketch…',
  'Stipple (Weighted Voronoi)…': 'Stipple…',
  'Painterly (Anisotropic Kuwahara)…': 'Painterly…',
  'Scanlines (CRT)': 'CRT Scanlines',
  'Color Temperature': 'White Balance',
  'Copy Editor Handoff Pack': 'Copy Full Editor Report',
  'Copy Automation Recipe Pack': 'Copy Recipes',
  'Copy LLM Automation Prompt': 'Copy AI Prompt',
  'Download Automation Recipe Pack': 'Download Recipes',
  // Layer ▸ Transform has the same four for one layer.
  'Flip Horizontal': 'Flip Image Horizontal',
  'Flip Vertical': 'Flip Image Vertical',
  'Rotate 90° CW': 'Rotate Image 90° Right',
  'Rotate 90° CCW': 'Rotate Image 90° Left',
  'Rotate 180°': 'Rotate Image 180°',
  'Rotate Layer 90° CCW': 'Rotate Layer 90° Left',
  'Rotate Layer 90° CW': 'Rotate Layer 90° Right',
  'Median Filter…': 'Remove Specks…',
  'Quantize Colors…': 'Reduce Colors…',
  'Superpixel Mosaic…': 'Cell Mosaic…',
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
  'New Curves Adjustment Layer': 'Curves',
  'New Levels Adjustment Layer': 'Levels',
  'New Exposure Adjustment Layer': 'Exposure',
  'New Hue-Saturation Adjustment Layer': 'Hue-Saturation',
  'New White Balance Adjustment Layer': 'White Balance',
};

/**
 * Plain words that only read right inside their submenu ("Red" under Layer ▸ Labels, "Curves" under New Adjustment
 * Layer, where a Curves filter also exists). A flat search list keeps the registered title for these.
 */
export function plainMenuWordsNeedSubmenu(registeredLabel: string): boolean {
  return registeredLabel.startsWith('Label: ') || /^New .+ Adjustment Layer$/u.test(registeredLabel);
}
