// @vitest-environment jsdom
// The export size fields say why a typed size moved into range.
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExportQueuePanel } from './ExportQueuePanel';
import { editExportQueue, projectExportQueue, seedExportQueue } from './exportWorkspaceModel';

afterEach(cleanup);

function Panel({ onEdit, edge }: { onEdit: () => void; edge: number }) {
  const [queue, setQueue] = useState(() => seedExportQueue([{ scale: 1, suffix: '' }]));
  return <TooltipProvider>
    <button onClick={() => setQueue(seedExportQueue([{ scale: 0.5, suffix: '' }]))} type="button">Preset</button>
    <ExportQueuePanel deepColor={false} documentId="d" error={null} open queue={queue} rows={projectExportQueue(queue.items, 'photo', 'png', edge, edge)}
      onEdit={(action) => { onEdit(); setQueue((current) => editExportQueue(current, action)); }}
      scaleInputRef={createRef()} source={{ width: edge, height: edge, unavailableReason: '' }} />
  </TooltipProvider>;
}
function renderPanel(edge = 100) {
  const onEdit = vi.fn();
  render(<Panel edge={edge} onEdit={onEdit} />);
  return onEdit;
}
const status = () => screen.queryAllByRole('status').filter((node) => node.tagName !== 'OUTPUT').map((node) => node.textContent ?? '').join('|');
const MAX = '800'; // A 100 px photo at the largest scale, 8x.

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

  it('names the number the field then shows, whichever limit a photo reaches first', async () => {
    renderPanel(16_000);
    await typeAndBlur('Long edge', '99999');
    const shown = Number(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Long edge' }).value);
    expect(shown).toBeGreaterThan(32_700);
    expect(status()).toBe(`Long edge set to the ${shown.toLocaleString('en-US')} px maximum.`);
  });

  it('drops the reason when a preset changes the size', async () => {
    renderPanel();
    await typeAndBlur('Long edge', '99999');
    expect(status()).not.toBe('');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Preset' }));
    expect(status()).toBe('');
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
