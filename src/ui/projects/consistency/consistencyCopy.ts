import type { ConsistencySettings } from '@/lib/library/projectConsistencyStore';
import { countNoun } from '@/lib/shell/copyFormat';
import type { ConsistencyKind } from '@/lib/automation/agent/creativePartner/photoSet/consistencyFindings';

const photos = (count: number) => countNoun(count, 'photo');
const products = (count: number) => countNoun(count, 'product');
const are = (count: number) => count === 1 ? 'is' : 'are';
type Target = ConsistencySettings['target']['kind'];
const others = (target: Target) => target === 'photo' ? 'the chosen photo' : 'the rest';

/** What is wrong, as a count a person can act on. */
const TITLES: Record<ConsistencyKind, (count: number, target: Target) => string> = {
  darker: (n, target) => `${photos(n)} ${are(n)} darker than ${others(target)}`,
  brighter: (n, target) => `${photos(n)} ${are(n)} brighter than ${others(target)}`,
  flat: n => `${photos(n)} ${n === 1 ? 'looks' : 'look'} washed out`,
  warm: n => `${photos(n)} ${n === 1 ? 'looks' : 'look'} too yellow`,
  cool: n => `${photos(n)} ${n === 1 ? 'looks' : 'look'} too blue`,
  green: n => `${photos(n)} ${n === 1 ? 'looks' : 'look'} too green`,
  pink: n => `${photos(n)} ${n === 1 ? 'looks' : 'look'} too pink`,
  background: (n, target) => `${photos(n)} ${n === 1 ? 'has' : 'have'} a different background color${target === 'color' ? ' from the one you chose' : ''}`,
  uneven: n => `${photos(n)} ${n === 1 ? 'has' : 'have'} an uneven background`,
  scene: n => `${photos(n)} ${n === 1 ? 'has' : 'have'} a busy background`,
  cutout: n => `${photos(n)} ${n === 1 ? 'has' : 'have'} no background`,
  small: n => `${products(n)} ${n === 1 ? 'sits' : 'sit'} too small in the frame`,
  large: n => `${products(n)} ${n === 1 ? 'fills' : 'fill'} too much of the frame`,
  'off-center': (n, target) => `${products(n)} ${n === 1 ? 'sits' : 'sit'} in a different place from ${others(target)}`,
  cropped: n => `${products(n)} ${are(n)} cut off by the edge`,
  shape: (n, target) => `${photos(n)} ${are(n)} a different shape from ${others(target)}`,
  'low-pixels': (n, target) => `${photos(n)} ${n === 1 ? 'has' : 'have'} less than half the pixels of ${others(target)}`,
  soft: n => `${photos(n)} ${are(n)} less sharp`,
};

/** What a draft would change; for a kind with no on-device fix, what to do instead. */
const FIXES: Partial<Record<ConsistencyKind, { words: string; hint: string }>> = {
  darker: { words: 'Match the brightness', hint: 'Brightens each one by its own amount to match.' },
  brighter: { words: 'Match the brightness', hint: 'Darkens each one by its own amount to match.' },
  warm: { words: 'Match the color', hint: 'Takes the yellow out of each one until its background matches.' },
  cool: { words: 'Match the color', hint: 'Takes the blue out of each one until its background matches.' },
  green: { words: 'Match the color', hint: 'Takes the green out of each one until its background matches.' },
  pink: { words: 'Match the color', hint: 'Takes the pink out of each one until its background matches.' },
  background: { words: 'Match the background color', hint: 'Cuts out the product and puts the matching color behind it.' },
  uneven: { words: 'Match the background color', hint: 'Cuts out the product and puts one even color behind it.' },
  cutout: { words: 'Match the background color', hint: 'Puts the matching color behind the product.' },
  small: { words: 'Match the product size', hint: 'Trims the empty space around each product. A trimmed photo can have fewer pixels.' },
  large: { words: 'Match the product size', hint: 'Adds matching background around each product.' },
  'off-center': { words: 'Center the product', hint: 'Centers each product at the size the set uses.' },
  shape: { words: 'Match the photo shape', hint: 'Reframes each product in the shape the set uses.' },
};
const ADVICE: Record<ConsistencyKind, string> = {
  darker: 'Open them and raise Exposure by hand. They are too far off to correct safely in one step.',
  brighter: 'Open them and lower Exposure by hand. They are too far off to correct safely in one step.',
  flat: 'Open one, raise Contrast until its darkest parts look dark again, then do the same for the others.',
  warm: 'Open them and adjust White Balance by hand. The tint is too strong to correct safely in one step.',
  cool: 'Open them and adjust White Balance by hand. The tint is too strong to correct safely in one step.',
  green: 'Open them and adjust the tint by hand. It is too strong to correct safely in one step.',
  pink: 'Open them and adjust the tint by hand. It is too strong to correct safely in one step.',
  background: 'The set has no single background color to match. Choose a photo or a brand color to compare with.',
  uneven: 'The set has no single background color to match. Choose a photo or a brand color to compare with.',
  scene: 'Photograph these on the background the others use, or keep them in their own project.',
  cutout: 'The set has no single background color to match. Choose a photo or a brand color to compare with.',
  small: 'The product could not be told apart from its background, so crop these by hand.',
  large: 'The product could not be told apart from its background, so give these more room by hand.',
  'off-center': 'The product could not be told apart from its background, so crop these by hand.',
  cropped: 'The missing part is not in the photo. Take these again with space around the product.',
  shape: 'Open them and crop to the shape the others use.',
  'low-pixels': 'Ask for the original files, or take these again. Enlarging does not bring detail back.',
  soft: 'Take these again if you can. Sharpening helps a little but does not bring detail back.',
};

export const CONSISTENCY_COPY = {
  title: 'Check Consistency',
  subtitle: (name: string, count: number) => name ? `${name} · ${photos(count)}` : photos(count),
  measuring: (done: number, total: number) => `Checking ${done.toLocaleString('en-US')} of ${photos(total)}`,
  measuringNote: 'You can close this and carry on working. The check continues.',
  score: (score: number) => `${score.toString()}% match`,
  allMatch: 'Every photo matches',
  noSharedLook: 'No shared look yet',
  noSharedLookHint: 'Background and light differ from photo to photo. Under Compare with, choose the photo the others should match.',
  explain: (matching: number, checked: number, target: Target) => {
    const like = target === 'photo' ? 'the chosen photo' : 'the set';
    return `${matching.toLocaleString('en-US')} of ${photos(checked)} ${matching === 1 ? 'matches' : 'match'} ${like} on every check below.`;
  },
  before: (score: number) => `It was ${score.toString()}% before your last fix.`,
  tooFew: 'There are too few photos to compare. A set needs four or more.',
  unreadable: (count: number) => `${photos(count)} could not be read and ${count === 1 ? 'is' : 'are'} not counted.`,
  failed: 'The check stopped. Your photos were not changed.',
  tryAgain: 'Try Again',
  stop: 'Stop',
  close: 'Close',
  scope: 'Photos to check',
  scopeSelected: (count: number) => `${count.toLocaleString('en-US')} Selected`,
  scopeAll: 'Whole Project',
  target: 'Compare with',
  targetSet: 'What most photos share',
  targetPhoto: 'One photo I choose…',
  targetPhotoChosen: (name: string) => `Photo: ${name}`,
  targetColor: (kit: string, hex: string) => `Background ${hex} (${kit})`,
  choosePhoto: 'Choose the photo the others should match',
  matchPhoto: (name: string) => `Match ${name}`,
  cancelChoose: 'Back',
  normalHeading: (target: Target) => target === 'photo' ? 'The chosen photo' : 'What this set looks like',
  mixed: 'Mixed',
  traits: { background: 'Background', light: 'Light', size: 'Product size', place: 'Position', shape: 'Shape' },
  scene: 'In a setting',
  cutout: 'None',
  light: (value: number) => value >= 0.85 ? 'Bright' : value >= 0.6 ? 'Medium' : 'Dark',
  fill: (value: number) => `${Math.round(value * 100).toString()}% of the frame`,
  centered: 'Centered',
  placed: (x: number, y: number) => [y < 0.44 ? 'High' : y > 0.56 ? 'Low' : '', x < 0.44 ? 'left' : x > 0.56 ? 'right' : ''].filter(Boolean).join(', ').replace(/^l|^r/u, c => c.toUpperCase()) || 'Centered',
  shape: (aspect: number) => Math.abs(aspect - 1) < 0.02 ? 'Square' : aspect > 1 ? 'Wide' : 'Tall',
  pixels: (width: number, height: number) => `${width.toString()} × ${height.toString()}`,
  toneName: (r: number, g: number, b: number) => {
    const low = Math.min(r, g, b), spread = Math.max(r, g, b) - low;
    if (low >= 250) return 'White';
    if (spread > 26) return 'Color';
    return low >= 226 ? 'Off-white' : low >= 60 ? 'Gray' : 'Black';
  },
  groupTitle: (kind: ConsistencyKind, count: number, target: Target) => TITLES[kind](count, target),
  words: (kind: ConsistencyKind) => FIXES[kind]?.words ?? '',
  hint: (kind: ConsistencyKind) => FIXES[kind]?.hint ?? '',
  advice: (kind: ConsistencyKind) => ADVICE[kind],
  partFix: (cannot: number) => `${photos(cannot)} ${cannot === 1 ? 'needs' : 'need'} fixing by hand.`,
  later: (first: number) => `The first ${first.toString()} now, the others after that.`,
  fix: (count: number) => count === 1 ? 'Draft the Fix' : `Draft ${count.toLocaleString('en-US')} Fixes`,
  fixNote: 'Fixes arrive on the project page as drafts to look over. No photo changes until you keep it.',
  draftsOpen: 'To draft another fix, first keep or discard the drafts on the project page.',
  busy: 'The project is busy. Try again when it finishes.',
  show: 'Show in Project',
  leave: 'Fine, Leave It',
  leaveName: (title: string) => `Fine, Leave It: ${title}`,
  leftHeading: (count: number) => `Left as they are (${count.toLocaleString('en-US')})`,
  undoLeave: 'Check Again',
  showOne: (name: string) => `Show ${name} in the project`,
  more: (count: number) => `+${count.toLocaleString('en-US')}`,
  noPreview: 'No preview',
  settingsFailed: 'This choice could not be saved, so it lasts until you close this window.',
  noFixStarted: 'The fix could not start. Open the project page and try again.',
} as const;
