/**
 * One export with several saved presets: the folder each preset writes into and the order the presets run in.
 * Pure: the caller supplies the single-preset export, so a folder or a ZIP runs exactly the path one preset uses.
 */
import type { BatchExportFailure, BatchExportPlanEntry, ControlledProjectExportResult } from '@/lib/library/batchExport';
import { batchExportBaseName, exportNameKey, reserveExportFileName, sanitizeBatchExportStem } from '@/lib/library/batchExportNames';
import type { BatchExportSettings } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';

/** Fewer ticked presets than this export as one ordinary export. */
export const MIN_PRESET_BATCH = 2;

/** One preset's share of the export: its own settings, file names and folder. */
export interface PresetExportRun {
  readonly presetId: string;
  readonly presetName: string;
  /** The subfolder (folder destination) or top folder (ZIP) this preset writes into. */
  readonly folderName: string;
  readonly settings: BatchExportSettings;
  readonly names: readonly BatchExportPlanEntry[];
  /** This preset's own photos, when the presets do not all take the same ones; absent means the export's photos. */
  readonly refs?: readonly LibraryDocumentRef[];
  /** The progress line's words for this part, in place of "Preset 2 of 3: Name". */
  readonly progress?: string;
}

/** Every photo any preset takes, once; null when the presets all take the export's photos. */
export function presetRunPhotoIds(runs: readonly PresetExportRun[]): readonly string[] | null {
  return runs.some(run => run.refs) ? [...new Set(runs.flatMap(run => (run.refs ?? []).map(ref => ref.id)))] : null;
}

/**
 * Folder names for the ticked presets, in order, through the file-name planner's own rules: characters a file system
 * cannot hold become `_`, a name Windows reserves (CON, NUL…) gets a leading `_`, and two names that would land in one
 * folder get ` (2)`, ` (3)`… A dot in the name stays ("Site v1.2"): a folder has no extension to strip.
 * Finishing a stopped export: a preset with a folder in `kept` (same order) writes into it again whatever its name is
 * now, and every folder in `taken` (all the stopped export wrote, a deleted preset's included) is left to its preset.
 */
export function presetFolderNames(
  presetNames: readonly string[],
  kept: readonly (string | undefined)[] = [],
  taken: readonly string[] = [],
): string[] {
  const used = new Set([...taken, ...kept.filter(folder => folder !== undefined)].map(exportNameKey));
  return presetNames.map((name, index) => {
    const folder = kept[index];
    if (folder !== undefined) return folder;
    const stem = sanitizeBatchExportStem(name) || 'Preset';
    // The planner's base name prefixes `_` only for a reserved stem; the stem is already sanitised.
    const reserved = batchExportBaseName(stem).startsWith('_') && !stem.startsWith('_');
    return reserveExportFileName(reserved ? `_${stem}` : stem, '', used);
  });
}

export type PresetRunStatus = 'completed' | 'stopped' | 'failed' | 'not-run';

export interface PresetRunResult {
  readonly presetName: string;
  readonly folderName: string;
  readonly status: PresetRunStatus;
  readonly exported: number;
  readonly failed: number;
}

export interface PresetSequenceResult<R extends ControlledProjectExportResult> {
  readonly results: readonly PresetRunResult[];
  /** One entry per preset that ran; null where its export gave no outcome. */
  readonly outcomes: readonly (R | null)[];
}

/**
 * Runs the presets one after another. A preset that was stopped, gave no outcome or threw ends the sequence: the
 * presets after it are reported as not run and never start.
 */
export async function runPresetSequence<R extends ControlledProjectExportResult>(
  runs: readonly PresetExportRun[],
  runOne: (run: PresetExportRun, index: number) => Promise<R | null>,
): Promise<PresetSequenceResult<R>> {
  const results: PresetRunResult[] = [];
  const outcomes: (R | null)[] = [];
  let ended = false;
  for (const [index, run] of runs.entries()) {
    const base = { presetName: run.presetName, folderName: run.folderName };
    if (ended) {
      results.push({ ...base, status: 'not-run', exported: 0, failed: 0 });
      continue;
    }
    let outcome = null as R | null;
    try {
      outcome = await runOne(run, index);
    } catch {
      outcome = null;
    }
    outcomes.push(outcome);
    if (!outcome) {
      ended = true;
      results.push({ ...base, status: 'failed', exported: 0, failed: 0 });
      continue;
    }
    if (outcome.termination === 'stopped') ended = true;
    results.push({
      ...base,
      status: outcome.termination,
      exported: outcome.summary.succeeded,
      failed: outcome.summary.failed.length,
    });
  }
  return { results, outcomes };
}

/**
 * One result for the photo list: a photo counts as saved only when every chosen preset produced an outcome and saved
 * it; a failure in any preset is kept (first reason wins). When any entry is `null` (a preset gave no outcome) or
 * `discardDelivered` is set (a preset never ran, or a ZIP was never saved), nothing counts as saved. With `asked` (one
 * list per outcome, for presets that take different photos) a photo needs only the presets that were asked for it.
 */
export function mergePresetOutcomes<R extends ControlledProjectExportResult>(
  outcomes: readonly (R | null)[],
  options: { readonly stopped: boolean; readonly discardDelivered?: string;
    readonly asked?: { readonly all: readonly string[]; readonly byOutcome: readonly ReadonlySet<string>[] } },
): R | null {
  const ran = outcomes.filter((outcome): outcome is R => outcome !== null);
  const last = ran.at(-1);
  if (!last) return null;
  const failedById = new Map<string, BatchExportFailure>();
  for (const outcome of ran) {
    for (const failure of outcome.summary.failed) if (!failedById.has(failure.id)) failedById.set(failure.id, failure);
  }
  const skippedById = new Map<string, BatchExportFailure>();
  const { asked } = options;
  const writtenSets = asked ? outcomes.map(outcome => new Set(outcome?.delivery?.written ?? [])) : [];
  let written: string[] | null = asked
    ? asked.all.filter(id => writtenSets.every((ids, index) => ids.has(id) || !asked.byOutcome[index]?.has(id))) : null;
  for (const outcome of ran) {
    const delivery = outcome.delivery;
    const ids = new Set(delivery?.written ?? []);
    if (!asked) written = written === null ? [...ids] : written.filter(id => ids.has(id));
    for (const entry of delivery?.skipped ?? []) if (!skippedById.has(entry.id)) skippedById.set(entry.id, entry);
  }
  const missingOutcome = ran.length < outcomes.length;
  let saved = (written ?? []).filter(id => !failedById.has(id));
  if (options.discardDelivered !== undefined || missingOutcome) {
    if (options.discardDelivered !== undefined) {
      for (const outcome of ran) {
        for (const id of outcome.delivery?.written ?? []) {
          if (!failedById.has(id) && !skippedById.has(id)) {
            skippedById.set(id, { id, title: id, reason: options.discardDelivered });
          }
        }
      }
    }
    saved = [];
  }
  const savedSet = new Set(saved);
  const skipped = [...skippedById.values()].filter(entry => !savedSet.has(entry.id) && !failedById.has(entry.id));
  const failed = [...failedById.values()];
  const total = asked?.all.length ?? last.summary.total;
  const succeeded = saved.length;
  return {
    ...last,
    summary: { total, succeeded, failed },
    processed: options.discardDelivered !== undefined || missingOutcome
      ? 0
      : asked ? Math.min(total, succeeded + failed.length + skipped.length)
        : Math.min(...ran.map(outcome => outcome.processed)),
    termination: options.stopped ? 'stopped' : 'completed',
    unrequested: Math.max(0, total - succeeded - failed.length),
    ...(last.delivery ? { delivery: { kind: last.delivery.kind, written: saved, skipped } } : {}),
  };
}
