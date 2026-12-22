// @vitest-environment jsdom
/**
 * Automation panel polish: the recipe name is not repeated under the Recipe
 * select, the stats line drops zero counts and joins with a middle dot, and
 * the developer integrations are split into labelled sub-sections.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationJobCoordinatorProvider } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/recipes';
import { automationRecipeStats } from '@/lib/automation/recipe/recipeStats';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

const canvasMock = vi.hoisted(() => ({ current: null as CanvasActions | null }));
vi.mock('@/ui/canvas/CanvasActionsContext', async (original) => ({
  ...(await original<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => canvasMock.current,
}));
vi.mock('@/lib/automation/agent/mcp/mcpInboxClient', () => ({
  fetchAgentCompanionInbox: vi.fn(async () => ({ entries: [], generatedAt: Date.now() })),
  reportAgentCompanionInboxResult: vi.fn(async () => true),
}));

import { AutomationPanel } from './AutomationPanel';

beforeEach(() => {
  localStorage.clear();
  canvasMock.current = { showToast: vi.fn() } as unknown as CanvasActions;
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().newDocument(200, 120, 'transparent');
  useLibraryStore.setState({ hydrated: true, hydrationStatus: 'ready', projects: [] });
  render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <EditorCommandRegistryProvider>
          <AutomationJobCoordinatorProvider>
            <AutomationPanel />
          </AutomationJobCoordinatorProvider>
        </EditorCommandRegistryProvider>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
});

afterEach(() => {
  canvasMock.current = null;
  cleanup();
  useEditorStore.getState().setDocument(null);
  localStorage.clear();
});

describe('AutomationPanel polish', () => {
  it('shows the stats line with middle dots and no zero counts', () => {
    const recipe = BUILT_IN_AUTOMATION_RECIPES[0]!;
    const stats = automationRecipeStats(recipe);
    const line = document.querySelector('[data-automation-recipe-stats]')!.textContent ?? '';
    expect(line).not.toMatch(/(^|\D)0 /);
    expect(line).not.toContain(' / ');
    expect(line).toContain(stats.editableStepCount === 1 ? '1 editable step' : stats.editableStepCount.toString() + ' editable steps');
    if (stats.exportStepCount > 0 && stats.editableStepCount > 0) expect(line).toContain(' · ');
  });

  it('does not repeat the recipe name under the Recipe select', () => {
    const recipe = BUILT_IN_AUTOMATION_RECIPES[0]!;
    const card = document.querySelector('[data-automation-recipe-stats]')!.parentElement!.parentElement!;
    expect(within(card).queryByText(recipe.name, { selector: 'div' })).toBeNull();
  });

  it('labels the developer integration sub-sections', () => {
    const root = document.querySelector('[data-automation-developer-integrations]')!;
    const labels = [...root.querySelectorAll('[data-automation-integrations-section]')].map((node) => node.textContent);
    expect(labels).toEqual(['Recipe files', 'Plan runs', 'Test and bridge', 'Agent commands', 'Prompts and docs']);
    expect(screen.getByLabelText('Automation agent command')).toBeTruthy();
  });

  it('says runs, never jobs, outside the job sheet file format', () => {
    const text = (document.querySelector('[data-automation-developer-integrations]')!.textContent ?? '').replace(/job sheet/gu, '');
    expect(text).toContain('Load First Run Into Agent Command');
    expect(text).not.toMatch(/jobs?(?![a-z])/iu);
  });

  it('gives the four recipe file buttons visible labels that start their accessible names', () => {
    // WCAG 2.5.3 Label in Name: the name a voice-control user says is the text they see.
    for (const visible of ['Copy JSON', 'Download JSON', 'Download manifest', 'Download playbook']) {
      const button = screen.getByRole('button', { name: new RegExp('^' + visible) });
      expect(button.textContent).toBe(visible);
      expect((button.getAttribute('aria-label') ?? visible).startsWith(visible)).toBe(true);
    }
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-automation-recipe-file]')];
    expect(buttons.length).toBe(4);
    for (const button of buttons) {
      const name = button.getAttribute('aria-label') ?? button.textContent ?? '';
      expect(name.startsWith(button.textContent ?? '')).toBe(true);
    }
  });

  it('keeps the four recipe file buttons on one line each in the narrow dock', () => {
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-automation-recipe-file]')];
    expect(buttons.length).toBe(4);
    for (const button of buttons) {
      const label = button.querySelector('span')!;
      expect(label.className).toContain('whitespace-nowrap');
      expect(label.className).toContain('truncate');
    }
  });
});
