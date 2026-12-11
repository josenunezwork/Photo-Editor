import { exportExtension } from '@/lib/export/encode';

import {
  batchExportBaseName,
  decollideExportStems,
  exportNameKey,
  sanitizeBatchExportStem,
  type BatchExportPlanEntry,
  type NamedExportSubject,
} from './batchExportNames';
import {
  nameTemplateUsesToken,
  parseNameTemplate,
  renderNameTemplate,
  type NameTemplatePart,
} from './batchExportNameTemplate';
import {
  batchExportUsesPrefix,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  type BatchExportDestination,
  type BatchExportSettings,
} from './batchExportSettings';

/**
 * Names for a batch export from the naming pattern, SKU grouping and catalogue context. Kept apart
 * from the settings model so the settings file stays small; it imports settings, never the reverse.
 */

const WINDOWS_RESERVED_STEM = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/iu;

function escapeWindowsReservedStem(stem: string): string {
  const dot = stem.indexOf('.');
  const rawHead = dot >= 0 ? stem.slice(0, dot) : stem;
  const trimmedHead = rawHead.trimEnd();
  if (!WINDOWS_RESERVED_STEM.test(trimmedHead)) return stem;
  return dot >= 0 ? `${trimmedHead}_${stem.slice(dot)}` : `${trimmedHead}_`;
}

/**
 * Preserves shop SKU hyphens and underscores while stripping path separators,
 * control bytes, and reserved filename characters, and suffixes Windows device stems.
 */
export function batchExportSkuStem(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f\s]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^[._-]+|[._-]+$/gu, '')
    .slice(0, 120);
  return cleaned.length > 0 ? escapeWindowsReservedStem(cleaned) : '';
}

function reserveUnderscoreSuffixedName(
  stem: string,
  extension: string,
  preferredPosition: number | undefined,
  allowPrimary: boolean,
  usedKeys: Set<string>,
  minimumSuffix = 2,
): string {
  if (allowPrimary) {
    const primary = `${stem}${extension}`;
    const key = exportNameKey(primary);
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      return primary;
    }
  }
  if (preferredPosition !== undefined && preferredPosition >= 2) {
    const positioned = `${stem}_${preferredPosition.toString()}${extension}`;
    const key = exportNameKey(positioned);
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      return positioned;
    }
  }
  for (let suffix = minimumSuffix; ; suffix += 1) {
    const candidate = `${stem}_${suffix.toString()}${extension}`;
    const key = exportNameKey(candidate);
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      return candidate;
    }
  }
}

interface SkuExportMember {
  readonly index: number;
  readonly stem: string;
  readonly position?: number;
}

function groupSkuExportSubjects(subjects: readonly NamedExportSubject[]) {
  const groups = new Map<string, SkuExportMember[]>();
  const fallbacks: { index: number; stem: string }[] = [];

  subjects.forEach((subject, index) => {
    const rawCode = subject.product?.sku ?? subject.product?.handle;
    const skuStem = rawCode ? batchExportSkuStem(rawCode) : '';
    if (skuStem.length > 0) {
      const key = exportNameKey(skuStem);
      const bucket = groups.get(key) ?? [];
      bucket.push({
        index,
        stem: skuStem,
        position: subject.product?.imagePosition,
      });
      groups.set(key, bucket);
    } else {
      fallbacks.push({ index, stem: batchExportBaseName(subject.title) });
    }
  });

  for (const members of groups.values()) {
    members.sort((left, right) => {
      if (left.position !== undefined && right.position !== undefined && left.position !== right.position) {
        return left.position - right.position;
      }
      if (left.position !== undefined && right.position === undefined) return -1;
      if (left.position === undefined && right.position !== undefined) return 1;
      return left.index - right.index;
    });
  }
  return { groups, fallbacks };
}

interface SkuPositionRange {
  readonly first: number;
  readonly last: number;
}

function skuPositionCoverage(members: readonly SkuExportMember[]) {
  let nextPosition = 1;
  const gaps: SkuPositionRange[] = [];
  for (const { position } of members) {
    if (position === undefined) break;
    if (position < nextPosition) continue;
    if (position > nextPosition) gaps.push({ first: nextPosition, last: position - 1 });
    nextPosition = position + 1;
  }
  return { gaps, nextPosition };
}

function planSkuBatchExportNames(
  subjects: readonly NamedExportSubject[],
  extension: string,
): BatchExportPlanEntry[] {
  const fileNames = new Array<string>(subjects.length);
  const usedKeys = new Set<string>();
  const minimumSuffixes = new Map<string, number>();
  const { groups, fallbacks } = groupSkuExportSubjects(subjects);

  // Reserve every SKU's primary name before a numbered photo or title fallback can take it.
  for (const [key, members] of groups) {
    const first = members[0]!;
    const primary = `${first.stem}${extension}`;
    usedKeys.add(exportNameKey(primary));
    if (first.position === 1 || first.position === undefined) fileNames[first.index] = primary;
    const { gaps, nextPosition } = skuPositionCoverage(members);
    if (gaps.length > 0) minimumSuffixes.set(key, nextPosition);
  }

  // Sparse groups keep their gaps. Complete groups retain their existing collision suffixes.
  for (const [key, members] of groups) {
    for (const member of members) {
      if (fileNames[member.index] !== undefined) continue;
      fileNames[member.index] = reserveUnderscoreSuffixedName(
        member.stem,
        extension,
        member.position,
        false,
        usedKeys,
        minimumSuffixes.get(key),
      );
    }
  }

  for (const item of fallbacks) {
    fileNames[item.index] = reserveUnderscoreSuffixedName(
      item.stem, extension, undefined, true, usedKeys, minimumSuffixes.get(exportNameKey(item.stem)),
    );
  }

  return subjects.map((subject, index) => ({
    id: subject.id,
    title: subject.title,
    fileName: fileNames[index] ?? `${batchExportBaseName(subject.title)}${extension}`,
  }));
}

/** The SKU stem the 'sku' pattern would use, else the photo name: one rule for both. */
function skuOrTitleStem(subject: NamedExportSubject): string {
  const rawCode = subject.product?.sku ?? subject.product?.handle;
  const skuStem = rawCode ? batchExportSkuStem(rawCode) : '';
  return skuStem.length > 0 ? skuStem : batchExportBaseName(subject.title);
}

function templateParts(settings: BatchExportSettings): readonly NameTemplatePart[] | null {
  if (settings.namingPattern !== 'template' || settings.nameTemplate === undefined) return null;
  const parsed = parseNameTemplate(settings.nameTemplate);
  return parsed.ok ? parsed.parts : null;
}

/** Literal template text can hold anything, so the rendered stem goes through the same cleaning as every name. */
function templateStem(
  parts: readonly NameTemplatePart[],
  subject: NamedExportSubject,
  projectName: string,
  sequence: number,
  seqDigits: number,
): string {
  const rendered = renderNameTemplate(parts, {
    title: batchExportBaseName(subject.title),
    sku: skuOrTitleStem(subject),
    project: batchExportBaseName(projectName),
    seq: sequence,
    seqDigits,
  });
  return escapeWindowsReservedStem(sanitizeBatchExportStem(rendered)) || 'document';
}

function buildStem(
  title: string,
  projectName: string,
  sequenceLabel: string,
  settings: BatchExportSettings,
): string {
  const safeTitle = batchExportBaseName(title);
  const safeProject = batchExportBaseName(projectName);
  const safePrefix = batchExportBaseName(settings.customPrefix || DEFAULT_BATCH_EXPORT_SETTINGS.customPrefix);

  switch (settings.namingPattern) {
    case 'project-seq':
      return `${safeProject}_${sequenceLabel}`;
    case 'title-seq':
      return `${safeTitle}_${sequenceLabel}`;
    case 'prefix-title':
      return `${safePrefix}_${safeTitle}`;
    case 'prefix-seq':
      return `${safePrefix}_${sequenceLabel}`;
    case 'sku':
    case 'title':
    case 'template':
      return safeTitle;
  }
}

export interface BatchExportNamingPlan {
  readonly settings: BatchExportSettings;
  readonly names: readonly BatchExportPlanEntry[];
}

export type BatchExportResume = BatchExportNamingPlan & { readonly destination: BatchExportDestination['kind'] };

function catalogueNamingSubjects(
  subjects: readonly NamedExportSubject[],
  namingContext: readonly NamedExportSubject[],
): NamedExportSubject[] {
  const catalogue = [...namingContext];
  const catalogueIds = new Set(catalogue.map(subject => subject.id));
  for (const subject of subjects) {
    if (catalogueIds.has(subject.id)) continue;
    catalogueIds.add(subject.id);
    catalogue.push(subject);
  }
  return catalogue;
}

export function findBatchExportSkuPositionGaps(
  subjects: readonly NamedExportSubject[],
  namingContext?: readonly NamedExportSubject[],
): readonly { sku: string; gaps: readonly SkuPositionRange[] }[] {
  const catalogue = namingContext ? catalogueNamingSubjects(subjects, namingContext) : subjects;
  const includedIds = new Set(subjects.map(subject => subject.id));
  const { groups } = groupSkuExportSubjects(catalogue);
  return [...groups.values()].flatMap(members => {
    if (!members.some(member => includedIds.has(catalogue[member.index]!.id))) return [];
    const { gaps } = skuPositionCoverage(members);
    return gaps.length > 0 ? [{ sku: members[0]!.stem, gaps }] : [];
  });
}

export function planConfiguredBatchExportNames(
  subjects: readonly NamedExportSubject[],
  projectName: string,
  settings: BatchExportSettings,
  previous?: BatchExportNamingPlan,
  namingContext?: readonly NamedExportSubject[],
): BatchExportPlanEntry[] {
  const suffix = sanitizeBatchExportStem(settings.customSuffix ?? '');
  if (previous
    && previous.settings.format === settings.format
    && previous.settings.namingPattern === settings.namingPattern
    && (!batchExportUsesPrefix(settings.namingPattern) || previous.settings.customPrefix === settings.customPrefix)
    && sanitizeBatchExportStem(previous.settings.customSuffix ?? '') === suffix
    && (settings.namingPattern !== 'template' || previous.settings.nameTemplate === settings.nameTemplate)) {
    const namesById = new Map(previous.names.map(entry => [entry.id, entry.fileName]));
    const remaining = subjects.flatMap(({ id, title }) => {
      const fileName = namesById.get(id);
      return fileName ? [{ id, title, fileName }] : [];
    });
    if (remaining.length === subjects.length) return remaining;
  }
  const { namingPattern } = settings;
  const parts = templateParts(settings);
  // A template without {seq} names each photo the same whatever is selected, like the title patterns.
  const catalogueStable = namingPattern === 'sku' || namingPattern === 'title' || namingPattern === 'prefix-title'
    || (parts !== null && !nameTemplateUsesToken(parts, 'seq'));
  if (namingContext && catalogueStable) {
    const catalogue = catalogueNamingSubjects(subjects, namingContext);
    const catalogueNames = planConfiguredBatchExportNames(catalogue, projectName, settings);
    const namesById = new Map(catalogueNames.map(entry => [entry.id, entry.fileName]));
    return subjects.map(({ id, title }) => ({ id, title, fileName: namesById.get(id)! }));
  }
  const extension = `.${exportExtension(settings.format)}`;
  const suffixPart = suffix ? `_${suffix}` : '';
  if (settings.namingPattern === 'sku') {
    return planSkuBatchExportNames(subjects, suffixPart + extension);
  }
  const padWidth = Math.max(3, String(subjects.length).length);
  return decollideExportStems(
    subjects.map((subject, index) => ({
      id: subject.id,
      title: subject.title,
      stem: (parts
        ? templateStem(parts, subject, projectName, index + 1, padWidth)
        : buildStem(subject.title, projectName, String(index + 1).padStart(padWidth, '0'), settings)) + suffixPart,
    })),
    extension,
  );
}
