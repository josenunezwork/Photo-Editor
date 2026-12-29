import { freeExportName } from '@/lib/export/exportedNames';
import { exportTargetFileName } from '@/lib/export/exportSizePresets';
import {
  lastExportOf, lastExportOfKind, loadLastExportPreset, quickExportSizeForTarget, saveLastExportPreset, type ExportPrint, type QuickExportFile, type QuickExportPreset, type QuickExportSize,
} from '@/lib/export/quickPresets';
import { exportBatchEncodingLabel, exportBatchOutcomeMessage, isExportRefusalReason } from './exportBatchCopy';
import type { ExportFileDescriptor } from './exportFormatSetModel';
import { pixelSuffix, type ExportRunRecord } from './exportWorkspaceModel';

/** The size to use again. `askedScale`: what was asked before the format's longest side made it smaller for this one photo. */
function sizeOf(target: ExportFileDescriptor, scope: ExportRunRecord['scope'], askedScale: number | undefined): QuickExportSize {
  const scale = askedScale ?? target.scale;
  const repeatLongEdge = scope === 'document' ? target.repeatLongEdge
    : scale === 1 ? undefined : Math.max(target.width, target.height);
  return quickExportSizeForTarget({ ...target, scale, repeatLongEdge });
}

type AskedRun = Pick<ExportRunRecord, 'files' | 'quality' | 'scope' | 'targets'>;
interface RunAsSet {
  askedScale?: number; wantedQuality?: number; print?: ExportPrint | null;
  /** Whether the photo has see-through areas: the next one of its kind opens on these settings. */
  seeThrough?: boolean;
  /** Written down before the run: it goes out with the other sizes, this one as set here. */
  withSizes?: true;
  /** The files Last used holds, when this run repeated them: a small photo makes fewer, the next one makes them all again. */
  repeated?: readonly QuickExportFile[];
}

const keptTargets = (run: AskedRun) => run.targets.filter((_, index) => run.files[index]?.decision !== 'omit');

/** What a run is set to, for another like it: all its files, whichever of them were sent first or again, but none left out. */
export function exportRunSettings(run: AskedRun, documentName: string | undefined,
  { askedScale, wantedQuality, print, repeated, withSizes }: RunAsSet): QuickExportPreset | null {
  const targets = keptTargets(run);
  const first = targets[0];
  if (!first) return null;
  const scoped = run.scope !== 'document';
  const files = targets.map((target): QuickExportFile => ({
    format: target.format, quality: target.quality ?? run.quality, background: target.background, suffix: target.suffix,
    size: sizeOf(target, run.scope, askedScale), ...(scoped ? { scopedScale: askedScale ?? target.scale } : {}),
  }));
  const { suffix: _suffix, ...main } = files[0]!;
  return {
    ...main, id: 'last-used', name: 'Last used', metadataPolicy: first.metadataPolicy ?? 'strip-location',
    fileName: first.askedFileName ?? first.fileName, sourceName: documentName, maxBytes: first.maxBytes, wantedQuality, ...print, ...(withSizes ? { withSizes } : {}),
    scope: run.scope, bitDepth: first.bitDepth, ...(repeated && repeated.length > files.length ? { files: [...repeated] } : files.length > 1 ? { files } : {}),
  };
}

/** Remembers a run as Last used. */
export function rememberExportRun(run: AskedRun & Pick<ExportRunRecord, 'completed' | 'documentId'>, documentName: string | undefined, replacementEpoch: number, asSet: RunAsSet): void {
  const settings = run.completed === 0 && !asSet.withSizes ? null : exportRunSettings(run, documentName, asSet);
  if (!settings) return;
  const metadata = keptTargets(run).find((target) => target.metadata)?.metadata;
  saveLastExportPreset(settings, run.documentId !== null && metadata ? { documentId: run.documentId, replacementEpoch, values: metadata } : undefined, run.documentId, { seeThrough: asSet.seeThrough });
}

const keepsSeeThrough = ({ background, format }: QuickExportPreset): boolean => background === 'transparent' && format !== 'jpeg' && format !== 'bmp';
/** A see-through photo went out as PNG just before: no reason to write the next ordinary photo as a large PNG. */
const isSeeThroughPng = (last: QuickExportPreset, documentId: string | null): boolean =>
  last.format === 'png' && JSON.stringify(last) === JSON.stringify(lastExportOfKind(true, documentId));

/** Last used in the Export window: how this photo went out, else the last one of its kind, else the last one. */
export function lastExportForPhoto(documentId: string | null, seeThrough: boolean): QuickExportPreset | null {
  const last = loadLastExportPreset(documentId);
  if (!last || (documentId && lastExportOf(documentId)) || !(seeThrough || isSeeThroughPng(last, documentId))) return last;
  return lastExportOfKind(seeThrough, documentId) ?? last;
}

/**
 * What the Export window opens on: Last used, else the photo at its own size, a see-through one as PNG and any other as
 * JPEG. The last export of the other kind of photo does not count where it would fill a see-through one or make a PNG of the other.
 */
export function openingExportPreset(documentId: string, seeThrough: boolean, presets: readonly QuickExportPreset[]): QuickExportPreset | undefined {
  const last = lastExportForPhoto(documentId, seeThrough);
  if (last && (lastExportOf(documentId) || (seeThrough ? keepsSeeThrough(last) || lastExportOfKind(true, documentId) : !isSeeThroughPng(last, documentId)))) return { ...last, id: 'last-used' };
  return presets.find(({ id }) => id === (seeThrough ? 'png' : 'jpeg'));
}

export interface RepeatedFile extends QuickExportFile { readonly scale: number }

/** The files with their scale for this photo. Two sizes that come out the same on a small photo are one file. */
export function repeatedExportFiles(preset: QuickExportPreset, scaleOf: (preset: QuickExportPreset) => number): RepeatedFile[] {
  const files: RepeatedFile[] = [];
  for (const file of preset.files ?? []) {
    const scale = file.scopedScale ?? scaleOf({ ...preset, size: file.size });
    if (!files.some((other) => other.format === file.format && Math.abs(other.scale - scale) < 0.0001)) files.push({ ...file, scale });
  }
  return files;
}

/** The distinct sizes among the files: each format comes in every size. */
export function repeatedExportSizes(files: readonly RepeatedFile[]): RepeatedFile[] {
  return files.filter((file, index) => files.findIndex((other) => Math.abs(other.scale - file.scale) < 0.0001) === index);
}

/** Quick Export of several files; null when only one is left. No file takes a name already exported. */
export function planRepeatedExport(
  preset: QuickExportPreset, scaleOf: (preset: QuickExportPreset) => number, longEdge: number, name: string, taken: ReadonlyMap<string, string>,
): { files: (RepeatedFile & { fileName: string })[]; progress: (tried: number) => string; refused: (reason: string | undefined) => boolean; outcome: (sent: number, reason?: string) => string } | null {
  const files = repeatedExportFiles(preset, scaleOf).map((file) => ({ ...file,
    suffix: pixelSuffix(file.suffix, 'pixels' in file.size && file.size.kind === 'square' ? file.size.pixels : Math.max(1, Math.round(longEdge * file.scale))) }));
  if (files.length < 2) return null;
  const sizes = repeatedExportSizes(files).length;
  const named = (value: string) => files.map((file) => ({ ...file, fileName: exportTargetFileName(value, file.format, file, sizes) }));
  const free = freeExportName(name, (value) => named(value).map(({ fileName }) => ({ fileName, width: 0, height: 0 })), taken);
  return {
    files: named(free),
    progress: (tried) => exportBatchEncodingLabel(tried, files.length),
    refused: isExportRefusalReason,
    outcome: (sent, reason) => exportBatchOutcomeMessage(sent, files.length, reason),
  };
}
