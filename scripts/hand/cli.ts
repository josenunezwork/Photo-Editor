import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { applyHandStrokeAdjustment, type StoredHandStrokeEntry } from '@/lib/hand/adjustEntry';
import { parseHandSeen, readHandPlan, type HandSeen, type HandStroke } from '@/lib/hand/contract';
import { HAND_GUIDE } from '@/lib/hand/guide';
import { compareAt, composeRiskSheet, HAND_METER_LIMIT, lookAt, lookSeen, measurePoints, photoMiddleLight, riskCrops } from '@/lib/hand/look';
import { layPatch, type HandPatch } from '@/lib/hand/patch';
import { playHand, type HandWork } from '@/lib/hand/play';
import type { HandRect } from '@/lib/hand/shape';
import type { HandPhoto } from '@/lib/hand/snapPath';
import {
  assertAllowedPath, compositeTransparentPatches, defaultLookPath, defaultSheetPath, defaultSidecarPath,
  loadHandImage, saveHandImage, type HandImageMeta,
} from './io';
import { ports } from './ports';

const USAGE = [
  'hand — retouch one photo file by hand (PNG, JPEG, WebP, TIFF in and out; points match "seen")',
  '  guide                                                              instructions and one example per tool',
  '  look PHOTO [--out FILE] [--box x,y,w,h] [--draft[=FILE]] [--compare] [--at x,y ...] [--seen JSON]',
  '  play PHOTO PLAN.json --out RESULT [--sheet[=FILE]] [--paint FILE.png]',
  '  adjust RESULT --stroke N (--strength 0..1 | --off | --on | --redo PART.json) [--sheet[=FILE]] [--paint FILE.png]',
].join('\n');

interface SidecarState {
  readonly version: 1;
  readonly source: string;
  readonly outSize?: number;
  readonly entries: readonly StoredHandStrokeEntry[];
}

function stop(why: string): never { console.error(why); process.exit(1); }

interface ParsedArgs {
  readonly positional: string[];
  readonly flags: Map<string, string | true>;
  readonly atValues: string[];
}

const VAL_FLAGS = new Set(['--out', '--box', '--paint', '--stroke', '--strength', '--redo', '--seen']);
const OPT_FLAGS = new Set(['--sheet', '--draft']);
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
  const candidate = parsed as Partial<SidecarState> | null;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)
    || candidate.version !== 1 || typeof candidate.source !== 'string' || !candidate.source.length
    || !Array.isArray(candidate.entries)
    || !candidate.entries.every((entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
      && entry.stroke && typeof entry.stroke === 'object' && !Array.isArray(entry.stroke)
      && typeof entry.strength === 'number' && Number.isFinite(entry.strength))) {
    stop(`Sidecar ${sidecarPath} is malformed (expected version 1 with source and stroke entries).`);
  }
  assertAllowedPath(candidate.source);
  if (!existsSync(candidate.source)) {
    stop(`Sidecar ${sidecarPath} points to missing original photo ${candidate.source}; restore it or remove the sidecar to start fresh.`);
  }
  if (options.verifySize !== false && existsSync(photoPath) && typeof candidate.outSize === 'number' && statSync(photoPath).size !== candidate.outSize) {
    stop(`${photoPath} was changed outside hand (size does not match ${sidecarPath}); remove the sidecar to start fresh from it.`);
  }
  return candidate as SidecarState;
}

async function replayEntries(
  photo: HandPhoto,
  entries: readonly StoredHandStrokeEntry[],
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
      console.log(JSON.stringify({
        stroke: i + 1,
        tool: work.report.tool,
        done: work.report.done,
        strength: strengths[i],
        say: work.report.say,
        ...(work.report.ignored?.length ? { ignored: work.report.ignored } : {}),
        ...work.report.numbers,
        ms: strengths[i]! > 0 ? ms : 0,
      }));
    },
  });
  return { now, strokes: parsed.plan.strokes, works, strengths };
}

async function writeOptionalOutputs(
  photo: HandPhoto,
  now: HandPhoto,
  strokes: readonly HandStroke[],
  works: readonly HandWork[],
  strengths: readonly number[],
  outPath: string,
  sourcePath: string,
  flags: Map<string, string | true>,
  onlyStrokes?: readonly number[],
): Promise<void> {
  const sheetFlag = flags.get('--sheet');
  if (sheetFlag !== undefined) {
    const sheetPath = typeof sheetFlag === 'string' ? sheetFlag : defaultSheetPath(outPath);
    if (resolve(sheetPath) === resolve(sourcePath)) stop('--sheet must not overwrite the untouched original photo.');
    const crops = riskCrops(photo, now, strokes, works, { limit: 6, cropSize: 192, ...(onlyStrokes ? { onlyStrokes } : {}) });
    const sheet = composeRiskSheet(crops);
    if (sheet) {
      await saveHandImage(sheetPath, sheet.width, sheet.height, sheet.pixels, { quality: 92 });
      console.log(JSON.stringify({
        sheet: sheetPath,
        crops: crops.map((c) => ({ stroke: c.stroke, kind: c.kind, label: c.label, seen: c.seen, layout: 'side-by-side', gap: c.gap })),
      }));
    } else {
      console.log(JSON.stringify({ sheet: null, crops: [] }));
    }
  }
  const paintFlag = flags.get('--paint');
  if (typeof paintFlag === 'string') {
    if (resolve(paintFlag) === resolve(sourcePath)) stop('--paint must not overwrite the untouched original photo.');
    const selected: { patch: HandPatch; strength: number; stroke: number }[] = [];
    for (let i = 0; i < works.length; i += 1) {
      const patch = works[i]?.patch;
      if (!patch || !(strengths[i]! > 0) || strokes[i]!.tool !== 'paint') continue;
      selected.push({ patch, strength: strengths[i]!, stroke: i + 1 });
    }
    await saveHandImage(paintFlag, photo.width, photo.height, compositeTransparentPatches(photo.width, photo.height, selected));
    console.log(JSON.stringify({ paint: paintFlag, strokes: selected.map((s) => s.stroke) }));
  }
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

async function runLook(positional: readonly string[], flags: Map<string, string | true>, atValues: readonly string[]): Promise<void> {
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

  let before: HandPhoto;
  let draft: HandPhoto | null = null;
  let sourceFile = photoPath;
  if (typeof draftFlag === 'string') {
    before = loadHandImage(photoPath).photo;
    draft = loadHandImage(draftFlag).photo;
  } else if (draftFlag === true || compare) {
    const sidecar = readSidecar(photoPath, { verifySize: false });
    if (!sidecar) stop(compare ? '--compare needs --draft=FILE, or a result file with a .hand.json sidecar.' : '--draft needs --draft=FILE, or a result file with a .hand.json sidecar.');
    sourceFile = sidecar.source;
    before = loadHandImage(sidecar.source).photo;
    draft = loadHandImage(photoPath).photo;
  } else {
    before = loadHandImage(photoPath).photo;
  }

  if (box && (box.x >= before.width || box.y >= before.height || box.x + box.w <= 0 || box.y + box.h <= 0)) {
    stop(`--box lies outside the ${before.width}x${before.height} photo.`);
  }
  const target = outPath ?? defaultLookPath(photoPath, draft && compare ? 'compare' : 'look');
  if (target !== '-') {
    const resolvedTarget = resolve(target);
    if (resolvedTarget === resolve(photoPath) || resolvedTarget === resolve(sourceFile) || (typeof draftFlag === 'string' && resolvedTarget === resolve(draftFlag))) {
      stop('Write look output to a new file so the photo is not overwritten.');
    }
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
    console.log(JSON.stringify({
      ...(target !== '-' ? { look: target } : {}), photo: [before.width, before.height], view: 'both', layout: 'side-by-side', gap, seen,
      ...(meterBefore ? { meterBefore } : {}), ...(meter ? { meter } : {}),
    }));
    return;
  }

  if (draft && (draft.width !== before.width || draft.height !== before.height)) stop('Draft size does not match photo size.');
  const subject = draft ?? before;
  let seen: HandSeen;
  if (target !== '-') {
    const looked = lookAt(subject, box);
    seen = looked.seen;
    await saveHandImage(target, ...looked.seen.size, looked.pixels, { quality: 92 });
  } else {
    seen = lookSeen(subject, box);
  }
  const middleLight = draft && atPoints ? photoMiddleLight(before) : undefined;
  const meter = atPoints ? measurePoints(subject, atPoints, { middleLight, seen: meterSeen }) : undefined;
  console.log(JSON.stringify({ ...(target !== '-' ? { look: target } : {}), photo: [before.width, before.height], view: draft ? 'draft' : 'photo', seen, ...(meter ? { meter } : {}) }));
}

async function runPlay(positional: readonly string[], flags: Map<string, string | true>): Promise<void> {
  const outFlag = flags.get('--out');
  const outPath = typeof outFlag === 'string' ? outFlag : positional.length === 3 ? positional[2]! : undefined;
  const maxPositional = typeof outFlag === 'string' ? 2 : 3;
  if (positional.length > maxPositional) stop('A plan belongs to one photo at a time; run each photo with its own plan.');
  if (positional.length < 2 || !outPath) stop('Give one photo, one plan file, and --out RESULT.');
  const inputPath = resolve(positional[0]!), planArg = positional[1]!;
  const chained = readSidecar(inputPath);
  const sourcePath = chained ? chained.source : inputPath;
  if (resolve(outPath) === resolve(sourcePath)) stop('Write to a new output file so the untouched original photo stays intact.');
  const { photo, meta } = loadHandImage(sourcePath);
  const planRaw = readJsonOrFile(planArg);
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
  const { now, strokes, works, strengths } = await replayEntries(photo, entries, priorCount);
  const after = await saveResult(outPath, photo, now, strokes, works, strengths, meta);
  const sidecarPath = defaultSidecarPath(outPath);
  assertAllowedPath(sidecarPath);
  const state: SidecarState = { version: 1, source: sourcePath, outSize: statSync(outPath).size, entries };
  writeFileSync(sidecarPath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  const onlyNew = priorCount > 0 ? newEntries.map((_, idx) => priorCount + idx) : undefined;
  await writeOptionalOutputs(photo, after, strokes, works, strengths, outPath, sourcePath, flags, onlyNew);
  console.log(JSON.stringify({ ok: true, out: outPath, sidecar: sidecarPath, strokes: entries.length, replayedFromOriginal: Boolean(chained) }));
}

async function runAdjust(positional: readonly string[], flags: Map<string, string | true>): Promise<void> {
  const outPath = positional[0];
  const strokeRaw = typeof flags.get('--stroke') === 'string' ? flags.get('--stroke') as string : positional[1];
  if (!outPath || !strokeRaw) stop('Give RESULT and --stroke N with --strength 0..1, --off, --on, or --redo PART.json.');
  const strokeNumber = Number(strokeRaw);
  if (!Number.isInteger(strokeNumber) || strokeNumber < 1) stop('--stroke must be a 1-based whole number.');
  const state = readSidecar(outPath, { required: true })!;
  const sidecarPath = defaultSidecarPath(outPath);
  if (resolve(outPath) === resolve(state.source)) {
    stop('Refused: sidecar source matches the output file, which would overwrite the untouched original.');
  }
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
  const adjusted = applyHandStrokeAdjustment(state.entries[index]!, {
    ...(flags.has('--off') ? { off: true } : flags.has('--on') ? { off: false } : {}),
    ...(parsedStrength !== undefined ? { strength: parsedStrength } : {}),
    ...(parsedSeen ? { seen: parsedSeen } : {}),
    ...(parsedReplace ? { replace: parsedReplace } : {}),
  });
  if ('wrong' in adjusted) stop(adjusted.wrong);

  const updated = state.entries.map((entry, i) => (i === index ? adjusted.entry : entry));
  assertSelectOutputFormat(updated.some((entry) => entry.stroke.tool === 'select'), outPath);
  const { photo, meta } = loadHandImage(state.source);
  const { now, strokes, works, strengths } = await replayEntries(photo, updated, 0, index);
  const after = await saveResult(outPath, photo, now, strokes, works, strengths, meta);
  writeFileSync(sidecarPath, JSON.stringify({ ...state, outSize: statSync(outPath).size, entries: updated }, null, 2) + '\n', 'utf8');
  await writeOptionalOutputs(photo, after, strokes, works, strengths, outPath, state.source, flags, [index]);
  console.log(JSON.stringify({ ok: true, out: outPath, stroke: strokeNumber, strength: adjusted.entry.strength }));
}

async function main(): Promise<void> {
  const [task, ...rawRest] = process.argv.slice(2);
  if (!task || task === '--help' || task === '-h') { console.log(USAGE); return; }
  if (task === 'guide') { console.log(HAND_GUIDE); return; }
  const { positional, flags, atValues } = parseArgs(rawRest);
  if (task === 'look') { await runLook(positional, flags, atValues); return; }
  if (task === 'play') { await runPlay(positional, flags); return; }
  if (task === 'adjust') { await runAdjust(positional, flags); return; }
  stop(`Unknown command "${task}".\n${USAGE}`);
}

main().catch((error: unknown) => {
  stop(error instanceof Error ? error.message : 'Hand command failed.');
});
