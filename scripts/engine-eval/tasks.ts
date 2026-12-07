import { isRecord } from '@/lib/guards';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readImageRgba } from './imageIo';
import type { EvalMeasure } from './measures';
import builtinTasks from './tasks.json';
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

function parseRgb(value: unknown, field: string): readonly [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) throw new Error(`${field} must be an RGB tuple.`);
  const [red, green, blue] = value.map((channel: unknown) => {
    if (typeof channel !== 'number' || !Number.isInteger(channel) || channel < 0 || channel > 255) {
      throw new Error(`${field} must have integer channels from 0 to 255.`);
    }
    return channel;
  });
  return Object.freeze([red!, green!, blue!]);
}

function parseMeasures(value: unknown, taskId: string, crops: readonly EvalCropBox[]): readonly EvalMeasure[] {
  const field = `Task ${taskId}.measures`;
  if (!Array.isArray(value) || !value.length) throw new Error(`${field} must be a non-empty array.`);
  const seen = new Set<string>();
  return Object.freeze(value.map((measure, index) => {
    const label = `${field}[${index}]`;
    if (!isRecord(measure) || typeof measure.id !== 'string' || !measure.id.trim()) {
      throw new Error(`${label} must have a non-empty id.`);
    }
    const id = measure.id.trim();
    if (seen.has(id)) throw new Error(`${field} has duplicate id "${id}".`);
    seen.add(id);
    const { full, zero } = measure;
    if (typeof full !== 'number' || typeof zero !== 'number' || !Number.isFinite(full) || !Number.isFinite(zero) || zero <= full) {
      throw new Error(`${label} requires finite thresholds with zero greater than full.`);
    }
    const readCrop = () => {
      const crop = crops.find(candidate => candidate.label === measure.crop);
      if (!crop) throw new Error(`${label}.crop must name a crop box on the task.`);
      return crop.label;
    };
    const base = { id, full, zero };
    const { kind } = measure;
    switch (kind) {
      case 'outside':
        return Object.freeze({ ...base, kind });
      case 'size': {
        const { width, height } = measure;
        if (typeof width !== 'number' || typeof height !== 'number'
          || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
          throw new Error(`${label}.width and .height must be positive integers.`);
        }
        return Object.freeze({ ...base, kind, width, height });
      }
      case 'margin': {
        const { inset } = measure;
        if (typeof inset !== 'number' || !Number.isFinite(inset) || inset <= 0) {
          throw new Error(`${label}.inset must be positive and finite.`);
        }
        return Object.freeze({ ...base, kind, inset });
      }
      case 'white':
        return Object.freeze({ ...base, kind, ...(measure.crop !== undefined ? { crop: readCrop() } : {}) });
      case 'overlay': {
        const { tolerance } = measure;
        if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) {
          throw new Error(`${label}.tolerance must be non-negative and finite.`);
        }
        return Object.freeze({ ...base, kind, crop: readCrop(), color: parseRgb(measure.color, `${label}.color`), tolerance });
      }
      case 'edge':
        return Object.freeze({ ...base, kind, crop: readCrop() });
      case 'color':
        return Object.freeze({ ...base, kind, crop: readCrop(), target: parseRgb(measure.target, `${label}.target`) });
      case 'tone': {
        const { target } = measure;
        if (typeof target !== 'number' || !Number.isFinite(target) || target < 0 || target > 255) {
          throw new Error(`${label}.target must be from 0 to 255.`);
        }
        return Object.freeze({ ...base, kind, crop: readCrop(), target });
      }
      default:
        throw new Error(`${label} has an invalid measure kind "${String(kind)}".`);
    }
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
    const measures = item.measures === undefined ? undefined : parseMeasures(item.measures, item.id, cropBoxes);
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
      ...(measures ? { measures } : {}),
      ...(notes !== undefined ? { notes } : {}),
    });
  });

  return Object.freeze({
    version: 1,
    defaultPhotoRoot: expandHomePath(raw.defaultPhotoRoot.trim()),
    tasks: Object.freeze(tasks),
  });
}

/**
 * Task files keep the shared photo root under `~/` so no personal home path is committed (the repository is
 * public); it is expanded here, so the parsed root is the same absolute path as before.
 */
export function expandHomePath(path: string, home = homedir()): string {
  if (path === '~') return home;
  return path.startsWith('~/') ? `${home}/${path.slice(2)}` : path;
}

export async function loadEvalTasks(filePath: string): Promise<EvalTaskFile> {
  const raw = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
  return parseEvalTaskFile(raw);
}

const RELATIVE_PHOTO_ROOT = 'tests/fixtures/photos/smb';
const WORKTREE_PHOTO_ROOT = fileURLToPath(new URL(`../../${RELATIVE_PHOTO_ROOT}/`, import.meta.url));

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
  if (defaultPhotoRoot === RELATIVE_PHOTO_ROOT) {
    // Detached evaluator arms omit the gitignored photos. Use the configured shared fixture root when needed.
    const worktreePath = resolve(worktreePhotoRoot, photoPath);
    return existsSync(worktreePath) ? worktreePath : resolve(expandHomePath(builtinTasks.defaultPhotoRoot), photoPath);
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
