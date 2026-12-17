// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Dialog } from './Dialog';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  DIALOG_SURFACE_CLASS,
  DialogButtons,
  dialogSurfaceClass,
} from './dialogLayout';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

function classTokens(value: string): string[] {
  return value.trim().split(/\s+/u).filter(Boolean);
}

describe('dialog surface focus outline', () => {
  it('suppresses the browser focus outline on DIALOG_SURFACE_CLASS and dialogSurfaceClass', () => {
    expect(classTokens(DIALOG_SURFACE_CLASS)).toContain('outline-none');
    expect(classTokens(dialogSurfaceClass())).toContain('outline-none');
    expect(
      classTokens(dialogSurfaceClass({ widthClass: 'w-[min(640px,calc(100vw-24px))]', className: 'extra-surface' })),
    ).toContain('outline-none');
  });

  it('applies outline-none to the rendered Dialog surface without stripping focus rings from inner buttons', () => {
    render(
      <TooltipProvider>
        <Dialog onOpenChange={() => undefined} open title="Preferences">
          <form onSubmit={(event) => event.preventDefault()}>
            <DialogButtons actionLabel="Save" onCancel={() => undefined} />
          </form>
        </Dialog>
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Preferences' });
    expect(classTokens(dialog.className)).toContain('outline-none');
    expect(classTokens(dialog.className)).toContain('shadow-dialog');

    for (const buttonClass of [DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS]) {
      const tokens = classTokens(buttonClass);
      expect(tokens).toContain('focus-ring');
      expect(tokens).not.toContain('outline-none');
      expect(tokens).not.toContain('focus:outline-none');
    }

    for (const button of screen.getAllByRole('button')) {
      const tokens = classTokens(button.className);
      expect(tokens).toContain('focus-ring');
      expect(tokens).not.toContain('outline-none');
      expect(tokens).not.toContain('focus:outline-none');
    }
  });
});
