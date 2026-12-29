import { exportExtension } from '@/lib/export/exportFormats';
import { fitExportFileName } from '@/lib/export/fitExportFileName';

import {
  batchExportBaseName,
  decollideExportStems,
  exportNameKey,
  reserveExportFileName,
  sanitizeBatchExportStem,
  type BatchExportPlanEntry,
  type NamedExportSubject,
} from './batchExportNames';
import type { ExportDirectoryWrittenNames, ExportWrittenNames } from './exportRecord/exportChanged';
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
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\s]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^[._-]+|[._-]+$/gu, '')
    .slice(0, 120)
    // The cut above counts UTF-16 units and can split an emoji, leaving half of it to become U+FFFD on disk.
    .replace(/[\uD800-\uDBFF]$/u, '');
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
    const primary = fitExportFileName(stem, '', extension);
    const key = exportNameKey(primary);
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      return primary;
    }
  }
  if (preferredPosition !== undefined && preferredPosition >= 2) {
    const positioned = fitExportFileName(stem, `_${preferredPosition.toString()}`, extension);
    const key = exportNameKey(positioned);
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      return positioned;
    }
  }
  for (let suffix = minimumSuffix; ; suffix += 1) {
    const candidate = fitExportFileName(stem, `_${suffix.toString()}`, extension);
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
    const primary = fitExportFileName(first.stem, '', extension);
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
    fileName: fileNames[index] ?? fitExportFileName(batchExportBaseName(subject.title), '', extension),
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

/**
 * One photo's stem in three pieces, `head + keep + after`, as {@link fitExportFileName} takes them. Fitting to the
 * byte limit never trims `keep`, the sequence number, so two photos never fit to one name and a planner counting
 * through sequence numbers always reaches a free one. `after` is what follows the number, with the custom suffix.
 */
interface StemParts {
  readonly head: string;
  readonly keep: string;
  readonly after: string;
}

/**
 * Literal template text can hold anything, so the rendered stem goes through the same cleaning as every name. The
 * number kept is the last {seq}: what is rendered from it on starts with digits, which the cleaning leaves alone, so
 * the cleaned stem ends with exactly that part cleaned. A stem that does not (no {seq}) keeps nothing.
 */
function templateStemParts(
  parts: readonly NameTemplatePart[],
  subject: NamedExportSubject,
  projectName: string,
  sequence: number,
  seqDigits: number,
  values: BatchExportNameTokenValues | undefined,
  position: number | undefined,
): StemParts {
  const size = values?.outputSizes?.get(subject.id);
  const look = knownLook(values);
  const templateValues = {
    title: batchExportBaseName(subject.title),
    sku: skuOrTitleStem(subject),
    project: batchExportBaseName(projectName),
    seq: sequence,
    seqDigits,
    ...(position === undefined ? {} : { position }),
    ...(look === undefined ? {} : { look }),
    ...(size ? { width: size.width, height: size.height } : {}),
  };
  const stem = escapeWindowsReservedStem(sanitizeBatchExportStem(renderNameTemplate(parts, templateValues))) || 'document';
  let lastSeq = -1;
  parts.forEach((part, index) => { if (part.kind === 'token' && part.token === 'seq') lastSeq = index; });
  const whole = { head: stem, keep: '', after: '' };
  if (lastSeq < 0) return whole;
  const keep = renderNameTemplate(parts.slice(lastSeq, lastSeq + 1), templateValues);
  const tail = sanitizeBatchExportStem(renderNameTemplate(parts.slice(lastSeq), templateValues));
  if (!keep || !tail.startsWith(keep) || !stem.endsWith(tail)) return whole;
  return { head: stem.slice(0, stem.length - tail.length), keep, after: tail.slice(keep.length) };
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
    const folderOptions = options?.lastWrittenNames
      ? { ...options, recordFolder: options.recordFolder ? `${options.recordFolder}/${folder}` : folder }
      : options;
    const names = planConfiguredBatchExportNames(
      members, projectName, flat, undefined, namingContext ? context : undefined, tokenValues, folderOptions,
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
): StemParts {
  const safeTitle = batchExportBaseName(title);
  const safeProject = batchExportBaseName(projectName);
  const safePrefix = batchExportBaseName(settings.customPrefix || DEFAULT_BATCH_EXPORT_SETTINGS.customPrefix);

  switch (settings.namingPattern) {
    case 'project-seq':
      return { head: safeProject, keep: `_${sequenceLabel}`, after: '' };
    case 'title-seq':
      return { head: safeTitle, keep: `_${sequenceLabel}`, after: '' };
    case 'prefix-title':
      return { head: `${safePrefix}_${safeTitle}`, keep: '', after: '' };
    case 'prefix-seq':
      return { head: safePrefix, keep: `_${sequenceLabel}`, after: '' };
    case 'sku':
    case 'title':
    case 'template':
      return { head: safeTitle, keep: '', after: '' };
  }
}

/** The configured pattern's stem for one photo at sequence number `sequence`, with the custom suffix kept. */
function plannedStemParts(
  subject: NamedExportSubject,
  projectName: string,
  settings: BatchExportSettings,
  parts: readonly NameTemplatePart[] | null,
  suffixPart: string,
  sequence: number,
  seqDigits: number,
  values: BatchExportNameTokenValues | undefined,
  position: number | undefined,
): StemParts {
  const { head, keep, after } = parts
    ? templateStemParts(parts, subject, projectName, sequence, seqDigits, values, position)
    : buildStem(subject.title, projectName, String(sequence).padStart(seqDigits, '0'), settings);
  return { head, keep, after: after + suffixPart };
}

function usesSequence(settings: BatchExportSettings, parts: readonly NameTemplatePart[] | null): boolean {
  return settings.namingPattern === 'project-seq'
    || settings.namingPattern === 'title-seq'
    || settings.namingPattern === 'prefix-seq'
    || (parts !== null && nameTemplateUsesToken(parts, 'seq'));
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
  /**
   * Last written file names from the project's export record, grouped by normalized directory path
   * (used on Export Changed so previously exported photos keep their exact file names even when an earlier
   * export left photos out or the sort order changed, and unexported photos never collide with another photo's file).
   */
  readonly lastWrittenNames?: ExportWrittenNames;
  /** Preset folder prefix (`Large`, `Thumb`, …) for matching per-size entries in `lastWrittenNames`. */
  readonly recordFolder?: string;
}

interface RecordedNameMatch {
  readonly seq?: number;
  readonly seqDigits?: number;
}

const COLLISION_SUFFIX_RE = /^(.*) \(([0-9]+)\)$/u;
const DIGITS_ONLY_RE = /^[0-9]+$/u;
const TRAILING_SEQ_RE = /_([0-9]+)$/u;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function matchRecordedTemplate(
  coreStem: string,
  parts: readonly NameTemplatePart[],
  subject: NamedExportSubject,
  projectName: string,
  values: BatchExportNameTokenValues | undefined,
): RecordedNameMatch | null {
  const size = values?.outputSizes?.get(subject.id);
  if (templateUsesSize(parts) && !size) return null;
  const look = knownLook(values);
  if (nameTemplateUsesToken(parts, 'look') && look === undefined) return null;
  const haystack = exportNameKey([
    ...parts.flatMap(part => part.kind === 'text' ? [part.text] : []),
    subject.title,
    subject.product?.sku ?? '',
    subject.product?.handle ?? '',
    projectName,
    look ?? '',
  ].join(' '));
  let seqMarker = 'zxqseq0';
  while (haystack.includes(seqMarker)) seqMarker += 'x';
  let posMarker = 'zxqpos0';
  while (haystack.includes(posMarker)) posMarker += 'x';
  const rendered = parts.map(part => {
    if (part.kind === 'text') return part.text;
    switch (part.token) {
      case 'title': return batchExportBaseName(subject.title);
      case 'sku': return skuOrTitleStem(subject);
      case 'project': return batchExportBaseName(projectName);
      case 'seq': return seqMarker;
      case 'position': return posMarker;
      case 'look': return look ?? '';
      case 'width': return size ? String(size.width) : '';
      case 'height': return size ? String(size.height) : '';
    }
  }).join('');
  const skeleton = exportNameKey(escapeWindowsReservedStem(sanitizeBatchExportStem(rendered)) || 'document');
  const pattern = escapeRegExp(skeleton).replaceAll(seqMarker, '([0-9]+)').replaceAll(posMarker, '[0-9]+');
  const match = new RegExp(`^${pattern}$`, 'u').exec(exportNameKey(coreStem));
  if (!match) return null;
  if (!nameTemplateUsesToken(parts, 'seq')) return {};
  const digits = match[1];
  if (!digits) return null;
  for (let index = 2; index < match.length; index += 1) {
    if (match[index] !== digits) return null;
  }
  return { seq: Number(digits), seqDigits: digits.length };
}

function matchRecordedName(
  fileName: string,
  subject: NamedExportSubject,
  projectName: string,
  settings: BatchExportSettings,
  parts: readonly NameTemplatePart[] | null,
  suffixPart: string,
  extension: string,
  values: BatchExportNameTokenValues | undefined,
  position?: number,
): RecordedNameMatch | null {
  if (!exportNameKey(fileName).endsWith(exportNameKey(extension))) return null;
  const rawStem = fileName.slice(0, fileName.length - extension.length);
  return matchFullRecordedName(rawStem, subject, projectName, settings, parts, suffixPart, values)
    ?? matchFittedRecordedName(fileName, rawStem, subject, projectName, settings, parts, suffixPart, extension, values, position);
}

const FITTED_NAME_MIN_BYTES = 255 - 3;
const UTF8 = new TextEncoder();

/**
 * A name the planner trimmed to the 255-byte limit no longer holds the whole title, so the rules in
 * {@link matchFullRecordedName} miss it. It is this photo's when planning the photo again, at the sequence number the
 * name carries (one of its digit runs) and with the collision mark it carries, gives the same name. Only a name within
 * a UTF-8 character of the limit can have been trimmed.
 */
function matchFittedRecordedName(
  fileName: string,
  rawStem: string,
  subject: NamedExportSubject,
  projectName: string,
  settings: BatchExportSettings,
  parts: readonly NameTemplatePart[] | null,
  suffixPart: string,
  extension: string,
  values: BatchExportNameTokenValues | undefined,
  position: number | undefined,
): RecordedNameMatch | null {
  if (UTF8.encode(fileName).length < FITTED_NAME_MIN_BYTES) return null;
  const key = exportNameKey(fileName);
  const tags = [''];
  const collision = COLLISION_SUFFIX_RE.exec(rawStem);
  if (collision) tags.push(` (${collision[2]!})`);
  const sequenced = usesSequence(settings, parts);
  const numbered = sequenced || settings.namingPattern === 'sku';
  const digitRuns: (string | undefined)[] = numbered ? [...new Set(rawStem.match(/[0-9]+/gu) ?? [])] : [undefined];
  if (settings.namingPattern === 'sku') digitRuns.unshift(undefined);
  for (const tag of tags) {
    for (const digits of digitRuns) {
      let planned: string;
      if (settings.namingPattern === 'sku') {
        // The 'sku' pattern's names: `stem`, or `stem_<n>`, with the suffix kept (planSkuBatchExportNames).
        if (tag) continue;
        planned = fitExportFileName(skuOrTitleStem(subject), digits === undefined ? '' : `_${digits}`, suffixPart + extension);
      } else {
        const sequence = digits === undefined ? 0 : Number(digits);
        if (!Number.isSafeInteger(sequence)) continue;
        const { head, keep, after } = plannedStemParts(
          subject, projectName, settings, parts, suffixPart, sequence, digits?.length ?? 0, values, position,
        );
        planned = fitExportFileName(head, tag, extension, keep, after);
      }
      if (exportNameKey(planned) !== key) continue;
      return sequenced && digits !== undefined ? { seq: Number(digits), seqDigits: digits.length } : {};
    }
  }
  return null;
}

/** The recorded stem (without extension) is the pattern's whole stem for this photo, perhaps with a ` (n)` mark. */
function matchFullRecordedName(
  rawStem: string,
  subject: NamedExportSubject,
  projectName: string,
  settings: BatchExportSettings,
  parts: readonly NameTemplatePart[] | null,
  suffixPart: string,
  values: BatchExportNameTokenValues | undefined,
): RecordedNameMatch | null {
  const candidates = [rawStem];
  const collision = COLLISION_SUFFIX_RE.exec(rawStem);
  if (collision) candidates.push(collision[1]!);
  const normSuffix = exportNameKey(suffixPart);
  for (const candidate of candidates) {
    let coreStem = candidate;
    if (suffixPart) {
      if (!exportNameKey(candidate).endsWith(normSuffix)) continue;
      coreStem = candidate.slice(0, candidate.length - suffixPart.length);
    }
    const normCore = exportNameKey(coreStem);
    switch (settings.namingPattern) {
      case 'project-seq': {
        const prefix = exportNameKey(`${batchExportBaseName(projectName)}_`);
        if (normCore.startsWith(prefix)) {
          const digits = normCore.slice(prefix.length);
          if (DIGITS_ONLY_RE.test(digits)) return { seq: Number(digits), seqDigits: digits.length };
        }
        break;
      }
      case 'prefix-seq': {
        const safePrefix = batchExportBaseName(settings.customPrefix || DEFAULT_BATCH_EXPORT_SETTINGS.customPrefix);
        const prefix = exportNameKey(`${safePrefix}_`);
        if (normCore.startsWith(prefix)) {
          const digits = normCore.slice(prefix.length);
          if (DIGITS_ONLY_RE.test(digits)) return { seq: Number(digits), seqDigits: digits.length };
        }
        break;
      }
      case 'title-seq': {
        const prefix = exportNameKey(`${batchExportBaseName(subject.title)}_`);
        if (normCore.startsWith(prefix)) {
          const digits = normCore.slice(prefix.length);
          if (DIGITS_ONLY_RE.test(digits)) return { seq: Number(digits), seqDigits: digits.length };
        }
        break;
      }
      case 'title':
        if (normCore === exportNameKey(batchExportBaseName(subject.title))) return {};
        break;
      case 'prefix-title': {
        const safePrefix = batchExportBaseName(settings.customPrefix || DEFAULT_BATCH_EXPORT_SETTINGS.customPrefix);
        if (normCore === exportNameKey(`${safePrefix}_${batchExportBaseName(subject.title)}`)) return {};
        break;
      }
      case 'sku': {
        const base = exportNameKey(skuOrTitleStem(subject));
        if (normCore === base || (normCore.startsWith(`${base}_`) && DIGITS_ONLY_RE.test(normCore.slice(base.length + 1)))) {
          return {};
        }
        break;
      }
      case 'template': {
        if (!parts) break;
        const matched = matchRecordedTemplate(coreStem, parts, subject, projectName, values);
        if (matched) return matched;
        break;
      }
    }
  }
  return null;
}

function extractTitleSeqNumber(fileName: string, suffixPart: string, extension: string): RecordedNameMatch | null {
  if (!exportNameKey(fileName).endsWith(exportNameKey(extension))) return null;
  let stem = fileName.slice(0, fileName.length - extension.length);
  const collision = COLLISION_SUFFIX_RE.exec(stem);
  if (collision) stem = collision[1]!;
  if (suffixPart) {
    if (!exportNameKey(stem).endsWith(exportNameKey(suffixPart))) return null;
    stem = stem.slice(0, stem.length - suffixPart.length);
  }
  const match = TRAILING_SEQ_RE.exec(stem);
  return match ? { seq: Number(match[1]!), seqDigits: match[1]!.length } : null;
}

function planWithLastWrittenNames(
  dirRecord: ExportDirectoryWrittenNames,
  subjects: readonly NamedExportSubject[],
  projectName: string,
  settings: BatchExportSettings,
  parts: readonly NameTemplatePart[] | null,
  suffixPart: string,
  extension: string,
  namingContext: readonly NamedExportSubject[] | undefined,
  tokenValues: BatchExportNameTokenValues | undefined,
  options: BatchExportNamePlanOptions,
): BatchExportPlanEntry[] {
  const assigned = new Map<string, string>();
  const usedKeys = new Set<string>();
  const positions = parts && nameTemplateUsesToken(parts, 'position')
    ? (namingContext ? catalogueSkuPositions(subjects, namingContext) : skuGroupPositions(subjects))
    : null;
  for (const [index, subject] of subjects.entries()) {
    const recorded = dirRecord.byPhoto.get(subject.id);
    if (!recorded) continue;
    for (const fileName of recorded) {
      const key = exportNameKey(fileName);
      // A name another photo also wrote may hold that photo's file (see `sharedNames`), so it is never reused.
      if (dirRecord.latestOwnerByName.get(key) !== subject.id || dirRecord.sharedNames.has(key) || usedKeys.has(key)) continue;
      if (matchRecordedName(fileName, subject, projectName, settings, parts, suffixPart, extension, tokenValues, positions?.[index])) {
        assigned.set(subject.id, fileName);
        usedKeys.add(key);
        break;
      }
    }
  }
  if (assigned.size === subjects.length) {
    return subjects.map(({ id, title }) => ({ id, title, fileName: assigned.get(id)! }));
  }

  const isOccupiedByOther = (key: string, subjectId: string): boolean => {
    const owner = dirRecord.latestOwnerByName.get(key);
    return owner !== undefined && (owner !== subjectId || dirRecord.sharedNames.has(key));
  };
  /** Every name this photo may not take: planned for another photo here, or another photo's file on disk. */
  const blockedFor = (subjectId: string): Set<string> => {
    const blocked = new Set(usedKeys);
    for (const nameKey of dirRecord.latestOwnerByName.keys()) {
      if (isOccupiedByOther(nameKey, subjectId)) blocked.add(nameKey);
    }
    return blocked;
  };
  if (usesSequence(settings, parts)) {
    const knownSubjects = new Map<string, NamedExportSubject>();
    for (const subject of namingContext ?? []) knownSubjects.set(subject.id, subject);
    for (const subject of subjects) knownSubjects.set(subject.id, subject);
    let maxSeq = 0;
    let maxDigits = 0;
    for (const [photoId, fileNames] of dirRecord.byPhoto) {
      const known = knownSubjects.get(photoId);
      for (const fileName of fileNames) {
        let matched: RecordedNameMatch | null = null;
        if (settings.namingPattern === 'project-seq' || settings.namingPattern === 'prefix-seq') {
          matched = matchRecordedName(fileName, { id: photoId, title: '' }, projectName, settings, parts, suffixPart, extension, tokenValues);
        } else if (known) {
          matched = matchRecordedName(fileName, known, projectName, settings, parts, suffixPart, extension, tokenValues);
        } else if (settings.namingPattern === 'title-seq') {
          matched = extractTitleSeqNumber(fileName, suffixPart, extension);
        }
        if (matched?.seq !== undefined && Number.isSafeInteger(matched.seq)) {
          if (matched.seq > maxSeq) maxSeq = matched.seq;
          if ((matched.seqDigits ?? 0) > maxDigits) maxDigits = matched.seqDigits ?? 0;
        }
      }
    }
    if (maxSeq > 0) {
      const unreusedCount = subjects.length - assigned.size;
      const catalogue = namingContext ? catalogueNamingSubjects(subjects, namingContext) : subjects;
      const padWidth = Math.max(3, String(catalogue.length).length, maxDigits, String(maxSeq + unreusedCount).length);
      let nextSeq = maxSeq + 1;
      for (const [index, subject] of subjects.entries()) {
        if (assigned.has(subject.id)) continue;
        const tried = new Set<string>();
        for (; ; nextSeq += 1) {
          const { head, keep, after } = plannedStemParts(
            subject, projectName, settings, parts, suffixPart, nextSeq, padWidth, tokenValues, positions?.[index],
          );
          const candidate = fitExportFileName(head, '', extension, keep, after);
          const key = exportNameKey(candidate);
          if (tried.has(key)) {
            // A name seen twice means fitting cut the number off, so counting on would never reach a free name:
            // mark this one ` (2)`, ` (3)`… instead, which fitting never cuts.
            const unique = reserveExportFileName(head, extension, blockedFor(subject.id), undefined, keep, after);
            assigned.set(subject.id, unique);
            usedKeys.add(exportNameKey(unique));
            nextSeq += 1;
            break;
          }
          tried.add(key);
          if (!usedKeys.has(key) && !isOccupiedByOther(key, subject.id)) {
            assigned.set(subject.id, candidate);
            usedKeys.add(key);
            nextSeq += 1;
            break;
          }
        }
      }
      return subjects.map(({ id, title }) => ({ id, title, fileName: assigned.get(id)! }));
    }
  }

  const fallbackOptions = options.preserveCatalogueSequence ? { preserveCatalogueSequence: true } as const : undefined;
  const fallback = planConfiguredBatchExportNames(
    subjects, projectName, settings, undefined, namingContext, tokenValues, fallbackOptions,
  );
  const fallbackById = new Map(fallback.map(entry => [entry.id, entry.fileName]));
  for (const subject of subjects) {
    if (assigned.has(subject.id)) continue;
    const planned = fallbackById.get(subject.id)!;
    const key = exportNameKey(planned);
    if (!usedKeys.has(key) && !isOccupiedByOther(key, subject.id)) {
      assigned.set(subject.id, planned);
      usedKeys.add(key);
    } else {
      const blocked = blockedFor(subject.id);
      const dot = planned.lastIndexOf('.');
      const stem = dot >= 0 ? planned.slice(0, dot) : planned;
      const ext = dot >= 0 ? planned.slice(dot) : '';
      const unique = reserveExportFileName(stem, ext, blocked);
      assigned.set(subject.id, unique);
      usedKeys.add(exportNameKey(unique));
    }
  }
  return subjects.map(({ id, title }) => ({ id, title, fileName: assigned.get(id)! }));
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
  const extension = `.${exportExtension(settings.format)}`;
  const suffixPart = suffix ? `_${suffix}` : '';
  if (options?.lastWrittenNames && options.lastWrittenNames.size > 0) {
    const dirKey = options.recordFolder ? exportNameKey(options.recordFolder) : '';
    const dirRecord = options.lastWrittenNames.get(dirKey);
    if (dirRecord && dirRecord.byPhoto.size > 0) {
      return planWithLastWrittenNames(
        dirRecord, subjects, projectName, settings, parts, suffixPart, extension, namingContext, tokenValues, options,
      );
    }
  }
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
    subjects.map((subject, index) => {
      const { head, keep, after } = plannedStemParts(
        subject, projectName, settings, parts, suffixPart, index + 1, padWidth, tokenValues, positions?.[index],
      );
      return { id: subject.id, title: subject.title, addedAt: subject.addedAt, stem: head, keep, after };
    }),
    extension,
  );
}
