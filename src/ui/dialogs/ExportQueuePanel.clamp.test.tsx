// @vitest-environment jsdom
// The export size fields say why a typed size moved into range.
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_IMAGE_DATA_DIMENSION } from '@/lib/dimensions';

import { ExportQueuePanel } from './ExportQueuePanel';
import { projectExportQueue } from './exportWorkspaceModel';

afterEach(cleanup);

function renderPanel(onEdit = vi.fn()) {
  const queue = { activeId: 1, items: [{ id: 1, included: true, scale: 1, suffix: '' }], nextId: 2 };
  const rows = projectExportQueue(queue.items, 'photo', 'png', 100, 100);
  render(<TooltipProvider><ExportQueuePanel deepColor={false} documentId="d" error={null} onEdit={onEdit} open queue={queue}
    rows={rows} scaleInputRef={createRef()} source={{ width: 100, height: 100, unavailableReason: '' }} /></TooltipProvider>);
  return onEdit;
}
const status = () => screen.queryAllByRole('status').filter((node) => node.tagName !== 'OUTPUT').map((node) => node.textContent ?? '').join('|');
const MAX = MAX_IMAGE_DATA_DIMENSION.toLocaleString('en-US');

async function typeAndBlur(name: string, text: string) {
  const user = userEvent.setup();
  const field = screen.getByRole('spinbutton', { name });
  await user.clear(field);
  await user.type(field, text);
  await user.tab();
}

describe('ExportQueuePanel clamp notices', () => {
  it('long edge over the maximum', async () => {
    renderPanel();
    await typeAndBlur('Long edge', '99999');
    expect(status()).toBe(`Long edge set to the ${MAX} px maximum.`);
  });

  it('width over the maximum', async () => {
    renderPanel();
    await userEvent.setup().click(screen.getByText('Scale, width and height'));
    await typeAndBlur('Width', '99999');
    expect(status()).toBe(`Width set to the ${MAX} px maximum.`);
  });

  it('scale under the minimum', async () => {
    renderPanel();
    await userEvent.setup().click(screen.getByText('Scale, width and height'));
    await typeAndBlur('Scale %', '0');
    expect(status()).toBe('Scale % set to the 1 % minimum.');
  });

  it('clears on the next size commit', async () => {
    const onEdit = renderPanel();
    await typeAndBlur('Long edge', '99999');
    expect(status()).not.toBe('');
    await typeAndBlur('Long edge', '50');
    expect(onEdit).toHaveBeenCalled();
    expect(status()).toBe('');
  });
});
