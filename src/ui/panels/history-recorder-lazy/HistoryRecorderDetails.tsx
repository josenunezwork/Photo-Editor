import { Check } from 'lucide-react';

import { historyRecipeStepLabel } from '@/lib/automation/recipe/historyRecipeRecorder';
import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { DialogDetails } from '@/ui/primitives/dialogParts';

import { HISTORY_RECORDER_COPY } from './historyRecorderCopy';

function replayScopeCopy(step: AutomationRecipeStep): string {
  if (step.type === 'minted-layer-property') return HISTORY_RECORDER_COPY.replayLayer;
  if (step.type === 'minted-effect-add' || step.type === 'minted-adjustment-add') {
    return step.scope === 'layer' ? HISTORY_RECORDER_COPY.replayLayer : HISTORY_RECORDER_COPY.replayDocument;
  }
  return HISTORY_RECORDER_COPY.replayNative;
}

function DetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-secondary">{label}</dt>
      <dd className={`min-w-0 break-words text-right tabular-nums text-primary${mono ? ' font-mono text-[11px]' : ''}`}>
        {value}
      </dd>
    </div>
  );
}

/** Display recorded values as-is; presentation does not fill absent replay fields. */
export function HistoryRecorderDetails({ steps }: { readonly steps: readonly AutomationRecipeStep[] }) {
  return (
    <ol className="divide-y divide-hairline rounded-floating bg-control-fill">
      {steps.map((step, index) => (
        <li className="px-3 py-2.5" key={index}>
          <div className="flex items-start gap-2">
            <Check aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" strokeWidth={2} />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium leading-4 text-primary">
                {(index + 1).toString()}. {historyRecipeStepLabel(step)}
              </p>
              <p className="mt-0.5 text-[11px] leading-4 text-muted">{replayScopeCopy(step)}</p>
            </div>
          </div>
          {step.type === 'minted-effect-add' || step.type === 'minted-adjustment-add' ? (
            <dl className="mt-2 space-y-1 text-[12px] leading-4">
              <DetailRow label={HISTORY_RECORDER_COPY.operation} value={step.op} />
              <DetailRow
                label={HISTORY_RECORDER_COPY.opacity}
                value={step.opacityBps === undefined ? HISTORY_RECORDER_COPY.notStored : `${(step.opacityBps / 100).toString()}%`}
              />
              {step.params === undefined ? (
                <DetailRow label={HISTORY_RECORDER_COPY.params} value={HISTORY_RECORDER_COPY.notStored} />
              ) : Object.keys(step.params).length === 0 ? (
                <DetailRow label={HISTORY_RECORDER_COPY.params} value={HISTORY_RECORDER_COPY.noOverrides} />
              ) : (
                <div className="space-y-1 pt-0.5">
                  <dt className="text-secondary">{HISTORY_RECORDER_COPY.params}</dt>
                  <dd>
                    <dl className="space-y-1 pl-2">
                      {Object.entries(step.params).map(([key, value]) => (
                        <DetailRow key={key} label={key} mono value={JSON.stringify(value)} />
                      ))}
                    </dl>
                  </dd>
                </div>
              )}
            </dl>
          ) : step.type === 'minted-layer-property' ? (
            <dl className="mt-2 space-y-1 text-[12px] leading-4">
              <DetailRow
                label={HISTORY_RECORDER_COPY.visibility}
                value={step.visible === undefined ? HISTORY_RECORDER_COPY.unchanged : step.visible ? HISTORY_RECORDER_COPY.visible : HISTORY_RECORDER_COPY.hidden}
              />
              <DetailRow
                label={HISTORY_RECORDER_COPY.opacity}
                value={step.opacityBps === undefined ? HISTORY_RECORDER_COPY.unchanged : `${(step.opacityBps / 100).toString()}%`}
              />
              <DetailRow
                label={HISTORY_RECORDER_COPY.blendMode}
                value={step.blendMode ?? HISTORY_RECORDER_COPY.unchanged}
              />
            </dl>
          ) : null}
          <div className="mt-2">
            <DialogDetails summary={HISTORY_RECORDER_COPY.values}>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 font-mono text-[11px] leading-4 text-secondary">
                {JSON.stringify(step, null, 2)}
              </pre>
            </DialogDetails>
          </div>
        </li>
      ))}
    </ol>
  );
}
