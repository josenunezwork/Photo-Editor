import { useLayoutEffect, useRef, useState } from 'react';

import type { AgentAcceptedMutationLedgerV1 } from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/recipes';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { appendCustomAutomationRecipeStrict, readStrictCustomAutomationRecipeInventory } from '@/lib/automation/recipe/recipeStorage';
import { automationRecipeWithUniqueId, cloneAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import type {
  AgentRunRecipeHandoffAttempt,
  AgentRunRecipeHandoffBinding,
  AgentRunRecipeHandoffView,
  AgentRunRecipeProjectHandler,
  AgentRunRecipeStorageStatus,
} from './agentRunRecipeHandoffTypes';

const MAX_RETAINED_TEXT_UNITS = 64 * 1024;
const EMPTY_VIEW: AgentRunRecipeHandoffView = { attempt: null, pending: false, issue: null };

/** Counts retained strings plus their JSON spelling before making the detached copy. */
function retainedTextUnits(value: unknown): number {
  if (typeof value === 'string') {
    let units = value.length + 2;
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      if (code === 34 || code === 92 || code === 8 || code === 9 || code === 10 || code === 12 || code === 13) units += 2;
      else if (code < 32) units += 6;
      else if (code >= 0xd800 && code <= 0xdbff) {
        const next = value.charCodeAt(index + 1);
        if (next >= 0xdc00 && next <= 0xdfff) { units += 2; index += 1; }
        else units += 6;
      } else if (code >= 0xdc00 && code <= 0xdfff) units += 6;
      else units += 1;
    }
    return units;
  }
  if (value === null) return 4;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).length;
  if (Array.isArray(value)) return 2 + Math.max(0, value.length - 1) + value.reduce<number>((total, entry) => total + retainedTextUnits(entry), 0);
  if (typeof value === 'object') {
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined);
    return 2 + Math.max(0, entries.length - 1) + entries.reduce((total, [key, entry]) => total + retainedTextUnits(key) + 1 + retainedTextUnits(entry), 0);
  }
  return 0;
}

function storageConfirmed(status: AgentRunRecipeStorageStatus): boolean {
  return status === 'saved' || status === 'already-readable';
}

function captureBinding(run: { readonly runId: string | null; readonly ledger: WeakRef<AgentAcceptedMutationLedgerV1>; readonly mutationsUsed: number }): AgentRunRecipeHandoffBinding | null {
  const editor = useEditorStore.getState();
  const document = editor.document;
  if (!document || !run.runId) return null;
  return {
    ledger: run.ledger, runId: run.runId, mutationsUsed: run.mutationsUsed,
    documentId: document.id, documentRevision: document.revision,
    replacementEpoch: editor.documentReplacementEpoch,
  };
}

function prepareAttempt(recipe: AutomationRecipe, selectedProjectId: string | null, binding: AgentRunRecipeHandoffBinding):
  { readonly issue: null; readonly attempt: AgentRunRecipeHandoffAttempt; readonly raw: string | null } |
  { readonly issue: 'unreadable' | 'too-large' | 'unavailable' } {
  const inventory = readStrictCustomAutomationRecipeInventory();
  if (inventory.status !== 'readable') return { issue: 'unreadable' };
  try {
    // The native unique-id helper copies first; reserve its scalar suffix before calling it.
    if (retainedTextUnits(recipe) + 128 > MAX_RETAINED_TEXT_UNITS) return { issue: 'too-large' };
    const unique = automationRecipeWithUniqueId(recipe, [...BUILT_IN_AUTOMATION_RECIPES, ...inventory.recipes]);
    if (retainedTextUnits(unique) > MAX_RETAINED_TEXT_UNITS) return { issue: 'too-large' };
    return {
      issue: null, raw: inventory.raw,
      attempt: {
        binding, recipe: unique, comparisonText: JSON.stringify(unique), selectedProjectId,
        storage: 'absent', handoffIssued: false, project: null,
      },
    };
  } catch { return { issue: 'unavailable' }; }
}

function appendAttempt(attempt: AgentRunRecipeHandoffAttempt, stillAdmitted: () => boolean, expectedPrior?: { readonly raw: string | null }): AgentRunRecipeStorageStatus {
  const inventory = expectedPrior ? { status: 'readable' as const, raw: expectedPrior.raw } : readStrictCustomAutomationRecipeInventory();
  if (inventory.status !== 'readable') return 'unreadable';
  try { return appendCustomAutomationRecipeStrict(attempt.recipe, inventory.raw, stillAdmitted).status; }
  catch { return 'uncertain'; }
}

function observeStoredAttempt(attempt: AgentRunRecipeHandoffAttempt): AgentRunRecipeStorageStatus {
  const inventory = readStrictCustomAutomationRecipeInventory();
  if (inventory.status !== 'readable') return 'unreadable';
  const existing = inventory.recipes.find((recipe) => recipe.id === attempt.recipe.id);
  if (!existing) return 'absent';
  try {
    return retainedTextUnits(existing) <= MAX_RETAINED_TEXT_UNITS &&
      JSON.stringify(cloneAutomationRecipe(existing)) === attempt.comparisonText ? 'already-readable' : 'conflict';
  } catch { return 'uncertain'; }
}

export function useAgentRunRecipeHandoff({ ledger, runId, mutationsUsed, visible, documentRevision, replacementEpoch, isRunCurrent, onOpenProject, onNavigateProject }: {
  readonly ledger: AgentAcceptedMutationLedgerV1;
  readonly runId: string | null;
  readonly mutationsUsed: number;
  readonly visible: boolean;
  readonly documentRevision: number | null;
  readonly replacementEpoch: number;
  readonly isRunCurrent: (binding: AgentRunRecipeHandoffBinding) => boolean;
  readonly onOpenProject: AgentRunRecipeProjectHandler;
  readonly onNavigateProject: AgentRunRecipeProjectHandler;
}) {
  const [view, setView] = useState<AgentRunRecipeHandoffView>(EMPTY_VIEW);
  const attemptRef = useRef<AgentRunRecipeHandoffAttempt | null>(null);
  const activeRef = useRef<{ live: boolean; generation: number; unsubscribe: (() => void) | null }>({ live: false, generation: 0, unsubscribe: null });
  const pendingRef = useRef(false);
  const run = { runId, ledger: new WeakRef(ledger), mutationsUsed };

  useLayoutEffect(() => {
    activeRef.current.live = visible;
    attemptRef.current = null;
    setView(EMPTY_VIEW);
    return () => {
      activeRef.current.live = false;
      activeRef.current.generation += 1;
      attemptRef.current = null;
      activeRef.current.unsubscribe?.();
      activeRef.current.unsubscribe = null;
    };
  }, [ledger, runId, mutationsUsed, visible, documentRevision, replacementEpoch]);

  const isCurrent = (attempt: AgentRunRecipeHandoffAttempt): boolean =>
    activeRef.current.live && attemptRef.current === attempt && isRunCurrent(attempt.binding);

  const publish = (previous: AgentRunRecipeHandoffAttempt, next: AgentRunRecipeHandoffAttempt): boolean => {
    if (!isCurrent(previous)) return false;
    attemptRef.current = next;
    setView({ attempt: next, pending: pendingRef.current, issue: null });
    return true;
  };

  const handoff = async (attempt: AgentRunRecipeHandoffAttempt, navigationOnly: boolean) => {
    if (!isCurrent(attempt) || !storageConfirmed(attempt.storage)) return;
    if (navigationOnly ? !attempt.project?.projectId : attempt.handoffIssued) return;
    const issued = navigationOnly ? attempt : { ...attempt, handoffIssued: true };
    if (!publish(attempt, issued)) return;
    try {
      const outcome = await (navigationOnly ? onNavigateProject : onOpenProject)({
        binding: issued.binding,
        projectId: navigationOnly ? issued.project!.projectId : issued.selectedProjectId,
        isCurrent: () => isCurrent(issued),
      });
      if (outcome.navigation === 'retired') {
        if (attemptRef.current === issued) { attemptRef.current = null; setView(EMPTY_VIEW); }
        return;
      }
      publish(issued, { ...issued, project: navigationOnly && issued.project ? { ...outcome, photo: issued.project.photo } : outcome });
    } catch {
      publish(issued, { ...issued, project: {
        projectId: navigationOnly ? issued.project?.projectId ?? null : null,
        photo: navigationOnly ? issued.project?.photo ?? 'not-issued' : 'unconfirmed',
        navigation: 'unconfirmed',
      } });
    }
  };

  const save = (attempt: AgentRunRecipeHandoffAttempt, expectedPrior?: { readonly raw: string | null }): AgentRunRecipeHandoffAttempt | null => {
    if (!isCurrent(attempt)) return null;
    const storage = appendAttempt(attempt, () => isCurrent(attempt), expectedPrior);
    const next = { ...attempt, storage };
    return publish(attempt, next) ? next : null;
  };

  const perform = async (operation: () => void | Promise<void>) => {
    if (!activeRef.current.live || pendingRef.current) return;
    if (!activeRef.current.unsubscribe) {
      const retire = () => {
        activeRef.current.generation += 1;
        attemptRef.current = null;
        activeRef.current.unsubscribe?.();
        activeRef.current.unsubscribe = null;
        setView(EMPTY_VIEW);
      };
      // Both endpoints preserve departure through a synchronous nested return.
      const stopWorkspace = useAgentWorkspaceStore.subscribe((state, previous) => {
        if (!state.open || !previous.open || state.surface !== 'legacy' || previous.surface !== 'legacy' ||
          state.editorPanelsVisible || previous.editorPanelsVisible) retire();
      });
      const stopEditor = useEditorStore.subscribe((state, previous) => {
        if (state.hubOpen || previous.hubOpen || state.zenMode || previous.zenMode ||
          state.document !== previous.document || state.document?.revision !== previous.document?.revision ||
          state.documentReplacementEpoch !== previous.documentReplacementEpoch ||
          state.history.undoStack !== previous.history.undoStack || state.history.redoStack !== previous.history.redoStack) retire();
      });
      activeRef.current.unsubscribe = () => { stopWorkspace(); stopEditor(); };
    }
    pendingRef.current = true;
    setView((current) => ({ ...current, pending: true }));
    try { await operation(); }
    finally {
      pendingRef.current = false;
      const attempt = attemptRef.current;
      if (activeRef.current.live) {
        if (attempt && !isRunCurrent(attempt.binding)) { attemptRef.current = null; setView(EMPTY_VIEW); }
        else setView((current) => ({ ...current, pending: false }));
      }
      if (!attemptRef.current) {
        activeRef.current.unsubscribe?.();
        activeRef.current.unsubscribe = null;
      }
    }
  };

  const begin = (recipe: AutomationRecipe, selectedProjectId: string | null): AgentRunRecipeHandoffAttempt | null => {
    if (attemptRef.current) return null;
    const generation = activeRef.current.generation;
    const binding = captureBinding(run);
    if (!binding || !isRunCurrent(binding)) { setView({ ...EMPTY_VIEW, issue: 'unavailable' }); return null; }
    const prepared = prepareAttempt(recipe, selectedProjectId, binding);
    if (!activeRef.current.live || activeRef.current.generation !== generation || !isRunCurrent(binding)) return null;
    if (prepared.issue !== null) { setView({ ...EMPTY_VIEW, issue: prepared.issue }); return null; }
    const attempt = prepared.attempt;
    attemptRef.current = attempt;
    setView({ attempt, pending: true, issue: null });
    return save(attempt, { raw: prepared.raw });
  };

  const start = (recipe: AutomationRecipe, selectedProjectId: string | null) => perform(async () => {
    const saved = begin(recipe, selectedProjectId);
    if (saved && storageConfirmed(saved.storage)) await handoff(saved, false);
  });

  const check = () => perform(() => {
    const attempt = attemptRef.current;
    if (!attempt || !isCurrent(attempt)) return;
    const storage = observeStoredAttempt(attempt);
    publish(attempt, { ...attempt, storage });
  });

  const retry = () => perform(() => {
    const attempt = attemptRef.current;
    if (attempt && !storageConfirmed(attempt.storage)) save(attempt);
  });
  const open = () => perform(async () => {
    const attempt = attemptRef.current;
    if (attempt) await handoff(attempt, attempt.handoffIssued);
  });

  return { view, start, check, retry, open };
}
