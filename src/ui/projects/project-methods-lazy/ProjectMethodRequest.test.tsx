// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { learnBrandMarks, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Size } from '@/lib/marketplace/types';
import type { ProjectMethodSourceReader } from './projectMethodFlow';
import { ProjectMethodRequest } from './ProjectMethodRequest';
import * as brandMarkUi from './projectMethodBrandMarkUi';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const polyfilled = ['hasPointerCapture', 'releasePointerCapture', 'setPointerCapture', 'scrollIntoView'] as const;
beforeAll(() => { for (const key of polyfilled) Object.defineProperty(Element.prototype, key, { configurable: true, value: () => false }); });
afterAll(() => { for (const key of polyfilled) Reflect.deleteProperty(Element.prototype, key); });

/** Opens a Select primitive trigger by its accessible name and returns the visible option labels. */
async function openSelect(name: string): Promise<string[]> {
  await userEvent.setup().click(screen.getByRole('combobox', { name }));
  return (await screen.findAllByRole('option')).map(option => option.textContent ?? '');
}

async function chooseOption(name: string, optionName: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name }));
  await user.click(await screen.findByRole('option', { name: optionName }));
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const project: LibraryProject = {
  id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [],
  brief: { objective: '', keep: ['Keep the background white', 'Preserve label colours'], avoid: [], successChecks: [], updatedAt: 1 },
};

const detectedMarkSet: BrandMarkSet = {
  photos: 43,
  distinctPhotos: 43,
  templates: [{
    id: 'mark-1-bottom-right',
    corner: 'bottom-right',
    witnesses: 40,
    members: 43,
    patchRgba: new Uint8Array(96 * 32 * 4),
    patchInk: new Uint8Array(96 * 32),
    scaleAnchors: [{ widthFraction: 0.22, heightFraction: 0.06, insetXFraction: 0.02, insetYFraction: 0.02, count: 43 }],
    sample: { width: 40, height: 12, rgba: new Uint8Array(40 * 12 * 4).fill(255) },
  }],
};

function makePngFile(width: number, height: number, name = 'new-logo.png'): File {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const x = (i / 4) % width, y = Math.floor(i / 4 / width);
    const border = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
    data[i] = border ? 255 : 24;
    data[i + 1] = border ? 255 : 80;
    data[i + 2] = border ? 255 : 170;
    data[i + 3] = 255;
  }
  return new File([encodeRgba8Png({ width, height, data })], name, { type: 'image/png' });
}

function Request({
  brief = project.brief,
  onTry = vi.fn(),
  measuringMargin = false,
  markSet = null,
  firstSample,
  photoSize,
  sizeScope,
  initialSettings,
  onSettingsCapture,
  documents = project.documents,
  readSource = vi.fn(),
  onLogosEdited,
  localOnly = true,
  onTryWith,
  engineBusy = false,
}: {
  brief?: LibraryProject['brief'];
  onTry?: () => void;
  measuringMargin?: boolean;
  markSet?: BrandMarkSet | null;
  firstSample?: LibraryDocumentRef;
  photoSize?: Size;
  sizeScope?: readonly Size[];
  initialSettings?: Partial<HandBuiltMethodSettings>;
  onSettingsCapture?: (settings: HandBuiltMethodSettings) => void;
  documents?: LibraryDocumentRef[];
  readSource?: ProjectMethodSourceReader;
  onLogosEdited?: () => void;
  localOnly?: boolean;
  /** Called with the settings the try would build from, as the parent's Try on Samples reads them. */
  onTryWith?: (settings: HandBuiltMethodSettings) => void;
  engineBusy?: boolean;
}) {
  const [settings, setSettings] = useState<HandBuiltMethodSettings>({ ...HAND_BUILT_DEFAULTS, name: '', request: '', ...initialSettings });
  return <ProjectMethodRequest project={{ ...project, brief, documents }} samples={[]} readSource={readSource}
    lastRun={null} onBusy={vi.fn()} onRunChange={vi.fn()} onAuthored={vi.fn()}
    firstSample={firstSample}
    photoSize={photoSize}
    markSet={markSet}
    measuringMargin={measuringMargin}
    sampleCheckStatus={measuringMargin ? COPY.sampleCheckProgress(1, 3) : undefined}
    sizeScope={sizeScope}
    settings={settings} engineBusy={engineBusy} blockedReason={null}
    onSettingsChange={next => { setSettings(next); onSettingsCapture?.(next); }}
    onLogosEdited={onLogosEdited}
    onTry={() => { onTry(); onTryWith?.(settings); }} onUseOnDevice={vi.fn()} localOnly={localOnly} />;
}

/** The method glyph is a role=slider: step it with the arrow keys from its current value to the target. */
function keySliderTo(thumb: HTMLElement, target: number, step: number) {
  const steps = Math.round((target - Number(thumb.getAttribute('aria-valuenow'))) / step);
  for (let index = 0; index < Math.abs(steps); index += 1) fireEvent.keyDown(thumb, { key: steps > 0 ? 'ArrowRight' : 'ArrowLeft' });
}

it('keeps the next size option distinct from the automatic photo size', async () => {
  const photoSize = { width: 1000, height: 1000 };
  render(<Request photoSize={photoSize} initialSettings={{ size: photoSize }} />);
  const options = await openSelect(COPY.resultSizeLabel);
  expect(screen.getByRole('option', { selected: true }).textContent).toBe(COPY.fittedToPhotos(1000, 1000));
  expect(screen.queryByRole('option', { name: COPY.squareSize(1000) })).toBeNull();
  expect(options[1]).toBe(COPY.squareSize(1200));
});

it('shows the white-background instruction only for a valid non-white choice and still lets the person try it', () => {
  const onTry = vi.fn();
  const view = render(<Request onTry={onTry} />);
  const background = within(view.getByRole('group', { name: COPY.background }));
  expect(background.queryByText(COPY.whiteBackgroundBrief)).toBeNull();
  fireEvent.click(background.getByRole('radio', { name: COPY.lightGrey }));
  expect(background.getByText(COPY.whiteBackgroundBrief)).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: COPY.tryOnSamples }));
  expect(onTry).toHaveBeenCalledTimes(1);
  fireEvent.change(background.getByRole('textbox', { name: COPY.backgroundHex }), { target: { value: '#FFFFFF' } });
  expect(background.queryByText(COPY.whiteBackgroundBrief)).toBeNull();
});

it('does not show the background note for an unrelated instruction', () => {
  const view = render(<Request brief={{ ...project.brief!, keep: ['Preserve label colours'] }} />);
  fireEvent.click(view.getByRole('radio', { name: COPY.lightGrey }));
  expect(view.queryByText(COPY.whiteBackgroundBrief)).toBeNull();
});

it('normalizes pasted or blurred bare hex, shorthand, and rgb() in the Look background field without disabling Try on Samples', () => {
  const view = render(<Request />);
  const input = view.getByRole('textbox', { name: COPY.backgroundHex }) as HTMLInputElement;
  const tryButton = view.getByRole('button', { name: COPY.tryOnSamples }) as HTMLButtonElement;
  expect(input.maxLength).toBe(64);

  const paste = (text: string) => {
    const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    event.clipboardData = { getData: () => text };
    fireEvent(input, event);
    return event;
  };

  expect(paste('F4F3EF').defaultPrevented).toBe(true);
  expect(input.value).toBe('#f4f3ef');
  expect(input.getAttribute('aria-invalid')).toBe('false');
  expect(tryButton.disabled).toBe(false);

  expect(paste('rgb(244, 241, 234)').defaultPrevented).toBe(true);
  expect(input.value).toBe('#f4f1ea');
  expect(tryButton.disabled).toBe(false);

  expect(paste('--bg: #fff;').defaultPrevented).toBe(true);
  expect(input.value).toBe('#ffffff');
  expect(tryButton.disabled).toBe(false);

  // Typing bare hex or shorthand and blurring / pressing Enter normalizes cleanly.
  fireEvent.change(input, { target: { value: '  f4f3ef  ' } });
  fireEvent.blur(input);
  expect(input.value).toBe('#f4f3ef');
  expect(tryButton.disabled).toBe(false);

  fireEvent.change(input, { target: { value: '#abc' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(input.value).toBe('#aabbcc');
  expect(tryButton.disabled).toBe(false);
});

it('links Margin to the sample check status without blocking Try on Samples', () => {
  const onTry = vi.fn();
  const view = render(<Request measuringMargin onTry={onTry} />);
  const slider = view.getByRole('slider', { name: COPY.margin });
  const note = view.getByText(COPY.sampleCheckProgress(1, 3));
  expect(slider.getAttribute('aria-describedby')).toBe(note.id);
  const tryButton = view.getByRole('button', { name: COPY.tryOnSamples });
  expect(tryButton).toHaveProperty('disabled', false);
  fireEvent.click(tryButton);
  expect(onTry).toHaveBeenCalledOnce();
});

it('measures a chosen project photo on device, keeps concurrent settings edits and stores the lighting choice', async () => {
  const photo: LibraryDocumentRef = { id: 'reference', title: 'Warehouse photo', width: 160, height: 160, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'ref-snapshot' } };
  const rgba = new Uint8Array(160 * 160 * 4);
  for (let y = 25; y < 135; y++) for (let x = 40; x < 120; x++) rgba.set([120, 118, 116, 255], (y * 160 + x) * 4);
  const source = { width: 160, height: 160, rgba, identity: photo.id, revision: '1', orientation: 1, profile: 'srgb', decoder: 'test' } as const;
  let finishRead!: (pixels: typeof source) => void;
  const readSource = vi.fn(() => new Promise<typeof source>(resolve => { finishRead = resolve; }));
  const capture = vi.fn();
  const view = render(<Request documents={[photo]} readSource={readSource} onSettingsCapture={capture} />);
  const selector = view.getByRole('combobox', { name: COPY.referenceToneLabel });
  const tryButton = view.getByRole('button', { name: COPY.tryOnSamples });
  expect(selector.textContent).toContain(COPY.referenceToneNone);
  await chooseOption(COPY.referenceToneLabel, photo.title);
  expect(readSource).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: project.id }), photo.id);
  expect(tryButton).toHaveProperty('disabled', true);
  fireEvent.click(view.getByRole('radio', { name: COPY.addShadow }));
  finishRead(source);
  await waitFor(() => expect(tryButton).toHaveProperty('disabled', false));
  expect(capture).toHaveBeenLastCalledWith(expect.objectContaining({
    shadow: 'add', referenceTone: { tone: expect.objectContaining({ photoId: photo.id }), profileDigest: expect.stringMatching(/^[a-f0-9]{64}$/) },
  }));
  await chooseOption(COPY.referenceToneLabel, COPY.referenceToneNone);
  expect(capture).toHaveBeenLastCalledWith(expect.objectContaining({ shadow: 'add', referenceTone: undefined }));
});

it('hides the logo question when no mark was found and builds a look carrying logos: keep', async () => {
  let latest: HandBuiltMethodSettings = { ...HAND_BUILT_DEFAULTS, name: 'No logo set', request: '' };
  const view = render(<Request initialSettings={latest} onSettingsCapture={next => { latest = next; }} />);
  expect(view.queryByRole('group', { name: COPY.logoSectionTitle })).toBeNull();
  const built = await handBuiltMethodVersion(latest);
  expect(built.definition.schema).toBe('general-image-method-v6');
  if (built.definition.schema !== 'general-image-method-v6') return;
  expect(built.definition.artifact.logos).toEqual({ policy: 'keep' });
  expect(built.definition.artifact.maxEnlargement).toBe(1.25);
  expect(built.definition.artifact.whenTooSmall).toBeUndefined();
});

it('shows the logo question when a mark was found and builds exact recipe fields for keep, remove, and replace', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  let latest: HandBuiltMethodSettings = { ...HAND_BUILT_DEFAULTS, name: 'Brand set', request: '' };
  const sampleRef: LibraryDocumentRef = {
    id: 'sample-1',
    title: '01-61362GY-A_f1',
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
  };
  const view = render(<Request firstSample={sampleRef} initialSettings={latest} markSet={detectedMarkSet} onSettingsCapture={next => { latest = next; }} />);

  const group = within(view.getByRole('group', { name: COPY.logoSectionTitle }));
  expect(group.getByRole('radio', { name: COPY.logoKeep }).getAttribute('aria-checked')).toBe('true');

  fireEvent.click(group.getByRole('radio', { name: COPY.logoRemove }));
  expect(latest.logos).toEqual({ policy: 'remove' });
  const removedBuilt = await handBuiltMethodVersion(latest);
  if (removedBuilt.definition.schema !== 'general-image-method-v6') throw new Error('expected v6');
  expect(removedBuilt.definition.artifact.logos).toEqual({ policy: 'remove' });
  expect(view.getByText(/logo removed/)).toBeTruthy();

  fireEvent.click(group.getByRole('radio', { name: COPY.logoReplace }));
  expect(group.getByText('Saving this look also saves the logo.')).toBeTruthy();
  expect(view.getByRole('button', { name: COPY.tryOnSamples })).toHaveProperty('disabled', true);

  const input = document.querySelector<HTMLInputElement>('[data-project-method-logo-file-input="true"]')!;
  const oversized = makePngFile(1025, 40, 'huge.png');
  fireEvent.change(input, { target: { files: [oversized] } });
  await waitFor(() => expect(document.querySelector('[data-project-method-logo-error="true"]')?.textContent).toContain('1,024'));
  expect(view.getByRole('button', { name: COPY.tryOnSamples })).toHaveProperty('disabled', true);

  const validLogo = makePngFile(120, 30, 'shop-mark.png');
  fireEvent.change(input, { target: { files: [validLogo] } });
  await waitFor(() => expect(latest.logos?.policy).toBe('replace'));
  expect(document.querySelector('[data-project-method-logo-swatches="true"]')).not.toBeNull();
  const previewFigure = document.querySelector('[data-project-method-logo-preview="true"]');
  expect(previewFigure).not.toBeNull();
  const tryButton = view.getByRole('button', { name: COPY.tryOnSamples });
  const sizePicker = view.getByRole('combobox', { name: COPY.resultSizeLabel });
  expect(previewFigure!.compareDocumentPosition(sizePicker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(sizePicker.compareDocumentPosition(tryButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(previewFigure?.textContent).toContain('01-61362GY-A_f1');
  expect(previewFigure?.textContent).not.toContain('Corner preview (100%)');
  expect(view.getByRole('button', { name: COPY.tryOnSamples })).toHaveProperty('disabled', false);

  await chooseOption(COPY.logoCornerLabel, COPY.logoCorners['top-left']);
  keySliderTo(group.getByRole('slider', { name: new RegExp(COPY.logoWidthLabel) }), 28, 1);
  keySliderTo(group.getByRole('slider', { name: new RegExp(COPY.logoInsetLabel) }), 3.5, 0.5);

  expect(latest.logos).toMatchObject({
    policy: 'replace',
    mark: { width: 120, height: 30, corner: 'top-left', size: 0.28, inset: 0.035, insetX: 0.035, insetY: 0.035 },
  });
  expect(view.getAllByRole('slider', { name: new RegExp(COPY.logoInsetLabel) })).toHaveLength(1);
  expect(view.getByText(/new logo, top left/)).toBeTruthy();

  await chooseOption(COPY.logoCornerLabel, COPY.logoMatchOriginal);
  expect(latest.logos).toMatchObject({ policy: 'replace', mark: { placement: 'surface-quad' } });
  expect(group.getByRole('slider', { name: new RegExp(COPY.logoWidthLabel) }).getAttribute('aria-disabled')).toBe('true');
  expect(view.getByText(COPY.logoSummaryMatched, { exact: false })).toBeTruthy();


  const replacedBuilt = await handBuiltMethodVersion(latest);
  if (replacedBuilt.definition.schema !== 'general-image-method-v6') throw new Error('expected v6');
  expect(replacedBuilt.definition.artifact.logos).toEqual(latest.logos);
});

it('explains an incompatible sample ratio and restores the preview when a corner stamp is chosen', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  const pixels = { width: 140, height: 100, rgba: new Uint8Array(140 * 100 * 4).fill(255) };
  const box = { x: 43, y: 80, width: 90, height: 12 };
  vi.spyOn(brandMarkUi, 'loadSampleFramePreviewSource').mockResolvedValue({
    pixels, sourceSize: pixels, oldMarkBox: box, subjectAlpha: null, subjectBounds: null,
    originalMark: {
      pixels, corner: 'bottom-right',
      detected: { grid: pixels, box, corners: [{ x: 43, y: 80 }, { x: 133, y: 80 }, { x: 133, y: 92 }, { x: 43, y: 92 }],
        ink: new Uint8Array(box.width * box.height).fill(255) },
    },
  });
  const sample: LibraryDocumentRef = {
    id: 'sample', title: 'Sample', width: 140, height: 100, layerCount: 1, thumbnail: null,
    addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'sample' },
  };
  const view = render(<Request firstSample={sample} markSet={detectedMarkSet} />);
  const group = within(view.getByRole('group', { name: COPY.logoSectionTitle }));
  fireEvent.click(group.getByRole('radio', { name: COPY.logoReplace }));
  fireEvent.change(document.querySelector('[data-project-method-logo-file-input]')!, { target: { files: [makePngFile(44, 44)] } });
  await group.findByRole('combobox', { name: COPY.logoCornerLabel });
  await chooseOption(COPY.logoCornerLabel, COPY.logoMatchOriginal);
  expect(await group.findByText(COPY.logoAspectMismatch)).toBeTruthy();
  expect(document.querySelector('[data-project-method-logo-preview]')).toBeNull();
  await chooseOption(COPY.logoCornerLabel, COPY.logoCorners['top-left']);
  expect(group.queryByText(COPY.logoAspectMismatch)).toBeNull();
  expect(document.querySelector('[data-project-method-logo-preview]')).not.toBeNull();
});

it('shows too-small handling only when smaller photos exist and adjusts maxEnlargement inside the Adjust disclosure', async () => {
  let latest: HandBuiltMethodSettings = { ...HAND_BUILT_DEFAULTS, name: 'Small set', request: '' };
  const noSmall = render(<Request initialSettings={latest} sizeScope={[{ width: 1400, height: 1400 }]} onSettingsCapture={next => { latest = next; }} />);
  expect(noSmall.queryByRole('group', { name: COPY.whenTooSmallTitle })).toBeNull();
  expect(noSmall.getByText(COPY.enlargementSummary('1.25×'))).toBeTruthy();
  const adjustToggle = noSmall.getByRole('button', { name: COPY.enlargementAdjust });
  expect(adjustToggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(adjustToggle);
  expect(adjustToggle.getAttribute('aria-expanded')).toBe('true');
  // The glyph slider: three 0.05 keyboard steps take 1.25 to 1.4.
  const enlargement = noSmall.getByRole('slider', { name: new RegExp(COPY.enlargementSliderLabel) });
  for (let step = 0; step < 3; step += 1) fireEvent.keyDown(enlargement, { key: 'ArrowRight' });
  expect(latest.maxEnlargement).toBe(1.4);
  expect(noSmall.getByText(COPY.enlargementSummary('1.4×'))).toBeTruthy();

  cleanup();
  const withSmall = render(<Request initialSettings={latest} sizeScope={[{ width: 320, height: 320 }]} onSettingsCapture={next => { latest = next; }} />);
  const smallGroup = within(withSmall.getByRole('radiogroup', { name: COPY.whenTooSmallTitle }));
  expect(smallGroup.getByRole('radio', { name: COPY.whenTooSmallAsk }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(smallGroup.getByRole('radio', { name: COPY.whenTooSmallKeepSize }));
  expect(latest.whenTooSmall).toBe('keep-size');

  const built = await handBuiltMethodVersion(latest);
  if (built.definition.schema !== 'general-image-method-v6') throw new Error('expected v6');
  expect(built.definition.artifact.maxEnlargement).toBe(1.4);
  expect(built.definition.artifact.whenTooSmall).toBe('keep-size');
  expect(built.definition.artifact.keepSizeMinFill).toBe(0.5);
  // No UI control is added for the keep-size minimum fill floor.
  expect(withSmall.queryByText(/minimum fill|fill floor/i)).toBeNull();
});

it('ignores a pending logo file decode that finishes after the person chose Keep or Remove, and reloads sample preview on content version change', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  const loadSampleSpy = vi.spyOn(brandMarkUi, 'loadSampleFramePreviewSource').mockResolvedValue(null);

  // 1) Pending decode resolving after switching to Keep must not switch back to Replace.
  let resolveDecodeKeep!: (value: brandMarkUi.DecodeReplacementLogoResult) => void;
  const decodeSpy = vi.spyOn(brandMarkUi, 'decodeReplacementLogoFile').mockImplementationOnce(
    () => new Promise(resolve => { resolveDecodeKeep = resolve; }),
  );
  let latest: HandBuiltMethodSettings = { ...HAND_BUILT_DEFAULTS, name: 'Race test', request: '' };
  const sampleV1: LibraryDocumentRef = {
    id: 'sample-1',
    title: 'Locker 1',
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    revisionAtAdd: 1,
    source: { kind: 'snapshot', tileDocumentId: 'tile-v1' },
  };
  const view = render(<Request firstSample={sampleV1} initialSettings={latest} markSet={detectedMarkSet} onSettingsCapture={next => { latest = next; }} />);
  const group = within(view.getByRole('group', { name: COPY.logoSectionTitle }));
  fireEvent.click(group.getByRole('radio', { name: COPY.logoReplace }));
  const input = document.querySelector<HTMLInputElement>('[data-project-method-logo-file-input="true"]')!;
  fireEvent.change(input, { target: { files: [makePngFile(80, 20, 'slow.png')] } });
  expect(decodeSpy).toHaveBeenCalledTimes(1);

  fireEvent.click(group.getByRole('radio', { name: COPY.logoKeep }));
  expect(latest.logos).toEqual({ policy: 'keep' });

  const realResult = await brandMarkUi.decodeReplacementLogoFile(makePngFile(80, 20, 'real.png'));
  expect(realResult.ok).toBe(true);
  resolveDecodeKeep(realResult);
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(group.getByRole('radio', { name: COPY.logoKeep }).getAttribute('aria-checked')).toBe('true');
  expect(latest.logos).toEqual({ policy: 'keep' });

  // 2) Pending decode resolving after switching to Remove must not switch back to Replace either.
  let resolveDecodeRemove!: (value: brandMarkUi.DecodeReplacementLogoResult) => void;
  decodeSpy.mockImplementationOnce(() => new Promise(resolve => { resolveDecodeRemove = resolve; }));
  fireEvent.click(group.getByRole('radio', { name: COPY.logoReplace }));
  fireEvent.change(input, { target: { files: [makePngFile(80, 20, 'slow-2.png')] } });
  fireEvent.click(group.getByRole('radio', { name: COPY.logoRemove }));
  expect(latest.logos).toEqual({ policy: 'remove' });
  resolveDecodeRemove(realResult);
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(group.getByRole('radio', { name: COPY.logoRemove }).getAttribute('aria-checked')).toBe('true');
  expect(latest.logos).toEqual({ policy: 'remove' });

  // 3) Changing sample content version (same id & null thumbnail, new tileDocumentId) reloads sample preview.
  fireEvent.click(group.getByRole('radio', { name: COPY.logoReplace }));
  await waitFor(() => expect(loadSampleSpy).toHaveBeenCalled());
  const callsAfterV1 = loadSampleSpy.mock.calls.length;
  const sampleV2: LibraryDocumentRef = {
    ...sampleV1,
    revisionAtAdd: 2,
    source: { kind: 'snapshot', tileDocumentId: 'tile-v2' },
  };
  view.rerender(<Request firstSample={sampleV2} initialSettings={latest} markSet={detectedMarkSet} onSettingsCapture={next => { latest = next; }} />);
  await waitFor(() => expect(loadSampleSpy.mock.calls.length).toBeGreaterThan(callsAfterV1));
});

it('shows the minimum-3-photos note on Remove and Replace when fewer than 3 photos are in scope', () => {
  const twoPhotos: readonly Size[] = [{ width: 1000, height: 1000 }, { width: 1000, height: 1000 }];
  const view = render(
    <Request
      initialSettings={{ logos: { policy: 'remove' } }}
      markSet={{ photos: 2, distinctPhotos: 2, templates: [] }}
      sizeScope={twoPhotos}
    />,
  );
  const group = within(view.getByRole('group', { name: COPY.logoSectionTitle }));
  const note = group.getByText(COPY.reviewNoSharedLogoLearned);
  expect(note.textContent).toBe('Logos can be removed or replaced only when at least 3 photos share the same logo.');
  const removeRadio = group.getByRole('radio', { name: COPY.logoRemove });
  const replaceRadio = group.getByRole('radio', { name: COPY.logoReplace });
  const keepRadio = group.getByRole('radio', { name: COPY.logoKeep });
  expect(removeRadio.getAttribute('aria-describedby')).toBe(note.id);
  expect(replaceRadio.getAttribute('aria-describedby')).toBe(note.id);
  expect(keepRadio.getAttribute('aria-describedby')).toBeNull();
});

it('renders every learned logo with a per-logo removal forecast and explains overlap on Remove or Replace', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  // Build a real two-resolution set that causes learnBrandMarks to emit a second scale-band template in the same corner.
  const makeCanvas = (w: number, h: number) => ({ width: w, height: h, rgba: new Uint8Array(w * h * 4).fill(255) });
  const paintRect = (img: { width: number; height: number; rgba: Uint8Array }, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
    for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + rh); y++) {
      for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + rw); x++) img.rgba.set([rgb[0], rgb[1], rgb[2], 255], (y * img.width + x) * 4);
    }
  };
  const paintBadgeVariant = (img: { width: number; height: number; rgba: Uint8Array }, x: number, y: number, w: number, h: number, pillShare: number) => {
    const pillH = Math.max(8, Math.round(h * pillShare));
    const border = Math.max(1, Math.round(pillH * 0.09));
    paintRect(img, x, y, w, pillH, [24, 24, 24]);
    paintRect(img, x + border, y + border, w - border * 2, pillH - border * 2, [146, 174, 206]);
    const letterY = y + Math.round(pillH * 0.28);
    const letterH = Math.max(2, Math.round(pillH * 0.36));
    for (let k = 0; k < 7; k++) {
      paintRect(img, x + Math.round(w * (0.12 + k * 0.11)), letterY, Math.max(2, Math.round(w * 0.06)), letterH, [26, 28, 34]);
    }
    const tagY = y + h - Math.max(2, Math.round(h * 0.14));
    const tagH = Math.max(1, Math.round(h * 0.10));
    for (let k = 0; k < 14; k++) {
      paintRect(img, x + Math.round(w * (0.10 + k * 0.056)), tagY, Math.max(1, Math.round(w * 0.025)), tagH, [48, 48, 48]);
    }
  };
  const smallTier = [0, 1, 2, 3].map(i => {
    const img = makeCanvas(320, 320);
    paintRect(img, 36 + i * 16, 20 + i * 12, 110 + i * 8, 195 - i * 8, [65 + i * 38, 95 + i * 12, 155 - i * 24]);
    paintBadgeVariant(img, 256, 294, 61, 22, 0.72);
    return img;
  });
  const largeTier = [0, 1, 2, 3, 4, 5, 6, 7].map(i => {
    const img = makeCanvas(1000, 1000);
    paintRect(img, 140 + i * 30, 80 + i * 22, 360 + (i % 3) * 40, 620 - i * 18, [80 + i * 20, 130 - i * 10, 70 + (i % 4) * 35]);
    paintBadgeVariant(img, 744, 912, 247, 82, 0.78);
    return img;
  });
  const learnedTwoBand = learnBrandMarks([...smallTier, ...largeTier]);
  expect(learnedTwoBand.templates.length).toBeGreaterThanOrEqual(2);

  const view = render(<Request markSet={learnedTwoBand} />);
  const group = within(view.getByRole('group', { name: COPY.logoSectionTitle }));
  const banner = document.querySelector('[data-project-method-brand-marks="found"]') as HTMLElement | null;
  expect(banner).not.toBeNull();
  const rows = banner!.querySelectorAll('[data-project-method-brand-mark-template]');
  expect(rows).toHaveLength(learnedTwoBand.templates.length);
  for (let i = 0; i < learnedTwoBand.templates.length; i++) {
    const tmpl = learnedTwoBand.templates[i]!;
    expect(rows[i]?.getAttribute('data-project-method-brand-mark-template')).toBe(tmpl.id);
    expect(rows[i]?.textContent).toBe(COPY.detectedLogoCount(tmpl.members));
  }
  expect(within(banner!).getAllByRole('img', { name: COPY.detectedLogoAlt('bottom right') })).toHaveLength(learnedTwoBand.templates.length);
  expect(group.queryByText(COPY.detectedLogoMatchOverlap)).toBeNull();

  fireEvent.click(group.getByRole('radio', { name: COPY.logoRemove }));
  expect(group.getByText(COPY.detectedLogoMatchOverlap)).toBeTruthy();
  for (let i = 0; i < learnedTwoBand.templates.length; i++) {
    const tmpl = learnedTwoBand.templates[i]!;
    expect(rows[i]?.textContent).toBe(COPY.detectedLogoMayRemove(tmpl.members));
  }

  fireEvent.click(group.getByRole('radio', { name: COPY.logoReplace }));
  expect(group.getByText(COPY.detectedLogoMatchOverlap)).toBeTruthy();
  for (let i = 0; i < learnedTwoBand.templates.length; i++) {
    const tmpl = learnedTwoBand.templates[i]!;
    expect(rows[i]?.textContent).toBe(COPY.detectedLogoMayRemove(tmpl.members));
  }
});

it('has no blanket margin-text radio and shows approved marks with crops and per-mark Remove when saved on the look', async () => {
  const withoutMarks = render(<Request />);
  expect(withoutMarks.queryByText(/Leave it out/i)).toBeNull();
  expect(withoutMarks.container.querySelector('[data-project-method-approved-margin-marks="true"]')).toBeNull();
  withoutMarks.unmount();

  const mark1Rgba = new Uint8Array(12 * 10 * 4);
  for (let i = 0; i < 12 * 10; i++) mark1Rgba.set([40, 40, 40, 255], i * 4);
  const mark2Rgba = new Uint8Array(14 * 10 * 4);
  for (let i = 0; i < 14 * 10; i++) mark2Rgba.set([80, 60, 40, 255], i * 4);
  const { buildApprovedMarginTextSetting, encodeApprovedMarginMarkPng } = await import('@/lib/automation/generalImage/methodBrandMarks');
  const m1 = await encodeApprovedMarginMarkPng({ width: 12, height: 10, rgba: mark1Rgba });
  const m2 = await encodeApprovedMarginMarkPng({ width: 14, height: 10, rgba: mark2Rgba });
  const approved = await buildApprovedMarginTextSetting([m1, m2]);

  let latest: HandBuiltMethodSettings = { ...HAND_BUILT_DEFAULTS, name: 'Approved marks', request: '', marginText: approved };
  const withMarks = render(<Request initialSettings={latest} onSettingsCapture={next => { latest = next; }} />);
  expect(withMarks.getByText(COPY.approvedMarginMarksSummary(2))).toBeTruthy();
  expect(withMarks.getAllByRole('button', { name: /Remove approved mark/i })).toHaveLength(2);

  fireEvent.click(withMarks.getByRole('button', { name: COPY.removeApprovedMarginMarkLabel(0) }));
  await waitFor(() => expect(withMarks.getByText(COPY.approvedMarginMarksSummary(1))).toBeTruthy());
  expect(typeof latest.marginText).toBe('object');
  if (typeof latest.marginText === 'object') expect(latest.marginText.marks).toHaveLength(1);

  fireEvent.click(withMarks.getByRole('button', { name: COPY.removeApprovedMarginMarkLabel(0) }));
  await waitFor(() => expect(latest.marginText).toBe('check'));
  expect(withMarks.container.querySelector('[data-project-method-approved-margin-marks="true"]')).toBeNull();
});

it('offers the next distinct square preset, distinguishes exact vs majority vs fitted photo sizes, and applies Graphite tokens', async () => {
  const mixedScope: readonly Size[] = [
    { width: 1000, height: 1000 },
    { width: 1000, height: 1000 },
    { width: 320, height: 320 },
  ];
  const view = render(
    <ProjectMethodRequest
      blockedReason={null}
      engineBusy={false}
      exactPhotoSize={false}
      lastRun={null}
      localOnly
      onAuthored={vi.fn()}
      onBusy={vi.fn()}
      onRunChange={vi.fn()}
      onSettingsChange={vi.fn()}
      onTry={vi.fn()}
      onUseOnDevice={vi.fn()}
      photoSize={{ width: 1000, height: 1000 }}
      project={project}
      readSource={vi.fn()}
      samples={[]}
      settings={{ ...HAND_BUILT_DEFAULTS, name: '', request: '', size: { width: 1000, height: 1000 } }}
      sizeScope={mixedScope}
    />,
  );
  const options = await openSelect(COPY.resultSizeLabel);
  expect(options[0]).toBe(COPY.mostPhotosSize(1000, 1000));
  expect(options[1]).toBe(COPY.squareSize(1200));
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
  // Every choice and range control now comes from the shared kit (no raw native range inputs remain).
  expect(view.container.querySelectorAll('input[type="range"]')).toHaveLength(0);

  view.rerender(
    <ProjectMethodRequest
      blockedReason={null}
      engineBusy={false}
      exactPhotoSize={false}
      lastRun={null}
      localOnly
      onAuthored={vi.fn()}
      onBusy={vi.fn()}
      onRunChange={vi.fn()}
      onSettingsChange={vi.fn()}
      onTry={vi.fn()}
      onUseOnDevice={vi.fn()}
      photoSize={{ width: 640, height: 640 }}
      project={project}
      readSource={vi.fn()}
      samples={[]}
      settings={{ ...HAND_BUILT_DEFAULTS, name: '', request: '', size: { width: 640, height: 640 } }}
      sizeScope={mixedScope}
    />,
  );
  expect((await openSelect(COPY.resultSizeLabel))[0]).toBe(COPY.fittedToPhotos(640, 640));
});

it('reports a logo choice to the parent through onLogosEdited', () => {
  const onLogosEdited = vi.fn();
  const view = render(<Request firstSample={undefined} markSet={detectedMarkSet} onLogosEdited={onLogosEdited} />);
  expect(onLogosEdited).not.toHaveBeenCalled();
  fireEvent.click(within(view.getByRole('group', { name: COPY.logoSectionTitle })).getByRole('radio', { name: COPY.logoRemove }));
  expect(onLogosEdited).toHaveBeenCalledTimes(1);
});

describe('typed words on this device', () => {
  beforeEach(() => vi.stubGlobal('__AGENTIC_PROVIDERS__', false));
  const typed = 'light grey background, a bit more room, soft shadow';
  const describeLook = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: COPY.requestLabel }), { target: { value } });
  const tryOnSamples = () => fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));

  it('reads the words back and tries the samples with what they asked for, once', async () => {
    const tried: HandBuiltMethodSettings[] = [];
    render(<Request localOnly={false} onTryWith={settings => tried.push(settings)} initialSettings={{ margin: 0.1 }} />);
    describeLook(typed);
    tryOnSamples();
    expect((await screen.findByText('Light gray background · more room · soft shadow')).getAttribute('role')).toBe('status');
    await waitFor(() => expect(tried).toHaveLength(1));
    expect(tried[0]).toMatchObject({ background: '#f2f2f2', margin: 0.15, shadow: 'add', request: typed });
    // The same words are not applied twice: a second try uses the settings as they are.
    tryOnSamples();
    expect(tried).toHaveLength(2);
    expect(tried[1]).toMatchObject({ background: '#f2f2f2', margin: 0.15, shadow: 'add' });
  });

  it('names skipped words without saying it did not understand when something was applied', async () => {
    const tried: HandBuiltMethodSettings[] = [];
    render(<Request localOnly={false} onTryWith={settings => tried.push(settings)} initialSettings={{ margin: 0.1 }} />);
    describeLook('a little more room around each product, shiny light grey');
    tryOnSamples();
    expect(await screen.findByText('Light gray background · more room. Skipped “shiny”.')).toBeTruthy();
    await waitFor(() => expect(tried).toHaveLength(1));
    expect(screen.queryByText(/Did not understand/)).toBeNull();
  });

  it('holds the try when nothing typed could be used, then tries on a second click', () => {
    const onTry = vi.fn();
    render(<Request localOnly={false} onTry={onTry} />);
    describeLook('make it pop');
    tryOnSamples();
    expect(screen.getByText(/^Did not understand “make it pop”\./)).toBeTruthy();
    expect(onTry).not.toHaveBeenCalled();
    tryOnSamples();
    expect(onTry).toHaveBeenCalledOnce();
  });

  it('shows the suggested description as a placeholder and builds nothing from it', () => {
    const tried: HandBuiltMethodSettings[] = [];
    render(<Request localOnly={false} onTryWith={settings => tried.push(settings)} initialSettings={{ request: COPY.requestDefault }} />);
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: COPY.requestLabel });
    expect(box.value).toBe('');
    expect(box.placeholder).toBe(COPY.requestPlaceholder);
    tryOnSamples();
    expect(tried).toHaveLength(1);
    expect(tried[0]).toMatchObject({ background: HAND_BUILT_DEFAULTS.background, margin: HAND_BUILT_DEFAULTS.margin, shadow: HAND_BUILT_DEFAULTS.shadow });
    expect(document.querySelector('[data-project-method-request-understood]')).toBeNull();
  });

  it('still reads the suggestion as untyped in a Look saved with its earlier spelling', () => {
    render(<Request localOnly={false} initialSettings={{ request: 'White background, product centred, same margin on every photo' }} />);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: COPY.requestLabel }).value).toBe('');
  });

  it('does not read a saved description the person did not type here', () => {
    const tried: HandBuiltMethodSettings[] = [];
    render(<Request localOnly={false} onTryWith={settings => tried.push(settings)} initialSettings={{ request: 'Light grey, more room' }} />);
    tryOnSamples();
    expect(tried).toHaveLength(1);
    expect(tried[0]).toMatchObject({ background: HAND_BUILT_DEFAULTS.background, margin: HAND_BUILT_DEFAULTS.margin });
  });

  describe('the request surface', () => {
    const animate = vi.fn();
    beforeEach(() => {
      animate.mockReset();
      Object.defineProperty(SVGElement.prototype, 'animate', { configurable: true, value: animate });
      vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    });
    afterEach(() => { Reflect.deleteProperty(SVGElement.prototype, 'animate'); });

    it('sends only typed words, with one short launch of the glyph, and calls the try once', async () => {
      const onTry = vi.fn();
      render(<Request localOnly={false} onTry={onTry} />);
      const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Apply description' });
      expect(send.disabled).toBe(true);
      await userEvent.setup().type(screen.getByRole('textbox', { name: COPY.requestLabel }), 'light grey background');
      expect(send.disabled).toBe(false);
      fireEvent.click(send);
      expect(animate).toHaveBeenCalledTimes(1);
      expect((animate.mock.calls[0]![1] as { duration: number }).duration).toBeLessThanOrEqual(320);
      expect(send.querySelector('[data-project-method-request-send-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    });

    it('keeps the glyph still under reduced motion', async () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
      render(<Request localOnly={false} initialSettings={{ request: 'light grey background' }} />);
      await userEvent.setup().type(screen.getByRole('textbox', { name: COPY.requestLabel }), ' now');
      fireEvent.click(screen.getByRole('button', { name: 'Apply description' }));
      expect(animate).not.toHaveBeenCalled();
    });

    it('lights the request surface with the shared field ring, not a bespoke glow', () => {
      render(<Request localOnly={false} />);
      const cls = document.querySelector('[data-project-method-request-surface]')!.className;
      expect(cls).toContain('focus-ring-within');
      expect(cls).not.toContain('textarea:focus-visible');
    });

    it('lights the surface border only while the request is worked on, and not as Ask work', () => {
      const idle = render(<Request localOnly={false} />);
      expect(document.querySelector('[data-project-method-request-surface] [data-energy-live]')).toBeNull();
      idle.unmount();
      render(<Request localOnly={false} engineBusy />);
      const surface = document.querySelector('[data-project-method-request-surface]')!;
      expect(surface.getAttribute('data-project-method-request-working')).toBe('true');
      expect(surface.querySelector('[data-energy-live="true"]')).not.toBeNull();
      expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: COPY.requestLabel }).disabled).toBe(true);
    });
  });

  it('keeps the request step local-only without a description box', () => {
    render(<Request />);
    expect(screen.queryByRole('textbox', { name: COPY.requestLabel })).toBeNull();
  });
});
