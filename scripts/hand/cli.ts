import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { applyHandStrokeAdjustment, type StoredHandStrokeEntry } from '@/lib/hand/adjustEntry';
import { HAND_FAULTS, parseHandSeen, readHandPlan, type HandSeen, type HandStroke } from '@/lib/hand/contract';
import { drawPlaces } from '@/lib/hand/drawPlaces';
import { changedPlaces, compareAt, composeRiskSheet, HAND_METER_LIMIT, lookAt, lookSeen, measurePoints, photoMiddleLight, riskCrops } from '@/lib/hand/look';
import { isMeasured, lookAgain } from '@/lib/hand/lookAgain';
import { isLineLeft } from '@/lib/hand/lineLeft';
import { APP_INSTEAD } from '@/lib/hand/neverWorse';
import { offerPlaces } from '@/lib/hand/offerPlaces';
import { layPatch, type HandPatch } from '@/lib/hand/patch';
import { isClosed, strokePicked } from '@/lib/hand/pickPlace';
import { playHand, type HandWork } from '@/lib/hand/play';
import type { HandRect } from '@/lib/hand/shape';
import type { HandPhoto } from '@/lib/hand/snapPath';
import { faces } from './faces';
import { CLI_HAND_GUIDE } from './guide';
import {
  assertAllowedPath, compositeTransparentPatches, defaultLookPath, defaultSheetPath, defaultSidecarPath,
  loadHandImage, saveHandImage, type HandImageMeta,
} from './io';
import { strokeLike } from '@/lib/hand/likePlace';
import { ports } from './ports';
import { faultWished } from './wish';

const USAGE = [
  'hand — retouch one photo file by hand (PNG, JPEG, WebP, TIFF in and out; points match "seen")',
  '  guide [PHOTO ["WISH"]] [--out-dir FOLDER]                            instructions; with a photo also its picture, with numbers where the app finds what WISH means',
  '  look PHOTO [--out FILE | --out-dir FOLDER] [--box x,y,w,h] [--draft[=FILE]] [--compare] [--at x,y ...] [--seen JSON]',
  '  look PHOTO --find KIND [--out FILE | --out-dir FOLDER]              the app looks for KIND (stain, dark face, missing shadow, lost color, thin line) and numbers the places',
  '  play PHOTO PLAN.json --out RESULT [--sheet=FILE] [--paint FILE.png]     PLAN.json or the plan itself; always writes RESULT.sheet.jpg, before beside after',
  '  adjust RESULT --stroke N (--strength 0..1 | --off | --on | --redo PART.json) [--sheet=FILE] [--paint FILE.png]',
].join('\n');

const LINE_LEFT = 'A line like this one is still there: you are not done. Run look on RESULT with --find "thin line" and take those numbers too. If it lies in a tangle, heal the whole tangle with "area": true.';

interface SidecarState {
  readonly version: 1;
  readonly source: string;
  readonly outSize?: number;
  readonly outputs?: Readonly<Record<string, number>>;
  readonly entries: readonly StoredHandStrokeEntry[];
}

export class HandCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HandCliError';
  }
}

function stop(why: string): never { throw new HandCliError(why); }
function refuseExisting(targetPath: string): never {
  stop(`${targetPath} is already there and was not made by this command: choose another name.`);
}

interface ParsedArgs {
  readonly positional: string[];
  readonly flags: Map<string, string | true>;
  readonly atValues: string[];
}

const VAL_FLAGS = new Set(['--out', '--out-dir', '--box', '--paint', '--stroke', '--strength', '--redo', '--seen', '--find']);
const OPT_FLAGS = new Set(['--sheet', '--draft']);
const IMAGE_NAME = /\.(?:png|jpe?g|webp|tiff?)$/iu;
const BOOL_FLAGS = new Set(['--compare', '--off', '--on']);

function isAtToken(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith('[')) return true;
  const parts = trimmed.split(',');
  return parts.length === 2 && parts.every((part) => part.trim() !== '' && Number.isFinite(Number(part.trim())));
}

function parseArgs(args: readonly string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  const atValues: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (!arg.startsWith('--')) { positional.push(arg); continue; }
    const eq = arg.indexOf('=');
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    const inlineVal = eq > 0 ? arg.slice(eq + 1) : undefined;
    const next = args[i + 1];
    if (name === '--at') {
      if (inlineVal !== undefined) {
        if (!inlineVal.length) stop('Give at least one x,y point after --at.');
        atValues.push(inlineVal);
      } else {
        if (next === undefined || next.startsWith('--')) stop('Give at least one x,y point after --at.');
        i += 1;
        atValues.push(args[i]!);
      }
      while (i + 1 < args.length && !args[i + 1]!.startsWith('--') && isAtToken(args[i + 1]!)) { i += 1; atValues.push(args[i]!); }
    } else if (BOOL_FLAGS.has(name)) {
      if (inlineVal !== undefined) stop(`${name} does not take a value.`);
      flags.set(name, true);
    } else if (OPT_FLAGS.has(name)) {
      if (inlineVal !== undefined) {
        if (!inlineVal.length) stop(`Missing value after ${name}=.`);
        flags.set(name, inlineVal);
      } else if (next !== undefined && IMAGE_NAME.test(next) && name === '--sheet' && positional.length > 0) {
        // Most programs write `--sheet FILE`, with a space: a picture's name behind it can only be meant for it.
        flags.set(name, next); i += 1;
      } else {
        flags.set(name, true);
      }
    } else if (VAL_FLAGS.has(name)) {
      if (inlineVal !== undefined) {
        if (!inlineVal.length) stop(`Missing value after ${name}=.`);
        flags.set(name, inlineVal);
      } else {
        if (next === undefined || next.startsWith('--')) stop(`Missing value after ${name}.`);
        flags.set(name, next); i += 1;
      }
    } else {
      stop(`Unknown option: ${name}\n${USAGE}`);
    }
  }
  return { positional, flags, atValues };
}

function readJsonOrFile(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed) as unknown; } catch { stop('That JSON is not valid.'); }
  }
  assertAllowedPath(raw);
  if (!existsSync(raw)) stop(`There is no file ${raw}`);
  try { return JSON.parse(readFileSync(raw, 'utf8')) as unknown; } catch { stop(`Could not parse JSON in ${raw}.`); }
}

function parseBox(raw: string): HandRect {
  const nums = raw.split(',').map((part) => Number(part.trim()));
  if (nums.length !== 4 || !nums.every(Number.isFinite) || nums[2]! <= 0 || nums[3]! <= 0) {
    stop('--box must be x,y,w,h with positive width and height.');
  }
  return { x: nums[0]!, y: nums[1]!, w: nums[2]!, h: nums[3]! };
}

function parseAtPoints(rawItems: readonly string[]): readonly (readonly [number, number])[] {
  const points: [number, number][] = [];
  for (const item of rawItems) {
    const trimmed = item.trim();
    if (trimmed.startsWith('[')) {
      const parsed = readJsonOrFile(trimmed);
      if (!Array.isArray(parsed)) stop('--at takes x,y points or a JSON list of [x, y] points.');
      for (const entry of parsed) {
        if (!Array.isArray(entry) || entry.length !== 2 || !Number.isFinite(entry[0]) || !Number.isFinite(entry[1])) {
          stop('--at points must be [x, y] numbers.');
        }
        points.push([entry[0] as number, entry[1] as number]);
      }
      continue;
    }
    const parts = trimmed.split(',').map((s) => Number(s.trim()));
    if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
      stop(`--at point "${item}" must be x,y.`);
    }
    points.push([parts[0]!, parts[1]!]);
  }
  if (!points.length || points.length > HAND_METER_LIMIT) {
    stop(`--at accepts 1 to ${HAND_METER_LIMIT} points.`);
  }
  return points;
}

function parseSidecarObject(parsed: unknown): SidecarState | null {
  const candidate = parsed as Partial<SidecarState> | null;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)
    || candidate.version !== 1 || typeof candidate.source !== 'string' || !candidate.source.length
    || !Array.isArray(candidate.entries) || !candidate.entries.length
    || !candidate.entries.every((entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
      && entry.stroke && typeof entry.stroke === 'object' && !Array.isArray(entry.stroke)
      && typeof entry.strength === 'number' && Number.isFinite(entry.strength))) {
    return null;
  }
  if (candidate.outputs !== undefined) {
    if (!candidate.outputs || typeof candidate.outputs !== 'object' || Array.isArray(candidate.outputs)
      || !Object.values(candidate.outputs).every((size) => typeof size === 'number' && Number.isFinite(size))) {
      return null;
    }
  }
  return candidate as SidecarState;
}

function readSidecar(photoPath: string, options: { readonly required?: boolean; readonly verifySize?: boolean } = {}): SidecarState | null {
  const sidecarPath = defaultSidecarPath(photoPath);
  assertAllowedPath(sidecarPath);
  if (!existsSync(sidecarPath)) {
    if (options.required) stop(`No sidecar found at ${sidecarPath}. Run play first.`);
    return null;
  }
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(sidecarPath, 'utf8')); } catch {
    stop(`Sidecar ${sidecarPath} is not valid JSON; fix or remove it before continuing.`);
  }
  const state = parseSidecarObject(parsed);
  if (!state) {
    stop(`Sidecar ${sidecarPath} is malformed (expected version 1 with source and stroke entries).`);
  }
  assertAllowedPath(state.source);
  if (!existsSync(state.source)) {
    stop(`Sidecar ${sidecarPath} points to missing original photo ${state.source}; restore it or remove the sidecar to start fresh.`);
  }
  if (options.verifySize !== false && existsSync(photoPath) && typeof state.outSize === 'number' && statSync(photoPath).size !== state.outSize) {
    stop(`${photoPath} was changed outside hand (size does not match ${sidecarPath}); remove the sidecar to start fresh from it.`);
  }
  return state;
}

/** Returns the sidecar that proves `outPath` was written by `hand`, or null if `outPath` is missing or foreign. */
function readOwnedOutSidecar(outPath: string): SidecarState | null {
  if (!existsSync(outPath) || !statSync(outPath).isFile()) return null;
  const sidecarPath = defaultSidecarPath(outPath);
  if (!existsSync(sidecarPath) || !statSync(sidecarPath).isFile()) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(sidecarPath, 'utf8')); } catch { return null; }
  const state = parseSidecarObject(parsed);
  if (!state || typeof state.outSize !== 'number') return null;
  return statSync(outPath).size === state.outSize ? state : null;
}

function assertWritableResult(outPath: string, sourcePath: string): SidecarState | null {
  assertAllowedPath(outPath);
  if (resolve(outPath) === resolve(sourcePath)) {
    stop('Write to a new output file so the untouched original photo stays intact.');
  }
  if (!existsSync(outPath)) return null;
  const owned = readOwnedOutSidecar(outPath);
  if (!owned) refuseExisting(outPath);
  return owned;
}

function assertWritableAuxiliary(
  targetPath: string,
  kind: '--sheet' | '--paint',
  outPath: string,
  sourcePath: string,
  ownedOutSidecar: SidecarState | null,
): void {
  assertAllowedPath(targetPath);
  if (resolve(targetPath) === resolve(sourcePath)) stop(`${kind} must not overwrite the untouched original photo.`);
  if (resolve(targetPath) === resolve(outPath)) stop(`${kind} must not overwrite the output file.`);
  if (kind === '--paint') {
    const ext = extname(targetPath).toLowerCase();
    if (ext === '.jpg' || ext === '.jpeg' || ext === '') {
      stop('--paint outputs a transparent layer and cannot be saved as JPEG; use .png, .webp, or .tif.');
    }
  }
  if (!existsSync(targetPath)) return;
  const stat = statSync(targetPath);
  const recordedSize = ownedOutSidecar?.outputs?.[resolve(targetPath)];
  if (!stat.isFile() || recordedSize !== stat.size) refuseExisting(targetPath);
}

function resolveOptionalPaths(outPath: string, flags: Map<string, string | true>): { readonly sheetPath: string; readonly paintPath?: string } {
  const sheetFlag = flags.get('--sheet');
  const paintFlag = flags.get('--paint');
  const sheetPath = typeof sheetFlag === 'string' ? sheetFlag : defaultSheetPath(outPath);
  const paintPath = typeof paintFlag === 'string' ? paintFlag : undefined;
  if (paintPath && resolve(sheetPath) === resolve(paintPath)) {
    stop('--sheet and --paint must use different file paths.');
  }
  return { sheetPath, ...(paintPath ? { paintPath } : {}) };
}

/** A stroke that gives up names what the app has for it. Here the way on is another stroke, or the app itself. */
const sayHere = (say: string): string => APP_INSTEAD.reduce((said, instead) => said.replace(instead,
  'Here "clone" can lay clean ground from beside it over the place, or outline it wider with "area": true. Content-Aware Fill is in the app only.'), say);

async function replayEntries(
  photo: HandPhoto,
  entries: readonly StoredHandStrokeEntry[],
  log: (line: string) => void,
  reportFromIndex = 0,
  onlyReportIndex?: number,
): Promise<{ readonly now: HandPhoto; readonly strokes: readonly HandStroke[]; readonly works: readonly HandWork[]; readonly strengths: number[] }> {
  const planInput = { strokes: entries.map((entry) => (entry.seen ? { ...entry.stroke, seen: entry.seen } : { ...entry.stroke })) };
  const parsed = readHandPlan(planInput, photo);
  if ('wrong' in parsed) stop(parsed.wrong);
  const strengths = entries.map((entry) => entry.strength);
  let strokeStart = performance.now();
  const { photo: now, works } = await playHand(photo, parsed.plan, ports, {
    strengths,
    onStroke: (work, i) => {
      const ms = Math.round(performance.now() - strokeStart);
      strokeStart = performance.now();
      if (onlyReportIndex !== undefined ? onlyReportIndex !== i : i < reportFromIndex) return;
      log(JSON.stringify({
        stroke: i + 1,
        tool: work.report.tool,
        done: work.report.done,
        strength: strengths[i],
        say: sayHere(work.report.say),
        ...(work.report.ignored?.length ? { ignored: work.report.ignored } : {}),
        ...work.report.numbers,
        ms: strengths[i]! > 0 ? ms : 0,
      }));
    },
  });
  const lines = parsed.plan.strokes.some((stroke) => stroke.tool === 'heal' && !stroke.area) ? await offerPlaces(now, 'thin line', faces) : [];
  const left = parsed.plan.strokes.map((stroke, i) => works[i]!.report.done && isLineLeft(photo, now, stroke, lines));
  works.forEach((work, i) => {
    if (!work.report.done || (onlyReportIndex !== undefined ? onlyReportIndex !== i : i < reportFromIndex)) return;
    const check = [...left[i] ? [LINE_LEFT] : [], ...lookAgain(photo, now, parsed.plan.strokes[i]!, work)];
    log(JSON.stringify({ stroke: i + 1, check: check.length ? check : isMeasured(parsed.plan.strokes[i]!) ? left.includes(true) ? 'Nothing stands out in this stroke.' : 'Nothing stands out. Right place in the sheet? Then you are done.' : 'This tool is not measured. Look at the sheet: right place, strong enough, nothing else touched?' }));
  });
  return { now, strokes: parsed.plan.strokes, works, strengths };
}

async function writeOptionalOutputs(
  photo: HandPhoto,
  now: HandPhoto,
  strokes: readonly HandStroke[],
  works: readonly HandWork[],
  strengths: readonly number[],
  paths: { readonly sheetPath?: string; readonly paintPath?: string },
  log: (line: string) => void,
  onlyStrokes?: readonly number[],
): Promise<Record<string, number>> {
  const written: Record<string, number> = {};
  if (paths.sheetPath) {
    const crops = riskCrops(photo, now, strokes, works, { limit: 4, cropSize: 192, ...(onlyStrokes ? { onlyStrokes } : {}) });
    const sheet = composeRiskSheet(crops, changedPlaces(photo, now, onlyStrokes ? onlyStrokes.map((i) => works[i]!) : works));
    if (sheet) {
      await saveHandImage(paths.sheetPath, sheet.width, sheet.height, sheet.pixels, { quality: 92 });
      written[resolve(paths.sheetPath)] = statSync(paths.sheetPath).size;
      log(JSON.stringify({
        sheet: paths.sheetPath,
        crops: crops.map((c) => ({ stroke: c.stroke, kind: c.kind, label: c.label, seen: c.seen, layout: 'side-by-side', gap: c.gap })),
      }));
    } else {
      log(JSON.stringify({ sheet: null, crops: [] }));
    }
  }
  if (paths.paintPath) {
    const selected: { patch: HandPatch; strength: number; stroke: number }[] = [];
    for (let i = 0; i < works.length; i += 1) {
      const patch = works[i]?.patch;
      if (!patch || !(strengths[i]! > 0) || strokes[i]!.tool !== 'paint') continue;
      selected.push({ patch, strength: strengths[i]!, stroke: i + 1 });
    }
    await saveHandImage(paths.paintPath, photo.width, photo.height, compositeTransparentPatches(photo.width, photo.height, selected));
    written[resolve(paths.paintPath)] = statSync(paths.paintPath).size;
    log(JSON.stringify({ paint: paths.paintPath, strokes: selected.map((s) => s.stroke) }));
  }
  return written;
}

function assertSelectOutputFormat(isSelect: boolean, outPath: string): void {
  if (!isSelect) return;
  const ext = extname(outPath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg' || ext === '') {
    stop('"select" outputs a transparent mask and cannot be saved as JPEG; use .png, .webp, or .tif.');
  }
}

async function saveResult(
  outPath: string,
  photo: HandPhoto,
  now: HandPhoto,
  strokes: readonly HandStroke[],
  works: readonly HandWork[],
  strengths: readonly number[],
  meta: HandImageMeta,
): Promise<HandPhoto> {
  if (strokes[0]?.tool === 'select') {
    assertSelectOutputFormat(true, outPath);
    const chosen = { ...photo, data: new Uint8ClampedArray(photo.data.length) };
    // Copy `photo` instead of mutating `now` (which aliases `photo` on `select`) so `--sheet` keeps `before` untouched.
    const preview = { ...photo, data: new Uint8ClampedArray(photo.data) };
    for (let i = 0; i < works.length; i += 1) {
      const patch = works[i]?.patch;
      const strength = strengths[i] ?? 1;
      if (patch && strength > 0) {
        layPatch(chosen, { ...patch, data: patch.data.map((v, idx) => (idx % 4 < 3 ? 255 : v)) }, strength);
        layPatch(preview, patch, 0.5 * strength);
      }
    }
    await saveHandImage(outPath, photo.width, photo.height, chosen.data, { quality: 100 });
    return preview;
  }
  await saveHandImage(outPath, now.width, now.height, now.data, { quality: 95, meta });
  return now;
}

async function runLook(
  positional: readonly string[],
  flags: Map<string, string | true>,
  atValues: readonly string[],
  log: (line: string) => void,
): Promise<void> {
  if (!positional.length) stop('Give a photo file: look PHOTO [--box x,y,w,h] [--draft[=FILE]] [--compare] [--at x,y ...]');
  const photoPath = positional[0]!;
  let outPath = typeof flags.get('--out') === 'string' ? flags.get('--out') as string : undefined;
  let box: HandRect | undefined = typeof flags.get('--box') === 'string' ? parseBox(flags.get('--box') as string) : undefined;
  if (positional.length === 2 || positional.length === 6) {
    outPath ??= positional[1]!;
    if (positional.length === 6 && !box) {
      const [x, y, w, h] = positional.slice(2).map(Number);
      if (![x, y, w, h].every(Number.isFinite) || w! <= 0 || h! <= 0) stop('Box must be four numbers: x y width height.');
      box = { x: x!, y: y!, w: w!, h: h! };
    }
  } else if (positional.length !== 1) {
    stop('Give one photo file (and optional output path) to look.');
  }

  const atPoints = atValues.length ? parseAtPoints(atValues) : null;
  let meterSeen: HandSeen | undefined;
  if (typeof flags.get('--seen') === 'string') {
    const parsed = parseHandSeen(readJsonOrFile(flags.get('--seen') as string));
    if (!parsed) stop('--seen must be {"box": [x, y, width, height], "size": [width, height]}.');
    meterSeen = parsed;
  }

  const draftFlag = flags.get('--draft');
  const compare = flags.has('--compare');
  const findFlag = flags.get('--find'), find = findFlag === undefined ? undefined : HAND_FAULTS.find((name) => name === findFlag) ?? stop(`--find is one of ${HAND_FAULTS.map((name) => `"${name}"`).join(', ')}.`);
  if (find && (box || compare || draftFlag !== undefined || outPath === '-')) stop('--find looks through the whole untouched photo and draws numbers into a picture: no --box, --draft, --compare or --out -.');

  let sourceFile = photoPath;
  let draftFile: string | null = null;
  if (typeof draftFlag === 'string') {
    draftFile = draftFlag;
  } else if (draftFlag === true || compare) {
    const sidecar = readSidecar(photoPath, { verifySize: false });
    if (!sidecar) stop(compare ? '--compare needs --draft=FILE, or a result file with a .hand.json sidecar.' : '--draft needs --draft=FILE, or a result file with a .hand.json sidecar.');
    sourceFile = sidecar.source;
    draftFile = photoPath;
  } else if (find) {
    // Numbers count in the untouched photo, so that they stay the same after a stroke.
    sourceFile = readSidecar(photoPath, { verifySize: false })?.source ?? photoPath;
  }

  const named = defaultLookPath(photoPath, draftFile && compare ? 'compare' : 'look', box), folder = flags.get('--out-dir');
  // A second close-up of the same place gets a name of its own.
  let target = outPath ?? (typeof folder === 'string' ? join(folder, basename(named)) : named);
  for (let n = 2; !outPath && existsSync(target); n += 1) target = target.replace(/(?:~\d+)?\.jpg$/u, `~${n}.jpg`);
  if (target !== '-') {
    assertAllowedPath(target);
    const resolvedTarget = resolve(target);
    if (resolvedTarget === resolve(photoPath) || resolvedTarget === resolve(sourceFile) || (draftFile !== null && resolvedTarget === resolve(draftFile))) {
      stop('Write look output to a new file so the photo is not overwritten.');
    }
    if (existsSync(target)) refuseExisting(target);
  }

  const before = loadHandImage(sourceFile).photo;
  const draft = draftFile ? loadHandImage(draftFile).photo : null;

  if (box && (box.x >= before.width || box.y >= before.height || box.x + box.w <= 0 || box.y + box.h <= 0)) {
    stop(`--box lies outside the ${before.width}x${before.height} photo.`);
  }

  if (draft && compare) {
    if (draft.width !== before.width || draft.height !== before.height) stop('Draft size does not match photo size.');
    const middleLight = atPoints ? photoMiddleLight(before) : undefined;
    let seen: HandSeen;
    let gap = 2;
    if (target !== '-') {
      const side = compareAt(before, draft, box);
      seen = side.seen;
      gap = side.gap;
      await saveHandImage(target, side.width, side.height, side.pixels, { quality: 92 });
    } else {
      seen = lookSeen(before, box, { maxEdge: 510 });
    }
    const meter = atPoints ? measurePoints(draft, atPoints, { middleLight, seen: meterSeen }) : undefined;
    const meterBefore = atPoints ? measurePoints(before, atPoints, { middleLight, seen: meterSeen }) : undefined;
    log(JSON.stringify({
      ...(target !== '-' ? { look: target } : {}), photo: [before.width, before.height], view: 'both', layout: 'side-by-side', gap, seen,
      ...(meterBefore ? { meterBefore } : {}), ...(meter ? { meter } : {}),
    }));
    return;
  }

  if (draft && (draft.width !== before.width || draft.height !== before.height)) stop('Draft size does not match photo size.');
  const subject = draft ?? before;
  let seen: HandSeen;
  if (target !== '-') {
    const places = find && await offerPlaces(subject, find, faces), plain = lookAt(subject, box), looked = places ? drawPlaces(plain, places, isClosed(find!)) : plain;
    seen = looked.seen;
    await saveHandImage(target, ...looked.seen.size, looked.pixels, { quality: 92 });
    if (places) { log(JSON.stringify({ look: target, find, places: places.length, seen, next: places.length ? `Read this picture. Is one of the numbers right? Then play '{"strokes": [{"what": "${find}", "pick": NUMBER${find === 'lost color' ? ', "color": "#rrggbb"' : ''}}]}' and outline nothing yourself${find === 'lost color' ? '; "color" only for a whole thing' : ''}.${find === 'thin line' ? ' A line that is drawn in pieces takes one stroke for each of its numbers.' : ''} None of them? Place the stroke yourself, with "seen" as it stands here.` : `The app found no ${find}. Read this picture and place the stroke yourself, with "seen" as it stands here.` })); return; }
  } else {
    seen = lookSeen(subject, box);
  }
  const middleLight = draft && atPoints ? photoMiddleLight(before) : undefined;
  const meter = atPoints ? measurePoints(subject, atPoints, { middleLight, seen: meterSeen }) : undefined;
  log(JSON.stringify({ ...(target !== '-' ? { look: target } : {}), photo: [before.width, before.height], view: draft ? 'draft' : 'photo', seen, ...(meter ? { meter } : {}) }));
}

/** Turns every stroke that picks a numbered place into the one for that place, found again in the untouched photo. */
async function withPicks(plan: unknown, photo: HandPhoto, log: (line: string) => void): Promise<unknown> {
  const { strokes } = (plan ?? {}) as { readonly strokes?: unknown };
  if (!Array.isArray(strokes)) return plan;
  const done: unknown[] = [];
  for (const [i, one] of (strokes as (Record<string, unknown> | null)[]).entries()) {
    if (!one || typeof one !== 'object' || !('what' in one || 'pick' in one)) { done.push(one); continue; }
    const what = HAND_FAULTS.find((name) => name === one.what), answer = strokePicked(what ? await offerPlaces(photo, what, faces) : [], one, photo);
    if ('wrong' in answer) return stop(`Stroke ${i + 1}: ${answer.wrong}`);
    log(JSON.stringify({ stroke: i + 1, picked: answer.told }));
    done.push(answer.stroke);
  }
  return { ...plan as object, strokes: done };
}

/** Puts what lies at "like" into every stroke that has it, so that the plan and its sidecar hold plain numbers. */
function withLikes(plan: unknown, photoNow: () => HandPhoto, log: (line: string) => void): unknown {
  const { strokes, seen } = (plan ?? {}) as { readonly strokes?: unknown; readonly seen?: unknown };
  if (!Array.isArray(strokes) || !strokes.some((one: unknown) => one && typeof one === 'object' && 'like' in one)) return plan;
  const photo = photoNow();
  return { ...plan as object, strokes: strokes.map((one: Record<string, unknown> | null, i) => {
    if (!one || typeof one !== 'object' || !('like' in one)) return one;
    const answer = strokeLike(photo, one, parseHandSeen(seen) ?? undefined);
    if ('wrong' in answer) return stop(`Stroke ${i + 1}: ${answer.wrong}`);
    log(JSON.stringify({ stroke: i + 1, like: answer.told }));
    return answer.stroke;
  }) };
}

async function runPlay(positional: readonly string[], flags: Map<string, string | true>, log: (line: string) => void): Promise<void> {
  const outFlag = flags.get('--out');
  const outPath = typeof outFlag === 'string' ? outFlag : positional.length === 3 ? positional[2]! : undefined;
  const maxPositional = typeof outFlag === 'string' ? 2 : 3;
  if (positional.length > maxPositional) stop('A plan belongs to one photo at a time; run each photo with its own plan.');
  if (positional.length < 2 || !outPath) stop('Give the photo first, then the plan: play PHOTO PLAN.json --out RESULT.');
  const inputPath = resolve(positional[0]!), planArg = positional[1]!;
  const chained = readSidecar(inputPath);
  const sourcePath = chained ? chained.source : inputPath;
  const ownedOutSidecar = assertWritableResult(outPath, sourcePath);
  const optionalPaths = resolveOptionalPaths(outPath, flags);
  if (optionalPaths.sheetPath) assertWritableAuxiliary(optionalPaths.sheetPath, '--sheet', outPath, sourcePath, ownedOutSidecar);
  if (optionalPaths.paintPath) assertWritableAuxiliary(optionalPaths.paintPath, '--paint', outPath, sourcePath, ownedOutSidecar);

  const { photo, meta } = loadHandImage(sourcePath);
  const planRaw = withLikes(await withPicks(readJsonOrFile(planArg), photo, log), chained ? () => loadHandImage(inputPath).photo : () => photo, log);
  const read = readHandPlan(planRaw, photo);
  if ('wrong' in read) stop(read.wrong);
  assertSelectOutputFormat(read.plan.strokes[0]?.tool === 'select', outPath);

  const record = planRaw as { readonly seen?: HandSeen; readonly strokes: readonly Record<string, unknown>[] };
  const newEntries: StoredHandStrokeEntry[] = record.strokes.map((stroke) => {
    const ownSeen = stroke.seen ? parseHandSeen(stroke.seen) : null;
    const seen = ownSeen ?? record.seen;
    const cleanStroke = Object.fromEntries(Object.entries(stroke).filter(([k]) => k !== 'seen'));
    return { ...(seen ? { seen } : {}), stroke: cleanStroke, strength: 1 };
  });
  const priorCount = chained ? chained.entries.length : 0;
  const entries = chained ? [...chained.entries, ...newEntries] : newEntries;
  const { now, strokes, works, strengths } = await replayEntries(photo, entries, log, priorCount);
  const after = await saveResult(outPath, photo, now, strokes, works, strengths, meta);
  const sidecarPath = defaultSidecarPath(outPath);
  assertAllowedPath(sidecarPath);
  const baseOutputs = ownedOutSidecar?.outputs ?? {};
  const writeSidecar = (outputs: Readonly<Record<string, number>>) => {
    const state: SidecarState = {
      version: 1,
      source: sourcePath,
      outSize: statSync(outPath).size,
      ...(Object.keys(outputs).length ? { outputs } : {}),
      entries,
    };
    writeFileSync(sidecarPath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  };
  writeSidecar(baseOutputs);
  const onlyNew = priorCount > 0 ? newEntries.map((_, idx) => priorCount + idx) : undefined;
  const writtenOutputs = await writeOptionalOutputs(photo, after, strokes, works, strengths, optionalPaths, log, onlyNew);
  if (Object.keys(writtenOutputs).length) writeSidecar({ ...baseOutputs, ...writtenOutputs });
  // "ok" speaks of this plan: with nothing done the file is only a copy, and a program must not go on as if it were mended.
  const undone = works.slice(priorCount).flatMap(({ report }, i) => report.done ? [] : [priorCount + i + 1]), ok = undone.length < newEntries.length;
  log(JSON.stringify({ ok, ...(ok ? {} : { unchanged: 'No stroke of this plan changed anything: the result is a copy.' }), ...(undone.length ? { undone } : {}),
    out: outPath, sidecar: sidecarPath, strokes: entries.length, replayedFromOriginal: Boolean(chained) }));
}

async function runAdjust(positional: readonly string[], flags: Map<string, string | true>, log: (line: string) => void): Promise<void> {
  const outPath = positional[0];
  const strokeRaw = typeof flags.get('--stroke') === 'string' ? flags.get('--stroke') as string : positional[1];
  if (!outPath || !strokeRaw) stop('Give RESULT and --stroke N with --strength 0..1, --off, --on, or --redo PART.json.');
  const strokeNumber = Number(strokeRaw);
  if (!Number.isInteger(strokeNumber) || strokeNumber < 1) stop('--stroke must be a 1-based whole number.');
  if (existsSync(outPath) && !statSync(outPath).isFile()) refuseExisting(outPath);
  const state = readSidecar(outPath, { required: true })!;
  const sidecarPath = defaultSidecarPath(outPath);
  if (resolve(outPath) === resolve(state.source)) {
    stop('Refused: sidecar source matches the output file, which would overwrite the untouched original.');
  }
  const optionalPaths = resolveOptionalPaths(outPath, flags);
  if (optionalPaths.sheetPath) assertWritableAuxiliary(optionalPaths.sheetPath, '--sheet', outPath, state.source, state);
  if (optionalPaths.paintPath) assertWritableAuxiliary(optionalPaths.paintPath, '--paint', outPath, state.source, state);

  const index = strokeNumber - 1;
  if (index >= state.entries.length) stop(`Stroke ${strokeNumber} is out of range (1..${state.entries.length}).`);

  let parsedStrength: number | undefined;
  if (typeof flags.get('--strength') === 'string') {
    const v = Number(flags.get('--strength'));
    if (!Number.isFinite(v) || v < 0 || v > 1) stop('--strength must be between 0 and 1.');
    parsedStrength = v;
  }
  let parsedSeen: HandSeen | undefined;
  if (typeof flags.get('--seen') === 'string') {
    const candidate = parseHandSeen(readJsonOrFile(flags.get('--seen') as string));
    if (!candidate) stop('--seen must be {"box": [x, y, width, height], "size": [width, height]}.');
    parsedSeen = candidate;
  }
  const redoRaw = flags.get('--redo');
  let parsedReplace: Record<string, unknown> | undefined;
  if (typeof redoRaw === 'string') {
    const raw = readJsonOrFile(redoRaw);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) stop('--redo must be a JSON object or file.');
    parsedReplace = raw as Record<string, unknown>;
  }
  if (flags.has('--off') && flags.has('--on')) stop('Use either --off or --on, not both.');
  if (flags.has('--off') && (parsedStrength !== undefined || parsedReplace !== undefined)) {
    stop('--off cannot be combined with --strength or --redo.');
  }
  if (flags.has('--on') && parsedStrength !== undefined) stop('--on cannot be combined with --strength.');
  if (!flags.has('--off') && !flags.has('--on') && parsedStrength === undefined && parsedReplace === undefined) {
    stop('Give --strength 0..1, --off, --on, or --redo PART.json.');
  }
  const { photo, meta } = loadHandImage(state.source);
  // A picked place is a whole stroke: nothing of the one before goes along.
  if (parsedReplace && 'pick' in parsedReplace) parsedReplace = (await withPicks({ strokes: [parsedReplace] }, photo, log) as { readonly strokes: readonly Record<string, unknown>[] }).strokes[0];
  const adjusted = applyHandStrokeAdjustment(state.entries[index]!, {
    ...(flags.has('--off') ? { off: true } : flags.has('--on') ? { off: false } : {}),
    ...(parsedStrength !== undefined ? { strength: parsedStrength } : {}),
    ...(parsedSeen ? { seen: parsedSeen } : {}),
    ...(parsedReplace ? { replace: parsedReplace } : {}),
  });
  if ('wrong' in adjusted) stop(adjusted.wrong);

  let entry = adjusted.entry;
  if ('like' in entry.stroke) {
    const [stroke] = (withLikes({ ...(entry.seen ? { seen: entry.seen } : {}), strokes: [entry.stroke] }, () => photo, log) as { readonly strokes: readonly Record<string, unknown>[] }).strokes;
    entry = { ...entry, stroke: stroke! };
  }
  const updated = state.entries.map((one, i) => (i === index ? entry : one));
  assertSelectOutputFormat(updated.some((one) => one.stroke.tool === 'select'), outPath);
  const { now, strokes, works, strengths } = await replayEntries(photo, updated, log, 0, index);
  const after = await saveResult(outPath, photo, now, strokes, works, strengths, meta);
  const baseOutputs = state.outputs ?? {};
  const writeSidecar = (outputs: Readonly<Record<string, number>>) => {
    const nextState: SidecarState = {
      version: 1,
      source: state.source,
      outSize: statSync(outPath).size,
      ...(Object.keys(outputs).length ? { outputs } : {}),
      entries: updated,
    };
    writeFileSync(sidecarPath, JSON.stringify(nextState, null, 2) + '\n', 'utf8');
  };
  writeSidecar(baseOutputs);
  const writtenOutputs = await writeOptionalOutputs(photo, after, strokes, works, strengths, optionalPaths, log, [index]);
  if (Object.keys(writtenOutputs).length) writeSidecar({ ...baseOutputs, ...writtenOutputs });
  log(JSON.stringify({ ok: true, out: outPath, stroke: strokeNumber, strength: adjusted.entry.strength }));
}

export async function runHandCli(argv: readonly string[], options: { readonly log?: (line: string) => void } = {}): Promise<void> {
  const log = options.log ?? ((line: string) => console.log(line));
  const [task, ...rawRest] = argv;
  if (!task || task === '--help' || task === '-h') { log(USAGE); return; }
  const { positional, flags, atValues } = parseArgs(rawRest);
  if (task === 'guide') {
    log(CLI_HAND_GUIDE);
    const [photo, wish] = positional, fault = wish === undefined ? null : faultWished(wish);
    if (photo) await runLook([photo], fault ? new Map([...flags, ['--find', fault]]) : flags, atValues, log);
    return;
  }
  if (task === 'look') { await runLook(positional, flags, atValues, log); return; }
  if (task === 'play') { await runPlay(positional, flags, log); return; }
  if (task === 'adjust') { await runAdjust(positional, flags, log); return; }
  stop(`Unknown command "${task}".\n${USAGE}`);
}

if (!process.env.VITEST) {
  runHandCli(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Hand command failed.');
    process.exit(1);
  });
}
