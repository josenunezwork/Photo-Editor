// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FileImage, ImagePlus, Trash2 } from 'lucide-react';

import {
  DIALOG_CHECKLIST_VISIBLE_ROWS,
  DialogChecklist,
  DialogDetails,
  DialogEmptyState,
  DialogIconTile,
  DialogStatRow,
} from './dialogParts';
import { DialogChoiceCards, DialogPreviewStrip, type DialogChoice } from './dialogChoiceParts';
import { Dialog } from './Dialog';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

type Format = 'jpeg' | 'png' | 'webp';
const FORMATS: DialogChoice<Format>[] = [
  { hint: 'Small · no transparency', icon: FileImage, label: 'JPEG', value: 'jpeg' },
  { hint: 'Exact white · larger', label: 'PNG', value: 'png' },
  { disabled: true, label: 'WebP', value: 'webp' },
];

function Cards({ onChange = () => {} }: { onChange?: (value: Format) => void }) {
  const [value, setValue] = useState<Format>('jpeg');
  return (
    <DialogChoiceCards
      choices={FORMATS}
      label="Format"
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
      value={value}
    />
  );
}

describe('DialogIconTile', () => {
  it('is decorative and carries its tone', () => {
    const { container } = render(<DialogIconTile icon={Trash2} tone="danger" />);
    const tile = container.firstElementChild;
    expect(tile?.getAttribute('aria-hidden')).toBe('true');
    expect(tile?.className).toContain('bg-danger-surface');
    expect(tile?.className).toContain('text-danger');
  });
});

describe('DialogChoiceCards', () => {
  it('is a named radiogroup with one tab stop on the selected card', () => {
    render(<Cards />);
    const group = screen.getByRole('radiogroup', { name: 'Format' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);
    expect(radios[2]?.getAttribute('aria-disabled')).toBe('true');
  });

  it('moves and selects with arrow keys, skipping disabled cards and wrapping', () => {
    const onChange = vi.fn();
    render(<Cards onChange={onChange} />);
    const [jpeg, png] = screen.getAllByRole('radio');
    jpeg?.focus();
    fireEvent.keyDown(jpeg!, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('png');
    expect(document.activeElement).toBe(png);
    expect(png?.tabIndex).toBe(0);
    expect(jpeg?.tabIndex).toBe(-1);
    // WebP is disabled, so ArrowDown wraps back to JPEG.
    fireEvent.keyDown(png!, { key: 'ArrowDown' });
    expect(onChange).toHaveBeenLastCalledWith('jpeg');
    expect(document.activeElement).toBe(jpeg);
    fireEvent.keyDown(jpeg!, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('png');
    fireEvent.keyDown(png!, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('jpeg');
  });

  it('selects on click and ignores a disabled card', () => {
    const onChange = vi.fn();
    render(<Cards onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: /WebP/ }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /PNG/ }));
    expect(onChange).toHaveBeenCalledWith('png');
    expect(screen.getByRole('radio', { name: /PNG/ }).getAttribute('aria-checked')).toBe('true');
  });
});

describe('DialogPreviewStrip', () => {
  it('shows up to max thumbnails and counts the rest in words', () => {
    const images = Array.from({ length: 8 }, (_, index) => ({ alt: `Photo ${(index + 1).toString()}`, src: `blob:${index.toString()}` }));
    render(<DialogPreviewStrip images={images} label="Photos to export" max={5} />);
    const list = screen.getByRole('list', { name: 'Photos to export' });
    expect(within(list).getAllByRole('img')).toHaveLength(5);
    expect(within(list).getByText('and 3 more')).toBeTruthy();
  });

  it('uses the total when it exceeds the loaded thumbnails', () => {
    render(<DialogPreviewStrip images={[{ alt: 'A', src: 'blob:a' }]} label="Photos" total={40} />);
    expect(screen.getByText('and 39 more')).toBeTruthy();
  });

  it('shows a before → after pair as a named group', () => {
    render(
      <DialogPreviewStrip after={{ alt: 'After', src: 'blob:after' }} before={{ alt: 'Before', src: 'blob:before' }} label="Result" />,
    );
    const group = screen.getByRole('group', { name: 'Result' });
    expect(within(group).getAllByRole('img').map((img) => img.getAttribute('alt'))).toEqual(['Before', 'After']);
  });
});

describe('DialogChecklist', () => {
  it('lists facts with a toned glyph and value', () => {
    render(
      <DialogChecklist
        facts={[
          { label: 'Undo steps removed', tone: 'danger', value: '12' },
          { label: 'Your photo stays as it is', tone: 'success', value: 'unchanged' },
        ]}
        label="What changes"
      />,
    );
    const items = within(screen.getByRole('list', { name: 'What changes' })).getAllByRole('listitem');
    expect(items.map((item) => item.getAttribute('data-fact-tone'))).toEqual(['danger', 'success']);
    expect(items[0]?.textContent).toBe('Undo steps removed12');
    expect(items[0]?.querySelector('svg')?.getAttribute('class')).toContain('text-danger');
  });

  it('moves rows past five into Details, still in the document', () => {
    const facts = Array.from({ length: 7 }, (_, index) => ({ label: `Fact ${(index + 1).toString()}` }));
    render(<DialogChecklist facts={facts} label="Facts" />);
    expect(within(screen.getByRole('list', { name: 'Facts' })).getAllByRole('listitem')).toHaveLength(DIALOG_CHECKLIST_VISIBLE_ROWS);
    const summary = screen.getByText('2 more');
    const details = summary.closest('details');
    expect(details?.open).toBe(false);
    expect(details?.textContent).toContain('Fact 7');
  });
});

describe('DialogDetails', () => {
  it('is a native disclosure whose summary is a keyboard-reachable toggle', () => {
    render(
      <DialogDetails summary="More options">
        <p>If a name is taken, keep both.</p>
      </DialogDetails>,
    );
    const summary = screen.getByText('More options').closest('summary');
    const details = summary?.closest('details');
    expect(summary).not.toBeNull();
    expect(details?.open).toBe(false);
    fireEvent.click(summary!);
    expect(details?.open).toBe(true);
    expect(summary?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('DialogEmptyState', () => {
  it('shows one line and one action, the glyph decorative', () => {
    render(<DialogEmptyState action={<button type="button">Add photos</button>} icon={ImagePlus} message="No photos yet." />);
    expect(screen.getByText('No photos yet.')).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    const icon = document.querySelector('svg[aria-hidden="true"]');
    expect(icon?.getAttribute('class')).toContain('h-6 w-6');
    expect(icon?.getAttribute('class')).toContain('text-muted');
    // The Hub's shape: a plain icon, no accent circle behind it.
    expect(document.querySelector('.rounded-full')).toBeNull();
    expect(document.querySelector('p')?.className).toContain('max-w-[34ch]');
  });

  it('keeps 12 px between the parts of a multi-part action, as the command palette passes a line and a button', () => {
    render(<DialogEmptyState action={<><p>Try a shorter word.</p><button type="button">Clear Search</button></>} icon={ImagePlus} message="No commands match “zz”" />);
    expect(screen.getByRole('button', { name: 'Clear Search' }).parentElement?.className.split(/\s+/u)).toContain('gap-3');
  });

  it('adds an optional title above the line, with the caller\'s id and tabIndex', () => {
    render(<DialogEmptyState icon={ImagePlus} message="Runs appear here." title="No activity yet" titleProps={{ id: 'empty-h', tabIndex: -1 }} />);
    const heading = screen.getByRole('heading', { name: 'No activity yet' });
    expect(heading.id).toBe('empty-h');
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(heading.className).toContain('text-primary');
  });
});

describe('DialogStatRow', () => {
  it('pairs each number with its label in a description list', () => {
    render(<DialogStatRow label="Export result" stats={[{ label: 'Exported', value: '6' }, { label: 'Skipped', value: '1' }]} />);
    const terms = screen.getAllByRole('term').map((term) => term.textContent);
    const values = screen.getAllByRole('definition').map((value) => value.textContent);
    expect(terms).toEqual(['Exported', 'Skipped']);
    expect(values).toEqual(['6', '1']);
  });
});

describe('Dialog subtitleTitle', () => {
  const renderDialog = (subtitleTitle?: string, description?: string) =>
    render(
      <TooltipProvider>
        <Dialog {...(description ? { description } : {})} onOpenChange={() => {}} open subtitle="A very long document name · 3 layers" {...(subtitleTitle ? { subtitleTitle } : {})} title="Name Layers">
          <p>Body</p>
        </Dialog>
      </TooltipProvider>,
    );

  it('puts the full text on the subtitle as a hover title', () => {
    renderDialog('A very long document name that is cut short · 3 layers');
    expect(screen.getByText('A very long document name · 3 layers').getAttribute('title')).toBe('A very long document name that is cut short · 3 layers');
  });

  it('also titles the subtitle when a description is present', () => {
    renderDialog('Full name', 'Some description');
    expect(screen.getByText('A very long document name · 3 layers').getAttribute('title')).toBe('Full name');
  });

  it('adds no title when the prop is not given', () => {
    renderDialog();
    expect(screen.getByText('A very long document name · 3 layers').hasAttribute('title')).toBe(false);
  });
});
