import type { RuleId } from '@/lib/marketplace/checker';
import type { ShadowPresetId } from '@/lib/marketplace/shadowPresets';
import type { MarketplaceSkipReason } from './marketplaceRun';
import { arrowText, countNoun } from '@/lib/shell/copyFormat';

export const RULE_LABELS: Readonly<Record<RuleId, string>> = {
  debris: 'Loose bits or debris',
  background: 'Pure white background', fill: 'Product fill', size: 'Image size', aspect: 'Aspect ratio', centre: 'Centred', halo: 'Light halo around product', fringe: 'Colour fringe on edges', holes: 'Holes filled in', components: 'Extra objects', shadow: 'Shadow', drift: 'Product unchanged', subjectArea: 'Product size', subjectVisible: 'Product visible', sourceFrame: 'Cut off at frame edge', enlargement: 'Photo enlarged', segmentation: 'Cutout looks reliable', specks: 'Stray specks', subjectContrast: 'Product stands out from background', backdropLeak: 'Backdrop showing through',
};
export const SKIP_LABELS: Readonly<Record<MarketplaceSkipReason, string>> = {
  changed: 'This source changed after intake. Remove it and add it again.',
  opaque: 'This photo needs its background removed first.', jpeg: 'This photo needs its background removed first.', 'colour-managed': 'This PNG has a colour profile. Only PNGs without one can be processed.', 'high-bit-depth': '16-bit PNGs can’t be processed.', undecodable: 'This image could not be opened.', 'too-large': 'This image is too large to process on this device.', unavailable: 'This image can’t be reached, or permission was refused.',
};
export const SHADOW_LABELS: Readonly<Record<ShadowPresetId, string>> = { none: 'No shadow', 'contact-soft': 'Soft contact', 'contact-firm': 'Firm contact', 'drop-soft': 'Soft drop' };
export const COPY = {
  subtitle: 'Check product photos against marketplace image rules, on this device.',
  dropHint: 'Drop PNG or JPEG photos here',
  wrongType: (skipped: number) => `${countNoun(skipped, 'file')} not added. Only PNG and JPEG photos work here.`,
  howItWorks: 'How it works',
  cutout: 'Cut Out the Subject First',
  cutoutNeeded: (n: number) => n === 1 ? 'This photo needs its background removed first.' : `${countNoun(n, 'photo')} need their backgrounds removed first.`,
  cutoutFirst: (n: number) => n === 1 ? 'Cut out the photo before running.' : 'Cut out the photos before running.',
  cutoutLoading: 'Getting the cutout tool ready…',
  cutoutWorking: (name: string) => `Cutting out “${name}”…`,
  cutoutReady: 'Inspect this cutout before running. You can cancel if it misses the subject.',
  cutoutPreview: (name: string) => `Cutout source for “${name}”`,
  cutoutDetails: `Uses the same on-device tool as ${arrowText('Select', 'Subject')} and on-device plain-background product cutout. The first use downloads about 26 MB. Inspect each cutout preview before running.`,
  cutoutFailed: 'The cutout could not be prepared. Try again or cancel and use a manually cut-out image.',
  folderFailed: 'The folder could not be read. Existing inputs remain available. Choose the folder again.',
  runFailed: 'Processing stopped. Your source files remain available. Try again.',
  imageFailed: 'This image could not be processed. The source is unchanged. Try again.',
  imageEmptyMatte: 'No visible product was found in this cutout. Check the image’s transparency or cut it out in the editor, then run again.',
  cutoutEmpty: 'Could not find the subject on this photo.',
  cutoutNeedsCheck: 'This cutout needs a check. Select the subject before running.',
  cutoutMoreThanOneProduct: 'Needs a check: more than one product was found. Select the subject before running.',
  keepBackground: 'Continue Without Background Removal',
  keptBackground: 'Kept background',
  downloadKept: (name: string) => `Download “${name}” With Background`,
  cutOut: 'Cut out',
  manual: 'Use Magic Wand',
  manualDetails: `Use Magic Wand on the background, or ${arrowText('Select', 'Color Range…')} to select by colour.`,
  engineSelection: 'Select With SAM 3.1 Object…',
  editSource: 'Open the source photo in the editor to select its background.',
  cutoutChanged: 'This source changed after intake. Remove it and add it again before cutting it out.',
  cutoutTooLarge: `On-device cutout supports up to ${countNoun(16, 'megapixel')}. Use a smaller copy.`,
  cutoutRetry: 'Try Cutout Again',
  cutoutFailures: (n: number) => `${countNoun(n, 'photo')} could not be cut out. Try again or remove them and use manually cut-out images.`,
  capturedSource: 'Uses the captured copy. The original stays unchanged.',

  resultLimit: 'Stopped at the local result memory limit. Download these results, then run a smaller batch.',
  unfinished: (n: number) => `${countNoun(n, 'image')} unfinished.`,
  stopped: 'Stopped. Results include only completed images.',
  removeImage: (name: string) => `Remove “${name}”`,
  classifying: 'Checking images…', title: 'Make Marketplace-Ready Images', images: 'Images', addFiles: 'Add Files…', addFolder: 'Add Folder…', addProject: 'Add from project', chooseProject: 'Choose a project', remove: 'Remove', profiles: 'Profiles', minSide: 'Minimum longest side (px)', shadow: 'Shadow', shadowRefusal: 'Shadows need the image engine. Choose No shadow to run on this device.', worker: 'Cutouts run on this device. Inspect the source preview before running; the original stays unchanged.', noImages: 'Add images before running.', noProfiles: 'Choose at least one profile.', walmart: 'Enter a Walmart minimum of 100–10,000 px for the longest side.', running: 'Making images', stop: 'Stop', results: 'Results', notChecked: 'Not checked by machine: text, props, packaging claims.', includeWarnings: 'Include warnings', report: 'Download Report', runsHere: 'Runs here', needsWorker: 'Needs the image engine', skipped: 'Skipped', noShadow: 'No shadow', yes: 'Yes', no: 'No', error: 'Error', fail: 'Fail', warn: 'Warn', pass: 'Pass', export: 'Export',
  sourceStatus: (only: readonly string[] | null) => `Rules for ${only ? only.join(', ') : 'every profile'} come from third-party guides, not verified against the marketplaces.`,
  openResult: 'Open Result',
  openNamedResult: (profile: string) => `Open Result (${profile})`,
  openFailed: 'The result could not be opened. Download it or try again.',
  tabLimit: 'Close a document tab before opening the result.',
  thisPhoto: (name: string, size: string) => `This photo: ${name}, ${size}`,
  captureOnRun: 'Uses current pixels when you run. The original stays unchanged.',
  sourceUnavailable: 'This photo is no longer available. Close this dialog and open it again from the photo.',
  sourceTooLarge: 'This photo is too large to process on this device.',
  run: (n: number) => n === 1 ? 'Make Marketplace-Ready' : `Run on ${countNoun(n, 'image')}`,
  download: (n: number, withWarnings = false) => `Download ${countNoun(n, withWarnings ? 'Image' : 'Passing Image')}`,
  nonePassed: 'No images passed, so there is nothing to download.',
  nonePassedButWarned: 'No images passed. Include warnings to download the ones with warnings.',
  progress: (done: number, total: number, name: string | null) => `${done} of ${total}${name ? ` — ${name}` : ''}`,
  summary: (checked: number, passed: number, warned: number, failed: number) => `${checked} checked: ${passed} pass, ${warned} warn, ${failed} fail`,
  set: (n: number, preset: boolean, layout: boolean) => `${countNoun(n, 'outlier')}; preset identical: ${preset ? 'Yes' : 'No'}; layout identical: ${layout ? 'Yes' : 'No'}`,
  folderBound: (depth: number, files: number) => `Scans up to ${countNoun(depth, 'level')} and ${countNoun(files, 'file')}.`,
};

export type MarketplaceImageErrorCode = 'empty-matte' | 'encode-failed' | 'unknown';
export const MARKETPLACE_EMPTY_MATTE_PREFIX = 'empty-matte:';
export const MARKETPLACE_ENCODE_FAILED_PREFIX = 'encode-failed:';

export function classifyMarketplaceImageError(error: string | null | undefined): MarketplaceImageErrorCode {
  if (!error) return 'unknown';
  if (error.startsWith(MARKETPLACE_EMPTY_MATTE_PREFIX)) return 'empty-matte';
  if (error.startsWith(MARKETPLACE_ENCODE_FAILED_PREFIX)) return 'encode-failed';
  return 'unknown';
}

export function marketplaceImageErrorCopy(error: string | null | undefined): string {
  if (classifyMarketplaceImageError(error) === 'empty-matte') return COPY.imageEmptyMatte;
  return COPY.imageFailed;
}
