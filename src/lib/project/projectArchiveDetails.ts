/**
 * The parts of a project backup beyond its photos: Instructions for Ask, saved decisions, how the photo grid is shown,
 * saved looks, and each photo's product details and product group. Every part is optional in the manifest and is read
 * by itself, so one unreadable part is counted and left out while the rest of the project still comes back.
 *
 * The types name every field written here, and the readers copy only those. `record` holds the few fields copied without
 * being read; `projectArchiveRecord.ts` names them, and every other field stays home.
 */

import { isRecord } from '@/lib/guards';
import { MAX_LOOK_TEXT_BYTES, validLookText } from '@/lib/library/lookText';
import {
  isProductFamilyOverride,
  isValidProductMetadata,
  photoHasOwnEdit,
  projectBriefStorageError,
  projectDecisionsStorageError,
} from '@/lib/library/libraryRecordGuards';
export { photoHasOwnEdit };
import { archiveRecordOf, parseArchiveRecord, remapPhotoId, type ProjectArchiveRecord } from './projectArchiveRecord';
import type {
  LibraryDocumentProductMetadata,
  LibraryDocumentRef,
  LibraryProductFamilyOverride,
  LibraryProject,
  LibraryProjectBriefV1,
  LibraryProjectDecisionV1,
} from '@/lib/library/types';

/**
 * Raised when a new part is added. The archive `version` stays 1, because builds from before this number refuse any
 * other version but ignore fields they do not know. A higher number than this build knows opens, and the person is told.
 */
export const PROJECT_ARCHIVE_DETAILS_VERSION = 1;

export const PROJECT_ARCHIVE_LOOK_LIMITS = Object.freeze({
  maxLooks: 24,
  maxNameChars: 80,
  /** All look texts together, in characters: restored looks wait in this browser's small settings storage. */
  maxTotalChars: 400_000,
});

/** The latest instant a `Date` can hold; a later one makes date formatting throw. */
export const MAX_ARCHIVE_TIME = 8_640_000_000_000_000;

export interface ProjectArchiveView {
  readonly sort?: 'added' | 'capture' | 'rating' | 'title';
  readonly size?: 0 | 1 | 2;
  readonly square?: boolean;
  readonly groupByProduct?: boolean;
}

/** A saved look's settings as the text of a look file: no sample pictures, photo names or proof. */
export interface ProjectArchiveLook {
  readonly name: string;
  readonly text: string;
}

export type ProjectArchiveDecision = Omit<LibraryProjectDecisionV1, 'id'>;

export interface ProjectArchiveProjectDetails {
  brief?: LibraryProjectBriefV1;
  decisions?: ProjectArchiveDecision[];
  view?: ProjectArchiveView;
  looks?: ProjectArchiveLook[];
  record?: ProjectArchiveRecord;
}

export interface ProjectArchiveDocumentDetails {
  product?: LibraryDocumentProductMetadata;
  productFamily?: LibraryProductFamilyOverride;
  record?: ProjectArchiveRecord;
}

/** What a backup file held that this build could not read. */
export interface ProjectArchiveUnread {
  /** `older` files hold none of these parts; `newer` ones may hold parts this build does not know. */
  readonly source: 'older' | 'current' | 'newer';
  brief: boolean;
  decisions: number;
  view: boolean;
  looks: number;
  products: number;
  families: number;
  /** Star ratings and flags. */
  marks: number;
  /** Other record fields. */
  fields: number;
  /** The backup was made without some of the project's saved looks. */
  looksLeftOut?: boolean;
}

export function emptyUnread(detailsVersion: unknown): ProjectArchiveUnread {
  const source = detailsVersion === undefined ? 'older'
    : typeof detailsVersion === 'number' && detailsVersion <= PROJECT_ARCHIVE_DETAILS_VERSION ? 'current' : 'newer';
  return { source, brief: false, decisions: 0, view: false, looks: 0, products: 0, families: 0, marks: 0, fields: 0 };
}

// ── Writing ──────────────────────────────────────────────────────────────────

export function projectDetailsForArchive(
  project: LibraryProject,
  extra: Pick<ProjectArchiveProjectDetails, 'view' | 'looks'> = {},
): ProjectArchiveProjectDetails {
  const { brief, decisions } = project;
  const { record } = archiveRecordOf('project', project);
  return {
    ...(brief ? { brief: { objective: brief.objective, keep: [...brief.keep], avoid: [...brief.avoid], successChecks: [...brief.successChecks], updatedAt: brief.updatedAt } } : {}),
    ...(decisions?.length ? { decisions: decisions.map(({ at, verdict, note }) => ({ at, verdict, note })) } : {}),
    ...(extra.view ? { view: pickView(extra.view) } : {}),
    ...(extra.looks?.length ? { looks: extra.looks.map(({ name, text }) => ({ name, text })) } : {}),
    ...(record ? { record } : {}),
  };
}

export function documentDetailsForArchive(ref: LibraryDocumentRef): ProjectArchiveDocumentDetails {
  const { record } = archiveRecordOf('document', ref);
  return {
    ...(ref.product ? { product: pickProduct(ref.product) } : {}),
    ...(ref.productFamily ? { productFamily: pickFamily(ref.productFamily) } : {}),
    ...(record ? { record } : {}),
  };
}

/** Splits looks into those a backup can hold and the names of those it cannot. */
export function looksWithinArchiveLimits(looks: readonly ProjectArchiveLook[]): { kept: ProjectArchiveLook[]; leftOut: string[] } {
  const kept: ProjectArchiveLook[] = [];
  const leftOut: string[] = [];
  let chars = 0;
  for (const look of looks) {
    if (kept.length < PROJECT_ARCHIVE_LOOK_LIMITS.maxLooks
      && chars + look.text.length <= PROJECT_ARCHIVE_LOOK_LIMITS.maxTotalChars && isArchiveLook(look)) {
      chars += look.text.length;
      kept.push({ name: look.name, text: look.text });
    } else leftOut.push(look.name);
  }
  return { kept, leftOut };
}

// ── Reading ──────────────────────────────────────────────────────────────────

export function parseProjectDetails(project: Record<string, unknown>, unread: ProjectArchiveUnread): ProjectArchiveProjectDetails {
  const details: ProjectArchiveProjectDetails = {};
  if (project.brief !== undefined) {
    const brief = parseBrief(project.brief);
    if (brief) details.brief = brief;
    else unread.brief = true;
  }
  if (project.decisions !== undefined) {
    const rows = Array.isArray(project.decisions) ? project.decisions as unknown[] : null;
    const decisions = (rows ?? []).flatMap((row) => {
      const decision = parseDecision(row);
      return decision ? [decision] : [];
    }).slice(-MAX_DECISIONS);
    unread.decisions = rows ? rows.length - decisions.length : 1;
    if (decisions.length > 0) details.decisions = decisions;
  }
  if (project.view !== undefined) {
    const view = isRecord(project.view) ? pickView(project.view) : {};
    if (Object.keys(view).length > 0) details.view = view;
    else unread.view = true;
  }
  if (project.looks !== undefined) {
    const rows = Array.isArray(project.looks) ? project.looks as unknown[] : null;
    const { kept } = looksWithinArchiveLimits((rows ?? []).filter(isLookShape));
    unread.looks = rows ? rows.length - kept.length : 1;
    if (kept.length > 0) details.looks = kept;
  }
  if (project.looksLeftOut === true) unread.looksLeftOut = true;
  const { record, leftOut } = parseArchiveRecord('project', project.record);
  if (record) details.record = record;
  unread.fields += leftOut;
  return details;
}

export function parseDocumentDetails(document: Record<string, unknown>, unread: ProjectArchiveUnread): ProjectArchiveDocumentDetails {
  const details: ProjectArchiveDocumentDetails = {};
  if (document.product !== undefined) {
    const product = isRecord(document.product) ? pickProduct(document.product) : null;
    if (isValidProductMetadata(product)) details.product = product;
    else unread.products += 1;
  }
  if (document.productFamily !== undefined) {
    const family = isRecord(document.productFamily) ? pickFamily(document.productFamily) : null;
    if (isProductFamilyOverride(family)) details.productFamily = family;
    else unread.families += 1;
  }
  const { record, leftOut } = parseArchiveRecord('document', document.record);
  if (record) details.record = record;
  unread.fields += leftOut;
  return details;
}

/** The photo's product group, following the photo it is named after to that photo's new id. */
export function remapProductFamily(
  family: LibraryProductFamilyOverride,
  newIds: ReadonlyMap<string, string>,
): LibraryProductFamilyOverride {
  if (family.kind !== 'family') return family;
  const moved = { ...family, id: remapPhotoId(family.id, newIds) };
  return isProductFamilyOverride(moved) ? moved : family;
}

const MAX_DECISIONS = 24;

function pickView(value: { readonly [Key in keyof ProjectArchiveView]?: unknown }): ProjectArchiveView {
  const { sort, size, square, groupByProduct } = value;
  return {
    ...(sort === 'added' || sort === 'capture' || sort === 'rating' || sort === 'title' ? { sort } : {}),
    ...(size === 0 || size === 1 || size === 2 ? { size } : {}),
    ...(typeof square === 'boolean' ? { square } : {}),
    ...(typeof groupByProduct === 'boolean' ? { groupByProduct } : {}),
  };
}

function pickProduct(value: { readonly [Key in keyof LibraryDocumentProductMetadata]?: unknown }): LibraryDocumentProductMetadata {
  const { sku, handle, title, imagePosition } = value;
  return {
    ...(sku !== undefined ? { sku } : {}),
    ...(handle !== undefined ? { handle } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(imagePosition !== undefined ? { imagePosition } : {}),
  } as LibraryDocumentProductMetadata;
}

function pickFamily(value: { readonly kind?: unknown; readonly id?: unknown; readonly label?: unknown }): LibraryProductFamilyOverride {
  return (value.kind === 'loose' ? { kind: 'loose' } : { kind: value.kind, id: value.id, label: value.label }) as LibraryProductFamilyOverride;
}

/** Whole or not at all: instructions with a line missing could tell Ask the opposite of what the person wrote. */
function parseBrief(value: unknown): LibraryProjectBriefV1 | null {
  if (!isRecord(value)) return null;
  const brief = { objective: value.objective, keep: value.keep, avoid: value.avoid, successChecks: value.successChecks, updatedAt: value.updatedAt };
  return isArchiveTime(brief.updatedAt) && projectBriefStorageError(brief) === null ? brief as LibraryProjectBriefV1 : null;
}

function parseDecision(value: unknown): ProjectArchiveDecision | null {
  if (!isRecord(value) || !isArchiveTime(value.at)) return null;
  const decision = { id: 'archived', at: value.at, verdict: value.verdict, note: value.note };
  if (projectDecisionsStorageError([decision]) !== null) return null;
  return { at: decision.at, verdict: decision.verdict as ProjectArchiveDecision['verdict'], note: decision.note as string };
}

function isLookShape(value: unknown): value is ProjectArchiveLook {
  return isRecord(value) && typeof value.name === 'string' && typeof value.text === 'string';
}

/** A look with engine-written steps holds their program text, and a file from someone else must not bring a program. */
function isArchiveLook({ name, text }: ProjectArchiveLook): boolean {
  return name.trim().length > 0 && name.length <= PROJECT_ARCHIVE_LOOK_LIMITS.maxNameChars
    && text.length <= MAX_LOOK_TEXT_BYTES && validLookText(text) && !hasWrittenSteps(text);
}

function hasWrittenSteps(validLookText: string): boolean {
  const { artifact } = JSON.parse(validLookText) as { artifact?: unknown };
  return isRecord(artifact) && artifact.capabilities !== undefined;
}

export function isArchiveTime(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= MAX_ARCHIVE_TIME;
}
