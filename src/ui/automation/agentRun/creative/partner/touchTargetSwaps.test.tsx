// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SavePreferencePanel, type SavePreferencePanelProps } from './context/SavePreferencePanel';
import { CONTEXT_COPY as COPY } from './context/contextCopy';

afterEach(cleanup);

const ROOT = 'src/ui/automation/agentRun';
const ASK_ROW = 'min-h-7 [@media(pointer:coarse)]:min-h-11';
const GENERAL_IMAGE_ROW = 'min-h-11';
const ASK_FILES = [
  'creative/partner/context/ContextRecordCard.tsx',
  'creative/partner/context/ProjectInstructionDiffPanel.tsx',
  'creative/partner/context/SavePreferencePanel.tsx',
  'creative/partner/regions/RegionReviewPanel.tsx',
  'creative/partner/series/SeriesComparisonReview.tsx',
  'creative/partner/series/SeriesTargetCard.tsx',
];
const GENERAL_IMAGE_FILES = [
  'generalImage/GeneralImageInspectorDialog.tsx',
  'generalImage/collection/CollectionEditionPanel.tsx',
  'generalImage/collection/CollectionMethodSettings.tsx',
  'generalImage/collection/CollectionNumericRepairOption.tsx',
  'generalImage/collection/CollectionSampleOption.tsx',
  'generalImage/collection/CollectionTask.tsx',
];

function preferenceProps(): SavePreferencePanelProps {
  return { payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'written', text: 'No orange skin', reference: null },
    availability: { enabled: true }, pending: false, onScopeChange: vi.fn(), onWrittenTextChange: vi.fn(),
    onUseForEdit: vi.fn(), onSaveProject: vi.fn(), onCancel: vi.fn() };
}

describe('swapped choice rows keep their touch target', () => {
  it('the scope radio row keeps the 44 px coarse-pointer size of the old label', () => {
    render(<SavePreferencePanel {...preferenceProps()} />);
    const row = screen.getByRole('radio', { name: COPY.thisEdit }).closest('label');
    expect(row?.className).toContain('[@media(pointer:coarse)]:min-h-11');
  });

  it.each(ASK_FILES)('%s passes the Ask row size to every Checkbox or RadioGroup', (file) => {
    const source = readFileSync(`${ROOT}/${file}`, 'utf8');
    const controls = source.match(/<(Checkbox|RadioGroup)\b/g)?.length ?? 0;
    expect(controls).toBeGreaterThan(0);
    expect(source.split(`rowClassName="${ASK_ROW}"`).length - 1).toBe(controls);
  });

  it.each(GENERAL_IMAGE_FILES)('%s keeps the 44 px row on every pointer', (file) => {
    const source = readFileSync(`${ROOT}/${file}`, 'utf8');
    const controls = source.match(/<(Checkbox|RadioGroup)\b/g)?.length ?? 0;
    expect(controls).toBeGreaterThan(0);
    expect(source.split(`rowClassName="${GENERAL_IMAGE_ROW}"`).length - 1).toBe(controls);
  });

  it('RegionReviewPanel does not wrap its named radiogroup in an unnamed fieldset', () => {
    const source = readFileSync(`${ROOT}/creative/partner/regions/RegionReviewPanel.tsx`, 'utf8');
    expect(source).not.toMatch(/<fieldset[^>]*>\s*<RadioGroup\b/);
  });
});
