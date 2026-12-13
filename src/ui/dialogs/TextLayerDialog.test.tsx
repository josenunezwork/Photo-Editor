// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type SelectStubProps = {
  disabled?: boolean;
  label: string;
  onChange?: (value: string) => void;
  options?: ReadonlyArray<{ disabled?: boolean; label: string; value: string }>;
  value: string;
};

// The dialog owns the option list and the callback wiring under test. Radix
// Select's floating portal is covered by the primitive suite, so expose that
// contract as a native select here, following SavedSelectionDialog's test seam.
vi.mock('@/ui/primitives', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/ui/primitives')>();

  return {
    ...original,
    Select: ({ disabled, label, onChange, options = [], value }: SelectStubProps) => (
      <select
        aria-label={label}
        disabled={disabled}
        onChange={(event) => onChange?.(event.currentTarget.value)}
        value={value}
      >
        {options.map((option) => (
          <option disabled={option.disabled} key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
  };
});

import { TextLayerDialog } from './TextLayerDialog';
import { TEXT_LAYER_DIALOG_COPY } from './TextLayerDialog.copy';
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
  button.focus();
  expect(document.activeElement).toBe(button);
}

/** The visible reason line above the footer (the button also carries an sr-only copy). */
function visibleReason(text: string): HTMLElement | undefined {
  return screen.queryAllByText(text).find((element) => element.tagName === 'P');
}

afterEach(() => {
  cleanup();
});

describe('TextLayerDialog', () => {
  it('requires both a non-blank name and non-blank text before creating', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const props = createProps({ content: '   ', name: '   ', onSubmit });
    const view = renderDialog(props);
    let create = screen.getByRole('button', { name: 'Add Text Layer' }) as HTMLButtonElement;

    expectFocusableRefusal(create, TEXT_LAYER_DIALOG_COPY.missingReason(false, false)!);
    await user.click(create);
    fireEvent.submit(create.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();

    view.rerender(
      <TooltipProvider>
        <TextLayerDialog {...props} content="   " name="Hero title" />
      </TooltipProvider>,
    );
    create = screen.getByRole('button', { name: 'Add Text Layer' }) as HTMLButtonElement;
    expectFocusableRefusal(create, TEXT_LAYER_DIALOG_COPY.missingReason(true, false)!);
    await user.click(create);
    fireEvent.submit(create.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();

    view.rerender(
      <TooltipProvider>
        <TextLayerDialog {...props} content="Ready copy" name="   " />
      </TooltipProvider>,
    );
    create = screen.getByRole('button', { name: 'Add Text Layer' }) as HTMLButtonElement;
    expectFocusableRefusal(create, TEXT_LAYER_DIALOG_COPY.missingReason(false, true)!);
    await user.click(create);
    fireEvent.submit(create.closest('form')!);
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

  it('wires every text field, style choice, alignment, and numeric value to its callback', async () => {
    const user = userEvent.setup();
    const props = createProps({ italic: true });
    renderDialog(props);

    fireEvent.change(nameInput(), { target: { value: 'Hero' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Text' }), { target: { value: 'Launch today' } });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Text font' }), 'Georgia, "Times New Roman", serif');
    await user.click(screen.getByRole('button', { name: 'Turn bold text on' }));
    await user.click(screen.getByRole('button', { name: 'Turn italic text off' }));
    expect(screen.getByRole('radio', { name: 'Align text left' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Center text' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Align text right' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Justify text' })).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Center text' }));

    const size = screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.fontSizeInputLabel }) as HTMLInputElement;
    const lineHeight = screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.lineHeightInputLabel }) as HTMLInputElement;
    const tracking = screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel }) as HTMLInputElement;
    expect({ min: size?.min, max: size?.max, step: size?.step }).toEqual({ min: '6', max: '400', step: '1' });
    expect({ min: lineHeight?.min, max: lineHeight?.max, step: lineHeight?.step }).toEqual({ min: '0.5', max: '3', step: '0.05' });
    expect({ min: tracking?.min, max: tracking?.max, step: tracking?.step }).toEqual({ min: '-20', max: '80', step: '0.5' });
    fireEvent.change(size!, { target: { value: '48' } });
    fireEvent.change(lineHeight!, { target: { value: '1.6' } });
    fireEvent.change(tracking!, { target: { value: '3.5' } });

    const color = document.querySelector<HTMLInputElement>('input[type="color"]');
    expect(color).not.toBeNull();
    fireEvent.change(color!, { target: { value: '#12ab34' } });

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
    fireEvent.change(lineHeight!, { target: { value: '' } });
    fireEvent.change(tracking!, { target: { value: '' } });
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
    expect(visibleReason('Enter a name to create the layer.')).toBeTruthy();

    view.rerender(
      <TooltipProvider>
        <TextLayerDialog {...createProps({ content: ' ', name: '  ' })} />
      </TooltipProvider>,
    );
    expect(visibleReason('Enter a name and some text to create the layer.')).toBeTruthy();
  });

  it('labels the spacing row in plain words that match its accessible name', () => {
    renderDialog(createProps());

    expect(screen.queryByText('Tracking')).toBeNull();
    const spacing = screen.getByRole('spinbutton', { name: TEXT_LAYER_DIALOG_COPY.letterSpacingInputLabel });
    expect(TEXT_LAYER_DIALOG_COPY.letterSpacingRowLabel).toBe('Spacing');
    const row = spacing.closest('.grid');
    expect(row?.firstElementChild?.textContent).toBe('Spacing');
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
});
