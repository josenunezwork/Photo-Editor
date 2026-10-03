import { historyRecipeStepLabel } from '@/lib/automation/recipe/historyRecipeRecorder';
import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';

import { HISTORY_RECORDER_COPY } from './historyRecorderCopy';

/** Display native-minted values verbatim; presentation does not fill absent replay fields. */
export function HistoryRecorderDetails({ steps }: { readonly steps: readonly AutomationRecipeStep[] }) {
  return <ol className="mt-2 space-y-2 text-[11px] text-secondary">
    {steps.map((step, index) => <li className="rounded border border-border p-2" key={index}>
      <p className="text-primary">{(index + 1).toString()}. {historyRecipeStepLabel(step)}</p>
      <p>{step.type === 'minted-layer-property' ? HISTORY_RECORDER_COPY.replayLayer
        : step.type === 'minted-effect-add' || step.type === 'minted-adjustment-add'
          ? step.scope === 'layer' ? HISTORY_RECORDER_COPY.replayLayer : HISTORY_RECORDER_COPY.replayDocument
          : HISTORY_RECORDER_COPY.replayNative}</p>
      {step.type === 'minted-effect-add' || step.type === 'minted-adjustment-add' ? <dl className="mt-1 space-y-1 break-words">
        <div><dt className="text-primary">{HISTORY_RECORDER_COPY.operation}</dt><dd>{step.op}</dd></div>
        <div><dt className="text-primary">{HISTORY_RECORDER_COPY.opacity}</dt><dd>{step.opacityBps === undefined ? HISTORY_RECORDER_COPY.notStored : (step.opacityBps / 100).toString() + '%'}</dd></div>
        <div><dt className="text-primary">{HISTORY_RECORDER_COPY.params}</dt><dd>{step.params === undefined ? HISTORY_RECORDER_COPY.notStored : Object.keys(step.params).length === 0 ? HISTORY_RECORDER_COPY.noOverrides : <dl className="space-y-1">{Object.entries(step.params).map(([key, value]) => <div key={key}><dt>{key}</dt><dd className="whitespace-pre-wrap font-mono">{JSON.stringify(value)}</dd></div>)}</dl>}</dd></div>
      </dl> : step.type === 'minted-layer-property' ? <dl className="mt-1 space-y-1 break-words">
        <div><dt className="text-primary">{HISTORY_RECORDER_COPY.visibility}</dt><dd>{step.visible === undefined ? HISTORY_RECORDER_COPY.unchanged : step.visible ? HISTORY_RECORDER_COPY.visible : HISTORY_RECORDER_COPY.hidden}</dd></div>
        <div><dt className="text-primary">{HISTORY_RECORDER_COPY.opacity}</dt><dd>{step.opacityBps === undefined ? HISTORY_RECORDER_COPY.unchanged : (step.opacityBps / 100).toString() + '%'}</dd></div>
        <div><dt className="text-primary">{HISTORY_RECORDER_COPY.blendMode}</dt><dd>{step.blendMode ?? HISTORY_RECORDER_COPY.unchanged}</dd></div>
      </dl> : null}
      <details className="mt-1">
        <summary className="focus-ring cursor-pointer rounded text-primary">{HISTORY_RECORDER_COPY.values}</summary>
        <pre className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px]">{JSON.stringify(step, null, 2)}</pre>
      </details>
    </li>)}
  </ol>;
}
