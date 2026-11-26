import { basename } from 'node:path';
import { chooseMark, type VisibilityEvidence } from './pixels/visibility';
import { decodeSource } from '../graphicsPack/decode';
import { deadline } from './contract';
import { alphaEvidence, crop, cropBox, encoded, overview } from './images';
import { boundLogo, boundSource, type Plan } from './plan';
import { AssetHold, markPhoto, trimAsset, type Box } from './pixels/index';
import type { MarkOptions, Raster } from './pixels/contract';
import type { MarkResult } from './pixels/mark';

export interface Row {
  visibility?: VisibilityEvidence;
  index: number; name: string; status: 'delivered' | 'held' | 'skipped'; reason: string | null;
  sourceSha256: string | null; output: string | null;
  sourceSize: { width: number; height: number } | null;
  outputSize: { width: number; height: number } | null;
  sourceBox: Box | null; placement: Box | null; inspectionBox: Box | null;
  discardedTransparentPixels: number; discardedHiddenRgbPixels: number;
  visibleChangedPixels: number | null; alpha: ReturnType<typeof alphaEvidence> | null;
}
export interface Report {
  schemaVersion: 1; status: 'complete' | 'partial'; delivered: number; held: number; skipped: number;
  rows: Row[]; logo: (ReturnType<typeof alphaEvidence> & { width: number; height: number; sha256: string }) | null;
}
export type Emit = (name: string, bytes: Uint8Array | string) => Promise<void>;

export async function produce(plan: Plan, emit: Emit, started: number, renderMark?: (source: Raster, mark: Raster, options: MarkOptions, assetSha256: string) => Promise<MarkResult>): Promise<Report> {
  const job = plan.options.job;
  if (job.mode === 'mark' && job.visibility && (!plan.logo || !plan.lightLogo)
    || plan.lightLogo && (job.mode !== 'mark' || !job.visibility)) throw new Error('visibility-artwork-binding-required');
  const logo = plan.logo ? await decodeSource(await boundLogo(plan.logo)) : null;
  const lightLogo = plan.lightLogo ? await decodeSource(await boundLogo(plan.lightLogo)) : null;
  const logoAlpha = logo ? alphaEvidence(logo) : null;
  if (logo && logoAlpha && (!logoAlpha.nonzeroAlphaPixels || !logoAlpha.transparentPixels && !logoAlpha.partialAlphaPixels)) throw new Error('supplied-logo-requires-visible-transparency');
  const rows: Row[] = [];
  for (let index = 0; index < plan.sources.length; index++) {
    deadline(started);
    const source = plan.sources[index]!;
    const row: Row = { index, name: source.name, status: source.status === 'skipped' ? 'skipped' : 'held', reason: source.reason,
      sourceSha256: source.sha256, output: null, sourceSize: source.info ? { width: source.info.width, height: source.info.height } : null,
      outputSize: null, sourceBox: null, placement: null, inspectionBox: null, discardedTransparentPixels: 0,
      discardedHiddenRgbPixels: 0, visibleChangedPixels: null, alpha: null };
    if (source.status === 'candidate') {
      const bytes = await boundSource(plan, source);
      // Decode/allocation failures cannot be distinguished reliably and never become partial delivery.
      const decoded = await decodeSource(bytes);
      if (decoded) {
        if (plan.logo) await boundLogo(plan.logo);
        if (plan.lightLogo) await boundLogo(plan.lightLogo);
        let result: ReturnType<typeof trimAsset> | ReturnType<typeof markPhoto> | null = null;
        try {
          if (job.mode === 'mark' && job.visibility && logo && lightLogo && plan.logo && plan.lightLogo) {
            row.visibility = chooseMark(decoded, logo, lightLogo, job, job.visibility, [
              { variant: 'dark', name: basename(plan.logo.path), sha256: plan.logo.sha256 },
              { variant: 'light', name: basename(plan.lightLogo.path), sha256: plan.lightLogo.sha256 },
            ]);
            row.placement = row.visibility.placement;
            if (row.visibility.selectedArtwork) result = markPhoto(decoded, row.visibility.selectedArtwork.variant === 'dark' ? logo : lightLogo, job);
            else row.reason = row.visibility.reason;
          } else result = job.mode === 'trim' ? trimAsset(decoded, job) : renderMark ? await renderMark(decoded, logo!, job, plan.logo!.sha256) : markPhoto(decoded, logo!, job);
        } catch (error) {
          if (!(error instanceof AssetHold)) throw error;
          row.reason = error.code;
        }
        if (result) {
          const id = String(index + 1).padStart(3, '0');
          row.status = 'delivered'; row.reason = null; row.output = `deliverables/${id}-${job.mode}.png`;
          row.outputSize = { width: result.image.width, height: result.image.height }; row.placement = result.placement;
          row.alpha = alphaEvidence(result.image);
          if ('sourceBox' in result) {
            row.sourceBox = result.sourceBox; row.discardedTransparentPixels = result.discardedTransparentPixels;
            row.discardedHiddenRgbPixels = result.discardedHiddenRgbPixels;
          } else { row.visibleChangedPixels = result.visibleChangedPixels; }
          await emit(row.output, await encoded(result.image));
          await emit(`proof/${id}-before.png`, await encoded(overview(decoded)));
          await emit(`proof/${id}-after.png`, await encoded(overview(result.image)));
          if (job.mode === 'mark') {
            row.inspectionBox = cropBox(decoded, result.placement);
            await emit(`proof/${id}-crop-before.png`, await encoded(crop(decoded, row.inspectionBox)));
            await emit(`proof/${id}-crop-after.png`, await encoded(crop(result.image, row.inspectionBox)));
          }
        }
      }
    }
    rows.push(row);
  }
  const delivered = rows.filter(row => row.status === 'delivered').length;
  const held = rows.filter(row => row.status === 'held').length;
  return { schemaVersion: 1, status: held ? 'partial' : 'complete', delivered, held, skipped: rows.length - delivered - held,
    rows, logo: logo && logoAlpha && plan.logo ? { ...logoAlpha, width: logo.width, height: logo.height, sha256: plan.logo.sha256 } : null };
}
