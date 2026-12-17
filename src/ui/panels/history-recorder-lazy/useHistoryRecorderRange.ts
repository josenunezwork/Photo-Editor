import { useLayoutEffect, useRef, useState } from 'react';

import { mintHistoryRecipeV1, type HistoryRecipeMintResultV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import type { Command } from '@/state/history';
import type { HistoryRecipeWorkflow } from '@/ui/panels/useHistoryRecipeWorkflow';

interface Endpoint { readonly command: WeakRef<Command> }
export interface HistoryRecorderRow { readonly index: number; readonly label: string }

/** Only weak endpoint identities and scalar rows survive the native stack read. */
export function useHistoryRecorderRange(workflow: HistoryRecipeWorkflow, name: string, description: string) {
  const endpointsRef = useRef<{ from: Endpoint | null; through: Endpoint | null }>({ from: null, through: null });
  const defaultedVisitRef = useRef<object | null>(null);
  const [from, setFrom] = useState<number | null>(null);
  const [through, setThrough] = useState<number | null>(null);
  const [rows, setRows] = useState<readonly HistoryRecorderRow[]>([]);
  const [preview, setPreview] = useState<HistoryRecipeMintResultV1 | null>(null);
  const [endpointLost, setEndpointLost] = useState(false);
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
    // Start each visit on the whole history (first → last) so a recipe is one Save away.
    if (defaultedVisitRef.current !== visit) {
      defaultedVisitRef.current = visit;
      const first = commands[0];
      const last = commands[commands.length - 1];
      if (first && last && !endpointsRef.current.from && !endpointsRef.current.through) {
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
  return { rows, from, through, preview: phase === 'reviewed' ? preview : null, endpointLost, select, admittedRecipe };
}
