import { describe, expect, it } from 'vitest';

import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { LAYER_BLEND_MODE_WORKFLOW_COPY } from '@/ui/panels/layerBlendModeWorkflowCopy';
import { DEFAULT_SELECT_PREVIEW_DESCRIPTION, selectPreviewAnnouncement } from '@/ui/primitives/selectMeta';

import { TEXT_METRIC_ENTRY_COPY } from './textMetricEntryCopy';
import { CURVE_EDIT_COPY } from './toneWidgetsCopy';

// The Escape key is spelled "Esc" in everything a person reads, in the form "Esc cancels" / "Esc restores" (the
// `aria-keyshortcuts="Escape"` values are a different thing and stay). "Esc to cancel" beside "Esc cancels" read as two
// voices in one panel.
const lines = (copy: Record<string, unknown>): string[] => Object.values(copy).filter((v): v is string => typeof v === 'string');

describe('the Esc key is one word in one form', () => {
  const visible = [
    ...lines(TEXT_METRIC_ENTRY_COPY),
    ...lines(ASK_AREA_COPY),
    ASK_AREA_COPY.pendingDragHint('Drag over the eyes'),
    ...lines(CURVE_EDIT_COPY),
    ...lines(LAYER_BLEND_MODE_WORKFLOW_COPY),
    DEFAULT_SELECT_PREVIEW_DESCRIPTION,
    selectPreviewAnnouncement('multiply', 'normal', [{ value: 'multiply', label: 'Multiply' }, { value: 'normal', label: 'Normal' }]),
  ];

  it('never spells the key out as Escape', () => {
    expect(visible.filter((line) => /\bEscape\b/.test(line))).toEqual([]);
  });

  it('never says "Esc to cancel" or "press Esc"', () => {
    expect(visible.filter((line) => /Esc to |[Pp]ress Esc\b/.test(line))).toEqual([]);
  });

  it('keeps the named sentences', () => {
    expect(TEXT_METRIC_ENTRY_COPY.hint).toBe('Enter or leaving the field applies. Esc cancels.');
    expect(ASK_AREA_COPY.brushHint.endsWith('· Esc finishes')).toBe(true);
  });
});
