import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import type { ExportFormat } from '@/lib/export/exportFormats';
import { stripConversationalEdgesV1 } from './requestNormalizer';
import type { AskedValues } from './askedValues';
import type { PaletteCommand } from './commandPaletteCore';
import { readLayerCommandId } from './layerNames';
import { isProjectPageActive, type ProjectExportScope } from './projectCommandTwins';
import { readProjectExportScope, switchCommandsToProjectTwins } from './projectExportWish';
import { commandForAmounts, CUT_OFF } from './values/figureCommands';
import { pixelsOf, readPlace, type Place } from './values/places';
import { readSaidWords } from './values/spokenWords';
import { amountsInFigures } from './values/spokenFigures';
import { NEEDED } from './values/startValues';
import type { TextLayerPatch } from './values/textLayerWishes';
import { readColor, readTableValues, type Spec, type Start } from './values/tableValues';

/**
 * The numbers, colors and formats of a sentence, for the command it names: "resize to 1200 wide" opens Image Size with
 * 1200 in it. A value a command cannot take is said in `note`, never dropped or bent to fit.
 */

/** What the caller knows about a command: the values it declares (`EDITOR_COMMAND_PARAMETERS_V1`), what they start with, and whether it changes only what is selected. */
export type CommandTable = Readonly<{ specs: readonly Spec[]; start?: Start; staysInSelection?: boolean }>;
export interface PhotoSize { readonly width: number; readonly height: number; readonly dpi: number }
export type AskedExport = Readonly<{ format?: ExportFormat; quality?: number; longEdge?: number; maxBytes?: number }>;
export interface CommandValues {
  /** What the button says besides the command's name: "1,200 px wide". */
  readonly label?: string;
  readonly note?: string;
  /** The figures as they were said, by plain names. */
  readonly said: Readonly<Record<string, string | number>>;
  readonly window?: AskedValues;
  readonly export?: AskedExport;
  /** Chosen scope when an export wish resolves to the open project page's export twin. */
  readonly projectExport?: Readonly<{ scope: ProjectExportScope }>;
  /** Clockwise. */
  readonly turn?: number;
  /** 2 is 200%. */
  readonly zoom?: number;
  /** What a tool is taken up with. */
  readonly tool?: Readonly<{ size?: number; color?: string }>;
  readonly cropRatio?: readonly [number, number];
  /** Only the parameters that were said; the caller adds the rest as the command's window would start with them. */
  readonly parameters?: Readonly<Record<string, number | string | boolean>>;
  /** Direct style or wording change for a text layer (e.g. font weight), applied in one History step. */
  readonly textPatch?: TextLayerPatch;
  /** The crop that gives a size its shape, or the selection that keeps an effect to its place, offered beside it. */
  readonly beside?: PaletteCommand;
  /** What `beside` does; it then has to come first. */
  readonly besideValues?: CommandValues;
}

const NUMBER = '(\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?)';
const UNIT = '(px|pixels?|cm|centimet(?:er|re)s?|mm|millimet(?:er|re)s?|inch(?:es)?|in(?= wide| high| tall|$)|percent|%)';
const PAIR = new RegExp(`${NUMBER} ?${UNIT}? ?(?:by|x|×) ?${NUMBER} ?${UNIT}?`, 'u');
const ACROSS = new RegExp(`${NUMBER} ?${UNIT}? (?:wide|across|in width)\\b|\\bwidth(?: (?:of|to|is|at))? ${NUMBER} ?${UNIT}?`, 'u');
const DOWN = new RegExp(`${NUMBER} ?${UNIT}? (?:high|tall|in height)\\b|\\bheight(?: (?:of|to|is|at))? ${NUMBER} ?${UNIT}?`, 'u');
const LONG = new RegExp(`${NUMBER} ?${UNIT}? (?:on|along|at) the long(?:er|est)? (?:side|edge)|\\blong(?:er|est)? (?:side|edge)(?: (?:of|to|is|at))? ${NUMBER} ?${UNIT}?`, 'u');
const LENGTH = new RegExp(`${NUMBER} ?${UNIT}`, 'u');
const PERCENT = /(\d+(?:\.\d+)?) ?(?:%|percent)/u;
const FORMATS: Readonly<Record<string, ExportFormat>> = { jpg: 'jpeg', jpeg: 'jpeg', jepg: 'jpeg', png: 'png', webp: 'webp', avif: 'avif', tif: 'tiff', tiff: 'tiff', bmp: 'bmp', pdf: 'pdf' };
const FORMAT = new RegExp(`\\b(${Object.keys(FORMATS).join('|')})\\b`, 'u');
const FORMAT_NAMES: Readonly<Record<ExportFormat, string>> = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', avif: 'AVIF', tiff: 'TIFF', bmp: 'BMP', pdf: 'PDF' };
const WITH_QUALITY: ReadonlySet<string> = new Set(['jpeg', 'webp', 'avif']);
const PRESET_RATIOS: Readonly<Record<string, string>> = { '1:1': 'square', '4:3': '4-3', '4:5': '4-5', '3:2': '3-2', '18:13': '18-13', '16:9': '16-9', '9:16': '9-16' };
const SELECTION_KINDS = { 'editor.select.feather': 'feather', 'editor.select.grow': 'grow', 'editor.select.shrink': 'shrink', 'editor.select.border': 'border' } as const;

const plain = (sentence: string): string => amountsInFigures(stripConversationalEdgesV1(sentence)).replace(/(\d);(?=\d)/gu, '$1:');
const figure = (text: string): number => Number(text.replaceAll(',', ''));
const shown = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 2 });

type Unit = 'px' | '%' | 'in' | 'cm';
interface Length { readonly value: number; readonly unit: Unit }
function lengthOf(number: string, unit: string | undefined): Length {
  const value = figure(number);
  if (!unit || unit.startsWith('p') && unit !== 'percent') return { value, unit: 'px' };
  if (unit === '%' || unit === 'percent') return { value, unit: '%' };
  if (unit.startsWith('in')) return { value, unit: 'in' };
  return unit.startsWith('mm') || unit.startsWith('mil') ? { value: value / 10, unit: 'cm' } : { value, unit: 'cm' };
}
const read = (pattern: RegExp, text: string): Length | null => {
  const found = pattern.exec(text);
  return !found ? null : found[1] ? lengthOf(found[1], found[2]) : lengthOf(found[3]!, found[4]);
};
function pixels({ value, unit }: Length, side: number, dpi: number): number {
  return Math.round(unit === 'px' ? value : unit === '%' ? side * value / 100 : unit === 'in' ? value * dpi : value / 2.54 * dpi);
}
const said = ({ value, unit }: Length): string => `${shown(value)}${unit === '%' ? '%' : ` ${unit}`}`;
const fits = (px: number): boolean => px >= 1 && px <= MAX_PROJECT_DIMENSION;
const TOO_LARGE = `A side can be 1 to ${shown(MAX_PROJECT_DIMENSION)} px.`;

function pairOf(text: string): readonly [Length, Length] | null {
  const found = PAIR.exec(text);
  return found && [lengthOf(found[1]!, found[2] ?? found[4]), lengthOf(found[3]!, found[4] ?? found[2])];
}

const divisor = (a: number, b: number): number => (b === 0 ? a : divisor(b, a % b));
function cropFor(commands: readonly PaletteCommand[], width: number, height: number): { command: PaletteCommand; ratio: readonly [number, number] } | null {
  const by = divisor(width, height), ratio = [width / by, height / by] as const;
  const preset = PRESET_RATIOS[ratio.join(':')];
  const id = preset ? `tool-options:crop:${preset}` : 'tool:crop';
  const command = commands.find(entry => entry.id === id);
  return command ? { command, ratio } : null;
}

function imageSize(text: string, photo: PhotoSize, commands: readonly PaletteCommand[]): CommandValues | null {
  const open = (px: number, side: 'width' | 'height', unit: Unit) => {
    const size = side === 'width' ? { width: px, height: Math.max(1, Math.round(px * photo.height / photo.width)) }
      : { width: Math.max(1, Math.round(px * photo.width / photo.height)), height: px };
    return fits(size.width) && fits(size.height) ? { window: 'image-size', ...size, unit } as const : null;
  };
  const pair = pairOf(text);
  if (pair) {
    const [across, down] = pair, width = pixels(across, photo.width, photo.dpi), height = pixels(down, photo.height, photo.dpi);
    const window = open(width, 'width', across.unit);
    if (!window || !fits(height)) return { said: {}, note: TOO_LARGE };
    if (Math.abs(window.height - height) <= 1) {
      return { said: { width: across.value, height: down.value }, window: { ...window, height }, label: `${shown(across.value)} × ${said(down)}` };
    }
    const crop = cropFor(commands, width, height);
    return {
      said: { width: across.value }, window, label: `${said(across)} wide`,
      note: `A height of ${said(down)} would stretch the photo.${crop ? ' Crop it to that shape first.' : ''}`,
      ...(crop ? { beside: crop.command } : {}),
    };
  }
  const long = read(LONG, text);
  const wide = long ? photo.width >= photo.height ? long : null : read(ACROSS, text);
  const high = long ? wide ? null : long : read(DOWN, text);
  const side = wide ? 'width' : 'height', length = wide ?? high;
  if (length) {
    const window = open(pixels(length, photo[side], photo.dpi), side, length.unit);
    return window ? { said: { [side]: length.value }, window, label: `${said(length)} ${wide ? 'wide' : 'high'}` } : { said: {}, note: TOO_LARGE };
  }
  const share = PERCENT.exec(text);
  if (!share) return null;
  const by = /\bby (?=\d)/u.test(text), smaller = /\b(?:smaller|shrink|reduce|less)\b/u.test(text), larger = /\b(?:bigger|larger|enlarge|more|increase|grow)\b/u.test(text);
  const percent = !/\d%? as\b/u.test(text) && (by || larger || /\bsmaller\b/u.test(text)) && (smaller || larger) ? 100 + (smaller ? -1 : 1) * Number(share[1]) : Number(share[1]);
  const window = open(Math.round(photo.width * percent / 100), 'width', '%');
  return window ? { said: { percent }, window, label: `${shown(percent)}%` } : { said: {}, note: TOO_LARGE };
}

function canvasSize(text: string, photo: PhotoSize): CommandValues | null {
  const color = readColor(text), white = color?.said === 'white';
  const filled = color ? `, ${color.name}` : '';
  // The window fills with white or with the background color, evenly; another color or a single side is done at once.
  const result = (size: { width: number; height: number } | null, margin: number | null, unit: Unit, figures: Record<string, number>, label: string, anchor: string | null = null): CommandValues => {
    const all = size ?? { width: photo.width + 2 * (margin ?? 0), height: photo.height + 2 * (margin ?? 0) };
    if (!fits(all.width) || !fits(all.height)) return { said: {}, note: TOO_LARGE };
    const atOnce = anchor !== null || color !== null && !white;
    return { said: { ...figures, ...(margin ? { pixels: margin } : {}), ...(color ? { color: color.said } : {}) }, label: label + filled,
      ...(atOnce ? { parameters: { ...all, anchor: anchor ?? 'center', fill: color ? 'color' : 'transparent', color: color?.hex ?? '#ffffff' } } : { window: { window: 'canvas-size', size, margin, unit, white } }) };
  };
  const pair = pairOf(text);
  if (pair) {
    const width = pixels(pair[0], photo.width, photo.dpi), height = pixels(pair[1], photo.height, photo.dpi);
    return result({ width, height }, null, pair[0].unit, { width, height }, `${shown(pair[0].value)} × ${said(pair[1])}`);
  }
  const more = new RegExp(`${NUMBER} ?${UNIT}? (wider|taller|higher)\\b`, 'u').exec(text);
  if (more) {
    const length = lengthOf(more[1]!, more[2]), side = more[3] === 'wider' ? 'width' : 'height';
    const px = photo[side] + pixels(length, photo[side], photo.dpi);
    return result({ width: photo.width, height: photo.height, [side]: px }, null, length.unit, { [side]: px }, `${said(length)} ${more[3]}`);
  }
  const wide = read(ACROSS, text), high = wide ? null : read(DOWN, text), length = wide ?? high;
  const border = /\b(?:borders?|margins?|padding|space|frame|room)\b/u.test(text);
  if (length && !border) {
    const side = wide ? 'width' : 'height', px = pixels(length, photo[side], photo.dpi);
    return result({ width: photo.width, height: photo.height, [side]: px }, null, length.unit, { [side]: px }, `${said(length)} ${wide ? 'wide' : 'high'}`);
  }
  const bare = border && !length ? /\b(\d+(?:\.\d+)?)\b/u.exec(text)?.[1] : undefined;
  const around = length ?? read(LENGTH, text) ?? (bare ? lengthOf(bare, undefined) : null);
  const side = around ? /\b(top|above|bottom|below|under|left|right)\b/u.exec(text)?.[1]?.replace('above', 'top').replace(/below|under/u, 'bottom') : undefined;
  if (around && side) {
    const upright = side === 'top' || side === 'bottom', extra = pixels(around, upright ? photo.height : photo.width, photo.dpi), size = { width: photo.width + (upright ? 0 : extra), height: photo.height + (upright ? extra : 0) };
    // The photo stays at the other side, so the new space is where it was asked for.
    return result(size, null, around.unit, upright ? { height: size.height } : { width: size.width }, `${said(around)} ${upright ? 'at the' : 'on the'} ${side}`, { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }[side]!);
  }
  if (around) {
    // The window reads a percent margin of the longer side.
    const margin = pixels(around, Math.max(photo.width, photo.height), photo.dpi);
    return result(null, margin, around.unit, { width: photo.width + 2 * margin, height: photo.height + 2 * margin }, `${said(around)} on every side`);
  }
  if (white) return { said: { color: 'white' }, label: 'white', note: 'Set how wide it is there.', window: { window: 'canvas-size', size: null, margin: 0, unit: 'px', white } };
  return color ? { said: { color: color.said }, note: 'Say how wide, or set it there.' } : null;
}

/** "A small one for e-mail": no figure is said, and the size of the last export would be sent. As the Web preset has it. */
const FOR_MAIL = /\b(?:for|by|via|per|in|to) (?:an? |my )?e-?mail\b|\be-?mail (?:it|this)\b/u, MAIL = { longEdge: 2048, quality: 0.82 };

function exportAs(text: string, photo: PhotoSize): CommandValues | null {
  const name = FORMAT.exec(text)?.[1], format = name ? FORMATS[name] : undefined;
  const limit = /\b(?:under|below|max(?:imum)?|at most|up to|less than|(?:no |not )?(?:smaller|bigger|larger|more|over) than|not over) (?:of )?(\d+(?:\.\d+)?) ?([km])b\b/u.exec(text);
  const share = PERCENT.exec(text) ?? /\bquality (?:of |at )?(\d+)\b/u.exec(text) ?? new RegExp(`${FORMAT.source}(?: at)? (\\d{1,3})$`, 'u').exec(text)?.slice(1) ?? null, quality = share ? Number(share[1]) : undefined;
  const wide = read(ACROSS, text), high = wide ? null : read(DOWN, text), long = wide ?? high ?? read(LONG, text);
  const notes: string[] = [];
  let longEdge: number | undefined;
  if (long) {
    const side = wide ? photo.width : high ? photo.height : Math.max(photo.width, photo.height);
    const px = pixels(long, side, photo.dpi);
    if (px >= 1 && px <= side) longEdge = Math.round(px * Math.max(photo.width, photo.height) / side);
    else notes.push(`The photo is ${shown(side)} px ${high ? 'high' : 'wide'}, and Export doesn’t enlarge it.`);
  }
  const hasQuality = quality !== undefined && quality >= 1 && quality <= 100 && (!format || WITH_QUALITY.has(format));
  if (quality !== undefined && !hasQuality) notes.push(format ? `${FORMAT_NAMES[format]} has no quality setting.` : 'Quality goes from 1 to 100%.');
  const maxBytes = limit ? Math.round(Number(limit[1]) * (limit[2] === 'k' ? 1_000 : 1_000_000)) : undefined;
  const label = [format && FORMAT_NAMES[format], longEdge && long && `${said(long)} ${wide ? 'wide' : high ? 'high' : 'long edge'}`,
    hasQuality && `${shown(quality)}%`, limit && `under ${limit[1]} ${limit[2] === 'k' ? 'kB' : 'MB'}`].filter(Boolean).join(', ');
  if (!label && notes.length === 0) {
    return FOR_MAIL.test(text) && Math.max(photo.width, photo.height) > MAIL.longEdge
      ? { said: {}, label: `${shown(MAIL.longEdge)} px for e-mail`, export: { format: 'jpeg', ...MAIL } } : null;
  }
  return {
    said: { ...(format ? { format: format === 'jpeg' ? 'jpg' : format } : {}), ...(hasQuality ? { percent: quality } : {}), ...(longEdge && long ? { [high ? 'height' : 'width']: long.value } : {}) },
    ...(label ? { label, export: { format, longEdge, maxBytes, ...(hasQuality ? { quality: quality / 100 } : {}) } } : {}),
    ...(notes.length > 0 ? { note: notes.join(' ') } : {}),
  };
}

function guide(text: string, photo: PhotoSize): CommandValues | null {
  const found = read(LENGTH, text) ?? (/\b\d+(?:\.\d+)?\b/u.test(text) ? lengthOf(/\b\d+(?:\.\d+)?\b/u.exec(text)![0], undefined) : null);
  if (!found) return null;
  const lies = /\bhorizontal|from the (?:top|bottom)\b/u.test(text), side = lies ? photo.height : photo.width, from = pixels(found, side, photo.dpi), far = /\bfrom the (bottom|right)\b/u.exec(text)?.[1], position = far ? side - from : from;
  if (position < 0 || position > side) return { said: {}, note: `The photo is ${shown(side)} px ${lies ? 'high' : 'wide'}.` };
  return { said: { [found.unit === '%' ? 'percent' : 'pixels']: found.value }, parameters: { direction: lies ? 'horizontal' : 'vertical', position }, label: `${said(found)} from the ${far ?? (lies ? 'top' : 'left')}` };
}

/** "A red brush, 20 pixels": the tool as it is taken up. */
function takenUp(id: string, text: string): CommandValues | null {
  const color = readColor(text), found = /^tool:(?:brush|pencil)$/u.test(id) ? /\b(\d+(?:\.\d+)?)(?! ?(?:%|°))/u.exec(text) : null, size = found ? Number(found[1]) : undefined, fits = size !== undefined && size >= 1 && size <= 1000;
  if (!color && !fits) return null;
  return { said: { ...(fits ? { radius: size } : {}), ...(color ? { color: color.said } : {}) }, tool: { ...(fits ? { size } : {}), ...(color ? { color: color.hex } : {}) },
    label: `(${[color?.name, fits && `${shown(size)} px`].filter(Boolean).join(', ')})` };
}

/** The half or the corner itself for a selection; for a cut, everything but it. */
function partOfPhoto(id: string, text: string, photo: PhotoSize): CommandValues | null {
  const strip = id === 'editor.image.crop-to-box' ? CUT_OFF.exec(text) : null;
  if (strip) {
    const side = strip[3]!, across = side === 'left' || side === 'right', whole = across ? photo.width : photo.height, cut = pixels(lengthOf(strip[1]!, strip[2]), whole, photo.dpi);
    if (cut < 1 || cut >= whole) return { said: {}, note: 'That would leave nothing of the photo.' };
    return { said: { [strip[2] === '%' ? 'percent' : 'pixels']: Number(strip[1]), area: side }, label: `(${said(lengthOf(strip[1]!, strip[2]))} off the ${side})`,
      parameters: { x: side === 'left' ? cut : 0, y: side === 'top' ? cut : 0, width: photo.width - (across ? cut : 0), height: photo.height - (across ? 0 : cut) } };
  }
  const place = readPlace(text);
  if (!place?.isPart) return null;
  const part = pixelsOf(place, photo), label = placeName(place);
  if (id === 'editor.select.rectangle') return { said: { area: place.name }, label: `(${label})`, parameters: { ...part, mode: 'replace' } };
  const isAcross = part.height === photo.height, left = isAcross ? photo.width - part.width : photo.height - part.height;
  if (isAcross === (part.width === photo.width) || !/\b(?:off|away)\b/u.test(text) || place.anchor === 'center') return null;
  const kept = isAcross ? { x: part.x === 0 ? part.width : 0, y: 0, width: left, height: photo.height } : { x: 0, y: part.y === 0 ? part.height : 0, width: photo.width, height: left };
  return { said: { area: place.name }, label: `(cuts the ${label} off)`, parameters: kept };
}

const TURN = /(-?\d+(?:\.\d+)?) ?(?:°|degrees?|deg)/u;
function straighten(text: string): CommandValues | null {
  const found = TURN.exec(text);
  if (!found) return null;
  const left = /\b(?:left|ccw|counter-?clockwise|anti-?clockwise)\b/u.test(text);
  const turn = (left ? -1 : 1) * Number(found[1]);
  if (Math.abs(turn) > 45) return { said: {}, note: 'Straighten turns up to 45°.' };
  return { said: { degrees: turn }, turn, label: `${shown(Math.abs(turn))}° ${turn < 0 ? 'left' : 'right'}` };
}

/** "opacity 40" and "60% transparent" are the same place on one scale. */
function layerOpacity(text: string): CommandValues | null {
  const found = /\b(\d+(?:\.\d+)?)(?![\d.]* ?(?:px|pixels?|°|deg))/u.exec(text), said = found ? Number(found[1]) : /\bhalf\b/u.test(text) ? 50 : NaN;
  if (Number.isNaN(said)) return null;
  const percent = Math.round(/\b(?:transparen(?:t|cy)|see[- ]through)\b/u.test(text) ? 100 - said : said);
  if (percent < 0 || percent > 100) return { said: {}, note: 'Opacity goes from 0 to 100%.' };
  return { said: { percent }, parameters: { percent }, label: `${shown(percent)}%` };
}

/** The angle counts from upright, so the button says "to": a layer that leans already is not turned by that much more. */
function layerAngle(text: string): CommandValues | null {
  const found = TURN.exec(text);
  if (!found) return null;
  const degrees = (/\b(?:left|ccw|counter-?clockwise|anti-?clockwise)\b/u.test(text) ? -1 : 1) * Number(found[1]);
  if (Math.abs(degrees) > 180) return { said: {}, note: 'A layer turns up to 180° each way.' };
  return { said: { degrees }, parameters: { degrees }, label: `to ${shown(Math.abs(degrees))}°${degrees < 0 ? ' left' : degrees > 0 ? ' right' : ''}` };
}

/** Bare counts of photos or people ("2 photos", "6 pictures") are not numeric tool settings. */
const ITEM_COUNT_FOLLOWS = /^\s+(?:photos?|pictures?|images?|shots?|files?|tabs?|people|persons?|strangers?)\b/u;

/** A figure nobody took. One that is part of the command's own name ("Rotate 90°", "4:5") was taken. */
function leftover(text: string, title: string): string | null {
  const names: readonly string[] = title.match(/\d+/gu) ?? [];
  const found = [...text.matchAll(/(?<![\w#.:-])([-+]?\d+(?:\.\d+)?) ?(%|percent|px|pixels?|°|degrees?|cm|mm|inch(?:es)?|stops?|levels|colors|kb|mb)?(?![\w.:])/gu)]
    .filter((match) => {
      const [, number, unit] = match;
      if (names.includes(number!.replace(/^[-+]/u, ''))) return false;
      if (!unit && ITEM_COUNT_FOLLOWS.test(text.slice((match.index ?? 0) + match[0].length))) return false;
      return true;
    });
  if (found.length === 0) return null;
  const words = found.map(([, number, unit]) => `${number}${!unit ? '' : /^(?:%|percent)$/u.test(unit) ? '%' : /^(?:°|deg)/u.test(unit) ? '°' : /^p/u.test(unit) ? ' px' : /^(?:kb|mb)$/u.test(unit) ? ` ${unit.toUpperCase()}` : ` ${unit}`}`);
  return `Set ${words.join(' and ')} there.`;
}

const OF_THE_WHOLE_PHOTO = /^(?:tool-options:crop:straighten|editor\.image\.(?:image-size|canvas-size|(?:rotate|flip).*))$/u;

/** What `command` can do with the figures in `sentence`; null when it names none. */
export function readCommandValues(command: PaletteCommand, sentence: string, photo: PhotoSize, commands: readonly PaletteCommand[], table?: CommandTable): CommandValues | null {
  const values = valuesOf(command, sentence, photo, commands, table), only = OF_THE_WHOLE_PHOTO.test(command.id) ? ONLY.exec(plain(sentence))?.[1] : undefined;
  if (!only || /\b(?:photo|picture|image|width|height)$/u.test(only)) return values;
  return { said: {}, ...values, note: [values?.note, `Left out: only ${only}.`].filter(Boolean).join(' ') };
}

function valuesOf(command: PaletteCommand, sentence: string, photo: PhotoSize, commands: readonly PaletteCommand[], table: CommandTable = { specs: [] }): CommandValues | null {
  const text = plain(sentence), id = readLayerCommandId(command.id).commandId;
  if (id === 'editor.image.image-size') return imageSize(text, photo, commands);
  if (id === 'editor.image.canvas-size') return canvasSize(text, photo);
  if (id === 'editor.file.export-as') {
    const values = exportAs(text, photo);
    if (!isProjectPageActive()) return values;
    const scope = readProjectExportScope(sentence);
    return {
      ...values,
      said: { ...values?.said, scope },
      projectExport: { scope },
    };
  }
  if (id === 'tool-options:crop:straighten') return straighten(text);
  if (id.startsWith('tool-options:crop:') || id === 'tool:crop') {
    const pair = pairOf(text) ?? pairOf(text.replace(':', ' by ').replace(/(\d) to (?=\d)/u, '$1 by '));
    if (!pair) { const note = leftover(text, command.title); return note ? { said: {}, note } : null; }
    const [across, down] = pair, wants = cropFor(commands, across.value, down.value);
    if (!wants || !across.value || !down.value) return null;
    const { ratio } = wants, isSize = across.value > 50 || down.value > 50, name = ratio.join(':');
    const custom = id === 'tool:crop' && ratio.every(Number.isInteger);
    if (!custom && wants.command.id !== id) return null;
    return {
      said: { ratio: ratio[0] / ratio[1] }, ...(custom ? { cropRatio: ratio, label: name } : {}),
      ...(isSize ? { note: `This cuts the shape. Image Size then makes it ${shown(across.value)} × ${said(down)}.` } : {}),
    };
  }
  const kind = Object.hasOwn(SELECTION_KINDS, id) ? SELECTION_KINDS[id as keyof typeof SELECTION_KINDS] : null;
  if (kind) {
    const found = /\b(\d+(?:\.\d+)?)(?![\d.]* ?(?:%|°|deg))/u.exec(text), radius = found ? Number(found[1]) : NaN;
    if (!found) { const note = leftover(text, command.title); return note ? { said: {}, note } : null; }
    if (radius < 1 || radius > 1024) return { said: {}, note: 'It goes from 1 to 1,024 px.' };
    return { said: { radius }, window: { window: 'selection', kind, radius }, label: `${shown(radius)} px` };
  }
  if (id === 'editor.select.rectangle' || id === 'editor.image.crop-to-box') return partOfPhoto(id, text, photo);
  if (id === 'editor.view.new-guide') return guide(text, photo);
  if (/^editor\.view\.zoom-/u.test(id)) { const share = PERCENT.exec(text); return share && Number(share[1]) >= 2 && Number(share[1]) <= 6400 ? { said: { percent: Number(share[1]) }, zoom: Number(share[1]) / 100, label: `to ${shown(Number(share[1]))}%` } : null; }
  if (/^tool:(?:brush|pencil|shape)$|^tool-options:arrow$/u.test(id)) return takenUp(id, text);
  if (id === 'editor.layer.set-opacity') return layerOpacity(text);
  if (id === 'editor.layer.turn-layer') return layerAngle(text);
  return fromTable(command, sentence, text, photo, commands, table);
}

const EDITS = /^editor\.(?:image|filter)\.(?!.*(?:rotate|flip|crop|size|trim|scale|screenshot))|^preset:look/u;
/** What a sentence keeps the change to, though the command changes all of the photo: "only the sky". */
const ONLY = /\b(?:only|just) (?:in |on )?((?:the|my|her|his|their) [a-z]+(?: [a-z]+)?)$/u;
const quoted = (said: string): string => (/^(?:the|my|her|his|their|in|on|at|to) /u.test(said) ? said : `the ${said}`);

function selectionOf(commands: readonly PaletteCommand[], place: Place, photo: PhotoSize): Pick<CommandValues, 'beside' | 'besideValues'> | null {
  const found = commands.find(({ id }) => id === 'editor.select.rectangle');
  return found ? { beside: { ...found, title: `Select the ${placeName(place)}` }, besideValues: { said: { area: place.name }, parameters: { ...pixelsOf(place, photo), mode: 'replace' } } } : null;
}
const placeName = ({ name }: Place): string => (/ (?:half|third|quarter)$/u.test(name) ? name : / side$/u.test(name) ? name : name.includes(' ') ? `${name} corner`.replace(/^(center .+|.+ center) corner$/u, '$1') : name === 'center' ? name : `${name} edge`);

/** The values of the command's own table, the place beside it, and in a note whatever it leaves out. */
function fromTable(command: PaletteCommand, sentence: string, text: string, photo: PhotoSize, commands: readonly PaletteCommand[], { specs, start = {}, staysInSelection }: CommandTable): CommandValues | null {
  const saidWords = readSaidWords(sentence, command.title);
  const { parameters, said: figures, labels, limits, rest, place } = readTableValues(specs, start, command.title, text, saidWords);
  const needed = NEEDED[readLayerCommandId(command.id).commandId], isComplete = labels.length > 0 && (needed === undefined || needed in parameters);
  // "To the right" is the way something moves, no part of the photo.
  const part = place && (place.isPart || /^(?:in|at|on|along|across) /u.test(place.said)) && EDITS.test(command.id) ? place : null;
  const selects = part && staysInSelection ? selectionOf(commands, part, photo) : null;
  const only = EDITS.test(command.id) && !part ? ONLY.exec(text)?.[1] : undefined;
  const leftOut = part && !selects ? part.said : only && !/\b(?:photo|picture|image)$/u.test(only) ? `only ${only}` : null;
  const set = leftover(isComplete ? rest : saidWords.words !== undefined ? saidWords.around : text, command.title);
  const note = [...limits, ...(limits.length === 0 && set ? [set] : []), ...(selects ? [`Select the ${placeName(part!)} first, then this changes only that part.`] : []), ...(leftOut ? [`Left out: ${leftOut.startsWith('only') ? leftOut : quoted(leftOut)}.`] : [])].join(' ');
  if (!isComplete && !selects && !note) return null;
  return { said: { ...(isComplete ? figures : {}), ...(selects ? { area: part!.name } : {}) }, ...(isComplete ? { parameters, label: labels.join(', ') } : {}), ...selects, ...(note ? { note } : {}) };
}

const WHOLE = '(?:(?:it|this|(?:the |this |my )?(?:photo|image|picture)) )?';
const RESIZE = `(?:(?:resize|resiz|scale|shrink|enlarge|make|set|change) ${WHOLE}(?:to |at |into )?)?`;
const SIZE_WORDS = new RegExp(`^${RESIZE}(?:a )?(?:(?:width|height) (?:of |to )?)?${NUMBER} ?${UNIT}?(?: (?:wide|high|tall|across|in (?:width|height)))$|^${RESIZE}${PAIR.source}$`, 'u');
const CANVAS_WORDS = new RegExp(`^(?:set|make|change|resize|extend) the canvas (?:size )?(?:to )?(?:${PAIR.source}|${NUMBER} ?${UNIT}?(?: (?:wide|high|tall|wider|taller|higher)))$`
  + `|^(?:add|leave|put) (?:a )?${NUMBER} ?${UNIT}? (?:of )?(?:(?:white|empty|blank|extra) )?(?:space|margins?|borders?|padding|room)(?: (?:on|at|to) (?:every|each|all) (?:sides?|edges?)| (?:all )?around(?: ${WHOLE.trim()})?)?$`
  + '|^(?:add|put) (?:a )?(?:white )?(?:frame|border) (?:of white )?around (?:the|my|this) (?:photo|image|picture)$', 'u');
const RATIO_WORDS = new RegExp(`^(?:(?:crop|cut|make) ${WHOLE}(?:to |in(?:to)? )?(?:(?:the |a )?(?:format|ratio|shape)(?: of)? )?)?(?:a )?(\\d{1,2}) ?(?:by|x|×|:|to) ?(\\d{1,2})(?: ratio| format)?$`, 'u');
const CROP_SIZE_WORDS = new RegExp(`^crop ${WHOLE}to ${PAIR.source}$`, 'u');
const TURN_WORDS = new RegExp(`^(?:rotate|turn|tilt|straighten|level) ${WHOLE}(?:by )?${TURN.source}(?: (?:to the )?(?:left|right|clockwise|counter-?clockwise|anti-?clockwise|cw|ccw))?$`, 'u');
const SELECTION_WORDS: readonly (readonly [RegExp, string])[] = [
  [/^feather (?:(?:it|the (?:selection|edges?)) )?(?:by )?\d+(?: ?(?:px|pixels?))?$/u, 'editor.select.feather'],
  [/^(?:grow|expand|enlarge) (?:the |my )?selection (?:by )?\d+(?: ?(?:px|pixels?))?$/u, 'editor.select.grow'],
  [/^(?:shrink|contract) (?:the |my )?selection (?:by )?\d+(?: ?(?:px|pixels?))?$/u, 'editor.select.shrink'],
];
const EXPORT_WORDS = new RegExp(`^(?:save|export|download)(?: ${WHOLE.trim()})?(?: ?(?:as|to|in))? ?(?:an? )?${FORMAT.source}(?: file)?(?: (?:under|below|at|with|max|\\d).*)?$`, 'u');

/** The one command a sentence asks for by its figures alone: ratios are for Crop, sizes for Image Size, space around it for Canvas Size. */
export function commandForFigures(commands: readonly PaletteCommand[], sentence: string): PaletteCommand | null {
  const text = plain(sentence);
  const command = (id: string) => commands.find(entry => entry.id === id) ?? null;
  const ratio = RATIO_WORDS.exec(text);
  if (ratio) return Number(ratio[1]) && Number(ratio[2]) ? cropFor(commands, Number(ratio[1]), Number(ratio[2]))?.command ?? null : null;
  const cut = CROP_SIZE_WORDS.test(text) ? pairOf(text) : null;
  if (cut) return cropFor(commands, cut[0].value, cut[1].value)?.command ?? null;
  if (CANVAS_WORDS.test(text)) return command('editor.image.canvas-size');
  if (SIZE_WORDS.test(text)) return command('editor.image.image-size');
  const turn = TURN_WORDS.test(text) ? Number(TURN.exec(text)![1]) : NaN;
  if (Math.abs(turn) <= 45) return command('tool-options:crop:straighten');
  const selection = SELECTION_WORDS.find(([words]) => words.test(text));
  if (selection) return command(selection[1]);
  if (EXPORT_WORDS.test(text)) {
    const matched = command('editor.file.export-as');
    return matched ? (switchCommandsToProjectTwins([matched], commands, sentence)[0] ?? matched) : null;
  }
  return commandForAmounts(commands, text, sentence);
}
