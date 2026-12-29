import { readPlacedWish } from '@/lib/command/steps/plainWish';
import { NO_JPEG_SQUARES_COPY } from './photoJpegCheck';
import { dimensionText, percentText, signedPercentText } from '@/lib/shell/copyFormat';
import { hasJpegRepairClause, isJpegRepairRequest } from '@/lib/command/commandAliases';
import { normalizeEverydayCommandWordsV1, stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { sureToolIdForAsk } from '@/lib/command/recentToolWords';
import { blurToUndo } from './photoSharpness';
import { CAST_SMALL_TEMPERATURE, CAST_SMALL_TINT, complainsOfLostFocus, readColourCastRequest, readMeasuredWish, type ColourCast } from './namedProblems';
import { readWholeFrameLook } from './lightBackgroundProduct';
import { isSlightColorWord } from './askEverydayWords';
import { repairAskSpellingV1, type AskSpellingRepairV1 } from './spellingRepair';
import { COLOR_RANGES, type ColorRange } from './colorRanges';
import { keptColorOfV1, readColorTreatment } from './colorTreatments';
import { describeColorFillLabelV1, describeRequestedFillV1, findSubjectBackdropV1, sizedProductFrameOnWhiteV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { DEFAULT_SHADOW_SOFTNESS_V1 } from './regions/contactShadowIntent';
import { isOldPhotoRequest } from '@/lib/command/oldPhotoRequest';
import { readLookShareV1 } from '@/lib/automation/agent/creativePartner/spokenAmount';
import { readWhyQuestionV1, type WhyQualityV1 } from '@/lib/automation/agent/creativePartner/whyQuestion';
import { isSkyScopeFollowUpV1, readDraftScopeFollowUpV1, type DraftScopeRegionTargetV1 } from '@/lib/automation/agent/creativePartner/regions/draftScopeFollowUp';
import { isBackgroundBlurOnlyRequestV1, readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { readSubjectCorrectionV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCorrection';
import { namedThingV1, readNamedObjectRequestV1 } from '@/lib/automation/agent/creativePartner/regions/namedObject';
import { readMarkedSubjectRecolorWordingV1, readSubjectRecolorFollowUp } from '@/lib/automation/agent/creativePartner/regions/subjectRecolor';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { autoCorrectionKind } from './autoCorrectionRequest';
import { isCompositeIntegrationRequestV1 } from './compositeRequest';
import { readCreativeAssignmentEarlierReferenceV1 } from './earlierKeepWords';
import { describeImageEngineFallback } from './imageEngineFallbackCopy';
import { describeNearestOnDeviceV1, NEAREST_ON_DEVICE_COPY } from './nearestOnDeviceReply';
export { describeNearestOnDeviceV1 } from './nearestOnDeviceReply';
import { quoteCreativeAssignmentWorkingExamplesV1 } from './workingExamples';
import {
  findWholePhotoCropV1, formatStraightenDegreesV1, isStraightenRequestV1, readCropIntentV1, readCropToAreaIntentV1,
} from './geometryAndNoise';
import type { CreativeAssignmentGraphV1, CreativeAssignmentRegionV1, CreativeAssignmentScopeV1, CreativeAssignmentOperationValueV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import type { CreativeAssignmentReplyChoiceV1, CreativeAssignmentReplyPartV1, CreativeAssignmentReplyV1 } from './assignmentView';
import { CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1, parseCreativeAssignmentGraphV1 } from './assignmentValidation';
import { creativeAssignmentLookV1 } from './treatmentMapping';
import {
  CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1, CREATIVE_ASSIGNMENT_STEPS_V1, canDraftCreativeAssignmentInRegionV1, creativeAssignmentAlreadySatisfiedKindV1,
  creativeAssignmentFieldChangesV1, creativeAssignmentFollowUpV1, creativeAssignmentNamedTreatmentV1, readCreativeAssignmentTargetPartV1,
  splitLocalCreativeAssignmentSubmissionV1, type CreativeAssignmentConversationV1, type CreativeAssignmentFieldChangeV1,
} from './intentCompiler';
import { saysSharpenBeforeSizeV1 } from './newSizeRequest';

/**
 * MAGIC1 L5: Ask's reply line. The one product sentence a domain module writes, because it is a
 * deterministic description of the graph a request produced — never a model's words — and every
 * surface that shows a draft must say the same thing about it. Copy lives in this table only.
 */
const TARGET_LABEL: Readonly<Record<DraftScopeRegionTargetV1, string>> = Object.freeze({
  subject: 'the subject', background: 'the background', face: 'the face', hair: 'the hair', sky: 'the sky', 'non-sky': 'everything except the sky', 'non-face': 'everything except the face',
  left: 'the left side', right: 'the right side', top: 'the top half', bottom: 'the bottom half',
});

export const CREATIVE_ASSIGNMENT_REPLY_COPY_V1 = Object.freeze({
  scoped: (target: DraftScopeRegionTargetV1, description: string) => scopedSentence(target, description),
  backgroundWhitened: 'Cleaner and whiter',
  surfaceRecolored: (color: string) => `Made it ${color}.`,
  /** The words named an object Ask cannot check, so the reply says what it changed and never that it was that object. */
  mainProduct: 'the main product',
  mainProductRecolored: (color: string) => `Changed the main product to ${color}.`,
  backgroundReplaced: (label: string, percent?: number, area?: string) =>
    `Made the background${area ? ` on ${area}` : ''} ${label.toLowerCase()}${percent !== undefined && percent < 100 ? `, ${percentText(percent / 100)}` : ''}.`,
  framedEvenMargin: 'Centered with an even margin.',
  framedEvenMarginReply: 'Centered with an even margin.',
  extendedSquare: 'Extended to 1:1',
  extendedSquareReply: 'Extended to 1:1 from the backdrop.',
  floorShadowAdded: 'Added a soft floor shadow',
  floorShadowAddedReply: 'Added a soft floor shadow.',
  subjectStandOut: 'Brought out with more contrast and color',
  subjectPopped: 'Brought out the subject and dimmed the background',
  inverted: 'Inverted', inversionRemoved: 'Inversion removed', inversion: 'inversion',
  markRemoved: 'Removed the mark.',
  jpegSquaresCleaned: 'Cleaned up JPEG squares',
  jpegSquaresNotFound: (amountText: string) => `No JPEG squares found; reduced noise, ${amountText}`,
  liftedToLayer: 'Lifted to a new layer.',
  duplicatedArea: 'Duplicated the area.',
  // After Keep the photo still looks the same, so the line says where the result is and what to do with it.
  keptOnNewLayer: (cut: boolean) => `${cut ? 'Lifted to a new layer' : 'Duplicated to a new layer'}, “${CREATIVE_ASSIGNMENT_NEW_LAYER_NAMES_V1[cut ? 'lift' : 'copy']}”, selected in Layers. Drag it with the Move tool.`,
  markCleanupWider: 'Cleaned farther around the mark.',
  markCleanupSofter: 'Softened the mark removal.',
  vignetteWholePhoto: 'A vignette works on the whole photo. Choose Use Whole Photo, then ask again.',
  geometryWholePhoto: 'Cropping and straightening change the whole photo. Your draft is still ready.',
  backgroundAtFullStrength: 'The background replacement is at full strength.',
  noLastChange: 'Nothing changed yet. Try “warmer” or “more contrast”.',
  /** "Never mind" asks for nothing, so no suggestion follows. */
  leftAsIs: 'All right. Nothing was changed.',
  nothingToUndo: 'Nothing to undo yet. Try “warmer” or “brighter”.',
  /** Said only when Ask cannot undo the Keep itself: something else has landed in History since. */
  alreadyKept: 'Already kept. Undo it in History.',
  /** Ask's Undo of a Keep stopped because a pending stroke or slider change was saved to History on top of it. */
  pendingEditSaved: (redoChanged: boolean) => `Your last change was saved first, so the Keep stays${redoChanged ? '; Redo steps are gone' : ''}. Undo it in History.`,
  /** Ask undoes the Keep (one History step) and puts the kept edit back on the photo as a draft. */
  keptUndone: 'Undone. Your edit is back as a draft. Undo again to put it away.',
  /** Ask undoes a Keep (one History step) and immediately drafts a follow-up request in its place. */
  keptUndoneAndDrafted: (draftDescription: string) => `Undid the kept edit and drafted ${draftDescription.trim().replace(/[.!?]+$/u, '')}.`,
  /** Ask took an earlier visit's Keep off the photo exactly, as one History step. */
  earlierKeepRemoved: (_words: string | null) => 'Took off what you kept last time. Undo puts it back.',
  whichQuality: (direction: 'more' | 'less', qualities: readonly string[]) =>
    `${direction === 'more' ? 'More' : 'Less'} of which: ${joinWords(qualities, 'or')}?`,
  lookElsewhere: (label: string) => `Choose ${label} in Looks; I can’t draft that look on the photo yet.`,
  /** What would work stands under it as buttons, where the words have to do with it. */
  notUnderstood: 'Not possible here yet.',
  /** The same refusal inside a marked area names what works in an area, from the list the area chips can share. */
  notUnderstoodInArea: `Not possible in this area yet. Try ${quoteCreativeAssignmentWorkingExamplesV1('area')}.`,
  nearestMoveResize: 'Can’t move part of the photo yet. Mark it, ask for its own layer, then drag it.',
  nearestCrop: 'To reframe, use Crop or Rotate in the toolbar.',
  nearestRetouch: 'Use Heal or Clone in the toolbar, or turn on the image engine.',
  /** The same, where no image engine can be offered. */
  nearestRetouchOnDevice: 'Use Heal or Clone in the toolbar.',
  nearestTextFrame: 'For captions or borders, use the Text tool or Canvas Size.',
  nearestLogo: 'To add a logo, use Place as Layer, then drag it where you want it.',
  nearestSize: 'To make the photo itself bigger or smaller, use Image Size. To fill the frame, ask “Zoom in on the product”.',
  nearestExport: 'Use Export for Web to choose the size and file type.',
  nearestLayer: 'For layer changes, use the Layers panel or the Layer menu.',
  nearestPlatform: (platform: string) => `For ${platform}, ask “${platform === 'Instagram' ? 'Crop for Instagram' : 'Make it square'}”, then use Export for Web.`,
  nearestLikeness: 'I can’t copy another photo’s look on this device. Say what you like about it, such as “warmer”.',
  askCapabilities: 'I can change light and color, blur the background, crop, and more. Ideas shows what fits this photo.',
  askHowToSave: 'Press Export at the top for a finished picture. To keep working on it later, use File ▸ Save to Projects.',
  askWhyPhotoLooks: (wish: string) => `I can change that. Try “${wish}”.`,
  nearestResize: 'To resize, use Image Size or Export.',
  nearestCompositeEngine: 'That needs the image engine.',
  noSkyFound: 'No sky found in this photo. Try “only the background”.',
  noFaceFound: 'No clear face found. Drag over the face, then ask again.',
  noHairFound: 'No hair found in this photo. Brush over the hair, then ask again.',
  personColorOnly: 'I can change the color of clothes and hair, but not take clothes off or color skin.',
  inspectedNone: 'Nothing changed yet. Try “warmer” or “more contrast”.',
  inspected: (details: string) => `Changed so far: ${details}.`,
  undone: (changes: string, target: DraftScopeRegionTargetV1 | null = null) => `Undid ${changes}${target ? ` on ${TARGET_LABEL[target]}` : ''}.`,
  look: (label: string) => `Applied the ${label} look.`,
  noChange: 'No change',
  includingBackground: 'Including the background',
  balancedPhoto: 'This photo already looks balanced.',
  balancedLight: 'The light already looks balanced.',
  balancedColour: 'The colors already look balanced.',
  balancedAreaColour: 'The colors in this area already look balanced.',
  pointForColourCast: 'No single color cast found. Click the area to correct.',
  noAreaColourCorrection: 'No color fix found here. Click a neutral surface in that light.',
  correctedAreaColour: (details: string) => `Corrected color in the marked area (${details}).`,
  alreadyBright: 'Already bright enough.',
  alreadyDark: 'Already dark enough.',
  alreadyHighContrast: 'Already high contrast.',
  alreadyVivid: 'Already as vivid as this photo allows.',
  alreadyAspect: 'This photo is already that aspect ratio.',
  alreadyFullFrame: 'The full photo is already in view.',
  alreadyLevel: 'This photo already looks level.',
  alreadyKeptLook: 'That look is already on this photo. Try “a bit warmer”.',
  noStraightenLine: 'I am not sure this photo is crooked. Use Straighten to level it by hand.',
  // A ratio only reads as one when a person would say it: a crop to a marked area can come out at 282:341.
  croppedAspect: (aw: number, ah: number) => aw <= 32 && ah <= 32 ? `Cropped to ${aw}:${ah}` : 'Cropped',
  croppedToArea: 'Cropped to the marked area',
  croppedSquarePixels: (edge: number) => `Square crop to ${dimensionText(edge, edge)}`,
  onlyColor: (color: string) => `Black and white, only the ${color} keeps its color`,
  onlyColorShort: (color: string) => `black and white except the ${color}`,
  resizedTo: (width: number, height: number) => `Resized to ${dimensionText(width, height)}`,
  resizedBeforeSharpening: 'I resized it before sharpening, so it stays crisp.',
  croppedInstagram: (aw: number, ah: number) => `Cropped to ${aw}:${ah} for Instagram`,
  croppedTighter: (little: boolean) => little ? 'Cropped a little tighter' : 'Cropped tighter',
  croppedWider: (little: boolean) => little ? 'Cropped a little wider' : 'Cropped wider',
  cropped: 'Cropped',
  cropRemoved: 'Full photo restored',
  straightened: (angle: string) => `Straightened, ${angle}`,
  straightenedUpright: (tip: string) => `Set upright, ${tip}`,
  straightenedAndUpright: (angle: string, tip: string) => `Leveled ${angle}, upright ${tip}`,
  cropQuality: 'framing',
  extendedSquareBackdrop: 'Extended to 1:1 from the backdrop.',
  addedFloorShadow: 'Added a soft floor shadow.',
  squareProductFrame: (side: number, margin: number, onWhite = true) => `Centered ${onWhite ? 'on white ' : ''}at ${dimensionText(side, side)} with a ${margin}% margin.`,
  shadowTakenOff: 'Took the shadow off.',
  contactShadowAdded: 'Added a soft contact shadow.',
  contactShadowSofter: 'Softened the contact shadow.',
  contactShadowSharper: 'Sharpened the contact shadow.',
  contactShadowDarker: 'Darkened the contact shadow.',
  contactShadowLighter: 'Lightened the contact shadow.',
  alreadySoftBackground: (amountText: string) => `Blurred the background (${amountText}); it was already soft.`,
  corrected: (details: string) => `Balanced the light and color: ${details}`,
  correctedLight: (details: string) => `Balanced the light: ${details}`,
  correctedColour: (details: string) => `Balanced the color: ${details}`,
  smallCastCorrection: (cast: ColourCast, details: string) => `No strong ${cast === 'neutral' ? 'color' : cast} cast; small correction: ${details}`,
  sideLit: (side: 'left' | 'right') => `Lit ${TARGET_LABEL[side]}, which lay in shade.`,
  wholePhotoCorrection: 'Based on the whole photo',
  splitToneQuality: 'split toning',
  absentColor: (range: string) => `Not much ${range} in this photo.`,
  colorRange: (range: string, change: string, amount: string, regional = false, target?: DraftScopeRegionTargetV1) =>
    `Adjusted all ${range} ${target ? `on ${TARGET_LABEL[target]}` : regional ? 'in this area' : 'in the photo'}: ${change}, ${amount}`,
  splitTone: (reverse: boolean, amount: string) => `${reverse ? 'Cool highlights and warm shadows' : 'Warm highlights and cool shadows'}, ${amount}`,
  lessColor: (color: string) => `Less ${color}`,
  /** MAGIC1 L2 item 3: the draft now equals the kept photo, so there is nothing to keep. */
  backToPhoto: 'Back to your photo.',
  blurUndone: (moved: boolean, strong: boolean, heldBack: boolean) => `${moved ? 'Took out the shake and brought detail back' : 'Brought back detail the soft focus had taken'}.${heldBack ? ' More would have drawn rims beside the edges, so I stopped there.' : strong ? ' The blur was strong, so some detail is gone for good.' : ''}`,
  /** Ask took the grain out first though nobody spoke of it, because sharpening would have lifted it. */
  grainFirst: (then: string) => `Quieted the grain first, then ${then.charAt(0).toLowerCase()}${then.slice(1)}`,
  sharpenedALittle: 'Made the photo a little sharper.',
  sharpenedLostFocus: (change: string) => `${change}. Sharpening helps a little, but it cannot bring back lost focus.`,
  /** The draft now equals what the person already kept (a Keep in this session, or the kept look it opened on). */
  backToKept: 'Back to what you kept.',
  /** MAGIC1 L2 item 2: a request Ask understood in part; the rest is named, never silently dropped. */
  skipped: (wordings: readonly string[]) => `${wordings.length === 1 ? 'One part wasn’t' : 'Some parts weren’t'} applied here.`,
  /** Centring or a floor shadow left out of a draft it cannot join; the rest of the request is on the photo. */
  skippedProductEdit: (frame: boolean, shadow: boolean, needsFlatPhoto = true): string => {
    const both = frame && shadow, what = both ? 'Framing the product and a floor shadow' : frame ? 'Framing the product' : 'A floor shadow';
    return `${what} ${needsFlatPhoto ? `need${both ? '' : 's'} a flat photo` : `${both ? 'are' : 'is'} done alone`}: ${CREATIVE_ASSIGNMENT_REPLY_COPY_V1.productEditNext(needsFlatPhoto)}`;
  },
  /** What to do before asking for a left-out centring or floor shadow again. */
  productEditNext: (needsFlatPhoto: boolean): string => needsFlatPhoto
    ? 'Keep this, Flatten Image, Continue From This Photo, then ask again.' : 'Keep this, then ask again.',
  /** A mixed request drafted its plain on-device part; the compositing part(s) need the image engine. */
  skippedNeedsEngine: (wordings: readonly string[]) => `${wordings.length === 1 ? 'One part needs' : 'Some parts need'} the image engine.`,
  /** MAGIC1 L2 item 2: the words asked for an area, which Ask never guesses from a noun. */
  needsArea: 'Click the area on the photo first.',
  confirmSubject: 'Click the product you want to keep.',
  /** A correction names the subject (“keep the lockers, not the woman”); Ask asks for exactly that click. */
  pickNamedObject: (noun: string) => `Click the ${noun} you want to change.`,
  confirmNamedSubject: (subject: string) => `Click ${subject} to keep.`,
  protectLettering: 'Brush over the lettering to protect, then ask again.',
  markPartToRecolor: 'Click or brush the part to recolor, then ask again.',
  dragOverPart: (part: string) => `Drag over ${part}`,
  /** MAGIC1 L2 item 2: the words pulled two ways, or named a number outside what Ask can set. */
  unclear: 'Not sure what to change. Try “warmer” or “more contrast”.',
  /** MAGIC1 L2 item 4: the request would move a value already at the edge of what Ask may set. */
  atLimit: (qualities: readonly string[]) => `That’s as far as I can take ${joinWords(qualities, 'and')} here.`,
  alreadyThere: 'The draft already looks like that.',
  /** MAGIC1 L3: "black and white film" drafts black and white; the film look (grain, vignette) is in Looks. */
  filmInLooks: (label: string) => `For grain and a vignette too, choose ${label} in Looks.`,
  /** A forward request whose draft came out gentler than the one before it: say so, never name the opposite look. */
  recipeEased: (label: string) => `${label}, eased back from the stronger earlier draft`,
  appliedPartialBudget: (applied: string, leftOut: readonly string[]) =>
    `Applied ${lower(applied)}. ${leftOut.length === 1 ? 'One part was' : 'Some parts were'} left out.`,
  keptEarlierDraft: (draftText: string) =>
    `Kept the earlier draft (${lower(draftText)}); nothing from this request was applied.`,
  nothingNewApplied: 'Nothing from this request was applied.',
});

type Words = Readonly<{ quality: string; more: string; less: string; lessOfMore: string; lessOfLess: string }>;
const fw = (quality: string, more: string, less = `Less ${quality}`, lessOfMore = `less ${quality}`, lessOfLess = `more ${quality}`): Words =>
  ({ quality, more, less, lessOfMore, lessOfLess });
const fwl = (quality: string, more: string, less: string, lm: string, ll: string): Words => fw(quality, more, less, `less ${lm}`, `less ${ll}`);
const BRIGHT_WORDS = fwl('brightness', 'Brighter', 'Darker', 'bright', 'dark');
const RECOLOR_WORDS = fw('recolor', 'Stronger recolor', 'Softer recolor', 'softer recolor');
const JPEG_REPAIR_WORDS = fw('JPEG cleanup', 'Cleaned up JPEG squares', 'Less JPEG cleanup', 'less JPEG cleanup', 'more JPEG cleanup');
/** The names a kept “lift this” / “duplicate this” layer gets in the Layers panel. */
export const CREATIVE_ASSIGNMENT_NEW_LAYER_NAMES_V1 = Object.freeze({ lift: 'Lifted Area', copy: 'Area Copy' } as const);

/** The words for each amount field, in the direction its value moves. */
const FIELD_WORDS: Readonly<Record<string, Words>> = Object.freeze({
  blackPermille: fwl('shadow floor', 'Lifted blacks', 'Deeper blacks', 'black lift', 'black deepening'),
  toePermille: fwl('shadows', 'Lifted shadows', 'Deeper shadows', 'shadow lift', 'shadow deepening'),
  midPermille: fwl('midtones', 'Brighter midtones', 'Darker midtones', 'midtone lift', 'midtone darkening'),
  shoulderPermille: fwl('highlights', 'Brighter highlights', 'Compressed highlights', 'highlight lift', 'highlight compression'),
  whitePermille: fwl('whites', 'Brighter whites', 'Softened whites', 'white lift', 'white softening'),
  redBlackPermille: fwl('red in the shadows', 'Less red in the shadows', 'More red in the shadows', 'less red in the shadows', 'more red in the shadows'),
  blueBlackPermille: fwl('blue in the shadows', 'Less blue in the shadows', 'More blue in the shadows', 'less blue in the shadows', 'more blue in the shadows'),
  shadowsPermille: fwl('shadows', 'Lifted shadows', 'Deeper shadows', 'shadow lift', 'shadow deepening'),
  highlightsPermille: fwl('highlights', 'Brighter highlights', 'Recovered highlights', 'highlight brightening', 'highlight recovery'),
  present: fw(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.inversion, CREATIVE_ASSIGNMENT_REPLY_COPY_V1.inverted, CREATIVE_ASSIGNMENT_REPLY_COPY_V1.inversionRemoved, CREATIVE_ASSIGNMENT_REPLY_COPY_V1.inversionRemoved, CREATIVE_ASSIGNMENT_REPLY_COPY_V1.inverted),
  glowPermille: fw('glow', 'Glow'),
  sepiaPermille: fw('sepia', 'Sepia'),
  grainPermille: fw('grain', 'Film grain'),
  vignettePermille: fwl('vignette', 'White vignette', 'Vignette', 'white vignette', 'vignette'),
  temperaturePermille: fwl('warmth', 'Warmer', 'Cooler', 'warm', 'cool'),
  tintPermille: fwl('tint', 'More magenta', 'Greener', 'magenta', 'green'),
  exposureMilliEv: BRIGHT_WORDS,
  brightnessPermille: BRIGHT_WORDS,
  contrastPermille: fw('contrast', 'More contrast'),
  vibrancePermille: fw('vividness', 'More vivid', 'Less vivid', 'less vivid', 'more vivid'),
  saturationPermille: fw('saturation', 'More saturated', 'Less saturated', 'less saturated', 'more saturated'),
  amountPermille: fwl('clarity', 'More clarity', 'Softer', 'clarity', 'soft'),
  stdDevMilliPixels: fw('blur', 'Blurred'),
  blockPixels: fw('pixelation', 'Pixelated', 'Finer pixelation', 'finer pixelation', 'coarser pixelation'),
  scalePermille: fw('sharpness', 'Sharper', 'Less sharp', 'less sharp', 'sharper'),
  angleMillidegrees: fw('straightening', 'Straightened', 'Straightened', 'less straightening', 'less straightening'),
  tipMillidegrees: fw('upright lines', 'Set upright', 'Set upright', 'less upright correction', 'less upright correction'),
  denoisePermille: fw('noise reduction', 'Reduced noise', 'Less noise reduction', 'less noise reduction', 'more noise reduction'),
  retouchPermille: fw('mark removal', 'Removed the mark', 'Less cleanup', 'less cleanup', 'more cleanup'),
  marginPermille: fwl('margin', 'More margin', 'Less margin', 'margin', 'tight'),
  strengthPermille: fwl('floor shadow', 'Stronger floor shadow', 'Softer floor shadow', 'shadow', 'soft'),
  opacityPermille: fw('background fill', 'Filled'),
});
/** Imperative Ask phrasing for FIELD_WORDS labels whose past-participle or noun reply wording does not draft directly. */
const CHOICE_IMPERATIVE: Readonly<Record<string, string>> = Object.freeze({
  'Lifted blacks': 'Lift shadows',
  'Lifted shadows': 'Lift shadows',
  'Brighter midtones': 'Brighter',
  'Darker midtones': 'Darker',
  'Brighter whites': 'Brighter highlights',
  'Softened whites': 'Recover highlights',
  'Recovered highlights': 'Recover highlights',
  'Compressed highlights': 'Recover highlights',
  Blurred: 'More blur',
  'Film grain': 'More grain',
  Vignette: 'Stronger vignette',
  'Reduced noise': 'More noise reduction',
  'Cleaned up JPEG squares': 'More JPEG cleanup',
  Glow: 'More glow',
  Sepia: 'More sepia',
  'Less soft': 'More clarity',
  'Less shadow lift': 'Deeper shadows',
  'Less shadow deepening': 'Lift shadows',
  'Less highlight brightening': 'Recover highlights',
  'Less highlight recovery': 'Brighter highlights',
  'Less highlight compression': 'Brighter highlights',
});
function whichQualityChoices(listed: readonly Phrase[], moreLike: boolean): readonly CreativeAssignmentReplyChoiceV1[] {
  const seen = new Set<string>();
  const choices: CreativeAssignmentReplyChoiceV1[] = [];
  for (const item of listed) {
    if (seen.has(item.part.quality)) continue;
    const words = item.change.kind === 'recolor' ? (item.change.field === 'amountPermille' ? RECOLOR_WORDS : undefined) : FIELD_WORDS[item.change.field];
    if (!words) continue;
    seen.add(item.part.quality);
    const positive = item.part.direction === 'more';
    const raw = moreLike ? (positive ? words.more : words.less) : capitalise(positive ? words.lessOfMore : words.lessOfLess);
    const label = CHOICE_IMPERATIVE[raw] ?? raw;
    choices.push(Object.freeze({ label, words: label }));
    if (choices.length >= 3) break;
  }
  return Object.freeze(choices);
}
const REVERSED_RECIPES: Readonly<Record<string, string>> = Object.freeze({
  'Lifted shadows and recovered highlights': 'Less shadow lift and highlight recovery',
  'Golden hour': 'Less golden', 'Winter tones': 'Less wintry', 'Autumn tones': 'Less autumn warmth', Pastel: 'Less pastel',
  'Night look': 'Less night', 'High key': 'Less high key', 'Low key': 'Less low key', 'Noir: black and white, more contrast': 'Less noir',
  'More pop': 'Less pop', Moodier: 'Less moody', 'Vintage feel': 'Less vintage', 'Cinematic feel': 'Less cinematic', Softer: 'Crisper',
  Cleaner: 'Less clean', 'More natural': 'Less natural', 'Film look': 'Less film', 'More appetizing': 'Less appetizing',
  Whiter: 'Less white',
});

function joinWords(words: readonly string[], connective: 'and' | 'or'): string {
  return words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} ${connective} ${words[words.length - 1]}`;
}
function withSpellingRepairs(text: string, repairs: readonly AskSpellingRepairV1[]): string {
  if (repairs.length === 0) return text;
  const missing = [...new Set(repairs.filter(item => !isSlightColorWord(item.from)).map(item => item.to.toLowerCase()))].filter(to => {
    const escaped = to.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    return !new RegExp(`\\b${escaped}\\b`, 'iu').test(text);
  });
  if (missing.length === 0) return text;
  const note = `(${missing.map(word => `“${word}”`).join(', ')})`;
  return text.endsWith('.') ? `${text.slice(0, -1)} ${note}.` : `${text} ${note}`;
}
const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const lower = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
function scopedSentence(target: DraftScopeRegionTargetV1, description: string): string {
  const area = TARGET_LABEL[target];
  const words = description.trim().replace(/[.!]+$/u, '');
  if (!words) return area;
  if (words === 'No change') return `Left ${area} unchanged.`;
  if (words.startsWith('Brought out with ')) return `Brought out ${area} ${words.slice('Brought out '.length)}.`;
  if (words === 'Inverted') return `Inverted the colors on ${area}.`;
  if (words === 'Inversion removed') return `Removed the color inversion on ${area}.`;
  if (words.startsWith('Pixelated')) return `Pixelated ${area}${words.slice('Pixelated'.length).replace(/^, (.+)$/u, ' ($1)')}.`;
  if (words.startsWith('Blurred')) return `Blurred ${area}${words.slice('Blurred'.length).replace(/^, (.+)$/u, ' ($1)')}.`;
  if (/^(?:A little )?less blur\b/iu.test(words)) return `${words.replace(/, .+$/u, '')} on ${area}${words.includes(', ') ? ` (${words.slice(words.indexOf(', ') + 2)})` : ''}.`;
  if (/^(?:More|Less) contrast\b/u.test(words)) return `${words.startsWith('More') ? 'Added' : 'Reduced'} contrast on ${area}${words.slice(words.indexOf('contrast') + 'contrast'.length)}.`;
  if (/^(?:Lifted|Recovered|Compressed|Softened|Balanced|Applied|Brought out)\b/u.test(words)) return `${words} on ${area}.`;
  if (/^(?:Brighter|Darker|Warmer|Cooler|Greener|Sharper|Softer|Cleaner|Black and white|More vivid|Less vivid|More saturated|Less saturated|A little less|Less (?:warm|cool|bright|dark|sharp|soft|golden))\b/u.test(words)) return `Made ${area} ${lower(words)}.`;
  return `Applied ${lower(words)} to ${area}.`;
}

const UNDO_ACTION: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  exposureMilliEv: ['brightening', 'darkening'], brightnessPermille: ['brightening', 'darkening'],
  temperaturePermille: ['warming', 'cooling'], tintPermille: ['magenta tint', 'green tint'],
  contrastPermille: ['contrast boost', 'contrast reduction'], vibrancePermille: ['color boost', 'color reduction'],
  saturationPermille: ['saturation boost', 'desaturation'], amountPermille: ['clarity boost', 'softening'],
  stdDevMilliPixels: ['blur', 'blur reduction'], blockPixels: ['pixelation', 'pixelation reduction'], scalePermille: ['sharpening', 'sharpening reduction'],
  shadowsPermille: ['shadow lift', 'shadow deepening'], highlightsPermille: ['highlight brightening', 'highlight recovery'],
  angleMillidegrees: ['straightening', 'straightening'], tipMillidegrees: ['straightening', 'straightening'], opacityPermille: ['background fill', 'background fill'],
  blackPermille: ['black lift', 'black deepening'], toePermille: ['shadow lift', 'shadow deepening'],
  midPermille: ['midtone brightening', 'midtone darkening'], shoulderPermille: ['highlight brightening', 'highlight compression'],
  whitePermille: ['white brightening', 'white softening'], redBlackPermille: ['red removal', 'red'], blueBlackPermille: ['blue removal', 'blue'], present: ['color inversion', 'removal of the color inversion'],
  glowPermille: ['glow', 'glow reduction'], sepiaPermille: ['sepia tone', 'sepia reduction'],
  grainPermille: ['film grain', 'grain reduction'], vignettePermille: ['white vignette', 'vignette'],
  retouchPermille: ['mark cleanup', 'reduction in mark cleanup'],
});

function undoneChanges(changes: readonly CreativeAssignmentFieldChangeV1[]): string {
  const actions = changes.map(change => {
    if (change.kind === 'crop') return 'crop change';
    const reduced = change.to !== 0 && Math.sign(change.from) === Math.sign(change.to) && Math.abs(change.from) < Math.abs(change.to);
    if (change.kind === 'recolor') return reduced ? 'reduction in recolor strength' : RECOLOR_WORDS.quality;
    const action = reduced ? `reduction in ${UNDO_ACTION[change.field]?.[change.to > 0 ? 0 : 1] ?? FIELD_WORDS[change.field]?.quality ?? 'the adjustment'}`
      : UNDO_ACTION[change.field]?.[change.from > change.to ? 0 : 1]
      ?? (change.kind === 'color-range' ? 'color adjustment' : change.kind === 'split-tone' ? 'split toning' : 'draft change');
    const extra = change.to !== 0 && Math.sign(change.from) === Math.sign(change.to) && Math.abs(change.from) > Math.abs(change.to);
    return `${extra ? 'extra ' : ''}${action}`;
  });
  const unique = [...new Set(actions)];
  if (unique.length > 3) return unique.every(action => action.startsWith('extra ')) ? 'the extra adjustments' : 'the last set of adjustments';
  return unique.length > 0 ? `the ${joinWords(unique, 'and')}` : 'the last draft change';
}
const signed = (value: number, digits: number): string => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits).replace(/\.0+$/u, '')}`;
/** Noise reduction keeps the photo one flat layer. Any other edit beside a centring or floor shadow leaves layers or a larger photo. */
export function productEditNeedsFlatPhotoV1(draft: Pick<CreativeAssignmentGraphV1, 'operations'>, photoNeedsFlattening = false): boolean {
  return photoNeedsFlattening || draft.operations.some(operation => operation.kind !== 'denoise');
}

/** Rough amount in the slider's own terms: per-cent of its range, words for exposure (never EV), or pixels. */
function amount(change: CreativeAssignmentFieldChangeV1): string {
  if (change.kind === 'straighten') return formatStraightenDegreesV1(change.to);
  if (change.kind === 'color-range' && change.field.includes('Hue')) return `${signed(change.to * 180 / 1000, 1)}°`;
  if ((change.kind === 'vignette' || change.kind === 'film-grain' || change.kind === 'sepia' || change.kind === 'glow' || change.kind === 'shadows-highlights' || change.kind === 'denoise')) return percentText(Math.abs(change.to) / 1000);
  if (change.field === 'exposureMilliEv') return Math.abs(change.to) < 400 ? 'a little' : Math.abs(change.to) < 1000 ? 'a fair amount' : 'a lot';
  if (change.kind === 'gaussian-blur') return `${(change.to / 1000).toFixed(1).replace(/\.0$/u, '')} px`;
  if (change.kind === 'pixelate') return `${change.to} px blocks`;
  return signedPercentText(Math.round(change.to / 10));
}

type Phrase = Readonly<{ part: CreativeAssignmentReplyPartV1; words: string; reduction: boolean; change: CreativeAssignmentFieldChangeV1 }>;
function phrases(changes: readonly CreativeAssignmentFieldChangeV1[], small: boolean, useJpegWords = false): readonly Phrase[] {
  const out: Phrase[] = [];
  const vivid = changes.some(item => item.field === 'vibrancePermille') && changes.some(item => item.field === 'saturationPermille')
    && Math.sign(changes.find(item => item.field === 'vibrancePermille')!.to - changes.find(item => item.field === 'vibrancePermille')!.from)
      === Math.sign(changes.find(item => item.field === 'saturationPermille')!.to - changes.find(item => item.field === 'saturationPermille')!.from);
  for (const change of changes) {
    const words = change.kind === 'recolor'
      ? (change.field === 'amountPermille' ? RECOLOR_WORDS : undefined)
      : change.field === 'denoisePermille' && useJpegWords
        ? JPEG_REPAIR_WORDS
        : FIELD_WORDS[change.field];
    if (!words || vivid && change.field === 'saturationPermille') continue;
    const delta = change.to - change.from;
    const reduction = change.from !== 0 && Math.abs(change.to) < Math.abs(change.from) && Math.sign(change.to) !== -Math.sign(change.from);
    const direction: 'more' | 'less' = delta > 0 ? 'more' : 'less';
    let text: string;
    if (reduction) {
      const little = small;
      text = `${little ? 'a little ' : ''}${change.from > 0 ? words.lessOfMore : words.lessOfLess}`;
    } else text = lower(delta > 0 ? words.more : words.less);
    if (out.some(item => item.words === text)) continue;
    out.push({ part: Object.freeze({ quality: words.quality, direction }), words: text, reduction, change });
  }
  return out;
}

export function retainedReplyTargetV1(before: CreativeAssignmentGraphV1, after: CreativeAssignmentGraphV1,
  targetForRegion?: (region: CreativeAssignmentRegionV1) => DraftScopeRegionTargetV1 | null): DraftScopeRegionTargetV1 | null {
  const changes = creativeAssignmentFieldChangesV1(before, after);
  const scope = changes[0]?.scope;
  if (scope?.kind !== 'region' || !changes.every(change => change.scope.kind === 'region' && change.scope.regionId === scope.regionId)) return null;
  const region = after.regions.find(item => item.regionId === scope.regionId) ?? before.regions.find(item => item.regionId === scope.regionId);
  return region?.provenance === 'local-match' ? targetForRegion?.(region) ?? null : null;
}

/**
 * The reply for a settled draft: what the change from `before` to `after` does, named the way the
 * request named it — a look by its Looks name, a recipe by its label, a follow-up as a correction
 * ("A little less warm"), one property with its rough amount ("Warmer, +48%"), several joined
 * ("Brighter and more contrast"). Null only when there is no change to describe and no words.
 */
export function describeCreativeAssignmentDraftReplyV1(input: Readonly<{
  text: string; before: CreativeAssignmentGraphV1; after: CreativeAssignmentGraphV1; undone?: boolean;
  /** The words only took changes back, and the draft did move back. */
  takesBack?: boolean;
  /** MAGIC1 L2: clauses of this request Ask could not do; named after the description, and carried as `skipped`. */
  skipped?: readonly string[];
  /** Those of `skipped` that are centring or a floor shadow which could be drafted, only not with the rest. */
  skippedProductEdits?: readonly Readonly<{ wording: string; kind: 'frame-subject' | 'floor-shadow' }>[];
  /** Specific refusal sentences for clauses left out of a compound draft, keyed by clause wording. */
  skippedReasons?: Readonly<Record<string, string>>;
  /** The photo itself has to be flattened first, whatever this draft leaves behind. */
  photoNeedsFlattening?: boolean;
  overflow?: readonly string[];
  requestedScope?: CreativeAssignmentScopeV1;
  targetForRegion?: (region: CreativeAssignmentRegionV1) => DraftScopeRegionTargetV1 | null;
  /** True for an object the person marked, which is the one their words name. */
  markedRegion?: (region: CreativeAssignmentRegionV1) => boolean;
  backgroundAlreadySoft?: boolean;
  /** True when an earlier step on this draft asked for JPEG square repair, so follow-ups keep that wording. */
  jpegRepairDraft?: boolean;
  /** Explicit whole-photo 8×8 JPEG grid measurement; false prevents claiming JPEG squares were cleaned on clean photos. */
  jpegGridDetected?: boolean;
}>): CreativeAssignmentReplyV1 | null {
  const before = parseCreativeAssignmentGraphV1(input.before), after = parseCreativeAssignmentGraphV1(input.after);
  if (!before || !after || typeof input.text !== 'string') return null;
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  const repairedInput = repairAskSpellingV1(input.text);
  const wording = repairedInput.text.trim().replace(/[.!?]+$/u, '').slice(0, 120);
  const changes = creativeAssignmentFieldChangesV1(before, after);
  const follow = creativeAssignmentFollowUpV1(repairedInput.text);
  const askedJpegRepair = hasJpegRepairClause(input.text) || hasJpegRepairClause(repairedInput.text) || input.jpegRepairDraft === true;
  const useJpegWords = askedJpegRepair && input.jpegGridDetected !== false;
  // "A little" only when the person asked for a little: the words decide, not the size of the step.
  const listed = phrases(changes, follow ? follow.small : /\b(?:bit|little|slightly|touch|tad)\b/iu.test(repairedInput.text), useJpegWords);
  // Subordinate highlight/shadow headroom helpers keep single-intent replies focused on the quality asked for.
  const singleIntentListed = (() => {
    const intentWording = wording.replace(/^undo (?:that|this|it) and\s+/iu, '');
    if (follow || listed.length <= 1 || /\b(?:and|then|also)\b|,|;/iu.test(intentWording)) return listed;
    if (changes.some(c => c.kind === 'temperature') && !/\b(?:bright|dark|light|dim|exposure|shadow|highlight)/iu.test(intentWording)) {
      const primary = listed.filter(item => item.change.kind === 'temperature');
      if (primary.length > 0) return primary;
    }
    if (/\b(?:contrast|contrastier|contrasty|flat|flatter)\b/iu.test(intentWording) && !/\b(?:bright|dark|light|dim|exposure)/iu.test(intentWording)) {
      const primary = listed.filter(item =>
        (item.change.field === 'contrastPermille' && item.change.to > 0)
        || item.change.kind === 'curves'
        || item.change.kind === 'clarity');
      if (primary.length > 0) return primary;
    }
    if (/\b(?:bright|brighter|brighten|light|lighter|lighten|dark|darker|darken)\b/iu.test(intentWording) && !/\b(?:contrast|flat)\b/iu.test(intentWording)) {
      const primary = listed.filter(item => !(item.change.field === 'contrastPermille' && Math.abs(item.change.to) <= 15));
      if (primary.length > 0) return primary;
    }
    if (changes.some(c => c.kind === 'vibrance')
      && changes.every(c => c.kind === 'vibrance' || (c.kind === 'brightness-contrast' && c.field === 'brightnessPermille'))
      && !/\b(?:bright|dark|light|dim|exposure)\b/iu.test(intentWording)) {
      const primary = listed.filter(item => item.change.kind === 'vibrance');
      if (primary.length > 0) return primary;
    }
    return listed;
  })();
  const parts = Object.freeze(singleIntentListed.map(item => item.part));
  const plainWording = (item: string) => item.trim().replace(/[.!?]+$/u, '').slice(0, 120);
  const skipped = Object.freeze([...new Set((input.skipped ?? []).map(plainWording).filter(Boolean))]);
  const productEdits = input.skippedProductEdits ?? [];
  const productWordings = new Set(productEdits.map(item => plainWording(item.wording)));
  const overflow = Object.freeze([...new Set((input.overflow ?? []).map(item => item.trim().replace(/[.!?]+$/u, '').slice(0, 120)).filter(Boolean))]);
  // A recolour drafted from a marked object's “make it green” (see readMarkedSubjectRecolorWordingV1) is described as one.
  const markedRecolor = changes.length > 0 && changes.every(change => change.kind === 'color-range' || change.kind === 'recolor')
    ? readMarkedSubjectRecolorWordingV1(input.text) : null;
  const namedObject = readNamedObjectRequestV1(input.text);
  const requests = readSubjectBackgroundRequest(namedObject?.wording ?? input.text, 'local') ?? (markedRecolor ? readSubjectBackgroundRequest(markedRecolor, 'local') : null);
  const scope = changes[0]?.scope;
  const region = scope?.kind === 'region' ? after.regions.find(item => item.regionId === scope.regionId)
    ?? before.regions.find(item => item.regionId === scope.regionId) : undefined;
  const target = scope?.kind === 'region'
    && changes.every(change => change.scope.kind === 'region' && change.scope.regionId === scope.regionId)
    && region?.provenance === 'local-match'
    ? retainedReplyTargetV1(before, after, input.targetForRegion) ?? (requests?.length === 1 ? requests[0]!.target : null) : null;
  const ofMainProduct = namedObject !== null && target === 'subject' && !(region && input.markedRegion?.(region));
  const reply = (description: string, scoped = true, replyParts: readonly CreativeAssignmentReplyPartV1[] = parts): CreativeAssignmentReplyV1 => {
    const scopedText = !target || !scoped ? description : ofMainProduct ? copy.scoped(target, description).replace(TARGET_LABEL.subject, copy.mainProduct) : copy.scoped(target, description);
    const repairedText = input.undone === true ? scopedText : withSpellingRepairs(scopedText, repairedInput.repairs);
    const text = overflow.length > 0 ? copy.appliedPartialBudget(repairedText, overflow) : repairedText;
    if (skipped.length === 0) return Object.freeze({ kind: 'draft' as const, text, parts: replyParts });
    const reasonMap = new Map(Object.entries(input.skippedReasons ?? {}).map(([key, value]) => [plainWording(key), value]));
    const engineParts = skipped.filter(isCompositeIntegrationRequestV1);
    const reasonNotes = [...new Set(skipped.flatMap(item => {
      if (isCompositeIntegrationRequestV1(item) || productWordings.has(item)) return [];
      const reason = reasonMap.get(item);
      return reason ? [reason] : [];
    }))];
    const otherSkipped = skipped.filter(item => !isCompositeIntegrationRequestV1(item) && !productWordings.has(item) && !reasonMap.has(item));
    const notes: string[] = [];
    if (engineParts.length > 0) notes.push(copy.skippedNeedsEngine(engineParts));
    if (otherSkipped.length > 0) notes.push(copy.skipped(otherSkipped));
    if (reasonNotes.length > 0) notes.push(...reasonNotes);
    if (productEdits.length > 0) notes.push(copy.skippedProductEdit(productEdits.some(item => item.kind === 'frame-subject'), productEdits.some(item => item.kind === 'floor-shadow'), productEditNeedsFlatPhotoV1(after, input.photoNeedsFlattening)));
    const change = `${text.replace(/[.]+$/u, '')}.`;
    return Object.freeze({ kind: 'draft' as const, text: `${change} ${notes.join(' ')}`, change, parts: replyParts, skipped });
  };
  if (input.undone === true || changes.length > 0 && input.takesBack) return reply(copy.undone(undoneChanges(changes), target), false);
  if (readWholeFrameLook(repairedInput.text).includingBackground) return reply(copy.includingBackground);
  const newLayer = after.operations.find(op => op.kind === 'layer-from-area');
  if (newLayer?.kind === 'layer-from-area' && !before.operations.some(op => op.kind === 'layer-from-area' && op.cut === newLayer.cut)) {
    return reply(newLayer.cut === 1 ? copy.liftedToLayer : copy.duplicatedArea, false);
  }
  if (changes.length === 0) return reply(copy.noChange);
  const cleaned = changes.length === 2 && changes.some(change => change.kind === 'denoise' && change.from === 0);
  const sharpened = changes.length === 1 || cleaned ? changes.find(change => change.kind === 'sharpen' && change.from === 0) : undefined;
  const undone = sharpened ? after.operations.map(blurToUndo).find(blur => blur !== null) : undefined;
  if (undone) {
    const said = copy.blurUndone(undone.blur.kind === 'smear', undone.blur.kind === 'smear' ? undone.blur.length > 7 : undone.blur.radius > 2.2, undone.heldBack);
    return reply(cleaned ? copy.grainFirst(said) : said);
  }
  if (sharpened && cleaned && !/nois|grain/iu.test(repairedInput.text)) return reply(copy.grainFirst(copy.sharpenedALittle));
  if (changes.length === 1 && changes[0]!.kind === 'sharpen' && changes[0]!.to > changes[0]!.from && complainsOfLostFocus(repairedInput.text)) {
    return reply(copy.sharpenedLostFocus(`${capitalise(listed[0]!.words)}, ${amount(changes[0]!)}`));
  }
  if (changes.length === 1 && changes[0]!.kind === 'mark-removal') {
    const { from, to } = changes[0]!;
    return reply(from === 0 ? copy.markRemoved : to > from ? copy.markCleanupWider : copy.markCleanupSofter);
  }
  if (changes.length === 1 && changes[0]!.kind === 'denoise' && changes[0]!.from === 0 && changes[0]!.to > 0 && askedJpegRepair) {
    return reply(input.jpegGridDetected === false ? copy.jpegSquaresNotFound(amount(changes[0]!)) : copy.jpegSquaresCleaned);
  }
  if ((target === 'subject' || target === 'hair') && changes.every(change => change.kind === 'color-range' || change.kind === 'recolor')) {
    const recolor = requests?.[0]?.recolor ?? readSubjectRecolorFollowUp(input.text);
    if (recolor) {
      if (target === 'hair') return reply(`Made the hair ${recolor.destinationText}.`, false);
      return reply(ofMainProduct ? copy.mainProductRecolored(recolor.destinationText) : copy.surfaceRecolored(recolor.destinationText), false);
    }
  }
  const cast = readColourCastRequest(repairedInput.text);
  if (cast) {
    const colourChanges = changes.filter(change => change.kind === 'temperature');
    const details = singleIntentListed
      .map(item => `${item.words} ${amount({ ...item.change, to: item.change.to - item.change.from })}`)
      .join(', ');
    const small = colourChanges.every(change => Math.abs(change.to - change.from)
      <= (change.field === 'temperaturePermille' ? CAST_SMALL_TEMPERATURE : CAST_SMALL_TINT));
    return reply(small ? copy.smallCastCorrection(cast, details) : copy.correctedColour(details));
  }
  const correctionKind = autoCorrectionKind(repairedInput.text);
  // Ask looked for the side itself, so the answer says which one it was.
  if ((target === 'left' || target === 'right') && changes.length === 1 && changes[0]!.field === 'exposureMilliEv' && changes[0]!.from === 0 && changes[0]!.to > 0
    && (correctionKind || readMeasuredWish(repairedInput.text) === 'even')) return reply(copy.sideLit(target), false);
  if (correctionKind) {
    const tempMag = Math.abs(changes.find(item => item.field === 'temperaturePermille')?.to ?? 0);
    const filtered = listed.filter(item => !(item.change.field === 'tintPermille' && Math.abs(item.change.to) <= 45 && tempMag >= 80));
    const details = (filtered.length > 0 ? filtered : listed).map(item => `${item.words} ${amount(item.change)}`).join(', ');
    const describe = correctionKind === 'light' ? copy.correctedLight : correctionKind === 'colour' ? copy.correctedColour : copy.corrected;
    if (correctionKind === 'colour' && changes.every(change => change.scope.kind === 'region')) {
      return reply(copy.correctedAreaColour(details), false);
    }
    return reply(input.requestedScope?.kind === 'region' && changes.every(change => change.scope.kind === 'whole-photo')
      ? `${describe(details)}. ${copy.wholePhotoCorrection}` : describe(details));
  }
  if (target && changes.length === 1 && changes[0]!.field === 'saturationPermille' && changes[0]!.to === -1000) {
    return reply(CREATIVE_ASSIGNMENT_STEPS_V1.monochrome.label!);
  }
  const requestedSide = target ?? readDraftScopeFollowUpV1(repairedInput.text, 'local');
  const backdropSide = requestedSide === 'left' || requestedSide === 'right' || requestedSide === 'top' || requestedSide === 'bottom'
    ? TARGET_LABEL[requestedSide] : undefined;
  const backgroundFillReplaced = (
    target === 'background'
    || backdropSide !== undefined
    || (requests?.length === 1 && requests[0]!.target === 'background')
    // A subject correction moves the same fill onto the background around the newly confirmed subject.
    || readSubjectCorrectionV1(input.text) !== null
  )
    && changes.some(change => change.kind === 'color-fill' && change.scope.kind === 'region')
    && changes.every(change => change.scope.kind === 'region');
  if (backgroundFillReplaced) {
    const fillOp = after.operations.find(op => {
      if (op.kind !== 'color-fill' || op.scope.kind !== 'region') return false;
      const regionId = op.scope.regionId;
      return changes.some(change => change.kind === 'color-fill' && change.scope.kind === 'region' && change.scope.regionId === regionId);
    });
    if (fillOp && fillOp.kind === 'color-fill') {
      const label = describeRequestedFillV1(input.text, fillOp.redByte, fillOp.greenByte, fillOp.blueByte, fillOp.transparentPermille);
      const pct = Math.round(fillOp.opacityPermille / 10);
      return reply(copy.backgroundReplaced(label, pct, backdropSide), false);
    }
  }
  if (!follow && target === 'background' && requests?.length === 1
    && changes.some(change => change.field === 'exposureMilliEv' && change.to > change.from)
    && changes.some(change => change.field === 'saturationPermille' && change.to < change.from)) {
    return reply(copy.backgroundWhitened);
  }
  if (!follow && target === 'subject' && requests?.length === 1
    && changes.some(change => change.field === 'contrastPermille' && change.to > change.from)
    && changes.some(change => change.field === 'vibrancePermille' && change.to > change.from)
    && changes.some(change => change.field === 'shadowsPermille' && change.to > change.from)) {
    return reply(copy.subjectStandOut);
  }
  const changedRegionIds = [...new Set(changes.flatMap(change => change.scope.kind === 'region' ? [change.scope.regionId] : []))];
  if (!follow && requests?.length === 2 && changedRegionIds.length === 2
    && changedRegionIds.every(id => after.regions.find(regionItem => regionItem.regionId === id)?.provenance === 'local-match')
    && changes.some(change => change.field === 'exposureMilliEv' && change.to < change.from)
    && changes.some(change => (change.field === 'contrastPermille' || change.field === 'vibrancePermille') && change.to > change.from)) {
    return reply(copy.subjectPopped);
  }
  const toggle = changes.find(change => change.kind === 'invert');
  if (toggle && changes.length === 1) return reply(toggle.to === 1 ? copy.inverted : copy.inversionRemoved);
  if (changes.every(change => change.kind === 'straighten')) {
    const op = after.operations.find(item => item.kind === 'straighten' && item.scope.kind === 'whole-photo');
    const toAngle = op?.kind === 'straighten' ? op.angleMillidegrees : 0;
    const toTip = op?.kind === 'straighten' ? (op.tipMillidegrees ?? 0) : 0;
    if (toAngle === 0 && toTip === 0) return reply(copy.backToPhoto);
    if (toTip === 0) return reply(copy.straightened(formatStraightenDegreesV1(toAngle)));
    if (toAngle === 0) return reply(copy.straightenedUpright(formatStraightenDegreesV1(toTip)));
    return reply(copy.straightenedAndUpright(formatStraightenDegreesV1(toAngle), formatStraightenDegreesV1(toTip)));
  }
  // Centring or a shadow drafted with a new background: the reply names both.
  const newFill = changes.some(change => change.kind === 'color-fill' && change.scope.kind === 'region') ? findSubjectBackdropV1(after) : null;
  const onNewBackground = (sentence: string) => newFill
    ? `${copy.backgroundReplaced(describeRequestedFillV1(input.text, newFill.redByte, newFill.greenByte, newFill.blueByte, newFill.transparentPermille))} ${sentence}` : sentence;
  const frameOp = after.operations.find(op => op.kind === 'frame-subject');
  if (frameOp && frameOp.kind === 'frame-subject' && changes.some(change => change.kind === 'frame-subject')) {
    if (frameOp.squarePixels !== undefined) {
      const onWhite = sizedProductFrameOnWhiteV1(after);
      const sentence = copy.squareProductFrame(frameOp.squarePixels, frameOp.marginPermille / 10, onWhite);
      return reply(onWhite ? sentence : onNewBackground(sentence), false);
    }
    return reply(onNewBackground(frameOp.square === 1 ? copy.extendedSquareBackdrop : copy.framedEvenMargin), false);
  }
  const shadowOp = after.operations.find(op => op.kind === 'floor-shadow');
  if (shadowOp && shadowOp.kind === 'floor-shadow' && changes.some(change => change.kind === 'floor-shadow')) {
    if (shadowOp.softnessPermille !== undefined) {
      const previous = before.operations.find(op => op.kind === 'floor-shadow');
      if (previous?.kind === 'floor-shadow') {
        const previousSoftness = previous.softnessPermille ?? DEFAULT_SHADOW_SOFTNESS_V1;
        if (shadowOp.softnessPermille !== previousSoftness) {
          return reply(shadowOp.softnessPermille > previousSoftness ? copy.contactShadowSofter : copy.contactShadowSharper, false);
        }
        return reply(shadowOp.strengthPermille > previous.strengthPermille ? copy.contactShadowDarker : copy.contactShadowLighter, false);
      }
      return reply(onNewBackground(copy.contactShadowAdded), false);
    }
    return reply(onNewBackground(copy.addedFloorShadow), false);
  }
  if (!shadowOp && changes.every(change => change.kind === 'floor-shadow')) return reply(copy.shadowTakenOff, false);
  const cropChanges = changes.filter(change => change.kind === 'crop');
  if (cropChanges.length > 0) {
    const afterCrop = findWholePhotoCropV1(after);
    const uncropped = !afterCrop || (afterCrop.leftPixels === 0 && afterCrop.topPixels === 0 && afterCrop.rightPixels === 0 && afterCrop.bottomPixels === 0);
    const cropIntent = readCropIntentV1(repairedInput.text);
    const newHeight = afterCrop?.outputHeightPixels ?? 0, outputEdge = newHeight > 0 ? 0 : afterCrop?.outputSquarePixels ?? 0;
    const beforeCrop = findWholePhotoCropV1(before);
    const isFrameNew = (['leftPixels', 'topPixels', 'rightPixels', 'bottomPixels'] as const).some(side => (beforeCrop?.[side] ?? 0) !== (afterCrop?.[side] ?? 0));
    const frameWords = outputEdge > 0 ? copy.croppedSquarePixels(outputEdge) : uncropped ? copy.cropRemoved
      : !cropIntent && readCropToAreaIntentV1(repairedInput.text, true) ? copy.croppedToArea
      : cropIntent?.kind === 'instagram' ? copy.croppedInstagram(afterCrop.aspectWidth || 1, afterCrop.aspectHeight || 1)
        : cropIntent?.kind === 'tighter' || (follow && (follow.kind === 'more' || follow.kind === 'much-more' || follow.kind === 'double'))
          ? copy.croppedTighter(cropIntent?.kind === 'tighter' ? cropIntent.scale === 'small' : Boolean(follow?.small))
          : cropIntent?.kind === 'wider' || (follow && (follow.kind === 'less' || follow.kind === 'much-less' || follow.kind === 'half'))
            ? copy.croppedWider(cropIntent?.kind === 'wider' ? cropIntent.scale === 'small' : Boolean(follow?.small))
            : afterCrop.aspectWidth > 0 && afterCrop.aspectHeight > 0 ? copy.croppedAspect(afterCrop.aspectWidth, afterCrop.aspectHeight)
              : copy.cropped;
    const sizeWords = newHeight > 0 ? copy.resizedTo(afterCrop!.outputSquarePixels!, newHeight) : null;
    const cropWords = sizeWords === null ? frameWords : isFrameNew ? `${frameWords} and ${lower(sizeWords)}` : sizeWords;
    if (cropChanges.length === changes.length) {
      const cropPart: CreativeAssignmentReplyPartV1 = Object.freeze({
        quality: copy.cropQuality,
        direction: cropIntent?.kind === 'wider' || (follow && (follow.kind === 'less' || follow.kind === 'much-less' || follow.kind === 'half')) ? 'less' : 'more',
      });
      return reply(cropWords, true, Object.freeze([cropPart]));
    }
    const keptColor = changes.some(change => change.kind === 'color-range') ? keptColorOfV1(after.operations.find(operation => operation.kind === 'color-range') ?? {}) : null;
    if (singleIntentListed.length > 0 || keptColor) {
      const said = capitalise(joinWords([...singleIntentListed.map(item => item.words), ...(keptColor ? [copy.onlyColorShort(keptColor.slice(0, -1))] : []), ...(sizeWords !== null && isFrameNew ? [lower(frameWords), lower(sizeWords)] : [lower(cropWords)])], 'and'));
      return reply(sizeWords !== null && saysSharpenBeforeSizeV1(splitLocalCreativeAssignmentSubmissionV1(repairedInput.text)) ? `${said}. ${copy.resizedBeforeSharpening}` : said);
    }
  }
  const colours = changes.filter(change => change.kind === 'color-range');
  const split = changes.find(change => change.kind === 'split-tone');
  const named = follow ? null : creativeAssignmentNamedTreatmentV1(repairedInput.text);
  // A recipe is named only when the draft made it: "warmer and a vintage film look" drafts the warmth alone, and
  // calling that "Vintage feel" would claim the part Ask could not do.
  const allSpecs = Object.values(CREATIVE_ASSIGNMENT_STEPS_V1);
  const recipeSpecs = named?.kind === 'recipe'
    ? (() => {
      const exact = allSpecs.find(item => item.label === named.label);
      if (exact) return [exact];
      for (const firstSpec of allSpecs) {
        if (!firstSpec.label) continue;
        for (const secondSpec of allSpecs) {
          if (!secondSpec.label || firstSpec.label === secondSpec.label) continue;
          if (named.label === `${firstSpec.label} and ${lower(secondSpec.label)}`) return [firstSpec, secondSpec];
        }
      }
      return [];
    })()
    : [];
  const recipeSpec = recipeSpecs[0];
  // A step already at its limit changes nothing and still belongs to the recipe; an operation the draft lacks does not.
  const recipeMade = recipeSpecs.length === 0
    || recipeSpecs.every(spec => spec.steps.every(([kind]) => input.after.operations.some(operation => operation.kind === kind)));
  if (colours.length > 0 || (split && !(named?.kind === 'recipe' && recipeMade) && !listed.some(item => item.reduction))) {
    const descriptions = listed.map(item => `${capitalise(item.words)}, ${amount(item.change)}`);
    const colourTarget = listed.length === 0 && !split ? target ?? undefined : undefined;
    const kept = keptColorOfV1(input.after.operations.find(operation => operation.kind === 'color-range') ?? {});
    if (kept) return reply([...descriptions, copy.onlyColor(kept.slice(0, -1))].join('; '), true);
    for (const range of COLOR_RANGES) {
      const fields = colours.filter(change => change.field.startsWith(range));
      if (fields.length === 0) continue;
      const satField = fields.find(change => change.field.includes('Saturation'));
      const lightField = fields.find(change => change.field.includes('Lightness'));
      if (fields.length === 2 && satField && lightField && satField.to > 0 && lightField.to < 0) {
        descriptions.push(copy.colorRange(range, 'richer and deeper', amount(satField), satField.scope.kind === 'region', colourTarget));
        continue;
      }
      const details = fields.map(change => {
        const label = change.field.includes('Hue') ? (change.to < 0 ? 'hue shifted cooler' : 'hue shifted warmer')
          : change.field.includes('Lightness') ? (change.to > 0 ? 'brighter' : 'darker') : change.to > 0 ? 'richer' : 'less saturated';
        return copy.colorRange(range, label, amount(change), change.scope.kind === 'region', colourTarget);
      });
      descriptions.push(...details);
    }
    if (split) descriptions.push(copy.splitTone(split.to < 0, percentText(Math.abs(split.to) / 1000)));
    return reply(descriptions.join('; '), colourTarget === undefined);
  }
  const share = readLookShareV1(repairedInput.text)?.share, atShare = share === undefined ? '' : `, ${percentText(share)}`;
  if (named?.kind === 'look' && named.look.operations) return reply(`${copy.look(named.look.label)}${atShare}`);
  if (named?.kind === 'recipe' && recipeMade) {
    const forward = recipeSpec ? recipeSpec.steps.some(([, field, step]) => changes.some(item => item.field === field
      && Math.sign(item.to - item.from) === Math.sign(step))) : true;
    const film = named.label === CREATIVE_ASSIGNMENT_STEPS_V1.monochrome.label && /\bfilm\b/iu.test(repairedInput.text) ? creativeAssignmentLookV1('bw-film') : null;
    // Only words that ask for less may be answered with the opposite label ("less pop" → "Less pop"); "make it pop" never is.
    const asksForLess = /\b(?:less|reduce|lower|tone(?:d)?\s+(?:it\s+)?down|weaker|undo|too\s+(?:much|strong|far|harsh|heavy))\b/iu.test(repairedInput.text);
    const said = forward ? named.label : asksForLess ? REVERSED_RECIPES[named.label] ?? named.label : copy.recipeEased(named.label);
    return reply(film && forward ? `${said}${atShare}. ${copy.filmInLooks(film.label)}` : `${said}${atShare}`);
  }
  if (singleIntentListed.length === 0) return reply(copy.noChange);
  if (!follow && target === 'background' && input.backgroundAlreadySoft === true
    && isBackgroundBlurOnlyRequestV1(repairedInput.text, 'local')
    && singleIntentListed.length === 1 && singleIntentListed[0]!.change.kind === 'gaussian-blur') {
    return reply(copy.alreadySoftBackground(amount(singleIntentListed[0]!.change)), false);
  }
  const lessColor = /\bless (yellow|orange|blue|green|magenta|pink)\b/iu.exec(repairedInput.text)?.[1]?.toLowerCase();
  if (lessColor && singleIntentListed.length === 1) return reply(`${copy.lessColor(lessColor)}, ${amount(singleIntentListed[0]!.change)}`);
  // Looks in several places each say where they went.
  const placeOf = ({ change }: Phrase): string | null => {
    const regionId = change.scope.kind === 'region' ? change.scope.regionId : null;
    if (regionId === null) return '';
    const place = after.regions.find(item => item.regionId === regionId) ?? before.regions.find(item => item.regionId === regionId);
    const named = place?.provenance === 'local-match' ? input.targetForRegion?.(place) : null;
    return named ? ` on ${TARGET_LABEL[named]}` : null;
  };
  const places = singleIntentListed.map(placeOf);
  if (new Set(places).size > 1 && places.every(place => place !== null)) {
    const groups = [...new Set(places)].map(place => `${joinWords(singleIntentListed.filter((_, index) => places[index] === place).map(item => item.words), 'and')}${place}`);
    return reply(capitalise(joinWords(groups, 'and')), false);
  }
  if (singleIntentListed.length === 1 && (!singleIntentListed[0]!.reduction || (singleIntentListed[0]!.change.kind === 'gaussian-blur' && singleIntentListed[0]!.change.to > 0))) return reply(`${capitalise(singleIntentListed[0]!.words)}, ${amount(singleIntentListed[0]!.change)}`);
  return reply(capitalise(joinWords(singleIntentListed.map(item => item.words), 'and')));
}

const PLATFORM_NAMES: Readonly<Record<string, string>> = { ebay: 'eBay', tiktok: 'TikTok' };
const WHY_PHOTO_WISH: Readonly<Record<WhyQualityV1, string>> = {
  gray: 'more vivid', dark: 'brighter', bright: 'darker', yellow: 'cooler', blue: 'warmer', green: 'less green overall', pink: 'less magenta overall', blurry: 'sharper',
};

/** What to say to plain questions about Ask, saving, why the photo looks off, platforms or likeness. Null for any other words. */
export function describeAskQuestionV1(wording: string): string | null {
  const platform = /\b(?:for|on|to|in) (instagram|facebook|etsy|ebay|amazon|pinterest|tiktok)\b/iu.exec(wording)?.[1];
  if (platform && /^\W*(?:can|could|is|will|does|would|how)\b/iu.test(wording)) return CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestPlatform(PLATFORM_NAMES[platform.toLowerCase()] ?? capitalise(platform.toLowerCase()));
  if (/\b(?:look|looks|looking|match|matches|same|style|be) (?:just |more |exactly )?(?:like|as|of) (?:(?:this|that)(?= *[.!?]*$)|(?:the|my|our|that|this|another|an?) (?:other )?(?:photo|picture|image|one|pic|shot)s?\b)/iu.test(wording)) return CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestLikeness;
  const spoken = stripConversationalEdgesV1(repairAskSpellingV1(wording).text);
  if (/^(?:what can (?:you|i|it) do(?: here| with (?:this|it|(?:the|this|my) (?:photo|image|picture)))?|what does (?:this|it) do|what can i ask(?: here| you)?|how does (?:this|it) work|how (?:do|can) i use (?:this|it))$/u.test(spoken)) {
    return CREATIVE_ASSIGNMENT_REPLY_COPY_V1.askCapabilities;
  }
  if (/^(?:how|where) (?:do|can) i (?:save|export|download|share)(?: (?:it|this|a copy|(?:the|this|my) (?:photo|image|picture|work|file)))?(?: as (?:an? )?(?:jpe?g|png|webp|pdf|heic|tiff?|file|image|photo|picture))?(?: (?:to|on) (?:my |this )?(?:computer|device|mac|pc|desktop|downloads?|disk|drive|folder))?$/u.test(spoken)) {
    return CREATIVE_ASSIGNMENT_REPLY_COPY_V1.askHowToSave;
  }
  // The photo's host answers from what it measured (`answerWhyV1`); this stands where nothing could be measured.
  const why = readWhyQuestionV1(wording);
  if (why) return CREATIVE_ASSIGNMENT_REPLY_COPY_V1.askWhyPhotoLooks(WHY_PHOTO_WISH[why.quality]);
  return null;
}

/** Whether a hint names the editor command or on-device alternative that does the job, so it beats the generic refusal. */
export function isNearestToolReplyV1(text: string): boolean {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  return ([
    copy.nearestSize, copy.nearestLogo, copy.nearestTextFrame, copy.nearestExport, copy.nearestLayer, copy.nearestResize, copy.nearestCrop,
    ...Object.values(NEAREST_ON_DEVICE_COPY),
  ] as readonly string[]).includes(text);
}

/**
 * The reply when a request changed nothing: what to ask instead, for the cases Ask can say something
 * useful about. Null when the surface's own refusal copy already says it (a duplicate, a target, a
 * number out of range).
 */
function nearestCapabilityCopy(wording: string, inArea = false): string | null {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  // The Restore Old Photo button says it.
  if (isOldPhotoRequest(stripConversationalEdgesV1(wording))) return null;
  const engineFallback = describeImageEngineFallback(wording);
  if (engineFallback) return engineFallback;
  if (isCompositeIntegrationRequestV1(wording)) return copy.nearestCompositeEngine;
  if (isStraightenRequestV1(wording)) return copy.noStraightenLine;
  const nearestOnDevice = describeNearestOnDeviceV1(wording);
  if (nearestOnDevice) return nearestOnDevice;
  // With nothing marked, “it” is the photo or the product in it.
  if (!inArea && (/\b(?:make|making) (?:it|this|(?:the|this|my) (?:photo|image|picture)) (?:a (?:little )?(?:bit )?|much |slightly )?(?:bigger|smaller|larger)\b/iu.test(wording) || /^\W*(?:(?:a (?:bit|little)|much) )?(?:bigger|smaller|larger)\W*$/iu.test(wording))) return copy.nearestSize;
  // Moving or resizing part of the photo by words is not built; a lifted layer can be moved by hand.
  if (/\b(?:move|drag|nudge|reposition)\b|\b(?:make|making) (?:it|this|that|the \w+) (?:a (?:bit|little) )?(?:bigger|smaller|larger)\b|^\W*(?:(?:a (?:bit|little)|much) )?(?:bigger|smaller|larger)\W*$/iu.test(wording)) return copy.nearestMoveResize;
  if (/\b(?:crop|rotate|straighten|horizon|flip|aspect|square|16:9|4:5)\b/iu.test(wording)) return copy.nearestCrop;
  const repairedWording = repairAskSpellingV1(wording).text;
  if (!/\b(?:don'?t|do not|never)(?:\s+want(?:\s+to)?)?\s+(?:remove|erase|delete|take|get rid of)\b/iu.test(repairedWording)
    && !/\blayers?\b/iu.test(repairedWording)
    && (/\b(?:remove|erase|delete|heal|clone|blemish|spot|acne|wires?|power ?lines?|cables?|distraction|watermark|get rid of)\b|\btake (?:(?:the|that|this|a|my) )?[\p{L}'’-]+(?: [\p{L}'’-]+){0,3} (?:out|away)\b/iu.test(repairedWording))) return copy.nearestRetouch;
  if (/\b(?:add|put|place|insert)\b.*\blogos?\b/iu.test(wording)) return copy.nearestLogo;
  if (/\b(?:text|caption|title|logo|border|frame)\b|\b(?:add|put|write|type)\b.*\bwords?\b|\ba words? on (?:it|this|the photo)\b|\bwrite on (?:it|this|the photo)\b/iu.test(wording)) return copy.nearestTextFrame;
  const spoken = stripConversationalEdgesV1(wording);
  if (/^(?:export|save|download)\b(?!.*\b(?:resize|upscale|downscale|resolution|dpi)\b)/iu.test(spoken)) {
    // Multi-photo batch exports belong to Convert Photos; never tell the person to use single-photo Export for Web.
    if (sureToolIdForAsk(normalizeEverydayCommandWordsV1(spoken)) === 'editor.file.convert-photos') return null;
    return copy.nearestExport;
  }
  if (!/\b(?:don'?t|do not|never)\b/iu.test(spoken)
    && /\b(?:delete|remove|duplicate|copy|hide|show|rename|merge|flatten|add|new|lock|unlock)\b.*\blayers?\b/iu.test(spoken)) return copy.nearestLayer;
  const question = describeAskQuestionV1(wording);
  if (question) return question;
  if (/\b(?:resize|upscale|downscale|resolution|dpi|export|save as|jpeg|png|webp)\b/iu.test(wording)) return copy.nearestResize;
  return null;
}

export function describeCreativeAssignmentHintV1(input: Readonly<{
  unserved: readonly Readonly<{ wording: string; support: CreativeAssignmentSupportV1; operation?: CreativeAssignmentOperationValueV1 | null; scope?: CreativeAssignmentScopeV1 }>[];
  conversation: CreativeAssignmentConversationV1 | null;
  requestText?: string;
}>): CreativeAssignmentReplyV1 | null {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  const notUnderstood = notUnderstoodFor(input.unserved);
  const hint = (reason: Extract<CreativeAssignmentReplyV1, { kind: 'hint' }>['reason'], text: string): CreativeAssignmentReplyV1 => Object.freeze({ kind: 'hint', reason, text });
  if ((input.requestText && isUndressingWish(input.requestText))
    || input.unserved.some(clause => isUndressingWish(clause.wording))) {
    return hint('not-understood', copy.personColorOnly);
  }
  const engineFallback = input.requestText && describeImageEngineFallback(input.requestText);
  if (engineFallback && input.unserved.some(clause => clause.support === 'unsupported' || clause.support === 'guided')) return hint('not-understood', engineFallback);
  for (const clause of input.unserved) {
    if (clause.support === 'unsupported' && clause.operation?.kind === 'color-range') {
      const requested = readColorTreatment(clause.wording);
      const range = COLOR_RANGES.find(name => Object.keys(requested?.deltas ?? {}).some(field => field.startsWith(name)));
      if (range) return hint('not-understood', copy.absentColor(range === 'yellows' ? 'yellow or orange' : range.slice(0, -1)));
    }
    if (clause.support === 'guided' && clause.operation?.kind === 'vignette') return hint('not-understood', copy.vignetteWholePhoto);
    if (clause.support === 'guided' && (clause.operation?.kind === 'crop' || clause.operation?.kind === 'straighten')
      && readDraftScopeFollowUpV1(clause.wording, 'local') !== null) return hint('not-understood', copy.geometryWholePhoto);
    if (clause.support === 'guided' && autoCorrectionKind(clause.wording) === 'colour') return hint('needs-area', copy.noAreaColourCorrection);
    const follow = creativeAssignmentFollowUpV1(clause.wording);
    const changesOf = (change: Readonly<{ before: CreativeAssignmentGraphV1; after: CreativeAssignmentGraphV1 }> | null | undefined) => {
      const before = change ? parseCreativeAssignmentGraphV1(change.before) : null, after = change ? parseCreativeAssignmentGraphV1(change.after) : null;
      return before && after ? creativeAssignmentFieldChangesV1(before, after) : [];
    };
    const changes = changesOf(input.conversation?.lastChange);
    if (follow?.kind === 'undo' || follow?.kind === 'first' || follow?.kind === 'reset') {
      const stepChange = follow.kind === 'first' ? input.conversation?.firstStep : input.conversation?.lastStep;
      if (changesOf(stepChange).length > 0) continue;
      return changes.length > 0 ? hint('already-kept', copy.alreadyKept) : hint('nothing-to-undo', /\bnever ?mind\b/iu.test(clause.wording) ? copy.leftAsIs : copy.nothingToUndo);
    }
    if (follow) {
      if (changes.length === 0) return hint('no-last-change', copy.noLastChange);
      const listed = phrases(changes, false);
      const qualities = [...new Set(listed.map(item => item.part.quality))];
      if (clause.support === 'needs-clarification' && qualities.length > 1) {
        const moreLike = follow.kind === 'more' || follow.kind === 'much-more' || follow.kind === 'double';
        return Object.freeze({
          kind: 'hint' as const,
          reason: 'which-quality' as const,
          text: copy.whichQuality(moreLike ? 'more' : 'less', qualities),
          choices: whichQualityChoices(listed, moreLike),
        });
      }
      continue;
    }
    const named = creativeAssignmentNamedTreatmentV1(clause.wording);
    if (named?.kind === 'look' && !named.look.operations) return hint('look-elsewhere', copy.lookElsewhere(named.look.label));
    if (clause.support === 'unsupported' || clause.support === 'guided') {
      return hint('not-understood', nearestCapabilityCopy(clause.wording, clause.scope?.kind === 'region') ?? notUnderstood);
    }
  }
  return null;
}

/** The plain refusal, naming examples that work where the request was asked: a marked area or the whole photo. */
function notUnderstoodFor(unserved: readonly Readonly<{ scope?: CreativeAssignmentScopeV1 }>[]): string {
  return unserved.some(clause => clause.scope?.kind === 'region')
    ? CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstoodInArea : CREATIVE_ASSIGNMENT_REPLY_COPY_V1.notUnderstood;
}

type HintReason = Extract<CreativeAssignmentReplyV1, { kind: 'hint' }>['reason'];
const hintOf = (reason: HintReason, text: string): CreativeAssignmentReplyV1 => Object.freeze({ kind: 'hint', reason, text });

/**
 * MAGIC1 L2 item 2: the hint when no clause of a request could change the draft and the more specific
 * answers above have nothing to say. Never null: a request Ask cannot do always gets an answer, and
 * the draft already on the photo stays as it is.
 */
export function describeCreativeAssignmentFallbackHintV1(unserved: readonly Readonly<{ support: CreativeAssignmentSupportV1; wording?: string; scope?: CreativeAssignmentScopeV1 }>[]): CreativeAssignmentReplyV1 {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  const targetClause = unserved.find(clause => clause.support === 'needs-target');
  if (targetClause?.wording && autoCorrectionKind(targetClause.wording) === 'colour') {
    return hintOf('needs-area', copy.pointForColourCast);
  }
  if (targetClause?.wording && readSubjectBackgroundRequest(targetClause.wording, 'local')?.some(request => request.protectMarkedLettering)) {
    return hintOf('needs-area', copy.protectLettering);
  }
  if (targetClause?.wording && readSubjectBackgroundRequest(targetClause.wording, 'local')?.some(request => request.recolor?.namesPart || request.target !== 'hair' && request.recolor?.person?.whose)) {
    return hintOf('needs-area', copy.markPartToRecolor);
  }
  if (targetClause && typeof targetClause.wording === 'string'
    && readSubjectBackgroundRequest(targetClause.wording, 'local')?.some(request => request.target === 'hair')) {
    return hintOf('needs-area', copy.noHairFound);
  }
  // Only a request the on-device face mask serves has looked for a face; other face words ask for the drag.
  if (targetClause && typeof targetClause.wording === 'string'
    && readSubjectBackgroundRequest(targetClause.wording, 'local')?.some(request => request.target === 'face')) {
    return hintOf('needs-area', copy.noFaceFound);
  }
  const correction = typeof targetClause?.wording === 'string' ? readSubjectCorrectionV1(targetClause.wording) : null;
  if (correction) return hintOf('needs-area', copy.confirmNamedSubject(correction.subject));
  const thing = typeof targetClause?.wording === 'string' ? namedThingV1(targetClause.wording) : null;
  if (thing) return hintOf('needs-area', copy.pickNamedObject(thing));
  if (targetClause && typeof targetClause.wording === 'string'
    && readSubjectBackgroundRequest(targetClause.wording, 'local')?.some(request => request.target === 'subject' || request.target === 'background')) {
    return hintOf('needs-area', copy.confirmSubject);
  }
  if (targetClause) {
    const canDraftInArea = !!targetClause.wording && canDraftCreativeAssignmentInRegionV1(targetClause.wording);
    // Marking an area would not help a request no area can serve: say what can be done instead.
    const nearest = targetClause.wording && !canDraftInArea ? nearestCapabilityCopy(targetClause.wording) : null;
    if (nearest) return hintOf('not-understood', nearest);
    const part = canDraftInArea ? readPlacedWish(targetClause.wording!)?.place?.replace(/\bmy\b/gu, 'your') ?? readCreativeAssignmentTargetPartV1(targetClause.wording!) : null;
    return hintOf('needs-area', part ? copy.dragOverPart(part) : copy.needsArea);
  }
  if (unserved.some(clause => clause.support === 'needs-clarification')) return hintOf('unclear', copy.unclear);
  const nearest = unserved.map(clause => clause.wording ? nearestCapabilityCopy(clause.wording, clause.scope?.kind === 'region') : null).find(Boolean);
  return hintOf('not-understood', nearest ?? notUnderstoodFor(unserved));
}

/** Summarizes what the active draft has changed relative to `baseline` in one plain sentence without altering the draft. */
export function describeCreativeAssignmentInspectionV1(
  baseline: CreativeAssignmentGraphV1 | null,
  current: CreativeAssignmentGraphV1,
  targetForRegion?: (region: CreativeAssignmentRegionV1) => DraftScopeRegionTargetV1 | null,
): CreativeAssignmentReplyV1 {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  const cur = parseCreativeAssignmentGraphV1(current);
  if (!cur) return hintOf('already-there', copy.inspectedNone);
  const base = (baseline ? parseCreativeAssignmentGraphV1(baseline) : null)
    ?? { ...cur, operations: [], regions: [], protection: null };
  const changes = creativeAssignmentFieldChangesV1(base, cur);
  if (changes.length === 0) return hintOf('already-there', copy.inspectedNone);
  const scopeSuffix = (scope: CreativeAssignmentScopeV1): string => {
    if (scope.kind !== 'region') return '';
    const region = cur.regions.find(r => r.regionId === scope.regionId) ?? base.regions.find(r => r.regionId === scope.regionId);
    const target = region?.provenance === 'local-match' ? targetForRegion?.(region) ?? null : null;
    return target ? ` on ${TARGET_LABEL[target]}` : ' in the selected area';
  };
  const items: string[] = [];
  for (const item of phrases(changes, false)) {
    items.push(`${item.words} (${amount(item.change)})${scopeSuffix(item.change.scope)}`);
  }
  for (const change of changes.filter(c => c.kind === 'color-range')) {
    const range = COLOR_RANGES.find(r => change.field.startsWith(r));
    if (range) items.push(`${range} (${amount(change)})${scopeSuffix(change.scope)}`);
  }
  const split = changes.find(c => c.kind === 'split-tone');
  if (split) items.push(lower(copy.splitTone(split.to < 0, percentText(Math.abs(split.to) / 1000))));
  if (changes.some(c => c.kind === 'crop')) {
    const curCrop = findWholePhotoCropV1(cur);
    const outputEdge = curCrop?.outputSquarePixels ?? 0;
    if (curCrop?.outputHeightPixels) items.push(lower(copy.resizedTo(outputEdge, curCrop.outputHeightPixels)));
    else if (outputEdge > 0) items.push(lower(copy.croppedSquarePixels(outputEdge)));
    else if (curCrop && (curCrop.leftPixels > 0 || curCrop.topPixels > 0 || curCrop.rightPixels > 0 || curCrop.bottomPixels > 0)) {
      items.push(curCrop.aspectWidth > 0 && curCrop.aspectHeight > 0 ? lower(copy.croppedAspect(curCrop.aspectWidth, curCrop.aspectHeight)) : lower(copy.cropped));
    }
  }
  return hintOf('already-there', copy.inspected(joinWords(items.length > 0 ? items : [lower(copy.noChange)], 'and')));
}

/**
 * MAGIC1 L2 item 4: the hint when a request Ask understood leaves the draft exactly as it is — "more"
 * once a value is at the edge of its admitted range (`.codex/cp2-runtime-and-capabilities.md` § 2), or
 * a value it already has. Names the qualities that are at their edge, so the person knows why.
 */
export function describeCreativeAssignmentUnchangedHintV1(operations: readonly CreativeAssignmentOperationValueV1[]): CreativeAssignmentReplyV1 {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  if (operations.some(operation => operation.kind === 'color-fill' && operation.opacityPermille === 1000)) {
    return hintOf('at-limit', copy.backgroundAtFullStrength);
  }
  const qualities: string[] = operations.some(operation => operation.kind === 'invert') ? [copy.inversion] : [];
  for (const operation of operations) {
    const values = operation as unknown as Readonly<Record<string, number>>;
    for (const field of CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1[operation.kind]) {
      const range = CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1[operation.kind]?.find(([name]) => name === field);
      const value = values[field];
      const quality = operation.kind === 'recolor' ? RECOLOR_WORDS.quality
        : FIELD_WORDS[field]?.quality ?? (operation.kind === 'color-range' ? COLOR_RANGES.find(range => field.startsWith(range)) : operation.kind === 'split-tone' ? copy.splitToneQuality : undefined);
      if (range && quality && value !== 0 && (value === range[1] || value === range[2]) && !qualities.includes(quality)) qualities.push(quality);
    }
  }
  return qualities.length > 0 ? hintOf('at-limit', copy.atLimit(qualities)) : hintOf('already-there', copy.alreadyThere);
}

/**
 * MAGIC1 L2 item 3: the reply for a draft that now equals the kept photo. Keep is refused for it.
 * `kept` says the photo already carries kept edits, so the draft is back to those, not to the untouched photo.
 */
export function describeCreativeAssignmentBackToPhotoReplyV1(options: { readonly kept?: boolean; readonly skipped?: readonly string[] } = {}): CreativeAssignmentReplyV1 {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  const text = options.kept === true ? copy.backToKept : copy.backToPhoto;
  const skipped = Object.freeze([...new Set((options.skipped ?? []).map(item => item.trim().replace(/[.!?]+$/u, '').slice(0, 120)).filter(Boolean))]);
  if (skipped.length === 0) return Object.freeze({ kind: 'draft', text, parts: Object.freeze([]) });
  const engineParts = skipped.filter(isCompositeIntegrationRequestV1);
  const otherSkipped = skipped.filter(item => !isCompositeIntegrationRequestV1(item));
  const notes: string[] = [];
  if (engineParts.length > 0) notes.push(copy.skippedNeedsEngine(engineParts));
  if (otherSkipped.length > 0) notes.push(copy.skipped(otherSkipped));
  return Object.freeze({ kind: 'draft', text: `${text.replace(/[.]+$/u, '')}. ${notes.join(' ')}`, parts: Object.freeze([]), skipped });
}

export function describeCreativeAssignmentKeptUndoneReplyV1(): CreativeAssignmentReplyV1 {
  return Object.freeze({ kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone, parts: Object.freeze([]) });
}

/** States what remains applied when an over-budget request produces no new executable change. */
export function describeCreativeAssignmentClauseBudgetHintV1(activeDraftReplyText: string | null): CreativeAssignmentReplyV1 {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  return hintOf('already-there', activeDraftReplyText ? copy.keptEarlierDraft(activeDraftReplyText) : copy.nothingNewApplied);
}

/** A measured no-op leaves the current preview and its Keep decision untouched. */
export function describeBalancedPhotoReplyV1(kind: 'all' | 'light' | 'colour' = 'all'): CreativeAssignmentReplyV1 {
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  return hintOf('already-there', kind === 'light' ? copy.balancedLight : kind === 'colour' ? copy.balancedColour : copy.balancedPhoto);
}

export function describeAlreadySatisfiedReplyV1(text: string, scope?: CreativeAssignmentScopeV1): CreativeAssignmentReplyV1 | null {
  const repaired = repairAskSpellingV1(text);
  const wrap = (reply: CreativeAssignmentReplyV1 | null): CreativeAssignmentReplyV1 | null =>
    reply && repaired.repairs.length > 0
      ? Object.freeze({ ...reply, text: withSpellingRepairs(reply.text, repaired.repairs) })
      : reply;
  const kind = autoCorrectionKind(repaired.text);
  if (kind === 'colour' && scope?.kind === 'region') return wrap(hintOf('already-there', CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedAreaColour));
  if (kind) return wrap(describeBalancedPhotoReplyV1(kind));
  if (isSkyScopeFollowUpV1(repaired.text)) return wrap(hintOf('already-there', CREATIVE_ASSIGNMENT_REPLY_COPY_V1.noSkyFound));
  const copy = CREATIVE_ASSIGNMENT_REPLY_COPY_V1;
  const cropIntent = readCropIntentV1(repaired.text);
  if (cropIntent) return wrap(hintOf('already-there', cropIntent.kind === 'wider' ? copy.alreadyFullFrame : copy.alreadyAspect));
  if (isStraightenRequestV1(repaired.text)) return wrap(hintOf('already-there', copy.alreadyLevel));
  if (isJpegRepairRequest(repaired.text)) return wrap(hintOf('already-there', NO_JPEG_SQUARES_COPY));
  // Only read as already satisfied when the photo still carries the remembered Keep.
  if (readCreativeAssignmentEarlierReferenceV1(repaired.text)?.same) return wrap(hintOf('already-there', copy.alreadyKeptLook));
  switch (creativeAssignmentAlreadySatisfiedKindV1(repaired.text)) {
    case 'bright': return wrap(hintOf('already-there', copy.alreadyBright));
    case 'dark': return wrap(hintOf('already-there', copy.alreadyDark));
    case 'contrast': return wrap(hintOf('already-there', copy.alreadyHighContrast));
    case 'vivid': return wrap(hintOf('already-there', copy.alreadyVivid));
    default: return null;
  }
}

/** A colour-range hue turn of at least 45° moves a finish to another colour name. */
const RECOLOR_HUE_SHIFT_PERMILLE = 250;

/** A typical finish of a colour range after its hue, saturation and lightness moves, for naming the colour it lands on. */
function colorRangeLandingRgb(hueDegrees: number, saturationPermille: number, lightnessPermille: number): [number, number, number] {
  const hue = ((hueDegrees % 360) + 360) % 360;
  const saturation = Math.max(0, Math.min(1, 0.65 * (1 + saturationPermille / 1000)));
  const move = lightnessPermille / 1000;
  const lightness = move < 0 ? 0.45 * (1 + move) : 0.45 + move * 0.55;
  const chroma = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    return Math.round(255 * (lightness - chroma * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [channel(0), channel(8), channel(4)];
}

/** Ranked plain-words summary of a draft's active changes, ordered by visual impact (up to four items, then "+N more"). */
export function describeCreativeAssignmentGraphSummaryV1(
  graph: CreativeAssignmentGraphV1,
  options?: Readonly<{ maxItems?: number; sentence?: boolean; capitalise?: boolean }>,
): string | null {
  const parsed = parseCreativeAssignmentGraphV1(graph) ?? graph;
  if (!parsed || !Array.isArray(parsed.operations)) return null;
  const maxItems = Math.max(1, options?.maxItems ?? 4);
  const byLabel = new Map<string, { impact: number; order: number }>();
  let nextOrder = 0;
  const record = (label: string, impact: number) => {
    if (!label || !(impact > 0)) return;
    const existing = byLabel.get(label);
    if (!existing) {
      byLabel.set(label, { impact, order: nextOrder++ });
      return;
    }
    existing.impact = Math.max(existing.impact, impact) + Math.min(existing.impact, impact) * 0.35;
  };
  const whitenedLocalRegionIds = new Set<string>();
  for (const region of parsed.regions) {
    if (region.provenance !== 'local-match') continue;
    const hasBrighten = parsed.operations.some(
      op => op.scope.kind === 'region' && op.scope.regionId === region.regionId && op.kind === 'exposure' && op.exposureMilliEv > 0,
    );
    const hasDesat = parsed.operations.some(
      op => op.scope.kind === 'region' && op.scope.regionId === region.regionId && op.kind === 'vibrance' && op.saturationPermille < 0,
    );
    if (hasBrighten && hasDesat) {
      whitenedLocalRegionIds.add(region.regionId);
      record('whitened background', 820);
    }
  }
  for (const op of parsed.operations) {
    const regional = op.scope.kind === 'region';
    if (regional && whitenedLocalRegionIds.has(op.scope.regionId) && (op.kind === 'exposure' || op.kind === 'vibrance')) {
      continue;
    }
    const region = regional ? parsed.regions.find(item => item.regionId === op.scope.regionId) : undefined;
    const localRegion = region?.provenance === 'local-match';
    switch (op.kind) {
      case 'color-fill': {
        if (op.opacityPermille <= 0) break;
        const fillLabel = describeColorFillLabelV1(op.redByte, op.greenByte, op.blueByte, op.transparentPermille).toLowerCase();
        record(`${fillLabel} background`, 960 * (op.opacityPermille / 1000));
        break;
      }
      case 'invert':
        if (op.enabled !== false) record('inverted colors', 920);
        break;
      case 'sepia':
        if (op.sepiaPermille > 0) record('sepia', op.sepiaPermille * 0.85);
        break;
      case 'crop':
        if (op.leftPixels > 0 || op.topPixels > 0 || op.rightPixels > 0 || op.bottomPixels > 0 || op.aspectWidth > 0 || (op.outputSquarePixels ?? 0) > 0) {
          record(!op.outputHeightPixels ? 'cropped' : op.aspectWidth > 0 ? 'cropped and resized' : 'resized', 840);
        }
        break;
      case 'straighten':
        if (op.angleMillidegrees !== 0 || (op.tipMillidegrees ?? 0) !== 0) {
          record('straightened', Math.min(780, 260 + Math.max(Math.abs(op.angleMillidegrees), Math.abs(op.tipMillidegrees ?? 0)) / 25));
        }
        break;
      case 'pixelate':
        if (op.blockPixels > 0) record('pixelated', 880);
        break;
      case 'gaussian-blur':
        if (op.stdDevMilliPixels > 0) {
          const label = regional && localRegion ? 'blurred background' : 'blurred';
          record(label, Math.min(860, 320 + op.stdDevMilliPixels / 25));
        }
        break;
      case 'exposure':
        if (op.exposureMilliEv !== 0) {
          record(op.exposureMilliEv > 0 ? 'brighter' : 'darker', Math.abs(op.exposureMilliEv) * 0.45);
        }
        break;
      case 'brightness-contrast':
        if (op.brightnessPermille !== 0) {
          record(op.brightnessPermille > 0 ? 'brighter' : 'darker', Math.abs(op.brightnessPermille) * 1.4);
        }
        if (op.contrastPermille !== 0) {
          record(op.contrastPermille > 0 ? 'more contrast' : 'less contrast', Math.abs(op.contrastPermille) * 1.25);
        }
        break;
      case 'temperature':
        if (op.temperaturePermille !== 0) {
          record(op.temperaturePermille > 0 ? 'warmer' : 'cooler', Math.abs(op.temperaturePermille));
        }
        if (op.tintPermille !== 0) {
          record(op.tintPermille > 0 ? 'more magenta' : 'greener', Math.abs(op.tintPermille) * 0.9);
        }
        break;
      case 'curves': {
        const { blackPermille: bl, toePermille: t, midPermille: m, shoulderPermille: s, whitePermille: w } = op;
        const maxKnot = Math.max(Math.abs(bl), Math.abs(t), Math.abs(m), Math.abs(s), Math.abs(w));
        if (maxKnot === 0) break;
        const sCurve = s - t;
        const shadowSum = bl + t;
        const highlightSum = s + w;
        let curveLabel: string;
        if (bl >= 25 && w <= -15) {
          curveLabel = 'matte fade';
        } else if (sCurve >= 28 || (t <= -20 && (m >= 12 || s >= -8))) {
          curveLabel = 'more contrast';
        } else if (sCurve <= -28) {
          curveLabel = 'less contrast';
        } else if (Math.abs(shadowSum) >= Math.abs(m) && Math.abs(shadowSum) >= Math.abs(highlightSum)) {
          curveLabel = shadowSum > 0 ? 'lifted shadows' : 'deeper shadows';
        } else if (Math.abs(m) >= Math.abs(highlightSum)) {
          curveLabel = m > 0 ? 'brighter midtones' : 'darker midtones';
        } else {
          curveLabel = highlightSum > 0 ? 'brighter highlights' : 'softened highlights';
        }
        record(curveLabel, Math.max(maxKnot, Math.abs(sCurve) * 0.8) * 1.15);
        break;
      }
      case 'shadows-highlights':
        if (op.shadowsPermille !== 0) {
          record(op.shadowsPermille > 0 ? 'lifted shadows' : 'deeper shadows', Math.abs(op.shadowsPermille) * 0.9);
        }
        if (op.highlightsPermille !== 0) {
          record(op.highlightsPermille > 0 ? 'brighter highlights' : 'recovered highlights', Math.abs(op.highlightsPermille) * 0.9);
        }
        break;
      case 'vibrance':
        if (op.saturationPermille <= -950) {
          record('black and white', 900);
        } else if (op.vibrancePermille !== 0 && op.saturationPermille !== 0 && Math.sign(op.vibrancePermille) === Math.sign(op.saturationPermille)) {
          record(op.vibrancePermille > 0 ? 'more vivid' : 'less vivid', Math.max(Math.abs(op.vibrancePermille), Math.abs(op.saturationPermille)));
        } else {
          if (op.vibrancePermille !== 0) record(op.vibrancePermille > 0 ? 'more vivid' : 'less vivid', Math.abs(op.vibrancePermille));
          if (op.saturationPermille !== 0) record(op.saturationPermille > 0 ? 'more saturated' : 'less saturated', Math.abs(op.saturationPermille));
        }
        break;
      case 'clarity':
        if (op.amountPermille !== 0) {
          record(op.amountPermille > 0 ? 'more clarity' : 'softer', Math.abs(op.amountPermille) * 0.95);
        }
        break;
      case 'sharpen':
        if (op.scalePermille > 0) record('sharper', op.scalePermille * (regional ? 0.25 : 0.35));
        break;
      case 'denoise':
        if (op.denoisePermille > 0) record('reduced noise', op.denoisePermille * 0.65);
        break;
      case 'mark-removal':
        if (op.retouchPermille > 0) record('mark removal', op.retouchPermille);
        break;
      case 'layer-from-area':
        record(op.cut === 1 ? 'lifted to a new layer' : 'duplicated the area', 900);
        break;
      case 'frame-subject':
        record(op.square === 1 ? 'extended to 1:1' : 'centered with an even margin', 860);
        break;
      case 'floor-shadow':
        record('added a soft floor shadow', 850);
        break;
      case 'vignette':
        if (op.vignettePermille !== 0) {
          record(op.vignettePermille > 0 ? 'white vignette' : 'vignette', Math.abs(op.vignettePermille) * 0.75);
        }
        break;
      case 'film-grain':
        if (op.grainPermille > 0) record('film grain', op.grainPermille * 0.6);
        break;
      case 'glow':
        if (op.glowPermille > 0) record('glow', op.glowPermille * 0.6);
        break;
      case 'split-tone':
        if (op.splitTonePermille !== 0) record('split toning', Math.abs(op.splitTonePermille) * 0.7);
        break;
      case 'recolor':
        if (op.amountPermille > 0) record(`recolored ${describeColorFillLabelV1(op.redByte, op.greenByte, op.blueByte, 0).toLowerCase()}`, 900 * (op.amountPermille / 1000));
        break;
      case 'color-range': {
        let bestRange: ColorRange | null = null;
        let bestMag = 0;
        for (const range of COLOR_RANGES) {
          const mag = Math.max(
            Math.abs(op[`${range}HuePermille`]),
            Math.abs(op[`${range}SaturationPermille`]),
            Math.abs(op[`${range}LightnessPermille`]),
          );
          if (mag > bestMag) {
            bestMag = mag;
            bestRange = range;
          }
        }
        if (!bestRange || bestMag <= 0) break;
        const shift = op[`${bestRange}HuePermille`];
        // A hue turn this large is a recolour ("make this blue"); name the colour it lands on, not the range it left.
        if (Math.abs(shift) >= RECOLOR_HUE_SHIFT_PERMILLE) {
          const landed = colorRangeLandingRgb(COLOR_RANGES.indexOf(bestRange) * 60 + shift * 0.18,
            op[`${bestRange}SaturationPermille`], op[`${bestRange}LightnessPermille`]);
          record(`recolored ${describeColorFillLabelV1(...landed, 0).toLowerCase()}`, bestMag * 0.85);
        } else record(`adjusted ${bestRange}`, bestMag * 0.85);
        break;
      }
    }
  }
  if (byLabel.size === 0) return null;
  const ranked = [...byLabel.entries()]
    .sort((a, b) => (b[1].impact - a[1].impact) || (a[1].order - b[1].order))
    .map(([label]) => label);
  const head = ranked.slice(0, maxItems);
  const rest = ranked.length - head.length;
  const joined = rest > 0 ? `${head.join(', ')}, +${rest} more` : head.join(', ');
  if (options?.sentence) return `${capitalise(joined)}.`;
  if (options?.capitalise) return capitalise(joined);
  return joined;
}

/** The History label Ask's surface gave the Keep now publishing, bound to that draft's exact graph. */
let namedKeep: Readonly<{ graph: string; label: string }> | null = null;
/** Key order may differ between parsed copies of one graph; sorted keys compare their content. */
const graphContent = (graph: CreativeAssignmentGraphV1) => JSON.stringify(graph, (_key, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : 1))) : value);

/**
 * Names the Keep about to publish `graph` (Ask's surface passes "Ask: " and the draft bar's own name), so its History
 * step reads as the bar and the kept reply do. Bound by the graph's content, so any other Keep (a batch, a set, a
 * graph changed since) keeps the summary label. Returns the release; call it once that Keep settles.
 */
export function nameCreativeAssignmentKeepV1(graph: CreativeAssignmentGraphV1, label: string): () => void {
  const named = Object.freeze({ graph: graphContent(graph), label });
  namedKeep = named;
  return () => { if (namedKeep === named) namedKeep = null; };
}

/**
 * Concise plain-words History label for a kept Ask draft: the name Ask's surface gave this Keep, else up to four
 * highest-impact changes, then "+N more".
 */
export function creativeAssignmentHistoryLabelV1(graph: CreativeAssignmentGraphV1): string {
  if (namedKeep && namedKeep.graph === graphContent(graph)) return namedKeep.label;
  const summary = describeCreativeAssignmentGraphSummaryV1(graph, { maxItems: 4 });
  return summary ? `Ask: ${summary}` : 'Ask: photo adjustment';
}
