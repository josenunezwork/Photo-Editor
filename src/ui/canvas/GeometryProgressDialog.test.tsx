// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GeometryProgressDialog } from './GeometryProgressDialog';
import { geometryEditProgressMessage, geometryEditProgressTitle } from './geometryEditCopy';
import { cancelBusyWorkLabel } from './busyOverlayCopy';

const label = geometryEditProgressMessage({ kind: 'flip-horizontal' }, 65);

describe('geometry progress outside isolated editor chrome', () => {
  it('portals Cancel out of the inert editor and gives mouse and keyboard the same abort action', () => {
    const cancel = vi.fn();
    const chrome = document.createElement('div'); chrome.setAttribute('inert', ''); document.body.append(chrome);
    const { unmount } = render(<GeometryProgressDialog work={{ label, cancel }} />, { container: chrome });
    const dialog = screen.getByRole('dialog', { name: geometryEditProgressTitle });
    expect(dialog.closest('[inert]')).toBeNull();
    const button = screen.getByRole('button', { name: cancelBusyWorkLabel(label) });
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(cancel).toHaveBeenCalledTimes(2);
    unmount(); chrome.remove();
  });
});
