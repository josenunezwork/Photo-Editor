// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { recordedFontMissingSentenceV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { LibraryProject } from '@/lib/library/types';
import { createTextContent } from '@/model/Layer';
import { PROJECT_RUN_AUTOMATION_COPY as RUN_COPY } from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';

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

describe('a missing font on the project run (rec-fontmissing)', () => {
  afterEach(() => { delete (document as { fonts?: unknown }).fonts; });
  function shot(size: number, noise = false) {
    const rgba = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
      const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
      rgba.set(inside ? [40, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
    }
    if (noise) for (let i = 0; i < rgba.length; i += 4) rgba.set([(i * 7) % 256, (i * 13) % 256, (i * 3) % 256, 255], i);
    return { width: size, height: size, rgba };
  }
  it('names the font once in its own line with the text glyph; other holds keep their line', async () => {
    Object.defineProperty(document, 'fonts', { configurable: true, value: { check: () => false } });
    const caption = { id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
      literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
      binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided' } as RecordedStepV1;
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([{ ...saved, id: 'cap', name: 'Sale caption', steps: [caption] }]));
    const pixels: Record<string, ReturnType<typeof shot>> = { a: shot(256), b: shot(200), c: shot(64, true) };
    const runProject = { id: 'p1', createdAt: '2026-12-01T00:00:00.000Z',
      documents: Object.keys(pixels).map(id => ({ id, title: `${id}.png`, source: { kind: 'file' } })) } as unknown as LibraryProject;
    render(<ProjectRoleMethods project={runProject} selectedIds={[]} repeatGoal="Sale caption" recipeAutomationId="cap"
      readSource={((_p: unknown, id: string) => Promise.resolve(pixels[id]!)) as never} onOpenInEditor={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: RUN_COPY.recipeRun }));
    const sentence = recordedFontMissingSentenceV1(createTextContent(1, 1).fontFamily);
    const line = await screen.findByText(RUN_COPY.heldGroup(sentence, 2), {}, { timeout: 10_000 });
    expect(line.querySelector('[data-glyph="text"]')).toBeTruthy();
    expect(screen.getAllByText(new RegExp(sentence.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toHaveLength(1);
    expect(document.querySelectorAll('[title*="isn\'t available"]')).toHaveLength(0);
    expect(screen.queryByText(new RegExp(RUN_COPY.heldNeedsEditor))).toBeNull();
    const other = await screen.findByText(RUN_COPY.heldGroup("Couldn't find the product", 1), {}, { timeout: 10_000 });
    expect(other.querySelector('[data-glyph]')?.getAttribute('data-glyph')).toBe('outline');
  }, 30_000);
});
