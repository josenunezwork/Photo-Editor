import { parseGeneralImageUpscaleRequest } from '@/lib/automation/generalImage/upscale';
import { onlyWishOfStoryV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { splitCreativeAssignmentSubmissionV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { CreativeAssignmentClauseV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_COPY } from './askCopy';
import { isCompositeIntegrationRequestV1 } from '@/lib/automation/agent/creativePartner/compositeRequest';
import { isCreativeAssignmentInspectionQuestionV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { imageEngineFallbackKind } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { isRetouchRemoveRequest, readRetouchRemoveTarget } from '@/lib/command/spotHealRequest';
import { normalizeEverydayCommandWordsV1, stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import { isOldPhotoRequest } from '@/lib/command/oldPhotoRequest';
import { describeAskQuestionV1, isNearestToolReplyV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { describeNearestOnDeviceV1, NEAREST_ON_DEVICE_COPY } from '@/lib/automation/agent/creativePartner/nearestOnDeviceReply';
import { asksForNewPicture, continuesRequest, namesAColorLast } from '@/lib/automation/generalImage/newPictureRequest';
import { asksForNoChange, ordersTheAppItself } from '@/lib/automation/generalImage/noChangeRequest';
import { askEditorCommands, sureCommands, withoutOppositeSwitch } from '@/lib/command/askEditorCommands';
import { sureToolIdForAsk } from '@/lib/command/recentToolWords';
import { commandForFigures } from '@/lib/command/commandValues';
import { readLayerCommandId } from '@/lib/command/layerNames';
import { withPartsInFigures } from '@/lib/command/values/spokenFigures';
import { asTyped } from '@/lib/command/values/spokenWords';
import { readCommandFollowUp, thingAfter, type PressedCommand } from '@/lib/command/commandFollowUp';
import { sayNextPlainly } from '@/lib/command/steps/plainFollowUp';
import { needsBrush, readPlacedWish, sayPlainly } from '@/lib/command/steps/plainWish';
import { aboutTheThing } from '@/lib/command/steps/thingBefore';
import { readTextLayerEdits } from '@/lib/command/values/textLayerWishes';
import { useEditorStore } from '@/state/editorStore';
import { leavesItBe, sayFollowUpInFull } from '@/lib/command/steps/sayFollowUpInFull';
import { isOnDeviceFollowUpSentence, readTakeBackFollowUp } from '@/lib/command/steps/takeBackFollowUp';
import { hasOwnVerb, onlyAsksForTheRest } from '@/lib/command/steps/splitWishes';
import { editorCommandDescriptor } from '@/lib/automation/recipe/editorCommandExecution';
import { commandWordsWithoutArticles } from '@/lib/command/commandAliases';
import { readThingsToTakeOut } from '@/lib/command/thingsToTakeOut';
import { areSeveralJobs, isHeardIn, isProbablyAJob, likeliestCommand, LIMITS, meansOneCommand, nearestInsteadOfACard, settleOffer, surelyMeansACommand, surelyNoJob, withoutLearnedReader } from '@/lib/command/learned/learnedCommands';
import { asksSomebodyForAJob, clearlyMeantInstead, nearestFreeTools } from './nearestFreeTools';
import { windowsWishedFor } from '@/lib/command/windowWishes';
import type { PaletteCommand } from '@/lib/command/commandPalette';
import { commandKnowsAWord, commandKnowsEveryWord, saysCommandName } from '@/lib/command/commandSentence';
import { readWhyQuestionV1 } from '@/lib/automation/agent/creativePartner/whyQuestion';
import { isAskEditStep } from './askEditStep';
import { readAskJobs, wordingsOfLatest } from './askRequestParts';
import { ASK_UNREADABLE_REPLY, isUnreadableAskWords } from './askUnreadWords';
export { ASK_UNREADABLE_REPLY } from './askUnreadWords';

export interface AskEnginePromptInput {
  readonly canConnect: boolean;
  readonly requestText: string;
  readonly hasDraft: boolean;
  readonly hasTools: boolean;
  readonly onDeviceCannot: boolean;
  readonly skippedParts?: readonly string[];
  readonly alreadyPrompted: boolean;
}

export type AskEnginePromptDecision =
  | Readonly<{ kind: 'none' }>
  | Readonly<{
      kind: 'full';
      readonly words: string;
      readonly message: string;
    }>
  | Readonly<{
      kind: 'one-line';
      readonly words: string;
      readonly linkLabel: string;
      readonly forCompoundRemainder: boolean;
    }>;

export { hardlyANewPicture } from '@/lib/command/learned/learnedCommands';

const NON_GENERATION_NOUNS = /^(?:contrast|brightness|exposure|warmth|temperature|tint|saturation|vibrance|clarity|sharpness|grain|vignette|highlights|shadows|light|color|colour|tone|mood)\b/i;

const DOCUMENT_OR_DATA = /\b(?:spreadsheet|workbook|csv|database|customer list|mailing list|contact list|to-do list|grocery list|invoice|budget|presentation|email|e-mail|calendar|appointment|meeting|account|sales figures|sales data|report|program|essay|poem|memo|joke)s?\b/u;
const IN_DOCUMENT = /\b(?:in|on|onto|into) (?:the|this|that|my|an?) (?:spreadsheet|workbook|database|invoice|budget|presentation|email|e-mail|report|essay|poem|memo)s?\b/u;
const PHOTO_CONTENT = /\b(?:in|on|onto|into|over|from|off) (?:the |this |that |my )?(?:photos?|images?|pictures?|canvas|frames?|background|foreground|scene|desk|table|wall|door|sign)\b/u;
const PHOTO_MAKE_EDIT = /^(?:make (?:it|this|(?:the|this|my) (?:photo|image|picture)) (?:look )?(?:a (?:little )?(?:bit )?|much |slightly )?(?:more (?:vivid|colorful|colourful|bright|dark|warm|cool|sharp|soft|clear|clean|rich)|smaller|bigger|larger|brighter|darker|lighter|warmer|cooler|sharper|softer|clearer|cleaner|richer|deeper|vivid|colorful|colourful|square|black and white)|(?:save|export|download) (?:it|this|(?:the|this|my) (?:photo|image|picture)) (?:a (?:little )?(?:bit )?)?(?:smaller|as a small(?:er)? file))\b/u;
const NON_PHOTO_ACTION = /^(?:export|import|download|save|write|draft|compose|email|send|book|schedule|calculate|summari[sz]e|translate|list|update|sort|organize|add|delete|remove|replace|find|look up|show me|tell me|open|create|make|give me|generate)\b/u;
const PHOTO_QUESTION = /\b(?:photos?|images?|pictures?|draft|edit|changed?|colour|color|contrast|exposure|lighting|background|foreground|crop|layer|selection|mask|canvas|undo)\b/u;
const INFORMATION_REQUEST = /^(?:(?:what|who|where|when|why|how|is|are)\b|(?:do|does) (?:i|you|we|they|it)\b|tell me (?:about|the)\b|explain\b|calculate\b)/u;
const IMAGE_ENGINE_DIRECTIVE = /^(?:use|using) (?:the )?(?:image engine|(?:paid )?image service)(?: to |,\s*)(\S.+)$/u;

const POLITE_THANKS_OR_PRAISE = /\b(?:thanks?|thank you|thx|cheers|much appreciated|good job|great job|well done|you(?:'re| are) great)\b/u;
const POLITE_GREETING = /\b(?:hello|hi|hey|good (?:morning|afternoon|evening)|(?<!\bhave a )good day|dear \w+|excuse me)\b/u;
const POLITE_OTHER = /\b(?:have a (?:nice|good|great) day|bye|goodbye|if (?:it(?:'s| is) )?(?:possible|not too much)|if you (?:can|have|get)|when you (?:have|get)|pardon me|sorry (?:to|for) (?:bother|disturb|trouble|the trouble|bothering|disturbing))\b/u;

function politeOnlyKind(text: string): 'thanks' | 'greeting' | 'other' | null {
  const raw = text.trim().toLowerCase().replace(/[’‘]/gu, "'");
  if (!raw || stripConversationalEdgesV1(text) !== '') return null;
  if (POLITE_THANKS_OR_PRAISE.test(raw)) return 'thanks';
  if (POLITE_GREETING.test(raw)) return 'greeting';
  if (POLITE_OTHER.test(raw)) return 'other';
  return null;
}

/** Plain answer for a message Ask handles without editing the photo. */
export function replyWithoutAnEdit(words: string): string {
  if (isUnreadableAskWords(words)) return ASK_UNREADABLE_REPLY;
  const kind = politeOnlyKind(words);
  if (kind === 'thanks') return 'You’re welcome. What would you like to change next?';
  if (kind === 'greeting') return 'Hello. Describe a change, or click the photo.';
  return ASK_COPY.photoEditsOnly;
}

export function isExplicitImageEngineRequest(text: string): boolean {
  return IMAGE_ENGINE_DIRECTIVE.test(stripConversationalEdgesV1(text));
}

/** Rebuilding what shows through glass is a scene edit, even when the next sentence protects the surroundings. */
export function isGlassRealismEdit(text: string): boolean {
  const words = stripConversationalEdgesV1(text);
  return /^(?:make|help make) [^.!?]*\b(?:glass|window panes?)\b[^.!?]*\b(?:look|feel) (?:more )?(?:real(?:istic)?|natural|believable|photorealistic)\b/u.test(words);
}

/**
 * "Could you make the mug blue": one picture answers "make the mug blue", but the card reads the words as typed and would
 * open on the longer and dearer planned way. Ask keeps its line and button for these; the card opens by a press.
 */
export function engineWaitsForAPress(text: string): boolean {
  const wish = stripConversationalEdgesV1(text);
  return namesAColorLast(wish) && !asksForNewPicture(text) && asksForNewPicture(wish);
}

/** Requests for other kinds of work should never open the image engine. "How do I save it for my son" is a job of the app. */
export function isNonPhotoRequest(text: string): boolean {
  if (isUnreadableAskWords(text)) return true;
  if (surelyMeansACommand(text) || isProbablyAJob(text) || asksSomebodyForAJob(text)) return false;
  const normalized = stripConversationalEdgesV1(text);
  const words = IMAGE_ENGINE_DIRECTIVE.exec(normalized)?.[1] ?? normalized;
  if (politeOnlyKind(text) !== null || politeOnlyKind(words) !== null) return true;
  if (INFORMATION_REQUEST.test(words) && !PHOTO_QUESTION.test(words)
    && !isCreativeAssignmentInspectionQuestionV1(words)
    && describeAskQuestionV1(words) === null) return true;
  if (!NON_PHOTO_ACTION.test(words) || !DOCUMENT_OR_DATA.test(words)) return false;
  return !PHOTO_CONTENT.test(words) && !(PHOTO_MAKE_EDIT.test(words) && !IN_DOCUMENT.test(words));
}

/**
 * What answers a question, a report or an order to the app itself, which no image engine can serve: one of the editor's
 * tools, the hint Ask has for these words, or nothing. Null: they ask for an edit.
 */
export function answerWithoutAnEdit(words: string, hint: string | null, commands: readonly PaletteCommand[]): 'tool' | 'hint' | 'nothing' | null {
  if (!asksForNoChange(words)) return null;
  if (windowsWishedFor(commands, words).length > 0) return 'tool';
  if (hint !== null && isNearestToolReplyV1(hint) || describeAskQuestionV1(words) !== null) return 'hint';
  const surely = surelyMeansACommand(words) || isProbablyAJob(words);
  // "Is it possible for anyone to remove the box?" is built like a question and is a wish.
  if (!surely && !ordersTheAppItself(words)) return nearestFreeTools(commands, words).length > 0 ? 'tool' : 'nothing';
  // Of "is it on the desktop, I need it as a jpg" the first half stays open; the button for the other is an answer all the same.
  const offer = readAskToolOffer(commands, [words], words, false, null);
  return offer.complete || surely && offer.commands.length > 0 || askEditorCommands(commands, words, true).length > 0 ? 'tool' : 'nothing';
}

/**
 * Plain conversational reply when words ask for no edit and should be answered right away without
 * opening an engine-only project set or polluting an open single-photo brief.
 * Single-photo orders ("delete this layer", "export this photo", "put it in a folder") and reports
 * stay on their existing session path so nearest-tool hints and clarifications keep working.
 */
export function askNoChangeReply(text: string, onProject: boolean): string | null {
  if (!asksForNoChange(text)) return null;
  if (onProject) return describeAskQuestionV1(text) ?? replyWithoutAnEdit(text);
  if (readWhyQuestionV1(text) !== null || isCreativeAssignmentInspectionQuestionV1(text)) return null;
  return describeAskQuestionV1(text);
}

const PROJECT_ENGINE_EDIT_WORD = /\b(?:add|adjust|align|apply|background|backdrop|beach|blur|bokeh|border|bright(?:er|en)?|change|cinematic|clean|clear|clone|colou?r|contrast|convert|crop|cut(?:out)?|dark(?:er|en)?|declutter|denoise|detail|dpi|dramatic|dress|edit|enhance|enlarge|erase|expand|extend|eye|face|fill|film|filter|fix|flip|frame|generate|glare|glow|grain|hair|heal|hide|highlight|image|improve|inpaint|insert|label|light(?:er|ing|en)?|logo|look|margin|marketplace|match|matte|mirror|mood|move|night|noir|noise|object|oil|outpaint|paint(?:ing)?|pastel|patch|person|people|photo|picture|pixel|place|polaroid|portrait|poster|product|put|ratio|ready|recolou?r|reduce|reflection|reframe|relight|remove|render|repair|replace|resize|restore|restyle|retouch|rotate|saturat|scene|sepia|shadow|sharp(?:er|en)?|size|skin|sky|smooth|soft(?:er|en)?|spot|square|sticker|straighten|studio|style|subject|sunset|swap|table|tag|text|tone|translate|transparent|trim|turn|upscale|vintage|warm(?:er)?|watercolor|watermark|white|whiten|widen|window|wire|zoom|amazon|ebay|etsy|instagram|shopify)\b/iu;

/**
 * True when an engine-only project set request describes a real photo edit rather than
 * unrecognized non-edit words ("blargle florp", "foo bar"), which should never open an
 * engine-only set or pop up Discard Drafts.
 */
export function isProjectEngineOnlyWish(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || isNonPhotoRequest(trimmed) || asksForNoChange(trimmed)) return false;
  return isGenerationOnlyRequest(trimmed) || isExplicitImageEngineRequest(trimmed)
    || asksForNewPicture(trimmed) || PROJECT_ENGINE_EDIT_WORD.test(trimmed);
}

/** Keeps an engine-only set only when it reshapes photos or describes a real photo edit. */
export function usableAskSetRequest<T extends Readonly<{
  engineStepWords: string | null;
  backgroundFill: unknown;
  toneMatch: string;
  referenceLook: unknown;
  directAdjustmentWords: string | null;
}>>(compiled: T | null, text: string, reshapes: (words: string) => boolean): T | null {
  if (!compiled) return null;
  const engineOnly = compiled.engineStepWords !== null && !compiled.backgroundFill && compiled.toneMatch === 'none'
    && !compiled.referenceLook && !compiled.directAdjustmentWords;
  if (!engineOnly) return compiled;
  const said = stripConversationalEdgesV1(text);
  if (sureToolIdForAsk(normalizeEverydayCommandWordsV1(said)) === 'editor.file.convert-photos'
    || sureToolIdForAsk(said.toLowerCase()) === 'editor.file.convert-photos') return null;
  const step = compiled.engineStepWords!;
  if (isNonPhotoRequest(step) || asksForNoChange(step)) return null;
  return reshapes(step) || isProjectEngineOnlyWish(step) || isGenerationOnlyRequest(text) || isExplicitImageEngineRequest(text) ? compiled : null;
}

/**
 * The editor's tools for one part of a message. A wish for a new picture ("open the door", "a new sofa") only gets the
 * tool it names outright: any tool offered here keeps the image engine's Send card from opening. `job`: the words that
 * belong to one job, when the message names several.
 */
export function askToolsFor(commands: readonly PaletteCommand[], ...said: readonly [part: string, message: string, job?: string]): PaletteCommand[] {
  // Multi-photo collage requests belong to Photo Collage in the File menu; while it is absent from Ask's tool list,
  // never let the learned command reader guess Panorama, Line Up Photos, or Combine Group Photos in its place.
  if (said.slice(0, 2).some(words => words && describeNearestOnDeviceV1(words) === NEAREST_ON_DEVICE_COPY.collage)
    && !commands.some(command => command.id === 'editor.file.new-from-photos')) return [];
  // What age did to a print is one command's job, whichever word of it another command knows as well.
  if (said.slice(0, 2).some(words => isOldPhotoRequest(stripConversationalEdgesV1(words ?? '')))) {
    const restore = commands.filter(command => command.id === 'editor.image.restore-old-photo');
    if (restore.length > 0) return restore;
  }
  const [part, message, job = message] = said.map(words => words === undefined ? undefined : withPartsInFigures(words)) as [string, string, string?];
  const byFigures = commandForFigures(commands, part);
  if (byFigures) return [byFigures];
  const takesOut = takeOutByClick(commands, job);
  if (takesOut.length > 0) return takesOut;
  const sure = sureCommands(commands, job);
  if (sure.length > 0) return sure;
  const picture = [part, message].some(said => asksForNewPicture(said) || continuesRequest(said));
  const byName = (words: string, wholeSentence: boolean) => askEditorCommandsByName(commands, words, wholeSentence);
  // What the learned reader makes of it has the last word, but not over a layer called by its name.
  const settle = (words: string, found: PaletteCommand[]) => (found.some(isForNamedLayer) ? found : withoutOppositeSwitch(settleOffer(commands, words, found), words));
  const surely = surelyMeansACommand(job);
  if (!surely && !meansOneCommand(job)) {
    const found = settle(part, byName(part, !picture));
    if (found.length > 0 || !asksForNewPicture(message)) return found;
    return nearestInsteadOfACard(commands, job);
  }
  const offered = byName(job, !picture || surely);
  return settle(job, offered.length > 0 ? offered : byName(part, !picture));
}

const TAKES_OUT = /^editor\.(?:edit\.content-aware-fill|tool\.(?:heal|clone|eraser)|layer\.(?:delete|toggle)-layer|image\.quiet-a-thing|select\.subject)$/u;
/** "Take the lamp out": the app does it here and for nothing, once a click has said which lamp (`AskTakeOutByClick`). Not where the words mean another job ("remove the fog"). */
function takeOutByClick(commands: readonly PaletteCommand[], job: string): PaletteCommand[] {
  if (readThingsToTakeOut(job) === null || surelyNoJob(job)) return [];
  const named = askEditorCommandsByName(commands, job, false).filter(isForNamedLayer), likeliest = likeliestCommand(job);
  if (named.length > 0) return named;
  if (likeliest && likeliest.share >= LIMITS.overrules && !TAKES_OUT.test(likeliest.id)) return [];
  // Over an open selection there is no click, and then the brush does it as well.
  const [fill, brush] = ['editor.edit.content-aware-fill', 'tool:heal'].map(id => commands.find(command => command.id === id));
  return fill ? [fill, ...brush ? [brush] : []] : [];
}

const isForNamedLayer = ({ id }: PaletteCommand): boolean => readLayerCommandId(id).layerId !== null;

/** `askEditorCommands`, after the names a menu gives: "select all", "invert the selection" and "center the text" for Center Text in Canvas. */
function askEditorCommandsByName(commands: readonly PaletteCommand[], words: string, wholeSentence: boolean): PaletteCommand[] {
  const spoken = commandWordsWithoutArticles(stripConversationalEdgesV1(words));
  const title = (command: PaletteCommand) => command.title.toLowerCase();
  const found = askEditorCommands(commands, words, wholeSentence);
  // A layer called by its name is meant before the menu's words that sound alike.
  if (found.some(isForNamedLayer)) return found;
  if (wholeSentence && !commands.some(command => title(command) === spoken)) {
    const inSelectMenu = (/^select (.+)$/u.exec(spoken) ?? /^(\S+) selection(?: bit| little)?$/u.exec(spoken))?.[1];
    const selects = inSelectMenu ? commands.filter(command => command.group === 'Select' && title(command) === inSelectMenu) : [];
    if (selects.length > 0) return selects;
    if (/ (?:layer|text)$/u.test(spoken)) {
      const begun = commands.filter(command => title(command).startsWith(`${spoken} `)).slice(0, 3);
      if (begun.length > 0) return begun;
    }
  }
  // "Rotate left" turns the photo; the layer has the same command under its own name, for who says so.
  if (/\blayer/u.test(spoken)) return found;
  return [...new Set(found.map(command => (title(command).includes(' layer ') && commands.find(other => other.group === 'Image' && title(other) === title(command).replace(' layer ', ' '))) || command))];
}

export interface AskToolOffer {
  readonly commands: readonly PaletteCommand[];
  /** The words that led to each command, by its id: what the next sentence goes on from. */
  readonly words: ReadonlyMap<string, string>;
  readonly numbered: boolean;
  /** Pieces no command answers, in the person's words. */
  readonly missed: readonly string[];
  /** The words are of this message, not of an earlier one that is still open. */
  readonly answersMessage: boolean;
  /** The button to press two times, by its title: "rotate it left, then again". */
  readonly twice?: string;
  /** The buttons and `missed` account for the whole message, so there is nothing to ask back. */
  readonly complete: boolean;
  /** It goes on from the last command, so what Ask says of its own drafts ("nothing to repeat") does not apply. */
  readonly followsUp?: true;
  /** Nothing answered the words, and these come closest. The paid way stands below them, one press away. */
  readonly nearest?: true;
  /** "Never mind" after this button, which nobody pressed: it goes away, and there is nothing to undo. */
  readonly takesAway?: PressedCommand;
}

const isNonBrushSureCommand = (command: PaletteCommand): boolean => command.id !== 'tool:heal' && command.id !== 'tool.heal';
const ASKS_OF_IT = /^(?:(?:and|but|so|ok|okay|oh|now|then)[, ]+)*(?:can|could|would|might) (?:it|that|they|those) (?:also |maybe |please )?be\b/iu;

/**
 * The buttons that answer a message. `open` holds the wordings Ask did not draft; `drafted` says that it drafted others.
 * First what goes on from the last command, then every job the sentence names, then the sentence as one wish.
 */
export function readAskToolOffer(commands: readonly PaletteCommand[], left: readonly string[], typed: string, drafted: boolean, last: PressedCommand | null): AskToolOffer {
  const windows = windowsWishedFor(commands, typed);
  if (windows.length > 0) return { commands: windows, words: new Map(windows.map(({ id }) => [id, typed])), numbered: false, missed: [], answersMessage: true, complete: true };
  // Several photos in one picture is Photo Collage's job. Where its window is not on the list, the hint names it, and no
  // Panorama, Line Up Photos or Combine Group Photos is guessed in its place.
  if (!drafted && describeNearestOnDeviceV1(onlyWishOfStoryV1(typed) ?? typed) === NEAREST_ON_DEVICE_COPY.collage && !commands.some(command => command.id === 'editor.file.new-from-photos')) {
    return { commands: [], words: new Map(), complete: false, numbered: false, missed: [], answersMessage: false };
  }
  const offer = readToolOffer(commands, left, typed, drafted, last);
  // What a tap or a brush will answer stays theirs, and beside a draft a guess would only be in the way.
  if (offer.takesAway || offer.followsUp || drafted || needsBrush(typed) || offer.commands.some(command => isForNamedLayer(command) || command.id === 'editor.edit.content-aware-fill')) return offer;
  // "Could it be in white?" after a button speaks of what that button made, and a guess would speak of the photo.
  if (last && offer.commands.length === 0 && ASKS_OF_IT.test(typed.trim())) return offer;
  const nearest = offer.commands.length > 0 ? clearlyMeantInstead(commands, typed, offer.commands) : nearestFreeTools(commands, typed);
  return nearest.length === 0 ? offer : { commands: nearest, words: new Map(nearest.map(({ id }) => [id, typed])), numbered: false, missed: [], answersMessage: true, complete: true, nearest: true };
}

/** "Make the price bigger and red" names its text and all it wants, so "bigger" in it is no "more" of the button before. */
function saysAllOfATextWish(message: string, last: PressedCommand): boolean {
  const page = useEditorStore.getState().document;
  const said = aboutTheThing(message, thingAfter(last, last.words) ?? '') ?? message;
  return page !== null && readTextLayerEdits(page, said).length > 0;
}

const SIZE_IN_PIXELS = /^(?:(?:make|set|change|resize|scale) (?:it|this|that|(?:the|my) (?:photo|picture|image)) (?:to |into )?)?(\d+) ?(?:x|×|by) ?(\d+) ?(?:px|pixels?)?$/iu;
/** "Make it 2000 x 2000" on a photo that is square already leaves nothing to cut, so it does not go on from a crop. */
function isSizeOfPresentShape(message: string): boolean {
  const photo = useEditorStore.getState().document, said = SIZE_IN_PIXELS.exec(stripConversationalEdgesV1(message));
  if (!photo || !said) return false;
  const across = Number(said[1]), down = Number(said[2]);
  return Math.min(across, down) > 50 && Math.abs(across * photo.height / photo.width - down) < 1;
}

function readToolOffer(commands: readonly PaletteCommand[], left: readonly string[], typed: string, drafted: boolean, last: PressedCommand | null): AskToolOffer {
  const message = onlyWishOfStoryV1(typed) ?? typed;
  if (last && /\bcrop\b/iu.test(last.title) && isSizeOfPresentShape(message)) return readToolOffer(commands, left, typed, drafted, null);
  const plain = drafted || last && saysAllOfATextWish(message, last) ? null : last ? sayNextPlainly(message, last.words) : sayPlainly(message);
  // A wish for one thing in the photo is answered with the brush; a button beside it would change all of the photo.
  // A sure non-brush whole-sentence tool (such as Hide Private Details) stands above the brush.
  if (!last && !drafted && needsBrush(plain ?? message) && !sureCommands(commands, message).some(isNonBrushSureCommand)) return { ...readOffer(commands, left, message, drafted, last), commands: [] };
  if (plain && !plain.split(', ').some(readPlacedWish)) {
    // "A little less" steers the last command; "rotate 1.5 degrees to the left" is said in full and starts anew.
    const steers = last !== null && /^(?:undo that|the other way|(?:a little |much )?(?:less|more)|half as much)$/u.test(plain);
    const offer = readOffer(commands, [plain], plain, drafted, steers ? last : null);
    if (offer.commands.length > 0) return last ? { ...offer, followsUp: true } : offer;
  }
  return readOffer(commands, left, message, drafted, last);
}

function readOffer(commands: readonly PaletteCommand[], left: readonly string[], message: string, drafted: boolean, last: PressedCommand | null): AskToolOffer {
  // Beside a draft, "please fix it" and "but keep the head in" are no jobs of their own.
  const open = drafted ? left.filter(words => !onlyAsksForTheRest(words) && !/^(?:but )?(?:keep|leave|without)\b/iu.test(words)) : left;
  const read = (words: string) => askToolsFor(commands, words, message);
  // The reader of layer names takes a sentence only when it understands all of it; a sure whole-sentence match already does.
  const knowsAll = (command: PaletteCommand, words: string) => isForNamedLayer(command) || sureCommands([command], words).length > 0 || commandKnowsEveryWord(commands, command, words);
  // "A little less" after "a third brighter": the part said in words is a figure to go down from.
  const full = !drafted && last ? sayFollowUpInFull(message, last.words) ?? sayFollowUpInFull(message, withPartsInFigures(last.words)) : null;
  const ofMessage = !drafted && message.length > 0 && [message, full ?? ''].some(said => said !== '' && wordingsOfLatest(open, said).length > 0);
  const offer = (found: readonly (readonly [PaletteCommand, string])[], complete: boolean, numbered = false, missed: readonly string[] = []): AskToolOffer => ({
    commands: [...new Map(found.map(([command]) => [command.id, command])).values()], words: new Map(found.map(([command, said]) => [command.id, asTyped(said, message)])), complete, numbered, missed, answersMessage: drafted || ofMessage });
  const lastMeta = last ? readLayerCommandId(last.id) : null;
  if (full && last && full === stripConversationalEdgesV1(last.words) && lastMeta?.layerId === null && last.id !== 'editor.layer.change-text') return { ...offer(commands.filter(({ id }) => id === last.id).map(command => [command, full]), true), followsUp: true };
  if (full === 'undo that' && last?.offeredUnder && leavesItBe(message)) return { ...offer([], true), takesAway: last };
  // The menu names Undo after the step it takes back ("Undo Crop"), so it is found by its id.
  if (full === 'undo that') return { ...offer(commands.filter(({ id }) => id === 'editor.edit.undo').map(command => [command, full]), true), followsUp: true };
  const takeBack = !drafted ? readTakeBackFollowUp(message) : null;
  if (takeBack?.kind === 'take-back' && takeBack.keepOpen) {
    return { ...offer(commands.filter(({ id }) => id === 'editor.edit.undo').map(command => [command, 'undo that']), true, false, [takeBack.keepOpen]), followsUp: true };
  }
  const byName = (words: string) => askEditorCommandsByName(commands, words, true);
  const isPressedText = last !== null && !last.offeredUnder && (lastMeta?.commandId === 'editor.layer.add-text-layer' || lastMeta?.commandId === 'editor.layer.change-text');
  const followed = ofMessage && last ? withoutLearnedReader(() => {
    const takesValues = (command: PaletteCommand) => (editorCommandDescriptor(command).parameters?.length ?? 0) > 0;
    const goesOn = (isPressedText ? readCommandFollowUp(commands, message, last, byName, takesValues) : null)
      ?? readCommandFollowUp(commands, full ?? message, last, byName, takesValues);
    if (goesOn || !full) return goesOn;
    const found = askToolsFor(commands, full, full), withoutFigures = (words: string) => stripConversationalEdgesV1(words).replace(/\d+(?:\.\d+)?/gu, '#');
    // The learned reader may have found the button; the same words with another figure are for it again.
    return { commands: found.length === 0 && last && withoutFigures(full) === withoutFigures(last.words) ? commands.filter(({ id }) => id === lastMeta?.commandId) : found, words: full };
  }) : null;
  if (followed && followed.commands.length > 0) return { ...offer(followed.commands.slice(0, 3).map(command => [command, followed.words]), true), followsUp: true };
  // A whole sentence matched beyond doubt (e.g. Hide Private Details, Convert Photos, Auto White Balance) must not be split into unrelated sub-jobs,
  // unless the person named an existing layer (e.g. "hide the name layer") or asked for a brush/tap removal.
  const namedLayer = ofMessage && !drafted ? byName(message).filter(isForNamedLayer) : [];
  const sure = ofMessage && !drafted && namedLayer.length === 0 ? sureCommands(commands, message).filter(isNonBrushSureCommand) : [];
  if (sure.length > 0) return offer(sure.map(command => [command, message]), true);
  // "Remove the man and the sign" is one job with a click for each.
  const away = ofMessage ? takeOutByClick(commands, message) : [];
  if (away.length > 0) return offer(away.map(command => [command, message]), true);
  const several = ofMessage || drafted && open.length > 0 ? readAskJobs(message, words => askToolsFor(commands, words, message, words), (command, words) => isForNamedLayer(command) || commandKnowsAWord(commands, command, words), drafted ? open : null) : null;
  const jobs = several?.jobs.map(job => [job.command, job.words] as const) ?? [];
  // "Scale and turn this layer by hand" is one job, and its halves alone sound like others; "hide the rulers and the guides" is two.
  const oneJob = ofMessage && !drafted && last === null && several ? likeliestCommand(message) : null;
  const knowsJob = ([command, words]: readonly [PaletteCommand, string]) => { const known = likeliestCommand(words); return known !== null && known.share >= LIMITS.overrules && known.id === editorCommandDescriptor(command).id; };
  if (oneJob && (oneJob.share >= LIMITS.oneJob || jobs.length > 1 && !areSeveralJobs(message, jobs.map(([, words]) => words))) && !(jobs.length > 1 && jobs.every(knowsJob))) {
    const named = read(message);
    if (named[0] && editorCommandDescriptor(named[0]).id === oneJob.id) return offer(named.map(command => [command, message]), true);
  }
  if (several?.twice && jobs.length > 0 && several.missed.length === 0) return { ...offer(jobs, true, several.ordered), twice: several.twice };
  if (several && jobs.length > 1 && several.missed.length === 0) return offer(jobs, true, several.ordered);
  // An amount or a place that settles the command was read with every word around it.
  const byAmount = ofMessage && last === null && jobs.length < 2 && (jobs.length === 0 || several?.missed.length === 0) ? commandForFigures(commands, message) : null;
  if (byAmount && (jobs[0]?.[0] ?? byAmount).id === byAmount.id) return offer([[byAmount, message]], true);
  const whole = ofMessage ? read(message).slice(0, 3) : [];
  // Cut into pieces it would end at the paid card; the buttons for all its words are the answer.
  if (whole.length > 0 && jobs.length === 0 && !surelyMeansACommand(message) && asksForNewPicture(message)) return offer(whole.map(command => [command, message]), true);
  // One of several jobs is no answer to all of them: the part that is not understood is named beside it.
  const onlyAPart = several !== null && several.missed.length > 0 && jobs.length > 0 && [...several.missed, ...jobs.map(([, words]) => words)].every(hasOwnVerb) && (whole.length === 0 || jobs.some(([command]) => command.id === whole[0]!.id)) && jobs.every(([command, words]) => knowsAll(command, words));
  if (whole[0] && !onlyAPart && knowsAll(whole[0], message)) return offer(whole.map(command => [command, message]), true);
  // Not sure of the whole wish: a button for one piece of it would be a guess, and most of those were wrong.
  if (ofMessage && whole.length === 0 && (jobs.length === 0 || jobs.length === 1 && several!.missed.length > 0 && !knowsAll(jobs[0]![0], jobs[0]![1]))) return offer([], false);
  if (several && ofMessage && !drafted && several.missed.length > 0 && !onlyAPart && !jobs.some(([command]) => isForNamedLayer(command) || (jobs.length > 1 || whole.length === 0) && isHeardIn(message, command))) return offer(whole.map(command => [command, message]), false);
  if (several && jobs.length > 0) return offer(jobs, onlyAPart && jobs.length > 1 || drafted && several.missed.length === 0 || jobs.every(([command, words]) => knowsAll(command, words) && (isForNamedLayer(command) || saysCommandName(commands, command, words))), several.ordered, several.missed);
  // These wordings are the message with some of its words left out, and a figure may be among those.
  return offer(open.flatMap(words => read(words).map(command => [command, ofMessage ? message : words] as const)).slice(0, 3), false);
}

/**
 * True when the text asks for something only image generation can do:
 * adding, removing, or replacing an object, or extending the photo.
 */
export function isGenerationOnlyRequest(text: string): boolean {
  const normalized = text.trim().replace(/\s+/g, ' ');
  if (!normalized || isNonPhotoRequest(normalized)) return false;
  if (imageEngineFallbackKind(normalized) || isGlassRealismEdit(normalized)) return true;
  if (isCompositeIntegrationRequestV1(normalized)) return true;
  if (/\b(?:outpaint|inpaint|uncrop)\b/i.test(normalized)) return true;
  if (/\b(?:extend|expand|widen)\s+(?:the\s+)?(?:photo|image|picture|canvas|frame|background|sky|scene|edges?|sides?|left|right|top|bottom)\b/i.test(normalized)) return true;
  if (/\breplace\b.+\bwith\b/i.test(normalized)) return true;
  if (/\b(?:add|put|place|insert)\s+(?:a|an|the|some|two|three|\d+\s+)?([a-z0-9-]+)/i.test(normalized)) {
    const match = /\b(?:add|put|place|insert)\s+(?:a|an|the|some|two|three|\d+\s+)?(.+)/i.exec(normalized);
    if (match?.[1] && !NON_GENERATION_NOUNS.test(match[1].trim())) return true;
  }
  if (/\b(?:remove|erase|delete)\s+(?:a|an|the|some|this|that|all)?\s*([a-z0-9-]+)/i.test(normalized)) {
    const match = /\b(?:remove|erase|delete)\s+(?:a|an|the|some|this|that|all)?\s*(.+)/i.exec(normalized);
    if (match?.[1] && !NON_GENERATION_NOUNS.test(match[1].trim())) return true;
  }
  return false;
}

/**
 * Decides whether and how to offer connecting the optional image engine for a reply.
 * A partial alternative such as Canvas Size can accompany engine setup; ordinary tool offers stay quiet.
 * Collapses to a one-line link after the first prompt in a conversation or for the
 * remaining generation part of a compound draft.
 */
export function decideAskEnginePrompt(input: AskEnginePromptInput): AskEnginePromptDecision {
  const requestText = input.requestText.trim();
  if (isNonPhotoRequest(requestText) || isOnDeviceFollowUpSentence(requestText)) return { kind: 'none' };
  // The engine keeps the photo's size, so it cannot extend one; Ask's on-device extension is the whole answer.
  if (imageEngineFallbackKind(requestText) === 'extension' || describeNearestOnDeviceV1(requestText) === NEAREST_ON_DEVICE_COPY.collage) return { kind: 'none' };
  if (input.hasTools && readRetouchRemoveTarget(requestText)?.toolsOnly && !readMarkRemovalRequest(requestText)) return { kind: 'none' };
  if (!input.canConnect || !requestText || input.hasTools && (input.hasDraft || imageEngineFallbackKind(requestText) === null && !isRetouchRemoveRequest(requestText) && !isGlassRealismEdit(requestText))) return { kind: 'none' };

  if (input.hasDraft) {
    const skippedGeneration = input.skippedParts?.find(part => isGenerationOnlyRequest(part) && imageEngineFallbackKind(part) !== 'extension')?.trim();
    if (!skippedGeneration) return { kind: 'none' };
    return {
      kind: 'one-line',
      words: skippedGeneration,
      linkLabel: ASK_COPY.engineOneLineLink(skippedGeneration),
      forCompoundRemainder: true,
    };
  }

  if (!input.onDeviceCannot && !isGenerationOnlyRequest(requestText) && !isExplicitImageEngineRequest(requestText)) return { kind: 'none' };

  if (input.alreadyPrompted && imageEngineFallbackKind(requestText) === null) {
    return {
      kind: 'one-line',
      words: requestText,
      linkLabel: ASK_COPY.engineOneLineLink(requestText),
      forCompoundRemainder: false,
    };
  }

  return {
    kind: 'full',
    words: requestText,
    message: ASK_COPY.enginePromptForRequest(requestText),
  };
}

/** Split handoffs use the planner's actual unmet clauses. Local steps and area questions stay in Ask. */
export function askCompoundHandoffs(
  text: string,
  clauses: readonly CreativeAssignmentClauseV1[],
): Readonly<{ engineWords: string; /** How many edits `engineWords` holds. */ engineEdits: number; upscaleWords: string | null; clauseIds: readonly string[] }> | null {
  const steps = splitCreativeAssignmentSubmissionV1(text);
  if (steps.length < 2) return null;
  const sameText = (left: string, right: string) => stripConversationalEdgesV1(left) === stripConversationalEdgesV1(right);
  const unmet = clauses.filter(clause => clause.support === 'unsupported' || clause.support === 'guided');
  // Of several sentences the clause holds the wish alone, without the chat around it, or two things said with one verb.
  const holds = (long: string, short: string) => short.includes(' ') && long.toLowerCase().includes(short.toLowerCase());
  const isUnmet = (wording: string) => unmet.some(clause => sameText(wording, clause.wording) || holds(wording, clause.wording) || holds(clause.wording, wording));
  const groups: { lead: string; wording: string; parts: string[] }[] = [];
  let end = 0;
  for (const step of steps) {
    const start = text.indexOf(step, end);
    const previous = groups.at(-1);
    if (isAskEditStep(step)) {
      groups.push({ lead: step, wording: step, parts: [step] });
    } else if (previous) {
      previous.wording += (start < 0 ? ', ' : text.slice(end, start)) + step;
      previous.parts.push(step);
    }
    if (start >= 0) end = start + step.length;
  }
  // The splitter leaves out a closing "thank you very much"; what goes to the engine keeps every word that was typed.
  const last = groups.at(-1), closing = text.slice(end).trimEnd();
  if (last && /\p{L}/u.test(closing)) last.wording += closing;
  const pending = groups.filter(group => isUnmet(group.lead));
  const upscale = pending.find(group => parseGeneralImageUpscaleRequest(group.wording) !== null);
  const engineSteps = pending.filter(({ wording }) => imageEngineFallbackKind(wording) !== 'extension'
    && (!readRetouchRemoveTarget(wording)?.toolsOnly || readMarkRemovalRequest(wording) !== null)
    && parseGeneralImageUpscaleRequest(wording) === null);
  if (!upscale && (engineSteps.length === 0 || steps.every(isUnmet))) return null;
  const handedOff = [...engineSteps, ...(upscale ? [upscale] : [])];
  const clauseIds = unmet.filter(clause => handedOff.some(group => group.parts.some(part => sameText(part, clause.wording))))
    .map(clause => clause.clauseId);
  return { engineWords: engineSteps.map(group => group.wording).join('. '), engineEdits: engineSteps.length, upscaleWords: upscale?.wording ?? null, clauseIds };
}
