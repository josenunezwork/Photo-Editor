import type { Command, HistoryState } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import type { PaletteCommand } from './commandPaletteCore';
import { readLayerCommandId } from './layerNames';
import { aboutTheThing, saysSizeOfPhoto } from './steps/thingBefore';
import { stripConversationalEdgesV1 } from './requestNormalizer';

/** A command the person pressed in Ask, with the words that led to it. Held in memory only: a reload starts without it. */
export interface PressedCommand {
  readonly id: string; readonly title: string; readonly group: string; readonly words: string;
  /** Only shown as a button so far, under this message. */
  readonly offeredUnder?: string;
}

interface Pressed extends PressedCommand {
  readonly documentId: string | null;
  /** The newest History step at the press; the step after it is the one this command made. */
  readonly before: Command | undefined;
  made?: Command;
  undone: boolean;
}

const KEPT = 30;
let pressed: Pressed[] = [];
let takenBack = new WeakSet<Command>();
let stopWatching: (() => void) | null = null;
/** What each message goes on from, fixed when it is first read, so its own button cannot change under the finger. */
const heard = new Map<string, PressedCommand | null>();

/** A dialog writes its step later and Undo may come from anywhere, so every change of History is looked at. */
function follow({ undoStack, redoStack }: HistoryState, documentId: string | null): void {
  for (const entry of pressed) {
    if (entry.offeredUnder || entry.documentId !== documentId) continue;
    if (!entry.made && !entry.undone) {
      const at = entry.before ? undoStack.indexOf(entry.before) : -1;
      if (at >= 0 || !entry.before) entry.made = undoStack[at + 1];
      else if (redoStack.includes(entry.before)) entry.undone = true;
    }
    if (entry.made && redoStack.includes(entry.made)) entry.undone = true;
    else if (entry.made && undoStack.includes(entry.made)) entry.undone = false;
  }
}

/** Call before the command runs. Undo and Redo are no work of their own to go on from. */
export function rememberPressedCommand(command: PaletteCommand, words: string): void {
  if (/^editor\.edit\.(?:undo|redo|step-)/u.test(command.id)) return;
  const { document, history } = useEditorStore.getState();
  pressed = [...pressed, { id: command.id, title: command.title, group: command.group, words, documentId: document?.id ?? null, before: history.undoStack.at(-1), undone: false }].slice(-KEPT);
  stopWatching ??= useEditorStore.subscribe((state, previous) => {
    if (state.history !== previous.history) follow(state.history, state.document?.id ?? null);
  });
}

/** A button that stands under a message counts as well: "rotate it 3 degrees left", then "no, to the right". The last button shown for a message counts. */
export function rememberOfferedCommand(messageKey: string, command: PaletteCommand, words: string): void {
  const at = pressed.findIndex(entry => entry.offeredUnder === messageKey), known = pressed[at];
  if (/^editor\.edit\.(?:undo|redo|step-)/u.test(command.id) || known?.id === command.id && known.words === words) return;
  const entry: Pressed = { id: command.id, title: command.title, group: command.group, words, documentId: useEditorStore.getState().document?.id ?? null, before: undefined, undone: false, offeredUnder: messageKey };
  pressed = at < 0 ? [...pressed, entry].slice(-KEPT) : pressed.map((one, index) => (index === at ? entry : one));
}

/** "Never mind": the button nobody pressed is nothing to go on from any more. */
export function forgetOfferedCommand(offered: PressedCommand): void { pressed = pressed.filter(entry => entry !== offered); }

const newestFor = (documentId: string | null): Pressed | null => pressed.filter(entry => entry.documentId === documentId && !entry.undone).at(-1) ?? null;
/** The last command offered or pressed for the open photo: "twice that" goes on from it, unless Ask has drafted something since. */
export const lastCommand = (): PressedCommand | null => newestFor(useEditorStore.getState().document?.id ?? null);

/** True when `lastCommand()` corresponds to the newest History step (or History is still empty), so a stale button never hijacks a newer manual edit. */
export function lastCommandIsNewestHistory(): boolean {
  const { document, history } = useEditorStore.getState();
  const entry = newestFor(document?.id ?? null);
  if (!entry) return false;
  const top = history.undoStack.at(-1);
  if (!top) return true;
  if (entry.offeredUnder !== undefined) return entry.before === top;
  return entry.made === top;
}

/** The command a message goes on from: the last one offered or pressed for this photo that has not been undone. */
export function pressedCommandFor(messageKey: string | null): PressedCommand | null {
  if (messageKey === null) return null;
  if (!heard.has(messageKey)) {
    const documentId = useEditorStore.getState().document?.id ?? null;
    heard.set(messageKey, newestFor(documentId));
  }
  return heard.get(messageKey)!;
}

/** Marks a History command that Ask itself just undid or lowered, so Ask reconciles its view automatically. */
export function recordAskHistoryFollowUpCommand(command: Command | undefined): void {
  if (command) takenBack.add(command);
}

/** Whether the newest thing that happened to the photo is a command pressed in Ask, its Undo or its Redo. */
export function pressedCommandMovedLast(): boolean {
  const { undoStack, redoStack } = useEditorStore.getState().history;
  return [undoStack.at(-1), redoStack.at(-1)].some(step => step !== undefined && (takenBack.has(step) || pressed.some(entry => entry.made === step)));
}

export function forgetPressedCommands(): void {
  pressed = [];
  takenBack = new WeakSet<Command>();
  heard.clear();
  stopWatching?.();
  stopWatching = null;
}

const OPPOSITES = [['left', 'right'], ['clockwise', 'counterclockwise'], ['cw', 'ccw'], ['up', 'down'], ['top', 'bottom'], ['horizontal', 'vertical'],
  ['horizontally', 'vertically'], ['front', 'back'], ['forward', 'backward'], ['in', 'out'], ['larger', 'smaller'], ['bigger', 'smaller'], ['heavier', 'lighter'], ['bolder', 'lighter'], ['thicker', 'thinner']] as const;
const OPPOSITE = new Map<string, string>(OPPOSITES.flatMap(([one, other]) => [[one, other], [other, one]]));
const swapDirection = (words: string): string => words.toLowerCase().replace(/[a-z]+/gu, word => OPPOSITE.get(word) ?? word);

const AGAIN = /^(?:(?:do|run|apply|use|try) )?(?:(?:it|that|this|the same|the same thing) )?(?:again|once more|one more time|another time|a second time|same again|repeat(?: (?:it|that|this))?|the same(?: thing)?)$/u;
const OTHER_WAY = /^(?:(?:no|rather|go|do it|turn it|flip it|rotate it),? )*(?:in |to )?(?:the )?(?:other|opposite|wrong) (?:way|direction|side)(?: (?:around|round))?$/u;
const LESS = /\b(?:less|weaker|softer|smaller|narrower|lower|not (?:so|that|as) (?:much|strong)|hint|too (?:much|strong))\b/u;
const SIZE = /^(?:(?:a|an) )?(?:(?:bit|little|touch|tad|lot|much|even|still) )*(?:bigger|larger|smaller|wider|narrower|taller)$/u;
const AMOUNT = /^(?:(?:only|just|make it|a|an) )*(?:(?:bit|little|touch|tad|lot|much|even|still|hint) )*(?:more|less|stronger|weaker|softer|smoother|harder|higher|lower|of it|of that|(?:not (?:so|that|as)|too) (?:much|strong))$/u;
const LEAD_IN = /^(?:(?:no|rather|now|but|and|better|try|use|do|to|as|at|in|by|an?|(?:make|set|change|turn) (?:it|that|this|them)(?: (?:to|into))?)\b,? *)+/u;
const LEAD_OUT = /(?: (?:instead|rather|then|now|again|better))+$/u;
const VALUES = [/\d+(?:\.\d+)? ?(?::|by|x|×) ?\d+(?:\.\d+)?|\bsquare\b/u, /\b(?:jpe?g|png|webp|avif|tiff?|pdf|gif|svg|psd)\b/u,
  /\b(?:red|orange|yellow|green|blue|purple|pink|brown|black|white|gr[ae]y)\b/u, /[+-]?\d+(?:\.\d+)?/u] as const;
const UNIT = / ?(?:%|°|percent|px|pixels?|degrees?|points?|cm|mm|inch(?:es)?|stops?)?(?: (?:wide|high|tall))?/u.source;
const WITH_COLOR = /\b(?:arrow|line|text|shape|fill|brush|border|shadow|background|color|rectangle|ellipse|circle)\b/iu;
const PRONOUN = /\b(?:it|them|that|this)\b/u;
/** Said of the whole photo, whatever was pressed before. */
const WHOLE_PHOTO = /^(?:save|export|download|print|share|undo|resize|crop)\b/u;
const LAYER_WORK = /^(?:flip|mirror|rotate|turn|hide|show|delete|remove|lock|rename|center|align|duplicate)\b/u;

/** What "it" is after a command: the selection it made, or the thing its words or its name speak of. */
export function thingAfter(command: Pick<PressedCommand, 'group' | 'title'>, words: string): string | null {
  if (command.group === 'Select' && !/^(?:deselect|save)/iu.test(command.title)) return 'selection';
  return /\b(selection|text|layer|group|mask)s?\b/iu.exec(`${words} ${command.title}`)?.[1]?.toLowerCase() ?? null;
}

export interface FollowUp { readonly commands: readonly PaletteCommand[]; /** The whole wish, said out: the next sentence goes on from it. */ readonly words: string }

/**
 * What a short sentence asks for when it goes on from a command: "once more", "the other way", "800 instead", "invert it".
 * Null when it says something of its own. It only finds the command to offer; nothing runs here.
 */
export function readCommandFollowUp(commands: readonly PaletteCommand[], sentence: string, last: PressedCommand, read: (words: string) => readonly PaletteCommand[], takesValues: (command: PaletteCommand) => boolean = () => false): FollowUp | null {
  const said = stripConversationalEdgesV1(sentence).replace(/^(?:no|rather),? (?=\S)/u, '');
  const { commandId: lastCommandId, layerId: lastLayerId } = readLayerCommandId(last.id);
  const command = commands.find(entry => entry.id === lastCommandId);
  if (!said || !command) return null;
  const openDoc = useEditorStore.getState().document;
  const activeTextId = !last.offeredUnder && lastCommandId === 'editor.layer.add-text-layer'
    && openDoc?.layers.find(layer => layer.id === openDoc.activeLayerId)?.text ? openDoc.activeLayerId : null;
  const preferredLayerId = lastLayerId ?? activeTextId;
  const narrowLayer = (found: readonly PaletteCommand[]): readonly PaletteCommand[] => {
    if (!preferredLayerId) return found;
    const only = found.filter(entry => readLayerCommandId(entry.id).layerId === preferredLayerId);
    return only.length > 0 ? only : found;
  };
  const readAs = (words: string): FollowUp | null => { const found = narrowLayer(read(words)); return found.length > 0 ? { commands: found, words } : null; };
  const same = (words = last.words): FollowUp => {
    if (lastCommandId === 'editor.layer.change-text' || lastLayerId !== null) {
      const found = readAs(words);
      if (found) return found;
    }
    return { commands: [command], words };
  };
  const takesInput = command.automation?.requiresInput === true || takesValues(command);
  const otherWay = (): FollowUp | null => {
    const title = swapDirection(command.title), words = swapDirection(last.words);
    const pair = title === command.title.toLowerCase() ? undefined
      : commands.find(entry => entry.group === command.group && entry.title.toLowerCase() === title);
    if (pair) return { commands: [pair], words };
    return words === last.words.toLowerCase() ? null : readAs(words);
  };

  if (AGAIN.test(said)) return same();
  if (OTHER_WAY.test(said)) return otherWay();
  const thing = thingAfter(last, last.words);
  const hasText = thing === 'text' && Boolean(openDoc?.layers.some(layer => layer.text));
  if (SIZE.test(said) && (thing === 'text' || thing === 'layer')) return readAs(hasText ? `make the text ${said}` : 'free transform');
  if (hasText && !last.offeredUnder && /^(?:(?:it|that|this)(?:'s| is) )?(?:a (?:bit|little) |way |much )?too (?:small|tiny|big|large)$/u.test(said)) {
    return readAs(`the text is ${said.replace(/^(?:it|that|this)(?:'s| is) /u, '')}`);
  }
  if (hasText && !last.offeredUnder && PRONOUN.test(said) && !WHOLE_PHOTO.test(said)) {
    const onText = readAs(aboutTheThing(said, 'text') ?? said.replace(PRONOUN, 'the text'));
    if (onText?.commands.some(entry => readLayerCommandId(entry.id).layerId !== null)) return onText;
  }
  if (SIZE.test(said) || AMOUNT.test(said)) {
    if (lastCommandId === 'editor.layer.change-text') return LESS.test(said) ? otherWay() ?? same() : same();
    return takesInput || !LESS.test(said) ? same() : otherWay();
  }

  const more = new RegExp(`^(\\d+(?:\\.\\d+)?)${UNIT} (more|less)$`, 'u').exec(said);
  const before = /[+-]?\d+(?:\.\d+)?/u.exec(last.words)?.[0];
  if (more) {
    const sum = Number(before ?? 0) + Number(more[1]) * (more[2] === 'more' ? 1 : -1);
    return before === undefined ? takesInput ? same() : null : readAs(last.words.replace(before, String(sum))) ?? (takesInput ? same() : null);
  }
  const value = said.replace(LEAD_IN, '').replace(LEAD_OUT, '');
  const kind = VALUES.find((pattern, at) => new RegExp(`^(?:${pattern.source})${at === 3 ? UNIT : ''}$`, 'u').test(value));
  if (kind && saysSizeOfPhoto(value, `${last.words} ${command.title}`)) return null;
  if (kind) {
    const old = kind.exec(last.words.toLowerCase())?.[0];
    const words = old === undefined ? `${last.words} ${value}` : last.words.toLowerCase().replace(old, kind.exec(value)![0]);
    if (kind === VALUES[2] && old === undefined) return WITH_COLOR.test(command.title) ? same(words) : null;
    const found = old === undefined ? null : readAs(words);
    if (found?.commands.includes(command)) return same(words);
    return found ?? (takesInput ? same(words) : null);
  }

  if (!thing || !PRONOUN.test(said) || WHOLE_PHOTO.test(said)) return null;
  if (thing !== 'selection' && !LAYER_WORK.test(said) && read(said).length > 0) return null;
  const place = thing === 'selection' ? null : /^(?:put|move|place|bring) \S+ (?:in|to|on) the (middle|center|left|right|top|bottom)$/u.exec(said)?.[1];
  if (place) return readAs(/^(?:middle|center)$/u.test(place) ? `center the ${thing}` : `align layer ${place}`);
  return readAs(aboutTheThing(said, thing) ?? said.replace(PRONOUN, `the ${thing}`));
}
