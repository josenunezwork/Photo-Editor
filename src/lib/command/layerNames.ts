import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { PaletteCommand } from './commandPaletteCore';
import { stripConversationalEdgesV1 } from './requestNormalizer';
import { readLayerWish, withLayerNames, withVerbFirst } from './values/layerValues';
import { isBakedInPhotoText, readTextLayerEdits, textLayerPreview, textLayersCalled } from './values/textLayerWishes';
import { amountsInFigures } from './values/spokenFigures';

/**
 * The layers a sentence calls by name ("hide the headline"), and what it wants done to them. A photo is full of things
 * that share a name with nothing in the Layers panel, so a sentence is only read this way when a layer answers to it.
 */

export type LayerPage = Pick<Document, 'layers' | 'activeLayerId' | 'width' | 'height'>;

const VERB = /^(?:can you |could you |would you |please |i(?:'d| would) like (?:you )?to (?:have )?|i want (?:you )?to |let's )*(hide|show|lock|unlock|mirror|flip|rotate|turn|move|put|place|snap|align|center|centre|bring|send|push|shift|delete|remove|get rid of|duplicate|copy|rename|group|make|give|resize|scale|enlarge|shrink|fit|have) (?:(?:only|just) )?((?:the|my|our) )?/u;
/** An effect is said first and its layer last: "put an outline around the headline". */
const EFFECT_ON = /^(?:put|add|give|apply) (?:an? |some )?(.+?) (?:around|on|to|behind|under) (?:the|my|our) (.+)$/u;
/** What may follow the name. Any other word belongs to the name, so "the logo mug" is no layer called Logo. */
const AFTER_NAME = /^(?:$|(?:to|in|into|on|onto|at|above|below|behind|beneath|under|over|against|by|next|near|up|down|left|right|top|bottom|upper|lower|upside|horizontally|vertically|sideways|exactly|all|clockwise|counterclockwise|bigger|smaller|larger|invisible|visible|look|an?|as|away|halfway|one|twice|half|double|(?:an? )?quarter|\d+)\b)/u;
/** A photo has these itself; only "the photo layer" is a layer. */
const OF_THE_PHOTO = /^(?:photo|image|picture|background|foreground|canvas|page|subject|group|mask|selection|guides?|layers?|it|this|that|everything|all)$/u;
const TEXT_WORDS = /^(?:text|words|lettering|letters)$/u;
const HEADLINE_WORDS = /^(?:headline|title|heading|caption)$/u;
/** The right place belongs to something in the photo, not to the page. */
const BESIDE_A_THING = /\b(?:of|on|onto|in|over|under|behind|above|below|beneath|near|by|next to) (?:the|a|an|my|this|that) (?!(?:very |far )?(?:left|right|top|bottom|upper|lower|middle|center|centre|corner|photo|image|picture|page|canvas|front|back|edge|side)\b)/u;
const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const holds = (text: string, said: string): boolean => ` ${words(text).join(' ')} `.includes(` ${words(said).join(' ')} `);

/** The layers that fit best, from the top; a whole name comes before a part of one, and a name before what a text says. */
function layersCalled(page: LayerPage, said: string, saidLayer: boolean, bakedInPhoto = false): Layer[] {
  const fromTop = [...page.layers].reverse();
  const plain = words(said).join(' ');
  if (!plain || !saidLayer && OF_THE_PHOTO.test(plain)) return [];
  // A photo that fills the page shows its things by name too: with "mug.jpg" open, "the mug" is the one in the photo.
  const fills = (layer: Layer) => layer.type === 'raster' && !layer.text && layer.size.w >= page.width && layer.size.h >= page.height;
  // A white background is a color layer that carries the name of its photo, and it is no mug either.
  const photoNames = new Set(fromTop.filter(fills).map(layer => layer.name));
  const open = saidLayer ? fromTop : fromTop.filter(layer => !fills(layer) && (layer.type === 'raster' || !photoNames.has(layer.name)));
  const texts = open.filter(layer => layer.text);
  const readings: readonly (() => Layer[])[] = [
    () => open.filter(layer => words(layer.name.replace(/\.\w{3,4}$/u, '')).join(' ') === plain && !(TEXT_WORDS.test(plain) && texts.length > 1)),
    () => !bakedInPhoto && TEXT_WORDS.test(plain) ? texts : [],
    () => open.filter(layer => holds(layer.name, plain)),
    () => open.filter(layer => layer.text && holds(layer.text.content, plain)),
    () => !bakedInPhoto && HEADLINE_WORDS.test(plain) && texts.length === 1 ? texts : [],
    () => !bakedInPhoto ? textLayersCalled(page, plain) : [],
    () => saidLayer && /^(?:photo|image|picture|background)$/u.test(plain) && fromTop.at(-1)?.type === 'raster' ? fromTop.slice(-1) : [],
  ];
  for (const fits of readings) { const found = fits(); if (found.length > 0) return found; }
  return [];
}

interface Mention { readonly layers: readonly Layer[]; readonly verb: string; /** What follows the name. */ readonly rest: string; readonly sentence: string }

function readMention(page: LayerPage, sentence: string): Mention | null {
  const bakedInPhoto = isBakedInPhotoText(sentence);
  const effect = EFFECT_ON.exec(sentence);
  if (effect) {
    const layers = layersCalled(page, effect[2]!.replace(/ layer$/u, ''), / layer$/u.test(effect[2]!), bakedInPhoto);
    if (layers.length > 0) return { layers, verb: 'effect', rest: '', sentence: `${sentence.slice(0, -effect[2]!.length).replace(/(?:the|my|our) $/u, '')}this layer` };
  }
  const start = VERB.exec(sentence);
  if (!start) return null;
  const said = sentence.slice(start[0].length).split(' ');
  for (let length = Math.min(5, said.length); length > 0; length -= 1) {
    const rest = said.slice(length).join(' ');
    if (!AFTER_NAME.test(rest)) continue;
    const name = said.slice(0, length).join(' ');
    const saidLayer = / layer$/u.test(name);
    const layers = layersCalled(page, saidLayer ? name.replace(/ layer$/u, '') : name, saidLayer, bakedInPhoto);
    // A look is an effect put on the layer: "make the logo look like a sticker".
    const look = start[1] === 'make' ? /^look like (.+)$/u.exec(rest)?.[1] : undefined;
    if (layers.length > 0) return { layers, verb: start[1]!, rest, sentence: look ? `put ${look} on this layer` : `${start[0].replace(/(?:the|my|our) $/u, '')}this layer ${rest}`.trim() };
  }
  return null;
}

interface Action { readonly id: string; readonly title: (name: string) => string; /** Why there is nothing left to do. */ readonly already?: string }
const TOP_LAYER = 'editor.layer.move-layer-to-top', LAYER_UP = 'editor.layer.move-layer-up', LAYER_DOWN = 'editor.layer.move-layer-down';

/** "Above the photo layer": one step when they are neighbours, all the way when that is where the other one lies. */
function orderAction(page: LayerPage, layer: Layer, rest: string): Action | null {
  const other = /^(above|over|below|under|behind|beneath|in front of|on top of) (?:the |my )?(.+?) layer$/u.exec(rest);
  if (other) {
    const target = layersCalled(page, other[2]!, true)[0];
    if (!target || target.id === layer.id) return null;
    const up = /above|over|front|top/u.test(other[1]!);
    const at = page.layers.indexOf(target), from = page.layers.indexOf(layer);
    const id = up ? at === page.layers.length - 1 && from < at - 1 ? TOP_LAYER : LAYER_UP : at === 0 && from > 1 ? 'editor.layer.move-layer-to-bottom' : LAYER_DOWN;
    return { id, title: name => `Move ${name} ${up ? 'above' : 'below'} ${quoted(target)}` };
  }
  if (/^(?:all the way )?to the (?:very )?front$|^on top of everything$/u.test(rest)) return { id: TOP_LAYER, title: name => `Bring ${name} to the front` };
  if (/^(?:all the way )?to the (?:very )?back$|^behind everything$/u.test(rest)) return { id: 'editor.layer.move-layer-to-bottom', title: name => `Send ${name} to the back` };
  return null;
}

/** Where on the page. A place beside something in the photo, or "a bit to the left", is for the person's own hand. */
function placeAction(layer: Layer, verb: string, rest: string): Action | null {
  const byHand: Action = { id: 'tool:move', title: name => `Move ${name} by hand` };
  const centers = /^cent(?:er|re)$/u.test(verb);
  if (/\bselect(?:ion|ed)\b/u.test(rest)) return null;
  if (!rest) return centers ? center(layer) : /^(?:move|shift)$/u.test(verb) ? byHand : null;
  if (BESIDE_A_THING.test(rest) || /\b(?:bit|little|slightly|\d+)\b/u.test(rest)) return /^(?:move|shift|push)$/u.test(verb) ? byHand : null;
  const across = /\bleft\b/u.test(rest) ? 'left' : /\bright\b(?! (?:in|at|on|to|against)\b)/u.test(rest) ? 'right' : null;
  const down = /\b(?:top|upper|up)\b/u.test(rest) ? 'top' : /\b(?:bottom|lower|down)\b(?<!halfway down)/u.test(rest) ? 'bottom' : null;
  const middle = /\b(?:middle|cent(?:er|re)|halfway)\b/u.test(rest);
  const snap = (place: string, where: string): Action => ({ id: `editor.layer.snap-layer-to-canvas-${place}`, title: name => `Move ${name} to the ${where}` });
  if (across && down) return snap(`${down}-${across}`, `${down} ${across} corner`);
  if (down && middle) return snap(`${down}-center`, `${down} center`);
  if (across && middle) return snap(`center-${across}`, `middle of the ${across} edge`);
  if (across || down) return { id: `editor.layer.align-layer-${across ?? down!}`, title: name => `Move ${name} to the ${across ?? down!} edge` };
  return middle ? center(layer) : null;
}
const center = (layer: Layer): Action => ({ id: layer.text ? 'editor.layer.center-text-in-canvas' : 'editor.layer.center-layer-in-canvas', title: name => `Center ${name}` });

/** What the words want done to this layer; null leaves the choice to the reading every other sentence gets. */
function readAction(page: LayerPage, layer: Layer, { verb, rest, sentence }: Mention): Action | null {
  if (/\bshow (?:only|just) /u.test(sentence)) return null;
  const alone = !rest || rest === 'away';
  const shows = verb === 'show' || verb === 'make' && rest === 'visible', hides = verb === 'hide' || verb === 'make' && rest === 'invisible';
  if (hides && (alone || verb === 'make') || shows && (alone || verb === 'make')) return { id: 'editor.layer.toggle-layer', title: name => `${hides ? 'Hide' : 'Show'} ${name}`, already: layer.visible === shows ? `It is ${hides ? 'hidden' : 'shown'} already.` : undefined };
  if (/^(?:un)?lock$/u.test(verb) && alone) return { id: 'editor.layer.toggle-layer-lock', title: name => `${verb === 'lock' ? 'Lock' : 'Unlock'} ${name}`, already: layer.locked === (verb === 'lock') ? `It is ${verb === 'lock' ? 'locked already' : 'not locked'}.` : undefined };
  if (/^(?:delete|remove|get rid of)$/u.test(verb) && alone) return { id: 'editor.layer.delete-layer', title: name => `Delete ${name}` };
  if (verb === 'rename') return { id: 'editor.layer.rename-layer', title: name => `Rename ${name}` };
  if (verb === 'mirror' || verb === 'flip') {
    const vertical = /\b(?:upside|vertically|top to bottom)\b/u.test(rest);
    return { id: `editor.layer.flip-layer-${vertical ? 'vertical' : 'horizontal'}`, title: name => `Flip ${name} ${vertical ? 'top to bottom' : 'left to right'}` };
  }
  if (/^(?:rotate|turn)$/u.test(verb) && /\d ?(?:°|degrees?\b|deg\b)/u.test(rest) && !/\b(?:90|180) /u.test(rest)) return { id: 'editor.layer.turn-layer', title: name => `Turn ${name}` };
  if (verb === 'rotate' || verb === 'turn' && !/^(?:in)?to (?!the )/u.test(rest)) {
    if (/\bupside\b/u.test(rest) || !/\b90\b|clockwise|^to the (?:left|right)$|^(?:left|right)$/u.test(rest)) return { id: 'editor.edit.free-transform', title: name => `Turn ${name} by hand` };
    const left = /\bleft\b|counterclockwise/u.test(rest);
    return { id: `editor.layer.rotate-layer-90-${left ? 'ccw' : 'cw'}`, title: name => `Turn ${name} 90° ${left ? 'left' : 'right'}` };
  }
  if (/^(?:resize|scale|enlarge|shrink)$/u.test(verb) && !/\b(?:select|fit)/u.test(rest) || verb === 'make' && /^(?:an? (?:bit|little) )?(?:bigger|smaller|larger)$|^(?:twice|half|double) (?:as big|the size|as large|its size)$/u.test(rest)) return { id: 'editor.edit.free-transform', title: name => `Resize ${name} by hand` };
  if (/^(?:move|put|place|snap|align|center|centre|bring|send|push|shift|have)$/u.test(verb)) return orderAction(page, layer, rest) ?? placeAction(layer, verb, rest);
  return null;
}

/** The words on the photo tell a person more than "Text 3" does. */
const shownName = (layer: Layer): string => layer.text?.content.trim() ? textLayerPreview(layer) : layer.name;
const quoted = (layer: Layer): string => { const name = shownName(layer); return `“${name.length > 28 ? `${name.slice(0, 27).trimEnd()}…` : name}”`; };
/** Two layers may share one name; then where they lie tells them apart. */
function nameAmong(layer: Layer, layers: readonly Layer[]): string {
  const same = layers.filter(other => shownName(other) === shownName(layer));
  if (same.length < 2) return quoted(layer);
  return `the ${same[0] === layer ? 'upper' : same.at(-1) === layer ? 'lower' : 'middle'} ${quoted(layer)}`;
}

/** Commands that make, count or gather layers do not work on the one that was named. */
const OTHER_LAYERS = /\.(?:new-|add-(?!contact-shadow)|(?:[a-z-]+-)?all-|merge-|stamp-|[a-z-]*selected)|words-on-photo|bounds/u;
const worksOnNamedLayer = (command: PaletteCommand): boolean => command.group === 'Layer Effects Presets' || command.group === 'Layer' && !OTHER_LAYERS.test(command.id);
const FREE_WHEN_LOCKED = /\.(?:toggle-|rename-|duplicate-)/u;

const ON_LAYER = '@layer:';
/** The layer a button is for and the menu command it runs there: choose the layer, then run the command. */
export function readLayerCommandId(id: string): Readonly<{ commandId: string; layerId: string | null }> {
  const at = id.indexOf(ON_LAYER);
  return at < 0 ? { commandId: id, layerId: null } : { commandId: id.slice(0, at), layerId: id.slice(at + ON_LAYER.length) };
}
/** What Ask says over the buttons for a named layer; null when these are not for one. */
export function layerCommandLine(commands: readonly PaletteCommand[], held = false): string | null {
  const layers = new Set(commands.map(({ id }) => readLayerCommandId(id).layerId));
  if (layers.size === 0 || layers.has(null)) return null;
  if (layers.size > 2) return 'Which one?';
  if (commands.some(command => command.enabled)) return 'One press does it.';
  if (held) return 'Done.';
  return commands.every(command => command.alreadySatisfied) ? 'Nothing to change.' : 'This can’t be done yet.';
}

function onLayer(command: PaletteCommand, page: LayerPage, layer: Layer, title: string, already?: string, blocked?: string): PaletteCommand {
  // The menu speaks for the active layer; about any other one only its lock is known before it is chosen.
  const locked = !FREE_WHEN_LOCKED.test(command.id) && layerHasLockedAncestry(page, layer);
  const state = already ? { enabled: false, disabledReason: already, alreadySatisfied: true }
    : blocked ? { enabled: false, disabledReason: blocked, alreadySatisfied: false }
    : locked ? { enabled: false, disabledReason: `${quoted(layer)} is locked. Unlock it first.`, alreadySatisfied: false }
    : layer.id === page.activeLayerId ? { enabled: command.enabled, disabledReason: command.disabledReason, alreadySatisfied: command.alreadySatisfied }
    : { enabled: true, disabledReason: undefined, alreadySatisfied: false };
  return { ...command, ...state, id: `${command.id}${ON_LAYER}${layer.id}`, title };
}

/** The buttons for the layers a sentence names, or none when it names no layer or nothing the menu does to one. */
export function namedLayerCommands(commands: readonly PaletteCommand[], page: LayerPage, text: string, read: (sentence: string) => readonly PaletteCommand[]): PaletteCommand[] {
  const textEdits = readTextLayerEdits(page, text);
  const changeText = textEdits.length > 0 ? commands.find(({ id }) => id === 'editor.layer.change-text') : undefined;
  if (changeText) {
    const offered = textEdits.slice(0, 3).map(edit => onLayer(changeText, page, edit.layer, edit.title, edit.already, edit.blocked));
    const only = textEdits.length === 1 ? textEdits[0]!.layer : null;
    const unlock = only?.locked && offered[0]?.enabled === false ? commands.find(({ id }) => id === 'editor.layer.toggle-layer-lock') : undefined;
    return unlock ? [...offered, onLayer(unlock, page, only!, `Unlock ${quoted(only!)}`)] : offered;
  }
  const spoken = withLayerNames(page, stripConversationalEdgesV1(text));
  const wish = readLayerWish(amountsInFigures(spoken)), wished = wish ? layersCalled(page, wish.name, false) : [];
  const setting = wish && commands.find(({ id }) => id === wish.id);
  if (wish && setting && wished.length > 0) return wished.slice(0, 3).map(layer => onLayer(setting, page, layer, wish.title(nameAmong(layer, wished))));
  const mention = readMention(page, spoken) ?? readMention(page, withVerbFirst(spoken));
  if (!mention) return [];
  const offered = mention.layers.slice(0, 3).flatMap(layer => {
    const name = nameAmong(layer, mention.layers);
    const action = readAction(page, layer, mention);
    const command = action ? commands.find(({ id }) => id === action.id) : read(mention.sentence).find(worksOnNamedLayer);
    if (!command) return [];
    const plain = command.title.replace(/^Apply (.+) FX$/u, '$1');
    return [onLayer(command, page, layer, action?.title(name) ?? (/\bLayer\b/u.test(plain) ? plain.replace(/\b(?:This )?Layer\b/u, name) : `${plain} on ${name}`), action?.already)];
  });
  const only = mention.layers.length === 1 ? mention.layers[0]! : null;
  const unlock = only?.locked && offered[0]?.enabled === false ? commands.find(({ id }) => id === 'editor.layer.toggle-layer-lock') : undefined;
  return unlock ? [...offered, onLayer(unlock, page, only!, `Unlock ${quoted(only!)}`)] : offered;
}
