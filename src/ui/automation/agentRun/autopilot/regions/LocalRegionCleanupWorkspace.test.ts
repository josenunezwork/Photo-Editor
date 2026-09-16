// @vitest-environment jsdom
import { createElement, useEffect, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AcceptedLocalSegmentationMask } from '@/lib/automation/spatial/localSegmentation';
import type { LocalSpatialReviewMaterialization } from '@/lib/automation/spatial/localSpatialReview';
import type { LibraryProject } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  CanvasActionsProvider,
  type CanvasActions,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';

import {
  LocalRegionCleanupWorkspace,
  localCleanupContainedImageFrame,
  localRegionCleanupPreviewFailure,
  RegionalBlurTreatmentOption,
  regionalBlurSourceLimitNotice,
  localRegionCleanupCoveragePercent,
  localRegionExecutionGateMode,
  reviewedLocalGoalSuggestionHandoff,
} from './LocalRegionCleanupWorkspace';

const seams = vi.hoisted(() => ({
  accepted: null as AcceptedLocalSegmentationMask | null,
  materialization: null as LocalSpatialReviewMaterialization | null,
}));

vi.mock('@/lib/automation/spatial/localSpatialReview', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/spatial/localSpatialReview')>();
  return {
    ...actual,
    assertLocalSpatialReviewSourceCurrent: vi.fn(async () => undefined),
    materializeLocalSpatialReviewSource: vi.fn(async () => seams.materialization),
  };
});

vi.mock('./LocalSegmentationMaskPanel', () => ({
  LocalSegmentationMaskPanel: ({
    onAccepted,
  }: {
    onAccepted: (accepted: AcceptedLocalSegmentationMask) => void;
  }) => createElement(
    'button',
    {
      onClick: () => {
        if (seams.accepted) onAccepted(seams.accepted);
      },
      type: 'button',
    },
    'Accept Reviewed Background Candidate',
  ),
}));

function ActionsRegistrar({
  actions,
  children,
}: {
  actions: CanvasActions;
  children?: ReactNode;
}): ReactNode {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return children ?? null;
}

afterEach(() => {
  cleanup();
  seams.accepted = null;
  seams.materialization = null;
  useEditorStore.setState({ document: null });
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('LocalRegionCleanupWorkspace safety model', () => {
  it('never turns a rejected advertised Web Lock into an unlocked local retry', () => {
    expect(localRegionExecutionGateMode({ available: true, mode: 'web-locks' })).toBe('exclusive');
    expect(localRegionExecutionGateMode({ available: false, reason: 'web-locks-missing' })).toBe('local-only');
    expect(localRegionExecutionGateMode({ available: false, reason: 'web-locks-rejected' })).toBe('blocked');
  });

  it('maps authoring to contained source pixels and excludes letterbox space', () => {
    expect(localCleanupContainedImageFrame(400, 300, 1600, 900)).toEqual({ left: 0, top: 37.5, width: 400, height: 225 });
    expect(localCleanupContainedImageFrame(0, 300, 1600, 900)).toBeNull();
  });

  it('calculates union coverage instead of double-counting overlapping regions', () => {
    expect(localRegionCleanupCoveragePercent([
      { id: 'one', leftBp: 0, topBp: 0, rightBp: 5000, bottomBp: 5000 },
      { id: 'two', leftBp: 2500, topBp: 0, rightBp: 7500, bottomBp: 5000 },
    ])).toBe(37.5);
  });

  it('copies only an explicitly reviewed local goal into the optional suggestion handoff', () => {
    expect(reviewedLocalGoalSuggestionHandoff(' Remove the wire. ')).toEqual({ goal: ' Remove the wire. ', canSeedOptionalSuggestion: false });
    expect(reviewedLocalGoalSuggestionHandoff(null)).toBeNull();
  });

  it('names the fixed Regional Blur source limit instead of blaming the device', () => {
    expect(regionalBlurSourceLimitNotice(4032, 3024)).toBeNull();
    expect(regionalBlurSourceLimitNotice(4096, 3072)).toBeNull();
    expect(regionalBlurSourceLimitNotice(0, 0)).toBeNull();
    const refused = regionalBlurSourceLimitNotice(4608, 3456);
    expect(refused).toContain('12,582,912');
    expect(refused).toContain('Content-Aware Fill');
    expect(refused).not.toContain('This device');
  });

  it('preserves an accepted Background mask when the fixed source fence refuses blur', () => {
    const sourceLimitMessage = regionalBlurSourceLimitNotice(4608, 3456);
    expect(sourceLimitMessage).not.toBeNull();
    expect(
      localRegionCleanupPreviewFailure(
        new Error(sourceLimitMessage ?? 'missing source-limit message'),
        true,
      ),
    ).toEqual({
      clearAcceptedSegmentationMask: false,
      message: sourceLimitMessage,
      restoreAcceptedSegmentationMask: true,
    });

    expect(
      localRegionCleanupPreviewFailure(new Error('mask-store failure'), true),
    ).toMatchObject({
      clearAcceptedSegmentationMask: true,
      restoreAcceptedSegmentationMask: false,
    });
  });

  it('renders the over-limit notice in the Regional Blur grid cell and describes its radio', () => {
    render(createElement(RegionalBlurTreatmentOption, {
      advisoryTreatment: null,
      busy: false,
      checked: false,
      onChange: () => undefined,
      sourceHeight: 3456,
      sourceWidth: 4608,
    }));
    const radio = screen.getByRole('radio', {
      name: 'Regional Blur — cosmetic only, not redaction',
    });
    const notice = screen.getByText(/Regional Blur is limited to Sources of 12,582,912 pixels/);
    expect(notice.id).toBe('regional-blur-source-limit');
    expect(radio.getAttribute('aria-describedby')).toBe(
      'regional-blur-warning regional-blur-source-limit',
    );

    cleanup();
    render(createElement(RegionalBlurTreatmentOption, {
      advisoryTreatment: null,
      busy: false,
      checked: false,
      onChange: () => undefined,
      sourceHeight: 3024,
      sourceWidth: 4032,
    }));
    expect(screen.queryByText(/Regional Blur is limited to Sources/)).toBeNull();
    expect(
      screen.getByRole('radio', {
        name: 'Regional Blur — cosmetic only, not redaction',
      }).getAttribute('aria-describedby'),
    ).toBe('regional-blur-warning');
  });

  it('refuses an oversized Background blur before invalidation or transient preparation', async () => {
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:source'),
      revokeObjectURL: vi.fn(),
    });
    const target = {
      id: 'photo-1',
      title: 'Oversized portrait',
      width: 4608,
      height: 3456,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: 'tile-1' },
    };
    const file = new File(['source'], 'portrait.png', { type: 'image/png' });
    seams.materialization = {
      documentRefId: target.id,
      file,
      source: {
        kind: 'snapshot-content-v1',
        tileDocumentId: 'tile-1',
        sha256: 'a'.repeat(64),
      },
    };
    seams.accepted = {
      descriptor: {
        candidate: 'background',
        invertStoredSubject: true,
      },
    } as unknown as AcceptedLocalSegmentationMask;
    const withTransientImageDocument = vi.fn();
    const actions = { withTransientImageDocument } as unknown as CanvasActions;
    const project: LibraryProject = {
      id: 'project-1',
      name: 'Project',
      createdAt: 1,
      updatedAt: 10,
      documents: [target],
    };
    render(createElement(
      CanvasActionsProvider,
      null,
      createElement(
        ActionsRegistrar,
        { actions },
        createElement(LocalRegionCleanupWorkspace, {
          onPauseCancelled: () => undefined,
          onPauseSettled: () => undefined,
          project,
          selectedDocumentRefIds: [target.id],
        }),
      ),
    ));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Load Source Locally' }));
    const image = await screen.findByAltText('Exact local source preview');
    Object.defineProperty(image, 'naturalWidth', {
      configurable: true,
      value: 4608,
    });
    Object.defineProperty(image, 'naturalHeight', {
      configurable: true,
      value: 3456,
    });
    fireEvent.load(image);

    const regionalBlurRadio = screen.getByLabelText(
      'Regional Blur — cosmetic only, not redaction',
    );
    expect(document.getElementById('regional-blur-source-limit')).not.toBeNull();
    expect(regionalBlurRadio.getAttribute('aria-describedby')).toBe(
      'regional-blur-warning regional-blur-source-limit',
    );

    await user.click(regionalBlurRadio);
    await user.click(await screen.findByRole('button', {
      name: 'Accept Reviewed Background Candidate',
    }));
    expect(screen.getByLabelText('Accepted Local Segmentation Mask')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Preview Local Result' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Regional Blur is limited to Sources of 12,582,912 pixels.',
    );
    expect(screen.getByLabelText('Accepted Local Segmentation Mask')).not.toBeNull();
    expect(withTransientImageDocument).not.toHaveBeenCalled();
  });

  it('restores an accepted Background mask when the Source crosses the limit at the transient fence', async () => {
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:source'),
      revokeObjectURL: vi.fn(),
    });
    const target = {
      id: 'photo-1',
      title: 'Portrait',
      width: 3,
      height: 1,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: 'tile-1' },
    };
    const file = new File(['source'], 'portrait.png', { type: 'image/png' });
    seams.materialization = {
      documentRefId: target.id,
      file,
      source: {
        kind: 'snapshot-content-v1',
        tileDocumentId: 'tile-1',
        sha256: 'a'.repeat(64),
      },
    };
    seams.accepted = {
      descriptor: {
        candidate: 'background',
        invertStoredSubject: true,
      },
    } as unknown as AcceptedLocalSegmentationMask;
    let sourceImage: HTMLElement | null = null;
    const snapshotComposite = vi.fn();
    const regionalGaussianBlurApprovedMask = vi.fn();
    const withTransientImageDocument = vi.fn(async (
      _file: File,
      callback: (lease: {
        documentId: string;
        assertActive: () => void;
      }) => Promise<unknown>,
    ) => {
      if (!sourceImage) throw new Error('missing test Source image');
      Object.defineProperty(sourceImage, 'naturalWidth', {
        configurable: true,
        value: 4608,
      });
      Object.defineProperty(sourceImage, 'naturalHeight', {
        configurable: true,
        value: 3456,
      });
      const document = createBlankDocument(4608, 3456, 'white');
      document.id = 'transient-document';
      useEditorStore.setState({ document });
      return callback({
        assertActive: () => undefined,
        documentId: document.id,
      });
    });
    const actions = {
      regionalGaussianBlurApprovedMask,
      snapshotComposite,
      withTransientImageDocument,
    } as unknown as CanvasActions;
    const project: LibraryProject = {
      id: 'project-1',
      name: 'Project',
      createdAt: 1,
      updatedAt: 10,
      documents: [target],
    };
    render(createElement(
      CanvasActionsProvider,
      null,
      createElement(
        ActionsRegistrar,
        { actions },
        createElement(LocalRegionCleanupWorkspace, {
          onPauseCancelled: () => undefined,
          onPauseSettled: () => undefined,
          project,
          selectedDocumentRefIds: [target.id],
        }),
      ),
    ));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Load Source Locally' }));
    sourceImage = await screen.findByAltText('Exact local source preview');
    Object.defineProperty(sourceImage, 'naturalWidth', {
      configurable: true,
      value: 3,
    });
    Object.defineProperty(sourceImage, 'naturalHeight', {
      configurable: true,
      value: 1,
    });
    fireEvent.load(sourceImage);

    await user.click(screen.getByLabelText('Regional Blur — cosmetic only, not redaction'));
    await user.click(await screen.findByRole('button', {
      name: 'Accept Reviewed Background Candidate',
    }));
    await user.click(screen.getByRole('button', { name: 'Preview Local Result' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Regional Blur is limited to Sources of 12,582,912 pixels.',
    );
    expect(screen.getByLabelText('Accepted Local Segmentation Mask')).not.toBeNull();
    expect((screen.getByRole('button', {
      name: 'Preview Local Result',
    }) as HTMLButtonElement).disabled).toBe(false);
    expect(withTransientImageDocument).toHaveBeenCalledTimes(1);
    expect(snapshotComposite).not.toHaveBeenCalled();
    expect(regionalGaussianBlurApprovedMask).not.toHaveBeenCalled();
  });
});
