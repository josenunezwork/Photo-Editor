import { describe, expect, it } from 'vitest';

import { QUICK_EXPORT_PRESETS } from '@/lib/export/quickPresets';
import { EXPORT_FLOW_COPY, exportQuickPresetLabel } from './exportFlowCopy';
import { exportHiddenSettings } from './exportMoreOptions';

// The color behind transparent areas has one name in Export Image: Background.
describe('export background words', () => {
  const custom = (background: 'transparent' | 'white' | 'black') => exportQuickPresetLabel({
    ...QUICK_EXPORT_PRESETS[0]!, id: 'custom-test', name: 'x', format: 'jpeg', size: { kind: 'full' }, background,
  });

  it('names the section Background, not Fill', () => {
    expect(EXPORT_FLOW_COPY.fill).toBe('Background');
    expect(EXPORT_FLOW_COPY.background).toBe('Background');
  });

  it('labels a custom preset by its background', () => {
    expect(custom('transparent')).toMatch(/ · Transparent background$/u);
    expect(custom('white')).toMatch(/ · White background$/u);
    expect(custom('black')).toMatch(/ · Black background$/u);
  });

  it('says white background and black background in the hidden-settings line', () => {
    const base = { scope: 'document' as const, queue: { items: [{ included: true }] } as never, formats: ['png' as const], primary: 'png' as const, byteLimit: false, deepColor: false, metadata: false };
    expect(exportHiddenSettings({ ...base, background: 'white' })).toBe('Also exporting: white background');
    expect(exportHiddenSettings({ ...base, background: 'black' })).toBe('Also exporting: black background');
  });
});
