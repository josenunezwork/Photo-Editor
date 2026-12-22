// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';

const mocks = vi.hoisted(() => ({ readSaved: vi.fn(), readSource: vi.fn(), learnBrandMarks: vi.fn(), remembered: vi.fn() }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined, discover: vi.fn(), connect: vi.fn(),
} }));
vi.mock('@/lib/automation/generalImage/projectRoleMethodMemory', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/generalImage/projectRoleMethodMemory')>(),
  listRememberedProjectEdits: mocks.remembered,
}));
vi.mock('./projectMethodBrandMarks', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodBrandMarks')>(),
  learnProjectBrandMarks: mocks.learnBrandMarks,
}));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: mocks.readSaved,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: mocks.readSource,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));

const ids = ['a', 'b', 'c', 'd'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;

beforeEach(async () => {
  const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'White look', request: 'White look' });
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })) };
  mocks.readSaved.mockResolvedValue({ methods: [{ methodId: version.methodId, name: 'White look', versions: [{ version, proof, stale: false }] }] });
  mocks.readSource.mockRejectedValue(new Error('Photo unavailable'));
  mocks.learnBrandMarks.mockResolvedValue(null);
  mocks.remembered.mockReturnValue([]);
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.resetAllMocks(); });

it('keeps one fixed frame, and trades the repeated description for a step trail after the first screen', async () => {
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  const dialog = screen.getByRole('dialog', { name: COPY.title });
  // The list is the one compact view: narrow, height from its content (no floor), scrolling inside 70% of the window height.
  const compact = dialog.className;
  expect(compact).toContain('w-[min(720px,calc(100vw-32px))]');
  expect(compact).toContain('max-h-[min(70vh,calc(100vh-24px))]');
  expect(compact).not.toContain('min-h-[min(320px,calc(100vh-24px))]');
  expect(compact).not.toContain('max-h-[min(820px,calc(100vh-24px))]');
  expect(compact).toContain('[&>div:nth-child(2)]:flex-auto');
  expect(compact).not.toContain('[&>div:nth-child(2)]:flex-1');
  expect(compact.split(' ')).not.toContain('h-[min(820px,calc(100vh-24px))]');
  expect(compact).not.toContain('w-[min(1120px,calc(100vw-32px))]');
  await screen.findByRole('button', { name: COPY.newMethod });
  expect(screen.getByText(COPY.description)).toBeTruthy();
  expect(document.querySelector('[data-project-method-step-trail]')).toBeNull();

  await user.click(screen.getByRole('button', { name: COPY.newMethod }));
  await screen.findByRole('heading', { name: COPY.samplesTitle });
  const frame = dialog.className;
  expect(frame).toContain('w-[min(1120px,calc(100vw-32px))]');
  expect(frame).toContain('h-[min(820px,calc(100vh-24px))]');
  expect(frame).toContain('[&>div:nth-child(2)]:flex-1');
  expect(frame).toContain('[overflow:clip]');
  expect(screen.queryByText(COPY.description)).toBeNull();
  const header = document.querySelector<HTMLElement>('[data-project-method-step-header]')!;
  const back = within(header).getByRole('button', { name: COPY.back });
  expect(back.className).not.toContain('bg-input');
  const trail = within(header).getByRole('list', { name: COPY.stepTrailLabel });
  expect([...trail.querySelectorAll('[data-project-method-step-label]')].map(label => label.textContent)).toEqual([...COPY.stepTrail]);
  // A real stepper: numbered steps, the current one emphasised, the rest waiting; none of them are buttons.
  const current = trail.querySelector<HTMLElement>('[aria-current="step"]')!;
  expect(current.querySelector('[data-project-method-step-label]')?.textContent).toBe(COPY.stepTrail[0]);
  expect([...trail.querySelectorAll('[data-project-method-step-state]')].map(step => step.getAttribute('data-project-method-step-state')))
    .toEqual(['current', 'upcoming', 'upcoming', 'upcoming']);
  expect(current.querySelector('[data-project-method-step-number]')?.textContent).toBe('1');
  expect(within(trail).queryAllByRole('button')).toHaveLength(0);
  // The trail follows the title instead of sitting alone at the far edge.
  expect(header.querySelector('[data-project-method-step-title]')?.nextElementSibling).toBe(trail);
  // One header row: Back, the step's title, the trail. The step's own heading stays for focus, screen-reader only.
  expect(within(header).getByText(COPY.samplesTitle).getAttribute('data-project-method-step-title')).toBe('true');
  expect(screen.getByRole('heading', { name: COPY.samplesTitle }).className).toContain('sr-only');
  // Back to the list: the compact frame returns.
  await user.click(back);
  await screen.findByRole('button', { name: COPY.newMethod });
  expect(screen.getByRole('dialog', { name: COPY.title }).className).toBe(compact);
});

it('opens Apply from Saved Looks in the compact list frame with Back and the title but no step trail', async () => {
  const user = userEvent.setup();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  const dialog = screen.getByRole('dialog', { name: COPY.title });
  await screen.findByText('White look');
  const compact = dialog.className;
  await user.click(screen.getByRole('button', { name: COPY.apply }));
  await screen.findByRole('heading', { name: COPY.runTitle });
  // The chosen look leads the step as its row did: the name on its own line, then its version and samples.
  const look = document.querySelector<HTMLElement>('[data-project-method-run-look]')!;
  expect(within(look).getByText('White look').className).toContain('font-medium');
  expect(within(look).getByText(`${COPY.version(1)} · ${COPY.provenOn(3)}`)).toBeTruthy();
  // The frame does not jump from the 720 px list to the full workspace sheet for a few lines.
  expect(dialog.className).toBe(compact);
  expect(dialog.className).not.toContain('w-[min(1120px,calc(100vw-32px))]');
  const header = document.querySelector<HTMLElement>('[data-project-method-step-header]')!;
  expect(within(header).getByRole('button', { name: COPY.back })).toBeTruthy();
  expect(within(header).getByText(COPY.runTitle)).toBeTruthy();
  expect(document.querySelector('[data-project-method-step-trail]')).toBeNull();
  expect(within(header).queryByRole('list', { name: COPY.stepTrailLabel })).toBeNull();
});
