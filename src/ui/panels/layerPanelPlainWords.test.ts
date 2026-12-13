import { describe, expect, it } from 'vitest';
import { LAYER_ALIGNMENT_WORKFLOW_COPY } from './layerAlignmentWorkflowCopy';
import { LAYER_BLEND_MODE_WORKFLOW_COPY } from './layerBlendModeWorkflowCopy';
import { LAYER_CLIPPING_WORKFLOW_COPY } from './layerClippingWorkflowCopy';
import { LAYER_NAMING_WORKFLOW_COPY } from './layerNamingWorkflowCopy';
import { LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY } from './layerPhotographicMergeWorkflowCopy';
import { LAYER_SELECTION_WORKSPACE_COPY, layerSelectionGroupScope } from './layerSelectionWorkspaceCopy';
import { LAYER_STYLE_SELECTION_WORKFLOW_COPY } from './layerStyleSelectionWorkflowCopy';
import { LAYER_WORKFLOW_FILTER_COPY } from './layerWorkflowFilterCopy';
import { MASK_REUSE_LAUNCH_COPY } from './maskReuseCopy';
import { navigatorViewMemoryCopy } from './navigatorViewMemoryCopy';
import { COLOR_PANEL_MORE_COPY } from './color/colorPanelMoreCopy';
import { EXTRACTED_PALETTE_WORKFLOW_COPY } from './color/extractedPaletteCopy';
import { CAPTURED_COLOR_COMPARISON_COPY } from './color-comparison-lazy/capturedColorComparisonCopy';
import { LAYER_ALIGNMENT_REVIEW_COPY } from './layer-alignment-lazy/layerAlignmentReviewCopy';
import { LAYER_CLIPPING_REVIEW_COPY } from './layer-clipping-lazy/layerClippingReviewCopy';
import { LAYER_GROUPING_REVIEW_COPY } from './layer-grouping-lazy/layerGroupingReviewCopy';
import { LAYER_NAMING_COPY } from './layer-naming-lazy/layerNamingCopy';
import { LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY } from './layer-photographic-merge-lazy/layerPhotographicMergeReviewCopy';
import { LAYER_STYLE_SELECTION_REVIEW_COPY } from './layer-style-selection-lazy/layerStyleSelectionReviewCopy';
import { MASK_REUSE_COPY } from './mask-reuse-lazy/maskReuseCopy';
import { EXTRACTED_PALETTE_REVIEW_COPY } from './palette-extraction-lazy/extractedPaletteCopy';

/** Engineering words a shop owner should never read in the editor side panels. */
const JARGON = /\b(native|retired|retires|explicitly|dispatched|GPU|publication|metadata|ancestry|ancestors?|descendants?|normali[sz]ation|readback|RGBA8|neighborhood|resampled?|eligible|qualif\w*|members?|candidate|no longer current)\b/i;

/** Sample arguments for copy functions: numbers first, strings if the function needs string methods. */
const SAMPLE_ARGS: readonly (readonly unknown[])[] = [[2, 3, 4, 5], ['Layer 1', 'Layer 2', 'Layer 3', 'Layer 4']];
let functionCalls = 0;

/** Every string a copy object can show, including what its copy functions return for sample arguments. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') {
    for (const args of SAMPLE_ARGS) {
      try {
        const result: unknown = (value as (...args: unknown[]) => unknown)(...args.slice(0, value.length));
        functionCalls += 1;
        if (typeof result === 'string') return [result];
      } catch { /* try the next sample */ }
    }
    return [];
  }
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

const COPY = {
  LAYER_ALIGNMENT_WORKFLOW_COPY, LAYER_BLEND_MODE_WORKFLOW_COPY, LAYER_CLIPPING_WORKFLOW_COPY, LAYER_NAMING_WORKFLOW_COPY,
  LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY, LAYER_SELECTION_WORKSPACE_COPY, LAYER_STYLE_SELECTION_WORKFLOW_COPY,
  LAYER_WORKFLOW_FILTER_COPY, MASK_REUSE_LAUNCH_COPY, navigatorViewMemoryCopy, COLOR_PANEL_MORE_COPY,
  EXTRACTED_PALETTE_WORKFLOW_COPY, CAPTURED_COLOR_COMPARISON_COPY, LAYER_ALIGNMENT_REVIEW_COPY, LAYER_CLIPPING_REVIEW_COPY,
  LAYER_GROUPING_REVIEW_COPY, LAYER_NAMING_COPY, LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY, LAYER_STYLE_SELECTION_REVIEW_COPY,
  MASK_REUSE_COPY, EXTRACTED_PALETTE_REVIEW_COPY,
};

describe('editor side panel copy', () => {
  it.each(Object.entries(COPY))('%s uses plain words', (_name, copy) => {
    const all = strings(copy);
    expect(all.length).toBeGreaterThan(0);
    expect(all.filter(text => JARGON.test(text))).toEqual([]);
  });

  it('reads copy functions as well as fixed strings', () => {
    functionCalls = 0;
    const alignment = strings(LAYER_ALIGNMENT_REVIEW_COPY);
    expect(functionCalls).toBeGreaterThan(5);
    expect(alignment).toContain(LAYER_ALIGNMENT_REVIEW_COPY.members(2));
  });

  it('counts selected layers without engineering words', () => {
    const counted = [
      LAYER_ALIGNMENT_REVIEW_COPY.members(3), LAYER_NAMING_COPY.selection(3), LAYER_GROUPING_REVIEW_COPY.includes(2),
      layerSelectionGroupScope(2), LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY.order(1), LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY.confirmed('Merge', 3),
    ];
    expect(counted.filter(text => JARGON.test(text))).toEqual([]);
  });
});
