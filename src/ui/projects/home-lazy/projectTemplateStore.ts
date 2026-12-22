/**
 * Project templates: a project's setup without its photos, kept in this browser's localStorage and nowhere else.
 *
 * - A look and a brand kit are held by reference (ids plus the name last seen). The look itself stays with the project
 *   that owns it, so deleting that project for good takes the look with it and the template says it is gone.
 * - No photo, thumbnail, file name, folder grant or schedule is ever stored here.
 * - Bounded, and read row by row. A row this version cannot read is written back untouched by every save, so an older
 *   tab never drops what a newer one stored.
 * - Nothing that leaves the device (Cloud backup, project files, Ask) reads this key.
 */
import { isRecord } from '@/lib/guards';
import {
  MAX_PROJECT_BRIEF_LINES, MAX_PROJECT_BRIEF_LINE_CHARS, MAX_PROJECT_BRIEF_OBJECTIVE_CHARS,
} from '@/lib/library/libraryRecordGuards';
import { localStorageOrNull } from '@/lib/library/localRecordList';
import { projectStartKey } from '@/lib/library/projectsHomePrefs';
import type { LibraryProject, ProjectColorTag } from '@/lib/library/types';

export const PROJECT_TEMPLATES_STORAGE_KEY = 'gimpshop.projectTemplates.v1';

export const PROJECT_TEMPLATE_LIMITS = Object.freeze({
  maxTemplates: 40, maxNameChars: 60, maxLooks: 8, maxExportPresets: 24, maxStoreChars: 400_000, maxIdChars: 256, maxLabelChars: 120,
});

export interface ProjectSetupLook {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly methodId: string;
  readonly name: string;
}

/** Instructions for Ask, without the time they were written. */
export interface ProjectSetupInstructions {
  readonly objective: string;
  readonly keep: readonly string[];
  readonly avoid: readonly string[];
  readonly successChecks: readonly string[];
}

export interface ProjectSetupGrid {
  readonly sort: 'added' | 'capture' | 'rating' | 'title';
  /** 0 small, 1 medium, 2 large. */
  readonly size: 0 | 1 | 2;
  /** Null leaves the square-tile choice to the photos, as a new project does. */
  readonly square: boolean | null;
  readonly groupByProduct: boolean;
}

export interface NamedRef { readonly id: string; readonly name: string }

export interface ProjectSetupV1 {
  readonly looks: readonly ProjectSetupLook[];
  readonly brandKit: NamedRef | null;
  readonly instructions: ProjectSetupInstructions | null;
  readonly grid: ProjectSetupGrid | null;
  readonly colorTag: ProjectColorTag | null;
  readonly exportPresets: readonly NamedRef[];
}

export interface ProjectTemplateV1 {
  readonly v: 1;
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly setup: ProjectSetupV1;
}

/** The look and kit a project was started with, offered on its page until used or dismissed. */
export interface ProjectStartV1 { readonly v: 1; readonly from: string; readonly looks: readonly ProjectSetupLook[]; readonly brandKit: NamedRef | null }

export const EMPTY_PROJECT_SETUP: ProjectSetupV1 = Object.freeze({
  looks: [], brandKit: null, instructions: null, grid: null, colorTag: null, exportPresets: [],
});

const COLORS: readonly ProjectColorTag[] = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'gray'];
const SORTS: readonly ProjectSetupGrid['sort'][] = ['added', 'capture', 'rating', 'title'];

const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;
const time = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function parseNamedRef(value: unknown): NamedRef | null {
  return isRecord(value) && text(value.id, PROJECT_TEMPLATE_LIMITS.maxIdChars) && text(value.name, PROJECT_TEMPLATE_LIMITS.maxLabelChars)
    ? { id: value.id, name: value.name } : null;
}

function parseLook(value: unknown): ProjectSetupLook | null {
  if (!isRecord(value) || !text(value.projectId, PROJECT_TEMPLATE_LIMITS.maxIdChars) || !time(value.projectCreatedAt)
    || !text(value.methodId, PROJECT_TEMPLATE_LIMITS.maxIdChars) || !text(value.name, PROJECT_TEMPLATE_LIMITS.maxLabelChars)) return null;
  return { projectId: value.projectId, projectCreatedAt: value.projectCreatedAt, methodId: value.methodId, name: value.name };
}

function parseList<T>(value: unknown, max: number, parse: (entry: unknown) => T | null): readonly T[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const out: T[] = [];
  for (const entry of value) {
    const parsed = parse(entry);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

const parseLine = (value: unknown) => typeof value === 'string' && value.length <= MAX_PROJECT_BRIEF_LINE_CHARS ? value : null;

function parseInstructions(value: unknown): ProjectSetupInstructions | null {
  if (!isRecord(value) || typeof value.objective !== 'string' || value.objective.length > MAX_PROJECT_BRIEF_OBJECTIVE_CHARS) return null;
  const keep = parseList(value.keep, MAX_PROJECT_BRIEF_LINES, parseLine);
  const avoid = parseList(value.avoid, MAX_PROJECT_BRIEF_LINES, parseLine);
  const successChecks = parseList(value.successChecks, MAX_PROJECT_BRIEF_LINES, parseLine);
  return keep && avoid && successChecks ? { objective: value.objective, keep, avoid, successChecks } : null;
}

function parseGrid(value: unknown): ProjectSetupGrid | null {
  if (!isRecord(value) || typeof value.groupByProduct !== 'boolean' || (value.square !== null && typeof value.square !== 'boolean')) return null;
  const sort = SORTS.find(item => item === value.sort);
  const size = ([0, 1, 2] as const).find(item => item === value.size);
  return sort && size !== undefined ? { sort, size, square: value.square, groupByProduct: value.groupByProduct } : null;
}

/** Null when any part is damaged: a template that silently lost its look would set up the wrong project. */
export function parseProjectSetup(value: unknown): ProjectSetupV1 | null {
  if (!isRecord(value)) return null;
  const looks = parseList(value.looks, PROJECT_TEMPLATE_LIMITS.maxLooks, parseLook);
  const exportPresets = parseList(value.exportPresets, PROJECT_TEMPLATE_LIMITS.maxExportPresets, parseNamedRef);
  const brandKit = value.brandKit === null ? null : parseNamedRef(value.brandKit);
  const instructions = value.instructions === null ? null : parseInstructions(value.instructions);
  const grid = value.grid === null ? null : parseGrid(value.grid);
  const colorTag = value.colorTag === null ? null : COLORS.find(color => color === value.colorTag);
  if (!looks || !exportPresets || colorTag === undefined || (value.brandKit !== null && !brandKit)
    || (value.instructions !== null && !instructions) || (value.grid !== null && !grid)) return null;
  return { looks, brandKit, instructions, grid, colorTag, exportPresets };
}

export function parseProjectTemplate(value: unknown): ProjectTemplateV1 | null {
  if (!isRecord(value) || value.v !== 1 || !text(value.id, 64) || !text(value.name, PROJECT_TEMPLATE_LIMITS.maxNameChars)
    || !time(value.createdAt) || !time(value.updatedAt)) return null;
  const setup = parseProjectSetup(value.setup);
  return setup ? { v: 1, id: value.id, name: value.name, createdAt: value.createdAt, updatedAt: value.updatedAt, setup } : null;
}

// ── The list ─────────────────────────────────────────────────────────────────

export type TemplateRefusal = 'unreadable' | 'too-many' | 'full' | 'missing' | 'name' | 'not-saved';
export type TemplateWrite = { readonly ok: true; readonly template: ProjectTemplateV1 | null } | { readonly ok: false; readonly reason: TemplateRefusal };

type ReadStorage = Pick<Storage, 'getItem'>;
type WriteStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The raw rows, or null when the whole value is not a list this version knows; that value is then never written over. */
function readRows(storage: ReadStorage | null): readonly unknown[] | null {
  try {
    const raw = storage?.getItem(PROJECT_TEMPLATES_STORAGE_KEY) ?? null;
    if (raw === null) return [];
    const stored: unknown = JSON.parse(raw);
    return isRecord(stored) && stored.version === 1 && Array.isArray(stored.templates) ? stored.templates : null;
  } catch { return null; }
}

export interface ProjectTemplatesRead { readonly templates: readonly ProjectTemplateV1[]; readonly unreadable: number }

export function readProjectTemplates(storage: ReadStorage | null = localStorageOrNull()): ProjectTemplatesRead {
  const rows = readRows(storage);
  if (!rows) return { templates: [], unreadable: 1 };
  const templates: ProjectTemplateV1[] = [];
  const seen = new Set<string>();
  let unreadable = 0;
  for (const row of rows) {
    const template = parseProjectTemplate(row);
    if (!template || seen.has(template.id)) { unreadable += 1; continue; }
    seen.add(template.id);
    templates.push(template);
  }
  templates.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
  return { templates, unreadable };
}

function writeRows(storage: WriteStorage | null, rows: readonly unknown[], template: ProjectTemplateV1 | null): TemplateWrite {
  if (!storage) return { ok: false, reason: 'not-saved' };
  let envelope: unknown = null;
  try { envelope = JSON.parse(storage.getItem(PROJECT_TEMPLATES_STORAGE_KEY) ?? 'null'); } catch { /* `readRows` already refused a damaged value. */ }
  // Spreads the stored envelope, so a field a newer version added beside the list survives too.
  const value = JSON.stringify({ ...(isRecord(envelope) ? envelope : {}), version: 1, templates: rows });
  if (value.length > PROJECT_TEMPLATE_LIMITS.maxStoreChars) return { ok: false, reason: 'full' };
  try { storage.setItem(PROJECT_TEMPLATES_STORAGE_KEY, value); } catch { return { ok: false, reason: 'not-saved' }; }
  return { ok: true, template };
}

export const templateName = (name: string) => name.replace(/\s+/gu, ' ').trim().slice(0, PROJECT_TEMPLATE_LIMITS.maxNameChars).trim();

export function addProjectTemplate(name: string, setup: ProjectSetupV1, storage: WriteStorage | null = localStorageOrNull(), now = Date.now()): TemplateWrite {
  const rows = readRows(storage);
  if (!rows) return { ok: false, reason: 'unreadable' };
  if (rows.length >= PROJECT_TEMPLATE_LIMITS.maxTemplates) return { ok: false, reason: 'too-many' };
  const template = parseProjectTemplate({ v: 1, id: `pt-${crypto.randomUUID()}`, name: templateName(name), createdAt: now, updatedAt: now, setup });
  return template ? writeRows(storage, [...rows, template], template) : { ok: false, reason: 'name' };
}

export function renameProjectTemplate(id: string, name: string, storage: WriteStorage | null = localStorageOrNull(), now = Date.now()): TemplateWrite {
  const rows = readRows(storage);
  if (!rows) return { ok: false, reason: 'unreadable' };
  const next = templateName(name);
  if (!next) return { ok: false, reason: 'name' };
  const row = rows.find(entry => parseProjectTemplate(entry)?.id === id);
  if (!row) return { ok: false, reason: 'missing' };
  // Spreads the stored row, so a field a newer version added survives a rename here.
  const renamed = { ...(row as Record<string, unknown>), name: next, updatedAt: now };
  return writeRows(storage, rows.map(entry => entry === row ? renamed : entry), parseProjectTemplate(renamed));
}

export function deleteProjectTemplate(id: string, storage: WriteStorage | null = localStorageOrNull()): TemplateWrite {
  const rows = readRows(storage);
  if (!rows) return { ok: false, reason: 'unreadable' };
  const kept = rows.filter(entry => parseProjectTemplate(entry)?.id !== id);
  return kept.length === rows.length ? { ok: false, reason: 'missing' } : writeRows(storage, kept, null);
}

// ── What a new project was started with ──────────────────────────────────────

export function readProjectStart(project: Pick<LibraryProject, 'id' | 'createdAt'>, storage: ReadStorage | null = localStorageOrNull()): ProjectStartV1 | null {
  try {
    const value: unknown = JSON.parse(storage?.getItem(projectStartKey(project)) ?? 'null');
    if (!isRecord(value) || value.v !== 1 || !text(value.from, PROJECT_TEMPLATE_LIMITS.maxLabelChars)) return null;
    const looks = parseList(value.looks, PROJECT_TEMPLATE_LIMITS.maxLooks, parseLook);
    const brandKit = value.brandKit === null ? null : parseNamedRef(value.brandKit);
    return looks && (looks.length > 0 || brandKit) ? { v: 1, from: value.from, looks, brandKit } : null;
  } catch { return null; }
}

/** True when there was nothing to keep, or it was kept. */
export function writeProjectStart(project: Pick<LibraryProject, 'id' | 'createdAt'>, from: string, setup: Pick<ProjectSetupV1, 'looks' | 'brandKit'>,
  storage: Pick<Storage, 'setItem'> | null = localStorageOrNull()): boolean {
  if (setup.looks.length === 0 && !setup.brandKit) return true;
  try {
    if (!storage) return false;
    storage.setItem(projectStartKey(project), JSON.stringify({ v: 1, from: from.slice(0, PROJECT_TEMPLATE_LIMITS.maxLabelChars), looks: setup.looks, brandKit: setup.brandKit } satisfies ProjectStartV1));
    return true;
  } catch { return false; }
}

export function clearProjectStart(project: Pick<LibraryProject, 'id' | 'createdAt'>, storage: Pick<Storage, 'removeItem'> | null = localStorageOrNull()): void {
  try { storage?.removeItem(projectStartKey(project)); } catch { /* Offered again next time. */ }
}
