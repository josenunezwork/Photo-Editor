// @vitest-environment jsdom
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMethodScope } from '@/lib/automation/project/jobs/projectMethodTypes';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP_COPY } from './projectMethodGroupDecisionCopy';
import type { LibraryProject } from '@/lib/library/types';
import * as fileExport from '@/lib/export/encode';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { useProjectMethodGroupDecisions } from './projectMethodGroupDecisions';
import { splitNeedCheckDecisions } from './projectMethodNeedCheckModel';
import { ProjectMethodNeedCheckGroups, type ProjectMethodNeedCheckGroupsProps } from './ProjectMethodNeedCheckGroups';
import { PROJECT_METHOD_TEACH_STEP_COPY } from './projectMethodTeachStepCopy';
import { PROJECT_METHOD_CHECK_SELECTION_COPY as SELECT_COPY } from './projectMethodCheckSelectionCopy';
import { BUTTON } from './projectMethodsStyles';
import { GHOST } from '@/ui/projects/projectButtonStyles';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import * as reviewResolve from './projectMethodReviewResolve';
import {
  PROJECT_METHODS_COPY as COPY,
  PROJECT_METHOD_NEED_CHECK_GROUPS,
  PROJECT_METHOD_SUBJECT_REASONS,
  projectMethodReasonText,
} from './projectMethodsCopy';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const THUMB = 'data:image/png;base64,iVBORw0KGgo=';

function makeProject(ids: readonly string[], options: { nullThumbIds?: ReadonlySet<string> } = {}): LibraryProject {
  return {
    id: 'shop',
    name: 'Shop Catalogue',
    createdAt: 1,
    updatedAt: 1,
    documents: ids.map((id, index) => ({
      id,
      title: `Photo ${id}`,
      width: index < 3 ? 320 : 1000,
      height: index < 3 ? 320 : 1000,
      layerCount: 1,
      thumbnail: options.nullThumbIds?.has(id) ? null : THUMB,
      addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    })),
  };
}

function row(ordinal: number, documentRefId: string, extra: Partial<ProjectMethodResultRow> = {}): ProjectMethodResultRow {
  return {
    ordinal,
    documentRefId,
    state: 'needs-check',
    reason: 'Needs check',
    ...extra,
  };
}

/** Opens a group's More menu, which holds Select in the Project and the group's check list. */
function openMore(group: HTMLElement) {
  fireEvent.keyDown(group.querySelector<HTMLButtonElement>('[data-project-method-group-more]')!, { key: 'Enter' });
}

describe('ProjectMethodNeedCheckGroups', () => {
  it('opens an inline source picker only for cutout holds and passes the clicked image point to retry', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 10, y: 20, left: 10, top: 20, right: 110, bottom: 100, width: 100, height: 80, toJSON: vi.fn(),
    });
    const retry = vi.fn().mockResolvedValue(false);
    const prepare = vi.spyOn(reviewResolve, 'preparePointCutoutInReview').mockResolvedValue({
      source: { width: 100, height: 80, rgba: new Uint8Array(100 * 80 * 4) }, retry,
    });
    const project = makeProject(['a', 'b']);
    const before = structuredClone(project);
    const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Review cutouts', request: 'Center the product' });
    render(<ProjectMethodNeedCheckGroups jobId="job-1" project={project} lookDefinition={version.definition}
      rows={[
        row(0, 'a', { failure: { failures: ['more-than-one-product'] } }),
        row(1, 'b', { failure: { failures: ['person-or-animal'] } }),
      ]} busy={false} connected={false} terminal />);
    fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.pointCutout }));
    const picker = await screen.findByRole('button', { name: REVIEW_COPY.pointCutoutPicker('Photo a') });
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ ordinal: 0, documentRefId: 'a', project }));
    fireEvent.click(picker, { clientX: 5, clientY: 80, detail: 1 });
    expect(retry).not.toHaveBeenCalled();
    fireEvent.click(picker, { clientX: 35, clientY: 80, detail: 1 });
    expect(retry).toHaveBeenCalledExactlyOnceWith({ x: 0.25, y: 0.75 }, expect.any(AbortSignal));
    await screen.findByText(REVIEW_COPY.pointCutoutHeld);
    fireEvent.keyDown(picker, { key: 'ArrowRight' });
    fireEvent.click(picker, { detail: 0 });
    expect(retry).toHaveBeenLastCalledWith({ x: 0.3, y: 0.75 }, expect.any(AbortSignal));
    await screen.findByText(REVIEW_COPY.pointCutoutHeld);
    expect(project).toEqual(before);
  });

  it('pins its step row flush under Review\'s pinned header, as one opaque block with no hairline of its own', () => {
    // jsdom lays nothing out: Review's header is 49 px tall and pinned at -16 px; the step row is 45 px tall.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-project-method-review-navigation') ? 49
        : this.hasAttribute('data-project-method-check-steps') ? 45 : 0;
    });
    render(<section data-project-method-review="ready">
      <nav data-project-method-review-navigation="true" style={{ position: 'sticky', top: '-16px' }} />
      <ProjectMethodNeedCheckGroups jobId="job-1" project={makeProject(['a'])} rows={[row(0, 'a')]}
        busy={false} connected={false} terminal />
    </section>);
    const steps = screen.getByRole('navigation', { name: REVIEW_COPY.stepThroughChecks });
    // -16 + 49 - 1: overlaps the header's hairline so nothing shows between the two pinned rows.
    expect(steps.style.top).toBe('32px');
    expect(steps.className).toContain('bg-panel');
    // One control row with no hairline of its own: the pinned header above already ends in one.
    expect(steps.className).not.toContain('border-b');
    // Cards and group headings scroll to just below both rows (32 + 45 + 24).
    const queue = document.querySelector<HTMLElement>('[data-project-method-check-groups]')!;
    expect(queue.style.getPropertyValue('--check-sticky-clear')).toBe('101px');
    expect(document.querySelector('[data-project-method-result]')!.className).toContain('scroll-mt-[var(--check-sticky-clear,6rem)]');
  });

  it('downloads the chosen reason group as a local CSV from its More menu', () => {
    const download = vi.spyOn(fileExport, 'saveTextFile').mockImplementation(() => undefined);
    render(<ProjectMethodNeedCheckGroups jobId="job-1" project={makeProject(['a', 'b'])}
      rows={[
        row(0, 'a', { reason: 'Unclear edges', failure: { failures: ['not-separated'] } }),
        row(1, 'b', { reason: 'Too small', failure: { failures: ['source-enlargement-required'] } }),
      ]} busy={false} connected={false} terminal />);
    // Each group's More holds that group's check list; the step row's own button downloads every group.
    expect(screen.queryByRole('button', { name: REVIEW_COPY.downloadCheckList })).toBeNull();
    expect(screen.getByRole('button', { name: REVIEW_COPY.downloadAllCheckLists })).toBeTruthy();
    openMore(document.querySelector<HTMLElement>('[data-project-method-check-group="outline-uncertain"]')!);
    fireEvent.click(screen.getByRole('menuitem', {
      name: REVIEW_COPY.downloadGroupCheckList(PROJECT_METHOD_NEED_CHECK_GROUPS['outline-uncertain'].title),
    }));
    expect(download).toHaveBeenLastCalledWith('shop-catalogue-check-list-outline-uncertain.csv', expect.stringContaining('Photo a,Unclear edges,320,320'), 'text/csv;charset=utf-8');
    expect(download.mock.lastCall?.[1]).not.toContain('Photo b');
    openMore(document.querySelector<HTMLElement>('[data-project-method-check-group="would-enlarge"]')!);
    fireEvent.click(screen.getByRole('menuitem', {
      name: REVIEW_COPY.downloadGroupCheckList(PROJECT_METHOD_NEED_CHECK_GROUPS['would-enlarge'].title),
    }));
    expect(download.mock.lastCall?.[0]).toBe('shop-catalogue-check-list-would-enlarge.csv');
    expect(download.mock.lastCall?.[1]).toContain('Photo b,Too small,320,320');
    expect(download.mock.lastCall?.[1]).not.toContain('Photo a');
    fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.downloadAllCheckLists }));
    expect(download.mock.lastCall?.[0]).toBe('shop-catalogue-check-list.csv');
  });

  it('steps across reason groups, opens a collapsed group and leaves text entry alone', () => {
    const project = makeProject(['a', 'b', 'c']);
    const { container } = render(<ProjectMethodNeedCheckGroups
      jobId="job-1"
      project={project}
      rows={[
        row(0, 'a', { failure: { failures: ['not-separated'] } }),
        row(1, 'b', { failure: { failures: ['source-enlargement-required'] } }),
        row(2, 'c', { failure: { failures: ['source-enlargement-required'] } }),
      ]}
      busy={false}
      connected={false}
      terminal
    />);
    const a = screen.getByRole('heading', { name: 'Photo a' }).closest('li')!;
    const b = screen.getByRole('heading', { name: 'Photo b' }).closest('li')!;
    const c = screen.getByRole('heading', { name: 'Photo c' }).closest('li')!;
    const collapsed = a.closest('details')!;
    collapsed.open = false;
    const scroll = vi.fn();
    a.scrollIntoView = scroll;
    const next = screen.getByRole('button', { name: REVIEW_COPY.nextCheck });
    fireEvent.click(next);
    expect(document.activeElement).toBe(b);
    fireEvent.keyDown(b, { key: 'j' });
    expect(document.activeElement).toBe(c);
    fireEvent.keyDown(c, { key: 'j' });
    expect(document.activeElement).toBe(a);
    expect(collapsed.open).toBe(true);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    fireEvent.keyDown(a, { key: 'k' });
    expect(document.activeElement).toBe(c);
    fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.previousCheck }));
    expect(document.activeElement).toBe(b);
    const input = document.createElement('input');
    container.firstElementChild!.append(input);
    input.focus();
    expect(fireEvent.keyDown(input, { key: 'j' })).toBe(true);
    expect(fireEvent.keyDown(input, { key: 'k' })).toBe(true);
    expect(document.activeElement).toBe(input);
  });
  it('shows the labelled original thumbnail when no candidate exists and never renders an empty box', () => {
    const project = makeProject(['with-thumb', 'without-thumb'], {
      nullThumbIds: new Set(['without-thumb']),
    });
    const rows = [
      row(0, 'with-thumb', { failure: { failures: ['source-enlargement-required'] } }),
      row(1, 'without-thumb', { failure: { failures: ['source-enlargement-required'] } }),
    ];

    render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-1"
        onOpenInEditor={vi.fn()}
        project={project}
        rows={rows}
        terminal
      />,
    );

    const firstCard = within(screen.getByRole('heading', { name: 'Photo with-thumb' }).closest('li')!);
    expect(firstCard.getByText(COPY.checkPhotoSize(320, 320))).toBeTruthy();
    expect(firstCard.getByRole('img', { name: 'Photo with-thumb' }).getAttribute('src')).toBe(THUMB);

    const secondCard = within(screen.getByRole('heading', { name: 'Photo without-thumb' }).closest('li')!);
    expect(secondCard.getByText(COPY.checkPhotoSize(320, 320))).toBeTruthy();
    expect(secondCard.queryByRole('img')).toBeNull();
    expect(secondCard.getByText(COPY.samplePreviewUnavailable)).toBeTruthy();
  });

  it('shows the result draft labelled After when a candidate preview exists', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const project = makeProject(['draft-photo']);
    const rows = [
      row(0, 'draft-photo', {
        hasCandidate: true,
        failure: { failures: ['background-residual:outside-method-threshold'] },
      }),
    ];
    const readCandidate = vi.fn().mockResolvedValue({
      candidate: {
        preview: { width: 2, height: 2, rgba: new Uint8Array(16).fill(220) },
      },
    });

    render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-draft"
        project={project}
        readCandidate={readCandidate}
        rows={rows}
        terminal
      />,
    );

    const draftImg = await screen.findByRole('img', { name: `Photo draft-photo ${COPY.resultDraft}` });
    const card = within(draftImg.closest('li')!);
    // The result's frame is labelled After, as Review's pairs are; the image keeps its Draft name.
    expect(card.getByText(COPY.after)).toBeTruthy();
    expect(card.queryByRole('img', { name: 'Photo draft-photo' })).toBeNull();
    expect(readCandidate).toHaveBeenCalledExactlyOnceWith('job-draft', 0);
  });

  it('shows a check card with a prepared result as a Before and After pair without reading its candidate again', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const project = makeProject(['a']);
    const readCandidate = vi.fn().mockResolvedValue({
      candidate: { preview: { width: 2, height: 2, rgba: new Uint8Array(16).fill(220) } },
    });
    render(<ProjectMethodNeedCheckGroups busy={false} connected={false} jobId="job-1" project={project}
      readCandidate={readCandidate} rows={[row(0, 'a', { hasCandidate: true })]} terminal />);

    const imageName = `Photo a ${REVIEW_COPY.draft}`;
    const draft = await screen.findByRole('img', { name: imageName });
    const cardElement = draft.closest('li')!;
    const card = within(cardElement);
    // Both sides at once, labelled on their frames as Review's pairs are; no view switch to press.
    expect(card.getByRole('img', { name: `Photo a ${COPY.before}` }).getAttribute('src')).toBe(THUMB);
    expect(card.getByText(COPY.before)).toBeTruthy();
    expect(card.getByText(COPY.after)).toBeTruthy();
    expect(card.queryByRole('button', { name: REVIEW_COPY.original })).toBeNull();
    expect(card.queryByRole('button', { name: REVIEW_COPY.draft })).toBeNull();
    expect(cardElement.className).toContain('col-span-2');
    expect(readCandidate).toHaveBeenCalledExactlyOnceWith('job-1', 0);
  });

  it('calls out with each group’s exact photo ids for Try Again and Select in Project, and explains groups under 3', () => {
    const ids = ['s1', 's2', 's3', 'c1', 'c2', 'b1', 'b2', 'b3'];
    const project = makeProject(ids);
    const rows: ProjectMethodResultRow[] = [
      row(0, 'c1', { failure: { failures: ['cropped-at-source-frame'], borderContact: 0.2 } }),
      row(1, 'c2', { failure: { failures: ['cropped-at-source-frame'], borderContact: 0.05 } }),
      row(2, 's1', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 } } }),
      row(3, 's2', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 } } }),
      row(4, 's3', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 } } }),
      row(5, 'b1', { failure: { failures: ['not-separated'], subjectRoute: 'busy-scene' } }),
      row(6, 'b2', { failure: { failures: ['not-separated'], subjectRoute: 'busy-scene' } }),
      row(7, 'b3', { failure: { failures: ['not-separated'], subjectRoute: 'busy-scene' } }),
    ];

    const onTryGroupAgain = vi.fn();
    const onSelectInProject = vi.fn();
    const onOpenInEditor = vi.fn();

    const { container } = render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-groups"
        onOpenInEditor={onOpenInEditor}
        onSelectInProject={onSelectInProject}
        onTryGroupAgain={onTryGroupAgain}
        project={project}
        rows={rows}
        terminal
      />,
    );

    const groupEls = [...container.querySelectorAll<HTMLDetailsElement>('[data-project-method-check-group]')];
    expect(groupEls.map(el => el.dataset.projectMethodCheckGroup)).toEqual([
      'would-enlarge',
      'busy-background',
      'cropped-at-edge',
    ]);
    expect(groupEls.every(el => el.open)).toBe(true);
    // The group chips sit in the one control row, after Previous and Next.
    const reasons = within(within(screen.getByRole('navigation', { name: REVIEW_COPY.stepThroughChecks }))
      .getByRole('group', { name: REVIEW_COPY.reasons }));
    const jump = reasons.getAllByRole('button')[2]!;
    fireEvent.click(jump);
    expect(document.activeElement).toBe(groupEls[2]!.querySelector('summary'));

    // 3-photo enlarge group: Try Again is a plain button; Select is in the group's More menu. Both pass exact group IDs.
    const enlargeGroup = within(groupEls[0]!);
    expect(enlargeGroup.getByText(COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['would-enlarge'].title, 3))).toBeTruthy();
    const tryAgainButton = enlargeGroup.getByRole('button', { name: COPY.tryGroupAgain(3) });
    expect(tryAgainButton.className).toBe(BUTTON);
    expect(enlargeGroup.queryByRole('button', { name: COPY.selectGroupInProject(3) })).toBeNull();
    fireEvent.click(tryAgainButton);
    expect(onTryGroupAgain).toHaveBeenCalledExactlyOnceWith(['s1', 's2', 's3']);
    openMore(groupEls[0]!);
    fireEvent.click(screen.getByRole('menuitem', { name: COPY.selectGroupInProject(3) }));
    expect(onSelectInProject).toHaveBeenCalledWith(['s1', 's2', 's3']);

    // 3-photo busy-scene group: settings cannot fix a busy scene, so only Select in Project is offered.
    const busyGroup = within(groupEls[1]!);
    expect(busyGroup.queryByRole('button', { name: COPY.tryGroupAgain(3) })).toBeNull();
    openMore(groupEls[1]!);
    fireEvent.click(screen.getByRole('menuitem', { name: COPY.selectGroupInProject(3) }));
    expect(onSelectInProject).toHaveBeenCalledWith(['b1', 'b2', 'b3']);

    // 2-photo cropped group: retryable reason with < 3 photos explains plainly and offers Select in Project (ordered nearest-miss first: c2 then c1).
    const croppedGroup = within(groupEls[2]!);
    expect(croppedGroup.queryByRole('button', { name: COPY.tryGroupAgain(2) })).toBeNull();
    expect(croppedGroup.getByText(COPY.tryGroupTooFew)).toBeTruthy();
    openMore(groupEls[2]!);
    fireEvent.click(screen.getByRole('menuitem', { name: COPY.selectGroupInProject(2) }));
    expect(onSelectInProject).toHaveBeenCalledWith(['c2', 'c1']);

    // Per-card Open in Editor remains intact.
    const editorButton = croppedGroup.getAllByRole('button', { name: COPY.openInEditor })[0]!;
    // Quiet ghost, not a repeated outlined button.
    expect(editorButton.className).toBe(GHOST);
    // The reason chips fade at the scrolling edge so no chip reads as clipped at rest.
    expect(document.querySelector('[data-project-method-reason-chips]')!.className).toMatch(/mask-image/);
    fireEvent.click(editorButton);
    expect(onOpenInEditor).toHaveBeenCalledExactlyOnceWith('c2', expect.any(HTMLButtonElement));
  });

  it('omits per-card sentences that repeat the group explanation and keeps lines specific to an individual photo', () => {
    const project = makeProject(['enlarge-1', 'multi-generic', 'multi-incomplete', 'exact-fix', 'oversize-file']);
    const enlargeSentence = projectMethodReasonText(['source-enlargement-required']);
    const incompleteSentence = projectMethodReasonText(['incomplete-pair']);
    const oversizeSentence = projectMethodReasonText(['source-resource-limit']);
    const rows: ProjectMethodResultRow[] = [
      row(0, 'enlarge-1', {
        reason: enlargeSentence,
        failure: { failures: ['source-enlargement-required'] },
      }),
      row(1, 'multi-generic', {
        reason: PROJECT_METHOD_SUBJECT_REASONS.multiple,
        failure: { failures: ['more-than-one-product'] },
      }),
      row(2, 'multi-incomplete', {
        reason: incompleteSentence,
        failure: { failures: ['incomplete-pair'] },
      }),
      row(3, 'exact-fix', {
        reason: PROJECT_METHOD_NEED_CHECK_GROUPS['other-check'].fix,
      }),
      row(4, 'oversize-file', {
        reason: oversizeSentence,
        failure: { failures: ['source-resource-limit'] },
      }),
    ];

    render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-dedupe"
        onOpenInEditor={vi.fn()}
        project={project}
        rows={rows}
        terminal
      />,
    );

    const cardFor = (id: string) => within(screen.getByRole('heading', { name: `Photo ${id}` }).closest('li')!);
    expect(cardFor('enlarge-1').queryByText(enlargeSentence)).toBeNull();
    expect(cardFor('multi-generic').queryByText(PROJECT_METHOD_SUBJECT_REASONS.multiple)).toBeNull();
    expect(cardFor('exact-fix').queryByText(PROJECT_METHOD_NEED_CHECK_GROUPS['other-check'].fix)).toBeNull();

    // Photo-specific sub-reasons remain visible on only the cards they describe.
    expect(cardFor('multi-incomplete').getByText(incompleteSentence)).toBeTruthy();
    expect(cardFor('oversize-file').getByText(oversizeSentence)).toBeTruthy();
  });

  it('groups logo-uncertain and logo-differs under logo-check with next steps, carries too-few-photos details, and places keep-size fill refusals in Too small for this size', () => {
    const project = makeProject(['uncertain-1', 'differs-1', 'too-small-keep-size']);
    const uncertainReason = projectMethodReasonText(['logo-uncertain']);
    const differsReason = projectMethodReasonText(['logo-differs']);
    const rows: ProjectMethodResultRow[] = [
      row(0, 'uncertain-1', {
        reason: uncertainReason,
        markNotCheckedReason: 'too-few-photos',
        failure: { failures: ['logo-uncertain'] },
      }),
      row(1, 'differs-1', {
        reason: differsReason,
        failure: { failures: ['logo-differs'] },
      }),
      row(2, 'too-small-keep-size', {
        reason: projectMethodReasonText(['source-enlargement-required']),
        failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 } },
      }),
    ];
    const onSelectInProject = vi.fn();
    const onOpenInEditor = vi.fn();
    const { container } = render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-logo-reasons"
        onOpenInEditor={onOpenInEditor}
        onSelectInProject={onSelectInProject}
        onTryGroupAgain={vi.fn()}
        project={project}
        rows={rows}
        terminal
      />,
    );

    const logoGroupEl = container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="logo-check"]');
    expect(logoGroupEl).not.toBeNull();
    const logoGroup = within(logoGroupEl!);
    expect(logoGroup.getByText(COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['logo-check'].title, 2))).toBeTruthy();
    expect(logoGroup.getByText(PROJECT_METHOD_NEED_CHECK_GROUPS['logo-check'].fix)).toBeTruthy();
    openMore(logoGroupEl!);
    expect(screen.getByRole('menuitem', { name: COPY.selectGroupInProject(2) })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(logoGroup.getByText(COPY.tryGroupTooFew)).toBeTruthy();

    const uncertainCardEl = screen.getByRole('heading', { name: 'Photo uncertain-1' }).closest('li')!;
    const uncertainCard = within(uncertainCardEl);
    expect(uncertainCard.getByText('Couldn’t tell whether this photo has a logo.')).toBeTruthy();
    expect(uncertainCardEl.querySelector('[data-project-method-card-notes="true"]')?.textContent).toBe(COPY.logoNotChecked);
    expect(uncertainCardEl.querySelector('[data-project-method-card-details="true"]')?.textContent).toContain(COPY.logoNotCheckedDetail);

    const differsCard = within(screen.getByRole('heading', { name: 'Photo differs-1' }).closest('li')!);
    expect(differsCard.getByText('Logo differs from the look’s logo.')).toBeTruthy();

    const smallGroupEl = container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="would-enlarge"]');
    expect(smallGroupEl).not.toBeNull();
    expect(within(smallGroupEl!).getByText(COPY.needCheckGroupHeading('Too small for this size', 1))).toBeTruthy();
  });

  it('shows the original dimensions and canvas scale with the smaller draft action first', async () => {
    const project = makeProject(['small']);
    const { definition } = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS, name: 'Test look', request: 'Match the photos', size: { width: 1000, height: 1000 },
    });
    const { container } = render(<ProjectMethodNeedCheckGroups busy={false} connected={false} jobId="job-sized"
      lookDefinition={definition} onFindLargerOriginals={vi.fn()} onTrySmallerResults={vi.fn()} project={project} terminal
      rows={[row(0, 'small', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 } } })]} />);
    const group = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="would-enlarge"]')!);
    expect(group.getByText(COPY.checkPhotoSize(320, 320))).toBeTruthy();
    expect(group.getByText(COPY.checkCanvasEnlargement(1000, 1000, '3.13×'))).toBeTruthy();
    const actions = container.querySelectorAll('[data-project-method-group-action]');
    expect(actions[0]?.textContent).toBe(COPY.trySmallerResults(1));
    // Group actions are secondary: Review's footer holds the screen's one primary.
    expect(actions[0]?.className).toBe(BUTTON);
    expect(actions[1]?.className).toBe(BUTTON);
  });

  it('offers grouped mark approval, larger originals, and native-size draft preparation only where eligible', async () => {
    const project = makeProject(['m1', 'm2', 'tiny1', 'tiny2', 'mb1', 'mb2', 'm3']);
    const rows: ProjectMethodResultRow[] = [
      row(0, 'm1', { failure: { failures: ['margin-text'] } }),
      row(1, 'm2', { failure: { failures: ['margin-text'] } }),
      row(2, 'tiny1', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 }, keepSizeEligible: false } }),
      row(3, 'tiny2', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 }, keepSizeEligible: false } }),
      row(4, 'mb1', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 1000, height: 1000 }, keepSizeEligible: true } }),
      row(5, 'mb2', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 1000, height: 1000 }, keepSizeEligible: true } }),
      row(6, 'm3', { failure: { failures: ['margin-text'] } }),
    ];
    const onLeaveOutMarginText = vi.fn();
    const onFindLargerOriginals = vi.fn();
    const onKeepOwnSize = vi.fn();
    const onTrySmallerResults = vi.fn();
    const { definition } = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS, name: 'Test look', request: 'Match the photos', size: { width: 1000, height: 1000 },
    });

    const markA = {
      pngBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVR4nGNgGAWjYBSMglEwCkYBCAAAJAAAnjU8YQAAAABJRU5ErkJggg==',
      sha256: 'a'.repeat(64),
      width: 4,
      height: 4,
    };
    const markB = {
      pngBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVR4nGNgGAWjYBSMglEwCkYBCAAAJAAAnjU8YQAAAABJRU5ErkJggg==',
      sha256: 'b'.repeat(64),
      width: 4,
      height: 4,
    };
    const scanMarginMarks = vi.fn().mockResolvedValue({
      overflow: false,
      marks: [
        { id: markA.sha256, photoCount: 2, mark: markA },
        { id: markB.sha256, photoCount: 1, mark: markB },
      ],
      markIdsByOrdinal: new Map<number, readonly string[] | null>([
        [0, [markA.sha256]],
        [1, [markA.sha256, markB.sha256]],
        [6, null],
      ]),
    });

    const { container, rerender } = render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-actions"
        lookDefinition={definition}
        onFindLargerOriginals={onFindLargerOriginals}
        onKeepOwnSize={onKeepOwnSize}
        onLeaveOutMarginText={onLeaveOutMarginText}
        onTrySmallerResults={onTrySmallerResults}
        project={project}
        rows={rows}
        scanMarginMarks={scanMarginMarks}
        terminal
      />,
    );

    const marginGroup = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="margin-text"]')!);
    const checkboxA = await marginGroup.findByRole<HTMLInputElement>('checkbox', { name: COPY.marginMarkCheckboxLabel(0, 2) });
    const checkboxB = marginGroup.getByRole<HTMLInputElement>('checkbox', { name: COPY.marginMarkCheckboxLabel(1, 1) });
    const heldPhoto = within(marginGroup.getByRole('heading', { name: 'Photo m3' }).closest('li')!);
    expect(heldPhoto.getByText(COPY.marginMarksUnavailable)).toBeTruthy();
    expect(marginGroup.getByText(COPY.marginMarksHeld(1))).toBeTruthy();
    // Default unticked: zero eligible photos and button disabled.
    expect(checkboxA.checked).toBe(false);
    expect(checkboxB.checked).toBe(false);
    expect(marginGroup.getByText(COPY.marginMarkOnPhotos(2))).toBeTruthy();
    expect(marginGroup.getByText(COPY.marginMarkOnPhotos(1))).toBeTruthy();
    const initialBtn = marginGroup.getByRole<HTMLButtonElement>('button', { name: COPY.leaveOutTickedMarks(0) });
    expect(initialBtn.disabled).toBe(true);
    expect(initialBtn.className).toBe(BUTTON);

    // Ticking only mark A makes ordinal 0 eligible, while ordinal 1 (which also has mark B) stays held.
    fireEvent.click(checkboxA);
    const oneEligibleBtn = marginGroup.getByRole<HTMLButtonElement>('button', { name: COPY.leaveOutTickedMarks(1) });
    expect(oneEligibleBtn.disabled).toBe(false);
    fireEvent.click(oneEligibleBtn);
    expect(onLeaveOutMarginText).toHaveBeenLastCalledWith([0], [markA]);

    // Ticking mark B makes both ordinals eligible.
    fireEvent.click(checkboxB);
    const twoEligibleBtn = marginGroup.getByRole<HTMLButtonElement>('button', { name: COPY.leaveOutTickedMarks(2) });
    fireEvent.click(twoEligibleBtn);
    expect(onLeaveOutMarginText).toHaveBeenLastCalledWith([0, 1], [markA, markB]);

    const smallGroup = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="would-enlarge"]')!);
    // Two named actions show; the third waits in the group's More, ahead of Select and the check list.
    expect([...container.querySelectorAll('[data-project-method-group-actions="would-enlarge"] > button')]
      .map(button => button.textContent)).toEqual([COPY.trySmallerResults(2), COPY.keepOwnSize(2), `${SELECT_COPY.more}`]);
    expect(smallGroup.queryByRole('button', { name: COPY.findLargerOriginals })).toBeNull();
    openMore(container.querySelector<HTMLElement>('[data-project-method-check-group="would-enlarge"]')!);
    fireEvent.click(screen.getByRole('menuitem', { name: COPY.findLargerOriginals }));
    expect(onFindLargerOriginals).toHaveBeenCalledTimes(1);

    const keepOwnBtn = smallGroup.getByRole('button', { name: COPY.keepOwnSize(2) });
    expect(keepOwnBtn.textContent).toMatch(/\bPrepare\b.*\bDrafts\b/i);
    expect(keepOwnBtn.className).toBe(BUTTON);
    fireEvent.click(keepOwnBtn);
    expect(onKeepOwnSize).toHaveBeenCalledExactlyOnceWith([4, 5]);
    fireEvent.click(smallGroup.getByRole('button', { name: COPY.trySmallerResults(2) }));
    expect(onTrySmallerResults).toHaveBeenCalledExactlyOnceWith([2, 3]);
    expect(marginGroup.queryByRole('button', { name: COPY.trySmallerResults(2) })).toBeNull();

    // Overflow (> 24 distinct marks) shows honest message and leaves them held with no Leave Out button.
    const overflowScan = vi.fn().mockResolvedValue({ overflow: true, marks: [], markIdsByOrdinal: new Map() });
    rerender(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-overflow"
        onFindLargerOriginals={onFindLargerOriginals}
        onKeepOwnSize={onKeepOwnSize}
        onLeaveOutMarginText={onLeaveOutMarginText}
        project={project}
        rows={rows.slice(0, 2)}
        scanMarginMarks={overflowScan}
        terminal
      />,
    );
    const overflowGroup = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="margin-text"]')!);
    expect(await overflowGroup.findByText(COPY.tooManyMarginMarks)).toBeTruthy();
    expect(overflowGroup.queryByRole('button', { name: /Leave Out/i })).toBeNull();

    // Ineligible photos can still offer a search for larger originals.
    rerender(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-actions"
        onFindLargerOriginals={onFindLargerOriginals}
        onKeepOwnSize={onKeepOwnSize}
        onLeaveOutMarginText={onLeaveOutMarginText}
        project={project}
        rows={rows.slice(2, 4)}
        terminal
      />,
    );
    const tinyOnly = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="would-enlarge"]')!);
    expect(tinyOnly.getByRole('button', { name: COPY.findLargerOriginals })).toBeTruthy();
    expect(tinyOnly.queryByRole('button', { name: COPY.keepOwnSize(2) })).toBeNull();
    expect(tinyOnly.queryByRole('button', { name: COPY.keepOwnSize(1) })).toBeNull();
  });

  it('keeps the verified margin-mark scan through other photos’ writes and rescans a changed held photo once Review is idle', async () => {
    const project = makeProject(['held', 'kept']);
    const rows = [row(0, 'held', { failure: { failures: ['margin-text'] } })];
    const mark = { pngBase64: THUMB.slice(22), sha256: 'a'.repeat(64), width: 4, height: 4 };
    const markSetDigest = 'b'.repeat(64);
    const scanMarginMarks = vi.fn().mockResolvedValue({
      overflow: false,
      marks: [{ id: mark.sha256, photoCount: 1, mark }],
      markIdsByOrdinal: new Map([[0, [mark.sha256]]]),
      snapshotMarkSetDigest: markSetDigest,
    });
    const onLeaveOutMarginText = vi.fn();
    const groups = (current: LibraryProject, busy: boolean) => <ProjectMethodNeedCheckGroups
      busy={busy}
      connected={false}
      jobId="job-margin-scan"
      marginMarkSetDigest={markSetDigest}
      onLeaveOutMarginText={onLeaveOutMarginText}
      project={current}
      rows={rows}
      scanMarginMarks={scanMarginMarks}
      terminal
    />;
    const changeHead = (current: LibraryProject, id: string, tileDocumentId: string): LibraryProject => ({
      ...current,
      updatedAt: current.updatedAt + 1,
      documents: current.documents.map(photo => photo.id === id
        ? { ...photo, source: { kind: 'snapshot', tileDocumentId } }
        : photo),
    });
    const { rerender } = render(groups(project, false));
    const name = COPY.marginMarkCheckboxLabel(0, 1);
    const tick = await screen.findByRole<HTMLInputElement>('checkbox', { name });
    fireEvent.click(tick);
    expect(tick.checked).toBe(true);

    const kept = changeHead(project, 'kept', 'kept-result');
    rerender(groups(project, true));
    rerender(groups(kept, true));
    rerender(groups(kept, false));
    expect(scanMarginMarks).toHaveBeenCalledTimes(1);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name }).checked).toBe(true);

    const changed = changeHead(kept, 'held', 'different-held-original');
    rerender(groups(changed, true));
    expect(scanMarginMarks).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('checkbox', { name })).toBeNull();
    rerender(groups(changed, false));
    expect((await screen.findByRole<HTMLInputElement>('checkbox', { name })).checked).toBe(false);
    expect(scanMarginMarks).toHaveBeenCalledTimes(2);
  });

  it('shows ambiguous margin marks with "Can’t separate this mark", no checkbox, and keeps their photos held', async () => {
    const project = makeProject(['ambig-1']);
    const rows: ProjectMethodResultRow[] = [
      row(0, 'ambig-1', { failure: { failures: ['margin-text'] } }),
    ];
    const markAmbig = {
      pngBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVR4nGNgGAWjYBSMglEwCkYBCAAAJAAAnjU8YQAAAABJRU5ErkJggg==',
      sha256: 'c'.repeat(64),
      width: 4,
      height: 4,
    };
    const scanMarginMarks = vi.fn().mockResolvedValue({
      overflow: false,
      marks: [{ id: markAmbig.sha256, photoCount: 1, mark: markAmbig, ambiguous: true }],
      markIdsByOrdinal: new Map<number, readonly string[] | null>([[0, null]]),
    });

    const { container } = render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-ambig"
        onLeaveOutMarginText={vi.fn()}
        project={project}
        rows={rows}
        scanMarginMarks={scanMarginMarks}
        terminal
      />,
    );

    const marginGroup = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="margin-text"]')!);
    expect(await marginGroup.findByText(COPY.cantSeparateMarginMark)).toBeTruthy();
    expect(marginGroup.queryAllByRole('checkbox')).toHaveLength(0);
    const btn = marginGroup.getByRole<HTMLButtonElement>('button', { name: COPY.leaveOutTickedMarks(0) });
    expect(btn.disabled).toBe(true);
  });

  it('enlarges small margin-mark crops to a readable size (min height 28 px, max 3x, nearest-neighbour off) on neutral ground', async () => {
    const project = makeProject(['sm-1']);
    const rows: ProjectMethodResultRow[] = [
      row(0, 'sm-1', { failure: { failures: ['margin-text'] } }),
    ];
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVR4nGNgGAWjYBSMglEwCkYBCAAAJAAAnjU8YQAAAABJRU5ErkJggg==';
    const small62x8 = { pngBase64: tinyPng, sha256: '1'.repeat(64), width: 62, height: 8 };
    const small60x12 = { pngBase64: tinyPng, sha256: '2'.repeat(64), width: 60, height: 12 };
    const large240x162 = { pngBase64: tinyPng, sha256: '3'.repeat(64), width: 240, height: 162 };
    const scanMarginMarks = vi.fn().mockResolvedValue({
      overflow: false,
      marks: [
        { id: small62x8.sha256, photoCount: 1, mark: small62x8 },
        { id: small60x12.sha256, photoCount: 1, mark: small60x12 },
        { id: large240x162.sha256, photoCount: 1, mark: large240x162 },
      ],
      markIdsByOrdinal: new Map([[0, [small62x8.sha256, small60x12.sha256, large240x162.sha256]]]),
    });

    const { container } = render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-small-crop"
        onLeaveOutMarginText={vi.fn()}
        project={project}
        rows={rows}
        scanMarginMarks={scanMarginMarks}
        terminal
      />,
    );

    const marginGroup = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="margin-text"]')!);
    const img1 = await marginGroup.findByAltText<HTMLImageElement>(COPY.marginMarkCropAlt(0, 1));
    const img2 = marginGroup.getByAltText<HTMLImageElement>(COPY.marginMarkCropAlt(1, 1));
    const img3 = marginGroup.getByAltText<HTMLImageElement>(COPY.marginMarkCropAlt(2, 1));

    // 62x8: capped at 3x -> 186x24 px with smooth scaling (nearest-neighbour off).
    expect(img1.style.height).toBe('24px');
    expect(img1.style.width).toBe('186px');
    expect(img1.style.imageRendering).toBe('auto');

    // 60x12: enlarged to 28 px height (2.333x <= 3x) -> 140x28 px.
    expect(img2.style.height).toBe('28px');
    expect(img2.style.width).toBe('140px');
    expect(img2.style.imageRendering).toBe('auto');

    // 240x162: already tall, scaled down to fit box height without enlarging above 1x.
    expect(parseFloat(img3.style.height)).toBeLessThanOrEqual(56);
    expect(parseFloat(img3.style.height)).toBeGreaterThanOrEqual(28);
    expect(img3.style.imageRendering).toBe('auto');
  });

  it('shows the margin-text hint line, crops heading, and Tick All / Clear only when 4 or more selectable marks exist', async () => {
    const project = makeProject(['p1', 'p2']);
    const rows: ProjectMethodResultRow[] = [
      row(0, 'p1', { failure: { failures: ['margin-text'] } }),
      row(1, 'p2', { failure: { failures: ['margin-text'] } }),
    ];
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVR4nGNgGAWjYBSMglEwCkYBCAAAJAAAnjU8YQAAAABJRU5ErkJggg==';
    const makeMark = (ch: string) => ({ pngBase64: tinyPng, sha256: ch.repeat(64), width: 20, height: 12 });
    const [m1, m2, m3, m4, mAmbig] = ['1', '2', '3', '4', '5'].map(makeMark) as [
      ReturnType<typeof makeMark>,
      ReturnType<typeof makeMark>,
      ReturnType<typeof makeMark>,
      ReturnType<typeof makeMark>,
      ReturnType<typeof makeMark>,
    ];

    // 3 selectable marks: shows hint line and heading, hides Tick All / Clear.
    const scan3 = vi.fn().mockResolvedValue({
      overflow: false,
      marks: [
        { id: m1.sha256, photoCount: 1, mark: m1 },
        { id: m2.sha256, photoCount: 1, mark: m2 },
        { id: m3.sha256, photoCount: 1, mark: m3 },
      ],
      markIdsByOrdinal: new Map([[0, [m1.sha256, m2.sha256]], [1, [m3.sha256]]]),
    });

    const { container, rerender } = render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-3-marks"
        onLeaveOutMarginText={vi.fn()}
        project={project}
        rows={rows}
        scanMarginMarks={scan3}
        terminal
      />,
    );

    const group3 = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="margin-text"]')!);
    expect(group3.getByText('Tick the text to leave out. Anything you don’t tick stays, and its photo stays here.')).toBeTruthy();
    expect(await group3.findByText(COPY.marginMarksHeading)).toBeTruthy();
    expect(group3.queryByRole('button', { name: COPY.tickAllMarginMarks })).toBeNull();
    expect(group3.queryByRole('button', { name: COPY.clearMarginMarks })).toBeNull();

    // 4 selectable marks (+ 1 ambiguous): shows Tick All / Clear and toggles all 4 selectable checkboxes.
    const scan4 = vi.fn().mockResolvedValue({
      overflow: false,
      marks: [
        { id: m1.sha256, photoCount: 2, mark: m1 },
        { id: m2.sha256, photoCount: 1, mark: m2 },
        { id: m3.sha256, photoCount: 1, mark: m3 },
        { id: m4.sha256, photoCount: 1, mark: m4 },
        { id: mAmbig.sha256, photoCount: 1, mark: mAmbig, ambiguous: true },
      ],
      markIdsByOrdinal: new Map([[0, [m1.sha256, m2.sha256]], [1, [m3.sha256, m4.sha256]]]),
    });

    rerender(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-4-marks"
        onLeaveOutMarginText={vi.fn()}
        project={project}
        rows={rows}
        scanMarginMarks={scan4}
        terminal
      />,
    );

    const group4 = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="margin-text"]')!);
    const tickAll = await group4.findByRole<HTMLButtonElement>('button', { name: COPY.tickAllMarginMarks });
    const clear = group4.getByRole<HTMLButtonElement>('button', { name: COPY.clearMarginMarks });
    expect(tickAll.disabled).toBe(false);
    expect(clear.disabled).toBe(true);

    fireEvent.click(tickAll);
    const boxes = group4.getAllByRole<HTMLInputElement>('checkbox');
    expect(boxes).toHaveLength(4);
    expect(boxes.every(box => box.checked)).toBe(true);
    expect(tickAll.disabled).toBe(true);
    expect(clear.disabled).toBe(false);
    expect(group4.getByRole('button', { name: COPY.leaveOutTickedMarks(2) })).toBeTruthy();

    // Parent re-renders with a fresh callback reference must not rescan or wipe the person's ticked crops.
    rerender(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-4-marks"
        onLeaveOutMarginText={vi.fn()}
        project={project}
        rows={rows}
        scanMarginMarks={scan4}
        terminal
      />,
    );
    expect(scan4).toHaveBeenCalledTimes(1);
    expect(group4.getAllByRole<HTMLInputElement>('checkbox').every(box => box.checked)).toBe(true);

    fireEvent.click(clear);
    expect(boxes.every(box => !box.checked)).toBe(true);
    expect(tickAll.disabled).toBe(false);
    expect(clear.disabled).toBe(true);
    expect(group4.getByRole('button', { name: COPY.leaveOutTickedMarks(0) })).toBeTruthy();
  });

  it('shows the grid thumbnail immediately under the list instead of sitting on Preparing… while a full preview loads', async () => {
    // Simulate a real browser where IntersectionObserver exists but has not fired yet inside a scrolled dialog.
    const OriginalIO = globalThis.IntersectionObserver;
    class NeverFiringIntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', NeverFiringIntersectionObserver);
    try {
      const { writeCachedProjectThumbnail, clearProjectThumbnailCacheForTests } = await import('@/lib/library/projectThumbnailCache');
      clearProjectThumbnailCacheForTests();
      const cachedThumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
      const inlineThumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPgPAAEDAQAIicLsAAAAASUVORK5CYII=';
      const project: LibraryProject = {
        id: 'p-thumbs',
        name: 'Thumbs',
        createdAt: 1,
        updatedAt: 1,
        documents: [
          {
            id: 'cached-photo',
            title: 'cached-photo.jpg',
            width: 1000,
            height: 1000,
            layerCount: 1,
            thumbnail: null,
            addedAt: 1,
            source: { kind: 'snapshot', tileDocumentId: 'tile-cached' },
          },
          {
            id: 'inline-photo',
            title: 'inline-photo.jpg',
            width: 1000,
            height: 1000,
            layerCount: 1,
            thumbnail: inlineThumb,
            addedAt: 2,
            source: { kind: 'snapshot', tileDocumentId: 'tile-inline' },
          },
        ],
      };
      writeCachedProjectThumbnail(project.documents[0]!, 256, cachedThumb);

      const pendingRead = () => new Promise<never>(() => {});
      const rows: ProjectMethodResultRow[] = [
        row(0, 'cached-photo', { failure: { failures: ['margin-text'], hasDraft: true } }),
        row(1, 'inline-photo', { failure: { failures: ['margin-text'], hasDraft: true } }),
      ];

      render(
        <ProjectMethodNeedCheckGroups
          busy={false}
          connected={false}
          jobId="job-thumbs"
          onLeaveOutMarginText={vi.fn()}
          project={project}
          readDraftSource={pendingRead}
          rows={rows}
          scanMarginMarks={vi.fn().mockResolvedValue({ overflow: false, marks: [], markIdsByOrdinal: new Map() })}
          terminal
        />,
      );

      expect(screen.queryByText(COPY.processing)).toBeNull();
      const cachedImg = screen.getByAltText<HTMLImageElement>('cached-photo.jpg');
      const inlineImg = screen.getByAltText<HTMLImageElement>('inline-photo.jpg');
      expect(cachedImg.getAttribute('src')).toBe(cachedThumb);
      expect(inlineImg.getAttribute('src')).toBe(inlineThumb);
      clearProjectThumbnailCacheForTests();
    } finally {
      vi.stubGlobal('IntersectionObserver', OriginalIO);
    }
  });

  it('renders a held draft for a look with a photo-and-set-summary capability using the project photo set and closes its sandbox on unmount', async () => {
    const { waitFor } = await import('@testing-library/react');
    const { sampleTestProof, sampleTestVersion } = await import('@/lib/automation/generalImage/methodSampleTestFixtures');
    const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
    const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');

    const base = await sampleTestVersion();
    if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
    const setCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-draft-set',
      name: 'Draft Set Check',
      sentence: 'Checks draft against project photo set.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-and-set-summary',
      outputKind: 'verdict',
      limits,
      setReducerSource: 'function reduceSet(rasters, std) { const o = std.u8(2); o[0] = rasters.count >= 3 ? 1 : 0; o[1] = rasters.count; return o; }',
      source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = summary && summary[0] === 1 ? 1 : 0; o[1] = o[0] ? 0 : 1; return o; }',
      proofDigest: '8'.repeat(64),
    });
    const capDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [setCap] } };
    const { sources } = await sampleTestProof(base);
    const project: LibraryProject = {
      id: 'proj-draft-set',
      name: 'Draft Set',
      createdAt: 1,
      updatedAt: 1,
      documents: sources.map((s, idx) => ({
        id: s.identity,
        title: `Photo ${idx}`,
        width: s.width,
        height: s.height,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1,
        revisionAtAdd: 1,
        source: { kind: 'snapshot' as const, tileDocumentId: `tile-${idx}`, fidelity: 'editable' as const },
      })),
    };
    let closedCount = 0;
    const reducedCounts: number[] = [];
    const openCapabilitySandbox = vi.fn(async () => ({
      reduceSet: async (rasters: { readonly count: number }) => {
        reducedCounts.push(rasters.count);
        return { summary: new Uint8Array([rasters.count >= 3 ? 1 : 0, rasters.count]), elapsedMs: 1, usedBytes: 2, fuelRemaining: 100 };
      },
      executePhoto: async (_photo: unknown, summary?: Uint8Array) => {
        const ok = Boolean(summary && summary[0] === 1);
        return {
          result: { kind: 'verdict' as const, pass: ok, reasonCode: ok ? 0 : 1, reasonText: ok ? '' : 'missing-summary' },
          elapsedMs: 1,
          usedBytes: 2,
          fuelRemaining: 100,
        };
      },
      close: async () => { closedCount++; },
    }));

    const rows: ProjectMethodResultRow[] = [
      row(0, sources[0]!.identity, {
        failure: { failures: ['source-enlargement-required'], hasDraft: true },
      }),
    ];
    const view = render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-draft-set"
        lookDefinition={capDef}
        openCapabilitySandbox={openCapabilitySandbox}
        parameters={{}}
        project={project}
        readDraftSource={async (_proj, id) => sources.find(s => s.identity === id)!}
        rows={rows}
        terminal
      />,
    );

    expect(await screen.findByRole('img', { name: `Photo 0 ${COPY.resultDraft}` })).toBeTruthy();
    expect(reducedCounts).toEqual([3]);
    expect(openCapabilitySandbox).toHaveBeenCalledTimes(1);
    view.unmount();
    await waitFor(() => expect(closedCount).toBe(1));
  });

  it('groups held-by-step photos with per-card reasons, Turn Off button, and on-demand Step Mask preview with overlap legend', async () => {
    const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');
    const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
    const { sampleTestVersion } = await import('@/lib/automation/generalImage/methodSampleTestFixtures');

    const base = await sampleTestVersion();
    if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
    const maskBinding = await buildMethodCapabilityBinding({
      capabilityId: 'clear-top-heading',
      name: 'Clear top heading text',
      sentence: 'Erase plain-background title banners above the product.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-subject',
      inputKind: 'photo-rgba8',
      outputKind: 'exclusion-mask',
      regionBound: { scope: 'exterior-only', maxChangedFraction: 0.25 },
      limits,
      source: 'function run(p, std) { return std.u8(p.width * p.height); }',
      proofDigest: '1'.repeat(64),
    });
    const verdictBinding = await buildMethodCapabilityBinding({
      capabilityId: 'hold-sheets-and-kits',
      name: 'Hold number sheets and hardware kits',
      sentence: 'Hold multi-piece mounting kits and number sheets.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits,
      source: 'function run(p, std) { return std.u8(2); }',
      proofDigest: '2'.repeat(64),
    });
    const capDef = {
      ...base.definition,
      artifact: { ...base.definition.artifact, capabilities: [maskBinding, verdictBinding] },
    };

    const w = 32;
    const h = 32;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    for (let y = 10; y < 24; y += 1) {
      for (let x = 10; x < 24; x += 1) {
        const p = (y * w + x) * 4;
        rgba[p] = 50; rgba[p + 1] = 55; rgba[p + 2] = 60;
      }
    }
    const mask = new Uint8Array(w * h);
    for (let y = 8; y < 14; y += 1) {
      for (let x = 10; x < 18; x += 1) mask[y * w + x] = 255;
    }
    const openCapabilitySandbox = vi.fn(async () => ({
      reduceSet: async () => ({ summary: new Uint8Array(0), elapsedMs: 1, usedBytes: 0, fuelRemaining: 100 }),
      executePhoto: async () => ({
        result: { kind: 'exclusion-mask' as const, mask, nonZeroPixels: 48, changedFraction: 48 / (w * h) },
        elapsedMs: 1,
        usedBytes: mask.byteLength,
        fuelRemaining: 100,
      }),
      close: async () => {},
    }));
    const onTurnOffStep = vi.fn();
    const project = makeProject(['kit-photo', 'sheet-photo', 'diagram-photo']);
    const rows: ProjectMethodResultRow[] = [
      row(0, 'kit-photo', {
        reason: 'Kit with several separate parts.',
        failure: {
          failures: ['capability-verdict:Hold number sheets and hardware kits'],
          failedCapability: {
            capabilityId: 'hold-sheets-and-kits',
            name: 'Hold number sheets and hardware kits',
            outputKind: 'verdict',
            code: 'capability-verdict',
            reasonCode: 2,
            reasonText: 'Kit with several separate parts.',
          },
        },
      }),
      row(1, 'sheet-photo', {
        reason: 'Sheet of labels or repeated items.',
        failure: {
          failures: ['capability-verdict:Hold number sheets and hardware kits'],
          failedCapability: {
            capabilityId: 'hold-sheets-and-kits',
            name: 'Hold number sheets and hardware kits',
            outputKind: 'verdict',
            code: 'capability-verdict',
            reasonCode: 3,
            reasonText: 'Sheet of labels or repeated items.',
          },
        },
      }),
      row(2, 'diagram-photo', {
        reason: COPY.cardMaskTouchedProduct,
        failure: {
          failures: ['capability-mask-touched-product'],
          failedCapability: {
            capabilityId: 'clear-top-heading',
            name: 'Clear top heading text',
            outputKind: 'exclusion-mask',
            code: 'capability-mask-touched-product',
          },
        },
      }),
    ];

    render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-cap-held"
        lookDefinition={capDef}
        onTurnOffStep={onTurnOffStep}
        openCapabilitySandbox={openCapabilitySandbox}
        project={project}
        readDraftSource={async (_proj, id) => ({
          identity: id,
          revision: '1',
          decoder: 'test-png',
          orientation: 1,
          profile: 'srgb',
          width: w,
          height: h,
          rgba,
          originalByteDigest: '0'.repeat(64),
        })}
        rows={rows}
        terminal
      />,
    );

    // Two distinct held-by-step groups with per-card reasons (never suppressed)
    expect(screen.getByText(COPY.heldByStepHeading('Hold number sheets and hardware kits', 2))).toBeTruthy();
    expect(screen.getByText(COPY.heldByStepHeading('Clear top heading text', 1))).toBeTruthy();
    expect(screen.getByText('Kit with several separate parts.')).toBeTruthy();
    expect(screen.getByText('Sheet of labels or repeated items.')).toBeTruthy();
    expect(screen.getByText(COPY.cardMaskTouchedProduct)).toBeTruthy();

    // Nothing runs in the sandbox until the person clicks Step Mask!
    expect(openCapabilitySandbox).not.toHaveBeenCalled();

    // Turn Off button on the verdict group invokes callback with capabilityId and step name
    const turnOffVerdict = screen.getByRole('button', { name: COPY.turnOffStepForLook('Hold number sheets and hardware kits') });
    expect(document.getElementById(turnOffVerdict.getAttribute('aria-describedby')!)?.textContent?.trim())
      .toBe(PROJECT_METHOD_TEACH_STEP_COPY.turnOffStepVersionEffect);
    fireEvent.click(turnOffVerdict);
    expect(onTurnOffStep).toHaveBeenCalledWith('hold-sheets-and-kits', 'Hold number sheets and hardware kits');

    // Held cards with a mask switch render the segmented control alone (a named radio group)
    // and never duplicate the active view label in a separate figcaption beside it.
    const diagramCard = document.querySelector('[data-project-method-result="diagram-photo"]') as HTMLElement;
    expect(diagramCard.querySelector('figcaption')).toBeNull();
    const maskToggle = within(diagramCard).getByRole('radiogroup', { name: COPY.viewLabel('Photo diagram-photo') });
    expect(within(diagramCard).getAllByText(COPY.cardMaskViewOriginal)).toHaveLength(1);
    expect(within(maskToggle).getByRole('radio', { name: COPY.cardMaskViewOriginal }).getAttribute('aria-checked')).toBe('true');

    // Click Step Mask on the mask-guard-held card -> computes on-demand and shows colour-matched coral+amber overlap legend
    fireEvent.click(within(maskToggle).getByRole('radio', { name: COPY.cardMaskViewStep }));
    await vi.waitFor(() => expect(document.querySelector('[data-project-method-mask-legend="diagram-photo"]')?.textContent).toBe(COPY.cardMaskOverlapLegend));
    const legendEl = document.querySelector('[data-project-method-mask-legend="diagram-photo"]') as HTMLElement;
    expect(legendEl.querySelector('[data-mask-swatch="step"]')?.getAttribute('style')).toContain('rgb(255, 90, 60)');
    expect(legendEl.querySelector('[data-mask-swatch="overlap"]')?.getAttribute('style')).toContain('rgb(255, 196, 0)');
    expect(openCapabilitySandbox).toHaveBeenCalledTimes(2);
    expect(diagramCard.querySelector('figcaption')).toBeNull();
    expect(within(diagramCard).getAllByText(COPY.cardMaskViewStep)).toHaveLength(1);
    expect(within(maskToggle).getByRole('radio', { name: COPY.cardMaskViewStep }).getAttribute('aria-checked')).toBe('true');

    // Verdict-held cards also expose Margin Mask toggle alone with accessible group name and no duplicate figcaption
    const kitCard = document.querySelector('[data-project-method-result="kit-photo"]') as HTMLElement;
    expect(kitCard.querySelector('figcaption')).toBeNull();
    const verdictToggle = within(kitCard).getByRole('radiogroup', { name: COPY.viewLabel('Photo kit-photo') });
    expect(within(verdictToggle).getByRole('radio', { name: COPY.cardMaskViewMargin })).toBeTruthy();
    expect(within(kitCard).getAllByText(COPY.cardMaskViewOriginal)).toHaveLength(1);
  });
});

describe('local delivery decisions', () => {
  const copy = GROUP_COPY;
  const head = (id: string) => ({ headTileDocumentId: `tile-${id}`, revisionAtAdd: null, versionCount: 0 });
  const a = row(0, 'a', { recordedHead: head('a') });
  const b = row(1, 'b', { recordedHead: head('b') });
  const c = row(2, 'c', { recordedHead: head('c') });
  const project = makeProject(['a', 'b', 'c']);
  const scope: ProjectMethodScope = { versionJson: '{}', proofJson: '{}', projectCreatedAt: project.createdAt, targets: [a, b, c].map(item => ({
    documentRefId: item.documentRefId, sourceJson: '{}', ...item.recordedHead!,
  })) };
  const props = { jobId: 'decision-job', project, decisionScope: scope, terminal: true, busy: false, connected: false };
  function DeliveryGroups(props: ProjectMethodNeedCheckGroupsProps & { decisionScope: ProjectMethodScope }) {
    const { decisionScope, ...groupProps } = props;
    const decisions = useProjectMethodGroupDecisions(props.project, props.jobId);
    const partition = splitNeedCheckDecisions(props.rows, decisions.read, {
      project: props.project, scope: decisionScope, terminal: props.terminal,
    });
    return <ProjectMethodNeedCheckGroups {...groupProps} delivery={{ ...decisions, scope: decisionScope, partition }} />;
  }
  const titleOrder = () => [...document.querySelectorAll('[data-project-method-result]')]
    .map(element => element.getAttribute('data-project-method-result'));
  const open = (kind: 'original' | 'omit', count: number) => fireEvent.click(screen.getByRole('button', { name: copy[kind](count) }));
  const confirm = async (kind: 'original' | 'omit', count: number) => {
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: copy[kind](count) })); });
  };

  afterEach(() => localStorage.clear());

  it('omits only the captured rows, keeps keyboard navigation in the queue and restores order after reload and undo', async () => {
    const view = render(<DeliveryGroups {...props} rows={[a, b]} />);
    open('omit', 2);
    view.rerender(<DeliveryGroups {...props} rows={[a, b, c]} />);
    await confirm('omit', 2);
    expect(titleOrder()).toEqual(['c']);
    // One photo left: the step row keeps only its check list, and J from there still moves into the queue.
    expect(screen.queryByRole('button', { name: REVIEW_COPY.nextCheck })).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: REVIEW_COPY.downloadAllCheckLists }), { key: 'j' });
    expect(document.activeElement?.getAttribute('data-project-method-result')).toBe('c');
    view.unmount();

    render(<DeliveryGroups {...props} rows={[a, b, c]} />);
    fireEvent.click(screen.getByText(copy.resolved(2)));
    expect(screen.getAllByText(copy.leftOut)).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: copy.undo }));
    expect(titleOrder()).toEqual(['a', 'b', 'c']);
    expect(screen.queryByText(copy.resolved(2))).toBeNull();
  });

  it('shows unedited originals and puts a replaced head back in the unresolved queue', async () => {
    const view = render(<DeliveryGroups {...props} rows={[a, b]} />);
    open('original', 2);
    expect(within(screen.getByRole('alertdialog')).getByText(copy.originalEffect(2))).toBeTruthy();
    await confirm('original', 2);
    expect(titleOrder()).toEqual([]);
    const changed = { ...project, documents: project.documents.map(ref => ref.id === 'b'
      ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'new-b' } } : ref) };
    view.rerender(<DeliveryGroups {...props} project={changed} rows={[a, b]} />);
    expect(titleOrder()).toEqual(['b']);
    expect(screen.getByText(copy.notCurrent(1))).toBeTruthy();
    expect(copy.notCurrent(1)).toBe('1 photo still needs you. These photos could not be checked against the Look.');
    expect(copy.notCurrent(2)).toBe('2 photos still need you. These photos could not be checked against the Look.');
    expect(screen.getByText(copy.resolved(1))).toBeTruthy();
  });

  it.each(['rerun', 'head replaced', 'group switched', 'membership swapped'] as const)('refuses a stale snapshot after %s', async change => {
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const view = render(<DeliveryGroups {...props} rows={[a, b]} />);
    open('omit', 2);
    const next = change === 'rerun' ? { ...props, jobId: 'new-job' } : change === 'head replaced'
      ? { ...props, project: { ...project, documents: project.documents.slice(1) } }
      : props;
    const rows = change === 'membership swapped' ? [a, c] : change === 'group switched'
      ? [a, { ...b, failure: { failures: ['source-enlargement-required'] } }]
      : [a, b];
    view.rerender(<DeliveryGroups {...next} rows={rows} />);
    await confirm('omit', 2);
    expect(screen.getByText(copy.stale)).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
  });

  it('leaves every row visible when the decision write fails', async () => {
    const storage = window.localStorage;
    vi.spyOn(window, 'localStorage', 'get').mockReturnValue({
      getItem: storage.getItem.bind(storage),
      clear: storage.clear.bind(storage),
      removeItem: storage.removeItem.bind(storage),
      key: storage.key.bind(storage),
      get length() { return storage.length; },
      setItem: () => { throw new Error('quota'); },
    });
    render(<DeliveryGroups {...props} rows={[a, b]} />);
    open('omit', 2);
    await confirm('omit', 2);
    expect(screen.getByText(copy.storage)).toBeTruthy();
    expect(titleOrder()).toEqual(['a', 'b']);
    expect(screen.queryByText(copy.resolved(2))).toBeNull();
  });

  it('does not offer delivery decisions for source-changed or running rows', () => {
    render(<DeliveryGroups {...props} rows={[{ ...a, state: 'stale' }, { ...b, state: 'running' }]} />);
    expect(screen.queryByRole('button', { name: copy.original(1) })).toBeNull();
    expect(screen.queryByRole('button', { name: copy.omit(1) })).toBeNull();
  });

  it('offers Apply Look Again on retryable groups even for 1-2 photos, after Free and before Use Originals / Leave Out', () => {
    const ids = ['u1', 'u2', 's1', 's2', 'q1', 'n1', 'c1', 'b1'];
    const retryProject = makeProject(ids);
    const full = PROJECT_METHOD_COPY.storageLimit(50 * 1024 ** 2);
    const retryRows: ProjectMethodResultRow[] = [
      row(0, 'u1', { failure: { failures: ['execution-time-limit'] }, recordedHead: head('u1') }),
      row(1, 'u2', { failure: { failures: ['source-unavailable'] }, recordedHead: head('u2') }),
      row(2, 's1', { reason: full, recordedHead: head('s1') }),
      row(3, 's2', { reason: full, recordedHead: head('s2') }),
      row(4, 'q1', { state: 'uncertain', reason: 'Interrupted', recordedHead: head('q1') }),
      row(5, 'n1', { state: 'pending', reason: null }),
      row(6, 'c1', { state: 'stale', reason: PROJECT_METHOD_COPY.staleSource }),
      row(7, 'b1', { failure: { failures: ['not-separated'], subjectRoute: 'busy-scene' }, recordedHead: head('b1') }),
    ];
    const retryScope: ProjectMethodScope = {
      versionJson: '{}',
      proofJson: '{}',
      projectCreatedAt: 1,
      targets: ids.map(id => ({ documentRefId: id, sourceJson: '{}', ...head(id) })),
    };
    const onRetryGroupSameLook = vi.fn();
    const { container } = render(
      <DeliveryGroups
        {...props}
        project={retryProject}
        rows={retryRows}
        decisionScope={retryScope}
        onRetryGroupSameLook={onRetryGroupSameLook}
        storageRelease={{ bytes: 50 * 1024 ** 2, runs: 1, pending: false, onFree: vi.fn() }}
      />,
    );

    const groupEl = (kind: string) => container.querySelector<HTMLElement>(`[data-project-method-check-group="${kind}"]`)!;

    // source-unreadable (2 photos): Apply Look Again comes ahead of Use Originals / Leave Out.
    const unreadable = groupEl('source-unreadable');
    const unreadableButtons = [...unreadable.querySelectorAll<HTMLButtonElement>('button[data-project-method-group-action], summary ~ div button')];
    const unreadableRetry = unreadable.querySelector<HTMLButtonElement>('[data-project-method-group-action="retry-same-look"]')!;
    expect(unreadableRetry.textContent).toBe(COPY.retryGroupSameLook(2));
    expect(unreadableButtons[0]).toBe(unreadableRetry);
    fireEvent.click(unreadableRetry);
    expect(onRetryGroupSameLook).toHaveBeenLastCalledWith(['u1', 'u2']);

    // storage-full (2 photos): Free comes first, then Apply Look Again right after it.
    const storage = groupEl('storage-full');
    const storageActions = [...storage.querySelectorAll<HTMLButtonElement>('[data-project-method-group-action]')];
    expect(storageActions.map(b => b.dataset.projectMethodGroupAction)).toEqual(['free-stopped-runs', 'retry-same-look']);
    expect(storageActions[1]!.textContent).toBe(COPY.retryGroupSameLook(2));
    fireEvent.click(storageActions[1]!);
    expect(onRetryGroupSameLook).toHaveBeenLastCalledWith(['s1', 's2']);

    // uncertain, not-processed, source-changed (1 photo each): singular "Apply Look Again".
    for (const [kind, expectedId] of [['uncertain', 'q1'], ['not-processed', 'n1'], ['source-changed', 'c1']] as const) {
      const btn = groupEl(kind).querySelector<HTMLButtonElement>('[data-project-method-group-action="retry-same-look"]')!;
      expect(btn.textContent).toBe(COPY.retryGroupSameLook(1));
      fireEvent.click(btn);
      expect(onRetryGroupSameLook).toHaveBeenLastCalledWith([expectedId]);
    }

    // busy-background is not a same-Look retryable group.
    expect(groupEl('busy-background').querySelector('[data-project-method-group-action="retry-same-look"]')).toBeNull();
  });

  it('leaves one changed photo to its card\'s own Apply Look Again and offers the group action from two', () => {
    const changedRows = (ids: readonly string[]) => ids.map((id, index) => row(index, id, { state: 'stale', reason: PROJECT_METHOD_COPY.staleSource }));
    const scopeFor = (ids: readonly string[]): ProjectMethodScope => ({
      versionJson: '{}', proofJson: '{}', projectCreatedAt: 1, targets: ids.map(id => ({ documentRefId: id, sourceJson: '{}', ...head(id) })),
    });
    const onRetryGroupSameLook = vi.fn();
    const onRetryChangedPhoto = vi.fn();
    const one = ['c1'];
    const { container, rerender } = render(<DeliveryGroups {...props} project={makeProject(one)} rows={changedRows(one)} decisionScope={scopeFor(one)}
      onRetryGroupSameLook={onRetryGroupSameLook} onRetryChangedPhoto={onRetryChangedPhoto} />);
    const changed = () => container.querySelector<HTMLElement>('[data-project-method-check-group="source-changed"]')!;
    expect(changed().querySelector('[data-project-method-group-action="retry-same-look"]')).toBeNull();
    expect(within(changed()).getAllByRole('button', { name: COPY.applyAgain })).toHaveLength(1);

    const two = ['c1', 'c2'];
    rerender(<DeliveryGroups {...props} project={makeProject(two)} rows={changedRows(two)} decisionScope={scopeFor(two)}
      onRetryGroupSameLook={onRetryGroupSameLook} onRetryChangedPhoto={onRetryChangedPhoto} />);
    const groupRetry = changed().querySelector<HTMLButtonElement>('[data-project-method-group-action="retry-same-look"]')!;
    expect(groupRetry.textContent).toBe(COPY.retryGroupSameLook(2));
    fireEvent.click(groupRetry);
    expect(onRetryGroupSameLook).toHaveBeenLastCalledWith(['c1', 'c2']);
  });

  it('withholds Apply Look Again when not terminal or when no handler is provided', () => {
    const retryRows: ProjectMethodResultRow[] = [
      row(0, 'a', { failure: { failures: ['execution-time-limit'] } }),
    ];
    const { rerender } = render(
      <ProjectMethodNeedCheckGroups busy={false} connected={false} jobId="job-1" onRetryGroupSameLook={vi.fn()} project={project} rows={retryRows} terminal={false} />,
    );
    expect(document.querySelector('[data-project-method-group-action="retry-same-look"]')).toBeNull();

    rerender(
      <ProjectMethodNeedCheckGroups busy={false} connected={false} jobId="job-1" project={project} rows={retryRows} terminal />,
    );
    expect(document.querySelector('[data-project-method-group-action="retry-same-look"]')).toBeNull();
  });
});
