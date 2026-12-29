// The marketplace batch pipeline (MKT1 lane C): per image decode → coarse mask → cutout child →
// per profile layout → resample/composite (lane A) → shadow (child) → export → RE-DECODE → check
// (lane A); then set summaries, report.json, report.csv and failures-first contact sheets.
// Every metric and verdict comes from `@/lib/marketplace`; this module only orchestrates and writes.
import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, sep } from 'node:path';
import { deserialize, serialize } from 'node:v8';

import {
  alphaExtent, canonicalPresetHash, chooseExportCanvas, canonicalPresetJson, checkMarketplaceImage, isShadowPresetId, MARKETPLACE_REPORT_SCHEMA,
  judgeMaskSanity, MarketplaceProfileError, measureSourceSubject, planLayout, resampleComposite, resampleSourceOpaque, resolveProfile, resolveShadowArgs, SHADOW_PRESETS,
  shadowFootprintFromDarkening, summarizeReportImages, summarizeSet, validateMarketplaceReport,
  type LayoutMode, type SourceSubjectEvidence, type MarketplaceBatchReportV1, type MarketplaceImageMetrics, type MarketplaceProfile, type MarketplaceReportImage,
  type MarketplaceReportOutput, type MarketplaceSetSummary, type ProfileVerdict, type ShadowPreset,
} from '@/lib/marketplace';

import { Sam31Runner } from '../generalImageWorker/sam31Runner';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { isRasterImageFileName } from '@/lib/image/openableImageFile';
import { retainProductSource } from '@/lib/marketplace/productSeparation';
import { UsageError, type BatchArgs } from './args';
import { CELL_IMAGE_BOX, CELL_INSET_BOX, orderCells, renderContactSheets, thumbnail, type SheetCell, type SheetRaster, type SheetVerdict } from './contactSheet';
import { buildCsv } from './csv';
import type { CutConfidence } from './cutConfidence';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from './decode';
import { encodeOutput, redecode } from './exportImage';
import { answerPhoto, HOLD_CHECK_REVISION, wouldFramePhoto, type AnsweredImage, type PhotoHold } from './holds';
import { assertEncodedFaithfully, nativeTransform, sizedProfile, upscaleAllowed } from './outputSize';
import { photoAnswer } from './photoVerdict';
import { PLAIN_CUT_REVISION, plainCuts, type JudgedCut } from './plainBackdropCut';
import { CutoutChild, type ChildSpawn, type ChildResponse } from './pythonChild';
import { encodeMaskPng, maskFromAlpha, segmentSource, type CoarseMask, type SegmenterPorts } from './segmentation';
import { chooseMasks, suppliedCutout, type MaskChoice } from './suppliedMask';
import { batchArtifact, batchDigest, batchInput, batchJson, batchOutputRoot, batchRead, batchWrite, missing, refuseHeldOutPath, type BatchJournal } from '../catalogue/batchJournal';
import { marketplaceAnswer } from '../run/answers';
import { photoDigests, withRunRecord, type RunRecorder } from '../run/record';
import { replaceOutput, type MadeFor } from '../run/replaced';
import { isCatalogueSourceFileName } from '../catalogue/catalogueFolderInput';
import { withContinuedBatch, type BatchRun, type BatchSettings } from '../catalogue/batchContinue';
import { findPhotoDamage, type PhotoDamage, type PhotoVerdict } from '../catalogue/photoDamage';
import { directory, environmentError, message } from '../catalogue/storage';
import { withdrawPictures } from '../catalogue/withdrawPictures';
import { PersistentPhotoWorker, superviseBatch, WorkerLosses } from '../catalogue/batchSupervisor';
import { marketplaceTriage, writeBatchTriage, type TriagePhoto } from '../catalogue/batchTriage';
import type { runPresentationFrame } from '../catalogue/presentationFrameProgram';

export const MARKETPLACE_BATCH_CLI_REVISION = 'marketplace-batch-cli-v1';
const INPUT_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png']);

interface MarketplaceFrameEvidence {
  readonly transform: ReturnType<typeof planLayout>;
  readonly composite: ReturnType<typeof resampleComposite>;
  readonly resampledSource: ReturnType<typeof resampleSourceOpaque>;
}

export interface BatchDependencies {
  readonly log?: (line: string) => void;
  readonly spawnChild?: ChildSpawn;
  readonly python?: string;
  /** Test seam for SAM; the CLI builds a Sam31Runner from the arguments. */
  readonly samPorts?: SegmenterPorts;
  readonly frameProgram?: typeof runPresentationFrame<MarketplaceFrameEvidence>;
  readonly nested?: true;
  readonly separationCheckpoint?: {
    read(tonedSourceSha256: string): Promise<unknown>;
    write(tonedSourceSha256: string, value: MarketplaceSeparationCheckpoint): Promise<void>;
  };
}

/** Something in --in that this command did not take. Without it a folder with iPhone photos would read as finished. */
export interface LeftOutFile { readonly path: string; readonly why: 'unsupported-format' | 'subfolder-not-read' | 'not-an-image' }

export interface BatchResult {
  readonly reportPath: string;
  readonly report: MarketplaceBatchReportV1;
  readonly summaryLine: string;
  readonly contactSheets: readonly string[];
  readonly leftOut: readonly LeftOutFile[];
  /** Photos per plain answer; absent for a nested run. */
  readonly verdicts?: Readonly<Record<PhotoVerdict, number>>;
  /** Contact-sheet cell order (stem and verdict), page 1 first. */
  readonly sheetOrder: readonly Readonly<{ stem: string; verdict: SheetVerdict }>[];
}

/** The report's segmentation record: lane A's route plus how the mask was obtained. */
export interface BatchSegmentation {
  readonly foregroundPath?: string;
  readonly mattePath?: string;
  readonly evidence?: Readonly<Record<string, unknown>>;
  readonly route: NonNullable<MarketplaceReportImage['segmentation']>['route'];
  /** The CLI-level route, including 'border-flood' and 'mask-cache', which map onto A's five routes. */
  readonly method: CoarseMask['route'];
  readonly notes: readonly string[];
  readonly samScore?: number;
  /** 'uncertain' when no mask (model candidate or final matte) passed the polarity test; the checker fails it. */
  readonly status: 'ok' | 'uncertain';
  readonly reason: string | null;
  readonly candidate?: string;
  readonly cutout?: Readonly<Record<string, unknown>>;
  /** What a direct run measured on its own cutout; see cutConfidence.ts. */
  readonly confidence?: Readonly<CutConfidence>;
}

interface OutputWork {
  readonly output: MarketplaceReportOutput;
  readonly thumb: SheetRaster;
  readonly haloInset: SheetRaster | null;
  readonly driftInset: SheetRaster | null;
  readonly layoutHash: string;
  readonly damage: readonly PhotoDamage[];
}

interface ImageWork {
  readonly image: MarketplaceReportImage;
  readonly outputs: readonly OutputWork[];
  readonly hold?: PhotoHold;
  /** The original, small, for the contact sheet: only when no picture was made. */
  readonly original?: SheetRaster;
}

function sha256Hex(bytes: Uint8Array | string): string { return createHash('sha256').update(bytes).digest('hex'); }
function b64(bytes: Uint8Array | Float32Array): string { return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'); }
function fromB64(text: unknown, label: string): Buffer {
  if (typeof text !== 'string') throw new Error('cutout child response is missing ' + label);
  return Buffer.from(text, 'base64');
}
function float32(text: unknown, count: number, label: string): Float32Array {
  const bytes = fromB64(text, label);
  if (bytes.byteLength !== count * 4) throw new Error(label + ' has ' + bytes.byteLength + ' bytes, expected ' + count * 4);
  const out = new Float32Array(count);
  new Uint8Array(out.buffer).set(bytes);
  return out;
}

/** Composites straight-alpha RGBA over white (alpha input): the cutout stage then sees a clean white background. */
function flattenOverWhite(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(rgba[i + c]! * a + 255 * (1 - a));
    out[i + 3] = 255;
  }
  return out;
}

/** Max-pooled heat map (visual aid only, not a metric): red where `value` is high, on dark grey. */
function heatInset(width: number, height: number, value: (index: number) => number): SheetRaster {
  const scale = Math.min(1, CELL_INSET_BOX / width, CELL_INSET_BOX / height);
  const w = Math.max(1, Math.round(width * scale)); const h = Math.max(1, Math.round(height * scale));
  const rgba = new Uint8Array(w * h * 4);
  for (let ty = 0; ty < h; ty++) {
    const y0 = Math.floor((ty * height) / h); const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / h));
    for (let tx = 0; tx < w; tx++) {
      const x0 = Math.floor((tx * width) / w); const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / w));
      let peak = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) peak = Math.max(peak, value(y * width + x));
      const o = (ty * w + tx) * 4; const v = Math.min(1, peak);
      rgba[o] = Math.round(40 + 215 * v); rgba[o + 1] = Math.round(40 * (1 - v)); rgba[o + 2] = Math.round(40 * (1 - v)); rgba[o + 3] = 255;
    }
  }
  return { width: w, height: h, rgba };
}

/** Polarity test on a final matte (alpha >= 0.5 is product). */
function judgeMatte(alpha: Float32Array, size: { width: number; height: number }) {
  const subject = measureSourceSubject(alpha, size, 1, { status: 'ok', reason: null });
  return judgeMaskSanity(subject.borderContact ?? 0, subject.coverage);
}

function worstRuleText(verdict: ProfileVerdict): string {
  const rule = verdict.rules.find(entry => entry.rule === 'drift' && entry.verdict === 'fail') ?? verdict.rules.find(entry => entry.verdict === verdict.overall && entry.verdict !== 'pass');
  if (!rule) return verdict.profileId + ' pass';
  return verdict.profileId + ' ' + rule.rule + ' ' + (rule.value === null ? '-' : Number(rule.value.toPrecision(4)).toString());
}

const isWebp = (name: string): boolean => extname(name).toLowerCase() === '.webp';

async function listInputs(inDir: string, limit: number | null, includeWebp: boolean) {
  let entries: Dirent[];
  try { entries = await readdir(inDir, { withFileTypes: true }); } catch (error) { throw new Error('cannot read --in ' + inDir + ': ' + (error instanceof Error ? error.message : String(error))); }
  for (const { name } of entries) refuseHeldOutPath(name);
  const shown = entries.filter(({ name }) => !name.startsWith('.')).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const taken = (entry: Dirent) => !entry.isDirectory() && (INPUT_EXTENSIONS.has(extname(entry.name).toLowerCase()) || includeWebp && isWebp(entry.name));
  const files = shown.filter(taken).map(({ name }) => name);
  const leftOut = shown.filter(entry => !taken(entry)).map((entry): LeftOutFile => ({ path: entry.name,
    why: entry.isDirectory() ? 'subfolder-not-read' : isRasterImageFileName(entry.name) || isCatalogueSourceFileName(entry.name) ? 'unsupported-format' : 'not-an-image' }));
  return { files: limit === null ? files : files.slice(0, limit), leftOut: limit === null ? leftOut : [] };
}

/**
 * Stems are unique within a run: a second file with the same stem gets its extension appended. Letter case does not make
 * a stem different: on a Mac or Windows disk Mug.jpg and mug.png would share one output file, and one would be lost.
 */
function uniqueStems(files: readonly string[]): Map<string, string> {
  const seen = new Set<string>(); const out = new Map<string, string>();
  const taken = (stem: string) => seen.has(stem.toLowerCase());
  for (const file of files) {
    let stem = basename(file, extname(file)).replace(/[^A-Za-z0-9._-]+/g, '_') || 'image';
    if (taken(stem)) stem = stem + '-' + extname(file).slice(1).toLowerCase();
    let n = 2; const base = stem;
    while (taken(stem)) stem = base + '-' + (n++).toString();
    seen.add(stem.toLowerCase()); out.set(file, stem);
  }
  return out;
}

async function resolveProfiles(args: BatchArgs): Promise<MarketplaceProfile[]> {
  const profiles: MarketplaceProfile[] = [];
  for (const entry of args.profiles) {
    try {
      const common = { ...(args.format ? { format: args.format } : {}), ...(args.walmartMin !== null ? { walmartMin: args.walmartMin } : {}) };
      if (entry.toLowerCase().endsWith('.json')) {
        let customJson: unknown;
        try { customJson = JSON.parse(await readFile(entry, 'utf8')); } catch (error) { throw new UsageError('cannot read custom profile ' + entry + ': ' + (error instanceof Error ? error.message : String(error))); }
        profiles.push(resolveProfile('custom', { ...common, customJson }));
      } else {
        profiles.push(resolveProfile(entry, common));
      }
    } catch (error) {
      if (error instanceof MarketplaceProfileError) throw new UsageError(error.message);
      throw error;
    }
  }
  if (new Set(profiles.map(profile => profile.id)).size !== profiles.length) throw new UsageError('two profiles resolve to the same id.');
  return profiles;
}

/** `--prompt-map`: a JSON object mapping input stems to SAM 3.1 nouns (for example from a manifest's categories). */
async function loadPromptMap(path: string | null): Promise<Map<string, readonly string[]>> {
  const out = new Map<string, readonly string[]>();
  if (path === null) return out;
  let raw: unknown;
  try { raw = JSON.parse(await readFile(path, 'utf8')); } catch (error) { throw new UsageError('cannot read --prompt-map ' + path + ': ' + (error instanceof Error ? error.message : String(error))); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new UsageError('--prompt-map must be a JSON object of stem -> noun list.');
  for (const [stem, nouns] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(nouns) || nouns.some(noun => typeof noun !== 'string' || noun.length === 0 || noun.length > 120)) throw new UsageError('--prompt-map entry ' + JSON.stringify(stem) + ' must be a list of 1..120 character nouns.');
    out.set(stem, nouns as string[]);
  }
  return out;
}

function serialLock(): <T>(work: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>) => {
    const run = tail.then(work, work);
    tail = run.catch(() => undefined);
    return run;
  };
}

interface CachedWork { cellPath: string }

interface BatchPlan { readonly preset: ShadowPreset; readonly profiles: readonly MarketplaceProfile[]; readonly promptMap: ReadonlyMap<string, readonly string[]> }

/** Checks every choice before the output folder is made or touched, so a mistyped one is never recorded as its settings. */
async function planBatch(args: BatchArgs): Promise<BatchPlan> {
  if (!isShadowPresetId(args.shadow)) throw new UsageError('--shadow must be one of ' + Object.keys(SHADOW_PRESETS).join(', ') + '.');
  const preset: ShadowPreset = SHADOW_PRESETS[args.shadow];
  const profiles = (await resolveProfiles(args)).map(profile => sizedProfile(profile, args));
  // Canvases above the shadow helper's 2048 × 2048 bound (Walmart) are shadowed on a reduced grid by
  // the cutout child (spec DEVIATION "Walmart with a shadow", resolved at integration).
  for (const profile of profiles) resolveShadowArgs(preset, profile.exportCanvas);
  return { preset, profiles, promptMap: await loadPromptMap(args.promptMap) };
}

/**
 * Left out, because they change no photo's look: concurrency, message format, error policy, and which photos are taken
 * (--limit, --include-webp). Paths are left out too, since they differ by machine; each photo's own digest covers its
 * mask and the SAM runtime.
 */
async function batchSettings(args: BatchArgs): Promise<BatchSettings> {
  const contents = async (paths: readonly string[]) => paths.length
    ? batchDigest(await Promise.all(paths.map(path => batchRead(path).then(sha256Hex)))) : null;
  return {
    '--profile': args.profiles.map(profile => profile.toLowerCase().endsWith('.json') ? basename(profile) : profile).join(','),
    '--profile file contents': await contents(args.profiles.filter(profile => profile.toLowerCase().endsWith('.json'))),
    '--format': args.format, '--walmart-min': args.walmartMin, '--shadow': args.shadow,
    '--sam': args.sam, '--text-prompt': args.textPrompt,
    '--prompt-map contents': await contents(args.promptMap ? [args.promptMap] : []),
    '--mask-dir': args.maskDir !== null,
    '--subject-policy': args.subjectPolicy ?? 'auto', '--hole-policy': args.holePolicy ?? 'background',
    '--size': args.size ? args.size.width + 'x' + args.size.height : null, 'enlarging small photos': upscaleAllowed(args), '--mask-feather': args.maskFeather ?? 0,
  };
}

export async function runMarketplaceBatch(args: BatchArgs, deps: BatchDependencies = {}): Promise<BatchResult> {
  const input = await batchInput(args.inDir), outDir = await batchOutputRoot(args.outDir, input);
  if (args.maskDir) await batchInput(args.maskDir);
  for (const profile of args.profiles) if (profile.endsWith('.json')) await batchInput(profile);
  if (args.promptMap) await batchInput(args.promptMap);
  const plan = await planBatch(args);
  if (deps.nested) {
    await directory(outDir);
    return runBatch(args, deps, outDir, plan);
  }
  const settings = await batchSettings(args);
  const { files, leftOut } = await listInputs(args.inDir, args.limit, args.includeWebp ?? false);
  return withContinuedBatch<CachedWork, BatchResult>(outDir, { stage: 'marketplace-v1', input }, settings,
    { resume: args.resume, fresh: args.fresh, log: deps.log ?? (() => undefined) },
    async (journal, run) => withRunRecord(outDir, {
      tool: 'marketplace:batch', version: [MARKETPLACE_BATCH_CLI_REVISION, HOLD_CHECK_REVISION, PLAIN_CUT_REVISION].join(' '), kind: 'make', settings,
      photos: await photoDigests(files.map(key => ({ key, path: join(args.inDir, key) }))),
      details: ['report.json', 'report.csv', 'exceptions.jsonl'], leftOut,
    }, recorder => runBatch(args, deps, outDir, plan, { journal, run, recorder })));
}

async function runBatch(args: BatchArgs, deps: BatchDependencies, outDir: string, { preset, profiles, promptMap }: BatchPlan,
  recorded?: { readonly journal: BatchJournal<CachedWork>; readonly run: BatchRun; readonly recorder: RunRecorder }): Promise<BatchResult> {
  const log = deps.log ?? (() => undefined);
  const journal = recorded?.journal;
  const layoutMode: LayoutMode = 'centre';
  const { files, leftOut } = await listInputs(args.inDir, args.limit, args.includeWebp ?? false);
  const stems = uniqueStems(files);
  const masks = args.maskDir ? chooseMasks(stems, await readdir(args.maskDir)) : null;
  await directory(join(outDir, 'images'));
  for (const profile of profiles) await directory(join(outDir, 'images', profile.id));
  if (journal) await directory(join(outDir, '.cells'));
  const cacheDir = join(outDir, 'masks');

  const presetJson = canonicalPresetJson(preset);
  const presetHash = await canonicalPresetHash(preset);
  let child: CutoutChild | undefined;
  const activeChildren = new Set<CutoutChild>();
  const getChild = () => {
    if (!child || child.failed) {
      child = new CutoutChild({ ...(deps.spawnChild ? { spawn: deps.spawnChild } : {}), ...(deps.python ? { python: deps.python } : {}) });
      activeChildren.add(child);
    }
    return child;
  };
  const useIsolatedWorkers = !deps.frameProgram && !deps.samPorts && !deps.spawnChild && args.sam === 'none';
  const losses = new WorkerLosses();
  const workers = useIsolatedWorkers ? Array.from({ length: Math.min(args.concurrency, files.length) },
    () => new PersistentPhotoWorker<MarketplaceWork, MarketplaceWorkerResult>('marketplace', undefined, undefined, losses)) : [];
  const ownsSam = deps.samPorts === undefined;
  const sam31 = ownsSam && args.sam === 'sam31' && args.sam31 ? new Sam31Runner(args.sam31) : undefined;
  let samPorts: SegmenterPorts = deps.samPorts ?? {};
  const samLock = serialLock();
  // Declared through `as` so the closure's assignment is not narrowed away to `null`.
  let colorDecoderPromise = null as Promise<BrowserColorDecoder> | null;
  const getBrowserDecoder = () => (colorDecoderPromise ??= startBrowserColorDecoder());
  const toolRevisions: Record<string, string> = { cli: MARKETPLACE_BATCH_CLI_REVISION, decoder: 'jpeg-js 0.4.4 + pngjs 7 + icc-srgb', jpegEncoder: 'jpeg-js 0.4.4 (4:4:4)', pngEncoder: 'encodeRgba8Png' };
  if (!deps.nested) { toolRevisions.holdCheck = HOLD_CHECK_REVISION; toolRevisions.plainCut = PLAIN_CUT_REVISION; }
  // Joins the resume key: what an earlier run passed with the shadow over the damage is judged again. Runs without a shadow keep their photos.
  if (!deps.nested && preset.id !== 'none') toolRevisions.shadowCheck = 'cut-out-alone-v1';
  const works: (ImageWork | undefined)[] = new Array(files.length);
  const duration = new Map<string, number>();

  try {
    const hello = await getChild().request({ op: 'hello' });
    if (!hello.ok) throw new Error('marketplace cutout child refused hello: ' + String(hello.error));
    if (typeof hello.revision === 'string') toolRevisions.cutoutChild = hello.revision;
    if (hello.helpers && typeof hello.helpers === 'object') for (const [key, value] of Object.entries(hello.helpers as Record<string, unknown>)) if (typeof value === 'string') toolRevisions[key] = value;
    if (sam31) {
      await sam31.warmup(AbortSignal.timeout(120_000));
      if (sam31.snapshot().state === 'ready') samPorts = { sam31 };
    }
    const preflight = { local: 'full-resolution-typescript', model: samPorts.sam31 ? 'qualified-sam31' : args.sam === 'none' ? 'disabled' : 'unavailable: requires pinned SAM 3.1 runtime and Apple MPS', providerRequests: 0, providerSpend: 0, subjectPolicy: args.subjectPolicy ?? 'auto', holePolicy: args.holePolicy ?? 'background' };
    await directory(cacheDir);
    await batchJson(outDir, 'preflight.json', preflight);
    log('separation preflight: ' + preflight.local + '; model ' + preflight.model + '; provider requests 0');
    if (samPorts.sam31) toolRevisions.sam31 = 'sam3.1-multiplex';

    await superviseBatch(files, args.concurrency, async (file, index, workerIndex) => {
      const stem = stems.get(file)!;
      const started = performance.now();
      const sourcePath = join(args.inDir, file);
      const bytes = await batchRead(sourcePath).catch(() => null);
      const digest = bytes && sha256Hex(bytes);
      const work = { args, file, stem, bytes, outDir, cacheDir, profiles, preset, presetHash, layoutMode, prompts: promptMap.get(stem) ?? [], python: deps.python, ...(masks ? { maskChoice: masks.get(file)! } : {}) };
      const isolated = workers[workerIndex];
      const madeFor: MadeFor = (path, sha256) => journal?.maker(path, sha256) ?? file;
      const publish = async (path: string, bytes: Uint8Array) => {
        if (path.startsWith(join('held', sep))) { await directory(join(outDir, 'held')); await directory(dirname(join(outDir, path))); }
        await (recorded ? replaceOutput(outDir, path, bytes, madeFor) : batchWrite(outDir, path, bytes));
      };
      const run = async () => {
        if (!isolated) return processImage({ ...work, deps, getChild, samPorts, samLock, getBrowserDecoder, publish });
        const { image, files } = await isolated.request(work, file);
        for (const { path, bytes } of files) await publish(path, bytes);
        return image;
      };
      if (recorded) {
        const maskPaths = args.maskDir ? [digest + '.png', masks!.get(file)!.name ?? ''].filter(Boolean).map(name => join(args.maskDir!, name)) : [];
        const mask = await Promise.all(maskPaths.map(path => batchRead(path).then(sha256Hex, error => {
          if (!missing(error)) throw error;
          return null;
        })));
        const configuration = batchDigest({ toolRevisions, profiles, presetHash, stem, mask, sam: args.sam, sam31: args.sam31, textPrompt: args.textPrompt,
          extraPrompts: promptMap.get(stem) ?? [], subjectPolicy: args.subjectPolicy, holePolicy: args.holePolicy,
          ...(args.maskDir ? { suppliedMask: 'as-given-v1', maskChoice: masks!.get(file), maskFeather: args.maskFeather ?? 0 } : {}) });
        let imageWork: ImageWork | undefined;
        let reused = true;
        const retriesBefore = isolated?.retryCount ?? 0;
        // Taken before the run, which replaces this photo's row.
        const earlier = [...recorded.journal.rows()].find(row => row.key === file)?.outputs ?? [];
        const receipt = await recorded.journal.run(file, digest, configuration, 'marketplace', async () => {
          reused = false;
          imageWork = await run().catch((error: unknown) => {
            if (environmentError(error) || (error as Error | null)?.name === 'AbortError') throw error;
            return failedWork(stem, sourcePath, digest, message(error));
          });
          const cellPath = '.cells/' + sha256Hex(file) + '.bin';
          const encoded = serialize(imageWork);
          await batchWrite(outDir, cellPath, encoded);
          const artifacts = [imageWork.image.segmentation?.mattePath, imageWork.image.segmentation?.foregroundPath, ...imageWork.image.outputs.map(output => output.path)];
          const outputs = [{ path: cellPath, sha256: sha256Hex(encoded) }];
          for (const artifact of artifacts) if (artifact) outputs.push(await batchArtifact(outDir, artifact));
          outputs.push(...await withdrawPictures(outDir, madeFor, earlier, outputs.map(output => output.path), Boolean(imageWork.hold || imageWork.image.error)));
          const reason = imageWork.image.error ?? imageWork.image.segmentation?.reason ?? null;
          return { result: { cellPath }, outputs, status: imageWork.image.error ? 'failed' : reason ? 'abstained' : 'completed', reason };
        }, !recorded.run.fresh);
        duration.set(file, receipt.durationMs);
        works[index] = imageWork ?? (receipt.result
          ? deserialize(await batchRead(join(outDir, receipt.result.cellPath))) as ImageWork
          : failedWork(stem, sourcePath, digest, receipt.reason ?? 'image failed'));
        recorded.run.record(file, { reused, retries: (isolated?.retryCount ?? 0) - retriesBefore, failed: works[index]!.image.error });
      } else {
        works[index] = await run();
      }
      log('[' + (index + 1).toString() + '/' + files.length.toString() + '] ' + stem + ' ' + (works[index]!.image.error ? 'error: ' + works[index]!.image.error : works[index]!.hold ? 'held: ' + works[index]!.hold!.reason : works[index]!.outputs.map(entry => entry.output.profileId + '=' + entry.output.verdict.overall).join(' ')) + ' (' + Math.round(performance.now() - started).toString() + ' ms)');
    });
  } finally {
    await Promise.all([...activeChildren].map(worker => worker.close()));
    await Promise.all(workers.map(worker => worker.close()));
    await sam31?.close();
    if (colorDecoderPromise) await (await colorDecoderPromise.catch(() => null))?.close();
  }

  // A hold wins: a photo whose picture is in held/ must never read as look or pass.
  const images: AnsweredImage[] = works.map(work => {
    const { image, hold } = work!;
    return deps.nested ? image : { ...image, ...(hold || !args.maskDir ? answerPhoto(image, hold) : photoAnswer(image, true)) };
  });
  const set: Record<string, MarketplaceSetSummary> = {};
  for (const profile of profiles) {
    const items = works.flatMap(work => work!.outputs.filter(entry => entry.output.profileId === profile.id).map(entry => ({ stem: work!.image.stem, presetHash: entry.output.presetHash, layoutHash: entry.layoutHash, metrics: entry.output.metrics })));
    set[profile.id] = summarizeSet(items, { exact255Threshold: profile.background.exact255Min });
  }
  const report: MarketplaceBatchReportV1 = {
    schema: MARKETPLACE_REPORT_SCHEMA,
    createdAt: new Date().toISOString(),
    run: { profiles: profiles.map(profile => profile.id), shadowPreset: preset.id, format: args.format ?? profiles[0]!.exportFormat.kind, walmartMin: args.walmartMin, layoutMode, sam: args.sam, concurrency: args.concurrency, limit: args.limit,
      ...(args.size ? { size: args.size } : {}), ...(args.maskDir ? { upscale: upscaleAllowed(args), maskFeather: args.maskFeather ?? 0 } : args.upscale === undefined ? {} : { upscale: args.upscale }),
      ...(args.keepTone ? { keepTone: true } : {}) },
    preset: { canonicalJson: presetJson, sha256: presetHash },
    toolRevisions,
    images,
    set,
    summary: summarizeReportImages(images),
  };
  const reportPath = join(outDir, 'report.json');
  // Validate before writing: an invalid report must not be left on disk by a run that exits 2.
  const validation = validateMarketplaceReport(report);
  if (!validation.ok) throw new Error('report.json failed the marketplace-batch-report-v1 validator: ' + validation.errors.slice(0, 5).join('; '));
  await batchJson(outDir, 'report.json', report);
  await batchWrite(outDir, 'report.csv', buildCsv(report, profiles.map(profile => profile.id)));
  const exceptions = images.filter(image => image.error || image.verdict === 'held' || image.segmentation?.status === 'uncertain' || image.verdict !== 'pass' && image.outputs.some(output => output.verdict.overall !== 'pass'));
  await batchWrite(outDir, 'exceptions.jsonl', exceptions.map(image => JSON.stringify({ stem: image.stem, source: image.source, verdict: image.verdict, reason: image.reason, damage: image.damage, error: image.error, segmentation: image.segmentation, outputs: image.outputs.map(output => ({ path: output.path, verdict: output.verdict })) })).join('\n') + (exceptions.length ? '\n' : ''));

  const cells: SheetCell[] = works.map(work => sheetCell(work!));
  const sheets = renderContactSheets(cells);
  const sheetOrder = orderCells(cells).map(cell => ({ stem: cell.stem, verdict: cell.verdict }));
  const contactSheets: string[] = [];
  for (let page = 0; page < sheets.length; page++) {
    const name = 'contact-sheet-' + String(page + 1).padStart(2, '0') + '.png';
    await batchWrite(outDir, name, sheets[page]!);
    contactSheets.push(join(outDir, name));
  }
  if (recorded) {
    const omitted: TriagePhoto[] = leftOut.filter(({ why }) => why === 'unsupported-format').map(({ path: photo }) => ({
      photo, before: join(args.inDir, photo), status: 'abstained', stage: 'intake',
      action: 'Not read', reasons: [isWebp(photo) ? 'WebP photos are left out: add --include-webp to take them' : 'This command reads JPEG and PNG only'], severity: [],
    }));
    // One list for the tally, the triage page and exceptions, so a held photo is never counted as finished.
    const judged = images.map((image, index): TriagePhoto => {
      return marketplaceTriage(image, outDir, duration.get(files[index]!));
    });
    recorded.run.judge(judged);
    await writeBatchTriage(outDir, 'Marketplace Batch', [...judged, ...omitted], { providerRequests: 0, providerSpend: 0,
      names: { review: 'Needs a look', held: 'Held: do not use', abstained: 'Not read', completed: 'Ready to use' } });
    const kept = new Map([...recorded.journal.rows()].map(row => [row.key, row]));
    for (const [index, image] of images.entries()) {
      const key = files[index]!, digests = new Map(kept.get(key)?.outputs.map(file => [file.path, file.sha256]));
      const { answer, outputs } = marketplaceAnswer(image, Boolean(works[index]!.hold), args.maskDir !== null);
      await recorded.recorder.photo({ key, sha256: image.source.sha256 || null, answer, outputs: outputs.map(file => ({ ...file, sha256: digests.get(file.path)! })),
        earlier: [...digests].filter(([path]) => path.startsWith('held' + sep) && !outputs.some(file => file.path === path)).map(([path, sha256]) => ({ path, sha256 })),
        ms: duration.get(key) });
    }
  }
  const s = report.summary;
  const verdicts = { pass: 0, look: 0, held: 0 };
  for (const image of images) if (image.verdict) verdicts[image.verdict]++;
  return { ...(deps.nested ? {} : { verdicts }), reportPath, report, contactSheets, leftOut, sheetOrder, summaryLine: s.images.toString() + ' images, ' + s.checked.toString() + ' checked: ' + s.passed.toString() + ' pass, ' + s.warned.toString() + ' warn, ' + s.failed.toString() + ' fail, ' + s.errors.toString() + ' errors, ' + s.driftFailures.toString() + ' drift failures' };
}

const VERDICT_ORDER: Record<string, number> = { fail: 0, warn: 1, pass: 2 };

function sheetCell(work: ImageWork): SheetCell {
  if (work.hold) return { stem: work.image.stem, verdict: 'held', worst: work.hold.reason, image: work.outputs[0]?.thumb ?? work.original ?? null };
  if (work.image.error !== null || work.outputs.length === 0) return { stem: work.image.stem, verdict: 'error', worst: work.image.error ?? 'no outputs', image: null };
  const worst = [...work.outputs].sort((a, b) => VERDICT_ORDER[a.output.verdict.overall]! - VERDICT_ORDER[b.output.verdict.overall]!)[0]!;
  const verdict: SheetVerdict = worst.output.verdict.overall;
  return { stem: work.image.stem, verdict, worst: worstRuleText(worst.output.verdict), image: worst.thumb, ...(verdict === 'fail' ? { haloInset: worst.haloInset, driftInset: worst.driftInset } : {}) };
}

export interface MarketplaceWork {
  readonly args: BatchArgs; readonly file: string; readonly stem: string; readonly outDir: string; readonly cacheDir: string;
  readonly profiles: readonly MarketplaceProfile[]; readonly preset: ShadowPreset; readonly presetHash: string; readonly layoutMode: LayoutMode;
  readonly bytes: Uint8Array | null;
  readonly prompts: readonly string[];
  readonly maskChoice?: MaskChoice;
  readonly python?: string;
}

interface ProcessInput extends MarketplaceWork {
  readonly deps: BatchDependencies;
  readonly publish: (path: string, bytes: Uint8Array) => Promise<void>;
  readonly getChild: () => CutoutChild;
  readonly samPorts: SegmenterPorts;
  readonly samLock: <T>(work: () => Promise<T>) => Promise<T>;
  readonly getBrowserDecoder?: () => Promise<BrowserColorDecoder>;
}

interface MarketplaceWorkerResult { image: ImageWork; files: { path: string; bytes: Uint8Array }[] }

export function marketplacePhotoWorker() {
  let child: CutoutChild | undefined;
  let decoder: Promise<BrowserColorDecoder> | undefined;
  return {
    async request(work: MarketplaceWork): Promise<MarketplaceWorkerResult> {
      const files: MarketplaceWorkerResult['files'] = [];
      const image = await processImage({
        ...work, deps: {}, samPorts: {}, samLock: job => job(),
        publish: async (path, bytes) => { files.push({ path, bytes }); },
        getChild: () => {
          if (!child || child.failed) child = new CutoutChild({ python: work.python });
          return child;
        },
        getBrowserDecoder: () => decoder ??= startBrowserColorDecoder(),
      });
      return { image, files };
    },
    async close() {
      await child?.close();
      await (await decoder?.catch(() => undefined))?.close();
    },
  };
}

const A_ROUTE: Record<CoarseMask['route'], BatchSegmentation['route']> = {
  'plain-background': 'plain-background',
  'edge-bounded-backdrop': 'plain-background',
  'source-retained': 'source-retained',
  'mask-dir': 'mask-dir', 'alpha-input': 'alpha-input', 'sam31-text': 'sam31-text', 'sam31-box': 'sam31-box',
  'border-flood': 'border-flood',
  'border-difference': 'border-difference',
  // A cached mask reports the model route that produced it; an unlabelled cache entry counts as a supplied mask.
  'mask-cache': 'mask-dir',
};

function failedWork(stem: string, path: string, digest: string | null, error: string): ImageWork {
  return { image: { stem, source: { path, sha256: digest ?? '', width: 0, height: 0, orientation: 1 }, segmentation: null, outputs: [], error, timingsMs: {} }, outputs: [] };
}

interface MarketplaceSeparationCheckpoint {
  readonly source: { readonly width: number; readonly height: number; readonly orientation: number };
  readonly rgba: Uint8Array;
  readonly alpha: Float32Array;
  readonly foreground: Uint8Array;
  readonly bbox: NonNullable<ReturnType<typeof alphaExtent>>;
  readonly segmentation: BatchSegmentation;
  readonly subject: SourceSubjectEvidence;
}

const MAX_CHECKPOINT_PIXELS = 16_000_000;

function isSeparationCheckpoint(value: unknown): value is MarketplaceSeparationCheckpoint {
  if (!isRecord(value) || !isRecord(value.source) || !isRecord(value.segmentation)
    || !isRecord(value.subject) || !isRecord(value.subject.segmentation) || !isRecord(value.bbox)) return false;
  const { source: { width, height, orientation }, bbox } = value;
  if (typeof width !== 'number' || !Number.isInteger(width) || width < 1
    || typeof height !== 'number' || !Number.isInteger(height) || height < 1
    || typeof orientation !== 'number' || !Number.isInteger(orientation) || orientation < 1 || orientation > 8) return false;
  const pixels = width * height;
  return pixels <= MAX_CHECKPOINT_PIXELS
    && value.rgba instanceof Uint8Array && value.rgba.length === pixels * 4
    && value.alpha instanceof Float32Array && value.alpha.length === pixels
    && value.foreground instanceof Uint8Array && value.foreground.length === pixels * 4
    && (value.segmentation.route === 'plain-background' || value.segmentation.route === 'source-retained')
    && (value.segmentation.status === 'ok' || value.segmentation.status === 'uncertain')
    && value.subject.segmentation.status === value.segmentation.status
    && ['x', 'y', 'width', 'height'].every(key => typeof bbox[key] === 'number' && Number.isFinite(bbox[key]));
}

interface Rendered { readonly work: ImageWork; readonly pictures: readonly { path: string; bytes: Uint8Array }[] }

async function processImage(input: ProcessInput): Promise<ImageWork> {
  const { args, file, stem } = input;
  const timings: Record<string, number> = {};
  const time = async <T>(step: string, work: () => Promise<T> | T): Promise<T> => { const t0 = performance.now(); try { return await work(); } finally { timings[step] = Math.round((performance.now() - t0) * 10) / 10; } };
  const path = join(args.inDir, file);
  const bytes = input.bytes;
  if (!bytes) return failedWork(stem, path, null, 'source-unreadable: source bytes could not be read; digest unavailable');
  const digest = sha256Hex(bytes);
  const checkpoint = input.deps.nested && args.sam === 'none' && !args.maskDir && !input.deps.samPorts
    ? input.deps.separationCheckpoint : undefined;
  const cached = checkpoint && await time('separationCacheRead', () => checkpoint.read(digest));
  let usedBrowserDecoder = false;
  const browserDecoder = input.getBrowserDecoder;
  const getBrowserDecoder = browserDecoder && (() => {
    usedBrowserDecoder = true;
    return browserDecoder();
  });
  const prepared = isSeparationCheckpoint(cached)
    ? { retained: cached, decoded: null }
    : { retained: null, decoded: await time('decode', () => decodeSourceSrgb(bytes, getBrowserDecoder)) };
  if (prepared.decoded?.ok === false) return {
    image: { stem, source: { path, sha256: digest, width: 0, height: 0, orientation: 1 }, segmentation: null,
      outputs: [], error: prepared.decoded.reason, timingsMs: timings }, outputs: [],
  };
  const { width, height, orientation } = prepared.retained ? prepared.retained.source : prepared.decoded.source;
  const sourceSize = { width, height, orientation };
  const sourceRecord = () => ({ path, sha256: digest, ...sourceSize });
  let segmentation: BatchSegmentation | null = null;
  const mattePath = join('masks', digest + '.matte.png');
  const foregroundPath = join('masks', digest + '.foreground.png');
  const publishMatte = (alpha: Float32Array) => input.publish(
    mattePath, encodeMaskPng(Uint8Array.from(alpha, value => Math.round(value * 255)), sourceSize.width, sourceSize.height),
  );
  const publishForeground = (foreground: Uint8Array) => input.publish(
    foregroundPath, encodeRgba8Png({ width: sourceSize.width, height: sourceSize.height, data: foreground }),
  );
  const render = async ({ rgba, foreground, alpha, bbox, subject, segmentation }: MarketplaceSeparationCheckpoint): Promise<Rendered> => {
    if (!input.deps.nested && wouldFramePhoto(segmentation.route, { ...sourceSize, rgba })) return { pictures: [], work: {
      image: { stem, source: sourceRecord(), segmentation, outputs: [], error: null, timingsMs: timings }, outputs: [], original: thumbnail({ ...sourceSize, rgba }, CELL_IMAGE_BOX),
      hold: { reason: 'Could not cut the product out, so no picture was made: the whole photo would have been framed', damage: [] },
    } };
    const outputs: OutputWork[] = [];
    // Written together at the end: a later profile that fails must not leave an earlier one's picture in images/.
    const pictures: { path: string; bytes: Uint8Array }[] = [];
    for (const profile of input.profiles) outputs.push(await renderProfile({
      ...input, publish: async (path, bytes) => { pictures.push({ path, bytes }); }, profile, cutOut: segmentation.route !== 'source-retained' && segmentation.route !== 'mask-dir', sourceSha256: digest, sourceRgba: rgba, sourceSize, foreground, alpha, bbox, subject, timings,
    }));
    const damage = outputs.flatMap(entry => entry.damage.map(item => ({ ...item, profileId: entry.output.profileId })));
    return { pictures, work: { image: { stem, source: sourceRecord(), segmentation, outputs: outputs.map(entry => entry.output), error: null, timingsMs: timings }, outputs,
      ...(damage.length ? { hold: { reason: [...new Set(damage.map(item => item.reason))].join('; '), damage } } : {}) } };
  };
  const publishPictures = async ({ pictures, work }: Rendered) => {
    for (const { path: picture, bytes: encoded } of pictures) await input.publish(picture, encoded);
    return work;
  };
  try {
    if (prepared.retained) {
      segmentation = prepared.retained.segmentation;
      await publishMatte(prepared.retained.alpha);
      await publishForeground(prepared.retained.foreground);
      return await publishPictures(await render(prepared.retained));
    }
    const source = prepared.decoded.source;
    // Alpha inputs use a white backdrop for cutout estimation. Opaque pixels are unchanged.
    const rgba = source.alphaInput ? flattenOverWhite(source.rgba) : source.rgba;
    const raster = { width: source.width, height: source.height, rgba };
    const pixels = source.width * source.height;
    const segmentArgs = { source: raster, stem, sourceDigest: digest, cacheDir: input.cacheDir, sam: args.sam, textPrompt: args.textPrompt, extraPrompts: input.prompts, ports: input.samPorts, samLock: input.samLock, subjectPolicy: args.subjectPolicy, holePolicy: args.holePolicy };
    const coarse = await time('segment', () => segmentSource({ ...segmentArgs, alphaMask: source.alphaInput ? maskFromAlpha(source) : null, maskDir: args.maskDir, maskChoice: input.maskChoice }));
    // catalogue:prepare and the other nested callers have their own rules for a photo that is not cut out.
    const cuts = input.deps.nested ? null : plainCuts(raster, coarse, { subject: args.subjectPolicy, holes: args.holePolicy });
    const judged = cuts && await time('confidence', () => cuts.first());
    const cutoutRequest = async (mask: CoarseMask): Promise<ChildResponse> => {
      if (mask.local) {
        const foreground = new Uint8Array(pixels * 3);
        for (let i = 0; i < pixels; i++) for (let c = 0; c < 3; c++) foreground[i * 3 + c] = mask.local.foreground[i * 4 + c]!;
        return { id: 'local', ok: true, alphaF32Base64: b64(Float32Array.from(mask.local.alpha, value => value / 255)), foregroundRgbBase64: b64(foreground), measurements: mask.local.evidence };
      }
      if (mask.route === 'mask-dir' && mask.mask) {
        const cut = suppliedCutout(rgba, mask.mask, source.width, source.height, args.maskFeather);
        return { id: 'supplied-mask', ok: true, alphaF32Base64: b64(cut.alpha), foregroundRgbBase64: b64(cut.foreground), measurements: { route: 'supplied-mask', featherPx: args.maskFeather ?? 0 } };
      }
      return input.getChild().request({ width: source.width, height: source.height, rgbaBase64: b64(rgba), maskBase64: mask.mask ? b64(mask.mask) : null, options: { bgHint: 'auto' } });
    };
    // The polarity test on the final matte: a flood or a mask that kept the backdrop is not a product.
    const matteSanity = (response: Awaited<ReturnType<typeof cutoutRequest>>) => (response.ok ? judgeMatte(float32(response.alphaF32Base64, pixels, 'alphaF32Base64'), source) : null);
    const separate = async ({ coarse: chosen, confidence }: JudgedCut, publish: boolean) => {
      let coarse = chosen;
      let cut = await time('cutout', () => cutoutRequest(coarse));
      const sanity = matteSanity(cut);
      if (sanity && (sanity.coverage > 0.85 || sanity.borderContact > 0.2) && coarse.route !== 'alpha-input' && coarse.route !== 'mask-dir' && !coarse.local) {
        const local = retainProductSource(raster, 'frame-or-background-subject: source retained without cropping');
        coarse = { route: 'source-retained', local, mask: local.alpha, status: 'uncertain', reason: local.evidence.reasons[0]!, notes: [...coarse.notes, 'unsafe crop retained at full frame'] };
        cut = await cutoutRequest(coarse);
      }
      // Supplied masks and alpha inputs are the owner's; every derived matte must pass the polarity test.
      const finalSanity = coarse.route === 'alpha-input' || coarse.route === 'mask-dir' ? null : sanity;
      const status: 'ok' | 'uncertain' = coarse.status === 'uncertain' || finalSanity?.sane === false ? 'uncertain' : 'ok';
      const reason = coarse.status === 'uncertain' ? coarse.reason : finalSanity?.sane === false ? 'final matte: ' + String(finalSanity.reason) : null;
      segmentation = { route: coarse.route === 'mask-cache' && coarse.cachedRoute ? A_ROUTE[coarse.cachedRoute] : A_ROUTE[coarse.route], method: coarse.route, status, reason, notes: coarse.notes, ...(coarse.candidate === undefined ? {} : { candidate: coarse.candidate }), ...(coarse.samScore === undefined ? {} : { samScore: coarse.samScore }), ...(cut.measurements && typeof cut.measurements === 'object' ? { cutout: cut.measurements as Record<string, unknown> } : {}), ...(confidence ? { confidence } : {}) };
      if (!cut.ok) throw new Error('cutout failed: ' + String(cut.error));
      const alpha = float32(cut.alphaF32Base64, pixels, 'alphaF32Base64');
      if (publish) await publishMatte(alpha);
      segmentation = { ...segmentation, mattePath, ...(coarse.local ? { evidence: { ...coarse.local.evidence } } : {}) };
      const foregroundRgb = fromB64(cut.foregroundRgbBase64, 'foregroundRgbBase64');
      if (foregroundRgb.byteLength !== pixels * 3) throw new Error('foregroundRgbBase64 has the wrong length');
      const foreground = new Uint8Array(pixels * 4);
      for (let i = 0; i < pixels; i++) { foreground[i * 4] = foregroundRgb[i * 3]!; foreground[i * 4 + 1] = foregroundRgb[i * 3 + 1]!; foreground[i * 4 + 2] = foregroundRgb[i * 3 + 2]!; foreground[i * 4 + 3] = 255; }
      if (publish) await publishForeground(foreground);
      segmentation = { ...segmentation, foregroundPath };
      // Lane A plans the layout from the sub-pixel 0.5 crossing (alphaExtent), not the integer bbox.
      const bbox = alphaExtent(alpha, source);
      if (!bbox) throw new Error('empty-matte: the cutout found no product pixels (alpha >= 0.5)');

      // Source-grid subject evidence for the checker; an alpha input's frame is not a photograph's edge.
      const subject = measureSourceSubject(alpha, source, 1, { status, reason }, rgba);
      const subjectBase: SourceSubjectEvidence = { ...subject, ...(coarse.route === 'alpha-input' ? { borderContact: null } : {}), ...(coarse.local ? { separation: coarse.local.evidence } : {}) };
      const separated = { source: sourceSize, rgba, foreground, alpha, bbox, subject: subjectBase, segmentation };
      if (checkpoint && !usedBrowserDecoder && cut.id === 'local' && pixels <= MAX_CHECKPOINT_PIXELS) {
        await time('separationCacheWrite', () => checkpoint.write(digest, separated));
      }
      return separated;
    };
    const separated = await separate(judged ?? { coarse, confidence: null }, true);
    const made = await render(separated);
    // A cutout that broke the product, or kept a shadow with a hard edge, gets one more try from the cutter that stops at edges.
    // When that cutter had replaced a whole photo on white, the whole photo is the answer again.
    const damaged = made.work.hold?.damage.length ? separated.segmentation.method : null;
    const again = damaged === 'plain-background' ? cuts?.other() : damaged === 'edge-bounded-backdrop' ? { coarse, confidence: null } : null;
    if (again) {
      const second = await separate(again, false), retry = await render(second);
      if (!retry.work.hold) {
        await publishMatte(second.alpha);
        await publishForeground(second.foreground);
        return await publishPictures(retry);
      }
      segmentation = separated.segmentation;
    }
    return await publishPictures(made);
  } catch (error) {
    return { image: { stem, source: sourceRecord(), segmentation, outputs: [], error: error instanceof Error ? error.message : String(error), timingsMs: timings }, outputs: [] };
  }
}

interface RenderInput extends ProcessInput {
  readonly profile: MarketplaceProfile;
  /** This tool made the cutout, so the damage check applies: a supplied mask may leave parts out on purpose. */
  readonly cutOut: boolean;
  readonly sourceSha256: string;
  readonly sourceRgba: Uint8Array;
  readonly sourceSize: { readonly width: number; readonly height: number };
  readonly foreground: Uint8Array;
  readonly alpha: Float32Array;
  readonly bbox: NonNullable<ReturnType<typeof alphaExtent>>;
  /** Source-grid evidence; `enlargement` is set per profile from the layout scale. */
  readonly subject: SourceSubjectEvidence;
  readonly timings: Record<string, number>;
}

async function renderProfile(input: RenderInput): Promise<OutputWork> {
  const { profile, timings } = input;
  const step = (name: string, t0: number) => { timings[profile.id + '.' + name] = Math.round((performance.now() - t0) * 10) / 10; };
  let t0 = performance.now();
  // Per-image canvas between the profile's minimum and export size, so a small source is not
  // enlarged beyond the profile's enlargement limit where the minimum allows (reported per output).
  const choice = chooseExportCanvas(input.bbox, profile);
  const nativeFrame = (source: { width: number; height: number; data: Uint8Array }, frameWidth: number, frameHeight: number, margin?: number) => {
    const canvas = { width: frameWidth, height: frameHeight };
    const boundProfile = margin === undefined ? profile : { ...profile, fill: { ...profile.fill, layoutTarget: 1 - 2 * margin } };
    const planned = planLayout(input.bbox, input.sourceSize, boundProfile, { mode: input.layoutMode, canvas });
    const transform = upscaleAllowed(input.args) ? planned : nativeTransform(planned);
    const composite = resampleComposite({ foreground: { width: input.sourceSize.width, height: input.sourceSize.height, data: input.foreground }, alpha: input.alpha, transform });
    const resampledSource = resampleSourceOpaque(source, transform);
    return { transform, composite, resampledSource };
  };
  const original = { width: input.sourceSize.width, height: input.sourceSize.height, data: input.sourceRgba };
  const margin = (1 - profile.fill.layoutTarget) / 2;
  const renderedProgram = input.deps.frameProgram ? await input.deps.frameProgram({
    source: original,
    sourceSha256: input.sourceSha256,
    subject: Uint8Array.from(input.alpha, value => Math.round(value * 255)),
    width: choice.canvas.width,
    height: choice.canvas.height,
    margin,
    background: [255, 255, 255],
    shadow: input.preset.id === 'none' ? 'remove' : 'add',
    toneSync: 'preserve',
    render(source, frame) {
      const evidence = nativeFrame(source, frame.width, frame.height, frame.margin ?? margin);
      return { raster: { ...evidence.composite.size, data: evidence.composite.rgba }, evidence };
    },
  }) : null;
  const framed = renderedProgram
    ? { ...renderedProgram.evidence, composite: { ...renderedProgram.evidence.composite, rgba: renderedProgram.raster.data } }
    : nativeFrame(original, choice.canvas.width, choice.canvas.height);
  const { transform, composite, resampledSource } = framed;
  const canvas = composite.size;
  step('layout', t0);

  let pixels = composite.rgba;
  let footprint: Uint8Array | null = null;
  const shadowArgs = resolveShadowArgs(input.preset, canvas);
  if (shadowArgs) {
    t0 = performance.now();
    const response = await input.getChild().request({ op: 'shadow', width: canvas.width, height: canvas.height, rgbaBase64: b64(pixels), alphaF32Base64: b64(composite.alpha), args: shadowArgs });
    if (!response.ok) throw new Error('shadow ' + input.preset.id + ' failed on ' + profile.id + ': ' + String(response.error));
    pixels = new Uint8Array(fromB64(response.rgbaBase64, 'rgbaBase64'));
    if (pixels.byteLength !== canvas.width * canvas.height * 4) throw new Error('shadow rgbaBase64 has the wrong length');
    footprint = shadowFootprintFromDarkening(float32(response.darkeningF32Base64, canvas.width * canvas.height, 'darkeningF32Base64'));
    step('shadow', t0);
  }

  t0 = performance.now();
  const exported = encodeOutput(pixels, canvas.width, canvas.height, profile.exportFormat.kind, profile.exportFormat.quality);
  // Constraint 3: the bytes that are written are decoded and checked, never only the in-memory canvas.
  const checked = redecode(exported);
  // A direct run is judged on the finished picture: JPEG rounding is not a change to the product, and it failed nearly
  // every photo of a real set on the drift rule. The written file is decoded and must match that picture.
  const judgePixels = !input.deps.nested || Boolean(input.args.maskDir);
  if (judgePixels) assertEncodedFaithfully(pixels, checked.rgba, checked.width);
  // Judged as it would be written without a shadow: a drawn shadow lies over scraps beside the product and leaves them out of the check.
  const cutOutAlone = () => footprint ? redecode(encodeOutput(composite.rgba, canvas.width, canvas.height, profile.exportFormat.kind, profile.exportFormat.quality)) : checked;
  const damage = input.cutOut && !input.deps.nested ? findPhotoDamage({ source: { ...input.sourceSize, rgba: input.sourceRgba }, result: cutOutAlone(), transform, cutOut: true }) : [];
  const relativePath = join(damage.length ? 'held' : 'images', profile.id, input.stem + (exported.format === 'png' ? '.png' : '.jpg'));
  await input.publish(relativePath, exported.bytes);
  step('export', t0);

  t0 = performance.now();
  const result = checkMarketplaceImage({ output: { width: checked.width, height: checked.height, data: judgePixels ? pixels : checked.rgba }, alpha: composite.alpha, resampledSource, shadowFootprint: footprint, shadowPresetId: input.preset.id, profiles: [profile], layoutMode: input.layoutMode, subject: { ...input.subject, enlargement: transform.scale } });
  step('check', t0);
  const verdict = result.verdicts[0]!;
  const metrics: MarketplaceImageMetrics = result.metrics;
  const canvasChoice = { width: canvas.width, height: canvas.height, reason: choice.reason, fullScale: choice.fullScale, scale: transform.scale };
  const output: MarketplaceReportOutput = { profileId: profile.id, path: relativePath, format: exported.format, presetHash: input.presetHash, canvasChoice, metrics, verdict };
  const thumb = thumbnail({ width: checked.width, height: checked.height, rgba: checked.rgba }, CELL_IMAGE_BOX);
  let haloInset: SheetRaster | null = null; let driftInset: SheetRaster | null = null;
  if (verdict.overall === 'fail') {
    const out = checked.rgba; const alpha = composite.alpha; const source = resampledSource;
    // Visual aids only: background darkness (×8) outside the matte, and core colour change (×32) inside it.
    haloInset = heatInset(checked.width, checked.height, i => (alpha[i]! < 0.5 && !(footprint?.[i]) ? (255 - Math.min(out[i * 4]!, out[i * 4 + 1]!, out[i * 4 + 2]!)) * 8 / 255 : 0));
    driftInset = heatInset(checked.width, checked.height, i => (alpha[i] === 1 ? Math.max(Math.abs(out[i * 4]! - source[i * 4]!), Math.abs(out[i * 4 + 1]! - source[i * 4 + 1]!), Math.abs(out[i * 4 + 2]! - source[i * 4 + 2]!)) * 32 / 255 : 0));
  }
  // The layout hash covers the layout policy every image shares (mode, fill and the canvas rule), not
  // the per-image canvas the rule chose; the chosen canvas is reported in `canvasChoice`.
  const canvasPolicy = { full: profile.exportCanvas, adaptive: profile.adaptiveCanvas && !profile.size.exact, minLongest: profile.size.minLongest, maxEnlargement: profile.subject.enlargementWarn };
  return { output, damage, thumb, haloInset, driftInset, layoutHash: sha256Hex(JSON.stringify({ mode: input.layoutMode, fill: profile.fill.layoutTarget, canvasPolicy })) };
}
