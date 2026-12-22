// @vitest-environment jsdom
import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ENGINE_DOOR_COPY } from '@/ui/automation/agentRun/generalImage/engineDoorCopy';
import { AskEngineDoorPopover } from './AskEngineDoorPopover';

afterEach(() => { cleanup(); document.body.innerHTML = ''; });

function Harness({ withAnchor }: Readonly<{ withAnchor: boolean }>) {
  const anchor = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(true);
  return <>
    {withAnchor ? <button ref={node => { anchor.current = node; }} type="button">Options</button> : null}
    <textarea data-ask-composer="true" aria-label="Request" />
    <AskEngineDoorPopover open={open} anchor={anchor} onClose={() => setOpen(false)}><button type="button">Inside</button></AskEngineDoorPopover>
  </>;
}

async function closeWithEsc() {
  const door = await screen.findByRole('dialog', { name: ENGINE_DOOR_COPY.title });
  const inside = screen.getByRole('button', { name: 'Inside' });
  act(() => inside.focus());
  expect(door.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(inside, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog', { name: ENGINE_DOOR_COPY.title })).toBeNull());
}

describe('AskEngineDoorPopover close focus', () => {
  it('Esc returns focus to the Options button the door hangs from', async () => {
    render(<Harness withAnchor />);
    await closeWithEsc();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Options' })));
  });

  it('Esc with no Options button on the page puts focus in the request box', async () => {
    render(<Harness withAnchor={false} />);
    await closeWithEsc();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Request' })));
  });
});
