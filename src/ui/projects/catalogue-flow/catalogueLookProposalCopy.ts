import { countNoun } from '@/lib/shell/copyFormat';

/** The look the project page proposes on its own, in the panel under the status band. */
export const CATALOGUE_LOOK_PROPOSAL_COPY = {
  region: 'Suggested look',
  title: 'A look for these photos',
  /** The one primary: save the look and start it on every photo it covers. */
  applyToAll: (count: number) => `Use This Look on All ${count}`,
  change: 'Change…',
  notNow: 'Not Now',
  /** One plain line for the look: background, size, margin, then anything not left at its default. */
  summary: (parts: readonly string[]) => parts.join(' · '),
  background: (name: string) => `${name} background`,
  size: (width: number, height: number) => `${width} × ${height} px`,
  /** The look keeps the photos' own size: the person reads it as "no resizing", not as a big number. */
  originalSize: (width: number, height: number) => `Original size (${width} × ${height} px)`,
  margin: (percent: number) => `${percent}% margin`,
  /** The plain-words line names the shape, not the pixels; the exact size and margin sit under Details. */
  plainSquare: 'Square',
  plainPortrait: 'Portrait',
  plainLandscape: 'Landscape',
  /** Original Size: every photo gets the samples' frame, so the shape is named with where it came from. */
  plainSampleShape: (shape: string) => `${shape} (sample size)`,
  /** `margin` is the share of each side left empty, so 0.075 leaves the product about 85% of the frame. */
  plainFill: (margin: number) => margin <= 0.1 ? 'Product fills most of the frame'
    : margin <= 0.2 ? 'Product with room around it' : 'Product with plenty of room around it',
  details: 'Details',
  /** The After frame while its sample is still being made: the photo shows, dimmed, until the result arrives. */
  afterWorking: (name: string) => `${name} after, being made`,
  /** A sample still waiting its turn: the photo shows, dimmed and still. */
  afterQueued: (name: string) => `${name} after, waiting its turn`,
  shadowRemoved: 'shadow removed',
  shadowAdded: 'soft shadow',
  logoRemoved: 'corner logos removed',
  /** Shown only while the look keeps the photos' own size: photos of another size stay as they are and wait for a check. */
  otherSizes: (count: number) => count === 1 ? '1 photo is a different size. It stays at its own size and waits for your check.'
    : `${countNoun(count, 'photo')} are a different size. They stay at their own size and wait for your check.`,
  choosingSamples: 'Choosing three sample photos…',
  /** The first look on this device fetches its model once; the size is the download's own total, in decimal MB. */
  downloadingModel: ({ loaded, total }: { readonly loaded: number; readonly total: number }) =>
    `Downloading the look model (${Math.round(total / 1_000_000)} MB, once)… ${Math.min(100, Math.floor((loaded / total) * 100))}%`,
  trying: (done: number, total: number) => `Trying the look on sample ${Math.min(done + 1, total)} of ${total}…`,
  replacing: (from: string, to: string) => `${from} did not suit the look, so ${to} is tried instead.`,
  wideningMargin: 'Making room so no product is enlarged…',
  /** Stays after the automatic sizing fix, so the wider margin is never unexplained. */
  marginWidened: (percent: number) => `Margin widened to ${percent}% so no product is enlarged`,
  /** Lets products be enlarged a little so they fill more of the frame; tried on the same samples. */
  fillMore: 'Fill More',
  /** A smaller size chip on which every product fits without enlarging, at the look's first margin. */
  smallerSize: (chip: string) => `Smaller Size: ${chip}`,
  starting: (done: number, total: number) => `Starting · reading ${done} of ${countNoun(total, 'photo')}…`,
  saving: 'Saving the look…',
  waiting: 'Waiting',
  /** A refused sample: the name keeps one line (ellipsis on the name), the reason gets its own line in full. */
  trialFailed: (name: string, reason: string) => `${name}: ${reason}`,
  /** Stuck because Remove could not confirm a logo on some samples: the way out is to keep logos as they are. */
  keepLogos: 'Keep Logos As They Are',
  keepLogosWhy: 'Some samples have no logo that could be confirmed, so the logo setting stopped them.',
  /** Shown when the automatic tries could not get three passing samples; the look is not hidden, only not offered. */
  stuck: 'Three samples did not pass with this look. Change… lets you choose other samples or settings.',
  tooFew: 'Fewer than three photos have a product this look can find. Change… lets you choose samples yourself.',
  failed: 'The suggested look could not be prepared. Use Looks… to make one by hand.',
  before: (name: string) => `${name} before`,
  after: (name: string) => `${name} after`,
  pairsLabel: 'Sample photos before and after',
  /** One sample's pair opens larger; the name says what it opens and the keyboard reaches it like any button. */
  enlarge: (name: string) => `Larger view: ${name}`,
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
  softShadow: 'Soft Shadow',
  undoChange: 'Undo Change',
  /** Between a click and its try starting; the previous samples stay on screen, dimmed. */
  updating: 'Trying the change on the samples…',
  sampleUpdating: 'Updating…',
  /** A change made with the chips left samples failing: the samples say why, and Undo Change goes back. */
  changeLeftChecks: (count: number) => `This change left ${countNoun(count, 'sample')} needing a check. Undo Change goes back.`,
  /** The quiet field under the panel's buttons: type a change, Enter tries it on the same samples. */
  wordsLabel: 'Tell it what to change',
  wordsPlaceholder: 'Tell it what to change…',
  wordsSuggestionsLabel: 'Things you can change',
  nothingToUndo: 'Nothing to undo yet.',
  changeNotTried: 'The change could not be tried on the samples. Undo Change goes back.',
} as const;
