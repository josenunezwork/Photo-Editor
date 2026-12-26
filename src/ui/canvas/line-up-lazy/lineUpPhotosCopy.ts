import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

export const LINE_UP_PHOTOS_COPY = {
  title: 'Line Up Photos',
  subtitleMeta: (count: number, w: number, h: number) => `${countNoun(count, 'photo')} · ${dimensionText(w, h)}`,
  preparing: 'Reading selected photos…',
  readingPhoto: (index: number, total: number) => `Reading photo ${index} of ${total}…`,
  aligning: 'Finding shared points…',
  refining: 'Refining alignment…',
  matchingColor: 'Matching light and color…',
  cancel: 'Cancel',
  keep: 'Keep',
  keeping: 'Keeping…',
  baseLabel: 'Keep still',
  compareToggle: 'Compare with sliding line',
  cropToggle: 'Crop to what they share',
  cropSize: (w: number, h: number) => dimensionText(w, h),
  cropUnavailable: 'These photos already share the whole frame.',
  matchColorToggle: 'Match light and color',
  matchColorHint: 'Matches light and tone to the still photo.',
  manualButton: 'Set points by hand',
  manualBack: 'Back to result',
  manualApply: 'Line up from points',
  manualClear: 'Clear points',
  manualUndoPoint: 'Remove last pair',
  manualTitle: 'Mark matching spots',
  manualStepLeft: (index: number) => `Click spot ${index} on the still photo (left).`,
  manualStepRight: (index: number) => `Click the same spot ${index} on the right.`,
  manualHintFew: '2 pairs move, turn, and scale; 3 add tilt.',
  manualHintTwo: '2 pairs set. Add a 3rd for tilt.',
  manualHintThree: '3 pairs set: move, turn, scale, and tilt.',
  manualHintFour: '4 pairs set: full perspective.',
  manualLayerLabel: 'Photo to mark',
  alreadyAligned: 'These photos are already lined up.',
  tooLittleInCommon: 'Too little in common to line up automatically. Set 2 or 3 matching pairs of points by hand.',
  partialUnaligned: (names: readonly string[]) =>
    `Too little in common for ${names.join(', ')}. Set 2 or 3 pairs of points by hand.`,
  allOthersLocked: 'Every other selected photo is locked. Choose a locked photo to keep still, or unlock one first.',
  memoryLimit: 'These selected photos need too much memory to line up at once. Select fewer layers or scale the image down.',
  unavailable: 'Select 2 to 8 visible photo layers to line up.',
  changed: 'The photo changed while lining up. Close this and try again.',
  occupied: 'Finish the current edit on the photo before lining up layers.',
  historyLabel: 'Line up photos',
  done: (count: number, cropped: boolean, matched: boolean) => {
    const parts: string[] = [count === 1 ? 'Lined up photo' : `Lined up ${countNoun(count, 'photo')}`];
    if (cropped) parts.push('cropped to shared area');
    if (matched) parts.push('matched light and color');
    if (parts.length === 1) return `${parts[0]}.`;
    if (parts.length === 2) return `${parts[0]} and ${parts[1]}.`;
    return `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}.`;
  },
  compareRegion: 'Compare lined-up photos',
  compareHandle: 'Sliding compare line',
  compareHandleTitle: 'Drag to compare. Arrow keys move 1%; Shift moves 10%; Space toggles.',
} as const;
