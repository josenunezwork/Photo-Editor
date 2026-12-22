import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, it } from 'vitest';

import { MENU_GROUP_LABEL_CLASS } from './menuStyles';

const source = (name: string) => readFileSync(resolve(process.cwd(), 'src/ui/primitives', name), 'utf8');
const HEADING = 'px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted';

it('sets menu group headings in one 11 px semibold label, in Select and in Dropdown', () => {
  expect(MENU_GROUP_LABEL_CLASS).toBe(HEADING);
  expect(source('Select.tsx')).toContain('<SelectPrimitive.Label className={MENU_GROUP_LABEL_CLASS}>');
  expect(source('Dropdown.tsx')).toContain('<DropdownMenu.Label className={MENU_GROUP_LABEL_CLASS}>');
});

it('keeps the menu footnote and the number-field unit at 11 px, the smallest size on the scale', () => {
  expect(source('Select.tsx')).toContain('border-t border-border px-2 py-1.5 text-[11px] text-secondary');
  expect(source('NumberInput.tsx')).toMatch(/select-none text-\[11px\]'.*'text-muted'\)\} data-number-unit/);
  for (const name of ['Select.tsx', 'Dropdown.tsx', 'menuStyles.ts', 'NumberInput.tsx']) expect(source(name), name).not.toContain('text-[10px]');
});

it.each([
  'automationRuntime/AutomationWorkspaceHost.tsx',
  'ui/automation/agentRun/generalImage/GeneralImageCanvasResult.tsx',
  'ui/automation/agentRun/generalImage/GeneralImageRegionSpotlight.tsx',
  'ui/automation/jobs/AutomationCurrentRun.tsx',
  'ui/automation/jobs/AutomationJobsDialog.tsx',
  'ui/automation/projectMission/ProjectAutomationWorkspace.tsx',
  'ui/automation/shared/BatchTreatmentJourney.tsx',
  'ui/canvas/overlay/PixelProvenanceInspector.tsx',
  'ui/panels/color-comparison-lazy/CapturedColorComparison.tsx',
  'ui/panels/properties/VectorSection.tsx',
  'ui/panels/properties/custom/ChannelMixerMatrix.tsx',
  'ui/projects/recorded-lazy/ProjectRunAutomationPicker.tsx',
])('sets no text below 11 px in %s', file => {
  expect(readFileSync(resolve(process.cwd(), 'src', file), 'utf8')).not.toMatch(/text-\[(?:\d|10)(?:\.\d+)?px\]/);
});
