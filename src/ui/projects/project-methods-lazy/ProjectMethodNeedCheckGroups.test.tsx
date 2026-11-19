// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { ProjectMethodNeedCheckGroups } from './ProjectMethodNeedCheckGroups';
import { BUTTON, PRIMARY } from './projectMethodsStyles';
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

describe('ProjectMethodNeedCheckGroups', () => {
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
    expect(firstCard.getByText(COPY.original)).toBeTruthy();
    expect(firstCard.getByRole('img', { name: 'Photo with-thumb' }).getAttribute('src')).toBe(THUMB);

    const secondCard = within(screen.getByRole('heading', { name: 'Photo without-thumb' }).closest('li')!);
    expect(secondCard.getByText(COPY.original)).toBeTruthy();
    expect(secondCard.queryByRole('img')).toBeNull();
    expect(secondCard.getByText(COPY.samplePreviewUnavailable)).toBeTruthy();
  });

  it('shows the result draft labelled Draft when a candidate preview exists', async () => {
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
    expect(card.getByText(COPY.resultDraft)).toBeTruthy();
    expect(card.queryByText(COPY.original)).toBeNull();
    expect(readCandidate).toHaveBeenCalledExactlyOnceWith('job-draft', 0);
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

    // 3-photo enlarge group: both Try Again and Select are shown as plain buttons and pass exact group IDs.
    const enlargeGroup = within(groupEls[0]!);
    expect(enlargeGroup.getByText(COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['would-enlarge'].title, 3))).toBeTruthy();
    const tryAgainButton = enlargeGroup.getByRole('button', { name: COPY.tryGroupAgain(3) });
    const selectEnlargeButton = enlargeGroup.getByRole('button', { name: COPY.selectGroupInProject(3) });
    expect(tryAgainButton.className).toBe(BUTTON);
    expect(selectEnlargeButton.className).toBe(BUTTON);
    fireEvent.click(tryAgainButton);
    expect(onTryGroupAgain).toHaveBeenCalledExactlyOnceWith(['s1', 's2', 's3']);
    fireEvent.click(selectEnlargeButton);
    expect(onSelectInProject).toHaveBeenCalledWith(['s1', 's2', 's3']);

    // 3-photo busy-scene group: settings cannot fix a busy scene, so only Select in Project is shown.
    const busyGroup = within(groupEls[1]!);
    expect(busyGroup.queryByRole('button', { name: COPY.tryGroupAgain(3) })).toBeNull();
    fireEvent.click(busyGroup.getByRole('button', { name: COPY.selectGroupInProject(3) }));
    expect(onSelectInProject).toHaveBeenCalledWith(['b1', 'b2', 'b3']);

    // 2-photo cropped group: retryable reason with < 3 photos explains plainly and offers Select in Project (ordered nearest-miss first: c2 then c1).
    const croppedGroup = within(groupEls[2]!);
    expect(croppedGroup.queryByRole('button', { name: COPY.tryGroupAgain(2) })).toBeNull();
    expect(croppedGroup.getByText(COPY.tryGroupTooFew)).toBeTruthy();
    fireEvent.click(croppedGroup.getByRole('button', { name: COPY.selectGroupInProject(2) }));
    expect(onSelectInProject).toHaveBeenCalledWith(['c2', 'c1']);

    // Per-card Open in Editor remains intact.
    fireEvent.click(croppedGroup.getAllByRole('button', { name: COPY.openInEditor })[0]!);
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
    expect(logoGroup.getByRole('button', { name: COPY.selectGroupInProject(2) })).toBeTruthy();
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

  it('offers Leave Out the Text in These N on margin-text, Find Larger Originals… on would-enlarge, and Keep at Their Own Size only when eligible', () => {
    const project = makeProject(['m1', 'm2', 'tiny1', 'tiny2', 'mb1', 'mb2']);
    const rows: ProjectMethodResultRow[] = [
      row(0, 'm1', { failure: { failures: ['margin-text'] } }),
      row(1, 'm2', { failure: { failures: ['margin-text'] } }),
      row(2, 'tiny1', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 }, keepSizeEligible: false } }),
      row(3, 'tiny2', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 320, height: 320 }, keepSizeEligible: false } }),
      row(4, 'mb1', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 1000, height: 1000 }, keepSizeEligible: true } }),
      row(5, 'mb2', { failure: { failures: ['source-enlargement-required'], sourceSize: { width: 1000, height: 1000 }, keepSizeEligible: true } }),
    ];
    const onLeaveOutMarginText = vi.fn();
    const onFindLargerOriginals = vi.fn();
    const onKeepOwnSize = vi.fn();

    const { container, rerender } = render(
      <ProjectMethodNeedCheckGroups
        busy={false}
        connected={false}
        jobId="job-actions"
        onFindLargerOriginals={onFindLargerOriginals}
        onKeepOwnSize={onKeepOwnSize}
        onLeaveOutMarginText={onLeaveOutMarginText}
        project={project}
        rows={rows}
        terminal
      />,
    );

    const marginGroup = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="margin-text"]')!);
    const leaveOutBtn = marginGroup.getByRole('button', { name: COPY.leaveOutMarginText(2) });
    expect(leaveOutBtn.className).toBe(PRIMARY);
    fireEvent.click(leaveOutBtn);
    expect(onLeaveOutMarginText).toHaveBeenCalledExactlyOnceWith([0, 1]);

    const smallGroup = within(container.querySelector<HTMLDetailsElement>('[data-project-method-check-group="would-enlarge"]')!);
    const findLargerBtn = smallGroup.getByRole('button', { name: COPY.findLargerOriginals });
    expect(findLargerBtn.className).toBe(PRIMARY);
    fireEvent.click(findLargerBtn);
    expect(onFindLargerOriginals).toHaveBeenCalledTimes(1);

    const keepOwnBtn = smallGroup.getByRole('button', { name: COPY.keepOwnSize(2) });
    expect(keepOwnBtn.className).toBe(BUTTON);
    fireEvent.click(keepOwnBtn);
    expect(onKeepOwnSize).toHaveBeenCalledExactlyOnceWith([4, 5]);

    // When NO photo in would-enlarge is eligible for keep-size (e.g. 25 320x320 lockers), Keep at Their Own Size is hidden.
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
    expect(tinyOnly.queryByRole('button', { name: /Keep at .*Own Size/i })).toBeNull();
  });
});
