import { isRecord } from '@/lib/guards';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readImageRgba } from './imageIo';
import { ADDITIONAL_EVAL_TASKS, evalTaskSet, evalTaskSplit, HOLDOUT_FIXTURE_PREFIX } from './taskSets';
import { EVAL_TASK_SETS, type EvalApprovedArea, type EvalBox, type EvalCropBox, type EvalRubricCheck, type EvalSplitSelection, type EvalTaskDefinition, type EvalTaskFile, type EvalTaskSet } from './types';

const VALID_CATEGORIES = new Set<EvalTaskDefinition['category']>([
  'background',
  'framing',
  'composite',
  'overlay-text',
  'old-badge',
  'upscale',
  'color-variant',
  'exposure',
  'straighten',
  'catalogue',
  'mark-removal',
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
    const status = item.status === undefined ? 'frontier' : item.status;
    if (status !== 'frontier' && status !== 'quarantined') {
      throw new Error(`Task ${item.id}: status must be "frontier" or "quarantined".`);
    }
    const quarantineReason = typeof item.quarantineReason === 'string' ? item.quarantineReason.trim() : '';
    if (status === 'quarantined' && !quarantineReason) {
      throw new Error(`Task ${item.id}: quarantine requires a written reason.`);
    }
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
    if (item.split !== undefined && item.split !== 'dev' && item.split !== 'heldout') {
      throw new Error(`Task ${item.id}: split must be "dev" or "heldout".`);
    }
    const notes = typeof item.notes === 'string' ? item.notes : undefined;
    return Object.freeze({
      id: item.id,
      status,
      ...(quarantineReason ? { quarantineReason } : {}),
      category: item.category as EvalTaskDefinition['category'],
      split: item.split ?? 'dev',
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

const WORKTREE_PHOTO_ROOT = fileURLToPath(new URL('../../tests/fixtures/photos/smb/', import.meta.url));

export function resolveEvalPhotoPath(
  photoPath: string,
  defaultPhotoRoot: string,
  worktreePhotoRoot = WORKTREE_PHOTO_ROOT,
): string {
  if (isAbsolute(photoPath)) return photoPath;
  if (photoPath.startsWith(HOLDOUT_FIXTURE_PREFIX)) {
    // Prefer a worktree-local private fixture copy when present, then fall back to defaultPhotoRoot
    // so fresh git worktrees without duplicated gitignored holdout fixtures still resolve them.
    const worktreePath = resolve(worktreePhotoRoot, photoPath);
    if (existsSync(worktreePath)) return worktreePath;
    const defaultPath = resolve(defaultPhotoRoot, photoPath);
    if (existsSync(defaultPath)) return defaultPath;
    return worktreePath;
  }
  return resolve(defaultPhotoRoot, photoPath);
}

export function parseEvalTaskSets(values: readonly string[]): readonly EvalTaskSet[] {
  if (values.length === 0) return ['hard'];
  if (values.length === 1 && values[0] === 'all') return EVAL_TASK_SETS;
  for (const value of values) {
    if (!EVAL_TASK_SETS.some(set => set === value)) throw new Error('Invalid --set value; choose hard, everyday, ladder, followup, or all.');
  }
  return EVAL_TASK_SETS.filter(set => values.includes(set));
}

export async function loadEvalTaskSelection(tasksPath: string, sets: readonly EvalTaskSet[], split: EvalSplitSelection = 'dev'): Promise<EvalTaskFile> {
  const taskFile = await loadEvalTasks(tasksPath);
  return {
    ...taskFile,
    tasks: [...taskFile.tasks, ...ADDITIONAL_EVAL_TASKS].filter(task => sets.includes(evalTaskSet(task))
      && (split === 'all' || evalTaskSplit(task) === split)),
  };
}

export function nearMissPath(task: EvalTaskDefinition, nearMissRoot: string | null): string | null {
  if (!task.followup) return null;
  if (!nearMissRoot) throw new Error(`Task ${task.id} needs --near-miss-root <prior report directory>.`);
  return resolve(nearMissRoot, task.followup.resultPath);
}

/** Check the new fixtures as a group before dispatch, so a missing draft or bad crop cannot spoil a paid cohort. */
export async function verifyEvalTaskFixtures(
  tasks: readonly EvalTaskDefinition[], photoRoot: string, nearMissRoot: string | null,
): Promise<void> {
  const dimensions = new Map<string, Pick<EvalBox, 'width' | 'height'>>();
  const getDimensions = async (path: string, digest?: string) => {
    const key = digest ? `${path}:${digest}` : path;
    const cached = dimensions.get(key);
    if (cached) return cached;
    const { width, height } = await readImageRgba(path, digest);
    const size = { width, height };
    dimensions.set(key, size);
    return size;
  };
  for (const task of tasks) {
    if (evalTaskSet(task) === 'hard') continue;
    const measures = task.measures ?? [];
    const measureIds = new Set(measures.map(measure => measure.id));
    const labels = new Set(task.cropBoxes.map(box => box.label));
    if (!measureIds.size || measureIds.size !== measures.length || labels.size !== task.cropBoxes.length
      || measures.some(measure => measure.zero <= measure.full || ('crop' in measure && measure.crop && !labels.has(measure.crop)))) {
      throw new Error(`Task ${task.id}: invalid measurement thresholds, check ids, or crop labels.`);
    }
    if (task.followup && !measureIds.has(task.followup.primaryMeasure)) {
      throw new Error(`Task ${task.id}: the primary follow-up measure is missing.`);
    }
    const priorPath = nearMissPath(task, nearMissRoot);
    const draft = priorPath ? await getDimensions(priorPath, task.followup?.sha256) : null;
    const boxes = [...task.cropBoxes, ...(task.preservationCrops ?? []), ...(task.evaluationTargetBoxes ?? [])];
    for (const path of task.photoPaths) {
      const { width, height } = await getDimensions(resolveEvalPhotoPath(path, photoRoot));
      if (draft && (draft.width !== width || draft.height !== height)) {
        throw new Error(`Task ${task.id}: saved draft has different dimensions from its original.`);
      }
      if (boxes.some(box => box.x + box.width > width || box.y + box.height > height)) {
        throw new Error(`Task ${task.id}: a crop or edit region falls outside the ${width} × ${height} source ${path}.`);
      }
    }
    for (const path of task.referencePhotoPaths ?? []) await getDimensions(resolveEvalPhotoPath(path, photoRoot));
  }
}
