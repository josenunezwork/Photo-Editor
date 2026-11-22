import { evalTaskPhotoCount } from './taskSets';
import type { EvalTaskDefinition } from './types';

interface EvalQueuePlanOptions {
  readonly only: readonly string[] | null;
  readonly runTag: string | null;
  readonly runTags: readonly string[] | null;
  readonly repeats: number | null;
  readonly repeatOnly: readonly string[] | null;
  readonly repeatTag: string;
}

export interface EvalQueueItem {
  readonly task: EvalTaskDefinition;
  readonly photoIndex: number;
  readonly runKey: string;
  readonly runTag: string | null;
}

export interface EvalDispatch {
  readonly setKey: string | null;
  readonly photos: EvalQueueItem[];
}

/** Score keeps each photo receipt while execution assigns the whole catalogue repeat to one slot. */
export function groupEvalDispatch(items: readonly EvalQueueItem[]): readonly EvalDispatch[] {
  const dispatches: EvalDispatch[] = [];
  const sets = new Map<string, EvalDispatch>();
  for (const item of items) {
    if (item.task.category !== 'catalogue' || item.task.photoPaths.length < 3) {
      dispatches.push({ setKey: null, photos: [item] });
      continue;
    }
    const setKey = item.runKey.slice(0, item.runKey.lastIndexOf('__p'));
    let dispatch = sets.get(setKey);
    if (!dispatch) {
      dispatch = { setKey, photos: [] };
      sets.set(setKey, dispatch);
      dispatches.push(dispatch);
    }
    dispatch.photos.push(item);
  }
  return dispatches;
}

/** Builds the ordered list of eval runs from task selection and repeat/run-tag options, preserving round-by-round ordering. */
export function planEvalQueueItems(
  allTasks: readonly EvalTaskDefinition[],
  options: EvalQueuePlanOptions,
): readonly EvalQueueItem[] {
  const selectedTasks = options.only
    ? allTasks.filter(t => options.only!.includes(t.id))
    : allTasks.filter(task => task.status === 'frontier');
  if (selectedTasks.length === 0) {
    throw new Error(`No tasks matched --only ${options.only?.join(', ') ?? ''}.`);
  }

  const baseTags: readonly (string | null)[] = options.runTags && options.runTags.length > 0
    ? options.runTags
    : options.repeats !== null
      ? (options.repeats === 1
        ? [null]
        : Array.from({ length: options.repeats }, (_, i) => `r${String(i + 1)}`))
      : [options.runTag];

  const plannedItems: EvalQueueItem[] = [];
  const seenRunKeys = new Set<string>();
  const enqueue = (task: EvalTaskDefinition, tag: string | null) => {
    const count = evalTaskPhotoCount(task);
    for (let photoIndex = 0; photoIndex < count; photoIndex += 1) {
      const member = count > 1 ? `__p${String(photoIndex + 1).padStart(2, '0')}` : '';
      const runKey = `${task.id}${tag ? `__${tag}` : ''}${member}`;
      if (seenRunKeys.has(runKey)) continue;
      seenRunKeys.add(runKey);
      plannedItems.push(Object.freeze({ task, photoIndex, runKey, runTag: tag }));
    }
  };
  for (const tag of baseTags) {
    for (const task of selectedTasks) enqueue(task, tag);
  }
  if (options.repeatOnly) {
    const repeatTasks = allTasks.filter(t => options.repeatOnly!.includes(t.id));
    if (repeatTasks.length === 0) {
      throw new Error(`No tasks matched --repeat-only ${options.repeatOnly.join(', ')}.`);
    }
    for (const task of repeatTasks) enqueue(task, options.repeatTag);
  }
  return Object.freeze(plannedItems);
}
