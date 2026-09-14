import { useEffect, useMemo, useState } from 'react';

import {
  historyRecipeMintBlockerCopy,
  historyRecipeStepLabel,
  mintHistoryRecipeV1,
} from '@/lib/automation/recipe/historyRecipeRecorder';
import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/builtInRecipes';
import { loadCustomAutomationRecipes, persistCustomAutomationRecipesResult } from '@/lib/automation/recipe/recipeStorage';
import { automationRecipeWithUniqueId } from '@/lib/automation/recipe/recipeValidation';
import type { Command } from '@/state/history';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';

export function HistoryRecipeRecorderDialog({
  commands,
  onOpenChange,
  onSaved,
  open,
}: {
  readonly commands: readonly Command[];
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved: (name: string) => void;
  readonly open: boolean;
}) {
  const [startIndex, setStartIndex] = useState(0);
  const [endIndex, setEndIndex] = useState(Math.max(0, commands.length - 1));
  const [name, setName] = useState('Recorded History Recipe');
  const [description, setDescription] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setStartIndex(0);
      setEndIndex(Math.max(0, commands.length - 1));
    }
  }, [commands.length, open]);
  const safeStart = Math.min(Math.max(0, startIndex), Math.max(0, commands.length - 1));
  const safeEnd = Math.max(safeStart, Math.min(Math.max(0, endIndex), Math.max(0, commands.length - 1)));
  const mint = useMemo(
    () => mintHistoryRecipeV1(commands, { startIndex: safeStart, endIndex: safeEnd }, { name, description }),
    [commands, description, name, safeEnd, safeStart],
  );
  const canSave = mint.recipe !== null;

  const save = () => {
    if (!mint.recipe) return;
    const existing = loadCustomAutomationRecipes();
    const recipe = automationRecipeWithUniqueId(mint.recipe, [...BUILT_IN_AUTOMATION_RECIPES, ...existing]);
    const persistence = persistCustomAutomationRecipesResult([...existing, recipe]);
    if (persistence.status !== 'saved') {
      setSaveError(persistence.status === 'rolled-back'
        ? 'The recipe could not be saved to this device. The previous library was restored.'
        : 'The recipe save state is uncertain. Check this device’s recipe library before trying again.');
      return;
    }
    onSaved(recipe.name);
    onOpenChange(false);
  };

  return (
    <Dialog description="Records exact supported adjustments, effects, and layer properties. Unsupported commands stay visible and block a partial save." onOpenChange={onOpenChange} open={open} title="Save These Steps as a Recipe…">
      <div className="space-y-4">
        <p className="text-[12px] leading-5 text-secondary" id="history-recipe-recorder-description">
          Records exact adjustments, effects, and layer visibility, opacity, or blend mode retained by local History. Commands without an exact reusable form are listed below and are never guessed or omitted. Layer-scoped steps replay on the active layer of each batch target; document-scoped adjustments add a new adjustment layer.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <HistoryRangeSelect commands={commands} label="From" onChange={setStartIndex} value={safeStart} />
          <HistoryRangeSelect commands={commands} label="Through" min={safeStart} onChange={setEndIndex} value={safeEnd} />
        </div>
        <label className="grid gap-1 text-[11px] text-secondary">
          Recipe Name
          <input aria-label="Recipe name" className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary" maxLength={96} onChange={(event) => setName(event.currentTarget.value)} value={name} />
        </label>
        <label className="grid gap-1 text-[11px] text-secondary">
          Description
          <textarea aria-label="Recipe description" className="focus-ring min-h-16 rounded border border-border bg-input px-2 py-1.5 text-[12px] text-primary" maxLength={320} onChange={(event) => setDescription(event.currentTarget.value)} value={description} />
        </label>
        <section aria-labelledby="recipe-preview-heading" className="rounded border border-border bg-input p-2">
          <h3 className="text-[11px] font-medium text-primary" id="recipe-preview-heading">Recipe Preview</h3>
          {mint.recipe ? (
            <ol className="mt-2 space-y-1 text-[11px] text-secondary">
              {mint.recipe.steps.map((step, index) => <li key={index.toString()}>{(index + 1).toString()}. {historyRecipeStepLabel(step)}</li>)}
            </ol>
          ) : (
            <p className="mt-1 text-[11px] text-muted">Adjustments, effects, and layer visibility, opacity, or blend mode can be recorded only when every selected command retains an exact reusable form.</p>
          )}
        </section>
        {mint.blockers.length > 0 ? (
          <section aria-labelledby="recipe-blockers-heading" className="rounded border border-warn-border bg-warn-surface p-2">
            <h3 className="text-[11px] font-medium text-primary" id="recipe-blockers-heading">Commands Not Included</h3>
            <ul className="mt-1 space-y-1 text-[10px] leading-4 text-secondary">
              {mint.blockers.map((blocker) => <li key={blocker.historyIndex.toString()}><span className="text-primary">{blocker.label}</span> — {historyRecipeMintBlockerCopy(blocker)}</li>)}
            </ul>
          </section>
        ) : null}
        {saveError ? <p className="rounded border border-danger bg-danger-surface px-2 py-1.5 text-[11px] text-primary" role="status">{saveError}</p> : null}
        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <button className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-border bg-input px-3 text-[12px] text-secondary hover:bg-hover hover:text-primary`} onClick={() => onOpenChange(false)} type="button">Cancel</button>
          <button className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary hover:bg-action hover:text-white disabled:cursor-not-allowed disabled:opacity-40`} disabled={!canSave} onClick={save} type="button">Save Recipe</button>
        </div>
      </div>
    </Dialog>
  );
}

function HistoryRangeSelect({ commands, label, min = 0, onChange, value }: {
  readonly commands: readonly Command[];
  readonly label: string;
  readonly min?: number;
  readonly onChange: (index: number) => void;
  readonly value: number;
}) {
  return <label className="grid gap-1 text-[11px] text-secondary">
    {label}
    <select aria-label={label + ' history step'} className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary" onChange={(event) => onChange(Number(event.currentTarget.value))} value={value}>
      {commands.map((command, index) => <option disabled={index < min} key={index.toString()} value={index}>{(index + 1).toString()}. {command.label}</option>)}
    </select>
  </label>;
}
