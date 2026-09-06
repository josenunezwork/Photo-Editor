// @vitest-environment jsdom
import { createRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeActionIdV1, CreativeDraftBindingV1, CreativeSessionViewV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CreativeSessionExperience, type CreativeSessionExperienceProps } from './CreativeSessionExperience';
import { CREATIVE_PHASE_COPY, CREATIVE_PRESERVATION_COPY, CREATIVE_REFUSAL_COPY, CREATIVE_REGION_BLEND_CHECK_COPY, CREATIVE_WHOLE_PHOTO_CHECK_COPY, CREATIVE_SESSION_COPY as COPY } from './creativeSessionCopy';

afterEach(cleanup);

const binding: CreativeDraftBindingV1 = {
  candidateId: 'candidate-1', referenceCandidateId: 'reference-1', intentSequence: 1, regionAcceptanceId: 'region-1',
  source: { documentId: 'photo-1', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot-1' },
};
const actionIds: readonly CreativeActionIdV1[] = ['submit-initial', 'submit-correction', 'less', 'more', 'request-region', 'accept-region', 'remove-region', 'compare', 'cancel', 'stop', 'keep'];
function view(overrides: Partial<CreativeSessionViewV1> = {}): CreativeSessionViewV1 {
  return {
    phase: 'draft', displayedBinding: null, draftBinding: null, regionStatus: 'none', proofKind: null, preservationStatus: 'not-requested', refusal: null,
    actions: Object.fromEntries(actionIds.map((id) => [id, { enabled: true, reason: null }])) as CreativeSessionViewV1['actions'],
    ...overrides,
  };
}
function preview(overrides: Partial<CreativeSessionViewV1> = {}) {
  return view({ phase: 'preview-ready', displayedBinding: binding, draftBinding: binding, regionStatus: 'accepted', proofKind: 'preserve-complement', preservationStatus: 'proven', ...overrides });
}
function props(overrides: Partial<CreativeSessionExperienceProps> = {}): CreativeSessionExperienceProps {
  return { view: view(), draft: '', onDraftChange: vi.fn(), onIntent: vi.fn(), ...overrides };
}

describe('CreativeSessionExperience controlled presentation', () => {
  it('submits a whole-photo request without presenting region setup', () => {
    const input = props({ draft: 'Make this feel like a summer evening' });
    render(<CreativeSessionExperience {...input} />);
    expect(screen.queryByRole('button', { name: COPY.requestRegion })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.submitInitial }));
    expect(input.onIntent).toHaveBeenCalledWith({ type: 'submit-initial', text: input.draft });
    fireEvent.click(screen.getByRole('button', { name: COPY.submitInitial }));
    expect(input.onIntent).toHaveBeenCalledTimes(1);
  });

  it('keeps one textarea and focus while the host supplies a result and a correction draft', () => {
    const input = props({ draft: 'Warm evening' });
    const rendered = render(<CreativeSessionExperience {...input} />);
    const field = screen.getByRole('textbox'); field.focus();
    rendered.rerender(<CreativeSessionExperience {...input} view={preview()} draft="Less warmth here" />);
    expect(screen.getByRole('textbox')).toBe(field);
    expect(document.activeElement).toBe(field);
    expect((field as HTMLTextAreaElement).value).toBe('Less warmth here');
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    expect(input.onIntent).toHaveBeenCalledWith({ type: 'submit-correction', text: 'Less warmth here', binding });
  });

  it('captures the displayed binding only when a new draft starts', () => {
    const input = props({ view: preview({ draftBinding: null }), draft: '' });
    const rendered = render(<CreativeSessionExperience {...input} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Less' } });
    expect(input.onDraftChange).toHaveBeenLastCalledWith('Less', binding);
    const newer = { ...binding, candidateId: 'candidate-2', intentSequence: 2 };
    rendered.rerender(<CreativeSessionExperience {...input} view={preview({ displayedBinding: newer })} draft="Less" />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Less warmth' } });
    expect(input.onDraftChange).toHaveBeenLastCalledWith('Less warmth', binding);
  });

  it('refuses a stale draft even when the host leaves submit enabled and permits explicit clearing', () => {
    const input = props({ view: preview({ displayedBinding: { ...binding, source: { ...binding.source, generation: 2 } } }), draft: 'Less warmth here' });
    render(<CreativeSessionExperience {...input} />);
    expect(screen.getByText(COPY.staleDraft)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', metaKey: true });
    expect(input.onIntent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.clearDraft }));
    expect(input.onDraftChange).toHaveBeenCalledWith('', null);
  });

  it('does not submit on Enter alone or during IME composition', () => {
    const input = props({ draft: 'Warm evening' }); render(<CreativeSessionExperience {...input} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', ctrlKey: true, isComposing: true });
    expect(input.onIntent).not.toHaveBeenCalled();
  });

  it('requires a region acceptance gesture and does not accept on focus', () => {
    const input = props({ view: preview({ regionStatus: 'candidate', preservationStatus: 'not-requested' }) });
    render(<CreativeSessionExperience {...input} />);
    const button = screen.getByRole('button', { name: COPY.acceptRegion });
    button.focus(); fireEvent.mouseOver(button);
    expect(input.onIntent).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: COPY.less })).toBeNull();
    fireEvent.click(button);
    expect(input.onIntent).toHaveBeenCalledWith({ type: 'accept-region', binding });
  });

  it('submits less/more against the displayed binding and unlocks after a new candidate', () => {
    const input = props({ view: preview() }); const rendered = render(<CreativeSessionExperience {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.less }));
    fireEvent.click(screen.getByRole('button', { name: COPY.more }));
    expect(input.onIntent).toHaveBeenCalledTimes(1);
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'less', binding });
    const next = { ...binding, candidateId: 'candidate-2', intentSequence: 2 };
    rendered.rerender(<CreativeSessionExperience {...input} view={preview({ displayedBinding: next })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.more }));
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'more', binding: next });
  });

  it('allows a fresh marking gesture after a region review returns to the unchanged preview', () => {
    const initial = preview({ regionStatus: 'none', preservationStatus: 'not-requested' });
    const input = props({ view: initial }); const rendered = render(<CreativeSessionExperience {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.requestRegion }));
    rendered.rerender(<CreativeSessionExperience {...input} view={preview({ regionStatus: 'candidate', preservationStatus: 'not-requested' })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
    rendered.rerender(<CreativeSessionExperience {...input} view={initial} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.requestRegion }));
    expect(input.onIntent).toHaveBeenCalledTimes(3);
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'request-region', binding });
  });

  it.each(['pending', 'failed', 'unverifiable'] as const)('never offers Keep when preservation is %s', (status) => {
    const input = props({ view: preview({ preservationStatus: status }) }); render(<CreativeSessionExperience {...input} />);
    expect(screen.getByText(CREATIVE_PRESERVATION_COPY[status]!)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(input.onIntent).not.toHaveBeenCalled();
  });

  it('describes whole-photo evidence without claiming background preservation', () => {
    const input = props({ view: preview({ regionStatus: 'none', proofKind: 'whole-photo-exact' }) });
    const rendered = render(<CreativeSessionExperience {...input} />);
    expect(screen.getByText(CREATIVE_WHOLE_PHOTO_CHECK_COPY.proven!)).toBeTruthy();
    expect(screen.queryByText(CREATIVE_PRESERVATION_COPY.proven!)).toBeNull();
    expect(rendered.container.querySelector('[data-preservation]')).toBeNull();
    expect(rendered.container.querySelector('[data-creative-proof-kind="whole-photo-exact"][data-creative-proof-status="proven"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'keep', binding });
  });

  it('describes both region treatments without promising either side is preserved', () => {
    const input = props({ view: preview({ proofKind: 'two-region-composition' }) });
    const rendered = render(<CreativeSessionExperience {...input} />);
    expect(screen.getByText(CREATIVE_REGION_BLEND_CHECK_COPY.proven!)).toBeTruthy();
    expect(screen.getByText(COPY.regionAcceptedBoth)).toBeTruthy();
    expect(screen.queryByText(COPY.regionAccepted)).toBeNull();
    expect(screen.queryByText(CREATIVE_PRESERVATION_COPY.proven!)).toBeNull();
    expect(rendered.container.querySelector('[data-preservation]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'keep', binding });
  });

  it('makes no verification claim from status alone when proof kind is absent', () => {
    const rendered = render(<CreativeSessionExperience {...props({ view: preview({ proofKind: null }) })} />);
    expect(rendered.container.querySelector('[data-creative-proof-status]')).toBeNull();
    expect(screen.queryByText(CREATIVE_PRESERVATION_COPY.proven!)).toBeNull();
  });

  it.each(['whole-photo-exact', 'two-region-composition'] as const)('keeps failed %s checks distinct from preservation checks', (proofKind) => {
    const table = proofKind === 'whole-photo-exact' ? CREATIVE_WHOLE_PHOTO_CHECK_COPY : CREATIVE_REGION_BLEND_CHECK_COPY;
    const input = props({ view: preview({ proofKind, preservationStatus: 'failed' }) });
    render(<CreativeSessionExperience {...input} />);
    expect(screen.getByText(table.failed!)).toBeTruthy();
    expect(screen.queryByText(CREATIVE_PRESERVATION_COPY.failed!)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(input.onIntent).not.toHaveBeenCalled();
  });

  it('keeps only the displayed candidate, waits for acknowledgment and never claims success early', () => {
    const input = props({ view: preview() }); const rendered = render(<CreativeSessionExperience {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'keep', binding });
    expect(screen.queryByText(CREATIVE_PHASE_COPY.kept)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(input.onIntent).toHaveBeenCalledTimes(1);
    rendered.rerender(<CreativeSessionExperience {...input} view={preview({ phase: 'kept' })} />);
    expect(screen.getByText(CREATIVE_PHASE_COPY.kept)).toBeTruthy();
  });

  it('Escape cancels an audition but stops active work; comparison grants no Keep', () => {
    const input = props({ view: preview() }); const rendered = render(<CreativeSessionExperience {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.compare }));
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'compare', binding });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'cancel' });
    rendered.rerender(<CreativeSessionExperience {...input} view={preview({ phase: 'computing' })} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'stop' });
  });

  it('shows the host-confirmed comparison state and an explicit way back to the preview', () => {
    const input = props({ view: preview() });
    const rendered = render(<CreativeSessionExperience {...input} />);
    const compare = screen.getByRole('button', { name: COPY.compare });
    expect(compare.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(compare);
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'compare', binding });
    expect(compare.getAttribute('aria-pressed')).toBe('false');
    rendered.rerender(<CreativeSessionExperience {...input} comparing />);
    const returnButton = screen.getByRole('button', { name: COPY.returnToPreview });
    expect(returnButton).toBe(compare);
    expect(returnButton.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(returnButton);
    expect(input.onIntent).toHaveBeenLastCalledWith({ type: 'compare', binding });
    expect(input.onIntent).toHaveBeenCalledTimes(2);
    rendered.rerender(<CreativeSessionExperience {...input} comparing={false} />);
    expect(screen.getByRole('button', { name: COPY.compare }).getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps drafts visible during uncertain recovery and exposes host fallback without a modal', () => {
    const input = props({ view: preview({ phase: 'recovery-required' }), draft: 'Less warmth', fallback: <a href="#history">History</a> });
    render(<CreativeSessionExperience {...input} />);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(input.draft);
    expect(screen.getByText(CREATIVE_PHASE_COPY['recovery-required'])).toBeTruthy();
    expect(screen.getByRole('link')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(input.onIntent).not.toHaveBeenCalled();
  });

  it('explains the whole-session photo limit while preserving the draft and existing-route fallback', () => {
    const blocked = view({ refusal: 'photo-too-large' });
    const input = props({ view: { ...blocked, actions: { ...blocked.actions, 'submit-initial': { enabled: false, reason: 'photo-too-large' } } }, draft: 'Warm evening', fallback: <button type="button">Agent Run</button> });
    render(<CreativeSessionExperience {...input} />);
    expect(screen.getByRole('status').textContent).toBe(CREATIVE_REFUSAL_COPY['photo-too-large']);
    expect(screen.getAllByText(CREATIVE_REFUSAL_COPY['photo-too-large'])).toHaveLength(1);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(input.draft);
    expect(screen.getByRole('button', { name: 'Agent Run' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.submitInitial }));
    expect(input.onIntent).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: COPY.requestRegion })).toBeNull();
  });

  it('supports host focus handoff and clearing stale text without unmounting the input', () => {
    const ref = createRef<HTMLTextAreaElement>();
    function Harness() {
      const [draft, setDraft] = useState('Less warmth');
      const [draftBinding, setDraftBinding] = useState<CreativeDraftBindingV1 | null>(binding);
      return <CreativeSessionExperience view={preview({ draftBinding, displayedBinding: { ...binding, candidateId: 'next' } })} draft={draft} composerRef={ref}
        onDraftChange={(text, next) => { setDraft(text); setDraftBinding(next); }} onIntent={vi.fn()} />;
    }
    render(<Harness />);
    const field = ref.current;
    fireEvent.click(screen.getByRole('button', { name: COPY.clearDraft }));
    expect(ref.current).toBe(field);
    expect(field?.value).toBe('');
    ref.current?.focus(); expect(document.activeElement).toBe(field);
  });

  it('releases a refused async action even when the host keeps the same frame', async () => {
    let acknowledge: (result: boolean) => void = () => undefined;
    const response = new Promise<boolean>((resolve) => { acknowledge = resolve; });
    const input = props({ view: preview(), draft: 'Less warmth', onIntent: vi.fn(() => response) });
    render(<CreativeSessionExperience {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.submitCorrection }));
    fireEvent.click(screen.getByRole('button', { name: COPY.submitCorrection }));
    expect(input.onIntent).toHaveBeenCalledTimes(1);
    await act(async () => { acknowledge(false); await response; });
    fireEvent.click(screen.getByRole('button', { name: COPY.submitCorrection }));
    expect(input.onIntent).toHaveBeenCalledTimes(2);
  });

  it('does not let an old acknowledgment release a newer action', async () => {
    let finishFirst: () => void = () => undefined;
    const first = new Promise<void>((resolve) => { finishFirst = resolve; });
    const second = new Promise<void>(() => undefined);
    const dispatch = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const input = props({ view: preview(), onIntent: dispatch });
    const rendered = render(<CreativeSessionExperience {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.less }));
    rendered.rerender(<CreativeSessionExperience {...input} view={preview({ displayedBinding: { ...binding, candidateId: 'new', intentSequence: 2 } })} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.more }));
    await act(async () => { finishFirst(); await first; });
    fireEvent.click(screen.getByRole('button', { name: COPY.keep }));
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it('retains the composer while compact drawing exposes just region acceptance and cancellation', () => {
    const ref = createRef<HTMLTextAreaElement>();
    const input = props({ view: preview(), draft: 'Less warmth', compact: true, composerRef: ref });
    const rendered = render(<CreativeSessionExperience {...input} />);
    const field = ref.current;
    rendered.rerender(<CreativeSessionExperience {...input} view={preview({ regionStatus: 'candidate' })} />);
    expect(ref.current).toBe(field);
    expect(ref.current?.value).toBe(input.draft);
    expect(screen.queryByRole('textbox')).toBeNull();
    const accept = screen.getByRole('button', { name: COPY.acceptRegion });
    expect(accept.closest('[data-creative-session-actions]')).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.cancel })).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
    rendered.rerender(<CreativeSessionExperience {...input} />);
    expect(screen.getByRole('textbox')).toBe(field);
    expect(screen.getByRole('button', { name: COPY.keep }).closest('[data-creative-session-scroll-body]')).toBeNull();
    ref.current?.focus(); expect(document.activeElement).toBe(field);
  });

  it('restores compact controls after a cancelled ring promise without a changed view', async () => {
    let cancelRing: () => void = () => undefined;
    const ring = new Promise<void>((resolve) => { cancelRing = resolve; });
    const input = props({ view: preview({ regionStatus: 'none' }), compact: true, onIntent: vi.fn(() => ring) });
    render(<CreativeSessionExperience {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.requestRegion }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: COPY.cancel })).toBeTruthy();
    await act(async () => { cancelRing(); await ring; });
    expect(screen.getByRole('textbox')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.requestRegion }));
    expect(input.onIntent).toHaveBeenCalledTimes(2);
  });
});
