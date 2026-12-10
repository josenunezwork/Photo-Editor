/**
 * Planner replay grounding: does the planner's run-to-run noise in query nouns reach the pixels?
 *
 *   npx vite-node scripts/engine-eval/plannerReplayGround.ts -- --replay <plannerReplay out dir> --bank <capture bank> \
 *     --cache <private SAM text cache dir> [--only cap-a,cap-b] [--arm A]
 *
 * For every admitted reply in `<replay>/private-replies.jsonl`, the capture's source pixels are read from the bank and
 * every query of the reply is grounded through the engine's own path: `groundLayerProgramQueries` with
 * `createSceneModelQueryResolver` (which calls `SceneModel.groundPartQuery` and so `groundFindQuery` with its existing
 * fallbacks), on a fresh tier-0 scene model per repeat whose SAM tools are the worker's (`createWorkerSceneModelTools`)
 * over the native SAM 3.1 runner behind `SamTextDiskCache`. Each layer's `where` and `protect` are then resolved with
 * `resolveMatte` on the working grid.
 *
 * Layers are matched across repeats by section, op kind and order (the k-th `pre` `patch:inpaint` of repeat 1 pairs with
 * the k-th of repeat 2). For each matched layer role and each pair of repeats the tool records whether the role's find
 * nouns agree and the mask IoU. Defaulted (not banked): no person selection, no native mark read, native = working.
 *
 * Output: `<replay>/ground.json` (private: holds nouns) and a count-only summary on stdout.
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, normalize, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { parseGeneralImageLayerProgramReply } from '@/lib/automation/generalImage/layerProgramContract';
import { groundLayerProgramQueries } from '@/lib/automation/generalImage/layerProgramGrounding';
import type { LayerProgram, MatteExpr } from '@/lib/automation/generalImage/layerProgramTypes';
import { collectMatteRefs, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModelBuilder';
import { createSceneModelQueryResolver } from '@/automationRuntime/generalImage/layerProgramFlow';
import { isEntryModule } from '../lib/isEntryModule';
import { engineSettingsPath, readEngineSettings } from '../generalImageWorker/engineSettings';
import { Sam31Runner } from '../generalImageWorker/sam31Runner';
import { createWorkerSceneModelTools, SceneSamMemo } from '../generalImageWorker/sceneModelWorkerAdapter';
import { readImageRgba } from './imageIo';
import { assertDevelopmentPath, assertPrivateOutDir } from './plannerReplay';
import { replySignature } from './plannerReplayScore';
import { SamTextDiskCache, type DiskCachedSegmenter } from './samTextDiskCache';

const SAFE_ID = /^[a-zA-Z0-9._-]+$/u;

/** Mask IoU over alpha >= threshold. Both empty is 1 (they agree on nothing); one empty is 0. */
export function maskIoU(a: Uint8Array, b: Uint8Array, threshold = 128): number {
  if (a.length !== b.length) throw new Error('maskIoU needs masks of one size.');
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]! >= threshold;
    const y = b[i]! >= threshold;
    if (x && y) inter += 1;
    if (x || y) union += 1;
  }
  return union === 0 ? 1 : inter / union;
}

export const countOn = (mask: Uint8Array, threshold = 128): number => {
  let n = 0;
  for (let i = 0; i < mask.length; i += 1) if (mask[i]! >= threshold) n += 1;
  return n;
};

export type PairClass = 'same' | 'between' | 'different' | 'both-empty';

/** same: IoU >= 0.9 with pixels on both sides; different: IoU < 0.5; both-empty kept apart from "same". */
export function classifyPair(iou: number, onA: number, onB: number): PairClass {
  if (onA === 0 && onB === 0) return 'both-empty';
  if (iou >= 0.9) return 'same';
  if (iou < 0.5) return 'different';
  return 'between';
}

export interface RoleMask {
  readonly key: string;
  readonly nouns: string;
  readonly mask: Uint8Array;
}

export interface PairRecord {
  readonly key: string;
  readonly repeats: readonly [number, number];
  readonly nounsA: string;
  readonly nounsB: string;
  readonly nounsAgree: boolean;
  readonly iou: number;
  readonly pixelsA: number;
  readonly pixelsB: number;
  readonly class: PairClass;
}

/** Pairs every two repeats that both have a role with the same key. */
export function pairRepeats(repeats: ReadonlyMap<number, readonly RoleMask[]>): PairRecord[] {
  const out: PairRecord[] = [];
  const ids = [...repeats.keys()].sort((a, b) => a - b);
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const a = repeats.get(ids[i]!)!;
      const b = repeats.get(ids[j]!)!;
      for (const roleA of a) {
        const roleB = b.find(role => role.key === roleA.key);
        if (!roleB) continue;
        const iou = maskIoU(roleA.mask, roleB.mask);
        const pixelsA = countOn(roleA.mask);
        const pixelsB = countOn(roleB.mask);
        out.push({
          key: roleA.key, repeats: [ids[i]!, ids[j]!], nounsA: roleA.nouns, nounsB: roleB.nouns,
          nounsAgree: roleA.nouns === roleB.nouns, iou, pixelsA, pixelsB, class: classifyPair(iou, pixelsA, pixelsB),
        });
      }
    }
  }
  return out;
}

const normalNoun = (noun: string) => noun.trim().toLowerCase().replace(/\s+/gu, ' ');

/** Role keys `section#k:opKind:role` with the sorted find nouns each role references. */
export function layerRoles(program: Pick<LayerProgram, 'queries' | 'pre' | 'post'>, opKinds: readonly string[]): {
  key: string; role: 'where' | 'protect'; expr: MatteExpr; nouns: string; finds: number;
}[] {
  const nounOf = new Map(program.queries.flatMap(entry => entry.query.kind === 'find' ? [[entry.id, normalNoun(entry.query.noun)] as const] : []));
  const seen = new Map<string, number>();
  const out: ReturnType<typeof layerRoles> = [];
  const layers = [...program.pre.map(layer => ['pre', layer] as const), ...program.post.map(layer => ['post', layer] as const)];
  layers.forEach(([section, layer], index) => {
    const op = `${section}:${opKinds[index] ?? layer.kind}`;
    const k = seen.get(op) ?? 0;
    seen.set(op, k + 1);
    for (const role of ['where', 'protect'] as const) {
      const expr = layer[role as keyof typeof layer] as MatteExpr | undefined;
      if (!expr) continue;
      const nouns = collectMatteRefs(expr).flatMap(ref => 'part' in ref && nounOf.has(ref.part) ? [nounOf.get(ref.part)!] : []);
      out.push({ key: `${op}#${k}:${role}`, role, expr, nouns: [...new Set(nouns)].sort().join(' | '), finds: nouns.length });
    }
  });
  return out;
}

interface ReplyLine {
  readonly outcome?: string;
  readonly captureId?: string;
  readonly arm?: string;
  readonly repeat?: number;
  readonly reply?: unknown;
}

/**
 * Keeps the admitted replies of one arm. A two-arm replay (`--variant`) writes the same capture and repeat numbers
 * for both arms; without this the later arm's reply would overwrite the earlier one's masks and pairs would mix arms.
 * A file with several arms and no `arm` is refused rather than guessed.
 */
export function selectReplyLines<T extends ReplyLine>(lines: readonly T[], arm: string | undefined, only: ReadonlySet<string> | null): T[] {
  const arms = new Set(lines.map(line => line.arm).filter((name): name is string => typeof name === 'string'));
  if (!arm && arms.size > 1) throw new Error(`The replay holds arms ${[...arms].sort().join(', ')}; pass --arm <name>.`);
  return lines.filter(line => line.outcome === 'admitted' && typeof line.captureId === 'string'
    && (!arm || line.arm === arm) && (!only || only.has(line.captureId)));
}

async function loadSource(bank: string, captureId: string) {
  if (!SAFE_ID.test(captureId)) throw new Error(`Not a development capture id: ${captureId}`);
  const record = JSON.parse(await readFile(await assertDevelopmentPath(join(bank, 'runs', `${captureId}.json`)), 'utf8')) as Record<string, unknown>;
  if (record.split === 'heldout' || record.split === 'holdout') throw new Error(`Capture ${captureId} is held-out data.`);
  const sourceFile = typeof record.sourceFile === 'string' ? normalize(record.sourceFile) : '';
  if (!sourceFile.startsWith(`runs${sep}${captureId}${sep}`) || sourceFile.split(sep).some(part => part === '..' || !SAFE_ID.test(part))) {
    throw new Error(`Capture ${captureId} has no plain source path.`);
  }
  const source = await readImageRgba(await assertDevelopmentPath(join(bank, sourceFile)));
  const pixels = encodeGeneralImagePixels(source.width, source.height, source.data);
  if (!pixels) throw new Error(`Capture ${captureId} source is not encodable.`);
  return { goal: typeof record.prompt === 'string' ? record.prompt.trim() : '', pixels, sha256: createHash('sha256').update(source.data).digest('hex') };
}

export interface QueryRecord { readonly id: string; readonly noun: string; readonly status: 'resolved' | 'missing' | 'ambiguous'; readonly pixels: number }

export interface CaptureGround {
  readonly captureId: string;
  readonly repeats: readonly { repeat: number; queries: readonly QueryRecord[]; roles: readonly { key: string; nouns: string; pixels: number }[] }[];
  readonly pairs: readonly PairRecord[];
}

/** Grounds one reply on a fresh scene model; returns its find queries and layer-role masks. */
export async function groundReply(
  input: { readonly pixels: NonNullable<ReturnType<typeof encodeGeneralImagePixels>>; readonly sha256: string; readonly goal: string; readonly revision: string },
  reply: unknown,
  segmenter: DiskCachedSegmenter,
  memo: SceneSamMemo,
  signal: AbortSignal,
): Promise<{ queries: QueryRecord[]; roles: RoleMask[] } | null> {
  const parsed = parseGeneralImageLayerProgramReply(reply);
  if (!parsed || parsed.kind !== 'layer-program-plan') return null;
  const program = {
    programId: input.revision, sourceSha256: input.sha256, steerEpoch: 0, attempts: [],
    intent: parsed.intent, queries: parsed.queries, pre: parsed.pre, reframe: parsed.reframe, post: parsed.post,
  } as LayerProgram;
  const size = { width: input.pixels.width, height: input.pixels.height };
  const tools = createWorkerSceneModelTools(input.pixels, input.sha256, segmenter, memo);
  const scene = buildTier0SceneModel({ pixels: input.pixels, nativeSize: size, documentRevision: input.revision, sourceSha256: input.sha256, tools });
  if (!scene) throw new Error('The scene model could not be built.');
  const atlas = scene.toPartAtlas();
  const grounding = await groundLayerProgramQueries(program, createSceneModelQueryResolver(scene), signal, input.goal, undefined, false, atlas);
  const ambiguous = new Set(grounding.ambiguities.map(entry => entry.id));
  const missing = new Set(grounding.missingIds);
  const queries = program.queries.flatMap((entry): QueryRecord[] => {
    if (entry.query.kind !== 'find') return [];
    const mask = atlas.getMask({ part: entry.id }, 'working');
    const status = missing.has(entry.id) ? 'missing' : ambiguous.has(entry.id) ? 'ambiguous' : 'resolved';
    return [{ id: entry.id, noun: normalNoun(entry.query.noun), status, pixels: status === 'resolved' && mask ? countOn(mask) : 0 }];
  });
  const opKinds = replySignature(reply)?.layers.map(layer => layer.opKind) ?? [];
  const roles = layerRoles(program, opKinds).filter(role => role.finds > 0).map(role => ({
    key: role.key, nouns: role.nouns, mask: resolveMatte(role.expr, undefined, atlas, 'working').alpha,
  }));
  return { queries, roles };
}

export interface GroundSummary {
  readonly replies: number;
  readonly findQueries: number;
  readonly zeroMask: number;
  readonly zeroMaskRate: number | null;
  readonly pairs: Readonly<Record<'nounsDisagree' | 'nounsAgree', Readonly<Record<PairClass, number>>>>;
  readonly sam: Readonly<{ hits: number; misses: number; passedThrough: number; secondsMedian: number | null; secondsMean: number | null }>;
}

const emptyClasses = (): Record<PairClass, number> => ({ same: 0, between: 0, different: 0, 'both-empty': 0 });

export function summarize(captures: readonly CaptureGround[], cache: Pick<SamTextDiskCache, 'hits' | 'misses' | 'passedThrough' | 'samSeconds'>): GroundSummary {
  const queries = captures.flatMap(capture => capture.repeats.flatMap(repeat => repeat.queries));
  const zeroMask = queries.filter(query => query.pixels === 0).length;
  const pairs = { nounsDisagree: emptyClasses(), nounsAgree: emptyClasses() };
  for (const pair of captures.flatMap(capture => capture.pairs)) pairs[pair.nounsAgree ? 'nounsAgree' : 'nounsDisagree'][pair.class] += 1;
  const seconds = [...cache.samSeconds].sort((a, b) => a - b);
  const mid = seconds.length ? (seconds[(seconds.length - 1) >> 1]! + seconds[seconds.length >> 1]!) / 2 : null;
  return {
    replies: captures.reduce((n, capture) => n + capture.repeats.length, 0),
    findQueries: queries.length, zeroMask, zeroMaskRate: queries.length ? zeroMask / queries.length : null,
    pairs,
    sam: {
      hits: cache.hits, misses: cache.misses, passedThrough: cache.passedThrough, secondsMedian: mid,
      secondsMean: seconds.length ? seconds.reduce((a, b) => a + b, 0) / seconds.length : null,
    },
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: { replay: { type: 'string' }, bank: { type: 'string' }, cache: { type: 'string' }, only: { type: 'string' }, arm: { type: 'string' } },
  });
  if (!values.replay || !values.bank || !values.cache) throw new Error('--replay, --bank and --cache are required.');
  const replay = await assertPrivateOutDir(values.replay);
  const bank = await assertDevelopmentPath(values.bank);
  const only = values.only ? new Set(values.only.split(',')) : null;
  const lines = selectReplyLines((await readFile(join(replay, 'private-replies.jsonl'), 'utf8')).split('\n').filter(Boolean)
    .map(line => JSON.parse(line) as ReplyLine), values.arm, only);
  const settings = await readEngineSettings(engineSettingsPath(process.env));
  const python = settings['sam31-python'], checkpoint = settings['sam31-checkpoint'], codeRoot = settings['sam31-code-root'];
  if (!python || !checkpoint || !codeRoot) throw new Error(`No SAM 3.1 runtime in ${engineSettingsPath(process.env).replace(homedir(), '~')}.`);
  const runner = new Sam31Runner({ python, checkpoint, codeRoot });
  const cache = await SamTextDiskCache.open({ dir: await assertDevelopmentPath(values.cache), inner: runner });
  const signal = new AbortController().signal;
  const captures: CaptureGround[] = [];
  try {
    for (const captureId of [...new Set(lines.map(line => line.captureId!))]) {
      const source = await loadSource(bank, captureId);
      const memo = new SceneSamMemo();
      const repeats: CaptureGround['repeats'][number][] = [];
      const masks = new Map<number, RoleMask[]>();
      for (const line of lines.filter(entry => entry.captureId === captureId)) {
        const repeat = Number(line.repeat);
        const grounded = await groundReply({ ...source, revision: `ground:${captureId}:${repeat}` }, line.reply, cache, memo, signal);
        if (!grounded) continue;
        masks.set(repeat, grounded.roles);
        repeats.push({ repeat, queries: grounded.queries, roles: grounded.roles.map(role => ({ key: role.key, nouns: role.nouns, pixels: countOn(role.mask) })) });
        process.stderr.write(`${captureId} r${repeat}: ${grounded.queries.length} finds, ${grounded.queries.filter(q => q.pixels === 0).length} zero\n`);
      }
      captures.push({ captureId, repeats, pairs: pairRepeats(masks) });
    }
  } finally {
    await runner.close();
  }
  const summary = summarize(captures, cache);
  await writeFile(join(replay, 'ground.json'), `${JSON.stringify({ schemaVersion: 1, summary, captures }, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

if (isEntryModule(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
