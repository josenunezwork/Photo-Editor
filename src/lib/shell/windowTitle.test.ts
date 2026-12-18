import { describe, expect, it } from 'vitest';
import { WINDOW_TITLE_HUB, windowTitle } from './windowTitle';

describe('windowTitle', () => {
  it('names the active photo, marked while it has unsaved changes', () => {
    expect(windowTitle({ hubOpen: false, hubProjectName: null, photoTitle: 'Citrus still life', dirty: true })).toBe('Citrus still life* — GIMPshop Web');
    expect(windowTitle({ hubOpen: false, hubProjectName: null, photoTitle: 'Citrus still life', dirty: false })).toBe('Citrus still life — GIMPshop Web');
    expect(windowTitle({ hubOpen: false, hubProjectName: null, photoTitle: null, dirty: false })).toBe('GIMPshop Web');
  });

  it('names the project the hub shows, never the photo left open behind it', () => {
    expect(windowTitle({ hubOpen: true, hubProjectName: 'Sample products', photoTitle: 'Citrus still life', dirty: true })).toBe('Sample products — GIMPshop Web');
    expect(windowTitle({ hubOpen: true, hubProjectName: null, photoTitle: 'Citrus still life', dirty: true })).toBe(`${WINDOW_TITLE_HUB} — GIMPshop Web`);
  });
});
