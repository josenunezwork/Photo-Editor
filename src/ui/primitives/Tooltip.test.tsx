// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Tooltip, TooltipProvider } from './Tooltip';

afterEach(cleanup);
const CONTENT = 'Tooltip detail';

function Host({ expanded = false, menu = true, open }: { expanded?: boolean; menu?: boolean; open?: boolean }) {
  return <TooltipProvider><Tooltip content={CONTENT} open={open}>
    <button aria-expanded={expanded} aria-haspopup={menu ? 'menu' : undefined} type="button">Trigger</button>
  </Tooltip></TooltipProvider>;
}

describe('Tooltip hit testing and menu ownership', () => {
  it('makes the whole tooltip pointer-transparent while its trigger still accepts clicks', () => {
    const click = vi.fn();
    render(<TooltipProvider><Tooltip content={CONTENT} open><button onClick={click} type="button">Trigger</button></Tooltip></TooltipProvider>);
    const content = screen.getByRole('tooltip').closest<HTMLElement>('[data-side]');
    expect(content?.style.pointerEvents).toBe('none');
    expect(content?.classList.contains('pointer-events-none')).toBe(true);
    const trigger = screen.getByRole('button');
    expect(trigger.style.pointerEvents).not.toBe('none');
    fireEvent.click(trigger);
    expect(click).toHaveBeenCalledOnce();
  });

  it('suppresses even a controlled tooltip while its real menu trigger is expanded', async () => {
    const view = render(<Host open />);
    expect(screen.getByRole('tooltip')).not.toBeNull();
    view.rerender(<Host expanded open />);
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    view.rerender(<Host open />);
    await waitFor(() => expect(screen.getByRole('tooltip')).not.toBeNull());
  });

  it('retires delayed hover intent when a menu opens and permits a later fresh focus', async () => {
    const view = render(<Host />);
    act(() => screen.getByRole('button').focus());
    expect(screen.getByRole('tooltip')).not.toBeNull();
    view.rerender(<Host expanded />);
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    view.rerender(<Host />);
    await act(async () => {});
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.blur(screen.getByRole('button'));
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).not.toBeNull();
  });

  it('preserves controlled caller vetoes and does not treat ordinary expanded controls as menus', () => {
    const view = render(<Host expanded menu={false} open />);
    expect(screen.getByRole('tooltip')).not.toBeNull();
    view.rerender(<Host expanded menu={false} open={false} />);
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('Tooltip without an app provider', () => {
  it('still opens on focus, so a surface mounted outside the root never throws', async () => {
    render(<Tooltip content={CONTENT}><button type="button">Trigger</button></Tooltip>);
    fireEvent.focus(screen.getByRole('button'));
    expect((await screen.findByRole('tooltip')).textContent).toBe(CONTENT);
  });
});
