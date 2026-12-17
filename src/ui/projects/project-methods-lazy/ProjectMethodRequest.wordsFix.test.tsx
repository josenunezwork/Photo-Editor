// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { reviseHandBuiltLook } from './handBuiltLookWords';
import { HAND_BUILT_LOOK_WORDS_COPY } from './handBuiltLookWordsCopy';
import { ProjectMethodRequest } from './ProjectMethodRequest';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const mocks = vi.hoisted(() => ({
  readSaved: vi.fn(),
  trySamples: vi.fn(),
  learnMarks: vi.fn(),
  connection: { phase: 'absent' } as Record<string, unknown>,
}));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: {
    get: () => mocks.connection,
    subscribe: () => () => {},
    discover: vi.fn().mockResolvedValue(undefined),
    connect: vi.fn(),
  },
}));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(),
  readSavedProjectMethods: mocks.readSaved,
  tryProjectMethodOnSamples: mocks.trySamples,
}));
vi.mock('./projectMethodBrandMarks', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodBrandMarks')>(),
  learnProjectBrandMarks: mocks.learnMarks,
}));
vi.mock('./RgbaView', async importOriginal => ({
  ...await importOriginal<typeof import('./RgbaView')>(),
  RgbaView: () => null,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({}) }));

const ids = ['a', 'b', 'c'];
const project = {
  id: 'catalogue',
  documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 1000, height: 1000, source: { kind: 'snapshot', tileDocumentId: id } })),
} as LibraryProject;

const detectedMarkSet: BrandMarkSet = {
  photos: 3,
  distinctPhotos: 3,
  templates: [{
    id: 'mark-1-bottom-right',
    corner: 'bottom-right',
    witnesses: 3,
    members: 3,
    patchRgba: new Uint8Array(96 * 32 * 4),
    patchInk: new Uint8Array(96 * 32),
    scaleAnchors: [{ widthFraction: 0.22, heightFraction: 0.06, insetXFraction: 0.02, insetYFraction: 0.02, count: 3 }],
    sample: { width: 40, height: 12, rgba: new Uint8Array(40 * 12 * 4).fill(255) },
  }],
};

beforeEach(() => {
  mocks.connection = { phase: 'absent' };
  mocks.readSaved.mockResolvedValue({ methods: [] });
  mocks.learnMarks.mockResolvedValue(null);
  mocks.trySamples.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  vi.resetAllMocks();
});

async function openDialogRequest() {
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-sample-option]')).toHaveLength(ids.length));
  for (const option of document.querySelectorAll('[data-project-method-sample-option][aria-pressed="false"]')) fireEvent.click(option);
  const button = await waitFor(() => {
    const next = screen.getByRole('button', { name: COPY.continue });
    expect(next).toHaveProperty('disabled', false);
    return next;
  });
  fireEvent.click(button);
}

describe('typed look words on the request step', () => {
  it('typing "keep the logos" keeps detected corner logos in the look that is tried', async () => {
    mocks.learnMarks.mockResolvedValue(detectedMarkSet);
    await openDialogRequest();
    await waitFor(() => expect(screen.getByRole('radio', { name: COPY.logoRemove }).getAttribute('aria-checked')).toBe('true'));

    fireEvent.change(screen.getByRole('textbox', { name: COPY.requestLabel }), { target: { value: 'keep the logos' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));

    await waitFor(() => expect(mocks.trySamples).toHaveBeenCalledOnce());
    const triedVersion = mocks.trySamples.mock.calls[0]?.[1] as GeneralImageMethodVersion;
    if (triedVersion.definition.schema !== 'general-image-method-v6') throw new Error('expected v6');
    expect(triedVersion.definition.artifact.logos).toEqual({ policy: 'keep' });
  });

  it('typing "remove the logos" after a replacement logo closes the replace choice and leaves Try on Samples usable', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
    const replacementMark = {
      sha256: 'a'.repeat(64),
      pngBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      width: 40,
      height: 20,
      corner: 'bottom-right' as const,
      placement: 'canvas-anchor' as const,
      size: 0.12,
      inset: 0.03,
    };
    function Harness() {
      const [settings, setSettings] = useState<HandBuiltMethodSettings>({
        ...HAND_BUILT_DEFAULTS,
        name: '',
        request: '',
        logos: { policy: 'replace', mark: replacementMark },
      });
      return (
        <ProjectMethodRequest
          blockedReason={null}
          engineBusy={false}
          lastRun={null}
          localOnly={false}
          onAuthored={vi.fn()}
          onBusy={vi.fn()}
          onRunChange={vi.fn()}
          onSettingsChange={setSettings}
          onTry={vi.fn()}
          onUseOnDevice={vi.fn()}
          project={project}
          readSource={vi.fn()}
          samples={ids}
          settings={settings}
        />
      );
    }
    render(<Harness />);
    fireEvent.change(screen.getByRole('textbox', { name: COPY.requestLabel }), { target: { value: 'remove the logos' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));

    expect(await screen.findByText('Corner logos removed')).toBeTruthy();
    expect(screen.queryByText(COPY.logoMissingError)).toBeNull();
    expect(screen.getByRole('button', { name: COPY.tryOnSamples })).toHaveProperty('disabled', false);
  });

  it('editing another part of the description does not step relative words like "a bit more room" again', async () => {
    await openDialogRequest();

    fireEvent.change(await screen.findByRole('textbox', { name: COPY.requestLabel }), {
      target: { value: 'light grey background, a bit more room' },
    });
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    await waitFor(() => expect(mocks.trySamples).toHaveBeenCalledTimes(1));
    const firstTried = mocks.trySamples.mock.calls[0]?.[1] as GeneralImageMethodVersion;
    expect(firstTried.definition.parameters[0]?.default).toBeCloseTo(0.125);

    await screen.findByRole('heading', { name: COPY.proofTitle });
    fireEvent.click(screen.getByRole('button', { name: COPY.back }));
    const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: COPY.requestLabel });
    fireEvent.change(box, { target: { value: 'light grey background, a bit more room, soft shadow' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));

    await waitFor(() => expect(mocks.trySamples).toHaveBeenCalledTimes(2));
    const secondTried = mocks.trySamples.mock.calls[1]?.[1] as GeneralImageMethodVersion;
    expect(secondTried.definition.parameters[0]?.default).toBeCloseTo(0.125);
  });

  it('dropping "a bit more room" from the words says the room was put back', async () => {
    await openDialogRequest();
    fireEvent.change(await screen.findByRole('textbox', { name: COPY.requestLabel }), { target: { value: 'a bit more room' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    await waitFor(() => expect(mocks.trySamples).toHaveBeenCalledTimes(1));
    await screen.findByRole('heading', { name: COPY.proofTitle });
    fireEvent.click(screen.getByRole('button', { name: COPY.back }));
    const box = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: COPY.requestLabel });
    fireEvent.change(box, { target: { value: 'white background' } });
    let line: string | null | undefined = null;
    const observer = new MutationObserver(() => { line ??= document.querySelector('[data-project-method-request-understood]')?.textContent; });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
    await waitFor(() => expect(mocks.trySamples).toHaveBeenCalledTimes(2));
    observer.disconnect();
    const second = mocks.trySamples.mock.calls[1]?.[1] as GeneralImageMethodVersion;
    expect(second.definition.parameters[0]?.default).toBeCloseTo(0.075);
    expect(line).toMatch(/room/);
  });

  it('context words alone ("make it round") are not understood and hold the try', () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
    const round = reviseHandBuiltLook({ words: 'make it round', settings: { ...HAND_BUILT_DEFAULTS, name: '', request: '' } });
    expect(round.kind).toBe('refusal');

    const onTry = vi.fn();
    // The request starts empty and is typed, as a person would; a stored description is not read as words.
    function Harness() {
      const [settings, setSettings] = useState<HandBuiltMethodSettings>({ ...HAND_BUILT_DEFAULTS, name: '', request: '' });
      return (
        <ProjectMethodRequest
          blockedReason={null}
          engineBusy={false}
          lastRun={null}
          localOnly={false}
          onAuthored={vi.fn()}
          onBusy={vi.fn()}
          onRunChange={vi.fn()}
          onSettingsChange={setSettings}
          onTry={onTry}
          onUseOnDevice={vi.fn()}
          project={project}
          readSource={vi.fn()}
          samples={ids}
          settings={settings}
        />
      );
    }
    render(<Harness />);
    fireEvent.change(screen.getByRole('textbox', { name: COPY.requestLabel }), { target: { value: 'make it round' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));

    expect(onTry).not.toHaveBeenCalled();
    expect(document.querySelector('[data-project-method-request-understood]')?.textContent).toMatch(/^Did not understand/);
    expect(round.reply).not.toBe(HAND_BUILT_LOOK_WORDS_COPY.nothingChanged);
    expect(round.reply).toMatch(/^Did not understand/);
  });
});
