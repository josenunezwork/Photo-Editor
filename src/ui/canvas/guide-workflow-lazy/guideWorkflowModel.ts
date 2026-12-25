import { isRecord } from '@/lib/guards';
import { evaluateNumberExpression } from '@/lib/shell/numberMath';
import { guideAxisLength } from '@/lib/shell/guides';
import type { Document } from '@/model/Document';
import type { Guide, GuideOrientation } from '@/model/Guide';
import { planPushCommand, type Command } from '@/state/history';
import type { GuideEditorState, GuideVisit } from '@/ui/canvas/overlay/guideWorkflowTypes';

export const GUIDE_PAGE_SIZE = 50;
export type GuideFilter = 'all' | GuideOrientation;
export type GuideAction = { readonly kind: 'move'; readonly position: number } | { readonly kind: 'delete' }
  | { readonly kind: 'add'; readonly orientation: GuideOrientation; readonly position: number };
export interface GuideRow {
  readonly id: string;
  readonly orientation: GuideOrientation;
  readonly position: number;
  readonly ordinal: number;
}
export interface GuideSelection extends GuideRow {
  readonly guide: WeakRef<Guide>;
}

/** Opening refuses malformed metadata; it never invokes native normalization. */
export function validGuideInventory(document: Document): boolean {
  if (!Number.isFinite(document.width) || !Number.isFinite(document.height) || document.width <= 0 || document.height <= 0
    || !Array.isArray(document.guides)) return false;
  const ids = new Set<string>();
  for (const guide of document.guides) {
    if (!isRecord(guide) || Reflect.ownKeys(guide).length !== 3
      || !['id', 'orientation', 'position'].every((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(guide, key);
        return descriptor !== undefined && 'value' in descriptor;
      }) || typeof guide.id !== 'string' || guide.id.trim().length === 0 || ids.has(guide.id)
      || (guide.orientation !== 'vertical' && guide.orientation !== 'horizontal')
      || typeof guide.position !== 'number' || !Number.isFinite(guide.position)
      || guide.position < 0 || guide.position > guideAxisLength(guide.orientation, document)) return false;
    ids.add(guide.id);
  }
  return true;
}

/** Scan the native array without retaining a second complete inventory. */
export function guidePage(document: Document | undefined, filter: GuideFilter, requestedPage: number) {
  if (!document || !validGuideInventory(document)) return {
    valid: false, reason: document ? 'invalid' : 'unavailable', rows: [] as GuideRow[], total: 0, page: 0, pages: 1,
  };
  let total = 0;
  for (const guide of document.guides) if (filter === 'all' || guide.orientation === filter) total += 1;
  const pages = Math.max(1, Math.ceil(total / GUIDE_PAGE_SIZE));
  const page = Math.min(pages - 1, Math.max(0, requestedPage));
  const rows: GuideRow[] = [];
  let filteredIndex = 0;
  for (let index = 0; index < document.guides.length; index += 1) {
    const guide = document.guides[index]!;
    if (filter !== 'all' && guide.orientation !== filter) continue;
    if (filteredIndex >= page * GUIDE_PAGE_SIZE && rows.length < GUIDE_PAGE_SIZE) rows.push({
      id: guide.id, orientation: guide.orientation, position: guide.position, ordinal: index + 1,
    });
    filteredIndex += 1;
  }
  return { valid: true, reason: null, rows, total, page, pages };
}

export function selectGuide(document: Document | undefined, row: GuideRow): GuideSelection | null {
  const guide = document?.guides[row.ordinal - 1];
  return guide && guide.id === row.id && guide.orientation === row.orientation && guide.position === row.position
    ? { ...row, guide: new WeakRef(guide) } : null;
}

export function selectionMatches(selection: GuideSelection, document: Document): boolean {
  const guide = document.guides[selection.ordinal - 1];
  return guide === selection.guide.deref() && guide?.id === selection.id
    && guide.orientation === selection.orientation && guide.position === selection.position;
}

export function parseGuideCoordinate(text: string, selection: GuideRow, bounds: { width: number; height: number }): number | null {
  if (text.length > 64) return null;
  const trimmed = text.trim();
  const max = guideAxisLength(selection.orientation, bounds);
  if (/^cent(?:er|re)$/i.test(trimmed)) return max / 2;
  const percentMatch = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*%$/.exec(trimmed);
  if (percentMatch) {
    const percent = Number(percentMatch[1]);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) return null;
    const value = (percent / 100) * max;
    return Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : null;
  }
  // "+10" and "*2" start from where the guide stands, as in every other number field.
  const value = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed) ? Number(trimmed) : evaluateNumberExpression(trimmed, selection.position);
  return value !== null && Number.isFinite(value) && value >= 0 && value <= max
    ? (Object.is(value, -0) ? 0 : value) : null;
}

export function nudgeGuideCoordinate(text: string, selection: GuideRow, bounds: { width: number; height: number }, delta: number): number | null {
  const current = parseGuideCoordinate(text, selection, bounds);
  if (current === null) return null;
  const max = guideAxisLength(selection.orientation, bounds);
  const nudged = Math.min(max, Math.max(0, Math.round((current + delta) * 1e9) / 1e9));
  return Object.is(nudged, -0) ? 0 : nudged;
}

function sameOtherDocumentFields(before: Document, after: Document): boolean {
  const keys = Reflect.ownKeys(before);
  return Reflect.ownKeys(after).length === keys.length && keys.every((key) => key === 'guides' || key === 'revision'
    || (Object.hasOwn(after, key) && Object.getOwnPropertyDescriptor(before, key)?.value === Object.getOwnPropertyDescriptor(after, key)?.value));
}

export function exactGuideSuccessor(before: Document, after: Document, selected: GuideSelection | null, action: GuideAction): boolean {
  if (before === after || after.revision !== before.revision + 1 || !sameOtherDocumentFields(before, after)
    || !validGuideInventory(after)) return false;
  if (action.kind === 'add') {
    const added = after.guides[before.guides.length];
    return after.guides.length === before.guides.length + 1
      && before.guides.every((guide, index) => after.guides[index] === guide)
      && added?.orientation === action.orientation && added.position === action.position;
  }
  if (!selected || !selectionMatches(selected, before)) return false;
  if (action.kind === 'delete') {
    if (after.guides.length !== before.guides.length - 1) return false;
    return after.guides.every((guide, index) => guide === before.guides[index < selected.ordinal - 1 ? index : index + 1]);
  }
  return after.guides.length === before.guides.length && after.guides.every((guide, index) => {
    const original = before.guides[index]!;
    return index === selected.ordinal - 1
      ? guide !== original && guide.id === selected.id && guide.orientation === selected.orientation && guide.position === action.position
      : guide === original;
  });
}

/** Native History owns depth and memory trimming; proof compares its complete push plan without disposing it. */
export function exactGuideHistory(before: GuideEditorState['history'], after: GuideEditorState['history'], command: Command): boolean {
  const expected = planPushCommand(before, command).history;
  return Reflect.ownKeys(after).length === Reflect.ownKeys(expected).length
    && Reflect.ownKeys(expected).every((key) => key === 'undoStack' || key === 'redoStack'
      || Object.getOwnPropertyDescriptor(after, key)?.value === Object.getOwnPropertyDescriptor(expected, key)?.value)
    && after.undoStack.length === expected.undoStack.length && after.undoStack.every((entry, index) => entry === expected.undoStack[index])
    && after.redoStack.length === expected.redoStack.length && after.redoStack.every((entry, index) => entry === expected.redoStack[index]);
}

export function renewGuideSource(visit: GuideVisit, state: GuideEditorState): void {
  if (!state.document) return;
  visit.document = new WeakRef(state.document);
  visit.history = new WeakRef(state.history);
  visit.revision = state.document.revision;
  visit.showGuides = state.showGuides;
}
