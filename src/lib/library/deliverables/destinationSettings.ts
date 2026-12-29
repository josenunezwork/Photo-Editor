/**
 * A destination's recipe as the export workflow reads it: its settings, its file names, and which names would clash.
 * Loads with the export code; `destination.ts` holds what the project page needs without it.
 */
import { planConfiguredBatchExportNames, type BatchExportNameTokenValues } from '@/lib/library/batchExportNamePlanner';
import { exportNameKey, type BatchExportPlanEntry } from '@/lib/library/batchExportNames';
import { nameTemplateUsesToken, parseNameTemplate, type NameTemplateError } from '@/lib/library/batchExportNameTemplate';
import { normalizeBatchExportSettings, type BatchExportConflictPolicy, type BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { DestinationRecipe } from './destination';

const DATE_TOKEN = /\{\s*date\s*\}/giu;

/** `{date}` as this device's calendar day, `2026-12-22`, which sorts by name and holds no character a file refuses. */
export function templateWithDate(template: string, now: Date): string {
  const two = (value: number) => value.toString().padStart(2, '0');
  return template.replace(DATE_TOKEN, `${now.getFullYear().toString()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`);
}

/** Why the pattern cannot name files, or null. `{look}` parses but has no value here, so it reads as unknown. */
export function destinationTemplateError(template: string): NameTemplateError | null {
  const parsed = parseNameTemplate(templateWithDate(template, new Date(0)));
  if (!parsed.ok) return parsed.error;
  return nameTemplateUsesToken(parsed.parts, 'look') ? { kind: 'unknown-token', token: '{look}' } : null;
}

export function destinationExportSettings(
  recipe: DestinationRecipe, now: Date, conflictPolicy: BatchExportConflictPolicy = 'keep-both',
): BatchExportSettings {
  return normalizeBatchExportSettings({
    format: recipe.format,
    quality: recipe.quality,
    longEdgePreset: recipe.shape === 'original' ? 'full' : 'custom',
    customLongEdgePx: recipe.shape === 'canvas' ? Math.max(recipe.width, recipe.height) : recipe.longEdge,
    ...(recipe.shape === 'canvas' ? { canvas: { width: recipe.width, height: recipe.height } } : {}),
    ...(recipe.shape === 'fit' && recipe.fitBy === 'width' ? { fitBy: 'width' as const } : {}),
    ...(recipe.background === null ? {} : { backgroundColor: recipe.background }),
    ...(recipe.maxFileKb === null || recipe.format === 'png' ? {} : { maxFileKb: recipe.maxFileKb }),
    namingPattern: 'template',
    nameTemplate: templateWithDate(recipe.nameTemplate, now),
    sourceChoice: 'edited',
    conflictPolicy,
  });
}

export type OutputSize = (width: number, height: number, settings: BatchExportSettings) => { readonly width: number; readonly height: number };

function tokenValues(photos: readonly LibraryDocumentRef[], settings: BatchExportSettings, outputSize: OutputSize): BatchExportNameTokenValues {
  const outputSizes = new Map<string, { width: number; height: number }>();
  for (const { id, width, height } of photos) {
    // An unread size leaves the token empty rather than refusing the whole export.
    const known = Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0;
    const { width: outWidth, height: outHeight } = known ? outputSize(width, height, settings) : { width: 0, height: 0 };
    outputSizes.set(id, { width: outWidth, height: outHeight });
  }
  return { outputSizes };
}

/**
 * File names for these photos, planned over every photo of the project, so a photo keeps its name and number whether
 * one photo goes out or all of them.
 */
export function destinationNames(
  photos: readonly LibraryDocumentRef[], universe: readonly LibraryDocumentRef[], projectName: string,
  settings: BatchExportSettings, outputSize: OutputSize,
): readonly BatchExportPlanEntry[] {
  const planned = new Map(planConfiguredBatchExportNames(
    universe, projectName, settings, undefined, universe, tokenValues(universe, settings, outputSize),
  ).map(entry => [entry.id, entry]));
  return photos.flatMap(ref => planned.get(ref.id) ?? []);
}

export interface NameClash {
  readonly name: string;
  readonly photoIds: readonly string[];
}

/**
 * Names the pattern alone gives to more than one photo, most photos first. The export never overwrites one with
 * another: it adds a number, which is what a shop matching files by name has to know beforehand. A pattern with
 * `{seq}`, or with `{sku}` and `{position}` together, tells its photos apart by itself.
 */
export function destinationNameClashes(
  universe: readonly LibraryDocumentRef[], projectName: string, settings: BatchExportSettings, outputSize: OutputSize,
): readonly NameClash[] {
  const parsed = parseNameTemplate(settings.nameTemplate ?? '');
  if (!parsed.ok || nameTemplateUsesToken(parsed.parts, 'seq')
    || (nameTemplateUsesToken(parsed.parts, 'sku') && nameTemplateUsesToken(parsed.parts, 'position'))) return [];
  const values = tokenValues(universe, settings, outputSize);
  const byKey = new Map<string, { name: string; photoIds: string[] }>();
  for (const ref of universe) {
    const name = planConfiguredBatchExportNames([ref], projectName, settings, undefined, undefined, values)[0]!.fileName;
    const entry = byKey.get(exportNameKey(name)) ?? { name, photoIds: [] };
    entry.photoIds.push(ref.id);
    byKey.set(exportNameKey(name), entry);
  }
  return [...byKey.values()].filter(entry => entry.photoIds.length > 1).sort((a, b) => b.photoIds.length - a.photoIds.length);
}
