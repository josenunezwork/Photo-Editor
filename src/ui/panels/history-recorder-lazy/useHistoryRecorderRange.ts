import { useLayoutEffect, useRef, useState } from 'react';

import { mintHistoryRecipeV1, type HistoryRecipeMintResultV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import type { Command } from '@/state/history';
import type { SaveStepsWorkflow } from '@/ui/panels/useSaveSteps';

interface Endpoint { readonly command: WeakRef<Command> }
export interface HistoryRecorderRow { readonly index: number; readonly label: string }

/** The longest part of History that can be repeated, the latest of two as long; the whole when no part can. */
function repeatableRange(commands: readonly Command[]): { start: number; end: number } {
  const last = commands.length - 1;
  const whole = { start: 0, end: last };
  const details = { name: '', description: '' };
  const blocked = mintHistoryRecipeV1(commands, { startIndex: 0, endIndex: last }, details).blockers.map((blocker) => blocker.historyIndex);
  if (blocked.length === 0) return whole;
  let best: { start: number; end: number } | null = null;
  let start = 0;
  for (const stop of [...blocked, last + 1]) {
    const end = stop - 1;
    if (end >= start && (!best || end - start >= best.end - best.start)
      && mintHistoryRecipeV1(commands, { startIndex: start, endIndex: end }, details).recipe) best = { start, end };
    start = stop + 1;
  }
  return best ?? whole;
}

/** Only weak endpoint identities and scalar rows survive the native stack read. */
export function useHistoryRecorderRange(workflow: SaveStepsWorkflow, name: string, description: string) {
  const endpointsRef = useRef<{ from: Endpoint | null; through: Endpoint | null }>({ from: null, through: null });
  const defaultedVisitRef = useRef<object | null>(null);
  const [from, setFrom] = useState<number | null>(null);
  const [through, setThrough] = useState<number | null>(null);
  const [rows, setRows] = useState<readonly HistoryRecorderRow[]>([]);
  const [preview, setPreview] = useState<HistoryRecipeMintResultV1 | null>(null);
  const [endpointLost, setEndpointLost] = useState(false);
  /** The visit opened on a part of History, and the person has not picked another. */
  const [narrowed, setNarrowed] = useState(false);
  const review = workflow.review;
  const read = workflow.read;
  const visit = review?.visit;
  const revision = review?.revision;
  const phase = review?.phase;

  useLayoutEffect(() => {
    if (!visit || phase !== 'reviewed') { setPreview(null); return; }
    const live = read(visit);
    if (!live) { setPreview(null); return; }
    const commands = live.history.undoStack;
    // Start each visit on what can be saved, so a recipe is one Save away; the dialog says when that is not all of it.
    if (defaultedVisitRef.current !== visit) {
      defaultedVisitRef.current = visit;
      const picked = repeatableRange(commands);
      const first = commands[picked.start];
      const last = commands[picked.end];
      if (first && last && !endpointsRef.current.from && !endpointsRef.current.through) {
        setNarrowed(picked.end - picked.start + 1 < commands.length);
        endpointsRef.current = { from: { command: new WeakRef(first) }, through: { command: new WeakRef(last) } };
      }
    }
    const resolve = (endpoint: Endpoint | null) => endpoint ? commands.indexOf(endpoint.command.deref()!) : -1;
    const start = resolve(endpointsRef.current.from);
    const end = resolve(endpointsRef.current.through);
    setFrom(start < 0 ? null : start);
    setThrough(end < 0 ? null : end);
    setEndpointLost(Boolean(endpointsRef.current.from && start < 0 || endpointsRef.current.through && end < 0));
    setRows(commands.map((command, index) => ({ index, label: command.label.slice(0, 240) })));
    setPreview(start >= 0 && end >= start ? mintHistoryRecipeV1(commands, { startIndex: start, endIndex: end }, { name, description }) : null);
  }, [description, name, phase, read, revision, visit]);

  const select = (kind: 'from' | 'through', index: number | null) => {
    if (!visit) return;
    const live = read(visit);
    if (!live) return;
    setNarrowed(false);
    const command = index === null ? null : live.history.undoStack[index];
    endpointsRef.current[kind] = command && index !== null ? { command: new WeakRef(command) } : null;
    const start = kind === 'from' ? index : from;
    const end = kind === 'through' ? index : through;
    setFrom(start); setThrough(end);
    setEndpointLost(false);
    setPreview(start !== null && end !== null && end >= start
      ? mintHistoryRecipeV1(live.history.undoStack, { startIndex: start, endIndex: end }, { name, description }) : null);
  };
  const admittedRecipe = () => {
    if (!visit || !preview?.recipe || from === null || through === null) return null;
    const live = read(visit);
    if (!live) return null;
    if (live.history.undoStack[from] !== endpointsRef.current.from?.command.deref()
      || live.history.undoStack[through] !== endpointsRef.current.through?.command.deref()) {
      workflow.invalidate(visit);
      return null;
    }
    const current = mintHistoryRecipeV1(live.history.undoStack, { startIndex: from, endIndex: through }, { name, description });
    if (!current.recipe || JSON.stringify(current.recipe) !== JSON.stringify(preview.recipe)) {
      workflow.invalidate(visit);
      return null;
    }
    return current.recipe;
  };
  return { rows, from, through, preview: phase === 'reviewed' ? preview : null, endpointLost, narrowed, select, admittedRecipe };
}
