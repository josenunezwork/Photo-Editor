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
  parseFolderTemplate,
  parseNameTemplate,
  renderNameTemplate,
  type NameTemplatePart,
} from './batchExportNameTemplate';
import {
  batchExportUsesPrefix,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  resolveBatchExportLongEdgePx,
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

/**
 * Each photo's {position}: its 1-based place within its SKU group, walking the 'sku' pattern's order. A CSV Image
 * Position is kept when it is still free (so gaps stay, as in that pattern); otherwise, and for photos without one,
 * the next free number. A photo without a SKU is its own group, position 1, as {sku} falls back to its name.
 */
function skuGroupPositions(subjects: readonly NamedExportSubject[]): readonly number[] {
  const positions = new Array<number>(subjects.length).fill(1);
  for (const members of groupSkuExportSubjects(subjects).groups.values()) {
    let next = 1;
    for (const member of members) {
      const position = member.position !== undefined && member.position >= next ? member.position : next;
      positions[member.index] = position;
      next = position + 1;
    }
  }
  return positions;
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

/** Values a template may use that the subjects themselves do not carry. */
export interface BatchExportNameTokenValues {
  /** The Look name, when the export comes from a Look run. */
  readonly look?: string;
  /** Each photo's planned output size by id: the export's size settings applied to its stored dimensions. */
  readonly outputSizes?: ReadonlyMap<string, { readonly width: number; readonly height: number }>;
}

/** What a template needs but was not given: no Look, or photos without a planned size. */
export type BatchExportTemplateValueGap =
  | { readonly kind: 'look' }
  | { readonly kind: 'size'; readonly count: number };

function knownLook(values: BatchExportNameTokenValues | undefined): string | undefined {
  const look = values?.look?.trim();
  return look ? look : undefined;
}

function templateUsesSize(parts: readonly NameTemplatePart[]): boolean {
  return nameTemplateUsesToken(parts, 'width') || nameTemplateUsesToken(parts, 'height');
}

/**
 * The first value the configured template needs and cannot fill for these photos, or null. Fixed patterns and
 * templates without {look}, {width} or {height} never have a gap. Callers refuse the template before export.
 */
export function batchExportTemplateValueGap(
  subjects: readonly NamedExportSubject[],
  settings: BatchExportSettings,
  values?: BatchExportNameTokenValues,
): BatchExportTemplateValueGap | null {
  const parts = templateParts(settings);
  if (!parts) return null;
  if (nameTemplateUsesToken(parts, 'look') && knownLook(values) === undefined) return { kind: 'look' };
  if (templateUsesSize(parts)) {
    const count = subjects.filter(subject => !values?.outputSizes?.has(subject.id)).length;
    if (count > 0) return { kind: 'size', count };
  }
  return null;
}

/** Literal template text can hold anything, so the rendered stem goes through the same cleaning as every name. */
function templateStem(
  parts: readonly NameTemplatePart[],
  subject: NamedExportSubject,
  projectName: string,
  sequence: number,
  seqDigits: number,
  values: BatchExportNameTokenValues | undefined,
  position: number | undefined,
): string {
  const size = values?.outputSizes?.get(subject.id);
  const look = knownLook(values);
  const rendered = renderNameTemplate(parts, {
    title: batchExportBaseName(subject.title),
    sku: skuOrTitleStem(subject),
    project: batchExportBaseName(projectName),
    seq: sequence,
    seqDigits,
    ...(position === undefined ? {} : { position }),
    ...(look === undefined ? {} : { look }),
    ...(size ? { width: size.width, height: size.height } : {}),
  });
  return escapeWindowsReservedStem(sanitizeBatchExportStem(rendered)) || 'document';
}

function folderTemplateParts(settings: BatchExportSettings): readonly NameTemplatePart[] | null {
  if (settings.folderTemplate === undefined) return null;
  const parsed = parseFolderTemplate(settings.folderTemplate);
  return parsed.ok ? parsed.parts : null;
}

/**
 * One photo's subfolder: the template rendered with the values a name template uses, then cleaned like a file stem
 * (so a `/` inside a SKU becomes `_` and cannot add a level) and a Windows device name gets a trailing `_`.
 * Empty when nothing is left; the caller refuses that before export.
 */
function folderSegment(
  parts: readonly NameTemplatePart[],
  subject: NamedExportSubject,
  projectName: string,
  values: BatchExportNameTokenValues | undefined,
): string {
  const look = knownLook(values);
  const rendered = renderNameTemplate(parts, {
    title: batchExportBaseName(subject.title),
    sku: skuOrTitleStem(subject),
    project: batchExportBaseName(projectName),
    seq: 0,
    seqDigits: 0,
    ...(look === undefined ? {} : { look }),
  });
  return escapeWindowsReservedStem(sanitizeBatchExportStem(rendered));
}

/** What stops a subfolder template from placing these photos: a part with no value here, or an empty folder name. */
export type BatchExportFolderTemplateGap =
  | { readonly kind: 'look' }
  | { readonly kind: 'empty'; readonly title: string };

/** The first reason the configured subfolder template cannot place these photos, or null (also when there is none). */
export function batchExportFolderTemplateGap(
  subjects: readonly NamedExportSubject[],
  projectName: string,
  settings: BatchExportSettings,
  values?: BatchExportNameTokenValues,
): BatchExportFolderTemplateGap | null {
  const parts = folderTemplateParts(settings);
  if (!parts) return null;
  if (nameTemplateUsesToken(parts, 'look') && knownLook(values) === undefined) return { kind: 'look' };
  const empty = subjects.find(subject => folderSegment(parts, subject, projectName, values) === '');
  return empty ? { kind: 'empty', title: empty.title } : null;
}

/**
 * Plans each subfolder as its own export: names, `{seq}` and de-collision run per folder, so `SKU1/a.jpg` and
 * `SKU2/a.jpg` both keep `a.jpg`. Folders that differ only in case or composition are one folder, spelled as first seen.
 */
function planFolderedBatchExportNames(
  folderParts: readonly NameTemplatePart[],
  subjects: readonly NamedExportSubject[],
  projectName: string,
  settings: BatchExportSettings,
  namingContext: readonly NamedExportSubject[] | undefined,
  tokenValues: BatchExportNameTokenValues | undefined,
  options?: BatchExportNamePlanOptions,
): BatchExportPlanEntry[] {
  const { folderTemplate: _folder, ...flat } = settings;
  const folderOf = (subject: NamedExportSubject) => folderSegment(folderParts, subject, projectName, tokenValues) || 'document';
  const groups = new Map<string, { folder: string; subjects: NamedExportSubject[]; context: NamedExportSubject[] }>();
  const groupFor = (folder: string) => {
    const key = exportNameKey(folder);
    let group = groups.get(key);
    if (!group) groups.set(key, group = { folder, subjects: [], context: [] });
    return group;
  };
  for (const subject of subjects) groupFor(folderOf(subject)).subjects.push(subject);
  for (const subject of namingContext ?? []) groups.get(exportNameKey(folderOf(subject)))?.context.push(subject);
  const byId = new Map<string, string>();
  for (const { folder, subjects: members, context } of groups.values()) {
    const names = planConfiguredBatchExportNames(
      members, projectName, flat, undefined, namingContext ? context : undefined, tokenValues, options,
    );
    for (const entry of names) byId.set(entry.id, `${folder}/${entry.fileName}`);
  }
  return subjects.map(({ id, title }) => ({ id, title, fileName: byId.get(id)! }));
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

/**
 * One preset of a several-preset export as it ran: its id and name, the folder it wrote into, and the settings and
 * names it exported with. Finishing the export writes into the same folder, even after a rename or a deletion.
 */
export interface BatchExportResumePreset extends BatchExportNamingPlan {
  readonly id: string;
  readonly name: string;
  readonly folderName: string;
}

export type BatchExportResume = BatchExportNamingPlan & {
  readonly destination: BatchExportDestination['kind'];
  /** Only a several-preset export records its presets; a record without them resumes as one export. */
  readonly presets?: readonly BatchExportResumePreset[];
};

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

/** Each exported photo's {position} as numbered over the whole catalogue. */
function catalogueSkuPositions(
  subjects: readonly NamedExportSubject[],
  namingContext: readonly NamedExportSubject[],
): readonly number[] {
  const catalogue = catalogueNamingSubjects(subjects, namingContext);
  const all = skuGroupPositions(catalogue);
  const byId = new Map(catalogue.map((subject, index) => [subject.id, all[index]!]));
  return subjects.map(subject => byId.get(subject.id)!);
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

function sameOutputSize(left: BatchExportSettings, right: BatchExportSettings): boolean {
  return resolveBatchExportLongEdgePx(left) === resolveBatchExportLongEdgePx(right)
    && (left.longEdgePreset === 'square') === (right.longEdgePreset === 'square');
}

export interface BatchExportNamePlanOptions {
  /** Keep each photo's catalogue sequence number and pad width (used for Export Changed). */
  readonly preserveCatalogueSequence?: boolean;
}

export function planConfiguredBatchExportNames(
  subjects: readonly NamedExportSubject[],
  projectName: string,
  settings: BatchExportSettings,
  previous?: BatchExportNamingPlan,
  namingContext?: readonly NamedExportSubject[],
  tokenValues?: BatchExportNameTokenValues,
  options?: BatchExportNamePlanOptions,
): BatchExportPlanEntry[] {
  const suffix = sanitizeBatchExportStem(settings.customSuffix ?? '');
  const parts = templateParts(settings);
  if (previous
    && previous.settings.format === settings.format
    && previous.settings.namingPattern === settings.namingPattern
    && (!batchExportUsesPrefix(settings.namingPattern) || previous.settings.customPrefix === settings.customPrefix)
    && sanitizeBatchExportStem(previous.settings.customSuffix ?? '') === suffix
    && (settings.namingPattern !== 'template' || previous.settings.nameTemplate === settings.nameTemplate)
    && previous.settings.folderTemplate === settings.folderTemplate
    // A size in the name follows the size settings, so a changed size plans afresh.
    && (parts === null || !templateUsesSize(parts) || sameOutputSize(previous.settings, settings))) {
    const namesById = new Map(previous.names.map(entry => [entry.id, entry.fileName]));
    const remaining = subjects.flatMap(({ id, title }) => {
      const fileName = namesById.get(id);
      return fileName ? [{ id, title, fileName }] : [];
    });
    if (remaining.length === subjects.length) return remaining;
  }
  const folderParts = folderTemplateParts(settings);
  if (folderParts) return planFolderedBatchExportNames(folderParts, subjects, projectName, settings, namingContext, tokenValues, options);
  const { namingPattern } = settings;
  // A template without {seq} names each photo the same whatever is selected, like the title patterns.
  // With preserveCatalogueSequence (Export Changed), sequence patterns and {seq} templates also project through
  // the full catalogue so re-exported photos keep their catalogue sequence numbers and pad width.
  const catalogueStable = options?.preserveCatalogueSequence === true
    || namingPattern === 'sku' || namingPattern === 'title' || namingPattern === 'prefix-title'
    || (parts !== null && !nameTemplateUsesToken(parts, 'seq'));
  const catalogue = namingContext && catalogueStable ? catalogueNamingSubjects(subjects, namingContext) : null;
  // A catalogue photo without a value would collide on an empty part, so then only the exported photos are planned.
  if (catalogue && (parts === null || batchExportTemplateValueGap(catalogue, settings, tokenValues) === null)) {
    const catalogueNames = planConfiguredBatchExportNames(catalogue, projectName, settings, undefined, undefined, tokenValues);
    const namesById = new Map(catalogueNames.map(entry => [entry.id, entry.fileName]));
    return subjects.map(({ id, title }) => ({ id, title, fileName: namesById.get(id)! }));
  }
  const extension = `.${exportExtension(settings.format)}`;
  const suffixPart = suffix ? `_${suffix}` : '';
  if (settings.namingPattern === 'sku') {
    return planSkuBatchExportNames(subjects, suffixPart + extension);
  }
  const padWidth = Math.max(3, String(subjects.length).length);
  // Only a template that uses {position} groups by SKU here, so every other plan runs main's code unchanged.
  // With a catalogue, a photo's {position} is its place in the whole catalogue, not in this export.
  const positions = parts && nameTemplateUsesToken(parts, 'position')
    ? (namingContext ? catalogueSkuPositions(subjects, namingContext) : skuGroupPositions(subjects))
    : null;
  return decollideExportStems(
    subjects.map((subject, index) => ({
      id: subject.id,
      title: subject.title,
      stem: (parts
        ? templateStem(parts, subject, projectName, index + 1, padWidth, tokenValues, positions?.[index])
        : buildStem(subject.title, projectName, String(index + 1).padStart(padWidth, '0'), settings)) + suffixPart,
    })),
    extension,
  );
}
