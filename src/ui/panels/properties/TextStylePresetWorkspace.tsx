import type { TextStylePresetReview } from './useTextStylePresetWorkflow';
import { StylePresetWorkspace, type StylePresetWorkspaceActions } from './LayerStylePresetWorkspace';
import { STYLE_PRESET_COPY } from './stylePresetCopy';

interface TextStylePresetWorkspaceProps extends StylePresetWorkspaceActions { readonly review: TextStylePresetReview | null }
export function TextStylePresetWorkspace({ review, ...actions }: TextStylePresetWorkspaceProps) {
  const settings = <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2 rounded border border-border bg-input p-3 text-[12px] text-secondary">
    {review ? (Object.keys(STYLE_PRESET_COPY.typeFields) as Array<keyof typeof STYLE_PRESET_COPY.typeFields>).map(field => {
      const value = review.definition[field];
      return <div className="contents" key={field}><dt>{STYLE_PRESET_COPY.typeFields[field]}</dt>
        <dd className="break-words">{value === undefined ? STYLE_PRESET_COPY.inherited : typeof value === 'boolean' ? value ? STYLE_PRESET_COPY.yes : STYLE_PRESET_COPY.no : String(value)}</dd></div>;
    }) : null}
  </dl>;
  return <StylePresetWorkspace {...actions} review={review} title={STYLE_PRESET_COPY.typeTitle} description={STYLE_PRESET_COPY.typeDescription} showLabel={STYLE_PRESET_COPY.showType} settings={settings} />;
}
