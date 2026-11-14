import type { RuleId } from '@/lib/marketplace/checker';
import type { ShadowPresetId } from '@/lib/marketplace/shadowPresets';
import type { MarketplaceSkipReason } from './marketplaceRun';
import { countNoun } from '@/lib/shell/copyFormat';

export const RULE_LABELS: Readonly<Record<RuleId, string>> = {
  background: 'Pure white background', fill: 'Product fill', size: 'Image size', aspect: 'Aspect ratio', centre: 'Centred', halo: 'Edge halo', fringe: 'Edge colour fringe', holes: 'Filled holes', components: 'Extra objects', shadow: 'Shadow', drift: 'Product unchanged', subjectArea: 'Product size', subjectVisible: 'Product visible', sourceFrame: 'Cut off at frame edge', enlargement: 'Enlargement', segmentation: 'Cutout confidence', specks: 'Specks', subjectContrast: 'Product/background contrast', backdropLeak: 'Backdrop showing through',
};
export const SKIP_LABELS: Readonly<Record<MarketplaceSkipReason, string>> = {
  changed: 'This source changed after intake. Remove it and add it again.',
  opaque: 'No transparent background. Cutting out a photo needs the local image worker.', jpeg: 'JPEG photos have no transparency. Cutting out needs the local image worker.', 'colour-managed': 'This PNG declares a colour profile; only untagged sRGB PNGs are processed exactly.', 'high-bit-depth': '16-bit PNGs are not supported.', undecodable: 'This image could not be decoded.', 'too-large': 'This image exceeds the local pixel limit.', unavailable: 'This image is unavailable or permission was refused.',
};
export const SHADOW_LABELS: Readonly<Record<ShadowPresetId, string>> = { none: 'No shadow', 'contact-soft': 'Soft contact', 'contact-firm': 'Firm contact', 'drop-soft': 'Soft drop' };
export const COPY = {
  resultLimit: 'Stopped at the local result memory limit. Download these results, then run a smaller batch.',
  unfinished: (n: number) => `${countNoun(n, 'image')} unfinished.`,
  stopped: 'Stopped. Results include only completed images.',
  removeImage: (name: string) => `Remove “${name}”`,
  classifying: 'Checking images…', title: 'Make Marketplace-Ready Images', images: 'Images', addFiles: 'Add files…', addFolder: 'Add folder…', addProject: 'Add from project', chooseProject: 'Choose a project', remove: 'Remove', profiles: 'Profiles', minSide: 'Minimum longest side (px)', shadow: 'Shadow', shadowRefusal: 'Shadows are drawn by the local image worker. Without it, choose No shadow.', worker: 'Photos with a background need the local image worker, which is available in the agentic build. Already cut-out PNGs run here, offline.', noImages: 'Add images before running.', noProfiles: 'Choose at least one profile.', walmart: 'Enter a valid Walmart minimum longest side.', running: 'Running', stop: 'Stop', results: 'Results', notChecked: 'Not checked by machine: text, props, packaging claims.', includeWarnings: 'Include warnings', report: 'Download report (JSON)', runsHere: 'Runs here', needsWorker: 'Needs local worker', skipped: 'Skipped', noShadow: 'No shadow', yes: 'Yes', no: 'No', error: 'Error', fail: 'Fail', warn: 'Warn', pass: 'Pass', export: 'Export',
  sourceStatus: (only: readonly string[] | null) => `Rules for ${only ? only.join(', ') : 'every profile'} come from third-party guides, not verified against the marketplaces.`,
  openResult: 'Open Result',
  openNamedResult: (profile: string) => `Open Result (${profile})`,
  openFailed: 'The result could not be opened. Download it or try again.',
  tabLimit: 'Close a document tab before opening the result.',
  thisPhoto: (name: string, size: string) => `This photo: ${name}, ${size}`,
  captureOnRun: 'Uses current pixels when you run. The original stays unchanged.',
  sourceUnavailable: 'This photo is no longer available. Close this dialog and open it again from the photo.',
  sourceTooLarge: 'This photo exceeds the local pixel limit.',
  run: (n: number) => n === 1 ? 'Make Marketplace-Ready' : `Run on ${countNoun(n, 'image')}`,
  download: (n: number) => `Download ${countNoun(n, 'passing image')}`,
  progress: (done: number, total: number, name: string | null) => `${done} of ${total}${name ? ` — ${name}` : ''}`,
  summary: (checked: number, passed: number, warned: number, failed: number) => `${checked} checked: ${passed} pass, ${warned} warn, ${failed} fail`,
  set: (n: number, preset: boolean, layout: boolean) => `${countNoun(n, 'outlier')}; preset identical: ${preset ? 'Yes' : 'No'}; layout identical: ${layout ? 'Yes' : 'No'}`,
  folderBound: (depth: number, files: number) => `Scans up to ${countNoun(depth, 'level')} and ${countNoun(files, 'file')}.`,
};
