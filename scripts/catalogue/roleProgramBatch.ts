import { closeSync, constants, openSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import {
  createFallbackCataloguePorts, InMemoryLayerRenderCache,
  renderRoleProgramCataloguePhoto, summarizeRoleProgramCatalogue, type CataloguePhotoInput,
  type RoleProgramCatalogueContext, type RunRoleProgramCatalogueResult,
} from '@/lib/automation/generalImage/catalogueLayerRunner';
import { measureSourceExposureLog2, summarizeCatalogueSet } from '@/lib/automation/generalImage/catalogueSetSummary';
import { pixelRectToNormRect } from '@/lib/automation/generalImage/criticCoverageKernel';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/generalImageLimits';
import type { Doubt, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { createBrandMarkLearner, downscaleForBrandMarkLearning, type BrandMarkRaster, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { releaseGeneralImagePixelStringCache } from '@/lib/automation/generalImage/pixelStringCache';
import { digestRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import type { CataloguePhotoRunResult, CatalogueSetSummary, LayerProgramCataloguePorts, RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { detectOverlayText } from '@/lib/marketplace/brandMarks';
import { decodeSource, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import {
  batchDigest, batchInput, batchJson, batchOutputRoot, batchRead, batchWrite, missing, refuseHeldOutPath, withBatchJournal,
  type BatchRow,
} from './batchJournal';
import { firstLine, PersistentPhotoWorker, WorkerLosses, WorkerLostError } from './batchSupervisor';
import { emptyTally, tallyAlreadyDone, tallyFailed, tallyFinished, tallyText, type BatchTally } from './batchTally';
import { writeBatchTriage } from './batchTriage';
import { firstSameFile } from './folderPhotoFiles';
import { hash } from './identity';
import {
  decodedSourceCacheForkEnv, decodeSourceSrgbCached, joinDecodedSourceCache,
  type DecodedSourceCache,
} from './localMethod';
import { runOrderedMethodBatch } from './methodBatch';
import { encodeRoleProgramPng, resolveRoleProgramInput, roleBatchWorkerCount } from './roleProgramCatalogue';
import { CatalogueUsageError } from './spec';
import { environmentError, json, message } from './storage';

const ROLE_HEADER_PROBE_BYTES = 512 * 1024;
const CATALOGUE_WORKING_ATLAS_EDGE = 1024;
const HASH_IO_CONCURRENCY = 16;
const ROLE_SETTINGS_FILE = 'batch-settings.json';

type PhotoEvidence = Pick<CataloguePhotoRunResult, 'photoId' | 'sourceSha256' | 'outputSha256' | 'measurement' | 'program' | 'verdict' | 'outlier' | 'degradations' | 'tokensUsed' | 'providerCalls'>;
type Receipt = { evidence: PhotoEvidence; output: string } | { context: string };

export interface RoleBatchResult extends RunRoleProgramCatalogueResult {
  readonly writtenFiles: readonly string[];
  readonly failedInputs: readonly { photo: string; reason: string }[];
  readonly tally?: BatchTally;
}

interface Source { path: string; name: string; digest: string | null }
export type RoleBatchWork =
  | {
      readonly kind?: 'render';
      readonly source: Source;
      readonly template: RoleProgram;
      readonly context: RoleProgramCatalogueContext;
      readonly decodedCacheDir?: string;
    }
  | {
      readonly kind: 'prepare';
      readonly source: Source;
      readonly learnBrandMarks: boolean;
      readonly needToneExposure: boolean;
      readonly decodedCacheDir?: string;
    };

type RoleBatchRenderReply = { readonly evidence: PhotoEvidence; readonly png: Uint8Array };
type RoleBatchPrepareReply = {
  readonly kind: 'prepared';
  readonly ok: boolean;
  readonly markRaster?: BrandMarkRaster;
  readonly exposureLog2?: number | null;
};
type RoleBatchReply = RoleBatchRenderReply | RoleBatchPrepareReply;

function roleDecoder() {
  let decoder: Promise<BrowserColorDecoder> | undefined;
  const caches = new Map<string, DecodedSourceCache | null>();
  const getCache = (dir?: string): DecodedSourceCache | null | undefined => {
    if (!dir) return undefined;
    if (!caches.has(dir)) caches.set(dir, joinDecodedSourceCache(dir));
    return caches.get(dir) ?? null;
  };
  return {
    async read(source: Source, cacheUse: 'share' | 'consume' = 'consume', decodedCacheDir?: string): Promise<CataloguePhotoInput> {
      const bytes = await batchRead(source.path);
      if (bytes.length > 128 * 1024 ** 2) throw new Error('Source exceeds 128 MiB');
      if (hash(bytes) !== source.digest) throw new Error('Source changed during catalogue processing');
      const cache = getCache(decodedCacheDir);
      const decoded = await decodeSourceSrgbCached(
        bytes,
        () => decoder ??= startBrowserColorDecoder(),
        cacheUse,
        cache,
      );
      if (!decoded.ok) throw new Error(decoded.reason);
      const { width, height, rgba } = decoded.source;
      return { photoId: source.name, sourceSha256: source.digest, source: { width, height, data: rgba } };
    },
    async close() {
      await (await decoder?.catch(() => undefined))?.close();
      releaseGeneralImagePixelStringCache();
    },
  };
}

function summarizeBatchPreExposures(templateDigest: string, preExposures: readonly number[]): CatalogueSetSummary | undefined {
  if (preExposures.length < 3) return undefined;
  return summarizeCatalogueSet({
    templateDigest,
    photos: preExposures.map((exposureLog2, index) => ({
      measurement: {
        photoId: `pre-${index}`,
        sourceSha256: '0'.repeat(64),
        width: 1,
        height: 1,
        outputWidth: 1,
        outputHeight: 1,
        subjectFound: true,
        subjectReliable: true,
        touchesBorder: false,
        personDetected: false,
        fill: null,
        center: null,
        margins: null,
        backgroundRgb: [255, 255, 255],
        backgroundResidualRms: 0,
        exposureLog2,
        whiteBalanceLog2: null,
        enlargementScale: null,
        outsideMatteMaxDelta: 0,
        cornerMarkResidual: 0,
        cornerMarksDetected: 0,
      },
      verdict: { state: 'clean', doubts: [] },
    })),
  });
}

function checksResidualOverlays(template: RoleProgram): boolean {
  return template.policies.logos === 'remove' || template.policies.logos === 'replace';
}

function residualOverlayDoubt({ width, height, data }: Raster): Doubt | null {
  const finding = detectOverlayText({ width, height, rgba: data });
  if (finding?.confidence !== 'high') return null;
  // An in-bounds colored line alone can be printed product text. Point at the first high-confidence box.
  const box = finding.boxes[finding.kinds[0] === 'in-bounds-coloured-text' ? 1 : 0];
  return {
    layerId: 'remove-overlay-text',
    primitive: 'edit-effect',
    about: 'what',
    box: box ? pixelRectToNormRect(box, width, height) : null,
    from: 'measured',
    gating: true,
    note: 'Overlay text or a watermark is still visible after rendering.',
  };
}

export function roleBatchWorker() {
  const decoder = roleDecoder();
  const ports = createFallbackCataloguePorts('browser-only');
  const cache = new InMemoryLayerRenderCache(4);
  return {
    async request(work: RoleBatchWork): Promise<RoleBatchReply> {
      if (work.kind === 'prepare') {
        const photo = await decoder.read(work.source, 'share', work.decodedCacheDir).catch(() => null);
        if (!photo) return { kind: 'prepared', ok: false };
        const markRaster = work.learnBrandMarks
          ? downscaleForBrandMarkLearning({
              width: photo.source.width,
              height: photo.source.height,
              rgba: photo.source.data,
            })
          : undefined;
        let exposureLog2: number | null | undefined;
        if (work.needToneExposure) {
          const workingEdge = photo.source.width * photo.source.height > GENERAL_IMAGE_LIMITS.maxPixels
            ? { workingEdge: CATALOGUE_WORKING_ATLAS_EDGE }
            : {};
          const atlas = await ports.buildAtlas(photo.source, photo.sourceSha256!, workingEdge);
          exposureLog2 = measureSourceExposureLog2(photo.source, atlas.getMask({ part: 'subject' }, 'working'));
        }
        return {
          kind: 'prepared',
          ok: true,
          ...(markRaster ? { markRaster } : {}),
          ...(work.needToneExposure ? { exposureLog2: exposureLog2 ?? null } : {}),
        };
      }
      const checkOverlay = checksResidualOverlays(work.template);
      let beforePlacement = null as Raster | null;
      const observedPorts: LayerProgramCataloguePorts = checkOverlay ? {
        ...ports,
        render: (program, atlas, cache, target, observe) => ports.render(program, atlas, cache, target, placement => {
          beforePlacement = placement.beforeMarkPlacement;
          observe?.(placement);
        }),
      } : ports;
      const rendered = await renderRoleProgramCataloguePhoto(
        work,
        work.context,
        await decoder.read(work.source, 'consume', work.decodedCacheDir),
        observedPorts,
        cache,
      );
      const { raster, ...evidence } = rendered;
      const overlay = checkOverlay ? residualOverlayDoubt(beforePlacement ?? raster) : null;
      const verdict = overlay
        ? { state: 'partial' as const, doubts: [...evidence.verdict.doubts, overlay] }
        : evidence.verdict;
      const png = encodeRoleProgramPng(raster);
      return { evidence: { ...evidence, verdict }, png };
    },
    close: decoder.close,
  };
}

export async function runRoleProgramBatch(input: {
  program: unknown; assets: string; destination: string; names: readonly string[];
  dryRun: boolean; resume: boolean; log: (message: string) => void;
  /** Render every photo again, whatever the folder already holds. */
  fresh?: boolean;
  /** Without `resume`, continue a folder that this same program made and refuse one made with another. */
  continueSame?: boolean;
  concurrency?: number; jobs?: number;
}): Promise<RoleBatchResult | null> {
  const template = resolveRoleProgramInput(input.program);
  const requestedConcurrency = input.concurrency ?? input.jobs;
  if (requestedConcurrency !== undefined) roleBatchWorkerCount(requestedConcurrency, 1);
  const root = await batchInput(input.assets);
  const out = await batchOutputRoot(input.destination, root);
  const supported = (name: string) => ['.jpeg', '.jpg', '.png', '.webp'].includes(extname(name).toLowerCase());
  const names = input.names.length ? input.names : (await readdir(root, { withFileTypes: true })).flatMap(entry => {
    refuseHeldOutPath(entry.name);
    return entry.isFile() && supported(entry.name) ? [entry.name] : [];
  }).sort();
  if (!names.length || names.some(name => basename(refuseHeldOutPath(name)) !== name || !supported(name))) throw new Error('Provide a nonempty set of photo filenames from the input directory');
  const outputs = names.map(name => name.replace(/\.[^.]+$/u, '') + '-result.png');
  const same = firstSameFile(outputs);
  if (same) throw new Error(`Catalogue output names would collide: ${names[same[0]]!} and ${names[same[1]]!}`);
  const paths = names.map(name => join(root, name));
  for (const path of paths) if (!(await lstat(path)).isFile() || await batchInput(path) !== path) throw new Error('Catalogue input must be a regular photo file.');
  if (input.dryRun) {
    input.log(JSON.stringify({ type: 'dry-run', photos: names, providerCalls: 0, spendMicros: 0 }));
    return null;
  }

  return withBatchJournal<Receipt, RoleBatchResult>(out, { stage: 'role-program-v1', input: root }, input.resume || !!input.fresh || !!input.continueSame, async journal => {
    const settings = json({ settingsSha256: batchDigest(template) });
    const savedSettings = await batchRead(join(out, ROLE_SETTINGS_FILE)).catch(error => { if (!missing(error)) throw error; });
    if (savedSettings?.toString() !== settings) {
      if (!input.resume && !input.fresh && !journal.rows().next().done) {
        if (!savedSettings) {
          throw new CatalogueUsageError('--out was made before runs recorded their program; add --resume once to keep its finished photos, '
            + 'or --fresh to render every photo again');
        }
        throw new CatalogueUsageError('--out holds a run of a different program; use --resume to continue it with this one, '
          + '--fresh to render every photo again, or a new directory');
      }
      await batchWrite(out, ROLE_SETTINGS_FILE, settings);
    }
    const sources: Source[] = new Array<Source>(paths.length);
    let largestPixels = 0;
    let unknownPixels = false;
    const ioSlots = Array.from({ length: Math.min(HASH_IO_CONCURRENCY, paths.length) }, (_, slot) => slot);
    await runOrderedMethodBatch(
      paths,
      ioSlots,
      async (path, _slot, index) => {
        const bytes = await batchRead(path).catch(() => null);
        if (!bytes) return { source: { path, name: names[index]!, digest: null } as Source, pixels: null as number | null };
        const probed = parseImageMetadataDimensionsFromPrefix(
          bytes.subarray(0, Math.min(bytes.byteLength, ROLE_HEADER_PROBE_BYTES)),
          bytes.byteLength,
        );
        return {
          source: { path, name: names[index]!, digest: hash(bytes) } as Source,
          pixels: probed ? probed.width * probed.height : null,
        };
      },
      (entry, _path, index) => {
        sources[index] = entry.source;
        if (entry.pixels === null) unknownPixels = true;
        else if (entry.pixels > largestPixels) largestPixels = entry.pixels;
      },
    );

    const largestSourcePixels = unknownPixels || largestPixels === 0 ? undefined : largestPixels;
    const workerCount = roleBatchWorkerCount(requestedConcurrency, sources.length, { largestSourcePixels });
    const decodedCacheDir = Object.values(decodedSourceCacheForkEnv())[0];
    const shouldLearnMarks = sources.length >= 3 && (template.policies.logos === 'remove' || template.policies.logos === 'replace');
    const needsToneSync = sources.length >= 3 && template.policies.toneSync === 'set-median';
    const needsSet = shouldLearnMarks || needsToneSync;
    const contextConfig = batchDigest({ template, sources: needsSet ? sources : [] });

    // Stdout carries the result JSON, so progress about lost workers goes to stderr.
    const losses = new WorkerLosses(), tally = emptyTally();
    const workers = Array.from({ length: workerCount }, () => new PersistentPhotoWorker<RoleBatchWork, RoleBatchReply>('role', undefined, undefined, losses));
    const photoRetries = new Map<string, number>();
    /** Photos whose worker died on every try while the set was planned, with the reason; they are not sent again to render. */
    const setAside = new Map<string, string>();
    const send = async (worker: PersistentPhotoWorker<RoleBatchWork, RoleBatchReply>, work: RoleBatchWork) => {
      const before = worker.retryCount, { name } = work.source;
      try { return await worker.request(work, name); }
      finally {
        const used = worker.retryCount - before;
        if (used) photoRetries.set(name, (photoRetries.get(name) ?? 0) + used);
      }
    };
    const retriesOf = (name: string) => { const retries = photoRetries.get(name); return retries ? { retries } : {}; };
    const photos: PhotoEvidence[] = [];
    const failedInputs: { photo: string; reason: string }[] = [];
    let context: RoleProgramCatalogueContext;
    let config: string;
    try {
      const contextReceipt = await journal.run('@set', contextConfig, contextConfig, 'set-plan', async () => {
        const templateDigest = await digestRoleProgram(template);
        let markSet: BrandMarkSet | null = null;
        let preSetSummary: CatalogueSetSummary | undefined;
        if (needsSet) {
          const learner = shouldLearnMarks ? createBrandMarkLearner({ maxEdge: null }) : null;
          let learnedPhotos = 0;
          const preExposures: number[] = [];
          await runOrderedMethodBatch(
            sources,
            workers,
            async (source, worker): Promise<RoleBatchPrepareReply> => {
              if (!source.digest) return { kind: 'prepared', ok: false };
              const reply = await send(worker, {
                kind: 'prepare',
                source,
                learnBrandMarks: shouldLearnMarks,
                needToneExposure: needsToneSync,
                ...(decodedCacheDir ? { decodedCacheDir } : {}),
              }).catch((error: unknown): RoleBatchPrepareReply => {
                if (!(error instanceof WorkerLostError)) throw error;
                setAside.set(source.name, error.message);
                return { kind: 'prepared', ok: false };
              });
              if (!('kind' in reply) || reply.kind !== 'prepared') throw new Error('Unexpected role batch prepare reply');
              return reply;
            },
            prepared => {
              if (!prepared.ok) return;
              if (learner && prepared.markRaster) {
                learnedPhotos++;
                learner.add(prepared.markRaster);
              }
              if (needsToneSync && typeof prepared.exposureLog2 === 'number') {
                preExposures.push(prepared.exposureLog2);
              }
            },
          );
          if (learner && learnedPhotos >= 3) markSet = learner.finish();
          if (needsToneSync) preSetSummary = summarizeBatchPreExposures(templateDigest, preExposures);
        }
        const preparedContext: RoleProgramCatalogueContext = { templateDigest, markSet, preSetSummary };
        const encoded = serialize(preparedContext);
        const path = '.role-set.bin';
        await batchWrite(out, path, encoded);
        const outputs = [{ path, sha256: hash(encoded) }], result = { context: path };
        // A set planned without some photos (their marks and tone are missing) serves this run only. The next run plans
        // again; if the plan then differs, every photo is rendered with the new one.
        if (setAside.size) return { result, outputs, status: 'failed', reason: 'Planned without: ' + [...setAside.keys()].join(', ') };
        return { result, outputs, status: 'completed', reason: null };
      }, !input.fresh);
      if (!contextReceipt.result || !('context' in contextReceipt.result)) throw new Error(contextReceipt.reason ?? 'Cannot prepare catalogue set');
      const contextBytes = await batchRead(join(out, contextReceipt.result.context));
      context = deserialize(contextBytes) as RoleProgramCatalogueContext;
      // Older receipts did not check for text across the rendered frame.
      config = batchDigest({
        context: hash(contextBytes), template,
        ...(checksResidualOverlays(template) ? { residualOverlayCheck: 1 } : {}),
      });

      await runOrderedMethodBatch(
        sources,
        workers,
        async (source, worker, index): Promise<
          | { readonly kind: 'reused'; readonly receipt: BatchRow<Receipt> }
          | { readonly kind: 'rendered'; readonly row: BatchRow<Receipt> }
        > => {
          const retained = input.fresh ? undefined : await journal.reuse(source.name, source.digest, config);
          if (retained) return { kind: 'reused', receipt: retained };
          const output = outputs[index]!;
          const start = performance.now();
          try {
            const lost = setAside.get(source.name);
            if (lost) throw new Error(lost);
            const reply = await send(worker, {
              kind: 'render',
              source,
              template,
              context,
              ...(decodedCacheDir ? { decodedCacheDir } : {}),
            });
            if ('kind' in reply) throw new Error('Unexpected role batch render reply');
            const { evidence, png } = reply;
            await batchWrite(out, output, png);
            return {
              kind: 'rendered',
              row: {
                key: source.name,
                inputSha256: source.digest,
                configSha256: config,
                stage: 'role-render',
                outputs: [{ path: output, sha256: hash(png) }],
                status: evidence.verdict.state === 'clean' ? 'completed' : 'abstained',
                reason: evidence.verdict.doubts.map(doubt => doubt.note).join('; ') || null,
                result: { evidence, output },
                durationMs: performance.now() - start,
                ...retriesOf(source.name),
              },
            };
          } catch (error) {
            if (environmentError(error) || (error as Error | null)?.name === 'AbortError') throw error;
            return {
              kind: 'rendered',
              row: {
                key: source.name,
                inputSha256: source.digest,
                configSha256: config,
                stage: 'role-render',
                outputs: [],
                status: 'failed',
                reason: message(error),
                result: null,
                durationMs: performance.now() - start,
                ...retriesOf(source.name),
              },
            };
          }
        },
        async (outcome, source) => {
          const receipt = outcome.kind === 'reused'
            ? outcome.receipt
            : (await journal.append(outcome.row), outcome.row);
          if (receipt.result && 'evidence' in receipt.result) photos.push(receipt.result.evidence);
          else failedInputs.push({ photo: source.name, reason: receipt.reason ?? 'No candidate' });
          if (outcome.kind === 'reused') tallyAlreadyDone(tally, receipt.status === 'abstained');
          else if (receipt.status === 'failed') tallyFailed(tally, source.name, firstLine(receipt.reason ?? ''));
          else tallyFinished(tally, source.name, receipt.retries ?? 0, receipt.status === 'abstained');
        },
      );
    } finally {
      if (input.continueSame) console.error(tallyText(tally));
      await Promise.allSettled(workers.map(worker => worker.close()));
    }

    const result = summarizeRoleProgramCatalogue({ template }, context, photos);
    const { photos: _photos, ...summary } = result;
    await batchJson(out, 'set-summary.json', {
      templateDigest: summary.templateDigest, summary: summary.summary, outliers: summary.outliers,
      escalationPlan: summary.escalationPlan, failedInputs, tokensUsed: 0, providerCalls: 0, spendMicros: 0,
    });
    const byName = new Map(result.photos.map(photo => [photo.photoId, photo]));
    const failures = new Map(failedInputs.map(photo => [photo.photo, photo.reason]));
    const receipts = new Map([...journal.rows()].map(row => [row.key, row]));
    await writeBatchTriage(out, 'Role Program Catalogue', sources.map((source, index) => {
      const photo = byName.get(source.name);
      return {
        photo: source.name, before: source.digest ? source.path : undefined, after: photo ? join(out, outputs[index]!) : undefined,
        status: !photo ? 'failed' : photo.verdict.state === 'clean' ? 'completed' : 'review', stage: 'role-render',
        action: photo ? 'Rendered the role program' : 'No candidate',
        reasons: photo ? photo.verdict.doubts.map(doubt => doubt.note) : [failures.get(source.name) ?? 'No candidate'],
        severity: photo ? [photo.verdict.doubts.length, photo.measurement.backgroundResidualRms ?? 0] : [],
        durationMs: receipts.get(source.name)?.durationMs,
      };
    }));
    const rendered = result.photos.map(photo => {
      const output = receipts.get(photo.photoId)?.outputs[0];
      if (!output) throw new Error('Role program output has no hash binding');
      const file = join(out, output.path);
      return {
        ...photo,
        raster: {
          width: photo.measurement.outputWidth, height: photo.measurement.outputHeight,
          get data() {
            if (refuseHeldOutPath(realpathSync(file)) !== file) throw new Error('Unsafe role program output');
            const handle = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
            let bytes: Buffer;
            try { bytes = readFileSync(handle); }
            finally { closeSync(handle); }
            if (hash(bytes) !== output.sha256) throw new Error('Role program output changed after rendering');
            const decoded = decodeSource(bytes);
            if (!decoded.ok) throw new Error(decoded.reason);
            return decoded.source.rgba;
          },
        },
      };
    });
    const writtenFiles = result.photos.flatMap(photo => receipts.get(photo.photoId)?.outputs.map(output => join(out, output.path)) ?? []);
    return { ...result, photos: rendered, failedInputs, tally, writtenFiles: [...writtenFiles, join(out, 'set-summary.json')] };
  });
}
