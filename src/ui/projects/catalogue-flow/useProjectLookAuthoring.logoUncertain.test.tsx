// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { ProjectMethodSampleCard } from '@/ui/projects/project-methods-lazy/ProjectMethodProof';
import { PROJECT_METHODS_COPY as METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { lookChipView } from './catalogueLookChips';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { CatalogueLookProposal } from './CatalogueLookProposal';
import { proofSampleFix, useProjectLookAuthoring, type ProjectLookSaved } from './useProjectLookAuthoring';

// A catalogue where only some photos carry a corner badge: the logo pass learns a template, so the look switches to
// Remove, and Remove refuses the badge-free samples with `logo-uncertain`. Keep Logos As They Are is the way out.
const mocks = vi.hoisted(() => ({ tryOnSamples: vi.fn(), readSource: vi.fn(), learnBrandMarks: vi.fn(),
  proposal: {} as Record<string, unknown> }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrandMarks', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodBrandMarks')>(),
  learnProjectBrandMarks: mocks.learnBrandMarks,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  tryProjectMethodOnSamples: mocks.tryOnSamples,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>(),
  readProjectMethodSource: mocks.readSource,
}));
vi.mock('./useCatalogueLookProposal', () => ({ useCatalogueLookProposal: () => mocks.proposal }));

const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
const project = { id: 'catalogue', documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;

/** Every trial request the fake runner saw: the Look's logo policy and the sample ids it was asked to try. */
let requests: { readonly policy: string; readonly ids: readonly string[] }[] = [];

function trialOf(refId: string, failure: string | null): ProjectSampleTrial {
  return { refId, witness: { id: refId }, reason: failure ? METHODS_COPY.noSampleResult : null,
    trial: { sample: { id: refId }, result: failure
      ? { status: 'needs-check', receipt: { checks: [], failures: [failure] } }
      : { status: 'checks-passed', receipt: { checks: [] } } } } as unknown as ProjectSampleTrial;
}

/** Remove refuses b and c (no logo confirmed on them); Keep refuses `keepFailure` on a, if given. */
function fakeRunner(keepFailure: string | null = null) {
  mocks.tryOnSamples.mockImplementation(async (_project, version, _parameters, refIds: readonly string[], _read,
    onProgress: (done: number, trial: ProjectSampleTrial) => void) => {
    const policy = version.definition.artifact.logos?.policy ?? 'keep';
    requests.push({ policy, ids: [...refIds] });
    return refIds.map((refId, index) => {
      const failure = policy === 'remove' ? (refId === 'b' || refId === 'c' ? 'logo-uncertain' : null)
        : refId === 'a' ? keepFailure : null;
      const trial = trialOf(refId, failure);
      onProgress(index + 1, trial);
      return trial;
    });
  });
}

beforeEach(() => {
  requests = [];
  mocks.readSource.mockRejectedValue(new Error('Photo unavailable'));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function renderAuthoring() {
  return renderHook(() => {
    const [view, setView] = useState<string>('samples');
    const [message, setMessage] = useState<string | null>(null);
    return { view, message, ...useProjectLookAuthoring({ project, selectedIds: [], view, setView, setMessage,
      rereadSaved: async () => ({ methods: [] }), onLookSaved: vi.fn<(saved: ProjectLookSaved) => void>() }) };
  });
}

async function tryThreeSamples(result: ReturnType<typeof renderAuthoring>['result']) {
  act(() => result.current.setManualSamples(['a', 'b', 'c']));
  act(() => result.current.continueFromSamples());
  await waitFor(() => expect(result.current.brandMarksReady).toBe(true));
  await act(async () => { await result.current.tryOnSamples(); });
  await waitFor(() => expect(result.current.trialProgress).toBeNull());
}

it('offers Keep Logos for logo-uncertain refusals, re-tries the same samples with keep, and the logo pass never flips it back', async () => {
  mocks.learnBrandMarks.mockResolvedValue({ templates: [{}], photos: ids.length, unreadablePhotos: 0 });
  fakeRunner();
  const { result } = renderAuthoring();
  await tryThreeSamples(result);
  expect(requests).toEqual([{ policy: 'remove', ids: ['a', 'b', 'c'] }]);
  expect(result.current.logoUncertainRefused.map(t => t.refId)).toEqual(['b', 'c']);
  expect(result.current.markOverlapRefused).toEqual([]);

  await act(async () => { result.current.retryWithLogosKept(); });
  await waitFor(() => expect(requests).toHaveLength(2));
  await waitFor(() => expect(result.current.trialProgress).toBeNull());
  expect(requests[1]).toEqual({ policy: 'keep', ids: ['a', 'b', 'c'] });
  expect(result.current.settings.logos?.policy ?? 'keep').toBe('keep');
  expect(result.current.logoUncertainRefused).toEqual([]);

  // A later plain Try on Samples (the automatic logo choice would say Remove) keeps the person's choice.
  await act(async () => { await result.current.tryOnSamples(); });
  await waitFor(() => expect(result.current.trialProgress).toBeNull());
  expect(requests.map(r => r.policy)).toEqual(['remove', 'keep', 'keep']);
});

it('leaves the mark-overlap Remove path as it was under a keep-policy look', async () => {
  mocks.learnBrandMarks.mockResolvedValue(null);
  fakeRunner('mark-overlap');
  const { result } = renderAuthoring();
  await tryThreeSamples(result);
  expect(requests).toEqual([{ policy: 'keep', ids: ['a', 'b', 'c'] }]);
  expect(result.current.markOverlapRefused.map(t => t.refId)).toEqual(['a']);
  expect(result.current.logoUncertainRefused).toEqual([]);
  await act(async () => { result.current.retryWithRemovedLogo(); });
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]).toEqual({ policy: 'remove', ids: ['a', 'b', 'c'] });
});

it('puts Keep Logos As They Are on the Check-step card only for a logo-uncertain refusal', () => {
  const uncertain = trialOf('b', 'logo-uncertain');
  const overlap = trialOf('a', 'mark-overlap');
  const other = trialOf('c', 'subject-clipped');
  const retryWithLogosKept = vi.fn(), retryWithRemovedLogo = vi.fn();
  const from = { sizingFix: undefined, refused: [], retryWithSizingFix: vi.fn(), markOverlapRefused: [overlap], retryWithRemovedLogo,
    logoUncertainRefused: [uncertain], retryWithLogosKept };
  expect(proofSampleFix(overlap, from)?.label).toBe(METHODS_COPY.fixSampleRemoveLogo);
  expect(proofSampleFix(other, from)).toBeUndefined();
  const fix = proofSampleFix(uncertain, from)!;
  expect(fix.label).toBe(METHODS_COPY.fixSampleKeepLogos);
  render(<TooltipProvider><ProjectMethodSampleCard accepted={false} busy={false} fix={fix} onAccept={vi.fn()} onReject={vi.fn()}
    photo={undefined} rejected={false} trial={uncertain} /></TooltipProvider>);
  expect(screen.getByText(METHODS_COPY.fixSampleKeepLogosHelp)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: METHODS_COPY.fixSampleKeepLogos }));
  expect(retryWithLogosKept).toHaveBeenCalledTimes(1);
  expect(retryWithRemovedLogo).not.toHaveBeenCalled();
});

const photoSize = { width: 4000, height: 3000 };
const removeSettings: HandBuiltMethodSettings = { ...HAND_BUILT_DEFAULTS, name: '', request: '', margin: 0.1, size: photoSize,
  logos: { policy: 'remove' } };
const longName = 'cabinet-with-a-very-long-catalogue-file-name-that-would-fill-the-line_018';

function stuckProposal(failure: string) {
  const revise = vi.fn();
  mocks.proposal = {
    availability: 'available', ready: false, committing: false, starting: null, note: null, message: null, runCount: 100,
    step: { kind: 'stuck', reason: 'failed-samples' }, canAdjust: true, adjust: vi.fn(), undoChange: vi.fn(), reviseByWords: vi.fn(),
    applyToAll: vi.fn(), handoff: {}, adoptSettings: vi.fn(),
    chips: { view: lookChipView(removeSettings, photoSize), adjusted: true, busy: false, fresh: true, canUndo: false, lastShown: new Map(), revise },
    authoring: { samples: ['a', 'b', 'c'], trials: [trialOf('a', null), { ...trialOf('b', failure), reason: METHODS_COPY.noSampleResult }, trialOf('c', null)],
      previousTrials: [], trialProgress: null, version: null, settings: removeSettings, sizeChoice: null,
      documentById: new Map([['b', { id: 'b', title: longName }]]) },
  };
  return revise;
}
const renderPanel = () => render(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);

it('offers Keep Logos As They Are after its reason only when a stuck sample was refused for an unconfirmed logo', () => {
  const revise = stuckProposal('logo-uncertain');
  const { unmount } = renderPanel();
  // The button follows its own reason sentence; the quiet row under the primary keeps only Change with Ask, Adjust and Not Now.
  const why = document.querySelector('[data-catalogue-look-proposal-logo-why]')!;
  expect(why.textContent).toBe(`${COPY.keepLogosWhy} ${COPY.keepLogos}`);
  const keep = screen.getByRole('button', { name: COPY.keepLogos });
  expect(why.contains(keep)).toBe(true);
  // A control inside its reason sentence is the one text link, not a 28 px button.
  expect(keep.className).toBe(TEXT_LINK);
  const quietRow = document.querySelector('[data-catalogue-look-proposal-dismiss]')!.parentElement!;
  expect(quietRow.contains(keep)).toBe(false);
  fireEvent.click(keep);
  expect(revise).toHaveBeenCalledTimes(1);
  expect(revise.mock.calls[0]![0].logos).toEqual({ policy: 'keep' });
  // The long name takes the ellipsis; the reason has its own line, in full.
  const reason = document.querySelector('[data-catalogue-look-proposal-sample="b"] [data-catalogue-look-proposal-reason]');
  expect(reason?.textContent).toBe(METHODS_COPY.noSampleResult);
  unmount();
  stuckProposal('subject-clipped');
  renderPanel();
  expect(screen.queryByRole('button', { name: COPY.keepLogos })).toBeNull();
  expect(document.querySelector('[data-catalogue-look-proposal-logo-why]')).toBeNull();
});
