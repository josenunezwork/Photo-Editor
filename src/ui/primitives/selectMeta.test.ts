import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SELECT_PREVIEW_DESCRIPTION,
  selectDisabledTriggerLabel,
  selectDisplayLabel,
  selectPreviewAllowsFocus,
  selectPreviewAnnouncement,
  selectPreviewDescription,
  selectPreviewFooterLabel,
  selectWidestLabel,
} from './selectMeta';

const blendOptions = [
  { label: 'Normal', value: 'normal' },
  { label: 'Multiply', value: 'multiply' },
];

const groupedBlendOptions = [
  {
    label: 'Default',
    options: blendOptions,
  },
];

describe('selectDisplayLabel', () => {
  it('returns the label for flat select options', () => {
    expect(selectDisplayLabel('multiply', [
      { label: 'Normal', value: 'normal' },
      { label: 'Multiply', value: 'multiply' },
    ])).toBe('Multiply');
  });

  it('returns the label for grouped select options', () => {
    expect(selectDisplayLabel('screen', [], [
      {
        label: 'Default',
        options: [
          { label: 'Normal', value: 'normal' },
          { label: 'Screen', value: 'screen' },
        ],
      },
    ])).toBe('Screen');
  });

  it('falls back to the raw value when the option is unknown', () => {
    expect(selectDisplayLabel('custom-mode')).toBe('custom-mode');
  });
});

describe('select preview metadata', () => {
  it('normalizes the custom accessible description and provides a useful fallback', () => {
    expect(
      selectPreviewDescription('  Preview blend modes on the canvas.  '),
    ).toBe('Preview blend modes on the canvas.');
    expect(selectPreviewDescription('   ')).toBe(
      DEFAULT_SELECT_PREVIEW_DESCRIPTION,
    );
  });

  it('allows keyboard and mouse focus previews but ignores touch focus', () => {
    expect(selectPreviewAllowsFocus('keyboard')).toBe(true);
    expect(selectPreviewAllowsFocus('mouse')).toBe(true);
    expect(selectPreviewAllowsFocus(null)).toBe(true);
    expect(selectPreviewAllowsFocus('touch')).toBe(false);
  });

  it('uses an instructional footer before an option receives focus', () => {
    expect(selectPreviewFooterLabel(null, 'normal', blendOptions)).toBe(
      'Move to preview · Enter/Space applies · Esc restores',
    );
  });

  it('describes a different focused option as a preview without changing the current value', () => {
    expect(
      selectPreviewFooterLabel('multiply', 'normal', [], groupedBlendOptions),
    ).toBe('Previewing Multiply · Enter/Space applies · Esc restores');
    expect(
      selectPreviewAnnouncement('multiply', 'normal', [], groupedBlendOptions),
    ).toBe('Previewing Multiply. Enter or Space applies. Esc restores.');
  });

  it('distinguishes the canonical option from a transient preview', () => {
    expect(selectPreviewFooterLabel('normal', 'normal', blendOptions)).toBe(
      'Normal applied · Move to preview',
    );
    expect(selectPreviewAnnouncement('normal', 'normal', blendOptions)).toBe(
      'Normal is currently applied. Move to another option to preview it.',
    );
  });

  it('keeps the live region silent after preview cleanup', () => {
    expect(selectPreviewAnnouncement(null, 'normal', blendOptions)).toBe('');
  });

  it('falls back to the raw option value in preview metadata', () => {
    expect(selectPreviewFooterLabel('custom-mode', 'normal')).toContain(
      'Previewing custom-mode',
    );
    expect(selectPreviewAnnouncement('custom-mode', 'normal')).toContain(
      'Previewing custom-mode',
    );
  });
});

describe('selectDisabledTriggerLabel', () => {
  it('combines the control label and displayed value', () => {
    expect(selectDisabledTriggerLabel('Layer blend mode', 'Normal')).toBe('Layer blend mode: Normal');
  });

  it('falls back when the control label is blank', () => {
    expect(selectDisabledTriggerLabel('   ', 'Normal')).toBe('Select value: Normal');
  });

  it('omits an empty displayed value', () => {
    expect(selectDisabledTriggerLabel('Layer blend mode', '   ')).toBe('Layer blend mode');
  });
});

describe('selectWidestLabel', () => {
  const option = (label: string) => ({ label, value: label });

  it('finds the longest label across options and groups', () => {
    expect(selectWidestLabel([option('Normal')], [{ label: 'Darken', options: [option('Linear Burn')] }])).toBe('Linear Burn');
    expect(selectWidestLabel()).toBe('');
  });

  it('caps the room one long name can claim', () => {
    expect(selectWidestLabel([option('Web (JPEG, 2048 px long edge)')])).toHaveLength(16);
  });
});
