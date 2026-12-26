import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

export const LINE_UP_PHOTOS_COPY = {
  title: 'Line Up Photos',
  subtitle: 'Turn, move, scale, and tilt photos of the same place so what stayed the same lies together.',
  preparing: 'Reading selected photos…',
  readingPhoto: (index: number, total: number) => `Reading photo ${index} of ${total}…`,
  aligning: 'Finding shared points…',
  refining: 'Refining alignment…',
  matchingColor: 'Matching light and color…',
  cancel: 'Cancel',
  keep: 'Keep',
  keeping: 'Keeping…',
  baseLabel: 'Keep still',
  compareToggle: 'Sliding line to compare',
  compareHint: 'Drag the line on the photo to compare before and after.',
  cropToggle: 'Crop to what they share',
  cropSize: (w: number, h: number) => `Shared area: ${dimensionText(w, h)}`,
  cropUnavailable: 'These photos already share the whole frame.',
  matchColorToggle: 'Match light and color',
  matchColorHint: 'Adjusts each lined-up photo to the light and tone of the still photo.',
  manualButton: 'Set points by hand',
  manualBack: 'Back to result',
  manualApply: 'Line up from points',
  manualClear: 'Clear points',
  manualUndoPoint: 'Remove last pair',
  manualTitle: 'Mark matching spots',
  manualStepLeft: (index: number) => `Click spot ${index} on the still photo (left).`,
  manualStepRight: (index: number) => `Now click the same spot ${index} on the photo to line up (right).`,
  manualHintFew: 'Mark 2 pairs to move, turn, and scale, or 3 pairs to include tilt.',
  manualHintTwo: '2 pairs set: move, turn, and scale ready. Add a 3rd pair for tilt.',
  manualHintThree: '3 pairs set: move, turn, scale, and tilt ready.',
  manualHintFour: '4 pairs set: full perspective ready.',
  manualLayerLabel: 'Photo to mark',
  alignedSummary: (count: number) => count === 1 ? 'Photos lined up.' : `${countNoun(count, 'photo')} lined up.`,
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
