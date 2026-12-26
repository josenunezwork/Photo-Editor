// @vitest-environment jsdom
//
// Who owns Escape inside a dialog.
//
// `DraftNumberInput` documents "Escape reverts to the committed value" and the
// release notes ship that promise, but Radix registers its own Escape handler on
// the owner document with `{ capture: true }`: the dismissable layer decided to
// close before the field's bubble-phase handler ever ran, so pressing Escape
// after mistyping an export width closed the whole dialog and discarded every
// other field that had been configured.
//
// The layer skips its dismiss when `onEscapeKeyDown` prevents default, so the
// dialog asks whether the key landed on a field that is holding a draft. Both
// halves are pinned here: the draft gets the first Escape, and the dialog gets
// the second.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Checkbox } from './Checkbox';
import { Dialog } from './Dialog';
import { DraftNumberInput } from './DraftNumberInput';
import { Slider } from './Slider';
import { Tooltip, TooltipProvider } from './Tooltip';

// Radix's focus scope measures its surface; jsdom ships no ResizeObserver.

afterEach(cleanup);

function DraftDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const [open, setOpen] = useState(true);
  const [width, setWidth] = useState(1024);

  return (
    <TooltipProvider>
      <Dialog
        onOpenChange={(next) => {
          onOpenChange(next);
          setOpen(next);
        }}
        open={open}
        title="Canvas Size"
      >
        <DraftNumberInput label="W" max={16_384} min={1} onCommit={setWidth} value={width} />
      </Dialog>
    </TooltipProvider>
  );
}

describe('Dialog escape and an active numeric draft', () => {
  it('reverts the draft on the first Escape and closes on the second', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<DraftDialog onOpenChange={onOpenChange} />);

    const input = screen.getByRole('spinbutton', { name: 'W' }) as HTMLInputElement;
    await user.click(input);
    fireEvent.change(input, { target: { value: '77' } });
    expect(input.value).toBe('77');

    const outsideKeyDown = vi.fn();
    window.addEventListener('keydown', outsideKeyDown);
    try {
      await user.keyboard('{Escape}');
    } finally {
      window.removeEventListener('keydown', outsideKeyDown);
    }

    expect(outsideKeyDown).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Canvas Size' })).toBeTruthy();
    expect(input.value).toBe('1024');
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('data-draft-active')).toBeNull();

    await user.keyboard('{Escape}');

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes on the first Escape when no draft is held', async () => {
    // The guard is scoped to an uncommitted edit, so ordinary Escape is intact.
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<DraftDialog onOpenChange={onOpenChange} />);

    await user.click(screen.getByRole('spinbutton', { name: 'W' }));
    await user.keyboard('{Escape}');

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes a click-pinned help tooltip on the first Escape, suppresses hover reopen, and toggles on keyboard Enter', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    function HelpDialog() {
      const [open, setOpen] = useState(true);
      return (
        <TooltipProvider>
          <Dialog onOpenChange={(next) => { onOpenChange(next); setOpen(next); }} open={open} title="Help Test">
            <Tooltip content="Explains this setting" openOnPress>
              <button type="button">Setting help</button>
            </Tooltip>
          </Dialog>
        </TooltipProvider>
      );
    }
    render(<HelpDialog />);

    const trigger = screen.getByRole('button', { name: 'Setting help' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    // Click pins the bubble; first Escape closes only the bubble, not the dialog.
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('[data-gimpshop-tooltip="true"]')).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Help Test' })).toBeTruthy();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-gimpshop-tooltip="true"]')).toBeNull();

    // Pointer movement on the trigger after Escape does not pop the bubble back open.
    fireEvent.pointerMove(trigger);
    expect(document.querySelector('[data-gimpshop-tooltip="true"]')).toBeNull();

    // Second click closes a pinned bubble and suppresses immediate hover reopen.
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-gimpshop-tooltip="true"]')).toBeNull();
    fireEvent.pointerMove(trigger);
    expect(document.querySelector('[data-gimpshop-tooltip="true"]')).toBeNull();

    // Keyboard focus opens the tooltip; first Enter closes it instead of silently pinning.
    trigger.blur();
    await user.keyboard('{Tab}');
    fireEvent.focus(trigger);
    expect(document.querySelector('[data-gimpshop-tooltip="true"]')).toBeTruthy();
    fireEvent.click(trigger, { detail: 0 });
    expect(document.querySelector('[data-gimpshop-tooltip="true"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger, { detail: 0 });
    expect(document.querySelector('[data-gimpshop-tooltip="true"]')).toBeTruthy();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    // First Escape closes the pinned bubble; second Escape closes the dialog.
    await user.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('Dialog Enter submits from controls except multiline text', () => {
  it('presses the main button from a slider, checkbox, and non-form number input, but not from a textarea', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    const onCommit = vi.fn();
    render(
      <TooltipProvider>
        <Dialog
          footer={
            <button data-dialog-form-submit="" onClick={onApply} type="button">
              Apply
            </button>
          }
          onOpenChange={() => undefined}
          open
          title="Settings"
        >
          <Slider label="Strength" max={100} min={0} value={50} valueText="50%" />
          <Checkbox checked label="Keep edges" onChange={() => undefined} />
          <DraftNumberInput label="Amount" max={100} min={0} onCommit={onCommit} value={20} />
          <textarea aria-label="Notes" defaultValue="hello" />
        </Dialog>
      </TooltipProvider>,
    );

    const slider = screen.getByRole('slider', { name: 'Strength' });
    slider.focus();
    await user.keyboard('{Enter}');
    expect(onApply).toHaveBeenCalledTimes(1);

    const checkbox = screen.getByRole('checkbox', { name: 'Keep edges' });
    checkbox.focus();
    await user.keyboard('{Enter}');
    expect(onApply).toHaveBeenCalledTimes(2);

    const amount = screen.getByRole('spinbutton', { name: 'Amount' });
    await user.click(amount);
    fireEvent.change(amount, { target: { value: '42' } });
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith(42);
    expect(onApply).toHaveBeenCalledTimes(3);

    const notes = screen.getByRole('textbox', { name: 'Notes' });
    await user.click(notes);
    await user.keyboard('{Enter}');
    expect(onApply).toHaveBeenCalledTimes(3);
  });

  it('never triggers a destructive button, preserves button switches and search fields, and respects disabled visible submit buttons', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const onToggle = vi.fn();
    const onSubmit = vi.fn();
    const { rerender } = render(
      <TooltipProvider>
        <Dialog
          footer={
            <button className="btn btn-solid btn-danger" onClick={onDelete} type="button">
              Delete
            </button>
          }
          onOpenChange={() => undefined}
          open
          title="Danger Check"
        >
          <Checkbox checked label="Select item" onChange={() => undefined} />
          <button aria-checked="false" onClick={onToggle} role="switch" type="button">
            Cloud backup
          </button>
          <input aria-label="Filter items" type="search" />
        </Dialog>
      </TooltipProvider>,
    );

    screen.getByRole('checkbox', { name: 'Select item' }).focus();
    await user.keyboard('{Enter}');
    expect(onDelete).not.toHaveBeenCalled();

    screen.getByRole('switch', { name: 'Cloud backup' }).focus();
    await user.keyboard('{Enter}');
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onDelete).not.toHaveBeenCalled();

    screen.getByRole('searchbox', { name: 'Filter items' }).focus();
    await user.keyboard('{Enter}');
    expect(onDelete).not.toHaveBeenCalled();

    rerender(
      <TooltipProvider>
        <Dialog
          footer={
            <button aria-disabled="true" data-dialog-form-submit="" form="f-disabled" onClick={(e) => e.preventDefault()} type="submit">
              Apply
            </button>
          }
          onOpenChange={() => undefined}
          open
          title="Disabled Footer Action"
        >
          <form id="f-disabled" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
            <button aria-hidden="true" className="hidden" data-dialog-form-submit="" tabIndex={-1} type="submit" />
            <Slider label="Threshold" max={100} min={0} value={25} valueText="25%" />
          </form>
        </Dialog>
      </TooltipProvider>,
    );

    screen.getByRole('slider', { name: 'Threshold' }).focus();
    await user.keyboard('{Enter}');
    expect(onSubmit).not.toHaveBeenCalled();

    const onButtonSubmit = vi.fn();
    const onNumberCommit = vi.fn();
    rerender(
      <TooltipProvider>
        <Dialog onOpenChange={() => undefined} open title="Form with a Plain Button">
          <form onSubmit={(e) => e.preventDefault()}>
            <DraftNumberInput label="Radius" max={100} min={0} onCommit={onNumberCommit} value={10} />
            <button data-dialog-form-submit="" onClick={onButtonSubmit} type="button">
              Apply
            </button>
          </form>
        </Dialog>
      </TooltipProvider>,
    );

    const radius = screen.getByRole('spinbutton', { name: 'Radius' });
    await user.click(radius);
    fireEvent.change(radius, { target: { value: '24' } });
    await user.keyboard('{Enter}');
    expect(onNumberCommit).toHaveBeenCalledWith(24);
    expect(onButtonSubmit).toHaveBeenCalledTimes(1);
  });

  it('commits DraftNumberInput into btn-solid dialogs, blocks aria-disabled visible footers over hidden proxies, and isolates portaled child dialogs', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const onCommit = vi.fn();
    const onDisabledSubmit = vi.fn();
    const onOuterApply = vi.fn();
    const { rerender } = render(
      <TooltipProvider>
        <Dialog
          footer={
            <button className="btn btn-solid" onClick={onSave} type="button">
              Save
            </button>
          }
          onOpenChange={() => undefined}
          open
          title="Destination"
        >
          <DraftNumberInput label="Width" max={4000} min={10} onCommit={onCommit} value={1200} />
        </Dialog>
      </TooltipProvider>,
    );

    const width = screen.getByRole('spinbutton', { name: 'Width' });
    await user.click(width);
    fireEvent.change(width, { target: { value: '1600' } });
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledWith(1600);
    expect(onSave).toHaveBeenCalledTimes(1);

    // Hidden in-form proxy must not bypass an aria-disabled visible footer submit when Enter is pressed in a number field.
    const onProxyCommit = vi.fn();
    rerender(
      <TooltipProvider>
        <Dialog
          footer={
            <button aria-disabled="true" className="btn btn-solid" form="f-proxy" onClick={(e) => e.preventDefault()} type="submit">
              Trim
            </button>
          }
          onOpenChange={() => undefined}
          open
          title="Trim"
        >
          <form id="f-proxy" onSubmit={(e) => { e.preventDefault(); onDisabledSubmit(); }}>
            <DraftNumberInput label="Margin" max={100} min={0} onCommit={onProxyCommit} value={0} />
            <button aria-hidden="true" className="sr-only" data-dialog-form-submit="" tabIndex={-1} type="submit" />
          </form>
        </Dialog>
      </TooltipProvider>,
    );

    const margin = screen.getByRole('spinbutton', { name: 'Margin' });
    await user.click(margin);
    fireEvent.change(margin, { target: { value: '12' } });
    await user.keyboard('{Enter}');
    expect(onProxyCommit).toHaveBeenCalledWith(12);
    expect(onDisabledSubmit).not.toHaveBeenCalled();

    // A portaled child alertdialog bubbling a React keydown must never fire the outer dialog's primary action.
    rerender(
      <TooltipProvider>
        <Dialog
          footer={<button className="btn btn-solid" onClick={onOuterApply} type="button">Outer Apply</button>}
          onOpenChange={() => undefined}
          open
          title="Outer"
        >
          <div role="alertdialog" aria-label="Inner confirm">
            <Checkbox checked label="Confirm inner" onChange={() => undefined} />
          </div>
        </Dialog>
      </TooltipProvider>,
    );

    screen.getByRole('checkbox', { name: 'Confirm inner' }).focus();
    await user.keyboard('{Enter}');
    expect(onOuterApply).not.toHaveBeenCalled();
  });
});
