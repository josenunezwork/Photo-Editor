// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { CREATIVE_ASSIGNMENT_LIMITS_V1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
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

it('shows the engine pill and collapses the area tools to icon-only while keeping accessible names', () => {
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') }));
  onTestFinished(() => { act(() => useEditorStore.setState({ document: null })); });
  const base = {
    text: 'Replace the sky', continuation: false, requestHistory: [] as string[], requestSessionId: 'session',
    submitLabel: ASK_COPY.submitEngine, canSubmit: true, disabledReason: null, onChange: vi.fn(), onSubmit: vi.fn(),
    onClear: vi.fn(), composing: false, onCompositionChange: vi.fn(), documentId: 'doc-1', onIdeas: vi.fn(),
    areaTools: <AskAreaComposerTools />,
  };
  const view = render(<TooltipProvider><AskComposer {...base} /></TooltipProvider>);
  const row = document.querySelector('[data-ask-composer-tools]')!;
  expect(row.className.split(' ')).toContain('group/tools');
  const send = screen.getByTestId('drive-ask-send');
  expect(send.getAttribute('data-ask-send-face')).toBe('engine');
  expect(send.textContent).toBe(ASK_COPY.submitEngine);
  expect(row.className.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'max-w-full', 'w-full', 'flex-nowrap']));
  expect(row.className.split(' ')).not.toContain('flex-wrap');
  const brush = screen.getByRole('button', { name: ASK_AREA_COPY.brushToolLabel });
  const ideas = row.querySelector<HTMLElement>('[data-ask-composer-ideas]')!;
  const addImage = row.querySelector<HTMLElement>('[data-ask-attach-reference]')!;
  for (const button of [ideas, addImage]) {
    expect(button.textContent?.trim().length).toBeGreaterThan(0); // the name stays in the DOM
    expect(button.className.split(' ')).toEqual(expect.arrayContaining([
      'group-has-[[data-ask-send-face=engine]]/tools:w-7',
      'group-has-[[data-ask-send-face=engine]]/tools:justify-center',
      'group-has-[[data-ask-send-face=engine]]/tools:gap-0',
      'group-has-[[data-ask-send-face=engine]]/tools:px-0',
      'shrink-0',
    ]));
    expect(button.querySelector('span')?.className.split(' ')).toContain('group-has-[[data-ask-send-face=engine]]/tools:sr-only');
  }
  for (const button of [brush]) {
    expect(button.className.split(' ')).toEqual(expect.arrayContaining([
      'group-has-[[data-ask-send-face=engine]]/tools:w-7',
      'group-has-[[data-ask-send-face=engine]]/tools:justify-center',
      'group-has-[[data-ask-send-face=engine]]/tools:gap-0',
      'group-has-[[data-ask-send-face=engine]]/tools:px-0',
    ]));
    expect(button.querySelector('span')?.className.split(' ')).toContain('group-has-[[data-ask-send-face=engine]]/tools:sr-only');
  }
  // While Stop replaces Send, the engine face leaves the row so the tool labels return.
  view.rerender(<TooltipProvider><AskComposer {...base} onStop={vi.fn()} /></TooltipProvider>);
  expect(screen.getByTestId('drive-ask-stop').getAttribute('data-ask-send-face')).toBe('stop');
  expect(row.querySelector('[data-ask-send-face="engine"]')).toBeNull();
});

it('drops the tool labels to icons while the character count shows, keeping each tool’s accessible name', () => {
  act(() => useEditorStore.setState({ document: createBlankDocument(9, 5, 'Sample') }));
  onTestFinished(() => { act(() => useEditorStore.setState({ document: null })); });
  const C = 'group-has-[[data-ask-composer-count]]/tools:';
  render(<TooltipProvider><AskComposer text={'a'.repeat(CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters - 150)} continuation={false} requestHistory={[]} requestSessionId="session"
    submitLabel={ASK_COPY.submit} canSubmit disabledReason={null} onChange={vi.fn()} onSubmit={vi.fn()} onClear={vi.fn()} composing={false}
    onCompositionChange={vi.fn()} documentId="doc-1" onIdeas={vi.fn()} areaTools={<AskAreaComposerTools />} /></TooltipProvider>);
  const row = document.querySelector('[data-ask-composer-tools]')!;
  expect(row.querySelector('[data-ask-composer-count="true"]')).not.toBeNull();
  const ideas = row.querySelector<HTMLElement>('[data-ask-composer-ideas]')!;
  const addImage = row.querySelector<HTMLElement>('[data-ask-attach-reference]')!;
  const brush = screen.getByRole('button', { name: ASK_AREA_COPY.brushToolLabel });
  for (const button of [ideas, addImage, brush]) {
    expect(button.className.split(' ')).toEqual(expect.arrayContaining([`${C}w-7`, `${C}justify-center`, `${C}gap-0`, `${C}px-0`]));
    expect(button.querySelector('span')?.className.split(' ')).toContain(`${C}sr-only`);
  }
  expect(screen.getByRole('button', { name: ASK_COMPOSER_COPY.ideas })).toBe(ideas);
  expect(screen.getByRole('button', { name: ASK_COMPOSER_COPY.addImage })).toBe(addImage);
});
