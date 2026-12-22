import { cutout, measure } from './consistency';
import { renderHardwareTone } from './hardwareTone';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { MARKETPLACE_PROFILES, type MarketplaceReportImage, type MarketplaceReportOutput } from '@/lib/marketplace';
import { downsampleAreaSourceRgba } from '@/lib/automation/generalImage/areaEdit';
import { studioSweepCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import { prepare } from '../graphicsIntake/prepare';
import { decodeSource } from '../graphicsPack/decode';
import { runPack } from '../graphicsPack/pipeline';
import type { FitPlan } from '../graphicsPack/render';
import { parseBatchArgs } from '../marketplaceBatch/args';
import { decodeSourceSrgb, startBrowserColorDecoder } from '../marketplaceBatch/decode';
import { encodeOutput, redecode } from '../marketplaceBatch/exportImage';
import { runMarketplaceBatch } from '../marketplaceBatch/pipeline';
import { BOUNDS as ASSET_BOUNDS, NATIVE_LOGO_PIXEL_LIMIT } from '../studioAssets/contract';
import { alphaEvidence, cropBox } from '../studioAssets/images';
import { fileIdentity, readFile as readBoundAsset } from '../studioAssets/io';
import { runAssets } from '../studioAssets/main';
import { AssetHold } from '../studioAssets/pixels/contract';
import {
  startCatalogueEditorSession,
  verifyHeadlessEditorAvailable,
  type CatalogueEditorSession,
  type RenderedCandidatePayload,
  type RenderedSizePayload,
} from './editorSession';
import { cpuSeparationKey, hash } from './identity';
import type { SeparationCheckpoints } from './batchJournal';
import type { PresentationSpec } from './spec';
import { environmentError, json, message } from './storage';
import { applyToneChannelLutsInPlace, blendToneRegion, buildToneChannelLuts, countNewClipping, isHardwareAdjustment, toneRegionMasks, type ImageToneAdjustment } from './toneMatch';
import { renderFramedPresentationMark, renderPresentationMark, type ApprovedPresentationMark, type CheckedMarkClearance } from './presentationMarkProgram';
import { relativeMarkVariant, runPresentationFrame, type PresentationFrameContinuation, type PresentationMarkBinding } from './presentationFrameProgram';
import type { Rect, Size } from '@/lib/marketplace/types';

export interface StageContext {
  source: string;
  directory: string;
  spec: PresentationSpec;
  markFile: string | null;
  sourceSha256?: string | null;
  /** Digest of the in-memory source with corner vendor marks removed; the editor analyses and frames it under this key. */
  cleanedSourceSha256?: string | null;
  editorSession?: CatalogueEditorSession | null;
  toneAdjustment?: ImageToneAdjustment | null;
  skipIntermediateMasterPng?: boolean;
  editorRendered?: RenderedCandidatePayload | null;
  markBinding?: PresentationMarkBinding | null;
  markSize?: { width: number; height: number } | null;
  frameContinuation?: PresentationFrameContinuation | null;
  packedMarkMaster?: Size & { alpha: Float32Array };
  baseline?: number;
  baselineMarkBoxes?: Readonly<Record<string, Rect | null>>;
  cpuCheckpoint?: { storage: SeparationCheckpoints; implementation: string };
}

export interface SeparationResult {
  source: string;
  evidence: MarketplaceReportImage;
  output: MarketplaceReportOutput;
}

// Registrations are trusted repository code. A spec selects a name, never an import, program or provider.
export interface CatalogueStage<Input, Output> {
  name: string;
  localOnly: true;
  preflight(): Promise<void>;
  run(input: Input, context: StageContext): Promise<Output>;
}

export interface StageRegistry {
  separation: ReadonlyMap<string, CatalogueStage<string, SeparationResult>>;
  tone: ReadonlyMap<string, CatalogueStage<string, string>>;
}

export const builtinStages: StageRegistry = {
  separation: new Map([
    ['marketplace-cpu', {
      name: 'marketplace-cpu',
      localOnly: true,
      preflight: async () => undefined,
      run: async (source: string, context: StageContext): Promise<SeparationResult> => {
        const { spec, directory } = context;
        await mkdir(join(directory, 'input'));
        const ext = source.toLowerCase().endsWith('.jpg') || source.toLowerCase().endsWith('.jpeg') ? '.jpg' : '.png';
        await writeFile(join(directory, 'input', 'source' + ext), await readFile(source), { flag: 'wx' });
        const fill = 1 - 2 * spec.framing.margin;
        const side = Math.max(...spec.sizes.flatMap(size => [size.width, size.height]));
        const profile = {
          ...MARKETPLACE_PROFILES.shopify,
          id: 'catalogue',
          label: 'Shop presentation',
          sourceStatus: 'owner-supplied',
          exportCanvas: { width: side, height: side },
          adaptiveCanvas: false,
          size: { minLongest: null, recommendedLongest: null, exact: { width: side, height: side } },
          fill: { min: null, targetMin: Math.max(0, fill - 0.02), targetMax: Math.min(1, fill + 0.02), layoutTarget: fill },
        };
        const profileFile = join(directory, 'profile.json');
        await writeFile(profileFile, JSON.stringify(profile, null, 2) + '\n', { flag: 'wx' });
        const args = parseBatchArgs([
          '--in', join(directory, 'input'),
          '--out', join(directory, 'marketplace'),
          '--profile', profileFile,
          '--sam', 'none',
          '--format', 'png',
          '--concurrency', '1',
        ]);
        const { cpuCheckpoint, sourceSha256 } = context;
        const key = cpuCheckpoint && sourceSha256 ? (tonedSourceSha256: string) => cpuSeparationKey({
          implementation: cpuCheckpoint.implementation,
          sourceSha256,
          tonedSourceSha256,
          toneStage: spec.stages.tone,
          toneAdjustment: context.toneAdjustment ?? null,
          settings: { subjectPolicy: args.subjectPolicy ?? 'auto', holePolicy: args.holePolicy ?? 'background' },
        }) : null;
        const result = await runMarketplaceBatch(args, { nested: true, ...(cpuCheckpoint && key ? {
          separationCheckpoint: {
            read: digest => cpuCheckpoint.storage.read(key(digest)),
            write: (digest, value) => cpuCheckpoint.storage.write(key(digest), value),
          },
        } : {}), frameProgram: async input => {
          const result = await runPresentationFrame({ ...input, mark: context.markBinding });
          context.frameContinuation = result.continuation;
          if (context.markBinding?.relative) {
            const { size, alpha } = result.evidence.composite;
            context.packedMarkMaster = { ...size, alpha };
          }
          return result;
        } });
        const evidence = result.report.images[0];
        if (!evidence || evidence.error || !evidence.outputs[0]) {
          throw new StageFailure('marketplace', evidence?.error ?? 'no-output', { report: 'marketplace/report.json', image: evidence ?? null });
        }
        return { source: join(directory, 'marketplace', evidence.outputs[0].path), evidence, output: evidence.outputs[0] };
      },
    }],
    ['editor', {
      name: 'editor',
      localOnly: true,
      preflight: async () => {
        await verifyHeadlessEditorAvailable();
      },
      run: async (source: string, context: StageContext): Promise<SeparationResult> => {
        const { spec, directory } = context;
        const bytes = await readFile(source);
        const sourceSha256 = context.sourceSha256 ?? hash(bytes);
        const cacheKey = context.cleanedSourceSha256 ?? sourceSha256;
        const ownedSession = context.editorSession ? null : await startCatalogueEditorSession();
        const session = context.editorSession ?? ownedSession!;
        try {
          let rendered: RenderedCandidatePayload;
          try {
            rendered = await session.renderCandidate({
              bytes,
              fileName: basename(source),
              cacheKey,
              backgroundHex: spec.background,
              shadow: spec.shadow ?? 'keep',
              margin: spec.framing.margin,
              sizes: context.baselineMarkBoxes ? spec.sizes.map(size => ({ ...size, markBox: context.baselineMarkBoxes?.[size.name] })) : spec.sizes,
              ...(context.baseline !== undefined ? { baseline: context.baseline } : {}),
              toneAdjustment: context.toneAdjustment ?? null,
              markBinding: context.markBinding ?? null,
              // Crop approvals name the file a person approved, not the cleaned copy.
              approvedCropAnchor: spec.framing.approvedCropAnchors?.[sourceSha256],
              markSize: context.markSize ?? null,
            });
          } catch (error) {
            if (environmentError(error)) throw error;
            throw new StageFailure('marketplace', message(error), { source: basename(source) });
          }

          context.editorRendered = rendered;
          const first = rendered.sizes[0];
          if (!first) throw new StageFailure('marketplace', 'no-output', null);

          const segmentationRoute = rendered.cutoutMethod === 'alpha-input' ? 'alpha-input' : 'plain-background';
          const evidence: MarketplaceReportImage = {
            stem: basename(source).replace(/\.[^.]+$/u, ''),
            source: {
              path: basename(source),
              sha256: cacheKey,
              width: rendered.width,
              height: rendered.height,
              orientation: 1,
            },
            segmentation: {
              route: segmentationRoute,
              status: rendered.segmentationStatus,
              reason: rendered.segmentationReason,
            },
            outputs: rendered.sizes.map(s => s.marketplaceOutput),
            error: null,
            timingsMs: { ...rendered.timingsMs },
          };

          await writeFile(join(directory, 'editor-separation.json'), json({
            colorProfile: rendered.colorProfile,
            cutoutMethod: rendered.cutoutMethod,
            segmentationStatus: rendered.segmentationStatus,
            segmentationReason: rendered.segmentationReason,
            sourceBorderContact: rendered.sourceBorderContact,
            sourceCutoutCoverage: rendered.sourceCutoutCoverage,
            sourceCutoutNormBbox: rendered.sourceCutoutNormBbox,
            sourceEnvelope: rendered.sourceEnvelope,
            timingsMs: rendered.timingsMs,
          }), { flag: 'wx' });

          let masterPath = source;
          if (!context.skipIntermediateMasterPng) {
            masterPath = join(directory, 'editor-master.png');
            await writeFile(masterPath, encodeRgba8Png({ width: first.width, height: first.height, data: first.rgba }), { flag: 'wx' });
          }
          return { source: masterPath, evidence, output: first.marketplaceOutput };
        } finally {
          await ownedSession?.close();
        }
      },
    }],
  ]),
  tone: new Map([
    ['none', {
      name: 'none',
      localOnly: true,
      preflight: async () => undefined,
      run: async (source: string) => source,
    }],
    ['match', {
      name: 'match',
      localOnly: true,
      preflight: async () => {
        await verifyHeadlessEditorAvailable();
      },
      run: async (source: string, context: StageContext): Promise<string> => {
        const adj = context.toneAdjustment ?? null;
        await writeFile(join(context.directory, 'tone-match.json'), json({
          stage: 'match',
          adjustment: adj ?? { id: basename(source), exposureEv: 0, wbGains: [1, 1, 1], identity: true },
          delegatedToEditorForeground: context.spec.stages.separation === 'editor',
        }), { flag: 'wx' });

        if (!adj || (adj.identity && (!adj.backdrop || adj.backdrop.identity)) || context.spec.stages.separation === 'editor') {
          return source;
        }

        const rawBytes = await readFile(source);
        // Declared through `as` so the closure's assignment is not narrowed away to `null`.
        let browserDecoder = null as Awaited<ReturnType<typeof startBrowserColorDecoder>> | null;
        try {
          const decoded = await decodeSourceSrgb(rawBytes, async () => {
            browserDecoder ??= await startBrowserColorDecoder();
            return browserDecoder;
          });
          if (!decoded.ok) throw new StageFailure('tone', decoded.reason, null);
          const { source: image } = decoded;
          let pixels: Uint8Array;
          if (isHardwareAdjustment(adj)) {
            const matte = cutout(image);
            pixels = renderHardwareTone(image, matte, measure(image, matte), adj);
            if (countNewClipping(image.rgba, pixels)) throw new StageFailure('tone', 'Hardware tone introduced clipping', null);
          } else {
            pixels = image.rgba.slice();
          }
          if (!isHardwareAdjustment(adj) && adj.regional) {
            const scale = Math.min(1, 768 / Math.max(image.width, image.height));
            const width = Math.max(1, Math.round(scale * image.width)), height = Math.max(1, Math.round(scale * image.height));
            const photo = image.alphaInput ? null : studioSweepCutout({
              width, height, data: downsampleAreaSourceRgba(pixels, image.width, image.height, width, height),
            });
            const alpha = image.alphaInput ? Uint8Array.from({ length: image.width * image.height }, (_, i) => pixels[4 * i + 3]!)
              : photo ? upsampleAlpha8Bilinear(photo.alpha, width, height, image.width, image.height) : null;
            const masks = toneRegionMasks(image.width, image.height, photo?.sweep ?? null, adj, alpha);
            if (masks.subject) blendToneRegion(pixels, masks.subject, buildToneChannelLuts(adj));
            if (masks.backdrop && adj.backdrop) blendToneRegion(pixels, masks.backdrop, buildToneChannelLuts(adj.backdrop));
          } else if (!isHardwareAdjustment(adj)) {
            applyToneChannelLutsInPlace(pixels, buildToneChannelLuts(adj));
          }
          const tonedPath = join(context.directory, 'toned-source.png');
          await writeFile(tonedPath, encodeRgba8Png({ width: image.width, height: image.height, data: pixels }), { flag: 'wx' });
          return tonedPath;
        } finally {
          await browserDecoder?.close();
        }
      },
    }],
  ]),
};

export class StageFailure extends Error {
  constructor(readonly stage: string, readonly reason: string, readonly evidence: unknown) {
    super(reason);
  }
}

export class RelativeMarkHold extends StageFailure {}

export interface SizedOutput { size: string; source: string; evidence: unknown; fit?: FitPlan }

export async function sizeOutputs(source: string, context: StageContext): Promise<SizedOutput[]> {
  const input = join(context.directory, 'graphics-input');
  await mkdir(input);
  await writeFile(join(input, 'master.png'), await readFile(source), { flag: 'wx' });
  const outputs: SizedOutput[] = [];
  for (const size of context.spec.sizes) {
    const prepared = join(context.directory, 'graphics-prepare-' + size.name), packed = join(context.directory, 'graphics-pack-' + size.name);
    try {
      await prepare({ mode: 'folder', root: input, out: prepared, sizes: [`${size.name}=${size.width}x${size.height}`], approvedSrgbWhite: true, allowHeld: true });
      const report = await runPack(join(prepared, 'manifest.json'), packed), row = report.rows[0];
      outputs.push({ size: size.name, source: row?.output && row.status === 'passed' ? join(packed, row.output) : '', evidence: row ?? { reason: 'no-output' },
        ...(context.markBinding?.relative && row?.fit ? { fit: row.fit } : {}) });
    } catch (error) {
      if (environmentError(error)) throw error;
      outputs.push({ size: size.name, source: '', evidence: { reason: message(error), prepare: prepared, pack: packed } });
    }
  }
  return outputs;
}

export async function markOutput(item: SizedOutput, context: StageContext, checkedClearance?: CheckedMarkClearance): Promise<SizedOutput> {
  if (!context.spec.mark || !context.markFile) return item;
  const continuation = context.frameContinuation;
  if (!continuation) throw new StageFailure('mark', 'missing-presentation-plan', null);
  const relative = relativeMarkVariant(continuation.mark, item.size);
  const inset = context.spec.mark.mode === 'relative' ? relative?.insetPx : context.spec.mark.inset;
  if (inset === undefined) throw new StageFailure('mark', 'missing-presentation-plan', null);
  const input = join(context.directory, 'mark-input-' + item.size), out = join(context.directory, 'mark-' + item.size);
  await mkdir(input);
  await writeFile(join(input, basename(item.source)), await readFile(item.source), { flag: 'wx' });
  let hold: AssetHold | undefined;
  const report = await runAssets({
    input,
    out,
    assumeSrgb: true,
    allowHeld: true,
    job: { mode: 'mark', logo: context.markFile, anchor: context.spec.mark.anchor, inset, opacity: context.spec.mark.opacity },
  }, {
    logoFit: relative ? 'resample' : 'native',
    async render(source, mark, options, assetSha256) {
      try {
        return await renderPresentationMark(source, mark, options, assetSha256, continuation, item.size, undefined, checkedClearance);
      } catch (error) {
        if (error instanceof AssetHold) hold = error;
        throw error;
      }
    },
  }).catch(error => {
    // Studio Assets saves its per-file reason before refusing a zero-delivery run.
    if (relative && hold && error instanceof Error && error.message.startsWith('delivery-refused:')) {
      throw new RelativeMarkHold('mark', hold.code, { receipt: `mark-${item.size}/receipt.json` });
    }
    throw error;
  });
  const row = report.rows[0];
  if (!row?.output || row.status !== 'delivered') throw new StageFailure('mark', row?.reason ?? 'no-output', { report });
  return { ...item, source: join(out, row.output), evidence: { sizing: item.evidence, mark: row } };
}

export async function markFramedOutput(
  size: RenderedSizePayload,
  approved: ApprovedPresentationMark,
  markFile: string,
  context: Pick<StageContext, 'spec' | 'sourceSha256' | 'cleanedSourceSha256'>,
  checkedClearance?: CheckedMarkClearance,
) {
  const output = context.spec.sizes.find(item => item.name === size.name);
  const mark = context.spec.mark;
  const relative = relativeMarkVariant(size.continuation.mark, size.name);
  const inset = mark?.mode === 'relative' ? relative?.insetPx : mark?.inset;
  const identity = await fileIdentity(markFile);
  if (!output || !mark || inset === undefined
    || hash(await readBoundAsset(markFile, ASSET_BOUNDS.sourceBytes, identity)) !== approved.sha256) {
    throw new StageFailure('mark', 'Presentation mark does not match its planned binding.', { size: size.name });
  }
  if (!relative && approved.raster.width * approved.raster.height > NATIVE_LOGO_PIXEL_LIMIT) {
    throw new StageFailure('mark', 'logo-pixel-limit', { size: size.name });
  }
  const image = { width: size.width, height: size.height, data: size.rgba };
  try {
    const options = { anchor: mark.anchor, inset, opacity: mark.opacity };
    const protectedAlpha = relative || size.continuation.cropAnchor || checkedClearance ? size.canvasAlpha : undefined;
    const result = await renderFramedPresentationMark(image, approved, options, size.continuation, output,
      context.cleanedSourceSha256 ?? context.sourceSha256, protectedAlpha,
      checkedClearance);
    if (await fileIdentity(markFile) !== identity) {
      throw new StageFailure('mark', 'logo-changed', { size: size.name });
    }
    const dimensions = { width: image.width, height: image.height };
    return {
      result,
      evidence: {
        sizing: { method: 'editor-direct-frame', ...dimensions },
        mark: {
          status: 'delivered',
          sourceRasterSha256: hash(image.data),
          assetSha256: approved.sha256,
          sourceSize: dimensions,
          outputSize: dimensions,
          placement: result.placement,
          inspectionBox: cropBox(image, result.placement),
          visibleChangedPixels: result.visibleChangedPixels,
          alpha: alphaEvidence(result.image),
        },
      },
    };
  } catch (error) {
    if (!(error instanceof AssetHold)) throw error;
    const evidence = { size: size.name, reason: error.code };
    if (relative) throw new RelativeMarkHold('mark', error.code, evidence);
    throw new StageFailure('mark', `delivery-refused: 0 delivered; 1 held; ${error.code}`, evidence);
  }
}

export async function encodeFinal(source: string, spec: PresentationSpec): Promise<{ bytes: Buffer; sha256: string; encoder: unknown }> {
  const original = await readFile(source);
  if (spec.format === 'png') return { bytes: original, sha256: hash(original), encoder: { name: 'graphics-pack/studio-assets PNG' } };
  const decoded = await decodeSource(original);
  const exported = encodeOutput(decoded.data, decoded.width, decoded.height, 'jpeg', spec.quality);
  const checked = redecode(exported);
  if (checked.width !== decoded.width || checked.height !== decoded.height) throw new StageFailure('format', 'encoded-dimensions-mismatch', null);
  const bytes = Buffer.from(exported.bytes);
  return { bytes, sha256: hash(bytes), encoder: exported.encoder };
}
