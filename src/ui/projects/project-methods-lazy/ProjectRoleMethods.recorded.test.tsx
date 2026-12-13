// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { LibraryProject } from '@/lib/library/types';

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

afterEach(() => { cleanup(); localStorage.clear(); });

const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const saved: RecordedAutomationV1 = { schema: 'recorded-automation-v1', id: 'r1', name: 'My automation', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [brighten] };

const project = {
  id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
  documents: [{ id: 'a', title: 'a.png', source: { kind: 'file' } }, { id: 'b', title: 'b.png', source: { kind: 'file' } }],
} as unknown as LibraryProject;

describe('ProjectRoleMethods with a saved recorded automation (Run Automation…)', () => {
  it('offers the saved automation as an edit to run instead of the dead end', async () => {
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([saved]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="My automation" readSource={() => Promise.reject(new Error('unused'))} />);
    expect(await screen.findByText(COPY.samples)).toBeTruthy();
    expect(screen.queryByText(COPY.noMatch)).toBeNull();
  });

  it('tells you up front that photos with people are held, so samples are not wasted on them', async () => {
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([saved]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="My automation" readSource={() => Promise.reject(new Error('unused'))} />);
    expect(await screen.findByText(COPY.samplesPeopleHint)).toBeTruthy();
  });

  it('still says nothing matches when no saved automation has that name', async () => {
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([saved]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Something else" readSource={() => Promise.reject(new Error('unused'))} />);
    expect(await screen.findByText(COPY.noMatch)).toBeTruthy();
  });
});

describe('Run Automation… opens straight into samples', () => {
  it('needs no second click when one automation matches', async () => {
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([saved]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="My automation" readSource={() => Promise.reject(new Error('unused'))} />);
    expect(await screen.findByText(COPY.samples)).toBeTruthy();
    expect(screen.getByText(COPY.saveHint)).toBeTruthy();
    expect(screen.getByText(COPY.more)).toBeTruthy();
  });
});
