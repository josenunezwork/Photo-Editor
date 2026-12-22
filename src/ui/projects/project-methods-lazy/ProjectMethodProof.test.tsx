// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { METHOD_CHECK_COPY } from '@/lib/automation/generalImage/methodModelCopy';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { prepareMethodComparison, ProjectMethodComparison } from './ProjectMethodComparison';
import { ProjectMethodSampleCard } from './ProjectMethodProof';
import type { ProjectSampleTrial } from './projectMethodFlow';
import { PROJECT_METHODS_COPY as COPY, projectMethodReasonText, projectMethodSampleCheckText } from './projectMethodsCopy';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT } from './projectMethodInspectorCopy';
import { GHOST_TOGGLE, TINTED } from './projectMethodsStyles';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function passedSample() {
  const { trials } = await sampleTestProof(await sampleTestVersion());
  const trial = trials[0]!;
  if (trial.result.status !== 'checks-passed') throw new Error('Missing candidate');
  return { trial, result: trial.result };
}

function renderSample(trial: ProjectSampleTrial, targetSize?: { width: number; height: number }, verdict?: 'accepted' | 'rejected') {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  render(<ul><ProjectMethodSampleCard accepted={verdict === 'accepted'} busy={false} onAccept={vi.fn()} onReject={vi.fn()} onReplace={vi.fn()}
    photo={undefined} rejected={verdict === 'rejected'} targetSize={targetSize} trial={trial} /></ul>);
}

it('fits the whole large original and the whole result in the same sized frames and crops only at 100%', async () => {
  const { trial, result } = await passedSample();
  const source = { ...result.candidate.source, width: 5760, height: 3840, rgba: new Uint8Array(5760 * 3840 * 4) };
  const preview = { width: 1200, height: 1200, rgba: new Uint8Array(1200 * 1200 * 4) };
  renderSample({ refId: 'Shoe', witness: trial.sample, trial: { ...trial,
    result: { ...result, candidate: { ...result.candidate, source, preview, width: 1200, height: 1200 } } }, reason: null });

  const canvas = (side: string, zoom = '') => screen.getByRole<HTMLCanvasElement>('img', { name: `Shoe ${side}${zoom}` });
  const expectWholePhoto = () => {
    const before = canvas(COPY.before), after = canvas(COPY.after);
    expect(screen.getByRole('radio', { name: COPY.whole }).getAttribute('aria-checked')).toBe('true');
    expect([before.width, before.height]).toEqual([512, 341]);
    expect([after.width, after.height]).toEqual([512, 512]);
    expect(before.parentElement?.className).toBe(after.parentElement?.className);
    for (const image of [before, after]) {
      // Both fill the same square frame along their longer side, at their own aspect.
      expect(image.parentElement?.classList.contains('aspect-square')).toBe(true);
      expect(image.style.width).toBe('100%');
    }
  };

  expectWholePhoto();
  fireEvent.click(screen.getByRole('radio', { name: COPY.draftDetail }));
  for (const side of [COPY.before, COPY.after]) {
    const image = canvas(side, ` ${COPY.actual}`);
    expect([image.width, image.height]).toEqual([240, 240]);
    expect([image.style.width, image.style.height]).toEqual(['240px', '240px']);
  }
  fireEvent.click(screen.getByRole('radio', { name: COPY.whole }));
  expectWholePhoto();
});

it('opens a passing sample at native scale from Inspect, exposing an off-centre corner marker without accepting', async () => {
  const { trial, result } = await passedSample();
  const width = 64, height = 48;
  const rgba = new Uint8Array(width * height * 4).fill(255);
  rgba.set([19, 231, 77, 255], ((height - 1) * width + width - 1) * 4);
  const candidate = { ...result.candidate, width, height, preview: { width, height, rgba } };
  const put = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ putImageData: put } as unknown as CanvasRenderingContext2D);
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const onAccept = vi.fn();
  render(<ul><ProjectMethodSampleCard accepted={false} busy={false} onAccept={onAccept} onReject={vi.fn()} photo={undefined} rejected={false}
    trial={{ refId: 'Shoe', witness: trial.sample, trial: { ...trial, result: { ...result, candidate } }, reason: null }} /></ul>);
  const opener = screen.getByRole('button', { name: INSPECT.inspect });
  fireEvent.click(opener);
  const after = screen.getByRole<HTMLCanvasElement>('img', { name: INSPECT.after });
  expect([after.style.width, after.style.height]).toEqual([`${width}px`, `${height}px`]);
  const painted = put.mock.calls.at(-1)![0] as { data: Uint8ClampedArray; width: number; height: number };
  expect([painted.width, painted.height]).toEqual([width, height]);
  expect(Array.from(painted.data.slice(((height - 1) * width + width - 1) * 4, ((height - 1) * width + width) * 4))).toEqual([19, 231, 77, 255]);
  expect(screen.getByRole('radio', { name: INSPECT.actual }).getAttribute('aria-checked')).toBe('true');
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onAccept).not.toHaveBeenCalled();
});

it('centres review details on the transformed subject in the smaller draft grid', async () => {
  const { result } = await passedSample();
  const rgba = new Uint8Array(640 * 640 * 4);
  rgba[(160 * 640 + 480) * 4] = 241;
  const candidate = { ...result.candidate, width: 1200, height: 1200, preview: { width: 640, height: 640, rgba },
    transform: { ...result.candidate.transform, scale: 1, translateX: 860, translateY: 260 },
    deferredRaster: { margin: 0.1, requiresSubject: true, maxMainPieces: 1 } };
  const comparison = prepareMethodComparison(candidate, 160, { x: 30, y: 30, width: 20, height: 20 });
  const after = comparison.detail?.after;
  expect(after?.rgba[(120 * 240 + 120) * 4]).toBe(241);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  render(<ProjectMethodComparison title="Shoe" comparison={comparison} />);
  fireEvent.click(screen.getByRole('radio', { name: COPY.draftDetail }));
  expect(screen.getByRole('img', { name: `Shoe ${COPY.after} ${COPY.draftDetail}` })).toBeTruthy();
}, 10_000);

it('collapses passed checks to a single disclosure and shows actionable feedback for the failures alone', async () => {
  const { trial, result } = await passedSample();
  const check = result.receipt.checks[0]!;
  const checkLabel = METHOD_CHECK_COPY[check.metric];
  renderSample({ refId: 'Photo', witness: trial.sample, trial, reason: null });
  const summary = screen.getByText(COPY.checksPassed(result.receipt.checks.length));
  expect(summary.parentElement).toHaveProperty('open', false);
  expect(screen.queryByRole('listitem', { name: COPY.checkPassed(checkLabel) })).toBeNull();
  fireEvent.click(summary);
  expect(summary.parentElement).toHaveProperty('open', true);
  expect(screen.getByText(COPY.checkPassed(checkLabel))).toBeTruthy();

  cleanup();
  renderSample({ refId: 'Photo', witness: trial.sample, trial: { ...trial,
    result: { status: 'needs-check', draft: result.candidate, receipt: { ...result.receipt,
      checks: [{ ...check, status: 'fail' }, ...result.receipt.checks.slice(1)] } } }, reason: null });
  expect(screen.queryByText(COPY.checksPassed(result.receipt.checks.length))).toBeNull();
  expect(screen.queryByText(COPY.checkPassed(checkLabel))).toBeNull();
  expect(screen.getByText(projectMethodSampleCheckText(check.metric, checkLabel, 'fail'))).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.accept })).toBeNull();
  expect(screen.getByRole('button', { name: COPY.replace })).toBeTruthy();
});

it('names the original size when one result edge is larger and explains padding or refusal', async () => {
  const { trial, result } = await passedSample();
  const { width, height } = trial.sample;
  const targetSize = { width: width + 1, height: height - 1 };
  const notice = COPY.largerThanOriginal(width, height);
  renderSample({ refId: 'Photo', witness: trial.sample, trial, reason: null }, targetSize);
  expect(screen.getByText(`${notice} ${COPY.largerCanvasPadding}`)).toBeTruthy();

  cleanup();
  const failures = ['source-enlargement-required'];
  const reason = projectMethodReasonText(failures);
  renderSample({ refId: 'Photo', witness: trial.sample, trial: { ...trial,
    result: { status: 'needs-check', receipt: { ...result.receipt, checks: [], failures } } }, reason }, targetSize);
  expect(screen.getByText(notice)).toBeTruthy();
  expect(screen.getByText(reason)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.accept })).toBeNull();
});

it('says when a sample result is much smaller than its original and stays quiet for minor trims', async () => {
  const { trial } = await passedSample();
  renderSample({ refId: 'Mailbox', witness: { ...trial.sample, width: 1000, height: 1000 }, trial, reason: null }, { width: 320, height: 320 });
  expect(screen.getByText(COPY.smallerThanOriginal(1000, 1000, 320, 320))).toBeTruthy();
  expect(COPY.smallerThanOriginal(1000, 1000, 320, 320)).toBe('Smaller than the original (1000 × 1000 → 320 × 320)');

  cleanup();
  renderSample({ refId: 'Locker', witness: { ...trial.sample, width: 420, height: 420 }, trial, reason: null }, { width: 320, height: 320 });
  expect(screen.queryByText(/Smaller than the original/)).toBeNull();
});

it('shows enlargement, kept-original-size, and logo marks capped at two per card with extras behind details', async () => {
  const { trial, result } = await passedSample();
  renderSample({ refId: 'Plain', witness: trial.sample, trial, reason: null });
  expect(screen.queryByText(/Product enlarged|Kept at its own size|Logo/)).toBeNull();

  cleanup();
  renderSample({
    refId: 'Enlarged',
    witness: trial.sample,
    trial: {
      ...trial,
      result: {
        ...result,
        receipt: {
          ...result.receipt,
          derived: { ...result.receipt.derived!, enlargement: 1.2, markAction: 'kept' },
        },
      },
    },
    reason: null,
  });
  expect(screen.getByText(`${COPY.logoKept} · ${COPY.productEnlarged('1.2×')}`)).toBeTruthy();

  cleanup();
  renderSample({
    refId: 'KeepSize',
    witness: trial.sample,
    trial: {
      ...trial,
      result: {
        ...result,
        receipt: {
          ...result.receipt,
          derived: { ...result.receipt.derived!, enlargement: 1, marginAdjusted: true, effectiveMargin: 0.3, markAction: 'removed' },
        },
      },
    },
    reason: null,
  });
  expect(screen.getByText(`${COPY.logoRemoved} · ${COPY.keptOriginalSize}`)).toBeTruthy();

  cleanup();
  renderSample({
    refId: 'ThreeMarks',
    witness: trial.sample,
    trial: {
      ...trial,
      result: {
        ...result,
        receipt: {
          ...result.receipt,
          derived: { ...result.receipt.derived!, enlargement: 1.2, marginAdjusted: true, effectiveMargin: 0.3, markAction: 'replaced' },
        },
      },
    },
    reason: null,
  });
  const noteLine = document.querySelector('[data-project-method-card-notes="true"]');
  expect(noteLine?.textContent).toBe(`${COPY.logoReplaced} · ${COPY.productEnlarged('1.2×')}`);
  const details = document.querySelector('[data-project-method-card-details="true"]') as HTMLDetailsElement | null;
  expect(details).not.toBeNull();
  expect(details?.open).toBe(false);
  expect(details?.textContent).toContain(COPY.keptOriginalSize);

  cleanup();
  renderSample({
    refId: 'SmallProject',
    witness: trial.sample,
    trial: {
      ...trial,
      result: {
        ...result,
        receipt: {
          ...result.receipt,
          derived: { ...result.receipt.derived!, enlargement: 1, marginAdjusted: false, markAction: 'not-checked', markNotCheckedReason: 'too-few-photos' },
        },
      },
    },
    reason: null,
  });
  expect(screen.getByText(COPY.logoNotChecked)).toBeTruthy();
  expect(document.querySelector('[data-project-method-card-details="true"]')?.textContent).toContain(COPY.logoNotCheckedDetail);

  cleanup();
  renderSample({
    refId: 'MissingLogo',
    witness: trial.sample,
    trial: {
      ...trial,
      result: {
        status: 'needs-check',
        receipt: { ...result.receipt, checks: [], failures: ['mark-not-found'] },
      },
    },
    reason: projectMethodReasonText(['mark-not-found']),
  });
  expect(screen.getByText(COPY.logoNotFound)).toBeTruthy();

  // Ready card under replace with too-few-photos + enlargement keeps visible marks capped at 2 and carries the detail.
  cleanup();
  renderSample({
    refId: 'ReplaceSmallSet',
    witness: trial.sample,
    trial: {
      ...trial,
      result: {
        ...result,
        receipt: {
          ...result.receipt,
          markNotCheckedReason: 'too-few-photos',
          derived: { ...result.receipt.derived!, enlargement: 1.2, marginAdjusted: false, markAction: 'replaced', markNotCheckedReason: 'too-few-photos' },
        },
      },
    },
    reason: null,
  });
  expect(document.querySelector('[data-project-method-card-notes="true"]')?.textContent).toBe(`${COPY.logoReplaced} · ${COPY.logoNotChecked}`);
  const replaceDetails = document.querySelector('[data-project-method-card-details="true"]');
  expect(replaceDetails?.textContent).toContain(COPY.productEnlarged('1.2×'));
  expect(replaceDetails?.textContent).toContain(COPY.logoNotCheckedDetail);

  // Refused logo-uncertain card with too-few-photos carries both the reason and the not-checked detail.
  cleanup();
  renderSample({
    refId: 'UncertainLogo',
    witness: trial.sample,
    trial: {
      ...trial,
      result: {
        status: 'needs-check',
        receipt: { ...result.receipt, checks: [], failures: ['logo-uncertain'], markNotCheckedReason: 'too-few-photos' },
      },
    },
    reason: projectMethodReasonText(['logo-uncertain']),
  });
  expect(screen.getByText('Couldn’t tell whether this photo has a logo.')).toBeTruthy();
  expect(document.querySelector('[data-project-method-card-notes="true"]')?.textContent).toBe(COPY.logoNotChecked);
  expect(document.querySelector('[data-project-method-card-details="true"]')?.textContent).toContain(COPY.logoNotCheckedDetail);
});

it('shows acted capability marks on passing samples and supports Original | Step Mask toggle on held samples', async () => {
  const { trial, result } = await passedSample();
  renderSample({
    refId: 'CleanedLocker',
    witness: trial.sample,
    trial: {
      ...trial,
      result: {
        ...result,
        receipt: {
          ...result.receipt,
          appliedCapabilities: [
            { capabilityId: 'clear-top-heading', name: 'Clear top heading text', outputKind: 'exclusion-mask', acted: true },
            { capabilityId: 'hold-kits', name: 'Hold kits', outputKind: 'verdict', acted: true },
          ],
        },
      },
    },
    reason: null,
  });
  expect(document.querySelector('[data-project-method-card-notes="true"]')?.textContent).toBe(COPY.cardCleanedByStep('Clear top heading text'));
  expect(document.querySelector('[data-project-method-card-details="true"]')?.textContent).toContain(COPY.cardStepPassed('Hold kits'));

  cleanup();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  const loadMask = vi.fn(async () => ({
    pixels: { width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4).fill(200) },
    maskedPixels: 12,
    overlapPixels: 4,
    hasProductOverlap: true,
  }));
  render(
    <ul>
      <ProjectMethodSampleCard
        accepted={false}
        busy={false}
        maskInspector={{ toggleLabel: COPY.cardMaskViewStep, includeProductOverlap: true, loadMask }}
        onAccept={vi.fn()}
        onReject={vi.fn()}
        onReplace={vi.fn()}
        photo={undefined}
        rejected={false}
        trial={{
          refId: 'HeldDiagram',
          witness: trial.sample,
          trial: {
            ...trial,
            result: {
              status: 'needs-check',
              receipt: { ...result.receipt, checks: [], failures: ['capability-mask-touched-product'] },
            },
          },
          reason: COPY.cardCapabilityHeldByStep('Clear top heading text', COPY.cardMaskTouchedProduct),
        }}
      />
    </ul>,
  );
  expect(document.querySelector('[data-project-method-sample-reason="true"]')?.textContent).toBe(
    COPY.cardCapabilityHeldByStep('Clear top heading text', COPY.cardMaskTouchedProduct),
  );
  expect(loadMask).not.toHaveBeenCalled();
  expect(screen.getByRole('group', { name: COPY.viewLabel('HeldDiagram') })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.cardMaskViewStep }));
  await vi.waitFor(() => expect(document.querySelector('[data-project-method-mask-legend="HeldDiagram"]')?.textContent).toBe(COPY.cardMaskOverlapLegend));
  const proofLegend = document.querySelector('[data-project-method-mask-legend="HeldDiagram"]') as HTMLElement;
  expect(proofLegend.querySelector('[data-mask-swatch="step"]')?.getAttribute('style')).toContain('rgb(255, 90, 60)');
  expect(proofLegend.querySelector('[data-mask-swatch="overlap"]')?.getAttribute('style')).toContain('rgb(255, 196, 0)');
  expect(document.querySelector('[data-project-method-mask-frame="HeldDiagram"] figcaption')).toBeNull();
  expect(screen.getAllByText(COPY.cardMaskViewStep)).toHaveLength(1);
  expect(loadMask).toHaveBeenCalledTimes(1);
});

it('preserves the mark-overlap reason when rendering a one-click Remove Logo and Try Again fix', async () => {
  const { trial, result } = await passedSample();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  const retry = vi.fn();
  const reason = projectMethodReasonText(['mark-overlap']);
  render(
    <ul>
      <ProjectMethodSampleCard
        accepted={false}
        busy={false}
        fix={{ label: COPY.fixSampleRemoveLogo, retry }}
        onAccept={vi.fn()}
        onReject={vi.fn()}
        onReplace={vi.fn()}
        photo={undefined}
        rejected={false}
        trial={{
          refId: 'OverlapLocker',
          witness: trial.sample,
          trial: {
            ...trial,
            result: { status: 'needs-check', receipt: { ...result.receipt, checks: [], failures: ['mark-overlap'] } },
          },
          reason,
        }}
      />
    </ul>,
  );
  expect(document.querySelector('[data-project-method-sample-reason="true"]')?.textContent).toBe(reason);
  expect(screen.queryByText(COPY.sampleWouldEnlarge)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.fixSampleRemoveLogo }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: COPY.replace })).toBeTruthy();
});

it('gives a passed sample a tinted Accept and a ghost Reject, never a second filled primary', async () => {
  const { trial } = await passedSample();
  renderSample({ refId: 'Shoe', witness: trial.sample, trial, reason: null });
  const accept = screen.getByRole('button', { name: COPY.accept });
  expect(accept.className).toContain(TINTED);
  expect(accept.classList.contains('bg-action')).toBe(false);
  expect(screen.getByRole('button', { name: COPY.reject }).className).toBe(GHOST_TOGGLE);
});

it('rings an accepted sample and checks its button, and leaves waiting and rejected samples plain', async () => {
  const { trial } = await passedSample();
  const card = () => document.querySelector<HTMLElement>('[data-project-method-sample]')!;
  renderSample({ refId: 'Shoe', witness: trial.sample, trial, reason: null });
  expect(card().className).not.toContain('ring-accent');
  cleanup();
  renderSample({ refId: 'Shoe', witness: trial.sample, trial, reason: null }, undefined, 'accepted');
  expect(card().className).toContain('ring-accent');
  expect(screen.getByRole('button', { name: COPY.accepted }).querySelector('svg')).not.toBeNull();
  cleanup();
  renderSample({ refId: 'Shoe', witness: trial.sample, trial, reason: null }, undefined, 'rejected');
  expect(card().className).not.toContain('ring-accent');
});
