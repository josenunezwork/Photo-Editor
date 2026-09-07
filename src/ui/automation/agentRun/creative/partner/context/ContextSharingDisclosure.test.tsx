// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativePartnerSharingScopeV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { ContextSharingDisclosure } from './ContextSharingDisclosure';
import { CONTEXT_COPY as COPY } from './contextCopy';

afterEach(cleanup);

describe('context sharing inspection', () => {
  it('does not turn saved context into reviewed sharing', () => {
    const review = vi.fn();
    render(<ContextSharingDisclosure scope={null} onReview={review} />);
    expect(screen.getByText(COPY.notShared)).not.toBeNull();
    expect(review).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.reviewSharing }));
    expect(review).toHaveBeenCalledOnce();
  });

  it('shows the exact recipient and selected text without claiming broad image coverage', () => {
    const scope: CreativePartnerSharingScopeV1 = { version: 'creative-partner-sharing-scope-v1', agreementId: 'agreement', assignmentId: 'assignment',
      sessionId: 'session', provider: 'openai', model: 'selected-model', sources: [], referenceDigests: ['reference-digest'], allowDerived: false,
      selectedText: ['Keep the blue dress.', 'Avoid orange light.'], context: null, operations: ['temperature'], maxImageBytes: 1024, maxImageEdge: 256 };
    const { rerender } = render(<ContextSharingDisclosure scope={scope} referenceLabels={{ 'reference-digest': 'Inspected example' }} />);
    expect(screen.getByText(COPY.recipient(scope.provider, scope.model))).not.toBeNull();
    for (const text of scope.selectedText) expect(screen.getByText(text)).not.toBeNull();
    expect(screen.getByText('Inspected example')).not.toBeNull();
    expect(screen.getByText(COPY.noDerived)).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<ContextSharingDisclosure scope={{ ...scope, allowDerived: true }} />);
    expect(screen.getByText(COPY.derived)).not.toBeNull();
  });
});
