// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import type { ProjectLookProposalHandoff } from '@/ui/projects/catalogue-flow/useProjectLookAuthoring';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';

// Closing the Looks dialog hands its settings to the page's suggested look only when the person changed one of the
// settings the suggestion shows; a dialog that never took the suggestion's settings must not move the card.
const mocks = vi.hoisted(() => ({ readSaved: vi.fn(), readSource: vi.fn(), learnBrandMarks: vi.fn(), remembered: vi.fn(), others: vi.fn(),
  connection: { phase: 'absent' } }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => mocks.connection, subscribe: () => () => undefined, discover: vi.fn(), connect: vi.fn(),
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
vi.mock('./projectMethodShare', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodShare')>(), hasOtherProjectMethods: mocks.others,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: mocks.readSource,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));

const ids = ['a', 'b', 'c', 'd'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;
const cardSettings = { ...HAND_BUILT_DEFAULTS, name: '', request: '', margin: 0.075, size: { width: 1600, height: 1600 } };
const handoff: ProjectLookProposalHandoff = { sizeChoice: null, samples: ['a', 'b', 'c'], settings: cardSettings } as never;

async function savedLook() {
  const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'White look', request: 'White look' });
  const proof = { trials: ids.slice(0, 3).map(id => ({ sample: { id } })) };
  return { methods: [{ methodId: version.methodId, name: 'White look', versions: [{ version, proof, stale: false }] }] };
}

function open(lookProposal: ProjectLookProposalHandoff | undefined) {
  const onLookSettings = vi.fn();
  const onClose = vi.fn();
  render(<TooltipProvider><ProjectMethodsDialog actions={null} lookProposal={lookProposal} onClose={onClose}
    onLookSettings={onLookSettings} project={project} selectedIds={ids} /></TooltipProvider>);
  const close = () => { fireEvent.keyDown(screen.getByRole('dialog', { name: COPY.title }), { key: 'Escape' }); };
  return { onLookSettings, onClose, close };
}

beforeEach(() => {
  mocks.readSaved.mockResolvedValue({ methods: [] });
  mocks.readSource.mockRejectedValue(new Error('Photo unavailable'));
  mocks.learnBrandMarks.mockResolvedValue(null);
  mocks.remembered.mockReturnValue([]);
  mocks.others.mockResolvedValue(false);
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.resetAllMocks(); });

it('opened from Looks… and closed, hands nothing back', async () => {
  mocks.readSaved.mockResolvedValue(await savedLook());
  const { onLookSettings, onClose, close } = open(undefined);
  await screen.findByRole('button', { name: COPY.newMethod });
  close();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onLookSettings).not.toHaveBeenCalled();
});

it('with a suggestion on the page that the dialog never took, closing hands nothing back', async () => {
  mocks.readSaved.mockResolvedValue(await savedLook());
  const { onLookSettings, onClose, close } = open(handoff);
  // The list has a look, so the suggestion's settings were never applied; the dialog holds its own automatic margin.
  await screen.findByRole('button', { name: COPY.newMethod });
  close();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onLookSettings).not.toHaveBeenCalled();
});

it('opened from Change… and closed with no change, hands nothing back', async () => {
  const { onLookSettings, onClose, close } = open(handoff);
  const margin = await screen.findByRole('slider', { name: COPY.margin });
  expect(margin.getAttribute('aria-valuenow')).toBe('7.5');
  close();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onLookSettings).not.toHaveBeenCalled();
});

it('opened from Change…, a margin the person moves is handed back once, marked as theirs', async () => {
  const { onLookSettings, close } = open(handoff);
  const margin = await screen.findByRole('slider', { name: COPY.margin });
  const steps = Math.round((12 - Number(margin.getAttribute('aria-valuenow'))) / 0.5);
  for (let index = 0; index < Math.abs(steps); index += 1) fireEvent.keyDown(margin, { key: steps > 0 ? 'ArrowRight' : 'ArrowLeft' });
  close();
  expect(onLookSettings).toHaveBeenCalledTimes(1);
  expect(onLookSettings.mock.calls[0]![0]).toMatchObject({ margin: 0.12, marginSetByPerson: true, background: cardSettings.background });
});
