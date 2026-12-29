import type { RuleId } from '@/lib/marketplace/checker';
import type { ShadowPresetId } from '@/lib/marketplace/shadowPresets';
import type { MarketplaceSkipReason } from './marketplaceRun';
import { arrowText, countNoun } from '@/lib/shell/copyFormat';

export const RULE_LABELS: Readonly<Record<RuleId, string>> = {
  debris: 'Loose bits or debris',
  background: 'Pure white background', fill: 'Product fill', size: 'Image size', aspect: 'Aspect ratio', centre: 'Centered', halo: 'Light halo around product', fringe: 'Color fringe on edges', holes: 'Holes filled in', components: 'Extra objects', shadow: 'Shadow', drift: 'Product unchanged', subjectArea: 'Product size', subjectVisible: 'Product visible', sourceFrame: 'Cut off at frame edge', enlargement: 'Photo enlarged', segmentation: 'Cutout looks reliable', specks: 'Stray specks', subjectContrast: 'Product stands out from background', backdropLeak: 'Backdrop showing through',
};
/** What a person sees when a rule does not pass; the numbers behind it stay under Measurements. */
export const RULE_HELP: Readonly<Record<RuleId, string>> = {
  debris: 'Loose pieces sit apart from the product.',
  background: 'Some of the background is not pure white.',
  fill: 'The product is too small or too large in the frame.',
  size: 'The image is not the size this marketplace asks for.',
  aspect: 'The image is not square.',
  centre: 'The product sits off center.',
  halo: 'A light halo shows around the product.',
  fringe: 'Background color shows along the edges.',
  holes: 'A gap in the product may have been filled in.',
  components: 'More than one object is in the image.',
  shadow: 'This marketplace does not allow this shadow.',
  drift: 'The product may have changed from the photo.',
  subjectArea: 'There is very little product in the frame.',
  subjectVisible: 'Most of the product is too pale to see on white.',
  sourceFrame: 'The product touches the edge of the photo and may be cut off.',
  enlargement: 'The product was small in the photo, so it was enlarged and may look soft.',
  segmentation: 'The cutout may have missed part of the product.',
  specks: 'Small specks are left on the background.',
  subjectContrast: 'The product is hard to tell from its background.',
  backdropLeak: 'Background may show through gaps in the product.',
};
export const SKIP_LABELS: Readonly<Record<MarketplaceSkipReason, string>> = {
  changed: 'This source changed after intake. Remove it and add it again.',
  opaque: 'This photo needs its background removed first.', jpeg: 'This photo needs its background removed first.', 'colour-managed': 'This PNG has a color profile. Only PNGs without one can be processed.', 'high-bit-depth': '16-bit PNGs can’t be processed.', undecodable: 'This photo could not be opened.', 'too-large': 'This photo is too large to process on this device.', unavailable: 'This photo can’t be reached, or permission was refused.',
};
export const SHADOW_LABELS: Readonly<Record<ShadowPresetId, string>> = { none: 'No shadow', 'contact-soft': 'Soft contact', 'contact-firm': 'Firm contact', 'drop-soft': 'Soft drop' };
export const COPY = {
  subtitle: 'Check product photos against marketplace image rules, on this device. Originals stay unchanged.',
  imageCount: (n: number) => countNoun(n, 'photo'),
  dropHint: 'Drop PNG or JPEG photos here',
  wrongType: (skipped: number) => `${countNoun(skipped, 'file')} not added. Only PNG and JPEG photos work here.`,
  howItWorks: 'How it works',
  cutout: 'Cut Out the Subject First',
  cutoutNeeded: (n: number) => n === 1 ? 'This photo needs its background removed first.' : `${countNoun(n, 'photo')} need their backgrounds removed first.`,
  cutoutFirst: (n: number) => n === 1 ? 'Cut out the photo before running.' : 'Cut out the photos before running.',
  cutoutLoading: 'Getting the cutout tool ready…',
  cutoutWorking: (name: string) => `Cutting out “${name}”…`,
  cutoutReady: 'Check this cutout before running, or remove it if it misses.',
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
  manual: 'Use Magic Wand',
  manualDetails: `Use Magic Wand on the background, or ${arrowText('Select', 'Color Range…')} to select by color.`,
  engineSelection: 'Select With SAM 3.1 Object…',
  editSource: 'Open the source photo in the editor to select its background.',
  cutoutChanged: 'This source changed after intake. Remove it and add it again before cutting it out.',
  cutoutTooLarge: `On-device cutout supports up to ${countNoun(16, 'megapixel')}. Use a smaller copy.`,
  cutoutRetry: 'Try Cutout Again',
  cutoutFailures: (n: number) => `${countNoun(n, 'photo')} could not be cut out. Try again or remove them and use manually cut-out images.`,
  capturedSource: 'Uses the captured copy. The original stays unchanged.',

  resultLimit: 'This window has no room for more images at once. Download these first; running the rest clears them.',
  unfinished: (n: number) => `${countNoun(n, 'image')} unfinished.`,
  stopped: 'Stopped. Results include only completed images.',
  removeImage: (name: string) => `Remove “${name}”`,
  classifying: 'Checking photos…', title: 'Make Marketplace-Ready Images', images: 'Photos', addFiles: 'Add Files…', addFolder: 'Add Folder…', addProject: 'Add from project', chooseProject: 'Choose a project', remove: 'Remove', profiles: 'Marketplaces', minSide: 'Minimum longest side (px)', shadow: 'Shadow', shadowRefusal: 'Shadows need the image engine. On this device, photos run without a shadow.', worker: 'Cutouts run on this device. Inspect the source preview before running; the original stays unchanged.', noImages: 'Add photos before running.', noReadyPhotos: 'No photos are ready to run.', noProfiles: 'Choose at least one marketplace.', walmart: 'Enter a Walmart minimum of 100–10,000 px for the longest side.', running: 'Making images', stop: 'Stop', results: 'Results', notChecked: 'Not checked by machine: text, props, packaging claims.', includeWarnings: 'Include warnings', report: 'Download Report', runsHere: 'Ready, runs here', needsWorker: 'Needs the image engine', skipped: 'Skipped', noShadow: 'No shadow', yes: 'Yes', no: 'No', error: 'Not made', fail: 'Failed', warn: 'Passed with warnings', pass: 'Passed', export: 'Export',
  sourceStatus: (only: readonly string[] | null) => `Rules for ${only ? only.join(', ') : 'every marketplace'} come from third-party guides, not verified against the marketplaces.`,
  sizeUpTo: (size: string) => `Up to ${size}`,
  sizeYouSet: 'At least the size you set',
  openResult: 'Open Result',
  openNamedResult: (profile: string) => `Open ${profile}`,
  openFailed: 'The result could not be opened. Download it or try again.',
  tabLimit: 'Close a document tab before opening the result.',
  thisPhoto: (name: string, size: string) => `This photo: ${name}, ${size}`,
  captureOnRun: 'Uses current pixels when you run. The original stays unchanged.',
  sourceUnavailable: 'This photo is no longer available. Close this dialog and open it again from the photo.',
  sourceTooLarge: 'This photo is too large to process on this device.',
  /** With nothing to run on the button names its action, never "0 images"; the reason is written beside it. */
  run: (n: number) => n <= 1 ? 'Make Marketplace-Ready' : `Run on ${countNoun(n, 'photo')}`,
  /** After a run that ended for want of room: the photos it did not reach. */
  runRest: (n: number) => n === 1 ? 'Run on the Last Photo' : `Run on the Other ${countNoun(n, 'Photo')}`,
  readySummary: (ready: number, skipped: number) => `${countNoun(ready, 'photo')} ready · ${countNoun(skipped, 'photo')} will be skipped`,
  download: (n: number, withWarnings = false) => `Download ${countNoun(n, withWarnings ? 'Image' : 'Passing Image')}`,
  nonePassed: 'No images passed, so there is nothing to download.',
  nonePassedButWarned: 'No images passed. Include warnings to download the ones with warnings.',
  progress: (done: number, total: number, name: string | null) => `${done} of ${total}${name ? ` — ${name}` : ''}`,
  summary: (checked: number, passed: number, warned: number, failed: number) => `${checked} checked: ${[`${passed} passed`, ...(warned ? [`${warned} with warnings`] : []), ...(failed ? [`${failed} failed`] : [])].join(', ')}`,
  setMatches: 'Products match in size and position.',
  setOdd: (stems: readonly string[]) => `${countNoun(stems.length, 'photo')} ${stems.length === 1 ? 'differs' : 'differ'} from the rest in size or position: ${stems.slice(0, 3).join(', ')}${stems.length > 3 ? ` and ${stems.length - 3} more` : ''}.`,
  setMixed: 'Not every photo used the same settings.',
  measurements: 'Measurements',
  notMeasured: (label: string) => `Not checked: ${label.toLowerCase()}.`,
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
