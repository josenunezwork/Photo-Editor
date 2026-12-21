import { GENERAL_IMAGE_AWAY_TITLE_PREFIX } from '@/lib/shell/awayTitlePrefix';
import { generalImageMoney } from './generalImageMoney';

/** A finding as one line: spaces collapsed and the closing full stop dropped, so it reads after "Fix:". */
export function generalImageRepairNote(note: string): string {
  return note.trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '');
}

/** Every elapsed figure on an engine turn reads m:ss ('0:34', '1:05'), as the Ask live line and the pill's clock do. */
function clockText(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}
const NBSP = '\u00a0';

/** The joins between the pill's clock and its estimate; the canvas pill splits on either to show the clock alone behind a draft. */
export const PILL_OF = `${NBSP}of${NBSP}`;
export const PILL_DOT = ' · ';

/** Copy for the result layer shown over the photo. */
export const GENERAL_IMAGE_CANVAS_RESULT_COPY = Object.freeze({
  region: 'Result on your photo',
  draftResolution: 'Draft preview — Keep applies at full size',
  draftPreviewFailed: 'This draft couldn’t be shown on your photo.',
  resultAlt: 'The result, shown over your photo',
  before: 'Before',
  holdBefore: 'Hold to See Before',
  after: 'After',
  compare: 'Compare',
  keep: 'Keep',
  discarded: 'Discarded.',
  kept: 'Kept.',
  keeping: 'Keeping…',
  keepingOnPhoto: 'Applying full-size edit…',
  keepingPercent: (percent: number) => `${String(Math.min(99, Math.max(1, Math.round(percent))))}%`,
  checked: (summary: string) => `Checked: ${summary.trim().replace(/\s+/g, ' ')}`,
  criticNotSatisfied: (reason: string) => `The engine is not satisfied with this result: ${reason.trim().replace(/\s+/g, ' ')}`,
  undo: 'Undo',
  checkFailed: 'This result did not pass its checks. Try again or discard it.',
  checkingKeep: 'Checking whether this draft can be kept…',
  spendingStopped: 'The spending limit could not cover the next step.',
  timeExpired: 'The time limit has been reached.',
  unsupported: 'The engine could not make this change.',
  unsupportedWithoutImageService: 'The engine couldn’t make this with the tools on this device. New lettering, logos and objects need the image service, which is off for this request. To add text yourself, use the Text tool.',
  uncertain: 'Check your photo and History before trying again; the last edit may already be there.',
  resultReady: 'Your edit is ready.',
  localFallback: 'Made locally after the image service failed. Inspect any drawn objects for a convincing photographic appearance.',
  onlyMarkedAreaChanged: 'Only the marked area changed',
  lowerResolutionChangedAreas: 'New areas are lower resolution than your photo.',
  slider: 'Drag to compare before and after',
  /** The correction menu's button, on the photo and in the panel; Try Again stays the rerun after a failure. */
  fixSomething: 'Fix something…',
  discard: 'Discard',
  /** The engine's own fix for what its check doubted, offered on the photo beside Keep. */
  repairOne: (note: string) => `Fix: ${generalImageRepairNote(note)}`,
  repairMany: (count: number) => `Fix ${String(count)} Issues`,
  /** The fix button's accessible name: the visible words, the full note and the fix it runs; several name the first. */
  repairName: (label: string, note: string, count: number) => count > 1
    ? `Fix ${String(count)} Issues, starting with: ${generalImageRepairNote(note)} (${label})`
    : `Fix: ${generalImageRepairNote(note)} (${label})`,
  reasons: 'What should change',
  reasonsMeaning: 'Choose what should change, or write a correction.',
  correction: 'Your correction',
  sendCorrection: 'Try This Correction',
  draftChecking: (number: number) => `Showing draft ${String(number)}. Its check is still running; keep it once the check is done.`,
  draftStillWorking: (number: number) => `Showing draft ${String(number)}. The engine is still improving it.`,
  checkedDraftAvailable: (number: number) => `Draft ${String(number)} passed its check.`,
  showCheckedDraft: (number: number) => `Show Draft ${String(number)}`,
  notFoundInPhoto: (noun: string) => `I couldn’t find “${noun}” in this photo. Mark it with a selection and ask again.`,
  stageTiming: (times: Readonly<{ preparation: number; checking: number; waiting: number }>) => `Planning + editing ${clockText(times.preparation)} · Checking ${clockText(times.checking)}${times.waiting ? ` · Waiting for you ${clockText(times.waiting)}` : ''}`,
  stageTimingMeaning: 'Approximate recorded stages, including local work and waiting. Planning and editing have no separate recorded boundary.',
  groundingPicks: 'Choose the area you meant',
  groundingPick: (pick: number, label: string) => `Area ${String(pick)} · ${label}`,
  progressRegion: 'Work in progress on your photo',
  // One stage vocabulary on the photo and in the panel: Reading, Planning, Drafting, Checking, Refining.
  step: Object.freeze({ planning: 'Planning', editing: 'Drafting', checking: 'Checking', working: 'Drafting' }),
  photoStep: Object.freeze({
    reading: 'Reading',
    planning: 'Planning',
    painting: 'Drafting',
    checking: 'Checking',
  }),
  /** Drafting again after a first draft is on the photo. */
  photoStepRefining: 'Refining',
  /** Without a timing history there is no estimate to name: the pill shows the clock alone. */
  expectedFirstRun: '',
  // The same words as the Ask live line ("0:42 of about 2 min"); every space non-breaking, so the figure never loses its unit.
  expectedSeconds: (seconds: number) => `about${NBSP}${String(seconds)}${NBSP}s`,
  expectedMinutes: (minutes: number) => `about${NBSP}${String(minutes)}${NBSP}min`,
  expectedMinutesSeconds: (minutes: number, seconds: number) => `about${NBSP}${String(minutes)}:${String(seconds).padStart(2, '0')}`,
  pillTiming: (elapsedMs: number, expectedLabel: string) => {
    const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
    const clock = `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
    // A measured estimate reads as "0:42 of about 2 min"; a worded one ("usually a few minutes", "taking longer than usual") follows a dot.
    return !expectedLabel ? clock : expectedLabel.startsWith(`about${NBSP}`) ? `${clock}${PILL_OF}${expectedLabel}` : `${clock}${PILL_DOT}${expectedLabel}`;
  },
  partialAlt: 'Unfinished preview emerging on your photo',
  awayTitlePrefix: GENERAL_IMAGE_AWAY_TITLE_PREFIX,
  notificationTitle: 'Your photo edit is ready',
  notificationBody: 'Return to GIMPshop Web to review or keep it.',
  elapsed: (ms: number) => { const seconds = Math.floor(ms / 1000); return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')} so far`; },
  attemptLabel: (number: number) => `Draft ${String(number)} · still improving`,
  /** Keep on a draft the engine is still improving: available, but not the accent. */
  keepDraftNow: (number: number) => `Keep draft ${String(number)} now`,
  keepThisDraftNow: 'Keep this draft now',
  attemptAlt: (number: number) => `Draft ${String(number)}, shown over your photo`,
  stop: 'Stop',
  draftVersionGroup: 'Draft version',
  localDraftToggle: 'Local ($0)',
  /** The Enhanced toggle carries its own cost: the settled charge, or the usual charge while it settles. */
  enhancedDraftToggle: (amount: string) => `Enhanced · ${amount}`,
  enhancedDraftToggleAbout: (amount: string) => `Enhanced · about ${amount}`,
  enhancedDraftReady: 'Enhanced',
  settledSpendOfCap: (spent: string, cap: string) => `${spent} of ${cap}`,
  /** The spend pill names what was paid for and how many paid tries it took; the panel hides it at $0. */
  settledImageSpend: (spent: string, tries: number) => tries > 0
    ? `${spent} image generation · ${tries === 1 ? '1 try used' : `${String(tries)} tries used`}`
    : `${spent} image generation`,
  zeroOutsideBadge: '0 pixels changed outside',
  loupeOpen: 'Inspect at 1:1',
  loupeShort: '1:1',
  loupeRegion: '1:1 Before and After loupe',
  loupeBefore: 'Before',
  loupeAfter: 'After',
  loupeLocal: 'Local',
  loupeEnhanced: 'Enhanced',
  loupeBeforeAlt: 'Original photo at 1:1',
  loupeAfterAlt: 'Draft result at 1:1',
  loupeLocalAlt: 'Local draft at 1:1',
  loupeEnhancedAlt: 'Enhanced draft at 1:1',
  loupeLoading: 'Preparing 1:1 view…',
  loupeUnavailable: '1:1 preview unavailable.',
  loupeClose: 'Close 1:1 loupe',
  /** The result bar's accessible name; the layer over the photo keeps `region`. */
  bar: 'Keep or discard this result',
  /** The bar's name when the engine gave the result no plain one-line summary. */
  resultName: 'Image engine result',
  /** Beside the name while the keep check runs, in place of a second line saying the same. */
  checkingStatus: 'Checking…',
  /** The refine row's Try again on an engine result: one more try at the same request, arriving as a new version. */
  tryAgainWords: 'Try this again a different way, keeping everything I did not ask to change.',
  /** A version tile's caption when the same turn also has a paid version beside it. */
  versionOnDevice: 'On device',
  /** The spend at the end of the result's one line: what was paid and how many tries ("$0.13 · 1 try"). */
  lineSpend: (spent: string, tries: number) => tries > 0 ? `${spent} · ${tries === 1 ? '1 try' : `${String(tries)} tries`}` : spent,
});

/** One-tap corrections. Each sends its sentence as a direction, exactly as typing it would. */
export const GENERAL_IMAGE_TRY_AGAIN_REASONS: readonly Readonly<{ id: string; label: string; text: string }>[] = Object.freeze([
  Object.freeze({ id: 'edges', label: 'Edges Look Rough', text: 'The edges of the changed area look rough or have a fringe. Clean them up and keep everything else as it is.' }),
  Object.freeze({ id: 'colour', label: 'Colour Is Off', text: 'The colour is not right. Match what I asked for more closely and keep the shading and texture.' }),
  Object.freeze({ id: 'strong', label: 'Too Strong', text: 'The change is too strong. Make it subtler.' }),
  Object.freeze({ id: 'subtle', label: 'Too Subtle', text: 'The change is too subtle. Make it clearly visible.' }),
  Object.freeze({ id: 'collateral', label: 'Changed Too Much', text: 'Something I did not ask to change was changed. Restore everything outside the requested change.' }),
]);

/** The full review stays in Details; only known affirmative openings lose reviewer wording. */
export function generalImageResultHeadline(review: string, summary: string, localFallback = false): string {
  if (localFallback) return GENERAL_IMAGE_CANVAS_RESULT_COPY.localFallback;
  const text = (review.trim() || summary.trim() || GENERAL_IMAGE_CANVAS_RESULT_COPY.resultReady).replace(/\s+/g, ' ');
  const sentence = text.match(/^.*?[.!?](?:\s|$)/)?.[0].trim() ?? text;
  const opening = sentence.match(/^(?:The (?:candidate|result|edit)|Candidate \d+) (?:visibly |successfully )?(adds|added|removes|removed|replaces|replaced|changes|changed|preserves|preserved|keeps|kept|recolors|recolours|brightens|softens|reduces|has added|has removed|has replaced) (.+)$/i);
  if (!opening) return sentence;
  const past: Readonly<Record<string, string>> = {
    adds: 'Added', added: 'Added', 'has added': 'Added', removes: 'Removed', removed: 'Removed', 'has removed': 'Removed',
    replaces: 'Replaced', replaced: 'Replaced', 'has replaced': 'Replaced', changes: 'Changed', changed: 'Changed',
    preserves: 'Preserved', preserved: 'Preserved', keeps: 'Kept', kept: 'Kept', recolors: 'Recolored', recolours: 'Recoloured',
    brightens: 'Brightened', softens: 'Softened', reduces: 'Reduced',
  };
  // Strip only explicit review bookkeeping, never a visual limitation or an uncertain observation.
  const body = opening[2]!.replace(/[,;] (?:which (?:meets|satisfies) (?:the|all) (?:stated |requested )?requirements|as (?:confirmed|shown) by (?:the )?(?:evidence|review)|based on (?:the )?(?:provided |available )?evidence|after \d+ attempts?)(?:[.!?])?$/i, '').replace(/[.!?]$/, '');
  return `${past[opening[1]!.toLowerCase()]} ${body}.`;
}

export function generalImageQuietSpend(model: number, modelLimit: number, image: number, imageLimit: number | null): string | null {
  if (model <= 0 && image <= 0) return null;
  const money = generalImageMoney;
  const parts = [];
  if (model > 0) parts.push(`Up to ${money(model)} of your ${money(modelLimit)} limit`);
  if (image > 0 && imageLimit !== null && imageLimit > 0) parts.push(`Reserved or spent: ${money(image)} of your ${money(imageLimit)} image limit`);
  return parts.join(' · ') || null;
}


export type GeneralImagePhotoWorkStep = 'reading' | 'planning' | 'painting' | 'checking';

export function generalImageWorkStep(phase: string): 'planning' | 'editing' | 'checking' | 'working' {
  if (phase === 'planning') return 'planning';
  if (phase === 'experimenting') return 'editing';
  if (phase === 'reviewing') return 'checking';
  return 'working';
}

export function generalImagePhotoWorkStep(
  phase: string,
  activeKind: string | null = null,
  hasRequirements = false,
): GeneralImagePhotoWorkStep {
  if (activeKind === 'capture' || activeKind === 'worker-status' || activeKind === 'region') return 'reading';
  // The running request names the step before the phase does, as the panel's stage line reads it
  // (generalImageStageTiming): a model check inside an editing phase is checking, not painting.
  if (activeKind === 'critic' || activeKind === 'image-variants-select') return 'checking';
  if (activeKind === 'planner') return hasRequirements ? 'planning' : 'reading';
  if (activeKind === 'image-edit' || activeKind === 'image-variants-finish' || activeKind === 'experiment' || activeKind === 'compose') return 'painting';
  if (phase === 'reviewing') return 'checking';
  if (phase === 'experimenting') return 'painting';
  if (phase === 'planning') return hasRequirements ? 'planning' : 'reading';
  return 'painting';
}

/** The spend pill under a paid draft: what was paid for and the tries used ("$0.13 image generation · 1 try used"); none at $0. */
export function generalImageSettledSpendPill(settledMicros: number, triesUsed: number): string | null {
  if (!Number.isSafeInteger(settledMicros) || settledMicros <= 0) return null;
  return GENERAL_IMAGE_CANVAS_RESULT_COPY.settledImageSpend(generalImageMoney(settledMicros), Math.max(0, Math.floor(triesUsed)));
}

/** The spend at the right end of the result's one line ("$0.13 · 1 try"); none at $0. The panel's pill keeps the long form. */
export function generalImageResultLineSpend(settledMicros: number, triesUsed: number): string | null {
  if (!Number.isSafeInteger(settledMicros) || settledMicros <= 0) return null;
  return GENERAL_IMAGE_CANVAS_RESULT_COPY.lineSpend(generalImageMoney(settledMicros), Math.max(0, Math.floor(triesUsed)));
}

/** The Enhanced toggle with its own cost: the settled charge, else the usual charge while the charge settles. */
export function generalImageEnhancedToggleLabel(settledMicros: number, typicalMicros: number | null): string {
  if (Number.isSafeInteger(settledMicros) && settledMicros > 0) return GENERAL_IMAGE_CANVAS_RESULT_COPY.enhancedDraftToggle(generalImageMoney(settledMicros));
  if (typicalMicros !== null && Number.isSafeInteger(typicalMicros) && typicalMicros > 0) return GENERAL_IMAGE_CANVAS_RESULT_COPY.enhancedDraftToggleAbout(generalImageMoney(typicalMicros));
  return GENERAL_IMAGE_CANVAS_RESULT_COPY.enhancedDraftReady;
}
