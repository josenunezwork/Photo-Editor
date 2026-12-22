// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TextLayerDialog } from './TextLayerDialog';
import { TEXT_LAYER_DIALOG_COPY } from './TextLayerDialog.copy';
import { resetLocalFontSessionForTests } from '@/lib/shell/localFontSession';
import { createDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

type TextLayerDialogProps = ComponentProps<typeof TextLayerDialog>;


function createProps(overrides: Partial<TextLayerDialogProps> = {}): TextLayerDialogProps {
  return {
    align: 'left',
    bold: false,
    color: '#ffffff',
    content: 'A caption',
    fontFamily: 'Inter, system-ui, sans-serif',
    fontSize: 24,
    italic: false,
    letterSpacing: 0,
    lineHeight: 1.25,
    name: 'Caption',
    onAlignChange: vi.fn(),
    onBoldChange: vi.fn(),
    onColorChange: vi.fn(),
    onContentChange: vi.fn(),
    onFontFamilyChange: vi.fn(),
    onFontSizeChange: vi.fn(),
    onItalicChange: vi.fn(),
    onLetterSpacingChange: vi.fn(),
    onLineHeightChange: vi.fn(),
    onNameChange: vi.fn(),
    onOpenChange: vi.fn(),
    onSubmit: vi.fn(),
    open: true,
    ...overrides,
  };
}

function renderDialog(props: TextLayerDialogProps) {
  return render(
    <TooltipProvider>
      <TextLayerDialog {...props} />
    </TooltipProvider>,
  );
}

function nameInput(): HTMLInputElement {
  const input = screen.getAllByRole('textbox').find((candidate) => candidate.tagName === 'INPUT');

  if (!(input instanceof HTMLInputElement)) {
    throw new Error('The text-layer name input was not rendered.');
  }

  return input;
}

/** Off, but still reachable by keyboard, with the reason as its tooltip. */
function expectFocusableRefusal(button: HTMLButtonElement, reason: string): void {
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('title')).toBe(reason);
  // The line a person reads is the button's description; the reason is not in the page twice.
  expect(screen.getAllByText(reason)).toHaveLength(1);
  expect(button.getAttribute('aria-describedby')).toBe(screen.getByText(reason).id);
  button.focus();
  expect(document.activeElement).toBe(button);
}

/** The visible reason line above the footer (the button also carries an sr-only copy). */
function visibleReason(text: string): HTMLElement | undefined {
  return screen.queryAllByText(text).find((element) => element.tagName === 'P');
}


/**
 * The real owner keeps the numbers in state and reads them when Add fires, so
 * the harness does too: `submitted` holds what Add would have created with.
 */
function StatefulDialog({ submitted }: { submitted: Array<{ fontSize: number; letterSpacing: number; lineHeight: number }> }) {
  const [fontSize, setFontSize] = useState(24);
  const [lineHeight, setLineHeight] = useState(1.25);
  const [letterSpacing, setLetterSpacing] = useState(0);

  return (
    <TooltipProvider>
      <TextLayerDialog
        {...createProps({
          fontSize,
          letterSpacing,
          lineHeight,
          onFontSizeChange: setFontSize,
          onLetterSpacingChange: setLetterSpacing,
          onLineHeightChange: setLineHeight,
          onSubmit: () => submitted.push({ fontSize, letterSpacing, lineHeight }),
        })}
      />
    </TooltipProvider>
  );
}

function spin(name: string): HTMLInputElement {
  return screen.getByRole('spinbutton', { name }) as HTMLInputElement;
}

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  resetLocalFontSessionForTests();
});

describe('TextLayerDialog', () => {
  it('requires a non-blank name before creating', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const props = createProps({ content: 'Ready copy', name: '   ', onSubmit });
    const view = renderDialog(props);
    let create = screen.getByRole('button', { name: 'Add Text Layer' }) as HTMLButtonElement;

    expectFocusableRefusal(create, TEXT_LAYER_DIALOG_COPY.missingReason(false, true)!);
    await user.click(create);
    fireEvent.submit(create.form!);
    expect(onSubmit).not.toHaveBeenCalled();

    view.rerender(
      <TooltipProvider>
        <TextLayerDialog {...props} content="Ready copy" name="Hero title" />
      </TooltipProvider>,
    );
    create = screen.getByRole('button', { name: 'Add Text Layer' }) as HTMLButtonElement;
    expect(create.disabled).toBe(false);
    expect(create.getAttribute('aria-disabled')).toBeNull();
    expect(create.getAttribute('title')).toBeNull();
    await user.click(create);

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('shows the default words as a placeholder, not as text a click-and-type appends to', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    function Harness() {
      const [content, setContent] = useState('');

      return (
        <TooltipProvider>
          <TextLayerDialog {...createProps({ content, defaultContent: 'New text', onContentChange: setContent, onSubmit })} />
          <output data-testid="content">{content}</output>
        </TooltipProvider>
      );
    }

    render(<Harness />);
    const textBox = screen.getByRole('textbox', { name: 'Text' }) as HTMLTextAreaElement;
    expect(textBox.value).toBe('');
    expect(textBox.placeholder).toBe('New text');

    await user.click(textBox);
    await user.keyboard('Hello');
    expect(screen.getByTestId('content').textContent).toBe('Hello');
  });

  it('adds the layer on Cmd/Ctrl+Enter in the Text box, never on plain Enter, mid-composition, or with blank text', () => {
    const onSubmit = vi.fn();
    const view = renderDialog(createProps({ onSubmit }));
    const textBox = screen.getByRole('textbox', { name: 'Text' });

    fireEvent.keyDown(textBox, { key: 'Enter' });
    fireEvent.keyDown(textBox, { key: 'Enter', metaKey: true, isComposing: true });
    fireEvent.keyDown(textBox, { key: 'Enter', ctrlKey: true, keyCode: 229 });
    fireEvent.keyDown(textBox, { key: 'Enter', metaKey: true, altKey: true });
    expect(onSubmit).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(textBox, { key: 'Enter', metaKey: true })).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(textBox, { key: 'Enter', ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(2);

    view.rerender(
      <TooltipProvider>
        <TextLayerDialog {...createProps({ content: '  ', onSubmit })} />
      </TooltipProvider>,
    );
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Text' }), { key: 'Enter', metaKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('refuses Add while the Text box is empty, with the reason on show', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const view = renderDialog(createProps({ content: '', defaultContent: 'New text', name: 'Text', onSubmit }));

    let create = screen.getByRole('button', { name: 'Add Text Layer' }) as HTMLButtonElement;
    expectFocusableRefusal(create, 'Enter some text to add the layer.');
    expect(visibleReason('Enter some text to add the layer.')).toBeTruthy();
    await user.click(create);
    fireEvent.submit(create.form!);
    expect(onSubmit).not.toHaveBeenCalled();

    view.rerender(
      <TooltipProvider>
        <TextLayerDialog {...createProps({ content: '   ', defaultContent: 'New text', name: 'Text', onSubmit })} />
      </TooltipProvider>,
    );
    create = screen.getByRole('button', { name: 'Add Text Layer' }) as HTMLButtonElement;
    expectFocusableRefusal(create, 'Enter some text to add the layer.');
    fireEvent.submit(create.form!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('opens with focus in the Text box, so typing writes the words and leaves the name alone', async () => {
    const user = userEvent.setup();
    const submitted: Array<{ content: string; name: string }> = [];

    function Harness() {
      const [content, setContent] = useState('');
      const [name, setName] = useState('Text');

      return (
        <TooltipProvider>
          <TextLayerDialog
            {...createProps({
              content,
              defaultContent: 'New text',
              name,
              onContentChange: setContent,
              onNameChange: setName,
              onSubmit: () => submitted.push({ content, name }),
            })}
          />
        </TooltipProvider>
      );
    }

    render(<Harness />);
    const textBox = screen.getByRole('textbox', { name: 'Text' });
    await waitFor(() => expect(document.activeElement).toBe(textBox));

    await user.keyboard('Hello');
    await user.click(screen.getByRole('button', { name: 'Add Text Layer' }));
    expect(submitted).toEqual([{ content: 'Hello', name: 'Text' }]);
  });

  it('wires every text field, style choice, alignment, and numeric value to its callback', async () => {
    const user = userEvent.setup();
    const props = createProps({ italic: true });
    renderDialog(props);

    fireEvent.change(nameInput(), { target: { value: 'Hero' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Text' }), { target: { value: 'Launch today' } });
    await user.click(screen.getByRole('button', { name: 'Font: Sans (Inter)' }));
    await user.click(screen.getByRole('option', { name: /^Use Serif\./ }));
    await user.click(screen.getByRole('button', { name: 'Turn bold text on' }));
    await user.click(screen.getByRole('button', { name: 'Turn italic text off' }));
    const leftRadio = screen.getByRole('radio', { name: 'Align text left' });
    expect(leftRadio).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Center text' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Align text right' })).toBeTruthy();
    const justifyRadio = screen.getByRole('radio', { name: 'Justify text' });
    expect(justifyRadio).toBeTruthy();
    expect(justifyRadio.querySelector('svg')?.innerHTML).not.toBe(leftRadio.querySelector('svg')?.innerHTML);
    await user.click(screen.getByRole('radio', { name: 'Center text' }));

    const size = screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel }) as HTMLInputElement;
    const lineHeight = screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.lineHeightInputLabel }) as HTMLInputElement;
    const tracking = screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel }) as HTMLInputElement;
    expect({ min: size?.min, max: size?.max, step: size?.step }).toEqual({ min: '6', max: '400', step: '1' });
    expect({ min: lineHeight?.min, max: lineHeight?.max, step: lineHeight?.step }).toEqual({ min: '0.5', max: '3', step: '0.05' });
    expect({ min: tracking?.min, max: tracking?.max, step: tracking?.step }).toEqual({ min: '-20', max: '80', step: '0.5' });
    fireEvent.change(size!, { target: { value: '48' } });
    fireEvent.blur(size!);
    fireEvent.change(lineHeight!, { target: { value: '1.6' } });
    fireEvent.blur(lineHeight!);
    fireEvent.change(tracking!, { target: { value: '3.5' } });
    fireEvent.blur(tracking!);

    // The colour swatch opens the in-app picker; type the hex there.
    fireEvent.click(screen.getByRole('button', { name: 'Color' }));
    const colorHex = screen.getByRole('textbox', { name: 'Hex' });
    fireEvent.change(colorHex, { target: { value: '#12ab34' } });
    fireEvent.keyDown(colorHex, { key: 'Enter' });

    expect(props.onNameChange).toHaveBeenCalledWith('Hero');
    expect(props.onContentChange).toHaveBeenCalledWith('Launch today');
    expect(props.onFontFamilyChange).toHaveBeenCalledWith('Georgia, "Times New Roman", serif');
    expect(props.onBoldChange).toHaveBeenCalledWith(true);
    expect(props.onItalicChange).toHaveBeenCalledWith(false);
    expect(props.onAlignChange).toHaveBeenCalledWith('center');
    expect(props.onFontSizeChange).toHaveBeenCalledWith(48);
    expect(props.onLineHeightChange).toHaveBeenCalledWith(1.6);
    expect(props.onLetterSpacingChange).toHaveBeenCalledWith(3.5);
    expect(props.onColorChange).toHaveBeenCalledWith('#12ab34');

    fireEvent.change(size!, { target: { value: '' } });
    fireEvent.blur(size!);
    fireEvent.change(lineHeight!, { target: { value: '' } });
    fireEvent.blur(lineHeight!);
    fireEvent.change(tracking!, { target: { value: '' } });
    fireEvent.blur(tracking!);
    expect(props.onFontSizeChange).toHaveBeenCalledTimes(1);
    expect(props.onLineHeightChange).toHaveBeenCalledTimes(1);
    expect(props.onLetterSpacingChange).toHaveBeenCalledTimes(1);
  });

  it('states no restating summary, and says why Create is off only while it is off', () => {
    const view = renderDialog(createProps({ content: 'A headline', name: 'Hero' }));

    expect(screen.queryByText(/Text layer ·/)).toBeNull();
    expect(screen.queryByText(TEXT_LAYER_DIALOG_COPY.missingReason(false, true)!)).toBeNull();

    view.rerender(
      <TooltipProvider>
        <TextLayerDialog {...createProps({ content: 'A headline', name: '  ' })} />
      </TooltipProvider>,
    );
    expect(visibleReason('Enter a name to add the layer.')).toBeTruthy();

    view.rerender(
      <TooltipProvider>
        <TextLayerDialog {...createProps({ content: ' ', name: '  ' })} />
      </TooltipProvider>,
    );
    expect(visibleReason('Enter a name and some text to add the layer.')).toBeTruthy();
  });

  it('labels the spacing row in plain words that match its accessible name', () => {
    renderDialog(createProps());

    expect(screen.queryByText('Tracking')).toBeNull();
    const spacing = screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel });
    expect(TEXT_LAYER_DIALOG_COPY.letterSpacingRowLabel).toBe('Letter spacing');
    const row = spacing.closest('.grid');
    expect(row?.firstElementChild?.textContent).toBe('Letter spacing');
  });

  it('takes arithmetic in Size, Line height and Spacing and prints each unit outside the value', async () => {
    const user = userEvent.setup();
    const submitted: Array<{ fontSize: number; letterSpacing: number; lineHeight: number }> = [];
    render(<StatefulDialog submitted={submitted} />);

    const size = spin(TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel);
    const lineHeight = spin(TEXT_LAYER_DIALOG_COPY.lineHeightInputLabel);
    const spacing = spin(TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel);
    const unitOf = (field: HTMLInputElement) => field.parentElement?.querySelector('[data-number-unit]')?.textContent;
    expect([size, lineHeight, spacing].map(unitOf)).toEqual(['px', '×', 'px']);
    expect(size.value).toBe('24');

    await user.click(size);
    await user.clear(size);
    await user.type(size, '100+20');
    await user.tab();
    await user.clear(spacing);
    await user.type(spacing, '2*3');
    await user.tab();
    await user.clear(lineHeight);
    await user.type(lineHeight, '1+0.5');
    await user.tab();
    await user.click(screen.getByRole('button', { name: 'Add Text Layer' }));

    expect(submitted).toEqual([{ fontSize: 120, letterSpacing: 6, lineHeight: 1.5 }]);
  });

  it('clamps a typed Size above the range to 400 when Add is clicked', async () => {
    const user = userEvent.setup();
    const submitted: Array<{ fontSize: number; letterSpacing: number; lineHeight: number }> = [];
    render(<StatefulDialog submitted={submitted} />);

    const size = spin(TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel);
    await user.click(size);
    await user.clear(size);
    await user.type(size, '999');
    await user.click(screen.getByRole('button', { name: 'Add Text Layer' }));

    expect(submitted).toEqual([{ fontSize: 400, letterSpacing: 0, lineHeight: 1.25 }]);
    expect(size.value).toBe('400');
  });

  // Deliberate change (u-textclampnotice): the first Enter on an out-of-range
  // Size used to submit 6 without ever showing it. It now shows 6 and the
  // reason; the second Enter adds the layer.
  it('clamps a typed Size below the range to 6, shows why on the first Enter, and adds on the second', async () => {
    const user = userEvent.setup();
    const submitted: Array<{ fontSize: number; letterSpacing: number; lineHeight: number }> = [];
    render(<StatefulDialog submitted={submitted} />);

    const size = spin(TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel);
    await user.click(size);
    await user.clear(size);
    await user.type(size, '2{Enter}');

    expect(submitted).toEqual([]);
    expect(size.value).toBe('6');
    expect(screen.getByRole('status').textContent).toBe('Size set to the 6 px minimum.');

    await user.type(size, '{Enter}');
    expect(submitted).toEqual([{ fontSize: 6, letterSpacing: 0, lineHeight: 1.25 }]);
  });

  it('says why Line height and Spacing moved into their ranges, and clears the reason on an in-range entry', async () => {
    const user = userEvent.setup();
    const submitted: Array<{ fontSize: number; letterSpacing: number; lineHeight: number }> = [];
    render(<StatefulDialog submitted={submitted} />);

    const lineHeight = spin(TEXT_LAYER_DIALOG_COPY.lineHeightInputLabel);
    await user.click(lineHeight);
    await user.clear(lineHeight);
    await user.type(lineHeight, '9{Enter}');
    expect(screen.getByRole('status').textContent).toBe('Line height set to the 3 maximum.');

    const spacing = spin(TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel);
    await user.click(spacing);
    await user.clear(spacing);
    await user.type(spacing, '-500{Enter}');
    expect(screen.getByRole('status').textContent).toBe('Letter spacing set to the -20 px minimum.');

    await user.clear(spacing);
    await user.type(spacing, '4');
    fireEvent.blur(spacing);
    expect(screen.queryByRole('status')).toBeNull();
    expect(submitted).toEqual([]);
  });

  it('clamps Line height and Spacing into their ranges', async () => {
    const user = userEvent.setup();
    const submitted: Array<{ fontSize: number; letterSpacing: number; lineHeight: number }> = [];
    render(<StatefulDialog submitted={submitted} />);

    const lineHeight = spin(TEXT_LAYER_DIALOG_COPY.lineHeightInputLabel);
    await user.click(lineHeight);
    await user.clear(lineHeight);
    await user.type(lineHeight, '9');
    const spacing = spin(TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel);
    await user.click(spacing);
    await user.clear(spacing);
    await user.type(spacing, '-500');
    await user.click(screen.getByRole('button', { name: 'Add Text Layer' }));

    expect(submitted).toEqual([{ fontSize: 24, letterSpacing: -20, lineHeight: 3 }]);
  });

  it('restores the previous value, not 0, when a field is emptied and left', async () => {
    const user = userEvent.setup();
    const submitted: Array<{ fontSize: number; letterSpacing: number; lineHeight: number }> = [];
    render(<StatefulDialog submitted={submitted} />);

    const size = spin(TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel);
    await user.click(size);
    await user.clear(size);
    expect(size.value).toBe('');
    fireEvent.blur(size);
    expect(size.value).toBe('24');

    await user.click(screen.getByRole('button', { name: 'Add Text Layer' }));
    expect(submitted).toEqual([{ fontSize: 24, letterSpacing: 0, lineHeight: 1.25 }]);
  });

  it('routes both Cancel and the dialog close affordance through onOpenChange(false)', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderDialog(createProps({ onOpenChange }));

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    onOpenChange.mockClear();
    await user.click(screen.getByRole('button', { name: 'Close Add Text Layer dialog' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('renders a live one-line typography preview that updates font, style, size, alignment, and contrast backdrop', () => {
    const view = renderDialog(
      createProps({
        align: 'left',
        bold: false,
        color: '#f2f2f4',
        content: '',
        defaultContent: 'New text',
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 6,
        italic: false,
        letterSpacing: 0,
        lineHeight: 1.25,
      }),
    );

    const preview = screen.getByRole('region', { name: TEXT_LAYER_DIALOG_COPY.previewLabel });
    const sample = preview.querySelector<HTMLElement>('[data-text-layer-preview-sample]')!;
    expect(preview.getAttribute('data-preview-backdrop')).toBe('dark');
    expect(preview.getAttribute('data-preview-placeholder')).toBe('true');
    expect(sample.textContent).toBe('New text');
    // Visual preview stays at or above the 11 px legibility floor even when fontSize is 6 px.
    expect(sample.style.fontSize).toBe('11px');
    expect(sample.style.fontWeight).toBe('400');
    expect(sample.style.fontStyle).toBe('normal');

    view.rerender(
      <TooltipProvider>
        <TextLayerDialog
          {...createProps({
            align: 'center',
            bold: true,
            color: '#1c1c1c',
            content: 'Studio Ceramics\nSecond line',
            fontFamily: 'Georgia, "Times New Roman", serif',
            fontSize: 400,
            italic: true,
            letterSpacing: 4,
            lineHeight: 1.5,
          })}
        />
      </TooltipProvider>,
    );

    const updatedPreview = screen.getByRole('region', { name: TEXT_LAYER_DIALOG_COPY.previewLabel });
    const updatedSample = updatedPreview.querySelector<HTMLElement>('[data-text-layer-preview-sample]')!;
    expect(updatedPreview.getAttribute('data-preview-backdrop')).toBe('light');
    expect(updatedPreview.getAttribute('data-preview-placeholder')).toBeNull();
    // Single-line preview shows the first non-empty line and clamps display height to 44 px.
    expect(updatedSample.textContent).toBe('Studio Ceramics');
    expect(updatedSample.style.fontFamily).toContain('Georgia');
    expect(updatedSample.style.fontSize).toBe('44px');
    expect(updatedSample.style.fontWeight).toBe('700');
    expect(updatedSample.style.fontStyle).toBe('italic');
    expect(updatedSample.style.textAlign).toBe('center');
    expect(updatedSample.style.letterSpacing).toBe('4px');
    expect(updatedSample.style.color).toBe('rgb(28, 28, 28)');
  });

  it('uses the dialogParts header tile, document subtitle, unified toggle chrome, and pinned footer', () => {
    useEditorStore.getState().setDocument(createDocument({ width: 960, height: 720, name: 'studio-ceramic' }));
    renderDialog(createProps({ bold: true, italic: false }));

    const dialog = screen.getByRole('dialog', { name: 'Add Text Layer' });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    expect(screen.getByText('studio-ceramic · 960 × 720 px')).toBeTruthy();

    const boldButton = screen.getByRole('button', { name: 'Turn bold text off' });
    const italicButton = screen.getByRole('button', { name: 'Turn italic text on' });
    expect(boldButton.getAttribute('data-state')).toBe('on');
    expect(italicButton.getAttribute('data-state')).toBe('off');
    expect(boldButton.className).toContain('control-segment');

    // Numeric fields omit a left-side unit label span inside DraftNumberInput so columns stay aligned.
    const size = spin(TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel);
    expect(size.closest('label')?.firstElementChild?.contains(size)).toBe(true);

    // Submit lives in the pinned footer outside the <form>, linked via HTML `form` attribute.
    const submit = screen.getByRole('button', { name: 'Add Text Layer' }) as HTMLButtonElement;
    expect(submit.closest('form')).toBeNull();
    expect(submit.form).toBeInstanceOf(HTMLFormElement);
  });

  it('uses FontBrowser with session-shared local fonts without auto-prompting or submitting on search Enter', async () => {
    const user = userEvent.setup();
    const queryLocalFonts = vi.fn(async () => [
      { family: 'Catalog Display', fullName: 'Catalog Display Regular', postscriptName: 'CatalogDisplay-Regular', style: 'Regular' },
    ]);
    const originalQueryLocalFonts = (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts;
    Object.defineProperty(window, 'queryLocalFonts', { configurable: true, value: queryLocalFonts });
    resetLocalFontSessionForTests();

    try {
      const firstProps = createProps();
      const first = renderDialog(firstProps);
      expect(queryLocalFonts).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Font: Sans (Inter)' }));
      expect(queryLocalFonts).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Load Installed Fonts' }));
      expect(await screen.findByRole('option', { name: /Use Catalog Display/ })).toBeTruthy();
      expect(queryLocalFonts).toHaveBeenCalledTimes(1);

      // Pressing Enter in search chooses the match without submitting the dialog form.
      const search = screen.getByRole('searchbox', { name: 'Search font families' });
      fireEvent.change(search, { target: { value: 'catalog' } });
      fireEvent.keyDown(search, { key: 'Enter' });
      expect(firstProps.onFontFamilyChange).toHaveBeenCalledWith(expect.stringContaining('Catalog Display'));
      expect(firstProps.onSubmit).not.toHaveBeenCalled();

      // Re-opening in a second dialog instance shows the session-cached local fonts immediately.
      first.unmount();
      const secondProps = createProps();
      renderDialog(secondProps);
      await user.click(screen.getByRole('button', { name: 'Font: Sans (Inter)' }));
      expect(screen.getByRole('option', { name: /Use Catalog Display/ })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Load Installed Fonts' })).toBeNull();
      expect(queryLocalFonts).toHaveBeenCalledTimes(1);
    } finally {
      if (originalQueryLocalFonts === undefined) {
        delete (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts;
      } else {
        Object.defineProperty(window, 'queryLocalFonts', { configurable: true, value: originalQueryLocalFonts });
      }
      resetLocalFontSessionForTests();
    }
  });
});
