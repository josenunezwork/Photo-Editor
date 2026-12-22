// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import {
  ASK_REFUSAL_CAUSE_COPY as CAUSE, PRODUCT_DRAFT_COPY as PRODUCT, SUBJECT_BACKGROUND_REFUSAL_COPY as SUBJECT,
} from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import { AskExperience, preloadAskOpenSurfaces, type AskExperienceProps } from './AskExperience';
import { getAskAreaRawState, resetAskAreaState } from './area/askAreaState';
import { ASK_COPY, ASK_LAYER_FROM_AREA_REFUSAL_COPY, ASK_PHOTO_TOO_LARGE, ASK_REFUSAL_COPY, askSourceRefusalCopy } from './askCopy';
import {
  ASK_LAYER_FROM_AREA_STEPS, ASK_PRODUCT_REFUSAL_STEPS, ASK_REFUSAL_CAUSE_STEPS, ASK_REFUSAL_STEPS, ASK_SUBJECT_REFUSAL_STEPS,
  askRefusalStep,
} from './askRefusalSteps';

beforeAll(() => preloadAskOpenSurfaces());
beforeEach(() => { act(() => { resetAskAreaState(); }); useEditorStore.setState({ document: createBlankDocument(9, 5, 'Photo') }); });
afterEach(() => { cleanup(); useEditorStore.setState({ document: null }); });

const TABLES = [
  ['request', ASK_REFUSAL_COPY, ASK_REFUSAL_STEPS],
  ['subject', SUBJECT, ASK_SUBJECT_REFUSAL_STEPS],
  ['cause', CAUSE, ASK_REFUSAL_CAUSE_STEPS],
  ['layer from area', ASK_LAYER_FROM_AREA_REFUSAL_COPY, ASK_LAYER_FROM_AREA_STEPS],
] as const;

describe('every refusal code has a sentence and a decided step', () => {
  it.each(TABLES)('%s codes', (_name, copy, steps) => {
    expect(Object.keys(steps).sort()).toEqual(Object.keys(copy).sort());
    for (const [code, step] of Object.entries(steps)) {
      const sentence = (copy as Record<string, string>)[code];
      expect(sentence, code).toMatch(/^[A-Z].{12,}/u);
      expect(askRefusalStep(sentence), code).toBe(step);
    }
  });

  it.each([
    ['no-subject', 'I couldn’t find the subject in this photo. Mark it with Brush, then ask again.', 'brush'],
    ['more-than-one-product', 'I found more than one product. Click the one you want on the photo.', null],
    ['too-large', 'This photo is too large for me to find its subject. Mark it with Brush, then ask again.', 'brush'],
    ['layered', 'I couldn’t find the subject through this photo’s layers. Mark it with Brush, then ask again.', 'brush'],
    ['faded-product', 'Every part of this product is see-through, so I can’t tell it from its background. Raise its opacity in Layers, then ask again.', null],
    ['translucent', 'There is nothing visible in this photo to work on. Show a layer in Layers, then ask again.', null],
    ['unsupported', 'I couldn’t read this photo to find its subject. Mark it with Brush, then ask again.', 'brush'],
    ['unavailable', 'Finding the subject failed on this device. Try again.', 'try-again'],
    ['needs-draft', 'Show a draft before choosing a subject or background region.', null],
    ['stale-source', 'The photo changed while I was finding its subject. Try again.', 'try-again'],
  ] as const)('subject %s', (code, sentence, step) => {
    expect(SUBJECT[code]).toBe(sentence);
    expect(ASK_SUBJECT_REFUSAL_STEPS[code]).toBe(step);
  });

  it.each([
    [CAUSE['no-product'], 'I couldn’t find the product in this photo. Try a photo with a plainer background.', null],
    [CAUSE['product-too-large'], 'This photo is too large for me to find the product. Make it smaller with Image Size, then ask again.', 'image-size'],
    [CAUSE['busy-background'], 'The background isn’t plain enough for this. Ask for a white background first.', 'white-background'],
    [CAUSE['marked-area'], 'This works on the whole photo, not on a marked area. Clear the area, then ask again.', 'clear-area'],
    [CAUSE['needs-connection'], MODEL_START_COPY.message, 'try-again'],
    [PRODUCT.layered, 'I can only do this on one photo layer without a mask. Use Flatten Image and Continue From This Photo, then ask again.', 'flatten-image'],
    [askSourceRefusalCopy({ reason: 'capacity' }), ASK_PHOTO_TOO_LARGE, 'image-size'],
    [ASK_REFUSAL_COPY['mask-hides-photo'], ASK_REFUSAL_COPY['mask-hides-photo'], 'apply-layer-mask'],
  ])('%s', (sentence, words, step) => {
    expect(sentence).toBe(words);
    expect(askRefusalStep(sentence)).toBe(step);
  });

  it('never says or suggests that something is sent', () => {
    for (const copy of [SUBJECT, CAUSE, PRODUCT]) for (const sentence of Object.values(copy)) expect(sentence).not.toMatch(/\b(?:sent|send|upload|engine)\b/iu);
    expect(Object.keys(ASK_PRODUCT_REFUSAL_STEPS).every(code => code in PRODUCT)).toBe(true);
  });
});

const words = 'make the background white';
function input(over: Partial<AskExperienceProps>): AskExperienceProps {
  return { view: creativeAssignmentViewFixtureV1({ refusal: 'unsupported', reply: null }), messages: [{ id: 'one', role: 'user', text: words }],
    draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(), presentation: 'column',
    activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(), ...over };
}

describe('the refusal’s one button', () => {
  it('names a missing subject and arms Brush, without sending the words', () => {
    const lasso = { id: 'tool:lasso', title: 'Lasso', group: 'Tools', enabled: true, run: vi.fn() };
    const props = input({ subjectBackgroundFailure: SUBJECT['no-subject'], editorCommands: [lasso], getEditorCommands: () => [lasso] });
    render(<AskExperience {...props} />);
    expect(screen.getAllByText(SUBJECT['no-subject']).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Lasso' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.brushAreaOnPhoto }));
    expect(getAskAreaRawState()).toMatchObject({ toolMode: 'brush', pendingRequest: null });
    expect(props.onDraftChange).toHaveBeenCalledWith(expect.objectContaining({ text: words }));
    expect(props.onInput).not.toHaveBeenCalled();
  });

  it('says a busy background and puts the white-background words in the box', () => {
    const props = input({ refusalCauseLine: CAUSE['busy-background'], messages: [{ id: 'one', role: 'user', text: 'center the product' }] });
    render(<AskExperience {...props} />);
    expect(screen.getAllByText(CAUSE['busy-background']).length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-ask-refusal-step]')).toHaveLength(1);
    fireEvent.click(document.querySelector('[data-ask-refusal-step="white-background"]')!);
    expect(props.onDraftChange).toHaveBeenCalledWith(expect.objectContaining({ text: 'make the background pure white' }));
    expect(props.onInput).not.toHaveBeenCalled();
  });

  it('keeps the cause beside an earlier draft', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    render(<AskExperience {...input({ view: { ...checked, reply: null, refusal: 'unsupported' }, subjectBackgroundFailure: SUBJECT['no-subject'],
      messages: [{ id: 'one', role: 'user', text: words, replyDrafted: false }] })} />);
    expect(document.querySelector('[data-ask-reply]')?.textContent).toBe(`${ASK_COPY.previousDraftStillReady} ${SUBJECT['no-subject']}`);
  });

  it.each(['connected', 'offered'] as const)('a known cause changes nothing about the engine offer (%s)', kind => {
    const read = (refusalCauseLine: string | null) => {
      const onOpenEngine = vi.fn(), onConnectEngine = vi.fn(), onAutoOpenEngine = vi.fn();
      const mounted = render(<AskExperience {...input({ refusalCauseLine, onAutoOpenEngine,
        messages: [{ id: 'one', role: 'user', text: 'center the product' }],
        ...(kind === 'connected' ? { onOpenEngine } : { onConnectEngine }) })} />);
      const offer = [...document.querySelectorAll('[data-ask-help="engine"]')].map(node => node.textContent);
      const calls = [onOpenEngine, onConnectEngine, onAutoOpenEngine].map(fn => fn.mock.calls);
      const names = screen.getAllByRole('button').map(button => button.textContent).filter(name => /engine/iu.test(name ?? ''));
      mounted.unmount();
      return { offer, calls, names };
    };
    expect(read(CAUSE['busy-background'])).toEqual(read(null));
  });
});
