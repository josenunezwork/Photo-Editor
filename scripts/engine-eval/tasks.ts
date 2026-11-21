import { isRecord } from '@/lib/guards';
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import type { EvalApprovedArea, EvalBox, EvalCropBox, EvalRubricCheck, EvalTaskDefinition, EvalTaskFile } from './types';

const VALID_CATEGORIES = new Set<EvalTaskDefinition['category']>([
  'glass',
  'composite',
  'overlay-text',
  'old-badge',
  'upscale',
  'color-variant',
]);
// Gemini estimates 1,120 tokens per image. Five pairs and two whole photos leave room for the rubric in judge.ts.
const MAX_PRESERVATION_CROPS = 5;

function parseBox(value: unknown, label: string): EvalBox {
  if (!isRecord(value)) throw new Error(`${label} must be an object.`);
  const { x, y, width, height } = value;
  if (
    typeof x !== 'number' || !Number.isInteger(x) || x < 0
    || typeof y !== 'number' || !Number.isInteger(y) || y < 0
    || typeof width !== 'number' || !Number.isInteger(width) || width < 1
    || typeof height !== 'number' || !Number.isInteger(height) || height < 1
  ) {
    throw new Error(`${label} must have non-negative integer x/y and positive integer width/height.`);
  }
  return Object.freeze({ x, y, width, height });
}

function parseCropBox(value: unknown, label: string): EvalCropBox {
  const box = parseBox(value, label);
  const rec = value as Record<string, unknown>;
  if (typeof rec.label !== 'string' || rec.label.trim().length === 0) {
    throw new Error(`${label}.label must be a non-empty string.`);
  }
  return Object.freeze({ ...box, label: rec.label.trim() });
}

function parsePreservationCrops(value: unknown, taskId: string): readonly EvalCropBox[] {
  const field = `Task ${taskId}.preservationCrops`;
  if (!Array.isArray(value) || value.length > MAX_PRESERVATION_CROPS) {
    throw new Error(`${field} must be an array of at most ${MAX_PRESERVATION_CROPS} crop boxes.`);
  }
  const labels = new Set<string>();
  return Object.freeze(value.map((item, index) => {
    const box = parseCropBox(item, `${field}[${index}]`);
    if (labels.has(box.label)) throw new Error(`${field} has duplicate label "${box.label}".`);
    labels.add(box.label);
    return box;
  }));
}

function parseApprovedArea(value: unknown, taskId: string): EvalApprovedArea {
  if (value === 'engine-finds-it') return 'engine-finds-it';
  if (!isRecord(value) || value.kind !== 'boxes' || !Array.isArray(value.boxes) || value.boxes.length === 0) {
    throw new Error(`Task ${taskId}: approvedArea must be "engine-finds-it" or { kind: "boxes", boxes: [...] }.`);
  }
  return Object.freeze({
    kind: 'boxes',
    boxes: Object.freeze(value.boxes.map((box, index) => parseBox(box, `Task ${taskId}.approvedArea.boxes[${index}]`))),
  });
}

function parseRubric(value: unknown, taskId: string): readonly EvalRubricCheck[] {
  if (!Array.isArray(value) || value.length < 3 || value.length > 5) {
    throw new Error(`Task ${taskId}: rubric must contain 3 to 5 checks.`);
  }
  const seen = new Set<string>();
  return Object.freeze(value.map((item, index) => {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id.trim().length === 0 || typeof item.check !== 'string' || item.check.trim().length === 0) {
      throw new Error(`Task ${taskId}: rubric[${index}] must have non-empty id and check strings.`);
    }
    const id = item.id.trim();
    if (seen.has(id)) throw new Error(`Task ${taskId}: duplicate rubric check id "${id}".`);
    seen.add(id);
    return Object.freeze({ id, check: item.check.trim() });
  }));
}

/** Validates raw JSON parsed from tasks.json; rejects malformed tasks before any engine work starts. */
export function parseEvalTaskFile(raw: unknown): EvalTaskFile {
  if (!isRecord(raw)) throw new Error('Task file must be a JSON object.');
  if (raw.version !== 1) throw new Error('Task file version must be 1.');
  if (typeof raw.defaultPhotoRoot !== 'string' || raw.defaultPhotoRoot.trim().length === 0) {
    throw new Error('Task file defaultPhotoRoot must be a non-empty string.');
  }
  if (!Array.isArray(raw.tasks) || raw.tasks.length === 0) {
    throw new Error('Task file must contain at least one task.');
  }
  const seenIds = new Set<string>();
  const tasks: EvalTaskDefinition[] = raw.tasks.map((item, index) => {
    if (!isRecord(item)) throw new Error(`tasks[${index}] must be an object.`);
    if (typeof item.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(item.id)) {
      throw new Error(`tasks[${index}].id must match /^[A-Za-z0-9_-]{1,64}$/.`);
    }
    if (seenIds.has(item.id)) throw new Error(`Duplicate task id "${item.id}".`);
    seenIds.add(item.id);
    if (typeof item.category !== 'string' || !VALID_CATEGORIES.has(item.category as EvalTaskDefinition['category'])) {
      throw new Error(`Task ${item.id}: invalid category "${String(item.category)}".`);
    }
    if (!Array.isArray(item.photoPaths) || item.photoPaths.length === 0 || !item.photoPaths.every(p => typeof p === 'string' && p.trim().length > 0)) {
      throw new Error(`Task ${item.id}: photoPaths must be a non-empty array of strings.`);
    }
    const referencePhotoPaths = item.referencePhotoPaths === undefined
      ? undefined
      : (() => {
          if (
            !Array.isArray(item.referencePhotoPaths)
            || item.referencePhotoPaths.length === 0
            || !item.referencePhotoPaths.every(p => typeof p === 'string' && p.trim().length > 0)
          ) {
            throw new Error(`Task ${item.id}: referencePhotoPaths must be a non-empty array of strings when present.`);
          }
          return Object.freeze(item.referencePhotoPaths.map(p => p.trim()));
        })();
    if (typeof item.prompt !== 'string' || item.prompt.trim().length === 0 || item.prompt.length > 4000) {
      throw new Error(`Task ${item.id}: prompt must be 1 to 4000 characters.`);
    }
    if (typeof item.paidCallCap !== 'number' || !Number.isSafeInteger(item.paidCallCap) || item.paidCallCap < 0 || item.paidCallCap > 10) {
      throw new Error(`Task ${item.id}: paidCallCap must be an integer between 0 and 10.`);
    }
    const approvedArea = parseApprovedArea(item.approvedArea, item.id);
    const evaluationTargetBoxes = item.evaluationTargetBoxes === undefined
      ? undefined
      : (() => {
          if (!Array.isArray(item.evaluationTargetBoxes) || item.evaluationTargetBoxes.length === 0) {
            throw new Error(`Task ${item.id}: evaluationTargetBoxes must be a non-empty array when present.`);
          }
          return Object.freeze(item.evaluationTargetBoxes.map((b, i) => parseBox(b, `Task ${item.id}.evaluationTargetBoxes[${i}]`)));
        })();
    if (!Array.isArray(item.cropBoxes) || item.cropBoxes.length === 0) {
      throw new Error(`Task ${item.id}: cropBoxes must be a non-empty array.`);
    }
    const cropBoxes = Object.freeze(item.cropBoxes.map((b, i) => parseCropBox(b, `Task ${item.id}.cropBoxes[${i}]`)));
    const preservationCrops = item.preservationCrops === undefined
      ? undefined
      : parsePreservationCrops(item.preservationCrops, item.id);
    const rubric = parseRubric(item.rubric, item.id);
    const notes = typeof item.notes === 'string' ? item.notes : undefined;
    return Object.freeze({
      id: item.id,
      category: item.category as EvalTaskDefinition['category'],
      photoPaths: Object.freeze(item.photoPaths.map(p => p.trim())),
      ...(referencePhotoPaths ? { referencePhotoPaths } : {}),
      prompt: item.prompt.trim(),
      approvedArea,
      ...(evaluationTargetBoxes ? { evaluationTargetBoxes } : {}),
      cropBoxes,
      ...(preservationCrops ? { preservationCrops } : {}),
      paidCallCap: item.paidCallCap,
      rubric,
      ...(notes !== undefined ? { notes } : {}),
    });
  });

  return Object.freeze({
    version: 1,
    defaultPhotoRoot: raw.defaultPhotoRoot.trim(),
    tasks: Object.freeze(tasks),
  });
}

export async function loadEvalTasks(filePath: string): Promise<EvalTaskFile> {
  const raw = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
  return parseEvalTaskFile(raw);
}

export function resolveEvalPhotoPath(photoPath: string, defaultPhotoRoot: string): string {
  return isAbsolute(photoPath) ? photoPath : resolve(defaultPhotoRoot, photoPath);
}
