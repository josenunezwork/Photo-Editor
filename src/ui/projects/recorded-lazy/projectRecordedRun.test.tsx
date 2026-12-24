// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectRoleMethods } from '@/ui/projects/project-methods-lazy/ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as ROLE_COPY } from '@/ui/projects/project-methods-lazy/projectRoleMethodCopy';

import { PROJECT_RUN_AUTOMATION_COPY as COPY } from './projectRunAutomationCopy';

// Only the browser download is replaced; the recorded runner is the real one.
const download = vi.hoisted(() => vi.fn());
vi.mock('@/lib/export/exportFormats', async (original) => ({ ...await original<typeof import('@/lib/export/exportFormats')>(), downloadBlob: download }));

/** Light grey backdrop and a product square; `noise` makes a photo with no product to find. */
function shot(size: number, noise = false) {
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
    rgba.set(inside ? [40, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
  }
  if (noise) for (let i = 0; i < rgba.length; i += 4) rgba.set([(i * 7) % 256, (i * 13) % 256, (i * 3) % 256, 255], i);
  return { width: size, height: size, rgba };
}
const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const auto = (name: string, steps: readonly RecordedStepV1[], id: string): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id, name, createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps });

const pixels: Record<string, ReturnType<typeof shot>> = { a: shot(64), b: shot(48), c: shot(64, true), d: shot(48, true) };
const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: Object.keys(pixels).map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })),
} as unknown as LibraryProject;
const store = (rows: readonly unknown[]) => localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(rows));

beforeEach(() => download.mockReset());
afterEach(() => { cleanup(); localStorage.clear(); });

describe('Run Automation… on a whole project, real recorded runner', () => {
  it('runs only the selected photos and says so (audit F1)', async () => {
    store([auto('Brighten', [brighten], 'r1')]);
    const reads: string[] = [];
    const counted = ((_project: unknown, id: string) => { reads.push(id); return Promise.resolve(pixels[id]!); }) as never;
    render(<ProjectRoleMethods project={project} selectedIds={['b', 'd']} repeatGoal="Brighten" recipeAutomationId="r1" readSource={counted} />);
    expect(await screen.findByText(COPY.recipeScopeSelected(2))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.recipeRun }));
    await screen.findByText(ROLE_COPY.summary(1, 1), {}, { timeout: 10_000 });
    expect([...new Set(reads)].sort()).toEqual(['b', 'd']);
  }, 30_000);
});
