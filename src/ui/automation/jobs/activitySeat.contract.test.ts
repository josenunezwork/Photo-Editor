import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { AUTOMATION_JOBS_LAUNCHER_BASE_CLASS, automationJobsLauncherPositionClass } from '@/automationRuntime/AutomationWorkspaceHost';

const read = (path: string) => readFileSync(path, 'utf8');
const CSS = read('src/index.css');
const clearances = [...CSS.matchAll(/--activity-clearance: ([\d.]+)rem;/gu)].map(match => Number(match[1]));

it('pads the pages under the Activity button by its seat, its height and the same air above it', () => {
  // Tailwind steps are quarter rems.
  const step = (classes: string, pattern: RegExp) => Number(pattern.exec(classes)?.[1]) / 4;
  const seat = step(automationJobsLauncherPositionClass(false, true), /sm:bottom-(\d+)/u);
  const fine = step(AUTOMATION_JOBS_LAUNCHER_BASE_CLASS, /\[@media\(pointer:fine\)\]:h-(\d+)/u);
  const coarse = step(AUTOMATION_JOBS_LAUNCHER_BASE_CLASS, /(?:^|\s)min-h-(\d+)/u);
  expect(clearances).toEqual([seat + fine + seat, seat + coarse + seat]);
  expect(CSS).toContain(':root:has([data-automation-jobs-launcher]) [data-activity-clearance] {');
  expect(CSS).toContain('scroll-padding-bottom: var(--activity-clearance);');
});

it.each([
  ['src/ui/projects/ProjectDetail.tsx', "data-activity-clearance={selectionBarVisible ? undefined : 'true'}"],
  ['src/ui/projects/ProjectLifecycleArea.tsx', 'data-activity-clearance="true"'],
  ['src/ui/hub/ProjectsSection.tsx', 'data-activity-clearance="true"'],
  ['src/ui/hub/RecentsSection.tsx', 'data-activity-clearance="true"'],
])('%s makes room for the Activity button', (path, marker) => {
  expect(read(path)).toContain(marker);
});

it('wraps only the content of an open one-line More, so its heading keeps its place in the row', () => {
  const rule = (selector: string) => CSS.slice(CSS.indexOf(`${selector} {`), CSS.indexOf('}', CSS.indexOf(`${selector} {`)));
  expect(rule('  [data-automation-job-more-inline]')).toContain('display: contents;');
  const content = rule('[data-automation-job-more-inline][open]::details-content');
  expect(content).toContain('order: 1;');
  expect(content).toContain('flex: 0 0 100%;');
});
