// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { AskComposer } from './AskComposer';
import { ASK_COMPOSER_COPY } from './askComposerCopy';
import { ASK_COPY } from './askCopy';
import { AskAreaComposerTools } from './area/AskAreaComposerBar';
import { ASK_AREA_COPY } from './area/askAreaCopy';
import { TooltipProvider } from '@/ui/primitives';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

afterEach(cleanup);

it('anchors conversation content at the bottom only after a request and preserves the composer', () => {
  const props: AskExperienceProps = {
    view: creativeAssignmentViewFixtureV1({ brief: null }), draft: { text: '', context: null },
    onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(), presentation: 'column',
    activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(),
  };
  const mounted = render(<AskExperience {...props} />);
  const field = screen.getByRole('textbox');
  const scroll = document.querySelector('[data-ask-conversation-scroll]')!;
  expect(scroll.className).toContain('min-h-0');
  expect(scroll.firstElementChild?.className).toBe('contents');
  mounted.rerender(<AskExperience {...props} messages={[{ id: 'request-1', role: 'user', text: 'warmer' }]} />);
  expect(scroll.firstElementChild?.className).toBe('mt-auto min-w-0 shrink-0');
  expect(screen.getByRole('textbox')).toBe(field);
  mounted.rerender(<AskExperience {...props} />);
  expect(scroll.firstElementChild?.className).toBe('contents');
  expect(screen.getByRole('textbox')).toBe(field);
});

it('rests as one fixed line of words with no key caps, and three labelled tools before Send', () => {
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') }));
  onTestFinished(() => { act(() => useEditorStore.setState({ document: null })); });
  render(<TooltipProvider><AskComposer text="" continuation={false} requestHistory={['warmer', 'brighter']} requestSessionId="session" submitLabel={ASK_COPY.submit}
    canSubmit disabledReason={null} onChange={vi.fn()} onSubmit={vi.fn()} onClear={vi.fn()} composing={false} onCompositionChange={vi.fn()}
    documentId="doc-1" onIdeas={vi.fn()} areaTools={<AskAreaComposerTools />} /></TooltipProvider>);
  const field = screen.getByRole('textbox') as HTMLTextAreaElement;
  // On Move a click on the photo marks, so the line says so; another tool's click does not.
  expect(field.placeholder).toBe('Describe a change, or click the photo');
  act(() => useEditorStore.setState({ activeTool: 'brush' }));
  expect(field.placeholder).toBe(ASK_COMPOSER_COPY.placeholder);
  act(() => useEditorStore.setState({ activeTool: 'move' }));
  const surface = document.querySelector('[data-ask-composer-surface]')!;
  expect(surface.querySelectorAll('kbd')).toHaveLength(0);
  // Nothing drawn over the box: the placeholder is the only resting line.
  expect(field.parentElement!.children).toHaveLength(1);
  const row = document.querySelector('[data-ask-composer-tools]')!;
  const names = [...row.querySelectorAll('button')].map(button => (button.textContent ?? '').trim());
  expect(names.slice(0, 2)).toEqual([ASK_COMPOSER_COPY.ideas, ASK_COMPOSER_COPY.addImage]);
  expect(names).toContain(ASK_AREA_COPY.brushToolShort);
  // Every tool before Send says its name in words.
  const send = screen.getByRole('button', { name: ASK_COPY.submit });
  for (const button of row.querySelectorAll('button')) if (button !== send) expect((button.textContent ?? '').trim().length, button.outerHTML).toBeGreaterThan(0);
  expect(row.lastElementChild?.contains(send) || row.querySelectorAll('button')[row.querySelectorAll('button').length - 1] === send).toBe(true);
});
