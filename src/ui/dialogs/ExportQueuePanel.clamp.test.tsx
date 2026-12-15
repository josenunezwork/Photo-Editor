// @vitest-environment jsdom
// The export size fields say why a typed size moved into range.
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { exportSizeLimits } from '@/lib/export/exportSizeLimits';

import { ExportQueuePanel } from './ExportQueuePanel';
import { editExportQueue, projectExportQueue, seedExportQueue } from './exportWorkspaceModel';

afterEach(cleanup);

function Panel({ onEdit, edge, height }: { onEdit: () => void; edge: number; height: number }) {
  const [queue, setQueue] = useState(() => seedExportQueue([{ scale: 1, suffix: '' }]));
  return <TooltipProvider>
    <button onClick={() => setQueue(seedExportQueue([{ scale: 0.5, suffix: '' }]))} type="button">Preset</button>
    <ExportQueuePanel deepColor={false} documentId="d" error={null} open queue={queue} rows={projectExportQueue(queue.items, 'photo', 'png', edge, height)} limits={exportSizeLimits(edge, height, { formats: ['png'] })}
      onEdit={(action) => { onEdit(); setQueue((current) => editExportQueue(current, action)); }}
      scaleInputRef={createRef()} source={{ width: edge, height, unavailableReason: '' }} />
  </TooltipProvider>;
}
function renderPanel(edge = 100, height = edge) {
  const onEdit = vi.fn();
  render(<Panel edge={edge} height={height} onEdit={onEdit} />);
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
    for (const [width, height, limit] of [[20_000, 500, '32,766'], [4000, 3000, '13,377'], [1200, 800, '9,600']] as const) {
      renderPanel(width, height);
      await typeAndBlur('Long edge', '999999');
      expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Long edge' }).value).toBe(limit.replace(',', ''));
      expect(status()).toBe(`Long edge set to the ${limit} px maximum.`);
      cleanup();
    }
  });

  it('says so when a typed size is under the smallest one', async () => {
    renderPanel(1200, 800);
    await typeAndBlur('Long edge', '0');
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Long edge' }).value).toBe('12');
    expect(status()).toBe('Long edge set to the 12 px minimum.');
  });

  it('does not offer a ready-made size that cannot be saved', () => {
    renderPanel(8000, 6000);
    const button = screen.getByRole('button', { name: /300%|3x/u });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.title).toBe('This photo can be exported at up to 167.21%.');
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
