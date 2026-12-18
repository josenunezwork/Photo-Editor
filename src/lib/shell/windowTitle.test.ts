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

it('names the hub section on screen, and a project only while Projects shows it', () => {
  const hub = { hubOpen: true, photoTitle: 'mug.jpg', dirty: true } as const;
  expect(windowTitle({ ...hub, hubProjectName: null, hubSection: 'start' })).toBe('Start — GIMPshop Web');
  expect(windowTitle({ ...hub, hubProjectName: null, hubSection: 'recents' })).toBe('Recents — GIMPshop Web');
  // Back on Start with a project still remembered by the hub: the tab says Start, not the project.
  expect(windowTitle({ ...hub, hubProjectName: 'Sample products', hubSection: 'start' })).toBe('Start — GIMPshop Web');
  expect(windowTitle({ ...hub, hubProjectName: 'Sample products', hubSection: 'projects' })).toBe('Sample products — GIMPshop Web');
  expect(windowTitle({ ...hub, hubProjectName: null, hubSection: 'projects' })).toBe('Projects — GIMPshop Web');
  // A caller that names no section reads as Projects, as before.
  expect(windowTitle({ ...hub, hubProjectName: 'Sample products' })).toBe('Sample products — GIMPshop Web');
});
