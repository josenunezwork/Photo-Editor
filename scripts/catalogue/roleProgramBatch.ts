import { closeSync, constants, openSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import {
  createFallbackCataloguePorts, InMemoryLayerRenderCache, prepareRoleProgramCatalogue,
  renderRoleProgramCataloguePhoto, summarizeRoleProgramCatalogue, type CataloguePhotoInput,
  type RoleProgramCatalogueContext, type RunRoleProgramCatalogueResult,
} from '@/lib/automation/generalImage/catalogueLayerRunner';
import { pixelRectToNormRect } from '@/lib/automation/generalImage/criticCoverageKernel';
import type { Doubt, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { CataloguePhotoRunResult, LayerProgramCataloguePorts, RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { detectOverlayText } from '@/lib/marketplace/brandMarks';
import { decodeSource, decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { encodePngBytes } from '../engine-eval/imageIo';
import { batchDigest, batchInput, batchJson, batchOutputRoot, batchRead, batchWrite, refuseHeldOutPath, withBatchJournal } from './batchJournal';
import { PersistentPhotoWorker } from './batchSupervisor';
import { writeBatchTriage } from './batchTriage';
import { hash } from './identity';
import { resolveRoleProgramInput } from './roleProgramCatalogue';

type PhotoEvidence = Pick<CataloguePhotoRunResult, 'photoId' | 'sourceSha256' | 'outputSha256' | 'measurement' | 'program' | 'verdict' | 'outlier' | 'degradations' | 'tokensUsed' | 'providerCalls'>;
type Receipt = { evidence: PhotoEvidence; output: string } | { context: string };

export interface RoleBatchResult extends RunRoleProgramCatalogueResult {
  readonly writtenFiles: readonly string[];
  readonly failedInputs: readonly { photo: string; reason: string }[];
}

interface Source { path: string; name: string; digest: string | null }
export interface RoleBatchWork {
  source: Source;
  template: RoleProgram;
  context: RoleProgramCatalogueContext;
}

function roleDecoder() {
  let decoder: Promise<BrowserColorDecoder> | undefined;
  return {
    async read(source: Source): Promise<CataloguePhotoInput> {
      const bytes = await batchRead(source.path);
      if (bytes.length > 128 * 1024 ** 2) throw new Error('Source exceeds 128 MiB');
      if (hash(bytes) !== source.digest) throw new Error('Source changed during catalogue processing');
      const decoded = await decodeSourceSrgb(bytes, () => decoder ??= startBrowserColorDecoder());
      if (!decoded.ok) throw new Error(decoded.reason);
      const { width, height, rgba } = decoded.source;
      return { photoId: source.name, sourceSha256: source.digest, source: { width, height, data: rgba } };
    },
    async close() { await (await decoder?.catch(() => undefined))?.close(); },
  };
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
    async request(work: RoleBatchWork) {
      const checkOverlay = checksResidualOverlays(work.template);
      let beforePlacement = null as Raster | null;
      const observedPorts: LayerProgramCataloguePorts = checkOverlay ? {
        ...ports,
        render: (program, atlas, cache, target, observe) => ports.render(program, atlas, cache, target, placement => {
          beforePlacement = placement.beforeMarkPlacement;
          observe?.(placement);
        }),
      } : ports;
      const rendered = await renderRoleProgramCataloguePhoto(work, work.context, await decoder.read(work.source), observedPorts, cache);
      const { raster, ...evidence } = rendered;
      const overlay = checkOverlay ? residualOverlayDoubt(beforePlacement ?? raster) : null;
      const verdict = overlay
        ? { state: 'partial' as const, doubts: [...evidence.verdict.doubts, overlay] }
        : evidence.verdict;
      const png = encodePngBytes(raster);
      return { evidence: { ...evidence, verdict }, png };
    },
    close: decoder.close,
  };
}

export async function runRoleProgramBatch(input: {
  program: unknown; assets: string; destination: string; names: readonly string[];
  dryRun: boolean; resume: boolean; log: (message: string) => void;
}): Promise<RoleBatchResult | null> {
  const template = resolveRoleProgramInput(input.program);
  const root = await batchInput(input.assets);
  const out = await batchOutputRoot(input.destination, root);
  const supported = (name: string) => ['.jpeg', '.jpg', '.png', '.webp'].includes(extname(name).toLowerCase());
  const names = input.names.length ? input.names : (await readdir(root, { withFileTypes: true })).flatMap(entry => {
    refuseHeldOutPath(entry.name);
    return entry.isFile() && supported(entry.name) ? [entry.name] : [];
  }).sort();
  if (!names.length || names.some(name => basename(refuseHeldOutPath(name)) !== name || !supported(name))) throw new Error('Provide a nonempty set of photo filenames from the input directory');
  const outputs = names.map(name => name.replace(/\.[^.]+$/u, '') + '-result.png');
  if (new Set(outputs.map(name => name.toLowerCase())).size !== names.length) throw new Error('Catalogue output names would collide');
  const paths = names.map(name => join(root, name));
  for (const path of paths) if (!(await lstat(path)).isFile() || await batchInput(path) !== path) throw new Error('Catalogue input must be a regular photo file.');
  if (input.dryRun) {
    input.log(JSON.stringify({ type: 'dry-run', photos: names, providerCalls: 0, spendMicros: 0 }));
    return null;
  }

  return withBatchJournal<Receipt, RoleBatchResult>(out, { stage: 'role-program-v1', input: root }, input.resume, async journal => {
    const sources: Source[] = [];
    for (const [index, path] of paths.entries()) sources.push({ path, name: names[index]!, digest: await batchRead(path).then(hash, () => null) });
    const needsSet = sources.length >= 3 && (template.policies.logos === 'remove' || template.policies.logos === 'replace' || template.policies.toneSync === 'set-median');
    const contextConfig = batchDigest({ template, sources: needsSet ? sources : [] });
    const contextReceipt = await journal.run('@set', contextConfig, contextConfig, 'set-plan', async () => {
      const decode = roleDecoder();
      const photos = async function* () {
        for (const source of sources) {
          // The render pass records the source's own refusal in the journal.
          const photo = await decode.read(source).catch(() => null);
          if (photo) yield photo;
        }
      };
      try {
        const context = await prepareRoleProgramCatalogue({ template }, createFallbackCataloguePorts('browser-only'), sources.length, photos);
        const encoded = serialize(context);
        const path = '.role-set.bin';
        await batchWrite(out, path, encoded);
        return { result: { context: path }, outputs: [{ path, sha256: hash(encoded) }], status: 'completed', reason: null };
      } finally {
        await decode.close();
      }
    });
    if (!contextReceipt.result || !('context' in contextReceipt.result)) throw new Error(contextReceipt.reason ?? 'Cannot prepare catalogue set');
    const contextBytes = await batchRead(join(out, contextReceipt.result.context));
    const context = deserialize(contextBytes) as RoleProgramCatalogueContext;
    // Older receipts did not check for text across the rendered frame.
    const config = batchDigest({
      context: hash(contextBytes), template,
      ...(checksResidualOverlays(template) ? { residualOverlayCheck: 1 } : {}),
    });
    const worker = new PersistentPhotoWorker<RoleBatchWork, Awaited<ReturnType<ReturnType<typeof roleBatchWorker>['request']>>>('role');
    const photos: PhotoEvidence[] = [];
    const failedInputs: { photo: string; reason: string }[] = [];
    try {
      for (const [index, source] of sources.entries()) {
        const output = outputs[index]!;
        const receipt = await journal.run(source.name, source.digest, config, 'role-render', async () => {
          const { evidence, png } = await worker.request({ source, template, context });
          await batchWrite(out, output, png);
          return { result: { evidence, output }, outputs: [{ path: output, sha256: hash(png) }], status: evidence.verdict.state === 'clean' ? 'completed' : 'abstained',
            reason: evidence.verdict.doubts.map(doubt => doubt.note).join('; ') || null };
        });
        if (receipt.result && 'evidence' in receipt.result) photos.push(receipt.result.evidence);
        else failedInputs.push({ photo: source.name, reason: receipt.reason ?? 'No candidate' });
      }
    } finally { await worker.close(); }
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
    return { ...result, photos: rendered, failedInputs, writtenFiles: [...writtenFiles, join(out, 'set-summary.json')] };
  });
}
