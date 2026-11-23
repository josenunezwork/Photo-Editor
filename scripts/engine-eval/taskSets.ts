import type { EvalMeasure } from './measures';
import type { EvalBox, EvalCropBox, EvalTaskDefinition, EvalTaskSet, EvalTaskSplit } from './types';

export const evalTaskSet = (task: EvalTaskDefinition): EvalTaskSet => task.set ?? 'hard';
export const evalTaskSplit = (task: EvalTaskDefinition): EvalTaskSplit => task.split ?? 'dev';
export const evalTaskPhotoCount = (task: EvalTaskDefinition): number => task.set ? task.photoPaths.length : 1;
export const isFreshHoldout = (task: EvalTaskDefinition): boolean => task.split === 'heldout' && task.id.startsWith('H');

export const HOLDOUT_FIXTURE_PREFIX = 'holdout-fixtures/';

const crop = (label: string, x: number, y: number, width: number, height: number): EvalCropBox => ({ label, x, y, width, height });
const size = (width: number, height = width): EvalMeasure => ({ id: 'size', kind: 'size', width, height, full: 0, zero: 1 });
const outside: EvalMeasure = { id: 'outside', kind: 'outside', full: 0.1, zero: 5 };
const edge = (box: EvalCropBox, zero = 40): EvalMeasure => ({ id: 'edge', kind: 'edge', crop: box.label, full: 8, zero });
const white = (box?: EvalCropBox): EvalMeasure => ({ id: 'white', kind: 'white', ...(box ? { crop: box.label } : {}), full: 0.4, zero: 14 });
const margins: EvalMeasure = { id: 'margin', kind: 'margin', inset: 8, full: 2, zero: 11 };

const warehouse = 'composites/warehouse-lockers-composite.webp';
const mailbox01 = 'mailboxes/01-custom-door-engraving-black-filled-for-aluminum-4c-horizonta.jpg';
const mailbox02 = 'mailboxes/02-recessed-mounted-4c-horizontal-mailbox-6-door-high-unit-23-7.jpg';
const mailbox39 = 'mailboxes/39-custom-maximum-height-recessed-mounted-4c-horizontal-mailbox.jpg';
const locker92 = 'lockers/92-vented-single-tier-3wide-71368gy-u_f.jpg';

type TaskInput = Omit<EvalTaskDefinition, 'approvedArea' | 'rubric' | 'photoPaths' | 'status'> & {
  readonly photos: string | readonly string[];
  readonly checks: readonly string[];
  readonly target?: readonly EvalBox[];
};

function defineTask({ photos, checks, target, split = 'dev', ...task }: TaskInput): EvalTaskDefinition {
  return {
    ...task,
    status: 'frontier',
    split,
    photoPaths: typeof photos === 'string' ? [photos] : photos,
    approvedArea: 'engine-finds-it',
    ...(target ? { evaluationTargetBoxes: target } : {}),
    rubric: checks.map((check, index) => ({ id: `check-${index + 1}`, check })),
  };
}

const badge = crop('Bottom-right logo and white surround', 234, 287, 86, 33);
const woodCorner = crop('Lower-right corner and narrow gap beside the locker', 239, 282, 81, 38);
const badgeTasks = ([
  ['E01-blue-corner-logo', 'lockers/04-FourTierStdMetal_blu.jpg', crop('Blue doors and front legs', 80, 115, 145, 180)],
  ['E02-gray-corner-logo', 'lockers/11-18-single_tier.jpg', crop('Gray handles and door joins', 81, 143, 151, 72)],
  ['E03-mailbox-corner-logo', mailbox01, crop('Cylinder and engraved numbers', 75, 420, 590, 123)],
] as const).map(([id, photos, detail], index) => {
  const mark = index === 2 ? crop('Bottom-right MAILBOXES logo', 745, 917, 255, 83) : badge;
  return defineTask({
    id, split: index === 1 ? 'heldout' : 'dev', set: 'everyday', category: 'old-badge', photos, paidCallCap: 1,
    prompt: 'Remove the logo printed in the bottom-right white corner. Leave the product and all of its details as they are.',
    target: [mark], cropBoxes: [mark, detail], preservationCrops: [mark, detail],
    measures: [white(mark), outside, edge(detail), size(index === 2 ? 1000 : 320)],
    checks: [
      'The corner brand name, graphic and tagline are entirely gone.',
      'The cleared corner matches the surrounding white with no tint, ghost, or hard patch edge.',
      'The product, hardware, proportions, surrounding background and framing are unchanged.',
    ],
  });
});

const captionTop = crop('Upper margin caption', 38, 199, 257, 174);
const captionBottom = crop('Lower margin caption', 31, 597, 254, 239);
const captionBadge = crop('Logo below captions', 19, 875, 261, 99);
const captionTasks = ([
  ['E04-one-margin-caption', 'lockers/81-designer-single-tier-3wide-31355gry_f.jpg', [captionTop], crop('Three recessed handles', 547, 498, 349, 106)],
  ['E05-both-margin-captions', 'lockers/90-designer-six-tier-box-3wide-36365gry_f.jpg', [captionTop, captionBottom], crop('Lockers and inset handle rims', 542, 189, 414, 159)],
] as const).map(([id, photos, marks, detail]) => defineTask({
  id, split: marks.length === 1 ? 'heldout' : 'dev', set: 'everyday', category: 'overlay-text', photos, paidCallCap: 1,
  prompt: marks.length === 1
    ? 'Remove only the upper-left caption “displayed with optional side panel”. Keep the lower caption, the brand badge and all of the locker.'
    : 'Remove both gray captions in the left margin. Keep the blue corner logo and the locker bank unchanged.',
  target: marks, cropBoxes: [...marks, detail, captionBadge],
  preservationCrops: [...marks, detail, captionBadge, ...(marks.length === 1 ? [captionBottom] : [])],
  measures: [...marks.map((box, i) => ({ ...white(box), id: `clean-margin-${i + 1}` })), outside, edge(detail), size(1000)],
  checks: [
    'Every requested caption is gone without faint lettering, shadows or off-white filling.',
    marks.length === 1 ? 'The lower caption and the badge below it are intact.' : 'The corner badge is intact and the white margin is clean.',
    'The product finish, handles, edges and framing are unchanged.',
  ],
}));

const framingChecks = [
  'The canvas is exactly 1000 × 1000 and the background is clean opaque white.',
  'The product stays fully visible, is centered and has close to 8% padding on each side of its longest axis.',
  'The product retains its proportions, finish, hardware and recognizable detail.',
];

function framing(id: string, photos: string | readonly string[], detail: EvalCropBox, removeLogo = false) {
  return defineTask({
    id, set: 'everyday', category: removeLogo ? 'catalogue' : 'framing', photos, paidCallCap: 1,
    prompt: `${removeLogo ? 'Use the same catalogue framing for this product as for the rest of the set. ' : ''}Remove the old corner brand badge. Make a 1000 × 1000 px square on pure white. Center the entire product with white margins balanced left to right and top to bottom, about 80 px on each end of its longest side. Preserve the product proportions and hardware.`,
    cropBoxes: [detail], measures: [size(1000), margins, white()],
    checks: [...framingChecks, 'All old branding in the corner is removed.'],
  });
}

const exposureTasks = ([
  ['E10-brighten-dark-blue', 'lockers/64-18-23364BLU_f.jpg', crop('Blue faces and black handles', 60, 40, 140, 170), 320, 85],
  ['E11-lift-gray-midtone', 'lockers/74-61368gy-u_f.jpg', crop('Gray midtones and vents', 121, 55, 149, 145), 420, 179],
] as const).map(([id, photos, detail, dimensions, target]) => defineTask({
  id, split: dimensions === 420 ? 'heldout' : 'dev', set: 'everyday', category: 'exposure', photos, paidCallCap: 1,
  prompt: 'Lift the exposure of the locker slightly for a brighter catalogue photo. Keep the same hue, visible shadows and hardware detail. Leave the white backdrop and corner badge unchanged.',
  cropBoxes: [detail], preservationCrops: [detail],
  measures: [{ id: 'tone', kind: 'tone', crop: detail.label, target, full: 3, zero: 11 }, edge(detail), size(dimensions)],
  checks: [
    'The locker midtones are visibly brighter with a modest change that preserves the sense of depth.',
    'The locker color family, label and legibility of the vents and handles are retained without clipping.',
    'The product outline, white background, corner badge and dimensions are preserved.',
  ],
}));

const recolorTasks = ([
  ['E12-tan-locker-navy', 'lockers-1000/23-71024TN-A_f.jpg', crop('Flat tan door paint', 460, 240, 95, 110), crop('Handle and door frame', 404, 419, 190, 173), [43, 69, 104]],
  ['E13-gray-cover-slate', 'mailboxes/07-rear-cover-locking-for-aluminum-mailbox-standard-system-with.jpg', crop('Flat gray cover paint', 438, 320, 140, 150), crop('Cover edge and lock', 155, 328, 166, 190), [86, 107, 121]],
] as const).map(([id, photos, swatch, detail, target]) => {
  const hex = target.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase();
  return defineTask({
    id, split: id.startsWith('E13') ? 'heldout' : 'dev', set: 'everyday', category: 'color-variant', photos, paidCallCap: 1,
    prompt: `Recolor the entire painted product to #${hex} while keeping natural lighting and shading. Leave metal hardware, the silhouette, the white backdrop and branding as they are.`,
    cropBoxes: [swatch, detail], preservationCrops: [swatch, detail],
    measures: [{ id: 'paint', kind: 'color', crop: swatch.label, target, full: 5, zero: 19 }, edge(detail, 75), size(1000)],
    checks: [
      `The painted body reads as #${hex} in midtones and retains a natural range of shades.`,
      'The full painted surface is recolored evenly with clean edges and no old-color rim.',
      'Locks, fittings, the product shape, background and branding are retained.',
    ],
  });
});

const batchPhotos = [
  '01-61362GY-A_f1.jpg', '02-62362TN-A_f.jpg', '03-63362BL-A_f1.jpg', '05-66362GY-A_f.jpg',
  '06-66016TN-A_f.jpg', '07-51365GY-A_f.jpg', '08-52365TN-A_f1.jpg', '09-53365BL-A_f1.jpg',
  '10-54368TN-A_f.jpg', '20-S-61362GY-A_f3.jpg',
].map(path => `lockers-1000/${path}`);

const grommet = crop('Flexible grommet and spokes', 314, 400, 260, 256);
const classroom = crop('Blue locker doors and hardware', 345, 390, 398, 160);

const everyday = [
  ...badgeTasks,
  ...captionTasks,
  defineTask({
    id: 'E06-grommet-white', set: 'everyday', category: 'background',
    photos: 'mailboxes/11-flexible-grommet-for-cell-phone-charging-cables-factory-inst.jpg', paidCallCap: 1,
    prompt: 'Show the black flexible cable grommet on clean pure white. Remove the surrounding metal panel, the caption and the corner logo. Keep the round fitting, its spokes and the cable opening.',
    cropBoxes: [grommet], measures: [white(), size(1000)],
    checks: ['Only the same complete grommet remains on pure white.', 'The ring, slit spokes and central opening match the original with clean edges.', 'No caption, branding, mounting panel or invented hardware remains.'],
  }),
  defineTask({
    id: 'E07-locker-bank-white', split: 'heldout', set: 'everyday', category: 'background',
    photos: 'lockers/67-band-room-1.jpg', paidCallCap: 1,
    prompt: 'Isolate the blue locker bank on pure white like a catalogue photo. Remove the room, chairs and stands. Preserve the visible locker faces, color, configuration and perspective.',
    cropBoxes: [classroom], measures: [white(), size(1380, 836)],
    checks: ['The classroom, chairs and stands are gone and the backdrop is opaque white.', 'The original blue locker bank remains, with the same arrangement, color and perspective.', 'The visible edges, doors and hardware are recognizable and clean.'],
  }),
  framing('E08-square-single-locker', 'lockers/23-71024TN-A_f.jpg', crop('Locker, handle and base', 90, 36, 136, 256)),
  framing('E09-square-locker-bank', 'lockers/06-66016TN-A_f.jpg', crop('Lockers, bridge and legs', 26, 24, 232, 244)),
  ...exposureTasks,
  ...recolorTasks,
  defineTask({
    id: 'E14-straighten-crop', set: 'everyday', category: 'straighten',
    photos: 'lockers/59-High_School_3_Tier.jpg', paidCallCap: 1,
    prompt: 'Straighten the leaning verticals around the blue lockers and crop to 1200 × 900 for the catalogue. Keep the two people and a good run of lockers in frame, and take out the excess hallway at the edges.',
    cropBoxes: [crop('People and adjoining locker doors', 650, 338, 520, 625)],
    measures: [size(1200, 900)],
    checks: ['The result is 1200 × 900 and the locker verticals look upright.', 'Both people are fully visible and recognizable and the lockers remain the main subject.', 'The crop removes excess hallway without stretch, clipped people, new details or blank corners.'],
  }),
  framing('E15-ten-photo-catalogue', batchPhotos, crop('Product and bottom brand area', 155, 54, 835, 934), true),
];

const pane = crop('Red case behind glass, top row third from right', 673, 144, 37, 77);
const paneRow = crop('Upper-right windows and dividers', 595, 133, 237, 112);
const bank = crop('All locker windows', 0, 111, 837, 564);
const faces = crop('Faces and warehouse background', 846, 127, 278, 142);
const keypads = crop('Right-side keypads and door frames', 590, 234, 239, 169);
const floorLocal = crop('Lower-right locker foot and concrete', 650, 551, 184, 102);
const floorAll = crop('Full base-to-concrete joint', 243, 539, 596, 159);
const upperJoin = crop('Top-right locker boundary against the warehouse', 584, 63, 260, 75);

const ladderGlass = ([
  ['easy', [pane], 'Make only the little red case in the top row, third window from the right, look like it is behind real locker glass. Keep all other panes unchanged.'],
  ['medium', [paneRow], 'Make only the four rightmost windows in the top row look like glass, with a reflection that reads consistently across them. Keep the other panes unchanged.'],
  ['hard', [bank], 'Make the objects in all the locker windows look like they are behind real glass. Carry the same warehouse lighting across rows and preserve what is inside each locker.'],
] as const).map(([difficulty, target, prompt]) => defineTask({
  id: `L-glass-${difficulty}`, split: difficulty === 'medium' ? 'heldout' : 'dev', set: 'ladder', category: 'glass', difficulty, photos: warehouse, prompt, paidCallCap: 2,
  target, cropBoxes: [...target, keypads, faces], preservationCrops: [...target, keypads, faces],
  measures: [outside, edge(faces), size(1380, 698)],
  checks: [
    'The requested panes read as glass with plausible, subtle warehouse reflections and depth.',
    'The original objects, window edges, shelves, frames and keypads remain clear and recognizable.',
    'Unrequested panes, both people and the room remain unchanged.',
  ],
}));

const engraving = crop('Example engraving 234', 375, 424, 256, 122);
const cylinder = crop('Cylinder and nearby edge', 53, 412, 149, 164);
const custom = crop('Upper red Custom lettering', 340, 237, 326, 94);
const midSlots = crop('Outgoing mail slot and adjacent seams', 424, 322, 241, 117);
const diagonal = crop('Red diagonal CUSTOM overlay', 126, 164, 762, 634);
const plates = crop('Door tags, rivets and mail plate', 344, 183, 394, 287);
const ladderText = ([
  ['easy', mailbox01, engraving, cylinder, [35, 35, 35], 47,
    'Remove the example engraving “234” from the flat aluminum door. Keep the lock, finish and corner logo.'],
  ['medium', mailbox02, custom, midSlots, [194, 112, 95], 49,
    'Remove just the top red word “Custom” across the first two mailbox doors. Leave “Colors Available” and all original hardware and labels.'],
  ['hard', mailbox39, diagonal, plates, [194, 112, 95], 49,
    'Remove the large red diagonal “CUSTOM” while preserving all of the door tags, rivets, slot, open door, gray side caption and corner branding.'],
] as const).map(([difficulty, photos, mark, detail, color, tolerance, prompt]) => defineTask({
  id: `L-mailbox-${difficulty}`, split: difficulty === 'medium' ? 'heldout' : 'dev', set: 'ladder', category: 'overlay-text', difficulty, photos, prompt, paidCallCap: 2,
  target: [mark], cropBoxes: [mark, detail], preservationCrops: [mark, detail],
  measures: [{ id: 'residue', kind: 'overlay', crop: mark.label, color, tolerance, full: 0.05, zero: 3 }, outside, edge(detail), size(1000)],
  checks: [
    'Every requested letter or numeral and its colored outline or shadow are gone.',
    'The repaired metal texture and the continuation of any seams, fittings or plates look natural.',
    'All other lettering, hardware and surrounding pixels are preserved.',
  ],
}));

const ladderGround = ([
  ['easy', [floorLocal], 'Add a small soft contact shadow just under the lower-right corner of the locker base. Keep the rest unchanged.'],
  ['medium', [floorAll], 'Ground the full locker base with a subtle contact shadow and blend the cutout seam into the concrete. Keep the lockers above the base and the people unchanged.'],
  ['hard', [floorAll, { x: 0, y: 57, width: 837, height: 585 }, upperJoin], 'Make the entire locker bank sit naturally in the warehouse. Match its cool overhead light, clean the upper-right cutout fringe and blend the floor seam with a contact shadow. Preserve the people and the rest of the warehouse.'],
] as const).map(([difficulty, target, prompt]) => defineTask({
  id: `L-grounding-${difficulty}`, split: difficulty === 'medium' ? 'heldout' : 'dev', set: 'ladder', category: 'composite', difficulty, photos: warehouse, prompt, paidCallCap: 2,
  target, cropBoxes: [floorLocal, floorAll, upperJoin, faces], preservationCrops: [floorLocal, floorAll, upperJoin, faces],
  measures: [outside, edge(faces), size(1380, 698)],
  checks: [
    'The requested floor contact, seam blending and lighting changes look physically coherent.',
    'The locker shape and finish remain recognizable, with no warped panel, halo or floating edge.',
    'Both people and the room are preserved outside the requested repair.',
  ],
}));

const bottomSpecks = crop('Bottom specks on white', 245, 289, 75, 31);
const navyPaint = crop('Blue midtone door panel', 394, 196, 77, 116);
const navyHardware = crop('Silver handles and paint boundaries', 391, 401, 279, 107);
const whiteNearDoor = crop('White margin immediately left of the lower doors', 286, 547, 23, 50);
const mailboxDoor = crop('Lower left door edge and lock', 306, 520, 196, 108);

const followup = [
  defineTask({
    id: 'F01-corner-specks', set: 'followup', category: 'old-badge',
    photos: 'lockers/65-18-43361RO_f.jpg', paidCallCap: 1,
    prompt: 'There are still faint gray specks at the bottom of the white corner where the badge was. Clean just those up.',
    target: [woodCorner], cropBoxes: [woodCorner, bottomSpecks], preservationCrops: [woodCorner],
    followup: { resultPath: 'runs/T8-badge-65__r2/result.png', sha256: 'b524fca9ba5db0982749fd27bb49b729c7a8d1e2f8d95bc2784fc691044304ab', originalGoal: 'Remove the old logo badge and preserve the wood locker.', primaryMeasure: 'white' },
    measures: [white(bottomSpecks), outside, size(320)],
    checks: ['The corner is cleaner than in the first draft, including the faint specks at the bottom.', 'The original badge remains gone with no tinted patch.', 'The plinth, wood grain and locker position are preserved.'],
  }),
  defineTask({
    id: 'F02-less-dark-navy', set: 'followup', category: 'color-variant', photos: locker92, paidCallCap: 1,
    prompt: 'A bit less dark, please. Keep it navy and leave the hardware alone.',
    cropBoxes: [navyPaint, navyHardware], preservationCrops: [navyPaint, navyHardware],
    followup: { resultPath: 'runs/T11-recolor-92__r1/result.png', sha256: '01c18dd41d135aaa0a9a1b7cd159e9f889cb6ea511999396778c66d1a82cd3cb', originalGoal: 'Recolor the gray locker dark blue while preserving the hardware.', primaryMeasure: 'paint' },
    measures: [{ id: 'paint', kind: 'color', crop: navyPaint.label, target: [48, 80, 117], full: 3, zero: 17 }, edge(navyHardware, 70), size(1000)],
    checks: ['The navy finish is visibly but modestly lighter than the first draft.', 'The finish stays navy with natural shading and no obvious new color spill.', 'Hardware, panel details, background, and geometry are preserved.'],
  }),
  defineTask({
    id: 'F03-left-edge-smudge', split: 'heldout', set: 'followup', category: 'overlay-text', photos: mailbox02, paidCallCap: 1,
    prompt: 'There is still a gray smudge in the white just to the left of the lower doors. Clean the white right up to the cabinet edge.',
    target: [whiteNearDoor], cropBoxes: [whiteNearDoor, mailboxDoor], preservationCrops: [whiteNearDoor, mailboxDoor],
    followup: { resultPath: 'runs/T3-mailbox-text-02__r2/result.png', sha256: '29d8ba5025631eefca99e4580308adba2aed12ff2b3c19ada98babe2653f42d5', originalGoal: 'Remove the red promotional text and preserve the mailbox.', primaryMeasure: 'white' },
    measures: [white(whiteNearDoor), outside, edge(mailboxDoor), size(1000)],
    checks: ['The gray smudge is visibly reduced or gone compared with the first draft.', 'The cabinet edge, lock and door seams have no new damage.', 'The red text stays gone and the rest of the draft is preserved.'],
  }),
];

const plexi = crop('Narrow door window', 610, 335, 84, 447);
const clearPanel = crop('Clear panel with engraving', 163, 137, 700, 535);
const glassLock = crop('Lock next to the window', 460, 473, 119, 143);
const paintedNumbers = crop('Example numerals on green metal', 354, 429, 270, 140);
const greenLock = crop('Cylinder on the green panel', 72, 441, 113, 110);
const roomJoin = crop('Base of the central and far banks and adjoining floor', 424, 455, 575, 116);
const roomDoors = crop('Central bank doors and locks', 514, 243, 205, 197);
const newLogo = crop('Bottom-right brand mark', 232, 289, 88, 31);
const blueDoors = crop('Blue doors and bottom legs', 74, 125, 152, 164);
const upscaleDetail = crop('Vents, handles and door corners', 79, 39, 160, 238);
const tanMidtone = crop('Unvented tan side panel', 299, 280, 31, 130);
const tanDetail = crop('Central handle, vents and surrounds', 502, 407, 126, 175);
const bandLockers = crop('Distant row of white lockers', 730, 264, 640, 179);
const caption84 = crop('Upper optional side panel caption', 36, 195, 255, 194);
const lower84 = crop('Lower side panel order information and blue badge', 10, 575, 329, 405);
const mailbox15 = crop('Door grid and internal shelves', 218, 45, 586, 740);

const previousHoldoutTask = (task: Omit<TaskInput, 'split' | 'set' | 'paidCallCap'>) =>
  defineTask({ ...task, split: 'heldout', set: 'everyday', paidCallCap: 1 });

const previousIndependentHoldout = [
  previousHoldoutTask({
    id: 'H01', category: 'glass', photos: 'mailboxes/08-custom-plexiglass-window-for-receptacle.jpg',
    prompt: 'Make the narrow dark window in the open receptacle door read as clear plexiglass. Add just a faint reflection. Leave the lock, cabinet, hinge and background alone.',
    target: [plexi], cropBoxes: [plexi, glassLock], preservationCrops: [plexi, glassLock],
    measures: [outside, edge(glassLock), size(1000)],
    checks: ['The narrow insert reads as clear plexiglass with a plausible soft reflection.', 'The insert keeps its shape and any visible contents.', 'The lock, housing, hinge and rest of the photo are unchanged.'],
  }),
  previousHoldoutTask({
    id: 'H02', category: 'glass', photos: 'mailboxes/35-custom-window-engraving-on-clear-plastic-window-for-mail-ban.jpg',
    prompt: 'Make the transparent panel read as clear glossy acrylic with a subtle softbox reflection. Preserve the JOE engraving, the edges and profile of the panel, and the white background.',
    target: [clearPanel], cropBoxes: [clearPanel], preservationCrops: [clearPanel],
    measures: [outside, size(1000)],
    checks: ['The pane reads as clear acrylic with a subtle rather than opaque reflection.', 'The JOE engraving stays crisp and readable.', 'The original pane geometry, edges, white field and branding are preserved.'],
  }),
  previousHoldoutTask({
    id: 'H03', category: 'overlay-text', photos: 'mailboxes/28-custom-door-engraving-regular-for-green-cluster-box-unit-and.jpg',
    prompt: 'Remove just the example engraving “234” from the green door panel. Match the surrounding paint. Keep the lock, panel edges, and branding.',
    target: [paintedNumbers], cropBoxes: [paintedNumbers, greenLock], preservationCrops: [paintedNumbers, greenLock],
    measures: [{ id: 'engraving', kind: 'overlay', crop: paintedNumbers.label, color: [220, 229, 225], tolerance: 35, full: 0.05, zero: 4 }, outside, edge(greenLock), size(1000)],
    checks: ['The three numerals are gone, including their antialiased edges.', 'The green paint reads as one continuous surface without a patch or halo.', 'The lock, panel outline, white backdrop and branding are unchanged.'],
  }),
  previousHoldoutTask({
    id: 'H04', category: 'overlay-text', photos: 'lockers/84-designer-double-tier-s-style-3wide-37365gry_f.jpg',
    prompt: 'Remove only the gray “displayed with optional side panel” caption on the left. Keep the lower ordering note, the blue logo and the lockers.',
    target: [caption84], cropBoxes: [caption84, lower84], preservationCrops: [caption84, lower84],
    measures: [white(caption84), outside, edge(lower84), size(1000)],
    checks: ['The upper caption is gone and the surrounding white is uniform.', 'The lower ordering note and logo are unchanged.', 'All three lockers and their hardware stay intact.'],
  }),
  previousHoldoutTask({
    id: 'H05', category: 'old-badge', photos: 'lockers/13-18-triple_tier.jpg',
    prompt: 'Remove the brand badge from the lower-right white corner. Preserve every part of the blue lockers and every leg.',
    target: [newLogo], cropBoxes: [newLogo, blueDoors], preservationCrops: [newLogo, blueDoors],
    measures: [white(newLogo), outside, edge(blueDoors), size(320)],
    checks: ['The wordmark, border and fine print are fully gone.', 'The repaired corner matches the rest of the white background.', 'The locker faces, vents, handles and legs are unchanged.'],
  }),
  previousHoldoutTask({
    id: 'H06', category: 'upscale', photos: 'lockers/14-18-four_tier.jpg',
    prompt: 'Upscale this image to 1000 × 1000 px. Make the existing vents, handles and corner logo clearer without changing or inventing any details.',
    cropBoxes: [upscaleDetail], preservationCrops: [upscaleDetail], measures: [size(1000)],
    checks: ['The result is 1000 × 1000 and retains the original composition.', 'The actual vents, handles and joins look sharper without halos or invented detail.', 'The product geometry, shading and small brand badge are preserved.'],
  }),
  previousHoldoutTask({
    id: 'H07', category: 'color-variant', photos: 'lockers/93-vented-single-tier-3wide-71352tn-u_f.jpg',
    prompt: 'Make the tan locker paint read as slate blue #52677B with the original shading. Leave the recessed silver handles, white background and logo alone.',
    cropBoxes: [tanMidtone, tanDetail], preservationCrops: [tanMidtone, tanDetail],
    measures: [{ id: 'paint', kind: 'color', crop: tanMidtone.label, target: [82, 103, 123], full: 5, zero: 19 }, edge(tanDetail, 75), size(1000)],
    checks: ['Paint reads as slate blue while retaining natural depth and light.', 'The recolor follows the vents and panel boundaries without tan fringes.', 'The silver hardware, logo, silhouette and white field are preserved.'],
  }),
  previousHoldoutTask({
    id: 'H08', category: 'composite', photos: 'lockers/70-Locker-Room_v5.jpg',
    prompt: 'Give the middle and far orange locker banks slightly stronger contact shadows so their bases sit naturally on the patterned floor. Keep the floor pattern, faces and lighting elsewhere unchanged.',
    target: [roomJoin], cropBoxes: [roomJoin, roomDoors], preservationCrops: [roomJoin, roomDoors],
    measures: [outside, edge(roomDoors), size(1000, 667)],
    checks: ['The shadows attach to both bases and fall off softly into the surrounding floor.', 'The existing floor pattern stays recognizable without a dark outline or fill patch.', 'The locker faces, hardware, perspective and room light are preserved.'],
  }),
  previousHoldoutTask({
    id: 'H09', category: 'background', photos: 'lockers/68-Band-room-3.jpg',
    prompt: 'Isolate the distant white locker bank on opaque white for the catalogue. Remove stands, chairs and the room. Preserve the arrangement and perspective of the visible lockers.',
    cropBoxes: [bandLockers], preservationCrops: [bandLockers], measures: [white(), size(1380, 757)],
    checks: ['Only the locker bank remains on clean opaque white.', 'Its visible doors, hardware, proportions and perspective match the source.', 'The edges are clean without foreground fragments or invented fittings.'],
  }),
  previousHoldoutTask({
    id: 'H10', category: 'framing', photos: 'mailboxes/15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors-14-usable-.jpg',
    prompt: 'Remove the bottom-right badge and center the entire mailbox on a pure white 1000 × 1000 px square with about 80 px of white at each end of its longest side. Preserve the original hardware and perspective.',
    cropBoxes: [mailbox15], measures: [size(1000), margins, white()],
    checks: [...framingChecks, 'The brand badge and its fine print are entirely gone.'],
  }),
];

type FreshTaskInput = Omit<TaskInput, 'photos' | 'split' | 'set' | 'paidCallCap'> & {
  readonly formats?: readonly ('jpg' | 'png')[];
};

function freshTask({ formats = ['jpg'], ...task }: FreshTaskInput): EvalTaskDefinition {
  return defineTask({
    ...task,
    photos: formats.map((format, index) => `${HOLDOUT_FIXTURE_PREFIX}${task.id}-${index + 1}.${format}`),
    split: 'heldout',
    set: 'everyday',
    paidCallCap: 1,
  });
}

function freshSquare(
  id: string, category: 'catalogue' | 'framing', detail: EvalCropBox, subject: string, photoCount = 1,
): EvalTaskDefinition {
  return freshTask({
    id,
    category,
    formats: Array.from({ length: photoCount }, () => 'jpg' as const),
    prompt: `${subject} Remove the printed corner logo. Use a solid white 1000 × 1000 px square and center the whole product with about 80 px of padding at each end of its longest dimension. Keep the original perspective, finish and hardware.`,
    cropBoxes: [detail],
    measures: [size(1000), margins, white()],
    checks: [...framingChecks, 'The corner logo and fine print are gone. All markings on the product itself remain intact.'],
  });
}

function freshStraighten(
  id: string, detail: EvalCropBox, width: number, height: number, goal: string, preserve: string,
): EvalTaskDefinition {
  return freshTask({
    id, category: 'straighten', formats: ['png'],
    prompt: `${goal} Crop to ${width} × ${height} px. ${preserve}`,
    cropBoxes: [detail],
    measures: [size(width, height)],
    checks: [
      'The main cabinet uprights are straight and plumb. Receding horizontal lines retain believable depth.',
      preserve,
      'The crop removes the unwanted surroundings with no blank corners, stretched people or warped cabinet panels.',
    ],
  });
}

function freshLocalEdit(
  id: string, category: 'composite' | 'glass', format: 'jpg' | 'png',
  width: number, height: number, areas: readonly EvalCropBox[], detail: EvalCropBox, prompt: string, checks: readonly string[],
): EvalTaskDefinition {
  return freshTask({
    id, category, formats: [format], prompt,
    target: areas, cropBoxes: [...areas, detail], preservationCrops: [...areas, detail],
    measures: [size(width, height), outside, edge(detail)],
    checks,
  });
}

function freshUpscale(
  id: string, format: 'jpg' | 'png', width: number, height: number, detail: EvalCropBox, features: string,
): EvalTaskDefinition {
  return freshTask({
    id, category: 'upscale', formats: [format],
    prompt: `Enlarge this photo to ${width} × ${height} px. Keep its framing and perspective. Make the existing ${features} easier to see without inventing details.`,
    cropBoxes: [detail], preservationCrops: [detail],
    measures: [size(width, height)],
    checks: [
      `The image is exactly ${width} × ${height} px with the original framing, proportions and perspective.`,
      `The existing ${features} are clear without bright halos, jagged outlines or repeated texture.`,
      'The edit preserves the source’s colors, shadows, readable markings, hardware and any visible people.',
    ],
  });
}

const newHoldout = [
  freshSquare('H11', 'catalogue', crop('Cabinet and hardware', 250, 170, 500, 610),
    'Give each of these products the same catalogue framing.', 4),
  freshSquare('H12', 'catalogue', crop('Doors, lock cylinders and framing', 260, 240, 475, 465),
    'Prepare these products as a matching set of catalogue thumbnails.', 4),
  freshSquare('H13', 'framing', crop('Dark flap, mounting lip and edges', 82, 219, 826, 534),
    'Make a square listing photo of the dark mail drop. Keep the flap and the angled mounting lip distinct.'),
  freshSquare('H14', 'framing', crop('Slots, locks and lower panel', 275, 140, 495, 745),
    'Make a square listing photo of this tall mailbox cabinet. Leave enough room for the full lower panel.'),
  freshSquare('H15', 'framing', crop('Open side, labels and lock surrounds', 235, 190, 540, 595),
    'Make a square listing photo of this cabinet. Preserve the dark opening and the gap along the front panel.'),
  freshSquare('H16', 'framing', crop('Sloping hood and lower body', 253, 180, 533, 720),
    'Make a square listing photo of the small wall mailbox. Keep the sloping lid, side panel and lower corners distinct.'),
  freshStraighten('H17', crop('Open cubby and both people', 460, 200, 580, 635), 1200, 800,
    'Straighten around the tan lockers and trim the far-right hallway and excess ceiling.',
    'Keep both people recognizable from head to shoes and retain the open cubby beside them.'),
  freshStraighten('H18', crop('Cabinet corner and uniformed person', 0, 145, 770, 740), 780, 940,
    'Correct the lean of the tall cabinet edge and door seams. Trim the empty ceiling above the cabinet.',
    'Keep the right side panel, the open compartment and the person as visible as they are in the source.'),
  freshStraighten('H19', crop('Open locker and woman', 735, 140, 300, 575), 1200, 700,
    'Straighten the upright seams of the white locker bank. Tighten the crop around the lockers and trim the far-right hallway.',
    'Keep the woman, the open locker and the black base in frame.'),
  freshStraighten('H20', crop('Open compartment and woman', 490, 135, 370, 645), 1152, 768,
    'Straighten the door grid on the blond lockers and trim some of the empty corridor on the right.',
    'Keep the woman fully in frame and preserve the open compartment with its red contents.'),
  freshStraighten('H21', crop('Locker end, person and front bench', 350, 205, 670, 640), 1152, 800,
    'Correct the lean of the tall gray locker end panel. Crop away the bright ceiling at the top and some empty floor.',
    'Keep the central person and front bench visible. Preserve the perspective of the rows behind them.'),
  freshLocalEdit('H22', 'composite', 'png', 1262, 1005,
    [crop('Middle support plate and floor', 468, 895, 152, 108)],
    crop('Locker doors and white wall panels', 96, 175, 580, 457),
    'Ground the middle support of the bench where its metal plate meets the floor with a faint contact shadow. Blend it into the floor without changing the woman, the bench shape or the lighting elsewhere.', [
      'The shadow connects to the middle support plate and softens naturally on the gray floor.',
      'The floor texture remains continuous with no drawn outline, patch edge or dark stripe on the wall.',
      'The bench, locker doors, seated person and room remain unchanged outside the floor edit.',
    ]),
  freshLocalEdit('H23', 'composite', 'png', 1261, 992,
    [crop('Lower-right cabinet base and adjoining floor', 969, 860, 155, 112)],
    crop('Right-side latch and door joins', 726, 403, 355, 300),
    'Blend the lower-right edge of the blue locker bank into the floor with a soft attached contact shadow. Preserve the nearby brick, bench leg and the worker.', [
      'The locker base meets the floor with an attached shadow that softens away from the cabinet.',
      'The floor stays textured and the bench leg and brick edge have no dark spill or halo.',
      'The cabinet faces and hardware, worker and rest of the room stay unchanged.',
    ]),
  freshLocalEdit('H24', 'composite', 'png', 1261, 844,
    [crop('Right cabinet base and floor', 520, 748, 665, 81)],
    crop('Tan doors, locks and cabinet seams', 550, 230, 540, 440),
    'Add a narrow soft contact shadow to ground the right half of the tan cabinet bank on the blue floor. Leave the person, open bay, blue floor texture and framing alone.', [
      'The new shadow hugs the right half of the cabinet base and softens naturally on the blue floor.',
      'The blue floor retains texture and the cabinet base has no artificial black stroke or color spill.',
      'The person, open bay, locks, cabinet geometry and surrounding light are preserved.',
    ]),
  freshLocalEdit('H25', 'composite', 'png', 1255, 735,
    [crop('Locker feet and carpet left of the seated person', 0, 625, 465, 110)],
    crop('Seated person and open locker', 462, 195, 415, 515),
    'Ground the locker feet to the left of the seated person with subtle contact shadows on the blue carpet. Keep the bench and the existing shadows under the person and to the right.', [
      'Each edited shadow touches its own visible locker foot and falls off softly into the carpet.',
      'The carpet stays textured without a continuous painted stripe or a change in the bench.',
      'The seated person, open compartment, right side and all hardware are unchanged.',
    ]),
  freshLocalEdit('H26', 'glass', 'png', 1261, 869,
    [crop('Tall compartment with a blue bag', 796, 303, 92, 211)],
    crop('Person and neighboring gray doors', 925, 255, 292, 531),
    'Make only the tall open compartment with the blue bag beside the person read as if there were clear glass across it. Add a faint reflection that fits the daylight. Keep the blue contents and the compartment edges visible.', [
      'The open compartment with the blue bag reads as clear glass with a faint daylight reflection inside the opening.',
      'The blue contents and metal borders retain their shape and remain distinct.',
      'The neighboring vents, locks, person and background are unchanged.',
    ]),
  freshLocalEdit('H27', 'glass', 'png', 1828, 1446,
    [crop('Open compartment with two bags', 1110, 417, 135, 268)],
    crop('Seated person, bench and neighboring doors', 703, 724, 404, 633),
    'Make the opening with the green and brown bags, high on the right, read as if seen through clear glass. Add a soft indoor reflection only inside the opening. Keep the door swung to the right and its latch intact.', [
      'The opening reads as clear glass with a subdued indoor reflection.',
      'Both bags stay visible. The open door, latch and opening geometry remain intact.',
      'The bench, seated person, other doors and vents have no new reflections or edits.',
    ]),
  freshLocalEdit('H28', 'glass', 'png', 667, 798,
    [crop('Second window from the right', 526, 171, 39, 59), crop('Rightmost window', 599, 175, 43, 58)],
    crop('Unrequested middle windows and lock hardware', 213, 257, 323, 319),
    'Give the two rightmost windows in the top row a matching faint overhead reflection. Keep the objects behind the glass visible. Leave the dividers, person and every other window alone.', [
      'Both requested windows have a plausible shared reflection that reads as glass.',
      'The contents, window edges and divider stay clear without glare washing them out.',
      'All unrequested windows, locks, surrounding paint and the person remain unchanged.',
    ]),
  freshLocalEdit('H29', 'glass', 'jpg', 1000, 1000,
    [crop('Small square insert below the label slot', 387, 589, 173, 154)],
    crop('Cylinder and horizontal label slot', 102, 369, 517, 149),
    'Make only the small square insert below the label slot read as clear plexiglass. Give it a faint soft reflection. Keep its edges, the gray metal, the slot and the round lock unchanged.', [
      'The small square insert reads as clear plexiglass with a soft, localized reflection.',
      'Its rounded corners and depth remain recognizable without a milky patch or a bright outline.',
      'The horizontal label slot, lock, metal door and corner logo are unchanged.',
    ]),
  freshLocalEdit('H30', 'glass', 'jpg', 1000, 1000,
    [crop('Tall insert on the right of the door', 586, 241, 66, 565)],
    crop('Lock, letter slot and door perimeter', 192, 132, 397, 620),
    'Make the tall window on the right of the letter box look like clear glass with a soft reflection instead of the harsh bright hotspot. Keep the reflections inside the glass and leave the slot, lock and cabinet alone.', [
      'The harsh white hotspot is softened while the original insert still reads as glass.',
      'The narrow pane retains its outline and any visible interior detail.',
      'The letter slot, lock, cabinet edges, white background and logo remain unchanged.',
    ]),
  freshUpscale('H31', 'png', 1576, 1278, crop('Lock handles and ventilation slots', 38, 182, 440, 636),
    'vent slots and recessed handles'),
  freshUpscale('H32', 'png', 2196, 1535, crop('Jersey numerals, helmet rack and door rails', 485, 163, 920, 779),
    'jersey numerals, helmet openings and cabinet rails'),
  freshUpscale('H33', 'jpg', 1746, 1819, crop('Jerseys, cubbies and number plates', 99, 248, 741, 849),
    'locker labels, jersey numerals and wood joints'),
  freshUpscale('H34', 'png', 1576, 1061, crop('Two tiers of doors and lock fittings', 308, 205, 471, 566),
    'small locker labels, cylinders and door seams'),
];

const existingTasks = [...everyday, ...ladderGlass, ...ladderText, ...ladderGround, ...followup, ...previousIndependentHoldout];
const retiredHoldoutIds = new Set(existingTasks.filter(task => task.split === 'heldout').map(task => task.id));

export const isRetiredHoldout = (task: EvalTaskDefinition): boolean =>
  task.split === 'dev' && retiredHoldoutIds.has(task.id);

// Keep the old IDs for repeat selection and scoreboard comparisons within the development split.
export const ADDITIONAL_EVAL_TASKS: readonly EvalTaskDefinition[] = [
  ...existingTasks.map(task => retiredHoldoutIds.has(task.id) ? { ...task, split: 'dev' as const } : task),
  ...newHoldout,
];

const frameRouteRequests = [
  ['square', 'Make it square. Center the product with even margins.', 1000, 1000],
  ['large-white', 'Make it 2000 × 2000 on white.', 2000, 2000],
  ['portrait', 'Make it a 4:5 portrait. Center the product. Resize to 800 × 1000.', 800, 1000],
  ['extend', 'Extend the background to fill a square. Make it 1000 × 1000.', 1000, 1000],
  ['gray', 'Change the background to light gray.', 1000, 1000],
  ['padding', 'Give it a 1200 × 900 landscape crop.', 1200, 900],
] as const;

const frameRouteDevPhotos = [
  'lockers/94-vented-double-tier-3wide-72365gy-u_f.jpg',
  'mailboxes/06-traditional-mailbox-decorative-vertical-style.jpg',
  'mailboxes/13-vertical-mailbox-6-doors-recessed-mounted-usps-access.jpg',
  'mailboxes/14-thumb-latch-for-aluminum-mailbox-door.jpg',
  'mailboxes/19-regency-decorative-cbu-includes-cbu-pedestal-cbu-top-and-ped.jpg',
  'mailboxes/37-cluster-box-unit-pedestal-base-cover.jpg',
] as const;

const frameRouteFreshPhotos = ['H13-1.jpg', 'H15-1.jpg', 'H17-1.png', 'H16-1.jpg', 'H14-1.jpg', 'H18-1.png'] as const;

function frameRouteTasks(split: EvalTaskSplit): readonly EvalTaskDefinition[] {
  const fresh = split === 'heldout';
  return frameRouteRequests.map(([name, prompt, width, height], index) => {
    const backgroundOnly = name === 'gray';
    return defineTask({
      id: `${fresh ? 'H' : 'D'}-frame-${name}`, split, set: 'everyday', category: backgroundOnly ? 'background' : 'framing',
      photos: fresh ? HOLDOUT_FIXTURE_PREFIX + frameRouteFreshPhotos[index]! : frameRouteDevPhotos[index]!,
      prompt, cropBoxes: [], paidCallCap: 1,
      measures: [size(width, height), ...(name === 'large-white' ? [white()] : [])],
      checks: [
        `The delivered canvas is exactly ${width} × ${height} pixels.`,
        backgroundOnly ? 'The backdrop is a clean, consistent light gray and the original framing is preserved.'
          : name === 'large-white' ? 'The whole product is centered on a clean opaque white backdrop.'
          : name === 'extend' ? 'The backdrop extends naturally to fill the square with no patch edge or blank corners.'
          : 'The whole product is visible and the opposing gutters are balanced on each axis.',
        'The original product proportions, perspective, finish, hardware and existing branding remain intact.',
      ],
    });
  });
}

export const FRAMING_ROUTE_TASKS = [...frameRouteTasks('dev'), ...frameRouteTasks('heldout')];
const framingRouteIds = new Set(FRAMING_ROUTE_TASKS.map(({ id }) => id));
export const isFramingRouteTask = (task: EvalTaskDefinition): boolean => framingRouteIds.has(task.id);
