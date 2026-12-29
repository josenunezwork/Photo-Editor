import { countNoun, countText } from '@/lib/shell/copyFormat';

/** The look the project page proposes on its own, in the panel under the status band. */
export const CATALOGUE_LOOK_PROPOSAL_COPY = {
  region: 'Suggested look',
  title: 'Suggested look',
  /**
   * The one primary: save the look and start it on the photos it covers. `count` is those photos and `total` every
   * photo it could cover; "All" is said only when nothing is left out, so the button never promises more than it runs.
   */
  applyTo: (count: number, total: number) => count === total ? `Use This Look on All ${count}` : `Use This Look on ${count}`,
  /** Opens Ask beside the grid with the look attached: the one place to type a change. It ends the Adjust row, or sits in the quiet row when no Adjust can open. */
  describeChangeInAsk: 'Describe a Change in Ask',
  /** Runs on-device Make Shop-Ready across the project without waiting for the optional look-model download. */
  makeShopReady: 'Make Shop-Ready',
  /** Under the primary, in small type: using the look only makes drafts; a photo changes when its draft is kept. */
  untilKept: 'Makes drafts first. Your photos change only when you press Keep on the results.',
  /** Opens the one-click changes and the exact numbers as a second row under the strip. */
  adjust: 'Adjust',
  notNow: 'Not Now',
  /** One plain line for the look: background, size, margin, then anything not left at its default. */
  summary: (parts: readonly string[]) => parts.join(' · '),
  background: (name: string) => `${name} background`,
  size: (width: number, height: number) => `${width} × ${height} px`,
  /** The look keeps the photos' own size: the person reads it as "no resizing", not as a big number. */
  originalSize: (width: number, height: number) => `Original size (${width} × ${height} px)`,
  margin: (percent: number) => `${percent}% margin`,
  /** The plain-words line names the colour, the shape and the framing in a word each; exact values sit in the Adjust row. */
  plainSquare: 'Square',
  plainPortrait: 'Portrait',
  plainLandscape: 'Landscape',
  /** `margin` is the share of each side left empty, so 0.075 leaves the product about 85% of the frame. */
  plainFill: (margin: number) => margin <= 0.1 ? 'Tight framing' : margin <= 0.2 ? 'Medium framing' : 'Roomy framing',
  /** The After frame while its sample is still being made: empty until the result arrives. */
  afterWorking: (name: string) => `${name} after, being made`,
  /** A sample still waiting its turn: empty and still. */
  afterQueued: (name: string) => `${name} after, waiting`,
  shadowRemoved: 'shadow removed',
  shadowAdded: 'soft shadow',
  logoRemoved: 'corner logos removed',
  /** Shown while the look has the size of the photos it was tried on. A look has one size, and every result gets it. */
  otherSizes: (count: number, width: number, height: number) => count === 1 ? `1 photo is a different size. Its result will be ${width} × ${height} px too.`
    : `${countNoun(count, 'photo')} are a different size. Their results will be ${width} × ${height} px too.`,
  choosingSamples: 'Choosing three sample photos…',
  /** The first look on this device fetches its model once; the size is the download's own total, in decimal MB. */
  downloadingModel: ({ loaded, total }: { readonly loaded: number; readonly total: number }) =>
    `Downloading the look model (${Math.round(total / 1_000_000)} MB, once)… ${Math.min(100, Math.floor((loaded / total) * 100))}%`,
  trying: (done: number, total: number) => `Trying the look on sample ${Math.min(done + 1, total)} of ${total}…`,
  replacing: (from: string, to: string) => `${from} did not suit the look, so ${to} is tried instead.`,
  wideningMargin: 'Making room so nothing is enlarged…',
  /** Stays after the automatic sizing fix, so the wider margin is never unexplained. */
  marginWidened: (percent: number) => `Margin ${percent}%, so nothing is enlarged`,
  /** Lets products be enlarged a little so they fill more of the frame; tried on the same samples. */
  fillMore: 'Fill More',
  /** A smaller size chip on which every product fits without enlarging, at the look's first margin. */
  smallerSize: (chip: string) => `Smaller Size: ${chip}`,
  starting: (done: number, total: number) => `Starting · reading ${countText(done)} of ${countNoun(total, 'photo')}…`,
  saving: 'Saving the look…',
  /** Why Undo Change, Fill More, Smaller Size and Keep Logos refuse a press: one line per state that holds them (`canAdjust`). */
  adjustWaitSaving: 'Wait while the look is saved.',
  adjustWaitSamples: 'Wait for the samples to finish.',
  waiting: 'Waiting',
  /** A refused sample: the name keeps one line (ellipsis on the name), the reason gets its own line in full. */
  trialFailed: (name: string, reason: string) => `${name}: ${reason}`,
  /** Stuck because Remove could not confirm a logo on some samples: the way out is to keep logos as they are. */
  keepLogos: 'Keep Logos As They Are',
  keepLogosWhy: 'Some samples have no logo that could be confirmed, so the logo setting stopped them.',
  /**
   * Shown when the automatic tries could not get three passing samples; the look is not hidden, only not offered.
   * `failed` is how many of the samples on show did not pass (0 when none is on show).
   */
  notPassed: (failed: number) => `${failed > 0 ? countNoun(failed, 'sample') : 'The samples'} did not pass with this look.`,
  stuck: (failed: number) => `${CATALOGUE_LOOK_PROPOSAL_COPY.notPassed(failed)} Looks… at the top lets you choose other samples or settings.`,
  /** `found` is how many photos had a product the look could find (fewer than three). */
  found: (found: number) => `Found a product in ${found === 0 ? 'no photos' : `only ${countNoun(found, 'photo')}`}.`,
  tooFew: (found: number) => `${CATALOGUE_LOOK_PROPOSAL_COPY.found(found)} Use Looks… at the top to pick samples.`,
  failed: 'The suggested look could not be prepared. Use Looks… to make one by hand.',
  before: (name: string) => `${name} before`,
  after: (name: string) => `${name} after`,
  /** The After frame's name while a change is tried and it still shows the result made before that change. */
  previousLook: 'Previous look',
  previous: (name: string) => `${name} with the previous look`,
  pairsLabel: 'Sample photos before and after',
  /** One sample's pair opens larger; the name says what it opens and the keyboard reaches it like any button. */
  enlarge: (name: string) => `Larger view: ${name}`,
  /** The larger view steps through the samples; the arrow keys do the same. */
  largePrevious: 'Previous',
  largeNext: 'Next',
  largePosition: (index: number, total: number) => `${index} of ${total}`,
  largeTitle: (name: string) => `${name}, before and after`,
  /** One-click changes to the look; each one tries the same three samples again. */
  chipsLabel: 'Change the look',
  chipBackground: 'Background',
  chipRoom: 'Room around the product',
  lessRoom: 'Less Room',
  moreRoom: 'More Room',
  /** Between Less Room and More Room: the margin as the dialog's slider shows it. */
  roomValue: (percent: number) => `${percent}%`,
  /** A colour picked in the Looks dialog that neither chip offers; the chip shows the colour beside the word. */
  customBackgroundChip: 'Custom',
  customBackgroundLabel: (hex: string) => `Custom ${hex.toUpperCase()}`,
  chipSize: 'Size',
  /** Small captions beside the groups, so a first-time reader knows what each row of chips changes. */
  chipSizeCaption: 'Size',
  chipBackgroundCaption: 'Background',
  chipRoomCaption: 'Room',
  originalSizeChip: 'Original Size',
  squareChip: (edge: number) => `Square ${edge}`,
  portraitChip: (width: number, height: number) => `Portrait ${width} × ${height}`,
  portraitChipShort: 'Portrait',
  softShadow: 'Soft Shadow',
  undoChange: 'Undo Change',
  /** Between a click and its try starting; the previous samples stay on screen, faded back. */
  updating: 'Trying the change on the samples…',
  sampleUpdating: 'Updating…',
  /** A change made with the chips left samples failing: the samples say why, and Undo Change goes back. */
  changeLeftChecks: (count: number) => `This change left ${countNoun(count, 'sample')} needing a check. Undo Change goes back.`,
  nothingToUndo: 'Nothing to undo yet.',
  changeNotTried: 'The change could not be tried on the samples. Undo Change goes back.',
} as const;
