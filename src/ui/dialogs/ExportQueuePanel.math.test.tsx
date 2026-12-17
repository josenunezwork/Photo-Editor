// @vitest-environment jsdom
// The export size fields take arithmetic ("100+20") and print their unit outside the value.
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { exportSizeLimits } from '@/lib/export/exportSizeLimits';

import { ExportQueuePanel } from './ExportQueuePanel';
import { editExportQueue, projectExportQueue, seedExportQueue } from './exportWorkspaceModel';

afterEach(cleanup);

function Panel() {
  const [queue, setQueue] = useState(() => seedExportQueue([{ scale: 1, suffix: '' }]));
  return <TooltipProvider>
    <ExportQueuePanel deepColor={false} documentId="d" error={null} open queue={queue} rows={projectExportQueue(queue.items, 'photo', 'png', 100, 100)} limits={exportSizeLimits(100, 100, ['png'])}
      onEdit={(action) => setQueue((current) => editExportQueue(current, action))}
      scaleInputRef={createRef()} source={{ width: 100, height: 100, unavailableReason: '' }} />
  </TooltipProvider>;
}

describe('ExportQueuePanel number fields', () => {
  it('Long edge commits the sum of a typed expression', async () => {
    render(<Panel />);
    const user = userEvent.setup();
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Long edge' });
    await user.clear(field);
    await user.type(field, '100+20');
    await user.tab();
    expect(field.value).toBe('120');
  });

  it('Long edge doubles with "*2"', async () => {
    render(<Panel />);
    const user = userEvent.setup();
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Long edge' });
    await user.clear(field);
    await user.type(field, '*2');
    await user.tab();
    expect(field.value).toBe('200');
  });

  it('prints px outside the Long edge value', () => {
    render(<Panel />);
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Long edge' });
    const unit = field.closest('label')?.querySelector('[data-number-unit]');
    expect(unit?.textContent).toBe('px');
    expect(field.value).toBe('100');
  });
});
