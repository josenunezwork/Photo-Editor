// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { selectionModeToggleItems } from '@/lib/shell/toolStatus';
import type { ShapeSelectionSource, ShapeSelectionVisit } from '@/ui/layout/useShapeSelectionWorkflow';

import { ShapeSelectionDialog } from './ShapeSelectionDialog';

afterEach(cleanup);

describe('ShapeSelectionDialog mode radios', () => {
  it('uses the tool bar labels and tooltips for every combine mode', () => {
    const visit = { token: 'v', retired: false, consumed: false, busy: false } as unknown as ShapeSelectionVisit;
    const source: ShapeSelectionSource = {
      name: 'a', width: 100, height: 80, fromBounds: false,
      draft: { shape: 'rectangle', mode: 'replace', x: '0', y: '0', w: '10', h: '10', feather: '0' },
    };
    render(<ShapeSelectionDialog visit={visit} source={source} message="" present={() => true} close={vi.fn()} apply={vi.fn()} />);
    const items = selectionModeToggleItems();
    expect(items.map(item => item.label)).toContain('New');
    for (const item of items) {
      const radio = screen.getByRole('radio', { name: item.label }) as HTMLInputElement;
      expect(radio.value).toBe(item.value);
      expect(radio.closest('label')?.getAttribute('title')).toBe(item.tooltip);
    }
    expect(screen.queryByRole('radio', { name: 'Replace' })).toBeNull();
  });
});
