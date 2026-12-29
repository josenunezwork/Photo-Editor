import { useDeferredValue, useId, useMemo, useState } from 'react';

import {
  DEFAULT_DESTINATION_BACKGROUND, MAX_DESTINATION_EDGE, MAX_DESTINATION_FILE_KB, MAX_DESTINATION_NAME_LENGTH, MAX_DESTINATION_TEMPLATE_LENGTH, MIN_DESTINATION_EDGE,
  MIN_DESTINATION_FILE_KB, cleanDestinationName, type DestinationFitBy, type DestinationFormat, type DestinationRecipe, type DestinationShape,
} from '@/lib/library/deliverables/destination';
import { destinationExportSettings, destinationNameClashes, destinationNames, destinationTemplateError } from '@/lib/library/deliverables/destinationSettings';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { plannedBatchExportOutput } from '@/ui/projects/batch-export-review-lazy/batchExportDimensions';
import { BUTTON_CHIP, BUTTON_DANGER_GHOST } from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { ColorSwatch } from '@/ui/primitives/ColorSwatch';
import { DraftNumberInput } from '@/ui/primitives/DraftNumberInput';
import { TextField } from '@/ui/primitives/TextField';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { DELIVERABLES_COPY } from '@/ui/projects/destinations/deliverablesCopy';

const COPY = DELIVERABLES_COPY.editor;
const LABEL = 'w-[84px] shrink-0 text-[12px] text-secondary';
const PREVIEW_ROWS = 3;

export interface DestinationDraft { readonly name: string; readonly recipe: DestinationRecipe }

/** Why the draft cannot be saved, by field; both null when it can. */
export function draftProblems({ name, recipe }: DestinationDraft, takenNames: readonly string[]): { name: string | null; template: string | null } {
  const clean = cleanDestinationName(name);
  const error = destinationTemplateError(recipe.nameTemplate);
  return {
    name: clean === '' ? COPY.nameNeeded : takenNames.some(taken => taken.toLowerCase() === clean.toLowerCase()) ? COPY.nameTaken : null,
    template: recipe.nameTemplate.trim() === '' ? COPY.emptyTemplate : error === null ? null
      : error.kind === 'unknown-token' ? COPY.unknownToken(error.token) : COPY.badTemplate,
  };
}

export function DestinationEditor({ draft, onChange, takenNames, universe, projectName, onDelete }: {
  draft: DestinationDraft;
  onChange: (draft: DestinationDraft) => void;
  takenNames: readonly string[];
  universe: readonly LibraryDocumentRef[];
  projectName: string;
  onDelete?: () => void;
}) {
  const { recipe } = draft;
  const id = useId();
  const [now] = useState(() => new Date());
  const [touched, setTouched] = useState(false);
  const problems = draftProblems(draft, takenNames);
  const set = (change: Partial<DestinationRecipe>) => onChange({ ...draft, recipe: { ...recipe, ...change } });
  // Names are planned over the whole project; typing stays ahead of that.
  const shown = useDeferredValue(recipe);
  const preview = useMemo(() => {
    if (universe.length === 0 || destinationTemplateError(shown.nameTemplate) !== null || shown.nameTemplate.trim() === '') return null;
    const settings = destinationExportSettings(shown, now);
    const sample = universe.slice(0, PREVIEW_ROWS);
    const names = destinationNames(sample, universe, projectName, settings, plannedBatchExportOutput);
    const clashes = destinationNameClashes(universe, projectName, settings, plannedBatchExportOutput);
    return {
      rows: sample.map((ref, index) => {
        const size = ref.width > 0 && ref.height > 0 ? plannedBatchExportOutput(ref.width, ref.height, settings) : null;
        return { id: ref.id, title: ref.title, file: names[index]?.fileName ?? '', size: size ? dimensionText(size.width, size.height) : '' };
      }),
      clash: clashes[0] ? { count: clashes.reduce((sum, clash) => sum + clash.photoIds.length, 0), name: clashes[0].name } : null,
    };
  }, [now, projectName, shown, universe]);
  const [clamped, setClamped] = useState<HeldClampNotice | null>(null);
  const clamp = (field: string, unit?: string) => (typed: number, committed: number) => setClamped(heldClampNotice(field, typed, committed, unit));
  const clampText = heldClampText(clamped, {
    [COPY.width]: recipe.width, [COPY.height]: recipe.height, [COPY.longEdge]: recipe.longEdge, [COPY.quality]: recipe.quality, [COPY.limitField]: recipe.maxFileKb,
  });
  const edge = (label: string, key: 'width' | 'height' | 'longEdge') => <DraftNumberInput label={label} unit="px" min={MIN_DESTINATION_EDGE}
    max={MAX_DESTINATION_EDGE} step={1} value={recipe[key]} onClamp={clamp(label, 'px')} onCommit={value => set({ [key]: Math.round(value) })} />;

  return <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_272px] gap-5" data-destination-editor="true">
    <div className="min-h-0 space-y-3.5 overflow-y-auto pr-1">
      <TextField label={COPY.name} labelWidth={84} value={draft.name} maxLength={MAX_DESTINATION_NAME_LENGTH}
        error={touched || problems.name === COPY.nameTaken ? problems.name ?? undefined : undefined}
        onBlur={() => setTouched(true)} onChange={event => onChange({ ...draft, name: event.target.value })} />
      <div className="flex gap-2">
        <span className={LABEL + ' pt-1.5'}>{COPY.shape}</span>
        <div className="min-w-0 flex-1 space-y-2">
          <ToggleGroup label={COPY.shape} value={recipe.shape} onValueChange={value => set({ shape: value as DestinationShape })}
            items={(['canvas', 'fit', 'original'] as const).map(value => ({ value, label: COPY.shapes[value] }))} />
          {recipe.shape === 'canvas' ? <div className="flex flex-wrap gap-3">{edge(COPY.width, 'width')}{edge(COPY.height, 'height')}</div>
            : recipe.shape === 'fit' ? <div className="flex flex-wrap items-center gap-3">
              {edge(COPY.longEdge, 'longEdge')}
              <ToggleGroup label={COPY.fitBy} value={recipe.fitBy === 'width' ? 'width' : 'long-edge'}
                onValueChange={value => set({ fitBy: value as DestinationFitBy })}
                items={(['long-edge', 'width'] as const).map(value => ({ value, label: COPY.fitByChoices[value] }))} />
            </div> : null}
          <p className="text-[11px] leading-4 text-muted">{recipe.shape === 'fit' && recipe.fitBy === 'width' ? COPY.shapeHelpFitWidth : COPY.shapeHelp[recipe.shape]}</p>
        </div>
      </div>
      <div className="pl-[92px] empty:hidden"><ClampNotice text={clampText} /></div>
      <div className="flex min-h-7 items-center gap-2">
        <span className={LABEL}>{COPY.background}</span>
        <ColorSwatch label={COPY.background} hideLabel value={recipe.background ?? DEFAULT_DESTINATION_BACKGROUND} disabled={recipe.background === null}
          onChange={value => set({ background: value.slice(0, 7).toLowerCase() })} />
        {/* JPEG has no see-through pixels to keep. */}
        {recipe.format === 'jpeg' ? null : <Checkbox label={COPY.transparent} checked={recipe.background === null}
          onChange={event => set({ background: event.target.checked ? null : DEFAULT_DESTINATION_BACKGROUND })} />}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className={LABEL + ' -mr-1'}>{COPY.format}</span>
        <ToggleGroup label={COPY.format} value={recipe.format}
          onValueChange={value => set({ format: value as DestinationFormat, ...(value === 'jpeg' && recipe.background === null ? { background: DEFAULT_DESTINATION_BACKGROUND } : {}) })}
          items={(['jpeg', 'png', 'webp'] as const).map(value => ({ value, label: COPY.formats[value] }))} />
        {recipe.format === 'png' ? null : <DraftNumberInput label={COPY.quality} min={10} max={100} step={1} value={recipe.quality} onClamp={clamp(COPY.quality)}
          onCommit={value => set({ quality: Math.round(value) })} />}
      </div>
      {recipe.format === 'png' ? null : <div className="flex gap-2">
        <span className={LABEL} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex min-h-7 flex-wrap items-center gap-3">
            <Checkbox label={COPY.limit} checked={recipe.maxFileKb !== null} onChange={event => set({ maxFileKb: event.target.checked ? 500 : null })} />
            {recipe.maxFileKb === null ? null : <DraftNumberInput label={COPY.limitField} unit="KB" min={MIN_DESTINATION_FILE_KB} max={MAX_DESTINATION_FILE_KB}
              step={50} value={recipe.maxFileKb} onClamp={clamp(COPY.limitField, 'KB')} onCommit={value => set({ maxFileKb: Math.round(value) })} />}
          </div>
          {recipe.maxFileKb === null ? null : <p className="text-[11px] leading-4 text-muted">{recipe.shape === 'canvas' ? COPY.limitExact : COPY.limitFit}</p>}
        </div>
      </div>}
      <div>
        <TextField label={COPY.names} labelWidth={84} value={recipe.nameTemplate} maxLength={MAX_DESTINATION_TEMPLATE_LENGTH} spellCheck={false}
          error={problems.template ?? undefined} onChange={event => set({ nameTemplate: event.target.value })} />
        <div className="mt-2 flex flex-wrap gap-1.5 pl-[92px]">
          {Object.entries(COPY.tokens).map(([token, label]) => <button key={token} type="button" className={BUTTON_CHIP} aria-label={COPY.tokenName(label)}
            disabled={recipe.nameTemplate.length + token.length + 1 > MAX_DESTINATION_TEMPLATE_LENGTH}
            onClick={() => set({ nameTemplate: `${recipe.nameTemplate}${/[}\p{L}\p{N}]$/u.test(recipe.nameTemplate) ? '-' : ''}${token}` })}>{label}</button>)}
        </div>
      </div>
      {onDelete ? <button type="button" className={BUTTON_DANGER_GHOST} onClick={onDelete}>{COPY.delete}</button> : null}
    </div>
    <aside aria-labelledby={`${id}-preview`} className="min-h-0 self-start overflow-y-auto rounded-panel bg-control-fill p-3">
      <h3 id={`${id}-preview`} className="text-[12px] font-semibold text-primary">{COPY.preview}</h3>
      {preview ? <ul className="mt-2 space-y-2" data-destination-preview="true">
        {preview.rows.map(row => <li key={row.id} className="text-[12px] leading-4">
          <p className="break-words font-medium text-primary">{row.file}</p>
          <p className="truncate text-[11px] text-muted" title={row.title}>{[row.size, row.title].filter(Boolean).join(' · ')}</p>
        </li>)}
      </ul> : universe.length === 0 ? <p className="mt-2 text-[12px] text-secondary">{COPY.noPhotos}</p> : null}
      {preview?.clash ? <p role="status" className="mt-3 text-[12px] leading-4 text-warn">{DELIVERABLES_COPY.checks.clash(preview.clash.count, preview.clash.name)}</p> : null}
      <p className="mt-3 text-[11px] leading-4 text-muted">{COPY.colors}</p>
    </aside>
  </div>;
}
