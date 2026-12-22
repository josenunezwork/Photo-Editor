// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { recordedFontMissingSentenceV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { LibraryProject } from '@/lib/library/types';
import { createTextContent } from '@/model/Layer';
import { PROJECT_RUN_AUTOMATION_COPY as RUN_COPY } from '@/ui/projects/recorded-lazy/projectRunAutomationCopy';

import { ProjectRoleMethods } from './ProjectRoleMethods';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

const crafted = vi.hoisted(() => ({ rows: null as unknown[] | null, gate: null as Promise<void> | null }));
vi.mock('@/lib/automation/recorded/recordedProjectRun', async orig => {
  const real = await orig<Record<string, unknown> & { runRecordedProjectBatchV1: (...args: unknown[]) => Promise<void> }>();
  return { ...real, runRecordedProjectBatchV1: async (...args: unknown[]) => {
    if (!crafted.rows) return real.runRecordedProjectBatchV1(...args);
    const visit = args[3] as (row: unknown, raster: null) => Promise<void> | void;
    const signal = args[4] as AbortSignal | undefined;
    for (const row of crafted.rows) {
      if (crafted.gate) await crafted.gate;
      signal?.throwIfAborted();
      await visit(row, null);
    }
  } };
});

afterEach(() => { cleanup(); localStorage.clear(); crafted.rows = null; crafted.gate = null; });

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
    // Save waits for a sample to approve.
    expect(screen.queryByRole('button', { name: COPY.save })).toBeNull();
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
    // Open in editor: the one ExternalLink icon and the app tooltip, not a native title.
    const openButtons = screen.getAllByRole('button', { name: RUN_COPY.openInEditor });
    for (const button of openButtons) {
      expect(button.hasAttribute('title')).toBe(false);
      expect(button.querySelector('svg')?.getAttribute('class')).toMatch(/lucide-external-link/);
    }
    fireEvent.focus(openButtons[0]!);
    expect((await screen.findAllByText(RUN_COPY.openInEditor)).some(node => node.closest('[data-gimpshop-tooltip]'))).toBe(true);
  }, 30_000);
});

describe('held lines never repeat a sentence (rec-fontmissing fix round 1)', () => {
  const caption = { id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
    literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
    binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided' } as RecordedStepV1;
  async function runWith(fontA: string | undefined, fontB: string | undefined) {
    const hold = (font: string | undefined) => ({ stepId: 't', reason: 'font-missing', ...(font !== undefined ? { font } : {}) });
    crafted.rows = [{ photoId: 'a', holds: [hold(fontA)], output: null }, { photoId: 'b', holds: [hold(fontB)], output: null }];
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([{ ...saved, id: 'cap', name: 'Sale caption', steps: [caption] }]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="Sale caption" recipeAutomationId="cap"
      readSource={() => Promise.reject(new Error('unused'))} onOpenInEditor={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: RUN_COPY.recipeRun }));
  }
  it('groups two font lists that name the same family into one line', async () => {
    await runWith('Brand, serif', 'Brand');
    expect(await screen.findByText(RUN_COPY.heldGroup(recordedFontMissingSentenceV1('Brand'), 2), {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getAllByText(/Font "Brand" isn't available on this device/)).toHaveLength(1);
  });
  it('groups an empty font with a hold that has none', async () => {
    await runWith('', undefined);
    expect(await screen.findByText(RUN_COPY.heldGroup("A font this automation uses isn't installed", 2), {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getAllByText(/A font this automation uses isn't installed/)).toHaveLength(1);
  });
});

describe('beforeunload protection during Recorded Automation runs', () => {
  const dispatchUnload = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('prevents unload while a Recorded Automation run is active and clears on cancel or completion', async () => {
    let release = () => {};
    crafted.gate = new Promise<void>(resolve => { release = resolve; });
    crafted.rows = [
      { photoId: 'a', holds: [], output: { sourceDigest: 'sa', outputDigest: 'oa' } },
      { photoId: 'b', holds: [], output: { sourceDigest: 'sb', outputDigest: 'ob' } },
    ];
    localStorage.setItem(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([saved]));
    render(<ProjectRoleMethods project={project} selectedIds={[]} repeatGoal="My automation" recipeAutomationId="r1"
      readSource={() => Promise.reject(new Error('unused'))} onOpenInEditor={() => undefined} />);

    fireEvent.click(await screen.findByRole('button', { name: RUN_COPY.recipeRun }));
    await screen.findByRole('button', { name: RUN_COPY.recipeStop });
    expect(dispatchUnload()).toBe(true);

    // Cancelling disarms beforeunload.
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeStop }));
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(RUN_COPY.recipeStopped(0, 2));
    expect(dispatchUnload()).toBe(false);

    // Running to completion arms then disarms beforeunload.
    crafted.gate = new Promise<void>(resolve => { release = resolve; });
    fireEvent.click(screen.getByRole('button', { name: RUN_COPY.recipeRun }));
    await screen.findByRole('button', { name: RUN_COPY.recipeStop });
    expect(dispatchUnload()).toBe(true);

    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await screen.findByText(COPY.summary(2, 0));
    expect(dispatchUnload()).toBe(false);
  });
});

