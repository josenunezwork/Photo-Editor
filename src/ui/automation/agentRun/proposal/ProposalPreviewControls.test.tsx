// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ProposalPreviewControls } from './ProposalPreviewControls';
import {
  AGENT_PROPOSAL_PREVIEW_APPROVAL_COPY,
  AGENT_PROPOSAL_PREVIEW_NO_AUTHORITY_COPY,
} from '@/ui/automation/agentRun/workspace/copy';

afterEach(cleanup);

function renderControls(
  overrides: Partial<Parameters<typeof ProposalPreviewControls>[0]> = {},
) {
  return render(
    <ProposalPreviewControls
      busy={false}
      compareOptionsRef={() => undefined}
      image={null}
      notice={null}
      onCompareOptions={() => undefined}
      onPreview={() => undefined}
      {...overrides}
    />,
  );
}

describe('ProposalPreviewControls preview dimensions', () => {
  // At the Agent Run column's 380px minimum, JSX whitespace between the
  // width, the ×, the height, and the unit let a wrap land INSIDE the value —
  // "476 ×" on one line, "152 px." on the next. The dimensions are one value
  // and must break as one token.
  it('keeps the width × height px value unbreakable', () => {
    renderControls({ image: { dataUrl: 'data:image/png;base64,UFJFVklFVw==', width: 476, height: 152 } });
    const caption = screen.getByText(/Uncommitted preview:/);
    const pair = Array.from(caption.querySelectorAll('span')).find(
      (span) => (span.textContent ?? '').trim() === '476 × 152 px',
    );
    expect(pair, 'the value+unit pair lives in its own span').toBeTruthy();
    expect((pair as HTMLSpanElement).className.split(' ')).toContain('whitespace-nowrap');
    // The sentence around it still reads as one line of prose.
    expect((caption.textContent ?? '').replace(/\s+/g, ' ')).toContain(
      `Uncommitted preview: 476 × 152 px. ${AGENT_PROPOSAL_PREVIEW_APPROVAL_COPY}`,
    );
  });

  it('renders no dimension caption without an image', () => {
    renderControls();
    expect(screen.queryByText(/Uncommitted preview:/)).toBeNull();
    // The reassurance copy and both local actions are still present.
    expect(screen.getByRole('button', { name: 'Preview' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Compare Options' })).toBeTruthy();
  });
});

describe('ProposalPreviewControls provider seat invariance', () => {
  // CR1 changes how a KEYLESS proposal is shown. The provider seat is the
  // byte-identical control arm: its Preview button, its disposable-branch
  // sentence, its thumbnail, and its busy status all stay exactly as they were.
  it('keeps the disposable-branch affordance and sentence on the provider route', () => {
    renderControls();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Compare Options' })).toBeTruthy();
    expect(screen.getByText(AGENT_PROPOSAL_PREVIEW_NO_AUTHORITY_COPY)).toBeTruthy();
  });

  it('announces its own busy state while a branch renders', () => {
    renderControls({ busy: true });
    expect(screen.getByRole('status').textContent).toBe('Rendering local preview…');
    expect(screen.getByRole('button', { name: 'Preview' }).hasAttribute('disabled')).toBe(true);
  });
});

describe('ProposalPreviewControls local canvas route', () => {
  // On the keyless seat the exact proposal is already on the live canvas, so
  // no branch runs. The Preview button, the thumbnail, and the sentence
  // describing a branch would all be saying something false.
  it('removes the branch affordance, its sentence, and its thumbnail', () => {
    renderControls({
      localCanvasRoute: true,
      image: { dataUrl: 'data:image/png;base64,UFJFVklFVw==', width: 476, height: 152 },
    });

    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(screen.queryByText(AGENT_PROPOSAL_PREVIEW_NO_AUTHORITY_COPY)).toBeNull();
    expect(screen.queryByText(/Uncommitted preview:/)).toBeNull();
  });

  it('keeps Compare Options until CR3 gives it readback of a derived document', () => {
    renderControls({ localCanvasRoute: true });
    expect(screen.getByRole('button', { name: 'Compare Options' })).toBeTruthy();
  });
});

describe('ProposalPreviewControls fixed comparison availability', () => {
  it('keeps exact Preview without an unavailable comparison on a provider route', () => {
    renderControls({ comparisonAvailable: false });
    expect(screen.getByRole('button', { name: 'Preview' })).toBeTruthy();
    expect(screen.getByText(AGENT_PROPOSAL_PREVIEW_NO_AUTHORITY_COPY)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Compare Options' })).toBeNull();
  });

  it('omits the empty fallback section when the canvas already shows the exact proposal', () => {
    renderControls({ localCanvasRoute: true, comparisonAvailable: false });
    expect(screen.queryByRole('region', { name: 'Local proposal preview' })).toBeNull();
  });

  it('retains a real preview notice even when no comparison is available', () => {
    renderControls({ localCanvasRoute: true, comparisonAvailable: false, notice: 'preview-notice' });
    expect(screen.getByRole('status').textContent).toBe('preview-notice');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
