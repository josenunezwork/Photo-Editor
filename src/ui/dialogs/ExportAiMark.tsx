import { useStore } from 'zustand';

import type { ExportFormat } from '@/lib/export/exportFormats';
import { formatCarriesAiMark } from '@/lib/export/metadata';
import { aiMadeInExport, aiMarkChoice, chooseAiMark } from '@/lib/layer/aiMark';
import type { Document } from '@/model/Document';
import type { AiMade } from '@/model/Layer';
import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import { Switch } from '@/ui/primitives';

import { EXPORT_FLOW_COPY } from './exportFlowCopy';

/** What the picture says about AI, and what of it goes into the file: of the chosen scope, and of a preset, which takes the whole photo. */
export function useExportAiMark(document: Document | undefined, scope: ExportScope) {
  const on = useStore(aiMarkChoice, (choice) => choice.on);
  const aiMade = document && aiMadeInExport(document, scope);
  return { aiMade, inFile: on ? aiMade : undefined, inPreset: on && document ? aiMadeInExport(document) : undefined };
}

/** One quiet line, only for a picture an image model painted on. */
export function ExportAiMark({ aiMade, disabled, format }: { aiMade: AiMade; disabled: boolean; format: ExportFormat }) {
  const on = useStore(aiMarkChoice, (choice) => choice.on);
  if (!formatCarriesAiMark(format)) {
    return <p className="flex min-h-7 items-center text-[12px] leading-4 text-secondary" data-export-ai-mark="none">{EXPORT_FLOW_COPY.aiMarkNoPlace(format, aiMade)}</p>;
  }
  return <Switch checked={on} className="w-full" data-export-ai-mark={aiMade} disabled={disabled}
    label={<span className="text-secondary">{EXPORT_FLOW_COPY.aiMark[aiMade]}</span>}
    onChange={(event) => { chooseAiMark(event.target.checked); }} rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" />;
}
